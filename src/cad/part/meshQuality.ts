/**
 * Mesh quality for the Part Studio mesh kernel — pure geometry, no React.
 *
 * The BVH boolean (three-bvh-csg) returns a triangle soup: vertices are not shared, cut
 * edges carry T-junctions (a vertex of one face lying inside an edge of its neighbour)
 * and, on coplanar / tangent contacts, faces can come back missing. This module turns that
 * soup into a closed 2-manifold and checks it:
 *
 *   • `weld`            — merges coincident vertices within a tolerance (spatial hash),
 *   • `cleanSolid`      — weld + T-junction repair (split the long edge at the junction
 *                         vertices) + degenerate-triangle removal, returned as a soup,
 *   • `checkManifold`   — every undirected edge must be used exactly once in each direction
 *                         (closed, consistently oriented); reports open / non-manifold edges,
 *   • `smoothShade`     — per-corner normals with a crease angle: faces whose normals differ
 *                         by less than the angle are averaged (cylinders read round), sharper
 *                         creases keep split normals (box edges stay crisp).
 *
 * Methodology — Scientific Tier: half-edge manifold test and crease-angle normal splitting
 * as in Botsch et al., "Polygon Mesh Processing" (2010), ch. 2 & 3; T-junction repair by
 * edge splitting as in the same reference §6.
 */
import * as THREE from 'three';

export interface WeldedMesh {
  /** xyz per vertex */
  pos: Float64Array;
  /** vertex indices, 3 per triangle */
  tri: Uint32Array;
}

export interface ManifoldReport {
  triangles: number;
  vertices: number;
  /** edges used by one triangle only, or not matched by an opposite half-edge */
  openEdges: number;
  /** edges shared by more than two triangles */
  nonManifoldEdges: number;
  /** total length (mm) of edges whose two windings do not balance — the size of any opening */
  openLength: number;
  /** closed, every edge shared by exactly two oppositely oriented triangles */
  watertight: boolean;
}

/** Weld tolerance for a part of this size (mm): float32 CSG noise grows with coordinates. */
export function weldTolerance(g: THREE.BufferGeometry): number {
  g.computeBoundingBox();
  const bb = g.boundingBox;
  if (!bb || bb.isEmpty()) return 2e-3;
  const diag = bb.max.distanceTo(bb.min);
  return Math.max(2e-3, diag * 4e-6);
}

/** Merge vertices closer than `tol` (mm). Degenerate triangles (two equal corners) are dropped. */
export function weld(g: THREE.BufferGeometry, tol = weldTolerance(g)): WeldedMesh {
  const p = g.getAttribute('position');
  const idx = g.getIndex();
  const n = idx ? idx.count : p.count;
  const cell = tol * 2;
  // numeric cell hash (collisions only cost an extra distance test)
  const grid = new Map<number, number[]>();
  const hash = (i: number, j: number, k: number) => ((i * 73856093) ^ (j * 19349663) ^ (k * 83492791)) | 0;
  const pos: number[] = [];
  const snap = (x: number, y: number, z: number): number => {
    const cx = Math.floor(x / cell), cy = Math.floor(y / cell), cz = Math.floor(z / cell);
    const t2 = tol * tol;
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      const l = grid.get(hash(cx + i, cy + j, cz + k));
      if (!l) continue;
      for (const v of l) {
        const dx = pos[3 * v] - x, dy = pos[3 * v + 1] - y, dz = pos[3 * v + 2] - z;
        if (dx * dx + dy * dy + dz * dz <= t2) return v;
      }
    }
    const id = pos.length / 3;
    pos.push(x, y, z);
    const key = hash(cx, cy, cz);
    const l = grid.get(key);
    if (l) l.push(id); else grid.set(key, [id]);
    return id;
  };
  const tri: number[] = [];
  for (let i = 0; i + 2 < n; i += 3) {
    const v: number[] = [];
    for (let k = 0; k < 3; k++) {
      const j = idx ? idx.getX(i + k) : i + k;
      v.push(snap(p.getX(j), p.getY(j), p.getZ(j)));
    }
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    tri.push(v[0], v[1], v[2]);
  }
  return { pos: new Float64Array(pos), tri: new Uint32Array(tri) };
}

