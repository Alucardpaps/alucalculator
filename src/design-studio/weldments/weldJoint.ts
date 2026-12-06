/**
 * WELD JOINT FROM TWO PICKED FACES
 *
 * The user picks a planar face on member A and one on member B; the weld runs along the line
 * where those faces meet — never at an arbitrary spot:
 *  - non-parallel faces (T, corner, lap joint): fillet weld along the intersection line of the
 *    two planes, clipped to the stretch where the line lies on BOTH faces (contact);
 *  - coplanar faces with the same outward normal (plates edge to edge): butt weld along the
 *    shared boundary edge, root gap = measured distance between the edges;
 *  - anything else (parallel faces apart, faces touching face to face, faces that never meet)
 *    is rejected with a reason and no bead is placed.
 *
 * Joint geometry is stored in member A's local frame so the bead follows the members.
 *
 * Methodology:
 *  - Joint configurations and weld symbols: ISO 2553:2019 §4 (fillet / square & V butt welds);
 *    weld size sets throat a per EN 1993-1-8:2005 §4.5.2; quality limits per ISO 5817:2023.
 *  - Contact line: plane–plane intersection, clipped by point-to-triangle distance sampling
 *    with bisection refinement of the ends — Heuristic Tier (documented algorithm, regression
 *    tests in src/tests/weld-face-joint.test.ts).
 */

import * as THREE from 'three';
import type { DesignPart } from '../designStore';
import type { Point3D, PlanarFaceFeature } from '../assembly/mateTypes';
import { partQuat, partPointToWorld, partDirToWorld, worldDirToPart, toP, toV } from '../assembly/mateGeometry';

export type JointConfig = 'tee' | 'corner' | 'butt';

/** Face-based weld reference stored on a bead (all in member A's local frame, mm). */
export interface WeldJointRef {
  faceA: PlanarFaceFeature;
  faceB: PlanarFaceFeature;
  config: JointConfig;
  /** joint line ends, member-A local mm */
  startA: Point3D;
  endA: Point3D;
  /** unit leg directions, member-A local: fillet = along face A / along face B; butt = across seam / surface normal */
  legA: Point3D;
  legB: Point3D;
  /** butt welds: measured root gap between the plate edges, mm */
  rootGapMm?: number;
  /** joint line ends in member B's frame: detects any relative move of B (sliding along its face too) */
  startB?: Point3D;
  endB?: Point3D;
}

export type JointFailure =
  | 'same-part'
  | 'not-planar'
  | 'parallel-apart'
  | 'face-to-face'
  | 'no-contact'
  | 'no-corner';

export interface JointResult {
  ok: true;
  config: JointConfig;
  start: THREE.Vector3;
  end: THREE.Vector3;
  legA: THREE.Vector3;
  legB: THREE.Vector3;
  lengthMm: number;
  rootGapMm?: number;
}

export type JointOutcome = JointResult | { ok: false; reason: JointFailure };

export interface FaceSoup {
  /** triangle soup, world mm (x,y,z × 3 per triangle) */
  tris: ArrayLike<number>;
  /** outward unit normal, world */
  normal: THREE.Vector3;
  /** a point on the plane, world mm */
  origin: THREE.Vector3;
}

const V = () => new THREE.Vector3();

function triangles(s: ArrayLike<number>): [THREE.Vector3, THREE.Vector3, THREE.Vector3][] {
  const out: [THREE.Vector3, THREE.Vector3, THREE.Vector3][] = [];
  for (let i = 0; i + 8 < s.length; i += 9) {
    out.push([new THREE.Vector3(s[i], s[i + 1], s[i + 2]), new THREE.Vector3(s[i + 3], s[i + 4], s[i + 5]), new THREE.Vector3(s[i + 6], s[i + 7], s[i + 8])]);
  }
  return out;
}

const tmpTri = new THREE.Triangle();
const tmpPt = V();
/** Distance from p to the closest triangle of a soup. */
function distToSoup(p: THREE.Vector3, tris: [THREE.Vector3, THREE.Vector3, THREE.Vector3][]): number {
  let best = Infinity;
  for (const [a, b, c] of tris) {
    tmpTri.set(a, b, c);
    tmpTri.closestPointToPoint(p, tmpPt);
    const d = tmpPt.distanceTo(p);
    if (d < best) best = d;
    if (best < 1e-9) break;
  }
  return best;
}

