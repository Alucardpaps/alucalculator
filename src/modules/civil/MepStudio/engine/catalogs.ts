/**
 * MEP Studio — catalogue and standard data tables.
 * Every table names its source. Values are tabulated data, not tuning constants.
 */
import type { BuildingUse, HazardClass } from './types';

/** Round sheet-metal ducts, nominal diameters in mm — EN 1506:2007 Table 1 (R10 preferred series). */
export const ROUND_DUCT_MM = [80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250] as const;

/** Rectangular duct side modules, mm — EN 1505:1998 Table 1 (preferred sides). */
export const RECT_SIDE_MM = [100, 150, 200, 250, 300, 400, 500, 600, 800, 1000, 1200, 1400, 1600, 1800, 2000] as const;

export interface PipeSize {
  dn: string;
  od_mm: number;
  id_mm: number;
}

/**
 * Medium-series steel tube for heating / chilled water and sprinkler mains —
 * EN 10255:2004 (M series) up to DN150, EN 10220 for DN200/DN250 (wall 6.3 mm).
 */
export const STEEL_PIPE: PipeSize[] = [
  { dn: 'DN15', od_mm: 21.3, id_mm: 16.1 },
  { dn: 'DN20', od_mm: 26.9, id_mm: 21.7 },
  { dn: 'DN25', od_mm: 33.7, id_mm: 27.3 },
  { dn: 'DN32', od_mm: 42.4, id_mm: 36.0 },
  { dn: 'DN40', od_mm: 48.3, id_mm: 41.9 },
  { dn: 'DN50', od_mm: 60.3, id_mm: 53.1 },
  { dn: 'DN65', od_mm: 76.1, id_mm: 68.9 },
  { dn: 'DN80', od_mm: 88.9, id_mm: 80.9 },
  { dn: 'DN100', od_mm: 114.3, id_mm: 105.3 },
  { dn: 'DN125', od_mm: 139.7, id_mm: 129.7 },
  { dn: 'DN150', od_mm: 165.1, id_mm: 155.1 },
  { dn: 'DN200', od_mm: 219.1, id_mm: 206.5 },
  { dn: 'DN250', od_mm: 273.0, id_mm: 260.4 },
];

/** Copper tube for drinking water — EN 1057:2006+A1 (R250 half-hard), OD × wall. */
export const COPPER_PIPE: PipeSize[] = [
  { dn: 'Cu15×1', od_mm: 15, id_mm: 13 },
  { dn: 'Cu18×1', od_mm: 18, id_mm: 16 },
  { dn: 'Cu22×1', od_mm: 22, id_mm: 20 },
  { dn: 'Cu28×1.5', od_mm: 28, id_mm: 25 },
  { dn: 'Cu35×1.5', od_mm: 35, id_mm: 32 },
  { dn: 'Cu42×1.5', od_mm: 42, id_mm: 39 },
  { dn: 'Cu54×2', od_mm: 54, id_mm: 50 },
  { dn: 'Cu76.1×2', od_mm: 76.1, id_mm: 72.1 },
  { dn: 'Cu88.9×2', od_mm: 88.9, id_mm: 84.9 },
  { dn: 'Cu108×2.5', od_mm: 108, id_mm: 103 },
];

/** Absolute roughness, mm — ASHRAE Fundamentals 2021 ch.21/22 (galv. steel duct 0.09, steel pipe 0.045, drawn copper 0.0015). */
export const ROUGHNESS_MM = { galvDuct: 0.09, steelPipe: 0.045, copper: 0.0015 } as const;

/**
 * Copper conductors, XLPE, three loaded conductors, installation method E (multicore
 * cable on perforated tray, 30 °C ambient) — IEC 60364-5-52:2009 Table B.52.12, A.
 */
