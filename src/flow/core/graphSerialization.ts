/**
 * Flow graph file format (.aluflow v2) and URL-hash share codec.
 *
 * - Runtime state (outputs, statuses, selection, measured sizes) is stripped so a
 *   file is a pure description of the calculation: the receiver recomputes it.
 * - v1 files (the old `exportProjectJson` shape) are accepted on import.
 * - Share links are raw-deflate + base64url in `#flow=…` — fits a static site, no server.
 *   Inflation is bounded (zip-bomb guard).
 *
 * Layer: flow/core (no UI, no DOM).
 */

import { deflate, Inflate } from 'pako';
import { fromBase64Url, toBase64Url } from '@/share/codec';
import { NODE_DATA_META_KEYS } from '../types/core';

export const ALUFLOW_FORMAT = 'aluflow';
export const ALUFLOW_VERSION = 2;
export const SHARE_HASH_KEY = 'flow';
/** Max compressed payload in a share link (chars of base64url ≈ bytes·4/3). */
export const SHARE_MAX_COMPRESSED_BYTES = 24 * 1024;
const SHARE_MAX_INFLATED_BYTES = 512 * 1024;

export interface SerializedNode {
    id: string;
    type: string;
    position: { x: number; y: number };
    data: Record<string, unknown>;
    parentNode?: string;
    style?: Record<string, unknown>;
}

export interface SerializedEdge {
    id: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
}

export interface AluFlowFile {
    format: typeof ALUFLOW_FORMAT;
    version: number;
    name: string;
    savedAt: number;
    nodes: SerializedNode[];
    edges: SerializedEdge[];
}

/** Keys that are runtime-only and never persisted (engineering nodes). */
const RUNTIME_KEYS = new Set(['outputs', 'executionStatus', 'executionErrors', 'executionWarnings', 'executionTimeMs', 'cached']);
/** UI-only keys kept from NODE_DATA_META_KEYS (they affect layout, not results). */
const KEEP_META = new Set(['schemaId', 'type', 'nodeVersion', 'collapsed', 'title']);

function round(v: number): number {
    return Math.round(v * 100) / 100;
}

export function stripNodeData(data: Record<string, unknown> | undefined): Record<string, unknown> {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data ?? {})) {
        if (RUNTIME_KEYS.has(k)) continue;
        if (NODE_DATA_META_KEYS.has(k) && !KEEP_META.has(k)) continue;
        if (v === undefined || typeof v === 'function') continue;
        out[k] = v;
    }
    // Legacy calculator nodes embed their whole schema — re-resolved from schemaId on load.
    if (out.type === 'calculator') delete out.schema;
    return out;
}

interface LooseNode {
    id: string;
    type?: string;
    position?: { x: number; y: number };
    data?: Record<string, unknown>;
    parentNode?: string;
    style?: Record<string, unknown>;
}
interface LooseEdge {
    id?: string;
    source: string;
    target: string;
    sourceHandle?: string | null;
    targetHandle?: string | null;
}

export function serializeGraph(nodes: LooseNode[], edges: LooseEdge[], name = 'AluCalc Flow'): AluFlowFile {
    return {
        format: ALUFLOW_FORMAT,
        version: ALUFLOW_VERSION,
        name,
        savedAt: Date.now(),
        nodes: nodes.map((n) => {
            const s: SerializedNode = {
                id: n.id,
                type: n.type ?? 'engineering',
                position: { x: round(n.position?.x ?? 0), y: round(n.position?.y ?? 0) },
                data: stripNodeData(n.data),
            };
            if (n.parentNode) s.parentNode = n.parentNode;
            if (n.style && (n.type === 'group')) s.style = n.style;
            return s;
        }),
        edges: edges.map((e) => ({
            id: e.id ?? `edge-${e.source}-${e.sourceHandle ?? ''}-${e.target}-${e.targetHandle ?? ''}`,
            source: e.source,
            target: e.target,
            sourceHandle: e.sourceHandle ?? null,
            targetHandle: e.targetHandle ?? null,
        })),
    };
}

export type ParseResult = { ok: true; file: AluFlowFile } | { ok: false; error: string };

