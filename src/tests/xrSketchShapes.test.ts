import { describe, it, expect } from 'vitest';
import { boxPoints, lineEnd, shapeIsStroke, stabilize } from '@/design-studio/xr/xrSketchShapes';

describe('VR sketch wall shapes', () => {
  it('stabiliser moves part of the way', () => {
    expect(stabilize({ x: 0, y: 0 }, { x: 10, y: 20 }, 0.5)).toEqual({ x: 5, y: 10 });
  });
  it('line end locks to 15° steps near them only', () => {
    const e = lineEnd({ x: 0, y: 0 }, { x: 100, y: 4 });
    expect(e.y).toBe(0);
    expect(e.x).toBeCloseTo(Math.hypot(100, 4));
    expect(lineEnd({ x: 0, y: 0 }, { x: 100, y: 40 })).toEqual({ x: 100, y: 40 }); // 21.8°: free
  });
  it('box polyline and tap filter', () => {
    expect(boxPoints({ x: 0, y: 0 }, { x: 2, y: 3 })).toEqual([{ x: 0, y: 0 }, { x: 2, y: 0 }, { x: 2, y: 3 }, { x: 0, y: 3 }, { x: 0, y: 0 }]);
    expect(shapeIsStroke({ x: 0, y: 0 }, { x: 2, y: 2 })).toBe(false);
  });
});
