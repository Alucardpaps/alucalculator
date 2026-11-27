/**
 * src/modules/mechanical/WireRope/engine.ts
 *
 * Wire rope selection for hoists and multi-leg rope slings. Pure, DOM-free.
 * Units: N, mm, kg, N/mm².
 *
 * Normative tier — rope selection, FEM 1.001 (3rd ed., 1998) Booklet 4, identical in
 * ISO 4308-1:2003 (now superseded by ISO 16625:2013, whose tables should be checked for new designs):
 *   §4.2.2  minimum practical safety factor Zp per mechanism group, Table T.4.2.2.1.2
 *           (running ropes 3.15 … 9.0; static ropes 2.5 … 5.0):   Fmin ≥ Zp · S
 *   §4.2.3  minimum winding diameter D ≥ H · d, Table T.4.2.3.1.1 (drums h1, pulleys h2,
 *           compensating pulleys h3); groove radius r = 0.53·d; rope end attachment ≥ 2.5·S
 *   Values checked against a published reproduction of both FEM tables (Kino Cranes, 2021).
 *
 * Normative tier — minimum breaking force estimate, EN 12385-4:2002+A1:2008 Annex A:
 *   Fmin = K · d² · R0 / 1000 (kN).  K2 = 0.356 (6×19 / 6×36 classes, steel core) agrees with the
 *   extracted Annex A table; K1 = 0.330 (fibre core) is from memory and NOT yet verified against
 *   the printed table. The catalogue value of the chosen rope always takes precedence.
 *
 * Scientific tier — reeving efficiency (geometric series of sheave efficiencies, DIN 15020-1:1974;
 *   Feyrer, Wire Ropes, 2nd ed., Springer 2015):
 *   η_reeving = (1 − ηs^n) / (n·(1 − ηs)),  S = W / (n · η_reeving · ηs^k)  for k guide sheaves.
 *
 * Normative tier — rope slings, EN 13414-1:2003+A2:2008 uniform load method:
 *   WLL_sling = M · WLL_leg, mode factor M: 1 leg 1.0; 2 legs 1.4 (β ≤ 45°) / 1.0 (45° < β ≤ 60°);
 *   3 and 4 legs 2.1 / 1.5. β = angle of a leg to the vertical; β > 60° is not permitted.
 *   Values checked against a manufacturer load chart citing DS/EN 13414-1 (Certex).
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from '@/lib/calculations/engineTrace';

export const WIRE_ROPE_ENGINE_VERSION = '1.0.0';
export const STANDARD_GRAVITY = 9.80665; // m/s², ISO 80000-3

export type MechanismGroup = 'M1' | 'M2' | 'M3' | 'M4' | 'M5' | 'M6' | 'M7' | 'M8';
export const MECHANISM_GROUPS: readonly MechanismGroup[] = ['M1', 'M2', 'M3', 'M4', 'M5', 'M6', 'M7', 'M8'];

/** FEM 1.001 Table T.4.2.2.1.2 / ISO 4308-1 — minimum practical safety factor Zp. */
export const ZP_TABLE: Record<MechanismGroup, { running: number; static: number }> = {
    M1: { running: 3.15, static: 2.5 },
    M2: { running: 3.35, static: 2.5 },
    M3: { running: 3.55, static: 3 },
    M4: { running: 4, static: 3.5 },
    M5: { running: 4.5, static: 4 },
    M6: { running: 5.6, static: 4.5 },
    M7: { running: 7.1, static: 5 },
    M8: { running: 9, static: 5 },
};

/** FEM 1.001 Table T.4.2.3.1.1 / ISO 4308-1 — winding ratio H = D/d. */
export const H_TABLE: Record<MechanismGroup, { drum: number; pulley: number; compensating: number }> = {
    M1: { drum: 11.2, pulley: 12.5, compensating: 11.2 },
    M2: { drum: 12.5, pulley: 14, compensating: 12.5 },
    M3: { drum: 14, pulley: 16, compensating: 12.5 },
    M4: { drum: 16, pulley: 18, compensating: 14 },
    M5: { drum: 18, pulley: 20, compensating: 14 },
    M6: { drum: 20, pulley: 22.4, compensating: 16 },
    M7: { drum: 22.4, pulley: 25, compensating: 16 },
    M8: { drum: 25, pulley: 28, compensating: 18 },
};

export type RopeCore = 'fibre' | 'steel';
/** EN 12385-4 Annex A minimum breaking force factor for 6×19 / 6×36 class ropes. */
export const BREAKING_FORCE_FACTOR: Record<RopeCore, number> = { fibre: 0.33, steel: 0.356 };

