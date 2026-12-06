/**
 * Technical drawing views, sections and dimensions on real Part Studio models:
 *  - hidden-line removal on known shapes (ISO 128-2 type 02 dashed narrow for hidden edges),
 *  - centre lines from the feature tree (ISO 128-2 type 04.1),
 *  - section cut + ISO 128-50 hatching region, half section,
 *  - feature-tree dimensions (ISO 129-1 hole callouts, DIN 6885-1 keyway, ISO 286-2 N9),
 *  - associative manual dimensions that re-measure after a feature change,
 *  - title-block data (real mass, scale, ISO 5456-2 projection symbol) and DXF layers.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { generateTechnicalDrawingSVG, sheetMassProperties, worldAxisGroups } from '@/design-studio/technicalDrawingGenerator';
import { clipForSection, segmentsArea, hatchSegments, insideSegments, dedupeSegments, type SectionTri, type Seg2 } from '@/design-studio/drawing/sectionCut';
import { axisFeaturesOf } from '@/design-studio/drawing/featureAxes';
import { fitLimitsMm, modelDimLabel } from '@/design-studio/drawing/modelDims';
import { sheetSvgToDxf } from '@/design-studio/drawing/sheetSvgToDxf';
import { buildTemplate } from '@/cad/part/templates';
import type { PartDoc, Feature, PlaneFrame } from '@/cad/part/features';
import type { DesignPart } from '@/design-studio/designStore';
import type { SheetOverrides } from '@/design-studio/drawingAnnotations';
import { studioPart, machinedPlateDoc, keywayShaftDoc, bodyOf, smallAssembly } from './fixtures/drawingModels';

/** Inner markup of one view group, identified by its SVG comment. */
function viewBlock(svg: string, marker: string): string {
  const i = svg.indexOf(marker);
  if (i < 0) return '';
  const next = svg.indexOf('<!-- ', i + marker.length);
  return svg.slice(i, next < 0 ? undefined : next);
}
const layerLines = (block: string, layer: string) => {
  const out: Array<[number, number, number, number]> = [];
  for (const g of block.matchAll(new RegExp(`<g[^>]*data-layer="${layer}"[^>]*>([\\s\\S]*?)</g>`, 'g'))) {
    for (const m of g[1].matchAll(/<line x1="(-?[\d.]+)" y1="(-?[\d.]+)" x2="(-?[\d.]+)" y2="(-?[\d.]+)"/g)) out.push([+m[1], +m[2], +m[3], +m[4]]);
  }
  return out;
};
const scaleOf = (svg: string) => Number(/data-view-scale="([\d.]+)"/.exec(svg)![1]);

/** Box 60 × 30 (height Y) × 40 with one Ø10 through hole on the vertical axis at the centre. */
function boxWithHoleDoc(): PartDoc {
  const doc: PartDoc = { name: 'Box with hole', features: [] };
  doc.features = buildTemplate(doc, 'box', { L: 60, W: 40, H: 30 })!;
  const top: PlaneFrame = { origin: [0, 30, 0], normal: [0, 1, 0], xDir: [1, 0, 0] };
  doc.features.push({ id: 'h1', type: 'hole', name: 'Hole', holeType: 'simple', standardSize: 'Custom', diameter: 10, depth: 30, isThroughAll: true, direction: 'reverse', plane: top, center: { x: 0, y: 0 } } as Feature);
  return doc;
}

const sheet = (p: DesignPart | DesignPart[], cfg: Record<string, unknown> = {}) =>
  generateTechnicalDrawingSVG(p, sheetMassProperties(Array.isArray(p) ? p : [p]), { colorTheme: 'classic', lang: 'en', sheetSize: 'A3', ...cfg });

