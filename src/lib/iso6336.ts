/**
 * ISO 6336 / DIN 3990 simplified Method B — cylindrical gear rating.
 *
 * Geometry: DIN 3960 / ISO 21771 (transverse mt, αt, operating αwt).
 * Contact: ISO 6336-2 (ZH, ZE, Zε, Zβ).
 * Bending: ISO 6336-3 Method B (YF, YS by the 30° tangent method, Yβ) with virtual teeth zn.
 * Dynamics: ISO 6336-1 Method B (Kv from the resonance ratio, KHα); KHβ is a simplified estimate.
 *
 * Screening engine for industrial design — not a full Method-A certificate.
 */

export function degToRad(deg: number): number {
    return (deg * Math.PI) / 180;
}

export function radToDeg(rad: number): number {
    return (rad * 180) / Math.PI;
}

export function involute(alphaRad: number): number {
    return Math.tan(alphaRad) - alphaRad;
}

/** Newton–Raphson inverse involute inv(α) = tan α − α. */
export function inverseInvolute(invVal: number): number {
    if (invVal <= 1e-16) return 0;
    let a = Math.cbrt(3 * invVal);
    if (!Number.isFinite(a) || a < 0.05) a = 0.3;
    if (a > 1.35) a = 1.0;
    for (let i = 0; i < 16; i++) {
        const ta = Math.tan(a);
        const f = ta - a - invVal;
        const fp = ta * ta;
        if (Math.abs(fp) < 1e-18) break;
        const next = a - f / fp;
        if (!Number.isFinite(next) || next <= 0.01) break;
        if (Math.abs(next - a) < 1e-12) return next;
        a = next;
    }
    return a;
}

export interface Iso6336MeshInput {
    mn: number;
    z1: number;
    z2: number;
    b: number;
    alphaNDeg?: number;
    betaDeg?: number;
    x1?: number;
    x2?: number;
    torqueNm: number;
    rpmPinion: number;
    applicationFactor?: number;
    qualityGrade?: number;
    internal?: boolean;
    E1GPa?: number;
    E2GPa?: number;
    nu1?: number;
    nu2?: number;
    sigmaHlim?: number;
    sigmaHlim1?: number;
    sigmaHlim2?: number;
    sigmaFlim1?: number;
    sigmaFlim2?: number;
    targetSH?: number;
    targetSF?: number;
}

export interface Iso6336MeshResult {
    valid: boolean;
    validationErrors?: string[];
    verificationLevel: 'screening';
    methodScope: string;
    detailedVerificationRequired: boolean;
    targetMet: boolean;
    targetSH: number;
    targetSF: number;
    mn: number;
    mt: number;
    betaDeg: number;
    alphaNDeg: number;
    alphaTDeg: number;
    alphaWtDeg: number;
    z1: number;
    z2: number;
    u: number;
    internal: boolean;
    d1: number;
    d2: number;
    da1: number;
    da2: number;
    df1: number;
    df2: number;
    db1: number;
    db2: number;
    aStandard: number;
    aWorking: number;
    y: number;
    kAddendum: number;
    epsilonAlpha: number;
    epsilonBeta: number;
    epsilonGamma: number;
    zn1: number;
    zn2: number;
    pitchVelocity: number;
    Ft: number;
    Fr: number;
    Fa: number;
    Fn: number;
    Ka: number;
    Kv: number;
    KHbeta: number;
    KFbeta: number;
    KHalpha: number;
    KFalpha: number;
    ZH: number;
    ZE: number;
    Zeps: number;
    Zbeta: number;
    YF1: number;
    YF2: number;
    YS1: number;
    YS2: number;
    Ybeta: number;
    sigmaH: number;
    sigmaF1: number;
    sigmaF2: number;
    SH: number;
    SH1: number;
    SH2: number;
    SF1: number;
    SF2: number;
    status: 'safe' | 'marginal' | 'unsafe' | 'invalid' | 'out_of_scope';
    criticalFactor: string;
    /** ISO 6336-1 Method B resonance ratio N = n1/nE1 and regime (absent for invalid input). */
    resonanceRatioN?: number;
    kvRegime?: KvMethodBResult['regime'];
    /** Notch parameter qs of pinion and gear (YS equation stated for 1 ≤ qs < 8). */
    qs1?: number;
    qs2?: number;
}

const STEEL_E_GPA = 206;

/**
 * Which method each factor uses (shown in reports and the UI).
 * Scientific: implemented from the ISO 6336 equations, values reproduce published charts where noted,
 * but the equations were not proof-read against the printed standard. Heuristic: simplified estimate.
 */
