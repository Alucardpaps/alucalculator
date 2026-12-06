/**
 * Pen precision for the VR drafting table (pure; tested in src/tests/xrDraftSnap.test.ts).
 *
 * A VR ray or fingertip jitters by millimetres, so every point goes through, in order:
 *  1. object snaps from the desktop 2D CAD engine (SnapEngine collectSnapCandidates / pickSnap:
 *     END > MID > INT > CEN / QUA > NEA priority) with a catch radius sized for a VR pointer;
 *  2. for a stroke from a start point (line, dimension, rectangle corner): an angle lock to multiples of
 *     15° when within 4°, keeping the length on the grid;
 *  3. else the board grid (xrDraftMath.snapPoint).
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — the common 2D drafting OSNAP convention (as in
 * SnapEngine.ts) plus polar tracking; closed-form geometry only.
 */

import type { CadEntity, OSnapMode } from '@/cad/kernel/types';
import { collectSnapCandidates, pickSnap } from '@/cad/geometry/SnapEngine';
import { gridStepMm, snapPoint, type P2 } from './xrDraftMath';

export type DraftSnapKind = OSnapMode | 'GRID' | 'ANGLE';

export interface DraftSnap {
  p: P2;
  kind: DraftSnapKind;
}

export const DRAFT_OSNAPS: OSnapMode[] = ['END', 'MID', 'INT', 'CEN', 'QUA', 'NEA'];

/** Catch radius on the board: 12 mm of board, in drawing mm at the current scale. */
export function catchRadiusMm(scale: number): number {
  return 12 * scale;
}

/** Polar lock: the end point rotated onto the nearest multiple of `stepDeg` when within `tolDeg`; else null. */
export function angleLock(a: P2, b: P2, scale: number, stepDeg = 15, tolDeg = 4): P2 | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1e-9) return null;
  const ang = (Math.atan2(dy, dx) * 180) / Math.PI;
  const snapped = Math.round(ang / stepDeg) * stepDeg;
  if (Math.abs(ang - snapped) > tolDeg) return null;
  const g = gridStepMm(scale);
  const L = Math.max(g, Math.round(len / g) * g);
  const r = (snapped * Math.PI) / 180;
  const q = (v: number) => (Math.abs(v) < 1e-9 ? 0 : Number(v.toFixed(6)));
  return { x: q(a.x + L * Math.cos(r)), y: q(a.y + L * Math.sin(r)) };
}

/** Snaps a raw board point. `from` = the stroke's start point (enables the angle lock). NEA never beats the angle lock. */
export function snapDraft(raw: P2, entities: readonly CadEntity[], scale: number, from?: P2): DraftSnap {
  const tol = catchRadiusMm(scale);
  const near = entities.filter((e) => e.geometry && e.geometry.type !== 'DIMENSION' && e.geometry.type !== 'LEADER' && e.geometry.type !== 'TEXT');
  const hit = pickSnap(raw, collectSnapCandidates(raw, near, DRAFT_OSNAPS, tol), tol);
  if (hit && hit.mode !== 'NEA') return { p: { x: hit.point.x, y: hit.point.y }, kind: hit.mode };
  if (from) {
    const locked = angleLock(from, raw, scale);
    if (locked) return { p: locked, kind: 'ANGLE' };
  }
  if (hit) return { p: { x: hit.point.x, y: hit.point.y }, kind: 'NEA' };
  return { p: snapPoint(raw, scale, [], 0), kind: 'GRID' };
}

/** Short legend for the snap marker. */
export const SNAP_LABEL: Record<DraftSnapKind, string> = {
  END: 'Endpoint',
  MID: 'Midpoint',
  INT: 'Intersection',
  CEN: 'Centre',
  QUA: 'Quadrant',
  NEA: 'On curve',
  PER: 'Perpendicular',
  TAN: 'Tangent',
  GRID: 'Grid',
  ANGLE: 'Angle lock',
};

/** Live measurement of the stroke being drawn (mm / deg), for the board header. */
export function strokeReadout(tool: string, a: P2, b: P2): string {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy);
  const ang = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
  const f = (v: number) => Number(v.toFixed(2)).toString();
  if (tool === 'circle' || tool === 'arc') return `R ${f(len)} mm · Ø ${f(2 * len)} mm`;
  if (tool === 'rect') return `${f(Math.abs(dx))} × ${f(Math.abs(dy))} mm`;
  return `L ${f(len)} mm · ${f(ang)}°`;
}
