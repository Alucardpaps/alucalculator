/**
 * Generic VR calculator form logic for schema-driven calculators (CalculatorSchemaV2).
 * The same evaluation path as the desktop UniversalCalcRenderer: every input wrapped with
 * createValidatedValue(value, unit, 'user'), then the schema's own pure calculationEngine. No formula is
 * re-implemented here; outputs, units, precision, warnings and standards come from the schema.
 *
 * Methodology (AGENTS.md §6.1): the cited tier/standards are the schema's (metadata.verifiedStandards);
 * this file only adapts input/output, verified by src/tests/xrCalcForm.test.ts over every registry schema.
 */

import { createValidatedValue, type CalculationResult, type ValidatedEngineeringValue } from '@/types/engineering';
import { isSchemaV2, type CalculatorSchemaV2, type SchemaInputField } from '@/types/calculator-schema-v2';

export type FieldKind = 'number' | 'option' | 'boolean' | 'unsupported';

export function fieldKind(f: SchemaInputField): FieldKind {
  if (f.options && f.options.length > 0) return 'option';
  if (typeof f.defaultValue === 'boolean') return 'boolean';
  if (typeof f.defaultValue === 'number' || f.defaultValue === null) return 'number';
  return 'unsupported'; // free text inputs: no 3D keyboard form for those
}

/** A "nice" stepper increment: schema step, else ~1% of the range or of the value, snapped to 1/2/5·10ⁿ. */
export function stepFor(f: SchemaInputField, value: number): number {
  if (f.validation?.step && f.validation.step > 0) return f.validation.step;
  const span = f.validation?.min !== undefined && f.validation?.max !== undefined ? f.validation.max - f.validation.min : NaN;
  const base = Number.isFinite(span) && span > 0 ? span / 100 : Math.abs(value) > 0 ? Math.abs(value) / 20 : 1;
  const p = Math.pow(10, Math.floor(Math.log10(base)));
  const m = base / p;
  return (m < 1.5 ? 1 : m < 3.5 ? 2 : m < 7.5 ? 5 : 10) * p;
}

export function clampToField(f: SchemaInputField, v: number): number {
  let r = v;
  if (f.validation?.min !== undefined) r = Math.max(f.validation.min, r);
  if (f.validation?.max !== undefined) r = Math.min(f.validation.max, r);
  return Number(r.toPrecision(12));
}

export function defaultValues(schema: CalculatorSchemaV2): Record<string, number | string | boolean> {
  const out: Record<string, number | string | boolean> = {};
  for (const f of schema.inputs) {
    const d = f.defaultValue;
    if (d !== null && d !== undefined) out[f.key] = d;
    else if (f.options?.length) out[f.key] = f.options[0].value;
    else out[f.key] = f.validation?.min ?? 0;
  }
  return out;
}

function validated(schema: CalculatorSchemaV2, values: Record<string, number | string | boolean>): Record<string, ValidatedEngineeringValue> {
  const v: Record<string, ValidatedEngineeringValue> = {};
  for (const f of schema.inputs) v[f.key] = createValidatedValue(values[f.key] as number, f.unit, 'user');
  return v;
}

export function visibleInputs(schema: CalculatorSchemaV2, values: Record<string, number | string | boolean>): SchemaInputField[] {
  const v = validated(schema, values);
  return schema.inputs.filter((f) => {
    try {
      return !f.condition || f.condition(v);
    } catch {
      return true;
    }
  });
}

export interface FormOutput {
  key: string;
  label: string;
  unit: string;
  text: string;
  warn: boolean;
}

export interface FormResult {
  ok: boolean;
  outputs: FormOutput[];
  warnings: string[];
  error?: string;
}

export function formatValue(v: unknown, precision = 3): string {
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) return '—';
    const a = Math.abs(v);
    return a !== 0 && (a >= 1e6 || a < 1e-3) ? v.toExponential(precision) : v.toFixed(precision);
  }
  if (typeof v === 'boolean') return v ? '✓' : '✗';
  return v === undefined || v === null ? '—' : String(v);
}

export function evaluateForm(schema: CalculatorSchemaV2, values: Record<string, number | string | boolean>): FormResult {
  try {
    const r = schema.calculationEngine(validated(schema, values));
    const outputs: FormOutput[] = schema.outputs.map((o) => {
      const val = r?.outputs?.[o.key]?.value;
      const n = typeof val === 'number' ? val : NaN;
      const th = o.warningThreshold;
      const warn = !!th && Number.isFinite(n) && ((th.min !== undefined && n < th.min) || (th.max !== undefined && n > th.max));
      return { key: o.key, label: o.label, unit: String(o.unit), text: formatValue(val, o.precision ?? 3), warn };
    });
    return { ok: true, outputs, warnings: (r?.warnings ?? []).map((w) => w.message) };
  } catch (err) {
    return { ok: false, outputs: [], warnings: [], error: (err as Error)?.message || String(err) };
  }
}

/** The schema engine's raw result (typed values, severities, arrays) for visuals; null when the engine throws. */
export function engineResult(schema: CalculatorSchemaV2, values: Record<string, number | string | boolean>): CalculationResult | null {
  try {
    return schema.calculationEngine(validated(schema, values)) ?? null;
  } catch {
    return null;
  }
}

/** The schema of a loaded registry module: its default export, else the first named export that is a V2 schema. */
export function schemaFromModule(m: unknown): unknown {
  const mod = (m ?? {}) as Record<string, unknown>;
  if (isSchemaV2(mod.default)) return mod.default;
  for (const v of Object.values(mod)) if (isSchemaV2(v)) return v;
  return mod.default ?? m;
}

export interface Renderability {
  ok: boolean;
  reason?: 'not-v2' | 'text-input' | 'engine-error' | 'no-outputs';
  detail?: string;
}

/** Can the generic 3D form render this schema? (checked on load; non-renderable ones say "open on desktop") */
export function renderability(schema: unknown): Renderability {
  if (!isSchemaV2(schema)) return { ok: false, reason: 'not-v2' };
  const bad = schema.inputs.filter((f) => fieldKind(f) === 'unsupported');
  if (bad.length) return { ok: false, reason: 'text-input', detail: bad.map((f) => f.key).join(', ') };
  if (!schema.outputs?.length) return { ok: false, reason: 'no-outputs' };
  const r = evaluateForm(schema, defaultValues(schema));
  if (!r.ok) return { ok: false, reason: 'engine-error', detail: r.error };
  return { ok: true };
}
