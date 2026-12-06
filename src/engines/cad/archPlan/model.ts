/**
 * AluCAD — architectural plan model types (pure data, no React).
 *
 * One `PlanModel` is one floor plan (a level); `BuildingModel` (building.ts) stacks the
 * levels of a building, shares one structural grid / column set between them and carries
 * the pre-drawing checks. All coordinates are integer millimetres; room rectangles are
 * measured to wall centre lines.
 */

import type { BuildingProgram, Typology } from './brief';
import type { Rect } from './geometry';

export type RoomKind =
  // residential
  | 'living' | 'kitchen' | 'master' | 'bedroom' | 'bath' | 'wc' | 'entry' | 'corridor' | 'storage'
  // core / circulation
  | 'hall' | 'stair' | 'fireStair' | 'lift' | 'fireLobby' | 'lobby' | 'shaft'
  // school
  | 'classroom' | 'lab' | 'office' | 'staff' | 'wcBlock'
  // hospital
  | 'clinic' | 'waiting' | 'ot' | 'scrub' | 'recovery' | 'ward' | 'nurse'
  // retail / mall
  | 'shop' | 'atrium'
  // basement
  | 'plant' | 'shelter';

export type Side = 'x0' | 'x1' | 'y0' | 'y1';

export interface PlanRoom {
  id: string;
  /** suite / flat id: walls between different suites are party walls (200 mm) */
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
  /** side of the room that faces its corridor / door (furniture is placed away from it) */
  facing?: Side;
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
  /** room the leaf swings into ('outside' = swings out of the building) */
  swingInto?: string;
  /** hinge end of the opening span */
  hinge?: 'from' | 'to';
  /** type code (K1, YK1, P2 …), assigned by building.ts */
  code?: string;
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
  /** shaft wall with the landing door */
  doorSide: Side;
  /** bed / stretcher lift (ISO 8100-30, 1600 kg) */
  bed?: boolean;
}

export interface PlanBalcony {
  id: string;
  unitId: string;
  roomId: string;
  rect: Rect;
  areaM2: number;
  /** facade side the balcony hangs off */
  side: Side;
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

export type WallClass = 'ext' | 'int' | 'rc';

export interface PlanWall {
  rect: Rect;
  thickness: number;
  exterior: boolean;
  /** ext = envelope (A-WALL-EXT), int = partition / party wall (A-WALL-INT), rc = shear-wall core (S-WALL) */
  cls: WallClass;
}

export interface PlanGridAxis {
  label: string;
  value: number;
}

export type ShaftKind = 'wet' | 'kitchen' | 'press' | 'service';

export interface PlanShaft {
  id: string;
  kind: ShaftKind;
  rect: Rect;
  /** room the shaft sits in */
  roomId?: string;
}

export interface PlanEscalator {
  id: string;
  /** footprint (plan) incl. balustrades */
  rect: Rect;
  /** direction of travel up: +x or −x */
  up: 'x+' | 'x-';
}

export type LevelKind = 'basement' | 'ground' | 'typical' | 'commercial' | 'surgery' | 'ward';

export interface PlanCheck {
  id: string;
  status: 'pass' | 'fail' | 'info';
  title: { tr: string; en: string };
  detail: { tr: string; en: string };
  tier: 'normative' | 'scientific' | 'heuristic';
  source: string;
  /** where the problem is (for the plan marker), mm */
  at?: { x: number; y: number };
  level?: string;
}

export interface Structure {
  grid: { x: PlanGridAxis[]; y: PlanGridAxis[] };
  columns: Rect[];
}

export interface PlanModel {
  program: BuildingProgram;
  typology: Typology;
  level: LevelKind;
  building: Rect;
  core: Rect;
  units: PlanUnit[];
  rooms: PlanRoom[];
  openings: PlanOpening[];
  stairs: PlanStair[];
  lifts: PlanLift[];
  balconies: PlanBalcony[];
  walls: PlanWall[];
  shafts: PlanShaft[];
  escalators: PlanEscalator[];
  /** slab openings (atrium voids above the ground floor) */
  voids: Rect[];
  grid: { x: PlanGridAxis[]; y: PlanGridAxis[] };
  columns: Rect[];
  /** human-readable assumptions (TR / EN) */
  assumptions: { tr: string; en: string }[];
  warnings: { tr: string; en: string }[];
  standards: string[];
  /** multi-wing layouts: courtyard, extra halls and the wing outline (mm) */
  site?: { courtyard?: Rect; annexes: Array<{ kind: string; rect: Rect; hall: Rect }>; footprint: Rect[] };
  metadata: {
    moduleName: string;
    engineVersion: string;
    methodologyType: 'heuristic';
    standardReference: string;
    methodologyCitation: string;
    calculationHash: string;
  };
}

export const ROOM_LABELS: Record<RoomKind, { tr: string; en: string }> = {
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
  fireLobby: { tr: 'YANGIN GÜV. HOLÜ', en: 'FIRE LOBBY' },
  lobby: { tr: 'GİRİŞ HOLÜ', en: 'ENTRANCE HALL' },
  shaft: { tr: 'TESİSAT ŞAFTI', en: 'SERVICE SHAFT' },
  classroom: { tr: 'DERSLİK', en: 'CLASSROOM' },
  lab: { tr: 'LABORATUVAR', en: 'LABORATORY' },
  office: { tr: 'İDARE', en: 'OFFICE' },
  staff: { tr: 'ÖĞRETMENLER', en: 'STAFF ROOM' },
  wcBlock: { tr: 'WC', en: 'WC' },
  clinic: { tr: 'POLİKLİNİK', en: 'CLINIC' },
  waiting: { tr: 'BEKLEME', en: 'WAITING' },
  ot: { tr: 'AMELİYATHANE', en: 'OPERATING THEATRE' },
  scrub: { tr: 'HAZIRLIK / YIKANMA', en: 'SCRUB / PREP' },
  recovery: { tr: 'UYANDIRMA', en: 'RECOVERY' },
  ward: { tr: 'HASTA ODASI', en: 'PATIENT ROOM' },
  nurse: { tr: 'HEMŞİRE', en: 'NURSE STATION' },
  shop: { tr: 'MAĞAZA', en: 'SHOP' },
  atrium: { tr: 'ATRİUM', en: 'ATRIUM' },
  plant: { tr: 'TEKNİK HACİM', en: 'PLANT ROOM' },
  shelter: { tr: 'SIĞINAK', en: 'SHELTER' },
};

/** Room kinds enclosed by reinforced-concrete core (shear) walls. */
export const RC_KINDS = new Set<RoomKind>(['stair', 'fireStair', 'lift', 'fireLobby']);
/** Room kinds that are core / circulation (not counted as usable area in the schedule). */
export const CORE_KINDS = new Set<RoomKind>(['stair', 'fireStair', 'lift', 'fireLobby', 'hall', 'shaft']);

export const LEVEL_NAMES: Record<LevelKind, { tr: string; en: string }> = {
  basement: { tr: 'BODRUM KAT', en: 'BASEMENT' },
  ground: { tr: 'ZEMİN KAT', en: 'GROUND FLOOR' },
  typical: { tr: 'NORMAL KAT', en: 'TYPICAL FLOOR' },
  commercial: { tr: 'TİCARİ KAT', en: 'RETAIL FLOOR' },
  surgery: { tr: 'AMELİYATHANE KATI', en: 'SURGERY FLOOR' },
  ward: { tr: 'YATAKLI SERVİS KATI', en: 'WARD FLOOR' },
};
