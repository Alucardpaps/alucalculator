/**
 * Parametric part: history of Sketch → Extrude / Revolve features, regenerated
 * into solid bodies (three.js BufferGeometry, millimetres) with CSG for
 * join / cut / intersect (three-bvh-csg).
 *
 * Every solid starts ON its sketch plane (Inventor/SolidWorks behaviour):
 * "normal" grows along the plane normal, "reverse" against it, "symmetric" half
 * each side. Editing a sketch or a feature and calling `regenerate` rebuilds
 * everything downstream.
 */
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg';
import { type Sketch, emptySketch } from './sketch';
import { detectProfiles, type ProfileRegion } from './profiles';
import {
  shellInnerSolid, loftSolid, coilSolid, coilValidation, sheetMetalBody, lineChain, curveChain, sweepSolid, sweepRows, gridMesh, gridArea, thickenGrid, loftRows, type SurfaceGrid,
  SHELL_FACE_DIRS, type ShellFace, type ShellOpenPlane, type SheetMetalBend, type HemSpec, type EdgeFlangeSpec, type FlatBendLine,
} from './advancedFeatures';

export type V3 = [number, number, number];

export interface PlaneFrame {
  origin: V3;
  normal: V3;
  xDir: V3;
}

export type OriginPlaneId = 'XY' | 'XZ' | 'YZ';

export const ORIGIN_PLANES: Record<OriginPlaneId, PlaneFrame & { label: { tr: string; en: string } }> = {
  XY: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0], label: { tr: 'Ön düzlem (XY)', en: 'Front plane (XY)' } },
  XZ: { origin: [0, 0, 0], normal: [0, 1, 0], xDir: [1, 0, 0], label: { tr: 'Üst düzlem (XZ)', en: 'Top plane (XZ)' } },
  YZ: { origin: [0, 0, 0], normal: [1, 0, 0], xDir: [0, 0, -1], label: { tr: 'Sağ düzlem (YZ)', en: 'Right plane (YZ)' } },
};

export type Operation = 'new' | 'join' | 'cut' | 'intersect';

export interface SketchFeature {
  id: string;
  type: 'sketch';
  name: string;
  plane: PlaneFrame;
  /** human label of what the sketch sits on */
  planeLabel: string;
  sketch: Sketch;
  visible: boolean;
}

export interface ExtrudeFeature {
  id: string;
  type: 'extrude';
  name: string;
  sketchId: string;
  /** chosen profile regions; empty = automatic (all closed loops, nested = holes) */
  regionKeys: string[];
  distance: number;
  direction: 'normal' | 'reverse' | 'symmetric';
  operation: Operation;
  suppressed?: boolean;
}

export interface RevolveFeature {
  id: string;
  type: 'revolve';
  name: string;
  sketchId: string;
  regionKeys: string[];
  /** 'X' | 'Y' sketch axes through the origin, or the id of a sketch line */
  axis: string;
  angle: number;
  operation: Operation;
  suppressed?: boolean;
}

export type HoleType = 'simple' | 'counterbore' | 'countersink' | 'tapped';

export interface HoleFeature {
  id: string;
  type: 'hole';
  name: string;
  holeType: HoleType;
  standardSize: string; // e.g. "M6", "M8", "Custom"
  diameter: number; // pilot / drill diameter in mm
  depth: number; // depth in mm
  isThroughAll: boolean;
  direction?: 'normal' | 'reverse';
  cboreDiameter?: number;
  cboreDepth?: number;
  csinkDiameter?: number;
  csinkAngle?: number;
  threadPitch?: number;
  plane: PlaneFrame;
  planeLabel?: string;
  center: { x: number; y: number };
  /** Optional linked sketch: points in this sketch define hole positions */
  sketchId?: string;
  suppressed?: boolean;
}

export type ThreadStandard = 'ISO_METRIC' | 'UNC' | 'UNF' | 'G_PIPE' | 'CUSTOM';

export interface ThreadFeature {
  id: string;
  type: 'thread';
  name: string;
  standard: ThreadStandard;
  size: string; // e.g. "M6", "M8"
  nominalDiameter: number; // mm
  pitch: number; // mm
  length: number; // mm
  isInternal: boolean; // true = female / tapped, false = male / bolt
  direction?: 'normal' | 'reverse';
  plane: PlaneFrame;
  planeLabel?: string;
  center: { x: number; y: number };
  suppressed?: boolean;
}

export interface LinearPatternFeature {
  id: string;
  type: 'linearPattern';
  name: string;
  targetFeatureId: string;
  dir1Axis: 'X' | 'Y' | 'Z';
  dir1Count: number;
  dir1Spacing: number; // mm
  dir2Enabled?: boolean;
  dir2Axis?: 'X' | 'Y' | 'Z';
  dir2Count?: number;
  dir2Spacing?: number; // mm
  suppressed?: boolean;
}

export interface CircularPatternFeature {
  id: string;
  type: 'circularPattern';
  name: string;
  targetFeatureId: string;
  axis: 'X' | 'Y' | 'Z';
  count: number;
  totalAngle: number; // degrees, default 360
  suppressed?: boolean;
}

export interface MirrorFeature {
  id: string;
  type: 'mirror';
  name: string;
  targetFeatureId: string;
  plane: 'XY' | 'XZ' | 'YZ';
  suppressed?: boolean;
}

export interface ImportedSolidFeature {
  id: string;
  type: 'importedSolid';
  name: string;
  partId?: string;
  suppressed?: boolean;
}

export interface ShellPick { n: [number, number, number]; d: number }

/** Hollow every body with a constant wall (SolidWorks / Inventor Shell). */
export interface ShellFeature {
  id: string;
  type: 'shell';
  name: string;
  thickness: number;
  /** faces removed by the shell, picked by outward direction (every face facing that way) */
  openFaces: ShellFace[];
  /** faces removed by the shell, picked in the viewport: outward normal + plane offset n·p = d */
  openPicks?: ShellPick[];
  suppressed?: boolean;
}

/** Ruled loft through the largest closed profile of two or more sketches. */
export interface LoftFeature {
  id: string;
  type: 'loft';
  name: string;
  sketchIds: string[];
  operation: Operation;
  suppressed?: boolean;
}

/** Helix (spring / thread groove) or flat spiral swept with a circular section. */
export interface CoilFeature {
  id: string;
  type: 'coil';
  name: string;
  mode: 'helix' | 'spiral';
  radius: number;
  pitch: number;
  turns: number;
  wireDiameter: number;
  taperDeg: number;
  leftHand: boolean;
  plane: PlaneFrame;
  planeLabel?: string;
  center: { x: number; y: number };
  operation: Operation;
  suppressed?: boolean;
}

