/**
 * Reference geometry from references (SolidWorks "Reference Geometry"): planes, axes and
 * points solved from up to three picked references — vertices, edges, faces, cylinders,
 * existing planes / axes / points and sketch entities — each with a constraint.
 *
 * Methodology: analytic plane / line / point construction (normal and offset solved from
 * parallel, perpendicular, angle, coincident, tangent and mid-plane conditions; cylinder
 * axis from facet-normal cross products and a least-squares circle fit, Kåsa 1976) —
 * Scientific Tier, regression-tested in src/tests/part-ref-geometry.test.ts.
 *
 * Pure math on plain tuples; picking on a mesh lives in `classifyAt`.
 */
import * as THREE from 'three';
import { chainFromPick } from './dressFeatures';
import { t12 } from '@/locales/t12';

export type V3 = [number, number, number];
export interface Frame { origin: V3; normal: V3; xDir: V3 }

/** What a reference is, geometrically. `src` makes it parametric (origin / ref feature /
 * sketch entity id); `pick` keeps the click that found it on a body so it can be found
 * again after upstream edits. */
export type RefEntity = (
  | { kind: 'point'; p: V3 }
  | { kind: 'line'; p: V3; d: V3; /** segment ends when picked from an edge */ a?: V3; b?: V3 }
  | { kind: 'curve'; pts: V3[]; closed: boolean }
  | { kind: 'circle'; c: V3; n: V3; r: number }
  | { kind: 'plane'; frame: Frame; /** face centroid when picked from a face */ centroid?: V3 }
  | { kind: 'cylinder'; p: V3; d: V3; r: number }
) & { src?: string; pick?: { hint: V3; as: 'vertex' | 'edge' | 'face' }; label?: string };

export type PlaneConstraint = 'coincident' | 'parallel' | 'offset' | 'perpendicular' | 'angle' | 'mid' | 'tangent';
export interface PlaneRef { ent: RefEntity; c: PlaneConstraint }

/** Constraints that make sense for each reference kind (first = default). */
export const PLANE_CONSTRAINTS: Record<RefEntity['kind'], PlaneConstraint[]> = {
  plane: ['offset', 'parallel', 'coincident', 'perpendicular', 'angle', 'mid'],
  line: ['coincident', 'perpendicular', 'parallel', 'angle'],
  curve: ['perpendicular'],
  circle: ['coincident', 'perpendicular'],
  point: ['coincident'],
  cylinder: ['tangent', 'coincident'],
};

export type DefStatus = 'full' | 'under' | 'over';

const v = (a: V3) => new THREE.Vector3(a[0], a[1], a[2]);
const r6 = (x: number) => Math.round(x * 1e6) / 1e6;
const t3 = (p: THREE.Vector3): V3 => [r6(p.x), r6(p.y), r6(p.z)];
const EPS = 1e-6;

function frameOf(o: THREE.Vector3, nIn: THREE.Vector3, xHint?: THREE.Vector3): Frame {
  const n = nIn.clone().normalize();
  let x = xHint ? xHint.clone().addScaledVector(n, -xHint.dot(n)) : new THREE.Vector3();
  if (x.lengthSq() < 1e-8) {
    x = new THREE.Vector3().crossVectors(new THREE.Vector3(0, 1, 0), n);
    if (x.lengthSq() < 1e-8) x = new THREE.Vector3(1, 0, 0);
  }
  return { origin: t3(o), normal: t3(n), xDir: t3(x.normalize()) };
}

/** a point on each reference (used when it must lie in the plane) */
function anchor(e: RefEntity): THREE.Vector3 {
  switch (e.kind) {
    case 'point': return v(e.p);
    case 'line': return v(e.p);
    case 'curve': return v(e.pts[0]);
    case 'circle': return v(e.c);
    case 'plane': return v(e.frame.origin);
    case 'cylinder': return v(e.p);
  }
}