const edgeKey = (a: number, b: number, nV: number) => a * nV + b;

/** How far a vertex may sit off an edge and still count as lying on it (mm). */
const offLineTol = (_L: number, tol: number) => 2 * tol;

/** Half-edge census of a welded mesh. */
export function checkWelded(m: WeldedMesh): ManifoldReport {
  const nV = m.pos.length / 3;
  const count = new Map<number, number>();
  for (let i = 0; i < m.tri.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const a = m.tri[i + k], b = m.tri[i + ((k + 1) % 3)];
      const key = edgeKey(a, b, nV);
      count.set(key, (count.get(key) || 0) + 1);
    }
  }
  let open = 0, nonManifold = 0, openLength = 0;
  const P = m.pos;
  for (const [key, c] of count) {
    const a = Math.floor(key / nV), b = key - a * nV;
    const back = count.get(edgeKey(b, a, nV)) || 0;
    if (a > b && back > 0) continue; // unordered pair already counted from the (b, a) side
    if (c !== back) openLength += Math.abs(c - back) * Math.hypot(P[3 * a] - P[3 * b], P[3 * a + 1] - P[3 * b + 1], P[3 * a + 2] - P[3 * b + 2]);
    if (c + back > 2) nonManifold++;
    else if (c !== 1 || back !== 1) open++;
  }
  return { triangles: m.tri.length / 3, vertices: nV, openEdges: open, nonManifoldEdges: nonManifold, openLength, watertight: open === 0 && nonManifold === 0 && m.tri.length > 0 };
}

export function checkManifold(g: THREE.BufferGeometry, tol?: number): ManifoldReport {
  return checkWelded(weld(g, tol));
}

/**
 * Split edges at T-junction vertices. Only half-edges without an opposite partner can host a
 * junction, and the junction vertex is an endpoint of another unmatched half-edge, so the
 * search stays among the open edges (a handful on a healthy boolean result).
 */
