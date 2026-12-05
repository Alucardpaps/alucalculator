/**
 * AluCAD — full sheet set from one BuildingModel (pure, no React):
 *  · one plan per level (basement / ground / typical …), or one per floor on request
 *  · roof plan (parapet, drains with falls, core overruns, rooflights)
 *  · sections A-A (along x) and B-B (along y) through the stairs
 *  · four elevations (south / north / east / west)
 *  · room / area schedule and door / window schedule
 *
 * Every sheet is derived from the same levels, structure and opening codes, so a change in
 * the programme changes every view consistently. Sections and elevations draw the cut /
 * silhouette as one outline + one poché per connected region (geometry.ts coverGrid), so
 * the set stays light enough for the 2D editor. Heuristic tier — see rules.ts.
 */

import type { CadEntity, Point } from '@/cad/kernel/types';
import { floorName, type BuildingModel } from './building';
import { Builder, ARCH_LAYERS, drawLevelSheet, drawTitleBlock, levelText, type ArchLayerDef } from './draw';
import { bbox, rect, wallOutline, type Rect } from './geometry';
import type { PlanModel, PlanOpening, PlanStair } from './model';
import { OPENING_HEIGHTS, STRUCT } from './rules';
import type { RoofType } from './brief';

// ─── roof form ──────────────────────────────────────────────────────────────

/**
 * Pitched roofs (Heuristic tier — common Turkish practice: RC top slab + timber roof over it):
 * clay-tile gable / hip at 33 % (≈ 18°, within the 30–45 % tile makers give for interlocking
 * tiles), mono-pitch metal sheet at 10 %; eaves overhang 500 mm. Ridge along the long side.
 */
export const ROOF_PITCH = { gable: 0.33, hip: 0.33, shed: 0.1 } as const;
export const EAVE_MM = 500;

export interface RoofGeom { kind: RoofType; ridgeAlongX: boolean; rise: number; perpSpan: number }

export function roofGeom(bm: BuildingModel): RoofGeom {
  const B = bm.levels[bm.levels.length - 1].model.building;
  const kind = bm.program.envelope?.roof ?? 'flat';
  const W = B.x1 - B.x0 + 250, D = B.y1 - B.y0 + 250;
  const ridgeAlongX = W >= D;
  const perpSpan = ridgeAlongX ? D : W;
  const rise = kind === 'flat' ? 0 : Math.round(kind === 'shed' ? ROOF_PITCH.shed * (perpSpan + 2 * EAVE_MM) : ROOF_PITCH[kind] * (perpSpan / 2 + EAVE_MM));
  return { kind, ridgeAlongX, rise, perpSpan };
}

/**
 * Outline of the roof seen in a view whose horizontal runs lo → hi (wall faces), eaves at zE.
 * alongRidge: the view direction is across the ridge (the ridge runs left–right on the sheet).
 * risesToHi: for a mono-pitch roof seen end-on, the high side is on the right.
 */
function roofProfile(g: RoofGeom, lo: number, hi: number, zE: number, alongRidge: boolean, risesToHi: boolean): Point[] {
  const a = lo - EAVE_MM, c = hi + EAVE_MM, zR = zE + g.rise;
  if (alongRidge) {
    if (g.kind === 'hip') {
      const r0 = lo + g.perpSpan / 2, r1 = hi - g.perpSpan / 2;
      if (r1 - r0 < 200) return [{ x: a, y: zE }, { x: c, y: zE }, { x: (lo + hi) / 2, y: zR }];
      return [{ x: a, y: zE }, { x: c, y: zE }, { x: r1, y: zR }, { x: r0, y: zR }];
    }
    return [{ x: a, y: zE }, { x: c, y: zE }, { x: c, y: zR }, { x: a, y: zR }];
  }
  if (g.kind === 'shed') return risesToHi ? [{ x: a, y: zE }, { x: c, y: zE }, { x: c, y: zR }] : [{ x: a, y: zE }, { x: c, y: zE }, { x: a, y: zR }];
  return [{ x: a, y: zE }, { x: (lo + hi) / 2, y: zR }, { x: c, y: zE }];
}

const ROOF_NOTE: Record<Exclude<RoofType, 'flat'>, { tr: string; en: string }> = {
  gable: { tr: 'BEŞİK ÇATI — ahşap konstrüksiyon, kiremit, eğim %33', en: 'GABLE ROOF — timber structure, clay tiles, 33 % pitch' },
  hip: { tr: 'KIRMA ÇATI — ahşap konstrüksiyon, kiremit, eğim %33', en: 'HIP ROOF — timber structure, clay tiles, 33 % pitch' },
  shed: { tr: 'TEK EĞİMLİ ÇATI — trapez sac, eğim %10', en: 'MONO-PITCH ROOF — profiled metal sheet, 10 % pitch' },
};

export interface SheetInfo {
  key: string;
  kind: 'plan' | 'site' | 'roof' | 'section' | 'elevation' | 'schedule';
  title: string;
  /** sheet extents after placement (mm) */
  box: Rect;
}

export interface SheetSetOptions {
  lang?: 'tr' | 'en';
  idPrefix?: string;
}

const L = (key: string, name: string, color: string, lineType = 'CONTINUOUS', lineWeight = 1): ArchLayerDef => ({ key, id: `layer-arch-${key}`, name, color, lineType, lineWeight });
export const SHEET_LAYERS = {
  cut: L('sect-cut', 'A-SECT-MCUT', '#e7edf4', 'CONTINUOUS', 2),
  cutFill: L('sect-patt', 'A-SECT-PATT', '#6b7480'),
  beyond: L('sect-beyond', 'A-SECT-BYND', '#94a3b8'),
  elev: L('elev', 'A-ELEV-OTLN', '#e7edf4', 'CONTINUOUS', 2),
  elevFine: L('elev-fine', 'A-ELEV-FINE', '#94a3b8'),
  ground: L('ground', 'A-ELEV-GRND', '#a3e635', 'CONTINUOUS', 2),
  roof: L('roof', 'A-ROOF', '#e7edf4'),
  roofFine: L('roof-fine', 'A-ROOF-FALL', '#7dd3fc'),
  sched: L('sched', 'A-ANNO-SCHD', '#e7edf4'),
  siteA: L('site-parcel', 'C-PROP-LINE', '#a3e635', 'CONTINUOUS', 2),
  siteB: L('site-balc', 'C-PROP-BALC', '#fbbf24', 'DASHED'),
  siteC: L('site-setb', 'C-PROP-SETB', '#f87171', 'DASHDOT'),
  siteBldg: L('site-bldg', 'C-BLDG-OTLN', '#e7edf4', 'CONTINUOUS', 2),
  siteGarden: L('site-garden', 'C-SITE-GRDN', '#4ade80'),
} as const;

export function sheetLayers() {
  return Object.values(SHEET_LAYERS).map((d) => ({ id: d.id, name: d.name, color: d.color, visible: true, locked: false, frozen: false, lineType: d.lineType ?? 'CONTINUOUS', lineWeight: d.lineWeight ?? 1 }));
}

// ─── entity translation + extents ───────────────────────────────────────────

