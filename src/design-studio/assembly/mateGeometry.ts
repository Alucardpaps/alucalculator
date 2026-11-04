/**
 * Assembly mate geometry: part poses, live (world-space) mate features and picking of planar /
 * cylindrical faces directly on any part mesh.
 *
 * Picked features are stored in the part's own frame (`frame: 'local'`) so a mate keeps
 * following the part after it moves — the same way SolidWorks / Inventor mates reference
 * model faces, not world positions.
 *
 * Methodology:
 *  - Face picking: region growing over edge-adjacent triangles; cylinder axis = eigenvector of
 *    the smallest eigenvalue of Σ aᵢ·nᵢnᵢᵀ (normals of a cylinder are perpendicular to its axis),
 *    radius / centre by the algebraic (Kåsa) circle fit — Scientific Tier (least-squares
 *    primitive fitting, Kåsa 1976), regression-tested in src/tests/assembly-mates-motion.test.ts.
 */
import * as THREE from 'three';
import type { DesignPart } from '../designStore';
import type { MateFeature, Point3D, HoleAxisFeature, PlanarFaceFeature, SlotChannelFeature } from './mateTypes';
import { extractPartFeatures } from './featureExtractor';

export const toV = (p: Point3D) => new THREE.Vector3(p.x, p.y, p.z);
export const toP = (v: THREE.Vector3): Point3D => ({ x: v.x, y: v.y, z: v.z });

// ───────────────────────────── poses ─────────────────────────────

/** Part orientation (Euler XYZ in degrees, the same convention the viewport renders with). */
export function partQuat(part: DesignPart): THREE.Quaternion {
  const r = part.rotation || { x: 0, y: 0, z: 0 };
  const d = Math.PI / 180;
  return new THREE.Quaternion().setFromEuler(new THREE.Euler((r.x || 0) * d, (r.y || 0) * d, (r.z || 0) * d, 'XYZ'));
}

export function setPartQuat(part: DesignPart, q: THREE.Quaternion): void {
  const e = new THREE.Euler().setFromQuaternion(q.clone().normalize(), 'XYZ');
  const k = 180 / Math.PI;
  const round = (v: number) => Math.round(v * k * 1e4) / 1e4;
  part.rotation = { x: round(e.x), y: round(e.y), z: round(e.z) };
}

const scaleOf = (part: DesignPart) => new THREE.Vector3(part.scale?.x || 1, part.scale?.y || 1, part.scale?.z || 1);

/** Part-local point (mm) → world (mm). */
export function partPointToWorld(part: DesignPart, p: Point3D): THREE.Vector3 {
  const pos = part.position || { x: 0, y: 0, z: 0 };
  return toV(p).multiply(scaleOf(part)).applyQuaternion(partQuat(part)).add(new THREE.Vector3(pos.x, pos.y, pos.z));
}

/** Part-local direction → world unit direction (normals transform with the inverse scale). */
export function partDirToWorld(part: DesignPart, d: Point3D, isNormal = false): THREE.Vector3 {
  const s = scaleOf(part);
  const v = toV(d);
  if (isNormal) v.divide(s); else v.multiply(s);
  return v.applyQuaternion(partQuat(part)).normalize();
}

/** World direction → part-local unit direction (rotation only). */
export function worldDirToPart(part: DesignPart, d: THREE.Vector3): THREE.Vector3 {
  return d.clone().applyQuaternion(partQuat(part).invert()).normalize();
}

/** Rotates a part rigidly by `q` about the world point `pivot`. */
export function rotatePartAbout(part: DesignPart, q: THREE.Quaternion, pivot: THREE.Vector3): void {
  const pos = new THREE.Vector3(part.position.x, part.position.y, part.position.z);
  const np = pos.sub(pivot).applyQuaternion(q).add(pivot);
  part.position = { x: np.x, y: np.y, z: np.z };
  setPartQuat(part, q.clone().multiply(partQuat(part)));
}

/** Signed angle (rad) from a to b about `axis` (both projected onto the plane ⊥ axis). */
export function twistAngle(axis: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3): number {
  const k = axis.clone().normalize();
  const pa = a.clone().addScaledVector(k, -a.dot(k));
  const pb = b.clone().addScaledVector(k, -b.dot(k));
  if (pa.lengthSq() < 1e-12 || pb.lengthSq() < 1e-12) return 0;
  return Math.atan2(k.dot(new THREE.Vector3().crossVectors(pa, pb)), pa.dot(pb));
}

