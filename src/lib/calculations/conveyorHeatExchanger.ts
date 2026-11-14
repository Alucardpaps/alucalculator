/**
 * Belt conveyor drive (simplified ISO 5048 / DIN 22101 C·f method) and heat exchanger
 * (LMTD and ε-NTU). Pure engine, no React or DOM.
 *
 * Conveyor: F_U = C·f·L·g·[m_R + (2·m_B + m_G)·cos δ] + H·g·m_G (+ extra resistances),
 *   m_G = Q / (3.6·v). Eytelwein: T1/T2 ≤ e^(μθ), T2,min = F_U / (e^(μθ) − 1).
 * Heat exchanger: Q = U·A·F·ΔT_lm; ε-NTU relations per Incropera & DeWitt, Fundamentals of
 *   Heat and Mass Transfer, Table 11.3.
 *
 * Units: m, m/s, kg/m, t/h, N, kW, mm, W, W/(m²·K), m², °C, K.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from './engineTrace';

const G = 9.81;

// ─── Belt conveyor ───────────────────────────────────────────────────────────

export interface ConveyorInput {
    readonly length_m: number;
    /** Lift height (positive up), m. */
    readonly lift_m: number;
    readonly beltSpeed_m_s: number;
    readonly capacity_t_h: number;
    /** Belt mass per metre (one run), kg/m. */
    readonly beltMass_kg_m: number;
    /** Rotating idler mass per metre (carry + return), kg/m. */
    readonly idlerMass_kg_m: number;
    /** Artificial friction factor f (typical 0.02). */
    readonly frictionFactor: number;
    /** Secondary-resistance coefficient C from the ISO 5048 / DIN 22101 length table. */
    readonly coefficientC: number;
    /** Special resistances (skirts, scrapers, ploughs), N. */
    readonly specialResistances_n?: number;
    readonly drumDiameter_mm: number;
    readonly wrapAngle_deg: number;
    readonly frictionCoefficient: number;
    readonly driveEfficiency: number;
}

export interface ConveyorResult {
    readonly loadPerMetre_kg_m: number;
    readonly inclination_deg: number;
    readonly mainResistance_n: number;
    readonly liftResistance_n: number;
    readonly effectivePull_n: number;
    readonly drumPower_kw: number;
    readonly motorPower_kw: number;
    readonly drumSpeed_rpm: number;
    readonly drumTorque_nm: number;
    readonly eytelweinFactor: number;
    readonly tightSideTension_n: number;
    readonly slackSideTension_n: number;
}

