/**
 * Pneumatic circuit sizing beyond the cylinder itself: supply hose pressure drop, achievable
 * stroke time through a valve of known sonic conductance, and the air cushion at the end position.
 * Pure engine, no React or DOM.
 *
 * Units: mm, mm/s, N, bar (gauge unless named _abs), NL/min (ANR), m, J.
 *
 * Methodology tiers:
 * - Hose: Scientific — isothermal compressible pipe flow with Darcy friction
 *   (Shapiro, "The Dynamics and Thermodynamics of Compressible Fluid Flow", 1953, ch. 6;
 *   Crane TP-410 eq. 1-6), friction factor Haaland (J. Fluids Eng. 105, 1983) / 64/Re laminar.
 * - Stroke time: Scientific — ISO 6358 flow law through the valve in series with the hose,
 *   quasi-steady constant-speed model (chamber pressure = load pressure).
 * - Cushion: Scientific — adiabatic compression of the trapped ideal gas (κ = 1.4) with an
 *   energy balance against kinetic energy plus drive work; closed throttle (upper bound on pressure).
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative, requirePositive } from './engineTrace';
import { P_ATM_BAR, iso6358Flow_dm3_s } from './fluidPowerSizing';

/** Specific gas constant of dry air, J/(kg·K). */
export const R_AIR = 287.05;
/** Dynamic viscosity of air at 20 °C, Pa·s. */
export const MU_AIR = 1.81e-5;
/** ANR reference (ISO 8778): 100 kPa, 20 °C. */
export const ANR_P_PA = 1e5;
export const ANR_T_K = 293.15;
const RHO_ANR = ANR_P_PA / (R_AIR * ANR_T_K);
const areaMm2 = (d: number) => (Math.PI * d * d) / 4;

/**
 * Common polyurethane tube sizes, OD × wall (mm), as designated by the makers (e.g. Festo PUN-6x1).
 * The bore follows from the designation: ID = OD − 2·wall.
 */
export const PU_TUBES: readonly { readonly od: number; readonly wall: number }[] = [
    { od: 4, wall: 0.75 }, { od: 6, wall: 1 }, { od: 8, wall: 1.25 }, { od: 10, wall: 1.5 }, { od: 12, wall: 2 }, { od: 16, wall: 2.5 },
];
export const tubeId = (t: { od: number; wall: number }) => Number((t.od - 2 * t.wall).toFixed(2));

/** Darcy friction factor: 64/Re laminar (Re < 2300), Haaland 1983 otherwise. */
export function darcyFriction(re: number, relRoughness: number): number {
    if (re <= 0) return 0;
    if (re < 2300) return 64 / re;
    const x = -1.8 * Math.log10((relRoughness / 3.7) ** 1.11 + 6.9 / re);
    return 1 / (x * x);
}

export interface HoseFlowResult {
    readonly inlet_bar: number;
    readonly outlet_bar: number;
    readonly drop_bar: number;
    readonly reynolds: number;
    readonly friction: number;
    /** Mean velocity at the outlet, m/s. */
    readonly outletVelocity_m_s: number;
    /** Isothermal choking (Mach 1/√κ at the outlet) reached: the hose cannot carry this flow. */
    readonly choked: boolean;
}

/**
 * Isothermal flow in a straight hose: p1² − p2² = G²·R·T·(f·L/D + 2·ln(p1/p2)), G = ṁ/A.
 * Solved for p2 by bisection. Pressures in absolute bar inside, gauge at the interface.
 */
