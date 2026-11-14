/**
 * Bolt group, weld group, worm gear and bevel gear engines — reference checks.
 *
 * Printed references (Budynas & Nisbett, "Shigley's Mechanical Engineering Design", 10th ed.):
 *  - Example 8-7 (bolt group): four bolts on a 150 x 120 mm pattern, V = 16 kN acting 425 mm
 *    from the centroid. Printed: r = 96.0 mm, F' = 4 kN, F'' = 17.7 kN,
 *    F_A = F_B = 21.0 kN, F_C = F_D = 14.8 kN.
 *  - Table 9-1 (torsional properties of fillet welds), printed closed forms:
 *      two parallel vertical welds: A = 1.414 h d,       Ju = d (3 b^2 + d^2) / 6
 *      box:                         A = 1.414 h (b + d), Ju = (b + d)^3 / 6
 *      C-shape:                     A = 0.707 h (2b + d), x = b^2 / (2b + d),
 *                                   Ju = (8 b^3 + 6 b d^2 + d^3) / 12 - b^4 / (2b + d)
 *  - Example 13-10 (worm): 2-thread worm, 30-tooth gear, P = 6 teeth/in, d_W = 2 in,
 *    phi_n = 14.5 deg, 1 hp at 1200 rev/min, f = 0.03. Printed: p_x = 0.5236 in, C = 3.5 in,
 *    lambda = 9.46 deg, V_S = 637 ft/min, W_Wt = 52.5 lbf, W = 278 lbf, W^y = 69.6 lbf,
 *    W^z = -264 lbf.
 *  - Example 13-8 (bevel): 15 / 45 teeth, P = 5 teeth/in, phi = 20 deg, 5 hp at 600 rev/min,
 *    r_av = 1.293 in. Printed: gamma = 18.4 deg, Gamma = 71.6 deg, W_t = 406 lbf,
 *    W_r = 140 lbf, W_a = 46.6 lbf. (The book reads r_av from its figure; the face width used
 *    here, 33.25 mm, is the value that reproduces r_av = 1.293 in.)
 *
 * US-unit examples are converted with 1 in = 25.4 mm, 1 lbf = 4.44822 N, 1 hp = 745.7 W.
 * The printed values were entered from the cited source by the implementing agent and agree
 * with hand calculation; they were not re-checked against a physical copy (ledger PARTIAL).
 */

import { describe, expect, it } from 'vitest';
import {
    calculateBoltGroup,
    calculateWeldGroup,
    rectangularPattern,
    weldPatternSegments,
} from '@/lib/calculations/jointGroups';
import { calculateBevelGear, calculateWormGear } from '@/lib/calculations/wormBevelGears';

const LBF = 4.44822;
const within = (actual: number, expected: number, rel: number) =>
    expect(Math.abs(actual / expected - 1)).toBeLessThan(rel);

describe('Bolt group — Shigley 10th ed. Example 8-7', () => {
    const { result, metadata } = calculateBoltGroup({
        bolts: rectangularPattern(2, 2, 150, 120),
        load: { forceX_n: 0, forceY_n: -16000, pointX_mm: 425, pointY_mm: 0 },
        boltShearArea_mm2: 0,
    });

    it('reproduces the printed primary and secondary shear', () => {
        expect(Math.sqrt(result.polarSum_mm2 / 4)).toBeCloseTo(96.0, 1);
        expect(result.primaryShear_n).toBeCloseTo(4000, 6);
        expect(result.maxSecondaryShear_n / 1000).toBeCloseTo(17.7, 1);
        expect(Math.abs(result.moment_nmm)).toBeCloseTo(6.8e6, 3);
    });

    it('reproduces the printed bolt resultants 21.0 kN and 14.8 kN', () => {
        expect(result.maxResultant_n / 1000).toBeCloseTo(21.0, 1);
        expect(result.minResultant_n / 1000).toBeCloseTo(14.8, 1);
        // The two bolts nearest the load carry the maximum.
        const worst = result.bolts.filter((b) => Math.abs(b.resultant_n - result.maxResultant_n) < 1e-6);
        expect(worst).toHaveLength(2);
        expect(worst.every((b) => b.x_mm > 0)).toBe(true);
        expect(result.maxShearStress_mpa).toBeNull();
    });

    it('declares its source and rejects degenerate groups', () => {
        expect(metadata.standardReference).toContain('Example 8-7');
        expect(metadata.methodologyCitation).toContain('Scientific tier');
        expect(() =>
            calculateBoltGroup({ bolts: [{ x_mm: 0, y_mm: 0 }], load: { forceX_n: 1, forceY_n: 0, pointX_mm: 0, pointY_mm: 0 }, boltShearArea_mm2: 0 }),
        ).toThrow();
    });
});

