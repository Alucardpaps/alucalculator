/**
 * Diagram geometry shared by the canvas and the CAD/PDF/SVG/DXF bridge:
 * orthogonal edge routing and auto-layout.
 */

import type { DiagramDoc, DiagramEdge, DiagramNode, DiagramTemplate, SymbolDef } from './schema';

export type Pt = [number, number];

export function symbolSize(tpl: DiagramTemplate | undefined, n: DiagramNode): { w: number; h: number } {
  const s: SymbolDef | undefined = tpl?.symbols.find((x) => x.id === n.symbol);
  return { w: s?.w ?? 80, h: s?.h ?? 40 };
}

/** Orthogonal (Manhattan) route from the side of the source box to the side of the target box. */
export function edgeRoute(tpl: DiagramTemplate | undefined, a: DiagramNode, b: DiagramNode): Pt[] {
  const sa = symbolSize(tpl, a);
  const sb = symbolSize(tpl, b);
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  if (Math.abs(dx) >= Math.abs(dy)) {
    const sx = Math.sign(dx) || 1;
    const p0: Pt = [a.x + (sx * sa.w) / 2, a.y];
    const p3: Pt = [b.x - (sx * sb.w) / 2, b.y];
    if (Math.abs(p0[1] - p3[1]) < 0.5) return [p0, p3];
    const mx = (p0[0] + p3[0]) / 2;
    return [p0, [mx, p0[1]], [mx, p3[1]], p3];
  }
  const sy = Math.sign(dy) || 1;
  const p0: Pt = [a.x, a.y + (sy * sa.h) / 2];
  const p3: Pt = [b.x, b.y - (sy * sb.h) / 2];
  if (Math.abs(p0[0] - p3[0]) < 0.5) return [p0, p3];
  const my = (p0[1] + p3[1]) / 2;
  return [p0, [p0[0], my], [p3[0], my], p3];
}

export function routeMidpoint(pts: Pt[]): Pt {
  let total = 0;
  const seg: number[] = [];
  for (let i = 1; i < pts.length; i++) {
    const l = Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
    seg.push(l);
    total += l;
  }
  let half = total / 2;
  for (let i = 1; i < pts.length; i++) {
    if (half <= seg[i - 1]) {
      const t = seg[i - 1] ? half / seg[i - 1] : 0;
      return [pts[i - 1][0] + (pts[i][0] - pts[i - 1][0]) * t, pts[i - 1][1] + (pts[i][1] - pts[i - 1][1]) * t];
    }
    half -= seg[i - 1];
  }
  return pts[0];
}

/**
 * Layered auto-layout (longest-path layering, barycentre ordering).
 * direction 'LR' for process / electrical-like flows, 'TB' for trees.
 */
export function autoLayout(doc: DiagramDoc, tpl: DiagramTemplate | undefined, direction: 'LR' | 'TB' = 'LR'): DiagramDoc {
  const ids = doc.nodes.map((n) => n.id);
  const preds = new Map<string, string[]>(ids.map((i) => [i, []]));
  const succs = new Map<string, string[]>(ids.map((i) => [i, []]));
  for (const e of doc.edges as DiagramEdge[]) {
    if (!preds.has(e.to) || !succs.has(e.from) || e.from === e.to) continue;
    preds.get(e.to)!.push(e.from);
    succs.get(e.from)!.push(e.to);
  }
  // longest path layering, cycle-safe (DFS with on-stack guard)
  const layer = new Map<string, number>();
  const onStack = new Set<string>();
  const L = (id: string): number => {
    if (layer.has(id)) return layer.get(id)!;
    if (onStack.has(id)) return 0;
    onStack.add(id);
    const v = Math.max(-1, ...preds.get(id)!.map(L)) + 1;
    onStack.delete(id);
    layer.set(id, v);
    return v;
  };
  ids.forEach(L);
  const layers: string[][] = [];
  for (const id of ids) (layers[layer.get(id)!] ??= []).push(id);
  const pos = new Map<string, number>();
  layers.forEach((ls, li) => {
    if (li > 0) {
      const bc = (id: string) => {
        const ps = preds.get(id)!.filter((p) => pos.has(p));
        return ps.length ? ps.reduce((a, p) => a + pos.get(p)!, 0) / ps.length : 0;
      };
      ls.sort((a, b) => bc(a) - bc(b));
    }
    ls.forEach((id, i) => pos.set(id, i - (ls.length - 1) / 2));
  });
  const maxW = Math.max(80, ...doc.nodes.map((n) => symbolSize(tpl, n).w));
  const maxH = Math.max(40, ...doc.nodes.map((n) => symbolSize(tpl, n).h));
  const stepMain = (direction === 'LR' ? maxW : maxH) + 70;
  const stepCross = (direction === 'LR' ? maxH : maxW) + 50;
  const maxCount = Math.max(1, ...layers.map((l) => l?.length ?? 0));
  const offCross = ((maxCount - 1) / 2) * stepCross + 60;
  return {
    ...doc,
    nodes: doc.nodes.map((n) => {
      const a = 60 + layer.get(n.id)! * stepMain;
      const b = offCross + pos.get(n.id)! * stepCross;
      return direction === 'LR' ? { ...n, x: a, y: b } : { ...n, x: b, y: a };
    }),
  };
}

export function docBounds(doc: DiagramDoc, tpl: DiagramTemplate | undefined): { minX: number; minY: number; maxX: number; maxY: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const r of doc.underlay?.rooms ?? [])
    for (const [x, y] of r.poly) {
      minX = Math.min(minX, x - 20);
      maxX = Math.max(maxX, x + 20);
      minY = Math.min(minY, y - 20);
      maxY = Math.max(maxY, y + 20);
    }
  if (!doc.nodes.length) return Number.isFinite(minX) ? { minX, minY, maxX, maxY } : { minX: 0, minY: 0, maxX: 400, maxY: 300 };
  const plan = tpl?.layout === 'plan';
  for (const n of doc.nodes) {
    const s = symbolSize(tpl, n);
    const pad = plan ? s.w / 2 + 4 : Math.max(s.w / 2, 60); // result text is wider than small symbols
    minX = Math.min(minX, n.x - pad);
    maxX = Math.max(maxX, n.x + pad);
    minY = Math.min(minY, n.y - s.h / 2 - (plan ? 10 : 14));
    maxY = Math.max(maxY, n.y + s.h / 2 + (plan ? 20 : 34)); // two result rows under the symbol
  }
  return { minX, minY, maxX, maxY };
}