export const ISO6336_FACTOR_METHODS = {
    ZH: 'ISO 6336-2 §6.1 (Normative formula)',
    ZE: 'ISO 6336-2 (Normative formula)',
    Zeps: 'ISO 6336-2 (Normative formula)',
    Zbeta: 'ISO 6336-2 1/sqrt(cos β) (Normative formula)',
    Kv: 'ISO 6336-1 Method B, resonance ratio N; fpb, ffα from ISO 1328-1 grade (Scientific, unverified)',
    KHalpha: 'ISO 6336-1 Method B (Scientific, unverified)',
    KHbeta: 'Simplified b/d estimate, not ISO 6336-1 Method C (Heuristic)',
    KFbeta: 'KHβ^NF, ISO 6336-1 exponent on the heuristic KHβ (Heuristic)',
    YF: 'ISO 6336-3 Method B, 30° tangent (Scientific, matches YFa chart values); internal ring approximated (Heuristic)',
    YS: 'ISO 6336-3 (1.2 + 0.13L)·qs^(1/(1.21 + 2.3/L)) (Scientific)',
    Ybeta: 'ISO 6336-3 (Normative formula)',
} as const;

export const ISO6336_METHOD_SCOPE =
    'ISO 6336-2 ZH/ZE/Zε/Zβ; ISO 6336-1 Method B Kv and KHα; ISO 6336-3 Method B YF/YS (30° tangent); KHβ simplified estimate (Heuristic). Screening, not a certified ISO 6336 rating.';
const STEEL_NU = 0.3;

/**
 * HEURISTIC speed polynomial for the dynamic factor, kept only for callers that know nothing
 * but pitch-line speed and grade (e.g. `gearStrength.ts`). NOT ISO 6336-1; the coefficients are
 * not from the standard (solver audit, AUDIT_SOLVERS.md). The mesh rating uses `iso6336KvMethodB`.
 */
export function iso6336DynamicFactor(vMps: number, qualityGrade = 6): number {
    const Q = Math.max(5, Math.min(12, qualityGrade));
    let Cv1: number;
    let Cv2: number;
    if (Q <= 5) {
        Cv1 = 0.22;
        Cv2 = 0.0002;
    } else if (Q === 6) {
        Cv1 = 0.32;
        Cv2 = 0.0004;
    } else if (Q === 7) {
        Cv1 = 0.43;
        Cv2 = 0.0006;
    } else if (Q === 8) {
        Cv1 = 0.55;
        Cv2 = 0.001;
    } else {
        Cv1 = 0.7;
        Cv2 = 0.0016;
    }
    const kv = 1 + Cv1 * (Math.max(0, vMps) / 20) + Cv2 * vMps * vMps;
    return Math.min(1.9, Math.max(1.0, kv));
}

/**
 * ISO 1328-1:1995 single pitch deviation fpt and profile form deviation ffα (µm) for grade Q:
 * grade-5 formulas fpt = 0.3(mn + 0.4√d) + 4, ffα = 2.5√mn + 0.17√d + 0.5, scaled by 2^((Q−5)/2).
 * The standard's rounding rules are not applied.
 * Scientific tier; formulas recalled, not proof-read against the printed standard.
 */
export function iso1328Deviations(mn: number, d: number, Q: number): { fpt: number; ffa: number } {
    const s = Math.pow(2, (Q - 5) / 2);
    return {
        fpt: (0.3 * (mn + 0.4 * Math.sqrt(d)) + 4) * s,
        ffa: (2.5 * Math.sqrt(mn) + 0.17 * Math.sqrt(d) + 0.5) * s,
    };
}

/**
 * ISO 6336-1 single stiffness c′ and mesh stiffness cγα (N/(mm·µm)) for solid gears.
 * c′th = 1/q′ (q′ series in zn, x), CM = 0.8, CR = 1, CB = [1 + 0.5(1.2 − hfP/mn)]·[1 − 0.02(20° − αn)],
 * c′ = c′th·CM·CR·CB·cosβ, times (Ft·KA/b / 100)^0.25 when Ft·KA/b < 100 N/mm; cγα = c′(0.75εα + 0.25).
 * Steel/steel; other material pairs would need the ratio E/Est (not applied).
 */
export function iso6336MeshStiffness(p: {
    zn1: number; zn2: number; x1: number; x2: number; betaRad: number; alphaNDeg: number;
    hfPOverMn?: number; epsilonAlpha: number; lineLoadKA: number;
}): { cPrime: number; cGammaAlpha: number } {
    const { zn1, zn2, x1, x2 } = p;
    const inv2 = Number.isFinite(zn2) && zn2 > 0 ? 1 / zn2 : 0;
    const q =
        0.04723 + 0.15551 / zn1 + 0.25791 * inv2 - 0.00635 * x1 - (0.11654 * x1) / zn1
        - 0.00193 * x2 - 0.24188 * x2 * inv2 + 0.00529 * x1 * x1 + 0.00182 * x2 * x2;
    const cth = 1 / q;
    const hfP = p.hfPOverMn ?? 1.25;
    const CB = (1 + 0.5 * (1.2 - hfP)) * (1 - 0.02 * (20 - p.alphaNDeg));
    let cPrime = cth * 0.8 * 1 * CB * Math.cos(p.betaRad);
    if (p.lineLoadKA < 100) cPrime *= Math.pow(Math.max(1e-6, p.lineLoadKA) / 100, 0.25);
    return { cPrime, cGammaAlpha: cPrime * (0.75 * p.epsilonAlpha + 0.25) };
}

