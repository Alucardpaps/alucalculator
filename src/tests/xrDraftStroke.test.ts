import { describe, expect, it } from 'vitest';
import { beginStroke, endStroke, moveStroke, uvToBoardLocal } from '@/design-studio/xr/xrDraftStroke';

describe('drafting board stroke path', () => {
  it('press, drag and release with the line tool makes a line', () => {
    let s = beginStroke('line', 7, { x: 0, y: 0 });
    s = moveStroke(s, 7, { x: 50, y: 0 });
    s = moveStroke(s, 7, { x: 100, y: 20 });
    expect(endStroke('line', s, 7)).toEqual({ kind: 'line', a: { x: 0, y: 0 }, b: { x: 100, y: 20 } });
  });
  it('the release point wins over the last move', () => {
    const s = moveStroke(beginStroke('line', 1, { x: 0, y: 0 }), 1, { x: 10, y: 0 });
    expect(endStroke('line', s, 1, { x: 30, y: 40 })).toEqual({ kind: 'line', a: { x: 0, y: 0 }, b: { x: 30, y: 40 } });
  });
  it('a tap is not a stroke', () => {
    expect(endStroke('line', beginStroke('line', 1, { x: 5, y: 5 }), 1)).toBeNull();
  });
  it('another pointer cannot move or finish the stroke', () => {
    const s = beginStroke('line', 1, { x: 0, y: 0 });
    expect(moveStroke(s, 2, { x: 99, y: 99 })).toBe(s);
    expect(endStroke('line', s, 2, { x: 99, y: 0 })).toBeNull();
  });
  it('maps the other tools', () => {
    const s = beginStroke('circle', 1, { x: 0, y: 0 });
    expect(endStroke('circle', s, 1, { x: 3, y: 4 })).toEqual({ kind: 'circle', c: { x: 0, y: 0 }, r: 5 });
    expect(endStroke('rect', beginStroke('rect', 1, { x: 0, y: 0 }), 1, { x: 10, y: 4 })).toEqual({ kind: 'rect', c: { x: 5, y: 2 }, w: 10, h: 4 });
    expect(endStroke('rect', beginStroke('rect', 1, { x: 0, y: 0 }), 1, { x: 10, y: 0 })).toBeNull();
    expect(endStroke('dim', beginStroke('dim', 1, { x: 0, y: 0 }), 1, { x: 6, y: 8 })).toMatchObject({ kind: 'dim', value: 10 });
    expect(endStroke('arc', beginStroke('arc', 1, { x: 0, y: 0 }), 1, { x: 0, y: 2 })).toMatchObject({ kind: 'arc-base', r: 2 });
    expect(beginStroke('erase', 1, { x: 0, y: 0 })).toBeNull();
  });
  it('places the pen cursor from the hit UV', () => {
    expect(uvToBoardLocal(0.5, 0.5, 1.2, 0.8)).toEqual({ x: 0, y: 0 });
    expect(uvToBoardLocal(1, 0, 1.2, 0.8)).toEqual({ x: 0.6, y: -0.4 });
  });
});
