import { describe, it, expect } from 'vitest';
import { getUndercutData, DIN_332, DIN_509_E, DIN_509_F_FATIGUE } from '@/data/machiningStandards';

/**
 * DIN 509 E/F: rows as reproduced by zencnc.com/fachwissen/freistich and lineup.de (normal load),
 * retrieved 2026-12-05. DIN 332-1: ostoncarbide.com reproduction of DIN 332-1. See machiningStandards.ts.
 */
describe('DIN 509 undercut E/F (normal load)', () => {
    const cases: [number, number, number, number][] = [
        // d, r, t1, f
        [2, 0.2, 0.1, 1],
        [8, 0.4, 0.2, 2],
        [12, 0.6, 0.2, 2],   // over 10 to 18: the narrower range wins (lineup.de assigns 0.6 x 0.2)
        [18, 0.6, 0.2, 2],   // "up to 18" inclusive
        [18.5, 0.6, 0.3, 2.5],
        [80, 0.6, 0.3, 2.5],
        [100, 1.0, 0.4, 4],
    ];
    for (const [d, r, t1, f] of cases) {
        it(`Ø${d}: E ${r} x ${t1}, f ${f}`, () => {
            expect(getUndercutData(d, 'E')).toMatchObject({ r, t1, f });
        });
    }
    it('form F carries g and t2', () => {
        expect(getUndercutData(50, 'F')).toMatchObject({ r: 0.6, t1: 0.3, f: 2.5, g: 2.1, t2: 0.2 });
        expect(getUndercutData(100, 'F')).toMatchObject({ r: 1.0, t1: 0.4, g: 3.2, t2: 0.3 });
    });
    it('increased-fatigue series', () => {
        expect(getUndercutData(30, 'E', 'fatigue')).toMatchObject({ r: 1.0, t1: 0.2, f: 2.5 });
        expect(getUndercutData(60, 'F', 'fatigue')).toMatchObject({ r: 1.6, t1: 0.3, f: 4, g: 3.1 });
        expect(getUndercutData(200, 'E', 'fatigue')).toMatchObject({ r: 4.0, t1: 0.5, f: 7 });
    });
    it('only sizes of the DIN 509 E/F series occur (no 1.6 x 0.5)', () => {
        const sizes = new Set([...DIN_509_E, ...DIN_509_F_FATIGUE].map(u => `${u.r}x${u.t1}`));
        expect([...sizes].sort()).toEqual(['0.2x0.1', '0.4x0.2', '0.6x0.2', '0.6x0.3', '0.8x0.3', '1.2x0.4', '1x0.4', '1.6x0.3', '1.2x0.2', '1x0.2', '2.5x0.4', '4x0.5'].sort());
    });
});

describe('DIN 332-1 centre holes', () => {
    const row = (type: string) => DIN_332.find(r => r.type === type)!;
    it('form A d2 / t min', () => {
        expect(row('A 2.5x5.3')).toMatchObject({ d1: 2.5, d2: 5.3, t: 4.6 });
        expect(row('A 6.3x13.2')).toMatchObject({ d2: 13.2, t: 11.5 });
    });
    it('form B protecting countersink d3 (6.3 → 18, 8 → 22.4, 10 → 28)', () => {
        expect(row('B 6.3x13.2').d3).toBe(18);
        expect(row('B 8.0x17.0').d3).toBe(22.4);
        expect(row('B 10.0x21.2').d3).toBe(28);
        expect(row('B 2.5x5.3')).toMatchObject({ d3: 8, t: 5.4 });
    });
    it('d2 is the same for every form at the same d1', () => {
        for (const r of DIN_332) {
            const a = DIN_332.find(x => x.form === 'A' && x.d1 === r.d1);
            if (a) expect(r.d2, r.type).toBe(a.d2);
        }
    });
});
