'use client';

/**
 * "Connect" bar for any calculator / module page: send the current module to Flow
 * (engine node + the page's own judged results + PDF report), to 2D (its dynamic block)
 * or 3D (the same block's solids), or run its engine in AeGiS.
 *
 * When the page has a live adapter (src/lib/ai/pageAdapter.ts) everything is prefilled
 * from what is on screen; otherwise the links fall back to node / block defaults.
 * Links are derived from the registries (src/lib/ai/moduleAdapters.ts) and loaded only
 * when the bar is opened. Everything is appended; Flow loads through its undoable
 * share-link path.
 */

import React, { useState } from 'react';
import { usePathname, useRouter } from 'next/navigation';
import { Cable, Loader2, Workflow, PenTool, Box, Sparkles, Link2 } from 'lucide-react';
import { t12 } from '@/locales/t12';
import type { ModuleAdapter } from '@/lib/ai/moduleAdapters';
import { getPageReading, followCandidates, setFollow, useFollowLinks, pageKey, type PageReading } from '@/lib/ai/pageAdapter';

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
  const pathname = usePathname() || '/';
  const lang = language === 'tr' ? 'tr' : 'en';
  const [state, setState] = useState<'closed' | 'loading' | 'open'>('closed');
  const [adapter, setAdapter] = useState<ModuleAdapter | null>(null);
  const [reading, setReading] = useState<PageReading | undefined>(undefined);
  const [busy, setBusy] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const [showFollow, setShowFollow] = useState(false);
  const follows = useFollowLinks(route ?? '');

  const open = async () => {
    if (state !== 'closed') return setState(state === 'open' ? 'closed' : state);
    setState('loading');
    const m = await import('@/lib/ai/moduleAdapters');
    const a = calcId ? await m.resolveCalculatorAdapter(calcId, title) : await m.resolveRouteAdapter(route ?? '/', title);
    setAdapter(a);
    setReading(route ? getPageReading(route) : undefined);
    setState('open');
  };

  const run = async (kind: 'flow' | '2d' | '3d' | 'ai') => {
    if (!adapter) return;
    const live = route ? getPageReading(route) : undefined; // latest on-screen values
    setBusy(kind);
    setNote(null);
    try {
      const m = await import('@/lib/ai/moduleAdapters');
      if (kind === 'flow') {
        const nodeId = live?.flow?.nodeId ?? adapter.flowNodeId;
        const checks = (live?.checks ?? []).flatMap((c) => {
          const v = live!.values.find((x) => x.key === c.key);
          return typeof v?.value === 'number' ? [{ busKey: pageKey(route!, c.key), value: v.value, required: c.required, label: c.label[lang] }] : [];
        });
        const href = m.flowHrefFor(nodeId, live?.flow?.inputs ?? values, title, checks);
        if (href) window.location.href = href; // full load: FlowCanvas reads the #flow= hash on mount
      } else if (kind === '2d' || kind === '3d') {
        const blockId = live?.block?.blockId ?? adapter.blockId;
        if (!blockId) return;
        const block = m.blockById(blockId)!;
        const params = m.blockParams(block, live?.block?.params ?? values);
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
        const { openAegis, useAegisStore } = await import('@/store/aegisStore');
        if (live?.aegis) {
          openAegis();
          await useAegisStore.getState().runPlan(live.aegis.prompt[lang], live.aegis.plan, { language, pathname });
        } else {
          openAegis(`${title}: `, false);
        }
      }
    } finally {
      setBusy(null);
    }
  };

  const spin = (k: string, icon: React.ReactNode) => (busy === k ? <Loader2 size={11} className="animate-spin" /> : icon);
  const hasFlow = !!(reading?.flow || reading?.checks?.length || adapter?.flowNodeId);
  const hasBlock = !!(reading?.block || adapter?.blockId);

  return (
    <div className="flex flex-wrap items-center gap-1.5" data-testid="module-connect">
      <button type="button" onClick={open} className={BTN} aria-expanded={state === 'open'}>
        {state === 'loading' ? <Loader2 size={11} className="animate-spin" /> : <Cable size={11} className="text-[var(--cyan)]" />}
        {t12(language, 'Connect', 'Bağla')}
      </button>
      {state === 'open' && adapter && (
        <>
          {(reading?.aegis || adapter.aiCapabilityId) && (
            <button type="button" className={BTN} onClick={() => run('ai')} title={reading?.aegis?.plan.map((s) => s.tool).join(' → ') ?? adapter.aiCapabilityId ?? ''}>
              {spin('ai', <Sparkles size={11} />)} AeGiS
            </button>
          )}
          {hasFlow && (
            <button type="button" className={BTN} onClick={() => run('flow')} title={reading?.flow?.nodeId ?? adapter.flowNodeId ?? ''}>
              {spin('flow', <Workflow size={11} />)} {t12(language, 'Send to Flow', 'Flow’a gönder')}
            </button>
          )}
          {hasBlock && (
            <button type="button" className={BTN} onClick={() => run('2d')} title={reading?.block?.blockId ?? adapter.blockId ?? ''}>
              {spin('2d', <PenTool size={11} />)} {t12(language, 'Send to 2D', '2D’ye gönder')}
            </button>
          )}
          {hasBlock && (
            <button type="button" className={BTN} onClick={() => run('3d')} title={reading?.block?.blockId ?? adapter.blockId ?? ''}>
              {spin('3d', <Box size={11} />)} {t12(language, 'Send to 3D', '3D’ye gönder')}
            </button>
          )}
          {!!reading?.follow?.length && (
            <button type="button" className={BTN} onClick={() => setShowFollow((v) => !v)} aria-expanded={showFollow} data-testid="follow-toggle">
              <Link2 size={11} /> {t12(language, 'Follow linked value', 'Bağlı değeri izle')}
              {Object.keys(follows).length ? ` (${Object.keys(follows).length})` : ''}
            </button>
          )}
          {reading && <span className="text-[10px] text-[var(--ok)]" data-testid="live-badge">● {t12(language, 'live values', 'canlı değerler')}</span>}
          {!hasFlow && !hasBlock && !adapter.aiCapabilityId && !reading && (
            <span className="text-[10.5px] text-[var(--muted)]">{t12(language, 'No linked engine for this page yet', 'Bu sayfa için bağlı motor henüz yok')}</span>
          )}
          {note && <span className="text-[10.5px] text-[var(--ok)]">{note}</span>}
          {showFollow && reading?.follow && route && (
            <div className="flex w-full flex-col gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] p-2 text-[10.5px]" data-testid="follow-panel">
              {reading.follow.map((f) => {
                const cands = followCandidates(route, f.unit);
                return (
                  <label key={f.key} className="flex flex-wrap items-center gap-1.5">
                    <span className="min-w-[110px] text-[var(--alu)]">{f.label[lang]}</span>
                    <select
                      className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-0.5 text-[var(--ink)]"
                      value={follows[f.key] ?? ''}
                      onChange={(e) => setFollow(route, f.key, e.target.value || null)}
                    >
                      <option value="">{t12(language, '— not linked —', '— bağlı değil —')}</option>
                      {cands.map((c) => (
                        <option key={c.key} value={c.key}>
                          {c.label[lang]} = {+Number(c.value).toPrecision(5)} ({c.source})
                        </option>
                      ))}
                    </select>
                    {!cands.length && <span className="text-[var(--muted)]">{t12(language, 'nothing on the bus with this unit yet', 'veriyolunda bu birimde değer yok')}</span>}
                  </label>
                );
              })}
            </div>
          )}
        </>
      )}
    </div>
  );
}
