import { describe, it, expect } from 'vitest';
import { createCircleEntity, createLineEntity, createRectangleEntity } from '@/cad/kernel/types';
import { applySize, sizeFields } from '@/design-studio/xr/xrDraftExact';

describe('VR drafting exact sizes', () => {
  it('line: length keeps start and direction, angle keeps length', () => {
    const l = createLineEntity({ x: 10, y: 10 }, { x: 40, y: 50 }, 'layer-0', '#fff');
    expect(sizeFields(l).map((f) => [f.key, Math.round(f.value * 100) / 100])).toEqual([['length', 50], ['angle', 53.13]]);
    expect(applySize(l, 'length', 100)).toMatchObject({ start: { x: 10, y: 10 }, end: { x: 70, y: 90 } });
    const g = applySize(l, 'angle', 90) as { end: { x: number; y: number } };
    expect(g.end.x).toBeCloseTo(10);
    expect(g.end.y).toBeCloseTo(60);
    expect(applySize(l, 'length', 0)).toBeNull();
  });
  it('circle radius and rectangle width / height', () => {
    const c = createCircleEntity({ x: 0, y: 0 }, 5, 'layer-0', '#fff');
    expect(applySize(c, 'radius', 12.5)).toMatchObject({ radius: 12.5, center: { x: 0, y: 0 } });
    const r = createRectangleEntity({ x: 1, y: 2 }, 10, 20, 'layer-0', '#fff');
    expect(sizeFields(r).map((f) => f.key)).toEqual(['width', 'height']);
    expect(applySize(r, 'height', 7)).toMatchObject({ width: 10, height: 7 });
    expect(applySize(r, 'radius', 7)).toBeNull();
  });
});
