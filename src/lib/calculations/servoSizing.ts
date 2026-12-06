/**
 * Servo / motor sizing with inertia matching — pure engine.
 *
 * Load inertia reflected to the motor through a ball screw or a belt/pulley and a gearbox,
 * symmetric trapezoidal move profile, peak and RMS torque over the cycle, inertia ratio check.
 * Screw shaft inertia uses the steel density of the LinearMotion engine (single source).
 *
 * Units: kg, mm, s, N, N·m, kg·m², rpm.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { SCREW_STEEL_DENSITY_KG_MM3 } from '@/modules/mechanical/LinearMotion/engine';
import { buildEngineMetadata, requireNonNegative, requirePositive } from './engineTrace';

/** Solid cylinder J = π·ρ·L·D⁴/32 (kg·m²); dimensions in mm, density in kg/mm³. */
export function cylinderInertia_kgm2(diameter_mm: number, length_mm: number, density_kg_mm3 = SCREW_STEEL_DENSITY_KG_MM3): number {
    return ((Math.PI * density_kg_mm3 * length_mm * diameter_mm ** 4) / 32) * 1e-6;
}

export type ServoTransmission =
    | { readonly kind: 'screw'; readonly lead_mm: number; readonly screwDiameter_mm: number; readonly screwLength_mm: number; readonly efficiency: number }
    | { readonly kind: 'belt'; readonly pulleyDiameter_mm: number; readonly pulleyInertia_kgm2: number; readonly efficiency: number };

export interface ServoSizingInput {
    readonly loadMass_kg: number;
    /** Constant external force along the axis (friction + process), N. */
    readonly externalForce_n: number;
    readonly transmission: ServoTransmission;
    /** Gear ratio i = motor speed / drive shaft speed (1 = direct). */
    readonly gearRatio: number;
    readonly gearEfficiency?: number;
    /** Gearbox inertia referred to the motor shaft (kg·m²). */
    readonly gearInertia_kgm2?: number;
    readonly motorInertia_kgm2: number;
    readonly moveDistance_mm: number;
    readonly moveTime_s: number;
    /** Acceleration time as a fraction of move time (deceleration equal), 0 < x ≤ 0.5. */
    readonly accelFraction: number;
    readonly dwellTime_s: number;
    /** Allowed load/motor inertia ratio (Heuristic, default 10). */
    readonly maxInertiaRatio?: number;
}

export interface ServoSizingResult {
    readonly peakLinearSpeed_mm_s: number;
    readonly acceleration_m_s2: number;
    readonly motorSpeed_rpm: number;
    readonly loadInertiaAtMotor_kgm2: number;
    readonly totalInertia_kgm2: number;
    readonly inertiaRatio: number;
    readonly inertiaRatioOk: boolean;
    readonly loadTorque_nm: number;
    readonly accelTorque_nm: number;
    readonly peakTorque_nm: number;
    readonly decelTorque_nm: number;
    readonly rmsTorque_nm: number;
    readonly peakPower_kw: number;
}

