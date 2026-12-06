/**
 * Estate planning (estate.ts): several blocks on one parcel, placed only inside the building /
 * balcony limits, off roads / sidewalks / gardens, at the PAİY Md. 23 block spacing and within
 * TAKS / KAKS; zone area totals; 1000 zones stay fast.
 */
import { describe, expect, it } from 'vitest';
import {
  drawEstateSet, estateBlockType, estateChecks, parseBriefFromText, planEstate, polygonArea, rectInPolygon,
  rectHitsPolygon, sideYardMm, zoneLayerId, zoneLayers, zonesFromEntities, zoneTotals, ZONE_KINDS, type Zone, type ZoneKind,
} from '@/engines/cad/archPlan';
import { generateDrawingFromBrief } from '@/engines/cad/Aegis2DCadEngine';

const box = (x0: number, y0: number, x1: number, y1: number) => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];
const M = 1000;
let n = 0;
const zone = (kind: ZoneKind, x0: number, y0: number, x1: number, y1: number): Zone => ({ id: `z${++n}`, kind, pts: box(x0 * M, y0 * M, x1 * M, y1 * M) });

/** 200 × 150 m parcel: road + sidewalk along the front, a garden strip in the middle. */
function estateZones(): Zone[] {
  return [
    zone('parcel', 0, 0, 200, 150),
    zone('road', 0, 0, 200, 10),
    zone('sidewalk', 0, 10, 200, 13),
    zone('buildLimit', 5, 18, 195, 145),
    zone('balconyLimit', 3.5, 16.5, 196.5, 146.5),
    zone('garden', 90, 18, 110, 145),
    zone('playground', 150, 120, 170, 140),
  ];
}

const PROMPT = '6 katlı 5 bloklu konut sitesi, her katta 4 daire 100 m2, asansör, TAKS 0.25 KAKS 1.6';

describe('estate — parsing', () => {
  it('reads blocks, TAKS and KAKS from the prompt', () => {
    const p = parseBriefFromText(PROMPT).building!;
    expect(p.estate).toMatchObject({ blocks: 5, taksMax: 0.25, kaksMax: 1.6 });
    expect(p.floors).toBe(6);
  });
  it('a single building prompt has no estate', () => {
    expect(parseBriefFromText('3 katlı apartman, her katta 2 daire').building!.estate).toBeUndefined();
  });
});

describe('estate — placement', () => {
  const p = parseBriefFromText(PROMPT).building!;
  const zones = estateZones();
  const type = estateBlockType(p);
  const est = planEstate(p, { ...p.estate!, zones }, type);
  const lim = zones.find((z) => z.kind === 'buildLimit')!.pts;
  const blim = zones.find((z) => z.kind === 'balconyLimit')!.pts;
  const free = zones.filter((z) => ['road', 'sidewalk', 'garden', 'playground'].includes(z.kind));

  it('places the blocks asked for (or as many as TAKS / KAKS allow)', () => {
    expect(est.defined).toBe(true);
    expect(est.blocks.length).toBe(Math.min(5, est.maxByTaks, est.maxByKaks));
    expect(est.blocks.length).toBeGreaterThan(1);
    expect(est.blocks.map((b) => b.label).slice(0, 3)).toEqual(['A', 'B', 'C']);
  });
  it('walls inside the building limit, balconies inside the balcony limit, free zones untouched', () => {
    for (const b of est.blocks) {
      for (const r of b.footprint) expect(rectInPolygon(r, lim), b.label).toBe(true);
      for (const r of b.balconies) expect(rectInPolygon(r, blim), b.label).toBe(true);
      for (const r of [...b.footprint, ...b.balconies]) for (const z of free) expect(rectHitsPolygon(r, z.pts), `${b.label} × ${z.kind}`).toBe(false);
    }
  });
  it('keeps the PAİY Md. 23 distance between blocks (2 × side yard, from the balcony ends)', () => {
    expect(est.spacingMm).toBe(2 * sideYardMm(6));
    expect(est.spacingMm).toBe(2 * (3000 + 2 * 500));
    for (let i = 0; i < est.blocks.length; i++) {
      for (let j = i + 1; j < est.blocks.length; j++) {
        const a = est.blocks[i].box, c = est.blocks[j].box;
        const gap = Math.max(c.x0 - a.x1, a.x0 - c.x1, c.y0 - a.y1, a.y0 - c.y1);
        expect(gap).toBeGreaterThanOrEqual(est.spacingMm);
      }
    }
  });
  it('TAKS / KAKS within the limits, checks pass', () => {
    expect(est.taks).toBeLessThanOrEqual(0.25 + 1e-9);
    expect(est.kaks).toBeLessThanOrEqual(1.6 + 1e-9);
    expect(est.taks).toBeCloseTo((est.blocks.length * est.blockFootprintM2) / 30000, 6);
    expect(estateChecks(est).filter((c) => c.status === 'fail')).toEqual([]);
  });
  it('a tight TAKS limits the block count', () => {
    const e2 = planEstate(p, { zones, blocks: 20, taksMax: 0.05 }, type);
    expect(e2.blocks.length).toBe(e2.maxByTaks);
    expect(e2.taks).toBeLessThanOrEqual(0.05 + 1e-9);
  });
  it('zone totals: count and area per kind', () => {
    const t = zoneTotals(zones);
    expect(t.parcel).toEqual({ count: 1, areaM2: 30000 });
    expect(t.road.areaM2).toBeCloseTo(2000, 6);
    expect(t.sidewalk.areaM2).toBeCloseTo(600, 6);
    expect(t.garden.areaM2).toBeCloseTo(20 * 127, 6);
    expect(t.playground.areaM2).toBeCloseTo(400, 6);
    expect(est.totals).toEqual(t);
  });
  it('site sheet + type-block sheets, every sheet framed with CadEntity.sheet', () => {
    const set = drawEstateSet(type, est, zones, { idPrefix: 'e' });
    expect(set.sheets[0].key).toBe('estate-site');
    expect(set.sheets.some((s) => s.key === 'site')).toBe(false);
    expect(set.sheets.filter((s) => s.kind === 'plan').every((s) => s.title.startsWith('TİP BLOK — '))).toBe(true);
    const frames = set.entities.filter((e) => e.sheet);
    for (const s of set.sheets) expect(frames.some((f) => f.sheet!.key === s.key), s.key).toBe(true);
    // zone fills sit on the zone layers (their colour comes from the layer definition)
    const fills = set.entities.filter((e) => e.id.startsWith('e-estate-') && e.geometry.type === 'HATCH' && e.layerId.startsWith('layer-zone-'));
    expect(fills.length).toBeGreaterThanOrEqual(free.length);
    const layer = Object.fromEntries(zoneLayers().map((l) => [l.id, l.color]));
    for (const f of fills) expect(f.color).toBe(layer[f.layerId]);
    const texts = set.entities.filter((e) => e.geometry.type === 'TEXT').map((e) => (e.geometry as { content: string }).content);
    expect(texts).toContain('A BLOK');
    expect(texts.some((t) => /^TAKS 0\.\d\d \/ 0\.25/.test(t))).toBe(true);
  });
  it('a second run counts only the user zones, not the site sheet fills and legend swatches', () => {
    const set = drawEstateSet(type, est, zones, { idPrefix: 'e' });
    const user = zones.map((z) => ({ id: z.id, layerId: zoneLayerId(z.kind), geometry: { type: 'POLYLINE', vertices: z.pts, closed: true } }));
    const again = zonesFromEntities([...user, ...set.entities]);
    expect(again.length).toBe(zones.length);
    expect(zoneTotals(again)).toEqual(zoneTotals(zones));
  });
  it('estate drawing drops the type block "no site defined" note', () => {
    const d = generateDrawingFromBrief({ ...parseBriefFromText(PROMPT), building: { ...p, estate: { ...p.estate!, zones } } }, { idPrefix: 'g' });
    expect(d.checks?.some((c) => c.id === 'site')).toBe(false);
  });
  it('no parcel zone: not defined, a failing check says how to fix it', () => {
    const e = planEstate(p, { zones: zones.filter((z) => z.kind !== 'parcel') }, type);
    expect(e.defined).toBe(false);
    expect(estateChecks(e)[0].status).toBe('fail');
  });
});

