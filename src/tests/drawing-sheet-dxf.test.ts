import { describe, it, expect } from 'vitest';
import DxfParser from 'dxf-parser';
import { sheetSvgToDxf, sheetSvgsToDxfFiles } from '@/design-studio/drawing/sheetSvgToDxf';
import { generateTechnicalDrawingSVG } from '@/design-studio/technicalDrawingGenerator';
import { calculateAssemblyMassProperties } from '@/design-studio/materialsEngine';
import type { DesignPart } from '@/design-studio/designStore';

const K = 420 / 1188; // A3 landscape: 1188 sheet units = 420 mm

type Pair = [number, string];
interface Ent { type: string; g: Pair[]; first(code: number): string | undefined; all(code: number): number[] }

/** Minimal group-code reader for the ENTITIES section (independent of dxf-parser). */
function entities(dxf: string): Ent[] {
  const lines = dxf.split('\n');
  const pairs: Pair[] = [];
  for (let i = 0; i + 1 < lines.length; i += 2) pairs.push([Number(lines[i]), lines[i + 1]]);
  const start = pairs.findIndex((p, i) => p[0] === 2 && p[1] === 'ENTITIES' && pairs[i - 1]?.[1] === 'SECTION');
  const out: Ent[] = [];
  let cur: Ent | null = null;
  for (let i = start + 1; i < pairs.length; i++) {
    const [c, v] = pairs[i];
    if (c === 0) {
      if (v === 'ENDSEC') break;
      cur = { type: v, g: [], first: (code) => cur === null ? undefined : undefined, all: () => [] };
      const self = cur;
      self.first = (code: number) => self.g.find(p => p[0] === code)?.[1];
      self.all = (code: number) => self.g.filter(p => p[0] === code).map(p => Number(p[1]));
      out.push(self);
    } else cur?.g.push([c, v]);
  }
  return out;
}

const SHEET = (inner: string) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1188 840">${inner}</svg>`;

