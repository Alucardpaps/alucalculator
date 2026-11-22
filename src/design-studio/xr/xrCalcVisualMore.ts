/**
 * More VR desk-model families (pure geometry, no React / DOM): the calculators that had no 3D model and
 * only showed the desktop SVG sheet. Every dimension is the calculator's own input or engine output;
 * anything not given by the calculator is a stated display proportion. Nothing here computes a result.
 *
 * Methodology (AGENTS.md §6.1), per family:
 *  - vessel: Lamé thick cylinder of the inputs ri / ro (length 4·ro, display); a back end cap when closed ends.
 *  - hydraulic: ISO 3320 standard bore / rod from the engine (boreStd / rodStd), stroke from the inputs;
 *    barrel wall 10 % of the bore and caps are display proportions.
 *  - pulleys: belt / chain drive at the engine's centre distance; open-belt wrap from the common external
 *    tangents (cos α = (r₁ − r₂)/C, classical belt geometry); sprockets drawn with z teeth on the
 *    engine's pitch diameters (ISO 606 dp = p / sin(180°/z) is the engine's).
 *  - flywheel: rim Do / Di × b from the inputs; web and hub are display proportions (the engine treats the
 *    rim only).
 *  - weld: fillet weld of leg z and length L on a tee joint (one or two sides); plate thickness 2z display.
 *  - sheet: bend of inside radius R, thickness t and angle θ; cyan neutral line at R + K·t with the engine's
 *    K-factor (DIN 6935 bend allowance model); flange length max(6t, 3R) display.
 *  - section: I / box / channel / angle profile from the section inputs, extruded to the given length
 *    (area-moment: 3 h display); cyan neutral axis x–x on the front face for the symmetric sections.
 *  - pipe: bore D with a display wall (max(8 % D, 2 mm)), 6 D long, cyan flow arrow.
 *  - disc: multi-plate friction pack ri / ro with n friction surfaces (n + 1 plates); cyan friction rings.
 *  - cam: disc cam with base radius Rb, rise h over θr with the chosen law (SHM: s = h/2 (1 − cos πθ/β);
 *    cycloidal: s = h (θ/β − sin(2πθ/β)/2π)); the return is drawn as the mirror of the rise (display
 *    assumption: the engine has no return input); cyan roller follower Rf on the profile.
 *  - drag: axisymmetric body whose frontal area is the input A (D = 2√(A/π)); the nose form follows the input
 *    Cd band only as a picture (Cd < 0.15 streamlined teardrop, < 0.6 round nose, else flat face, cf. Hoerner,
 *    Fluid-Dynamic Drag, typical body Cd); cyan flow arrows upstream. The engine's F = ½ρv²CdA is not redrawn.
 *  - torque: driven shaft with a cyan torque arrow (display proportions: the calculators give power, speed
 *    and torque, not dimensions).
 *  - slab: plane wall of the input thickness L and area A (square face √A, thickness drawn ≥ 4 % of the face
 *    so it shows); cyan arrows from the hot to the cold side (conduction) or off the surface (convection).
 *  - butt: two plates of the input thickness t butt-welded, cyan bead along the joint (bead width t display).
 */

import * as THREE from 'three';
import { applyFit, clamp, closedLathe, DESK_BOX_M, fitToBox, has, mergeGeos, num, pos, type Built, type Outs, type Vals } from './xrCalcGeoKit';

export type MoreFamily = 'vessel' | 'hydraulic' | 'pulleys' | 'flywheel' | 'weld' | 'sheet' | 'section' | 'pipe' | 'disc' | 'cam' | 'drag' | 'torque' | 'slab' | 'butt';

/** Keyword table appended to the desk-model detector (registry key / schema id / title). */
export const MORE_KEYWORDS: [MoreFamily, RegExp][] = [
  ['vessel', /(pressure-vessel|vessel|lame)/],
  ['hydraulic', /hydraulic/],
  ['pulleys', /(belt|chain-drive|sprocket|pulley)/],
  ['flywheel', /flywheel/],
  ['weld', /fillet/],
  ['sheet', /(sheet-metal|bending)/],
  ['section', /(area-moment|profile-weight|section modulus)/],
  ['pipe', /(fluid-flow|pressure drop|pipe)/],
  ['disc', /(brake|clutch)/],
  ['cam', /cam-follower/],
  ['drag', /(aerodynamic|drag)/],
  ['torque', /^(torque_calculation|motor-selection)$/],
  ['slab', /heat-transfer/],
  ['butt', /welding-heat/],
];

