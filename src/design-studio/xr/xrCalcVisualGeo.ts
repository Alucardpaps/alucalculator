/**
 * Pure geometry for the VR calculator desk models (no React, no DOM): family detection, input →
 * dimension mapping and BufferGeometry builders. Dimensions are DISPLAY geometry taken from the
 * calculator's own inputs / outputs; nothing here computes an engineering result. The only derived
 * shape is the beam's exaggerated deflection curve, scaled from the engine's reported deflection.
 *
 * Every builder returns one merged geometry (one draw call), y-up, sitting on y = 0, centred on x/z,
 * fitted into a box of `box` metres, and well under 4k triangles for typical inputs. An optional
 * accent geometry (cyan, second draw call) shares the body's fit transform.
 */

import * as THREE from 'three';

export type VisualFamily = 'gear' | 'shaft' | 'bolt' | 'spring' | 'beam' | 'none';

export const MAX_TRIANGLES = 4000;
export const DESK_BOX_M = 0.3;

const KEYWORDS: [VisualFamily, RegExp][] = [
  ['gear', /(gear|spur|planetary|worm)/],
  ['spring', /spring/],
  ['bolt', /(bolt|fastener|thread|screw)/],
  ['beam', /(beam|sfd|bmd|cantilever)/],
  ['shaft', /(shaft|torsion)/],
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

function num(v: Vals, keys: string[], fallback: number): number {
  for (const k of keys) {
    const x = v[k];
    if (typeof x === 'number' && Number.isFinite(x)) return x;
  }
  return fallback;
}

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

// ----------------------------------------------------------------------------- helpers

export function triangleCount(g: THREE.BufferGeometry): number {
  return g.index ? g.index.count / 3 : (g.getAttribute('position')?.count ?? 0) / 3;
}

export function vertexCount(g: THREE.BufferGeometry): number {
  return g.getAttribute('position')?.count ?? 0;
}

/** Concatenates geometries into one non-indexed geometry (position + normal). Inputs are disposed. */
export function mergeGeos(list: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const pos: number[] = [];
  const nor: number[] = [];
  for (const g0 of list) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    if (!g.getAttribute('normal')) g.computeVertexNormals();
    const p = g.getAttribute('position').array as ArrayLike<number>;
    const n = g.getAttribute('normal').array as ArrayLike<number>;
    for (let i = 0; i < p.length; i++) {
      pos.push(p[i]);
      nor.push(n[i]);
    }
    if (g !== g0) g.dispose();
    g0.dispose();
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  return out;
}

export interface Fit {
  s: number;
  dx: number;
  dy: number;
  dz: number;
}

/** Centres on x/z, rests on y = 0 and scales uniformly so the largest extent equals `box`. */
export function fitToBox(g: THREE.BufferGeometry, box = DESK_BOX_M): Fit {
  g.computeBoundingBox();
  const b = g.boundingBox!;
  const max = Math.max(b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z, 1e-9);
  const fit: Fit = { s: box / max, dx: -(b.min.x + b.max.x) / 2, dy: -b.min.y, dz: -(b.min.z + b.max.z) / 2 };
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

// ----------------------------------------------------------------------------- gear

export interface GearParams {
  module: number;
  teeth: number;
  faceWidth: number;
}

export function gearParams(v: Vals): GearParams {
  // worm gears: z1 is the number of starts (1-4), the wheel z2 carries the teeth
  const z1 = num(v, ['z1', 'Np', 'zs'], 20);
  const z = z1 < 6 && typeof v.z2 === 'number' ? v.z2 : z1;
  return {
    module: clamp(num(v, ['m', 'mn', 'module'], 3), 0.2, 50),
    teeth: Math.round(clamp(z, 6, 400)),
    faceWidth: clamp(num(v, ['b', 'F', 'faceWidth'], 25), 1, 400),
  };
}

/** Teeth drawn are capped so the outline stays cheap; the tooth count still tracks the input up to the cap. */
export const GEAR_TEETH_DRAWN_MAX = 72;

/** Toothed disc: trapezoid teeth between root and tip circles, bore hole, extruded by the face width. */
export function buildGear(p: GearParams, box = DESK_BOX_M): Built {
  const z = Math.min(p.teeth, GEAR_TEETH_DRAWN_MAX);
  const rp = (p.module * z) / 2;
  const ra = rp + p.module;
  const rf = Math.max(rp - 1.25 * p.module, rp * 0.5);
  const pitch = (Math.PI * 2) / z;
  const shape = new THREE.Shape();
  for (let i = 0; i < z; i++) {
    const a = i * pitch;
    const pts: [number, number][] = [
      [a - pitch * 0.25, rf],
      [a - pitch * 0.13, ra],
      [a + pitch * 0.13, ra],
      [a + pitch * 0.25, rf],
    ];
    pts.forEach(([ang, r], j) => {
      const x = Math.cos(ang) * r;
      const y = Math.sin(ang) * r;
      if (i === 0 && j === 0) shape.moveTo(x, y);
      else shape.lineTo(x, y);
    });
  }
  shape.closePath();
  const bore = new THREE.Path();
  const rb = rf * 0.3;
  for (let i = 0; i < 16; i++) {
    const a = (i / 16) * Math.PI * 2;
    if (i === 0) bore.moveTo(Math.cos(a) * rb, Math.sin(a) * rb);
    else bore.lineTo(Math.cos(a) * rb, Math.sin(a) * rb);
  }
  bore.closePath();
  shape.holes.push(bore);
  const ext = new THREE.ExtrudeGeometry(shape, { depth: p.faceWidth, bevelEnabled: false, steps: 1 });
  ext.rotateX(-Math.PI / 2); // axis up
  const body = mergeGeos([ext]);
  const fit = fitToBox(body, box * 0.9);
  // pitch-circle ring just above the top face, in the body's frame
  const ring = new THREE.RingGeometry(Math.max(rp - 0.4, rp * 0.97), rp, 64);
  ring.rotateX(-Math.PI / 2);
  ring.translate(0, p.faceWidth + 0.15 * p.module, 0);
  applyFit(ring, fit);
  return { body, accent: ring };
}

// ----------------------------------------------------------------------------- shaft

export interface ShaftParams {
  diameter: number;
  length: number;
}

export function shaftParams(v: Vals, outputs: Record<string, number> = {}): ShaftParams {
  const d = num(v, ['d', 'diameter', 'dia'], outputs.dReq ?? 30);
  const L = num(v, ['length', 'L'], d * 8);
  return { diameter: clamp(d, 1, 1000), length: clamp(L, 5, 20000) };
}

/** Stepped shaft revolved around its axis: end journals, shoulders, main body. Lies along x. */
export function buildShaft(p: ShaftParams, box = DESK_BOX_M): Built {
  const { diameter: d, length: L } = p;
  const r = d / 2;
  const rj = r * 0.8;
  const rs = r * 1.15;
  const lj = Math.min(L * 0.14, d * 1.5);
  const lc = Math.min(L * 0.06, d * 0.5);
  const body = Math.max(L - 2 * (lj + lc), L * 0.2);
  const prof: THREE.Vector2[] = [new THREE.Vector2(0.0001, 0)];
  let y = 0;
  const step = (rad: number, len: number) => {
    prof.push(new THREE.Vector2(rad, y));
    y += len;
    prof.push(new THREE.Vector2(rad, y));
  };
  step(rj, lj);
  step(rs, lc);
  step(r, body);
  step(rs, lc);
  step(rj, lj);
  prof.push(new THREE.Vector2(0.0001, y));
  const lathe = new THREE.LatheGeometry(prof, 28);
  lathe.rotateZ(-Math.PI / 2);
  const geo = mergeGeos([lathe]);
  fitToBox(geo, box);
  return { body: geo, accent: null };
}

// ----------------------------------------------------------------------------- bolt

export interface BoltParams {
  diameter: number;
  length: number;
  pitch: number;
}

export function boltParams(v: Vals): BoltParams {
  const d = clamp(num(v, ['diameter', 'nominalDia', 'd'], 12), 1, 100);
  return {
    diameter: d,
    length: clamp(num(v, ['length', 'L'], d * 4), d, 1000),
    pitch: clamp(num(v, ['pitch', 'P'], d * 0.15), d * 0.05, d * 0.5),
  };
}

export const BOLT_TURNS_MAX = 24;

/** Hex head + thread (zig-zag revolve profile); head on top, tip down. */
export function buildBolt(p: BoltParams, box = DESK_BOX_M): Built {
  const { diameter: d, length: L } = p;
  const r = d / 2;
  const turns = Math.min(BOLT_TURNS_MAX, Math.max(2, Math.floor((L * 0.8) / p.pitch)));
  const threadLen = Math.min(L, turns * p.pitch);
  const rm = r * 0.84;
  const prof: THREE.Vector2[] = [new THREE.Vector2(0.0001, 0), new THREE.Vector2(rm * 0.8, 0)];
  const pt = threadLen / turns;
  for (let i = 0; i < turns; i++) {
    prof.push(new THREE.Vector2(r, i * pt + pt * 0.35));
    prof.push(new THREE.Vector2(r, i * pt + pt * 0.6));
    prof.push(new THREE.Vector2(rm, i * pt + pt));
  }
  prof.push(new THREE.Vector2(r, threadLen));
  if (L > threadLen) prof.push(new THREE.Vector2(r, L));
  prof.push(new THREE.Vector2(0.0001, L));
  const shank = new THREE.LatheGeometry(prof, 16);
  const headH = 0.65 * d;
  const head = new THREE.CylinderGeometry(0.866 * d, 0.866 * d, headH, 6, 1); // 1.5 d across flats
  head.translate(0, L + headH / 2, 0);
  const geo = mergeGeos([shank, head]);
  fitToBox(geo, box);
  return { body: geo, accent: null };
}

// ----------------------------------------------------------------------------- spring

export interface SpringParams {
  wire: number;
  coil: number;
  turns: number;
}

export function springParams(v: Vals): SpringParams {
  const wire = clamp(num(v, ['d', 'wire'], 5), 0.1, 100);
  return {
    wire,
    coil: clamp(num(v, ['D', 'Dm', 'coil'], 40), wire * 2.5, 1000),
    turns: clamp(num(v, ['Na', 'turns'], 10), 1, 40),
  };
}

export const SPRING_SEGMENTS_MAX = 200;

/** Helix tube along y: helix radius from the coil diameter, tube radius from the wire diameter. */
export function buildSpring(p: SpringParams, box = DESK_BOX_M): Built {
  const R = p.coil / 2;
  const pitch = Math.max(p.wire * 1.15, p.coil * 0.16);
  const turns = p.turns + 1.5; // dead coils at the ends
  const n = Math.min(SPRING_SEGMENTS_MAX, Math.max(24, Math.round(turns * 12)));
  const pts: THREE.Vector3[] = [];
  for (let i = 0; i <= n; i++) {
    const a = (i / n) * turns * Math.PI * 2;
    pts.push(new THREE.Vector3(Math.cos(a) * R, (i / n) * turns * pitch, Math.sin(a) * R));
  }
  const tube = new THREE.TubeGeometry(new THREE.CatmullRomCurve3(pts, false), n, p.wire / 2, 6, false);
  const geo = mergeGeos([tube]);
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
  /** Engine-reported max deflection in mm (0 when the calculator reports none). */
  deflection: number;
}

export function beamParams(v: Vals, outputs: Record<string, number> = {}): BeamParams {
  const length = clamp(num(v, ['length', 'L'], 1000), 10, 1e6);
  const h = clamp(num(v, ['height', 'h'], length / 12), 1, length);
  const code = num(v, ['profileType'], 0);
  return {
    length,
    height: h,
    width: clamp(num(v, ['width', 'b'], h * 0.5), 1, length),
    web: clamp(num(v, ['webThk', 'tw'], h * 0.08), 0.2, h),
    flange: clamp(num(v, ['flangeThk', 'tf'], h * 0.1), 0.2, h),
    profile: code === 1 ? 'I' : code === 2 ? 'box' : code === 3 ? 'channel' : 'rect',
    support: num(v, ['supportType'], 1) === 2 ? 'cantilever' : 'simple',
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

const BEAM_STEPS = 24;

/** Normalised deflection shape (0..1) at ξ = x/L. Display only — the magnitude comes from the engine. */
export function deflectionShape(xi: number, support: 'simple' | 'cantilever'): number {
  const x = clamp(xi, 0, 1);
  if (support === 'cantilever') return (x * x * (3 - x)) / 2;
  const s = Math.min(x, 1 - x);
  return 3 * s - 4 * s * s * s;
}

/** Beam along x (section from the inputs) with supports; vertices follow the exaggerated deflection. Cyan load arrow. */
export function buildBeam(p: BeamParams, box = DESK_BOX_M): Built {
  const L = p.length;
  const dy = p.deflection * beamExaggeration(p.deflection, L);
  const beam = new THREE.ExtrudeGeometry(beamShape(p), { depth: L, bevelEnabled: false, steps: BEAM_STEPS });
  const pos = beam.getAttribute('position');
  for (let i = 0; i < pos.count; i++) pos.setY(i, pos.getY(i) - dy * deflectionShape(pos.getZ(i) / L, p.support));
  beam.rotateY(-Math.PI / 2); // extrusion z → x (x runs 0 → L after the shift)
  beam.translate(L, 0, 0);
  const sup = Math.max(p.height * 0.9, L * 0.03);
  const parts: THREE.BufferGeometry[] = [beam];
  if (p.support === 'cantilever') {
    const wall = new THREE.BoxGeometry(sup * 0.6, p.height * 3, Math.max(p.width, p.height) * 2);
    wall.translate(-sup * 0.3, p.height * 0.5, 0);
    parts.push(wall);
  } else {
    for (const x of [L * 0.03, L * 0.97]) {
      const c = new THREE.ConeGeometry(sup * 0.6, sup, 3, 1);
      c.translate(x, -sup / 2, 0);
      parts.push(c);
    }
  }
  const body = mergeGeos(parts);
  const fit = fitToBox(body, box);
  // load arrow pointing down onto the top face, at mid-span or the free end (raw units, then the same fit)
  const alen = Math.max(p.height * 1.2, L * 0.08);
  const shaft = new THREE.CylinderGeometry(L * 0.004, L * 0.004, alen, 8);
  const tip = new THREE.ConeGeometry(L * 0.014, L * 0.03, 8);
  tip.rotateX(Math.PI);
  tip.translate(0, -alen / 2 - L * 0.015, 0);
  const arrow = mergeGeos([shaft, tip]);
  arrow.translate(p.support === 'cantilever' ? L * 0.97 : L / 2, p.height + alen / 2 + L * 0.03 - dy * deflectionShape(p.support === 'cantilever' ? 0.97 : 0.5, p.support), 0);
  applyFit(arrow, fit);
  return { body, accent: arrow };
}

// ----------------------------------------------------------------------------- dispatcher

export function buildFamily(family: VisualFamily, v: Vals, outputs: Record<string, number> = {}): Built | null {
  switch (family) {
    case 'gear':
      return buildGear(gearParams(v));
    case 'shaft':
      return buildShaft(shaftParams(v, outputs));
    case 'bolt':
      return buildBolt(boltParams(v));
    case 'spring':
      return buildSpring(springParams(v));
    case 'beam':
      return buildBeam(beamParams(v, outputs));
    default:
      return null;
  }
}

// ----------------------------------------------------------------------------- shared result helpers

/** Numeric view of formatted outputs (text to number) for the display geometry (deflection, required diameter). */
export function outputNumbers(outputs: { key: string; text: string }[]): Record<string, number> {
  const r: Record<string, number> = {};
  for (const o of outputs) {
    const n = Number(o.text);
    if (Number.isFinite(n)) r[o.key] = n;
  }
  return r;
}

/** Stable key of the dimensions that shape a family's model (unrelated inputs do not rebuild it). */
export function visualKey(family: VisualFamily, v: Vals, outputs: Record<string, number> = {}): string {
  switch (family) {
    case 'gear':
      return JSON.stringify(gearParams(v));
    case 'shaft':
      return JSON.stringify(shaftParams(v, outputs));
    case 'bolt':
      return JSON.stringify(boltParams(v));
    case 'spring':
      return JSON.stringify(springParams(v));
    case 'beam':
      return JSON.stringify(beamParams(v, outputs));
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
