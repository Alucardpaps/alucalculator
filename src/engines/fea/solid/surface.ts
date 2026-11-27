/**
 * Surface preparation for solid meshing: weld, drop degenerate triangles, orient shells
 * outward, detect T-junctions, fill small holes, segment into pickable face groups.
 *
 * Tier: Heuristic (documented geometry-repair algorithm, regression-tested in
 * src/tests/fea-solid-mesher.test.ts).
 */

import { buildTriangleBvh, lineCrossings } from './bvh';
import type { FaceGroup, PreparedSurface, SurfaceDiagnostics, SurfaceMesh } from './types';

export interface PrepareOptions {
  /** neighbouring triangles whose normals differ by less than this join one face group */
  featureAngleDeg?: number;
  /** open loops with at most this many edges are closed by a fan */
  maxHoleEdges?: number;
  /** weld distance (mm); default 1e-6 × bounding-box diagonal */
  weldTolerance?: number;
}

/** Thrown when a surface cannot be made watertight; message is user-facing. */
export class SurfaceError extends Error {
  constructor(message: string, readonly diagnostics?: Partial<SurfaceDiagnostics>) {
    super(message);
    this.name = 'SurfaceError';
  }
}

function triNormal(P: Float64Array, a: number, b: number, c: number, out: Float64Array): number {
  const ax = P[a * 3], ay = P[a * 3 + 1], az = P[a * 3 + 2];
  const ux = P[b * 3] - ax, uy = P[b * 3 + 1] - ay, uz = P[b * 3 + 2] - az;
  const vx = P[c * 3] - ax, vy = P[c * 3 + 1] - ay, vz = P[c * 3 + 2] - az;
  const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
  const len = Math.sqrt(nx * nx + ny * ny + nz * nz);
  if (len > 0) { out[0] = nx / len; out[1] = ny / len; out[2] = nz / len; }
  else { out[0] = 0; out[1] = 0; out[2] = 0; }
  return len / 2;
}

