/**
 * Pure geometry for the VR calculator desk models (no React, no DOM): family detection, input →
 * dimension mapping and BufferGeometry builders. Dimensions are DISPLAY geometry taken from the
 * calculator's own inputs / outputs; nothing here computes an engineering result.
 *
 * Methodology (AGENTS.md §6.1), per family:
 *  - gear: involute tooth outlines (ISO 21771 / ISO 53), pairs at the engine's centre distance, planetary
 *    and worm sets phased to mesh — see xrCalcGearGeo.ts.
 *  - shaft: plain cylinder of the input diameter and length (no invented shoulders).
 *  - bar: the non-circular section the torsion engine uses (rectangle a×b, ellipse 2a×2b, equilateral
 *    triangle a), prism length 5× the largest section size (display only — the engine works per metre).
 *  - bolt: ISO 4017 hex head (s, k table), ISO 68-1 thread profile rings at the real pitch, root at the
 *    engine's minor diameter (else d₃ = d − 1.22687 P, ISO 724). Thread rings are not helical (display).
 *  - spring: helix from d, D, n; closed end coils (n_t = n + 2) and active pitch p = d + 1.15·s/n from the
 *    engine's deflection s, i.e. the EN 13906-1 minimum free length with its ~15 % coil clearance.
 *  - beam: section from the inputs; deflection curve shape from Euler–Bernoulli (central point load:
 *    3ξ − 4ξ³; cantilever end load: ξ²(3 − ξ)/2), magnitude from the engine, exaggerated for display.
 *  - rcSection: ACI 318 rectangular section b×h with the engine's Whitney block depth a and the tension
 *    steel layer at the cover cc (band of equal area As, thickened to ≥ 3 % h so it shows).
 *  - bearing: ISO 15 boundary dimensions d, D, B from the catalogue row of the chosen model; ball size
 *    D_w ≈ 0.3 (D − d) and count from a 1.55 D_w spacing are heuristic (catalogues do not list them).
 *
 * Every builder returns one merged geometry (one draw call) with creased normals, y-up, sitting on y = 0,
 * centred on x/z and fitted into `box` metres (height ≤ DESK_MAX_H_M). An optional accent geometry (cyan,
 * second draw call) shares the body's fit transform. A whole desk model stays under DESK_TRIANGLE_BUDGET.
 */

