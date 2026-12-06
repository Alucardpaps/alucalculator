/**
 * Page adapters — bespoke module pages (gears, bearings, VDI 2230 …) share their LIVE
 * values: typed inputs and results go to the parameter bus (`page.<slug>.<key>`) and to
 * AeGiS page context, and the "Bağla" bar prefills Flow / 2D / 3D / AeGiS from them.
 *
 * A page builds a `PageReading` from its own state with a pure mapping function
 * (src/lib/ai/pageAdapters/*) and calls `usePageAdapter(reading, onFollow)`.
 *
 * Round trip (opt-in): an input listed in `follow` can track a linked bus value of the
 * same semantic unit published by *another* module. Values are never converted, the
 * page's own key is never followed, and unchanged values do not re-publish — no loops.
 */

import { useEffect, useRef, useSyncExternalStore } from 'react';
import { createStore } from 'zustand/vanilla';
import type { EngineeringPortType, MethodologyTier } from '@/flow/types/core';
import { publish, parameterBusStore, consume, type BusParam } from '@/system/parameterBus';
import { registerPageContext } from './copilotEngine';
import type { PlanStep } from './tools/executor';

export interface PageValue {
  key: string;
  label: { en: string; tr: string };
  value: number | string;
  unit: EngineeringPortType;
  /** a result computed by the page's engine (vs an input the user typed) */
  output?: boolean;
  standard?: string;
}

export interface PageCheck {
  /** key of a `safety_factor` value in `values` */
  key: string;
  required: number;
  label: { en: string; tr: string };
}

export interface PageReading {
  route: string;
  title: { en: string; tr: string };
  standard?: string;
  tier?: MethodologyTier;
  values: PageValue[];
  /** results the page itself judges (SF ≥ required) — Flow shows exactly these */
  checks?: PageCheck[];
  /** the Flow node that runs the same engine, with the page's inputs */
  flow?: { nodeId: string; inputs: Record<string, unknown> };
  /** the dynamic block that draws this part (2D / 3D) with the page's sizes */
  block?: { blockId: string; params: Record<string, unknown> };
  /** what AeGiS runs for this page: an explicit engine plan built from the live values */
  aegis?: { prompt: { en: string; tr: string }; plan: PlanStep[] };
  /** inputs that may follow a linked value on the bus (same unit only) */
  follow?: Array<{ key: string; unit: EngineeringPortType; label: { en: string; tr: string } }>;
}

