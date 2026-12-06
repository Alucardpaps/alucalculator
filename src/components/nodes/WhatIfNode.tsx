'use client';

/**
 * What-if node: sweep one unconnected input over a range and plot one output;
 * goal seek finds the input that reaches a target (bisection, monotonic only).
 * Every point is a full run of the real FlowEngine (src/flow/core/whatIf.ts).
 */

import React, { memo, useMemo, useState } from 'react';
import type { NodeProps } from 'reactflow';
import { LineChart, Play, Target, Check, X } from 'lucide-react';
import { useFlowStore, type WhatIfNodeData, type EngineeringNodeData } from '@/store/flowStore';
import { NODE_REGISTRY, getSchema } from '@/flow/nodes/Registry';
import { PORT_UNITS } from '@/flow/core/ports';
import { linspace, runSweep, goalSeek, type SweepResult, type GoalSeekResult } from '@/flow/core/whatIf';
import { formatValue } from '@/flow/core/nodeInsight';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

const NUMERIC_SKIP = new Set(['string', 'json', 'dxf_file', 'validation_report', 'boolean', 'material_id', 'section_profile', 'gear_geometry', 'pdf_file', 'svg_geometry', 'step_file', 'three_geometry', 'stress_result', 'chemical_formula']);

interface Option { value: string; label: string; unit: string }

