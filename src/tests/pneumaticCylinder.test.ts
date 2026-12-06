/**
 * Regression — pneumatic cylinder data (src/data/mechanical/pneumaticCylinderSeries.ts) and engine
 * (calculatePneumaticCylinder in src/lib/calculations/fluidPowerSizing.ts).
 * Reference values: Festo DSBC (ISO 15552) catalogue table — rod, KK, EE, 6 bar forces, impact
 * energy; Fenitsa ISO 15552 bore chart for 160–320; hand calculations for buckling, energy, air.
 */
import { describe, expect, it } from 'vitest';
import { ISO_15552_SIZES, ISO_6432_SIZES, nearestIso15552 } from '@/data/mechanical/pneumaticCylinderSeries';
import { calculatePneumaticCylinder, pneumaticMaxStroke, type PneumaticCylinderInput } from '@/lib/calculations/fluidPowerSizing';
import { boreOptionsFor, snapBoreAndRod } from '@/modules/mechanical/CylinderDesign/engine';

/** Festo DSBC catalogue, 6 bar theoretical force (N). */
const DSBC_6BAR: Record<number, [number, number]> = {
    32: [483, 415], 40: [754, 633], 50: [1178, 990], 63: [1870, 1682], 80: [3016, 2721], 100: [4712, 4418], 125: [7363, 6881],
};

const base: PneumaticCylinderInput = {
    series: 'iso15552', bore_mm: 50, stroke_mm: 500, pressure_bar: 6, load_n: 400, loadDirection: 'extend',
    efficiency: 0.9, maxLoadRatio: 0.5, mounting: 'fixed-free', bucklingSafety: 3.5,
    movingMass_kg: 5, endSpeed_mm_s: 500, cyclesPerMin: 10, strokeTime_s: 1, valveDrop_bar: 1,
};

describe('ISO 15552 series data', () => {
    it('bores 32–320 and piston rod diameters', () => {
        expect(ISO_15552_SIZES.map((s) => s.bore_mm)).toEqual([32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 320]);
        expect(ISO_15552_SIZES.map((s) => s.rod_mm)).toEqual([12, 16, 20, 20, 25, 25, 32, 40, 40, 50, 63]);
    });
    it('rod threads KK and ports EE', () => {
        expect(ISO_15552_SIZES.map((s) => s.rodThread)).toEqual(['M10×1.25', 'M12×1.25', 'M16×1.5', 'M16×1.5', 'M20×1.5', 'M20×1.5', 'M27×2', 'M36×2', 'M36×2', 'M42×2', 'M48×2']);
        expect(ISO_15552_SIZES.map((s) => s.port)).toEqual(['G1/8', 'G1/4', 'G1/4', 'G3/8', 'G3/8', 'G1/2', 'G1/2', 'G3/4', 'G3/4', 'G1', 'G1']);
    });
    it('Festo DSBC impact energy limits 32–125', () => {
        expect(ISO_15552_SIZES.slice(0, 7).map((s) => s.maxImpactEnergy_j)).toEqual([0.4, 0.7, 1, 1.3, 1.8, 2.5, 3.3]);
    });
    it('ISO 6432 bores 8–25 with KK and EE', () => {
        expect(ISO_6432_SIZES.map((s) => s.bore_mm)).toEqual([8, 10, 12, 16, 20, 25]);
        expect(ISO_6432_SIZES.map((s) => s.rodThread)).toEqual(['M4', 'M4', 'M6', 'M6', 'M8', 'M10×1.25']);
        expect(ISO_6432_SIZES.map((s) => s.port)).toEqual(['M5', 'M5', 'M5', 'M5', 'G1/8', 'G1/8']);
    });
    it('nearest ISO 15552 size', () => {
        expect(nearestIso15552(60).bore_mm).toBe(63);
        expect(nearestIso15552(10).bore_mm).toBe(32);
    });
});

describe('forces at 6 bar against the Festo DSBC catalogue (η = 1)', () => {
    for (const bore of [32, 40, 50, 63, 80, 100, 125]) {
        it(`Ø${bore}: extend ${DSBC_6BAR[bore][0]} N, retract ${DSBC_6BAR[bore][1]} N`, () => {
            const { result: r } = calculatePneumaticCylinder({ ...base, bore_mm: bore, efficiency: 1, stroke_mm: 50 });
            expect(Math.abs(r.extendTheoretical_n - DSBC_6BAR[bore][0])).toBeLessThan(1);
            expect(Math.abs(r.retractTheoretical_n - DSBC_6BAR[bore][1])).toBeLessThan(1);
        });
    }
    it('Ø160 and Ø320 against the Fenitsa chart (1206 kg, 4823 kg push; 1 kg ≈ 10 N)', () => {
        expect(calculatePneumaticCylinder({ ...base, bore_mm: 160, stroke_mm: 50 }).result.extendTheoretical_n / 10).toBeCloseTo(1206, -1);
        expect(calculatePneumaticCylinder({ ...base, bore_mm: 320, stroke_mm: 50 }).result.extendTheoretical_n / 10).toBeCloseTo(4823, -1);
    });
    it('effective force = η × theoretical', () => {
        const { result: r } = calculatePneumaticCylinder(base);
        expect(r.extendEffective_n).toBeCloseTo(0.9 * r.extendTheoretical_n, 9);
        expect(r.retractEffective_n).toBeCloseTo(0.9 * r.retractTheoretical_n, 9);
    });
});

