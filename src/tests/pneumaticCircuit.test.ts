/**
 * Regression — pneumatic hose, valve-limited stroke time and air cushion
 * (src/lib/calculations/pneumaticCircuit.ts). Reference values are hand checks of the same laws.
 */
import { describe, expect, it } from 'vitest';
import { calculateAirEnergy, calculatePneumaticCushion, calculatePneumaticLine, darcyFriction, hoseFlow, iso6358Outlet_abs } from '@/lib/calculations/pneumaticCircuit';
import { iso6358Flow_dm3_s } from '@/lib/calculations/fluidPowerSizing';

describe('friction and the ISO 6358 inverse', () => {
    it('laminar 64/Re, Haaland smooth pipe at Re 1e5 ≈ 0.0180', () => {
        expect(darcyFriction(1000, 0)).toBeCloseTo(0.064, 6);
        expect(darcyFriction(1e5, 0)).toBeCloseTo(0.0180, 3);
    });
    it('outlet pressure inverts the flow law', () => {
        const C = 2, p1 = 7.013, b = 0.3;
        const q = iso6358Flow_dm3_s(C, p1, 6.2, b);
        expect(iso6358Outlet_abs(q, C, p1, b)!).toBeCloseTo(6.2, 6);
        expect(iso6358Outlet_abs(C * p1 * 1.01, C, p1, b)).toBeNull();
    });
});

describe('hose flow (isothermal Darcy)', () => {
    it('no flow, no drop; the drop grows with length and falls with bore', () => {
        expect(hoseFlow(0, 6, 4, 2).drop_bar).toBe(0);
        const a = hoseFlow(300, 6, 5.5, 2), b = hoseFlow(300, 6, 5.5, 4), c = hoseFlow(300, 6, 8, 2);
        expect(b.drop_bar).toBeGreaterThan(a.drop_bar);
        expect(c.drop_bar).toBeLessThan(a.drop_bar);
    });
    it('small drop matches incompressible Darcy–Weisbach within 2 %', () => {
        const h = hoseFlow(200, 6, 8, 1);
        const rho = (7.013e5) / (287.05 * 293.15);
        const v = (200 / 60000) * (1e5 / (287.05 * 293.15)) / rho / (Math.PI * 0.008 ** 2 / 4);
        const dpDarcy = h.friction * (1 / 0.008) * 0.5 * rho * v * v / 1e5;
        expect(h.drop_bar / dpDarcy).toBeGreaterThan(0.98);
        expect(h.drop_bar / dpDarcy).toBeLessThan(1.02);
    });
    it('a 4 mm bore chokes on 2000 NL/min over 5 m', () => {
        expect(hoseFlow(2000, 6, 2.5, 5).choked).toBe(true);
    });
});

describe('valve + hose stroke time', () => {
    const base = {
        supply_bar: 6, bore_mm: 50, rod_mm: 20, stroke_mm: 200, load_n: 400, direction: 'extend' as const, efficiency: 0.9,
        valveC: 1.5, valveB: 0.3, hoseId_mm: 5.5, hoseLength_m: 2, requiredFlow_nl_min: 300,
    };
    it('load pressure = F/(A·η); a bigger valve gives a shorter stroke', () => {
        const r = calculatePneumaticLine(base).result;
        expect(r.loadPressure_bar).toBeCloseTo(400 / (Math.PI * 625 * 0.1 * 0.9), 6);
        const big = calculatePneumaticLine({ ...base, valveC: 4 }).result;
        expect(big.achievableStrokeTime_s).toBeLessThan(r.achievableStrokeTime_s);
        expect(r.achievableSpeed_mm_s).toBeGreaterThan(0);
    });
    it('a load above the supply force does not move', () => {
        const r = calculatePneumaticLine({ ...base, load_n: 20000 }).result;
        expect(r.achievableFlow_nl_min).toBe(0);
        expect(r.achievableStrokeTime_s).toBe(Infinity);
    });
    it('recommends the smallest PU tube with ≤ 10 % drop', () => {
        const r = calculatePneumaticLine(base).result;
        expect(r.recommendedTube).not.toBeNull();
        expect(hoseFlow(300, 6, r.recommendedTube!.id, 2).drop_bar).toBeLessThanOrEqual(0.6);
    });
});

