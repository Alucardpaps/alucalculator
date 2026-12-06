/**
 * Flow nodes that wrap the app's existing pure engines (no re-derived formulas).
 *
 *  - mech-vdi2230-preload   → computeBoltAssembly      (src/lib/fastener/sharedEngine.ts)   VDI 2230-1:2015
 *  - mech-din743-shaft      → din743Check              (src/modules/mechanical/ShaftDesign/din743.ts) DIN 743:2012
 *  - mech-iso281-bearing    → analyzeBearingLife        (src/lib/mechanical/bearingLifeEngine.ts) ISO 281:2007
 *  - mech-iso286-fit        → calculateFitFromString    (src/lib/engine/iso286.ts)            ISO 286-1/-2:2010
 *  - mech-en13906-spring    → calculateHelicalSpring    (src/data/mechanical/springStandards.ts) EN 13906-1
 *  - mech-shaft-reactions   → rigid-body statics of a two-bearing shaft (Scientific tier)
 *
 * Unit handling is explicit and local to each node (e.g. the bearing engine works in kN,
 * the port is N — the ×1000 factor is written here, never implied by a wire).
 *
 * Layer: flow/nodes (no React / DOM).
 */

import type { EngineeringNodeSchema, ValidationResult } from '../../types/core';
import { computeBoltAssembly, CLAMPED_MATERIALS } from '@/lib/fastener/sharedEngine';
import { din743Check, type NotchKind, type SteelClass } from '@/modules/mechanical/ShaftDesign/din743';
import { analyzeBearingLife } from '@/lib/mechanical/bearingLifeEngine';
import { findBearing } from '@/data/skfBearings';
import { calculateFitFromString } from '@/lib/engine/iso286';
import { calculateHelicalSpring, SPRING_MATERIALS, type SpringEndType } from '@/data/mechanical/springStandards';

const ok = (errors: string[], warnings: string[] = []): ValidationResult => ({ valid: errors.length === 0, errors, warnings });
const num = (v: unknown, fallback = NaN) => {
    const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
    return Number.isFinite(n) ? n : fallback;
};
const r = (v: number, digits = 4) => (Number.isFinite(v) ? Number(v.toPrecision(digits + 2)) : v);

// ─────────────────────────────────────────────────────────────
// VDI 2230 — bolt assembly preload & tightening torque
// ─────────────────────────────────────────────────────────────

const METRIC_SIZES = ['M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M14', 'M16', 'M20', 'M24', 'M27', 'M30', 'M36'];

