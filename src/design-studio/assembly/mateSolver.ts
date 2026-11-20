/**
 * 3D Assembly Kinematic Mate Solver
 *
 * Deterministic rigid-body solver for SolidWorks / Inventor style mates:
 *  - standard: concentric, coincident, distance, angle, parallel, perpendicular, tangent, lock
 *  - advanced: width, end-to-slot
 *  - mechanical (motion): hinge, slider, screw, gear, rack-pinion
 *
 * Each pass walks the mates outward from the grounded part. While a part is being positioned
 * its already-satisfied mates are remembered as locks: later rotations only turn about a locked
 * axis (through a point on it) and later translations are solved minimum-norm with the locked
 * directions held at zero, so a second mate no longer undoes the first. Several passes converge
 * chained assemblies; mates that still move in the last pass are reported as over-constrained.
 *
 * Methodology: rigid-body kinematics (rotation-minimising alignment, minimum-norm least
 * squares for translations) — Scientific Tier; gear / rack / screw couplings use the ideal
 * kinematic relations θB = −i·θA, s = r·θ, s = P·θ/2π. Regression tests:
 * src/tests/cad-assembly-mates.test.ts, design-studio-mates-and-fasteners.test.ts,
 * assembly-mates-motion.test.ts.
 */

import * as THREE from 'three';
import type { DesignPart } from '../designStore';
import type {
  MateConstraint,
  MateSolveResult,
  MateFeature,
  HoleAxisFeature,
  PlanarFaceFeature,
  SlotChannelFeature,
} from './mateTypes';
import {
  toV, toP, partQuat, setPartQuat, partDirToWorld, worldDirToPart, rotatePartAbout,
  twistAngle, perpendicularTo, liveFeature,
} from './mateGeometry';

import { hasLimit, solveWithLimits } from './limitMates';

const PASSES = 8;
const TOL_MM = 0.02;
const TOL_RAD = (0.02 * Math.PI) / 180;

type V = THREE.Vector3;
interface Lock { dirs: { d: V; p: V }[]; rows: V[] }
interface Row { n: V; d: number }

const isAxis = (f: MateFeature): f is HoleAxisFeature => f.kind === 'hole-axis';
const isPlane = (f: MateFeature): f is PlanarFaceFeature => f.kind === 'planar-face';
const isSlot = (f: MateFeature): f is SlotChannelFeature => f.kind === 'slot-channel';

/** Line feature (axis or slot centre line): point + direction. */
function lineOf(f: MateFeature): { p: V; d: V } | null {
  if (isAxis(f)) return { p: toV(f.center), d: toV(f.axis).normalize() };
  if (isSlot(f)) return { p: toV(f.center), d: toV(f.direction).normalize() };
  return null;
}

/** Direction carried by a feature: plane normal, axis / slot direction. */
function dirOf(f: MateFeature): V {
  if (isPlane(f)) return toV(f.normal).normalize();
  if (isAxis(f)) return toV(f.axis).normalize();
  return toV(f.direction).normalize();
}

/** Minimum-norm t with nᵢ·t = dᵢ (regularised normal equations, m ≤ 9). */
function solveRows(rows: Row[]): V {
  const m = rows.length;
  if (!m) return new THREE.Vector3();
  const G: number[][] = rows.map((a) => rows.map((b) => a.n.dot(b.n)));
  for (let i = 0; i < m; i++) G[i][i] += 1e-9;
  const y = rows.map((r) => r.d);
  // Gauss-Jordan with partial pivoting
  const M = G.map((r, i) => [...r, y[i]]);
  for (let c = 0; c < m; c++) {
    let p = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[p][c])) p = r;
    if (Math.abs(M[p][c]) < 1e-15) continue;
    [M[c], M[p]] = [M[p], M[c]];
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const k = M[r][c] / M[c][c];
      for (let j = c; j <= m; j++) M[r][j] -= k * M[c][j];
    }
  }
  const t = new THREE.Vector3();
  for (let i = 0; i < m; i++) if (Math.abs(M[i][i]) > 1e-15) t.addScaledVector(rows[i].n, M[i][m] / M[i][i]);
  return t;
}