export const CABLE_IZ: { s_mm2: number; iz_a: number }[] = [
  { s_mm2: 1.5, iz_a: 23 },
  { s_mm2: 2.5, iz_a: 32 },
  { s_mm2: 4, iz_a: 42 },
  { s_mm2: 6, iz_a: 54 },
  { s_mm2: 10, iz_a: 75 },
  { s_mm2: 16, iz_a: 100 },
  { s_mm2: 25, iz_a: 127 },
  { s_mm2: 35, iz_a: 158 },
  { s_mm2: 50, iz_a: 192 },
  { s_mm2: 70, iz_a: 246 },
  { s_mm2: 95, iz_a: 298 },
  { s_mm2: 120, iz_a: 346 },
  { s_mm2: 150, iz_a: 399 },
  { s_mm2: 185, iz_a: 456 },
  { s_mm2: 240, iz_a: 538 },
  { s_mm2: 300, iz_a: 621 },
];

/** Approximate overall diameter of a 4-core + PE Cu/XLPE cable, mm (manufacturer data, e.g. N2XY 0.6/1 kV) — for tray sizing only. */
export const CABLE_OD_MM: Record<number, number> = {
  1.5: 13, 2.5: 15, 4: 17, 6: 18, 10: 21, 16: 24, 25: 29, 35: 31, 50: 36, 70: 41, 95: 47, 120: 51, 150: 57, 185: 63, 240: 71, 300: 79,
};

/** Standard protective-device ratings, A — IEC 60898-1 / IEC 60947-2 preferred values. */
export const BREAKER_A = [16, 20, 25, 32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 315, 400, 500, 630, 800, 1000, 1250, 1600] as const;

/** Distribution transformer ratings, kVA — IEC 60076 / EN 50588-1 preferred values. */
export const TRANSFORMER_KVA = [250, 400, 630, 800, 1000, 1250, 1600, 2000, 2500, 3150] as const;

/**
 * Vertical soil stack capacity, System I, primary ventilation, square entries, l/s —
 * EN 12056-2:2000 Table 11.
 */
export const STACK_CAPACITY: { dn: number; q_ls: number }[] = [
  { dn: 70, q_ls: 1.5 },
  { dn: 80, q_ls: 2.0 },
  { dn: 90, q_ls: 2.7 },
  { dn: 100, q_ls: 4.0 },
  { dn: 125, q_ls: 5.8 },
  { dn: 150, q_ls: 9.5 },
  { dn: 200, q_ls: 16.0 },
];

/** Discharge units DU, System I, l/s — EN 12056-2:2000 Table 2. */
export const DISCHARGE_UNIT = { wc: 2.0, basin: 0.5, urinal: 0.5, sink: 0.8, shower: 0.6 } as const;

/** Frequency factor K — EN 12056-2:2000 Table 3. */
export const FREQUENCY_K: Record<BuildingUse, number> = {
  residential: 0.5,
  office: 0.5,
  hotel: 0.7,
  retail: 0.7,
};

/** Design flow rates VR (cold side), l/s — DIN 1988-300:2012 Table 2. */
export const DESIGN_FLOW_COLD = { wc: 0.13, basin: 0.07, urinal: 0.3, sink: 0.07, shower: 0.15 } as const;
/** Design flow rates VR (hot side), l/s — DIN 1988-300:2012 Table 2. */
export const DESIGN_FLOW_HOT = { wc: 0, basin: 0.07, urinal: 0, sink: 0.07, shower: 0.15 } as const;

/**
 * Peak-flow constants VS = a·(ΣVR)^b − c — DIN 1988-300:2012 Table 3
 * (Wohngebäude; Hotel; Verwaltungsgebäude; retail mapped to Verwaltungsgebäude).
 */
export const PEAK_FLOW_CONSTANTS: Record<BuildingUse, { a: number; b: number; c: number }> = {
  residential: { a: 1.48, b: 0.19, c: 0.94 },
  hotel: { a: 0.7, b: 0.48, c: 0.13 },
  office: { a: 0.91, b: 0.31, c: 0.38 },
  retail: { a: 0.91, b: 0.31, c: 0.38 },
};

/** Minimum flow pressure at a mixer tap, bar — DIN 1988-300:2012 Table 2 (1000 hPa). */
export const MIN_FLOW_PRESSURE_BAR = 1.0;

