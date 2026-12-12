/**
 * Sculpt session state for the Sculpt & Surface workbench (no React).
 *
 * A part that is sculpted is "baked" (like Blender's Convert → Mesh): its
 * current geometry is welded, densified and stored in `customCADGeometries`
 * (persisted to IndexedDB), and `params.sculptBaked` tells the viewport to
 * render that mesh instead of rebuilding the parametric shape. Strokes then
 * mutate the same BufferGeometry in place, so they are never thrown away.
 */

import * as THREE from 'three';
import { customCADGeometries, useDesignStore, type DesignPart, type SculptBrush } from '@/design-studio/designStore';
import { saveCADGeometry, deleteCADGeometry } from '@/design-studio/cadGeometryStorage';
import {
  weldMesh,
  densifyForSculpt,
  subdivideMidpoint,
  buildVertexAdjacency,
  laplacianSmooth,
  deformPositions,
  computeMeshInvariants,
  type IndexedMesh,
  type VertexAdjacency,
  type DeformOptions,
  type MeshInvariantReport,
  type SectionAxis,
} from '@/design-studio/meshKernel';

/** Triangle budget for a sculpt mesh (keeps strokes interactive on laptops). */
export const SCULPT_MAX_TRIANGLES = 100_000;
const UNDO_DEPTH = 24;

/** Geometry the part had before it was baked (null = parametric). Session-only. */
const originals = new Map<string, THREE.BufferGeometry | null>();
const undoStacks = new Map<string, Float32Array[]>();
const adjacencyCache = new WeakMap<THREE.BufferGeometry, VertexAdjacency>();

export function isSculptBaked(part: Pick<DesignPart, 'id' | 'params'>): boolean {
  return Boolean(part.params?.sculptBaked) && customCADGeometries.has(part.id);
}

export function getSculptGeometry(partId: string): THREE.BufferGeometry | null {
  return customCADGeometries.get(partId) ?? null;
}

export function geometryToIndexedMesh(geom: THREE.BufferGeometry): IndexedMesh {
  const pos = geom.getAttribute('position');
  const idx = geom.getIndex();
  return weldMesh(pos.array as ArrayLike<number>, idx ? (idx.array as ArrayLike<number>) : null);
}

