/**
 * Folded sheet metal mesh built from the flat pattern, as a closed manifold solid.
 *
 * The flat region is cut into pieces along the bend tangent lines: the base / flat parts, the flat
 * straights of every flange and the bend zones, which are divided into evenly spaced strips along
 * the arc (segments from the bend angle) and into cells along the bend axis so that no triangle is
 * a sliver. Cut-outs that cross a piece boundary are subtracted from the piece, cut-outs inside a
 * piece become its holes; overlapping cut-outs have been merged into one opening before. A
 * conforming pass inserts every vertex of a neighbouring piece that lies on a piece edge (no
 * T-junctions), each piece is triangulated on its own, and every vertex is mapped through the fold
 * map onto the top and bottom faces. Outline and opening edges become wall strips of exactly the
 * sheet thickness (normal cut) built from the same vertices, so the solid is watertight.
 * Pure arrays (no React / DOM). Units: mm, world axes (x, height, −flat y).
 */
import * as THREE from 'three';
import { foldPoint, type SmElement, type SmModel, type SmResult } from './model';
import { area2, ccw, classifyPoint, distToSegment, polyOp, subtractAll, type Poly, type V2 } from './geom2d';

export interface FoldedMesh {
  /** world positions, non-indexed triangles (9 floats per triangle) */
  positions: Float32Array;
  /** flat-pattern coordinates of every vertex (6 floats per triangle) */
  flat: Float32Array;
  triangleCount: number;
  /** outline and opening edges of the folded part as line segments (top and bottom face), world mm */
  edges: Float32Array;
}

/** Degrees per strip of a bend arc. */
export const BEND_STEP_DEG = 10;

interface Piece { contour: Poly; holes: Poly[] }

const framePt = (el: SmElement, b: number, x: number): V2 => ({ x: el.frame.origin.x + el.frame.t.x * b + el.frame.n.x * x, y: el.frame.origin.y + el.frame.t.y * b + el.frame.n.y * x });
const bboxOf = (p: Poly) => ({ x0: Math.min(...p.map((q) => q.x)), x1: Math.max(...p.map((q) => q.x)), y0: Math.min(...p.map((q) => q.y)), y1: Math.max(...p.map((q) => q.y)) });
const overlap = (a: ReturnType<typeof bboxOf>, b: ReturnType<typeof bboxOf>) => a.x0 <= b.x1 + 1e-6 && b.x0 <= a.x1 + 1e-6 && a.y0 <= b.y1 + 1e-6 && b.y0 <= a.y1 + 1e-6;
const areaOf = (polys: Poly[]) => polys.reduce((s, p) => s + Math.abs(area2(p)), 0);

/** a ∩ b for simple polygons. */
function intersect(a: Poly, b: Poly): Poly[] {
  const rest = polyOp(a, b, 'diff');
  if (!rest.length) return [ccw(a)];
  // a − (a − b): subtract each leftover piece from a
  return subtractAll([ccw(a)], rest);
}

