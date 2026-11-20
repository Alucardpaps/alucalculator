/**
 * Degrees of freedom left by assembly mates, and constrained dragging.
 *
 * Every mate removes a set of translation directions and rotation axes between its two parts
 * (world frame, from the live analytic features — plane point + normal, axis point + direction):
 *
 *   coincident / distance  plane–plane      T: n          R: two axes ⊥ n         → removes 3
 *   parallel               plane/axis pair  R: two axes ⊥ d                        → 2
 *   perpendicular, angle                    R: a × b                               → 1
 *   concentric             axis–axis        T: two ⊥ axis  R: two ⊥ axis          → 4
 *   tangent                cylinder–plane   T: n          R: n × axis             → 2
 *   hinge / slider / screw                  concentric + axial T / twist R         → 5
 *   width                                   as coincident                          → 3
 *   lock                                    all                                    → 6
 *
 * A limit (range) mate removes its own DOF only when it sits on a bound: a planar distance mate
 * inside its range keeps the faces parallel (2 rotations) but leaves the gap free; an angle mate
 * inside its range removes nothing; a concentric mate with axial travel limits frees the axial
 * slide until a limit is reached.
 *
 * Remaining DOF = 6 − rank(T rows) − rank(R rows) over the active mates of the part — the usual
 * small-motion (screw-free) count used by SolidWorks' "under defined" status. Dragging a mated
 * part projects the mouse translation onto the free translation directions, then the mate solve
 * runs again so limits clamp and the mates stay satisfied.
 *
 * Methodology — Scientific Tier: constraint counting on the rigid-body twist space (Grübler /
 * Kutzbach style rank count, e.g. Shigley's "Theory of Machines and Mechanisms", ch. 1).
 */
import * as THREE from 'three';
import type { DesignPart } from '../designStore';
import type { MateConstraint, MateFeature } from './mateTypes';
import { liveFeature, toV, perpendicularTo } from './mateGeometry';
import { currentLimitValue, hasLimit } from './limitMates';

type V = THREE.Vector3;

const isLive = (m: MateConstraint) => m.active !== false && !m.suppressed;
const dirOf = (f: MateFeature): V => (f.kind === 'planar-face' ? toV(f.normal) : f.kind === 'hole-axis' ? toV(f.axis) : toV(f.direction)).normalize();
const isPlane = (f: MateFeature) => f.kind === 'planar-face';
const isLine = (f: MateFeature) => f.kind !== 'planar-face';
const perp2 = (d: V): [V, V] => { const a = perpendicularTo(d).normalize(); return [a, new THREE.Vector3().crossVectors(d, a).normalize()]; };
const X = () => new THREE.Vector3(1, 0, 0), Y = () => new THREE.Vector3(0, 1, 0), Z = () => new THREE.Vector3(0, 0, 1);

/** Limit bound tolerance (mm / degrees). */
const AT_BOUND = 0.05;

/** Position along the shared axis of a concentric mate, mm (B relative to A). */
export function axialValue(mate: MateConstraint, A: DesignPart, B: DesignPart): number | null {
  const fA = liveFeature(A, mate.featureA), fB = liveFeature(B, mate.featureB);
  if (fA.kind !== 'hole-axis' || fB.kind !== 'hole-axis') return null;
  return toV(fA.axis).normalize().dot(toV(fB.center).sub(toV(fA.center)));
}

/** Current value of a limitable mate, whatever its kind (distance mm, angle °, concentric axial mm). */
export function limitValue(mate: MateConstraint, A: DesignPart, B: DesignPart): number | null {
  if (mate.kind === 'concentric') return axialValue(mate, A, B);
  return currentLimitValue(mate, A, B);
}

function onBound(mate: MateConstraint, A: DesignPart, B: DesignPart): boolean {
  if (!hasLimit(mate)) return true;
  const v = limitValue(mate, A, B);
  if (v === null) return true;
  return (mate.limitMin !== undefined && v <= mate.limitMin + AT_BOUND) || (mate.limitMax !== undefined && v >= mate.limitMax - AT_BOUND);
}

