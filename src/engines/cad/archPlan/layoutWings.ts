/**
 * AluCAD — multi-wing layouts for bar typologies (school / hospital / mall): bar, L, U, O
 * (courtyard) and T plans, extra single-storey halls (gym, cafeteria, auditorium) behind the
 * courtyard, and the automatic fit of floors / wings to the programme. Pure, integer mm.
 *
 * Every wing is a double-loaded bar from layoutBar.ts generated in its own frame, then
 * transposed / mirrored / moved into place. Wings meet at junctions: the joining wing has no
 * end block on that side (`ends: 'none'`) and stands on the facade of the host wing, whose
 * N-band modules under it are kept free (`reserveN`) and become a link corridor (exactly the
 * joining corridor's width) plus stores. Walls are rebuilt for the whole floor from the room
 * edges, so a wall shared by two wings is one wall; facade openings that now face another
 * room are dropped.
 *
 * Fit (Heuristic tier): a wing may be at most as long as the BYKHY Ek-5/B two-way travel
 * distance allows with escape stairs at its ends (2 × (limit − wing depth − 3 m)); the plan
 * takes the fewest floors (up to a typology maximum, unless the floors were given) and, for
 * "auto", the simplest shape that keeps every wing within that length. A wing that is still
 * too long is built as a chain of segments with an extra escape stair at every joint.
 */

import type { AnnexKind, BuildingProgram, PlanShape } from './brief';
import { bbox, overlapArea, rect, type Rect } from './geometry';
import {
  barDims, barLevels, barModules, classroomFit, coreSpec, generateBarPlan,
  type BarEnd, type BarRole, type BarTypology, type Reserve,
} from './layoutBar';
import type { LevelKind, PlanModel, PlanOpening, PlanRoom, Side, Structure } from './model';
import { buildWalls, computeNetAreas, sealModel, WALL_T } from './planKit';
import { BAR_RULES, TRAVEL_LIMITS } from './rules';
import { siteMaxBox } from './site';
import { applyStructure, structuralGrid } from './structure';

const M = BAR_RULES.moduleM * 1000;
const L = (tr: string, en: string) => ({ tr, en });

/** Largest floor count the fit may choose per typology (MEB schools ≤ 4, malls ≤ 4). */
const MAX_FLOORS: Record<BarTypology, number> = { school: 4, hospital: 8, mall: 4 };
/** Smallest open courtyard between two wings (m) — daylight to the facing classrooms. */
const MIN_COURT_MM = 14400;
/** Gap between the main building and the extra halls (fire separation, BYKHY Md. 21: ≥ 6 m kept as 9 m). */
const ANNEX_GAP_MM = 9000;

// ─── transforms ──────────────────────────────────────────────────────────────

/** Local frame [0, W] × [0, H] → global: optional transpose, then mirror x / y, then move. */
export interface Xf { transpose: boolean; flipX: boolean; flipY: boolean; dx: number; dy: number; W: number; H: number }

function pt(xf: Xf, x: number, y: number): [number, number] {
  let a = x, b = y, w = xf.W, h = xf.H;
  if (xf.transpose) { [a, b] = [b, a]; [w, h] = [h, w]; }
  if (xf.flipX) a = w - a;
  if (xf.flipY) b = h - b;
  return [a + xf.dx, b + xf.dy];
}
function vec(xf: Xf, x: number, y: number): [number, number] {
  let a = x, b = y;
  if (xf.transpose) [a, b] = [b, a];
  if (xf.flipX) a = -a;
  if (xf.flipY) b = -b;
  return [a, b];
}
function xr(xf: Xf, r: Rect): Rect {
  const [ax, ay] = pt(xf, r.x0, r.y0), [bx, by] = pt(xf, r.x1, r.y1);
  return rect(Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by));
}
const SIDE_VEC: Record<Side, [number, number]> = { x0: [-1, 0], x1: [1, 0], y0: [0, -1], y1: [0, 1] };
function xside(xf: Xf, s: Side): Side {
  const [a, b] = vec(xf, ...SIDE_VEC[s]);
  return a < 0 ? 'x0' : a > 0 ? 'x1' : b < 0 ? 'y0' : 'y1';
}
/** Size of a wing's frame after the transform. */
export const xfSize = (xf: Xf) => (xf.transpose ? { w: xf.H, h: xf.W } : { w: xf.W, h: xf.H });

