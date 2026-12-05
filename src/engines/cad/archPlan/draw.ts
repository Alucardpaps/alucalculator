/**
 * AluCAD — plan model → editable 2D kernel entities (pure, no React).
 *
 * Drawing conventions after ISO 128 / ISO 7519 (architectural plans): walls as the exact
 * outline of the wall union with a solid poché, door leaves with 90° swing arcs, windows as
 * sill + glass lines inside the wall opening, dog-leg stairs with treads and a walking line
 * ending in an arrow, grid axes with bubbles, chain + overall dimensions, room names with
 * net areas, a north arrow and a title block. Layer names follow the AIA / ISO 13567 style
 * (A-WALL, A-DOOR, A-GLAZ …). Entity colours are drawing (ACI-like) colours; the canvas maps
 * them to the active theme (canvasTheme.displayColor).
 */

import type { CadEntity, GeometryType, Layer, Point } from '@/cad/kernel/types';
import type { BuildingProgram } from './brief';
import { wallOutline, type Rect, rect, center, bbox } from './geometry';
import type { PlanModel, PlanOpening, PlanRoom, PlanStair } from './layout';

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
  wall: L('wall', 'A-WALL', '#e7edf4', 'CONTINUOUS', 2),
  wallFill: L('wall-patt', 'A-WALL-PATT', '#6b7480'),
  door: L('door', 'A-DOOR', '#22d3ee'),
  glaz: L('glaz', 'A-GLAZ', '#38bdf8'),
  stair: L('stair', 'A-FLOR-STRS', '#a3e635'),
  lift: L('lift', 'A-FLOR-EVTR', '#a3e635'),
  balc: L('balc', 'A-FLOR-BALC', '#94a3b8'),
  fixt: L('fixt', 'A-FLOR-FIXT', '#94a3b8'),
  patt: L('patt', 'A-FLOR-PATT', '#475569'),
  area: L('area', 'A-AREA-IDEN', '#fbbf24'),
  text: L('text', 'A-ANNO-TEXT', '#e7edf4'),
  dims: L('dims', 'A-ANNO-DIMS', '#f59e0b'),
  grid: L('grid', 'S-GRID', '#ef4444', 'CENTER'),
  gridTag: L('grid-tag', 'S-GRID-IDEN', '#ef4444'),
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