/** Boundary edges (edges used by exactly one triangle) of a soup. */
function boundaryEdges(tris: [THREE.Vector3, THREE.Vector3, THREE.Vector3][], q = 1e-3): [THREE.Vector3, THREE.Vector3][] {
  const key = (v: THREE.Vector3) => `${Math.round(v.x / q)},${Math.round(v.y / q)},${Math.round(v.z / q)}`;
  const count = new Map<string, { a: THREE.Vector3; b: THREE.Vector3; n: number }>();
  for (const t of tris) {
    for (let k = 0; k < 3; k++) {
      const a = t[k], b = t[(k + 1) % 3];
      const ka = key(a), kb = key(b);
      const ek = ka < kb ? `${ka}|${kb}` : `${kb}|${ka}`;
      const e = count.get(ek);
      if (e) e.n++; else count.set(ek, { a, b, n: 1 });
    }
  }
  return [...count.values()].filter((e) => e.n === 1).map((e) => [e.a, e.b]);
}

/**
 * Longest stretch of the line o + s·t, s ∈ [s0, s1], on which `inside(s)` holds.
 * Sampled, then both ends refined by bisection.
 */
function longestRun(s0: number, s1: number, inside: (s: number) => boolean, n = 120): [number, number] | null {
  if (!(s1 > s0)) return null;
  const step = (s1 - s0) / n;
  let best: [number, number] | null = null;
  let runStart: number | null = null;
  let prevS = s0;
  for (let i = 0; i <= n; i++) {
    const s = s0 + i * step;
    const ok = inside(s);
    if (ok && runStart === null) runStart = i === 0 ? s : bisect(prevS, s, inside, false);
    if ((!ok || i === n) && runStart !== null) {
      const end = ok ? s : bisect(prevS, s, inside, true);
      if (!best || end - runStart > best[1] - best[0]) best = [runStart, end];
      runStart = null;
    }
    prevS = s;
  }
  return best;
}

/** Boundary between a/b where inside() flips; `fromInside` = inside(a) is true. */
function bisect(a: number, b: number, inside: (s: number) => boolean, fromInside: boolean): number {
  let lo = a, hi = b;
  for (let k = 0; k < 24; k++) {
    const m = (lo + hi) / 2;
    if (inside(m) === fromInside) lo = m; else hi = m;
  }
  return fromInside ? lo : hi;
}

/**
 * Finds the weld joint between two picked faces (world mm).
 * `tolMm` = contact tolerance, `maxGapMm` = largest butt-weld root gap accepted.
 */
