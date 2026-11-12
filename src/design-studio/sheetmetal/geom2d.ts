/**
 * Small 2D polygon toolkit for the sheet metal flat pattern (pure, no dependencies):
 * area / orientation, point-in-polygon, and union / difference of simple polygons by edge
 * splitting and classification. Polygons are arrays of {x, y}; results are counter-clockwise.
 */
export interface V2 { x: number; y: number }
export type Poly = V2[];

const EPS = 1e-6;

export const area2 = (p: Poly): number => {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y; }
  return a / 2;
};
export const ccw = (p: Poly): Poly => (area2(p) < 0 ? [...p].reverse() : p);

export function distToSegment(p: V2, a: V2, b: V2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 < 1e-18 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

/** 1 inside, 0 on the boundary, −1 outside. */
export function classifyPoint(p: V2, poly: Poly): -1 | 0 | 1 {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    if (distToSegment(p, poly[j], poly[i]) < EPS * 10) return 0;
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside ? 1 : -1;
}

function segIntersectParams(a: V2, b: V2, c: V2, d: V2): [number, number] | null {
  const r = { x: b.x - a.x, y: b.y - a.y }, s = { x: d.x - c.x, y: d.y - c.y };
  const den = r.x * s.y - r.y * s.x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((c.x - a.x) * s.y - (c.y - a.y) * s.x) / den;
  const u = ((c.x - a.x) * r.y - (c.y - a.y) * r.x) / den;
  if (t < -1e-9 || t > 1 + 1e-9 || u < -1e-9 || u > 1 + 1e-9) return null;
  return [t, u];
}

interface Seg { a: V2; b: V2 }

function splitEdges(p: Poly, other: Poly): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i < p.length; i++) {
    const a = p[i], b = p[(i + 1) % p.length];
    const ts = [0, 1];
    for (let j = 0; j < other.length; j++) {
      const hit = segIntersectParams(a, b, other[j], other[(j + 1) % other.length]);
      if (hit) ts.push(hit[0]);
      // collinear overlap: split at the other's vertices lying on this edge
      const c = other[j];
      if (distToSegment(c, a, b) < EPS) {
        const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
        if (l2 > 1e-18) ts.push(((c.x - a.x) * dx + (c.y - a.y) * dy) / l2);
      }
    }
    const u = [...new Set(ts.map((t) => Math.min(1, Math.max(0, +t.toFixed(9)))))].sort((x, y) => x - y);
    for (let k = 0; k + 1 < u.length; k++) {
      const pa = { x: a.x + (b.x - a.x) * u[k], y: a.y + (b.y - a.y) * u[k] };
      const pb = { x: a.x + (b.x - a.x) * u[k + 1], y: a.y + (b.y - a.y) * u[k + 1] };
      if (Math.hypot(pb.x - pa.x, pb.y - pa.y) > EPS) out.push({ a: pa, b: pb });
    }
  }
  return out;
}

/** Direction relation of a boundary-touching sub-edge to the other polygon's edge: 1 same, −1 opposite. */
function boundaryDir(s: Seg, other: Poly): 1 | -1 {
  for (let j = 0; j < other.length; j++) {
    const c = other[j], d = other[(j + 1) % other.length];
    const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    if (distToSegment(m, c, d) < EPS * 10) {
      const dot = (s.b.x - s.a.x) * (d.x - c.x) + (s.b.y - s.a.y) * (d.y - c.y);
      return dot >= 0 ? 1 : -1;
    }
  }
  return 1;
}

const key = (p: V2) => `${Math.round(p.x * 1e5)}|${Math.round(p.y * 1e5)}`;

