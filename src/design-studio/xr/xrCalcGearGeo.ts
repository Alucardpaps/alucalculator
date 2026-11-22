/**
 * Gear-set display geometry for the VR calculator desks (pure: no React, no DOM).
 *
 * Methodology (AGENTS.md §6.1):
 *  - Normative tier: tooth flanks are involutes of the base circle r_b = r·cos α_t (ISO 21771 / DIN 3960),
 *    tooth thickness on the reference circle s = m_t (π/2 + 2 x tan α_t), addendum h_a = m (1 + x),
 *    dedendum h_f = m (1.25 − x) (ISO 53 basic rack). Centre distances are the engine's own output
 *    (gear-spur `a` = working centre distance a_w) or the reference value m (z₁ ± z₂)/2.
 *  - Heuristic tier (display only, not used by any result): bore = 0.3 r_f, ring-gear rim = 1.5 m,
 *    worm length b₁ = 2 m √(z₂ + 1) and wheel width b₂ = 0.75 d_a1 (Roloff/Matek design guidance),
 *    worm drawn as an axial rack revolved around its axis (conjugate to the wheel in the mid plane),
 *    helical teeth drawn straight with the transverse module. A small display backlash (2 % of the pitch)
 *    keeps meshing flanks from touching. Regression: src/tests/xrCalcVisuals.test.ts checks that meshing
 *    outlines never overlap and do engage.
 *
 * Coordinates: outlines are 2D in the gear plane (X, Y); extruded meshes map them to y-up world space as
 * (X, height, −Y), so every gear axis is vertical and the set lies flat on the desk.
 */

import * as THREE from 'three';

export type Pt = [number, number];

const inv = (a: number) => Math.tan(a) - a;
const frac = (x: number) => x - Math.floor(x);

export interface ToothSpec {
  z: number;
  /** transverse module (mm) */
  m: number;
  /** transverse pressure angle (rad) */
  alpha: number;
  /** profile shift coefficient */
  x: number;
  /** tip and root radius (mm); for an internal gear ra < rf (teeth point inwards) */
  ra: number;
  rf: number;
  internal?: boolean;
  /** points per flank (≥ 1) */
  flank?: number;
}

/** Display backlash as a fraction of the angular pitch, removed from each tooth (half per flank). */
export const DISPLAY_BACKLASH = 0.02;

export function pitchRadius(s: Pick<ToothSpec, 'z' | 'm'>): number {
  return (s.m * s.z) / 2;
}

/** Half tooth-thickness angle of an EXTERNAL gear at radius r (r ≥ r_b), without backlash. */
function halfAngleExt(s: ToothSpec, r: number): number {
  const rp = pitchRadius(s);
  const rb = rp * Math.cos(s.alpha);
  const psi = (Math.PI / 2 + 2 * s.x * Math.tan(s.alpha)) / s.z;
  const ar = Math.acos(Math.min(1, rb / Math.max(r, rb)));
  return psi + inv(s.alpha) - inv(ar);
}

/**
 * Closed tooth outline, counter-clockwise, with tooth 0 centred on angle `theta0`.
 * External gear: the solid is inside. Internal gear: the outline is the ring's bore (solid outside).
 */
export function gearOutline(s: ToothSpec, theta0 = 0): Pt[] {
  const z = s.z;
  const pitch = (2 * Math.PI) / z;
  const rb = pitchRadius(s) * Math.cos(s.alpha);
  const n = Math.max(1, Math.round(s.flank ?? 3));
  const bl = (DISPLAY_BACKLASH * pitch) / 2;
  const out: Pt[] = [];
  const P = (r: number, a: number) => out.push([Math.cos(a) * r, Math.sin(a) * r]);
  if (!s.internal) {
    // pointed-tooth guard: stop the flank where the tooth would vanish
    let ra = s.ra;
    const minHalf = pitch * 0.02;
    for (let k = 0; k < 30 && halfAngleExt(s, ra) - bl < minHalf && ra > Math.max(rb, s.rf); k++) ra -= (ra - Math.max(rb, s.rf)) * 0.2;
    const r0 = Math.max(s.rf, rb);
    const half = (r: number) => Math.max(minHalf, halfAngleExt(s, r) - bl);
    // very fine teeth (n = 1): tooth = root–tip chords only, which stay inside the true involute tooth
    const lean = n === 1;
    for (let i = 0; i < z; i++) {
      const th = theta0 + i * pitch;
      if (lean) {
        const hr = half(r0);
        P(s.rf, th - hr);
        P(ra, th - half(ra));
        P(ra, th + half(ra));
        P(s.rf, th + hr);
        continue;
      }
      if (s.rf < rb) P(s.rf, th - half(rb));
      for (let k = 0; k <= n; k++) {
        const r = r0 + ((ra - r0) * k) / n;
        P(r, th - half(r));
      }
      for (let k = n; k >= 0; k--) {
        const r = r0 + ((ra - r0) * k) / n;
        P(r, th + half(r));
      }
      if (s.rf < rb) P(s.rf, th + half(rb));
      P(s.rf, th + pitch / 2); // middle of the root gap
    }
  } else {
    // ring tooth = space of the external gear with the same z, m, α, x
    const rTip = Math.max(s.ra, rb);
    const half = (r: number) => Math.max(pitch * 0.02, pitch / 2 - halfAngleExt(s, r) - bl);
    for (let i = 0; i < z; i++) {
      const th = theta0 + i * pitch;
      for (let k = n; k >= 0; k--) {
        const r = rTip + ((s.rf - rTip) * k) / n;
        P(r, th - half(r));
      }
      if (s.ra < rb) {
        P(s.ra, th - half(rb));
        P(s.ra, th + half(rb));
      }
      for (let k = 0; k <= n; k++) {
        const r = rTip + ((s.rf - rTip) * k) / n;
        P(r, th + half(r));
      }
      P(s.rf, th + pitch / 2);
    }
  }
  return out;
}

