/**
 * Headless indexed-mesh topology helpers for the Sculpt & Surface workbench.
 *
 * Heuristic Tier: standard half-edge / indexed-triangle-mesh bookkeeping
 * (Botsch et al., "Polygon Mesh Processing", AK Peters 2010, ch. 2).
 * Ideas (vertex welding before topology checks, edge-midpoint subdivision
 * that keeps a watertight mesh watertight) follow the public design notes of
 * the GPL-3.0 project wrong-nebula/sculta; no code was copied from it.
 *
 * Pure functions only: no React, no DOM. Works on plain typed arrays so the
 * same code runs in tests, workers and the viewport.
 */

export interface IndexedMesh {
  /** xyz triplets */
  positions: Float32Array;
  /** triangle vertex indices, 3 per face */
  indices: Uint32Array;
}

/** Turns any triangle soup (optionally indexed) into a plain triangle list of positions. */
export function toTriangleSoup(positions: ArrayLike<number>, indices?: ArrayLike<number> | null): Float32Array {
  if (!indices) return Float32Array.from(positions);
  const out = new Float32Array(indices.length * 3);
  for (let i = 0; i < indices.length; i++) {
    const v = indices[i] * 3;
    out[i * 3] = positions[v];
    out[i * 3 + 1] = positions[v + 1];
    out[i * 3 + 2] = positions[v + 2];
  }
  return out;
}

/**
 * Merges coincident vertices (within `tolerance`) so that triangles sharing a
 * position share an index. Required before any topology query or sculpt
 * stroke; otherwise flat-shaded seams tear apart.
 */
