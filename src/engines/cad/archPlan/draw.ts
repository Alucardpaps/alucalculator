/**
 * AluCAD — plan model → editable 2D kernel entities (pure, no React).
 *
 * Drawing conventions after ISO 128 / ISO 7519 (architectural plans) and TS 88-20 / Neufert
 * symbols: envelope, partition and RC core walls on their own layers (each as the exact
 * outline of its wall union with one poché hatch per connected region), columns as solid
 * section, door leaves with 90° swing arcs and type tags, windows as sill + glass lines,
 * dog-leg stairs, lifts, escalators, service / pressurisation shafts, furniture and sanitary
 * fittings per room type, grid axes with bubbles, three-tier exterior chain dimensions
 * (openings · axes · overall), interior room dimensions, room names with net areas, level
 * markers, a north arrow and a title block. Layer names follow the AIA / ISO 13567 style
 * (A-WALL-EXT, A-WALL-INT, S-WALL, S-COLS, S-GRID, A-SHFT, A-FURN, A-SAN …). Entity colours are
 * drawing (ACI-like) colours; the canvas maps them to the active theme.
 */

import type { CadEntity, GeometryType, Layer, Point } from '@/cad/kernel/types';
import { TYPOLOGY_NAMES, type BuildingProgram } from './brief';
import { wallOutline, type Rect, rect, center, bbox } from './geometry';
import { CORE_KINDS, type PlanCheck, type PlanLift, type PlanModel, type PlanOpening, type PlanRoom, type PlanStair, type Side } from './model';
import { clearRect } from './planKit';

export interface ArchLayerDef {
  key: string;
  id: string;
  name: string;
  color: string;
  lineType?: string;
  lineWeight?: number;
}

const L = (key: string, name: string, color: string, lineType = 'CONTINUOUS', lineWeight = 1): ArchLayerDef => ({ key, id: `layer-arch-${key}`, name, color, lineType, lineWeight });

export const ARCH_LAYERS = {
  wallExt: L('wall-ext', 'A-WALL-EXT', '#e7edf4', 'CONTINUOUS', 2),
  wallInt: L('wall-int', 'A-WALL-INT', '#cbd5e1', 'CONTINUOUS', 1),
  wallFill: L('wall-patt', 'A-WALL-PATT', '#6b7480'),
  rcWall: L('rc-wall', 'S-WALL', '#f1f5f9', 'CONTINUOUS', 2),
  rcFill: L('rc-patt', 'S-WALL-PATT', '#94a3b8'),
  cols: L('cols', 'S-COLS', '#f1f5f9', 'CONTINUOUS', 2),
  door: L('door', 'A-DOOR', '#22d3ee'),
  doorTag: L('door-iden', 'A-DOOR-IDEN', '#22d3ee'),
  glaz: L('glaz', 'A-GLAZ', '#38bdf8'),
  glazTag: L('glaz-iden', 'A-GLAZ-IDEN', '#38bdf8'),
  stair: L('stair', 'A-FLOR-STRS', '#a3e635'),
  lift: L('lift', 'A-FLOR-EVTR', '#a3e635'),
  esc: L('esc', 'A-FLOR-ESCL', '#a3e635'),
  ovhd: L('ovhd', 'A-FLOR-OVHD', '#94a3b8', 'DASHED'),
  shaft: L('shaft', 'A-SHFT', '#f472b6'),
  balc: L('balc', 'A-FLOR-BALC', '#94a3b8'),
  furn: L('furn', 'A-FURN', '#94a3b8'),
  san: L('san', 'A-SAN', '#7dd3fc'),
  patt: L('patt', 'A-FLOR-PATT', '#475569'),
  area: L('area', 'A-AREA-IDEN', '#fbbf24'),
  levl: L('levl', 'A-FLOR-LEVL', '#fbbf24'),
  text: L('text', 'A-ANNO-TEXT', '#e7edf4'),
  dims: L('dims', 'A-ANNO-DIMS', '#f59e0b'),
  grid: L('grid', 'S-GRID', '#ef4444', 'CENTER'),
  gridTag: L('grid-tag', 'S-GRID-IDEN', '#ef4444'),
  sect: L('sect', 'A-SECT-MARK', '#ef4444'),
  chk: L('chk', 'A-ANNO-CHCK', '#f97316', 'CONTINUOUS', 2),
  ttlb: L('ttlb', 'A-ANNO-TTLB', '#e7edf4'),
} as const;

export function archLayers(): Layer[] {
  return Object.values(ARCH_LAYERS).map((d) => ({
    id: d.id,
    name: d.name,
    color: d.color,
    visible: true,
    locked: false,
    frozen: false,
    lineType: d.lineType ?? 'CONTINUOUS',
    lineWeight: d.lineWeight ?? 1,
  }));
}

type LayerDef = ArchLayerDef;

export class Builder {
  readonly out: CadEntity[] = [];
  private n = 0;
  constructor(private readonly prefix: string, public dx = 0, public dy = 0) {}
  private p = (pt: Point): Point => ({ x: pt.x + this.dx, y: pt.y + this.dy });
  add(layer: LayerDef, geometry: GeometryType) {
    this.out.push({ id: `${this.prefix}-${++this.n}`, layerId: layer.id, color: layer.color, geometry, isVisible: true, isSelected: false });
  }
  line(layer: LayerDef, a: Point, b: Point) {
    if (Math.hypot(b.x - a.x, b.y - a.y) < 1) return;
    this.add(layer, { type: 'LINE', start: this.p(a), end: this.p(b) });
  }
  poly(layer: LayerDef, pts: Point[], closed: boolean) {
    this.add(layer, { type: 'POLYLINE', vertices: pts.map(this.p), closed });
  }
  rect(layer: LayerDef, r: Rect) {
    this.poly(layer, [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }], true);
  }
  circle(layer: LayerDef, c: Point, radius: number) {
    this.add(layer, { type: 'CIRCLE', center: this.p(c), radius });
  }
  arc(layer: LayerDef, c: Point, radius: number, startAngle: number, endAngle: number) {
    this.add(layer, { type: 'ARC', center: this.p(c), radius, startAngle, endAngle });
  }
  ellipse(layer: LayerDef, c: Point, rx: number, ry: number) {
    this.add(layer, { type: 'ELLIPSE', center: this.p(c), radiusX: rx, radiusY: ry, rotation: 0 });
  }
  text(layer: LayerDef, at: Point, content: string, size: number, justification: 'left' | 'center' | 'right' = 'center', bold = false) {
    this.add(layer, { type: 'TEXT', position: this.p(at), content, fontSize: size, fontFamily: 'JetBrains Mono, monospace', rotation: 0, justification, bold, italic: false });
  }
  hatch(layer: LayerDef, r: Rect, pattern: 'SOLID' | 'CROSS' | 'ANSI31', scale = 1) {
    this.add(layer, {
      type: 'HATCH',
      boundaryVertices: [{ x: r.x0, y: r.y0 }, { x: r.x1, y: r.y0 }, { x: r.x1, y: r.y1 }, { x: r.x0, y: r.y1 }].map(this.p),
      pattern,
      scale,
      angle: 45,
      strokeBorder: false,
    });
  }
  hatchRegion(layer: LayerDef, outer: Point[], holes: Point[][], pattern: 'SOLID' | 'CROSS' | 'ANSI31', scale = 1) {
    this.add(layer, {
      type: 'HATCH',
      boundaryVertices: outer.map(this.p),
      ...(holes.length ? { holes: holes.map((h) => h.map(this.p)) } : {}),
      pattern,
      scale,
      angle: 45,
      strokeBorder: false,
    });
  }
  dim(a: Point, b: Point, offset: number, valueMm: number) {
    // offset > 0 → left of a→b (kernel convention: normal = (−uy, ux))
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const nx = -(b.y - a.y) / len, ny = (b.x - a.x) / len;
    const mid = { x: (a.x + b.x) / 2 + nx * offset, y: (a.y + b.y) / 2 + ny * offset };
    this.add(ARCH_LAYERS.dims, { type: 'DIMENSION', start: this.p(a), end: this.p(b), textPoint: this.p(mid), value: valueMm, text: (valueMm / 1000).toFixed(2) });
  }
}