import * as THREE from 'three';
import { toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { getBearing } from '@/data/bearingStandards';
import { gearSetGeometry, pairSet, planetarySet, wormSet, type GearSet } from './xrCalcGearGeo';

export type VisualFamily = 'gear' | 'shaft' | 'bar' | 'bolt' | 'spring' | 'beam' | 'rcSection' | 'bearing' | 'none';

/** Triangle cap of one desk model (body + accent). */
export const DESK_TRIANGLE_BUDGET = 12000;
/** Kept for callers of the previous single-mesh cap. */
export const MAX_TRIANGLES = DESK_TRIANGLE_BUDGET;
export const DESK_BOX_M = 0.3;
/** Height cap so a model never reaches up into the panels above the desk. */
export const DESK_MAX_H_M = 0.18;

const KEYWORDS: [VisualFamily, RegExp][] = [
  ['none', /(foundation|soil)/],
  ['gear', /(gear|spur|planetary|worm)/],
  ['spring', /spring/],
  ['bolt', /(bolt|fastener|thread|screw)/],
  ['rcSection', /concrete/],
  ['beam', /(beam|sfd|bmd|cantilever)/],
  ['bar', /non-circular/],
  ['shaft', /(shaft|torsion)/],
  ['bearing', /bearing/],
];

/** Picks the model family from the registry key, then the schema id, then category / title (first hit wins). */
export function detectFamily(calcKey: string, schemaId = '', category = '', title = ''): VisualFamily {
  for (const hay of [calcKey, schemaId, `${category} ${title}`]) {
    const h = hay.toLowerCase();
    for (const [fam, re] of KEYWORDS) if (re.test(h)) return fam;
  }
  return 'none';
}

type Vals = Record<string, number | string | boolean>;
type Outs = Record<string, number>;

function num(v: Vals, keys: string[], fallback: number): number {
  for (const k of keys) {
    const x = v[k];
    if (typeof x === 'number' && Number.isFinite(x)) return x;
  }
  return fallback;
}

function has(v: Vals, k: string): boolean {
  return typeof v[k] === 'number' && Number.isFinite(v[k] as number);
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const pos = (x: number | undefined) => (typeof x === 'number' && Number.isFinite(x) && x > 0 ? x : undefined);

// ----------------------------------------------------------------------------- helpers

export function triangleCount(g: THREE.BufferGeometry): number {
  return g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
}

export function vertexCount(g: THREE.BufferGeometry): number {
  return g.getAttribute('position')?.count ?? 0;
}

/** Signed volume of a closed triangle mesh (> 0 when the faces wind outwards). */
export function signedVolume(g0: THREE.BufferGeometry): number {
  const g = g0.index ? g0.toNonIndexed() : g0;
  const p = g.getAttribute('position');
  const a = new THREE.Vector3();
  const b = new THREE.Vector3();
  const c = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i + 2 < p.count; i += 3) {
    a.fromBufferAttribute(p, i);
    b.fromBufferAttribute(p, i + 1);
    c.fromBufferAttribute(p, i + 2);
    v += a.dot(b.cross(c)) / 6;
  }
  if (g !== g0) g.dispose();
  return v;
}

const CREASE = (40 * Math.PI) / 180;

/**
 * Concatenates geometries into one non-indexed geometry (position + normal) with creased normals:
 * smooth around revolved / curved surfaces, crisp at edges sharper than 40°. Inputs are disposed.
 */
export function mergeGeos(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  let count = 0;
  const parts = list.map((g0) => {
    const g = g0.index ? g0.toNonIndexed() : g0;
    count += g.getAttribute('position').count;
    return { g, g0 };
  });
  const pos = new Float32Array(count * 3);
  let o = 0;
  for (const { g, g0 } of parts) {
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++, o += 3) {
      pos[o] = p.getX(i);
      pos[o + 1] = p.getY(i);
      pos[o + 2] = p.getZ(i);
    }
    if (g !== g0) g.dispose();
    g0.dispose();
  }
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const out = toCreasedNormals(raw, CREASE);
  if (out !== raw) raw.dispose();
  return out;
}

export interface Fit {
  s: number;
  dx: number;
  dy: number;
  dz: number;
}

/** Centres on x/z, rests on y = 0 and scales uniformly to fit `box` (largest extent) and `maxH` (height). */
export function fitToBox(g: THREE.BufferGeometry, box = DESK_BOX_M, maxH = DESK_MAX_H_M): Fit {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const max = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z, 1e-9);
  const h = Math.max(b.max.y - b.min.y, 1e-9);
  const fit: Fit = { s: Math.min(box / max, maxH / h), dx: -(b.min.x + b.max.x) / 2, dy: -b.min.y, dz: -(b.min.z + b.max.z) / 2 };
  applyFit(g, fit);
  return fit;
}

export function applyFit(g: THREE.BufferGeometry, f: Fit): THREE.BufferGeometry {
  g.translate(f.dx, f.dy, f.dz);
  g.scale(f.s, f.s, f.s);
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

export interface Built {
  body: THREE.BufferGeometry;
  accent: THREE.BufferGeometry | null;
}

/** Lathe of a closed (radius, axial) loop, wound outwards whatever the loop direction. */
function closedLathe(loop: [number, number][], segments: number): THREE.BufferGeometry {
  const make = (pts: [number, number][]) => new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), segments);
  const closed = [...loop, loop[0]];
  const g = make(closed);
  if (signedVolume(g) >= 0) return g;
  g.dispose();
  return make([...closed].reverse());
}

// ----------------------------------------------------------------------------- gear

export type GearParams =
  | { kind: 'pair'; m: number; z1: number; z2: number; alpha: number; beta: number; b: number; x1: number; x2: number; a?: number; da1?: number; df1?: number; mt?: number }
  | { kind: 'single'; m: number; z1: number; alpha: number; beta: number; b: number; x1: number; mt?: number }
  | { kind: 'planetary'; m: number; zs: number; zp: number; zr: number; N: number; b: number; beta: number; mt?: number }
  | { kind: 'worm'; m: number; z1: number; z2: number; d1: number; alpha: number; a?: number };

const zClamp = (z: number) => Math.round(clamp(z, 6, 400));

