/**
 * Small drafting sheet: builds CadEntity lists and first-angle view layouts.
 * Tier: heuristic layout, ISO 128 line roles (outline, hidden edge, centreline).
 */

import type { CadEntity, Point } from '@/cad/kernel/types';

type V3 = [number, number, number];

// Entity colours are drawing data (stored in the CAD file), matching the 2D engine.
export const INK = { main: '#00e5ff', center: '#ef4444', dim: '#f59e0b', text: '#cbd5e1', hidden: '#64748b' };

let seq = 0;
export const nextEntityId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${++seq}`;

export class Sheet {
  entities: CadEntity[] = [];
  private push(layerId: string, color: string, geometry: unknown) {
    this.entities.push({ id: nextEntityId('cad-2d'), layerId, color, geometry, isVisible: true, isSelected: false } as CadEntity);
  }
  circle(x: number, y: number, d: number, layer: 'main' | 'center' | 'hidden' = 'main') {
    this.push(layer === 'center' ? 'CENTER' : '0', INK[layer], { type: 'CIRCLE', center: { x, y }, radius: d / 2 });
  }
  rect(w: number, h: number, x = 0, y = 0) {
    this.push('0', INK.main, { type: 'RECTANGLE', center: { x, y }, width: w, height: h });
  }
  poly(vertices: Point[], closed = true) {
    this.push('0', INK.main, { type: 'POLYLINE', vertices, closed });
  }
  line(x1: number, y1: number, x2: number, y2: number) {
    this.push('0', INK.main, { type: 'LINE', start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
  }
  hidden(x1: number, y1: number, x2: number, y2: number) {
    this.push('0', INK.hidden, { type: 'LINE', start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
  }
  /** Thin frame, lower left corner at (x, y). */
  frame(x: number, y: number, w: number, h: number) {
    this.push('0', INK.hidden, { type: 'POLYLINE', vertices: [{ x, y }, { x: x + w, y }, { x: x + w, y: y + h }, { x, y: y + h }], closed: true });
  }
  axis(x1: number, y1: number, x2: number, y2: number) {
    this.push('CENTER', INK.center, { type: 'LINE', start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
  }
  cross(x: number, y: number, r: number) {
    this.axis(x - r, y, x + r, y);
    this.axis(x, y - r, x, y + r);
  }
  /** Dimension between two points; `off` moves the dimension line to the left of start→end. */
  dim(a: Point, b: Point, off: number, text?: string) {
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const value = Number(L.toFixed(2));
    const n = { x: -(b.y - a.y) / L, y: (b.x - a.x) / L };
    this.push('DIMENSIONS', INK.dim, {
      type: 'DIMENSION', start: a, end: b, value, text: text || `${value}`,
      textPoint: { x: (a.x + b.x) / 2 + n.x * off, y: (a.y + b.y) / 2 + n.y * off },
    });
  }
  text(x: number, y: number, content: string, fontSize = 5, bold = false) {
    this.push('0', INK.text, {
      type: 'TEXT', position: { x, y }, content, fontSize, fontFamily: 'JetBrains Mono, monospace', rotation: 0, justification: 'left', bold, italic: false,
    });
  }
}

export function hull(points: Point[]): Point[] {
  const p = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  const turn = (o: Point, a: Point, b: Point) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const half = (list: Point[]) => {
    const out: Point[] = [];
    for (const q of list) {
      while (out.length >= 2 && turn(out[out.length - 2], out[out.length - 1], q) <= 1e-6) out.pop();
      out.push(q);
    }
    out.pop();
    return out;
  };
  return [...half(p), ...half([...p].reverse())];
}

export interface ViewBody {
  /** True contour of an extruded part seen along its extrusion; other views use the convex hull. */
  outline?: { axis: 0 | 1 | 2; points: V3[] };
  points: V3[];
  /** Other bodies stay visible through it (sheet covers). */
  seeThrough?: boolean;
  /** Round through hole along a world axis (0 = X, 1 = Y, 2 = Z). */
  bore?: { axis: 0 | 1 | 2; at: V3; d: number };
}

/**
 * Front view, plan below it and left side view to its right (first angle), with
 * overall dimensions. Outlines are convex hulls; fully covered bodies are left out.
 */
export function threeViews(s: Sheet, bodies: ViewBody[]): { X: number; Y: number; Z: number; gap: number; sideX: number; fs: number; lo: number[]; hi: number[] } {
  const lo = [Infinity, Infinity, Infinity];
  const hi = [-Infinity, -Infinity, -Infinity];
  for (const b of bodies) for (const c of b.points) for (let k = 0; k < 3; k++) {
    lo[k] = Math.min(lo[k], c[k]);
    hi[k] = Math.max(hi[k], c[k]);
  }
  const [X, Y, Z] = [0, 1, 2].map((k) => hi[k] - lo[k]);
  const max = Math.max(X, Y, Z);
  const gap = max * 0.18 + Math.min(250, max * 0.25);
  const fs = max * 0.014 + Math.min(4, max * 0.01);

  const view = (map: (c: V3) => Point, depth: (c: V3) => number, axis: 0 | 1 | 2) => {
    const faces = bodies
      .map((q) => ({ q, pts: q.outline?.axis === axis ? q.outline.points.map(map) : hull(q.points.map(map)), near: q.points.reduce((m, c) => Math.max(m, depth(c)), -Infinity) }))
      .filter((f) => f.pts.length >= 3)
      .sort((a, b) => b.near - a.near);
    const seen = new Set<string>();
    const drawn: { x0: number; x1: number; y0: number; y1: number; rect: boolean }[] = [];
    for (const f of faces) {
      // Equal frames one behind the other give the same outline
      const key = f.pts.map((q) => `${q.x.toFixed(1)},${q.y.toFixed(1)}`).join(' ');
      if (seen.has(key)) continue;
      seen.add(key);
      const xs = f.pts.map((q) => q.x);
      const ys = f.pts.map((q) => q.y);
      const b = { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys) };
      const isRect = f.pts.length === 4 && f.pts.every((q) => (Math.abs(q.x - b.x0) < 0.1 || Math.abs(q.x - b.x1) < 0.1) && (Math.abs(q.y - b.y0) < 0.1 || Math.abs(q.y - b.y1) < 0.1));
      // Skip what a nearer rectangle fully covers
      if (drawn.some((q) => q.rect && q.x0 <= b.x0 + 0.1 && q.x1 >= b.x1 - 0.1 && q.y0 <= b.y0 + 0.1 && q.y1 >= b.y1 - 0.1)) continue;
      drawn.push({ ...b, rect: isRect && !f.q.seeThrough });
      const c = { x: (b.x0 + b.x1) / 2, y: (b.y0 + b.y1) / 2 };
      const R = f.pts.map((q) => Math.hypot(q.x - c.x, q.y - c.y));
      // A slender bar also has its corners equally far from the centre, but long edges between them
      const edge = Math.max(...f.pts.map((q, i) => { const n = f.pts[(i + 1) % f.pts.length]; return Math.hypot(q.x - n.x, q.y - n.y); }));
      const round = f.pts.length >= 12 && Math.max(...R) - Math.min(...R) < Math.max(...R) * 0.02 && edge < Math.max(...R) * 0.7;
      if (round) s.circle(c.x, c.y, 2 * Math.max(...R));
      else s.poly(f.pts.map((q) => ({ x: Number(q.x.toFixed(2)), y: Number(q.y.toFixed(2)) })));
      if (f.q.bore?.axis === axis) {
        const o = map(f.q.bore.at);
        s.circle(o.x, o.y, f.q.bore.d);
      }
    }
  };
  const topY = -gap - Z;
  const sideX = X + gap;
  view((c) => ({ x: c[0] - lo[0], y: c[1] - lo[1] }), (c) => c[2], 2);
  view((c) => ({ x: c[0] - lo[0], y: topY + (hi[2] - c[2]) }), (c) => c[1], 1);
  view((c) => ({ x: sideX + (c[2] - lo[2]), y: c[1] - lo[1] }), (c) => -c[0], 0);

  const o = gap * 0.45;
  // Overall sizes of large assemblies in whole millimetres
  const size = (v: number) => (v >= 1000 ? `${Math.round(v)}` : undefined);
  s.dim({ x: 0, y: Y }, { x: X, y: Y }, o, size(X));
  s.dim({ x: 0, y: 0 }, { x: 0, y: Y }, o, size(Y));
  s.dim({ x: 0, y: topY }, { x: 0, y: topY + Z }, o, size(Z));
  s.dim({ x: sideX, y: Y }, { x: sideX + Z, y: Y }, o, size(Z));
  return { X, Y, Z, gap, sideX, fs, lo, hi };
}
