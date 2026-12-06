import { describe, expect, it } from 'vitest';
import { DYN_SHAFT_COUPLING } from '@/cad/blocks/dynamic/definitions/shaftCoupling';
import { getStandardKeywayDimensions } from '@/lib/calculations/keywayConnection';

// DIN 6885-1 hub keyseat in the coupling front view: width b, floor at R + t2.
describe('jaw coupling radial view keyseat (DIN 6885-1)', () => {
    for (const d of [14, 24, 28, 38]) {
        it(`bore Ø${d}: keyseat b and t2 come from the DIN 6885-1 table`, () => {
            const ents = DYN_SHAFT_COUPLING.generate2D!({ couplingSize: 'ROTEX_42', boreD1: d, boreD2: d, viewMode: 'radial_spider' }, { x: 0, y: 0 });
            const rect = ents.find((e) => e.geometry.type === 'RECTANGLE') as { geometry: { center: { y: number }; width: number; height: number } } | undefined;
            expect(rect).toBeDefined();
            const k = getStandardKeywayDimensions(d);
            expect(rect!.geometry.width).toBeCloseTo(k.b, 9);
            const top = rect!.geometry.center.y + rect!.geometry.height / 2;
            expect(top).toBeCloseTo(d / 2 + k.t2, 9);
            const bottom = rect!.geometry.center.y - rect!.geometry.height / 2;
            expect(bottom).toBeCloseTo(Math.sqrt((d / 2) ** 2 - (k.b / 2) ** 2), 9);
        });
    }
    it('Ø24 → b 8, t2 3.3 (DIN 6885-1 row 22–30)', () => {
        const k = getStandardKeywayDimensions(24);
        expect(k.b).toBe(8);
        expect(k.t2).toBeCloseTo(3.3, 9);
    });
});
