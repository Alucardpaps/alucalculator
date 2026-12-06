/**
 * Component patterns (linear, circular), mirror component, copy with mates and replace
 * component for the 3D assembly. Pure functions over `DesignPart[]` / `MateConstraint[]`.
 *
 * Instances follow their seed: `syncPatternInstances` re-derives every instance from the seed's
 * current definition and pose, so editing or moving the seed updates the pattern.
 *
 * Mirror: reflection across a plane = 180° rotation about the plane normal composed with the
 * point inversion −I; the inversion is carried by a negative scale on all three axes (the
 * viewport and the mesh builders honour negative scale), so mirrored parts are true reflections.
 */
import * as THREE from 'three';
import type { DesignPart } from '../../designStore';
import type { MateConstraint, MateFeature, Point3D } from '../mateTypes';
import { partQuat, setPartQuat, toV, toP } from '../mateGeometry';
import { geometryBvh } from './partMesh';
import { createCustomGeometry } from '../../geometryFactory';

export type PatternKind = 'linear' | 'circular' | 'mirror';

export interface PatternDef {
  id: string;
  kind: PatternKind;
  seedId: string;
  instanceIds: string[];
  /** linear */
  dir?: Point3D;
  spacing?: number;
  /** circular */
  axisPoint?: Point3D;
  axisDir?: Point3D;
  totalAngle?: number;
  /** keep each instance's orientation (true) or rotate it with the pattern (false) */
  keepOrientation?: boolean;
  /** total instances including the seed (linear / circular) */
  count?: number;
  /** mirror plane */
  planePoint?: Point3D;
  planeNormal?: Point3D;
}

/** Fields that follow the seed; everything else (id, name, pose, grounding) is per instance. */
const PER_INSTANCE: (keyof DesignPart)[] = ['id', 'name', 'position', 'rotation', 'scale', 'grounded', 'locked'];

function instanceFrom(seed: DesignPart, id: string, name: string, pose: { position: Point3D; rotation: Point3D; scale?: Point3D }): DesignPart {
  const copy: DesignPart = { ...seed, params: { ...(seed.params || {}) } };
  for (const k of PER_INSTANCE) delete (copy as unknown as Record<string, unknown>)[k as string];
  return {
    ...copy,
    id, name,
    grounded: false, locked: false,
    position: pose.position,
    rotation: pose.rotation,
    scale: pose.scale ?? { ...(seed.scale || { x: 1, y: 1, z: 1 }) },
  } as DesignPart;
}

type Pose = { position: Point3D; rotation: Point3D; scale?: Point3D };

function withQuat(base: DesignPart, pos: THREE.Vector3, q: THREE.Quaternion, scale?: Point3D): Pose {
  const tmp = { ...base, rotation: { x: 0, y: 0, z: 0 } } as DesignPart;
  setPartQuat(tmp, q);
  return { position: toP(pos), rotation: tmp.rotation, scale };
}

/** Poses of the instances (excluding the seed) of a pattern. */
export function patternPoses(seed: DesignPart, def: PatternDef): Pose[] {
  const sp = toV(seed.position);
  const sq = partQuat(seed);
  const out: Pose[] = [];
  if (def.kind === 'linear') {
    const d = toV(def.dir || { x: 1, y: 0, z: 0 }).normalize();
    const n = Math.max(1, Math.floor(def.count ?? 2));
    for (let i = 1; i < n; i++) out.push(withQuat(seed, sp.clone().addScaledVector(d, (def.spacing ?? 50) * i), sq));
  } else if (def.kind === 'circular') {
    const axis = toV(def.axisDir || { x: 0, y: 1, z: 0 }).normalize();
    const c = toV(def.axisPoint || { x: 0, y: 0, z: 0 });
    const n = Math.max(1, Math.floor(def.count ?? 2));
    const total = def.totalAngle ?? 360;
    // a full circle spreads over n steps, a partial arc over n − 1 steps
    const step = (total >= 360 - 1e-9 ? total / n : total / Math.max(1, n - 1)) * (Math.PI / 180);
    for (let i = 1; i < n; i++) {
      const r = new THREE.Quaternion().setFromAxisAngle(axis, step * i);
      const pos = sp.clone().sub(c).applyQuaternion(r).add(c);
      out.push(withQuat(seed, pos, def.keepOrientation ? sq : r.clone().multiply(sq)));
    }
  } else {
    const n = toV(def.planeNormal || { x: 1, y: 0, z: 0 }).normalize();
    const p0 = toV(def.planePoint || { x: 0, y: 0, z: 0 });
    const dist = sp.clone().sub(p0).dot(n);
    const pos = sp.clone().addScaledVector(n, -2 * dist);
    const rot180 = new THREE.Quaternion().setFromAxisAngle(n, Math.PI);
    const s = seed.scale || { x: 1, y: 1, z: 1 };
    out.push(withQuat(seed, pos, rot180.multiply(sq), { x: -s.x, y: -s.y, z: -s.z }));
  }
  return out;
}

