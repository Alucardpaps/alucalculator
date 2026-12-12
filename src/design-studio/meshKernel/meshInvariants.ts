/**
 * Mesh invariant report ("is this mesh a valid solid?").
 *
 * Heuristic Tier with numerical parts:
 *  - Manifold / boundary / winding checks: directed-edge counting on an
 *    indexed triangle mesh (Botsch et al., "Polygon Mesh Processing", 2010, §2.1).
 *  - Volume: divergence theorem, sum of signed tetrahedra (0, a, b, c) / 6
 *    (Zhang & Chen, "Efficient feature extraction for 2D/3D objects in mesh
 *    representation", ICIP 2001).
 *  - Genus: Euler–Poincaré, V − E + F = 2·(C − g) for closed orientable surfaces.
 * The report layout (WT / NM / B / genus / volume) mirrors the invariant
 * summary published by the GPL-3.0 project wrong-nebula/sculta; this is an
 * independent TypeScript implementation, no code was copied.
 */

import { edgeKey, weldMesh, type IndexedMesh } from './meshTopology';

export interface MeshInvariantReport {
  vertices: number;
  faces: number;
  edges: number;
  /** edges used by exactly one face */
  boundaryEdges: number;
  /** edges used by three or more faces */
  nonManifoldEdges: number;
  /** interior edges whose two faces traverse it in the same direction */
  windingConflicts: number;
  degenerateFaces: number;
  nanVertices: number;
  /** connected components (by shared vertices) */
  components: number;
  /** boundaryEdges === 0 && nonManifoldEdges === 0 */
  watertight: boolean;
  consistentWinding: boolean;
  /** Euler characteristic V − E + F */
  euler: number;
  /** total genus, only meaningful when watertight; null otherwise */
  genus: number | null;
  /** signed volume in model units³ (positive for outward-facing normals) */
  volume: number;
  surfaceArea: number;
  bbox: { min: [number, number, number]; max: [number, number, number] };
  /** overall verdict, same rule as a strict solid export */
  ok: boolean;
}

const DEGENERATE_AREA = 1e-12;

export function computeMeshInvariants(mesh: IndexedMesh): MeshInvariantReport {
  const { positions: p, indices: ix } = mesh;
  const vCount = p.length / 3;
  const fCount = Math.floor(ix.length / 3);

  let nan = 0;
  const min: [number, number, number] = [Infinity, Infinity, Infinity];
  const max: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < vCount; i++) {
    for (let k = 0; k < 3; k++) {
      const v = p[i * 3 + k];
      if (!Number.isFinite(v)) { nan++; break; }
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  if (vCount === 0) { min.fill(0); max.fill(0); }

  // Directed edge use count per undirected edge: +1 for a→b with a<b, -1 for b→a
  const uses = new Map<number, number>();
  const orient = new Map<number, number>();
  let degenerate = 0;
  let volume = 0;
  let area = 0;

  // union-find for components
  const parent = new Uint32Array(vCount);
  for (let i = 0; i < vCount; i++) parent[i] = i;
  const find = (x: number): number => {
    while (parent[x] !== x) { parent[x] = parent[parent[x]]; x = parent[x]; }
    return x;
  };
  const unite = (a: number, b: number) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent[ra] = rb;
  };

  for (let f = 0; f < fCount; f++) {
    const a = ix[f * 3], b = ix[f * 3 + 1], c = ix[f * 3 + 2];
    const ax = p[a * 3], ay = p[a * 3 + 1], az = p[a * 3 + 2];
    const bx = p[b * 3], by = p[b * 3 + 1], bz = p[b * 3 + 2];
    const cx = p[c * 3], cy = p[c * 3 + 1], cz = p[c * 3 + 2];
    // cross((b-a),(c-a))
    const ux = bx - ax, uy = by - ay, uz = bz - az;
    const vx = cx - ax, vy = cy - ay, vz = cz - az;
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const triArea = 0.5 * Math.hypot(nx, ny, nz);
    if (a === b || b === c || c === a || !(triArea > DEGENERATE_AREA)) degenerate++;
    area += Number.isFinite(triArea) ? triArea : 0;
    // signed tetra volume a·(b×c)/6
    const vol = (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
    if (Number.isFinite(vol)) volume += vol;

    unite(a, b); unite(b, c);
    const tri = [a, b, c];
    for (let e = 0; e < 3; e++) {
      const s = tri[e], t = tri[(e + 1) % 3];
      if (s === t) continue;
      const k = edgeKey(s, t);
      uses.set(k, (uses.get(k) ?? 0) + 1);
      orient.set(k, (orient.get(k) ?? 0) + (s < t ? 1 : -1));
    }
  }

  let boundary = 0, nonManifold = 0, conflicts = 0;
  uses.forEach((count, k) => {
    if (count === 1) boundary++;
    else if (count > 2) nonManifold++;
    else if (orient.get(k) !== 0) conflicts++;
  });

  const used = new Uint8Array(vCount);
  for (let i = 0; i < ix.length; i++) used[ix[i]] = 1;
  const roots = new Set<number>();
  let usedVerts = 0;
  for (let i = 0; i < vCount; i++) {
    if (!used[i]) continue;
    usedVerts++;
    roots.add(find(i));
  }
  const components = roots.size;
  const edges = uses.size;
  const euler = usedVerts - edges + fCount;
  const watertight = fCount > 0 && boundary === 0 && nonManifold === 0;
  const consistentWinding = conflicts === 0;
  const genus = watertight ? Math.max(0, (2 * components - euler) / 2) : null;

  const ok = watertight && consistentWinding && degenerate === 0 && nan === 0 && volume > 0;

  return {
    vertices: usedVerts,
    faces: fCount,
    edges,
    boundaryEdges: boundary,
    nonManifoldEdges: nonManifold,
    windingConflicts: conflicts,
    degenerateFaces: degenerate,
    nanVertices: nan,
    components,
    watertight,
    consistentWinding,
    euler,
    genus,
    volume,
    surfaceArea: area,
    bbox: { min, max },
    ok,
  };
}

/** Convenience: weld a raw (possibly flat-shaded, non-indexed) buffer and report on it. */
export function inspectRawMesh(positions: ArrayLike<number>, indices?: ArrayLike<number> | null, tolerance = 1e-5): MeshInvariantReport {
  return computeMeshInvariants(weldMesh(positions, indices, tolerance));
}

/** Compact one-line summary, e.g. `WT=ok NM=0 B=0 g=0 V=8 F=12`. */
export function formatInvariantSummary(r: MeshInvariantReport): string {
  return `WT=${r.watertight ? 'ok' : 'OPEN'} NM=${r.nonManifoldEdges} B=${r.boundaryEdges} g=${r.genus ?? '-'} V=${r.vertices} F=${r.faces}`;
}