/** Any unit vector perpendicular to `v`. */
export function perpendicularTo(v: THREE.Vector3): THREE.Vector3 {
  const a = Math.abs(v.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  return new THREE.Vector3().crossVectors(v, a).normalize();
}

// ───────────────────────────── live features ─────────────────────────────

/**
 * World-space version of a mate feature for the part's current pose. Local (picked) features
 * are transformed; catalogue features are re-extracted by id, falling back to the stored copy.
 */
export function liveFeature(part: DesignPart, feat: MateFeature): MateFeature {
  if (feat.frame === 'local') {
    if (feat.kind === 'hole-axis') {
      return { ...feat, frame: undefined, center: toP(partPointToWorld(part, feat.center)), axis: toP(partDirToWorld(part, feat.axis)) };
    }
    if (feat.kind === 'planar-face') {
      return { ...feat, frame: undefined, origin: toP(partPointToWorld(part, feat.origin)), normal: toP(partDirToWorld(part, feat.normal, true)) };
    }
    return {
      ...feat, frame: undefined,
      center: toP(partPointToWorld(part, feat.center)),
      direction: toP(partDirToWorld(part, feat.direction)),
      normal: toP(partDirToWorld(part, feat.normal, true)),
    };
  }
  return extractPartFeatures(part, true).find((f) => f.id === feat.id) || feat;
}

// ───────────────────────────── mesh picking ─────────────────────────────

/** Eigen-decomposition of a symmetric 3×3 matrix (Jacobi). Returns eigenvalues ascending with vectors. */
function symEigen(m: number[][]): { values: number[]; vectors: THREE.Vector3[] } {
  const a = m.map((r) => [...r]);
  const v = [[1, 0, 0], [0, 1, 0], [0, 0, 1]];
  for (let sweep = 0; sweep < 50; sweep++) {
    let off = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) off += a[i][j] * a[i][j];
    if (off < 1e-20) break;
    for (let p = 0; p < 3; p++) {
      for (let q = p + 1; q < 3; q++) {
        if (Math.abs(a[p][q]) < 1e-30) continue;
        const theta = (a[q][q] - a[p][p]) / (2 * a[p][q]);
        const t = Math.sign(theta || 1) / (Math.abs(theta) + Math.sqrt(theta * theta + 1));
        const c = 1 / Math.sqrt(t * t + 1), s = t * c;
        for (let k = 0; k < 3; k++) {
          const akp = a[k][p], akq = a[k][q];
          a[k][p] = c * akp - s * akq; a[k][q] = s * akp + c * akq;
        }
        for (let k = 0; k < 3; k++) {
          const apk = a[p][k], aqk = a[q][k];
          a[p][k] = c * apk - s * aqk; a[q][k] = s * apk + c * aqk;
        }
        for (let k = 0; k < 3; k++) {
          const vkp = v[k][p], vkq = v[k][q];
          v[k][p] = c * vkp - s * vkq; v[k][q] = s * vkp + c * vkq;
        }
      }
    }
  }
  const idx = [0, 1, 2].sort((i, j) => a[i][i] - a[j][j]);
  return { values: idx.map((i) => a[i][i]), vectors: idx.map((i) => new THREE.Vector3(v[0][i], v[1][i], v[2][i]).normalize()) };
}

interface TriMesh {
  tri: (i: number) => [number, number, number];
  pos: THREE.Vector3[];
  normals: THREE.Vector3[];
  areas: number[];
  neighbours: (i: number) => number[];
}

const meshCache = new WeakMap<THREE.BufferGeometry, TriMesh>();