describe('Weld group — Shigley 10th ed. Table 9-1 closed forms', () => {
    const b = 80;
    const d = 120;
    const h = 6;
    const load = { forceX_n: 0, forceY_n: -10000, pointX_mm: 300, pointY_mm: 60 };

    it('two parallel vertical welds', () => {
        const { result } = calculateWeldGroup({ segments: weldPatternSegments('two-vertical', b, d), leg_mm: h, load });
        expect(result.throatArea_mm2).toBeCloseTo(1.414 * h * d, 6);
        expect(result.unitPolarMoment_mm3).toBeCloseTo((d * (3 * b * b + d * d)) / 6, 6);
    });

    it('box', () => {
        const { result } = calculateWeldGroup({ segments: weldPatternSegments('box', b, d), leg_mm: h, load });
        expect(result.throatArea_mm2).toBeCloseTo(1.414 * h * (b + d), 6);
        expect(result.unitPolarMoment_mm3).toBeCloseTo((b + d) ** 3 / 6, 6);
    });

    it('C-shape, including the centroid offset', () => {
        const { result } = calculateWeldGroup({ segments: weldPatternSegments('c-shape', b, d), leg_mm: h, load });
        expect(result.throatArea_mm2).toBeCloseTo(0.707 * h * (2 * b + d), 6);
        expect(result.centroidX_mm).toBeCloseTo((b * b) / (2 * b + d), 9);
        expect(result.unitPolarMoment_mm3).toBeCloseTo((8 * b ** 3 + 6 * b * d * d + d ** 3) / 12 - b ** 4 / (2 * b + d), 6);
    });

    it('combines primary and secondary shear as vectors (formula-derived)', () => {
        const { result } = calculateWeldGroup({ segments: weldPatternSegments('two-vertical', b, d), leg_mm: h, load });
        // tau' = 10000 / (1.414*6*120) = 9.823 MPa; M = 10000 * (300 - 40) = 2.6e6 N*mm
        // Ju = 120*(3*80^2 + 120^2)/6 = 672000 mm^3; J = 0.707*6*Ju = 2.851e6 mm^4; r = hypot(40, 60) = 72.11 mm -> tau'' = 65.77 MPa
        // governing corner (right side): sqrt((65.77*60/72.11)^2 + (65.77*40/72.11 + 9.823)^2) = 71.68 MPa
        expect(result.primaryShear_mpa).toBeCloseTo(9.823, 2);
        expect(result.maxSecondaryShear_mpa).toBeCloseTo(65.77, 1);
        expect(result.maxShear_mpa).toBeCloseTo(71.68, 1);
        expect(result.criticalX_mm).toBe(b);
    });
});

describe('Worm gear — Shigley 10th ed. Example 13-10', () => {
    const { result, metadata } = calculateWormGear({
        wormStarts: 2,
        gearTeeth: 30,
        axialModule_mm: 25.4 / 6,
        wormPitchDiameter_mm: 50.8,
        normalPressureAngle_deg: 14.5,
        friction: 0.03,
        inputPower_kw: 0.7457,
        wormSpeed_rpm: 1200,
    });

    it('reproduces the printed geometry', () => {
        expect(result.axialPitch_mm / 25.4).toBeCloseTo(0.5236, 4);
        expect(result.centerDistance_mm / 25.4).toBeCloseTo(3.5, 6);
        expect(result.leadAngle_deg).toBeCloseTo(9.46, 2);
        expect(result.ratio).toBe(15);
    });

    it('reproduces the printed velocity and forces', () => {
        within(result.slidingVelocity_m_s, (637 * 0.3048) / 60, 0.005);
        within(result.wormTangentialForce_n, 52.5 * LBF, 0.005);
        within(result.normalForce_n, 278 * LBF, 0.005);
        within(result.separatingForce_n, 69.6 * LBF, 0.005);
        within(result.wormAxialForce_n, 264 * LBF, 0.005);
    });

    it('gives a consistent efficiency (formula-derived, driving-worm efficiency)', () => {
        // e = (cos 14.5 - 0.03 tan 9.46) / (cos 14.5 + 0.03 cot 9.46) = 0.839
        expect(result.efficiency).toBeCloseTo(0.839, 2);
        // Power balance: gear torque * gear speed = efficiency * input power.
        const gearSpeed = (1200 / 15) * (2 * Math.PI / 60);
        expect((result.gearTorque_nm * gearSpeed) / 1000).toBeCloseTo(result.outputPower_kw, 3);
        expect(result.selfLocking).toBe(false);
        expect(metadata.standardReference).toContain('Example 13-10');
    });
});

describe('Straight bevel gear — Shigley 10th ed. Example 13-8', () => {
    const { result, metadata } = calculateBevelGear({
        pinionTeeth: 15,
        gearTeeth: 45,
        module_mm: 25.4 / 5,
        faceWidth_mm: 33.25,
        pressureAngle_deg: 20,
        power_kw: 5 * 0.7457,
        pinionSpeed_rpm: 600,
    });

    it('reproduces the printed pitch angles and mean radius', () => {
        expect(result.pinionPitchAngle_deg).toBeCloseTo(18.4, 1);
        expect(result.gearPitchAngle_deg).toBeCloseTo(71.6, 1);
        expect(result.pinionMeanRadius_mm / 25.4).toBeCloseTo(1.293, 3);
    });

    it('reproduces the printed tooth forces', () => {
        within(result.tangentialForce_n, 406 * LBF, 0.005);
        within(result.pinionRadialForce_n, 140 * LBF, 0.005);
        within(result.pinionAxialForce_n, 46.6 * LBF, 0.005);
        expect(metadata.standardReference).toContain('Example 13-8');
    });

    it('rejects a face width longer than the cone distance', () => {
        expect(() =>
            calculateBevelGear({ pinionTeeth: 15, gearTeeth: 45, module_mm: 5, faceWidth_mm: 500, pressureAngle_deg: 20, power_kw: 1, pinionSpeed_rpm: 100 }),
        ).toThrow();
    });
});
