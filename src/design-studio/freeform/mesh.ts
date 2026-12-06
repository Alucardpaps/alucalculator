/**
 * Freeform polygon cage — pure mesh engine (no React / window / document).
 *
 * Representation: face–vertex lists with an on-demand edge table (each edge knows its two
 * faces). For the 2-manifold cages this module produces it carries the same information as
 * a half-edge structure (next / twin are recovered from the face order) and keeps every
 * operation a plain array rewrite, which makes undo snapshots and serialisation trivial.
 * Units: millimetres.
 *
 * Methodology: topology operations (extrude, inset, loop cut, bevel of edge loops, bridge,
 * fill, merge, dissolve, delete, mirror) — Heuristic Tier, verified by topology invariants
 * (manifold, closed, Euler characteristic) in src/tests/freeform-mesh.test.ts.
 */

export type V3 = [number, number, number];

export interface FMesh {
  v: V3[];
  /** faces as CCW vertex index lists (outward normal by the right-hand rule) */
  f: number[][];
  /** crease weight per edge key (0…3, semi-sharp after DeRose et al. 1998) */
  crease: Record<string, number>;
}

export const edgeKey = (a: number, b: number) => (a < b ? `${a}_${b}` : `${b}_${a}`);
export const parseEdge = (k: string): [number, number] => k.split('_').map(Number) as [number, number];

export const clone = (m: FMesh): FMesh => ({ v: m.v.map((p) => [...p] as V3), f: m.f.map((x) => [...x]), crease: { ...m.crease } });

// ───────────────────────────── vector helpers ─────────────────────────────

export const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
export const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
export const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
export const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
export const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
export const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
export const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
export const lerp = (a: V3, b: V3, t: number): V3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

export function faceCentroid(m: FMesh, fi: number): V3 {
  const f = m.f[fi];
  let c: V3 = [0, 0, 0];
  for (const i of f) c = add(c, m.v[i]);
  return mul(c, 1 / f.length);
}

/** Newell normal (robust for non-planar polygons). */
export function faceNormal(m: FMesh, fi: number): V3 {
  const f = m.f[fi];
  const n: V3 = [0, 0, 0];
  for (let i = 0; i < f.length; i++) {
    const a = m.v[f[i]], b = m.v[f[(i + 1) % f.length]];
    n[0] += (a[1] - b[1]) * (a[2] + b[2]);
    n[1] += (a[2] - b[2]) * (a[0] + b[0]);
    n[2] += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return norm(n);
}

// ───────────────────────────── topology ─────────────────────────────

export interface Edge { a: number; b: number; faces: number[] }
export interface Topology {
  edges: Map<string, Edge>;
  /** faces around each vertex */
  vf: number[][];
  /** edge keys around each vertex */
  ve: string[][];
}

export function topology(m: FMesh): Topology {
  const edges = new Map<string, Edge>();
  const vf: number[][] = m.v.map(() => []);
  const ve: string[][] = m.v.map(() => []);
  m.f.forEach((f, fi) => {
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      vf[a].push(fi);
      const k = edgeKey(a, b);
      let e = edges.get(k);
      if (!e) { e = { a: Math.min(a, b), b: Math.max(a, b), faces: [] }; edges.set(k, e); ve[a].push(k); ve[b].push(k); }
      e.faces.push(fi);
    }
  });
  return { edges, vf, ve };
}

export interface TopoReport {
  manifold: boolean;
  closed: boolean;
  boundaryEdges: number;
  nonManifoldEdges: number;
  /** directed-edge consistency: every interior edge used once in each direction */
  oriented: boolean;
  /** V − E + F */
  euler: number;
  unusedVertices: number;
  degenerateFaces: number;
}

export function checkTopology(m: FMesh): TopoReport {
  const t = topology(m);
  let boundary = 0, nonMan = 0;
  for (const e of t.edges.values()) { if (e.faces.length === 1) boundary++; else if (e.faces.length > 2) nonMan++; }
  const directed = new Set<string>();
  let oriented = true;
  for (const f of m.f) for (let i = 0; i < f.length; i++) {
    const d = `${f[i]}>${f[(i + 1) % f.length]}`;
    if (directed.has(d)) oriented = false;
    directed.add(d);
  }
  const used = new Set(m.f.flat());
  return {
    manifold: nonMan === 0,
    closed: boundary === 0 && nonMan === 0,
    boundaryEdges: boundary,
    nonManifoldEdges: nonMan,
    oriented,
    euler: used.size - t.edges.size + m.f.length,
    unusedVertices: m.v.length - used.size,
    degenerateFaces: m.f.filter((f) => f.length < 3 || new Set(f).size !== f.length).length,
  };
}

