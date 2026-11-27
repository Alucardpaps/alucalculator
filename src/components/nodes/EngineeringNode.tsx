import React, { memo, useMemo } from 'react';
import { Handle, Position, NodeProps } from 'reactflow';
import { ChevronDown, ChevronRight, Eye, EyeOff, ExternalLink, Box, Download, AlertTriangle, Loader2 } from 'lucide-react';
import { getSchema, NODE_REGISTRY } from '@/flow/nodes/Registry';
import { probeEdge, formatComputeTime } from '@/flow/core/probe';
import { describePort, PORT_UNITS, arePortsCompatible } from '@/flow/core/ports';
import { portColor } from '@/flow/core/portCompat';
import { evaluateCheck, keyOutputPort, formatValue } from '@/flow/core/nodeInsight';
import { useFlowStore } from '@/store/flowStore';
import type { EngineeringNodeData } from '@/store/flowStore';
import type { EngineeringPortType, PortDefinition } from '@/flow/types/core';
import { getModuleLinkInfo } from '@/flow/core/moduleLinks';
import { NodeVisualizerPreview } from '@/components/flow/NodeVisualizerPreview';
import '@/components/flow/flowHost';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

/** Outputs that carry files / payloads: kept as handles, hidden from the value list. */
const PAYLOAD_TYPES = new Set<EngineeringPortType>(['dxf_file', 'pdf_file', 'step_file', 'svg_geometry', 'three_geometry', 'gear_geometry', 'json', 'validation_report', 'section_profile', 'stress_result']);

const CATEGORY_TONE: Record<string, string> = {
    input: 'var(--warn)',
    mechanical: 'var(--cyan)',
    validation: 'var(--ok)',
    export: 'var(--std)',
    geometry: 'color-mix(in oklab, var(--cyan) 55%, var(--alu))',
    physics: 'color-mix(in oklab, var(--cyan) 50%, var(--ok))',
    material: 'var(--std)',
    chemical: 'color-mix(in oklab, var(--bad) 45%, var(--std))',
    utility: 'var(--alu-dim)',
    visualizer: 'var(--std)',
};

const CHECK_TONE = { pass: 'var(--ok)', warn: 'var(--warn)', fail: 'var(--bad)' } as const;
const TIER_LABEL = { normative: 'N', scientific: 'S', heuristic: 'H' } as const;

/** Stable key of this node's connected handles → avoids re-rendering on unrelated edge changes. */
function useConnectedHandles(id: string): Set<string> {
    const key = useFlowStore((s) => {
        let k = '';
        for (const e of s.edges) {
            if (e.target === id) k += `t:${e.targetHandle}|`;
            if (e.source === id) k += `s:${e.sourceHandle}|`;
        }
        return k;
    });
    return useMemo(() => new Set(key.split('|').filter(Boolean)), [key]);
}

/**
 * Probe for wired inputs: the value arriving on each wired input port, as a
 * stable string key so the node re-renders only when those values change.
 */
function useWiredInputValues(id: string): Record<string, { text: string; from: string }> {
    const key = useFlowStore((s) => {
        const out: Record<string, { text: string; from: string }> = {};
        for (const e of s.edges) {
            if (e.target !== id || !e.targetHandle) continue;
            const r = probeEdge(e, s.nodes, NODE_REGISTRY);
            if (r) out[e.targetHandle] = { text: r.unit ? `${r.formatted} ${r.unit}` : r.formatted, from: `${r.sourceTitle}.${r.sourcePort}` };
        }
        return JSON.stringify(out);
    });
    return useMemo(() => JSON.parse(key) as Record<string, { text: string; from: string }>, [key]);
}

function PortHandle({ port, kind, connected, hint }: { port: PortDefinition; kind: 'target' | 'source'; connected: boolean; hint: 'match' | 'dim' | null }) {
    const color = portColor(port.type);
    return (
        <Handle
            type={kind}
            position={kind === 'target' ? Position.Left : Position.Right}
            id={port.id}
            title={describePort(port)}
            className={`flow-port ${hint === 'match' ? 'flow-port-match' : ''} ${hint === 'dim' ? 'flow-port-dim' : ''}`}
            style={{
                width: 10,
                height: 10,
                borderRadius: 3,
                border: `2px solid ${color}`,
                background: connected ? color : 'var(--bg-2)',
                [kind === 'target' ? 'left' : 'right']: -6,
            }}
        />
    );
}

