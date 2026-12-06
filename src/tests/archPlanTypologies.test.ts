import { describe, it, expect } from 'vitest';
import {
  parseBriefFromText, generateBuilding, overlapArea, briefFromAi, validateAiBrief, summarizeBrief,
  Builder, drawLevelSheet, drawBuildingSet, runChecks, type BuildingModel, type PlanModel,
} from '@/engines/cad/archPlan';

import { generateDrawingFromBrief } from '@/engines/cad/Aegis2DCadEngine';
const area = (r: { x0: number; y0: number; x1: number; y1: number }) => (r.x1 - r.x0) * (r.y1 - r.y0);

/** Rooms reachable from the circulation through doors and wall-less joins. */
function reachable(m: PlanModel): Set<string> {
  const adj = new Map<string, Set<string>>();
  const link = (a: string, b: string) => {
    if (!adj.has(a)) adj.set(a, new Set());
    if (!adj.has(b)) adj.set(b, new Set());
    adj.get(a)!.add(b);
    adj.get(b)!.add(a);
  };
  // exterior doors count: a plant room entered from outside is reachable
  for (const o of m.openings) if (o.kind !== 'window') link(o.rooms[0], o.rooms[1]);
  link('outside', m.rooms.find((r) => r.kind === 'corridor' || r.kind === 'hall')!.id);
  for (const a of m.rooms) for (const b of m.rooms) if (a !== b && (a.spaceId === b.spaceId || a.openTo?.includes(b.id))) link(a.id, b.id);
  const start = m.rooms.find((r) => r.kind === 'corridor' || r.kind === 'hall')!.id;
  const seen = new Set([start]);
  const q = [start];
  while (q.length) for (const n of adj.get(q.shift()!) ?? []) if (!seen.has(n)) { seen.add(n); q.push(n); }
  return seen;
}

function levelInvariants(m: PlanModel) {
  // rooms never overlap and tile the footprint (bar) / units (residential)
  for (let i = 0; i < m.rooms.length; i++) for (let j = i + 1; j < m.rooms.length; j++) expect(overlapArea(m.rooms[i].rect, m.rooms[j].rect)).toBe(0);
  if (m.typology !== 'residential' && m.typology !== 'mixed') expect(m.rooms.reduce((s, r) => s + area(r.rect), 0)).toBe(area(m.building));
  // every room except riser shafts is reachable from the circulation
  const seen = reachable(m);
  for (const r of m.rooms) if (r.kind !== 'shaft' && r.kind !== 'lift') expect(seen.has(r.id), `${m.level}: ${r.label.en} unreachable`).toBe(true);
  // openings sit on an edge of the rooms they join
  for (const o of m.openings) for (const id of o.rooms) {
    if (id === 'outside') continue;
    const r = m.rooms.find((x) => x.id === id)!;
    const mid = (o.from + o.to) / 2;
    const onEdge = o.axis === 'v'
      ? (Math.abs(r.rect.x0 - o.at) < 1 || Math.abs(r.rect.x1 - o.at) < 1) && mid > r.rect.y0 && mid < r.rect.y1
      : (Math.abs(r.rect.y0 - o.at) < 1 || Math.abs(r.rect.y1 - o.at) < 1) && mid > r.rect.x0 && mid < r.rect.x1;
    expect(onEdge, `${m.level} ${o.kind} off the edge of ${r.label.en}`).toBe(true);
  }
  // wall classes: envelope 250, partitions ≤ 200, RC cores 250
  for (const w of m.walls) {
    if (w.cls === 'ext') expect(w.thickness).toBe(250);
    if (w.cls === 'int') expect(w.thickness).toBeLessThanOrEqual(200);
    if (w.cls === 'rc') expect(w.thickness).toBe(250);
  }
  expect(m.walls.some((w) => w.cls === 'rc')).toBe(true);
  expect(m.grid.x.length).toBeGreaterThanOrEqual(3);
  expect(m.grid.y.length).toBeGreaterThanOrEqual(3);
  expect(m.columns.length).toBeGreaterThan(4);
}

