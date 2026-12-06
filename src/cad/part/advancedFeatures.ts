/**
 * Advanced Part Studio feature builders: Shell, Loft, Coil (helix / spiral) and the
 * sheet-metal Base Flange. Pure geometry — every builder returns raw triangle soup
 * (millimetres); `features.ts` normalises winding and runs the CSG.
 *
 * Methodology:
 *  - Shell: mitered planar offset (each vertex moves to the intersection of its offset
 *    face planes), skins and rim walls stitched directly on a T-junction-free triangulation —
 *    Heuristic Tier, regression-tested in src/tests/part-advanced-features.test.ts.
 *  - Coil spring rate: EN 13906-1:2013 §9.2, R = G·d⁴ / (8·D³·n) — Normative Tier.
 *  - Sheet metal developed length: DIN 6935:2011-10 bend allowance
 *    BA = π·α/180·(R + K·t) with K = k/2, k = 0.65 + 0.5·lg(R/t) (R/t < 5) — Normative Tier;
 *    optional handbook K table by material (Scientific Tier). See sheetMetalRules.ts.
 */
import * as THREE from 'three';
import { calcSheetMetalBA } from '@/design-studio/sheetMetalEngine';
import { minFlangeForDie } from '@/design-studio/sheetMetalFlatPattern';
import { din6935KFactor, kFactorFor, bendTable, type KRule, type BendKind, type BendTableRow } from './sheetMetalRules';
import { sampleEntity, type Sketch, type SkEntity } from './sketch';

type P2 = { x: number; y: number };

export const tri = (out: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
  out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
};

export const soup = (pos: number[]) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
};

// ───────────────────────────── Shell ─────────────────────────────

export type ShellFace = '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z';

export const SHELL_FACE_DIRS: Record<ShellFace, THREE.Vector3> = {
  '+X': new THREE.Vector3(1, 0, 0), '-X': new THREE.Vector3(-1, 0, 0),
  '+Y': new THREE.Vector3(0, 1, 0), '-Y': new THREE.Vector3(0, -1, 0),
  '+Z': new THREE.Vector3(0, 0, 1), '-Z': new THREE.Vector3(0, 0, -1),
};

/** Minimum-norm displacement d with nᵢ·d = bᵢ for up to three independent planes. */
export function solvePlanes(ns: THREE.Vector3[], bs: number[]): THREE.Vector3 {
  if (ns.length === 1) return ns[0].clone().multiplyScalar(bs[0]);
  if (ns.length === 2) {
    const g = ns[0].dot(ns[1]);
    const det = 1 - g * g;
    const a = (bs[0] - g * bs[1]) / det;
    const c = (bs[1] - g * bs[0]) / det;
    return ns[0].clone().multiplyScalar(a).addScaledVector(ns[1], c);
  }
  const [n0, n1, n2] = ns;
  const c12 = new THREE.Vector3().crossVectors(n1, n2);
  const c20 = new THREE.Vector3().crossVectors(n2, n0);
  const c01 = new THREE.Vector3().crossVectors(n0, n1);
  const det = n0.dot(c12);
  return c12.multiplyScalar(bs[0]).addScaledVector(c20, bs[1]).addScaledVector(c01, bs[2]).divideScalar(det);
}

/**
 * Inner solid of a shell: every vertex is moved to the intersection of its adjacent face
 * planes offset inwards by `thickness`. Planes facing an open direction are instead pushed
 * outwards by `pad`, so subtracting the result also removes that face (SolidWorks
 * "faces to remove"). T-junction vertices left by CSG pick up the planes of every triangle
 * they lie on, so the offset surface stays watertight.
 */
/** A face removed by Shell: every triangle with outward normal `n` and, when `d` is set,
 * lying in the plane n·p = d (a face picked in the viewport). */
export interface ShellOpenPlane { n: THREE.Vector3; d?: number }

export function shellInnerSolid(g: THREE.BufferGeometry, thickness: number, openPlanes: ShellOpenPlane[], pad: number): THREE.BufferGeometry | null {
  const src = g.index ? g.toNonIndexed() : g;
  const pos = src.getAttribute('position');
  const triN = pos.count / 3;
  if (!triN || !(thickness > 0)) return null;

  src.computeBoundingBox();
  const bb = src.boundingBox!;
  const size = bb.getSize(new THREE.Vector3());
  const scale = Math.max(size.x, size.y, size.z, 1e-6);
  const eps = scale * 1e-5;

  // per-triangle plane + spatial grid for the "vertex lies on triangle" query
  const tris: THREE.Triangle[] = [];
  const normals: THREE.Vector3[] = [];
  const cell = scale / 24;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const ci = (v: number, o: number) => Math.floor((v - o) / cell);
  for (let i = 0; i < triN; i++) {
    const a = new THREE.Vector3().fromBufferAttribute(pos, 3 * i);
    const b = new THREE.Vector3().fromBufferAttribute(pos, 3 * i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(pos, 3 * i + 2);
    const t = new THREE.Triangle(a, b, c);
    const n = t.getNormal(new THREE.Vector3());
    tris.push(t);
    normals.push(n);
    if (n.lengthSq() < 0.5) continue; // degenerate sliver
    const lo = new THREE.Vector3(Math.min(a.x, b.x, c.x), Math.min(a.y, b.y, c.y), Math.min(a.z, b.z, c.z));
    const hi = new THREE.Vector3(Math.max(a.x, b.x, c.x), Math.max(a.y, b.y, c.y), Math.max(a.z, b.z, c.z));
    for (let x = ci(lo.x - eps, bb.min.x); x <= ci(hi.x + eps, bb.min.x); x++)
      for (let y = ci(lo.y - eps, bb.min.y); y <= ci(hi.y + eps, bb.min.y); y++)
        for (let z = ci(lo.z - eps, bb.min.z); z <= ci(hi.z + eps, bb.min.z); z++) {
          const k = key(x, y, z);
          const list = grid.get(k);
          if (list) list.push(i); else grid.set(k, [i]);
        }
  }

  const cosSame = Math.cos((0.5 * Math.PI) / 180);
  const planeTol = Math.max(eps * 10, 1e-3);
  const moved = new Map<string, THREE.Vector3>();
  const closest = new THREE.Vector3();
  const offsetOf = (p: THREE.Vector3): THREE.Vector3 => {
    const vk = `${Math.round(p.x / eps)},${Math.round(p.y / eps)},${Math.round(p.z / eps)}`;
    const hit = moved.get(vk);
    if (hit) return hit;
    const cand = grid.get(key(ci(p.x, bb.min.x), ci(p.y, bb.min.y), ci(p.z, bb.min.z))) || [];
    const planes: { n: THREE.Vector3; b: number }[] = [];
    for (const i of cand) {
      const n = normals[i];
      if (n.lengthSq() < 0.5) continue;
      tris[i].closestPointToPoint(p, closest);
      if (closest.distanceToSquared(p) > eps * eps * 4) continue;
      if (planes.some((q) => q.n.dot(n) > cosSame)) continue;
      const a = tris[i].a;
      const open = openPlanes.some((q) => q.n.dot(n) > 0.999 && (q.d === undefined || Math.abs(q.n.dot(a) - q.d) < planeTol));
      planes.push({ n, b: open ? pad : -thickness });
    }
    let d = new THREE.Vector3();
    if (planes.length) {
      // pick up to three well-conditioned planes: first, most different, most independent
      const pick = [planes[0]];
      let best = -1, bestV = 1 - 1e-6;
      planes.forEach((q, i) => { const v = Math.abs(q.n.dot(pick[0].n)); if (v < bestV) { bestV = v; best = i; } });
      if (best >= 0) pick.push(planes[best]);
      if (pick.length === 2) {
        const axis = new THREE.Vector3().crossVectors(pick[0].n, pick[1].n);
        let b3 = -1, b3v = 1e-3;
        planes.forEach((q, i) => { const v = Math.abs(q.n.dot(axis)); if (v > b3v) { b3v = v; b3 = i; } });
        if (b3 >= 0) pick.push(planes[b3]);
      }
      d = solvePlanes(pick.map((q) => q.n), pick.map((q) => q.b));
      const lim = 6 * Math.max(thickness, pad);
      if (d.length() > lim) d.setLength(lim);
    }
    const out = p.clone().add(d);
    moved.set(vk, out);
    return out;
  };

  const out: number[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const m = offsetOf(v);
    out.push(m.x, m.y, m.z);
  }
  return soup(out);
}

/**
 * CSG output carries T-junctions: a vertex in the middle of a neighbour's edge. The mitred
 * offset moves the edge ends and the T-vertex by different plane sets, so an offset skin
 * built on that triangulation cracks open along the edge. Split every triangle at the
 * vertices lying inside its edges, so each edge meets exactly one reversed twin.
 */
export function conformTJunctions(g: THREE.BufferGeometry, eps: number): THREE.BufferGeometry {
  const vk = (p: THREE.Vector3) => `${Math.round(p.x / eps)},${Math.round(p.y / eps)},${Math.round(p.z / eps)}`;
  const g0 = g.getAttribute('position');
  const Q = (i: number) => new THREE.Vector3().fromBufferAttribute(g0, i);
  // drop collinear slivers first: the edge they bridged then shows up as a lone edge with
  // a T-vertex and is split below, which closes the mesh without zero-area faces
  const kept: number[] = [];
  let dropped = false;
  for (let i = 0; i < g0.count; i += 3) {
    const a = Q(i), b = Q(i + 1), c = Q(i + 2);
    const L = Math.max(a.distanceTo(b), b.distanceTo(c), c.distanceTo(a));
    if (new THREE.Triangle(a, b, c).getArea() < eps * L) { dropped = true; continue; }
    tri(kept, a, b, c);
  }
  const src = dropped ? soup(kept) : g;
  const pos = src.getAttribute('position');
  const P = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i);
  const directed = new Set<string>();
  for (let i = 0; i < pos.count; i += 3) for (let j = 0; j < 3; j++) directed.add(`${vk(P(i + j))}|${vk(P(i + (j + 1) % 3))}`);
  // only edges without a reversed twin can carry a T-vertex
  const lone = new Set<string>();
  for (const e of directed) { const [a, b] = e.split('|'); if (a !== b && !directed.has(`${b}|${a}`)) lone.add(e); }
  if (!lone.size) return src;

  const uniq = new Map<string, THREE.Vector3>();
  for (let i = 0; i < pos.count; i++) { const p = P(i); uniq.set(vk(p), p); }
  // cells about one typical edge long keep the per-cell vertex lists short on dense meshes
  const lens: number[] = [];
  for (let i = 0; i < pos.count && lens.length < 6000; i += 3) lens.push(P(i).distanceTo(P(i + 1)));
  lens.sort((x, y) => x - y);
  const cell = Math.max(lens[Math.floor(lens.length / 2)] || 1, eps * 8);
  const ci = (v: number) => Math.floor(v / cell);
  const grid = new Map<string, THREE.Vector3[]>();
  for (const p of uniq.values()) {
    // registered in every cell within half a cell, so a sample within cell/2 always finds it
    for (let x = ci(p.x - cell / 2); x <= ci(p.x + cell / 2); x++)
      for (let y = ci(p.y - cell / 2); y <= ci(p.y + cell / 2); y++)
        for (let z = ci(p.z - cell / 2); z <= ci(p.z + cell / 2); z++) {
          const c = `${x},${y},${z}`;
          const l = grid.get(c);
          if (l) l.push(p); else grid.set(c, [p]);
        }
  }
  /** vertex strictly inside segment a–b nearest to a, if any */
  const inside = (a: THREE.Vector3, b: THREE.Vector3): THREE.Vector3 | null => {
    const d = b.clone().sub(a);
    const L = d.length();
    if (L < eps * 4) return null;
    d.divideScalar(L);
    let best: THREE.Vector3 | null = null, bestT = Infinity;
    const steps = Math.ceil(L / (cell / 2));
    const seen = new Set<THREE.Vector3>();
    for (let s = 0; s <= steps; s++) {
      const sp = a.clone().addScaledVector(d, (L * s) / steps);
      for (const m of grid.get(`${ci(sp.x)},${ci(sp.y)},${ci(sp.z)}`) || []) {
        if (seen.has(m)) continue;
        seen.add(m);
        const t = m.clone().sub(a).dot(d);
        if (t <= eps * 4 || t >= L - eps * 4 || t >= bestT) continue;
        if (a.clone().addScaledVector(d, t).distanceToSquared(m) > eps * eps * 16) continue;
        best = m; bestT = t;
      }
      if (best) break;
    }
    return best;
  };
  const out: number[] = [];
  /** `f`: which of the edges a→b, b→c, c→a still need checking (pieces of lone edges) */
  const split = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3, f: [boolean, boolean, boolean], depth: number) => {
    if (depth < 64) {
      const v = [a, b, c];
      for (let k = 0; k < 3; k++) {
        if (!f[k]) continue;
        const p = v[k], q = v[(k + 1) % 3], r = v[(k + 2) % 3];
        const m = inside(p, q);
        if (!m) continue;
        // p→m and m→q keep checking; the new diagonal m→r is a shared interior edge
        split(p, m, r, [true, false, f[(k + 2) % 3]], depth + 1);
        split(m, q, r, [true, f[(k + 1) % 3], false], depth + 1);
        return;
      }
    }
    tri(out, a, b, c);
  };
  for (let i = 0; i < pos.count; i += 3) {
    const k = [vk(P(i)), vk(P(i + 1)), vk(P(i + 2))];
    const fl: [boolean, boolean, boolean] = [lone.has(`${k[0]}|${k[1]}`), lone.has(`${k[1]}|${k[2]}`), lone.has(`${k[2]}|${k[0]}`)];
    if (fl[0] || fl[1] || fl[2]) split(P(i), P(i + 1), P(i + 2), fl, 0);
    else tri(out, P(i), P(i + 1), P(i + 2));
  }
  return soup(out);
}

