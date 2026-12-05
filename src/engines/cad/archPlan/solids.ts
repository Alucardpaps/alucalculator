/**
 * AluCAD — building model → 3D solids (pure, no Three.js, integer mm).
 *
 * The 3D model is derived from the same BuildingModel as the drawings (not by re-reading 2D
 * lines), so plans, sections, elevations and the 3D model always agree:
 *  · walls per class (exterior / interior / RC core / lift shaft) with the doors and windows
 *    cut out: the storey height is split into bands at every sill and head level, and in each
 *    band the wall plan rectangles minus the openings of that band are merged into as few
 *    boxes as possible (geometry.ts coverGrid) — no per-segment meshes, no CSG;
 *  · floor slabs with stair wells, voids and shafts left open; balcony slabs + railings;
 *  · columns of the shared structural grid; stairs as stepped solids (same geometry as the
 *    sections); roof per the brief (flat terrace with parapets and core overruns, or a
 *    gable / hip / mono-pitch roof — sheets.ts ROOF_PITCH, EAVE_MM).
 *
 * Members never overlap (architect's rule "one runs through, the other stops at its face"):
 * columns are whole; RC core walls stop at columns; lift shafts at columns and core walls;
 * exterior walls at columns and RC walls; interior walls at all of those. Walls stand on their
 * own floor slab and stop under the next one; slabs and roofs follow the real outline (wings,
 * courtyard left open, lower halls roofed at their own height) — not the bounding box.
 *
 * Output: one SolidGroup per floor and class with a stable key and Turkish / English names
 * ("2. Kat / Dış duvarlar"), and groupMesh() for flat-shaded triangle arrays in the design
 * studio's axes (X = plan x, Y = up, Z = −plan y, mm). Heuristic tier — preliminary massing
 * of the drawn scheme; opening heights from rules.ts OPENING_HEIGHTS.
 */

import type { BuildingModel } from './building';
import { bbox, coverGrid, gridRects, rect, type Rect } from './geometry';
import type { PlanModel, PlanOpening } from './model';
import { OPENING_HEIGHTS, STRUCT } from './rules';
import { roofGeom, EAVE_MM } from './sheets';
import { openingRect } from './structure';
import { levelFootprint } from './site';

export interface Box3 { x0: number; y0: number; z0: number; x1: number; y1: number; z1: number }
/** A triangle in plan coordinates (x, y, z = height), mm. */
export type Tri = [[number, number, number], [number, number, number], [number, number, number]];

export type SolidClass = 'wallExt' | 'wallInt' | 'core' | 'lift' | 'columns' | 'slab' | 'stairs' | 'roof';

export interface SolidGroup {
  key: string;
  /** floor index (0 = ground, negative = basements); the roof uses the top floor + 1 */
  floor: number;
  cls: SolidClass;
  name: { tr: string; en: string };
  levelName: { tr: string; en: string };
  color: string;
  boxes: Box3[];
  tris: Tri[];
}

export const SOLID_CLASS_NAMES: Record<SolidClass, { tr: string; en: string }> = {
  wallExt: { tr: 'Dış duvarlar', en: 'Exterior walls' },
  wallInt: { tr: 'İç duvarlar', en: 'Interior walls' },
  core: { tr: 'Perde / çekirdek', en: 'RC core walls' },
  lift: { tr: 'Asansör kuyusu', en: 'Lift shaft' },
  columns: { tr: 'Kolonlar', en: 'Columns' },
  slab: { tr: 'Döşeme ve balkonlar', en: 'Slab and balconies' },
  stairs: { tr: 'Merdivenler', en: 'Stairs' },
  roof: { tr: 'Çatı', en: 'Roof' },
};

/** Display colours (sRGB hex, 3D material only — not UI chrome). */
export const SOLID_COLORS: Record<SolidClass, string> = {
  wallExt: '#d8cbb3', wallInt: '#ece8e1', core: '#a3aab3', lift: '#8b95a1', columns: '#7b8591',
  slab: '#b9bfc6', stairs: '#c9c2b6', roof: '#a5533a',
};

/** Level label for the studio tree ("2. Kat", "Zemin kat", "1. Bodrum"). */
export function levelLabel(f: number): { tr: string; en: string } {
  if (f < 0) return { tr: `${-f}. Bodrum`, en: `Basement ${-f}` };
  if (f === 0) return { tr: 'Zemin kat', en: 'Ground floor' };
  return { tr: `${f}. Kat`, en: `Floor ${f}` };
}