/** Drop vertices no face uses and renumber (creases follow). */
export function compact(m: FMesh): FMesh {
  const map = new Map<number, number>();
  const v: V3[] = [];
  for (const f of m.f) for (const i of f) if (!map.has(i)) { map.set(i, v.length); v.push(m.v[i]); }
  const crease: Record<string, number> = {};
  for (const [k, w] of Object.entries(m.crease)) {
    const [a, b] = parseEdge(k);
    if (map.has(a) && map.has(b)) crease[edgeKey(map.get(a)!, map.get(b)!)] = w;
  }
  return { v, f: m.f.map((f) => f.map((i) => map.get(i)!)), crease };
}

// ───────────────────────────── primitives ─────────────────────────────

const empty = (): FMesh => ({ v: [], f: [], crease: {} });

/** Cube of edge `s` centred on the origin; `n` segments per edge. */
export function cube(s = 20, n = 1): FMesh {
  const m = empty();
  const N = Math.max(1, Math.round(n));
  const idx = new Map<string, number>();
  const vert = (x: number, y: number, z: number) => {
    const k = `${x},${y},${z}`;
    let i = idx.get(k);
    if (i === undefined) { i = m.v.length; m.v.push([((x / N) - 0.5) * s, ((y / N) - 0.5) * s, ((z / N) - 0.5) * s]); idx.set(k, i); }
    return i;
  };
  // six faces: (fixed axis, value, u axis, v axis) chosen so u × v points outwards
  const sides: [number, number, number, number][] = [[0, N, 1, 2], [0, 0, 2, 1], [1, N, 2, 0], [1, 0, 0, 2], [2, N, 0, 1], [2, 0, 1, 0]];
  for (const [ax, val, ua, va] of sides) {
    for (let i = 0; i < N; i++) for (let j = 0; j < N; j++) {
      const P = (u: number, w: number) => { const c = [0, 0, 0]; c[ax] = val; c[ua] = u; c[va] = w; return vert(c[0], c[1], c[2]); };
      m.f.push([P(i, j), P(i + 1, j), P(i + 1, j + 1), P(i, j + 1)]);
    }
  }
  return fixOrientation(m);
}

export function plane(s = 20, n = 1): FMesh {
  const m = empty();
  const N = Math.max(1, Math.round(n));
  for (let j = 0; j <= N; j++) for (let i = 0; i <= N; i++) m.v.push([(i / N - 0.5) * s, 0, (0.5 - j / N) * s]);
  for (let j = 0; j < N; j++) for (let i = 0; i < N; i++) {
    const a = j * (N + 1) + i;
    m.f.push([a, a + 1, a + N + 2, a + N + 1].reverse());
  }
  // faces point +Y
  return m.f.length && faceNormal(m, 0)[1] < 0 ? { ...m, f: m.f.map((f) => [...f].reverse()) } : m;
}

/** Cylinder along Y: radius r, height h, `seg` around, `rings` along, capped with n-gons. */
export function cylinder(r = 10, h = 20, seg = 8, rings = 1): FMesh {
  const m = empty();
  const S = Math.max(3, Math.round(seg)), R = Math.max(1, Math.round(rings));
  for (let j = 0; j <= R; j++) for (let i = 0; i < S; i++) {
    const a = (2 * Math.PI * i) / S;
    m.v.push([r * Math.cos(a), -h / 2 + (h * j) / R, -r * Math.sin(a)]);
  }
  for (let j = 0; j < R; j++) for (let i = 0; i < S; i++) {
    const a = j * S + i, b = j * S + ((i + 1) % S);
    m.f.push([a, b, b + S, a + S]);
  }
  m.f.push(Array.from({ length: S }, (_, i) => S - 1 - i)); // bottom
  m.f.push(Array.from({ length: S }, (_, i) => R * S + i)); // top
  return fixOrientation(m);
}

