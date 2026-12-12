/**
 * Belt installation tension (pre-tension) for open two-pulley drives.
 * Pure math — no React, no DOM.
 *
 * Tier: scientific / manufacturer data (EngineMetadata.methodologyType = 'empirical').
 *
 *  Friction belts (Euler–Eytelwein with centrifugal term)
 *    F0 = Te/2 · (r + 1)/(r − 1) + m·v²          per drive, then split per belt
 *    r  = min( e^{μθ/sinβ} , R180^{θ/180°} )
 *    R180 is the customary design tension ratio at 180° wrap: 5 for V-belts,
 *    4 for V-ribbed belts. It caps the theoretical ratio, which is otherwise
 *    far too optimistic for wedge sections. With R180 = 5 this is algebraically
 *    the familiar 500·(2.5 − Kθ)/Kθ · P/v + m·v² with Kθ = 1.25·(1 − 5^{−θ/180}).
 *
 *  Synchronous belts
 *    F0 = Te/2 + T2 + m·v², slack side T2 = 10–30 % of Te (target 20 %).
 *
 *  Checking on the machine
 *    Span length      Ls = √(C² − ((D − d)/2)²)
 *    Span frequency   f  = √(F/m) / (2·Ls)   ⇔   F = 4·m·Ls²·f²   (taut string)
 *    Deflection test  P  = F/16 at mid-span for a deflection of Ls/64
 *                     (P = 4·F·δ/Ls; belt bending stiffness neglected)
 *
 * Sources: belt mass — Gates 508C Sonic Tension Meter "Belt Mass Constants"
 * (17898-B 10/15); S14M — Misumi catalogue. New-belt allowance — Optibelt
 * installation & maintenance instructions, static strand force tables
 * (initial installation ≈ 1.25–1.4 × operation after running-in).
 */

import type { BeltDriveKind } from '@/data/mechanical/driveTypes';

export const BELT_TENSIONING_METHOD = {
    methodologyType: 'empirical' as const,
    methodologyCitation:
        'Euler–Eytelwein belt friction with centrifugal tension; Gates 508C belt mass constants; Optibelt installation instructions (static strand force)',
};

/** Customary design tension ratio T1/T2 at 180° wrap. Flat belts use Euler only. */
const DESIGN_RATIO_180: Partial<Record<BeltDriveKind, number>> = {
    'classical-v': 5,
    'narrow-v': 5,
    'cogged-v': 5,
    'poly-v': 4,
};

/** Initial tension of a new friction belt relative to the run-in value. */
export const NEW_BELT_FACTOR = 1.3;
/** Upper acceptance limit relative to the required tension (deflection-force practice: 1.0–1.5 × Ts). */
export const MAX_TENSION_FACTOR = 1.5;
/** Synchronous belt slack-side tension as a share of effective tension: min / target / max. */
export const TIMING_SLACK_SHARE = { min: 0.1, target: 0.2, max: 0.3 } as const;

export interface BeltMassEntry {
    /** kg/m per belt (V), per rib (V-ribbed), per mm of width (timing), per 50/100 mm belt (flat). */
    kgPerM: number;
    /** False where no catalogue value was found and a similar section is used. */
    catalogue: boolean;
}

const cat = (gramsPerM: number): BeltMassEntry => ({ kgPerM: gramsPerM / 1000, catalogue: true });
const est = (gramsPerM: number): BeltMassEntry => ({ kgPerM: gramsPerM / 1000, catalogue: false });

export const BELT_MASS: Record<string, BeltMassEntry> = {
    // Flat: ~3 kg/m² assumed (varies widely with ply construction)
    'flat-50': est(150), 'flat-100': est(300),
    // V-belts, g/m per belt
    a: cat(95), b: cat(168), c: cat(275),
    spz: cat(72), spa: cat(115), spb: cat(186), spc: cat(337),
    xpa: cat(87), xpb: cat(156),
    // V-ribbed, g/m per rib
    pj: cat(7), pk: cat(18), pl: cat(29),
    // Synchronous, g/m per mm of width
    mxl: cat(1.3), xl: cat(2.4), l: cat(3.2), h: cat(3.9), xh: cat(11.3), xxh: cat(14.9),
    'htd-3m': cat(2.4), 'htd-5m': cat(3.9), 'htd-8m': cat(6.2), 'htd-14m-std': cat(9.9),
    'htd-14m': est(9.9), 'gold2-14m-55': est(9.9),
    s2m: est(1.4), s3m: est(2.4), s5m: cat(3.9), s8m: cat(5.1), s14m: cat(10),
    't2.5': est(1.5), t5: cat(2.2), t10: cat(4.3), at5: cat(3.2), at10: cat(5.6),
    'd-xl': cat(1.9), 'd-8m': cat(7.2),
};

export interface BeltTensioningInput {
    family: BeltDriveKind;
    profileId: string;
    /** Pitch diameters and actual centre distance, mm. */
    d1: number;
    d2: number;
    C: number;
    /** Effective tension for the whole drive at design power, N. */
    Te: number;
    /** Belt speed, m/s. */
    v: number;
    /** Wrap on the small pulley, rad. */
    wrapRad: number;
    /** Euler ratio e^{μθ/sinβ} for the selected friction (ignored for timing belts). */
    eulerRatio: number;
    /** Installed V-belts, ribs (V-ribbed), or reference widths (flat). */
    elements: number;
    /** Timing belt width, mm. */
    widthMm?: number;
    /** Catalogue mass override in the unit of BeltMassEntry.kgPerM. */
    massOverrideKgM?: number;
    /** Span frequency read on the machine, Hz. */
    measuredHz?: number;
}

