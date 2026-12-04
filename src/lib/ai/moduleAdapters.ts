/**
 * Generic module adapters — connect every calculator / module page to the AI and the
 * 3D/2D/Flow infrastructure by *deriving* the links from existing registries:
 *
 *   - Flow:  MODULE_LINK_REGISTRY (Flow node ↔ module route), else the best-matching
 *            Flow node from the capability index (BM25 over the module title)
 *   - 2D/3D: the dynamic block the link registry names, or a block whose calculatorRoute
 *            is this page (DynamicBlockDef.generate2D / generate3D)
 *   - AI:    the computing capability (engine / calculator / Flow node) for this module
 *   - Bus:   values a page publishes (see publishCalculatorValues)
 *
 * Nothing here is typed per module; counts come from the registries.
 * No React. Loaded lazily (heavy: block definitions, Flow registry).
 */

import { MODULE_LINK_REGISTRY } from '@/flow/core/moduleLinks';
import { serializeGraph, encodeShareHash, type AluFlowFile } from '@/flow/core/graphSerialization';
import { getSchema } from '@/flow/nodes/Registry';
import { DYNAMIC_BLOCKS } from '@/cad/blocks/dynamic/registry';
import type { DynamicBlockDef } from '@/cad/blocks/dynamic/types';
import { getRetriever } from './planner/agent';
import type { Capability } from './capabilities/types';
import { tokenize } from './capabilities/text';
import { ENGINE_TOOLS } from './tools/engines';
import { PAGE_ADAPTERS } from './pageAdapters';
import { CANONICAL_TOOLS } from '@/data/canonicalInventory';

export interface ModuleAdapter {
  /** route (`/gears/`) or calculator id */
  key: string;
  title: string;
  flowNodeId: string | null;
  blockId: string | null;
  /** computing capability AeGiS runs for this module */
  aiCapabilityId: string | null;
  /** live values published to the bus by the page (adapter mounted) */
  publishesBus: boolean;
}

const norm = (r: string) => `/${r.replace(/^\/+|\/+$/g, '')}/`;

/** Pages with a dedicated bus adapter (live values). */
export const DEDICATED_BUS_ROUTES = new Set(['/shafts/', '/cylinders/']);

/** Pages whose AeGiS tool is a first-class engine (the capability's own route). */
const ENGINE_ROUTES: Record<string, string> = Object.fromEntries(Object.values(ENGINE_TOOLS).filter((t) => t.capability.route).map((t) => [norm(t.capability.route!), t.capability.id]));

/** Live values: a dedicated bus adapter or a registered page adapter (src/lib/ai/pageAdapters). */
export const hasLiveValues = (route: string) => DEDICATED_BUS_ROUTES.has(norm(route)) || !!PAGE_ADAPTERS[norm(route)];

function linkForRoute(route: string) {
  const r = norm(route);
  return Object.values(MODULE_LINK_REGISTRY).find((l) => norm(l.moduleRoute) === r) ?? null;
}

function blockForRoute(route: string, linkBlock?: string): DynamicBlockDef | null {
  if (linkBlock) {
    const b = DYNAMIC_BLOCKS.find((x) => x.id === linkBlock);
    if (b) return b;
  }
  const r = norm(route);
  return DYNAMIC_BLOCKS.find((b) => b.calculatorRoute && norm(b.calculatorRoute) === r) ?? null;
}

/** Best Flow node / computing capability for a free title, from the capability index. */
const GENERIC = new Set(['selection', 'thermal', 'handbook', 'tool', 'calculation', 'design', 'calculator', 'analysis', 'check', 'standard', 'engineering', 'solver', 'mechanical', 'iso', 'din', 'en', 'force', 'safety', 'stress', 'number']);
const meaningful = (s: string) => new Set(tokenize(s).filter((t) => !GENERIC.has(t) && t.length > 2));

/**
 * Best computing capability for a module title. Precision over recall: a match must
 * share at least two meaningful tokens with the title (one when the title has one)
 * and win clearly over the runner-up; otherwise there is no link.
 */
async function bestCapability(text: string, domains: Capability['domain'][]): Promise<Capability | null> {
  const r = await getRetriever();
  const want = meaningful(text);
  const ranked = r.rank(text, { k: 5, domains }).filter((x) => x.cap.computes && !/^(input|math|bus)-/.test(x.cap.sourceKey));
  const top = ranked[0];
  if (!top) return null;
  const have = meaningful(`${top.cap.title.en} ${top.cap.sourceKey.replace(/[-_]/g, ' ')} ${top.cap.keywords.join(' ')}`);
  let shared = 0;
  for (const t of want) if (have.has(t)) shared++;
  const need = Math.min(2, want.size);
  const margin = ranked[1] ? top.score / ranked[1].score : 2;
  return shared >= need && (shared >= 2 || margin >= 1.15) ? top.cap : null;
}

