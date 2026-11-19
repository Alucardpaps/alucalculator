/**
 * Drafting-board stroke state machine (pure; tested in src/tests/xrDraftStroke.test.ts).
 * Press on the board → stroke starts at the snapped point; move → preview; release → the result
 * for the active tool (or nothing for a tap). Pointer ids keep two hands / controllers apart.
 */

import type { DraftTool } from './xrUiStore';

export interface P2 {
  x: number;
  y: number;
}

export interface StrokeState {
  pointerId: number;
  start: P2;
  now: P2;
}

export type StrokeResult =
  | { kind: 'line'; a: P2; b: P2 }
  | { kind: 'circle'; c: P2; r: number }
  | { kind: 'rect'; c: P2; w: number; h: number }
  | { kind: 'dim'; a: P2; b: P2; value: number }
  | { kind: 'arc-base'; c: P2; r: number; start: number };

/** Below this length (mm) a press-release is a tap, not a stroke. */
export const MIN_STROKE_MM = 0.5;

/** Tools that draw by dragging (erase works on a single press). */
export function startsStroke(tool: DraftTool): boolean {
  return tool !== 'erase';
}

export function beginStroke(tool: DraftTool, pointerId: number, p: P2): StrokeState | null {
  return startsStroke(tool) ? { pointerId, start: p, now: p } : null;
}

export function moveStroke(s: StrokeState | null, pointerId: number, p: P2): StrokeState | null {
  if (!s || s.pointerId !== pointerId) return s;
  return { ...s, now: p };
}

export function endStroke(tool: DraftTool, s: StrokeState | null, pointerId: number, end?: P2): StrokeResult | null {
  if (!s || s.pointerId !== pointerId) return null;
  const a = s.start;
  const b = end ?? s.now;
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  if (len < MIN_STROKE_MM) return null;
  switch (tool) {
    case 'line':
      return { kind: 'line', a, b };
    case 'circle':
      return { kind: 'circle', c: a, r: len };
    case 'rect': {
      const w = Math.abs(b.x - a.x);
      const h = Math.abs(b.y - a.y);
      return w > 0 && h > 0 ? { kind: 'rect', c: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, w, h } : null;
    }
    case 'dim':
      return { kind: 'dim', a, b, value: len };
    case 'arc':
      return { kind: 'arc-base', c: a, r: len, start: Math.atan2(b.y - a.y, b.x - a.x) };
    default:
      return null;
  }
}

/** Board-local position (metres, board centre = 0) of a hit UV, for the pen cursor. */
export function uvToBoardLocal(u: number, v: number, widthM: number, heightM: number): P2 {
  return { x: (u - 0.5) * widthM, y: (v - 0.5) * heightM };
}
