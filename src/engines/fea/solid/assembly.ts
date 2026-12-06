/**
 * Multi-part (assembly) analysis support.
 *
 * Every part is prepared and meshed on its own (its own sharp-feature recovery, no shared
 * nodes), then the meshes are concatenated and touching faces are joined by bonded-contact
 * ties: each boundary node of one body that lies within the contact tolerance of an opposing
 * boundary face of another body is tied to the matching point of that face (node-to-surface
 * multi-point constraint), in both directions. The ties are enforced with a penalty:
 * structural  ½ k (u_s − Σ N_i u_i)²,  k = β E h;   thermal  ½ k (T_s − Σ N_i T_i)²,  k = β k_th h.
 *
 * References: Wriggers, "Computational Contact Mechanics", 2nd ed. (2006), §6.3 (node-to-
 * segment discretisation, penalty method); Zienkiewicz, Taylor & Zhu (2013) §9.4 (tied
 * constraints / multi-point constraints). Tier: Scientific; verified in
 * src/tests/fea-assembly.test.ts (bonded halves ≡ one body; composite wall in series).
 */

import { buildTriangleBvh, closestPoint, type ClosestHit } from './bvh';
import { computeQuality } from './quality';
import { meshSolid, type MeshOptions } from './tetMesher';
import type { AssemblyBody, FaceGroup, PreparedSurface, ProgressFn, TetMesh, TieSet } from './types';

