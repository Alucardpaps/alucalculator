'use client';

/**
 * Left node library: searchable, grouped by discipline, with description, units and
 * standard per node. Drag onto the canvas or click to add at the view centre.
 * "My blocks" lists saved groups (subflows) for reuse.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { Search, X, ChevronDown, ChevronRight, Package, Trash2 } from 'lucide-react';
import { NODE_REGISTRY } from '@/flow/nodes/Registry';
import type { EngineeringNodeSchema } from '@/flow/types/core';
import { DISCIPLINES, disciplineOf, searchSchemas, portSummary } from '@/flow/catalog/disciplines';
import { listBlocks, deleteBlock, type StoredFlow } from '@/lib/flow/flowLibraryStorage';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

interface Props {
    onAdd: (schemaId: string) => void;
    onInsertBlock: (block: StoredFlow) => void;
    onClose: () => void;
}

const TIER_TEXT = { normative: 'Normative', scientific: 'Scientific', heuristic: 'Heuristic' } as const;

function LibraryItem({ s, onAdd }: { s: EngineeringNodeSchema; onAdd: (id: string) => void }) {
    return (
        <button
            type="button"
            draggable
            onDragStart={(e) => {
                e.dataTransfer.setData('application/reactflow', 'engineering');
                e.dataTransfer.setData('application/payload', JSON.stringify({ schemaId: s.id }));
                e.dataTransfer.effectAllowed = 'move';
            }}
            onClick={() => onAdd(s.id)}
            title={`${s.description}${s.formula ? `\n${s.formula}` : ''}${s.tier ? `\n${TIER_TEXT[s.tier]} tier` : ''}`}
            className="group flex w-full cursor-grab flex-col gap-0.5 rounded-[var(--radius-s)] border border-transparent px-2 py-1.5 text-left hover:border-[var(--line)] hover:bg-[var(--bg-2)] focus-visible:[box-shadow:var(--focus-ring)] active:cursor-grabbing"
        >
            <span className="flex items-center gap-1.5">
                <span className="truncate text-[12px] font-medium text-[var(--ink)]">{s.title}</span>
                {s.tier && <span className="shrink-0 rounded-[3px] border border-[var(--line)] px-1 font-mono text-[8.5px] text-[var(--alu-dim)]">{s.tier[0].toUpperCase()}</span>}
            </span>
            {s.isoStandard && <span className="truncate font-mono text-[10px] text-[var(--alu-dim)]">{s.isoStandard}</span>}
            <span className="line-clamp-2 text-[10.5px] leading-snug text-[var(--muted)]">{s.description}</span>
            <span className="truncate font-mono text-[9.5px] text-[var(--alu-dim)]">{portSummary(s)}</span>
        </button>
    );
}

export function NodeLibrary({ onAdd, onInsertBlock, onClose }: Props) {
    const language = useI18nStore((s) => s.language);
    const [query, setQuery] = useState('');
    const [open, setOpen] = useState<Record<string, boolean>>({ fasteners: true, shafts: true, checks: true });
    const [blocks, setBlocks] = useState<StoredFlow[]>([]);

    useEffect(() => {
        const refresh = () => setBlocks(listBlocks());
        refresh();
        window.addEventListener('alucalc-flow-blocks', refresh);
        return () => window.removeEventListener('alucalc-flow-blocks', refresh);
    }, []);

    const all = useMemo(() => [...NODE_REGISTRY.values()], []);
    const results = useMemo(() => (query.trim() ? searchSchemas(all, query) : null), [all, query]);
    const grouped = useMemo(() => {
        const map = new Map<string, EngineeringNodeSchema[]>();
        for (const s of all) {
            const d = disciplineOf(s);
            (map.get(d) ?? map.set(d, []).get(d)!).push(s);
        }
        for (const list of map.values()) list.sort((a, b) => Number(Boolean(b.tier)) - Number(Boolean(a.tier)) || a.title.localeCompare(b.title));
        return map;
    }, [all]);

    return (
        <aside className="flex h-full w-[272px] shrink-0 flex-col border-r border-[var(--line)] bg-[var(--bg-1)]">
            <div className="flex items-center justify-between border-b border-[var(--line)] px-3 py-2">
                <div>
                    <div className="text-[12px] font-semibold text-[var(--ink)]">{t12(language, 'Node library', 'Düğüm kütüphanesi')}</div>
                    <div className="font-mono text-[10px] text-[var(--muted)]">
                        {all.length} {t12(language, 'nodes · drag or click', 'düğüm · sürükle veya tıkla')}
                    </div>
                </div>
                <button type="button" onClick={onClose} className="rounded-[var(--radius-s)] p-1 text-[var(--alu-dim)] hover:bg-[var(--hover)]" title={t12(language, 'Close', 'Kapat')}>
                    <X size={14} />
                </button>
            </div>
            <div className="border-b border-[var(--line)] p-2">
                <label className="flex items-center gap-2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-3)] px-2 py-1.5 focus-within:[box-shadow:var(--focus-ring)]">
                    <Search size={13} className="text-[var(--muted)]" />
                    <input
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={t12(language, 'bolt, DIN 743, N·m…', 'cıvata, DIN 743, N·m…')}
                        className="min-w-0 flex-1 bg-transparent text-[12px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
                    />
                    {query && (
                        <button type="button" onClick={() => setQuery('')} className="text-[var(--muted)] hover:text-[var(--ink)]"><X size={12} /></button>
                    )}
                </label>
            </div>
            <div className="flex-1 overflow-y-auto p-1.5">
                {results ? (
                    <>
                        <div className="px-2 py-1 font-mono text-[10px] text-[var(--muted)]">{results.length} {t12(language, 'matches', 'sonuç')}</div>
                        {results.map((s) => <LibraryItem key={s.id} s={s} onAdd={onAdd} />)}
                    </>
                ) : (
                    <>
                        {blocks.length > 0 && (
                            <div className="mb-1">
                                <div className="flex items-center gap-1.5 px-2 py-1 text-[11px] font-semibold text-[var(--alu)]">
                                    <Package size={12} /> {t12(language, 'My blocks', 'Bloklarım')}
                                </div>
                                {blocks.map((b) => (
                                    <div key={b.id} className="group flex items-center gap-1 rounded-[var(--radius-s)] px-2 py-1 hover:bg-[var(--bg-2)]">
                                        <button type="button" onClick={() => onInsertBlock(b)} className="min-w-0 flex-1 truncate text-left text-[12px] text-[var(--ink)]">
                                            {b.name} <span className="font-mono text-[10px] text-[var(--muted)]">· {b.nodeCount}</span>
                                        </button>
                                        <button type="button" onClick={() => deleteBlock(b.id)} className="hidden text-[var(--muted)] hover:text-[var(--bad)] group-hover:block" title={t12(language, 'Delete block', 'Bloğu sil')}>
                                            <Trash2 size={11} />
                                        </button>
                                    </div>
                                ))}
                            </div>
                        )}
                        {DISCIPLINES.filter((d) => grouped.has(d.id)).map((d) => {
                            const list = grouped.get(d.id)!;
                            const isOpen = open[d.id] ?? false;
                            return (
                                <div key={d.id} className="mb-0.5">
                                    <button
                                        type="button"
                                        onClick={() => setOpen((o) => ({ ...o, [d.id]: !isOpen }))}
                                        className="flex w-full items-center gap-1.5 rounded-[var(--radius-s)] px-2 py-1 text-left text-[11.5px] font-semibold text-[var(--alu)] hover:bg-[var(--hover)]"
                                    >
                                        {isOpen ? <ChevronDown size={12} /> : <ChevronRight size={12} />}
                                        <span className="flex-1 truncate">{language === 'tr' ? d.tr : t12(language, d.en, d.tr)}</span>
                                        <span className="font-mono text-[10px] font-normal text-[var(--muted)]">{list.length}</span>
                                    </button>
                                    {isOpen && <div className="pl-2">{list.map((s) => <LibraryItem key={s.id} s={s} onAdd={onAdd} />)}</div>}
                                </div>
                            );
                        })}
                    </>
                )}
            </div>
        </aside>
    );
}
