/**
 * src/modules/mechanical/LinearMotion/engine.ts
 *
 * Linear motion elements: power (lead) screw, ball screw and linear guide.
 * Pure TypeScript — no React, no window, no document.
 *
 * Methodology (AGENTS.md §6.1):
 *  - Power screw ......... Scientific tier. Budynas & Nisbett, "Shigley's Mechanical
 *                          Engineering Design", 10th ed., §8-2 "The Mechanics of Power
 *                          Screws": Eq. (8-1) raising torque, Eq. (8-2) lowering torque,
 *                          Eq. (8-3) self-locking, Eq. (8-4) efficiency, Eq. (8-5) Acme
 *                          thread-angle correction, Eq. (8-6) collar torque, Eqs. (8-7)
 *                          to (8-11) body and thread stresses. Verified against Example 8-1.
 *  - Ball screw life ..... Normative tier. ISO 3408-5:2006 "Ball screws — Part 5: Static
 *                          and dynamic axial load ratings and operational life", basic
 *                          rating life L10 = (Ca / Fm)^3 x 10^6 revolutions.
 *  - Ball screw torque ... Scientific tier. Energy balance T = F * Ph / (2 * pi * eta)
 *                          (ISO 3408-1:2006 lead Ph; manufacturer catalogues, e.g. THK
 *                          General Catalog, Ball Screw "Studying the Rotational Torque").
 *  - Critical speed ...... Scientific tier. Euler-Bernoulli lateral vibration of a uniform
 *                          shaft, n = (60 * lambda^2 / (2 * pi * L^2)) * sqrt(E*I / (rho*A));
 *                          0.8 safety factor as in THK General Catalog, Ball Screw
 *                          "Permissible Rotational Speed" (coefficients 3.4 / 9.7 / 15.1 / 21.9).
 *  - Buckling ............ Scientific tier. Euler column, Fk = m * pi^2 * E * I / L^2; 0.5
 *                          safety factor as in THK General Catalog, Ball Screw "Permissible
 *                          Axial Load" (coefficients 1.3 / 5.1 / 10.2 / 20.3).
 *  - Linear guide life ... Normative tier. ISO 14728-1:2017 "Rolling bearings — Linear
 *                          motion rolling bearings — Part 1: Dynamic load ratings and rating
 *                          life": L = (C / P)^3 for balls, (C / P)^(10/3) for rollers, times
 *                          the rating distance (100 km per ISO, 50 km in many catalogues).
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from '@/lib/calculations/engineTrace';

export const LINEAR_MOTION_ENGINE_VERSION = '1.0.0';

/** Young's modulus of screw steel, MPa (THK General Catalog uses 2.06e5 N/mm^2). */
export const SCREW_STEEL_E_MPA = 2.06e5;
/** Density of screw steel, kg/mm^3 (7850 kg/m^3). */
export const SCREW_STEEL_DENSITY_KG_MM3 = 7.85e-6;
/** Shigley §8-2: the first engaged thread carries 0.38 of the load. */
export const FIRST_THREAD_LOAD_SHARE = 0.38;
/** Catalogue safety factor on the critical (whirling) speed. */
export const CRITICAL_SPEED_SAFETY = 0.8;
/** Catalogue safety factor on the Euler buckling load. */
export const BUCKLING_SAFETY = 0.5;

// ───────────────────────────── Power screw ─────────────────────────────

export type ScrewThreadForm = 'square' | 'acme' | 'trapezoidal';

/** Thread half-angle alpha in degrees (Acme 29 deg included, ISO 2904 trapezoidal 30 deg). */
export const THREAD_HALF_ANGLE_DEG: Record<ScrewThreadForm, number> = {
    square: 0,
    acme: 14.5,
    trapezoidal: 15,
};

