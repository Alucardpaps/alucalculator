/**
 * src/modules/mechanical/WireRope/store.ts
 *
 * Zustand store for the Wire rope module (inputs only — results are derived from the
 * pure engine so they can never drift from the inputs).
 */

import { create } from 'zustand';
import type { HoistRopeInput, SlingInput } from './engine';

export type WireRopeTab = 'hoist' | 'sling';

/** Defaults: 5 t hoist, 4 falls, M5, 14 mm 6×36 IWRC 1770 — the hand-checked case of the tests. */
export const DEFAULT_HOIST: HoistRopeInput = {
    load_kg: 5000,
    hookBlockMass_kg: 100,
    falls: 4,
    sheaveEfficiency: 0.98,
    guideSheaves: 1,
    group: 'M5',
    duty: 'running',
    ropeDiameter_mm: 14,
    breakingForceSource: 'en12385',
    catalogueBreakingForce_kn: 123.5,
    ropeGrade_mpa: 1770,
    core: 'steel',
};

export const DEFAULT_SLING: SlingInput = {
    load_kg: 2500,
    legs: 2,
    legAngle_deg: 30,
    legWll_t: 2,
};

interface WireRopeState {
    tab: WireRopeTab;
    hoist: HoistRopeInput;
    sling: SlingInput;
    setTab: (tab: WireRopeTab) => void;
    setHoist: (updates: Partial<HoistRopeInput>) => void;
    setSling: (updates: Partial<SlingInput>) => void;
    reset: () => void;
}

export const useWireRopeStore = create<WireRopeState>((set) => ({
    tab: 'hoist',
    hoist: DEFAULT_HOIST,
    sling: DEFAULT_SLING,
    setTab: (tab) => set({ tab }),
    setHoist: (updates) => set((s) => ({ hoist: { ...s.hoist, ...updates } })),
    setSling: (updates) => set((s) => ({ sling: { ...s.sling, ...updates } })),
    reset: () => set({ hoist: DEFAULT_HOIST, sling: DEFAULT_SLING }),
}));
