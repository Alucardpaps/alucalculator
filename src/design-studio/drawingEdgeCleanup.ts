/**
 * Edge clean-up for orthographic projection of tessellated solids — pure geometry, no DOM.
 *
 * Tessellated meshes that are not welded (CSG seams, folded sheet-metal strips, T-junctions)
 * leave mesh edges with only one adjacent triangle in the edge map. Drawn as outlines they show
 * the tessellation as stray short lines. ISO 128-2 / ISO 128-30 views show only visible outlines,
 * edges (creases) and silhouettes, so:
 *  - an unpaired edge that overlaps a collinear unpaired edge of a neighbouring triangle is a
 *    seam; it is kept only when the two faces meet at a crease (normals differ by more than the
 *    crease angle), otherwise it is dropped (smooth continuation, e.g. across a bend);
 *  - visible segments that are collinear and touching are merged into one line.
 * Heuristic Tier (geometric rules), verified by src/tests/drawing-flat-pattern.test.ts.
 */

export type P3 = [number, number, number];

export interface OpenEdge { key: number; a: P3; b: P3; n: P3 }

const sub3 = (a: P3, b: P3): P3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot3 = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len3 = (a: P3) => Math.hypot(a[0], a[1], a[2]);

/**
 * Keys of unpaired edges that are smooth seams (overlapping collinear partner within the
 * crease angle). `creaseCos` = cos(crease angle); 0.85 ≈ 32° matches the feature-edge rule.
 */
export function smoothSeamKeys(edges: OpenEdge[], creaseCos = 0.85, tol = 0.05): Set<number> {
  const drop = new Set<number>();
  if (edges.length < 2) return drop;
  // bucket by canonical line direction + closest point to the origin (coarse), verify exactly
  const q = (v: number, s: number) => Math.round(v / s);
  const buckets = new Map<string, OpenEdge[]>();
  const info = new Map<number, { d: P3; L: number }>();
  for (const e of edges) {
    let d = sub3(e.b, e.a);
    const L = len3(d);
    if (L < 1e-9) continue;
    d = [d[0] / L, d[1] / L, d[2] / L];
    const big = Math.abs(d[0]) >= Math.abs(d[1]) && Math.abs(d[0]) >= Math.abs(d[2]) ? 0 : Math.abs(d[1]) >= Math.abs(d[2]) ? 1 : 2;
    if (d[big] < 0) d = [-d[0], -d[1], -d[2]];
    info.set(e.key, { d, L });
    const t = dot3(e.a, d);
    const c: P3 = [e.a[0] - d[0] * t, e.a[1] - d[1] * t, e.a[2] - d[2] * t];
    const key = `${q(d[0], 0.02)},${q(d[1], 0.02)},${q(d[2], 0.02)}|${q(c[0], 0.5)},${q(c[1], 0.5)},${q(c[2], 0.5)}`;
    const list = buckets.get(key);
    if (list) list.push(e); else buckets.set(key, [e]);
  }
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    for (const e of list) {
      const ie = info.get(e.key)!;
      const t0 = dot3(e.a, ie.d), t1 = dot3(e.b, ie.d);
      const lo = Math.min(t0, t1), hi = Math.max(t0, t1);
      for (const o of list) {
        if (o === e) continue;
        const io = info.get(o.key)!;
        if (Math.abs(dot3(ie.d, io.d)) < 0.9995) continue;
        // o must lie on e's line
        const r = sub3(o.a, e.a);
        const off = sub3(r, [ie.d[0] * dot3(r, ie.d), ie.d[1] * dot3(r, ie.d), ie.d[2] * dot3(r, ie.d)]);
        if (len3(off) > tol) continue;
        const u0 = dot3(o.a, ie.d), u1 = dot3(o.b, ie.d);
        const overlap = Math.min(hi, Math.max(u0, u1)) - Math.max(lo, Math.min(u0, u1));
        if (overlap <= tol) continue;
        if (Math.abs(dot3(e.n, o.n)) >= creaseCos && dot3(e.n, o.n) > 0) { drop.add(e.key); break; }
      }
    }
  }
  return drop;
}

export type Seg2 = [number, number, number, number];

/** Merge collinear, touching / overlapping 2D segments (sheet units). */
export function mergeCollinearSegments(segs: Seg2[], distTol = 0.3, gapTol = 0.6, angTolDeg = 0.6): Seg2[] {
  const groups = new Map<string, Array<{ t0: number; t1: number; d: [number, number]; c: number; ang: number }>>();
  const angStep = angTolDeg;
  for (const [x0, y0, x1, y1] of segs) {
    let dx = x1 - x0, dy = y1 - y0;
    const L = Math.hypot(dx, dy);
    if (L < 1e-6) continue;
    dx /= L; dy /= L;
    if (dx < -1e-9 || (Math.abs(dx) <= 1e-9 && dy < 0)) { dx = -dx; dy = -dy; }
    const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
    const c = -dy * x0 + dx * y0; // signed distance of the line from the origin
    const key = `${Math.round(ang / angStep)}|${Math.round(c / distTol)}`;
    const t0 = dx * x0 + dy * y0, t1 = dx * x1 + dy * y1;
    const g = groups.get(key);
    const rec = { t0: Math.min(t0, t1), t1: Math.max(t0, t1), d: [dx, dy] as [number, number], c, ang };
    if (g) g.push(rec); else groups.set(key, [rec]);
  }
  const out: Seg2[] = [];
  for (const g of groups.values()) {
    g.sort((a, b) => a.t0 - b.t0);
    let cur = { ...g[0] };
    const emit = (r: typeof cur) => {
      const [dx, dy] = r.d;
      // point on the line: c·n + t·d with n = (−dy, dx)
      const nx = -dy, ny = dx;
      out.push([nx * r.c + dx * r.t0, ny * r.c + dy * r.t0, nx * r.c + dx * r.t1, ny * r.c + dy * r.t1]);
    };
    for (let i = 1; i < g.length; i++) {
      const r = g[i];
      if (r.t0 <= cur.t1 + gapTol) cur.t1 = Math.max(cur.t1, r.t1);
      else { emit(cur); cur = { ...r }; }
    }
    emit(cur);
  }
  return out;
}
