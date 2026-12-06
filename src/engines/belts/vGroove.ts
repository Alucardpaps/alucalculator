/**
 * AluCAD OS — exact V-belt pulley groove geometry (pure, no React).
 *
 * Normative tier — ISO 4183:1995 "Belt drives — Classical and narrow V-belts — Grooved pulleys
 * (system based on datum width)", read from the published sample:
 *   Table 1  datum width wd
 *   Table 2  b min (groove edge above datum line), h min (groove depth below datum line),
 *            groove spacing e, tolerance on e, sum of deviations of e, f min (edge distance)
 *   Table 3  datum diameter tolerance ±0,8 %, axial / radial circular run-out t
 *   Table 4  groove angle α as a function of the datum diameter dd (§5: α tolerance ±0,5°)
 *   Table 5  minimum datum diameters
 *   Table 6  maximum difference between datum diameters of two grooves of one pulley
 * DIN 2211-1 (narrow) and DIN 2217-1 (classical) carry the same groove system.
 *
 * Derived values (pure geometry of Figure 1, no extra data):
 *   de  = dd + 2·b            outside (rim) diameter at the groove edge
 *   dr  = dd − 2·h            largest root diameter that still gives depth h min
 *   b1  = wd + 2·b·tan(α/2)   groove width at the rim
 *   bb  = wd − 2·h·tan(α/2)   groove width at the bottom (flat bottom at h min)
 */

export type VGrooveSection = 'Y' | 'Z' | 'A' | 'B' | 'C' | 'D' | 'E' | 'SPZ' | 'SPA' | 'SPB' | 'SPC';

export const ISO4183_SOURCE = 'ISO 4183:1995 Tables 1–6 (grooved pulleys, system based on datum width)';

interface VGrooveRow {
    family: 'classical' | 'narrow';
    wd: number;
    bMin: number;
    hMin: number;
    e: number;
    eTol: number;
    eSumTol: number;
    fMin: number;
    ddMin: number;
    /** Groove angle for dd ≤ alphaBreak, and for dd > alphaBreak (ISO 4183 Table 4). */
    alphaSmall: number;
    alphaLarge: number;
    alphaBreak: number;
    /** ISO 4183 Table 6. */
    ddDiffMax: number;
}

/** ISO 4183:1995 Table 2 (+ Tables 4, 5, 6). Dimensions in mm, angles in degrees. */
export const ISO4183_GROOVES: Readonly<Record<VGrooveSection, VGrooveRow>> = {
    Y: { family: 'classical', wd: 5.3, bMin: 1.6, hMin: 4.7, e: 8, eTol: 0.3, eSumTol: 0.6, fMin: 6, ddMin: 20, alphaSmall: 32, alphaLarge: 36, alphaBreak: 60, ddDiffMax: 0.3 },
    Z: { family: 'classical', wd: 8.5, bMin: 2, hMin: 7, e: 12, eTol: 0.3, eSumTol: 0.6, fMin: 7, ddMin: 50, alphaSmall: 34, alphaLarge: 38, alphaBreak: 80, ddDiffMax: 0.4 },
    A: { family: 'classical', wd: 11, bMin: 2.75, hMin: 8.7, e: 15, eTol: 0.3, eSumTol: 0.6, fMin: 9, ddMin: 75, alphaSmall: 34, alphaLarge: 38, alphaBreak: 118, ddDiffMax: 0.4 },
    B: { family: 'classical', wd: 14, bMin: 3.5, hMin: 10.8, e: 19, eTol: 0.4, eSumTol: 0.8, fMin: 11.5, ddMin: 125, alphaSmall: 34, alphaLarge: 38, alphaBreak: 190, ddDiffMax: 0.4 },
    C: { family: 'classical', wd: 19, bMin: 4.8, hMin: 14.3, e: 25.5, eTol: 0.5, eSumTol: 1, fMin: 16, ddMin: 200, alphaSmall: 34, alphaLarge: 38, alphaBreak: 315, ddDiffMax: 0.6 },
    D: { family: 'classical', wd: 27, bMin: 8.1, hMin: 19.9, e: 37, eTol: 0.6, eSumTol: 1.2, fMin: 23, ddMin: 355, alphaSmall: 36, alphaLarge: 38, alphaBreak: 475, ddDiffMax: 0.6 },
    E: { family: 'classical', wd: 32, bMin: 9.6, hMin: 23.4, e: 44.5, eTol: 0.7, eSumTol: 1.4, fMin: 28, ddMin: 500, alphaSmall: 36, alphaLarge: 38, alphaBreak: 600, ddDiffMax: 0.6 },
    SPZ: { family: 'narrow', wd: 8.5, bMin: 2, hMin: 9, e: 12, eTol: 0.3, eSumTol: 0.6, fMin: 7, ddMin: 63, alphaSmall: 34, alphaLarge: 38, alphaBreak: 80, ddDiffMax: 0.4 },
    SPA: { family: 'narrow', wd: 11, bMin: 2.75, hMin: 11, e: 15, eTol: 0.3, eSumTol: 0.6, fMin: 9, ddMin: 90, alphaSmall: 34, alphaLarge: 38, alphaBreak: 118, ddDiffMax: 0.4 },
    SPB: { family: 'narrow', wd: 14, bMin: 3.5, hMin: 14, e: 19, eTol: 0.4, eSumTol: 0.8, fMin: 11.5, ddMin: 140, alphaSmall: 34, alphaLarge: 38, alphaBreak: 190, ddDiffMax: 0.4 },
    SPC: { family: 'narrow', wd: 19, bMin: 4.8, hMin: 19, e: 25.5, eTol: 0.5, eSumTol: 1, fMin: 16, ddMin: 224, alphaSmall: 34, alphaLarge: 38, alphaBreak: 315, ddDiffMax: 0.6 },
};

