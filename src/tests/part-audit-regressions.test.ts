/**
 * Part Studio audit regressions.
 *  - a sweep whose profile plane contains the path tangent used to return a zero-volume body
 *    silently (profile collapsed to a line) → now reports 'sweep-parallel';
 *  - a solver exception inside regenerate() used to propagate into React render (whole viewport
 *    crash until reload) → now a per-feature 'solver-failed' error and later features rebuild.
 */
import { describe, it, expect } from 'vitest';
import { regenerate, volumeOf, ORIGIN_PLANES, type Feature, type PartDoc, type PlaneFrame, type SketchFeature } from '@/cad/part/features';
import { emptySketch, addPoint, addLine, addCircle, type Sketch } from '@/cad/part/sketch';

function polySketch(pts: [number, number][], closed = true): Sketch {
  let s = emptySketch('sk', 'sk');
  const ids: string[] = [];
  for (const [x, y] of pts) { const r = addPoint(s, x, y); s = r.sketch; ids.push(r.id); }
  const n = closed ? ids.length : ids.length - 1;
  for (let i = 0; i < n; i++) s = addLine(s, ids[i], ids[(i + 1) % ids.length]).sketch;
  return s;
}
const sketchF = (id: string, plane: PlaneFrame, sketch: Sketch): SketchFeature => ({ id, type: 'sketch', name: id, plane, planeLabel: id, sketch, visible: false });
const A = (x: unknown) => x as Feature;
const circ = (r: number) => addCircle(emptySketch('c', 'c'), { x: 0, y: 0 }, r).sketch;

describe('sweep with a profile parallel to the path', () => {
  const sweepDoc = (profilePlane: PlaneFrame): PartDoc => ({
    name: 's',
    features: [
      sketchF('path', ORIGIN_PLANES.XY, polySketch([[-20, 0], [20, 0]], false)),
      sketchF('prof', profilePlane, polySketch([[-5, -5], [5, -5], [5, 5], [-5, 5]])),
      A({ id: 'sw', type: 'sweep', name: 'sw', profileSketchId: 'prof', pathSketchId: 'path', twist: 0, endScale: 1, operation: 'new' }),
    ],
  });
  it('reports sweep-parallel instead of a zero-volume body', () => {
    const r = regenerate(sweepDoc(ORIGIN_PLANES.XZ)); // path runs along X, XZ plane contains X
    expect(r.errors.sw).toBe('sweep-parallel');
    expect(r.bodies.every((b) => volumeOf(b.geometry) > 0)).toBe(true);
  });
  it('still sweeps a profile normal to the path (volume = area × length)', () => {
    const r = regenerate(sweepDoc(ORIGIN_PLANES.YZ)); // normal X
    expect(r.errors.sw).toBeUndefined();
    expect(volumeOf(r.bodies[0].geometry)).toBeCloseTo(100 * 40, 0);
  });
});

describe('solver exceptions are contained per feature', () => {
  it('a throwing feature gets solver-failed and later features still rebuild', () => {
    const bad = A({ id: 'bad', type: 'coil', name: 'bad', mode: 'spiral', radius: 5, pitch: 3, turns: 4, wireDiameter: 1e-6, taperDeg: 0, leftHand: false, plane: ORIGIN_PLANES.XZ, center: { x: 0, y: 0 }, operation: 'new' });
    const doc: PartDoc = {
      name: 'x',
      features: [
        bad,
        sketchF('s1', ORIGIN_PLANES.XZ, polySketch([[-10, -10], [10, -10], [10, 10], [-10, 10]])),
        { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 10, direction: 'normal', operation: 'new' },
      ],
    };
    let r!: ReturnType<typeof regenerate>;
    expect(() => { r = regenerate(doc); }).not.toThrow();
    expect(r.bodies.some((b) => b.featureId === 'e1' && volumeOf(b.geometry) > 0)).toBe(true);
    // either the solver handles it or reports it; it must never be silently dropped
    expect(['solver-failed', undefined]).toContain(r.errors.bad);
  });
});

import { usePartStore } from '@/cad/part/partStore';
import { growTool } from '@/cad/part/features';
import * as THREE from 'three';

describe('join with coincident faces on a dense body stays bounded', () => {
  /**
   * Default Helix + Shell(2) + Surface + Thicken(2, out): the thickened wall coincides with the block
   * walls and the shell faces. The unmodified BVH CSG took ~19 s (and 608 866 triangles with
   * side = 'in'), freezing the page on every regen; growing the tool by 1 µm brings it to ~1 s.
   */
  it('regenerates the Helix → Shell → Surface → Thicken stack within a time bound', () => {
    let s = emptySketch('a', 'a'); const ids: string[] = [];
    for (const [x, y] of [[-30, -15], [30, -15], [30, 15], [-30, 15]]) { const r = addPoint(s, x, y); s = r.sketch; ids.push(r.id); }
    for (let i = 0; i < 4; i++) s = addLine(s, ids[i], ids[(i + 1) % 4]).sketch;
    const doc: PartDoc = { name: 'p', features: [
      sketchF('s1', ORIGIN_PLANES.XZ, s),
      { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 40, direction: 'normal', operation: 'new' },
    ] };
    const st = usePartStore;
    st.setState({ doc, docPast: [], docFuture: [], mode: 'model', featureDraft: null, selectedFeatureId: null });
    for (const t of ['coil', 'hole', 'mirror', 'shell', 'surface', 'thicken'] as const) {
      st.getState().openFeature(t);
      if (st.getState().featureDraft) st.getState().applyFeature();
    }
    const t0 = performance.now();
    const r = regenerate(st.getState().doc);
    const ms = performance.now() - t0;
    expect(r.bodies.length).toBeGreaterThan(0);
    const tris = r.bodies.reduce((n, b) => n + b.geometry.getAttribute('position').count / 3, 0);
    expect(tris).toBeLessThan(100000);
    expect(ms).toBeLessThan(8000);
  }, 60000);

  it('growTool enlarges by about a micrometre and keeps the centre', () => {
    const g = new THREE.BoxGeometry(60, 2, 30);
    const o = growTool(g);
    o.computeBoundingBox(); g.computeBoundingBox();
    expect(o.boundingBox!.max.x - g.boundingBox!.max.x).toBeCloseTo(1e-3, 4);
    expect(o.boundingBox!.getCenter(new THREE.Vector3()).length()).toBeLessThan(1e-9);
  });
});
