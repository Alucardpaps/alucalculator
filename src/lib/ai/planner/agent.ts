/**
 * AeGiS agent — "the LLM plans and extracts parameters; deterministic engines
 * compute and draw".
 *
 *   request ─► retrieve top-k capability cards (+ few-shot examples)
 *           ─► LLM JSON plan ─► validate ─► 1 repair retry ─► deterministic router fallback
 *           ─► execute on engines ─► structured facts (value, unit, standard, pass/fail)
 *           ─► answer that cites the facts; numbers not from an engine are flagged.
 *
 * The LLM is injected (`llm`), so the whole pipeline runs and is tested without a
 * provider. No React.
 */

import { buildCapabilityIndex } from '../capabilities';
import { createRetriever, cardsWithinBudget, type CapabilityRetriever, type RankedCapability } from '../capabilities/retrieval';
import { extractQuantities } from '../capabilities/quantities';
import type { Capability } from '../capabilities/types';
import { executeStep, type PlanStep } from '../tools/executor';
import { fmt, type Fact, type ToolAction, type ToolResult } from '../tools/facts';
import { extractJson, plannerSystemPrompt, repairMessage, validatePlan } from './protocol';
import { routeRequest, bindArgs } from './router';
import { retrieveExamples } from '../grounding/examples';
import type { ChatMessage } from '../providers';

export type LlmFn = (messages: ChatMessage[], opts: { json: boolean; maxTokens: number; temperature: number }) => Promise<string>;

export interface AgentRequest {
  query: string;
  language: string;
  pathname?: string;
  /** live page / bus context (already compact text) */
  pageContext?: string | null;
  llm?: LlmFn | null;
  /** character budget for capability cards (small local models get less) */
  cardBudget?: number;
  /** ask the LLM for a short commentary on the facts (default: when llm is set) */
  commentary?: boolean;
  /** evaluation: never show the case under test as its own few-shot example */
  fewShotExclude?: string;
  /** a page hands over an explicit engine plan built from its live values (no planning) */
  plan?: PlanStep[];
  /** per-call LLM time limit (small local models on CPU are slow) */
  llmTimeoutMs?: number;
}

export type PlanSource = 'llm' | 'llm-repaired' | 'router' | 'page';

export interface AgentOutcome {
  plan: PlanStep[];
  planSource: PlanSource;
  planErrors: string[];
  ranked: RankedCapability[];
  results: ToolResult[];
  facts: Fact[];
  actions: ToolAction[];
  assumptions: string[];
  warnings: string[];
  answer: string;
  /** answer without the facts list (UI renders facts as a card) */
  brief: string;
  /** numbers in the commentary that no engine produced */
  unverified: string[];
}

let retrieverP: Promise<CapabilityRetriever> | null = null;
export function getRetriever(): Promise<CapabilityRetriever> {
  if (!retrieverP) retrieverP = buildCapabilityIndex().then(createRetriever);
  return retrieverP;
}

const lang2 = (l: string): 'en' | 'tr' => (l === 'tr' ? 'tr' : 'en');

/** Quick check (no LLM): does this request belong to a computing engine? */
export async function quickRoute(query: string) {
  const r = await getRetriever();
  const route = routeRequest(query, r);
  const top = route.ranked[0];
  const computeLike = !!top && top.cap.computes && route.quantities.length > 0 && route.confidence >= 0.3;
  return { ...route, computeLike, top: top?.cap as Capability | undefined };
}

async function planWithLlm(req: AgentRequest, retriever: CapabilityRetriever, ranked: RankedCapability[]): Promise<{ steps: PlanStep[]; source: PlanSource; errors: string[] } | null> {
  if (!req.llm) return null;
  const lang = lang2(req.language);
  const cards = cardsWithinBudget(ranked, req.cardBudget ?? 3000, lang);
  const examples = retrieveExamples(req.query, 3)
    .filter((e) => e.request !== req.fewShotExclude)
    .slice(0, 2)
    .map((e) => ({ request: e.request, plan: e.plan }));
  const sys = plannerSystemPrompt(cards, examples, lang);
  const user = req.pageContext ? `${req.query}\n\n(Current page data:\n${req.pageContext.slice(0, 800)})` : req.query;
  const messages: ChatMessage[] = [{ role: 'system', content: sys }, { role: 'user', content: user }];
  let raw: string;
  try {
    raw = await req.llm(messages, { json: true, maxTokens: 400, temperature: 0.1 });
  } catch {
    return null;
  }
  let v = validatePlan(extractJson(raw), retriever.byId);
  if (!v.errors.length && v.steps.length) return { steps: v.steps, source: 'llm', errors: [] };
  const firstErrors = v.errors.length ? v.errors : ['empty plan'];
  if (v.errors.length) {
    try {
      const raw2 = await req.llm([...messages, { role: 'assistant', content: raw }, { role: 'user', content: repairMessage(v.errors) }], { json: true, maxTokens: 400, temperature: 0 });
      v = validatePlan(extractJson(raw2), retriever.byId);
      if (!v.errors.length && v.steps.length) return { steps: v.steps, source: 'llm-repaired', errors: firstErrors };
    } catch {
      /* fall through to the router */
    }
  }
  return { steps: [], source: 'router', errors: firstErrors };
}

