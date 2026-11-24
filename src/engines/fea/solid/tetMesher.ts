/**
 * Volume mesher: closed triangle surface → conforming Tet4 / Tet10 mesh.
 *
 * Method — lattice "isosurface stuffing":
 *  1. Body-centred-cubic (BCC) lattice of spacing h; every BCC tetrahedron has one edge of
 *     each cubic sub-lattice, so the lattice tets are well shaped (dihedral 60°/90°).
 *  2. Inside/outside of every lattice node by axis-aligned ray parity, voted over the three
 *     axes (robust to T-junctions and to a ray grazing an edge); signed distance φ from a
 *     BVH closest-point query.
 *  3. Vertices that lie too close to a surface crossing on one of their edges are warped
 *     onto the crossing (φ := 0); thresholds α_long = 0.24991, α_short = 0.41189.
 *  4. Lattice tets that straddle the surface are clipped against the piecewise-linear
 *     zero set of φ. The clipped convex pieces (tet, pyramid, prism) are split into tets by
 *     coning from their lowest-numbered vertex after splitting every quadrilateral face
 *     along the diagonal through its lowest-numbered vertex — a rule that keeps shared faces
 *     conforming (Dompierre, Labbé, Vallet, Camarero 1999).
 *  5. Boundary vertices are projected onto the true surface when no incident tet inverts.
 *  6. Tet10: mid-edge nodes, boundary ones projected onto the surface (curved faces) unless
 *     that makes the Jacobian of an incident element non-positive.
 *
 * References: Labelle & Shewchuk, "Isosurface Stuffing: Fast Tetrahedral Meshes with Good
 * Dihedral Angles", ACM TOG 26(3) 2007; Dompierre et al., "How to Subdivide Pyramids, Prisms
 * and Hexahedra into Tetrahedra", 8th Int. Meshing Roundtable 1999.
 * Tier: Scientific (published algorithms); verified by src/tests/fea-solid-mesher.test.ts.
 */

import { buildTriangleBvh, closestPoint, lineCrossings, type ClosestHit, type TriangleBvh } from './bvh';
import { computeQuality, tetVolume } from './quality';
import { TET10_EDGES, TET10_GAUSS, TET10_NODE_BARY, tet10Jacobian } from './elements';
import type { ElementType, PreparedSurface, ProgressFn, TetMesh } from './types';

export interface MeshOptions {
  /** target element edge length, mm */
  elementSize: number;
  elementType?: ElementType;
  /** refuse meshes above this many elements (default 400 000) */
  maxElements?: number;
  /** project boundary nodes onto the CAD surface (default true) */
  projectBoundary?: boolean;
  onProgress?: ProgressFn;
}

export class MeshError extends Error {
  constructor(message: string) { super(message); this.name = 'MeshError'; }
}

const ALPHA_LONG = 0.24991;
const ALPHA_SHORT = 0.41189;

/** Mean wall thickness estimate 2V/A (exact for a plate, ≈ wall thickness for thin-walled parts). */
export function wallThickness(surface: PreparedSurface): number {
  const d = surface.diagnostics;
  return d.area > 0 ? (2 * d.volume) / d.area : 0;
}

/**
 * Suggested element size: ≥ 2 elements through the wall (2V/A), ~25 along the diagonal,
 * but never more than ~maxElements elements.
 */
export function suggestElementSize(surface: PreparedSurface, maxElements = 60000): number {
  const d = surface.diagnostics;
  const sx = d.bboxMax[0] - d.bboxMin[0], sy = d.bboxMax[1] - d.bboxMin[1], sz = d.bboxMax[2] - d.bboxMin[2];
  const diag = Math.hypot(sx, sy, sz);
  const minDim = Math.min(sx, sy, sz);
  const t = wallThickness(surface);
  // BCC lattice: 12 tets per h³ of volume
  const byVolume = Math.cbrt((12 * Math.max(d.volume, 1e-9)) / maxElements);
  const wanted = Math.min(diag / 25, minDim / 3, t > 0 ? t / 2.2 : Infinity);
  return niceNumber(Math.max(wanted, byVolume, diag / 400));
}

/** Expected element count for element size h (BCC lattice: 12 tets per h³). */
export function estimateElements(surface: PreparedSurface, h: number): number {
  return (12 * Math.max(surface.diagnostics.volume, 0)) / (h * h * h);
}

function niceNumber(x: number): number {
  const p = Math.pow(10, Math.floor(Math.log10(x)));
  const m = x / p;
  const steps = [1, 1.2, 1.5, 2, 2.5, 3, 4, 5, 6, 8, 10];
  let best = steps[0];
  for (const s of steps) if (s <= m + 1e-9) best = s;
  return best * p;
}

