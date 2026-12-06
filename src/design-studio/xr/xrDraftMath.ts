/**
 * Pure math for the VR drafting table (board UV ↔ drawing mm, snapping, fit, erase hit-test).
 * Drawing units are the 2D CAD document's (mm, y up). Board UV: (0,0) bottom-left, (1,1) top-right.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — 2D coordinate transforms and point-to-curve distance,
 * verified by src/tests/xrDraftMath.test.ts.
 */

export interface P2 {
  x: number;
  y: number;
}

export interface BoardView {
  /** Drawing point at the board centre (mm). */
  cx: number;
  cy: number;
  /** Board size (m). */
  widthM: number;
  heightM: number;
  /** Drawing scale 1:n → 1 m of board = 1000·n mm. */
  scale: number;
}

export function mmPerUv(v: BoardView): { x: number; y: number } {
  return { x: v.widthM * 1000 * v.scale, y: v.heightM * 1000 * v.scale };
}

export function uvToMm(u: number, w: number, v: BoardView): P2 {
  const k = mmPerUv(v);
  return { x: v.cx + (u - 0.5) * k.x, y: v.cy + (w - 0.5) * k.y };
}

export function mmToUv(p: P2, v: BoardView): P2 {
  const k = mmPerUv(v);
  return { x: (p.x - v.cx) / k.x + 0.5, y: (p.y - v.cy) / k.y + 0.5 };
}

/** Grid snap step: 5 mm on the board at 1:1, scaled with the drawing scale. */
export function gridStepMm(scale: number): number {
  return 5 * scale;
}

/**
 * Snap: an existing end/centre point within `pointTolMm` wins, else the grid.
 */
export function snapPoint(p: P2, scale: number, keyPoints: P2[] = [], pointTolMm = 8 * scale): P2 {
  let best: P2 | null = null;
  let bestD = pointTolMm;
  for (const k of keyPoints) {
    const d = Math.hypot(k.x - p.x, k.y - p.y);
    if (d <= bestD) {
      bestD = d;
      best = k;
    }
  }
  if (best) return { x: best.x, y: best.y };
  const g = gridStepMm(scale);
  const r = (v: number) => {
    const s = Math.round(v / g) * g;
    return Object.is(s, -0) ? 0 : Number(s.toFixed(6));
  };
  return { x: r(p.x), y: r(p.y) };
}

export interface Box2 {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

/** Smallest scale from `scales` showing the boxes with a 10 % margin, centred on them. */
export function fitView(boxes: Box2[], widthM: number, heightM: number, scales: number[]): { cx: number; cy: number; scaleIdx: number } {
  if (boxes.length === 0) return { cx: 0, cy: 0, scaleIdx: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const b of boxes) {
    minX = Math.min(minX, b.minX);
    minY = Math.min(minY, b.minY);
    maxX = Math.max(maxX, b.maxX);
    maxY = Math.max(maxY, b.maxY);
  }
  const w = (maxX - minX) * 1.1;
  const h = (maxY - minY) * 1.1;
  let scaleIdx = scales.length - 1;
  for (let i = 0; i < scales.length; i++) {
    if (w <= widthM * 1000 * scales[i] && h <= heightM * 1000 * scales[i]) {
      scaleIdx = i;
      break;
    }
  }
  return { cx: (minX + maxX) / 2, cy: (minY + maxY) / 2, scaleIdx };
}

function segDist(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

const TAU = Math.PI * 2;
const norm = (a: number) => ((a % TAU) + TAU) % TAU;

/** Minimal primitive shape (subset of the 2D kernel's Primitive union). */
export type DraftPrim =
  | { kind: 'line'; a: P2; b: P2 }
  | { kind: 'circle'; c: P2; r: number }
  | { kind: 'arc'; c: P2; r: number; start: number; end: number }
  | { kind: 'polyline'; points: P2[]; closed: boolean }
  | { kind: 'point'; p: P2 }
  | { kind: string; [k: string]: unknown };

/** Distance (mm) from p to a primitive; Infinity for kinds it does not handle. */
export function primDistance(p: P2, prim: DraftPrim): number {
  switch (prim.kind) {
    case 'line': {
      const q = prim as { a: P2; b: P2 };
      return segDist(p, q.a, q.b);
    }
    case 'circle': {
      const q = prim as { c: P2; r: number };
      return Math.abs(Math.hypot(p.x - q.c.x, p.y - q.c.y) - q.r);
    }
    case 'arc': {
      const q = prim as { c: P2; r: number; start: number; end: number };
      const ang = norm(Math.atan2(p.y - q.c.y, p.x - q.c.x));
      const s = norm(q.start);
      const sweep = norm(q.end - q.start) || TAU;
      const inside = norm(ang - s) <= sweep;
      if (inside) return Math.abs(Math.hypot(p.x - q.c.x, p.y - q.c.y) - q.r);
      const e1 = { x: q.c.x + q.r * Math.cos(q.start), y: q.c.y + q.r * Math.sin(q.start) };
      const e2 = { x: q.c.x + q.r * Math.cos(q.end), y: q.c.y + q.r * Math.sin(q.end) };
      return Math.min(Math.hypot(p.x - e1.x, p.y - e1.y), Math.hypot(p.x - e2.x, p.y - e2.y));
    }
    case 'polyline': {
      const q = prim as { points: P2[]; closed: boolean };
      let d = Infinity;
      for (let i = 1; i < q.points.length; i++) d = Math.min(d, segDist(p, q.points[i - 1], q.points[i]));
      if (q.closed && q.points.length > 2) d = Math.min(d, segDist(p, q.points[q.points.length - 1], q.points[0]));
      return d;
    }
    case 'point': {
      const q = prim as { p: P2 };
      return Math.hypot(p.x - q.p.x, p.y - q.p.y);
    }
    default:
      return Infinity;
  }
}

/** Index of the nearest item within tolMm (items given as primitive lists), or -1. */
export function nearestEntity(p: P2, items: DraftPrim[][], tolMm: number): number {
  let best = -1;
  let bestD = tolMm;
  items.forEach((prims, i) => {
    for (const pr of prims) {
      const d = primDistance(p, pr);
      if (d <= bestD) {
        bestD = d;
        best = i;
      }
    }
  });
  return best;
}

/** End / centre points of primitives, for point snapping. */
export function keyPointsOf(prims: DraftPrim[]): P2[] {
  const out: P2[] = [];
  for (const pr of prims) {
    if (pr.kind === 'line') {
      const q = pr as { a: P2; b: P2 };
      out.push(q.a, q.b);
    } else if (pr.kind === 'circle') out.push((pr as { c: P2 }).c);
    else if (pr.kind === 'arc') {
      const q = pr as { c: P2; r: number; start: number; end: number };
      out.push(q.c, { x: q.c.x + q.r * Math.cos(q.start), y: q.c.y + q.r * Math.sin(q.start) }, { x: q.c.x + q.r * Math.cos(q.end), y: q.c.y + q.r * Math.sin(q.end) });
    } else if (pr.kind === 'polyline') out.push(...(pr as { points: P2[] }).points);
  }
  return out;
}

/** Aligned dimension text point: offset perpendicular to start→end by `offsetMm`. */
export function dimensionTextPoint(a: P2, b: P2, offsetMm: number): P2 {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l = Math.hypot(dx, dy) || 1;
  return { x: (a.x + b.x) / 2 - (dy / l) * offsetMm, y: (a.y + b.y) / 2 + (dx / l) * offsetMm };
}