export interface PowerScrewInput {
    readonly threadForm: ScrewThreadForm;
    readonly majorDiameter_mm: number;
    readonly pitch_mm: number;
    /** Number of thread starts (1 = single, 2 = double ...). */
    readonly starts: number;
    readonly axialLoad_n: number;
    readonly threadFriction: number;
    readonly collarFriction: number;
    readonly collarMeanDiameter_mm: number;
}

export interface PowerScrewResult {
    readonly meanDiameter_mm: number;
    readonly rootDiameter_mm: number;
    readonly lead_mm: number;
    readonly leadAngle_deg: number;
    readonly threadRaiseTorque_nm: number;
    readonly threadLowerTorque_nm: number;
    readonly collarTorque_nm: number;
    readonly raiseTorque_nm: number;
    readonly lowerTorque_nm: number;
    /** Overall efficiency while raising the load, collar friction included (0..1). */
    readonly efficiency: number;
    readonly selfLocking: boolean;
    readonly bodyShearStress_mpa: number;
    /** Axial normal stress in the body (negative = compression). */
    readonly axialStress_mpa: number;
    /** Thread bearing stress with one thread carrying 0.38 F (negative = compression). */
    readonly threadBearingStress_mpa: number;
    readonly threadRootBendingStress_mpa: number;
    /** Von Mises stress at the root of the first engaged thread. */
    readonly vonMisesStress_mpa: number;
}

export function calculatePowerScrew(input: PowerScrewInput): { result: PowerScrewResult; metadata: EngineMetadata } {
    requirePositive(input.majorDiameter_mm, 'majorDiameter_mm');
    requirePositive(input.pitch_mm, 'pitch_mm');
    requirePositive(input.starts, 'starts');
    requirePositive(input.axialLoad_n, 'axialLoad_n');
    requireNonNegative(input.threadFriction, 'threadFriction');
    requireNonNegative(input.collarFriction, 'collarFriction');
    requireNonNegative(input.collarMeanDiameter_mm, 'collarMeanDiameter_mm');
    if (input.pitch_mm >= input.majorDiameter_mm) {
        throw new Error('pitch_mm must be smaller than majorDiameter_mm');
    }

    const F = input.axialLoad_n;
    const p = input.pitch_mm;
    const f = input.threadFriction;
    // Square / Acme / trapezoidal power threads: thread depth = p/2 (Shigley Fig. 8-3).
    const dm = input.majorDiameter_mm - p / 2;
    const dr = input.majorDiameter_mm - p;
    const lead = input.starts * p;
    const secAlpha = 1 / Math.cos((THREAD_HALF_ANGLE_DEG[input.threadForm] * Math.PI) / 180);

    const raiseDenominator = Math.PI * dm - f * lead * secAlpha;
    if (raiseDenominator <= 0) {
        throw new Error('Thread friction is too high for this lead: the screw cannot be turned to raise the load');
    }

    // Eq. (8-1) / (8-5): torque to raise the load, N*mm.
    const threadRaise = ((F * dm) / 2) * ((lead + Math.PI * f * dm * secAlpha) / raiseDenominator);
    // Eq. (8-2): torque to lower the load, N*mm (negative = load overhauls the screw).
    const threadLower = ((F * dm) / 2) * ((Math.PI * f * dm * secAlpha - lead) / (Math.PI * dm + f * lead * secAlpha));
    // Eq. (8-6): collar friction torque, N*mm.
    const collar = (F * input.collarFriction * input.collarMeanDiameter_mm) / 2;

    const raiseTorque = threadRaise + collar;
    const lowerTorque = threadLower + collar;

    // Eq. (8-4): efficiency = torque with zero friction / actual torque.
    const efficiency = (F * lead) / (2 * Math.PI * raiseTorque);
    // Eq. (8-3) with the thread-angle correction: self-locking when the thread alone holds the load.
    const selfLocking = Math.PI * f * dm * secAlpha > lead;

    // Eqs. (8-7) to (8-11), one engaged thread carrying 0.38 F.
    const bodyShear = (16 * raiseTorque) / (Math.PI * dr ** 3);
    const axial = (-4 * F) / (Math.PI * dr ** 2);
    const bearing = (-2 * FIRST_THREAD_LOAD_SHARE * F) / (Math.PI * dm * p);
    const rootBending = (6 * FIRST_THREAD_LOAD_SHARE * F) / (Math.PI * dr * p);
    // Root stress element: sigma_x = bending, sigma_y = axial, sigma_z = 0, tau_yz = body shear.
    const vonMises = Math.sqrt(
        0.5 * ((rootBending - axial) ** 2 + axial ** 2 + rootBending ** 2 + 6 * bodyShear ** 2),
    );

    const result: PowerScrewResult = {
        meanDiameter_mm: dm,
        rootDiameter_mm: dr,
        lead_mm: lead,
        leadAngle_deg: (Math.atan(lead / (Math.PI * dm)) * 180) / Math.PI,
        threadRaiseTorque_nm: threadRaise / 1000,
        threadLowerTorque_nm: threadLower / 1000,
        collarTorque_nm: collar / 1000,
        raiseTorque_nm: raiseTorque / 1000,
        lowerTorque_nm: lowerTorque / 1000,
        efficiency,
        selfLocking,
        bodyShearStress_mpa: bodyShear,
        axialStress_mpa: axial,
        threadBearingStress_mpa: bearing,
        threadRootBendingStress_mpa: rootBending,
        vonMisesStress_mpa: vonMises,
    };

    const warnings: string[] = [];
    if (!selfLocking) warnings.push('Thread is not self-locking: the load can back-drive the screw without a brake.');

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'linear-motion.power-screw',
            engineVersion: LINEAR_MOTION_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference: "Shigley's Mechanical Engineering Design, 10th ed., §8-2, Eqs. (8-1) to (8-11)",
            methodologyCitation:
                "Budynas & Nisbett, Shigley's Mechanical Engineering Design, 10th ed., §8-2 The Mechanics of Power Screws; verified against Example 8-1",
            assumptions: [
                'Thread depth equals half the pitch (square, Acme and ISO 2904 trapezoidal power threads)',
                'Coulomb friction with constant coefficients on thread and collar',
                'First engaged thread carries 0.38 of the axial load for thread stresses',
                'Static, concentric axial load; no bending or column effects',
            ],
            input,
            result,
            warnings,
        }),
    };
}

