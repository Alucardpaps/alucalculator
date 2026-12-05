/**
 * AluCAD — double-loaded bar layout for schools, hospitals and malls (pure, no React).
 *
 * Heuristic tier (BAR_RULES in rules.ts, every value cited there):
 *
 *   x →  [end block] [ S band rooms …………………………………… ] [end block]
 *        [ lobby   ] [ corridor (MEB ≥ 3.00, hospital ≥ 2.00) ] [ lobby   ]
 *        [ WC/store] [ N band rooms … CORE (stair+lifts) … ]   [ WC/store]
 *
 *  - Rooms are whole multiples of a 3.6 m planning module (MEB classroom 7.2 × 7.2,
 *    poliklinik 3.6 × 7.2, ameliyathane 7.2 × 7.2, shop 7.2 × 14.4).
 *  - Each end block holds a protected fire stair in the S band, entered from a fire-safety
 *    lobby in the corridor band (BYKHY Md. 34: 3…6 m², ≥ 1.80 m in the escape direction) with
 *    a pressurisation shaft; the corridor therefore has an escape stair at both ends
 *    (two-way escape, no dead end).
 *  - The core (main stair + passenger / bed lifts + riser shafts) sits in the middle of the N
 *    band at the same module on every level, so lifts and stairs stack.
 *  - Malls: the corridor is a mall street; an atrium void (above the ground floor) holds the
 *    escalators (EN 115-1, 30°).
 *  - Every level of one building shares the module count `nMod`, so the footprint, grid and
 *    columns are identical over the height.
 */

import type { BuildingProgram } from './brief';
import { area, bbox, rect, type Rect } from './geometry';
import {
  ROOM_LABELS, type LevelKind, type PlanEscalator, type PlanLift, type PlanModel, type PlanOpening, type PlanRoom,
  type PlanShaft, type PlanStair, type RoomKind, type Side, type Structure,
} from './model';
import { buildWalls, computeNetAreas, idFactory, R10, sealModel, WALL_T } from './planKit';
import {
  ARCH_SOURCES, ARCH_SOURCES_EXT, BAR_RULES, BED_LIFT, ESCALATOR, FIRE_LOBBY, LIFT, STAIR, WIDTHS, stairGeometry,
} from './rules';
import { applyStructure, structuralGrid } from './structure';

export type BarTypology = 'school' | 'hospital' | 'mall';

interface Spec {
  kind: RoomKind;
  mods: number;
  label?: { tr: string; en: string };
  /** door clear width (mm) */
  door?: number;
  /** number of doors to the corridor */
  doors?: number;
}

const M = BAR_RULES.moduleM * 1000;

const L = (tr: string, en: string) => ({ tr, en });

/**
 * Classroom size: the MEB 7.20 × 7.20 m module unless the brief asks for an area; then the
 * room is n planning modules wide (n = 2…4) and as deep as needed for that NET area (inside
 * the walls), the proportion closest to 1.2 : 1 (MEB / Neufert classroom proportions), wing
 * depth ≤ 10.2 m so the room is still daylit from one facade. Heuristic tier.
 */
export function classroomFit(p: BuildingProgram): { mods: number; depthMm: number; netM2: number } {
  const A = p.school?.classroomAreaM2 ?? 0;
  const base = BAR_RULES.school;
  if (!(A >= 40)) return { mods: base.classroomModules, depthMm: base.depthM * 1000, netM2: 0 };
  let best: { n: number; d: number; score: number } | null = null;
  for (const n of [2, 3, 4]) {
    const w = n * M - WALL_T.tParty;
    const d = Math.max(base.depthM * 1000, Math.ceil((A * 1e6 / w + (WALL_T.tExt + WALL_T.tParty) / 2) / 100) * 100);
    if (d > 10200) continue;
    const score = Math.abs((n * M) / d - 1.2);
    if (!best || score < best.score) best = { n, d, score };
  }
  const b = best ?? { n: 4, d: 10200 };
  return { mods: b.n, depthMm: b.d, netM2: Math.round(((b.n * M - WALL_T.tParty) * (b.d - (WALL_T.tExt + WALL_T.tParty) / 2)) / 1e4) / 100 };
}

/** Bar geometry constants for a typology. */
export function barDims(p: BuildingProgram, t: BarTypology) {
  const r = BAR_RULES[t];
  const cwClear = t === 'school' ? Math.max(r.corridorM, p.school.corridorWidthM) * 1000 : r.corridorM * 1000;
  // centre-line width: the clear width holds next to the RC core walls too (half party + half core wall)
  const cw = Math.ceil((cwClear + (WALL_T.tParty + WALL_T.tCore) / 2) / 50) * 50;
  const d = t === 'school' ? classroomFit(p).depthMm : r.depthM * 1000;
  return { d, cw, cwClear, Dy: 2 * d + cw };
}

/** How a bar ends: an end block with an escape stair, a plain end block, or no end block (a wing junction). */
export type BarEnd = 'stair' | 'plain' | 'none';
/** A secondary wing of a multi-wing building carries no entrance hall / administration. */
export type BarRole = 'main' | 'wing';

/** Core block: main stair module + lift modules. */
export function coreSpec(p: BuildingProgram, t: BarTypology) {
  const lifts: Array<{ bed: boolean; w: number; dep: number }> = [];
  const nPass = Math.min(p.lifts, 3);
  const nBed = t === 'hospital' ? Math.min(p.hospital.bedLifts, 4) : 0;
  for (let i = 0; i < nBed; i++) lifts.push({ bed: true, w: BED_LIFT.shaftWidthM * 1000 + WALL_T.tCore, dep: BED_LIFT.shaftDepthM * 1000 + WALL_T.tCore });
  for (let i = 0; i < nPass; i++) lifts.push({ bed: false, w: LIFT.shaftWidthM * 1000 + WALL_T.tCore, dep: LIFT.shaftDepthM * 1000 + WALL_T.tCore });
  const liftW = lifts.reduce((s, l) => s + l.w, 0);
  const liftMods = liftW > 0 ? Math.ceil(liftW / M) : 0;
  return { lifts, liftMods, mods: (p.mainStairs > 0 ? 1 : 0) + liftMods };
}

