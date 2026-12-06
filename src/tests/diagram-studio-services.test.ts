import { describe, expect, it } from 'vitest';
import { defaultBuilding, generateBuilding, drawBuildingSet, type BuildingProgram } from '@/engines/cad/archPlan';
import { getTemplate, solveDiagram } from '@/engines/diagram/registry';
import { buildingOf, linkDoc, linkStatus, makeLink, programHash, projectLevels, relinkDoc, type ArchProjectRef } from '@/engines/diagram/project/link';
import { installationToSheets, pushIdPrefix, sheetPlacements } from '@/engines/diagram/project/toSheet';
import { heatingFlowLs, minBoreMm, roomHeatLoss, wasteWaterFlow } from '@/engines/diagram/calc/buildingServices';
import { exteriorWallLengthM } from '@/engines/diagram/templates/services';
import type { DiagramDoc, DiagramSolution } from '@/engines/diagram/schema';

const program = (over: Partial<BuildingProgram> = {}): BuildingProgram => ({ ...defaultBuilding(), bedrooms: 2, unitAreaM2: 90, floors: 3, basements: 0, ...over });
const ref = (p = program()): ArchProjectRef => ({ prefix: 'arch-test', title: 'Test block', program: p });
const svc = getTemplate('building-services')!;
const apt = getTemplate('apartment-electrical')!;
const blank = (templateId: string, globals: Record<string, string | number> = {}): DiagramDoc => ({ version: 1, templateId, title: 't', globals, nodes: [], edges: [] });
const linked = (templateId: string, globals: Record<string, string | number> = {}, unit: number | null = null, r = ref()) => {
  const tpl = getTemplate(templateId)!;
  const bm = buildingOf(r.program);
  const level = bm.levels.find((l) => l.floors.includes(1)) ?? bm.levels[0];
  return tpl.prepare!(linkDoc(blank(templateId, globals), r, level.key, unit, 1));
};
const check = (s: DiagramSolution, id: string) => s.checks.find((c) => c.id === id);

describe('sizing formulas', () => {
  it('EN 12831-1 room heat load: transmission + 0.34·n·V·Δθ', () => {
    const q = roomHeatLoss({ areaM2: 20, heightM: 2.5, extWallM: 4, windowM2: 2 }, { uWall: 0.5, uWindow: 2, thetaInt: 20, thetaExt: -5, airChange: 0.5 });
    // wall net 4·2.5 − 2 = 8 m²
    expect(q.transmissionW).toBeCloseTo((0.5 * 8 + 2 * 2) * 25, 9);
    expect(q.ventilationW).toBeCloseTo(0.34 * 0.5 * 20 * 2.5 * 25, 9);
    expect(q.totalW).toBeCloseTo(q.transmissionW + q.ventilationW, 9);
  });
  it('EN 12056-2: K·√ΣDU, never below the largest DU (user-entered test DU values)', () => {
    expect(wasteWaterFlow([1, 1, 1, 1], 0.5)).toBeCloseTo(1, 12);
    expect(wasteWaterFlow([2, 0.1], 0.5)).toBe(2);
    expect(wasteWaterFlow([], 0.5)).toBe(0);
  });
  it('heating water flow and continuity bore', () => {
    expect(heatingFlowLs(4180, 20)).toBeCloseTo(0.05, 12);
    // 0.05 L/s at 0.5 m/s → d = √(4·5e-5/(π·0.5)) = 11.28 mm
    expect(minBoreMm(0.05, 0.5)).toBeCloseTo(Math.sqrt((4 * 5e-5) / (Math.PI * 0.5)) * 1000, 9);
  });
});