function buildingInvariants(bm: BuildingModel) {
  for (const l of bm.levels) levelInvariants(l.model);
  // the same structure on every level, the same footprint
  const fp = bm.levels[0].model.building;
  for (const l of bm.levels) {
    expect(l.model.columns).toEqual(bm.structure.columns);
    if (bm.program.typology !== 'residential' && bm.program.typology !== 'mixed') expect(l.model.building).toEqual(fp);
  }
  // fire stairs with a lobby + pressurisation shaft on every level
  for (const l of bm.levels) {
    const fire = l.model.rooms.filter((r) => r.kind === 'fireStair');
    expect(fire.length).toBe(Math.min(2, bm.program.fireStairs));
    expect(l.model.rooms.filter((r) => r.kind === 'fireLobby').length).toBe(fire.length);
    expect(l.model.shafts.filter((s) => s.kind === 'press').length).toBe(fire.length);
  }
  // every opening has a type code
  for (const l of bm.levels) for (const o of l.model.openings) if (o.kind !== 'opening') expect(o.code).toMatch(/^[A-Z]+\d+$/);
  expect(bm.metadata.calculationHash).toMatch(/\w+/);
}

const kinds = (m: PlanModel) => m.rooms.map((r) => r.kind);

describe('typologies — brief', () => {
  it('reads a Turkish school brief', () => {
    const b = parseBriefFromText('3 katlı ortaokul, 24 derslik, 4 laboratuvar, koridor genişliği 3.2 m, bodrum kat');
    expect(b.building).toMatchObject({ typology: 'school', floors: 3, basements: 1, school: { classrooms: 24, labs: 4, corridorWidthM: 3.2 } });
    expect(b.building!.storeyHeightM).toBe(3.6);
    expect(b.sources['school.classrooms']).toBe('text');
    expect(summarizeBrief(b, 'tr')).toContain('24 derslik');
  });

  it('reads an English hospital brief and a Turkish mall brief', () => {
    const h = parseBriefFromText('4-storey hospital with 16 clinics, 4 operating theatres and 2 bed lifts');
    expect(h.building).toMatchObject({ typology: 'hospital', floors: 4, hospital: { clinics: 16, operatingTheatres: 4, bedLifts: 2 } });
    const m = parseBriefFromText('2 katlı AVM, 30 mağaza, atrium ve 4 yürüyen merdiven');
    expect(m.building).toMatchObject({ typology: 'mall', floors: 2, mall: { shops: 30, atrium: true, escalators: 4 } });
    const x = parseBriefFromText('6 katlı karma kullanım, zeminde dükkan, her katta 4 daire 100 m2');
    expect(x.building).toMatchObject({ typology: 'mixed', floors: 6, unitsPerFloor: 4, unitAreaM2: 100 });
  });

  it('AI JSON carries the typology sub-programme; text numbers still win', () => {
    const ai = { kind: 'building', title: 'okul', building: { typology: 'school', floors: 2, school: { classrooms: 30, labs: 3, corridorWidthM: null } } };
    expect(validateAiBrief(ai)).toEqual([]);
    const b = briefFromAi('2 katlı okul, 20 derslik', ai);
    expect(b.building!.typology).toBe('school');
    expect(b.building!.school.classrooms).toBe(20); // text
    expect(b.building!.school.labs).toBe(3); // AI
    expect(b.sources['school.labs']).toBe('ai');
    expect(validateAiBrief({ kind: 'building', building: { typology: 'castle' } })[0]).toMatch(/typology/);
    expect(validateAiBrief({ kind: 'building', building: { typology: 'school', school: { classrooms: 'many' } } })[0]).toMatch(/school.classrooms/);
  });
});