/** Merge vertices closer than `tol`. Returns the welded positions and a remap table. */
export function weldVertices(positions: ArrayLike<number>, tol: number): { positions: Float64Array; remap: Uint32Array } {
  const n = positions.length / 3;
  const remap = new Uint32Array(n);
  const out: number[] = [];
  const grid = new Map<number, number[]>();
  const inv = 1 / tol;
  const key = (ix: number, iy: number, iz: number) => ((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) | 0;
  const tol2 = tol * tol;
  for (let i = 0; i < n; i++) {
    const x = positions[i * 3], y = positions[i * 3 + 1], z = positions[i * 3 + 2];
    const ix = Math.floor(x * inv), iy = Math.floor(y * inv), iz = Math.floor(z * inv);
    let found = -1;
    for (let dx = -1; dx <= 1 && found < 0; dx++)
      for (let dy = -1; dy <= 1 && found < 0; dy++)
        for (let dz = -1; dz <= 1 && found < 0; dz++) {
          const cell = grid.get(key(ix + dx, iy + dy, iz + dz));
          if (!cell) continue;
          for (const v of cell) {
            const ex = out[v * 3] - x, ey = out[v * 3 + 1] - y, ez = out[v * 3 + 2] - z;
            if (ex * ex + ey * ey + ez * ez <= tol2) { found = v; break; }
          }
        }
    if (found < 0) {
      found = out.length / 3;
      out.push(x, y, z);
      const k = key(ix, iy, iz);
      const cell = grid.get(k);
      if (cell) cell.push(found); else grid.set(k, [found]);
    }
    remap[i] = found;
  }
  return { positions: Float64Array.from(out), remap };
}

interface EdgeTable {
  /** edge key → edge id */
  map: Map<number, number>;
  /** per edge: vertex a < b */
  va: number[];
  vb: number[];
  /** per edge: triangles using it */
  tris: number[][];
}

function buildEdges(indices: Uint32Array, nV: number): EdgeTable {
  const map = new Map<number, number>();
  const va: number[] = [], vb: number[] = [], tris: number[][] = [];
  const nT = indices.length / 3;
  for (let t = 0; t < nT; t++) {
    for (let k = 0; k < 3; k++) {
      const a = indices[t * 3 + k], b = indices[t * 3 + ((k + 1) % 3)];
      const lo = a < b ? a : b, hi = a < b ? b : a;
      const key = lo * nV + hi;
      let e = map.get(key);
      if (e === undefined) { e = va.length; map.set(key, e); va.push(lo); vb.push(hi); tris.push([]); }
      tris[e].push(t);
    }
  }
  return { map, va, vb, tris };
}

/** true when triangle t traverses the edge as a → b */
function hasDirected(indices: Uint32Array, t: number, a: number, b: number): boolean {
  for (let k = 0; k < 3; k++) if (indices[t * 3 + k] === a && indices[t * 3 + ((k + 1) % 3)] === b) return true;
  return false;
}

function signedVolume(P: Float64Array, I: Uint32Array, tris: number[] | null): number {
  let v = 0;
  const nT = I.length / 3;
  const count = tris ? tris.length : nT;
  for (let i = 0; i < count; i++) {
    const t = tris ? tris[i] : i;
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    v += (P[a] * (P[b + 1] * P[c + 2] - P[b + 2] * P[c + 1])
      - P[a + 1] * (P[b] * P[c + 2] - P[b + 2] * P[c])
      + P[a + 2] * (P[b] * P[c + 1] - P[b + 1] * P[c])) / 6;
  }
  return v;
}



/**
 * Prepare a raw triangle surface (mm) for meshing. Throws `SurfaceError` with a clear,
 * user-facing message when the part cannot be closed.
 */
export function prepareSurface(input: SurfaceMesh, opts: PrepareOptions = {}): PreparedSurface {
  const featureAngle = ((opts.featureAngleDeg ?? 30) * Math.PI) / 180;
  const maxHole = opts.maxHoleEdges ?? 48;
  const warnings: string[] = [];
  const inP = input.positions;
  const inI = input.indices.length ? input.indices : Uint32Array.from({ length: inP.length / 3 }, (_, i) => i);
  if (inI.length < 12) throw new SurfaceError('The part has fewer than 4 triangles — nothing to mesh.');

  let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
  for (let i = 0; i < inP.length; i += 3) {
    const x = inP[i], y = inP[i + 1], z = inP[i + 2];
    if (!Number.isFinite(x) || !Number.isFinite(y) || !Number.isFinite(z)) throw new SurfaceError('The surface contains invalid (NaN/∞) coordinates.');
    if (x < mnx) mnx = x; if (x > mxx) mxx = x;
    if (y < mny) mny = y; if (y > mxy) mxy = y;
    if (z < mnz) mnz = z; if (z > mxz) mxz = z;
  }
  const diag = Math.hypot(mxx - mnx, mxy - mny, mxz - mnz);
  if (!(diag > 0)) throw new SurfaceError('The surface has zero size.');
  const tol = opts.weldTolerance ?? Math.max(diag * 1e-6, 1e-9);

  // 1. weld
  const { positions: P0, remap } = weldVertices(inP, tol);
  const triList: number[] = [];
  let degenerate = 0;
  const nrm = new Float64Array(3);
  const minArea = diag * diag * 1e-14;
  for (let t = 0; t < inI.length / 3; t++) {
    const a = remap[inI[t * 3]], b = remap[inI[t * 3 + 1]], c = remap[inI[t * 3 + 2]];
    if (a === b || b === c || a === c) { degenerate++; continue; }
    if (triNormal(P0, a, b, c, nrm) <= minArea) { degenerate++; continue; }
    triList.push(a, b, c);
  }
  let P = P0;
  let I = Uint32Array.from(triList);
  let nV = P.length / 3;

  // 2. edges + consistent orientation per shell (BFS over manifold edges)
  let edges = buildEdges(I, nV);
  let nT = I.length / 3;
  const shellOf = new Int32Array(nT).fill(-1);
  const triEdges = new Int32Array(nT * 3);
  for (let t = 0; t < nT; t++) for (let k = 0; k < 3; k++) {
    const a = I[t * 3 + k], b = I[t * 3 + ((k + 1) % 3)];
    triEdges[t * 3 + k] = edges.map.get(Math.min(a, b) * nV + Math.max(a, b))!;
  }
  let flipped = 0;
  let orientConflicts = 0;
  const shells: number[][] = [];
  const flip = (t: number) => { const tmp = I[t * 3 + 1]; I[t * 3 + 1] = I[t * 3 + 2]; I[t * 3 + 2] = tmp; };
  for (let seed = 0; seed < nT; seed++) {
    if (shellOf[seed] >= 0) continue;
    const sid = shells.length;
    const members: number[] = [seed];
    shellOf[seed] = sid;
    for (let qi = 0; qi < members.length; qi++) {
      const t = members[qi];
      for (let k = 0; k < 3; k++) {
        const e = triEdges[t * 3 + k];
        const ts = edges.tris[e];
        if (ts.length !== 2) continue;
        const s = ts[0] === t ? ts[1] : ts[0];
        const a = I[t * 3 + k], b = I[t * 3 + ((k + 1) % 3)];
        if (shellOf[s] < 0) {
          // neighbour must traverse the shared edge as b → a
          if (hasDirected(I, s, a, b)) { flip(s); flipped++; }
          shellOf[s] = sid;
          members.push(s);
        } else if (hasDirected(I, s, a, b)) {
          orientConflicts++;
        }
      }
    }
    shells.push(members);
  }
  if (orientConflicts > 0) warnings.push(`${orientConflicts} edges could not be oriented consistently (non-orientable or self-overlapping surface).`);

  // outward orientation
  if (shells.length === 1) {
    if (signedVolume(P, I, shells[0]) < 0) { for (const t of shells[0]) flip(t); flipped += shells[0].length; }
  } else {
    // Several shells: separate bodies, cavities, or one body cut into patches by T-junctions
    // (typical CSG output). Orient each patch so that a point just outside its largest
    // triangles is outside the whole surface (ray parity voted over two axes).
    flipped += orientPatchesByParity(P, I, shells, diag, flip);
  }

  // 3. boundary edges: T-junctions vs real holes
  const isBoundary = (e: number) => edges.tris[e].length === 1;
  let boundaryEdges = 0;
  let nonManifold = 0;
  const bEdges: number[] = [];
  for (let e = 0; e < edges.va.length; e++) {
    const c = edges.tris[e].length;
    if (c === 1) { boundaryEdges++; bEdges.push(e); }
    else if (c > 2) nonManifold++;
  }
  if (nonManifold > 0) warnings.push(`${nonManifold} non-manifold edges (shared by more than two triangles).`);

  const tJunction = new Uint8Array(edges.va.length);
  let tJunctionEdges = 0;
  /** triangle pairs glued along T-junctions (for merging coplanar face groups) */
  const tPairs: [number, number, number, number][] = [];
  if (bEdges.length) {
    const cell = Math.max(diag / 200, tol * 10);
    const grid = new Map<number, number[]>();
    const ck = (x: number, y: number, z: number) => {
      const ix = Math.floor(x / cell), iy = Math.floor(y / cell), iz = Math.floor(z / cell);
      return ((ix * 73856093) ^ (iy * 19349663) ^ (iz * 83492791)) | 0;
    };
    // register every boundary edge in all cells its segment passes through (sampled)
    for (const e of bEdges) {
      const a = edges.va[e] * 3, b = edges.vb[e] * 3;
      const len = Math.hypot(P[b] - P[a], P[b + 1] - P[a + 1], P[b + 2] - P[a + 2]);
      const steps = Math.max(1, Math.ceil(len / (cell * 0.5)));
      const seen = new Set<number>();
      for (let s = 0; s <= steps; s++) {
        const f = s / steps;
        const k = ck(P[a] + f * (P[b] - P[a]), P[a + 1] + f * (P[b + 1] - P[a + 1]), P[a + 2] + f * (P[b + 2] - P[a + 2]));
        if (seen.has(k)) continue;
        seen.add(k);
        const list = grid.get(k);
        if (list) list.push(e); else grid.set(k, [e]);
      }
    }
    const near27 = (x: number, y: number, z: number): number[] => {
      const out: number[] = [];
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const l = grid.get(ck(x + dx * cell, y + dy * cell, z + dz * cell));
        if (l) for (const v of l) out.push(v);
      }
      return out;
    };
    const onSeg = (x: number, y: number, z: number, e: number, eps: number) => {
      const a = edges.va[e] * 3, b = edges.vb[e] * 3;
      const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
      const L2 = ux * ux + uy * uy + uz * uz;
      if (L2 === 0) return false;
      const f = ((x - P[a]) * ux + (y - P[a + 1]) * uy + (z - P[a + 2]) * uz) / L2;
      if (f < -1e-9 || f > 1 + 1e-9) return false;
      const dx = P[a] + f * ux - x, dy = P[a + 1] + f * uy - y, dz = P[a + 2] + f * uz - z;
      return dx * dx + dy * dy + dz * dz <= eps * eps;
    };
    const eps = Math.max(tol * 20, diag * 1e-7);
    for (const e of bEdges) {
      const a = edges.va[e] * 3, b = edges.vb[e] * 3;
      // the edge is covered when two interior sample points lie on other boundary edges
      let covered = true;
      let partner = -1;
      for (const f of [0.31, 0.69]) {
        const x = P[a] + f * (P[b] - P[a]), y = P[a + 1] + f * (P[b + 1] - P[a + 1]), z = P[a + 2] + f * (P[b + 2] - P[a + 2]);
        const list = near27(x, y, z);
        const o = list.find((q) => q !== e && onSeg(x, y, z, q, eps));
        if (o === undefined) { covered = false; break; }
        partner = o;
      }
      if (covered) {
        tJunction[e] = 1; tJunctionEdges++;
        tPairs.push([edges.tris[e][0], edges.tris[partner][0], edges.va[e], edges.vb[e]]);
      }
    }
  }

  // 4. fill small real holes with a fan around their centroid
  let holesFilled = 0;
  const openEdgeList = bEdges.filter((e) => !tJunction[e]);
  let openEdges = openEdgeList.length;
  if (openEdges > 0) {
    // directed boundary half-edge a→b (as used by its triangle); the fill uses b→a
    const next = new Map<number, number[]>();
    for (const e of openEdgeList) {
      const t = edges.tris[e][0];
      const a = edges.va[e], b = edges.vb[e];
      const [from, to] = hasDirected(I, t, a, b) ? [b, a] : [a, b];
      const list = next.get(from);
      if (list) list.push(to); else next.set(from, [to]);
    }
    const used = new Set<string>();
    const newTris: number[] = [];
    const newPos: number[] = Array.from(P);
    let unresolved = 0;
    for (const e of openEdgeList) {
      const t = edges.tris[e][0];
      const a = edges.va[e], b = edges.vb[e];
      const [s0, s1] = hasDirected(I, t, a, b) ? [b, a] : [a, b];
      if (used.has(`${s0}>${s1}`)) continue;
      const loop = [s0];
      let cur = s1;
      let ok = true;
      used.add(`${s0}>${s1}`);
      while (cur !== s0) {
        loop.push(cur);
        const outs = (next.get(cur) ?? []).filter((v) => !used.has(`${cur}>${v}`));
        if (outs.length !== 1 || loop.length > maxHole + 1) { ok = false; break; }
        used.add(`${cur}>${outs[0]}`);
        cur = outs[0];
      }
      if (!ok || loop.length < 3) { unresolved += loop.length; continue; }
      let cx = 0, cy = 0, cz = 0;
      for (const v of loop) { cx += P[v * 3]; cy += P[v * 3 + 1]; cz += P[v * 3 + 2]; }
      const c = newPos.length / 3;
      newPos.push(cx / loop.length, cy / loop.length, cz / loop.length);
      for (let k = 0; k < loop.length; k++) newTris.push(loop[k], loop[(k + 1) % loop.length], c);
      holesFilled++;
    }
    if (holesFilled > 0) {
      P = Float64Array.from(newPos);
      const merged = new Uint32Array(I.length + newTris.length);
      merged.set(I);
      merged.set(newTris, I.length);
      I = merged;
      nV = P.length / 3;
      nT = I.length / 3;
      edges = buildEdges(I, nV);
      warnings.push(`${holesFilled} small hole(s) were closed automatically.`);
    }
    openEdges = unresolved;
  }
  // T-junctions are normal in CSG output and handled (ray-parity inside test, patch merge):
  // reported in diagnostics.tJunctionEdges, not as a warning

  // 5. face groups by feature angle (region growing over manifold edges)
  const normals = new Float64Array(nT * 3);
  const areas = new Float64Array(nT);
  let area = 0;
  for (let t = 0; t < nT; t++) {
    areas[t] = triNormal(P, I[t * 3], I[t * 3 + 1], I[t * 3 + 2], nrm);
    normals[t * 3] = nrm[0]; normals[t * 3 + 1] = nrm[1]; normals[t * 3 + 2] = nrm[2];
    area += areas[t];
  }
  const cosFeature = Math.cos(featureAngle);
  const triGroup = new Int32Array(nT).fill(-1);
  const groups: FaceGroup[] = [];
  const tEdge = (t: number, k: number) => {
    const a = I[t * 3 + k], b = I[t * 3 + ((k + 1) % 3)];
    return edges.map.get(Math.min(a, b) * nV + Math.max(a, b))!;
  };
  for (let seed = 0; seed < nT; seed++) {
    if (triGroup[seed] >= 0) continue;
    const gid = groups.length;
    const members = [seed];
    triGroup[seed] = gid;
    for (let qi = 0; qi < members.length; qi++) {
      const t = members[qi];
      for (let k = 0; k < 3; k++) {
        const ts = edges.tris[tEdge(t, k)];
        if (ts.length !== 2) continue;
        const s = ts[0] === t ? ts[1] : ts[0];
        if (triGroup[s] >= 0) continue;
        const dot = normals[t * 3] * normals[s * 3] + normals[t * 3 + 1] * normals[s * 3 + 1] + normals[t * 3 + 2] * normals[s * 3 + 2];
        if (dot >= cosFeature) { triGroup[s] = gid; members.push(s); }
      }
    }
    groups.push(describeGroup(gid, members, P, I, normals, areas));
  }

  // T-junctions break edge adjacency, so one CAD face can arrive as several coplanar groups:
  // merge planar groups lying in the same plane that share a vertex or a T-junction
  if (tJunctionEdges > 0 && groups.length > 1) {
    const parent = groups.map((g) => g.id);
    const find = (x: number): number => (parent[x] === x ? x : (parent[x] = find(parent[x])));
    const vGroups = new Map<number, Set<number>>();
    for (let t = 0; t < nT; t++) {
      if (groups[triGroup[t]].kind !== 'planar') continue;
      for (let k = 0; k < 3; k++) {
        const v = I[t * 3 + k];
        (vGroups.get(v) ?? vGroups.set(v, new Set()).get(v)!).add(triGroup[t]);
      }
    }
    // groups glued along a T-junction are candidates as well
    tPairs.forEach(([t, s], i) => {
      if (groups[triGroup[t]].kind === 'planar' && groups[triGroup[s]].kind === 'planar') vGroups.set(-1 - i, new Set([triGroup[t], triGroup[s]]));
    });
    const planeTol = Math.max(tol * 10, diag * 1e-7);
    const cos05 = Math.cos((0.5 * Math.PI) / 180);
    for (const set of vGroups.values()) {
      if (set.size < 2) continue;
      const ids = [...set];
      for (let i = 0; i < ids.length; i++) for (let j = i + 1; j < ids.length; j++) {
        const a = groups[ids[i]], b = groups[ids[j]];
        const dot = a.normal[0] * b.normal[0] + a.normal[1] * b.normal[1] + a.normal[2] * b.normal[2];
        if (dot < cos05) continue;
        const off = (b.centroid[0] - a.centroid[0]) * a.normal[0] + (b.centroid[1] - a.centroid[1]) * a.normal[1] + (b.centroid[2] - a.centroid[2]) * a.normal[2];
        if (Math.abs(off) > planeTol) continue;
        parent[find(ids[j])] = find(ids[i]);
      }
    }
    // curved faces (e.g. a drilled hole) cut into patches by T-junctions: join patches whose
    // triangles meet smoothly across the junction
    for (const [t, s] of tPairs) {
      const gt = triGroup[t], gs = triGroup[s];
      if (gt === gs || (groups[gt].kind === 'planar' && groups[gs].kind === 'planar')) continue;
      const dot = normals[t * 3] * normals[s * 3] + normals[t * 3 + 1] * normals[s * 3 + 1] + normals[t * 3 + 2] * normals[s * 3 + 2];
      if (dot >= cosFeature) parent[find(gs)] = find(gt);
    }
    if (parent.some((p, i) => find(i) !== i)) {
      const newId = new Map<number, number>();
      const members = new Map<number, number[]>();
      for (let t = 0; t < nT; t++) {
        const r = find(triGroup[t]);
        if (!newId.has(r)) newId.set(r, newId.size);
        triGroup[t] = newId.get(r)!;
        (members.get(triGroup[t]) ?? members.set(triGroup[t], []).get(triGroup[t])!).push(t);
      }
      groups.length = 0;
      for (let g = 0; g < newId.size; g++) groups.push(describeGroup(g, members.get(g)!, P, I, normals, areas));
    }
  }

  // sharp feature edges: manifold edges between two groups with a dihedral angle > 20°
  const featureList: number[] = [];
  const cosSharp = Math.cos((20 * Math.PI) / 180);
  for (let e = 0; e < edges.va.length; e++) {
    const ts = edges.tris[e];
    if (ts.length !== 2) continue;
    const [t, s] = ts;
    if (triGroup[t] === triGroup[s]) continue;
    const dot = normals[t * 3] * normals[s * 3] + normals[t * 3 + 1] * normals[s * 3 + 1] + normals[t * 3 + 2] * normals[s * 3 + 2];
    if (dot < cosSharp) featureList.push(edges.va[e], edges.vb[e]);
  }
  // sharp edges hidden in T-junctions (CSG output): the shorter edge of each glued pair
  for (const [t, s, a, b] of tPairs) {
    if (triGroup[t] === triGroup[s]) continue;
    const dot = normals[t * 3] * normals[s * 3] + normals[t * 3 + 1] * normals[s * 3 + 1] + normals[t * 3 + 2] * normals[s * 3 + 2];
    if (dot < cosSharp) featureList.push(a, b);
  }

  const volume = signedVolume(P, I, null);
  const diagnostics: SurfaceDiagnostics = {
    inputTriangles: inI.length / 3,
    weldedVertices: P0.length / 3,
    degenerateRemoved: degenerate,
    boundaryEdges,
    tJunctionEdges,
    nonManifoldEdges: nonManifold,
    holesFilled,
    openEdges,
    flippedTriangles: flipped,
    shells: shells.length,
    volume,
    area,
    bboxMin: [mnx, mny, mnz],
    bboxMax: [mxx, mxy, mxz],
    watertight: openEdges === 0,
    warnings,
  };
  if (openEdges > 0) {
    throw new SurfaceError(
      `The part is not watertight: ${openEdges} open edge(s) remain after repair. ` +
      'Close the gaps in the model (or re-export it as a closed solid) and try again.',
      diagnostics,
    );
  }
  if (!(volume > 0)) throw new SurfaceError('The surface encloses no volume (it may be a single sheet).', diagnostics);
  return { positions: P, indices: I, triGroup, groups, featureEdges: Uint32Array.from(featureList), diagnostics };
}

