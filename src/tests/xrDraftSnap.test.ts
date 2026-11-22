import { describe, it, expect } from 'vitest';
import { createCircleEntity, createLineEntity } from '@/cad/kernel/types';
import { angleLock, snapDraft, strokeReadout } from '@/design-studio/xr/xrDraftSnap';

describe('VR drafting snaps', () => {
  const line = createLineEntity({ x: 0, y: 0 }, { x: 100, y: 0 }, 'layer-0', '#fff');
  const circle = createCircleEntity({ x: 200, y: 50 }, 20, 'layer-0', '#fff');
  it('endpoint, midpoint, centre beat the grid', () => {
    expect(snapDraft({ x: 98, y: 3 }, [line], 1)).toEqual({ p: { x: 100, y: 0 }, kind: 'END' });
    expect(snapDraft({ x: 52, y: -4 }, [line], 1)).toEqual({ p: { x: 50, y: 0 }, kind: 'MID' });
    expect(snapDraft({ x: 203, y: 47 }, [circle], 1).kind).toBe('CEN');
  });
  it('grid when nothing is near', () => {
    expect(snapDraft({ x: 512, y: 513 }, [line], 1)).toEqual({ p: { x: 510, y: 515 }, kind: 'GRID' });
  });
  it('angle lock from the stroke start', () => {
    expect(angleLock({ x: 0, y: 0 }, { x: 100, y: 3 }, 1)).toEqual({ x: 100, y: 0 });
    expect(angleLock({ x: 0, y: 0 }, { x: 60, y: 24 }, 1)).toBeNull();
    const s = snapDraft({ x: 400, y: 403 }, [line], 1, { x: 300, y: 300 });
    expect(s.kind).toBe('ANGLE');
    expect(s.p.x).toBeCloseTo(s.p.y - 0, 6);
  });
  it('readouts', () => {
    expect(strokeReadout('line', { x: 0, y: 0 }, { x: 30, y: 40 })).toBe('L 50 mm · 53.13°');
    expect(strokeReadout('circle', { x: 0, y: 0 }, { x: 10, y: 0 })).toBe('R 10 mm · Ø 20 mm');
    expect(strokeReadout('rect', { x: 0, y: 0 }, { x: -20, y: 10 })).toBe('20 × 10 mm');
  });
});
