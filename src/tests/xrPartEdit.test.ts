/**
 * VR Part Studio parameter editing (src/design-studio/xr/xrPartEdit.ts) through the real kernel.
 * Heuristic Tier for the UI mapping; the geometry check uses the Part Studio kernel (regenerate).
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { ORIGIN_PLANES, regenerate, volumeOf, type PartDoc } from '../cad/part/features';
import { emptySketch } from '../cad/part/sketch';
import { applyParam, clampParam, editableParams, stepParam } from '../design-studio/xr/xrPartEdit';

/** 40 × 20 mm rectangle sketch, extruded 10 mm, with a 6 mm through hole. */
function boxDoc(): PartDoc {
  const sk = emptySketch('sk1', 'Sketch 1');
  const pts: [string, number, number][] = [['p1', -20, -10], ['p2', 20, -10], ['p3', 20, 10], ['p4', -20, 10]];
  for (const [id, x, y] of pts) sk.points[id] = { id, x, y };
  pts.forEach(([id], i) => sk.entities.push({ id: `l${i}`, type: 'line', p1: id, p2: pts[(i + 1) % 4][0] }));
  return {
    name: 'Block',
    features: [
      { id: 's1', type: 'sketch', name: 'Sketch 1', plane: ORIGIN_PLANES.XY, planeLabel: 'XY', sketch: sk, visible: false },
      { id: 'e1', type: 'extrude', name: 'Extrude 1', sketchId: 's1', regionKeys: [], distance: 10, direction: 'normal', operation: 'new' },
      { id: 'h1', type: 'hole', name: 'Hole 1', holeType: 'simple', standardSize: 'Custom', diameter: 6, depth: 10, isThroughAll: true, plane: { origin: [0, 0, 10], normal: [0, 0, 1], xDir: [1, 0, 0] }, center: { x: 0, y: 0 } },
    ],
  } as PartDoc;
}

const vol = (doc: PartDoc) => {
  const r = regenerate(doc);
  return r.bodies.reduce((a, b) => a + volumeOf(b.geometry), 0);
};

describe('editableParams', () => {
  it('lists extrude depth and hole Ø in tree order; a through-all hole has no depth', () => {
    const ps = editableParams(boxDoc());
    expect(ps.map((p) => `${p.featureId}.${p.key}`)).toEqual(['e1.distance', 'h1.diameter']);
  });

  it('skips suppressed features', () => {
    const d = boxDoc();
    (d.features[2] as { suppressed?: boolean }).suppressed = true;
    expect(editableParams(d).map((p) => p.featureId)).toEqual(['e1']);
  });
});

describe('applyParam', () => {
  it('returns a new doc and never mutates the input', () => {
    const d = boxDoc();
    const n = applyParam(d, 'e1', 'distance', 25);
    expect(n).not.toBe(d);
    expect((d.features[1] as { distance: number }).distance).toBe(10);
    expect((n.features[1] as { distance: number }).distance).toBe(25);
    expect(n.features[0]).toBe(d.features[0]); // untouched features are shared
  });

  it('clamps, rounds counts and ignores unknown / non-editable keys', () => {
    const d = boxDoc();
    expect((applyParam(d, 'e1', 'distance', -5).features[1] as { distance: number }).distance).toBe(0.1);
    expect(applyParam(d, 'e1', 'operation', 1)).toBe(d);
    expect(applyParam(d, 'nope', 'distance', 3)).toBe(d);
    expect(clampParam({ min: 1, max: 100, integer: true }, 4.6)).toBe(5);
  });

  it('stepper: fine and coarse steps', () => {
    const p = editableParams(boxDoc())[0];
    expect(stepParam(p, 1)).toBe(11);
    expect(stepParam(p, -1, true)).toBe(0.1);
  });
});

describe('rebuild through the Part Studio kernel', () => {
  it('a deeper extrude and a larger hole change the solid volume as expected', () => {
    const d = boxDoc();
    const v0 = vol(d);
    // 40 × 20 × 10 minus a Ø6 × 10 hole (faceted)
    expect(v0).toBeGreaterThan(8000 - Math.PI * 9 * 10 - 30);
    expect(v0).toBeLessThan(8000 - Math.PI * 9 * 10 + 30);
    const deeper = applyParam(d, 'e1', 'distance', 20);
    expect(vol(deeper) / v0).toBeGreaterThan(1.9);
    const bigger = applyParam(d, 'h1', 'diameter', 10);
    expect(v0 - vol(bigger)).toBeGreaterThan(Math.PI * (25 - 9) * 10 - 30);
    expect(new THREE.Box3().setFromBufferAttribute(regenerate(deeper).bodies[0].geometry.getAttribute('position') as THREE.BufferAttribute).getSize(new THREE.Vector3()).z).toBeCloseTo(20, 3);
  });
});
