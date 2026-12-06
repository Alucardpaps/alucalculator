/**
 * Curve tessellation for the Part Studio mesh kernel.
 *
 * Circles and arcs become polygons before the boolean kernel sees them. The segment count
 * follows a chordal-deviation tolerance (the largest gap between the true arc and its chord,
 * the sagitta s = r·(1 − cos(θ/2))), so a Ø10 hole and a Ø500 disc both look round, clamped
 * between a minimum (small holes stay round) and a cap (large parts stay light), and rounded
 * up to a multiple of 4 so the quadrant points are always vertices (exact bounding boxes,
 * tangent contacts line up).
 *
 * Methodology — Scientific Tier: chordal-deviation curve discretisation, as used by CAD
 * tessellators (e.g. OpenCascade BRepMesh "deflection"); see Piegl & Tiller, "The NURBS Book",
 * 2nd ed. (1997), §5.6 on chord-height tolerance.
 */

export type TessQuality = 'coarse' | 'normal' | 'fine';

export const TESS_QUALITIES: TessQuality[] = ['coarse', 'normal', 'fine'];

interface TessSpec { chord: number; min: number; max: number }

/** chord tolerance in mm; min / max segments per full turn */
export const TESS_SPEC: Record<TessQuality, TessSpec> = {
  coarse: { chord: 0.05, min: 24, max: 96 },
  normal: { chord: 0.005, min: 64, max: 256 },
  fine: { chord: 0.001, min: 96, max: 512 },
};

let current: TessQuality = 'normal';

export const getTessQuality = (): TessQuality => current;

export function setTessQuality(q: TessQuality) {
  if (TESS_SPEC[q]) current = q;
}

/** Run `fn` with a temporary quality (e.g. 'fine' for STL export), restoring the previous one. */
export function withTessQuality<T>(q: TessQuality, fn: () => T): T {
  const prev = current;
  setTessQuality(q);
  try { return fn(); } finally { current = prev; }
}

/** Segments for a full 360° turn of radius `r` (mm) at quality `q`. */
export function segmentsPerTurn(r: number, q: TessQuality = current): number {
  const s = TESS_SPEC[q];
  if (!(r > 0)) return s.min;
  const ratio = Math.min(1, s.chord / r);
  const step = 2 * Math.acos(1 - ratio); // arc angle whose sagitta equals the chord tolerance
  const n = step > 0 ? Math.ceil((2 * Math.PI) / step) : s.max;
  const clamped = Math.min(s.max, Math.max(s.min, n));
  return Math.ceil(clamped / 4) * 4;
}

/** Segments for an arc of `sweep` radians. */
export function segmentsForArc(r: number, sweep: number, q: TessQuality = current): number {
  return Math.max(2, Math.ceil((Math.abs(sweep) / (2 * Math.PI)) * segmentsPerTurn(r, q)));
}