/** Moves a plan model into the global frame, prefixing every id with `pfx`. */
function transformModel(m: PlanModel, xf: Xf, pfx: string): PlanModel {
  const id = (s: string) => (s === 'outside' || s === '' ? s : `${pfx}${s}`);
  const space = (s: string) => (s === 'corridor' ? s : `${pfx}${s}`);
  const rooms: PlanRoom[] = m.rooms.map((r) => ({
    ...r, id: id(r.id), unitId: r.unitId ? id(r.unitId) : null, spaceId: space(r.spaceId), rect: xr(xf, r.rect),
    openTo: r.openTo?.map(id), facing: r.facing ? xside(xf, r.facing) : undefined,
  }));
  const openings: PlanOpening[] = m.openings.map((o) => {
    const a = o.axis === 'h' ? pt(xf, o.from, o.at) : pt(xf, o.at, o.from);
    const b = o.axis === 'h' ? pt(xf, o.to, o.at) : pt(xf, o.at, o.to);
    const axis: 'h' | 'v' = Math.abs(a[1] - b[1]) < 0.5 ? 'h' : 'v';
    const k = axis === 'h' ? 0 : 1;
    const reversed = a[k] > b[k];
    return {
      ...o, id: id(o.id), axis, at: axis === 'h' ? a[1] : a[0], from: Math.min(a[k], b[k]), to: Math.max(a[k], b[k]),
      rooms: [id(o.rooms[0]), id(o.rooms[1])], swingInto: o.swingInto ? id(o.swingInto) : undefined,
      hinge: o.hinge && reversed ? (o.hinge === 'from' ? 'to' : 'from') : o.hinge,
    };
  });
  const stairs = m.stairs.map((s) => {
    const [vx, vy] = vec(xf, s.run === 'x' ? 1 : 0, s.run === 'y' ? 1 : 0);
    const run: 'x' | 'y' = vx !== 0 ? 'x' : 'y';
    const sign = (vx || vy) * (s.landingAt === 'low' ? -1 : 1);
    return { ...s, id: id(s.id), roomId: id(s.roomId), clear: xr(xf, s.clear), run, landingAt: (sign < 0 ? 'low' : 'high') as 'low' | 'high' };
  });
  return {
    ...m,
    rooms, openings, stairs,
    building: xr(xf, m.building), core: xr(xf, m.core),
    lifts: m.lifts.map((l) => ({ ...l, id: id(l.id), roomId: id(l.roomId), clear: xr(xf, l.clear), doorSide: xside(xf, l.doorSide) })),
    shafts: m.shafts.map((s) => ({ ...s, id: id(s.id), roomId: s.roomId ? id(s.roomId) : undefined, rect: xr(xf, s.rect) })),
    escalators: m.escalators.map((e) => {
      const [vx] = vec(xf, e.up === 'x+' ? 1 : -1, 0);
      return { ...e, id: id(e.id), rect: xr(xf, e.rect), up: (vx < 0 ? 'x-' : 'x+') as 'x+' | 'x-' };
    }),
    voids: m.voids.map((v) => xr(xf, v)),
    balconies: [], units: [], walls: [], columns: [],
  };
}

// ─── wing plan ───────────────────────────────────────────────────────────────

export interface WingPlan {
  id: string;
  name: { tr: string; en: string };
  role: BarRole;
  /** programme of this wing (its share of the main rooms) */
  program: BuildingProgram;
  /** module count of each segment along the wing */
  segments: number[];
  ends: { L: BarEnd; R: BarEnd };
  /** reserved N-band modules: [segment index, start, count] */
  reserve: Array<[number, number, number]>;
  xf: Xf;
}

export interface AnnexPlan { kind: AnnexKind; rect: Rect; hall: Rect }

export interface WingLayout {
  shape: Exclude<PlanShape, 'auto'>;
  typology: BarTypology;
  floors: number;
  wings: WingPlan[];
  annexes: AnnexPlan[];
  courtyard?: Rect;
  /** the main building's outline pieces (one rect per wing frame) */
  footprint: Rect[];
  maxWingMm: number;
  notes: { tr: string; en: string }[];
}

const SHAPE_NAMES: Record<Exclude<PlanShape, 'auto'>, { tr: string; en: string }> = {
  bar: L('tek kanatlı (düz) blok', 'single bar'), L: L('L planlı', 'L-shaped'), U: L('U planlı', 'U-shaped'),
  O: L('kapalı avlulu (O)', 'closed courtyard (O)'), T: L('T planlı', 'T-shaped'),
};

/** Main-room quota key of a typology. */
function quotaOf(p: BuildingProgram, t: BarTypology): number {
  return t === 'school' ? p.school.classrooms : t === 'mall' ? p.mall.shops : p.hospital.clinics;
}
function withQuota(p: BuildingProgram, t: BarTypology, q: number, role: BarRole, floors: number): BuildingProgram {
  const n = Math.max(1, Math.round(q));
  const c: BuildingProgram = { ...p, floors, school: { ...p.school }, hospital: { ...p.hospital }, mall: { ...p.mall }, mixed: { ...p.mixed } };
  if (t === 'school') { c.school.classrooms = n; if (role !== 'main') c.school.labs = 0; }
  else if (t === 'mall') { c.mall.shops = n; if (role !== 'main') { c.mall.atrium = false; c.mall.escalators = 0; } }
  else { c.hospital.clinics = n; if (role !== 'main') c.hospital.operatingTheatres = Math.min(c.hospital.operatingTheatres, Math.ceil(c.hospital.operatingTheatres / 3)); }
  return c;
}

/** Longest wing (mm) with escape stairs at both ends — BYKHY Ek-5/B two-way travel. */
export function maxWingMm(p: BuildingProgram, t: BarTypology): number {
  if (p.massing?.maxWingM && p.massing.maxWingM >= 20) return p.massing.maxWingM * 1000;
  const lim = TRAVEL_LIMITS[t].twoWay[p.sprinklers ? 1 : 0] * 1000;
  const { d } = barDims(p, t);
  return Math.max(30000, Math.floor((2 * (lim - d - 3000)) / M) * M);
}

const endLen = (e: BarEnd) => (e === 'none' ? 0 : M);
const segLen = (n: number) => n * M;
/** Length of a wing (mm) from its segments and ends. */
export function wingLength(w: Pick<WingPlan, 'segments' | 'ends'>): number {
  const joints = w.segments.length - 1; // a joint is one plain end + one stair end block
  return endLen(w.ends.L) + w.segments.reduce((s, n) => s + segLen(n), 0) + joints * 2 * M + endLen(w.ends.R);
}