/** Sheet-metal Base Flange: open sketch lines folded with thickness + inner bend radius. */
export interface SheetMetalFeature {
  id: string;
  type: 'sheetMetal';
  name: string;
  sketchId: string;
  thickness: number;
  bendRadius: number;
  /** flange width along the sketch normal */
  depth: number;
  direction: ExtrudeFeature['direction'];
  side: 'left' | 'right' | 'mid';
  /** 0 = automatic from the DIN 6935 k table */
  kFactor: number;
  /** show the flat pattern instead of the folded part */
  flat: boolean;
  /** hems at the first / last free end of the chain */
  hemStart?: HemSpec | null;
  hemEnd?: HemSpec | null;
  /** edge flanges on the width edges of the base flange */
  edge?: EdgeFlangeSpec | null;
  operation: Operation;
  suppressed?: boolean;
}

/** Sweep a closed profile along a path sketch (lines / arcs / circle). */
export interface SweepFeature {
  id: string;
  type: 'sweep';
  name: string;
  profileSketchId: string;
  pathSketchId: string;
  /** total twist along the path, degrees */
  twist: number;
  /** profile scale at the path end (1 = constant section) */
  endScale: number;
  operation: Operation;
  suppressed?: boolean;
}

/** Zero-thickness surface body built from sketch curves (open or closed). */
export interface SurfaceFeature {
  id: string;
  type: 'surface';
  name: string;
  kind: 'extrude' | 'revolve' | 'loft' | 'sweep';
  /** generating curve (extrude / revolve / sweep profile) */
  sketchId: string;
  distance: number;
  direction: ExtrudeFeature['direction'];
  /** revolve axis: 'X' | 'Y' or a sketch line id */
  axis: string;
  angle: number;
  /** loft sections, in order */
  sketchIds: string[];
  /** sweep path */
  pathSketchId: string;
  suppressed?: boolean;
}

/** Turn a surface body into a solid of constant thickness. */
export interface ThickenFeature {
  id: string;
  type: 'thicken';
  name: string;
  /** id of the surface feature */
  surfaceId: string;
  thickness: number;
  side: 'out' | 'in' | 'both';
  operation: Operation;
  suppressed?: boolean;
}

export interface SurfaceBody {
  id: string;
  featureId: string;
  geometry: THREE.BufferGeometry;
  grid: SurfaceGrid;
  area: number;
}

export interface SheetMetalInfo {
  developedLength: number;
  kFactor: number;
  bends: SheetMetalBend[];
  thickness: number;
  depth: number;
  /** flat pattern (blank lower-left at 0,0) for the DXF export */
  flatLoops: { x: number; y: number }[][];
  bendLines: FlatBendLine[];
  blank: { length: number; width: number };
}

export type Feature =
  | SketchFeature
  | ShellFeature
  | LoftFeature
  | CoilFeature
  | SheetMetalFeature
  | SweepFeature
  | SurfaceFeature
  | ThickenFeature
  | ExtrudeFeature
  | RevolveFeature
  | HoleFeature
  | ThreadFeature
  | LinearPatternFeature
  | CircularPatternFeature
  | MirrorFeature
  | ImportedSolidFeature;

export interface PartDoc {
  name: string;
  features: Feature[];
  linkedPartId?: string;
}

export interface Body {
  id: string;
  name: string;
  geometry: THREE.BufferGeometry;
  /** feature that created it */
  featureId: string;
}

export interface RegenResult {
  bodies: Body[];
  errors: Record<string, string>;
  /** tool solid of each solid feature (for previews / highlighting) */
  tools: Record<string, THREE.BufferGeometry>;
  /** derived engineering data per feature (sheet-metal flat length, …) */
  info: Record<string, SheetMetalInfo>;
  /** surface bodies still visible (those consumed by a later Thicken are dropped) */
  surfaces: SurfaceBody[];
  /** area of every surface feature (mm²), consumed or not */
  surfaceAreas: Record<string, number>;
}

export const v3 = (a: V3) => new THREE.Vector3(a[0], a[1], a[2]);

export function planeBasis(p: PlaneFrame) {
  const n = v3(p.normal).normalize();
  const x = v3(p.xDir).normalize();
  const y = new THREE.Vector3().crossVectors(n, x).normalize();
  const o = v3(p.origin);
  const m = new THREE.Matrix4().makeBasis(x, y, n).setPosition(o);
  return { o, x, y, n, matrix: m };
}

/** sketch (u,v) mm → world */
export function sketchToWorld(p: PlaneFrame, u: number, v: number): THREE.Vector3 {
  const b = planeBasis(p);
  return b.o.clone().addScaledVector(b.x, u).addScaledVector(b.y, v);
}

/** world → sketch (u,v) of the projection onto the plane */
export function worldToSketch(p: PlaneFrame, w: THREE.Vector3): { x: number; y: number } {
  const b = planeBasis(p);
  const d = w.clone().sub(b.o);
  return { x: d.dot(b.x), y: d.dot(b.y) };
}

/**
 * Plane frame on a picked planar face: through `point` with `normal`; origin is
 * the projection of the world origin so sketch coordinates stay meaningful.
 */
export function planeFromFace(point: THREE.Vector3, normalIn: THREE.Vector3): PlaneFrame {
  const n = normalIn.clone().normalize();
  for (const k of ['x', 'y', 'z'] as const) if (Math.abs(n[k]) < 1e-4) n[k] = 0;
  n.normalize();
  const Y = new THREE.Vector3(0, 1, 0);
  let x = new THREE.Vector3().crossVectors(Y, n);
  if (x.lengthSq() < 1e-6) x = new THREE.Vector3(1, 0, 0);
  x.normalize();
  const o = n.clone().multiplyScalar(point.dot(n));
  const r = (v: THREE.Vector3): V3 => [round(v.x), round(v.y), round(v.z)];
  return { origin: r(o), normal: r(n), xDir: r(x) };
}

const round = (v: number) => Math.round(v * 1e6) / 1e6;

// ───────────────────────────── geometry builders ─────────────────────────────

function shapeFromRegion(r: ProfileRegion): THREE.Shape {
  const shape = new THREE.Shape(r.outer.map((p) => new THREE.Vector2(p.x, p.y)));
  for (const h of r.holes) shape.holes.push(new THREE.Path(h.map((p) => new THREE.Vector2(p.x, p.y))));
  return shape;
}

function signedVolume(g: THREE.BufferGeometry): number {
  const pos = g.getAttribute('position');
  const idx = g.getIndex();
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let v = 0;
  const n = idx ? idx.count : pos.count;
  for (let i = 0; i < n; i += 3) {
    const ia = idx ? idx.getX(i) : i, ib = idx ? idx.getX(i + 1) : i + 1, ic = idx ? idx.getX(i + 2) : i + 2;
    a.fromBufferAttribute(pos, ia); b.fromBufferAttribute(pos, ib); c.fromBufferAttribute(pos, ic);
    v += a.dot(new THREE.Vector3().crossVectors(b, c)) / 6;
  }
  return v;
}

export function volumeOf(g: THREE.BufferGeometry) {
  return Math.abs(signedVolume(g));
}

