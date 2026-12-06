/**
 * Hydraulic seal and guide housings (groove dimensions). Pure data, no React / DOM.
 *
 * Scientific tier — maker tables that reproduce the ISO housing standards:
 *  - Piston seal, Turcon Glyd Ring (standard series PG44): Trelleborg catalogue "Turcon Glyd Ring",
 *    Table 100, edition March 2020 — grooves to ISO 7425-1. Bore DN H9, groove d1 h9, width L1 +0.2.
 *  - Rod seal, Turcon Stepseal 2K (standard series RSK): Trelleborg catalogue "Turcon Stepseal 2K",
 *    Table XII, edition January 2011 — grooves to ISO 7425-2. Rod dN f8/h9, groove D1 H9, width L1 +0.2.
 *  - Guide rings, Turcite / Zurcon Slydring: Trelleborg catalogue "Slydring wear rings", Tables VIII
 *    and XII (piston / rod), edition January 2011 — grooves to ISO 10766. Piston groove d2 h8, rod
 *    groove D2 H8, width L2 +0.2, groove corner r ≤ 0.2, groove surface Ra < 2.5 µm.
 *  - Compact piston seal set with integrated guide rings, D-A-S type A: Busak+Shamban catalogue
 *    "Piston seals", Table XLIII, edition December 2004 (bores in bold comply with ISO 6547).
 *  - Lead-in chamfers (Table II) and surface roughness (Table V): Busak+Shamban "Piston seals" 2004.
 * Every value below was read from those tables; ranges are the "standard application" columns.
 *
 * NOT available from a readable source (left open, never guessed): chevron / V-packing sets
 * ("takım keçe", e.g. Kastaş K01, B+S Veepac — the Veepac table is two interleaved tables in the PDF
 * text layer), wiper housings to ISO 6195, ISO 5597 housings.
 */

/** Smax radial extrusion gap (mm) at 10 / 20 / 40 MPa. */
export type ExtrusionGap = readonly [number, number, number];

export interface SeriesRow {
    /** Diameter range [from, to] of the standard application, mm. */
    readonly from: number;
    readonly to: number;
    /** Groove diameter offset from the sealed diameter (piston: d1 = DN − offset; rod: D1 = dN + offset). */
    readonly offset: number;
    readonly width: number;
    readonly radius: number;
    readonly gap: ExtrusionGap;
}

/** Turcon Glyd Ring, standard series PG44 (Trelleborg Table 100). */
export const GLYD_RING_PISTON: readonly SeriesRow[] = [
    { from: 8, to: 14.9, offset: 4.9, width: 2.2, radius: 0.4, gap: [0.3, 0.2, 0.15] },
    { from: 15, to: 39.9, offset: 7.5, width: 3.2, radius: 0.6, gap: [0.4, 0.25, 0.15] },
    { from: 40, to: 79.9, offset: 11, width: 4.2, radius: 1.0, gap: [0.4, 0.25, 0.2] },
    { from: 80, to: 132.9, offset: 15.5, width: 6.3, radius: 1.3, gap: [0.5, 0.3, 0.2] },
    { from: 133, to: 329.9, offset: 21, width: 8.1, radius: 1.8, gap: [0.6, 0.35, 0.25] },
    { from: 330, to: 669.9, offset: 24.5, width: 8.1, radius: 1.8, gap: [0.6, 0.35, 0.25] },
    { from: 670, to: 999.9, offset: 28, width: 9.5, radius: 2.5, gap: [0.7, 0.5, 0.3] },
    { from: 1000, to: 2700, offset: 38, width: 13.8, radius: 3.0, gap: [1.0, 0.7, 0.6] },
];

/** Turcon Stepseal 2K, standard series RSK (Trelleborg Table XII). */
export const STEPSEAL_2K_ROD: readonly SeriesRow[] = [
    { from: 3, to: 7.9, offset: 4.9, width: 2.2, radius: 0.4, gap: [0.3, 0.2, 0.15] },
    { from: 8, to: 18.9, offset: 7.3, width: 3.2, radius: 0.6, gap: [0.4, 0.25, 0.15] },
    { from: 19, to: 37.9, offset: 10.7, width: 4.2, radius: 1.0, gap: [0.5, 0.3, 0.2] },
    { from: 38, to: 199.9, offset: 15.1, width: 6.3, radius: 1.3, gap: [0.7, 0.4, 0.25] },
    { from: 200, to: 255.9, offset: 20.5, width: 8.1, radius: 1.8, gap: [0.8, 0.6, 0.35] },
    { from: 256, to: 649.9, offset: 24, width: 8.1, radius: 1.8, gap: [0.9, 0.7, 0.4] },
    { from: 650, to: 999.9, offset: 27.3, width: 9.5, radius: 2.5, gap: [1.0, 0.8, 0.5] },
    { from: 1000, to: 1200, offset: 38, width: 13.8, radius: 3.0, gap: [1.2, 0.9, 0.6] },
];