/** ISO 4183:1995 Table 3: axial and radial circular run-out t as a function of dd. */
const RUNOUT: ReadonlyArray<[number, number]> = [
    [100, 0.2], [160, 0.3], [250, 0.4], [400, 0.5], [630, 0.6], [1000, 0.8], [1600, 1], [2500, 1.2],
];

export function iso4183Runout(dd: number): number {
    for (const [upTo, t] of RUNOUT) if (dd <= upTo) return t;
    return RUNOUT[RUNOUT.length - 1][1];
}

/** ISO 4183 Table 4 groove angle for a section and datum diameter. */
export function iso4183GrooveAngle(section: VGrooveSection, dd: number): number {
    const r = ISO4183_GROOVES[section];
    return dd <= r.alphaBreak ? r.alphaSmall : r.alphaLarge;
}

/** Accepts 'spa', 'SPA', 'a', 'Classical A', 'xpa' (cogged belts run in the narrow groove). */
export function resolveVGrooveSection(id: string | null | undefined): VGrooveSection | null {
    if (!id) return null;
    let s = String(id).trim().toUpperCase().replace(/^CLASSICAL\s+/, '').split(/[\s/]/)[0];
    if (/^XP[ZABC]$/.test(s)) s = 'SP' + s[2]; // XPZ/XPA/XPB/XPC: cogged narrow belts, ISO 4183 narrow groove
    return s in ISO4183_GROOVES ? (s as VGrooveSection) : null;
}

export interface VGrooveGeometry {
    section: VGrooveSection;
    family: 'classical' | 'narrow';
    dd: number;
    wd: number;
    b: number;
    h: number;
    e: number;
    eTol: number;
    eSumTol: number;
    f: number;
    alpha: number;
    alphaTol: number;
    /** Outside (rim) diameter dd + 2b. */
    de: number;
    /** Largest root diameter dd − 2h (groove at least h min deep). */
    dr: number;
    /** Groove width at the rim. */
    b1: number;
    /** Groove width at the flat bottom. */
    bb: number;
    ddTolerance: number;
    runout: number;
    ddDiffMax: number;
    ddMin: number;
    grooves: number;
    /** Rim width (n−1)·e + 2·f. */
    faceWidth: number;
    warnings: string[];
    source: string;
    tier: 'Normative';
}

export interface VGrooveInput {
    section: VGrooveSection;
    dd: number;
    grooves?: number;
    /** Edge distance f; ISO 4183 gives only f min. */
    f?: number;
    /** Override the Table 4 angle (must be one of 32/34/36/38 per §5). */
    alpha?: number;
}