export function hoseFlow(flow_nl_min: number, inlet_bar: number, id_mm: number, length_m: number, roughness_mm = 0.0015, T_k = 293.15): HoseFlowResult {
    requireNonNegative(flow_nl_min, 'Flow');
    requirePositive(id_mm, 'Hose bore');
    requireNonNegative(length_m, 'Hose length');
    const D = id_mm / 1000;
    const A = (Math.PI * D * D) / 4;
    const mdot = (flow_nl_min / 60000) * RHO_ANR;
    const G = mdot / A;
    const re = (G * D) / MU_AIR;
    const f = darcyFriction(re, roughness_mm / id_mm);
    const p1 = (inlet_bar + P_ATM_BAR) * 1e5;
    const K = G * G * R_AIR * T_k;
    const residual = (p2: number) => p1 * p1 - p2 * p2 - K * ((f * length_m) / D + 2 * Math.log(p1 / p2));
    // isothermal choking: outlet velocity = √(R·T/κ) ⇔ p2* = G·√(R·T/κ)·... (ρ2 = p2/RT, v2 = G/ρ2)
    const vStar = Math.sqrt((R_AIR * T_k) / 1.4);
    const p2Star = (G * R_AIR * T_k) / vStar;
    let lo = Math.max(p2Star, 1), hi = p1, choked = false;
    if (flow_nl_min === 0 || length_m === 0) {
        lo = hi = p1;
    } else if (residual(lo) < 0) {
        choked = true; // friction demands more than the choked outlet allows
    } else {
        for (let i = 0; i < 100; i++) {
            const mid = (lo + hi) / 2;
            if (residual(mid) > 0) lo = mid; else hi = mid;
        }
    }
    const p2 = choked ? p2Star : (lo + hi) / 2;
    const v2 = p2 > 0 ? (G * R_AIR * T_k) / p2 : Infinity;
    return {
        inlet_bar,
        outlet_bar: p2 / 1e5 - P_ATM_BAR,
        drop_bar: (p1 - p2) / 1e5,
        reynolds: re,
        friction: f,
        outletVelocity_m_s: v2,
        choked,
    };
}

/** Valve outlet pressure (absolute bar) for a flow Q (dm³/s ANR) through C, b from p1 (ISO 6358 inverted). */
export function iso6358Outlet_abs(Q_dm3_s: number, C: number, p1_abs: number, b: number, T_k = 293): number | null {
    const qMax = C * p1_abs * Math.sqrt(293 / T_k);
    if (Q_dm3_s > qMax) return null;
    const x = Q_dm3_s / qMax;
    return p1_abs * (b + (1 - b) * Math.sqrt(Math.max(0, 1 - x * x)));
}

// ─── Valve + hose + stroke time ─────────────────────────────────────────────

export interface PneumaticLineInput {
    readonly supply_bar: number;
    readonly bore_mm: number;
    readonly rod_mm: number;
    readonly stroke_mm: number;
    readonly load_n: number;
    readonly direction: 'extend' | 'retract';
    /** Seal-friction efficiency used for the cylinder, 0–1. */
    readonly efficiency: number;
    /** Valve sonic conductance C, dm³/(s·bar), and critical pressure ratio b (data sheet). */
    readonly valveC: number;
    readonly valveB: number;
    readonly hoseId_mm: number;
    readonly hoseLength_m: number;
    /** Flow the hose must carry for the requested stroke time, NL/min (peak flow of the cylinder sizing). */
    readonly requiredFlow_nl_min: number;
    /** Optional target stroke time, s: the result then gives the smallest valve C that reaches it. */
    readonly targetStrokeTime_s?: number;
}

export interface PneumaticLineResult {
    /** Chamber gauge pressure that holds the load at constant speed. */
    readonly loadPressure_bar: number;
    /** Steady flow the valve + hose deliver at that chamber pressure, NL/min (0: cannot move the load). */
    readonly achievableFlow_nl_min: number;
    readonly achievableSpeed_mm_s: number;
    readonly achievableStrokeTime_s: number;
    readonly hoseAtRequiredFlow: HoseFlowResult;
    /** Smallest listed PU tube that keeps the hose drop at the required flow ≤ 0.1·supply, or null. */
    readonly recommendedTube: { readonly od: number; readonly id: number } | null;
    /** Smallest valve C (same b, hose and load) that reaches the target stroke time; null when none up to 100 does, or no target. */
    readonly minValveCForTarget: number | null;
}