function repairTJunctions(m: WeldedMesh, tol: number): WeldedMesh {
  const nV = m.pos.length / 3;
  const P = m.pos;
  // an edge is "unbalanced" when its two windings are not used equally often: missing partner,
  // or a long edge overlapping a subdivided chain on the other side (2 vs 1)
  const cnt = new Map<number, number>();
  for (let i = 0; i < m.tri.length; i += 3) for (let k = 0; k < 3; k++) {
    const key = edgeKey(m.tri[i + k], m.tri[i + ((k + 1) % 3)], nV);
    cnt.set(key, (cnt.get(key) || 0) + 1);
  }
  const unbalanced = (a: number, b: number) => (cnt.get(edgeKey(a, b, nV)) || 0) !== (cnt.get(edgeKey(b, a, nV)) || 0);
  const openVerts = new Set<number>();
  for (const key of cnt.keys()) {
    const a = Math.floor(key / nV), b = key - a * nV;
    if (unbalanced(a, b)) { openVerts.add(a); openVerts.add(b); }
  }
  if (!openVerts.size) return m;
  const cand = [...openVerts].sort((u, v) => P[3 * u] - P[3 * v]);
  const xs = cand.map((v) => P[3 * v]);
  const lowerBound = (x: number) => { let lo = 0, hi = xs.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (xs[mid] < x) lo = mid + 1; else hi = mid; } return lo; };
  const splitCache = new Map<number, number[]>();
  /** vertices strictly inside edge a→b, sorted from a to b (computed once per undirected edge) */
  const splitsOf = (a: number, b: number): number[] => {
    const lo = Math.min(a, b), hi = Math.max(a, b);
    const key = edgeKey(lo, hi, nV);
    let sp = splitCache.get(key);
    if (!sp) { sp = splitsRaw(lo, hi); splitCache.set(key, sp); }
    return a === lo ? sp : sp.slice().reverse();
  };
  const splitsRaw = (a: number, b: number): number[] => {
    const ax = P[3 * a], ay = P[3 * a + 1], az = P[3 * a + 2];
    const dx = P[3 * b] - ax, dy = P[3 * b + 1] - ay, dz = P[3 * b + 2] - az;
    const L2 = dx * dx + dy * dy + dz * dz;
    if (L2 < tol * tol) return [];
    const L = Math.sqrt(L2);
    const out: { v: number; t: number }[] = [];
    const x0 = Math.min(ax, ax + dx) - tol, x1 = Math.max(ax, ax + dx) + tol;
    const y0 = Math.min(ay, ay + dy) - tol, y1 = Math.max(ay, ay + dy) + tol;
    const z0 = Math.min(az, az + dz) - tol, z1 = Math.max(az, az + dz) + tol;
    for (let i = lowerBound(x0); i < cand.length && xs[i] <= x1; i++) {
      const v = cand[i];
      if (v === a || v === b) continue;
      const px = P[3 * v], py = P[3 * v + 1], pz = P[3 * v + 2];
      if (py < y0 || py > y1 || pz < z0 || pz > z1) continue;
      const t = ((px - ax) * dx + (py - ay) * dy + (pz - az) * dz) / L2;
      if (t * L <= tol || (1 - t) * L <= tol) continue;
      const qx = ax + dx * t - px, qy = ay + dy * t - py, qz = az + dz * t - pz;
      const off = offLineTol(L, tol);
      if (qx * qx + qy * qy + qz * qz > off * off) continue;
      out.push({ v, t });
    }
    out.sort((p, q) => p.t - q.t);
    return out.map((o) => o.v);
  };
  const pos = Array.from(P);
  const tri: number[] = [];
  let changed = false;
  for (let i = 0; i < m.tri.length; i += 3) {
    const c = [m.tri[i], m.tri[i + 1], m.tri[i + 2]];
    const sp: number[][] = [0, 1, 2].map((k) => {
      const a = c[k], b = c[(k + 1) % 3];
      return unbalanced(a, b) ? splitsOf(a, b) : [];
    });
    const busy = sp.filter((s) => s.length).length;
    if (!busy) { tri.push(c[0], c[1], c[2]); continue; }
    changed = true;
    if (busy === 1) {
      // fan from the vertex opposite the split edge
      const k = sp.findIndex((s) => s.length);
      const a = c[k], b = c[(k + 1) % 3], o = c[(k + 2) % 3];
      const chain = [a, ...sp[k], b];
      for (let j = 0; j < chain.length - 1; j++) tri.push(o, chain[j], chain[j + 1]);
    } else {
      // several split edges: fan from the centroid (always strictly inside the triangle)
      const ring = [c[0], ...sp[0], c[1], ...sp[1], c[2], ...sp[2]];
      const id = pos.length / 3;
      pos.push(
        (P[3 * c[0]] + P[3 * c[1]] + P[3 * c[2]]) / 3,
        (P[3 * c[0] + 1] + P[3 * c[1] + 1] + P[3 * c[2] + 1]) / 3,
        (P[3 * c[0] + 2] + P[3 * c[1] + 2] + P[3 * c[2] + 2]) / 3,
      );
      for (let j = 0; j < ring.length; j++) tri.push(id, ring[j], ring[(j + 1) % ring.length]);
    }
  }
  return changed ? { pos: new Float64Array(pos), tri: new Uint32Array(tri) } : m;
}

/**
 * Drop "caps": triangles whose height over their longest edge is below `tol`, i.e. one corner
 * lies on the opposite edge (zero-area output of coplanar / tangent booleans). Removing a cap
 * turns it into a T-junction on its neighbour, which `repairTJunctions` then splits cleanly;
 * keeping it would leave three triangles on one edge.
 */
