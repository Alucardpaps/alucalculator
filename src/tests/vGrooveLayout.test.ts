import { describe, expect, it } from 'vitest';
import { boxesOverlap, segmentCrossesBox, type PlacedText } from '@/components/drawing/dims/geometry';
import { vGrooveLayout } from '@/components/visualizers/vbelt/vGrooveLayout';
import { vGrooveGeometry, type VGrooveSection } from '@/engines/belts/vGroove';

const CASES: [VGrooveSection, number][] = [
    ['SPZ', 63], ['SPZ', 180], ['SPA', 90], ['SPA', 160], ['SPB', 140], ['SPB', 315], ['SPC', 224], ['SPC', 500],
    ['Z', 50], ['A', 100], ['B', 200], ['C', 250], ['D', 400], ['E', 630], ['Y', 40],
];

describe('V-groove section layout (ISO 4183 Figure 1)', () => {
    for (const [section, dd] of CASES) {
        it(`${section} dd ${dd}: to scale, no label overlaps, labels clear of the section outline`, () => {
            const g = vGrooveGeometry({ section, dd, grooves: 3 });
            const L = vGrooveLayout({ g, areaW: 524, areaH: 390 });
            // scale: rim top / datum line / bottom are where the geometry says
            expect(L.datumY - L.yTop).toBeCloseTo(g.b * L.s, 6);
            const bottomY = Math.max(...L.section.slice(0, -2).map((p) => p.y));
            expect(bottomY - L.datumY).toBeCloseTo(g.h * L.s, 6);
            expect(L.x1 - L.x0).toBeCloseTo((g.e + 2 * g.f) * L.s, 6); // two grooves drawn
            // everything inside the drawing area
            const texts: PlacedText[] = [L.alphaText, ...L.dims.flatMap((d) => d.texts)];
            for (const t of texts) {
                expect(t.box.x, `${t.label.name}`).toBeGreaterThanOrEqual(0);
                expect(t.box.y, `${t.label.name}`).toBeGreaterThanOrEqual(0);
                expect(t.box.x + t.box.w, `${t.label.name}`).toBeLessThanOrEqual(524);
                expect(t.box.y + t.box.h, `${t.label.name}`).toBeLessThanOrEqual(390);
            }
            for (let i = 0; i < texts.length; i++)
                for (let j = i + 1; j < texts.length; j++)
                    expect(boxesOverlap(texts[i].box, texts[j].box), `${texts[i].label.name} / ${texts[j].label.name}`).toBe(false);
            const outline = L.section.map((p, i) => {
                const q = L.section[(i + 1) % L.section.length];
                return { x1: p.x, y1: p.y, x2: q.x, y2: q.y };
            });
            for (const t of texts)
                for (const sgm of outline)
                    expect(segmentCrossesBox(sgm, t.box), `${t.label.name} crosses the outline`).toBe(false);
        });
    }
});