const fmtM2 = (v: number) => `${v.toFixed(2)} m²`;

/** Finished floor level label: ±0.00, +3.00, −3.00. */
export function levelText(mm: number): string {
  if (Math.abs(mm) < 1) return '±0.00';
  return `${mm > 0 ? '+' : '−'}${(Math.abs(mm) / 1000).toFixed(2)}`;
}

export interface DrawOptions {
  lang?: 'tr' | 'en';
  /** prefix for entity ids (must be unique per insert) */
  idPrefix?: string;
}

export interface LevelSheetOptions {
  lang: 'tr' | 'en';
  title: string;
  /** floor indices the plan serves (0 = ground) — used for level markers and flat numbers */
  floors: number[];
  /** floor names listed in the title block */
  floorNames: string[];
  /** number used for flat labels (DAİRE 101 …) */
  flatFloorNo: number;
  storeyMm: number;
  /** section cut lines to mark on the plan */
  sections?: Array<{ label: string; axis: 'h' | 'v'; at: number }>;
  /** failed checks to mark on this plan (cloud + id) */
  checks?: PlanCheck[];
}

/** All sheets for a plan model: one typical floor, or one sheet per floor (legacy single-level API). */
export function drawPlan(model: PlanModel, opts: DrawOptions = {}): CadEntity[] {
  const lang = opts.lang ?? 'tr';
  const prefix = opts.idPrefix ?? 'arch';
  const p = model.program;
  const sheetW = model.building.x1 - model.building.x0 + 24000;
  const sheets = p.sheets === 'perFloor' ? p.floors : 1;
  const all: CadEntity[] = [];
  const storeyMm = Math.round(p.storeyHeightM * 1000);
  for (let f = 0; f < sheets; f++) {
    const b = new Builder(`${prefix}-f${f + 1}`, f * sheetW, 0);
    const title = sheets === 1
      ? (lang === 'tr' ? `TİPİK KAT PLANI (${p.floors > 1 ? `1.–${p.floors}.` : '1.'} KAT)` : `TYPICAL FLOOR PLAN (FLOORS 1–${p.floors})`)
      : (lang === 'tr' ? `${f + 1}. KAT PLANI` : `FLOOR ${f + 1} PLAN`);
    const floors = sheets === 1 ? Array.from({ length: p.floors }, (_, i) => i + 1) : [f + 1];
    const floorNames = Array.from({ length: p.floors }, (_, i) => (lang === 'tr' ? `${i + 1}. Kat` : `Floor ${i + 1}`));
    drawLevelSheet(b, model, {
      lang, title, floors: floors.map((x) => x - 1), floorNames: sheets === 1 ? floorNames : [floorNames[f]], flatFloorNo: f + 1, storeyMm,
    });
    all.push(...b.out);
  }
  return all;
}

const WET = new Set(['bath', 'wc', 'wcBlock']);

