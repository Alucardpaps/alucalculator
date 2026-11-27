/**
 * Standard pneumatic cylinder series — bore, piston rod and connection data.
 * Pure data, no React / DOM.
 *
 * ISO 15552:2018 (1000 kPa / 10 bar series, bores 32–320; replaces ISO 6431 / VDMA 24562):
 *   Bores and piston rod diameters MM — Normative series, cross-checked against two independent
 *   catalogue reproductions (Festo DSBC guide for 32–125; Fenitsa bore chart for 32–320).
 *   Piston rod thread KK — Festo DSBC (32–125), Aventics ITS / Festo DNG (160–320).
 *   Port thread EE — catalogue values (Festo DSBC / DSBG); EE is not fixed by the standard, so it
 *   can differ between makers.
 *   WH (front cover face to rod shoulder) 32–125 — Aventics TRB datasheet.
 *   TG (mounting-thread square) — 32.5 and 110 mm checked (Aventics TRB, inch values converted);
 *   the other sizes are the common ISO 15552 values and are NOT yet checked against the printed table.
 *   Cushioning length and maximum impact energy 32–125 — Festo DSBC, PPVA cushioning (catalogue,
 *   Scientific tier: they are maker data, not part of the standard).
 *
 * ISO 6432:2015 (round mini cylinders, 10 bar, bores 8–25):
 *   KK and EE — Festo DSNU-ISO catalogue. Rod diameter MM = nominal diameter of KK (M4 → Ø4 …
 *   M10 → Ø10), as in the DSNU series; NOT yet checked against the printed standard.
 *
 * ISO 21287 (compact cylinders) is deliberately NOT tabulated: the rod data that could be checked
 * disagreed with the values from memory, so the series is left out until the table is verified.
 */

export type PneumaticSeries = 'iso15552' | 'iso6432';

export interface PneumaticCylinderSize {
    readonly series: PneumaticSeries;
    readonly bore_mm: number;
    /** Piston rod diameter MM. */
    readonly rod_mm: number;
    /** Piston rod thread KK. */
    readonly rodThread: string;
    /** Supply port thread EE. */
    readonly port: string;
    /** Front cover face to rod shoulder WH, mm (null when not verified). */
    readonly wh_mm: number | null;
    /** Mounting-thread square TG, mm (null when not tabulated). */
    readonly tg_mm: number | null;
    /** Pneumatic cushioning length, mm (Festo DSBC PPVA). */
    readonly cushionLength_mm: number | null;
    /** Maximum impact energy in the end positions, J (Festo DSBC PPVA). */
    readonly maxImpactEnergy_j: number | null;
    /** Upper operating pressure of the catalogue reference, bar. */
    readonly maxPressure_bar: number;
}

const r15552 = (
    bore_mm: number, rod_mm: number, rodThread: string, port: string,
    wh_mm: number | null, tg_mm: number | null, cushionLength_mm: number | null, maxImpactEnergy_j: number | null, maxPressure_bar: number,
): PneumaticCylinderSize => ({ series: 'iso15552', bore_mm, rod_mm, rodThread, port, wh_mm, tg_mm, cushionLength_mm, maxImpactEnergy_j, maxPressure_bar });

export const ISO_15552_SIZES: readonly PneumaticCylinderSize[] = [
    r15552(32, 12, 'M10×1.25', 'G1/8', 26, 32.5, 17, 0.4, 12),
    r15552(40, 16, 'M12×1.25', 'G1/4', 30, 38, 19, 0.7, 12),
    r15552(50, 20, 'M16×1.5', 'G1/4', 37, 46.5, 22, 1.0, 12),
    r15552(63, 20, 'M16×1.5', 'G3/8', 37, 56.5, 22, 1.3, 12),
    r15552(80, 25, 'M20×1.5', 'G3/8', 46, 72, 31, 1.8, 12),
    r15552(100, 25, 'M20×1.5', 'G1/2', 51, 89, 31, 2.5, 12),
    r15552(125, 32, 'M27×2', 'G1/2', 65, 110, 45, 3.3, 10),
    r15552(160, 40, 'M36×2', 'G3/4', null, 140, null, null, 10),
    r15552(200, 40, 'M36×2', 'G3/4', null, 175, null, null, 10),
    r15552(250, 50, 'M42×2', 'G1', null, 220, null, null, 10),
    r15552(320, 63, 'M48×2', 'G1', null, 270, null, null, 10),
];

const r6432 = (bore_mm: number, rod_mm: number, rodThread: string, port: string): PneumaticCylinderSize => ({
    series: 'iso6432', bore_mm, rod_mm, rodThread, port, wh_mm: null, tg_mm: null, cushionLength_mm: null, maxImpactEnergy_j: null, maxPressure_bar: 10,
});

export const ISO_6432_SIZES: readonly PneumaticCylinderSize[] = [
    r6432(8, 4, 'M4', 'M5'),
    r6432(10, 4, 'M4', 'M5'),
    r6432(12, 6, 'M6', 'M5'),
    r6432(16, 6, 'M6', 'M5'),
    r6432(20, 8, 'M8', 'G1/8'),
    r6432(25, 10, 'M10×1.25', 'G1/8'),
];

export const PNEUMATIC_SERIES: Record<PneumaticSeries, { label: string; standard: string; sizes: readonly PneumaticCylinderSize[] }> = {
    iso15552: { label: 'ISO 15552 (Ø32–320)', standard: 'ISO 15552:2018', sizes: ISO_15552_SIZES },
    iso6432: { label: 'ISO 6432 mini (Ø8–25)', standard: 'ISO 6432:2015', sizes: ISO_6432_SIZES },
};

export function findPneumaticSize(series: PneumaticSeries, bore_mm: number): PneumaticCylinderSize | undefined {
    return PNEUMATIC_SERIES[series].sizes.find((s) => s.bore_mm === bore_mm);
}

/** Nearest ISO 15552 size (used when the cylinder tool switches to air). */
export function nearestIso15552(bore_mm: number): PneumaticCylinderSize {
    return ISO_15552_SIZES.reduce((best, s) => (Math.abs(s.bore_mm - bore_mm) < Math.abs(best.bore_mm - bore_mm) ? s : best), ISO_15552_SIZES[0]);
}
