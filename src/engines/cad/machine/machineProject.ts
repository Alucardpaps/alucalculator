/**
 * Entry points of the machine projects: text -> design, revision -> design.
 * Tier: the formulas cite their own source row by row; layout is heuristic.
 */

import { partsExtents } from '../AegisAssemblyReview';
import { foldText } from '../local/promptReader';
import type { Bi } from '../local/localPartBase';
import { clampInputs, machineText, readMachineInputs, reviseMachineInputs } from './machineReader';
import type { CalcRow, MachineDef, MachineDesign, ParamDef } from './machineTypes';
import { beltConveyor } from './machines/beltConveyor';
import { gantryCrane } from './machines/gantryCrane';
import { hydraulicPress } from './machines/hydraulicPress';
import { mixerTank } from './machines/mixerTank';
import { columnMachine } from './machines/columnMachine';
import { steelBuilding } from './machines/steelBuilding';

export const MACHINES: MachineDef[] = [beltConveyor, columnMachine, hydraulicPress, steelBuilding, gantryCrane, mixerTank];
export const getMachine = (id: string) => MACHINES.find((m) => m.id === id);

/** "konveyör rulosu", "pres için plaka": a part of the machine, not the machine. */
const PART_AFTER = /^\w*\s+(?:icin|for|gecme|fit|rulo|roller|kanca|hook|tambur|drum|sasi|frame|chassis|mil(?:i|leri)?\b|shaft|flans|flange|plaka|plate|burc|bush|braket|bracket|motor(?!lu)|disli|gear|yay\b|kalib|kalip|\bdie\b|kanat|blade|impeller)/;

export function findMachine(prompt: string): MachineDef | null {
  const t = foldText(prompt);
  for (const def of MACHINES) {
    const q = t.match(def.match);
    if (q && !PART_AFTER.test(t.slice(q.index! + q[0].length))) return def;
  }
  return null;
}

export function buildMachine(def: MachineDef, raw: Record<string, number>, log: string[] = []): MachineDesign {
  const { given, issues } = clampInputs(def, raw);
  const built = def.build(given);
  const failed = built.calc.filter((r) => r.ok === false).map((r): Bi => ({
    tr: `${r.tr}: ${r.value} ${r.unit}, sınır ${r.limit} ${r.unit}. ${r.fix?.tr ?? ''}`.trim(),
    en: `${r.en}: ${r.value} ${r.unit}, limit ${r.limit} ${r.unit}. ${r.fix?.en ?? ''}`.trim(),
  }));
  return {
    ...built, def, given, log,
    massKg: Math.round(built.bom.reduce((s, l) => s + (l.massKg ?? 0), 0)),
    issues: [...issues, ...failed],
  };
}

/** Known, finite inputs of an AI answer {"machine": id, "params": {...}}. */
export function machineInputsFromAi(def: MachineDef, params: unknown): Record<string, number> {
  const bag = (params && typeof params === 'object' ? params : {}) as Record<string, unknown>;
  return Object.fromEntries(def.params.filter((p) => bag[p.key] != null && bag[p.key] !== '' && Number.isFinite(Number(bag[p.key]))).map((p) => [p.key, Number(bag[p.key])]));
}

export function parseMachinePrompt(prompt: string): MachineDesign | null {
  const def = findMachine(prompt);
  if (!def) return null;
  const given = readMachineInputs(prompt, def);
  return buildMachine(def, { ...given, ...def.infer?.(machineText(prompt), given) });
}

export const show = (p: ParamDef, v: number, lang: 'tr' | 'en' = 'tr') => p.choices ? p.choices.find((c) => c.value === v)?.[lang] ?? String(v) : `${Number(v.toFixed(Math.abs(v) >= 100 ? 0 : 2))} ${p.unit}`;

export interface MachineRevision { design: MachineDesign; changes: Bi[]; unread: string[] }

/** Applies a revision text and recalculates the whole machine. */
export function reviseMachine(d: MachineDesign, text: string): MachineRevision {
  const { given, changes, unread } = reviseMachineInputs(text, d.def, d.given, d.values);
  // Incline and lift describe the same thing; the one named last wins
  const last = changes.map((q) => q.key).filter((k) => k === 'incline' || k === 'lift').pop();
  if (d.def.id === 'belt-conveyor' && last) delete given[last === 'incline' ? 'lift' : 'incline'];
  const built = changes.length ? buildMachine(d.def, given, d.log) : d;
  const list = changes.map((q): Bi => {
    const p = d.def.params.find((k) => k.key === q.key)!;
    const now = built.values[q.key];
    const off = q.to != null && Math.abs(now - q.to) > 0.005 * Math.abs(q.to || 1) ? show(p, q.to) : '';
    const hint = { tr: q.to == null ? ' (otomatik)' : off && ` (istenen ${off} uygulanamadı)`, en: q.to == null ? ' (automatic)' : off && ` (requested ${off} is not possible)` };
    return { tr: `${p.tr}: ${show(p, q.from)} → ${show(p, now)}${hint.tr}`, en: `${p.en}: ${show(p, q.from, 'en')} → ${show(p, now, 'en')}${hint.en}` };
  });
  const design = changes.length ? { ...built, log: [...d.log, list.map((c) => c.tr).join('; ')] } : d;
  // Show what the recalculation changed besides the request
  if (changes.length && design.summary.tr !== d.summary.tr) list.push({ tr: `Yeni hesap: ${design.summary.tr}`, en: `Recalculated: ${design.summary.en}` });
  return { design, changes: list, unread };
}

export const machineSize = (d: MachineDesign): [number, number, number] => {
  const b = partsExtents(d.parts);
  return b ? [b.max.x - b.min.x, b.max.y - b.min.y, b.max.z - b.min.z] : [0, 0, 0];
};

export const calcStatus = (r: CalcRow) => (r.ok == null ? '' : r.ok ? 'UYGUN' : 'YETERSİZ');

/** Calculation sheet and part list as CSV (semicolon, decimal point). */
export function machineCsv(d: MachineDesign): string {
  const cell = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
  const rows: unknown[][] = [
    [d.title.tr], [d.summary.tr], [],
    ['HESAP', 'Sembol', 'Formül', 'Değer', 'Birim', 'Sınır', 'Durum', 'Kaynak'],
    ...d.calc.map((r) => [r.tr, r.symbol, r.expr, r.value, r.unit, r.limit, calcStatus(r), r.source]), [],
    ['PARÇA LİSTESİ', 'Adet', 'Ölçü', 'Malzeme', 'Toplam kg'],
    ...d.bom.map((l) => [`${l.item}. ${l.name}`, l.qty, l.size, l.material, l.massKg]), [],
    ['Varsayımlar', d.assumed.map((a) => a.tr).join('; ')],
    ['Hesaplanmadı', d.notChecked.tr],
  ];
  return `﻿${rows.map((r) => r.map(cell).join(';')).join('\r\n')}`;
}
