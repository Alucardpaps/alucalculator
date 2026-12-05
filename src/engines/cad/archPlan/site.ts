/**
 * AluCAD — the building on its site. Three closed contours, all in plan mm (x right, y up):
 *   a · parcel          — the land (drawn with the garden around the building)
 *   b · withBalconies   — the largest footprint including balconies / cantilevers
 *   c · noBalconies     — the largest footprint of the walls (setback line)
 * Either picked from closed polylines of the drawing, or typed as parcel width × depth and
 * setbacks (Planlı Alanlar İmar Yönetmeliği: balconies may project ≤ 1.5 m into the front /
 * side setbacks — Normative tier for the default, the actual plan notes win).
 *
 * The building is moved (never rotated) to the position inside c nearest the front / centre;
 * checks report whether the walls stay inside c, balconies inside b, and TAKS / KAKS (emsal)
 * from the gross areas. Pure, deterministic.
 */

import { bbox, rect, type Rect } from './geometry';
import type { PlanCheck, PlanModel } from './model';

export type Pt = { x: number; y: number };

export interface SiteTyped {
  widthM: number;
  depthM: number;
  /** setbacks (m): front (street, y0 side), side, rear */
  frontM: number;
  sideM: number;
  rearM: number;
  /** balcony projection allowed into the setbacks (m) */
  balconyM: number;
}

export interface SiteInput {
  source: 'drawn' | 'typed';
  parcel: Pt[];
  withBalconies?: Pt[];
  noBalconies?: Pt[];
  typed?: SiteTyped;
}

export const SITE_TYPED_DEFAULT: SiteTyped = { widthM: 40, depthM: 30, frontM: 5, sideM: 3, rearM: 3, balconyM: 1.5 };
export const SITE_LIMITS: Record<keyof SiteTyped, [number, number]> = {
  widthM: [8, 1000], depthM: [8, 1000], frontM: [0, 50], sideM: [0, 50], rearM: [0, 50], balconyM: [0, 3],
};

const rectPoly = (r: Rect): Pt[] => [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }];

/** Rectangular parcel at the origin, front (street) on the y0 side. */
export function siteFromDims(t: SiteTyped): SiteInput {
  const W = t.widthM * 1000, D = t.depthM * 1000;
  const c = rect(t.sideM * 1000, t.frontM * 1000, W - t.sideM * 1000, D - t.rearM * 1000);
  const p = t.balconyM * 1000;
  const b = rect(Math.max(0, c.x0 - p), Math.max(0, c.y0 - p), Math.min(W, c.x1 + p), Math.min(D, c.y1 + p));
  return { source: 'typed', parcel: rectPoly(rect(0, 0, W, D)), withBalconies: rectPoly(b), noBalconies: rectPoly(c), typed: { ...t } };
}