export interface SlydringSeries {
    readonly series: string;
    readonly from: number;
    readonly to: number;
    readonly offset: number;
    readonly width: number;
    readonly thickness: number;
}

/** Slydring for piston (Trelleborg Table VIII, ISO 10766): groove d2 = DN − offset. */
export const SLYDRING_PISTON: readonly SlydringSeries[] = [
    { series: 'GP41', from: 8, to: 20, offset: 3.1, width: 2.5, thickness: 1.55 },
    { series: 'GP43', from: 10, to: 50, offset: 3.1, width: 4.0, thickness: 1.55 },
    { series: 'GP65', from: 16, to: 140, offset: 5.0, width: 5.6, thickness: 2.5 },
    { series: 'GP69', from: 60, to: 220, offset: 5.0, width: 9.7, thickness: 2.5 },
    { series: 'GP73', from: 130, to: 400, offset: 5.0, width: 15.0, thickness: 2.5 },
    { series: 'GP75', from: 280, to: 999.9, offset: 5.0, width: 25.0, thickness: 2.5 },
];

/** Slydring for rod (Trelleborg Table XII, ISO 10766): groove D2 = dN + offset. */
export const SLYDRING_ROD: readonly SlydringSeries[] = [
    { series: 'GR41', from: 8, to: 20, offset: 3.1, width: 2.5, thickness: 1.55 },
    { series: 'GR43', from: 10, to: 50, offset: 3.1, width: 4.0, thickness: 1.55 },
    { series: 'GR65', from: 15, to: 140, offset: 5.0, width: 5.6, thickness: 2.5 },
    { series: 'GR69', from: 20, to: 220, offset: 5.0, width: 9.7, thickness: 2.5 },
    { series: 'GR73', from: 80, to: 400, offset: 5.0, width: 15.0, thickness: 2.5 },
];

/** Slydring radial clearance S1 between piston / rod and its mating bore (Tables IX / XIII), mm. */
export const SLYDRING_CLEARANCE_PISTON: readonly { from: number; to: number; min: number; max: number }[] = [
    { from: 8, to: 20, min: 0.2, max: 0.3 },
    { from: 20, to: 100, min: 0.25, max: 0.4 },
    { from: 100, to: 250, min: 0.3, max: 0.6 },
    { from: 250, to: 500, min: 0.4, max: 0.8 },
    { from: 500, to: 1000, min: 0.5, max: 1.1 },
    { from: 1000, to: 99999, min: 0.6, max: 1.2 },
];

export interface DasCompactRow {
    readonly bore: number;
    /** Seal groove bottom d1 (h9), guide step d2 (h9), groove width L1 (+0.2), piston land d3 (h11),
     *  guide-ring width L2 (+0.1), corner r max — Busak+Shamban Table XLIII. */
    readonly d1: number;
    readonly d2: number;
    readonly L1: number;
    readonly d3: number;
    readonly L2: number;
    readonly r: number;
    /** The printed d3 is a misprint; d3 here follows the DN - 0.6 pattern of the other rows (flagged). */
    readonly d3Misprint?: boolean;
}

