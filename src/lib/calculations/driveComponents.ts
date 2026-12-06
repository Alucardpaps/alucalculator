/**
 * Drive components: coupling sizing, disc clutch / brake torque capacity and stopping
 * (energy, time, temperature rise).
 * Pure TypeScript — no React, no window, no document.
 *
 * Methodology (AGENTS.md §6.1):
 *  - Disc clutch / brake capacity — Scientific tier. Budynas & Nisbett, "Shigley's
 *    Mechanical Engineering Design", 10th ed., §16-5 "Frictional-Contact Axial Clutches":
 *    uniform wear  F = pi pa d (D - d) / 2,       T = F f (D + d) / 4          
 *    uniform pressure F = pi pa (D^2 - d^2) / 4,  T = F f (D^3 - d^3) / (3 (D^2 - d^2)) 
 *    times the number of friction surfaces N. The text states that for uniform wear the
 *    torque for a given pa and D is greatest at d = D / sqrt(3) = 0.577 D.
 *  - Stopping energy and temperature rise — Scientific tier. Same text, §16-9 "Energy
 *    Considerations" and §16-10 "Temperature Rise": E = I w^2 / 2 for a stop from w, and
 *    dT = E / (C_p m).
 *  - Coupling sizing — Heuristic tier. Required catalogue torque = nominal torque x
 *    service factor; service factors are application classes taken from coupling
 *    manufacturers' selection procedures (e.g. Rexnord / Falk, KTR). The factor is a user
 *    input, not a value claimed by this engine.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from '@/lib/calculations/engineTrace';

export const DRIVE_COMPONENTS_ENGINE_VERSION = '1.0.0';

/** Shigley §16-5: inner/outer diameter ratio that maximises uniform-wear torque. */
export const OPTIMAL_DIAMETER_RATIO = 1 / Math.sqrt(3);

export function nominalTorque_nm(power_kw: number, speed_rpm: number): number {
    requirePositive(power_kw, 'power_kw');
    requirePositive(speed_rpm, 'speed_rpm');
    return (power_kw * 1000 * 60) / (2 * Math.PI * speed_rpm);
}

// ───────────────────────────── Coupling ─────────────────────────────

export interface CouplingInput {
    readonly power_kw: number;
    readonly speed_rpm: number;
    /** Application service factor (>= 1), from the coupling maker's table. */
    readonly serviceFactor: number;
    /** Catalogue nominal torque of the candidate coupling, N*m (0 = no candidate yet). */
    readonly catalogTorque_nm: number;
}

export interface CouplingResult {
    readonly nominalTorque_nm: number;
    readonly requiredTorque_nm: number;
    /** Catalogue torque / required torque; >= 1 means the candidate is large enough. */
    readonly utilisationReserve: number | null;
    readonly adequate: boolean | null;
}

export function calculateCoupling(input: CouplingInput): { result: CouplingResult; metadata: EngineMetadata } {
    if (!(input.serviceFactor >= 1)) throw new Error('serviceFactor must be greater than or equal to 1');
    requireNonNegative(input.catalogTorque_nm, 'catalogTorque_nm');
    const tn = nominalTorque_nm(input.power_kw, input.speed_rpm);
    const required = tn * input.serviceFactor;
    const reserve = input.catalogTorque_nm > 0 ? input.catalogTorque_nm / required : null;
    const result: CouplingResult = {
        nominalTorque_nm: tn,
        requiredTorque_nm: required,
        utilisationReserve: reserve,
        adequate: reserve === null ? null : reserve >= 1,
    };
    const warnings = result.adequate === false ? ['Candidate coupling torque is below the required torque.'] : [];
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'motor-selection.coupling',
            engineVersion: DRIVE_COMPONENTS_ENGINE_VERSION,
            tier: 'Heuristic',
            standardReference: 'Coupling manufacturer selection procedure: T_required = T_nominal x service factor',
            methodologyCitation:
                'T_nominal = P / omega; required catalogue torque = T_nominal x application service factor supplied by the user from the maker table',
            assumptions: [
                'Steady power at the coupling speed; peak and reversing torques must be covered by the service factor',
                'Bore, speed and misalignment limits of the candidate coupling must be checked separately in its catalogue',
            ],
            input,
            result,
            warnings,
        }),
    };
}

// ───────────────────────────── Disc clutch / brake ─────────────────────────────

export type ClutchModel = 'uniform-wear' | 'uniform-pressure';

export interface DiscClutchInput {
    readonly model: ClutchModel;
    readonly outerDiameter_mm: number;
    readonly innerDiameter_mm: number;
    /** Maximum permissible lining pressure, MPa. */
    readonly maxPressure_mpa: number;
    readonly friction: number;
    /** Number of friction surfaces (pairs of faces in contact). */
    readonly frictionSurfaces: number;
    /** Torque the clutch / brake must transmit, N*m (0 = capacity only). */
    readonly requiredTorque_nm: number;
}

export interface DiscClutchResult {
    readonly actuatingForce_n: number;
    readonly torqueCapacity_nm: number;
    readonly diameterRatio: number;
    /** Capacity / required torque, or null when no requirement is given. */
    readonly safetyFactor: number | null;
}

