/**
 * V-ribbed (poly-V) pulley groove data — DIN 7867 / ISO 9982 (PH, PJ, PK, PL, PM).
 *
 * Source (read in full, 2026-12 audit): Optibelt Technical Manual "Ribbed Belt Drives including
 * Pulleys and Bushes", Table 16 "Ribbed belt pulleys — dimensions to DIN 7867 / ISO 9982" (p. 35)
 * and Table 11 (effective line difference hb). Tier: Scientific (manufacturer handbook quoting
 * the standard). Cross-checked against the Tyma poly-V pulley table (e and tolerance, α ±0.5°, f,
 * ra min = rt, ri max = rb, db min): all values agree.
 * The ISO 9982 text itself was not available (only its 1998 sample's table of e / α / rt / rb).
 *
 * Symbols as in the source:
 *   e       groove pitch, tolerance eTol; tolerance on the sum of pitches e·(z − 1) is ±0.3 mm
 *   tMin    groove depth, min
 *   fMin    edge distance (rim edge to first groove centre), min
 *   hb      effective line difference (dw = db + 2·hb)
 *   rtMin   groove tip radius, min (arc ≥ 30°, tangent to the flank)
 *   rbMax   groove bottom radius, max
 *   twoHs   2·hs; twoDeltaMax 2δ max — "the diameter da may be reduced by the dimension
 *           2δ − 2hs at the manufacturer's discretion"
 *   dbMin   minimum effective diameter
 */

export type RibbedSection = 'PH' | 'PJ' | 'PK' | 'PL' | 'PM';

export interface RibbedGrooveRow {
    e: number;
    eTol: number;
    alpha: number;
    alphaTol: number;
    tMin: number;
    fMin: number;
    hb: number;
    rtMin: number;
    rbMax: number;
    twoHs: number;
    twoDeltaMax: number;
    dbMin: number;
}

export const ISO9982_SOURCE =
    'DIN 7867 / ISO 9982 groove dimensions as tabulated in Optibelt Technical Manual Ribbed Belt Drives, Table 16 (Scientific tier)';

/** Tolerance on the sum of groove pitches e·(z − 1), mm. */
export const ISO9982_E_SUM_TOL = 0.3;

export const ISO9982_GROOVES: Readonly<Record<RibbedSection, RibbedGrooveRow>> = {
    PH: { e: 1.6, eTol: 0.03, alpha: 40, alphaTol: 0.5, tMin: 1.33, fMin: 1.3, hb: 0.8, rtMin: 0.15, rbMax: 0.3, twoHs: 0.11, twoDeltaMax: 0.69, dbMin: 13 },
    PJ: { e: 2.34, eTol: 0.03, alpha: 40, alphaTol: 0.5, tMin: 2.06, fMin: 1.8, hb: 1.25, rtMin: 0.2, rbMax: 0.4, twoHs: 0.23, twoDeltaMax: 0.81, dbMin: 20 },
    PK: { e: 3.56, eTol: 0.05, alpha: 40, alphaTol: 0.5, tMin: 3.45, fMin: 2.5, hb: 1.6, rtMin: 0.25, rbMax: 0.5, twoHs: 0.99, twoDeltaMax: 1.68, dbMin: 45 },
    PL: { e: 4.7, eTol: 0.05, alpha: 40, alphaTol: 0.5, tMin: 4.92, fMin: 3.3, hb: 3.5, rtMin: 0.4, rbMax: 0.4, twoHs: 2.36, twoDeltaMax: 3.5, dbMin: 75 },
    PM: { e: 9.4, eTol: 0.08, alpha: 40, alphaTol: 0.5, tMin: 10.03, fMin: 6.4, hb: 5.0, rtMin: 0.75, rbMax: 0.75, twoHs: 4.53, twoDeltaMax: 5.92, dbMin: 180 },
};

/** Pulley face width b2 = e·(z − 1) + 2·f (source Table 16 note), using f min. */
export function ribbedFaceWidth(section: RibbedSection, ribs: number): number {
    const g = ISO9982_GROOVES[section];
    return g.e * (Math.max(1, ribs) - 1) + 2 * g.fMin;
}

export function resolveRibbedSection(id: string | null | undefined): RibbedSection | null {
    if (!id) return null;
    const s = String(id).trim().toUpperCase().split(/[\s/]/)[0];
    return s in ISO9982_GROOVES ? (s as RibbedSection) : null;
}
