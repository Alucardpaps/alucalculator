/**
 * Part Studio inspection: mass properties of closed triangle meshes and measurements
 * between picked references.
 *
 * Methodology:
 *  - Mass properties: exact polyhedral integrals of 1, x, y, z, x², y², z², xy, yz, zx over
 *    a closed, outward-wound mesh by the divergence theorem (Eberly, "Polyhedral Mass
 *    Properties (Revisited)", 2002, after Mirtich, J. Graphics Tools 1(2), 1996) —
 *    Scientific Tier, regression-tested in src/tests/part-bodies-inspect.test.ts
 *    (box and cylinder against closed forms).
 *  - Measurements: analytic distances between points, lines, planes and circles.
 */
import * as THREE from 'three';
import type { RefEntity, V3 } from './refGeometry';

export interface MassProps {
  /** mm³ */
  volume: number;
  /** mm² */
  area: number;
  /** centre of gravity, mm */
  cg: V3;
  /** inertia tensor about the CG for unit density, mm⁵ (multiply by ρ for mass inertia) */
  inertia: { xx: number; yy: number; zz: number; xy: number; yz: number; xz: number };
}

export function massProperties(geoms: THREE.BufferGeometry[]): MassProps {
  const I = new Array(10).fill(0);
  let area = 0;
  const p0 = new THREE.Vector3(), p1 = new THREE.Vector3(), p2 = new THREE.Vector3();
  const sub = (w0: number, w1: number, w2: number) => {
    const t0 = w0 + w1, f1 = t0 + w2, t1 = w0 * w0, t2 = t1 + w1 * t0, f2 = t2 + w2 * f1, f3 = w0 * t1 + w1 * t2 + w2 * f2;
    return { f1, f2, f3, g0: f2 + w0 * (f1 + w0), g1: f2 + w1 * (f1 + w1), g2: f2 + w2 * (f1 + w2) };
  };
  for (const g0 of geoms) {
    const g = g0.index ? g0.toNonIndexed() : g0;
    const pos = g.getAttribute('position');
    for (let i = 0; i < pos.count; i += 3) {
      p0.fromBufferAttribute(pos, i); p1.fromBufferAttribute(pos, i + 1); p2.fromBufferAttribute(pos, i + 2);
      const d = new THREE.Vector3().subVectors(p1, p0).cross(new THREE.Vector3().subVectors(p2, p0));
      area += d.length() / 2;
      const x = sub(p0.x, p1.x, p2.x), y = sub(p0.y, p1.y, p2.y), z = sub(p0.z, p1.z, p2.z);
      I[0] += d.x * x.f1;
      I[1] += d.x * x.f2; I[2] += d.y * y.f2; I[3] += d.z * z.f2;
      I[4] += d.x * x.f3; I[5] += d.y * y.f3; I[6] += d.z * z.f3;
      I[7] += d.x * (p0.y * x.g0 + p1.y * x.g1 + p2.y * x.g2);
      I[8] += d.y * (p0.z * y.g0 + p1.z * y.g1 + p2.z * y.g2);
      I[9] += d.z * (p0.x * z.g0 + p1.x * z.g1 + p2.x * z.g2);
    }
  }
  const k = [1 / 6, 1 / 24, 1 / 24, 1 / 24, 1 / 60, 1 / 60, 1 / 60, 1 / 120, 1 / 120, 1 / 120];
  for (let i = 0; i < 10; i++) I[i] *= k[i];
  const V = I[0];
  if (!(Math.abs(V) > 1e-12)) return { volume: 0, area, cg: [0, 0, 0], inertia: { xx: 0, yy: 0, zz: 0, xy: 0, yz: 0, xz: 0 } };
  const cx = I[1] / V, cy = I[2] / V, cz = I[3] / V;
  return {
    volume: V,
    area,
    cg: [cx, cy, cz],
    inertia: {
      xx: I[5] + I[6] - V * (cy * cy + cz * cz),
      yy: I[4] + I[6] - V * (cz * cz + cx * cx),
      zz: I[4] + I[5] - V * (cx * cx + cy * cy),
      xy: -(I[7] - V * cx * cy),
      yz: -(I[8] - V * cy * cz),
      xz: -(I[9] - V * cz * cx),
    },
  };
}

