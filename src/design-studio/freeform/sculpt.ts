/**
 * Proportional (soft) transforms and sculpt brushes on freeform cages — pure functions.
 *
 * Methodology — Heuristic Tier (covered by regression tests in src/tests/freeform-mesh.test.ts):
 *  - falloff curves: smooth (1 − x²)², sphere √(1 − x²), linear 1 − x, constant 1 within the radius;
 *  - brushes: draw (along the area normal), inflate (along each vertex normal), grab (follow
 *    the drag), smooth (umbrella Laplacian towards the 1-ring mean), flatten (towards the
 *    best-fit plane of the brushed area); optional mirror symmetry across X / Y / Z.
 */
import { type FMesh, type V3, add, sub, mul, dot, norm, faceNormal, topology, parseEdge, len, cross } from './mesh';

export type Falloff = 'smooth' | 'sphere' | 'linear' | 'constant';

export function falloff(x: number, kind: Falloff = 'smooth'): number {
  if (x >= 1) return 0;
  const u = Math.max(0, x);
  switch (kind) {
    case 'sphere': return Math.sqrt(1 - u * u);
    case 'linear': return 1 - u;
    case 'constant': return 1;
    default: { const w = 1 - u * u; return w * w; }
  }
}

/**
 * Weights for a selection with proportional editing: selected vertices weigh 1, others
 * fall off with their distance to the nearest selected vertex (radius 0 = selection only).
 */
export function softWeights(m: FMesh, selected: number[], radius: number, kind: Falloff = 'smooth'): Float32Array {
  const w = new Float32Array(m.v.length);
  for (const i of selected) w[i] = 1;
  if (!(radius > 0) || !selected.length) return w;
  const sel = selected.map((i) => m.v[i]);
  m.v.forEach((p, i) => {
    if (w[i] === 1) return;
    let d = Infinity;
    for (const q of sel) d = Math.min(d, len(sub(p, q)));
    w[i] = falloff(d / radius, kind);
  });
  return w;
}

export type Mat3 = [number, number, number, number, number, number, number, number, number];

/** p' = pivot + M (p − pivot) + t, blended per vertex by `w`. */
export function applyTransform(base: V3[], w: Float32Array, pivot: V3, M: Mat3, t: V3): V3[] {
  return base.map((p, i) => {
    const k = w[i];
    if (!k) return p;
    const d = sub(p, pivot);
    const q: V3 = add(add(pivot, [M[0] * d[0] + M[1] * d[1] + M[2] * d[2], M[3] * d[0] + M[4] * d[1] + M[5] * d[2], M[6] * d[0] + M[7] * d[1] + M[8] * d[2]]), t);
    return add(p, mul(sub(q, p), k));
  });
}

export const IDENTITY: Mat3 = [1, 0, 0, 0, 1, 0, 0, 0, 1];

export function rotationMatrix(axis: V3, angle: number): Mat3 {
  const [x, y, z] = norm(axis), c = Math.cos(angle), s = Math.sin(angle), C = 1 - c;
  return [c + x * x * C, x * y * C - z * s, x * z * C + y * s, y * x * C + z * s, c + y * y * C, y * z * C - x * s, z * x * C - y * s, z * y * C + x * s, c + z * z * C];
}

export const scaleMatrix = (k: V3): Mat3 => [k[0], 0, 0, 0, k[1], 0, 0, 0, k[2]];

/** Area-weighted vertex normals. */
export function vertexNormals(m: FMesh): V3[] {
  const n: V3[] = m.v.map(() => [0, 0, 0]);
  m.f.forEach((f, fi) => {
    const fn = faceNormal(m, fi);
    for (const i of f) n[i] = add(n[i], fn);
  });
  return n.map((x) => norm(x));
}

export type BrushKind = 'draw' | 'inflate' | 'grab' | 'smooth' | 'flatten';

export interface BrushStroke {
  kind: BrushKind;
  centre: V3;
  radius: number;
  /** 0…1 per dab (draw / inflate move strength × radius × 0.1 mm) */
  strength: number;
  /** grab: drag vector for this dab */
  drag?: V3;
  /** invert (Ctrl): carve instead of add */
  invert?: boolean;
  /** mirror the dab across these axes */
  symmetry?: (0 | 1 | 2)[];
  falloff?: Falloff;
}

