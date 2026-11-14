/**
 * Shared traceability helper for pure calculation engines.
 *
 * Builds the `EngineMetadata` record (ProjectSchema.ts) that every engine must return.
 * No React, no DOM — safe in workers and tests.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';

/** AGENTS.md §6.1 methodology tiers. */
export type MethodologyTier = 'Normative' | 'Scientific' | 'Heuristic';

const TIER_TO_METHODOLOGY: Record<MethodologyTier, NonNullable<EngineMetadata['methodologyType']>> = {
    Normative: 'normative',
    Scientific: 'empirical',
    Heuristic: 'heuristic',
};

/** Deterministic 64-bit string hash (cyrb53 variant) of a JSON-serialisable payload. */
export function computeDeterministicHash(payload: unknown): string {
    const raw = JSON.stringify(payload);
    let h1 = 0xdeadbeef ^ raw.length;
    let h2 = 0x41c6ce57 ^ raw.length;
    for (let i = 0; i < raw.length; i++) {
        const ch = raw.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export interface EngineTraceSpec {
    readonly moduleName: string;
    readonly engineVersion: string;
    readonly tier: MethodologyTier;
    /** Exact source: standard number and clause, or handbook, edition and section. */
    readonly standardReference: string;
    readonly methodologyCitation: string;
    readonly assumptions: readonly string[];
    readonly input: object;
    readonly result: object;
    readonly warnings?: readonly string[];
}

export function buildEngineMetadata(spec: EngineTraceSpec): EngineMetadata {
    const calculationHash = computeDeterministicHash({
        m: spec.moduleName,
        v: spec.engineVersion,
        i: spec.input,
        r: spec.result,
    });
    const warnings = [...(spec.warnings ?? [])];
    return {
        calculationId: `${spec.moduleName}-${calculationHash}`,
        engineVersion: spec.engineVersion,
        moduleName: spec.moduleName,
        timestamp: Date.now(),
        inputSnapshot: { ...spec.input },
        methodologyType: TIER_TO_METHODOLOGY[spec.tier],
        standardReference: spec.standardReference,
        methodologyCitation: `${spec.tier} tier — ${spec.methodologyCitation}`,
        assumptions: [...spec.assumptions],
        validationStatus: warnings.length > 0 ? 'warning' : 'success',
        warnings,
        calculationHash,
    };
}

/** Throws when a value is not a finite number greater than zero. */
export function requirePositive(value: number, name: string): void {
    if (!Number.isFinite(value) || value <= 0) {
        throw new Error(`${name} must be a finite number greater than zero`);
    }
}

/** Throws when a value is not a finite number greater than or equal to zero. */
export function requireNonNegative(value: number, name: string): void {
    if (!Number.isFinite(value) || value < 0) {
        throw new Error(`${name} must be a finite number greater than or equal to zero`);
    }
}