/** One plan sheet (plan, grid, dimensions, labels, north arrow, title block) into a builder. */
export function drawLevelSheet(b: Builder, m: PlanModel, o: LevelSheetOptions): Rect {
  const tr = o.lang === 'tr';
  const roomsById = new Map(m.rooms.map((r) => [r.id, r]));

  drawWalls(b, m);

  // ── wet-room floor pattern ────────────────────────────────────────────────
  for (const r of m.rooms) if (WET.has(r.kind)) b.hatch(ARCH_LAYERS.patt, inset(clearRect(m.walls, r.rect), 40), 'CROSS', 95);

  // ── openings + type tags ───────────────────────────────────────────────────
  for (const op of m.openings) drawOpening(b, op, roomsById);
  for (const op of m.openings) drawOpeningTag(b, op, roomsById);

  // ── stairs, lifts, escalators, voids, shafts, balconies ────────────────────
  for (const s of m.stairs) drawStair(b, s, tr);
  for (const lf of m.lifts) drawLift(b, lf, tr);
  for (const e of m.escalators) drawEscalator(b, e.rect, e.up, tr);
  for (const v of m.voids) {
    b.rect(ARCH_LAYERS.ovhd, v);
    b.line(ARCH_LAYERS.ovhd, { x: v.x0, y: v.y0 }, { x: v.x1, y: v.y1 });
    b.line(ARCH_LAYERS.ovhd, { x: v.x0, y: v.y1 }, { x: v.x1, y: v.y0 });
    const c = center(v);
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y + 600 }, tr ? 'GALERİ BOŞLUĞU' : 'VOID', 260, 'center', true);
  }
  for (const s of m.shafts) {
    b.rect(ARCH_LAYERS.shaft, s.rect);
    b.line(ARCH_LAYERS.shaft, { x: s.rect.x0, y: s.rect.y0 }, { x: s.rect.x1, y: s.rect.y1 });
    b.line(ARCH_LAYERS.shaft, { x: s.rect.x0, y: s.rect.y1 }, { x: s.rect.x1, y: s.rect.y0 });
    const tag = s.kind === 'press' ? (tr ? 'BAS' : 'PRS') : s.kind === 'wet' ? 'TŞ' : s.kind === 'kitchen' ? (tr ? 'MŞ' : 'KS') : 'ŞFT';
    const c = center(s.rect);
    b.text(ARCH_LAYERS.shaft, { x: c.x, y: c.y - 40 }, tag, 110, 'center', true);
  }
  for (const bal of m.balconies) {
    b.rect(ARCH_LAYERS.balc, bal.rect);
    // railing line 100 mm inside the slab edge, parallel to the facade
    const r = bal.rect;
    if (bal.side === 'x0') b.line(ARCH_LAYERS.balc, { x: r.x0 + 100, y: r.y0 }, { x: r.x0 + 100, y: r.y1 });
    else if (bal.side === 'x1') b.line(ARCH_LAYERS.balc, { x: r.x1 - 100, y: r.y0 }, { x: r.x1 - 100, y: r.y1 });
    else if (bal.side === 'y0') b.line(ARCH_LAYERS.balc, { x: r.x0, y: r.y0 + 100 }, { x: r.x1, y: r.y0 + 100 });
    else b.line(ARCH_LAYERS.balc, { x: r.x0, y: r.y1 - 100 }, { x: r.x1, y: r.y1 - 100 });
    const c = center(bal.rect);
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y + 120 }, tr ? 'BALKON' : 'BALCONY', 170);
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y - 200 }, fmtM2(bal.areaM2), 140);
  }

  // ── columns (solid section over the walls) ─────────────────────────────────
  for (const c of m.columns) {
    b.hatch(ARCH_LAYERS.cols, c, 'SOLID');
    b.rect(ARCH_LAYERS.cols, c);
  }

  // ── furniture + sanitary ───────────────────────────────────────────────────
  // large plans (multi-wing schools, hospitals) are drawn lighter so the editor stays fluid
  const light = m.rooms.length > LIGHT_ROOMS;
  const unitOf = new Map<string, PlanModel['units'][number]>();
  for (const u of m.units) for (const id of u.roomIds) unitOf.set(id, u);
  for (const r of m.rooms) {
    const u = unitOf.get(r.id);
    if (u) drawFlatFixtures(b, r, u.side);
    else drawFurniture(b, r, m, light);
  }

  // ── labels ──────────────────────────────────────────────────────────────────
  const spaceArea = new Map<string, number>();
  for (const r of m.rooms) spaceArea.set(r.spaceId, (spaceArea.get(r.spaceId) ?? 0) + r.netAreaM2);
  for (const r of m.rooms) {
    if (!r.labelled) continue;
    if (r.kind === 'stair' || r.kind === 'fireStair' || r.kind === 'lift' || r.kind === 'shaft') continue; // labelled by their symbols
    const c = labelPoint(r, m);
    const small = r.kind === 'wc' || r.kind === 'fireLobby' || (r.rect.x1 - r.rect.x0) < 2200;
    const size = small ? 150 : r.kind === 'bath' || r.kind === 'storage' ? 170 : 220;
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y + size * 0.35 }, tr ? r.label.tr : r.label.en, size, 'center', true);
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y - size * 0.95 }, fmtM2(Math.round((spaceArea.get(r.spaceId) ?? r.netAreaM2) * 100) / 100), size * 0.8);
  }
  for (const u of m.units) {
    const living = u.roomIds.map((id) => roomsById.get(id)!).find((r) => r.kind === 'living');
    if (!living) continue;
    const c = labelPoint(living, m);
    b.text(ARCH_LAYERS.text, { x: c.x, y: c.y + 900 }, `${tr ? 'DAİRE' : 'FLAT'} ${o.flatFloorNo}${String(u.index).padStart(2, '0')}`, 320, 'center', true);
    b.text(ARCH_LAYERS.text, { x: c.x, y: c.y + 560 }, `${m.program.bedrooms}+1 · ${u.grossAreaM2.toFixed(0)} m²`, 200);
  }
  drawInteriorDims(b, m);
  drawLevelMarker(b, m, o);

  // ── grid axes ───────────────────────────────────────────────────────────────
  const ext = bbox([m.building, ...m.balconies.map((x) => x.rect)]);
  const over = 1800, bubble = 450, out = 5400;
  const gy0 = ext.y0 - out, gy1 = ext.y1 + out;
  const gx0 = ext.x0 - out, gx1 = ext.x1 + out;
  for (const ax of m.grid.x) {
    b.line(ARCH_LAYERS.grid, { x: ax.value, y: gy0 }, { x: ax.value, y: gy1 - out + over });
    for (const y of [gy0 - bubble, gy1 - out + over + bubble]) {
      b.circle(ARCH_LAYERS.gridTag, { x: ax.value, y }, bubble);
      b.text(ARCH_LAYERS.gridTag, { x: ax.value, y: y - 150 }, ax.label, 400, 'center', true);
    }
  }
  for (const ax of m.grid.y) {
    b.line(ARCH_LAYERS.grid, { x: gx0, y: ax.value }, { x: gx1 - out + over, y: ax.value });
    for (const x of [gx0 - bubble, gx1 - out + over + bubble]) {
      b.circle(ARCH_LAYERS.gridTag, { x, y: ax.value }, bubble);
      b.text(ARCH_LAYERS.gridTag, { x, y: ax.value - 150 }, ax.label, 400, 'center', true);
    }
  }

  drawExteriorDims(b, m, ext, m.rooms.length > LIGHT_ROOMS);

  // ── section cut marks ──────────────────────────────────────────────────────
  for (const s of o.sections ?? []) {
    const S = ARCH_LAYERS.sect;
    if (s.axis === 'h') {
      const ends = [ext.x0 - 2600, ext.x1 + 2600];
      b.line(S, { x: ends[0], y: s.at }, { x: ext.x0 - 600, y: s.at });
      b.line(S, { x: ext.x1 + 600, y: s.at }, { x: ends[1], y: s.at });
      for (const x of ends) {
        b.poly(S, [{ x, y: s.at }, { x, y: s.at + 700 }, { x: x + (x < ext.x0 ? 260 : -260), y: s.at + 450 }], false);
        b.text(S, { x, y: s.at + 900 }, s.label, 380, 'center', true);
      }
    } else {
      const ends = [ext.y0 - 2600, ext.y1 + 2600];
      b.line(S, { x: s.at, y: ends[0] }, { x: s.at, y: ext.y0 - 600 });
      b.line(S, { x: s.at, y: ext.y1 + 600 }, { x: s.at, y: ends[1] });
      for (const y of ends) {
        b.poly(S, [{ x: s.at, y }, { x: s.at + 700, y }, { x: s.at + 450, y: y + (y < ext.y0 ? 260 : -260) }], false);
        b.text(S, { x: s.at + 1100, y: y - 150 }, s.label, 380, 'center', true);
      }
    }
  }

  // ── failed pre-drawing checks: marker + short id ───────────────────────────
  for (const c of o.checks ?? []) {
    if (!c.at) continue;
    b.circle(ARCH_LAYERS.chk, c.at, 700);
    b.text(ARCH_LAYERS.chk, { x: c.at.x, y: c.at.y - 160 }, '!', 450, 'center', true);
    b.text(ARCH_LAYERS.chk, { x: c.at.x + 850, y: c.at.y + 200 }, tr ? c.title.tr : c.title.en, 180, 'left', true);
  }

  // ── north arrow ─────────────────────────────────────────────────────────────
  const na = { x: gx0 - 600, y: gy1 - out + over + 2800 };
  b.circle(ARCH_LAYERS.ttlb, na, 900);
  b.poly(ARCH_LAYERS.ttlb, [{ x: na.x, y: na.y + 900 }, { x: na.x + 380, y: na.y - 700 }, { x: na.x, y: na.y - 350 }, { x: na.x - 380, y: na.y - 700 }], true);
  b.hatch(ARCH_LAYERS.ttlb, rect(na.x - 60, na.y - 350, na.x + 60, na.y + 700), 'SOLID');
  b.text(ARCH_LAYERS.ttlb, { x: na.x, y: na.y + 1150 }, 'N', 450, 'center', true);

  // ── title block + legend ───────────────────────────────────────────────────
  const tb = { x: gx1 - out + over + bubble * 2 - TB_W, y: gy0 - bubble * 2 - TB_H - 400 };
  drawTitleBlock(b, m.program, o.title, o.lang, tb, o.floorNames, o.floors.length);
  return rect(gx0 - bubble * 2, tb.y, gx1 - out + over + bubble * 2, na.y + 1600);
}

// ─── walls ──────────────────────────────────────────────────────────────────

/** Envelope, partitions and RC cores: each class its own outline layer and poché. */
function drawWalls(b: Builder, m: PlanModel) {
  const cuts = m.openings.map(openingCut);
  const rc = m.walls.filter((w) => w.cls === 'rc').map((w) => w.rect);
  const ext = m.walls.filter((w) => w.cls === 'ext').map((w) => w.rect);
  const int = m.walls.filter((w) => w.cls === 'int').map((w) => w.rect);
  // one hatch per connected wall region (with holes), never one per grid strip
  // RC cores: own outline + concrete hatch
  if (rc.length) {
    const o = wallOutline(rc, cuts);
    for (const r of o.regions) b.hatchRegion(ARCH_LAYERS.rcFill, r.outer, r.holes, 'ANSI31', 18);
    for (const c of chainSegments(o.segments)) b.poly(ARCH_LAYERS.rcWall, c.pts, c.closed);
  }
  // masonry poché: envelope + partitions hatched together (fewer, larger regions)
  const masonry = [...ext, ...int];
  if (masonry.length) for (const r of wallOutline(masonry, [...cuts, ...rc]).regions) b.hatchRegion(ARCH_LAYERS.wallFill, r.outer, r.holes, 'SOLID');
  // outlines per class (the partition outline stops at the envelope / core)
  if (ext.length) for (const c of chainSegments(wallOutline(ext, [...cuts, ...rc]).segments)) b.poly(ARCH_LAYERS.wallExt, c.pts, c.closed);
  if (int.length) for (const c of chainSegments(wallOutline(int, [...cuts, ...rc, ...ext]).segments)) b.poly(ARCH_LAYERS.wallInt, c.pts, c.closed);
}

