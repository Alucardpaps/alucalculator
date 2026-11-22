/**
 * Pure math for the immersive VR layer of the 3D studio (no React, no DOM).
 *
 * Frames:
 *  - Studio scene units: 1 unit = 10 mm (DesignViewport places parts at position_mm / 10, rotation in
 *    degrees, Euler order XYZ). The ground plane is y = 0.
 *  - XR world: metres (WebXR reference space, floor at y = 0).
 *  The studio scene is rendered inside one "model" group whose uniform scale / offset is given by
 *  modelTransform(): 1:1 walk-around (1 scene unit = 0.01 m) or a tabletop model.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — plain rigid-body transform algebra and rounding, verified
 * by src/tests/xrMath.test.ts. No engineering formula is involved.
 */

import * as THREE from 'three';

export const SCENE_UNIT_MM = 10;
export const MM_PER_M = 1000;
/** World metres per studio scene unit at 1:1 (10 mm = 0.01 m). */
export const WALK_SCALE = SCENE_UNIT_MM / MM_PER_M;

export type XrScaleMode = 'walk' | 'table';
export type Vec3 = [number, number, number];

export interface SceneBounds {
  min: Vec3;
  max: Vec3;
}

export interface ModelTransform {
  /** World metres per scene unit. */
  scale: number;
  /** World position of the scene origin (metres). */
  position: Vec3;
  /** Tabletop turn about the vertical axis through `pivot` (rad), from the two-hand gesture. */
  yaw?: number;
  /** World XZ point the tabletop model turns about (its framed centre). */
  pivot?: [number, number];
}

function turnAbout(p: Vec3, t: ModelTransform, sign: 1 | -1): Vec3 {
  if (!t.yaw || !t.pivot) return p;
  const c = Math.cos(sign * t.yaw);
  const s = Math.sin(sign * t.yaw);
  const dx = p[0] - t.pivot[0];
  const dz = p[2] - t.pivot[1];
  // rotation about +Y: x' = x cos + z sin, z' = −x sin + z cos
  return [t.pivot[0] + dx * c + dz * s, p[1], t.pivot[1] - dx * s + dz * c];
}

export interface TabletopOptions {
  /** Height of the virtual table top above the floor (m). */
  heightM?: number;
  /** Largest model extent on the table (m). Bigger models are shrunk to fit; smaller ones stay 1:1. */
  sizeM?: number;
  /** Distance of the model centre in front of the start position (m, along −Z). */
  distanceM?: number;
  /** World X of the model centre (m). */
  centerXM?: number;
  /** Extra view zoom (two-hand pinch). Scales the view only, never part dimensions. */
  zoom?: number;
  /** Optional: the XZ footprint (circumscribed radius of the model box) stays inside this radius (m), so it fits a turntable at any turn. */
  fitRadiusM?: number;
  /** Optional: the model is at most this tall on the table (m). */
  maxHeightM?: number;
  /** Small models are enlarged up to this factor to fill the limits (1 = never enlarged). */
  maxEnlarge?: number;
}

export const TABLE_DEFAULTS = { heightM: 0.8, sizeM: 0.6, distanceM: 0.7, centerXM: 0, zoom: 1, maxEnlarge: 1 };

/**
 * World metres per scene unit for a model with these bounds, before zoom: the largest scale that
 * keeps it within every limit (sizeM, fitRadiusM, maxHeightM), never above maxEnlarge × true size.
 * With the defaults: bigger models are shrunk to sizeM, smaller ones stay 1:1.
 */
export function tabletopFitScale(bounds: SceneBounds, opts: TabletopOptions = {}): number {
  const o = { ...TABLE_DEFAULTS, ...opts };
  const dx = bounds.max[0] - bounds.min[0];
  const dy = bounds.max[1] - bounds.min[1];
  const dz = bounds.max[2] - bounds.min[2];
  const ext = Math.max(dx, dy, dz);
  let s = WALK_SCALE * Math.max(1, o.maxEnlarge);
  if (ext > 0) s = Math.min(s, o.sizeM / ext);
  const r = 0.5 * Math.hypot(dx, dz);
  if (o.fitRadiusM && o.fitRadiusM > 0 && r > 0) s = Math.min(s, o.fitRadiusM / r);
  if (o.maxHeightM && o.maxHeightM > 0 && dy > 0) s = Math.min(s, o.maxHeightM / dy);
  return s;
}

/**
 * Uniform scale and offset of the studio scene in XR.
 * walk: 1:1, scene origin on the floor at the world origin.
 * table: model centred over (centerXM, −distanceM), its lowest point on the table top, fitted by
 * tabletopFitScale, then multiplied by the view zoom.
 */
