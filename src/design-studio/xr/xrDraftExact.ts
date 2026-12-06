/**
 * Exact sizes for the VR drafting table (pure; tested in src/tests/xrDraftExact.test.ts). A VR pen cannot
 * hit 37.5 mm, so after a stroke the last shape's size can be typed on a keypad:
 *  - line: length (start point and direction kept) and angle (start point and length kept);
 *  - circle / arc: radius (centre and angles kept);
 *  - rectangle: width / height (centre kept).
 * Methodology (AGENTS.md §6.1): Heuristic Tier — closed-form 2D geometry.
 */

import type { CadEntity } from '@/cad/kernel/types';

export type SizeKey = 'length' | 'angle' | 'radius' | 'width' | 'height';

export interface SizeField {
  key: SizeKey;
  value: number;
  unit: 'mm' | '°';
  min: number;
  max?: number;
}

const r6 = (v: number) => Number(v.toFixed(6));

/** Editable sizes of an entity, or [] for kinds without exact-size editing. */
export function sizeFields(e: CadEntity | undefined): SizeField[] {
  const g = e?.geometry as { type?: string; [k: string]: unknown } | undefined;
  if (!g) return [];
  if (g.type === 'LINE') {
    const s = g.start as { x: number; y: number };
    const t = g.end as { x: number; y: number };
    const len = Math.hypot(t.x - s.x, t.y - s.y);
    const ang = ((Math.atan2(t.y - s.y, t.x - s.x) * 180) / Math.PI + 360) % 360;
    return [
      { key: 'length', value: r6(len), unit: 'mm', min: 0.001 },
      { key: 'angle', value: r6(ang), unit: '°', min: -360, max: 360 },
    ];
  }
  if (g.type === 'CIRCLE' || g.type === 'ARC') return [{ key: 'radius', value: r6(g.radius as number), unit: 'mm', min: 0.001 }];
  if (g.type === 'RECTANGLE') {
    return [
      { key: 'width', value: r6(g.width as number), unit: 'mm', min: 0.001 },
      { key: 'height', value: r6(g.height as number), unit: 'mm', min: 0.001 },
    ];
  }
  return [];
}

/** New geometry with one size set; null when the key does not apply or the value is invalid. */
export function applySize(e: CadEntity, key: SizeKey, value: number): CadEntity['geometry'] | null {
  if (!Number.isFinite(value)) return null;
  const g = e.geometry as unknown as { type: string; [k: string]: unknown };
  if (g.type === 'LINE') {
    const s = g.start as { x: number; y: number };
    const t = g.end as { x: number; y: number };
    const len = Math.hypot(t.x - s.x, t.y - s.y);
    const ang = Math.atan2(t.y - s.y, t.x - s.x);
    if (key === 'length') {
      if (!(value > 0)) return null;
      return { ...g, end: { x: r6(s.x + value * Math.cos(ang)), y: r6(s.y + value * Math.sin(ang)) } } as CadEntity['geometry'];
    }
    if (key === 'angle') {
      const a = (value * Math.PI) / 180;
      return { ...g, end: { x: r6(s.x + len * Math.cos(a)), y: r6(s.y + len * Math.sin(a)) } } as CadEntity['geometry'];
    }
    return null;
  }
  if ((g.type === 'CIRCLE' || g.type === 'ARC') && key === 'radius') return value > 0 ? ({ ...g, radius: value } as CadEntity['geometry']) : null;
  if (g.type === 'RECTANGLE' && (key === 'width' || key === 'height')) return value > 0 ? ({ ...g, [key]: value } as unknown as CadEntity['geometry']) : null;
  return null;
}