export function vGrooveGeometry(input: VGrooveInput): VGrooveGeometry {
    const r = ISO4183_GROOVES[input.section];
    const dd = input.dd;
    const grooves = Math.max(1, Math.round(input.grooves ?? 1));
    const warnings: string[] = [];
    if (!(dd > 0)) throw new Error('vGrooveGeometry: datum diameter must be > 0');
    if (dd < r.ddMin) warnings.push(`dd ${dd} mm is below the ISO 4183 Table 5 minimum ${r.ddMin} mm for ${input.section}`);
    const alpha = input.alpha ?? iso4183GrooveAngle(input.section, dd);
    if (![32, 34, 36, 38].includes(alpha)) warnings.push(`groove angle ${alpha}° is not one of ISO 4183 §5 (32°, 34°, 36°, 38°)`);
    let f = input.f ?? r.fMin;
    if (f < r.fMin) {
        warnings.push(`f ${f} mm is below f min ${r.fMin} mm (ISO 4183 Table 2) — set to f min`);
        f = r.fMin;
    }
    const tanHalf = Math.tan((alpha * Math.PI) / 360);
    const b = r.bMin;
    const h = r.hMin;
    return {
        section: input.section,
        family: r.family,
        dd,
        wd: r.wd,
        b,
        h,
        e: r.e,
        eTol: r.eTol,
        eSumTol: r.eSumTol,
        f,
        alpha,
        alphaTol: 0.5,
        de: dd + 2 * b,
        dr: dd - 2 * h,
        b1: r.wd + 2 * b * tanHalf,
        bb: r.wd - 2 * h * tanHalf,
        ddTolerance: 0.008 * dd,
        runout: iso4183Runout(dd),
        ddDiffMax: r.ddDiffMax,
        ddMin: r.ddMin,
        grooves,
        faceWidth: (grooves - 1) * r.e + 2 * f,
        warnings,
        source: ISO4183_SOURCE,
        tier: 'Normative',
    };
}

export interface AxialPt { r: number; z: number }

/**
 * Outer rim contour of the axial half-section, from z = −faceWidth/2 to +faceWidth/2 at the rim,
 * through every groove (trapezoid: rim edge → datum line → flat bottom at depth h min).
 * Returns points with r = radius, z = axial position; the caller closes it towards the hub.
 */
export function vGrooveRimContour(g: VGrooveGeometry): AxialPt[] {
    const re = g.de / 2;
    const rb = g.dr / 2;
    const z0 = -g.faceWidth / 2;
    const pts: AxialPt[] = [{ r: re, z: z0 }];
    for (let i = 0; i < g.grooves; i++) {
        const zc = z0 + g.f + i * g.e;
        pts.push({ r: re, z: zc - g.b1 / 2 });
        pts.push({ r: rb, z: zc - g.bb / 2 });
        pts.push({ r: rb, z: zc + g.bb / 2 });
        pts.push({ r: re, z: zc + g.b1 / 2 });
    }
    pts.push({ r: re, z: -z0 });
    return pts;
}

/** Groove centre positions along the axis (z = 0 at the rim middle). */
export function vGrooveCentres(g: VGrooveGeometry): number[] {
    return Array.from({ length: g.grooves }, (_, i) => -g.faceWidth / 2 + g.f + i * g.e);
}

/** Drawing / manufacturing data block for a V-belt pulley. */
export function vGrooveManufacturingTable(g: VGrooveGeometry): { label: string; value: string }[] {
    const n = (v: number, d = 2) => v.toFixed(d);
    return [
        { label: 'Groove profile', value: `${g.section} (ISO 4183)` },
        { label: 'Number of grooves', value: String(g.grooves) },
        { label: 'Datum diameter dd', value: `${n(g.dd, 1)} ± ${n(g.ddTolerance, 2)}` },
        { label: 'Datum width wd', value: n(g.wd, 1) },
        { label: 'Groove angle α', value: `${g.alpha}° ± 0.5°` },
        { label: 'b min (above datum)', value: n(g.b, 2) },
        { label: 'h min (below datum)', value: n(g.h, 1) },
        { label: 'Groove spacing e', value: `${n(g.e, 1)} ± ${n(g.eTol, 1)} (Σ ± ${n(g.eSumTol, 1)})` },
        { label: 'Edge distance f', value: `${n(g.f, 1)} (min ${n(ISO4183_GROOVES[g.section].fMin, 1)})` },
        { label: 'Outside diameter de', value: n(g.de, 2) },
        { label: 'Run-out t (axial / radial)', value: n(g.runout, 1) },
        { label: 'Max dd difference between grooves', value: n(g.ddDiffMax, 1) },
    ];
}