// ───────────────────────────── Ball screw ─────────────────────────────

export type ScrewEndFixity = 'fixed-free' | 'supported-supported' | 'fixed-supported' | 'fixed-fixed';

/** Eigenvalue lambda of the first lateral bending mode (Euler-Bernoulli beam). */
export const CRITICAL_SPEED_LAMBDA: Record<ScrewEndFixity, number> = {
    'fixed-free': 1.875,
    'supported-supported': Math.PI,
    'fixed-supported': 3.927,
    'fixed-fixed': 4.73,
};

/** Euler end-condition factor m in Fk = m * pi^2 * E * I / L^2. */
export const BUCKLING_END_FACTOR: Record<ScrewEndFixity, number> = {
    'fixed-free': 0.25,
    'supported-supported': 1,
    'fixed-supported': 2,
    'fixed-fixed': 4,
};

export interface BallScrewInput {
    readonly lead_mm: number;
    /** Thread root (minor) diameter of the screw shaft. */
    readonly rootDiameter_mm: number;
    /** Mean (equivalent) axial load Fm. */
    readonly axialLoad_n: number;
    /** Forward mechanical efficiency, 0..1 (typically 0.9). */
    readonly efficiency: number;
    /** Basic dynamic axial load rating Ca (ISO 3408-5). */
    readonly dynamicLoadRating_n: number;
    readonly speed_rpm: number;
    /** Unsupported length between bearings (speed) / between nut and bearing (buckling). */
    readonly unsupportedLength_mm: number;
    readonly endFixity: ScrewEndFixity;
}

