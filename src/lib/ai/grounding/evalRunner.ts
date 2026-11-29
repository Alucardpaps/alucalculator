/**
 * Evaluation runner for the AeGiS planner. Runs every grounding example through
 * the agent (deterministic router by default, or a live LLM when `llm` is given),
 * executes the plan on the engines and scores:
 *   - tool: first step picks the expected capability
 *   - args: every `mustArgs` value is bound (±0.5 %)
 *   - facts: every `expect` range holds on the engine output
 * No React; used by vitest and by the in-app "Eğitim & Veri" panel.
 */

import { runAgent, type LlmFn } from '../planner/agent';
import { GROUNDING_EXAMPLES, GROUNDING_VERSION, type GroundingExample } from './examples';

export interface EvalCase {
  id: string;
  domain: GroundingExample['domain'];
  lang: 'tr' | 'en';
  expectedTool: string;
  gotTool: string | null;
  toolOk: boolean;
  argsOk: boolean;
  factsOk: boolean;
  planSource: string;
  detail: string[];
}

export interface EvalReport {
  version: string;
  mode: 'router' | 'llm';
  total: number;
  toolAccuracy: number;
  argAccuracy: number;
  factAccuracy: number;
  /** all three checks pass */
  accuracy: number;
  cases: EvalCase[];
  ms: number;
}

const near = (a: unknown, b: unknown) =>
  typeof a === 'number' && typeof b === 'number' ? Math.abs(a - b) <= Math.max(1e-9, 0.005 * Math.abs(b)) : String(a).toLowerCase() === String(b).toLowerCase();

export async function runGroundingEval(opts: { llm?: LlmFn | null; examples?: GroundingExample[]; onCase?: (c: EvalCase) => void } = {}): Promise<EvalReport> {
  const t0 = Date.now();
  const examples = opts.examples ?? GROUNDING_EXAMPLES;
  const cases: EvalCase[] = [];
  for (const ex of examples) {
    const out = await runAgent({ query: ex.request, language: ex.lang, llm: opts.llm ?? null, commentary: false, cardBudget: 2400, fewShotExclude: ex.request });
    const detail: string[] = [];
    const expectedTool = ex.plan[0].tool;
    const got = out.plan[0]?.tool ?? null;
    const alt = ex.alts?.find((a) => a.tool === got);
    const toolOk = (got === expectedTool || !!alt) && ex.plan.slice(1).every((s, i) => out.plan[i + 1]?.tool === s.tool);
    if (!toolOk) detail.push(`plan ${out.plan.map((s) => s.tool).join(' → ') || '∅'} ≠ ${ex.plan.map((s) => s.tool).join(' → ')}`);
    let argsOk = true;
    for (const [k, v] of Object.entries((alt ? alt.mustArgs : ex.mustArgs) ?? {})) {
      const g = out.plan[0]?.args?.[k];
      if (!near(g, v)) {
        argsOk = false;
        detail.push(`arg ${k}=${String(g)} ≠ ${String(v)}`);
      }
    }
    let factsOk = true;
    for (const [k, [lo, hi]] of Object.entries((alt?.expect ?? ex.expect) ?? {})) {
      const f = out.facts.find((x) => x.key === k && !x.input) ?? out.facts.find((x) => x.key === k);
      const v = typeof f?.value === 'number' ? f.value : NaN;
      if (!(v >= lo && v <= hi)) {
        factsOk = false;
        detail.push(`fact ${k}=${Number.isNaN(v) ? 'missing' : v} ∉ [${lo}, ${hi}]`);
      }
    }
    const c: EvalCase = { id: ex.id, domain: ex.domain, lang: ex.lang, expectedTool, gotTool: got, toolOk, argsOk, factsOk, planSource: out.planSource, detail };
    cases.push(c);
    opts.onCase?.(c);
  }
  const n = Math.max(1, cases.length);
  const pct = (f: (c: EvalCase) => boolean) => Math.round((1000 * cases.filter(f).length) / n) / 10;
  return {
    version: GROUNDING_VERSION,
    mode: opts.llm ? 'llm' : 'router',
    total: cases.length,
    toolAccuracy: pct((c) => c.toolOk),
    argAccuracy: pct((c) => c.argsOk),
    factAccuracy: pct((c) => c.factsOk),
    accuracy: pct((c) => c.toolOk && c.argsOk && c.factsOk),
    cases,
    ms: Date.now() - t0,
  };
}