/**
 * Shell built directly, without CSG: the outer skin minus the removed faces, the inner
 * offset skin (reversed) and a rim wall along every edge where a removed face met a kept one.
 * The inner skin is the offset with the removed planes held at zero offset, so the rim
 * vertices stay in the opening plane and the walls close the opening flush, like SolidWorks.
 * Inner and outer skins share the source triangulation, so the result is watertight by
 * construction — subtracting a padded inner solid instead left slits along the opening edge
 * wherever the CSG met the coplanar opening face. Returns the solid and the cavity (the inner
 * solid, flush with the opening) for the preview.
 */
export function shellSolid(g: THREE.BufferGeometry, thickness: number, openPlanes: ShellOpenPlane[]): { solid: THREE.BufferGeometry; cavity: THREE.BufferGeometry } | null {
  const raw = g.index ? g.toNonIndexed() : g;
  raw.computeBoundingBox();
  const size = raw.boundingBox!.getSize(new THREE.Vector3());
  const eps = Math.max(size.x, size.y, size.z, 1e-6) * 1e-5;
  const src = conformTJunctions(raw, eps);
  const cavity = shellInnerSolid(src, thickness, openPlanes, 0);
  if (!cavity) return null;
  const pos = src.getAttribute('position');
  const inn = cavity.getAttribute('position');
  const planeTol = Math.max(eps * 10, 1e-3);
  const P = (i: number) => new THREE.Vector3().fromBufferAttribute(pos, i);
  const Q = (i: number) => new THREE.Vector3().fromBufferAttribute(inn, i);
  const vk = (p: THREE.Vector3) => `${Math.round(p.x / eps)},${Math.round(p.y / eps)},${Math.round(p.z / eps)}`;

  const kept: number[] = [];
  const removed: THREE.Triangle[] = [];
  for (let t = 0; t < pos.count / 3; t++) {
    const tr = new THREE.Triangle(P(3 * t), P(3 * t + 1), P(3 * t + 2));
    const n = tr.getNormal(new THREE.Vector3());
    const open = n.lengthSq() > 0.5 && openPlanes.some((q) => q.n.dot(n) > 0.999 && (q.d === undefined || Math.abs(q.n.dot(tr.a) - q.d) < planeTol));
    if (open) removed.push(tr); else kept.push(t);
  }
  const boxes = removed.map((tr) => new THREE.Box3().setFromPoints([tr.a, tr.b, tr.c]).expandByScalar(eps * 4));
  const closest = new THREE.Vector3();
  // an unmatched kept edge is an opening rim when it runs along a removed triangle
  // (other unmatched edges are CSG T-junctions inside the kept skin)
  const onRemoved = (p: THREE.Vector3) => removed.some((tr, i) => boxes[i].containsPoint(p) && tr.closestPointToPoint(p, closest).distanceToSquared(p) < eps * eps * 16);
  if (kept.length === pos.count / 3) {
    // nothing removed: outer skin + reversed inner skin (closed hollow)
    const out: number[] = [];
    for (const t of kept) {
      tri(out, P(3 * t), P(3 * t + 1), P(3 * t + 2));
      tri(out, Q(3 * t), Q(3 * t + 2), Q(3 * t + 1));
    }
    return { solid: soup(out), cavity };
  }

  // directed edges of the kept triangles; an edge without its reverse borders a removed face
  const edges = new Set<string>();
  for (const t of kept) for (let j = 0; j < 3; j++) edges.add(`${vk(P(3 * t + j))}|${vk(P(3 * t + (j + 1) % 3))}`);
  const out: number[] = [];
  const minArea = eps * eps;
  const wall = (a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
    if (new THREE.Triangle(a, b, c).getArea() > minArea) tri(out, a, b, c);
  };
  for (const t of kept) {
    tri(out, P(3 * t), P(3 * t + 1), P(3 * t + 2));
    tri(out, Q(3 * t), Q(3 * t + 2), Q(3 * t + 1));
    for (let j = 0; j < 3; j++) {
      const ia = 3 * t + j, ib = 3 * t + (j + 1) % 3;
      const a = P(ia), b = P(ib);
      if (edges.has(`${vk(b)}|${vk(a)}`)) continue;
      if (!onRemoved(a.clone().lerp(b, 0.5))) continue;
      const a2 = Q(ia), b2 = Q(ib);
      wall(b, a, a2);
      wall(b, a2, b2);
    }
  }
  return { solid: soup(out), cavity };
}

// ───────────────────────────── Loft ─────────────────────────────

function resampleLoop(loop: THREE.Vector3[], m: number): THREE.Vector3[] {
  const n = loop.length;
  const cum = [0];
  for (let i = 0; i < n; i++) cum.push(cum[i] + loop[i].distanceTo(loop[(i + 1) % n]));
  const L = cum[n];
  const res: THREE.Vector3[] = [];
  let seg = 0;
  for (let k = 0; k < m; k++) {
    const s = (L * k) / m;
    while (seg < n - 1 && cum[seg + 1] < s) seg++;
    const t = (s - cum[seg]) / Math.max(1e-12, cum[seg + 1] - cum[seg]);
    res.push(loop[seg].clone().lerp(loop[(seg + 1) % n], t));
  }
  return res;
}

const centroidOf = (pts: THREE.Vector3[]) => pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);

export function newellNormal(pts: THREE.Vector3[]) {
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n.x += (a.y - b.y) * (a.z + b.z);
    n.y += (a.z - b.z) * (a.x + b.x);
    n.z += (a.x - b.x) * (a.y + b.y);
  }
  return n.normalize();
}

export function capTriangles(out: number[], loop: THREE.Vector3[], outward: THREE.Vector3) {
  const n = newellNormal(loop);
  const x = new THREE.Vector3().subVectors(loop[1], loop[0]);
  x.addScaledVector(n, -x.dot(n)).normalize();
  const y = new THREE.Vector3().crossVectors(n, x);
  const c = loop[0];
  const flat = loop.map((p) => new THREE.Vector2(p.clone().sub(c).dot(x), p.clone().sub(c).dot(y)));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat, [])) {
    const a = loop[i], b = loop[j], d = loop[k];
    const tn = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a));
    if (tn.dot(outward) >= 0) tri(out, a, b, d); else tri(out, a, d, b);
  }
}

/**
 * Ruled loft through closed section loops (world space, in loft order). Sections are
 * resampled by arc length to the same count, oriented consistently and start-aligned to
 * minimise twist (SolidWorks "connectors" picked automatically).
 */
export function loftSolid(loops: THREE.Vector3[][], samples = 72): THREE.BufferGeometry | null {
  if (loops.length < 2 || loops.some((l) => l.length < 3)) return null;
  const cents = loops.map(centroidOf);
  const D = new THREE.Vector3().subVectors(cents[cents.length - 1], cents[0]);
  if (D.lengthSq() < 1e-12) return null;
  D.normalize();

  const secs = loops.map((l) => {
    const r = resampleLoop(l, samples);
    return newellNormal(r).dot(D) < 0 ? r.reverse() : r;
  });
  for (let i = 1; i < secs.length; i++) {
    const prev = secs[i - 1], cur = secs[i];
    const cp = cents[i - 1], cc = cents[i];
    let bestS = 0, bestE = Infinity;
    for (let s = 0; s < samples; s++) {
      let e = 0;
      for (let j = 0; j < samples; j += 3) e += cur[(j + s) % samples].clone().sub(cc).distanceToSquared(prev[j].clone().sub(cp));
      if (e < bestE) { bestE = e; bestS = s; }
    }
    secs[i] = cur.slice(bestS).concat(cur.slice(0, bestS));
  }

  const out: number[] = [];
  for (let i = 0; i < secs.length - 1; i++) {
    const A = secs[i], B = secs[i + 1];
    for (let j = 0; j < samples; j++) {
      const a = A[j], b = A[(j + 1) % samples], c = B[(j + 1) % samples], d = B[j];
      tri(out, a, b, c);
      tri(out, a, c, d);
    }
  }
  capTriangles(out, secs[0], D.clone().negate());
  capTriangles(out, secs[secs.length - 1], D);
  return soup(out);
}

// ───────────────────────────── Coil (helix / spiral) ─────────────────────────────

export interface CoilParams {
  mode: 'helix' | 'spiral';
  /** mean coil radius (helix) or start radius (spiral), mm */
  radius: number;
  /** axial pitch (helix) or radial growth per turn (spiral), mm */
  pitch: number;
  turns: number;
  /** wire / section diameter, mm */
  wireDiameter: number;
  /** helix taper half-angle, degrees (positive = widening) */
  taperDeg?: number;
  leftHand?: boolean;
}

export function coilValidation(p: CoilParams): string | null {
  if (!(p.radius > 0) || !(p.pitch > 0) || !(p.turns > 0) || !(p.wireDiameter > 0)) return 'coil-params';
  if (p.wireDiameter >= p.pitch) return 'coil-pitch';
  if (p.mode === 'helix' && p.wireDiameter / 2 >= p.radius) return 'coil-radius';
  return null;
}

