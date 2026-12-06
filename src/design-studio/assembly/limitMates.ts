/**
 * Limit mates: a distance / angle mate with `limitMin` / `limitMax` leaves the parts free
 * inside the range and only acts at the nearest bound once the range is left; drivable motion
 * mates (hinge, slider, screw) clamp their `drive` value into the range.
 *
 * The range test runs on the live geometry: inactive limits are dropped from the solve, the
 * remaining mates are solved, and any limit that the result violates is re-added at its bound
 * (up to a few rounds). Units: distance / slider travel mm, angle / hinge / screw degrees.
 */
import type { DesignPart } from '../designStore';
import type { MateConstraint, MateFeature, MateSolveResult } from './mateTypes';
import { liveFeature, toV } from './mateGeometry';

type Solver = (parts: DesignPart[], mates: MateConstraint[], groundId?: string) => { parts: DesignPart[]; result: MateSolveResult };

export const hasLimit = (m: MateConstraint): boolean => m.limitMin !== undefined || m.limitMax !== undefined;
const isDriveKind = (m: MateConstraint) => m.kind === 'hinge' || m.kind === 'slider' || m.kind === 'screw';
/** Concentric axial travel limits are clamped inside the solver's concentric step (no iteration needed). */
const isSolverClamped = (m: MateConstraint) => m.kind === 'concentric';

const clamp = (v: number, lo?: number, hi?: number) => Math.min(hi ?? Infinity, Math.max(lo ?? -Infinity, v));

const dirOf = (f: MateFeature) => (f.kind === 'planar-face' ? toV(f.normal) : f.kind === 'hole-axis' ? toV(f.axis) : toV(f.direction)).normalize();

/** Current value of a limitable mate: plane gap (mm) for distance, angle (deg) for angle. */
export function currentLimitValue(mate: MateConstraint, A: DesignPart, B: DesignPart): number | null {
  const fA = liveFeature(A, mate.featureA), fB = liveFeature(B, mate.featureB);
  if (mate.kind === 'distance' && fA.kind === 'planar-face' && fB.kind === 'planar-face') {
    // signed: a face pushed through the other face is a negative gap (below any positive minimum)
    return dirOf(fA).dot(toV(fB.origin).sub(toV(fA.origin)));
  }
  if (mate.kind === 'angle') {
    return (Math.acos(Math.max(-1, Math.min(1, dirOf(fA).dot(dirOf(fB))))) * 180) / Math.PI;
  }
  return null;
}

const EPS = 1e-3;
const outside = (v: number, m: MateConstraint) => (m.limitMin !== undefined && v < m.limitMin - EPS) || (m.limitMax !== undefined && v > m.limitMax + EPS);
/** The mate pinned to its nearest bound. */
const atBound = (m: MateConstraint, v: number): MateConstraint => {
  const b = clamp(v, m.limitMin, m.limitMax);
  return m.kind === 'angle' ? { ...m, angle: b, limitMin: undefined, limitMax: undefined } : { ...m, offset: b, limitMin: undefined, limitMax: undefined };
};

export function solveWithLimits(core: Solver, parts: DesignPart[], mates: MateConstraint[], groundId?: string): { parts: DesignPart[]; result: MateSolveResult; limitsHit: string[] } {
  const live = (m: MateConstraint) => m.active !== false && !m.suppressed;
  const limited = mates.filter((m) => hasLimit(m) && live(m) && !isDriveKind(m) && !isSolverClamped(m));
  // drive clamping needs no iteration
  const base = mates.map((m) => (isDriveKind(m) && hasLimit(m) && m.drive !== undefined ? { ...m, drive: clamp(m.drive, m.limitMin, m.limitMax) } : m));
  if (!limited.length) {
    const r = core(parts, base, groundId);
    return { ...r, limitsHit: [] };
  }
  const get = (list: DesignPart[], id: string) => list.find((p) => p.id === id);
  const pinned = new Map<string, number>();
  // start with every limit free, judged on the incoming pose
  let cur = parts;
  for (const m of limited) {
    const A = get(parts, m.partAId), B = get(parts, m.partBId);
    const v = A && B ? currentLimitValue(m, A, B) : null;
    if (v !== null && outside(v, m)) pinned.set(m.id, v);
  }
  let out: { parts: DesignPart[]; result: MateSolveResult } = { parts, result: { success: true, message: '', appliedMates: 0, overconstrainedMates: [] } };
  for (let round = 0; round < 4; round++) {
    const list = base.flatMap((m) => {
      if (!limited.some((l) => l.id === m.id)) return [m];
      const v = pinned.get(m.id);
      if (v !== undefined) return [atBound(m, v)];
      // inside its range a plane–plane distance mate still keeps the faces parallel (only the gap is free)
      if (m.kind === 'distance' && m.featureA.kind === 'planar-face' && m.featureB.kind === 'planar-face') {
        return [{ ...m, kind: 'parallel' as const, flip: false, limitMin: undefined, limitMax: undefined }];
      }
      return [];
    });
    out = core(cur, list, groundId);
    let changed = false;
    for (const m of limited) {
      if (pinned.has(m.id)) continue;
      const A = get(out.parts, m.partAId), B = get(out.parts, m.partBId);
      const v = A && B ? currentLimitValue(m, A, B) : null;
      if (v !== null && outside(v, m)) { pinned.set(m.id, v); changed = true; }
    }
    if (!changed) break;
    cur = parts;
  }
  return { ...out, limitsHit: [...pinned.keys()] };
}