export function calculateConveyor(input: ConveyorInput): { result: ConveyorResult; metadata: EngineMetadata } {
    requirePositive(input.length_m, 'Conveyor length');
    requirePositive(input.beltSpeed_m_s, 'Belt speed');
    requireNonNegative(input.capacity_t_h, 'Capacity');
    requireNonNegative(input.beltMass_kg_m, 'Belt mass');
    requireNonNegative(input.idlerMass_kg_m, 'Idler mass');
    requirePositive(input.frictionFactor, 'Friction factor f');
    if (!(input.coefficientC >= 1 && input.coefficientC <= 10)) throw new Error('Coefficient C must be between 1 and 10');
    requirePositive(input.drumDiameter_mm, 'Drum diameter');
    if (!(input.wrapAngle_deg > 0 && input.wrapAngle_deg <= 360)) throw new Error('Wrap angle must be in (0°, 360°]');
    requirePositive(input.frictionCoefficient, 'Drum friction coefficient');
    if (!(input.driveEfficiency > 0 && input.driveEfficiency <= 1)) throw new Error('Drive efficiency must be in (0, 1]');
    if (Math.abs(input.lift_m) >= input.length_m) throw new Error('Lift must be smaller than the conveyor length');
    const special = input.specialResistances_n ?? 0;
    const warnings: string[] = [];
    const mG = input.capacity_t_h / (3.6 * input.beltSpeed_m_s);
    const delta = Math.asin(input.lift_m / input.length_m);
    if (Math.abs(delta) > (18 * Math.PI) / 180) warnings.push('Inclination above 18°: material roll-back likely on a smooth belt.');
    if (input.length_m < 80) warnings.push('Conveyor shorter than 80 m: the C-factor method is less reliable; a detailed resistance sum is preferred.');
    const main = input.coefficientC * input.frictionFactor * input.length_m * G * (input.idlerMass_kg_m + (2 * input.beltMass_kg_m + mG) * Math.cos(delta));
    const lift = input.lift_m * G * mG;
    const FU = main + lift + special;
    if (FU <= 0) warnings.push('Effective pull is negative or zero: regenerative (downhill) conveyor, braking is needed.');
    const e = Math.exp(input.frictionCoefficient * ((input.wrapAngle_deg * Math.PI) / 180));
    const pull = Math.max(FU, 0);
    const T2 = pull / (e - 1);
    const pDrum = (FU * input.beltSpeed_m_s) / 1000;
    const result: ConveyorResult = {
        loadPerMetre_kg_m: mG,
        inclination_deg: (delta * 180) / Math.PI,
        mainResistance_n: main,
        liftResistance_n: lift,
        effectivePull_n: FU,
        drumPower_kw: pDrum,
        motorPower_kw: pDrum / input.driveEfficiency,
        drumSpeed_rpm: (input.beltSpeed_m_s * 60000) / (Math.PI * input.drumDiameter_mm),
        drumTorque_nm: (FU * input.drumDiameter_mm) / 2000,
        eytelweinFactor: e,
        tightSideTension_n: T2 + pull,
        slackSideTension_n: T2,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'belt-conveyor-drive',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Simplified ISO 5048:1989 / DIN 22101 main-resistance method with secondary-resistance coefficient C (C entered from the standard\'s length table); Eytelwein (capstan) belt friction',
            methodologyCitation: 'F_U = C·f·L·g·[m_R + (2m_B + m_G)cos δ] + H·g·m_G + F_S; T2 = F_U/(e^(μθ) − 1)',
            assumptions: ['Steady running (no start-up acceleration)', 'Single drive drum, no take-up dynamics', 'f and C are user inputs from the standard tables'],
            input,
            result,
            warnings,
        }),
    };
}

// ─── Heat exchanger ──────────────────────────────────────────────────────────

export type HxArrangement = 'counter' | 'parallel' | 'shell-tube-1-2' | 'crossflow-unmixed';

export function logMeanTemperatureDifference(dt1: number, dt2: number): number {
    if (!(dt1 > 0 && dt2 > 0)) throw new Error('Terminal temperature differences must be positive (temperature cross)');
    return Math.abs(dt1 - dt2) < 1e-9 ? dt1 : (dt1 - dt2) / Math.log(dt1 / dt2);
}

/** Effectiveness ε(NTU, Cr), Incropera Table 11.3 (crossflow both unmixed: approximate closed form). */
export function effectiveness(ntu: number, cr: number, arrangement: HxArrangement): number {
    requireNonNegative(ntu, 'NTU');
    if (!(cr >= 0 && cr <= 1)) throw new Error('Capacity ratio Cr must be in [0, 1]');
    if (cr === 0) return 1 - Math.exp(-ntu);
    switch (arrangement) {
        case 'counter':
            if (Math.abs(cr - 1) < 1e-12) return ntu / (1 + ntu);
            return (1 - Math.exp(-ntu * (1 - cr))) / (1 - cr * Math.exp(-ntu * (1 - cr)));
        case 'parallel':
            return (1 - Math.exp(-ntu * (1 + cr))) / (1 + cr);
        case 'shell-tube-1-2': {
            const s = Math.sqrt(1 + cr * cr);
            const x = Math.exp(-ntu * s);
            return 2 / (1 + cr + (s * (1 + x)) / (1 - x));
        }
        case 'crossflow-unmixed':
            return 1 - Math.exp((Math.pow(ntu, 0.22) / cr) * (Math.exp(-cr * Math.pow(ntu, 0.78)) - 1));
    }
}