export function computeFaceJoint(A: FaceSoup, B: FaceSoup, tolMm = 0.5, maxGapMm = 4): JointOutcome {
  const nA = A.normal.clone().normalize();
  const nB = B.normal.clone().normalize();
  const tA = triangles(A.tris);
  const tB = triangles(B.tris);
  if (!tA.length || !tB.length) return { ok: false, reason: 'not-planar' };
  const cos = nA.dot(nB);

  // ───────── parallel planes
  if (Math.abs(cos) > Math.cos((3 * Math.PI) / 180)) {
    const sep = Math.abs(nA.dot(V().subVectors(B.origin, A.origin)));
    if (sep > tolMm) return { ok: false, reason: 'parallel-apart' };
    if (cos < 0) return { ok: false, reason: 'face-to-face' };
    return buttJoint(tA, tB, nA, tolMm, maxGapMm);
  }

  // ───────── intersecting planes → fillet along the intersection line
  const t = V().crossVectors(nA, nB).normalize();
  // point on both planes: solve n·x = d for the two planes plus t·x = 0
  const dA = nA.dot(A.origin), dB = nB.dot(B.origin);
  const m = new THREE.Matrix3().set(nA.x, nA.y, nA.z, nB.x, nB.y, nB.z, t.x, t.y, t.z);
  const o = new THREE.Vector3(dA, dB, 0).applyMatrix3(m.clone().invert());

  const proj = (tris: typeof tA) => {
    let lo = Infinity, hi = -Infinity;
    for (const tri of tris) for (const v of tri) { const s = t.dot(V().subVectors(v, o)); lo = Math.min(lo, s); hi = Math.max(hi, s); }
    return [lo, hi] as const;
  };
  const [a0, a1] = proj(tA);
  const [b0, b1] = proj(tB);
  const s0 = Math.max(a0, b0), s1 = Math.min(a1, b1);
  const at = (s: number) => o.clone().addScaledVector(t, s);
  const onBothWithin = (tol: number) => (s: number) => { const p = at(s); return distToSoup(p, tA) <= tol && distToSoup(p, tB) <= tol; };
  const loose = longestRun(s0 - tolMm, s1 + tolMm, onBothWithin(tolMm));
  if (!loose || loose[1] - loose[0] < Math.max(1, 2 * tolMm)) return { ok: false, reason: 'no-contact' };
  // the loose run overshoots each end by up to tolMm: refine the ends where the faces truly touch
  const strict = onBothWithin(0.02);
  const sMid = (loose[0] + loose[1]) / 2;
  const run: [number, number] = strict(sMid)
    ? [bisect(sMid, loose[0], strict, true), bisect(sMid, loose[1], strict, true)]
    : [loose[0] + tolMm, loose[1] - tolMm];
  if (run[0] > run[1]) run.reverse();

  // leg on face A points the way B faces (into the open corner), and vice versa
  const legA = nB.clone().addScaledVector(nA, -nB.dot(nA)).normalize();
  const legB = nA.clone().addScaledVector(nB, -nA.dot(nB)).normalize();
  const mid = at((run[0] + run[1]) / 2);
  const probe = Math.max(0.5, 2 * tolMm);
  const faceAOnCornerSide = distToSoup(mid.clone().addScaledVector(legA, probe), tA) <= tolMm;
  const faceBOnCornerSide = distToSoup(mid.clone().addScaledVector(legB, probe), tB) <= tolMm;
  if (!faceAOnCornerSide || !faceBOnCornerSide) return { ok: false, reason: 'no-corner' };

  // tee: the line crosses face A (it continues on the far side); corner: it runs along A's edge
  const crossesA = distToSoup(mid.clone().addScaledVector(legA, -probe), tA) <= tolMm;
  const crossesB = distToSoup(mid.clone().addScaledVector(legB, -probe), tB) <= tolMm;
  const config: JointConfig = crossesA || crossesB ? 'tee' : 'corner';

  return { ok: true, config, start: at(run[0]), end: at(run[1]), legA, legB, lengthMm: run[1] - run[0] };
}

function buttJoint(tA: [THREE.Vector3, THREE.Vector3, THREE.Vector3][], tB: [THREE.Vector3, THREE.Vector3, THREE.Vector3][], n: THREE.Vector3, tolMm: number, maxGapMm: number): JointOutcome {
  const eA = boundaryEdges(tA);
  const eB = boundaryEdges(tB);
  // an edge faces the other plate when a parallel edge of it runs within the root gap and the two overlap
  const lineDist = (p: THREE.Vector3, a: THREE.Vector3, b: THREE.Vector3) => new THREE.Line3(a, b).closestPointToPoint(p, false, V()).distanceTo(p);
  const near = (e: [THREE.Vector3, THREE.Vector3], others: [THREE.Vector3, THREE.Vector3][]) =>
    others.some(([a, b]) => {
      const d = V().subVectors(b, a).normalize();
      if (Math.abs(d.dot(V().subVectors(e[1], e[0]).normalize())) < 0.999) return false;
      if (lineDist(e[0], a, b) > maxGapMm || lineDist(e[1], a, b) > maxGapMm) return false;
      const sE = [d.dot(V().subVectors(e[0], a)), d.dot(V().subVectors(e[1], a))];
      const len = a.distanceTo(b);
      return Math.max(sE[0], sE[1]) > 1e-6 && Math.min(sE[0], sE[1]) < len - 1e-6;
    });
  const mA = eA.filter((e) => near(e, eB));
  const mB = eB.filter((e) => near(e, eA));
  if (!mA.length || !mB.length) return { ok: false, reason: 'no-contact' };

  const longest = [...mA].sort((x, y) => y[1].distanceTo(y[0]) - x[1].distanceTo(x[0]))[0];
  const t = V().subVectors(longest[1], longest[0]).normalize();
  const keep = (list: [THREE.Vector3, THREE.Vector3][]) => list.filter(([a, b]) => Math.abs(V().subVectors(b, a).normalize().dot(t)) > 0.999);
  const sA = keep(mA), sB = keep(mB);
  if (!sA.length || !sB.length) return { ok: false, reason: 'no-contact' };
  const o = longest[0].clone();
  const range = (list: [THREE.Vector3, THREE.Vector3][]) => {
    let lo = Infinity, hi = -Infinity;
    for (const [a, b] of list) for (const v of [a, b]) { const s = t.dot(V().subVectors(v, o)); lo = Math.min(lo, s); hi = Math.max(hi, s); }
    return [lo, hi] as const;
  };
  const [a0, a1] = range(sA);
  const [b0, b1] = range(sB);
  const s0 = Math.max(a0, b0), s1 = Math.min(a1, b1);
  if (s1 - s0 < Math.max(1, 2 * tolMm)) return { ok: false, reason: 'no-contact' };

  // across-seam direction (in the plate plane), pointing from A to B; seam centre between the edges
  const u = V().crossVectors(n, t).normalize();
  const offA = sA.reduce((acc, [a]) => acc + u.dot(V().subVectors(a, o)), 0) / sA.length;
  const offB = sB.reduce((acc, [a]) => acc + u.dot(V().subVectors(a, o)), 0) / sB.length;
  const across = offB >= offA ? u : u.clone().negate();
  const gap = Math.abs(offB - offA);
  const centre = o.clone().addScaledVector(u, (offA + offB) / 2);
  const start = centre.clone().addScaledVector(t, s0);
  const end = centre.clone().addScaledVector(t, s1);
  return { ok: true, config: 'butt', start, end, legA: across, legB: n.clone(), lengthMm: s1 - s0, rootGapMm: Math.round(gap * 100) / 100 };
}