/** ISO 6336-1 running-in allowance yα (µm) for through-/case-hardened steel: 160/σHlim·fpb, capped at 12800/σHlim (5 < v ≤ 10 m/s) or 6400/σHlim (v > 10 m/s). */
export function runningInAllowanceSteel(fpb: number, sigmaHlim: number, v: number): number {
    let ya = (160 / sigmaHlim) * fpb;
    if (v > 10) ya = Math.min(ya, 6400 / sigmaHlim);
    else if (v > 5) ya = Math.min(ya, 12800 / sigmaHlim);
    return Math.max(0, ya);
}

export interface KvMethodBResult {
    Kv: number;
    N: number;
    NS: number;
    nE1: number;
    regime: 'subcritical' | 'main_resonance' | 'intermediate' | 'supercritical';
    mred: number;
    Bp: number;
    Bf: number;
    Bk: number;
}

/**
 * ISO 6336-1 Method B dynamic factor.
 *   mred = (π/8)·(dm1/db1)²·dm1² / (1/ρ1 + 1/(ρ2·u²))   (solid gears, kg/mm)
 *   nE1 = 30000/(π·z1)·sqrt(cγα/mred)   (min⁻¹);  N = n1/nE1
 *   NS = 0.85, or 0.5 + 0.35·sqrt(Ft·KA/b / 100) below 100 N/mm
 *   Bp = c′·fpb,eff/(KA·Ft/b), Bf = c′·ff,eff/(KA·Ft/b), Bk = |1 − c′·Ca/(KA·Ft/b)| (Ca = 0 → 1)
 *   N ≤ NS: Kv = N·(Cv1Bp + Cv2Bf + Cv3Bk) + 1;  NS < N ≤ 1.15: Cv1Bp + Cv2Bf + Cv4Bk + 1;
 *   N ≥ 1.5: Cv5Bp + Cv6Bf + Cv7;  1.15 < N < 1.5: linear interpolation.
 * Scientific tier; equations recalled, not checked against an ISO/TR 6336-30 worked example.
 */
export function iso6336KvMethodB(p: {
    z1: number; u: number; rpm1: number; dm1: number; db1: number;
    rho1KgMm3?: number; rho2KgMm3?: number; cPrime: number; cGammaAlpha: number;
    fpbEff: number; ffEff: number; lineLoadKA: number; epsilonGamma: number;
}): KvMethodBResult {
    const rho1 = p.rho1KgMm3 ?? 7.83e-6;
    const rho2 = p.rho2KgMm3 ?? 7.83e-6;
    const mred = ((Math.PI / 8) * (p.dm1 / p.db1) ** 2 * p.dm1 ** 2) / (1 / rho1 + 1 / (rho2 * p.u * p.u));
    const nE1 = (30000 / (Math.PI * p.z1)) * Math.sqrt(p.cGammaAlpha / mred);
    const N = p.rpm1 / nE1;
    const w = Math.max(1e-6, p.lineLoadKA);
    const NS = w < 100 ? 0.5 + 0.35 * Math.sqrt(w / 100) : 0.85;
    const Bp = (p.cPrime * Math.max(0, p.fpbEff)) / w;
    const Bf = (p.cPrime * Math.max(0, p.ffEff)) / w;
    const Bk = 1;
    const eg = p.epsilonGamma;
    const Cv1 = 0.32;
    const Cv2 = eg <= 2 ? 0.34 : 0.57 / (eg - 0.3);
    const Cv3 = eg <= 2 ? 0.23 : 0.096 / (eg - 1.56);
    const Cv4 = eg <= 2 ? 0.9 : (0.57 - 0.05 * eg) / (eg - 1.44);
    const Cv5 = 0.47;
    const Cv6 = eg <= 2 ? 0.47 : 0.12 / (eg - 1.74);
    const Cv7 = eg <= 1.5 ? 0.75 : eg <= 2.5 ? 0.125 * Math.sin(Math.PI * (eg - 2)) + 0.875 : 1.0;
    const kvRes = Cv1 * Bp + Cv2 * Bf + Cv4 * Bk + 1;
    const kvSuper = Cv5 * Bp + Cv6 * Bf + Cv7;
    let Kv: number;
    let regime: KvMethodBResult['regime'];
    if (N <= NS) {
        Kv = N * (Cv1 * Bp + Cv2 * Bf + Cv3 * Bk) + 1;
        regime = 'subcritical';
    } else if (N <= 1.15) {
        Kv = kvRes;
        regime = 'main_resonance';
    } else if (N < 1.5) {
        Kv = kvSuper + ((kvRes - kvSuper) / 0.35) * (1.5 - N);
        regime = 'intermediate';
    } else {
        Kv = kvSuper;
        regime = 'supercritical';
    }
    return { Kv: Math.max(1, Kv), N, NS, nE1, regime, mred, Bp, Bf, Bk };
}

/**
 * ISO 6336-1 Method B transverse load factors.
 * εγ ≤ 2: KHα = (εγ/2)·(0.9 + 0.4·cγα·(fpb − yα)/(FtH/b));
 * εγ > 2: KHα = 0.9 + 0.4·sqrt(2(εγ−1)/εγ)·cγα·(fpb − yα)/(FtH/b).
 * Limits 1 ≤ KHα ≤ εγ/(εα·Zε²), 1 ≤ KFα ≤ εγ/(0.25εα + 0.75). Scientific tier, recalled.
 */
