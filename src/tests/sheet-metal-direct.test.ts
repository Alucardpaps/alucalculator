import { describe, it, expect } from 'vitest';
import { area2, polyOp, rectPoly, unionAll, subtractAll } from '@/design-studio/sheetmetal/geom2d';
import {
  addCut, addFlange, bendCalc, deleteFeature, flatSize, foldPoint, locateFlat, moveFeature, newModel, rectContour, regenerate,
  roundedRectContour, toggleSuppress, updateFeature, warningsFor, type SmFlange, type SmModel,
} from '@/design-studio/sheetmetal/model';

const mat = { thickness: 3, radius: 3, kOverride: 0.4, cornerGap: 2 };
const BD3 = (() => { const c = bendCalc({ ...newModel(rectContour(1, 1)).settings, ...mat }, { angle: 90 }); return c.bd; })();

describe('polygon boolean', () => {
  it('union of overlapping and touching rectangles, difference with a notch', () => {
    const u = unionAll([rectPoly(0, 0, 10, 10), rectPoly(5, 0, 20, 10)]);
    expect(u).toHaveLength(1); expect(area2(u[0])).toBeCloseTo(200, 6);
    const t = unionAll([rectPoly(0, 0, 10, 10), rectPoly(10, 0, 20, 10)]);
    expect(t).toHaveLength(1); expect(area2(t[0])).toBeCloseTo(200, 6);
    const d = subtractAll(u, [rectPoly(0, 4, 3, 6)]);
    expect(d).toHaveLength(1); expect(Math.abs(area2(d[0]))).toBeCloseTo(200 - 6, 6);
    expect(polyOp(rectPoly(0, 0, 4, 4), rectPoly(10, 10, 12, 12), 'union')).toHaveLength(2);
  });
});

describe('free contour base and flange on any edge', () => {
  it('L bracket: base 60 deep, flange 50 on edge 1 → flat reach 60 + 50 − BD', () => {
    let m: SmModel = newModel(rectContour(60, 120), { ...mat, materialName: 'S235 steel' });
    m = addFlange(m, { kind: 'base', edge: 1 }, { length: 50, angle: 90 }).model;
    const r = regenerate(m);
    expect(BD3).toBeCloseTo(5.403, 3);
    expect(flatSize(r).w).toBeCloseTo(60 + 50 - BD3, 3);
    expect(flatSize(r).w).toBeCloseTo(104.597, 3);
    expect(flatSize(r).h).toBeCloseTo(120, 6);
    expect(r.bendLines).toHaveLength(1);
    expect(r.bendLines[0].direction).toBe('up');
    // bend line is OSSB = 6 mm inside the sketch edge, centre of the BA zone
    expect(r.bendLines[0].p0.x).toBeCloseTo(60 - 6 + bendCalc(m.settings, { angle: 90 }).ba / 2, 6);
  });
  it('U channel: two flanges 45 on a 90 wide base (t=2.5, r=3, K=0.4) → 170.566', () => {
    let m = newModel(rectContour(90, 180), { thickness: 2.5, radius: 3, kOverride: 0.4, cornerGap: 2 });
    m = addFlange(m, { kind: 'base', edge: 1 }, { length: 45 }).model;
    m = addFlange(m, { kind: 'base', edge: 3 }, { length: 45, angle: 90 }).model;
    const r = regenerate(m);
    expect(flatSize(r).w).toBeCloseTo(170.566, 3);
    expect(r.warnings.filter((w) => w.severity === 'error')).toHaveLength(0);
  });
  it('flange on a slanted edge of a free (non-rectangular) contour', () => {
    const rot = (p: { x: number; y: number }, a: number) => ({ x: p.x * Math.cos(a) - p.y * Math.sin(a), y: p.x * Math.sin(a) + p.y * Math.cos(a) });
    const contour = [{ x: 0, y: 0 }, { x: 80, y: 0 }, { x: 80, y: 50 }, { x: 30, y: 70 }, { x: 0, y: 40 }].map((p) => rot(p, 0.5));
    let m = newModel(contour, mat);
    // edge 2 runs (80,50)→(30,70) rotated
    m = addFlange(m, { kind: 'base', edge: 2 }, { length: 30, position: 'tangent' }).model;
    const r = regenerate(m);
    const e = r.edges.find((x) => x.id === 'base:2');
    expect(e).toBeUndefined(); // consumed by the flange
    const el = r.elements[0];
    const n = el.frame.n, o = el.frame.origin;
    const reach = Math.max(...r.outline[0].map((p) => (p.x - o.x) * n.x + (p.y - o.y) * n.y));
    const c = bendCalc(m.settings, { angle: 90 });
    // tangent position: bend starts at the edge, tip at ossb + F − BD from the edge line
    expect(reach).toBeCloseTo(c.ossb + 30 - c.bd, 6);
    expect(Math.abs(area2(r.outline[0]))).toBeGreaterThan(0);
  });
  it('rounded rectangle base with a flange on a straight side', () => {
    let m = newModel(roundedRectContour(100, 60, 10), mat);
    const straight = regenerate(m).edges.filter((e) => e.len > 50)[0];
    m = addFlange(m, { kind: 'base', edge: straight.edge! }, { length: 25, start: 20, end: 80 }).model;
    const r = regenerate(m);
    expect(r.elements[0].hi - r.elements[0].lo).toBeCloseTo(60, 6);
  });
});

