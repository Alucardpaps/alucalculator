/**
 * AluCAD — deterministic residential floor-plan generator (pure, no React).
 *
 * Programme → plan model (rooms, walls, openings, stairs, lift, balconies, grid). All
 * coordinates are integer millimetres, room rectangles are measured to wall centre lines.
 *
 * Layout (Heuristic tier, AluCAD "point block" template, see rules.ts for every value):
 *  1. A central core column: fire stair(s) at its ends, a hall in the middle band, and a
 *     block with the main stair + lift in the middle of the hall (corridor ≥ 1.50 m on both
 *     sides, TS 9111).
 *  2. Units in two wings (left / right of the core), rows stacked along Y; every unit's
 *     entrance faces the core hall, near the building centre line.
 *  3. Inside a unit (spine template): service strip on the core side (entry, baths, WCs,
 *     kitchen / storage), an in-flat corridor, and facade rooms (living, bedrooms) sized
 *     by area weights. Unit width × depth = target gross area exactly (rounded to 10 mm).
 *  4. Stairs from storey height: n = ⌈H / 175⌉ risers, going G = 630 − 2R (Blondel,
 *     Neufert), dog-leg with two flights.
 */

import { computeDeterministicHash } from '@/lib/calculations/engineTrace';
import type { BuildingProgram } from './brief';
import { area, bbox, center, contains, rect, type Rect } from './geometry';
import { ARCH_SOURCES, LIFT, ROOM_MINIMA, STAIR, UNIT_RULES, WALLS, WIDTHS, stairGeometry } from './rules';

export type RoomKind =
  | 'living' | 'kitchen' | 'master' | 'bedroom' | 'bath' | 'wc' | 'entry' | 'corridor' | 'storage'
  | 'hall' | 'stair' | 'fireStair' | 'lift';

export interface PlanRoom {
  id: string;
  unitId: string | null;
  kind: RoomKind;
  label: { tr: string; en: string };
  rect: Rect;
  /** rooms with the same space id form one space (no wall between them) */
  spaceId: string;
  /** room ids this room opens to without a wall */
  openTo?: string[];
  /** net floor area inside the walls (m²) */
  netAreaM2: number;
  /** label shown on the drawing (false for secondary pieces of a space) */
  labelled: boolean;
}

export type OpeningKind = 'door' | 'entrance' | 'fireDoor' | 'balconyDoor' | 'liftDoor' | 'opening' | 'window';

export interface PlanOpening {
  id: string;
  kind: OpeningKind;
  /** 'h' = wall runs along X (line y = at); 'v' = wall runs along Y (line x = at) */
  axis: 'h' | 'v';
  at: number;
  from: number;
  to: number;
  /** wall thickness at the opening (mm) */
  thickness: number;
  /** [roomA, roomB]; 'outside' for facade openings */
  rooms: [string, string];
  /** room the leaf swings into */
  swingInto?: string;
  /** hinge end of the opening span */
  hinge?: 'from' | 'to';
}

export interface PlanStair {
  id: string;
  roomId: string;
  kind: 'main' | 'fire';
  /** clear (inner) rectangle */
  clear: Rect;
  /** direction of the flights */
  run: 'x' | 'y';
  /** the floor landing is at the low (x0 / y0) or the high end */
  landingAt: 'low' | 'high';
  risers: number;
  riserMm: number;
  goingMm: number;
  flightWidthMm: number;
}

export interface PlanLift {
  id: string;
  roomId: string;
  clear: Rect;
  /** the lift door is on the shaft's x0 wall, facing the left core corridor */
  doorSide: 'x0';
}

export interface PlanBalcony {
  id: string;
  unitId: string;
  roomId: string;
  rect: Rect;
  areaM2: number;
}

export interface PlanUnit {
  id: string;
  index: number;
  label: string;
  rect: Rect;
  side: 'L' | 'R';
  row: number;
  grossAreaM2: number;
  roomIds: string[];
  /** facade rooms on the end facade (top/bottom of the building) */
  endRow: boolean;
}

export interface PlanWall {
  rect: Rect;
  thickness: number;
  exterior: boolean;
}

export interface PlanGridAxis {
  label: string;
  value: number;
}

export interface PlanModel {
  program: BuildingProgram;
  building: Rect;
  core: Rect;
  units: PlanUnit[];
  rooms: PlanRoom[];
  openings: PlanOpening[];
  stairs: PlanStair[];
  lifts: PlanLift[];
  balconies: PlanBalcony[];
  walls: PlanWall[];
  grid: { x: PlanGridAxis[]; y: PlanGridAxis[] };
  /** human-readable assumptions (TR / EN) */
  assumptions: { tr: string; en: string }[];
  warnings: { tr: string; en: string }[];
  standards: string[];
  metadata: {
    moduleName: string;
    engineVersion: string;
    methodologyType: 'heuristic';
    standardReference: string;
    methodologyCitation: string;
    calculationHash: string;
  };
}