export const Vdi2230PreloadNode: EngineeringNodeSchema = {
    id: 'mech-vdi2230-preload',
    version: '1.0.0',
    title: 'Bolt Preload & Torque (VDI 2230)',
    description: 'Assembly preload FM, tightening torque MA and assembly stress σred of a metric bolt, using the site bolt solver.',
    category: 'mechanical',
    deterministic: true,
    isoStandard: 'VDI 2230-1:2015',
    tier: 'normative',
    source: 'VDI 2230-1:2015 §5.4.3 (FM,zul, MA), §5.5.1 (σred,M); ISO 898-1 (Rp0.2); ISO 965 thread geometry',
    formula: 'FM,max = ν·Rp0.2·As · MA = K·FM·d, K = K1+K2+K3 · σred = √(σM² + 3·τM²) · FM,min = FM,max/αA',
    keyOutput: 'MA',
    inputs: [
        { id: 'size', label: 'Thread size', type: 'string', required: true, defaultValue: 'M12', options: METRIC_SIZES },
        { id: 'grade', label: 'Property class', type: 'string', required: true, defaultValue: '8.8', options: ['8.8', '10.9', '12.9'] },
        { id: 'mu_thread', label: 'Thread friction μG', type: 'ratio', required: true, defaultValue: 0.12, min: 0.04, max: 0.3 },
        { id: 'mu_head', label: 'Head friction μK', type: 'ratio', required: true, defaultValue: 0.12, min: 0.04, max: 0.3 },
        { id: 'utilization', label: 'Yield utilisation ν', type: 'ratio', required: true, defaultValue: 0.9, min: 0.1, max: 1, hint: 'Share of Rp0.2 used at assembly (VDI 2230 recommends 0.9).' },
        { id: 'alpha_A', label: 'Tightening factor αA', type: 'ratio', required: true, defaultValue: 1.6, min: 1, max: 4, hint: 'VDI 2230 Table A8: 1.6 torque wrench, 1.2 angle-controlled.' },
        { id: 'clamped', label: 'Clamped material', type: 'string', defaultValue: 'steel_s235', options: CLAMPED_MATERIALS.map((m) => m.id) },
        { id: 'use_proof', label: 'Base on proof stress Sp (not Rp0.2)', type: 'boolean', defaultValue: false, hint: 'The /bolt-torque page offers proof-stress based preload; VDI 2230 FM,zul uses Rp0.2.' },
        { id: 'length', label: 'Bolt length', type: 'length_mm', required: false, min: 1 },
    ],
    outputs: [
        { id: 'MA', label: 'Tightening torque MA', type: 'torque_nm' },
        { id: 'FM_max', label: 'Preload FM,max', type: 'force_n' },
        { id: 'FM_min', label: 'Preload FM,min', type: 'force_n' },
        { id: 'sigma_red', label: 'Assembly stress σred,M', type: 'stress_mpa' },
        { id: 'Rp02', label: 'Yield Rp0.2', type: 'yield_strength_mpa' },
        { id: 'As', label: 'Stress area As', type: 'area_mm2' },
        { id: 'd', label: 'Nominal Ø d', type: 'diameter_mm' },
        { id: 'S_surface', label: 'Surface pressure safety', type: 'safety_factor' },
        { id: 'S_strip', label: 'Thread stripping safety', type: 'safety_factor' },
        { id: 'report_payload', label: 'Report Payload', type: 'json' },
    ],
    validate: (i: any) => {
        const e: string[] = [];
        if (!METRIC_SIZES.includes(String(i.size))) e.push(`Port 'size': '${i.size}' is not a supported metric coarse size.`);
        if (!(num(i.mu_thread) > 0)) e.push("Port 'mu_thread': friction must be > 0.");
        if (!(num(i.mu_head) > 0)) e.push("Port 'mu_head': friction must be > 0.");
        const u = num(i.utilization);
        if (!(u > 0 && u <= 1)) e.push("Port 'utilization': must be in (0, 1].");
        if (!(num(i.alpha_A) >= 1)) e.push("Port 'alpha_A': tightening factor must be ≥ 1.");
        return ok(e);
    },
    compute: (i: any) => {
        const res = computeBoltAssembly({
            threadStandard: 'Metric Coarse',
            size: String(i.size),
            grade: String(i.grade),
            muThread: num(i.mu_thread),
            muHead: num(i.mu_head),
            yieldUtilization: num(i.utilization) * 100, // engine takes percent
            useProofStress: i.use_proof === true, // VDI 2230 FM,zul uses Rp0.2 unless asked
            alphaA: num(i.alpha_A, 1.6),
            clampedMaterialId: String(i.clamped ?? 'steel_s235'),
            ...(num(i.length) > 0 ? { length: num(i.length) } : {}),
        });
        return {
            MA: r(res.MA),
            FM_max: r(res.Fm_max * 1000),
            FM_min: r(res.FM_min_kN * 1000),
            sigma_red: r(res.sigmaEq),
            Rp02: r(res.Sy),
            As: r(res.As),
            d: r(res.d_nom),
            S_surface: r(res.surfaceSafety),
            S_strip: r(res.strippingSafety),
            report_payload: { warnings: res.warnings, K: res.K, M_G: res.M_G, M_K: res.M_K, grade: res.grade },
        };
    },
};

// ─────────────────────────────────────────────────────────────
// DIN 743 — shaft fatigue & static safety at one section
// ─────────────────────────────────────────────────────────────

const NOTCHES = ['none', 'shoulder', 'groove', 'keyway', 'press-fit'] as const;
const STEEL_CLASSES: SteelClass[] = ['quenched-tempered', 'case-hardening', 'structural'];

