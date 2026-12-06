/**
 * AeGiS bridge for the Diagram Studio: "describe it → typed diagram".
 *
 * The model only produces / edits the typed DiagramDoc JSON. Every value is validated against
 * the template schema (unknown symbols / params dropped, numbers clamped to the declared range),
 * and all engineering results come from the deterministic template solver afterwards.
 * Runs in the browser on the user's own AI connection (no /api route).
 */

import { DIAGRAM_TEMPLATES, getTemplate, solveDiagram } from './registry';
import { autoLayout } from './geometry';
import type { DiagramDoc, DiagramEdge, DiagramNode, DiagramTemplate, ParamDef, ParamValue } from './schema';
import { UNIT_LABEL } from './schema';

// ───────────────────────── prompt ─────────────────────────

function describeParams(defs: ParamDef[]): string {
  return defs
    .map((d) => {
      const unit = UNIT_LABEL[d.kind] ? ` [${UNIT_LABEL[d.kind]}]` : '';
      const opts = d.options ? ` one of ${d.options.map((o) => JSON.stringify(o.value)).join('|')}` : '';
      return `${d.key}${unit}${opts} (default ${JSON.stringify(d.default)})`;
    })
    .join(', ');
}

export function describeTemplate(t: DiagramTemplate): string {
  const lines = [
    `### templateId "${t.id}" — ${t.title.en} (${t.drawingStandard})`,
    t.aiHint,
    t.globals.length ? `globals: ${describeParams(t.globals)}` : 'globals: none',
    'symbols:',
    ...t.symbols.map((s) => `  - "${s.id}" ${s.title.en}${s.params.length ? `: ${describeParams(s.params)}` : ''}`),
    'edge kinds:',
    ...t.edgeKinds.map((k) => `  - "${k.id}" ${k.title.en}${k.params.length ? `: ${describeParams(k.params)}` : ''}`),
  ];
  return lines.join('\n');
}

export function buildDiagramSystemPrompt(templateId?: string, lang: 'en' | 'tr' = 'en'): string {
  const tpls = templateId ? DIAGRAM_TEMPLATES.filter((t) => t.id === templateId) : DIAGRAM_TEMPLATES;
  return [
    'You are AeGiS, the diagram engineer of AluCAD OS. Convert the user\'s description into ONE engineering diagram as strict JSON.',
    'Output ONLY JSON, no prose, no markdown fence:',
    '{"templateId": string, "title": string, "globals": {key: value}, "nodes": [{"id": string, "symbol": string, "label": string, "params": {key: value}}], "edges": [{"id": string, "from": nodeId, "to": nodeId, "kind": string, "label"?: string, "params": {key: value}}]}',
    'Rules:',
    '- Use only the templateIds, symbol ids, edge kinds and parameter keys listed below. Values are plain numbers in the unit shown (no unit strings).',
    '- Never compute or output results (velocities, currents, probabilities, floats …). A deterministic engine computes them.',
    '- Omit a parameter you do not know so the default applies; never invent catalogue or standard table values.',
    '- Give equipment short tags as labels (P-101, QF1, C1 …). Coordinates are not needed.',
    `- Labels and title in ${lang === 'tr' ? 'Turkish' : 'English'}.`,
    '- When editing an existing diagram, return the complete updated diagram and keep existing ids.',
    '',
    ...tpls.map(describeTemplate),
  ].join('\n');
}

// ───────────────────────── validation ─────────────────────────

export interface ParsedDiagram {
  doc: DiagramDoc;
  warnings: string[];
}

export class DiagramParseError extends Error {}

function extractJson(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const s = text.indexOf('{');
  const e = text.lastIndexOf('}');
  if (s < 0 || e <= s) throw new DiagramParseError('no JSON object in the AI answer');
  try {
    return JSON.parse(text.slice(s, e + 1));
  } catch (err) {
    throw new DiagramParseError(`invalid JSON: ${(err as Error).message}`);
  }
}

function cleanParams(defs: ParamDef[], raw: unknown, where: string, warnings: string[]): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  if (!raw || typeof raw !== 'object') return out;
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const d = defs.find((x) => x.key === k);
    if (!d) {
      warnings.push(`${where}: unknown parameter "${k}" dropped`);
      continue;
    }
    if (d.kind === 'text') {
      out[k] = String(v ?? '').slice(0, 200);
      continue;
    }
    if (d.kind === 'choice') {
      const val = String(v);
      if (d.options?.some((o) => o.value === val)) out[k] = val;
      else warnings.push(`${where}: "${k}" = ${val} is not an allowed option`);
      continue;
    }
    const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n)) {
      warnings.push(`${where}: "${k}" is not a number`);
      continue;
    }
    let c = n;
    if (d.min !== undefined && c < d.min) c = d.min;
    if (d.max !== undefined && c > d.max) c = d.max;
    if (c !== n) warnings.push(`${where}: "${k}" clamped from ${n} to ${c}`);
    out[k] = c;
  }
  return out;
}