describe('closed box: four flanges with corner reliefs', () => {
  it('flat width = base + 2·(F − BD); corner gaps leave the flanges separate', () => {
    let m = newModel(rectContour(100, 80), { thickness: 2, radius: 2, kOverride: 0.4, cornerGap: 2 });
    for (let i = 0; i < 4; i++) m = addFlange(m, { kind: 'base', edge: i }, { length: 20 }).model;
    const r = regenerate(m);
    const c = bendCalc(m.settings, { angle: 90 });
    const reach = 20 - c.bd;
    expect(flatSize(r).w).toBeCloseTo(100 + 2 * reach, 3);
    expect(flatSize(r).h).toBeCloseTo(80 + 2 * reach, 3);
    expect(r.outline).toHaveLength(1);
    // outline vertices: base cross shape with 4 relief slots → more than 12 corners
    expect(r.outline[0].length).toBeGreaterThanOrEqual(12);
    expect(r.warnings.filter((w) => w.code === 'overlap')).toHaveLength(0);
    // without a corner gap the neighbouring flanges touch
    const m0 = { ...m, settings: { ...m.settings, cornerGap: 0 } };
    expect(Math.abs(area2(regenerate(m0).outline[0]))).toBeGreaterThan(Math.abs(area2(r.outline[0])));
  });
});

describe('partial flange with selectable relief', () => {
  const base = () => newModel(rectContour(100, 100), mat);
  it('rectangular, obround and tear reliefs change the outline as selected', () => {
    const mk = (relief: 'rectangular' | 'obround' | 'tear' | 'none') => addFlange(base(), { kind: 'base', edge: 1 }, { start: 30, end: 70, length: 30, relief }).model;
    const area = (m: SmModel) => Math.abs(area2(regenerate(m).outline[0]));
    const rect = area(mk('rectangular')), ob = area(mk('obround')), none = area(mk('none'));
    expect(rect).toBeLessThan(none);
    expect(ob).toBeLessThan(none);
    expect(ob).toBeGreaterThan(rect); // rounded end removes less material
    expect(regenerate(mk('tear')).slits).toHaveLength(2);
    expect(area(mk('tear'))).toBeCloseTo(none, 6);
  });
});

describe('editing and regeneration', () => {
  it('changing, suppressing, reordering and deleting features regenerates downstream', () => {
    let m = newModel(rectContour(60, 120), mat);
    const a = addFlange(m, { kind: 'base', edge: 1 }, { length: 40, angle: 90 }); m = a.model;
    const b = addFlange(m, { kind: 'flange', id: a.id }, { length: 20, angle: 90 }); m = b.model;
    const w0 = flatSize(regenerate(m)).w;
    // child flange extends the flat pattern
    expect(w0).toBeCloseTo(60 + 40 + 20 - 2 * BD3, 3);
    m = updateFeature<SmFlange>(m, a.id, { length: 55 });
    expect(flatSize(regenerate(m)).w).toBeCloseTo(60 + 55 + 20 - 2 * BD3, 3);
    // suppress the parent: the child goes with it
    const sup = toggleSuppress(m, a.id);
    expect(regenerate(sup).elements).toHaveLength(0);
    expect(flatSize(regenerate(sup)).w).toBeCloseTo(60, 6);
    // a feature cannot move before the flange it depends on
    expect(moveFeature(m, b.id, -1)).toBe(m);
    expect(moveFeature(m, a.id, 1)).toBe(m);
    // delete removes dependants
    expect(deleteFeature(m, a.id).features).toHaveLength(0);
    // reverse (down) bend flips the direction label
    const down = updateFeature<SmFlange>(m, a.id, { angle: -90 });
    expect(regenerate(down).bendLines[0].direction).toBe('down');
  });
});

