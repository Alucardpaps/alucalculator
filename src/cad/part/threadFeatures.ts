/**
 * Profiled and tapered helices for Part Studio: any closed section (thread tooth or a user
 * sketch) swept along a cylindrical or conical helix, plus NPT / BSPT taper-pipe presets.
 * Local frame: helix axis +Z from the base plane, radial in XY. Pure geometry (mm).
 *
 * Methodology:
 *  - Sweep: the section lies in the meridional (axis-containing) plane and keeps that
 *    orientation all the way round ("keep normal constant" helix sweep), so a thread flank
 *    bisector stays perpendicular to the axis as the standards require — Heuristic Tier,
 *    regression-tested in src/tests/part-thread-helix.test.ts.
 *  - Thread forms (basic profile, groove width at the crest line and depth as × pitch):
 *      ISO 68-1 60° metric (external h3 = 0.61343 P, crest flat P/8) — Normative Tier;
 *      ASME B1.20.1 NPT 60° (h = 0.8 P, flat 0.033 P min) — Normative Tier;
 *      ISO 7-1 / EN 10226 BSPT and BS 84 Whitworth 55° (h = 0.640327 P, H/6 truncation) — Normative Tier;
 *      ASME B1.5 ACME 29° (h = 0.5 P, flat 0.3707 P) and ISO 2904 trapezoidal 30°
 *      (h = 0.5 P, flat 0.366 P) — Normative Tier. Root / crest radii are drawn as flats.
 *  - Taper pipe threads: 1:16 on diameter, half-angle atan(1/32) = 1°47′24″
 *    (ASME B1.20.1 §2, ISO 7-1 §4) — Normative Tier; size tables below.
 */
import * as THREE from 'three';
import { tri, soup, capTriangles, newellNormal } from './advancedFeatures';

type P2 = { x: number; y: number };

export type ThreadFormId = 'iso60' | 'npt' | 'bspt' | 'whitworth55' | 'acme29' | 'trap30';
export type HelixProfile = 'circle' | 'sketch' | ThreadFormId;

export interface ThreadFormSpec {
  label: string;
  std: string;
  /** included flank angle, degrees */
  angle: number;
  /** thread depth, × pitch */
  depth: number;
  /** crest flat of the external thread, × pitch (the groove is P minus this at the crest line) */
  crestFlat: number;
}

export const THREAD_FORMS: Record<ThreadFormId, ThreadFormSpec> = {
  iso60: { label: 'ISO metric 60°', std: 'ISO 68-1', angle: 60, depth: 0.61343, crestFlat: 0.125 },
  npt: { label: 'NPT 60°', std: 'ASME B1.20.1', angle: 60, depth: 0.8, crestFlat: 0.033 },
  bspt: { label: 'BSPT 55°', std: 'ISO 7-1 / EN 10226', angle: 55, depth: 0.640327, crestFlat: 0.1667 },
  whitworth55: { label: 'Whitworth 55°', std: 'BS 84', angle: 55, depth: 0.640327, crestFlat: 0.1667 },
  acme29: { label: 'ACME 29°', std: 'ASME B1.5', angle: 29, depth: 0.5, crestFlat: 0.3707 },
  trap30: { label: 'Trapez 30°', std: 'ISO 2904', angle: 30, depth: 0.5, crestFlat: 0.366 },
};

/** 1:16 taper on diameter → half-angle atan(1/32) = 1.78991° (1°47′24″). */
export const PIPE_TAPER_DEG = (Math.atan(1 / 32) * 180) / Math.PI;

/**
 * Thread section in the meridional plane: x = radial offset from the reference radius,
 * y = axial offset. 'groove' (cut) hangs inwards from the major line (external) or outwards
 * from the minor line (internal) and runs `pad` past it so the boolean is clean; 'tooth'
 * (boss) stands on the minor line of an external core.
 */