/** Room programme of one level (rooms for the S band, N band, and an S-band centre room). */
function levelSpecs(p: BuildingProgram, t: BarTypology, level: LevelKind, quota: number, role: BarRole = 'main'): { list: Spec[]; centre?: Spec; filler: Spec; placedKey: RoomKind } {
  const list: Spec[] = [];
  if (level === 'basement') {
    return {
      list: [
        { kind: 'plant', mods: 2, label: L('TEKNİK HACİM / KAZAN', 'PLANT ROOM'), door: 1200 },
        { kind: 'shelter', mods: 2, label: L('SIĞINAK', 'SHELTER'), door: 1000 },
        { kind: 'plant', mods: 1, label: L('ELEKTRİK ODASI', 'ELECTRICAL ROOM'), door: 1000 },
        { kind: 'plant', mods: 1, label: L('SU DEPOSU / HİDROFOR', 'WATER TANK / PUMPS'), door: 1000 },
      ],
      filler: { kind: 'storage', mods: 1, label: L('DEPO', 'STORE'), door: 900 },
      placedKey: 'plant',
    };
  }
  if (t === 'school') {
    const fit = classroomFit(p);
    const cls: Spec = { kind: 'classroom', mods: fit.mods, door: 1000, doors: 2 };
    const labMods = Math.max(BAR_RULES.school.labModules, fit.mods);
    const wcs: Spec[] = [
      { kind: 'wcBlock', mods: 1, label: L('KIZ WC', 'GIRLS WC'), door: 900 },
      { kind: 'wcBlock', mods: 1, label: L('ERKEK WC', 'BOYS WC'), door: 900 },
    ];
    if (level === 'ground' && role === 'main') {
      list.push(
        { kind: 'office', mods: 1, label: L('MÜDÜR', 'HEAD TEACHER'), door: 900 },
        { kind: 'office', mods: 1, label: L('MÜDÜR YRD.', 'DEPUTY HEAD'), door: 900 },
        { kind: 'staff', mods: 2, label: L('ÖĞRETMENLER ODASI', 'STAFF ROOM'), door: 1000 },
        { kind: 'office', mods: 1, label: L('REHBERLİK', 'COUNSELLING'), door: 900 },
        ...wcs,
      );
      if (p.floors === 1) for (let i = 0; i < p.school.labs; i++) list.push({ kind: 'lab', mods: labMods, door: 1000, doors: 2, label: L('FEN LABORATUVARI', 'SCIENCE LAB') });
    } else {
      list.push(...wcs);
      const labsHere = level === 'ground' ? 0 : Math.ceil(p.school.labs / Math.max(1, p.floors - 1));
      for (let i = 0; i < labsHere; i++) list.push({ kind: 'lab', mods: labMods, door: 1000, doors: 2, label: i % 2 ? L('BT SINIFI', 'IT LAB') : L('FEN LABORATUVARI', 'SCIENCE LAB') });
    }
    for (let i = 0; i < quota; i++) list.push(cls);
    return {
      list, filler: { kind: 'storage', mods: 1, label: L('DEPO / ARŞİV', 'STORE / ARCHIVE'), door: 900 },
      placedKey: 'classroom', centre: level === 'ground' && role === 'main' ? { kind: 'lobby', mods: 2, label: L('GİRİŞ HOLÜ', 'ENTRANCE HALL') } : undefined,
    };
  }
  if (t === 'hospital') {
    if (level === 'ground') {
      list.push({ kind: 'wcBlock', mods: 1, label: L('WC (TS 9111)', 'WC (accessible)'), door: 1000 });
      const nWait = Math.max(1, Math.ceil(quota / 6));
      for (let i = 0; i < nWait; i++) list.push({ kind: 'waiting', mods: 2, label: L('BEKLEME', 'WAITING'), door: 1600 });
      for (let i = 0; i < quota; i++) list.push({ kind: 'clinic', mods: BAR_RULES.hospital.clinicModules, door: 1100 });
      if (p.floors === 1) for (let i = 0; i < p.hospital.operatingTheatres; i++) list.push({ kind: 'ot', mods: BAR_RULES.hospital.otModules, door: 1600 });
      return { list, filler: { kind: 'office', mods: 1, label: L('İDARİ', 'ADMIN'), door: 900 }, placedKey: 'clinic', centre: { kind: 'lobby', mods: 2, label: L('GİRİŞ / DANIŞMA', 'ENTRANCE / RECEPTION') } };
    }
    if (level === 'surgery') {
      list.push(
        { kind: 'recovery', mods: 2, door: 1600 },
        { kind: 'staff', mods: 1, label: L('PERSONEL SOYUNMA', 'STAFF CHANGING'), door: 900 },
        { kind: 'storage', mods: 1, label: L('STERİL DEPO', 'STERILE STORE'), door: 1000 },
        { kind: 'nurse', mods: 1, door: 1000 },
      );
      for (let i = 0; i < quota; i++) {
        list.push({ kind: 'ot', mods: BAR_RULES.hospital.otModules, door: 1600 });
        if (i % 2 === 0) list.push({ kind: 'scrub', mods: 1, door: 1200 });
      }
      return { list, filler: { kind: 'storage', mods: 1, label: L('DEPO', 'STORE'), door: 1000 }, placedKey: 'ot' };
    }
    list.push({ kind: 'nurse', mods: 1, door: 1000 }, { kind: 'storage', mods: 1, label: L('KİRLİ / TEMİZ DEPO', 'UTILITY'), door: 1000 });
    for (let i = 0; i < quota; i++) list.push({ kind: 'ward', mods: 1, door: 1200 });
    return { list, filler: { kind: 'ward', mods: 1, door: 1200 }, placedKey: 'ward' };
  }
  // mall
  list.push({ kind: 'wcBlock', mods: 1, label: L('WC / BEBEK BAKIM', 'WC / BABY CARE'), door: 1000 });
  for (let i = 0; i < quota; i++) list.push({ kind: 'shop', mods: BAR_RULES.mall.shopModules, door: 1600 });
  return { list, filler: { kind: 'shop', mods: 1, door: 1200 }, placedKey: 'shop', centre: level === 'ground' && role === 'main' ? { kind: 'lobby', mods: 2, label: L('AVM GİRİŞİ', 'MALL ENTRANCE') } : undefined };
}