describe('project link', () => {
  it('lists the levels and flats of a generated project', () => {
    const levels = projectLevels(buildingOf(program()));
    expect(levels.length).toBeGreaterThan(0);
    expect(levels.some((l) => l.units.length > 0)).toBe(true);
  });
  it('the programme hash is the project version (key order independent)', () => {
    const p = program();
    const reordered = Object.fromEntries(Object.entries(p).reverse()) as BuildingProgram;
    expect(programHash(reordered)).toBe(programHash(p));
    expect(programHash(program({ unitAreaM2: 110 }))).not.toBe(programHash(p));
  });
  it('whole-level underlay keeps model origin, shafts and opening heights from the project', () => {
    const bm = buildingOf(program());
    const level = bm.levels.find((l) => l.floors.includes(1))!;
    const { underlay, link } = makeLink(ref(), level.key, null, 1);
    expect(underlay.origin).toBeDefined();
    expect(underlay.rooms.length).toBe(level.model.rooms.length + level.model.balconies.length);
    expect(underlay.shafts!.length).toBe(level.model.shafts.length);
    expect(underlay.openings.some((o) => o.kind === 'window' && (o.height ?? 0) > 0)).toBe(true);
    expect(link.rooms.length).toBe(underlay.rooms.length);
    // model ↔ underlay: first room maps back to its model rect
    const r0 = level.model.rooms[0];
    const u0 = underlay.rooms.find((r) => r.id === r0.id)!;
    expect((u0.poly[0][0] + underlay.origin![0]) * 10).toBeCloseTo(r0.rect.x0, 6);
    expect((u0.poly[0][1] + underlay.origin![1]) * 10).toBeCloseTo(r0.rect.y0, 6);
  });
  it('reports stale rooms when the project changes and re-runs on request', () => {
    const d = linked('building-services');
    expect(linkStatus(d, ref()).state).toBe('current');
    const bigger = ref(program({ unitAreaM2: 120 }));
    const st = linkStatus(d, bigger);
    expect(st.state).toBe('stale');
    expect(st.changes.length).toBeGreaterThan(0);
    expect(st.changes.some((c) => /resized|added|removed|Room/.test(c.en))).toBe(true);
    expect(linkStatus(d, undefined).state).toBe('missing');
    const re = svc.prepare!(relinkDoc(d, bigger, 2));
    expect(linkStatus(re, bigger).state).toBe('current');
    expect(re.link!.programHash).toBe(programHash(bigger.program));
  });
  it('the electrical plan uses the same link (one flat) and keeps the linked plan', () => {
    const d = linked('apartment-electrical', { smart_level: 'basic' }, 0);
    expect(d.link!.unitIndex).toBe(0);
    expect(d.underlay!.source).toContain('archPlan');
    expect(d.nodes.length).toBeGreaterThan(10);
    // changing the brief globals must not replace the linked plan
    const next = apt.prepare!({ ...d, globals: { ...d.globals, bedrooms: 4 } }, d);
    expect(next.underlay!.rooms.map((r) => r.id)).toEqual(d.underlay!.rooms.map((r) => r.id));
  });
});

describe('mechanical installation from rooms', () => {
  const d = linked('building-services');
  const s = solveDiagram(d)!;
  const u = d.underlay!;
  it('every wet room gets fixtures connected to a waste stack; stacks sit in the wet shafts', () => {
    const wet = u.rooms.filter((r) => ['bath', 'wc', 'kitchen'].includes(r.kind));
    expect(wet.length).toBeGreaterThan(0);
    for (const r of wet) expect(check(s, `fx-${r.id}`)?.ok, r.id).toBe(true);
    expect(s.checks.filter((c) => c.id.startsWith('drain-'))).toEqual([]);
    const wetShafts = (u.shafts ?? []).filter((x) => x.kind === 'wet');
    for (const sh of wetShafts) expect(d.nodes.some((n) => n.symbol === 'stack' && n.params.shaft === sh.id)).toBe(true);
  });
  it('heated rooms get one emitter per facade window and extracts go to a shaft', () => {
    for (const c of s.checks.filter((x) => x.id.startsWith('rad-'))) expect(c.ok).toBe(true);
    expect(d.nodes.filter((n) => n.symbol === 'extract').length).toBeGreaterThan(0);
    expect(d.nodes.filter((n) => n.symbol === 'boiler').length).toBe(u.rooms.filter((r) => r.kind === 'kitchen').length);
  });
  it('standard data is requested, never invented', () => {
    const txt = s.needsData.map((x) => x.en).join(' ');
    expect(txt).toMatch(/theta_e/);
    expect(txt).toMatch(/EN 12056-2/);
    expect(txt).toMatch(/EN 806-3/);
    expect(s.tables!.find((t) => t.id === 'heat')!.rows.every((r) => r[6] === '—')).toBe(true);
    expect(Object.keys(s.nodeResults).some((k) => k.includes('stack'))).toBe(false);
  });
  it('with user data the heat load and stack flows are computed and sum up', () => {
    const g = { theta_e: -3, u_wall: 0.6, u_window: 2.4, n_air: 0.5, k_factor: 0.5, du_wc: 2, du_basin: 0.5, du_shower: 0.6, du_sink: 0.8, du_washer: 0.8, du_dish: 0.8, du_gully: 0.8, slope_pct: 2 }; // test inputs, not standard values
    const dd = { ...d, globals: { ...d.globals, ...g } };
    const ss = solveDiagram(dd)!;
    const heat = ss.tables!.find((t) => t.id === 'heat')!;
    const sum = heat.rows.reduce((a, r) => a + Number(r[6]), 0);
    expect(sum).toBeGreaterThan(0);
    expect(ss.summary.find((r) => r.key === 'heat')!.value as number).toBeCloseTo(sum / 1000, 6);
    expect(ss.tables!.find((t) => t.id === 'drain')!.rows.every((r) => Number(r[4]) > 0 || r[2] === 0)).toBe(true);
    const anyEdge = Object.values(ss.edgeResults)[0];
    expect(anyEdge.find((r) => r.key === 'fall')!.value as number).toBeCloseTo((anyEdge[0].value as number) * 20, 6);
  });
  it('exterior wall length only counts facade edges', () => {
    const corridor = u.rooms.find((r) => r.kind === 'corridor' || r.kind === 'hall');
    const living = u.rooms.find((r) => r.kind === 'living')!;
    expect(exteriorWallLengthM(u, living)).toBeGreaterThan(1);
    if (corridor) expect(exteriorWallLengthM(u, corridor)).toBeLessThan(exteriorWallLengthM(u, living));
  });
  it('sprinklers are placed only once spacing / area per head are given, respecting both', () => {
    expect(linked('building-services', { sprinklers: 'yes' }).nodes.some((n) => n.symbol === 'sprinkler')).toBe(false);
    const sp = linked('building-services', { sprinklers: 'yes', spr_spacing_m: 4, spr_area_m2: 12 });
    const room = sp.underlay!.rooms.find((r) => r.kind === 'living')!;
    const heads = sp.nodes.filter((n) => n.symbol === 'sprinkler' && n.params.room === room.id).length;
    expect(heads).toBeGreaterThanOrEqual(Math.ceil(room.areaM2 / 12));
  });
});

