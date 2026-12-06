/**
 * AluCAD — estate (site) planning: several identical blocks on one parcel.
 *
 * The parcel and its zones are closed polylines the user draws on the zone layers (one CAD
 * layer per kind, fixed ACI colours so DXF / PDF keep them): parcel, building limit (walls),
 * balcony limit, road, sidewalk, garden, parking, playground, social facility. Up to 1000+
 * zones: everything here is one pass over the zones plus a uniform-grid spatial index, never
 * zone × zone.
 *
 * Placement (deterministic, greedy): one block type is generated from the programme (any
 * typology), then copies are swept over every building-limit zone, front row first, rotated
 * 0° or 90°, accepted where
 *   · all walls stay inside a building-limit zone and all balconies inside a balcony-limit zone,
 *   · nothing touches a road / sidewalk / garden / parking / playground / social zone,
 *   · the clear distance to every block already placed (measured from the balcony ends) is at
 *     least the sum of both blocks' side yards — Planlı Alanlar İmar Yönetmeliği (2017) Md. 23:
 *     side yard 3.00 m, + 0.50 m for every storey above 4; for several blocks on one parcel
 *     the distance is the sum of the two side yards (the rule most municipal zoning
 *     regulations repeat, e.g. Ankara BB İmar Yönetmeliği). Normative tier for the default;
 *     the plan notes of the parcel win and the value can be overridden.
 *   · TAKS (footprint / parcel) and KAKS (gross / parcel) stay within the limits given
 *     (PAİY Md. 4 definitions).
 */

import type { Layer } from '@/cad/kernel/types';
import type { BuildingProgram } from './brief';
import { generateBuilding, type BuildingModel } from './building';
import { bbox, rect, type Rect } from './geometry';
import type { PlanCheck } from './model';
import { levelFootprint, pointInPolygon, polyBox, polygonArea, rectInPolygon, type Pt } from './site';

export type ZoneKind = 'parcel' | 'buildLimit' | 'balconyLimit' | 'road' | 'sidewalk' | 'garden' | 'parking' | 'playground' | 'social';
export const ZONE_KINDS: ZoneKind[] = ['parcel', 'buildLimit', 'balconyLimit', 'road', 'sidewalk', 'garden', 'parking', 'playground', 'social'];

export interface ZoneDef {
  tr: string;
  en: string;
  /** CAD layer name (AIA-style) */
  layer: string;
  /** AutoCAD colour index; `color` is that ACI's exact RGB so DXF export maps back to it */
  aci: number;
  color: string;
  /** blocks must keep off it */
  free: boolean;
  /** fill on the site plan */
  hatch?: { pattern: 'ANSI31' | 'CROSS'; scale: number };
  lineType?: string;
}

export const ZONE_DEFS: Record<ZoneKind, ZoneDef> = {
  parcel: { tr: 'Arsa', en: 'Parcel', layer: 'C-SITE-PARCEL', aci: 2, color: '#ffff00', free: false },
  buildLimit: { tr: 'Bina sınırı (balkonsuz)', en: 'Building limit (walls)', layer: 'C-SITE-BLDLIM', aci: 1, color: '#ff0000', free: false, lineType: 'DASHDOT' },
  balconyLimit: { tr: 'Balkon sınırı', en: 'Balcony limit', layer: 'C-SITE-BALCLIM', aci: 6, color: '#ff00ff', free: false, lineType: 'DASHED' },
  road: { tr: 'Yol', en: 'Road', layer: 'C-SITE-ROAD', aci: 8, color: '#808080', free: true, hatch: { pattern: 'ANSI31', scale: 120 } },
  sidewalk: { tr: 'Kaldırım', en: 'Sidewalk', layer: 'C-SITE-WALK', aci: 9, color: '#c0c0c0', free: true, hatch: { pattern: 'CROSS', scale: 50 } },
  garden: { tr: 'Bahçe / yeşil alan', en: 'Garden / green', layer: 'C-SITE-GREEN', aci: 3, color: '#00ff00', free: true, hatch: { pattern: 'CROSS', scale: 150 } },
  parking: { tr: 'Otopark', en: 'Parking', layer: 'C-SITE-PARK', aci: 150, color: '#0080ff', free: true, hatch: { pattern: 'ANSI31', scale: 60 } },
  playground: { tr: 'Çocuk oyun alanı', en: 'Playground', layer: 'C-SITE-PLAY', aci: 30, color: '#ff8000', free: true, hatch: { pattern: 'CROSS', scale: 80 } },
  social: { tr: 'Sosyal tesis alanı', en: 'Social facility', layer: 'C-SITE-SOCIAL', aci: 4, color: '#00ffff', free: true, hatch: { pattern: 'ANSI31', scale: 90 } },
};