/** Non-indexed, position+normal only, outward winding — what CSG wants. */
function normalise(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(out.attributes)) if (k !== 'position') out.deleteAttribute(k);
  out.clearGroups();
  if (signedVolume(out) < 0) {
    const p = out.getAttribute('position') as THREE.BufferAttribute;
    const arr = p.array as Float32Array;
    for (let i = 0; i < arr.length; i += 9) {
      for (let k = 0; k < 3; k++) { const t = arr[i + 3 + k]; arr[i + 3 + k] = arr[i + 6 + k]; arr[i + 6 + k] = t; }
    }
    p.needsUpdate = true;
  }
  out.computeVertexNormals();
  return out;
}

/**
 * `pad` (mm) lengthens the tool at both ends. Cut tools are padded by
 * 1 µm so their caps are never exactly coplanar with the body faces they start on
 * (coplanar booleans leave slivers and broken edges) — the same trick SolidWorks
 * applies internally. Invisible at any realistic tolerance.
 */
export function extrudeRegions(plane: PlaneFrame, regions: ProfileRegion[], distance: number, direction: ExtrudeFeature['direction'], pad = 0): THREE.BufferGeometry | null {
  if (!regions.length || !(distance > 0)) return null;
  const basis = planeBasis(plane);
  const z0 = (direction === 'normal' ? 0 : direction === 'reverse' ? -distance : -distance / 2) - pad;
  const depth = distance + 2 * pad;

  const pieces: THREE.BufferGeometry[] = [];
  for (const r of regions) {
    const shape = shapeFromRegion(r);
    const g = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: false, curveSegments: 1, steps: 1 });
    g.translate(0, 0, z0);
    g.applyMatrix4(basis.matrix);
    pieces.push(normalise(g));
  }

  if (pieces.length === 0) return null;
  if (pieces.length === 1) return pieces[0];
  const merged = BufferGeometryUtils.mergeGeometries(pieces, false);
  return merged ? normalise(merged) : pieces[0];
}

/** Axis of revolution in sketch coords: point + unit direction. */
export function revolveAxis(sk: Sketch, axis: string): { p: { x: number; y: number }; d: { x: number; y: number } } | null {
  if (axis === 'X') return { p: { x: 0, y: 0 }, d: { x: 1, y: 0 } };
  if (axis === 'Y') return { p: { x: 0, y: 0 }, d: { x: 0, y: 1 } };
  const e = sk.entities.find((x) => x.id === axis);
  if (!e || e.type !== 'line') return null;
  const a = sk.points[e.p1], b = sk.points[e.p2];
  const L = Math.hypot(b.x - a.x, b.y - a.y);
  if (L < 1e-9) return null;
  return { p: { x: a.x, y: a.y }, d: { x: (b.x - a.x) / L, y: (b.y - a.y) / L } };
}

