import { describe, it, expect } from 'vitest';
import { layoutBearingMounting } from '@/components/visualizers/bearing/bearingMountingLayout';
import { boxesOverlap } from '@/components/drawing/dims/geometry';
import { findVerifiedBearing } from '@/data/bearings/verifiedBearings';

const cases = ['6205', '6210', 'NU205', '22210', '7205B', '6305'];

describe('bearing mounting layout (to scale, ISO 129-1 dims)', () => {
    for (const code of cases) {
        const b = findVerifiedBearing(code)!;
        it(`${code}: catalogue row exists`, () => expect(b).toBeDefined());
        const L = layoutBearingMounting({
            d: b.d, D: b.D, B: b.B, rMin: b.rMin, daMin: b.daMin ?? b.d + 2 * b.rMin, daMax: b.daMax,
            DaMax: b.DaMax ?? b.D - 2 * b.rMin, raMax: b.raMax ?? b.rMin, shaftFit: 'k5', housingFit: 'H7',
        });

        it(`${code}: drawn shoulders equal the catalogue abutment values`, () => {
            if (b.daMax !== undefined) expect(L.daDrawn).toBeCloseTo((b.daMin! + b.daMax) / 2, 9);
            else expect(L.daDrawn).toBe(b.daMin ?? b.d + 2 * b.rMin);
            expect(L.DaDrawn).toBe(b.DaMax ?? b.D - 2 * b.rMin);
            expect(L.daDrawn).toBeGreaterThan(b.d);
            expect(L.DaDrawn).toBeLessThan(b.D);
        });

        it(`${code}: Ø d and Ø D dimension lines span exactly d·scale and D·scale`, () => {
            const spans = L.dims.flatMap(g => g.lines).filter(s => Math.abs(s.x1 - s.x2) < 1e-9).map(s => Math.abs(s.y2 - s.y1));
            expect(spans.some(s => Math.abs(s - b.d * L.scale) < 1e-6)).toBe(true);
            expect(spans.some(s => Math.abs(s - b.D * L.scale) < 1e-6)).toBe(true);
        });

        it(`${code}: dimension texts do not overlap and stay in the view box`, () => {
            const texts = L.dims.flatMap(g => g.texts);
            expect(texts.length).toBeGreaterThanOrEqual(7);
            for (let i = 0; i < texts.length; i++) {
                const t = texts[i].box;
                expect(t.x).toBeGreaterThanOrEqual(0);
                expect(t.y).toBeGreaterThanOrEqual(0);
                expect(t.x + t.w).toBeLessThanOrEqual(L.vbW);
                expect(t.y + t.h).toBeLessThanOrEqual(L.vbH);
                for (let j = i + 1; j < texts.length; j++) expect(boxesOverlap(t, texts[j].box)).toBe(false);
            }
        });
    }
});