/** UV sphere: `seg` around, `rings` from pole to pole (triangle fans at the poles). */
export function sphere(r = 10, seg = 12, rings = 6): FMesh {
  const m = empty();
  const S = Math.max(3, Math.round(seg)), R = Math.max(2, Math.round(rings));
  m.v.push([0, r, 0]);
  for (let j = 1; j < R; j++) {
    const phi = (Math.PI * j) / R;
    for (let i = 0; i < S; i++) {
      const a = (2 * Math.PI * i) / S;
      m.v.push([r * Math.sin(phi) * Math.cos(a), r * Math.cos(phi), -r * Math.sin(phi) * Math.sin(a)]);
    }
  }
  const south = m.v.length;
  m.v.push([0, -r, 0]);
  const ring = (j: number, i: number) => 1 + (j - 1) * S + (i % S);
  for (let i = 0; i < S; i++) m.f.push([0, ring(1, i), ring(1, i + 1)]);
  for (let j = 1; j < R - 1; j++) for (let i = 0; i < S; i++) m.f.push([ring(j, i), ring(j + 1, i), ring(j + 1, i + 1), ring(j, i + 1)]);
  for (let i = 0; i < S; i++) m.f.push([south, ring(R - 1, i + 1), ring(R - 1, i)]);
  return fixOrientation(m);
}

/** Torus around Y: major radius R, minor r. */
export function torus(Rm = 15, r = 5, seg = 12, sides = 8): FMesh {
  const m = empty();
  const S = Math.max(3, Math.round(seg)), T = Math.max(3, Math.round(sides));
  for (let i = 0; i < S; i++) {
    const u = (2 * Math.PI * i) / S;
    for (let j = 0; j < T; j++) {
      const w = (2 * Math.PI * j) / T;
      const rr = Rm + r * Math.cos(w);
      m.v.push([rr * Math.cos(u), r * Math.sin(w), -rr * Math.sin(u)]);
    }
  }
  const id = (i: number, j: number) => (i % S) * T + (j % T);
  for (let i = 0; i < S; i++) for (let j = 0; j < T; j++) m.f.push([id(i, j), id(i + 1, j), id(i + 1, j + 1), id(i, j + 1)]);
  return fixOrientation(m);
}

/** Make faces consistently oriented and pointing outwards (closed cages: signed volume > 0). */
export function fixOrientation(m: FMesh): FMesh {
  if (!m.f.length) return m;
  const t = topology(m);
  const f = m.f.map((x) => [...x]);
  const seen = new Array(f.length).fill(false);
  const hasDir = (fi: number, a: number, b: number) => { const x = f[fi]; for (let i = 0; i < x.length; i++) if (x[i] === a && x[(i + 1) % x.length] === b) return true; return false; };
  for (let s = 0; s < f.length; s++) {
    if (seen[s]) continue;
    seen[s] = true;
    const queue = [s];
    while (queue.length) {
      const fi = queue.pop()!;
      const x = f[fi];
      for (let i = 0; i < x.length; i++) {
        const a = x[i], b = x[(i + 1) % x.length];
        for (const g of t.edges.get(edgeKey(a, b))!.faces) {
          if (g === fi || seen[g]) continue;
          // the neighbour must run the shared edge the other way
          if (hasDir(g, a, b)) f[g].reverse();
          seen[g] = true;
          queue.push(g);
        }
      }
    }
  }
  const out = { ...m, f };
  if (signedVolume(out) < 0) out.f = out.f.map((x) => [...x].reverse());
  return out;
}

export function signedVolume(m: FMesh): number {
  let vol = 0;
  for (const f of m.f) for (let i = 1; i + 1 < f.length; i++) vol += dot(m.v[f[0]], cross(m.v[f[i]], m.v[f[i + 1]])) / 6;
  return vol;
}

// ───────────────────────────── operations ─────────────────────────────

/**
 * Region extrude: the selected faces move out as one region by `dist` along the region's mean
 * normal; every boundary edge of the region gets a side quad. Returns the new mesh and the
 * ids of the extruded (cap) faces, which keep their original indices.
 */
