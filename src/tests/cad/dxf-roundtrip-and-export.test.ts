/**
 * DXF export → import round trip (lines, arcs, circles, polylines, points, layers, linear
 * dimensions) and SVG / PDF export smoke tests for the 2D CAD.
 */
import { describe, expect, it } from 'vitest';
import type { CadEntity, Layer } from '../../cad/kernel/types';
import { createArcEntity, createCircleEntity, createLineEntity, createPointEntity, createPolylineEntity } from '../../cad/kernel/types';
import { generateDXF } from '../../cad/dxf/DxfGenerator';
import { parseDXF } from '../../cad/dxf/DxfParser';
import { generateSVG } from '../../cad/export/SvgGenerator';
import { generatePDF } from '../../cad/export/PdfGenerator';

const LAYERS: Layer[] = [
    { id: 'layer-0', name: '0', color: '#ffffff', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 1 },
    { id: 'layer-contour', name: 'CONTOUR', color: '#ff0000', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 1 },
    { id: 'layer-axis', name: 'AXIS', color: '#00ff00', visible: true, locked: false, frozen: false, lineType: 'CENTER', lineWeight: 1 },
];

const dim = (id: string, start: { x: number; y: number }, end: { x: number; y: number }, off: number): CadEntity => {
    const len = Math.hypot(end.x - start.x, end.y - start.y);
    const nx = -(end.y - start.y) / len, ny = (end.x - start.x) / len;
    return {
        id, layerId: 'layer-0', color: '#ffcc00', isVisible: true, isSelected: false,
        geometry: { type: 'DIMENSION', start, end, value: len, text: undefined, offset: off, textPoint: { x: (start.x + end.x) / 2 + nx * off, y: (start.y + end.y) / 2 + ny * off } } as any,
    };
};

function sample(): CadEntity[] {
    return [
        createLineEntity({ x: 0, y: 0 }, { x: 100, y: 0 }, 'layer-contour', '#ff0000'),
        createLineEntity({ x: 100, y: 0 }, { x: 100, y: 60 }, 'layer-contour', '#ff0000'),
        createCircleEntity({ x: 50, y: 30 }, 12.5, 'layer-contour', '#ff0000'),
        createArcEntity({ x: 20, y: 40 }, 8, 0.25, 2.5, 'layer-0', '#ffffff'),
        createPolylineEntity([{ x: 0, y: 70 }, { x: 30, y: 70 }, { x: 30, y: 90 }, { x: 0, y: 90 }], true, 'layer-0', '#ffffff'),
        createPolylineEntity([{ x: 40, y: 70 }, { x: 60, y: 80 }, { x: 80, y: 70 }], false, 'layer-0', '#ffffff'),
        createLineEntity({ x: 50, y: -10 }, { x: 50, y: 70 }, 'layer-axis', '#00ff00'),
        createPointEntity(5, 5, 'layer-0', '#ffffff'),
    ];
}

const close = (a: number, b: number, tol = 1e-6) => Math.abs(a - b) < tol;
const ptEq = (p: any, q: any) => close(p.x, q.x) && close(p.y, q.y);

describe('DXF round trip', () => {
    const src = sample();
    const dxf = generateDXF(src, LAYERS);
    const back = parseDXF(dxf);

    it('produces a parseable file without warnings', () => {
        expect(dxf.startsWith('0\r\nSECTION')).toBe(true);
        expect(dxf.trimEnd().endsWith('EOF')).toBe(true);
        expect(back.warnings).toEqual([]);
    });

    it('preserves lines with their endpoints and layers', () => {
        const lines = back.entities.filter((e) => e.geometry.type === 'LINE');
        for (const s of src.filter((e) => e.geometry.type === 'LINE')) {
            const g = s.geometry as any;
            const m = lines.find((l) => ptEq((l.geometry as any).start, g.start) && ptEq((l.geometry as any).end, g.end));
            expect(m, `line ${JSON.stringify(g)}`).toBeTruthy();
            expect(back.layers.find((l) => l.id === m!.layerId)?.name).toBe(LAYERS.find((l) => l.id === s.layerId)!.name);
        }
    });

    it('preserves circles and arcs (centre, radius, angles)', () => {
        const c = back.entities.find((e) => e.geometry.type === 'CIRCLE')!.geometry as any;
        expect(ptEq(c.center, { x: 50, y: 30 })).toBe(true);
        expect(c.radius).toBeCloseTo(12.5, 9);
        const a = back.entities.find((e) => e.geometry.type === 'ARC')!.geometry as any;
        expect(ptEq(a.center, { x: 20, y: 40 })).toBe(true);
        expect(a.radius).toBeCloseTo(8, 9);
        expect(a.startAngle).toBeCloseTo(0.25, 6);
        expect(a.endAngle).toBeCloseTo(2.5, 6);
    });

    it('preserves open and closed polylines vertex by vertex', () => {
        const polys = back.entities.filter((e) => e.geometry.type === 'POLYLINE').map((e) => e.geometry as any);
        const closed = polys.find((p) => p.closed)!;
        const open = polys.find((p) => !p.closed)!;
        expect(closed.vertices).toHaveLength(4);
        expect(open.vertices).toHaveLength(3);
        expect(ptEq(closed.vertices[2], { x: 30, y: 90 })).toBe(true);
        expect(ptEq(open.vertices[1], { x: 60, y: 80 })).toBe(true);
    });

    it('preserves points', () => {
        const p = back.entities.find((e) => e.geometry.type === 'POINT')!.geometry as any;
        expect(ptEq(p, { x: 5, y: 5 })).toBe(true);
    });

    it('preserves the layer table (names, colours, linetypes visible in the file)', () => {
        const names = back.layers.map((l) => l.name);
        expect(names).toEqual(expect.arrayContaining(['0', 'CONTOUR', 'AXIS']));
        expect(back.layers.find((l) => l.name === 'CONTOUR')!.color.toLowerCase()).toBe('#ff0000');
        expect(dxf).toMatch(/AXIS[\s\S]{0,80}CENTER/);
    });

    it('entity counts match for the geometric types', () => {
        const count = (list: CadEntity[], t: string) => list.filter((e) => e.geometry.type === t).length;
        for (const t of ['LINE', 'CIRCLE', 'ARC', 'POLYLINE', 'POINT']) expect(count(back.entities, t), t).toBe(count(src, t));
    });
});

