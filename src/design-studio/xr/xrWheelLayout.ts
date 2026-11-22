/**
 * Where the two hand wheels float (React-free, unit tested in src/tests/xrWheelLayout.test.ts).
 *
 * Each wheel sits ABOVE its controller / palm in world space (not along the wrist axes), pushed a
 * little to the outside of its hand and toward the head, and is turned to face the head with world
 * up as "up". So wrist roll never hides it behind the controller or the hand, and labels are never
 * mirrored or upside down on either hand. When the hands come close the two wheels push apart
 * sideways (along the head's right axis) so they never overlap.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — UI layout geometry only, no engineering formulas.
 */

import * as THREE from 'three';

export interface V3 {
  x: number;
  y: number;
  z: number;
}

export type WheelSide = 'left' | 'right';

/** Lift of the wheel centre above the controller grip / wrist (m, before uiScale). */
export const WHEEL_LIFT_M = 0.14;
/** Sideways offset to the outside of the hand (m). */
export const WHEEL_OUT_M = 0.05;
/** Pull toward the head (m). */
export const WHEEL_TOWARD_HEAD_M = 0.03;
/** Gap kept between the two wheel rims (m). */
export const WHEEL_GAP_M = 0.02;

/** Unpushed wheel centres of the last frame, per hand (null = that wheel is hidden). Frame data, not React state. */
export const wheelBases: Record<WheelSide, V3 | null> = { left: null, right: null };

const sign = (side: WheelSide) => (side === 'left' ? -1 : 1);

/** Head right axis in the floor plane from the head's look direction. */
export function headRight(lookDir: V3): V3 {
  const l = Math.hypot(lookDir.x, lookDir.z);
  if (l < 1e-6) return { x: 1, y: 0, z: 0 };
  return { x: -lookDir.z / l, y: 0, z: lookDir.x / l };
}

/** Wheel centre before the overlap push. `scale` = uiScale (offsets grow with the wheel). */
export function wheelBase(anchor: V3, head: V3, lookDir: V3, side: WheelSide, scale = 1): V3 {
  const r = headRight(lookDir);
  const s = sign(side) * WHEEL_OUT_M * scale;
  const tx = head.x - anchor.x;
  const tz = head.z - anchor.z;
  const tl = Math.hypot(tx, tz) || 1;
  const t = WHEEL_TOWARD_HEAD_M * scale;
  return {
    x: anchor.x + r.x * s + (tx / tl) * t,
    y: anchor.y + WHEEL_LIFT_M * scale,
    z: anchor.z + r.z * s + (tz / tl) * t,
  };
}

/**
 * Pushes `base` away from the other wheel along the head's right axis until the two discs
 * (radius `radius` each, plus WHEEL_GAP_M) no longer overlap. Each wheel takes half of the push, so
 * when both run it the pair ends up just apart. Crossed hands still keep the left wheel on the left.
 */
export function separateWheel(base: V3, other: V3 | null, lookDir: V3, side: WheelSide, radius: number): V3 {
  if (!other) return base;
  const minDist = 2 * radius + WHEEL_GAP_M;
  const r = headRight(lookDir);
  const dx = base.x - other.x;
  const dy = base.y - other.y;
  const dz = base.z - other.z;
  const along = (dx * r.x + dz * r.z) * sign(side); // > 0 when this wheel is on its own side
  const px = dx - r.x * along * sign(side);
  const pz = dz - r.z * along * sign(side);
  const perp = Math.hypot(px, dy, pz);
  if (perp >= minDist) return base;
  const need = Math.sqrt(minDist * minDist - perp * perp);
  if (along >= need) return base;
  const push = ((need - along) / 2) * sign(side);
  return { x: base.x + r.x * push, y: base.y, z: base.z + r.z * push };
}

const tmpParentQ = new THREE.Quaternion();
const tmpM = new THREE.Matrix4();
const tmpWorld = new THREE.Vector3();
const tmpHead = new THREE.Vector3();
const UP = new THREE.Vector3(0, 1, 0);

/**
 * Places `obj` (a child of a tracked space) at world point `centre`, its +Z (the disc's front)
 * facing `head` with world up as up: never rolled, mirrored or upside down, whatever the wrist does.
 */
export function placeFacingHead(obj: THREE.Object3D, centre: V3, head: V3): void {
  const parent = obj.parent;
  tmpWorld.set(centre.x, centre.y, centre.z);
  tmpHead.set(head.x, head.y, head.z);
  // world rotation whose +Z points from the wheel to the head (Matrix4.lookAt builds +Z = eye − target)
  tmpM.lookAt(tmpHead, tmpWorld, UP);
  obj.quaternion.setFromRotationMatrix(tmpM);
  if (parent) {
    parent.updateWorldMatrix(true, false);
    parent.getWorldQuaternion(tmpParentQ);
    obj.quaternion.premultiply(tmpParentQ.invert());
    obj.position.copy(parent.worldToLocal(tmpWorld));
  } else obj.position.copy(tmpWorld);
}