/** Closed circular-section tube swept along a helix (local +Z axis) or a planar Archimedean spiral. */
export function coilSolid(p: CoilParams): THREE.BufferGeometry | null {
  if (coilValidation(p)) return null;
  const hand = p.leftHand ? -1 : 1;
  const tanT = Math.tan(((p.taperDeg || 0) * Math.PI) / 180);
  const total = p.turns * 2 * Math.PI;
  const steps = Math.min(4000, Math.max(24, Math.ceil(p.turns * 64)));
  const S = 16;
  const rw = p.wireDiameter / 2;

  const center = (th: number) => {
    const z = p.mode === 'helix' ? (p.pitch * th) / (2 * Math.PI) : 0;
    const R = p.mode === 'helix' ? p.radius + z * tanT : p.radius + (p.pitch * th) / (2 * Math.PI);
    return new THREE.Vector3(R * Math.cos(th), hand * R * Math.sin(th), z);
  };

  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i <= steps; i++) {
    const th = (total * i) / steps;
    const c = center(th);
    const T = center(th + 1e-4).sub(center(th - 1e-4)).normalize();
    const radial = new THREE.Vector3(Math.cos(th), hand * Math.sin(th), 0);
    const N = radial.addScaledVector(T, -radial.dot(T)).normalize();
    const B = new THREE.Vector3().crossVectors(T, N);
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k < S; k++) {
      const a = (2 * Math.PI * k) / S;
      ring.push(c.clone().addScaledVector(N, rw * Math.cos(a)).addScaledVector(B, rw * Math.sin(a)));
    }
    rings.push(ring);
  }

  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const A = rings[i], Bn = rings[i + 1];
    for (let k = 0; k < S; k++) {
      const a = A[k], b = A[(k + 1) % S], c = Bn[(k + 1) % S], d = Bn[k];
      tri(out, a, c, b);
      tri(out, a, d, c);
    }
  }
  const capFan = (ring: THREE.Vector3[], flip: boolean) => {
    const c = centroidOf(ring);
    for (let k = 0; k < S; k++) {
      const a = ring[k], b = ring[(k + 1) % S];
      if (flip) tri(out, c, b, a); else tri(out, c, a, b);
    }
  };
  capFan(rings[0], false);
  capFan(rings[steps], true);
  return soup(out);
}

/**
 * EN 13906-1 helical compression spring rate R = G·d⁴ / (8·D³·n) [N/mm] with D the mean
 * coil diameter and n the active turns. G defaults to 81 500 MPa (patented spring wire,
 * EN 10270-1).
 */
export function springRateEN13906(wireDiameter: number, meanDiameter: number, activeTurns: number, G = 81500): { rate: number; index: number } {
  const rate = (G * wireDiameter ** 4) / (8 * meanDiameter ** 3 * Math.max(0.5, activeTurns));
  return { rate, index: meanDiameter / wireDiameter };
}

// ───────────────────────────── Sheet metal base flange ─────────────────────────────

export interface SheetMetalBend {
  /** bend angle β (deviation from straight), degrees */
  angle: number;
  /** bend allowance per DIN 6935, mm */
  ba: number;
  /** inner bend radius, mm */
  radius: number;
  /** K-factor used for this bend */
  k: number;
}

/** Piece of the folded mid-surface trace, addressed by its flat (developed) coordinate s. */
export type MidPiece =
  | { kind: 'line'; p: P2; d: P2; s0: number; len: number; seg: number }
  | { kind: 'arc'; c: P2; r: number; a0: number; turn: number; beta: number; s0: number; len: number; vertex: number };

export interface BaseFlangeResult {
  /** closed outline of the folded section (sketch coords) */
  outline: P2[];
  /** DIN 6935 developed (flat blank) length, mm */
  developedLength: number;
  kFactor: number;
  bends: SheetMetalBend[];
  /** flat strip outline when `flat` is requested */
  flatOutline: P2[];
  /** mid-surface trace: straight runs and bend arcs, each mapped to its flat length */
  pieces: MidPiece[];
}

/**
 * Folds an open polyline (sketch lines) into a sheet-metal section: thickness `t` on the
 * chosen side of the sketch, every corner rounded to inner radius `R` (SolidWorks Base
 * Flange). `radii` overrides the inner radius per chain vertex (hems). Returns null with an
 * error code when a radius does not fit its segments.
 */
export function baseFlangeSection(
  chain: P2[],
  t: number,
  R: number,
  side: 'left' | 'right' | 'mid',
  kOverride?: number | ((r: number) => number),
  radii?: number[],
): { result: BaseFlangeResult | null; error?: string } {
  if (chain.length < 2 || !(t > 0) || !(R >= 0)) return { result: null, error: 'sm-params' };
  const h0 = side === 'left' ? t / 2 : side === 'right' ? -t / 2 : 0;
  const kOf = (r: number) => (typeof kOverride === 'function' ? kOverride(r) : kOverride && kOverride > 0 ? kOverride : din6935KFactor(r, t));
  const kFactor = kOf(R);
  const rAt = (i: number) => Math.max(0, radii?.[i] ?? R);

  const dirs: P2[] = [];
  const lens: number[] = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const dx = chain[i + 1].x - chain[i].x, dy = chain[i + 1].y - chain[i].y;
    const L = Math.hypot(dx, dy);
    if (L < 1e-9) return { result: null, error: 'sm-params' };
    dirs.push({ x: dx / L, y: dy / L });
    lens.push(L);
  }
  const left = (d: P2): P2 => ({ x: -d.y, y: d.x });

  // midline = sketch chain shifted by h0; corners become the intersections of offset lines
  const mid: P2[] = [];
  mid.push({ x: chain[0].x + left(dirs[0]).x * h0, y: chain[0].y + left(dirs[0]).y * h0 });
  for (let i = 1; i < chain.length - 1; i++) {
    const u = dirs[i - 1], v = dirs[i];
    const nu = left(u), nv = left(v);
    const cross = u.x * v.y - u.y * v.x;
    if (Math.abs(cross) < 1e-9) { mid.push({ x: chain[i].x + nu.x * h0, y: chain[i].y + nu.y * h0 }); continue; }
    // P + nu*h0 + s*u = P + nv*h0 + r*v → solve s
    const wx = (nv.x - nu.x) * h0, wy = (nv.y - nu.y) * h0;
    const s = (wx * v.y - wy * v.x) / cross;
    mid.push({ x: chain[i].x + nu.x * h0 + u.x * s, y: chain[i].y + nu.y * h0 + u.y * s });
  }
  const lastD = dirs[dirs.length - 1];
  mid.push({ x: chain[chain.length - 1].x + left(lastD).x * h0, y: chain[chain.length - 1].y + left(lastD).y * h0 });

  const midLens = dirs.map((_, i) => Math.hypot(mid[i + 1].x - mid[i].x, mid[i + 1].y - mid[i].y));
  const tanD: number[] = new Array(chain.length).fill(0);
  const angles: number[] = new Array(chain.length).fill(0);
  const rms: number[] = new Array(chain.length).fill(0);
  for (let i = 1; i < chain.length - 1; i++) {
    const u = dirs[i - 1], v = dirs[i];
    const beta = Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y)));
    if (beta > (179 * Math.PI) / 180) return { result: null, error: 'sm-fold-back' };
    angles[i] = beta;
    rms[i] = rAt(i) + t / 2;
    tanD[i] = rms[i] * Math.tan(beta / 2);
  }
  for (let i = 0; i < dirs.length; i++) {
    if (tanD[i] + tanD[i + 1] > midLens[i] + 1e-6) return { result: null, error: 'sm-radius' };
  }

  // walk the trace: straight run of every segment, then the arc of the following corner
  type Sample = { p: P2; n: P2 };
  const samples: Sample[] = [];
  const bends: SheetMetalBend[] = [];
  const pieces: MidPiece[] = [];
  let sCur = 0;
  samples.push({ p: mid[0], n: left(dirs[0]) });
  for (let i = 0; i < dirs.length; i++) {
    const u = dirs[i];
    const p = { x: mid[i].x + u.x * tanD[i], y: mid[i].y + u.y * tanD[i] };
    const len = Math.max(0, midLens[i] - tanD[i] - tanD[i + 1]);
    pieces.push({ kind: 'line', p, d: u, s0: sCur, len, seg: i });
    sCur += len;
    const j = i + 1;
    if (j >= chain.length - 1) break;
    const v = dirs[j];
    const beta = angles[j];
    const t1 = { x: mid[j].x - u.x * tanD[j], y: mid[j].y - u.y * tanD[j] };
    samples.push({ p: t1, n: left(u) });
    if (beta < 1e-6) continue;
    const Rm = rms[j];
    const turn = Math.sign(u.x * v.y - u.y * v.x); // +1 left turn
    const nu = left(u);
    const c = { x: t1.x + nu.x * Rm * turn, y: t1.y + nu.y * Rm * turn };
    const a0 = Math.atan2(t1.y - c.y, t1.x - c.x);
    const segs = Math.max(4, Math.ceil(beta / ((7.5 * Math.PI) / 180)));
    for (let k = 1; k <= segs; k++) {
      const a = a0 + turn * (beta * k) / segs;
      const q = { x: c.x + Rm * Math.cos(a), y: c.y + Rm * Math.sin(a) };
      // radial unit vector; the left normal of the travel direction points to the centre on left turns
      const radial = { x: Math.cos(a), y: Math.sin(a) };
      samples.push({ p: q, n: turn > 0 ? { x: -radial.x, y: -radial.y } : radial });
    }
    const angleDeg = (beta * 180) / Math.PI;
    const kj = kOf(rAt(j));
    const ba = calcSheetMetalBA(angleDeg, Math.max(rAt(j), 0.1), kj, t);
    bends.push({ angle: angleDeg, ba, radius: rAt(j), k: kj });
    pieces.push({ kind: 'arc', c, r: Rm, a0, turn, beta, s0: sCur, len: ba, vertex: j });
    sCur += ba;
  }
  samples.push({ p: mid[mid.length - 1], n: left(lastD) });

  const ht = t / 2;
  const leftSide = samples.map((s) => ({ x: s.p.x + s.n.x * ht, y: s.p.y + s.n.y * ht }));
  const rightSide = samples.map((s) => ({ x: s.p.x - s.n.x * ht, y: s.p.y - s.n.y * ht })).reverse();
  const outline = dedupe([...leftSide, ...rightSide]);

  const developedLength = sCur;
  const d0 = dirs[0], n0 = left(d0), s0 = mid[0];
  const flatOutline = [
    { x: s0.x + n0.x * ht, y: s0.y + n0.y * ht },
    { x: s0.x - n0.x * ht, y: s0.y - n0.y * ht },
    { x: s0.x - n0.x * ht + d0.x * developedLength, y: s0.y - n0.y * ht + d0.y * developedLength },
    { x: s0.x + n0.x * ht + d0.x * developedLength, y: s0.y + n0.y * ht + d0.y * developedLength },
  ];
  return { result: { outline, developedLength, kFactor, bends, flatOutline, pieces } };
}

// ───────────────────────────── Sheet metal body: hems, edge flanges, flat pattern ─────────────────────────────

/** Hem at a free end of the base flange: folded 180° back onto the material side. */
export interface HemSpec {
  /** return length, outer mould, mm */
  length: number;
  /** gap between base and return, mm (inner radius = gap / 2) */
  gap: number;
}

/** Edge flanges on the width edges (front = end of the depth range, back = start). */
export interface EdgeFlangeSpec {
  sides: 'none' | 'front' | 'back' | 'both';
  /** outer mould length measured from the base outer face, mm */
  length: number;
  /** bend angle, degrees (90 = square) */
  angle: number;
  /** sketch segment indices (0-based); empty = every segment */
  segments: number[];
  /** bend away from the inside of the base profile */
  flip: boolean;
  /** relief width at bends / miter clearance between neighbouring flanges, mm */
  gap: number;
  /** inner bend radius of the edge flange, mm (default: the base bend radius) */
  radius?: number;
}