function revolvePolygon(poly: { r: number; t: number }[], angleDeg: number): THREE.BufferGeometry {
  const full = angleDeg >= 359.999;
  const ang = (Math.min(360, Math.max(0.1, angleDeg)) * Math.PI) / 180;
  const S = Math.max(8, Math.ceil((ang / (2 * Math.PI)) * 96));
  const pos: number[] = [];
  const P = (r: number, t: number, phi: number) => [r * Math.sin(phi), t, r * Math.cos(phi)];
  const n = poly.length;
  for (let j = 0; j < S; j++) {
    const f0 = (ang * j) / S, f1 = (ang * (j + 1)) / S;
    for (let i = 0; i < n; i++) {
      const a = poly[i], b = poly[(i + 1) % n];
      const A0 = P(a.r, a.t, f0), B0 = P(b.r, b.t, f0), A1 = P(a.r, a.t, f1), B1 = P(b.r, b.t, f1);
      pos.push(...A0, ...B0, ...B1, ...A0, ...B1, ...A1);
    }
  }
  if (!full) {
    const contour = poly.map((p) => new THREE.Vector2(p.r, p.t));
    const tris = THREE.ShapeUtils.triangulateShape(contour, []);
    for (const [i, j, k] of tris) {
      const a = poly[i], b = poly[j], c = poly[k];
      pos.push(...P(a.r, a.t, 0), ...P(c.r, c.t, 0), ...P(b.r, b.t, 0));
      pos.push(...P(a.r, a.t, ang), ...P(b.r, b.t, ang), ...P(c.r, c.t, ang));
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
}

export function revolveRegions(plane: PlaneFrame, sk: Sketch, regions: ProfileRegion[], axisRef: string, angle: number): { geometry: THREE.BufferGeometry | null; error?: string } {
  const ax = revolveAxis(sk, axisRef);
  if (!ax) return { geometry: null, error: 'axis' };
  if (!regions.length) return { geometry: null, error: 'profile' };
  const perp = { x: -ax.d.y, y: ax.d.x };
  const toRT = (q: { x: number; y: number }) => {
    const dx = q.x - ax.p.x, dy = q.y - ax.p.y;
    return { t: dx * ax.d.x + dy * ax.d.y, s: dx * perp.x + dy * perp.y };
  };
  // the profile must lie on one side of the axis
  const allS = regions.flatMap((r) => r.outer.map((q) => toRT(q).s));
  const pos = allS.filter((v) => v > 1e-6).length, neg = allS.filter((v) => v < -1e-6).length;
  if (pos && neg) return { geometry: null, error: 'crosses-axis' };
  const side = neg > pos ? -1 : 1;

  const evaluator = makeEvaluator();
  let acc: Brush | null = null;
  for (const r of regions) {
    const outer = normalise(revolvePolygon(r.outer.map((q) => { const v = toRT(q); return { r: Math.abs(v.s), t: v.t }; }), angle));
    let brush = new Brush(outer);
    for (const h of r.holes) {
      const hole = normalise(revolvePolygon(h.map((q) => { const v = toRT(q); return { r: Math.abs(v.s), t: v.t }; }), angle));
      brush = evaluator.evaluate(brush, new Brush(hole), SUBTRACTION) as Brush;
    }
    acc = acc ? (evaluator.evaluate(acc, brush, ADDITION) as Brush) : brush;
  }
  if (!acc) return { geometry: null, error: 'profile' };
  // local frame: Y = axis, Z = in-plane perpendicular (towards profile side), X = Y × Z
  const ey = new THREE.Vector3(ax.d.x, ax.d.y, 0);
  const ez = new THREE.Vector3(perp.x * side, perp.y * side, 0);
  const ex = new THREE.Vector3().crossVectors(ey, ez);
  const local = new THREE.Matrix4().makeBasis(ex, ey, ez).setPosition(ax.p.x, ax.p.y, 0);
  const g = acc.geometry.clone();
  g.applyMatrix4(local);
  g.applyMatrix4(planeBasis(plane).matrix);
  return { geometry: normalise(g) };
}

function makeEvaluator() {
  const ev = new Evaluator();
  ev.attributes = ['position', 'normal'];
  ev.useGroups = false;
  return ev;
}

const boxOf = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!.clone(); };
const triCount = (g: THREE.BufferGeometry) => (g.index ? g.index.count : g.getAttribute('position').count) / 3;

export function selectRegions(sk: Sketch, keys: string[]): ProfileRegion[] {
  const prof = detectProfiles(sk);
  if (!keys.length) return prof.auto.length > 0 ? prof.auto : prof.regions;
  const set = new Set(keys);
  return [...prof.regions, ...prof.auto].filter((r, i, arr) => set.has(r.key) && arr.findIndex((x) => x.key === r.key) === i);
}

// ───────────────────────────── hole & thread tool builders ─────────────────────────────

/**
 * Hole Tool Generator — Normative Standards Tier:
 * - DIN 912 (Socket head cap screw counterbore)
 * - DIN 7991 (Countersunk screw 90° head)
 * - ISO 261 / ISO 965 (Metric screw threads tap drill clearance)
 */
export function generateHoleTool(f: HoleFeature): THREE.BufferGeometry | null {
  const depth = Math.max(0.5, f.isThroughAll ? 1000 : f.depth);
  const pad = 1.0; // 1mm extension above face for clean CSG puncture
  const pieces: THREE.BufferGeometry[] = [];
  const rotZ = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  const segments = 32;
  const dirSign = f.direction === 'normal' ? 1 : -1;

  const makeCyl = (rTop: number, rBot: number, zStart: number, zEnd: number, cx: number, cy: number) => {
    const H = Math.max(0.01, Math.abs(zEnd - zStart));
    const zMid = (zStart + zEnd) / 2;
    const g = new THREE.CylinderGeometry(rTop, rBot, H, segments);
    g.applyMatrix4(rotZ);
    g.translate(cx, cy, zMid);
    return g;
  };

  if (f.holeType === 'counterbore') {
    const cboreD = Math.max(f.diameter + 0.2, f.cboreDiameter ?? (f.diameter * 1.6));
    const cboreH = Math.min(depth - 0.1, Math.max(0.5, f.cboreDepth ?? (f.diameter * 0.8)));

    // Counterbore pocket
    const zStart1 = dirSign === -1 ? pad : -pad;
    const zEnd1 = dirSign === -1 ? -cboreH : cboreH;
    pieces.push(makeCyl(cboreD / 2, cboreD / 2, zStart1, zEnd1, f.center.x, f.center.y));

    // Pilot drill hole
    const zStart2 = zEnd1;
    const zEnd2 = dirSign === -1 ? -depth : depth;
    pieces.push(makeCyl(f.diameter / 2, f.diameter / 2, zStart2, zEnd2, f.center.x, f.center.y));
  } else if (f.holeType === 'countersink') {
    const csinkD = Math.max(f.diameter + 0.2, f.csinkDiameter ?? (f.diameter * 2.0));
    const angleRad = ((f.csinkAngle ?? 90) * Math.PI) / 180;
    const csinkH = Math.min(depth - 0.1, Math.max(0.5, (csinkD - f.diameter) / (2 * Math.tan(angleRad / 2))));

    // Conical sink
    const zStart1 = dirSign === -1 ? pad : -pad;
    const zEnd1 = dirSign === -1 ? -csinkH : csinkH;
    const rTop = dirSign === -1 ? csinkD / 2 : f.diameter / 2;
    const rBot = dirSign === -1 ? f.diameter / 2 : csinkD / 2;
    pieces.push(makeCyl(rTop, rBot, zStart1, zEnd1, f.center.x, f.center.y));

    // Pilot drill hole
    const zStart2 = zEnd1;
    const zEnd2 = dirSign === -1 ? -depth : depth;
    pieces.push(makeCyl(f.diameter / 2, f.diameter / 2, zStart2, zEnd2, f.center.x, f.center.y));
  } else {
    // Simple or Tapped hole cylinder
    const zStart = dirSign === -1 ? pad : -pad;
    const zEnd = dirSign === -1 ? -depth : depth;
    pieces.push(makeCyl(f.diameter / 2, f.diameter / 2, zStart, zEnd, f.center.x, f.center.y));
  }

  let merged: THREE.BufferGeometry | null = null;
  if (pieces.length === 1) {
    merged = pieces[0];
  } else {
    merged = BufferGeometryUtils.mergeGeometries(pieces, false);
  }
  if (!merged) return null;

  const basis = planeBasis(f.plane);
  merged.applyMatrix4(basis.matrix);
  return normalise(merged);
}

/**
 * Thread Tool Generator — Normative Standard ISO 68-1 / ISO 261:
 * Generates CSG subtraction tool for threaded hole (female) or threaded shaft (male).
 */
export function generateThreadTool(f: ThreadFeature): THREE.BufferGeometry | null {
  const rotZ = new THREE.Matrix4().makeRotationX(Math.PI / 2);
  const pad = 1.0;
  const dirSign = f.direction === 'normal' ? 1 : -1;
  const length = Math.max(1, f.length);
  const d = Math.max(1, f.nominalDiameter);
  const zStart = dirSign === -1 ? pad : -pad;
  const zEnd = dirSign === -1 ? -length : length;
  const H = Math.abs(zEnd - zStart);
  const zMid = (zStart + zEnd) / 2;

  // Internal thread tap bore
  const r = (f.isInternal ? d : Math.max(0.5, d - 1.0825 * f.pitch)) / 2;
  const g = new THREE.CylinderGeometry(r, r, H, 32);
  g.applyMatrix4(rotZ);
  g.translate(f.center.x, f.center.y, zMid);

  const basis = planeBasis(f.plane);
  g.applyMatrix4(basis.matrix);
  return normalise(g);
}

// ───────────────────────────── regeneration ─────────────────────────────

export function regenerate(doc: PartDoc, upToIndex?: number, baseGeometry?: THREE.BufferGeometry | null): RegenResult {
  const bodies: Body[] = [];
  const errors: Record<string, string> = {};
  const tools: Record<string, THREE.BufferGeometry> = {};
  const info: Record<string, SheetMetalInfo> = {};
  const evaluator = makeEvaluator();
  let bodySeq = 0;

  /** new / join / cut / intersect a finished tool solid against the current bodies */
  const applyTool = (fid: string, tool: THREE.BufferGeometry, operation: Operation) => {
    tools[fid] = tool;
    const op: Operation = operation === 'new' || bodies.length === 0 ? (operation === 'cut' || operation === 'intersect' ? operation : 'new') : operation;
    if (op === 'new') { bodies.push({ id: `body-${++bodySeq}`, name: `Body ${bodySeq}`, geometry: tool, featureId: fid }); return; }
    if (bodies.length === 0) { errors[fid] = 'nothing-to-cut'; return; }
    const tb = boxOf(tool);
    const touched = bodies.filter((b) => boxOf(b.geometry).intersectsBox(tb));
    if (op === 'join') {
      if (!touched.length) { bodies.push({ id: `body-${++bodySeq}`, name: `Body ${bodySeq}`, geometry: tool, featureId: fid }); return; }
      let acc = new Brush(tool);
      for (const b of touched) acc = evaluator.evaluate(acc, new Brush(b.geometry), ADDITION) as Brush;
      touched[0].geometry = normalise(acc.geometry);
      for (const b of touched.slice(1)) bodies.splice(bodies.indexOf(b), 1);
      return;
    }
    if (!touched.length) { errors[fid] = 'no-intersection'; return; }
    for (const b of touched) {
      const res = evaluator.evaluate(new Brush(b.geometry), new Brush(tool), op === 'cut' ? SUBTRACTION : INTERSECTION) as Brush;
      if (triCount(res.geometry) === 0) bodies.splice(bodies.indexOf(b), 1);
      else b.geometry = normalise(res.geometry);
    }
  };
  const sketches = new Map<string, SketchFeature>();
  const last = upToIndex ?? doc.features.length - 1;
  const surfaces: SurfaceBody[] = [];
  const consumed = new Set<string>();
  /** sketch curve chain → world points */
  const worldCurve = (sk: SketchFeature) => {
    const c = curveChain(sk.sketch);
    return c ? { pts: c.pts.map((q) => sketchToWorld(sk.plane, q.x, q.y)), closed: c.closed } : null;
  };

  doc.features.forEach((f, idx) => {
    if (idx > last) return;
    if (f.type === 'sketch') { sketches.set(f.id, f); return; }
    if (f.suppressed) return;

    if (f.type === 'importedSolid') {
      if (baseGeometry) {
        bodies.push({
          id: `body-${f.id}`,
          name: f.name || 'Solid Body',
          geometry: baseGeometry.clone(),
          featureId: f.id,
        });
      }
      return;
    }

    if (f.type === 'shell') {
      if (!bodies.length) { errors[f.id] = 'nothing-to-cut'; return; }
      if (!(f.thickness > 0)) { errors[f.id] = 'empty'; return; }
      const dirs: ShellOpenPlane[] = [
        ...f.openFaces.map((k) => ({ n: SHELL_FACE_DIRS[k] })),
        ...(f.openPicks || []).map((p) => ({ n: v3(p.n).normalize(), d: p.d })),
      ];
      const inners: THREE.BufferGeometry[] = [];
      for (const b of [...bodies]) {
        // imported solids keep their source winding; the offset needs outward-facing triangles
        if (signedVolume(b.geometry) < 0 || b.geometry.index) b.geometry = normalise(b.geometry);
        const raw = shellInnerSolid(b.geometry, f.thickness, dirs, Math.max(1, f.thickness));
        if (!raw) continue;
        const innerSigned = signedVolume(raw);
        // an inverted offset means the wall is thicker than the part allows
        if (!(innerSigned > 0)) { errors[f.id] = 'shell-too-thick'; continue; }
        const inner = normalise(raw);
        inners.push(inner);
        const res = evaluator.evaluate(new Brush(b.geometry), new Brush(inner), SUBTRACTION) as Brush;
        if (triCount(res.geometry) === 0) { errors[f.id] = 'shell-too-thick'; continue; }
        b.geometry = normalise(res.geometry);
      }
      if (inners.length) tools[f.id] = inners.length === 1 ? inners[0] : normalise(BufferGeometryUtils.mergeGeometries(inners, false)!);
      return;
    }

    if (f.type === 'loft') {
      const loops: THREE.Vector3[][] = [];
      for (const sid of f.sketchIds) {
        const sk = sketches.get(sid);
        if (!sk) { errors[f.id] = 'sketch-missing'; return; }
        const regs = selectRegions(sk.sketch, []);
        if (!regs.length) { errors[f.id] = 'no-profile'; return; }
        const big = regs.reduce((a, r) => (Math.abs(r.area) > Math.abs(a.area) ? r : a));
        loops.push(big.outer.map((q) => sketchToWorld(sk.plane, q.x, q.y)));
      }
      if (loops.length < 2) { errors[f.id] = 'loft-profiles'; return; }
      const raw = loftSolid(loops);
      if (!raw) { errors[f.id] = 'loft-profiles'; return; }
      applyTool(f.id, normalise(raw), f.operation);
      return;
    }

    if (f.type === 'coil') {
      const p = { mode: f.mode, radius: f.radius, pitch: f.pitch, turns: f.turns, wireDiameter: f.wireDiameter, taperDeg: f.taperDeg, leftHand: f.leftHand };
      const bad = coilValidation(p);
      if (bad) { errors[f.id] = bad; return; }
      const raw = coilSolid(p);
      if (!raw) { errors[f.id] = 'empty'; return; }
      raw.translate(f.center.x, f.center.y, 0);
      raw.applyMatrix4(planeBasis(f.plane).matrix);
      applyTool(f.id, normalise(raw), f.operation);
      return;
    }

    if (f.type === 'sweep') {
      const ps = sketches.get(f.profileSketchId), pa = sketches.get(f.pathSketchId);
      if (!ps || !pa) { errors[f.id] = 'sketch-missing'; return; }
      const regs = selectRegions(ps.sketch, []);
      if (!regs.length) { errors[f.id] = 'sweep-profile'; return; }
      const big = regs.reduce((a, r) => (Math.abs(r.area) > Math.abs(a.area) ? r : a));
      const path = worldCurve(pa);
      if (!path || path.pts.length < 2) { errors[f.id] = 'sweep-path'; return; }
      const raw = sweepSolid(big.outer.map((q) => sketchToWorld(ps.plane, q.x, q.y)), planeBasis(ps.plane).x, path.pts, path.closed, f.twist, f.endScale > 0 ? f.endScale : 1);
      if (!raw) { errors[f.id] = 'sweep-path'; return; }
      applyTool(f.id, normalise(raw), f.operation);
      return;
    }

    if (f.type === 'surface') {
      let grid: SurfaceGrid | null = null;
      if (f.kind === 'loft') {
        const curves = f.sketchIds.map((sid) => sketches.get(sid)).map((sk) => (sk ? worldCurve(sk) : null));
        if (curves.length < 2 || curves.some((c) => !c) || new Set(curves.map((c) => c!.closed)).size > 1) { errors[f.id] = 'surf-curve'; return; }
        const rows = loftRows(curves.map((c) => c!.pts), curves[0]!.closed);
        if (!rows) { errors[f.id] = 'surf-curve'; return; }
        grid = { rows, closedU: curves[0]!.closed, closedV: false };
      } else {
        const sk = sketches.get(f.sketchId);
        if (!sk) { errors[f.id] = 'sketch-missing'; return; }
        const c = worldCurve(sk);
        if (!c) { errors[f.id] = 'surf-curve'; return; }
        const b = planeBasis(sk.plane);
        if (f.kind === 'extrude') {
          if (!(f.distance > 0)) { errors[f.id] = 'empty'; return; }
          const z0 = f.direction === 'normal' ? 0 : f.direction === 'reverse' ? -f.distance : -f.distance / 2;
          grid = { rows: [z0, z0 + f.distance].map((z) => c.pts.map((p) => p.clone().addScaledVector(b.n, z))), closedU: c.closed, closedV: false };
        } else if (f.kind === 'revolve') {
          const ax = revolveAxis(sk.sketch, f.axis);
          if (!ax) { errors[f.id] = 'surf-curve'; return; }
          const o = sketchToWorld(sk.plane, ax.p.x, ax.p.y);
          const d = b.x.clone().multiplyScalar(ax.d.x).addScaledVector(b.y, ax.d.y).normalize();
          const full = f.angle >= 359.999;
          const ang = (Math.min(360, Math.max(0.1, f.angle)) * Math.PI) / 180;
          const S = Math.max(8, Math.ceil((ang / (2 * Math.PI)) * 96));
          const rows: THREE.Vector3[][] = [];
          for (let i = 0; i <= (full ? S - 1 : S); i++) rows.push(c.pts.map((p) => p.clone().sub(o).applyAxisAngle(d, (ang * i) / S).add(o)));
          grid = { rows, closedU: c.closed, closedV: full };
        } else {
          const pa = sketches.get(f.pathSketchId);
          const path = pa ? worldCurve(pa) : null;
          if (!path || path.pts.length < 2) { errors[f.id] = 'sweep-path'; return; }
          grid = { rows: sweepRows(c.pts, b.x, path.pts, path.closed).rows, closedU: c.closed, closedV: path.closed };
        }
      }
      if (!grid || grid.rows.length < 2 || grid.rows[0].length < 2) { errors[f.id] = 'surf-curve'; return; }
      surfaces.push({ id: `surf-${f.id}`, featureId: f.id, geometry: gridMesh(grid), grid, area: gridArea(grid) });
      return;
    }

    if (f.type === 'thicken') {
      const s = surfaces.find((x) => x.featureId === f.surfaceId);
      if (!s) { errors[f.id] = 'thicken-surface'; return; }
      const raw = thickenGrid(s.grid, f.thickness, f.side);
      if (!raw) { errors[f.id] = 'empty'; return; }
      consumed.add(s.featureId);
      applyTool(f.id, normalise(raw), f.operation);
      return;
    }

    if (f.type === 'sheetMetal') {
      const sk = sketches.get(f.sketchId);
      if (!sk) { errors[f.id] = 'sketch-missing'; return; }
      const lines = sk.sketch.entities.filter((e): e is Extract<typeof e, { type: 'line' }> => e.type === 'line' && !e.construction);
      const chain = lineChain(lines, sk.sketch.points);
      if (!chain) { errors[f.id] = 'sm-chain'; return; }
      if (chain.closed) {
        // closed profile → flat plate of sheet thickness (base flange from a closed sketch)
        const regs = selectRegions(sk.sketch, []);
        if (!regs.length) { errors[f.id] = 'no-profile'; return; }
        const tool = extrudeRegions(sk.plane, regs, f.thickness, f.direction);
        if (!tool) { errors[f.id] = 'empty'; return; }
        const loops = regs.map((r) => r.outer);
        let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
        for (const l of loops) for (const p of l) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
        const flatLoops = [...loops, ...regs.flatMap((r) => r.holes)].map((l) => l.map((p) => ({ x: p.x - x0, y: p.y - y0 })));
        info[f.id] = { developedLength: 0, kFactor: 0, bends: [], thickness: f.thickness, depth: f.thickness, flatLoops, bendLines: [], blank: { length: x1 - x0, width: y1 - y0 } };
        applyTool(f.id, tool, f.operation);
        return;
      }
      const w0 = f.direction === 'normal' ? 0 : f.direction === 'reverse' ? -f.depth : -f.depth / 2;
      const r = sheetMetalBody(chain.pts, {
        thickness: f.thickness, bendRadius: f.bendRadius, side: f.side, kFactor: f.kFactor,
        w0, w1: w0 + f.depth, hemStart: f.hemStart, hemEnd: f.hemEnd, edge: f.edge, flat: f.flat,
      });
      if (!r.body) { errors[f.id] = r.error || 'empty'; return; }
      const b = r.body;
      info[f.id] = {
        developedLength: b.section.developedLength, kFactor: b.section.kFactor, bends: b.section.bends,
        thickness: f.thickness, depth: f.depth, flatLoops: b.flatLoops, bendLines: b.bendLines, blank: b.blank,
      };
      const tool = normalise(b.geometry.applyMatrix4(planeBasis(sk.plane).matrix));
      applyTool(f.id, tool, f.operation);
      return;
    }

    if (f.type === 'hole') {
      const sf = f.sketchId ? sketches.get(f.sketchId) : undefined;
      const pointsToDrill: Array<{ x: number; y: number }> = [];
      if (sf) {
        const pointEnts = sf.sketch.entities.filter((e) => e.type === 'point');
        if (pointEnts.length > 0) {
          for (const pe of pointEnts) {
            const pt = sf.sketch.points[pe.p];
            if (pt) pointsToDrill.push({ x: pt.x, y: pt.y });
          }
        } else {
          for (const [pid, pt] of Object.entries(sf.sketch.points)) {
            if (pid !== 'O') pointsToDrill.push({ x: pt.x, y: pt.y });
          }
        }
      }
      if (pointsToDrill.length === 0) {
        pointsToDrill.push(f.center);
      }

      const holeTools: THREE.BufferGeometry[] = [];
      const plane = sf ? sf.plane : f.plane;
      for (const pt of pointsToDrill) {
        const singleTool = generateHoleTool({ ...f, plane, center: pt });
        if (singleTool) holeTools.push(singleTool);
      }
      if (!holeTools.length) { errors[f.id] = 'empty'; return; }
      const tool = holeTools.length === 1 ? holeTools[0] : normalise(BufferGeometryUtils.mergeGeometries(holeTools, false)!);
      tools[f.id] = tool;

      if (bodies.length === 0) { errors[f.id] = 'nothing-to-cut'; return; }
      const tb = boxOf(tool);
      const touched = bodies.filter((b) => boxOf(b.geometry).intersectsBox(tb));
      if (!touched.length) { errors[f.id] = 'no-intersection'; return; }
      for (const b of touched) {
        const res = evaluator.evaluate(new Brush(b.geometry), new Brush(tool), SUBTRACTION) as Brush;
        if (triCount(res.geometry) === 0) bodies.splice(bodies.indexOf(b), 1);
        else b.geometry = normalise(res.geometry);
      }
      return;
    }

    if (f.type === 'thread') {
      const tool = generateThreadTool(f);
      if (!tool) { errors[f.id] = 'empty'; return; }
      tools[f.id] = tool;
      if (bodies.length === 0) { errors[f.id] = 'nothing-to-cut'; return; }
      const tb = boxOf(tool);
      const touched = bodies.filter((b) => boxOf(b.geometry).intersectsBox(tb));
      if (!touched.length) { errors[f.id] = 'no-intersection'; return; }
      for (const b of touched) {
        const res = evaluator.evaluate(new Brush(b.geometry), new Brush(tool), SUBTRACTION) as Brush;
        if (triCount(res.geometry) === 0) bodies.splice(bodies.indexOf(b), 1);
        else b.geometry = normalise(res.geometry);
      }
      return;
    }

    if (f.type === 'linearPattern') {
      const targetTool = tools[f.targetFeatureId];
      if (!targetTool) { errors[f.id] = 'target-missing'; return; }
      const targetFeature = doc.features.find((x) => x.id === f.targetFeatureId);
      const isCut = targetFeature && (targetFeature.type === 'hole' || targetFeature.type === 'thread' || ('operation' in targetFeature && targetFeature.operation === 'cut'));

      const dirVec = (axis: 'X' | 'Y' | 'Z') => (axis === 'X' ? new THREE.Vector3(1, 0, 0) : axis === 'Y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1));
      const v1 = dirVec(f.dir1Axis);
      const v2 = dirVec(f.dir2Axis || (f.dir1Axis === 'X' ? 'Y' : 'X'));
      const count1 = Math.max(1, f.dir1Count);
      const count2 = f.dir2Enabled ? Math.max(1, f.dir2Count || 1) : 1;

      const patternTools: THREE.BufferGeometry[] = [];
      for (let i = 0; i < count1; i++) {
        for (let j = 0; j < count2; j++) {
          if (i === 0 && j === 0) continue;
          const offset = v1.clone().multiplyScalar(i * f.dir1Spacing).addScaledVector(v2, j * (f.dir2Spacing || 0));
          const clone = targetTool.clone();
          clone.translate(offset.x, offset.y, offset.z);
          patternTools.push(clone);
        }
      }
      if (!patternTools.length) return;
      const combined = patternTools.length === 1 ? patternTools[0] : normalise(BufferGeometryUtils.mergeGeometries(patternTools, false)!);
      tools[f.id] = combined;

      const tb = boxOf(combined);
      const touched = bodies.filter((b) => boxOf(b.geometry).intersectsBox(tb));
      if (!touched.length) { errors[f.id] = 'no-intersection'; return; }
      for (const b of touched) {
        const op = isCut ? SUBTRACTION : ADDITION;
        const res = evaluator.evaluate(new Brush(b.geometry), new Brush(combined), op) as Brush;
        if (triCount(res.geometry) === 0) bodies.splice(bodies.indexOf(b), 1);
        else b.geometry = normalise(res.geometry);
      }
      return;
    }

    if (f.type === 'circularPattern') {
      const targetTool = tools[f.targetFeatureId];
      if (!targetTool) { errors[f.id] = 'target-missing'; return; }
      const targetFeature = doc.features.find((x) => x.id === f.targetFeatureId);
      const isCut = targetFeature && (targetFeature.type === 'hole' || targetFeature.type === 'thread' || ('operation' in targetFeature && targetFeature.operation === 'cut'));

      const count = Math.max(2, f.count);
      const totalAngle = f.totalAngle || 360;
      const stepAngle = (totalAngle / count) * (Math.PI / 180);
      const axisVec = f.axis === 'X' ? new THREE.Vector3(1, 0, 0) : f.axis === 'Y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1);

      const patternTools: THREE.BufferGeometry[] = [];
      for (let i = 1; i < count; i++) {
        const angle = i * stepAngle;
        const rotMat = new THREE.Matrix4().makeRotationAxis(axisVec, angle);
        const clone = targetTool.clone();
        clone.applyMatrix4(rotMat);
        patternTools.push(clone);
      }
      if (!patternTools.length) return;
      const combined = patternTools.length === 1 ? patternTools[0] : normalise(BufferGeometryUtils.mergeGeometries(patternTools, false)!);
      tools[f.id] = combined;

      const tb = boxOf(combined);
      const touched = bodies.filter((b) => boxOf(b.geometry).intersectsBox(tb));
      if (!touched.length) { errors[f.id] = 'no-intersection'; return; }
      for (const b of touched) {
        const op = isCut ? SUBTRACTION : ADDITION;
        const res = evaluator.evaluate(new Brush(b.geometry), new Brush(combined), op) as Brush;
        if (triCount(res.geometry) === 0) bodies.splice(bodies.indexOf(b), 1);
        else b.geometry = normalise(res.geometry);
      }
      return;
    }

    if (f.type === 'mirror') {
      const targetTool = tools[f.targetFeatureId];
      if (!targetTool) { errors[f.id] = 'target-missing'; return; }
      const targetFeature = doc.features.find((x) => x.id === f.targetFeatureId);
      const isCut = targetFeature && (targetFeature.type === 'hole' || targetFeature.type === 'thread' || ('operation' in targetFeature && targetFeature.operation === 'cut'));

      const scale = f.plane === 'YZ' ? new THREE.Vector3(-1, 1, 1) : f.plane === 'XZ' ? new THREE.Vector3(1, -1, 1) : new THREE.Vector3(1, 1, -1);
      const clone = targetTool.clone();
      clone.scale(scale.x, scale.y, scale.z);
      const mirrorTool = normalise(clone);
      tools[f.id] = mirrorTool;

      const tb = boxOf(mirrorTool);
      const touched = bodies.filter((b) => boxOf(b.geometry).intersectsBox(tb));
      if (!touched.length) { errors[f.id] = 'no-intersection'; return; }
      for (const b of touched) {
        const op = isCut ? SUBTRACTION : ADDITION;
        const res = evaluator.evaluate(new Brush(b.geometry), new Brush(mirrorTool), op) as Brush;
        if (triCount(res.geometry) === 0) bodies.splice(bodies.indexOf(b), 1);
        else b.geometry = normalise(res.geometry);
      }
      return;
    }

    const sf = sketches.get(f.sketchId);
    if (!sf) { errors[f.id] = 'sketch-missing'; return; }
    const regions = selectRegions(sf.sketch, f.regionKeys);
    if (!regions.length) { errors[f.id] = 'no-profile'; return; }

    let tool: THREE.BufferGeometry | null = null;
    // pad cut tools so their caps never coincide with body faces (see extrudeRegions)
    const pad = bodies.length > 0 && f.operation === 'cut' ? 1e-3 : 0;
    if (f.type === 'extrude') tool = extrudeRegions(sf.plane, regions, f.distance, f.direction, pad);
    else {
      const r = revolveRegions(sf.plane, sf.sketch, regions, f.axis, f.angle);
      if (r.error) errors[f.id] = r.error;
      tool = r.geometry;
    }
    if (!tool) { errors[f.id] = errors[f.id] || 'empty'; return; }
    applyTool(f.id, tool, f.operation);
  });
  const surfaceAreas = Object.fromEntries(surfaces.map((s) => [s.featureId, s.area]));
  return { bodies, errors, tools, info, surfaces: surfaces.filter((s) => !consumed.has(s.featureId)), surfaceAreas };
}

// ───────────────────────────── doc helpers ─────────────────────────────

let fseq = 0;
export const featureId = (p: string) => `${p}-${Date.now().toString(36)}-${(++fseq).toString(36)}`;

export function nextName(doc: PartDoc, base: string) {
  let n = 1;
  while (doc.features.some((f) => f.name === `${base}${n}`)) n++;
  return `${base}${n}`;
}

export function newSketchFeature(doc: PartDoc, plane: PlaneFrame, planeLabel: string, baseName = 'Sketch'): SketchFeature {
  const id = featureId('sk');
  return { id, type: 'sketch', name: nextName(doc, baseName), plane, planeLabel, sketch: emptySketch(id, id), visible: true };
}

/** Features that depend on `id` (extrudes/revolves using a sketch). */
export function dependents(doc: PartDoc, id: string): Feature[] {
  return doc.features.filter((f) => ('sketchId' in f && f.sketchId === id) || ('targetFeatureId' in f && f.targetFeatureId === id) || (f.type === 'loft' && f.sketchIds.includes(id))
    || (f.type === 'sweep' && (f.profileSketchId === id || f.pathSketchId === id))
    || (f.type === 'surface' && (f.sketchIds.includes(id) || f.pathSketchId === id))
    || (f.type === 'thicken' && f.surfaceId === id));
}

/** Binary STL (mm) for one or more bodies. */
export function toBinarySTL(geoms: THREE.BufferGeometry[]): ArrayBuffer {
  const tris: number[][] = [];
  for (const g0 of geoms) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i += 3) tris.push([p.getX(i), p.getY(i), p.getZ(i), p.getX(i + 1), p.getY(i + 1), p.getZ(i + 1), p.getX(i + 2), p.getY(i + 2), p.getZ(i + 2)]);
  }
  const buf = new ArrayBuffer(84 + tris.length * 50);
  const dv = new DataView(buf);
  dv.setUint32(80, tris.length, true);
  let o = 84;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3(), nrm = new THREE.Vector3();
  for (const t of tris) {
    a.set(t[0], t[1], t[2]); b.set(t[3], t[4], t[5]); c.set(t[6], t[7], t[8]);
    nrm.subVectors(c, b).cross(new THREE.Vector3().subVectors(a, b)).normalize();
    for (const v of [nrm.x, nrm.y, nrm.z, ...t]) { dv.setFloat32(o, v, true); o += 4; }
    dv.setUint16(o, 0, true); o += 2;
  }
  return buf;
}

