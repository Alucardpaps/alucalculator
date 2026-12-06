'use client';
/**
 * Realistic display + render settings (persisted per browser, not per project — they describe the
 * machine, not the design). The first run picks a preset from the detected GPU tier.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { presetSettings, TIER_PRESET, type LiveRealism, type PathTraceSettings, type QualityPresetId, type RealismSettings } from './qualityPresets';
import { detectGpu } from './gpuInfo';

export type RenderTarget = 'assembly' | 'part';

interface RealismState extends RealismSettings {
  /** True once a preset was chosen (auto or by the user) — stops re-detecting on every load. */
  initialised: boolean;
  renderOpen: boolean;
  renderTarget: RenderTarget;
  /** Face paint mode: the next click on a part face assigns this material to that face. */
  facePaint: { materialId: string; tint?: string } | null;
  setFacePaint: (p: { materialId: string; tint?: string } | null) => void;
  setPreset: (id: QualityPresetId) => void;
  setLive: (patch: Partial<LiveRealism>) => void;
  setRender: (patch: Partial<PathTraceSettings>) => void;
  replace: (s: RealismSettings) => void;
  openRender: (target: RenderTarget) => void;
  closeRender: () => void;
  ensureInitialised: () => void;
}

const initial = presetSettings('balanced');

export const useRealism = create<RealismState>()(
  persist(
    (set, get) => ({
      ...initial,
      initialised: false,
      renderOpen: false,
      renderTarget: 'assembly',
      facePaint: null,
      setFacePaint: (facePaint) => set({ facePaint }),
      setPreset: (id) => {
        const cur = get();
        const next = presetSettings(id, { width: cur.render.width, height: cur.render.height, environment: cur.render.environment, ground: cur.render.ground, backdrop: cur.render.backdrop, dof: cur.render.dof, fStop: cur.render.fStop, envRotation: cur.render.envRotation });
        set({ preset: id, live: { ...next.live, enabled: cur.live.enabled }, render: next.render, initialised: true });
      },
      setLive: (patch) => set((s) => ({ live: { ...s.live, ...patch } })),
      setRender: (patch) => set((s) => ({ render: { ...s.render, ...patch } })),
      replace: (r) => set({ preset: r.preset, live: r.live, render: r.render, initialised: true }),
      openRender: (target) => set({ renderOpen: true, renderTarget: target }),
      closeRender: () => set({ renderOpen: false }),
      ensureInitialised: () => {
        if (get().initialised) return;
        const gpu = detectGpu();
        const id = TIER_PRESET[gpu.tier];
        const next = presetSettings(id);
        set({ preset: id, live: { ...next.live, enabled: false }, render: next.render, initialised: true });
      },
    }),
    {
      name: 'alucad-realism',
      version: 1,
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ preset: s.preset, live: s.live, render: s.render, initialised: s.initialised }),
      merge: (persisted, current) => {
        const p = (persisted ?? {}) as Partial<RealismSettings & { initialised: boolean }>;
        return { ...current, ...p, live: { ...current.live, ...(p.live ?? {}) }, render: { ...current.render, ...(p.render ?? {}) } };
      },
    },
  ),
);
