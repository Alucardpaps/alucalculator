/**
 * DIN 3967:1978 — system of gear fits: upper tooth-thickness allowances Asne (Table 1) and
 * tooth-thickness tolerances Tsn (Table 2), both in µm, by reference diameter d.
 *
 * Normative tier — DIN 3967 (August 1978), Tables 1 and 2. Values transcribed from the publisher's
 * preview (normsplash DIN-3967-1978-en / -de samples). Table 1 is printed cleanly; Table 2 was
 * re-assembled from the OCR text (geometric R10-type progression) and checked against the standard's
 * own example "27cd at d = 100 mm → Asne = −70 µm, Asni = −170 µm" (§3.1). Pure module, no React.
 */

export const DIN3967_ALLOWANCE_SERIES = ['a', 'ab', 'b', 'bc', 'c', 'cd', 'd', 'e', 'f', 'g', 'h'] as const;
export type Din3967AllowanceSeries = (typeof DIN3967_ALLOWANCE_SERIES)[number];
export type Din3967ToleranceSeries = 21 | 22 | 23 | 24 | 25 | 26 | 27 | 28 | 29 | 30;

/** Upper limits of the reference-diameter bands (mm): over the previous value, up to this one. */
const D_BANDS = [10, 50, 125, 280, 560, 1000, 1600, 2500, 4000, 6300, 10000];

/** Table 1 — Asne (µm), columns a … h. */
const ASNE: number[][] = [
    [-100, -85, -70, -58, -48, -40, -33, -22, -10, -5, 0],
    [-135, -110, -95, -75, -65, -54, -44, -30, -14, -7, 0],
    [-180, -150, -125, -105, -85, -70, -60, -40, -19, -9, 0],
    [-250, -200, -170, -140, -115, -95, -80, -56, -26, -12, 0],
    [-330, -280, -230, -190, -155, -130, -110, -75, -35, -17, 0],
    [-450, -370, -310, -260, -210, -175, -145, -100, -48, -22, 0],
    [-600, -500, -420, -340, -290, -240, -200, -135, -64, -30, 0],
    [-820, -680, -560, -460, -390, -320, -270, -180, -85, -41, 0],
    [-1100, -920, -760, -620, -520, -430, -360, -250, -115, -56, 0],
    [-1500, -1250, -1020, -840, -700, -580, -480, -330, -155, -75, 0],
    [-2000, -1650, -1350, -1150, -940, -780, -640, -450, -210, -100, 0],
];

/** Table 2 — Tsn (µm), columns 21 … 30. */
const TSN: number[][] = [
    [3, 5, 8, 12, 20, 30, 50, 80, 130, 200],
    [5, 8, 12, 20, 30, 50, 80, 130, 200, 300],
    [6, 10, 16, 25, 40, 60, 100, 160, 250, 400],
    [8, 12, 20, 30, 50, 80, 130, 200, 300, 500],
    [10, 16, 25, 40, 60, 100, 160, 250, 400, 600],
    [12, 20, 30, 50, 80, 130, 200, 300, 500, 800],
    [16, 25, 40, 60, 100, 160, 250, 400, 600, 1000],
    [20, 30, 50, 80, 130, 200, 300, 500, 800, 1300],
    [25, 40, 60, 100, 160, 250, 400, 600, 1000, 1600],
    [30, 50, 80, 130, 200, 300, 500, 800, 1300, 2000],
    [40, 60, 100, 160, 250, 400, 600, 1000, 1600, 2400],
];

function band(d: number): number {
    if (!(d > 0)) throw new Error('DIN 3967: reference diameter must be > 0');
    const i = D_BANDS.findIndex((up) => d <= up);
    if (i < 0) throw new Error('DIN 3967: reference diameter above 10 000 mm');
    return i;
}

/** Upper normal tooth-thickness allowance Asne (µm), DIN 3967 Table 1. */
export function din3967UpperAllowance(d: number, series: Din3967AllowanceSeries): number {
    const col = DIN3967_ALLOWANCE_SERIES.indexOf(series);
    if (col < 0) throw new Error(`DIN 3967: unknown allowance series ${series}`);
    return ASNE[band(d)][col];
}

/** Normal tooth-thickness tolerance Tsn (µm), DIN 3967 Table 2. */
export function din3967Tolerance(d: number, series: Din3967ToleranceSeries): number {
    const col = series - 21;
    if (!(col >= 0 && col <= 9) || !Number.isInteger(series)) throw new Error(`DIN 3967: unknown tolerance series ${series}`);
    return TSN[band(d)][col];
}

/** Asne / Asni (µm) for a fit symbol: tolerance series + allowance series, e.g. 26 + 'cd'. */
export function din3967Allowances(
    d: number,
    allowance: Din3967AllowanceSeries,
    tolerance: Din3967ToleranceSeries,
): { AsneUm: number; AsniUm: number; TsnUm: number } {
    const AsneUm = din3967UpperAllowance(d, allowance);
    const TsnUm = din3967Tolerance(d, tolerance);
    return { AsneUm, AsniUm: AsneUm - TsnUm, TsnUm };
}

/** Parses a DIN 3967 fit symbol such as "8cd26" or "cd26" (quality digit is ignored). */
export function parseDin3967Fit(symbol: string): { allowance: Din3967AllowanceSeries; tolerance: Din3967ToleranceSeries } | null {
    const m = /^\s*(?:\d{1,2})?\s*([a-h]{1,2})\s*(2[1-9]|30)\s*$/i.exec(symbol);
    if (!m) return null;
    const allowance = m[1].toLowerCase() as Din3967AllowanceSeries;
    if (!DIN3967_ALLOWANCE_SERIES.includes(allowance)) return null;
    return { allowance, tolerance: Number(m[2]) as Din3967ToleranceSeries };
}