/**
 * Escape-path length of every segment of a wing: from stair to stair along the corridor. A wing
 * end without its own block ('none', a junction) leads to the host wing's stair, so it counts the
 * host's depth as a detour.
 */
export function segmentRuns(segments: number[], ends: { L: BarEnd; R: BarEnd }, detour: number): number[] {
  const k = segments.length;
  const endRun = (e: BarEnd) => (e === 'none' ? detour : endLen(e));
  return segments.map((n, i) => (i === 0 ? endRun(ends.L) : M) + n * M + (i === k - 1 ? endRun(ends.R) : M));
}

/** Modules of a wing for a quota, split into segments no longer than maxLen. */
function sizeWing(p: BuildingProgram, t: BarTypology, quota: number, role: BarRole, floors: number, ends: { L: BarEnd; R: BarEnd },
  reserveAt: { L: number; R: number }, maxLen: number, minMods = 0, detour = 0): { segments: number[]; programs: BuildingProgram[] } {
  for (let k = 1; k <= 8; k++) {
    const segments: number[] = [];
    const programs: BuildingProgram[] = [];
    for (let i = 0; i < k; i++) {
      const q = Math.ceil(quota / k);
      const pr = withQuota(p, t, q, i === 0 ? role : 'wing', floors);
      const rL = i === 0 ? reserveAt.L : 0, rR = i === k - 1 ? reserveAt.R : 0;
      const n = barModules(pr, t, { role: i === 0 ? role : 'wing', reserveN: (nm) => reserveList(nm, rL, rR) });
      segments.push(Math.max(n, k === 1 ? minMods : 0));
      programs.push(pr);
    }
    if (k === 1 && minMods > segments[0]) segments[0] = minMods;
    // every segment runs between escape stairs (or a junction) and must stay within the limit
    const segOk = segmentRuns(segments, ends, detour).every((r) => r <= maxLen);
    if (segOk || k === 8) return { segments, programs };
  }
  return { segments: [], programs: [] };
}
const reserveList = (n: number, rL: number, rR: number): Reserve => [...(rL ? [[0, rL] as [number, number]] : []), ...(rR ? [[n - rR, rR] as [number, number]] : [])];

/**
 * Chooses the shape, floors, wing sizes and halls for a bar-typology programme.
 * Pure: the same programme always gives the same layout.
 */