export function polygonArea(p: Pt[]): number {
  let s = 0;
  for (let i = 0; i < p.length; i++) { const a = p[i], b = p[(i + 1) % p.length]; s += a.x * b.y - b.x * a.y; }
  return Math.abs(s) / 2;
}
export function polyBox(p: Pt[]): Rect {
  return rect(Math.min(...p.map((q) => q.x)), Math.min(...p.map((q) => q.y)), Math.max(...p.map((q) => q.x)), Math.max(...p.map((q) => q.y)));
}
/** Point in polygon (boundary counts as inside, 1 mm tolerance). */
export function pointInPolygon(q: Pt, poly: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    // on the edge
    const cross = (b.x - a.x) * (q.y - a.y) - (b.y - a.y) * (q.x - a.x);
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    if (Math.abs(cross) / len < 1 && q.x >= Math.min(a.x, b.x) - 1 && q.x <= Math.max(a.x, b.x) + 1 && q.y >= Math.min(a.y, b.y) - 1 && q.y <= Math.max(a.y, b.y) + 1) return true;
    if ((a.y > q.y) !== (b.y > q.y) && q.x < ((b.x - a.x) * (q.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}
/** A rectangle lies inside a simple polygon: its corners are inside and no polygon vertex is strictly inside it. */
export function rectInPolygon(r: Rect, poly: Pt[]): boolean {
  for (const c of rectPoly(r)) if (!pointInPolygon(c, poly)) return false;
  for (const v of poly) if (v.x > r.x0 + 1 && v.x < r.x1 - 1 && v.y > r.y0 + 1 && v.y < r.y1 - 1) return false;
  return true;
}

/** Outer pieces of one level (wall faces included): wing outlines + halls, else the building box. */
export function levelFootprint(m: PlanModel): Rect[] {
  const t = Math.max(0, ...m.walls.filter((w) => w.exterior).map((w) => w.thickness)) / 2;
  const grow = (r: Rect) => rect(r.x0 - t, r.y0 - t, r.x1 + t, r.y1 + t);
  if (m.site?.footprint?.length) {
    const halls = m.level === 'ground' ? m.site.annexes.map((a) => a.rect) : [];
    return [...m.site.footprint, ...halls].map(grow);
  }
  return [grow(m.building)];
}
const areaOf = (rs: Rect[]) => rs.reduce((s, r) => s + (r.x1 - r.x0) * (r.y1 - r.y0), 0);

export interface SiteResult {
  defined: boolean;
  source?: SiteInput['source'];
  /** move from plan to site coordinates */
  offset: Pt;
  parcel?: Pt[];
  withBalconies?: Pt[];
  noBalconies?: Pt[];
  /** footprint pieces of the ground level, site coordinates */
  footprint: Rect[];
  fits: boolean;
  balconiesFit: boolean;
  parcelM2: number;
  footprintM2: number;
  grossM2: number;
  taks: number;
  kaks: number;
}

/**
 * Places the building inside contour c (search over a grid; the position nearest the front
 * edge, then the centre line, wins). Without contours the building stays where it is.
 */
export function placeOnSite(levels: Array<{ model: PlanModel; floors: number[] }>, site?: SiteInput): SiteResult {
  const ground = levels.find((l) => l.floors.includes(0)) ?? levels[0];
  const pieces = levelFootprint(ground.model);
  const footprintM2 = areaOf(pieces) / 1e6;
  const grossM2 = levels.reduce((s, l) => s + (areaOf(levelFootprint(l.model)) / 1e6) * Math.max(1, l.floors.length), 0);
  const balc = levels.flatMap((l) => l.model.balconies.map((b) => b.rect));
  if (!site || site.parcel.length < 3) {
    return { defined: false, offset: { x: 0, y: 0 }, footprint: pieces, fits: true, balconiesFit: true, parcelM2: 0, footprintM2, grossM2, taks: 0, kaks: 0 };
  }
  const c = site.noBalconies && site.noBalconies.length >= 3 ? site.noBalconies : site.parcel;
  const b = site.withBalconies && site.withBalconies.length >= 3 ? site.withBalconies : c;
  const fb = bbox(pieces);
  const cb = polyBox(c);
  const fitsAt = (dx: number, dy: number) => pieces.every((r) => rectInPolygon(rect(r.x0 + dx, r.y0 + dy, r.x1 + dx, r.y1 + dy), c));
  // candidate offsets: footprint box swept over c's box
  const spanX = cb.x1 - cb.x0 - (fb.x1 - fb.x0), spanY = cb.y1 - cb.y0 - (fb.y1 - fb.y0);
  let best: { dx: number; dy: number; cost: number } | null = null;
  if (spanX >= -1 && spanY >= -1) {
    const step = Math.max(250, Math.ceil(Math.max(spanX, spanY) / 240 / 50) * 50);
    const cx = (cb.x0 + cb.x1) / 2 - (fb.x0 + fb.x1) / 2;
    for (let y = 0; y <= Math.max(0, spanY) + 1; y += step) {
      const dy = cb.y0 - fb.y0 + Math.min(y, Math.max(0, spanY));
      if (best && y > best.cost) break; // cost grows with y
      for (let x = 0; x <= Math.max(0, spanX) + 1; x += step) {
        const dx = cb.x0 - fb.x0 + Math.min(x, Math.max(0, spanX));
        const cost = y + Math.abs(dx - cx) * 0.5;
        if (best && cost >= best.cost) continue;
        if (fitsAt(dx, dy)) best = { dx, dy, cost };
      }
    }
  }
  const off = best ? { x: Math.round(best.dx), y: Math.round(best.dy) } : { x: Math.round((cb.x0 + cb.x1) / 2 - (fb.x0 + fb.x1) / 2), y: Math.round(cb.y0 - fb.y0) };
  const moved = pieces.map((r) => rect(r.x0 + off.x, r.y0 + off.y, r.x1 + off.x, r.y1 + off.y));
  const balconiesFit = balc.every((r) => rectInPolygon(rect(r.x0 + off.x, r.y0 + off.y, r.x1 + off.x, r.y1 + off.y), b));
  const parcelM2 = polygonArea(site.parcel) / 1e6;
  return {
    defined: true, source: site.source, offset: off, parcel: site.parcel, withBalconies: b, noBalconies: c, footprint: moved,
    fits: !!best, balconiesFit, parcelM2, footprintM2, grossM2,
    taks: parcelM2 > 0 ? footprintM2 / parcelM2 : 0, kaks: parcelM2 > 0 ? grossM2 / parcelM2 : 0,
  };
}

/** Largest box that fits contour c (for the wing fit: wider / deeper layouts are skipped). */
export function siteMaxBox(site?: SiteInput): { w: number; h: number } | undefined {
  if (!site || site.parcel.length < 3) return undefined;
  const c = site.noBalconies && site.noBalconies.length >= 3 ? site.noBalconies : site.parcel;
  const b = polyBox(c);
  return { w: b.x1 - b.x0, h: b.y1 - b.y0 };
}

const SRC_IMAR = 'Planlı Alanlar İmar Yönetmeliği (2017) Md. 4 (TAKS/KAKS), Md. 19 (çekme mesafeleri), Md. 41 (çıkmalar)';

/** Site checks: building inside c, balconies inside b, TAKS / KAKS (info), or "no site". */
export function siteChecks(s: SiteResult): PlanCheck[] {
  const f2 = (v: number) => v.toFixed(2);
  if (!s.defined) {
    return [{
      id: 'site', status: 'info', tier: 'heuristic', source: SRC_IMAR, level: '',
      title: { tr: 'Arsa', en: 'Site' },
      detail: { tr: 'arsa tanımlanmadı — yapı yerleşimi, çekme mesafeleri ve TAKS/KAKS kontrol edilmedi', en: 'no site defined — placement, setbacks and TAKS/KAKS not checked' },
    }];
  }
  const out: PlanCheck[] = [];
  out.push({
    id: 'site-fit', status: s.fits ? 'pass' : 'fail', tier: 'normative', source: SRC_IMAR, level: '',
    title: { tr: 'Yapı yaklaşma sınırı içinde (c)', en: 'Building inside the setback line (c)' },
    detail: s.fits
      ? { tr: 'tüm duvarlar c konturunun içinde', en: 'all walls inside contour c' }
      : { tr: 'yapı c konturuna sığmıyor — kat sayısını artırın, kanat / plan şeklini değiştirin veya konturu kontrol edin', en: 'the building does not fit contour c — add storeys, change the plan shape or check the contour' },
    at: s.fits ? undefined : { x: (s.footprint[0].x0 + s.footprint[0].x1) / 2 - s.offset.x, y: (s.footprint[0].y0 + s.footprint[0].y1) / 2 - s.offset.y },
  });
  out.push({
    id: 'site-balcony', status: s.balconiesFit ? 'pass' : 'fail', tier: 'normative', source: SRC_IMAR, level: '',
    title: { tr: 'Balkonlar çıkma sınırı içinde (b)', en: 'Balconies inside the projection line (b)' },
    detail: s.balconiesFit ? { tr: 'balkon / çıkmalar b konturunun içinde', en: 'balconies inside contour b' } : { tr: 'balkon b konturunun dışına taşıyor', en: 'a balcony crosses contour b' },
  });
  out.push({
    id: 'site-taks', status: 'info', tier: 'normative', source: SRC_IMAR, level: '',
    title: { tr: 'TAKS / KAKS (emsal)', en: 'TAKS / KAKS (site coverage / FAR)' },
    detail: {
      tr: `arsa ${s.parcelM2.toFixed(1)} m² · taban oturumu ${s.footprintM2.toFixed(1)} m² → TAKS ${f2(s.taks)} · toplam brüt ${s.grossM2.toFixed(1)} m² → KAKS ${f2(s.kaks)} (plan notlarındaki sınırlarla karşılaştırın)`,
      en: `parcel ${s.parcelM2.toFixed(1)} m² · footprint ${s.footprintM2.toFixed(1)} m² → TAKS ${f2(s.taks)} · gross ${s.grossM2.toFixed(1)} m² → KAKS ${f2(s.kaks)} (compare with the zoning plan limits)`,
    },
  });
  return out;
}

/** Closed outlines usable as site contours (closed polylines, rectangles), largest first. */
export function closedOutlines(entities: Array<{ id: string; geometry: unknown; layerId?: string }>): Array<{ id: string; pts: Pt[]; areaM2: number; box: Rect }> {
  const out: Array<{ id: string; pts: Pt[]; areaM2: number; box: Rect }> = [];
  for (const e of entities) {
    const g = e.geometry as { type: string; vertices?: Pt[]; closed?: boolean; center?: Pt; width?: number; height?: number; rotation?: number; bulges?: number[] };
    let pts: Pt[] | null = null;
    if (g.type === 'POLYLINE' && g.vertices && g.vertices.length >= 3) {
      const v = g.vertices;
      const closedByPoint = Math.hypot(v[0].x - v[v.length - 1].x, v[0].y - v[v.length - 1].y) < 1;
      if (g.closed || closedByPoint) pts = closedByPoint ? v.slice(0, -1) : v.slice();
    } else if (g.type === 'RECTANGLE' && g.center && g.width && g.height) {
      const a = ((g.rotation ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
      pts = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, v]) => {
        const x = (u * g.width!) / 2, y = (v * g.height!) / 2;
        return { x: g.center!.x + x * c - y * s, y: g.center!.y + x * s + y * c };
      });
    }
    if (!pts || pts.length < 3) continue;
    const a = polygonArea(pts) / 1e6;
    if (a < 20) continue; // smaller than a room: not a site contour
    out.push({ id: e.id, pts, areaM2: a, box: polyBox(pts) });
  }
  return out.sort((p, q) => q.areaM2 - p.areaM2);
}

/** Guess a / b / c from nested closed outlines (largest = parcel, then b, then c). */
export function guessContours(outlines: ReturnType<typeof closedOutlines>): { a?: string; b?: string; c?: string } {
  for (let i = 0; i < outlines.length; i++) {
    const a = outlines[i];
    const inner = outlines.slice(i + 1).filter((o) => o.pts.every((p) => pointInPolygon(p, a.pts)));
    if (!inner.length) continue;
    const b = inner[0];
    const c = inner.slice(1).find((o) => o.pts.every((p) => pointInPolygon(p, b.pts)));
    return c ? { a: a.id, b: b.id, c: c.id } : { a: a.id, c: b.id };
  }
  return outlines.length ? { a: outlines[0].id } : {};
}