const box = (r: Rect, z0: number, z1: number): Box3 => ({ x0: r.x0, y0: r.y0, z0, x1: r.x1, y1: r.y1, z1 });

/** Vertical extent of an opening above its floor (mm). */
export function openingHeights(m: PlanModel, o: PlanOpening, wallTop: number): [number, number] {
  const cap = (z: number) => Math.min(z, wallTop - 100);
  if (o.kind === 'window') {
    const shop = o.rooms.some((id) => m.rooms.find((r) => r.id === id)?.kind === 'shop');
    return shop ? [300, cap(OPENING_HEIGHTS.shopfrontHeadM * 1000)] : [OPENING_HEIGHTS.windowSillM * 1000, cap(OPENING_HEIGHTS.windowHeadM * 1000)];
  }
  if (o.kind === 'entrance' || o.kind === 'opening') return [0, cap(2400)];
  return [0, cap(OPENING_HEIGHTS.doorM * 1000)];
}

/**
 * Wall boxes of one class for one storey (z relative to the floor), openings cut and the
 * plan rectangles of higher-priority members (`stopAt`: columns, RC walls …) taken out, so
 * this class stops at their faces.
 */
function wallBoxes(m: PlanModel, walls: Rect[], wallTop: number, withOpenings = true, stopAt: Rect[] = []): Box3[] {
  if (!walls.length) return [];
  const ops = withOpenings ? m.openings.map((o) => ({ r: openingRect(o, 5), h: openingHeights(m, o, wallTop) })) : [];
  const zs = Array.from(new Set([0, wallTop, ...ops.flatMap((o) => o.h)].filter((z) => z >= 0 && z <= wallTop))).sort((a, b) => a - b);
  const out: Box3[] = [];
  for (let i = 0; i < zs.length - 1; i++) {
    const za = zs[i], zb = zs[i + 1];
    const cuts = ops.filter((o) => o.h[0] <= za && o.h[1] >= zb).map((o) => o.r);
    for (const r of gridRects(coverGrid(walls, [...cuts, ...stopAt]))) out.push(box(r, za, zb));
  }
  // merge vertically stacked boxes with the same plan rectangle (fewer triangles)
  const key = (b: Box3) => `${b.x0},${b.y0},${b.x1},${b.y1}`;
  const byKey = new Map<string, Box3[]>();
  for (const b of out) (byKey.get(key(b)) ?? byKey.set(key(b), []).get(key(b))!).push(b);
  const merged: Box3[] = [];
  for (const list of byKey.values()) {
    list.sort((a, b) => a.z0 - b.z0);
    let cur = { ...list[0] };
    for (const b of list.slice(1)) {
      if (b.z0 === cur.z1) cur.z1 = b.z1;
      else { merged.push(cur); cur = { ...b }; }
    }
    merged.push(cur);
  }
  return merged;
}

/** Stepped solid of a dog-leg stair for one storey (mirrors sheets.ts drawSection). */
function stairBoxes(m: PlanModel, storeyMm: number): Box3[] {
  const out: Box3[] = [];
  for (const s of m.stairs) {
    const alongX = s.run === 'x';
    const len = alongX ? s.clear.x1 - s.clear.x0 : s.clear.y1 - s.clear.y0;
    const c0 = alongX ? s.clear.x0 : s.clear.y0;
    const U = (sv: number) => c0 + (s.landingAt === 'low' ? sv : len - sv);
    const fw = s.flightWidthMm;
    const lat1: [number, number] = alongX ? [s.clear.y0, s.clear.y0 + fw] : [s.clear.x0, s.clear.x0 + fw];
    const lat2: [number, number] = alongX ? [s.clear.y1 - fw, s.clear.y1] : [s.clear.x1 - fw, s.clear.x1];
    const latAll: [number, number] = alongX ? [s.clear.y0, s.clear.y1] : [s.clear.x0, s.clear.x1];
    const mk = (a: number, b: number, lat: [number, number], z0: number, z1: number) => {
      const u0 = Math.min(U(a), U(b)), u1 = Math.max(U(a), U(b));
      if (u1 - u0 < 1 || z1 - z0 < 1) return;
      out.push(alongX ? { x0: u0, x1: u1, y0: lat[0], y1: lat[1], z0, z1 } : { x0: lat[0], x1: lat[1], y0: u0, y1: u1, z0, z1 });
    };
    const n1 = Math.ceil(s.risers / 2), n2 = s.risers - n1;
    const treads = n1 - 1;
    const sTop = len - fw, sStart = sTop - treads * s.goingMm;
    // flight 1: solid steps from the floor
    for (let i = 0; i < treads; i++) mk(sStart + i * s.goingMm, sStart + (i + 1) * s.goingMm, lat1, 0, (i + 1) * s.riserMm);
    // half landing (180 mm slab) across both flights
    const zl = n1 * s.riserMm;
    mk(sTop, len, latAll, zl - 180, zl);
    // flight 2 back toward the start: stepped soffit slab 200 mm
    for (let j = 0; j < n2 - 1; j++) {
      const top = zl + (j + 1) * s.riserMm;
      mk(sTop - (j + 1) * s.goingMm, sTop - j * s.goingMm, lat2, Math.max(zl - 180, top - s.riserMm - 200), Math.min(top, storeyMm));
    }
  }
  return out;
}