export const zoneLayerId = (k: ZoneKind) => `layer-zone-${k}`;
const KIND_BY_LAYER: Record<string, ZoneKind> = Object.fromEntries(ZONE_KINDS.map((k) => [zoneLayerId(k), k]));
export const zoneKindOfLayer = (layerId: string): ZoneKind | undefined => KIND_BY_LAYER[layerId];

/** The zone layers, ready for the CAD store. */
export function zoneLayers(): Layer[] {
  return ZONE_KINDS.map((k) => ({ id: zoneLayerId(k), name: ZONE_DEFS[k].layer, color: ZONE_DEFS[k].color, visible: true, locked: false, frozen: false, lineType: ZONE_DEFS[k].lineType ?? 'CONTINUOUS', lineWeight: k === 'parcel' ? 2 : 1 }));
}

export interface Zone { id: string; kind: ZoneKind; pts: Pt[] }

/** Closed polyline / rectangle outline of an entity, or null. */
function outlineOf(g: { type: string; vertices?: Pt[]; closed?: boolean; center?: Pt; width?: number; height?: number; rotation?: number }): Pt[] | null {
  if (g.type === 'POLYLINE' && g.vertices && g.vertices.length >= 3) {
    const v = g.vertices;
    const byPoint = Math.hypot(v[0].x - v[v.length - 1].x, v[0].y - v[v.length - 1].y) < 1;
    if (g.closed || byPoint) return byPoint ? v.slice(0, -1) : v.slice();
    return null;
  }
  if (g.type === 'RECTANGLE' && g.center && g.width && g.height) {
    const a = ((g.rotation ?? 0) * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    return [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([u, w]) => {
      const x = (u * g.width!) / 2, y = (w * g.height!) / 2;
      return { x: g.center!.x + x * c - y * s, y: g.center!.y + x * s + y * c };
    });
  }
  return null;
}

/** Zones of the drawing: closed outlines on the zone layers. One pass, O(n). */
/** ids drawEstateSet gives its own entities (Builder prefix `<idPrefix>-estate`). */
export const GENERATED_ID = /-estate-\d+$/;

export function zonesFromEntities(entities: ReadonlyArray<{ id: string; layerId: string; geometry: unknown }>): Zone[] {
  const out: Zone[] = [];
  for (const e of entities) {
    const kind = KIND_BY_LAYER[e.layerId];
    if (!kind) continue;
    // the site sheet's own fills and legend swatches sit on the zone layers too; they are
    // output, not input, so a second run must not count them (ids `<prefix>-estate-<n>`)
    if (GENERATED_ID.test(e.id)) continue;
    const pts = outlineOf(e.geometry as Parameters<typeof outlineOf>[0]);
    if (pts && pts.length >= 3 && polygonArea(pts) > 1e4) out.push({ id: e.id, kind, pts });
  }
  return out;
}

/** Zone count and area (m²) per kind. */
export function zoneTotals(zones: ReadonlyArray<Zone>): Record<ZoneKind, { count: number; areaM2: number }> {
  const t = Object.fromEntries(ZONE_KINDS.map((k) => [k, { count: 0, areaM2: 0 }])) as Record<ZoneKind, { count: number; areaM2: number }>;
  for (const z of zones) { t[z.kind].count++; t[z.kind].areaM2 += polygonArea(z.pts) / 1e6; }
  return t;
}

export interface EstateInput {
  zones: Zone[];
  /** blocks wanted; undefined = as many as the limits allow */
  blocks?: number;
  /** zoning limits (plan notes) */
  taksMax?: number;
  kaksMax?: number;
  /** clear distance between blocks (m); undefined = PAİY Md. 23 rule */
  spacingM?: number;
}

export const ESTATE_DEFAULTS = { taksMax: 0.3, kaksMax: 1.5 } as const;
export const ESTATE_LIMITS = { blocks: [1, 200], taksMax: [0.05, 1], kaksMax: [0.1, 10], spacingM: [0, 100] } as const;

/** PAİY Md. 23 side yard for a block of n storeys (mm). */
export const sideYardMm = (storeys: number) => 3000 + Math.max(0, storeys - 4) * 500;

export interface EstateBlock {
  label: string;
  /** plan → site: rotate by rot (about the plan origin), then move by offset */
  rot: 0 | 90;
  offset: Pt;
  footprint: Rect[];
  balconies: Rect[];
  /** footprint + balconies box, site coordinates */
  box: Rect;
}

export interface EstateResult {
  defined: boolean;
  blocks: EstateBlock[];
  requested?: number;
  maxByTaks: number;
  maxByKaks: number;
  spacingMm: number;
  spacingRule: 'paiy' | 'given';
  parcelM2: number;
  blockFootprintM2: number;
  blockGrossM2: number;
  taks: number;
  kaks: number;
  taksMax: number;
  kaksMax: number;
  totals: Record<ZoneKind, { count: number; areaM2: number }>;
  /** parcel box (site coordinates) */
  box: Rect;
}

// ─── geometry helpers ───────────────────────────────────────────────────────

const segX = (a: Pt, b: Pt, c: Pt, d: Pt) => {
  const o = (p: Pt, q: Pt, r: Pt) => Math.sign((q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x));
  return o(a, b, c) * o(a, b, d) < 0 && o(c, d, a) * o(c, d, b) < 0;
};
/** A rectangle and a polygon share area (touching edges do not count). */
export function rectHitsPolygon(r: Rect, poly: Pt[], box = polyBox(poly)): boolean {
  if (box.x1 <= r.x0 || box.x0 >= r.x1 || box.y1 <= r.y0 || box.y0 >= r.y1) return false;
  for (const v of poly) if (v.x > r.x0 && v.x < r.x1 && v.y > r.y0 && v.y < r.y1) return true;
  const c = { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 };
  if (pointInPolygon(c, poly)) return true;
  const corners = [{ x: r.x0 + 1, y: r.y0 + 1 }, { x: r.x1 - 1, y: r.y0 + 1 }, { x: r.x1 - 1, y: r.y1 - 1 }, { x: r.x0 + 1, y: r.y1 - 1 }];
  for (const q of corners) if (pointInPolygon(q, poly)) return true;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    for (let j = 0; j < 4; j++) if (segX(a, b, corners[j], corners[(j + 1) % 4])) return true;
  }
  return false;
}

