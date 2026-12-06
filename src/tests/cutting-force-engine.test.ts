/**
 * Kienzle cutting force / power — reference checks.
 *
 * Independent references (quoted from memory, not proof-read against a printed copy):
 *  - Kienzle (1952) definition: at h = 1 mm and b = 1 mm the force equals kc1.1 (N), i.e.
 *    kc(h = 1) = kc1.1. This is the definition of the constant, used as an identity check.
 *  - Sandvik Coromant Technical Guide, milling formulas: net power
 *    Pc = ap · ae · vf · kc / (60 · 10^6) kW with kc = kc1 · hm^-mc and
 *    hm = sinκ · 180 · ae · fz / (π · D · arcsin(ae / D)) for centred face milling.
 *  - Turning hand calculation (C45E, kc1.1 = 2220, mc = 0.14; f = 0.3, ap = 3, κ = 90°):
 *    kc = 2220 · 0.3^-0.14 = 2628 N/mm², Fc = 3 · 0.3 · 2628 = 2365 N. Formula-derived,
 *    no printed worked example is claimed.
 */

import { describe, expect, it } from 'vitest';
import { calculateCuttingForce, KIENZLE_MATERIALS } from '@/lib/calculations/cuttingMechanics';

describe('Kienzle cutting force', () => {
    it('kc equals kc1.1 at h = 1 mm (definition)', () => {
        const r = calculateCuttingForce({ operation: 'turning', kc11_npmm2: 1780, mc: 0.17, feed_mm_per_rev: 1, depthOfCut_mm: 1, approachAngle_deg: 90, workpieceDiameter_mm: 50, cuttingSpeed_m_per_min: 100 }).result;
        expect(r.specificCuttingForce_npmm2).toBeCloseTo(1780, 6);
        expect(r.cuttingForce_n).toBeCloseTo(1780, 6);
    });

    it('turning C45E hand calculation and power / torque', () => {
        const c45 = KIENZLE_MATERIALS.find((m) => m.id === 'c45e')!;
        const out = calculateCuttingForce({ operation: 'turning', kc11_npmm2: c45.kc11_npmm2, mc: c45.mc, feed_mm_per_rev: 0.3, depthOfCut_mm: 3, approachAngle_deg: 90, workpieceDiameter_mm: 80, cuttingSpeed_m_per_min: 200, efficiency: 0.8 });
        const r = out.result;
        expect(r.specificCuttingForce_npmm2).toBeCloseTo(2628, -1);
        expect(r.cuttingForce_n).toBeCloseTo(2365, -1);
        expect(r.cuttingPower_kw).toBeCloseTo((r.cuttingForce_n * 200) / 60000, 9);
        expect(r.motorPower_kw).toBeCloseTo(r.cuttingPower_kw / 0.8, 9);
        expect(r.spindleTorque_nm).toBeCloseTo(r.cuttingForce_n * 0.04, 9);
        expect(out.metadata.methodologyCitation).toMatch(/^Scientific tier/);
    });

    it('milling power matches the Sandvik net-power formula', () => {
        const kc11 = 1990, mc = 0.26, D = 80, ae = 50, ap = 3, fz = 0.15, z = 6, vc = 180, kappa = 45;
        const r = calculateCuttingForce({ operation: 'milling', engagement: 'face-centred', kc11_npmm2: kc11, mc, feedPerTooth_mm: fz, axialDepth_mm: ap, radialWidth_mm: ae, cutterDiameter_mm: D, teeth: z, approachAngle_deg: kappa, cuttingSpeed_m_per_min: vc }).result;
        const s = Math.sin((kappa * Math.PI) / 180);
        const hmSandvik = (s * 180 * ae * fz) / (Math.PI * D * ((Math.asin(ae / D) * 180) / Math.PI));
        expect(r.chipThickness_mm).toBeCloseTo(hmSandvik, 9);
        const n = (vc * 1000) / (Math.PI * D);
        const vf = fz * z * n;
        const pcSandvik = (ap * ae * vf * kc11 * Math.pow(hmSandvik, -mc)) / 60e6;
        expect(r.cuttingPower_kw).toBeCloseTo(pcSandvik, 9);
    });

    it('drilling: torque power equals two lips at half the peripheral speed', () => {
        const r = calculateCuttingForce({ operation: 'drilling', kc11_npmm2: 2220, mc: 0.14, feed_mm_per_rev: 0.2, drillDiameter_mm: 10, pointAngle_deg: 118, cuttingSpeed_m_per_min: 80 }).result;
        expect(r.cuttingPower_kw).toBeCloseTo((2 * r.cuttingForce_n * 40) / 60000, 9);
    });

    it('rake, tool and wear corrections multiply; bad input throws, extrapolation warns', () => {
        const base = { operation: 'turning' as const, kc11_npmm2: 2000, mc: 0.2, feed_mm_per_rev: 0.2, depthOfCut_mm: 2, approachAngle_deg: 90, workpieceDiameter_mm: 50, cuttingSpeed_m_per_min: 150 };
        const f0 = calculateCuttingForce(base).result.cuttingForce_n;
        const f1 = calculateCuttingForce({ ...base, corrections: { rake_deg: 16, toolMaterial: 'hss', wearFactor: 1.3 } }).result.cuttingForce_n;
        expect(f1 / f0).toBeCloseTo((1 - 0.015 * 10) * 1.2 * 1.3, 9);
        expect(() => calculateCuttingForce({ ...base, feed_mm_per_rev: 0 })).toThrow();
        expect(calculateCuttingForce({ ...base, feed_mm_per_rev: 0.02 }).metadata.warnings.length).toBeGreaterThan(0);
    });
});
