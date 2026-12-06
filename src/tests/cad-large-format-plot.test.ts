/**
 * Large-format plotting (construction drawings): A0 sheets, A1/A0 roll media, tiling and
 * true-scale SVG. Paper sizes per DIN EN ISO 5457 / ISO 216; page-side limit 14 400 pt
 * (ISO 32000-1 Annex C implementation limit, 200 in).
 */
import { describe, expect, it } from 'vitest';
import { PDFDocument } from 'pdf-lib';
import type { CadEntity, Layer } from '../cad/kernel/types';
import { createLineEntity } from '../cad/kernel/types';
import { generatePDF, planPlot, MAX_PAGE_PT } from '../cad/export/PdfGenerator';
import { generateSVG } from '../cad/export/SvgGenerator';

const MM = 2.834645;
const LAYERS: Layer[] = [{ id: 'layer-0', name: '0', color: '#ffffff', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 1 } as Layer];

/** a 295 m × 18 m building outline with cross walls every 6 m (world units = mm) */
function longBuilding(): CadEntity[] {
    const L = 295000, W = 18000;
    const ents: CadEntity[] = [
        createLineEntity({ x: 0, y: 0 }, { x: L, y: 0 }),
        createLineEntity({ x: L, y: 0 }, { x: L, y: W }),
        createLineEntity({ x: L, y: W }, { x: 0, y: W }),
        createLineEntity({ x: 0, y: W }, { x: 0, y: 0 }),
    ];
    for (let x = 6000; x < L; x += 6000) ents.push(createLineEntity({ x, y: 0 }, { x, y: W }));
    return ents;
}
const WORLD = { minX: 0, minY: 0, maxX: 295000, maxY: 18000 };

describe('planPlot — roll media', () => {
    it('A1 roll at 1:100: one 594 mm high page, ~3.2 m long, drawing at true scale', () => {
        const plan = planPlot(WORLD, { paperSize: 'ROLL_A1', scale: '1:100' });
        expect(plan.roll).toBe(true);
        expect(plan.tiles).toHaveLength(1);
        const t = plan.tiles[0];
        expect(t.pageH).toBeCloseTo(594 * MM, 1);
        expect(t.pageW).toBeLessThanOrEqual(MAX_PAGE_PT);
        // 295 m at 1:100 = 2950 mm of paper
        expect(t.draw.width / MM).toBeCloseTo(2950, 0);
        expect(t.pageW / MM).toBeGreaterThan(2950);
        expect(t.pageW / MM).toBeLessThan(2950 + 300);
        // the title block does not overlap the drawing
        expect(t.tb.x).toBeGreaterThan(t.draw.x + t.draw.width);
    });

    it('FIT on an A1 roll picks the largest ISO 5455 scale across the roll (18 m → 1:50)', () => {
        const plan = planPlot(WORLD, { paperSize: 'ROLL_A1', scale: 'FIT' });
        // available across the roll: 594 − 20 margins − 30 pad = 544 mm → 18 000/544 = 1:33 → next standard 1:50
        expect(plan.scaleLabel).toBe('1:50');
        // 295 m at 1:50 = 5.9 m > 5.08 m PDF page limit → two segments
        expect(plan.tiles).toHaveLength(2);
        for (const t of plan.tiles) expect(t.pageW).toBeLessThanOrEqual(MAX_PAGE_PT + 1e-6);
        // segments overlap and together cover the full length
        const [a, b] = plan.tiles;
        expect(b.win.minX).toBeLessThan(a.win.maxX);
        expect(b.win.maxX).toBeGreaterThanOrEqual(WORLD.maxX - 1);
    });

    it('A0 roll is 841 mm high', () => {
        const plan = planPlot(WORLD, { paperSize: 'ROLL_A0', scale: '1:200' });
        expect(plan.tiles[0].pageH / MM).toBeCloseTo(841, 1);
        expect(plan.tiles).toHaveLength(1);
    });
});

