/**
 * Mesh quality checks for the folded sheet (pure): vertex welding, boundary / non-manifold /
 * inconsistently oriented edges, signed volume and the worst triangle aspect ratio.
 */
export interface MeshReport {
  triangles: number;
  vertices: number;
  /** undirected edges used by exactly one triangle (open mesh) */
  boundaryEdges: number;
  /** undirected edges used by more than two triangles */
  nonManifoldEdges: number;
  /** directed edges used twice in the same direction (flipped neighbour) */
  inconsistentEdges: number;
  degenerateTriangles: number;
  volume: number;
  /** longest edge / shortest altitude over all triangles */
  maxAspect: number;
  /** triangles whose longest edge / altitude exceeds 100 */
  slivers: number;
}

export function analyzeMesh(positions: ArrayLike<number>, tol = 1e-4): MeshReport {
  const ids = new Map<string, number>();
  const idx: number[] = [];
  const key = (x: number, y: number, z: number) => `${Math.round(x / tol)}|${Math.round(y / tol)}|${Math.round(z / tol)}`;
  const verts: number[] = [];
  for (let i = 0; i < positions.length; i += 3) {
    const k = key(positions[i], positions[i + 1], positions[i + 2]);
    let id = ids.get(k);
    if (id === undefined) { id = verts.length / 3; ids.set(k, id); verts.push(positions[i], positions[i + 1], positions[i + 2]); }
    idx.push(id);
  }
  const undirected = new Map<string, number>();
  const directed = new Map<string, number>();
  let degenerate = 0, vol = 0, maxAspect = 0, slivers = 0;
  for (let t = 0; t < idx.length; t += 3) {
    const [a, b, c] = [idx[t], idx[t + 1], idx[t + 2]];
    const P = [a, b, c].map((i) => [verts[i * 3], verts[i * 3 + 1], verts[i * 3 + 2]]);
    const e1 = [P[1][0] - P[0][0], P[1][1] - P[0][1], P[1][2] - P[0][2]], e2 = [P[2][0] - P[0][0], P[2][1] - P[0][1], P[2][2] - P[0][2]];
    const cr = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const area2 = Math.hypot(cr[0], cr[1], cr[2]);
    if (a === b || b === c || a === c || area2 < 1e-9) { degenerate++; continue; }
    vol += (P[0][0] * (P[1][1] * P[2][2] - P[1][2] * P[2][1]) - P[0][1] * (P[1][0] * P[2][2] - P[1][2] * P[2][0]) + P[0][2] * (P[1][0] * P[2][1] - P[1][1] * P[2][0])) / 6;
    const L = [Math.hypot(...e1), Math.hypot(P[2][0] - P[1][0], P[2][1] - P[1][1], P[2][2] - P[1][2]), Math.hypot(...e2)];
    const longest = Math.max(...L);
    const asp = (longest * longest) / area2; // longest / altitude
    maxAspect = Math.max(maxAspect, asp);
    if (asp > 100) slivers++;
    for (const [u, v] of [[a, b], [b, c], [c, a]]) {
      const uk = u < v ? `${u}-${v}` : `${v}-${u}`;
      undirected.set(uk, (undirected.get(uk) ?? 0) + 1);
      const dk = `${u}>${v}`;
      directed.set(dk, (directed.get(dk) ?? 0) + 1);
    }
  }
  let boundary = 0, nonManifold = 0, inconsistent = 0;
  for (const n of undirected.values()) { if (n === 1) boundary++; else if (n > 2) nonManifold++; }
  for (const n of directed.values()) if (n > 1) inconsistent++;
  return { triangles: idx.length / 3, vertices: verts.length / 3, boundaryEdges: boundary, nonManifoldEdges: nonManifold, inconsistentEdges: inconsistent, degenerateTriangles: degenerate, volume: Math.abs(vol), maxAspect, slivers };
}
