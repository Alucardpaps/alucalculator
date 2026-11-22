/**
 * Pure helpers for the VR calculator inputs (no React, no three.js): valid ranges, detent sliders,
 * segmented option keys, live per-field validation messages, an undo / redo history of input sets and
 * presets. Unit tested in src/tests/xrCalcInputs.test.ts.
 *
 * Validation messages are the schema's own: `validation.warnings` conditions (with their standard
 * reference) and the engine's warnings addressed to a field. Nothing is re-derived here.
 */

import type { CalculatorSchemaV2, SchemaInputField } from '@/types/calculator-schema-v2';

export type Values = Record<string, number | string | boolean>;

/** Closed valid range of a numeric input, or null when either end is open. */
export function rangeOf(f: SchemaInputField): { min: number; max: number } | null {
  const min = f.validation?.min;
  const max = f.validation?.max;
  return typeof min === 'number' && typeof max === 'number' && Number.isFinite(min) && Number.isFinite(max) && max > min ? { min, max } : null;
}

/** Compact number text: 6 significant digits, no trailing zeros, exponent only when huge / tiny. */
export function numText(v: number): string {
  if (!Number.isFinite(v)) return '—';
  const a = Math.abs(v);
  if (a !== 0 && (a >= 1e7 || a < 1e-4)) return v.toExponential(2);
  return Number(v.toPrecision(6)).toString();
}

/** Range text for the label row: "0.5 … 50" / "≥ 1" / "≤ 100" / "". */
export function rangeText(f: SchemaInputField): string {
  const min = f.validation?.min;
  const max = f.validation?.max;
  const hasMin = typeof min === 'number' && Number.isFinite(min);
  const hasMax = typeof max === 'number' && Number.isFinite(max);
  if (hasMin && hasMax) return `${numText(min!)} … ${numText(max!)}`;
  if (hasMin) return `≥ ${numText(min!)}`;
  if (hasMax) return `≤ ${numText(max!)}`;
  return '';
}

/** Max detents on a VR slider: ~8 mm apart on a 0.4 m track is still a clean ray target. */
export const MAX_DETENTS = 21;

/**
 * Detent values for a ranged input: every schema step when that gives ≤ MAX_DETENTS positions, else
 * 11 positions on a "nice" grid (1 / 2 / 2.5 / 5 · 10ⁿ) that always includes both ends.
 */
export function detentValues(f: SchemaInputField): number[] | null {
  const r = rangeOf(f);
  if (!r) return null;
  const span = r.max - r.min;
  const step = f.validation?.step;
  if (step && step > 0 && span / step <= MAX_DETENTS - 1 + 1e-9) {
    const n = Math.floor(span / step + 1e-9);
    const out = Array.from({ length: n + 1 }, (_, i) => Number((r.min + i * step).toPrecision(12)));
    if (out[out.length - 1] < r.max - 1e-9) out.push(r.max);
    return out;
  }
  const raw = span / 10;
  const p = Math.pow(10, Math.floor(Math.log10(raw)));
  const m = raw / p;
  const nice = (m <= 1 ? 1 : m <= 2 ? 2 : m <= 2.5 ? 2.5 : m <= 5 ? 5 : 10) * p;
  const integer = f.validation?.step !== undefined && Number.isInteger(f.validation.step);
  const g = integer ? Math.max(1, Math.round(nice)) : nice;
  const out = [r.min];
  for (let v = Math.ceil((r.min + g * 1e-6) / g) * g; v < r.max - g * 1e-6; v += g) out.push(Number(v.toPrecision(12)));
  out.push(r.max);
  return out;
}

/** Index of the detent nearest to v. */
export function nearestDetent(values: number[], v: number): number {
  let best = 0;
  for (let i = 1; i < values.length; i++) if (Math.abs(values[i] - v) < Math.abs(values[best] - v)) best = i;
  return best;
}

/** Short key legend for an option: "Counter-Current Flow (Recommended)" → "Counter-Current Flow". */
export function optionLegend(label: string): string {
  return label.replace(/\s*\([^)]*\)\s*/g, ' ').replace(/\s+/g, ' ').trim() || label;
}

/** Options drawn as one row of keys (else ◀ value ▶): up to 4 with short legends. */
export function segmentable(f: SchemaInputField): boolean {
  const o = f.options ?? [];
  return o.length >= 2 && o.length <= 4 && o.every((x) => optionLegend(String(x.label)).length <= 22);
}

