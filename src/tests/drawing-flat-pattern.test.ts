import { describe, it, expect } from 'vitest';
import { generateTechnicalDrawingSVG } from '@/design-studio/technicalDrawingGenerator';
import { flatPatternOfPart, bendTableRows, sheetMetalTitleInfo } from '@/design-studio/drawingFlatPattern';
import { smoothSeamKeys, mergeCollinearSegments } from '@/design-studio/drawingEdgeCleanup';
import { emptyOverrides } from '@/design-studio/drawingAnnotations';
import { addCut, addFlange, newModel, rectContour, regenerate, type SmModel } from '@/design-studio/sheetmetal/model';
import { sceneGeometry } from '@/design-studio/sheetmetal/smAssembly';
import { solidToSheetModel } from '@/design-studio/sheetmetal/convert';
import { calculateAssemblyMassProperties } from '@/design-studio/materialsEngine';
import type { DesignPart } from '@/design-studio/designStore';

const tr = (en: string) => en;
const mat = { thickness: 2, radius: 2, materialName: 'S235JR', kOverride: null, cornerGap: 2 };

function sheetPart(id: string, model: SmModel): DesignPart {
  return {
    id, name: id, kind: 'imported-model', position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    color: '#9aa8b6', visible: true, params: { width: 100, height: 40, depth: 60, sheetMetalModel: model }, customGeometry: sceneGeometry(model),
  } as DesignPart;
}
const lModel = () => addFlange(newModel(rectContour(100, 60), mat, 'L bracket'), { kind: 'base', edge: 1 }, { length: 40, angle: 90 }).model;
const uModel = () => {
  let m = newModel(rectContour(120, 80), mat, 'U part');
  m = addFlange(m, { kind: 'base', edge: 1 }, { length: 30, angle: 90 }).model;
  m = addFlange(m, { kind: 'base', edge: 3 }, { length: 30, angle: -90 }).model;
  m = addCut(m, { face: { kind: 'base' }, shape: 'circle', x: 30, y: 40, d: 10 }).model;
  m = addCut(m, { face: { kind: 'base' }, shape: 'slot', x: 80, y: 40, w: 24, h: 8 }).model;
  return m;
};
const sheet = (p: DesignPart, overrides = emptyOverrides(), theme: 'blueprint' | 'classic' = 'blueprint') =>
  generateTechnicalDrawingSVG([p], calculateAssemblyMassProperties([p]), { lang: 'en', sheetSize: 'A3', colorTheme: theme, overrides });
const group = (svg: string, cls: string) => svg.match(new RegExp(`<g class="${cls}"[^>]*>[\\s\\S]*?</g>`))?.[0] ?? '';

describe('Flat pattern and bend table come from the sheet-metal engine (DIN 6935)', () => {
  for (const [name, mk] of [['L bracket', lModel], ['U part', uModel]] as const) {
    it(`${name}: bends, K, BA, BD and blank size equal regenerate()`, () => {
      const model = mk();
      const res = regenerate(model);
      const fp = flatPatternOfPart(sheetPart(name, model))!;
      expect(fp.source).toBe('sheet-model');
      expect(fp.bends).toHaveLength(res.bendLines.length);
      fp.bends.forEach((b, i) => {
        const e = res.bendLines[i];
        expect(b).toMatchObject({ no: i + 1, direction: e.direction, angle: e.angle, radius: e.radius, k: e.k, ba: e.ba, bd: e.bd });
      });
      expect(fp.length).toBeCloseTo(res.bounds.x1 - res.bounds.x0, 6);
      expect(fp.width).toBeCloseTo(res.bounds.y1 - res.bounds.y0, 6);
      expect(fp.cutouts).toHaveLength(res.cutLoops.length);

      const svg = sheet(sheetPart(name, model));
      expect(svg).toContain('data-dim="flat-view"');
      expect(svg).toContain('data-dim="bend-table"');
      for (const row of bendTableRows(fp, tr)) for (const cell of row) expect(svg).toContain(`>${cell}<`);
      expect((svg.match(/class="bend-line"/g) || []).length).toBe(res.bendLines.length);
      expect(svg).toContain(`Flat blank ${Math.round(fp.length * 10) / 10} × ${Math.round(fp.width * 10) / 10} mm, t = 2 mm, S235JR`);
    });
  }

  it('reports up and down bends of the U part with the engine direction', () => {
    const fp = flatPatternOfPart(sheetPart('u', uModel()))!;
    expect(fp.bends.map((b) => b.direction).sort()).toEqual(['down', 'up']);
    expect(fp.cutouts.some((c) => c.circle && Math.abs(c.circle.r - 5) < 1e-6)).toBe(true);
  });
});

