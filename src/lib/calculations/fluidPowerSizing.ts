/**
 * Fluid-power sizing: hydraulic power unit, pneumatic cylinder air consumption, valve flow
 * coefficients. Pure engine, no React or DOM.
 *
 * Units: mm, mm/s, N, bar (gauge unless named _abs), L/min, kW, m/s, K.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from './engineTrace';
import { PNEUMATIC_SERIES, findPneumaticSize, type PneumaticCylinderSize, type PneumaticSeries } from '@/data/mechanical/pneumaticCylinderSeries';

export const P_ATM_BAR = 1.013;
const areaMm2 = (d_mm: number) => (Math.PI * d_mm * d_mm) / 4;
/** mm² × mm/s → L/min */
const toLpm = (a_mm2: number, v_mm_s: number) => (a_mm2 * v_mm_s * 60) / 1e6;

// ─── 1. Hydraulic power unit ─────────────────────────────────────────────────

/** Heuristic recommended mean flow velocities (m/s), common hydraulics-trainer guidance. */
export const LINE_VELOCITY_LIMITS = {
    suction: { min: 0.5, max: 1.5 },
    pressure: { min: 3, max: 6 },
    return: { min: 1.5, max: 3 },
} as const;
export type HydraulicLine = keyof typeof LINE_VELOCITY_LIMITS;

export interface HydraulicUnitInput {
    readonly bore_mm: number;
    readonly rod_mm: number;
    readonly extendSpeed_mm_s: number;
    readonly retractSpeed_mm_s: number;
    readonly extendLoad_n: number;
    /** Cylinder mechanical efficiency (seal friction), default 0.95. */
    readonly cylinderEfficiency?: number;
    /** Line + valve pressure losses added to the load pressure (bar). */
    readonly pressureLosses_bar?: number;
    readonly pumpVolumetricEfficiency?: number;
    readonly pumpOverallEfficiency?: number;
    readonly motorEfficiency?: number;
    readonly motorSpeed_rpm: number;
    /** Tank volume = factor × pump flow per minute (Heuristic, typical 3–5). */
    readonly tankFactor?: number;
    readonly lineId_mm: Readonly<Record<HydraulicLine, number>>;
}

export interface LineCheck {
    readonly flow_lpm: number;
    readonly velocity_m_s: number;
    readonly ok: boolean;
}

export interface HydraulicUnitResult {
    readonly pistonArea_mm2: number;
    readonly annulusArea_mm2: number;
    readonly extendFlow_lpm: number;
    readonly retractFlow_lpm: number;
    readonly pumpFlow_lpm: number;
    readonly systemPressure_bar: number;
    readonly hydraulicPower_kw: number;
    readonly pumpShaftPower_kw: number;
    readonly motorInputPower_kw: number;
    readonly pumpDisplacement_cm3_rev: number;
    readonly tankVolume_l: number;
    readonly lines: Readonly<Record<HydraulicLine, LineCheck>>;
}

const lineVelocity = (q_lpm: number, id_mm: number) => q_lpm / 60000 / (areaMm2(id_mm) / 1e6);