export const Din743ShaftNode: EngineeringNodeSchema = {
    id: 'mech-din743-shaft',
    version: '1.0.0',
    title: 'Shaft Safety (DIN 743)',
    description: 'Static (SF) and fatigue (SD) safety of a rotating shaft section under bending + torsion, with notch effect.',
    category: 'mechanical',
    deterministic: true,
    isoStandard: 'DIN 743:2012',
    tier: 'normative',
    source: 'DIN 743-1 §6 (load case 1), §7; DIN 743-2 (K1, K2, KF, βσ); DIN 743-3 (σbW = 0.5·Rm, τtW = 0.3·Rm)',
    formula: 'σb = 32·Mb/(π·d³) · τt = 16·T/(π·d³) · SD = 1/√((σba/σbADK)² + (τta/τtADK)²) · SF = 1/√((σb/σbFK)² + (τt/τtFK)²)',
    keyOutput: 'S_D',
    check: { outputId: 'S_D', mode: 'min', pass: 1.5, warn: 1.2, passFromInput: 'S_min' },
    inputs: [
        { id: 'Mb', label: 'Bending moment Mb', type: 'torque_nm', required: true, defaultValue: 120, min: 0 },
        { id: 'T', label: 'Torque T', type: 'torque_nm', required: true, defaultValue: 200, min: 0 },
        { id: 'd', label: 'Shaft Ø d', type: 'diameter_mm', required: true, defaultValue: 35, min: 3, max: 500 },
        { id: 'Rm', label: 'Tensile strength Rm', type: 'stress_mpa', required: true, defaultValue: 700, min: 200, max: 2000 },
        { id: 'Re', label: 'Yield Re', type: 'yield_strength_mpa', required: true, defaultValue: 490, min: 100, max: 1800 },
        { id: 'steel_class', label: 'Steel class', type: 'string', defaultValue: 'quenched-tempered', options: STEEL_CLASSES },
        { id: 'notch', label: 'Notch', type: 'string', defaultValue: 'shoulder', options: [...NOTCHES] },
        { id: 'D_d', label: 'Shoulder ratio D/d', type: 'ratio', defaultValue: 1.25, min: 1.01, max: 3, hint: 'Larger shoulder diameter as a multiple of d (notch = shoulder); keeps geometry similar while sizing d.' },
        { id: 'r_notch', label: 'Notch radius r', type: 'length_mm', defaultValue: 1.6, min: 0.1 },
        { id: 't_groove', label: 'Groove depth t', type: 'length_mm', defaultValue: 0.3, hint: 'Relief-groove depth (notch = groove).' },
        { id: 'Rz', label: 'Roughness Rz', type: 'roughness_um', defaultValue: 6.3, min: 0.4, max: 100 },
        { id: 'torsion_alt', label: 'Alternating torque share', type: 'ratio', defaultValue: 0, min: 0, max: 1 },
        { id: 'S_min', label: 'Required S_D', type: 'safety_factor', defaultValue: 1.5, min: 1 },
    ],
    outputs: [
        { id: 'S_D', label: 'Fatigue safety S_D', type: 'safety_factor' },
        { id: 'S_F', label: 'Static safety S_F', type: 'safety_factor' },
        { id: 'sigma_b', label: 'Bending stress σb', type: 'stress_mpa' },
        { id: 'tau_t', label: 'Torsion stress τt', type: 'stress_mpa' },
        { id: 'beta_sigma', label: 'Notch factor βσ', type: 'ratio' },
        { id: 'K_sigma', label: 'Total factor Kσ', type: 'ratio' },
        { id: 'report_payload', label: 'Report Payload', type: 'json' },
    ],
    validate: (i: any) => {
        const e: string[] = [];
        const w: string[] = [];
        if (!(num(i.d) > 0)) e.push("Port 'd': shaft diameter must be > 0 mm.");
        if (!(num(i.Rm) > 0)) e.push("Port 'Rm': tensile strength must be > 0 MPa.");
        if (!(num(i.Re) > 0)) e.push("Port 'Re': yield strength must be > 0 MPa.");
        if (num(i.Re) >= num(i.Rm)) e.push("Port 'Re': yield must be below Rm.");
        if (num(i.Mb) < 0 || num(i.T) < 0) e.push("Ports 'Mb'/'T': use magnitudes (≥ 0).");
        if (i.notch === 'shoulder' && !(num(i.D_d) > 1)) e.push("Port 'D_d': shoulder ratio D/d must be > 1.");
        if (i.notch && !NOTCHES.includes(i.notch)) e.push(`Port 'notch': '${i.notch}' not supported.`);
        if (num(i.d) > 500) w.push('d > 500 mm is beyond the DIN 743-2 size-factor curves.');
        return ok(e, w);
    },
    compute: (i: any) => {
        const d = num(i.d);
        const Mb = num(i.Mb, 0) * 1000; // N·mm
        const T = num(i.T, 0) * 1000;
        const sigmaB = (32 * Mb) / (Math.PI * d ** 3);
        const tau = (16 * T) / (Math.PI * d ** 3);
        const kind = (i.notch ?? 'none') as (typeof NOTCHES)[number];
        const notch: NotchKind =
            kind === 'shoulder' ? { kind, D: num(i.D_d, 1.25) * d, d, r: num(i.r_notch, 1) }
                : kind === 'groove' ? { kind, d, t: num(i.t_groove, 0.3), r: num(i.r_notch, 0.6) }
                    : kind === 'keyway' ? { kind, d }
                        : kind === 'press-fit' ? { kind, d }
                            : { kind: 'none' };
        const res = din743Check(
            { sigmaB, tau, d, notch, Rz: num(i.Rz, 6.3), torsionAlt: num(i.torsion_alt, 0) },
            { Rm: num(i.Rm), Re: num(i.Re), steelClass: (STEEL_CLASSES.includes(i.steel_class) ? i.steel_class : 'quenched-tempered') as SteelClass },
        );
        return {
            S_D: r(res.SD),
            S_F: r(res.SF),
            sigma_b: r(sigmaB),
            tau_t: r(tau),
            beta_sigma: r(res.betaS),
            K_sigma: r(res.Ks),
            report_payload: { tier: res.tier, sigmaBWK: res.sigmaBWK, sigmaBADK: res.sigmaBADK, Kt: res.Kt, betaT: res.betaT },
        };
    },
};

