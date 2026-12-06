/**
 * AluCAD — deterministic residential floor-plan generator (pure, no React).
 *
 * Programme → plan model (rooms, walls, openings, stairs, lift, balconies, shafts). All
 * coordinates are integer millimetres, room rectangles are measured to wall centre lines.
 *
 * Layout (Heuristic tier, AluCAD "point block" template, see rules.ts for every value):
 *  1. A central core column: fire stair(s) at its ends, each entered through a fire-safety
 *     lobby with a pressurisation shaft (BYKHY Md. 34), a hall in the middle band, and a
 *     block with the main stair + lift in the middle of the hall (corridor ≥ 1.50 m on both
 *     sides, TS 9111).
 *  2. Units in two wings (left / right of the core), rows stacked along Y; every unit's
 *     entrance faces the core hall, near the building centre line.
 *  3. Inside a unit (spine template): service strip on the core side (entry, baths, WCs,
 *     kitchen / storage, each wet room with a riser shaft), an in-flat corridor, and facade
 *     rooms (living, bedrooms) sized by area weights. Unit width × depth = target gross area.
 *  4. Stairs from storey height: n = ⌈H / 175⌉ risers, going G = 630 − 2R (Blondel,
 *     Neufert), dog-leg with two flights.
 *  5. Levels: the same frame serves the ground floor (one flat slot becomes the entrance
 *     hall), retail floors of a mixed-use block (flats → shops) and basements (flats →
 *     storage / shelter / plant rooms), so the structure stays continuous.
 */

import type { BuildingProgram } from './brief';
import { area, bbox, contains, rect, type Rect } from './geometry';
import {
  ROOM_LABELS, type LevelKind, type PlanBalcony, type PlanLift, type PlanModel, type PlanOpening, type PlanRoom,
  type PlanShaft, type PlanStair, type PlanUnit, type RoomKind, type Side, type Structure,
} from './model';
import { buildWalls, computeNetAreas, idFactory, m2, R10, sealModel, WALL_T } from './planKit';
import { ARCH_SOURCES, ARCH_SOURCES_EXT, FIRE_LOBBY, LIFT, ROOM_MINIMA, STAIR, UNIT_RULES, WIDTHS, stairGeometry } from './rules';
import { applyStructure, structuralGrid } from './structure';

export type { PlanModel, PlanRoom, PlanOpening, PlanStair, PlanUnit, PlanBalcony, RoomKind, PlanLift } from './model';
export { buildWalls } from './planKit';