export function meshSolid(surface: PreparedSurface, opts: MeshOptions): TetMesh {
  const h = opts.elementSize;
  if (!(h > 0)) throw new MeshError('Element size must be greater than zero.');
  const progress = opts.onProgress ?? (() => {});
  const maxElements = opts.maxElements ?? 400000;
  const { positions: SP, indices: SI } = surface;
  const bvh = buildTriangleBvh(SP, SI);
  const d = surface.diagnostics;

  // ── lattice ────────────────────────────────────────────────────────────────
  // origin offset by irrational fractions of h so CAD planes never sit exactly on lattice rows
  const ox = d.bboxMin[0] - 1.5 * h - 0.1234567 * h;
  const oy = d.bboxMin[1] - 1.5 * h - 0.2345671 * h;
  const oz = d.bboxMin[2] - 1.5 * h - 0.3456713 * h;
  const nx = Math.ceil((d.bboxMax[0] - ox) / h) + 2;
  const ny = Math.ceil((d.bboxMax[1] - oy) / h) + 2;
  const nz = Math.ceil((d.bboxMax[2] - oz) / h) + 2;
  const nA = nx * ny * nz;
  const bx = nx - 1, by = ny - 1, bz = nz - 1;
  const nB = bx * by * bz;
  const nL = nA + nB;
  const estElements = estimateElements(surface, h);
  if (nL > 12_000_000 || estElements > maxElements * 1.3) {
    throw new MeshError(`Element size ${fmt(h)} mm is too small for this part (≈${Math.round(estElements).toLocaleString('en')} elements). Use a larger size.`);
  }
  const aId = (i: number, j: number, k: number) => i + nx * (j + ny * k);
  const bId = (i: number, j: number, k: number) => nA + i + bx * (j + by * k);
  const latticeXYZ = (id: number, out: Float64Array, o: number) => {
    if (id < nA) {
      const i = id % nx, j = Math.floor(id / nx) % ny, k = Math.floor(id / (nx * ny));
      out[o] = ox + i * h; out[o + 1] = oy + j * h; out[o + 2] = oz + k * h;
    } else {
      const r = id - nA;
      const i = r % bx, j = Math.floor(r / bx) % by, k = Math.floor(r / (bx * by));
      out[o] = ox + (i + 0.5) * h; out[o + 1] = oy + (j + 0.5) * h; out[o + 2] = oz + (k + 0.5) * h;
    }
  };

  // ── inside test by ray parity, voted over 3 axes ──────────────────────────
  progress({ phase: 'mesh', fraction: 0.02, message: 'classify' });
  const votes = new Uint8Array(nL);
  const hits: number[] = [];
  const stack = new Int32Array(512);
  const castGrid = (isB: boolean) => {
    const off = isB ? 0.5 : 0;
    const cnt = isB ? [bx, by, bz] : [nx, ny, nz];
    const org = [ox + off * h, oy + off * h, oz + off * h];
    const id = isB ? bId : aId;
    for (let axis = 0 as 0 | 1 | 2; axis < 3; axis = (axis + 1) as 0 | 1 | 2) {
      const u = axis === 0 ? 1 : 0;
      const v = axis === 2 ? 1 : 2;
      for (let a = 0; a < cnt[u]; a++) {
        for (let b = 0; b < cnt[v]; b++) {
          lineCrossings(bvh, axis, org[u] + a * h, org[v] + b * h, hits, stack);
          if (hits.length === 0) continue;
          hits.sort((p, q) => p - q);
          let c = 0;
          for (let s = 0; s < cnt[axis]; s++) {
            const coord = org[axis] + s * h;
            while (c < hits.length && hits[c] < coord) c++;
            if (c & 1) {
              const idx = [0, 0, 0];
              idx[axis] = s; idx[u] = a; idx[v] = b;
              votes[id(idx[0], idx[1], idx[2])]++;
            }
          }
        }
      }
      if (axis === 2) break;
    }
  };
  castGrid(false);
  castGrid(true);
  let disagreements = 0;
  const inside = new Uint8Array(nL);
  for (let i = 0; i < nL; i++) {
    const vv = votes[i];
    if (vv >= 2) inside[i] = 1;
    if (vv === 1 || vv === 2) disagreements++;
  }

  // ── candidate lattice tets (at least one inside vertex) ───────────────────
  progress({ phase: 'mesh', fraction: 0.15, message: 'lattice' });
  const cand: number[] = [];
  const ring = [[0, 0], [1, 0], [1, 1], [0, 1]];
  const pushTet = (a: number, b: number, c: number, dd: number) => {
    if (inside[a] || inside[b] || inside[c] || inside[dd]) cand.push(a, b, c, dd);
  };
  for (let k = 0; k < nz; k++) for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) {
    const a0 = aId(i, j, k);
    // x edge: B(i, j-1+dj, k-1+dk)
    if (i + 1 < nx && i < bx) {
      const a1 = aId(i + 1, j, k);
      for (let m = 0; m < 4; m++) {
        const p = ring[m], q = ring[(m + 1) % 4];
        const jp = j - 1 + p[0], kp = k - 1 + p[1], jq = j - 1 + q[0], kq = k - 1 + q[1];
        if (jp < 0 || kp < 0 || jq < 0 || kq < 0 || jp >= by || kp >= bz || jq >= by || kq >= bz) continue;
        pushTet(a0, a1, bId(i, jp, kp), bId(i, jq, kq));
      }
    }
    // y edge: B(i-1+di, j, k-1+dk)
    if (j + 1 < ny && j < by) {
      const a1 = aId(i, j + 1, k);
      for (let m = 0; m < 4; m++) {
        const p = ring[m], q = ring[(m + 1) % 4];
        const ip = i - 1 + p[0], kp = k - 1 + p[1], iq = i - 1 + q[0], kq = k - 1 + q[1];
        if (ip < 0 || kp < 0 || iq < 0 || kq < 0 || ip >= bx || kp >= bz || iq >= bx || kq >= bz) continue;
        pushTet(a0, a1, bId(ip, j, kp), bId(iq, j, kq));
      }
    }
    // z edge: B(i-1+di, j-1+dj, k)
    if (k + 1 < nz && k < bz) {
      const a1 = aId(i, j, k + 1);
      for (let m = 0; m < 4; m++) {
        const p = ring[m], q = ring[(m + 1) % 4];
        const ip = i - 1 + p[0], jp = j - 1 + p[1], iq = i - 1 + q[0], jq = j - 1 + q[1];
        if (ip < 0 || jp < 0 || iq < 0 || jq < 0 || ip >= bx || jp >= by || iq >= bx || jq >= by) continue;
        pushTet(a0, a1, bId(ip, jp, k), bId(iq, jq, k));
      }
    }
  }
  if (cand.length === 0) throw new MeshError(`No element fits inside the part at size ${fmt(h)} mm. Use a smaller element size.`);

  // compact the used lattice nodes
  const compact = new Int32Array(nL).fill(-1);
  const usedIds: number[] = [];
  for (const id of cand) if (compact[id] < 0) { compact[id] = usedIds.length; usedIds.push(id); }
  const nU = usedIds.length;
  const X = new Float64Array(nU * 3);
  for (let u = 0; u < nU; u++) latticeXYZ(usedIds[u], X, u * 3);
  const isA = new Uint8Array(nU);
  for (let u = 0; u < nU; u++) isA[u] = usedIds[u] < nA ? 1 : 0;
  const T = new Uint32Array(cand.length);
  for (let i = 0; i < cand.length; i++) T[i] = compact[cand[i]];
  const nCand = T.length / 4;

  // ── signed distance (only magnitudes below h matter) ──────────────────────
  progress({ phase: 'mesh', fraction: 0.3, message: 'distance' });
  const phi = new Float64Array(nU);
  const hit: ClosestHit = { d2: 0, tri: -1, x: 0, y: 0, z: 0 };
  const tmp = new Float64Array(3);
  for (let u = 0; u < nU; u++) {
    const inS = inside[usedIds[u]] === 1;
    const found = closestPoint(bvh, X[u * 3], X[u * 3 + 1], X[u * 3 + 2], 1.05 * h, hit, stack, tmp);
    const dist = found ? Math.sqrt(hit.d2) : 1.05 * h;
    phi[u] = inS ? -Math.max(dist, 1e-12 * h) : Math.max(dist, 1e-12 * h);
  }

  // ── warp vertices that are too close to an edge crossing ──────────────────
  progress({ phase: 'mesh', fraction: 0.45, message: 'warp' });
  const edgeSet = new Map<number, number>(); // key → edge type (1 long, 0 short)
  const ekey = (a: number, b: number) => (a < b ? a * nU + b : b * nU + a);
  const TE: [number, number][] = [[0, 1], [0, 2], [0, 3], [1, 2], [1, 3], [2, 3]];
  for (let t = 0; t < nCand; t++) {
    for (const [p, q] of TE) {
      const a = T[t * 4 + p], b = T[t * 4 + q];
      const k = ekey(a, b);
      if (!edgeSet.has(k)) edgeSet.set(k, isA[a] === isA[b] ? 1 : 0);
    }
  }
  const warpDist = new Float64Array(nU).fill(Infinity);
  const warpTo = new Float64Array(nU * 3);
  for (const [k, long] of edgeSet) {
    const a = Math.floor(k / nU), b = k - a * nU;
    const pa = phi[a], pb = phi[b];
    if ((pa < 0) === (pb < 0)) continue;
    const t = pa / (pa - pb);
    const alpha = long ? ALPHA_LONG : ALPHA_SHORT;
    const ex = X[b * 3] - X[a * 3], ey = X[b * 3 + 1] - X[a * 3 + 1], ez = X[b * 3 + 2] - X[a * 3 + 2];
    const L = Math.hypot(ex, ey, ez);
    const cx = X[a * 3] + t * ex, cy = X[a * 3 + 1] + t * ey, cz = X[a * 3 + 2] + t * ez;
    if (t < alpha && t * L < warpDist[a]) { warpDist[a] = t * L; warpTo[a * 3] = cx; warpTo[a * 3 + 1] = cy; warpTo[a * 3 + 2] = cz; }
    if (1 - t < alpha && (1 - t) * L < warpDist[b]) { warpDist[b] = (1 - t) * L; warpTo[b * 3] = cx; warpTo[b * 3 + 1] = cy; warpTo[b * 3 + 2] = cz; }
  }
  for (let u = 0; u < nU; u++) {
    if (warpDist[u] === Infinity) continue;
    X[u * 3] = warpTo[u * 3]; X[u * 3 + 1] = warpTo[u * 3 + 1]; X[u * 3 + 2] = warpTo[u * 3 + 2];
    phi[u] = 0;
  }

  // ── clip straddling tets, split into conforming tets ──────────────────────
  progress({ phase: 'mesh', fraction: 0.55, message: 'clip' });
  // growable coordinate buffer: lattice nodes followed by cut vertices
  let outX = new Float64Array(Math.max(X.length * 2, 48));
  outX.set(X);
  let nOut = nU;
  const cutId = new Map<number, number>();
  const cutVertex = (a: number, b: number): number => {
    const k = ekey(a, b);
    let id = cutId.get(k);
    if (id !== undefined) return id;
    const t = phi[a] / (phi[a] - phi[b]);
    if ((nOut + 1) * 3 > outX.length) { const g = new Float64Array(outX.length * 2); g.set(outX); outX = g; }
    id = nOut++;
    outX[id * 3] = X[a * 3] + t * (X[b * 3] - X[a * 3]);
    outX[id * 3 + 1] = X[a * 3 + 1] + t * (X[b * 3 + 1] - X[a * 3 + 1]);
    outX[id * 3 + 2] = X[a * 3 + 2] + t * (X[b * 3 + 2] - X[a * 3 + 2]);
    cutId.set(k, id);
    return id;
  };
  const tets: number[] = [];
  const FACES = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];
  const emitCone = (apex: number, tri: number[]) => {
    tets.push(apex, tri[0], tri[1], tri[2]);
  };
  const triangulatePoly = (poly: number[], out: number[][]) => {
    if (poly.length < 3) return;
    if (poly.length === 3) { out.push(poly); return; }
    // quad (the only other case): diagonal through the smallest vertex id
    let m = 0;
    for (let i = 1; i < poly.length; i++) if (poly[i] < poly[m]) m = i;
    const r = [...poly.slice(m), ...poly.slice(0, m)];
    for (let i = 1; i + 1 < r.length; i++) out.push([r[0], r[i], r[i + 1]]);
  };
  const s = new Int8Array(4);
  for (let t = 0; t < nCand; t++) {
    const v = [T[t * 4], T[t * 4 + 1], T[t * 4 + 2], T[t * 4 + 3]];
    let neg = 0, pos = 0;
    for (let i = 0; i < 4; i++) {
      const p = phi[v[i]];
      s[i] = p < 0 ? -1 : p > 0 ? 1 : 0;
      if (s[i] < 0) neg++; else if (s[i] > 0) pos++;
    }
    if (neg === 0) continue;
    if (pos === 0) { tets.push(v[0], v[1], v[2], v[3]); continue; }
    // clip each face polygon by φ ≤ 0 (Sutherland–Hodgman on the triangle)
    const polys: number[][] = [];
    const capPts = new Set<number>();
    for (const f of FACES) {
      const poly: number[] = [];
      for (let e = 0; e < 3; e++) {
        const i0 = f[e], i1 = f[(e + 1) % 3];
        const a = v[i0], b = v[i1];
        if (s[i0] <= 0) { poly.push(a); if (s[i0] === 0) capPts.add(a); }
        if ((s[i0] < 0 && s[i1] > 0) || (s[i0] > 0 && s[i1] < 0)) {
          const c = s[i0] < 0 ? cutVertex(a, b) : cutVertex(b, a);
          poly.push(c);
          capPts.add(c);
        }
      }
      if (poly.length >= 3) polys.push(poly);
    }
    // cap polygon (on the zero plane of φ): order the cut / zero points around their centroid
    if (capPts.size >= 3) polys.push(orderPlanar([...capPts], outX));
    let apex = Infinity;
    for (const p of polys) for (const q of p) if (q < apex) apex = q;
    const tris: number[][] = [];
    for (const poly of polys) {
      if (poly.includes(apex)) continue;
      triangulatePoly(poly, tris);
    }
    for (const tri of tris) emitCone(apex, tri);
  }

  // orient positively, drop zero-volume tets
  const Xall = outX.subarray(0, nOut * 3);
  const nAll = nOut;
  const elems: number[] = [];
  const volTol = 1e-9 * h * h * h;
  for (let i = 0; i < tets.length; i += 4) {
    let a = tets[i], b = tets[i + 1], c = tets[i + 2], dd = tets[i + 3];
    let vol = tetVolume(Xall, a, b, c, dd);
    if (vol < 0) { const tt = b; b = c; c = tt; vol = -vol; }
    if (vol <= volTol) continue;
    elems.push(a, b, c, dd);
  }
  if (elems.length / 4 > maxElements) {
    throw new MeshError(`The mesh would have ${(elems.length / 4).toLocaleString('en')} elements (limit ${maxElements.toLocaleString('en')}). Use a larger element size.`);
  }

  // compact nodes
  const remap = new Int32Array(nAll).fill(-1);
  const nodesArr: number[] = [];
  let E4: Uint32Array = new Uint32Array(elems.length);
  for (let i = 0; i < elems.length; i++) {
    const o = elems[i];
    if (remap[o] < 0) { remap[o] = nodesArr.length / 3; nodesArr.push(Xall[o * 3], Xall[o * 3 + 1], Xall[o * 3 + 2]); }
    E4[i] = remap[o];
  }
  let nodes: Float64Array = Float64Array.from(nodesArr);

  // ── boundary faces ────────────────────────────────────────────────────────
  progress({ phase: 'mesh', fraction: 0.7, message: 'boundary' });
  let boundary = extractBoundary(E4, nodes);
  const bNode = new Uint8Array(nodes.length / 3);
  for (let i = 0; i < boundary.faces.length; i++) bNode[boundary.faces[i]] = 1;

  // node → elements
  let n2e = nodeToElements(E4, 4, nodes.length / 3);

  let featureStats: FeatureStats = { corners: 0, cornersSnapped: 0, edgeCandidates: 0, edgeSnapped: 0 };
  // ── project boundary nodes onto the true surface (no inversion) ──────────
  if (opts.projectBoundary !== false) {
    const floorVol = 1e-6 * h * h * h;
    const before: number[] = [];
    for (let n = 0; n < bNode.length; n++) {
      if (!bNode[n]) continue;
      if (!closestPoint(bvh, nodes[n * 3], nodes[n * 3 + 1], nodes[n * 3 + 2], 0.6 * h, hit, stack, tmp)) continue;
      before.length = 0;
      for (let k = n2e.ptr[n]; k < n2e.ptr[n + 1]; k++) {
        const e = n2e.list[k];
        before.push(tetVolume(nodes, E4[e * 4], E4[e * 4 + 1], E4[e * 4 + 2], E4[e * 4 + 3]));
      }
      const px = nodes[n * 3], py = nodes[n * 3 + 1], pz = nodes[n * 3 + 2];
      nodes[n * 3] = hit.x; nodes[n * 3 + 1] = hit.y; nodes[n * 3 + 2] = hit.z;
      let ok = true;
      for (let k = n2e.ptr[n], i = 0; k < n2e.ptr[n + 1]; k++, i++) {
        const e = n2e.list[k];
        const vol = tetVolume(nodes, E4[e * 4], E4[e * 4 + 1], E4[e * 4 + 2], E4[e * 4 + 3]);
        if (vol < Math.max(0.25 * before[i], floorVol)) { ok = false; break; }
      }
      if (!ok) { nodes[n * 3] = px; nodes[n * 3 + 1] = py; nodes[n * 3 + 2] = pz; }
    }
    // ── recover sharp edges and corners of the CAD part ─────────────────────
    if (surface.featureEdges.length) {
      const rec = recoverFeatures(nodes, E4, boundary.faces, n2e, surface, bvh, h);
      featureStats = rec.stats;
      if (rec.elements !== E4) {
        nodes = rec.nodes;
        E4 = rec.elements;
        boundary = extractBoundary(E4, nodes);
        n2e = nodeToElements(E4, 4, nodes.length / 3);
      }
    }
  }
  const nE = E4.length / 4;

  // ── face groups of boundary faces ─────────────────────────────────────────
  progress({ phase: 'mesh', fraction: 0.8, message: 'groups' });
  const nBF = boundary.faces.length / 3;
  const faceGroup = new Int32Array(nBF).fill(-1);
  for (let f = 0; f < nBF; f++) {
    const a = boundary.faces[f * 3], b = boundary.faces[f * 3 + 1], c = boundary.faces[f * 3 + 2];
    const cx = (nodes[a * 3] + nodes[b * 3] + nodes[c * 3]) / 3;
    const cy = (nodes[a * 3 + 1] + nodes[b * 3 + 1] + nodes[c * 3 + 1]) / 3;
    const cz = (nodes[a * 3 + 2] + nodes[b * 3 + 2] + nodes[c * 3 + 2]) / 3;
    if (closestPoint(bvh, cx, cy, cz, 3 * h, hit, stack, tmp)) faceGroup[f] = surface.triGroup[hit.tri];
    else faceGroup[f] = nearestGroupFallback(bvh, surface, cx, cy, cz, hit, stack, tmp);
  }

  let elements: Uint32Array = E4;
  let faces: Uint32Array = boundary.faces;
  let npe: 4 | 10 = 4;
  let npf: 3 | 6 = 3;
  if ((opts.elementType ?? 'tet10') === 'tet10') {
    progress({ phase: 'mesh', fraction: 0.88, message: 'tet10' });
    const up = upgradeToTet10(nodes, E4, boundary.faces, opts.projectBoundary !== false ? bvh : null, h, n2e);
    nodes = up.nodes; elements = up.elements; faces = up.faces; npe = 10; npf = 6;
  }

  progress({ phase: 'mesh', fraction: 0.96, message: 'quality' });
  const quality = computeQuality(nodes, elements, npe);
  if (disagreements > 0) {
    // reported through quality → the UI warns; a closed surface gives ~0
    (quality as { insideVoteDisagreements?: number }).insideVoteDisagreements = disagreements;
  }
  progress({ phase: 'mesh', fraction: 1, message: 'done' });
  return {
    type: npe === 10 ? 'tet10' : 'tet4',
    nodes,
    elements,
    nodesPerElement: npe,
    boundaryFaces: faces,
    nodesPerFace: npf,
    boundaryFaceGroup: faceGroup,
    boundaryFaceElement: boundary.owner,
    elementSize: h,
    quality: { ...quality, elements: nE, features: featureStats },
  };
}