/** Uniform grid over zone boxes: query returns the zones whose box meets a rectangle. */
class ZoneGrid {
  private cells = new Map<string, number[]>();
  readonly boxes: Rect[];
  constructor(private readonly zones: Zone[], private readonly cell = 20000) {
    this.boxes = zones.map((z) => polyBox(z.pts));
    this.boxes.forEach((b, i) => {
      for (let x = Math.floor(b.x0 / cell); x <= Math.floor(b.x1 / cell); x++) {
        for (let y = Math.floor(b.y0 / cell); y <= Math.floor(b.y1 / cell); y++) {
          const k = `${x},${y}`;
          const l = this.cells.get(k);
          if (l) l.push(i); else this.cells.set(k, [i]);
        }
      }
    });
  }
  hits(r: Rect): boolean {
    const seen = new Set<number>();
    for (let x = Math.floor(r.x0 / this.cell); x <= Math.floor(r.x1 / this.cell); x++) {
      for (let y = Math.floor(r.y0 / this.cell); y <= Math.floor(r.y1 / this.cell); y++) {
        for (const i of this.cells.get(`${x},${y}`) ?? []) {
          if (seen.has(i)) continue;
          seen.add(i);
          if (rectHitsPolygon(r, this.zones[i].pts, this.boxes[i])) return true;
        }
      }
    }
    return false;
  }
}

const rot90 = (r: Rect): Rect => rect(-r.y1, r.x0, -r.y0, r.x1); // (x, y) → (−y, x)
const move = (r: Rect, d: Pt): Rect => rect(r.x0 + d.x, r.y0 + d.y, r.x1 + d.x, r.y1 + d.y);
const gap = (a: Rect, b: Rect) => Math.max(b.x0 - a.x1, a.x0 - b.x1, b.y0 - a.y1, a.y0 - b.y1);

// ─── placement ──────────────────────────────────────────────────────────────

/** The block type: the programme without site / estate (one building). */
export function estateBlockType(p: BuildingProgram): BuildingModel {
  return generateBuilding({ ...p, site: undefined, estate: undefined });
}