/** Jog: Z-offset inserted into one straight segment of the base flange. */
export interface JogSpec {
  /** sketch segment index (0-based) */
  segment: number;
  /** distance from the segment start to the first jog line, mm */
  position: number;
  /** offset between the two parallel flange faces, mm */
  offset: number;
  /** jog angle, degrees (90 = square step) */
  angle: number;
  /** step to the right of the travel direction instead of the left */
  flip: boolean;
}

export interface SheetMetalBodyOptions {
  thickness: number;
  bendRadius: number;
  side: 'left' | 'right' | 'mid';
  kFactor?: number;
  /** K-factor rule (DIN 6935 / material table / manual); overrides `kFactor` */
  kRule?: KRule;
  /** jogs inserted into straight segments before folding */
  jogs?: JogSpec[] | null;
  /** shorten the free start / end of the sketch chain, mm (collision fix) */
  trimStart?: number;
  trimEnd?: number;
  /** minimum gap between sheet faces for the collision check, mm (default max(0.1, t/10)) */
  clearance?: number;
  /** run the self-intersection check on the folded part (default true) */
  checkCollisions?: boolean;
  /** depth range along the sketch normal, mm */
  w0: number;
  w1: number;
  hemStart?: HemSpec | null;
  hemEnd?: HemSpec | null;
  edge?: EdgeFlangeSpec | null;
  flat: boolean;
}

export interface FlatBendLine { a: P2; b: P2; angle: number; radius: number; up: boolean; k: number; ba: number; kind: BendKind }

export interface SheetMetalBody {
  /** watertight solid in the sketch frame: (x, y) sketch coords, z = depth coordinate */
  geometry: THREE.BufferGeometry;
  section: BaseFlangeResult;
  /** flat pattern boundary loops, blank lower-left at (0, 0) */
  flatLoops: P2[][];
  bendLines: FlatBendLine[];
  /** bend table: base bends (incl. jogs and hems) in flat order, then edge-flange bends */
  bendTable: BendTableRow[];
  blank: { length: number; width: number };
  /** self-intersections of the folded part (empty when clear or not checked) */
  collisions: SheetMetalCollision[];
  /** manufacturability warnings (minimum flange length for the die) */
  checks: SheetMetalCheck[];
}

/** Part of the folded sheet named in a collision report. */
export interface CollisionRegion {
  kind: 'flange' | 'bend' | 'jog' | 'hem' | 'edge';
  /** F<n> = sketch segment n, B<n> = bend-table row, J<n> = jog web on segment n */
  label: string;
}

export interface SheetMetalCollision {
  a: CollisionRegion;
  b: CollisionRegion;
  /** smallest face-to-face gap found, mm (negative = the sheets pass through each other) */
  gap: number;
  /** worst point, sketch frame (x, y sketch, z depth) */
  at: [number, number, number];
  /** 'info' = intended contact (closed hem), 'error' = collision */
  severity: 'error' | 'info';
}

export interface SheetMetalCheck {
  code: 'min-flange';
  label: string;
  value: number;
  limit: number;
}

/** Shortens the free ends of an open chain; null when a trim eats its segment. */
export function trimChainEnds(chain: P2[], trimStart = 0, trimEnd = 0): P2[] | null {
  const pts = chain.map((p) => ({ ...p }));
  const cut = (i: number, j: number, d: number) => {
    if (!(d > 0)) return true;
    const L = Math.hypot(pts[j].x - pts[i].x, pts[j].y - pts[i].y);
    if (d >= L - 1e-6) return false;
    pts[i] = { x: pts[i].x + ((pts[j].x - pts[i].x) * d) / L, y: pts[i].y + ((pts[j].y - pts[i].y) * d) / L };
    return true;
  };
  if (!cut(0, 1, trimStart)) return null;
  if (!cut(pts.length - 1, pts.length - 2, trimEnd)) return null;
  return pts;
}

/**
 * Inserts jogs into the chain: the segment is split at `position`, stepped by `offset` along
 * its normal over a run of offset / tan(angle), and the rest of the chain is translated by
 * the offset (overall length along the segment is kept). Returns the new chain, the new
 * straight segment indices of every original segment and the jog vertices.
 * Geometry construction only (Heuristic Tier); the jog bends get DIN 6935 allowances.
 */
export function chainWithJogs(chain: P2[], jogs: JogSpec[] | null | undefined): { pts: P2[]; segMap: number[][]; jogVertices: Set<number>; error?: string } {
  const bySeg = new Map<number, JogSpec>();
  for (const j of jogs || []) if (j && j.offset > 0 && !bySeg.has(j.segment)) bySeg.set(j.segment, j);
  const out: P2[] = [{ ...chain[0] }];
  const segMap: number[][] = [];
  const jogVertices = new Set<number>();
  let sx = 0, sy = 0;
  for (let i = 0; i < chain.length - 1; i++) {
    const a = { x: chain[i].x + sx, y: chain[i].y + sy };
    const b = { x: chain[i + 1].x + sx, y: chain[i + 1].y + sy };
    const jog = bySeg.get(i);
    const m = out.length - 1;
    if (!jog) { out.push(b); segMap.push([m]); continue; }
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const sg = jog.flip ? -1 : 1;
    const n = { x: -d.y * sg, y: d.x * sg };
    const ang = (Math.min(90, Math.max(5, jog.angle || 90)) * Math.PI) / 180;
    const run = ang > Math.PI / 2 - 1e-9 ? 0 : jog.offset / Math.tan(ang);
    if (!(jog.position > 0) || jog.position + run >= L - 1e-6) return { pts: chain, segMap: [], jogVertices, error: 'sm-jog' };
    const A = { x: a.x + d.x * jog.position, y: a.y + d.y * jog.position };
    const B = { x: A.x + d.x * run + n.x * jog.offset, y: A.y + d.y * run + n.y * jog.offset };
    sx += n.x * jog.offset; sy += n.y * jog.offset;
    out.push(A, B, { x: chain[i + 1].x + sx, y: chain[i + 1].y + sy });
    segMap.push([m, m + 2]);
    jogVertices.add(m + 1); jogVertices.add(m + 2);
  }
  return { pts: out, segMap, jogVertices };
}