function useGraphOptions(): { params: Option[]; outputs: Option[] } {
    // Re-derive options only when node identities or wiring change, not on drags/results.
    const key = useFlowStore((s) => s.nodes.map((n) => `${n.id}:${(n.data as EngineeringNodeData).schemaId ?? n.type}`).join('|') + '#' + s.edges.map((e) => `${e.target}.${e.targetHandle}`).join('|'));
    return useMemo(() => {
        const { nodes, edges } = useFlowStore.getState();
        const wired = new Set(edges.map((e) => `${e.target}.${e.targetHandle}`));
        const params: Option[] = [];
        const outputs: Option[] = [];
        for (const n of nodes) {
            if (n.data.type !== 'engineering') continue;
            const schema = getSchema((n.data as EngineeringNodeData).schemaId);
            if (!schema) continue;
            for (const p of schema.inputs) {
                if (NUMERIC_SKIP.has(p.type) || p.options || wired.has(`${n.id}.${p.id}`)) continue;
                params.push({ value: `${n.id}::${p.id}`, label: `${schema.title} · ${p.label}`, unit: PORT_UNITS[p.type] ?? '' });
            }
            for (const p of schema.outputs) {
                if (NUMERIC_SKIP.has(p.type)) continue;
                outputs.push({ value: `${n.id}::${p.id}`, label: `${schema.title} · ${p.label}`, unit: PORT_UNITS[p.type] ?? '' });
            }
        }
        return { params, outputs };
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [key]);
}

function Chart({ sweep, target, xUnit, yUnit }: { sweep: SweepResult; target?: number; xUnit: string; yUnit: string }) {
    const W = 280, H = 130, L = 40, B = 18, T = 8, R = 8;
    const pts = sweep.points.filter((p) => p.y !== null) as { x: number; y: number }[];
    if (pts.length < 2) return <div className="py-4 text-center text-[11px] text-[var(--muted)]">{sweep.points.find((p) => p.error)?.error ?? '—'}</div>;
    const xs = sweep.points.map((p) => p.x);
    const x0 = Math.min(...xs), x1 = Math.max(...xs);
    let y0 = sweep.yMin!, y1 = sweep.yMax!;
    if (target !== undefined && Number.isFinite(target)) { y0 = Math.min(y0, target); y1 = Math.max(y1, target); }
    if (y1 === y0) { y1 += 1; y0 -= 1; }
    const sx = (x: number) => L + ((x - x0) / (x1 - x0 || 1)) * (W - L - R);
    const sy = (y: number) => T + (1 - (y - y0) / (y1 - y0)) * (H - T - B);
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${sx(p.x).toFixed(1)},${sy(p.y).toFixed(1)}`).join(' ');
    return (
        <svg width={W} height={H} className="block" role="img" aria-label="sweep chart">
            <line x1={L} y1={H - B} x2={W - R} y2={H - B} stroke="var(--line-strong)" />
            <line x1={L} y1={T} x2={L} y2={H - B} stroke="var(--line-strong)" />
            {target !== undefined && Number.isFinite(target) && (
                <line x1={L} x2={W - R} y1={sy(target)} y2={sy(target)} stroke="var(--warn)" strokeDasharray="4 3" />
            )}
            <path d={d} fill="none" stroke="var(--cyan)" strokeWidth={1.8} />
            {pts.map((p, i) => <circle key={i} cx={sx(p.x)} cy={sy(p.y)} r={1.8} fill="var(--cyan)" />)}
            <text x={L - 4} y={T + 8} textAnchor="end" fontSize="9" fill="var(--muted)" fontFamily="var(--font-mono)">{formatValue(y1)}</text>
            <text x={L - 4} y={H - B} textAnchor="end" fontSize="9" fill="var(--muted)" fontFamily="var(--font-mono)">{formatValue(y0)}</text>
            <text x={L} y={H - 4} fontSize="9" fill="var(--muted)" fontFamily="var(--font-mono)">{formatValue(x0)}</text>
            <text x={W - R} y={H - 4} textAnchor="end" fontSize="9" fill="var(--muted)" fontFamily="var(--font-mono)">{formatValue(x1)} {xUnit}</text>
            <text x={L + 4} y={T + 8} fontSize="9" fill="var(--alu-dim)" fontFamily="var(--font-mono)">{yUnit}</text>
        </svg>
    );
}

const WhatIfNode = ({ id, data, selected }: NodeProps<WhatIfNodeData>) => {
    const language = useI18nStore((s) => s.language);
    const updateNodeData = useFlowStore((s) => s.updateNodeData);
    const { params, outputs } = useGraphOptions();
    const [sweep, setSweep] = useState<SweepResult | null>(null);
    const [seek, setSeek] = useState<GoalSeekResult | null>(null);

    const paramKey = data.paramNodeId && data.paramPortId ? `${data.paramNodeId}::${data.paramPortId}` : '';
    const outputKey = data.outputNodeId && data.outputPortId ? `${data.outputNodeId}::${data.outputPortId}` : '';
    const pOpt = params.find((p) => p.value === paramKey);
    const oOpt = outputs.find((p) => p.value === outputKey);
    const set = (patch: Partial<WhatIfNodeData>) => updateNodeData(id, patch as Partial<WhatIfNodeData>);
    const from = Number(data.from), to = Number(data.to), steps = Number(data.steps ?? 21);
    const ready = Boolean(pOpt && oOpt && Number.isFinite(from) && Number.isFinite(to) && to > from);

    const choose = (val: string, which: 'param' | 'output') => {
        const [nodeId, portId] = val.split('::');
        if (which === 'output') return set({ outputNodeId: nodeId, outputPortId: portId });
        const node = useFlowStore.getState().nodes.find((n) => n.id === nodeId);
        const cur = Number((node?.data as unknown as Record<string, unknown>)?.[portId]);
        const schemaPort = getSchema((node?.data as EngineeringNodeData)?.schemaId)?.inputs.find((p) => p.id === portId);
        const base = Number.isFinite(cur) && cur !== 0 ? cur : Number(schemaPort?.defaultValue ?? 1) || 1;
        set({
            paramNodeId: nodeId,
            paramPortId: portId,
            from: Number((schemaPort?.min ?? base * 0.5).toPrecision(4)),
            to: Number((schemaPort?.max !== undefined ? Math.min(schemaPort.max, base * 2) : base * 2).toPrecision(4)),
        });
    };

    const doSweep = (keepSeek = false) => {
        if (!ready) return;
        const { nodes, edges } = useFlowStore.getState();
        if (!keepSeek) setSeek(null);
        setSweep(runSweep(nodes, edges, NODE_REGISTRY, { nodeId: data.paramNodeId!, portId: data.paramPortId! }, { nodeId: data.outputNodeId!, portId: data.outputPortId! }, linspace(from, to, steps)));
    };
    const doSeek = () => {
        if (!ready || !Number.isFinite(Number(data.target))) return;
        const { nodes, edges } = useFlowStore.getState();
        setSeek(goalSeek(nodes, edges, NODE_REGISTRY, { nodeId: data.paramNodeId!, portId: data.paramPortId! }, { nodeId: data.outputNodeId!, portId: data.outputPortId! }, Number(data.target), from, to));
        if (!sweep) doSweep(true);
    };
    const applySeek = () => {
        if (!seek?.ok || seek.x === undefined) return;
        useFlowStore.getState().updateNodeData(data.paramNodeId!, { [data.paramPortId!]: Number(seek.x.toPrecision(5)) } as Partial<EngineeringNodeData>);
        useFlowStore.getState().notify('ok', t12(language, 'Goal-seek value applied.', 'Hedef arama değeri uygulandı.'));
    };

    const field = 'nodrag h-[22px] rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-1.5 font-mono text-[11px] text-[var(--ink)] outline-none focus-visible:[box-shadow:var(--focus-ring)]';

    return (
        <div className="flow-node w-[312px] overflow-hidden rounded-[var(--radius-l)] border bg-[var(--bg-2)] shadow-[var(--shadow-1)]" style={{ borderColor: selected ? 'var(--cyan)' : 'var(--line)' }}>
            <div className="flex items-center gap-2 border-b border-[var(--line)] bg-[var(--bg-1)] px-3 py-1.5" style={{ boxShadow: 'inset 3px 0 0 var(--std)' }}>
                <LineChart size={13} className="text-[var(--std)]" />
                <span className="text-[12px] font-semibold text-[var(--ink)]">{t12(language, 'What-if: sweep & goal seek', 'Ne olur: tarama & hedef arama')}</span>
            </div>
            <div className="space-y-1.5 p-2.5 text-[11px]">
                <label className="block">
                    <span className="text-[var(--alu-dim)]">{t12(language, 'Vary input', 'Değişen girdi')}</span>
                    <select className={`${field} mt-0.5 w-full`} value={paramKey} onChange={(e) => choose(e.target.value, 'param')}>
                        <option value="">—</option>
                        {params.map((p) => <option key={p.value} value={p.value}>{p.label} [{p.unit}]</option>)}
                    </select>
                </label>
                <div className="flex items-center gap-1.5">
                    <input className={`${field} w-[72px]`} value={data.from ?? ''} onChange={(e) => set({ from: Number(e.target.value) })} aria-label="from" />
                    <span className="text-[var(--muted)]">…</span>
                    <input className={`${field} w-[72px]`} value={data.to ?? ''} onChange={(e) => set({ to: Number(e.target.value) })} aria-label="to" />
                    <span className="font-mono text-[10px] text-[var(--muted)]">{pOpt?.unit}</span>
                    <input className={`${field} ml-auto w-[44px]`} value={data.steps ?? 21} onChange={(e) => set({ steps: Math.max(2, Math.min(200, Number(e.target.value) || 2)) })} title={t12(language, 'Steps', 'Adım')} aria-label="steps" />
                </div>
                <label className="block">
                    <span className="text-[var(--alu-dim)]">{t12(language, 'Watch output', 'İzlenen çıktı')}</span>
                    <select className={`${field} mt-0.5 w-full`} value={outputKey} onChange={(e) => choose(e.target.value, 'output')}>
                        <option value="">—</option>
                        {outputs.map((p) => <option key={p.value} value={p.value}>{p.label} [{p.unit}]</option>)}
                    </select>
                </label>
                <div className="flex items-center gap-1.5">
                    <button type="button" disabled={!ready} onClick={() => doSweep()} className="nodrag flex items-center gap-1 rounded-[var(--radius-s)] bg-[var(--cyan)] px-2 py-1 text-[11px] font-semibold text-[var(--accent-ink)] disabled:opacity-40">
                        <Play size={11} /> {t12(language, 'Sweep', 'Tara')}
                    </button>
                    <span className="ml-auto text-[var(--alu-dim)]">{t12(language, 'Target', 'Hedef')}</span>
                    <input className={`${field} w-[60px]`} value={data.target ?? ''} onChange={(e) => set({ target: Number(e.target.value) })} aria-label="target" />
                    <button type="button" disabled={!ready || !Number.isFinite(Number(data.target))} onClick={doSeek} className="nodrag flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line-strong)] px-2 py-1 text-[11px] text-[var(--ink)] hover:bg-[var(--hover)] disabled:opacity-40" title={t12(language, 'Find the input value that reaches the target', 'Hedefe ulaşan girdi değerini bul')}>
                        <Target size={11} /> {t12(language, 'Seek', 'Bul')}
                    </button>
                </div>
                {sweep && <div className="rounded-[var(--radius-s)] border border-[var(--line-faint)] bg-[var(--bg-1)] p-1"><Chart sweep={sweep} target={seek ? Number(data.target) : undefined} xUnit={pOpt?.unit ?? ''} yUnit={oOpt?.unit ?? ''} /></div>}
                {sweep && <div className="font-mono text-[10px] text-[var(--muted)]">{sweep.validCount}/{sweep.points.length} {t12(language, 'points computed', 'nokta hesaplandı')}</div>}
                {seek && (
                    <div className="flex items-center gap-2 rounded-[var(--radius-s)] border px-2 py-1 text-[11px]" style={{ borderColor: seek.ok ? 'var(--ok)' : 'var(--warn)', background: seek.ok ? 'var(--ok-soft)' : 'var(--warn-soft)' }}>
                        {seek.ok ? <Check size={12} className="text-[var(--ok)]" /> : <X size={12} className="text-[var(--warn)]" />}
                        <span className="min-w-0 flex-1 font-mono">
                            {seek.ok ? `${formatValue(seek.x)} ${pOpt?.unit ?? ''} → ${formatValue(seek.y)} ${oOpt?.unit ?? ''}` : seek.reason}
                        </span>
                        {seek.ok && (
                            <button type="button" onClick={applySeek} className="nodrag rounded-[var(--radius-s)] bg-[var(--ok)] px-1.5 py-0.5 text-[10px] font-semibold text-[var(--accent-ink)]">
                                {t12(language, 'Apply', 'Uygula')}
                            </button>
                        )}
                    </div>
                )}
            </div>
        </div>
    );
};

export default memo(WhatIfNode);
