/**
 * Multi-wing layouts (layoutWings.ts): the plan shape, courtyard, extra halls and room areas
 * asked for in the prompt are honoured, floors / wings are fitted to the programme and every
 * level passes the escape checks (BYKHY Ek-5/B travel, corridor width, reachability).
 */
import { describe, expect, it } from 'vitest';
import { drawBuildingSet, generateBuilding, parseBriefFromText, overlapArea } from '@/engines/cad/archPlan';
import { planWings, segmentRuns } from '@/engines/cad/archPlan/layoutWings';
import { barDims } from '@/engines/cad/archPlan/layoutBar';

const U_SCHOOL = 'u şeklinde bir okul olsun onun ortası da bahçe olsun onun arkası ise spor salonu olsun. onun üstü de boş bahçe olsun sınıf sayısı 80 ve sınıflar 100 m2 olsun';

describe('wing composer — the user’s U-shaped school', () => {
  const brief = parseBriefFromText(U_SCHOOL);
  const p = brief.building!;
  const bm = generateBuilding(p);

  it('reads shape, courtyard, gym, 80 classrooms of 100 m²', () => {
    expect(p.typology).toBe('school');
    expect(p.massing).toMatchObject({ shape: 'U', courtyard: true, annexes: ['gym'], floorsFixed: false });
    expect(p.school.classrooms).toBe(80);
    expect(p.school.classroomAreaM2).toBe(100);
  });

  it('builds three wings around a courtyard, no wing run beyond the travel limit', () => {
    const lay = planWings(p, 'school');
    expect(lay.shape).toBe('U');
    expect(lay.wings.map((w) => w.id)).toEqual(['A', 'B', 'C']);
    expect(lay.courtyard).toBeDefined();
    const { Dy } = barDims({ ...p, floors: lay.floors }, 'school');
    for (const w of lay.wings) for (const r of segmentRuns(w.segments, w.ends, Dy)) expect(r).toBeLessThanOrEqual(lay.maxWingMm);
    // the courtyard is open: no room inside it
    const ground = bm.levels[0].model;
    for (const r of ground.rooms) expect(overlapArea(r.rect, lay.courtyard!), r.id).toBe(0);
  });

  it('sheets: cross section through a stair of the main wing, long section with break lines, framed sheets at 1:100 / 1:200', () => {
    const set = drawBuildingSet(bm, { idPrefix: 'u5' });
    const [a, b] = set.cuts;
    // main wing (base of the U) is long in x: A-A cuts across it (x = const), B-B along it
    expect(a.axis).toBe('v');
    expect(b.axis).toBe('h');
    const top = bm.levels[bm.levels.length - 1].model;
    expect(top.stairs.some((s) => a.at > s.clear.x0 && a.at < s.clear.x1)).toBe(true);
    // the long section and the long south elevation are broken (A-A may only break across the open yard)
    const brk = (key: string) => set.entities.filter((e) => e.id.startsWith(`u5-${key}-`) && e.layerId === 'layer-arch-sect-break').length;
    expect(brk('sec-b')).toBe(2);
    expect(brk('elev-y0')).toBe(2);
    // every sheet framed, scale written in its caption
    for (const sh of set.sheets) {
      const fr = set.entities.find((e) => e.id === `u5-${sh.key}-frame`)!;
      expect(fr.sheet).toMatchObject({ key: sh.key, scale: sh.scale, paper: sh.paper });
      expect([100, 200]).toContain(sh.scale);
    }
    expect(set.entities.length).toBeLessThan(9000);
  });

  it('chooses the floors itself and says so', () => {
    expect(bm.program.floors).toBeGreaterThan(1);
    expect(bm.assumptions.some((a) => /U planlı/.test(a.tr) && /kat/.test(a.tr))).toBe(true);
  });

  it('places ≥ 80 classrooms of ≥ 100 m² net and a sports hall on the ground floor', () => {
    let n = 0;
    for (const l of bm.levels) {
      const cls = l.model.rooms.filter((r) => r.kind === 'classroom');
      for (const c of cls) expect(c.netAreaM2).toBeGreaterThanOrEqual(99.5);
      n += cls.length * (l.floors.length || 1);
    }
    expect(n).toBeGreaterThanOrEqual(80);
    const hall = bm.levels[0].model.rooms.find((r) => r.kind === 'hall' && r.label?.tr === 'SPOR SALONU');
    expect(hall).toBeDefined();
    // long-span hall: no column inside
    for (const c of bm.levels[0].model.columns) expect(c.x0 > hall!.rect.x0 && c.x1 < hall!.rect.x1 && c.y0 > hall!.rect.y0 && c.y1 < hall!.rect.y1).toBe(false);
  });

  it('passes every escape / corridor / reachability check', () => {
    const fails = bm.checks.filter((c) => c.status === 'fail');
    expect(fails.map((f) => `${f.id}: ${f.detail.en}`)).toEqual([]);
  });

  it('draws the sheet set', () => {
    const set = drawBuildingSet(bm, { idPrefix: 'u' });
    expect(set.sheets.filter((s) => s.kind === 'plan').length).toBe(bm.levels.length);
    // ≈ 15 000 m² over 4 storeys: the light drawing mode keeps it near the editor's comfortable range
    expect(set.entities.length).toBeLessThan(9000);
  });
});

describe('wing composer — other shapes', () => {
  for (const [shape, text] of [
    ['L', 'L şeklinde okul, 30 derslik'],
    ['T', 'T planlı okul, 30 derslik'],
    ['O', 'avlulu kapalı O şeklinde okul, 60 derslik'],
    ['bar', '3 katlı okul, 24 derslik, 4 laboratuvar'],
  ] as const) {
    it(`${shape}: fits and passes the escape checks`, () => {
      const p = parseBriefFromText(text).building!;
      const lay = planWings(p, 'school');
      expect(lay.shape).toBe(shape);
      const bm = generateBuilding(p);
      expect(bm.checks.filter((c) => c.status === 'fail').map((f) => `${f.id}: ${f.detail.en}`)).toEqual([]);
    });
  }

  it('typed floors are kept (no extra storeys)', () => {
    const p = parseBriefFromText('2 katlı U şeklinde okul, 40 derslik').building!;
    expect(p.massing?.floorsFixed).toBe(true);
    expect(generateBuilding(p).program.floors).toBe(2);
  });
});
