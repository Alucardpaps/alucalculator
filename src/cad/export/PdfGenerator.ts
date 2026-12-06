/**
 * AluCAD — ISO 7200 / DIN EN ISO 5457 Technical Drawing PDF Generator
 * 
 * Standards Compliance:
 * - DIN EN ISO 5457: Technical Product Documentation — Sizes and layout of drawing sheets
 * - ISO 7200: Technical drawings — Title blocks
 * - ISO 128: Technical drawings — General principles of presentation (Line weights & types)
 * - ISO 5456-2: Technical drawings — Projection methods (First Angle)
 * - ISO 2768-mK: General tolerances for linear and angular dimensions
 * 
 * Generates vector-sharp PDF blueprints with professional title block, grid zones,
 * ISO 128 line weights, and support for all geometric primitives.
 */

import { PDFDocument, rgb, StandardFonts, RGB, degrees, pushGraphicsState, popGraphicsState, rectangle, clip, endPath, type PDFFont, type PDFPage } from 'pdf-lib';
import type { CadEntity, Layer, Point } from '../kernel/types';
import type { Primitive } from '../kernel/primitiveTypes';
import { geometryPrimitives, primitiveBounds } from '../kernel/primitives';
import { TAU, ccwSweep } from '../kernel/shapes';
import { hatchSegments } from '../kernel/hatchPatterns';
import { LINETYPES, isLayerShown, linetypeName } from '../kernel/layers';
import { bulgeArc } from '@/lib/dxf/dxfGeometry';

export interface TitleBlockData {
    partName?: string;
    drawingNumber?: string;
    revision?: string;
    material?: string;
    designer?: string;
    approver?: string;
    company?: string;
    date?: string;
    sheet?: string;
    generalTolerance?: string;
    scale?: string;
}

/** Cut sheets (DIN EN ISO 5457) and roll media for large-format plotters. */
export type PdfPaperSize = 'A4' | 'A3' | 'A2' | 'A1' | 'A0' | 'Letter' | 'ROLL_A1' | 'ROLL_A0' | 'ROLL_914' | 'SHEETS';

/** A drawing-sheet frame found in the model (see SheetFrameMeta): printed as one page at its own scale. */
export interface PlotSheetFrame {
    win: { minX: number; minY: number; maxX: number; maxY: number };
    paperMm: { w: number; h: number };
    scale: number;
    name: string;
}

export interface PdfPlotOptions {
    worldBounds?: { minX: number; minY: number; maxX: number; maxY: number };
    paperSize?: PdfPaperSize;
    orientation?: 'LANDSCAPE' | 'PORTRAIT';
    scale?: 'FIT' | '1:1' | '1:2' | '1:5' | '1:10' | '2:1' | '5:1' | string;
    showTitleBlock?: boolean;
    showGridBorder?: boolean;
    colorMode?: 'MONOCHROME' | 'COLOR';
    titleBlockData?: TitleBlockData;
    /** unit the canvas shows dimension values in */
    displayUnits?: string;
    /** upper bound on generated pages when a fixed scale has to be tiled (default 64) */
    maxPages?: number;
    /** sheet frames for paperSize 'SHEETS' (generatePDF fills this from entities carrying `sheet`) */
    frames?: PlotSheetFrame[];
}

const PAPER_SIZES_PT: Record<string, [number, number]> = {
    'A4': [595.28, 841.89],     // 210 x 297 mm
    'A3': [841.89, 1190.55],    // 297 x 420 mm
    'A2': [1190.55, 1683.78],   // 420 x 594 mm
    'A1': [1683.78, 2383.94],   // 594 x 841 mm
    'A0': [2383.94, 3370.39],   // 841 x 1189 mm
    'Letter': [612, 792]        // 8.5 x 11 inch
};

/** roll widths in mm (A1 / A0 rolls and the common 36" plotter roll) */
export const ROLL_WIDTH_MM: Record<string, number> = { ROLL_A1: 594, ROLL_A0: 841, ROLL_914: 914 };

// 1 mm = 2.834645 points
const MM_TO_PT = 2.834645;
/** PDF implementation limit for a page side: 14 400 pt = 200 in ≈ 5080 mm (ISO 32000-1 Annex C) */
export const MAX_PAGE_PT = 14400;
/** overlap between neighbouring tiles / roll segments, on paper */
const TILE_OVERLAP_MM = 10;

/** preferred reduction scales (ISO 5455), used to pick a readable scale when a roll is fitted */
const STANDARD_DENOMINATORS = [1, 2, 5, 10, 20, 25, 50, 75, 100, 125, 200, 250, 500, 1000, 2000, 2500, 5000, 10000, 20000, 50000];

interface Rect { x: number; y: number; width: number; height: number }
interface WorldBox { minX: number; minY: number; maxX: number; maxY: number }