/** Extends the chain with hem return legs; radii per vertex. */
function chainWithHems(chain: P2[], t: number, R: number, side: SheetMetalBodyOptions['side'], hemStart?: HemSpec | null, hemEnd?: HemSpec | null):
  { pts: P2[]; radii: number[]; offset: number; hems: Set<number>; error?: string } {
  const pts = chain.map((p) => ({ ...p }));
  const radii = pts.map(() => R);
  const hems = new Set<number>();
  const sigma = side === 'right' ? -1 : 1;
  const perp = (gap: number) => gap + t + (side === 'mid' ? 0 : t);
  const append = (hem: HemSpec, turn: number): string | undefined => {
    const n = pts.length;
    const a = pts[n - 2], b = pts[n - 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const m = { x: -d.y * turn, y: d.x * turn };
    const gap = Math.max(0.1, hem.gap);
    if (!(hem.length > 0) || hem.length > L) return 'sm-hem';
    const p1 = { x: b.x + m.x * perp(gap), y: b.y + m.y * perp(gap) };
    const p2 = { x: p1.x - d.x * hem.length, y: p1.y - d.y * hem.length };
    pts.push(p1, p2);
    radii[n - 1] = gap / 2;
    radii.push(gap / 2, R);
    return undefined;
  };
  let error: string | undefined;
  if (hemEnd) error = append(hemEnd, sigma);
  let offset = 0;
  if (hemStart && !error) {
    // the reversed chain keeps the material on the same physical side → opposite turn
    pts.reverse(); radii.reverse();
    error = append(hemStart, -sigma);
    pts.reverse(); radii.reverse();
    offset = 2;
  }
  const nSeg = pts.length - 1;
  if (hemStart) { hems.add(0); hems.add(1); }
  if (hemEnd) { hems.add(nSeg - 1); hems.add(nSeg - 2); }
  return { pts, radii, offset, hems, error };
}

/**
 * Builds the complete sheet-metal part as one watertight mesh by folding its flat pattern:
 * the blank (developed length × depth, plus edge-flange tabs) is meshed in flat coordinates
 * (s, w) and every vertex is mapped onto the folded mid-surface, then offset ±t/2 along the
 * surface normal. Flat and folded states therefore share one topology, and the DXF flat
 * pattern is exactly the meshed blank.
 *
 * Bend allowances: DIN 6935 (Normative Tier). Miter / relief geometry: Heuristic Tier
 * (bisector miter of neighbouring flanges, rectangular relief of width `gap`).
 */
export function sheetMetalBody(chain: P2[], o: SheetMetalBodyOptions): { body: SheetMetalBody | null; error?: string } {
  const t = o.thickness, R = o.bendRadius;
  if (!(o.w1 - o.w0 > 0) || !(t > 0)) return { body: null, error: 'sm-params' };
  const kOf = (r: number) => (o.kRule ? kFactorFor(o.kRule, r, t) : o.kFactor && o.kFactor > 0 ? o.kFactor : din6935KFactor(r, t));
  const trimmed = trimChainEnds(chain, o.trimStart, o.trimEnd);
  if (!trimmed) return { body: null, error: 'sm-trim' };
  chain = trimmed;
  const jog = chainWithJogs(chain, o.jogs);
  if (jog.error) return { body: null, error: jog.error };
  const hem = chainWithHems(jog.pts, t, R, o.side, o.hemStart, o.hemEnd);
  if (hem.error) return { body: null, error: hem.error };
  const nPts = hem.pts.length;
  const vertexKind = (v: number): BendKind => {
    if (o.hemStart && (v === 1 || v === 2)) return 'hem';
    if (o.hemEnd && (v === nPts - 3 || v === nPts - 2)) return 'hem';
    return jog.jogVertices.has(v - hem.offset) ? 'jog' : 'bend';
  };
  const { result, error } = baseFlangeSection(hem.pts, t, R, o.side, kOf, hem.radii);
  if (!result) return { body: null, error };
  const pieces = result.pieces;
  const D = result.developedLength;
  const left = (d: P2): P2 => ({ x: -d.y, y: d.x });

  // ── edge flange parameters
  const e = o.edge && o.edge.sides !== 'none' && o.edge.length > 0 ? o.edge : null;
  const front = !!e && (e.sides === 'front' || e.sides === 'both');
  const back = !!e && (e.sides === 'back' || e.sides === 'both');
  const nOrig = chain.length - 1;
  const segSel = e ? (e.segments.length ? e.segments : [...Array(nOrig).keys()]).filter((i) => i >= 0 && i < nOrig).flatMap((i) => jog.segMap[i]).map((i) => i + hem.offset) : [];
  let turnSum = 0;
  for (let i = 1; i < chain.length - 1; i++) {
    const ux = chain[i].x - chain[i - 1].x, uy = chain[i].y - chain[i - 1].y;
    const vx = chain[i + 1].x - chain[i].x, vy = chain[i + 1].y - chain[i].y;
    turnSum += Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  }
  const inward = turnSum > 1e-9 ? 1 : turnSum < -1e-9 ? -1 : (o.side === 'right' ? -1 : 1);
  const sigma = inward * (e?.flip ? -1 : 1);
  const be = e ? (Math.min(160, Math.max(1, e.angle)) * Math.PI) / 180 : 0;
  const Re = e && e.radius !== undefined && e.radius >= 0 ? e.radius : R;
  const Rm = Re + t / 2;
  const Te = (Re + t) * Math.tan(be / 2);
  const Ke = kOf(Re);
  const BAe = e ? calcSheetMetalBA((be * 180) / Math.PI, Math.max(Re, 0.1), Ke, t) : 0;
  const straightE = e ? e.length - Te : 0;
  if (e && (front || back) && segSel.length) {
    if (straightE < 0) return { body: null, error: 'sm-edge-length' };
    const room = o.w1 - o.w0 - (front ? Te : 0) - (back ? Te : 0);
    if (room <= 1e-3) return { body: null, error: 'sm-edge-depth' };
  }
  const g = e ? Math.max(0, e.gap) : 0;
  const wbF = o.w1 - Te, wbB = o.w0 + Te;

  // h(e): rise of the tab mid-surface above the base mid-surface along the bend direction
  const rise = (ee: number) => (ee <= BAe ? Rm * (1 - Math.cos((ee / BAe) * be)) : Rm * (1 - Math.cos(be)) + (ee - BAe) * Math.sin(be));

  type Tab = { line: Extract<MidPiece, { kind: 'line' }>; prev?: Extract<MidPiece, { kind: 'arc' }>; next?: Extract<MidPiece, { kind: 'arc' }>; sMin0: number; sMax0: number; lo: (h: number) => number; hi: (h: number) => number; exA: number; exB: number };
  const tabs: Tab[] = [];
  if (e && (front || back)) {
    for (const j of segSel) {
      if (hem.hems.has(j)) continue;
      const k = pieces.findIndex((p) => p.kind === 'line' && p.seg === j);
      if (k < 0) continue;
      const line = pieces[k] as Extract<MidPiece, { kind: 'line' }>;
      const prev = pieces[k - 1]?.kind === 'arc' ? (pieces[k - 1] as Extract<MidPiece, { kind: 'arc' }>) : undefined;
      const next = pieces[k + 1]?.kind === 'arc' ? (pieces[k + 1] as Extract<MidPiece, { kind: 'arc' }>) : undefined;
      const sa = line.s0, sb = line.s0 + line.len;
      const flanged = (seg: number) => segSel.includes(seg) && !hem.hems.has(seg);
      // limit along s imposed by the corner at one end (bisector miter or clearance to the plain neighbour)
      const cornerLimit = (arc: Extract<MidPiece, { kind: 'arc' }> | undefined, neighbour: number, h: number) => {
        if (!arc || arc.turn !== sigma) return 0; // no corner, or flange bends away from it
        const tanD = arc.r * Math.tan(arc.beta / 2);
        if (flanged(neighbour)) return tanD - h * Math.tan(arc.beta / 2) - g / 2;
        const sb2 = Math.sin(arc.beta);
        if (sb2 < 0.02) return Infinity;
        return tanD - Math.max(0, t + g - h * Math.cos(arc.beta)) / sb2;
      };
      const lo = (h: number) => Math.max(sa + (prev ? g : 0), prev ? sa - cornerLimit(prev, j - 1, h) : -Infinity);
      const hi = (h: number) => Math.min(sb - (next ? g : 0), next ? sb + cornerLimit(next, j + 1, h) : Infinity);
      const sMin0 = lo(0), sMax0 = hi(0);
      if (sMax0 - sMin0 < 0.1) continue;
      tabs.push({ line, prev, next, sMin0, sMax0, lo, hi, exA: prev ? prev.s0 : sa, exB: next ? next.s0 + next.len : sb });
    }
  }

  // ── base grid in flat coords (s, w)
  const sBreaks: number[] = [0, D];
  for (const p of pieces) {
    sBreaks.push(p.s0, p.s0 + p.len);
    if (p.kind === 'arc') {
      const n = Math.max(4, Math.ceil(p.beta / ((7.5 * Math.PI) / 180)));
      for (let k = 1; k < n; k++) sBreaks.push(p.s0 + (p.len * k) / n);
    }
  }
  for (const tb of tabs) sBreaks.push(tb.sMin0, tb.sMax0);
  const uniq = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of s) if (!out.length || v - out[out.length - 1] > 1e-6) out.push(v);
    return out;
  };
  const S = uniq(sBreaks.filter((v) => v >= -1e-9 && v <= D + 1e-9));
  const hasF = front && tabs.length > 0, hasB = back && tabs.length > 0;
  const W = uniq([o.w0, o.w1, ...(hasF ? [wbF] : []), ...(hasB ? [wbB] : [])]);
  const sIdx = (v: number) => { let bi = 0, bd = Infinity; S.forEach((x, i) => { const d = Math.abs(x - v); if (d < bd) { bd = d; bi = i; } }); return bi; };
  const wIdx = (v: number) => { let bi = 0, bd = Infinity; W.forEach((x, i) => { const d = Math.abs(x - v); if (d < bd) { bd = d; bi = i; } }); return bi; };

  // ── fold maps
  const pieceAt = (s: number): MidPiece => {
    for (const p of pieces) if (s <= p.s0 + p.len + 1e-9) return p;
    return pieces[pieces.length - 1];
  };
  const midAt = (s: number, folded = false): { p: P2; d: P2 } => {
    if (o.flat && !folded) {
      const l0 = pieces[0] as Extract<MidPiece, { kind: 'line' }>;
      return { p: { x: l0.p.x + l0.d.x * s, y: l0.p.y + l0.d.y * s }, d: l0.d };
    }
    const pc = pieceAt(s);
    if (pc.kind === 'line') {
      const u = Math.min(pc.len, Math.max(0, s - pc.s0));
      return { p: { x: pc.p.x + pc.d.x * u, y: pc.p.y + pc.d.y * u }, d: pc.d };
    }
    const phi = (Math.min(pc.len, Math.max(0, s - pc.s0)) / pc.len) * pc.beta;
    const a = pc.a0 + pc.turn * phi;
    return { p: { x: pc.c.x + pc.r * Math.cos(a), y: pc.c.y + pc.r * Math.sin(a) }, d: { x: -Math.sin(a) * pc.turn, y: Math.cos(a) * pc.turn } };
  };

  type Vtx = { f: P2; P: THREE.Vector3; n: THREE.Vector3 };
  const verts: Vtx[] = [];
  const baseVert = new Map<number, number>();
  const baseV = (i: number, k: number) => {
    const key = i * W.length + k;
    const hit = baseVert.get(key);
    if (hit !== undefined) return hit;
    const m = midAt(S[i]);
    const n = left(m.d);
    verts.push({ f: { x: S[i], y: W[k] }, P: new THREE.Vector3(m.p.x, m.p.y, W[k]), n: new THREE.Vector3(n.x, n.y, 0) });
    baseVert.set(key, verts.length - 1);
    return verts.length - 1;
  };
  /** folded position and surface normal of a tab point (s along the edge, ee from the bend start) */
  const tabFold = (tb: Tab, s: number, ee: number, isFront: boolean): { P: THREE.Vector3; n: THREE.Vector3 } => {
    const wb = isFront ? wbF : wbB;
    const L = tb.line;
    const u = s - L.s0;
    const B = new THREE.Vector3(L.p.x + L.d.x * u, L.p.y + L.d.y * u, wb);
    const om = new THREE.Vector3(0, 0, isFront ? 1 : -1);
    const nl = left(L.d);
    const m = new THREE.Vector3(nl.x * sigma, nl.y * sigma, 0);
    const phi = ee <= BAe ? (ee / BAe) * be : be;
    const P = B.clone().addScaledVector(om, Rm * Math.sin(phi)).addScaledVector(m, Rm * (1 - Math.cos(phi)));
    if (ee > BAe) P.addScaledVector(om, (ee - BAe) * Math.cos(be)).addScaledVector(m, (ee - BAe) * Math.sin(be));
    const n = om.clone().multiplyScalar(-Math.sin(phi)).addScaledVector(m, Math.cos(phi)).multiplyScalar(sigma);
    return { P, n };
  };
  const tabV = (tb: Tab, s: number, ee: number, isFront: boolean): number => {
    const wb = isFront ? wbF : wbB;
    const wf = isFront ? wb + ee : wb - ee;
    const f = { x: s, y: wf };
    if (o.flat) {
      const m = midAt(s);
      const n = left(m.d);
      verts.push({ f, P: new THREE.Vector3(m.p.x, m.p.y, wf), n: new THREE.Vector3(n.x, n.y, 0) });
      return verts.length - 1;
    }
    const { P, n } = tabFold(tb, s, ee, isFront);
    verts.push({ f, P, n });
    return verts.length - 1;
  };

  const tris: [number, number, number][] = [];
  const addTri = (a: number, b: number, c: number) => {
    const A = verts[a].f, B = verts[b].f, C = verts[c].f;
    const area = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if (Math.abs(area) < 1e-12) return;
    tris.push(area > 0 ? [a, b, c] : [a, c, b]);
  };

  const excluded = (sm: number, wm: number) => {
    if (hasF && wm > wbF) for (const tb of tabs) if (sm > tb.exA && sm < tb.exB) return true;
    if (hasB && wm < wbB) for (const tb of tabs) if (sm > tb.exA && sm < tb.exB) return true;
    return false;
  };
  for (let i = 0; i < S.length - 1; i++) {
    for (let k = 0; k < W.length - 1; k++) {
      if (excluded((S[i] + S[i + 1]) / 2, (W[k] + W[k + 1]) / 2)) continue;
      const a = baseV(i, k), b = baseV(i + 1, k), c = baseV(i + 1, k + 1), d = baseV(i, k + 1);
      addTri(a, b, c); addTri(a, c, d);
    }
  }

  // ── tabs
  const bendLines: FlatBendLine[] = [];
  const edgeLines: FlatBendLine[] = [];
  const eRows: number[] = [];
  if (e) {
    const nb = Math.max(4, Math.ceil(be / ((7.5 * Math.PI) / 180)));
    for (let k = 0; k <= nb; k++) eRows.push((BAe * k) / nb);
    const ns = straightE > 1e-6 ? 4 : 0;
    for (let k = 1; k <= ns; k++) eRows.push(BAe + (straightE * k) / ns);
  }
  for (const tb of tabs) {
    for (const isFront of [true, false]) {
      if (isFront ? !hasF : !hasB) continue;
      let lo0 = baseV(sIdx(tb.sMin0), wIdx(isFront ? wbF : wbB));
      let hi0 = baseV(sIdx(tb.sMax0), wIdx(isFront ? wbF : wbB));
      for (let r = 1; r < eRows.length; r++) {
        const h = rise(eRows[r]);
        const sl = tb.lo(h), sh = tb.hi(h);
        if (sh - sl < 0.05) break;
        const lo1 = tabV(tb, sl, eRows[r], isFront), hi1 = tabV(tb, sh, eRows[r], isFront);
        addTri(lo0, hi0, hi1); addTri(lo0, hi1, lo1);
        lo0 = lo1; hi0 = hi1;
      }
      const hm = rise(BAe / 2);
      const wl = isFront ? wbF + BAe / 2 : wbB - BAe / 2;
      edgeLines.push({ a: { x: tb.lo(hm), y: wl }, b: { x: tb.hi(hm), y: wl }, angle: (be * 180) / Math.PI, radius: Re, up: sigma > 0, k: Ke, ba: BAe, kind: 'edge' });
    }
  }

  // ── base bend lines (centre of each bend zone, across the material that is present)
  for (const p of pieces) {
    if (p.kind !== 'arc') continue;
    const sc = p.s0 + p.len / 2;
    const wa = hasB && tabs.some((tb) => sc > tb.exA && sc < tb.exB) ? wbB : o.w0;
    const wz = hasF && tabs.some((tb) => sc > tb.exA && sc < tb.exB) ? wbF : o.w1;
    const rIn = p.r - t / 2;
    bendLines.push({ a: { x: sc, y: wa }, b: { x: sc, y: wz }, angle: (p.beta * 180) / Math.PI, radius: rIn, up: p.turn > 0, k: kOf(Math.max(0, hem.radii[p.vertex] ?? rIn)), ba: p.len, kind: vertexKind(p.vertex) });
  }
  bendLines.push(...edgeLines);

  // ── solid: top (+n), bottom (−n), side walls along the flat boundary
  const ht = t / 2;
  const top = verts.map((v) => v.P.clone().addScaledVector(v.n, ht));
  const bot = verts.map((v) => v.P.clone().addScaledVector(v.n, -ht));
  const out: number[] = [];
  const edgeSet = new Set<string>();
  for (const [a, b, c] of tris) { edgeSet.add(`${a},${b}`); edgeSet.add(`${b},${c}`); edgeSet.add(`${c},${a}`); }
  for (const [a, b, c] of tris) {
    tri(out, top[a], top[c], top[b]);
    tri(out, bot[a], bot[b], bot[c]);
  }
  const boundary: [number, number][] = [];
  for (const [a, b, c] of tris) {
    for (const [x, y] of [[a, b], [b, c], [c, a]] as [number, number][]) {
      if (edgeSet.has(`${y},${x}`)) continue;
      boundary.push([x, y]);
      tri(out, top[x], top[y], bot[y]);
      tri(out, top[x], bot[y], bot[x]);
    }
  }

  // ── flat pattern loops from the boundary edges
  const nextOf = new Map<number, number>();
  for (const [x, y] of boundary) nextOf.set(x, y);
  const seen = new Set<number>();
  const loops: P2[][] = [];
  for (const [x0] of boundary) {
    if (seen.has(x0)) continue;
    const loop: P2[] = [];
    let cur = x0;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push({ ...verts[cur].f });
      const nx = nextOf.get(cur);
      if (nx === undefined) break;
      cur = nx;
    }
    if (loop.length > 2) loops.push(simplifyLoop(loop));
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of loops) for (const p of l) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const shift = (p: P2) => ({ x: p.x - minX, y: p.y - minY });
  const lines = bendLines.map((b) => ({ ...b, a: shift(b.a), b: shift(b.b) }));

  // ── regions for reports: sketch segments, bends, jog webs, hems, edge-flange tabs
  const nBase = bendLines.length - edgeLines.length;
  const arcOrder = new Map<number, number>();
  pieces.forEach((p, k) => { if (p.kind === 'arc') arcOrder.set(k, arcOrder.size); });
  const segRegion = (seg: number): CollisionRegion => {
    if (hem.hems.has(seg)) return { kind: 'hem', label: seg < 2 ? 'H1' : 'H2' };
    const c = seg - hem.offset;
    for (let i = 0; i < jog.segMap.length; i++) {
      if (jog.segMap[i].includes(c)) return { kind: 'flange', label: `F${i + 1}` };
      if (jog.segMap[i].length === 2 && c === jog.segMap[i][0] + 1) return { kind: 'jog', label: `J${i + 1}` };
    }
    return { kind: 'flange', label: `F${c + 1}` };
  };
  const pieceRegion = (k: number): CollisionRegion => {
    const p = pieces[k];
    if (p.kind === 'line') return segRegion(p.seg);
    const kind = vertexKind(p.vertex);
    return { kind: kind === 'bend' ? 'bend' : kind === 'jog' ? 'jog' : 'hem', label: `B${(arcOrder.get(k) ?? 0) + 1}` };
  };
  const tabRegions: { tb: Tab; isFront: boolean; region: CollisionRegion }[] = [];
  {
    let idx = 0;
    for (const tb of tabs) for (const isFront of [true, false]) {
      if (isFront ? !hasF : !hasB) continue;
      tabRegions.push({ tb, isFront, region: { kind: 'edge', label: `B${nBase + idx + 1}` } });
      idx++;
    }
  }

  const clearance = o.clearance !== undefined && o.clearance >= 0 ? o.clearance : Math.max(0.1, t / 10);
  const collisions = o.checkCollisions === false ? [] : foldCollisions();

  /**
   * Self-intersection check of the folded part (Heuristic Tier, regression-tested): the
   * mid-surface is sampled on a flat grid (spacing h), every sample carries its flat (s, w)
   * position, its folded point and normal. A sample q of one sheet (mid, top and bottom
   * layer) collides with sample p of another part of the sheet when q lies in p's slab
   * (lateral offset ≤ h/√2, normal distance < t/2 + clearance) while p and q are far apart
   * in the flat: flat distance > π/2·(t + clearance) + h. Within one bend of ≤ 180° the chord
   * is ≥ 2/π of the arc, so neighbours across a bend never trip the check.
   */
  function foldCollisions(): SheetMetalCollision[] {
    // tS / tW: unit tangents along the flat x (s) and flat y (w) directions, used to map a
    // lateral 3D offset back onto the flat pattern (the sheet is developable → locally isometric)
    type Smp = { f: P2; P: THREE.Vector3; n: THREE.Vector3; tS: THREE.Vector3; tW: THREE.Vector3; r: number };
    const regions: CollisionRegion[] = [];
    const regionId = new Map<string, number>();
    const rid = (r: CollisionRegion) => {
      const key = `${r.kind}:${r.label}`;
      let i = regionId.get(key);
      if (i === undefined) { i = regions.length; regions.push(r); regionId.set(key, i); }
      return i;
    };
    let area = D * (o.w1 - o.w0);
    for (const tr of tabRegions) area += (tr.tb.sMax0 - tr.tb.sMin0) * (BAe + Math.max(0, straightE));
    const h = Math.max(Math.min(0.75 * t, 1.5), Math.sqrt(area / 20000));
    const zAxis = new THREE.Vector3(0, 0, 1);
    const smp: Smp[] = [];
    const steps = (a: number, b: number) => {
      const n = Math.max(1, Math.ceil((b - a) / h));
      return Array.from({ length: n + 1 }, (_, i) => a + ((b - a) * i) / n);
    };
    for (const s of steps(0, D)) {
      const k = Math.max(0, pieces.findIndex((p) => s <= p.s0 + p.len + 1e-9));
      const r = rid(pieceRegion(k));
      const m = midAt(s, true);
      const nn = left(m.d);
      for (const w of steps(o.w0, o.w1)) {
        if (excluded(s, w)) continue;
        smp.push({ f: { x: s, y: w }, P: new THREE.Vector3(m.p.x, m.p.y, w), n: new THREE.Vector3(nn.x, nn.y, 0), tS: new THREE.Vector3(m.d.x, m.d.y, 0), tW: zAxis, r });
      }
    }
    for (const tr of tabRegions) {
      const r = rid(tr.region);
      const wb = tr.isFront ? wbF : wbB;
      for (const ee of steps(0, BAe + Math.max(0, straightE))) {
        const hh = rise(ee);
        const sl = tr.tb.lo(hh), sh = tr.tb.hi(hh);
        if (sh - sl < 0.05) break;
        for (const s of steps(sl, sh)) {
          const { P, n } = tabFold(tr.tb, s, ee, tr.isFront);
          const d = tr.tb.line.d;
          const tS = new THREE.Vector3(d.x, d.y, 0);
          const tW = new THREE.Vector3().crossVectors(n, tS).normalize();
          // orient tW along +flat y (front tabs grow +w, back tabs −w)
          const ahead = tabFold(tr.tb, s, ee + 0.01, tr.isFront).P.sub(P);
          if (ahead.dot(tW) * (tr.isFront ? 1 : -1) < 0) tW.negate();
          smp.push({ f: { x: s, y: tr.isFront ? wb + ee : wb - ee }, P, n, tS, tW, r });
        }
      }
    }
    const cs = t / 2 + clearance + h;
    const key = (x: number, y: number, z: number) => `${Math.floor(x / cs)},${Math.floor(y / cs)},${Math.floor(z / cs)}`;
    const grid = new Map<string, number[]>();
    smp.forEach((p, i) => { const k = key(p.P.x, p.P.y, p.P.z); const l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); });
    const thr = (Math.PI / 2) * (t + clearance) + h;
    const lat = h * 1.5;
    const inBlank = (pt: P2) => {
      let inside = false;
      for (const l of loops) {
        for (let i = 0, j = l.length - 1; i < l.length; j = i++) {
          if ((l[i].y > pt.y) !== (l[j].y > pt.y) && pt.x < ((l[j].x - l[i].x) * (pt.y - l[i].y)) / (l[j].y - l[i].y) + l[i].x) inside = !inside;
        }
      }
      return inside;
    };
    const worst = new Map<string, SheetMetalCollision>();
    const q = new THREE.Vector3();
    for (const sq of smp) {
      for (const layer of [-t / 2, 0, t / 2]) {
        q.copy(sq.P).addScaledVector(sq.n, layer);
        const cx = Math.floor(q.x / cs), cy = Math.floor(q.y / cs), cz = Math.floor(q.z / cs);
        for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
          const cell = grid.get(`${cx + dx},${cy + dy},${cz + dz}`);
          if (!cell) continue;
          for (const j of cell) {
            const sp = smp[j];
            if (Math.hypot(sp.f.x - sq.f.x, sp.f.y - sq.f.y) <= thr) continue;
            const vx = q.x - sp.P.x, vy = q.y - sp.P.y, vz = q.z - sp.P.z;
            const dn = vx * sp.n.x + vy * sp.n.y + vz * sp.n.z;
            const lx = vx - dn * sp.n.x, ly = vy - dn * sp.n.y, lz = vz - dn * sp.n.z;
            if (lx * lx + ly * ly + lz * lz > lat * lat) continue;
            const gap = Math.abs(dn) - t / 2;
            if (gap >= clearance) continue;
            // the foot of q must lie on the sheet at p, not in a gap, relief or miter next to it
            const foot = { x: sp.f.x + lx * sp.tS.x + ly * sp.tS.y + lz * sp.tS.z, y: sp.f.y + lx * sp.tW.x + ly * sp.tW.y + lz * sp.tW.z };
            if (!inBlank(foot)) continue;
            const a = Math.min(sp.r, sq.r), b = Math.max(sp.r, sq.r);
            const pk = `${a}|${b}`;
            const prev = worst.get(pk);
            if (prev && prev.gap <= gap) continue;
            const ra = regions[a], rb = regions[b];
            const hemContact = (ra.kind === 'hem' || rb.kind === 'hem') && gap >= -1e-3;
            worst.set(pk, { a: ra, b: rb, gap, at: [(q.x + sp.P.x) / 2, (q.y + sp.P.y) / 2, (q.z + sp.P.z) / 2], severity: hemContact ? 'info' : 'error' });
          }
        }
      }
    }
    return [...worst.values()].sort((x, y) => x.gap - y.gap);
  }

  // ── manufacturability: minimum flange length for the press-brake die (Heuristic Tier,
  //    rule of thumb V = 6t / 8t / 10t, flange ≥ 0.7·V, see sheetMetalFlatPattern.ts)
  const checks: SheetMetalCheck[] = [];
  const minF = minFlangeForDie(t);
  for (let i = 0; i < chain.length - 1; i++) {
    const bent = (i > 0) || (chain.length > 2) || !!o.hemStart || !!o.hemEnd;
    if (!bent) continue;
    const len = Math.hypot(chain[i + 1].x - chain[i].x, chain[i + 1].y - chain[i].y);
    if (len < minF - 1e-9) checks.push({ code: 'min-flange', label: `F${i + 1}`, value: len, limit: minF });
  }
  if (e && tabs.length && e.length < minF - 1e-9) checks.push({ code: 'min-flange', label: 'edge', value: e.length, limit: minF });

  return {
    body: {
      geometry: soup(out),
      section: result,
      flatLoops: loops.map((l) => l.map(shift)),
      bendLines: lines,
      bendTable: bendTable(lines, t),
      blank: { length: maxX - minX, width: maxY - minY },
      collisions,
      checks,
    },
  };
}