describe('typologies — layouts', () => {
  it('residential: basement + ground (entrance hall) + typical floors', () => {
    const bm = generateBuilding(parseBriefFromText('5 katlı apartman, bodrum, her katta 4 daire, 110 m2, asansör, 2 yangın merdiveni').building!);
    buildingInvariants(bm);
    expect(bm.levels.map((l) => l.level)).toEqual(['basement', 'ground', 'typical']);
    expect(kinds(bm.levels[1].model)).toContain('lobby');
    expect(bm.levels[1].model.units).toHaveLength(3);
    expect(bm.levels[2].model.units).toHaveLength(4);
    expect(kinds(bm.levels[0].model)).toContain('shelter');
    expect(bm.levels[2].floors).toEqual([1, 2, 3, 4]);
  });

  it('school: classrooms, labs, MEB corridor, end stairs', () => {
    const bm = generateBuilding(parseBriefFromText('3 katlı okul, 24 derslik, 4 laboratuvar').building!);
    buildingInvariants(bm);
    const all = bm.levels.flatMap((l) => l.model.rooms.filter((r) => r.kind === 'classroom').map(() => l.floors.length));
    expect(all.reduce((s, n) => s + n, 0)).toBeGreaterThanOrEqual(24);
    const typ = bm.levels.find((l) => l.level === 'typical')!.model;
    expect(kinds(typ)).toContain('lab');
    // MEB: double-loaded corridor ≥ 3.00 m clear
    const corr = typ.rooms.find((r) => r.kind === 'corridor' && r.labelled)!;
    expect(corr.rect.y1 - corr.rect.y0 - 200).toBeGreaterThanOrEqual(3000);
    // classroom net area for ~30 pupils (≥ 1.5 m² / pupil)
    for (const r of typ.rooms.filter((x) => x.kind === 'classroom')) expect(r.netAreaM2).toBeGreaterThanOrEqual(45);
  });

  it('hospital: clinics on the ground floor, surgery floor, wards, bed lifts', () => {
    const bm = generateBuilding(parseBriefFromText('4 katlı hastane, 12 poliklinik, 4 ameliyathane, 2 yatak asansörü').building!);
    buildingInvariants(bm);
    expect(bm.levels.map((l) => l.level)).toEqual(['ground', 'surgery', 'ward']);
    const g = bm.levels[0].model, s = bm.levels[1].model, w = bm.levels[2].model;
    expect(g.rooms.filter((r) => r.kind === 'clinic').length).toBeGreaterThanOrEqual(12);
    for (const r of g.rooms.filter((x) => x.kind === 'clinic')) expect(r.netAreaM2).toBeGreaterThanOrEqual(20);
    const ots = s.rooms.filter((r) => r.kind === 'ot');
    expect(ots).toHaveLength(4);
    for (const r of ots) expect(r.netAreaM2).toBeGreaterThanOrEqual(42);
    expect(w.rooms.filter((r) => r.kind === 'ward' && r.labelled).length).toBeGreaterThan(6);
    expect(g.lifts.filter((l) => l.bed)).toHaveLength(2);
    // BYKHY Md. 49(2): hospital corridors ≥ 2.00 m
    const corr = g.rooms.find((r) => r.kind === 'corridor' && r.labelled)!;
    expect(corr.rect.y1 - corr.rect.y0 - 200).toBeGreaterThanOrEqual(2000);
  });

  it('mall: shops, mall street, atrium void with escalators above the ground floor', () => {
    const bm = generateBuilding(parseBriefFromText('2 katlı AVM, 24 mağaza, atrium, 2 yürüyen merdiven').building!);
    buildingInvariants(bm);
    const g = bm.levels[0].model, up = bm.levels[1].model;
    expect(g.rooms.filter((r) => r.kind === 'shop').length + up.rooms.filter((r) => r.kind === 'shop').length).toBeGreaterThanOrEqual(24);
    expect(g.voids).toHaveLength(0);
    expect(up.voids).toHaveLength(1);
    expect(up.escalators).toHaveLength(2);
    for (const e of up.escalators) expect(e.rect.x1 - e.rect.x0).toBeGreaterThan(5 / Math.tan(Math.PI / 6) * 1000);
  });

  it('mixed use: retail floor below, flats above', () => {
    const bm = generateBuilding(parseBriefFromText('5 katlı karma kullanım, zeminde dükkan, her katta 4 daire 100 m2, asansör, 2 yangın merdiveni').building!);
    buildingInvariants(bm);
    expect(bm.levels.map((l) => l.level)).toEqual(['commercial', 'typical']);
    expect(kinds(bm.levels[0].model).filter((k) => k === 'shop')).toHaveLength(3);
  });
});