export interface BallScrewResult {
    readonly driveTorque_nm: number;
    /** Torque produced on the screw by the axial load when back-driven. */
    readonly backdriveTorque_nm: number;
    readonly linearSpeed_mm_min: number;
    readonly life_rev: number;
    readonly life_h: number;
    readonly life_km: number;
    readonly criticalSpeed_rpm: number;
    readonly permissibleSpeed_rpm: number;
    readonly bucklingLoad_n: number;
    readonly permissibleAxialLoad_n: number;
    readonly speedOk: boolean;
    readonly bucklingOk: boolean;
}

export function calculateBallScrew(input: BallScrewInput): { result: BallScrewResult; metadata: EngineMetadata } {
    requirePositive(input.lead_mm, 'lead_mm');
    requirePositive(input.rootDiameter_mm, 'rootDiameter_mm');
    requirePositive(input.axialLoad_n, 'axialLoad_n');
    requirePositive(input.dynamicLoadRating_n, 'dynamicLoadRating_n');
    requirePositive(input.speed_rpm, 'speed_rpm');
    requirePositive(input.unsupportedLength_mm, 'unsupportedLength_mm');
    if (!(input.efficiency > 0 && input.efficiency <= 1)) {
        throw new Error('efficiency must be in the range (0, 1]');
    }

    const F = input.axialLoad_n;
    const Ph = input.lead_mm;
    const d = input.rootDiameter_mm;
    const L = input.unsupportedLength_mm;

    const driveTorque = (F * Ph) / (2 * Math.PI * input.efficiency); // N*mm
    const backdriveTorque = (F * Ph * input.efficiency) / (2 * Math.PI); // N*mm

    // ISO 3408-5:2006 basic rating life.
    const lifeRev = (input.dynamicLoadRating_n / F) ** 3 * 1e6;
    const lifeHours = lifeRev / (60 * input.speed_rpm);
    const lifeKm = (lifeRev * Ph) / 1e6;

    const area = (Math.PI * d ** 2) / 4; // mm^2
    const inertia = (Math.PI * d ** 4) / 64; // mm^4
    const lambda = CRITICAL_SPEED_LAMBDA[input.endFixity];
    // E in N/mm^2 = kg*mm/(s^2*mm^2) * 1e3 -> multiply by 1e3 to stay in kg-mm-s units.
    const criticalSpeed =
        ((60 * lambda ** 2) / (2 * Math.PI * L ** 2)) *
        Math.sqrt((SCREW_STEEL_E_MPA * 1e3 * inertia) / (SCREW_STEEL_DENSITY_KG_MM3 * area));
    const permissibleSpeed = CRITICAL_SPEED_SAFETY * criticalSpeed;

    const bucklingLoad = (BUCKLING_END_FACTOR[input.endFixity] * Math.PI ** 2 * SCREW_STEEL_E_MPA * inertia) / L ** 2;
    const permissibleAxialLoad = BUCKLING_SAFETY * bucklingLoad;

    const result: BallScrewResult = {
        driveTorque_nm: driveTorque / 1000,
        backdriveTorque_nm: backdriveTorque / 1000,
        linearSpeed_mm_min: input.speed_rpm * Ph,
        life_rev: lifeRev,
        life_h: lifeHours,
        life_km: lifeKm,
        criticalSpeed_rpm: criticalSpeed,
        permissibleSpeed_rpm: permissibleSpeed,
        bucklingLoad_n: bucklingLoad,
        permissibleAxialLoad_n: permissibleAxialLoad,
        speedOk: input.speed_rpm <= permissibleSpeed,
        bucklingOk: F <= permissibleAxialLoad,
    };

    const warnings: string[] = [];
    if (!result.speedOk) warnings.push('Operating speed exceeds 80 % of the first critical (whirling) speed.');
    if (!result.bucklingOk) warnings.push('Axial load exceeds 50 % of the Euler buckling load.');

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'linear-motion.ball-screw',
            engineVersion: LINEAR_MOTION_ENGINE_VERSION,
            tier: 'Normative',
            standardReference: 'ISO 3408-5:2006 (basic rating life L10); ISO 3408-1:2006 (lead Ph)',
            methodologyCitation:
                'Life per ISO 3408-5:2006; torque from the energy balance T = F*Ph/(2*pi*eta); critical speed and buckling from Euler-Bernoulli beam / Euler column theory with the 0.8 and 0.5 safety factors of THK General Catalog, Ball Screw (Scientific tier for these three checks)',
            assumptions: [
                'Mean axial load Fm is constant or already reduced to an equivalent load',
                'Screw shaft is solid steel, E = 2.06e5 MPa, density 7850 kg/m^3, uniform root diameter',
                'Reliability 90 % (L10); no life modification factors applied',
                'Permissible speed = 0.8 x critical speed; permissible axial load = 0.5 x Euler buckling load',
            ],
            input,
            result,
            warnings,
        }),
    };
}

