/**
 * Send-time snapshot of a bolt calculation for the technical drawing.
 *
 * The calculator (VDI 2230 solver) runs ONCE, in the calculator. At the moment the user sends the
 * part to the drawing, the caller hands this module the result object it already has plus the
 * EngineMetadata fields and a timestamp; we store a deep-frozen copy. The drawing side
 * (technicalDrawingGenerator → fastenerSheetNotes) only reads that copy — it must never import or
 * call a solver (AGENTS.md: export / viewers do not recompute formulas).
 *
 * Pure: no Date.now(), no solver import, no React. Tier: Normative (values quoted from
 * VDI 2230 Blatt 1:2015 / ISO 898-1 results; nothing is computed here).
 */
import { snapshotFromBoltResults, type StoredBoltCalc, type FastenerSheetInput, type SheetFastener } from './fastenerSheetNotes';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';

export interface BoltSendInput {
  /** result object returned by the solver at this moment (read as-is) */
  results: Record<string, any>;
  /** solver inputs at this moment */
  inputs: Record<string, number | string>;
  designation: string;
  muThread: number;
  muHead: number;
  alphaA?: number;
  grade?: string;
  /** EngineMetadata of that solver run (tier, source, version, hash) */
  metadata: Pick<EngineMetadata, 'methodologyType' | 'standardReference' | 'methodologyCitation' | 'engineVersion' | 'calculationHash'>;
  /** moment of sending, supplied by the caller (never read from the clock here) */
  now: Date;
}

function deepFreeze<T>(o: T): T {
  if (o && typeof o === 'object' && !Object.isFrozen(o)) {
    Object.freeze(o);
    for (const v of Object.values(o as Record<string, unknown>)) deepFreeze(v);
  }
  return o;
}

/** Immutable snapshot: inputs, quoted results, methodology tier + source, timestamp. */
export function createBoltCalcSnapshot(s: BoltSendInput): Readonly<StoredBoltCalc> {
  const standard = s.metadata.standardReference ?? 'VDI 2230 Blatt 1:2015 / ISO 898-1';
  const base = snapshotFromBoltResults(s.results, { designation: s.designation, muThread: s.muThread, muHead: s.muHead, alphaA: s.alphaA, grade: s.grade, standard, now: s.now });
  return deepFreeze({
    ...base,
    inputs: { ...s.inputs },
    engine: {
      tier: s.metadata.methodologyType ?? 'normative',
      source: s.metadata.methodologyCitation ?? standard,
      engineVersion: s.metadata.engineVersion,
      calculationHash: s.metadata.calculationHash,
    },
  });
}

/** Returns new sheet overrides with the fastener + its stored snapshot (replaces any earlier send). */
export function withBoltSnapshot<O extends { fastener?: FastenerSheetInput }>(overrides: O, fastener: SheetFastener, snapshot: Readonly<StoredBoltCalc>): O {
  return { ...overrides, fastener: { fastener, calc: snapshot } };
}
