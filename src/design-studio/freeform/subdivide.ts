/**
 * Catmull–Clark subdivision with semi-sharp creases.
 *
 * Methodology — Scientific Tier:
 *  - Catmull, E. & Clark, J., "Recursively generated B-spline surfaces on arbitrary
 *    topological meshes", Computer-Aided Design 10(6), 1978 (face / edge / vertex rules).
 *  - DeRose, T., Kass, M. & Truong, T., "Subdivision surfaces in character animation",
 *    SIGGRAPH 1998 (semi-sharp creases: sharp rules while sharpness ≥ 1, blended for a
 *    fractional value, sharpness − 1 passed to child edges; boundaries are infinitely sharp).
 *  - Limit positions of smooth vertices: Halstead, Kass & DeRose, SIGGRAPH 1993,
 *    p∞ = (n² v + 4 Σ eᵢ + Σ fᵢ) / (n (n + 5)) on a subdivided (all-quad) ring.
 * Regression-tested in src/tests/freeform-mesh.test.ts (cube vertex counts, limit positions).
 */
import { type FMesh, type V3, add, mul, edgeKey, parseEdge, topology } from './mesh';

export function catmullClark(m: FMesh): FMesh {
  const t = topology(m);
  const nv = m.v.length;
  const sharp = (k: string, faces: number) => (faces < 2 ? Infinity : m.crease[k] || 0);

  // face points
  const fp: V3[] = m.f.map((f) => { let c: V3 = [0, 0, 0]; for (const i of f) c = add(c, m.v[i]); return mul(c, 1 / f.length); });
  // edge points
  const eIndex = new Map<string, number>();
  const ep: V3[] = [];
  const childCrease: Record<string, number> = {};
  for (const [k, e] of t.edges) {
    const mid = mul(add(m.v[e.a], m.v[e.b]), 0.5);
    const s = sharp(k, e.faces.length);
    let p = mid;
    if (s < 1) {
      const smooth = mul(add(add(m.v[e.a], m.v[e.b]), add(fp[e.faces[0]], fp[e.faces[1]])), 0.25);
      p = s <= 0 ? smooth : add(mul(smooth, 1 - s), mul(mid, s));
    }
    eIndex.set(k, nv + m.f.length + ep.length);
    ep.push(p);
  }
  // vertex points
  const vp: V3[] = m.v.map((v, i) => {
    const es = t.ve[i];
    const fs = t.vf[i];
    if (!es.length) return v;
    const sharpEdges = es.filter((k) => sharp(k, t.edges.get(k)!.faces.length) > 0);
    const n = es.length;
    const smoothRule = (): V3 => {
      let Q: V3 = [0, 0, 0];
      for (const f of fs) Q = add(Q, fp[f]);
      Q = mul(Q, 1 / fs.length);
      let R: V3 = [0, 0, 0];
      for (const k of es) { const e = t.edges.get(k)!; R = add(R, mul(add(m.v[e.a], m.v[e.b]), 0.5)); }
      R = mul(R, 1 / n);
      return mul(add(add(Q, mul(R, 2)), mul(v, n - 3)), 1 / n);
    };
    if (sharpEdges.length < 2) return smoothRule();
    if (sharpEdges.length > 2) return v; // corner
    const other = sharpEdges.map((k) => { const [a, b] = parseEdge(k); return m.v[a === i ? b : a]; });
    const creaseRule = mul(add(add(other[0], other[1]), mul(v, 6)), 1 / 8);
    const avg = sharpEdges.reduce((s, k) => s + Math.min(1, sharp(k, t.edges.get(k)!.faces.length)), 0) / 2;
    return avg >= 1 ? creaseRule : add(mul(smoothRule(), 1 - avg), mul(creaseRule, avg));
  });

  const v: V3[] = [...vp, ...fp, ...ep];
  const f: number[][] = [];
  m.f.forEach((face, fi) => {
    const n = face.length;
    for (let i = 0; i < n; i++) {
      const a = face[i], next = face[(i + 1) % n], prev = face[(i + n - 1) % n];
      f.push([a, eIndex.get(edgeKey(a, next))!, nv + fi, eIndex.get(edgeKey(prev, a))!]);
    }
  });
  // child edges of a creased edge inherit sharpness − 1
  for (const [k, w] of Object.entries(m.crease)) {
    if (!(w > 1)) continue;
    const [a, b] = parseEdge(k);
    const e = eIndex.get(k);
    if (e === undefined) continue;
    childCrease[edgeKey(a, e)] = w - 1;
    childCrease[edgeKey(e, b)] = w - 1;
  }
  // a crease of exactly 1 still marks its children sharp for this level only: carry ≥1 → w-1 only
  return { v, f, crease: childCrease };
}

/** `levels` rounds of Catmull–Clark (0 returns the cage unchanged). */
export function subdivide(m: FMesh, levels: number): FMesh {
  let out = m;
  for (let i = 0; i < Math.max(0, Math.min(5, Math.round(levels))); i++) out = catmullClark(out);
  return out;
}

/**
 * Limit position of a smooth interior vertex of an all-quad mesh (after ≥ 1 subdivision):
 * p∞ = (n² v + 4 Σ eᵢ + Σ fᵢ) / (n (n + 5)) with eᵢ the edge-adjacent and fᵢ the
 * diagonal (face-opposite) vertices of the ring.
 */
export function limitPosition(m: FMesh, vi: number): V3 {
  const t = topology(m);
  const n = t.ve[vi].length;
  let E: V3 = [0, 0, 0], F: V3 = [0, 0, 0];
  for (const k of t.ve[vi]) { const [a, b] = parseEdge(k); E = add(E, m.v[a === vi ? b : a]); }
  for (const fi of t.vf[vi]) {
    const f = m.f[fi];
    const j = f.indexOf(vi);
    F = add(F, m.v[f[(j + 2) % f.length]]);
  }
  return mul(add(add(mul(m.v[vi], n * n), mul(E, 4)), F), 1 / (n * (n + 5)));
}
