'use client';

import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import type { DiagramDoc } from '@/engines/diagram/schema';
import { getTemplate } from '@/engines/diagram/registry';

type Selection = { type: 'node' | 'edge'; id: string } | null;

interface DiagramStudioState {
  doc: DiagramDoc;
  selection: Selection;
  past: DiagramDoc[];
  /** replace the document (records undo) */
  setDoc: (doc: DiagramDoc) => void;
  /** edit in place (records undo) */
  update: (fn: (doc: DiagramDoc) => DiagramDoc) => void;
  select: (s: Selection) => void;
  undo: () => void;
}

const initial = getTemplate('pid-pump-line')!.example();

export const useDiagramStudio = create<DiagramStudioState>()(
  persist(
    (set, get) => ({
      doc: initial,
      selection: null,
      past: [],
      setDoc: (doc) => set({ doc, past: [...get().past.slice(-49), get().doc], selection: null }),
      update: (fn) => set({ doc: fn(get().doc), past: [...get().past.slice(-49), get().doc] }),
      select: (selection) => set({ selection }),
      undo: () => {
        const past = get().past;
        if (!past.length) return;
        set({ doc: past[past.length - 1], past: past.slice(0, -1), selection: null });
      },
    }),
    {
      name: 'alucad-diagram-studio',
      version: 1,
      partialize: (s) => ({ doc: s.doc }),
      merge: (persisted, current) => {
        const doc = (persisted as { doc?: DiagramDoc } | undefined)?.doc;
        return doc && getTemplate(doc.templateId) ? { ...current, doc } : current;
      },
    },
  ),
);
