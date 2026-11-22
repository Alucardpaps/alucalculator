import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  WHEEL_GAP_M,
  WHEEL_LIFT_M,
  placeFacingHead,
  separateWheel,
  wheelBase,
  type V3,
} from '@/design-studio/xr/xrWheelLayout';

const head: V3 = { x: 0, y: 1.6, z: 0 };
const look: V3 = { x: 0, y: -0.4, z: -1 }; // looking forward (−Z) and a little down
const R = 0.11;
const dist = (a: V3, b: V3) => Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);

describe('hand wheel layout', () => {
  it('floats each wheel above its controller, to the outside of the hand and toward the head', () => {
    const grip: V3 = { x: -0.2, y: 1.1, z: -0.4 };
    const l = wheelBase(grip, head, look, 'left');
    const r = wheelBase({ ...grip, x: 0.2 }, head, look, 'right');
    expect(l.y - grip.y).toBeCloseTo(WHEEL_LIFT_M, 6);
    expect(l.x).toBeLessThan(grip.x); // left wheel goes further left
    expect(r.x).toBeGreaterThan(0.2); // right wheel further right
    expect(Math.hypot(l.x - head.x, l.z - head.z)).toBeLessThan(Math.hypot(grip.x - head.x, grip.z - head.z) + 0.05);
  });

  it('scales its offsets with the UI scale', () => {
    const grip: V3 = { x: 0, y: 1, z: -0.4 };
    expect(wheelBase(grip, head, look, 'left', 2).y - grip.y).toBeCloseTo(2 * WHEEL_LIFT_M, 6);
  });

  it('pushes the two wheels apart when the hands come together (and when they cross)', () => {
    for (const [lx, rx] of [[-0.03, 0.03], [0, 0], [0.1, -0.1]]) {
      const lb = wheelBase({ x: lx, y: 1.1, z: -0.4 }, head, look, 'left');
      const rb = wheelBase({ x: rx, y: 1.1, z: -0.4 }, head, look, 'right');
      const l = separateWheel(lb, rb, look, 'left', R);
      const r = separateWheel(rb, lb, look, 'right', R);
      expect(dist(l, r)).toBeGreaterThanOrEqual(2 * R + WHEEL_GAP_M - 1e-6);
      expect(l.x).toBeLessThan(r.x); // the left wheel stays on the left
    }
  });

  it('leaves wheels alone when they are already apart or the other one is hidden', () => {
    const lb = wheelBase({ x: -0.3, y: 1.1, z: -0.4 }, head, look, 'left');
    const rb = wheelBase({ x: 0.3, y: 1.1, z: -0.4 }, head, look, 'right');
    expect(separateWheel(lb, rb, look, 'left', R)).toEqual(lb);
    expect(separateWheel(lb, null, look, 'left', R)).toEqual(lb);
    // one hand far above the other: no sideways push needed
    const high = { ...rb, x: lb.x, y: lb.y + 0.5 };
    expect(separateWheel(lb, high, look, 'left', R)).toEqual(lb);
  });

  it('faces the head upright whatever the wrist does (no mirrored or upside-down labels)', () => {
    // wrist rolled upside down, yawed and pitched: a left hand turned palm-up / back-up
    for (const euler of [new THREE.Euler(0, 0, Math.PI), new THREE.Euler(0.7, -1.2, 2.4), new THREE.Euler(-1.4, 0.3, -0.5)]) {
      const grip = new THREE.Group();
      grip.position.set(-0.25, 1.1, -0.35);
      grip.rotation.copy(euler);
      const wheel = new THREE.Group();
      grip.add(wheel);
      const centre = wheelBase(grip.position, head, look, 'left');
      placeFacingHead(wheel, centre, head);
      wheel.updateWorldMatrix(true, false);
      const p = new THREE.Vector3().setFromMatrixPosition(wheel.matrixWorld);
      expect(dist(p, centre)).toBeLessThan(1e-6);
      const q = wheel.getWorldQuaternion(new THREE.Quaternion());
      const front = new THREE.Vector3(0, 0, 1).applyQuaternion(q);
      const toHead = new THREE.Vector3(head.x, head.y, head.z).sub(p).normalize();
      expect(front.dot(toHead)).toBeGreaterThan(0.999); // the disc's front faces the head (not mirrored)
      const up = new THREE.Vector3(0, 1, 0).applyQuaternion(q);
      const right = new THREE.Vector3(1, 0, 0).applyQuaternion(q);
      expect(up.y).toBeGreaterThan(0.5); // labels upright
      expect(Math.abs(right.y)).toBeLessThan(1e-6); // no roll
    }
  });
});