function fmt(x: number): string {
  return x >= 10 ? x.toFixed(0) : x >= 1 ? x.toFixed(1) : x.toPrecision(2);
}

function nearestGroupFallback(bvh: TriangleBvh, surface: PreparedSurface, x: number, y: number, z: number, hit: ClosestHit, stack: Int32Array, tmp: Float64Array): number {
  return closestPoint(bvh, x, y, z, Infinity, hit, stack, tmp) ? surface.triGroup[hit.tri] : 0;
}

/** Order coplanar points counter-clockwise around their centroid (cap polygon). */
function orderPlanar(ids: number[], X: Float64Array): number[] {
  if (ids.length <= 3) return ids;
  let cx = 0, cy = 0, cz = 0;
  for (const i of ids) { cx += X[i * 3]; cy += X[i * 3 + 1]; cz += X[i * 3 + 2]; }
  cx /= ids.length; cy /= ids.length; cz /= ids.length;
  // plane normal from the first two spokes
  const ax = X[ids[0] * 3] - cx, ay = X[ids[0] * 3 + 1] - cy, az = X[ids[0] * 3 + 2] - cz;
  let nx = 0, ny = 0, nz = 0;
  for (let k = 1; k < ids.length; k++) {
    const bxx = X[ids[k] * 3] - cx, byy = X[ids[k] * 3 + 1] - cy, bzz = X[ids[k] * 3 + 2] - cz;
    const tx = ay * bzz - az * byy, ty = az * bxx - ax * bzz, tz = ax * byy - ay * bxx;
    if (Math.hypot(tx, ty, tz) > Math.hypot(nx, ny, nz)) { nx = tx; ny = ty; nz = tz; }
  }
  const al = Math.hypot(ax, ay, az) || 1;
  const ux = ax / al, uy = ay / al, uz = az / al;
  const nl = Math.hypot(nx, ny, nz) || 1;
  nx /= nl; ny /= nl; nz /= nl;
  const vx = ny * uz - nz * uy, vy = nz * ux - nx * uz, vz = nx * uy - ny * ux;
  return ids
    .map((i) => {
      const px = X[i * 3] - cx, py = X[i * 3 + 1] - cy, pz = X[i * 3 + 2] - cz;
      return { i, a: Math.atan2(px * vx + py * vy + pz * vz, px * ux + py * uy + pz * uz) };
    })
    .sort((p, q) => p.a - q.a)
    .map((p) => p.i);
}

