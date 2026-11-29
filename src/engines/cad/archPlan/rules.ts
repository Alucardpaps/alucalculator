/**
 * AluCAD — architectural floor-plan rule set (pure data, no React).
 *
 * Every value carries its methodology tier and source. The layout generator reads these
 * constants only; nothing in the generator hard-codes a regulation value.
 *
 * Tier legend (AGENTS.md §6):
 *  - Normative  — recognised standard / regulation.
 *  - Scientific — handbook (Neufert) or manufacturer data.
 *  - Heuristic  — documented layout rule of this generator, checked by src/tests/archPlan*.test.ts.
 *
 * NOTE: regulation values are reference values for concept / sketch-design plans. The
 * edition in force (and local zoning plan notes) must be checked before a permit drawing.
 */

export type RuleTier = 'normative' | 'scientific' | 'heuristic';

export interface RuleRef {
  tier: RuleTier;
  source: string;
}

/** Sources cited by the plan generator (shown in the drawing's standards list and metadata). */
export const ARCH_SOURCES = {
  paiy: 'Planlı Alanlar İmar Yönetmeliği (TR, RG 30113, 2017) — Art. 29 room minima, Art. 31 stairs',
  bykhy: 'Binaların Yangından Korunması Hakkında Yönetmelik (TR, 2007, rev. 2015) — escape stairs',
  ts9111: 'TS 9111 — accessibility of residential buildings (Ø1.50 m turning circle, door clear widths)',
  neufert: 'Neufert, Architects’ Data, 4th ed. (2012) — Blondel stair rule 2R + G ≈ 630 mm, room depths',
  iso8100: 'ISO 8100-30 (ex ISO 4190-1) — 630 kg / 8-person passenger lift, shaft 1600 × 2100 mm',
  iso128: 'ISO 128 / ISO 7519 — architectural drawing conventions (walls, openings, grid axes)',
} as const;

/** Minimum net room sizes (m², short side m) — Normative (PAİY Art. 29, reference values). */
export const ROOM_MINIMA: Record<string, { areaM2: number; shortSideM: number; ref: RuleRef }> = {
  living: { areaM2: 12, shortSideM: 3.0, ref: { tier: 'normative', source: ARCH_SOURCES.paiy } },
  bedroom: { areaM2: 9, shortSideM: 2.5, ref: { tier: 'normative', source: ARCH_SOURCES.paiy } },
  kitchen: { areaM2: 5, shortSideM: 1.5, ref: { tier: 'normative', source: ARCH_SOURCES.paiy } },
  bath: { areaM2: 3, shortSideM: 1.5, ref: { tier: 'normative', source: ARCH_SOURCES.paiy } },
  wc: { areaM2: 1.2, shortSideM: 1.0, ref: { tier: 'normative', source: ARCH_SOURCES.paiy } },
};

/** Wall thicknesses (m). Heuristic tier: typical Turkish RC frame + infill, TS 825 envelope. */
export const WALLS = {
  exteriorM: 0.25,
  interiorM: 0.12,
  coreM: 0.25,
  ref: { tier: 'heuristic', source: 'Typical RC frame with 25 cm insulated infill / 12 cm partitions (heuristic)' } as RuleRef,
};

/** Clear widths (m). */
export const WIDTHS = {
  /** Core hall / corridor — TS 9111 turning circle. */
  coreCorridorM: 1.5,
  /** In-flat corridor — PAİY reference ≥ 1.10 m, rounded up (Heuristic). */
  flatCorridorM: 1.2,
  /** Stair flight clear width — PAİY Art. 31 common stair ≥ 1.20 m; BYKHY escape stair reference. */
  stairFlightM: 1.2,
  stairWellM: 0.1,
  entranceDoorM: 1.0,
  roomDoorM: 0.9,
  wetDoorM: 0.8,
  wcDoorM: 0.7,
  fireDoorM: 1.0,
  balconyDoorM: 0.9,
  ref: { tier: 'normative', source: `${ARCH_SOURCES.ts9111}; ${ARCH_SOURCES.paiy}` } as RuleRef,
};

/** Stair rules — Neufert Blondel rule; PAİY Art. 31 limits (riser ≤ 180 mm, going ≥ 270 mm). */
export const STAIR = {
  blondelMm: 630,
  maxRiserMm: 180,
  targetRiserMm: 175,
  minGoingMm: 270,
  maxGoingMm: 320,
  ref: { tier: 'scientific', source: `${ARCH_SOURCES.neufert}; ${ARCH_SOURCES.paiy}` } as RuleRef,
};

/** Lift shaft (inner, m) — ISO 8100-30, 630 kg class. */
export const LIFT = {
  shaftWidthM: 1.6,
  shaftDepthM: 2.1,
  carWidthM: 1.1,
  carDepthM: 1.4,
  ref: { tier: 'normative', source: ARCH_SOURCES.iso8100 } as RuleRef,
};

/** Unit room-programme heuristics (Heuristic tier, Neufert room-depth guidance). */
export const UNIT_RULES = {
  /** Service strip (entry, wet rooms, kitchen) width along the core side. */
  serviceStripM: 2.4,
  entryLengthM: 2.0,
  bathLengthM: 2.1,
  wcLengthM: 1.3,
  minKitchenLengthM: 2.6,
  /** Preferred depth of the facade rooms (living, bedrooms). */
  facadeRoomDepthM: 4.5,
  minFacadeRoomDepthM: 3.6,
  balconyDepthM: 1.4,
  /** Relative area weights of the facade rooms. */
  weights: { living: 2.0, kitchenOpen: 0.7, masterBedroom: 1.15, bedroom: 1.0 },
  /** Default bedroom count from the unit's gross area (m²). */
  bedroomsForArea(areaM2: number): number {
    if (areaM2 < 65) return 1;
    if (areaM2 < 100) return 2;
    if (areaM2 < 150) return 3;
    return 4;
  },
  /** Gross unit area tolerance accepted by the generator (fraction). */
  areaTolerance: 0.02,
  ref: { tier: 'heuristic', source: `AluCAD spine-corridor unit template (heuristic), ${ARCH_SOURCES.neufert}` } as RuleRef,
};

/** Riser / going for a storey height (Blondel 2R + G = 630 mm, PAİY limits). */
export function stairGeometry(storeyHeightM: number): { risers: number; riserMm: number; goingMm: number; blondelMm: number } {
  const h = Math.max(2400, Math.round(storeyHeightM * 1000));
  const risers = Math.max(2, Math.ceil(h / STAIR.targetRiserMm));
  const riserMm = h / risers;
  const goingMm = Math.min(STAIR.maxGoingMm, Math.max(STAIR.minGoingMm, Math.round(STAIR.blondelMm - 2 * riserMm)));
  return { risers, riserMm, goingMm, blondelMm: 2 * riserMm + goingMm };
}
