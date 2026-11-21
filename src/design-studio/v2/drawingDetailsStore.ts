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
import type { RevisionRow } from '@/design-studio/drawing/sheetFrame';
import { emptyOverrides, type SheetOverrides } from '@/design-studio/drawingAnnotations';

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
  /** Manual dimension edits, added dimensions / notes, annotations, section plane, dimension plan. */
  overrides?: SheetOverrides;
  /** Revision history printed above the title block (ISO 7200). */
  revisions?: RevisionRow[];
  updatedAt?: number;
}

/** Overrides of a sheet with every collection present (old saves may lack some). */
export function sheetOverrides(details: DrawingSheetDetails | undefined): SheetOverrides {
  const o = details?.overrides;
  const e = emptyOverrides();
  return o ? { ...e, ...o, dims: o.dims || {}, added: o.added || [], notes: o.notes || [], annotations: { ...e.annotations, ...(o.annotations || {}) } } : e;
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
  /** Immutable update of one sheet's overrides. */
  updateOverrides: (key: string, fn: (o: SheetOverrides) => SheetOverrides) => void;
}

export const useDrawingDetailsStore = create<DrawingDetailsState>()(
  persist(
    (set) => ({
      byKey: {},
      setSheetDetails: (key, patch) =>
        set((s) => ({ byKey: { ...s.byKey, [key]: { ...s.byKey[key], ...patch, updatedAt: Date.now() } } })),
      updateOverrides: (key, fn) =>
        set((s) => ({ byKey: { ...s.byKey, [key]: { ...s.byKey[key], overrides: fn(sheetOverrides(s.byKey[key])), updatedAt: Date.now() } } })),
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