export function gearParams(v: Vals, outputs: Outs = {}): GearParams {
  const m = clamp(num(v, ['m', 'mn', 'module'], 3), 0.2, 50);
  const alpha = clamp(num(v, ['alpha', 'pressureAngle'], 20), 10, 35);
  const beta = clamp(num(v, ['helixAngle', 'beta'], 0), -45, 45);
  const b = clamp(num(v, ['b', 'F', 'faceWidth'], 10 * m), 1, 2000);
  if (has(v, 'zs') && has(v, 'zp')) {
    const zs = zClamp(num(v, ['zs'], 18));
    const zp = zClamp(num(v, ['zp'], 18));
    return { kind: 'planetary', m, zs, zp, zr: zClamp(pos(outputs.zr) ?? zs + 2 * zp), N: Math.round(clamp(num(v, ['N'], 3), 1, 12)), b, beta, mt: pos(outputs.mt) };
  }
  const z1raw = num(v, ['z1', 'Np'], 20);
  if (z1raw < 6 && has(v, 'z2')) {
    // worm: z1 = number of starts, the wheel carries z2 teeth
    return { kind: 'worm', m, z1: Math.round(clamp(z1raw, 1, 6)), z2: zClamp(num(v, ['z2'], 40)), d1: clamp(num(v, ['d1'], 10 * m), 2 * m, 2000), alpha, a: pos(outputs.a) };
  }
  const z1 = zClamp(z1raw);
  const x1 = clamp(num(v, ['x1'], 0), -1, 1.5);
  if (has(v, 'z2') || has(v, 'Ng')) {
    return {
      kind: 'pair',
      m,
      z1,
      z2: zClamp(num(v, ['z2', 'Ng'], 40)),
      alpha,
      beta,
      b,
      x1,
      x2: clamp(num(v, ['x2'], 0), -1, 1.5),
      a: pos(outputs.a),
      da1: pos(outputs.da1),
      df1: pos(outputs.df1),
      mt: pos(outputs.mt),
    };
  }
  return { kind: 'single', m, z1, alpha, beta, b, x1, mt: pos(outputs.mt) };
}

export function gearSet(p: GearParams): GearSet {
  switch (p.kind) {
    case 'planetary':
      return planetarySet({ m: p.m, zs: p.zs, zp: p.zp, zr: p.zr, N: p.N, b: p.b, betaDeg: p.beta, mt: p.mt });
    case 'worm':
      return wormSet({ m: p.m, z1: p.z1, z2: p.z2, d1: p.d1, alphaDeg: p.alpha, a: p.a });
    case 'single': {
      const s = pairSet({ m: p.m, z1: p.z1, z2: p.z1, alphaDeg: p.alpha, betaDeg: p.beta, b: p.b, x1: p.x1, x2: 0, mt: p.mt });
      return { gears: [s.gears[0]] };
    }
    default:
      return pairSet({ m: p.m, z1: p.z1, z2: p.z2, alphaDeg: p.alpha, betaDeg: p.beta, b: p.b, x1: p.x1, x2: p.x2, a: p.a, da1: p.da1, df1: p.df1, mt: p.mt });
  }
}

/** Gear set lying flat on the desk (axes vertical), cyan pitch circles just above the faces. */
export function buildGear(p: GearParams, box = DESK_BOX_M): Built {
  const geo = gearSetGeometry(gearSet(p));
  const body = mergeGeos(geo.body);
  const fit = fitToBox(body, box * 0.9);
  const accent = geo.accent.length ? mergeGeos(geo.accent) : null;
  if (accent) applyFit(accent, fit);
  return { body, accent };
}

// ----------------------------------------------------------------------------- shaft

export interface ShaftParams {
  diameter: number;
  length: number;
}

export function shaftParams(v: Vals, outputs: Outs = {}): ShaftParams {
  const d = num(v, ['d', 'diameter', 'dia'], outputs.dReq ?? 30);
  const L = num(v, ['length', 'L'], d * 8);
  return { diameter: clamp(d, 1, 1000), length: clamp(L, 5, 20000) };
}

/** Plain round shaft of the input diameter and length, lying along x. */
export function buildShaft(p: ShaftParams, box = DESK_BOX_M): Built {
  const cyl = new THREE.CylinderGeometry(p.diameter / 2, p.diameter / 2, p.length, 40, 1);
  cyl.rotateZ(Math.PI / 2);
  const geo = mergeGeos([cyl]);
  fitToBox(geo, box);
  return { body: geo, accent: null };
}

// ----------------------------------------------------------------------------- non-circular bar