/** Drops collinear vertices of a closed loop. */
function simplifyLoop(l: P2[]): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < l.length; i++) {
    const a = l[(i - 1 + l.length) % l.length], b = l[i], c = l[(i + 1) % l.length];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cr) > 1e-9) out.push(b);
  }
  return out;
}

/** Signed area of a closed loop (positive = counter-clockwise). */
export function loopArea(l: P2[]): number {
  let a = 0;
  for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}

/**
 * AutoCAD R12 DXF of a flat pattern: cut contour on 0_CUT_OUTLINE, bend centre lines on
 * 1_BEND_UP / 2_BEND_DOWN with a callout on 4_ANNOTATION (same layers as the Sheet Metal
 * workbench export), bend-zone tangent lines (centre ± BA/2) on 5_BEND_ZONE and the bend
 * table as text rows under the blank.
 */
export function sheetMetalFlatDxf(
  flat: { flatLoops: P2[][]; bendLines: FlatBendLine[]; bendTable?: BendTableRow[] },
  thickness: number,
  title = 'FLAT PATTERN',
  opts: { bendZones?: boolean; table?: boolean } = {},
): string {
  const L: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$ACADVER', '1', 'AC1009', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  const f = (v: number) => v.toFixed(4);
  const line = (a: P2, b: P2, layer: string, color: number) =>
    L.push('0', 'LINE', '8', layer, '62', String(color), '10', f(a.x), '20', f(a.y), '30', '0.0', '11', f(b.x), '21', f(b.y), '31', '0.0');
  const text = (p: P2, h: number, s: string, layer: string, color: number) =>
    L.push('0', 'TEXT', '8', layer, '62', String(color), '10', f(p.x), '20', f(p.y), '30', '0.0', '40', h.toFixed(2), '1', s);
  for (const loop of flat.flatLoops) for (let i = 0; i < loop.length; i++) line(loop[i], loop[(i + 1) % loop.length], '0_CUT_OUTLINE', 7);
  flat.bendLines.forEach((b, i) => {
    line(b.a, b.b, b.up ? '1_BEND_UP' : '2_BEND_DOWN', b.up ? 3 : 2);
    text({ x: (b.a.x + b.b.x) / 2 + 1, y: (b.a.y + b.b.y) / 2 + 1 }, 2.5, `B${i + 1} ${b.up ? 'UP' : 'DOWN'} ${b.angle.toFixed(1)}deg R${b.radius.toFixed(2)}`, '4_ANNOTATION', b.up ? 3 : 2);
    if (opts.bendZones !== false && b.ba > 1e-6) {
      const dx = b.b.x - b.a.x, dy = b.b.y - b.a.y, len = Math.hypot(dx, dy);
      if (len > 1e-9) {
        const nx = (-dy / len) * (b.ba / 2), ny = (dx / len) * (b.ba / 2);
        for (const sg of [1, -1]) line({ x: b.a.x + nx * sg, y: b.a.y + ny * sg }, { x: b.b.x + nx * sg, y: b.b.y + ny * sg }, '5_BEND_ZONE', 8);
      }
    }
  });
  text({ x: 0, y: -6 }, 3, `${title} t=${thickness}`, '4_ANNOTATION', 7);
  if (opts.table !== false && flat.bendTable?.length) {
    text({ x: 0, y: -12 }, 2.5, 'BEND  DIR   ANGLE   R      K      BA     BD', '6_BEND_TABLE', 7);
    flat.bendTable.forEach((r, i) => {
      const row = `${r.id.padEnd(5)} ${(r.up ? 'UP' : 'DOWN').padEnd(5)} ${r.angle.toFixed(1).padStart(6)} ${r.radius.toFixed(2).padStart(6)} ${r.k.toFixed(3)} ${r.ba.toFixed(2).padStart(6)} ${r.bd.toFixed(2).padStart(6)} ${r.kind.toUpperCase()}`;
      text({ x: 0, y: -16 - 4 * i }, 2.5, row, '6_BEND_TABLE', 7);
    });
  }
  L.push('0', 'ENDSEC', '0', 'EOF');
  return L.join('\n');
}