function triMesh(g: THREE.BufferGeometry): TriMesh {
  const hit = meshCache.get(g);
  if (hit) return hit;
  const P = g.getAttribute('position');
  const index = g.getIndex();
  const nTri = (index ? index.count : P.count) / 3;
  const raw = (k: number) => (index ? index.getX(k) : k);
  // weld coincident vertices so triangles of split-normal meshes still share edges
  const size = new THREE.Box3().setFromBufferAttribute(P as THREE.BufferAttribute).getSize(new THREE.Vector3()).length() || 1;
  const q = size * 1e-6;
  const weld = new Map<string, number>();
  const pos: THREE.Vector3[] = [];
  const vid: number[] = new Array(P.count);
  for (let i = 0; i < P.count; i++) {
    const x = P.getX(i), y = P.getY(i), z = P.getZ(i);
    const key = `${Math.round(x / q)},${Math.round(y / q)},${Math.round(z / q)}`;
    let id = weld.get(key);
    if (id === undefined) { id = pos.length; pos.push(new THREE.Vector3(x, y, z)); weld.set(key, id); }
    vid[i] = id;
  }
  const tris: [number, number, number][] = [];
  const normals: THREE.Vector3[] = [];
  const areas: number[] = [];
  const edges = new Map<string, number[]>();
  for (let t = 0; t < nTri; t++) {
    const tr: [number, number, number] = [vid[raw(3 * t)], vid[raw(3 * t + 1)], vid[raw(3 * t + 2)]];
    tris.push(tr);
    const n = new THREE.Vector3().subVectors(pos[tr[1]], pos[tr[0]]).cross(new THREE.Vector3().subVectors(pos[tr[2]], pos[tr[0]]));
    const l = n.length();
    areas.push(l / 2);
    normals.push(l > 0 ? n.divideScalar(l) : n);
    for (let k = 0; k < 3; k++) {
      const a = tr[k], b = tr[(k + 1) % 3];
      const key = a < b ? `${a}|${b}` : `${b}|${a}`;
      const list = edges.get(key);
      if (list) list.push(t); else edges.set(key, [t]);
    }
  }
  const m: TriMesh = {
    tri: (i) => tris[i],
    pos, normals, areas,
    neighbours: (i) => {
      const out: number[] = [];
      const tr = tris[i];
      for (let k = 0; k < 3; k++) {
        const a = tr[k], b = tr[(k + 1) % 3];
        for (const o of edges.get(a < b ? `${a}|${b}` : `${b}|${a}`) || []) if (o !== i) out.push(o);
      }
      return out;
    },
  };
  meshCache.set(g, m);
  return m;
}

function grow(m: TriMesh, seed: number, accept: (from: number, to: number) => boolean, limit: number): number[] {
  const seen = new Set([seed]);
  const queue = [seed];
  while (queue.length && seen.size < limit) {
    const t = queue.shift()!;
    for (const o of m.neighbours(t)) {
      if (seen.has(o) || m.areas[o] <= 0 || !accept(t, o)) continue;
      seen.add(o);
      queue.push(o);
    }
  }
  return [...seen];
}

const r3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * Classifies the face under the cursor from the mesh itself: a planar face (point + outward
 * normal) or a cylindrical face — shaft, bore or hole (axis + radius). Coordinates are returned
 * in the part's local frame in mm (`unitToMm` converts mesh units, the viewport draws in cm).
 */
