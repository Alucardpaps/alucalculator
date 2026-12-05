/**
 * Structured results that flow back from the deterministic engines to AeGiS.
 * The final answer cites these; any number not traceable to a Fact (or to the
 * user's own request) is flagged as unverified.
 */

import type { EngineeringPortType, MethodologyTier } from '@/flow/types/core';

export interface Fact {
  /** stable key, e.g. `shaft.min_sf` */
  key: string;
  label: { en: string; tr: string };
  value: number | string | boolean;
  /** display unit ("N·m", "mm", "-") */
  unit: string;
  port?: EngineeringPortType;
  /** capability id that produced it */
  source: string;
  standard?: string;
  tier?: MethodologyTier;
  status?: 'pass' | 'warn' | 'fail';
  /** an input the executor filled with a default (not from the request) */
  assumed?: boolean;
  /** input echoed back (vs computed output) */
  input?: boolean;
}

export type ToolAction =
  | { kind: 'navigate'; route: string; label: { en: string; tr: string } }
  | { kind: 'cad'; target: '3d' | '2d' | 'flow'; prompt: string }
  /** engine-drawn 2D entities to append to the 2D editor */
  | { kind: 'cad2d-entities'; entities: unknown[]; title: string; summary?: string }
  /** engine-built parts to append to the 3D design studio (offered, not auto-applied) */
  | { kind: 'design-parts'; parts: unknown[]; label: { en: string; tr: string } }
  /** a building drawing set's programme: rebuilt as per-level 3D solids on click (archImport) */
  | { kind: 'arch-3d'; program: unknown; title: string; idPrefix: string; levels: number; label: { en: string; tr: string } };

export interface ToolResult {
  ok: boolean;
  capabilityId: string;
  facts: Fact[];
  assumptions: string[];
  warnings: string[];
  actions: ToolAction[];
  error?: string;
}

export const emptyResult = (capabilityId: string): ToolResult => ({ ok: true, capabilityId, facts: [], assumptions: [], warnings: [], actions: [] });

export const fmt = (v: Fact['value']) =>
  typeof v === 'number' ? (Math.abs(v) >= 1e5 || (Math.abs(v) < 1e-3 && v !== 0) ? v.toExponential(3) : String(+v.toPrecision(5))) : String(v);