/**
 * Prepares a newly created mate: captures the reference directions that motion mates measure
 * their rotation from, the lock pose and the rack start position. Call once when committing.
 */
export function prepareMate(mate: MateConstraint, parts: DesignPart[]): MateConstraint {
  const A = parts.find((p) => p.id === mate.partAId);
  const B = parts.find((p) => p.id === mate.partBId);
  if (!A || !B) return mate;
  const out: MateConstraint = { ...mate };
  const fA = liveFeature(A, mate.featureA);
  const fB = liveFeature(B, mate.featureB);
  const posA = toV(A.position), posB = toV(B.position);

  if (mate.kind === 'lock') {
    const qA = partQuat(A);
    const inv = qA.clone().invert();
    const rel = partQuat(B).premultiply(inv);
    out.lockPose = { position: toP(posB.clone().sub(posA).applyQuaternion(inv)), quaternion: [rel.x, rel.y, rel.z, rel.w] };
  }
  if (mate.kind === 'angle' && out.angle === undefined) {
    out.angle = (Math.acos(Math.max(-1, Math.min(1, dirOf(fA).dot(dirOf(fB))))) * 180) / Math.PI;
  }
  if (mate.kind === 'hinge' || mate.kind === 'slider' || mate.kind === 'screw') {
    const p = perpendicularTo(dirOf(fA));
    out.refA = toP(worldDirToPart(A, p));
    out.refB = toP(worldDirToPart(B, p));
  }
  if (mate.kind === 'gear' || mate.kind === 'rack-pinion') {
    const pa = perpendicularTo(dirOf(fA));
    out.refA = toP(worldDirToPart(A, pa));
    out.wRefA = toP(pa);
    if (mate.kind === 'gear') {
      const pb = perpendicularTo(dirOf(fB));
      out.refB = toP(worldDirToPart(B, pb));
      out.wRefB = toP(pb);
      if (out.ratio === undefined && isAxis(fA) && isAxis(fB) && fB.radius > 0) out.ratio = fA.radius / fB.radius;
    } else {
      if (out.ratio === undefined && isAxis(fA)) out.ratio = fA.radius;
      out.travel0 = rackDir(fA, fB).dot(posB);
    }
  }
  return out;
}

/** Rack travel direction: the rack's own axis / slot, or the face direction ⊥ pinion axis. */
function rackDir(pinion: MateFeature, rack: MateFeature): V {
  const l = lineOf(rack);
  if (l) return l.d;
  const d = new THREE.Vector3().crossVectors(dirOf(pinion), dirOf(rack));
  return d.lengthSq() > 1e-9 ? d.normalize() : perpendicularTo(dirOf(pinion));
}

/**
 * Solves an active set of mate constraints across assembly parts.
 */
