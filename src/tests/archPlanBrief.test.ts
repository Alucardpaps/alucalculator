import { describe, it, expect } from 'vitest';
import {
  parseBriefFromText, classifyIntent, parseBuildingFields, briefFromAi, validateAiBrief, summarizeBrief, normalizeText,
} from '@/engines/cad/archPlan';

const USER_PROMPT =
  '3 katlı bir daire tasarla. her katta 4 daire olsun: ve her daire 120m2 olsun ve her dairede 2 balkon 2 banyo ve 2 tuvalet olsun. apartmanda 1 asansör ve merdivenler olsun. 2 yangın merdiveni olsun.';

describe('drawing brief parser — Turkish', () => {
  it("reads the user's request exactly", () => {
    const b = parseBriefFromText(USER_PROMPT);
    expect(b.kind).toBe('building');
    const p = b.building!;
    expect(p).toMatchObject({ floors: 3, unitsPerFloor: 4, unitAreaM2: 120, balconies: 2, bathrooms: 2, wcs: 2, lifts: 1, mainStairs: 1, fireStairs: 2 });
    expect(b.sources).toMatchObject({ floors: 'text', unitsPerFloor: 'text', unitAreaM2: 'text', fireStairs: 'text', lifts: 'text' });
    // not stated → derived / assumed, and marked so
    expect(p.bedrooms).toBe(3);
    expect(b.sources.bedrooms).toBe('default');
    expect(b.sources.storeyHeightM).toBe('default');
    expect(summarizeBrief(b, 'tr')).toContain('3 kat × 4 daire × 120 m²');
  });

  it('understands number words, "zemin + N", 3+1 and m² variants', () => {
    expect(parseBuildingFields('üç katlı bina, kat başına iki daire').floors).toBe(3);
    expect(parseBuildingFields('üç katlı bina, kat başına iki daire').unitsPerFloor).toBe(2);
    expect(parseBuildingFields('zemin + 4 apartman').floors).toBe(5);
    expect(parseBuildingFields('2+1 daireler, 85 metrekare').bedrooms).toBe(2);
    expect(parseBuildingFields('2+1 daireler, 85 metrekare').unitAreaM2).toBe(85);
    expect(parseBuildingFields('asansör olmasın').lifts).toBe(0);
    expect(parseBuildingFields('açık mutfak olsun').kitchen).toBe('open');
    expect(parseBuildingFields('kat yüksekliği 3,2 m').storeyHeightM).toBeCloseTo(3.2);
  });

  it('normalises Turkish text', () => {
    expect(normalizeText('İKİ katlı')).toBe('2 katlı');
    // all-caps codes keep a dotted i (IPE, ISO), all-caps Turkish words still parse
    expect(normalizeText('IPE 200 ISO')).toBe('ipe 200 iso');
    expect(parseBuildingFields('ÜÇ KATLI BİNA').floors).toBe(3);
  });
});

describe('drawing brief parser — English', () => {
  it('reads an English building request', () => {
    const b = parseBriefFromText('Design a 5-storey apartment building with 2 flats per floor, 90 sqm each, 2 bedrooms, 1 bathroom, 1 WC, a lift and one fire escape stair.');
    expect(b.kind).toBe('building');
    expect(b.building).toMatchObject({ floors: 5, unitsPerFloor: 2, unitAreaM2: 90, bedrooms: 2, bathrooms: 1, wcs: 1, lifts: 1, fireStairs: 1 });
  });

  it('routes mechanical parts to the part generators', () => {
    expect(classifyIntent('DN50 PN16 boru flanşı, 4 adet Ø18 delik PCD 125')).toBe('part');
    const f = parseBriefFromText('DN50 PN16 boru flanşı: dış çap 165mm, iç çap 60.3mm, 4 adet Ø18 cıvata deliği PCD 125mm');
    expect(f.part).toMatchObject({ type: 'flange', designation: 'DN50 PN16', dims: { od: 165, bore: 60.3, pcd: 125, holes: 4, holeD: 18 } });
    expect(parseBriefFromText('NEMA 23 step motor plate 60x60mm').part).toMatchObject({ type: 'nema', dims: { size: 23, width: 60, height: 60 } });
    expect(parseBriefFromText('IPE 200 çelik profil kesiti').part).toMatchObject({ type: 'ibeam', designation: 'IPE 200' });
    expect(parseBriefFromText('DIN 6885 kamalı mil: mil çapı Ø40mm, kama kanalı genişliği 12mm, derinliği 5mm').part).toMatchObject({ type: 'keyed_shaft', dims: { d: 40, b: 12, t1: 5 } });
    expect(parseBriefFromText('L-braket 80x80mm, 10mm et kalınlığı').part).toMatchObject({ type: 'bracket', dims: { legA: 80, legB: 80, t: 10 } });
    // "daire" alone means circle in a part context
    expect(classifyIntent('Ø50 daire ve 4 delik, 100x100 plaka')).toBe('part');
  });
});

describe('AI brief contract', () => {
  it('accepts a small valid AI brief and lets explicit text numbers win', () => {
    const ai = { kind: 'building', title: '3 katlı konut', building: { floors: 4, unitsPerFloor: 4, unitAreaM2: 110, bedrooms: 3, bathrooms: 2, wcs: 2, balconies: 2, lifts: 1, mainStairs: 1, fireStairs: 2, storeyHeightM: 3.1, kitchen: null } };
    expect(validateAiBrief(ai)).toEqual([]);
    const b = briefFromAi(USER_PROMPT, ai);
    expect(b.building!.floors).toBe(3); // text says 3, AI said 4
    expect(b.building!.unitAreaM2).toBe(120);
    expect(b.building!.storeyHeightM).toBe(3.1); // only the AI said it
    expect(b.sources.storeyHeightM).toBe('ai');
    expect(b.sources.bedrooms).toBe('ai');
  });

  it('reports unusable AI answers for the repair round', () => {
    expect(validateAiBrief(null)).toHaveLength(1);
    expect(validateAiBrief({ kind: 'house' })[0]).toMatch(/kind/);
    expect(validateAiBrief({ kind: 'building', building: { floors: 'three' } })[0]).toMatch(/floors/);
  });
});
