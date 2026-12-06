/**
 * Section views on a triangle mesh (ISO 128-40 / ISO 128-44 sections, ISO 128-50 hatching):
 *  - the material in front of the cutting plane is removed by exact half-space clipping of every
 *    triangle (full section), or of the quarter in front of the plane and on one side of the
 *    symmetry plane (half section, ISO 128-44: one half in section, the other as a view);
 *  - the cut face is rebuilt per part from the plane ∩ triangle segments, welded end to end into
 *    closed loops (tolerance-based, so CSG T-junction vertices still connect);
 *  - hatching is drawn as explicit narrow lines (not an SVG pattern) so it survives DXF export and
 *    printing; inside/outside by the even-odd rule, so holes in the cut face stay empty.
 * Hatch rule (ISO 128-50 general hatching): thin lines at 45°; adjacent parts differ in direction
 * and/or spacing; spacing chosen from the hatched area (values here are common practice, from
 * memory, unverified). Methodology: Scientific Tier (exact plane clipping), regression-tested in
 * src/tests/drawing-views-hlr.test.ts.
 */

export type P3 = [number, number, number];
export type P2 = [number, number];

export interface SectionTri { p0: P3; p1: P3; p2: P3; normal: P3; partId: string; color: string }

export interface SectionSpec {
  /** cutting plane x = x0 (world mm); material with x < x0 is removed (viewer on −X looking +X) */
  x0: number;
  /** half section: only the quarter with side·(z − zc) > 0 is cut away */
  half?: { zc: number; side: 1 | -1 };
}