const R10 = (v: number) => Math.round(v / 10) * 10;
const m2 = (mm2: number) => Math.round(mm2 / 1e4) / 100;

const ROOM_LABELS: Record<RoomKind, { tr: string; en: string }> = {
  living: { tr: 'SALON', en: 'LIVING' },
  kitchen: { tr: 'MUTFAK', en: 'KITCHEN' },
  master: { tr: 'EBEVEYN Y.O.', en: 'MASTER BED' },
  bedroom: { tr: 'YATAK ODASI', en: 'BEDROOM' },
  bath: { tr: 'BANYO', en: 'BATH' },
  wc: { tr: 'WC', en: 'WC' },
  entry: { tr: 'ANTRE / HOL', en: 'ENTRY / HALL' },
  corridor: { tr: 'HOL', en: 'HALL' },
  storage: { tr: 'KİLER', en: 'STORAGE' },
  hall: { tr: 'KAT HOLÜ', en: 'LOBBY' },
  stair: { tr: 'MERDİVEN', en: 'STAIR' },
  fireStair: { tr: 'YANGIN MERDİVENİ', en: 'FIRE STAIR' },
  lift: { tr: 'ASANSÖR', en: 'LIFT' },
};

/** Unit template dimensions for a target gross area. */
export function unitDimensions(p: BuildingProgram): { W: number; D: number; S: number; C: number; F: number; kitchen: 'open' | 'closed'; notes: { tr: string; en: string }[] } {
  const A = p.unitAreaM2 * 1e6;
  const S = UNIT_RULES.serviceStripM * 1000;
  const C = WIDTHS.flatCorridorM * 1000 + WALLS.interiorM * 1000;
  const notes: { tr: string; en: string }[] = [];
  let kitchen = p.kitchen;
  const serviceNeed = (k: 'open' | 'closed') =>
    UNIT_RULES.entryLengthM * 1000 + p.bathrooms * UNIT_RULES.bathLengthM * 1000 + p.wcs * UNIT_RULES.wcLengthM * 1000 + (k === 'closed' ? UNIT_RULES.minKitchenLengthM * 1000 : 0);
  const Fpref = UNIT_RULES.facadeRoomDepthM * 1000;
  const Fmin = UNIT_RULES.minFacadeRoomDepthM * 1000;
  let D = Math.max(serviceNeed(kitchen), A / (S + C + Fpref));
  let W = A / D;
  if (W - S - C < Fmin && kitchen === 'closed') {
    kitchen = 'open';
    notes.push({
      tr: 'Küçük daire alanı nedeniyle mutfak salona açık (Amerikan mutfak) olarak çözüldü.',
      en: 'The flat is too small for a closed kitchen; an open kitchen in the living room was used.',
    });
    D = Math.max(serviceNeed(kitchen), A / (S + C + Fpref));
    W = A / D;
  }
  D = R10(D);
  W = R10(A / D);
  return { W, D, S, C, F: W - S - C, kitchen, notes };
}

interface Frame {
  /** local (u, v) rectangle → global rectangle */
  toGlobal(u0: number, v0: number, u1: number, v1: number): Rect;
  /** global coordinate of the wall line u = const (vertical wall) */
  uLine(u: number): number;
  vLine(v: number): number;
}

function unitFrame(side: 'L' | 'R', coreX: number, yNear: number, vSign: 1 | -1): Frame {
  const xs = (u: number) => (side === 'L' ? coreX - u : coreX + u);
  const ys = (v: number) => yNear + vSign * v;
  return {
    toGlobal: (u0, v0, u1, v1) => rect(xs(u0), ys(v0), xs(u1), ys(v1)),
    uLine: xs,
    vLine: ys,
  };
}

