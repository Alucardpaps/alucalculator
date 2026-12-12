/**
 * Simple whole-mesh deformers: twist, taper and bend along a principal axis.
 *
 * Numerical Tier: closed-form global deformations from Barr, "Global and
 * local deformations of solid primitives", SIGGRAPH 1984 (twist, taper,
 * bend). Behaviour matches the familiar "Simple Deform" modifier: the
 * deformation is measured from the mesh's minimum along the chosen axis.
 * The operator set (deform("bend"|"twist"|"taper")) was suggested by the
 * GPL-3.0 project wrong-nebula/sculta; independent implementation.
 */

import type { SectionAxis } from './meshSection';

export type DeformKind = 'twist' | 'taper' | 'bend';

export interface DeformOptions {
  kind: DeformKind;
  axis: SectionAxis;
  /** twist / bend: total angle in degrees over the axis length; taper: end scale factor (1 = none) */
  amount: number;
}

const IDX: Record<SectionAxis, [number, number, number]> = {
  // [axis, a, b] with (a, b, axis) right-handed
  x: [0, 1, 2],
  y: [1, 2, 0],
  z: [2, 0, 1],
};

/** Deforms `positions` in place. Returns the axis extent used (0 when the mesh is flat along it). */
export function deformPositions(positions: Float32Array, opts: DeformOptions): number {
  const [ax, ia, ib] = IDX[opts.axis];
  let lo = Infinity, hi = -Infinity;
  let ca = 0, cb = 0;
  const n = positions.length / 3;
  for (let i = 0; i < n; i++) {
    const h = positions[i * 3 + ax];
    if (h < lo) lo = h;
    if (h > hi) hi = h;
    ca += positions[i * 3 + ia];
    cb += positions[i * 3 + ib];
  }
  const len = hi - lo;
  if (!(len > 1e-9) || n === 0) return 0;
  ca /= n; cb /= n; // deform about the cross-section centroid

  if (opts.kind === 'twist') {
    const total = (opts.amount * Math.PI) / 180;
    for (let i = 0; i < n; i++) {
      const t = (positions[i * 3 + ax] - lo) / len;
      const th = total * t;
      const c = Math.cos(th), s = Math.sin(th);
      const a = positions[i * 3 + ia] - ca, b = positions[i * 3 + ib] - cb;
      positions[i * 3 + ia] = ca + a * c - b * s;
      positions[i * 3 + ib] = cb + a * s + b * c;
    }
  } else if (opts.kind === 'taper') {
    const end = opts.amount;
    for (let i = 0; i < n; i++) {
      const t = (positions[i * 3 + ax] - lo) / len;
      const k = 1 + (end - 1) * t;
      positions[i * 3 + ia] = ca + (positions[i * 3 + ia] - ca) * k;
      positions[i * 3 + ib] = cb + (positions[i * 3 + ib] - cb) * k;
    }
  } else {
    // Bend the axis into a circular arc in the (axis, a) plane. Arc length is
    // preserved along the neutral fibre a = ca.
    const total = (opts.amount * Math.PI) / 180;
    if (Math.abs(total) < 1e-9) return len;
    const R = len / total;
    for (let i = 0; i < n; i++) {
      const s = positions[i * 3 + ax] - lo;
      const th = s / R;
      const r = R - (positions[i * 3 + ia] - ca);
      positions[i * 3 + ax] = lo + r * Math.sin(th);
      positions[i * 3 + ia] = ca + R - r * Math.cos(th);
    }
  }
  return len;
}

/** Mirrors positions across the plane `axis = 0` (used by symmetric sculpt strokes). */
export function mirrorPoint(p: [number, number, number], axis: SectionAxis): [number, number, number] {
  const out: [number, number, number] = [p[0], p[1], p[2]];
  out[IDX[axis][0]] = -out[IDX[axis][0]];
  return out;
}