describe('typologies — construction-drawing layers', () => {
  const briefs = {
    residential: '5 katlı apartman, bodrum, her katta 4 daire, 110 m2, asansör, 2 yangın merdiveni',
    school: '3 katlı okul, 24 derslik, 4 laboratuvar',
    hospital: '4 katlı hastane, 12 poliklinik, 4 ameliyathane, 2 yatak asansörü',
    mall: '2 katlı AVM, 24 mağaza, atrium, 2 yürüyen merdiven',
  };
  for (const [name, text] of Object.entries(briefs)) {
    it(`${name}: wall classes, columns, shafts, furniture, codes, 3-tier dims, level marks`, () => {
      const bm = generateBuilding(parseBriefFromText(text).building!);
      for (const l of bm.levels) {
        const b = new Builder(`t-${l.key}`);
        drawLevelSheet(b, l.model, { lang: 'tr', title: l.title.tr, floors: l.floors, floorNames: l.floors.map(String), flatFloorNo: Math.max(1, l.floors[0]), storeyMm: bm.storeyMm });
        const ents = b.out;
        const on = (key: string) => ents.filter((e) => e.layerId === `layer-arch-${key}`);
        for (const key of ['wall-ext', 'wall-int', 'rc-wall', 'rc-patt', 'cols', 'shaft', 'door-iden', 'levl', 'grid', 'dims', ...(l.model.openings.some((o) => o.kind === 'window') ? ['glaz-iden'] : [])]) expect(on(key).length, `${name}/${l.level}: ${key}`).toBeGreaterThan(0);
        expect(on('furn').length + on('san').length, `${name}/${l.level}: furniture`).toBeGreaterThan(5);
        expect(on('cols').filter((e) => e.geometry.type === 'HATCH')).toHaveLength(l.model.columns.length + 1); // + legend swatch
        // three dimension tiers on every facade + interior room dims
        expect(ents.filter((e) => e.geometry.type === 'DIMENSION').length).toBeGreaterThan(4 * 3);
        // every coded opening has its tag
        const tags = new Set(ents.filter((e) => e.geometry.type === 'TEXT' && (e.layerId.endsWith('-iden'))).map((e) => (e.geometry as { content: string }).content));
        for (const o of l.model.openings) if (o.code) expect(tags.has(o.code)).toBe(true);
        // light enough for the editor (≈ 7k entities for the whole sheet set)
        expect(ents.length).toBeLessThan(3500);
        expect(new Set(ents.map((e) => e.id)).size).toBe(ents.length);
      }
    });
  }
});

