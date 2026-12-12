/**
 * Residential programme → site fit.
 *
 * The flat-block layout (layout.ts) draws the programme it is given (default 4 × 100 m² per
 * floor) whatever the parcel is; on a 12 × 12 m parcel that is a 560 m² footprint on a 24 m²
 * buildable area. This step runs before the layout when a site is defined and adapts the
 * programme to contour c (YAPI YAKLAŞMA SINIRI):
 *   1. keep the unit size (down to 80 %) and drop units per floor;
 *   2. then shrink the unit down to the smallest flat (UNIT_MIN_M2);
 *   3. typed parcel narrower than two side setbacks plus a 1-bay flat: assume adjacent
 *      order (bitişik nizam, side setback 0) and retry;
 *   4. otherwise keep the smallest variant and let the site check report the misfit.
 * Each change is returned as a note for the drawing's assumptions.
 *
 * Heuristic Tier — search over the deterministic layout generator; parcel rules from
 * Planlı Alanlar İmar Yönetmeliği (2017) Md. 19 (setbacks, adjacent order) and the unit sizes
 * of rules.ts. Pure: the same programme always gives the same result.
 */

import type { BuildingProgram } from './brief';
import { bbox } from './geometry';
import { generateFloorPlan } from './layout';
import { UNIT_RULES } from './rules';
import { levelFootprint, siteFromDims, siteMaxBox } from './site';

export const UNIT_MIN_M2 = 40;

type Note = { tr: string; en: string };

function footprintOf(p: BuildingProgram): { w: number; h: number } {
  const plan = generateFloorPlan(p, { level: 'typical' });
  const b = bbox(levelFootprint(plan));
  return { w: b.x1 - b.x0, h: b.y1 - b.y0 };
}

const withUnits = (p: BuildingProgram, units: number, area: number): BuildingProgram => ({
  ...p,
  unitsPerFloor: units,
  unitAreaM2: area,
  bedrooms: Math.min(p.bedrooms, UNIT_RULES.bedroomsForArea(area)),
  bathrooms: area < 70 ? 1 : p.bathrooms,
  wcs: area < 90 ? 0 : p.wcs,
});

function search(p: BuildingProgram, box: { w: number; h: number }): BuildingProgram | null {
  const fits = (q: BuildingProgram) => { const f = footprintOf(q); return f.w <= box.w + 1 && f.h <= box.h + 1; };
  const A = p.unitAreaM2;
  const areas: number[] = [];
  for (let a = A; a >= Math.max(UNIT_MIN_M2, A * 0.8) - 1e-6; a -= 5) areas.push(Math.round(a));
  // pass 1: keep the unit size, fewer units per floor
  for (const a of areas) for (let u = p.unitsPerFloor; u >= 1; u--) { const q = withUnits(p, u, a); if (fits(q)) return q; }
  // pass 2: smaller flats, as many per floor as fit
  for (let a = Math.round(A * 0.8) - 5; a >= UNIT_MIN_M2; a -= 5) for (let u = p.unitsPerFloor; u >= 1; u--) { const q = withUnits(p, u, a); if (fits(q)) return q; }
  return null;
}

/**
 * Core reductions a low building may take (fewer stairs / no lift shrink the footprint a lot):
 *  - one escape stair: BYKHY (2007) Md. 33 — dwellings below 51.50 m height need no second
 *    (fire) stair when each floor is reachable within the single-exit travel distance;
 *  - no lift: Planlı Alanlar İmar Yön. Md. 34 — lifts are required from 4 storeys (basements included).
 */
function lighterCore(p: BuildingProgram): { program: BuildingProgram; notes: Note[] } {
  const notes: Note[] = [];
  let q = p;
  const heightM = Math.max(0, p.floors - 1) * p.storeyHeightM;
  if (q.fireStairs > 0 && heightM < 51.5) {
    q = { ...q, fireStairs: 0 };
    notes.push({ tr: 'Küçük arsa: ayrı yangın merdiveni kaldırıldı, tek kaçış merdiveni (yapı yüksekliği < 51,50 m, BYKHY Md. 33).', en: 'Small site: the separate fire stair was dropped, one escape stair (height < 51.50 m, BYKHY Art. 33).' });
  }
  if (q.lifts > 0 && p.floors + p.basements < 4) {
    q = { ...q, lifts: 0 };
    notes.push({ tr: 'Küçük arsa: 4 kattan az olduğu için asansör konmadı (İmar Yön. Md. 34).', en: 'Small site: fewer than 4 storeys, so no lift (İmar Yön. Art. 34).' });
  }
  return { program: q, notes };
}

export function fitResidentialToSite(program: BuildingProgram): { program: BuildingProgram; notes: Note[] } {
  const notes: Note[] = [];
  const box0 = siteMaxBox(program.site);
  if (!box0 || program.estate) return { program, notes };
  const before = footprintOf(program);
  if (before.w <= box0.w + 1 && before.h <= box0.h + 1) return { program, notes };

  let p = program;
  // a smaller core first when the programme is far too big for the parcel
  if (!search(p, box0)) {
    const light = lighterCore(p);
    if (light.notes.length) { p = light.program; notes.push(...light.notes); }
  }
  let box = box0;
  let found = search(p, box);
  // narrow typed parcel: adjacent order (side setbacks 0) before giving up
  const t = p.site?.typed;
  if (!found && t && t.sideM > 0) {
    const site = siteFromDims({ ...t, sideM: 0 });
    const q = { ...p, site };
    const b2 = siteMaxBox(site)!;
    const f2 = search(q, b2);
    if (f2) {
      found = f2; p = q; box = b2;
      notes.push({
        tr: `Arsa ${t.widthM} m genişlikte; ${t.sideM} m yan çekmelerle yapı sığmadığı için bitişik nizam (yan çekme 0) varsayıldı — imar durumuna göre kontrol edin (İmar Yön. Md. 19).`,
        en: `The parcel is ${t.widthM} m wide; with ${t.sideM} m side setbacks nothing fits, so adjacent order (side setback 0) is assumed — check the zoning status (İmar Yön. Art. 19).`,
      });
    }
  }
  const cw = (box.w / 1000).toFixed(1), ch = (box.h / 1000).toFixed(1);
  if (found) {
    if (found.unitsPerFloor !== program.unitsPerFloor || found.unitAreaM2 !== program.unitAreaM2) {
      notes.push({
        tr: `Program arsaya uyarlandı: c konturu ${cw} × ${ch} m; kat başına ${program.unitsPerFloor} × ${program.unitAreaM2} m² yerine ${found.unitsPerFloor} × ${found.unitAreaM2} m² daire.`,
        en: `Programme fitted to the site: contour c ${cw} × ${ch} m; ${found.unitsPerFloor} × ${found.unitAreaM2} m² flats per floor instead of ${program.unitsPerFloor} × ${program.unitAreaM2} m².`,
      });
    }
    return { program: found, notes };
  }
  // nothing fits: the smallest variant, the site check reports the misfit
  const smallest = withUnits(p, 1, UNIT_MIN_M2);
  notes.push({
    tr: `Arsa çok küçük: c konturu ${cw} × ${ch} m'ye ${UNIT_MIN_M2} m²'lik tek daire + merdiven bile sığmıyor. Çekme mesafelerini (imar durumu) veya arsa ölçüsünü kontrol edin.`,
    en: `The site is too small: contour c ${cw} × ${ch} m does not take even one ${UNIT_MIN_M2} m² flat + stair. Check the setbacks (zoning status) or the parcel size.`,
  });
  return { program: smallest, notes };
}
