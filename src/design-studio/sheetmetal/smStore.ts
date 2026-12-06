'use client';

/**
 * Editing state of the direct sheet metal workspace: the model with undo / redo history,
 * selection, active tool and hover. Drag gestures call `begin()` once and then `live()` so a
 * whole drag is a single undo step.
 */
import { create } from 'zustand';
import type { SmJoin, SmModel } from './model';
import type { SmFixResult } from './collisions';

export type SmTool = 'select' | 'flange' | 'hole' | 'slot' | 'rect';

interface State {
  model: SmModel | null;
  past: SmModel[];
  future: SmModel[];
  selectedId: string | null;
  hoverEdge: string | null;
  tool: SmTool;
  showFlat: boolean;
  /** hole / slot defaults for the cut tools, mm */
  holeD: number;
  slotW: number;
  slotH: number;
  editingPartId: string | null;
  /** last "Fix collisions" run (shown while its model is the current one) */
  fixLog: SmFixResult | null;
  fixBusy: boolean;
  /** corner-join shape used by Fix collisions and Apply to all corners (null = none) */
  joinKind: SmJoin['kind'] | null;
  setModel: (m: SmModel | null, opts?: { keepHistory?: boolean }) => void;
  /** discrete edit: pushes history */
  commit: (m: SmModel) => void;
  /** start of a drag: pushes history once */
  begin: () => void;
  /** during a drag: replaces without history */
  live: (m: SmModel) => void;
  undo: () => void;
  redo: () => void;
  select: (id: string | null) => void;
  setTool: (t: SmTool) => void;
  set: (patch: Partial<State>) => void;
}

const LIMIT = 100;

export const useSmStore = create<State>((set, get) => ({
  model: null,
  past: [],
  future: [],
  selectedId: null,
  hoverEdge: null,
  tool: 'select',
  showFlat: true,
  holeD: 8,
  slotW: 20,
  slotH: 6,
  editingPartId: null,
  fixLog: null,
  fixBusy: false,
  joinKind: 'miter',
  setModel: (m, opts) => set({ model: m, ...(opts?.keepHistory ? {} : { past: [], future: [] }), selectedId: null }),
  commit: (m) => { const cur = get().model; set({ model: m, past: cur ? [...get().past, cur].slice(-LIMIT) : get().past, future: [] }); },
  begin: () => { const cur = get().model; if (cur) set({ past: [...get().past, cur].slice(-LIMIT), future: [] }); },
  live: (m) => set({ model: m }),
  undo: () => {
    const { past, model, future } = get();
    if (!past.length || !model) return;
    set({ model: past[past.length - 1], past: past.slice(0, -1), future: [model, ...future].slice(0, LIMIT) });
  },
  redo: () => {
    const { past, model, future } = get();
    if (!future.length || !model) return;
    set({ model: future[0], future: future.slice(1), past: [...past, model].slice(-LIMIT) });
  },
  select: (id) => set({ selectedId: id }),
  setTool: (tool) => set({ tool, hoverEdge: null }),
  set: (patch) => set(patch),
}));