export function extrudeFaces(m0: FMesh, faces: number[], dist: number): { mesh: FMesh; faces: number[] } {
  const m = clone(m0);
  const sel = new Set(faces);
  if (!sel.size) return { mesh: m, faces: [] };
  let n: V3 = [0, 0, 0];
  for (const fi of sel) n = add(n, faceNormal(m, fi));
  n = norm(n);
  // duplicate every vertex of the region
  const dup = new Map<number, number>();
  for (const fi of sel) for (const i of m.f[fi]) if (!dup.has(i)) { dup.set(i, m.v.length); m.v.push(add(m.v[i], mul(n, dist))); }
  // boundary edges of the region (directed as in the selected face)
  const t = topology(m0);
  const side: number[][] = [];
  for (const fi of sel) {
    const f = m0.f[fi];
    for (let i = 0; i < f.length; i++) {
      const a = f[i], b = f[(i + 1) % f.length];
      const other = t.edges.get(edgeKey(a, b))!.faces.filter((g) => g !== fi);
      if (other.length && other.every((g) => sel.has(g))) continue;
      side.push([a, b, dup.get(b)!, dup.get(a)!]);
    }
  }
  for (const fi of sel) m.f[fi] = m.f[fi].map((i) => dup.get(i)!);
  m.f.push(...side);
  return { mesh: m, faces: [...sel] };
}

/** Individual inset: each selected face shrinks towards its centroid by `amount` (mm). */
export function insetFaces(m0: FMesh, faces: number[], amount: number): { mesh: FMesh; faces: number[] } {
  const m = clone(m0);
  const out: number[] = [];
  for (const fi of faces) {
    const f = m0.f[fi];
    const c = faceCentroid(m0, fi);
    const inner = f.map((i) => {
      const p = m.v[i];
      const toC = sub(c, p);
      const d = len(toC);
      const k = d > 1e-9 ? Math.min(0.95, amount / d) : 0;
      m.v.push(add(p, mul(toC, k)));
      return m.v.length - 1;
    });
    for (let i = 0; i < f.length; i++) m.f.push([f[i], f[(i + 1) % f.length], inner[(i + 1) % f.length], inner[i]]);
    m.f[fi] = inner;
    out.push(fi);
  }
  return { mesh: m, faces: out };
}

/** Ring of quads crossing edge `k`: oriented entry edges [from, to] where `from` keeps one side. */
export function edgeRing(m: FMesh, k: string): { faces: number[]; edges: [number, number][]; closed: boolean } {
  const t = topology(m);
  const e = t.edges.get(k);
  if (!e) return { faces: [], edges: [], closed: false };
  const walk = (startFace: number, a: number, b: number) => {
    const faces: number[] = [], edges: [number, number][] = [[a, b]];
    let fi = startFace, x = a, y = b;
    for (let guard = 0; guard < 100000; guard++) {
      const f = m.f[fi];
      if (f.length !== 4) break;
      const ia = f.indexOf(x), ib = f.indexOf(y);
      // quad [p, q, r, s]: edge p–q is opposite r–s with p next to s and q next to r
      const nextOf = (i: number) => f[(i + 1) % 4], prevOf = (i: number) => f[(i + 3) % 4];
      const xNb = nextOf(ia) === y ? prevOf(ia) : nextOf(ia);
      const yNb = nextOf(ib) === x ? prevOf(ib) : nextOf(ib);
      faces.push(fi);
      x = xNb; y = yNb;
      const ek = edgeKey(x, y);
      if (ek === k) return { faces, edges, closed: true };
      edges.push([x, y]);
      const nf = t.edges.get(ek)!.faces.filter((g) => g !== fi);
      if (nf.length !== 1 || faces.includes(nf[0])) break;
      fi = nf[0];
    }
    return { faces, edges, closed: false };
  };
  const A = walk(e.faces[0], e.a, e.b);
  if (A.closed || e.faces.length < 2) return A;
  const B = walk(e.faces[1], e.a, e.b);
  // join both directions: B reversed (without the shared entry edge) + A
  return { faces: [...B.faces.reverse(), ...A.faces], edges: [...B.edges.slice(1).reverse(), ...A.edges], closed: false };
}