/** One output page: its size, frame, the drawing window in pt and the world window shown there. */
export interface PlotTile {
    pageW: number;
    pageH: number;
    plot: Rect;
    /** where the world window lands on the page (pt) — content is clipped to it on tiled output */
    draw: Rect;
    win: WorldBox;
    row: number;
    col: number;
    rows: number;
    cols: number;
    /** title-block rectangle (pt) */
    tb: Rect;
}

export interface PlotPlan {
    tiles: PlotTile[];
    /** pt per world mm */
    k: number;
    scaleLabel: string;
    /** true when more than one page is needed or roll media is used */
    tiled: boolean;
    roll: boolean;
    /** one page per sheet frame — the frame is the border, no extra frame/title block is drawn */
    sheets?: boolean;
    /** per-tile scale label (sheet mode: each frame has its own scale) */
    tileScale?: string[];
}

function parseScale(s: string | undefined): number | null {
    if (!s || s === 'FIT') return null;
    const parts = s.split(':');
    if (parts.length !== 2) return null;
    const num = parseFloat(parts[0]);
    const den = parseFloat(parts[1]);
    return num > 0 && den > 0 ? num / den : null;
}

function ratioLabel(r: number): string {
    if (r >= 1) return `${+r.toFixed(2)}:1`;
    return `1:${+(1 / r).toFixed(r > 0.1 ? 1 : 0)}`;
}

/**
 * Lays a drawing out on paper. Pure — no pdf-lib calls — so the page plan is unit-testable.
 *  - Cut sheet + FIT, or a fixed scale that fits → one page, centred (unchanged behaviour).
 *  - Cut sheet + fixed scale that does not fit → tiled pages with overlap and match marks.
 *  - Roll media → page height = roll width, length grows with the drawing at the chosen scale;
 *    FIT picks the largest standard scale that fits across the roll; anything over the
 *    14 400 pt PDF page limit is split into consecutive roll segments.
 */