/** Apply one brush dab (plus its mirrored copies) and return new vertex positions. */
export function brush(m: FMesh, s: BrushStroke): V3[] {
  const centres: V3[] = [s.centre];
  for (const ax of s.symmetry || []) {
    for (const c of [...centres]) { const q: V3 = [...c] as V3; q[ax] = -q[ax]; centres.push(q); }
  }
  let v = m.v;
  centres.forEach((c, ci) => {
    // the grab drag mirrors with the centre
    let drag = s.drag;
    if (drag && ci > 0) {
      drag = [...drag] as V3;
      for (let ax = 0; ax < 3; ax++) if (Math.sign(c[ax]) !== Math.sign(s.centre[ax]) && s.centre[ax] !== 0) drag[ax] = -drag[ax];
    }
    v = dab({ ...m, v }, { ...s, centre: c, drag });
  });
  return v;
}

function dab(m: FMesh, s: BrushStroke): V3[] {
  const fo = s.falloff ?? 'smooth';
  const w = m.v.map((p) => falloff(len(sub(p, s.centre)) / s.radius, fo));
  if (!w.some((x) => x > 0)) return m.v;
  const sign = s.invert ? -1 : 1;
  const amp = s.strength * s.radius * 0.1 * sign;
  if (s.kind === 'grab') {
    const d = s.drag ?? [0, 0, 0];
    return m.v.map((p, i) => (w[i] ? add(p, mul(d, w[i])) : p));
  }
  if (s.kind === 'inflate') {
    const vn = vertexNormals(m);
    return m.v.map((p, i) => (w[i] ? add(p, mul(vn[i], amp * w[i])) : p));
  }
  if (s.kind === 'draw' || s.kind === 'flatten') {
    // area normal and centre of the brushed region
    const vn = vertexNormals(m);
    let an: V3 = [0, 0, 0], ac: V3 = [0, 0, 0], sw = 0;
    m.v.forEach((p, i) => { if (w[i]) { an = add(an, mul(vn[i], w[i])); ac = add(ac, mul(p, w[i])); sw += w[i]; } });
    an = norm(an); ac = mul(ac, 1 / sw);
    if (s.kind === 'draw') return m.v.map((p, i) => (w[i] ? add(p, mul(an, amp * w[i])) : p));
    return m.v.map((p, i) => (w[i] ? sub(p, mul(an, dot(sub(p, ac), an) * Math.min(1, s.strength) * w[i])) : p));
  }
  // smooth: umbrella Laplacian
  const t = topology(m);
  return m.v.map((p, i) => {
    if (!w[i] || !t.ve[i].length) return p;
    let c: V3 = [0, 0, 0];
    for (const k of t.ve[i]) { const [a, b] = parseEdge(k); c = add(c, m.v[a === i ? b : a]); }
    c = mul(c, 1 / t.ve[i].length);
    return add(p, mul(sub(c, p), Math.min(1, s.strength) * w[i]));
  });
}

/** Area-weighted mean curvature proxy (for tests / diagnostics): mean |p − 1-ring mean|. */
export function roughness(m: FMesh): number {
  const t = topology(m);
  let s = 0;
  m.v.forEach((p, i) => {
    if (!t.ve[i].length) return;
    let c: V3 = [0, 0, 0];
    for (const k of t.ve[i]) { const [a, b] = parseEdge(k); c = add(c, m.v[a === i ? b : a]); }
    s += len(sub(mul(c, 1 / t.ve[i].length), p));
  });
  return s / m.v.length;
}

/** Minimum wall thickness estimate: from sampled face centres, ray inwards to the far side. */
export function minWallThickness(m: FMesh, samples = 400): number {
  // each triangle remembers its face: a (non-planar) face must not count as its own far side
  const tris: [V3, V3, V3, number][] = [];
  m.f.forEach((f, fi) => { for (let i = 1; i + 1 < f.length; i++) tris.push([m.v[f[0]], m.v[f[i]], m.v[f[i + 1]], fi]); });
  const step = Math.max(1, Math.floor(m.f.length / samples));
  let best = Infinity;
  for (let fi = 0; fi < m.f.length; fi += step) {
    const f = m.f[fi];
    let c: V3 = [0, 0, 0];
    for (const i of f) c = add(c, m.v[i]);
    c = mul(c, 1 / f.length);
    const dir = mul(faceNormal(m, fi), -1);
    const o = add(c, mul(dir, 1e-4));
    for (const [a, b, cc, owner] of tris) {
      if (owner === fi) continue;
      // Möller–Trumbore
      const e1 = sub(b, a), e2 = sub(cc, a), p = cross(dir, e2), det = dot(e1, p);
      if (Math.abs(det) < 1e-12) continue;
      const inv = 1 / det, tv = sub(o, a), u = dot(tv, p) * inv;
      if (u < 0 || u > 1) continue;
      const q = cross(tv, e1), vv = dot(dir, q) * inv;
      if (vv < 0 || u + vv > 1) continue;
      const d = dot(e2, q) * inv;
      if (d > 1e-3 && d < best) best = d;
    }
  }
  return best;
}