export const slugOf = (route: string) => route.replace(/^\/+|\/+$/g, '').replace(/\//g, '.') || 'home';
export const pageKey = (route: string, key: string) => `page.${slugOf(route)}.${key}`;

// ── registry of the latest reading per route (read by the Bağla bar) ─────────────────
const readings = new Map<string, PageReading>();
const norm = (r: string) => `/${r.replace(/^\/+|\/+$/g, '')}/`;
export function getPageReading(route: string): PageReading | undefined {
  return readings.get(norm(route));
}
/** Routes that have a live page adapter mounted at least once in this module graph. */
export const LIVE_ADAPTER_ROUTES = new Set<string>();
export function declareLiveAdapter(route: string) {
  LIVE_ADAPTER_ROUTES.add(norm(route));
}

/** Publish a reading to the bus (pure apart from the bus; used by the hook and tests). */
export function publishPageReading(r: PageReading) {
  readings.set(norm(r.route), r);
  const source = `page:${slugOf(r.route)}`;
  publish(
    r.values.map((v) => ({
      key: pageKey(r.route, v.key),
      value: v.value,
      unit: v.unit,
      label: { en: `${r.title.en}: ${v.label.en}`, tr: `${r.title.tr}: ${v.label.tr}` },
      source,
      route: norm(r.route),
      standard: v.standard ?? r.standard,
      tier: r.tier,
      verified: !!v.output,
    })),
  );
}

export function readingContext(r: PageReading): string {
  const f = (v: PageValue) => `${v.key}=${typeof v.value === 'number' ? +v.value.toPrecision(5) : v.value}${v.unit && v.unit !== 'number' && v.unit !== 'string' ? ` [${v.unit}]` : ''}`;
  const ins = r.values.filter((v) => !v.output).map(f).join(', ');
  const outs = r.values.filter((v) => v.output).map(f).join(', ');
  return `PAGE ${norm(r.route)} (${r.title.en}${r.standard ? `, ${r.standard}` : ''}): inputs ${ins}; results ${outs}`;
}

// ── follow state (opt-in per page input) ─────────────────────────────────────────────
export interface FollowState {
  /** route → input key → followed bus key */
  links: Record<string, Record<string, string>>;
}
export const followStore = createStore<FollowState>(() => ({ links: {} }));
export function setFollow(route: string, inputKey: string, busKey: string | null) {
  const r = norm(route);
  const cur = { ...(followStore.getState().links[r] ?? {}) };
  if (busKey) cur[inputKey] = busKey;
  else delete cur[inputKey];
  followStore.setState({ links: { ...followStore.getState().links, [r]: cur } });
}
export function useFollowLinks(route: string): Record<string, string> {
  return useSyncExternalStore(followStore.subscribe, () => followStore.getState().links[norm(route)] ?? EMPTY, () => EMPTY);
}
const EMPTY: Record<string, string> = {};

/** Bus values another module published that an input could follow (same unit, not this page). */
export function followCandidates(route: string, unit: EngineeringPortType): BusParam[] {
  const own = `page:${slugOf(norm(route))}`;
  return Object.values(parameterBusStore.getState().params).filter((p) => p.unit === unit && p.source !== own && typeof p.value === 'number');
}

/**
 * Pure follow step: which inputs should change, given the links and the bus.
 * Returns only values that differ from the page's current value (no loops).
 */
export function followUpdates(reading: PageReading, links: Record<string, string>, params: Record<string, BusParam>): Array<{ key: string; value: number }> {
  const out: Array<{ key: string; value: number }> = [];
  for (const [inputKey, busKey] of Object.entries(links)) {
    const spec = reading.follow?.find((f) => f.key === inputKey);
    const p = params[busKey];
    if (!spec || !p || p.unit !== spec.unit || typeof p.value !== 'number') continue; // never convert
    if (p.source === `page:${slugOf(reading.route)}`) continue; // never follow ourselves
    const cur = reading.values.find((v) => v.key === inputKey)?.value;
    if (typeof cur === 'number' && Math.abs(cur - p.value) <= 1e-9 * Math.max(1, Math.abs(p.value))) continue;
    out.push({ key: inputKey, value: p.value });
  }
  return out;
}

// ── the hook ─────────────────────────────────────────────────────────────────────────
export function usePageAdapter(reading: PageReading | null, onFollow?: (key: string, value: number) => void) {
  const ref = useRef(reading);
  ref.current = reading;
  const followRef = useRef(onFollow);
  followRef.current = onFollow;
  const route = reading?.route ?? '';

  // publish (debounced: sliders move fast)
  useEffect(() => {
    if (!reading) return;
    declareLiveAdapter(reading.route);
    const t = setTimeout(() => publishPageReading(reading), 250);
    return () => clearTimeout(t);
  }, [reading]);

  // AeGiS page context (reads the latest reading lazily)
  useEffect(() => {
    if (!route) return;
    const off = registerPageContext(() => (ref.current ? readingContext(ref.current) : null));
    return () => {
      off();
    };
  }, [route]);

  // opt-in follow: react to bus changes and to link changes
  useEffect(() => {
    if (!route) return;
    const apply = () => {
      const r = ref.current;
      const links = followStore.getState().links[norm(route)];
      if (!r || !links || !followRef.current) return;
      for (const u of followUpdates(r, links, parameterBusStore.getState().params)) {
        consume(links[u.key], r.follow!.find((f) => f.key === u.key)!.unit, `page:${slugOf(route)}`, { en: `${r.title.en} (follows)`, tr: `${r.title.tr} (izliyor)` });
        followRef.current(u.key, u.value);
      }
    };
    const a = parameterBusStore.subscribe(apply);
    const b = followStore.subscribe(apply);
    return () => {
      a();
      b();
    };
  }, [route]);
}
