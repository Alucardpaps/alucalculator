/**
 * Pass / fail checks for the VR result panel, read from what the schema engine reports — no formula here.
 *
 * A check is an output with a limit:
 *  - `threshold`: the schema's own warningThreshold (min → value must stay ≥ min, util = min / value;
 *    max → value ≤ max, util = value / max);
 *  - `utilisation`: an output the engine names a utilisation / usage (key or label), in % or as a ratio;
 *    the limit is 100 % by definition of a utilisation;
 *  - `safety`: a safety-factor output (key SF… / …SF / safetyFactor, or a "safety factor" label) without a threshold;
 *    limit SF ≥ 1, the failure boundary (the standard's required SF is not reported by the engine, so the
 *    bar shows how far from failure, not the design margin).
 * Utilisation ≤ 1 passes; the governing check is the one with the highest utilisation.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — classification of engine outputs; verified by
 * src/tests/xrCalcChecks.test.ts. The engine's own methodology / standards are cited on the panel.
 */

import type { CalculatorSchemaV2, SchemaOutputField } from '@/types/calculator-schema-v2';

export type CheckBasis = 'threshold' | 'utilisation' | 'safety';

export interface CalcCheck {
  key: string;
  label: string;
  value: number;
  unit: string;
  /** demand / capacity (1 = at the limit) */
  util: number;
  /** "≥ 1.5", "≤ 100 %" … */
  limitText: string;
  basis: CheckBasis;
  pass: boolean;
}

export interface CheckSummary {
  checks: CalcCheck[];
  /** index into checks of the governing (highest utilisation) check, −1 when none */
  governing: number;
  /** all checks pass (true when there are none) */
  pass: boolean;
}

type RawOutputs = Record<string, { value?: unknown }> | undefined;

const UTIL_RE = /(utili[sz]ation|usage)/i;
const isSafety = (o: SchemaOutputField) => /^SF|SF$/.test(o.key) || /safetyfactor/i.test(o.key) || /safety factor/i.test(o.label);

function fmt(n: number): string {
  return Number(n.toPrecision(3)).toString();
}

/** One output → check, or null when it carries no limit. */
export function checkOf(o: SchemaOutputField, value: unknown): CalcCheck | null {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  const unit = String(o.unit ?? '');
  const base = { key: o.key, label: o.label, value, unit: unit === '-' ? '' : unit };
  const th = o.warningThreshold;
  if (th && (th.min !== undefined || th.max !== undefined)) {
    // both bounds: the nearer one governs
    const utils: { u: number; t: string }[] = [];
    if (th.min !== undefined) utils.push({ u: value > 0 ? th.min / value : value === 0 && th.min > 0 ? Infinity : th.min <= value ? 0 : Infinity, t: `≥ ${fmt(th.min)}` });
    if (th.max !== undefined) utils.push({ u: th.max > 0 ? value / th.max : value <= th.max ? 0 : Infinity, t: `≤ ${fmt(th.max)}` });
    const w = utils.reduce((a, b) => (b.u > a.u ? b : a));
    const util = Math.max(0, w.u);
    return { ...base, util, limitText: `${w.t}${base.unit ? ` ${base.unit}` : ''}`, basis: 'threshold', pass: util <= 1 };
  }
  if (UTIL_RE.test(o.key) || UTIL_RE.test(o.label)) {
    const pct = unit === '%';
    const util = Math.max(0, pct ? value / 100 : value);
    return { ...base, util, limitText: pct ? '≤ 100 %' : '≤ 1', basis: 'utilisation', pass: util <= 1 };
  }
  if (isSafety(o) && (unit === '-' || unit === '' || unit === 'ratio')) {
    const util = value > 0 ? 1 / value : Infinity;
    return { ...base, util, limitText: '≥ 1', basis: 'safety', pass: util <= 1 };
  }
  return null;
}

export function calcChecks(schema: Pick<CalculatorSchemaV2, 'outputs'>, raw: { outputs?: RawOutputs } | null): CheckSummary {
  const checks: CalcCheck[] = [];
  for (const o of schema.outputs) {
    const c = checkOf(o, raw?.outputs?.[o.key]?.value);
    if (c) checks.push(c);
  }
  let governing = -1;
  checks.forEach((c, i) => {
    if (governing < 0 || c.util > checks[governing].util) governing = i;
  });
  return { checks, governing, pass: checks.every((c) => c.pass) };
}

/** Bar fill fraction for a utilisation (the bar scale runs to 120 % so an overload shows past the limit mark). */
export const BAR_MAX = 1.2;
export function barFill(util: number): number {
  return Number.isFinite(util) ? Math.max(0, Math.min(1, util / BAR_MAX)) : 1;
}

/** "74 %" / "> 999 %" for display. */
export function utilText(util: number): string {
  if (!Number.isFinite(util) || util > 9.99) return '> 999 %';
  return `${Math.round(util * 100)} %`;
}

/** Outputs the engine left without a value in this mode ("—") are hidden, not shown as rows of dashes. */
export function hasValue(text: string): boolean {
  return text !== '—' && text.trim() !== '';
}