export function planPlot(world: WorldBox, options: PdfPlotOptions = {}): PlotPlan {
    const paperKey = options.paperSize || 'A4';
    const showTB = options.showTitleBlock ?? true;
    const marginL = 20 * MM_TO_PT, marginR = 10 * MM_TO_PT, marginT = 10 * MM_TO_PT, marginB = 10 * MM_TO_PT;
    const innerPad = 15 * MM_TO_PT;
    const tbWFull = 180 * MM_TO_PT;
    const tbH = 36 * MM_TO_PT;
    const ov = TILE_OVERLAP_MM * MM_TO_PT;
    const maxPages = Math.max(1, options.maxPages ?? 64);
    const worldW = Math.max(10, world.maxX - world.minX);
    const worldH = Math.max(10, world.maxY - world.minY);
    const requested = parseScale(options.scale);

    if (paperKey === 'SHEETS') {
        const frames = options.frames ?? [];
        if (frames.length === 0) throw new Error('The drawing has no sheet frames — choose a paper size instead.');
        if (frames.length > maxPages * 4) throw new Error(`Drawing has ${frames.length} sheet frames — too many for one PDF.`);
        const tiles: PlotTile[] = frames.map((f, i) => {
            const pageW = f.paperMm.w * MM_TO_PT, pageH = f.paperMm.h * MM_TO_PT;
            const page = { x: 0, y: 0, width: pageW, height: pageH };
            // keep the frame's aspect: fit its window onto the page at exactly 1:scale when it matches
            const kk = Math.min(pageW / Math.max(1e-9, f.win.maxX - f.win.minX), pageH / Math.max(1e-9, f.win.maxY - f.win.minY));
            const w = (f.win.maxX - f.win.minX) * kk, h = (f.win.maxY - f.win.minY) * kk;
            const draw = { x: (pageW - w) / 2, y: (pageH - h) / 2, width: w, height: h };
            return { pageW, pageH, plot: page, draw, win: f.win, row: 0, col: i, rows: 1, cols: frames.length, tb: { x: 0, y: 0, width: 0, height: 0 } };
        });
        // k differs per sheet; planPlot reports the first, generatePDF recomputes per tile
        const k0 = tiles[0].draw.width / (frames[0].win.maxX - frames[0].win.minX);
        return { tiles, k: k0, scaleLabel: `1:${frames[0].scale}`, tiled: true, roll: false, sheets: true, tileScale: frames.map((f) => `1:${f.scale}`) };
    }

    const rollMm = ROLL_WIDTH_MM[paperKey];
    if (rollMm) {
        const pageH = rollMm * MM_TO_PT;
        const plotH = pageH - marginT - marginB;
        const availH = plotH - innerPad * 2;
        // FIT on a roll: the largest standard reduction that fits across the roll
        let ratio = requested;
        if (ratio == null) {
            const fit = availH / (worldH * MM_TO_PT);
            ratio = fit >= 1 ? 1 : 1 / (STANDARD_DENOMINATORS.find((d) => 1 / d <= fit) ?? Math.ceil(1 / fit));
        }
        const k = ratio * MM_TO_PT;
        const contentH = worldH * k;
        const rows = contentH <= availH ? 1 : Math.ceil((contentH - ov) / (availH - ov));
        // title block sits at the right end of every segment, beside the drawing
        const tbW = showTB ? tbWFull : 0;
        const fixedLen = marginL + innerPad * 2 + (showTB ? tbW + innerPad : 0) + marginR;
        const maxContent = MAX_PAGE_PT - fixedLen;
        const contentW = worldW * k;
        const cols = contentW <= maxContent ? 1 : Math.ceil((contentW - ov) / (maxContent - ov));
        if (rows * cols > maxPages) throw new Error(`Plot needs ${rows * cols} roll segments at ${ratioLabel(ratio)} — choose a smaller scale.`);
        const segW = cols === 1 ? contentW : (contentW - ov) / cols + ov;
        const segH = rows === 1 ? contentH : (contentH - ov) / rows + ov;
        const pageW = Math.max(pageH, fixedLen + segW);
        const tiles: PlotTile[] = [];
        for (let r = 0; r < rows; r++) {
            for (let c = 0; c < cols; c++) {
                const plot = { x: marginL, y: marginB, width: pageW - marginL - marginR, height: plotH };
                const drawW = segW, drawH = rows === 1 ? contentH : segH;
                const draw = {
                    x: marginL + innerPad,
                    y: marginB + innerPad + (rows === 1 ? (availH - contentH) / 2 : 0),
                    width: drawW,
                    height: drawH,
                };
                const wx0 = world.minX + (c * (segW - ov)) / k;
                const wyTop = world.maxY - (r * (segH - ov)) / k;
                const win = { minX: wx0, maxX: wx0 + drawW / k, minY: wyTop - drawH / k, maxY: wyTop };
                const tb = { x: plot.x + plot.width - tbW, y: plot.y, width: tbW, height: tbH };
                tiles.push({ pageW, pageH, plot, draw, win, row: r, col: c, rows, cols, tb });
            }
        }
        return { tiles, k, scaleLabel: ratioLabel(ratio), tiled: true, roll: true };
    }

    // cut sheet
    let [paperW, paperH] = PAPER_SIZES_PT[paperKey] || PAPER_SIZES_PT['A4'];
    if ((options.orientation || 'LANDSCAPE') === 'LANDSCAPE') {
        [paperW, paperH] = [Math.max(paperW, paperH), Math.min(paperW, paperH)];
    } else {
        [paperW, paperH] = [Math.min(paperW, paperH), Math.max(paperW, paperH)];
    }
    const tbW = Math.min(tbWFull, paperW - marginL - marginR);
    const plot = { x: marginL, y: marginB, width: paperW - marginL - marginR, height: paperH - marginT - marginB };
    const tb = { x: plot.x + plot.width - tbW, y: plot.y, width: tbW, height: tbH };
    const availW = plot.width - innerPad * 2;
    const availH = plot.height - innerPad * 2 - (showTB ? tbH * 0.5 : 0);

    const k = requested == null ? Math.min(availW / worldW, availH / worldH) : requested * MM_TO_PT;
    const scaleLabel = requested == null ? `1:${(MM_TO_PT / k).toFixed(1)}` : (options.scale as string);
    const scaledW = worldW * k, scaledH = worldH * k;

    if (scaledW <= availW + 1e-6 && scaledH <= availH + 1e-6) {
        // single page, centred (original layout)
        const ox = plot.x + (plot.width - scaledW) / 2;
        const oy = plot.y + (plot.height + (showTB ? tbH * 0.4 : 0) - scaledH) / 2;
        const draw = { x: ox, y: oy, width: scaledW, height: scaledH };
        return {
            tiles: [{ pageW: paperW, pageH: paperH, plot, draw, win: { minX: world.minX, minY: world.minY, maxX: world.minX + worldW, maxY: world.minY + worldH }, row: 0, col: 0, rows: 1, cols: 1, tb }],
            k, scaleLabel, tiled: false, roll: false,
        };
    }

    // fixed scale larger than the sheet → tile; the title-block band is kept free of drawing
    const tileW = availW;
    const tileH = plot.height - innerPad * 2 - (showTB ? tbH : 0);
    const cols = Math.max(1, Math.ceil((scaledW - ov) / (tileW - ov)));
    const rows = Math.max(1, Math.ceil((scaledH - ov) / (tileH - ov)));
    if (rows * cols > maxPages) throw new Error(`Plot needs ${rows * cols} ${paperKey} sheets at ${scaleLabel} — choose a smaller scale, a larger sheet or roll paper.`);
    // centre the tile grid over the drawing
    const coverW = cols * (tileW - ov) + ov, coverH = rows * (tileH - ov) + ov;
    const gx0 = world.minX - (coverW - scaledW) / 2 / k;
    const gyTop = world.maxY + (coverH - scaledH) / 2 / k;
    const tiles: PlotTile[] = [];
    for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
            const draw = { x: plot.x + innerPad, y: plot.y + innerPad + (showTB ? tbH : 0), width: tileW, height: tileH };
            const wx0 = gx0 + (c * (tileW - ov)) / k;
            const wyTop = gyTop - (r * (tileH - ov)) / k;
            tiles.push({ pageW: paperW, pageH: paperH, plot, draw, win: { minX: wx0, maxX: wx0 + tileW / k, minY: wyTop - tileH / k, maxY: wyTop }, row: r, col: c, rows, cols, tb });
        }
    }
    return { tiles, k, scaleLabel, tiled: true, roll: false };
}