const dot = (a: P3, b: P3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

/** Sutherland–Hodgman clip of a convex polygon to the half-space n·p ≥ d. */
export function clipPolygon(poly: P3[], n: P3, d: number): P3[] {
  const out: P3[] = [];
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    const da = dot(n, a) - d, db = dot(n, b) - d;
    if (da >= 0) out.push(a);
    if ((da >= 0) !== (db >= 0)) {
      const t = da / (da - db);
      out.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  return out;
}

const fan = (poly: P3[], src: SectionTri, out: SectionTri[]) => {
  for (let i = 1; i + 1 < poly.length; i++) {
    const a = poly[0], b = poly[i], c = poly[i + 1];
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2];
    const vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
    if (cx * cx + cy * cy + cz * cz < 1e-14) continue;
    out.push({ ...src, p0: a, p1: b, p2: c });
  }
};

/** Triangles left after removing the cut-away material, plus the plane ∩ mesh segments per part. */
export function clipForSection(tris: SectionTri[], spec0: SectionSpec): { kept: SectionTri[]; cuts: Map<string, Array<[P3, P3]>> } {
  // A plane through mesh vertices (e.g. exactly through hole axes, where wall vertices sit on it)
  // leaves in-plane edges that belong to no crossing triangle and break the cap loops. Shift it by a
  // sub-micron amount so every vertex lies strictly on one side (invisible at any drawing scale).
  const spec: SectionSpec = { ...spec0, x0: spec0.x0 + 1.37e-4 };
  const kept: SectionTri[] = [];
  const cuts = new Map<string, Array<[P3, P3]>>();
  const X: P3 = [1, 0, 0];
  const h = spec.half;
  const Zs: P3 = h ? [0, 0, h.side] : [0, 0, 1];
  for (const t of tris) {
    const poly: P3[] = [t.p0, t.p1, t.p2];
    const xs = [t.p0[0], t.p1[0], t.p2[0]];
    if (!h) {
      if (Math.min(...xs) >= spec.x0) { kept.push(t); continue; }
      if (Math.max(...xs) <= spec.x0) continue;
      fan(clipPolygon(poly, X, spec.x0), t, kept);
    } else {
      // keep: side·z ≤ side·zc (untouched half) ∪ (side·z ≥ side·zc ∧ x ≥ x0)
      const dz = h.side * h.zc;
      fan(clipPolygon(poly, [0, 0, -h.side], -dz), t, kept);
      fan(clipPolygon(clipPolygon(poly, Zs, dz), X, spec.x0), t, kept);
    }
    // plane ∩ triangle segment (only where the material is cut away)
    const ds = xs.map((x) => x - spec.x0);
    if (Math.min(...ds) < 0 && Math.max(...ds) > 0) {
      const pts: P3[] = [];
      for (let k = 0; k < 3; k++) {
        const a = poly[k], b = poly[(k + 1) % 3], da = ds[k], db = ds[(k + 1) % 3];
        if ((da < 0) !== (db < 0) && da !== db) {
          const s = da / (da - db);
          pts.push([spec.x0, a[1] + (b[1] - a[1]) * s, a[2] + (b[2] - a[2]) * s]);
        } else if (da === 0 && !pts.some((q) => q[1] === a[1] && q[2] === a[2])) pts.push([spec.x0, a[1], a[2]]);
      }
      if (pts.length >= 2) {
        let A = pts[0], B = pts[1];
        if (h) {
          // keep the part of the segment with side·z ≥ side·zc
          const fa = h.side * (A[2] - h.zc), fb = h.side * (B[2] - h.zc);
          if (fa < 0 && fb < 0) continue;
          if (fa < 0 || fb < 0) {
            const s = fa / (fa - fb);
            const M: P3 = [spec.x0, A[1] + (B[1] - A[1]) * s, A[2] + (B[2] - A[2]) * s];
            if (fa < 0) A = M; else B = M;
          }
        }
        const list = cuts.get(t.partId) || [];
        list.push([A, B]);
        cuts.set(t.partId, list);
      }
    }
  }
  return { kept, cuts };
}

/**
 * Weld 2D segments into polylines: endpoints closer than `tol` are the same vertex. Returns closed
 * loops (first point repeated implicitly) and leaves out dangling chains shorter than 3 points.
 */
export function weldLoops(segs: Array<[P2, P2]>, tol: number): P2[][] {
  const cell = Math.max(tol, 1e-9) * 2;
  const grid = new Map<string, number[]>();
  const verts: P2[] = [];
  const vid = (p: P2): number => {
    const gx = Math.floor(p[0] / cell), gy = Math.floor(p[1] / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) {
      const l = grid.get(`${gx + i},${gy + j}`);
      if (l) for (const k of l) if (Math.hypot(verts[k][0] - p[0], verts[k][1] - p[1]) <= tol) return k;
    }
    verts.push(p);
    const key = `${gx},${gy}`;
    (grid.get(key) || grid.set(key, []).get(key)!).push(verts.length - 1);
    return verts.length - 1;
  };
  const adj = new Map<number, number[]>();
  const edgeSeen = new Set<string>();
  for (const [a, b] of segs) {
    const ia = vid(a), ib = vid(b);
    if (ia === ib) continue;
    const k = ia < ib ? `${ia}|${ib}` : `${ib}|${ia}`;
    if (edgeSeen.has(k)) continue; // coincident duplicates (both sides of a CSG seam)
    edgeSeen.add(k);
    (adj.get(ia) || adj.set(ia, []).get(ia)!).push(ib);
    (adj.get(ib) || adj.set(ib, []).get(ib)!).push(ia);
  }
  const used = new Set<string>();
  const loops: P2[][] = [];
  for (const [start] of adj) {
    for (const first of adj.get(start)!) {
      const k0 = start < first ? `${start}|${first}` : `${first}|${start}`;
      if (used.has(k0)) continue;
      used.add(k0);
      const loop = [start, first];
      let prev = start, cur = first;
      for (let guard = 0; guard < 100000 && cur !== start; guard++) {
        const nb = (adj.get(cur) || []).filter((n) => !used.has(cur < n ? `${cur}|${n}` : `${n}|${cur}`));
        if (!nb.length) break;
        // prefer the straightest continuation when a vertex has more than two edges
        const pick = nb.length === 1 ? nb[0] : nb.reduce((best, n) => {
          const ang = (m: number) => {
            const ux = verts[cur][0] - verts[prev][0], uy = verts[cur][1] - verts[prev][1];
            const vx = verts[m][0] - verts[cur][0], vy = verts[m][1] - verts[cur][1];
            return (ux * vx + uy * vy) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
          };
          return ang(n) > ang(best) ? n : best;
        });
        used.add(cur < pick ? `${cur}|${pick}` : `${pick}|${cur}`);
        prev = cur; cur = pick;
        if (cur !== start) loop.push(cur);
      }
      if (cur === start && loop.length >= 3) loops.push(loop.map((i) => verts[i]));
    }
  }
  return loops;
}

/** Signed area (shoelace) of a closed 2D loop. */
export const loopArea = (l: P2[]) => l.reduce((s, p, i) => { const q = l[(i + 1) % l.length]; return s + p[0] * q[1] - q[0] * p[1]; }, 0) / 2;

/** Point-in-region by the even-odd rule over all loops of one part. */
export function insideEvenOdd(loops: P2[][], x: number, y: number): boolean {
  let inside = false;
  for (const l of loops) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
    const a = l[i], b = l[j];
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Hatch lines (even-odd fill of `loops`) at `angleDeg`, `spacing` apart, as [x0, y0, x1, y1]. */
export function hatchLines(loops: P2[][], angleDeg: number, spacing: number, phase = 0): Array<[number, number, number, number]> {
  if (!loops.length || !(spacing > 0)) return [];
  const a = (angleDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  // rotate by −a so hatch lines become horizontal scanlines
  const rot = loops.map((l) => l.map(([x, y]) => [x * c + y * s, -x * s + y * c] as P2));
  let y0 = Infinity, y1 = -Infinity;
  for (const l of rot) for (const p of l) { y0 = Math.min(y0, p[1]); y1 = Math.max(y1, p[1]); }
  const out: Array<[number, number, number, number]> = [];
  const start = Math.ceil((y0 - phase) / spacing) * spacing + phase;
  for (let y = start; y <= y1 && out.length < 4000; y += spacing) {
    const xs: number[] = [];
    for (const l of rot) for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
      const p = l[i], q = l[j];
      if ((p[1] > y) !== (q[1] > y)) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
    }
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] < 1e-6) continue;
      // rotate back by +a
      out.push([xs[k] * c - y * s, xs[k] * s + y * c, xs[k + 1] * c - y * s, xs[k + 1] * s + y * c]);
    }
  }
  return out;
}

