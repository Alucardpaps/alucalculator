/**
 * 1D (linear) tolerance stack-up: worst case and root-sum-square (RSS).
 * Pure TypeScript — no React, no window, no document.
 *
 * Methodology (AGENTS.md §6.1) — Scientific tier:
 *  - Worst case (absolute tolerance system): Budynas & Nisbett, "Shigley's Mechanical
 *    Engineering Design", 10th ed., §1-14 "Dimensions and Tolerances" and Example 1-7:
 *    the tolerance of the closing dimension is the arithmetic sum of all contributor
 *    tolerances.
 *  - Statistical (RSS): Fischer, B. R., "Mechanical Tolerance Stackup and Analysis",
 *    2nd ed., CRC Press, 2011, Ch. 8 "Statistical Tolerance Analysis": the tolerance of
 *    the closing dimension is the square root of the sum of the squared contributor
 *    tolerances, assuming independent, centred, normally distributed dimensions whose
 *    tolerance bands represent the same number of standard deviations (usually +/-3 sigma).
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata, requireNonNegative } from '@/lib/calculations/engineTrace';

export const TOLERANCE_STACKUP_ENGINE_VERSION = '1.0.0';

export interface StackContributor {
    readonly id: string;
    readonly name?: string;
    readonly nominal_mm: number;
    /** Upper deviation magnitude (>= 0), i.e. nominal +plus. */
    readonly plusTol_mm: number;
    /** Lower deviation magnitude (>= 0), i.e. nominal -minus. */
    readonly minusTol_mm: number;
    /** +1 when the dimension increases the closing dimension (gap), -1 when it reduces it. */
    readonly direction: 1 | -1;
}

export interface StackContribution {
    readonly id: string;
    /** Equal-bilateral tolerance (plus + minus) / 2. */
    readonly bilateralTol_mm: number;
    /** Share of the worst-case tolerance, 0..1. */
    readonly worstCaseShare: number;
    /** Share of the RSS variance, 0..1. */
    readonly rssShare: number;
}

export interface ToleranceStackupResult {
    /** Sum of the signed nominal dimensions as entered. */
    readonly nominal_mm: number;
    /** Mean of the closing dimension after converting unequal tolerances to equal-bilateral. */
    readonly mean_mm: number;
    readonly worstCaseTol_mm: number;
    readonly worstCaseMax_mm: number;
    readonly worstCaseMin_mm: number;
    readonly rssTol_mm: number;
    readonly rssMax_mm: number;
    readonly rssMin_mm: number;
    readonly contributions: readonly StackContribution[];
}

export function calculateToleranceStackup(contributors: readonly StackContributor[]): {
    result: ToleranceStackupResult;
    metadata: EngineMetadata;
} {
    if (contributors.length === 0) throw new Error('At least one dimension is required');

    let nominal = 0;
    let mean = 0;
    let worstCaseTol = 0;
    let variance = 0;
    const bilateral: number[] = [];

    for (const c of contributors) {
        if (!Number.isFinite(c.nominal_mm)) throw new Error(`nominal_mm of "${c.name ?? c.id}" must be a finite number`);
        requireNonNegative(c.plusTol_mm, `plusTol_mm of "${c.name ?? c.id}"`);
        requireNonNegative(c.minusTol_mm, `minusTol_mm of "${c.name ?? c.id}"`);
        // Convert to equal-bilateral: shift the mean by half the asymmetry.
        const t = (c.plusTol_mm + c.minusTol_mm) / 2;
        const centred = c.nominal_mm + (c.plusTol_mm - c.minusTol_mm) / 2;
        nominal += c.direction * c.nominal_mm;
        mean += c.direction * centred;
        worstCaseTol += t;
        variance += t * t;
        bilateral.push(t);
    }

    const rssTol = Math.sqrt(variance);
    const result: ToleranceStackupResult = {
        nominal_mm: nominal,
        mean_mm: mean,
        worstCaseTol_mm: worstCaseTol,
        worstCaseMax_mm: mean + worstCaseTol,
        worstCaseMin_mm: mean - worstCaseTol,
        rssTol_mm: rssTol,
        rssMax_mm: mean + rssTol,
        rssMin_mm: mean - rssTol,
        contributions: contributors.map((c, i) => ({
            id: c.id,
            bilateralTol_mm: bilateral[i],
            worstCaseShare: worstCaseTol > 0 ? bilateral[i] / worstCaseTol : 0,
            rssShare: variance > 0 ? (bilateral[i] * bilateral[i]) / variance : 0,
        })),
    };

    const warnings: string[] = [];
    if (result.worstCaseMin_mm < 0 && result.worstCaseMax_mm > 0) {
        warnings.push('Worst case allows interference: the closing dimension can become negative.');
    }
    if (contributors.length < 4) {
        warnings.push('RSS is not reliable with fewer than four contributors; use the worst-case result.');
    }

    return {
        result,
        metadata: buildEngineMetadata({
            moduleName: 'fits.tolerance-stackup',
            engineVersion: TOLERANCE_STACKUP_ENGINE_VERSION,
            tier: 'Scientific',
            standardReference:
                "Shigley's Mechanical Engineering Design, 10th ed., §1-14 and Example 1-7 (worst case); Fischer, Mechanical Tolerance Stackup and Analysis, 2nd ed., Ch. 8 (RSS)",
            methodologyCitation:
                'Worst case = arithmetic sum of contributor tolerances; RSS = square root of the sum of squared tolerances',
            assumptions: [
                'One-dimensional stack: all contributors are parallel to the closing dimension',
                'Unequal tolerances are converted to equal-bilateral about a shifted mean',
                'RSS: independent, centred, normally distributed contributors with equal sigma level (+/-3 sigma)',
                'No geometric (form / orientation) tolerances or thermal effects',
            ],
            input: { contributors },
            result,
            warnings,
        }),
    };
}
