/**
 * DIN 5480-1 involute spline diameters (flank-centred, α = 30°), pure math.
 *
 * Source: DIN 5480-1:2006-03 "Splined connections with involute splines based on reference
 * diameters — Part 1: Principles", Table 3 (geometry) and clause 7.1 (root circle diameters).
 * Tier: Normative. (The 2025-08 edition was not read.)
 *
 * Table 3 (shaft index 1, hub index 2; z2 = −z1, x2·m = −x1·m):
 *   dB  = m·z1 + 2·x1·m + 1.1·m          reference diameter
 *   da1 = m·z1 + 2·x1·m + 0.9·m          shaft tip
 *   df1 = m·z1 + 2·x1·m − 2·hfP          shaft root
 *   da2 = m·z2 + 2·x2·m + 0.9·m          hub tip   (negative for internal teeth; |da2| used here)
 *   df2 = m·z2 + 2·x2·m − 2·hfP          hub root  (|df2| used here)
 *   haP = 0.45·m; ρfP = 0.16·m (chip removal), 0.54·m (cold rolling)
 * Clause 7.1: nominal root diameters are the "theoretical" ones with hfP = 0.55·m; the chip-cutting
 * deviations cover the maximum dedendum hfP = 0.65·m. Process-specific roots from the theoretical:
 *   hobbed shaft −0.1·m, mill-broached shaft −0.2·m, mill-broached hub +0.2·m, cold-rolled shaft −0.58·m.
 */

export type Din5480Process = 'theoretical' | 'hobbing' | 'mill-broaching' | 'cold-rolling';

export interface Din5480Input {
    /** Reference diameter dB (mm). */
    dB: number;
    /** Module m (mm). */
    m: number;
    /** Number of teeth z (shaft z1). */
    z: number;
    process?: Din5480Process;
}

export interface Din5480Geometry {
    dB: number;
    m: number;
    z: number;
    /** Addendum modification x1 (shaft); hub x2 = −x1. */
    x1: number;
    /** Reference circle diameter d = m·z. */
    d: number;
    da1: number;
    df1: number;
    /** Hub tip / root as positive diameters (|da2|, |df2|). */
    da2: number;
    df2: number;
    hfP: 0.55;
    rootFilletRadius: number;
    process: Din5480Process;
    tier: 'Normative';
    source: string;
    warnings: string[];
}

export const DIN5480_SOURCE = 'DIN 5480-1:2006 Table 3 and clause 7.1';

export function din5480Geometry({ dB, m, z, process = 'theoretical' }: Din5480Input): Din5480Geometry {
    const d = m * z;
    // dB = m·z + 2·x·m + 1.1·m  →  x = (dB − m·z − 1.1·m) / (2·m)
    const x1 = (dB - d - 1.1 * m) / (2 * m);
    const base = d + 2 * x1 * m; // = dB − 1.1·m
    const hfP = 0.55 * m;
    let df1 = base - 2 * hfP;     // theoretical shaft root = dB − 2.2·m
    let df2 = base + 2 * hfP;     // theoretical hub root |df2| = dB
    if (process === 'hobbing') df1 -= 0.1 * m;
    if (process === 'mill-broaching') { df1 -= 0.2 * m; df2 += 0.2 * m; }
    if (process === 'cold-rolling') df1 -= 0.58 * m;
    const warnings: string[] = [];
    // Table 3: x1·m from −0.05·m to +0.45·m (exceptions up to +0.879·m)
    if (x1 < -0.05 - 1e-9 || x1 > 0.879 + 1e-9) warnings.push(`x1 = ${x1.toFixed(3)} is outside the DIN 5480 range −0.05…+0.879`);
    else if (x1 > 0.45 + 1e-9) warnings.push(`x1 = ${x1.toFixed(3)} is above the preferred +0.45 (DIN 5480 exception range)`);
    return {
        dB, m, z, x1, d,
        da1: base + 0.9 * m,
        df1,
        da2: base - 0.9 * m,
        df2,
        hfP: 0.55,
        rootFilletRadius: (process === 'cold-rolling' ? 0.54 : 0.16) * m,
        process,
        tier: 'Normative',
        source: DIN5480_SOURCE,
        warnings,
    };
}
