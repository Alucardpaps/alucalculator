/**
 * AluCAD — traced raster geometry → editable kernel entities (pure, no React).
 *
 * Image space (px, Y down) → drawing space (mm, Y up): x_mm = x·s, y_mm = (H − y)·s with
 * s = mm per pixel. The scale comes from a known length (two picked points + their real
 * distance, or the overall width of the traced drawing); without one, 1 px = 1 mm and the
 * result says so.
 */

import type { CadEntity, GeometryType, Layer } from '@/cad/kernel/types';
import type { TraceResult } from './lineTracer';

export type TraceScale =
  | { mode: 'none' }
  | { mode: 'mmPerPx'; value: number }
  | { mode: 'twoPoints'; p1: { x: number; y: number }; p2: { x: number; y: number }; mm: number }
  | { mode: 'overallWidth'; mm: number };

export interface TraceLabel {
  text: string;
  /** position as a fraction of the image (0…1, Y down) */
  fx: number;
  fy: number;
}

export const TRACE_LAYERS: Layer[] = [
  { id: 'layer-trace-lines', name: 'TRACE-LINES', color: '#e7edf4', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 1 },
  { id: 'layer-trace-arcs', name: 'TRACE-ARCS', color: '#22d3ee', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 1 },
  { id: 'layer-trace-text', name: 'TRACE-TEXT', color: '#fbbf24', visible: true, locked: false, frozen: false, lineType: 'CONTINUOUS', lineWeight: 1 },
];

/** mm per pixel for a scale choice (`traced` gives the drawing extent for 'overallWidth'). */
export function mmPerPixel(scale: TraceScale, traced: TraceResult): number {
  switch (scale.mode) {
    case 'mmPerPx':
      return scale.value > 0 ? scale.value : 1;
    case 'twoPoints': {
      const d = Math.hypot(scale.p2.x - scale.p1.x, scale.p2.y - scale.p1.y);
      return d > 0 && scale.mm > 0 ? scale.mm / d : 1;
    }
    case 'overallWidth': {
      let x0 = Infinity, x1 = -Infinity;
      for (const l of traced.lines) {
        x0 = Math.min(x0, l.x1, l.x2);
        x1 = Math.max(x1, l.x1, l.x2);
      }
      return x1 > x0 && scale.mm > 0 ? scale.mm / (x1 - x0) : 1;
    }
    default:
      return 1;
  }
}

export function traceToEntities(t: TraceResult, scale: TraceScale, labels: TraceLabel[] = [], idPrefix = 'trace'): CadEntity[] {
  const s = mmPerPixel(scale, t);
  const X = (x: number) => Math.round(x * s * 100) / 100;
  const Y = (y: number) => Math.round((t.height - y) * s * 100) / 100;
  const out: CadEntity[] = [];
  let n = 0;
  const add = (layer: Layer, geometry: GeometryType) => out.push({ id: `${idPrefix}-${++n}`, layerId: layer.id, color: layer.color, geometry, isVisible: true, isSelected: false });
  const [LL, LA, LT] = TRACE_LAYERS;
  for (const l of t.lines) add(LL, { type: 'LINE', start: { x: X(l.x1), y: Y(l.y1) }, end: { x: X(l.x2), y: Y(l.y2) } });
  for (const c of t.circles) add(LA, { type: 'CIRCLE', center: { x: X(c.cx), y: Y(c.cy) }, radius: c.r * s });
  const norm = (a: number) => ((a % (2 * Math.PI)) + 2 * Math.PI) % (2 * Math.PI);
  // image angle a (Y down) ↔ drawing angle −a; image range [a0, a1] → drawing CCW [−a1, −a0]
  for (const a of t.arcs) add(LA, { type: 'ARC', center: { x: X(a.cx), y: Y(a.cy) }, radius: a.r * s, startAngle: norm(-a.a1), endAngle: norm(-a.a0) });
  const textSize = Math.max(2.5, Math.min(t.width, t.height) * 0.018 * s);
  for (const lb of labels) {
    if (!lb.text?.trim() || !Number.isFinite(lb.fx) || !Number.isFinite(lb.fy)) continue;
    add(LT, {
      type: 'TEXT', position: { x: X(lb.fx * t.width), y: Y(lb.fy * t.height) }, content: lb.text.trim().slice(0, 80), fontSize: textSize,
      fontFamily: 'JetBrains Mono, monospace', rotation: 0, justification: 'center', bold: false, italic: false,
    });
  }
  return out;
}