describe('Sheet layout', () => {
  const nums = (s: string, attr: string) => [...s.matchAll(new RegExp(`\\b${attr}="(-?[\\d.]+)"`, 'g'))].map((m) => Number(m[1]));
  it('keeps the flat view in the right column, clear of the title block and the bend table above it', () => {
    const svg = sheet(sheetPart('u', uModel()));
    const fv = group(svg, 'flat-view');
    const xs = [...nums(fv, 'x1'), ...nums(fv, 'x2'), ...nums(fv, 'cx')];
    const ys = [...nums(fv, 'y1'), ...nums(fv, 'y2'), ...nums(fv, 'cy')];
    expect(xs.length).toBeGreaterThan(10);
    expect(ys.length).toBeGreaterThan(10);
    const table = svg.match(/class="bend-table"[\s\S]*?translate\(([\d.]+) ([\d.]+)\)/)!;
    const tableX = Number(table[1]), tableY = Number(table[2]);
    // A3: 1188 × 840, margin 20, title block 132 high
    expect(Math.max(...ys)).toBeLessThan(tableY - 5);
    expect(tableY).toBeGreaterThan(0);
    expect(Math.min(...xs)).toBeGreaterThan(1188 - 20 - 520);
    expect(Math.max(...xs)).toBeLessThan(1188 - 20);
    expect(tableX).toBeCloseTo(1188 - 28.3 - 460, 1); // ISO 5457 10 mm frame margin
  });
});

describe('Title block of sheet-metal parts', () => {
  it('prints the sheet material and thickness, no aluminium / anodising defaults', () => {
    const p = sheetPart('l', lModel());
    expect(sheetMetalTitleInfo(p)).toEqual({ material: 'S235JR', thickness: 2 });
    const svg = sheet(p, emptyOverrides(), 'classic');
    expect(svg).toContain('S235JR, t = 2 mm');
    expect(svg).not.toContain('EN AW-6061');
    expect(svg).not.toMatch(/Eloksal|Anodi[sz]e|T6 temper/i);
  });
});

describe('Flat view and bend table are editable annotations', () => {
  it('hides and moves them through the sheet overrides (persisted with the sheet)', async () => {
    const p = sheetPart('u', uModel());
    const o = emptyOverrides();
    o.dims['flat-view'] = { hidden: true };
    o.dims['bend-table'] = { dx: 12, dy: -30 };
    const svg = sheet(p, o);
    expect(svg).not.toContain('data-dim="flat-view"');
    expect(svg).toMatch(/data-dim="bend-table" transform="translate\(12\.0 -30\.0\)"/);
    const { useDrawingDetailsStore, drawingSheetKey, sheetOverrides } = await import('@/design-studio/v2/drawingDetailsStore');
    const key = drawingSheetKey('P', 'u');
    useDrawingDetailsStore.getState().updateOverrides(key, (s) => ({ ...s, dims: { ...s.dims, 'flat-view': { hidden: true } } }));
    expect(JSON.parse(JSON.stringify(sheetOverrides(useDrawingDetailsStore.getState().byKey[key]))).dims['flat-view'].hidden).toBe(true);
  });
});

describe('Projection edge clean-up (crease angle, collinear merge)', () => {
  it('drops a smooth seam and keeps a crease between unpaired collinear edges', () => {
    const up: [number, number, number] = [0, 1, 0];
    const tilt: [number, number, number] = [0, 0.996, 0.087]; // 5° – smooth
    const side: [number, number, number] = [1, 0, 0]; // 90° – crease
    const seam = smoothSeamKeys([
      { key: 1, a: [0, 0, 0], b: [10, 0, 0], n: up },
      { key: 2, a: [0, 0, 0], b: [5, 0, 0], n: tilt },
      { key: 3, a: [5, 0, 0], b: [10, 0, 0], n: tilt },
      { key: 4, a: [0, 5, 0], b: [10, 5, 0], n: up },
      { key: 5, a: [0, 5, 0], b: [10, 5, 0], n: side },
      { key: 6, a: [0, 9, 0], b: [10, 9, 0], n: up },
    ]);
    expect([...seam].sort()).toEqual([1, 2, 3]);
  });
  it('merges collinear touching segments and keeps separate ones', () => {
    const merged = mergeCollinearSegments([[0, 0, 5, 0], [5, 0, 9, 0], [9.2, 0, 12, 0], [20, 0, 25, 0], [0, 3, 4, 3]]);
    const onAxis = merged.filter((s) => Math.abs(s[1]) < 1e-6).map((s) => [Math.round(Math.min(s[0], s[2])), Math.round(Math.max(s[0], s[2]))]).sort((a, b) => a[0] - b[0]);
    expect(onAxis).toEqual([[0, 12], [20, 25]]);
    expect(merged).toHaveLength(3);
  });
});