/** Footprint pieces to the outer face of the exterior walls (wings + halls, or the building box). */
function footprint(m: PlanModel): Rect[] {
  return levelFootprint(m);
}

/** Slab of one floor (z relative to the floor level: −slab … 0), with wells left open. */
function slabBoxes(m: PlanModel, slabMm: number, openWells: boolean, pieces: Rect[] = footprint(m)): Box3[] {
  const holes: Rect[] = [...m.voids, ...m.shafts.map((s) => s.rect), ...m.lifts.map((l) => l.clear)];
  if (openWells) holes.push(...m.rooms.filter((r) => r.kind === 'stair' || r.kind === 'fireStair').map((r) => r.rect));
  return gridRects(coverGrid(pieces, holes)).map((r) => box(r, -slabMm, 0));
}

/**
 * Parapet ring (plan rectangles) of a set of roof pieces: the outline band of width t of their
 * union (union minus its erosion by t), so no parapet runs between two wings that touch or
 * overlap. `keepOut`: areas left free (core overruns, the wall of a taller block).
 */
export function parapetRing(pieces: Rect[], t: number, keepOut: Rect[] = []): Rect[] {
  if (!pieces.length) return [];
  const B = bbox(pieces);
  const big = rect(B.x0 - 2 * t, B.y0 - 2 * t, B.x1 + 2 * t, B.y1 + 2 * t);
  const outside = gridRects(coverGrid([big], pieces)).map((r) => rect(r.x0 - t, r.y0 - t, r.x1 + t, r.y1 + t));
  const eroded = gridRects(coverGrid([big], outside));
  return gridRects(coverGrid(pieces, [...eroded, ...keepOut]));
}

/** Balcony slabs (at floor level) and 1.0 m railings on their free edges. */
function balconyBoxes(m: PlanModel, slabMm: number): Box3[] {
  const out: Box3[] = [];
  const t = 60;
  for (const b of m.balconies) {
    const r = b.rect;
    out.push(box(r, -slabMm, 0));
    if (b.side !== 'y1') out.push(box(rect(r.x0, r.y0, r.x1, r.y0 + t), 0, 1000));
    if (b.side !== 'y0') out.push(box(rect(r.x0, r.y1 - t, r.x1, r.y1), 0, 1000));
    if (b.side !== 'x1') out.push(box(rect(r.x0, r.y0, r.x0 + t, r.y1), 0, 1000));
    if (b.side !== 'x0') out.push(box(rect(r.x1 - t, r.y0, r.x1, r.y1), 0, 1000));
  }
  return out;
}

const shift = (bs: Box3[], dz: number): Box3[] => bs.map((b) => ({ ...b, z0: b.z0 + dz, z1: b.z1 + dz }));

function nearRect(a: Rect, b: Rect, d: number) {
  return a.x0 <= b.x1 + d && a.x1 >= b.x0 - d && a.y0 <= b.y1 + d && a.y1 >= b.y0 - d;
}