export function planWings(program: BuildingProgram, t: BarTypology): WingLayout {
  const m = program.massing;
  const requested = m?.shape ?? 'auto';
  const fixedFloors = !!m?.floorsFixed;
  const maxF = Math.max(program.floors, MAX_FLOORS[t]);
  const floorsList = fixedFloors ? [program.floors] : Array.from({ length: maxF - program.floors + 1 }, (_, i) => program.floors + i);
  const shapes: Array<Exclude<PlanShape, 'auto'>> = requested === 'auto' ? ['bar', 'L', 'U', 'O'] : [requested];
  const maxLen = maxWingMm(program, t);
  const box = siteMaxBox(program.site);
  const notes: { tr: string; en: string }[] = [];
  let chosen: WingLayout | null = null;
  outer: for (const f of floorsList) {
    for (const s of shapes) {
      // non-bar shapes: move quota from the entrance wing (admin, labs, junctions) to the side wings until all fit
      const nW = { bar: 1, L: 2, T: 2, U: 3, O: 4 }[s];
      const share = Math.ceil(quotaOf(program, t) / nW);
      for (let qb = share; qb >= (nW === 1 ? share : Math.ceil(share / 3)); qb--) {
        const lay = layoutFor(program, t, s, f, maxLen, false, qb, box);
        if (lay) { chosen = lay; break outer; }
      }
    }
  }
  // nothing fits within the travel limit: the most floors (smallest footprint), wings split by extra stairs
  const s0 = requested === 'auto' ? 'U' : requested;
  if (!chosen) chosen = layoutFor(program, t, s0, floorsList[floorsList.length - 1], maxLen, true, undefined, box);
  if (!chosen) {
    chosen = layoutFor(program, t, s0, floorsList[floorsList.length - 1], maxLen, true)!;
    if (box) notes.push({ tr: `Program arsaya (c konturu ${(box.w / 1000).toFixed(1)} × ${(box.h / 1000).toFixed(1)} m) ${chosen.floors} katta da sığmadı — arsa kontrolü başarısız gösterilir.`, en: `The programme does not fit the site (contour c ${(box.w / 1000).toFixed(1)} × ${(box.h / 1000).toFixed(1)} m) even at ${chosen.floors} storeys — the site check fails.` });
  }
  const lay = chosen;
  const wingsLen = lay.wings.map((w) => wingLength({ segments: w.segments, ends: w.ends }) / 1000);
  const quotaName = t === 'school' ? L('derslik', 'classrooms') : t === 'mall' ? L('mağaza', 'shops') : L('poliklinik', 'clinics');
  notes.push({
    tr: `Kütle: ${SHAPE_NAMES[lay.shape].tr}${requested === 'auto' ? ' (programa göre otomatik seçildi)' : ''}, ${lay.floors} kat${!fixedFloors && lay.floors !== program.floors ? ` (programın sığması için ${program.floors} yerine)` : ''}; ${lay.wings.length} kanat: ${lay.wings.map((w, i) => `${w.name.tr} ${wingsLen[i].toFixed(1)} m`).join(', ')}. Kaçış merdivenleri arası koridor ≤ ${(maxLen / 1000).toFixed(1)} m (BYKHY Ek-5/B iki yönlü kaçış ${TRAVEL_LIMITS[t].twoWay[program.sprinklers ? 1 : 0]} m).`,
    en: `Massing: ${SHAPE_NAMES[lay.shape].en}${requested === 'auto' ? ' (chosen for the programme)' : ''}, ${lay.floors} storeys${!fixedFloors && lay.floors !== program.floors ? ` (instead of ${program.floors}, so the programme fits)` : ''}; ${lay.wings.length} wing(s): ${lay.wings.map((w, i) => `${w.name.en} ${wingsLen[i].toFixed(1)} m`).join(', ')}. Corridor run between escape stairs ≤ ${(maxLen / 1000).toFixed(1)} m (BYKHY Ek-5/B two-way travel ${TRAVEL_LIMITS[t].twoWay[program.sprinklers ? 1 : 0]} m).`,
  });
  const split = lay.wings.filter((w) => w.segments.length > 1);
  if (split.length) notes.push({
    tr: `${split.map((w) => w.name.tr).join(', ')} kaçış uzaklığı için ${split.map((w) => w.segments.length).join('/')} parçaya bölündü; her birleşimde ek yangın merdiveni var.`,
    en: `${split.map((w) => w.name.en).join(', ')} split into ${split.map((w) => w.segments.length).join('/')} segments for the travel distance; every joint has an extra escape stair.`,
  });
  if (t === 'school' && (program.school.classroomAreaM2 ?? 0) >= 40) {
    const fit = classroomFit(program);
    notes.push({
      tr: `Derslik ${(fit.mods * M / 1000).toFixed(1)} × ${(fit.depthMm / 1000).toFixed(1)} m aks (net ≈ ${fit.netM2.toFixed(1)} m², istenen ${program.school.classroomAreaM2} m²); kanat derinliği buna göre.`,
      en: `Classroom ${(fit.mods * M / 1000).toFixed(1)} × ${(fit.depthMm / 1000).toFixed(1)} m to axes (net ≈ ${fit.netM2.toFixed(1)} m², asked ${program.school.classroomAreaM2} m²); wing depth follows.`,
    });
  }
  const placed = lay.wings.reduce((s, w) => s + quotaOf(w.program, t), 0);
  if (placed > quotaOf(program, t)) notes.push({ tr: `Kanatlara paylaştırma: toplam ${placed} ${quotaName.tr} yer aldı (istenen ${quotaOf(program, t)}).`, en: `Split over the wings: ${placed} ${quotaName.en} placed (asked ${quotaOf(program, t)}).` });
  if (lay.annexes.length) notes.push({ tr: `Ek bloklar avlunun arkasında, ana binadan ${ANNEX_GAP_MM / 1000} m ayrık, tek katlı: ${lay.annexes.map((a) => ANNEX_SPECS[a.kind].name.tr).join(', ')} (geniş açıklıklı çatı, ara kolonsuz).`, en: `Extra blocks behind the courtyard, ${ANNEX_GAP_MM / 1000} m from the main building, single-storey: ${lay.annexes.map((a) => ANNEX_SPECS[a.kind].name.en).join(', ')} (long-span roof, no inner columns).` });
  lay.notes = notes;
  return lay;
}