describe('typologies — sheet set', () => {
  const cases = {
    residential: '6 katlı apartman, bodrum, her katta 4 daire, 110 m2, asansör, 2 yangın merdiveni',
    school: '3 katlı okul, 24 derslik, 4 laboratuvar',
    hospital: '4 katlı hastane, 12 poliklinik, 4 ameliyathane, 2 yatak asansörü',
    mall: '2 katlı AVM, 24 mağaza, atrium, 2 yürüyen merdiven',
    mixed: '5 katlı karma kullanım, zeminde dükkan, her katta 4 daire 100 m2, asansör, 2 yangın merdiveni',
  };
  for (const [name, text] of Object.entries(cases)) {
    it(`${name}: plans + roof + 2 sections + 4 elevations + schedules, light and non-overlapping`, () => {
      const bm = generateBuilding(parseBriefFromText(text).building!);
      const set = drawBuildingSet(bm, { idPrefix: name });
      const count = (k: string) => set.sheets.filter((s) => s.kind === k).length;
      expect(count('plan')).toBe(bm.levels.length);
      expect(count('roof')).toBe(1);
      expect(count('section')).toBe(2);
      expect(count('elevation')).toBe(4);
      expect(count('schedule')).toBe(2);
      for (let i = 0; i < set.sheets.length; i++) for (let j = i + 1; j < set.sheets.length; j++) expect(overlapArea(set.sheets[i].box, set.sheets[j].box), `${set.sheets[i].key} × ${set.sheets[j].key}`).toBe(0);
      const texts = set.entities.filter((e) => e.geometry.type === 'TEXT').map((e) => (e.geometry as { content: string }).content);
      for (const re of [/^KESİT A-A \(ENKESİT\)   1:(100|200)$/, /^KESİT B-B \(BOYKESİT\)   1:(100|200)$/, /^GÜNEY GÖRÜNÜŞ.*   1:(100|200)$/, /^KUZEY GÖRÜNÜŞ.*   1:(100|200)$/, /^ÇATI PLANI   1:(100|200)$/]) expect(texts.some((t) => re.test(t)), String(re)).toBe(true);
      for (const t of ['MAHAL LİSTESİ (net alanlar, m²)', 'KAPI / PENCERE LİSTESİ']) expect(texts).toContain(t);
      // one frame per sheet, carrying CadEntity.sheet = { key, name, kind, scale, paper, paperMm }, sized paper × scale
      const frames = set.entities.filter((e) => e.sheet);
      expect(frames.length).toBe(set.sheets.length + 1); // + the sheet-list (title) sheet
      for (const s of set.sheets) {
        const fr = frames.find((e) => e.sheet!.key === s.key)!;
        expect(fr, s.key).toBeTruthy();
        expect(fr.geometry.type).toBe('POLYLINE');
        expect([100, 200]).toContain(fr.sheet!.scale);
        expect(fr.sheet!.scale).toBe(s.scale);
        const v = (fr.geometry as { vertices: Array<{ x: number; y: number }> }).vertices;
        const w = Math.max(...v.map((p) => p.x)) - Math.min(...v.map((p) => p.x));
        expect(Math.round(w)).toBe(fr.sheet!.paperMm.w * fr.sheet!.scale);
        // the drawn content stays inside the frame
        expect(s.content.x0).toBeGreaterThanOrEqual(s.box.x0);
        expect(s.content.x1).toBeLessThanOrEqual(s.box.x1);
        expect(s.content.y0).toBeGreaterThanOrEqual(s.box.y0);
        expect(s.content.y1).toBeLessThanOrEqual(s.box.y1);
      }
      // every opening type appears in the door / window schedule
      for (const ot of bm.openingTypes) expect(texts).toContain(ot.code);
      // section marks on the plans, level marks in the sections
      expect(texts.filter((t) => t === 'A').length).toBeGreaterThanOrEqual(2 * bm.levels.length);
      expect(texts).toContain('±0.00');
      expect(set.entities.length).toBeLessThan(7000);
      expect(new Set(set.entities.map((e) => e.id)).size).toBe(set.entities.length);
    });
  }

  it('the drafter engine returns the whole set with sheet list and checks', () => {
    const d = generateDrawingFromBrief(parseBriefFromText('4 katlı hastane, 12 poliklinik, 4 ameliyathane, 2 yatak asansörü'), { idPrefix: 'h' });
    expect(d.sheets!.length).toBeGreaterThanOrEqual(3 + 1 + 2 + 4 + 2);
    expect(d.layers!.map((l) => l.name)).toEqual(expect.arrayContaining(['A-WALL-EXT', 'A-WALL-INT', 'S-WALL', 'S-COLS', 'S-GRID', 'A-SHFT', 'A-FURN', 'A-SAN', 'A-SECT-MCUT', 'A-ELEV-OTLN']));
    expect(Array.isArray(d.checks)).toBe(true);
    expect(d.explanation.tr).toContain('hastane');
  });
});

