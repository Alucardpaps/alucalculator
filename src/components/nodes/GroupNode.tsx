'use client';

/** Collapsible group (subflow) frame with rename, collapse, save-as-block and ungroup. */

import React, { memo, useMemo } from 'react';
import type { NodeProps } from 'reactflow';
import { ChevronDown, ChevronRight, Package, Ungroup } from 'lucide-react';
import { useFlowStore, type GroupNodeData, type EngineeringNodeData } from '@/store/flowStore';
import { getSchema } from '@/flow/nodes/Registry';
import { evaluateCheck } from '@/flow/core/nodeInsight';
import { saveBlock } from '@/lib/flow/flowLibraryStorage';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

const GroupNode = ({ id, data, selected }: NodeProps<GroupNodeData>) => {
    const language = useI18nStore((s) => s.language);
    // Summary string → re-render only when children's health changes.
    const summary = useFlowStore((s) => {
        let pass = 0, warn = 0, fail = 0, err = 0, count = 0;
        for (const n of s.nodes) {
            if (n.parentNode !== id) continue;
            count++;
            if (n.data.type !== 'engineering') continue;
            const d = n.data as EngineeringNodeData;
            if (d.executionErrors?.length) err++;
            const schema = getSchema(d.schemaId);
            const c = schema ? evaluateCheck(schema, d as unknown as Record<string, unknown>, d.outputs) : null;
            if (c?.state === 'pass') pass++;
            if (c?.state === 'warn') warn++;
            if (c?.state === 'fail') fail++;
        }
        return `${count}|${pass}|${warn}|${fail}|${err}`;
    });
    const [count, pass, warn, fail, err] = useMemo(() => summary.split('|').map(Number), [summary]);
    const tone = err || fail ? 'var(--bad)' : warn ? 'var(--warn)' : pass ? 'var(--ok)' : 'var(--line-strong)';

    const store = useFlowStore.getState;
    const rename = (title: string) => store().updateNodeData(id, { title } as Partial<GroupNodeData>);
    const saveAsBlock = () => {
        const { nodes, edges } = store();
        const children = nodes.filter((n) => n.parentNode === id);
        const ids = new Set([id, ...children.map((c) => c.id)]);
        const ok = saveBlock(data.title || 'Block', [nodes.find((n) => n.id === id)!, ...children].map((n) => ({ ...n, hidden: false })) as never, edges.filter((e) => ids.has(e.source) && ids.has(e.target)));
        store().notify(ok ? 'ok' : 'error', ok ? t12(language, 'Saved to My blocks in the library.', 'Kütüphanede Bloklarım’a kaydedildi.') : t12(language, 'Browser storage unavailable.', 'Tarayıcı depolaması kullanılamıyor.'));
    };

    return (
        <div
            className="h-full w-full rounded-[var(--radius-l)] border border-dashed"
            style={{ borderColor: selected ? 'var(--cyan)' : tone, background: 'color-mix(in oklab, var(--bg-1) 55%, transparent)' }}
        >
            <div className="flex h-[34px] items-center gap-1.5 rounded-t-[var(--radius-l)] border-b border-[var(--line)] bg-[var(--bg-1)] px-2">
                <button type="button" onClick={() => store().toggleGroupCollapsed(id)} className="nodrag rounded-[var(--radius-s)] p-0.5 text-[var(--alu-dim)] hover:bg-[var(--hover)]" title={data.collapsed ? t12(language, 'Expand group', 'Grubu aç') : t12(language, 'Collapse group', 'Grubu daralt')}>
                    {data.collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
                <input
                    className="nodrag min-w-0 flex-1 bg-transparent text-[12px] font-semibold text-[var(--ink)] outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                    value={data.title}
                    onChange={(e) => rename(e.target.value)}
                    aria-label={t12(language, 'Group name', 'Grup adı')}
                />
                <span className="font-mono text-[10px] text-[var(--muted)]">{count}</span>
                <button type="button" onClick={saveAsBlock} className="nodrag rounded-[var(--radius-s)] p-1 text-[var(--alu-dim)] hover:bg-[var(--hover)]" title={t12(language, 'Save as reusable block', 'Yeniden kullanılabilir blok olarak kaydet')}>
                    <Package size={12} />
                </button>
                <button type="button" onClick={() => store().ungroup(id)} className="nodrag rounded-[var(--radius-s)] p-1 text-[var(--alu-dim)] hover:bg-[var(--hover)]" title={t12(language, 'Ungroup', 'Grubu çöz')}>
                    <Ungroup size={12} />
                </button>
            </div>
            {data.collapsed && (
                <div className="flex items-center gap-3 px-3 py-2 font-mono text-[11px]">
                    {pass > 0 && <span style={{ color: 'var(--ok)' }}>✓ {pass}</span>}
                    {warn > 0 && <span style={{ color: 'var(--warn)' }}>! {warn}</span>}
                    {fail + err > 0 && <span style={{ color: 'var(--bad)' }}>✕ {fail + err}</span>}
                    {pass + warn + fail + err === 0 && <span className="text-[var(--muted)]">{t12(language, 'no checks', 'kontrol yok')}</span>}
                </div>
            )}
        </div>
    );
};

export default memo(GroupNode);