export function weldMesh(positions: ArrayLike<number>, indices?: ArrayLike<number> | null, tolerance = 1e-5): IndexedMesh {
  const soup = toTriangleSoup(positions, indices);
  const triVerts = soup.length / 3;
  const inv = 1 / Math.max(tolerance, 1e-12);
  const map = new Map<string, number>();
  const outPos: number[] = [];
  const outIdx = new Uint32Array(triVerts - (triVerts % 3));
  for (let i = 0; i < outIdx.length; i++) {
    const x = soup[i * 3];
    const y = soup[i * 3 + 1];
    const z = soup[i * 3 + 2];
    const key = `${Math.round(x * inv)}_${Math.round(y * inv)}_${Math.round(z * inv)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = outPos.length / 3;
      outPos.push(x, y, z);
      map.set(key, id);
    }
    outIdx[i] = id;
  }
  // Drop triangles that collapsed to < 3 distinct vertices after welding.
  const kept: number[] = [];
  for (let f = 0; f < outIdx.length; f += 3) {
    const a = outIdx[f], b = outIdx[f + 1], c = outIdx[f + 2];
    if (a !== b && b !== c && c !== a) kept.push(a, b, c);
  }
  return { positions: Float32Array.from(outPos), indices: Uint32Array.from(kept) };
}

/** Undirected edge key for vertex pair (a, b). */
export function edgeKey(a: number, b: number): number {
  // Cantor-free packing: vertex counts stay well below 2^26 in the browser.
  return a < b ? a * 67108864 + b : b * 67108864 + a;
}

/** Per-vertex one-ring neighbour lists (CSR layout). */
export interface VertexAdjacency {
  offsets: Uint32Array;
  neighbors: Uint32Array;
}

export function buildVertexAdjacency(vertexCount: number, indices: ArrayLike<number>): VertexAdjacency {
  const sets: Array<Set<number>> = new Array(vertexCount);
  for (let i = 0; i < vertexCount; i++) sets[i] = new Set();
  for (let f = 0; f + 2 < indices.length; f += 3) {
    const a = indices[f], b = indices[f + 1], c = indices[f + 2];
    sets[a].add(b); sets[a].add(c);
    sets[b].add(a); sets[b].add(c);
    sets[c].add(a); sets[c].add(b);
  }
  const offsets = new Uint32Array(vertexCount + 1);
  for (let i = 0; i < vertexCount; i++) offsets[i + 1] = offsets[i] + sets[i].size;
  const neighbors = new Uint32Array(offsets[vertexCount]);
  for (let i = 0; i < vertexCount; i++) {
    let k = offsets[i];
    sets[i].forEach((n) => { neighbors[k++] = n; });
  }
  return { offsets, neighbors };
}

/**
 * One level of linear (midpoint) subdivision: every triangle becomes four.
 * Edge midpoints are shared through an edge cache, so a watertight input
 * stays watertight and the CAD shape is unchanged (only the vertex density
 * rises, which is what a sculpt brush needs).
 */
export function subdivideMidpoint(mesh: IndexedMesh): IndexedMesh {
  const { positions, indices } = mesh;
  const pos: number[] = Array.from(positions);
  const cache = new Map<number, number>();
  const mid = (a: number, b: number): number => {
    const k = edgeKey(a, b);
    const hit = cache.get(k);
    if (hit !== undefined) return hit;
    const id = pos.length / 3;
    pos.push(
      (positions[a * 3] + positions[b * 3]) / 2,
      (positions[a * 3 + 1] + positions[b * 3 + 1]) / 2,
      (positions[a * 3 + 2] + positions[b * 3 + 2]) / 2,
    );
    cache.set(k, id);
    return id;
  };
  const out = new Uint32Array(indices.length * 4);
  let o = 0;
  for (let f = 0; f < indices.length; f += 3) {
    const a = indices[f], b = indices[f + 1], c = indices[f + 2];
    const ab = mid(a, b), bc = mid(b, c), ca = mid(c, a);
    out.set([a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca], o);
    o += 12;
  }
  return { positions: Float32Array.from(pos), indices: out };
}

/** Longest edge length in the mesh (used to decide how far to densify). */
export function maxEdgeLength(mesh: IndexedMesh): number {
  const { positions: p, indices: ix } = mesh;
  let m = 0;
  for (let f = 0; f < ix.length; f += 3) {
    for (let e = 0; e < 3; e++) {
      const a = ix[f + e] * 3, b = ix[f + ((e + 1) % 3)] * 3;
      const d = Math.hypot(p[a] - p[b], p[a + 1] - p[b + 1], p[a + 2] - p[b + 2]);
      if (d > m) m = d;
    }
  }
  return m;
}

/**
 * Subdivides until the longest edge is below `targetEdge` or the next level
 * would exceed `maxTriangles`. Returns the number of levels applied.
 */
export function densifyForSculpt(mesh: IndexedMesh, targetEdge: number, maxTriangles = 120_000): { mesh: IndexedMesh; levels: number } {
  let cur = mesh;
  let levels = 0;
  while ((cur.indices.length / 3) * 4 <= maxTriangles && maxEdgeLength(cur) > targetEdge && levels < 8) {
    cur = subdivideMidpoint(cur);
    levels++;
  }
  return { mesh: cur, levels };
}

/**
 * Laplacian (umbrella-operator) smoothing toward the one-ring average,
 * weighted per vertex by `weights[i]` in [0, 1]. Only vertices with a
 * non-zero weight move, so it doubles as the Smooth sculpt brush.
 */
export function laplacianSmooth(
  positions: Float32Array,
  adjacency: VertexAdjacency,
  weights: Float32Array | ((i: number) => number),
  iterations = 1,
): void {
  const n = positions.length / 3;
  const w = typeof weights === 'function' ? weights : (i: number) => weights[i];
  const next = new Float32Array(positions.length);
  for (let it = 0; it < iterations; it++) {
    next.set(positions);
    for (let i = 0; i < n; i++) {
      const wi = w(i);
      if (wi <= 0) continue;
      const s = adjacency.offsets[i], e = adjacency.offsets[i + 1];
      if (e === s) continue;
      let ax = 0, ay = 0, az = 0;
      for (let k = s; k < e; k++) {
        const j = adjacency.neighbors[k] * 3;
        ax += positions[j]; ay += positions[j + 1]; az += positions[j + 2];
      }
      const inv = 1 / (e - s);
      const t = Math.min(1, wi);
      next[i * 3] += (ax * inv - positions[i * 3]) * t;
      next[i * 3 + 1] += (ay * inv - positions[i * 3 + 1]) * t;
      next[i * 3 + 2] += (az * inv - positions[i * 3 + 2]) * t;
    }
    positions.set(next);
  }
}