// ───────────────────────────── Linear guide ─────────────────────────────

export type RollingElement = 'ball' | 'roller';
/** Distance for which the catalogue dynamic load rating C is quoted. */
export type RatingBasisKm = 50 | 100;

export interface LinearGuideInput {
    readonly rollingElement: RollingElement;
    readonly ratingBasis_km: RatingBasisKm;
    /** Basic dynamic load rating C of one carriage. */
    readonly dynamicLoadRating_n: number;
    /** Equivalent dynamic load P on one carriage. */
    readonly equivalentLoad_n: number;
    /** Load (shock / vibration) factor fw >= 1 that multiplies the load. */
    readonly loadFactor: number;
    readonly stroke_mm: number;
    /** Full back-and-forth cycles per minute. */
    readonly cyclesPerMinute: number;
}

export interface LinearGuideResult {
    readonly lifeExponent: number;
    readonly life_km: number;
    readonly life_h: number;
    /** C / (fw * P). */
    readonly loadRatio: number;
}

export function calculateLinearGuide(input: LinearGuideInput): { result: LinearGuideResult; metadata: EngineMetadata } {
    requirePositive(input.dynamicLoadRating_n, 'dynamicLoadRating_n');
    requirePositive(input.equivalentLoad_n, 'equivalentLoad_n');
    requirePositive(input.stroke_mm, 'stroke_mm');
    requirePositive(input.cyclesPerMinute, 'cyclesPerMinute');
    if (!(input.loadFactor >= 1)) throw new Error('loadFactor must be greater than or equal to 1');

    const exponent = input.rollingElement === 'ball' ? 3 : 10 / 3;
    const loadRatio = input.dynamicLoadRating_n / (input.loadFactor * input.equivalentLoad_n);
    const lifeKm = loadRatio ** exponent * input.ratingBasis_km;
    // Distance per minute = 2 * stroke * cycles.
    const lifeHours = (lifeKm * 1e6) / (2 * input.stroke_mm * input.cyclesPerMinute * 60);

    const result: LinearGuideResult = { lifeExponent: exponent, life_km: lifeKm, life_h: lifeHours, loadRatio };

    const warnings: string[] = [];
    if (loadRatio < 2) warnings.push('Load exceeds 50 % of the dynamic load rating: the life equation is outside its usual range.');

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'linear-motion.linear-guide',
            engineVersion: LINEAR_MOTION_ENGINE_VERSION,
            tier: 'Normative',
            standardReference: 'ISO 14728-1:2017, basic rating life of linear motion rolling bearings',
            methodologyCitation:
                'ISO 14728-1:2017: L = (C/P)^3 (balls) or (C/P)^(10/3) (rollers) times the rating distance of C (100 km per ISO, 50 km in many catalogues)',
            assumptions: [
                'Reliability 90 %; hardness, temperature and contact factors equal to 1',
                'Equivalent load P already combines the directional loads on one carriage',
                'Load factor fw multiplies the load (shock / vibration allowance)',
            ],
            input,
            result,
            warnings,
        }),
    };
}