/** Edge loop through edge `k`: continues straight across valence-4 vertices. */
export function edgeLoop(m: FMesh, k: string): { edges: string[]; verts: number[]; closed: boolean } {
  const t = topology(m);
  const e0 = t.edges.get(k);
  if (!e0) return { edges: [], verts: [], closed: false };
  const step = (from: number, at: number): number | null => {
    const ek = edgeKey(from, at);
    if (t.ve[at].length !== 4) return null;
    const facesOfE = new Set(t.edges.get(ek)!.faces);
    // the edge at `at` that shares no face with the incoming edge
    const cand = t.ve[at].filter((x) => x !== ek && !t.edges.get(x)!.faces.some((g) => facesOfE.has(g)));
    if (cand.length !== 1) return null;
    const [p, q] = parseEdge(cand[0]);
    return p === at ? q : p;
  };
  const forward = [e0.a, e0.b];
  for (let g = 0; g < 100000; g++) {
    const nx = step(forward[forward.length - 2], forward[forward.length - 1]);
    if (nx === null) break;
    if (nx === forward[0]) {
      const verts = forward;
      return { verts, edges: verts.map((v, i) => edgeKey(v, verts[(i + 1) % verts.length])), closed: true };
    }
    if (forward.includes(nx)) break;
    forward.push(nx);
  }
  const back = [e0.b, e0.a];
  for (let g = 0; g < 100000; g++) {
    const nx = step(back[back.length - 2], back[back.length - 1]);
    if (nx === null || back.includes(nx) || forward.includes(nx)) break;
    back.push(nx);
  }
  const verts = [...back.slice(2).reverse(), ...forward];
  return { verts, edges: verts.slice(0, -1).map((v, i) => edgeKey(v, verts[i + 1])), closed: false };
}

/**
 * Loop cut across the ring of quads through edge `k`. Each ring edge [from, to] is split at
 * `split(from, to)` ∈ (0, 1) measured from `from` (default `t`, the slide value).
 */
export function loopCut(m0: FMesh, k: string, t = 0.5, split?: (from: V3, to: V3) => number): { mesh: FMesh; verts: number[] } {
  const ring = edgeRing(m0, k);
  if (!ring.faces.length) return { mesh: clone(m0), verts: [] };
  const m = clone(m0);
  const at = new Map<string, number>();
  const newVerts: number[] = [];
  const cut = (a: number, b: number) => {
    const key = `${a}>${b}`, rev = `${b}>${a}`;
    if (at.has(key)) return at.get(key)!;
    if (at.has(rev)) return at.get(rev)!;
    const s = split ? split(m0.v[a], m0.v[b]) : t;
    m.v.push(lerp(m0.v[a], m0.v[b], Math.max(1e-4, Math.min(1 - 1e-4, s))));
    at.set(key, m.v.length - 1);
    newVerts.push(m.v.length - 1);
    return m.v.length - 1;
  };
  for (const [a, b] of ring.edges) cut(a, b);
  const ringFaces = new Set(ring.faces);
  // split each ring quad into two along the cut
  const rows: number[][] = [];
  for (let i = 0; i < ring.faces.length; i++) {
    const fi = ring.faces[i];
    const [a, b] = ring.edges[i];
    const [c, d] = ring.edges[(i + 1) % ring.edges.length]; // c is a's neighbour, d is b's
    const pa = cut(a, b), pc = cut(c, d);
    const f = m0.f[fi];
    // orientation: keep the face's winding
    const ia = f.indexOf(a);
    const forward = f[(ia + 1) % 4] === b;
    if (forward) rows.push([a, pa, pc, c], [pa, b, d, pc]);
    else rows.push([a, c, pc, pa], [pa, pc, d, b]);
  }
  // neighbouring faces outside the ring that use a split edge get the new vertex inserted
  const extra = new Map<string, number>();
  for (const [key, vi] of at) { const [a, b] = key.split('>').map(Number); extra.set(edgeKey(a, b), vi); }
  const faces: number[][] = [];
  m0.f.forEach((f, fi) => {
    if (ringFaces.has(fi)) return;
    const out: number[] = [];
    for (let i = 0; i < f.length; i++) {
      out.push(f[i]);
      const vi = extra.get(edgeKey(f[i], f[(i + 1) % f.length]));
      if (vi !== undefined) out.push(vi);
    }
    faces.push(out);
  });
  m.f = [...faces, ...rows];
  // creases on a split edge pass to both halves
  for (const [ek, vi] of extra) {
    const w = m0.crease[ek];
    if (!w) continue;
    const [a, b] = parseEdge(ek);
    m.crease[edgeKey(a, vi)] = w; m.crease[edgeKey(vi, b)] = w;
    delete m.crease[ek];
  }
  return { mesh: m, verts: newVerts };
}

