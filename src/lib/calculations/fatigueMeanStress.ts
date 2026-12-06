/**
 * Mean-stress safety factors for ductile materials (stresses in MPa).
 *
 * σm ≥ 0: Modified Goodman σa/Se + σm/Sut = 1/n; Soderberg σa/Se + σm/Sy = 1/n;
 *         Gerber n·σa/Se + (n·σm/Sut)² = 1; Langer first-cycle yield n = Sy/(σa + σm).
 * σm < 0: the criteria above are not used with a negative σm (that would credit the compressive
 *         mean and inflate n). Fatigue: nf = Se/σa (horizontal line); yield in compression:
 *         ny = Sy/(σa + |σm|).
 * Tier: Scientific — Shigley's Mechanical Engineering Design, 9th ed., §6-12 (rule quoted from memory).
 * Brittle materials (compressive mean beneficial per the modified Mohr approach) are out of scope.
 */
export interface MeanStressInput {
    Sut: number;
    Sy: number;
    Se: number;
    sigmaA: number;
    sigmaM: number;
}

export interface MeanStressResult {
    nGoodman: number;
    nSoderberg: number;
    nGerber: number;
    nYield: number;
    /** True when σm < 0 and the compressive-mean rule replaced the criteria. */
    compressiveMean: boolean;
}

const safeDiv = (a: number, b: number) => (b > 0 ? a / b : Infinity);

export function meanStressSafetyFactors(i: MeanStressInput): MeanStressResult {
    const Se = Math.max(i.Se, 1e-9);
    const sa = Math.abs(i.sigmaA);
    const sm = i.sigmaM;
    if (sm < 0) {
        const nf = safeDiv(Se, sa);
        return { nGoodman: nf, nSoderberg: nf, nGerber: nf, nYield: safeDiv(i.Sy, sa + Math.abs(sm)), compressiveMean: true };
    }
    const Sut = Math.max(i.Sut, 1e-9);
    const Sy = Math.max(i.Sy, 1e-9);
    const nGoodman = safeDiv(1, sa / Se + sm / Sut);
    const nSoderberg = safeDiv(1, sa / Se + sm / Sy);
    const A = (sm / Sut) ** 2;
    const B = sa / Se;
    const nGerber = A > 0 ? (-B + Math.sqrt(B * B + 4 * A)) / (2 * A) : safeDiv(1, B);
    return { nGoodman, nSoderberg, nGerber, nYield: safeDiv(i.Sy, sa + sm), compressiveMean: false };
}