/** Tooth phase of a gear rotated by `theta` (a tooth centred on theta) seen in direction `dir`: 0 = tooth centre, 0.5 = gap. */
export function toothPhase(theta: number, z: number, dir: number): number {
  return frac(((dir - theta) * z) / (2 * Math.PI));
}

/** Rotation of gear 2 so it meshes with gear 1 (rotation theta1) whose centre sees gear 2 in direction `dir`. */
export function meshRotation(theta1: number, z1: number, z2: number, dir: number, internal = false): number {
  const p1 = toothPhase(theta1, z1, dir);
  // external: P1(ψ) + P2(ψ+π) ≡ ½ ; internal (gear 2 = ring around gear 1): P2(ψ) ≡ P1(ψ) + ½
  if (internal) return dir - ((2 * Math.PI) / z2) * frac(p1 + 0.5);
  return dir + Math.PI - ((2 * Math.PI) / z2) * frac(0.5 - p1);
}

export interface PlacedGear {
  spec: ToothSpec;
  cx: number;
  cy: number;
  theta: number;
  /** face width (mm) and base height (mm) */
  width: number;
  y0: number;
  /** ring gears: outer rim radius */
  rim?: number;
}

export interface GearSet {
  gears: PlacedGear[];
  /** optional worm: axis along X through (0, y, z = −cy in outline coordinates), lathe profile (radius, axial) */
  worm?: { cy: number; y: number; profile: Pt[] };
}

// ----------------------------------------------------------------------------- meshes

function circle(r: number, n: number): Pt[] {
  const p: Pt[] = [];
  for (let i = 0; i < n; i++) {
    const a = (i / n) * Math.PI * 2;
    p.push([Math.cos(a) * r, Math.sin(a) * r]);
  }
  return p;
}

function shapeFrom(outer: Pt[], holes: Pt[][]): THREE.Shape {
  const s = new THREE.Shape(outer.map(([x, y]) => new THREE.Vector2(x, y)));
  for (const h of holes) s.holes.push(new THREE.Path(h.map(([x, y]) => new THREE.Vector2(x, y))));
  return s;
}

/** Extrudes one placed gear (axis vertical). Non-indexed, flat normals. */
export function gearMesh(g: PlacedGear): THREE.BufferGeometry {
  const o = gearOutline(g.spec, g.theta);
  const shape = g.spec.internal ? shapeFrom(circle(g.rim ?? g.spec.rf + 1.5 * g.spec.m, 96), [o]) : shapeFrom(o, [circle(g.spec.rf * 0.3, 20)]);
  const ext = new THREE.ExtrudeGeometry(shape, { depth: g.width, bevelEnabled: false, steps: 1, curveSegments: 1 });
  ext.rotateX(-Math.PI / 2); // (x, y, z) → (x, z, −y): extrusion goes up
  ext.translate(g.cx, g.y0, -g.cy);
  return ext;
}

/** Thin pitch-circle ring (accent) just above a gear's top face. */
export function pitchRing(g: PlacedGear, lift: number): THREE.BufferGeometry {
  const rp = pitchRadius(g.spec);
  const w = Math.max(0.08 * g.spec.m, rp * 0.006);
  const ring = new THREE.RingGeometry(rp - w, rp + w, 72);
  ring.rotateX(-Math.PI / 2);
  ring.translate(g.cx, g.y0 + g.width + lift, -g.cy);
  return ring;
}

