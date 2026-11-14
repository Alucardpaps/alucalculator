/**
 * Audit regression (AUDIT_SOLVERS.md, batch 1) — ISO 6336-2 zone factor ZH and helix factor Zβ.
 *
 * Independent values:
 *  - ISO 6336-2:2019 §6.1 eq. ZH = sqrt(2·cosβb·cosαwt / (cos²αt·sinαwt)).
 *    Spur, αn = 20°, x1 + x2 = 0 → ZH = sqrt(2 / (cos20°·sin20°)) = 2.495
 *    (the textbook value read off ISO 6336-2 Fig. 2 at β = 0, x = 0; also quoted in
 *    Niemann/Winter, Maschinenelemente Bd. II, 2nd ed., Tab. 21.6/1 as ZH ≈ 2.49).
 *  - ISO 6336-2:2006/2019 §9: Zβ = 1 / sqrt(cos β). (Older DIN 3990 used sqrt(cos β).)
 *    Quoted from memory of the standard text; β = 15° → Zβ = 1.01749.
 */
import { describe, expect, it } from 'vitest';
import { calculateIso6336Mesh } from '@/lib/iso6336';

const base = { mn: 2, z1: 20, z2: 40, b: 20, torqueNm: 50, rpmPinion: 1000, alphaNDeg: 20 };

describe('ISO 6336-2 ZH / Zβ (audit)', () => {
    it('spur 20°, x = 0 → ZH = 2.495 (ISO 6336-2 Fig. 2)', () => {
        const r = calculateIso6336Mesh({ ...base, betaDeg: 0 });
        expect(r.ZH).toBeCloseTo(2.495, 3);
        expect(r.Zbeta).toBeCloseTo(1, 6);
    });

    it('helical β = 15°, x = 0 → ZH = 2.425, Zβ = 1/sqrt(cos15°) = 1.0175', () => {
        const r = calculateIso6336Mesh({ ...base, betaDeg: 15 });
        expect(r.ZH).toBeCloseTo(2.4247, 3);
        expect(r.Zbeta).toBeCloseTo(1.01749, 4);
    });
});

import { SOLVER_VERIFICATION_LEDGER } from '@/data/verificationRegistry';

describe('ISO 6336 simplified factors are labelled honestly (audit batch 3)', () => {
    it('methodScope names Kv/KHβ/YF as simplified Heuristic estimates and gears is not TIER_1', () => {
        const r = calculateIso6336Mesh({ ...base, betaDeg: 0 });
        expect(r.methodScope).toMatch(/simplified Kv, KHβ, KHα, YF, YS estimates/);
        expect(r.methodScope).toMatch(/Heuristic/);
        expect(SOLVER_VERIFICATION_LEDGER['gears'].verificationTier).toBe('TIER_0_STANDARD_REFERENCED');
    });
});
