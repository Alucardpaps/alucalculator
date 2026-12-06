/**
 * Assembly grab in VR (pure; tested in src/tests/xrGrab.test.ts).
 *
 * Default ("assembly"): grabbing a part moves its whole assembly as one rigid body —
 *  - a part inside a sub-assembly takes its TOP-LEVEL sub-assembly (all nested members);
 *  - a loose part takes every part connected to it through active (not suppressed) mates;
 *  - a part with neither moves alone.
 * "part" mode keeps the single-part drag that respects mates (assembly/partDrag dragBlock + the
 * store's mate solver after release).
 * A group with a grounded / locked part, or inside a locked sub-assembly, does not move.
 */

import * as THREE from 'three';
import { matrixToPartPose, partPoseToMatrix, type PartPose } from './xrMath';

export interface GrabPart {
  id: string;
  subAssemblyId?: string | null;
  grounded?: boolean;
  locked?: boolean;
  visible?: boolean;
}
export interface GrabMate {
  partAId: string;
  partBId: string;
  active?: boolean;
  suppressed?: boolean;
}
export interface GrabSubAssembly {
  id: string;
  parentId?: string | null;
  locked?: boolean;
}

/** Top-level ancestor of a sub-assembly (guards against cycles). */
export function rootSubAssembly(id: string, subs: GrabSubAssembly[]): string {
  const byId = new Map(subs.map((s) => [s.id, s]));
  let cur = id;
  const seen = new Set<string>();
  while (!seen.has(cur)) {
    seen.add(cur);
    const parent = byId.get(cur)?.parentId;
    if (!parent || !byId.has(parent)) break;
    cur = parent;
  }
  return cur;
}

/** All sub-assemblies under (and including) `root`. */
function subTree(root: string, subs: GrabSubAssembly[]): Set<string> {
  const out = new Set([root]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const s of subs)
      if (s.parentId && out.has(s.parentId) && !out.has(s.id)) {
        out.add(s.id);
        grew = true;
      }
  }
  return out;
}

/** Ids that move together when `partId` is grabbed in assembly mode (always includes partId). */
export function grabGroup(partId: string, parts: GrabPart[], mates: GrabMate[], subs: GrabSubAssembly[]): string[] {
  const part = parts.find((p) => p.id === partId);
  if (!part) return [partId];
  if (part.subAssemblyId) {
    const tree = subTree(rootSubAssembly(part.subAssemblyId, subs), subs);
    return parts.filter((p) => p.subAssemblyId && tree.has(p.subAssemblyId)).map((p) => p.id);
  }
  // mate-connected component among the parts
  const live = mates.filter((m) => m.active !== false && !m.suppressed);
  const known = new Set(parts.map((p) => p.id));
  const group = new Set([partId]);
  const queue = [partId];
  while (queue.length) {
    const cur = queue.shift()!;
    for (const m of live) {
      const other = m.partAId === cur ? m.partBId : m.partBId === cur ? m.partAId : null;
      if (other && known.has(other) && !group.has(other)) {
        group.add(other);
        queue.push(other);
      }
    }
  }
  return [...group];
}

/** 'fixed' when the group must not move (grounded / locked part, or locked sub-assembly). */
export function groupBlock(ids: string[], parts: GrabPart[], subs: GrabSubAssembly[]): 'fixed' | null {
  const set = new Set(ids);
  const lockedSubs = new Set(subs.filter((s) => s.locked).map((s) => s.id));
  for (const p of parts) {
    if (!set.has(p.id)) continue;
    if (p.grounded || p.locked) return 'fixed';
    if (p.subAssemblyId && lockedSubs.has(p.subAssemblyId)) return 'fixed';
  }
  return null;
}

/**
 * Rigid group move: the grabbed part went from `grabbedStart` to `grabbedNow` (scene-space part
 * matrices); every member gets the same transform D = now · start⁻¹ applied to its start pose.
 */
export function moveGroup(starts: Record<string, PartPose>, grabbedStart: THREE.Matrix4, grabbedNow: THREE.Matrix4): Record<string, PartPose> {
  const d = new THREE.Matrix4().copy(grabbedNow).multiply(new THREE.Matrix4().copy(grabbedStart).invert());
  const m = new THREE.Matrix4();
  const out: Record<string, PartPose> = {};
  for (const [id, pose] of Object.entries(starts)) {
    partPoseToMatrix(pose, m);
    out[id] = matrixToPartPose(m.premultiply(d));
  }
  return out;
}