describe('estate — 1000 zones', () => {
  it('collects zones from 1000+ entities and places blocks quickly', () => {
    const p = parseBriefFromText(PROMPT).building!;
    const type = estateBlockType(p);
    // 500 × 400 m parcel, a road grid and 1000 small garden / parking / playground zones in a band
    const ents: Array<{ id: string; layerId: string; geometry: unknown }> = [];
    const poly = (kind: ZoneKind, x0: number, y0: number, x1: number, y1: number) =>
      ents.push({ id: `p${ents.length}`, layerId: zoneLayerId(kind), geometry: { type: 'POLYLINE', vertices: box(x0 * M, y0 * M, x1 * M, y1 * M), closed: true } });
    poly('parcel', 0, 0, 500, 400);
    poly('buildLimit', 5, 5, 495, 395);
    poly('balconyLimit', 3.5, 3.5, 496.5, 396.5);
    poly('road', 0, 195, 500, 205);
    const kinds: ZoneKind[] = ['garden', 'parking', 'playground', 'sidewalk', 'social'];
    for (let i = 0; i < 996; i++) {
      const x = 5 + (i % 83) * 6, y = 210 + Math.floor(i / 83) * 6;
      poly(kinds[i % kinds.length], x, y, x + 4, y + 4);
    }
    // plus unrelated drawing entities on other layers
    for (let i = 0; i < 5000; i++) ents.push({ id: `l${i}`, layerId: 'layer-0', geometry: { type: 'LINE', start: { x: i, y: 0 }, end: { x: i, y: 10 } } });
    const t0 = performance.now();
    const zones = zonesFromEntities(ents);
    const t1 = performance.now();
    const est = planEstate(p, { zones, blocks: 12 }, type);
    const t2 = performance.now();
    const set = drawEstateSet(type, est, zones, { idPrefix: 'k' });
    const t3 = performance.now();
    expect(zones.length).toBe(1000);
    const tot = zoneTotals(zones);
    expect(ZONE_KINDS.reduce((s, k) => s + tot[k].count, 0)).toBe(1000);
    expect(tot.garden.areaM2 + tot.parking.areaM2 + tot.playground.areaM2 + tot.sidewalk.areaM2 + tot.social.areaM2).toBeCloseTo(996 * 16, 6);
    expect(polygonArea(zones[0].pts) / 1e6).toBeCloseTo(200000, 6);
    expect(est.blocks.length).toBeGreaterThan(0);
    // the band of small zones is kept free
    for (const b of est.blocks) for (const r of b.footprint) expect(r.y1 <= 195000 || r.y0 >= 205000).toBe(true);
    expect(t1 - t0).toBeLessThan(200);
    expect(t2 - t1).toBeLessThan(5000);
    expect(t3 - t2).toBeLessThan(3000);
    expect(set.entities.length).toBeLessThan(15000);
  });
});
