/**
 * Part Studio body operations and inspection: combine (add / subtract / intersect), split by
 * plane, move / copy / rotate, scale (V × k³), mass properties against closed forms
 * (box: I = m(b² + c²)/12, cylinder: Iaxis = m r²/2, Itransverse = m(3r² + h²)/12) and
 * measurements between references.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { regenerate, volumeOf, ORIGIN_PLANES, type Feature, type PartDoc, type PlaneFrame, type SketchFeature } from '@/cad/part/features';
import { emptySketch, addPoint, addLine, addCircle, type Sketch } from '@/cad/part/sketch';
import { massProperties, principalMoments, measureOne, measureTwo } from '@/cad/part/inspect';

function polySketch(pts: [number, number][]): Sketch {
  let s = emptySketch('sk', 'sk');
  const ids: string[] = [];
  for (const [x, y] of pts) { const r = addPoint(s, x, y); s = r.sketch; ids.push(r.id); }
  for (let i = 0; i < ids.length; i++) s = addLine(s, ids[i], ids[(i + 1) % ids.length]).sketch;
  return s;
}
const sketchF = (id: string, plane: PlaneFrame, sketch: Sketch): SketchFeature => ({ id, type: 'sketch', name: id, plane, planeLabel: id, sketch, visible: false });
const near = (v: number, ref: number, tol: number) => expect(Math.abs(v - ref) / Math.abs(ref)).toBeLessThan(tol);
const rect = (x0: number, y0: number, x1: number, y1: number): [number, number][] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];

/** two separate bodies: A = 40 × 20 × 20 at x 0…40, B = 20 × 20 × 20 at x 30…50 (overlap 10 mm) */
const twoBodies = (extra: Feature[] = []): PartDoc => ({ name: 'b', features: [
  sketchF('a', ORIGIN_PLANES.XY, polySketch(rect(0, 0, 40, 20))),
  { id: 'ea', type: 'extrude', name: 'ea', sketchId: 'a', regionKeys: [], distance: 20, direction: 'normal', operation: 'new' },
  sketchF('b', ORIGIN_PLANES.XY, polySketch(rect(30, 0, 50, 20))),
  { id: 'eb', type: 'extrude', name: 'eb', sketchId: 'b', regionKeys: [], distance: 20, direction: 'normal', operation: 'new' },
  ...extra,
] });

describe('Body operations', () => {
  it('combines two bodies: add, subtract, intersect', () => {
    const base = regenerate(twoBodies());
    expect(base.bodies.map((b) => b.id)).toEqual(['body-1', 'body-2']);
    const run = (op: 'add' | 'subtract' | 'intersect') => regenerate(twoBodies([{ id: 'cb', type: 'combine', name: 'cb', op, mainBodyId: 'body-1', toolBodyIds: ['body-2'] }]));
    const add = run('add'), sub = run('subtract'), int = run('intersect');
    for (const r of [add, sub, int]) { expect(r.errors.cb).toBeUndefined(); expect(r.bodies).toHaveLength(1); }
    near(volumeOf(add.bodies[0].geometry), 50 * 20 * 20, 1e-6);
    near(volumeOf(sub.bodies[0].geometry), 30 * 20 * 20, 1e-6);
    near(volumeOf(int.bodies[0].geometry), 10 * 20 * 20, 1e-6);
    expect(regenerate(twoBodies([{ id: 'cb', type: 'combine', name: 'cb', op: 'add', mainBodyId: 'body-1', toolBodyIds: ['body-9'] }])).errors.cb).toBe('body-missing');
  });

  it('splits a body with a plane into two bodies whose volumes add up', () => {
    const doc = (keep: 'both' | 'front' | 'back'): PartDoc => ({ name: 's', features: [
      sketchF('a', ORIGIN_PLANES.XZ, polySketch(rect(-30, -15, 30, 15))),
      { id: 'e', type: 'extrude', name: 'e', sketchId: 'a', regionKeys: [], distance: 40, direction: 'normal', operation: 'new' },
      { id: 'rp', type: 'refPlane', name: 'rp', base: 'XZ', mode: 'offset', offset: 10, angle: 0, axis: 'x' },
      { id: 'sp', type: 'split', name: 'sp', plane: 'rp', bodyIds: [], keep },
    ] });
    const r = regenerate(doc('both'));
    expect(r.errors.sp).toBeUndefined();
    expect(r.bodies).toHaveLength(2);
    const vols = r.bodies.map((b) => volumeOf(b.geometry)).sort((a, b) => a - b);
    near(vols[0], 60 * 30 * 10, 1e-6);
    near(vols[1], 60 * 30 * 30, 1e-6);
    const front = regenerate(doc('front'));
    expect(front.bodies).toHaveLength(1);
    near(volumeOf(front.bodies[0].geometry), 60 * 30 * 30, 1e-6); // +Y side of the plane
  });

  it('moves, copies and rotates bodies', () => {
    const mv = regenerate(twoBodies([{ id: 'mv', type: 'moveBody', name: 'mv', bodyIds: ['body-2'], copy: false, translate: [0, 0, 100], axis: 'Z', angle: 0 }]));
    const g = mv.bodies.find((b) => b.id === 'body-2')!.geometry;
    g.computeBoundingBox();
    expect(g.boundingBox!.min.z).toBeCloseTo(100, 6);
    const cp = regenerate(twoBodies([{ id: 'mv', type: 'moveBody', name: 'mv', bodyIds: ['body-1'], copy: true, translate: [0, 50, 0], axis: 'Z', angle: 0 }]));
    expect(cp.bodies).toHaveLength(3);
    const rot = regenerate(twoBodies([{ id: 'mv', type: 'moveBody', name: 'mv', bodyIds: ['body-1'], copy: false, translate: [0, 0, 0], axis: 'Z', angle: 90 }]));
    const r1 = rot.bodies.find((b) => b.id === 'body-1')!.geometry;
    r1.computeBoundingBox();
    expect(r1.boundingBox!.max.y).toBeCloseTo(40, 5); // x 0…40 turned onto +Y
    expect(r1.boundingBox!.min.x).toBeCloseTo(-20, 5);
  });

  it('scales: V × k³ uniformly, V × kx·ky·kz per axis, about the centroid', () => {
    const s = regenerate(twoBodies([{ id: 'sc', type: 'scaleBody', name: 'sc', bodyIds: ['body-2'], factor: 1.5, about: 'centroid' }]));
    near(volumeOf(s.bodies.find((b) => b.id === 'body-2')!.geometry), 8000 * 1.5 ** 3, 1e-6);
    const g = s.bodies.find((b) => b.id === 'body-2')!.geometry;
    g.computeBoundingBox();
    expect(g.boundingBox!.getCenter(new THREE.Vector3()).x).toBeCloseTo(40, 6); // centre kept
    const p = regenerate(twoBodies([{ id: 'sc', type: 'scaleBody', name: 'sc', bodyIds: ['body-2'], factor: 1, perAxis: [2, 1, 0.5], about: 'origin' }]));
    near(volumeOf(p.bodies.find((b) => b.id === 'body-2')!.geometry), 8000, 1e-6);
  });
});

