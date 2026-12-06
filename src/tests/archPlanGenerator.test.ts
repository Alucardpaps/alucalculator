import { describe, it, expect } from 'vitest';
import {
  parseBriefFromText, generateFloorPlan, drawPlan, overlapArea, defaultBuilding, stairGeometry, STAIR, UNIT_RULES,
  type PlanModel, type PlanOpening, type PlanRoom, type BuildingProgram,
} from '@/engines/cad/archPlan';
import { generateDrawingFromBrief, generate2DCadFromPrompt } from '@/engines/cad/Aegis2DCadEngine';

const USER_PROMPT =
  '3 katlı bir daire tasarla. her katta 4 daire olsun: ve her daire 120m2 olsun ve her dairede 2 balkon 2 banyo ve 2 tuvalet olsun. apartmanda 1 asansör ve merdivenler olsun. 2 yangın merdiveni olsun.';

/** The opening's mid point must lie on an edge of both rooms it connects. */
function onEdge(r: PlanRoom, o: PlanOpening): boolean {
  const mid = (o.from + o.to) / 2;
  if (o.axis === 'v') return (Math.abs(r.rect.x0 - o.at) < 1 || Math.abs(r.rect.x1 - o.at) < 1) && mid > r.rect.y0 && mid < r.rect.y1;
  return (Math.abs(r.rect.y0 - o.at) < 1 || Math.abs(r.rect.y1 - o.at) < 1) && mid > r.rect.x0 && mid < r.rect.x1;
}

/** Rooms reachable from the core hall through doors and wall-less space joins. */
function reachable(m: PlanModel): Set<string> {
  const byId = new Map(m.rooms.map((r) => [r.id, r]));
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  for (const o of m.openings) {
    if (o.kind === 'window' || o.rooms.includes('outside')) continue;
    const [a, b] = o.rooms.map((id) => byId.get(id)!);
    expect(onEdge(a, o) && onEdge(b, o)).toBe(true);
    link(a.id, b.id);
  }
  for (const a of m.rooms) for (const b of m.rooms) if (a !== b && (a.spaceId === b.spaceId || a.openTo?.includes(b.id))) link(a.id, b.id);
  const start = m.rooms.find((r) => r.kind === 'hall')!.id;
  const seen = new Set([start]);
  const queue = [start];
  while (queue.length) for (const n of adj.get(queue.shift()!) ?? []) if (!seen.has(n)) { seen.add(n); queue.push(n); }
  return seen;
}

function checkInvariants(p: BuildingProgram) {
  const m = generateFloorPlan(p);
  // units: count and gross area within tolerance
  expect(m.units).toHaveLength(p.unitsPerFloor);
  for (const u of m.units) expect(Math.abs(u.grossAreaM2 - p.unitAreaM2) / p.unitAreaM2).toBeLessThanOrEqual(UNIT_RULES.areaTolerance);
  // no overlapping rooms
  for (let i = 0; i < m.rooms.length; i++) for (let j = i + 1; j < m.rooms.length; j++) expect(overlapArea(m.rooms[i].rect, m.rooms[j].rect)).toBe(0);
  // unit rooms tile the unit exactly
  for (const u of m.units) {
    const sum = u.roomIds.reduce((s, id) => { const r = m.rooms.find((x) => x.id === id)!.rect; return s + (r.x1 - r.x0) * (r.y1 - r.y0); }, 0);
    expect(sum).toBe((u.rect.x1 - u.rect.x0) * (u.rect.y1 - u.rect.y0));
  }
  // every room reachable from the core hall
  const seen = reachable(m);
  for (const r of m.rooms) expect(seen.has(r.id)).toBe(true);
  // fire stairs present with doors from the hall
  const fire = m.rooms.filter((r) => r.kind === 'fireStair');
  expect(fire).toHaveLength(Math.min(2, p.fireStairs));
  for (const f of fire) expect(m.openings.some((o) => o.kind === 'fireDoor' && o.rooms.includes(f.id))).toBe(true);
  // stair geometry: Blondel and PAİY limits, flights fit inside the clear shaft
  for (const s of m.stairs) {
    expect(2 * s.riserMm + s.goingMm).toBeGreaterThanOrEqual(600);
    expect(2 * s.riserMm + s.goingMm).toBeLessThanOrEqual(650);
    expect(s.riserMm).toBeLessThanOrEqual(STAIR.maxRiserMm);
    expect(s.goingMm).toBeGreaterThanOrEqual(STAIR.minGoingMm);
    expect(s.risers * s.riserMm).toBeCloseTo(p.storeyHeightM * 1000, 3);
    const len = s.run === 'y' ? s.clear.y1 - s.clear.y0 : s.clear.x1 - s.clear.x0;
    const wid = s.run === 'y' ? s.clear.x1 - s.clear.x0 : s.clear.y1 - s.clear.y0;
    expect((Math.ceil(s.risers / 2) - 1) * s.goingMm + 2 * s.flightWidthMm).toBeLessThanOrEqual(len + 1);
    expect(2 * s.flightWidthMm).toBeLessThanOrEqual(wid);
  }
  // no regulation / access warnings for sensible programmes
  expect(m.warnings).toEqual([]);
  // exterior walls thicker than partitions
  expect(m.walls.filter((w) => w.exterior).every((w) => w.thickness >= 250)).toBe(true);
  return m;
}