// ───────────────────────────── frames ─────────────────────────────

/** World point (mm) → member-local mm (inverse of partPointToWorld). */
export function worldPointToPart(part: DesignPart, p: THREE.Vector3): THREE.Vector3 {
  const pos = part.position || { x: 0, y: 0, z: 0 };
  const s = new THREE.Vector3(part.scale?.x || 1, part.scale?.y || 1, part.scale?.z || 1);
  return p.clone().sub(new THREE.Vector3(pos.x, pos.y, pos.z)).applyQuaternion(partQuat(part).invert()).divide(s);
}

/** Converts a world-space joint result to the stored reference (member-A frame). */
export function jointToRef(partA: DesignPart, faceA: PlanarFaceFeature, faceB: PlanarFaceFeature, j: JointResult, partB?: DesignPart): WeldJointRef {
  const r = (v: THREE.Vector3) => ({ x: Math.round(v.x * 1e4) / 1e4, y: Math.round(v.y * 1e4) / 1e4, z: Math.round(v.z * 1e4) / 1e4 });
  return {
    faceA,
    faceB,
    config: j.config,
    startA: r(worldPointToPart(partA, j.start)),
    endA: r(worldPointToPart(partA, j.end)),
    legA: r(worldDirToPart(partA, j.legA)),
    legB: r(worldDirToPart(partA, j.legB)),
    ...(j.rootGapMm !== undefined ? { rootGapMm: j.rootGapMm } : {}),
    ...(partB ? { startB: r(worldPointToPart(partB, j.start)), endB: r(worldPointToPart(partB, j.end)) } : {}),
  };
}

export interface LiveJoint {
  start: THREE.Vector3;
  end: THREE.Vector3;
  legA: THREE.Vector3;
  legB: THREE.Vector3;
  lengthMm: number;
  /** false when member B's face has moved off the joint line */
  attached: boolean;
}

/** The joint for the members' current poses (world mm); the bead rides on member A. */
export function liveJoint(ref: WeldJointRef, partA: DesignPart, partB: DesignPart | undefined, tolMm = 1): LiveJoint {
  const start = partPointToWorld(partA, ref.startA);
  const end = partPointToWorld(partA, ref.endA);
  const legA = partDirToWorld(partA, ref.legA);
  const legB = partDirToWorld(partA, ref.legB);
  let attached = !!partB;
  if (partB) {
    const o = partPointToWorld(partB, ref.faceB.origin);
    const n = partDirToWorld(partB, ref.faceB.normal, true);
    attached = Math.abs(n.dot(V().subVectors(start, o))) <= tolMm && Math.abs(n.dot(V().subVectors(end, o))) <= tolMm;
    if (attached && ref.startB && ref.endB) {
      attached = partPointToWorld(partB, ref.startB).distanceTo(start) <= tolMm && partPointToWorld(partB, ref.endB).distanceTo(end) <= tolMm;
    }
  }
  return { start, end, legA, legB, lengthMm: start.distanceTo(end), attached };
}

export { toP, toV };