describe('Hidden-line removal and centre lines (ISO 128-2)', () => {
  const part = studioPart('bh', boxWithHoleDoc());
  const svg = sheet(part, { showSectionView: false });
  const s = scaleOf(svg);
  const front = viewBlock(svg, '<!-- 1. FRONT VIEW -->');
  const top = viewBlock(svg, '<!-- 2. TOP VIEW -->');

  it('front view: the through hole shows as two vertical dashed lines at x = ±r, nothing else hidden', () => {
    const hid = layerLines(front, 'HIDDEN');
    const vertical = hid.filter(([x0, , x1]) => Math.abs(x0 - x1) < 0.2);
    const xs = [...new Set(vertical.map(([x]) => Math.round((x / s) * 10) / 10))].sort((a, b) => a - b);
    expect(xs).toEqual([-5, 5]);
    // full height of the box (30 mm) along each hidden line
    for (const x of [-5, 5]) {
      const len = vertical.filter(([x0]) => Math.abs(x0 / s - x) < 0.1).reduce((m, [, y0, , y1]) => m + Math.abs(y1 - y0), 0) / s;
      expect(len).toBeGreaterThan(29);
      expect(len).toBeLessThan(31);
    }
    expect(hid.length).toBe(vertical.length);
    // the hidden lines use the calibrated ISO 128-2 type 02 dash (3 mm / 0.75 mm at 2.83 units per mm)
    expect(front).toMatch(/stroke-dasharray="8\.5,2\.1"/);
  });

  it('top view: the hole is a visible circle, no hidden lines, centre mark of chain lines', () => {
    expect(layerLines(top, 'HIDDEN')).toHaveLength(0);
    const vis = layerLines(top, 'VISIBLE');
    // circle polygon vertices sit on r = 5 mm around the view centre
    const onCircle = vis.filter(([x0, y0]) => Math.abs(Math.hypot(x0, y0) / s - 5) < 0.2);
    expect(onCircle.length).toBeGreaterThan(12);
    const centre = layerLines(top, 'CENTER');
    expect(centre.some(([x0, y0, x1, y1]) => Math.abs(y0) < 0.1 && Math.abs(y1) < 0.1 && x0 < -5 * s && x1 > 5 * s)).toBe(true);
    expect(top).toMatch(/stroke-dasharray="17\.0,2\.1,0\.35,2\.1"/);
  });

  it('no bounding-box centre cross on a prismatic part without symmetry features', () => {
    const plain = studioPart('pl', (() => { const d: PartDoc = { name: 'b', features: [] }; d.features = buildTemplate(d, 'box', { L: 60, W: 40, H: 30 })!; return d; })());
    const f = viewBlock(sheet(plain), '<!-- 1. FRONT VIEW -->');
    expect(layerLines(f, 'CENTER')).toHaveLength(0);
  });
});

describe('Feature axes from the Part Studio tree', () => {
  it('hole sketch points give four instances; THRU length is the plate thickness', () => {
    const g = axisFeaturesOf(machinedPlateDoc(), (s, a) => (a[1] < 0 ? s[1] : 20 - s[1])).find((x) => x.kind === 'hole')!;
    expect(g.instances).toHaveLength(4);
    expect(g.instances.map((i) => [i.start[0], i.start[2]]).sort()).toEqual([[-48, -28], [-48, 28], [48, -28], [48, 28]]);
    for (const i of g.instances) { expect(i.length).toBeCloseTo(20, 6); expect(i.axis.map((v) => v + 0)).toEqual([0, -1, 0]); }
  });

  it('a circular pattern of a hole gives n instances on the pitch circle', () => {
    const doc: PartDoc = { name: 'flange', features: [] };
    doc.features = buildTemplate(doc, 'cylinder', { D: 100, H: 12 })!;
    const top: PlaneFrame = { origin: [0, 12, 0], normal: [0, 1, 0], xDir: [1, 0, 0] };
    doc.features.push({ id: 'h', type: 'hole', name: 'h', holeType: 'simple', standardSize: 'Custom', diameter: 9, depth: 12, isThroughAll: true, direction: 'reverse', plane: top, center: { x: 40, y: 0 } } as Feature);
    doc.features.push({ id: 'cp', type: 'circularPattern', name: 'cp', targetFeatureId: 'h', axis: 'Y', count: 6, totalAngle: 360 } as Feature);
    const g = axisFeaturesOf(doc).find((x) => x.featureId === 'h')!;
    expect(g.instances).toHaveLength(6);
    expect(g.pcd?.d).toBeCloseTo(80, 6);
    for (const i of g.instances) expect(Math.hypot(i.start[0], i.start[2])).toBeCloseTo(40, 6);
  });
});