export function layoutFor(p: BuildingProgram, t: BarTypology, shape: Exclude<PlanShape, 'auto'>, floors: number, maxLen: number, allowSplit: boolean, baseQuota?: number, box?: { w: number; h: number }): WingLayout | null {
  const pf = { ...p, floors };
  const { Dy } = barDims(pf, t);
  const Q = quotaOf(p, t);
  const nW = { bar: 1, L: 2, T: 2, U: 3, O: 4 }[shape];
  const baseQ = Math.min(Q, baseQuota ?? Math.ceil(Q / nW));
  const share = nW === 1 ? Q : Math.ceil((Q - baseQ) / (nW - 1));
  const rc = Math.ceil((Dy - M) / M); // host modules under a joining wing (from the end block on)
  const stairs = (pr: BuildingProgram): BarEnd => (Math.min(2, pr.fireStairs) >= 1 ? 'stair' : 'plain');
  const limit = allowSplit ? maxLen : Number.POSITIVE_INFINITY;
  const wings: WingPlan[] = [];
  const mk = (id: string, name: { tr: string; en: string }, role: BarRole, quota: number, ends: { L: BarEnd; R: BarEnd }, res: { L: number; R: number }, minMods = 0) => {
    const sized = sizeWing(pf, t, quota, role, floors, ends, res, limit, minMods, Dy);
    return { id, name, role, program: sized.programs[0], segments: sized.segments, ends, reserve: [] as Array<[number, number, number]>, xf: null as unknown as Xf, programs: sized.programs };
  };
  const base = { L: stairs(pf), R: Math.min(2, pf.fireStairs) >= 2 ? 'stair' as BarEnd : 'plain' as BarEnd };
  const footprint: Rect[] = [];
  let courtyard: Rect | undefined;
  // base wing (south, entrance) and the joining wings
  if (shape === 'bar') {
    const b = mk('A', L('A kanadı', 'Wing A'), 'main', Q, base, { L: 0, R: 0 });
    b.xf = { transpose: false, flipX: false, flipY: false, dx: 0, dy: 0, W: wingLength(b), H: Dy };
    wings.push(b);
  } else {
    const vLen = (w: { segments: number[]; ends: { L: BarEnd; R: BarEnd } }) => wingLength(w);
    const needW = shape === 'T' ? 0 : 2 * Dy + MIN_COURT_MM;
    const resB = shape === 'L' ? { L: rc, R: 0 } : shape === 'T' ? { L: 0, R: 0 } : { L: rc, R: rc };
    const minB = Math.ceil((needW - 2 * M) / M);
    const b = mk('A', L('A kanadı (giriş)', 'Wing A (entrance)'), 'main', baseQ, { L: 'stair', R: 'stair' }, resB, minB);
    const W = wingLength(b);
    b.xf = { transpose: false, flipX: false, flipY: false, dx: 0, dy: 0, W, H: Dy };
    wings.push(b);
    const vEnds = { L: 'none' as BarEnd, R: shape === 'O' ? 'none' as BarEnd : 'stair' as BarEnd };
    const vRes = { L: 0, R: 0 };
    const mkV = (id: string, name: { tr: string; en: string }, x0: number, flipX: boolean) => {
      const v = mk(id, name, 'wing', share, vEnds, vRes, shape === 'O' ? 0 : Math.ceil(MIN_COURT_MM / M));
      v.xf = { transpose: true, flipX, flipY: false, dx: x0, dy: Dy, W: wingLength(v), H: Dy };
      return v;
    };
    if (shape === 'T') {
      // stem from the middle of A's north facade; A keeps its N modules under the stem free
      const v = mkV('B', L('B kanadı', 'Wing B'), 0, false);
      const n = b.segments[0];
      const startMod = Math.max(0, Math.round((n - (rc + 1)) / 2));
      b.reserve.push([0, startMod, rc + 1]);
      const x0 = M + startMod * M + Math.round(((rc + 1) * M - Dy) / 2);
      v.xf.dx = x0;
      wings.push(v);
      // re-size A so the reserve does not push rooms out
      const nA = barModules(b.program, t, { role: 'main', reserveN: (nm) => [[Math.max(0, Math.round((nm - (rc + 1)) / 2)), rc + 1]] });
      if (nA > n) {
        b.segments[0] = nA;
        b.reserve[0][1] = Math.max(0, Math.round((nA - (rc + 1)) / 2));
        b.xf.W = wingLength(b);
        v.xf.dx = M + b.reserve[0][1] * M + Math.round(((rc + 1) * M - Dy) / 2);
      }
    } else {
      b.reserve.push([0, 0, rc]);
      if (shape !== 'L') b.reserve.push([b.segments.length - 1, b.segments[b.segments.length - 1] - rc, rc]);
      const vB = mkV('B', L('B kanadı', 'Wing B'), 0, false);
      wings.push(vB);
      if (shape !== 'L') wings.push(mkV('C', L('C kanadı', 'Wing C'), W - Dy, true));
      // both side wings equally long
      const side = wings.slice(1);
      const longest = Math.max(...side.map((w) => vLen(w)));
      for (const w of side) {
        if (vLen(w) < longest) w.segments[w.segments.length - 1] += Math.round((longest - vLen(w)) / M);
        w.xf.W = wingLength(w);
      }
      if (shape === 'O') {
        const top = mk('D', L('D kanadı', 'Wing D'), 'wing', share, { L: 'stair', R: 'stair' }, { L: rc, R: rc }, b.segments.reduce((s, n) => s + n, 0));
        // the north wing spans the same width as A
        const extra = Math.round((W - wingLength(top)) / M);
        if (extra > 0) top.segments[top.segments.length - 1] += extra;
        top.reserve.push([0, 0, rc], [top.segments.length - 1, top.segments[top.segments.length - 1] - rc, rc]);
        top.xf = { transpose: false, flipX: false, flipY: true, dx: 0, dy: Dy + longest, W: wingLength(top), H: Dy };
        wings.push(top);
      }
      const yTop = Dy + longest;
      courtyard = shape === 'L' ? rect(Dy, Dy, W, yTop) : rect(Dy, Dy, W - Dy, yTop);
    }
  }
  for (const w of wings) {
    const s = xfSize(w.xf);
    footprint.push(rect(w.xf.dx, w.xf.dy, w.xf.dx + s.w, w.xf.dy + s.h));
  }
  // within the travel limit?
  if (!allowSplit && wings.some((w) => segmentRuns(w.segments, w.ends, Dy).some((r) => r > maxLen))) return null;
  const lay: WingLayout = { shape, typology: t, floors, wings, annexes: [], courtyard, footprint, maxWingMm: maxLen, notes: [] };
  placeAnnexes(lay, p.massing?.annexes ?? []);
  // within the site (contour c's box)?
  if (box) {
    const bb = bbox([...footprint, ...lay.annexes.map((a) => a.rect)]);
    if (bb.x1 - bb.x0 > box.w - WALL_T.tExt || bb.y1 - bb.y0 > box.h - WALL_T.tExt) return null;
  }
  return lay;
}

// ─── extra halls ─────────────────────────────────────────────────────────────

