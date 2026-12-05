/**
 * ISO 965-1 / ISO 965-2 general-purpose metric threads, tolerance classes 6g (external)
 * and 6H (internal). All values in millimetres.
 *
 * Methodology tier: Normative (ISO 965-1 fundamental deviations and grade-6 tolerances).
 *
 * The previous version used one band per pitch with values shifted by one row
 * (e.g. Td for P = 1.5 was 0.190 instead of 0.236) and a pitch-only Td2, while ISO 965-1
 * makes Td2/TD2 depend on the diameter range as well. M10 6g came out as Ø9.778…9.968
 * instead of Ø9.732…9.968.
 *
 * Every tabulated value below was cross-checked against published limits of size:
 *  - 6g major/pitch limits, M1.6…M39 coarse: ISO 965 limits table reproduced on
 *    https://en.wikipedia.org/wiki/ISO_965 (fetched 2026-12-05).
 *  - 6H minor/pitch limits, M3…M36 coarse: ASME B1.13M (identical M-profile 6H values)
 *    on https://amesweb.info/Screws/metric-internal-thread-dimensions-chart.aspx (2026-12-05).
 * Entries marked "unverified" come from the ISO 965-1 tables as recalled but were not found
 * in a fetched source; pitch/diameter combinations not in the tables fall back to the
 * ISO 965-1 grade formulas and are flagged `verified: false` (Heuristic tier).
 */

/** Fundamental deviation es of position g (µm, applied as negative), by pitch. */
const ES_G_UM: Record<string, number> = {
  '0.35': 19, '0.4': 19, '0.5': 20, '0.6': 21, '0.7': 22, '0.8': 24, '1': 26, '1.25': 28,
  '1.5': 32, '1.75': 34, '2': 38, '2.5': 42, '3': 48, '3.5': 53, '4': 60,
  // unverified (not in the fetched tables):
  '0.45': 20, '0.75': 22, '4.5': 63, '5': 71, '5.5': 75, '6': 80,
};

/** Major-diameter tolerance Td, grade 6 (µm), by pitch. */
const TD_6_UM: Record<string, number> = {
  '0.35': 85, '0.4': 95, '0.5': 106, '0.6': 125, '0.7': 140, '0.8': 150, '1': 180, '1.25': 212,
  '1.5': 236, '1.75': 265, '2': 280, '2.5': 335, '3': 375, '3.5': 425, '4': 475,
  // unverified:
  '0.45': 100, '0.75': 140, '4.5': 500, '5': 530, '5.5': 560, '6': 600,
};

/** Minor-diameter tolerance TD1, grade 6 (µm), by pitch. */
const TD1_6_UM: Record<string, number> = {
  '0.5': 140, '0.7': 180, '0.8': 200, '1': 236, '1.25': 265, '1.5': 300, '1.75': 335,
  '2': 375, '2.5': 450, '3': 500, '3.5': 560, '4': 600,
  // unverified:
  '0.6': 160, '0.75': 190, '4.5': 670, '5': 710, '5.5': 750, '6': 800,
};

/** ISO 965-1 nominal diameter ranges for pitch-diameter tolerances. */
const D_RANGES: [number, number][] = [
  [0.99, 1.4], [1.4, 2.8], [2.8, 5.6], [5.6, 11.2], [11.2, 22.4], [22.4, 45], [45, 90],
  [90, 180], [180, 355], [355, 600],
];

/** Verified Td2 (6g) and TD2 (6H) in µm, keyed `${rangeIndex}|${P}`. */
const TD2_6_UM: Record<string, { ext: number; int?: number }> = {
  '1|0.35': { ext: 63 },
  '1|0.4': { ext: 67 },
  '2|0.5': { ext: 75, int: 100 },
  '2|0.6': { ext: 85 },
  '2|0.7': { ext: 90, int: 118 },
  '2|0.8': { ext: 95, int: 125 },
  '3|1': { ext: 112, int: 150 },
  '3|1.25': { ext: 118, int: 160 },
  '3|1.5': { ext: 132, int: 180 },
  '4|1.75': { ext: 150, int: 200 },
  '4|2': { ext: 160, int: 212 },
  '4|2.5': { ext: 170, int: 224 },
  '5|3': { ext: 200, int: 265 },
  '5|3.5': { ext: 212, int: 280 },
  '5|4': { ext: 224, int: 300 },
};