/** nearest point on a curve polyline to q, with the local tangent */
function curveAt(e: Extract<RefEntity, { kind: 'curve' }>, q: THREE.Vector3 | null) {
  const P = e.pts.map(v);
  const n = e.closed ? P.length : P.length - 1;
  const dir = (i: number) => P[(i + 1) % P.length].clone().sub(P[i]).normalize();
  let best = { p: P[0], t: dir(0), d: Infinity };
  if (!q) return best;
  for (let i = 0; i < n; i++) {
    const a = P[i], b = P[(i + 1) % P.length];
    const ab = b.clone().sub(a);
    const s = Math.max(0, Math.min(1, q.clone().sub(a).dot(ab) / Math.max(ab.lengthSq(), 1e-12)));
    const p = a.clone().addScaledVector(ab, s);
    const d = p.distanceTo(q);
    if (d < best.d) {
      // on a polyline vertex the tangent is the mean of the two segments meeting there
      let t = dir(i);
      if (s < 1e-6 && (i > 0 || e.closed)) t = t.add(dir((i - 1 + n) % n)).normalize();
      else if (s > 1 - 1e-6 && (i < n - 1 || e.closed)) t = t.add(dir((i + 1) % n)).normalize();
      best = { p, t, d };
    }
  }
  return best;
}

/**
 * Solve a reference plane from up to three references. `offset` (mm) and `angle` (deg)
 * are the values of the offset / angle constraints; `flip` picks the other solution
 * (offset side, tangent side, angle sense).
 */