describe('push to the 2D floor-plan sheets', () => {
  it('finds the plan sheet in the drawing and draws the installation on it, per system layer', () => {
    const r = ref();
    const bm = generateBuilding(r.program);
    const set = drawBuildingSet(bm, { lang: 'tr', idPrefix: r.prefix });
    const d = linked('building-services');
    const pl = sheetPlacements(set.entities, r, d.link!.levelKey);
    expect(pl.length).toBeGreaterThan(0);
    const sheet = set.sheets.find((x) => x.key === pl[0].key)!;
    const out = installationToSheets(d, svc, pl);
    expect(out.layers.map((l) => l.name)).toEqual(expect.arrayContaining(['M-PLUMB', 'M-DRAIN', 'M-HVAC']));
    expect(out.entities.every((e) => e.id.startsWith(pushIdPrefix(d)))).toBe(true);
    // every stack lands inside its shaft rectangle on the sheet
    const level = bm.levels.find((l) => l.key === d.link!.levelKey)!;
    for (const st of d.nodes.filter((n) => n.symbol === 'stack' && n.params.shaft)) {
      const sh = level.model.shafts.find((x) => x.id === st.params.shaft)!;
      const x = (st.x + d.underlay!.origin![0]) * 10 + pl[0].dx;
      const y = (st.y + d.underlay!.origin![1]) * 10 + pl[0].dy;
      expect(x).toBeGreaterThan(sh.rect.x0 + pl[0].dx - 200);
      expect(x).toBeLessThan(sh.rect.x1 + pl[0].dx + 200);
      expect(y).toBeGreaterThan(sh.rect.y0 + pl[0].dy - 200);
      expect(y).toBeLessThan(sh.rect.y1 + pl[0].dy + 200);
    }
    // and everything is inside the sheet frame
    for (const e of out.entities) {
      const g = e.geometry as unknown as { start?: { x: number; y: number }; center?: { x: number; y: number }; position?: { x: number; y: number }; vertices?: { x: number; y: number }[] };
      const p = g.start ?? g.center ?? g.position ?? g.vertices![0];
      expect(p.x).toBeGreaterThan(sheet.box.x0);
      expect(p.x).toBeLessThan(sheet.box.x1);
      expect(p.y).toBeGreaterThan(sheet.box.y0);
      expect(p.y).toBeLessThan(sheet.box.y1);
    }
  });
  it('electrical layers keep their system names (E-*, E-SMART-*)', () => {
    const r = ref();
    const set = drawBuildingSet(generateBuilding(r.program), { lang: 'tr', idPrefix: r.prefix });
    const d = linked('apartment-electrical', { smart_level: 'basic' }, 0);
    const out = installationToSheets(d, apt, sheetPlacements(set.entities, r, d.link!.levelKey));
    const names = out.layers.map((l) => l.name);
    expect(names).toEqual(expect.arrayContaining(['E-LIGHT', 'E-POWER']));
    expect(names.some((n) => n.startsWith('E-SMART'))).toBe(true);
  });
});