describe('cut-outs across a bend map into the flat pattern', () => {
  it('base hole keeps its coordinates; flange hole maps by x = X + u − BD', () => {
    let m = newModel(rectContour(60, 120), mat);
    const f = addFlange(m, { kind: 'base', edge: 1 }, { length: 50 }); m = f.model;
    m = addCut(m, { face: { kind: 'base' }, shape: 'circle', x: 20, y: 60, d: 8.5 }).model;
    const onFlange = addCut(m, { face: { kind: 'flange', id: f.id }, shape: 'circle', x: 30, y: 60, d: 6 });
    m = onFlange.model;
    const r = regenerate(m);
    const [h1, h2] = r.cutLoops;
    expect(h1.circle).toMatchObject({ cx: 20, cy: 60 });
    // u = 30 from the start sharp corner (x = 60): flat x = 60 + 30 − BD
    expect(h2.circle!.cx).toBeCloseTo(60 + 30 - BD3, 6);
    expect(h2.circle!.cy).toBeCloseTo(60, 6);
    // flat → feature coordinates round trip
    const loc = locateFlat(m, r, { x: h2.circle!.cx, y: 60 });
    expect(loc.face).toBe('flange'); expect(loc.flangeId).toBe(f.id);
    expect(loc.x).toBeCloseTo(30, 6); expect(loc.y).toBeCloseTo(60, 6);
    expect(locateFlat(m, r, { x: 20, y: 60 }).face).toBe('base');
  });
  it('a hole straddling the bend zone is translated, warned, and not distorted', () => {
    let m = newModel(rectContour(60, 120), { ...mat, thickness: 3 });
    const f = addFlange(m, { kind: 'base', edge: 1 }, { length: 50 }); m = f.model;
    const ossb = bendCalc(m.settings, { angle: 90 }).ossb; // 6
    m = addCut(m, { face: { kind: 'flange', id: f.id }, shape: 'circle', x: ossb, y: 60, d: 6 }).model; // centre on the tangent line region
    const r = regenerate(m);
    expect(r.cutLoops[0].circle!.r).toBe(3);
    expect(r.cutLoops[0].circle!.cx).toBeCloseTo(60 + ossb - BD3, 6);
    expect(warningsFor(r, m.features[1].id).map((w) => w.code)).toContain('hole-near-bend');
  });
});

describe('fold map (flat → 3D)', () => {
  it('L bracket: the flange tip stands 50 above the base, outer face flush with the sketch edge', () => {
    let m = newModel(rectContour(60, 120), mat);
    const f = addFlange(m, { kind: 'base', edge: 1 }, { length: 50 }); m = f.model;
    const r = regenerate(m);
    const tipX = 60 + 50 - BD3;
    // outer (bottom) face of an up bend: x = 60, height = 50
    const outer = foldPoint(m, r, { x: tipX, y: 30 }, 1);
    expect(outer.x).toBeCloseTo(60, 5); expect(outer.y).toBeCloseTo(50, 5); expect(outer.z).toBeCloseTo(-30, 6);
    // inner (top) face is one thickness inside
    const inner = foldPoint(m, r, { x: tipX, y: 30 }, 0);
    expect(inner.x).toBeCloseTo(60 - 3, 5); expect(inner.y).toBeCloseTo(50, 5);
    // base points stay put: top face at height t
    expect(foldPoint(m, r, { x: 10, y: 10 }, 0)).toMatchObject({ x: 10, y: 3 });
  });
  it('flange bent down hangs below the base; two bends make a U-lip', () => {
    let m = newModel(rectContour(60, 120), mat);
    const f = addFlange(m, { kind: 'base', edge: 1 }, { length: 40, angle: -90 }); m = f.model;
    const g = addFlange(m, { kind: 'flange', id: f.id }, { length: 20, angle: -90 }); m = g.model;
    const r = regenerate(m);
    const tip = r.elements.find((e) => e.flangeId === g.id)!.endX;
    const p = foldPoint(m, r, { x: 60 + tip, y: 10 }, 1);
    const p0 = foldPoint(m, r, { x: 60 + tip, y: 10 }, 0);
    // first bend down (outer = top face): wall at x = 60 going down to −40; second bend turns back inwards by 20
    expect(p0.y).toBeCloseTo(3 - 40, 4); // mould-line face of the lip
    expect(p.y).toBeCloseTo(3 - 40 + 3, 4);
    expect(p0.x).toBeCloseTo(60 - 20, 3); // lip runs 20 back under the base
  });
});

import { buildFoldedMesh, meshVolume } from '@/design-studio/sheetmetal/foldMesh';
import { evalExpr } from '@/design-studio/sheetmetal/expr';