export function solvePlane(refs: PlaneRef[], o: { offset: number; angle: number; flip: boolean }): { frame: Frame | null; status: DefStatus } {
  if (!refs.length) return { frame: null, status: 'under' };
  const sgn = o.flip ? -1 : 1;
  const fixedN: THREE.Vector3[] = [];
  const perpTo: THREE.Vector3[] = []; // n ⟂ these
  const through: THREE.Vector3[] = []; // plane contains these points
  const lines: { p: THREE.Vector3; d: THREE.Vector3 }[] = []; // lines lying in the plane
  let origin: THREE.Vector3 | null = null;
  let xHint: THREE.Vector3 | undefined;
  const planes = refs.filter((r) => r.ent.kind === 'plane');
  const pointRef = refs.find((r) => r.ent.kind === 'point');

  // mid-plane between two parallel planes
  const mids = refs.filter((r) => r.c === 'mid' && r.ent.kind === 'plane');
  if (mids.length === 1) return { frame: null, status: 'under' };
  if (mids.length === 2) {
    const [A, B] = mids.map((r) => (r.ent as Extract<RefEntity, { kind: 'plane' }>).frame);
    const na = v(A.normal).normalize(), nb = v(B.normal).normalize();
    if (Math.abs(na.dot(nb)) < 1 - 1e-6) return { frame: null, status: 'over' };
    const oa = v(A.origin), ob = v(B.origin);
    fixedN.push(na);
    origin = oa.clone().addScaledVector(na, ob.clone().sub(oa).dot(na) / 2);
    xHint = v(A.xDir);
  }

  // angle about a line lying in the plane
  const angleRef = refs.find((r) => r.c === 'angle' && r.ent.kind === 'plane');
  const rotLine = refs.find((r) => (r.c === 'coincident' && (r.ent.kind === 'line' || r.ent.kind === 'cylinder')) || (r.c === 'angle' && r.ent.kind === 'line'));

  for (const r of refs) {
    const e = r.ent;
    if (r.c === 'mid') continue;
    if (e.kind === 'plane') {
      const n = v(e.frame.normal).normalize();
      if (r.c === 'parallel' || r.c === 'offset' || r.c === 'coincident') {
        fixedN.push(n);
        xHint = xHint ?? v(e.frame.xDir);
        if (r.c === 'offset') origin = v(e.frame.origin).addScaledVector(n, sgn * o.offset);
        if (r.c === 'coincident') origin = v(e.frame.origin);
      } else if (r.c === 'perpendicular') perpTo.push(n);
    } else if (e.kind === 'line') {
      const d = v(e.d).normalize();
      if (r.c === 'perpendicular') {
        fixedN.push(d);
        if (!pointRef) origin = origin ?? v(e.p);
      } else if (r.c === 'coincident' || r.c === 'angle') { perpTo.push(d); through.push(v(e.p)); lines.push({ p: v(e.p), d }); xHint = xHint ?? d; }
      else if (r.c === 'parallel') { perpTo.push(d); xHint = xHint ?? d; }
    } else if (e.kind === 'curve') {
      const at = curveAt(e, pointRef ? v((pointRef.ent as Extract<RefEntity, { kind: 'point' }>).p) : null);
      fixedN.push(at.t);
      origin = origin ?? at.p;
    } else if (e.kind === 'circle') {
      fixedN.push(v(e.n).normalize());
      if (r.c === 'coincident') origin = v(e.c);
      else if (!pointRef) origin = origin ?? v(e.c);
    } else if (e.kind === 'point') through.push(v(e.p));
    else if (e.kind === 'cylinder') {
      const d = v(e.d).normalize();
      perpTo.push(d);
      if (r.c === 'coincident') { through.push(v(e.p)); lines.push({ p: v(e.p), d }); }
      xHint = xHint ?? d;
    }
  }

  // ── normal ──
  let n: THREE.Vector3 | null = null;
  const tangent = refs.find((r) => r.c === 'tangent' && r.ent.kind === 'cylinder')?.ent as Extract<RefEntity, { kind: 'cylinder' }> | undefined;
  if (angleRef && rotLine) {
    const P = (angleRef.ent as Extract<RefEntity, { kind: 'plane' }>).frame;
    const L = rotLine.ent as Extract<RefEntity, { kind: 'line' | 'cylinder' }>;
    const d = v(L.d).normalize();
    const np = v(P.normal).normalize();
    const base = np.clone().addScaledVector(d, -np.dot(d));
    if (base.lengthSq() < 1e-10) return { frame: null, status: 'over' };
    n = base.normalize().applyAxisAngle(d, (sgn * o.angle * Math.PI) / 180);
    if (tangent) origin = v(tangent.p).addScaledVector(n, tangent.r);
  } else if (angleRef) return { frame: null, status: 'under' };
  else if (fixedN.length) {
    n = fixedN[0].clone();
    if (fixedN.some((m) => Math.abs(Math.abs(m.dot(n!)) - 1) > 1e-6)) return { frame: null, status: 'over' };
    if (tangent) {
      if (Math.abs(n.dot(v(tangent.d).normalize())) > 1e-6) return { frame: null, status: 'over' };
      origin = v(tangent.p).addScaledVector(n, sgn * tangent.r);
    }
  } else if (tangent) {
    const d = v(tangent.d).normalize(), C = v(tangent.p);
    const q = through.find((p) => p.distanceTo(C) > EPS) ?? (through.length ? through[0] : null);
    if (!q) return { frame: null, status: 'under' };
    const w = q.clone().sub(C);
    w.addScaledVector(d, -w.dot(d));
    const L = w.length();
    if (L < tangent.r - 1e-6) return { frame: null, status: 'over' };
    const u = w.clone().divideScalar(L);
    const phi = Math.acos(Math.min(1, tangent.r / L));
    n = u.applyAxisAngle(d, sgn * phi);
    origin = C.clone().addScaledVector(n, tangent.r);
  } else {
    const indep = (a: THREE.Vector3, b: THREE.Vector3) => new THREE.Vector3().crossVectors(a, b).length() > 1e-6;
    if (perpTo.length >= 2) {
      const a = perpTo[0];
      const b = perpTo.slice(1).find((x) => indep(a, x));
      if (b) n = new THREE.Vector3().crossVectors(a, b).normalize();
    }
    if (!n && perpTo.length >= 1 && through.length) {
      // a line (or direction) plus a point off it
      const a = perpTo[0];
      const base = lines[0]?.p ?? through[0];
      const q = through.find((p) => indep(a, p.clone().sub(base)));
      if (q) n = new THREE.Vector3().crossVectors(a, q.clone().sub(base)).normalize();
      // two parallel lines
      if (!n && lines.length >= 2) {
        const w = lines[1].p.clone().sub(lines[0].p);
        if (indep(a, w)) n = new THREE.Vector3().crossVectors(a, w).normalize();
      }
    }
    if (!n && through.length >= 3) {
      const [A, B, C] = through;
      const c = new THREE.Vector3().crossVectors(B.clone().sub(A), C.clone().sub(A));
      if (c.length() > 1e-9) n = c.normalize();
      else return { frame: null, status: 'over' };
    }
    if (!n) return { frame: null, status: 'under' };
  }

  // ── position ──
  if (!origin) {
    if (through.length) origin = through[0];
    else return { frame: null, status: 'under' };
  }
  // every remaining condition must hold
  for (const p of through) if (Math.abs(n.dot(p.clone().sub(origin))) > 1e-4) return { frame: null, status: 'over' };
  for (const d of perpTo) if (Math.abs(n.dot(d)) > 1e-6 && !(angleRef && rotLine)) return { frame: null, status: 'over' };
  if (refs.length > 3) return { frame: null, status: 'over' };
  if (n.dot(fixedN[0] ?? n) < 0) n.negate();
  return { frame: frameOf(origin, n, xHint ?? (planes[0] ? v(planes[0].ent.kind === 'plane' ? planes[0].ent.frame.xDir : [1, 0, 0]) : undefined)), status: 'full' };
}