describe('pre-drawing checks', () => {
  const ids = ['wall-overlap', 'opening-overlap', 'column-door', 'corridor-width', 'reachability', 'travel-distance', 'fire-lobby', 'stair-geometry', 'stair-count', 'door-width'];
  const gen = (t: string, patch: Record<string, unknown> = {}) => generateBuilding({ ...parseBriefFromText(t).building!, ...patch });
  const failed = (bm: BuildingModel) => bm.checks.filter((c) => c.status === 'fail').map((c) => c.id);

  it('every check reports with its tier and source; generated layouts pass the geometric / fire checks', () => {
    for (const t of [
      '6 katlı apartman, bodrum, her katta 4 daire, 110 m2, asansör, 2 yangın merdiveni',
      '6 katlı apartman, bodrum, her katta 4 daire, 110 m2, 2 banyo, 2 balkon, asansör, 2 yangın merdiveni',
      '3 katlı okul, 24 derslik, 4 laboratuvar',
      '4 katlı hastane, 12 poliklinik, 4 ameliyathane, 2 yatak asansörü',
      '2 katlı AVM, 24 mağaza, atrium, 2 yürüyen merdiven',
      '5 katlı karma kullanım, zeminde dükkan, her katta 4 daire 100 m2, asansör, 2 yangın merdiveni',
    ]) {
      const bm = gen(t);
      for (const id of ids) expect(bm.checks.some((c) => c.id === id), `${t}: ${id}`).toBe(true);
      for (const c of bm.checks) { expect(['normative', 'scientific', 'heuristic']).toContain(c.tier); expect(c.source.length).toBeGreaterThan(5); }
      expect(failed(bm), t).toEqual([]);
    }
  });

  it('hospitals and malls default to sprinklers (BYKHY Md. 96); without them the mall fails travel distance', () => {
    expect(parseBriefFromText('2 katlı AVM, 24 mağaza').building!.sprinklers).toBe(true);
    expect(parseBriefFromText('3 katlı okul, 12 derslik').building!.sprinklers).toBe(false);
    const bm = gen('2 katlı AVM, 24 mağaza, atrium, 2 yürüyen merdiven', { sprinklers: false });
    const f = bm.checks.find((c) => c.id === 'travel-distance' && c.status === 'fail')!;
    expect(f.detail.tr).toMatch(/> 45 m/);
    expect(f.at).toBeDefined();
  });

  it('detects a narrow corridor, a missing second stair and corrupted geometry', () => {
    // the layout never goes below the MEB corridor even when asked to …
    expect(failed(gen('3 katlı okul, 24 derslik', { school: { classrooms: 24, labs: 2, corridorWidthM: 2.5 } }))).not.toContain('corridor-width');
    // … and the check catches a 2.4 m hospital corridor judged by the school rule (3.00 m)
    const h = gen('4 katlı hastane, 12 poliklinik, 4 ameliyathane');
    h.program = { ...h.program, typology: 'school' };
    expect(runChecks(h).filter((c) => c.status === 'fail').map((c) => c.id)).toContain('corridor-width');
    expect(failed(gen('10 katlı apartman, her katta 4 daire 100 m2', { fireStairs: 1 }))).toContain('stair-count');
    const bm = gen('4 katlı hastane, 12 poliklinik, 4 ameliyathane');
    const m = bm.levels[0].model;
    m.walls.push({ ...m.walls[0], rect: { ...m.walls[0].rect } });
    const door = m.openings.find((o) => o.kind === 'door')!;
    m.columns.push(door.axis === 'h' ? { x0: door.from + 100, y0: door.at - 150, x1: door.from + 400, y1: door.at + 150 } : { x0: door.at - 150, y0: door.from + 100, x1: door.at + 150, y1: door.from + 400 });
    const corrupted = runChecks(bm).filter((c) => c.status === 'fail').map((c) => c.id);
    expect(corrupted).toContain('wall-overlap');
    expect(corrupted).toContain('column-door');
  });
});

describe('check markers', () => {
  it('failed checks are marked on the plan of their level', () => {
    const bm = generateBuilding({ ...parseBriefFromText('2 katlı AVM, 24 mağaza, atrium, 2 yürüyen merdiven').building!, sprinklers: false });
    const fails = bm.checks.filter((c) => c.status === 'fail' && c.at);
    expect(fails.length).toBeGreaterThan(0);
    const set = drawBuildingSet(bm, { idPrefix: 'm' });
    expect(set.entities.filter((e) => e.layerId === 'layer-arch-chk' && e.geometry.type === 'CIRCLE')).toHaveLength(fails.length);
  });
});