// ─────────────────────────────────────────────────────────────
// ISO 281 — rolling bearing life from the catalogue
// ─────────────────────────────────────────────────────────────

export const Iso281BearingNode: EngineeringNodeSchema = {
    id: 'mech-iso281-bearing',
    version: '1.0.0',
    title: 'Bearing Life (ISO 281, catalogue)',
    description: 'Basic L10h and modified rating life Lnm = a1·aISO·L10h of a catalogue bearing (e.g. 6206, 30206).',
    category: 'mechanical',
    deterministic: true,
    isoStandard: 'ISO 281:2007',
    tier: 'normative',
    source: 'ISO 281:2007 §6–7 (L10), §9.2 Table 12 (a1), §9.3 eqs. 15–20 (aISO), Annex B.3 (Cu); catalogue C, C0 from SKF data',
    formula: 'L10 = (C/P)^p, p = 3 ball / 10⁄3 roller · L10h = 10⁶·L10/(60·n) · Lnm = a1·aISO·L10h · s0 = C0/P0',
    keyOutput: 'Lnm',
    check: { outputId: 'Lnm', mode: 'min', pass: 20000, warn: 10000, passFromInput: 'L_req' },
    inputs: [
        { id: 'code', label: 'Bearing designation', type: 'string', required: true, defaultValue: '6206', hint: 'SKF designation, e.g. 6206, 6308, 30206, NU206.' },
        { id: 'Fr', label: 'Radial load Fr', type: 'force_n', required: true, defaultValue: 2000, min: 0 },
        { id: 'Fa', label: 'Axial load Fa', type: 'force_n', defaultValue: 0, min: 0 },
        { id: 'rpm', label: 'Speed n', type: 'rpm', required: true, defaultValue: 1450, min: 1 },
        { id: 'reliability', label: 'Reliability', type: 'reliability_pct', defaultValue: 90, options: ['90', '95', '96', '97', '98', '99'] },
        { id: 'nu', label: 'Oil viscosity ν (0 = skip aISO)', type: 'kinematic_viscosity_mm2_s', defaultValue: 0, min: 0 },
        { id: 'ec', label: 'Contamination ec', type: 'ratio', defaultValue: 0.55, min: 0, max: 1 },
        { id: 'L_req', label: 'Required life', type: 'life_hours', defaultValue: 20000, min: 0 },
    ],
    outputs: [
        { id: 'Lnm', label: 'Modified life Lnm', type: 'life_hours' },
        { id: 'L10h', label: 'Basic life L10h', type: 'life_hours' },
        { id: 'P', label: 'Equivalent load P', type: 'force_n' },
        { id: 's0', label: 'Static safety s0', type: 'safety_factor' },
        { id: 'aISO', label: 'Life factor aISO', type: 'ratio' },
        { id: 'kappa', label: 'Viscosity ratio κ', type: 'ratio' },
        { id: 'C', label: 'Dynamic rating C', type: 'force_n' },
        { id: 'C0', label: 'Static rating C0', type: 'force_n' },
        { id: 'report_payload', label: 'Report Payload', type: 'json' },
    ],
    validate: (i: any) => {
        const e: string[] = [];
        if (!findBearing(String(i.code ?? ''))) e.push(`Port 'code': bearing '${i.code}' not found in the catalogue.`);
        if (!(num(i.Fr) >= 0) || !(num(i.Fa, 0) >= 0)) e.push("Ports 'Fr'/'Fa': loads must be ≥ 0 N.");
        if (num(i.Fr) === 0 && num(i.Fa, 0) === 0) e.push("Ports 'Fr'/'Fa': at least one load must be non-zero.");
        if (!(num(i.rpm) > 0)) e.push("Port 'rpm': speed must be > 0.");
        return ok(e);
    },
    compute: (i: any) => {
        const bearing = findBearing(String(i.code))!;
        const nu = num(i.nu, 0);
        const res = analyzeBearingLife({
            bearing,
            fr: num(i.Fr, 0) / 1000, // engine works in kN
            fa: num(i.Fa, 0) / 1000,
            rpm: num(i.rpm),
            reliability: Math.round(num(i.reliability, 90)),
            baseViscosity: nu > 0 ? nu : undefined,
            contamination: num(i.ec, 0.55),
        });
        return {
            Lnm: r(res.Lna ?? res.L10h),
            L10h: r(res.L10h),
            P: r(res.P * 1000),
            s0: r(res.staticSafety),
            aISO: r(res.aISO ?? 1),
            kappa: res.viscosityRatio !== undefined ? r(res.viscosityRatio) : 0,
            C: r(bearing.C * 1000),
            C0: r(bearing.C0 * 1000),
            report_payload: { bearing: bearing.code, type: bearing.type, status: res.status, warnings: res.warnings ?? [], a1: res.a1 },
        };
    },
};

