/**
 * More polygon-modelling tools for the freeform cage, after the everyday Blender edit-mode set:
 * duplicate (Shift+D), select linked (L), grow / shrink selection (Ctrl +/−), flip normals,
 * smooth vertices, subdivide (flat), solidify, array, spin (lathe) and knife-less poke.
 * Pure functions (no React / window / document). Units: millimetres.
 *
 * Methodology: Heuristic Tier. Topology rewrites checked by the invariants of mesh.ts
 * (manifold, closed, oriented, Euler characteristic) in src/tests/freeform-mesh-tools.test.ts.
 * Smoothing is the uniform Laplacian (Taubin 1995, λ step only).
 */

import { add, clone, compact, cross, edgeKey, faceCentroid, len, lerp, mul, norm, sub, topology, weld, type FMesh, type V3 } from './mesh';

/** Copy the selected faces (own vertices), offset by `delta`. Returns the ids of the copies. */
export function duplicateFaces(m0: FMesh, faces: number[], delta: V3 = [0, 0, 0]): { mesh: FMesh; faces: number[] } {
  const m = clone(m0);
  const map = new Map<number, number>();
  const out: number[] = [];
  for (const fi of new Set(faces)) {
    const f = m0.f[fi];
    if (!f) continue;
    m.f.push(f.map((i) => {
      if (!map.has(i)) { map.set(i, m.v.length); m.v.push(add(m0.v[i], delta)); }
      return map.get(i)!;
    }));
    out.push(m.f.length - 1);
  }
  return { mesh: m, faces: out };
}

/** Faces connected (through shared edges) to the given faces. */
export function linkedFaces(m: FMesh, faces: number[]): number[] {
  const t = topology(m);
  const seen = new Set(faces.filter((f) => m.f[f]));
  const stack = [...seen];
  while (stack.length) {
    const fi = stack.pop()!;
    const f = m.f[fi];
    for (let i = 0; i < f.length; i++) {
      for (const g of t.edges.get(edgeKey(f[i], f[(i + 1) % f.length]))?.faces ?? []) {
        if (!seen.has(g)) { seen.add(g); stack.push(g); }
      }
    }
  }
  return [...seen].sort((a, b) => a - b);
}

/** Vertices connected to the given vertices. */
export function linkedVerts(m: FMesh, verts: number[]): number[] {
  const t = topology(m);
  const faces = [...new Set(verts.flatMap((v) => t.vf[v] ?? []))];
  const out = new Set(verts);
  for (const fi of linkedFaces(m, faces)) for (const i of m.f[fi]) out.add(i);
  return [...out].sort((a, b) => a - b);
}

/** Grow (+1) or shrink (−1) a face selection by one ring of vertex-adjacent faces. */
export function growFaces(m: FMesh, faces: number[], dir: 1 | -1): number[] {
  const t = topology(m);
  const sel = new Set(faces);
  if (dir > 0) {
    const out = new Set(sel);
    for (const fi of sel) for (const v of m.f[fi]) for (const g of t.vf[v]) out.add(g);
    return [...out].sort((a, b) => a - b);
  }
  // shrink: drop faces that touch a face outside the selection
  return [...sel].filter((fi) => m.f[fi].every((v) => t.vf[v].every((g) => sel.has(g)))).sort((a, b) => a - b);
}

/** Grow (+1) or shrink (−1) a vertex selection along edges. */
export function growVerts(m: FMesh, verts: number[], dir: 1 | -1): number[] {
  const t = topology(m);
  const sel = new Set(verts);
  const nb = (v: number) => (t.ve[v] ?? []).map((k) => { const e = t.edges.get(k)!; return e.a === v ? e.b : e.a; });
  if (dir > 0) {
    const out = new Set(sel);
    for (const v of sel) for (const w of nb(v)) out.add(w);
    return [...out].sort((a, b) => a - b);
  }
  return [...sel].filter((v) => nb(v).every((w) => sel.has(w))).sort((a, b) => a - b);
}

/** Reverse the winding of the selected faces (all faces when none given). */
export function flipFaces(m0: FMesh, faces?: number[]): FMesh {
  const m = clone(m0);
  const sel = faces && faces.length ? new Set(faces) : null;
  m.f = m.f.map((f, i) => (!sel || sel.has(i) ? [...f].reverse() : f));
  return m;
}

/**
 * Laplacian smoothing of the given vertices (all when none given): each moves `factor` of the
 * way to the mean of its edge neighbours, `iterations` times. Boundary vertices only follow
 * their boundary neighbours, so open edges do not shrink inwards.
 */