/** Per-level solids (z relative to the level's floor), computed once per level model. */
function levelSolids(m: PlanModel, storeyMm: number, slabMm: number, withOpenings = true) {
  const wallTop = storeyMm - slabMm;
  const liftWall = (r: Rect) => m.lifts.some((l) => nearRect(r, l.clear, 300));
  const rc = m.walls.filter((w) => w.cls === 'rc').map((w) => w.rect);
  const ext = m.walls.filter((w) => w.cls === 'ext').map((w) => w.rect);
  const int = m.walls.filter((w) => w.cls === 'int').map((w) => w.rect);
  const cols = m.columns;
  const liftR = rc.filter(liftWall), coreR = rc.filter((r) => !liftWall(r));
  // priority: columns > RC core > lift shaft > exterior > interior (each stops at the ones before)
  return {
    columns: cols.map((c) => box(c, 0, wallTop)),
    core: wallBoxes(m, coreR, wallTop, withOpenings, cols),
    lift: wallBoxes(m, liftR, wallTop, withOpenings, [...cols, ...coreR]),
    wallExt: wallBoxes(m, ext, wallTop, withOpenings, [...cols, ...rc]),
    wallInt: wallBoxes(m, int, wallTop, withOpenings, [...cols, ...rc, ...ext]),
    stairs: stairBoxes(m, storeyMm),
  };
}

/** Pitched roof surfaces (plan coordinates), closed with an eaves soffit. */
function pitchedRoofTris(bm: BuildingModel, fp: Rect, zE: number): Tri[] {
  const g = roofGeom(bm);
  if (g.kind === 'flat') return [];
  const e = rect(fp.x0 - EAVE_MM, fp.y0 - EAVE_MM, fp.x1 + EAVE_MM, fp.y1 + EAVE_MM);
  // local frame: u along the ridge, v across it
  const [u0, u1, v0, v1] = g.ridgeAlongX ? [e.x0, e.x1, e.y0, e.y1] : [e.y0, e.y1, e.x0, e.x1];
  const P = (u: number, v: number, z: number): [number, number, number] => (g.ridgeAlongX ? [u, v, z] : [v, u, z]);
  const zR = zE + g.rise;
  const vm = (v0 + v1) / 2;
  const quads: Array<Array<[number, number, number]>> = [];
  const tris: Array<Array<[number, number, number]>> = [];
  if (g.kind === 'gable') {
    quads.push([P(u0, v0, zE), P(u1, v0, zE), P(u1, vm, zR), P(u0, vm, zR)]);
    quads.push([P(u0, v1, zE), P(u0, vm, zR), P(u1, vm, zR), P(u1, v1, zE)]);
    tris.push([P(u0, v0, zE), P(u0, vm, zR), P(u0, v1, zE)], [P(u1, v0, zE), P(u1, v1, zE), P(u1, vm, zR)]);
  } else if (g.kind === 'hip') {
    const h = Math.min((v1 - v0) / 2, (u1 - u0) / 2);
    const r0 = u0 + h, r1 = u1 - h;
    quads.push([P(u0, v0, zE), P(u1, v0, zE), P(r1, vm, zR), P(r0, vm, zR)]);
    quads.push([P(u0, v1, zE), P(r0, vm, zR), P(r1, vm, zR), P(u1, v1, zE)]);
    tris.push([P(u0, v0, zE), P(r0, vm, zR), P(u0, v1, zE)], [P(u1, v0, zE), P(u1, v1, zE), P(r1, vm, zR)]);
  } else {
    // mono-pitch rising toward +v
    quads.push([P(u0, v0, zE), P(u1, v0, zE), P(u1, v1, zR), P(u0, v1, zR)]);
    quads.push([P(u0, v1, zE), P(u1, v1, zE), P(u1, v1, zR), P(u0, v1, zR)]);
    tris.push([P(u0, v0, zE), P(u0, v1, zR), P(u0, v1, zE)], [P(u1, v0, zE), P(u1, v1, zE), P(u1, v1, zR)]);
  }
  quads.push([P(u0, v0, zE), P(u0, v1, zE), P(u1, v1, zE), P(u1, v0, zE)]); // soffit
  const out: Tri[] = [];
  for (const q of quads) out.push([q[0], q[1], q[2]], [q[0], q[2], q[3]]);
  for (const t of tris) out.push([t[0], t[1], t[2]]);
  return orientOutward(out, [(e.x0 + e.x1) / 2, (e.y0 + e.y1) / 2, zE + g.rise / 3]);
}

/** Flips triangles whose normal points toward the solid's inside point. */
function orientOutward(ts: Tri[], inside: [number, number, number]): Tri[] {
  return ts.map((t) => {
    const n = normal(t);
    const c = [(t[0][0] + t[1][0] + t[2][0]) / 3, (t[0][1] + t[1][1] + t[2][1]) / 3, (t[0][2] + t[1][2] + t[2][2]) / 3];
    const d = (c[0] - inside[0]) * n[0] + (c[1] - inside[1]) * n[1] + (c[2] - inside[2]) * n[2];
    return d < 0 ? [t[0], t[2], t[1]] : t;
  });
}

