/**
 * Browser-local storage for named flow saves and reusable blocks (saved groups).
 * Every access is wrapped: private windows / blocked storage just return empty lists.
 */

import { parseGraph, serializeGraph, type AluFlowFile } from '@/flow/core/graphSerialization';

const SAVES_KEY = 'alucalc-flow-saves-v1';
const BLOCKS_KEY = 'alucalc-flow-blocks-v1';
const MAX_ITEMS = 40;

export interface StoredFlow {
    id: string;
    name: string;
    savedAt: number;
    nodeCount: number;
    file: AluFlowFile;
}

function read(key: string): StoredFlow[] {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return [];
        const list = JSON.parse(raw);
        if (!Array.isArray(list)) return [];
        return list.filter((x) => x && typeof x.id === 'string' && parseGraph(x.file).ok);
    } catch {
        return [];
    }
}

function write(key: string, list: StoredFlow[]): boolean {
    try {
        localStorage.setItem(key, JSON.stringify(list.slice(0, MAX_ITEMS)));
        return true;
    } catch {
        return false;
    }
}

function entry(file: AluFlowFile): StoredFlow {
    return { id: `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`, name: file.name, savedAt: Date.now(), nodeCount: file.nodes.length, file };
}

export const listSavedFlows = () => read(SAVES_KEY);
export const listBlocks = () => read(BLOCKS_KEY);

/** Saves (or overwrites by name) a flow. */
export function saveFlow(file: AluFlowFile): boolean {
    const list = read(SAVES_KEY).filter((x) => x.name !== file.name);
    return write(SAVES_KEY, [entry(file), ...list]);
}

export function deleteSavedFlow(id: string): void {
    write(SAVES_KEY, read(SAVES_KEY).filter((x) => x.id !== id));
}

export function saveBlock(name: string, nodes: Parameters<typeof serializeGraph>[0], edges: Parameters<typeof serializeGraph>[1]): boolean {
    const file = serializeGraph(nodes, edges, name);
    const list = read(BLOCKS_KEY).filter((x) => x.name !== name);
    const ok = write(BLOCKS_KEY, [entry(file), ...list]);
    if (ok && typeof window !== 'undefined') window.dispatchEvent(new Event('alucalc-flow-blocks'));
    return ok;
}

export function deleteBlock(id: string): void {
    write(BLOCKS_KEY, read(BLOCKS_KEY).filter((x) => x.id !== id));
    if (typeof window !== 'undefined') window.dispatchEvent(new Event('alucalc-flow-blocks'));
}