const POINT_KEYS = ['start', 'end', 'center', 'position', 'textPoint'] as const;
const LIST_KEYS = ['vertices', 'boundaryVertices'] as const;

function translate(ents: CadEntity[], dx: number, dy: number) {
  const mv = (p: Point) => ({ x: p.x + dx, y: p.y + dy });
  for (const e of ents) {
    const g = e.geometry as unknown as Record<string, unknown>;
    for (const k of POINT_KEYS) if (g[k]) g[k] = mv(g[k] as Point);
    for (const k of LIST_KEYS) if (Array.isArray(g[k])) g[k] = (g[k] as Point[]).map(mv);
    if (Array.isArray(g.holes)) g.holes = (g.holes as Point[][]).map((h) => h.map(mv));
  }
}

function extents(ents: CadEntity[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (p: Point, r = 0) => { x0 = Math.min(x0, p.x - r); y0 = Math.min(y0, p.y - r); x1 = Math.max(x1, p.x + r); y1 = Math.max(y1, p.y + r); };
  for (const e of ents) {
    const g = e.geometry as unknown as Record<string, unknown>;
    const r = typeof g.radius === 'number' ? (g.radius as number) : 0;
    for (const k of POINT_KEYS) if (g[k]) add(g[k] as Point, k === 'center' ? r : 0);
    for (const k of LIST_KEYS) if (Array.isArray(g[k])) for (const p of g[k] as Point[]) add(p);
  }
  return Number.isFinite(x0) ? rect(x0, y0, x1, y1) : rect(0, 0, 0, 0);
}

// ─── cut positions ──────────────────────────────────────────────────────────

interface Cut { label: string; axis: 'h' | 'v'; at: number }

/** A-A runs along x (line y = const) through a stair flight; B-B along y through another stair / the core. */
export function sectionCuts(bm: BuildingModel): [Cut, Cut] {
  const ref = bm.levels[bm.levels.length - 1].model;
  const B = ref.building;
  const flight = (s: PlanStair) => (s.run === 'x' ? s.clear.y0 + s.flightWidthMm / 2 : s.clear.x0 + s.flightWidthMm / 2);
  const sx = ref.stairs.find((s) => s.run === 'x');
  const sy = ref.stairs.find((s) => s.run === 'y' && s !== sx);
  const midCore = (ref.core.x0 + ref.core.x1) / 2;
  const a: Cut = { label: 'A', axis: 'h', at: Math.round(sx ? flight(sx) : ref.stairs[0] ? (ref.stairs[0].clear.y0 + ref.stairs[0].clear.y1) / 2 : (B.y0 + B.y1) / 2) };
  const b: Cut = { label: 'B', axis: 'v', at: Math.round(sy ? flight(sy) : ref.stairs.find((s) => s !== sx) ? (ref.stairs.find((s) => s !== sx)!.clear.x0 + ref.stairs.find((s) => s !== sx)!.clear.x1) / 2 : midCore) };
  return [a, b];
}

// ─── sections ───────────────────────────────────────────────────────────────

function levelFor(bm: BuildingModel, f: number): PlanModel | undefined {
  return bm.levels.find((l) => l.floors.includes(f))?.model;
}

/** Floors present in the building, lowest first. */
function allFloors(bm: BuildingModel): number[] {
  return bm.levels.flatMap((l) => l.floors).sort((a, b) => a - b);
}

/** Section through the whole building on a cut line; horizontal = plan x (A-A) or plan y (B-B). */
function drawSection(b: Builder, bm: BuildingModel, cut: Cut, tr: boolean): void {
  const H = bm.storeyMm, slab = STRUCT.slabM * 1000;
  const floors = allFloors(bm);
  const top = Math.max(...floors) + 1;
  const ref = bm.levels[bm.levels.length - 1].model;
  const B = ref.building;
  const [lo, hi] = cut.axis === 'h' ? [B.x0, B.x1] : [B.y0, B.y1];
  const across = (r: Rect) => (cut.axis === 'h' ? r.y0 < cut.at && r.y1 > cut.at : r.x0 < cut.at && r.x1 > cut.at);
  const span = (r: Rect): [number, number] => (cut.axis === 'h' ? [r.x0, r.x1] : [r.y0, r.y1]);
  const solids: Rect[] = [];
  const holes: Rect[] = [];
  const glass: Array<[number, number, number]> = []; // [u, z0, z1]
  const zLow = floors[0] * H;
  // raft + roof slab + parapets
  solids.push(rect(lo - 300, zLow - STRUCT.foundationM * 1000, hi + 300, zLow));
  const zRoof = top * H;
  solids.push(rect(lo - 125, zRoof - slab, hi + 125, zRoof));
  const rg = roofGeom(bm);
  if (rg.kind === 'flat') solids.push(rect(lo - 125, zRoof, lo + 125, zRoof + STRUCT.parapetM * 1000), rect(hi - 125, zRoof, hi + 125, zRoof + STRUCT.parapetM * 1000));
  const roomsLbl: Array<{ u: number; z: number; text: string }> = [];
  for (const f of floors) {
    const m = levelFor(bm, f);
    if (!m) continue;
    const z = f * H;
    const zTop = (f + 1) * H - slab;
    const stairSpans = m.rooms.filter((r) => (r.kind === 'stair' || r.kind === 'fireStair') && across(r.rect)).map((r) => span(r.rect));
    const voidSpans = m.voids.filter(across).map(span);
    // floor slab (not on the lowest floor: the raft carries it), interrupted at stairs / voids
    if (f !== floors[0]) {
      const gaps = [...(f > floors[0] ? stairSpans : []), ...voidSpans].sort((a, c) => a[0] - c[0]);
      let u = lo - 125;
      for (const [g0, g1] of gaps) { if (g0 > u) solids.push(rect(u, z - slab, g0, z)); u = Math.max(u, g1); }
      if (u < hi + 125) solids.push(rect(u, z - slab, hi + 125, z));
    }
    // walls cut by the line
    for (const w of m.walls) {
      if (!across(w.rect)) continue;
      const [u0, u1] = span(w.rect);
      if (u1 - u0 > 600 && !(cut.axis === 'h' ? w.rect.y1 - w.rect.y0 > w.rect.x1 - w.rect.x0 : w.rect.x1 - w.rect.x0 > w.rect.y1 - w.rect.y0)) continue; // wall along the cut
      solids.push(rect(u0, z, u1, zTop));
      // openings in this wall that the line passes through
      const ops = m.openings.filter((o) => o.axis === (cut.axis === 'h' ? 'v' : 'h') && o.at > u0 && o.at < u1 && o.from < cut.at && o.to > cut.at);
      for (const o of ops) {
        if (o.kind === 'window') {
          const shop = o.rooms.some((id) => m.rooms.find((r) => r.id === id)?.kind === 'shop');
          const sill = shop ? 300 : OPENING_HEIGHTS.windowSillM * 1000;
          const head = shop ? OPENING_HEIGHTS.shopfrontHeadM * 1000 : OPENING_HEIGHTS.windowHeadM * 1000;
          holes.push(rect(u0 - 1, z + sill, u1 + 1, z + Math.min(head, zTop - z - 100)));
          glass.push([(u0 + u1) / 2, z + sill, z + Math.min(head, zTop - z - 100)]);
        } else {
          const head = o.kind === 'entrance' ? 2400 : OPENING_HEIGHTS.doorM * 1000;
          holes.push(rect(u0 - 1, z, u1 + 1, z + Math.min(head, zTop - z - 100)));
        }
      }
    }
    // stairs cut along their run: flight 1 stepped (cut), landing slab, flight 2 beyond
    for (const s of m.stairs) {
      const parallel = (cut.axis === 'h' && s.run === 'x' && cut.at > s.clear.y0 && cut.at < s.clear.y0 + s.flightWidthMm)
        || (cut.axis === 'v' && s.run === 'y' && cut.at > s.clear.x0 && cut.at < s.clear.x0 + s.flightWidthMm);
      if (!parallel) continue;
      const len = s.run === 'x' ? s.clear.x1 - s.clear.x0 : s.clear.y1 - s.clear.y0;
      const c0 = s.run === 'x' ? s.clear.x0 : s.clear.y0;
      const U = (sv: number) => c0 + (s.landingAt === 'low' ? sv : len - sv);
      const treads = Math.ceil(s.risers / 2) - 1;
      const sTop = len - s.flightWidthMm, sStart = sTop - treads * s.goingMm;
      const n1 = Math.ceil(s.risers / 2);
      const pts: Point[] = [{ x: U(sStart), y: z }];
      for (let i = 0; i < n1; i++) {
        const zz = z + (i + 1) * s.riserMm;
        pts.push({ x: U(sStart + i * s.goingMm), y: zz });
        if (i < n1 - 1) pts.push({ x: U(sStart + (i + 1) * s.goingMm), y: zz });
      }
      b.poly(SHEET_LAYERS.cut, pts, false);
      const zl = z + n1 * s.riserMm;
      const la = U(sTop), lb = U(len);
      solids.push(rect(Math.min(la, lb), zl - 180, Math.max(la, lb), zl));
      b.line(SHEET_LAYERS.beyond, { x: U(sTop), y: zl }, { x: U(sStart), y: (f + 1) * H });
    }
    // room names on the cut
    for (const r of m.rooms) {
      if (!r.labelled || !across(r.rect) || r.kind === 'shaft') continue;
      const [u0, u1] = span(r.rect);
      if (u1 - u0 < 1800) continue;
      roomsLbl.push({ u: (u0 + u1) / 2, z: z + 1300, text: tr ? r.label.tr : r.label.en });
    }
  }
  // core overruns above the roof (stair tower / lift machine room)
  const topModel = levelFor(bm, top - 1) ?? ref;
  const cores = topModel.rooms.filter((r) => (r.kind === 'stair' || r.kind === 'fireStair' || r.kind === 'lift') && across(r.rect)).map((r) => span(r.rect));
  for (const [u0, u1] of rg.kind === 'flat' ? mergeSpans(cores) : []) {
    const zt = zRoof + 3000;
    solids.push(rect(u0 - 125, zRoof, u0 + 125, zt), rect(u1 - 125, zRoof, u1 + 125, zt), rect(u0 - 125, zt - slab, u1 + 125, zt));
  }
  const o = wallOutline(solids, holes);
  for (const r of o.regions) b.hatchRegion(SHEET_LAYERS.cutFill, r.outer, r.holes, 'SOLID');
  for (const s of o.segments) b.line(SHEET_LAYERS.cut, s.a, s.b);
  for (const [u, z0, z1] of glass) {
    b.line(SHEET_LAYERS.beyond, { x: u - 40, y: z0 }, { x: u - 40, y: z1 });
    b.line(SHEET_LAYERS.beyond, { x: u + 40, y: z0 }, { x: u + 40, y: z1 });
  }
  for (const l of roomsLbl) b.text(ARCH_LAYERS.area, { x: l.u, y: l.z }, l.text, 200, 'center', true);
  if (rg.kind !== 'flat') {
    const along = (cut.axis === 'h') === rg.ridgeAlongX;
    const pts = roofProfile(rg, lo - 125, hi + 125, zRoof, along, true);
    b.poly(SHEET_LAYERS.cut, pts, true);
    // tile / sheet line 150 mm inside the top edges
    b.poly(SHEET_LAYERS.beyond, pts.map((p) => ({ x: p.x, y: p.y > zRoof + 1 ? p.y - 150 : p.y + 150 })), true);
    const n = tr ? ROOF_NOTE[rg.kind].tr : ROOF_NOTE[rg.kind].en;
    b.text(ARCH_LAYERS.area, { x: (lo + hi) / 2, y: zRoof + rg.rise + 700 }, n, 200, 'center', true);
  }
  // ground line
  b.line(SHEET_LAYERS.ground, { x: lo - 4000, y: -150 }, { x: lo - 125, y: -150 });
  b.line(SHEET_LAYERS.ground, { x: hi + 125, y: -150 }, { x: hi + 4000, y: -150 });
  drawLevelScale(b, bm, lo - 2600, hi + 1800, floors, top, tr, true);
}

/** Level marks on the left, storey dimension chain on the right. */
function drawLevelScale(b: Builder, bm: BuildingModel, xL: number, xR: number, floors: number[], top: number, tr: boolean, withNames: boolean) {
  const H = bm.storeyMm;
  const zs = [...floors.map((f) => f * H), top * H];
  floors.forEach((f) => {
    const z = f * H;
    b.poly(ARCH_LAYERS.levl, [{ x: xL - 160, y: z + 280 }, { x: xL + 160, y: z + 280 }, { x: xL, y: z }], true);
    b.line(ARCH_LAYERS.levl, { x: xL - 900, y: z }, { x: xL + 500, y: z });
    b.text(ARCH_LAYERS.levl, { x: xL - 200, y: z + 380 }, levelText(z), 180, 'right', true);
    if (withNames) b.text(ARCH_LAYERS.levl, { x: xL - 200, y: z - 300 }, floorName(f, tr).toLocaleUpperCase(tr ? 'tr' : 'en'), 150, 'right');
  });
  const zr = top * H;
  b.poly(ARCH_LAYERS.levl, [{ x: xL - 160, y: zr + 280 }, { x: xL + 160, y: zr + 280 }, { x: xL, y: zr }], true);
  b.text(ARCH_LAYERS.levl, { x: xL - 200, y: zr + 380 }, `${levelText(zr)} ${tr ? 'ÇATI' : 'ROOF'}`, 180, 'right', true);
  for (let i = 0; i < zs.length - 1; i++) b.dim({ x: xR, y: zs[i] }, { x: xR, y: zs[i + 1] }, -900, zs[i + 1] - zs[i]);
  b.dim({ x: xR, y: zs[0] }, { x: xR, y: zs[zs.length - 1] }, -2200, zs[zs.length - 1] - zs[0]);
}

function mergeSpans(sp: Array<[number, number]>): Array<[number, number]> {
  const s = [...sp].sort((a, b) => a[0] - b[0]);
  const out: Array<[number, number]> = [];
  for (const [a, c] of s) {
    const last = out[out.length - 1];
    if (last && a <= last[1] + 1) last[1] = Math.max(last[1], c);
    else out.push([a, c]);
  }
  return out;
}

// ─── elevations ─────────────────────────────────────────────────────────────

type Facade = 'y0' | 'y1' | 'x0' | 'x1';
export const FACADE_NAMES: Record<Facade, { tr: string; en: string }> = {
  y0: { tr: 'GÜNEY GÖRÜNÜŞ', en: 'SOUTH ELEVATION' },
  y1: { tr: 'KUZEY GÖRÜNÜŞ', en: 'NORTH ELEVATION' },
  x1: { tr: 'DOĞU GÖRÜNÜŞ', en: 'EAST ELEVATION' },
  x0: { tr: 'BATI GÖRÜNÜŞ', en: 'WEST ELEVATION' },
};

function drawElevation(b: Builder, bm: BuildingModel, side: Facade, tr: boolean) {
  const H = bm.storeyMm;
  const floors = allFloors(bm).filter((f) => f >= 0);
  const top = Math.max(...floors) + 1;
  const ref = bm.levels[bm.levels.length - 1].model;
  const B = ref.building;
  const horiz = side === 'y0' || side === 'y1';
  const [lo, hi] = horiz ? [B.x0, B.x1] : [B.y0, B.y1];
  // viewer looking at the facade: left → right
  const U = (v: number) => (side === 'y0' || side === 'x1' ? v : lo + hi - v);
  const sp = (a: number, c: number): [number, number] => { const p = U(a), q = U(c); return [Math.min(p, q), Math.max(p, q)]; };
  const zRoof = top * H;
  const rg = roofGeom(bm);
  const sil: Rect[] = [rect(lo - 125, -150, hi + 125, zRoof + (rg.kind === 'flat' ? STRUCT.parapetM * 1000 : 0))];
  const topModel = levelFor(bm, top - 1) ?? ref;
  const cores = topModel.rooms.filter((r) => r.kind === 'stair' || r.kind === 'fireStair' || r.kind === 'lift').map((r) => (horiz ? sp(r.rect.x0, r.rect.x1) : sp(r.rect.y0, r.rect.y1)));
  if (rg.kind === 'flat') for (const [u0, u1] of mergeSpans(cores)) sil.push(rect(u0 - 125, zRoof, u1 + 125, zRoof + 3000));
  for (const s of wallOutline(sil, []).segments) b.line(SHEET_LAYERS.elev, s.a, s.b);
  if (rg.kind !== 'flat') {
    // the mono-pitch rises toward +y / +x in plan; on the sheet that is the right side when U keeps the order
    b.poly(SHEET_LAYERS.elev, roofProfile(rg, lo - 125, hi + 125, zRoof, horiz === rg.ridgeAlongX, U(hi) > U(lo)), true);
  }
  // slab bands + parapet coping line
  for (const f of floors) if (f > 0) b.line(SHEET_LAYERS.elevFine, { x: lo - 125, y: f * H - 100 }, { x: hi + 125, y: f * H - 100 });
  if (rg.kind === 'flat') b.line(SHEET_LAYERS.elevFine, { x: lo - 125, y: zRoof }, { x: hi + 125, y: zRoof });
  // openings on this facade
  const at = side === 'y0' ? B.y0 : side === 'y1' ? B.y1 : side === 'x0' ? B.x0 : B.x1;
  const axis = horiz ? 'h' : 'v';
  for (const f of floors) {
    const m = levelFor(bm, f);
    if (!m) continue;
    const z = f * H;
    const zTop = (f + 1) * H - STRUCT.slabM * 1000 - 100;
    for (const o of m.openings) {
      if (o.axis !== axis || Math.abs(o.at - at) > 1 || !o.rooms.includes('outside')) continue;
      const [u0, u1] = sp(o.from, o.to);
      if (o.kind === 'window') {
        const shop = o.rooms.some((id) => m.rooms.find((r) => r.id === id)?.kind === 'shop');
        const sill = shop ? 300 : OPENING_HEIGHTS.windowSillM * 1000;
        const head = Math.min(zTop - z, (shop ? OPENING_HEIGHTS.shopfrontHeadM : OPENING_HEIGHTS.windowHeadM) * 1000);
        b.rect(SHEET_LAYERS.elevFine, rect(u0, z + sill, u1, z + head));
        if (u1 - u0 > 900) b.line(SHEET_LAYERS.elevFine, { x: (u0 + u1) / 2, y: z + sill }, { x: (u0 + u1) / 2, y: z + head });
      } else if (o.kind !== 'opening') {
        const head = Math.min(zTop - z, o.kind === 'entrance' ? 2400 : OPENING_HEIGHTS.doorM * 1000);
        b.rect(SHEET_LAYERS.elevFine, rect(u0, z, u1, z + head));
        b.line(SHEET_LAYERS.elevFine, { x: (u0 + u1) / 2, y: z }, { x: (u0 + u1) / 2, y: z + head });
      }
    }
    // balconies on this facade: railing band
    for (const bal of m.balconies) {
      if (bal.side !== side) continue;
      const [u0, u1] = horiz ? sp(bal.rect.x0, bal.rect.x1) : sp(bal.rect.y0, bal.rect.y1);
      b.rect(SHEET_LAYERS.elev, rect(u0, z - 200, u1, z + 1000));
    }
  }
  b.line(SHEET_LAYERS.ground, { x: lo - 4000, y: -150 }, { x: hi + 4000, y: -150 });
  drawLevelScale(b, bm, lo - 2600, hi + 1800, floors, top, tr, false);
}

// ─── roof plan ──────────────────────────────────────────────────────────────

function drawRoof(b: Builder, bm: BuildingModel, tr: boolean) {
  const ref = bm.levels[bm.levels.length - 1].model;
  const B = ref.building;
  const R = SHEET_LAYERS.roof, F = SHEET_LAYERS.roofFine;
  const rg = roofGeom(bm);
  if (rg.kind !== 'flat') return drawPitchedRoof(b, bm, rg, tr);
  b.rect(R, rect(B.x0 - 125, B.y0 - 125, B.x1 + 125, B.y1 + 125));
  b.rect(R, rect(B.x0 + 125, B.y0 + 125, B.x1 - 125, B.y1 - 125));
  // core overruns (stair towers, lift machine rooms) with their own small roofs
  const cores = ref.rooms.filter((r) => r.kind === 'stair' || r.kind === 'fireStair' || r.kind === 'lift');
  const boxes: Rect[] = [];
  for (const c of cores) {
    const hit = boxes.findIndex((x) => x.x0 <= c.rect.x1 + 1 && x.x1 >= c.rect.x0 - 1 && x.y0 <= c.rect.y1 + 1 && x.y1 >= c.rect.y0 - 1);
    if (hit >= 0) boxes[hit] = bbox([boxes[hit], c.rect]);
    else boxes.push({ ...c.rect });
  }
  for (const x of boxes) {
    b.rect(R, rect(x.x0 - 125, x.y0 - 125, x.x1 + 125, x.y1 + 125));
    b.hatch(F, rect(x.x0 - 125, x.y0 - 125, x.x1 + 125, x.y1 + 125), 'ANSI31', 30);
    b.text(ARCH_LAYERS.area, { x: (x.x0 + x.x1) / 2, y: x.y1 + 350 }, tr ? 'MERDİVEN / ASANSÖR KULESİ +3.00' : 'STAIR / LIFT OVERRUN +3.00', 170, 'center', true);
  }
  for (const v of ref.voids) {
    b.rect(ARCH_LAYERS.ovhd, v);
    b.line(ARCH_LAYERS.ovhd, { x: v.x0, y: v.y0 }, { x: v.x1, y: v.y1 });
    b.line(ARCH_LAYERS.ovhd, { x: v.x0, y: v.y1 }, { x: v.x1, y: v.y0 });
    b.text(ARCH_LAYERS.area, { x: (v.x0 + v.x1) / 2, y: v.y0 - 450 }, tr ? 'ÇATI AYDINLATMASI (ATRİUM)' : 'ROOFLIGHT (ATRIUM)', 200, 'center', true);
  }
  for (const s of ref.shafts) b.rect(R, s.rect);
  // drains every ≤ 15 m along both long parapets, falls of 2 % from the ridge on the centre line
  const W = B.x1 - B.x0, D = B.y1 - B.y0;
  const along = W >= D;
  const len = along ? W : D;
  const n = Math.max(2, Math.ceil(len / 15000) + 1);
  for (let i = 0; i < n; i++) {
    const t = (along ? B.x0 : B.y0) + 1000 + ((len - 2000) * i) / (n - 1);
    for (const edge of [0, 1]) {
      const p = along ? { x: t, y: edge ? B.y1 - 500 : B.y0 + 500 } : { x: edge ? B.x1 - 500 : B.x0 + 500, y: t };
      b.circle(F, p, 120);
      b.text(F, { x: p.x + 220, y: p.y - 60 }, tr ? 'YS' : 'RWP', 120, 'left', true);
      const mid = along ? { x: t, y: (B.y0 + B.y1) / 2 } : { x: (B.x0 + B.x1) / 2, y: t };
      const q = { x: (mid.x + p.x) / 2, y: (mid.y + p.y) / 2 };
      const a0 = { x: mid.x + (q.x - mid.x) * 0.3, y: mid.y + (q.y - mid.y) * 0.3 };
      b.line(F, a0, q);
      const dx = Math.sign(q.x - a0.x), dy = Math.sign(q.y - a0.y);
      b.poly(F, [{ x: q.x - dx * 250 - dy * 120, y: q.y - dy * 250 - dx * 120 }, q, { x: q.x - dx * 250 + dy * 120, y: q.y - dy * 250 + dx * 120 }], false);
      if (i % 2 === 0) b.text(F, { x: q.x + 200, y: q.y + 100 }, '%2', 140, 'left');
    }
  }
  if (along) b.line(F, { x: B.x0 + 125, y: (B.y0 + B.y1) / 2 }, { x: B.x1 - 125, y: (B.y0 + B.y1) / 2 });
  else b.line(F, { x: (B.x0 + B.x1) / 2, y: B.y0 + 125 }, { x: (B.x0 + B.x1) / 2, y: B.y1 - 125 });
  b.text(ARCH_LAYERS.area, { x: (B.x0 + B.x1) / 2, y: B.y0 + 1200 }, tr ? 'TERAS ÇATI — su yalıtımı + ısı yalıtımı, eğim %2' : 'FLAT ROOF — waterproofing + insulation, 2 % falls', 220, 'center', true);
  // grid + overall dims
  for (const ax of ref.grid.x) b.line(ARCH_LAYERS.grid, { x: ax.value, y: B.y0 - 2500 }, { x: ax.value, y: B.y1 + 1500 });
  for (const ax of ref.grid.y) b.line(ARCH_LAYERS.grid, { x: B.x0 - 2500, y: ax.value }, { x: B.x1 + 1500, y: ax.value });
  for (const ax of ref.grid.x) { b.circle(ARCH_LAYERS.gridTag, { x: ax.value, y: B.y0 - 2950 }, 450); b.text(ARCH_LAYERS.gridTag, { x: ax.value, y: B.y0 - 3100 }, ax.label, 400, 'center', true); }
  for (const ax of ref.grid.y) { b.circle(ARCH_LAYERS.gridTag, { x: B.x0 - 2950, y: ax.value }, 450); b.text(ARCH_LAYERS.gridTag, { x: B.x0 - 2950, y: ax.value - 150 }, ax.label, 400, 'center', true); }
  b.dim({ x: B.x0, y: B.y1 }, { x: B.x1, y: B.y1 }, 1200, W);
  b.dim({ x: B.x1, y: B.y0 }, { x: B.x1, y: B.y1 }, -1200, D);
}

function roofGrid(b: Builder, ref: PlanModel, off: number) {
  const B = ref.building;
  for (const ax of ref.grid.x) b.line(ARCH_LAYERS.grid, { x: ax.value, y: B.y0 - 2500 - off }, { x: ax.value, y: B.y1 + 1500 + off });
  for (const ax of ref.grid.y) b.line(ARCH_LAYERS.grid, { x: B.x0 - 2500 - off, y: ax.value }, { x: B.x1 + 1500 + off, y: ax.value });
  for (const ax of ref.grid.x) { b.circle(ARCH_LAYERS.gridTag, { x: ax.value, y: B.y0 - 2950 - off }, 450); b.text(ARCH_LAYERS.gridTag, { x: ax.value, y: B.y0 - 3100 - off }, ax.label, 400, 'center', true); }
  for (const ax of ref.grid.y) { b.circle(ARCH_LAYERS.gridTag, { x: B.x0 - 2950 - off, y: ax.value }, 450); b.text(ARCH_LAYERS.gridTag, { x: B.x0 - 2950 - off, y: ax.value - 150 }, ax.label, 400, 'center', true); }
}

/** Pitched roof plan: eaves, wall line below (dashed), ridge / hips, falls, gutters + downpipes. */
function drawPitchedRoof(b: Builder, bm: BuildingModel, rg: RoofGeom, tr: boolean) {
  const ref = bm.levels[bm.levels.length - 1].model;
  const B = ref.building;
  const R = SHEET_LAYERS.roof, F = SHEET_LAYERS.roofFine;
  const e = rect(B.x0 - 125 - EAVE_MM, B.y0 - 125 - EAVE_MM, B.x1 + 125 + EAVE_MM, B.y1 + 125 + EAVE_MM);
  b.rect(R, e);
  b.rect(ARCH_LAYERS.ovhd, rect(B.x0 - 125, B.y0 - 125, B.x1 + 125, B.y1 + 125));
  const cx = (e.x0 + e.x1) / 2, cy = (e.y0 + e.y1) / 2;
  const half = rg.ridgeAlongX ? (e.y1 - e.y0) / 2 : (e.x1 - e.x0) / 2;
  const arrow = (from: Point, to: Point, label: string) => {
    b.line(F, from, to);
    const len = Math.hypot(to.x - from.x, to.y - from.y) || 1;
    const ux = (to.x - from.x) / len, uy = (to.y - from.y) / len;
    b.poly(F, [{ x: to.x - ux * 250 - uy * 120, y: to.y - uy * 250 + ux * 120 }, to, { x: to.x - ux * 250 + uy * 120, y: to.y - uy * 250 - ux * 120 }], false);
    b.text(F, { x: (from.x + to.x) / 2 + 250, y: (from.y + to.y) / 2 }, label, 160, 'left');
  };
  const pct = `%${Math.round(ROOF_PITCH[rg.kind as Exclude<RoofType, 'flat'>] * 100)}`;
  if (rg.kind === 'shed') {
    // high edge on +y (ridge along x) or +x; falls toward the low eave
    for (const t of [0.25, 0.5, 0.75]) {
      if (rg.ridgeAlongX) arrow({ x: e.x0 + (e.x1 - e.x0) * t, y: e.y1 - 600 }, { x: e.x0 + (e.x1 - e.x0) * t, y: e.y0 + 600 }, pct);
      else arrow({ x: e.x1 - 600, y: e.y0 + (e.y1 - e.y0) * t }, { x: e.x0 + 600, y: e.y0 + (e.y1 - e.y0) * t }, pct);
    }
  } else {
    let r0: Point, r1: Point;
    if (rg.ridgeAlongX) {
      const inset = rg.kind === 'hip' ? Math.min(half, (e.x1 - e.x0) / 2) : 0;
      r0 = { x: e.x0 + inset, y: cy }; r1 = { x: e.x1 - inset, y: cy };
    } else {
      const inset = rg.kind === 'hip' ? Math.min(half, (e.y1 - e.y0) / 2) : 0;
      r0 = { x: cx, y: e.y0 + inset }; r1 = { x: cx, y: e.y1 - inset };
    }
    b.line(R, r0, r1);
    if (rg.kind === 'hip') {
      const lo = rg.ridgeAlongX ? [{ x: e.x0, y: e.y0 }, { x: e.x0, y: e.y1 }] : [{ x: e.x0, y: e.y0 }, { x: e.x1, y: e.y0 }];
      const hi = rg.ridgeAlongX ? [{ x: e.x1, y: e.y0 }, { x: e.x1, y: e.y1 }] : [{ x: e.x0, y: e.y1 }, { x: e.x1, y: e.y1 }];
      for (const p of lo) b.line(R, p, r0);
      for (const p of hi) b.line(R, p, r1);
    }
    for (const t of [0.3, 0.7]) {
      if (rg.ridgeAlongX) {
        const x = e.x0 + (e.x1 - e.x0) * t;
        arrow({ x, y: cy - 500 }, { x, y: e.y0 + 700 }, pct);
        arrow({ x, y: cy + 500 }, { x, y: e.y1 - 700 }, pct);
      } else {
        const y = e.y0 + (e.y1 - e.y0) * t;
        arrow({ x: cx - 500, y }, { x: e.x0 + 700, y }, pct);
        arrow({ x: cx + 500, y }, { x: e.x1 - 700, y }, pct);
      }
    }
  }
  // eaves gutters + downpipes at the corners
  for (const p of [{ x: e.x0 + 300, y: e.y0 + 300 }, { x: e.x1 - 300, y: e.y0 + 300 }, { x: e.x0 + 300, y: e.y1 - 300 }, { x: e.x1 - 300, y: e.y1 - 300 }]) {
    b.circle(F, p, 120);
    b.text(F, { x: p.x + (p.x < cx ? 220 : -220), y: p.y + (p.y < cy ? 250 : -400) }, tr ? 'YS' : 'RWP', 120, p.x < cx ? 'left' : 'right', true);
  }
  b.rect(F, rect(e.x0 + 150, e.y0 + 150, e.x1 - 150, e.y1 - 150));
  for (const v of ref.voids) {
    b.rect(ARCH_LAYERS.ovhd, v);
    b.text(ARCH_LAYERS.area, { x: (v.x0 + v.x1) / 2, y: v.y0 - 450 }, tr ? 'ÇATI AYDINLATMASI (ATRİUM)' : 'ROOFLIGHT (ATRIUM)', 200, 'center', true);
  }
  const note = tr ? ROOF_NOTE[rg.kind as Exclude<RoofType, 'flat'>].tr : ROOF_NOTE[rg.kind as Exclude<RoofType, 'flat'>].en;
  b.text(ARCH_LAYERS.area, { x: cx, y: e.y0 + 1300 }, note, 220, 'center', true);
  b.text(ARCH_LAYERS.area, { x: cx, y: e.y0 + 900 }, tr ? `mahya +${(rg.rise / 1000).toFixed(2)} m (son kat döşemesinden)` : `ridge +${(rg.rise / 1000).toFixed(2)} m above the top slab`, 170, 'center');
  roofGrid(b, ref, EAVE_MM);
  b.dim({ x: e.x0, y: e.y1 }, { x: e.x1, y: e.y1 }, 1200, e.x1 - e.x0);
  b.dim({ x: e.x1, y: e.y0 }, { x: e.x1, y: e.y1 }, -1200, e.y1 - e.y0);
}

// ─── schedules ──────────────────────────────────────────────────────────────

function drawTable(b: Builder, at: Point, title: string, headers: string[], widths: number[], rows: string[][], bold: Set<number> = new Set()) {
  const S = SHEET_LAYERS.sched;
  const rh = 520, W = widths.reduce((s, w) => s + w, 0);
  const n = rows.length + 1;
  b.text(S, { x: at.x, y: at.y + 300 }, title, 320, 'left', true);
  b.rect(S, rect(at.x, at.y - n * rh, at.x + W, at.y));
  for (let i = 1; i < n; i++) b.line(S, { x: at.x, y: at.y - i * rh }, { x: at.x + W, y: at.y - i * rh });
  let x = at.x;
  for (let c = 0; c < widths.length - 1; c++) { x += widths[c]; b.line(S, { x, y: at.y }, { x, y: at.y - n * rh }); }
  const cell = (r: number, cells: string[], isBold: boolean) => {
    let cx = at.x;
    cells.forEach((t, c) => {
      const numeric = c > 0 && /^[\d.,×\s—-]+$/.test(t);
      b.text(S, { x: numeric ? cx + widths[c] - 120 : cx + 120, y: at.y - (r + 1) * rh + 160 }, t, 180, numeric ? 'right' : 'left', isBold);
      cx += widths[c];
    });
  };
  cell(0, headers, true);
  rows.forEach((r, i) => cell(i + 1, r, bold.has(i)));
}

function roomSchedule(bm: BuildingModel, tr: boolean): { rows: string[][]; bold: Set<number>; totals: { net: number; gross: number } } {
  const rows: string[][] = [];
  const bold = new Set<number>();
  let netAll = 0, grossAll = 0;
  for (const l of bm.levels) {
    const m = l.model;
    const n = l.floors.length;
    const groups = new Map<string, { name: string; count: number; area: number }>();
    const spaceArea = new Map<string, number>();
    for (const r of m.rooms) spaceArea.set(r.spaceId, (spaceArea.get(r.spaceId) ?? 0) + r.netAreaM2);
    for (const r of m.rooms) {
      if (!r.labelled) continue;
      const name = tr ? r.label.tr : r.label.en;
      const g = groups.get(name) ?? { name, count: 0, area: 0 };
      g.count += 1;
      g.area += spaceArea.get(r.spaceId) ?? r.netAreaM2;
      groups.set(name, g);
    }
    const floorsTxt = l.floors.length === 1 ? floorName(l.floors[0], tr) : `${floorName(l.floors[0], tr)} – ${floorName(l.floors[l.floors.length - 1], tr)}`;
    let net = 0;
    for (const g of [...groups.values()].sort((a, c) => c.area - a.area)) {
      rows.push([floorsTxt, g.name, String(g.count * n), (g.area / g.count).toFixed(2), (g.area * n).toFixed(2)]);
      net += g.area * n;
    }
    const gross = ((m.building.x1 - m.building.x0 + 250) * (m.building.y1 - m.building.y0 + 250)) / 1e6 * n + m.balconies.reduce((s, x) => s + x.areaM2, 0) * n;
    bold.add(rows.length);
    rows.push([floorsTxt, tr ? `TOPLAM NET / BRÜT (${n} kat)` : `NET / GROSS (${n} floor(s))`, '', net.toFixed(2), gross.toFixed(2)]);
    netAll += net;
    grossAll += gross;
  }
  bold.add(rows.length);
  rows.push(['', tr ? 'YAPI TOPLAMI NET / BRÜT' : 'BUILDING TOTAL NET / GROSS', '', netAll.toFixed(2), grossAll.toFixed(2)]);
  return { rows, bold, totals: { net: netAll, gross: grossAll } };
}

const KIND_NAMES: Record<PlanOpening['kind'], { tr: string; en: string }> = {
  door: { tr: 'İç kapı', en: 'Door' },
  entrance: { tr: 'Giriş / dış kapı', en: 'Entrance door' },
  fireDoor: { tr: 'Yangın kapısı', en: 'Fire door' },
  balconyDoor: { tr: 'Balkon kapısı', en: 'Balcony door' },
  liftDoor: { tr: 'Asansör kapısı', en: 'Lift door' },
  opening: { tr: 'Boşluk', en: 'Opening' },
  window: { tr: 'Pencere', en: 'Window' },
};

// ─── the set ────────────────────────────────────────────────────────────────

export interface SheetSet {
  entities: CadEntity[];
  sheets: SheetInfo[];
  cuts: [Cut, Cut];
}

/** Draws every sheet of the building and arranges them in rows (plans · sections · elevations · schedules). */
/**
 * Site plan: parcel (a), balcony line (b), setback line (c), the building footprint placed by
 * site.ts, courtyard / garden, TAKS / KAKS. Without contours: footprint + "ARSA TANIMLANMADI".
 */
function drawSite(b: Builder, bm: BuildingModel, tr: boolean): Rect {
  const S = bm.site;
  const poly = (layer: ArchLayerDef, pts: Array<{ x: number; y: number }>) => b.poly(layer, pts, true);
  for (const r of S.footprint) { b.rect(SHEET_LAYERS.siteBldg, r); b.hatch(SHEET_LAYERS.siteBldg, r, 'ANSI31', 60); }
  const fb = bbox(S.footprint);
  const ground = bm.levels.find((l) => l.floors.includes(0))?.model ?? bm.levels[0].model;
  const court = ground.site?.courtyard;
  if (court) {
    const c = rect(court.x0 + S.offset.x, court.y0 + S.offset.y, court.x1 + S.offset.x, court.y1 + S.offset.y);
    b.hatch(SHEET_LAYERS.siteGarden, c, 'CROSS', 400);
    b.text(SHEET_LAYERS.siteGarden, { x: (c.x0 + c.x1) / 2, y: (c.y0 + c.y1) / 2 }, tr ? 'AVLU / BAHÇE' : 'COURTYARD / GARDEN', 900, 'center', true);
  }
  for (const a of ground.site?.annexes ?? []) {
    const r = a.hall;
    b.text(SHEET_LAYERS.siteBldg, { x: (r.x0 + r.x1) / 2 + S.offset.x, y: (r.y0 + r.y1) / 2 + S.offset.y }, a.kind === 'gym' ? (tr ? 'SPOR SALONU' : 'SPORTS HALL') : a.kind === 'cafeteria' ? (tr ? 'YEMEKHANE' : 'CAFETERIA') : tr ? 'KONFERANS S.' : 'AUDITORIUM', 700, 'center', true);
  }
  const lines: string[] = [];
  let box = fb;
  if (S.defined && S.parcel) {
    poly(SHEET_LAYERS.siteA, S.parcel);
    if (S.withBalconies) poly(SHEET_LAYERS.siteB, S.withBalconies);
    if (S.noBalconies) poly(SHEET_LAYERS.siteC, S.noBalconies);
    const pb = bbox([rect(Math.min(...S.parcel.map((p) => p.x)), Math.min(...S.parcel.map((p) => p.y)), Math.max(...S.parcel.map((p) => p.x)), Math.max(...S.parcel.map((p) => p.y))), fb]);
    box = pb;
    // garden label between the building and the rear of the parcel
    if (pb.y1 - fb.y1 > 6000) b.text(SHEET_LAYERS.siteGarden, { x: (fb.x0 + fb.x1) / 2, y: (fb.y1 + pb.y1) / 2 }, tr ? 'BAHÇE' : 'GARDEN', 900, 'center', true);
    lines.push(
      tr ? `a  ARSA SINIRI   ${S.parcelM2.toFixed(1)} m²` : `a  PARCEL   ${S.parcelM2.toFixed(1)} m²`,
      tr ? 'b  ÇIKMA SINIRI (balkon dahil)' : 'b  PROJECTION LINE (incl. balconies)',
      tr ? 'c  YAPI YAKLAŞMA SINIRI (balkonsuz)' : 'c  SETBACK LINE (walls)',
      `TAKS ${S.taks.toFixed(2)}   KAKS ${S.kaks.toFixed(2)}`,
      tr ? `taban ${S.footprintM2.toFixed(1)} m² · toplam brüt ${S.grossM2.toFixed(1)} m²` : `footprint ${S.footprintM2.toFixed(1)} m² · gross ${S.grossM2.toFixed(1)} m²`,
    );
    if (!S.fits) lines.push(tr ? 'UYARI: yapı c konturuna sığmıyor' : 'WARNING: the building does not fit contour c');
    if (!S.balconiesFit) lines.push(tr ? 'UYARI: balkon b konturunu aşıyor' : 'WARNING: a balcony crosses contour b');
  } else {
    lines.push(tr ? 'ARSA TANIMLANMADI' : 'NO SITE DEFINED', tr ? `taban ${S.footprintM2.toFixed(1)} m² · toplam brüt ${S.grossM2.toFixed(1)} m²` : `footprint ${S.footprintM2.toFixed(1)} m² · gross ${S.grossM2.toFixed(1)} m²`);
  }
  lines.forEach((t, i) => b.text(SHEET_LAYERS.sched, { x: box.x0, y: box.y0 - 2400 - i * 1100 }, t, 600, 'left', i === 0));
  return bbox([box, rect(box.x0, box.y0 - 2400 - lines.length * 1100, box.x1, box.y0)]);
}

export function drawBuildingSet(bm: BuildingModel, opts: SheetSetOptions = {}): SheetSet {
  const lang = opts.lang ?? 'tr';
  const tr = lang === 'tr';
  const prefix = opts.idPrefix ?? 'arch';
  const p = bm.program;
  const cuts = sectionCuts(bm);
  const sheets: SheetInfo[] = [];
  const entities: CadEntity[] = [];
  const GAP = 9000;
  let rowY = 0; // top of the current row
  let row: Array<{ ents: CadEntity[]; box: Rect; info: Omit<SheetInfo, 'box'> }> = [];
  const flush = () => {
    if (!row.length) return;
    const h = Math.max(...row.map((s) => s.box.y1 - s.box.y0));
    let x = 0;
    for (const s of row) {
      const dx = x - s.box.x0, dy = rowY - s.box.y1;
      translate(s.ents, dx, dy);
      entities.push(...s.ents);
      sheets.push({ ...s.info, box: rect(s.box.x0 + dx, s.box.y0 + dy, s.box.x1 + dx, s.box.y1 + dy) });
      x += s.box.x1 - s.box.x0 + GAP;
    }
    rowY -= h + GAP * 1.5;
    row = [];
  };
  const add = (key: string, kind: SheetInfo['kind'], title: string, draw: (b: Builder) => Rect | void, caption = true) => {
    const b = new Builder(`${prefix}-${key}`);
    const box0 = draw(b);
    if (caption) {
      const e = extents(b.out);
      b.text(ARCH_LAYERS.ttlb, { x: (e.x0 + e.x1) / 2, y: e.y0 - 1200 }, `${title}   1:100`, 450, 'center', true);
      b.line(ARCH_LAYERS.ttlb, { x: (e.x0 + e.x1) / 2 - 4000, y: e.y0 - 1400 }, { x: (e.x0 + e.x1) / 2 + 4000, y: e.y0 - 1400 });
    }
    const e = extents(b.out);
    const box = box0 ? bbox([box0, e]) : e;
    row.push({ ents: b.out, box, info: { key, kind, title } });
  };

  // row 1: plans (+ roof)
  const perFloor = p.sheets === 'perFloor';
  for (const l of bm.levels) {
    const groups = perFloor ? l.floors.map((f) => [f]) : [l.floors];
    for (const fl of groups) {
      const title = perFloor && l.floors.length > 1
        ? (tr ? `${floorName(fl[0], true).toLocaleUpperCase('tr')} PLANI` : `${floorName(fl[0], false).toUpperCase()} PLAN`)
        : tr ? l.title.tr : l.title.en;
      add(`${l.key}-${fl[0]}`, 'plan', title, (b) => drawLevelSheet(b, l.model, {
        lang, title, floors: fl, floorNames: fl.map((f) => floorName(f, tr)), flatFloorNo: Math.max(1, fl[0]), storeyMm: bm.storeyMm,
        sections: [{ label: cuts[0].label, axis: 'h', at: cuts[0].at }, { label: cuts[1].label, axis: 'v', at: cuts[1].at }],
        checks: bm.checks.filter((c) => c.status === 'fail' && c.at && c.level === l.title.tr),
      }), false);
    }
  }
  add('roof', 'roof', tr ? 'ÇATI PLANI' : 'ROOF PLAN', (b) => drawRoof(b, bm, tr));
  add('site', 'site', tr ? 'VAZİYET PLANI' : 'SITE PLAN', (b) => drawSite(b, bm, tr));
  flush();
  // row 2: sections
  add('sec-a', 'section', tr ? 'KESİT A-A' : 'SECTION A-A', (b) => drawSection(b, bm, cuts[0], tr));
  add('sec-b', 'section', tr ? 'KESİT B-B' : 'SECTION B-B', (b) => drawSection(b, bm, cuts[1], tr));
  flush();
  // row 3: elevations
  const front = p.envelope?.front;
  for (const side of ['y0', 'x1', 'y1', 'x0'] as const) add(`elev-${side}`, 'elevation', (tr ? FACADE_NAMES[side].tr : FACADE_NAMES[side].en) + (front === side ? (tr ? ' (ÖN CEPHE)' : ' (FRONT)') : ''), (b) => drawElevation(b, bm, side, tr));
  flush();
  // row 4: schedules + set title block
  const rs = roomSchedule(bm, tr);
  add('sched-rooms', 'schedule', tr ? 'MAHAL LİSTESİ VE ALAN TABLOSU' : 'ROOM AND AREA SCHEDULE', (b) => drawTable(b, { x: 0, y: 0 },
    tr ? 'MAHAL LİSTESİ (net alanlar, m²)' : 'ROOM SCHEDULE (net areas, m²)',
    tr ? ['KAT', 'MAHAL', 'ADET', 'BİRİM m²', 'TOPLAM m²'] : ['LEVEL', 'ROOM', 'NO.', 'EACH m²', 'TOTAL m²'], [5200, 6200, 1400, 2200, 2600], rs.rows, rs.bold), false);
  add('sched-open', 'schedule', tr ? 'KAPI VE PENCERE LİSTESİ' : 'DOOR AND WINDOW SCHEDULE', (b) => drawTable(b, { x: 0, y: 0 },
    tr ? 'KAPI / PENCERE LİSTESİ' : 'DOOR / WINDOW SCHEDULE',
    tr ? ['KOD', 'TÜR', 'GEN × YÜK', 'DENİZLİK', 'ADET', 'AÇIKLAMA'] : ['CODE', 'TYPE', 'W × H', 'SILL', 'NO.', 'NOTE'], [1300, 3200, 2400, 1700, 1300, 9600],
    bm.openingTypes.map((t) => [t.code, tr ? KIND_NAMES[t.kind].tr : KIND_NAMES[t.kind].en, `${t.widthMm} × ${t.heightMm}`, t.sillMm ? String(t.sillMm) : '—', String(t.count), tr ? t.note.tr : t.note.en])), false);
  add('set-title', 'schedule', 'title', (b) => {
    drawTitleBlock(b, p, tr ? 'PAFTA LİSTESİ' : 'SHEET LIST', lang, { x: 0, y: 0 }, allFloors(bm).map((f) => floorName(f, tr)), 1);
  }, false);
  flush();
  // the set title block lists the sheets
  const list = new Builder(`${prefix}-list`);
  const tb = sheets.find((s) => s.key === 'set-title');
  if (tb) {
    sheets.filter((s) => s.key !== 'set-title').forEach((s, i) => list.text(SHEET_LAYERS.sched, { x: tb.box.x0, y: tb.box.y0 - 700 - i * 420 }, `${String(i + 1).padStart(2, '0')}  ${s.title}`, 200, 'left'));
    entities.push(...list.out);
  }
  return { entities, sheets: sheets.filter((s) => s.key !== 'set-title'), cuts };
}