function normal(t: Tri): [number, number, number] {
  const a = [t[1][0] - t[0][0], t[1][1] - t[0][1], t[1][2] - t[0][2]];
  const b = [t[2][0] - t[0][0], t[2][1] - t[0][1], t[2][2] - t[0][2]];
  const n: [number, number, number] = [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  const l = Math.hypot(...n) || 1;
  return [n[0] / l, n[1] / l, n[2] / l];
}

/** Every solid group of the building, lowest floor first, roof last. */
export function buildingSolids(bm: BuildingModel, opts: { withOpenings?: boolean } = {}): SolidGroup[] {
  const H = bm.storeyMm;
  const slab = STRUCT.slabM * 1000;
  const groups: SolidGroup[] = [];
  const floors = bm.levels.flatMap((l) => l.floors.map((f) => ({ f, l }))).sort((a, b) => a.f - b.f);
  const lowest = floors[0].f;
  const cache = new Map<string, ReturnType<typeof levelSolids>>();
  const push = (f: number, cls: SolidClass, boxes: Box3[], tris: Tri[] = []) => {
    if (!boxes.length && !tris.length) return;
    const lvl = levelLabel(f);
    groups.push({
      key: `${f}-${cls}`, floor: f, cls, color: SOLID_COLORS[cls], boxes, tris, levelName: lvl,
      name: { tr: `${lvl.tr} / ${SOLID_CLASS_NAMES[cls].tr}`, en: `${lvl.en} / ${SOLID_CLASS_NAMES[cls].en}` },
    });
  };
  for (const { f, l } of floors) {
    const m = l.model;
    let s = cache.get(l.key);
    if (!s) {
      s = levelSolids(m, H, slab, opts.withOpenings !== false);
      cache.set(l.key, s);
    }
    const z = f * H;
    // floor slab: the lowest floor sits on a raft (foundation), upper floors leave the wells open
    const slabs = f === lowest
      ? gridRects(coverGrid(footprint(m))).map((r) => box(r, -STRUCT.foundationM * 1000, 0))
      : slabBoxes(m, slab, true);
    const bal = f >= 1 ? balconyBoxes(m, slab) : [];
    push(f, 'slab', shift([...slabs, ...bal], z));
    push(f, 'wallExt', shift(s.wallExt, z));
    push(f, 'wallInt', shift(s.wallInt, z));
    push(f, 'core', shift(s.core, z));
    push(f, 'lift', shift(s.lift, z));
    push(f, 'columns', shift(s.columns, z));
    push(f, 'stairs', shift(s.stairs, z));
  }
  // roofs over lower parts (a single-storey hall next to a taller block): the part of a floor
  // not covered by the floor above gets its own flat roof slab + parapet at that height
  const p = STRUCT.parapetM * 1000, t = 250;
  const fpOf = new Map(floors.map(({ f, l }) => [f, footprint(l.model)]));
  for (let i = 0; i < floors.length - 1; i++) {
    const { f, l } = floors[i];
    if (f < 0) continue;
    const above = fpOf.get(f + 1) ?? [];
    const own = fpOf.get(f)!;
    const lower = gridRects(coverGrid(own, above));
    if (!lower.length) continue;
    const zR = (f + 1) * H;
    const bx = slabBoxes(l.model, slab, false, lower).map((b) => ({ ...b, z0: b.z0 + zR, z1: b.z1 + zR }));
    // parapet only along the free outline of the lower roof (not against the wall above)
    const pieces = lower;
    const ring = parapetRing(pieces, t, above.map((a) => rect(a.x0 - t, a.y0 - t, a.x1 + t, a.y1 + t)));
    for (const r of ring) bx.push(box(r, zR, zR + p));
    push(f + 1, 'roof', bx);
    groups[groups.length - 1].key = `${f}-roof-low`;
    groups[groups.length - 1].floor = f;
    groups[groups.length - 1].name = { tr: `${levelLabel(f).tr} / Alçak çatı`, en: `${levelLabel(f).en} / Lower roof` };
    groups[groups.length - 1].levelName = levelLabel(f);
    groups[groups.length - 1].color = SOLID_COLORS.slab;
  }
  // roof: top slab + parapets and core overruns (flat) or the pitched roof
  const top = floors[floors.length - 1];
  const zTop = (top.f + 1) * H;
  const m = top.l.model;
  const fps = footprint(m);
  const fp = bbox(fps);
  // stair wells stay open up to the overrun (roof access); the overrun box closes them
  const roofBoxes: Box3[] = slabBoxes(m, slab, true).map((b) => ({ ...b, z0: b.z0 + zTop, z1: b.z1 + zTop }));
  const g = roofGeom(bm);
  let tris: Tri[] = [];
  if (g.kind === 'flat' || fps.length > 1) {
    // stair / lift overruns 3.0 m above the roof (to the outer face of their walls)
    const cores = m.rooms.filter((r) => r.kind === 'stair' || r.kind === 'fireStair' || r.kind === 'lift').map((r) => r.rect);
    const merged: Rect[] = [];
    for (const c of cores) {
      const i = merged.findIndex((x) => nearRect(x, c, 1));
      if (i >= 0) merged[i] = bbox([merged[i], c]); else merged.push({ ...c });
    }
    const over = merged.map((c) => rect(c.x0 - 125, c.y0 - 125, c.x1 + 125, c.y1 + 125));
    for (const r of parapetRing(fps, t, over)) roofBoxes.push(box(r, zTop, zTop + p));
    for (const c of over) roofBoxes.push(box(c, zTop, zTop + 3000));
  } else tris = pitchedRoofTris(bm, fp, zTop);
  push(top.f + 1, 'roof', roofBoxes, tris);
  groups[groups.length - 1].name = { tr: SOLID_CLASS_NAMES.roof.tr, en: SOLID_CLASS_NAMES.roof.en };
  groups[groups.length - 1].levelName = { tr: 'Çatı', en: 'Roof' };
  // a flat terrace reads as concrete, a pitched roof as clay tiles
  if (g.kind === 'flat' || fps.length > 1) groups[groups.length - 1].color = SOLID_COLORS.slab;
  return groups;
}

/** Volume of a group's boxes (mm³; triangles not counted). */
export const boxesVolume = (bs: Box3[]) => bs.reduce((s, b) => s + (b.x1 - b.x0) * (b.y1 - b.y0) * (b.z1 - b.z0), 0);

/** Bounds of a group (plan x, y and height z). */
export function groupBounds(g: SolidGroup): Box3 {
  let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
  const add = (x: number, y: number, z: number) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); z0 = Math.min(z0, z); x1 = Math.max(x1, x); y1 = Math.max(y1, y); z1 = Math.max(z1, z); };
  for (const b of g.boxes) { add(b.x0, b.y0, b.z0); add(b.x1, b.y1, b.z1); }
  for (const t of g.tris) for (const p of t) add(p[0], p[1], p[2]);
  return { x0, y0, z0, x1, y1, z1 };
}

