/**
 * Quantity extraction: finds "Ø40", "120 Nm", "5,5 kW", "2 kN", "1450 d/dk", "160 bar"
 * in free TR/EN text and returns values in the semantic port unit with an explicit,
 * documented conversion factor (no hidden conversions downstream).
 * Pure — no I/O.
 */

import type { EngineeringPortType } from '@/flow/types/core';
import { fold } from './text';

export interface Quantity {
  /** value already converted to `port` unit */
  value: number;
  port: EngineeringPortType;
  /** the literal text matched, e.g. "2 kN" */
  raw: string;
  /** folded words just before the number (for argument naming) */
  context: string;
  /** folded words right after the quantity */
  after: string;
  index: number;
  /** ISO metric thread designation ("M12", "M12x1.25"): pitch given or null = coarse */
  metricThread?: { pitch: number | null };
}

interface UnitRule {
  re: string;
  port: EngineeringPortType;
  factor: number;
}

/** Unit spellings → semantic port + factor into that port's unit. Longest first. */
const UNITS: UnitRule[] = [
  { re: 'kn\\s*[.·*x]?\\s*m', port: 'torque_nm', factor: 1000 },
  { re: 'n\\s*[.·*x]?\\s*mm', port: 'torque_nm', factor: 0.001 },
  { re: 'n\\s*[.·*x]?\\s*m|nm', port: 'torque_nm', factor: 1 },
  { re: 'kn', port: 'force_n', factor: 1000 },
  { re: 'kgf', port: 'force_n', factor: 9.80665 },
  { re: 'n(?:ewton)?', port: 'force_n', factor: 1 },
  { re: 'kw', port: 'power_kw', factor: 1 },
  { re: 'hp|bg|beygir', port: 'power_kw', factor: 0.7457 },
  { re: 'w(?:att)?', port: 'power_kw', factor: 0.001 },
  { re: 'rpm|d\\s*/\\s*dk|dev\\s*/\\s*dk|devir|1\\s*/\\s*min|min-1', port: 'rpm', factor: 1 },
  { re: 'mpa|n\\s*/\\s*mm2|n\\s*/\\s*mm²', port: 'stress_mpa', factor: 1 },
  { re: 'gpa', port: 'stress_mpa', factor: 1000 },
  { re: 'bar', port: 'pressure_mpa', factor: 0.1 },
  { re: 'psi', port: 'pressure_mpa', factor: 0.00689476 },
  { re: 'kpa', port: 'pressure_mpa', factor: 0.001 },
  { re: 'mm', port: 'length_mm', factor: 1 },
  { re: 'cm', port: 'length_mm', factor: 10 },
  { re: 'm(?:etre|eter)?', port: 'length_mm', factor: 1000 },
  { re: 'kg', port: 'mass_kg', factor: 1 },
  { re: 'ton|t', port: 'mass_kg', factor: 1000 },
  { re: '°\\s*c|derece|c', port: 'temperature_c', factor: 1 },
  { re: 'hz', port: 'frequency_hz', factor: 1 },
  { re: 'saat|h(?:ours?)?', port: 'life_hours', factor: 1 },
  { re: 'm\\s*/\\s*s', port: 'velocity_m_s', factor: 1 },
  { re: 'v(?:olt)?', port: 'voltage_v', factor: 1 },
  { re: 'a(?:mp(?:er)?)?', port: 'current_a', factor: 1 },
  { re: '°|deg', port: 'pressure_angle_deg', factor: 1 },
];

// order matters: m/s before m, so put it explicitly first in the alternation
const ORDERED = [...UNITS].sort((a, b) => (a.re === 'm\\s*/\\s*s' ? -1 : b.re === 'm\\s*/\\s*s' ? 1 : 0));
const UNIT_ALT = ORDERED.map((u, i) => `(?<u${i}>${u.re})`).join('|');
const NUM = '(-?\\d+(?:[.,]\\d+)?)';
const QTY_RE = new RegExp(`${NUM}\\s*(?:${UNIT_ALT})(?![a-z0-9])`, 'g');
const DIA_RE = /(?:ø|⌀|cap(?:i|li)?\s*|d\s*=\s*)(\d+(?:[.,]\d+)?)\s*(?:mm)?/g;
const METRIC_RE = /\bm(\d{1,2}(?:[.,]\d+)?)(?:\s*x\s*(\d+(?:[.,]\d+)?))?\b/g;

const num = (s: string) => Number(s.replace(',', '.'));

