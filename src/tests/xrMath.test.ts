import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  WALK_SCALE,
  modelTransform,
  scaleRatioLabel,
  sceneToWorld,
  worldToScene,
  snapStep,
  normalizeDeg,
  snapPose,
  snapPoseRelative,
  posesEqual,
  partPoseToMatrix,
  matrixToPartPose,
  grabMatrix,
  worldPoseToLocal,
  measureMm,
  formatMm,
  unionBounds,
} from '@/design-studio/xr/xrMath';

describe('xrMath scale transform', () => {
  it('walk mode is 1:1 with the scene ground on the floor', () => {
    const t = modelTransform('walk', { min: [-10, 0, -10], max: [10, 5, 10] });
    expect(t.scale).toBe(0.01);
    expect(t.position).toEqual([0, 0, 0]);
    // 1000 mm part = 100 scene units = 1 m
    expect(sceneToWorld([100, 0, 0], t)[0]).toBeCloseTo(1, 10);
    expect(scaleRatioLabel(t.scale)).toBe('1:1');
  });

  it('tabletop shrinks a 3 m assembly to 0.6 m and puts its lowest point on the table', () => {
    // 3000 mm long = 300 scene units
    const b = { min: [-150, 0, -20] as [number, number, number], max: [150, 40, 20] as [number, number, number] };
    const t = modelTransform('table', b);
    expect(t.scale).toBeCloseTo(0.6 / 300, 12);
    expect(scaleRatioLabel(t.scale)).toBe('1:5');
    const lowest = sceneToWorld([0, b.min[1], 0], t);
    expect(lowest[1]).toBeCloseTo(0.8, 10);
    const centre = sceneToWorld([0, 0, 0], t);
    expect(centre[0]).toBeCloseTo(0, 10);
    expect(centre[2]).toBeCloseTo(-0.7, 10);
    // extent on the table
    const a = sceneToWorld([b.min[0], 0, 0], t);
    const c = sceneToWorld([b.max[0], 0, 0], t);
    expect(c[0] - a[0]).toBeCloseTo(0.6, 10);
  });

  it('tabletop keeps a small part at 1:1 (only lifts it onto the table)', () => {
    const t = modelTransform('table', { min: [-5, 0, -5], max: [5, 2, 5] });
    expect(t.scale).toBe(WALK_SCALE);
  });

  it('sceneToWorld and worldToScene are inverse', () => {
    const t = modelTransform('table', { min: [-200, -10, -50], max: [100, 90, 60] });
    const p: [number, number, number] = [12.5, -3, 44];
    const back = worldToScene(sceneToWorld(p, t), t);
    back.forEach((v, i) => expect(v).toBeCloseTo(p[i], 9));
  });
});

describe('xrMath snapping', () => {
  it('snaps to 1 / 5 / 10 mm and never returns -0', () => {
    expect(snapStep(12.4, 1)).toBe(12);
    expect(snapStep(12.6, 5)).toBe(15);
    expect(snapStep(-14, 10)).toBe(-10);
    expect(Object.is(snapStep(-0.4, 1), -0)).toBe(false);
    expect(snapStep(0.30000000000000004, 0.1)).toBe(0.3);
    expect(snapStep(7.77, 0)).toBe(7.77);
  });

  it('snaps angles to 15° and wraps to (-180, 180]', () => {
    expect(normalizeDeg(190)).toBe(-170);
    expect(normalizeDeg(-180)).toBe(180);
    const p = snapPose({ position: { x: 3.2, y: 7.6, z: -2.4 }, rotation: { x: 8, y: 52, z: -187 } }, { moveMm: 5, angleDeg: 15 });
    expect(p.position).toEqual({ x: 5, y: 10, z: 0 });
    expect(p.rotation).toEqual({ x: 15, y: 45, z: 180 });
  });
});

describe('xrMath relative snap', () => {
  const start = { position: { x: 3, y: 20, z: -7 }, rotation: { x: 0, y: 7, z: 0 } };
  it('moves in whole steps from the start pose and ignores jitter', () => {
    const jitter = snapPoseRelative(start, { position: { x: 4.9, y: 21, z: -6 }, rotation: { x: 3, y: 9, z: -2 } }, { moveMm: 5, angleDeg: 15 });
    expect(posesEqual(jitter, start)).toBe(true);
    const moved = snapPoseRelative(start, { position: { x: 14, y: 20, z: -7 }, rotation: { x: 0, y: 30, z: 0 } }, { moveMm: 5, angleDeg: 15 });
    expect(moved.position.x).toBe(13);
    // 23° of wrist turn rounds to 30° (two 15° steps); 20° rounds to one step
    expect(moved.rotation.y).toBe(37);
    const turned = snapPoseRelative(start, { ...start, rotation: { x: 0, y: 27, z: 0 } }, { moveMm: 5, angleDeg: 15 });
    expect(turned.rotation.y).toBe(22);
  });
  it('10 mm and 1 mm steps', () => {
    expect(snapPoseRelative(start, { ...start, position: { x: 18.9, y: 20, z: -7 } }, { moveMm: 10, angleDeg: 15 }).position.x).toBe(23);
    expect(snapPoseRelative(start, { ...start, position: { x: 18.9, y: 20, z: -7 } }, { moveMm: 1, angleDeg: 15 }).position.x).toBe(19);
  });
});