/** One prepared surface for the whole assembly (for display and face picking). */
export function combinePrepared(parts: PreparedSurface[], names: string[]): PreparedSurface & { groupStart: number[]; partOfGroup: Int32Array } {
  let nV = 0, nT = 0, nG = 0, nF = 0;
  for (const p of parts) { nV += p.positions.length / 3; nT += p.indices.length / 3; nG += p.groups.length; nF += p.featureEdges.length; }
  const positions = new Float64Array(nV * 3);
  const indices = new Uint32Array(nT * 3);
  const triGroup = new Int32Array(nT);
  const featureEdges = new Uint32Array(nF);
  const groups: FaceGroup[] = [];
  const partOfGroup = new Int32Array(nG);
  const groupStart: number[] = [];
  let v0 = 0, t0 = 0, g0 = 0, f0 = 0;
  const d0 = parts[0].diagnostics;
  const bboxMin: [number, number, number] = [Infinity, Infinity, Infinity];
  const bboxMax: [number, number, number] = [-Infinity, -Infinity, -Infinity];
  let volume = 0, area = 0, inputTriangles = 0, weldedVertices = 0, tJ = 0;
  const warnings: string[] = [];
  parts.forEach((p, k) => {
    groupStart.push(g0);
    positions.set(p.positions, v0 * 3);
    for (let i = 0; i < p.indices.length; i++) indices[t0 * 3 + i] = p.indices[i] + v0;
    for (let i = 0; i < p.triGroup.length; i++) triGroup[t0 + i] = p.triGroup[i] + g0;
    for (let i = 0; i < p.featureEdges.length; i++) featureEdges[f0 + i] = p.featureEdges[i] + v0;
    for (const g of p.groups) { groups.push({ ...g, id: g.id + g0 }); partOfGroup[g.id + g0] = k; }
    const d = p.diagnostics;
    for (let a = 0; a < 3; a++) { bboxMin[a] = Math.min(bboxMin[a], d.bboxMin[a]); bboxMax[a] = Math.max(bboxMax[a], d.bboxMax[a]); }
    volume += d.volume; area += d.area; inputTriangles += d.inputTriangles; weldedVertices += d.weldedVertices; tJ += d.tJunctionEdges;
    for (const w of d.warnings) warnings.push(`${names[k] ?? `#${k + 1}`}: ${w}`);
    v0 += p.positions.length / 3; t0 += p.indices.length / 3; g0 += p.groups.length; f0 += p.featureEdges.length;
  });
  return {
    positions, indices, triGroup, groups, featureEdges, groupStart, partOfGroup,
    diagnostics: {
      ...d0, inputTriangles, weldedVertices, tJunctionEdges: tJ, volume, area, bboxMin, bboxMax,
      boundaryEdges: 0, nonManifoldEdges: 0, holesFilled: 0, openEdges: 0, flippedTriangles: 0, degenerateRemoved: 0,
      shells: parts.length, watertight: parts.every((p) => p.diagnostics.watertight), warnings,
    },
  };
}

export interface AssemblyMeshOptions extends MeshOptions {
  /** bonded-contact search distance (mm); default max(0.05 mm, 0.15 · element size) */
  contactTolerance?: number;
  /** false: no ties (parts float independently) */
  bonded?: boolean;
}

/** Mesh every part, concatenate, and detect bonded contacts. */
export function meshAssembly(parts: PreparedSurface[], names: string[], opts: AssemblyMeshOptions): TetMesh {
  if (parts.length === 0) throw new Error('The assembly has no parts.');
  const progress: ProgressFn = opts.onProgress ?? (() => {});
  const meshes: TetMesh[] = [];
  parts.forEach((p, k) => {
    try {
      meshes.push(meshSolid(p, {
        ...opts,
        maxElements: opts.maxElements ?? 400000,
        onProgress: (q) => progress({ ...q, fraction: (k + q.fraction) / parts.length, message: `${names[k] ?? k + 1} · ${q.message ?? ''}` }),
      }));
    } catch (e) {
      throw new Error(`${names[k] ?? `Part ${k + 1}`}: ${(e as Error).message}`);
    }
  });
  const npe = meshes[0].nodesPerElement;
  const npf = meshes[0].nodesPerFace;
  let nN = 0, nE = 0, nF = 0;
  for (const m of meshes) { nN += m.nodes.length / 3; nE += m.elements.length / npe; nF += m.boundaryFaceGroup.length; }
  const nodes = new Float64Array(nN * 3);
  const elements = new Uint32Array(nE * npe);
  const boundaryFaces = new Uint32Array(nF * npf);
  const boundaryFaceGroup = new Int32Array(nF);
  const boundaryFaceElement = new Uint32Array(nF);
  const elementBody = new Uint16Array(nE);
  const nodeBody = new Uint16Array(nN);
  const bodies: AssemblyBody[] = [];
  let n0 = 0, e0 = 0, f0 = 0, g0 = 0;
  meshes.forEach((m, k) => {
    const mn = m.nodes.length / 3, me = m.elements.length / npe, mf = m.boundaryFaceGroup.length;
    nodes.set(m.nodes, n0 * 3);
    for (let i = 0; i < m.elements.length; i++) elements[e0 * npe + i] = m.elements[i] + n0;
    for (let i = 0; i < m.boundaryFaces.length; i++) boundaryFaces[f0 * npf + i] = m.boundaryFaces[i] + n0;
    for (let i = 0; i < mf; i++) { boundaryFaceGroup[f0 + i] = m.boundaryFaceGroup[i] + g0; boundaryFaceElement[f0 + i] = m.boundaryFaceElement[i] + e0; }
    elementBody.fill(k, e0, e0 + me);
    nodeBody.fill(k, n0, n0 + mn);
    bodies.push({ name: names[k] ?? `Part ${k + 1}`, nodeStart: n0, nodeCount: mn, elementStart: e0, elementCount: me, groupStart: g0, groupCount: parts[k].groups.length, volume: m.quality.volume });
    n0 += mn; e0 += me; f0 += mf; g0 += parts[k].groups.length;
  });
  const quality = computeQuality(nodes, elements, npe as 4 | 10);
  const mesh: TetMesh = {
    type: meshes[0].type, nodes, elements, nodesPerElement: npe, boundaryFaces, nodesPerFace: npf,
    boundaryFaceGroup, boundaryFaceElement, elementSize: opts.elementSize,
    quality: { ...quality, poorElements: meshes.reduce((s, m) => s + m.quality.poorElements, 0) },
    elementBody, nodeBody, bodies,
  };
  if (opts.bonded !== false && meshes.length > 1) {
    progress({ phase: 'mesh', fraction: 0.99, message: 'contacts' });
    mesh.ties = detectBondedContacts(mesh, opts.contactTolerance ?? Math.max(0.05, 0.15 * opts.elementSize));
  }
  return mesh;
}

/**
 * Node-to-surface bonded contact between bodies: a boundary node of body A is tied to the
 * closest point of a boundary face of body B when the gap is ≤ tol and the outward normals
 * oppose each other (face-to-face contact). Both directions are tied.
 */
export function detectBondedContacts(mesh: TetMesh, tol: number): TieSet {
  const { nodes: X, boundaryFaces: F, nodesPerFace: npf, bodies, nodeBody } = mesh;
  const nB = bodies!.length;
  const nF = F.length / npf;
  // boundary faces per body (corner triangles) and per-node outward normals
  const faceBody = new Int32Array(nF);
  const nodeNormal = new Float64Array(X.length);
  for (let f = 0; f < nF; f++) {
    const a = F[f * npf], b = F[f * npf + 1], c = F[f * npf + 2];
    faceBody[f] = nodeBody![a];
    const ux = X[b * 3] - X[a * 3], uy = X[b * 3 + 1] - X[a * 3 + 1], uz = X[b * 3 + 2] - X[a * 3 + 2];
    const vx = X[c * 3] - X[a * 3], vy = X[c * 3 + 1] - X[a * 3 + 1], vz = X[c * 3 + 2] - X[a * 3 + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (let k = 0; k < npf; k++) { const n = F[f * npf + k]; nodeNormal[n * 3] += nx; nodeNormal[n * 3 + 1] += ny; nodeNormal[n * 3 + 2] += nz; }
  }
  const bbox = Array.from({ length: nB }, () => [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity]);
  const bodyFaces: number[][] = Array.from({ length: nB }, () => []);
  const bodyNodes: Set<number>[] = Array.from({ length: nB }, () => new Set<number>());
  for (let f = 0; f < nF; f++) {
    const b = faceBody[f];
    bodyFaces[b].push(f);
    for (let k = 0; k < npf; k++) {
      const n = F[f * npf + k];
      bodyNodes[b].add(n);
      for (let a = 0; a < 3; a++) { bbox[b][a] = Math.min(bbox[b][a], X[n * 3 + a]); bbox[b][a + 3] = Math.max(bbox[b][a + 3], X[n * 3 + a]); }
    }
  }
  const slave: number[] = [], master: number[] = [], weights: number[] = [];
  const contacts = new Map<string, number>();
  const hit: ClosestHit = { d2: 0, tri: -1, x: 0, y: 0, z: 0 };
  const stack = new Int32Array(512);
  const tmp = new Float64Array(3);
  for (let B = 0; B < nB; B++) {
    const faces = bodyFaces[B];
    if (!faces.length) continue;
    // BVH over the corner triangles of body B's boundary
    const tri = new Uint32Array(faces.length * 3);
    faces.forEach((f, i) => { tri[i * 3] = F[f * npf]; tri[i * 3 + 1] = F[f * npf + 1]; tri[i * 3 + 2] = F[f * npf + 2]; });
    const bvh = buildTriangleBvh(X, tri);
    for (let A = 0; A < nB; A++) {
      if (A === B) continue;
      const bA = bbox[A], bBx = bbox[B];
      if (bA[0] > bBx[3] + tol || bBx[0] > bA[3] + tol || bA[1] > bBx[4] + tol || bBx[1] > bA[4] + tol || bA[2] > bBx[5] + tol || bBx[2] > bA[5] + tol) continue;
      let count = 0;
      for (const s of bodyNodes[A]) {
        if (!closestPoint(bvh, X[s * 3], X[s * 3 + 1], X[s * 3 + 2], tol, hit, stack, tmp)) continue;
        const f = faces[hit.tri];
        const a = F[f * npf], b = F[f * npf + 1], c = F[f * npf + 2];
        // face normal of B against the node normal of A: they must oppose
        const ux = X[b * 3] - X[a * 3], uy = X[b * 3 + 1] - X[a * 3 + 1], uz = X[b * 3 + 2] - X[a * 3 + 2];
        const vx = X[c * 3] - X[a * 3], vy = X[c * 3 + 1] - X[a * 3 + 1], vz = X[c * 3 + 2] - X[a * 3 + 2];
        const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
        const sn = Math.hypot(nodeNormal[s * 3], nodeNormal[s * 3 + 1], nodeNormal[s * 3 + 2]) * Math.hypot(nx, ny, nz);
        if (!(sn > 0)) continue;
        const dot = (nodeNormal[s * 3] * nx + nodeNormal[s * 3 + 1] * ny + nodeNormal[s * 3 + 2] * nz) / sn;
        if (dot > -0.3) continue;
        // barycentric coordinates of the closest point on the corner triangle
        const [l1, l2, l3] = barycentric(X, a, b, c, hit.x, hit.y, hit.z);
        slave.push(s);
        for (let k = 0; k < npf; k++) master.push(F[f * npf + k]);
        if (npf === 3) weights.push(l1, l2, l3);
        else weights.push(l1 * (2 * l1 - 1), l2 * (2 * l2 - 1), l3 * (2 * l3 - 1), 4 * l1 * l2, 4 * l2 * l3, 4 * l3 * l1);
        count++;
      }
      if (count) {
        const key = A < B ? `${A},${B}` : `${B},${A}`;
        contacts.set(key, (contacts.get(key) ?? 0) + count);
      }
    }
  }
  return {
    count: slave.length, nodesPerFace: npf,
    slave: Uint32Array.from(slave), master: Uint32Array.from(master), weights: Float64Array.from(weights),
    tolerance: tol,
    contacts: [...contacts].map(([k, ties]) => { const [a, b] = k.split(',').map(Number); return { a, b, ties }; }),
  };
}

function barycentric(X: Float64Array, a: number, b: number, c: number, px: number, py: number, pz: number): [number, number, number] {
  const v0x = X[b * 3] - X[a * 3], v0y = X[b * 3 + 1] - X[a * 3 + 1], v0z = X[b * 3 + 2] - X[a * 3 + 2];
  const v1x = X[c * 3] - X[a * 3], v1y = X[c * 3 + 1] - X[a * 3 + 1], v1z = X[c * 3 + 2] - X[a * 3 + 2];
  const v2x = px - X[a * 3], v2y = py - X[a * 3 + 1], v2z = pz - X[a * 3 + 2];
  const d00 = v0x * v0x + v0y * v0y + v0z * v0z, d01 = v0x * v1x + v0y * v1y + v0z * v1z, d11 = v1x * v1x + v1y * v1y + v1z * v1z;
  const d20 = v2x * v0x + v2y * v0y + v2z * v0z, d21 = v2x * v1x + v2y * v1y + v2z * v1z;
  const den = d00 * d11 - d01 * d01 || 1;
  const v = (d11 * d20 - d01 * d21) / den;
  const w = (d00 * d21 - d01 * d20) / den;
  const cl = (x: number) => Math.max(0, Math.min(1, x));
  const l2 = cl(v), l3 = cl(w), l1 = cl(1 - l2 - l3);
  const s = l1 + l2 + l3 || 1;
  return [l1 / s, l2 / s, l3 / s];
}

/**
 * Node adjacency including the tie couplings (each tie couples its slave with every
 * master-face node), for the sparsity pattern.
 */
export function adjacencyWithTies(base: { ptr: Int32Array; adj: Int32Array }, n: number, ties?: TieSet): { ptr: Int32Array; adj: Int32Array } {
  if (!ties || ties.count === 0) return base;
  const extra: number[][] = Array.from({ length: n }, () => []);
  const npf = ties.nodesPerFace;
  for (let t = 0; t < ties.count; t++) {
    const s = ties.slave[t];
    for (let k = 0; k < npf; k++) {
      const m = ties.master[t * npf + k];
      extra[s].push(m); extra[m].push(s);
    }
  }
  const ptr = new Int32Array(n + 1);
  const lists: Int32Array[] = new Array(n);
  let total = 0;
  for (let i = 0; i < n; i++) {
    const set = new Set<number>();
    for (let k = base.ptr[i]; k < base.ptr[i + 1]; k++) set.add(base.adj[k]);
    for (const m of extra[i]) if (m !== i) set.add(m);
    lists[i] = Int32Array.from(set);
    total += lists[i].length;
    ptr[i + 1] = total;
  }
  const adj = new Int32Array(total);
  for (let i = 0; i < n; i++) adj.set(lists[i], ptr[i]);
  return { ptr, adj };
}