/** Axis from one line / circle / cylinder, two planes, two points, or a point + plane. */
export function solveAxis(refs: RefEntity[]): { p: V3; d: V3; status: DefStatus } | { p: null; d: null; status: DefStatus } {
  const none = (status: DefStatus) => ({ p: null, d: null, status });
  if (!refs.length) return none('under');
  if (refs.length === 1) {
    const e = refs[0];
    if (e.kind === 'line') return { p: e.p, d: t3(v(e.d).normalize()), status: 'full' };
    if (e.kind === 'circle') return { p: e.c, d: t3(v(e.n).normalize()), status: 'full' };
    if (e.kind === 'cylinder') return { p: e.p, d: t3(v(e.d).normalize()), status: 'full' };
    return none('under');
  }
  if (refs.length > 2) return none('over');
  const [a, b] = refs;
  const by = (k: RefEntity['kind']) => refs.filter((x) => x.kind === k);
  if (a.kind === 'plane' && b.kind === 'plane') {
    const na = v(a.frame.normal).normalize(), nb = v(b.frame.normal).normalize();
    const d = new THREE.Vector3().crossVectors(na, nb);
    if (d.length() < 1e-8) return none('over');
    // point on both planes nearest the origin: p = α·na + β·nb
    const da = na.dot(v(a.frame.origin)), db = nb.dot(v(b.frame.origin));
    const g = na.dot(nb), det = 1 - g * g;
    const p = na.clone().multiplyScalar((da - g * db) / det).addScaledVector(nb, (db - g * da) / det);
    return { p: t3(p), d: t3(d.normalize()), status: 'full' };
  }
  const pts = by('point');
  if (pts.length === 2) {
    const A = v((pts[0] as Extract<RefEntity, { kind: 'point' }>).p), B = v((pts[1] as Extract<RefEntity, { kind: 'point' }>).p);
    if (A.distanceTo(B) < 1e-9) return none('over');
    return { p: t3(A), d: t3(B.sub(A).normalize()), status: 'full' };
  }
  const pt = pts[0] as Extract<RefEntity, { kind: 'point' }> | undefined;
  const pl = by('plane')[0] as Extract<RefEntity, { kind: 'plane' }> | undefined;
  if (pt && pl) return { p: pt.p, d: t3(v(pl.frame.normal).normalize()), status: 'full' };
  const ln = by('line')[0] as Extract<RefEntity, { kind: 'line' }> | undefined;
  if (pt && ln) return { p: pt.p, d: t3(v(ln.d).normalize()), status: 'full' };
  return none('over');
}

/**
 * Point from a vertex, circle centre, face centroid, a position along an edge (`along`:
 * 0…1 of its length, or mm when `alongMm`), edge × plane, a point projected on a plane /
 * line, or the closest point of two lines.
 */
