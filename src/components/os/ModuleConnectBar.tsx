'use client';

/**
 * "Connect" bar for any calculator / module page: send the current module to Flow
 * (node + PDF report node), to 2D (its dynamic block) or 3D (the same block's solids),
 * or ask AeGiS to run its engine. Links are derived from the registries
 * (src/lib/ai/moduleAdapters.ts) and loaded only when the bar is opened.
 * Everything is appended — the open drawing, scene or graph history is kept (Flow loads
 * through its undoable share-link path).
 */

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';
import { Cable, Loader2, Workflow, PenTool, Box, Sparkles } from 'lucide-react';
import { t12 } from '@/locales/t12';
import type { ModuleAdapter } from '@/lib/ai/moduleAdapters';

export interface ModuleConnectBarProps {
  language: string;
  title: string;
  /** page route (module pages) … */
  route?: string;
  /** … or calculator id (UniversalCalcRenderer) */
  calcId?: string;
  /** live input values, used where names match the Flow node / block parameters */
  values?: Record<string, unknown>;
}

const BTN =
  'inline-flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1 text-[11px] text-[var(--ink)] hover:bg-[var(--hover)] hover:text-[var(--cyan)] disabled:opacity-50 focus-visible:[box-shadow:var(--focus-ring)]';

export function ModuleConnectBar({ language, title, route, calcId, values }: ModuleConnectBarProps) {
  const router = useRouter();
  const [state, setState] = useState<'closed' | 'loading' | 'open'>('closed');
  const [adapter, setAdapter] = useState<ModuleAdapter | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);

  const open = async () => {
    if (state !== 'closed') return setState(state === 'open' ? 'closed' : state);
    setState('loading');
    const m = await import('@/lib/ai/moduleAdapters');
    const a = calcId ? await m.resolveCalculatorAdapter(calcId, title) : await m.resolveRouteAdapter(route ?? '/', title);
    setAdapter(a);
    setState('open');
  };

  const run = async (kind: 'flow' | '2d' | '3d' | 'ai') => {
    if (!adapter) return;
    setBusy(kind);
    setNote(null);
    try {
      const m = await import('@/lib/ai/moduleAdapters');
      if (kind === 'flow' && adapter.flowNodeId) {
        const href = m.flowHrefFor(adapter.flowNodeId, values, title);
        if (href) window.location.href = href; // full load: FlowCanvas reads the #flow= hash on mount
      } else if ((kind === '2d' || kind === '3d') && adapter.blockId) {
        const block = m.blockById(adapter.blockId)!;
        const params = m.blockParams(block, values);
        if (kind === '2d') {
          const { appendCadEntities } = await import('@/lib/ai/applyActions');
          const n = await appendCadEntities(block.generate2D(params, { x: 0, y: 0 }));
          setNote(t12(language, `${n} entities added to 2D`, `2D’ye ${n} öğe eklendi`));
          router.push('/cad-editor/');
        } else {
          const { useDesignStore } = await import('@/design-studio/designStore');
          const parts = block.generate3D(params, { x: 0, y: 0, z: 0 });
          useDesignStore.getState().addDynamicBlock3D(parts as never, `${t12(language, block.name, block.nameTr)} (AeGiS)`);
          router.push('/design-studio/');
        }
      } else if (kind === 'ai') {
        const { openAegis } = await import('@/store/aegisStore');
        openAegis(`${title}: `, false);
      }
    } finally {
      setBusy(null);
    }
  };

  const spin = (k: string, icon: React.ReactNode) => (busy === k ? <Loader2 size={11} className="animate-spin" /> : icon);

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="module-connect">
      <button type="button" onClick={open} className={BTN} aria-expanded={state === 'open'}>
        {state === 'loading' ? <Loader2 size={11} className="animate-spin" /> : <Cable size={11} className="text-[var(--cyan)]" />}
        {t12(language, 'Connect', 'Bağla')}
      </button>
      {state === 'open' && adapter && (
        <>
          {adapter.aiCapabilityId && (
            <button type="button" className={BTN} onClick={() => run('ai')} title={adapter.aiCapabilityId}>
              {spin('ai', <Sparkles size={11} />)} AeGiS
            </button>
          )}
          {adapter.flowNodeId && (
            <button type="button" className={BTN} onClick={() => run('flow')} title={adapter.flowNodeId}>
              {spin('flow', <Workflow size={11} />)} {t12(language, 'Send to Flow', 'Flow’a gönder')}
            </button>
          )}
          {adapter.blockId && (
            <button type="button" className={BTN} onClick={() => run('2d')} title={adapter.blockId}>
              {spin('2d', <PenTool size={11} />)} {t12(language, 'Send to 2D', '2D’ye gönder')}
            </button>
          )}
          {adapter.blockId && (
            <button type="button" className={BTN} onClick={() => run('3d')} title={adapter.blockId}>
              {spin('3d', <Box size={11} />)} {t12(language, 'Send to 3D', '3D’ye gönder')}
            </button>
          )}
          {!adapter.flowNodeId && !adapter.blockId && !adapter.aiCapabilityId && (
            <span className="text-[10.5px] text-[var(--muted)]">{t12(language, 'No linked engine for this page yet', 'Bu sayfa için bağlı motor henüz yok')}</span>
          )}
          {note && <span className="text-[10.5px] text-[var(--ok)]">{note}</span>}
        </>
      )}
    </div>
  );
}