describe('Section A-A (ISO 128-40 / 128-50)', () => {
  const mesh = bodyOf(machinedPlateDoc());
  const pos = mesh.attributes.position;
  const tris: SectionTri[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const v = (k: number) => [pos.getX(k), pos.getY(k), pos.getZ(k)] as [number, number, number];
    tris.push({ p0: v(i), p1: v(i + 1), p2: v(i + 2), normal: [0, 0, 1], partId: 'p', color: '' });
  }
  // plane x = −48 runs exactly through two hole axes (wall vertices on the plane)
  const r = clipForSection(tris, { x0: -48 });
  const segs: Seg2[] = dedupeSegments(r.cuts.get('p')!.map(([a, b]) => [[a[2], a[1]], [b[2], b[1]]] as Seg2), 1e-3);

  it('cut face area = (80 − 2 × 9) × 20 mm² and the holes stay empty', () => {
    expect(segmentsArea(segs, 2000)).toBeCloseTo(62 * 20, -1);
    expect(insideSegments(segs, 28, 10)).toBe(false);
    expect(insideSegments(segs, -28, 10)).toBe(false);
    expect(insideSegments(segs, 0, 10)).toBe(true);
    expect(insideSegments(segs, 36, 10)).toBe(true);
  });

  it('hatch lines stay inside the material: none crosses a hole', () => {
    const hl = hatchSegments(segs, 45, 2);
    expect(hl.length).toBeGreaterThan(20);
    for (const [x0, y0, x1, y1] of hl) {
      const mx = (x0 + x1) / 2, my = (y0 + y1) / 2;
      expect(insideSegments(segs, mx, my)).toBe(true);
      // a hatch segment never spans across a hole (|z ∓ 28| < 4.5 band)
      for (const zc of [-28, 28]) expect(Math.min(x0, x1) < zc - 4.6 && Math.max(x0, x1) > zc + 4.6).toBe(false);
    }
  });

  it('kept triangles all lie behind the plane (x ≥ x0)', () => {
    for (const t of r.kept) for (const p of [t.p0, t.p1, t.p2]) expect(p[0]).toBeGreaterThan(-48 - 1e-6);
  });

  it('half section keeps the other half untouched', () => {
    const h = clipForSection(tris, { x0: 0, half: { zc: 0, side: 1 } });
    // material with x < 0 and z < 0 is still there; with x < 0 and z > 0 it is removed
    const has = (pred: (p: number[]) => boolean) => h.kept.some((t) => [t.p0, t.p1, t.p2].every(pred));
    expect(has((p) => p[0] < -1 && p[2] < -1)).toBe(true);
    expect(has((p) => p[0] < -1e-3 && p[2] > 1e-3)).toBe(false);
  });

  it('the sheet draws the section with hatching groups at different angles for adjacent parts', () => {
    const svg = sheet(smallAssembly());
    const angles = [...svg.matchAll(/<g class="hatch" data-hatch-angle="(\d+)"/g)].map((m) => +m[1]);
    expect(angles.length).toBeGreaterThanOrEqual(2);
    expect(new Set(angles).size).toBe(2);
    // the shaft (cut along its axis) is not sectioned: no cap carries its id
    expect(svg).not.toMatch(/class="section-outline" data-part="shaft"/);
  });
});

