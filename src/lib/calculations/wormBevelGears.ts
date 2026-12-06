/**
 * Worm gearing and straight bevel gearing: geometry, forces and (worm) efficiency.
 * Pure TypeScript — no React, no window, no document.
 *
 * Methodology (AGENTS.md §6.1) — Scientific tier:
 *  - Worm gear: Budynas & Nisbett, "Shigley's Mechanical Engineering Design", 10th ed.,
 *    §13-11 "Worm Gears" and §13-17 "Force Analysis — Worm Gearing": lead L = px * Nw,
 *    tan(lambda) = L / (pi * dw), force components with mesh friction, efficiency of
 *    a driving worm and sliding velocity (equation numbers not re-checked). Verified against Example 13-10.
 *  - Straight bevel gear: same text, §13-7 "Straight Bevel Gears" and §13-15 "Force
 *    Analysis — Bevel Gearing": pitch angles tan(gamma) = Np / Ng, forces at the mean
 *    pitch radius Wr = Wt * tan(phi) * cos(gamma), Wa = Wt * tan(phi) * sin(gamma)
 *    Verified against Example 13-8.
 *
 * Strength rating (AGMA 6034 for worms, AGMA 2003 for bevels) is NOT part of this engine.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from '@/lib/calculations/engineTrace';

export const WORM_BEVEL_ENGINE_VERSION = '1.0.0';

const DEG = Math.PI / 180;

// ───────────────────────────── Worm gear ─────────────────────────────

export interface WormGearInput {
    /** Number of worm threads (starts). */
    readonly wormStarts: number;
    readonly gearTeeth: number;
    /** Axial module of the worm = transverse module of the gear, mm. */
    readonly axialModule_mm: number;
    readonly wormPitchDiameter_mm: number;
    /** Normal pressure angle, degrees. */
    readonly normalPressureAngle_deg: number;
    /** Coefficient of friction in the mesh. */
    readonly friction: number;
    /** Power at the worm, kW. */
    readonly inputPower_kw: number;
    readonly wormSpeed_rpm: number;
}

export interface WormGearResult {
    readonly ratio: number;
    readonly axialPitch_mm: number;
    readonly lead_mm: number;
    readonly leadAngle_deg: number;
    readonly gearPitchDiameter_mm: number;
    readonly centerDistance_mm: number;
    readonly wormPitchVelocity_m_s: number;
    readonly slidingVelocity_m_s: number;
    /** Tangential force on the worm (= axial force on the gear), N. */
    readonly wormTangentialForce_n: number;
    /** Total normal tooth force W, N. */
    readonly normalForce_n: number;
    /** Separating (radial) force, N. */
    readonly separatingForce_n: number;
    /** Axial force on the worm (= tangential force on the gear), N. */
    readonly wormAxialForce_n: number;
    /** Efficiency with the worm driving, 0..1. */
    readonly efficiency: number;
    readonly selfLocking: boolean;
    readonly wormTorque_nm: number;
    readonly gearTorque_nm: number;
    readonly outputPower_kw: number;
}

export function calculateWormGear(input: WormGearInput): { result: WormGearResult; metadata: EngineMetadata } {
    requirePositive(input.wormStarts, 'wormStarts');
    requirePositive(input.gearTeeth, 'gearTeeth');
    requirePositive(input.axialModule_mm, 'axialModule_mm');
    requirePositive(input.wormPitchDiameter_mm, 'wormPitchDiameter_mm');
    requirePositive(input.normalPressureAngle_deg, 'normalPressureAngle_deg');
    requireNonNegative(input.friction, 'friction');
    requirePositive(input.inputPower_kw, 'inputPower_kw');
    requirePositive(input.wormSpeed_rpm, 'wormSpeed_rpm');

    const px = Math.PI * input.axialModule_mm;
    const lead = px * input.wormStarts;
    const lambda = Math.atan(lead / (Math.PI * input.wormPitchDiameter_mm));
    const phiN = input.normalPressureAngle_deg * DEG;
    const f = input.friction;
    const dG = input.axialModule_mm * input.gearTeeth;

    const vWorm = (Math.PI * input.wormPitchDiameter_mm * input.wormSpeed_rpm) / 60000; // m/s
    const vSliding = vWorm / Math.cos(lambda);
    const wormTangential = (input.inputPower_kw * 1000) / vWorm;

    // Worm tangential force: Wx = W (cos(phi_n) sin(lambda) + f cos(lambda)).
    const normal = wormTangential / (Math.cos(phiN) * Math.sin(lambda) + f * Math.cos(lambda));
    const separating = normal * Math.sin(phiN);
    const wormAxial = normal * (Math.cos(phiN) * Math.cos(lambda) - f * Math.sin(lambda));

    // Efficiency of a driving worm.
    const efficiency = (Math.cos(phiN) - f * Math.tan(lambda)) / (Math.cos(phiN) + f / Math.tan(lambda));
    // The gear cannot drive the worm when f >= cos(phi_n) * tan(lambda).
    const selfLocking = f >= Math.cos(phiN) * Math.tan(lambda);

    const result: WormGearResult = {
        ratio: input.gearTeeth / input.wormStarts,
        axialPitch_mm: px,
        lead_mm: lead,
        leadAngle_deg: lambda / DEG,
        gearPitchDiameter_mm: dG,
        centerDistance_mm: (input.wormPitchDiameter_mm + dG) / 2,
        wormPitchVelocity_m_s: vWorm,
        slidingVelocity_m_s: vSliding,
        wormTangentialForce_n: wormTangential,
        normalForce_n: normal,
        separatingForce_n: separating,
        wormAxialForce_n: wormAxial,
        efficiency,
        selfLocking,
        wormTorque_nm: (wormTangential * input.wormPitchDiameter_mm) / 2000,
        gearTorque_nm: (wormAxial * dG) / 2000,
        outputPower_kw: input.inputPower_kw * efficiency,
    };

    const warnings: string[] = [];
    if (efficiency < 0.5) warnings.push('Efficiency is below 50 %: check heat dissipation of the worm gearbox.');

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'gears.worm-gear',
            engineVersion: WORM_BEVEL_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference: "Shigley's Mechanical Engineering Design, 10th ed., §13-11, §13-17, Example 13-10",
            methodologyCitation:
                'Worm gear force analysis with mesh friction and the efficiency equation for a driving worm; no strength or thermal rating',
            assumptions: [
                'Shaft angle 90 degrees; forces act at the pitch cylinders',
                'Constant coefficient of friction in the mesh; bearing and churning losses are not included',
                'Worm is the driver',
            ],
            input,
            result,
            warnings,
        }),
    };
}