describe('folded mesh and expressions', () => {
  it('folded mesh volume ≈ flat area × thickness (holes across a bend included)', () => {
    let m = newModel(rectContour(60, 100), { thickness: 3, radius: 3, kOverride: 0.5, cornerGap: 2 });
    const f = addFlange(m, { kind: 'base', edge: 1 }, { length: 40 }); m = f.model;
    m = addCut(m, { face: { kind: 'base' }, shape: 'circle', x: 20, y: 50, d: 10 }).model;
    m = addCut(m, { face: { kind: 'flange', id: f.id }, shape: 'slot', x: 8, y: 50, w: 20, h: 6, rot: 90 }).model;
    const r = regenerate(m);
    const mesh = buildFoldedMesh(m, r);
    const flatArea = Math.abs(area2(r.outline[0])) - r.cutLoops.reduce((s, c) => s + Math.abs(area2(c.poly)), 0);
    expect(mesh.triangleCount).toBeGreaterThan(100);
    // K = 0.5 → neutral fibre = mid-plane, so the folded volume matches the flat volume closely
    const ratio = meshVolume(mesh) / (flatArea * 3);
    expect(ratio).toBeGreaterThan(0.97); expect(ratio).toBeLessThan(1.03);
  });
  it('expressions: arithmetic, variables, functions; invalid input returns null', () => {
    expect(evalExpr('2*(3+4)')).toBe(14);
    expect(evalExpr('t*2+r', { t: 3, r: 2 })).toBe(8);
    expect(evalExpr('sqrt(16)+cos(60)')).toBeCloseTo(4.5, 9);
    expect(evalExpr('2^3^2')).toBe(512);
    expect(evalExpr('10,5/2')).toBeCloseTo(5.25, 9);
    expect(evalExpr('foo+1')).toBeNull();
    expect(evalExpr('1+')).toBeNull();
    expect(evalExpr('')).toBeNull();
  });
});

import { modelToDxf, modelBendTable } from '@/design-studio/sheetmetal/dxf';

describe('DXF of the direct model', () => {
  it('outline, holes and reliefs on CUT; up / down bend lines on separate layers; bend table', () => {
    let m = newModel(rectContour(90, 180), { thickness: 2.5, radius: 3, kOverride: 0.4, cornerGap: 2 });
    m = addFlange(m, { kind: 'base', edge: 1 }, { length: 45, angle: 90 }).model;
    m = addFlange(m, { kind: 'base', edge: 3 }, { length: 45, angle: -90 }).model;
    m = addCut(m, { face: { kind: 'base' }, shape: 'circle', x: 45, y: 90, d: 8 }).model;
    const r = regenerate(m);
    const L = modelToDxf(m, r).split('\n');
    const layers = (type: string) => L.flatMap((l, i) => (l === type && L[i - 1] === '0' ? [L[i + 2]] : []));
    expect(layers('CIRCLE')).toEqual(['CUT']);
    expect(layers('LINE').filter((x) => x === 'BEND_UP')).toHaveLength(1);
    expect(layers('LINE').filter((x) => x === 'BEND_DOWN')).toHaveLength(1);
    expect(layers('LINE').filter((x) => x === 'CUT').length).toBeGreaterThanOrEqual(4);
    const rows = modelBendTable(r);
    expect(rows.map((x) => x.direction)).toEqual(['UP', 'DOWN']);
    expect(rows[0].ba).toBeCloseTo((Math.PI / 2) * (3 + 0.4 * 2.5), 3);
  });
});

import { solidToSheetModel, boxAsPrism, offsetPolygon, wallsOf } from '@/design-studio/sheetmetal/convert';

