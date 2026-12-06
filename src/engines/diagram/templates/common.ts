/**
 * Shared helpers for diagram templates: metadata, graph walks, symbol geometry.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { sha256Hex } from '../sha256';
import { stableHash } from '@/flow/core/hash';
import type {
  DiagramDoc,
  DiagramEdge,
  DiagramNode,
  DiagramSolution,
  DiagramTemplate,
  ParamDef,
  ParamValue,
  ShapePrim,
  SymbolDef,
} from '../schema';
import { num, paramOf, tx } from '../schema';

export const ENGINE_VERSION = '1.0.0';

export function buildMetadata(
  tpl: Pick<DiagramTemplate, 'id' | 'methodologyType' | 'standardReference' | 'methodologyCitation'>,
  doc: DiagramDoc,
  outputs: unknown,
  status: EngineMetadata['validationStatus'],
  warnings: string[],
  assumptions: string[],
): EngineMetadata {
  const inputSnapshot = { templateId: doc.templateId, globals: doc.globals, nodes: doc.nodes.map(({ id, symbol, params }) => ({ id, symbol, params })), edges: doc.edges.map(({ id, from, to, kind, params }) => ({ id, from, to, kind, params })) };
  return {
    calculationId: `diagram.${tpl.id}`,
    engineVersion: ENGINE_VERSION,
    moduleName: 'DiagramStudio',
    timestamp: 0, // deterministic: the UI stamps wall-clock time when it reports
    inputSnapshot,
    methodologyType: tpl.methodologyType,
    standardReference: tpl.standardReference,
    methodologyCitation: tpl.methodologyCitation,
    assumptions,
    validationStatus: status,
    warnings,
    calculationHash: sha256Hex(stableHash({ inputSnapshot, outputs, engine: ENGINE_VERSION })),
  };
}

export function emptySolution(): Omit<DiagramSolution, 'metadata'> {
  return { nodeResults: {}, edgeResults: {}, summary: [], checks: [], highlight: [], needsData: [] };
}

/** Finish a solution: derive status from checks and attach metadata. */
export function finish(
  tpl: DiagramTemplate,
  doc: DiagramDoc,
  sol: Omit<DiagramSolution, 'metadata'>,
  assumptions: string[] = [],
  warnings: string[] = [],
): DiagramSolution {
  // Topology guard for every template: a symbol with no connection is almost
  // always a drafting (or AI) mistake and must not pass silently.
  if (doc.nodes.length > 1 && tpl.layout !== 'plan') {
    const linked = new Set<string>();
    for (const e of doc.edges) {
      linked.add(e.from);
      linked.add(e.to);
    }
    for (const n of doc.nodes) {
      if (!linked.has(n.id) && !sol.checks.some((c) => c.id === `isolated-${n.id}`)) {
        sol.checks.push({
          id: `isolated-${n.id}`,
          target: n.id,
          ok: false,
          message: tx(`${n.label || n.id} is not connected to anything.`, `${n.label || n.id} hiçbir şeye bağlı değil.`),
        });
      }
    }
  }
  const failed = sol.checks.some((c) => c.ok === false);
  const unknown = sol.checks.some((c) => c.ok === null) || sol.needsData.length > 0;
  const status: EngineMetadata['validationStatus'] = warnings.some((w) => w.startsWith('ERROR')) ? 'error' : failed || unknown || warnings.length ? 'warning' : 'success';
  const outputs = { n: sol.nodeResults, e: sol.edgeResults, s: sol.summary, c: sol.checks.map((c) => [c.id, c.ok]) };
  return { ...sol, metadata: buildMetadata(tpl, doc, outputs, status, warnings, assumptions) };
}

// ───────────── parameter access with symbol defaults ─────────────

export function symbolOf(tpl: DiagramTemplate, n: DiagramNode): SymbolDef | undefined {
  return tpl.symbols.find((s) => s.id === n.symbol);
}

export function nodeParam(tpl: DiagramTemplate, n: DiagramNode, key: string): ParamValue {
  return paramOf(symbolOf(tpl, n)?.params ?? [], n.params, key);
}
export function nodeNum(tpl: DiagramTemplate, n: DiagramNode, key: string): number {
  return num(nodeParam(tpl, n, key));
}
export function edgeParam(tpl: DiagramTemplate, e: DiagramEdge, key: string): ParamValue {
  return paramOf(tpl.edgeKinds.find((k) => k.id === e.kind)?.params ?? [], e.params, key);
}
export function edgeNum(tpl: DiagramTemplate, e: DiagramEdge, key: string): number {
  return num(edgeParam(tpl, e, key));
}
export function globalParam(tpl: DiagramTemplate, doc: DiagramDoc, key: string): ParamValue {
  return paramOf(tpl.globals, doc.globals, key);
}
export function globalNum(tpl: DiagramTemplate, doc: DiagramDoc, key: string): number {
  return num(globalParam(tpl, doc, key));
}

// ───────────── graph helpers ─────────────

export function outEdges(doc: DiagramDoc, id: string): DiagramEdge[] {
  return doc.edges.filter((e) => e.from === id);
}
export function inEdges(doc: DiagramDoc, id: string): DiagramEdge[] {
  return doc.edges.filter((e) => e.to === id);
}

/** Edges along the first directed path from → to (BFS), or null. */
export function pathEdges(doc: DiagramDoc, from: string, to: string): DiagramEdge[] | null {
  const prev = new Map<string, DiagramEdge>();
  const seen = new Set([from]);
  const q = [from];
  while (q.length) {
    const n = q.shift()!;
    if (n === to) break;
    for (const e of outEdges(doc, n)) {
      if (seen.has(e.to)) continue;
      seen.add(e.to);
      prev.set(e.to, e);
      q.push(e.to);
    }
  }
  if (!seen.has(to)) return null;
  const out: DiagramEdge[] = [];
  let cur = to;
  while (cur !== from) {
    const e = prev.get(cur)!;
    out.unshift(e);
    cur = e.from;
  }
  return out;
}

// ───────────── symbol geometry helpers ─────────────

export function arcPts(cx: number, cy: number, r: number, a0Deg: number, a1Deg: number, n = 12): [number, number][] {
  const pts: [number, number][] = [];
  for (let i = 0; i <= n; i++) {
    const a = ((a0Deg + ((a1Deg - a0Deg) * i) / n) * Math.PI) / 180;
    pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]);
  }
  return pts;
}

export const box = (w: number, h: number): ShapePrim => ({ k: 'rect', x: -w / 2, y: -h / 2, w, h });

export function sym(
  id: string,
  en: string,
  tr: string,
  w: number,
  h: number,
  shape: ShapePrim[],
  params: ParamDef[] = [],
  tag?: string,
): SymbolDef {
  return { id, title: { en, tr }, w, h, shape, params, tag };
}

export function p(
  key: string,
  en: string,
  tr: string,
  kind: ParamDef['kind'],
  def: ParamValue,
  min?: number,
  max?: number,
  extra: Partial<ParamDef> = {},
): ParamDef {
  return { key, label: { en, tr }, kind, default: def, min, max, ...extra };
}

let seq = 0;
/** Short readable ids for examples and AI output. */
export function nid(prefix: string): string {
  seq += 1;
  return `${prefix}${seq}`;
}