interface AnnexSpec {
  name: { tr: string; en: string };
  /** hall (clear span, long-span roof) */
  hallMods: [number, number];
  /** support strip along the long side facing the main building */
  strip: Array<{ mods: number; kind: PlanRoom['kind']; label: { tr: string; en: string } }>;
  stripDepthMm: number;
}

/** Hall sizes (Heuristic tier — MEB "Eğitim Yapıları Asgari Tasarım Standartları" spor salonu 18 × 30 m class, Neufert). */
export const ANNEX_SPECS: Record<AnnexKind, AnnexSpec> = {
  gym: {
    name: L('Kapalı spor salonu', 'Sports hall'), hallMods: [8, 5], stripDepthMm: 4800,
    strip: [
      { mods: 1, kind: 'lobby', label: L('GİRİŞ', 'ENTRANCE') }, { mods: 1, kind: 'wcBlock', label: L('WC', 'WC') },
      { mods: 2, kind: 'staff', label: L('SOYUNMA (KIZ)', 'CHANGING (GIRLS)') }, { mods: 2, kind: 'staff', label: L('SOYUNMA (ERKEK)', 'CHANGING (BOYS)') },
      { mods: 1, kind: 'storage', label: L('MALZEME DEPOSU', 'EQUIPMENT STORE') }, { mods: 1, kind: 'office', label: L('BEDEN EĞİTİMİ ÖĞR.', 'PE TEACHER') },
    ],
  },
  cafeteria: {
    name: L('Yemekhane', 'Cafeteria'), hallMods: [6, 4], stripDepthMm: 4800,
    strip: [
      { mods: 1, kind: 'lobby', label: L('GİRİŞ', 'ENTRANCE') }, { mods: 3, kind: 'kitchen', label: L('MUTFAK', 'KITCHEN') },
      { mods: 1, kind: 'storage', label: L('KİLER', 'PANTRY') }, { mods: 1, kind: 'wcBlock', label: L('WC', 'WC') },
    ],
  },
  auditorium: {
    name: L('Konferans salonu', 'Auditorium'), hallMods: [6, 5], stripDepthMm: 4800,
    strip: [
      { mods: 2, kind: 'lobby', label: L('FUAYE', 'FOYER') }, { mods: 1, kind: 'wcBlock', label: L('WC', 'WC') },
      { mods: 2, kind: 'storage', label: L('SAHNE ARKASI / DEPO', 'BACKSTAGE / STORE') }, { mods: 1, kind: 'office', label: L('TEKNİK ODA', 'CONTROL ROOM') },
    ],
  },
};

function annexSize(k: AnnexKind) {
  const s = ANNEX_SPECS[k];
  const w = Math.max(s.hallMods[0], s.strip.reduce((a, r) => a + r.mods, 0)) * M;
  return { w, h: s.hallMods[1] * M + s.stripDepthMm };
}

function placeAnnexes(lay: WingLayout, kinds: AnnexKind[]) {
  if (!kinds.length) return;
  const B = bbox(lay.footprint);
  const sizes = kinds.map(annexSize);
  const total = sizes.reduce((s, z) => s + z.w, 0) + ANNEX_GAP_MM * (kinds.length - 1);
  const cx = lay.courtyard ? (lay.courtyard.x0 + lay.courtyard.x1) / 2 : (B.x0 + B.x1) / 2;
  let x = Math.round((cx - total / 2) / 100) * 100;
  const y0 = B.y1 + ANNEX_GAP_MM;
  kinds.forEach((k, i) => {
    const z = sizes[i];
    const r = rect(x, y0, x + z.w, y0 + z.h);
    lay.annexes.push({ kind: k, rect: r, hall: rect(r.x0, r.y0 + ANNEX_SPECS[k].stripDepthMm, r.x1, r.y1) });
    x += z.w + ANNEX_GAP_MM;
  });
}