export interface BarParams {
  shape: 'rect' | 'ellipse' | 'triangle';
  a: number;
  b: number;
}

export function barParams(v: Vals): BarParams {
  const code = Math.round(num(v, ['shape'], 0));
  return { shape: code === 1 ? 'ellipse' : code === 2 ? 'triangle' : 'rect', a: clamp(num(v, ['a'], 40), 0.5, 5000), b: clamp(num(v, ['b'], 20), 0.5, 5000) };
}

/** Prism of the torsion section, lying along x. */
export function buildBar(p: BarParams, box = DESK_BOX_M): Built {
  const s = new THREE.Shape();
  let size: number;
  if (p.shape === 'ellipse') {
    s.absellipse(0, 0, p.a, p.b, 0, Math.PI * 2, false, 0);
    size = 2 * Math.max(p.a, p.b);
  } else if (p.shape === 'triangle') {
    const h = (p.a * Math.sqrt(3)) / 2;
    s.moveTo(-p.a / 2, 0);
    s.lineTo(p.a / 2, 0);
    s.lineTo(0, h);
    s.closePath();
    size = p.a;
  } else {
    s.moveTo(-p.a / 2, -p.b / 2);
    s.lineTo(p.a / 2, -p.b / 2);
    s.lineTo(p.a / 2, p.b / 2);
    s.lineTo(-p.a / 2, p.b / 2);
    s.closePath();
    size = Math.max(p.a, p.b);
  }
  const ext = new THREE.ExtrudeGeometry(s, { depth: 5 * size, bevelEnabled: false, steps: 1, curveSegments: 48 });
  ext.rotateY(Math.PI / 2); // extrusion z → x
  const geo = mergeGeos([ext]);
  fitToBox(geo, box);
  return { body: geo, accent: null };
}

// ----------------------------------------------------------------------------- bolt

export interface BoltParams {
  diameter: number;
  /** shank length under the head; null = thread only (no length input) */
  length: number | null;
  pitch: number;
  /** thread root diameter */
  minor: number;
}

export function boltParams(v: Vals, outputs: Outs = {}): BoltParams {
  const d = clamp(num(v, ['diameter', 'nominalDia', 'd'], 12), 1, 100);
  const P = clamp(num(v, ['pitch', 'P'], d * 0.15), d * 0.05, d * 0.5);
  const minor = pos(outputs.minorDiameter) ?? pos(outputs.minorDia) ?? d - 1.22687 * P;
  return {
    diameter: d,
    length: has(v, 'length') || has(v, 'L') ? clamp(num(v, ['length', 'L'], d * 4), d, 1000) : null,
    pitch: P,
    minor: clamp(minor, d * 0.5, d * 0.98),
  };
}

/** ISO 4017 hex head: width across flats s and head height k for the coarse M sizes. */
const ISO4017: [number, number, number][] = [
  [3, 5.5, 2], [4, 7, 2.8], [5, 8, 3.5], [6, 10, 4], [8, 13, 5.3], [10, 16, 6.4], [12, 18, 7.5], [14, 21, 8.8],
  [16, 24, 10], [20, 30, 12.5], [24, 36, 15], [30, 46, 18.7], [36, 55, 22.5], [42, 65, 26], [48, 75, 30],
];

export function hexHead(d: number): { s: number; k: number } {
  const row = ISO4017.find((r) => Math.abs(r[0] - d) < 1e-6);
  return row ? { s: row[1], k: row[2] } : { s: 1.5 * d, k: 0.62 * d };
}

export const BOLT_TURNS_MAX = 24;