function describeGroup(id: number, tris: number[], P: Float64Array, I: Uint32Array, N: Float64Array, A: Float64Array): FaceGroup {
  let area = 0, cx = 0, cy = 0, cz = 0, nx = 0, ny = 0, nz = 0;
  // second moment of normals (for the cylinder axis)
  let mxx = 0, mxy = 0, mxz = 0, myy = 0, myz = 0, mzz = 0;
  for (const t of tris) {
    const w = A[t];
    const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
    area += w;
    cx += w * (P[a] + P[b] + P[c]) / 3;
    cy += w * (P[a + 1] + P[b + 1] + P[c + 1]) / 3;
    cz += w * (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
    const x = N[t * 3], y = N[t * 3 + 1], z = N[t * 3 + 2];
    nx += w * x; ny += w * y; nz += w * z;
    mxx += w * x * x; mxy += w * x * y; mxz += w * x * z; myy += w * y * y; myz += w * y * z; mzz += w * z * z;
  }
  const inv = area > 0 ? 1 / area : 0;
  cx *= inv; cy *= inv; cz *= inv;
  const nl = Math.hypot(nx, ny, nz) || 1;
  const normal: [number, number, number] = [nx / nl, ny / nl, nz / nl];
  let planar = true;
  const cos1 = Math.cos(Math.PI / 180);
  for (const t of tris) {
    if (N[t * 3] * normal[0] + N[t * 3 + 1] * normal[1] + N[t * 3 + 2] * normal[2] < cos1) { planar = false; break; }
  }
  const g: FaceGroup = { id, kind: planar ? 'planar' : 'curved', area, centroid: [cx, cy, cz], normal, triangleCount: tris.length };
  if (!planar && tris.length >= 4) {
    // axis = eigenvector of the smallest eigenvalue of Σ w n nᵀ
    const axis = smallestEigenvector([mxx * inv, mxy * inv, mxz * inv, myy * inv, myz * inv, mzz * inv]);
    let maxDot = 0;
    for (const t of tris) maxDot = Math.max(maxDot, Math.abs(N[t * 3] * axis[0] + N[t * 3 + 1] * axis[1] + N[t * 3 + 2] * axis[2]));
    if (maxDot < 0.05) {
      // Kåsa circle fit of the triangle centroids in the plane ⟂ axis
      const e1 = perpendicular(axis);
      const e2: [number, number, number] = [axis[1] * e1[2] - axis[2] * e1[1], axis[2] * e1[0] - axis[0] * e1[2], axis[0] * e1[1] - axis[1] * e1[0]];
      let s_uu = 0, s_uv = 0, s_vv = 0, s_u = 0, s_v = 0, s_n = 0, r_u = 0, r_v = 0, r_1 = 0;
      for (const t of tris) {
        const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
        const px = (P[a] + P[b] + P[c]) / 3, py = (P[a + 1] + P[b + 1] + P[c + 1]) / 3, pz = (P[a + 2] + P[b + 2] + P[c + 2]) / 3;
        const u = px * e1[0] + py * e1[1] + pz * e1[2];
        const v = px * e2[0] + py * e2[1] + pz * e2[2];
        const w = A[t];
        const q = u * u + v * v;
        s_uu += w * u * u; s_uv += w * u * v; s_vv += w * v * v; s_u += w * u; s_v += w * v; s_n += w;
        r_u += w * q * u; r_v += w * q * v; r_1 += w * q;
      }
      const sol = solve3([s_uu, s_uv, s_u, s_uv, s_vv, s_v, s_u, s_v, s_n], [r_u, r_v, r_1]);
      if (sol) {
        const uc = sol[0] / 2, vc = sol[1] / 2;
        const r2 = sol[2] + uc * uc + vc * vc;
        if (r2 > 0) {
          const ax = cx * axis[0] + cy * axis[1] + cz * axis[2];
          g.kind = 'cylindrical';
          g.axis = axis;
          g.radius = Math.sqrt(r2);
          g.axisPoint = [uc * e1[0] + vc * e2[0] + ax * axis[0], uc * e1[1] + vc * e2[1] + ax * axis[1], uc * e1[2] + vc * e2[2] + ax * axis[2]];
          // concave (hole) when normals point toward the axis
          const t = tris[0];
          const a = I[t * 3] * 3;
          const rx = P[a] - g.axisPoint[0], ry = P[a + 1] - g.axisPoint[1], rz = P[a + 2] - g.axisPoint[2];
          g.concave = rx * N[t * 3] + ry * N[t * 3 + 1] + rz * N[t * 3 + 2] < 0;
        }
      }
    }
  }
  return g;
}

function perpendicular(a: [number, number, number]): [number, number, number] {
  const ax = Math.abs(a[0]), ay = Math.abs(a[1]), az = Math.abs(a[2]);
  const o: [number, number, number] = ax <= ay && ax <= az ? [1, 0, 0] : ay <= az ? [0, 1, 0] : [0, 0, 1];
  const x = a[1] * o[2] - a[2] * o[1], y = a[2] * o[0] - a[0] * o[2], z = a[0] * o[1] - a[1] * o[0];
  const l = Math.hypot(x, y, z);
  return [x / l, y / l, z / l];
}

function solve3(m: number[], r: number[]): [number, number, number] | null {
  const [a, b, c, d, e, f, g, h, i] = m;
  const det = a * (e * i - f * h) - b * (d * i - f * g) + c * (d * h - e * g);
  if (Math.abs(det) < 1e-300) return null;
  const x = (r[0] * (e * i - f * h) - b * (r[1] * i - f * r[2]) + c * (r[1] * h - e * r[2])) / det;
  const y = (a * (r[1] * i - f * r[2]) - r[0] * (d * i - f * g) + c * (d * r[2] - r[1] * g)) / det;
  const z = (a * (e * r[2] - r[1] * h) - b * (d * r[2] - r[1] * g) + r[0] * (d * h - e * g)) / det;
  return [x, y, z];
}

/** Eigenvector of the smallest eigenvalue of a symmetric 3×3 (xx xy xz yy yz zz), Jacobi sweeps. */
export function smallestEigenvector(s: number[]): [number, number, number] {
  const { values, vectors } = symmetricEigen3(s);
  let k = 0;
  if (values[1] < values[k]) k = 1;
  if (values[2] < values[k]) k = 2;
  return [vectors[k * 3], vectors[k * 3 + 1], vectors[k * 3 + 2]];
}

/** Jacobi eigen-decomposition of a symmetric 3×3. vectors are rows (vectors[k*3..k*3+2]). */
export function symmetricEigen3(s: number[]): { values: [number, number, number]; vectors: number[] } {
  const a = [[s[0], s[1], s[2]], [s[1], s[3], s[4]], [s[2], s[4], s[5]]];
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 32; sweep++) {
    const off = Math.abs(a[0][1]) + Math.abs(a[0][2]) + Math.abs(a[1][2]);
    if (off < 1e-15 * (Math.abs(a[0][0]) + Math.abs(a[1][1]) + Math.abs(a[2][2]) + 1e-300)) break;
    for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) {
      if (a[p][q] === 0) continue;
      const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
      const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
      const c = 1 / Math.sqrt(t * t + 1), sn = t * c;
      for (let k = 0; k < 3; k++) {
        const akp = a[k][p], akq = a[k][q];
        a[k][p] = c * akp - sn * akq; a[k][q] = sn * akp + c * akq;
      }
      for (let k = 0; k < 3; k++) {
        const apk = a[p][k], aqk = a[q][k];
        a[p][k] = c * apk - sn * aqk; a[q][k] = sn * apk + c * aqk;
      }
      for (let k = 0; k < 3; k++) {
        const vkp = v[k][p], vkq = v[k][q];
        v[k][p] = c * vkp - sn * vkq; v[k][q] = sn * vkp + c * vkq;
      }
    }
  }
  return {
    values: [a[0][0], a[1][1], a[2][2]],
    vectors: [v[0][0], v[1][0], v[2][0], v[0][1], v[1][1], v[2][1], v[0][2], v[1][2], v[2][2]],
  };
}