/** Steady stroke speed (mm/s) through valve C in series with the hose at the load pressure; 0 if the load cannot move. */
function strokeSpeed(input: PneumaticLineInput, C: number, A_mm2: number, pLoad: number): { q: number; speed: number } {
    if (!(pLoad < input.supply_bar)) return { q: 0, speed: 0 };
    const p1 = input.supply_bar + P_ATM_BAR;
    // Cylinder-end pressure for a given flow: valve (ISO 6358) then hose (isothermal Darcy).
    const endPressure = (q_nl_min: number): number | null => {
        const pv = iso6358Outlet_abs(q_nl_min / 60, C, p1, input.valveB);
        if (pv === null) return null;
        const h = hoseFlow(q_nl_min, pv - P_ATM_BAR, input.hoseId_mm, input.hoseLength_m);
        return h.choked ? null : h.outlet_bar;
    };
    let lo = 0, hi = C * p1 * 60; // choked valve limit, NL/min
    for (let i = 0; i < 80; i++) {
        const mid = (lo + hi) / 2;
        const pe = endPressure(mid);
        if (pe !== null && pe >= pLoad) lo = mid; else hi = mid;
    }
    // Free air → chamber volume flow at the load pressure (isothermal): V̇ = Q_ANR · p_ANR / p_chamber.
    const pChAbs = pLoad + P_ATM_BAR;
    const speed = lo > 0 ? ((lo / 60000) * (ANR_P_PA / 1e5 / pChAbs)) / (A_mm2 * 1e-6) * 1000 : 0;
    return { q: lo, speed };
}

export function calculatePneumaticLine(input: PneumaticLineInput): { result: PneumaticLineResult; metadata: EngineMetadata } {
    requirePositive(input.supply_bar, 'Supply pressure');
    requirePositive(input.bore_mm, 'Bore');
    requirePositive(input.stroke_mm, 'Stroke');
    requireNonNegative(input.load_n, 'Load');
    requirePositive(input.valveC, 'Valve C');
    requirePositive(input.hoseId_mm, 'Hose bore');
    requireNonNegative(input.hoseLength_m, 'Hose length');
    requireNonNegative(input.requiredFlow_nl_min, 'Required flow');
    if (!(input.valveB > 0 && input.valveB < 1)) throw new Error('Critical pressure ratio b must be in (0, 1)');
    if (!(input.efficiency > 0 && input.efficiency <= 1)) throw new Error('Efficiency must be in (0, 1]');
    if (!(input.rod_mm >= 0 && input.rod_mm < input.bore_mm)) throw new Error('Rod must be smaller than the bore');

    const warnings: string[] = [];
    const A = input.direction === 'extend' ? areaMm2(input.bore_mm) : areaMm2(input.bore_mm) - areaMm2(input.rod_mm);
    const pLoad = input.load_n / (A * 0.1 * input.efficiency); // gauge bar
    const p1 = input.supply_bar + P_ATM_BAR;

    const { q: qAch, speed } = strokeSpeed(input, input.valveC, A, pLoad);
    if (!(pLoad < input.supply_bar)) warnings.push('The load needs at least the supply pressure: the cylinder cannot move it.');
    const time = speed > 0 ? input.stroke_mm / speed : Infinity;

    const pvReq = iso6358Outlet_abs(input.requiredFlow_nl_min / 60, input.valveC, p1, input.valveB);
    const hoseReq = hoseFlow(input.requiredFlow_nl_min, (pvReq ?? p1) - P_ATM_BAR, input.hoseId_mm, input.hoseLength_m);
    if (pvReq === null) warnings.push('The valve cannot pass the required flow even choked: choose a larger C.');
    if (hoseReq.choked) warnings.push('The hose chokes at the required flow: choose a larger bore or a shorter hose.');
    else if (hoseReq.drop_bar > 0.1 * input.supply_bar) warnings.push('Hose pressure drop above 10 % of the supply pressure.');

    let minC: number | null = null;
    const target = input.targetStrokeTime_s;
    if (target !== undefined && target > 0 && pLoad < input.supply_bar) {
        const reaches = (C: number) => { const v = strokeSpeed(input, C, A, pLoad).speed; return v > 0 && input.stroke_mm / v <= target; };
        if (reaches(100)) {
            let lo = 0.001, hi = 100;
            for (let i = 0; i < 60; i++) { const m = Math.sqrt(lo * hi); if (reaches(m)) hi = m; else lo = m; }
            minC = hi;
        } else {
            warnings.push('No valve up to C = 100 reaches the target stroke time with this hose: the hose or the load limits the speed.');
        }
    }

    const tube = PU_TUBES.find((t) => {
        const h = hoseFlow(input.requiredFlow_nl_min, input.supply_bar, tubeId(t), input.hoseLength_m);
        return !h.choked && h.drop_bar <= 0.1 * input.supply_bar;
    });

    const result: PneumaticLineResult = {
        loadPressure_bar: pLoad,
        achievableFlow_nl_min: qAch,
        achievableSpeed_mm_s: speed,
        achievableStrokeTime_s: time,
        hoseAtRequiredFlow: hoseReq,
        recommendedTube: tube ? { od: tube.od, id: tubeId(tube) } : null,
        minValveCForTarget: minC,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'pneumatic-line',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference:
                'ISO 6358 valve flow law (C, b); isothermal compressible pipe flow with Darcy friction (Shapiro 1953 ch. 6, Crane TP-410 eq. 1-6); Haaland 1983 friction factor; ANR per ISO 8778',
            methodologyCitation:
                'p_load = F/(A·η); min C for a target time by bisection on the same model; Q from valve (ISO 6358) in series with the hose p1² − p2² = G²RT(fL/D + 2 ln p1/p2) at cylinder-end pressure = p_load; v = Q·p_ANR/(p·A); t = s/v',
            assumptions: [
                'Quasi-steady constant speed: chamber pressure equals the load pressure; filling and acceleration time not included (real stroke time is longer)',
                'Exhaust side vents freely to atmosphere (no meter-out throttle, no back pressure)',
                'Straight hose, smooth PU wall (ε = 0.0015 mm), 20 °C; fittings not included',
                'Tube recommendation: drop ≤ 10 % of supply pressure at the required flow (Heuristic limit)',
            ],
            input,
            result: { ...result, achievableStrokeTime_s: Number.isFinite(time) ? time : -1 },
            warnings,
        }),
    };
}