/** Workstations (CAD, FEA, Flow, academy …) are not one solver: no solver mapping for them. */
function isSolverRoute(route: string): boolean {
  const t = CANONICAL_TOOLS.find((x) => norm(x.route) === route);
  return !t || t.engineType === 'deterministic_solver';
}

export async function resolveRouteAdapter(route: string, title: string): Promise<ModuleAdapter> {
  const r = norm(route);
  const link = linkForRoute(r);
  const block = blockForRoute(r, link?.dynamicBlockId);
  const solver = isSolverRoute(r);
  const flowCap = link || !solver ? null : await bestCapability(title, ['flow-node']);
  const special = ENGINE_ROUTES[r] ?? null;
  const aiCap = special ?? (link ? `flow:${link.schemaId}` : solver ? (await bestCapability(title, ['engine', 'calculator', 'flow-node']))?.id ?? null : null);
  return {
    key: r,
    title,
    flowNodeId: link?.schemaId ?? flowCap?.sourceKey ?? null,
    blockId: block?.id ?? null,
    aiCapabilityId: aiCap,
    publishesBus: hasLiveValues(r),
  };
}

export async function resolveCalculatorAdapter(calcId: string, title: string): Promise<ModuleAdapter> {
  const r = await getRetriever();
  const cap = r.byId.get(`calc:${calcId}`);
  const flow = await bestCapability(`${title} ${calcId.replace(/-/g, ' ')}`, ['flow-node']);
  const link = flow ? MODULE_LINK_REGISTRY[flow.sourceKey] : undefined;
  const block = link?.dynamicBlockId ? blockForRoute('/', link.dynamicBlockId) : null;
  return {
    key: calcId,
    title,
    flowNodeId: flow?.sourceKey ?? null,
    blockId: block?.id ?? null,
    aiCapabilityId: cap?.computes ? cap.id : flow?.id ?? null,
    publishesBus: true, // UniversalCalcRenderer publishes every V2 calculator
  };
}

export { publishCalculatorValues } from './calcBus';

// ── send-to actions ───────────────────────────────────────────────────────────
/** A result the page judged itself: carried into Flow through the bus, checked by val-sf-check. */
export interface FlowPageCheck {
  busKey: string;
  value: number;
  required: number;
  label: string;
}

/**
 * Flow graph for a module:
 *  - the engine node (same engine as the page) prefilled with the page's live inputs;
 *  - for every result the page judges: bus-read (page value, with the value as fallback)
 *    → val-sf-check (page requirement) — so PASS/FAIL in Flow is the page's own verdict;
 *  - a PDF report node fed by the first page check, else by the engine node's own report.
 */
export function flowFileFor(nodeId: string | null, values: Record<string, unknown> = {}, name?: string, checks: FlowPageCheck[] = []): AluFlowFile | null {
  const schema = nodeId ? getSchema(nodeId) : undefined;
  if (nodeId && !schema) return null;
  const nodes: Array<{ id: string; type: string; position: { x: number; y: number }; data: Record<string, unknown> }> = [];
  const edges: Array<{ source: string; target: string; sourceHandle: string; targetHandle: string }> = [];
  if (schema) {
    const data: Record<string, unknown> = { type: 'engineering', schemaId: schema.id, nodeVersion: schema.version };
    for (const p of schema.inputs) {
      const v = values[p.id];
      data[p.id] = v !== undefined ? v : p.defaultValue;
    }
    nodes.push({ id: 'aegis-n1', type: 'engineering', position: { x: 80, y: 80 }, data });
  }
  const read = getSchema('bus-read-safety-factor');
  const check = getSchema('val-sf-check');
  checks.forEach((c, i) => {
    if (!read || !check) return;
    const y = 80 + (schema ? 420 : 0) + i * 200;
    nodes.push({ id: `aegis-r${i}`, type: 'engineering', position: { x: 80, y }, data: { type: 'engineering', schemaId: read.id, nodeVersion: read.version, key: c.busKey, fallback: c.value, title: c.label } });
    nodes.push({ id: `aegis-c${i}`, type: 'engineering', position: { x: 420, y }, data: { type: 'engineering', schemaId: check.id, nodeVersion: check.version, sf: c.value, required: c.required, title: c.label } });
    edges.push({ source: `aegis-r${i}`, target: `aegis-c${i}`, sourceHandle: 'value', targetHandle: 'sf' });
  });
  const report = getSchema('export-pdf-report');
  const title = name ?? schema?.title ?? 'Page results';
  if (report) {
    const rd: Record<string, unknown> = { type: 'engineering', schemaId: report.id, nodeVersion: report.version, title: `${title} — report`, standard: schema?.isoStandard ?? '' };
    if (checks.length && check) {
      nodes.push({ id: 'aegis-rep', type: 'engineering', position: { x: 780, y: 80 }, data: rd });
      edges.push({ source: 'aegis-c0', target: 'aegis-rep', sourceHandle: 'validation_report', targetHandle: 'validation_report' });
      if (schema?.outputs.some((o) => o.id === 'report_payload')) edges.push({ source: 'aegis-n1', target: 'aegis-rep', sourceHandle: 'report_payload', targetHandle: 'report_payload' });
    } else if (schema?.outputs.some((o) => o.id === 'validation_report')) {
      nodes.push({ id: 'aegis-rep', type: 'engineering', position: { x: 520, y: 80 }, data: rd });
      edges.push({ source: 'aegis-n1', target: 'aegis-rep', sourceHandle: 'validation_report', targetHandle: 'validation_report' });
      if (schema.outputs.some((o) => o.id === 'report_payload')) edges.push({ source: 'aegis-n1', target: 'aegis-rep', sourceHandle: 'report_payload', targetHandle: 'report_payload' });
    }
  }
  return nodes.length ? serializeGraph(nodes, edges, title) : null;
}