export async function generatePDF(
    entities: CadEntity[],
    layers: Layer[] = [],
    _canvasElement?: HTMLCanvasElement | null,
    options: PdfPlotOptions = {}
): Promise<Uint8Array> {
    const pdfDoc = await PDFDocument.create();
    const font = await pdfDoc.embedFont(StandardFonts.Helvetica);
    const boldFont = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

    const showTB = options.showTitleBlock ?? true;
    const showBorder = options.showGridBorder ?? true;
    const colorMode = options.colorMode || 'MONOCHROME';

    // everything is plotted from the shared primitive decomposition (exactly as drawn)
    const layerMap = new Map<string, Layer>(layers.map((l) => [l.id, l]));
    const plotted = entities
        .filter((e) => e && e.isVisible !== false && e.geometry && isLayerShown(layerMap.get(e.layerId)))
        .map((e) => {
            const prims = geometryPrimitives(e.geometry, options.displayUnits ?? 'mm');
            return { e, prims, bb: primitiveBounds(prims) };
        });
    const wb = options.worldBounds ?? primitiveBounds(plotted.flatMap((x) => x.prims));
    let minX = wb?.minX ?? Infinity, minY = wb?.minY ?? Infinity, maxX = wb?.maxX ?? -Infinity, maxY = wb?.maxY ?? -Infinity;
    if (!Number.isFinite(minX) || !Number.isFinite(maxX) || minX >= maxX || minY >= maxY) {
        minX = 0; maxX = 100; minY = 0; maxY = 100;
    }

    let frames = options.frames;
    if (options.paperSize === 'SHEETS' && !frames) {
        frames = [];
        for (const { e, bb } of plotted) {
            const s = e.sheet;
            if (!s || !bb || !s.paperMm || !(s.scale > 0)) continue;
            frames.push({ win: bb, paperMm: s.paperMm, scale: s.scale, name: s.name });
        }
    }
    const plan = planPlot({ minX, minY, maxX, maxY }, { ...options, frames });
    const total = plan.tiles.length;
    const contourColor = colorMode === 'COLOR' ? rgb(0.2, 0.4, 0.8) : rgb(0, 0, 0);
    const thinColor = colorMode === 'COLOR' ? rgb(0.4, 0.4, 0.4) : rgb(0.1, 0.1, 0.1);
    const thickWeight = 1.4; // ~0.50 mm (ISO 128 outline)
    const thinWeight = 0.7;  // ~0.25 mm (ISO 128 extension/hatch)
    const grey = rgb(0.3, 0.3, 0.3);

    plan.tiles.forEach((t, idx) => {
        const page = pdfDoc.addPage([t.pageW, t.pageH]);
        const { plot } = t;
        const k = plan.sheets ? t.draw.width / (t.win.maxX - t.win.minX) : plan.k;
        const toPdf = (p: Point): Point => ({ x: t.draw.x + (p.x - t.win.minX) * k, y: t.draw.y + (p.y - t.win.minY) * k });

        // ── sheet border & grid zones (DIN EN ISO 5457) ──
        if (showBorder && !plan.sheets) {
            page.drawRectangle({ x: 5 * MM_TO_PT, y: 5 * MM_TO_PT, width: t.pageW - 10 * MM_TO_PT, height: t.pageH - 10 * MM_TO_PT, borderColor: rgb(0.7, 0.7, 0.7), borderWidth: 0.3 });
            page.drawRectangle({ x: plot.x, y: plot.y, width: plot.width, height: plot.height, borderColor: rgb(0, 0, 0), borderWidth: 1.5 });
            // zones of roughly 50 mm (A-sizes use 6×4 on the original layout; long rolls get more columns)
            const cols = plan.roll ? Math.max(6, Math.round(plot.width / (100 * MM_TO_PT))) : 6;
            const rows = plan.roll ? Math.max(4, Math.round(plot.height / (100 * MM_TO_PT))) : 4;
            const colW = plot.width / cols, rowH = plot.height / rows;
            for (let i = 0; i < cols; i++) {
                const numStr = (i + 1).toString();
                const posX = plot.x + colW * i + colW / 2 - 3;
                page.drawText(numStr, { x: posX, y: plot.y + plot.height + 3, size: 7, font: boldFont, color: grey });
                page.drawText(numStr, { x: posX, y: plot.y - 8, size: 7, font: boldFont, color: grey });
            }
            for (let j = 0; j < rows; j++) {
                const letStr = String.fromCharCode(65 + (j % 26));
                const posY = plot.y + plot.height - (rowH * j + rowH / 2 + 3);
                page.drawText(letStr, { x: plot.x - 10, y: posY, size: 7, font: boldFont, color: grey });
                page.drawText(letStr, { x: plot.x + plot.width + 3, y: posY, size: 7, font: boldFont, color: grey });
            }
        }

        // ── vector entities (ISO 128 line weights), clipped to this page's window on tiled output ──
        const pad = 2 / k; // text / line caps may stick out of a primitive box slightly
        if (plan.tiled) page.pushOperators(pushGraphicsState(), rectangle(t.draw.x, t.draw.y, t.draw.width, t.draw.height), clip(), endPath());
        const plotter = new PdfPlotter(page, toPdf, k, font, boldFont);
        for (const { e, prims, bb } of plotted) {
            if (plan.tiled && bb && (bb.maxX < t.win.minX - pad || bb.minX > t.win.maxX + pad || bb.maxY < t.win.minY - pad || bb.minY > t.win.maxY + pad)) continue;
            const annotation = e.geometry.type === 'DIMENSION' || e.geometry.type === 'LEADER' || e.geometry.type === 'TEXT';
            const color = colorMode === 'COLOR' ? hexToPdfRgb(e.color || '#000000') : annotation ? thinColor : contourColor;
            const layerLt = layerMap.get(e.layerId)?.lineType;
            for (const p of prims) plotter.draw(p, color, p.style === 'continuous' && !annotation ? thickWeight : thinWeight, layerLt);
        }
        if (plan.tiled) page.pushOperators(popGraphicsState());

        // ── match marks between tiles / roll segments ──
        if (total > 1 && !plan.sheets) {
            const dash = [6, 3];
            const ovPt = TILE_OVERLAP_MM * MM_TO_PT;
            const sheetNo = (r: number, c: number) => r * t.cols + c + 1;
            const mark = (x1: number, y1: number, x2: number, y2: number) =>
                page.drawLine({ start: { x: x1, y: y1 }, end: { x: x2, y: y2 }, thickness: 0.6, color: grey, dashArray: dash });
            const d = t.draw;
            if (t.col < t.cols - 1) {
                mark(d.x + d.width - ovPt, d.y, d.x + d.width - ovPt, d.y + d.height);
                page.drawText(`MATCH LINE - SHEET ${sheetNo(t.row, t.col + 1)}`, { x: d.x + d.width - ovPt - 4, y: d.y + d.height / 2 - 60, size: 7, font: boldFont, color: grey, rotate: degrees(90) });
            }
            if (t.col > 0) {
                mark(d.x + ovPt, d.y, d.x + ovPt, d.y + d.height);
                page.drawText(`MATCH LINE - SHEET ${sheetNo(t.row, t.col - 1)}`, { x: d.x + ovPt + 10, y: d.y + d.height / 2 - 60, size: 7, font: boldFont, color: grey, rotate: degrees(90) });
            }
            if (t.row < t.rows - 1) {
                mark(d.x, d.y + ovPt, d.x + d.width, d.y + ovPt);
                page.drawText(`MATCH LINE - SHEET ${sheetNo(t.row + 1, t.col)}`, { x: d.x + d.width / 2 - 60, y: d.y + ovPt + 3, size: 7, font: boldFont, color: grey });
            }
            if (t.row > 0) {
                mark(d.x, d.y + d.height - ovPt, d.x + d.width, d.y + d.height - ovPt);
                page.drawText(`MATCH LINE - SHEET ${sheetNo(t.row - 1, t.col)}`, { x: d.x + d.width / 2 - 60, y: d.y + d.height - ovPt - 10, size: 7, font: boldFont, color: grey });
            }
        }

        // ── graphic scale bar (stays valid if the sheet is printed reduced) ──
        if (plan.tiled && showTB) drawScaleBar(page, k, t.tb.x, t.tb.y + t.tb.height + 8 * MM_TO_PT, font, boldFont);

        // ── ISO 7200 title block ──
        if (showTB && !plan.sheets) {
            const d = options.titleBlockData || {};
            const sheet = total > 1 ? `${idx + 1} / ${total}` : d.sheet || '1 / 1';
            drawTitleBlock(page, t.tb, d, d.scale || plan.scaleLabel, sheet, font, boldFont);
        }
    });

    return await pdfDoc.save();
}