export function calculateServoSizing(input: ServoSizingInput): { result: ServoSizingResult; metadata: EngineMetadata } {
    requirePositive(input.loadMass_kg, 'Load mass');
    requireNonNegative(input.externalForce_n, 'External force');
    requirePositive(input.gearRatio, 'Gear ratio');
    requirePositive(input.motorInertia_kgm2, 'Motor inertia');
    requirePositive(input.moveDistance_mm, 'Move distance');
    requirePositive(input.moveTime_s, 'Move time');
    requireNonNegative(input.dwellTime_s, 'Dwell time');
    if (!(input.accelFraction > 0 && input.accelFraction <= 0.5)) throw new Error('Acceleration fraction must be in (0, 0.5]');
    const etaG = input.gearEfficiency ?? 1;
    const tr = input.transmission;
    if (!(tr.efficiency > 0 && tr.efficiency <= 1) || !(etaG > 0 && etaG <= 1)) throw new Error('Efficiencies must be in (0, 1]');
    const Jg = input.gearInertia_kgm2 ?? 0;
    requireNonNegative(Jg, 'Gear inertia');
    const ratioMax = input.maxInertiaRatio ?? 10;
    const warnings: string[] = [];

    // Linear travel per drive-shaft radian (m/rad) and transmission inertia at the drive shaft.
    let k_m_per_rad: number;
    let jDrive: number;
    if (tr.kind === 'screw') {
        requirePositive(tr.lead_mm, 'Lead');
        requirePositive(tr.screwDiameter_mm, 'Screw diameter');
        requirePositive(tr.screwLength_mm, 'Screw length');
        k_m_per_rad = tr.lead_mm / 1000 / (2 * Math.PI);
        jDrive = cylinderInertia_kgm2(tr.screwDiameter_mm, tr.screwLength_mm);
    } else {
        requirePositive(tr.pulleyDiameter_mm, 'Pulley diameter');
        requireNonNegative(tr.pulleyInertia_kgm2, 'Pulley inertia');
        k_m_per_rad = tr.pulleyDiameter_mm / 2000;
        jDrive = 2 * tr.pulleyInertia_kgm2; // drive + idler pulley
    }
    const i = input.gearRatio;
    const jLoadDrive = input.loadMass_kg * k_m_per_rad ** 2 + jDrive;
    const jLoadMotor = jLoadDrive / (i * i) + Jg;
    const jTotal = jLoadMotor + input.motorInertia_kgm2;

    const t = input.moveTime_s;
    const ta = input.accelFraction * t;
    const vMax = input.moveDistance_mm / 1000 / (t - ta); // m/s, symmetric trapezoid
    const a = vMax / ta;
    const omegaMax = (vMax / k_m_per_rad) * i; // rad/s at motor
    const alpha = (a / k_m_per_rad) * i;
    const eta = tr.efficiency * etaG;
    const tLoad = (input.externalForce_n * k_m_per_rad) / (i * eta);
    const tAcc = jTotal * alpha;
    const tPeak = tAcc + tLoad;
    const tDec = tLoad - tAcc;
    const tc = t - 2 * ta;
    const cycle = t + input.dwellTime_s;
    const rms = Math.sqrt((tPeak ** 2 * ta + tLoad ** 2 * tc + tDec ** 2 * ta) / cycle);
    const ratio = jLoadMotor / input.motorInertia_kgm2;
    const ok = ratio <= ratioMax;
    if (!ok) warnings.push('Load-to-motor inertia ratio exceeds the allowed value: expect poor tuning; add gear reduction or choose a higher-inertia motor.');
    if (tr.kind === 'screw' && vMax > 2) warnings.push('Linear speed above 2 m/s with a screw: check the screw critical speed (Linear motion tool).');

    const result: ServoSizingResult = {
        peakLinearSpeed_mm_s: vMax * 1000,
        acceleration_m_s2: a,
        motorSpeed_rpm: (omegaMax * 60) / (2 * Math.PI),
        loadInertiaAtMotor_kgm2: jLoadMotor,
        totalInertia_kgm2: jTotal,
        inertiaRatio: ratio,
        inertiaRatioOk: ok,
        loadTorque_nm: tLoad,
        accelTorque_nm: tAcc,
        peakTorque_nm: tPeak,
        decelTorque_nm: tDec,
        rmsTorque_nm: rms,
        peakPower_kw: (tPeak * omegaMax) / 1000,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'servo-inertia-sizing',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Rigid-body dynamics: reflected inertia J = m·(l/2π)² (screw) or m·r² (belt), divided by i²; trapezoidal profile and RMS torque as in servo-maker sizing guides (e.g. Siemens / Yaskawa motion sizing manuals); inertia-ratio limit is a rule of thumb',
            methodologyCitation: 'T_peak = J_total·α + T_load; T_rms = √(Σ T²·t / t_cycle); ratio = J_load,motor / J_motor',
            assumptions: ['Rigid transmission, no backlash', 'Constant external force; friction assists braking', 'Belt drive: two equal pulleys (drive + idler)'],
            input,
            result,
            warnings,
        }),
    };
}
