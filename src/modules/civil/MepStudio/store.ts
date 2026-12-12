/**
 * modules/civil/MepStudio/store.ts — UI state only; all numbers come from engine.ts.
 */
import { create } from 'zustand';
import { runMepProject, validateSpec, DEFAULT_SPEC, type MepRunResult } from './engine';
import type { BuildingSpec } from './engine/types';
import { readBriefWithAi } from './aiBrief';

interface BriefState {
  text: string;
  recognized: (keyof BuildingSpec)[];
  rejected: string[];
  usedAi: boolean;
}

interface MepState {
  spec: BuildingSpec;
  result: MepRunResult | null;
  errors: string[];
  brief: BriefState | null;
  readingBrief: boolean;
  setSpec: (patch: Partial<BuildingSpec>) => void;
  run: () => void;
  reset: () => void;
  applyBrief: (text: string) => Promise<void>;
}

function safeRun(spec: BuildingSpec): { result: MepRunResult | null; errors: string[] } {
  const errors = validateSpec(spec);
  if (errors.length) return { result: null, errors };
  try {
    return { result: runMepProject(spec), errors: [] };
  } catch (e) {
    return { result: null, errors: [e instanceof Error ? e.message : String(e)] };
  }
}

export const useMepStore = create<MepState>((set, get) => ({
  spec: DEFAULT_SPEC,
  result: null,
  errors: [],
  brief: null,
  readingBrief: false,

  setSpec: (patch) => {
    const spec = { ...get().spec, ...patch };
    set({ spec, ...safeRun(spec) });
  },
  run: () => set(safeRun(get().spec)),
  reset: () => set({ spec: DEFAULT_SPEC, brief: null, ...safeRun(DEFAULT_SPEC) }),

  applyBrief: async (text) => {
    if (!text.trim() || get().readingBrief) return;
    set({ readingBrief: true });
    try {
      const parsed = await readBriefWithAi(text, DEFAULT_SPEC);
      set({
        spec: parsed.spec,
        brief: { text, recognized: parsed.recognized, rejected: parsed.rejected, usedAi: parsed.usedAi },
        ...safeRun(parsed.spec),
      });
    } finally {
      set({ readingBrief: false });
    }
  },
}));
