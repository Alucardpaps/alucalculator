/**
 * AluCAD — orthogonal rectangle helpers for the floor-plan generator (pure, integer mm).
 *
 * `wallOutline` returns the exact boundary of (∪ wall rectangles) − (∪ opening rectangles)
 * by coordinate compression: every rectangle edge becomes a grid line, each grid cell is
 * covered or not, and the boundary is every cell edge between a covered and an uncovered
 * cell, merged into maximal collinear segments. Exact for axis-aligned input
 * (Numerical tier — exact computational geometry, no approximation).
 */

export interface Rect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface Seg {
  a: { x: number; y: number };
  b: { x: number; y: number };
}

export const rect = (x0: number, y0: number, x1: number, y1: number): Rect => ({
  x0: Math.min(x0, x1),
  y0: Math.min(y0, y1),
  x1: Math.max(x0, x1),
  y1: Math.max(y0, y1),
});

export const rw = (r: Rect) => r.x1 - r.x0;
export const rh = (r: Rect) => r.y1 - r.y0;
export const area = (r: Rect) => rw(r) * rh(r);
export const center = (r: Rect) => ({ x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 });

/** Overlap area of two rectangles (0 when they only touch). */
export function overlapArea(a: Rect, b: Rect): number {
  const w = Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0);
  const h = Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0);
  return w > 0 && h > 0 ? w * h : 0;
}

export const contains = (r: Rect, p: { x: number; y: number }, eps = 0) =>
  p.x >= r.x0 - eps && p.x <= r.x1 + eps && p.y >= r.y0 - eps && p.y <= r.y1 + eps;

export function bbox(rects: Rect[]): Rect {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rects) {
    x0 = Math.min(x0, r.x0);
    y0 = Math.min(y0, r.y0);
    x1 = Math.max(x1, r.x1);
    y1 = Math.max(y1, r.y1);
  }
  return { x0, y0, x1, y1 };
}

const uniqSorted = (v: number[]) => Array.from(new Set(v.map((n) => Math.round(n)))).sort((a, b) => a - b);

function lowerIndex(arr: number[], v: number): number {
  let lo = 0, hi = arr.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (arr[mid] < v) lo = mid + 1;
    else hi = mid;
  }
  return lo;
}

export interface CoverGrid {
  xs: number[];
  ys: number[];
  /** covered[j * (xs.length - 1) + i] for cell [xs[i], xs[i+1]] × [ys[j], ys[j+1]] */
  covered: Uint8Array;
}

/** Cells covered by `fill` and not by `cut`. */
export function coverGrid(fill: Rect[], cut: Rect[] = []): CoverGrid {
  const xs = uniqSorted([...fill, ...cut].flatMap((r) => [r.x0, r.x1]));
  const ys = uniqSorted([...fill, ...cut].flatMap((r) => [r.y0, r.y1]));
  const nx = Math.max(0, xs.length - 1);
  const ny = Math.max(0, ys.length - 1);
  const covered = new Uint8Array(nx * ny);
  const paint = (r: Rect, value: number) => {
    const i0 = lowerIndex(xs, Math.round(r.x0)), i1 = lowerIndex(xs, Math.round(r.x1));
    const j0 = lowerIndex(ys, Math.round(r.y0)), j1 = lowerIndex(ys, Math.round(r.y1));
    for (let j = j0; j < j1; j++) for (let i = i0; i < i1; i++) covered[j * nx + i] = value;
  };
  for (const r of fill) paint(r, 1);
  for (const r of cut) paint(r, 0);
  return { xs, ys, covered };
}

/** Boundary segments of a cover grid, merged into maximal collinear runs. */
export function gridBoundary(g: CoverGrid): Seg[] {
  const { xs, ys, covered } = g;
  const nx = xs.length - 1, ny = ys.length - 1;
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= nx || j >= ny ? 0 : covered[j * nx + i]);
  const segs: Seg[] = [];
  // horizontal edges at y = ys[j]
  for (let j = 0; j <= ny; j++) {
    let start = -1;
    for (let i = 0; i <= nx; i++) {
      const edge = i < nx && at(i, j - 1) !== at(i, j);
      if (edge && start < 0) start = i;
      if (!edge && start >= 0) {
        segs.push({ a: { x: xs[start], y: ys[j] }, b: { x: xs[i], y: ys[j] } });
        start = -1;
      }
    }
  }
  // vertical edges at x = xs[i]
  for (let i = 0; i <= nx; i++) {
    let start = -1;
    for (let j = 0; j <= ny; j++) {
      const edge = j < ny && at(i - 1, j) !== at(i, j);
      if (edge && start < 0) start = j;
      if (!edge && start >= 0) {
        segs.push({ a: { x: xs[i], y: ys[start] }, b: { x: xs[i], y: ys[j] } });
        start = -1;
      }
    }
  }
  return segs;
}

/** Disjoint rectangles covering the grid's covered cells (row runs merged vertically). */
export function gridRects(g: CoverGrid): Rect[] {
  const { xs, ys, covered } = g;
  const nx = xs.length - 1, ny = ys.length - 1;
  const out: Rect[] = [];
  let open = new Map<string, Rect>();
  for (let j = 0; j < ny; j++) {
    const next = new Map<string, Rect>();
    let i = 0;
    while (i < nx) {
      if (!covered[j * nx + i]) {
        i++;
        continue;
      }
      const s = i;
      while (i < nx && covered[j * nx + i]) i++;
      const key = `${s}:${i}`;
      const prev = open.get(key);
      if (prev) {
        prev.y1 = ys[j + 1];
        next.set(key, prev);
        open.delete(key);
      } else {
        next.set(key, { x0: xs[s], y0: ys[j], x1: xs[i], y1: ys[j + 1] });
      }
    }
    for (const r of open.values()) out.push(r);
    open = next;
  }
  for (const r of open.values()) out.push(r);
  return out;
}

