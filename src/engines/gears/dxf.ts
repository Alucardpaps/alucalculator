/**
 * AluCAD OS — DXF (R12 / AC1009) writer for exact gear & pulley outlines. No React / DOM.
 * Curves are dense polylines produced with a chord tolerance (default 0.001 mm), so the
 * chord error stays far below 0.005 mm at any module. Units: millimetres ($INSUNITS = 4).
 */

import type { Pt } from './envelope';
import type { GearOutline } from './involuteGear';

function polyline(loop: Pt[], layer: string, color: number): string {
    const out = ['0', 'POLYLINE', '8', layer, '62', String(color), '66', '1', '70', '1', '10', '0', '20', '0', '30', '0'];
    for (const p of loop) out.push('0', 'VERTEX', '8', layer, '10', p.x.toFixed(6), '20', p.y.toFixed(6), '30', '0');
    out.push('0', 'SEQEND', '8', layer);
    return out.join('\n');
}

function text(x: number, y: number, h: number, s: string, layer: string): string {
    return ['0', 'TEXT', '8', layer, '10', x.toFixed(3), '20', y.toFixed(3), '30', '0', '40', h.toFixed(3), '1', s].join('\n');
}

function circle(c: Pt, r: number, layer: string, color: number): string {
    return ['0', 'CIRCLE', '8', layer, '62', String(color), '10', c.x.toFixed(6), '20', c.y.toFixed(6), '30', '0', '40', r.toFixed(6)].join('\n');
}

export interface DxfTableRow {
    label: string;
    value: string;
}

export interface DxfDrawing {
    outline: GearOutline;
    /** Reference circles drawn on a construction layer (e.g. d, db, PD). */
    referenceCircles?: { r: number; layer: string }[];
    /** Manufacturing table (ISO 1340 / DIN 3966 style) written as TEXT. */
    table?: DxfTableRow[];
    title?: string;
}

export function outlineToDxf(drawing: DxfDrawing): string {
    const ents: string[] = [];
    ents.push(polyline(drawing.outline.outer, 'PROFILE', 7));
    for (const h of drawing.outline.holes) ents.push(polyline(h, 'PROFILE', 7));
    for (const c of drawing.referenceCircles ?? []) ents.push(circle({ x: 0, y: 0 }, c.r, c.layer, 8));
    let maxR = 0;
    for (const p of drawing.outline.outer) maxR = Math.max(maxR, Math.hypot(p.x, p.y));
    if (drawing.table?.length) {
        const h = Math.max(2.5, maxR * 0.035);
        const x0 = maxR * 1.25;
        let y = maxR;
        if (drawing.title) {
            ents.push(text(x0, y, h * 1.3, drawing.title, 'TABLE'));
            y -= h * 2.2;
        }
        for (const row of drawing.table) {
            ents.push(text(x0, y, h, row.label, 'TABLE'));
            ents.push(text(x0 + h * 16, y, h, row.value, 'TABLE'));
            y -= h * 1.7;
        }
    }
    const header = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC'].join('\n');
    const tables = [
        '0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', '4',
        ...['PROFILE', 'REFERENCE', 'TABLE', 'CENTER'].flatMap((n, i) => ['0', 'LAYER', '2', n, '70', '0', '62', String([7, 8, 3, 1][i]), '6', 'CONTINUOUS']),
        '0', 'ENDTAB', '0', 'ENDSEC',
    ].join('\n');
    return [header, tables, '0\nSECTION\n2\nENTITIES', ...ents, '0\nENDSEC\n0\nEOF'].join('\n');
}
