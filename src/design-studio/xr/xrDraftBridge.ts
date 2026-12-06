/**
 * Light bridge between the palette and the drafting table. The 2D CAD store (and its kernel) is
 * only imported when the drafting board is opened; until then undo / redo are simply disabled.
 */

import { create } from 'zustand';

interface DraftBridge {
  canUndo: boolean;
  canRedo: boolean;
  undo: () => void;
  redo: () => void;
}

export const useDraftBridge = create<DraftBridge>()(() => ({
  canUndo: false,
  canRedo: false,
  undo: () => {},
  redo: () => {},
}));

/** Imperative board actions registered by the mounted board. */
export const draftActions: { fit?: () => void } = {};

export function useCadUndoBridge(): DraftBridge {
  return useDraftBridge();
}