/** Hollow cylinder (or solid when ri = 0) along +y from 0 to L. */
function tube(ri: number, ro: number, L: number, seg = 48): THREE.BufferGeometry {
  if (ri <= 0) {
    const c = new THREE.CylinderGeometry(ro, ro, L, seg, 1);
    c.translate(0, L / 2, 0);
    return c;
  }
  return closedLathe(
    [
      [ri, 0],
      [ro, 0],
      [ro, L],
      [ri, L],
    ],
    seg,
  );
}

/** Flat shape (x, z on the desk) extruded upwards by h. */
function flatExtrude(shape: THREE.Shape, h: number, curveSegments = 32): THREE.BufferGeometry {
  const g = new THREE.ExtrudeGeometry(shape, { depth: h, bevelEnabled: false, curveSegments });
  g.rotateX(-Math.PI / 2);
  return g;
}

function circleShape(r: number, hole = 0): THREE.Shape {
  const s = new THREE.Shape();
  s.absarc(0, 0, r, 0, Math.PI * 2, false);
  if (hole > 0) {
    const p = new THREE.Path();
    p.absarc(0, 0, hole, 0, Math.PI * 2, true);
    s.holes.push(p);
  }
  return s;
}

/** Vertical ribbon through a closed loop of (x, z) points, from y0 to y1 (double-sided accent). */
function ribbon(loop: [number, number][], y0: number, y1: number): THREE.BufferGeometry {
  const pos: number[] = [];
  for (let i = 0; i < loop.length; i++) {
    const [ax, az] = loop[i];
    const [bx, bz] = loop[(i + 1) % loop.length];
    pos.push(ax, y0, az, bx, y0, bz, bx, y1, bz, ax, y0, az, bx, y1, bz, ax, y1, az);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.computeVertexNormals();
  return g;
}

function finish(parts: THREE.BufferGeometry[], accentParts: THREE.BufferGeometry[], box = DESK_BOX_M): Built {
  const body = mergeGeos(parts);
  const fit = fitToBox(body, box);
  const accent = accentParts.length ? mergeGeos(accentParts) : null;
  if (accent) applyFit(accent, fit);
  return { body, accent };
}

// ----------------------------------------------------------------------------- vessel

export interface VesselParams {
  ri: number;
  ro: number;
  closed: boolean;
}

export function vesselParams(v: Vals): VesselParams {
  const ri = clamp(num(v, ['ri'], 100), 0.5, 1e5);
  return { ri, ro: clamp(num(v, ['ro'], ri * 1.5), ri * 1.01, 1e5), closed: num(v, ['closedEnd'], 1) >= 0.5 };
}

/** Thick cylinder lying along x; the open front end shows the wall ri…ro. */
export function buildVessel(p: VesselParams, box = DESK_BOX_M): Built {
  const L = 4 * p.ro;
  const parts = [tube(p.ri, p.ro, L)];
  if (p.closed) {
    const cap = new THREE.CylinderGeometry(p.ro, p.ro, p.ro - p.ri, 48, 1);
    cap.translate(0, -(p.ro - p.ri) / 2, 0);
    parts.push(cap);
  }
  for (const g of parts) g.rotateZ(Math.PI / 2);
  return finish(parts, [], box);
}

// ----------------------------------------------------------------------------- hydraulic cylinder

export interface HydraulicParams {
  bore: number;
  rod: number;
  stroke: number;
}

export function hydraulicParams(v: Vals, outputs: Outs = {}): HydraulicParams {
  const bore = clamp(pos(outputs.boreStd) ?? pos(outputs.bore) ?? num(v, ['bore', 'D'], 63), 5, 2000);
  return {
    bore,
    rod: clamp(pos(outputs.rodStd) ?? bore * 0.5, bore * 0.2, bore * 0.9),
    stroke: clamp(num(v, ['stroke', 'L'], 5 * bore), bore * 0.2, bore * 40),
  };
}

/** Barrel with end caps along x, the cyan rod half extended. */
export function buildHydraulic(p: HydraulicParams, box = DESK_BOX_M): Built {
  const ri = p.bore / 2;
  const ro = ri * 1.2;
  const cap = 0.3 * p.bore;
  const barrelL = p.stroke + p.bore;
  const barrel = tube(ri, ro, barrelL);
  const capA = new THREE.CylinderGeometry(ro * 1.08, ro * 1.08, cap, 48, 1);
  capA.translate(0, -cap / 2, 0);
  const capB = tube(p.rod / 2 + 0.5, ro * 1.08, cap);
  capB.translate(0, barrelL, 0);
  const rodL = barrelL * 0.5 + p.stroke * 0.5;
  const rod = new THREE.CylinderGeometry(p.rod / 2, p.rod / 2, rodL, 32, 1);
  rod.translate(0, barrelL + cap + rodL / 2 - barrelL * 0.5, 0);
  const all = [barrel, capA, capB];
  for (const g of [...all, rod]) g.rotateZ(Math.PI / 2);
  return finish(all, [rod], box);
}

// ----------------------------------------------------------------------------- belt / chain drive

export interface PulleyParams {
  d1: number;
  d2: number;
  C: number;
  /** teeth when sprockets (chain), else 0 */
  z1: number;
  z2: number;
  width: number;
}

export function pulleyParams(v: Vals, outputs: Outs = {}): PulleyParams {
  const chain = typeof v.chainSize === 'string' || typeof v.chainType === 'string';
  const d1 = clamp(pos(outputs.d1) ?? num(v, ['d1'], 100), 5, 1e4);
  const d2 = clamp(pos(outputs.d2) ?? num(v, ['d2'], d1 * 2), 5, 1e4);
  const cMin = (d1 + d2) / 2 + 0.05 * Math.max(d1, d2);
  return {
    d1,
    d2,
    C: clamp(pos(outputs.centerDistActual) ?? pos(outputs.C_even) ?? num(v, ['centerDist', 'C'], d1 + d2), cMin, 1e5),
    z1: chain ? Math.round(clamp(num(v, ['z1'], 19), 6, 150)) : 0,
    z2: chain ? Math.round(clamp(num(v, ['z2'], 57), 6, 150)) : 0,
    width: 0.25 * Math.min(d1, d2),
  };
}

/** Open-belt loop: arcs on both pulleys joined by the two external tangents ((x, z) points, CCW). */
export function beltLoop(r1: number, r2: number, C: number, perArc = 48): [number, number][] {
  const alpha = Math.acos(clamp((r1 - r2) / C, -1, 1));
  const c1x = -C / 2;
  const c2x = C / 2;
  const pts: [number, number][] = [];
  // pulley 1 wraps through its far (−x) side: α → 2π − α
  const w1 = 2 * Math.PI - 2 * alpha;
  for (let i = 0; i <= perArc; i++) {
    const a = alpha + (w1 * i) / perArc;
    pts.push([c1x + r1 * Math.cos(a), r1 * Math.sin(a)]);
  }
  // pulley 2 wraps through its +x side: −α → α
  for (let i = 0; i <= perArc; i++) {
    const a = -alpha + (2 * alpha * i) / perArc;
    pts.push([c2x + r2 * Math.cos(a), r2 * Math.sin(a)]);
  }
  return pts;
}

function sprocketShape(z: number, dp: number): THREE.Shape {
  const s = new THREE.Shape();
  const tip = dp / 2 + dp * 0.035;
  const root = dp / 2 - dp * 0.045;
  for (let i = 0; i < 2 * z; i++) {
    const a = (Math.PI * i) / z;
    const r = i % 2 === 0 ? tip : root;
    if (i === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a));
    else s.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  s.closePath();
  const hole = new THREE.Path();
  hole.absarc(0, 0, dp * 0.12, 0, Math.PI * 2, true);
  s.holes.push(hole);
  return s;
}

/** Two pulleys / sprockets lying flat at the centre distance with the cyan belt / chain loop around them. */
export function buildPulleys(p: PulleyParams, box = DESK_BOX_M): Built {
  const w = p.width;
  const make = (d: number, z: number, x: number) => {
    const g = z > 0 ? flatExtrude(sprocketShape(z, d), w * 0.5, 2) : flatExtrude(circleShape(d / 2, d * 0.12), w, 40);
    g.translate(x, 0, 0);
    return g;
  };
  const g1 = make(p.d1, p.z1, -p.C / 2);
  const g2 = make(p.d2, p.z2, p.C / 2);
  const t = Math.max(0.6, 0.02 * Math.min(p.d1, p.d2));
  const loop = beltLoop(p.d1 / 2 + t, p.d2 / 2 + t, p.C);
  const h = p.z1 > 0 ? w * 0.5 : w;
  const belt = ribbon(loop, h * 0.15, h * 0.85);
  return finish([g1, g2], [belt], box);
}

// ----------------------------------------------------------------------------- flywheel

export interface FlywheelParams {
  Do: number;
  Di: number;
  b: number;
}

export function flywheelParams(v: Vals): FlywheelParams {
  const Do = clamp(num(v, ['Do'], 600), 10, 1e4);
  return { Do, Di: clamp(num(v, ['Di'], Do * 0.66), 0, Do * 0.98), b: clamp(num(v, ['b'], Do / 6), 1, 1e4) };
}

/** Rim (input dimensions) with a display web and hub, lying flat. */
export function buildFlywheel(p: FlywheelParams, box = DESK_BOX_M): Built {
  const rim = tube(p.Di / 2, p.Do / 2, p.b, 64);
  const parts = [rim];
  if (p.Di > 0) {
    const hubR = Math.min(0.15 * p.Do, p.Di / 2 * 0.6);
    const web = tube(hubR, p.Di / 2 + 0.01 * p.Do, p.b * 0.25, 64);
    web.translate(0, p.b * 0.375, 0);
    const hub = tube(hubR * 0.45, hubR, p.b, 32);
    parts.push(web, hub);
  }
  return finish(parts, [], box);
}

// ----------------------------------------------------------------------------- fillet weld

export interface WeldParams {
  leg: number;
  length: number;
  double: boolean;
}

export function weldParams(v: Vals): WeldParams {
  const leg = clamp(num(v, ['a', 'z', 'leg'], 6), 0.5, 100);
  return { leg, length: clamp(num(v, ['L', 'length'], 100), leg * 2, 1e5), double: v.joint === 'double' };
}

/** Tee joint: base plate, standing web, cyan fillet weld prisms (one or both sides) along x. */
export function buildWeld(p: WeldParams, box = DESK_BOX_M): Built {
  const t = 2 * p.leg;
  const L = Math.min(p.length, 40 * t);
  const base = new THREE.BoxGeometry(L, t, 10 * t);
  base.translate(0, t / 2, 0);
  const web = new THREE.BoxGeometry(L, 6 * t, t);
  web.translate(0, t + 3 * t, 0);
  // triangle with legs on the base plate and on the web face (side = +1: the +z face, −1: the −z face)
  const fillet = (side: 1 | -1) => {
    const s = new THREE.Shape();
    s.moveTo(0, 0);
    s.lineTo(-side * p.leg, 0);
    s.lineTo(0, p.leg);
    s.closePath();
    const g = new THREE.ExtrudeGeometry(s, { depth: L, bevelEnabled: false });
    // rotateY(90°): shape x → −z, extrusion z → x
    g.rotateY(Math.PI / 2);
    g.translate(-L / 2, t, side * (t / 2));
    return g;
  };
  const accents = [fillet(1)];
  if (p.double) accents.push(fillet(-1));
  return finish([base, web], accents, box);
}

// ----------------------------------------------------------------------------- sheet-metal bend

export interface SheetParams {
  t: number;
  R: number;
  angleDeg: number;
  /** K-factor reported by the engine (neutral axis at R + K·t); null = not reported */
  k: number | null;
}

export function sheetParams(v: Vals, outputs: Outs = {}): SheetParams {
  const t = clamp(num(v, ['thickness', 't'], 3), 0.1, 100);
  const k = outputs.kFactorApplied;
  return { t, R: clamp(num(v, ['radius', 'R'], t), 0, 1000), angleDeg: clamp(num(v, ['angle', 'theta'], 90), 0, 180), k: typeof k === 'number' && k > 0 && k < 1 ? k : null };
}

/** Bent strip (section in x–y, extruded along z), cyan neutral line on the front face. */
export function buildSheet(p: SheetParams, box = DESK_BOX_M): Built {
  const F = Math.max(6 * p.t, 3 * p.R, 5);
  const th = (p.angleDeg * Math.PI) / 180;
  const a0 = -Math.PI / 2;
  const a1 = a0 + th;
  const ro = p.R + p.t;
  const dir = { x: Math.cos(th), y: Math.sin(th) };
  const s = new THREE.Shape();
  s.moveTo(-F, -ro);
  s.lineTo(0, -ro);
  if (th > 1e-4) s.absarc(0, 0, ro, a0, a1, false);
  const po = { x: ro * Math.cos(a1), y: ro * Math.sin(a1) };
  const pi = { x: p.R * Math.cos(a1), y: p.R * Math.sin(a1) };
  s.lineTo(po.x + F * dir.x, po.y + F * dir.y);
  s.lineTo(pi.x + F * dir.x, pi.y + F * dir.y);
  s.lineTo(pi.x, pi.y);
  if (th > 1e-4 && p.R > 0) s.absarc(0, 0, p.R, a1, a0, true);
  s.lineTo(-F, -p.R);
  s.closePath();
  const W = 2 * F;
  const body = new THREE.ExtrudeGeometry(s, { depth: W, bevelEnabled: false, curveSegments: 24 });
  body.translate(0, 0, -W / 2);
  const accents: THREE.BufferGeometry[] = [];
  if (p.k !== null) {
    const rn = p.R + p.k * p.t;
    const band = Math.max(p.t * 0.12, 0.05);
    const ring = new THREE.RingGeometry(rn - band / 2, rn + band / 2, 32, 1, a0, Math.max(th, 1e-3));
    ring.translate(0, 0, W / 2 + p.t * 0.02);
    accents.push(ring);
  }
  return finish([body], accents, box);
}

// ----------------------------------------------------------------------------- profile section

export interface SectionParams {
  type: 'I' | 'box' | 'channel' | 'angle';
  h: number;
  b: number;
  tw: number;
  tf: number;
  length: number;
}

export function sectionParams(v: Vals): SectionParams {
  const h = clamp(num(v, ['h', 'height'], 200), 1, 1e4);
  const b = clamp(num(v, ['b', 'width'], h / 2), 1, 1e4);
  const code = num(v, ['profileType'], 1);
  const type = code === 2 ? 'box' : code === 3 ? 'channel' : code === 4 ? 'angle' : 'I';
  const tw = clamp(num(v, ['tw', 'thickness1'], h * 0.05), 0.1, b / 2);
  const tf = clamp(num(v, ['tf', 'thickness2'], h * 0.08), 0.1, h / 2);
  return { type, h, b, tw, tf, length: clamp(has(v, 'length') ? num(v, ['length'], 3 * h) : 3 * h, h * 0.5, h * 12) };
}

function sectionShape(p: SectionParams): THREE.Shape {
  const { h, b, tw, tf } = p;
  const s = new THREE.Shape();
  const poly = (pts: [number, number][]) => {
    s.moveTo(pts[0][0], pts[0][1]);
    for (const q of pts.slice(1)) s.lineTo(q[0], q[1]);
    s.closePath();
  };
  if (p.type === 'box') {
    poly([
      [-b / 2, 0],
      [b / 2, 0],
      [b / 2, h],
      [-b / 2, h],
    ]);
    const hole = new THREE.Path();
    hole.moveTo(-b / 2 + tw, tf);
    hole.lineTo(-b / 2 + tw, h - tf);
    hole.lineTo(b / 2 - tw, h - tf);
    hole.lineTo(b / 2 - tw, tf);
    hole.closePath();
    s.holes.push(hole);
  } else if (p.type === 'channel') {
    poly([
      [-b / 2, 0],
      [b / 2, 0],
      [b / 2, tf],
      [-b / 2 + tw, tf],
      [-b / 2 + tw, h - tf],
      [b / 2, h - tf],
      [b / 2, h],
      [-b / 2, h],
    ]);
  } else if (p.type === 'angle') {
    poly([
      [-b / 2, 0],
      [b / 2, 0],
      [b / 2, tf],
      [-b / 2 + tw, tf],
      [-b / 2 + tw, h],
      [-b / 2, h],
    ]);
  } else {
    poly([
      [-b / 2, 0],
      [b / 2, 0],
      [b / 2, tf],
      [tw / 2, tf],
      [tw / 2, h - tf],
      [b / 2, h - tf],
      [b / 2, h],
      [-b / 2, h],
      [-b / 2, h - tf],
      [-tw / 2, h - tf],
      [-tw / 2, tf],
      [-b / 2, tf],
    ]);
  }
  return s;
}

/** Profile standing upright, extruded away from the user (section faces +z); cyan x–x axis on the face. */
export function buildSection(p: SectionParams, box = DESK_BOX_M): Built {
  const body = new THREE.ExtrudeGeometry(sectionShape(p), { depth: p.length, bevelEnabled: false });
  body.translate(0, 0, -p.length);
  const accents: THREE.BufferGeometry[] = [];
  if (p.type !== 'angle') {
    const axis = new THREE.PlaneGeometry(p.b * 1.25, Math.max(p.h * 0.012, 0.2));
    axis.translate(0, p.h / 2, p.h * 0.01);
    accents.push(axis);
  }
  return finish([body], accents, box);
}

// ----------------------------------------------------------------------------- pipe

export interface PipeParams {
  D: number;
  wall: number;
}

export function pipeParams(v: Vals): PipeParams {
  const D = clamp(num(v, ['diameter', 'D'], 50), 0.5, 1e4);
  return { D, wall: Math.max(0.08 * D, 2) };
}

/** Pipe along x with a cyan flow arrow above it. */
export function buildPipe(p: PipeParams, box = DESK_BOX_M): Built {
  const L = 6 * p.D;
  const ro = p.D / 2 + p.wall;
  const pipe = tube(p.D / 2, ro, L);
  pipe.translate(0, -L / 2, 0);
  pipe.rotateZ(Math.PI / 2);
  pipe.translate(0, ro, 0);
  const s = new THREE.Shape();
  const aw = 0.5 * p.D;
  s.moveTo(-1.5 * p.D, -aw * 0.25);
  s.lineTo(0.8 * p.D, -aw * 0.25);
  s.lineTo(0.8 * p.D, -aw * 0.6);
  s.lineTo(1.5 * p.D, 0);
  s.lineTo(0.8 * p.D, aw * 0.6);
  s.lineTo(0.8 * p.D, aw * 0.25);
  s.lineTo(-1.5 * p.D, aw * 0.25);
  s.closePath();
  const arrow = new THREE.ShapeGeometry(s);
  arrow.rotateX(-Math.PI / 2);
  arrow.translate(0, 2 * ro + p.D * 0.05, 0);
  return finish([pipe], [arrow], box);
}

// ----------------------------------------------------------------------------- friction disc pack

export interface DiscParams {
  ri: number;
  ro: number;
  surfaces: number;
}

export function discParams(v: Vals): DiscParams {
  const ro = clamp(num(v, ['ro'], 80), 2, 1e4);
  return { ro, ri: clamp(num(v, ['ri'], ro / 2), 0.5, ro * 0.95), surfaces: Math.round(clamp(num(v, ['numSurfaces', 'n'], 1), 1, 8)) };
}

/** n + 1 plates stacked flat; cyan friction rings (ri…ro) at each friction surface. */
export function buildDisc(p: DiscParams, box = DESK_BOX_M): Built {
  const t = 0.1 * p.ro;
  const gap = 0.02 * p.ro;
  const plates: THREE.BufferGeometry[] = [];
  const rings: THREE.BufferGeometry[] = [];
  for (let i = 0; i <= p.surfaces; i++) {
    const y = i * (t + gap);
    const plate = tube(p.ri * 0.6, p.ro * 1.06, t, 56);
    plate.translate(0, y, 0);
    plates.push(plate);
    if (i < p.surfaces) {
      const ring = tube(p.ri, p.ro, gap, 56);
      ring.translate(0, y + t, 0);
      rings.push(ring);
    }
  }
  return finish(plates, rings, box);
}

// ----------------------------------------------------------------------------- cam

export interface CamParams {
  h: number;
  Rb: number;
  Rf: number;
  riseDeg: number;
  law: 'shm' | 'cycloidal';
}

export function camParams(v: Vals): CamParams {
  return {
    h: clamp(num(v, ['h'], 25), 0.1, 1000),
    Rb: clamp(num(v, ['Rb'], 40), 1, 2000),
    Rf: clamp(num(v, ['Rf'], 10), 0.5, 500),
    riseDeg: clamp(num(v, ['thetaR'], 120), 5, 350),
    law: v.profile === 'cycloidal' ? 'cycloidal' : 'shm',
  };
}

/** Follower lift s(θ) for the rise, the mirrored return and the low dwell (θ in degrees, 0…360). */
export function camLift(p: CamParams, thetaDeg: number): number {
  const beta = p.riseDeg;
  const ret = Math.min(beta, 360 - beta);
  const th = ((thetaDeg % 360) + 360) % 360;
  const law = (x: number) => (p.law === 'cycloidal' ? p.h * (x - Math.sin(2 * Math.PI * x) / (2 * Math.PI)) : (p.h / 2) * (1 - Math.cos(Math.PI * x)));
  if (th <= beta) return law(th / beta);
  if (th <= beta + ret) return law(1 - (th - beta) / ret);
  return 0;
}

/** Disc cam lying flat, turned so the end of the rise points to +x (the user's right); cyan roller follower resting there. */
export function buildCam(p: CamParams, box = DESK_BOX_M): Built {
  const n = 180;
  const s = new THREE.Shape();
  for (let i = 0; i < n; i++) {
    const th = (360 * i) / n;
    const r = p.Rb + camLift(p, th);
    const a = ((th - p.riseDeg) * Math.PI) / 180;
    if (i === 0) s.moveTo(r * Math.cos(a), r * Math.sin(a));
    else s.lineTo(r * Math.cos(a), r * Math.sin(a));
  }
  s.closePath();
  const bore = new THREE.Path();
  bore.absarc(0, 0, p.Rb * 0.2, 0, Math.PI * 2, true);
  s.holes.push(bore);
  const w = 0.35 * p.Rb;
  const cam = flatExtrude(s, w, 2);
  // follower roller at the end of the rise (θ = θr, drawn at +x), touching the profile
  const rc = p.Rb + camLift(p, p.riseDeg) + p.Rf;
  const roller = new THREE.CylinderGeometry(p.Rf, p.Rf, w * 0.8, 32, 1);
  roller.translate(rc, w * 0.5, 0);
  return finish([cam], [roller], box);
}

// ----------------------------------------------------------------------------- body in a flow (drag)

export interface DragParams {
  D: number;
  cd: number;
}

export function dragParams(v: Vals): DragParams {
  const A = clamp(num(v, ['area', 'A'], 2.5), 1e-4, 1e4);
  return { D: 2 * Math.sqrt(A / Math.PI), cd: clamp(num(v, ['cd', 'Cd'], 0.3), 0.01, 3) };
}

/** Profile (radius, axial) of the body along +y, nose at y = 0. */
export function dragProfile(p: DragParams, n = 24): [number, number][] {
  const R = p.D / 2;
  const L = 3 * p.D;
  const pts: [number, number][] = [[0, 0]];
  if (p.cd < 0.15) {
    // teardrop: round nose, long taper
    for (let i = 1; i <= n; i++) {
      const t = i / n;
      const y = t * L;
      const r = t < 0.3 ? R * Math.sin((t / 0.3) * (Math.PI / 2)) : R * (1 - Math.pow((t - 0.3) / 0.7, 1.6) * 0.92);
      pts.push([Math.max(r, R * 0.02), y]);
    }
  } else if (p.cd < 0.6) {
    for (let i = 1; i <= n / 2; i++) {
      const a = (i / (n / 2)) * (Math.PI / 2);
      pts.push([R * Math.sin(a), R * (1 - Math.cos(a))]);
    }
    pts.push([R, L]);
  } else {
    pts.push([R, 0], [R, L]);
  }
  pts.push([0, L]);
  return pts;
}

function arrowShape(len: number, w: number): THREE.Shape {
  const s = new THREE.Shape();
  s.moveTo(0, -w * 0.25);
  s.lineTo(len * 0.7, -w * 0.25);
  s.lineTo(len * 0.7, -w * 0.6);
  s.lineTo(len, 0);
  s.lineTo(len * 0.7, w * 0.6);
  s.lineTo(len * 0.7, w * 0.25);
  s.lineTo(0, w * 0.25);
  s.closePath();
  return s;
}

/** Body lying along x (flow from −x), cyan flow arrows upstream at three heights. */
export function buildDrag(p: DragParams, box = DESK_BOX_M): Built {
  // points on the axis make zero-area triangles (NaN normals): keep them a hair off it
  const body = new THREE.LatheGeometry(dragProfile(p).map(([r, y]) => new THREE.Vector2(Math.max(r, p.D * 0.002), y)), 40);
  body.rotateZ(-Math.PI / 2); // +y → +x
  body.translate(0, p.D / 2, 0);
  const arrows: THREE.BufferGeometry[] = [];
  for (const k of [-0.35, 0, 0.35]) {
    const a = new THREE.ShapeGeometry(arrowShape(p.D * 0.9, p.D * 0.18));
    a.translate(-p.D * 1.25, p.D / 2 + k * p.D, 0);
    arrows.push(a);
  }
  return finish([body], arrows, box);
}

// ----------------------------------------------------------------------------- driven shaft (torque)

/** Shaft with a coupling disc and a cyan curved torque arrow round it. Display proportions only. */
export function buildTorque(box = DESK_BOX_M): Built {
  const d = 20;
  const shaft = new THREE.CylinderGeometry(d / 2, d / 2, 8 * d, 32, 1);
  shaft.rotateZ(Math.PI / 2);
  shaft.translate(0, d * 1.6, 0);
  const hub = new THREE.CylinderGeometry(d * 1.5, d * 1.5, d * 0.8, 40, 1);
  hub.rotateZ(Math.PI / 2);
  hub.translate(d * 2.5, d * 1.6, 0);
  // arrow: an arc band of 270° with a head, in the y–z plane at the free end
  const r0 = d * 1.05;
  const r1 = d * 1.35;
  const arc = new THREE.RingGeometry(r0, r1, 40, 1, 0, Math.PI * 1.5);
  const head = new THREE.BufferGeometry();
  const ang = Math.PI * 1.5;
  const c = Math.cos(ang);
  const sn = Math.sin(ang);
  const tip = [(r0 + r1) / 2 * c - d * 0.6 * sn, (r0 + r1) / 2 * sn + d * 0.6 * c];
  head.setAttribute('position', new THREE.Float32BufferAttribute([(r0 - d * 0.25) * c, (r0 - d * 0.25) * sn, 0, (r1 + d * 0.25) * c, (r1 + d * 0.25) * sn, 0, tip[0], tip[1], 0], 3));
  head.computeVertexNormals();
  const arrow = mergeGeos([arc, head]);
  arrow.rotateY(Math.PI / 2);
  arrow.translate(-d * 3, d * 1.6, 0);
  return finish([shaft, hub], [arrow], box);
}

// ----------------------------------------------------------------------------- plane wall (heat transfer)

export interface SlabParams {
  side: number;
  thick: number;
  convection: boolean;
  /** heat flows toward +x when T1 > T2 */
  dir: 1 | -1;
}

export function slabParams(v: Vals): SlabParams {
  const side = Math.sqrt(clamp(num(v, ['area', 'A'], 1), 1e-4, 1e4)) * 1000;
  const t1 = num(v, ['temp1', 'T1'], 100);
  const t2 = num(v, ['temp2', 'T2'], 20);
  return { side, thick: clamp(num(v, ['thickness', 'L'], 10), 0.1, 1e5), convection: v.mode === 'convection', dir: t1 >= t2 ? 1 : -1 };
}

/** Wall standing across x (thickness along x), cyan arrows in the direction heat flows. */
export function buildSlab(p: SlabParams, box = DESK_BOX_M): Built {
  const t = Math.max(p.thick, p.side * 0.04);
  const wall = new THREE.BoxGeometry(t, p.side, p.side);
  wall.translate(0, p.side / 2, 0);
  const arrows: THREE.BufferGeometry[] = [];
  const len = p.side * 0.35;
  for (const k of [0.25, 0.5, 0.75]) {
    const a = new THREE.ShapeGeometry(arrowShape(len, p.side * 0.08));
    if (p.dir < 0) a.rotateZ(Math.PI);
    const x0 = p.convection ? t / 2 + p.side * 0.05 : p.dir > 0 ? -t / 2 - len - p.side * 0.05 : t / 2 + len + p.side * 0.05;
    a.translate(x0, p.side * k, p.side / 2 + 0.5);
    arrows.push(a);
  }
  return finish([wall], arrows, box);
}

// ----------------------------------------------------------------------------- butt weld (heat input)

export interface ButtParams {
  t: number;
}

export function buttParams(v: Vals): ButtParams {
  return { t: clamp(num(v, ['t', 'thickness'], 10), 0.5, 500) };
}

/** Two plates of thickness t meeting along x = 0, cyan bead on top of the joint. */
export function buildButt(p: ButtParams, box = DESK_BOX_M): Built {
  const W = 8 * p.t;
  const L = 12 * p.t;
  const a = new THREE.BoxGeometry(W, p.t, L);
  a.translate(-W / 2 - p.t * 0.05, p.t / 2, 0);
  const b = new THREE.BoxGeometry(W, p.t, L);
  b.translate(W / 2 + p.t * 0.05, p.t / 2, 0);
  const bead = new THREE.CylinderGeometry(p.t * 0.5, p.t * 0.5, L, 20, 1, false, 0, Math.PI);
  bead.rotateX(Math.PI / 2);
  bead.rotateZ(-Math.PI / 2);
  bead.scale(1, 0.45, 1);
  bead.translate(0, p.t, 0);
  return finish([a, b], [bead], box);
}

// ----------------------------------------------------------------------------- dispatch

export function buildMore(family: MoreFamily, v: Vals, outputs: Outs = {}): Built | null {
  switch (family) {
    case 'vessel':
      return buildVessel(vesselParams(v));
    case 'hydraulic':
      return buildHydraulic(hydraulicParams(v, outputs));
    case 'pulleys':
      return buildPulleys(pulleyParams(v, outputs));
    case 'flywheel':
      return buildFlywheel(flywheelParams(v));
    case 'weld':
      return buildWeld(weldParams(v));
    case 'sheet':
      return buildSheet(sheetParams(v, outputs));
    case 'section':
      return buildSection(sectionParams(v));
    case 'pipe':
      return buildPipe(pipeParams(v));
    case 'disc':
      return buildDisc(discParams(v));
    case 'cam':
      return buildCam(camParams(v));
    case 'drag':
      return buildDrag(dragParams(v));
    case 'torque':
      return buildTorque();
    case 'slab':
      return buildSlab(slabParams(v));
    case 'butt':
      return buildButt(buttParams(v));
    default:
      return null;
  }
}

export function moreKey(family: MoreFamily, v: Vals, outputs: Outs = {}): string {
  switch (family) {
    case 'vessel':
      return JSON.stringify(vesselParams(v));
    case 'hydraulic':
      return JSON.stringify(hydraulicParams(v, outputs));
    case 'pulleys':
      return JSON.stringify(pulleyParams(v, outputs));
    case 'flywheel':
      return JSON.stringify(flywheelParams(v));
    case 'weld':
      return JSON.stringify(weldParams(v));
    case 'sheet':
      return JSON.stringify(sheetParams(v, outputs));
    case 'section':
      return JSON.stringify(sectionParams(v));
    case 'pipe':
      return JSON.stringify(pipeParams(v));
    case 'disc':
      return JSON.stringify(discParams(v));
    case 'cam':
      return JSON.stringify(camParams(v));
    case 'drag':
      return JSON.stringify(dragParams(v));
    case 'torque':
      return 'torque';
    case 'slab':
      return JSON.stringify(slabParams(v));
    case 'butt':
      return JSON.stringify(buttParams(v));
    default:
      return 'none';
  }
}