describe('B: solid box → sheet-metal box', () => {
  const o = { thickness: 2, radius: 2, materialName: 'S235 steel', kOverride: null, side: 'inside' as const };
  const BA = (Math.PI / 2) * (2 + 0.4 * 2), BDt = 2 * 4 - BA;
  it('tray 200×100×50, t=2, r=2, K=0.40: flat 292.796 × 192.796 (hand calculation)', () => {
    const r = solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, o);
    expect(BDt).toBeCloseTo(3.6018, 4);
    const f = flatSize(regenerate(r.model));
    expect(f.w).toBeCloseTo(200 + 2 * (50 - BDt), 3);
    expect(f.w).toBeCloseTo(292.796, 3);
    expect(f.h).toBeCloseTo(192.796, 3);
    expect(r.warnings).toHaveLength(0);
    expect(r.edgeRoles).toEqual(['bend', 'bend', 'bend', 'bend']);
    expect(r.cornerRoles).toEqual(['rip', 'rip', 'rip', 'rip']);
    expect(regenerate(r.model).outline).toHaveLength(1);
    expect(regenerate(r.model).warnings.filter((w) => w.code === 'overlap')).toHaveLength(0);
    // flat area = base + 4 walls − 4 corner rips; walls are (F − BD) deep plus the bend allowance zone
    const area = Math.abs(area2(regenerate(r.model).outline[0]));
    expect(area).toBeGreaterThan(200 * 100);
  });
  it('material outside the original volume: base grows by t, walls by t', () => {
    const r = solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, { ...o, side: 'outside' });
    expect(r.model.base.contour.map((p) => [p.x, p.y]).flat().sort((a, b) => a - b)[0]).toBeCloseTo(-2, 6);
    expect(flatSize(regenerate(r.model)).w).toBeCloseTo(204 + 2 * (52 - BDt), 3);
  });
  it('bend / rip assignment: open wall, closed corner, lid flange, round corner relief', () => {
    const open = solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, { ...o, bendEdges: [true, true, false, true] });
    expect(open.edgeRoles).toEqual(['bend', 'bend', 'open', 'bend']);
    expect(open.cornerRoles).toEqual(['rip', 'rip', 'none', 'none']);
    expect(wallsOf(open.model)).toHaveLength(3);
    expect(regenerate(open.model).outline).toHaveLength(1);
    const closed = solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, { ...o, closedCorners: [1] });
    expect(closed.cornerRoles[1]).toBe('closed');
    const a0 = Math.abs(area2(regenerate(solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, o).model).outline[0]));
    expect(Math.abs(area2(regenerate(closed.model).outline[0]))).toBeGreaterThan(a0);
    const lid = solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, { ...o, lidFlange: 15 });
    expect(wallsOf(lid.model)).toHaveLength(4);
    expect(lid.model.features).toHaveLength(8);
    expect(flatSize(regenerate(lid.model)).h).toBeGreaterThan(flatSize(regenerate(solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, o).model)).h);
    const round = solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, { ...o, cornerRelief: 'round' });
    expect(regenerate(round.model).outline[0].length).toBeGreaterThan(regenerate(solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, o).model).outline[0].length);
  });
  it('prismatic solid from a polygon, other base faces, and a too-low wall warning', () => {
    const lshape = [{ x: 0, y: 0 }, { x: 100, y: 0 }, { x: 100, y: 40 }, { x: 40, y: 40 }, { x: 40, y: 100 }, { x: 0, y: 100 }];
    const r = solidToSheetModel({ kind: 'prism', contour: lshape, height: 30 }, o);
    expect(r.model.base.contour).toHaveLength(6);
    expect(wallsOf(r.model)).toHaveLength(6);
    expect(regenerate(r.model).outline.length).toBeGreaterThanOrEqual(1);
    expect(boxAsPrism({ kind: 'box', w: 200, d: 100, h: 50 }, 'front').height).toBe(100);
    expect(boxAsPrism({ kind: 'box', w: 200, d: 100, h: 50 }, 'left').height).toBe(200);
    expect(solidToSheetModel({ kind: 'box', w: 50, d: 50, h: 3 }, o).warnings.join(' ')).toContain('Wall height');
    expect(offsetPolygon(rectContour(10, 10), 1)[0]).toEqual({ x: -1, y: -1 });
  });
});

import { docCutLoops, studioAnchor, syncDocCuts } from '@/design-studio/sheetmetal/partDocCuts';
import { addRectangle, addCircle, emptySketch } from '@/cad/part/sketch';
import type { PartDoc, SketchFeature, ExtrudeFeature, HoleFeature, LinearPatternFeature } from '@/cad/part/features';