/** Hex head + ISO 68-1 thread profile rings, lying along x (head at +x). Thread only when no length is given. */
export function buildBolt(p: BoltParams, box = DESK_BOX_M): Built {
  const d = p.diameter;
  const r = d / 2;
  const rm = p.minor / 2;
  const L = p.length ?? Math.min(BOLT_TURNS_MAX, 10) * p.pitch;
  const turns = Math.min(BOLT_TURNS_MAX, Math.max(2, Math.floor((p.length ? L * 0.8 : L) / p.pitch)));
  const pt = p.pitch;
  const threadLen = turns * pt;
  const prof: [number, number][] = [[0.0001, 0], [rm, 0]];
  // one pitch from root centre: root flat P/4, flanks, crest flat P/8 (ISO 68-1 basic profile)
  for (let i = 0; i < turns; i++) {
    const y = i * pt;
    prof.push([rm, y + pt * 0.125], [r, y + pt * 0.4375], [r, y + pt * 0.5625], [rm, y + pt * 0.875], [rm, y + pt]);
  }
  if (L > threadLen + 1e-9) prof.push([r, threadLen + pt * 0.3], [r, L]);
  prof.push([0.0001, L]);
  const shank = new THREE.LatheGeometry(prof.map(([x, y]) => new THREE.Vector2(x, y)), 24);
  const parts: THREE.BufferGeometry[] = [shank];
  if (p.length) {
    const { s, k } = hexHead(d);
    const head = new THREE.CylinderGeometry(s / Math.sqrt(3), s / Math.sqrt(3), k, 6, 1); // circumradius = s/√3
    head.translate(0, L + k / 2, 0);
    parts.push(head);
  }
  const geo = mergeGeos(parts);
  // lying on the desk along x, head to the right (a standing slender bolt would be capped to a sliver)
  geo.rotateZ(-Math.PI / 2);
  fitToBox(geo, box);
  return { body: geo, accent: null };
}

// ----------------------------------------------------------------------------- spring

export interface SpringParams {
  wire: number;
  coil: number;
  turns: number;
  /** active pitch (mm) */
  pitch: number;
}

export function springParams(v: Vals, outputs: Outs = {}): SpringParams {
  const wire = clamp(num(v, ['d', 'wire'], 5), 0.1, 100);
  const turns = clamp(num(v, ['Na', 'n', 'turns'], 10), 1, 40);
  const travel = pos(outputs.delta) ?? 0;
  return {
    wire,
    coil: clamp(num(v, ['D', 'Dm', 'coil'], 40), wire * 2.5, 1000),
    turns,
    pitch: clamp(wire + (1.15 * travel) / turns, wire * 1.05, wire * 20),
  };
}

export const SPRING_SEGMENTS_MAX = 240;

/** Helix tube along y: active coils at the free pitch, one closed end coil (pitch = wire) at each end. */
export function buildSpring(p: SpringParams, box = DESK_BOX_M): Built {
  const R = p.coil / 2;
  const total = p.turns + 2;
  const n = Math.min(SPRING_SEGMENTS_MAX, Math.max(32, Math.round(total * 14)));
  const height = (t: number) => {
    // t in turns from 0..total: first and last turn closed, the rest at the active pitch
    if (t <= 1) return t * p.wire;
    if (t >= total - 1) return p.wire + p.turns * p.pitch + (t - total + 1) * p.wire;
    return p.wire + (t - 1) * p.pitch;
  };
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const t = (i / n) * total;
    const a = t * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * R, height(t) + p.wire / 2, Math.sin(a) * R));
  }
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false), n, p.wire / 2, 10, false);
  const capA = new THREE.SphereGeometry(p.wire / 2, 10, 6);
  capA.translate(pts[0].x, pts[0].y, pts[0].z);
  const capB = new THREE.SphereGeometry(p.wire / 2, 10, 6);
  capB.translate(pts[n].x, pts[n].y, pts[n].z);
  const geo = mergeGeos([tube, capA, capB]);
  fitToBox(geo, box);
  return { body: geo, accent: null };
}

// ----------------------------------------------------------------------------- beam

export interface BeamParams {
  length: number;
  height: number;
  width: number;
  web: number;
  flange: number;
  profile: 'I' | 'box' | 'channel' | 'rect';
  support: 'simple' | 'cantilever';
  /** load position as a fraction of the span (engine input `a` when present) */
  loadAt: number;
  /** Engine-reported max deflection in mm (0 when the calculator reports none). */
  deflection: number;
}

export function beamParams(v: Vals, outputs: Outs = {}): BeamParams {
  const length = clamp(num(v, ['length', 'L'], 1000), 1, 1e6);
  const h = clamp(num(v, ['height', 'h'], length / 12), length * 0.002, length);
  const code = num(v, ['profileType'], 0);
  const support = num(v, ['supportType'], 1) === 2 ? 'cantilever' : 'simple';
  return {
    length,
    height: h,
    width: clamp(num(v, ['width', 'b'], h * 0.5), length * 0.002, length),
    web: clamp(num(v, ['webThk', 'tw'], h * 0.08), h * 0.01, h),
    flange: clamp(num(v, ['flangeThk', 'tf'], h * 0.1), h * 0.01, h),
    profile: code === 1 ? 'I' : code === 2 ? 'box' : code === 3 ? 'channel' : 'rect',
    support,
    loadAt: has(v, 'a') && has(v, 'L') ? clamp(num(v, ['a'], 0) / length, 0, 1) : support === 'cantilever' ? 1 : 0.5,
    deflection: Math.abs(outputs.deflection ?? 0),
  };
}