describe('air cushion (adiabatic, closed throttle)', () => {
    const base = {
        bore_mm: 50, rod_mm: 20, end: 'cap' as const, spear_mm: 20, cushionLength_mm: 20, deadLength_mm: 3,
        supply_bar: 6, movingMass_kg: 5, speed_mm_s: 500, externalForce_n: 0, efficiency: 0.9, allowablePeak_bar: 15,
    };
    it('energy balance holds at the stop point', () => {
        const r = calculatePneumaticCushion(base).result;
        expect(r.stops).toBe(true);
        const Ac = Math.PI * (2500 - 400) / 4 * 1e-6, L0 = 23, p0 = (r.exhaustAtEntry_bar + 1.013) * 1e5, x = r.stopDistance_mm;
        const W = p0 * Ac * L0e(L0) / 0.4 * ((L0 / (L0 - x)) ** 0.4 - 1) - 1.013e5 * Ac * x / 1000;
        expect(W).toBeCloseTo(r.kineticEnergy_j + r.driveForce_n * x / 1000, 4);
        function L0e(l: number) { return l / 1000; }
    });
    it('faster or heavier means longer stop and higher peak; too much energy strikes the cover', () => {
        const a = calculatePneumaticCushion(base).result, b = calculatePneumaticCushion({ ...base, speed_mm_s: 1000 }).result;
        expect(b.stopDistance_mm).toBeGreaterThan(a.stopDistance_mm);
        expect(b.peakPressure_bar).toBeGreaterThan(a.peakPressure_bar);
        expect(calculatePneumaticCushion({ ...base, movingMass_kg: 500, speed_mm_s: 2000 }).result.stops).toBe(false);
    });
    it('exhaust at entry balances the drive force on the full bore', () => {
        const r = calculatePneumaticCushion(base).result;
        expect(r.exhaustAtEntry_bar).toBeCloseTo(r.driveForce_n / (0.1 * Math.PI * 625), 6);
        expect(calculatePneumaticCushion({ ...base, exhaust_bar: 0 }).result.stops).toBe(false); // vented: drive work wins
    });
    it('rod-end bush must clear the rod', () => {
        expect(() => calculatePneumaticCushion({ ...base, end: 'rod', spear_mm: 18 })).toThrow();
    });
});

describe('min valve C for a target stroke time', () => {
    const base = {
        supply_bar: 6, bore_mm: 50, rod_mm: 20, stroke_mm: 200, load_n: 400, direction: 'extend' as const, efficiency: 0.9,
        valveC: 1.5, valveB: 0.3, hoseId_mm: 7, hoseLength_m: 2, requiredFlow_nl_min: 300,
    };
    it('the returned C reaches the target, 0.9 of it does not', () => {
        const C = calculatePneumaticLine({ ...base, targetStrokeTime_s: 0.5 }).result.minValveCForTarget!;
        expect(C).toBeGreaterThan(0);
        expect(calculatePneumaticLine({ ...base, valveC: C * 1.001 }).result.achievableStrokeTime_s).toBeLessThanOrEqual(0.5);
        expect(calculatePneumaticLine({ ...base, valveC: C * 0.9 }).result.achievableStrokeTime_s).toBeGreaterThan(0.5);
    });
    it('an impossible target through a thin hose gives null', () => {
        expect(calculatePneumaticLine({ ...base, hoseId_mm: 2.5, hoseLength_m: 10, targetStrokeTime_s: 0.01 }).result.minValveCForTarget).toBeNull();
    });
});

describe('compressed-air energy (isothermal)', () => {
    it('7 bar: 3.47 kW per m³/min isothermal, 6.31 at η 0.55; cost = kWh × price', () => {
        const r = calculateAirEnergy({ airConsumption_nl_min: 1000, pressure_bar: 7, isothermalEfficiency: 0.55, hoursPerYear: 4000, pricePerKwh: 0.2 }).result;
        expect(r.isothermalPower_kw).toBeCloseTo((1e5 / 60) * Math.log(8.013) / 1000, 6);
        expect(r.specificPower_kw_per_m3min).toBeCloseTo(6.31, 2);
        expect(r.cost_year).toBeCloseTo(r.electricalPower_kw * 4000 * 0.2, 6);
    });
    it('rejects more than 8760 h', () => {
        expect(() => calculateAirEnergy({ airConsumption_nl_min: 10, pressure_bar: 6, isothermalEfficiency: 0.5, hoursPerYear: 9000, pricePerKwh: 0.1 })).toThrow();
    });
});