export function detectMeshFeature(
  geometry: THREE.BufferGeometry,
  faceIndex: number,
  partId: string,
  unitToMm = 10,
): MateFeature | null {
  const m = triMesh(geometry);
  if (faceIndex < 0 || faceIndex >= m.areas.length || m.areas[faceIndex] <= 0) return null;
  const n0 = m.normals[faceIndex];
  const p0 = m.pos[m.tri(faceIndex)[0]];

  // smooth neighbourhood: adjacent triangles bend < 25° → candidate curved face
  const cosSmooth = Math.cos((25 * Math.PI) / 180);
  const smooth = grow(m, faceIndex, (a, b) => m.normals[a].dot(m.normals[b]) > cosSmooth, 6000);
  const M = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  let spread = 1;
  for (const t of smooth) {
    const n = m.normals[t], a = m.areas[t];
    const arr = [n.x, n.y, n.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) M[i][j] += a * arr[i] * arr[j];
    spread = Math.min(spread, n.dot(n0));
  }

  if (smooth.length >= 6 && spread < Math.cos((10 * Math.PI) / 180)) {
    const { values, vectors } = symEigen(M);
    const axis = vectors[0];
    const total = values[0] + values[1] + values[2] || 1;
    if (values[0] / total < 0.02 && Math.abs(n0.dot(axis)) < 0.2) {
      // keep only the triangles of the cylinder (normals ⊥ axis)
      const cyl = smooth.filter((t) => Math.abs(m.normals[t].dot(axis)) < 0.2);
      const u = perpendicularTo(axis), w = new THREE.Vector3().crossVectors(axis, u);
      const verts = new Set<number>();
      for (const t of cyl) for (const v of m.tri(t)) verts.add(v);
      // Kåsa fit: x² + y² + D·x + E·y + F = 0
      let sxx = 0, sxy = 0, syy = 0, sx = 0, sy = 0, sxz = 0, syz = 0, sz = 0, n = 0;
      let hMin = Infinity, hMax = -Infinity;
      for (const v of verts) {
        const p = m.pos[v];
        const x = p.dot(u), y = p.dot(w), z = x * x + y * y, h = p.dot(axis);
        sxx += x * x; sxy += x * y; syy += y * y; sx += x; sy += y; sxz += x * z; syz += y * z; sz += z; n++;
        hMin = Math.min(hMin, h); hMax = Math.max(hMax, h);
      }
      const A = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]];
      const b = [-sxz, -syz, -sz];
      const sol = solve3(A, b);
      if (sol) {
        const cx = -sol[0] / 2, cy = -sol[1] / 2;
        const r = Math.sqrt(Math.max(0, cx * cx + cy * cy - sol[2]));
        if (r > 0) {
          const c = u.clone().multiplyScalar(cx).addScaledVector(w, cy).addScaledVector(axis, (hMin + hMax) / 2).multiplyScalar(unitToMm);
          // point the axis along the outward normal side convention: keep it canonical (largest component positive)
          const ax = axis.clone();
          const big = Math.abs(ax.x) >= Math.abs(ax.y) && Math.abs(ax.x) >= Math.abs(ax.z) ? ax.x : Math.abs(ax.y) >= Math.abs(ax.z) ? ax.y : ax.z;
          if (big < 0) ax.negate();
          const rad = r * unitToMm;
          const f: HoleAxisFeature = {
            kind: 'hole-axis',
            id: `${partId}-pick-axis-${r3(c.x)}_${r3(c.y)}_${r3(c.z)}_${r3(ax.x)}_${r3(ax.y)}_${r3(ax.z)}_${r3(rad)}`,
            name: `Silindir / delik Ø${(2 * rad).toFixed(1)}`,
            center: toP(c), axis: toP(ax), radius: rad, depth: (hMax - hMin) * unitToMm, frame: 'local',
          };
          return f;
        }
      }
    }
  }

  // planar face: coplanar, same-normal neighbourhood
  const cosFlat = Math.cos((0.5 * Math.PI) / 180);
  const tolPlane = 1e-4 * (geometry.boundingSphere?.radius || 100);
  const flat = grow(m, faceIndex, (_, b) => m.normals[b].dot(n0) > cosFlat && Math.abs(n0.dot(m.pos[m.tri(b)[0]]) - n0.dot(p0)) < Math.max(tolPlane, 1e-4), 20000);
  const c = new THREE.Vector3();
  let area = 0;
  for (const t of flat) {
    const [a, b2, d] = m.tri(t);
    c.addScaledVector(new THREE.Vector3().add(m.pos[a]).add(m.pos[b2]).add(m.pos[d]).divideScalar(3), m.areas[t]);
    area += m.areas[t];
  }
  c.divideScalar(area || 1).multiplyScalar(unitToMm);
  const nn = n0.clone();
  const f: PlanarFaceFeature = {
    kind: 'planar-face',
    id: `${partId}-pick-face-${r3(nn.x)}_${r3(nn.y)}_${r3(nn.z)}_${r3(nn.dot(c))}`,
    name: `Düzlem yüzey (${nn.x.toFixed(2)}, ${nn.y.toFixed(2)}, ${nn.z.toFixed(2)})`,
    origin: toP(c), normal: toP(nn), frame: 'local',
  };
  return f;
}