export function modelTransform(mode: XrScaleMode, bounds: SceneBounds | null, opts: TabletopOptions = {}): ModelTransform {
  if (mode === 'walk' || !bounds) {
    return { scale: WALK_SCALE, position: [0, mode === 'walk' ? 0 : TABLE_DEFAULTS.heightM, mode === 'walk' ? 0 : -TABLE_DEFAULTS.distanceM] };
  }
  const o = { ...TABLE_DEFAULTS, ...opts };
  const scale = tabletopFitScale(bounds, o) * (o.zoom > 0 ? o.zoom : 1);
  const cx = (bounds.min[0] + bounds.max[0]) / 2;
  const cz = (bounds.min[2] + bounds.max[2]) / 2;
  return {
    scale,
    position: [o.centerXM - cx * scale, o.heightM - bounds.min[1] * scale, -cz * scale - o.distanceM],
  };
}

/** Display ratio such as "1:1", "1:25" or, for an enlarged model, "4:1" (rounded to a readable figure). */
export function scaleRatioLabel(scale: number): string {
  if (!(scale > 0)) return '—';
  const d = WALK_SCALE / scale;
  if (d <= 1.05 && d >= 0.95) return '1:1';
  const nice = (v: number) => (v < 10 ? Math.round(v * 10) / 10 : Math.round(v));
  return d > 1 ? `1:${nice(d)}` : `${nice(1 / d)}:1`;
}

export function sceneToWorld(p: Vec3, t: ModelTransform): Vec3 {
  return turnAbout([p[0] * t.scale + t.position[0], p[1] * t.scale + t.position[1], p[2] * t.scale + t.position[2]], t, 1);
}

export function worldToScene(p: Vec3, t: ModelTransform): Vec3 {
  const q = turnAbout(p, t, -1);
  return [(q[0] - t.position[0]) / t.scale, (q[1] - t.position[1]) / t.scale, (q[2] - t.position[2]) / t.scale];
}

/** Rounds to the nearest multiple of step (step ≤ 0 = no snapping). Never returns −0. */
export function snapStep(v: number, step: number): number {
  if (!(step > 0) || !Number.isFinite(v)) return v;
  const r = Math.round(v / step) * step;
  // kill float noise (e.g. 0.1 * 3) and negative zero
  const clean = Number(r.toFixed(6));
  return clean === 0 ? 0 : clean;
}

/** Wraps an angle to (−180, 180]. */
export function normalizeDeg(a: number): number {
  let r = ((a + 180) % 360 + 360) % 360 - 180;
  if (r === -180) r = 180;
  return r === 0 ? 0 : r;
}

export interface PartPose {
  position: { x: number; y: number; z: number }; // mm
  rotation: { x: number; y: number; z: number }; // degrees, Euler XYZ
}

export interface SnapSettings {
  /** 0 = free (still rounded to 0.1 mm), else 1 / 5 / 10 mm. */
  moveMm: number;
  /** 0 = free (rounded to 0.1°), else 15°. */
  angleDeg: number;
}

export function snapPose(p: PartPose, s: SnapSettings): PartPose {
  const m = s.moveMm > 0 ? s.moveMm : 0.1;
  const a = s.angleDeg > 0 ? s.angleDeg : 0.1;
  return {
    position: { x: snapStep(p.position.x, m), y: snapStep(p.position.y, m), z: snapStep(p.position.z, m) },
    rotation: {
      x: normalizeDeg(snapStep(p.rotation.x, a)),
      y: normalizeDeg(snapStep(p.rotation.y, a)),
      z: normalizeDeg(snapStep(p.rotation.z, a)),
    },
  };
}

/**
 * Snaps the MOVE relative to where the grab started: the travel is a multiple of the step, so a part
 * sitting at 3 mm moves to 8 / 13 mm with a 5 mm step instead of jumping onto the grid on pickup,
 * and hand jitter below half a step leaves the part where it was.
 */
export function snapPoseRelative(start: PartPose, now: PartPose, s: SnapSettings): PartPose {
  const m = s.moveMm > 0 ? s.moveMm : 0.1;
  const a = s.angleDeg > 0 ? s.angleDeg : 0.1;
  const pos = (k: 'x' | 'y' | 'z') => Number((start.position[k] + snapStep(now.position[k] - start.position[k], m)).toFixed(4));
  const rot = (k: 'x' | 'y' | 'z') => normalizeDeg(Number((start.rotation[k] + snapStep(normalizeDeg(now.rotation[k] - start.rotation[k]), a)).toFixed(4)));
  return {
    position: { x: pos('x'), y: pos('y'), z: pos('z') },
    rotation: { x: rot('x'), y: rot('y'), z: rot('z') },
  };
}