export function calculateHydraulicUnit(input: HydraulicUnitInput): { result: HydraulicUnitResult; metadata: EngineMetadata } {
    requirePositive(input.bore_mm, 'Bore');
    requirePositive(input.rod_mm, 'Rod diameter');
    if (input.rod_mm >= input.bore_mm) throw new Error('Rod diameter must be smaller than the bore');
    requirePositive(input.extendSpeed_mm_s, 'Extend speed');
    requirePositive(input.retractSpeed_mm_s, 'Retract speed');
    requireNonNegative(input.extendLoad_n, 'Load');
    requirePositive(input.motorSpeed_rpm, 'Motor speed');
    const effs = {
        cyl: input.cylinderEfficiency ?? 0.95,
        vol: input.pumpVolumetricEfficiency ?? 0.92,
        tot: input.pumpOverallEfficiency ?? 0.85,
        mot: input.motorEfficiency ?? 0.9,
    };
    for (const [k, e] of Object.entries(effs)) if (!(e > 0 && e <= 1)) throw new Error(`Efficiency (${k}) must be in (0, 1]`);
    if (effs.tot > effs.vol) throw new Error('Overall pump efficiency cannot exceed the volumetric efficiency');
    const losses = input.pressureLosses_bar ?? 0;
    requireNonNegative(losses, 'Pressure losses');
    const tankFactor = input.tankFactor ?? 3;
    requirePositive(tankFactor, 'Tank factor');
    (['suction', 'pressure', 'return'] as const).forEach((l) => requirePositive(input.lineId_mm[l], `${l} line inner diameter`));

    const warnings: string[] = [];
    const A = areaMm2(input.bore_mm);
    const Aa = A - areaMm2(input.rod_mm);
    const qExt = toLpm(A, input.extendSpeed_mm_s);
    const qRet = toLpm(Aa, input.retractSpeed_mm_s);
    const qPump = Math.max(qExt, qRet);
    // 1 bar = 0.1 N/mm²
    const p = (input.extendLoad_n / (A * effs.cyl)) * 10 + losses;
    if (p > 350) warnings.push('System pressure above 350 bar: beyond common industrial hydraulic ratings.');
    const pHyd = (p * qPump) / 600;
    const pShaft = pHyd / effs.tot;
    // Return flow: rod side when extending, full bore when retracting.
    const qReturn = Math.max(toLpm(Aa, input.extendSpeed_mm_s), toLpm(A, input.retractSpeed_mm_s));
    const flows: Record<HydraulicLine, number> = { suction: qPump, pressure: qPump, return: qReturn };
    const lines = Object.fromEntries(
        (['suction', 'pressure', 'return'] as const).map((l) => {
            const v = lineVelocity(flows[l], input.lineId_mm[l]);
            const ok = v <= LINE_VELOCITY_LIMITS[l].max;
            return [l, { flow_lpm: flows[l], velocity_m_s: v, ok }];
        }),
    ) as Record<HydraulicLine, LineCheck>;
    if (!lines.suction.ok) warnings.push('Suction line velocity above 1.5 m/s: cavitation risk, increase the suction line diameter.');
    if (!lines.pressure.ok) warnings.push('Pressure line velocity above 6 m/s: high losses and noise, increase the line diameter.');
    if (!lines.return.ok) warnings.push('Return line velocity above 3 m/s: back pressure, increase the return line diameter.');
    if (qRet > qExt) warnings.push('Retract flow sets the pump size (fast retract on the annulus side).');

    const result: HydraulicUnitResult = {
        pistonArea_mm2: A,
        annulusArea_mm2: Aa,
        extendFlow_lpm: qExt,
        retractFlow_lpm: qRet,
        pumpFlow_lpm: qPump,
        systemPressure_bar: p,
        hydraulicPower_kw: pHyd,
        pumpShaftPower_kw: pShaft,
        motorInputPower_kw: pShaft / effs.mot,
        pumpDisplacement_cm3_rev: (qPump * 1000) / (input.motorSpeed_rpm * effs.vol),
        tankVolume_l: tankFactor * qPump,
        lines,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'hydraulic-power-unit',
            engineVersion: '1.0.0',
            tier: 'Heuristic',
            standardReference: 'Continuity Q = A·v and P = p·Q/600 (fluid-power basics, e.g. Bosch Rexroth, The Hydraulic Trainer Vol. 1); line velocities and tank size 3–5 × pump flow per minute are rules of thumb; cylinder areas per ISO 3320 bore/rod series',
            methodologyCitation: 'Q = A·v; p = F/(A·ηcyl) + Δp; Phyd = p·Q/600; Pshaft = Phyd/ηt; Vg = Q/(n·ηv)',
            assumptions: ['Pump sized for the larger of extend and retract flow', 'Load acts on the full piston area when extending', 'Tank volume and line velocity limits are rules of thumb'],
            input,
            result,
            warnings,
        }),
    };
}

// ─── 2a. Pneumatic air consumption ──────────────────────────────────────────

export interface AirConsumptionInput {
    readonly bore_mm: number;
    readonly rod_mm: number;
    readonly stroke_mm: number;
    readonly pressure_bar: number;
    readonly cyclesPerMin: number;
    readonly action: 'double' | 'single';
    /** Dead volume per side (ports, cushions, tubing), mm³. */
    readonly deadVolumePerSide_mm3?: number;
}

export interface AirConsumptionResult {
    readonly compressionRatio: number;
    /** Free-air (ANR, 1.013 bar) volume per cycle (L). */
    readonly freeAirPerCycle_l: number;
    readonly freeAirFlow_nl_min: number;
    readonly extendForceTheoretical_n: number;
    readonly retractForceTheoretical_n: number;
}