// ─────────────────────────────────────────────────────────────
// Statics — two-bearing shaft reactions from a gear mesh
// ─────────────────────────────────────────────────────────────

export const ShaftReactionsNode: EngineeringNodeSchema = {
    id: 'mech-shaft-reactions',
    version: '1.0.0',
    title: 'Gear Shaft Bearing Reactions',
    description: 'Support reactions of a simply supported shaft carrying one gear (Ft, Fr, Fa) between bearings A (locating) and B.',
    category: 'mechanical',
    deterministic: true,
    isoStandard: 'Statics',
    tier: 'scientific',
    source: 'Rigid-body equilibrium of a simply supported beam in two planes (Roloff/Matek Maschinenelemente, Ch. 11)',
    formula: 'R_B,r = (Fr·a + Fa·d/2)/L, R_A,r = Fr − R_B,r · R_B,t = Ft·a/L, R_A,t = Ft − R_B,t · R = √(Rr² + Rt²) · M_gear = R_A·a',
    keyOutput: 'R_A',
    inputs: [
        { id: 'Ft', label: 'Tangential Ft', type: 'force_n', required: true, defaultValue: 2000, min: 0 },
        { id: 'Fr', label: 'Radial Fr', type: 'force_n', required: true, defaultValue: 730, min: 0 },
        { id: 'Fa', label: 'Axial Fa', type: 'force_n', defaultValue: 0, min: 0 },
        { id: 'd_gear', label: 'Gear pitch Ø', type: 'diameter_mm', defaultValue: 80, min: 0 },
        { id: 'a', label: 'Gear → bearing A', type: 'length_mm', required: true, defaultValue: 60, min: 0 },
        { id: 'L', label: 'Bearing span A–B', type: 'length_mm', required: true, defaultValue: 120, min: 1 },
    ],
    outputs: [
        { id: 'R_A', label: 'Reaction A (radial)', type: 'force_n' },
        { id: 'R_B', label: 'Reaction B (radial)', type: 'force_n' },
        { id: 'Fa_A', label: 'Axial on A', type: 'force_n' },
        { id: 'M_gear', label: 'Bending at gear', type: 'torque_nm' },
    ],
    validate: (i: any) => {
        const e: string[] = [];
        if (!(num(i.L) > 0)) e.push("Port 'L': bearing span must be > 0 mm.");
        if (!(num(i.a) >= 0 && num(i.a) <= num(i.L))) e.push("Port 'a': gear must sit between the bearings (0 ≤ a ≤ L).");
        return ok(e);
    },
    compute: (i: any) => {
        const Ft = num(i.Ft, 0), Fr = num(i.Fr, 0), Fa = num(i.Fa, 0), d = num(i.d_gear, 0), a = num(i.a), L = num(i.L);
        const RBr = (Fr * a + (Fa * d) / 2) / L;
        const RAr = Fr - RBr;
        const RBt = (Ft * a) / L;
        const RAt = Ft - RBt;
        const RA = Math.hypot(RAr, RAt);
        const RB = Math.hypot(RBr, RBt);
        const Mgear = Math.max(Math.hypot(RAr * a, RAt * a), Math.hypot(RBr * (L - a), RBt * (L - a))) / 1000;
        return { R_A: r(RA), R_B: r(RB), Fa_A: r(Fa), M_gear: r(Mgear) };
    },
};