export function calculateDiscClutch(input: DiscClutchInput): { result: DiscClutchResult; metadata: EngineMetadata } {
    requirePositive(input.outerDiameter_mm, 'outerDiameter_mm');
    requireNonNegative(input.innerDiameter_mm, 'innerDiameter_mm');
    requirePositive(input.maxPressure_mpa, 'maxPressure_mpa');
    requirePositive(input.friction, 'friction');
    requirePositive(input.frictionSurfaces, 'frictionSurfaces');
    requireNonNegative(input.requiredTorque_nm, 'requiredTorque_nm');
    const D = input.outerDiameter_mm;
    const d = input.innerDiameter_mm;
    if (d >= D) throw new Error('innerDiameter_mm must be smaller than outerDiameter_mm');
    const pa = input.maxPressure_mpa;
    const f = input.friction;

    let force: number;
    let torquePerSurface: number; // N*mm
    if (input.model === 'uniform-wear') {
        if (d <= 0) throw new Error('Uniform wear needs an inner diameter greater than zero (pa acts at d)');
        force = (Math.PI * pa * d * (D - d)) / 2;
        torquePerSurface = (force * f * (D + d)) / 4;
    } else {
        force = (Math.PI * pa * (D * D - d * d)) / 4;
        torquePerSurface = (force * f * (D ** 3 - d ** 3)) / (3 * (D * D - d * d));
    }
    const capacity = (torquePerSurface * input.frictionSurfaces) / 1000;
    const result: DiscClutchResult = {
        actuatingForce_n: force,
        torqueCapacity_nm: capacity,
        diameterRatio: d / D,
        safetyFactor: input.requiredTorque_nm > 0 ? capacity / input.requiredTorque_nm : null,
    };
    const warnings = result.safetyFactor !== null && result.safetyFactor < 1 ? ['Torque capacity is below the required torque.'] : [];
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'motor-selection.disc-clutch',
            engineVersion: DRIVE_COMPONENTS_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference: "Shigley's Mechanical Engineering Design, 10th ed., §16-5 (uniform wear / uniform pressure)",
            methodologyCitation:
                'Annular disc clutch or brake, uniform-wear or uniform-pressure model, multiplied by the number of friction surfaces',
            assumptions: [
                'Flat annular friction faces, constant coefficient of friction',
                'Uniform wear: maximum pressure at the inner diameter (worn-in, conservative)',
                'Uniform pressure: new, perfectly flat faces',
            ],
            input,
            result,
            warnings,
        }),
    };
}

// ───────────────────────────── Stopping (brake) ─────────────────────────────

export interface StoppingInput {
    /** Inertia reduced to the brake shaft, kg*m^2. */
    readonly inertia_kgm2: number;
    readonly initialSpeed_rpm: number;
    /** Brake torque available, N*m. */
    readonly brakeTorque_nm: number;
    /** Load torque that helps stopping (+) or drives on (-), N*m. */
    readonly loadTorque_nm: number;
    /** Mass of the parts that absorb the heat, kg. */
    readonly heatMass_kg: number;
    /** Specific heat of those parts, J/(kg*K). */
    readonly specificHeat_j_kgK: number;
}

export interface StoppingResult {
    readonly kineticEnergy_j: number;
    readonly deceleration_rad_s2: number;
    readonly stoppingTime_s: number;
    readonly stoppingAngle_rev: number;
    /** Heat absorbed by the brake (kinetic energy plus work of a driving load), J. */
    readonly brakeHeat_j: number;
    readonly temperatureRise_k: number;
}

export function calculateStopping(input: StoppingInput): { result: StoppingResult; metadata: EngineMetadata } {
    requirePositive(input.inertia_kgm2, 'inertia_kgm2');
    requirePositive(input.initialSpeed_rpm, 'initialSpeed_rpm');
    requirePositive(input.brakeTorque_nm, 'brakeTorque_nm');
    requirePositive(input.heatMass_kg, 'heatMass_kg');
    requirePositive(input.specificHeat_j_kgK, 'specificHeat_j_kgK');
    if (!Number.isFinite(input.loadTorque_nm)) throw new Error('loadTorque_nm must be a finite number');

    const omega = (2 * Math.PI * input.initialSpeed_rpm) / 60;
    const netTorque = input.brakeTorque_nm + input.loadTorque_nm;
    if (netTorque <= 0) throw new Error('Brake torque must exceed the driving load torque');
    const alpha = netTorque / input.inertia_kgm2;
    const time = omega / alpha;
    const angle = (omega * time) / 2; // rad
    const kinetic = (input.inertia_kgm2 * omega * omega) / 2;
    // Heat in the brake = brake torque x angle (load work helps or adds).
    const heat = input.brakeTorque_nm * angle;
    const result: StoppingResult = {
        kineticEnergy_j: kinetic,
        deceleration_rad_s2: alpha,
        stoppingTime_s: time,
        stoppingAngle_rev: angle / (2 * Math.PI),
        brakeHeat_j: heat,
        temperatureRise_k: heat / (input.heatMass_kg * input.specificHeat_j_kgK),
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'motor-selection.stopping',
            engineVersion: DRIVE_COMPONENTS_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference: "Shigley's Mechanical Engineering Design, 10th ed., §16-9 and §16-10",
            methodologyCitation:
                'Constant net torque deceleration; heat = brake torque x stopping angle; temperature rise dT = E / (m C_p) with no heat loss during the stop',
            assumptions: [
                'Constant brake and load torque during the stop',
                'All heat stays in the given mass during one stop (no convection), uniform temperature',
            ],
            input,
            result,
        }),
    };
}