class Builder {
  readonly out: CadEntity[] = [];
  private n = 0;
  constructor(private readonly prefix: string, private readonly dx = 0, private readonly dy = 0) {}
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

export interface DrawOptions {
  lang?: 'tr' | 'en';
  /** prefix for entity ids (must be unique per insert) */
  idPrefix?: string;
}

/** All sheets for a plan model: one typical floor, or one sheet per floor. */
export function drawPlan(model: PlanModel, opts: DrawOptions = {}): CadEntity[] {
  const lang = opts.lang ?? 'tr';
  const prefix = opts.idPrefix ?? 'arch';
  const p = model.program;
  const sheetW = model.building.x1 - model.building.x0 + 22000;
  const sheets = p.sheets === 'perFloor' ? p.floors : 1;
  const all: CadEntity[] = [];
  for (let f = 0; f < sheets; f++) {
    const b = new Builder(`${prefix}-f${f + 1}`, f * sheetW, 0);
    const title = sheets === 1
      ? (lang === 'tr' ? `TİPİK KAT PLANI (${p.floors > 1 ? `1.–${p.floors}.` : '1.'} KAT)` : `TYPICAL FLOOR PLAN (FLOORS 1–${p.floors})`)
      : (lang === 'tr' ? `${f + 1}. KAT PLANI` : `FLOOR ${f + 1} PLAN`);
    drawSheet(b, model, title, lang, f + 1);
    all.push(...b.out);
  }
  return all;
}

function drawSheet(b: Builder, m: PlanModel, sheetTitle: string, lang: 'tr' | 'en', floorNo: number) {
  const tr = lang === 'tr';
  const roomsById = new Map(m.rooms.map((r) => [r.id, r]));

  // ── walls: exact outline + solid poché ─────────────────────────────────────
  const cuts = m.openings.map(openingCut);
  // one SOLID hatch per connected wall region (with holes), not one per grid strip: a 7-floor
  // plan had 1 260 wall hatches, which made the 2D editor and its feature tree crawl
  const { segments, regions } = wallOutline(m.walls.map((w) => w.rect), cuts);
  for (const r of regions) b.hatchRegion(ARCH_LAYERS.wallFill, r.outer, r.holes, 'SOLID');
  for (const s of segments) b.line(ARCH_LAYERS.wall, s.a, s.b);

  // ── wet-room floor pattern ────────────────────────────────────────────────
  for (const r of m.rooms) {
    if (r.kind !== 'bath' && r.kind !== 'wc') continue;
    b.hatch(ARCH_LAYERS.patt, inset(r.rect, 60), 'CROSS', 95);
  }

  // ── openings ───────────────────────────────────────────────────────────────
  for (const o of m.openings) drawOpening(b, o, roomsById);

  // ── stairs, lifts, balconies, fixtures ────────────────────────────────────
  for (const s of m.stairs) drawStair(b, s, tr);
  for (const lf of m.lifts) drawLift(b, lf.clear);
  for (const bal of m.balconies) {
    b.rect(ARCH_LAYERS.balc, bal.rect);
    const unit = m.units.find((u) => u.id === bal.unitId);
    // railing line 100 mm inside the slab edge, parallel to the facade
    if (unit) {
      const x = unit.side === 'L' ? bal.rect.x0 + 100 : bal.rect.x1 - 100;
      b.line(ARCH_LAYERS.balc, { x, y: bal.rect.y0 }, { x, y: bal.rect.y1 });
    }
    const c = center(bal.rect);
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y + 120 }, tr ? 'BALKON' : 'BALCONY', 170);
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y - 200 }, fmtM2(bal.areaM2), 140);
  }
  for (const u of m.units) {
    for (const id of u.roomIds) {
      const r = roomsById.get(id)!;
      drawFixtures(b, r, u.side);
    }
  }

  // ── labels ──────────────────────────────────────────────────────────────────
  const spaceArea = new Map<string, number>();
  for (const r of m.rooms) spaceArea.set(r.spaceId, (spaceArea.get(r.spaceId) ?? 0) + r.netAreaM2);
  for (const r of m.rooms) {
    if (!r.labelled) continue;
    if (r.kind === 'stair' || r.kind === 'fireStair' || r.kind === 'lift') continue; // labelled by their symbols
    const c = labelPoint(r, m);
    const size = r.kind === 'wc' ? 150 : r.kind === 'bath' || r.kind === 'storage' ? 170 : 220;
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y + size * 0.35 }, tr ? r.label.tr : r.label.en, size, 'center', true);
    b.text(ARCH_LAYERS.area, { x: c.x, y: c.y - size * 0.95 }, fmtM2(Math.round((spaceArea.get(r.spaceId) ?? r.netAreaM2) * 100) / 100), size * 0.8);
  }
  for (const u of m.units) {
    const living = u.roomIds.map((id) => roomsById.get(id)!).find((r) => r.kind === 'living');
    if (!living) continue;
    const c = labelPoint(living, m);
    b.text(ARCH_LAYERS.text, { x: c.x, y: c.y + 900 }, `${tr ? 'DAİRE' : 'FLAT'} ${floorNo}${String(u.index).padStart(2, '0')}`, 320, 'center', true);
    b.text(ARCH_LAYERS.text, { x: c.x, y: c.y + 560 }, `${m.program.bedrooms}+1 · ${u.grossAreaM2.toFixed(0)} m²`, 200);
  }

  // ── grid axes ───────────────────────────────────────────────────────────────
  const ext = bbox([m.building, ...m.balconies.map((x) => x.rect)]);
  const over = 1800, bubble = 450;
  const gy0 = ext.y0 - 5200, gy1 = ext.y1 + over;
  const gx0 = ext.x0 - 5200, gx1 = ext.x1 + over;
  for (const ax of m.grid.x) {
    b.line(ARCH_LAYERS.grid, { x: ax.value, y: gy0 }, { x: ax.value, y: gy1 });
    for (const y of [gy0 - bubble, gy1 + bubble]) {
      b.circle(ARCH_LAYERS.gridTag, { x: ax.value, y }, bubble);
      b.text(ARCH_LAYERS.gridTag, { x: ax.value, y: y - 150 }, ax.label, 400, 'center', true);
    }
  }
  for (const ax of m.grid.y) {
    b.line(ARCH_LAYERS.grid, { x: gx0, y: ax.value }, { x: gx1, y: ax.value });
    for (const x of [gx0 - bubble, gx1 + bubble]) {
      b.circle(ARCH_LAYERS.gridTag, { x, y: ax.value }, bubble);
      b.text(ARCH_LAYERS.gridTag, { x, y: ax.value - 150 }, ax.label, 400, 'center', true);
    }
  }

  // ── dimensions: chain (grid) + overall, bottom and left; unit strip chain on top ──
  const yb = ext.y0;
  const xs = m.grid.x.map((a) => a.value);
  for (let i = 0; i < xs.length - 1; i++) b.dim({ x: xs[i], y: yb }, { x: xs[i + 1], y: yb }, -1800, xs[i + 1] - xs[i]);
  b.dim({ x: xs[0], y: yb }, { x: xs[xs.length - 1], y: yb }, -3300, xs[xs.length - 1] - xs[0]);
  const xl = ext.x0;
  const ys = m.grid.y.map((a) => a.value);
  // vertical dims drawn bottom→top have their normal towards −x: positive offset = left
  for (let i = 0; i < ys.length - 1; i++) b.dim({ x: xl, y: ys[i] }, { x: xl, y: ys[i + 1] }, 1800, ys[i + 1] - ys[i]);
  b.dim({ x: xl, y: ys[0] }, { x: xl, y: ys[ys.length - 1] }, 3300, ys[ys.length - 1] - ys[0]);
  const top = m.units.find((u) => u.side === 'L' && u.endRow && u.rect.y1 >= m.building.y1 - 1) ?? m.units[0];
  if (top) {
    const rs = top.roomIds.map((id) => roomsById.get(id)!);
    const cutsX = Array.from(new Set(rs.flatMap((r) => [r.rect.x0, r.rect.x1]))).sort((a, c) => a - c);
    const yt = ext.y1;
    for (let i = 0; i < cutsX.length - 1; i++) b.dim({ x: cutsX[i], y: yt }, { x: cutsX[i + 1], y: yt }, 1200, cutsX[i + 1] - cutsX[i]);
  }

  // ── north arrow ─────────────────────────────────────────────────────────────
  const na = { x: gx0 - 600, y: gy1 + 2600 };
  b.circle(ARCH_LAYERS.ttlb, na, 900);
  b.poly(ARCH_LAYERS.ttlb, [{ x: na.x, y: na.y + 900 }, { x: na.x + 380, y: na.y - 700 }, { x: na.x, y: na.y - 350 }, { x: na.x - 380, y: na.y - 700 }], true);
  b.hatch(ARCH_LAYERS.ttlb, rect(na.x - 60, na.y - 350, na.x + 60, na.y + 700), 'SOLID');
  b.text(ARCH_LAYERS.ttlb, { x: na.x, y: na.y + 1150 }, 'N', 450, 'center', true);

  // ── title block + legend ───────────────────────────────────────────────────
  drawTitleBlock(b, m, sheetTitle, lang, { x: gx1 + bubble * 2 - 14000, y: gy0 - bubble * 2 - 5600 }, floorNo);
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
  if (r.kind === 'hall') {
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
  return c;
}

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
  const into = o.swingInto ? rooms.get(o.swingInto) : undefined;
  if (!into) return;
  const c = center(into.rect);
  // +1 when the swing room lies on the positive side of the wall line
  const sgn = o.axis === 'v' ? (c.x > o.at ? 1 : -1) : (c.y > o.at ? 1 : -1);
  const w = o.to - o.from;
  const hingeS = o.hinge === 'to' ? o.to : o.from;
  const otherS = o.hinge === 'to' ? o.from : o.to;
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
  // flight 1 (t ∈ [0, fw]) and flight 2 (t ∈ [wid − fw, wid]) treads
  for (let i = 0; i <= treads; i++) {
    const sv = sStart + i * s.goingMm;
    b.line(ARCH_LAYERS.stair, P(sv, 0), P(sv, fw));
    b.line(ARCH_LAYERS.stair, P(sv, wid - fw), P(sv, wid));
  }
  // well between the flights
  b.poly(ARCH_LAYERS.stair, [P(sStart, fw), P(sTop, fw), P(sTop, wid - fw), P(sStart, wid - fw)], true);
  // landing edge
  b.line(ARCH_LAYERS.stair, P(sTop, 0), P(sTop, wid));
  // walking line: up flight 1, across the landing, down flight 2, arrow at the end
  const tm1 = fw / 2, tm2 = wid - fw / 2, sl = sTop + landingDepth / 2;
  b.poly(ARCH_LAYERS.stair, [P(sStart + s.goingMm / 2, tm1), P(sl, tm1), P(sl, tm2), P(sStart + s.goingMm * 1.5, tm2)], false);
  const tip = P(sStart + s.goingMm * 1.5, tm2);
  const back1 = P(sStart + s.goingMm * 1.5 + 260, tm2 - 110);
  const back2 = P(sStart + s.goingMm * 1.5 + 260, tm2 + 110);
  b.poly(ARCH_LAYERS.stair, [back1, tip, back2], false);
  b.circle(ARCH_LAYERS.stair, P(sStart + s.goingMm / 2, tm1), 60);
  // cut (break) line across flight 1
  b.line(ARCH_LAYERS.stair, P(sStart + flightLen * 0.55, 0), P(sStart + flightLen * 0.75, fw));
  // labels
  const lbl = P(Math.max(400, sStart / 2), wid / 2);
  const name = s.kind === 'fire' ? (tr ? 'YANGIN MERDİVENİ' : 'FIRE STAIR') : tr ? 'MERDİVEN' : 'STAIR';
  b.text(ARCH_LAYERS.area, { x: lbl.x, y: lbl.y + 60 }, name, s.kind === 'fire' ? 170 : 200, 'center', true);
  b.text(ARCH_LAYERS.area, { x: lbl.x, y: lbl.y - 220 }, `${s.risers}×${s.riserMm.toFixed(1)}/${s.goingMm}`, 140);
}