/** Merge two faces across their shared edge (dissolve that edge). */
function mergeFaces(f1: number[], f2: number[], a: number, b: number): number[] | null {
  const i1 = f1.findIndex((x, i) => (x === a && f1[(i + 1) % f1.length] === b) || (x === b && f1[(i + 1) % f1.length] === a));
  if (i1 < 0) return null;
  const x = f1[i1], y = f1[(i1 + 1) % f1.length];
  const i2 = f2.findIndex((p, i) => p === y && f2[(i + 1) % f2.length] === x);
  if (i2 < 0) return null;
  const out: number[] = [];
  for (let i = 0; i < f1.length; i++) out.push(f1[(i1 + 1 + i) % f1.length]); // y … x
  for (let i = 1; i < f2.length - 1; i++) out.push(f2[(i2 + 1 + i) % f2.length]); // after x … before y
  return out;
}

/** Dissolve edges: the two faces of each edge become one (dangling 2-valent vertices removed). */
export function dissolveEdges(m0: FMesh, keys: string[]): FMesh {
  const m = clone(m0);
  const alive = m.f.map(() => true);
  for (const k of keys) {
    const [a, b] = parseEdge(k);
    const fs = m.f.map((f, i) => (alive[i] && f.some((x, j) => (x === a && f[(j + 1) % f.length] === b) || (x === b && f[(j + 1) % f.length] === a)) ? i : -1)).filter((i) => i >= 0);
    if (fs.length !== 2) continue;
    const merged = mergeFaces(m.f[fs[0]], m.f[fs[1]], a, b);
    if (!merged || merged.length < 3) continue;
    m.f[fs[0]] = merged;
    alive[fs[1]] = false;
    delete m.crease[k];
  }
  m.f = m.f.filter((_, i) => alive[i]);
  return removeTwoValent(m);
}

/** Remove vertices that sit between exactly two edges (they only add a kink to faces). */
function removeTwoValent(m: FMesh): FMesh {
  const t = topology(m);
  const drop = new Set<number>();
  t.ve.forEach((es, vi) => { if (es.length === 2 && t.vf[vi].length === 2) drop.add(vi); });
  if (!drop.size) return compact(m);
  return compact({ ...m, f: m.f.map((f) => f.filter((i) => !drop.has(i))).filter((f) => f.length >= 3) });
}

/**
 * Bevel (chamfer) of the closed edge loop through `k` on a quad cage: a loop cut `width`
 * away from the loop on each side, then the original loop is dissolved, leaving one flat
 * chamfer strip. Open loops / non-quad neighbourhoods are refused (null).
 */
export function bevelLoop(m0: FMesh, k: string, width: number): FMesh | null {
  const loop = edgeLoop(m0, k);
  if (!loop.closed || loop.verts.length < 3) return null;
  const t = topology(m0);
  const loopSet = new Set(loop.verts);
  // a rung on each side: an edge leaving the first loop vertex, not on the loop
  const v0 = loop.verts[0];
  const rungs = t.ve[v0].filter((x) => !loop.edges.includes(x));
  if (rungs.length !== 2) return null;
  let m = m0;
  const loopPts = new Set(loop.verts.map((i) => m0.v[i].join(',')));
  for (const r of rungs) {
    const [p, q] = parseEdge(r);
    const res = loopCut(m, edgeKey(p, q), 0.5, (from, to) => {
      // measure from the loop end of every rung
      const fromOnLoop = loopPts.has(from.join(','));
      const L = len(sub(to, from));
      const s = Math.min(0.45, width / Math.max(L, 1e-9));
      return fromOnLoop ? s : 1 - s;
    });
    if (!res.verts.length) return null;
    m = res.mesh;
  }
  // loop vertices keep their indices through loop cuts (new vertices are appended)
  void loopSet;
  return dissolveEdges(m, loop.edges);
}

/** Bridge two faces with the same vertex count: both are removed and joined by a quad tube. */
export function bridgeFaces(m0: FMesh, fa: number, fb: number): FMesh | null {
  const A = m0.f[fa], B = m0.f[fb];
  if (!A || !B || A.length !== B.length || fa === fb) return null;
  const n = A.length;
  // B runs the other way round; pick the rotation that pairs nearest vertices
  const Br = [...B].reverse();
  let best = 0, bestD = Infinity;
  for (let s = 0; s < n; s++) {
    let d = 0;
    for (let i = 0; i < n; i++) d += len(sub(m0.v[A[i]], m0.v[Br[(i + s) % n]]));
    if (d < bestD) { bestD = d; best = s; }
  }
  const m = clone(m0);
  m.f = m.f.filter((_, i) => i !== fa && i !== fb);
  for (let i = 0; i < n; i++) {
    const a0 = A[i], a1 = A[(i + 1) % n], b0 = Br[(i + best) % n], b1 = Br[(i + 1 + best) % n];
    m.f.push([a1, a0, b0, b1]);
  }
  return fixOrientation(m);
}