describe('floor-plan generator', () => {
  it("lays out the user's building: core, 4 flats, rooms, fire stairs, lift", () => {
    const m = checkInvariants(parseBriefFromText(USER_PROMPT).building!);
    expect(m.lifts).toHaveLength(1);
    expect(m.stairs.filter((s) => s.kind === 'main')).toHaveLength(1);
    expect(m.balconies).toHaveLength(8);
    for (const u of m.units) {
      const kinds = u.roomIds.map((id) => m.rooms.find((r) => r.id === id)!.kind);
      expect(kinds.filter((k) => k === 'bath')).toHaveLength(2);
      expect(kinds.filter((k) => k === 'wc')).toHaveLength(2);
      expect(kinds.filter((k) => k === 'master' || k === 'bedroom')).toHaveLength(3);
      expect(kinds).toContain('living');
      expect(kinds).toContain('kitchen');
    }
    expect(m.warnings).toEqual([]); // every room meets the PAİY minima
    expect(m.grid.x.length).toBeGreaterThanOrEqual(4);
    expect(m.grid.y.length).toBeGreaterThanOrEqual(3);
  });

  it('keeps its invariants over a range of programmes', () => {
    for (const units of [1, 2, 3, 4, 5, 6, 8]) {
      for (const area of [60, 95, 160]) {
        checkInvariants({ ...defaultBuilding(), unitsPerFloor: units, unitAreaM2: area, bedrooms: UNIT_RULES.bedroomsForArea(area), fireStairs: units > 2 ? 2 : 1, lifts: 1 });
      }
    }
  });

  it('computes stair geometry with the Blondel rule', () => {
    const s = stairGeometry(3.0);
    expect(s.risers).toBe(18);
    expect(s.riserMm).toBeCloseTo(166.67, 1);
    expect(s.goingMm).toBe(297);
  });

  it('draws editable entities: walls, door arcs, windows, dims, grid, labels, title block', () => {
    const b = parseBriefFromText(USER_PROMPT);
    const m = generateFloorPlan(b.building!);
    const ents = drawPlan(m, { idPrefix: 't' });
    const by = (t: string) => ents.filter((e) => e.geometry.type === t);
    const doors = m.openings.filter((o) => ['door', 'entrance', 'fireDoor', 'balconyDoor'].includes(o.kind));
    expect(ents.filter((e) => e.layerId === 'layer-arch-door' && e.geometry.type === 'ARC').length).toBeGreaterThanOrEqual(doors.length);
    expect(ents.filter((e) => e.layerId === 'layer-arch-glaz').length).toBe(4 * m.openings.filter((o) => o.kind === 'window').length);
    expect(by('DIMENSION').length).toBeGreaterThanOrEqual(8);
    // wall outlines are chained into polylines (one entity per connected run)
    expect(ents.filter((e) => (e.layerId === 'layer-arch-wall-ext' || e.layerId === 'layer-arch-wall-int') && e.geometry.type === 'POLYLINE').length).toBeGreaterThan(10);
    const texts = by('TEXT').map((e) => (e.geometry as any).content as string);
    for (const label of ['SALON', 'BANYO', 'WC', 'MUTFAK', 'YANGIN MERDİVENİ', 'MERDİVEN', 'KAT HOLÜ', 'N', 'A', '1']) expect(texts).toContain(label);
    expect(texts.some((t) => /m²$/.test(t))).toBe(true);
    expect(texts.some((t) => t.includes('Kat listesi: 1. Kat, 2. Kat, 3. Kat'))).toBe(true);
    // door arcs are quarter circles in radians
    for (const e of ents) if (e.geometry.type === 'ARC' && e.layerId === 'layer-arch-door') {
      const g = e.geometry;
      const sweep = (((g.endAngle - g.startAngle) % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
      expect(sweep).toBeCloseTo(Math.PI / 2, 6);
    }
    // unique ids
    expect(new Set(ents.map((e) => e.id)).size).toBe(ents.length);
  });

  it('draws one sheet per floor on request', () => {
    const b = parseBriefFromText(USER_PROMPT);
    const typical = drawPlan(generateFloorPlan(b.building!), { idPrefix: 'a' }).length;
    const per = drawPlan(generateFloorPlan({ ...b.building!, sheets: 'perFloor' }), { idPrefix: 'b' });
    expect(per.length).toBe(typical * 3);
    expect(per.some((e) => e.geometry.type === 'TEXT' && (e.geometry as any).content.includes('3. KAT PLANI'))).toBe(true);
  });

  it('returns a drawing with layers, assumptions and methodology metadata', () => {
    const d = generateDrawingFromBrief(parseBriefFromText(USER_PROMPT), { idPrefix: 'x' });
    expect(d.layers!.map((l) => l.name)).toEqual(expect.arrayContaining(['A-WALL-EXT', 'A-WALL-INT', 'S-WALL', 'S-COLS', 'A-DOOR', 'A-GLAZ', 'S-GRID', 'A-ANNO-DIMS']));
    expect(d.layers!.find((l) => l.name === 'S-GRID')!.lineType).toBe('CENTER');
    expect(d.assumptions!.length).toBeGreaterThan(2);
    expect(d.metadata!.methodologyType).toBe('heuristic');
    expect(d.metadata!.calculationHash).toMatch(/\w+/);
  });
});

describe('mechanical part routing still works', () => {
  it('flange, bracket, NEMA, keyed shaft, IPE, desk, plate', () => {
    const flange = generate2DCadFromPrompt('DN50 PN16 Boru Flanşı');
    expect(flange.entities.filter((e) => e.geometry.type === 'CIRCLE').length).toBeGreaterThanOrEqual(7);
    expect(flange.standards).toContain('EN 1092-1 (PN16, type 01)');
    const nema = generate2DCadFromPrompt('NEMA 23 step motor montaj plakası 60x60mm');
    expect(nema.entities.filter((e) => e.geometry.type === 'CIRCLE')).toHaveLength(5);
    const shaft = generate2DCadFromPrompt('DIN 6885 kamalı mil Ø40mm');
    expect(shaft.entities.some((e) => e.geometry.type === 'POLYLINE' && (e.geometry as any).bulges?.some((b: number) => b > 1))).toBe(true);
    const ipe = generate2DCadFromPrompt('IPE 200 kiriş kesiti');
    const poly = ipe.entities.find((e) => e.geometry.type === 'POLYLINE')!.geometry as any;
    expect(poly.vertices).toHaveLength(16);
    expect(Math.max(...poly.vertices.map((v: any) => v.y)) - Math.min(...poly.vertices.map((v: any) => v.y))).toBe(200);
    expect(generate2DCadFromPrompt('4 kişilik ofis masası 2800x1400').name).toContain('2800');
    expect(generate2DCadFromPrompt('120x80 plaka M8').entities.filter((e) => e.geometry.type === 'CIRCLE')).toHaveLength(4);
  });
});
