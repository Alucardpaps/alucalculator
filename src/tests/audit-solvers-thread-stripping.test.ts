/**
 * Audit regression (AUDIT_SOLVERS.md, batch 1) — thread stripping shear areas.
 *
 * Independent reference (quoted from memory): FED-STD-H28/2B Table 2A / Machinery's Handbook (29th ed.,
 * "Formulas for Thread Stripping Areas"):
 *   external (bolt) thread:  A_SB = π·n·Le·D1·[1/(2n) + (d2 − D1)/√3]
 *   internal (nut) thread:   A_SN = π·n·Le·d ·[1/(2n) + (d − D2)/√3],   n = 1/P
 * With ISO 68-1 basic profile (d2 = d − 0.649519P, D1 = d − 1.082532P) these reduce to
 *   A_SB = 0.75·π·D1·Le,   A_SN = 0.875·π·d·Le.
 * M12×1.75, Le = 14 mm: D1 = 10.1056 → A_SB = 333.35 mm², A_SN = 461.81 mm²;
 * τ = 210 MPa → F_strip = 333.35·210 = 70.0 kN.
 */
import { describe, expect, it } from 'vitest';
import { DETERMINISTIC_HEADLESS_SOLVERS } from '@/components/os/HeadlessCalculatorWindow';

describe('thread-stripping-area (audit)', () => {
    it('M12×1.75, Le 14 → A_SB = 333.35 mm², F_strip = 70.0 kN (FED-STD-H28/2)', () => {
        const out = DETERMINISTIC_HEADLESS_SOLVERS['thread-stripping-area'].solve({ d_mm: 12, p_mm: 1.75, Le_mm: 14, tau_MPa: 210 });
        expect(out.primary.value).toBeCloseTo(333.35, 1);
        const f = out.secondary?.find((s) => s.key === 'F_strip');
        expect(f?.value).toBeCloseTo(70.0, 1);
    });
});
