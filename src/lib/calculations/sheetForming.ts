/**
 * Punching / blanking force and deep drawing of a cylindrical cup — pure engine.
 *
 * Punching: F = L · t · τs with τs = k · Rm (k ≈ 0.8 in German practice, 0.7 in Kalpakjian);
 * stripping force as a fraction of F; die clearance from a heuristic table.
 * Deep drawing: blank diameter by surface-area equality (Pappus — exact for a flat-bottom cup
 * with corner radius on the mid surface), limiting draw ratio check with redraws, and the
 * empirical maximum punch force F = π · d · t · Rm · (D/d − 0.7) (Kalpakjian & Schmid,
 * Manufacturing Engineering and Technology, deep-drawing section).
 *
 * Units: mm, MPa (N/mm²), N, kN.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requirePositive, requireNonNegative } from './engineTrace';

// ─── Punching ────────────────────────────────────────────────────────────────

export interface ClearanceClass {
    readonly id: string;
    readonly name: string;
    /** Recommended die clearance per side, % of sheet thickness (min … max). */
    readonly perSideMin_pct: number;
    readonly perSideMax_pct: number;
}

/** Heuristic per-side clearance ranges, typical of punch-maker catalogue guidance. */
export const CLEARANCE_CLASSES: readonly ClearanceClass[] = [
    { id: 'al-soft', name: 'Aluminium, soft (O / H1x)', perSideMin_pct: 4, perSideMax_pct: 6 },
    { id: 'al-hard', name: 'Aluminium, hard (T6 / H18)', perSideMin_pct: 6, perSideMax_pct: 8 },
    { id: 'copper', name: 'Copper, brass', perSideMin_pct: 4, perSideMax_pct: 6 },
    { id: 'mild-steel', name: 'Mild steel (DC01, S235)', perSideMin_pct: 5, perSideMax_pct: 8 },
    { id: 'stainless', name: 'Stainless steel, austenitic', perSideMin_pct: 6, perSideMax_pct: 10 },
    { id: 'hss', name: 'High-strength steel (Rm > 600 MPa)', perSideMin_pct: 8, perSideMax_pct: 12 },
];

export interface PunchingInput {
    readonly cutLength_mm: number;
    readonly thickness_mm: number;
    readonly tensileStrength_mpa: number;
    /** τs / Rm, default 0.8. */
    readonly shearRatio?: number;
    /** Stripping force / punching force, default 0.10. */
    readonly strippingRatio?: number;
    readonly clearanceClassId: string;
}

export interface PunchingResult {
    readonly shearStrength_mpa: number;
    readonly punchForce_kn: number;
    readonly strippingForce_kn: number;
    /** Press capacity suggestion: punch force + 20 % margin (heuristic). */
    readonly suggestedPress_kn: number;
    readonly clearancePerSideMin_mm: number;
    readonly clearancePerSideMax_mm: number;
    /** Die opening = punch size + 2 × clearance (mid value). */
    readonly dieOverPunch_mm: number;
}

export function calculatePunching(input: PunchingInput): { result: PunchingResult; metadata: EngineMetadata } {
    requirePositive(input.cutLength_mm, 'Cut length');
    requirePositive(input.thickness_mm, 'Sheet thickness');
    requirePositive(input.tensileStrength_mpa, 'Tensile strength');
    const k = input.shearRatio ?? 0.8;
    const ks = input.strippingRatio ?? 0.1;
    if (!(k > 0.5 && k <= 1)) throw new Error('Shear ratio τs/Rm must be in (0.5, 1]');
    if (!(ks >= 0 && ks <= 0.3)) throw new Error('Stripping ratio must be in [0, 0.3]');
    const cls = CLEARANCE_CLASSES.find((c) => c.id === input.clearanceClassId);
    if (!cls) throw new Error('Unknown clearance class');
    const warnings: string[] = [];
    if (input.thickness_mm > 12) warnings.push('Sheet thicker than 12 mm: conventional punching data is extrapolated (consider fine blanking or other cutting).');
    const tau = k * input.tensileStrength_mpa;
    const F = (input.cutLength_mm * input.thickness_mm * tau) / 1000;
    const cMin = (cls.perSideMin_pct / 100) * input.thickness_mm;
    const cMax = (cls.perSideMax_pct / 100) * input.thickness_mm;
    const result: PunchingResult = {
        shearStrength_mpa: tau,
        punchForce_kn: F,
        strippingForce_kn: F * ks,
        suggestedPress_kn: F * 1.2,
        clearancePerSideMin_mm: cMin,
        clearancePerSideMax_mm: cMax,
        dieOverPunch_mm: cMin + cMax,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'punching-force',
            engineVersion: '1.0.0',
            tier: 'Heuristic',
            standardReference: 'Shear-cutting force F = L·t·τs (VDI 2906 / Schuler Metal Forming Handbook, shearing chapter); τs ≈ 0.8·Rm rule; clearance ranges: punch-maker rule of thumb, not a standard',
            methodologyCitation: 'F = L·t·k·Rm; stripping = ks·F; per-side clearance = (pct/100)·t',
            assumptions: ['Flat-faced punch (no shear angle)', 'Shear strength estimated from tensile strength', 'Clearance per side, as % of sheet thickness'],
            input,
            result,
            warnings,
        }),
    };
}