/** Visual exaggeration of the deflection curve: true scale, raised so it shows (drawn sag ≤ 12 % of the span). */
export function beamExaggeration(deflectionMm: number, lengthMm: number): number {
  if (!(deflectionMm > 0)) return 1;
  const target = Math.min(lengthMm * 0.12, Math.max(deflectionMm, lengthMm * 0.04));
  return Math.max(1, Math.round(target / deflectionMm));
}

function beamShape(p: BeamParams): THREE.Shape {
  const { height: h, width: w } = p;
  const tw = Math.min(p.web, w * 0.8);
  const tf = Math.min(p.flange, h * 0.45);
  const s = new THREE.Shape();
  const poly = (pts: [number, number][]) => {
    pts.forEach(([x, y], i) => (i === 0 ? s.moveTo(x, y) : s.lineTo(x, y)));
    s.closePath();
  };
  const rect: [number, number][] = [[-w / 2, 0], [w / 2, 0], [w / 2, h], [-w / 2, h]];
  if (p.profile === 'I') {
    poly([[-w / 2, 0], [w / 2, 0], [w / 2, tf], [tw / 2, tf], [tw / 2, h - tf], [w / 2, h - tf], [w / 2, h], [-w / 2, h], [-w / 2, h - tf], [-tw / 2, h - tf], [-tw / 2, tf], [-w / 2, tf]]);
  } else if (p.profile === 'channel') {
    poly([[-w / 2, 0], [w / 2, 0], [w / 2, tf], [-w / 2 + tw, tf], [-w / 2 + tw, h - tf], [w / 2, h - tf], [w / 2, h], [-w / 2, h]]);
  } else if (p.profile === 'box') {
    poly(rect);
    const t = Math.min(tw, w * 0.3, h * 0.3);
    const hole = new THREE.Path();
    hole.moveTo(-w / 2 + t, t);
    hole.lineTo(-w / 2 + t, h - t);
    hole.lineTo(w / 2 - t, h - t);
    hole.lineTo(w / 2 - t, t);
    hole.closePath();
    s.holes.push(hole);
  } else poly(rect);
  return s;
}

const BEAM_STEPS = 32;

/** Normalised deflection shape (0..1) at ξ = x/L (Euler–Bernoulli). Display only — the magnitude comes from the engine. */
export function deflectionShape(xi: number, support: 'simple' | 'cantilever'): number {
  const x = clamp(xi, 0, 1);
  if (support === 'cantilever') return (x * x * (3 - x)) / 2; // fixed at ξ = 0, end load at ξ = 1
  const s = Math.min(x, 1 - x);
  return 3 * s - 4 * s * s * s; // central point load
}

/** Beam along x from 0 (left support / fixed wall) to L; vertices follow the exaggerated deflection. Cyan load arrow. */
export function buildBeam(p: BeamParams, box = DESK_BOX_M): Built {
  const L = p.length;
  const dy = p.deflection * beamExaggeration(p.deflection, L);
  const beam = new THREE.ExtrudeGeometry(beamShape(p), { depth: L, bevelEnabled: false, steps: BEAM_STEPS });
  const bp = beam.getAttribute('position');
  for (let i = 0; i < bp.count; i++) bp.setY(i, bp.getY(i) - dy * deflectionShape(bp.getZ(i) / L, p.support));
  beam.rotateY(Math.PI / 2); // (x, y, z) → (z, y, −x): the span runs 0 → L along x
  const sup = Math.max(p.height * 0.9, L * 0.03);
  const parts: THREE.BufferGeometry[] = [beam];
  if (p.support === 'cantilever') {
    const wall = new THREE.BoxGeometry(sup * 0.6, p.height * 3, Math.max(p.width, p.height) * 2);
    wall.translate(-sup * 0.3, p.height * 0.5, 0);
    parts.push(wall);
  } else {
    // supports right under the beam ends (zero deflection there): triangular pin / roller blocks
    for (const x of [0, L]) {
      const c = new THREE.ConeGeometry(sup * 0.6, sup, 3, 1);
      c.translate(x, -sup / 2, 0);
      parts.push(c);
    }
  }
  const body = mergeGeos(parts);
  const fit = fitToBox(body, box);
  // load arrow pointing down onto the top face at the load position (raw units, then the same fit)
  const alen = Math.max(p.height * 1.2, L * 0.08);
  const shaft = new THREE.CylinderGeometry(L * 0.004, L * 0.004, alen, 8);
  const tip = new THREE.ConeGeometry(L * 0.014, L * 0.03, 8);
  tip.rotateX(Math.PI);
  tip.translate(0, -alen / 2 - L * 0.015, 0);
  const arrow = mergeGeos([shaft, tip]);
  const xl = clamp(p.loadAt, 0.02, 0.98);
  arrow.translate(xl * L, p.height + alen / 2 + L * 0.03 - dy * deflectionShape(xl, p.support), 0);
  applyFit(arrow, fit);
  return { body, accent: arrow };
}