export function iso6336TransverseFactors(p: {
    epsilonGamma: number; epsilonAlpha: number; Zeps: number; cGammaAlpha: number; fpbMinusYa: number; FtHPerB: number;
}): { KHalpha: number; KFalpha: number } {
    const eg = p.epsilonGamma;
    const term = (p.cGammaAlpha * Math.max(0, p.fpbMinusYa)) / Math.max(1e-6, p.FtHPerB);
    const raw = eg <= 2 ? (eg / 2) * (0.9 + 0.4 * term) : 0.9 + 0.4 * Math.sqrt((2 * (eg - 1)) / eg) * term;
    const KHalpha = Math.max(1, Math.min(raw, eg / (p.epsilonAlpha * p.Zeps * p.Zeps)));
    const KFalpha = Math.max(1, Math.min(raw, eg / (0.25 * p.epsilonAlpha + 0.75)));
    return { KHalpha, KFalpha };
}

/** ISO 6336-3 virtual teeth zn ≈ z / (cos² βb · cos β). */
export function virtualTeeth(z: number, betaRad: number, alphaNRad: number): number {
    const sinBetaB = Math.sin(betaRad) * Math.cos(alphaNRad);
    const betaB = Math.asin(Math.max(-1, Math.min(1, sinBetaB)));
    const den = Math.max(0.15, Math.cos(betaB) ** 2 * Math.cos(betaRad));
    return Math.abs(z) / den;
}

export interface ToothRootResult {
    YF: number;
    YS: number;
    /** Normal chord at the 30° tangent points, sFn/mn. */
    sFn: number;
    /** Bending moment arm, hFe/mn. */
    hFe: number;
    /** Root fillet radius at the critical section, ρF/mn. */
    rhoF: number;
    /** Load direction angle αFen (rad). */
    alphaFen: number;
    /** Notch parameter qs = sFn/(2ρF); the YS equation is stated for 1 ≤ qs < 8. */
    qs: number;
}

/**
 * ISO 6336-3 tooth form factor YF and stress correction factor YS for EXTERNAL gears generated by a
 * rack, critical section at the 30° tangents. All lengths in units of mn; no protuberance.
 *   E = π/4 − hfP·tanαn − (1 − sinαn)·ρfP/cosαn;  G = ρfP − hfP + x;  H = 2/zn·(π/2 − E) − π/3
 *   θ = 2G/zn·tanθ − H (iterated from π/6)
 *   sFn = zn·sin(π/3 − θ) + √3·(G/cosθ − ρfP);  ρF = ρfP + 2G²/(cosθ·(zn·cos²θ − 2G))
 *   den (load point) → αen = arccos(dbn/den), γe = (π/2 + 2x·tanαn)/zn + invαn − invαen, αFen = αen − γe
 *   hFe = ½[(cosγe − sinγe·tanαFen)·den − zn·cos(π/3 − θ) − G/cosθ + ρfP]
 *   YF = 6·hFe·cosαFen / (sFn²·cosαn);  YS = (1.2 + 0.13L)·qs^(1/(1.21 + 2.3/L)), L = sFn/hFe, qs = sFn/(2ρF)
 * loadAt 'opstc' = Method B (outer point of single pair contact; uses εαn and the virtual tip diameter);
 * 'tip' = load at the tip (YFa / YSa as in the DIN 3990-3 / ISO 6336-3 charts).
 * Scientific tier: reproduces the published YFa/YSa chart values (audit-iso6336-factors.test.ts);
 * the equations were not proof-read against the printed standard.
 */
export function iso6336ToothRoot(p: {
    zn: number; x?: number; alphaNDeg?: number; hfP?: number; rhoFP?: number;
    loadAt?: 'opstc' | 'tip'; epsilonAlphaN?: number; tipOverPitch?: number;
}): ToothRootResult {
    const zn = Math.max(5, p.zn);
    const x = p.x ?? 0;
    const an = degToRad(p.alphaNDeg ?? 20);
    const hfP = p.hfP ?? 1.25;
    const rhoFP = p.rhoFP ?? 0.38;
    const E = Math.PI / 4 - hfP * Math.tan(an) - ((1 - Math.sin(an)) * rhoFP) / Math.cos(an);
    const G = rhoFP - hfP + x;
    const H = (2 / zn) * (Math.PI / 2 - E) - Math.PI / 3;
    let th = Math.PI / 6;
    for (let i = 0; i < 80; i++) {
        const next = ((2 * G) / zn) * Math.tan(th) - H;
        if (Math.abs(next - th) < 1e-13) { th = next; break; }
        th = next;
    }
    const sFn = zn * Math.sin(Math.PI / 3 - th) + Math.sqrt(3) * (G / Math.cos(th) - rhoFP);
    const rhoF = rhoFP + (2 * G * G) / (Math.cos(th) * (zn * Math.cos(th) ** 2 - 2 * G));
    const dn = zn;
    const dbn = dn * Math.cos(an);
    const dan = dn + (p.tipOverPitch ?? 2 * (1 + x));
    let den = dan;
    if ((p.loadAt ?? 'opstc') === 'opstc') {
        const ean = Math.max(1, p.epsilonAlphaN ?? 1.6);
        const g = Math.sqrt(Math.max(0, (dan / 2) ** 2 - (dbn / 2) ** 2)) - Math.PI * Math.cos(an) * (ean - 1);
        den = 2 * Math.sqrt(g * g + (dbn / 2) ** 2);
    }
    const aen = Math.acos(Math.min(1, dbn / den));
    const ge = (Math.PI / 2 + 2 * x * Math.tan(an)) / zn + involute(an) - involute(aen);
    const alphaFen = aen - ge;
    const hFe = 0.5 * ((Math.cos(ge) - Math.sin(ge) * Math.tan(alphaFen)) * den - zn * Math.cos(Math.PI / 3 - th) - G / Math.cos(th) + rhoFP);
    const YF = (6 * hFe * Math.cos(alphaFen)) / (sFn * sFn * Math.cos(an));
    const L = sFn / hFe;
    const qs = sFn / (2 * rhoF);
    const YS = (1.2 + 0.13 * L) * Math.pow(qs, 1 / (1.21 + 2.3 / L));
    return { YF, YS, sFn, hFe, rhoF, alphaFen, qs };
}