/** Boundary loops (each as a vertex cycle). */
export function boundaryLoops(m: FMesh): number[][] {
  const next = new Map<number, number>();
  const t = topology(m);
  for (const e of t.edges.values()) {
    if (e.faces.length !== 1) continue;
    const f = m.f[e.faces[0]];
    const i = f.indexOf(e.a);
    // boundary runs opposite to the face's own direction
    if (f[(i + 1) % f.length] === e.b) next.set(e.b, e.a); else next.set(e.a, e.b);
  }
  const loops: number[][] = [];
  const done = new Set<number>();
  for (const s of next.keys()) {
    if (done.has(s)) continue;
    const loop = [s];
    done.add(s);
    let c = next.get(s)!;
    while (c !== undefined && c !== s && !done.has(c)) { loop.push(c); done.add(c); c = next.get(c)!; }
    if (loop.length >= 3) loops.push(loop);
  }
  return loops;
}

/** Fill every boundary loop touching the given vertices (all loops when empty) with an n-gon. */
export function fillHoles(m0: FMesh, touching: number[] = []): FMesh {
  const m = clone(m0);
  const set = new Set(touching);
  for (const loop of boundaryLoops(m0)) if (!set.size || loop.some((v) => set.has(v))) m.f.push(loop);
  return m;
}