export function buildFoldedMesh(model: SmModel, res: SmResult, maxEdge = 2): FoldedMesh {
  void maxEdge;
  const outlines = res.outline;
  const openings = mergedOpenings(res);

  // 1. pieces from the bend / straight rectangles
  const quads: Array<{ poly: Poly; bb: ReturnType<typeof bboxOf> }> = [];
  const cells: Poly[] = [];
  const straights: Poly[] = [];
  for (const el of res.elements) {
    const alpha = el.calc.alpha;
    const n = Math.max(2, Math.ceil(alpha / BEND_STEP_DEG));
    const slab = (el.ex - el.sx) / n;
    const bStep = Math.min(10, Math.max(2, slab * 8));
    const nb = Math.max(1, Math.ceil((el.hi - el.lo) / bStep));
    for (let i = 0; i < n; i++) for (let j = 0; j < nb; j++) {
      const x0 = el.sx + i * slab, x1 = el.sx + (i + 1) * slab, b0 = el.lo + ((el.hi - el.lo) * j) / nb, b1 = el.lo + ((el.hi - el.lo) * (j + 1)) / nb;
      cells.push(ccw([framePt(el, b0, x0), framePt(el, b1, x0), framePt(el, b1, x1), framePt(el, b0, x1)]));
    }
    const end = Math.max(el.endX, el.ex + 0.01);
    if (end - el.ex > 1e-6) straights.push(ccw([framePt(el, el.lo, el.ex), framePt(el, el.hi, el.ex), framePt(el, el.hi, end), framePt(el, el.lo, end)]));
    quads.push({ poly: ccw([framePt(el, el.lo, el.sx), framePt(el, el.hi, el.sx), framePt(el, el.hi, end), framePt(el, el.lo, end)]), bb: bboxOf([framePt(el, el.lo, el.sx), framePt(el, el.hi, el.sx), framePt(el, el.hi, end), framePt(el, el.lo, end)]) });
  }

  // outline / opening edges (for the cheap "does this cell touch a boundary" test and wall detection)
  const loops: Poly[] = [...outlines, ...openings];
  const bedges: Array<{ a: V2; b: V2; x0: number; x1: number; y0: number; y1: number }> = [];
  for (const L of loops) for (let i = 0; i < L.length; i++) { const a = L[i], b = L[(i + 1) % L.length]; bedges.push({ a, b, x0: Math.min(a.x, b.x), x1: Math.max(a.x, b.x), y0: Math.min(a.y, b.y), y1: Math.max(a.y, b.y) }); }
  const touchesBoundary = (bb: ReturnType<typeof bboxOf>) => bedges.some((e) => e.x0 <= bb.x1 + 1e-6 && e.x1 >= bb.x0 - 1e-6 && e.y0 <= bb.y1 + 1e-6 && e.y1 >= bb.y0 - 1e-6);

  const pieces: Piece[] = [];
  const addPiece = (poly: Poly) => {
    const bb = bboxOf(poly);
    const crossing: Poly[] = [], inside: Poly[] = [];
    for (const o of openings) {
      if (!overlap(bb, bboxOf(o))) continue;
      const allIn = o.every((p) => classifyPoint(p, poly) > 0);
      const anyIn = o.some((p) => classifyPoint(p, poly) >= 0) || poly.some((p) => classifyPoint(p, o) >= 0);
      if (allIn && !edgesCross(o, poly)) inside.push(o);
      else if (anyIn || edgesCross(o, poly)) crossing.push(o);
    }
    const bodies = crossing.length ? subtractAll([poly], crossing) : [poly];
    for (const b of bodies) {
      const bb2 = bboxOf(b);
      pieces.push({ contour: ccw(b), holes: inside.filter((o) => overlap(bb2, bboxOf(o)) && o.every((p) => classifyPoint(p, b) > 0)).map((o) => [...ccw(o)].reverse()) });
    }
  };

  // flat parts (base, flange straights) are cut on a regular grid so that no triangle is a sliver
  const G = 10;
  const gridCells = (poly: Poly): Poly[] => {
    const bb = bboxOf(poly);
    const edgesOfPoly = poly.map((p, i) => { const q = poly[(i + 1) % poly.length]; return { x0: Math.min(p.x, q.x), x1: Math.max(p.x, q.x), y0: Math.min(p.y, q.y), y1: Math.max(p.y, q.y) }; });
    const out: Poly[] = [];
    for (let gx = Math.floor(bb.x0 / G); gx * G < bb.x1; gx++) for (let gy = Math.floor(bb.y0 / G); gy * G < bb.y1; gy++) {
      const c: Poly = [{ x: gx * G, y: gy * G }, { x: (gx + 1) * G, y: gy * G }, { x: (gx + 1) * G, y: (gy + 1) * G }, { x: gx * G, y: (gy + 1) * G }];
      const cb = { x0: gx * G, x1: (gx + 1) * G, y0: gy * G, y1: (gy + 1) * G };
      if (cb.x1 < bb.x0 || cb.x0 > bb.x1 || cb.y1 < bb.y0 || cb.y0 > bb.y1) continue;
      const touches = edgesOfPoly.some((e) => e.x0 <= cb.x1 + 1e-6 && e.x1 >= cb.x0 - 1e-6 && e.y0 <= cb.y1 + 1e-6 && e.y1 >= cb.y0 - 1e-6);
      if (!touches && c.every((p) => classifyPoint(p, poly) > 0)) out.push(c);
      else if (!touches) continue;
      else intersect(c, poly).forEach((q) => out.push(q));
    }
    return out;
  };
  // base: outline minus every element rectangle
  for (const outline of outlines) {
    let base: Poly[] = [ccw(outline)];
    for (const q of quads) base = base.flatMap((p) => (overlap(bboxOf(p), q.bb) ? polyOp(p, q.poly, 'diff') : [p]));
    base.flatMap(gridCells).forEach(addPiece);
  }
  // flat straights (clipped to the outline)
  for (const s of straights) for (const outline of outlines) if (overlap(bboxOf(s), bboxOf(outline))) intersect(s, outline).flatMap(gridCells).forEach(addPiece);
  // bend cells: untouched cells go in as they are
  for (const c of cells) {
    const bb = bboxOf(c);
    if (!touchesBoundary(bb) && outlines.some((o) => c.every((p) => classifyPoint(p, o) > 0))) addPiece(c);
    else for (const outline of outlines) if (overlap(bb, bboxOf(outline))) intersect(c, outline).forEach(addPiece);
  }

  // 2. conforming pass: vertices of other pieces that lie on a piece edge are inserted into it
  const cell = 2;
  const grid = new Map<string, V2[]>();
  const gk = (x: number, y: number) => `${Math.floor(x / cell)}|${Math.floor(y / cell)}`;
  const seen = new Set<string>();
  const vkey = (p: V2) => `${Math.round(p.x * 1e5)}|${Math.round(p.y * 1e5)}`;
  for (const pc of pieces) for (const L of [pc.contour, ...pc.holes]) for (const p of L) {
    const k = vkey(p); if (seen.has(k)) continue; seen.add(k);
    const g = gk(p.x, p.y); (grid.get(g) || grid.set(g, []).get(g)!).push(p);
  }
  const conform = (L: Poly): Poly => {
    const out: Poly = [];
    for (let i = 0; i < L.length; i++) {
      const a = L[i], b = L[(i + 1) % L.length];
      out.push(a);
      const x0 = Math.min(a.x, b.x) - 1e-5, x1 = Math.max(a.x, b.x) + 1e-5, y0 = Math.min(a.y, b.y) - 1e-5, y1 = Math.max(a.y, b.y) + 1e-5;
      const found: Array<{ t: number; p: V2 }> = [];
      for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gy = Math.floor(y0 / cell); gy <= Math.floor(y1 / cell); gy++) {
        for (const p of grid.get(`${gx}|${gy}`) || []) {
          if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
          if (Math.hypot(p.x - a.x, p.y - a.y) < 1e-5 || Math.hypot(p.x - b.x, p.y - b.y) < 1e-5) continue;
          if (distToSegment(p, a, b) > 1e-5) continue;
          const dx = b.x - a.x, dy = b.y - a.y;
          found.push({ t: ((p.x - a.x) * dx + (p.y - a.y) * dy) / (dx * dx + dy * dy), p });
        }
      }
      found.sort((u, v) => u.t - v.t).forEach((f) => out.push(f.p));
    }
    return out;
  };

  // earcut drops collinear vertices, which would reopen a T-junction: split triangles at any grid vertex on an edge
  const vertexOnEdge = (a: V2, b: V2): V2 | null => {
    const x0 = Math.min(a.x, b.x) - 1e-5, x1 = Math.max(a.x, b.x) + 1e-5, y0 = Math.min(a.y, b.y) - 1e-5, y1 = Math.max(a.y, b.y) + 1e-5;
    for (let gx = Math.floor(x0 / cell); gx <= Math.floor(x1 / cell); gx++) for (let gy = Math.floor(y0 / cell); gy <= Math.floor(y1 / cell); gy++) {
      for (const p of grid.get(`${gx}|${gy}`) || []) {
        if (p.x < x0 || p.x > x1 || p.y < y0 || p.y > y1) continue;
        if (Math.hypot(p.x - a.x, p.y - a.y) < 1e-5 || Math.hypot(p.x - b.x, p.y - b.y) < 1e-5) continue;
        if (distToSegment(p, a, b) < 1e-5) return p;
      }
    }
    return null;
  };
  const conformingTris = (a: V2, b: V2, c: V2, depth = 0): Array<[V2, V2, V2]> => {
    if (depth < 40) {
      const vab = vertexOnEdge(a, b);
      if (vab) return [...conformingTris(a, vab, c, depth + 1), ...conformingTris(vab, b, c, depth + 1)];
      const vbc = vertexOnEdge(b, c);
      if (vbc) return [...conformingTris(a, b, vbc, depth + 1), ...conformingTris(a, vbc, c, depth + 1)];
      const vca = vertexOnEdge(c, a);
      if (vca) return [...conformingTris(a, b, vca, depth + 1), ...conformingTris(vca, b, c, depth + 1)];
    }
    return [[a, b, c]];
  };

  // 3. triangulate every piece, fold, emit
  const pos: number[] = [], flat: number[] = [], edges: number[] = [];
  const push = (w: { x: number; y: number; z: number }, p: V2) => { pos.push(w.x, w.y, w.z); flat.push(p.x, p.y); };
  const onBoundary = (a: V2, b: V2) => {
    const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
    return loops.some((L) => { for (let i = 0; i < L.length; i++) if (distToSegment(m, L[i], L[(i + 1) % L.length]) < 1e-4) return true; return false; });
  };
  const fold = new Map<string, [ReturnType<typeof foldPoint>, ReturnType<typeof foldPoint>]>();
  const fp = (p: V2) => {
    const k = vkey(p);
    let f = fold.get(k);
    if (!f) { f = [foldPoint(model, res, p, 0), foldPoint(model, res, p, 1)]; fold.set(k, f); }
    return f;
  };
  for (const pc of pieces) {
    const contour = conform(pc.contour);
    const holes = pc.holes.map(conform);
    const all = [...contour, ...holes.flat()];
    const tris = THREE.ShapeUtils.triangulateShape(contour.map((p) => new THREE.Vector2(p.x, p.y)), holes.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y))));
    for (const [i, j, k] of tris) {
      let [a, b, c] = [all[i], all[j], all[k]];
      if ((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y) < 0) [b, c] = [c, b];
      for (const [p, q, r] of conformingTris(a, b, c)) {
        if (Math.abs((q.x - p.x) * (r.y - p.y) - (r.x - p.x) * (q.y - p.y)) < 1e-9) continue;
        const [A, B, C] = [fp(p), fp(q), fp(r)];
        push(A[0], p); push(B[0], q); push(C[0], r);
        push(A[1], p); push(C[1], r); push(B[1], q);
      }
    }
    // walls and edge lines along the real boundary (contour CCW, holes CW: material on the left)
    for (const L of [contour, ...holes]) {
      for (let i = 0; i < L.length; i++) {
        const p = L[i], q = L[(i + 1) % L.length];
        if (!onBoundary(p, q)) continue;
        const [P, Q] = [fp(p), fp(q)];
        push(P[0], p); push(Q[1], q); push(Q[0], q);
        push(P[0], p); push(P[1], p); push(Q[1], q);
        for (const s of [0, 1] as const) edges.push(P[s].x, P[s].y, P[s].z, Q[s].x, Q[s].y, Q[s].z);
      }
    }
  }
  return { positions: new Float32Array(pos), flat: new Float32Array(flat), triangleCount: pos.length / 9, edges: new Float32Array(edges) };
}