/** Flip the patches whose normals point into the solid; returns the number of flipped triangles. */
function orientPatchesByParity(P: Float64Array, I: Uint32Array, shells: number[][], diag: number, flip: (t: number) => void): number {
  const bvh = buildTriangleBvh(P, I);
  const hits: number[] = [];
  const stack = new Int32Array(512);
  const insideAt = (x: number, y: number, z: number): number => {
    // votes over two axis-aligned rays (x and y); returns +1 inside, -1 outside, 0 undecided
    let v = 0;
    lineCrossings(bvh, 0, y, z, hits, stack);
    v += hits.filter((h) => h > x).length % 2 ? 1 : -1;
    lineCrossings(bvh, 1, x, z, hits, stack);
    v += hits.filter((h) => h > y).length % 2 ? 1 : -1;
    return Math.sign(v);
  };
  const off = diag * 1e-5;
  let flipped = 0;
  for (const shell of shells) {
    // largest triangles first (most reliable normals)
    const sample = shell
      .map((t) => {
        const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, c = I[t * 3 + 2] * 3;
        const ux = P[b] - P[a], uy = P[b + 1] - P[a + 1], uz = P[b + 2] - P[a + 2];
        const vx = P[c] - P[a], vy = P[c + 1] - P[a + 1], vz = P[c + 2] - P[a + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        return { t, a2: Math.hypot(nx, ny, nz), nx, ny, nz, a, b, c };
      })
      .sort((p, q) => q.a2 - p.a2)
      .slice(0, 5);
    let vote = 0;
    for (const s of sample) {
      if (!(s.a2 > 0)) continue;
      const k = off / s.a2;
      // irrational-ish barycentric point so the axis rays miss mesh edges
      const w0 = 0.3183, w1 = 0.4142, w2 = 1 - w0 - w1;
      const cx = w0 * P[s.a] + w1 * P[s.b] + w2 * P[s.c];
      const cy = w0 * P[s.a + 1] + w1 * P[s.b + 1] + w2 * P[s.c + 1];
      const cz = w0 * P[s.a + 2] + w1 * P[s.b + 2] + w2 * P[s.c + 2];
      // point just in front of the triangle: inside → the normal points into the solid
      vote += insideAt(cx + s.nx * k, cy + s.ny * k, cz + s.nz * k);
    }
    if (vote > 0) { for (const t of shell) flip(t); flipped += shell.length; }
  }
  return flipped;
}
