/**
 * Small closed test / sample surfaces in mm (box, cylinder, L-bracket with a hole).
 * Used by the benchmarks, the tests and the /fea sample parts. Pure TypeScript.
 */

import type { SurfaceMesh } from './types';

/** Axis-aligned box [x0,x1]×[y0,y1]×[z0,z1], 12 outward triangles. */
export function boxSurface(x0: number, y0: number, z0: number, x1: number, y1: number, z1: number): SurfaceMesh {
  const p = [
    x0, y0, z0, x1, y0, z0, x1, y1, z0, x0, y1, z0,
    x0, y0, z1, x1, y0, z1, x1, y1, z1, x0, y1, z1,
  ];
  const f = [
    0, 2, 1, 0, 3, 2, // z0
    4, 5, 6, 4, 6, 7, // z1
    0, 1, 5, 0, 5, 4, // y0
    3, 7, 6, 3, 6, 2, // y1
    0, 4, 7, 0, 7, 3, // x0
    1, 2, 6, 1, 6, 5, // x1
  ];
  return { positions: Float64Array.from(p), indices: Uint32Array.from(f) };
}

/** Closed cylinder along +z from z0 to z1, radius r, centre (cx, cy). */
export function cylinderSurface(cx: number, cy: number, r: number, z0: number, z1: number, segments = 48): SurfaceMesh {
  const p: number[] = [];
  const f: number[] = [];
  for (let i = 0; i < segments; i++) {
    const a = (2 * Math.PI * i) / segments;
    p.push(cx + r * Math.cos(a), cy + r * Math.sin(a), z0);
    p.push(cx + r * Math.cos(a), cy + r * Math.sin(a), z1);
  }
  const c0 = p.length / 3; p.push(cx, cy, z0);
  const c1 = p.length / 3; p.push(cx, cy, z1);
  for (let i = 0; i < segments; i++) {
    const j = (i + 1) % segments;
    const a0 = 2 * i, a1 = 2 * i + 1, b0 = 2 * j, b1 = 2 * j + 1;
    f.push(a0, b0, b1, a0, b1, a1); // side, outward
    f.push(c0, b0, a0); // bottom (normal −z)
    f.push(c1, a1, b1); // top (normal +z)
  }
  return { positions: Float64Array.from(p), indices: Uint32Array.from(f) };
}

/**
 * Extrude a closed 2-D outline (counter-clockwise, xy) with optional circular holes along
 * +z by `depth`. The cap is triangulated by ear clipping after bridging the holes.
 */
export function extrudeOutline(outline: [number, number][], holes: { cx: number; cy: number; r: number; segments?: number }[], depth: number): SurfaceMesh {
  const loops: [number, number][][] = [outline];
  for (const hl of holes) {
    const n = hl.segments ?? 32;
    const loop: [number, number][] = [];
    for (let i = n - 1; i >= 0; i--) { // clockwise
      const a = (2 * Math.PI * i) / n;
      loop.push([hl.cx + hl.r * Math.cos(a), hl.cy + hl.r * Math.sin(a)]);
    }
    loops.push(loop);
  }
  const poly = bridgeHoles(loops);
  const capTris = earClip(poly);
  const p: number[] = [];
  const f: number[] = [];
  const n = poly.length;
  for (const [x, y] of poly) p.push(x, y, 0);
  for (const [x, y] of poly) p.push(x, y, depth);
  for (const [a, b, c] of capTris) {
    f.push(a, c, b); // bottom, −z
    f.push(n + a, n + b, n + c); // top, +z
  }
  // side walls of every original loop (use loop vertices directly for clean quads)
  const base = p.length / 3;
  let off = base;
  for (const loop of loops) {
    const m = loop.length;
    for (const [x, y] of loop) p.push(x, y, 0, x, y, depth);
    for (let i = 0; i < m; i++) {
      const j = (i + 1) % m;
      const a0 = off + 2 * i, a1 = a0 + 1, b0 = off + 2 * j, b1 = b0 + 1;
      f.push(a0, b0, b1, a0, b1, a1);
    }
    off += 2 * m;
  }
  return { positions: Float64Array.from(p), indices: Uint32Array.from(f) };
}

/** L-bracket: two legs of length `leg`, thickness t, inner fillet r, width w (along z). */
export function bracketSurface(leg = 80, t = 8, w = 40, r = 6): SurfaceMesh {
  const outline: [number, number][] = [[0, 0], [leg, 0], [leg, t], [t + r, t]];
  const n = 8;
  for (let i = 1; i < n; i++) {
    const a = 1.5 * Math.PI - (i / n) * 0.5 * Math.PI; // 270° → 180°
    outline.push([t + r + r * Math.cos(a), t + r + r * Math.sin(a)]);
  }
  outline.push([t, t + r], [t, leg], [0, leg]);
  return extrudeOutline(outline, [], w);
}