export const DAS_COMPACT_TYPE_A: readonly DasCompactRow[] = [
    { bore: 32, d1: 24, d2: 28, L1: 15.5, d3: 31.4, L2: 3.2, r: 0.3 },
    { bore: 40, d1: 32, d2: 36, L1: 15.5, d3: 39.4, L2: 3.2, r: 0.3 },
    { bore: 50, d1: 38, d2: 46, L1: 20.5, d3: 49.4, L2: 4.2, r: 0.3 },
    { bore: 60, d1: 48, d2: 56, L1: 20.5, d3: 59.4, L2: 4.2, r: 0.3 },
    // printed d3 = 63.4 is larger than the bore (misprint): the land uses the table's DN - 0.6 pattern and is flagged
    { bore: 63, d1: 51, d2: 59, L1: 20.5, d3: 62.4, L2: 4.2, r: 0.3, d3Misprint: true },
    { bore: 70, d1: 58, d2: 66, L1: 20.5, d3: 69.4, L2: 4.2, r: 0.3 },
    { bore: 80, d1: 66, d2: 76, L1: 22.5, d3: 79.4, L2: 5.2, r: 0.3 },
    { bore: 90, d1: 76, d2: 86, L1: 22.5, d3: 89.4, L2: 5.2, r: 0.3 },
    { bore: 100, d1: 86, d2: 96, L1: 22.5, d3: 99.4, L2: 5.2, r: 0.3 },
    { bore: 110, d1: 96, d2: 106, L1: 22.5, d3: 109.4, L2: 5.2, r: 0.3 },
    { bore: 120, d1: 106, d2: 116, L1: 22.5, d3: 119.4, L2: 5.2, r: 0.8 },
    { bore: 125, d1: 108, d2: 121, L1: 26.5, d3: 124.4, L2: 7.2, r: 0.8 },
    { bore: 130, d1: 113, d2: 126, L1: 26.5, d3: 129.4, L2: 7.2, r: 0.8 },
    { bore: 140, d1: 123, d2: 136, L1: 26.5, d3: 139.4, L2: 7.2, r: 0.8 },
    { bore: 150, d1: 133, d2: 146, L1: 26.5, d3: 149.4, L2: 7.2, r: 0.8 },
    { bore: 160, d1: 143, d2: 156, L1: 26.5, d3: 159.4, L2: 7.2, r: 0.8 },
];

/** Minimum lead-in chamfer (diameter increase ΔD) by groove width L1, Busak+Shamban Table II. */
export const LEAD_IN_BY_GROOVE_WIDTH: readonly { width: number; deltaD: number }[] = [
    { width: 2.2, deltaD: 1.1 },
    { width: 3.2, deltaD: 1.4 },
    { width: 4.2, deltaD: 1.9 },
    { width: 6.3, deltaD: 2.7 },
    { width: 8.1, deltaD: 3.5 },
    { width: 9.5, deltaD: 4.0 },
    { width: 13.8, deltaD: 5.5 },
];

/** Surface roughness, Busak+Shamban Table V (µm). */
export const SEAL_SURFACE_RA = {
    matingTurcon: [0.05, 0.2] as const,
    matingRubber: [0.1, 0.4] as const,
    groove: 1.6,
    slydringGroove: 2.5,
    rmr: [50, 70] as const,
};

const inRange = <T extends { from: number; to: number }>(rows: readonly T[], d: number) => rows.find((r) => d >= r.from && d <= r.to);

export function glydRingFor(bore: number) { return inRange(GLYD_RING_PISTON, bore); }
export function stepsealFor(rod: number) { return inRange(STEPSEAL_2K_ROD, rod); }
export function dasCompactFor(bore: number) { return DAS_COMPACT_TYPE_A.find((r) => r.bore === bore); }

/**
 * Slydring series for a diameter: the widest standard ring whose catalogue range contains it,
 * capped so the ring stays shorter than ~0.25 × the diameter (a design choice inside the maker range).
 */
export function slydringFor(rows: readonly SlydringSeries[], d: number): SlydringSeries | undefined {
    const fits = rows.filter((r) => d >= r.from && d <= r.to && r.width <= Math.max(5.6, 0.25 * d));
    return fits.sort((a, b) => b.width - a.width)[0];
}

/** Minimum lead-in ΔD for a groove width (next larger table row), and at least 1.5 % of the diameter. */
export function leadInFor(grooveWidth: number, diameter: number): number {
    const row = LEAD_IN_BY_GROOVE_WIDTH.find((r) => r.width >= grooveWidth - 1e-9) ?? LEAD_IN_BY_GROOVE_WIDTH[LEAD_IN_BY_GROOVE_WIDTH.length - 1];
    return Math.max(row.deltaD, Number((0.015 * diameter).toFixed(2)));
}

export function slydringClearance(d: number) {
    return SLYDRING_CLEARANCE_PISTON.find((r) => d > r.from - 1e-9 && d <= r.to) ?? SLYDRING_CLEARANCE_PISTON[SLYDRING_CLEARANCE_PISTON.length - 1];
}