/** Tooth form factor for load at the tip (YFa), ISO 6336-3 30° tangent method; standard rack 20° / 1.25 / 0.38. */
export function toothFormFactorYF(zn: number, x = 0): number {
    return iso6336ToothRoot({ zn, x, loadAt: 'tip' }).YF;
}

/** Stress correction factor for load at the tip (YSa), ISO 6336-3: YS = (1.2 + 0.13L)·qs^(1/(1.21 + 2.3/L)). */
export function stressCorrectionYS(zn: number, x = 0): number {
    return iso6336ToothRoot({ zn, x, loadAt: 'tip' }).YS;
}

export function helixFactorYbeta(epsilonBeta: number, betaDeg: number): number {
    const eb = Math.max(0, Math.min(1, epsilonBeta));
    const yb = 1 - (eb * Math.abs(betaDeg)) / 120;
    return Math.max(0.75, Math.min(1, yb));
}

export function contactRatioFactorZeps(epsilonAlpha: number, epsilonBeta: number): number {
    const ea = Math.max(1.0, Math.min(2.4, epsilonAlpha));
    const eb = Math.max(0, epsilonBeta);
    if (eb < 1e-6) return Math.sqrt((4 - ea) / 3);
    if (eb >= 1) return Math.sqrt(1 / ea);
    return Math.sqrt(((4 - ea) / 3) * (1 - eb) + eb / ea);
}

/** HEURISTIC face load factors — not ISO 6336-1 Method C (Fβy, cγβ). Simplified estimate. */
function faceLoadFactors(b: number, d1: number, mn: number, epsilonBeta: number): { KHbeta: number; KFbeta: number } {
    const bd = d1 > 0 ? b / d1 : 0.5;
    const bm = mn > 0 ? b / (10 * mn) : 1;
    let KHbeta = 1.05 + 0.22 * bd * bd + 0.12 * Math.max(-0.3, bm - 1);
    KHbeta *= 1 - 0.12 * Math.min(1, Math.max(0, epsilonBeta));
    KHbeta = Math.max(1.05, Math.min(1.55, KHbeta));
    const h = 2.25 * Math.max(mn, 0.5);
    const bh = b / h;
    const NF = (bh * bh) / (1 + bh + bh * bh);
    const KFbeta = Math.max(1.02, Math.min(1.5, KHbeta ** Math.max(0.4, Math.min(1, NF))));
    return { KHbeta, KFbeta };
}