let seq = 0;
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Builds a pattern: returns the definition and the new instance parts (not yet in the list). */
export function createPattern(seed: DesignPart, spec: Omit<PatternDef, 'id' | 'seedId' | 'instanceIds'>): { def: PatternDef; instances: DesignPart[] } {
  const def: PatternDef = { ...spec, id: newId('pat'), seedId: seed.id, instanceIds: [] };
  const poses = patternPoses(seed, def);
  const label = def.kind === 'mirror' ? 'Mirror' : def.kind === 'linear' ? 'LPattern' : 'CPattern';
  const instances = poses.map((pose, i) => instanceFrom(seed, newId('pi'), `${seed.name}<${label}${i + 1}>`, pose));
  def.instanceIds = instances.map((p) => p.id);
  return { def, instances };
}

/** Re-derives every pattern instance from its seed. Returns the same array when nothing changed. */
export function syncPatternInstances(parts: DesignPart[], defs: PatternDef[]): DesignPart[] {
  if (!defs.length) return parts;
  const byId = new Map(parts.map((p) => [p.id, p]));
  const next = new Map<string, DesignPart>();
  for (const def of defs) {
    const seed = byId.get(def.seedId);
    if (!seed) continue;
    const poses = patternPoses(seed, def);
    def.instanceIds.forEach((id, i) => {
      const cur = byId.get(id);
      const pose = poses[i];
      if (!cur || !pose) return;
      const want = instanceFrom(seed, id, cur.name, pose);
      want.visible = cur.visible;
      if (sameDefinition(cur, want)) return;
      next.set(id, want);
    });
  }
  if (!next.size) return parts;
  return parts.map((p) => next.get(p.id) ?? p);
}

const close = (a: number, b: number) => Math.abs(a - b) < 1e-6;
function sameDefinition(a: DesignPart, b: DesignPart): boolean {
  if (!close(a.position.x, b.position.x) || !close(a.position.y, b.position.y) || !close(a.position.z, b.position.z)) return false;
  if (!close(a.rotation.x, b.rotation.x) || !close(a.rotation.y, b.rotation.y) || !close(a.rotation.z, b.rotation.z)) return false;
  if ((a.scale?.x ?? 1) !== (b.scale?.x ?? 1) || (a.scale?.y ?? 1) !== (b.scale?.y ?? 1) || (a.scale?.z ?? 1) !== (b.scale?.z ?? 1)) return false;
  const skip = new Set<string>(['id', 'name', 'position', 'rotation', 'scale', 'visible']);
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]);
  for (const k of keys) {
    if (skip.has(k)) continue;
    const va = (a as unknown as Record<string, unknown>)[k], vb = (b as unknown as Record<string, unknown>)[k];
    if (va === vb) continue;
    if (typeof va === 'object' && typeof vb === 'object' && JSON.stringify(va) === JSON.stringify(vb)) continue;
    return false;
  }
  return true;
}

/** Drops pattern definitions whose seed was deleted and forgets deleted instances. */
export function prunePatterns(parts: DesignPart[], defs: PatternDef[]): PatternDef[] {
  const ids = new Set(parts.map((p) => p.id));
  return defs
    .filter((d) => ids.has(d.seedId))
    .map((d) => ({ ...d, instanceIds: d.instanceIds.filter((i) => ids.has(i)) }))
    .filter((d) => d.instanceIds.length > 0);
}

// ───────────────────────────── copy with mates ─────────────────────────────

export interface CopyWithMatesResult { parts: DesignPart[]; mates: MateConstraint[]; idMap: Record<string, string>; skippedMates: number }

/**
 * Copies parts (shifted by `offset` mm) and the mates that reference them: a mate between two
 * copied parts connects the copies; a mate to a part outside the selection is repeated on the
 * copy. Mates whose features are stored in world coordinates cannot follow a moved copy and
 * are skipped (counted in `skippedMates`).
 */