function dropDegenerate(m: WeldedMesh, tol: number): WeldedMesh {
  const P = m.pos;
  const out: number[] = [];
  const d2 = (i: number, j: number) => {
    const x = P[3 * i] - P[3 * j], y = P[3 * i + 1] - P[3 * j + 1], z = P[3 * i + 2] - P[3 * j + 2];
    return x * x + y * y + z * z;
  };
  for (let i = 0; i < m.tri.length; i += 3) {
    const a = m.tri[i], b = m.tri[i + 1], c = m.tri[i + 2];
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const area2 = Math.sqrt(nx * nx + ny * ny + nz * nz); // twice the area
    const L = Math.sqrt(Math.max(d2(a, b), d2(b, c), d2(c, a)));
    if (!(L > 0) || area2 / L < tol) continue; // height below tolerance
    out.push(a, b, c);
  }
  return out.length === m.tri.length ? m : { pos: m.pos, tri: new Uint32Array(out) };
}

/**
 * Coincident triangles (same three vertices) are treated as an oriented stack: windings of
 * opposite sense cancel (a zero-volume fin where two faces meet back to back); the net
 * remainder is kept as is.
 */
function cancelDuplicates(m: WeldedMesh): WeldedMesh {
  const groups = new Map<string, { pos: number[]; neg: number[] }>();
  for (let i = 0; i < m.tri.length; i += 3) {
    const a = m.tri[i], b = m.tri[i + 1], c = m.tri[i + 2];
    const lo = Math.min(a, b, c), hi = Math.max(a, b, c), mid = a + b + c - lo - hi;
    const key = lo + ',' + mid + ',' + hi;
    // even permutation of (lo, mid, hi) = positive winding
    const even = (a === lo && b === mid) || (b === lo && c === mid) || (c === lo && a === mid);
    let g = groups.get(key);
    if (!g) { g = { pos: [], neg: [] }; groups.set(key, g); }
    (even ? g.pos : g.neg).push(i);
  }
  const keep: number[] = [];
  let changed = false;
  for (const g of groups.values()) {
    const n = g.pos.length - g.neg.length;
    if (g.pos.length + g.neg.length !== 1) changed = true;
    // keep the net stack: cancelling opposite pairs never unbalances an edge, dropping a
    // same-winding repeat would
    for (let k = 0; k < Math.abs(n); k++) keep.push(n > 0 ? g.pos[k] : g.neg[k]);
  }
  if (!changed) return m;
  keep.sort((x, y) => x - y);
  const out = new Uint32Array(keep.length * 3);
  keep.forEach((i, k) => { out[3 * k] = m.tri[i]; out[3 * k + 1] = m.tri[i + 1]; out[3 * k + 2] = m.tri[i + 2]; });
  return { pos: m.pos, tri: out };
}

/**
 * Close the tiny cracks the BVH boolean leaves where it drops a sliver triangle: open
 * half-edges are chained into boundary loops and every loop that is small (perimeter at most
 * `maxPerimeter`) or thin (mean width = area / perimeter at most `maxWidth`, the slivers of a
 * tangent contact) is fan-filled with the opposite winding. Larger openings are left alone —
 * they are real defects and must surface as a feature error, not be papered over.
 */