export interface HazardData {
  density_mmMin: number;
  operationArea_m2: number;
  maxAreaPerHead_m2: number;
  maxSpacing_m: number;
  minPressure_bar: number;
  kFactor: number;
  duration_min: number;
}

/**
 * EN 12845:2015+A1:2019 — design density / area of operation (Table 3), area per
 * sprinkler and max spacing for standard layouts (Tables 19 & 20), minimum pressure
 * (§12.4), nominal K-factor and water-supply duration (§9.2).
 */
export const HAZARD: Record<HazardClass, HazardData> = {
  LH: { density_mmMin: 2.25, operationArea_m2: 84, maxAreaPerHead_m2: 21, maxSpacing_m: 4.6, minPressure_bar: 0.7, kFactor: 57, duration_min: 30 },
  OH1: { density_mmMin: 5.0, operationArea_m2: 72, maxAreaPerHead_m2: 12, maxSpacing_m: 4.0, minPressure_bar: 0.35, kFactor: 80, duration_min: 60 },
  OH2: { density_mmMin: 5.0, operationArea_m2: 144, maxAreaPerHead_m2: 12, maxSpacing_m: 4.0, minPressure_bar: 0.35, kFactor: 80, duration_min: 60 },
  OH3: { density_mmMin: 5.0, operationArea_m2: 216, maxAreaPerHead_m2: 12, maxSpacing_m: 4.0, minPressure_bar: 0.35, kFactor: 80, duration_min: 60 },
  OH4: { density_mmMin: 5.0, operationArea_m2: 360, maxAreaPerHead_m2: 12, maxSpacing_m: 4.0, minPressure_bar: 0.35, kFactor: 80, duration_min: 60 },
};

/** Default hazard class per occupancy — EN 12845 Annex A (offices/hotels OH1, department stores OH3). */
export const DEFAULT_HAZARD: Record<BuildingUse, HazardClass> = {
  office: 'OH1',
  hotel: 'OH1',
  retail: 'OH3',
  residential: 'LH',
};

/**
 * Default occupancy density, m²/person — EN 16798-1:2019 Annex B default
 * occupancy (single office 10 m²/p, hotel room ~ 20 m²/p, retail 17 m²/p, dwelling 28 m²/p).
 */
export const DEFAULT_DENSITY: Record<BuildingUse, number> = {
  office: 10,
  hotel: 20,
  retail: 17,
  residential: 28,
};

/** Category II rates — EN 16798-1:2019 Annex B (Tables B.6/B.7): 7 l/s per person + 0.7 l/(s·m²) low-polluting building. */
export const VENT_RATE = { perPerson_ls: 7, perArea_lsm2: 0.7 } as const;

/**
 * Internal gains for cooling — ASHRAE Fundamentals 2021 ch.18 Table 1 (moderately active
 * office work 75 W sensible / 55 W latent per person); lighting and small power are
 * CIBSE Guide F (2012) office benchmarks (good practice).
 */
export const GAINS = { personSensible_w: 75, personLatent_w: 55, lighting_wm2: 8, equipment_wm2: 15 } as const;

/** Heuristic fixture ratios per person (inspired by ASR A4.1 / BS 6465-1; editable defaults). */
export const FIXTURE_RATIO: Record<BuildingUse, { wc: number; urinal: number; basin: number; sink: number; shower: number }> = {
  office: { wc: 1 / 20, urinal: 1 / 60, basin: 1 / 20, sink: 1 / 100, shower: 0 },
  hotel: { wc: 1 / 1.5, urinal: 0, basin: 1 / 1.5, sink: 1 / 200, shower: 1 / 1.5 },
  retail: { wc: 1 / 60, urinal: 1 / 150, basin: 1 / 60, sink: 1 / 200, shower: 0 },
  residential: { wc: 1 / 2.5, urinal: 0, basin: 1 / 2.5, sink: 1 / 2.5, shower: 1 / 2.5 },
};