function solve3(A: number[][], b: number[]): number[] | null {
  const M = A.map((r, i) => [...r, b[i]]);
  for (let c = 0; c < 3; c++) {
    let p = c;
    for (let r = c + 1; r < 3; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-14) return null;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < 3; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      for (let j = c; j < 4; j++) M[r][j] -= k * M[c][j];
    }
  }
  return [M[0][3] / M[0][0], M[1][3] / M[1][1], M[2][3] / M[2][2]];
}

/**
 * Prefers a catalogue feature (named hole, T-slot face, …) when the picked geometry is the same
 * plane / axis; otherwise keeps the picked local feature. Both are compared in part-local mm.
 */
export function matchCatalogueFeature(part: DesignPart, picked: MateFeature): MateFeature {
  const local = extractPartFeatures(part, false);
  const world = extractPartFeatures(part, true);
  for (const f of local) {
    if (picked.kind === 'planar-face' && f.kind === 'planar-face') {
      const same = toV(f.normal).normalize().dot(toV(picked.normal)) > 0.999 && Math.abs(toV(picked.normal).dot(toV(f.origin).sub(toV(picked.origin)))) < 0.5;
      if (same) return world.find((w) => w.id === f.id) || picked;
    }
    if (picked.kind === 'hole-axis' && f.kind === 'hole-axis') {
      const a = toV(f.axis).normalize(), b = toV(picked.axis);
      const d = toV(picked.center).sub(toV(f.center));
      const off = d.addScaledVector(a, -d.dot(a)).length();
      if (Math.abs(a.dot(b)) > 0.999 && off < 0.5 && Math.abs(f.radius - picked.radius) < 0.5) return world.find((w) => w.id === f.id) || picked;
    }
  }
  return picked;
}

export type { SlotChannelFeature };

// ───────────────────────────── selection highlight ─────────────────────────────

/** World-space (catalogue) feature → the part's own frame, so it can be matched against the mesh. */
export function featureToLocal(part: DesignPart, feat: MateFeature): MateFeature {
  if (feat.frame === 'local') return feat;
  const pos = part.position || { x: 0, y: 0, z: 0 };
  const qi = partQuat(part).invert();
  const s = scaleOf(part);
  const pt = (p: Point3D) => toP(toV(p).sub(new THREE.Vector3(pos.x, pos.y, pos.z)).applyQuaternion(qi).divide(s));
  const dir = (d: Point3D) => toP(worldDirToPart(part, toV(d)));
  if (feat.kind === 'hole-axis') return { ...feat, frame: 'local', center: pt(feat.center), axis: dir(feat.axis) };
  if (feat.kind === 'planar-face') return { ...feat, frame: 'local', origin: pt(feat.origin), normal: dir(feat.normal) };
  return { ...feat, frame: 'local', center: pt(feat.center), direction: dir(feat.direction), normal: dir(feat.normal) };
}

export interface FeatureRegion {
  /** Triangle soup of the selected face, mesh-local units. */
  fill: Float32Array;
  /** Boundary edges of that face as line-segment pairs, mesh-local units. */
  edges: Float32Array;
}

const regionCache = new WeakMap<THREE.BufferGeometry, Map<string, FeatureRegion | null>>();

/**
 * The mesh triangles that make up a mate feature (local frame, mm) — used to light up exactly the
 * picked face and its outline. Grown from the picked triangle when it belongs to the feature,
 * otherwise every triangle on the feature's plane / cylinder.
 */
