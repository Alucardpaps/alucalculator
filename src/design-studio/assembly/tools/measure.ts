/**
 * Measure between any two picked entities (point, edge, face, axis): minimum distance,
 * angle and component deltas. Pure closed-form geometry, all values in mm / degrees.
 *
 * - point: a world point
 * - edge: a finite segment a → b
 * - axis: an infinite line (cylinder / hole axis) through `origin` along `dir`
 * - face: an infinite plane through `origin` with `normal` (planar faces)
 * Angles between directions are reported as the acute angle (0…90°) because edges, axes and
 * face normals carry no preferred sign; the angle line↔plane is 90° − angle(line, normal).
 */
export type V3 = [number, number, number];

export type MeasureEntity =
  | { kind: 'point'; p: V3 }
  | { kind: 'edge'; a: V3; b: V3 }
  | { kind: 'axis'; origin: V3; dir: V3 }
  | { kind: 'face'; origin: V3; normal: V3 };

export interface MeasureResult {
  /** minimum distance between the two entities, mm */
  distanceMm: number;
  /** closest points on each entity (plane / infinite line points when they are not unique) */
  pointA: V3;
  pointB: V3;
  /** acute angle between the entities' directions, degrees; null for point measurements */
  angleDeg: number | null;
  /** B − A at the closest points */
  delta: V3;
  /** the entities are parallel (distance is then the constant gap) */
  parallel: boolean;
}

const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, k: number): V3 => [a[0] * k, a[1] * k, a[2] * k];
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const unit = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

interface Line { p: V3; d: V3; finite: boolean; len: number }
const lineOf = (e: MeasureEntity): Line | null => {
  if (e.kind === 'edge') { const d = sub(e.b, e.a); return { p: e.a, d: unit(d), finite: true, len: len(d) }; }
  if (e.kind === 'axis') return { p: e.origin, d: unit(e.dir), finite: false, len: Infinity };
  return null;
};

const acute = (a: V3, b: V3) => (Math.acos(Math.min(1, Math.abs(dot(unit(a), unit(b))))) * 180) / Math.PI;
const EPS = 1e-9;

function pointOnLine(l: Line, p: V3): { t: number; q: V3 } {
  let t = dot(sub(p, l.p), l.d);
  if (l.finite) t = Math.min(l.len, Math.max(0, t));
  return { t, q: add(l.p, mul(l.d, t)) };
}

/** Closest points of two (possibly finite) lines — Ericson, Real-Time Collision Detection §5.1.9. */
function lineLine(A: Line, B: Line): { pa: V3; pb: V3; parallel: boolean } {
  const r = sub(A.p, B.p);
  const a = 1, e = 1, b = dot(A.d, B.d), c = dot(A.d, r), f = dot(B.d, r);
  const den = a * e - b * b;
  const clampT = (t: number, l: Line) => (l.finite ? Math.min(l.len, Math.max(0, t)) : t);
  let s: number, t: number;
  const parallel = den < EPS;
  if (parallel) {
    t = f / e;
    t = clampT(t, B);
    s = clampT(-c + b * t, A);
    t = clampT((b * s + f) / e, B);
  } else {
    s = clampT((b * f - c * e) / den, A);
    t = (b * s + f) / e;
    const tc = clampT(t, B);
    if (tc !== t) { t = tc; s = clampT((b * t - c) / a, A); }
  }
  return { pa: add(A.p, mul(A.d, s)), pb: add(B.p, mul(B.d, t)), parallel };
}

export function measureEntities(A: MeasureEntity, B: MeasureEntity): MeasureResult {
  const done = (pa: V3, pb: V3, angleDeg: number | null, parallel: boolean): MeasureResult => ({
    distanceMm: len(sub(pb, pa)), pointA: pa, pointB: pb, angleDeg, delta: sub(pb, pa), parallel,
  });
  // order so that point < edge/axis < face
  const rank = (e: MeasureEntity) => (e.kind === 'point' ? 0 : e.kind === 'face' ? 2 : 1);
  if (rank(A) > rank(B)) {
    const r = measureEntities(B, A);
    return { ...r, pointA: r.pointB, pointB: r.pointA, delta: mul(r.delta, -1) };
  }

  if (A.kind === 'point' && B.kind === 'point') return done(A.p, B.p, null, false);
  if (A.kind === 'point') {
    if (B.kind === 'face') {
      const n = unit(B.normal);
      return done(A.p, sub(A.p, mul(n, dot(sub(A.p, B.origin), n))), null, false);
    }
    const l = lineOf(B)!;
    return done(A.p, pointOnLine(l, A.p).q, null, false);
  }
  if (B.kind === 'face') {
    const n = unit(B.normal);
    if (A.kind === 'face') {
      const ang = acute(A.normal, B.normal);
      const parallel = ang < 1e-6;
      const o = A.origin;
      const q = parallel ? sub(o, mul(n, dot(sub(o, B.origin), n))) : o;
      return done(o, parallel ? q : o, ang, parallel);
    }
    const l = lineOf(A)!;
    const lineVsNormal = acute(l.d, n);
    const ang = 90 - lineVsNormal;
    const parallel = Math.abs(dot(l.d, n)) < 1e-9;
    const ends: V3[] = l.finite ? [l.p, add(l.p, mul(l.d, l.len))] : [l.p];
    const sd = ends.map((p) => dot(sub(p, B.origin), n));
    // crossing finite edge, or any infinite non-parallel line, touches the plane
    const crosses = !parallel && (!l.finite || (sd[0] <= 0 && sd[1] >= 0) || (sd[0] >= 0 && sd[1] <= 0));
    if (crosses) {
      const s = -dot(sub(l.p, B.origin), n) / dot(l.d, n);
      const hit = add(l.p, mul(l.d, s));
      return done(hit, hit, ang, false);
    }
    const best = ends.reduce((m, p, i) => (Math.abs(sd[i]) < Math.abs(sd[m]) ? i : m), 0);
    const p = ends[best];
    return done(p, sub(p, mul(n, sd[best])), ang, parallel);
  }
  // line vs line
  const la = lineOf(A)!, lb = lineOf(B)!;
  const { pa, pb, parallel } = lineLine(la, lb);
  return done(pa, pb, acute(la.d, lb.d), parallel);
}