export function flowHrefFor(nodeId: string | null, values?: Record<string, unknown>, name?: string, checks?: FlowPageCheck[]): string | null {
  const file = flowFileFor(nodeId, values, name, checks);
  if (!file) return null;
  const enc = encodeShareHash(file);
  if (!enc) return null;
  return `/flow/#flow=${enc}`;
}

export function blockById(id: string): DynamicBlockDef | null {
  return DYNAMIC_BLOCKS.find((b) => b.id === id) ?? null;
}

/** Block parameters: defaults, overridden by same-named values. */
export function blockParams(b: DynamicBlockDef, values: Record<string, unknown> = {}): Record<string, unknown> {
  const p: Record<string, unknown> = { ...b.defaultValues };
  for (const k of Object.keys(p)) if (typeof values[k] === typeof p[k]) p[k] = values[k];
  return p;
}

// ── coverage matrix (computed, never typed) ───────────────────────────────────
export interface AdapterRow {
  key: string;
  kind: 'tool' | 'calculator' | 'uda';
  bus: boolean;
  /** Send-to actions carry the values on screen (page adapter, bus adapter or calculator renderer) */
  live: boolean;
  ai: boolean;
  d3: boolean;
  d2: boolean;
  flow: boolean;
}

export async function adapterMatrix(): Promise<AdapterRow[]> {
  const r = await getRetriever();
  const caps = [...r.byId.values()];
  const rows: AdapterRow[] = [];
  for (const c of caps.filter((x) => x.domain === 'tool' && x.route)) {
    const a = await resolveRouteAdapter(c.route!, c.title.en);
    const b = a.blockId ? blockById(a.blockId) : null;
    rows.push({ key: c.route!, kind: 'tool', bus: a.publishesBus, live: hasLiveValues(c.route!), ai: !!a.aiCapabilityId, d3: !!b || !!linkForRoute(c.route!)?.executeExport3D, d2: !!b, flow: !!a.flowNodeId || !!PAGE_ADAPTERS[norm(c.route!)] });
  }
  for (const c of caps.filter((x) => x.domain === 'calculator')) {
    const a = await resolveCalculatorAdapter(c.sourceKey, c.title.en);
    rows.push({ key: `calc:${c.sourceKey}`, kind: 'calculator', bus: c.computes, live: c.computes, ai: !!a.aiCapabilityId, d3: !!a.blockId, d2: !!a.blockId, flow: !!a.flowNodeId });
  }
  for (const c of caps.filter((x) => x.source === 'uda:manifest.json')) {
    const route = c.route ?? '';
    const a = await resolveRouteAdapter(route, c.title.en);
    const b = a.blockId ? blockById(a.blockId) : null;
    rows.push({ key: `uda:${c.sourceKey}`, kind: 'uda', bus: a.publishesBus, live: hasLiveValues(route), ai: !!a.aiCapabilityId, d3: !!b || route === '/shafts/' || route === '/cylinders/', d2: !!b || route === '/shafts/', flow: !!a.flowNodeId || !!PAGE_ADAPTERS[norm(route)] });
  }
  return rows;
}