// ───────────────────────────── Straight bevel gear ─────────────────────────────

export interface BevelGearInput {
    readonly pinionTeeth: number;
    readonly gearTeeth: number;
    /** Outer transverse module, mm. */
    readonly module_mm: number;
    readonly faceWidth_mm: number;
    readonly pressureAngle_deg: number;
    /** Power transmitted, kW. */
    readonly power_kw: number;
    readonly pinionSpeed_rpm: number;
}

export interface BevelGearResult {
    readonly ratio: number;
    readonly pinionPitchAngle_deg: number;
    readonly gearPitchAngle_deg: number;
    readonly pinionPitchDiameter_mm: number;
    readonly gearPitchDiameter_mm: number;
    readonly coneDistance_mm: number;
    readonly pinionMeanRadius_mm: number;
    readonly pinionTorque_nm: number;
    readonly gearTorque_nm: number;
    readonly tangentialForce_n: number;
    /** Radial force on the pinion (= axial force on the gear), N. */
    readonly pinionRadialForce_n: number;
    /** Axial force on the pinion (= radial force on the gear), N. */
    readonly pinionAxialForce_n: number;
    /** Face width / cone distance; good practice keeps it at or below 1/3. */
    readonly faceWidthRatio: number;
}

export function calculateBevelGear(input: BevelGearInput): { result: BevelGearResult; metadata: EngineMetadata } {
    requirePositive(input.pinionTeeth, 'pinionTeeth');
    requirePositive(input.gearTeeth, 'gearTeeth');
    requirePositive(input.module_mm, 'module_mm');
    requirePositive(input.faceWidth_mm, 'faceWidth_mm');
    requirePositive(input.pressureAngle_deg, 'pressureAngle_deg');
    requirePositive(input.power_kw, 'power_kw');
    requirePositive(input.pinionSpeed_rpm, 'pinionSpeed_rpm');

    const gamma = Math.atan(input.pinionTeeth / input.gearTeeth);
    const phi = input.pressureAngle_deg * DEG;
    const dP = input.module_mm * input.pinionTeeth;
    const dG = input.module_mm * input.gearTeeth;
    const cone = dP / (2 * Math.sin(gamma));
    if (input.faceWidth_mm >= cone) throw new Error('faceWidth_mm must be smaller than the cone distance');

    const meanRadius = dP / 2 - (input.faceWidth_mm / 2) * Math.sin(gamma);
    const pinionTorque = (input.power_kw * 1000 * 60) / (2 * Math.PI * input.pinionSpeed_rpm); // N*m
    const tangential = (pinionTorque * 1000) / meanRadius;

    const result: BevelGearResult = {
        ratio: input.gearTeeth / input.pinionTeeth,
        pinionPitchAngle_deg: gamma / DEG,
        gearPitchAngle_deg: 90 - gamma / DEG,
        pinionPitchDiameter_mm: dP,
        gearPitchDiameter_mm: dG,
        coneDistance_mm: cone,
        pinionMeanRadius_mm: meanRadius,
        pinionTorque_nm: pinionTorque,
        gearTorque_nm: (pinionTorque * input.gearTeeth) / input.pinionTeeth,
        tangentialForce_n: tangential,
        pinionRadialForce_n: tangential * Math.tan(phi) * Math.cos(gamma),
        pinionAxialForce_n: tangential * Math.tan(phi) * Math.sin(gamma),
        faceWidthRatio: input.faceWidth_mm / cone,
    };

    const warnings: string[] = [];
    if (result.faceWidthRatio > 1 / 3) warnings.push('Face width exceeds one third of the cone distance.');

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'gears.bevel-gear',
            engineVersion: WORM_BEVEL_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference: "Shigley's Mechanical Engineering Design, 10th ed., §13-7, §13-15, Example 13-8",
            methodologyCitation:
                'Straight bevel gear geometry and tooth force components at the mean pitch radius; no strength rating',
            assumptions: [
                'Straight teeth, shaft angle 90 degrees',
                'Resultant tooth force acts at the midpoint of the face width',
                'Friction in the mesh is neglected (power in = power out)',
            ],
            input,
            result,
            warnings,
        }),
    };
}