/** Lathe mesh of the worm around the world X axis. */
export function wormMesh(w: NonNullable<GearSet['worm']>): THREE.BufferGeometry {
  const lathe = new THREE.LatheGeometry(
    w.profile.map(([r, ax]) => new THREE.Vector2(r, ax)),
    32,
  );
  lathe.rotateZ(-Math.PI / 2); // lathe axis y → world x
  lathe.translate(0, w.y, -w.cy);
  return lathe;
}

// ----------------------------------------------------------------------------- set builders

/** Points per flank so the whole set stays near `budget` triangles (≈ 4 triangles per outline point). */
export function flankPointsFor(totalTeeth: number, budget = 6000): number {
  const perTooth = budget / 4 / Math.max(1, totalTeeth);
  return Math.max(1, Math.min(4, Math.floor((perTooth - 5) / 2)));
}

export interface PairInput {
  m: number; // normal module
  z1: number;
  z2: number;
  alphaDeg: number;
  betaDeg: number;
  b: number;
  x1: number;
  x2: number;
  /** engine centre distance (working), if reported */
  a?: number;
  /** engine tip / root diameters of the pinion, if reported */
  da1?: number;
  df1?: number;
  mt?: number;
}

/**
 * Working centre distance of a profile-shifted pair (ISO 21771): inv α_wt = inv α_t + 2 (x₁ + x₂) tan α_n / (z₁ + z₂),
 * a_w = a cos α_t / cos α_wt. Only used when the engine reports no centre distance. (tan α_n / … equals
 * tan α_t cos β / …; the transverse form below is exact for spur gears and the usual approximation otherwise.)
 */
export function workingCentreDistance(a0: number, alphaT: number, xSum: number, zSum: number): number {
  if (Math.abs(xSum) < 1e-9) return a0;
  const target = inv(alphaT) + (2 * xSum * Math.tan(alphaT)) / zSum;
  // solve inv(αw) = target by Newton (inv' = tan²)
  let aw = alphaT;
  for (let i = 0; i < 30; i++) aw = Math.min(1.3, Math.max(0.05, aw - (inv(aw) - target) / Math.tan(aw) ** 2));
  return (a0 * Math.cos(alphaT)) / Math.cos(aw);
}

/** External spur / helical pair at the engine's centre distance, pinion at the origin, wheel along +X. */
export function pairSet(p: PairInput): GearSet {
  const beta = (p.betaDeg * Math.PI) / 180;
  const mt = p.mt && p.mt > 0 ? p.mt : p.m / Math.cos(beta);
  const alpha = Math.atan(Math.tan((p.alphaDeg * Math.PI) / 180) / Math.cos(beta));
  const r1 = (mt * p.z1) / 2;
  const r2 = (mt * p.z2) / 2;
  const a = p.a && p.a > 0 ? p.a : workingCentreDistance(r1 + r2, alpha, p.x1 + p.x2, p.z1 + p.z2);
  const flank = flankPointsFor(p.z1 + p.z2);
  const rf1 = p.df1 && p.df1 > 0 ? p.df1 / 2 : r1 - p.m * (1.25 - p.x1);
  const rf2 = r2 - p.m * (1.25 - p.x2);
  // tip radii: nominal, never into the mate's root (keeps ≥ 0.2 m tip clearance at the working distance)
  const ra1 = Math.min(p.da1 && p.da1 > 0 ? p.da1 / 2 : r1 + p.m * (1 + p.x1), a - rf2 - 0.2 * p.m);
  const ra2 = Math.min(r2 + p.m * (1 + p.x2), a - rf1 - 0.2 * p.m);
  const s1: ToothSpec = { z: p.z1, m: mt, alpha, x: p.x1, ra: ra1, rf: rf1, flank };
  const s2: ToothSpec = { z: p.z2, m: mt, alpha, x: p.x2, ra: ra2, rf: rf2, flank };
  const th1 = 0;
  const th2 = meshRotation(th1, p.z1, p.z2, 0);
  return {
    gears: [
      { spec: s1, cx: 0, cy: 0, theta: th1, width: p.b, y0: 0 },
      { spec: s2, cx: a, cy: 0, theta: th2, width: p.b, y0: 0 },
    ],
  };
}

export interface PlanetaryInput {
  m: number;
  zs: number;
  zp: number;
  zr: number;
  N: number;
  b: number;
  betaDeg: number;
  mt?: number;
}

