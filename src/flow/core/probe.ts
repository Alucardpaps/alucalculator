/**
 * AluCAD OS — wire / port probe
 *
 * Reads the value that travels along a wire (or arrives at a wired input) from
 * the last execution results stored on the nodes. Pure; no recomputation.
 *
 * Layer: flow/core. No React, no DOM, no UI store.
 */

import type { EngineeringNodeSchema, EngineeringPortType, FlowGraphEdge, FlowGraphNode, NodeRunStatus } from '@/flow/types/core';
import { PORT_UNITS, findPort } from './ports';
import { formatValue } from './nodeInsight';

export interface ProbeReading {
    edgeId: string;
    sourceNodeId: string;
    sourceTitle: string;
    sourcePort: string;
    targetNodeId: string;
    targetTitle: string;
    targetPort: string;
    type: EngineeringPortType | 'unknown';
    unit: string;
    value: unknown;
    /** Display string ('—' when the source has no value yet). */
    formatted: string;
    sourceStatus?: NodeRunStatus;
    /** Source node validate+compute time of the last run (ms); undefined when cached. */
    sourceTimeMs?: number;
}

interface ProbeNodeData {
    schemaId?: string;
    title?: string;
    outputs?: Record<string, unknown>;
    executionStatus?: NodeRunStatus;
    executionTimeMs?: number;
}

const dataOf = (n: FlowGraphNode | undefined): ProbeNodeData => (n?.data ?? {}) as ProbeNodeData;

export function probeEdge(
    edge: FlowGraphEdge,
    nodes: FlowGraphNode[],
    registry: Map<string, EngineeringNodeSchema>
): ProbeReading | null {
    const src = nodes.find((n) => n.id === edge.source);
    const tgt = nodes.find((n) => n.id === edge.target);
    if (!src || !tgt) return null;
    const sd = dataOf(src);
    const td = dataOf(tgt);
    const srcSchema = registry.get(sd.schemaId ?? '');
    const tgtSchema = registry.get(td.schemaId ?? '');
    const port = findPort(srcSchema, edge.sourceHandle, 'output');
    const sourcePort = edge.sourceHandle ?? '';
    const value = sd.outputs?.[sourcePort];
    const type: ProbeReading['type'] = port?.type ?? 'unknown';
    const failed = sd.executionStatus === 'error' || sd.executionStatus === 'blocked';
    return {
        edgeId: edge.id,
        sourceNodeId: src.id,
        sourceTitle: sd.title || srcSchema?.title || src.id,
        sourcePort: port?.label ?? sourcePort,
        targetNodeId: tgt.id,
        targetTitle: td.title || tgtSchema?.title || tgt.id,
        targetPort: findPort(tgtSchema, edge.targetHandle, 'input')?.label ?? (edge.targetHandle ?? ''),
        type,
        unit: type === 'unknown' || type === 'string' ? '' : PORT_UNITS[type] ?? '',
        value: failed ? undefined : value,
        formatted: failed ? '—' : formatValue(value),
        sourceStatus: sd.executionStatus,
        sourceTimeMs: typeof sd.executionTimeMs === 'number' ? sd.executionTimeMs : undefined,
    };
}

/** Reading for a wired input port, or null when the port has no incoming wire. */
export function probeInputPort(
    nodeId: string,
    portId: string,
    nodes: FlowGraphNode[],
    edges: FlowGraphEdge[],
    registry: Map<string, EngineeringNodeSchema>
): ProbeReading | null {
    const edge = edges.find((e) => e.target === nodeId && e.targetHandle === portId);
    return edge ? probeEdge(edge, nodes, registry) : null;
}

/** Compact compute-time label: '0.04 ms', '12 ms', or 'cached'. */
export function formatComputeTime(ms: number | undefined, status?: NodeRunStatus): string {
    if (status === 'cached' || ms === undefined) return status === 'cached' ? 'cached' : '';
    if (ms < 0.01) return '<0.01 ms';
    if (ms < 10) return `${ms.toFixed(2)} ms`;
    return `${Math.round(ms)} ms`;
}