export function threadSection(form: ThreadFormSpec, pitch: number, kind: 'groove' | 'tooth', internal = false): P2[] {
  const t = Math.tan(((form.angle / 2) * Math.PI) / 180);
  const h = form.depth * pitch;
  const w0 = pitch * (1 - form.crestFlat); // groove width on the crest line
  const wr = Math.max(0.02 * pitch, w0 - 2 * h * t); // groove width at the root
  const pad = 0.1 * pitch;
  let pts: P2[];
  if (kind === 'groove') {
    // the flanks run on past the crest line (no corner lies on the blank surface — a vertex
    // exactly on the boolean partner's face leaves slits) but stop at 0.49 P so turns never touch
    const lim = 0.49 * pitch;
    const uc = Math.min(pad, (lim - w0 / 2) / t);
    const top = uc < pad
      ? [{ x: uc, y: lim }, { x: pad, y: lim }]
      : [{ x: pad, y: w0 / 2 + pad * t }];
    pts = [
      { x: -h, y: -wr / 2 }, { x: -h, y: wr / 2 },
      ...top,
      ...[...top].reverse().map((q) => ({ x: q.x, y: -q.y })),
    ];
  } else {
    const tb = pitch - wr, tt = Math.max(0.02 * pitch, form.crestFlat * pitch);
    pts = [
      { x: -pad, y: -tb / 2 }, { x: 0, y: -tb / 2 }, { x: h, y: -tt / 2 },
      { x: h, y: tt / 2 }, { x: 0, y: tb / 2 }, { x: -pad, y: tb / 2 },
    ];
  }
  return internal ? pts.map((p) => ({ x: -p.x, y: p.y })) : pts;
}

export interface HelixSweepParams {
  /** helix reference radius at the start (z = 0), mm */
  radius: number;
  pitch: number;
  turns: number;
  /** taper half-angle, degrees: + widens along +Z, − narrows */
  taperDeg: number;
  leftHand: boolean;
}

/** Axial extent and innermost radius of a section (for validation). */
export function sectionExtent(section: P2[]) {
  const ys = section.map((p) => p.y), xs = section.map((p) => p.x);
  return { axial: Math.max(...ys) - Math.min(...ys), minX: Math.min(...xs) };
}

/**
 * Sweep a closed meridional section along a (conical) helix. Point (u, v) of the section at
 * angle θ: radius R(θ) + u, height z(θ) + v with z = P·θ/2π and R = R0 + z·tan(taper).
 */
export function helixSectionSolid(sectionIn: P2[], p: HelixSweepParams): THREE.BufferGeometry | null {
  if (sectionIn.length < 3 || !(p.pitch > 0) || !(p.turns > 0)) return null;
  const hand = p.leftHand ? -1 : 1;
  const tanT = Math.tan((p.taperDeg * Math.PI) / 180);
  const total = p.turns * 2 * Math.PI;
  const steps = Math.min(6000, Math.max(36, Math.ceil(p.turns * 96)));
  const at = (th: number, s: P2) => {
    const z = (p.pitch * th) / (2 * Math.PI);
    const r = p.radius + z * tanT + s.x;
    return new THREE.Vector3(r * Math.cos(th), hand * r * Math.sin(th), z + s.y);
  };
  let section = sectionIn;
  // orient the section so its normal follows the sweep direction (loft convention)
  const ring0 = section.map((s) => at(0, s));
  const T0 = at(1e-3, { x: 0, y: 0 }).sub(at(0, { x: 0, y: 0 }));
  if (newellNormal(ring0).dot(T0) < 0) section = [...section].reverse();
  const m = section.length;
  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i <= steps; i++) {
    const th = (total * i) / steps;
    rings.push(section.map((s) => at(th, s)));
  }
  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const A = rings[i], B = rings[i + 1];
    for (let j = 0; j < m; j++) {
      const a = A[j], b = A[(j + 1) % m], c = B[(j + 1) % m], d = B[j];
      tri(out, a, b, c);
      tri(out, a, c, d);
    }
  }
  const Te = at(total, { x: 0, y: 0 }).sub(at(total - 1e-3, { x: 0, y: 0 }));
  capTriangles(out, rings[0], T0.clone().negate());
  capTriangles(out, rings[steps], Te);
  return soup(out);
}

/**
 * Blank turned to the thread cone over the threaded length: the sleeve outside the major
 * cone (external) or the solid core inside the minor cone (internal), z ∈ [−1, length].
 * Subtracted before the groove so crests end on the cone like a turned taper pipe end.
 */