export function planEstate(p: BuildingProgram, input: EstateInput, type: BuildingModel = estateBlockType(p)): EstateResult {
  const zones = input.zones;
  const totals = zoneTotals(zones);
  const taksMax = input.taksMax ?? ESTATE_DEFAULTS.taksMax;
  const kaksMax = input.kaksMax ?? ESTATE_DEFAULTS.kaksMax;
  const storeys = type.program.floors;
  const spacingMm = input.spacingM !== undefined ? Math.round(input.spacingM * 1000) : 2 * sideYardMm(storeys);
  const ground = type.levels.find((l) => l.floors.includes(0)) ?? type.levels[0];
  const pieces = levelFootprint(ground.model);
  const balc = type.levels.flatMap((l) => l.model.balconies.map((b) => b.rect));
  const blockFootprintM2 = type.site.footprintM2;
  const blockGrossM2 = type.site.grossM2;
  const parcels = zones.filter((z) => z.kind === 'parcel');
  const parcelM2 = totals.parcel.areaM2;
  const allBox = zones.length ? bbox(zones.map((z) => polyBox(z.pts))) : rect(0, 0, 0, 0);
  const empty: EstateResult = {
    defined: false, blocks: [], requested: input.blocks, maxByTaks: 0, maxByKaks: 0, spacingMm, spacingRule: input.spacingM !== undefined ? 'given' : 'paiy',
    parcelM2, blockFootprintM2, blockGrossM2, taks: 0, kaks: 0, taksMax, kaksMax, totals, box: parcels.length ? bbox(parcels.map((z) => polyBox(z.pts))) : allBox,
  };
  if (!parcels.length || parcelM2 <= 0) return empty;
  const maxByTaks = Math.floor((taksMax * parcelM2) / blockFootprintM2 + 1e-9);
  const maxByKaks = Math.floor((kaksMax * parcelM2) / blockGrossM2 + 1e-9);
  const target = Math.min(input.blocks ?? Infinity, maxByTaks, maxByKaks, ESTATE_LIMITS.blocks[1]);
  const limits = zones.filter((z) => z.kind === 'buildLimit');
  const cs = limits.length ? limits : parcels;
  const bLim = zones.filter((z) => z.kind === 'balconyLimit');
  const bs = bLim.length ? bLim : cs;
  const free = new ZoneGrid(zones.filter((z) => ZONE_DEFS[z.kind].free));
  const placed: EstateBlock[] = [];
  // the two orientations, normalised so the footprint box starts at (0, 0)
  const shapes = ([0, 90] as const).map((rot) => {
    const f = rot ? pieces.map(rot90) : pieces;
    const bl = rot ? balc.map(rot90) : balc;
    const all = bbox([...f, ...bl]);
    const n = { x: -all.x0, y: -all.y0 };
    return { rot, f: f.map((r) => move(r, n)), b: bl.map((r) => move(r, n)), w: all.x1 - all.x0, h: all.y1 - all.y0, n };
  });
  const fitsB = (r: Rect) => bs.some((z) => rectInPolygon(r, z.pts));
  for (const c of [...cs].sort((a, b) => polygonArea(b.pts) - polygonArea(a.pts))) {
    if (placed.length >= target) break;
    const cb = polyBox(c.pts);
    const step = Math.max(1000, Math.ceil(Math.max(cb.x1 - cb.x0, cb.y1 - cb.y0) / 200 / 250) * 250);
    for (let y = cb.y0; y <= cb.y1 && placed.length < target; y += step) {
      for (let x = cb.x0; x <= cb.x1 && placed.length < target; x += step) {
        for (const s of shapes) {
          if (x + s.w > cb.x1 + 1 || y + s.h > cb.y1 + 1) continue;
          const d = { x, y };
          const box = rect(x, y, x + s.w, y + s.h);
          if (placed.some((q) => gap(q.box, box) < spacingMm)) continue;
          const f = s.f.map((r) => move(r, d));
          if (!f.every((r) => rectInPolygon(r, c.pts))) continue;
          const b = s.b.map((r) => move(r, d));
          if (!b.every(fitsB)) continue;
          if ([...f, ...b].some((r) => free.hits(r))) continue;
          placed.push({ label: blockLabel(placed.length), rot: s.rot, offset: { x: x + s.n.x, y: y + s.n.y }, footprint: f, balconies: b, box });
          break;
        }
      }
    }
  }
  const n = placed.length;
  return {
    ...empty, defined: true, blocks: placed, maxByTaks, maxByKaks,
    taks: (n * blockFootprintM2) / parcelM2, kaks: (n * blockGrossM2) / parcelM2,
  };
}