/** Generates the typical floor plan model for a building programme. */
export function generateFloorPlan(program: BuildingProgram): PlanModel {
  const p = { ...program };
  const rooms: PlanRoom[] = [];
  const openings: PlanOpening[] = [];
  const stairs: PlanStair[] = [];
  const lifts: PlanLift[] = [];
  const balconies: PlanBalcony[] = [];
  const units: PlanUnit[] = [];
  const assumptions: { tr: string; en: string }[] = [];
  const warnings: { tr: string; en: string }[] = [];
  let seq = 0;
  const nid = (pfx: string) => `${pfx}${++seq}`;

  const tExt = WALLS.exteriorM * 1000;
  const tInt = WALLS.interiorM * 1000;
  const tCore = WALLS.coreM * 1000;

  // ── stair geometry ────────────────────────────────────────────────────────
  const sg = stairGeometry(p.storeyHeightM);
  const flight = WIDTHS.stairFlightM * 1000;
  const treadsPerFlight = Math.ceil(sg.risers / 2) - 1;
  const flightLen = treadsPerFlight * sg.goingMm;
  const landing = flight; // landing depth ≥ flight width
  const stairClearW = 2 * flight + WIDTHS.stairWellM * 1000;
  const stairClearL = R10(flightLen + 2 * landing);

  // ── unit template ─────────────────────────────────────────────────────────
  const ud = unitDimensions(p);
  if (ud.kitchen !== p.kitchen) p.kitchen = ud.kitchen;
  assumptions.push(...ud.notes);
  const { W, D: Du, S, C } = ud;

  const nL = Math.ceil(p.unitsPerFloor / 2);
  const nR = Math.floor(p.unitsPerFloor / 2);
  const kMax = Math.max(nL, nR);
  const Dunits = kMax * Du;

  // ── core column ───────────────────────────────────────────────────────────
  const corridorStrip = WIDTHS.coreCorridorM * 1000 + tCore;
  const blockW = Math.max(stairClearW, LIFT.shaftWidthM * 1000) + tCore;
  const Wc = R10(2 * corridorStrip + blockW);
  const Lf = R10(stairClearW + tCore); // fire stair shaft depth (flights run along X)
  const nFire = Math.min(2, p.fireStairs);
  const mainStairL = stairClearL + tCore;
  const liftL = LIFT.shaftDepthM * 1000 + tCore;
  const blockL = (p.mainStairs > 0 ? mainStairL : 0) + (p.lifts > 0 ? liftL * Math.min(p.lifts, 2) : 0);
  const hallMin = WIDTHS.coreCorridorM * 1000 + tCore;
  const coreNeed = nFire * Lf + 2 * hallMin + blockL;
  // a single row of units has its entrance at its lower end: the core then reaches one fire
  // stair depth below the units (stair tower) so the entrance opens onto the hall
  const Dcore = Math.max(Dunits + (kMax === 1 && nFire >= 1 ? Lf + hallMin : 0), R10(coreNeed));
  // units are centred on the core; a single row is pushed up to the hall so its entrance
  // (at the row's lower end) opens onto the hall, not onto a fire stair
  const hallStart = nFire >= 1 ? Lf + hallMin : 0;
  let yUnits0 = R10((Dcore - Dunits) / 2);
  if (kMax === 1) yUnits0 = Math.min(Dcore - Dunits, Math.max(yUnits0, hallStart));
  const xc0 = nL > 0 ? W : 0;
  const xc1 = xc0 + Wc;
  const core = rect(xc0, 0, xc1, Dcore);
  const yMid = Dcore / 2;

  // fire stairs: bottom first, then top
  const fireYs: Array<{ y0: number; y1: number; landingAt: 'low' | 'high'; doorWall: number }> = [];
  if (nFire >= 1) fireYs.push({ y0: 0, y1: Lf, landingAt: 'low', doorWall: Lf });
  if (nFire >= 2) fireYs.push({ y0: Dcore - Lf, y1: Dcore, landingAt: 'low', doorWall: Dcore - Lf });
  const hallY0 = nFire >= 1 ? Lf : 0;
  const hallY1 = nFire >= 2 ? Dcore - Lf : Dcore;
  const blockY0 = R10((hallY0 + hallY1) / 2 - blockL / 2);
  const blockY1 = blockY0 + blockL;
  const bx0 = xc0 + corridorStrip;
  const bx1 = xc1 - corridorStrip;

  const hallSpace = 'hall';
  const hallRooms: PlanRoom[] = [];
  const addRoom = (r: Omit<PlanRoom, 'id' | 'netAreaM2' | 'labelled'> & { id?: string; labelled?: boolean }): PlanRoom => {
    const room: PlanRoom = { ...r, id: r.id ?? nid('r'), netAreaM2: 0, labelled: r.labelled ?? true };
    rooms.push(room);
    return room;
  };

  const hallFront = addRoom({ unitId: null, kind: 'hall', label: ROOM_LABELS.hall, rect: rect(xc0, hallY0, xc1, blockY0), spaceId: hallSpace });
  const hallBack = addRoom({ unitId: null, kind: 'hall', label: ROOM_LABELS.hall, rect: rect(xc0, blockY1, xc1, hallY1), spaceId: hallSpace, labelled: false });
  const hallLeft = addRoom({ unitId: null, kind: 'hall', label: ROOM_LABELS.hall, rect: rect(xc0, blockY0, bx0, blockY1), spaceId: hallSpace, labelled: false });
  const hallRight = addRoom({ unitId: null, kind: 'hall', label: ROOM_LABELS.hall, rect: rect(bx1, blockY0, xc1, blockY1), spaceId: hallSpace, labelled: false });
  hallRooms.push(hallFront, hallBack, hallLeft, hallRight);

  // main stair (bottom of the block, floor landing faces the front hall) + lift(s) above it
  let by = blockY0;
  if (p.mainStairs > 0) {
    const r = addRoom({ unitId: null, kind: 'stair', label: ROOM_LABELS.stair, rect: rect(bx0, by, bx1, by + mainStairL), spaceId: nid('s'), openTo: [hallFront.id] });
    stairs.push({
      id: nid('st'), roomId: r.id, kind: 'main', run: 'y', landingAt: 'low',
      clear: rect(bx0 + tCore / 2, by, bx1 - tCore / 2, by + mainStairL - tCore / 2),
      risers: sg.risers, riserMm: sg.riserMm, goingMm: sg.goingMm, flightWidthMm: flight,
    });
    by += mainStairL;
  }
  for (let i = 0; i < Math.min(p.lifts, 2); i++) {
    const r = addRoom({ unitId: null, kind: 'lift', label: ROOM_LABELS.lift, rect: rect(bx0, by, bx1, by + liftL), spaceId: nid('s') });
    const clearR = rect(r.rect.x0 + tCore / 2, r.rect.y0 + tCore / 2, r.rect.x1 - tCore / 2, r.rect.y1 - tCore / 2);
    lifts.push({ id: nid('lf'), roomId: r.id, clear: clearR, doorSide: 'x0' });
    const cy = (clearR.y0 + clearR.y1) / 2;
    openings.push({
      id: nid('o'), kind: 'liftDoor', axis: 'v', at: r.rect.x0, from: cy - 450, to: cy + 450,
      thickness: tCore, rooms: [hallLeft.id, r.id],
    });
    by += liftL;
  }

  fireYs.forEach((f, i) => {
    const r = addRoom({ unitId: null, kind: 'fireStair', label: ROOM_LABELS.fireStair, rect: rect(xc0, f.y0, xc1, f.y1), spaceId: nid('s') });
    const isTop = i === 1;
    stairs.push({
      id: nid('st'), roomId: r.id, kind: 'fire', run: 'x', landingAt: 'low',
      clear: rect(xc0 + tCore / 2, f.y0 + tCore / 2, xc1 - tCore / 2, f.y1 - tCore / 2),
      risers: sg.risers, riserMm: sg.riserMm, goingMm: sg.goingMm, flightWidthMm: flight,
    });
    // fire door from the hall into the stair, at the floor landing (low x end)
    openings.push({
      id: nid('o'), kind: 'fireDoor', axis: 'h', at: f.doorWall, from: xc0 + 400, to: xc0 + 400 + WIDTHS.fireDoorM * 1000,
      thickness: tCore, rooms: [isTop ? hallBack.id : hallFront.id, r.id], swingInto: r.id, hinge: 'from',
    });
  });

  // ── units ────────────────────────────────────────────────────────────────
  const sides: Array<{ side: 'L' | 'R'; k: number }> = [];
  if (nL > 0) sides.push({ side: 'L', k: nL });
  if (nR > 0) sides.push({ side: 'R', k: nR });
  let unitIndex = 0;
  const bedrooms = Math.max(0, p.bedrooms);
  for (const { side, k } of sides) {
    const y0 = yUnits0 + R10((Dunits - k * Du) / 2);
    for (let row = 0; row < k; row++) {
      unitIndex++;
      const uy0 = y0 + row * Du, uy1 = uy0 + Du;
      const coreX = side === 'L' ? xc0 : xc1;
      const nearBottom = (uy0 + uy1) / 2 >= yMid;
      const vSign: 1 | -1 = nearBottom ? 1 : -1;
      const yNear = nearBottom ? uy0 : uy1;
      // the far end (v = Du) is a facade when the unit is the first / last row of the building
      const endRow = nearBottom ? Math.abs(uy1 - (yUnits0 + Dunits)) < 1 : Math.abs(uy0 - yUnits0) < 1;
      const fr = unitFrame(side, coreX, yNear, vSign);
      const unitId = `u${unitIndex}`;
      const unitRect = fr.toGlobal(0, 0, W, Du);
      const roomIds: string[] = [];
      const space = `flat-${unitIndex}`;
      const addUnitRoom = (kind: RoomKind, u0: number, v0: number, u1: number, v1: number, extra: Partial<PlanRoom> = {}) => {
        const r = addRoom({ unitId, kind, label: ROOM_LABELS[kind], rect: fr.toGlobal(u0, v0, u1, v1), spaceId: extra.spaceId ?? nid('s'), ...extra });
        roomIds.push(r.id);
        return r;
      };

      // service strip
      const E = UNIT_RULES.entryLengthM * 1000;
      const entry = addUnitRoom('entry', 0, 0, S, E, { spaceId: space });
      const corridor = addUnitRoom('corridor', S, 0, S + C, Du, { spaceId: space, labelled: false });
      let v = E;
      const wet: Array<{ kind: RoomKind; len: number }> = [];
      for (let i = 0; i < p.bathrooms; i++) wet.push({ kind: 'bath', len: UNIT_RULES.bathLengthM * 1000 });
      for (let i = 0; i < p.wcs; i++) wet.push({ kind: 'wc', len: UNIT_RULES.wcLengthM * 1000 });
      // interleave bath / wc so each pair shares a shaft (b, w, b, w …)
      const ordered: typeof wet = [];
      const bs = wet.filter((w) => w.kind === 'bath'), ws = wet.filter((w) => w.kind === 'wc');
      for (let i = 0; i < Math.max(bs.length, ws.length); i++) {
        if (bs[i]) ordered.push(bs[i]);
        if (ws[i]) ordered.push(ws[i]);
      }
      const serviceRooms: PlanRoom[] = [];
      const rest = Du - E - ordered.reduce((s, w) => s + w.len, 0);
      const tailKind: RoomKind | null = p.kitchen === 'closed' ? 'kitchen' : rest >= 1200 ? 'storage' : null;
      ordered.forEach((w, i) => {
        const isLast = i === ordered.length - 1;
        const len = isLast && !tailKind ? Du - v : w.len;
        serviceRooms.push(addUnitRoom(w.kind, 0, v, S, v + len));
        v += len;
      });
      if (tailKind) serviceRooms.push(addUnitRoom(tailKind, 0, v, S, Du));

      // facade rooms
      const facade: Array<{ kind: RoomKind; w: number }> = [];
      facade.push({ kind: 'living', w: UNIT_RULES.weights.living + (p.kitchen === 'open' ? UNIT_RULES.weights.kitchenOpen : 0) });
      for (let i = 0; i < bedrooms; i++) facade.push({ kind: i === 0 ? 'master' : 'bedroom', w: i === 0 ? UNIT_RULES.weights.masterBedroom : UNIT_RULES.weights.bedroom });
      const wSum = facade.reduce((s, f) => s + f.w, 0);
      let fv = 0;
      const facadeRooms: PlanRoom[] = [];
      facade.forEach((f, i) => {
        const len = i === facade.length - 1 ? Du - fv : R10((Du * f.w) / wSum);
        const r = addUnitRoom(f.kind, S + C, fv, W, fv + len, f.kind === 'living' && p.kitchen === 'open' ? { label: { tr: 'SALON + AÇIK MUTFAK', en: 'LIVING + KITCHEN' } } : {});
        facadeRooms.push(r);
        fv += len;
      });

      // openings ------------------------------------------------------------
      const vSpan = (a: number, b: number) => {
        const g0 = fr.vLine(a), g1 = fr.vLine(b);
        return { from: Math.min(g0, g1), to: Math.max(g0, g1) };
      };
      const uSpan = (a: number, b: number) => {
        const g0 = fr.uLine(a), g1 = fr.uLine(b);
        return { from: Math.min(g0, g1), to: Math.max(g0, g1) };
      };
      // hinge on the side nearer v = v0 of the span
      const hingeV = (a: number, b: number): 'from' | 'to' => (fr.vLine(a) < fr.vLine(b) ? 'from' : 'to');
      // entrance on the core wall
      const entV0 = 400, entV1 = entV0 + WIDTHS.entranceDoorM * 1000;
      const probe = { x: coreX + (side === 'L' ? 1 : -1), y: fr.vLine((entV0 + entV1) / 2) };
      const entHall = hallRooms.find((h) => contains(h.rect, probe));
      if (entHall) {
        openings.push({ id: nid('o'), kind: 'entrance', axis: 'v', at: fr.uLine(0), ...vSpan(entV0, entV1), thickness: tCore, rooms: [entHall.id, entry.id], swingInto: entry.id, hinge: hingeV(entV0, entV1) });
      } else {
        warnings.push({ tr: `D${unitIndex}: giriş kapısı kat holüne açılamıyor.`, en: `D${unitIndex}: the entrance cannot open onto the core hall.` });
      }
      // wet rooms, kitchen, storage: doors on the corridor wall u = S
      for (const r of serviceRooms) {
        const local = localSpanV(r, fr, vSign, yNear);
        const dw = (r.kind === 'wc' ? WIDTHS.wcDoorM : r.kind === 'kitchen' ? WIDTHS.roomDoorM : WIDTHS.wetDoorM) * 1000;
        const a = local.v0 + 200, b = a + dw;
        openings.push({ id: nid('o'), kind: 'door', axis: 'v', at: fr.uLine(S), ...vSpan(a, b), thickness: tInt, rooms: [corridor.id, r.id], swingInto: r.id, hinge: hingeV(a, b) });
      }
      // facade rooms: doors on the corridor wall u = S + C
      for (const r of facadeRooms) {
        const local = localSpanV(r, fr, vSign, yNear);
        const dw = WIDTHS.roomDoorM * 1000;
        const a = local.v0 + 300;
        const b = Math.min(a + dw, local.v1 - 150);
        openings.push({ id: nid('o'), kind: 'door', axis: 'v', at: fr.uLine(S + C), ...vSpan(a, b), thickness: tInt, rooms: [corridor.id, r.id], swingInto: r.id, hinge: hingeV(a, b) });
      }
      // balconies (facade u = W), in order living, master, bedrooms…
      const nBal = Math.min(p.balconies, facadeRooms.length);
      const balconyRooms = new Set<string>();
      for (let i = 0; i < nBal; i++) {
        const r = facadeRooms[i];
        balconyRooms.add(r.id);
        const local = localSpanV(r, fr, vSign, yNear);
        const bd = UNIT_RULES.balconyDepthM * 1000;
        const bRect = fr.toGlobal(W + tExt / 2, local.v0 + 150, W + tExt / 2 + bd, local.v1 - 150);
        balconies.push({ id: nid('b'), unitId, roomId: r.id, rect: bRect, areaM2: m2(area(bRect)) });
        const a = local.v0 + 300, b = a + WIDTHS.balconyDoorM * 1000;
        openings.push({ id: nid('o'), kind: 'balconyDoor', axis: 'v', at: fr.uLine(W), ...vSpan(a, b), thickness: tExt, rooms: [r.id, 'outside'], swingInto: r.id, hinge: hingeV(a, b) });
        if (local.v1 - local.v0 > 2600) {
          const wa = b + 300, wb = Math.min(local.v1 - 300, wa + 1500);
          if (wb - wa >= 600) openings.push({ id: nid('o'), kind: 'window', axis: 'v', at: fr.uLine(W), ...vSpan(wa, wb), thickness: tExt, rooms: [r.id, 'outside'] });
        }
      }
      // windows on the long facade for rooms without a balcony
      for (const r of facadeRooms) {
        if (balconyRooms.has(r.id)) continue;
        const local = localSpanV(r, fr, vSign, yNear);
        const len = local.v1 - local.v0;
        const ww = Math.min(1800, Math.max(800, len * 0.5));
        const mid = (local.v0 + local.v1) / 2;
        openings.push({ id: nid('o'), kind: 'window', axis: 'v', at: fr.uLine(W), ...vSpan(mid - ww / 2, mid + ww / 2), thickness: tExt, rooms: [r.id, 'outside'] });
      }
      // end facade (v = Du) windows
      if (endRow) {
        const last = serviceRooms[serviceRooms.length - 1];
        if (last && (last.kind === 'kitchen' || last.kind === 'storage' || last.kind === 'bath')) {
          openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: fr.vLine(Du), ...uSpan(S / 2 - 500, S / 2 + 500), thickness: tExt, rooms: [last.id, 'outside'] });
        }
        const lastFacade = facadeRooms[facadeRooms.length - 1];
        const fw = W - S - C;
        openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: fr.vLine(Du), ...uSpan(S + C + fw / 2 - 700, S + C + fw / 2 + 700), thickness: tExt, rooms: [lastFacade.id, 'outside'] });
      }

      units.push({
        id: unitId, index: unitIndex, label: `D${unitIndex}`, rect: unitRect, side, row, grossAreaM2: m2(area(unitRect)), roomIds, endRow,
      });
    }
  }

  // ── walls ────────────────────────────────────────────────────────────────
  const walls = buildWalls(rooms, { tExt, tInt, tCore });

  // net areas: shrink each room rectangle by half the wall thickness on each side
  const halfT = (r: PlanRoom, side: 'x0' | 'x1' | 'y0' | 'y1') => wallThicknessAt(walls, r.rect, side) / 2;
  for (const r of rooms) {
    const w = r.rect.x1 - r.rect.x0 - halfT(r, 'x0') - halfT(r, 'x1');
    const h = r.rect.y1 - r.rect.y0 - halfT(r, 'y0') - halfT(r, 'y1');
    r.netAreaM2 = m2(Math.max(0, w) * Math.max(0, h));
  }

  // ── checks against minima (warnings, never silent) ─────────────────────────
  for (const r of rooms) {
    const key = r.kind === 'master' ? 'bedroom' : r.kind;
    const min = ROOM_MINIMA[key];
    if (!min || r.unitId !== 'u1') continue; // units are identical: report once
    const short = Math.min(r.rect.x1 - r.rect.x0, r.rect.y1 - r.rect.y0) / 1000;
    if (r.netAreaM2 < min.areaM2) warnings.push({ tr: `${r.label.tr}: net ${r.netAreaM2} m² < asgari ${min.areaM2} m² (PAİY md. 29)`, en: `${r.label.en}: net ${r.netAreaM2} m² < minimum ${min.areaM2} m² (PAİY Art. 29)` });
    else if (short < min.shortSideM) warnings.push({ tr: `${r.label.tr}: dar kenar ${short.toFixed(2)} m < ${min.shortSideM} m`, en: `${r.label.en}: short side ${short.toFixed(2)} m < ${min.shortSideM} m` });
  }
  if (sg.riserMm > STAIR.maxRiserMm) warnings.push({ tr: `Rıht ${sg.riserMm.toFixed(0)} mm > ${STAIR.maxRiserMm} mm`, en: `Riser ${sg.riserMm.toFixed(0)} mm > ${STAIR.maxRiserMm} mm` });

  // ── assumptions shown to the user ─────────────────────────────────────────
  assumptions.push(
    { tr: `Daire alanı ${p.unitAreaM2} m² brüt (duvar akslarına göre, balkon hariç); oda alanları net.`, en: `Flat area ${p.unitAreaM2} m² gross (to wall centre lines, balconies excluded); room areas are net.` },
    { tr: `Kat yüksekliği ${p.storeyHeightM.toFixed(2)} m → ${sg.risers} rıht × ${sg.riserMm.toFixed(1)} mm, basamak ${sg.goingMm} mm (2R+G = ${sg.blondelMm.toFixed(0)} mm).`, en: `Storey height ${p.storeyHeightM.toFixed(2)} m → ${sg.risers} risers × ${sg.riserMm.toFixed(1)} mm, going ${sg.goingMm} mm (2R+G = ${sg.blondelMm.toFixed(0)} mm).` },
    { tr: `Dış duvar ${tExt / 10} cm, iç duvar ${tInt / 10} cm, çekirdek/daire ayırım duvarı ${tCore / 10} cm.`, en: `Exterior wall ${tExt / 10} cm, partitions ${tInt / 10} cm, core / party walls ${tCore / 10} cm.` },
    { tr: `Tüm katlar tipik (aynı plan): ${p.floors} kat.`, en: `All floors are typical (same plan): ${p.floors} storeys.` },
  );
  if (p.lifts > 0) assumptions.push({ tr: `Asansör kuyusu ${LIFT.shaftWidthM}×${LIFT.shaftDepthM} m (630 kg, 8 kişi).`, en: `Lift shaft ${LIFT.shaftWidthM}×${LIFT.shaftDepthM} m (630 kg, 8 persons).` });
  if (p.lifts > 2) warnings.push({ tr: 'En fazla 2 asansör çizildi.', en: 'At most 2 lifts are drawn.' });
  if (p.fireStairs > 2) warnings.push({ tr: 'En fazla 2 yangın merdiveni çizildi.', en: 'At most 2 fire stairs are drawn.' });

  // ── grid axes ─────────────────────────────────────────────────────────────
  const unitRects = units.map((u) => u.rect);
  const building = bbox([core, ...unitRects]);
  const gx = Array.from(new Set([building.x0, ...(nL > 0 ? [xc0] : []), ...(nR > 0 ? [xc1] : []), building.x1])).sort((a, b) => a - b);
  const gy = Array.from(new Set([building.y0, ...units.flatMap((u) => [u.rect.y0, u.rect.y1]), ...(nFire > 0 ? [Lf] : []), ...(nFire > 1 ? [Dcore - Lf] : []), building.y1]))
    .sort((a, b) => a - b)
    .filter((v, i, arr) => i === 0 || v - arr[i - 1] > 1500);
  const grid = {
    x: gx.map((value, i) => ({ label: String(i + 1), value })),
    y: gy.map((value, i) => ({ label: String.fromCharCode(65 + i), value })),
  };

  const standards = [ARCH_SOURCES.iso128, ARCH_SOURCES.paiy, ARCH_SOURCES.bykhy, ARCH_SOURCES.ts9111, ARCH_SOURCES.neufert, ...(p.lifts > 0 ? [ARCH_SOURCES.iso8100] : [])];
  const model: PlanModel = {
    program: p, building, core, units, rooms, openings, stairs, lifts, balconies, walls, grid, assumptions, warnings, standards,
    metadata: {
      moduleName: 'AluCAD archPlan generator',
      engineVersion: '1.0.0',
      methodologyType: 'heuristic',
      standardReference: standards.join('; '),
      methodologyCitation: `${UNIT_RULES.ref.source}; ${STAIR.ref.source}; ${WIDTHS.ref.source}`,
      calculationHash: '',
    },
  };
  model.metadata.calculationHash = computeDeterministicHash({ program: p, rooms: rooms.map((r) => [r.kind, r.rect]), openings: openings.length });
  return model;
}