describe('Feature-tree dimensions (ISO 129-1, DIN 6885-1, ISO 286-2)', () => {
  it('plate: grouped hole callout, running positions from the edges, pocket corner radius, fillet and chamfer', () => {
    const svg = sheet(studioPart('plate', machinedPlateDoc()));
    expect(svg).toContain('4× Ø9 THRU');
    expect(svg).toContain('4× R4');
    expect(svg).toMatch(/>R8</);
    expect(svg).toMatch(/5 × 45°/);
    for (const v of ['12', '108', '68']) expect(svg).toMatch(new RegExp(`>${v}<`));
    expect(svg).toContain('data-drawing-scale="1"');
  });

  it('keyway shaft: axis laid horizontal, Ø30, groove width 8 N9 (0/−0.036) and d − t1 = 26 (0/−0.1)', () => {
    const svg = sheet(studioPart('shaft', keywayShaftDoc()));
    expect(svg).toMatch(/>Ø30</);
    expect(svg).toMatch(/8 N9 <tspan[^>]*>0\/−0\.036/);
    expect(svg).toMatch(/>26 <tspan[^>]*>0\/−0\.1/);
    expect(svg).toMatch(/>40</);
    // ISO 5456-2 principal view: front view wider than tall (shaft length horizontal)
    const front = viewBlock(svg, '<!-- 1. FRONT VIEW -->');
    const vis = layerLines(front, 'VISIBLE');
    const w = Math.max(...vis.flatMap(([x0, , x1]) => [x0, x1])) - Math.min(...vis.flatMap(([x0, , x1]) => [x0, x1]));
    const h = Math.max(...vis.flatMap(([, y0, , y1]) => [y0, y1])) - Math.min(...vis.flatMap(([, y0, , y1]) => [y0, y1]));
    expect(w / h).toBeGreaterThan(3.5);
    // the default section A-A cuts through the keyway middle
    const sec = Number(/data-section-offset="(-?[\d.]+)"/.exec(svg)![1]);
    expect(sec).toBeCloseTo(-40, 0); // keyway 0..40 on a 120 shaft centred at 60 → −40 from the centre
  });

  it('ISO 286 limits from the normative table: Ø20 H7 = +0.021/0, Ø20 g6 = −0.007/−0.020', () => {
    expect(fitLimitsMm(20, 'H7')).toEqual({ upper: 0.021, lower: 0 });
    expect(fitLimitsMm(20, 'g6')).toEqual({ upper: -0.007, lower: -0.02 });
    expect(modelDimLabel({ id: 'd', kind: 'diameter', view: 'top', a: { kind: 'axis', featureId: 'x', instance: 0 }, fit: 'H7' }, 20)).toEqual({ text: 'Ø20 H7', tol: '+0.021/0', overridden: false });
  });
});

describe('Associative manual dimensions', () => {
  const holeDim = (e: number) => {
    const doc = machinedPlateDoc();
    // move the holes: e = edge distance of the hole-plate template
    const hp: PartDoc = { name: 'p', features: [] };
    hp.features = buildTemplate(hp, 'holePlate', { L: 120, W: 80, T: 20, hd: 9, e })!;
    doc.features.splice(0, hp.features.length, ...hp.features);
    const holeId = doc.features.find((f) => f.type === 'hole')!.id;
    const ov: SheetOverrides = {
      dims: {}, added: [], notes: [], annotations: { surfaces: [], welds: [] },
      modelDims: [
        { id: 'm1', kind: 'linear', view: 'top', a: { kind: 'face', axis: 0, side: 'min' }, b: { kind: 'axis', featureId: holeId, instance: 0 }, measure: 'h', offset: 10 },
        { id: 'm2', kind: 'diameter', view: 'top', a: { kind: 'axis', featureId: holeId, instance: 0 }, fit: 'H7' },
      ],
    };
    return sheet(studioPart('plate', doc), { overrides: ov });
  };
  const val = (svg: string, id: string) => Number(new RegExp(`data-dim="${id}" data-value="([\\d.]+)"`).exec(svg)?.[1]);

  it('measures from the left face to hole #1 and re-measures after the hole moves', () => {
    expect(val(holeDim(12), 'm1')).toBeCloseTo(12, 6);
    expect(val(holeDim(15), 'm1')).toBeCloseTo(15, 6);
  });

  it('diameter dimension follows the hole size with its ISO 286 class', () => {
    const svg = holeDim(12);
    expect(val(svg, 'm2')).toBeCloseTo(9, 6);
    expect(svg).toMatch(/Ø9 H7 <tspan[^>]*>\+0\.015\/0/);
  });

  it('a reference that no longer exists is flagged, never drawn with a stale value', () => {
    const ov: SheetOverrides = { dims: {}, added: [], notes: [], annotations: { surfaces: [], welds: [] }, modelDims: [{ id: 'gone', kind: 'diameter', view: 'top', a: { kind: 'axis', featureId: 'deleted', instance: 0 } }] };
    const svg = sheet(studioPart('plate', machinedPlateDoc()), { overrides: ov });
    expect(svg).toContain('model-dim-dangling');
    expect(svg).not.toMatch(/data-dim="gone" data-value/);
  });
});