/** Graphic scale bar: alternating 5-part bar with a round world length ≈ 100 mm on paper. */
function drawScaleBar(page: PDFPage, k: number, x: number, y: number, font: PDFFont, bold: PDFFont) {
    const targetWorld = (100 * MM_TO_PT) / k; // world mm covered by ~100 mm of paper
    const mag = Math.pow(10, Math.floor(Math.log10(targetWorld)));
    const step = [1, 2, 5, 10].map((m) => m * mag).reverse().find((v) => v <= targetWorld) ?? mag;
    const segs = 5;
    const seg = (step / segs) * k;
    for (let i = 0; i < segs; i++) {
        page.drawRectangle({ x: x + i * seg, y, width: seg, height: 4, color: i % 2 ? rgb(1, 1, 1) : rgb(0, 0, 0), borderColor: rgb(0, 0, 0), borderWidth: 0.4 });
    }
    const label = (v: number) => (step >= 1000 ? `${+(v / 1000).toFixed(2)} m` : `${+v.toFixed(1)} mm`);
    page.drawText('0', { x: x - 2, y: y + 7, size: 6, font });
    page.drawText(label(step), { x: x + segs * seg - 8, y: y + 7, size: 6, font });
    page.drawText('SCALE BAR', { x, y: y - 9, size: 5.5, font: bold, color: rgb(0.3, 0.3, 0.3) });
}