function indexedMeshToGeometry(mesh: IndexedMesh): THREE.BufferGeometry {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  g.setIndex(new THREE.BufferAttribute(mesh.indices, 1));
  g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

function setBakedFlag(partId: string, baked: boolean) {
  useDesignStore.setState((s) => ({
    parts: s.parts.map((p) =>
      p.id === partId ? { ...p, params: { ...(p.params || {}), sculptBaked: baked } } : p,
    ),
    sculptVersion: s.sculptVersion + 1,
  }));
}

function adjacencyFor(geom: THREE.BufferGeometry): VertexAdjacency {
  let adj = adjacencyCache.get(geom);
  if (!adj) {
    adj = buildVertexAdjacency(geom.getAttribute('position').count, geom.getIndex()!.array as ArrayLike<number>);
    adjacencyCache.set(geom, adj);
  }
  return adj;
}

/**
 * Converts the part's current geometry into an editable, welded and
 * densified sculpt mesh. Returns the existing mesh when already baked.
 */
export function bakeSculptMesh(part: DesignPart, source: THREE.BufferGeometry, targetEdge: number): THREE.BufferGeometry {
  const existing = isSculptBaked(part) ? customCADGeometries.get(part.id) : null;
  if (existing && existing.getIndex()) return existing;

  if (!originals.has(part.id)) {
    const prev = customCADGeometries.get(part.id);
    originals.set(part.id, prev ? prev.clone() : null);
  }
  const welded = geometryToIndexedMesh(source);
  const { mesh } = densifyForSculpt(welded, Math.max(targetEdge, 1e-3), SCULPT_MAX_TRIANGLES);
  const geom = indexedMeshToGeometry(mesh);
  customCADGeometries.set(part.id, geom);
  undoStacks.set(part.id, []);
  setBakedFlag(part.id, true);
  saveCADGeometry(part.id, geom).catch(() => {});
  return geom;
}

/** Snapshot before a stroke / deform so it can be undone. */
export function pushSculptUndo(partId: string) {
  const geom = customCADGeometries.get(partId);
  if (!geom) return;
  const stack = undoStacks.get(partId) ?? [];
  stack.push(Float32Array.from(geom.getAttribute('position').array as Float32Array));
  if (stack.length > UNDO_DEPTH) stack.shift();
  undoStacks.set(partId, stack);
}

export function canUndoSculpt(partId: string): boolean {
  const stack = undoStacks.get(partId);
  const geom = customCADGeometries.get(partId);
  return Boolean(stack && stack.length && geom && stack[stack.length - 1].length === geom.getAttribute('position').array.length);
}

export function undoSculptStroke(partId: string): boolean {
  const geom = customCADGeometries.get(partId);
  const stack = undoStacks.get(partId);
  if (!geom || !stack || !stack.length) return false;
  const snap = stack.pop()!;
  const attr = geom.getAttribute('position') as THREE.BufferAttribute;
  if (snap.length !== attr.array.length) return false; // topology changed since (subdivide)
  (attr.array as Float32Array).set(snap);
  attr.needsUpdate = true;
  commitSculpt(partId);
  return true;
}

/** Finalises a stroke: normals, bounds, persistence and a version bump for listeners. */
export function commitSculpt(partId: string) {
  const geom = customCADGeometries.get(partId);
  if (!geom) return;
  geom.computeVertexNormals();
  geom.computeBoundingBox();
  geom.computeBoundingSphere();
  saveCADGeometry(partId, geom).catch(() => {});
  useDesignStore.setState((s) => ({ sculptVersion: s.sculptVersion + 1 }));
}

/** Restores the shape the part had before sculpting (parametric or imported). */
export function resetSculptMesh(partId: string) {
  const original = originals.get(partId);
  undoStacks.delete(partId);
  originals.delete(partId);
  if (original) {
    customCADGeometries.set(partId, original);
    saveCADGeometry(partId, original).catch(() => {});
  } else {
    const part = useDesignStore.getState().parts.find((p) => p.id === partId);
    // Without a session original an imported mesh cannot be restored; keep it.
    if (part && part.kind === 'imported-model' && original === undefined) {
      useDesignStore.setState((s) => ({ sculptVersion: s.sculptVersion + 1 }));
      return;
    }
    customCADGeometries.delete(partId);
    deleteCADGeometry(partId).catch(() => {});
  }
  setBakedFlag(partId, false);
}

/** One more level of midpoint subdivision (Blender: Subdivide / higher multires level). */
export function subdivideSculptMesh(partId: string): boolean {
  const geom = customCADGeometries.get(partId);
  if (!geom || !geom.getIndex()) return false;
  const mesh: IndexedMesh = {
    positions: geom.getAttribute('position').array as Float32Array,
    indices: geom.getIndex()!.array as Uint32Array,
  };
  if ((mesh.indices.length / 3) * 4 > SCULPT_MAX_TRIANGLES) return false;
  const next = indexedMeshToGeometry(subdivideMidpoint(mesh));
  customCADGeometries.set(partId, next);
  undoStacks.set(partId, []);
  commitSculpt(partId);
  // geometry object changed: make the viewport pick the new instance
  useDesignStore.setState((s) => ({ parts: s.parts.map((p) => (p.id === partId ? { ...p } : p)) }));
  return true;
}

/** Bakes the part if needed, then subdivides once. Returns false at the triangle limit. */
export function subdividePartForSculpt(part: DesignPart, source: () => THREE.BufferGeometry, targetEdge: number): boolean {
  if (!isSculptBaked(part)) {
    bakeSculptMesh(part, source(), targetEdge);
    return true; // baking already densified to the brush size
  }
  return subdivideSculptMesh(part.id);
}

/** Applies a twist / taper / bend to the whole sculpt mesh. */
export function deformSculptMesh(partId: string, opts: DeformOptions): boolean {
  const geom = customCADGeometries.get(partId);
  if (!geom) return false;
  pushSculptUndo(partId);
  const attr = geom.getAttribute('position') as THREE.BufferAttribute;
  const len = deformPositions(attr.array as Float32Array, opts);
  attr.needsUpdate = true;
  commitSculpt(partId);
  return len > 0;
}

export function inspectGeometry(geom: THREE.BufferGeometry): MeshInvariantReport {
  return computeMeshInvariants(geometryToIndexedMesh(geom));
}

// ─── Brush ────────────────────────────────────────────────────────────────

export interface BrushSettings {
  brush: SculptBrush;
  /** model units */
  radius: number;
  /** 0..1 */
  strength: number;
  direction: 'add' | 'sub';
  symmetry: boolean;
  symmetryAxis: SectionAxis;
}

const AXIS_INDEX: Record<SectionAxis, number> = { x: 0, y: 1, z: 2 };

/**
 * Applies one brush dab at `hit` (local space) with surface normal `normal`.
 * Returns true when any vertex moved. Normals are not recomputed here
 * (call `refreshNormals` at a throttled rate and `commitSculpt` on release).
 */
export function applyBrushDab(
  geom: THREE.BufferGeometry,
  hit: THREE.Vector3,
  normal: THREE.Vector3,
  s: BrushSettings,
  grabDelta?: THREE.Vector3,
): boolean {
  const attr = geom.getAttribute('position') as THREE.BufferAttribute;
  const pos = attr.array as Float32Array;
  const n = attr.count;
  const R = s.radius;
  const R2 = R * R;
  const dir = s.direction === 'add' ? 1 : -1;
  const k = s.strength * R * 0.08; // displacement per dab scales with brush size

  const centers: Array<[THREE.Vector3, THREE.Vector3]> = [[hit, normal]];
  if (s.symmetry) {
    const ai = AXIS_INDEX[s.symmetryAxis];
    const h2 = hit.clone(); const n2 = normal.clone();
    h2.setComponent(ai, -h2.getComponent(ai));
    n2.setComponent(ai, -n2.getComponent(ai));
    if (h2.distanceToSquared(hit) > R2 * 0.01) centers.push([h2, n2]);
  }

  let moved = false;
  const weights = s.brush === 'smooth' ? new Float32Array(n) : null;
  for (const [c, nrm] of centers) {
    const gd = grabDelta && c !== hit
      ? (() => { const g = grabDelta.clone(); const ai = AXIS_INDEX[s.symmetryAxis]; g.setComponent(ai, -g.getComponent(ai)); return g; })()
      : grabDelta;
    for (let i = 0; i < n; i++) {
      const dx = pos[i * 3] - c.x, dy = pos[i * 3 + 1] - c.y, dz = pos[i * 3 + 2] - c.z;
      const d2 = dx * dx + dy * dy + dz * dz;
      if (d2 >= R2) continue;
      const t = Math.sqrt(d2) / R;
      const fall = (1 - t * t) * (1 - t * t); // smooth quartic falloff
      if (weights) { weights[i] = Math.max(weights[i], fall * s.strength); moved = true; continue; }
      let ox = 0, oy = 0, oz = 0;
      switch (s.brush) {
        case 'draw':
        case 'clay': {
          const amt = k * fall * dir * (s.brush === 'clay' ? 0.6 : 1);
          ox = nrm.x * amt; oy = nrm.y * amt; oz = nrm.z * amt;
          break;
        }
        case 'inflate': {
          const len = Math.sqrt(d2) || 1;
          const amt = k * fall * dir * 0.7;
          ox = (dx / len) * amt; oy = (dy / len) * amt; oz = (dz / len) * amt;
          break;
        }
        case 'pinch': {
          const amt = fall * s.strength * 0.15 * dir;
          ox = -dx * amt; oy = -dy * amt; oz = -dz * amt;
          break;
        }
        case 'flatten': {
          const h = dx * nrm.x + dy * nrm.y + dz * nrm.z;
          const amt = -h * fall * s.strength * 0.5;
          ox = nrm.x * amt; oy = nrm.y * amt; oz = nrm.z * amt;
          break;
        }
        case 'grab': {
          if (!gd) continue;
          ox = gd.x * fall; oy = gd.y * fall; oz = gd.z * fall;
          break;
        }
      }
      pos[i * 3] += ox; pos[i * 3 + 1] += oy; pos[i * 3 + 2] += oz;
      moved = true;
    }
  }
  if (weights && moved) laplacianSmooth(pos, adjacencyFor(geom), weights, 2);
  if (moved) attr.needsUpdate = true;
  return moved;
}

export function refreshNormals(geom: THREE.BufferGeometry) {
  geom.computeVertexNormals();
}