export function posesEqual(a: PartPose, b: PartPose, eps = 1e-6): boolean {
  return (['x', 'y', 'z'] as const).every(
    (k) => Math.abs(a.position[k] - b.position[k]) < eps && Math.abs(normalizeDeg(a.rotation[k] - b.rotation[k])) < eps,
  );
}

const DEG = Math.PI / 180;

/** Part pose (mm / degrees) → matrix in scene units, the way DesignViewport places a part. */
export function partPoseToMatrix(p: PartPose, target = new THREE.Matrix4()): THREE.Matrix4 {
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(p.rotation.x * DEG, p.rotation.y * DEG, p.rotation.z * DEG, 'XYZ'));
  return target.compose(
    new THREE.Vector3(p.position.x / SCENE_UNIT_MM, p.position.y / SCENE_UNIT_MM, p.position.z / SCENE_UNIT_MM),
    q,
    new THREE.Vector3(1, 1, 1),
  );
}

/** Matrix in scene units → part pose (mm / degrees). Scale in the matrix is ignored. */
export function matrixToPartPose(m: THREE.Matrix4): PartPose {
  const pos = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const sc = new THREE.Vector3();
  m.decompose(pos, q, sc);
  const e = new THREE.Euler().setFromQuaternion(q, 'XYZ');
  return {
    position: { x: pos.x * SCENE_UNIT_MM, y: pos.y * SCENE_UNIT_MM, z: pos.z * SCENE_UNIT_MM },
    rotation: { x: e.x / DEG, y: e.y / DEG, z: e.z / DEG },
  };
}

/**
 * Rigid grab: the part keeps its pose relative to the controller.
 * All matrices are in the same frame (model-local scene units). Uniform scale in the pointer
 * matrices cancels out because only pointerNow · pointerStart⁻¹ is applied.
 */
export function grabMatrix(partStart: THREE.Matrix4, pointerStart: THREE.Matrix4, pointerNow: THREE.Matrix4, target = new THREE.Matrix4()): THREE.Matrix4 {
  const inv = pointerStart.clone().invert();
  return target.multiplyMatrices(pointerNow, inv).multiply(partStart);
}

/** Pointer pose (position + quaternion, world) → matrix in model-local frame given the model group's world matrix. */
export function worldPoseToLocal(position: THREE.Vector3, quaternion: THREE.Quaternion, modelWorld: THREE.Matrix4, target = new THREE.Matrix4()): THREE.Matrix4 {
  const w = new THREE.Matrix4().compose(position, quaternion, new THREE.Vector3(1, 1, 1));
  return target.copy(modelWorld).invert().multiply(w);
}

export interface MeasureReadout {
  distanceMm: number;
  dxMm: number;
  dyMm: number;
  dzMm: number;
}

/** Two-point distance between scene-unit points, in mm (independent of the VR scale mode). */
export function measureMm(a: Vec3, b: Vec3): MeasureReadout {
  const dx = (b[0] - a[0]) * SCENE_UNIT_MM;
  const dy = (b[1] - a[1]) * SCENE_UNIT_MM;
  const dz = (b[2] - a[2]) * SCENE_UNIT_MM;
  return { distanceMm: Math.hypot(dx, dy, dz), dxMm: dx, dyMm: dy, dzMm: dz };
}

/** "123.4 mm" with a thin grouping for large values; always mm (the studio unit). */
export function formatMm(v: number, digits = 1): string {
  if (!Number.isFinite(v)) return '— mm';
  const s = Math.abs(v) >= 10000 ? Math.round(v).toString() : v.toFixed(digits);
  return `${s} mm`;
}

/** Union of axis-aligned boxes (scene units); null for an empty list. */
export function unionBounds(boxes: SceneBounds[]): SceneBounds | null {
  if (boxes.length === 0) return null;
  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (const b of boxes) {
    for (let i = 0; i < 3; i++) {
      if (b.min[i] < min[i]) min[i] = b.min[i];
      if (b.max[i] > max[i]) max[i] = b.max[i];
    }
  }
  return { min, max };
}

/**
 * Angle ABC at vertex B in degrees (0…180), from three picked points (any common unit). Null when
 * an arm has zero length. Plain vector geometry: θ = atan2(|BA × BC|, BA · BC) (numerically stable).
 */