type Pt = { x: number; y: number };

/** A connected covered region: outer ring (counter-clockwise) and its holes (clockwise). */
export interface GridRegion {
  outer: Pt[];
  holes: Pt[][];
}

const ringArea = (r: Pt[]) => {
  let s = 0;
  for (let i = 0; i < r.length; i++) {
    const a = r[i], b = r[(i + 1) % r.length];
    s += a.x * b.y - b.x * a.y;
  }
  return s / 2;
};

function pointInRing(p: Pt, r: Pt[]): boolean {
  let inside = false;
  for (let i = 0, j = r.length - 1; i < r.length; j = i++) {
    const a = r[i], b = r[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

/**
 * The covered cells as polygons with holes: one entry per connected region instead of one
 * rectangle per grid strip. Boundary cell edges are directed with the covered cell on the
 * left, chained into closed rings (outer rings come out counter-clockwise, holes clockwise),
 * and collinear vertices are dropped. Exact for the same input as `gridBoundary`.
 */
export function gridRegions(g: CoverGrid): GridRegion[] {
  const { xs, ys, covered } = g;
  const nx = xs.length - 1, ny = ys.length - 1;
  if (nx <= 0 || ny <= 0) return [];
  const at = (i: number, j: number) => (i < 0 || j < 0 || i >= nx || j >= ny ? 0 : covered[j * nx + i]);
  const W = nx + 1;
  const key = (i: number, j: number) => j * W + i;
  // directed edges keyed by start vertex; a vertex has at most two outgoing edges (checkerboard corner)
  const out = new Map<number, number[]>();
  const add = (i0: number, j0: number, i1: number, j1: number) => {
    const k = key(i0, j0);
    const list = out.get(k);
    if (list) list.push(key(i1, j1));
    else out.set(k, [key(i1, j1)]);
  };
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    if (!at(i, j)) continue;
    if (!at(i, j - 1)) add(i, j, i + 1, j);
    if (!at(i + 1, j)) add(i + 1, j, i + 1, j + 1);
    if (!at(i, j + 1)) add(i + 1, j + 1, i, j + 1);
    if (!at(i - 1, j)) add(i, j + 1, i, j);
  }
  const vi = (k: number) => k % W, vj = (k: number) => Math.floor(k / W);
  const rings: Pt[][] = [];
  for (const [start, list] of out) {
    while (list.length) {
      const ring: number[] = [start];
      let prev = start;
      let cur = list.pop()!;
      while (cur !== start) {
        ring.push(cur);
        const nexts = out.get(cur)!;
        let pick = 0;
        if (nexts.length > 1) {
          // at a corner shared by two diagonal cells, turn right so the regions stay apart
          const dx = vi(cur) - vi(prev), dy = vj(cur) - vj(prev);
          pick = nexts.findIndex((n) => (vi(n) - vi(cur)) * dy - (vj(n) - vj(cur)) * dx > 0);
          if (pick < 0) pick = 0;
        }
        const nxt = nexts.splice(pick, 1)[0];
        prev = cur;
        cur = nxt;
      }
      // drop collinear vertices
      const pts: Pt[] = [];
      for (let n = 0; n < ring.length; n++) {
        const a = ring[(n + ring.length - 1) % ring.length], b = ring[n], c = ring[(n + 1) % ring.length];
        const straight = (vi(a) === vi(b) && vi(b) === vi(c)) || (vj(a) === vj(b) && vj(b) === vj(c));
        if (!straight) pts.push({ x: xs[vi(b)], y: ys[vj(b)] });
      }
      if (pts.length >= 3) rings.push(pts);
    }
  }
  const outers = rings.filter((r) => ringArea(r) > 0).map((r) => ({ outer: r, holes: [] as Pt[][], a: ringArea(r) }));
  outers.sort((p, q) => p.a - q.a);
  for (const h of rings) {
    if (ringArea(h) >= 0) continue;
    // a point just inside the hole: right of its first edge (the uncovered side)
    const a = h[0], b = h[1];
    const len = Math.hypot(b.x - a.x, b.y - a.y) || 1;
    const p = { x: (a.x + b.x) / 2 + ((b.y - a.y) / len) * 0.25, y: (a.y + b.y) / 2 - ((b.x - a.x) / len) * 0.25 };
    const host = outers.find((o) => pointInRing(p, o.outer));
    if (host) host.holes.push(h);
  }
  return outers.map(({ outer, holes }) => ({ outer, holes }));
}

/** Outline of (∪ walls) − (∪ openings). */
export function wallOutline(walls: Rect[], openings: Rect[]): { segments: Seg[]; solids: Rect[]; regions: GridRegion[] } {
  const g = coverGrid(walls, openings);
  return { segments: gridBoundary(g), solids: gridRects(g), regions: gridRegions(g) };
}

/** Ring of width t just inside the outline of the union of pieces (parapets), minus keepOut. */
export function parapetRing(pieces: Rect[], t: number, keepOut: Rect[] = []): Rect[] {
  if (!pieces.length) return [];
  const B = bbox(pieces);
  const big = rect(B.x0 - 2 * t, B.y0 - 2 * t, B.x1 + 2 * t, B.y1 + 2 * t);
  const outside = gridRects(coverGrid([big], pieces)).map((r) => rect(r.x0 - t, r.y0 - t, r.x1 + t, r.y1 + t));
  const eroded = gridRects(coverGrid([big], outside));
  return gridRects(coverGrid(pieces, [...eroded, ...keepOut]));
}