function drawLift(b: Builder, clear: Rect) {
  const L = ARCH_LAYERS.lift;
  // car 1100 × 1400 at the door side (x0), counterweight at the back
  const car = rect(clear.x0 + 150, (clear.y0 + clear.y1) / 2 - 550, clear.x0 + 150 + 1400, (clear.y0 + clear.y1) / 2 + 550);
  b.rect(L, car);
  b.line(L, { x: car.x0, y: car.y0 }, { x: car.x1, y: car.y1 });
  b.line(L, { x: car.x0, y: car.y1 }, { x: car.x1, y: car.y0 });
  b.rect(L, rect(clear.x1 - 300, car.y0 + 150, clear.x1 - 120, car.y1 - 150));
  const c = center(clear);
  b.text(ARCH_LAYERS.area, { x: c.x + 250, y: clear.y1 - 330 }, 'ASANSÖR / LIFT', 140, 'center', true);
}

function drawFixtures(b: Builder, r: PlanRoom, side: 'L' | 'R') {
  const F = ARCH_LAYERS.fixt;
  const ir = inset(r.rect, 80);
  // the core-side wall of a service room (opposite its corridor door)
  const wallX = side === 'L' ? ir.x1 : ir.x0;
  const dir = side === 'L' ? -1 : 1; // into the room from that wall
  const cy = (ir.y0 + ir.y1) / 2;
  if (r.kind === 'bath') {
    // bathtub 750 deep against the core wall, washbasin and WC pan along the corridor side
    const tub = rect(wallX, ir.y0 + 50, wallX + dir * 750, Math.min(ir.y1 - 50, ir.y0 + 1750));
    b.rect(F, tub);
    b.ellipse(F, center(tub), 250, Math.max(300, (tub.y1 - tub.y0) / 2 - 150));
    const bx = wallX + dir * 1150;
    b.rect(F, rect(bx - 250, ir.y1 - 50, bx + 250, ir.y1 - 450));
    b.circle(F, { x: bx, y: ir.y1 - 250 }, 140);
  } else if (r.kind === 'wc') {
    const pan = { x: wallX + dir * 330, y: cy };
    b.rect(F, rect(wallX, cy - 220, wallX + dir * 160, cy + 220));
    b.ellipse(F, pan, 200, 180);
    b.rect(F, rect(wallX + dir * 700, ir.y1 - 40, wallX + dir * 1100, ir.y1 - 360));
  } else if (r.kind === 'kitchen') {
    // counter 600 deep along the core wall, sink and 4-ring hob
    const counter = rect(wallX, ir.y0, wallX + dir * 600, ir.y1);
    b.rect(F, counter);
    const sx = wallX + dir * 300;
    b.rect(F, rect(sx - 220, cy + 300, sx + 220, cy + 800));
    for (const [ox, oy] of [[-120, -120], [120, -120], [-120, 120], [120, 120]]) b.circle(F, { x: sx + ox, y: cy - 600 + oy }, 85);
  } else if (r.kind === 'master' || r.kind === 'bedroom') {
    // bed with its head against the corridor wall (the room's core-side edge)
    const headX = side === 'L' ? ir.x1 : ir.x0;
    const bw = r.kind === 'master' ? 1600 : 1000;
    const span = ir.y1 - ir.y0;
    const by = ir.y0 + span * 0.6;
    if (span > bw + 300) {
      const bed = rect(headX, by - bw / 2, headX + dir * 2000, by + bw / 2);
      b.rect(F, bed);
      b.line(F, { x: headX + dir * 450, y: bed.y0 }, { x: headX + dir * 450, y: bed.y1 });
    }
  } else if (r.kind === 'living') {
    // sofa along the room's far short wall + coffee table
    const sofaX = side === 'L' ? ir.x1 : ir.x0;
    const len = Math.min(2400, ir.y1 - ir.y0 - 1400);
    if (len > 1200) {
      const sy = ir.y1 - 400 - len;
      b.rect(F, rect(sofaX, sy, sofaX + dir * 850, sy + len));
      b.rect(F, rect(sofaX + dir * 1300, sy + len / 2 - 500, sofaX + dir * 1900, sy + len / 2 + 500));
    }
  }
}

