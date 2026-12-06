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
  /** party walls between flats / suites and corridor walls (sound + fire separation) */
  partyM: 0.2,
  coreM: 0.25,
  ref: { tier: 'heuristic', source: 'Typical RC frame with 25 cm insulated infill / 20 cm party walls / 12 cm partitions / 25 cm RC core walls (heuristic)' } as RuleRef,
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

// ─── typologies, structure, fire safety (construction-drawing level) ──────────────

/** Extra sources for the non-residential typologies, structure and fire checks. */
export const ARCH_SOURCES_EXT = {
  bykhyEk5b: 'BYKHY Ek-5/B (değ. 10/8/2009) — en uzun kaçış uzaklıkları, çıkmaz koridor',
  bykhy33: 'BYKHY Md. 33 — kaçış yolu genişliği ≥ 80 cm, mekânlara hizmet eden koridor ≥ 110 cm, yüksek binada ≥ 120 cm',
  bykhy34: 'BYKHY Md. 34 — yangın güvenlik holü 3…6 m², kaçış yönünde ≥ 1.80 m; 120 dk duvar, 90 dk duman sızdırmaz kapı',
  bykhy41: 'BYKHY Md. 41(7) — kaçış merdiveni rıht ≤ 175 mm, basamak ≥ 250 mm',
  bykhy46: 'BYKHY Md. 46(2)a — bodrumda 4 kattan fazlasına hizmet eden merdivene güvenlik holünden girilir',
  bykhy47: 'BYKHY Md. 47 — kaçış kapısı temiz genişlik ≥ 80 cm, yükseklik ≥ 200 cm; merdiven/hol kapısı 60/90 dk',
  bykhy48: 'BYKHY Md. 48 — konut: daire içi ≤ 20 m (yağmurlamalı 30 m); 21.50/30.50/51.50 m yapı yüksekliği eşikleri',
  bykhy49: 'BYKHY Md. 49(2) — hastanelerde koridor genişliği ≥ 2.00 m',
  meb: 'MEB Eğitim Yapıları proje hazırlama genel ilkeleri — koridor tek taraflı ≥ 2.50 m, çift taraflı ≥ 3.00 m; öğrenci başına 2…2.5 m²',
  saglik: 'T.C. Sağlık Bakanlığı, Türkiye Sağlık Yapıları Asgari Tasarım Standartları (2010) — orta ameliyathane ≥ 42 m², bir duvar ≥ 6 m; poliklinik odası ≥ 20 m²',
  iso8100bed: 'ISO 8100-30 — sedye/yatak asansörü 1600 kg, kabin 1400 × 2400 mm (kuyu ≈ 2400 × 3000 mm)',
  en115: 'EN 115-1 — yürüyen merdiven eğimi 30°, basamak genişliği 1000 mm',
  ts500: 'TS 500 / TBDY 2018 — betonarme kolon en küçük boyutu 300 mm (kolon ızgarası: AluCAD heuristic)',
} as const;

export type Occupancy = 'residential' | 'school' | 'hospital' | 'mall';

/**
 * Ek-5/B maximum travel distances (m): one-way / two-way, without / with sprinklers, dead-end
 * corridor. Normative tier — BYKHY Ek-5/B (2009 edition). Rows: Apartmanlar, Okul ve Eğitim
 * Yapıları, Hastaneler/Huzurevleri, Mağazalar/Dükkânlar/Marketler.
 */
export const TRAVEL_LIMITS: Record<Occupancy, { oneWay: [number, number]; twoWay: [number, number]; deadEnd: [number, number]; ref: RuleRef }> = {
  residential: { oneWay: [15, 30], twoWay: [30, 75], deadEnd: [15, 20], ref: { tier: 'normative', source: ARCH_SOURCES_EXT.bykhyEk5b } },
  school: { oneWay: [15, 30], twoWay: [45, 75], deadEnd: [15, 20], ref: { tier: 'normative', source: ARCH_SOURCES_EXT.bykhyEk5b } },
  hospital: { oneWay: [15, 25], twoWay: [30, 45], deadEnd: [15, 20], ref: { tier: 'normative', source: ARCH_SOURCES_EXT.bykhyEk5b } },
  mall: { oneWay: [15, 25], twoWay: [45, 60], deadEnd: [15, 20], ref: { tier: 'normative', source: ARCH_SOURCES_EXT.bykhyEk5b } },
};

