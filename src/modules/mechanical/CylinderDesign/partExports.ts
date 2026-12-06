/**
 * src/modules/mechanical/CylinderDesign/partExports.ts
 *
 * Exports of the 1:1 part sheets (partDrawings.ts): DXF per part (src/export/dxf DxfWriter),
 * CSV of every dimension and tolerance, and a PDF drawing set — one ISO 5457 sheet per part with
 * the ISO 7200 title block of the 2D CAD PDF generator, at a standard ISO 5455 scale.
 */

import { DxfWriter } from '@/export/dxf/dxf-writer';
import type { CadEntity } from '@/cad/kernel/types';
import { toleranceText, type DrawingLayer, type PartSheet } from './partDrawings';

const DXF_LAYER: Record<DrawingLayer, string> = {
    outline: 'PART_CONTOUR',
    hidden: 'BEND',          // dashed
    center: 'REFERENCE',     // centre line
    dim: 'DIMENSIONS',
    text: 'DIMENSIONS',
};

/** DXF of one part at 1:1, millimetres. */
export function partSheetDxf(sheet: PartSheet): string {
    const dxf = new DxfWriter();
    for (const p of sheet.prims) {
        if (p.k === 'line') dxf.addLine(p.x1, p.y1, p.x2, p.y2, DXF_LAYER[p.layer]);
        else if (p.k === 'circle') dxf.addCircle(p.cx, p.cy, p.r, DXF_LAYER[p.layer]);
        else dxf.addText(p.x, p.y, p.h, p.text, DXF_LAYER[p.layer]);
    }
    // feature table under the view, so the DXF carries the tolerances too
    const { minX, minY } = sheet.bounds;
    const h = 3;
    sheet.features.forEach((f, i) => {
        const tol = toleranceText(f);
        const nominal = Number.isFinite(f.nominal_mm) ? String(f.nominal_mm) : '';
        dxf.addText(minX, minY - 10 - i * (h * 1.6), h, `${f.label}: ${nominal} ${tol}${f.ra_um ? ` Ra ${f.ra_um}` : ''}${f.verified ? '' : ' [not verified]'}`, 'DIMENSIONS');
    });
    return dxf.end();
}

const csvCell = (v: string | number) => {
    const s = String(v);
    return /[",;\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

/** CSV of every dimension of every part (one row per feature). */
export function partSheetsCsv(sheets: readonly PartSheet[]): string {
    const head = ['part', 'feature', 'nominal_mm', 'spec', 'upper_mm', 'lower_mm', 'ra_um', 'tier', 'verified', 'source'];
    const rows = sheets.flatMap((s) =>
        s.features.map((f) => [
            s.name, f.label, Number.isFinite(f.nominal_mm) ? f.nominal_mm : '', f.spec,
            Number.isFinite(f.upper_mm) ? f.upper_mm.toFixed(3) : '', Number.isFinite(f.lower_mm) ? f.lower_mm.toFixed(3) : '',
            f.ra_um ?? '', f.tier, f.verified ? 'yes' : 'no', f.source,
        ]),
    );
    return [head, ...rows].map((r) => r.map(csvCell).join(',')).join('\n') + '\n';
}

/** Smallest ISO 5455 reduction scale that fits the view on an A3 landscape sheet. */
export function drawingScale(sheet: PartSheet): string {
    const w = sheet.bounds.maxX - sheet.bounds.minX;
    const h = sheet.bounds.maxY - sheet.bounds.minY + 12 * (sheet.features.length + 2);
    for (const den of [1, 2, 5, 10, 20, 50]) if (w / den <= 370 && h / den <= 200) return `1:${den}`;
    return '1:100';
}

function toEntities(sheet: PartSheet): CadEntity[] {
    const base = { layerId: '0', color: '#000000', isVisible: true, isSelected: false };
    const out: CadEntity[] = [];
    sheet.prims.forEach((p, i) => {
        if (p.k === 'line') out.push({ ...base, id: `l${i}`, geometry: { type: 'LINE', start: { x: p.x1, y: p.y1 }, end: { x: p.x2, y: p.y2 } } } as CadEntity);
        else if (p.k === 'circle') out.push({ ...base, id: `c${i}`, geometry: { type: 'CIRCLE', center: { x: p.cx, y: p.cy }, radius: p.r } } as CadEntity);
        else out.push({
            ...base, id: `t${i}`,
            geometry: { type: 'TEXT', position: { x: p.x, y: p.y }, content: p.text, fontSize: p.h, fontFamily: 'Helvetica', rotation: 0, justification: p.anchor === 'start' ? 'left' : p.anchor === 'end' ? 'right' : 'center', bold: false, italic: false },
        } as CadEntity);
    });
    // dimension / tolerance table below the view (in model mm, scaled with the view)
    const { minX, minY } = sheet.bounds;
    const den = Number(drawingScale(sheet).split(':')[1]) || 1;
    const h = 2.5 * den;
    sheet.features.forEach((f, i) => {
        const nominal = Number.isFinite(f.nominal_mm) ? String(f.nominal_mm) : '';
        out.push({
            ...base, id: `f${i}`,
            geometry: { type: 'TEXT', position: { x: minX, y: minY - h * 3 - i * h * 1.6 }, content: `${f.label}: ${nominal} ${toleranceText(f)}${f.ra_um ? ` Ra ${f.ra_um}` : ''}${f.verified ? '' : ' [not verified]'}`, fontSize: h, fontFamily: 'Helvetica', rotation: 0, justification: 'left', bold: false, italic: false },
        } as CadEntity);
    });
    return out;
}

/** PDF drawing set: one A3 sheet per part with the ISO 7200 title block. */
export async function partSheetsPdf(sheets: readonly PartSheet[], meta: { drawingNumber: string; designer?: string }): Promise<Uint8Array> {
    const [{ generatePDF }, { PDFDocument }] = await Promise.all([import('@/cad/export/PdfGenerator'), import('pdf-lib')]);
    const set = await PDFDocument.create();
    let n = 0;
    for (const sheet of sheets) {
        n += 1;
        const scale = drawingScale(sheet);
        const bytes = await generatePDF(toEntities(sheet), [], null, {
            paperSize: 'A3',
            orientation: 'LANDSCAPE',
            scale,
            showTitleBlock: true,
            showGridBorder: true,
            colorMode: 'MONOCHROME',
            titleBlockData: {
                partName: sheet.name,
                drawingNumber: `${meta.drawingNumber}-${String(n).padStart(2, '0')}`,
                revision: 'A',
                material: sheet.material,
                designer: meta.designer ?? 'AluCAD OS',
                date: new Date().toISOString().slice(0, 10),
                sheet: `${n}/${sheets.length}`,
                generalTolerance: 'ISO 2768-m',
                scale,
            },
        });
        const doc = await PDFDocument.load(bytes);
        const pages = await set.copyPages(doc, doc.getPageIndices());
        pages.forEach((p) => set.addPage(p));
    }
    return set.save();
}