export function solvePoint(refs: RefEntity[], o: { along: number; alongMm: boolean }): { p: V3 | null; status: DefStatus } {
  if (!refs.length) return { p: null, status: 'under' };
  if (refs.length > 2) return { p: null, status: 'over' };
  if (refs.length === 1) {
    const e = refs[0];
    if (e.kind === 'point') return { p: e.p, status: 'full' };
    if (e.kind === 'circle') return { p: e.c, status: 'full' };
    if (e.kind === 'plane') return e.centroid ? { p: e.centroid, status: 'full' } : { p: e.frame.origin, status: 'full' };
    if (e.kind === 'line') {
      if (!e.a || !e.b) return { p: e.p, status: 'full' };
      const A = v(e.a), B = v(e.b), L = A.distanceTo(B);
      const s = o.alongMm ? Math.max(0, Math.min(L, o.along)) / Math.max(L, 1e-12) : Math.max(0, Math.min(1, o.along));
      return { p: t3(A.lerp(B, s)), status: 'full' };
    }
    if (e.kind === 'curve') {
      const P = e.pts.map(v);
      const segs = e.closed ? P.length : P.length - 1;
      const len = Array.from({ length: segs }, (_, i) => P[i].distanceTo(P[(i + 1) % P.length]));
      const total = len.reduce((x, y) => x + y, 0);
      let rest = o.alongMm ? Math.min(total, o.along) : total * Math.max(0, Math.min(1, o.along));
      for (let i = 0; i < segs; i++) {
        if (rest <= len[i] || i === segs - 1) return { p: t3(P[i].clone().lerp(P[(i + 1) % P.length], Math.min(1, rest / Math.max(len[i], 1e-12)))), status: 'full' };
        rest -= len[i];
      }
    }
    if (e.kind === 'cylinder') return { p: e.p, status: 'full' };
    return { p: null, status: 'under' };
  }
  const [a, b] = refs;
  const get = <K extends RefEntity['kind']>(k: K) => refs.find((x) => x.kind === k) as Extract<RefEntity, { kind: K }> | undefined;
  const pl = get('plane'), ln = get('line'), pt = get('point');
  if (ln && pl) {
    const n = v(pl.frame.normal).normalize(), d = v(ln.d).normalize();
    const den = n.dot(d);
    if (Math.abs(den) < 1e-9) return { p: null, status: 'over' };
    const s = n.dot(v(pl.frame.origin).sub(v(ln.p))) / den;
    return { p: t3(v(ln.p).addScaledVector(d, s)), status: 'full' };
  }
  if (pt && pl) {
    const n = v(pl.frame.normal).normalize(), q = v(pt.p);
    return { p: t3(q.addScaledVector(n, -n.dot(v(pt.p).sub(v(pl.frame.origin))))), status: 'full' };
  }
  if (pt && ln) {
    const d = v(ln.d).normalize(), q = v(pt.p), p0 = v(ln.p);
    return { p: t3(p0.addScaledVector(d, q.sub(p0).dot(d))), status: 'full' };
  }
  if (a.kind === 'line' && b.kind === 'line') {
    const p1 = v(a.p), d1 = v(a.d).normalize(), p2 = v(b.p), d2 = v(b.d).normalize();
    const w = p1.clone().sub(p2), bb = d1.dot(d2), d = d1.dot(w), e = d2.dot(w), den = 1 - bb * bb;
    if (den < 1e-10) return { p: null, status: 'over' };
    const s = (bb * e - d) / den, t = (e - bb * d) / den;
    const A = p1.addScaledVector(d1, s), B = p2.addScaledVector(d2, t);
    return { p: t3(A.add(B).multiplyScalar(0.5)), status: 'full' };
  }
  return { p: null, status: 'over' };
}

// ───────────────────────────── picking on a body ─────────────────────────────