// ----------------------------------------------------------------------------- reinforced concrete section

export interface RcParams {
  b: number;
  h: number;
  cover: number;
  As: number;
  /** Whitney stress-block depth from the engine (0 when not reported) */
  a: number;
}

export function rcParams(v: Vals, outputs: Outs = {}): RcParams {
  const h = clamp(num(v, ['h'], 500), 10, 10000);
  const b = clamp(num(v, ['b'], 300), 10, 10000);
  return { b, h, cover: clamp(num(v, ['cc'], 50), 1, h * 0.45), As: clamp(num(v, ['As'], 0), 0, b * h), a: clamp(pos(outputs.a) ?? 0, 0, h) };
}

/** Concrete prism with its section facing the user (+z); cyan compression block and steel layer on that face. */
export function buildRcSection(p: RcParams, box = DESK_BOX_M): Built {
  const depth = 0.8 * p.b;
  const prism = new THREE.BoxGeometry(p.b, p.h, depth);
  prism.translate(0, p.h / 2, 0);
  const body = mergeGeos([prism]);
  const fit = fitToBox(body, box);
  const face = depth / 2 + p.h * 0.004; // just proud of the front face: no z-fighting
  const plates: THREE.BufferGeometry[] = [];
  if (p.a > 0) {
    const blk = new THREE.PlaneGeometry(p.b, p.a);
    blk.translate(0, p.h - p.a / 2, face);
    plates.push(blk);
  }
  if (p.As > 0) {
    const t = Math.max(p.As / p.b, p.h * 0.03);
    const w = p.b - 2 * Math.min(p.cover, p.b / 4);
    const bar = new THREE.PlaneGeometry(w, t);
    bar.translate(0, p.cover, face);
    plates.push(bar);
  }
  const accent = plates.length ? mergeGeos(plates) : null;
  if (accent) applyFit(accent, fit);
  return { body, accent };
}

// ----------------------------------------------------------------------------- rolling bearing

export interface BearingParams {
  code: string;
  d: number;
  D: number;
  B: number;
}

export function bearingParams(v: Vals): BearingParams | null {
  const m = v.model;
  if (m === undefined || m === null || m === '') return null;
  const row = getBearing(String(m));
  return row ? { code: row.code, d: row.d, D: row.D, B: row.B } : null;
}