export type RopeDuty = 'running' | 'static';
export type BreakingForceSource = 'catalogue' | 'en12385';

export interface HoistRopeInput {
    readonly load_kg: number;
    readonly hookBlockMass_kg: number;
    /** Number of rope falls carrying the hook block. */
    readonly falls: number;
    /** Efficiency of one sheave (≈ 0.98 rolling bearings, ≈ 0.96 plain bearings). */
    readonly sheaveEfficiency: number;
    /** Fixed guide/deflection sheaves between the block and the drum. */
    readonly guideSheaves: number;
    readonly group: MechanismGroup;
    readonly duty: RopeDuty;
    readonly ropeDiameter_mm: number;
    readonly breakingForceSource: BreakingForceSource;
    /** Minimum breaking force from the rope catalogue, kN (catalogue mode). */
    readonly catalogueBreakingForce_kn: number;
    /** Rope grade R0, N/mm² (EN 12385-4: 1770 or 1960). */
    readonly ropeGrade_mpa: number;
    readonly core: RopeCore;
}

export interface HoistRopeResult {
    readonly hoistedWeight_n: number;
    readonly reevingEfficiency: number;
    readonly ropePull_n: number;
    readonly minimumBreakingForce_n: number;
    readonly requiredSafetyFactor: number;
    readonly actualSafetyFactor: number;
    readonly safetyOk: boolean;
    /** Smallest diameter of the same rope type that still meets Zp (Fmin ∝ d²). */
    readonly minimumDiameter_mm: number;
    readonly minDrumDiameter_mm: number;
    readonly minPulleyDiameter_mm: number;
    readonly minCompensatingDiameter_mm: number;
    readonly grooveRadius_mm: number;
    readonly attachmentForce_n: number;
}

/** DIN 15020-1 reeving efficiency of n falls with sheave efficiency ηs. */
export function reevingEfficiency(falls: number, sheaveEfficiency: number): number {
    if (falls <= 1 || sheaveEfficiency >= 1) return 1;
    return (1 - sheaveEfficiency ** falls) / (falls * (1 - sheaveEfficiency));
}

export function calculateHoistRope(input: HoistRopeInput): { result: HoistRopeResult; metadata: EngineMetadata } {
    requirePositive(input.load_kg, 'load_kg');
    requireNonNegative(input.hookBlockMass_kg, 'hookBlockMass_kg');
    requirePositive(input.ropeDiameter_mm, 'ropeDiameter_mm');
    if (!Number.isInteger(input.falls) || input.falls < 1) throw new Error('falls must be a whole number of at least 1');
    if (!Number.isInteger(input.guideSheaves) || input.guideSheaves < 0) throw new Error('guideSheaves must be a whole number of 0 or more');
    if (!(input.sheaveEfficiency > 0.5 && input.sheaveEfficiency <= 1)) throw new Error('sheaveEfficiency must be between 0.5 and 1');
    if (!ZP_TABLE[input.group]) throw new Error('unknown mechanism group');

    const W = (input.load_kg + input.hookBlockMass_kg) * STANDARD_GRAVITY;
    const etaR = reevingEfficiency(input.falls, input.sheaveEfficiency);
    const S = W / (input.falls * etaR * input.sheaveEfficiency ** input.guideSheaves);

    let Fmin: number;
    if (input.breakingForceSource === 'catalogue') {
        requirePositive(input.catalogueBreakingForce_kn, 'catalogueBreakingForce_kn');
        Fmin = input.catalogueBreakingForce_kn * 1000;
    } else {
        requirePositive(input.ropeGrade_mpa, 'ropeGrade_mpa');
        Fmin = BREAKING_FORCE_FACTOR[input.core] * input.ropeDiameter_mm ** 2 * input.ropeGrade_mpa;
    }

    const Zp = ZP_TABLE[input.group][input.duty];
    const Z = Fmin / S;
    const h = H_TABLE[input.group];
    const d = input.ropeDiameter_mm;

    const warnings: string[] = [];
    if (Z < Zp) warnings.push('Rope safety factor below the minimum Zp for this mechanism group — choose a larger or stronger rope.');
    if (input.breakingForceSource === 'en12385' && input.core === 'fibre') {
        warnings.push('Fibre-core breaking force factor K1 = 0.330 is not yet verified against EN 12385-4 Annex A — use the catalogue value.');
    }
    if (input.duty === 'running' && (input.group === 'M1' || input.group === 'M2' || input.group === 'M3' || input.group === 'M4')) {
        warnings.push('Dangerous loads need at least group M5 for rope and pulley selection (FEM 1.001 §4.2.2).');
    }

    const result: HoistRopeResult = {
        hoistedWeight_n: W,
        reevingEfficiency: etaR,
        ropePull_n: S,
        minimumBreakingForce_n: Fmin,
        requiredSafetyFactor: Zp,
        actualSafetyFactor: Z,
        safetyOk: Z >= Zp,
        minimumDiameter_mm: d * Math.sqrt(Zp / Z),
        minDrumDiameter_mm: h.drum * d,
        minPulleyDiameter_mm: h.pulley * d,
        minCompensatingDiameter_mm: h.compensating * d,
        grooveRadius_mm: 0.53 * d,
        attachmentForce_n: 2.5 * S,
    };

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'wire-rope.hoist',
            engineVersion: WIRE_ROPE_ENGINE_VERSION,
            tier: 'Normative',
            standardReference:
                'FEM 1.001 (1998) Booklet 4 §4.2.2 Table T.4.2.2.1.2 (Zp), §4.2.3 Table T.4.2.3.1.1 (D ≥ H·d) — same as ISO 4308-1:2003; EN 12385-4 Annex A (Fmin = K·d²·R0); DIN 15020-1 reeving efficiency',
            methodologyCitation: 'Rope pull from hoisted weight, falls and sheave losses; Fmin ≥ Zp·S; minimum drum and pulley diameters from the mechanism group',
            assumptions: [
                'static rope pull at the drum while hoisting (no dynamic factor)',
                'all falls share the load equally',
                'Fmin from the catalogue unless the EN 12385-4 estimate is chosen',
            ],
            input,
            result,
            warnings,
        }),
    };
}

