/**
 * Validation of AI-generated Flow graphs against the real node registry, and the node
 * catalog text used in the Flow system prompt (generated from the registry so the prompt
 * can never name a schemaId or port that does not exist).
 *
 * Pure: no React, no stores. Heuristic Tier (AGENTS.md §6) — it checks structure, ids and
 * port types exactly as ExecutionEngine does (validateGraphPorts / getExecutionOrder).
 */

import { NODE_REGISTRY } from '@/flow/nodes/Registry';
import { findPort, arePortsCompatible } from '@/flow/core/ports';
import type { EngineeringNodeSchema } from '@/flow/types/core';

export interface FlowIssue {
  path: string;
  message: string;
}

/** Nodes the Flow AI may use, in prompt order. Every id must be registered (tested). */
export const FLOW_AI_NODE_IDS = [
  'input-constant-power', 'input-constant-rpm', 'input-constant-torque', 'input-constant-force',
  'input-constant-pressure', 'input-constant-length', 'input-constant-diameter', 'input-constant-module',
  'input-constant-teeth', 'input-constant-angle', 'input-constant-helix', 'input-constant-ratio', 'input-constant',
  'mech-material',
  'mech-power-torque', 'mech-gear-spur', 'mech-gear-helical', 'mech-belt-drive', 'mech-chain-drive',
  'mech-torsion', 'mech-shaft-design', 'mech-bearing-life', 'mech-bolt-stress', 'mech-spring-design',
  'mech-hydraulic-cylinder', 'mech-pressure-vessel-code',
  'mech-beam-deflection', 'geom-i-beam', 'geom-rhs-tube', 'geom-chs-pipe', 'mech-column-buckling', 'mech-weld-joint',
  'val-safety-factor', 'export-dxf', 'export-pdf-report',
] as const;

const fmtPorts = (ports: EngineeringNodeSchema['inputs']) => ports.map((p) => `${p.id} [${p.type}]`).join(', ');

/** One line per node: `schemaId (standard): inputs -> outputs`, generated from the registry. */
export function buildFlowNodeCatalog(ids: readonly string[] = FLOW_AI_NODE_IDS, registry = NODE_REGISTRY): string {
  return ids
    .map((id) => registry.get(id))
    .filter((s): s is EngineeringNodeSchema => !!s)
    .map((s) => `- "${s.id}"${s.isoStandard ? ` (${s.isoStandard})` : ''}: ${fmtPorts(s.inputs) || '(no inputs)'} -> ${fmtPorts(s.outputs) || '(no outputs)'}`)
    .join('\n');
}

const isObj = (v: unknown): v is Record<string, any> => !!v && typeof v === 'object' && !Array.isArray(v);

/**
 * Checks an AI graph before it is loaded: node ids unique, every schemaId registered,
 * every edge between existing nodes and existing ports with identical port types, no cycles.
 */
export function validateFlowGraph(rawNodes: unknown, rawEdges: unknown, registry = NODE_REGISTRY): FlowIssue[] {
  const issues: FlowIssue[] = [];
  if (!Array.isArray(rawNodes) || rawNodes.length === 0) {
    issues.push({ path: 'nodes', message: 'must be a non-empty array of nodes' });
    return issues;
  }
  if (rawEdges !== undefined && !Array.isArray(rawEdges)) {
    issues.push({ path: 'edges', message: 'must be an array' });
    return issues;
  }
  const edges = (rawEdges as unknown[] | undefined) ?? [];
  const schemaOf = new Map<string, EngineeringNodeSchema>();
  const seen = new Set<string>();

  rawNodes.forEach((n, i) => {
    const path = `nodes[${i}]`;
    if (!isObj(n)) {
      issues.push({ path, message: 'must be an object' });
      return;
    }
    const id = typeof n.id === 'string' && n.id ? n.id : '';
    if (!id) issues.push({ path: `${path}.id`, message: 'is required (string)' });
    else if (seen.has(id)) issues.push({ path: `${path}.id`, message: `duplicate node id "${id}"` });
    seen.add(id);
    const schemaId = n.data?.schemaId ?? n.schemaId;
    const schema = typeof schemaId === 'string' ? registry.get(schemaId) : undefined;
    if (!schema) {
      issues.push({ path: `${path}.data.schemaId`, message: `"${String(schemaId)}" is not a registered node; use one of the catalog ids` });
    } else if (id) {
      schemaOf.set(id, schema);
    }
  });

  edges.forEach((e, i) => {
    const path = `edges[${i}]`;
    if (!isObj(e)) {
      issues.push({ path, message: 'must be an object' });
      return;
    }
    const src = schemaOf.get(String(e.source));
    const tgt = schemaOf.get(String(e.target));
    if (!seen.has(String(e.source))) issues.push({ path: `${path}.source`, message: `node "${e.source}" does not exist` });
    if (!seen.has(String(e.target))) issues.push({ path: `${path}.target`, message: `node "${e.target}" does not exist` });
    if (!src || !tgt) return;
    const sp = findPort(src, e.sourceHandle, 'output');
    const tp = findPort(tgt, e.targetHandle, 'input');
    if (!sp) issues.push({ path: `${path}.sourceHandle`, message: `"${e.sourceHandle}" is not an output of ${src.id}; outputs: ${src.outputs.map((p) => p.id).join(', ')}` });
    if (!tp) issues.push({ path: `${path}.targetHandle`, message: `"${e.targetHandle}" is not an input of ${tgt.id}; inputs: ${tgt.inputs.map((p) => p.id).join(', ')}` });
    if (sp && tp && !arePortsCompatible(sp.type, tp.type)) {
      issues.push({ path, message: `type mismatch: ${src.id}.${sp.id} is ${sp.type} but ${tgt.id}.${tp.id} needs ${tp.type}` });
    }
  });

  // cycle check (Kahn)
  const indeg = new Map<string, number>([...seen].map((id) => [id, 0]));
  const out = new Map<string, string[]>();
  for (const e of edges) {
    if (!isObj(e) || !indeg.has(String(e.source)) || !indeg.has(String(e.target))) continue;
    indeg.set(String(e.target), (indeg.get(String(e.target)) ?? 0) + 1);
    out.set(String(e.source), [...(out.get(String(e.source)) ?? []), String(e.target)]);
  }
  const queue = [...indeg].filter(([, d]) => d === 0).map(([id]) => id);
  let visited = 0;
  while (queue.length) {
    const id = queue.shift()!;
    visited++;
    for (const t of out.get(id) ?? []) {
      indeg.set(t, (indeg.get(t) ?? 0) - 1);
      if (indeg.get(t) === 0) queue.push(t);
    }
  }
  if (visited < indeg.size) issues.push({ path: 'edges', message: 'the graph contains a cycle; Flow graphs must feed forward only' });
  return issues;
}