function fillSmallHoles(m: WeldedMesh, maxPerimeter: number, maxWidth: number): WeldedMesh {
  const nV = m.pos.length / 3;
  const P = m.pos;
  const cnt = new Map<number, number>();
  for (let i = 0; i < m.tri.length; i += 3) for (let k = 0; k < 3; k++) {
    const key = edgeKey(m.tri[i + k], m.tri[i + ((k + 1) % 3)], nV);
    cnt.set(key, (cnt.get(key) || 0) + 1);
  }
  // open half-edges a→b (repeated by how much a→b outnumbers b→a)
  const next = new Map<number, number[]>();
  let open = 0;
  for (const [key, c] of cnt) {
    const a = Math.floor(key / nV), b = key - a * nV;
    const extra = c - (cnt.get(edgeKey(b, a, nV)) || 0);
    for (let e = 0; e < extra; e++) { const l = next.get(a); if (l) l.push(b); else next.set(a, [b]); open++; }
  }
  if (!open) return m;
  const dist = (u: number, v: number) => Math.hypot(P[3 * u] - P[3 * v], P[3 * u + 1] - P[3 * v + 1], P[3 * u + 2] - P[3 * v + 2]);
  const add: number[] = [];
  for (const start of [...next.keys()]) {
    while ((next.get(start)?.length ?? 0) > 0) {
      const loop = [start];
      let per = 0, cur = start, ok = false;
      for (let guard = 0; guard < 4096; guard++) {
        const l = next.get(cur);
        if (!l || !l.length) break;
        const nb = l.pop()!;
        per += dist(cur, nb);
        if (nb === start) { ok = true; break; }
        loop.push(nb);
        cur = nb;
      }
      if (!ok || loop.length < 3) continue;
      if (per > maxPerimeter) {
        // vector area of the loop (fan from its first vertex)
        let ax = 0, ay = 0, az = 0;
        const o = loop[0];
        for (let i = 1; i < loop.length - 1; i++) {
          const u = loop[i], v = loop[i + 1];
          const ux = P[3 * u] - P[3 * o], uy = P[3 * u + 1] - P[3 * o + 1], uz = P[3 * u + 2] - P[3 * o + 2];
          const vx = P[3 * v] - P[3 * o], vy = P[3 * v + 1] - P[3 * o + 1], vz = P[3 * v + 2] - P[3 * o + 2];
          ax += uy * vz - uz * vy; ay += uz * vx - ux * vz; az += ux * vy - uy * vx;
        }
        const area = Math.hypot(ax, ay, az) / 2;
        if (area / per > maxWidth) continue;
      }
      // the loop runs along the open half-edges; filler triangles run the other way
      for (let i = 1; i < loop.length - 1; i++) add.push(loop[0], loop[i + 1], loop[i]);
    }
  }
  if (!add.length) return m;
  const tri = new Uint32Array(m.tri.length + add.length);
  tri.set(m.tri); tri.set(add, m.tri.length);
  return { pos: m.pos, tri };
}