describe('planPlot — cut sheets', () => {
    it('FIT on A1 stays a single centred page (unchanged behaviour)', () => {
        const plan = planPlot(WORLD, { paperSize: 'A1', scale: 'FIT' });
        expect(plan.tiled).toBe(false);
        expect(plan.tiles).toHaveLength(1);
        expect(plan.tiles[0].pageW / MM).toBeCloseTo(841, 0);
    });

    it('A0 sheet exists (841 × 1189 mm)', () => {
        const plan = planPlot(WORLD, { paperSize: 'A0', scale: 'FIT' });
        expect(plan.tiles[0].pageW / MM).toBeCloseTo(1189, 0);
        expect(plan.tiles[0].pageH / MM).toBeCloseTo(841, 0);
    });

    it('a fixed scale too big for the sheet is tiled with full coverage', () => {
        const plan = planPlot(WORLD, { paperSize: 'A1', scale: '1:100' });
        expect(plan.tiled).toBe(true);
        expect(plan.tiles.length).toBeGreaterThan(1);
        const minX = Math.min(...plan.tiles.map((t) => t.win.minX));
        const maxX = Math.max(...plan.tiles.map((t) => t.win.maxX));
        const minY = Math.min(...plan.tiles.map((t) => t.win.minY));
        const maxY = Math.max(...plan.tiles.map((t) => t.win.maxY));
        expect(minX).toBeLessThanOrEqual(WORLD.minX);
        expect(maxX).toBeGreaterThanOrEqual(WORLD.maxX);
        expect(minY).toBeLessThanOrEqual(WORLD.minY);
        expect(maxY).toBeGreaterThanOrEqual(WORLD.maxY);
        // drawing window keeps clear of the title-block band
        for (const t of plan.tiles) expect(t.draw.y).toBeGreaterThanOrEqual(t.tb.y + t.tb.height);
    });

    it('refuses absurd page counts with a clear message', () => {
        expect(() => planPlot(WORLD, { paperSize: 'A4', scale: '1:1' })).toThrow(/sheets at 1:1/);
    });
});

describe('sheet frames (architecture planner sets)', () => {
    it('prints one page per frame on the frame paper at the frame scale', async () => {
        const frame = (x0: number, scale: number, name: string): CadEntity => {
            const w = 841 * scale, h = 594 * scale;
            const e = createLineEntity({ x: x0, y: 0 }, { x: x0 + 1, y: 0 });
            return {
                ...e,
                geometry: { type: 'POLYLINE', points: [{ x: x0, y: 0 }, { x: x0 + w, y: 0 }, { x: x0 + w, y: h }, { x: x0, y: h }], closed: true } as any,
                sheet: { key: name, name, kind: 'plan', scale, paper: 'A1', paperMm: { w: 841, h: 594 } },
            } as CadEntity;
        };
        const ents = [frame(0, 100, 'ZEMIN KAT'), frame(200000, 50, 'KESIT A-A'), ...longBuilding()];
        const plan = planPlot(WORLD, { paperSize: 'SHEETS', frames: [
            { win: { minX: 0, minY: 0, maxX: 84100, maxY: 59400 }, paperMm: { w: 841, h: 594 }, scale: 100, name: 'a' },
        ] });
        expect(plan.sheets).toBe(true);
        // 1:100 → 1 world mm = 0.01 paper mm
        expect(plan.k).toBeCloseTo(MM / 100, 6);
        const doc = await PDFDocument.load(await generatePDF(ents, LAYERS, null, { paperSize: 'SHEETS' }));
        expect(doc.getPageCount()).toBe(2);
        for (const pg of doc.getPages()) {
            expect(pg.getWidth() / MM).toBeCloseTo(841, 0);
            expect(pg.getHeight() / MM).toBeCloseTo(594, 0);
        }
    });

    it('asks for a paper size when the drawing has no frames', () => {
        expect(() => planPlot(WORLD, { paperSize: 'SHEETS', frames: [] })).toThrow(/no sheet frames/);
    });
});

describe('generatePDF / generateSVG on a 295 m plan', () => {
    it('writes a multi-segment roll PDF whose pages respect the PDF size limit', async () => {
        const bytes = await generatePDF(longBuilding(), LAYERS, null, { paperSize: 'ROLL_A1', scale: '1:50' });
        const doc = await PDFDocument.load(bytes);
        expect(doc.getPageCount()).toBe(2);
        for (const p of doc.getPages()) {
            expect(p.getHeight() / MM).toBeCloseTo(594, 0);
            expect(p.getWidth()).toBeLessThanOrEqual(MAX_PAGE_PT + 1e-6);
        }
    });

    it('A4 FIT export still produces exactly one page', async () => {
        const bytes = await generatePDF(longBuilding(), LAYERS, null, { paperSize: 'A4' });
        const doc = await PDFDocument.load(bytes);
        expect(doc.getPageCount()).toBe(1);
    });

    it('SVG at 1:100 is sized in true paper mm with paper-mm line weights', () => {
        const svg = generateSVG(longBuilding(), LAYERS, { theme: 'light', scale: '1:100', paddingMm: 20 });
        const w = Number(/width="([\d.]+)mm"/.exec(svg)?.[1]);
        // 2950 mm drawing + 2×20 mm padding
        expect(w).toBeCloseTo(2990, 0);
        // 0.5 mm paper line at 1:100 = 50 world units
        expect(svg).toMatch(/stroke-width="50"/);
    });

    it('SVG without a scale keeps 1 unit = 1 mm', () => {
        const svg = generateSVG(longBuilding(), LAYERS, { theme: 'light', paddingMm: 20 });
        const w = Number(/width="([\d.]+)mm"/.exec(svg)?.[1]);
        expect(w).toBeCloseTo(295040, 0);
    });
});
