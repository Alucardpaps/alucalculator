'use client';

/**
 * SUB-ASSEMBLY STUDIO — open a sub-assembly on its own (Part Studio-style).
 *
 * Only the sub-assembly's parts (and nested sub-assemblies) are shown and listed; its own
 * tree lists the parts and the mates between them, the right panel edits the selected part
 * with the shared Part Editor cards, and the breadcrumb returns to the parent assembly.
 * Parts are edited in place in the design store, so every edit is already in the parent.
 */

import React, { useEffect, useMemo } from 'react';
import dynamic from 'next/dynamic';
import { ArrowLeft, Box, Folder, Link2, Trash2, Sliders, Plus } from 'lucide-react';
import { useDesignStore } from './designStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { subtreeIds } from './subAssemblyScope';
import { MemberInspector, InspectorEmptyHint, type WeldInspectorTab } from './weldments/WeldInspector';
import { WELDMENT_RIGID_NAME } from './weldments/weldmentAssembly';
import { triggerCameraView } from './cadCameraDispatcher';

const DesignViewport = dynamic(() => import('./DesignViewport').then((m) => m.DesignViewport), { ssr: false });

export function SubAssemblyStudio() {
  const { language } = useI18nStore();
  const openId = useDesignStore((s) => s.openSubAssemblyId);
  const subAssemblies = useDesignStore((s) => s.subAssemblies);
  const parts = useDesignStore((s) => s.parts);
  const mates = useDesignStore((s) => s.mates);
  const weldBeads = useDesignStore((s) => s.weldBeads);
  const selectedId = useDesignStore((s) => s.selectedId);
  const projectName = useDesignStore((s) => s.projectName);
  const tool = useDesignStore((s) => s.tool);
  const select = useDesignStore((s) => s.select);
  const closeSubAssembly = useDesignStore((s) => s.closeSubAssembly);
  const openSubAssembly = useDesignStore((s) => s.openSubAssembly);
  const removeMate = useDesignStore((s) => s.removeMate);
  const [tab, setTab] = React.useState<WeldInspectorTab>('all');

  const sa = subAssemblies.find((x) => x.id === openId) || null;
  const scope = useMemo(() => (openId ? subtreeIds(subAssemblies, openId) : new Set<string>()), [subAssemblies, openId]);
  const scoped = useMemo(() => parts.filter((p) => p.subAssemblyId && scope.has(p.subAssemblyId)), [parts, scope]);
  const ids = useMemo(() => new Set(scoped.map((p) => p.id)), [scoped]);
  const ownMates = useMemo(() => mates.filter((m) => m.name !== WELDMENT_RIGID_NAME && ids.has(m.partAId) && ids.has(m.partBId)), [mates, ids]);
  const selected = scoped.find((p) => p.id === selectedId) || null;

  // breadcrumb: parent chain of the opened sub-assembly
  const chain = useMemo(() => {
    const out: typeof subAssemblies = [];
    let cur = sa;
    while (cur) {
      out.unshift(cur);
      cur = cur.parentId ? subAssemblies.find((x) => x.id === cur!.parentId) || null : null;
    }
    return out;
  }, [sa, subAssemblies]);

  // frame the opened sub-assembly (only its parts are in the scene now)
  useEffect(() => {
    const timers = [300, 900].map((ms) => window.setTimeout(() => triggerCameraView('fit'), ms));
    return () => timers.forEach((t) => window.clearTimeout(t));
  }, [openId]);

  // Esc returns to the parent assembly
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el?.closest?.('input,textarea,select,[contenteditable=true]')) return;
      if (e.key === 'Escape' && useDesignStore.getState().tool !== 'mate') useDesignStore.getState().closeSubAssembly();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  if (!sa) return null;
  const children = subAssemblies.filter((x) => x.parentId === sa.id);
  const nameOf = (id: string) => parts.find((p) => p.id === id)?.name ?? '?';

  return (
    <div className="flex flex-col w-full h-full bg-[var(--bg-0)] text-[var(--ink)] overflow-hidden font-sans" data-testid="subassembly-studio">
      {/* breadcrumb / back */}
      <div className="shrink-0 flex items-center justify-between gap-2 px-3 py-1.5 border-b border-[var(--line)] bg-[var(--bg-1)] text-[11px]">
        <div className="flex items-center gap-1.5 min-w-0 font-bold">
          <button
            type="button"
            data-testid="subassembly-back"
            onClick={closeSubAssembly}
            className="px-2 py-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] text-[var(--ink)] flex items-center gap-1 cursor-pointer"
            title={t12(language, 'Back to the parent assembly (Esc)', 'Üst montaja dön (Esc)')}
          >
            <ArrowLeft size={12} />
            <span>{t12(language, 'Back', 'Geri')}</span>
          </button>
          <button type="button" onClick={closeSubAssembly} className="text-[var(--alu)] hover:text-[var(--cyan)] hover:underline cursor-pointer truncate">
            {projectName || t12(language, 'Main assembly', 'Ana montaj')}
          </button>
          {chain.map((c) => (
            <React.Fragment key={c.id}>
              <span className="text-[var(--muted)]">/</span>
              <button
                type="button"
                onClick={() => openSubAssembly(c.id)}
                className={`truncate cursor-pointer ${c.id === sa.id ? 'text-[var(--cyan)]' : 'text-[var(--alu)] hover:underline'}`}
              >
                {c.name}
              </button>
            </React.Fragment>
          ))}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <button
            type="button"
            onClick={() => {
              if (tool === 'mate') useDesignStore.getState().closeMateModal();
              else useDesignStore.getState().openMateModal();
            }}
            className={`px-2 py-1 rounded-[var(--radius-s)] border font-bold flex items-center gap-1 cursor-pointer ${
              tool === 'mate' ? 'bg-[var(--cyan)] border-[var(--cyan)] text-[var(--accent-ink)]' : 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--alu)] hover:text-[var(--cyan)]'
            }`}
          >
            <Link2 size={11} />
            <span>{t12(language, 'Mate', 'İlişki (Mate)')}</span>
          </button>
          <span className="px-1.5 py-0.5 rounded bg-[var(--bg-2)] text-[9px] text-[var(--alu-dim)] uppercase font-bold">
            {t12(language, 'Sub-assembly', 'Alt montaj')}
          </span>
        </div>
      </div>

      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* own tree: parts, nested sub-assemblies, mates */}
        <aside className="w-60 border-r border-[var(--line)] bg-[var(--bg-1)] overflow-y-auto p-2 space-y-3 font-mono text-[9.5px]" data-testid="subassembly-tree">
          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2">
            <div className="flex items-center justify-between pb-1 mb-1 border-b border-[var(--line)] font-bold uppercase tracking-wider text-[var(--alu)]">
              <span className="flex items-center gap-1">
                <Box size={10} className="text-[var(--cyan)]" />
                <span>{t12(language, 'PARTS', 'PARÇALAR')}</span>
              </span>
              <span className="text-[8px] text-[var(--muted)]">({scoped.length})</span>
            </div>
            <div className="space-y-0.5">
              {scoped.filter((p) => p.subAssemblyId === sa.id).map((p) => (
                <div
                  key={p.id}
                  data-testid={`subassembly-part-${p.id}`}
                  onClick={() => select(p.id)}
                  onDoubleClick={() => useDesignStore.getState().openPartStudioForPart(p.id)}
                  className={`flex items-center gap-1.5 px-1.5 py-1 rounded cursor-pointer border ${
                    selectedId === p.id ? 'bg-[var(--bg-3)] text-[var(--cyan)] border-[var(--cyan)]' : 'border-transparent hover:bg-[var(--bg-2)] text-[var(--alu)]'
                  }`}
                >
                  <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.color || '#00e5ff' }} />
                  <span className="font-bold truncate">{p.name}</span>
                </div>
              ))}
              {children.map((c) => (
                <button
                  key={c.id}
                  type="button"
                  onClick={() => openSubAssembly(c.id)}
                  className="w-full flex items-center gap-1.5 px-1.5 py-1 rounded hover:bg-[var(--bg-2)] text-[var(--alu)] cursor-pointer text-left"
                  title={t12(language, 'Open this sub-assembly', 'Bu alt montajı aç')}
                >
                  <Folder size={10} className="text-[var(--ok)] shrink-0" />
                  <span className="truncate font-bold">{c.name}</span>
                  <span className="ml-auto text-[8px] text-[var(--muted)]">{scoped.filter((p) => p.subAssemblyId === c.id).length}</span>
                </button>
              ))}
              {scoped.length === 0 && (
                <div className="py-1 text-[9px] text-[var(--muted)] flex items-center gap-1">
                  <Plus size={9} />
                  {t12(language, 'Drag parts into this sub-assembly in the main tree', 'Ana ağaçta parçaları bu alt montaja sürükleyin')}
                </div>
              )}
            </div>
          </div>

          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2" data-testid="subassembly-mates">
            <div className="flex items-center justify-between pb-1 mb-1 border-b border-[var(--line)] font-bold uppercase tracking-wider text-[var(--cyan)]">
              <span className="flex items-center gap-1">
                <Link2 size={10} />
                <span>{t12(language, 'MATES', 'İLİŞKİLER (MATE)')}</span>
              </span>
              <span className="text-[8px] text-[var(--muted)]">({ownMates.length})</span>
            </div>
            {ownMates.length === 0 ? (
              <div className="py-1 text-[9px] text-[var(--muted)]">{t12(language, 'No mates inside this sub-assembly', 'Bu alt montajda ilişki yok')}</div>
            ) : (
              ownMates.map((m) => (
                <div key={m.id} className="group flex items-center justify-between px-1.5 py-0.5 rounded hover:bg-[var(--bg-2)] text-[var(--alu)]">
                  <span className="truncate">
                    <span className="text-[var(--cyan)] font-bold">{m.kind}</span> · {nameOf(m.partAId)} ↔ {nameOf(m.partBId)}
                  </span>
                  <button type="button" onClick={() => removeMate(m.id)} className="p-0.5 text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer opacity-60 group-hover:opacity-100" title={t12(language, 'Delete mate', 'İlişkiyi sil')}>
                    <Trash2 size={9} />
                  </button>
                </div>
              ))
            )}
          </div>
        </aside>

        <main className="flex-1 relative min-w-0 min-h-0 overflow-hidden bg-[var(--bg-0)]">
          <DesignViewport />
        </main>

        {/* right: the Part Editor cards for the selected part */}
        <aside className="w-[300px] border-l border-[var(--line)] bg-[var(--bg-1)] flex flex-col shrink-0 overflow-hidden font-mono text-[11px]">
          <div className="flex h-9 items-center justify-between px-3 border-b border-[var(--line)] bg-[var(--bg-0)] shrink-0">
            <div className="flex items-center gap-1.5 text-[var(--ink)] font-bold text-xs">
              <Sliders size={13} className="text-[var(--cyan)]" />
              <span>{t12(language, 'PART EDITOR', 'PARÇA EDİTÖRÜ')}</span>
            </div>
          </div>
          {selected && (
            <div className="grid grid-cols-4 gap-1 p-1.5 bg-[var(--bg-0)] border-b border-[var(--line)] shrink-0">
              {(
                [
                  ['all', 'All', 'Tümü'],
                  ['dims', '📏 Dims', '📏 Ölçü'],
                  ['transform', '🧭 Move', '🧭 Konum'],
                  ['report', '📊 Info', '📊 Bilgi'],
                ] as const
              ).map(([id, en, tr]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setTab(id)}
                  className={`py-1 rounded text-[9.5px] font-bold cursor-pointer border ${
                    tab === id ? 'bg-[var(--cyan)] border-[var(--cyan)] text-[var(--accent-ink)]' : 'bg-[var(--bg-1)] border-[var(--line)] text-[var(--alu)] hover:text-[var(--ink)]'
                  }`}
                >
                  {t12(language, en, tr)}
                </button>
              ))}
            </div>
          )}
          <div className="flex-1 overflow-y-auto p-3 space-y-3">
            {selected ? (
              <MemberInspector part={selected} weldBeads={weldBeads} language={language} tab={tab} onPing={() => {}} onSelectWeld={() => {}} />
            ) : (
              <InspectorEmptyHint language={language} />
            )}
          </div>
        </aside>
      </div>
    </div>
  );
}

export default SubAssemblyStudio;