// ─────────────────────────────────────────────────────────────
// ISO 286 — limits & fits
// ─────────────────────────────────────────────────────────────

export const Iso286FitNode: EngineeringNodeSchema = {
    id: 'mech-iso286-fit',
    version: '1.0.0',
    title: 'Fit (ISO 286)',
    description: 'Limit deviations, clearance / interference and fit type for a hole/shaft designation such as H7/g6.',
    category: 'mechanical',
    deterministic: true,
    isoStandard: 'ISO 286-1/-2:2010',
    tier: 'normative',
    source: 'ISO 286-1:2010 (IT grades, fundamental deviations), ISO 286-2:2010 tables',
    formula: 'Smax = ES − ei · Smin = EI − es (negative = interference)',
    keyOutput: 'max_clearance',
    inputs: [
        { id: 'nominal', label: 'Nominal Ø', type: 'diameter_mm', required: true, defaultValue: 40, min: 1, max: 500 },
        { id: 'fit', label: 'Fit', type: 'string', required: true, defaultValue: 'H7/g6', options: ['H7/g6', 'H7/h6', 'H7/k6', 'H7/n6', 'H7/p6', 'H7/s6', 'H8/f7', 'H9/d9', 'H11/c11'] },
    ],
    outputs: [
        { id: 'max_clearance', label: 'Max clearance', type: 'length_mm' },
        { id: 'min_clearance', label: 'Min clearance', type: 'length_mm' },
        { id: 'fit_type', label: 'Fit type', type: 'string' },
        { id: 'hole_tol', label: 'Hole tolerance', type: 'length_mm' },
        { id: 'shaft_tol', label: 'Shaft tolerance', type: 'length_mm' },
    ],
    validate: (i: any) => {
        const e: string[] = [];
        const w: string[] = [];
        if (!(num(i.nominal) > 0)) e.push("Port 'nominal': diameter must be > 0 mm.");
        if (!/^[A-Za-z]{1,2}\d{1,2}\/[A-Za-z]{1,2}\d{1,2}$/.test(String(i.fit ?? '').replace(/\s+/g, ''))) e.push(`Port 'fit': '${i.fit}' is not a designation like H7/g6.`);
        if (num(i.nominal) > 500) w.push('Nominal > 500 mm is beyond the ISO 286-2 tables in this engine.');
        return ok(e, w);
    },
    compute: (i: any) => {
        const res = calculateFitFromString(num(i.nominal), String(i.fit));
        return {
            max_clearance: res.maxClearance,
            min_clearance: res.minClearance,
            fit_type: res.fitType,
            hole_tol: r(res.holeTol),
            shaft_tol: r(res.shaftTol),
        };
    },
};

// ─────────────────────────────────────────────────────────────
// EN 13906-1 — helical compression spring
// ─────────────────────────────────────────────────────────────

const SPRING_MATERIAL_IDS = Object.keys(SPRING_MATERIALS).filter((k) => k !== 'custom');
const END_TYPES: SpringEndType[] = ['squared_ground', 'squared_unground', 'plain_open'];