/** Levels of a bar building (bottom → top) with the floor indices each one serves. */
export function barLevels(p: BuildingProgram, t: BarTypology): Array<{ level: LevelKind; floors: number[] }> {
  const out: Array<{ level: LevelKind; floors: number[] }> = [];
  for (let b = p.basements; b >= 1; b--) out.push({ level: 'basement', floors: [-b] });
  out.push({ level: 'ground', floors: [0] });
  const upper = Array.from({ length: Math.max(0, p.floors - 1) }, (_, i) => i + 1);
  if (t === 'hospital') {
    if (upper.length && p.hospital.operatingTheatres > 0) out.push({ level: 'surgery', floors: [upper.shift()!] });
    if (upper.length) out.push({ level: 'ward', floors: upper });
  } else if (upper.length) out.push({ level: 'typical', floors: upper });
  return out;
}

/** Quota of the main room kind per level (classrooms / clinics / theatres / wards / shops). */
function quotas(p: BuildingProgram, t: BarTypology, levels: Array<{ level: LevelKind; floors: number[] }>): Map<LevelKind, number> {
  const q = new Map<LevelKind, number>();
  const above = levels.filter((l) => l.level !== 'basement');
  const nFloors = above.reduce((s, l) => s + l.floors.length, 0);
  if (t === 'school') {
    const per = Math.ceil(p.school.classrooms / nFloors);
    for (const l of above) q.set(l.level, per);
  } else if (t === 'mall') {
    const per = Math.ceil(p.mall.shops / nFloors);
    for (const l of above) q.set(l.level, per);
  } else {
    q.set('ground', p.hospital.clinics);
    q.set('surgery', p.hospital.operatingTheatres);
    q.set('ward', 0);
  }
  q.set('basement', 0);
  return q;
}

interface Placed { spec: Spec; band: 'S' | 'N'; m0: number }

/** N-band module intervals [start, count) kept free for wing junctions. */
export type Reserve = Array<[number, number]>;

/** Core module index: the middle of the N band, moved off reserved modules. */
export function coreIndex(nMod: number, coreMods: number, reserve: Reserve = []): number {
  const hit = (c: number) => reserve.some(([a, n]) => c < a + n && c + coreMods > a);
  const mid = Math.floor((nMod - coreMods) / 2);
  for (let d = 0; d <= nMod; d++) for (const c of [mid - d, mid + d]) if (c >= 0 && c + coreMods <= nMod && !hit(c)) return c;
  return mid;
}

/** Packs specs into the S / N bands of nMod modules around the fixed core and centre room (reserve: N-band modules kept free). */
function pack(specs: Spec[], centre: Spec | undefined, nMod: number, coreMods: number, reserve: Reserve = []) {
  const cIdx = coreIndex(nMod, coreMods, reserve);
  const segs: Array<{ band: 'S' | 'N'; a: number; b: number; used: number }> = [];
  const placed: Placed[] = [];
  if (centre) {
    const s0 = Math.floor((nMod - centre.mods) / 2);
    placed.push({ spec: centre, band: 'S', m0: s0 });
    segs.push({ band: 'S', a: 0, b: s0, used: 0 }, { band: 'S', a: s0 + centre.mods, b: nMod, used: 0 });
  } else segs.push({ band: 'S', a: 0, b: nMod, used: 0 });
  // N band: [0, nMod) minus the core and the reserved intervals
  const cuts = [[cIdx, cIdx + coreMods], ...reserve.map(([a, n]) => [a, a + n])].sort((x, y) => x[0] - y[0]);
  let from = 0;
  for (const [a, b] of cuts) { if (a > from) segs.push({ band: 'N', a: from, b: Math.min(a, nMod), used: 0 }); from = Math.max(from, b); }
  if (from < nMod) segs.push({ band: 'N', a: from, b: nMod, used: 0 });
  const overflow: Spec[] = [];
  // big rooms first so they find room, smaller ones fill the gaps
  const order = specs.map((s, i) => ({ s, i })).sort((x, y) => y.s.mods - x.s.mods || x.i - y.i);
  for (const { s } of order) {
    const seg = segs.filter((g) => g.b - g.a - g.used >= s.mods).sort((x, y) => (y.b - y.a - y.used) - (x.b - x.a - x.used))[0];
    if (!seg) { overflow.push(s); continue; }
    placed.push({ spec: s, band: seg.band, m0: seg.a + seg.used });
    seg.used += s.mods;
  }
  return { placed, segs, cIdx, overflow };
}