const safeId = (s: unknown, fallback: string) => {
  const v = String(s ?? '').replace(/[^\w.-]/g, '').slice(0, 40);
  return v || fallback;
};

/** Validate an AI answer (or any external JSON) into a DiagramDoc. */
export function parseDiagramJson(raw: string | unknown, fallbackTemplateId?: string, previous?: DiagramDoc): ParsedDiagram {
  const j = (typeof raw === 'string' ? extractJson(raw) : raw) as Record<string, unknown>;
  if (!j || typeof j !== 'object') throw new DiagramParseError('not an object');
  const warnings: string[] = [];
  const tpl = getTemplate(String(j.templateId ?? '')) ?? (fallbackTemplateId ? getTemplate(fallbackTemplateId) : undefined);
  if (!tpl) throw new DiagramParseError(`unknown templateId "${String(j.templateId)}"`);
  if (j.templateId !== tpl.id) warnings.push(`templateId set to ${tpl.id}`);

  const prevPos = new Map((previous?.nodes ?? []).map((n) => [n.id, n]));
  const nodes: DiagramNode[] = [];
  const seen = new Set<string>();
  const rawNodes = Array.isArray(j.nodes) ? j.nodes : [];
  rawNodes.slice(0, 300).forEach((rn: any, i: number) => {
    const sym = tpl.symbols.find((s) => s.id === rn?.symbol);
    if (!sym) {
      warnings.push(`node ${i}: unknown symbol "${rn?.symbol}" dropped`);
      return;
    }
    let id = safeId(rn.id, `n${i + 1}`);
    while (seen.has(id)) id = `${id}_`;
    seen.add(id);
    const prev = prevPos.get(id);
    nodes.push({
      id,
      symbol: sym.id,
      label: String(rn.label ?? sym.tag ?? sym.title.en).slice(0, 60),
      x: Number.isFinite(rn.x) ? rn.x : prev?.x ?? NaN,
      y: Number.isFinite(rn.y) ? rn.y : prev?.y ?? NaN,
      params: cleanParams(sym.params, rn.params, `node ${id}`, warnings),
    });
  });
  if (!nodes.length && tpl.layout !== 'plan') throw new DiagramParseError('the diagram has no valid nodes');

  const edges: DiagramEdge[] = [];
  const eSeen = new Set<string>();
  const rawEdges = Array.isArray(j.edges) ? j.edges : [];
  rawEdges.slice(0, 600).forEach((re: any, i: number) => {
    const from = String(re?.from ?? '');
    const to = String(re?.to ?? '');
    if (!seen.has(from) || !seen.has(to) || from === to) {
      warnings.push(`edge ${i}: endpoints ${from} → ${to} invalid, dropped`);
      return;
    }
    const kind = tpl.edgeKinds.find((k) => k.id === re.kind) ?? tpl.edgeKinds[0];
    if (kind.id !== re.kind) warnings.push(`edge ${i}: kind "${re.kind}" → "${kind.id}"`);
    let id = safeId(re.id, `e${i + 1}`);
    while (eSeen.has(id)) id = `${id}_`;
    eSeen.add(id);
    edges.push({ id, from, to, kind: kind.id, label: re.label ? String(re.label).slice(0, 40) : undefined, params: cleanParams(kind.params, re.params, `edge ${id}`, warnings) });
  });

  let doc: DiagramDoc = {
    version: 1,
    templateId: tpl.id,
    title: String(j.title ?? tpl.title.en).slice(0, 120),
    globals: cleanParams(tpl.globals, j.globals, 'globals', warnings),
    nodes,
    edges,
  };
  if (tpl.prepare) {
    // plan templates: the engine builds the underlay and places the standard points; the AI never writes geometry
    const underlay = previous?.templateId === tpl.id ? previous.underlay : undefined;
    return { doc: tpl.prepare({ ...doc, underlay }, previous?.templateId === tpl.id ? previous : undefined), warnings };
  }
  if (nodes.some((n) => !Number.isFinite(n.x) || !Number.isFinite(n.y))) {
    const dir = ['fault-tree', 'org-chart', 'flowchart', 'electrical-single-line'].includes(tpl.id) ? 'TB' : 'LR';
    const laid = autoLayout(doc, tpl, dir);
    // keep the positions the user already had
    doc = { ...laid, nodes: laid.nodes.map((n) => (prevPos.has(n.id) && Number.isFinite(prevPos.get(n.id)!.x) ? { ...n, x: prevPos.get(n.id)!.x, y: prevPos.get(n.id)!.y } : n)) };
  }
  return { doc, warnings };
}