function drawTitleBlock(page: PDFPage, r: Rect, d: TitleBlockData, scaleText: string, sheet: string, font: PDFFont, boldFont: PDFFont) {
    const { x: bx, y: by, width: tbW, height: tbH } = r;
    page.drawRectangle({ x: bx, y: by, width: tbW, height: tbH, borderColor: rgb(0, 0, 0), borderWidth: 1.5, color: rgb(1, 1, 1) });

    page.drawLine({ start: { x: bx, y: by + tbH * 0.55 }, end: { x: bx + tbW, y: by + tbH * 0.55 }, color: rgb(0, 0, 0), thickness: 0.8 });
    page.drawLine({ start: { x: bx, y: by + tbH * 0.28 }, end: { x: bx + tbW, y: by + tbH * 0.28 }, color: rgb(0, 0, 0), thickness: 0.5 });
    page.drawLine({ start: { x: bx + tbW * 0.45, y: by }, end: { x: bx + tbW * 0.45, y: by + tbH * 0.55 }, color: rgb(0, 0, 0), thickness: 0.8 });
    page.drawLine({ start: { x: bx + tbW * 0.72, y: by }, end: { x: bx + tbW * 0.72, y: by + tbH * 0.55 }, color: rgb(0, 0, 0), thickness: 0.5 });
    page.drawLine({ start: { x: bx + tbW * 0.65, y: by + tbH * 0.55 }, end: { x: bx + tbW * 0.65, y: by + tbH }, color: rgb(0, 0, 0), thickness: 0.8 });

    page.drawText(cleanPdfText(d.company || 'ALUCAD OS ENGINEERING'), { x: bx + 6, y: by + tbH - 12, size: 8, font: boldFont, color: rgb(0, 0, 0) });
    page.drawText(cleanPdfText(d.partName || 'ALUCAD 2D MECHANICAL DRAFT'), { x: bx + 6, y: by + tbH - 25, size: 10, font: boldFont, color: rgb(0, 0.2, 0.5) });

    page.drawText('DWG NO:', { x: bx + tbW * 0.65 + 6, y: by + tbH - 12, size: 6, font, color: rgb(0.3, 0.3, 0.3) });
    page.drawText(cleanPdfText(d.drawingNumber || 'ALU-2026-001'), { x: bx + tbW * 0.65 + 6, y: by + tbH - 24, size: 8, font: boldFont });
    page.drawText(cleanPdfText(`REV: ${d.revision || 'A.0'}`), { x: bx + tbW - 35, y: by + tbH - 12, size: 6, font: boldFont });

    page.drawText('MATERIAL:', { x: bx + 6, y: by + tbH * 0.55 - 8, size: 5.5, font, color: rgb(0.3, 0.3, 0.3) });
    page.drawText(cleanPdfText(d.material || 'EN AW-6082-T6 (AlSi1MgMn)'), { x: bx + 6, y: by + tbH * 0.28 + 4, size: 7, font: boldFont });

    page.drawText('TOLERANCE:', { x: bx + tbW * 0.45 + 6, y: by + tbH * 0.55 - 8, size: 5.5, font, color: rgb(0.3, 0.3, 0.3) });
    page.drawText(cleanPdfText(d.generalTolerance || 'ISO 2768-mK'), { x: bx + tbW * 0.45 + 6, y: by + tbH * 0.28 + 4, size: 7, font: boldFont });

    page.drawText('SCALE:', { x: bx + tbW * 0.72 + 6, y: by + tbH * 0.55 - 8, size: 5.5, font, color: rgb(0.3, 0.3, 0.3) });
    page.drawText(cleanPdfText(scaleText), { x: bx + tbW * 0.72 + 6, y: by + tbH * 0.28 + 4, size: 8, font: boldFont });

    const dateStr = d.date || new Date().toISOString().split('T')[0];
    page.drawText(cleanPdfText(`DESIGNED: ${d.designer || 'ALUCALC USER'}  |  DATE: ${dateStr}`), { x: bx + 6, y: by + 8, size: 6, font, color: rgb(0.2, 0.2, 0.2) });

    // ISO 5456-2 first-angle projection symbol
    const projX = bx + tbW * 0.48;
    const projY = by + 9;
    page.drawRectangle({ x: projX, y: projY - 3, width: 8, height: 6, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.5 });
    page.drawCircle({ x: projX + 13, y: projY, size: 3, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.5 });
    page.drawCircle({ x: projX + 13, y: projY, size: 1.5, borderColor: rgb(0.2, 0.2, 0.2), borderWidth: 0.5 });

    page.drawText(cleanPdfText(`SHEET: ${sheet}`), { x: bx + tbW - 48, y: by + 8, size: 6, font: boldFont });
}