export function calculateIso6336Mesh(input: Iso6336MeshInput): Iso6336MeshResult {
    const targetSH = input.targetSH ?? 1.20;
    const targetSF = input.targetSF ?? 1.40;
    const internal = Boolean(input.internal);

    // Strict input validation — never silently clamp non-physical inputs
    const validationErrors: string[] = [];
    if (!Number.isFinite(input.mn) || input.mn <= 0) {
        validationErrors.push('Normal module (mn) must be strictly positive.');
    }
    if (!Number.isFinite(input.z1) || input.z1 < 5 || !Number.isInteger(input.z1)) {
        validationErrors.push('Pinion teeth count (z1) must be an integer >= 5.');
    }
    if (!Number.isFinite(input.z2) || input.z2 < 5 || !Number.isInteger(input.z2)) {
        validationErrors.push('Gear teeth count (z2) must be an integer >= 5.');
    } else if (internal && input.z2 <= input.z1) {
        validationErrors.push('Internal ring gear teeth (z2) must be strictly greater than pinion teeth (z1).');
    }
    if (!Number.isFinite(input.b) || input.b <= 0) {
        validationErrors.push('Face width (b) must be strictly positive.');
    }
    if (!Number.isFinite(input.torqueNm) || input.torqueNm <= 0) {
        validationErrors.push('Operating torque (torqueNm) must be strictly positive for gear stress rating.');
    }
    if (!Number.isFinite(input.rpmPinion) || input.rpmPinion <= 0) {
        validationErrors.push('Pinion speed (rpmPinion) must be strictly positive.');
    }
    if (input.alphaNDeg !== undefined && (!Number.isFinite(input.alphaNDeg) || input.alphaNDeg < 10 || input.alphaNDeg > 35)) {
        validationErrors.push('Normal pressure angle (alphaNDeg) must be between 10° and 35° per ISO 6336-1.');
    }
    if (input.betaDeg !== undefined && (!Number.isFinite(input.betaDeg) || Math.abs(input.betaDeg) > 45)) {
        validationErrors.push('Helix angle (|betaDeg|) exceeds ISO 6336 validity limit of 45°.');
    }

    if (validationErrors.length > 0) {
        return {
            valid: false,
            validationErrors,
            verificationLevel: 'screening',
            methodScope: ISO6336_METHOD_SCOPE,
            detailedVerificationRequired: true,
            targetMet: false,
            targetSH,
            targetSF,
            mn: input.mn || 0,
            mt: 0,
            betaDeg: input.betaDeg ?? 0,
            alphaNDeg: input.alphaNDeg ?? 20,
            alphaTDeg: 0,
            alphaWtDeg: 0,
            z1: input.z1 || 0,
            z2: input.z2 || 0,
            u: 0,
            internal,
            d1: 0, d2: 0, da1: 0, da2: 0, df1: 0, df2: 0, db1: 0, db2: 0,
            aStandard: 0, aWorking: 0, y: 0, kAddendum: 0,
            epsilonAlpha: 0, epsilonBeta: 0, epsilonGamma: 0,
            zn1: 0, zn2: 0, pitchVelocity: 0,
            Ft: 0, Fr: 0, Fa: 0, Fn: 0, Ka: 1, Kv: 1, KHbeta: 1, KFbeta: 1, KHalpha: 1, KFalpha: 1,
            ZH: 0, ZE: 0, Zeps: 0, Zbeta: 0, YF1: 0, YF2: 0, YS1: 0, YS2: 0, Ybeta: 0,
            sigmaH: 0, sigmaF1: 0, sigmaF2: 0,
            SH: 0, SH1: 0, SH2: 0, SF1: 0, SF2: 0,
            status: 'invalid',
            criticalFactor: 'Invalid / Out-of-Scope Geometry or Load'
        };
    }

    const mn = input.mn;
    const z1 = input.z1;
    const z2 = input.z2;
    const b = input.b;
    const alphaNDeg = input.alphaNDeg ?? 20;
    const betaDeg = input.betaDeg ?? 0;
    const x1 = input.x1 ?? 0;
    const x2 = input.x2 ?? 0;
    const Ka = input.applicationFactor ?? 1.25;
    const Q = input.qualityGrade ?? 6;
    const E1 = (input.E1GPa ?? STEEL_E_GPA) * 1000;
    const E2 = (input.E2GPa ?? STEEL_E_GPA) * 1000;
    const nu1 = input.nu1 ?? STEEL_NU;
    const nu2 = input.nu2 ?? STEEL_NU;
    const sigmaHlim1 = input.sigmaHlim1 ?? input.sigmaHlim ?? 1500;
    const sigmaHlim2 = input.sigmaHlim2 ?? input.sigmaHlim ?? 1500;
    const sigmaFlim1 = input.sigmaFlim1 ?? 430;
    const sigmaFlim2 = input.sigmaFlim2 ?? sigmaFlim1;

    const betaRad = degToRad(betaDeg);
    const alphaN = degToRad(alphaNDeg);
    const mt = mn / Math.max(0.15, Math.cos(betaRad));
    const alphaT = Math.atan(Math.tan(alphaN) / Math.max(0.15, Math.cos(betaRad)));

    const d1 = z1 * mt;
    const d2 = z2 * mt;
    const aStandard = internal ? (d2 - d1) / 2 : (d1 + d2) / 2;

    const sumX = internal ? x1 - x2 : x1 + x2;
    const sumZ = internal ? Math.max(1, z2 - z1) : z1 + z2;
    const invAlphaWt = involute(alphaT) + (2 * Math.tan(alphaN) * sumX) / sumZ;
    const alphaWt = Math.abs(sumX) < 1e-9 ? alphaT : inverseInvolute(Math.max(0, invAlphaWt));
    const aWorking =
        Math.abs(sumX) < 1e-9
            ? aStandard
            : aStandard * Math.cos(alphaT) / Math.max(0.05, Math.cos(alphaWt));

    const cStar = 0.25;
    const y = Math.abs(sumX) < 1e-9 ? 0 : (aWorking - aStandard) / mn;
    const kAddendum = internal ? 0 : Math.max(0, sumX - y);

    const da1 = d1 + 2 * mn * (1 + x1 - kAddendum);
    const da2 = internal ? d2 - 2 * mn * (1 - x2) : d2 + 2 * mn * (1 + x2 - kAddendum);
    const df1 = d1 - 2 * mn * (1 + cStar - x1);
    const df2 = internal ? d2 + 2 * mn * (1 + cStar + x2) : d2 - 2 * mn * (1 + cStar - x2);

    const db1 = d1 * Math.cos(alphaT);
    const db2 = d2 * Math.cos(alphaT);
    const ra1 = da1 / 2;
    const ra2 = da2 / 2;
    const rb1 = db1 / 2;
    const rb2 = db2 / 2;

    const g1 = Math.sqrt(Math.max(0, ra1 * ra1 - rb1 * rb1));
    const g2 = Math.sqrt(Math.max(0, ra2 * ra2 - rb2 * rb2));
    const gAlpha = internal
        ? g1 - g2 + aWorking * Math.sin(alphaWt)
        : g1 + g2 - aWorking * Math.sin(alphaWt);
    const pbt = Math.PI * mt * Math.cos(alphaT);
    const epsilonAlpha = pbt > 1e-9 ? Math.max(0.2, gAlpha / pbt) : 1.2;
    const epsilonBeta = Math.abs(betaDeg) > 0.05 ? (b * Math.sin(Math.abs(betaRad))) / (Math.PI * mn) : 0;
    const epsilonGamma = epsilonAlpha + epsilonBeta;

    const zn1 = virtualTeeth(z1, betaRad, alphaN);
    const zn2 = virtualTeeth(z2, betaRad, alphaN);

    const rpm = Math.max(1e-6, input.rpmPinion);
    const pitchVelocity = (Math.PI * d1 * rpm) / 60000;
    const torqueNm = input.torqueNm;
    const Ft = d1 > 0 ? (2000 * Math.abs(torqueNm)) / d1 : 0;
    const Fr = Ft * Math.tan(alphaT);
    const Fa = Ft * Math.tan(betaRad);
    const Fn = Math.sqrt(Ft * Ft + Fr * Fr + Fa * Fa);

    // ISO 6336-1 Method B dynamic and transverse factors (Scientific tier, see iso6336KvMethodB).
    const lineLoadKA = (Ft * Ka) / b;
    const zn2Stiff = internal ? Number.POSITIVE_INFINITY : zn2;
    const { cPrime: cPrimeSteel, cGammaAlpha: cGammaSteel } = iso6336MeshStiffness({
        zn1, zn2: zn2Stiff, x1, x2: internal ? 0 : x2, betaRad, alphaNDeg, epsilonAlpha, lineLoadKA,
    });
    // Other material pairs: stiffness scaled by Eeq/Est, Eeq = 2·E1·E2/(E1 + E2), Est = 206 GPa.
    const eRatio = (2 * E1 * E2) / (E1 + E2) / (STEEL_E_GPA * 1000);
    const cPrime = cPrimeSteel * eRatio;
    const cGammaAlpha = cGammaSteel * eRatio;
    const { fpt, ffa } = iso1328Deviations(mn, d1, Q);
    const fpb = fpt * Math.cos(alphaT);
    const yAlpha = runningInAllowanceSteel(fpb, Math.min(sigmaHlim1, sigmaHlim2), pitchVelocity);
    const dm1 = (da1 + df1) / 2;
    const kvB = iso6336KvMethodB({
        z1, u: z2 / z1, rpm1: rpm, dm1, db1,
        cPrime, cGammaAlpha,
        fpbEff: fpb - yAlpha, ffEff: ffa - yAlpha,
        lineLoadKA, epsilonGamma,
    });
    const Kv = kvB.Kv;
    const { KHbeta, KFbeta } = faceLoadFactors(b, d1, mn, epsilonBeta);

    const Ered = 2 / ((1 - nu1 * nu1) / E1 + (1 - nu2 * nu2) / E2);
    const ZE = Math.sqrt(Ered / (2 * Math.PI));

    const sinBetaB = Math.sin(betaRad) * Math.cos(alphaN);
    const betaB = Math.asin(Math.max(-1, Math.min(1, sinBetaB)));
    // ISO 6336-2:2019 §6.1: ZH = sqrt(2·cosβb·cosαwt / (cos²αt·sinαwt)) (cosαwt was missing — audit fix).
    const ZH = Math.sqrt(
        (2 * Math.cos(betaB) * Math.cos(alphaWt)) /
            Math.max(0.05, Math.cos(alphaT) ** 2 * Math.sin(Math.max(0.05, alphaWt))),
    );
    const Zeps = contactRatioFactorZeps(epsilonAlpha, epsilonBeta);
    const { KHalpha, KFalpha } = iso6336TransverseFactors({
        epsilonGamma, epsilonAlpha, Zeps, cGammaAlpha,
        fpbMinusYa: fpb - yAlpha, FtHPerB: (Ft * Ka * Kv * KHbeta) / b,
    });
    // ISO 6336-2:2006/2019 §9: Zβ = 1/sqrt(cos β) (previously DIN 3990 form sqrt(cos βb) — audit fix).
    const Zbeta = 1 / Math.sqrt(Math.max(0.5, Math.cos(betaRad)));

    const u = z2 / z1;
    const curvature = internal ? Math.max(0.05, (u - 1) / u) : (u + 1) / u;
    const FtH = Ft * Ka * Kv * KHbeta * KHalpha;
    const sigmaH =
        ZH * ZE * Zeps * Zbeta * Math.sqrt(Math.max(0, (FtH * curvature) / Math.max(1e-6, d1 * b)));

    // ISO 6336-3 Method B: load at the outer point of single pair contact, 30° tangent section.
    const epsilonAlphaN = epsilonAlpha / Math.cos(betaB) ** 2;
    const root1 = iso6336ToothRoot({ zn: zn1, x: x1, alphaNDeg, loadAt: 'opstc', epsilonAlphaN, tipOverPitch: (da1 - d1) / mn });
    // Internal ring: ISO 6336-3 uses a 60° tangent and a rack-like virtual gear; not implemented —
    // the external 30° tangent formula with load at the tip is used as an approximation (Heuristic).
    const root2 = internal
        ? iso6336ToothRoot({ zn: zn2, x: -x2, alphaNDeg, loadAt: 'tip' })
        : iso6336ToothRoot({ zn: zn2, x: x2, alphaNDeg, loadAt: 'opstc', epsilonAlphaN, tipOverPitch: (da2 - d2) / mn });
    const YF1 = root1.YF;
    const YF2 = root2.YF;
    const YS1 = root1.YS;
    const YS2 = root2.YS;
    const Ybeta = helixFactorYbeta(epsilonBeta, betaDeg);
    const FtF = Ft * Ka * Kv * KFbeta * KFalpha;
    const sigmaF1 = (FtF * YF1 * YS1 * Ybeta) / (b * mn);
    const sigmaF2 = (FtF * YF2 * YS2 * Ybeta) / (b * mn);

    const SH1 = sigmaH > 1e-6 ? sigmaHlim1 / sigmaH : 0;
    const SH2 = sigmaH > 1e-6 ? sigmaHlim2 / sigmaH : 0;
    const SH = Math.min(SH1, SH2);
    const SF1 = sigmaF1 > 1e-6 ? sigmaFlim1 / sigmaF1 : 0;
    const SF2 = sigmaF2 > 1e-6 ? sigmaFlim2 / sigmaF2 : 0;

    const targetMet = SH1 >= targetSH && SH2 >= targetSH && SF1 >= targetSF && SF2 >= targetSF;
    let status: Iso6336MeshResult['status'];
    if (epsilonAlpha < 1.0) {
        status = 'out_of_scope';
    } else if (targetMet) {
        status = 'safe';
    } else if (SH1 >= 1.0 && SH2 >= 1.0 && SF1 >= 1.0 && SF2 >= 1.0) {
        status = 'marginal';
    } else {
        status = 'unsafe';
    }

    let criticalFactor = 'Bending (pinion)';
    if (SH <= SF1 && SH <= SF2) {
        criticalFactor = SH1 <= SH2 ? 'Pitting (pinion contact)' : 'Pitting (gear contact)';
    } else if (SF2 < SF1) {
        criticalFactor = 'Bending (gear)';
    }

    return {
        valid: true,
        verificationLevel: 'screening',
        methodScope: ISO6336_METHOD_SCOPE,
        detailedVerificationRequired: true,
        targetMet,
        targetSH,
        targetSF,
        mn,
        mt,
        betaDeg,
        alphaNDeg,
        alphaTDeg: radToDeg(alphaT),
        alphaWtDeg: radToDeg(alphaWt),
        z1,
        z2,
        u,
        internal,
        d1,
        d2,
        da1,
        da2,
        df1,
        df2,
        db1,
        db2,
        aStandard,
        aWorking,
        y,
        kAddendum,
        epsilonAlpha,
        epsilonBeta,
        epsilonGamma,
        zn1,
        zn2,
        pitchVelocity,
        Ft,
        Fr,
        Fa,
        Fn,
        Ka,
        Kv,
        KHbeta,
        KFbeta,
        KHalpha,
        KFalpha,
        ZH,
        ZE,
        Zeps,
        Zbeta,
        YF1,
        YF2,
        YS1,
        YS2,
        Ybeta,
        sigmaH,
        sigmaF1,
        sigmaF2,
        SH,
        SH1,
        SH2,
        SF1,
        SF2,
        status,
        criticalFactor,
        resonanceRatioN: kvB.N,
        kvRegime: kvB.regime,
        qs1: root1.qs,
        qs2: root2.qs,
    };
}

export function elasticConstantsForGearMaterial(name: string): { E: number; nu: number } {
    const n = name.toLowerCase();
    if (n.includes('pom') || n.includes('nylon') || n.includes('plastic') || n.includes('pa66') || n.includes('delrin')) {
        return { E: 3.1, nu: 0.38 };
    }
    if (n.includes('gg25') || n.includes('cast iron') || n.includes('grey')) {
        return { E: 110, nu: 0.26 };
    }
    if (n.includes('ggg') || n.includes('nodular')) {
        return { E: 170, nu: 0.28 };
    }
    if (n.includes('bronze') || n.includes('cusn')) {
        return { E: 113, nu: 0.34 };
    }
    return { E: 206, nu: 0.3 };
}