// ── answer composition ────────────────────────────────────────────────────────
const STATUS_ICON = { pass: '✓', warn: '⚠', fail: '✗' } as const;

export function factsMarkdown(facts: Fact[], lang: 'en' | 'tr'): string {
  if (!facts.length) return '';
  return facts
    .filter((f) => !f.input)
    .map((f) => `• ${f.label[lang]}: **${fmt(f.value)}${f.unit && f.unit !== '-' ? ` ${f.unit}` : ''}**${f.status ? ` ${STATUS_ICON[f.status]}` : ''}${f.standard ? ` — ${f.standard}` : ''}`)
    .join('\n');
}

const STD_RE = /\b(?:ISO|DIN|EN|VDI|ASME|AGMA|IEC|IEEE|TS|ASTM|AISC|API|ISO\/TR)\s?[\d.\-/:]+(?:-\d+)*/gi;
const NUM_RE = /-?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?/gi;

/** Numbers in `text` that are neither engine facts nor given in the request. */
export function findUnverifiedNumbers(text: string, facts: Fact[], query: string): string[] {
  const known: number[] = [];
  for (const f of facts) if (typeof f.value === 'number') known.push(f.value);
  for (const m of query.replace(STD_RE, ' ').matchAll(NUM_RE)) known.push(Number(m[0].replace(',', '.')));
  for (const q of extractQuantities(query)) known.push(q.value);
  const close = (a: number) => known.some((b) => Math.abs(a - b) <= Math.max(1e-9, 0.006 * Math.abs(b)) || Number(a.toPrecision(2)) === Number(b.toPrecision(2)));
  const out: string[] = [];
  for (const m of text.replace(STD_RE, ' ').matchAll(NUM_RE)) {
    const n = Number(m[0].replace(',', '.'));
    if (!Number.isFinite(n) || (Number.isInteger(n) && Math.abs(n) <= 10)) continue; // counts, list numbers
    if (!close(n)) out.push(m[0]);
  }
  return [...new Set(out)];
}

/** Mark unverified numbers inline so the user sees them. */
export function markUnverified(text: string, unverified: string[]): string {
  if (!unverified.length) return text;
  const set = new Set(unverified);
  return text.replace(STD_RE, (s) => `\u0000${s}\u0001`).replace(/(\u0000[^\u0001]*\u0001)|(-?\d+(?:[.,]\d+)?(?:e[+-]?\d+)?)/gi, (all, std, n) => (std ? std : set.has(n) ? `${n}⁽?⁾` : n)).replace(/[\u0000\u0001]/g, '');
}

/**
 * One failure (sign-in refused, provider down, timeout) disables the LLM for the rest
 * of this request, so the user never sees a second consent dialog or a stalled answer.
 */
function guardLlm(llm: LlmFn | null | undefined, timeoutMs: number): LlmFn | null {
  if (!llm) return null;
  let down = false;
  return async (messages, o) => {
    if (down) throw new Error('llm unavailable');
    try {
      return await Promise.race([
        llm(messages, o),
        new Promise<never>((_, rej) => setTimeout(() => rej(new Error('llm timeout')), timeoutMs)),
      ]);
    } catch (e) {
      down = true;
      throw e;
    }
  };
}