/** Back to a non-indexed position soup (what the boolean kernel consumes). */
export function toSoup(m: WeldedMesh): THREE.BufferGeometry {
  const arr = new Float32Array(m.tri.length * 3);
  for (let i = 0; i < m.tri.length; i++) {
    const v = m.tri[i];
    arr[3 * i] = m.pos[3 * v]; arr[3 * i + 1] = m.pos[3 * v + 1]; arr[3 * i + 2] = m.pos[3 * v + 2];
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
  return g;
}

export interface CleanResult { geometry: THREE.BufferGeometry; report: ManifoldReport }

/**
 * Largest opening (total unbalanced edge length, mm) accepted as a closed solid: tangent
 * contacts (bearing balls on races, a circle touching an edge) leave a sub-micron sliver the
 * boolean cannot close, which is invisible and harmless; a dropped wall is millimetres long.
 */
export function crackLimit(g: THREE.BufferGeometry): number {
  g.computeBoundingBox();
  const bb = g.boundingBox;
  const diag = bb && !bb.isEmpty() ? bb.max.distanceTo(bb.min) : 0;
  return Math.max(0.05, diag * 1e-4);
}

/** Closed for every practical purpose: no opening longer than the crack limit. */
export const isClosedEnough = (r: ManifoldReport, g: THREE.BufferGeometry) => r.triangles > 0 && r.openLength <= crackLimit(g);

/**
 * Weld + T-junction repair + sliver removal. A slivered zero-area triangle that sits between two
 * welded vertices is removed after the junction split, then the census runs on the result.
 */
export function cleanSolid(g: THREE.BufferGeometry, tol = weldTolerance(g)): CleanResult {
  let m = weld(g, tol);
  for (let pass = 0; pass < 4; pass++) {
    const next = cancelDuplicates(repairTJunctions(dropDegenerate(m, tol), tol));
    const done = next === m;
    m = next;
    if (done || checkWelded(m).openLength === 0) break;
  }
  if (checkWelded(m).openLength > 0) {
    g.computeBoundingBox();
    const diag = g.boundingBox ? g.boundingBox.max.distanceTo(g.boundingBox.min) : 0;
    m = cancelDuplicates(fillSmallHoles(m, Math.max(0.5, diag * 2e-3), 0.01));
  }
  return { geometry: toSoup(m), report: checkWelded(m) };
}

// ───────────────────────────── smooth shading ─────────────────────────────

const smoothCache = new WeakMap<THREE.BufferGeometry, Map<number, THREE.BufferGeometry>>();

/**
 * Display copy of a solid with crease-angle vertex normals (non-indexed, `position` + `normal`).
 * Each triangle corner gets the area-weighted average of the face normals around its vertex
 * that lie within `creaseDeg` of the triangle's own normal. Cached per geometry and angle.
 */
export function smoothShade(g: THREE.BufferGeometry, creaseDeg = 30): THREE.BufferGeometry {
  let per = smoothCache.get(g);
  const hit = per?.get(creaseDeg);
  if (hit) return hit;
  const m = weld(g);
  const P = m.pos, T = m.tri;
  const nT = T.length / 3, nV = P.length / 3;
  const fn = new Float64Array(nT * 3); // area-weighted (unnormalised) face normals
  const fu = new Float64Array(nT * 3); // unit face normals
  for (let f = 0; f < nT; f++) {
    const a = T[3 * f], b = T[3 * f + 1], c = T[3 * f + 2];
    const ux = P[3 * b] - P[3 * a], uy = P[3 * b + 1] - P[3 * a + 1], uz = P[3 * b + 2] - P[3 * a + 2];
    const vx = P[3 * c] - P[3 * a], vy = P[3 * c + 1] - P[3 * a + 1], vz = P[3 * c + 2] - P[3 * a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    fn[3 * f] = nx; fn[3 * f + 1] = ny; fn[3 * f + 2] = nz;
    const L = Math.hypot(nx, ny, nz) || 1;
    fu[3 * f] = nx / L; fu[3 * f + 1] = ny / L; fu[3 * f + 2] = nz / L;
  }
  // vertex → incident faces (CSR)
  const deg = new Uint32Array(nV + 1);
  for (let i = 0; i < T.length; i++) deg[T[i] + 1]++;
  for (let v = 0; v < nV; v++) deg[v + 1] += deg[v];
  const fill = deg.slice(0, nV);
  const inc = new Uint32Array(T.length);
  for (let i = 0; i < T.length; i++) inc[fill[T[i]]++] = (i / 3) | 0;
  const cosT = Math.cos((creaseDeg * Math.PI) / 180);
  const pos = new Float32Array(T.length * 3);
  const nor = new Float32Array(T.length * 3);
  for (let f = 0; f < nT; f++) {
    const ox = fu[3 * f], oy = fu[3 * f + 1], oz = fu[3 * f + 2];
    for (let k = 0; k < 3; k++) {
      const v = T[3 * f + k];
      let sx = 0, sy = 0, sz = 0;
      for (let j = deg[v]; j < deg[v + 1]; j++) {
        const h = inc[j];
        if (fu[3 * h] * ox + fu[3 * h + 1] * oy + fu[3 * h + 2] * oz < cosT) continue;
        sx += fn[3 * h]; sy += fn[3 * h + 1]; sz += fn[3 * h + 2];
      }
      const L = Math.hypot(sx, sy, sz);
      const o = 3 * (3 * f + k);
      if (L > 0) { nor[o] = sx / L; nor[o + 1] = sy / L; nor[o + 2] = sz / L; } else { nor[o] = ox; nor[o + 1] = oy; nor[o + 2] = oz; }
      pos[o] = P[3 * v]; pos[o + 1] = P[3 * v + 1]; pos[o + 2] = P[3 * v + 2];
    }
  }
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  out.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  out.computeBoundingBox();
  out.computeBoundingSphere();
  if (!per) { per = new Map(); smoothCache.set(g, per); }
  per.set(creaseDeg, out);
  return out;
}
