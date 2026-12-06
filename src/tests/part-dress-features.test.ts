/**
 * Part Studio dress-up features and reference geometry: Fillet / Chamfer on picked edges,
 * Draft, Rib, reference planes / axes. Volumes are checked against closed forms
 * (rolling-ball spandrel r²(1 − π/4), chamfer d²/2, Pappus for a rim fillet, prismatoid
 * for a drafted block); watertightness on the T-junction-free triangulation.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import {
  regenerate, volumeOf, featureEdges, resolveRefs, syncSketchPlanes, ORIGIN_PLANES,
  type PartDoc, type SketchFeature, type PlaneFrame, type Feature,
} from '@/cad/part/features';
import { emptySketch, addPoint, addLine, addCircle, type Sketch } from '@/cad/part/sketch';
import { conformTJunctions } from '@/cad/part/advancedFeatures';
import { chainFromPick, type EdgeChain } from '@/cad/part/dressFeatures';

function polySketch(pts: [number, number][], closed: boolean): Sketch {
  let s = emptySketch('sk', 'sk');
  const ids: string[] = [];
  for (const [x, y] of pts) { const r = addPoint(s, x, y); s = r.sketch; ids.push(r.id); }
  const n = closed ? ids.length : ids.length - 1;
  for (let i = 0; i < n; i++) s = addLine(s, ids[i], ids[(i + 1) % ids.length]).sketch;
  return s;
}
const sketchF = (id: string, plane: PlaneFrame, sketch: Sketch, planeRef?: string): SketchFeature => ({ id, type: 'sketch', name: id, plane, planeLabel: id, sketch, visible: false, planeRef });
const rect = (w: number, h: number): [number, number][] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];
const near = (v: number, ref: number, tol: number) => expect(Math.abs(v - ref) / Math.abs(ref)).toBeLessThan(tol);

/** closed, consistently wound 2-manifold once CSG T-junctions are split */
function watertight(g: THREE.BufferGeometry): boolean {
  const c = conformTJunctions(g.index ? g.toNonIndexed() : g, 1e-4);
  const p = c.getAttribute('position');
  const k = (i: number) => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
  const count = new Map<string, number>();
  for (let i = 0; i < p.count; i += 3) {
    const v = [k(i), k(i + 1), k(i + 2)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    for (let j = 0; j < 3; j++) { const e = `${v[j]}|${v[(j + 1) % 3]}`; count.set(e, (count.get(e) || 0) + 1); }
  }
  for (const [e, n] of count) { const [a, b] = e.split('|'); if (n !== 1 || count.get(`${b}|${a}`) !== 1) return false; }
  return true;
}

/** 60 (X) × 40 (Y) × 30 (Z) block standing on the top plane: x ±30, y 0…40, z ±15. */
const block = (extra: Feature[] = []): PartDoc => ({
  name: 'b',
  features: [
    sketchF('s1', ORIGIN_PLANES.XZ, polySketch(rect(60, 30), true)),
    { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 40, direction: 'normal', operation: 'new' },
    ...extra,
  ],
});
/** L section (10 mm legs, 60 mm long) on the front plane, 40 mm deep (z ±20); inner corner at (10, 10). */
const lBracket = (extra: Feature[] = []): PartDoc => ({
  name: 'L',
  features: [
    sketchF('s1', ORIGIN_PLANES.XY, polySketch([[0, 0], [60, 0], [60, 10], [10, 10], [10, 60], [0, 60]], true)),
    { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 40, direction: 'symmetric', operation: 'new' },
    ...extra,
  ],
});
const topEdge: EdgeChain = { pts: [[30, 40, -15], [30, 40, 15]], closed: false };
const fillet = (kind: 'fillet' | 'chamfer', radius: number, edges: EdgeChain[]): Feature => ({ id: 'fl', type: 'fillet', name: 'fl', kind, radius, edges });

describe('Fillet and Chamfer', () => {
  it('chamfers a convex block edge: removes d²/2 × length', () => {
    const r = regenerate(block([fillet('chamfer', 5, [topEdge])]));
    expect(r.errors.fl).toBeUndefined();
    near(72000 - volumeOf(r.bodies[0].geometry), (5 * 5 / 2) * 30, 0.005);
    expect(watertight(r.bodies[0].geometry)).toBe(true);
  });

  it('rounds a convex block edge: removes r²(1 − π/4) × length', () => {
    const r = regenerate(block([fillet('fillet', 5, [topEdge])]));
    expect(r.errors.fl).toBeUndefined();
    near(72000 - volumeOf(r.bodies[0].geometry), 25 * (1 - Math.PI / 4) * 30, 0.02);
    expect(watertight(r.bodies[0].geometry)).toBe(true);
  });

  it('fills a concave edge (inner corner of an L) with material', () => {
    const base = volumeOf(regenerate(lBracket()).bodies[0].geometry);
    const r = regenerate(lBracket([fillet('fillet', 5, [{ pts: [[10, 10, -20], [10, 10, 20]], closed: false }])]));
    expect(r.errors.fl).toBeUndefined();
    near(volumeOf(r.bodies[0].geometry) - base, 25 * (1 - Math.PI / 4) * 40, 0.02);
    expect(watertight(r.bodies[0].geometry)).toBe(true);
  });

  it('picks a straight edge and a whole circular rim as tangent chains', () => {
    const body = regenerate(block()).bodies[0].geometry;
    const straight = chainFromPick(featureEdges(body, 25), new THREE.Vector3(30, 40, 2), 2);
    expect(straight).not.toBeNull();
    expect(straight!.closed).toBe(false);
    expect(straight!.pts).toHaveLength(2);

    let s = emptySketch('c', 'c');
    s = addCircle(s, { x: 0, y: 0 }, 20).sketch;
    const cyl = (extra: Feature[]): PartDoc => ({ name: 'c', features: [
      sketchF('s1', ORIGIN_PLANES.XZ, s),
      { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 30, direction: 'normal', operation: 'new' },
      ...extra,
    ] });
    const cylBody = regenerate(cyl([])).bodies[0].geometry;
    const rim = chainFromPick(featureEdges(cylBody, 25), new THREE.Vector3(20, 30, 0), 2)!;
    expect(rim.closed).toBe(true);
    expect(rim.pts.length).toBeGreaterThan(40);
    // rim fillet r = 2: Pappus, spandrel area r²(1 − π/4) at centroid radius R − 0.2234 r
    const r = regenerate(cyl([fillet('fillet', 2, [rim])]));
    expect(r.errors.fl).toBeUndefined();
    const removed = volumeOf(cylBody) - volumeOf(r.bodies[0].geometry);
    near(removed, 4 * (1 - Math.PI / 4) * 2 * Math.PI * (20 - 0.2234 * 2), 0.04);
    expect(watertight(r.bodies[0].geometry)).toBe(true);
  });

  it('reports an edge that is not on the body', () => {
    const r = regenerate(block([fillet('fillet', 5, [{ pts: [[100, 100, 0], [100, 100, 10]], closed: false }])]));
    expect(r.errors.fl).toBe('fillet-edge-missing');
    expect(volumeOf(r.bodies[0].geometry)).toBeCloseTo(72000, 0);
  });
});

describe('Draft', () => {
  it('drafts the four side faces of a block into a prismatoid', () => {
    const faces = [{ n: [1, 0, 0], d: 30 }, { n: [-1, 0, 0], d: 30 }, { n: [0, 0, 1], d: 15 }, { n: [0, 0, -1], d: 15 }] as { n: [number, number, number]; d: number }[];
    const r = regenerate(block([{ id: 'dr', type: 'draft', name: 'dr', angle: 3, neutralPlane: 'XZ', reverse: false, faces }]));
    expect(r.errors.dr).toBeUndefined();
    const t = 2 * 40 * Math.tan((3 * Math.PI) / 180);
    const A0 = 60 * 30, A1 = (60 - t) * (30 - t), Am = (60 - t / 2) * (30 - t / 2);
    near(volumeOf(r.bodies[0].geometry), (40 / 6) * (A0 + 4 * Am + A1), 1e-4);
    expect(watertight(r.bodies[0].geometry)).toBe(true);
    r.bodies[0].geometry.computeBoundingBox();
    expect(r.bodies[0].geometry.boundingBox!.max.x).toBeCloseTo(30, 4); // hinge stays on the neutral plane
  });

  it('rejects a face parallel to the neutral plane', () => {
    const r = regenerate(block([{ id: 'dr', type: 'draft', name: 'dr', angle: 3, neutralPlane: 'XZ', reverse: false, faces: [{ n: [0, 1, 0], d: 40 }] }]));
    expect(r.errors.dr).toBe('draft-face');
  });
});

describe('Rib', () => {
  it('fills the triangle between an open line and the inner corner of an L', () => {
    const base = volumeOf(regenerate(lBracket()).bodies[0].geometry);
    const r = regenerate(lBracket([
      sketchF('rs', ORIGIN_PLANES.XY, polySketch([[10, 60], [60, 10]], false)),
      { id: 'rb', type: 'rib', name: 'rb', sketchId: 'rs', thickness: 4, flip: false },
    ]));
    expect(r.errors.rb).toBeUndefined();
    expect(r.bodies).toHaveLength(1);
    near(volumeOf(r.bodies[0].geometry) - base, (50 * 50) / 2 * 4, 0.02);
  });

  it('needs an open sketch', () => {
    const r = regenerate(lBracket([
      sketchF('rs', ORIGIN_PLANES.XY, polySketch(rect(5, 5), true)),
      { id: 'rb', type: 'rib', name: 'rb', sketchId: 'rs', thickness: 4, flip: false },
    ]));
    expect(r.errors.rb).toBe('rib-sketch');
  });
});

describe('Reference geometry', () => {
  const refPlane = (over: Partial<Extract<Feature, { type: 'refPlane' }>>): Feature => ({ id: 'rp', type: 'refPlane', name: 'rp', base: 'XZ', mode: 'offset', offset: 25, angle: 0, axis: 'x', ...over });

  it('offsets a plane and sketches on it associatively', () => {
    const doc = (offset: number): PartDoc => syncSketchPlanes({ name: 'r', features: [
      refPlane({ offset }),
      sketchF('s1', ORIGIN_PLANES.XZ, polySketch(rect(10, 10), true), 'rp'),
      { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 10, direction: 'normal', operation: 'new' },
    ] });
    for (const off of [25, 32]) {
      const d = doc(off);
      expect((d.features[1] as SketchFeature).plane.origin[1]).toBeCloseTo(off, 6);
      const g = regenerate(d).bodies[0].geometry;
      g.computeBoundingBox();
      expect(g.boundingBox!.min.y).toBeCloseTo(off, 4);
      expect(g.boundingBox!.max.y).toBeCloseTo(off + 10, 4);
    }
  });

  it('turns a plane about its own axis and about a reference axis; intersects planes into an axis', () => {
    const { refs, errors } = resolveRefs({ name: 'r', features: [
      refPlane({ id: 'p1', base: 'XY', mode: 'angle', angle: 90, axis: 'x', offset: 0 }),
      { id: 'ax', type: 'refAxis', name: 'ax', mode: 'planes', originAxis: 'X', planeA: 'XY', planeB: 'YZ', p1: [0, 0, 0], p2: [0, 0, 0] },
      refPlane({ id: 'p2', base: 'YZ', mode: 'angle', angle: 45, axis: 'ax', offset: 0 }),
      { id: 'pt', type: 'refPoint', name: 'pt', p: [1, 2, 3] },
    ] });
    expect(errors).toEqual({});
    const p1 = refs.p1 as Extract<typeof refs[string], { kind: 'plane' }>;
    expect(p1.frame.normal[1]).toBeCloseTo(-1, 6); // front plane normal +Z turned 90° about +X → −Y
    const ax = refs.ax as Extract<typeof refs[string], { kind: 'axis' }>;
    expect(Math.abs(ax.d[1])).toBeCloseTo(1, 6); // XY ∩ YZ = the Y axis
    const p2 = refs.p2 as Extract<typeof refs[string], { kind: 'plane' }>;
    expect(Math.abs(p2.frame.normal[0])).toBeCloseTo(Math.SQRT1_2, 5);
    expect(Math.abs(p2.frame.normal[2])).toBeCloseTo(Math.SQRT1_2, 5);
    expect(refs.pt).toEqual({ kind: 'point', p: [1, 2, 3] });
  });

  it('reports a missing base plane and parallel planes', () => {
    const { errors } = resolveRefs({ name: 'r', features: [
      refPlane({ id: 'p1', base: 'nope' }),
      { id: 'ax', type: 'refAxis', name: 'ax', mode: 'planes', originAxis: 'X', planeA: 'XY', planeB: 'XY', p1: [0, 0, 0], p2: [0, 0, 0] },
    ] });
    expect(errors).toEqual({ p1: 'ref-base', ax: 'ref-parallel' });
  });
});
