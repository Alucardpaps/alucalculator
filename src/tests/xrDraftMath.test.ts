import { describe, it, expect } from 'vitest';
import { uvToMm, mmToUv, snapPoint, fitView, primDistance, nearestEntity, keyPointsOf, dimensionTextPoint, type BoardView } from '@/design-studio/xr/xrDraftMath';

const view: BoardView = { cx: 0, cy: 0, widthM: 1.2, heightM: 0.8, scale: 1 };

describe('board transform', () => {
  it('maps UV to mm at 1:1 and 1:5, and back', () => {
    expect(uvToMm(0.5, 0.5, view)).toEqual({ x: 0, y: 0 });
    expect(uvToMm(1, 1, view)).toEqual({ x: 600, y: 400 });
    expect(uvToMm(0, 0, { ...view, scale: 5, cx: 100 })).toEqual({ x: 100 - 3000, y: -2000 });
    const p = mmToUv({ x: 123, y: -45 }, { ...view, cx: 10, cy: 20, scale: 2 });
    const back = uvToMm(p.x, p.y, { ...view, cx: 10, cy: 20, scale: 2 });
    expect(back.x).toBeCloseTo(123, 9);
    expect(back.y).toBeCloseTo(-45, 9);
  });
});

describe('snapping and fit', () => {
  it('snaps to grid (5 mm × scale) unless an existing point is near', () => {
    expect(snapPoint({ x: 12.4, y: -7.6 }, 1)).toEqual({ x: 10, y: -10 });
    expect(snapPoint({ x: 12.4, y: -2 }, 5)).toEqual({ x: 0, y: 0 });
    expect(snapPoint({ x: 12.4, y: -7.6 }, 1, [{ x: 13, y: -6 }])).toEqual({ x: 13, y: -6 });
  });
  it('fits extents with the smallest scale that shows them', () => {
    expect(fitView([], 1.2, 0.8, [1, 2, 5])).toEqual({ cx: 0, cy: 0, scaleIdx: 0 });
    expect(fitView([{ minX: -50, minY: -30, maxX: 50, maxY: 30 }], 1.2, 0.8, [1, 2, 5]).scaleIdx).toBe(0);
    const f = fitView([{ minX: 0, minY: 0, maxX: 2000, maxY: 500 }], 1.2, 0.8, [1, 2, 5]);
    expect(f.scaleIdx).toBe(1);
    expect(f.cx).toBe(1000);
  });
});

describe('erase hit-test', () => {
  const line = { kind: 'line', a: { x: 0, y: 0 }, b: { x: 100, y: 0 } };
  const circle = { kind: 'circle', c: { x: 0, y: 0 }, r: 50 };
  const arc = { kind: 'arc', c: { x: 0, y: 0 }, r: 50, start: 0, end: Math.PI / 2 };
  it('distances to line, circle and arc (inside / outside the sweep)', () => {
    expect(primDistance({ x: 50, y: 3 }, line)).toBeCloseTo(3, 9);
    expect(primDistance({ x: 0, y: 47 }, circle)).toBeCloseTo(3, 9);
    expect(primDistance({ x: 0, y: 52 }, arc)).toBeCloseTo(2, 9);
    expect(primDistance({ x: -52, y: 0 }, arc)).toBeGreaterThan(50);
  });
  it('picks the nearest entity within tolerance', () => {
    expect(nearestEntity({ x: 80, y: 2 }, [[circle], [line]], 5)).toBe(1);
    expect(nearestEntity({ x: 50, y: 2 }, [[circle], [line]], 5)).toBe(0); // on the r=50 circle
    expect(nearestEntity({ x: 500, y: 500 }, [[circle], [line]], 5)).toBe(-1);
    expect(keyPointsOf([line as never])).toEqual([{ x: 0, y: 0 }, { x: 100, y: 0 }]);
  });
  it('dimension text sits perpendicular to the measured line', () => {
    expect(dimensionTextPoint({ x: 0, y: 0 }, { x: 100, y: 0 }, 10)).toEqual({ x: 50, y: 10 });
  });
});
