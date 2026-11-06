/**
 * WELDMENT = SUB-ASSEMBLY
 *
 * A weldment is a sub-assembly flagged `weldment: true`. Its members are the parts whose
 * `subAssemblyId` points at it. While the weldment is edited in Weld Studio the members are
 * positioned with ordinary assembly mates; outside Weld Studio the weldment is one rigid body:
 *  - hidden `lock` mates (name WELDMENT_RIGID_NAME) tie every member to the first one, so
 *    parent-assembly mates that move one member carry the whole weldment (mate solver);
 *  - moving one member directly (inspector / gizmo) moves the other members by the same
 *    rigid transform (rigidFollow).
 * Weld beads and the cut list belong to the weldment through their members.
 *
 * Membership lives on parts and sub-assemblies only, so the studio file format keeps it
 * without changes (ids are remapped by the existing importer).
 */

import * as THREE from 'three';
import type { DesignPart, SubAssembly } from '../designStore';
import type { MateConstraint, PlanarFaceFeature } from '../assembly/mateTypes';
import { prepareMate } from '../assembly/mateSolver';
import { partQuat, setPartQuat } from '../assembly/mateGeometry';

export const WELDMENT_RIGID_NAME = '__weldment_rigid__';

export const isWeldment = (sa: SubAssembly | undefined | null): boolean => !!(sa as (SubAssembly & { weldment?: boolean }) | undefined)?.weldment;

export function weldmentMembers(parts: DesignPart[], weldmentId: string): DesignPart[] {
  return parts.filter((p) => p.subAssemblyId === weldmentId);
}

export const isRigidMate = (m: MateConstraint): boolean => m.name === WELDMENT_RIGID_NAME;

/** True when the rigid lock mate belongs to this weldment (both parts are its members). */
export function rigidMateOf(m: MateConstraint, members: Set<string>): boolean {
  return isRigidMate(m) && members.has(m.partAId) && members.has(m.partBId);
}

const ORIGIN_FACE = (id: string): PlanarFaceFeature => ({
  kind: 'planar-face',
  id: `${id}-weldment-origin`,
  name: 'Weldment origin',
  origin: { x: 0, y: 0, z: 0 },
  normal: { x: 0, y: 1, z: 0 },
  frame: 'local',
});

/** Lock mates tying every member to the first member, captured at the current poses. */
export function buildRigidMates(parts: DesignPart[], weldmentId: string, makeId: () => string): MateConstraint[] {
  const members = weldmentMembers(parts, weldmentId);
  if (members.length < 2) return [];
  const base = members[0];
  return members.slice(1).map((m) =>
    prepareMate(
      {
        id: makeId(),
        kind: 'lock',
        name: WELDMENT_RIGID_NAME,
        partAId: base.id,
        featureA: ORIGIN_FACE(base.id),
        partBId: m.id,
        featureB: ORIGIN_FACE(m.id),
        active: true,
      },
      parts,
    ),
  );
}

const poseMatrix = (p: DesignPart) =>
  new THREE.Matrix4().compose(new THREE.Vector3(p.position.x, p.position.y, p.position.z), partQuat(p), new THREE.Vector3(1, 1, 1));

/**
 * Moves `sibling` by the same rigid transform that took `before` to `after`
 * (T = after · before⁻¹), so a weldment moves as one body.
 */
export function rigidFollow(before: DesignPart, after: DesignPart, sibling: DesignPart): DesignPart {
  const T = poseMatrix(after).multiply(poseMatrix(before).invert());
  const m = T.multiply(poseMatrix(sibling));
  const pos = new THREE.Vector3();
  const q = new THREE.Quaternion();
  m.decompose(pos, q, new THREE.Vector3());
  const out: DesignPart = { ...sibling, position: { x: Math.round(pos.x * 1e4) / 1e4, y: Math.round(pos.y * 1e4) / 1e4, z: Math.round(pos.z * 1e4) / 1e4 } };
  setPartQuat(out, q);
  return out;
}