export function calculateAirConsumption(input: AirConsumptionInput): { result: AirConsumptionResult; metadata: EngineMetadata } {
    requirePositive(input.bore_mm, 'Bore');
    requireNonNegative(input.rod_mm, 'Rod diameter');
    if (input.rod_mm >= input.bore_mm) throw new Error('Rod diameter must be smaller than the bore');
    requirePositive(input.stroke_mm, 'Stroke');
    requirePositive(input.pressure_bar, 'Pressure');
    requireNonNegative(input.cyclesPerMin, 'Cycle rate');
    const dead = input.deadVolumePerSide_mm3 ?? 0;
    requireNonNegative(dead, 'Dead volume');
    const warnings: string[] = [];
    if (input.pressure_bar > 10) warnings.push('Pressure above 10 bar: beyond typical industrial pneumatic cylinder ratings.');
    const A = areaMm2(input.bore_mm);
    const Aa = A - areaMm2(input.rod_mm);
    const ratio = (input.pressure_bar + P_ATM_BAR) / P_ATM_BAR;
    const swept = A * input.stroke_mm + dead + (input.action === 'double' ? Aa * input.stroke_mm + dead : 0);
    const perCycle = (swept * ratio) / 1e6;
    const result: AirConsumptionResult = {
        compressionRatio: ratio,
        freeAirPerCycle_l: perCycle,
        freeAirFlow_nl_min: perCycle * input.cyclesPerMin,
        extendForceTheoretical_n: input.pressure_bar * 0.1 * A,
        retractForceTheoretical_n: input.action === 'double' ? input.pressure_bar * 0.1 * Aa : 0,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'pneumatic-air-consumption',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Isothermal free-air volume V0 = V·(p + patm)/patm, reference atmosphere per ISO 8778 (ANR); same method as the Festo / SMC air-consumption tables',
            methodologyCitation: 'Free air per stroke = A·s·(p + 1.013)/1.013; double-acting adds the annulus stroke',
            assumptions: ['Isothermal filling, no leakage', 'Full pressure reached every stroke', 'Single-acting: spring return uses no air'],
            input,
            result,
            warnings,
        }),
    };
}

// ─── 2b. Valve flow coefficients ────────────────────────────────────────────

export const CV_PER_KV = 1.156;

/** Liquid: Kv = Q·√(SG/Δp), Q in m³/h, Δp in bar (IEC 60534-2-1, non-choked turbulent liquid). */
export function liquidKv(flow_m3_h: number, dp_bar: number, specificGravity = 1): { kv: number; cv: number; metadata: EngineMetadata } {
    requirePositive(flow_m3_h, 'Flow');
    requirePositive(dp_bar, 'Pressure drop');
    requirePositive(specificGravity, 'Specific gravity');
    const kv = flow_m3_h * Math.sqrt(specificGravity / dp_bar);
    const result = { kv, cv: kv * CV_PER_KV };
    return {
        ...result,
        metadata: buildEngineMetadata({
            moduleName: 'valve-kv-liquid',
            engineVersion: '1.0.0',
            tier: 'Normative',
            standardReference: 'IEC 60534-2-1 (simplified: turbulent, non-choked liquid, no piping geometry factor); Cv = 1.156·Kv',
            methodologyCitation: 'Kv = Q·√(ρ/ρw / Δp)',
            assumptions: ['No cavitation or flashing (check FL for large Δp)', 'Fp = 1 (valve size equals pipe size)'],
            input: { flow_m3_h, dp_bar, specificGravity },
            result,
            warnings: [],
        }),
    };
}

export interface PneumaticValveInput {
    /** Required free-air flow (NL/min, ANR). */
    readonly flow_nl_min: number;
    readonly upstream_bar: number;
    readonly downstream_bar: number;
    /** Critical pressure ratio b (ISO 6358), typical 0.2–0.5. */
    readonly criticalRatio_b: number;
    readonly temperature_k?: number;
}

export interface PneumaticValveResult {
    readonly pressureRatio: number;
    readonly choked: boolean;
    /** Sonic conductance C needed, dm³/(s·bar). */
    readonly sonicConductance: number;
    /** Approximate Cv ≈ 5·C (catalogue rule of thumb, Heuristic). */
    readonly approxCv: number;
}

