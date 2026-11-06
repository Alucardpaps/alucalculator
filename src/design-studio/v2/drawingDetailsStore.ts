/**
 * Title-block details and AI detailing per drawing sheet.
 *
 * Each sheet (project + part id, or project + 'all' for the assembly) keeps its own material,
 * process specs and notes, so detailing one part never changes another and batch exports print
 * every sheet with its own data. Persisted in this browser.
 */
import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { AiDrawingDetailingResult } from '@/design-studio/aiDrawingCopilot';
import type { DrawingSheetConfig } from '@/design-studio/technicalDrawingGenerator';

export interface DrawingSheetDetails {
  material?: string;
  heatTreatment?: string;
  surfaceFinish?: string;
  tolerance?: string;
  surfaceTreatment?: string;
  notes?: string[];
  /** True once AI detailing was applied to this sheet. */
  aiApplied?: boolean;
  /** Last AI detailing result for this sheet (shown again when its modal reopens). */
  ai?: AiDrawingDetailingResult;
  updatedAt?: number;
}

/** Same key as the drawing number: one entry per sheet. */
export const drawingSheetKey = (projectName: string | undefined, targetId: string) => `${projectName || 'project'}::${targetId}`;

/** Title-block fields of one sheet built from its stored details, falling back to the part's own data. */
export function sheetTitleBlockConfig(
  details: DrawingSheetDetails | undefined,
  defaults: { material: string; heatTreatment: string; surfaceTreatment: string },
): Pick<DrawingSheetConfig, 'materialName' | 'heatTreatment' | 'surfaceFinish' | 'tolerance' | 'surfaceTreatment' | 'notes' | 'aiDetailed'> {
  return {
    materialName: details?.material || defaults.material,
    heatTreatment: details?.heatTreatment || defaults.heatTreatment,
    surfaceFinish: details?.surfaceFinish || 'Ra 3.2 μm',
    tolerance: details?.tolerance || 'ISO 2768-mK',
    surfaceTreatment: details?.surfaceTreatment || defaults.surfaceTreatment,
    notes: details?.notes,
    aiDetailed: !!details?.aiApplied,
  };
}

/** Sheet details from an AI detailing result. */
export function detailsFromAi(ai: AiDrawingDetailingResult): DrawingSheetDetails {
  return {
    material: ai.materialName,
    heatTreatment: ai.heatTreatment,
    surfaceFinish: ai.surfaceFinish,
    tolerance: ai.tolerance,
    surfaceTreatment: ai.surfaceTreatment,
    notes: ai.manufacturingNotes.filter((n) => n.trim()),
    aiApplied: true,
    ai,
  };
}

interface DrawingDetailsState {
  byKey: Record<string, DrawingSheetDetails>;
  setSheetDetails: (key: string, patch: DrawingSheetDetails) => void;
  clearSheetDetails: (key: string) => void;
}

export const useDrawingDetailsStore = create<DrawingDetailsState>()(
  persist(
    (set) => ({
      byKey: {},
      setSheetDetails: (key, patch) =>
        set((s) => ({ byKey: { ...s.byKey, [key]: { ...s.byKey[key], ...patch, updatedAt: Date.now() } } })),
      clearSheetDetails: (key) =>
        set((s) => {
          const byKey = { ...s.byKey };
          delete byKey[key];
          return { byKey };
        }),
    }),
    { name: 'alucalc-drawing-sheet-details-v1', version: 1 },
  ),
);