describe('A: cuts and holes from the Part Studio documents', () => {
  const t = 3;
  let model = newModel(rectContour(60, 120), { thickness: t, radius: 3, kOverride: 0.4, cornerGap: 2 });
  const wall = addFlange(model, { kind: 'base', edge: 1 }, { length: 50 });
  model = wall.model;
  const A = studioAnchor(model); // base centre, height 0
  const studio = (x: number, y: number, h: number): [number, number, number] => [x - A.x, h - A.y, -y - A.z];
  const topPlane = { origin: studio(0, 0, t), normal: [0, 1, 0] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] };
  // outer face of the wall (x = 60): u runs along flat +y, v up
  const wallPlane = { origin: studio(60, 0, 0), normal: [1, 0, 0] as [number, number, number], xDir: [0, 0, -1] as [number, number, number] };
  const sketchFeature = (id: string, plane: typeof topPlane, build: (s: ReturnType<typeof emptySketch>) => ReturnType<typeof emptySketch>): SketchFeature =>
    ({ id, type: 'sketch', name: id, plane, planeLabel: 'face', sketch: build(emptySketch(id, id)), visible: false });
  const cutOf = (id: string, sk: string): ExtrudeFeature => ({ id, type: 'extrude', name: 'Cut-Extrude', sketchId: sk, regionKeys: [], distance: 10, direction: 'normal', operation: 'cut' });
  const rectAt = (cx: number, cy: number, w = 10, h = 10) => (s: ReturnType<typeof emptySketch>) => addRectangle(s, { x: cx - w / 2, y: cy - h / 2 }, { x: cx + w / 2, y: cy + h / 2 }).sketch;

  it('a sketch + extrude-cut on the base becomes a cut at the right flat place', () => {
    const doc: PartDoc = { name: 'p', features: [sketchFeature('s1', topPlane, rectAt(20, 60)), cutOf('e1', 's1')] };
    const out = syncDocCuts(model, doc);
    const r = regenerate(out);
    expect(out.features.filter((f) => f.kind === 'cut')).toHaveLength(1);
    const loop = r.cutLoops[0].poly;
    const cx = loop.reduce((s, p) => s + p.x, 0) / loop.length, cy = loop.reduce((s, p) => s + p.y, 0) / loop.length;
    expect(cx).toBeCloseTo(20, 1); expect(cy).toBeCloseTo(60, 1);
    expect(Math.abs(area2(loop))).toBeCloseTo(100, 0);
  });
  it('a cut sketched on the flange face lands on the flange: x = X + u − BD', () => {
    const doc: PartDoc = { name: 'p', features: [sketchFeature('s2', wallPlane, (s) => addCircle(s, { x: 60, y: 30 }, 4).sketch), cutOf('e2', 's2')] };
    const out = syncDocCuts(model, doc);
    const cut = out.features.find((f) => f.kind === 'cut')!;
    expect(cut.kind === 'cut' && cut.face.kind).toBe('flange');
    const loop = regenerate(out).cutLoops[0].poly;
    const cx = loop.reduce((s, p) => s + p.x, 0) / loop.length, cy = loop.reduce((s, p) => s + p.y, 0) / loop.length;
    expect(cx).toBeCloseTo(60 + 30 - BD3, 1);
    expect(cy).toBeCloseTo(60, 1);
  });
  it('a hole feature across the bend maps into the flat pattern and raises the hole-near-bend warning', () => {
    const hole: HoleFeature = { id: 'h1', type: 'hole', name: 'Hole 1', holeType: 'simple', standardSize: 'Custom', diameter: 6, depth: 10, isThroughAll: true, plane: topPlane, center: { x: 57, y: 60 } };
    const out = syncDocCuts(model, { name: 'p', features: [hole] });
    const r = regenerate(out);
    expect(r.cutLoops[0].circle!.r).toBe(3);
    // the point (57, top) lies in the bend zone: neutral-fibre position is ≈ 54 + BA·(angle share)
    expect(r.cutLoops[0].circle!.cx).toBeGreaterThan(55); expect(r.cutLoops[0].circle!.cx).toBeLessThan(59.5);
    expect(r.cutLoops[0].circle!.cy).toBeCloseTo(60, 1);
    expect(r.warnings.map((w) => w.code)).toContain('hole-near-bend');
    // and it folds back into the 3D mesh
    expect(buildFoldedMesh(out, r).triangleCount).toBeGreaterThan(100);
  });
  it('patterns of a cut give one cut per instance; sync is idempotent and follows edits', () => {
    const pat: LinearPatternFeature = { id: 'lp', type: 'linearPattern', name: 'Pattern', targetFeatureId: 'e1', dir1Axis: 'X', dir1Count: 3, dir1Spacing: 10 };
    const doc: PartDoc = { name: 'p', features: [sketchFeature('s1', topPlane, rectAt(15, 60, 6, 6)), cutOf('e1', 's1'), pat] };
    expect(docCutLoops(doc)).toHaveLength(3);
    const a = syncDocCuts(model, doc);
    expect(a.features.filter((f) => f.kind === 'cut')).toHaveLength(3);
    expect(syncDocCuts(a, doc)).toBe(a);
    const xs = regenerate(a).cutLoops.map((c) => c.poly.reduce((s, p) => s + p.x, 0) / c.poly.length).sort((p, q) => p - q);
    expect(xs[1] - xs[0]).toBeCloseTo(10, 1); expect(xs[2] - xs[1]).toBeCloseTo(10, 1);
    // suppress the cut: its copies disappear
    const sup: PartDoc = { ...doc, features: doc.features.map((f) => (f.id === 'e1' ? { ...f, suppressed: true } as ExtrudeFeature : f)) };
    expect(syncDocCuts(a, sup).features.filter((f) => f.kind === 'cut')).toHaveLength(0);
    // the cut follows its face when the flange changes (cut on the flange)
    const onWall: PartDoc = { name: 'p', features: [sketchFeature('s2', wallPlane, (s) => addCircle(s, { x: 60, y: 30 }, 4).sketch), cutOf('e2', 's2')] };
    const w = syncDocCuts(model, onWall);
    const w2 = updateFeature<SmFlange>(w, wall.id, { length: 70 });
    const c1 = regenerate(w).cutLoops[0].poly[0].x, c2 = regenerate(w2).cutLoops[0].poly[0].x;
    expect(c2).toBeCloseTo(c1, 6); // same distance from the bend: folded coordinates
  });
});

