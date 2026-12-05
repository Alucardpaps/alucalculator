import { describe, it, expect } from 'vitest';
import {
    keywayTolerances, keywayDepthTolerance, formatDeviation, normalizeKeywayFit, formatZone,
} from '@/lib/calculations/keywayTolerances';

// Reference limit deviations: ISO 286-2 tables, nominal 10–18 mm (b = 12).
describe('DIN 6885-1 keyway tolerances — width fits (ISO 286-2)', () => {
    const base = { d: 40, b: 12, h: 8, t1: 5, t2: 3.3, keyLength: 60 };

    it('normal fit: shaft N9, hub JS9', () => {
        const r = keywayTolerances({ ...base, fit: 'normal' });
        expect(r.shaftSeatWidth).toMatchObject({ code: 'N9', upper: 0, lower: -0.043, supported: true });
        expect(r.hubSeatWidth).toMatchObject({ code: 'JS9', upper: 0.0215, lower: -0.0215 });
    });
    it('tight fit: shaft P9, hub P9', () => {
        const r = keywayTolerances({ ...base, fit: 'tight' });
        expect(r.shaftSeatWidth).toMatchObject({ code: 'P9', upper: -0.018, lower: -0.061 });
        expect(r.hubSeatWidth).toMatchObject({ code: 'P9', upper: -0.018, lower: -0.061 });
        // P9 seat vs h9 key: −0.061 … +0.025 → transition, mostly interference
        expect(r.shaftKeyFit).toEqual({ maxClearance: 0.025, minClearance: -0.061, kind: 'transition' });
    });
    it('loose (sliding) fit: shaft H9, hub D10; legacy "free" maps to it', () => {
        const r = keywayTolerances({ ...base, fit: 'free' });
        expect(r.fit).toBe('loose');
        expect(r.shaftSeatWidth).toMatchObject({ code: 'H9', upper: 0.043, lower: 0 });
        expect(r.hubSeatWidth).toMatchObject({ code: 'D10', upper: 0.12, lower: 0.05 });
        expect(r.hubKeyFit).toEqual({ maxClearance: 0.163, minClearance: 0.05, kind: 'clearance' });
        expect(normalizeKeywayFit(undefined)).toBe('normal');
    });
    it('key: b h9, h h11 (h9 when square), l h14', () => {
        const r = keywayTolerances({ ...base, fit: 'normal' });
        expect(r.keyWidth).toMatchObject({ code: 'h9', upper: 0, lower: -0.043 });
        expect(r.keyHeight).toMatchObject({ code: 'h11', upper: 0, lower: -0.09 });
        expect(r.keyLength).toMatchObject({ code: 'h14', upper: 0, lower: -0.74 });
        const sq = keywayTolerances({ d: 20, b: 6, h: 6, t1: 3.5, t2: 2.8, fit: 'normal' });
        expect(sq.keyHeight.code).toBe('h9');
        expect(sq.keyLength).toBeNull();
    });
    it('normal fit shaft side is a transition fit with the h9 key', () => {
        const r = keywayTolerances({ ...base, fit: 'normal' });
        expect(r.shaftKeyFit).toEqual({ maxClearance: 0.043, minClearance: -0.043, kind: 'transition' });
    });
    it('every standard key width 2…100 resolves to a defined ISO 286 zone', () => {
        for (const b of [2, 3, 4, 5, 6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40, 45, 50, 56, 63, 70, 80, 90, 100]) {
            for (const fit of ['tight', 'normal', 'loose']) {
                const r = keywayTolerances({ d: 4 * b, b, h: b, t1: 1, t2: 1, keyLength: 10 * b, fit });
                for (const z of [r.shaftSeatWidth, r.hubSeatWidth, r.keyWidth, r.keyHeight, r.keyLength!]) {
                    expect(z.supported, `${fit} b=${b} ${z.code}`).toBe(true);
                    expect(z.upper).toBeGreaterThan(z.lower);
                }
            }
        }
    });
});

describe('DIN 6885-1 keyway depth tolerances', () => {
    it('+0.1 up to 6×6, +0.2 for 8×7…32×18, +0.3 from 36×20', () => {
        expect(keywayDepthTolerance(6)).toBe(0.1);
        expect(keywayDepthTolerance(8)).toBe(0.2);
        expect(keywayDepthTolerance(32)).toBe(0.2);
        expect(keywayDepthTolerance(36)).toBe(0.3);
    });
    it('drawing dimensions d − t1 and d + t2 carry the depth tolerance on the correct side', () => {
        const r = keywayTolerances({ d: 40, b: 12, h: 8, t1: 5, t2: 3.3, fit: 'normal' });
        expect(r.dMinusT1).toMatchObject({ nominal: 35, upper: 0, lower: -0.2 });
        expect(r.dPlusT2).toMatchObject({ nominal: 43.3, upper: 0.2, lower: 0 });
        expect(r.t1).toMatchObject({ nominal: 5, upper: 0.2, lower: 0 });
    });
});

describe('formatting', () => {
    it('typographic minus, no trailing zeros', () => {
        expect(formatDeviation(-0.061)).toBe('−0.061');
        expect(formatDeviation(0.0215)).toBe('+0.0215');
        expect(formatDeviation(0)).toBe('0');
        expect(formatZone({ nominal: 12, code: 'P9', upper: -0.018, lower: -0.061, supported: true })).toBe('12 P9 (−0.018 / −0.061)');
    });
});