/** Lever arm: stadium outline between centres (0,0) and (L,0), end radius R, holes radius r. */
export function leverSurface(L = 120, R = 15, r = 6, t = 10): SurfaceMesh {
  const outline: [number, number][] = [];
  const n = 24;
  for (let i = 0; i <= n; i++) { const a = -Math.PI / 2 + (i / n) * Math.PI; outline.push([L + R * Math.cos(a), R * Math.sin(a)]); }
  for (let i = 0; i <= n; i++) { const a = Math.PI / 2 + (i / n) * Math.PI; outline.push([R * Math.cos(a), R * Math.sin(a)]); }
  return extrudeOutline(outline, [{ cx: 0, cy: 0, r, segments: 32 }, { cx: L, cy: 0, r, segments: 32 }], t);
}

/** Plate with a central circular hole (Kirsch problem), size a×b, thickness t. */
export function plateWithHoleSurface(a: number, b: number, t: number, r: number, segments = 48): SurfaceMesh {
  return extrudeOutline([[-a / 2, -b / 2], [a / 2, -b / 2], [a / 2, b / 2], [-a / 2, b / 2]], [{ cx: 0, cy: 0, r, segments }], t);
}

// ── 2-D polygon helpers ────────────────────────────────────────────────────

function bridgeHoles(loops: [number, number][][]): [number, number][] {
  let outer = loops[0].slice();
  const holes = loops.slice(1).sort((p, q) => Math.max(...q.map((v) => v[0])) - Math.max(...p.map((v) => v[0])));
  for (const hole of holes) {
    // rightmost hole vertex → visible outer vertex with the smallest distance to the right
    let hi = 0;
    for (let i = 1; i < hole.length; i++) if (hole[i][0] > hole[hi][0]) hi = i;
    const [hx, hy] = hole[hi];
    let best = -1, bestD = Infinity;
    for (let i = 0; i < outer.length; i++) {
      const [ox, oy] = outer[i];
      if (ox < hx) continue;
      const d = (ox - hx) ** 2 + (oy - hy) ** 2;
      if (d < bestD && visible(outer, hole, hx, hy, ox, oy)) { bestD = d; best = i; }
    }
    if (best < 0) best = 0;
    const h = [...hole.slice(hi), ...hole.slice(0, hi + 1)];
    outer = [...outer.slice(0, best + 1), ...h, outer[best], ...outer.slice(best + 1)];
  }
  return outer;
}

function visible(outer: [number, number][], hole: [number, number][], ax: number, ay: number, bx: number, by: number): boolean {
  const segs = [outer, hole];
  for (const loop of segs) {
    for (let i = 0; i < loop.length; i++) {
      const p = loop[i], q = loop[(i + 1) % loop.length];
      if ((p[0] === bx && p[1] === by) || (q[0] === bx && q[1] === by) || (p[0] === ax && p[1] === ay) || (q[0] === ax && q[1] === ay)) continue;
      if (segmentsCross(ax, ay, bx, by, p[0], p[1], q[0], q[1])) return false;
    }
  }
  return true;
}

function segmentsCross(ax: number, ay: number, bx: number, by: number, cx: number, cy: number, dx: number, dy: number): boolean {
  const o = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) => (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const d1 = o(ax, ay, bx, by, cx, cy), d2 = o(ax, ay, bx, by, dx, dy);
  const d3 = o(cx, cy, dx, dy, ax, ay), d4 = o(cx, cy, dx, dy, bx, by);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

function earClip(poly: [number, number][]): [number, number, number][] {
  const idx = poly.map((_, i) => i);
  const out: [number, number, number][] = [];
  const area2 = (a: number, b: number, c: number) =>
    (poly[b][0] - poly[a][0]) * (poly[c][1] - poly[a][1]) - (poly[b][1] - poly[a][1]) * (poly[c][0] - poly[a][0]);
  const inTri = (p: number, a: number, b: number, c: number) => {
    if (poly[p][0] === poly[a][0] && poly[p][1] === poly[a][1]) return false;
    if (poly[p][0] === poly[b][0] && poly[p][1] === poly[b][1]) return false;
    if (poly[p][0] === poly[c][0] && poly[p][1] === poly[c][1]) return false;
    return area2(a, b, p) >= 0 && area2(b, c, p) >= 0 && area2(c, a, p) >= 0;
  };
  let guard = 0;
  while (idx.length > 3 && guard++ < 100000) {
    let clipped = false;
    for (let i = 0; i < idx.length; i++) {
      const a = idx[(i + idx.length - 1) % idx.length], b = idx[i], c = idx[(i + 1) % idx.length];
      if (area2(a, b, c) <= 0) continue;
      let ear = true;
      for (const p of idx) {
        if (p === a || p === b || p === c) continue;
        if (inTri(p, a, b, c)) { ear = false; break; }
      }
      if (!ear) continue;
      out.push([a, b, c]);
      idx.splice(i, 1);
      clipped = true;
      break;
    }
    if (!clipped) break;
  }
  if (idx.length === 3) out.push([idx[0], idx[1], idx[2]]);
  return out;
}