function dedupe(pts: P2[]): P2[] {
  const out: P2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-7) out.push(p);
  }
  if (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < 1e-7) out.pop();
  return out;
}

/**
 * Orders the non-construction sketch lines into one chain. Returns `closed: true` for a
 * loop (a base-flange plate) and null when the lines branch or are disconnected.
 */
export function lineChain(
  lines: { p1: string; p2: string }[],
  points: Record<string, P2>,
): { pts: P2[]; closed: boolean } | null {
  if (!lines.length) return null;
  const adj = new Map<string, string[]>();
  const add = (a: string, b: string) => { const l = adj.get(a); if (l) l.push(b); else adj.set(a, [b]); };
  for (const l of lines) { add(l.p1, l.p2); add(l.p2, l.p1); }
  for (const v of adj.values()) if (v.length > 2) return null;
  const ends = [...adj.entries()].filter(([, v]) => v.length === 1).map(([k]) => k);
  const closed = ends.length === 0;
  if (!closed && ends.length !== 2) return null;
  const start = closed ? lines[0].p1 : ends[0];
  const order = [start];
  let prev = '', cur = start;
  for (;;) {
    const next = (adj.get(cur) || []).find((n) => n !== prev);
    if (!next || next === start) break;
    order.push(next);
    prev = cur; cur = next;
    if (order.length > lines.length + 1) return null;
  }
  if (order.length !== (closed ? lines.length : lines.length + 1)) return null;
  const pts = order.map((id) => points[id]);
  if (pts.some((p) => !p)) return null;
  return { pts: pts.map((p) => ({ x: p.x, y: p.y })), closed };
}

// ───────────────────────────── Curves, sweep and surfaces ─────────────────────────────

type V3 = THREE.Vector3;

/**
 * Orders the non-construction lines and arcs of a sketch into one sampled polyline (sketch
 * coords). A lone circle is a closed loop. Null when the curves branch or are disconnected.
 */
export function curveChain(s: Sketch): { pts: P2[]; closed: boolean } | null {
  const ents = s.entities.filter((e) => !e.construction && (e.type === 'line' || e.type === 'arc' || e.type === 'circle'));
  if (!ents.length) return null;
  const circle = ents.find((e) => e.type === 'circle');
  if (circle) {
    if (ents.length !== 1) return null;
    const pts = sampleEntity(s, circle, 96);
    pts.pop();
    return { pts, closed: true };
  }
  const segs = ents as Extract<SkEntity, { type: 'line' | 'arc' }>[];
  const adj = new Map<string, number[]>();
  const add = (p: string, i: number) => { const l = adj.get(p); if (l) l.push(i); else adj.set(p, [i]); };
  segs.forEach((e, i) => { add(e.p1, i); add(e.p2, i); });
  for (const v of adj.values()) if (v.length > 2) return null;
  const ends = [...adj.entries()].filter(([, v]) => v.length === 1).map(([k]) => k);
  const closed = ends.length === 0;
  if (!closed && ends.length !== 2) return null;
  const used = new Set<number>();
  const out: P2[] = [];
  let cur = closed ? segs[0].p1 : ends[0];
  for (;;) {
    const i = (adj.get(cur) || []).find((k) => !used.has(k));
    if (i === undefined) break;
    used.add(i);
    const e = segs[i];
    let pts = sampleEntity(s, e, 96);
    if (e.p1 !== cur) pts = pts.reverse();
    out.push(...(out.length ? pts.slice(1) : pts));
    cur = e.p1 === cur ? e.p2 : e.p1;
  }
  if (used.size !== segs.length || out.length < 2) return null;
  if (closed) out.pop();
  return { pts: out, closed };
}

function pathTangents(path: V3[], closed: boolean): V3[] {
  const n = path.length;
  return path.map((_, i) => {
    const a = closed ? path[(i - 1 + n) % n] : path[Math.max(0, i - 1)];
    const b = closed ? path[(i + 1) % n] : path[Math.min(n - 1, i + 1)];
    return b.clone().sub(a).normalize();
  });
}

/**
 * Rotation-minimising frames by the double-reflection method (Wang, Jüttler, Zheng & Liu,
 * ACM TOG 27(1), 2008) — Scientific Tier. Returns the transported reference vector per
 * sample; a closed path spreads the holonomy mismatch linearly so the ends meet.
 */
export function rmFrames(path: V3[], closed: boolean, r0: V3): { t: V3[]; r: V3[] } {
  const n = path.length;
  const t = pathTangents(path, closed);
  const r: V3[] = [r0.clone().addScaledVector(t[0], -r0.dot(t[0])).normalize()];
  const step = (i: number, j: number, ri: V3): V3 => {
    const v1 = path[j].clone().sub(path[i]);
    const c1 = v1.dot(v1);
    if (c1 < 1e-18) return ri.clone();
    const rL = ri.clone().addScaledVector(v1, (-2 / c1) * v1.dot(ri));
    const tL = t[i].clone().addScaledVector(v1, (-2 / c1) * v1.dot(t[i]));
    const v2 = t[j].clone().sub(tL);
    const c2 = v2.dot(v2);
    return c2 < 1e-18 ? rL : rL.addScaledVector(v2, (-2 / c2) * v2.dot(rL));
  };
  for (let i = 0; i < n - 1; i++) r.push(step(i, i + 1, r[i]));
  if (closed && n > 2) {
    const back = step(n - 1, 0, r[n - 1]);
    const alpha = Math.atan2(new THREE.Vector3().crossVectors(back, r[0]).dot(t[0]), back.dot(r[0]));
    const cum = [0];
    for (let i = 1; i < n; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]));
    const L = cum[n - 1] + path[0].distanceTo(path[n - 1]);
    for (let i = 1; i < n; i++) r[i].applyAxisAngle(t[i], (alpha * cum[i]) / L);
  }
  return { t, r };
}

/**
 * Places a profile (world points) along a path: rows[i] = profile at path sample i. The
 * profile keeps its position relative to the path start; `twistDeg` and `endScale` grow
 * linearly with arc length.
 */