export type ControlKind = 'slider' | 'stepper' | 'segmented' | 'cycler' | 'toggle' | 'unsupported';

/** Which VR control renders an input (the form in XrCalcStation uses exactly this). */
export function controlKind(f: SchemaInputField): ControlKind {
  if (f.options && f.options.length > 0) return segmentable(f) ? 'segmented' : 'cycler';
  if (typeof f.defaultValue === 'boolean') return 'toggle';
  if (typeof f.defaultValue === 'number' || f.defaultValue === null) return detentValues(f) ? 'slider' : 'stepper';
  return 'unsupported';
}

export interface FieldMessage {
  text: string;
  severity: 'info' | 'warning' | 'critical';
  standard?: string;
}

/** Live messages for one input: schema warning conditions + engine warnings for that field. */
export function fieldMessages(f: SchemaInputField, values: Values, engineWarnings: { field?: string; message: string; severity?: string }[] = []): FieldMessage[] {
  const out: FieldMessage[] = [];
  const v = values[f.key];
  const ctx: Record<string, number> = {};
  for (const [k, x] of Object.entries(values)) if (typeof x === 'number') ctx[k] = x;
  if (typeof v === 'number') {
    for (const w of f.validation?.warnings ?? []) {
      try {
        if (w.condition(v, ctx)) out.push({ text: w.message, severity: w.severity, standard: w.standardRef });
      } catch {
        /* a warning rule that throws for this input set is not shown */
      }
    }
  }
  for (const w of engineWarnings) {
    if (w.field === f.key && !out.some((m) => m.text === w.message)) out.push({ text: w.message, severity: (w.severity as FieldMessage['severity']) ?? 'warning' });
  }
  return out;
}

// ----------------------------------------------------------------------------- history

export interface History {
  past: Values[];
  future: Values[];
}

export const HISTORY_MAX = 50;
export const emptyHistory = (): History => ({ past: [], future: [] });

/** Record `prev` before a change (identical sets are not recorded). */
export function recordChange(h: History, prev: Values, next: Values): History {
  if (JSON.stringify(prev) === JSON.stringify(next)) return h;
  return { past: [...h.past, prev].slice(-HISTORY_MAX), future: [] };
}

export function undoValues(h: History, current: Values): { h: History; values: Values } | null {
  const prev = h.past[h.past.length - 1];
  if (!prev) return null;
  return { h: { past: h.past.slice(0, -1), future: [current, ...h.future] }, values: prev };
}

export function redoValues(h: History, current: Values): { h: History; values: Values } | null {
  const next = h.future[0];
  if (!next) return null;
  return { h: { past: [...h.past, current], future: h.future.slice(1) }, values: next };
}

// ----------------------------------------------------------------------------- presets

export interface Preset {
  label: string;
  values: Values;
}

interface SavedItem {
  name: string;
  type?: string;
  timestamp?: number;
  snapshot?: { schemaId?: string; inputs?: Record<string, unknown> };
}

/**
 * Presets for a calculator: the schema's example (its default values), then the user's saved results of
 * this calculator in the project (newest first, up to `max`), keeping only the schema's input keys.
 */
export function presetsFor(schema: CalculatorSchemaV2, defaults: Values, saved: SavedItem[], max = 3): Preset[] {
  const keys = new Set(schema.inputs.map((f) => f.key));
  const mine = saved
    .filter((s) => s.type === 'calculation' && s.snapshot?.schemaId === schema.id && s.snapshot.inputs)
    .sort((a, b) => (b.timestamp ?? 0) - (a.timestamp ?? 0))
    .slice(0, max)
    .map((s) => {
      const values: Values = { ...defaults };
      for (const [k, x] of Object.entries(s.snapshot!.inputs!)) if (keys.has(k) && (typeof x === 'number' || typeof x === 'string' || typeof x === 'boolean')) values[k] = x;
      return { label: s.name, values };
    });
  return [{ label: 'Example', values: defaults }, ...mine];
}

/** Default name of a saved VR result: "<title> · <first key value>". */
export function savedName(title: string, firstOutput?: { label: string; text: string; unit: string }): string {
  if (!firstOutput) return title;
  const u = firstOutput.unit && firstOutput.unit !== '-' ? ` ${firstOutput.unit}` : '';
  return `${title} · ${firstOutput.text}${u}`;
}
