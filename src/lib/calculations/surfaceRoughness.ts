/**
 * Surface roughness conversion (Ra ↔ Rz ↔ ISO N grade) and theoretical turning roughness.
 * Pure engine. Units: µm for roughness, mm for feed and nose radius.
 *
 * N grades: ISO 1302:1992 Table (N1 = 0.025 µm Ra … N12 = 50 µm Ra, each step ×2).
 * The N symbols were dropped in ISO 1302:2002 but are still printed on many drawings.
 * Ra ↔ Rz has no unique relation — the ratio depends on the profile shape, i.e. on the process.
 * The process ratios below are rules of thumb (Heuristic).
 * Kinematic turning roughness: Rth = f²/(8·rε) (peak-to-valley of circular-arc cusps) and
 * Ra,th ≈ f²/(18·√3·rε) (Boothroyd & Knight, Fundamentals of Machining and Machine Tools).
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requirePositive } from './engineTrace';

/** ISO 1302:1992 roughness grade numbers → Ra (µm). */
export const N_GRADES: readonly { readonly grade: number; readonly ra_um: number }[] = [
    { grade: 1, ra_um: 0.025 }, { grade: 2, ra_um: 0.05 }, { grade: 3, ra_um: 0.1 }, { grade: 4, ra_um: 0.2 },
    { grade: 5, ra_um: 0.4 }, { grade: 6, ra_um: 0.8 }, { grade: 7, ra_um: 1.6 }, { grade: 8, ra_um: 3.2 },
    { grade: 9, ra_um: 6.3 }, { grade: 10, ra_um: 12.5 }, { grade: 11, ra_um: 25 }, { grade: 12, ra_um: 50 },
];

/** Rule-of-thumb Rz/Ra ratios by process (Heuristic, typical ranges in workshop tables). */
export const RZ_RA_RATIO = {
    turning: { min: 4, typical: 5, max: 7 },
    milling: { min: 4, typical: 5.5, max: 7 },
    grinding: { min: 5, typical: 7, max: 10 },
    'lapping-honing': { min: 6, typical: 8, max: 12 },
    generic: { min: 4, typical: 6, max: 10 },
} as const;
export type RoughnessProcess = keyof typeof RZ_RA_RATIO;

export type RoughnessInput =
    | { readonly from: 'ra'; readonly value_um: number; readonly process: RoughnessProcess }
    | { readonly from: 'rz'; readonly value_um: number; readonly process: RoughnessProcess }
    | { readonly from: 'n'; readonly grade: number; readonly process: RoughnessProcess };

export interface RoughnessResult {
    readonly ra_um: number;
    readonly rzTypical_um: number;
    readonly rzMin_um: number;
    readonly rzMax_um: number;
    /** Nearest N grade (log scale) and whether Ra exceeds that grade's value. */
    readonly nearestGrade: number;
    /** Smallest N grade whose Ra limit is not exceeded (what to write on a drawing). */
    readonly requiredGrade: number | null;
}

export function convertRoughness(input: RoughnessInput): { result: RoughnessResult; metadata: EngineMetadata } {
    const ratio = RZ_RA_RATIO[input.process];
    if (!ratio) throw new Error('Unknown process');
    const warnings: string[] = ['Ra–Rz conversion is process-dependent: the Rz values are a range, not an equivalence.'];
    let ra: number;
    if (input.from === 'n') {
        const g = N_GRADES.find((x) => x.grade === input.grade);
        if (!g) throw new Error('N grade must be a whole number from 1 to 12');
        ra = g.ra_um;
    } else {
        requirePositive(input.value_um, 'Roughness value');
        ra = input.from === 'ra' ? input.value_um : input.value_um / ratio.typical;
    }
    if (ra < 0.025 || ra > 50) warnings.push('Ra outside the N1–N12 range (0.025–50 µm).');
    let nearest = N_GRADES[0];
    for (const g of N_GRADES) if (Math.abs(Math.log(g.ra_um / ra)) < Math.abs(Math.log(nearest.ra_um / ra))) nearest = g;
    const required = N_GRADES.find((g) => g.ra_um >= ra * (1 - 1e-9));
    const result: RoughnessResult = {
        ra_um: ra,
        rzTypical_um: ra * ratio.typical,
        rzMin_um: ra * ratio.min,
        rzMax_um: ra * ratio.max,
        nearestGrade: nearest.grade,
        requiredGrade: required ? required.grade : null,
    };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'surface-roughness-conversion',
            engineVersion: '1.0.0',
            tier: 'Heuristic',
            standardReference: 'ISO 1302:1992 roughness grade numbers N1–N12 (withdrawn in ISO 1302:2002); parameters per ISO 4287 / ISO 21920-2; Rz/Ra ratios are workshop rules of thumb',
            methodologyCitation: 'N grade table lookup; Rz ≈ k·Ra with a process-dependent k range',
            assumptions: ['Rz/Ra ratio taken as typical / min / max of the selected process'],
            input,
            result,
            warnings,
        }),
    };
}

export interface TurningRoughnessResult {
    /** Theoretical peak-to-valley height (µm). */
    readonly rth_um: number;
    /** Theoretical arithmetic mean roughness (µm). */
    readonly raTh_um: number;
    /** Feed needed for a target Ra (mm/rev), if requested. */
    readonly feedForTargetRa_mm?: number;
}

export function turningRoughness(feed_mm_per_rev: number, noseRadius_mm: number, targetRa_um?: number): { result: TurningRoughnessResult; metadata: EngineMetadata } {
    requirePositive(feed_mm_per_rev, 'Feed');
    requirePositive(noseRadius_mm, 'Nose radius');
    const warnings: string[] = ['Theoretical (kinematic) roughness only: real surfaces are rougher (built-up edge, vibration, tool wear).'];
    if (feed_mm_per_rev > noseRadius_mm) warnings.push('Feed larger than the nose radius: the circular-cusp model is no longer valid.');
    const rth = ((feed_mm_per_rev * feed_mm_per_rev) / (8 * noseRadius_mm)) * 1000;
    const ra = ((feed_mm_per_rev * feed_mm_per_rev) / (18 * Math.sqrt(3) * noseRadius_mm)) * 1000;
    let feedForTarget: number | undefined;
    if (targetRa_um !== undefined) {
        requirePositive(targetRa_um, 'Target Ra');
        feedForTarget = Math.sqrt((targetRa_um / 1000) * 18 * Math.sqrt(3) * noseRadius_mm);
    }
    const result: TurningRoughnessResult = { rth_um: rth, raTh_um: ra, feedForTargetRa_mm: feedForTarget };
    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'turning-roughness',
            engineVersion: '1.0.0',
            tier: 'Scientific',
            standardReference: 'Boothroyd & Knight, Fundamentals of Machining and Machine Tools (surface finish chapter): Rth = f²/(8rε), Ra ≈ f²/(18√3·rε)',
            methodologyCitation: 'Circular-arc cusp geometry of a round-nosed tool',
            assumptions: ['Nose radius cuts the whole profile (f ≤ rε)', 'Sharp tool, no side flow or vibration'],
            input: { feed_mm_per_rev, noseRadius_mm, targetRa_um },
            result,
            warnings,
        }),
    };
}