/**
 * ISO 6358 (1989 form): choked (p2/p1 ≤ b): Q = C·p1·√(293/T1);
 * subsonic: Q = C·p1·√(293/T1)·√(1 − ((p2/p1 − b)/(1 − b))²). Q in dm³/s ANR, p absolute bar.
 */
export function iso6358Flow_dm3_s(C: number, p1_abs: number, p2_abs: number, b: number, T_k = 293): number {
    const r = p2_abs / p1_abs;
    const base = C * p1_abs * Math.sqrt(293 / T_k);
    if (r <= b) return base;
    return base * Math.sqrt(1 - ((r - b) / (1 - b)) ** 2);
}

export function calculatePneumaticValve(input: PneumaticValveInput): { result: PneumaticValveResult; metadata: EngineMetadata } {
    requirePositive(input.flow_nl_min, 'Flow');
    requireNonNegative(input.upstream_bar, 'Upstream pressure');
    requireNonNegative(input.downstream_bar, 'Downstream pressure');
    if (!(input.downstream_bar < input.upstream_bar)) throw new Error('Downstream pressure must be below upstream pressure');
    if (!(input.criticalRatio_b > 0 && input.criticalRatio_b < 1)) throw new Error('Critical pressure ratio b must be in (0, 1)');
    const T = input.temperature_k ?? 293;
    requirePositive(T, 'Temperature');
    const p1 = input.upstream_bar + P_ATM_BAR;
    const p2 = input.downstream_bar + P_ATM_BAR;
    const unitFlow = iso6358Flow_dm3_s(1, p1, p2, input.criticalRatio_b, T);
    const C = input.flow_nl_min / 60 / unitFlow;
    const r = p2 / p1;
    const warnings: string[] = ['Cv ≈ 5·C is a catalogue rule of thumb; size with the C and b values from the valve data sheet.'];
    if (r > 0.95) warnings.push('Pressure drop below 5 % of upstream pressure: the required conductance becomes very sensitive to the drop.');
    const result: PneumaticValveResult = { pressureRatio: r, choked: r <= input.criticalRatio_b, sonicConductance: C, approxCv: 5 * C };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'valve-iso6358',
            engineVersion: '1.0.0',
            tier: 'Normative',
            standardReference: 'ISO 6358:1989 sonic conductance C and critical pressure ratio b (elliptic subsonic flow law; ISO 6358-1:2013 adds the exponent m, here m = 0.5)',
            methodologyCitation: 'Q = C·p1·√(293/T1)·√(1 − ((p2/p1 − b)/(1 − b))²), choked when p2/p1 ≤ b',
            assumptions: ['Flow at ANR reference conditions', 'Approximate Cv from C is Heuristic'],
            input,
            result,
            warnings,
        }),
    };
}

// ─── 3. Pneumatic cylinder: force, selection, buckling, impact energy ───────

/** Euler end conditions: effective length factor K (Euler cases 1–4). */
export type BucklingMounting = 'fixed-free' | 'pinned-pinned' | 'fixed-pinned' | 'fixed-fixed';
export const BUCKLING_K: Record<BucklingMounting, number> = {
    'fixed-free': 2,
    'pinned-pinned': 1,
    'fixed-pinned': 0.7,
    'fixed-fixed': 0.5,
};
/** Young's modulus of a steel piston rod, N/mm² (EN 1993-1-1 §3.2.6). */
export const ROD_E_MPA = 210000;

export interface PneumaticCylinderInput {
    readonly series: PneumaticSeries;
    readonly bore_mm: number;
    readonly stroke_mm: number;
    readonly pressure_bar: number;
    /** Required working force, N. */
    readonly load_n: number;
    /** Stroke in which the load acts. Extend = push (rod in compression). */
    readonly loadDirection: 'extend' | 'retract';
    /** Effective-to-theoretical force (seal friction), 0–1. */
    readonly efficiency?: number;
    /** Maximum load ratio F_load / F_effective (dynamic duty about 0.5). */
    readonly maxLoadRatio?: number;
    readonly mounting: BucklingMounting;
    readonly bucklingSafety?: number;
    readonly movingMass_kg: number;
    readonly endSpeed_mm_s: number;
    readonly cyclesPerMin: number;
    readonly strokeTime_s: number;
    readonly valveDrop_bar?: number;
    readonly criticalRatio_b?: number;
}