export function solveAssemblyMatesCore(
  parts: DesignPart[],
  mates: MateConstraint[],
  groundedPartId?: string,
): { parts: DesignPart[]; result: MateSolveResult } {
  if (!parts || parts.length <= 1 || !mates || mates.length === 0) {
    return {
      parts: parts ? [...parts] : [],
      result: { success: true, message: 'No active mates to solve', appliedMates: 0, overconstrainedMates: [] },
    };
  }

  const partMap = new Map<string, DesignPart>();
  for (const p of parts) {
    partMap.set(p.id, { ...p, position: { ...p.position }, rotation: { ...p.rotation }, scale: { ...(p.scale || { x: 1, y: 1, z: 1 }) } });
  }

  const rootId = groundedPartId || parts.find((p) => p.locked || p.grounded)?.id || parts[0].id;
  const isFixed = (id: string) => id === rootId || !!partMap.get(id)?.locked || !!partMap.get(id)?.grounded;
  const activeMates = mates.filter((m) => m.active !== false && !m.suppressed && partMap.has(m.partAId) && partMap.has(m.partBId) && m.partAId !== m.partBId);
  const applied = new Set<string>();
  const moved = new Map<string, number>();

  for (let pass = 0; pass < PASSES; pass++) {
    const last = pass === PASSES - 1;
    const locks = new Map<string, Lock>();
    const lockOf = (id: string) => { let l = locks.get(id); if (!l) { l = { dirs: [], rows: [] }; locks.set(id, l); } return l; };
    const positioned = new Set<string>([...partMap.keys()].filter(isFixed));

    // breadth-first from the grounded parts, then whatever is left
    const pending = [...activeMates];
    const order: MateConstraint[] = [];
    while (pending.length) {
      const i = pending.findIndex((m) => positioned.has(m.partAId) || positioned.has(m.partBId));
      const m = pending.splice(i >= 0 ? i : 0, 1)[0];
      order.push(m);
      positioned.add(m.partAId); positioned.add(m.partBId);
    }
    const placed = new Set<string>([...partMap.keys()].filter(isFixed));

    for (const mate of order) {
      const partA = partMap.get(mate.partAId)!;
      const partB = partMap.get(mate.partBId)!;
      const fastenerA = partA.kind === 'hex-bolt' || partA.kind === 'hex-nut' || partA.kind === 'washer';
      const fastenerB = partB.kind === 'hex-bolt' || partB.kind === 'hex-nut' || partB.kind === 'washer';
      const directional = mate.kind === 'gear' || mate.kind === 'rack-pinion';

      // reference / target choice (A drives the motion couplings)
      let swap: boolean;
      if (directional) swap = false;
      else if (isFixed(partA.id)) swap = false;
      else if (isFixed(partB.id)) swap = true;
      else if (!fastenerA && fastenerB) swap = false;
      else if (fastenerA && !fastenerB) swap = true;
      else swap = !placed.has(partA.id) && placed.has(partB.id);
      const ref = swap ? partB : partA;
      const target = swap ? partA : partB;
      if (isFixed(target.id)) { applied.add(mate.id); continue; }

      const before = { pos: toV(target.position), q: partQuat(target) };
      const L = lockOf(target.id);
      const ok = solveOne(mate, ref, target, swap, L, pass, activeMates);
      if (ok) applied.add(mate.id);
      placed.add(target.id);

      if (last) {
        const dp = toV(target.position).distanceTo(before.pos);
        const dq = 2 * Math.acos(Math.min(1, Math.abs(partQuat(target).dot(before.q))));
        moved.set(mate.id, Math.max(dp / TOL_MM, dq / TOL_RAD));
      }
    }
  }

  // Residual check: the passes above never move a mate whose parts are both fixed, so measure
  // the basic mates geometrically as well (direction-sign agnostic, like the mate definitions).
  const violated = new Set([...moved.entries()].filter(([, v]) => v > 1).map(([id]) => id));
  for (const mate of activeMates) {
    if (violated.has(mate.id)) continue;
    const r = mateResidual(mate, partMap.get(mate.partAId)!, partMap.get(mate.partBId)!);
    if (r && (r.mm > TOL_MM * 5 || r.rad > TOL_RAD * 5)) violated.add(mate.id);
  }
  const overconstrained = [...violated];
  return {
    parts: Array.from(partMap.values()),
    result: {
      success: overconstrained.length === 0,
      message: overconstrained.length
        ? `Solved ${applied.size} mates; ${overconstrained.length} conflict (over-constrained)`
        : `Solved ${applied.size} assembly mates successfully`,
      appliedMates: applied.size,
      overconstrainedMates: overconstrained,
    },
  };
}

/**
 * Geometric error of the basic mates (null = kind not measured here): distance error in mm and
 * angular error in rad. Used to report mates that cannot be satisfied.
 */
