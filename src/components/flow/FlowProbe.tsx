'use client';

import React, { useMemo } from 'react';
import { useFlowStore } from '@/store/flowStore';
import { NODE_REGISTRY } from '@/flow/nodes/Registry';
import { probeEdge, formatComputeTime } from '@/flow/core/probe';
import { t12 } from '@/locales/t12';
import type { Language } from '@/store/i18nStore';

export interface ProbeTarget {
    edgeId: string;
    x: number;
    y: number;
}

/**
 * Hover card for a wire: value + unit travelling on it, the semantic port type,
 * and the source node's last compute time. Reads stored results only.
 */
export function FlowProbe({ target, language }: { target: ProbeTarget | null; language: Language }) {
    const nodes = useFlowStore((s) => s.nodes);
    const edges = useFlowStore((s) => s.edges);
    const reading = useMemo(() => {
        if (!target) return null;
        const edge = edges.find((e) => e.id === target.edgeId);
        return edge ? probeEdge(edge, nodes, NODE_REGISTRY) : null;
    }, [target, nodes, edges]);

    if (!target || !reading) return null;
    const time = formatComputeTime(reading.sourceTimeMs, reading.sourceStatus);

    return (
        <div
            role="tooltip"
            data-testid="flow-probe"
            className="pointer-events-none fixed z-50 min-w-[180px] max-w-[280px] rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-2.5 py-2 shadow-lg"
            style={{ left: target.x + 14, top: target.y + 14 }}
        >
            <div className="flex items-baseline gap-1.5">
                <span className="font-mono text-[15px] font-semibold tabular-nums text-[var(--ink)]">{reading.formatted}</span>
                {reading.unit && <span className="font-mono text-[11px] text-[var(--cyan)]">{reading.unit}</span>}
            </div>
            <div className="mt-0.5 font-mono text-[9.5px] text-[var(--muted)]">{reading.type}</div>
            <div className="mt-1.5 truncate text-[10.5px] text-[var(--alu-dim)]">
                {reading.sourceTitle}.<span className="text-[var(--alu)]">{reading.sourcePort}</span>
                {' → '}
                {reading.targetTitle}.<span className="text-[var(--alu)]">{reading.targetPort}</span>
            </div>
            {time && (
                <div className="mt-1 font-mono text-[9.5px] text-[var(--muted)]">
                    {t12(language, 'Source compute', 'Kaynak hesap')}: {time}
                </div>
            )}
        </div>
    );
}