/** least-squares circle (Kåsa) through points of a plane, in that plane's 2D frame */
function fitCircle2(pts: { x: number; y: number }[]) {
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sxz = 0, syz = 0, sz = 0;
  for (const { x, y } of pts) {
    const z = x * x + y * y;
    sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sxz += x * z; syz += y * z; sz += z;
  }
  const n = pts.length;
  // [sxx sxy sx; sxy syy sy; sx sy n]·[A B C] = [sxz syz sz]  →  centre (A/2, B/2)
  const M = new THREE.Matrix3().set(sxx, sxy, sx, sxy, syy, sy, sx, sy, n);
  if (Math.abs(M.determinant()) < 1e-12) return null;
  const sol = new THREE.Vector3(sxz, syz, sz).applyMatrix3(M.clone().invert());
  const cx = sol.x / 2, cy = sol.y / 2;
  const r = Math.sqrt(Math.max(0, sol.z + cx * cx + cy * cy));
  const res = Math.max(...pts.map((p) => Math.abs(Math.hypot(p.x - cx, p.y - cy) - r)));
  return { cx, cy, r, res };
}

function basis(n: THREE.Vector3) {
  const x = Math.abs(n.x) < 0.9 ? new THREE.Vector3(1, 0, 0) : new THREE.Vector3(0, 1, 0);
  x.addScaledVector(n, -x.dot(n)).normalize();
  return { x, y: new THREE.Vector3().crossVectors(n, x) };
}

/** chain of edge points → circle (closed or arc) when they fit one */
function circleFromChain(P: THREE.Vector3[]): Extract<RefEntity, { kind: 'circle' }> | null {
  if (P.length < 4) return null;
  const c0 = P.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(P.length);
  let n = new THREE.Vector3();
  for (let i = 0; i < P.length - 1; i++) n.add(new THREE.Vector3().crossVectors(P[i].clone().sub(c0), P[i + 1].clone().sub(c0)));
  if (n.lengthSq() < 1e-12) return null;
  n = n.normalize();
  if (P.some((p) => Math.abs(p.clone().sub(c0).dot(n)) > 1e-3)) return null;
  const { x, y } = basis(n);
  const fit = fitCircle2(P.map((p) => ({ x: p.clone().sub(c0).dot(x), y: p.clone().sub(c0).dot(y) })));
  if (!fit || fit.res > Math.max(1e-3, fit.r * 0.01)) return null;
  const c = c0.clone().addScaledVector(x, fit.cx).addScaledVector(y, fit.cy);
  return { kind: 'circle', c: t3(c), n: t3(n), r: r6(fit.r) };
}

/** µm vertex key (integer rounding, so −0 and 0 meet) */
const k3 = (p: THREE.Vector3) => `${Math.round(p.x * 1e3)},${Math.round(p.y * 1e3)},${Math.round(p.z * 1e3)}`;

interface Tri { a: THREE.Vector3; b: THREE.Vector3; c: THREE.Vector3; n: THREE.Vector3; area: number }

function trisOf(g: THREE.BufferGeometry): Tri[] {
  const src = g.index ? g.toNonIndexed() : g;
  const p = src.getAttribute('position');
  const out: Tri[] = [];
  for (let i = 0; i < p.count; i += 3) {
    const a = new THREE.Vector3().fromBufferAttribute(p, i), b = new THREE.Vector3().fromBufferAttribute(p, i + 1), c = new THREE.Vector3().fromBufferAttribute(p, i + 2);
    const cr = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(c, a));
    const area = cr.length() / 2;
    if (area < 1e-10) continue;
    out.push({ a, b, c, n: cr.normalize(), area });
  }
  return out;
}

/**
 * Classify what is under `point` on a body: a vertex (corner of feature edges), an edge
 * (straight → line, circular → circle, other → curve), or a face (planar → plane with its
 * centroid, curved → fitted cylinder). `as` forces the class (used when re-finding a
 * reference after upstream edits). Returns the reference and triangles to highlight.
 */