export function mateResidual(mate: MateConstraint, A: DesignPart, B: DesignPart): { mm: number; rad: number } | null {
  const fA = liveFeature(A, mate.featureA), fB = liveFeature(B, mate.featureB);
  const nA = dirOf(fA), nB = dirOf(fB);
  const cos = Math.min(1, Math.abs(nA.dot(nB)));
  const parallelErr = Math.acos(cos);
  if ((mate.kind === 'coincident' || mate.kind === 'distance') && isPlane(fA) && isPlane(fB)) {
    const want = mate.kind === 'distance' ? Math.abs(mate.offset ?? 10) : Math.abs(mate.offset || 0);
    const gap = Math.abs(nA.dot(toV(fB.origin).sub(toV(fA.origin))));
    return { mm: Math.abs(gap - want), rad: parallelErr };
  }
  if (mate.kind === 'concentric' && isAxis(fA) && isAxis(fB)) {
    const d = toV(fB.center).sub(toV(fA.center));
    return { mm: d.addScaledVector(nA, -d.dot(nA)).length(), rad: parallelErr };
  }
  if (mate.kind === 'parallel') return { mm: 0, rad: parallelErr };
  if (mate.kind === 'perpendicular') return { mm: 0, rad: Math.abs(Math.PI / 2 - Math.acos(Math.min(1, Math.abs(nA.dot(nB))))) };
  return null;
}

