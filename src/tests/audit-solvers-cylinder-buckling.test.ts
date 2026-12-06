/**
 * Audit regression (AUDIT_SOLVERS.md, batch 3) — hydraulic cylinder rod buckling regime switch.
 *
 * Independent reference (quoted from memory): Shigley's Mechanical Engineering Design, 9th ed.,
 * §4-14/4-15, eqs. (4-45)/(4-46): the J.B. Johnson parabola
 *     σcr = Sy − (Sy·λ / 2π)² / E
 * is tangent to Euler σcr = π²E/λ² at λ1 = sqrt(2π²E/Sy) = π·sqrt(2E/Sy); Euler applies only for λ > λ1.
 * For 20MnV6 (Re = 450 MPa, E = 210 GPa): λ1 = 95.98. At λ = π·sqrt(E/Re) = 67.87 Euler gives
 * σcr = Re while Johnson gives 0.75·Re — switching there overstates capacity by 33 %.
 */
import { describe, expect, it } from 'vitest';
import { CylinderDesignEngine, type CylinderDesignInput } from '@/modules/mechanical/CylinderDesign/engine';

const base: CylinderDesignInput = {
    fluidMedium: 'hydraulic_mineral_oil',
    operatingPressureBar: 160,
    peakPressureBar: 210,
    boreDiameterD: 80,
    rodDiameterD: 45,
    strokeS: 500,
    mountingStyle: 'clevis_rear',
    pumpFlowRateLMin: 25,
    mechanicalEfficiency: 0.92,
    pistonSealType: 'K16',
    rodSealType: 'K33',
    wiperType: 'K01',
    hasCushioningFront: true,
    hasCushioningRear: true,
    rodMaterialId: '20mnv6_chrome',
    tubeMaterialId: 'st52_e355',
};

describe('Cylinder rod buckling — Johnson/Euler tangent point (audit)', () => {
    it('uses Johnson (not Euler) for π√(E/Re) < λ < π√(2E/Re)', () => {
        const Re = 450;
        const E = 210000;
        const lambdaG = Math.PI * Math.sqrt(E / Re);
        const Cc = Math.PI * Math.sqrt((2 * E) / Re);
        // find a stroke that lands in the disputed band
        let hit: ReturnType<typeof CylinderDesignEngine.analyze>['result'] | null = null;
        for (let S = 100; S <= 2000 && !hit; S += 25) {
            const { result } = CylinderDesignEngine.analyze({ ...base, strokeS: S });
            const lam = result.rodSlendernessRatio;
            if (lam > lambdaG + 2 && lam < Cc - 2) hit = result;
        }
        expect(hit).not.toBeNull();
        const lam = hit!.rodSlendernessRatio;
        const area = (Math.PI * 45 * 45) / 4;
        const johnsonKN = (Re * (1 - (Re * lam * lam) / (4 * Math.PI * Math.PI * E)) * area) / 1000;
        expect(hit!.criticalBucklingForceKN).toBeCloseTo(johnsonKN, 0);
        expect(hit!.bucklingRegime).toBe('tetmajer_inelastic');
    });
});
