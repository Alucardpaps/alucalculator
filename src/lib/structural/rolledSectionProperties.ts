/**
 * Section properties of hot-rolled parallel-flange I / H sections (IPE, HEA, HEB, HEM)
 * from their nominal dimensions h, b, tw, tf, r.
 *
 * Methodology tier: Normative. These are the closed-form expressions used to build the
 * EN 10365:2017 property tables (also printed in the ArcelorMittal "Sales programme"
 * catalogue notes): two flanges + web + the four root fillets of radius r.
 *   A  = 2·b·tf + (h − 2·tf)·tw + (4 − π)·r²
 *   Iy = [b·h³ − (b − tw)·(h − 2·tf)³]/12 + 0.03·r⁴ + 0.2146·r²·(h − 2·tf − 0.4468·r)²
 *   Iz = [2·tf·b³ + (h − 2·tf)·tw³]/12 + 0.03·r⁴ + 0.2146·r²·(tw + 0.4468·r)²
 * Steel density 7850 kg/m³ for the mass per metre (EN 10365 §5).
 *
 * Pure: no React, no DOM. Units: mm in, mm² / mm⁴ / mm³ / kg·m⁻¹ out.
 */
export interface RolledISection {
    h: number;
    b: number;
    tw: number;
    tf: number;
    r: number;
}

export interface RolledISectionProperties {
    A: number;      // mm²
    Iy: number;     // mm⁴ (strong axis)
    Iz: number;     // mm⁴ (weak axis)
    Wely: number;   // mm³
    Welz: number;   // mm³
    massKgM: number;
}

export const STEEL_DENSITY_KG_M3 = 7850;

export function rolledISectionProperties(s: RolledISection): RolledISectionProperties {
    const { h, b, tw, tf, r } = s;
    const hw = h - 2 * tf;
    const A = 2 * b * tf + hw * tw + (4 - Math.PI) * r * r;
    const Iy = (b * h ** 3 - (b - tw) * hw ** 3) / 12 + 0.03 * r ** 4 + 0.2146 * r * r * (hw - 0.4468 * r) ** 2;
    const Iz = (2 * tf * b ** 3 + hw * tw ** 3) / 12 + 0.03 * r ** 4 + 0.2146 * r * r * (tw + 0.4468 * r) ** 2;
    return {
        A,
        Iy,
        Iz,
        Wely: Iy / (h / 2),
        Welz: Iz / (b / 2),
        massKgM: (A * 1e-6) * STEEL_DENSITY_KG_M3,
    };
}

/** Thin-walled rectangular hollow section with sharp corners (nominal, no corner radii). */
export function sharpBoxProperties(h: number, b: number, t: number) {
    const A = h * b - (h - 2 * t) * (b - 2 * t);
    const Iy = (b * h ** 3 - (b - 2 * t) * (h - 2 * t) ** 3) / 12;
    const Iz = (h * b ** 3 - (h - 2 * t) * (b - 2 * t) ** 3) / 12;
    return { A, Iy, Iz };
}

/** Circular tube, outside diameter D, wall t. */
export function tubeProperties(D: number, t: number) {
    const di = D - 2 * t;
    const A = (Math.PI / 4) * (D * D - di * di);
    const I = (Math.PI / 64) * (D ** 4 - di ** 4);
    return { A, Iy: I, Iz: I };
}

/** Sharp-cornered I section with equal flange and web thickness t (extruded aluminium, no fillets). */
export function sharpIProperties(h: number, b: number, t: number) {
    const hw = h - 2 * t;
    const A = 2 * b * t + hw * t;
    const Iy = (b * h ** 3 - (b - t) * hw ** 3) / 12;
    const Iz = (2 * t * b ** 3 + hw * t ** 3) / 12;
    return { A, Iy, Iz };
}

/**
 * Sharp-cornered channel (U) with equal thickness t: web height h, flange width b.
 * Iy about the axis parallel to the web's long side at mid-height; Iz about the
 * centroidal axis parallel to the web (through the shear-free centroid, not the web).
 */
export function sharpChannelProperties(h: number, b: number, t: number) {
    const hw = h - 2 * t;
    const A = 2 * b * t + hw * t;
    const Iy = (b * h ** 3 - (b - t) * hw ** 3) / 12;
    // centroid distance from web back
    const xc = (2 * b * t * (b / 2) + hw * t * (t / 2)) / A;
    const Iz = 2 * (t * b ** 3 / 12 + b * t * (b / 2 - xc) ** 2) + (hw * t ** 3 / 12 + hw * t * (t / 2 - xc) ** 2);
    return { A, Iy, Iz };
}

/** Sharp-cornered equal/unequal angle (legs a, b, thickness t): A and centroidal Iy (about the axis parallel to leg b). */
export function sharpAngleProperties(a: number, b: number, t: number) {
    const A1 = a * t;               // vertical leg (height a)
    const A2 = (b - t) * t;         // horizontal leg remainder
    const A = A1 + A2;
    const yc = (A1 * a / 2 + A2 * t / 2) / A;
    const Iy = t * a ** 3 / 12 + A1 * (a / 2 - yc) ** 2 + (b - t) * t ** 3 / 12 + A2 * (t / 2 - yc) ** 2;
    const xc = (A1 * t / 2 + A2 * (t + (b - t) / 2)) / A;
    const Iz = a * t ** 3 / 12 + A1 * (t / 2 - xc) ** 2 + t * (b - t) ** 3 / 12 + A2 * (t + (b - t) / 2 - xc) ** 2;
    return { A, Iy, Iz };
}