function chain(segs: Seg[]): Poly[] {
  const byStart = new Map<string, Seg[]>();
  for (const s of segs) { const k = key(s.a); (byStart.get(k) || byStart.set(k, []).get(k)!).push(s); }
  const used = new Set<Seg>();
  const loops: Poly[] = [];
  for (const s0 of segs) {
    if (used.has(s0)) continue;
    const loop: Poly = [];
    let cur: Seg | undefined = s0;
    const startKey = key(s0.a);
    let guard = 0;
    while (cur && !used.has(cur) && guard++ < 100000) {
      used.add(cur);
      loop.push(cur.a);
      const k = key(cur.b);
      if (k === startKey) break;
      cur = (byStart.get(k) || []).find((n) => !used.has(n));
    }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Drops repeated points and points on a straight run. */
export function simplify(p: Poly): Poly {
  const d = p.filter((q, i) => { const n = p[(i + 1) % p.length]; return Math.hypot(q.x - n.x, q.y - n.y) > 1e-7; });
  return d.filter((q, i) => {
    const a = d[(i - 1 + d.length) % d.length], b = d[(i + 1) % d.length];
    return Math.abs((q.x - a.x) * (b.y - q.y) - (q.y - a.y) * (b.x - q.x)) > 1e-7;
  });
}

const bbox = (p: Poly) => ({ x0: Math.min(...p.map((q) => q.x)), x1: Math.max(...p.map((q) => q.x)), y0: Math.min(...p.map((q) => q.y)), y1: Math.max(...p.map((q) => q.y)) });
const bbHit = (a: ReturnType<typeof bbox>, b: ReturnType<typeof bbox>) => a.x0 <= b.x1 + EPS && b.x0 <= a.x1 + EPS && a.y0 <= b.y1 + EPS && b.y0 <= a.y1 + EPS;

/** Union (or difference a − b) of two simple polygons. */
export function polyOp(a0: Poly, b0: Poly, op: 'union' | 'diff'): Poly[] {
  const a = ccw(a0), b = ccw(b0);
  if (!bbHit(bbox(a), bbox(b))) return op === 'union' ? [a, b] : [a];
  const sa = splitEdges(a, b), sb = splitEdges(b, a);
  const keep: Seg[] = [];
  const mid = (s: Seg): V2 => ({ x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 });
  for (const s of sa) {
    const c = classifyPoint(mid(s), b);
    if (op === 'union') { if (c < 0 || (c === 0 && boundaryDir(s, b) === 1)) keep.push(s); }
    else if (c < 0 || (c === 0 && boundaryDir(s, b) === -1)) keep.push(s);
  }
  for (const s of sb) {
    const c = classifyPoint(mid(s), a);
    if (op === 'union') { if (c < 0) keep.push(s); }
    else if (c > 0) keep.push({ a: s.b, b: s.a });
  }
  if (!keep.length) return [];
  return chain(keep).map(simplify).filter((p) => p.length >= 3 && Math.abs(area2(p)) > 1e-6);
}

/** Union of many polygons. */
export function unionAll(polys: Poly[]): Poly[] {
  let cur: Poly[] = [];
  for (const q of polys) {
    let merged: Poly[] = [q];
    const rest: Poly[] = [];
    for (const p of cur) {
      const next: Poly[] = [];
      let touched = false;
      for (const m of merged) {
        if (bbHit(bbox(p), bbox(m))) {
          const u = polyOp(p, m, 'union');
          if (u.length === 1) { next.push(u[0]); touched = true; continue; }
        }
        next.push(m);
      }
      if (touched) merged = next; else rest.push(p);
    }
    cur = [...rest, ...merged];
  }
  return cur;
}

/** a minus every polygon in `cuts`. */
export function subtractAll(a: Poly[], cuts: Poly[]): Poly[] {
  let cur = a;
  for (const c of cuts) cur = cur.flatMap((p) => polyOp(p, c, 'diff'));
  return cur;
}

export const rectPoly = (x0: number, y0: number, x1: number, y1: number): Poly => [{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }];

export function arcPoints(cx: number, cy: number, r: number, a0: number, a1: number, n = 12): V2[] {
  return Array.from({ length: n + 1 }, (_, i) => ({ x: cx + r * Math.cos(a0 + ((a1 - a0) * i) / n), y: cy + r * Math.sin(a0 + ((a1 - a0) * i) / n) }));
}

/** Intersection of two infinite lines given by point + direction; null when parallel. */
export function lineIntersection(p: V2, d: V2, q: V2, e: V2): V2 | null {
  const den = d.x * e.y - d.y * e.x;
  if (Math.abs(den) < 1e-12) return null;
  const t = ((q.x - p.x) * e.y - (q.y - p.y) * e.x) / den;
  return { x: p.x + d.x * t, y: p.y + d.y * t };
}