describe('selection, buckling, energy, air', () => {
    it('1000 N push at 6 bar, η 0.9, load ratio 0.5 → A ≥ 3704 mm² → Ø80', () => {
        const { result: r } = calculatePneumaticCylinder({ ...base, load_n: 1000 });
        expect(r.recommendedBore_mm).toBe(80);
        expect(r.checks.find((c) => c.id === 'force')!.ok).toBe(false); // Ø50 is too small
    });
    it('Euler, Ø50 rod 20, stroke 500 + WH 37, fixed–free (K = 2): Fcr = 14 112 N', () => {
        const { result: r } = calculatePneumaticCylinder(base);
        const I = (Math.PI * 20 ** 4) / 64;
        expect(r.bucklingLength_mm).toBe(2 * 537);
        expect(r.eulerLoad_n).toBeCloseTo((Math.PI ** 2 * 210000 * I) / 1074 ** 2, 6);
        expect(r.eulerLoad_n).toBeCloseTo(14112, -1);
        expect(r.permissibleAxialLoad_n).toBeCloseTo(r.eulerLoad_n / 3.5, 9);
        expect(r.checks.find((c) => c.id === 'buckling')!.ok).toBe(true);
    });
    it('max stroke for buckling reproduces Fcr/S = full extend force', () => {
        const { result: r } = calculatePneumaticCylinder(base);
        const s = pneumaticMaxStroke(r.size, 'fixed-free', r.extendEffective_n, 3.5);
        const again = calculatePneumaticCylinder({ ...base, stroke_mm: s }).result;
        expect(again.permissibleAxialLoad_n).toBeCloseTo(r.extendEffective_n, 6);
    });
    it('impact energy ½mv² against the Ø63 limit 1.3 J', () => {
        const ok = calculatePneumaticCylinder({ ...base, bore_mm: 63, movingMass_kg: 5, endSpeed_mm_s: 500 }).result;
        expect(ok.impactEnergy_j).toBeCloseTo(0.625, 9);
        expect(ok.checks.find((c) => c.id === 'energy')!.ok).toBe(true);
        const bad = calculatePneumaticCylinder({ ...base, bore_mm: 63, movingMass_kg: 5, endSpeed_mm_s: 800 }).result;
        expect(bad.checks.find((c) => c.id === 'energy')!.ok).toBe(false);
    });
    it('free air per cycle, Ø50 × 100, 6 bar: (A + Aa)·s·(7.013/1.013) = 2.501 NL', () => {
        const { result: r } = calculatePneumaticCylinder({ ...base, stroke_mm: 100 });
        const A = Math.PI * 625, Aa = A - Math.PI * 100;
        expect(r.freeAirPerCycle_nl).toBeCloseTo(((A + Aa) * 100 * (7.013 / 1.013)) / 1e6, 9);
        expect(r.airConsumption_nl_min).toBeCloseTo(10 * r.freeAirPerCycle_nl, 9);
    });
    it('rejects a bore outside the series and returns metadata', () => {
        expect(() => calculatePneumaticCylinder({ ...base, bore_mm: 45 })).toThrow();
        const { metadata } = calculatePneumaticCylinder(base);
        expect(metadata.standardReference).toContain('ISO 15552');
    });
});

describe('Cylinders tool (CylinderDesign) — pneumatic mode uses ISO 15552, not hydraulic ISO 3320 rods', () => {
    it('air: Ø63 gets the Ø20 rod (was offered Ø36 / Ø45)', () => {
        expect(snapBoreAndRod('pneumatic_air', 63, 36)).toEqual({ bore: 63, rod: 20 });
        expect(boreOptionsFor('pneumatic_air').map((o) => o.boreD)).toEqual([32, 40, 50, 63, 80, 100, 125, 160, 200, 250, 320]);
        expect(boreOptionsFor('pneumatic_air').find((o) => o.boreD === 320)!.standardRods).toEqual([63]);
    });
    it('oil keeps the hydraulic pairing and a non-standard bore snaps to the nearest series bore', () => {
        expect(snapBoreAndRod('hydraulic_mineral_oil', 63, 20)).toEqual({ bore: 63, rod: 36 });
        expect(snapBoreAndRod('pneumatic_air', 60, 30).bore).toBe(63);
    });
});