export function sweepRows(profile: V3[], profileX: V3, pathIn: V3[], closedPath: boolean, twistDeg = 0, endScale = 1): { rows: V3[][]; t: V3[]; ccw: boolean } {
  // twisted / tapered sections need fine stations: ruled faces between rotated sections
  // lose ~(Δθ)² of volume, so keep Δθ ≤ 1° and ≥ 64 stations, splitting every path segment
  // proportionally (original corners stay stations)
  let path = pathIn;
  if (Math.abs(twistDeg) > 1e-9 || Math.abs(endScale - 1) > 1e-9) {
    const want = Math.min(720, Math.max(64, Math.ceil(Math.abs(twistDeg))));
    const segs = closedPath ? pathIn.length : pathIn.length - 1;
    const lens = Array.from({ length: segs }, (_, i) => pathIn[i].distanceTo(pathIn[(i + 1) % pathIn.length]));
    const total = lens.reduce((a, b) => a + b, 0) || 1;
    path = [];
    for (let i = 0; i < segs; i++) {
      const k = Math.max(1, Math.ceil((lens[i] / total) * want));
      for (let q = 0; q < k; q++) path.push(pathIn[i].clone().lerp(pathIn[(i + 1) % pathIn.length], q / k));
    }
    if (!closedPath) path.push(pathIn[pathIn.length - 1].clone());
  }
  const t0 = pathTangents(path, closedPath)[0];
  let x0 = profileX.clone().addScaledVector(t0, -profileX.dot(t0));
  if (x0.lengthSq() < 1e-10) x0 = new THREE.Vector3(1, 0, 0).addScaledVector(t0, -t0.x);
  if (x0.lengthSq() < 1e-10) x0 = new THREE.Vector3(0, 1, 0).addScaledVector(t0, -t0.y);
  x0.normalize();
  const { t, r } = rmFrames(path, closedPath, x0);
  const anchor = path[0];
  const y0 = new THREE.Vector3().crossVectors(t[0], r[0]);
  const uv = profile.map((q) => { const d = q.clone().sub(anchor); return { u: d.dot(r[0]), v: d.dot(y0) }; });
  let area = 0;
  for (let j = 0; j < uv.length; j++) { const a = uv[j], b = uv[(j + 1) % uv.length]; area += a.u * b.v - b.u * a.v; }
  const n = path.length;
  const cum = [0];
  for (let i = 1; i < n; i++) cum.push(cum[i - 1] + path[i].distanceTo(path[i - 1]));
  const L = (closedPath ? cum[n - 1] + path[0].distanceTo(path[n - 1]) : cum[n - 1]) || 1;
  const tw = (twistDeg * Math.PI) / 180;
  const rows = path.map((p, i) => {
    const f = cum[i] / L;
    const th = tw * f, k = 1 + (endScale - 1) * f;
    const X = r[i], Y = new THREE.Vector3().crossVectors(t[i], X);
    const c = Math.cos(th), s = Math.sin(th);
    return uv.map(({ u, v }) => p.clone().addScaledVector(X, k * (u * c - v * s)).addScaledVector(Y, k * (u * s + v * c)));
  });
  return { rows, t, ccw: area > 0 };
}

/**
 * True when the profile plane contains the path tangent at the start: the profile is then
 * projected onto the plane normal to the path and collapses to a line (zero-volume solid).
 * Compares the projected area with the profile's own area (Heuristic Tier, 1 % threshold).
 */
export function sweepProfileDegenerate(profile: V3[], profileX: V3, path: V3[], closedPath: boolean): boolean {
  const { rows, ccw: _c } = sweepRows(profile, profileX, [path[0], path[1]], false);
  void _c;
  const proj = rows[0];
  const area2 = (pts: V3[]) => {
    const n = new THREE.Vector3();
    for (let j = 0; j < pts.length; j++) n.add(new THREE.Vector3().crossVectors(pts[j], pts[(j + 1) % pts.length]));
    return n.length() / 2;
  };
  void closedPath;
  const a0 = area2(profile);
  return a0 > 0 && area2(proj) < 0.01 * a0;
}

/** Swept solid of a closed profile; open paths get flat end caps. */
export function sweepSolid(profile: V3[], profileX: V3, path: V3[], closedPath: boolean, twistDeg = 0, endScale = 1): THREE.BufferGeometry | null {
  if (profile.length < 3 || path.length < 2) return null;
  if (sweepProfileDegenerate(profile, profileX, path, closedPath)) return null;
  let sw = sweepRows(profile, profileX, path, closedPath, twistDeg, endScale);
  // side quads face outwards when the profile runs counter-clockwise about the tangent
  if (!sw.ccw) sw = sweepRows([...profile].reverse(), profileX, path, closedPath, twistDeg, endScale);
  const { rows, t } = sw;
  const m = rows[0].length, nr = rows.length;
  const out: number[] = [];
  const last = closedPath ? nr : nr - 1;
  for (let i = 0; i < last; i++) {
    const A = rows[i], B = rows[(i + 1) % nr];
    for (let j = 0; j < m; j++) {
      const a = A[j], b = A[(j + 1) % m], c = B[(j + 1) % m], d = B[j];
      tri(out, a, b, c);
      tri(out, a, c, d);
    }
  }
  if (!closedPath) {
    capTriangles(out, rows[0], t[0].clone().negate());
    capTriangles(out, rows[nr - 1], t[nr - 1]);
  }
  return soup(out);
}

/**
 * Structured surface: rows[i][j] — j runs along the generating curve (u), i along the
 * extrusion / revolution / loft / sweep direction (v).
 */
export interface SurfaceGrid { rows: V3[][]; closedU: boolean; closedV: boolean }

function gridCells(g: SurfaceGrid): [number, number, number, number][] {
  const nr = g.rows.length, m = g.rows[0].length;
  const idx = (i: number, j: number) => (i % nr) * m + (j % m);
  const cells: [number, number, number, number][] = [];
  for (let i = 0; i < (g.closedV ? nr : nr - 1); i++)
    for (let j = 0; j < (g.closedU ? m : m - 1); j++) cells.push([idx(i, j), idx(i, j + 1), idx(i + 1, j + 1), idx(i + 1, j)]);
  return cells;
}

/** Triangle mesh of a surface for display. */
export function gridMesh(g: SurfaceGrid): THREE.BufferGeometry {
  const P = g.rows.flat();
  const out: number[] = [];
  for (const [a, b, c, d] of gridCells(g)) { tri(out, P[a], P[b], P[c]); tri(out, P[a], P[c], P[d]); }
  const geo = soup(out);
  geo.computeVertexNormals();
  return geo;
}

/** Surface area, mm². */
export function gridArea(g: SurfaceGrid): number {
  const P = g.rows.flat();
  let A = 0;
  const e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (const [a, b, c, d] of gridCells(g)) {
    A += 0.5 * e1.subVectors(P[b], P[a]).cross(e2.subVectors(P[c], P[a])).length();
    A += 0.5 * e1.subVectors(P[c], P[a]).cross(e2.subVectors(P[d], P[a])).length();
  }
  return A;
}

/**
 * Thicken (SolidWorks Thicken / Inventor Thicken-Offset): offsets the surface along its
 * vertex normals and closes the open boundaries with side walls → watertight solid.
 * 'out' grows along du×dv, 'in' against it, 'both' half each way. Heuristic Tier.
 */
export function thickenGrid(g: SurfaceGrid, thickness: number, side: 'out' | 'in' | 'both'): THREE.BufferGeometry | null {
  const nr = g.rows.length, m = g.rows[0]?.length ?? 0;
  if (nr < 2 || m < 2 || !(thickness > 0)) return null;
  const P = g.rows.flat();
  const cells = gridCells(g);
  // facet normals (du × dv) of every cell, then a mitred unit offset per vertex: the
  // displacement d with nᵢ·d = 1 for each distinct adjacent facet, so offset faces stay
  // parallel to the facets (exact for prismatic surfaces, like the Shell offset)
  const cellN = cells.map(([a, b, c, d]) => new THREE.Vector3().subVectors(P[c], P[a]).cross(new THREE.Vector3().subVectors(P[d], P[b])).normalize());
  const around: number[][] = P.map(() => []);
  cells.forEach((q, k) => { for (const v of q) around[v].push(k); });
  const centroid = centroidOf(P.map((p) => p.clone()));
  let sense = 0;
  cells.forEach(([a], k) => { if (Number.isFinite(cellN[k].x)) sense += cellN[k].dot(P[a].clone().sub(centroid)); });
  const flip = sense < 0 ? -1 : 1; // 'out' points away from the surface centroid
  const D: V3[] = P.map((_, v) => {
    const ns: V3[] = [];
    for (const k of around[v]) {
      const n = cellN[k];
      if (!Number.isFinite(n.x) || n.lengthSq() < 0.5) continue;
      if (!ns.some((q) => q.dot(n) > 0.99999)) ns.push(n.clone().multiplyScalar(flip));
    }
    if (!ns.length) return new THREE.Vector3();
    const pick = [ns[0]];
    let best = -1, bestV = 1 - 1e-6;
    ns.forEach((q, i) => { const val = Math.abs(q.dot(pick[0])); if (val < bestV) { bestV = val; best = i; } });
    if (best >= 0) pick.push(ns[best]);
    const d = solvePlanes(pick, pick.map(() => 1));
    if (d.length() > 4) d.setLength(4);
    return d;
  });
  const o1 = side === 'out' ? thickness : side === 'in' ? 0 : thickness / 2;
  const o0 = o1 - thickness;
  const top = P.map((p, k) => p.clone().addScaledVector(D[k], o1));
  const bot = P.map((p, k) => p.clone().addScaledVector(D[k], o0));
  const out: number[] = [];
  const edges = new Set<string>();
  const tris: [number, number, number][] = [];
  for (const [a, b, c, d] of gridCells(g)) tris.push([a, b, c], [a, c, d]);
  for (const [a, b, c] of tris) { edges.add(`${a},${b}`); edges.add(`${b},${c}`); edges.add(`${c},${a}`); }
  for (const [a, b, c] of tris) { tri(out, top[a], top[b], top[c]); tri(out, bot[a], bot[c], bot[b]); }
  for (const [a, b, c] of tris) {
    for (const [x, y] of [[a, b], [b, c], [c, a]] as [number, number][]) {
      if (edges.has(`${y},${x}`)) continue;
      tri(out, top[x], bot[x], bot[y]);
      tri(out, top[x], bot[y], top[y]);
    }
  }
  return soup(out);
}

/** Resamples an open polyline to `m` points by arc length (ends kept). */
export function resampleOpen(pts: V3[], m: number): V3[] {
  const cum = [0];
  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + pts[i].distanceTo(pts[i - 1]));
  const L = cum[cum.length - 1];
  const res: V3[] = [];
  let seg = 0;
  for (let k = 0; k < m; k++) {
    const s = (L * k) / (m - 1);
    while (seg < pts.length - 2 && cum[seg + 1] < s) seg++;
    const f = (s - cum[seg]) / Math.max(1e-12, cum[seg + 1] - cum[seg]);
    res.push(pts[seg].clone().lerp(pts[seg + 1], Math.min(1, Math.max(0, f))));
  }
  return res;
}

/** Ruled surface rows through curves (all open or all closed), aligned to avoid twisting. */
export function loftRows(curves: V3[][], closed: boolean, samples = 72): V3[][] | null {
  if (curves.length < 2) return null;
  const rows = curves.map((c) => (closed ? resampleLoop(c, samples) : resampleOpen(c, samples)));
  for (let i = 1; i < rows.length; i++) {
    const prev = rows[i - 1], cur = rows[i];
    if (!closed) {
      const keep = prev[0].distanceTo(cur[0]) + prev[samples - 1].distanceTo(cur[samples - 1]);
      const flip = prev[0].distanceTo(cur[samples - 1]) + prev[samples - 1].distanceTo(cur[0]);
      if (flip < keep) rows[i] = cur.reverse();
      continue;
    }
    if (newellNormal(cur).dot(newellNormal(prev)) < 0) cur.reverse();
    let bestS = 0, bestE = Infinity;
    for (let s = 0; s < samples; s++) {
      let e = 0;
      for (let j = 0; j < samples; j += 3) e += cur[(j + s) % samples].distanceToSquared(prev[j]);
      if (e < bestE) { bestE = e; bestS = s; }
    }
    rows[i] = cur.slice(bestS).concat(cur.slice(0, bestS));
  }
  return rows;
}