/** Strip a doc to what the model needs when editing (no coordinates, no results). */
export function docForPrompt(doc: DiagramDoc): string {
  const tpl = getTemplate(doc.templateId);
  if (tpl?.layout === 'plan') {
    // auto-placed points are regenerated by the engine from the globals: send only manual ones
    const manual = doc.nodes.filter((n) => Number(n.params.auto ?? 0) !== 1);
    return JSON.stringify({
      templateId: doc.templateId,
      title: doc.title,
      globals: doc.globals,
      rooms: (doc.underlay?.rooms ?? []).map((r) => ({ id: r.id, kind: r.kind, areaM2: r.areaM2 })),
      autoPlacedPoints: doc.nodes.length - manual.length,
      nodes: manual.map(({ id, symbol, label, params }) => ({ id, symbol, label, params })),
      edges: [],
    });
  }
  return JSON.stringify({
    templateId: doc.templateId,
    title: doc.title,
    globals: doc.globals,
    nodes: doc.nodes.map(({ id, symbol, label, params }) => ({ id, symbol, label, params })),
    edges: doc.edges.map(({ id, from, to, kind, label, params }) => ({ id, from, to, kind, label, params })),
  });
}

// ───────────────────────── call ─────────────────────────

export interface GenerateDiagramOptions {
  prompt: string;
  templateId?: string;
  current?: DiagramDoc | null;
  lang?: 'en' | 'tr';
  signal?: AbortSignal;
  onDelta?: (chunk: string) => void;
}

/** Check ids that mean the drawing itself is wrong (not the engineering design). */
const TOPOLOGY_CHECK = /^(isolated-|path-|suction$|relief-series-|topology$|terminals$|cycle$|top$|root$|start$|end$|pump$|relief$|fan$|(r|d|o|ev|g|mp)-)/;

/**
 * Topology errors the deterministic engine finds in a diagram. These are
 * fed back to the model once so it can repair connections; engineering
 * failures (undersized motor, overloaded cable) are left for the user.
 */
export function topologyProblems(doc: DiagramDoc): string[] {
  const sol = solveDiagram(doc);
  if (!sol) return [];
  return sol.checks.filter((c) => c.ok === false && TOPOLOGY_CHECK.test(c.id)).map((c) => c.message.en);
}

export async function generateDiagramWithAI(opts: GenerateDiagramOptions): Promise<ParsedDiagram> {
  const { streamChat, PROVIDERS } = await import('@/lib/ai/providers');
  const { getActiveConnection } = await import('@/lib/ai/aiSettingsStore');
  const conn = getActiveConnection();
  if (!conn.ready) throw new Error('not_connected');
  if (PROVIDERS[conn.provider].needsKey && !conn.apiKey) throw new Error('not_connected');
  const templateId = opts.current?.templateId ?? opts.templateId;
  const ask = (user: string, tplId: string | undefined) =>
    streamChat({
      provider: conn.provider,
      model: conn.model,
      apiKey: conn.apiKey,
      baseUrl: conn.baseUrl,
      temperature: 0.1,
      maxTokens: 4000,
      signal: opts.signal,
      onDelta: opts.onDelta,
      messages: [
        { role: 'system', content: buildDiagramSystemPrompt(tplId, opts.lang) },
        { role: 'user', content: user },
      ],
    });
  const user = opts.current
    ? `Current diagram:\n${docForPrompt(opts.current)}\n\nChange request: ${opts.prompt}`
    : opts.prompt;
  const first = parseDiagramJson(await ask(user, templateId), templateId, opts.current ?? undefined);

  // one repair round for drawing (connection) errors found by the engine
  const problems = topologyProblems(first.doc);
  if (problems.length === 0 || opts.signal?.aborted) return first;
  try {
    const fix =
      `Original request: ${opts.prompt}\n\nCurrent diagram:\n${docForPrompt(first.doc)}\n\n` +
      `The engine found these connection errors. Return the full corrected diagram JSON, keeping every component and value the request asked for:\n- ${problems.join('\n- ')}`;
    const repaired = parseDiagramJson(await ask(fix, first.doc.templateId), first.doc.templateId, first.doc);
    if (topologyProblems(repaired.doc).length < problems.length) {
      return { doc: repaired.doc, warnings: [...first.warnings, ...repaired.warnings, `auto-repaired ${problems.length} connection error(s)`] };
    }
  } catch (err) {
    if (opts.signal?.aborted) throw err;
  }
  return { doc: first.doc, warnings: [...first.warnings, ...problems] };
}