/** Principal moments (eigenvalues of the symmetric inertia tensor), ascending. */
export function principalMoments(t: MassProps['inertia']): [number, number, number] {
  // Smith's closed form for a symmetric 3×3 matrix (Comm. ACM 4(4), 1961)
  const a = [[t.xx, t.xy, t.xz], [t.xy, t.yy, t.yz], [t.xz, t.yz, t.zz]];
  const p1 = t.xy ** 2 + t.xz ** 2 + t.yz ** 2;
  if (p1 < 1e-18 * (Math.abs(t.xx) + Math.abs(t.yy) + Math.abs(t.zz) + 1)) return [t.xx, t.yy, t.zz].sort((x, y) => x - y) as [number, number, number];
  const q = (t.xx + t.yy + t.zz) / 3;
  const p2 = (t.xx - q) ** 2 + (t.yy - q) ** 2 + (t.zz - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  const B = a.map((r, i) => r.map((v, j) => (v - (i === j ? q : 0)) / p));
  const detB = B[0][0] * (B[1][1] * B[2][2] - B[1][2] * B[2][1]) - B[0][1] * (B[1][0] * B[2][2] - B[1][2] * B[2][0]) + B[0][2] * (B[1][0] * B[2][1] - B[1][1] * B[2][0]);
  const r = Math.max(-1, Math.min(1, detB / 2));
  const phi = Math.acos(r) / 3;
  const e1 = q + 2 * p * Math.cos(phi), e3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  return [e3, 3 * q - e1 - e3, e1].sort((x, y) => x - y) as [number, number, number];
}

// ───────────────────────────── measure ─────────────────────────────

export interface Measurement { label: { tr: string; en: string }; value: number; unit: 'mm' | 'mm²' | '°' }

const v = (a: V3) => new THREE.Vector3(a[0], a[1], a[2]);

/** What a single picked reference measures (edge length, circle Ø, face area …). */
export function measureOne(e: RefEntity, glow: number[]): Measurement[] {
  if (e.kind === 'line' && e.a && e.b) return [{ label: { tr: 'Kenar boyu', en: 'Edge length' }, value: v(e.a).distanceTo(v(e.b)), unit: 'mm' }];
  if (e.kind === 'curve') {
    const P = e.pts.map(v);
    let L = 0;
    for (let i = 0; i < (e.closed ? P.length : P.length - 1); i++) L += P[i].distanceTo(P[(i + 1) % P.length]);
    return [{ label: { tr: 'Eğri boyu', en: 'Curve length' }, value: L, unit: 'mm' }];
  }
  if (e.kind === 'circle') return [
    { label: { tr: 'Çap Ø', en: 'Diameter Ø' }, value: 2 * e.r, unit: 'mm' },
    { label: { tr: 'Çevre', en: 'Circumference' }, value: 2 * Math.PI * e.r, unit: 'mm' },
  ];
  if (e.kind === 'cylinder') return [{ label: { tr: 'Silindir Ø', en: 'Cylinder Ø' }, value: 2 * e.r, unit: 'mm' }, ...faceArea(glow)];
  if (e.kind === 'plane') return faceArea(glow);
  return [];
}

function faceArea(glow: number[]): Measurement[] {
  if (glow.length < 9) return [];
  let A = 0;
  for (let i = 0; i + 8 < glow.length; i += 9) {
    const a = new THREE.Vector3(glow[i], glow[i + 1], glow[i + 2]), b = new THREE.Vector3(glow[i + 3], glow[i + 4], glow[i + 5]), c = new THREE.Vector3(glow[i + 6], glow[i + 7], glow[i + 8]);
    A += new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a)).length() / 2;
  }
  return [{ label: { tr: 'Yüz alanı', en: 'Face area' }, value: A, unit: 'mm²' }];
}