/** A, B, … Z, AA, AB … */
export function blockLabel(i: number): string {
  let s = '';
  let k = i;
  do { s = String.fromCharCode(65 + (k % 26)) + s; k = Math.floor(k / 26) - 1; } while (k >= 0);
  return s;
}

const SRC = 'Planlı Alanlar İmar Yönetmeliği (2017) Md. 4 (TAKS/KAKS), Md. 23 (bahçe mesafeleri: yan bahçe 3 m + 0,5 m/kat > 4; aynı parselde bloklar arası iki yan bahçenin toplamı)';

export function estateChecks(e: EstateResult): PlanCheck[] {
  const f2 = (v: number) => v.toFixed(2);
  if (!e.defined) {
    return [{ id: 'estate', status: 'fail', tier: 'heuristic', source: SRC, level: '', title: { tr: 'Site yerleşimi', en: 'Estate layout' }, detail: { tr: 'arsa bölgesi yok — arsayı “Arsa” katmanında kapalı polyline olarak çizin', en: 'no parcel zone — draw the parcel as a closed polyline on the “Parcel” layer' } }];
  }
  const n = e.blocks.length;
  const want = e.requested;
  const limitedBy = n < (want ?? Infinity) && n === Math.min(e.maxByTaks, e.maxByKaks) ? (e.maxByTaks <= e.maxByKaks ? 'TAKS' : 'KAKS') : '';
  return [
    {
      id: 'estate-blocks', status: want !== undefined && n < want && !limitedBy ? 'fail' : n > 0 ? 'pass' : 'fail', tier: 'heuristic', source: SRC, level: '',
      title: { tr: 'Blok yerleşimi', en: 'Block placement' },
      detail: {
        tr: `${n} blok yerleşti${want !== undefined ? ` (istenen ${want})` : ''}${limitedBy ? ` — ${limitedBy} sınırı` : want !== undefined && n < want ? ' — bina sınırları içinde, serbest alanlara değmeden ve blok aralığı korunarak daha fazlası sığmıyor' : ''}`,
        en: `${n} block(s) placed${want !== undefined ? ` (asked ${want})` : ''}${limitedBy ? ` — ${limitedBy} limit` : want !== undefined && n < want ? ' — no more fit inside the building limits, off the free zones and at the block spacing' : ''}`,
      },
    },
    { id: 'estate-taks', status: e.taks <= e.taksMax + 1e-9 ? 'pass' : 'fail', tier: 'normative', source: SRC, level: '', title: { tr: 'TAKS', en: 'Site coverage (TAKS)' }, detail: { tr: `TAKS ${f2(e.taks)} ≤ ${f2(e.taksMax)}`, en: `TAKS ${f2(e.taks)} ≤ ${f2(e.taksMax)}` } },
    { id: 'estate-kaks', status: e.kaks <= e.kaksMax + 1e-9 ? 'pass' : 'fail', tier: 'normative', source: SRC, level: '', title: { tr: 'KAKS (emsal)', en: 'FAR (KAKS)' }, detail: { tr: `KAKS ${f2(e.kaks)} ≤ ${f2(e.kaksMax)}`, en: `KAKS ${f2(e.kaks)} ≤ ${f2(e.kaksMax)}` } },
    {
      id: 'estate-spacing', status: 'pass', tier: e.spacingRule === 'paiy' ? 'normative' : 'heuristic', source: SRC, level: '',
      title: { tr: 'Bloklar arası mesafe', en: 'Distance between blocks' },
      detail: e.spacingRule === 'paiy'
        ? { tr: `≥ ${(e.spacingMm / 1000).toFixed(2)} m (2 × yan bahçe; balkon uçlarından)`, en: `≥ ${(e.spacingMm / 1000).toFixed(2)} m (2 × side yard; from the balcony ends)` }
        : { tr: `≥ ${(e.spacingMm / 1000).toFixed(2)} m (girilen değer)`, en: `≥ ${(e.spacingMm / 1000).toFixed(2)} m (given)` },
    },
  ];
}

/** Drop everything but the zone ids / kinds / points (persisted with the programme). */
export const slimZones = (zs: ReadonlyArray<Zone>): Zone[] => zs.map((z) => ({ id: z.id, kind: z.kind, pts: z.pts.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) })) }));