export function classifyAt(g: THREE.BufferGeometry, edges: Float32Array, point: THREE.Vector3, as?: 'vertex' | 'edge' | 'face', tolIn?: number):
  { ent: RefEntity; glow: number[] } | null {
  g.computeBoundingBox();
  const size = g.boundingBox!.getSize(new THREE.Vector3()).length();
  const tol = tolIn ?? Math.max(0.8, size * 0.02);
  const hint = t3(point);

  // corners = feature-edge end points where edges end, branch or turn sharply (the joints
  // of a polygonised circle are not corners)
  if (!as || as === 'vertex') {
    const ends = new Map<string, { p: THREE.Vector3; dirs: THREE.Vector3[] }>();
    for (let i = 0; i < edges.length; i += 6) {
      const A = new THREE.Vector3(edges[i], edges[i + 1], edges[i + 2]), B = new THREE.Vector3(edges[i + 3], edges[i + 4], edges[i + 5]);
      for (const [p, q] of [[A, B], [B, A]] as const) {
        const k = k3(p);
        const rec = ends.get(k) ?? { p, dirs: [] };
        rec.dirs.push(q.clone().sub(p).normalize());
        ends.set(k, rec);
      }
    }
    let best: THREE.Vector3 | null = null, bd = as === 'vertex' ? Infinity : tol * 0.6;
    for (const { p: q, dirs } of ends.values()) {
      const smooth = dirs.length === 2 && dirs[0].dot(dirs[1]) < -Math.cos((35 * Math.PI) / 180);
      if (smooth) continue;
      const d = q.distanceTo(point);
      if (d < bd) { bd = d; best = q; }
    }
    if (best) return { ent: { kind: 'point', p: t3(best), pick: { hint, as: 'vertex' } }, glow: [] };
    if (as === 'vertex') return null;
  }
  if (!as || as === 'edge') {
    const chain = chainFromPick(edges, point, as === 'edge' ? Infinity : tol * 0.5);
    if (chain) {
      const P = chain.pts.map(v);
      const glow = (chain.closed ? [...P, P[0]] : P).flatMap((p) => [p.x, p.y, p.z]);
      const circ = circleFromChain(P);
      if (circ) return { ent: { ...circ, pick: { hint, as: 'edge' } }, glow };
      // straight when every point sits on the end-to-end line
      const A = P[0], B = P[P.length - 1], d = B.clone().sub(A);
      const straight = !chain.closed && d.length() > 1e-9 && P.every((p) => new THREE.Vector3().crossVectors(p.clone().sub(A), d).length() / d.length() < 1e-3);
      if (straight) return { ent: { kind: 'line', p: t3(A), d: t3(d.clone().normalize()), a: t3(A), b: t3(B), pick: { hint, as: 'edge' } }, glow };
      return { ent: { kind: 'curve', pts: chain.pts, closed: chain.closed, pick: { hint, as: 'edge' } }, glow };
    }
    if (as === 'edge') return null;
  }

  // face: the triangle under the point, grown over smoothly connected neighbours
  const { tris, byVert } = meshOf(g);
  const near = new THREE.Vector3();
  let seed = -1, sd = Infinity;
  tris.forEach((t, i) => {
    new THREE.Triangle(t.a, t.b, t.c).closestPointToPoint(point, near);
    const d = near.distanceToSquared(point);
    if (d < sd) { sd = d; seed = i; }
  });
  if (seed < 0) return null;
  const key = k3;
  const n0 = tris[seed].n;
  const planarSeed = (i: number) => tris[i].n.dot(n0) > 0.99999 && Math.abs(tris[i].n.dot(tris[i].a) - n0.dot(tris[seed].a)) < 1e-3;
  // planar region first; when the seed's neighbours turn smoothly it is a curved face
  const grow = (accept: (i: number, from: number) => boolean) => {
    const seen = new Set([seed]);
    const queue = [seed];
    while (queue.length && seen.size < 20000) {
      const i = queue.pop()!;
      for (const p of [tris[i].a, tris[i].b, tris[i].c]) for (const j of byVert.get(key(p)) || []) {
        if (seen.has(j) || !accept(j, i)) continue;
        seen.add(j);
        queue.push(j);
      }
    }
    return [...seen];
  };
  const planar = grow((j) => planarSeed(j));
  // smooth region: neighbours turning by less than 25° (facets of one curved face)
  const smooth = grow((j, from) => tris[j].n.dot(tris[from].n) > Math.cos((25 * Math.PI) / 180));
  const glowOf = (ids: number[]) => ids.flatMap((i) => [tris[i].a, tris[i].b, tris[i].c].flatMap((p) => [p.x, p.y, p.z]));
  // a facet of a curved face is a small flat patch inside a large smooth region; a real
  // planar face may run smoothly into a fillet but still carries most of that region's area
  const areaOf = (ids: number[]) => ids.reduce((s, i) => s + tris[i].area, 0);
  const curved = smooth.some((i) => tris[i].n.dot(n0) < Math.cos((5 * Math.PI) / 180)) && areaOf(planar) < 0.25 * areaOf(smooth);
  if (!curved) {
    let A = 0;
    const c = new THREE.Vector3();
    for (const i of planar) { A += tris[i].area; c.addScaledVector(tris[i].a.clone().add(tris[i].b).add(tris[i].c).divideScalar(3), tris[i].area); }
    c.divideScalar(A);
    const fr = frameOf(n0.clone().multiplyScalar(n0.dot(tris[seed].a)), n0);
    return { ent: { kind: 'plane', frame: { ...fr, origin: t3(c) }, centroid: t3(c), pick: { hint, as: 'face' } }, glow: glowOf(planar) };
  }
  // cylinder: facet normals all ⟂ axis → axis from their pairwise cross products
  const ns = smooth.map((i) => tris[i].n);
  const ax = new THREE.Vector3();
  for (let i = 1; i < ns.length; i++) {
    const c = new THREE.Vector3().crossVectors(ns[0], ns[i]);
    if (c.length() < 1e-4) continue;
    if (ax.lengthSq() && c.dot(ax) < 0) c.negate();
    ax.add(c);
  }
  if (ax.lengthSq() < 1e-12) return null;
  ax.normalize();
  const pts = smooth.flatMap((i) => [tris[i].a, tris[i].b, tris[i].c]);
  const { x, y } = basis(ax);
  const fit = fitCircle2(pts.map((p) => ({ x: p.dot(x), y: p.dot(y) })));
  if (!fit || fit.res > Math.max(0.05, fit.r * 0.05)) return null;
  const axisPt = x.clone().multiplyScalar(fit.cx).addScaledVector(y, fit.cy);
  // put the axis point at the middle of the face along the axis
  const along = pts.map((p) => p.dot(ax));
  axisPt.addScaledVector(ax, (Math.min(...along) + Math.max(...along)) / 2);
  return { ent: { kind: 'cylinder', p: t3(axisPt), d: t3(ax), r: r6(fit.r), pick: { hint, as: 'face' } }, glow: glowOf(smooth) };
}