/** representative point / direction of a reference */
function asGeom(e: RefEntity): { kind: 'point'; p: THREE.Vector3 } | { kind: 'line'; p: THREE.Vector3; d: THREE.Vector3 } | { kind: 'plane'; p: THREE.Vector3; n: THREE.Vector3 } {
  if (e.kind === 'point') return { kind: 'point', p: v(e.p) };
  if (e.kind === 'line') return { kind: 'line', p: v(e.p), d: v(e.d).normalize() };
  if (e.kind === 'cylinder') return { kind: 'line', p: v(e.p), d: v(e.d).normalize() };
  if (e.kind === 'circle') return { kind: 'point', p: v(e.c) };
  if (e.kind === 'curve') return { kind: 'point', p: v(e.pts[0]) };
  return { kind: 'plane', p: v(e.centroid ?? e.frame.origin), n: v(e.frame.normal).normalize() };
}

/**
 * Distance (and angle where it applies) between two references: point–point (with ΔX/ΔY/ΔZ),
 * point–line, point–plane, line–line (skew distance), line–plane, plane–plane (parallel
 * gap or dihedral angle). Circles and cylinders measure from their centre / axis.
 */
export function measureTwo(a0: RefEntity, b0: RefEntity): Measurement[] {
  let a = asGeom(a0), b = asGeom(b0);
  const order = { point: 0, line: 1, plane: 2 } as const;
  if (order[a.kind] > order[b.kind]) [a, b] = [b, a];
  const out: Measurement[] = [];
  const dist = (value: number) => out.push({ label: { tr: 'Mesafe', en: 'Distance' }, value: Math.abs(value), unit: 'mm' });
  const ang = (x: THREE.Vector3, y: THREE.Vector3, lines: boolean) => {
    let d = (Math.acos(Math.max(-1, Math.min(1, Math.abs(x.dot(y))))) * 180) / Math.PI;
    if (!lines) d = 90 - d;
    out.push({ label: { tr: 'Açı', en: 'Angle' }, value: d, unit: '°' });
  };
  if (a.kind === 'point' && b.kind === 'point') {
    const d = b.p.clone().sub(a.p);
    dist(d.length());
    out.push({ label: { tr: 'ΔX', en: 'ΔX' }, value: d.x, unit: 'mm' }, { label: { tr: 'ΔY', en: 'ΔY' }, value: d.y, unit: 'mm' }, { label: { tr: 'ΔZ', en: 'ΔZ' }, value: d.z, unit: 'mm' });
  } else if (a.kind === 'point' && b.kind === 'line') {
    const w = a.p.clone().sub(b.p);
    dist(w.clone().addScaledVector(b.d, -w.dot(b.d)).length());
  } else if (a.kind === 'point' && b.kind === 'plane') dist(b.n.dot(a.p.clone().sub(b.p)));
  else if (a.kind === 'line' && b.kind === 'line') {
    const c = new THREE.Vector3().crossVectors(a.d, b.d);
    const w = b.p.clone().sub(a.p);
    if (c.length() < 1e-9) dist(w.clone().addScaledVector(a.d, -w.dot(a.d)).length());
    else dist(w.dot(c.normalize()));
    ang(a.d, b.d, true);
  } else if (a.kind === 'line' && b.kind === 'plane') {
    if (Math.abs(a.d.dot(b.n)) < 1e-9) dist(b.n.dot(a.p.clone().sub(b.p)));
    ang(a.d, b.n, false);
  } else if (a.kind === 'plane' && b.kind === 'plane') {
    if (Math.abs(Math.abs(a.n.dot(b.n)) - 1) < 1e-9) dist(a.n.dot(b.p.clone().sub(a.p)));
    ang(a.n, b.n, true);
  }
  return out;
}