export interface HxInput {
    readonly arrangement: HxArrangement;
    readonly hotInlet_c: number;
    readonly coldInlet_c: number;
    /** Heat capacity rates ṁ·cp (W/K). */
    readonly hotCapacityRate_w_k: number;
    readonly coldCapacityRate_w_k: number;
    readonly overallU_w_m2k: number;
    /** Rating mode: known area. Sizing mode: target hot outlet temperature. */
    readonly mode: 'rating' | 'sizing';
    readonly area_m2?: number;
    readonly hotOutletTarget_c?: number;
    /** LMTD correction factor F for multipass / crossflow (1 for pure counter/parallel). */
    readonly correctionF?: number;
}

export interface HxResult {
    readonly duty_w: number;
    readonly hotOutlet_c: number;
    readonly coldOutlet_c: number;
    readonly lmtd_k: number;
    readonly area_m2: number;
    readonly ntu: number;
    readonly capacityRatio: number;
    readonly effectiveness: number;
}

export function calculateHeatExchanger(input: HxInput): { result: HxResult; metadata: EngineMetadata } {
    requirePositive(input.hotCapacityRate_w_k, 'Hot capacity rate');
    requirePositive(input.coldCapacityRate_w_k, 'Cold capacity rate');
    requirePositive(input.overallU_w_m2k, 'Overall U');
    if (!(input.hotInlet_c > input.coldInlet_c)) throw new Error('Hot inlet must be warmer than cold inlet');
    const F = input.correctionF ?? 1;
    if (!(F > 0 && F <= 1)) throw new Error('Correction factor F must be in (0, 1]');
    const warnings: string[] = [];
    const Ch = input.hotCapacityRate_w_k;
    const Cc = input.coldCapacityRate_w_k;
    const Cmin = Math.min(Ch, Cc);
    const Cr = Cmin / Math.max(Ch, Cc);
    const qMax = Cmin * (input.hotInlet_c - input.coldInlet_c);
    if ((input.arrangement === 'shell-tube-1-2' || input.arrangement === 'crossflow-unmixed') && F === 1) {
        warnings.push('Multipass / crossflow with F = 1: the LMTD shown is the counterflow value; ε-NTU result already includes the arrangement.');
    }

    let q: number;
    let area: number;
    if (input.mode === 'rating') {
        requirePositive(input.area_m2 ?? NaN, 'Area');
        area = input.area_m2!;
        const ntu = (input.overallU_w_m2k * area) / Cmin;
        q = effectiveness(ntu, Cr, input.arrangement) * qMax;
    } else {
        const tho = input.hotOutletTarget_c;
        if (tho === undefined || !Number.isFinite(tho)) throw new Error('Hot outlet target is required in sizing mode');
        if (!(tho < input.hotInlet_c && tho > input.coldInlet_c)) throw new Error('Hot outlet target must lie between the two inlet temperatures');
        q = Ch * (input.hotInlet_c - tho);
        area = NaN;
    }
    const hotOut = input.hotInlet_c - q / Ch;
    const coldOut = input.coldInlet_c + q / Cc;
    const parallel = input.arrangement === 'parallel';
    const dt1 = parallel ? input.hotInlet_c - input.coldInlet_c : input.hotInlet_c - coldOut;
    const dt2 = parallel ? hotOut - coldOut : hotOut - input.coldInlet_c;
    const lmtd = logMeanTemperatureDifference(dt1, dt2);
    if (input.mode === 'sizing') area = q / (input.overallU_w_m2k * F * lmtd);
    const ntu = (input.overallU_w_m2k * area) / Cmin;
    const result: HxResult = {
        duty_w: q,
        hotOutlet_c: hotOut,
        coldOutlet_c: coldOut,
        lmtd_k: lmtd,
        area_m2: area,
        ntu,
        capacityRatio: Cr,
        effectiveness: q / qMax,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'heat-exchanger-lmtd-ntu',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Incropera & DeWitt, Fundamentals of Heat and Mass Transfer, ch. 11 (LMTD §11.3, ε-NTU Table 11.3); LMTD correction factor F from TEMA / Bowman charts entered by the user',
            methodologyCitation: 'Q = U·A·F·ΔT_lm (sizing); Q = ε(NTU, Cr)·Cmin·(Th,i − Tc,i) (rating)',
            assumptions: ['Constant U and specific heats', 'No phase change, no heat loss to surroundings', 'Crossflow both-unmixed ε is the standard approximate formula'],
            input,
            result,
            warnings,
        }),
    };
}