describe('xrMath grab', () => {
  it('part pose round-trips through a matrix (mm / degrees)', () => {
    const pose = { position: { x: 120, y: 35, z: -60 }, rotation: { x: 10, y: 30, z: -45 } };
    const back = matrixToPartPose(partPoseToMatrix(pose));
    expect(back.position.x).toBeCloseTo(120, 9);
    expect(back.position.z).toBeCloseTo(-60, 9);
    expect(back.rotation.y).toBeCloseTo(30, 9);
    expect(back.rotation.z).toBeCloseTo(-45, 9);
  });

  it('a pure controller translation of 0.1 m at 1:1 moves the part 100 mm', () => {
    const model = new THREE.Matrix4().makeScale(WALK_SCALE, WALK_SCALE, WALK_SCALE);
    const q = new THREE.Quaternion();
    const start = worldPoseToLocal(new THREE.Vector3(0.2, 1.0, -0.3), q, model);
    const now = worldPoseToLocal(new THREE.Vector3(0.3, 1.0, -0.3), q, model);
    const part = partPoseToMatrix({ position: { x: 0, y: 20, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
    const moved = matrixToPartPose(grabMatrix(part, start, now));
    expect(moved.position.x).toBeCloseTo(100, 6);
    expect(moved.position.y).toBeCloseTo(20, 6);
  });

  it('tabletop 1:5 — the same 0.1 m hand move is 500 mm in the model', () => {
    const s = WALK_SCALE / 5;
    const model = new THREE.Matrix4().compose(new THREE.Vector3(0, 0.8, -0.7), new THREE.Quaternion(), new THREE.Vector3(s, s, s));
    const q = new THREE.Quaternion();
    const start = worldPoseToLocal(new THREE.Vector3(0, 1, -0.5), q, model);
    const now = worldPoseToLocal(new THREE.Vector3(0, 1.1, -0.5), q, model);
    const part = partPoseToMatrix({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
    expect(matrixToPartPose(grabMatrix(part, start, now)).position.y).toBeCloseTo(500, 6);
  });

  it('rotating the controller 90° about Y around the part rotates the part 90° about Y', () => {
    const model = new THREE.Matrix4().makeScale(WALK_SCALE, WALK_SCALE, WALK_SCALE);
    const p = new THREE.Vector3(0, 1, 0);
    const start = worldPoseToLocal(p, new THREE.Quaternion(), model);
    const now = worldPoseToLocal(p, new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2), model);
    const part = partPoseToMatrix({ position: { x: 0, y: 1000, z: 0 }, rotation: { x: 0, y: 0, z: 0 } });
    const r = matrixToPartPose(grabMatrix(part, start, now));
    expect(r.rotation.y).toBeCloseTo(90, 6);
    expect(r.position.y).toBeCloseTo(1000, 6);
  });
});

describe('xrMath measure', () => {
  it('reports mm between scene-unit points', () => {
    const r = measureMm([0, 0, 0], [3, 4, 0]);
    expect(r.distanceMm).toBeCloseTo(50, 10);
    expect(r.dxMm).toBeCloseTo(30, 10);
    expect(formatMm(r.distanceMm)).toBe('50.0 mm');
    expect(formatMm(123456.7)).toBe('123457 mm');
  });

  it('unions bounds', () => {
    expect(unionBounds([])).toBeNull();
    expect(unionBounds([{ min: [0, 0, 0], max: [1, 1, 1] }, { min: [-2, 0.5, 0], max: [0, 3, 1] }])).toEqual({ min: [-2, 0, 0], max: [1, 3, 1] });
  });
});

describe('xrMath tabletop zoom', () => {
  it('two-hand zoom scales the view and keeps the model on the table', () => {
    const b = { min: [-150, 0, -20] as [number, number, number], max: [150, 40, 20] as [number, number, number] };
    const t1 = modelTransform('table', b);
    const t2 = modelTransform('table', b, { zoom: 2 });
    expect(t2.scale).toBeCloseTo(t1.scale * 2, 12);
    expect(sceneToWorld([0, b.min[1], 0], t2)[1]).toBeCloseTo(0.8, 10);
    expect(sceneToWorld([0, 0, 0], t2)[2]).toBeCloseTo(-0.7, 10);
  });
});