export function featureRegion(geometry: THREE.BufferGeometry, feat: MateFeature, seed: number | null, unitToMm = 10): FeatureRegion | null {
  if (feat.frame !== 'local' || feat.kind === 'slot-channel') return null;
  const key = `${feat.id}|${seed ?? -1}|${feat.kind === 'planar-face' ? `${r3(feat.normal.x)},${r3(feat.normal.y)},${r3(feat.normal.z)},${r3(feat.origin.x)},${r3(feat.origin.y)},${r3(feat.origin.z)}` : `${r3(feat.center.x)},${r3(feat.center.y)},${r3(feat.center.z)},${r3(feat.radius)}`}`;
  let byGeo = regionCache.get(geometry);
  if (!byGeo) { byGeo = new Map(); regionCache.set(geometry, byGeo); }
  if (byGeo.has(key)) return byGeo.get(key)!;

  const m = triMesh(geometry);
  const nTri = m.areas.length;
  const centroid = (t: number) => {
    const [a, b, c] = m.tri(t);
    return new THREE.Vector3().add(m.pos[a]).add(m.pos[b]).add(m.pos[c]).divideScalar(3);
  };
  let accept: (t: number) => boolean;
  if (feat.kind === 'planar-face') {
    const n = toV(feat.normal).normalize();
    const d = n.dot(toV(feat.origin).divideScalar(unitToMm));
    const tol = Math.max(1e-3, 2e-3 * (geometry.boundingSphere?.radius || 10));
    accept = (t) => m.areas[t] > 0 && m.normals[t].dot(n) > 0.999 && Math.abs(n.dot(centroid(t)) - d) < tol;
  } else {
    const ax = toV(feat.axis).normalize();
    const c = toV(feat.center).divideScalar(unitToMm);
    const r = feat.radius / unitToMm;
    const half = feat.depth ? feat.depth / unitToMm / 2 + 1e-3 : Infinity;
    accept = (t) => {
      if (m.areas[t] <= 0 || Math.abs(m.normals[t].dot(ax)) > 0.25) return false;
      const v = centroid(t).sub(c);
      const h = v.dot(ax);
      if (Math.abs(h) > half) return false;
      const radial = v.addScaledVector(ax, -h).length();
      return Math.abs(radial - r) < Math.max(0.1 * r, 1e-3);
    };
  }

  let tris: number[];
  if (seed !== null && seed >= 0 && seed < nTri && accept(seed)) {
    tris = grow(m, seed, (_, b) => accept(b), 20000);
  } else {
    tris = [];
    for (let t = 0; t < nTri; t++) if (accept(t)) tris.push(t);
  }
  if (!tris.length) { byGeo.set(key, null); return null; }

  const fill = new Float32Array(tris.length * 9);
  const edgeCount = new Map<string, [number, number, number]>();
  tris.forEach((t, i) => {
    const tr = m.tri(t);
    for (let k = 0; k < 3; k++) {
      const p = m.pos[tr[k]];
      fill.set([p.x, p.y, p.z], i * 9 + k * 3);
      const a = tr[k], b = tr[(k + 1) % 3];
      const ek = a < b ? `${a}|${b}` : `${b}|${a}`;
      const e = edgeCount.get(ek);
      if (e) e[2]++; else edgeCount.set(ek, [a, b, 1]);
    }
  });
  const seg: number[] = [];
  for (const [a, b, n] of edgeCount.values()) {
    if (n !== 1) continue;
    seg.push(m.pos[a].x, m.pos[a].y, m.pos[a].z, m.pos[b].x, m.pos[b].y, m.pos[b].z);
  }
  const region = { fill, edges: new Float32Array(seg) };
  byGeo.set(key, region);
  return region;
}

/**
 * True when a click on a planar face sits on the rim of an open hole of that face: just outside
 * the hole radius, and with no material inside the circle (a pitch circle or shaft outline is
 * not a hole — clicking a gear's face must give the face, not the gear axis).
 */
export function atHoleRim(point: THREE.Vector3, face: THREE.Face, mesh: THREE.Mesh, hole: HoleAxisFeature): boolean {
  const n = face.normal.clone().transformDirection(mesh.matrixWorld);
  const axis = new THREE.Vector3(hole.axis.x, hole.axis.y, hole.axis.z).normalize();
  if (Math.abs(axis.dot(n)) < 0.95) return false;
  const c = new THREE.Vector3(hole.center.x, hole.center.y, hole.center.z).divideScalar(10); // mm → scene cm
  const r = hole.radius / 10;
  const v = point.clone().sub(c);
  const inPlane = v.clone().addScaledVector(n, -v.dot(n));
  const d = inPlane.length();
  if (d < r * 0.97 || d > r + Math.max(0.2, 0.3 * r)) return false;
  // probe inside the circle: material there means this circle is not an opening
  const u = d > 1e-6 ? inPlane.divideScalar(d) : new THREE.Vector3(1, 0, 0);
  const probe = c.clone().addScaledVector(n, v.dot(n)).addScaledVector(u, r * 0.85);
  const ray = new THREE.Raycaster(probe.clone().addScaledVector(n, 0.05), n.clone().negate(), 0, 0.1);
  return ray.intersectObject(mesh, false).length === 0;
}