export async function runAgent(reqIn: AgentRequest): Promise<AgentOutcome> {
  const req: AgentRequest = { ...reqIn, llm: guardLlm(reqIn.llm, reqIn.llmTimeoutMs ?? 90_000) };
  const retriever = await getRetriever();
  const lang = lang2(req.language);
  const route = routeRequest(req.query, retriever);
  const ranked = route.ranked;

  let plan: PlanStep[] = [];
  let planSource: PlanSource = 'router';
  let planErrors: string[] = [];
  const llmPlan = req.plan ? null : await planWithLlm(req, retriever, ranked);
  // Small models chain unrelated tools before the right one ("gear → bearings → shaft"
  // for a shaft request). Keep only steps the retriever also ranks for this request, plus
  // FEA / generator follow-ups; the router's own choice is always admissible.
  const admissible = new Set([...ranked.slice(0, 3).map((r) => r.cap.id), ...route.plan.map((s) => s.tool)]);
  const kept = llmPlan?.steps.filter((s) => admissible.has(s.tool) || /^(fea|generator):/.test(s.tool)) ?? [];
  // when the model also picked the router's engine, run that one first
  const routerTop = route.plan[0]?.tool;
  const ti = kept.findIndex((s) => s.tool === routerTop);
  if (ti > 0) kept.unshift(...kept.splice(ti, 1));
  if (llmPlan && kept.length < llmPlan.steps.length) planErrors.push(`dropped unrelated steps: ${llmPlan.steps.filter((s) => !kept.includes(s)).map((s) => s.tool).join(', ')}`);
  if (llmPlan && kept.length) {
    // The LLM chose the tools; numbers written in the request with units are extracted
    // deterministically and win over the model's copy (small models write "160" for
    // 160 bar into an MPa argument, or drop Ø values). The model only fills the rest.
    plan = kept.map((s) => {
      const cap = retriever.byId.get(s.tool);
      if (!cap || !cap.inputs.length) return s;
      const grounded = bindArgs(cap, req.query, route.quantities);
      // a number the model wrote that appears nowhere in the request is invented: drop it
      // (the engine then uses its documented default or derives it, e.g. T from P and n)
      const textNums = [...req.query.matchAll(/-?\d+(?:[.,]\d+)?/g)].map((m) => Number(m[0].replace(',', '.')));
      const known = [...textNums, ...route.quantities.map((q) => q.value)];
      const invented = (v: unknown) => typeof v === 'number' && !known.some((n) => Math.abs(n - v) <= 1e-9 + 0.005 * Math.abs(n) || Math.abs(n * 1000 - v) < 1e-6 || Math.abs(n / 10 - v) < 1e-9 || Math.abs(n * 10 - v) < 1e-9);
      for (const [k, v] of Object.entries(s.args)) {
        if (grounded[k] === undefined && invented(v)) {
          planErrors.push(`${s.tool}.${k}=${String(v)} not in the request — dropped`);
          delete s.args[k];
        }
      }
      for (const [k, v] of Object.entries(grounded)) {
        if (k === 'prompt') continue;
        if (s.args[k] !== undefined && s.args[k] !== v) planErrors.push(`${s.tool}.${k}: model ${String(s.args[k])} → text ${String(v)}`);
      }
      return { tool: s.tool, args: { ...s.args, ...Object.fromEntries(Object.entries(grounded).filter(([k]) => k !== 'prompt' || s.args.prompt === undefined)) } };
    });
    planSource = llmPlan.source;
    planErrors = [...llmPlan.errors, ...planErrors];
  } else if (llmPlan) {
    plan = route.plan;
    planErrors = [...llmPlan.errors, ...planErrors];
  } else if (req.plan?.length) {
    plan = req.plan;
    planSource = 'page';
  } else {
    plan = route.plan;
    planErrors = [];
  }

  const results: ToolResult[] = [];
  for (const step of plan) {
    const cap = retriever.byId.get(step.tool);
    if (!cap) continue;
    results.push(await executeStep(cap, step, req.query));
  }
  const facts = results.flatMap((r) => r.facts);
  const actions = results.flatMap((r) => r.actions);
  const assumptions = results.flatMap((r) => r.assumptions);
  const warnings = results.flatMap((r) => r.warnings).filter(Boolean);
  const errors = results.filter((r) => !r.ok).map((r) => `${r.capabilityId}: ${r.error}`);

  // deterministic answer — always present, never invented
  const titles = plan.map((s) => retriever.byId.get(s.tool)).filter(Boolean).map((c) => c!.title[lang]);
  const head = titles.length
    ? `${lang === 'tr' ? 'Çalıştırılan motor' : 'Engine run'}: **${titles.join(' → ')}**${planSource === 'router' ? (lang === 'tr' ? ' (deterministik yönlendirici)' : ' (deterministic router)') : ''}`
    : lang === 'tr' ? 'Bu isteğe uyan bir hesap motoru bulamadım.' : 'No engine matched this request.';
  const parts = [head];
  const table = factsMarkdown(facts, lang);
  if (table) parts.push(table);
  if (assumptions.length) parts.push(`${lang === 'tr' ? 'Varsayımlar' : 'Assumptions'}: ${assumptions.slice(0, 6).join('; ')}`);
  if (errors.length) parts.push(`⚠ ${errors.join('; ')}`);
  let answer = parts.join('\n\n');
  let brief = parts.filter((p) => p !== table).join('\n\n');
  let unverified: string[] = [];

  if (req.llm && (req.commentary ?? true) && facts.length) {
    const factLines = facts.map((f) => `${f.key} = ${fmt(f.value)} ${f.unit}${f.status ? ` (${f.status})` : ''}${f.standard ? ` [${f.standard}]` : ''}`).join('\n');
    try {
      const comment = await req.llm(
        [
          { role: 'system', content: `You are AeGiS, a senior mechanical design engineer. Comment on the engine results in 2-4 short sentences in ${lang === 'tr' ? 'Turkish' : 'English'}. Use ONLY numbers from FACTS; do not compute new numbers. Cite the standard in brackets. Say clearly if a check fails and what to change.` },
          { role: 'user', content: `Request: ${req.query}\n\nFACTS:\n${factLines}` },
        ],
        { json: false, maxTokens: 300, temperature: 0.3 },
      );
      const text = comment.trim();
      if (text) {
        unverified = findUnverifiedNumbers(text, facts, req.query);
        const note = unverified.length ? `\n\n⁽?⁾ ${lang === 'tr' ? 'Bu sayılar bir motordan gelmiyor — doğrulanmadı.' : 'These numbers did not come from an engine — unverified.'}` : '';
        answer += `\n\n${markUnverified(text, unverified)}${note}`;
        brief += `\n\n${markUnverified(text, unverified)}${note}`;
      }
    } catch {
      /* commentary is optional */
    }
  }
  return { plan, planSource, planErrors, ranked, results, facts, actions, assumptions, warnings, answer, brief, unverified };
}