function hexToPdfRgb(hex: string): RGB {
    const clean = hex.replace('#', '');
    if (clean.length < 6) return rgb(0, 0, 0);
    const r = parseInt(clean.substring(0, 2), 16) / 255;
    const g = parseInt(clean.substring(2, 4), 16) / 255;
    const b = parseInt(clean.substring(4, 6), 16) / 255;
    return rgb(r || 0, g || 0, b || 0);
}

const fmt = (v: number) => (Number.isFinite(v) ? +v.toFixed(3) : 0);

/** Draws world-space primitives on a PDF page (SVG path syntax, y flipped by pdf-lib). */
class PdfPlotter {
    constructor(
        private readonly page: PDFPage,
        private readonly toPdf: (p: Point) => Point,
        private readonly k: number,
        private readonly font: PDFFont,
        private readonly bold: PDFFont,
    ) {}

    /** page point → SVG path coordinates for drawSvgPath at origin (0, 0) */
    private m(p: Point): string {
        const q = this.toPdf(p);
        return `${fmt(q.x)} ${fmt(-q.y)}`;
    }

    private dash(p: Primitive, layerLinetype?: string): number[] | undefined {
        const name = p.style === 'center' ? 'CENTER' : p.style === 'hidden' ? 'HIDDEN' : p.style === 'dashed' ? 'DASHED'
            : p.style === 'continuous' ? linetypeName(layerLinetype) : 'CONTINUOUS';
        const pat = LINETYPES[name].pattern;
        // dash lengths stay readable on paper whatever the plot scale (pt)
        return pat.length ? pat.map((d) => Math.max(1, Math.abs(d) * 2.834645 * 0.6)) : undefined;
    }

    private stroke(path: string, color: RGB, width: number, dash?: number[]) {
        if (!path) return;
        this.page.drawSvgPath(path, { x: 0, y: 0, borderColor: color, borderWidth: width, borderDashArray: dash, borderLineCap: 1 as any });
    }

    private fill(path: string, color: RGB, opacity = 1) {
        if (!path) return;
        this.page.drawSvgPath(path, { x: 0, y: 0, color, opacity, borderWidth: 0 });
    }

    private polylinePath(points: Point[], bulges: number[] | undefined, closed: boolean): string {
        if (points.length === 0) return '';
        let d = `M ${this.m(points[0])}`;
        const n = points.length;
        const segs = closed ? n : n - 1;
        for (let i = 0; i < segs; i++) {
            const a = points[i], b = points[(i + 1) % n];
            const bulge = bulges?.[i] ?? 0;
            const arc = Math.abs(bulge) > 1e-12 ? bulgeArc(a, b, bulge) : null;
            if (arc) {
                const r = fmt(arc.r * this.k);
                d += ` A ${r} ${r} 0 ${Math.abs(arc.sweep) > Math.PI ? 1 : 0} ${arc.sweep > 0 ? 0 : 1} ${this.m(b)}`;
            } else {
                d += ` L ${this.m(b)}`;
            }
        }
        return closed ? `${d} Z` : d;
    }