/** Extract every recognised quantity from text, in reading order. */
export function extractQuantities(text: string): Quantity[] {
  const f = fold(text);
  const out: Quantity[] = [];
  const taken: Array<[number, number]> = [];
  const overlaps = (a: number, b: number) => taken.some(([x, y]) => a < y && b > x);
  const ctxBefore = (i: number) => f.slice(Math.max(0, i - 28), i).trim().split(/\s+/).slice(-3).join(' ');
  const ctxAfter = (j: number) => f.slice(j, j + 24).replace(/^[\s,;:—–-]+/, '').split(/[\s,;:]+/).slice(0, 2).join(' ');

  for (const m of f.matchAll(DIA_RE)) {
    const i = m.index ?? 0;
    taken.push([i, i + m[0].length]);
    out.push({ value: num(m[1]), port: 'diameter_mm', raw: m[0].trim(), context: ctxBefore(i), after: ctxAfter(i + m[0].length), index: i });
  }
  for (const m of f.matchAll(METRIC_RE)) {
    const i = m.index ?? 0;
    if (overlaps(i, i + m[0].length)) continue;
    taken.push([i, i + m[0].length]);
    // M12x1.25 → fine pitch 1.25; M12x50 → length 50 (a pitch is never above 6 mm)
    const second = m[2] ? num(m[2]) : null;
    const pitch = second !== null && second <= 6 ? second : null;
    out.push({ value: num(m[1]), port: 'diameter_mm', raw: m[0], context: ctxBefore(i), after: ctxAfter(i + m[0].length), index: i, metricThread: { pitch } });
    if (second !== null && pitch === null) out.push({ value: second, port: 'length_mm', raw: m[0], context: ctxBefore(i), after: 'length', index: i + 1 });
  }
  for (const m of f.matchAll(QTY_RE)) {
    const i = m.index ?? 0;
    if (overlaps(i, i + m[0].length)) continue;
    const g = m.groups ?? {};
    const idx = ORDERED.findIndex((_, k) => g[`u${k}`] !== undefined);
    if (idx < 0) continue;
    const rule = ORDERED[idx];
    taken.push([i, i + m[0].length]);
    out.push({ value: num(m[1]) * rule.factor, port: rule.port, raw: m[0].trim(), context: ctxBefore(i), after: ctxAfter(i + m[0].length), index: i });
  }
  return out.sort((a, b) => a.index - b.index);
}

/** Port types that are interchangeable for argument binding (same physical unit). */
export const PORT_FAMILY: Partial<Record<EngineeringPortType, EngineeringPortType>> = {
  diameter_mm: 'length_mm',
  length_mm: 'length_mm',
  perimeter_mm: 'length_mm',
  radius_of_gyration_mm: 'length_mm',
  module_mm: 'length_mm',
  effective_case_depth_mm: 'length_mm',
  stress_mpa: 'stress_mpa',
  yield_strength_mpa: 'stress_mpa',
  material_mpa: 'stress_mpa',
  pressure_mpa: 'stress_mpa',
};

export const portFamily = (p: EngineeringPortType) => PORT_FAMILY[p] ?? p;

/** Map a free unit label (calculator schemas) to a semantic port. */
export function portForUnitLabel(unit: string): EngineeringPortType | undefined {
  const u = fold(unit).replace(/\s+/g, '');
  const table: Record<string, EngineeringPortType> = {
    mm: 'length_mm', m: 'length_mm', cm: 'length_mm',
    n: 'force_n', kn: 'force_n',
    nm: 'torque_nm', 'n·m': 'torque_nm', 'n.m': 'torque_nm', knm: 'torque_nm', nmm: 'torque_nm',
    mpa: 'stress_mpa', gpa: 'stress_mpa', 'n/mm2': 'stress_mpa', 'n/mm²': 'stress_mpa',
    bar: 'pressure_mpa', kw: 'power_kw', w: 'power_kw', rpm: 'rpm', 'min-1': 'rpm',
    kg: 'mass_kg', hz: 'frequency_hz', h: 'life_hours', hours: 'life_hours',
    '°': 'pressure_angle_deg', deg: 'pressure_angle_deg', '°c': 'temperature_c', c: 'temperature_c',
    'm/s': 'velocity_m_s', v: 'voltage_v', a: 'current_a', ohm: 'resistance_ohm', 'ω': 'resistance_ohm',
    mm2: 'area_mm2', 'mm²': 'area_mm2', mm4: 'moment_of_inertia_mm4', 'mm⁴': 'moment_of_inertia_mm4', mm3: 'section_modulus_mm3',
  };
  return table[u];
}

/**
 * Factor from a quantity in its port unit to a calculator's free unit label
 * (e.g. force_n → "kN" is 0.001). Undefined when the label is not a known variant.
 */
export function factorToUnitLabel(port: EngineeringPortType, unit: string): number | undefined {
  const u = fold(unit).replace(/\s+/g, '');
  const f: Record<string, Record<string, number>> = {
    length_mm: { mm: 1, cm: 0.1, m: 0.001 },
    force_n: { n: 1, kn: 0.001 },
    torque_nm: { nm: 1, 'n·m': 1, 'n.m': 1, knm: 0.001, nmm: 1000 },
    stress_mpa: { mpa: 1, 'n/mm2': 1, 'n/mm²': 1, gpa: 0.001, bar: 10 },
    power_kw: { kw: 1, w: 1000 },
  };
  return f[portFamily(port)]?.[u];
}