describe('DXF linear dimensions', () => {
    const d = dim('d1', { x: 0, y: 0 }, { x: 80, y: 0 }, 12);
    const aligned = dim('d2', { x: 0, y: 0 }, { x: 30, y: 40 }, -8);

    it('associative DIMENSION export re-imports as a DIMENSION entity with its value and position', () => {
        const back = parseDXF(generateDXF([d, aligned], LAYERS, { explodeDimensions: false }));
        const dims = back.entities.filter((e) => e.geometry.type === 'DIMENSION').map((e) => e.geometry as any);
        expect(dims).toHaveLength(2);
        const h = dims.find((g) => close(g.value, 80))!;
        expect(h).toBeTruthy();
        expect(ptEq(h.start, { x: 0, y: 0 })).toBe(true);
        expect(ptEq(h.end, { x: 80, y: 0 })).toBe(true);
        // dimension line offset survives (text point projects 12 mm off the measured edge)
        expect(h.textPoint.y).toBeCloseTo(12, 6);
        const a = dims.find((g) => close(g.value, 50))!;
        expect(a).toBeTruthy();
        const nx = -40 / 50, ny = 30 / 50;
        expect((a.textPoint.x - a.start.x) * nx + (a.textPoint.y - a.start.y) * ny).toBeCloseTo(-8, 6);
        // and no duplicated block graphics were imported next to it
        expect(back.entities.filter((e) => e.geometry.type !== 'DIMENSION')).toHaveLength(0);
    });

    it('exploded dimensions (default) come back as lines and text', () => {
        const back = parseDXF(generateDXF([d], LAYERS));
        expect(back.entities.some((e) => e.geometry.type === 'DIMENSION')).toBe(false);
        expect(back.entities.filter((e) => e.geometry.type === 'LINE').length).toBeGreaterThanOrEqual(3);
        expect(back.entities.some((e) => e.geometry.type === 'TEXT' && /80/.test((e.geometry as any).content))).toBe(true);
    });
});

describe('SVG / PDF export smoke tests', () => {
    const ents = [...sample(), dim('d1', { x: 0, y: 0 }, { x: 100, y: 0 }, 10)];

    it('SVG is well-formed and contains every visible entity kind', () => {
        const svg = generateSVG(ents, LAYERS, { theme: 'light' });
        expect(svg.startsWith('<?xml') || svg.startsWith('<svg')).toBe(true);
        expect(svg).toContain('</svg>');
        expect(svg).toMatch(/viewBox="[-\d. ]+"/);
        expect((svg.match(/<(line|path|polyline|polygon|circle)\b/g) ?? []).length).toBeGreaterThanOrEqual(8);
        expect(svg).toMatch(/100(\.0+)?/); // dimension value text
        expect(svg).not.toMatch(/NaN|undefined/);
    });

    it('SVG skips hidden layers', () => {
        const hidden = LAYERS.map((l) => (l.id === 'layer-axis' ? { ...l, visible: false } : l));
        const a = generateSVG(ents, LAYERS);
        const b = generateSVG(ents, hidden);
        expect(b.length).toBeLessThan(a.length);
    });

    it('PDF is a valid single-page document with drawing content', async () => {
        const bytes = await generatePDF(ents, LAYERS, null, { paperSize: 'A4', showTitleBlock: true });
        const head = new TextDecoder().decode(bytes.slice(0, 8));
        expect(head.startsWith('%PDF-')).toBe(true);
        const tail = new TextDecoder().decode(bytes.slice(-32));
        expect(tail).toContain('%%EOF');
        expect(bytes.length).toBeGreaterThan(2000);
        const { PDFDocument } = await import('pdf-lib');
        const doc = await PDFDocument.load(bytes);
        expect(doc.getPageCount()).toBe(1);
    });
});