// ─── Air cushion ─────────────────────────────────────────────────────────────

export interface PneumaticCushionInput {
    readonly bore_mm: number;
    readonly rod_mm: number;
    /** End position being cushioned: cap end (piston area) or rod end (annulus area). */
    readonly end: 'cap' | 'rod';
    /** Cushion spear (cap end) or cushion bush (rod end) diameter, mm. */
    readonly spear_mm: number;
    readonly cushionLength_mm: number;
    /** Trapped length left when the piston touches the cover (dead volume / chamber area), mm. */
    readonly deadLength_mm: number;
    readonly supply_bar: number;
    /** Exhaust-chamber gauge pressure when the spear enters the cushion (0 = vented). */
    /** Omitted: the back pressure that balances the drive force at constant speed before the cushion. */
    readonly exhaust_bar?: number;
    readonly movingMass_kg: number;
    readonly speed_mm_s: number;
    /** External force along the motion (+ pushes into the end position, − resists), N. */
    readonly externalForce_n: number;
    readonly efficiency: number;
    /** Allowed peak gauge pressure in the cushion chamber, bar. */
    readonly allowablePeak_bar: number;
    readonly kappa?: number;
}

export interface PneumaticCushionResult {
    readonly chamberArea_mm2: number;
    readonly exhaustAtEntry_bar: number;
    readonly kineticEnergy_j: number;
    readonly driveForce_n: number;
    /** Energy the closed cushion can take over its full length minus the drive work, J. */
    readonly capacity_j: number;
    readonly stops: boolean;
    readonly stopDistance_mm: number;
    readonly peakPressure_bar: number;
    readonly meanDeceleration_m_s2: number;
    readonly ok: boolean;
}