/**
 * Joins outline segments that meet end to end (only where exactly two meet) into polylines,
 * merging collinear runs: the same outline with far fewer entities.
 */
export function chainSegments(segs: Array<{ a: Point; b: Point }>): Array<{ pts: Point[]; closed: boolean }> {
  const key = (p: Point) => `${Math.round(p.x)},${Math.round(p.y)}`;
  const at = new Map<string, number[]>();
  segs.forEach((sg, i) => { for (const p of [sg.a, sg.b]) { const k = key(p); if (!at.has(k)) at.set(k, []); at.get(k)!.push(i); } });
  const used = new Array(segs.length).fill(false);
  const out: Array<{ pts: Point[]; closed: boolean }> = [];
  const other = (i: number, p: Point) => (key(segs[i].a) === key(p) ? segs[i].b : segs[i].a);
  const next = (p: Point, from: number) => { const l = at.get(key(p))!; return l.length === 2 ? l.find((j) => j !== from && !used[j]) : undefined; };
  const walk = (start: number, p: Point) => { const pts: Point[] = []; let i = start; let q = p; for (;;) { const n = next(q, i); if (n === undefined) break; used[n] = true; q = other(n, q); pts.push(q); i = n; } return pts; };
  for (let i = 0; i < segs.length; i++) {
    if (used[i]) continue;
    used[i] = true;
    const fwd = walk(i, segs[i].b);
    const closed = fwd.length > 0 && key(fwd[fwd.length - 1]) === key(segs[i].a);
    const back = closed ? [] : walk(i, segs[i].a);
    let pts = [...back.reverse(), segs[i].a, segs[i].b, ...fwd];
    if (closed) pts = pts.slice(0, -1);
    // drop collinear middle points
    const simp: Point[] = [];
    for (const p of pts) {
      while (simp.length >= 2) {
        const a = simp[simp.length - 2], c = simp[simp.length - 1];
        if (Math.abs((c.x - a.x) * (p.y - a.y) - (c.y - a.y) * (p.x - a.x)) < 1) simp.pop(); else break;
      }
      simp.push(p);
    }
    out.push({ pts: simp, closed });
  }
  return out;
}

function inset(r: Rect, d: number): Rect {
  return rect(r.x0 + d, r.y0 + d, r.x1 - d, r.y1 - d);
}

/** Wall cut for an opening: along-wall span × the wall thickness (+2 mm). */
export function openingCut(o: PlanOpening): Rect {
  const h = o.thickness / 2 + 2;
  return o.axis === 'v' ? rect(o.at - h, o.from, o.at + h, o.to) : rect(o.from, o.at - h, o.to, o.at + h);
}

function labelPoint(r: PlanRoom, m: PlanModel): Point {
  if (r.kind === 'hall' || r.kind === 'corridor' || r.kind === 'lobby') {
    const pieces = m.rooms.filter((x) => x.spaceId === r.spaceId);
    const big = pieces.reduce((a, c) => ((c.rect.x1 - c.rect.x0) * (c.rect.y1 - c.rect.y0) > (a.rect.x1 - a.rect.x0) * (a.rect.y1 - a.rect.y0) ? c : a));
    return center(big.rect);
  }
  const c = center(r.rect);
  // facade rooms carry furniture on their corridor half: put the label on the facade half
  const unit = r.unitId ? m.units.find((u) => u.id === r.unitId) : undefined;
  if (unit && (r.kind === 'living' || r.kind === 'master' || r.kind === 'bedroom')) {
    const w = r.rect.x1 - r.rect.x0;
    return { x: c.x + (unit.side === 'L' ? -1 : 1) * w * 0.22, y: c.y };
  }
  if (r.kind === 'classroom' || r.kind === 'lab' || r.kind === 'ward' || r.kind === 'ot' || r.kind === 'clinic') {
    // furniture fills the room: label next to the door side
    const f = facingOf(r, m);
    const d = 0.3;
    if (f === 'y0') return { x: c.x, y: r.rect.y0 + (r.rect.y1 - r.rect.y0) * d };
    if (f === 'y1') return { x: c.x, y: r.rect.y1 - (r.rect.y1 - r.rect.y0) * d };
    if (f === 'x0') return { x: r.rect.x0 + (r.rect.x1 - r.rect.x0) * d, y: c.y };
    return { x: r.rect.x1 - (r.rect.x1 - r.rect.x0) * d, y: c.y };
  }
  return c;
}

// ─── openings ───────────────────────────────────────────────────────────────

function drawOpening(b: Builder, o: PlanOpening, rooms: Map<string, PlanRoom>) {
  const t = o.thickness;
  const along = (s: number, off: number): Point => (o.axis === 'v' ? { x: o.at + off, y: s } : { x: s, y: o.at + off });
  if (o.kind === 'window') {
    for (const off of [-t / 2, -t / 8, t / 8, t / 2]) b.line(ARCH_LAYERS.glaz, along(o.from, off), along(o.to, off));
    return;
  }
  if (o.kind === 'opening') return;
  if (o.kind === 'liftDoor') {
    // sliding landing door: two leaves in the opening
    const mid = (o.from + o.to) / 2;
    b.line(ARCH_LAYERS.door, along(o.from, -t / 4), along(mid + 50, -t / 4));
    b.line(ARCH_LAYERS.door, along(mid - 50, t / 4), along(o.to, t / 4));
    return;
  }
  const sgn = swingSign(o, rooms);
  if (sgn === 0) return;
  const w = o.to - o.from;
  // wide entrances / fire exits: double leaf
  if (w >= 1600) {
    leaf(b, o, along, o.from, o.from + w / 2, sgn);
    leaf(b, o, along, o.to, o.to - w / 2, sgn);
    return;
  }
  const hingeS = o.hinge === 'to' ? o.to : o.from;
  const otherS = o.hinge === 'to' ? o.from : o.to;
  leaf(b, o, along, hingeS, otherS, sgn);
}

/** +1 when the leaf swings to the positive side of the wall line, −1 negative, 0 unknown. */
function swingSign(o: PlanOpening, rooms: Map<string, PlanRoom>): number {
  if (!o.swingInto) return 0;
  const outward = o.swingInto === 'outside';
  const ref = rooms.get(outward ? (o.rooms[0] === 'outside' ? o.rooms[1] : o.rooms[0]) : o.swingInto);
  if (!ref) return 0;
  const c = center(ref.rect);
  const s = o.axis === 'v' ? (c.x > o.at ? 1 : -1) : (c.y > o.at ? 1 : -1);
  return outward ? -s : s;
}