function edgesCross(a: Poly, b: Poly): boolean {
  for (let i = 0; i < a.length; i++) {
    const p = a[i], q = a[(i + 1) % a.length];
    for (let j = 0; j < b.length; j++) {
      const r = b[j], s = b[(j + 1) % b.length];
      const d = (q.x - p.x) * (s.y - r.y) - (q.y - p.y) * (s.x - r.x);
      if (Math.abs(d) < 1e-12) continue;
      const t = ((r.x - p.x) * (s.y - r.y) - (r.y - p.y) * (s.x - r.x)) / d, u = ((r.x - p.x) * (q.y - p.y) - (r.y - p.y) * (q.x - p.x)) / d;
      if (t > 1e-9 && t < 1 - 1e-9 && u > 1e-9 && u < 1 - 1e-9) return true;
    }
  }
  return false;
}

const openingCache = new WeakMap<SmResult, Poly[]>();
/** Cut-outs with overlapping ones merged into a single opening. */
export function mergedOpenings(res: SmResult): Poly[] {
  const hit = openingCache.get(res);
  if (hit) return hit;
  let acc: Poly[] = [];
  for (const c of res.cutLoops) {
    let merged: Poly[] = [ccw(c.poly)];
    const rest: Poly[] = [];
    for (const p of acc) {
      const next: Poly[] = [];
      let touched = false;
      for (const m of merged) {
        const u = overlap(bboxOf(p), bboxOf(m)) ? polyOp(p, m, 'union') : [p, m];
        if (u.length === 1) { next.push(u[0]); touched = true; } else next.push(m);
      }
      if (touched) merged = next; else rest.push(p);
    }
    acc = [...rest, ...merged];
  }
  openingCache.set(res, acc);
  return acc;
}

/** Outline and opening edges of the folded part (cached per regeneration). */
const edgeCache = new WeakMap<SmResult, Float32Array>();
export function foldedEdgeSegments(model: SmModel, res: SmResult): Float32Array {
  let e = edgeCache.get(res);
  if (!e) { e = buildFoldedMesh(model, res).edges; edgeCache.set(res, e); }
  return e;
}

/** Volume (mm³) of the folded mesh by signed tetrahedra — equals flat area × thickness (bends aside). */
export function meshVolume(m: Pick<FoldedMesh, 'positions'>): number {
  let v = 0;
  const p = m.positions;
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i], ay = p[i + 1], az = p[i + 2], bx = p[i + 3], by = p[i + 4], bz = p[i + 5], cx = p[i + 6], cy = p[i + 7], cz = p[i + 8];
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(v);
}

export { areaOf };
