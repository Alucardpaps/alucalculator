import { describe, it, expect } from 'vitest';
import { calculateIso6336Mesh } from '@/lib/iso6336';

/** σHlim that gives SH = k: σH depends weakly on σHlim through the ISO 6336-1 running-in allowance yα, so iterate. */
function sigmaHlimFor(k: number, input: Parameters<typeof calculateIso6336Mesh>[0]): number {
    let lim = k * calculateIso6336Mesh(input).sigmaH;
    for (let i = 0; i < 20; i++) lim = k * calculateIso6336Mesh({ ...input, sigmaHlim: lim }).sigmaH;
    return lim;
}

describe('B03 — ISO 6336 Target Boundaries and Validity Enforcements', () => {
    const baseInput = {
        mn: 3,
        z1: 20,
        z2: 60,
        b: 40,
        torqueNm: 120,
        rpmPinion: 1450,
        sigmaFlim1: 430,
        sigmaFlim2: 430,
        targetSH: 1.20,
        targetSF: 1.40,
    };

    it('verifies SH boundary thresholds (1.19, 1.20, 1.21) against targetSH = 1.20', () => {
        const ref = calculateIso6336Mesh(baseInput);
        expect(ref.valid).toBe(true);
        const sigmaH = ref.sigmaH;

        // SH = 1.19 -> Target NOT met
        const mesh119 = calculateIso6336Mesh({ ...baseInput, sigmaHlim: sigmaHlimFor(1.19, baseInput) });
        expect(mesh119.SH).toBeCloseTo(1.19, 2);
        expect(mesh119.targetMet).toBe(false);
        expect(mesh119.status).toBe('marginal');

        // SH = 1.20 -> Target MET
        const mesh120 = calculateIso6336Mesh({ ...baseInput, sigmaHlim: sigmaHlimFor(1.20, baseInput) });
        expect(mesh120.SH).toBeCloseTo(1.20, 2);
        expect(mesh120.targetMet).toBe(true);
        expect(mesh120.status).toBe('safe');

        // SH = 1.21 -> Target MET
        const mesh121 = calculateIso6336Mesh({ ...baseInput, sigmaHlim: sigmaHlimFor(1.21, baseInput) });
        expect(mesh121.SH).toBeCloseTo(1.21, 2);
        expect(mesh121.targetMet).toBe(true);
        expect(mesh121.status).toBe('safe');
    });

    it('verifies SF boundary thresholds (1.39, 1.40, 1.41) against targetSF = 1.40', () => {
        const ref = calculateIso6336Mesh({ ...baseInput, sigmaHlim: 2000 }); // High contact limit so SH doesn't fail
        expect(ref.valid).toBe(true);
        const maxSigmaF = Math.max(ref.sigmaF1, ref.sigmaF2);

        // SF = 1.39 -> Target NOT met
        const mesh139 = calculateIso6336Mesh({
            ...baseInput,
            sigmaHlim: 2000,
            sigmaFlim1: 1.39 * maxSigmaF,
            sigmaFlim2: 1.39 * maxSigmaF,
        });
        expect(Math.min(mesh139.SF1, mesh139.SF2)).toBeCloseTo(1.39, 2);
        expect(mesh139.targetMet).toBe(false);
        expect(mesh139.status).toBe('marginal');

        // SF = 1.40 -> Target MET
        const mesh140 = calculateIso6336Mesh({
            ...baseInput,
            sigmaHlim: 2000,
            sigmaFlim1: 1.40 * maxSigmaF,
            sigmaFlim2: 1.40 * maxSigmaF,
        });
        expect(Math.min(mesh140.SF1, mesh140.SF2)).toBeCloseTo(1.40, 2);
        expect(mesh140.targetMet).toBe(true);
        expect(mesh140.status).toBe('safe');

        // SF = 1.41 -> Target MET
        const mesh141 = calculateIso6336Mesh({
            ...baseInput,
            sigmaHlim: 2000,
            sigmaFlim1: 1.41 * maxSigmaF,
            sigmaFlim2: 1.41 * maxSigmaF,
        });
        expect(Math.min(mesh141.SF1, mesh141.SF2)).toBeCloseTo(1.41, 2);
        expect(mesh141.targetMet).toBe(true);
        expect(mesh141.status).toBe('safe');
    });

    it('rejects geometry exceeding ISO 6336 applicability limits (pressure angle & helix angle)', () => {
        // alphaN < 10 deg
        const badAlphaLow = calculateIso6336Mesh({ ...baseInput, alphaNDeg: 8 });
        expect(badAlphaLow.valid).toBe(false);
        expect(badAlphaLow.status).toBe('invalid');
        expect(badAlphaLow.validationErrors?.some(e => e.includes('pressure angle'))).toBe(true);

        // alphaN > 35 deg
        const badAlphaHigh = calculateIso6336Mesh({ ...baseInput, alphaNDeg: 40 });
        expect(badAlphaHigh.valid).toBe(false);
        expect(badAlphaHigh.validationErrors?.some(e => e.includes('pressure angle'))).toBe(true);

        // |beta| > 45 deg
        const badBeta = calculateIso6336Mesh({ ...baseInput, betaDeg: 50 });
        expect(badBeta.valid).toBe(false);
        expect(badBeta.validationErrors?.some(e => e.includes('Helix angle'))).toBe(true);
    });
});