export function smoothVerts(m0: FMesh, verts: number[] | null, factor = 0.5, iterations = 1): FMesh {
  const m = clone(m0);
  const t = topology(m0);
  const which = verts && verts.length ? verts : m.v.map((_, i) => i);
  const boundary = new Set<number>();
  for (const e of t.edges.values()) if (e.faces.length === 1) { boundary.add(e.a); boundary.add(e.b); }
  for (let it = 0; it < iterations; it++) {
    const next = m.v.map((p) => [...p] as V3);
    for (const v of which) {
      let nbs = (t.ve[v] ?? []).map((k) => { const e = t.edges.get(k)!; return { w: e.a === v ? e.b : e.a, open: e.faces.length === 1 }; });
      if (boundary.has(v)) nbs = nbs.filter((q) => q.open);
      if (!nbs.length) continue;
      let c: V3 = [0, 0, 0];
      for (const q of nbs) c = add(c, m.v[q.w]);
      next[v] = lerp(m.v[v], mul(c, 1 / nbs.length), factor);
    }
    m.v = next;
  }
  return m;
}

/**
 * Flat subdivide of the selected faces (all when none given): each n-gon becomes n quads
 * around its centre, every edge of a selected face gets a midpoint. Neighbours that share a
 * split edge get the midpoint inserted too, so the cage stays watertight (they become n+1-gons).
 */
export function subdivideFaces(m0: FMesh, faces?: number[]): { mesh: FMesh; faces: number[] } {
  const m = clone(m0);
  const sel = new Set(faces && faces.length ? faces : m0.f.map((_, i) => i));
  const mid = new Map<string, number>();
  const midOf = (a: number, b: number) => {
    const k = edgeKey(a, b);
    if (!mid.has(k)) { mid.set(k, m.v.length); m.v.push(lerp(m0.v[a], m0.v[b], 0.5)); }
    return mid.get(k)!;
  };
  for (const fi of sel) { const f = m0.f[fi]; for (let i = 0; i < f.length; i++) midOf(f[i], f[(i + 1) % f.length]); }
  const outF: number[][] = [];
  const newSel: number[] = [];
  const crease: Record<string, number> = {};
  m0.f.forEach((f, fi) => {
    if (sel.has(fi)) {
      const c = m.v.length;
      m.v.push(faceCentroid(m0, fi));
      for (let i = 0; i < f.length; i++) {
        const prev = f[(i - 1 + f.length) % f.length], cur = f[i], next = f[(i + 1) % f.length];
        newSel.push(outF.length);
        outF.push([midOf(prev, cur), cur, midOf(cur, next), c]);
      }
    } else {
      // keep the neighbour closed: insert midpoints of split edges
      const g: number[] = [];
      for (let i = 0; i < f.length; i++) {
        g.push(f[i]);
        const k = edgeKey(f[i], f[(i + 1) % f.length]);
        if (mid.has(k)) g.push(mid.get(k)!);
      }
      outF.push(g);
    }
  });
  // creases follow both halves of a split edge
  for (const [k, w] of Object.entries(m0.crease)) {
    const mv = mid.get(k);
    if (mv == null) { crease[k] = w; continue; }
    const [a, b] = k.split('_').map(Number);
    crease[edgeKey(a, mv)] = w;
    crease[edgeKey(mv, b)] = w;
  }
  return { mesh: { v: m.v, f: outF, crease }, faces: newSel };
}

/** Poke: each selected face becomes a fan of triangles around its centre, raised by `offset` along the normal. */
export function pokeFaces(m0: FMesh, faces: number[], offset = 0): FMesh {
  const m = clone(m0);
  const sel = new Set(faces);
  const outF: number[][] = [];
  m0.f.forEach((f, fi) => {
    if (!sel.has(fi)) { outF.push(f); return; }
    let n: V3 = [0, 0, 0];
    for (let i = 0; i < f.length; i++) n = add(n, cross(m0.v[f[i]], m0.v[f[(i + 1) % f.length]]));
    const c = m.v.length;
    m.v.push(add(faceCentroid(m0, fi), mul(norm(n), offset)));
    for (let i = 0; i < f.length; i++) outF.push([f[i], f[(i + 1) % f.length], c]);
  });
  return { ...m, f: outF };
}

/** Area-weighted vertex normals. */
export function vertexNormals(m: FMesh): V3[] {
  const n: V3[] = m.v.map(() => [0, 0, 0]);
  for (const f of m.f) {
    let fn: V3 = [0, 0, 0];
    for (let i = 0; i < f.length; i++) fn = add(fn, cross(m.v[f[i]], m.v[f[(i + 1) % f.length]]));
    for (const i of f) n[i] = add(n[i], fn);
  }
  return n.map((q) => (len(q) > 0 ? norm(q) : q));
}