describe('Title block, sheet and export', () => {
  const part = studioPart('plate', machinedPlateDoc());
  const svg = sheet(part);

  it('mass from the real solid volume, not the bounding box', () => {
    // 120·80·20 − 4·π·4.5²·20 − pocket (60·30 − (4 − π)·4²)·6 − chamfer 5²/2·20 − fillet (1 − π/4)·8²·20
    const vol = 192000 - 4 * Math.PI * 20.25 * 20 - (1800 - (4 - Math.PI) * 16) * 6 - 250 - (1 - Math.PI / 4) * 64 * 20;
    const kg = (vol * 2.7) / 1e6;
    const m = sheetMassProperties([part]).massKg;
    expect(Math.abs(m - kg) / kg).toBeLessThan(0.01);
    expect(svg).toContain(`${m} kg`);
  });

  it('ISO 5456-2 projection symbol, ISO 5455 scale, ISO 2768-m, ISO 5457 frame with zones', () => {
    expect(svg).toContain('data-projection="first-angle"');
    expect(sheet(part, { projection: 'third-angle' })).toContain('data-projection="third-angle"');
    expect(svg).toMatch(/SCALE: <tspan[^>]*>1:1</);
    expect(svg).toContain('ISO 2768-m');
    expect(svg).toContain('data-layer="BORDER"');
    expect(svg).toContain('data-paper-mm="420x297"');
  });

  it('A0 portrait and A4 portrait sheets use the ISO 216 sizes', () => {
    expect(sheet(part, { sheetSize: 'A0', orientation: 'portrait' })).toContain('data-paper-mm="841x1189"');
    expect(sheet(part, { sheetSize: 'A4', orientation: 'portrait' })).toContain('data-paper-mm="210x297"');
  });

  it('DXF has one layer per ISO 128 line type and no view shading', () => {
    const res = sheetSvgToDxf(svg);
    for (const l of ['VISIBLE', 'HIDDEN', 'CENTER', 'HATCH', 'TITLE_BLOCK', 'BORDER']) expect(res.layers[l] ?? 0).toBeGreaterThan(0);
    expect(res.layers.SHADING ?? 0).toBe(0);
    expect(res.dxf).toMatch(/\nDASHED\n/);
    expect(res.dxf).toMatch(/\nCENTER\n/);
  });

  it('ISO 1101 frames and ISO 5459 datums from the sheet overrides are drawn on the annotation layer', () => {
    const ov: SheetOverrides = {
      dims: {}, added: [], notes: [],
      annotations: {
        surfaces: [], welds: [],
        gdt: [{ id: 'g1', characteristic: 'position', tolerance: 0.1, diameterZone: true, modifier: 'M', datums: ['A', 'B'], x: 300, y: 600, tx: 350, ty: 520 }],
        datums: [{ id: 'd1', letter: 'A', x: 200, y: 640 }],
      },
    };
    const s2 = sheet(part, { overrides: ov });
    expect(s2).toMatch(/class="gdt-frame" data-layer="ANNOTATION" data-gdt="g1"/);
    expect(s2).toMatch(/data-datum="d1"/);
    expect(sheetSvgToDxf(s2).layers.ANNOTATION ?? 0).toBeGreaterThan(3);
  });

  it('half section adds the centre line between the section half and the view half', () => {
    const ov: SheetOverrides = { dims: {}, added: [], notes: [], annotations: { surfaces: [], welds: [] }, section: { offset: 0, half: true } };
    expect(sheet(part, { overrides: ov })).toContain('half-section-axis');
  });

  it('world axis groups follow the part placement (assembly)', () => {
    const asm = smallAssembly();
    const shaft = worldAxisGroups(asm[2]).find((g) => g.kind === 'shaft')!;
    const a = new THREE.Vector3(...shaft.instances[0].axis);
    expect(Math.abs(a.y)).toBeCloseTo(1, 6); // shaft stands vertically in the assembly
  });
});
