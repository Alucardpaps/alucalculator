/**
 * AeGiS executor — runs a validated plan step on the deterministic engines.
 * Every number in a Fact comes from an engine (Flow node compute(), calculator
 * calculationEngine(), ShaftDesignEngine, CylinderDesignEngine …). No React.
 */

import type { Capability } from '../capabilities/types';
import { calculatorSchemas } from '../capabilities';
import { unitOfPort } from '../capabilities/sources';
import { emptyResult, type Fact, type ToolResult } from './facts';
import { ENGINE_TOOLS, getArchPlanAdapter } from './engines';
import { getSchema } from '@/flow/nodes/Registry';
import { createValidatedValue, type ValidatedEngineeringValue } from '@/types/engineering';
import type { EngineeringUnit } from '@/types/engineering';

export interface PlanStep {
  /** capability id, e.g. `engine:shaft`, `flow:mech-bearing-life`, `calc:bolt-stress` */
  tool: string;
  args: Record<string, unknown>;
}

const toNum = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v.replace(',', '.'))) ? Number(v.replace(',', '.')) : undefined);

function runFlowNode(cap: Capability, args: Record<string, unknown>): ToolResult {
  const out = emptyResult(cap.id);
  const nodeId = String(cap.invoke.args?.nodeId ?? cap.sourceKey);
  const node = getSchema(nodeId);
  if (!node) return { ...out, ok: false, error: `unknown flow node ${nodeId}` };
  const input: Record<string, unknown> = {};
  for (const p of node.inputs) {
    const given = args[p.id];
    if (given !== undefined) {
      input[p.id] = p.type === 'string' || p.type === 'material_id' || p.type === 'chemical_formula' || p.options ? given : toNum(given) ?? given;
      out.facts.push({ key: `${nodeId}.${p.id}`, label: { en: p.label, tr: p.label }, value: input[p.id] as Fact['value'], unit: unitOfPort(p.type), port: p.type, source: cap.id, input: true });
    } else if (p.defaultValue !== undefined) {
      input[p.id] = p.defaultValue;
      out.assumptions.push(`${p.label} = ${String(p.defaultValue)} ${unitOfPort(p.type)} (default)`);
    }
  }
  const v = node.validate(input);
  if (!v.valid) return { ...out, ok: false, error: v.errors.join('; ') || 'invalid input' };
  out.warnings.push(...v.warnings);
  let res: Record<string, unknown>;
  try {
    res = node.compute(input) as Record<string, unknown>;
  } catch (e) {
    return { ...out, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  for (const p of node.outputs) {
    const val = res?.[p.id];
    if (val === undefined || val === null || typeof val === 'object') continue;
    if (typeof val === 'number' && !Number.isFinite(val)) continue;
    let status: Fact['status'];
    if (node.check && node.check.outputId === p.id && typeof val === 'number') {
      const pass = node.check.passFromInput ? toNum(input[node.check.passFromInput]) ?? node.check.pass : node.check.pass;
      const ok = node.check.mode === 'min' ? val >= pass : val <= pass;
      const warn = node.check.warn !== undefined && (node.check.mode === 'min' ? val >= node.check.warn : val <= node.check.warn);
      status = ok ? 'pass' : warn ? 'warn' : 'fail';
    }
    out.facts.push({ key: `${nodeId}.${p.id}`, label: { en: p.label, tr: p.label }, value: val as Fact['value'], unit: unitOfPort(p.type), port: p.type, source: cap.id, standard: node.isoStandard ?? node.source, tier: node.tier, status });
  }
  return out;
}

function runCalculator(cap: Capability, args: Record<string, unknown>): ToolResult {
  const out = emptyResult(cap.id);
  const id = String(cap.invoke.args?.calcId ?? cap.sourceKey);
  const schema = calculatorSchemas.get(id) as
    | { inputs: Array<{ key: string; label: string; unit: EngineeringUnit; defaultValue: unknown; validation?: { min?: number; max?: number } }>; outputs: Array<{ key: string; label: string; unit: string }>; calculationEngine: (i: Record<string, ValidatedEngineeringValue>) => { outputs: Record<string, ValidatedEngineeringValue>; warnings?: Array<{ message?: string } | string> }; documentation?: { standards?: Array<{ code: string }> } }
    | undefined;
  if (!schema || typeof schema.calculationEngine !== 'function') return { ...out, ok: false, error: `calculator ${id} has no engine` };
  const inputs: Record<string, ValidatedEngineeringValue> = {};
  try {
    for (const f of schema.inputs) {
      const given = args[f.key];
      const raw = given !== undefined ? (typeof f.defaultValue === 'number' ? toNum(given) ?? given : given) : f.defaultValue;
      if (raw === null || raw === undefined) continue;
      if (given === undefined) out.assumptions.push(`${f.label} = ${String(raw)} ${f.unit} (default)`);
      else out.facts.push({ key: `${id}.${f.key}`, label: { en: f.label, tr: f.label }, value: raw as Fact['value'], unit: String(f.unit), source: cap.id, input: true });
      inputs[f.key] = createValidatedValue(raw as number | string | boolean, f.unit, given !== undefined ? 'user' : 'assumed', {
        min: f.validation?.min,
        max: f.validation?.max,
        assumptionNote: given === undefined ? `AeGiS: calculator default for ${f.label}` : undefined,
      });
    }
  } catch (e) {
    return { ...out, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  let r: ReturnType<typeof schema.calculationEngine>;
  try {
    r = schema.calculationEngine(inputs);
  } catch (e) {
    return { ...out, ok: false, error: e instanceof Error ? e.message : String(e) };
  }
  const std = schema.documentation?.standards?.[0]?.code ?? cap.standards[0];
  for (const o of schema.outputs) {
    const v = r.outputs?.[o.key];
    if (!v || v.value === undefined || typeof v.value === 'object') continue;
    out.facts.push({ key: `${id}.${o.key}`, label: { en: o.label, tr: o.label }, value: v.value as Fact['value'], unit: String(v.unit ?? o.unit ?? ''), source: cap.id, standard: std, tier: cap.tier });
  }
  for (const w of r.warnings ?? []) out.warnings.push(typeof w === 'string' ? w : w.message ?? '');
  return out;
}

/** Execute one step. Unknown/invalid steps return ok:false with a reason (never throw). */
export async function executeStep(cap: Capability, step: PlanStep, prompt: string): Promise<ToolResult> {
  const args = step.args ?? {};
  switch (cap.invoke.tool) {
    case 'engine': {
      const t = ENGINE_TOOLS[String(cap.invoke.args?.engineId)];
      if (!t) return { ...emptyResult(cap.id), ok: false, error: 'engine missing' };
      try {
        return t.run(args);
      } catch (e) {
        return { ...emptyResult(cap.id), ok: false, error: e instanceof Error ? e.message : String(e) };
      }
    }
    case 'flow.node':
      return runFlowNode(cap, args);
    case 'calc.run':
      return runCalculator(cap, args);
    case 'open.route': {
      const r = emptyResult(cap.id);
      const route = String(cap.invoke.args?.route ?? cap.route ?? '/');
      r.actions.push({ kind: 'navigate', route, label: { en: `Open ${cap.title.en}`, tr: `${cap.title.tr} aç` } });
      return r;
    }
    case 'cad.generate': {
      const r = emptyResult(cap.id);
      const target = (cap.invoke.args?.target as '3d' | '2d' | 'flow') ?? '3d';
      r.actions.push({ kind: 'cad', target, prompt: typeof args.prompt === 'string' && args.prompt ? args.prompt : prompt });
      return r;
    }
    case 'arch.plan': {
      const adapter = getArchPlanAdapter();
      const p = typeof args.prompt === 'string' && args.prompt ? args.prompt : prompt;
      if (adapter) return adapter(p, args);
      const r = emptyResult(cap.id);
      r.actions.push({ kind: 'cad', target: '2d', prompt: p });
      r.warnings.push('architectural plan engine not registered yet — handed to the 2D drafter');
      return r;
    }
  }
}