export function calculatePneumaticCushion(input: PneumaticCushionInput): { result: PneumaticCushionResult; metadata: EngineMetadata } {
    requirePositive(input.bore_mm, 'Bore');
    requirePositive(input.cushionLength_mm, 'Cushion length');
    requirePositive(input.deadLength_mm, 'Dead length');
    requireNonNegative(input.movingMass_kg, 'Moving mass');
    requireNonNegative(input.speed_mm_s, 'Speed');
    requireNonNegative(input.supply_bar, 'Supply pressure');
    requirePositive(input.allowablePeak_bar, 'Allowable peak pressure');
    if (!(input.efficiency > 0 && input.efficiency <= 1)) throw new Error('Efficiency must be in (0, 1]');
    const kappa = input.kappa ?? 1.4;
    const Abore = areaMm2(input.bore_mm), Arod = areaMm2(input.rod_mm);
    // Cushion chamber: cap end = bore − spear; rod end = bore − bush (bush ≥ rod).
    const Ac = Abore - areaMm2(input.spear_mm);
    if (!(Ac > 0)) throw new Error('Cushion spear / bush must be smaller than the bore');
    if (input.end === 'rod' && input.spear_mm < input.rod_mm) throw new Error('Rod-end cushion bush must be at least the rod diameter');
    // Drive side: moving into the cap end the supply acts on the annulus, into the rod end on the piston.
    const Adrive = input.end === 'cap' ? Abore - Arod : Abore;
    const Fdrive = input.supply_bar * 0.1 * Adrive * input.efficiency + input.externalForce_n; // N

    // Before the cushion the piston runs at constant speed, so the exhaust side balances the drive force
    // on its full area (bore at the cap end, annulus at the rod end).
    const Aexh = input.end === 'cap' ? Abore : Abore - Arod;
    const exhaust = input.exhaust_bar ?? Math.max(0, Fdrive / (0.1 * Aexh));
    requireNonNegative(exhaust, 'Exhaust pressure');
    const p0 = (exhaust + P_ATM_BAR) * 1e5; // Pa abs
    const pAtm = P_ATM_BAR * 1e5;
    const L0 = input.cushionLength_mm + input.deadLength_mm; // mm
    const A_m2 = Ac * 1e-6;
    // Net gas work over x (m): adiabatic compression minus atmosphere on the other side of nothing —
    // the gas force on the piston is (p − p_atm)·Ac, so subtract p_atm·Ac·x.
    const gasWork = (x_mm: number) => {
        const V0 = A_m2 * L0 * 1e-3, V = A_m2 * (L0 - x_mm) * 1e-3;
        return (p0 * V0) / (kappa - 1) * ((V0 / V) ** (kappa - 1) - 1) - pAtm * A_m2 * x_mm * 1e-3;
    };
    const pressureAt = (x_mm: number) => p0 * (L0 / (L0 - x_mm)) ** kappa / 1e5 - P_ATM_BAR;
    const Ek = 0.5 * input.movingMass_kg * (input.speed_mm_s / 1000) ** 2;
    const surplus = (x_mm: number) => gasWork(x_mm) - Ek - Fdrive * x_mm * 1e-3;
    const capacity = gasWork(input.cushionLength_mm) - Fdrive * input.cushionLength_mm * 1e-3;

    let stops = false, xStop = input.cushionLength_mm;
    if (Ek === 0) { stops = true; xStop = 0; }
    else if (surplus(input.cushionLength_mm) >= 0) {
        stops = true;
        let lo = 0, hi = input.cushionLength_mm;
        for (let i = 0; i < 100; i++) { const m = (lo + hi) / 2; if (surplus(m) >= 0) hi = m; else lo = m; }
        xStop = hi;
    }
    const peak = pressureAt(xStop);
    const decel = stops && xStop > 0 ? (input.speed_mm_s / 1000) ** 2 / (2 * xStop / 1000) : Infinity;
    const ok = stops && peak <= input.allowablePeak_bar;
    const warnings: string[] = [];
    if (!stops) warnings.push('The cushion does not absorb the energy: the piston strikes the cover. Lower the speed or mass, lengthen the cushion or fit a shock absorber.');
    if (stops && peak > input.allowablePeak_bar) warnings.push('Peak cushion pressure above the allowed value: open the throttle further or reduce speed.');
    warnings.push('Closed-throttle limit: the throttle screw bleeds air, which lengthens the stop and lowers the peak; set it on the machine.');

    const result: PneumaticCushionResult = {
        chamberArea_mm2: Ac,
        exhaustAtEntry_bar: exhaust,
        kineticEnergy_j: Ek,
        driveForce_n: Fdrive,
        capacity_j: capacity,
        stops,
        stopDistance_mm: xStop,
        peakPressure_bar: peak,
        meanDeceleration_m_s2: decel,
        ok,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'pneumatic-cushion',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Ideal-gas adiabatic compression pV^κ = const (κ = 1.4) with an energy balance (any thermodynamics text, e.g. Çengel & Boles, Thermodynamics, ch. 4 and 7)',
            methodologyCitation:
                'W_gas(x) = p0·V0/(κ−1)·((V0/V)^(κ−1) − 1) − p_atm·A·x; stop where W_gas = ½mv² + F_drive·x; p_peak = p0·(L0/(L0 − x))^κ',
            assumptions: [
                'Exhaust pressure at cushion entry: given, or the constant-speed force balance F_drive / A_exhaust',
                'Throttle closed and no seal leakage (upper bound on peak pressure, lower bound on stop distance)',
                'Adiabatic (fast) compression; cushion seal closes as soon as the spear enters',
                'Spear / bush diameter and dead length are design inputs (Heuristic defaults: spear = rod, dead length 3 mm)',
            ],
            input,
            result: { ...result, meanDeceleration_m_s2: Number.isFinite(decel) ? decel : -1 },
            warnings,
        }),
    };
}

