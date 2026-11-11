/**
 * Mass properties of the whole assembly from the real part meshes and each part's material.
 *
 * Per closed mesh the signed tetrahedra (origin, a, b, c) give volume V = a·(b×c)/6, centroid
 * and the second moments ∫xᵢxⱼ dV = V/20·(Σ vₖᵢvₖⱼ + (Σ vₖᵢ)(Σ vₖⱼ)) (Eberly, "Polyhedral Mass
 * Properties"); inertia I = tr(C)·E − C. Parts combine by the parallel-axis theorem and the
 * principal moments are the eigenvalues of the 3×3 tensor (Jacobi rotations) —
 * Scientific Tier (exact for closed triangle meshes), regression-tested in
 * src/tests/assembly-data-tools.test.ts.
 *
 * Units: lengths mm, density g/cm³ (= 1e-6 kg/mm³), mass kg, inertia kg·mm² (and kg·m²).
 */
import * as THREE from 'three';
import type { DesignPart } from '../../designStore';
import { ENGINEERING_MATERIALS } from '../../materialsEngine';
import { resolvePartMaterial } from '../../partMaterial';
import { forEachTriangle, partWorldGeometry } from './partMesh';

export type V3 = [number, number, number];
type M3 = number[][];

export interface PartMass {
  id: string; name: string;
  volumeMm3: number; massKg: number; densityGcm3: number; materialName: string;
  cog: V3;
}

export interface AssemblyMass {
  parts: PartMass[];
  massKg: number;
  volumeMm3: number;
  /** centre of gravity, mm */
  cog: V3;
  /** inertia tensor about the centre of gravity, kg·mm² (row-major 3×3) */
  inertiaCog: M3;
  /** principal moments (ascending), kg·mm², and their axes (unit vectors) */
  principal: { moments: V3; axes: [V3, V3, V3] };
}

export function partDensity(part: DesignPart): { density: number; name: string } {
  const cat = part.materialId ? ENGINEERING_MATERIALS.find((m) => m.id === part.materialId) : undefined;
  if (cat) return { density: cat.density, name: cat.name };
  const r = resolvePartMaterial(part);
  return { density: r.density, name: r.designation };
}

interface Raw { volume: number; first: V3; second: M3 }

/** Volume, first moment and second moment tensor ∫xxᵀ dV of a closed mesh about the origin. */
export function meshMoments(g: THREE.BufferGeometry): Raw {
  let vol = 0;
  const first: V3 = [0, 0, 0];
  const C: M3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  forEachTriangle(g, (a, b, c) => {
    const v = a.dot(new THREE.Vector3().crossVectors(b, c)) / 6;
    vol += v;
    first[0] += (v * (a.x + b.x + c.x)) / 4; first[1] += (v * (a.y + b.y + c.y)) / 4; first[2] += (v * (a.z + b.z + c.z)) / 4;
    const P = [a.toArray(), b.toArray(), c.toArray()];
    const S = [a.x + b.x + c.x, a.y + b.y + c.y, a.z + b.z + c.z];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
      C[i][j] += (v / 20) * (P[0][i] * P[0][j] + P[1][i] * P[1][j] + P[2][i] * P[2][j] + S[i] * S[j]);
    }
  });
  return { volume: vol, first, second: C };
}

const eye = (): M3 => [[1, 0, 0], [0, 1, 0], [0, 0, 1]];

/** Eigen-decomposition of a symmetric 3×3 matrix by Jacobi rotations (ascending eigenvalues). */
export function principalMoments(I: M3): { moments: V3; axes: [V3, V3, V3] } {
  const A = I.map((r) => [...r]);
  const Vm = eye();
  for (let sweep = 0; sweep < 60; sweep++) {
    let off = 0;
    for (let i = 0; i < 3; i++) for (let j = i + 1; j < 3; j++) off += A[i][j] * A[i][j];
    if (off < 1e-24) break;
    for (let p = 0; p < 2; p++) for (let q = p + 1; q < 3; q++) {
      if (Math.abs(A[p][q]) < 1e-30) continue;
      const th = (A[q][q] - A[p][p]) / (2 * A[p][q]);
      const t = Math.sign(th || 1) / (Math.abs(th) + Math.sqrt(th * th + 1));
      const c = 1 / Math.sqrt(t * t + 1), s = t * c;
      for (let k = 0; k < 3; k++) { const kp = A[k][p], kq = A[k][q]; A[k][p] = c * kp - s * kq; A[k][q] = s * kp + c * kq; }
      for (let k = 0; k < 3; k++) { const pk = A[p][k], qk = A[q][k]; A[p][k] = c * pk - s * qk; A[q][k] = s * pk + c * qk; }
      for (let k = 0; k < 3; k++) { const kp = Vm[k][p], kq = Vm[k][q]; Vm[k][p] = c * kp - s * kq; Vm[k][q] = s * kp + c * kq; }
    }
  }
  const order = [0, 1, 2].sort((a, b) => A[a][a] - A[b][b]);
  const axis = (i: number): V3 => [Vm[0][i], Vm[1][i], Vm[2][i]];
  return { moments: [A[order[0]][order[0]], A[order[1]][order[1]], A[order[2]][order[2]]], axes: [axis(order[0]), axis(order[1]), axis(order[2])] };
}

/** Mass properties of a set of parts (hidden parts are skipped unless `includeHidden`). */
export function assemblyMassProperties(parts: DesignPart[], opts: { includeHidden?: boolean } = {}): AssemblyMass {
  const list: PartMass[] = [];
  let mass = 0, volume = 0;
  const m1: V3 = [0, 0, 0];
  const I0: M3 = [[0, 0, 0], [0, 0, 0], [0, 0, 0]];
  for (const p of parts) {
    if (p.visible === false && !opts.includeHidden) continue;
    const g = partWorldGeometry(p);
    if (!g) continue;
    const raw = meshMoments(g);
    const sign = raw.volume < 0 ? -1 : 1; // mirrored parts flip the winding
    const V = raw.volume * sign;
    if (V < 1e-9) continue;
    const { density, name } = partDensity(p);
    const rho = density * 1e-6; // kg/mm³
    const m = V * rho;
    const cog: V3 = [(raw.first[0] * sign) / V, (raw.first[1] * sign) / V, (raw.first[2] * sign) / V];
    const C = raw.second.map((r) => r.map((x) => x * sign * rho));
    const tr = C[0][0] + C[1][1] + C[2][2];
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) I0[i][j] += (i === j ? tr : 0) - C[i][j];
    mass += m; volume += V;
    for (let i = 0; i < 3; i++) m1[i] += m * cog[i];
    list.push({ id: p.id, name: p.name, volumeMm3: V, massKg: m, densityGcm3: density, materialName: name, cog });
  }
  const cog: V3 = mass > 0 ? [m1[0] / mass, m1[1] / mass, m1[2] / mass] : [0, 0, 0];
  const d2 = cog[0] ** 2 + cog[1] ** 2 + cog[2] ** 2;
  const Ic: M3 = I0.map((r, i) => r.map((x, j) => x - mass * ((i === j ? d2 : 0) - cog[i] * cog[j])));
  return { parts: list, massKg: mass, volumeMm3: volume, cog, inertiaCog: Ic, principal: principalMoments(Ic) };
}