export const En13906SpringNode: EngineeringNodeSchema = {
    id: 'mech-en13906-spring',
    version: '1.0.0',
    title: 'Compression Spring (EN 13906-1)',
    description: 'Rate, working lengths, corrected shear stress and static safety of a cylindrical helical compression spring.',
    category: 'mechanical',
    deterministic: true,
    isoStandard: 'EN 13906-1',
    tier: 'normative',
    source: 'EN 13906-1:2013 §5 (rate, k-factor), §9 (permissible stress); EN 10270 wire strength',
    formula: 'R = G·d⁴/(8·D³·n) · τk = k·8·D·F/(π·d³) · SF = τzul/τk2',
    keyOutput: 'SF_static',
    check: { outputId: 'SF_static', mode: 'min', pass: 1.15, warn: 1.0 },
    inputs: [
        { id: 'd', label: 'Wire Ø d', type: 'diameter_mm', required: true, defaultValue: 2, min: 0.1, max: 20 },
        { id: 'Dm', label: 'Mean coil Ø D', type: 'diameter_mm', required: true, defaultValue: 16, min: 1 },
        { id: 'L0', label: 'Free length L0', type: 'length_mm', required: true, defaultValue: 50, min: 1 },
        { id: 'n', label: 'Active coils n', type: 'coil_count', required: true, defaultValue: 8, min: 2, max: 100 },
        { id: 'F1', label: 'Preload F1', type: 'force_n', defaultValue: 20, min: 0 },
        { id: 'F2', label: 'Working load F2', type: 'force_n', required: true, defaultValue: 60, min: 0 },
        { id: 'material', label: 'Wire material', type: 'string', defaultValue: 'en10270-1-dh', options: SPRING_MATERIAL_IDS },
        { id: 'end_type', label: 'Ends', type: 'string', defaultValue: 'squared_ground', options: END_TYPES },
    ],
    outputs: [
        { id: 'SF_static', label: 'Static safety', type: 'safety_factor' },
        { id: 'R', label: 'Spring rate R', type: 'spring_rate_n_mm' },
        { id: 'tau2', label: 'Shear stress τk2', type: 'stress_mpa' },
        { id: 'L2', label: 'Length at F2', type: 'length_mm' },
        { id: 'Lc', label: 'Solid length Lc', type: 'length_mm' },
        { id: 'De', label: 'Outer Ø De', type: 'diameter_mm' },
        { id: 'report_payload', label: 'Report Payload', type: 'json' },
    ],
    validate: (i: any) => {
        const e: string[] = [];
        const w: string[] = [];
        if (!(num(i.d) > 0) || !(num(i.Dm) > num(i.d))) e.push("Ports 'd'/'Dm': need Dm > d > 0.");
        if (!(num(i.n) >= 2)) e.push("Port 'n': at least 2 active coils.");
        if (!(num(i.F2) > num(i.F1, 0))) e.push("Port 'F2': working load must exceed preload F1.");
        const C = num(i.Dm) / num(i.d);
        if (C < 4 || C > 20) w.push(`Spring index D/d = ${C.toFixed(1)} is outside 4…20 (EN 13906-1 §4).`);
        return ok(e, w);
    },
    compute: (i: any) => {
        const res = calculateHelicalSpring({
            springKind: 'compression',
            wireDiameter: num(i.d),
            meanDiameter: num(i.Dm),
            freeLength: num(i.L0),
            activeCoils: num(i.n),
            endType: (END_TYPES.includes(i.end_type) ? i.end_type : 'squared_ground') as SpringEndType,
            appliedForce1: num(i.F1, 0),
            appliedForce2: num(i.F2),
            materialId: SPRING_MATERIAL_IDS.includes(i.material) ? i.material : 'en10270-1-dh',
        });
        return {
            SF_static: r(res.SF_static),
            R: r(res.R),
            tau2: r(res.tau2),
            L2: r(res.L2),
            Lc: r(res.Lc),
            De: r(res.De),
            report_payload: { C: res.C, Rm: res.Rm, tauZul: res.tauZul, SF_solid: res.SF_solid },
        };
    },
};

export const ENGINE_WRAPPER_NODES: EngineeringNodeSchema[] = [
    Vdi2230PreloadNode,
    Din743ShaftNode,
    Iso281BearingNode,
    ShaftReactionsNode,
    Iso286FitNode,
    En13906SpringNode,
];
