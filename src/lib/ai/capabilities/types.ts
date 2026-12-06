/**
 * AeGiS capability model — one record per thing the OS can do, derived from the
 * existing registries (see ./sources). Pure types.
 */

import type { EngineeringPortType, MethodologyTier } from '@/flow/types/core';

export type CapabilityDomain =
  | 'engine' // first-class deterministic engines (ShaftDesign, CylinderDesign, …)
  | 'flow-node' // Flow Engine nodes (typed ports, compute())
  | 'calculator' // schema calculators (V1/V2 registry, calculationEngine())
  | 'tool' // canonical tool pages (route)
  | 'module' // UDA modules (manifest.json) and OS window modules
  | 'cad2d' // 2D CAD commands
  | 'part3d' // Part Studio features
  | 'studio' // design-studio workspaces (sheet metal, weldments, assembly, BOM, drawings)
  | 'fea' // FEA analysis types
  | 'export' // file exports
  | 'generator'; // AI-guided generators (Text-to-CAD 3D/2D/Flow, architectural plan)

export interface CapField {
  name: string;
  /** human unit label as shown in the UI ("mm", "N·m", "-") */
  unit: string;
  /** semantic port type when the unit maps to one */
  port?: EngineeringPortType;
  label?: string;
  default?: unknown;
  min?: number;
  max?: number;
  options?: Array<string | number>;
  required?: boolean;
}

/** Executor tool ids (see ../tools). */
export type ToolId =
  | 'engine'
  | 'flow.node'
  | 'calc.run'
  | 'open.route'
  | 'cad.generate'
  | 'arch.plan';

export interface Capability {
  /** globally unique, `<domain>:<registry id>` */
  id: string;
  title: { en: string; tr: string };
  domain: CapabilityDomain;
  /** where it came from, e.g. `flow:NODE_REGISTRY`, `canonical:CANONICAL_TOOLS` */
  source: string;
  /** registry key inside `source` (for coverage checks) */
  sourceKey: string;
  description?: string;
  keywords: string[];
  inputs: CapField[];
  outputs: CapField[];
  standards: string[];
  tier?: MethodologyTier;
  /** how the executor runs it */
  invoke: { tool: ToolId; args?: Record<string, unknown> };
  /** page that hosts it (prefill via query params where supported) */
  route?: string;
  example?: { en: string; tr?: string };
  /** true when the executor returns engine-verified numbers (vs. navigation only) */
  computes: boolean;
}