/** Deep-groove ball bearing lying flat: inner and outer ring with raceway grooves, balls on the pitch circle. */
export function buildBearing(p: BearingParams, box = DESK_BOX_M): Built {
  const Dw = 0.3 * (p.D - p.d);
  const rpc = (p.d + p.D) / 4; // pitch-circle radius
  const rg = 0.52 * Dw; // groove radius (osculation ≈ 0.52)
  const ri = rpc - 0.3 * Dw;
  const ro = rpc + 0.3 * Dw;
  const phi0 = Math.acos(0.3 / 0.52);
  const g = rg * Math.sin(phi0);
  const hb = p.B / 2;
  const N = 10;
  const inner: [number, number][] = [[p.d / 2, -hb], [ri, -hb], [ri, -g]];
  for (let i = 1; i < N; i++) {
    const f = -phi0 + (2 * phi0 * i) / N;
    inner.push([rpc - rg * Math.cos(f), rg * Math.sin(f)]);
  }
  inner.push([ri, g], [ri, hb], [p.d / 2, hb]);
  const outer: [number, number][] = [[ro, -hb], [p.D / 2, -hb], [p.D / 2, hb], [ro, hb], [ro, g]];
  for (let i = N - 1; i > 0; i--) {
    const f = -phi0 + (2 * phi0 * i) / N;
    outer.push([rpc + rg * Math.cos(f), rg * Math.sin(f)]);
  }
  outer.push([ro, -g]);
  const parts: THREE.BufferGeometry[] = [closedLathe(inner, 48), closedLathe(outer, 48)];
  const Z = Math.max(5, Math.floor((2 * Math.PI * rpc) / (1.55 * Dw)));
  for (let i = 0; i < Z; i++) {
    const a = (i / Z) * Math.PI * 2;
    const ball = new THREE.IcosahedronGeometry(Dw / 2, 2);
    ball.translate(Math.cos(a) * rpc, 0, Math.sin(a) * rpc);
    parts.push(ball);
  }
  const body = mergeGeos(parts);
  fitToBox(body, box * 0.9);
  return { body, accent: null };
}

// ----------------------------------------------------------------------------- dispatcher

export function buildFamily(family: VisualFamily, v: Vals, outputs: Outs = {}): Built | null {
  switch (family) {
    case 'gear':
      return buildGear(gearParams(v, outputs));
    case 'shaft':
      return buildShaft(shaftParams(v, outputs));
    case 'bar':
      return buildBar(barParams(v));
    case 'bolt':
      return buildBolt(boltParams(v, outputs));
    case 'spring':
      return buildSpring(springParams(v, outputs));
    case 'beam':
      return buildBeam(beamParams(v, outputs));
    case 'rcSection':
      return buildRcSection(rcParams(v, outputs));
    case 'bearing': {
      const p = bearingParams(v);
      return p ? buildBearing(p) : null;
    }
    default:
      return null;
  }
}

// ----------------------------------------------------------------------------- shared result helpers

/** Numeric view of formatted outputs (text to number) for the display geometry (deflection, required diameter). */
export function outputNumbers(outputs: { key: string; text: string }[]): Outs {
  const r: Outs = {};
  for (const o of outputs) {
    const n = Number(o.text);
    if (Number.isFinite(n)) r[o.key] = n;
  }
  return r;
}

/** Stable key of the dimensions that shape a family's model (unrelated inputs do not rebuild it). */
export function visualKey(family: VisualFamily, v: Vals, outputs: Outs = {}): string {
  switch (family) {
    case 'gear':
      return JSON.stringify(gearParams(v, outputs));
    case 'shaft':
      return JSON.stringify(shaftParams(v, outputs));
    case 'bar':
      return JSON.stringify(barParams(v));
    case 'bolt':
      return JSON.stringify(boltParams(v, outputs));
    case 'spring':
      return JSON.stringify(springParams(v, outputs));
    case 'beam':
      return JSON.stringify(beamParams(v, outputs));
    case 'rcSection':
      return JSON.stringify(rcParams(v, outputs));
    case 'bearing':
      return JSON.stringify(bearingParams(v));
    default:
      return 'none';
  }
}

export type Verdict = 'ok' | 'warn' | 'bad';

/** Pass / fail colour straight from what the engine reports: output threshold flags and warning severities. */
export function resultVerdict(outputs: { warn: boolean }[], warnings: { severity?: string }[]): Verdict {
  if (warnings.some((w) => w.severity === 'critical')) return 'bad';
  if (warnings.length > 0 || outputs.some((o) => o.warn)) return 'warn';
  return 'ok';
}

/** First numeric series the engine returned (array output of 3+ numbers or {x,y} points), for the line chart. */
export function extractSeries(raw: { outputs?: Record<string, { value?: unknown }> } | null): { key: string; points: number[] } | null {
  if (!raw?.outputs) return null;
  for (const [key, o] of Object.entries(raw.outputs)) {
    const val = o?.value;
    if (!Array.isArray(val) || val.length < 3) continue;
    const pts = val.map((e) => (typeof e === 'number' ? e : e && typeof e === 'object' && typeof (e as { y?: unknown }).y === 'number' ? (e as { y: number }).y : NaN));
    if (pts.every((x) => Number.isFinite(x))) return { key, points: pts.slice(0, 400) };
  }
  return null;
}
