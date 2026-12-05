/**
 * V-ribbed (poly-V) pulley groove data — ISO 9982 (PH, PJ, PK, PL, PM).
 *
 * Only the values that were checked against a citable copy are listed:
 *   groove spacing e (sg), groove angle α = 40°, rt min (rib tip radius), rb max (groove bottom radius)
 *   — ISO 9982:1998 Table 1 "Dimensions of pulley grooves" (as quoted in published excerpts; the 2021
 *   edition revised the groove radii and was not available). Tolerances on e: PJ ±0.03, PK/PL ±0.05.
 * NOT verified (kept out on purpose): groove depth hg, 2δ (effective/outside diameter difference),
 * f min, minimum diameters — any drawing that needs them must mark them Heuristic.
 */

export type RibbedSection = 'PH' | 'PJ' | 'PK' | 'PL' | 'PM';

export interface RibbedGrooveRow {
    e: number;
    eTol: number | null;
    alpha: number;
    rtMin: number;
    rbMax: number;
}

export const ISO9982_SOURCE = 'ISO 9982:1998 Table 1 (e, α, rt min, rb max) — groove depth / 2δ not verified';

export const ISO9982_GROOVES: Readonly<Record<RibbedSection, RibbedGrooveRow>> = {
    PH: { e: 1.6, eTol: null, alpha: 40, rtMin: 0.15, rbMax: 0.3 },
    PJ: { e: 2.34, eTol: 0.03, alpha: 40, rtMin: 0.2, rbMax: 0.4 },
    PK: { e: 3.56, eTol: 0.05, alpha: 40, rtMin: 0.25, rbMax: 0.5 },
    PL: { e: 4.7, eTol: 0.05, alpha: 40, rtMin: 0.4, rbMax: 0.4 },
    PM: { e: 9.4, eTol: null, alpha: 40, rtMin: 0.75, rbMax: 0.75 },
};

export function resolveRibbedSection(id: string | null | undefined): RibbedSection | null {
    if (!id) return null;
    const s = String(id).trim().toUpperCase().split(/[\s/]/)[0];
    return s in ISO9982_GROOVES ? (s as RibbedSection) : null;
}