export function copyWithMates(parts: DesignPart[], mates: MateConstraint[], partIds: string[], offset: Point3D = { x: 50, y: 0, z: 0 }): CopyWithMatesResult {
  const sel = new Set(partIds);
  const idMap: Record<string, string> = {};
  const copies: DesignPart[] = [];
  for (const p of parts) {
    if (!sel.has(p.id)) continue;
    const id = newId('cp');
    idMap[p.id] = id;
    copies.push(instanceFrom(p, id, `${p.name}<copy>`, {
      position: { x: p.position.x + offset.x, y: p.position.y + offset.y, z: p.position.z + offset.z },
      rotation: { ...p.rotation },
    }));
  }
  const newMates: MateConstraint[] = [];
  let skipped = 0;
  const isLocal = (f?: MateFeature) => !f || f.frame === 'local';
  for (const m of mates) {
    const aIn = sel.has(m.partAId), bIn = sel.has(m.partBId);
    if (!aIn && !bIn) continue;
    // features of a part that moves with the copy must be local; the fixed side may be world
    const movingLocal = (aIn ? isLocal(m.featureA) && isLocal(m.featureA2) : true) && (bIn ? isLocal(m.featureB) && isLocal(m.featureB2) : true);
    if (!movingLocal) { skipped++; continue; }
    newMates.push({
      ...m,
      id: newId('cm'),
      partAId: aIn ? idMap[m.partAId] : m.partAId,
      partBId: bIn ? idMap[m.partBId] : m.partBId,
    });
  }
  return { parts: copies, mates: newMates, idMap, skippedMates: skipped };
}

// ───────────────────────────── replace component ─────────────────────────────

/** Local-frame (mm) mesh of a part, no placement. */
function localGeometry(p: DesignPart): THREE.BufferGeometry | null {
  try {
    const g = createCustomGeometry({ ...p, position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 } } as DesignPart);
    if (!g || !g.attributes.position) return null;
    const c = g.clone();
    if (!c.getIndex()) c.setIndex(Array.from({ length: c.attributes.position.count }, (_, i) => i));
    c.scale(10, 10, 10);
    return c;
  } catch { return null; }
}

/** True when a part-local mate feature still lies on the surface of the (local) mesh. */
export function featureExistsOn(g: THREE.BufferGeometry, f: MateFeature, tolMm = 0.6): boolean {
  const bvh = geometryBvh(g);
  const target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  const near = (p: THREE.Vector3) => bvh.closestPointToPoint(p, target);
  const faceNormal = (faceIndex: number) => {
    const idx = g.getIndex()!, pos = g.attributes.position;
    const a = new THREE.Vector3().fromBufferAttribute(pos, idx.getX(faceIndex * 3));
    const b = new THREE.Vector3().fromBufferAttribute(pos, idx.getX(faceIndex * 3 + 1));
    const c = new THREE.Vector3().fromBufferAttribute(pos, idx.getX(faceIndex * 3 + 2));
    return new THREE.Vector3().crossVectors(b.sub(a), c.sub(a)).normalize();
  };
  if (f.kind === 'planar-face') {
    const hit = near(toV(f.origin));
    if (!hit || hit.distance > tolMm) return false;
    return Math.abs(faceNormal(hit.faceIndex).dot(toV(f.normal).normalize())) > 0.98;
  }
  if (f.kind === 'hole-axis') {
    const axis = toV(f.axis).normalize();
    const perp = Math.abs(axis.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
    perp.cross(axis).normalize();
    const hit = near(toV(f.center).addScaledVector(perp, f.radius));
    return !!hit && hit.distance <= tolMm;
  }
  const hit = near(toV(f.center));
  return !!hit && hit.distance <= Math.max(tolMm, f.slotDepth || 0);
}

export interface ReplaceResult { parts: DesignPart[]; mates: MateConstraint[]; kept: string[]; dropped: string[] }

/**
 * Replaces the definition of `targetId` by the definition of `source` (the part keeps its id,
 * name and pose). Mates stay where their features still exist on the new geometry; the rest
 * are removed and listed in `dropped`. Features stored in world coordinates are kept.
 */
export function replaceComponent(parts: DesignPart[], mates: MateConstraint[], targetId: string, source: DesignPart): ReplaceResult {
  const target = parts.find((p) => p.id === targetId);
  if (!target) return { parts, mates, kept: [], dropped: [] };
  const replaced = instanceFrom(source, target.id, target.name, { position: { ...target.position }, rotation: { ...target.rotation }, scale: { ...(target.scale || { x: 1, y: 1, z: 1 }) } });
  replaced.grounded = target.grounded; replaced.locked = target.locked; replaced.visible = target.visible;
  replaced.parentId = target.parentId; replaced.subAssemblyId = target.subAssemblyId;
  const g = localGeometry(replaced);
  const kept: string[] = [], dropped: string[] = [];
  const nextMates = mates.filter((m) => {
    if (m.partAId !== targetId && m.partBId !== targetId) return true;
    const checks: MateFeature[] = [];
    if (m.partAId === targetId) checks.push(m.featureA, ...(m.featureA2 ? [m.featureA2] : []));
    if (m.partBId === targetId) checks.push(m.featureB, ...(m.featureB2 ? [m.featureB2] : []));
    const ok = !g || checks.every((f) => f.frame !== 'local' || featureExistsOn(g, f));
    (ok ? kept : dropped).push(m.id);
    return ok;
  });
  return { parts: parts.map((p) => (p.id === targetId ? replaced : p)), mates: nextMates, kept, dropped };
}