/**
 * Feature (crease) edges of a triangle soup, robust to CSG T-junctions.
 * Triangle edges are grouped by the infinite line they lie on; along each line the
 * covering intervals are swept and a piece is kept only where faces with normals
 * differing by more than `thresholdDeg` meet. Coplanar seams (same normal on both
 * sides) and T-junction fragments therefore disappear; real outlines stay.
 * Returns a flat [x1,y1,z1,x2,y2,z2,...] array (mm).
 */
export function featureEdges(g: THREE.BufferGeometry, thresholdDeg = 25): Float32Array {
  const pos = g.getAttribute('position');
  const idx = g.getIndex();
  const n = idx ? idx.count : pos.count;
  const cosT = Math.cos((thresholdDeg * Math.PI) / 180);
  const Q = 1e4; // breakpoint rounding (0.1 µm)
  type Grp = { d: THREE.Vector3; p0: THREE.Vector3; iv: { t0: number; t1: number; nIdx: number }[] };
  const buckets = new Map<string, Grp[]>();
  const all: Grp[] = [];
  const DQ = 200; // direction bucket ≈ 0.005
  const PQ = 20; // offset bucket 0.05 mm
  const findGroup = (d: THREE.Vector3, p0: THREE.Vector3): Grp => {
    const fx = Math.floor(d.x * DQ), fy = Math.floor(d.y * DQ), fz = Math.floor(d.z * DQ);
    const gx = Math.floor(p0.x * PQ), gy = Math.floor(p0.y * PQ), gz = Math.floor(p0.z * PQ);
    for (let i = 0; i < 2; i++) for (let j = 0; j < 2; j++) for (let k = 0; k < 2; k++)
      for (let u = -1; u <= 1; u++) for (let v = -1; v <= 1; v++) for (let w = -1; w <= 1; w++) {
        const list = buckets.get(`${fx + i},${fy + j},${fz + k}|${gx + u},${gy + v},${gz + w}`);
        if (!list) continue;
        for (const g0 of list) if (g0.d.dot(d) > 1 - 1e-7 && g0.p0.distanceTo(p0) < 2e-3) return g0;
      }
    const grp: Grp = { d, p0, iv: [] };
    const key = `${Math.floor(d.x * DQ)},${Math.floor(d.y * DQ)},${Math.floor(d.z * DQ)}|${gx},${gy},${gz}`;
    if (!buckets.has(key)) buckets.set(key, []);
    buckets.get(key)!.push(grp);
    all.push(grp);
    return grp;
  };
  const normals: THREE.Vector3[] = [];
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const get = (i: number, v: THREE.Vector3) => v.fromBufferAttribute(pos, idx ? idx.getX(i) : i);
  for (let i = 0; i < n; i += 3) {
    get(i, a); get(i + 1, b); get(i + 2, c);
    const nrm = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const len = nrm.length();
    if (len < 1e-12) continue;
    nrm.divideScalar(len);
    const nIdx = normals.push(nrm) - 1;
    const tri = [a.clone(), b.clone(), c.clone()];
    for (let k = 0; k < 3; k++) {
      const p = tri[k], q = tri[(k + 1) % 3];
      const d = new THREE.Vector3().subVectors(q, p);
      const L = d.length();
      if (L < 1e-9) continue;
      d.divideScalar(L);
      // canonical direction
      if (d.x < -1e-9 || (Math.abs(d.x) <= 1e-9 && (d.y < -1e-9 || (Math.abs(d.y) <= 1e-9 && d.z < 0)))) d.negate();
      const p0 = p.clone().addScaledVector(d, -p.dot(d));
      const grp = findGroup(d, p0);
      const t0 = p.dot(grp.d), t1 = q.dot(grp.d);
      grp.iv.push({ t0: Math.min(t0, t1), t1: Math.max(t0, t1), nIdx });
    }
  }
  const out: number[] = [];
  for (const grp of all) {
    if (grp.iv.length < 2) continue;
    const ts = [...new Set(grp.iv.flatMap((v) => [Math.round(v.t0 * Q) / Q, Math.round(v.t1 * Q) / Q]))].sort((x, y) => x - y);
    let runStart: number | null = null;
    const emit = (s: number, e: number) => {
      if (e - s < 1e-6) return;
      const A = grp.p0.clone().addScaledVector(grp.d, s), B = grp.p0.clone().addScaledVector(grp.d, e);
      out.push(A.x, A.y, A.z, B.x, B.y, B.z);
    };
    for (let i = 0; i < ts.length - 1; i++) {
      const m = (ts[i] + ts[i + 1]) / 2;
      const cover = grp.iv.filter((v) => v.t0 <= m + 1e-9 && v.t1 >= m - 1e-9).map((v) => normals[v.nIdx]);
      let crease = false;
      for (let x = 0; x < cover.length && !crease; x++) for (let y = x + 1; y < cover.length; y++) if (cover[x].dot(cover[y]) < cosT) { crease = true; break; }
      if (crease) { if (runStart === null) runStart = ts[i]; }
      else if (runStart !== null) { emit(runStart, ts[i]); runStart = null; }
    }
    if (runStart !== null) emit(runStart, ts[ts.length - 1]);
  }
  return new Float32Array(out);
}
