/**
 * AluCAD OS — Typed Parameter Bus.
 *
 * One shared, unit-typed parameter space for every module. A module *publishes*
 * named parameters (`shaft.d_max = 45 diameter_mm`) and any other module, Flow node
 * or the AeGiS executor *consumes* them. Each consumption is recorded as a link so
 * the "Connections" panel can show which value drives what.
 *
 * Rules (AGENTS.md §2):
 *  - Headless: no React, no DOM except optional sessionStorage persistence.
 *  - Semantic units only (Flow `EngineeringPortType`). `read()` refuses a value whose
 *    unit differs from the one asked for — there is no implicit unit conversion.
 *  - Values carry provenance (source module, standard, tier, verified-by-engine).
 *
 * The older `EVENT_BUS` and `CrossModuleBridge` keep working; every publish is
 * mirrored to `EVENT_BUS` as `bus:param` so existing listeners can react.
 */

import { createStore } from 'zustand/vanilla';
import type { EngineeringPortType, MethodologyTier } from '@/flow/types/core';
import { EVENT_BUS } from './eventBus';
import { setFlowBusPort } from '@/flow/core/busPort';

export type BusUnit = EngineeringPortType;
export type BusValue = number | string | boolean;

export interface BusParam {
  /** dotted name, `<module>.<quantity>` e.g. `shaft.d_max` */
  key: string;
  value: BusValue;
  unit: BusUnit;
  label: { en: string; tr: string };
  /** module that produced the value (e.g. `shafts`, `cylinder`, `aegis`) */
  source: string;
  /** route where the producer lives, for "open source" links */
  route?: string;
  standard?: string;
  tier?: MethodologyTier;
  /** true when a deterministic engine computed the value (not typed by AI/user) */
  verified: boolean;
  ts: number;
}

export interface BusLink {
  key: string;
  consumer: string;
  consumerLabel: { en: string; tr: string };
  ts: number;
}

export interface BusState {
  params: Record<string, BusParam>;
  links: Record<string, BusLink>;
}

const STORAGE_KEY = 'alucalc-param-bus-v1';

function loadInitial(): BusState {
  if (typeof window === 'undefined') return { params: {}, links: {} };
  try {
    const raw = window.sessionStorage.getItem(STORAGE_KEY);
    if (!raw) return { params: {}, links: {} };
    const j = JSON.parse(raw) as BusState;
    return { params: j.params ?? {}, links: j.links ?? {} };
  } catch {
    return { params: {}, links: {} };
  }
}

export const parameterBusStore = createStore<BusState>(() => loadInitial());

let persistTimer: ReturnType<typeof setTimeout> | null = null;
function schedulePersist() {
  if (typeof window === 'undefined') return;
  if (persistTimer) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    try {
      window.sessionStorage.setItem(STORAGE_KEY, JSON.stringify(parameterBusStore.getState()));
    } catch {
      /* storage blocked — the bus still works in memory */
    }
  }, 250);
}

const sameValue = (a: BusParam | undefined, b: Omit<BusParam, 'ts'>) =>
  !!a && a.value === b.value && a.unit === b.unit && a.source === b.source && a.verified === b.verified;

/** Publish one or many parameters. Unchanged values do not notify subscribers. */
export function publish(p: Omit<BusParam, 'ts'> | Omit<BusParam, 'ts'>[]): void {
  const list = Array.isArray(p) ? p : [p];
  const cur = parameterBusStore.getState().params;
  const changed = list.filter((x) => {
    if (typeof x.value === 'number' && !Number.isFinite(x.value)) return false;
    return !sameValue(cur[x.key], x);
  });
  if (!changed.length) return;
  const ts = Date.now();
  const next = { ...cur };
  for (const x of changed) next[x.key] = { ...x, ts };
  parameterBusStore.setState({ params: next });
  schedulePersist();
  EVENT_BUS.emit({ type: 'bus:param', payload: changed.map((c) => c.key), sourceModule: changed[0].source });
}

/** Read a parameter. Returns undefined when absent or when its unit is not `unit`. */
export function read(key: string, unit?: BusUnit): BusParam | undefined {
  const p = parameterBusStore.getState().params[key];
  if (!p) return undefined;
  if (unit && p.unit !== unit) return undefined;
  return p;
}

/** Read and record that `consumer` uses this value (shows up as a link). */
export function consume(key: string, unit: BusUnit, consumer: string, consumerLabel: { en: string; tr: string }): BusParam | undefined {
  const p = read(key, unit);
  if (!p) return undefined;
  const id = `${key}→${consumer}`;
  const links = parameterBusStore.getState().links;
  if (!links[id]) {
    parameterBusStore.setState({ links: { ...links, [id]: { key, consumer, consumerLabel, ts: Date.now() } } });
    schedulePersist();
  }
  return p;
}

export function listParams(prefix?: string): BusParam[] {
  const all = Object.values(parameterBusStore.getState().params);
  return (prefix ? all.filter((p) => p.key.startsWith(prefix)) : all).sort((a, b) => a.key.localeCompare(b.key));
}

/** All parameters with a given semantic unit (e.g. every `force_n` for FEA loads). */
export function listByUnit(...units: BusUnit[]): BusParam[] {
  const set = new Set(units);
  return listParams().filter((p) => set.has(p.unit));
}

export function listLinks(): BusLink[] {
  return Object.values(parameterBusStore.getState().links).sort((a, b) => a.key.localeCompare(b.key));
}

export function subscribe(fn: (s: BusState) => void): () => void {
  return parameterBusStore.subscribe(fn);
}

export function clearBus(): void {
  parameterBusStore.setState({ params: {}, links: {} });
  schedulePersist();
}

/** Compact text for AeGiS prompts / page context. */
export function busSummary(max = 24): string | null {
  const ps = listParams().slice(0, max);
  if (!ps.length) return null;
  return ps
    .map((p) => `${p.key} = ${typeof p.value === 'number' ? +p.value.toPrecision(6) : p.value} [${p.unit}] (${p.source}${p.standard ? `, ${p.standard}` : ''}${p.verified ? '' : ', unverified'})`)
    .join('\n');
}

// Flow nodes (headless) reach the bus through this port.
setFlowBusPort({ read: (key, unit) => read(key, unit), publish: (p) => publish({ ...p }) });