/** Solves one mate by moving `target`; returns false when the feature pair does not fit the mate. */
function solveOne(mate: MateConstraint, ref: DesignPart, target: DesignPart, swap: boolean, L: Lock, pass: number, all: MateConstraint[]): boolean {
  const rawRef = swap ? mate.featureB : mate.featureA;
  const rawTgt = swap ? mate.featureA : mate.featureB;
  const rawRef2 = swap ? mate.featureB2 : mate.featureA2;
  const rawTgt2 = swap ? mate.featureA2 : mate.featureB2;
  const fR = () => liveFeature(ref, rawRef);
  const fT = () => liveFeature(target, rawTgt);
  const flip = !!mate.flip;

  // ── primitive moves on the target, respecting the locks of this pass
  const rotateBy = (q: THREE.Quaternion, pivot: V) => rotatePartAbout(target, q, pivot);
  const align = (from: V, to: V, pivot: V) => {
    const a = from.clone().normalize(), b = to.clone().normalize();
    if (L.dirs.length === 0) {
      const dot = a.dot(b);
      if (dot > 1 - 1e-12) return;
      const q = dot < -1 + 1e-12 ? new THREE.Quaternion().setFromAxisAngle(perpendicularTo(a), Math.PI) : new THREE.Quaternion().setFromUnitVectors(a, b);
      rotateBy(q, pivot);
    } else if (L.dirs.length === 1) {
      const { d: k, p } = L.dirs[0];
      const ang = twistAngle(k, a, b);
      if (Math.abs(ang) > 1e-12 && Math.abs(a.dot(k)) < 1 - 1e-9) rotateBy(new THREE.Quaternion().setFromAxisAngle(k, ang), p);
    }
  };
  const lockDir = (d: V, p: V) => {
    const dn = d.clone().normalize();
    if (L.dirs.some((x) => Math.abs(x.d.dot(dn)) > 1 - 1e-6)) return;
    L.dirs.push({ d: dn, p: p.clone() });
  };
  const translate = (rows: Row[], lock = true) => {
    const all2 = [...L.rows.map((n) => ({ n, d: 0 })), ...rows];
    const t = solveRows(all2);
    target.position = { x: target.position.x + t.x, y: target.position.y + t.y, z: target.position.z + t.z };
    if (lock) for (const r of rows) L.rows.push(r.n.clone());
  };
  /** rotate the target about the locked axis (or freely) so the angle between dirs a (ref) and b (target) is θ */
  const toAngle = (a: V, b: V, theta: number, pivot: V) => {
    a = a.clone().normalize(); b = b.clone().normalize();
    const k = L.dirs.length ? L.dirs[0].d : new THREE.Vector3().crossVectors(b, a);
    if (L.dirs.length >= 2) return;
    if (!L.dirs.length && k.lengthSq() < 1e-12) {
      // parallel: rotate about any perpendicular
      const ax = perpendicularTo(a);
      rotateBy(new THREE.Quaternion().setFromAxisAngle(ax, -theta + Math.acos(Math.max(-1, Math.min(1, a.dot(b))))), pivot);
      return;
    }
    const kn = k.clone().normalize();
    // n(φ) = k(k·b) + cosφ (b − k(k·b)) + sinφ (k × b);  a·n(φ) = cos θ
    const kb = kn.dot(b);
    const b0 = b.clone().addScaledVector(kn, -kb);
    const c1 = a.dot(b0), c2 = a.dot(new THREE.Vector3().crossVectors(kn, b));
    const rhs = Math.cos(theta) - a.dot(kn) * kb;
    const R = Math.hypot(c1, c2);
    if (R < 1e-12) return;
    const base = Math.atan2(c2, c1);
    const dlt = Math.acos(Math.max(-1, Math.min(1, rhs / R)));
    const wrap = (x: number) => Math.atan2(Math.sin(x), Math.cos(x));
    const phi = [wrap(base + dlt), wrap(base - dlt)].sort((x, y) => Math.abs(x) - Math.abs(y))[0];
    if (Math.abs(phi) > 1e-12) rotateBy(new THREE.Quaternion().setFromAxisAngle(kn, phi), L.dirs.length ? L.dirs[0].p : pivot);
  };
  const origin = () => toV(target.position);

  const kind = mate.kind;
  const A = fR(), B0 = fT();

  // ───────── lock: rigid relative pose
  if (kind === 'lock') {
    if (!mate.lockPose) return false;
    let relQ = new THREE.Quaternion(...mate.lockPose.quaternion);
    let relP = toV(mate.lockPose.position);
    if (swap) { relQ = relQ.clone().invert(); relP = relP.clone().applyQuaternion(relQ).negate(); }
    const qR = partQuat(ref);
    setPartQuat(target, qR.clone().multiply(relQ));
    const p = relP.applyQuaternion(qR).add(toV(ref.position));
    target.position = toP(p);
    L.dirs.push({ d: new THREE.Vector3(1, 0, 0), p }, { d: new THREE.Vector3(0, 1, 0), p });
    L.rows.push(new THREE.Vector3(1, 0, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(0, 0, 1));
    return true;
  }

  // ───────── axis–axis family: concentric, hinge, slider, screw
  if ((kind === 'concentric' || kind === 'hinge' || kind === 'slider' || kind === 'screw') && lineOf(A) && lineOf(B0) && !(isSlot(A) && isSlot(B0))) {
    // legacy: bolt axis into a T-slot groove (axis points into the slot)
    if (kind === 'concentric' && (isSlot(A) || isSlot(B0))) {
      const slot = (isSlot(A) ? A : B0) as SlotChannelFeature;
      const axisIsTarget = isAxis(B0);
      const axisF = (axisIsTarget ? B0 : A) as HoleAxisFeature;
      const desired = flip ? toV(slot.normal) : toV(slot.normal).negate();
      if (axisIsTarget) align(toV(axisF.axis), desired, origin());
      else align(toV(slot.normal), toV(axisF.axis).negate(), origin());
      const lt = lineOf(fT())!, lr = lineOf(fR())!;
      const delta = lr.p.clone().sub(lt.p);
      const sd = toV(slot.direction).normalize();
      const sn = toV(slot.normal).normalize();
      const sx = new THREE.Vector3().crossVectors(sn, sd).normalize();
      translate([{ n: sn, d: delta.dot(sn) }, { n: sx, d: delta.dot(sx) }]);
      if (pass === 0) translate([{ n: sd, d: delta.dot(sd) }], false);
      lockDir(desired, lr.p);
      return true;
    }

    const la = lineOf(A)!;
    const dotAB = lineOf(B0)!.d.dot(la.d);
    const invert = flip ? dotAB >= 0 : dotAB < 0;
    const desired = invert ? la.d.clone().negate() : la.d.clone();
    align(lineOf(B0)!.d, desired, origin());
    lockDir(la.d, la.p);

    // twist about the axis: hinge / screw follow `drive`, slider stays at its captured twist
    const refA = swap ? mate.refB : mate.refA;
    const refT = swap ? mate.refA : mate.refB;
    let twistDeg: number | null = null;
    if (refA && refT && kind !== 'concentric') {
      const wa = partDirToWorld(ref, refA), wt = partDirToWorld(target, refT);
      const current = twistAngle(la.d, wa, wt);
      const want = kind === 'slider' ? 0 : mate.drive !== undefined ? ((swap ? -1 : 1) * mate.drive * Math.PI) / 180 : null;
      if (want !== null) {
        const delta = Math.atan2(Math.sin(want - current), Math.cos(want - current));
        if (Math.abs(delta) > 1e-12) rotateBy(new THREE.Quaternion().setFromAxisAngle(la.d, delta), la.p);
        twistDeg = (want * 180) / Math.PI;
      } else twistDeg = (current * 180) / Math.PI;
      if (kind === 'slider') lockDir(perpendicularTo(la.d), la.p);
    }

    const lt = lineOf(fT())!;
    const delta = la.p.clone().sub(lt.p);
    const e1 = perpendicularTo(la.d), e2 = new THREE.Vector3().crossVectors(la.d, e1);
    translate([{ n: e1, d: delta.dot(e1) }, { n: e2, d: delta.dot(e2) }]);

    // axial position along the shared axis: s = (target − ref)·axis
    const s = -delta.dot(la.d);
    const sign = swap ? -1 : 1;
    if (kind === 'hinge') {
      translate([{ n: la.d, d: sign * (mate.offset || 0) - s }]);
    } else if (kind === 'screw') {
      const turns = (twistDeg ?? 0) / 360;
      const want = sign * ((mate.offset || 0) + (mate.pitch || 1) * turns);
      translate([{ n: la.d, d: want - s }]);
    } else if (kind === 'slider') {
      if (mate.drive !== undefined) translate([{ n: la.d, d: sign * mate.drive - s }]);
    } else if (hasLimit(mate)) {
      // concentric with axial travel limits: free inside [limitMin, limitMax], clamped at the bounds.
      // value = axis_A · (centre_B − centre_A), the same measure the DOF report and the UI show
      const FA = swap ? fT() : fR(), FB = swap ? fR() : fT();
      const lA = lineOf(FA)!, lB = lineOf(FB)!;
      const v = lA.d.dot(lB.p.clone().sub(lA.p));
      const c = Math.min(mate.limitMax ?? Infinity, Math.max(mate.limitMin ?? -Infinity, v));
      const k = (swap ? -1 : 1) * lA.d.dot(la.d);
      if (Math.abs(c - v) > 1e-9 && Math.abs(k) > 1e-9) translate([{ n: la.d, d: (c - v) / k }], false);
    } else {
      const hasAxialMate = all.some((m) => m.id !== mate.id && (m.kind === 'coincident' || m.kind === 'distance' || m.kind === 'tangent' || m.kind === 'width')
        && ((m.partAId === ref.id && m.partBId === target.id) || (m.partAId === target.id && m.partBId === ref.id)));
      if (!hasAxialMate && pass === 0) translate([{ n: la.d, d: -s }], false);
    }
    return true;
  }

  // ───────── gear: θB = −ratio·θA about each part's own axis
  if (kind === 'gear') {
    if (!isAxis(A) || !isAxis(B0) || !mate.refA || !mate.refB || !mate.wRefA || !mate.wRefB) return false;
    const ax = toV(A.axis).normalize(), bx = toV(B0.axis).normalize();
    const thA = twistAngle(ax, toV(mate.wRefA), partDirToWorld(ref, mate.refA));
    const thB = twistAngle(bx, toV(mate.wRefB), partDirToWorld(target, mate.refB));
    const want = -(mate.ratio ?? 1) * thA * (flip ? -1 : 1);
    const d = Math.atan2(Math.sin(want - thB), Math.cos(want - thB));
    if (Math.abs(d) > 1e-12) rotateBy(new THREE.Quaternion().setFromAxisAngle(bx, d), toV(B0.center));
    lockDir(bx, toV(B0.center));
    return true;
  }

  // ───────── rack & pinion: s = r·θ along the rack direction
  if (kind === 'rack-pinion') {
    if (!isAxis(A) || !mate.refA || !mate.wRefA) return false;
    const ax = toV(A.axis).normalize();
    const th = twistAngle(ax, toV(mate.wRefA), partDirToWorld(ref, mate.refA));
    const dir = rackDir(A, B0);
    const want = (mate.travel0 ?? 0) + (flip ? -1 : 1) * (mate.ratio ?? A.radius) * th;
    translate([{ n: dir, d: want - dir.dot(toV(target.position)) }]);
    return true;
  }

  // ───────── planar family
  if ((kind === 'coincident' || kind === 'distance') && isPlane(A) && isPlane(B0)) {
    const nA = toV(A.normal).normalize();
    const desired = flip ? nA.clone() : nA.clone().negate();
    align(toV(B0.normal), desired, toV(B0.origin));
    lockDir(nA, toV(A.origin));
    const B = fT() as PlanarFaceFeature;
    const sign = flip ? -1 : 1;
    const off = (kind === 'distance' ? (mate.offset ?? 10) : (mate.offset || 0)) * sign;
    translate([{ n: nA, d: nA.dot(toV(A.origin).sub(toV(B.origin))) + off }]);
    return true;
  }

  if (kind === 'coincident' && ((isPlane(A) && isSlot(B0)) || (isPlane(B0) && isSlot(A)))) {
    const slot = (isSlot(A) ? A : B0) as SlotChannelFeature;
    const desired = flip ? toV(slot.normal) : toV(slot.normal).negate();
    if (isPlane(B0)) align(toV(B0.normal), desired, origin());
    else align(toV(slot.normal), toV((A as PlanarFaceFeature).normal).negate(), origin());
    const B = fT(), Ar = fR();
    const planeF = (isPlane(B) ? B : Ar) as PlanarFaceFeature;
    const slotF = (isSlot(B) ? B : Ar) as SlotChannelFeature;
    const n = toV(slotF.normal).normalize();
    const d = n.dot(toV(slotF.center).sub(toV(planeF.origin))) + (mate.offset || 0);
    translate([{ n, d: isPlane(B) ? d : -d }]);
    lockDir(n, toV(slotF.center));
    return true;
  }

  if (kind === 'parallel' || kind === 'perpendicular' || kind === 'angle') {
    const a = dirOf(A), b = dirOf(B0);
    const planeAxisMix = (isPlane(A) && !isPlane(B0)) || (!isPlane(A) && isPlane(B0));
    let theta: number;
    if (kind === 'parallel') {
      // axis ∥ plane means axis ⊥ normal
      if (planeAxisMix) theta = Math.PI / 2;
      else theta = (flip ? a.dot(b) >= 0 : a.dot(b) < 0) ? Math.PI : 0;
    } else if (kind === 'perpendicular') theta = planeAxisMix ? 0 : Math.PI / 2;
    else theta = ((mate.angle ?? 90) * Math.PI) / 180;
    if (theta === 0 || theta === Math.PI) align(b, theta === 0 ? a : a.clone().negate(), origin());
    else toAngle(a, b, theta, origin());
    lockDir(dirOf(fT()), origin());
    return true;
  }

  if (kind === 'tangent') {
    const cyl = (isAxis(A) ? A : isAxis(B0) ? B0 : null) as HoleAxisFeature | null;
    const pl = (isPlane(A) ? A : isPlane(B0) ? B0 : null) as PlanarFaceFeature | null;
    if (!cyl || !pl) return false;
    const targetIsCyl = cyl === B0;
    // axis parallel to the plane
    toAngle(dirOf(A), dirOf(B0), Math.PI / 2, origin());
    const c2 = (targetIsCyl ? fT() : fR()) as HoleAxisFeature;
    const p2 = (targetIsCyl ? fR() : fT()) as PlanarFaceFeature;
    const n = toV(p2.normal).normalize();
    const current = n.dot(toV(c2.center).sub(toV(p2.origin)));
    const want = flip ? -c2.radius : c2.radius;
    translate([{ n, d: targetIsCyl ? want - current : current - want }]);
    lockDir(n, toV(p2.origin));
    return true;
  }

  if (kind === 'width' && isPlane(A) && isPlane(B0) && rawRef2 && rawTgt2) {
    const A2 = liveFeature(ref, rawRef2), B2a = liveFeature(target, rawTgt2);
    if (!isPlane(A2) || !isPlane(B2a)) return false;
    const nA = toV(A.normal).normalize();
    const nB = toV(B0.normal).normalize();
    align(nB, nB.dot(nA) >= 0 ? nA : nA.clone().negate(), origin());
    lockDir(nA, toV(A.origin));
    const B1 = fT() as PlanarFaceFeature, B2 = liveFeature(target, rawTgt2) as PlanarFaceFeature;
    const midA = toV(A.origin).add(toV(A2.origin)).multiplyScalar(0.5);
    const midB = toV(B1.origin).add(toV(B2.origin)).multiplyScalar(0.5);
    translate([{ n: nA, d: nA.dot(midA.sub(midB)) }]);
    return true;
  }

  if (kind === 'end-to-slot') {
    const slot = (isSlot(A) ? A : isSlot(B0) ? B0 : null) as SlotChannelFeature | null;
    const face = (isPlane(A) ? A : isPlane(B0) ? B0 : null) as PlanarFaceFeature | null;
    if (!slot || !face) return false;
    const faceIsTarget = face === B0;
    if (faceIsTarget) align(toV(face.normal), flip ? toV(slot.normal) : toV(slot.normal).negate(), origin());
    else align(toV(slot.normal), flip ? toV(face.normal) : toV(face.normal).negate(), origin());
    const s2 = (faceIsTarget ? fR() : fT()) as SlotChannelFeature;
    const f2 = (faceIsTarget ? fT() : fR()) as PlanarFaceFeature;
    const delta = toV(s2.center).sub(toV(f2.origin));
    if (!faceIsTarget) delta.negate();
    translate([{ n: new THREE.Vector3(1, 0, 0), d: delta.x }, { n: new THREE.Vector3(0, 1, 0), d: delta.y }, { n: new THREE.Vector3(0, 0, 1), d: delta.z }]);
    lockDir(toV(s2.normal), toV(s2.center));
    return true;
  }

  return false;
}

export { setPartQuat };

/**
 * Solves the mates; mates with a limit range (`limitMin` / `limitMax`) stay free inside the
 * range and act at the nearest bound outside it (see limitMates.ts).
 */
export function solveAssemblyMates(
  parts: DesignPart[],
  mates: MateConstraint[],
  groundedPartId?: string,
): { parts: DesignPart[]; result: MateSolveResult } {
  if (!mates?.some(hasLimit)) return solveAssemblyMatesCore(parts, mates, groundedPartId);
  const { parts: out, result } = solveWithLimits(solveAssemblyMatesCore, parts, mates, groundedPartId);
  return { parts: out, result };
}