export function nodeToElements(E: Uint32Array, npe: number, nNodes: number): { ptr: Int32Array; list: Int32Array } {
  const nE = E.length / npe;
  const ptr = new Int32Array(nNodes + 1);
  for (let i = 0; i < E.length; i++) ptr[E[i] + 1]++;
  for (let i = 0; i < nNodes; i++) ptr[i + 1] += ptr[i];
  const fill = ptr.slice(0, nNodes);
  const list = new Int32Array(E.length);
  for (let e = 0; e < nE; e++) for (let k = 0; k < npe; k++) list[fill[E[e * npe + k]]++] = e;
  return { ptr, list };
}

/** Faces used by exactly one tet, ordered with the outward normal. */
export function extractBoundary(E4: Uint32Array, X: Float64Array): { faces: Uint32Array; owner: Uint32Array } {
  const nE = E4.length / 4;
  const nN = X.length / 3;
  const numeric = nN < 200000;
  const map = new Map<number | string, number>();
  const FACES = [[1, 2, 3], [0, 3, 2], [0, 1, 3], [0, 2, 1]];
  const keyOf = (a: number, b: number, c: number): number | string => {
    let x = a, y = b, z = c, t: number;
    if (x > y) { t = x; x = y; y = t; }
    if (y > z) { t = y; y = z; z = t; }
    if (x > y) { t = x; x = y; y = t; }
    return numeric ? (x * nN + y) * nN + z : `${x},${y},${z}`;
  };
  const count = new Map<number | string, number>();
  for (let e = 0; e < nE; e++) {
    for (let f = 0; f < 4; f++) {
      const k = keyOf(E4[e * 4 + FACES[f][0]], E4[e * 4 + FACES[f][1]], E4[e * 4 + FACES[f][2]]);
      count.set(k, (count.get(k) ?? 0) + 1);
      map.set(k, e * 4 + f);
    }
  }
  const faces: number[] = [];
  const owner: number[] = [];
  for (const [k, c] of count) {
    if (c !== 1) continue;
    const code = map.get(k)!;
    const e = Math.floor(code / 4), f = code % 4;
    let a = E4[e * 4 + FACES[f][0]], b = E4[e * 4 + FACES[f][1]], c2 = E4[e * 4 + FACES[f][2]];
    const opp = E4[e * 4 + f];
    // outward: the opposite vertex must be on the negative side
    if (tetVolume(X, a, b, c2, opp) > 0) { const t = b; b = c2; c2 = t; }
    faces.push(a, b, c2);
    owner.push(e);
  }
  return { faces: Uint32Array.from(faces), owner: Uint32Array.from(owner) };
}