/**
 * Solidify modifier: gives an open surface a wall of `thickness` (mm). The shell is offset
 * inwards (against the normals), its faces reversed, and every boundary edge gets a rim quad.
 * A closed cage becomes a hollow body with an inner skin.
 */
export function solidify(m0: FMesh, thickness: number): FMesh {
  const vn = vertexNormals(m0);
  const n = m0.v.length;
  const v: V3[] = [...m0.v.map((p) => [...p] as V3), ...m0.v.map((p, i) => sub(p, mul(vn[i], thickness)))];
  const f: number[][] = [...m0.f.map((x) => [...x]), ...m0.f.map((x) => [...x].reverse().map((i) => i + n))];
  const t = topology(m0);
  m0.f.forEach((x, fi) => {
    for (let i = 0; i < x.length; i++) {
      const a = x[i], b = x[(i + 1) % x.length];
      const e = t.edges.get(edgeKey(a, b))!;
      if (e.faces.length === 1 && e.faces[0] === fi) f.push([b, a, a + n, b + n]);
    }
  });
  const crease: Record<string, number> = { ...m0.crease };
  return { v, f, crease };
}

/** Array modifier: `count` copies of the cage, each shifted by `step` from the previous one; touching copies are welded. */
export function arrayMesh(m0: FMesh, count: number, step: V3, mergeEps = 1e-3): FMesh {
  const k = Math.max(1, Math.min(200, Math.round(count)));
  const v: V3[] = [];
  const f: number[][] = [];
  const crease: Record<string, number> = {};
  for (let c = 0; c < k; c++) {
    const o = v.length;
    for (const p of m0.v) v.push(add(p, mul(step, c)));
    for (const x of m0.f) f.push(x.map((i) => i + o));
    for (const [key, w] of Object.entries(m0.crease)) { const [a, b] = key.split('_').map(Number); crease[edgeKey(a + o, b + o)] = w; }
  }
  const out = { v, f, crease };
  return k > 1 && mergeEps > 0 ? dropInnerFaces(weld(out, mergeEps)) : compact(out);
}

/** Two faces on the same vertices facing each other (left by a weld) are removed. */
function dropInnerFaces(m: FMesh): FMesh {
  const key = (x: number[]) => [...x].sort((a, b) => a - b).join(',');
  const count = new Map<string, number>();
  for (const x of m.f) count.set(key(x), (count.get(key(x)) ?? 0) + 1);
  return compact({ ...m, f: m.f.filter((x) => count.get(key(x)) === 1) });
}

/**
 * Spin (lathe): the selected edges or vertices' chain — given as an ordered list of points —
 * swept `angleDeg` around the axis through `centre` along `axis`, in `steps` segments.
 * A full turn closes on itself; points on the axis become poles (triangles).
 */
export function spinProfile(profile: V3[], axis: 0 | 1 | 2, angleDeg = 360, steps = 16, centre: V3 = [0, 0, 0]): FMesh {
  const full = Math.abs(Math.abs(angleDeg) - 360) < 1e-6;
  const seg = Math.max(3, Math.round(steps));
  const rings = full ? seg : seg + 1;
  const v: V3[] = [];
  const onAxis = (p: V3) => [0, 1, 2].filter((a) => a !== axis).every((a) => Math.abs(p[a] - centre[a]) < 1e-6);
  const id: number[][] = [];
  const pole = new Map<number, number>();
  for (let r = 0; r < rings; r++) {
    const th = ((angleDeg * Math.PI) / 180) * (r / seg);
    const [c, s] = [Math.cos(th), Math.sin(th)];
    id.push(profile.map((p, j) => {
      if (onAxis(p)) { if (!pole.has(j)) { pole.set(j, v.length); v.push([...p] as V3); } return pole.get(j)!; }
      const q = sub(p, centre);
      const [u, w] = axis === 0 ? [1, 2] : axis === 1 ? [2, 0] : [0, 1];
      const out: V3 = [...q] as V3;
      out[u] = q[u] * c - q[w] * s;
      out[w] = q[u] * s + q[w] * c;
      v.push(add(out, centre));
      return v.length - 1;
    }));
  }
  const f: number[][] = [];
  for (let r = 0; r < seg; r++) {
    const A = id[r], B = id[(r + 1) % rings];
    for (let j = 0; j + 1 < profile.length; j++) {
      const quad = [A[j], A[j + 1], B[j + 1], B[j]];
      const uniq = quad.filter((x, i) => quad.indexOf(x) === i);
      if (uniq.length >= 3) f.push(uniq);
    }
  }
  return compact({ v, f, crease: {} });
}
