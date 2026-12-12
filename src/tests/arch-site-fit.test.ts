import { describe, expect, it } from 'vitest';
import { defaultBuilding } from '@/engines/cad/archPlan/brief';
import { generateBuilding } from '@/engines/cad/archPlan/building';
import { siteFromDims, SITE_TYPED_DEFAULT } from '@/engines/cad/archPlan/site';

describe('residential programme follows the parcel', () => {
  it('12 × 12 m parcel: no default 4 × 100 m² block; the misfit is stated, not hidden', () => {
    const bm = generateBuilding({ ...defaultBuilding(), floors: 3, site: siteFromDims({ ...SITE_TYPED_DEFAULT, widthM: 12, depthM: 12 }) });
    expect(bm.program.unitsPerFloor).toBe(1);
    expect(bm.site.footprintM2).toBeLessThan(200);
    expect(bm.assumptions.some((a) => /Arsa çok küçük|uyarlandı/.test(a.tr))).toBe(true);
  });
  it('20 × 22 m parcel: the programme shrinks until it fits contour c', () => {
    const bm = generateBuilding({ ...defaultBuilding(), floors: 3, site: siteFromDims({ ...SITE_TYPED_DEFAULT, widthM: 20, depthM: 22 }) });
    expect(bm.site.fits).toBe(true);
    expect(bm.program.unitsPerFloor * bm.program.unitAreaM2).toBeLessThan(400);
    expect(bm.site.taks).toBeLessThan(1);
  });
  it('a large parcel leaves the programme unchanged', () => {
    const bm = generateBuilding({ ...defaultBuilding(), site: siteFromDims({ ...SITE_TYPED_DEFAULT, widthM: 60, depthM: 50 }) });
    expect(bm.program.unitsPerFloor).toBe(4);
    expect(bm.site.fits).toBe(true);
  });
});

import { shiftEntity } from '@/engines/cad/designProject';
describe('a new drawing is placed beside existing content', () => {
  it('moves points, keeps sizes', () => {
    const e = { id: 'a', geometry: { type: 'CIRCLE', center: { x: 1, y: 2 }, radius: 5 } };
    const p = { id: 'b', geometry: { type: 'POLYLINE', vertices: [{ x: 0, y: 0 }, { x: 3, y: 4 }], closed: true } };
    expect(shiftEntity(e, 10, 0).geometry).toEqual({ type: 'CIRCLE', center: { x: 11, y: 2 }, radius: 5 });
    expect((shiftEntity(p, 10, 1).geometry as { vertices: unknown }).vertices).toEqual([{ x: 10, y: 1 }, { x: 13, y: 5 }]);
  });
});

import { parseTypedSite } from '@/engines/cad/archPlan/brief';
describe('parcel typed in the brief', () => {
  it('reads "arsa 12x12" and setbacks', () => {
    expect(parseTypedSite('arsa 12x12, 3 katlı')).toMatchObject({ widthM: 12, depthM: 12, frontM: 5, sideM: 3, rearM: 3 });
    expect(parseTypedSite('parsel 20 × 30 m, çekme 4/2/3')).toMatchObject({ widthM: 20, depthM: 30, frontM: 4, sideM: 2, rearM: 3 });
    expect(parseTypedSite('3 katlı konut')).toBeNull();
  });
});