/** Sun at the origin, N planets equally spaced on the carrier circle, ring around them; all phased to mesh. */
export function planetarySet(p: PlanetaryInput): GearSet {
  const beta = (p.betaDeg * Math.PI) / 180;
  const mt = p.mt && p.mt > 0 ? p.mt : p.m / Math.cos(beta);
  const alpha = Math.atan(Math.tan((20 * Math.PI) / 180) / Math.cos(beta));
  const flank = flankPointsFor(p.zs + p.N * p.zp + p.zr);
  const ext = (z: number): ToothSpec => ({ z, m: mt, alpha, x: 0, ra: (mt * z) / 2 + p.m, rf: (mt * z) / 2 - 1.25 * p.m, flank });
  const R = (mt * (p.zs + p.zp)) / 2;
  const gears: PlacedGear[] = [{ spec: ext(p.zs), cx: 0, cy: 0, theta: 0, width: p.b, y0: 0 }];
  for (let k = 0; k < p.N; k++) {
    const phi = (2 * Math.PI * k) / p.N;
    gears.push({ spec: ext(p.zp), cx: Math.cos(phi) * R, cy: Math.sin(phi) * R, theta: meshRotation(0, p.zs, p.zp, phi), width: p.b, y0: 0 });
  }
  const rr = (mt * p.zr) / 2;
  const ring: ToothSpec = { z: p.zr, m: mt, alpha, x: 0, ra: rr - p.m, rf: rr + 1.25 * p.m, internal: true, flank };
  // ring phased against planet 0 (contact on its outer side, direction 0 from both centres)
  const pl0 = gears[1];
  const pPhase = toothPhase(pl0.theta, p.zp, 0);
  const thr = -((2 * Math.PI) / p.zr) * frac(pPhase + 0.5);
  gears.push({ spec: ring, cx: 0, cy: 0, theta: thr, width: p.b, y0: 0, rim: ring.rf + 1.5 * p.m });
  return { gears };
}

export interface WormInput {
  m: number; // axial module of the worm = transverse module of the wheel
  z1: number; // starts
  z2: number;
  d1: number; // worm reference diameter
  alphaDeg: number;
  a?: number;
}

/** Worm wheel at the origin, worm axis along X in front of it (towards +world z) at the centre distance. */
export function wormSet(p: WormInput): GearSet {
  const alpha = (p.alphaDeg * Math.PI) / 180;
  const r1 = p.d1 / 2;
  const r2 = (p.m * p.z2) / 2;
  const a = p.a && p.a > 0 ? p.a : r1 + r2;
  const ra1 = r1 + p.m;
  const rf1 = r1 - 1.2 * p.m;
  const b2 = 0.75 * 2 * ra1;
  const wheel: ToothSpec = { z: p.z2, m: p.m, alpha, x: 0, ra: Math.min(r2 + p.m, a - rf1 - 0.2 * p.m), rf: r2 - 1.2 * p.m, flank: flankPointsFor(p.z2, 4000) };
  // the worm crest sits at axial x = 0 in the direction −π/2 (world +z): put a wheel gap there
  const dir = -Math.PI / 2;
  const theta = dir + Math.PI / p.z2;
  // axial rack profile of the worm, revolved: crest half-width at the pitch line πm/4, flanks at α
  const pitch = Math.PI * p.m;
  const b1 = 2 * p.m * Math.sqrt(p.z2 + 1);
  const nT = Math.max(3, Math.ceil(b1 / pitch / 2));
  const half = (h: number) => Math.max(0.05 * pitch, pitch / 4 - h * Math.tan(alpha) - (DISPLAY_BACKLASH * pitch) / 2);
  const prof: Pt[] = [];
  const x0 = -(nT + 0.5) * pitch;
  prof.push([0.0001, x0], [rf1, x0]);
  for (let j = -nT; j <= nT; j++) {
    const xc = j * pitch;
    prof.push([rf1, xc - half(-1.2 * p.m)], [ra1, xc - half(p.m)], [ra1, xc + half(p.m)], [rf1, xc + half(-1.2 * p.m)]);
  }
  prof.push([rf1, -x0], [0.0001, -x0]);
  return {
    gears: [{ spec: wheel, cx: 0, cy: 0, theta, width: b2, y0: 0 }],
    worm: { cy: -a, y: b2 / 2, profile: prof },
  };
}

/** Body (all gears + worm) and accent (pitch circles) in raw millimetres. */
export function gearSetGeometry(set: GearSet): { body: THREE.BufferGeometry[]; accent: THREE.BufferGeometry[] } {
  const body = set.gears.map(gearMesh);
  if (set.worm) body.push(wormMesh(set.worm));
  const lift = Math.max(...set.gears.map((g) => g.spec.m)) * 0.12;
  const accent = set.gears.filter((g) => !g.spec.internal).map((g) => pitchRing(g, lift));
  return { body, accent };
}
