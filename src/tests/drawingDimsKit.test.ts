import { describe, it, expect } from 'vitest';
import {
    parseDimLabel, linearDim, chainDim, labelWidth, boxesOverlap, segmentCrossesBox, symbolRuns, DIM_STYLE,
} from '@/components/drawing/dims/geometry';

describe('dimension kit — label parsing', () => {
    it('splits symbol, value and fit code', () => {
        expect(parseDimLabel('b = 12 P9')).toEqual({ name: 'b', value: '12', tol: 'P9' });
        expect(parseDimLabel('m = 1.85 (H13)')).toEqual({ name: 'm', value: '1.85', tol: 'H13' });
        expect(parseDimLabel('t1 = 5 mm')).toEqual({ name: 't_1', value: '5', tol: undefined });
    });
    it('moves a trailing symbol in parentheses to the name and drops "mm"', () => {
        expect(parseDimLabel('Ø40 mm (d₁)')).toEqual({ name: 'd_1', value: 'Ø40', tol: undefined });
        expect(parseDimLabel('Ø37.50 mm (d₂ h11)')).toEqual({ name: 'd_2', value: 'Ø37.50', tol: 'h11' });
        expect(parseDimLabel('Ø8 (d3)')).toEqual({ name: 'd_3', value: 'Ø8', tol: undefined });
    });
    it('keeps descriptive text in the value', () => {
        expect(parseDimLabel('Ø18 (Counterbore D)').value).toBe('Ø18 (Counterbore D)');
    });
    it('subscript runs', () => {
        expect(symbolRuns('d−t_1')).toEqual([{ t: 'd−t', sub: false }, { t: '1', sub: true }]);
    });
});

describe('dimension kit — linear dimensions (ISO 129-1)', () => {
    it('arrows inside on a long span, text centred above the line, never boxed', () => {
        const g = linearDim({ axis: 'h', a: { x: 0, y: 100 }, b: { x: 120, y: 100 }, at: 80, label: { value: '120' } });
        expect(g.terms.every((t) => t.kind === 'arrow')).toBe(true);
        const t = g.texts[0];
        expect(t.box.y + t.box.h).toBeLessThanOrEqual(80 - DIM_STYLE.textGap + 0.01);
        expect(Math.abs(t.box.x + t.box.w / 2 - 60)).toBeLessThan(0.01);
        // extension lines start a gap away from the feature and overrun the dimension line
        expect(g.ext[0].y1).toBeCloseTo(100 - DIM_STYLE.gap);
        expect(g.ext[0].y2).toBeCloseTo(80 - DIM_STYLE.overrun);
    });
    it('flips arrows outside and moves the text beyond the end on a short span', () => {
        const g = linearDim({ axis: 'v', a: { x: 0, y: 0 }, b: { x: 0, y: 8 }, at: -20, label: { name: 't_2', value: '3.3' } });
        const arrows = g.terms.filter((t) => t.kind === 'arrow');
        expect(arrows).toHaveLength(2);
        if (arrows[0].kind === 'arrow') expect(arrows[0].dir.y).toBe(1); // points inward from above
        const text = g.texts[0];
        expect(text.box.y).toBeGreaterThan(8); // beyond the lower end
        for (const s of g.lines) expect(segmentCrossesBox(s, text.box)).toBe(false);
    });
    it('chain dimension uses ticks when a segment is too short for two arrows', () => {
        const g = chainDim({
            axis: 'v', pts: [{ x: 0, y: 0 }, { x: 0, y: 6 }, { x: 0, y: 30 }], at: -20,
            labels: [{ name: 'a', value: '1' }, { name: 'b', value: '2' }],
        });
        expect(g.terms.every((t) => t.kind === 'tick')).toBe(true);
        expect(boxesOverlap(g.texts[0].box, g.texts[1].box)).toBe(false);
    });
    it('fit code is set smaller than the value', () => {
        expect(labelWidth({ value: '12', tol: 'P9' })).toBeLessThan(labelWidth({ value: '12 P9' }));
    });
});