/**
 * ISO 128-50 style per-part hatch: i-th part alternates 45° / 135° and steps the spacing so two
 * neighbours never share both. `areaMm2` scales the base spacing (larger areas, wider spacing).
 */
export function hatchStyleFor(i: number, areaMm2: number): { angle: number; spacingMm: number } {
  const base = areaMm2 > 20000 ? 4 : areaMm2 > 2000 ? 3 : areaMm2 > 200 ? 2 : 1.5;
  const angle = i % 2 === 0 ? 45 : 135;
  const spacingMm = base * (1 + 0.35 * (Math.floor(i / 2) % 3));
  return { angle, spacingMm };
}

/* ── Segment-soup variants: even-odd needs only the boundary pieces, not traced loops, so CSG
   T-junctions and near-coincident vertices cannot break the cut face. ── */

export type Seg2 = [P2, P2];

/** Point-in-region by the even-odd rule over boundary segments (half-open crossing rule). */
export function insideSegments(segs: Seg2[], x: number, y: number): boolean {
  let inside = false;
  for (const [a, b] of segs) {
    if ((a[1] > y) !== (b[1] > y) && x < ((b[0] - a[0]) * (y - a[1])) / (b[1] - a[1]) + a[0]) inside = !inside;
  }
  return inside;
}

/** Hatch lines of the even-odd region bounded by `segs`, at `angleDeg`, `spacing` apart. */
export function hatchSegments(segs: Seg2[], angleDeg: number, spacing: number, phase = 0): Array<[number, number, number, number]> {
  if (!segs.length || !(spacing > 0)) return [];
  const a = (angleDeg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const rot = segs.map(([p, q]) => [[p[0] * c + p[1] * s, -p[0] * s + p[1] * c], [q[0] * c + q[1] * s, -q[0] * s + q[1] * c]] as Seg2);
  let y0 = Infinity, y1 = -Infinity;
  for (const [p, q] of rot) { y0 = Math.min(y0, p[1], q[1]); y1 = Math.max(y1, p[1], q[1]); }
  const out: Array<[number, number, number, number]> = [];
  for (let y = Math.ceil((y0 - phase) / spacing) * spacing + phase; y <= y1 && out.length < 6000; y += spacing) {
    const xs: number[] = [];
    for (const [p, q] of rot) if ((p[1] > y) !== (q[1] > y)) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) {
      if (xs[k + 1] - xs[k] < 1e-6) continue;
      out.push([xs[k] * c - y * s, xs[k] * s + y * c, xs[k + 1] * c - y * s, xs[k + 1] * s + y * c]);
    }
  }
  return out;
}

/** Region area of an even-odd segment soup, by scanline integration (orientation-free). */
export function segmentsArea(segs: Seg2[], samples = 400): number {
  if (!segs.length) return 0;
  let y0 = Infinity, y1 = -Infinity;
  for (const [p, q] of segs) { y0 = Math.min(y0, p[1], q[1]); y1 = Math.max(y1, p[1], q[1]); }
  const h = (y1 - y0) / samples;
  let area = 0;
  for (let i = 0; i < samples; i++) {
    const y = y0 + (i + 0.5) * h;
    const xs: number[] = [];
    for (const [p, q] of segs) if ((p[1] > y) !== (q[1] > y)) xs.push(p[0] + ((y - p[1]) * (q[0] - p[0])) / (q[1] - p[1]));
    xs.sort((m, n) => m - n);
    for (let k = 0; k + 1 < xs.length; k += 2) area += (xs[k + 1] - xs[k]) * h;
  }
  return area;
}

/** Drop exact / near duplicates (both triangles of a CSG seam can report the same piece). */
export function dedupeSegments(segs: Seg2[], tol: number): Seg2[] {
  const seen = new Set<string>();
  const q = (v: number) => Math.round(v / Math.max(tol, 1e-9));
  const out: Seg2[] = [];
  for (const [a, b] of segs) {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) < tol * 0.1) continue;
    const ka = `${q(a[0])},${q(a[1])}`, kb = `${q(b[0])},${q(b[1])}`;
    const k = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
    if (seen.has(k)) continue;
    seen.add(k);
    out.push([a, b]);
  }
  return out;
}
