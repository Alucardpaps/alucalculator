/**
 * Folded sheet metal mesh built from the flat pattern: the flat outline (with cut-out holes) is
 * triangulated, triangles inside bend zones are subdivided, and every vertex is mapped through the
 * fold map of model.ts onto the top and bottom faces; outline and hole edges become wall strips.
 * Holes and slots therefore fold exactly as they sit in the flat pattern, across bends included.
 * Pure arrays (no React / DOM). Units: mm, world axes (x, height, −flat y).
 */
import * as THREE from 'three';
import { foldPoint, type SmModel, type SmResult } from './model';
import type { V2 } from './geom2d';

export interface FoldedMesh {
  /** world positions, non-indexed triangles (9 floats per triangle) */
  positions: Float32Array;
  /** flat-pattern coordinates of every vertex (6 floats per triangle) */
  flat: Float32Array;
  triangleCount: number;
}

interface Tri { a: V2; b: V2; c: V2 }

function refine(tris: Tri[], inZone: (t: Tri) => boolean, maxEdge: number): Tri[] {
  const out: Tri[] = [];
  const stack = [...tris];
  let guard = 0;
  while (stack.length && guard++ < 200000) {
    const t = stack.pop()!;
    const e = [Math.hypot(t.b.x - t.a.x, t.b.y - t.a.y), Math.hypot(t.c.x - t.b.x, t.c.y - t.b.y), Math.hypot(t.a.x - t.c.x, t.a.y - t.c.y)];
    const max = Math.max(...e);
    if (max <= maxEdge || !inZone(t)) { out.push(t); continue; }
    const k = e.indexOf(max);
    const [p, q, r] = k === 0 ? [t.a, t.b, t.c] : k === 1 ? [t.b, t.c, t.a] : [t.c, t.a, t.b];
    const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
    stack.push({ a: p, b: m, c: r }, { a: m, b: q, c: r });
  }
  return out;
}

export function buildFoldedMesh(model: SmModel, res: SmResult, maxEdge = 2): FoldedMesh {
  const pos: number[] = [], flat: number[] = [];
  const pushTri = (a: V2, b: V2, c: V2, s: 0 | 1, flip: boolean) => {
    const pts = flip ? [a, c, b] : [a, b, c];
    for (const p of pts) {
      const w = foldPoint(model, res, p, s);
      pos.push(w.x, w.y, w.z); flat.push(p.x, p.y);
    }
  };
  // zones: padded bounding boxes of the bend zones
  const zones = res.elements.map((el) => {
    const cs = [{ b: el.lo, x: el.sx }, { b: el.hi, x: el.sx }, { b: el.hi, x: el.ex }, { b: el.lo, x: el.ex }].map((q) => ({ x: el.frame.origin.x + el.frame.t.x * q.b + el.frame.n.x * q.x, y: el.frame.origin.y + el.frame.t.y * q.b + el.frame.n.y * q.x }));
    return { x0: Math.min(...cs.map((c) => c.x)) - 0.5, x1: Math.max(...cs.map((c) => c.x)) + 0.5, y0: Math.min(...cs.map((c) => c.y)) - 0.5, y1: Math.max(...cs.map((c) => c.y)) + 0.5 };
  });
  const inZone = (t: Tri) => {
    const x0 = Math.min(t.a.x, t.b.x, t.c.x), x1 = Math.max(t.a.x, t.b.x, t.c.x), y0 = Math.min(t.a.y, t.b.y, t.c.y), y1 = Math.max(t.a.y, t.b.y, t.c.y);
    return zones.some((z) => x0 <= z.x1 && x1 >= z.x0 && y0 <= z.y1 && y1 >= z.y0);
  };

  const loops = res.outline;
  for (const outer of loops) {
    const holes = res.cutLoops.map((c) => c.poly).filter((h) => h.length >= 3 && inside(h[0], outer));
    const contour = outer.map((p) => new THREE.Vector2(p.x, p.y));
    const holeV = holes.map((h) => h.map((p) => new THREE.Vector2(p.x, p.y)));
    const faces = THREE.ShapeUtils.triangulateShape(contour, holeV);
    const all: V2[] = [...outer, ...holes.flat()];
    const tris = refine(faces.map(([i, j, k]) => ({ a: all[i], b: all[j], c: all[k] })), inZone, maxEdge);
    for (const t0 of tris) {
      const t = (t0.b.x - t0.a.x) * (t0.c.y - t0.a.y) - (t0.c.x - t0.a.x) * (t0.b.y - t0.a.y) < 0 ? { a: t0.a, b: t0.c, c: t0.b } : t0;
      pushTri(t.a, t.b, t.c, 0, false);
      pushTri(t.a, t.b, t.c, 1, true);
    }
    // walls
    const wall = (poly: V2[], reverse: boolean) => {
      const n = poly.length;
      for (let i = 0; i < n; i++) {
        const p = poly[i], q = poly[(i + 1) % n];
        const L = Math.hypot(q.x - p.x, q.y - p.y);
        const steps = Math.max(1, Math.ceil(L / maxEdge));
        for (let k = 0; k < steps; k++) {
          const a = { x: p.x + ((q.x - p.x) * k) / steps, y: p.y + ((q.y - p.y) * k) / steps };
          const b = { x: p.x + ((q.x - p.x) * (k + 1)) / steps, y: p.y + ((q.y - p.y) * (k + 1)) / steps };
          const [a0, b0, a1, b1] = [foldPoint(model, res, a, 0), foldPoint(model, res, b, 0), foldPoint(model, res, a, 1), foldPoint(model, res, b, 1)];
          // outer loop (counter-clockwise): outward normals; hole loops: normals into the hole
          const quad = reverse ? [[a0, b0, b1], [a0, b1, a1]] : [[a0, b1, b0], [a0, a1, b1]];
          for (const tri of quad) for (const w of tri) { pos.push(w.x, w.y, w.z); flat.push(a.x, a.y); }
        }
      }
    };
    wall(outer, false);
    for (const h of holes) wall(h, true);
  }
  return { positions: new Float32Array(pos), flat: new Float32Array(flat), triangleCount: pos.length / 9 };
}

function inside(p: V2, poly: V2[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const a = poly[i], b = poly[j];
    if ((a.y > p.y) !== (b.y > p.y) && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) c = !c;
  }
  return c;
}

/** Volume (mm³) of the folded mesh by signed tetrahedra — should equal flat area × thickness. */
export function meshVolume(m: FoldedMesh): number {
  let v = 0;
  const p = m.positions;
  for (let i = 0; i < p.length; i += 9) {
    const ax = p[i], ay = p[i + 1], az = p[i + 2], bx = p[i + 3], by = p[i + 4], bz = p[i + 5], cx = p[i + 6], cy = p[i + 7], cz = p[i + 8];
    v += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return Math.abs(v);
}