/** ISO 3 R40 preferred numbers (µm) used by ISO 965-1 for rounding. */
const R40 = [
  50, 53, 56, 60, 63, 67, 71, 75, 80, 85, 90, 95, 100, 106, 112, 118, 125, 132, 140, 150, 160,
  170, 180, 190, 200, 212, 224, 236, 250, 265, 280, 300, 315, 335, 355, 375, 400, 425, 450,
  475, 500, 530, 560, 600, 630, 670, 710, 750, 800, 850, 900, 950, 1000,
];

function roundR40(um: number): number {
  return R40.reduce((best, v) => (Math.abs(v - um) < Math.abs(best - um) ? v : best), R40[0]);
}

function key(p: number): string {
  return String(Math.round(p * 1000) / 1000);
}

function rangeIndex(d: number): number {
  const i = D_RANGES.findIndex(([lo, hi]) => d > lo && d <= hi);
  return i < 0 ? (d <= D_RANGES[0][0] ? 0 : D_RANGES.length - 1) : i;
}

export type ThreadLimits = {
  es: number;
  dMax: number;
  dMin: number;
  d2Max: number;
  d2Min: number;
  d3Max: number;
  D1Min: number;
  D1Max: number;
  D2Min: number;
  D2Max: number;
  /** Tolerances used (mm). */
  Td: number;
  Td2: number;
  TD1: number;
  TD2: number;
  /** true when every value came from the cross-checked tables above. */
  verified: boolean;
};

/** ISO 965-1 grade-6 tolerances and g deviation (mm) for nominal d and pitch p. */
export function iso965Grade6(d: number, p: number) {
  const k = key(p);
  const ri = rangeIndex(d);
  const [lo, hi] = D_RANGES[ri];
  const dMean = Math.sqrt(lo * hi);
  let verified = true;

  // Fallbacks: ISO 965-1 formulas (µm), rounded to R40 — Heuristic tier.
  let es = ES_G_UM[k];
  if (es == null) { verified = false; es = Math.round(15 + 11 * p); }
  let Td = TD_6_UM[k];
  if (Td == null) { verified = false; Td = roundR40(180 * Math.pow(p, 2 / 3) - 3.15 / Math.sqrt(p)); }
  let TD1 = TD1_6_UM[k];
  if (TD1 == null) {
    verified = false;
    TD1 = roundR40(p >= 1 ? 230 * Math.pow(p, 0.7) : 433 * p - 190 * Math.pow(p, 1.22));
  }
  const row = TD2_6_UM[`${ri}|${k}`];
  let Td2 = row?.ext;
  if (Td2 == null) { verified = false; Td2 = roundR40(90 * Math.pow(p, 0.4) * Math.pow(dMean, 0.1)); }
  let TD2 = row?.int;
  if (TD2 == null) { verified = false; TD2 = roundR40(1.32 * Td2); }

  return { es: es / 1000, Td: Td / 1000, Td2: Td2 / 1000, TD1: TD1 / 1000, TD2: TD2 / 1000, verified };
}

export function iso965Limits(d: number, d2: number, d3: number, d1: number, p: number): ThreadLimits {
  const g = iso965Grade6(d, p);
  const r = (x: number) => Math.round(x * 1000) / 1000;
  const dMax = d - g.es;
  const d2Max = d2 - g.es;
  return {
    es: g.es,
    dMax: r(dMax),
    dMin: r(dMax - g.Td),
    d2Max: r(d2Max),
    d2Min: r(d2Max - g.Td2),
    d3Max: r(d3 - g.es),
    D1Min: r(d1),
    D1Max: r(d1 + g.TD1),
    D2Min: r(d2),
    D2Max: r(d2 + g.TD2),
    Td: g.Td,
    Td2: g.Td2,
    TD1: g.TD1,
    TD2: g.TD2,
    verified: g.verified,
  };
}