export interface PneumaticCheck {
    readonly id: 'force' | 'buckling' | 'energy' | 'pressure';
    readonly ok: boolean | null;
    readonly value: number;
    readonly limit: number;
}

export interface PneumaticCylinderResult {
    readonly size: PneumaticCylinderSize;
    readonly pistonArea_mm2: number;
    readonly annulusArea_mm2: number;
    readonly extendTheoretical_n: number;
    readonly retractTheoretical_n: number;
    readonly extendEffective_n: number;
    readonly retractEffective_n: number;
    readonly loadRatio: number;
    /** Smallest size of the series that carries the load within maxLoadRatio (null: none). */
    readonly recommendedBore_mm: number | null;
    readonly bucklingLength_mm: number;
    readonly eulerLoad_n: number;
    readonly permissibleAxialLoad_n: number;
    /** Longest stroke for which the full extend force stays below the permissible buckling load. */
    readonly maxStrokeForBuckling_mm: number;
    readonly impactEnergy_j: number;
    readonly freeAirPerCycle_nl: number;
    readonly airConsumption_nl_min: number;
    readonly peakFlow_nl_min: number;
    readonly requiredSonicConductance: number;
    readonly checks: readonly PneumaticCheck[];
}

/** Longest stroke for which an axial load stays below Euler / safety (WH counted in the free length). */
export function pneumaticMaxStroke(size: PneumaticCylinderSize, mounting: BucklingMounting, load_n: number, safety: number): number {
    const I = (Math.PI * size.rod_mm ** 4) / 64;
    const Lmax = (Math.PI * Math.sqrt((ROD_E_MPA * I) / (safety * Math.max(load_n, 1e-9)))) / BUCKLING_K[mounting];
    return Math.max(0, Lmax - (size.wh_mm ?? 0));
}