export type TensionVerdict = 'not-measured' | 'low' | 'ok' | 'high';

export interface BeltTensioningResult {
    valid: boolean;
    /** Physical belts sharing the load (V-belts run singly; ribbed, flat and timing are one belt). */
    beltCount: number;
    /** Mass of one physical belt, kg/m. */
    massKgM: number;
    massIsCatalogue: boolean;
    designRatio: number;
    spanMm: number;
    /** Static strand force per physical belt, N. */
    F0: number;
    F0New: number;
    Fmin: number;
    Fmax: number;
    /** Target span frequency, Hz. */
    f0: number;
    f0New: number;
    fMin: number;
    fMax: number;
    deflectionMm: number;
    deflectionForce: number;
    deflectionForceNew: number;
    /** Static radial load on each shaft at installation (new belts), all belts, N. */
    shaftLoadStatic: number;
    measuredForce: number;
    verdict: TensionVerdict;
}

/** Straight span between the tangent points of an open drive, mm (0 if impossible). */
export function openSpanLengthMm(d1: number, d2: number, C: number): number {
    const half = (d2 - d1) / 2;
    return Math.sqrt(Math.max(0, C * C - half * half));
}

/** Natural frequency of a taut span, Hz. */
export function spanFrequencyHz(forceN: number, massKgM: number, spanMm: number): number {
    if (forceN <= 0 || massKgM <= 0 || spanMm <= 0) return 0;
    return Math.sqrt(forceN / massKgM) / (2 * (spanMm / 1000));
}

/** Strand force from a measured span frequency, N. */
export function forceFromFrequencyN(hz: number, massKgM: number, spanMm: number): number {
    const Ls = spanMm / 1000;
    return 4 * massKgM * Ls * Ls * hz * hz;
}

export function designTensionRatio(family: BeltDriveKind, wrapRad: number, eulerRatio: number): number {
    const r180 = DESIGN_RATIO_180[family];
    if (r180 == null) return eulerRatio;
    return Math.min(eulerRatio, Math.pow(r180, wrapRad / Math.PI));
}

export function calculateBeltTensioning(input: BeltTensioningInput): BeltTensioningResult {
    const { family, Te, v, wrapRad, d1, d2, C } = input;
    const isTiming = family === 'timing';
    const isSingleVBelts = family === 'classical-v' || family === 'narrow-v' || family === 'cogged-v';
    const elements = Math.max(1, Math.round(input.elements || 1));
    const beltCount = isSingleVBelts ? elements : 1;

    const entry = BELT_MASS[input.profileId];
    const hasOverride = (input.massOverrideKgM ?? 0) > 0;
    const unitMass = hasOverride ? input.massOverrideKgM! : entry?.kgPerM ?? 0;
    const massKgM = isTiming
        ? unitMass * Math.max(0, input.widthMm ?? 0)
        : isSingleVBelts ? unitMass : unitMass * elements;

    const spanMm = openSpanLengthMm(d1, d2, C);
    const designRatio = isTiming ? 0 : designTensionRatio(family, wrapRad, input.eulerRatio);
    const TeBelt = Te / beltCount;
    const Tc = massKgM * v * v;

    // Pulleys overlap when C ≤ (d1 + d2)/2: no drive, so no targets.
    const pulleysClear = C > (d1 + d2) / 2;
    const valid = pulleysClear && spanMm > 0 && Te > 0 && v > 0 && massKgM > 0 && (isTiming || designRatio > 1.001);

    let F0 = 0;
    let F0New = 0;
    let Fmin = 0;
    let Fmax = 0;
    if (valid && isTiming) {
        F0 = TeBelt * (0.5 + TIMING_SLACK_SHARE.target) + Tc;
        F0New = F0;
        Fmin = TeBelt * (0.5 + TIMING_SLACK_SHARE.min) + Tc;
        Fmax = TeBelt * (0.5 + TIMING_SLACK_SHARE.max) + Tc;
    } else if (valid) {
        F0 = (TeBelt / 2) * ((designRatio + 1) / (designRatio - 1)) + Tc;
        F0New = NEW_BELT_FACTOR * F0;
        Fmin = F0;
        Fmax = MAX_TENSION_FACTOR * F0;
    }

    const hz = input.measuredHz ?? 0;
    const measuredForce = valid && hz > 0 ? forceFromFrequencyN(hz, massKgM, spanMm) : 0;
    const verdict: TensionVerdict =
        measuredForce <= 0 ? 'not-measured'
            : measuredForce < Fmin ? 'low'
                : measuredForce > Fmax ? 'high'
                    : 'ok';

    return {
        valid,
        beltCount,
        massKgM,
        massIsCatalogue: hasOverride || (entry?.catalogue ?? false),
        designRatio,
        spanMm,
        F0,
        F0New,
        Fmin,
        Fmax,
        f0: spanFrequencyHz(F0, massKgM, spanMm),
        f0New: spanFrequencyHz(F0New, massKgM, spanMm),
        fMin: spanFrequencyHz(Fmin, massKgM, spanMm),
        fMax: spanFrequencyHz(Fmax, massKgM, spanMm),
        deflectionMm: spanMm / 64,
        deflectionForce: F0 / 16,
        deflectionForceNew: F0New / 16,
        shaftLoadStatic: 2 * beltCount * F0New * Math.sin(wrapRad / 2),
        measuredForce,
        verdict,
    };
}