/** Smallest module count that holds every level's programme. */
export function barModules(p: BuildingProgram, t: BarTypology, o: { role?: BarRole; reserveN?: (nMod: number) => Reserve } = {}): number {
  const levels = barLevels(p, t);
  const q = quotas(p, t, levels);
  const core = coreSpec(p, t);
  for (let n = Math.max(6, core.mods + 4); n <= 200; n++) {
    let ok = true;
    const res = o.reserveN?.(n) ?? [];
    if (res.reduce((s, r) => s + r[1], 0) + core.mods + 2 > n) continue;
    for (const l of levels) {
      const sp = levelSpecs(p, t, l.level, q.get(l.level) ?? 0, o.role);
      if (pack(sp.list, sp.centre, n, core.mods, res).overflow.length) { ok = false; break; }
    }
    if (ok) return n;
  }
  return 200;
}

export interface BarPlanOptions {
  level?: LevelKind;
  nMod?: number;
  structure?: Structure;
  /** end blocks (default: escape stairs at both ends when fireStairs ≥ 2) */
  ends?: { L: BarEnd; R: BarEnd };
  /** N-band modules kept free at each end (filled by the wing composer: links to other wings) */
  reserveN?: Reserve;
  role?: BarRole;
  /** skip the structural grid and sealing (the wing composer does it for the whole building) */
  raw?: boolean;
}