/** Insert mid-edge nodes; project boundary mid-nodes onto the surface when safe. */
export function upgradeToTet10(
  X4: Float64Array, E4: Uint32Array, F3: Uint32Array, bvh: TriangleBvh | null, h: number,
  n2e: { ptr: Int32Array; list: Int32Array },
): { nodes: Float64Array; elements: Uint32Array; faces: Uint32Array } {
  const nN = X4.length / 3;
  const nE = E4.length / 4;
  const mid = new Map<number, number>();
  const coords: number[] = Array.from(X4);
  const key = (a: number, b: number) => (a < b ? a * nN + b : b * nN + a);
  const E10 = new Uint32Array(nE * 10);
  for (let e = 0; e < nE; e++) {
    for (let k = 0; k < 4; k++) E10[e * 10 + k] = E4[e * 4 + k];
    for (let m = 0; m < 6; m++) {
      const [p, q] = TET10_EDGES[m];
      const a = E4[e * 4 + p], b = E4[e * 4 + q];
      const k = key(a, b);
      let id = mid.get(k);
      if (id === undefined) {
        id = coords.length / 3;
        coords.push((X4[a * 3] + X4[b * 3]) / 2, (X4[a * 3 + 1] + X4[b * 3 + 1]) / 2, (X4[a * 3 + 2] + X4[b * 3 + 2]) / 2);
        mid.set(k, id);
      }
      E10[e * 10 + 4 + m] = id;
    }
  }
  const X = Float64Array.from(coords);
  const nF = F3.length / 3;
  const F6 = new Uint32Array(nF * 6);
  for (let f = 0; f < nF; f++) {
    const a = F3[f * 3], b = F3[f * 3 + 1], c = F3[f * 3 + 2];
    F6[f * 6] = a; F6[f * 6 + 1] = b; F6[f * 6 + 2] = c;
    F6[f * 6 + 3] = mid.get(key(a, b))!;
    F6[f * 6 + 4] = mid.get(key(b, c))!;
    F6[f * 6 + 5] = mid.get(key(c, a))!;
  }
  if (bvh) {
    const hit: ClosestHit = { d2: 0, tri: -1, x: 0, y: 0, z: 0 };
    const stack = new Int32Array(512);
    const tmp = new Float64Array(3);
    const xe = new Float64Array(30);
    const done = new Uint8Array(X.length / 3);
    const elemOk = (e: number) => {
      for (let k = 0; k < 10; k++) {
        const n = E10[e * 10 + k];
        xe[k * 3] = X[n * 3]; xe[k * 3 + 1] = X[n * 3 + 1]; xe[k * 3 + 2] = X[n * 3 + 2];
      }
      let jmin = Infinity, jmax = 0;
      for (const L of TET10_GAUSS) { const j = tet10Jacobian(xe, L); jmin = Math.min(jmin, j); jmax = Math.max(jmax, j); }
      for (let k = 0; k < 10; k++) { const j = tet10Jacobian(xe, TET10_NODE_BARY[k]); jmin = Math.min(jmin, j); jmax = Math.max(jmax, j); }
      return jmin > 0.05 * jmax;
    };
    for (let f = 0; f < nF; f++) {
      for (let m = 0; m < 3; m++) {
        const n = F6[f * 6 + 3 + m];
        if (done[n]) continue;
        done[n] = 1;
        if (!closestPoint(bvh, X[n * 3], X[n * 3 + 1], X[n * 3 + 2], 0.5 * h, hit, stack, tmp)) continue;
        const px = X[n * 3], py = X[n * 3 + 1], pz = X[n * 3 + 2];
        X[n * 3] = hit.x; X[n * 3 + 1] = hit.y; X[n * 3 + 2] = hit.z;
        // elements sharing this edge = elements of the corner endpoints that contain n
        const a = F6[f * 6 + m], b = F6[f * 6 + ((m + 1) % 3)];
        let ok = true;
        for (let k = n2e.ptr[a]; k < n2e.ptr[a + 1] && ok; k++) {
          const e = n2e.list[k];
          let hasB = false;
          for (let c = 0; c < 4; c++) if (E4[e * 4 + c] === b) hasB = true;
          if (hasB && !elemOk(e)) ok = false;
        }
        if (!ok) { X[n * 3] = px; X[n * 3 + 1] = py; X[n * 3 + 2] = pz; }
      }
    }
  }
  return { nodes: X, elements: E10, faces: F6 };
}

