'use client';

/**
 * Quick-add search at the cursor (double-click / Space / drop a wire on empty canvas).
 * When opened from a dangling port, only nodes with a compatible port are listed and
 * the new node is wired automatically.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Search, Plus, LineChart } from 'lucide-react';
import { NODE_REGISTRY } from '@/flow/nodes/Registry';
import type { EngineeringNodeSchema, EngineeringPortType } from '@/flow/types/core';
import { findCompatibleNodes, portColor, unitOf } from '@/flow/core/portCompat';
import { searchSchemas, portSummary, disciplineOf, DISCIPLINES } from '@/flow/catalog/disciplines';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

export interface PortFilter {
    portType: EngineeringPortType;
    direction: 'from-output' | 'from-input';
    nodeId: string;
    handleId: string;
}

interface Props {
    open: boolean;
    screen: { x: number; y: number };
    filter?: PortFilter | null;
    onPick: (schema: EngineeringNodeSchema, matchedPortId?: string) => void;
    onAddWhatIf?: () => void;
    onMore?: () => void;
    onClose: () => void;
}

export function NodeSearchPopover({ open, screen, filter, onPick, onAddWhatIf, onMore, onClose }: Props) {
    const language = useI18nStore((s) => s.language);
    const [query, setQuery] = useState('');
    const [index, setIndex] = useState(0);
    const inputRef = useRef<HTMLInputElement>(null);
    const listRef = useRef<HTMLDivElement>(null);

    useEffect(() => {
        if (open) {
            setQuery('');
            setIndex(0);
            setTimeout(() => inputRef.current?.focus(), 20);
        }
    }, [open, filter]);

    const candidates = useMemo(() => {
        if (filter) {
            const matches = findCompatibleNodes(filter.portType, filter.direction, NODE_REGISTRY.values());
            const byId = new Map(matches.map((m) => [m.schema.id, m.port.id]));
            return { list: searchSchemas(matches.map((m) => m.schema), query), portOf: byId };
        }
        return { list: searchSchemas([...NODE_REGISTRY.values()], query), portOf: new Map<string, string>() };
    }, [filter, query]);

    const list = candidates.list.slice(0, 60);

    useEffect(() => setIndex(0), [query]);
    useEffect(() => {
        listRef.current?.querySelector(`[data-idx="${index}"]`)?.scrollIntoView({ block: 'nearest' });
    }, [index]);

    if (!open) return null;

    const pick = (s: EngineeringNodeSchema) => onPick(s, candidates.portOf.get(s.id));
    const width = 380;
    const left = typeof window !== 'undefined' ? Math.min(Math.max(8, screen.x - 20), window.innerWidth - width - 8) : screen.x;
    const top = typeof window !== 'undefined' ? Math.min(Math.max(8, screen.y - 10), window.innerHeight - 440) : screen.y;
    const disc = (s: EngineeringNodeSchema) => {
        const d = DISCIPLINES.find((x) => x.id === disciplineOf(s));
        return d ? (language === 'tr' ? d.tr : t12(language, d.en, d.tr)) : '';
    };

    return (
        <>
            <div className="fixed inset-0 z-[60]" onMouseDown={onClose} />
            <div
                role="dialog"
                aria-label={t12(language, 'Add node', 'Düğüm ekle')}
                className="fixed z-[61] flex max-h-[430px] flex-col overflow-hidden rounded-[var(--radius-l)] border border-[var(--line-strong)] bg-[var(--bg-1)] shadow-[var(--shadow-2)]"
                style={{ left, top, width }}
                onKeyDown={(e) => {
                    if (e.key === 'Escape') onClose();
                    if (e.key === 'ArrowDown') { e.preventDefault(); setIndex((i) => Math.min(list.length - 1, i + 1)); }
                    if (e.key === 'ArrowUp') { e.preventDefault(); setIndex((i) => Math.max(0, i - 1)); }
                    if (e.key === 'Enter' && list[index]) { e.preventDefault(); pick(list[index]); }
                }}
            >
                <div className="flex items-center gap-2 border-b border-[var(--line)] px-3 py-2">
                    <Search size={14} className="text-[var(--muted)]" />
                    <input
                        ref={inputRef}
                        value={query}
                        onChange={(e) => setQuery(e.target.value)}
                        placeholder={t12(language, 'Search nodes, standards, units…', 'Düğüm, standart, birim ara…')}
                        className="flex-1 bg-transparent text-[13px] text-[var(--ink)] outline-none placeholder:text-[var(--muted)]"
                    />
                    <kbd className="rounded-[3px] border border-[var(--line)] px-1 font-mono text-[9px] text-[var(--muted)]">Esc</kbd>
                </div>
                {filter && (
                    <div className="flex items-center gap-2 border-b border-[var(--line-faint)] bg-[var(--bg-2)] px-3 py-1.5 text-[11px] text-[var(--alu-dim)]">
                        <span className="h-2.5 w-2.5 rounded-[3px]" style={{ background: portColor(filter.portType) }} />
                        {filter.direction === 'from-output'
                            ? t12(language, 'Nodes that accept', 'Kabul eden düğümler')
                            : t12(language, 'Nodes that produce', 'Üreten düğümler')}
                        <span className="font-mono text-[var(--ink)]">{filter.portType}</span>
                        <span className="font-mono">[{unitOf(filter.portType)}]</span>
                        <span className="ml-auto font-mono text-[var(--muted)]">{candidates.list.length}</span>
                    </div>
                )}
                <div ref={listRef} className="flex-1 overflow-y-auto py-1">
                    {list.length === 0 && (
                        <div className="px-3 py-6 text-center text-[12px] text-[var(--muted)]">
                            {t12(language, 'No compatible node. Ports never convert implicitly — try a converter node.', 'Uyumlu düğüm yok. Portlar örtük dönüşüm yapmaz — dönüştürücü düğüm deneyin.')}
                        </div>
                    )}
                    {list.map((s, i) => (
                        <button
                            key={s.id}
                            type="button"
                            data-idx={i}
                            onMouseEnter={() => setIndex(i)}
                            onClick={() => pick(s)}
                            className={`flex w-full flex-col gap-0.5 px-3 py-1.5 text-left ${i === index ? 'bg-[var(--active)]' : 'hover:bg-[var(--hover)]'}`}
                        >
                            <span className="flex items-center gap-2">
                                <span className="truncate text-[12.5px] font-medium text-[var(--ink)]">{s.title}</span>
                                {s.isoStandard && <span className="shrink-0 font-mono text-[10px] text-[var(--alu-dim)]">{s.isoStandard}</span>}
                                <span className="ml-auto shrink-0 text-[10px] text-[var(--muted)]">{disc(s)}</span>
                            </span>
                            <span className="truncate text-[11px] text-[var(--muted)]">{s.description}</span>
                            <span className="font-mono text-[10px] text-[var(--alu-dim)]">{portSummary(s)}</span>
                        </button>
                    ))}
                </div>
                {!filter && (
                    <div className="flex items-center gap-2 border-t border-[var(--line)] px-2 py-1.5">
                        {onAddWhatIf && (
                            <button type="button" onClick={onAddWhatIf} className="flex items-center gap-1 rounded-[var(--radius-s)] px-2 py-1 text-[11px] text-[var(--alu)] hover:bg-[var(--hover)]">
                                <LineChart size={12} /> {t12(language, 'What-if / sweep', 'Ne olur / tarama')}
                            </button>
                        )}
                        {onMore && (
                            <button type="button" onClick={onMore} className="ml-auto flex items-center gap-1 rounded-[var(--radius-s)] px-2 py-1 text-[11px] text-[var(--alu-dim)] hover:bg-[var(--hover)]">
                                <Plus size={12} /> {t12(language, 'Notes, media, calculators…', 'Not, medya, hesaplayıcı…')}
                            </button>
                        )}
                    </div>
                )}
            </div>
        </>
    );
}