// ─────────────────────────────── Rope slings ───────────────────────────────

export type SlingLegs = 1 | 2 | 3 | 4;

export interface SlingInput {
    readonly load_kg: number;
    readonly legs: SlingLegs;
    /** Angle of each leg to the vertical, degrees. */
    readonly legAngle_deg: number;
    /** Rated WLL of one leg in a straight vertical pull, t. */
    readonly legWll_t: number;
}

export interface SlingResult {
    readonly modeFactor: number;
    readonly slingWll_t: number;
    readonly utilisation: number;
    readonly ok: boolean;
    /** Leg tension if every leg shares the load equally (statics, for information), kN. */
    readonly equalShareLegTension_kn: number;
}

/** EN 13414-1 uniform load method — mode factor M. */
export function slingModeFactor(legs: SlingLegs, legAngle_deg: number): number {
    if (legs === 1) return 1;
    if (!(legAngle_deg >= 0 && legAngle_deg <= 60)) throw new Error('Leg angle to the vertical must be between 0° and 60° (EN 13414-1)');
    const steep = legAngle_deg <= 45;
    if (legs === 2) return steep ? 1.4 : 1.0;
    return steep ? 2.1 : 1.5;
}

export function calculateSling(input: SlingInput): { result: SlingResult; metadata: EngineMetadata } {
    requirePositive(input.load_kg, 'load_kg');
    requirePositive(input.legWll_t, 'legWll_t');
    if (![1, 2, 3, 4].includes(input.legs)) throw new Error('legs must be 1, 2, 3 or 4');
    const angle = input.legs === 1 ? 0 : input.legAngle_deg;
    const M = slingModeFactor(input.legs, angle);
    const slingWll = M * input.legWll_t;
    const loadT = input.load_kg / 1000;
    const utilisation = loadT / slingWll;
    const tension = (input.load_kg * STANDARD_GRAVITY) / (input.legs * Math.cos((angle * Math.PI) / 180)) / 1000;

    const warnings: string[] = [];
    if (utilisation > 1) warnings.push('Load exceeds the working load limit of the sling.');
    if (input.legs >= 3) warnings.push('3- and 4-leg slings are rated as if not all legs carry load — do not rely on equal sharing.');

    const result: SlingResult = { modeFactor: M, slingWll_t: slingWll, utilisation, ok: utilisation <= 1, equalShareLegTension_kn: tension };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'wire-rope.sling',
            engineVersion: WIRE_ROPE_ENGINE_VERSION,
            tier: 'Normative',
            standardReference: 'EN 13414-1:2003+A2:2008 uniform load method (mode factors 1.0 / 1.4 / 1.0 / 2.1 / 1.5)',
            methodologyCitation: 'Sling WLL = mode factor × WLL of one leg; leg angle to the vertical ≤ 60°',
            assumptions: ['symmetric sling, legs of equal length and grade', 'load centre of gravity below the hook'],
            input,
            result,
            warnings,
        }),
    };
}