function drawTitleBlock(b: Builder, m: PlanModel, sheetTitle: string, lang: 'tr' | 'en', at: Point, floorNo: number) {
  const tr = lang === 'tr';
  const p: BuildingProgram = m.program;
  const T = ARCH_LAYERS.ttlb;
  const W = 14000, H = 5200;
  const box = rect(at.x, at.y, at.x + W, at.y + H);
  b.rect(T, box);
  b.line(T, { x: box.x0, y: box.y1 - 1100 }, { x: box.x1, y: box.y1 - 1100 });
  b.line(T, { x: box.x0 + 9000, y: box.y0 }, { x: box.x0 + 9000, y: box.y1 - 1100 });
  b.text(T, { x: box.x0 + 300, y: box.y1 - 750 }, tr ? `${p.floors} KATLI KONUT PROJESİ — ${sheetTitle}` : `${p.floors}-STOREY RESIDENTIAL — ${sheetTitle}`, 380, 'left', true);
  const floorsList = Array.from({ length: p.floors }, (_, i) => (tr ? `${i + 1}. Kat` : `Floor ${i + 1}`)).join(', ');
  const lines = tr
    ? [
        `Ölçek 1:100 · ölçüler m · alanlar net m²`,
        `Kat listesi: ${floorsList}${p.sheets === 'typical' ? ' (tipik)' : ` — bu pafta: ${floorNo}. Kat`}`,
        `Kat başına ${p.unitsPerFloor} daire × ${p.unitAreaM2} m² brüt · ${p.bedrooms}+1`,
        `${p.bathrooms} banyo · ${p.wcs} WC · ${p.balconies} balkon / daire`,
        `Çekirdek: ${p.lifts} asansör · ${p.mainStairs} merdiven · ${Math.min(2, p.fireStairs)} yangın merd.`,
        `Yöntem: Heuristic (AluCAD archPlan) · PAİY 2017, BYKHY, TS 9111, Neufert`,
      ]
    : [
        `Scale 1:100 · dimensions in m · net areas in m²`,
        `Floors: ${floorsList}${p.sheets === 'typical' ? ' (typical)' : ` — this sheet: floor ${floorNo}`}`,
        `${p.unitsPerFloor} flats per floor × ${p.unitAreaM2} m² gross · ${p.bedrooms} bed`,
        `${p.bathrooms} bath · ${p.wcs} WC · ${p.balconies} balcony per flat`,
        `Core: ${p.lifts} lift · ${p.mainStairs} stair · ${Math.min(2, p.fireStairs)} fire stair`,
        `Method: Heuristic (AluCAD archPlan) · PAİY 2017, BYKHY, TS 9111, Neufert`,
      ];
  lines.forEach((t, i) => b.text(T, { x: box.x0 + 300, y: box.y1 - 1600 - i * 600 }, t, 210, 'left'));
  // legend
  const lx = box.x0 + 9300;
  b.text(T, { x: lx, y: box.y1 - 1600 }, tr ? 'LEJANT' : 'LEGEND', 230, 'left', true);
  const rows: Array<[string, (y: number) => void]> = [
    [tr ? 'Betonarme / duvar' : 'Wall', (y) => b.hatch(ARCH_LAYERS.wallFill, rect(lx, y, lx + 600, y + 300), 'SOLID')],
    [tr ? 'Merdiven' : 'Stair', (y) => { for (let i = 0; i < 4; i++) b.line(ARCH_LAYERS.stair, { x: lx + i * 150, y }, { x: lx + i * 150, y: y + 300 }); }],
    [tr ? 'Asansör' : 'Lift', (y) => { b.rect(ARCH_LAYERS.lift, rect(lx, y, lx + 600, y + 300)); b.line(ARCH_LAYERS.lift, { x: lx, y }, { x: lx + 600, y: y + 300 }); b.line(ARCH_LAYERS.lift, { x: lx, y: y + 300 }, { x: lx + 600, y }); }],
    [tr ? 'Islak hacim' : 'Wet room', (y) => b.hatch(ARCH_LAYERS.patt, rect(lx, y, lx + 600, y + 300), 'CROSS', 30)],
    [tr ? 'Kapı / pencere' : 'Door / window', (y) => { b.arc(T, { x: lx, y }, 300, 0, Math.PI / 2); b.line(T, { x: lx, y }, { x: lx, y: y + 300 }); b.line(T, { x: lx + 350, y: y + 150 }, { x: lx + 600, y: y + 150 }); }],
  ];
  rows.forEach(([label, draw], i) => {
    const y = box.y1 - 2300 - i * 560;
    draw(y);
    b.text(T, { x: lx + 800, y: y + 60 }, label, 190, 'left');
  });
}