// ─── Deep drawing ────────────────────────────────────────────────────────────

export interface DeepDrawingInput {
    /** Cup mean diameter d (mm). */
    readonly cupDiameter_mm: number;
    /** Cup height h (mm), to the mid surface of the bottom. */
    readonly cupHeight_mm: number;
    /** Bottom corner radius on the mid surface (mm), 0 for a sharp corner. */
    readonly cornerRadius_mm: number;
    readonly thickness_mm: number;
    readonly tensileStrength_mpa: number;
    /** Limiting draw ratio of the first draw β1 (typical 1.8–2.2). */
    readonly limitingDrawRatio: number;
    /** Ratio per redraw (typical 1.2–1.3). */
    readonly redrawRatio?: number;
    /** Trim allowance added to the height (mm). */
    readonly trimAllowance_mm?: number;
}

export interface DeepDrawingResult {
    readonly blankDiameter_mm: number;
    readonly drawRatio: number;
    readonly draws: number;
    /** Punch diameter of each draw (mm), last entry = cup diameter. */
    readonly drawDiameters_mm: readonly number[];
    /** Maximum first-draw punch force (kN). */
    readonly firstDrawForce_kn: number;
    readonly relativeThickness_pct: number;
}

export function blankDiameterCylindricalCup(d: number, h: number, r: number): number {
    // Pappus: D² = d² + 4dh + (2π − 8)·d·r + (12 − 4π)·r²  (≈ d² + 4dh − 1.72dr − 0.56r²)
    return Math.sqrt(d * d + 4 * d * h + (2 * Math.PI - 8) * d * r + (12 - 4 * Math.PI) * r * r);
}

export function calculateDeepDrawing(input: DeepDrawingInput): { result: DeepDrawingResult; metadata: EngineMetadata } {
    requirePositive(input.cupDiameter_mm, 'Cup diameter');
    requirePositive(input.cupHeight_mm, 'Cup height');
    requireNonNegative(input.cornerRadius_mm, 'Corner radius');
    requirePositive(input.thickness_mm, 'Sheet thickness');
    requirePositive(input.tensileStrength_mpa, 'Tensile strength');
    const beta1 = input.limitingDrawRatio;
    const betaN = input.redrawRatio ?? 1.25;
    if (!(beta1 > 1 && beta1 <= 3)) throw new Error('Limiting draw ratio must be in (1, 3]');
    if (!(betaN > 1 && betaN <= 2)) throw new Error('Redraw ratio must be in (1, 2]');
    const d = input.cupDiameter_mm;
    const r = input.cornerRadius_mm;
    if (r > d / 2) throw new Error('Corner radius exceeds the cup radius');
    if (r > input.cupHeight_mm) throw new Error('Corner radius exceeds the cup height');
    const h = input.cupHeight_mm + (input.trimAllowance_mm ?? 0);
    const warnings: string[] = [];
    const D = blankDiameterCylindricalCup(d, h, r);
    const beta = D / d;
    const diameters: number[] = [];
    let current = D / beta1;
    while (current > d * (1 + 1e-9)) {
        diameters.push(current);
        current = current / betaN;
        if (diameters.length > 20) break;
    }
    diameters.push(d);
    const d1 = diameters[0];
    const t = input.thickness_mm;
    const F1 = (Math.PI * d1 * t * input.tensileStrength_mpa * (D / d1 - 0.7)) / 1000;
    const relT = (100 * t) / D;
    if (relT < 0.5) warnings.push('Relative thickness t/D below 0.5 %: wrinkling risk, the limiting draw ratio is likely lower than entered.');
    if (r > 0 && r < 2 * t) warnings.push('Bottom corner radius below 2 × thickness: risk of tearing at the punch radius.');
    if (beta > beta1) warnings.push('Draw ratio exceeds the first-draw limit: more than one draw is needed.');

    const result: DeepDrawingResult = {
        blankDiameter_mm: D,
        drawRatio: beta,
        draws: diameters.length,
        drawDiameters_mm: diameters,
        firstDrawForce_kn: F1,
        relativeThickness_pct: relT,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'deep-drawing-cup',
            engineVersion: '1.0.0',
            tier: 'Heuristic',
            standardReference: 'Blank diameter: surface-area equality (Pappus), same as the DIN-table formula D = √(d² + 4dh − 1.72dr − 0.56r²); punch force: Kalpakjian & Schmid, Manufacturing Engineering and Technology, deep drawing, F_max = π·Dp·t·UTS·(D0/Dp − 0.7)',
            methodologyCitation: 'D from constant surface area; β = D/d; redraws by β_n; empirical maximum punch force',
            assumptions: ['Constant sheet thickness (area equality on the mid surface)', 'Flat-bottom cylindrical cup, no flange', 'Draw ratios are user inputs (material dependent)'],
            input,
            result,
            warnings,
        }),
    };
}