/**
 * Sharp-feature recovery. Lattice stuffing rounds convex edges and corners by up to ~αh;
 * this pass moves boundary nodes onto the CAD feature corners, then onto the feature edges
 * (boundary nodes whose mesh neighbours project onto a different face group), nearest first.
 * A move is kept only when no incident tet loses more than 85 % of its volume or drops
 * below a scaled Jacobian of 0.02. Tier: Heuristic (regression-tested volume recovery).
 */
function recoverFeatures(
  X: Float64Array, E4: Uint32Array, F3: Uint32Array, n2e: { ptr: Int32Array; list: Int32Array },
  surface: PreparedSurface, bvh: TriangleBvh, h: number,
): { nodes: Float64Array; elements: Uint32Array; stats: FeatureStats } {
  const SP = surface.positions;
  const FE = surface.featureEdges;
  const nSeg = FE.length / 2;
  const nN = X.length / 3;
  const hit: ClosestHit = { d2: 0, tri: -1, x: 0, y: 0, z: 0 };
  const stack = new Int32Array(512);
  const tmp = new Float64Array(3);

  // boundary node adjacency through boundary faces
  const nbr: number[][] = [];
  const isB = new Uint8Array(nN);
  for (let f = 0; f < F3.length; f += 3) {
    for (let k = 0; k < 3; k++) {
      const a = F3[f + k], b = F3[f + ((k + 1) % 3)];
      isB[a] = 1;
      (nbr[a] ??= []).push(b);
      (nbr[b] ??= []).push(a);
    }
  }
  const group = new Int32Array(nN).fill(-1);
  for (let n = 0; n < nN; n++) {
    if (!isB[n]) continue;
    if (closestPoint(bvh, X[n * 3], X[n * 3 + 1], X[n * 3 + 2], h, hit, stack, tmp)) group[n] = surface.triGroup[hit.tri];
  }

  // spatial hash of feature segments and of boundary nodes (cell = h)
  const cell = h;
  const ck = (x: number, y: number, z: number) =>
    ((Math.floor(x / cell) * 73856093) ^ (Math.floor(y / cell) * 19349663) ^ (Math.floor(z / cell) * 83492791)) | 0;
  const segGrid = new Map<number, number[]>();
  for (let s = 0; s < nSeg; s++) {
    const a = FE[s * 2] * 3, b = FE[s * 2 + 1] * 3;
    const L = Math.hypot(SP[b] - SP[a], SP[b + 1] - SP[a + 1], SP[b + 2] - SP[a + 2]);
    const steps = Math.max(1, Math.ceil(L / (cell * 0.5)));
    const seen = new Set<number>();
    for (let i = 0; i <= steps; i++) {
      const f = i / steps;
      const k = ck(SP[a] + f * (SP[b] - SP[a]), SP[a + 1] + f * (SP[b + 1] - SP[a + 1]), SP[a + 2] + f * (SP[b + 2] - SP[a + 2]));
      if (seen.has(k)) continue;
      seen.add(k);
      const l = segGrid.get(k);
      if (l) l.push(s); else segGrid.set(k, [s]);
    }
  }
  const nodeGrid = new Map<number, number[]>();
  for (let n = 0; n < nN; n++) {
    if (!isB[n]) continue;
    const k = ck(X[n * 3], X[n * 3 + 1], X[n * 3 + 2]);
    const l = nodeGrid.get(k);
    if (l) l.push(n); else nodeGrid.set(k, [n]);
  }
  const near = <T>(grid: Map<number, T[]>, x: number, y: number, z: number, out: Set<T>) => {
    out.clear();
    for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
      const l = grid.get(ck(x + dx * cell, y + dy * cell, z + dz * cell));
      if (l) for (const v of l) out.add(v);
    }
  };

  const locked = new Uint8Array(nN);
  const before: number[] = [];
  const tryMove = (n: number, x: number, y: number, z: number): boolean => {
    before.length = 0;
    for (let k = n2e.ptr[n]; k < n2e.ptr[n + 1]; k++) {
      const e = n2e.list[k];
      before.push(tetVolume(X, E4[e * 4], E4[e * 4 + 1], E4[e * 4 + 2], E4[e * 4 + 3]));
    }
    const px = X[n * 3], py = X[n * 3 + 1], pz = X[n * 3 + 2];
    X[n * 3] = x; X[n * 3 + 1] = y; X[n * 3 + 2] = z;
    for (let k = n2e.ptr[n], i = 0; k < n2e.ptr[n + 1]; k++, i++) {
      const e = n2e.list[k];
      const a = E4[e * 4], b = E4[e * 4 + 1], c = E4[e * 4 + 2], d = E4[e * 4 + 3];
      const v = tetVolume(X, a, b, c, d);
      if (v < 0.15 * before[i] || v <= 1e-6 * h * h * h || scaledJacobianOf(X, a, b, c, d) < 0.02) {
        X[n * 3] = px; X[n * 3 + 1] = py; X[n * 3 + 2] = pz;
        return false;
      }
    }
    return true;
  };

  // corners: feature-graph vertices of degree ≠ 2, or degree 2 with a turn > 30°
  const deg = new Map<number, number[]>();
  for (let s = 0; s < nSeg; s++) {
    const a = FE[s * 2], b = FE[s * 2 + 1];
    (deg.get(a) ?? deg.set(a, []).get(a)!).push(b);
    (deg.get(b) ?? deg.set(b, []).get(b)!).push(a);
  }
  const corners: number[] = [];
  const cos30 = Math.cos(Math.PI / 6);
  for (const [v, ns] of deg) {
    if (ns.length !== 2) { corners.push(v); continue; }
    const ux = SP[v * 3] - SP[ns[0] * 3], uy = SP[v * 3 + 1] - SP[ns[0] * 3 + 1], uz = SP[v * 3 + 2] - SP[ns[0] * 3 + 2];
    const wx = SP[ns[1] * 3] - SP[v * 3], wy = SP[ns[1] * 3 + 1] - SP[v * 3 + 1], wz = SP[ns[1] * 3 + 2] - SP[v * 3 + 2];
    const c = (ux * wx + uy * wy + uz * wz) / (Math.hypot(ux, uy, uz) * Math.hypot(wx, wy, wz) || 1);
    if (c < cos30) corners.push(v);
  }
  const cand = new Set<number>();
  for (const v of corners) {
    const x = SP[v * 3], y = SP[v * 3 + 1], z = SP[v * 3 + 2];
    near(nodeGrid, x, y, z, cand);
    const list = [...cand].filter((n) => !locked[n])
      .map((n) => ({ n, d: Math.hypot(X[n * 3] - x, X[n * 3 + 1] - y, X[n * 3 + 2] - z) }))
      .filter((o) => o.d < 0.75 * h)
      .sort((p, q) => p.d - q.d);
    for (const o of list.slice(0, 3)) {
      if (tryMove(o.n, x, y, z)) { locked[o.n] = 1; break; }
    }
  }

  // edges: boundary nodes with a neighbour on another face group, nearest to a feature first
  const segs = new Set<number>();
  const moves: { n: number; d: number; x: number; y: number; z: number }[] = [];
  for (let n = 0; n < nN; n++) {
    if (!isB[n] || locked[n] || group[n] < 0) continue;
    const ns = nbr[n] ?? [];
    if (!ns.some((m) => group[m] >= 0 && group[m] !== group[n])) continue;
    const x = X[n * 3], y = X[n * 3 + 1], z = X[n * 3 + 2];
    near(segGrid, x, y, z, segs);
    let best = Infinity, bx = 0, by = 0, bz = 0;
    for (const s of segs) {
      const a = FE[s * 2] * 3, b = FE[s * 2 + 1] * 3;
      const ux = SP[b] - SP[a], uy = SP[b + 1] - SP[a + 1], uz = SP[b + 2] - SP[a + 2];
      const L2 = ux * ux + uy * uy + uz * uz;
      let f = L2 > 0 ? ((x - SP[a]) * ux + (y - SP[a + 1]) * uy + (z - SP[a + 2]) * uz) / L2 : 0;
      f = Math.max(0, Math.min(1, f));
      const qx = SP[a] + f * ux, qy = SP[a + 1] + f * uy, qz = SP[a + 2] + f * uz;
      const d = Math.hypot(qx - x, qy - y, qz - z);
      if (d < best) { best = d; bx = qx; by = qy; bz = qz; }
    }
    if (best < 0.6 * h) moves.push({ n, d: best, x: bx, y: by, z: bz });
  }
  moves.sort((p, q) => p.d - q.d);
  let cornersSnapped = 0;
  for (let i = 0; i < locked.length; i++) cornersSnapped += locked[i];
  let edgeSnapped = 0;
  for (const m of moves) {
    // skip when a neighbour already sits on the same spot (would collapse an edge)
    const ns = nbr[m.n] ?? [];
    let clash = false;
    for (const k of ns) if (locked[k] && Math.hypot(X[k * 3] - m.x, X[k * 3 + 1] - m.y, X[k * 3 + 2] - m.z) < 0.2 * h) { clash = true; break; }
    if (clash) continue;
    if (tryMove(m.n, m.x, m.y, m.z)) { locked[m.n] = 1; edgeSnapped++; }
  }

  // ── split boundary edges that still cut across a sharp edge ──────────────
  // A boundary edge whose ends lie on two different face groups (neither on the feature
  // line) chamfers the corner. Splitting it — every tet around the edge is cut in two — and
  // moving the new node onto the feature line removes the chamfer while staying conforming.
  const Xd: number[] = Array.from(X);
  const Ed: number[] = Array.from(E4);
  const adj: number[][] = [];
  for (let e = 0; e < Ed.length / 4; e++) for (let k = 0; k < 4; k++) (adj[Ed[e * 4 + k]] ??= []).push(e);
  const grp: number[] = Array.from(group);
  const onLine: number[] = Array.from(locked);
  const vol = (a: number, b: number, c: number, d: number) => {
    const ax = Xd[a * 3], ay = Xd[a * 3 + 1], az = Xd[a * 3 + 2];
    const ux = Xd[b * 3] - ax, uy = Xd[b * 3 + 1] - ay, uz = Xd[b * 3 + 2] - az;
    const vx = Xd[c * 3] - ax, vy = Xd[c * 3 + 1] - ay, vz = Xd[c * 3 + 2] - az;
    const wx = Xd[d * 3] - ax, wy = Xd[d * 3 + 1] - ay, wz = Xd[d * 3 + 2] - az;
    return (ux * (vy * wz - vz * wy) - uy * (vx * wz - vz * wx) + uz * (vx * wy - vy * wx)) / 6;
  };
  const XdView = () => Float64Array.from(Xd);
  let splits = 0;
  for (let pass = 0; pass < 4; pass++) {
    const bnd = extractBoundary(Uint32Array.from(Ed), XdView());
    const touched = new Set<number>();
    let passSplits = 0;
    const seenEdge = new Set<string>();
    for (let f = 0; f < bnd.faces.length; f += 3) {
      for (let k = 0; k < 3; k++) {
        const a = bnd.faces[f + k], b = bnd.faces[f + ((k + 1) % 3)];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        if (seenEdge.has(key)) continue;
        seenEdge.add(key);
        if (onLine[a] || onLine[b] || grp[a] < 0 || grp[b] < 0 || grp[a] === grp[b]) continue;
        // nearest feature-line point to the segment midpoint
        const mx = (Xd[a * 3] + Xd[b * 3]) / 2, my = (Xd[a * 3 + 1] + Xd[b * 3 + 1]) / 2, mz = (Xd[a * 3 + 2] + Xd[b * 3 + 2]) / 2;
        near(segGrid, mx, my, mz, segs);
        let best = Infinity, px = 0, py = 0, pz = 0;
        for (const s of segs) {
          const ia = FE[s * 2] * 3, ib = FE[s * 2 + 1] * 3;
          const ux = SP[ib] - SP[ia], uy = SP[ib + 1] - SP[ia + 1], uz = SP[ib + 2] - SP[ia + 2];
          const L2 = ux * ux + uy * uy + uz * uz;
          let t = L2 > 0 ? ((mx - SP[ia]) * ux + (my - SP[ia + 1]) * uy + (mz - SP[ia + 2]) * uz) / L2 : 0;
          t = Math.max(0, Math.min(1, t));
          const qx = SP[ia] + t * ux, qy = SP[ia + 1] + t * uy, qz = SP[ia + 2] + t * uz;
          const d = Math.hypot(qx - mx, qy - my, qz - mz);
          if (d < best) { best = d; px = qx; py = qy; pz = qz; }
        }
        if (best > 0.6 * h) continue;
        const ring = (adj[a] ?? []).filter((e) => Ed[e * 4] === b || Ed[e * 4 + 1] === b || Ed[e * 4 + 2] === b || Ed[e * 4 + 3] === b);
        if (ring.length === 0 || ring.some((e) => touched.has(e))) continue;
        // try the split with the new node on the feature line
        const m = Xd.length / 3;
        Xd.push(px, py, pz);
        const created: number[][] = [];
        let ok = true;
        for (const e of ring) {
          const t = [Ed[e * 4], Ed[e * 4 + 1], Ed[e * 4 + 2], Ed[e * 4 + 3]];
          const v0 = vol(t[0], t[1], t[2], t[3]);
          const t1 = t.map((v) => (v === b ? m : v));
          const t2 = t.map((v) => (v === a ? m : v));
          const v1 = vol(t1[0], t1[1], t1[2], t1[3]);
          const v2 = vol(t2[0], t2[1], t2[2], t2[3]);
          if (v1 < 0.05 * v0 || v2 < 0.05 * v0 || v1 <= 1e-7 * h * h * h || v2 <= 1e-7 * h * h * h) { ok = false; break; }
          created.push(t1, t2);
        }
        if (!ok) { Xd.length -= 3; continue; }
        // commit: overwrite each ring tet with its first half, append the second halves
        for (let i = 0; i < ring.length; i++) {
          const e = ring[i];
          const [t1, t2] = [created[i * 2], created[i * 2 + 1]];
          for (let k2 = 0; k2 < 4; k2++) {
            const old = Ed[e * 4 + k2];
            if (old === b) { const l = adj[b]; l.splice(l.indexOf(e), 1); }
            Ed[e * 4 + k2] = t1[k2];
          }
          (adj[m] ??= []).push(e);
          const ne = Ed.length / 4;
          Ed.push(t2[0], t2[1], t2[2], t2[3]);
          for (const v of t2) (adj[v] ??= []).push(ne);
          // node a lost the second half (it is not in t2); remove ne from a's list if pushed
          touched.add(e); touched.add(ne);
        }
        grp[m] = -2; onLine[m] = 1;
        passSplits++;
      }
    }
    splits += passSplits;
    if (passSplits === 0) break;
  }
  const stats = { corners: corners.length, cornersSnapped, edgeCandidates: moves.length, edgeSnapped: edgeSnapped + splits };
  if (splits === 0) return { nodes: X, elements: E4, stats };
  return { nodes: Float64Array.from(Xd), elements: Uint32Array.from(Ed), stats };
}

export interface FeatureStats { corners: number; cornersSnapped: number; edgeCandidates: number; edgeSnapped: number }

function scaledJacobianOf(X: Float64Array, a: number, b: number, c: number, d: number): number {
  const j = 6 * tetVolume(X, a, b, c, d);
  const l = (p: number, q: number) => Math.hypot(X[q * 3] - X[p * 3], X[q * 3 + 1] - X[p * 3 + 1], X[q * 3 + 2] - X[p * 3 + 2]);
  const L0 = l(a, b), L1 = l(b, c), L2 = l(c, a), L3 = l(a, d), L4 = l(b, d), L5 = l(c, d);
  const lam = Math.max(L0 * L2 * L3, L0 * L1 * L4, L1 * L2 * L5, L3 * L4 * L5);
  return lam > 0 ? (j * Math.SQRT2) / lam : 0;
}