/** Local v-span of a room in its unit frame. */
function localSpanV(r: PlanRoom, fr: Frame, vSign: 1 | -1, yNear: number): { v0: number; v1: number } {
  const a = (r.rect.y0 - yNear) * vSign;
  const b = (r.rect.y1 - yNear) * vSign;
  void fr;
  return { v0: Math.min(a, b), v1: Math.max(a, b) };
}

const CORE_KINDS = new Set<RoomKind>(['stair', 'fireStair', 'lift', 'hall']);

/** Walls along every room edge; thickness from what lies on the other side. */
export function buildWalls(rooms: PlanRoom[], t: { tExt: number; tInt: number; tCore: number }): PlanWall[] {
  const walls: PlanWall[] = [];
  const noWall = (a: PlanRoom, b: PlanRoom) => a.spaceId === b.spaceId || a.openTo?.includes(b.id) || b.openTo?.includes(a.id);
  const findAt = (x: number, y: number, self: PlanRoom) => rooms.find((r) => r !== self && x > r.rect.x0 && x < r.rect.x1 && y > r.rect.y0 && y < r.rect.y1);
  const seen = new Set<string>();
  for (const r of rooms) {
    const { x0, y0, x1, y1 } = r.rect;
    const edges: Array<{ axis: 'h' | 'v'; at: number; from: number; to: number; out: number }> = [
      { axis: 'h', at: y0, from: x0, to: x1, out: -1 },
      { axis: 'h', at: y1, from: x0, to: x1, out: 1 },
      { axis: 'v', at: x0, from: y0, to: y1, out: -1 },
      { axis: 'v', at: x1, from: y0, to: y1, out: 1 },
    ];
    for (const e of edges) {
      // breakpoints along the edge from every other room's coordinates
      const cuts = new Set<number>([e.from, e.to]);
      for (const o of rooms) {
        if (e.axis === 'h') [o.rect.x0, o.rect.x1].forEach((c) => c > e.from && c < e.to && cuts.add(c));
        else [o.rect.y0, o.rect.y1].forEach((c) => c > e.from && c < e.to && cuts.add(c));
      }
      const cs = [...cuts].sort((a, b) => a - b);
      for (let i = 0; i < cs.length - 1; i++) {
        const a = cs[i], b = cs[i + 1];
        const m = (a + b) / 2;
        const probe = e.axis === 'h' ? findAt(m, e.at + e.out, r) : findAt(e.at + e.out, m, r);
        if (probe && noWall(r, probe)) continue;
        const key = `${e.axis}:${e.at}:${a}:${b}`;
        if (seen.has(key)) continue;
        seen.add(key);
        let th: number;
        let exterior = false;
        if (!probe) {
          th = t.tExt;
          exterior = true;
        } else if (CORE_KINDS.has(r.kind) || CORE_KINDS.has(probe.kind) || r.unitId !== probe.unitId) th = t.tCore;
        else th = t.tInt;
        const ext = th / 2;
        walls.push({
          rect: e.axis === 'h' ? rect(a - ext, e.at - th / 2, b + ext, e.at + th / 2) : rect(e.at - th / 2, a - ext, e.at + th / 2, b + ext),
          thickness: th,
          exterior,
        });
      }
    }
  }
  return walls;
}

/** Thickness of the wall lying on a room's side (max of walls on that line). */
function wallThicknessAt(walls: PlanWall[], r: Rect, side: 'x0' | 'x1' | 'y0' | 'y1'): number {
  const c = center(r);
  let best = 0;
  for (const w of walls) {
    const wc = center(w.rect);
    if (side === 'x0' || side === 'x1') {
      const x = side === 'x0' ? r.x0 : r.x1;
      if (Math.abs(wc.x - x) < 1 && w.rect.y0 <= c.y && w.rect.y1 >= c.y && w.rect.y1 - w.rect.y0 > w.rect.x1 - w.rect.x0) best = Math.max(best, w.thickness);
    } else {
      const y = side === 'y0' ? r.y0 : r.y1;
      if (Math.abs(wc.y - y) < 1 && w.rect.x0 <= c.x && w.rect.x1 >= c.x && w.rect.x1 - w.rect.x0 > w.rect.y1 - w.rect.y0) best = Math.max(best, w.thickness);
    }
  }
  return best;
}