export function angleDeg(a: Vec3, b: Vec3, c: Vec3): number | null {
  const u = [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
  const v = [c[0] - b[0], c[1] - b[1], c[2] - b[2]];
  const lu = Math.hypot(u[0], u[1], u[2]);
  const lv = Math.hypot(v[0], v[1], v[2]);
  if (lu < 1e-9 || lv < 1e-9) return null;
  const cx = u[1] * v[2] - u[2] * v[1];
  const cy = u[2] * v[0] - u[0] * v[2];
  const cz = u[0] * v[1] - u[1] * v[0];
  const dot = u[0] * v[0] + u[1] * v[1] + u[2] * v[2];
  return (Math.atan2(Math.hypot(cx, cy, cz), dot) * 180) / Math.PI;
}

/**
 * Radial exploded view (view only, never written to parts): each part moves away from the
 * centroid of all part positions by `factor` × its distance (factor 1 = twice as far). Parts at the
 * centroid get a vertical spread by index so stacked parts still separate. Units in = units out.
 */
export function explodeOffsets(centres: { id: string; p: Vec3 }[], factor: number): Record<string, Vec3> {
  const out: Record<string, Vec3> = {};
  if (!centres.length || !(factor > 0)) return out;
  const c: Vec3 = [0, 0, 0];
  for (const { p } of centres) {
    c[0] += p[0] / centres.length;
    c[1] += p[1] / centres.length;
    c[2] += p[2] / centres.length;
  }
  let span = 0;
  for (const { p } of centres) span = Math.max(span, Math.hypot(p[0] - c[0], p[1] - c[1], p[2] - c[2]));
  const fallbackStep = Math.max(span, 1) * 0.5;
  centres.forEach(({ id, p }, i) => {
    const d: Vec3 = [p[0] - c[0], p[1] - c[1], p[2] - c[2]];
    const len = Math.hypot(d[0], d[1], d[2]);
    out[id] =
      len > 1e-6 * Math.max(span, 1)
        ? [d[0] * factor, d[1] * factor, d[2] * factor]
        : [0, (i - (centres.length - 1) / 2) * fallbackStep * factor, 0];
  });
  return out;
}

export interface FramingItem {
  /** Local geometry bounding box, scene units (cm). */
  min: Vec3;
  max: Vec3;
  pose: PartPose;
  scale?: Vec3;
}

/**
 * Assembly bounds in scene units from the parts' own data (local geometry box + stored pose +
 * scale), independent of render state: the 8 box corners of every part are transformed with the
 * same pose matrix the parts are drawn with (partPoseToMatrix) and unioned. Null for no parts.
 */
/** Half size (scene units = 10 mm) of the stand-in box for a part whose mesh can't be measured yet. */
export const FALLBACK_HALF_EXTENT = 2.5;

/**
 * Framing items for the tabletop view. A mesh whose geometry has no `boundingBox` yet gets one
 * computed here (three.js only computes the bounding *sphere* for rendering, so a box may never
 * appear on its own). Parts without a mesh are counted as `missing`; with `fallback` they are
 * included as a small box at their pose, so the model is framed (and shown) instead of staying
 * hidden while a mesh is still building.
 */
export function collectFramingItems(
  parts: { id: string; position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number }; scale: { x: number; y: number; z: number } }[],
  geometryOf: (id: string) => THREE.BufferGeometry | null | undefined,
  fallback = false,
): { items: FramingItem[]; missing: number } {
  const items: FramingItem[] = [];
  let missing = 0;
  for (const p of parts) {
    const g = geometryOf(p.id);
    if (g && !g.boundingBox && g.getAttribute('position')) g.computeBoundingBox();
    const bb = g?.boundingBox;
    const scale: Vec3 = [p.scale.x, p.scale.y, p.scale.z];
    if (bb && !bb.isEmpty()) {
      items.push({ min: [bb.min.x, bb.min.y, bb.min.z], max: [bb.max.x, bb.max.y, bb.max.z], pose: p, scale });
      continue;
    }
    missing++;
    if (fallback) {
      const h = FALLBACK_HALF_EXTENT;
      items.push({ min: [-h, -h, -h], max: [h, h, h], pose: p, scale });
    }
  }
  return { items, missing };
}

export function partsBounds(items: FramingItem[]): SceneBounds | null {
  if (!items.length) return null;
  const box = new THREE.Box3();
  const v = new THREE.Vector3();
  const m = new THREE.Matrix4();
  const s = new THREE.Matrix4();
  for (const it of items) {
    partPoseToMatrix(it.pose, m);
    const sc = it.scale ?? [1, 1, 1];
    m.multiply(s.makeScale(sc[0], sc[1], sc[2]));
    for (let i = 0; i < 8; i++) {
      v.set(i & 1 ? it.max[0] : it.min[0], i & 2 ? it.max[1] : it.min[1], i & 4 ? it.max[2] : it.min[2]).applyMatrix4(m);
      box.expandByPoint(v);
    }
  }
  if (box.isEmpty()) return null;
  return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
}