/** Parses v2 files and legacy v1 exports; validates structure and edge endpoints. */
export function parseGraph(input: string | unknown): ParseResult {
    let raw: unknown = input;
    if (typeof input === 'string') {
        try {
            raw = JSON.parse(input);
        } catch {
            return { ok: false, error: 'Not valid JSON.' };
        }
    }
    if (!raw || typeof raw !== 'object') return { ok: false, error: 'Empty file.' };
    const obj = raw as Record<string, unknown>;
    if (!Array.isArray(obj.nodes)) return { ok: false, error: 'Missing "nodes" array.' };
    const version = typeof obj.version === 'number' ? obj.version : 1;
    if (version > ALUFLOW_VERSION) return { ok: false, error: `File version ${version} is newer than this app (${ALUFLOW_VERSION}).` };

    const nodes: SerializedNode[] = [];
    const ids = new Set<string>();
    for (const n of obj.nodes as LooseNode[]) {
        if (!n || typeof n.id !== 'string' || ids.has(n.id)) return { ok: false, error: 'Node without a unique id.' };
        ids.add(n.id);
        nodes.push({
            id: n.id,
            type: typeof n.type === 'string' ? n.type : 'engineering',
            position: {
                x: Number.isFinite(n.position?.x) ? (n.position as { x: number }).x : 0,
                y: Number.isFinite(n.position?.y) ? (n.position as { y: number }).y : 0,
            },
            data: stripNodeData(n.data),
            ...(n.parentNode ? { parentNode: n.parentNode } : {}),
            ...(n.style && n.type === 'group' ? { style: n.style } : {}),
        });
    }
    const edges: SerializedEdge[] = [];
    for (const e of (Array.isArray(obj.edges) ? obj.edges : []) as LooseEdge[]) {
        if (!e || !ids.has(e.source) || !ids.has(e.target)) continue; // drop dangling edges
        edges.push({
            id: typeof e.id === 'string' ? e.id : `edge-${e.source}-${e.sourceHandle ?? ''}-${e.target}-${e.targetHandle ?? ''}`,
            source: e.source,
            target: e.target,
            sourceHandle: e.sourceHandle ?? null,
            targetHandle: e.targetHandle ?? null,
        });
    }
    return {
        ok: true,
        file: {
            format: ALUFLOW_FORMAT,
            version: ALUFLOW_VERSION,
            name: typeof obj.name === 'string' ? obj.name : 'Imported flow',
            savedAt: typeof obj.savedAt === 'number' ? obj.savedAt : typeof obj.exportedAt === 'number' ? obj.exportedAt : Date.now(),
            nodes,
            edges,
        },
    };
}

/** Encodes a file for `#flow=<payload>`. Returns null when it is too large for a link. */
export function encodeShareHash(file: AluFlowFile): string | null {
    const bytes = deflate(JSON.stringify(file), { raw: true, level: 9 });
    if (bytes.byteLength > SHARE_MAX_COMPRESSED_BYTES) return null;
    return toBase64Url(bytes);
}

export function decodeShareHash(payload: string): ParseResult {
    let bytes: Uint8Array;
    try {
        bytes = fromBase64Url(payload);
    } catch {
        return { ok: false, error: 'Share link is corrupted.' };
    }
    if (bytes.byteLength > SHARE_MAX_COMPRESSED_BYTES) return { ok: false, error: 'Share link is too large.' };
    const chunks: Uint8Array[] = [];
    let total = 0;
    let aborted = false;
    const inflator = new Inflate({ raw: true });
    inflator.onData = (chunk: Uint8Array) => {
        total += chunk.byteLength;
        if (total > SHARE_MAX_INFLATED_BYTES) {
            aborted = true;
            return;
        }
        chunks.push(chunk);
    };
    inflator.push(bytes, true);
    if (aborted) return { ok: false, error: 'Share link expands beyond the size limit.' };
    if (inflator.err) return { ok: false, error: 'Share link could not be decompressed.' };
    const merged = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) {
        merged.set(c, off);
        off += c.byteLength;
    }
    return parseGraph(new TextDecoder().decode(merged));
}

/** Reads `#flow=…` from a location hash string. */
export function readShareHash(hash: string): string | null {
    const h = hash.startsWith('#') ? hash.slice(1) : hash;
    for (const part of h.split('&')) {
        const [k, v] = part.split('=');
        if (k === SHARE_HASH_KEY && v) return v;
    }
    return null;
}