/** Rooms and openings of one hall (ground floor only). */
function annexModel(a: AnnexPlan, idx: number): { rooms: PlanRoom[]; openings: PlanOpening[] } {
  const s = ANNEX_SPECS[a.kind];
  const pfx = `x${idx}-`;
  let seq = 0;
  const nid = (k: string) => `${pfx}${k}${++seq}`;
  const { tExt, tInt } = WALL_T;
  const rooms: PlanRoom[] = [];
  const openings: PlanOpening[] = [];
  const unit = nid('u');
  const hall: PlanRoom = { id: nid('r'), unitId: unit, kind: 'hall', label: s.name.tr === 'Kapalı spor salonu' ? L('SPOR SALONU', 'SPORTS HALL') : a.kind === 'cafeteria' ? L('YEMEK SALONU', 'DINING HALL') : L('KONFERANS SALONU', 'AUDITORIUM'), rect: a.hall, spaceId: nid('s'), netAreaM2: 0, labelled: true, facing: 'y0' };
  rooms.push(hall);
  const y0 = a.rect.y0, y1 = a.hall.y0;
  let x = a.rect.x0;
  let lobby: PlanRoom | null = null;
  s.strip.forEach((r, i) => {
    const x1 = i === s.strip.length - 1 ? a.rect.x1 : x + r.mods * M;
    const room: PlanRoom = { id: nid('r'), unitId: nid('u'), kind: r.kind, label: r.label, rect: rect(x, y0, x1, y1), spaceId: nid('s'), netAreaM2: 0, labelled: true, facing: 'y1' };
    rooms.push(room);
    const mid = Math.round((x + x1) / 2);
    if (r.kind === 'lobby') {
      lobby = room;
      openings.push({ id: nid('o'), kind: 'entrance', axis: 'h', at: y0, from: mid - 900, to: mid + 900, thickness: tExt, rooms: [room.id, 'outside'], swingInto: 'outside', hinge: 'from' });
      openings.push({ id: nid('o'), kind: 'door', axis: 'h', at: y1, from: mid - 800, to: mid + 800, thickness: tInt, rooms: [room.id, hall.id], swingInto: hall.id, hinge: 'from' });
    } else if (lobby && r.kind === 'wcBlock') {
      openings.push({ id: nid('o'), kind: 'door', axis: 'v', at: x, from: y0 + 900, to: y0 + 1800, thickness: tInt, rooms: [lobby.id, room.id], swingInto: room.id, hinge: 'from' });
    } else {
      openings.push({ id: nid('o'), kind: 'door', axis: 'h', at: y1, from: mid - 500, to: mid + 500, thickness: tInt, rooms: [hall.id, room.id], swingInto: room.id, hinge: 'from' });
    }
    if (r.kind !== 'storage') openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: y0, from: r.kind === 'lobby' ? x + 300 : mid - 600, to: r.kind === 'lobby' ? x + 700 : mid + 600, thickness: tExt, rooms: [room.id, 'outside'] });
    x = x1;
  });
  // hall: two escape doors on the far facade, windows on the long sides
  const H = a.hall;
  for (const fx of [H.x0 + M, H.x1 - M - 1800]) openings.push({ id: nid('o'), kind: 'entrance', axis: 'h', at: H.y1, from: fx, to: fx + 1800, thickness: tExt, rooms: [hall.id, 'outside'], swingInto: 'outside', hinge: 'from' });
  for (let y = H.y0 + M / 2; y + M / 2 <= H.y1; y += M) {
    for (const at of [H.x0, H.x1]) openings.push({ id: nid('o'), kind: 'window', axis: 'v', at, from: y - 1000, to: y + 1000, thickness: tExt, rooms: [hall.id, 'outside'] });
  }
  return { rooms, openings };
}

// ─── one level of the whole building ─────────────────────────────────────────

/** Rooms that touch a point (strictly inside). */
const roomAt = (rooms: PlanRoom[], x: number, y: number) => rooms.find((r) => x > r.rect.x0 && x < r.rect.x1 && y > r.rect.y0 && y < r.rect.y1);