export function taperBlankTool(r0: number, taperDeg: number, length: number, internal: boolean, pitch: number): THREE.BufferGeometry {
  const tanT = Math.tan((taperDeg * Math.PI) / 180);
  const r = (z: number) => r0 + z * tanT;
  const z0 = -1, z1 = length;
  const big = Math.max(r(z0), r(z1)) + 4 * pitch + 2;
  // (radius, z) polygon revolved about +Z
  const poly: [number, number][] = internal
    ? [[0, z0], [r(z0), z0], [r(z1), z1], [0, z1]]
    : [[r(z0), z0], [big, z0], [big, z1], [r(z1), z1]];
  const S = 96;
  const out: number[] = [];
  const P = (pr: number, z: number, k: number) => new THREE.Vector3(pr * Math.cos((2 * Math.PI * k) / S), pr * Math.sin((2 * Math.PI * k) / S), z);
  for (let k = 0; k < S; k++) {
    for (let i = 0; i < poly.length; i++) {
      const [ra, za] = poly[i], [rb, zb] = poly[(i + 1) % poly.length];
      const A0 = P(ra, za, k), B0 = P(rb, zb, k), A1 = P(ra, za, k + 1), B1 = P(rb, zb, k + 1);
      if (rb > 1e-9) tri(out, A0, B0, B1);
      if (ra > 1e-9) tri(out, A0, B1, A1);
    }
  }
  return soup(out);
}

// ───────────────────────────── taper pipe thread tables ─────────────────────────────

export interface PipeThreadSize {
  size: string;
  tpi: number;
  /** major diameter at the small end of the external thread, mm */
  majorSmall: number;
  /** threaded length, mm (NPT: effective thread L2; BSPT: gauge length + fitting allowance) */
  length: number;
  /** reference value printed in the panel */
  ref: string;
}

/**
 * ASME B1.20.1-2013 Table 2: OD, TPI, E0 (pitch Ø at the small end), L2 (effective thread),
 * inches. Major Ø at the small end = E0 + h with h = 0.8 P.
 */
const NPT_TABLE: [string, number, number, number][] = [
  // size, TPI, E0 (in), L2 (in)
  ['1/16', 27, 0.27118, 0.2611],
  ['1/8', 27, 0.36351, 0.2639],
  ['1/4', 18, 0.47739, 0.4018],
  ['3/8', 18, 0.61201, 0.4078],
  ['1/2', 14, 0.75843, 0.5337],
  ['3/4', 14, 0.96768, 0.5457],
  ['1', 11.5, 1.21363, 0.6828],
  ['1-1/4', 11.5, 1.55713, 0.7068],
  ['1-1/2', 11.5, 1.79609, 0.7235],
  ['2', 11.5, 2.26902, 0.7565],
];

/**
 * ISO 7-1:1994 Table 1: TPI, major Ø at the gauge plane (mm), basic gauge length (mm).
 * The threaded length used here (gauge length + 2.5 threads) is a modelling default
 * (Heuristic Tier) — check the useful-thread column of ISO 7-1 for the fitting at hand.
 */
const BSPT_TABLE: [string, number, number, number][] = [
  // size, TPI, major Ø at gauge plane (mm), gauge length (mm)
  ['1/16', 28, 7.723, 4.0],
  ['1/8', 28, 9.728, 4.0],
  ['1/4', 19, 13.157, 6.0],
  ['3/8', 19, 16.662, 6.4],
  ['1/2', 14, 20.955, 8.2],
  ['3/4', 14, 26.441, 9.5],
  ['1', 11, 33.249, 10.4],
  ['1-1/4', 11, 41.910, 12.7],
  ['1-1/2', 11, 47.803, 12.7],
  ['2', 11, 59.614, 15.9],
];

const IN = 25.4;

export function pipeThreadSizes(std: 'npt' | 'bspt'): PipeThreadSize[] {
  if (std === 'npt') {
    return NPT_TABLE.map(([size, tpi, e0, l2]) => {
      const p = IN / tpi;
      return { size, tpi, majorSmall: e0 * IN + 0.8 * p, length: l2 * IN, ref: `E0 = ${(e0 * IN).toFixed(3)} mm · L2 = ${(l2 * IN).toFixed(2)} mm` };
    });
  }
  return BSPT_TABLE.map(([size, tpi, dg, lg]) => {
    const p = IN / tpi;
    return { size, tpi, majorSmall: dg - lg / 16, length: lg + 2.5 * p, ref: `d = ${dg.toFixed(3)} mm @ ${lg} mm` };
  });
}

/** Helix parameters that cut the named external (or internal) taper pipe thread. */
export function pipeThreadPreset(std: 'npt' | 'bspt', size: string, internal = false) {
  const s = pipeThreadSizes(std).find((x) => x.size === size);
  if (!s) return null;
  const pitch = IN / s.tpi;
  const form = THREAD_FORMS[std];
  // groove reference: major line for external, minor line for internal threads
  const radius = (internal ? s.majorSmall - 2 * form.depth * pitch : s.majorSmall) / 2;
  return { profile: std as ThreadFormId, pitch, taperDeg: PIPE_TAPER_DEG, radius, turns: s.length / pitch, length: s.length, size: s };
}