describe('Mass properties and measure', () => {
  it('box 60 × 40 × 30: volume, CG and inertia about the CG', () => {
    const g = regenerate({ name: 'b', features: [
      sketchF('a', ORIGIN_PLANES.XY, polySketch(rect(10, 20, 70, 60))),
      { id: 'e', type: 'extrude', name: 'e', sketchId: 'a', regionKeys: [], distance: 30, direction: 'normal', operation: 'new' },
    ] }).bodies[0].geometry;
    const m = massProperties([g]);
    near(m.volume, 72000, 1e-9);
    near(m.area, 2 * (60 * 40 + 60 * 30 + 40 * 30), 1e-9);
    expect(m.cg[0]).toBeCloseTo(40, 6); expect(m.cg[1]).toBeCloseTo(40, 6); expect(m.cg[2]).toBeCloseTo(15, 6);
    near(m.inertia.xx, (72000 * (40 ** 2 + 30 ** 2)) / 12, 1e-6);
    near(m.inertia.yy, (72000 * (60 ** 2 + 30 ** 2)) / 12, 1e-6);
    near(m.inertia.zz, (72000 * (60 ** 2 + 40 ** 2)) / 12, 1e-6);
    expect(Math.abs(m.inertia.xy) / m.inertia.zz).toBeLessThan(1e-9);
  });

  it('cylinder r = 20, h = 30: axial and transverse inertia (polygon section)', () => {
    let s = emptySketch('c', 'c');
    s = addCircle(s, { x: 0, y: 0 }, 20).sketch;
    const g = regenerate({ name: 'c', features: [sketchF('s', ORIGIN_PLANES.XZ, s), { id: 'e', type: 'extrude', name: 'e', sketchId: 's', regionKeys: [], distance: 30, direction: 'normal', operation: 'new' }] }).bodies[0].geometry;
    const m = massProperties([g]);
    near(m.inertia.yy, (m.volume * 20 ** 2) / 2, 0.005); // about the axis (Y)
    near(m.inertia.xx, (m.volume * (3 * 20 ** 2 + 30 ** 2)) / 12, 0.005);
    const pm = principalMoments(m.inertia);
    near(pm[2], m.inertia.yy, 1e-6);
  });

  it('measures edges, circles, faces and distances / angles between references', () => {
    expect(measureOne({ kind: 'line', p: [0, 0, 0], d: [1, 0, 0], a: [0, 0, 0], b: [3, 4, 0] }, [])[0].value).toBeCloseTo(5, 9);
    expect(measureOne({ kind: 'circle', c: [0, 0, 0], n: [0, 0, 1], r: 6 }, [])[0].value).toBeCloseTo(12, 9);
    expect(measureOne({ kind: 'plane', frame: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] } }, [0, 0, 0, 2, 0, 0, 0, 2, 0])[0].value).toBeCloseTo(2, 9);
    const pp = measureTwo({ kind: 'point', p: [0, 0, 0] }, { kind: 'point', p: [3, 4, 12] });
    expect(pp[0].value).toBeCloseTo(13, 9);
    expect(pp.map((x) => x.value).slice(1)).toEqual([3, 4, 12]);
    const gap = measureTwo({ kind: 'plane', frame: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] } }, { kind: 'plane', frame: { origin: [5, 5, 7], normal: [0, 0, -1], xDir: [1, 0, 0] } });
    expect(gap[0].value).toBeCloseTo(7, 9);
    const ang = measureTwo({ kind: 'plane', frame: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] } }, { kind: 'plane', frame: { origin: [0, 0, 0], normal: [0, Math.SQRT1_2, Math.SQRT1_2], xDir: [1, 0, 0] } });
    expect(ang.find((x) => x.unit === '°')!.value).toBeCloseTo(45, 6);
    const skew = measureTwo({ kind: 'line', p: [0, 0, 0], d: [1, 0, 0] }, { kind: 'line', p: [0, 5, 3], d: [0, 0, 1] });
    expect(skew[0].value).toBeCloseTo(5, 9);
    expect(skew[1].value).toBeCloseTo(90, 9);
  });
});