/** The plan model of one level of a multi-wing building. */
export function composeLevel(p: BuildingProgram, lay: WingLayout, level: LevelKind, structure?: Structure, opts: { raw?: boolean } = {}): PlanModel {
  const t = lay.typology;
  const pf = { ...p, floors: lay.floors };
  const { d, cw, Dy } = barDims(pf, t);
  const yC1 = d + cw;
  const parts: PlanModel[] = [];
  const reserved: Array<{ wing: WingPlan; region: Rect }> = [];
  for (const w of lay.wings) {
    // segments of the wing, chained along its local x
    let x = 0;
    const segModels: PlanModel[] = [];
    w.segments.forEach((n, i) => {
      const k = w.segments.length;
      const ends = { L: i === 0 ? w.ends.L : 'plain' as BarEnd, R: i === k - 1 ? w.ends.R : 'stair' as BarEnd };
      const res: Reserve = w.reserve.filter((r) => r[0] === i).map((r) => [r[1], r[2]]);
      const prog = withQuota(pf, t, Math.ceil(quotaOf(w.program, t)), i === 0 ? w.role : 'wing', lay.floors);
      const sm = generateBarPlan(prog, { level, nMod: n, ends, reserveN: res, role: i === 0 ? w.role : 'wing', raw: true });
      const xb0 = ends.L === 'none' ? 0 : M;
      for (const [a, c] of res) reserved.push({ wing: w, region: xr(w.xf, rect(x + xb0 + a * M, yC1, x + xb0 + (a + c) * M, Dy)) });
      segModels.push(transformModel(sm, { transpose: false, flipX: false, flipY: false, dx: x, dy: 0, W: sm.building.x1, H: Dy }, `s${i}`));
      x += endLen(ends.L) + n * M + endLen(ends.R);
    });
    for (const sm of segModels) parts.push(transformModel(sm, w.xf, `${w.id}-`));
  }
  const rooms = parts.flatMap((m) => m.rooms);
  const openings = parts.flatMap((m) => m.openings);
  // junctions: link corridor + stores in the reserved host modules
  let seq = 0;
  for (const { region } of reserved) {
    // the joining wing's corridor crossing this region
    const joiner = lay.wings.find((w) => w.xf.transpose !== false && overlapArea(rect(region.x0, region.y0 - 10, region.x1, region.y1 + 10), lay.footprint[lay.wings.indexOf(w)]) > 0) ?? lay.wings.find((w) => w.xf.transpose);
    const above = joiner ? lay.footprint[lay.wings.indexOf(joiner)].y0 >= region.y1 - 1 : true;
    const faceY = above ? region.y1 : region.y0;
    const corrY = above ? region.y0 : region.y1;
    const corr = rooms.filter((r) => r.kind === 'corridor' && r.rect.x0 < region.x1 && r.rect.x1 > region.x0 && (above ? Math.abs(r.rect.y0 - faceY) < 1 : Math.abs(r.rect.y1 - faceY) < 1));
    const linkX = corr.length ? [Math.max(region.x0, Math.min(...corr.map((c) => c.rect.x0))), Math.min(region.x1, Math.max(...corr.map((c) => c.rect.x1)))] : null;
    const pieces: Array<[number, number, 'link' | 'store']> = [];
    if (linkX && linkX[1] - linkX[0] > 1000) {
      if (linkX[0] - region.x0 > 600) pieces.push([region.x0, linkX[0], 'store']);
      pieces.push([linkX[0], linkX[1], 'link']);
      if (region.x1 - linkX[1] > 600) pieces.push([linkX[1], region.x1, 'store']);
    } else pieces.push([region.x0, region.x1, 'store']);
    // tiny slivers join their neighbour
    for (const [a, b, kind] of pieces) {
      const r = rect(a, region.y0, b, region.y1);
      const id = `j${++seq}`;
      if (kind === 'link') {
        rooms.push({ id, unitId: null, kind: 'corridor', label: L('BAĞLANTI KORİDORU', 'LINK CORRIDOR'), rect: r, spaceId: 'corridor', netAreaM2: 0, labelled: true });
      } else {
        rooms.push({ id, unitId: `${id}u`, kind: 'storage', label: L('DEPO', 'STORE'), rect: r, spaceId: `${id}s`, netAreaM2: 0, labelled: b - a > 1800, facing: above ? 'y0' : 'y1' });
        const host = roomAt(rooms, (a + b) / 2, above ? corrY - 300 : corrY + 300);
        const dw = Math.min(900, b - a - 400);
        if (host && host.kind === 'corridor' && dw >= 700) {
          const m0 = Math.round((a + b) / 2 - dw / 2);
          openings.push({ id: `${id}d`, kind: 'door', axis: 'h', at: corrY, from: m0, to: m0 + dw, thickness: WALL_T.tParty, rooms: [host.id, id], swingInto: id, hinge: 'from' });
        }
      }
    }
  }
  // halls on the ground floor
  if (level === 'ground') lay.annexes.forEach((a, i) => { const am = annexModel(a, i); rooms.push(...am.rooms); openings.push(...am.openings); });
  // facade openings that now face another room (wing junctions, segment joints) are dropped
  // (a door that was a room's only way out becomes a door into the room it now faces)
  const kept: PlanOpening[] = [];
  const NO_THROUGH = new Set<PlanRoom['kind']>(['fireStair', 'stair', 'lift', 'shaft', 'fireLobby']);
  for (const o of openings) {
    if (!o.rooms.includes('outside')) { kept.push(o); continue; }
    const off = o.thickness / 2 + 60;
    const m = (o.from + o.to) / 2;
    const probes = o.axis === 'h' ? [[m, o.at - off], [m, o.at + off]] : [[o.at - off, m], [o.at + off, m]];
    const hits = probes.map(([x, y]) => roomAt(rooms, x, y));
    if (hits.some((h) => !h)) { kept.push(o); continue; }
    if (o.kind === 'window') continue;
    const inner = o.rooms.find((x) => x !== 'outside')!;
    const other = hits.find((h) => h && h.id !== inner);
    const hasOther = openings.some((x) => x !== o && x.kind !== 'window' && x.rooms.includes(inner) && !x.rooms.includes('outside'));
    if (!hasOther && other && !NO_THROUGH.has(other.kind)) kept.push({ ...o, kind: 'door', rooms: [inner, other.id], swingInto: inner, thickness: WALL_T.tInt });
  }
  const walls = buildWalls(rooms);
  computeNetAreas(rooms, walls);
  const main = parts[0];
  const model: PlanModel = {
    ...main,
    program: pf, typology: t, level,
    building: bbox(rooms.map((r) => r.rect)),
    core: main.core,
    units: [], rooms, openings: kept,
    stairs: parts.flatMap((m) => m.stairs), lifts: parts.flatMap((m) => m.lifts), balconies: [], walls,
    shafts: parts.flatMap((m) => m.shafts), escalators: parts.flatMap((m) => m.escalators), voids: parts.flatMap((m) => m.voids),
    grid: { x: [], y: [] }, columns: [],
    assumptions: [...(level === 'typical' || level === 'ground' ? lay.notes : []), ...main.assumptions.filter((a) => !/çift yönlü koridor tipi|Double-loaded/.test(a.tr + a.en) || true)],
    warnings: Array.from(new Map(parts.flatMap((m) => m.warnings).map((w) => [w.tr, w])).values()),
    standards: main.standards,
    metadata: { ...main.metadata, moduleName: 'AluCAD archPlan wing composer', engineVersion: '3.0.0' },
    site: { courtyard: lay.courtyard, annexes: lay.annexes.map((a) => ({ kind: a.kind, rect: a.rect, hall: a.hall })), footprint: lay.footprint },
  };
  if (opts.raw) return model;
  applyStructure(model, structure ?? structuralGrid(model));
  // long-span halls: no columns inside them
  model.columns = model.columns.filter((c) => !lay.annexes.some((a) => c.x0 > a.hall.x0 && c.x1 < a.hall.x1 && c.y0 > a.hall.y0 && c.y1 < a.hall.y1));
  return sealModel(model);
}

/** Levels of a multi-wing building (same as the bar with the fitted floor count). */
export function wingLevels(p: BuildingProgram, lay: WingLayout) {
  return barLevels({ ...p, floors: lay.floors }, lay.typology);
}

export { coreSpec as _coreSpec };