export function calculatePneumaticCylinder(input: PneumaticCylinderInput): { result: PneumaticCylinderResult; metadata: EngineMetadata } {
    const size = findPneumaticSize(input.series, input.bore_mm);
    if (!size) throw new Error(`Bore ${input.bore_mm} mm is not part of ${PNEUMATIC_SERIES[input.series].standard}`);
    requirePositive(input.stroke_mm, 'Stroke');
    requirePositive(input.pressure_bar, 'Pressure');
    requireNonNegative(input.load_n, 'Load');
    requireNonNegative(input.movingMass_kg, 'Moving mass');
    requireNonNegative(input.endSpeed_mm_s, 'End-position speed');
    requireNonNegative(input.cyclesPerMin, 'Cycle rate');
    requirePositive(input.strokeTime_s, 'Stroke time');
    const eta = input.efficiency ?? 0.9;
    const lrMax = input.maxLoadRatio ?? 0.5;
    const S = input.bucklingSafety ?? 3.5;
    const dp = input.valveDrop_bar ?? 1;
    if (!(eta > 0 && eta <= 1)) throw new Error('Efficiency must be in (0, 1]');
    if (!(lrMax > 0 && lrMax <= 1)) throw new Error('Maximum load ratio must be in (0, 1]');
    requirePositive(S, 'Buckling safety factor');
    if (!(dp > 0 && dp < input.pressure_bar)) throw new Error('Valve pressure drop must be between 0 and the supply pressure');

    const warnings: string[] = [];
    const A = areaMm2(input.bore_mm);
    const Aa = A - areaMm2(size.rod_mm);
    const fExtT = input.pressure_bar * 0.1 * A;
    const fRetT = input.pressure_bar * 0.1 * Aa;
    const fExt = fExtT * eta;
    const fRet = fRetT * eta;
    const fAvail = input.loadDirection === 'extend' ? fExt : fRet;
    const loadRatio = input.load_n / fAvail;

    // Selection: smallest size of the series whose effective force carries the load within lrMax.
    const pick = PNEUMATIC_SERIES[input.series].sizes.find((s) => {
        const a = areaMm2(s.bore_mm) - (input.loadDirection === 'retract' ? areaMm2(s.rod_mm) : 0);
        return input.load_n <= lrMax * eta * input.pressure_bar * 0.1 * a;
    });

    // Buckling: the rod is checked against the full effective extend force (a blocked load sees it all);
    // free length = stroke + WH.
    const I = (Math.PI * size.rod_mm ** 4) / 64;
    const Lk = BUCKLING_K[input.mounting] * (input.stroke_mm + (size.wh_mm ?? 0));
    const Fcr = (Math.PI ** 2 * ROD_E_MPA * I) / (Lk * Lk);
    const Fperm = Fcr / S;
    const maxStroke = pneumaticMaxStroke(size, input.mounting, fExt, S);

    const Ekin = 0.5 * input.movingMass_kg * (input.endSpeed_mm_s / 1000) ** 2;

    const air = calculateAirConsumption({
        bore_mm: input.bore_mm, rod_mm: size.rod_mm, stroke_mm: input.stroke_mm,
        pressure_bar: input.pressure_bar, cyclesPerMin: input.cyclesPerMin, action: 'double',
    }).result;
    const peakFlow = (((A * input.stroke_mm) / input.strokeTime_s) * air.compressionRatio * 60) / 1e6; // NL/min
    const valve = calculatePneumaticValve({
        flow_nl_min: Math.max(peakFlow, 1e-6), upstream_bar: input.pressure_bar,
        downstream_bar: input.pressure_bar - dp, criticalRatio_b: input.criticalRatio_b ?? 0.3,
    }).result;

    const checks: PneumaticCheck[] = [
        { id: 'force', ok: loadRatio <= lrMax, value: loadRatio, limit: lrMax },
        { id: 'buckling', ok: fExt <= Fperm, value: fExt, limit: Fperm },
        { id: 'energy', ok: size.maxImpactEnergy_j === null ? null : Ekin <= size.maxImpactEnergy_j, value: Ekin, limit: size.maxImpactEnergy_j ?? Number.NaN },
        { id: 'pressure', ok: input.pressure_bar <= size.maxPressure_bar, value: input.pressure_bar, limit: size.maxPressure_bar },
    ];
    if (loadRatio > lrMax) warnings.push('Load ratio above the limit: choose a larger bore or raise the pressure.');
    if (fExt > Fperm) warnings.push('Piston rod buckling: shorten the stroke, choose a stiffer mounting or a larger bore.');
    if (size.maxImpactEnergy_j !== null && Ekin > size.maxImpactEnergy_j) warnings.push('Impact energy above the cushioning limit: slow the end position or fit external shock absorbers.');
    if (size.maxImpactEnergy_j === null) warnings.push('No catalogue impact-energy limit for this size: check the maker data sheet.');
    if (input.pressure_bar > size.maxPressure_bar) warnings.push('Pressure above the rated range of this series.');

    const result: PneumaticCylinderResult = {
        size,
        pistonArea_mm2: A,
        annulusArea_mm2: Aa,
        extendTheoretical_n: fExtT,
        retractTheoretical_n: fRetT,
        extendEffective_n: fExt,
        retractEffective_n: fRet,
        loadRatio,
        recommendedBore_mm: pick ? pick.bore_mm : null,
        bucklingLength_mm: Lk,
        eulerLoad_n: Fcr,
        permissibleAxialLoad_n: Fperm,
        maxStrokeForBuckling_mm: maxStroke,
        impactEnergy_j: Ekin,
        freeAirPerCycle_nl: air.freeAirPerCycle_l,
        airConsumption_nl_min: air.freeAirFlow_nl_min,
        peakFlow_nl_min: peakFlow,
        requiredSonicConductance: valve.sonicConductance,
        checks,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'pneumatic-cylinder',
            engineVersion: '1.0.0',
            tier: 'Normative',
            standardReference: `${PNEUMATIC_SERIES[input.series].standard} (bore and piston rod series); impact-energy limits Festo DSBC PPVA catalogue; free air per ISO 8778 (ANR); valve per ISO 6358; Euler buckling with K = 2 / 1 / 0.7 / 0.5`,
            methodologyCitation:
                'F = p·A·η (retract on the annulus area); load ratio ≤ limit; Fcr = π²EI/(K·(s + WH))², permissible Fcr/S; E = ½mv² ≤ catalogue limit; peak flow = A·s/t·(p + 1.013)/1.013',
            assumptions: [
                'η (seal friction) and the load-ratio limit are design inputs (Heuristic; catalogues advise a factor of about 2 on the theoretical force for moving loads)',
                'Buckling free length = stroke + WH, steel rod E = 210 GPa; the rod is checked against the full extend force (blocked load)',
                'Double-acting cylinder, isothermal filling, no leakage',
            ],
            input,
            result: { ...result, size: size.bore_mm },
            warnings,
        }),
    };
}