/** triangles + vertex→triangle map, cached per geometry (hover picking runs on every move) */
const meshCache = new WeakMap<THREE.BufferGeometry, { tris: Tri[]; byVert: Map<string, number[]> }>();
function meshOf(g: THREE.BufferGeometry) {
  let m = meshCache.get(g);
  if (!m) {
    const tris = trisOf(g);
    const byVert = new Map<string, number[]>();
    tris.forEach((t, i) => { for (const p of [t.a, t.b, t.c]) { const k = k3(p); const l = byVert.get(k); if (l) l.push(i); else byVert.set(k, [i]); } });
    m = { tris, byVert };
    meshCache.set(g, m);
  }
  return m;
}

/** Short human label of a reference. */
export function refLabel(e: RefEntity, language: string): string {
  if (e.label) return e.label;
  const T = (tr: string, en: string) => t12(language, en, tr);
  switch (e.kind) {
    case 'point': return T('Nokta', 'Point');
    case 'line': return e.a ? T('Kenar', 'Edge') : T('Çizgi', 'Line');
    case 'curve': return T('Eğri kenar', 'Curved edge');
    case 'circle': return `${T('Daire', 'Circle')} R${e.r.toFixed(2)}`;
    case 'plane': return T('Düz yüz', 'Planar face');
    case 'cylinder': return `${T('Silindir', 'Cylinder')} R${e.r.toFixed(2)}`;
  }
}
