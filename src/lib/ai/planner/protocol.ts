/**
 * Plan protocol — works without native function calling. The model answers with
 * a small JSON object in plain text:
 *
 *   {"plan":[{"tool":"engine:shaft","args":{"T":120,"rpm":1450,"d":40}}]}
 *
 * This module builds the planner prompt, extracts the JSON from a noisy reply,
 * validates it against the capability schema and produces a repair message.
 * Pure — no I/O.
 */

import type { Capability } from '../capabilities/types';
import type { PlanStep } from '../tools/executor';

export const MAX_STEPS = 4;

export interface FewShot {
  request: string;
  plan: PlanStep[];
}

export function plannerSystemPrompt(cards: string, examples: FewShot[], lang: 'en' | 'tr'): string {
  const ex = examples
    .map((e) => `Request: ${e.request}\nJSON: ${JSON.stringify({ plan: e.plan })}`)
    .join('\n\n');
  return `You are the planner of AeGiS inside AluCAD OS. You do NOT calculate or draw anything yourself.
You choose which deterministic engine(s) to run and extract their arguments from the request.

TOOLS (id — title | in: arg[unit]=default | out | std):
${cards}

RULES:
- Use only tool ids from the list. At most ${MAX_STEPS} steps.
- args: only the input names shown for that tool, numbers in the unit shown (convert: 2 kN = 2000 N, 160 bar = 16 MPa, 5.5 kW stays 5.5).
- Leave out args the user did not give — the engine uses its documented default.
- Never invent results. For drawings or 3D models use a generator tool with {"prompt": "..."}.
- If nothing fits, return {"plan":[]}.

${ex ? `EXAMPLES:\n${ex}\n\n` : ''}Reply with ONE JSON object only, no prose, no code fences. The user writes in ${lang === 'tr' ? 'Turkish' : 'English'}.`;
}

/** Extract the first JSON object (or array) from a model reply. */
export function extractJson(raw: string): unknown {
  const text = raw.trim().replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '');
  const starts = [text.indexOf('{'), text.indexOf('[')].filter((i) => i >= 0);
  if (!starts.length) return undefined;
  const start = Math.min(...starts);
  const open = text[start];
  const close = open === '{' ? '}' : ']';
  let depth = 0;
  let inStr = false;
  for (let i = start; i < text.length; i++) {
    const c = text[i];
    if (inStr) {
      if (c === '\\') i++;
      else if (c === '"') inStr = false;
      continue;
    }
    if (c === '"') inStr = true;
    else if (c === open) depth++;
    else if (c === close && --depth === 0) {
      const slice = text.slice(start, i + 1);
      try {
        return JSON.parse(slice);
      } catch {
        try {
          // common small-model slips: single quotes, trailing commas
          return JSON.parse(slice.replace(/'/g, '"').replace(/,\s*([}\]])/g, '$1'));
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

export interface PlanValidation {
  steps: PlanStep[];
  errors: string[];
}

const toNumber = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && /^-?\d+(?:[.,]\d+)?$/.test(v.trim()) ? Number(v.trim().replace(',', '.')) : v);

/** Validate a parsed reply against the capability index. */
export function validatePlan(parsed: unknown, byId: Map<string, Capability>): PlanValidation {
  const errors: string[] = [];
  let rawSteps: unknown[] = [];
  if (Array.isArray(parsed)) rawSteps = parsed;
  else if (parsed && typeof parsed === 'object') {
    const o = parsed as Record<string, unknown>;
    if (Array.isArray(o.plan)) rawSteps = o.plan;
    else if (typeof o.tool === 'string') rawSteps = [o];
    else errors.push('missing "plan" array');
  } else errors.push('reply is not JSON');

  const steps: PlanStep[] = [];
  for (const [i, s] of rawSteps.slice(0, MAX_STEPS).entries()) {
    if (!s || typeof s !== 'object') {
      errors.push(`step ${i + 1}: not an object`);
      continue;
    }
    const st = s as Record<string, unknown>;
    const tool = String(st.tool ?? st.id ?? st.name ?? '');
    const cap = byId.get(tool);
    if (!cap) {
      errors.push(`step ${i + 1}: unknown tool "${tool}"`);
      continue;
    }
    const argsIn = st.args && typeof st.args === 'object' ? (st.args as Record<string, unknown>) : {};
    const names = new Map(cap.inputs.map((f) => [f.name.toLowerCase(), f]));
    const args: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(argsIn)) {
      const f = names.get(k.toLowerCase());
      if (!f) {
        if (k === 'prompt' && (cap.domain === 'generator' || cap.invoke.tool === 'cad.generate')) args.prompt = String(v);
        else if (cap.inputs.length) errors.push(`step ${i + 1} (${tool}): unknown arg "${k}" — allowed: ${cap.inputs.map((x) => x.name).join(', ')}`);
        continue;
      }
      const val = toNumber(v);
      if (typeof val === 'number') {
        if (f.min !== undefined && val < f.min) errors.push(`step ${i + 1} (${tool}): ${f.name}=${val} below min ${f.min}`);
        if (f.max !== undefined && val > f.max) errors.push(`step ${i + 1} (${tool}): ${f.name}=${val} above max ${f.max}`);
      }
      args[f.name] = val;
    }
    steps.push({ tool, args });
  }
  if (rawSteps.length > MAX_STEPS) errors.push(`too many steps (max ${MAX_STEPS})`);
  return { steps, errors };
}

export const repairMessage = (errors: string[]) =>
  `Your JSON had problems:\n- ${errors.join('\n- ')}\nReply again with ONE corrected JSON object only.`;
