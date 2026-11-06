/**
 * Frames are rounded to 1e-6 by design, so comparisons use 5–6 decimals.
 * Reference geometry from references: exact plane normal / origin for each constraint
 * combination (offset, parallel-through-point, mid-plane, 3 points, line + point, two
 * lines, normal-to-curve, at angle, tangent to a cylinder), axes and points from
 * references, picking on a body, and re-binding after an upstream edit.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { regenerate, featureEdges, ORIGIN_PLANES, type Feature, type PartDoc, type PlaneFrame, type SketchFeature } from '@/cad/part/features';
import { emptySketch, addPoint, addLine, addCircle, type Sketch } from '@/cad/part/sketch';
import { solvePlane, solveAxis, solvePoint, classifyAt, type RefEntity, type Frame, type V3 } from '@/cad/part/refGeometry';

const P = (p: V3): RefEntity => ({ kind: 'point', p });
const L = (p: V3, d: V3, a?: V3, b?: V3): RefEntity => ({ kind: 'line', p, d, a, b });
const PL = (origin: V3, normal: V3, xDir: V3 = [1, 0, 0]): RefEntity => ({ kind: 'plane', frame: { origin, normal, xDir } });
const CYL = (p: V3, d: V3, r: number): RefEntity => ({ kind: 'cylinder', p, d, r });
const opts = { offset: 0, angle: 0, flip: false };
const nOf = (f: Frame | null) => new THREE.Vector3(...f!.normal);
const dist = (f: Frame | null, q: V3) => nOf(f).dot(new THREE.Vector3(...q).sub(new THREE.Vector3(...f!.origin)));
const parallel = (f: Frame | null, n: V3) => expect(Math.abs(nOf(f).dot(new THREE.Vector3(...n).normalize()))).toBeCloseTo(1, 5);

describe('Plane from references', () => {
  it('offset from a plane, both sides', () => {
    const a = solvePlane([{ ent: PL([0, 0, 0], [0, 0, 1]), c: 'offset' }], { ...opts, offset: 15 });
    expect(a.status).toBe('full');
    expect(a.frame!.origin[2]).toBeCloseTo(15, 6);
    parallel(a.frame, [0, 0, 1]);
    expect(solvePlane([{ ent: PL([0, 0, 0], [0, 0, 1]), c: 'offset' }], { ...opts, offset: 15, flip: true }).frame!.origin[2]).toBeCloseTo(-15, 6);
  });

  it('parallel to a plane through a point', () => {
    const r = solvePlane([{ ent: PL([0, 0, 0], [0, 1, 0]), c: 'parallel' }, { ent: P([5, 6, 7]), c: 'coincident' }], opts);
    parallel(r.frame, [0, 1, 0]);
    expect(dist(r.frame, [0, 6, 0])).toBeCloseTo(0, 5);
  });

  it('mid-plane between two parallel faces', () => {
    const r = solvePlane([{ ent: PL([0, 0, 0], [0, 0, 1]), c: 'mid' }, { ent: PL([3, 4, 10], [0, 0, -1]), c: 'mid' }], opts);
    expect(r.status).toBe('full');
    parallel(r.frame, [0, 0, 1]);
    expect(dist(r.frame, [0, 0, 5])).toBeCloseTo(0, 5);
    expect(solvePlane([{ ent: PL([0, 0, 0], [0, 0, 1]), c: 'mid' }, { ent: PL([0, 0, 10], [1, 0, 0]), c: 'mid' }], opts).status).toBe('over');
  });

  it('through three points (collinear points are over-defined)', () => {
    const r = solvePlane([{ ent: P([0, 0, 2]), c: 'coincident' }, { ent: P([4, 0, 2]), c: 'coincident' }, { ent: P([0, 3, 2]), c: 'coincident' }], opts);
    parallel(r.frame, [0, 0, 1]);
    expect(r.frame!.origin[2]).toBeCloseTo(2, 6);
    expect(solvePlane([{ ent: P([0, 0, 0]), c: 'coincident' }, { ent: P([1, 0, 0]), c: 'coincident' }, { ent: P([2, 0, 0]), c: 'coincident' }], opts).status).toBe('over');
  });

  it('through a line and a point, and through two parallel lines', () => {
    const r = solvePlane([{ ent: L([0, 0, 0], [1, 0, 0]), c: 'coincident' }, { ent: P([3, 0, 5]), c: 'coincident' }], opts);
    parallel(r.frame, [0, 1, 0]);
    const r2 = solvePlane([{ ent: L([0, 0, 0], [1, 0, 0]), c: 'coincident' }, { ent: L([0, 2, 2], [1, 0, 0]), c: 'coincident' }], opts);
    parallel(r2.frame, [0, -1, 1]);
    expect(dist(r2.frame, [9, 1, 1])).toBeCloseTo(0, 5);
  });

  it('normal to a curve at a point (sweep profile plane)', () => {
    const arc: RefEntity = { kind: 'curve', pts: Array.from({ length: 33 }, (_, i) => { const a = (i / 32) * (Math.PI / 2); return [10 * Math.cos(a), 10 * Math.sin(a), 0] as V3; }), closed: false };
    const q: V3 = [10 * Math.cos(Math.PI / 4), 10 * Math.sin(Math.PI / 4), 0];
    const r = solvePlane([{ ent: arc, c: 'perpendicular' }, { ent: P(q), c: 'coincident' }], opts);
    expect(r.status).toBe('full');
    parallel(r.frame, [-1, 1, 0]);
    expect(dist(r.frame, q)).toBeCloseTo(0, 5);
    // a straight edge: plane normal to it through a point on it
    const r2 = solvePlane([{ ent: L([0, 0, 0], [0, 0, 1]), c: 'perpendicular' }, { ent: P([0, 0, 7]), c: 'coincident' }], opts);
    parallel(r2.frame, [0, 0, 1]);
    expect(r2.frame!.origin[2]).toBeCloseTo(7, 6);
  });

  it('at an angle to a plane about a line in it', () => {
    const r = solvePlane([{ ent: PL([0, 0, 0], [0, 0, 1]), c: 'angle' }, { ent: L([0, 0, 0], [1, 0, 0]), c: 'coincident' }], { ...opts, angle: 30 });
    const n = nOf(r.frame);
    expect(Math.abs(n.dot(new THREE.Vector3(0, 0, 1)))).toBeCloseTo(Math.cos(Math.PI / 6), 5);
    expect(n.x).toBeCloseTo(0, 5);
  });

  it('tangent to a cylinder: through an outside point, parallel to a plane, at an angle', () => {
    const cyl = CYL([0, 0, 0], [0, 0, 1], 10);
    const t = solvePlane([{ ent: cyl, c: 'tangent' }, { ent: P([20, 0, 3]), c: 'coincident' }], opts);
    expect(t.status).toBe('full');
    expect(Math.abs(dist(t.frame, [0, 0, 0]))).toBeCloseTo(10, 4); // distance axis → plane = r
    expect(dist(t.frame, [20, 0, 3])).toBeCloseTo(0, 4);
    expect(Math.abs(nOf(t.frame).x)).toBeCloseTo(0.5, 6); // cos 60°: tangent from 2r away
    const p = solvePlane([{ ent: cyl, c: 'tangent' }, { ent: PL([0, 0, 0], [1, 0, 0]), c: 'parallel' }], opts);
    parallel(p.frame, [1, 0, 0]);
    expect(p.frame!.origin[0]).toBeCloseTo(10, 6);
    const a = solvePlane([{ ent: cyl, c: 'coincident' }, { ent: PL([0, 0, 0], [0, 1, 0]), c: 'angle' }], { ...opts, angle: 90 });
    parallel(a.frame, [1, 0, 0]);
    expect(dist(a.frame, [0, 0, 0])).toBeCloseTo(0, 5);
    // a point inside the cylinder has no tangent plane
    expect(solvePlane([{ ent: cyl, c: 'tangent' }, { ent: P([2, 0, 0]), c: 'coincident' }], opts).status).toBe('over');
  });

  it('reports under- and over-defined combinations', () => {
    expect(solvePlane([{ ent: P([0, 0, 0]), c: 'coincident' }], opts).status).toBe('under');
    expect(solvePlane([{ ent: PL([0, 0, 0], [0, 0, 1]), c: 'parallel' }], opts).status).toBe('under');
    expect(solvePlane([{ ent: PL([0, 0, 0], [0, 0, 1]), c: 'parallel' }, { ent: L([0, 0, 0], [0, 0, 1]), c: 'coincident' }], opts).status).toBe('over');
  });
});

describe('Axis and point from references', () => {
  it('axis: two planes, two points, cylinder, point + plane', () => {
    const a = solveAxis([PL([0, 0, 5], [0, 0, 1]), PL([3, 0, 0], [1, 0, 0])]);
    expect(Math.abs(a.d![1])).toBeCloseTo(1, 9);
    expect(a.p![0]).toBeCloseTo(3, 6);
    expect(a.p![2]).toBeCloseTo(5, 6);
    expect(solveAxis([P([0, 0, 0]), P([0, 0, 0])]).status).toBe('over');
    expect(solveAxis([P([1, 1, 1]), P([1, 1, 4])]).d).toEqual([0, 0, 1]);
    expect(solveAxis([CYL([2, 0, 0], [0, 1, 0], 4)]).p).toEqual([2, 0, 0]);
    expect(solveAxis([P([1, 2, 3]), PL([0, 0, 0], [0, 1, 0])])).toEqual({ p: [1, 2, 3], d: [0, 1, 0], status: 'full' });
  });

  it('point: edge × plane, projection, along an edge, circle centre, face centroid', () => {
    expect(solvePoint([L([0, 0, -5], [0, 0, 1]), PL([0, 0, 2], [0, 0, 1])], { along: 0.5, alongMm: false }).p).toEqual([0, 0, 2]);
    expect(solvePoint([P([1, 2, 3]), PL([0, 0, 0], [0, 0, 1])], { along: 0.5, alongMm: false }).p).toEqual([1, 2, 0]);
    const edge = L([0, 0, 0], [1, 0, 0], [0, 0, 0], [40, 0, 0]);
    expect(solvePoint([edge], { along: 0.5, alongMm: false }).p).toEqual([20, 0, 0]); // midpoint
    expect(solvePoint([edge], { along: 12, alongMm: true }).p).toEqual([12, 0, 0]);
    expect(solvePoint([{ kind: 'circle', c: [1, 2, 3], n: [0, 0, 1], r: 4 }], { along: 0, alongMm: false }).p).toEqual([1, 2, 3]);
    expect(solvePoint([{ kind: 'plane', frame: { origin: [0, 0, 0], normal: [0, 0, 1], xDir: [1, 0, 0] }, centroid: [5, 5, 0] }], { along: 0, alongMm: false }).p).toEqual([5, 5, 0]);
  });
});

function polySketch(pts: [number, number][]): Sketch {
  let s = emptySketch('sk', 'sk');
  const ids: string[] = [];
  for (const [x, y] of pts) { const r = addPoint(s, x, y); s = r.sketch; ids.push(r.id); }
  for (let i = 0; i < ids.length; i++) s = addLine(s, ids[i], ids[(i + 1) % ids.length]).sketch;
  return s;
}
const sketchF = (id: string, plane: PlaneFrame, sketch: Sketch, planeRef?: string): SketchFeature => ({ id, type: 'sketch', name: id, plane, planeLabel: id, sketch, visible: false, planeRef });
const block = (h: number, extra: Feature[] = []): PartDoc => ({ name: 'b', features: [
  sketchF('s1', ORIGIN_PLANES.XZ, polySketch([[-30, -15], [30, -15], [30, 15], [-30, 15]])),
  { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: h, direction: 'normal', operation: 'new' },
  ...extra,
] });

describe('Picking references on a body', () => {
  it('classifies a corner, an edge, a planar face (centroid) and a cylinder / its rim', () => {
    const g = regenerate(block(40)).bodies[0].geometry;
    const e = featureEdges(g, 25);
    expect(classifyAt(g, e, new THREE.Vector3(30, 40, 15.2))!.ent).toMatchObject({ kind: 'point', p: [30, 40, 15] });
    const edge = classifyAt(g, e, new THREE.Vector3(30, 40, 3))!.ent as Extract<RefEntity, { kind: 'line' }>;
    expect(edge.kind).toBe('line');
    expect(Math.abs(edge.d[2])).toBeCloseTo(1, 9);
    const face = classifyAt(g, e, new THREE.Vector3(5, 40, 2))!;
    expect(face.ent.kind).toBe('plane');
    expect((face.ent as Extract<RefEntity, { kind: 'plane' }>).centroid).toEqual([0, 40, 0]);
    expect(face.glow.length).toBeGreaterThan(0);

    let s = emptySketch('c', 'c');
    s = addCircle(s, { x: 0, y: 0 }, 20).sketch;
    const cyl = regenerate({ name: 'c', features: [sketchF('s1', ORIGIN_PLANES.XZ, s), { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 30, direction: 'normal', operation: 'new' }] }).bodies[0].geometry;
    const ce = featureEdges(cyl, 25);
    const side = classifyAt(cyl, ce, new THREE.Vector3(0, 15, 20))!.ent as Extract<RefEntity, { kind: 'cylinder' }>;
    expect(side.kind).toBe('cylinder');
    expect(side.r).toBeCloseTo(20, 1);
    expect(Math.abs(side.d[1])).toBeCloseTo(1, 4);
    const rim = classifyAt(cyl, ce, new THREE.Vector3(20, 30, 0.3))!.ent as Extract<RefEntity, { kind: 'circle' }>;
    expect(rim.kind).toBe('circle');
    expect(rim.r).toBeCloseTo(20, 1);
    expect(rim.c[1]).toBeCloseTo(30, 6);
  });

  it('a plane offset from a picked face follows that face when the extrude changes', () => {
    const ref: Feature = { id: 'rp', type: 'refPlane', name: 'rp', base: 'XY', mode: 'refs', offset: 5, angle: 0, axis: 'x',
      refs: [{ ent: { kind: 'plane', frame: { origin: [0, 40, 0], normal: [0, 1, 0], xDir: [1, 0, 0] }, centroid: [0, 40, 0], pick: { hint: [5, 40, 2], as: 'face' } }, c: 'offset' }] };
    const on: Feature[] = [
      ref,
      sketchF('s2', ORIGIN_PLANES.XZ, polySketch([[-5, -5], [5, -5], [5, 5], [-5, 5]]), 'rp'),
      { id: 'e2', type: 'extrude', name: 'e2', sketchId: 's2', regionKeys: [], distance: 10, direction: 'normal', operation: 'new' },
    ];
    for (const h of [40, 52]) {
      const r = regenerate(block(h, on));
      expect(r.errors.rp).toBeUndefined();
      expect((r.refs.rp as { frame: Frame }).frame.origin[1]).toBeCloseTo(h + 5, 6);
      const g = r.bodies.find((b) => b.featureId === 'e2')!.geometry;
      g.computeBoundingBox();
      expect(g.boundingBox!.min.y).toBeCloseTo(h + 5, 4); // the sketch on it moved too
    }
  });
});
