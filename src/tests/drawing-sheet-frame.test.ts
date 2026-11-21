import { describe, it, expect } from 'vitest';
import {
  sheetGeometry,
  frameLayout,
  renderSheetFrameSvg,
  projectionSymbolSvg,
  revisionTableSvg,
  chooseScale,
  zoneOf,
  type SheetSize,
  type SheetOrientation,
} from '../design-studio/drawing/sheetFrame';

const pal = { primary: '#111', secondary: '#222', text: '#333', text2: '#444', bg: '#fff' };
const sizes: SheetSize[] = ['A4', 'A3', 'A2', 'A1', 'A0'];
const orients: SheetOrientation[] = ['landscape', 'portrait'];

function balanced(svg: string): boolean {
  const stack: string[] = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(svg))) {
    if (m[4] === '/') continue;
    if (m[1] === '/') {
      if (stack.pop() !== m[2]) return false;
    } else stack.push(m[2]);
  }
  return stack.length === 0;
}

describe('sheet geometry', () => {
  it('ISO 216 sizes', () => {
    const a0 = sheetGeometry('A0', 'portrait');
    expect([a0.paperW, a0.paperH]).toEqual([841, 1189]);
    const a4 = sheetGeometry('A4', 'landscape');
    expect([a4.paperW, a4.paperH]).toEqual([297, 210]);
    expect(a4.W).toBeCloseTo(840, 6);
    expect(a4.H).toBeCloseTo(594, 6);
    const a2 = sheetGeometry('A2', 'landscape');
    expect(a2.W).toBeCloseTo(1680, 6);
    expect(a2.H).toBeCloseTo(1188, 6);
  });
  it('constant unitsPerMm', () => {
    for (const s of sizes) for (const o of orients) expect(sheetGeometry(s, o).unitsPerMm).toBeCloseTo(1188 / 420, 12);
  });
});

describe('frame and zones', () => {
  it('left margin 20 mm, others 10 mm', () => {
    const g = sheetGeometry('A3', 'landscape');
    const f = frameLayout(g);
    expect(f.x0 / g.unitsPerMm).toBeCloseTo(20, 9);
    expect(f.y0 / g.unitsPerMm).toBeCloseTo(10, 9);
    expect((g.W - f.x1) / g.unitsPerMm).toBeCloseTo(10, 1);
    expect((g.H - f.y1) / g.unitsPerMm).toBeCloseTo(10, 1);
  });
  it('even counts, field length 25-75 mm, labels skip I and O', () => {
    for (const s of sizes)
      for (const o of orients) {
        const g = sheetGeometry(s, o);
        const f = frameLayout(g);
        expect(f.cols % 2).toBe(0);
        expect(f.rows % 2).toBe(0);
        const cl = (f.x1 - f.x0) / g.unitsPerMm / f.cols;
        const rl = (f.y1 - f.y0) / g.unitsPerMm / f.rows;
        for (const l of [cl, rl]) {
          expect(l).toBeGreaterThanOrEqual(25);
          expect(l).toBeLessThanOrEqual(75);
        }
        expect(f.colLabels[0]).toBe('1');
        expect(f.rowLabels[0]).toBe('A');
        expect(f.rowLabels).not.toContain('I');
        expect(f.rowLabels).not.toContain('O');
        expect(new Set(f.rowLabels).size).toBe(f.rows);
      }
  });
  it('zoneOf', () => {
    const g = sheetGeometry('A3', 'landscape');
    const f = frameLayout(g);
    expect(zoneOf(g, f, f.x0 + 1, f.y0 + 1)).toBe('A1');
    expect(zoneOf(g, f, f.x1 - 1, f.y1 - 1)).toBe(`${f.rowLabels[f.rows - 1]}${f.cols}`);
    expect(zoneOf(g, f, -50, -50)).toBe('A1');
  });
  it('frame SVG is balanced and tagged', () => {
    const svg = renderSheetFrameSvg(sheetGeometry('A3', 'landscape'), pal);
    expect(svg).toContain('data-layer="BORDER"');
    expect(balanced(svg)).toBe(true);
    expect(balanced(renderSheetFrameSvg(sheetGeometry('A4', 'portrait'), pal, { showZones: false }))).toBe(true);
  });
});

describe('scales', () => {
  it('chooseScale', () => {
    expect(chooseScale(0.7)).toBe(0.5);
    expect(chooseScale(1)).toBe(1);
    expect(chooseScale(3.2)).toBe(2);
    expect(chooseScale(0.3)).toBe(0.2);
    expect(chooseScale(0.3, { allowIntermediate: true })).toBe(0.25);
  });
});

describe('projection symbol', () => {
  it('methods differ, each has 2 circles and 1 polygon', () => {
    const a = projectionSymbolSvg('first-angle', 10, pal);
    const b = projectionSymbolSvg('third-angle', 10, pal);
    expect(a.svg).not.toBe(b.svg);
    for (const s of [a, b]) {
      expect((s.svg.match(/<circle/g) || []).length).toBe(2);
      expect((s.svg.match(/<polygon/g) || []).length).toBe(1);
      expect(balanced(s.svg)).toBe(true);
      expect(s.w).toBeCloseTo(30, 9);
    }
  });
});

describe('revision table', () => {
  const labels = { rev: 'Rev', date: 'Date', desc: 'Description', by: 'By' };
  it('height = header + rows x 5 mm, max 6 rows', () => {
    const u = 1188 / 420;
    const rows = Array.from({ length: 8 }, (_, i) => ({
      rev: String.fromCharCode(65 + i),
      date: '2026-01-01',
      description: 'Changed a & b < c ' + 'x'.repeat(80),
    }));
    const t3 = revisionTableSvg(rows.slice(0, 3), 100, 500, 300, pal, labels);
    expect(t3.h).toBeCloseTo(4 * 5 * u, 6);
    const t8 = revisionTableSvg(rows, 100, 500, 300, pal, labels);
    expect(t8.h).toBeCloseTo(7 * 5 * u, 6);
    expect(revisionTableSvg([], 0, 100, 200, pal, labels).h).toBeCloseTo(5 * u, 6);
    expect(t8.svg).toContain('data-layer="TITLE_BLOCK"');
    expect(t8.svg).toContain('…');
    expect(balanced(t8.svg)).toBe(true);
  });
});