describe('A: a through-all hole passes through every sheet it meets', () => {
  it('hole across a tray goes through both opposite walls and lands on two flanges', () => {
    const tray = solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, { thickness: 2, radius: 2, materialName: 'S235 steel', side: 'inside' }).model;
    const A2 = studioAnchor(tray);
    const plane = { origin: [200 - A2.x, 0, 0 - A2.z + -50] as [number, number, number], normal: [1, 0, 0] as [number, number, number], xDir: [0, 0, -1] as [number, number, number] };
    // wall face x = 200, centre of the wall (flat y = 50), 25 mm above the base bottom
    const hole: HoleFeature = { id: 'h', type: 'hole', name: 'Hole', holeType: 'simple', standardSize: 'Custom', diameter: 8, depth: 10, isThroughAll: true, plane: { ...plane, origin: [100, 0, 0] }, center: { x: 0, y: 25 } };
    const out = syncDocCuts(tray, { name: 'p', features: [hole] });
    const cuts = out.features.filter((f): f is SmCut => f.kind === 'cut');
    expect(cuts).toHaveLength(2);
    expect(cuts.every((c) => c.face.kind === 'flange')).toBe(true);
    expect(new Set(cuts.map((c) => (c.face.kind === 'flange' ? c.face.id : ''))).size).toBe(2);
    // both holes are the same distance up their wall (u = 25 from the sharp corner)
    expect(cuts[0].x).toBeCloseTo(25, 0); expect(cuts[1].x).toBeCloseTo(25, 0);
    // limited depth cuts only the first wall
    const shallow = syncDocCuts(tray, { name: 'p', features: [{ ...hole, isThroughAll: false, depth: 5 }] });
    expect(shallow.features.filter((f) => f.kind === 'cut')).toHaveLength(1);
  });
});

import { readFileSync } from 'node:fs';

describe('workspace layout regressions (source level; the layout itself is checked in the browser)', () => {
  const src = readFileSync('src/design-studio/sheetmetal/SheetMetalWorkspace.tsx', 'utf8');
  it('the viewport column grows in the shell (flex-1) — it was 0 px wide inside the hosted flex row, so the canvas never showed', () => {
    expect(src).toMatch(/className="relative min-w-0 min-h-0 flex-1[^"]*">\s*<SheetMetalViewport \/>/);
  });
  it('the feature tree falls back to an inline column when the shell\'s left region is closed', () => {
    expect(src).toContain('regions && !regions.left');
    expect(src).toContain('data-testid="sm-tree"');
  });
  it('the hint line spans the viewport instead of wrapping word by word', () => {
    expect(src).toMatch(/absolute left-2 bottom-2 right-2/);
  });
});

import { analyzeMesh } from '@/design-studio/sheetmetal/meshCheck';
import { buildFoldedMesh as buildMesh, mergedOpenings, BEND_STEP_DEG, foldedEdgeSegments } from '@/design-studio/sheetmetal/foldMesh';

