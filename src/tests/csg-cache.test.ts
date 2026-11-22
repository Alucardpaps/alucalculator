/**
 * CSG result cache (src/design-studio/csgCache.ts): unchanged inputs must not re-run the boolean,
 * changed inputs must, and callers must get independent geometries (R3F disposes props on unmount).
 * Heuristic Tier: memoisation regression test — cached output equals the uncached evaluation.
 */
import { describe, it, expect, beforeEach } from 'vitest';
import { applyCSGHolesAndCuts, createRawBaseShapeGeometry } from '../design-studio/geometryFactory';
import { clearCsgCache, csgStats, geometryFingerprint } from '../design-studio/csgCache';
import type { DesignPart } from '../design-studio/designStore';
import type { HoleItem } from '../design-studio/holeStandards';

const plate: DesignPart = {
  id: 'csg-cache-plate',
  kind: 'box',
  name: 'Plate',
  color: '#9aa8b6',
  visible: true,
  locked: false,
  parentId: null,
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 },
  scale: { x: 1, y: 1, z: 1 },
  params: { width: 80, height: 10, depth: 40 },
  holes: [],
  cuts: [],
} as DesignPart;

const hole = (x: number): HoleItem => ({ id: 'h1', size: 'M8', type: 'clearance', face: 'top', x, y: 0, isThroughAll: true });

describe('CSG result cache', () => {
  beforeEach(() => {
    clearCsgCache();
    csgStats.evaluations = 0;
    csgStats.hits = 0;
  });

  it('evaluates once for repeated identical requests and returns equal, independent geometries', () => {
    const a = applyCSGHolesAndCuts(createRawBaseShapeGeometry(plate), plate, [hole(0)], []);
    const b = applyCSGHolesAndCuts(createRawBaseShapeGeometry(plate), plate, [hole(0)], []);
    const c = applyCSGHolesAndCuts(createRawBaseShapeGeometry(plate), plate, [hole(0)], []);
    expect(csgStats.evaluations).toBe(1);
    expect(csgStats.hits).toBe(2);
    expect(a).not.toBe(b);
    expect(geometryFingerprint(a)).toBe(geometryFingerprint(b));
    // a caller disposing / mutating its copy leaves the others intact
    a.dispose();
    (b.getAttribute('position').array as Float32Array)[0] += 100;
    expect(geometryFingerprint(c)).toBe(geometryFingerprint(applyCSGHolesAndCuts(createRawBaseShapeGeometry(plate), plate, [hole(0)], [])));
  });

  it('re-evaluates when the feature or the base geometry changes', () => {
    applyCSGHolesAndCuts(createRawBaseShapeGeometry(plate), plate, [hole(0)], []);
    applyCSGHolesAndCuts(createRawBaseShapeGeometry(plate), plate, [hole(15)], []);
    const wider = { ...plate, params: { ...plate.params, width: 90 } } as DesignPart;
    applyCSGHolesAndCuts(createRawBaseShapeGeometry(wider), wider, [hole(0)], []);
    expect(csgStats.evaluations).toBe(3);
    expect(csgStats.hits).toBe(0);
  });

  it('the cut result still differs from the base (a real hole was drilled)', () => {
    const base = createRawBaseShapeGeometry(plate);
    const baseCount = base.getAttribute('position').count;
    const out = applyCSGHolesAndCuts(base, plate, [hole(0)], []);
    expect(out.getAttribute('position').count).toBeGreaterThan(baseCount);
  });
});