describe('sheetSvgToDxf (Heuristic Tier: R12 DXF export of the drawing sheet)', () => {
  it('maps layers, linetypes, mm scale, Y flip, circle radius and text codes', () => {
    const r = sheetSvgToDxf(SHEET(`
      <defs><marker id="a"><path d="M0 0 L10 5" stroke="#000"/></marker></defs>
      <g transform="translate(100 200)">
        <line data-layer="VISIBLE" x1="0" y1="0" x2="100" y2="0" stroke="#000" stroke-width="1.2"/>
        <line data-layer="HIDDEN" x1="0" y1="10" x2="100" y2="10" stroke="#000" stroke-dasharray="4 2"/>
        <circle data-layer="CENTER" cx="50" cy="50" r="10" fill="none" stroke="#f00"/>
        <text x="10" y="20" transform="rotate(-90 10 20)" font-size="10" text-anchor="middle">&#216;9 THRU &#177;0.1 45&#176;</text>
      </g>`));
    expect(r.layers).toMatchObject({ VISIBLE: 1, HIDDEN: 1, CENTER: 1, TEXT: 1 });
    const d = r.dxf;
    expect(d).toMatch(/2\nVISIBLE\n70\n0\n62\n7\n6\nCONTINUOUS/);
    expect(d).toMatch(/2\nHIDDEN\n70\n0\n62\n8\n6\nDASHED/);
    expect(d).toMatch(/2\nCENTER\n70\n0\n62\n1\n6\nCENTER/);
    expect(d).toContain('$INSUNITS\n70\n4');

    const ents = entities(d);
    const line = ents.find(e => e.type === 'LINE' && e.first(8) === 'VISIBLE')!;
    expect(Number(line.first(10))).toBeCloseTo(100 * K, 3);
    expect(Number(line.first(20))).toBeCloseTo((840 - 200) * K, 3); // Y flipped
    expect(Number(line.first(11))).toBeCloseTo(200 * K, 3);
    const circle = ents.find(e => e.type === 'CIRCLE')!;
    expect(Number(circle.first(40))).toBeCloseTo(10 * K, 3);
    expect(Number(circle.first(10))).toBeCloseTo(150 * K, 3);
    expect(Number(circle.first(20))).toBeCloseTo((840 - 250) * K, 3);
    const text = ents.find(e => e.type === 'TEXT')!;
    expect(text.first(1)).toBe('%%c9 THRU %%p0.1 45%%d');
    expect(Number(text.first(50))).toBeCloseTo(90, 3);
    expect(text.first(72)).toBe('1');
    expect(Number(text.first(40))).toBeCloseTo(10 * 0.7 * K, 3);
  });

  it('skips SHADING layer and unlayered fill==stroke view polygons', () => {
    const r = sheetSvgToDxf(SHEET(`
      <polygon data-layer="SHADING" points="0,0 100,0 100,100" fill="#abc" stroke="#abc"/>
      <polygon points="0,0 50,0 50,50" fill="#def" stroke="#def"/>
      <g stroke="none"><line x1="0" y1="0" x2="5" y2="5"/></g>
      <line data-layer="VISIBLE" x1="0" y1="0" x2="10" y2="10" stroke="#000"/>`));
    expect(r.layers).toEqual({ VISIBLE: 1 });
    expect(entities(r.dxf).filter(e => e.type !== 'LINE')).toHaveLength(0);
  });

  it('applies layer heuristics without data-layer', () => {
    const r = sheetSvgToDxf(SHEET(`
      <line x1="0" y1="0" x2="10" y2="0" stroke="#000" stroke-dasharray="3 2"/>
      <line x1="0" y1="0" x2="10" y2="0" stroke="#000" stroke-dasharray="8 2 1 2"/>
      <line x1="0" y1="0" x2="10" y2="0" stroke="#000" stroke-width="1.4"/>
      <line x1="0" y1="0" x2="10" y2="0" stroke="#000" stroke-width="0.4" display="none"/>
      <text x="0" y="0">hi</text>`));
    expect(r.layers).toEqual({ HIDDEN: 1, CENTER: 1, VISIBLE: 1, TEXT: 1 });
  });

  it('composes nested translate / rotate / scale transforms', () => {
    // point (10,0) -> scale 2 -> (20,0) -> rotate 90 -> (0,20) -> translate (100,100) -> (100,120) -> + outer translate (50,0)
    const r = sheetSvgToDxf(SHEET(`
      <g transform="translate(50 0)"><g transform="translate(100,100) rotate(90) scale(2)">
        <line data-layer="VISIBLE" x1="0" y1="0" x2="10" y2="0" stroke="#000"/></g></g>`));
    const line = entities(r.dxf).find(e => e.type === 'LINE')!;
    expect(Number(line.first(10))).toBeCloseTo(150 * K, 3);
    expect(Number(line.first(20))).toBeCloseTo((840 - 100) * K, 3);
    expect(Number(line.first(11))).toBeCloseTo(150 * K, 3);
    expect(Number(line.first(21))).toBeCloseTo((840 - 120) * K, 3);
  });

  it('turns an elliptical arc into a polyline lying on the circle within 0.1 mm', () => {
    const r = sheetSvgToDxf(SHEET(`
      <g transform="translate(200 300)"><path data-layer="VISIBLE" d="M 100 0 A 100 100 0 0 1 0 100" fill="none" stroke="#000"/></g>`));
    const poly = entities(r.dxf).find(e => e.type === 'POLYLINE')!;
    expect(poly).toBeTruthy();
    const ents = entities(r.dxf);
    const verts = ents.filter(e => e.type === 'VERTEX').map(e => [Number(e.first(10)), Number(e.first(20))]);
    expect(verts.length).toBeGreaterThan(8);
    const cx = 200 * K, cy = (840 - 300) * K;
    for (const [x, y] of verts) expect(Math.abs(Math.hypot(x - cx, y - cy) - 100 * K)).toBeLessThan(0.1);
    // chord sagitta of every segment also below 0.1 mm
    for (let i = 1; i < verts.length; i++) {
      const c = Math.hypot(verts[i][0] - verts[i - 1][0], verts[i][1] - verts[i - 1][1]);
      const sag = 100 * K - Math.sqrt((100 * K) ** 2 - (c / 2) ** 2);
      expect(sag).toBeLessThan(0.1);
    }
  });

  it('handles relative cubic/quad paths, closure and convenience wrapper', () => {
    const [r] = sheetSvgsToDxfFiles([SHEET(`<path data-layer="DIM" d="m10 10 c10 0 20 10 20 20 q5 5 10 0 h-5 v-5 z" stroke="#000" fill="none"/>`)]);
    expect(r.layers).toEqual({ DIM: 1 });
    expect(r.warnings).toEqual([]);
    expect(entities(r.dxf).find(e => e.type === 'POLYLINE')!.first(70)).toBe('1');
  });

  it('exports a real generated A3 sheet that dxf-parser accepts', () => {
    const box = {
      id: 'b', name: 'Block', kind: 'box', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 }, color: '#94a3b8', visible: true, params: { width: 80, height: 40, depth: 30 },
    } as DesignPart;
    const svg = generateTechnicalDrawingSVG(box, calculateAssemblyMassProperties([box]), { lang: 'en', sheetSize: 'A3' });
    const r = sheetSvgToDxf(svg);
    const parsed = new DxfParser().parseSync(r.dxf);
    expect(parsed).toBeTruthy();
    expect(parsed!.entities.length).toBeGreaterThan(20);
    const ext = parsed!.header.$EXTMAX as { x: number; y: number };
    expect(ext.x).toBeCloseTo(420, 1);
    expect(ext.y).toBeCloseTo(297, 0);
  });
});