// ─── Compressed-air energy and cost ─────────────────────────────────────────

export interface AirEnergyInput {
    /** Mean free-air consumption, NL/min (ANR). */
    readonly airConsumption_nl_min: number;
    /** Compressor discharge gauge pressure, bar. */
    readonly pressure_bar: number;
    /** Isothermal efficiency of the compressor package (isothermal power / electrical input), 0–1. */
    readonly isothermalEfficiency: number;
    readonly hoursPerYear: number;
    /** Electricity price per kWh (any currency). */
    readonly pricePerKwh: number;
}

export interface AirEnergyResult {
    readonly isothermalPower_kw: number;
    readonly electricalPower_kw: number;
    /** Electrical input per free-air flow, kW per m³/min — compare with the compressor data sheet. */
    readonly specificPower_kw_per_m3min: number;
    readonly energy_kwh_year: number;
    readonly cost_year: number;
}

/**
 * Isothermal compression power P_iso = p0·V̇0·ln(p/p0) (ideal gas, the minimum work of any compressor);
 * electrical input = P_iso / η_iso.
 */
export function calculateAirEnergy(input: AirEnergyInput): { result: AirEnergyResult; metadata: EngineMetadata } {
    requireNonNegative(input.airConsumption_nl_min, 'Air consumption');
    requirePositive(input.pressure_bar, 'Pressure');
    requireNonNegative(input.hoursPerYear, 'Hours per year');
    requireNonNegative(input.pricePerKwh, 'Electricity price');
    if (!(input.isothermalEfficiency > 0 && input.isothermalEfficiency <= 1)) throw new Error('Isothermal efficiency must be in (0, 1]');
    if (input.hoursPerYear > 8760) throw new Error('A year has at most 8760 hours');
    const ratio = (input.pressure_bar + P_ATM_BAR) / (ANR_P_PA / 1e5);
    const perM3min = (ANR_P_PA / 60) * Math.log(ratio) / 1000; // isothermal kW per m³/min of free air
    const Piso = perM3min * (input.airConsumption_nl_min / 1000);
    const Pel = Piso / input.isothermalEfficiency;
    const kwh = Pel * input.hoursPerYear;
    const result: AirEnergyResult = {
        isothermalPower_kw: Piso,
        electricalPower_kw: Pel,
        specificPower_kw_per_m3min: perM3min / input.isothermalEfficiency,
        energy_kwh_year: kwh,
        cost_year: kwh * input.pricePerKwh,
    };
    const warnings: string[] = [];
    if (input.isothermalEfficiency > 0.75) warnings.push('Isothermal efficiency above 0.75 is optimistic for an industrial compressor package; check the data sheet specific power.');
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'pneumatic-air-energy',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Isothermal compression work of an ideal gas (any thermodynamics text, e.g. Çengel & Boles ch. 7); ANR per ISO 8778; package specific power to compare with ISO 1217 Annex C / CAGI data sheets',
            methodologyCitation: 'P_iso = p0·V̇0·ln(p/p0); P_el = P_iso/η_iso; E = P_el·h; cost = E·price',
            assumptions: [
                'Mean consumption over the operating hours; leakage and pressure-drop losses not included',
                'η_iso is a design input (Heuristic default 0.55, about 6.3 kW per m³/min at 7 bar)',
            ],
            input,
            result,
            warnings,
        }),
    };
}
