/**
 * Pure helpers for the VR Sketch Pad wall (tested in src/tests/xrSketchShapes.test.ts):
 *  - pen stabiliser: exponential smoothing of the controller / fingertip path (a VR ray at 2 m turns
 *    millimetre hand tremor into centimetre wobble on the wall);
 *  - straight line with a 15° angle lock, and an axis-aligned box, both stored as freedraw polylines so
 *    the board stays in the desktop Sketch Pad format (opens at /sketch-pad/).
 * Scene units: the Sketch Pad's (500 per metre), y down.
 */

export interface P2 {
  x: number;
  y: number;
}

/** Smoothing factor of the pen stabiliser (0 = frozen, 1 = raw). */
export const PEN_SMOOTHING = 0.45;

export function stabilize(prev: P2, raw: P2, alpha = PEN_SMOOTHING): P2 {
  return { x: prev.x + (raw.x - prev.x) * alpha, y: prev.y + (raw.y - prev.y) * alpha };
}

/** End point of a straight stroke from a, locked to multiples of 15° when within 5°. */
export function lineEnd(a: P2, raw: P2, stepDeg = 15, tolDeg = 5): P2 {
  const dx = raw.x - a.x;
  const dy = raw.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return raw;
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const s = Math.round(ang / stepDeg) * stepDeg;
  if (Math.abs(ang - s) > tolDeg) return raw;
  const r = (s * Math.PI) / 180;
  const q = (v: number) => (Math.abs(v) < 1e-9 ? 0 : v);
  return { x: q(a.x + len * Math.cos(r)), y: q(a.y + len * Math.sin(r)) };
}

/** Closed rectangle polyline through two opposite corners. */
export function boxPoints(a: P2, b: P2): P2[] {
  return [a, { x: b.x, y: a.y }, b, { x: a.x, y: b.y }, a];
}

/** A shape is kept only when it is larger than a tap (scene units). */
export function shapeIsStroke(a: P2, b: P2, min = 6): boolean {
  return Math.hypot(b.x - a.x, b.y - a.y) >= min;
}
