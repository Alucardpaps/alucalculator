/**
 * AluCAD OS — saved-graph migrations
 *
 * Applied when a graph is loaded (file import, template, localStorage
 * rehydrate). Pure: takes nodes/edges, returns new arrays plus human-readable
 * notes for anything that could not be carried over. Never converts units —
 * an edge whose port types no longer match is dropped and reported instead.
 *
 * Layer: flow/core. No React, no DOM, no UI store.
 */

import type { EngineeringNodeSchema, FlowGraphEdge, FlowGraphNode } from '@/flow/types/core';
import { arePortsCompatible, findPort } from './ports';
import { migrateDriveGeometryData } from '@/flow/nodes/StandardLibrary/CADIntegration';

type DataMigration = (data: Record<string, unknown>) => Record<string, unknown>;

/** Per-schema data migrations. Each must be idempotent. */
const DATA_MIGRATIONS: Record<string, DataMigration> = {
    'cad-update-geometry': migrateDriveGeometryData,
};

export interface MigrationResult<N, E> {
    nodes: N[];
    edges: E[];
    notes: string[];
}

export function migrateFlowGraph<N extends FlowGraphNode, E extends FlowGraphEdge>(
    nodes: N[],
    edges: E[],
    registry: Map<string, EngineeringNodeSchema>
): MigrationResult<N, E> {
    const notes: string[] = [];
    const migratedIds = new Set<string>();

    const nextNodes = nodes.map((n) => {
        const data = n.data as Record<string, unknown> | undefined;
        const schemaId = typeof data?.schemaId === 'string' ? data.schemaId : '';
        const migrate = DATA_MIGRATIONS[schemaId];
        if (!data || !migrate) return n;
        const next = migrate(data);
        if (next === data) return n;
        migratedIds.add(n.id);
        return { ...n, data: next };
    });

    if (migratedIds.size === 0) return { nodes, edges, notes };

    const nodeMap = new Map(nextNodes.map((n) => [n.id, n]));
    const schemaOf = (id: string) => {
        const d = nodeMap.get(id)?.data as Record<string, unknown> | undefined;
        return registry.get(typeof d?.schemaId === 'string' ? d.schemaId : '');
    };

    const nextEdges = edges.filter((e) => {
        if (!migratedIds.has(e.source) && !migratedIds.has(e.target)) return true;
        const src = findPort(schemaOf(e.source), e.sourceHandle, 'output');
        const tgt = findPort(schemaOf(e.target), e.targetHandle, 'input');
        if (src && tgt && arePortsCompatible(src.type, tgt.type)) return true;
        notes.push(
            `Removed link ${e.source}.${e.sourceHandle ?? '?'} → ${e.target}.${e.targetHandle ?? '?'}: ` +
            (src && tgt ? `${src.type} no longer fits ${tgt.type} after a node update.` : 'port no longer exists after a node update.')
        );
        return false;
    });

    notes.unshift(`Updated ${migratedIds.size} node(s) to the current version.`);
    return { nodes: nextNodes, edges: nextEdges, notes };
}
