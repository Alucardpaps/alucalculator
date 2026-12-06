'use client';
/**
 * Part Studio viewport display options (persisted per browser): smooth shading with crease
 * normals, and the curve tessellation quality used to rebuild the part. STL export always
 * rebuilds with the 'fine' quality regardless of this setting.
 */
import { create } from 'zustand';
import { persist, createJSONStorage } from 'zustand/middleware';
import { setTessQuality, type TessQuality } from './tessellation';

/** Crease angle (degrees) for smooth shading: faces meeting at a sharper angle keep a hard edge. */
export const SMOOTH_CREASE_DEG = 30;

interface PartDisplayState {
  smoothShading: boolean;
  tessQuality: TessQuality;
  setSmoothShading: (on: boolean) => void;
  setTessQuality: (q: TessQuality) => void;
}

export const usePartDisplay = create<PartDisplayState>()(
  persist(
    (set) => ({
      smoothShading: true,
      tessQuality: 'normal',
      setSmoothShading: (on) => set({ smoothShading: on }),
      setTessQuality: (q) => { setTessQuality(q); set({ tessQuality: q }); },
    }),
    {
      name: 'alucad-part-display',
      storage: createJSONStorage(() => localStorage),
      partialize: (s) => ({ smoothShading: s.smoothShading, tessQuality: s.tessQuality }),
      onRehydrateStorage: () => (s) => { if (s) setTessQuality(s.tessQuality); },
    },
  ),
);