    draw(p: Primitive, color: RGB, width: number, layerLinetype?: string) {
        const dash = this.dash(p, layerLinetype);
        switch (p.kind) {
            case 'line':
                this.stroke(`M ${this.m(p.a)} L ${this.m(p.b)}`, color, width, dash);
                break;
            case 'circle': {
                const r = fmt(p.r * this.k);
                const a = { x: p.c.x + p.r, y: p.c.y }, b = { x: p.c.x - p.r, y: p.c.y };
                const path = `M ${this.m(a)} A ${r} ${r} 0 1 0 ${this.m(b)} A ${r} ${r} 0 1 0 ${this.m(a)} Z`;
                if (p.fill) this.fill(path, color); else this.stroke(path, color, width, dash);
                break;
            }
            case 'arc': {
                const sweep = ccwSweep(p.start, p.end);
                const s = { x: p.c.x + p.r * Math.cos(p.start), y: p.c.y + p.r * Math.sin(p.start) };
                const e = { x: p.c.x + p.r * Math.cos(p.start + sweep), y: p.c.y + p.r * Math.sin(p.start + sweep) };
                const r = fmt(p.r * this.k);
                this.stroke(`M ${this.m(s)} A ${r} ${r} 0 ${sweep > Math.PI ? 1 : 0} 0 ${this.m(e)}`, color, width, dash);
                break;
            }
            case 'ellipse': {
                const at = (t: number) => {
                    const lx = p.rx * Math.cos(t), ly = p.ry * Math.sin(t);
                    return { x: p.c.x + lx * Math.cos(p.rotation) - ly * Math.sin(p.rotation), y: p.c.y + lx * Math.sin(p.rotation) + ly * Math.cos(p.rotation) };
                };
                const rx = fmt(p.rx * this.k), ry = fmt(p.ry * this.k), rot = fmt((-p.rotation * 180) / Math.PI);
                if (p.sweep >= TAU - 1e-9) {
                    const a = at(0), b = at(Math.PI);
                    this.stroke(`M ${this.m(a)} A ${rx} ${ry} ${rot} 1 0 ${this.m(b)} A ${rx} ${ry} ${rot} 1 0 ${this.m(a)} Z`, color, width, dash);
                } else {
                    this.stroke(`M ${this.m(at(p.start))} A ${rx} ${ry} ${rot} ${p.sweep > Math.PI ? 1 : 0} 0 ${this.m(at(p.start + p.sweep))}`, color, width, dash);
                }
                break;
            }
            case 'polyline': {
                const path = this.polylinePath(p.points, p.bulges, p.closed);
                if (p.fill) this.fill(path, color); else this.stroke(path, color, width, dash);
                break;
            }
            case 'spline': {
                if (p.beziers.length === 0) break;
                let d = `M ${this.m(p.beziers[0].p0)}`;
                for (const s of p.beziers) d += ` C ${this.m(s.c1)} ${this.m(s.c2)} ${this.m(s.p1)}`;
                this.stroke(p.closed ? `${d} Z` : d, color, width, dash);
                break;
            }
            case 'text': {
                const text = cleanPdfText(p.content);
                if (!text) break;
                const size = Math.max(3, p.height * this.k);
                const f = p.bold ? this.bold : this.font;
                const w = f.widthOfTextAtSize(text, size);
                // top-anchored text → baseline, then horizontal alignment along the text direction
                const shift = p.align === 'center' ? -w / 2 : p.align === 'right' ? -w : 0;
                const top = this.toPdf(p.position);
                const c = Math.cos(p.rotation), s = Math.sin(p.rotation);
                const capH = size * 0.72;
                const x = top.x + shift * c + capH * s;
                const y = top.y + shift * s - capH * c;
                this.page.drawText(text, { x, y, size, font: f, color, rotate: degrees((p.rotation * 180) / Math.PI) });
                break;
            }
            case 'point': {
                const q = this.toPdf(p.p);
                this.page.drawCircle({ x: q.x, y: q.y, size: 0.8, color });
                break;
            }
            case 'hatch': {
                if (p.pattern === 'SOLID') {
                    this.fill(p.rings.map((r) => this.polylinePath(r, undefined, true)).join(' '), color, 0.35);
                    break;
                }
                const { segments } = hatchSegments(p.rings, p.pattern, p.scale, p.angle);
                // one path per few hundred segments keeps the content stream compact
                for (let i = 0; i < segments.length; i += 400) {
                    const d = segments.slice(i, i + 400).map(([a, b]) => `M ${this.m(a)} L ${this.m(b)}`).join(' ');
                    this.stroke(d, color, Math.min(width, 0.5));
                }
                break;
            }
        }
    }
}

function cleanPdfText(str: string): string {
    if (!str) return '';
    return str
        .replace(/[\r\n]+/g, ' ')
        .replace(/⌀/g, 'Ø')
        .replace(/[^\x20-\x7E\xA0-\xFF]/g, (char) => {
            const map: Record<string, string> = {
                'ı': 'i', 'İ': 'I', 'ş': 's', 'Ş': 'S', 'ğ': 'g', 'Ğ': 'G',
                'ü': 'u', 'Ü': 'U', 'ö': 'o', 'Ö': 'O', 'ç': 'c', 'Ç': 'C',
                '—': '-', '–': '-', '“': '"', '”': '"', '‘': "'", '’': "'",
                '±': '+/-', '°': ' deg', 'µ': 'u'
            };
            return map[char] || '';
        });
}
