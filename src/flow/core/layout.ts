/**
 * Graph layout helpers for the canvas: layered auto-layout and align/distribute.
 *
 * Auto-layout: longest-path layering (Sugiyama step 1) + one barycentre pass to
 * reduce crossings (Sugiyama, Tagawa & Toda 1981). Heuristic tier — purely visual.
 *
 * Layer: flow/core (no UI).
 */

export interface LayoutNode {
    id: string;
    position: { x: number; y: number };
    width?: number | null;
    height?: number | null;
}

export interface LayoutEdge {
    source: string;
    target: string;
}

export interface LayoutOptions {
    columnGap?: number;
    rowGap?: number;
    defaultWidth?: number;
    defaultHeight?: number;
    origin?: { x: number; y: number };
}

export function autoLayout(nodes: LayoutNode[], edges: LayoutEdge[], opts: LayoutOptions = {}): Record<string, { x: number; y: number }> {
    const columnGap = opts.columnGap ?? 80;
    const rowGap = opts.rowGap ?? 40;
    const dw = opts.defaultWidth ?? 280;
    const dh = opts.defaultHeight ?? 160;
    const origin = opts.origin ?? { x: 0, y: 0 };
    const ids = new Set(nodes.map((n) => n.id));
    const parents = new Map<string, string[]>();
    const children = new Map<string, string[]>();
    for (const n of nodes) {
        parents.set(n.id, []);
        children.set(n.id, []);
    }
    for (const e of edges) {
        if (!ids.has(e.source) || !ids.has(e.target) || e.source === e.target) continue;
        parents.get(e.target)!.push(e.source);
        children.get(e.source)!.push(e.target);
    }

    // Longest-path layer via Kahn order; nodes in cycles fall back to layer 0.
    const indeg = new Map<string, number>();
    for (const n of nodes) indeg.set(n.id, parents.get(n.id)!.length);
    const layer = new Map<string, number>();
    const queue = nodes.filter((n) => indeg.get(n.id) === 0).map((n) => n.id);
    for (const id of queue) layer.set(id, 0);
    while (queue.length) {
        const id = queue.shift()!;
        for (const c of children.get(id)!) {
            layer.set(c, Math.max(layer.get(c) ?? 0, (layer.get(id) ?? 0) + 1));
            indeg.set(c, (indeg.get(c) ?? 1) - 1);
            if (indeg.get(c) === 0) queue.push(c);
        }
    }
    for (const n of nodes) if (!layer.has(n.id)) layer.set(n.id, 0);

    const columns: string[][] = [];
    // Keep original vertical order as the initial ordering (stable, predictable).
    const sorted = [...nodes].sort((a, b) => a.position.y - b.position.y || a.position.x - b.position.x);
    for (const n of sorted) {
        const l = layer.get(n.id)!;
        (columns[l] ??= []).push(n.id);
    }

    const indexIn = new Map<string, number>();
    columns.forEach((col) => col.forEach((id, i) => indexIn.set(id, i)));
    for (let l = 1; l < columns.length; l++) {
        const col = columns[l];
        if (!col) continue;
        const bary = new Map<string, number>();
        for (const id of col) {
            const ps = parents.get(id)!;
            bary.set(id, ps.length ? ps.reduce((s, p) => s + (indexIn.get(p) ?? 0), 0) / ps.length : indexIn.get(id)!);
        }
        col.sort((a, b) => bary.get(a)! - bary.get(b)!);
        col.forEach((id, i) => indexIn.set(id, i));
    }

    const size = new Map(nodes.map((n) => [n.id, { w: n.width || dw, h: n.height || dh }]));
    const out: Record<string, { x: number; y: number }> = {};
    let x = origin.x;
    for (const col of columns) {
        if (!col) continue;
        const colWidth = Math.max(...col.map((id) => size.get(id)!.w));
        let y = origin.y;
        for (const id of col) {
            out[id] = { x: Math.round(x), y: Math.round(y) };
            y += size.get(id)!.h + rowGap;
        }
        x += colWidth + columnGap;
    }
    return out;
}

export type AlignMode = 'left' | 'right' | 'top' | 'bottom' | 'hcenter' | 'vcenter' | 'hdistribute' | 'vdistribute';

export function alignNodes(nodes: LayoutNode[], mode: AlignMode, opts: { defaultWidth?: number; defaultHeight?: number } = {}): Record<string, { x: number; y: number }> {
    const dw = opts.defaultWidth ?? 280;
    const dh = opts.defaultHeight ?? 160;
    const out: Record<string, { x: number; y: number }> = {};
    if (nodes.length < 2) return out;
    const w = (n: LayoutNode) => n.width || dw;
    const h = (n: LayoutNode) => n.height || dh;
    const minX = Math.min(...nodes.map((n) => n.position.x));
    const maxR = Math.max(...nodes.map((n) => n.position.x + w(n)));
    const minY = Math.min(...nodes.map((n) => n.position.y));
    const maxB = Math.max(...nodes.map((n) => n.position.y + h(n)));
    const cx = (minX + maxR) / 2;
    const cy = (minY + maxB) / 2;
    if (mode === 'hdistribute' || mode === 'vdistribute') {
        const horiz = mode === 'hdistribute';
        const list = [...nodes].sort((a, b) => (horiz ? a.position.x - b.position.x : a.position.y - b.position.y));
        const total = list.reduce((s, n) => s + (horiz ? w(n) : h(n)), 0);
        const span = horiz ? maxR - minX : maxB - minY;
        const gap = (span - total) / (list.length - 1);
        let cur = horiz ? minX : minY;
        for (const n of list) {
            out[n.id] = horiz ? { x: Math.round(cur), y: n.position.y } : { x: n.position.x, y: Math.round(cur) };
            cur += (horiz ? w(n) : h(n)) + gap;
        }
        return out;
    }
    for (const n of nodes) {
        let { x, y } = n.position;
        if (mode === 'left') x = minX;
        if (mode === 'right') x = maxR - w(n);
        if (mode === 'top') y = minY;
        if (mode === 'bottom') y = maxB - h(n);
        if (mode === 'hcenter') x = cx - w(n) / 2;
        if (mode === 'vcenter') y = cy - h(n) / 2;
        out[n.id] = { x: Math.round(x), y: Math.round(y) };
    }
    return out;
}