/** Merge vertices into their centroid. */
export function mergeVertices(m0: FMesh, verts: number[]): FMesh {
  if (verts.length < 2) return clone(m0);
  const keep = verts[0];
  let c: V3 = [0, 0, 0];
  for (const i of verts) c = add(c, m0.v[i]);
  const m = clone(m0);
  m.v[keep] = mul(c, 1 / verts.length);
  const set = new Set(verts);
  m.f = m.f.map((f) => {
    const out: number[] = [];
    for (const i of f) { const j = set.has(i) ? keep : i; if (out[out.length - 1] !== j) out.push(j); }
    if (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
    return out;
  }).filter((f) => f.length >= 3);
  return compact(m);
}

/** Weld vertices closer than `eps` (mm). */
export function weld(m0: FMesh, eps = 1e-4): FMesh {
  const map = new Map<string, number>();
  const remap = m0.v.map((p, i) => {
    const k = p.map((x) => Math.round(x / eps)).join(',');
    if (!map.has(k)) map.set(k, i);
    return map.get(k)!;
  });
  const f = m0.f.map((x) => {
    const out: number[] = [];
    for (const i of x) { const j = remap[i]; if (out[out.length - 1] !== j) out.push(j); }
    if (out.length > 1 && out[0] === out[out.length - 1]) out.pop();
    return out;
  }).filter((x) => x.length >= 3);
  return compact({ ...m0, f });
}

export function deleteFaces(m0: FMesh, faces: number[]): FMesh {
  const s = new Set(faces);
  return compact({ ...clone(m0), f: m0.f.filter((_, i) => !s.has(i)) });
}

export function deleteVertices(m0: FMesh, verts: number[]): FMesh {
  const s = new Set(verts);
  return compact({ ...clone(m0), f: m0.f.filter((f) => !f.some((i) => s.has(i))) });
}

/**
 * Mirror modifier: the cage is reflected across the plane `axis` = 0 and both halves are
 * welded on the plane (vertices within `eps` of it are snapped onto it). Faces lying on
 * the plane are dropped so the result closes up.
 */
export function mirror(m0: FMesh, axis: 0 | 1 | 2, eps = 1e-3): FMesh {
  const m = clone(m0);
  for (const p of m.v) if (Math.abs(p[axis]) < eps) p[axis] = 0;
  const onPlane = (f: number[]) => f.every((i) => m.v[i][axis] === 0);
  const half = m.f.filter((f) => !onPlane(f));
  const n = m.v.length;
  const v: V3[] = [...m.v];
  const twin = m.v.map((p, i) => {
    if (p[axis] === 0) return i;
    const q: V3 = [...p] as V3;
    q[axis] = -q[axis];
    v.push(q);
    return v.length - 1;
  });
  void n;
  const f = [...half, ...half.map((x) => [...x].reverse().map((i) => twin[i]))];
  const crease: Record<string, number> = { ...m.crease };
  for (const [k, w] of Object.entries(m.crease)) { const [a, b] = parseEdge(k); crease[edgeKey(twin[a], twin[b])] = w; }
  return compact({ v, f, crease });
}

/** Triangulate (fan) for display / export. */
export function triangulate(m: FMesh): Float32Array {
  let count = 0;
  for (const f of m.f) count += Math.max(0, f.length - 2);
  const out = new Float32Array(count * 9);
  let o = 0;
  for (const f of m.f) for (let i = 1; i + 1 < f.length; i++) {
    for (const j of [f[0], f[i], f[i + 1]]) { const p = m.v[j]; out[o++] = p[0]; out[o++] = p[1]; out[o++] = p[2]; }
  }
  return out;
}

/** triangle → face id table matching `triangulate` */
export function triangleFaces(m: FMesh): Int32Array {
  let count = 0;
  for (const f of m.f) count += Math.max(0, f.length - 2);
  const out = new Int32Array(count);
  let o = 0;
  m.f.forEach((f, fi) => { for (let i = 1; i + 1 < f.length; i++) out[o++] = fi; });
  return out;
}

// ───────────────────────────── import / serialise ─────────────────────────────

/** Triangle soup (mm) → cage: vertices welded, coplanar triangle pairs joined into quads. */
export function fromTriangles(pos: ArrayLike<number>, eps = 1e-3, quadify = true): FMesh {
  const v: V3[] = [];
  const map = new Map<string, number>();
  const id = (x: number, y: number, z: number) => {
    const k = `${Math.round(x / eps)},${Math.round(y / eps)},${Math.round(z / eps)}`;
    let i = map.get(k);
    if (i === undefined) { i = v.length; v.push([x, y, z]); map.set(k, i); }
    return i;
  };
  const f: number[][] = [];
  for (let i = 0; i + 8 < pos.length; i += 9) {
    const a = id(pos[i], pos[i + 1], pos[i + 2]), b = id(pos[i + 3], pos[i + 4], pos[i + 5]), c = id(pos[i + 6], pos[i + 7], pos[i + 8]);
    if (a !== b && b !== c && a !== c) f.push([a, b, c]);
  }
  let m: FMesh = { v, f, crease: {} };
  if (quadify) m = joinCoplanarTriangles(m);
  return m;
}

/** Join pairs of coplanar triangles sharing an edge into quads (cage clean-up after import). */
export function joinCoplanarTriangles(m0: FMesh, cosTol = 0.9999): FMesh {
  const t = topology(m0);
  const used = new Set<number>();
  const f: number[][] = [];
  const merged: number[][] = [];
  for (const e of t.edges.values()) {
    if (e.faces.length !== 2) continue;
    const [g, h] = e.faces;
    if (used.has(g) || used.has(h) || m0.f[g].length !== 3 || m0.f[h].length !== 3) continue;
    if (dot(faceNormal(m0, g), faceNormal(m0, h)) < cosTol) continue;
    const q = mergeFaces(m0.f[g], m0.f[h], e.a, e.b);
    if (!q || q.length !== 4) continue;
    used.add(g); used.add(h);
    merged.push(q);
  }
  m0.f.forEach((x, i) => { if (!used.has(i)) f.push(x); });
  return { ...m0, f: [...f, ...merged] };
}

export interface CageFile { kind: 'alucad-freeform-cage'; version: 1; mesh: FMesh; subdiv: number; mirror: (0 | 1 | 2)[] }

export function serializeCage(mesh: FMesh, subdiv: number, mirrorAxes: (0 | 1 | 2)[]): string {
  const file: CageFile = { kind: 'alucad-freeform-cage', version: 1, mesh, subdiv, mirror: mirrorAxes };
  return JSON.stringify(file);
}

export function parseCage(text: string): CageFile | null {
  try {
    const d = JSON.parse(text) as CageFile;
    if (d?.kind !== 'alucad-freeform-cage' || !Array.isArray(d.mesh?.v) || !Array.isArray(d.mesh?.f)) return null;
    return { ...d, mesh: { v: d.mesh.v, f: d.mesh.f, crease: d.mesh.crease || {} } };
  } catch { return null; }
}