/** In-flat travel to the flat door (m), without / with sprinklers — BYKHY Md. 48(2). */
export const FLAT_TRAVEL_M: [number, number] = [20, 30];

/** Minimum clear corridor widths (m) per typology. */
export const CORRIDOR_MIN: Record<Occupancy, { m: number; ref: RuleRef }> = {
  residential: { m: 1.1, ref: { tier: 'normative', source: ARCH_SOURCES_EXT.bykhy33 } },
  school: { m: 3.0, ref: { tier: 'normative', source: ARCH_SOURCES_EXT.meb } },
  hospital: { m: 2.0, ref: { tier: 'normative', source: ARCH_SOURCES_EXT.bykhy49 } },
  mall: { m: 3.0, ref: { tier: 'heuristic', source: `Mall street clear walkway beside voids (AluCAD heuristic ≥ 3.0 m); ${ARCH_SOURCES_EXT.bykhy33}` } },
};

/** Fire-safety lobby (m) — BYKHY Md. 34(3). */
export const FIRE_LOBBY = {
  minAreaM2: 3,
  maxAreaM2: 6,
  minDepthM: 1.8,
  depthM: 2.1,
  widthM: 2.7,
  pressShaftM: [0.6, 0.8] as [number, number],
  ref: { tier: 'normative', source: ARCH_SOURCES_EXT.bykhy34 } as RuleRef,
};

/** Building-height thresholds (m) — BYKHY Md. 48(5), Md. 34(7). */
export const HEIGHT_THRESHOLDS = { twoStairsM: 21.5, lobbyOrPressM: 30.5, lobbyAndPressM: 51.5 };

/** Bed lift (inner shaft, m) — ISO 8100-30, 1600 kg healthcare lift. */
export const BED_LIFT = {
  shaftWidthM: 2.4,
  shaftDepthM: 3.0,
  carWidthM: 1.4,
  carDepthM: 2.4,
  ref: { tier: 'normative', source: ARCH_SOURCES_EXT.iso8100bed } as RuleRef,
};

/** Escalator footprint (m) — EN 115-1, 30° incline, 1000 mm step. */
export const ESCALATOR = {
  widthM: 1.6,
  landingM: 2.5,
  angleDeg: 30,
  lengthFor(riseM: number) {
    return riseM / Math.tan((this.angleDeg * Math.PI) / 180) + 2 * this.landingM;
  },
  ref: { tier: 'normative', source: ARCH_SOURCES_EXT.en115 } as RuleRef,
};

/** Non-residential bar layout modules (m). Heuristic tier, MEB / Sağlık / Neufert room sizes. */
export const BAR_RULES = {
  moduleM: 3.6,
  school: { depthM: 7.2, corridorM: 3.0, classroomModules: 2, labModules: 3, storeyM: 3.6,
    ref: { tier: 'heuristic', source: `${ARCH_SOURCES_EXT.meb}; ${ARCH_SOURCES.neufert}` } as RuleRef },
  hospital: { depthM: 7.2, corridorM: 2.4, clinicModules: 1, otModules: 2, storeyM: 4.2,
    ref: { tier: 'heuristic', source: `${ARCH_SOURCES_EXT.saglik}; ${ARCH_SOURCES_EXT.bykhy49}` } as RuleRef },
  mall: { depthM: 14.4, corridorM: 10.8, shopModules: 2, storeyM: 5.0,
    ref: { tier: 'heuristic', source: `${ARCH_SOURCES.neufert} (retail units); ${ARCH_SOURCES_EXT.en115}` } as RuleRef },
};

/** Structural grid / column rules. Heuristic tier (preliminary sizing, not a design). */
export const STRUCT = {
  maxSpanM: 7.5,
  minSpanM: 2.4,
  columnM: [0.3, 0.5] as [number, number],
  freeColumnM: 0.5,
  slabM: 0.2,
  foundationM: 0.8,
  parapetM: 1.0,
  ref: { tier: 'heuristic', source: `${ARCH_SOURCES_EXT.ts500}` } as RuleRef,
};

/** Opening heights (m) for sections / elevations / schedules. Heuristic tier (TR practice, TS 9111 door widths). */
export const OPENING_HEIGHTS = { doorM: 2.1, fireDoorM: 2.1, windowSillM: 0.9, windowHeadM: 2.2, shopfrontHeadM: 3.0 };