/** Unit template dimensions for a target gross area. */
export function unitDimensions(p: BuildingProgram): { W: number; D: number; S: number; C: number; F: number; kitchen: 'open' | 'closed'; notes: { tr: string; en: string }[] } {
  const A = p.unitAreaM2 * 1e6;
  const S = UNIT_RULES.serviceStripM * 1000;
  const C = WIDTHS.flatCorridorM * 1000 + WALL_T.tInt;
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
  toGlobal(u0: number, v0: number, u1: number, v1: number): Rect;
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

export interface FloorPlanOptions {
  /** which level of the building this plan is (default 'typical') */
  level?: LevelKind;
  /** shared structural grid + columns (from the typical floor); computed when missing */
  structure?: Structure;
}

/** What a unit slot holds on a level. */
type SlotUse = 'flat' | 'entrance' | 'shop' | 'basement';

/** Generates one floor plan of a residential / mixed-use point block. */
export function generateFloorPlan(program: BuildingProgram, opts: FloorPlanOptions = {}): PlanModel {
  const p = { ...program };
  const level: LevelKind = opts.level ?? 'typical';
  const rooms: PlanRoom[] = [];
  const openings: PlanOpening[] = [];
  const stairs: PlanStair[] = [];
  const lifts: PlanLift[] = [];
  const balconies: PlanBalcony[] = [];
  const units: PlanUnit[] = [];
  const shafts: PlanShaft[] = [];
  const assumptions: { tr: string; en: string }[] = [];
  const warnings: { tr: string; en: string }[] = [];
  const nid = idFactory();

  const { tExt, tInt, tCore } = WALL_T;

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
  if (level === 'typical') assumptions.push(...ud.notes);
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
  const lobbyD = nFire > 0 ? FIRE_LOBBY.depthM * 1000 : 0;
  const lobbyW = FIRE_LOBBY.widthM * 1000;
  const mainStairL = stairClearL + tCore;
  const liftL = LIFT.shaftDepthM * 1000 + tCore;
  const blockL = (p.mainStairs > 0 ? mainStairL : 0) + (p.lifts > 0 ? liftL * Math.min(p.lifts, 2) : 0);
  const hallMin = WIDTHS.coreCorridorM * 1000 + tCore;
  const coreNeed = nFire * (Lf + lobbyD) + 2 * hallMin + blockL;
  const Dcore = Math.max(Dunits + (kMax === 1 && nFire >= 1 ? Lf + lobbyD + hallMin : 0), R10(coreNeed));
  const hallStart = nFire >= 1 ? Lf + lobbyD : 0;
  let yUnits0 = R10((Dcore - Dunits) / 2);
  if (kMax === 1) yUnits0 = Math.min(Dcore - Dunits, Math.max(yUnits0, hallStart));
  const xc0 = nL > 0 ? W : 0;
  const xc1 = xc0 + Wc;
  const core = rect(xc0, 0, xc1, Dcore);
  const yMid = Dcore / 2;

  // fire stairs: bottom first, then top. Each is entered from a fire-safety lobby.
  const fireYs: Array<{ y0: number; y1: number; lob: Rect; doorWall: number; lobbyDoorX: number }> = [];
  if (nFire >= 1) fireYs.push({ y0: 0, y1: Lf, lob: rect(xc0, Lf, xc0 + lobbyW, Lf + lobbyD), doorWall: Lf, lobbyDoorX: xc0 + lobbyW });
  if (nFire >= 2) fireYs.push({ y0: Dcore - Lf, y1: Dcore, lob: rect(xc0, Dcore - Lf - lobbyD, xc0 + lobbyW, Dcore - Lf), doorWall: Dcore - Lf, lobbyDoorX: xc0 + lobbyW });
  const hallY0 = nFire >= 1 ? Lf + lobbyD : 0;
  const hallY1 = nFire >= 2 ? Dcore - Lf - lobbyD : Dcore;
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
  // hall strips beside the fire lobbies
  const besideLobby: PlanRoom[] = fireYs.map((f) => addRoom({ unitId: null, kind: 'hall', label: ROOM_LABELS.hall, rect: rect(f.lobbyDoorX, f.lob.y0, xc1, f.lob.y1), spaceId: hallSpace, labelled: false }));
  hallRooms.push(...besideLobby);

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
    openings.push({ id: nid('o'), kind: 'liftDoor', axis: 'v', at: r.rect.x0, from: cy - 450, to: cy + 450, thickness: tCore, rooms: [hallLeft.id, r.id] });
    by += liftL;
  }

  fireYs.forEach((f, i) => {
    const r = addRoom({ unitId: null, kind: 'fireStair', label: ROOM_LABELS.fireStair, rect: rect(xc0, f.y0, xc1, f.y1), spaceId: nid('s') });
    stairs.push({
      id: nid('st'), roomId: r.id, kind: 'fire', run: 'x', landingAt: 'low',
      clear: rect(xc0 + tCore / 2, f.y0 + tCore / 2, xc1 - tCore / 2, f.y1 - tCore / 2),
      risers: sg.risers, riserMm: sg.riserMm, goingMm: sg.goingMm, flightWidthMm: flight,
    });
    const lob = addRoom({ unitId: null, kind: 'fireLobby', label: ROOM_LABELS.fireLobby, rect: f.lob, spaceId: nid('s') });
    const hall = besideLobby[i];
    // lobby → stair at the floor landing (low x end), hall → lobby on the lobby's side wall
    openings.push({ id: nid('o'), kind: 'fireDoor', axis: 'h', at: f.doorWall, from: xc0 + 400, to: xc0 + 400 + WIDTHS.fireDoorM * 1000, thickness: tCore, rooms: [lob.id, r.id], swingInto: r.id, hinge: 'from' });
    const ly = (f.lob.y0 + f.lob.y1) / 2;
    openings.push({ id: nid('o'), kind: 'fireDoor', axis: 'v', at: f.lobbyDoorX, from: ly - 500, to: ly + 500, thickness: tCore, rooms: [hall.id, lob.id], swingInto: lob.id, hinge: i === 0 ? 'to' : 'from' });
    // pressurisation shaft in the lobby's far corner (BYKHY Md. 34)
    const [sw, sd] = FIRE_LOBBY.pressShaftM.map((v) => v * 1000);
    const sy = i === 0 ? f.lob.y1 - tCore / 2 - sd : f.lob.y0 + tCore / 2;
    shafts.push({ id: nid('sh'), kind: 'press', rect: rect(xc0 + tCore / 2, sy, xc0 + tCore / 2 + sw, sy + sd), roomId: lob.id });
    // ground floor: the fire stair leaves the building directly (BYKHY Md. 41(1))
    if (level === 'ground' || level === 'commercial') {
      const yOut = i === 0 ? f.y0 : f.y1;
      openings.push({ id: nid('o'), kind: 'fireDoor', axis: 'h', at: yOut, from: xc1 - 400 - WIDTHS.fireDoorM * 1000, to: xc1 - 400, thickness: tExt, rooms: [r.id, 'outside'], swingInto: 'outside', hinge: 'to' });
    }
  });

  // ── units ────────────────────────────────────────────────────────────────
  const sides: Array<{ side: 'L' | 'R'; k: number }> = [];
  if (nL > 0) sides.push({ side: 'L', k: nL });
  if (nR > 0) sides.push({ side: 'R', k: nR });
  let unitIndex = 0;
  const bedrooms = Math.max(0, p.bedrooms);
  const basementCycle: RoomKind[] = ['shelter', 'storage', 'plant', 'storage'];
  for (const { side, k } of sides) {
    const y0 = yUnits0 + R10((Dunits - k * Du) / 2);
    for (let row = 0; row < k; row++) {
      unitIndex++;
      const uy0 = y0 + row * Du, uy1 = uy0 + Du;
      const coreX = side === 'L' ? xc0 : xc1;
      const nearBottom = (uy0 + uy1) / 2 >= yMid;
      const vSign: 1 | -1 = nearBottom ? 1 : -1;
      const yNear = nearBottom ? uy0 : uy1;
      const endRow = nearBottom ? Math.abs(uy1 - (yUnits0 + Dunits)) < 1 : Math.abs(uy0 - yUnits0) < 1;
      const fr = unitFrame(side, coreX, yNear, vSign);
      const unitId = `u${unitIndex}`;
      const unitRect = fr.toGlobal(0, 0, W, Du);
      const roomIds: string[] = [];
      const facadeSide: Side = side === 'L' ? 'x0' : 'x1';
      const coreSide: Side = side === 'L' ? 'x1' : 'x0';
      const vSpan = (a: number, b: number) => {
        const g0 = fr.vLine(a), g1 = fr.vLine(b);
        return { from: Math.min(g0, g1), to: Math.max(g0, g1) };
      };
      const uSpan = (a: number, b: number) => {
        const g0 = fr.uLine(a), g1 = fr.uLine(b);
        return { from: Math.min(g0, g1), to: Math.max(g0, g1) };
      };
      const hingeV = (a: number, b: number): 'from' | 'to' => (fr.vLine(a) < fr.vLine(b) ? 'from' : 'to');
      const entV0 = 400, entV1 = entV0 + WIDTHS.entranceDoorM * 1000;
      const probe = { x: coreX + (side === 'L' ? 1 : -1), y: fr.vLine((entV0 + entV1) / 2) };
      const entHall = hallRooms.find((h) => contains(h.rect, probe));

      const use: SlotUse = level === 'basement' ? 'basement'
        : level === 'commercial' ? (unitIndex === 1 ? 'entrance' : 'shop')
          : level === 'ground' ? (unitIndex === 1 ? 'entrance' : p.typology === 'mixed' ? 'shop' : 'flat')
            : 'flat';

      if (use !== 'flat') {
        const sid = `${use}-${unitIndex}`;
        if (use === 'entrance') {
          // building entrance hall + caretaker / storage at the far end
          const farL = Math.min(2600, Du - 3000);
          const lob = addRoom({ unitId: null, kind: 'lobby', label: ROOM_LABELS.lobby, rect: fr.toGlobal(0, 0, W, Du - farL), spaceId: sid, facing: coreSide });
          const store = addRoom({ unitId: sid, kind: 'office', label: { tr: 'YÖNETİCİ / DEPO', en: 'CARETAKER / STORE' }, rect: fr.toGlobal(0, Du - farL, W, Du), spaceId: nid('s'), facing: nearBottom ? 'y0' : 'y1' });
          if (entHall) openings.push({ id: nid('o'), kind: 'opening', axis: 'v', at: fr.uLine(0), ...vSpan(300, 300 + 1600), thickness: tCore, rooms: [entHall.id, lob.id] });
          const mid = (Du - farL) / 2;
          openings.push({ id: nid('o'), kind: 'entrance', axis: 'v', at: fr.uLine(W), ...vSpan(mid - 600, mid + 600), thickness: tExt, rooms: [lob.id, 'outside'], swingInto: lob.id, hinge: hingeV(mid - 600, mid + 600) });
          for (const [a, b] of [[400, mid - 1000], [mid + 1000, Du - farL - 400]]) if (b - a >= 900) openings.push({ id: nid('o'), kind: 'window', axis: 'v', at: fr.uLine(W), ...vSpan(a, b), thickness: tExt, rooms: [lob.id, 'outside'] });
          const da = Du - farL; // door between lobby and store on the cross wall
          openings.push({ id: nid('o'), kind: 'door', axis: 'h', at: fr.vLine(da), ...uSpan(S - 300 - 900, S - 300), thickness: tInt, rooms: [lob.id, store.id], swingInto: store.id, hinge: 'from' });
          if (endRow) openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: fr.vLine(Du), ...uSpan(W / 2 - 600, W / 2 + 600), thickness: tExt, rooms: [store.id, 'outside'] });
        } else {
          const kind: RoomKind = use === 'shop' ? 'shop' : basementCycle[(unitIndex - 1) % basementCycle.length];
          const r = addRoom({ unitId: sid, kind, label: ROOM_LABELS[kind], rect: unitRect, spaceId: sid, facing: use === 'shop' ? facadeSide : coreSide });
          if (entHall) openings.push({ id: nid('o'), kind: 'door', axis: 'v', at: fr.uLine(0), ...vSpan(entV0, entV1), thickness: tCore, rooms: [entHall.id, r.id], swingInto: r.id, hinge: hingeV(entV0, entV1) });
          if (use === 'shop') {
            // shopfront: entrance door + glazing along the long facade
            const a = 600, b = a + 1200;
            openings.push({ id: nid('o'), kind: 'entrance', axis: 'v', at: fr.uLine(W), ...vSpan(a, b), thickness: tExt, rooms: [r.id, 'outside'], swingInto: r.id, hinge: hingeV(a, b) });
            for (let g = b + 300; g + 900 <= Du - 400; g += 3300) openings.push({ id: nid('o'), kind: 'window', axis: 'v', at: fr.uLine(W), ...vSpan(g, Math.min(g + 3000, Du - 400)), thickness: tExt, rooms: [r.id, 'outside'] });
            if (endRow) openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: fr.vLine(Du), ...uSpan(800, W - 800), thickness: tExt, rooms: [r.id, 'outside'] });
          }
        }
        continue;
      }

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
        serviceRooms.push(addUnitRoom(w.kind, 0, v, S, v + len, { facing: side === 'L' ? 'x0' : 'x1' }));
        v += len;
      });
      if (tailKind) serviceRooms.push(addUnitRoom(tailKind, 0, v, S, Du, { facing: side === 'L' ? 'x0' : 'x1' }));
      // riser shafts: one per wet room / kitchen, in the core-side corner at the room's high-y end
      for (const r of serviceRooms) {
        if (r.kind !== 'bath' && r.kind !== 'wc' && r.kind !== 'kitchen') continue;
        const wx = side === 'L' ? r.rect.x1 - tInt / 2 : r.rect.x0 + tInt / 2;
        const sw = r.kind === 'kitchen' ? 300 : 450, sd = r.kind === 'kitchen' ? 300 : 350;
        const y1s = r.rect.y1 - tInt / 2;
        shafts.push({ id: nid('sh'), kind: r.kind === 'kitchen' ? 'kitchen' : 'wet', rect: rect(wx, y1s - sd, wx + (side === 'L' ? -sw : sw), y1s), roomId: r.id });
      }

      // facade rooms
      const facade: Array<{ kind: RoomKind; w: number }> = [];
      facade.push({ kind: 'living', w: UNIT_RULES.weights.living + (p.kitchen === 'open' ? UNIT_RULES.weights.kitchenOpen : 0) });
      for (let i = 0; i < bedrooms; i++) facade.push({ kind: i === 0 ? 'master' : 'bedroom', w: i === 0 ? UNIT_RULES.weights.masterBedroom : UNIT_RULES.weights.bedroom });
      const wSum = facade.reduce((s, f) => s + f.w, 0);
      let fv = 0;
      const facadeRooms: PlanRoom[] = [];
      facade.forEach((f, i) => {
        const len = i === facade.length - 1 ? Du - fv : R10((Du * f.w) / wSum);
        const r = addUnitRoom(f.kind, S + C, fv, W, fv + len, {
          facing: coreSide,
          ...(f.kind === 'living' && p.kitchen === 'open' ? { label: { tr: 'SALON + AÇIK MUTFAK', en: 'LIVING + KITCHEN' } } : {}),
        });
        facadeRooms.push(r);
        fv += len;
      });

      // openings ------------------------------------------------------------
      if (entHall) {
        openings.push({ id: nid('o'), kind: 'entrance', axis: 'v', at: fr.uLine(0), ...vSpan(entV0, entV1), thickness: tCore, rooms: [entHall.id, entry.id], swingInto: entry.id, hinge: hingeV(entV0, entV1) });
      } else {
        warnings.push({ tr: `D${unitIndex}: giriş kapısı kat holüne açılamıyor.`, en: `D${unitIndex}: the entrance cannot open onto the core hall.` });
      }
      for (const r of serviceRooms) {
        const local = localSpanV(r, vSign, yNear);
        const dw = (r.kind === 'wc' ? WIDTHS.wcDoorM : r.kind === 'kitchen' ? WIDTHS.roomDoorM : WIDTHS.wetDoorM) * 1000;
        const a = local.v0 + 200, b = a + dw;
        openings.push({ id: nid('o'), kind: 'door', axis: 'v', at: fr.uLine(S), ...vSpan(a, b), thickness: tInt, rooms: [corridor.id, r.id], swingInto: r.id, hinge: hingeV(a, b) });
      }
      for (const r of facadeRooms) {
        const local = localSpanV(r, vSign, yNear);
        const dw = WIDTHS.roomDoorM * 1000;
        const a = local.v0 + 300;
        const b = Math.min(a + dw, local.v1 - 150);
        openings.push({ id: nid('o'), kind: 'door', axis: 'v', at: fr.uLine(S + C), ...vSpan(a, b), thickness: tInt, rooms: [corridor.id, r.id], swingInto: r.id, hinge: hingeV(a, b) });
      }
      const nBal = level === 'ground' ? 0 : Math.min(p.balconies, facadeRooms.length);
      const balconyRooms = new Set<string>();
      for (let i = 0; i < nBal; i++) {
        const r = facadeRooms[i];
        balconyRooms.add(r.id);
        const local = localSpanV(r, vSign, yNear);
        const bd = UNIT_RULES.balconyDepthM * 1000;
        const bRect = fr.toGlobal(W + tExt / 2, local.v0 + 150, W + tExt / 2 + bd, local.v1 - 150);
        balconies.push({ id: nid('b'), unitId, roomId: r.id, rect: bRect, areaM2: m2(area(bRect)), side: facadeSide });
        const a = local.v0 + 300, b = a + WIDTHS.balconyDoorM * 1000;
        openings.push({ id: nid('o'), kind: 'balconyDoor', axis: 'v', at: fr.uLine(W), ...vSpan(a, b), thickness: tExt, rooms: [r.id, 'outside'], swingInto: r.id, hinge: hingeV(a, b) });
        if (local.v1 - local.v0 > 2600) {
          const wa = b + 300, wb = Math.min(local.v1 - 300, wa + 1500);
          if (wb - wa >= 600) openings.push({ id: nid('o'), kind: 'window', axis: 'v', at: fr.uLine(W), ...vSpan(wa, wb), thickness: tExt, rooms: [r.id, 'outside'] });
        }
      }
      for (const r of facadeRooms) {
        if (balconyRooms.has(r.id)) continue;
        const local = localSpanV(r, vSign, yNear);
        const len = local.v1 - local.v0;
        const ww = Math.min(1800, Math.max(800, len * 0.5));
        const mid = (local.v0 + local.v1) / 2;
        openings.push({ id: nid('o'), kind: 'window', axis: 'v', at: fr.uLine(W), ...vSpan(mid - ww / 2, mid + ww / 2), thickness: tExt, rooms: [r.id, 'outside'] });
      }
      if (endRow) {
        const last = serviceRooms[serviceRooms.length - 1];
        if (last && (last.kind === 'kitchen' || last.kind === 'storage' || last.kind === 'bath')) {
          openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: fr.vLine(Du), ...uSpan(S / 2 - 500 + 150, S / 2 + 500 + 150), thickness: tExt, rooms: [last.id, 'outside'] });
        }
        const lastFacade = facadeRooms[facadeRooms.length - 1];
        const fw = W - S - C;
        openings.push({ id: nid('o'), kind: 'window', axis: 'h', at: fr.vLine(Du), ...uSpan(S + C + fw / 2 - 700, S + C + fw / 2 + 700), thickness: tExt, rooms: [lastFacade.id, 'outside'] });
      }

      units.push({ id: unitId, index: unitIndex, label: `D${unitIndex}`, rect: unitRect, side, row, grossAreaM2: m2(area(unitRect)), roomIds, endRow });
    }
  }

  // ── walls + net areas ─────────────────────────────────────────────────────
  const walls = buildWalls(rooms);
  computeNetAreas(rooms, walls);

  // ── checks against minima (warnings, never silent) ─────────────────────────
  for (const r of rooms) {
    const key = r.kind === 'master' ? 'bedroom' : r.kind;
    const min = ROOM_MINIMA[key];
    if (!min || r.unitId !== units[0]?.id) continue; // units are identical: report once
    const short = Math.min(r.rect.x1 - r.rect.x0, r.rect.y1 - r.rect.y0) / 1000;
    if (r.netAreaM2 < min.areaM2) warnings.push({ tr: `${r.label.tr}: net ${r.netAreaM2} m² < asgari ${min.areaM2} m² (PAİY md. 29)`, en: `${r.label.en}: net ${r.netAreaM2} m² < minimum ${min.areaM2} m² (PAİY Art. 29)` });
    else if (short < min.shortSideM) warnings.push({ tr: `${r.label.tr}: dar kenar ${short.toFixed(2)} m < ${min.shortSideM} m`, en: `${r.label.en}: short side ${short.toFixed(2)} m < ${min.shortSideM} m` });
  }
  if (sg.riserMm > STAIR.maxRiserMm) warnings.push({ tr: `Rıht ${sg.riserMm.toFixed(0)} mm > ${STAIR.maxRiserMm} mm`, en: `Riser ${sg.riserMm.toFixed(0)} mm > ${STAIR.maxRiserMm} mm` });

  // ── assumptions shown to the user ─────────────────────────────────────────
  if (level === 'typical') {
    assumptions.push(
      { tr: `Daire alanı ${p.unitAreaM2} m² brüt (duvar akslarına göre, balkon hariç); oda alanları net.`, en: `Flat area ${p.unitAreaM2} m² gross (to wall centre lines, balconies excluded); room areas are net.` },
      { tr: `Kat yüksekliği ${p.storeyHeightM.toFixed(2)} m → ${sg.risers} rıht × ${sg.riserMm.toFixed(1)} mm, basamak ${sg.goingMm} mm (2R+G = ${sg.blondelMm.toFixed(0)} mm).`, en: `Storey height ${p.storeyHeightM.toFixed(2)} m → ${sg.risers} risers × ${sg.riserMm.toFixed(1)} mm, going ${sg.goingMm} mm (2R+G = ${sg.blondelMm.toFixed(0)} mm).` },
      { tr: `Dış duvar ${tExt / 10} cm, daire ayırım duvarı ${WALL_T.tParty / 10} cm, bölme duvar ${tInt / 10} cm, betonarme çekirdek perdesi ${tCore / 10} cm.`, en: `Exterior wall ${tExt / 10} cm, party walls ${WALL_T.tParty / 10} cm, partitions ${tInt / 10} cm, RC core walls ${tCore / 10} cm.` },
    );
    if (nFire > 0) assumptions.push({ tr: `Her yangın merdiveninin önünde ${FIRE_LOBBY.widthM}×${FIRE_LOBBY.depthM} m yangın güvenlik holü ve basınçlandırma şaftı çizildi (BYKHY Md. 34; konutta 30.50 m üstü zorunlu).`, en: `Each fire stair has a ${FIRE_LOBBY.widthM}×${FIRE_LOBBY.depthM} m fire lobby with a pressurisation shaft (BYKHY Art. 34; mandatory for flats above 30.50 m).` });
    if (p.lifts > 0) assumptions.push({ tr: `Asansör kuyusu ${LIFT.shaftWidthM}×${LIFT.shaftDepthM} m (630 kg, 8 kişi).`, en: `Lift shaft ${LIFT.shaftWidthM}×${LIFT.shaftDepthM} m (630 kg, 8 persons).` });
  }
  if (level === 'typical' && p.lifts > 2) warnings.push({ tr: 'En fazla 2 asansör çizildi.', en: 'At most 2 lifts are drawn.' });
  if (level === 'typical' && p.fireStairs > 2) warnings.push({ tr: 'En fazla 2 yangın merdiveni çizildi.', en: 'At most 2 fire stairs are drawn.' });

  const building = bbox([core, ...units.map((u) => u.rect), ...rooms.map((r) => r.rect)]);
  const standards = [ARCH_SOURCES.iso128, ARCH_SOURCES.paiy, ARCH_SOURCES.bykhy, ARCH_SOURCES.ts9111, ARCH_SOURCES.neufert, ARCH_SOURCES_EXT.bykhy34, ...(p.lifts > 0 ? [ARCH_SOURCES.iso8100] : [])];
  const model: PlanModel = {
    program: p, typology: p.typology ?? 'residential', level, building, core, units, rooms, openings, stairs, lifts, balconies, walls, shafts,
    escalators: [], voids: [], grid: { x: [], y: [] }, columns: [], assumptions, warnings, standards,
    metadata: {
      moduleName: 'AluCAD archPlan generator',
      engineVersion: '2.0.0',
      methodologyType: 'heuristic',
      standardReference: standards.join('; '),
      methodologyCitation: `${UNIT_RULES.ref.source}; ${STAIR.ref.source}; ${WIDTHS.ref.source}; ${FIRE_LOBBY.ref.source}`,
      calculationHash: '',
    },
  };
  applyStructure(model, opts.structure ?? structuralGrid(model));
  return sealModel(model);
}

/** Local v-span of a room in its unit frame. */
function localSpanV(r: PlanRoom, vSign: 1 | -1, yNear: number): { v0: number; v1: number } {
  const a = (r.rect.y0 - yNear) * vSign;
  const b = (r.rect.y1 - yNear) * vSign;
  return { v0: Math.min(a, b), v1: Math.max(a, b) };
}
