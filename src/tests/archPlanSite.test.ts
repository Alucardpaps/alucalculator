/**
 * Site contours a / b / c (site.ts): placement inside c, balconies inside b, TAKS / KAKS,
 * the "no site" note, picking contours from closed polylines, and the wing fit within a site.
 */
import { describe, expect, it } from 'vitest';
import {
  closedOutlines, drawBuildingSet, generateBuilding, guessContours, parseBriefFromText, pointInPolygon, rectInPolygon,
  siteFromDims, SITE_TYPED_DEFAULT, type SiteInput,
} from '@/engines/cad/archPlan';

const RESI = '4 katlı apartman, her katta 2 daire, 100 m2, 3+1, balkon';
const U_SCHOOL = 'u şeklinde bir okul olsun onun ortası da bahçe olsun onun arkası ise spor salonu olsun. onun üstü de boş bahçe olsun sınıf sayısı 80 ve sınıflar 100 m2 olsun';

describe('site contours', () => {
  it('without a site: "arsa tanımlanmadı", no placement', () => {
    const bm = generateBuilding(parseBriefFromText(RESI).building!);
    expect(bm.site.defined).toBe(false);
    const c = bm.checks.find((x) => x.id === 'site');
    expect(c?.detail.tr).toMatch(/arsa tanımlanmadı/);
    const set = drawBuildingSet(bm, { idPrefix: 'n' });
    const texts = set.entities.filter((e) => e.geometry.type === 'TEXT').map((e) => (e.geometry as { content: string }).content);
    expect(texts).toContain('ARSA TANIMLANMADI');
  });

  it('typed parcel: building inside c, balconies inside b, TAKS / KAKS', () => {
    const p = parseBriefFromText(RESI).building!;
    p.site = siteFromDims({ ...SITE_TYPED_DEFAULT, widthM: 30, depthM: 30, frontM: 5, sideM: 3, rearM: 3 });
    const bm = generateBuilding(p);
    expect(bm.site.defined).toBe(true);
    expect(bm.site.fits).toBe(true);
    expect(bm.site.balconiesFit).toBe(true);
    for (const r of bm.site.footprint) expect(rectInPolygon(r, p.site.noBalconies!)).toBe(true);
    expect(bm.site.parcelM2).toBeCloseTo(900, 1);
    expect(bm.site.taks).toBeCloseTo(bm.site.footprintM2 / 900, 6);
    expect(bm.site.kaks).toBeGreaterThan(bm.site.taks * 3.5);
    expect(bm.checks.find((c) => c.id === 'site-fit')?.status).toBe('pass');
    expect(bm.checks.find((c) => c.id === 'site-taks')?.detail.tr).toMatch(/TAKS/);
    // nearest the front: the footprint starts on the front setback line
    expect(Math.min(...bm.site.footprint.map((r) => r.y0))).toBeCloseTo(5000, -2);
  });

  it('a site too small fails the check instead of drawing outside it', () => {
    const p = parseBriefFromText(RESI).building!;
    p.site = siteFromDims({ ...SITE_TYPED_DEFAULT, widthM: 12, depthM: 12, frontM: 3, sideM: 3, rearM: 3 });
    const bm = generateBuilding(p);
    expect(bm.site.fits).toBe(false);
    expect(bm.checks.find((c) => c.id === 'site-fit')?.status).toBe('fail');
  });

  it('drawn contours: closed polylines are found and nested a ⊃ b ⊃ c guessed', () => {
    const poly = (id: string, x0: number, y0: number, x1: number, y1: number) => ({ id, geometry: { type: 'POLYLINE', closed: true, vertices: [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }] } });
    const ents = [poly('c', 1003000, 505000, 1027000, 525000), poly('a', 1000000, 500000, 1030000, 530000), poly('b', 1001500, 503500, 1028500, 526500), { id: 'l', geometry: { type: 'LINE', start: { x: 0, y: 0 }, end: { x: 1, y: 1 } } }];
    const outl = closedOutlines(ents);
    expect(outl.map((o) => o.id)).toEqual(['a', 'b', 'c']);
    expect(guessContours(outl)).toEqual({ a: 'a', b: 'b', c: 'c' });
    const byId = new Map(outl.map((o) => [o.id, o.pts]));
    const site: SiteInput = { source: 'drawn', parcel: byId.get('a')!, withBalconies: byId.get('b')!, noBalconies: byId.get('c')! };
    const p = parseBriefFromText(RESI).building!;
    p.site = site;
    const bm = generateBuilding(p);
    expect(bm.site.fits).toBe(true);
    // placed in the drawing's coordinates
    for (const r of bm.site.footprint) expect(pointInPolygon({ x: r.x0, y: r.y0 }, site.noBalconies!)).toBe(true);
  });

  it('L-shaped (non-convex) contour: the building avoids the notch', () => {
    const L = [{ x: 0, y: 0 }, { x: 40000, y: 0 }, { x: 40000, y: 15000 }, { x: 20000, y: 15000 }, { x: 20000, y: 40000 }, { x: 0, y: 40000 }];
    const p = parseBriefFromText('3 katlı apartman, her katta 1 daire, 90 m2').building!;
    p.site = { source: 'drawn', parcel: L, noBalconies: L };
    const bm = generateBuilding(p);
    expect(bm.site.fits).toBe(true);
    for (const r of bm.site.footprint) expect(rectInPolygon(r, L)).toBe(true);
  });

  it('the U school fits a large parcel by fitting floors / wings to it', () => {
    const p = parseBriefFromText(U_SCHOOL).building!;
    p.site = siteFromDims({ ...SITE_TYPED_DEFAULT, widthM: 140, depthM: 150, frontM: 10, sideM: 10, rearM: 10 });
    const bm = generateBuilding(p);
    expect(bm.site.fits).toBe(true);
    expect(bm.checks.filter((c) => c.status === 'fail').map((c) => c.id)).toEqual([]);
    const set = drawBuildingSet(bm, { idPrefix: 'us' });
    expect(set.sheets.some((s) => s.kind === 'site')).toBe(true);
  });
});