/**
 * Flat-shaded triangle arrays of a group in studio axes (X = x, Y = z up, Z = −y), mm,
 * relative to `origin` (studio coordinates). 12 triangles per box.
 */
export function groupMesh(g: SolidGroup, origin: { x: number; y: number; z: number }): { positions: Float32Array; normals: Float32Array; triangles: number } {
  const n = g.boxes.length * 12 + g.tris.length;
  const pos = new Float32Array(n * 9);
  const nor = new Float32Array(n * 9);
  let k = 0;
  const S = (p: [number, number, number]): [number, number, number] => [p[0] - origin.x, p[2] - origin.y, -p[1] - origin.z];
  const emit = (t: Tri) => {
    const a = S(t[0]), b = S(t[1]), c = S(t[2]);
    const nn = normal([a, b, c]);
    for (const p of [a, b, c]) { pos.set(p, k); nor.set(nn, k); k += 3; }
  };
  for (const b of g.boxes) {
    const v = (i: number): [number, number, number] => [i & 1 ? b.x1 : b.x0, i & 2 ? b.y1 : b.y0, i & 4 ? b.z1 : b.z0];
    // faces as quads of corner indices, outward in plan coordinates (x, y, z up)
    const faces: Array<[number, number, number, number]> = [[0, 2, 3, 1], [4, 5, 7, 6], [0, 1, 5, 4], [2, 6, 7, 3], [0, 4, 6, 2], [1, 3, 7, 5]];
    for (const [a, bb, c, d] of faces) { emit([v(a), v(bb), v(c)]); emit([v(a), v(c), v(d)]); }
  }
  for (const t of g.tris) emit(t);
  return { positions: pos, normals: nor, triangles: n };
}