const EngineeringNode = ({ data, id, selected }: NodeProps<EngineeringNodeData>) => {
    const schema = getSchema(data.schemaId);
    const language = useI18nStore((s) => s.language);
    const updateNodeData = useFlowStore((s) => s.updateNodeData);
    const connecting = useFlowStore((s) => s.connecting);
    const connected = useConnectedHandles(id);
    const wiredValues = useWiredInputValues(id);

    const outputs = data.outputs ?? {};
    const errors = data.executionErrors ?? [];
    const warnings = data.executionWarnings ?? [];
    const collapsed = Boolean(data.collapsed);
    const showPreview = Boolean((data as { showPreview?: boolean }).showPreview);
    const raw = data as unknown as Record<string, unknown>;

    const keyPort = useMemo(() => (schema ? keyOutputPort(schema) : undefined), [schema]);
    const check = useMemo(() => (schema ? evaluateCheck(schema, raw, outputs) : null), [schema, raw, outputs]);
    const linkInfo = useMemo(() => getModuleLinkInfo(data.schemaId, data, outputs), [data, outputs]);

    if (!schema) {
        return (
            <div className="w-64 rounded-[var(--radius-l)] border border-[var(--bad)] bg-[var(--bad-soft)] p-3 text-center">
                <AlertTriangle size={16} className="mx-auto mb-1 text-[var(--bad)]" />
                <div className="text-xs font-semibold text-[var(--bad)]">{t12(language, 'Unknown node type', 'Bilinmeyen düğüm tipi')}</div>
                <div className="font-mono text-[10px] text-[var(--alu-dim)]">{data.schemaId || '—'}</div>
            </div>
        );
    }

    const status = data.executionStatus;
    const hasError = errors.length > 0 || status === 'error';
    const state: 'error' | 'blocked' | 'warn' | 'ok' | 'idle' =
        status === 'blocked' ? 'blocked' : hasError ? 'error' : warnings.length > 0 ? 'warn' : status === 'computed' || status === 'cached' ? 'ok' : 'idle';
    const stateText = {
        error: t12(language, 'Error', 'Hata'),
        blocked: t12(language, 'Blocked', 'Engelli'),
        warn: t12(language, 'Warning', 'Uyarı'),
        ok: t12(language, 'Valid', 'Geçerli'),
        idle: t12(language, 'Not computed', 'Hesaplanmadı'),
    }[state];
    const computeTime = formatComputeTime(data.executionTimeMs, status);
    const stateColor = { error: 'var(--bad)', blocked: 'var(--warn)', warn: 'var(--warn)', ok: 'var(--ok)', idle: 'var(--muted)' }[state];
    const tone = CATEGORY_TONE[schema.category] ?? 'var(--alu-dim)';
    const borderColor = check?.state === 'fail' || state === 'error' ? 'var(--bad)' : selected ? 'var(--cyan)' : check?.state === 'warn' || state === 'blocked' ? 'var(--warn)' : 'var(--line)';

    // Compatibility hint while dragging a wire.
    const hintFor = (port: PortDefinition, kind: 'target' | 'source'): 'match' | 'dim' | null => {
        if (!connecting?.portType || connecting.nodeId === id) return null;
        const wantKind = connecting.handleType === 'source' ? 'target' : 'source';
        if (kind !== wantKind) return 'dim';
        const ok = kind === 'target'
            ? arePortsCompatible(connecting.portType as EngineeringPortType, port.type)
            : arePortsCompatible(port.type, connecting.portType as EngineeringPortType);
        return ok ? 'match' : 'dim';
    };

    const setInput = (key: string, value: string, port: PortDefinition) => {
        if (port.type === 'string' || port.type === 'material_id' || port.type === 'chemical_formula' || port.type === 'json') {
            updateNodeData(id, { [key]: value } as Partial<EngineeringNodeData>);
            return;
        }
        if (value === '') {
            updateNodeData(id, { [key]: '' } as Partial<EngineeringNodeData>);
            return;
        }
        const num = Number(value.replace(',', '.'));
        updateNodeData(id, { [key]: Number.isFinite(num) ? num : value } as Partial<EngineeringNodeData>);
    };

    const valueOutputs = schema.outputs.filter((o) => !PAYLOAD_TYPES.has(o.type));
    const payloadOutputs = schema.outputs.filter((o) => PAYLOAD_TYPES.has(o.type));
    const keyValue = keyPort ? outputs[keyPort.id] : undefined;
    const checkTone = check ? CHECK_TONE[check.state] : 'var(--ink)';
    // The key band is coloured only when the check judges the key output itself.
    const checkOnKey = Boolean(check && keyPort && check.outputId === keyPort.id);
    const keyTone = checkOnKey ? checkTone : 'var(--ink)';
    const checkLabel = check ? schema.outputs.find((o) => o.id === check.outputId)?.label ?? check.outputId : '';
    const verdict = check ? (check.state === 'pass' ? t12(language, 'PASS', 'GEÇER') : check.state === 'warn' ? t12(language, 'LOW', 'SINIRDA') : t12(language, 'FAIL', 'KALIR')) : '';

    return (
        <div
            className="flow-node w-[300px] rounded-[var(--radius-l)] border bg-[var(--bg-2)] text-[var(--ink)] shadow-[var(--shadow-1)] transition-[border-color] duration-150"
            style={{ borderColor }}
            data-state={state}
            data-check={check?.state ?? 'none'}
        >
            {/* Header */}
            <div className="flex items-center gap-2 rounded-t-[var(--radius-l)] border-b border-[var(--line)] bg-[var(--bg-1)] px-2.5 py-1.5" style={{ boxShadow: `inset 3px 0 0 ${tone}` }}>
                <button
                    type="button"
                    onClick={() => updateNodeData(id, { collapsed: !collapsed } as Partial<EngineeringNodeData>)}
                    className="rounded-[var(--radius-s)] p-0.5 text-[var(--alu-dim)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]"
                    title={collapsed ? t12(language, 'Expand', 'Genişlet') : t12(language, 'Collapse', 'Daralt')}
                >
                    {collapsed ? <ChevronRight size={13} /> : <ChevronDown size={13} />}
                </button>
                <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-semibold leading-tight" title={schema.description}>{schema.title}</div>
                    <div className="flex items-center gap-1 font-mono text-[9px] text-[var(--muted)]">
                        {schema.isoStandard && <span className="truncate text-[var(--alu-dim)]">{schema.isoStandard}</span>}
                        {schema.tier && (
                            <span
                                className="rounded-[3px] border border-[var(--line)] px-1 leading-[12px] text-[var(--alu-dim)]"
                                title={`${schema.tier} tier${schema.source ? ` — ${schema.source}` : ''}`}
                            >
                                {TIER_LABEL[schema.tier]}
                            </span>
                        )}
                    </div>
                </div>
                <span className="flex shrink-0 items-center gap-1 font-mono text-[9px]" style={{ color: stateColor }} title={errors[0] ?? warnings[0] ?? stateText}>
                    <span className="h-1.5 w-1.5 rounded-full" style={{ background: stateColor }} />
                    {stateText}
                    {computeTime && <span className="text-[var(--muted)]" data-testid="node-compute-time">· {computeTime}</span>}
                </span>
                <div className="flex shrink-0 items-center gap-0.5">
                    <button
                        type="button"
                        onClick={(e) => {
                            e.stopPropagation();
                            updateNodeData(id, { showPreview: !showPreview } as Partial<EngineeringNodeData>);
                        }}
                        className="rounded-[var(--radius-s)] p-1 text-[var(--alu-dim)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                        title={showPreview ? t12(language, 'Hide live sketch', 'Canlı şemayı gizle') : t12(language, 'Show live sketch', 'Canlı şemayı göster')}
                    >
                        {showPreview ? <Eye size={11} /> : <EyeOff size={11} />}
                    </button>
                    {linkInfo?.info.supports3DStudio && (
                        <button
                            type="button"
                            onClick={(e) => {
                                e.stopPropagation();
                                const res = linkInfo.info.executeExport3D?.(data, outputs);
                                if (res?.message) useFlowStore.getState().notify('info', res.message);
                            }}
                            className="rounded-[var(--radius-s)] p-1 text-[var(--alu-dim)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                            title={t12(language, 'Send to 3D Studio', "3D Stüdyo'ya gönder")}
                        >
                            <Box size={11} />
                        </button>
                    )}
                    {linkInfo && (
                        <a
                            href={linkInfo.href}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={(e) => e.stopPropagation()}
                            className="rounded-[var(--radius-s)] p-1 text-[var(--alu-dim)] hover:bg-[var(--hover)] hover:text-[var(--ink)]"
                            title={t12(language, 'Open in the full calculator', 'Tam hesaplayıcıda aç')}
                        >
                            <ExternalLink size={11} />
                        </a>
                    )}
                </div>
            </div>

            {/* Key result */}
            {keyPort && (
                <div className="flex items-baseline justify-between gap-2 border-b border-[var(--line-faint)] px-3 py-1.5" style={checkOnKey ? { background: `color-mix(in oklab, ${keyTone} 12%, transparent)` } : undefined}>
                    <span className="truncate text-[10px] text-[var(--alu-dim)]">{keyPort.label}</span>
                    <span className="flex items-baseline gap-1 font-mono tabular-nums">
                        {state === 'idle' && status === undefined ? (
                            <Loader2 size={12} className="animate-spin text-[var(--muted)]" />
                        ) : (
                            <span className="text-[17px] font-semibold leading-none" style={{ color: hasError ? 'var(--muted)' : keyTone }}>
                                {hasError ? '—' : formatValue(keyValue)}
                            </span>
                        )}
                        <span className="text-[10px] text-[var(--muted)]">{PORT_UNITS[keyPort.type]}</span>
                        {checkOnKey && check && !hasError && (
                            <span className="ml-1 rounded-[3px] px-1 text-[9px] font-semibold text-[var(--accent-ink)]" style={{ background: checkTone }} title={`${checkLabel} — limit ${check.limit}`}>
                                {verdict}
                            </span>
                        )}
                    </span>
                </div>
            )}
            {check && !checkOnKey && !hasError && (
                <div className="flex items-center justify-between gap-2 border-b border-[var(--line-faint)] px-3 py-1 text-[10px]" style={{ background: `color-mix(in oklab, ${checkTone} 12%, transparent)` }}>
                    <span className="truncate text-[var(--alu-dim)]">{checkLabel}</span>
                    <span className="flex items-center gap-1 font-mono tabular-nums">
                        <span style={{ color: checkTone }}>{formatValue(check.value)}</span>
                        <span className="text-[var(--muted)]">/ {check.limit}</span>
                        <span className="rounded-[3px] px-1 text-[9px] font-semibold text-[var(--accent-ink)]" style={{ background: checkTone }}>{verdict}</span>
                    </span>
                </div>
            )}

            {collapsed ? (
                // Keep handles mounted (edges need them) but out of the way.
                <div className="relative h-0">
                    {schema.inputs.map((p) => (
                        <div key={p.id} className="absolute left-0 top-[-24px] opacity-0"><PortHandle port={p} kind="target" connected={connected.has(`t:${p.id}`)} hint={null} /></div>
                    ))}
                    {schema.outputs.map((p) => (
                        <div key={p.id} className="absolute right-0 top-[-24px] opacity-0"><PortHandle port={p} kind="source" connected={connected.has(`s:${p.id}`)} hint={null} /></div>
                    ))}
                </div>
            ) : (
                <div className="py-1">
                    {showPreview && (
                        <div className="px-2 pb-1">
                            <NodeVisualizerPreview schemaId={data.schemaId} inputs={data} outputs={outputs} mode="compact" />
                        </div>
                    )}

                    {schema.inputs.map((p) => {
                        const isWired = connected.has(`t:${p.id}`);
                        const value = raw[p.id] ?? '';
                        const n = typeof value === 'number' ? value : Number(value);
                        const outOfRange = !isWired && value !== '' && Number.isFinite(n) && ((p.min !== undefined && n < p.min) || (p.max !== undefined && n > p.max));
                        const range = p.min !== undefined || p.max !== undefined ? ` [${p.min ?? '−∞'} … ${p.max ?? '∞'}]` : '';
                        return (
                            <div key={p.id} className="relative flex h-[24px] items-center gap-2 px-3" title={`${describePort(p)}${range}${p.hint ? `\n${p.hint}` : ''}`}>
                                <PortHandle port={p} kind="target" connected={isWired} hint={hintFor(p, 'target')} />
                                <span className="min-w-0 flex-1 truncate text-[10.5px] text-[var(--alu)]">{p.label}</span>
                                {isWired ? (
                                    <span
                                        className="max-w-[110px] truncate font-mono text-[10px] tabular-nums text-[var(--cyan)]"
                                        title={wiredValues[p.id] ? `${t12(language, 'from', 'kaynak')} ${wiredValues[p.id].from}` : undefined}
                                        data-probe-port={p.id}
                                    >
                                        {wiredValues[p.id]?.text ?? t12(language, 'linked', 'bağlı')}
                                    </span>
                                ) : p.options ? (
                                    <select
                                        className="nodrag h-[19px] max-w-[110px] rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-1 font-mono text-[10px] text-[var(--ink)] outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                                        value={String(value)}
                                        onChange={(e) => setInput(p.id, e.target.value, p)}
                                    >
                                        {!p.options.includes(String(value)) && <option value={String(value)}>{String(value) || '—'}</option>}
                                        {p.options.map((o) => <option key={o} value={o}>{o}</option>)}
                                    </select>
                                ) : (
                                    <input
                                        type="text"
                                        inputMode={p.type === 'string' ? 'text' : 'decimal'}
                                        className="nodrag h-[19px] w-[78px] rounded-[var(--radius-s)] border bg-[var(--bg-3)] px-1.5 text-right font-mono text-[10.5px] tabular-nums text-[var(--ink)] outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                                        style={{ borderColor: outOfRange ? 'var(--bad)' : 'var(--line)' }}
                                        value={String(value)}
                                        placeholder={p.defaultValue !== undefined ? String(p.defaultValue) : ''}
                                        onChange={(e) => setInput(p.id, e.target.value, p)}
                                        aria-invalid={outOfRange || undefined}
                                    />
                                )}
                                <span className="w-[34px] shrink-0 truncate font-mono text-[9px] text-[var(--muted)]">{p.type === 'string' ? '' : PORT_UNITS[p.type]}</span>
                            </div>
                        );
                    })}

                    {schema.inputs.length > 0 && valueOutputs.length > 0 && <div className="mx-3 my-1 h-px bg-[var(--line-faint)]" />}

                    {valueOutputs.map((p) => (
                        <div key={p.id} className="relative flex h-[22px] items-center justify-end gap-2 px-3" title={describePort(p)}>
                            <span className="min-w-0 flex-1 truncate text-right text-[10.5px] text-[var(--alu-dim)]">{p.label}</span>
                            <span className={`font-mono text-[11px] tabular-nums ${p.id === keyPort?.id ? 'font-semibold' : ''}`} style={{ color: p.id === check?.outputId ? keyTone : 'var(--ink)' }}>
                                {hasError ? '—' : formatValue(outputs[p.id])}
                            </span>
                            <span className="w-[34px] shrink-0 truncate font-mono text-[9px] text-[var(--muted)]">{p.type === 'string' ? '' : PORT_UNITS[p.type]}</span>
                            <PortHandle port={p} kind="source" connected={connected.has(`s:${p.id}`)} hint={hintFor(p, 'source')} />
                        </div>
                    ))}

                    {payloadOutputs.length > 0 && (
                        <div className="relative mt-1 flex flex-wrap justify-end gap-1 px-3 pb-1">
                            {payloadOutputs.map((p) => {
                                const v = outputs[p.id];
                                const isDxf = p.type === 'dxf_file' && typeof v === 'string' && v.includes('SECTION');
                                return (
                                    <span key={p.id} className="relative flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] py-0.5 pl-1.5 pr-3 font-mono text-[9px] text-[var(--alu-dim)]" title={describePort(p)}>
                                        {isDxf ? (
                                            <button
                                                type="button"
                                                className="nodrag flex items-center gap-1 hover:text-[var(--ink)]"
                                                onClick={(e) => {
                                                    e.stopPropagation();
                                                    const url = URL.createObjectURL(new Blob([v as string], { type: 'application/dxf' }));
                                                    const a = document.createElement('a');
                                                    a.href = url;
                                                    a.download = `${schema.id}-${id}.dxf`;
                                                    a.click();
                                                    URL.revokeObjectURL(url);
                                                }}
                                            >
                                                <Download size={9} /> DXF
                                            </button>
                                        ) : (
                                            p.label
                                        )}
                                        <PortHandle port={p} kind="source" connected={connected.has(`s:${p.id}`)} hint={hintFor(p, 'source')} />
                                    </span>
                                );
                            })}
                        </div>
                    )}
                </div>
            )}

            {(errors.length > 0 || warnings.length > 0) && (
                <div className="rounded-b-[var(--radius-l)] border-t border-[var(--line-faint)] px-3 py-1.5 text-[10px] leading-snug" style={{ color: errors.length ? 'var(--bad)' : 'var(--warn)', background: errors.length ? 'var(--bad-soft)' : 'var(--warn-soft)' }}>
                    {errors[0] ?? warnings[0]}
                    {errors.length + warnings.length > 1 && <span className="text-[var(--muted)]"> (+{errors.length + warnings.length - 1})</span>}
                </div>
            )}
        </div>
    );
};

export default memo(EngineeringNode);