describe('Sheet 2/2 — flat pattern (ISO 128-3 developed view on its own sheet)', () => {
  const sheetWith = (p: DesignPart, o = emptyOverrides(), extra: Record<string, unknown> = {}) =>
    generateTechnicalDrawingSVG([p], calculateAssemblyMassProperties([p]), { lang: 'en', sheetSize: 'A3', colorTheme: 'blueprint', overrides: o, ...extra });

  it('moves flat view and bend table to sheet 2/2 on request', () => {
    const p = sheetPart('u', uModel());
    const o = emptyOverrides();
    o.sheetMetal = { flatOn: 'second' };
    const main = sheetWith(p, o);
    expect(main).toContain('data-flat-sheet="2"');
    expect(main).not.toContain('data-dim="flat-view"');
    expect(main).not.toContain('data-dim="bend-table"');
    expect(main).toContain('Flat pattern and bend table: sheet 2/2');
    expect(main).toMatch(/class="sheet-number"[^>]*>SHEET 1\/2</);
    expect(main).toContain('FRONT VIEW');

    const second = sheetWith(p, o, { sheetRole: 'flat' });
    expect(second).toContain('data-sheet-role="flat"');
    expect(second).toContain('data-dim="flat-view"');
    expect(second).toContain('data-dim="bend-table"');
    expect(second).toMatch(/SHEET 2\/2 — FLAT PATTERN/);
    expect(second).not.toContain('FRONT VIEW');
    expect(second).not.toContain('data-dim="overall-x"');
    // the developed view may be enlarged up to 1:1 on its own sheet
    expect(second).toMatch(/FLAT PATTERN \(1:1\)/);
  });

  it('keeps it on sheet 1 when asked, and auto never draws it on sheet 1 while pointing to sheet 2', () => {
    const p = sheetPart('tray', solidToSheetModel({ kind: 'box', w: 300, d: 220, h: 60 }, { thickness: 1.5, radius: 1.5, materialName: 'DC01', side: 'inside', baseFace: 'bottom' }).model);
    const first = emptyOverrides();
    first.sheetMetal = { flatOn: 'first' };
    expect(sheetWith(p, first, { sheetSize: 'A4' })).toContain('data-dim="flat-view"');
    for (const size of ['A4', 'A3'] as const) {
      const auto = sheetWith(p, emptyOverrides(), { sheetSize: size });
      const onSecond = auto.includes('data-flat-sheet="2"');
      expect(auto.includes('data-dim="flat-view"')).toBe(!onSecond);
    }
  });
});

describe('Sheet-metal views carry no duplicate feature dimensions (ISO 129-1)', () => {
  it('does not dimension Part Studio cuts on the folded views of a sheet part', () => {
    const plane = { origin: [0, 0, 0], normal: [0, 1, 0], xDir: [1, 0, 0] };
    const p = sheetPart('u', uModel());
    (p as DesignPart & { partDoc?: unknown }).partDoc = {
      name: 'u',
      features: [
        { id: 'sk', type: 'sketch', name: 'Sketch', plane, sketch: { id: 's', name: 's', points: { O: { id: 'O', x: 0, y: 0 }, c: { id: 'c', x: 10, y: 5 } }, entities: [{ id: 'ci', type: 'circle', c: 'c', r: 4 }], constraints: [] } },
        { id: 'cut', type: 'extrude', name: 'Cut', sketchId: 'sk', regionKeys: [], distance: 2, direction: 'reverse', operation: 'cut' },
      ],
    };
    const svg = sheet(p);
    expect(svg).not.toContain('class="mfg-callout"');
    expect(svg).not.toContain('class="mfg-ordinate"');
    expect(svg).toContain('data-dim="flat-view"');
  });
});