function leaf(b: Builder, o: PlanOpening, along: (s: number, off: number) => Point, hingeS: number, otherS: number, sgn: number) {
  const t = o.thickness;
  const w = Math.abs(otherS - hingeS);
  const hinge = along(hingeS, sgn * t / 2);
  const closed = along(otherS, sgn * t / 2);
  const open = o.axis === 'v' ? { x: hinge.x + sgn * w, y: hinge.y } : { x: hinge.x, y: hinge.y + sgn * w };
  b.line(ARCH_LAYERS.door, hinge, open);
  const a0 = Math.atan2(closed.y - hinge.y, closed.x - hinge.x);
  const a1 = Math.atan2(open.y - hinge.y, open.x - hinge.x);
  // CCW sweep of exactly 90°: start at whichever angle the other is +90° from
  const ccw = (x: number) => ((x % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  const d = ccw(a1 - a0);
  if (Math.abs(d - Math.PI / 2) < 1e-6) b.arc(ARCH_LAYERS.door, hinge, w, ccw(a0), ccw(a1));
  else b.arc(ARCH_LAYERS.door, hinge, w, ccw(a1), ccw(a0));
}

/** Type tag (K1, YK2, P3 …): doors on the side away from the swing, windows outside the facade. */
function drawOpeningTag(b: Builder, o: PlanOpening, rooms: Map<string, PlanRoom>) {
  if (!o.code) return;
  const mid = (o.from + o.to) / 2;
  let side: number;
  if (o.rooms.includes('outside')) {
    const inner = rooms.get(o.rooms[0] === 'outside' ? o.rooms[1] : o.rooms[0]);
    const c = inner ? center(inner.rect) : { x: o.at, y: o.at };
    side = o.axis === 'v' ? (c.x > o.at ? -1 : 1) : (c.y > o.at ? -1 : 1);
  } else {
    const s = swingSign(o, rooms);
    side = s === 0 ? 1 : -s;
  }
  const off = o.thickness / 2 + (o.kind === 'window' ? 420 : 300);
  const at = o.axis === 'v' ? { x: o.at + side * off, y: mid - 50 } : { x: mid, y: o.at + side * off - (side < 0 ? 110 : 0) };
  b.text(o.kind === 'window' ? ARCH_LAYERS.glazTag : ARCH_LAYERS.doorTag, at, o.code, 120, 'center', true);
}

// ─── vertical circulation ────────────────────────────────────────────────────

/** Dog-leg stair: treads, well, landing, walking line with arrow, cut line. */
function drawStair(b: Builder, s: PlanStair, tr: boolean) {
  const c = s.clear;
  // local frame: s along the run (0 at the floor landing end), t across (0..width)
  const len = s.run === 'y' ? c.y1 - c.y0 : c.x1 - c.x0;
  const wid = s.run === 'y' ? c.x1 - c.x0 : c.y1 - c.y0;
  const P = (sv: number, tv: number): Point => {
    const sAbs = s.landingAt === 'low' ? sv : len - sv;
    return s.run === 'y' ? { x: c.x0 + tv, y: c.y0 + sAbs } : { x: c.x0 + sAbs, y: c.y0 + tv };
  };
  const fw = s.flightWidthMm;
  const treads = Math.ceil(s.risers / 2) - 1;
  const flightLen = treads * s.goingMm;
  const landingDepth = fw;
  const sTop = len - landingDepth; // start of the intermediate landing
  const sStart = sTop - flightLen;
  for (let i = 0; i <= treads; i++) {
    const sv = sStart + i * s.goingMm;
    b.line(ARCH_LAYERS.stair, P(sv, 0), P(sv, fw));
    b.line(ARCH_LAYERS.stair, P(sv, wid - fw), P(sv, wid));
  }
  b.poly(ARCH_LAYERS.stair, [P(sStart, fw), P(sTop, fw), P(sTop, wid - fw), P(sStart, wid - fw)], true);
  b.line(ARCH_LAYERS.stair, P(sTop, 0), P(sTop, wid));
  const tm1 = fw / 2, tm2 = wid - fw / 2, sl = sTop + landingDepth / 2;
  b.poly(ARCH_LAYERS.stair, [P(sStart + s.goingMm / 2, tm1), P(sl, tm1), P(sl, tm2), P(sStart + s.goingMm * 1.5, tm2)], false);
  const tip = P(sStart + s.goingMm * 1.5, tm2);
  const back1 = P(sStart + s.goingMm * 1.5 + 260, tm2 - 110);
  const back2 = P(sStart + s.goingMm * 1.5 + 260, tm2 + 110);
  b.poly(ARCH_LAYERS.stair, [back1, tip, back2], false);
  b.circle(ARCH_LAYERS.stair, P(sStart + s.goingMm / 2, tm1), 60);
  b.line(ARCH_LAYERS.stair, P(sStart + flightLen * 0.55, 0), P(sStart + flightLen * 0.75, fw));
  const lbl = P(Math.max(400, sStart / 2), wid / 2);
  const name = s.kind === 'fire' ? (tr ? 'YANGIN MERDİVENİ' : 'FIRE STAIR') : tr ? 'MERDİVEN' : 'STAIR';
  b.text(ARCH_LAYERS.area, { x: lbl.x, y: lbl.y + 60 }, name, s.kind === 'fire' ? 170 : 200, 'center', true);
  b.text(ARCH_LAYERS.area, { x: lbl.x, y: lbl.y - 220 }, `${s.risers}×${s.riserMm.toFixed(1)}/${s.goingMm}`, 140);
}

/** Room-local frame: u along the back wall (opposite `facing`), v from the back wall towards `facing`. */
interface Frame { U: number; V: number; P(u: number, v: number): Point; R(u0: number, v0: number, u1: number, v1: number): Rect }
function frame(r: Rect, facing: Side): Frame {
  const w = r.x1 - r.x0, h = r.y1 - r.y0;
  const P = (u: number, v: number): Point =>
    facing === 'y1' ? { x: r.x0 + u, y: r.y0 + v }
      : facing === 'y0' ? { x: r.x0 + u, y: r.y1 - v }
        : facing === 'x1' ? { x: r.x0 + v, y: r.y0 + u }
          : { x: r.x1 - v, y: r.y0 + u };
  const R = (u0: number, v0: number, u1: number, v1: number) => {
    const a = P(u0, v0), c = P(u1, v1);
    return rect(Math.min(a.x, c.x), Math.min(a.y, c.y), Math.max(a.x, c.x), Math.max(a.y, c.y));
  };
  const horiz = facing === 'y0' || facing === 'y1';
  return { U: horiz ? w : h, V: horiz ? h : w, P, R };
}

function drawLift(b: Builder, lf: PlanLift, tr: boolean) {
  const LY = ARCH_LAYERS.lift;
  const f = frame(lf.clear, lf.doorSide);
  // car next to the landing door, counterweight against the back wall
  const [cw, cd] = lf.bed ? [1400, 2400] : [1100, 1400];
  const W = Math.min(cw, f.U - 200), D = Math.min(cd, f.V - 450);
  const u0 = (f.U - W) / 2;
  const car = f.R(u0, f.V - 80 - D, u0 + W, f.V - 80);
  b.rect(LY, car);
  b.line(LY, { x: car.x0, y: car.y0 }, { x: car.x1, y: car.y1 });
  b.line(LY, { x: car.x0, y: car.y1 }, { x: car.x1, y: car.y0 });
  b.rect(LY, f.R(u0 + 150, 100, u0 + W - 150, 280));
  const c = center(car);
  b.text(ARCH_LAYERS.area, { x: c.x, y: c.y + 80 }, lf.bed ? (tr ? 'YATAK ASN.' : 'BED LIFT') : (tr ? 'ASANSÖR' : 'LIFT'), 130, 'center', true);
}

function drawEscalator(b: Builder, r: Rect, up: 'x+' | 'x-', tr: boolean) {
  const E = ARCH_LAYERS.esc;
  b.rect(E, r);
  const len = r.x1 - r.x0;
  const steps = 10;
  for (let i = 1; i < steps; i++) {
    const x = r.x0 + (len * i) / steps;
    b.line(E, { x, y: r.y0 + 150 }, { x, y: r.y1 - 150 });
  }
  const cy = (r.y0 + r.y1) / 2;
  const [xa, xb] = up === 'x+' ? [r.x0 + 600, r.x1 - 600] : [r.x1 - 600, r.x0 + 600];
  const dir = up === 'x+' ? 1 : -1;
  b.line(E, { x: xa, y: cy }, { x: xb, y: cy });
  b.poly(E, [{ x: xb - dir * 350, y: cy + 220 }, { x: xb, y: cy }, { x: xb - dir * 350, y: cy - 220 }], false);
  b.text(ARCH_LAYERS.area, { x: (r.x0 + r.x1) / 2, y: r.y1 + 220 }, tr ? 'YÜRÜYEN MERDİVEN (ÇIKIŞ)' : 'ESCALATOR (UP)', 150, 'center', true);
}

// ─── furniture + sanitary ───────────────────────────────────────────────────

/** Door side of a room: its `facing`, else the edge its first door sits on. */
function facingOf(r: PlanRoom, m: PlanModel): Side {
  if (r.facing) return r.facing;
  const d = m.openings.find((o) => o.kind !== 'window' && o.rooms.includes(r.id));
  if (!d) return 'y0';
  if (d.axis === 'h') return Math.abs(d.at - r.rect.y0) < 1 ? 'y0' : 'y1';
  return Math.abs(d.at - r.rect.x0) < 1 ? 'x0' : 'x1';
}

/** Above this many rooms per plan: desk rows as strips, no opening tier in the exterior chains. */
export const LIGHT_ROOMS = 80;

function drawFurniture(b: Builder, r: PlanRoom, m: PlanModel, light = false) {
  const F = ARCH_LAYERS.furn, S = ARCH_LAYERS.san;
  const ir = inset(clearRect(m.walls, r.rect), 60);
  if (ir.x1 - ir.x0 < 900 || ir.y1 - ir.y0 < 900) return;
  const f = frame(ir, facingOf(r, m));
  const { U, V } = f;
  const box = (L: LayerDef, u0: number, v0: number, u1: number, v1: number) => b.rect(L, f.R(u0, v0, u1, v1));
  switch (r.kind) {
    case 'classroom': {
      // teaching wall at u = 0 (board + teacher's desk), double desks facing it
      b.line(F, f.P(0, V * 0.2), f.P(0, V * 0.75));
      box(F, 500, V * 0.35, 1300, V * 0.35 + 1400);
      const rows = Math.min(6, Math.floor((U - 2300) / 900));
      const cols = Math.min(4, Math.floor((V - 1300) / 1550));
      const v0 = (V - cols * 1550) / 2 + 175;
      if (light) for (let i = 0; i < rows; i++) box(F, 2000 + i * 900, v0, 2500 + i * 900, v0 + (cols - 1) * 1550 + 1200);
      else for (let i = 0; i < rows; i++) for (let j = 0; j < cols; j++) box(F, 2000 + i * 900, v0 + j * 1550, 2500 + i * 900, v0 + j * 1550 + 1200);
      return;
    }
    case 'lab': {
      box(F, 300, 0, U - 300, 700);
      box(F, 1200, V / 2 - 600, U - 1200, V / 2 + 600);
      for (let i = 0; i < 3; i++) b.circle(S, f.P(1500 + i * ((U - 3000) / 2), 350), 160);
      return;
    }
    case 'office': case 'staff': {
      if (r.kind === 'staff' && U > 3000 && V > 3000) box(F, U / 2 - 1500, V / 2 - 600, U / 2 + 1500, V / 2 + 600);
      else { box(F, U / 2 - 800, 500, U / 2 + 800, 1300); b.circle(F, f.P(U / 2, 1700), 250); }
      box(F, 0, 0, Math.min(U, 2400), 400);
      return;
    }
    case 'clinic': {
      // desk + examination couch + washbasin by the door
      box(F, 300, 300, 1700, 1000);
      b.circle(F, f.P(1000, 1400), 250);
      if (U > 2600) box(F, U - 800, 300, U - 100, 2200);
      b.rect(S, f.R(U - 600, V - 150, U - 100, V - 550));
      return;
    }
    case 'ward': {
      if (!r.labelled) return;
      // beds with their heads on the side wall (u = 0), bedside lockers
      const nb = Math.max(1, Math.min(2, Math.floor((V - 600) / 1800)));
      for (let i = 0; i < nb; i++) {
        const v0 = 400 + i * 1900;
        box(F, 0, v0, 2100, v0 + 1000);
        b.line(F, f.P(450, v0), f.P(450, v0 + 1000));
        box(F, 0, v0 + 1050, 450, v0 + 1500);
      }
      return;
    }
    case 'bath': {
      // non-flat bath (ward en-suite): shower tray, WC pan, washbasin
      box(S, 0, 0, Math.min(900, U / 2), Math.min(900, V / 2));
      b.line(S, f.P(0, 0), f.P(Math.min(900, U / 2), Math.min(900, V / 2)));
      b.ellipse(S, f.P(U - 350, 330), 180, 200);
      b.rect(S, f.R(U - 520, 0, U - 180, 140));
      if (V > 1800) b.rect(S, f.R(0, V - 900, 160, V - 350));
      return;
    }
    case 'wc': case 'wcBlock': {
      // cubicles along the back wall (950 × 1500), basins on the side wall
      const n = Math.max(1, Math.min(6, Math.floor((U - 1200) / 950)));
      const depth = Math.min(1500, V - 1200);
      if (depth < 900) { b.ellipse(S, f.P(U / 2, 330), 190, 200); return; }
      for (let i = 0; i < n; i++) {
        const u0 = 200 + i * 950;
        b.ellipse(S, f.P(u0 + 475, 330), 190, 200);
        if (i > 0) b.line(F, f.P(u0, 0), f.P(u0, depth));
      }
      if (n > 1) b.line(F, f.P(200, depth), f.P(200 + n * 950, depth));
      for (let i = 0; i < Math.min(3, Math.floor((V - 600) / 700)); i++) b.rect(S, f.R(U - 450, depth + 200 + i * 700, U, depth + 700 + i * 700));
      return;
    }
    case 'ot': {
      const c = f.P(U / 2, V / 2);
      b.rect(F, f.R(U / 2 - 300, V / 2 - 1000, U / 2 + 300, V / 2 + 1000));
      b.circle(F, c, 900);
      box(F, 200, 200, 1400, 800);
      box(F, U - 1400, 200, U - 200, 800);
      return;
    }
    case 'scrub': {
      box(S, U / 2 - 1100, 0, U / 2 + 1100, 600);
      for (let i = -1; i <= 1; i++) b.circle(S, f.P(U / 2 + i * 700, 300), 130);
      return;
    }
    case 'recovery': {
      const n = Math.max(1, Math.min(6, Math.floor(U / 1600)));
      for (let i = 0; i < n; i++) box(F, 300 + i * 1600, 0, 1300 + i * 1600, 2100);
      return;
    }
    case 'nurse': {
      box(F, 0, V - 1500, U, V - 900);
      box(F, 0, 0, 600, V - 1500);
      return;
    }
    case 'waiting': {
      const rows = Math.max(1, Math.min(4, Math.floor((V - 1600) / 1300)));
      const len = Math.min(3000, U - 1200);
      if (len < 1000) return;
      for (let i = 0; i < rows; i++) box(F, 600, 600 + i * 1300, 600 + len, 1100 + i * 1300);
      return;
    }
    case 'shop': {
      box(F, 300, 0, U - 300, 450);
      if (V > 4000) box(F, U - 2200, V - 2400, U - 400, V - 1800);
      return;
    }
    case 'lobby': {
      if (U > 3000 && V > 2600) box(F, U / 2 - 1200, 400, U / 2 + 1200, 1100);
      return;
    }
    case 'storage': {
      box(F, 0, 0, U, Math.min(450, V / 3));
      return;
    }
    case 'plant': {
      for (let i = 0; i < Math.min(3, Math.floor(U / 1600)); i++) b.circle(F, f.P(900 + i * 1600, 800), 500);
      if (V > 3000) box(F, 300, V - 1600, Math.min(U - 300, 2700), V - 600);
      return;
    }
    case 'kitchen': {
      box(F, 0, 0, U, 600);
      b.rect(S, f.R(U / 2 - 220, 80, U / 2 + 220, 520));
      return;
    }
    default:
      return;
  }
}

/** Flat rooms (residential / mixed typical): the core-side wall carries the services. */
function drawFlatFixtures(b: Builder, r: PlanRoom, side: 'L' | 'R') {
  const F = ARCH_LAYERS.furn, S = ARCH_LAYERS.san;
  const ir = inset(r.rect, 80);
  const wallX = side === 'L' ? ir.x1 : ir.x0;
  const dir = side === 'L' ? -1 : 1; // into the room from that wall
  const cy = (ir.y0 + ir.y1) / 2;
  if (r.kind === 'bath') {
    const tub = rect(wallX, ir.y0 + 50, wallX + dir * 750, Math.min(ir.y1 - 50, ir.y0 + 1750));
    b.rect(S, tub);
    b.ellipse(S, center(tub), 250, Math.max(300, (tub.y1 - tub.y0) / 2 - 150));
    const bx = wallX + dir * 1150;
    b.rect(S, rect(bx - 250, ir.y1 - 50, bx + 250, ir.y1 - 450));
    b.circle(S, { x: bx, y: ir.y1 - 250 }, 140);
  } else if (r.kind === 'wc') {
    const pan = { x: wallX + dir * 330, y: cy };
    b.rect(S, rect(wallX, cy - 220, wallX + dir * 160, cy + 220));
    b.ellipse(S, pan, 200, 180);
    b.rect(S, rect(wallX + dir * 700, ir.y1 - 40, wallX + dir * 1100, ir.y1 - 360));
  } else if (r.kind === 'kitchen') {
    const counter = rect(wallX, ir.y0, wallX + dir * 600, ir.y1);
    b.rect(F, counter);
    const sx = wallX + dir * 300;
    b.rect(S, rect(sx - 220, cy + 300, sx + 220, cy + 800));
    for (const [ox, oy] of [[-120, -120], [120, -120], [-120, 120], [120, 120]]) b.circle(F, { x: sx + ox, y: cy - 600 + oy }, 85);
  } else if (r.kind === 'master' || r.kind === 'bedroom') {
    const headX = side === 'L' ? ir.x1 : ir.x0;
    const bw = r.kind === 'master' ? 1600 : 1000;
    const span = ir.y1 - ir.y0;
    const by = ir.y0 + span * 0.6;
    if (span > bw + 300) {
      const bed = rect(headX, by - bw / 2, headX + dir * 2000, by + bw / 2);
      b.rect(F, bed);
      b.line(F, { x: headX + dir * 450, y: bed.y0 }, { x: headX + dir * 450, y: bed.y1 });
      // wardrobe 600 deep on the far short wall
      if (span > bw + 1600) b.rect(F, rect(headX, ir.y0, headX + dir * Math.min(1800, Math.abs(ir.x1 - ir.x0) - 200), ir.y0 + 600));
    }
  } else if (r.kind === 'living') {
    const sofaX = side === 'L' ? ir.x1 : ir.x0;
    const len = Math.min(2400, ir.y1 - ir.y0 - 1400);
    if (len > 1200) {
      const sy = ir.y1 - 400 - len;
      b.rect(F, rect(sofaX, sy, sofaX + dir * 850, sy + len));
      b.rect(F, rect(sofaX + dir * 1300, sy + len / 2 - 500, sofaX + dir * 1900, sy + len / 2 + 500));
    }
  }
}

// ─── dimensions + level markers ─────────────────────────────────────────────

/** Three-tier exterior chains on every facade: openings · grid axes · overall. */
function drawExteriorDims(b: Builder, m: PlanModel, ext: Rect, light = false) {
  const B = m.building;
  const facadeOpenings = (axis: 'h' | 'v', at: number) => m.openings.filter((o) => o.axis === axis && Math.abs(o.at - at) < 1 && o.rooms.includes('outside'));
  const chain = (lo: number, hi: number, ops: PlanOpening[]) => {
    const s = new Set([lo, hi]);
    for (const o of ops) { s.add(o.from); s.add(o.to); }
    return [...s].filter((v) => v >= lo && v <= hi).sort((a, c) => a - c);
  };
  const xs = m.grid.x.map((a) => a.value);
  const ys = m.grid.y.map((a) => a.value);
  const tiers = [1200, 2400, 3600];
  // horizontal facades (bottom y0 / top y1): points along x
  for (const [at, base, sign] of [[B.y0, ext.y0, -1], [B.y1, ext.y1, 1]] as const) {
    const lists = [light ? [] : chain(B.x0, B.x1, facadeOpenings('h', at)), xs, [xs[0], xs[xs.length - 1]]];
    lists.forEach((pts, ti) => {
      for (let i = 0; i < pts.length - 1; i++) if (pts[i + 1] - pts[i] >= 50) b.dim({ x: pts[i], y: base }, { x: pts[i + 1], y: base }, sign * tiers[ti], pts[i + 1] - pts[i]);
    });
  }
  // vertical facades (left x0 / right x1): drawn bottom→top, normal towards −x
  for (const [at, base, sign] of [[B.x0, ext.x0, 1], [B.x1, ext.x1, -1]] as const) {
    const lists = [light ? [] : chain(B.y0, B.y1, facadeOpenings('v', at)), ys, [ys[0], ys[ys.length - 1]]];
    lists.forEach((pts, ti) => {
      for (let i = 0; i < pts.length - 1; i++) if (pts[i + 1] - pts[i] >= 50) b.dim({ x: base, y: pts[i] }, { x: base, y: pts[i + 1] }, sign * tiers[ti], pts[i + 1] - pts[i]);
    });
  }
}

/** Clear width × depth of each main room, inside the room near its walls. */
function drawInteriorDims(b: Builder, m: PlanModel) {
  for (const r of m.rooms) {
    if (!r.labelled || CORE_KINDS.has(r.kind) || r.kind === 'corridor' || r.kind === 'atrium' || r.kind === 'lobby') continue;
    if (r.netAreaM2 < 8) continue;
    const c = clearRect(m.walls, r.rect);
    if (c.x1 - c.x0 < 1800 || c.y1 - c.y0 < 1800) continue;
    b.dim({ x: c.x0, y: c.y0 + 350 }, { x: c.x1, y: c.y0 + 350 }, 0, c.x1 - c.x0);
    b.dim({ x: c.x1 - 350, y: c.y0 }, { x: c.x1 - 350, y: c.y1 }, 0, c.y1 - c.y0);
  }
}

/** Finished-floor level marker (▽ ±0.00 / +3.00 …) in the main circulation space. */
function drawLevelMarker(b: Builder, m: PlanModel, o: LevelSheetOptions) {
  const host = m.rooms.find((r) => r.labelled && (r.kind === 'hall' || r.kind === 'corridor' || r.kind === 'lobby')) ?? m.rooms.find((r) => r.labelled);
  if (!host) return;
  const c = labelPoint(host, m);
  const at = { x: c.x + 1400, y: c.y - 250 };
  const vals = o.floors.map((f) => levelText(f * o.storeyMm));
  const txt = vals.length <= 3 ? vals.join(' / ') : `${vals[0]} … ${vals[vals.length - 1]}`;
  b.poly(ARCH_LAYERS.levl, [{ x: at.x - 160, y: at.y + 280 }, { x: at.x + 160, y: at.y + 280 }, { x: at.x, y: at.y }], true);
  b.line(ARCH_LAYERS.levl, { x: at.x - 160, y: at.y + 280 }, { x: at.x + 900, y: at.y + 280 });
  b.text(ARCH_LAYERS.levl, { x: at.x + 220, y: at.y + 360 }, txt, 160, 'left', true);
}

// ─── title block ────────────────────────────────────────────────────────────

export const TB_W = 15000;
export const TB_H = 6400;

export function programLines(p: BuildingProgram, tr: boolean): string[] {
  const t = p.typology ?? 'residential';
  const core = tr
    ? `Çekirdek: ${p.lifts} asansör · ${p.mainStairs} merdiven · ${Math.min(2, p.fireStairs)} yangın merd. + güvenlik holü`
    : `Core: ${p.lifts} lift · ${p.mainStairs} stair · ${Math.min(2, p.fireStairs)} fire stair + lobby`;
  if (t === 'school') return [tr ? `${p.school.classrooms} derslik · ${p.school.labs} laboratuvar · koridor ${p.school.corridorWidthM.toFixed(2)} m` : `${p.school.classrooms} classrooms · ${p.school.labs} labs · corridor ${p.school.corridorWidthM.toFixed(2)} m`, core];
  if (t === 'hospital') return [tr ? `${p.hospital.clinics} poliklinik · ${p.hospital.operatingTheatres} ameliyathane · ${p.hospital.bedLifts} yatak asansörü` : `${p.hospital.clinics} clinics · ${p.hospital.operatingTheatres} OTs · ${p.hospital.bedLifts} bed lifts`, core];
  if (t === 'mall') return [tr ? `${p.mall.shops} mağaza · ${p.mall.atrium ? 'atrium' : 'atriumsuz'} · ${p.mall.escalators} yürüyen merdiven` : `${p.mall.shops} shops · ${p.mall.atrium ? 'atrium' : 'no atrium'} · ${p.mall.escalators} escalators`, core];
  const flats = tr
    ? [`Kat başına ${p.unitsPerFloor} daire × ${p.unitAreaM2} m² brüt · ${p.bedrooms}+1`, `${p.bathrooms} banyo · ${p.wcs} WC · ${p.balconies} balkon / daire`]
    : [`${p.unitsPerFloor} flats per floor × ${p.unitAreaM2} m² gross · ${p.bedrooms} bed`, `${p.bathrooms} bath · ${p.wcs} WC · ${p.balconies} balcony per flat`];
  return [...flats, core];
}

export function drawTitleBlock(b: Builder, p: BuildingProgram, sheetTitle: string, lang: 'tr' | 'en', at: Point, floorNames: string[], nFloors: number) {
  const tr = lang === 'tr';
  const T = ARCH_LAYERS.ttlb;
  const W = TB_W, H = TB_H;
  const box = rect(at.x, at.y, at.x + W, at.y + H);
  b.rect(T, box);
  b.line(T, { x: box.x0, y: box.y1 - 1100 }, { x: box.x1, y: box.y1 - 1100 });
  b.line(T, { x: box.x0 + 9600, y: box.y0 }, { x: box.x0 + 9600, y: box.y1 - 1100 });
  const typ = TYPOLOGY_NAMES[p.typology ?? 'residential'];
  b.text(T, { x: box.x0 + 300, y: box.y1 - 750 }, `${tr ? `${p.floors} KATLI ${typ.tr.toLocaleUpperCase('tr')} PROJESİ` : `${p.floors}-STOREY ${typ.en.toUpperCase()}`} — ${sheetTitle}`, 360, 'left', true);
  const list = floorNames.length > 8 ? `${floorNames[0]} … ${floorNames[floorNames.length - 1]}` : floorNames.join(', ');
  const lines = [
    tr ? 'Ölçek 1:100 · ölçüler m · alanlar net m²' : 'Scale 1:100 · dimensions in m · net areas in m²',
    tr ? `Kat listesi: ${list}${nFloors > 1 ? ' (tipik)' : ''}` : `Floors: ${list}${nFloors > 1 ? ' (typical)' : ''}`,
    ...programLines(p, tr),
    tr ? `Kat yüksekliği ${p.storeyHeightM.toFixed(2)} m · ${p.basements} bodrum` : `Storey ${p.storeyHeightM.toFixed(2)} m · ${p.basements} basement(s)`,
    tr ? 'Yöntem: Heuristic (AluCAD archPlan) · PAİY, BYKHY, TS 9111, Neufert' : 'Method: Heuristic (AluCAD archPlan) · PAİY, BYKHY, TS 9111, Neufert',
    tr ? 'Ön tasarım — statik / tesisat projesi değildir' : 'Preliminary design — not a structural / MEP design',
  ];
  lines.forEach((t, i) => b.text(T, { x: box.x0 + 300, y: box.y1 - 1600 - i * 560 }, t, 200, 'left'));
  // legend
  const lx = box.x0 + 9900;
  b.text(T, { x: lx, y: box.y1 - 1600 }, tr ? 'LEJANT' : 'LEGEND', 230, 'left', true);
  const rows: Array<[string, (y: number) => void]> = [
    [tr ? 'Dış / iç duvar' : 'Ext. / int. wall', (y) => b.hatch(ARCH_LAYERS.wallFill, rect(lx, y, lx + 600, y + 300), 'SOLID')],
    [tr ? 'Betonarme perde' : 'RC shear wall', (y) => { b.hatch(ARCH_LAYERS.rcFill, rect(lx, y, lx + 600, y + 300), 'ANSI31', 18); b.rect(ARCH_LAYERS.rcWall, rect(lx, y, lx + 600, y + 300)); }],
    [tr ? 'Kolon' : 'Column', (y) => b.hatch(ARCH_LAYERS.cols, rect(lx + 150, y, lx + 450, y + 300), 'SOLID')],
    [tr ? 'Tesisat / basınç şaftı' : 'Service / press. shaft', (y) => { b.rect(ARCH_LAYERS.shaft, rect(lx, y, lx + 600, y + 300)); b.line(ARCH_LAYERS.shaft, { x: lx, y }, { x: lx + 600, y: y + 300 }); }],
    [tr ? 'Merdiven / asansör' : 'Stair / lift', (y) => { for (let i = 0; i < 4; i++) b.line(ARCH_LAYERS.stair, { x: lx + i * 150, y }, { x: lx + i * 150, y: y + 300 }); }],
    [tr ? 'Islak hacim' : 'Wet room', (y) => b.hatch(ARCH_LAYERS.patt, rect(lx, y, lx + 600, y + 300), 'CROSS', 30)],
    [tr ? 'Kapı / pencere (tip kodu)' : 'Door / window (type code)', (y) => { b.arc(T, { x: lx, y }, 300, 0, Math.PI / 2); b.line(T, { x: lx, y }, { x: lx, y: y + 300 }); b.line(T, { x: lx + 350, y: y + 150 }, { x: lx + 600, y: y + 150 }); }],
  ];
  rows.forEach(([label, draw], i) => {
    const y = box.y1 - 2200 - i * 580;
    draw(y);
    b.text(T, { x: lx + 800, y: y + 60 }, label, 180, 'left');
  });
}