describe('B: the folded mesh is a closed, well-shaped solid (bend tessellation, cuts through the sheet)', () => {
  const settings = { thickness: 3, radius: 3, kOverride: 0.5, cornerGap: 2 };
  const flatVolume = (m: SmModel) => {
    const r = regenerate(m);
    const outline = r.outline.reduce((s, p) => s + Math.abs(area2(p)), 0);
    const holes = mergedOpenings(r).reduce((s, p) => s + Math.abs(area2(p)), 0);
    return (outline - holes) * m.settings.thickness;
  };
  const check = (m: SmModel, label: string) => {
    const r = regenerate(m);
    const mesh = buildMesh(m, r);
    const rep = analyzeMesh(mesh.positions, 1e-4);
    expect(rep.boundaryEdges, `${label}: open edges`).toBe(0);
    expect(rep.nonManifoldEdges, `${label}: non-manifold`).toBe(0);
    expect(rep.inconsistentEdges, `${label}: flipped neighbours`).toBe(0);
    expect(rep.degenerateTriangles / rep.triangles, `${label}: degenerate`).toBeLessThan(0.02);
    // the fans that close T-junctions next to cut-outs are thin; they are rare and bounded
    expect(rep.slivers / rep.triangles, `${label}: slivers`).toBeLessThan(0.06);
    expect(rep.maxAspect, `${label}: worst sliver`).toBeLessThan(10000);
    // K = 0.5: neutral fibre = mid-plane, so the folded volume matches flat area × t closely
    expect(rep.volume / flatVolume(m), `${label}: volume`).toBeGreaterThan(0.985);
    expect(rep.volume / flatVolume(m), `${label}: volume`).toBeLessThan(1.015);
    return { r, mesh, rep };
  };

  it('L bracket: closed manifold, volume = flat area × t', () => {
    let m = newModel(rectContour(60, 120), settings);
    m = addFlange(m, { kind: 'base', edge: 1 }, { length: 40 }).model;
    check(m, 'L');
  });

  it('U channel with a hole and a slot: closed, and every opening wall is exactly the sheet thickness', () => {
    let m = newModel(rectContour(90, 180), settings);
    const a = addFlange(m, { kind: 'base', edge: 1 }, { length: 45 }); m = a.model;
    m = addFlange(m, { kind: 'base', edge: 3 }, { length: 45 }).model;
    m = addCut(m, { face: { kind: 'base' }, shape: 'circle', x: 45, y: 60, d: 12 }).model;
    m = addCut(m, { face: { kind: 'base' }, shape: 'slot', x: 45, y: 130, w: 30, h: 8 }).model;
    m = addCut(m, { face: { kind: 'flange', id: a.id }, shape: 'circle', x: 8, y: 80, d: 6 }).model; // across the bend zone
    const { r } = check(m, 'U');
    for (const loop of mergedOpenings(r)) {
      for (const p of loop) {
        const top = foldPoint(m, r, p, 0), bot = foldPoint(m, r, p, 1);
        expect(Math.hypot(top.x - bot.x, top.y - bot.y, top.z - bot.z)).toBeCloseTo(3, 6); // normal cut: wall = thickness
      }
    }
  });

  it('tray: a rectangle and two circles overlapping on a flange unite into ONE opening, no leftovers', () => {
    const tray = solidToSheetModel({ kind: 'box', w: 200, d: 100, h: 50 }, { thickness: 2, radius: 2, materialName: 'S235 steel', kOverride: 0.5, side: 'inside' }).model;
    const flange = tray.features.find((f): f is SmFlange => f.kind === 'flange')!;
    let m = tray;
    m = addCut(m, { face: { kind: 'flange', id: flange.id }, shape: 'rect', x: 25, y: 40, w: 14, h: 22 }).model;
    m = addCut(m, { face: { kind: 'flange', id: flange.id }, shape: 'circle', x: 25, y: 52, d: 16 }).model;
    m = addCut(m, { face: { kind: 'flange', id: flange.id }, shape: 'circle', x: 22, y: 32, d: 8 }).model;
    const { r, mesh } = check(m, 'tray');
    expect(r.cutLoops).toHaveLength(3);
    expect(mergedOpenings(r)).toHaveLength(1);
    // the same sheet, one opening: an edge overlay exists for the outline and the opening only (no triangulation lines)
    const edges = foldedEdgeSegments(m, r);
    expect(edges.length / 6).toBeLessThan(mesh.triangleCount); // far fewer than triangle edges
  });

  it('bend zone: evenly spaced strips from the angle, shared with the adjacent flat faces', () => {
    let m = newModel(rectContour(60, 120), settings);
    const f = addFlange(m, { kind: 'base', edge: 1 }, { length: 40, angle: 90 }); m = f.model;
    const r = regenerate(m); const el = r.elements[0];
    const mesh = buildMesh(m, r);
    const xs = new Set<number>();
    for (let i = 0; i < mesh.flat.length; i += 2) {
      const x = mesh.flat[i]; // base edge 1 runs along +y: flat x is the unrolled coordinate
      if (x >= 60 + el.sx - 1e-6 && x <= 60 + el.ex + 1e-6) xs.add(Math.round((x - 60 - el.sx) * 1e4) / 1e4);
    }
    const strips = Math.ceil(90 / BEND_STEP_DEG);
    const levels = [...xs].sort((a, b) => a - b);
    expect(levels.length).toBe(strips + 1);
    const step = (el.ex - el.sx) / strips;
    levels.forEach((x, i) => expect(x).toBeCloseTo(i * step, 3));
    // the tangent lines coincide with the flat faces: the mesh stays closed there
    expect(analyzeMesh(mesh.positions, 1e-4).boundaryEdges).toBe(0);
  });

  it('thin sheets, 135° and down bends, partial flanges with reliefs stay closed', () => {
    let m = newModel(rectContour(80, 100), { thickness: 1, radius: 1, kOverride: 0.5, cornerGap: 1 });
    m = addFlange(m, { kind: 'base', edge: 1 }, { length: 20, angle: 135 }).model;
    m = addFlange(m, { kind: 'base', edge: 3 }, { length: 15, angle: -90, start: 20, end: 70, relief: 'obround' }).model;
    check(m, 'mixed');
  });
});