/** Directions one mate removes between its parts (world frame); null when the pair does not fit. */
export function mateRows(mate: MateConstraint, A: DesignPart, B: DesignPart, rangesFree = false): { t: V[]; r: V[] } | null {
  const fA = liveFeature(A, mate.featureA), fB = liveFeature(B, mate.featureB);
  const a = dirOf(fA), b = dirOf(fB);
  // dragging treats a range as free in both directions: the solve afterwards clamps at the bound,
  // so a part resting on a limit can still be pulled back into the range
  const bound = rangesFree && hasLimit(mate) ? false : onBound(mate, A, B);
  switch (mate.kind) {
    case 'lock': return { t: [X(), Y(), Z()], r: [X(), Y(), Z()] };
    case 'coincident':
    case 'distance':
    case 'width': {
      if (isPlane(fA) || isPlane(fB)) {
        const n = isPlane(fA) ? a : b;
        const ranged = mate.kind === 'distance' && hasLimit(mate);
        return { t: !ranged || bound ? [n] : [], r: perp2(n) };
      }
      return null;
    }
    case 'concentric': {
      if (!isLine(fA) || !isLine(fB)) return null;
      const [e1, e2] = perp2(a);
      // a concentric mate with axial travel limits holds the axial slide at its bounds only
      const axial = hasLimit(mate) && bound ? [a] : [];
      return { t: [e1, e2, ...axial], r: [e1, e2] };
    }
    case 'hinge': { const [e1, e2] = perp2(a); return { t: [e1, e2, a], r: [e1, e2] }; }
    case 'slider': { const [e1, e2] = perp2(a); return { t: [e1, e2], r: [e1, e2, a] }; }
    case 'screw': { const [e1, e2] = perp2(a); return { t: [e1, e2, a], r: [e1, e2] }; }
    case 'parallel': {
      if (isPlane(fA) !== isPlane(fB)) {
        const k = new THREE.Vector3().crossVectors(a, b);
        return { t: [], r: [k.lengthSq() > 1e-9 ? k.normalize() : perpendicularTo(a)] };
      }
      return { t: [], r: perp2(a) };
    }
    case 'perpendicular':
    case 'angle': {
      if (mate.kind === 'angle' && hasLimit(mate) && !bound) return { t: [], r: [] };
      const k = new THREE.Vector3().crossVectors(a, b);
      return { t: [], r: [k.lengthSq() > 1e-9 ? k.normalize() : perpendicularTo(a)] };
    }
    case 'tangent': {
      const pl = isPlane(fA) ? a : b, ax = isPlane(fA) ? b : a;
      const k = new THREE.Vector3().crossVectors(pl, ax);
      return { t: [pl], r: [k.lengthSq() > 1e-9 ? k.normalize() : perpendicularTo(pl)] };
    }
    case 'end-to-slot': return { t: [X(), Y(), Z()], r: perp2(isPlane(fA) ? b : a) };
    case 'gear': return { t: [], r: [b] };
    case 'rack-pinion': return { t: [isLine(fB) ? b : perpendicularTo(a)], r: [] };
    default: return null;
  }
}

/** Orthonormal basis of the span of `rows` (Gram–Schmidt). */
function span(rows: V[]): V[] {
  const basis: V[] = [];
  for (const r of rows) {
    const v = r.clone();
    for (const e of basis) v.addScaledVector(e, -v.dot(e));
    if (v.length() > 1e-6) basis.push(v.normalize());
    if (basis.length === 3) break;
  }
  return basis;
}

/** Orthonormal complement (free directions) of a basis in 3D. */
function complement(basis: V[]): V[] {
  return span([...basis, X(), Y(), Z()]).slice(basis.length);
}

export interface PartDof {
  /** remaining degrees of freedom, 0…6 */
  dof: number;
  /** free translation directions (world) */
  tFree: V[];
  /** free rotation axes (world) */
  rFree: V[];
  fixed: boolean;
  /** mates that act on this part */
  mates: string[];
}

/** Remaining DOF of one part from its active mates (grounded / locked parts have none). */
export function partDof(parts: DesignPart[], mates: MateConstraint[], partId: string, rangesFree = false): PartDof {
  const part = parts.find((p) => p.id === partId);
  if (!part || part.grounded || part.locked) return { dof: 0, tFree: [], rFree: [], fixed: true, mates: [] };
  const t: V[] = [], r: V[] = [], used: string[] = [];
  for (const m of mates || []) {
    if (!isLive(m) || (m.partAId !== partId && m.partBId !== partId) || m.partAId === m.partBId) continue;
    const A = parts.find((p) => p.id === m.partAId), B = parts.find((p) => p.id === m.partBId);
    if (!A || !B) continue;
    const rows = mateRows(m, A, B, rangesFree);
    if (!rows) continue;
    t.push(...rows.t); r.push(...rows.r); used.push(m.id);
  }
  const tb = span(t), rb = span(r);
  return { dof: 6 - tb.length - rb.length, tFree: complement(tb), rFree: complement(rb), fixed: false, mates: used };
}

/** A mouse translation reduced to what the part's mates allow (mm, world). */
export function constrainDrag(parts: DesignPart[], mates: MateConstraint[], partId: string, delta: V): V {
  const { tFree, fixed } = partDof(parts, mates, partId, true);
  const out = new THREE.Vector3();
  if (fixed) return out;
  for (const e of tFree) out.addScaledVector(e, delta.dot(e));
  return out;
}