/** One floor plan of a school / hospital / mall bar. */
export function generateBarPlan(program: BuildingProgram, opts: BarPlanOptions = {}): PlanModel {
  const p = { ...program };
  const t = (p.typology === 'school' || p.typology === 'hospital' || p.typology === 'mall' ? p.typology : 'school') as BarTypology;
  const level: LevelKind = opts.level ?? 'typical';
  const nMod = opts.nMod ?? barModules(p, t);
  const levels = barLevels(p, t);
  const q = quotas(p, t, levels);
  const { d, cw, cwClear, Dy } = barDims(p, t);
  const { tExt, tCore, tParty } = WALL_T;
  const nid = idFactory();
  const rooms: PlanRoom[] = [];
  const openings: PlanOpening[] = [];
  const stairs: PlanStair[] = [];
  const lifts: PlanLift[] = [];
  const shafts: PlanShaft[] = [];
  const escalators: PlanEscalator[] = [];
  const voids: Rect[] = [];
  const assumptions: { tr: string; en: string }[] = [];
  const warnings: { tr: string; en: string }[] = [];
  const sg = stairGeometry(p.storeyHeightM);
  const fw = (t === 'school' || t === 'hospital' || t === 'mall' ? Math.max(WIDTHS.stairFlightM, 1.2) : WIDTHS.stairFlightM) * 1000;

  const nFireDefault = Math.min(2, p.fireStairs);
  const ends = opts.ends ?? { L: nFireDefault >= 1 ? 'stair' : 'plain', R: nFireDefault >= 2 ? 'stair' : 'plain' };
  const xb0 = ends.L === 'none' ? 0 : M, xb1 = xb0 + nMod * M; // bar between the end blocks
  const Lx = xb1 + (ends.R === 'none' ? 0 : M);
  const yS1 = d, yC1 = d + cw;
  const addRoom = (r: Omit<PlanRoom, 'id' | 'netAreaM2' | 'labelled'> & { labelled?: boolean }): PlanRoom => {
    const room: PlanRoom = { ...r, id: nid('r'), netAreaM2: 0, labelled: r.labelled ?? true };
    rooms.push(room);
    return room;
  };
  const corrSpace = 'corridor';
  const corrLabel = t === 'mall' ? L('AVM SOKAĞI', 'MALL STREET') : L('KORİDOR', 'CORRIDOR');

  // ── corridor (mall: split around the atrium) ─────────────────────────────────
  const corridorRooms: PlanRoom[] = [];
  let atrium: Rect | null = null;
  if (t === 'mall' && (p.mall.atrium || p.mall.escalators > 0)) {
    const walk = 3000 + tParty;
    const escL = R10(ESCALATOR.lengthFor(p.storeyHeightM) * 1000);
    const pairs = Math.max(1, Math.ceil(p.mall.escalators / 2));
    const aLen = Math.min(nMod * M - 2 * M, Math.max(3 * M, Math.ceil((pairs * escL + 1000) / M) * M));
    const ax0 = xb0 + Math.floor((nMod - aLen / M) / 2) * M, ax1 = ax0 + aLen; // on the module grid
    atrium = rect(ax0, yS1 + walk, ax1, yC1 - walk);
    corridorRooms.push(
      addRoom({ unitId: null, kind: 'corridor', label: corrLabel, rect: rect(xb0, yS1, ax0, yC1), spaceId: corrSpace }),
      addRoom({ unitId: null, kind: 'corridor', label: corrLabel, rect: rect(ax1, yS1, xb1, yC1), spaceId: corrSpace, labelled: false }),
      addRoom({ unitId: null, kind: 'corridor', label: corrLabel, rect: rect(ax0, yS1, ax1, atrium.y0), spaceId: corrSpace, labelled: false }),
      addRoom({ unitId: null, kind: 'corridor', label: corrLabel, rect: rect(ax0, atrium.y1, ax1, yC1), spaceId: corrSpace, labelled: false }),
    );
    addRoom({ unitId: null, kind: 'atrium', label: level === 'ground' ? ROOM_LABELS.atrium : L('ATRİUM BOŞLUĞU', 'ATRIUM VOID'), rect: atrium, spaceId: corrSpace });
    if (level !== 'ground' && level !== 'basement') voids.push({ ...atrium });
    if (level !== 'basement') {
      // escalator pairs (up + down side by side), EN 115-1
      const ew = ESCALATOR.widthM * 1000;
      const cy = (atrium.y0 + atrium.y1) / 2;
      let ex = atrium.x0 + 500;
      for (let i = 0; i < p.mall.escalators; i += 2) {
        escalators.push({ id: nid('es'), rect: rect(ex, cy - ew - 100, ex + escL, cy - 100), up: 'x+' });
        if (i + 1 < p.mall.escalators) escalators.push({ id: nid('es'), rect: rect(ex, cy + 100, ex + escL, cy + ew + 100), up: 'x-' });
        ex += escL + 500;
      }
    }
  } else {
    corridorRooms.push(addRoom({ unitId: null, kind: 'corridor', label: corrLabel, rect: rect(xb0, yS1, xb1, yC1), spaceId: corrSpace }));
  }
  const corridorAt = (x: number, y: number) => corridorRooms.find((c) => x > c.rect.x0 && x < c.rect.x1 && y >= c.rect.y0 - 1 && y <= c.rect.y1 + 1);

  // ── end blocks: fire stair + lobby + pressurisation shaft ─────────────────────
  // the lobby takes the whole corridor depth when the strip beside it would be narrower than an
  // escape passage (1.30 m gross ≈ 1.10 m clear, BYKHY Md. 33); its width then keeps it ≤ 6 m² net
  const fullLobby = cw - Math.min(cw, 2600) < 1300;
  const lobbyH = fullLobby ? cw : 2600;
  const lobbyW = fullLobby ? Math.min(2400, Math.floor(((FIRE_LOBBY.maxAreaM2 - 0.1) / ((cw - tCore) / 1000) + tCore / 1000) * 10) * 100) : 2400;
  const stairNeed = R10((Math.ceil(sg.risers / 2) - 1) * sg.goingMm + 2 * fw + tCore);
  for (const end of ['L', 'R'] as const) {
    if (ends[end] === 'none') continue;
    const ex0 = end === 'L' ? 0 : xb1, ex1 = end === 'L' ? xb0 : Lx;
    const hasStair = ends[end] === 'stair';
    const outerX = end === 'L' ? ex0 : ex1;
    const lob = end === 'L' ? rect(ex0, yS1, ex0 + lobbyW, yS1 + lobbyH) : rect(ex1 - lobbyW, yS1, ex1, yS1 + lobbyH);
    // corridor band of the end block
    const cA = end === 'L' ? rect(ex0 + lobbyW, yS1, ex1, yC1) : rect(ex0, yS1, ex1 - lobbyW, yC1);
    const corrA = addRoom({ unitId: null, kind: 'corridor', label: corrLabel, rect: hasStair ? cA : rect(ex0, yS1, ex1, yC1), spaceId: corrSpace, labelled: false });
    corridorRooms.push(corrA);
    let corrB: PlanRoom | null = null;
    if (hasStair && cw > lobbyH) {
      corrB = addRoom({ unitId: null, kind: 'corridor', label: corrLabel, rect: end === 'L' ? rect(ex0, yS1 + lobbyH, ex0 + lobbyW, yC1) : rect(ex1 - lobbyW, yS1 + lobbyH, ex1, yC1), spaceId: corrSpace, labelled: false });
      corridorRooms.push(corrB);
    }
    // S band: fire stair (run y, floor landing next to the corridor) + plant room behind it in deep bands
    if (hasStair) {
      const sy0 = level !== 'basement' && d - stairNeed >= 2400 + tCore ?R10(d - Math.max(stairNeed, 6000)) : 0;
      const st = addRoom({ unitId: null, kind: 'fireStair', label: ROOM_LABELS.fireStair, rect: rect(ex0, sy0, ex1, yS1), spaceId: nid('s') });
      stairs.push({ id: nid('st'), roomId: st.id, kind: 'fire', run: 'y', landingAt: 'high', clear: rect(ex0 + tCore / 2, sy0 + tCore / 2, ex1 - tCore / 2, yS1 - tCore / 2), risers: sg.risers, riserMm: sg.riserMm, goingMm: sg.goingMm, flightWidthMm: fw });
      if (sy0 > 0 && level !== 'ground') {
        // upper floors: the plant room below continues as a service / ventilation riser
        const sh = addRoom({ unitId: null, kind: 'shaft', label: L('TESİSAT / HAVALANDIRMA ŞAFTI', 'SERVICE / VENT RISER'), rect: rect(ex0, 0, ex1, sy0), spaceId: nid('s') });
        shafts.push({ id: nid('sh'), kind: 'service', rect: rect(sh.rect.x0 + 150, sh.rect.y0 + 150, sh.rect.x1 - 150, sh.rect.y1 - 150), roomId: sh.id });
      } else if (sy0 > 0) {
        const pr = addRoom({ unitId: nid('u'), kind: 'plant', label: L('TEKNİK HACİM', 'PLANT ROOM'), rect: rect(ex0, 0, ex1, sy0), spaceId: nid('s'), facing: end === 'L' ? 'x0' : 'x1' });
        openings.push({ id: nid('o'), kind: 'door', axis: 'v', at: outerX, from: 600, to: 1600, thickness: tExt, rooms: [pr.id, 'outside'], swingInto: 'outside', hinge: 'from' });
        openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: 0, from: R10((ex0 + ex1) / 2 - 500), to: R10((ex0 + ex1) / 2 + 500), thickness: tExt, rooms: [pr.id, 'outside'] });
      }
      const lobby = addRoom({ unitId: null, kind: 'fireLobby', label: ROOM_LABELS.fireLobby, rect: lob, spaceId: nid('s') });
      // lobby → stair (floor landing), corridor → lobby
      const sx = end === 'L' ? lob.x0 + 500 : lob.x1 - 500 - WIDTHS.fireDoorM * 1000;
      openings.push({ id: nid('o'), kind: 'fireDoor', axis: 'h', at: yS1, from: sx, to: sx + WIDTHS.fireDoorM * 1000, thickness: tCore, rooms: [lobby.id, st.id], swingInto: st.id, hinge: end === 'L' ? 'from' : 'to' });
      const ly = R10(yS1 + lobbyH / 2);
      const lx = end === 'L' ? lob.x1 : lob.x0;
      openings.push({ id: nid('o'), kind: 'fireDoor', axis: 'v', at: lx, from: ly - 550, to: ly + 550, thickness: tCore, rooms: [corrA.id, lobby.id], swingInto: lobby.id, hinge: 'from' });
      const [sw, sd] = FIRE_LOBBY.pressShaftM.map((v) => v * 1000);
      const shx = end === 'L' ? lob.x0 + tExt / 2 : lob.x1 - tExt / 2 - sw;
      shafts.push({ id: nid('sh'), kind: 'press', rect: rect(shx, lob.y1 - tCore / 2 - sd, shx + sw, lob.y1 - tCore / 2), roomId: lobby.id });
      // ground: the stair leaves the building directly at its floor landing
      if (level === 'ground') openings.push({ id: nid('o'), kind: 'fireDoor', axis: 'v', at: outerX, from: yS1 - 300 - 1200, to: yS1 - 300, thickness: tExt, rooms: [st.id, 'outside'], swingInto: 'outside', hinge: 'to' });
    } else {
      const f = addRoom({ unitId: nid('u'), kind: 'storage', label: L('DEPO', 'STORE'), rect: rect(ex0, 0, ex1, yS1), spaceId: nid('s'), facing: 'y1' });
      openings.push({ id: nid('o'), kind: 'door', axis: 'h', at: yS1, from: R10((ex0 + ex1) / 2 - 450), to: R10((ex0 + ex1) / 2 + 450), thickness: tParty, rooms: [corrA.id, f.id], swingInto: f.id, hinge: 'from' });
    }
    // corridor end: exit door on the ground floor, window above
    const endRoom = corrB ?? (hasStair ? null : corrA);
    if (endRoom && level !== 'basement') {
      const cy = R10((endRoom.rect.y0 + endRoom.rect.y1) / 2);
      if (level === 'ground') openings.push({ id: nid('o'), kind: 'entrance', axis: 'v', at: outerX, from: cy - 750, to: cy + 750, thickness: tExt, rooms: [endRoom.id, 'outside'], swingInto: 'outside', hinge: 'from' });
      else if (endRoom.rect.y1 - endRoom.rect.y0 > 1400) openings.push({ id: nid('o'), kind: 'window', axis: 'v', at: outerX, from: cy - 500, to: cy + 500, thickness: tExt, rooms: [endRoom.id, 'outside'] });
    }
    // N band: WC / store room, door from the corridor (mall: service store)
    const nr = addRoom({ unitId: nid('u'), kind: t === 'mall' ? 'storage' : 'wcBlock', label: t === 'mall' ? L('SERVİS DEPO', 'SERVICE STORE') : t === 'hospital' ? L('PERSONEL WC', 'STAFF WC') : L('ENGELLİ WC', 'ACCESSIBLE WC'), rect: rect(ex0, yC1, ex1, Dy), spaceId: nid('s'), facing: 'y0' });
    const free = corrB ?? corrA;
    const fx0 = Math.max(free.rect.x0, ex0) + 150, fx1 = Math.min(free.rect.x1, ex1) - 150;
    const dw = Math.min(1000, fx1 - fx0);
    if (free.rect.y1 >= yC1 - 1 && dw >= 800) {
      const dx = end === 'L' ? fx1 - dw : fx0;
      openings.push({ id: nid('o'), kind: 'door', axis: 'h', at: yC1, from: dx, to: dx + dw, thickness: tParty, rooms: [free.id, nr.id], swingInto: nr.id, hinge: 'from' });
    } else warnings.push({ tr: 'Uç blok odasına koridordan kapı açılamadı.', en: 'No corridor door for the end-block room.' });
    if (level !== 'basement') openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: Dy, from: R10((ex0 + ex1) / 2 - 600), to: R10((ex0 + ex1) / 2 + 600), thickness: tExt, rooms: [nr.id, 'outside'] });
  }

  // ── core: main stair + lifts in the middle of the N band ─────────────────────
  const core = coreSpec(p, t);
  const sp = levelSpecs(p, t, level, q.get(level) ?? 0, opts.role);
  const pk = pack(sp.list, sp.centre, nMod, core.mods, opts.reserveN);
  if (pk.overflow.length) warnings.push({ tr: `${pk.overflow.length} mahal bu kata sığmadı.`, en: `${pk.overflow.length} rooms did not fit on this level.` });
  const coreX0 = xb0 + pk.cIdx * M;
  let cx = coreX0;
  if (p.mainStairs > 0) {
    const sr = addRoom({ unitId: null, kind: 'stair', label: ROOM_LABELS.stair, rect: rect(cx, yC1, cx + M, Dy), spaceId: nid('s'), openTo: [corridorAt(cx + M / 2, yC1)?.id ?? ''] });
    stairs.push({ id: nid('st'), roomId: sr.id, kind: 'main', run: 'y', landingAt: 'low', clear: rect(cx + tCore / 2, yC1, cx + M - tCore / 2, Dy - tCore / 2), risers: sg.risers, riserMm: sg.riserMm, goingMm: sg.goingMm, flightWidthMm: Math.min(1500, (M - tCore - 100) / 2) });
    cx += M;
  }
  if (core.lifts.length) {
    const blockX1 = cx + core.liftMods * M;
    let lx = cx;
    const behind: Rect[] = [];
    // a sliver left in the lift modules goes to the last shaft (no gaps in the floor tiling)
    const sliver = blockX1 - cx - core.lifts.reduce((s, l) => s + l.w, 0);
    if (sliver > 0 && sliver <= 600) core.lifts[core.lifts.length - 1].w += sliver;
    for (const lf of core.lifts) {
      const lr = addRoom({ unitId: null, kind: 'lift', label: lf.bed ? L('YATAK ASANSÖRÜ', 'BED LIFT') : ROOM_LABELS.lift, rect: rect(lx, yC1, lx + lf.w, yC1 + lf.dep), spaceId: nid('s') });
      const clear = rect(lx + tCore / 2, yC1 + tCore / 2, lx + lf.w - tCore / 2, yC1 + lf.dep - tCore / 2);
      lifts.push({ id: nid('lf'), roomId: lr.id, clear, doorSide: 'y0', bed: lf.bed });
      const mid = (clear.x0 + clear.x1) / 2, half = lf.bed ? 650 : 450;
      const corr = corridorAt(mid, yC1);
      if (corr) openings.push({ id: nid('o'), kind: 'liftDoor', axis: 'h', at: yC1, from: mid - half, to: mid + half, thickness: tCore, rooms: [corr.id, lr.id] });
      behind.push(rect(lx, yC1 + lf.dep, lx + lf.w, Dy));
      lx += lf.w;
    }
    // riser shafts behind the lifts and in the rest of the lift modules
    const shaftRooms = [...behind, ...(blockX1 - lx > 0 ?[rect(lx, yC1, blockX1, Dy)] : [])];
    for (const r of shaftRooms) {
      const sh = addRoom({ unitId: null, kind: 'shaft', label: L('TESİSAT ŞAFTI', 'RISER SHAFT'), rect: r, spaceId: nid('s'), labelled: r.x1 - r.x0 > 1200 });
      shafts.push({ id: nid('sh'), kind: 'service', rect: rect(r.x0 + tParty / 2, r.y0 + tParty / 2, r.x1 - tParty / 2, r.y1 - tParty / 2), roomId: sh.id });
    }
  }

  // ── band rooms ───────────────────────────────────────────────────────────────
  const fill: Placed[] = [...pk.placed];
  for (const seg of pk.segs) {
    const free = seg.b - seg.a - seg.used;
    for (let i = 0; i < free; i++) fill.push({ spec: sp.filler, band: seg.band, m0: seg.a + seg.used + i });
  }
  for (const pl of fill) {
    const s = pl.spec;
    const x0 = xb0 + pl.m0 * M, x1 = x0 + s.mods * M;
    const S = pl.band === 'S';
    const y0 = S ? 0 : yC1, y1 = S ? yS1 : Dy;
    const wallY = S ? yS1 : yC1;
    const facing: Side = S ? 'y1' : 'y0';
    const unitId = nid('u');
    const label = s.label ?? ROOM_LABELS[s.kind];
    if (s.kind === 'lobby') {
      const corr = corridorAt((x0 + x1) / 2, wallY);
      const lob = addRoom({ unitId: null, kind: 'lobby', label, rect: rect(x0, y0, x1, y1), spaceId: corrSpace, facing });
      if (corr) lob.openTo = [corr.id];
      const mid = R10((x0 + x1) / 2);
      if (level === 'ground') openings.push({ id: nid('o'), kind: 'entrance', axis: 'h', at: S ? 0 : Dy, from: mid - 900, to: mid + 900, thickness: tExt, rooms: [lob.id, 'outside'], swingInto: 'outside', hinge: 'from' });
      for (const wx of [x0 + 600, x1 - 1800]) openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: S ? 0 : Dy, from: wx, to: wx + 1200, thickness: tExt, rooms: [lob.id, 'outside'] });
      continue;
    }
    let main: PlanRoom;
    if (s.kind === 'ward') {
      // en-suite: bath + entry niche on the corridor side, bed area on the facade side
      const bathD = 2300;
      const by0 = S ? yS1 - bathD : yC1, by1 = S ? yS1 : yC1 + bathD;
      const sid = nid('s');
      const bath = addRoom({ unitId, kind: 'bath', label: L('BANYO', 'BATH'), rect: rect(x0, by0, x0 + 1800, by1), spaceId: nid('s'), facing: 'x1' });
      const entry = addRoom({ unitId, kind: 'ward', label, rect: rect(x0 + 1800, by0, x1, by1), spaceId: sid, labelled: false, facing });
      main = addRoom({ unitId, kind: 'ward', label, rect: S ? rect(x0, 0, x1, by0) : rect(x0, by1, x1, Dy), spaceId: sid, facing });
      const corr = corridorAt((x0 + x1) / 2, wallY);
      const dxa = x0 + 1800 + 200;
      if (corr) openings.push({ id: nid('o'), kind: 'door', axis: 'h', at: wallY, from: dxa, to: dxa + (s.door ?? 1200), thickness: tParty, rooms: [corr.id, entry.id], swingInto: entry.id, hinge: 'to' });
      const bdy = S ? by0 + 300 : by1 - 1100;
      openings.push({ id: nid('o'), kind: 'door', axis: 'v', at: x0 + 1800, from: bdy, to: bdy + 800, thickness: WALL_T.tInt, rooms: [entry.id, bath.id], swingInto: bath.id, hinge: 'from' });
      shafts.push({ id: nid('sh'), kind: 'wet', rect: rect(x0 + tParty / 2, S ? by1 - tParty / 2 - 350 : by0 + tParty / 2, x0 + tParty / 2 + 450, S ? by1 - tParty / 2 : by0 + tParty / 2 + 350), roomId: bath.id });
    } else {
      main = addRoom({ unitId, kind: s.kind, label, rect: rect(x0, y0, x1, y1), spaceId: nid('s'), facing });
      const nDoors = Math.max(1, Math.min(s.doors ?? 1, s.mods));
      for (let k = 0; k < nDoors; k++) {
        const dw = s.door ?? 900;
        const a = nDoors === 1 ? (s.mods === 1 ? x0 + R10((M - dw) / 2) : x0 + 700) : k === 0 ? x0 + 700 : x1 - 700 - dw;
        const corr = corridorAt(a + dw / 2, wallY);
        if (corr) openings.push({ id: nid('o'), kind: 'door', axis: 'h', at: wallY, from: a, to: a + dw, thickness: tParty, rooms: [corr.id, main.id], swingInto: main.id, hinge: k === 0 ? 'from' : 'to' });
      }
      if (s.kind === 'shop') {
        // shopfront glazing onto the mall street
        const ga = x0 + 700 + (s.door ?? 1600) + 300, gb = x1 - 600;
        const corr = corridorAt((ga + gb) / 2, wallY);
        if (corr && gb - ga >= 900) openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: wallY, from: ga, to: gb, thickness: tParty, rooms: [corr.id, main.id] });
      }
      if (s.kind === 'wcBlock' || s.kind === 'scrub') shafts.push({ id: nid('sh'), kind: 'wet', rect: rect(x1 - tParty / 2 - 500, S ? 0 + tExt / 2 : Dy - tExt / 2 - 400, x1 - tParty / 2, S ? tExt / 2 + 400 : Dy - tExt / 2), roomId: main.id });
    }
    // facade windows, one per module, between the columns
    if (level !== 'basement' && s.kind !== 'ot' && s.kind !== 'shop') {
      for (let k = 0; k < s.mods; k++) {
        const mx = x0 + k * M + M / 2;
        const ww = s.kind === 'wcBlock' || s.kind === 'storage' ? 1000 : 2200;
        openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: S ? 0 : Dy, from: mx - ww / 2, to: mx + ww / 2, thickness: tExt, rooms: [main.id, 'outside'] });
      }
    }
  }

  // ── walls, net areas, structure ──────────────────────────────────────────────
  const walls = buildWalls(rooms);
  computeNetAreas(rooms, walls);
  const building = bbox(rooms.map((r) => r.rect));
  const bandName = { school: L('okul', 'school'), hospital: L('hastane', 'hospital'), mall: L('AVM', 'mall') }[t];
  if (level === 'typical' || level === 'ground') {
    assumptions.push(
      { tr: `${bandName.tr} için çift yönlü koridor tipi: ${BAR_RULES.moduleM} m modül, kanat derinliği ${d / 1000} m, koridor net ${(cwClear / 1000).toFixed(2)} m.`, en: `Double-loaded ${bandName.en} bar: ${BAR_RULES.moduleM} m module, wing depth ${d / 1000} m, clear corridor ${(cwClear / 1000).toFixed(2)} m.` },
      { tr: `Kat yüksekliği ${p.storeyHeightM.toFixed(2)} m → ${sg.risers} rıht × ${sg.riserMm.toFixed(1)} mm, basamak ${sg.goingMm} mm.`, en: `Storey height ${p.storeyHeightM.toFixed(2)} m → ${sg.risers} risers × ${sg.riserMm.toFixed(1)} mm, going ${sg.goingMm} mm.` },
      { tr: 'Koridorun iki ucunda yangın güvenlik holü + basınçlandırılmış kaçış merdiveni; çekirdek (ana merdiven + asansörler) N kanadının ortasında.', en: 'Both corridor ends have a fire lobby + pressurised escape stair; the core (main stair + lifts) is in the middle of the N wing.' },
    );
  }
  const placedCount = fill.filter((f) => f.spec.kind === sp.placedKey).length;
  const quota = q.get(level) ?? 0;
  if (quota && placedCount > quota && level !== 'ward') assumptions.push({ tr: `Bu katta modül tamamlamak için ${placedCount - quota} ek ${ROOM_LABELS[sp.placedKey].tr.toLowerCase()} çizildi.`, en: `${placedCount - quota} extra ${ROOM_LABELS[sp.placedKey].en.toLowerCase()} drawn to complete the modules on this level.` });
  const std = {
    school: [ARCH_SOURCES_EXT.meb, ARCH_SOURCES.ts9111],
    hospital: [ARCH_SOURCES_EXT.saglik, ARCH_SOURCES_EXT.bykhy49, ARCH_SOURCES_EXT.iso8100bed],
    mall: [ARCH_SOURCES_EXT.en115, ARCH_SOURCES.ts9111],
  }[t];
  const standards = [ARCH_SOURCES.iso128, ARCH_SOURCES.bykhy, ARCH_SOURCES_EXT.bykhy34, ...std, ARCH_SOURCES.neufert];
  const model: PlanModel = {
    program: p, typology: t, level, building, core: rect(coreX0, yC1, coreX0 + core.mods * M, Dy), units: [], rooms, openings, stairs, lifts,
    balconies: [], walls, shafts, escalators, voids, grid: { x: [], y: [] }, columns: [], assumptions, warnings, standards,
    metadata: {
      moduleName: 'AluCAD archPlan bar generator',
      engineVersion: '2.0.0',
      methodologyType: 'heuristic',
      standardReference: standards.join('; '),
      methodologyCitation: `${BAR_RULES[t].ref.source}; ${STAIR.ref.source}; ${FIRE_LOBBY.ref.source}`,
      calculationHash: '',
    },
  };
  void area;
  if (opts.raw) return model;
  applyStructure(model, opts.structure ?? structuralGrid(model));
  return sealModel(model);
}
