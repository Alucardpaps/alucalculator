/**
 * Shared types, standard tables and helpers of the local part library.
 *
 * Normative dimensions: ISO 15 (bearings), ISO 4014/4032 (bolts, nuts), ISO 7089
 * (washers), EN 1092-1 PN16 (flanges), DIN 6885-1 (keys), DIN 2211 (V-grooves),
 * NEMA ICS 16 (motor faces).
 */

import type { DesignKind, DesignPart, Point2D } from '@/design-studio/designStore';
import type { HoleItem, SurfaceCutItem } from '@/design-studio/holeStandards';
import { ISO_METRIC_HOLES } from '@/design-studio/holeStandards';
import type { HoleKind, PromptFacts } from './promptReader';

export interface Bi { tr: string; en: string }
export interface PlateHole { x: number; y: number; d: number; metric?: number; type: HoleKind }

export type LocalSpec =
  | { t: 'plate'; w: number; h: number; th: number; holes: PlateHole[]; outline?: Point2D[]; pcd?: number }
  | { t: 'turned'; steps: { d: number; l: number }[]; bore: number; key?: { b: number; t1: number }; holes: PlateHole[]; pcd?: number }
  | { t: 'section'; shape: 'I' | 'U' | 'L' | 'T' | 'RHS' | 'SLOT'; h: number; b: number; tw: number; tf: number; r: number; L: number; label: string; outer?: Point2D[]; inner?: Point2D[] }
  | { t: 'bracket'; w: number; h: number; th: number; len: number; holes: { leg: 'base' | 'wall'; at: number; z: number; d: number }[] }
  | { t: 'gear'; m: number; z: number; b: number; bore: number }
  | { t: 'pulley'; datum: number; outer: number; width: number; bore: number; profile: Point2D[]; groove: string }
  | { t: 'bolt'; m: number; L: number; s: number; k: number; head: 'hex' | 'socket' | 'countersunk' }
  | { t: 'nut'; m: number; s: number; h: number }
  | { t: 'bearing'; d: number; D: number; B: number; code: string }
  | { t: 'enclosure'; w: number; h: number; d: number; wall: number }
  | { t: 'hexbar'; s: number; L: number }
  | { t: 'sphere'; d: number }
  | { t: 'cone'; d: number; h: number }
  | { t: 'torus'; inner: number; cord: number }
  | { t: 'vase'; profile: Point2D[] }
  | { t: 'spring'; D: number; wire: number; L: number; turns: number }
  | { t: 'assembly' };

export interface LocalSolid {
  kind: DesignKind;
  params: Record<string, number | string | boolean>;
  outer?: Point2D[];
  inner?: Point2D[][];
  solidOp?: 'extrude' | 'revolve' | 'helix';
  holes: HoleItem[];
  cuts: SurfaceCutItem[];
}

export interface LocalPart {
  noun: string;
  spec: LocalSpec;
  name: Bi;
  note: Bi;
  solid: LocalSolid;
  /** Set for assemblies. */
  parts?: DesignPart[];
  materialId: string;
  standards: string[];
  features: string[];
  /** Values the text did not give. */
  assumed: Bi[];
  issues: string[];
  /** Parts of different materials: one density would give a false mass. */
  mixedMaterials?: boolean;
}

export type Draft = Omit<LocalPart, 'noun' | 'assumed' | 'materialId' | 'issues'> & { materialId?: string; issues?: string[] };
export type Builder = (f: PromptFacts, as: Assumptions) => Draft;

// ─── Tables ─────────────────────────────────────────────────────────────────

/** EN 1092-1 PN16: D, bolt circle K, bolts n, hole L, pipe OD, thread, thickness C2 (types 11/21). */
export const PN16: Record<number, [number, number, number, number, number, number, number]> = {
  15: [95, 65, 4, 14, 21.3, 12, 16], 20: [105, 75, 4, 14, 26.9, 12, 18], 25: [115, 85, 4, 14, 33.7, 12, 18],
  32: [140, 100, 4, 18, 42.4, 16, 18], 40: [150, 110, 4, 18, 48.3, 16, 18], 50: [165, 125, 4, 18, 60.3, 16, 18],
  65: [185, 145, 8, 18, 76.1, 16, 18], 80: [200, 160, 8, 18, 88.9, 16, 20], 100: [220, 180, 8, 18, 114.3, 16, 20],
  125: [250, 210, 8, 18, 139.7, 16, 22], 150: [285, 240, 8, 22, 168.3, 20, 22], 200: [340, 295, 12, 22, 219.1, 20, 24],
};

/** DIN 6885-1: shaft up to (incl.), key width b, shaft groove depth t1. */
const KEYS: [number, number, number][] = [
  [8, 2, 1.2], [10, 3, 1.8], [12, 4, 2.5], [17, 5, 3], [22, 6, 3.5], [30, 8, 4], [38, 10, 5], [44, 12, 5],
  [50, 14, 5.5], [58, 16, 6], [65, 18, 7], [75, 20, 7.5], [85, 22, 9], [95, 25, 9], [110, 28, 10],
];
export const keyFor = (d: number) => {
  const [, b, t1] = KEYS.find(([max]) => d <= max) || KEYS[KEYS.length - 1];
  return { b, t1 };
};

/** NEMA ICS 16: frame, pilot, bolt square, thread. */
export const NEMA: Record<number, [number, number, number, number]> = {
  17: [42.3, 22, 31, 3], 23: [57, 38.1, 47.14, 5], 34: [86, 73, 69.6, 6],
};

/** ISO 7089: d1, d2, h. */
export const WASHERS: Record<number, [number, number, number]> = {
  3: [3.2, 7, 0.5], 4: [4.3, 9, 0.8], 5: [5.3, 10, 1], 6: [6.4, 12, 1.6], 8: [8.4, 16, 1.6], 10: [10.5, 20, 2], 12: [13, 24, 2.5],
  14: [15, 28, 2.5], 16: [17, 30, 3], 20: [21, 37, 3], 24: [25, 44, 4], 30: [31, 56, 4], 36: [37, 66, 5],
};

/** DIN 2211-1: c above and h below the datum line, pitch e, edge f, top width b1, 34° up to this datum diameter. */
export const V_GROOVES = {
  SPZ: { c: 2, h: 9, e: 12, f: 8, b1: 9.7, small: 80 },
  SPA: { c: 2.8, h: 11, e: 15, f: 10, b1: 12.7, small: 118 },
  SPB: { c: 3.5, h: 14, e: 19, f: 12.5, b1: 16.3, small: 190 },
} as const;

/** ISO 3320 piston rod sizes. */
export const RODS = [6, 8, 10, 12, 14, 16, 18, 20, 22, 25, 28, 32, 36, 40, 45, 50, 56, 63, 70, 80, 90, 100, 110];

// ─── Helpers ────────────────────────────────────────────────────────────────

export const r1 = (v: number) => Number(v.toFixed(1));
export const clearance = (m: number) => ISO_METRIC_HOLES.find((h) => h.nominalDiameter === m)?.clearanceMedium ?? r1(m * 1.1);
export const isIsoSize = (m?: number) => m != null && ISO_METRIC_HOLES.some((q) => q.size === `M${m}`);
export const fmt = (...v: number[]) => v.map(r1).join('x');
export const NO_CUTS = { holes: [] as HoleItem[], cuts: [] as SurfaceCutItem[] };

export class Assumptions {
  list: Bi[] = [];
  /** Returns the value, or the default and records it. */
  or(v: number | undefined, def: number, tr: string, en: string): number {
    if (v != null && v > 0) return v;
    this.add(`${tr} ${r1(def)} mm`, `${en} ${r1(def)} mm`);
    return def;
  }
  add(tr: string, en: string) {
    this.list.push({ tr, en });
  }
}

let seq = 0;
export const makePart = (
  name: string,
  kind: DesignKind,
  params: Record<string, number | string | boolean>,
  pos: [number, number, number],
  color: string,
  extra: Partial<DesignPart> = {}
): DesignPart => ({
  id: `local-${Date.now().toString(36)}-${++seq}`,
  name, kind, params, color,
  position: { x: Number(pos[0].toFixed(2)), y: Number(pos[1].toFixed(2)), z: Number(pos[2].toFixed(2)) },
  rotation: { x: 0, y: 0, z: 0 },
  scale: { x: 1, y: 1, z: 1 },
  visible: true, locked: false, parentId: null, holes: [], cuts: [],
  ...extra,
});
/** Turns a part whose axis is Y onto the Z axis. */
export const ALONG_Z = { rotation: { x: 90, y: 0, z: 0 } };

export const STEEL = '#64748b';
export const DARK = '#475569';
export const BRIGHT = '#cbd5e1';

export const onCircle = (dia: number, n: number): [number, number][] =>
  Array.from({ length: n }, (_, i) => {
    const a = ((i + 0.5) * 2 * Math.PI) / n; // straddles the axes
    return [r1((dia / 2) * Math.cos(a)), r1((dia / 2) * Math.sin(a))];
  });

/** Hole centres on a w x h plate. */
export function layout(n: number, w: number, h: number, d: number, f: PromptFacts): [number, number][] {
  if (n === 1) return [[0, 0]];
  if (f.size.pcd) return onCircle(f.size.pcd, n);
  const e = Math.max(1.5 * d, Math.min(w, h) * 0.12);
  const X = f.spacing ? f.spacing[0] / 2 : w / 2 - e;
  const Y = f.spacing ? f.spacing[1] / 2 : h / 2 - e;
  if (n === 2) return w >= h ? [[-X, 0], [X, 0]] : [[0, -Y], [0, Y]];
  if (n === 3) return [[-X, -Y], [X, -Y], [0, Y]];
  if (n % 2 === 0) {
    const cols = n / 2;
    return Array.from({ length: cols }, (_, i) => -1 + (2 * i) / (cols - 1)).flatMap((k): [number, number][] =>
      w >= h ? [[k * X, Y], [k * X, -Y]] : [[X, k * Y], [-X, k * Y]]
    );
  }
  return onCircle(2 * Math.min(X, Y), n);
}

/** Holes asked for in the text, placed on a w x h plate. */
export function plateHoles(f: PromptFacts, w: number, h: number, as: Assumptions, issues: string[]): PlateHole[] {
  const out: PlateHole[] = [];
  if (f.centreHole) out.push({ x: 0, y: 0, d: f.centreHole, type: 'clearance' });
  for (const q of holeGroups(f, as)) {
    for (const [x, y] of layout(q.n, w, h, q.d, f)) {
      if (Math.abs(x) + q.d / 2 > w / 2 || Math.abs(y) + q.d / 2 > h / 2) issues.push(`Delik parçanın dışına taşıyor (${r1(x)}, ${r1(y)}). / A hole runs out of the part.`);
      if (out.some((o) => Math.hypot(o.x - x, o.y - y) < (o.d + q.d) / 2 + 1)) issues.push(`Delikler üst üste geliyor (${r1(x)}, ${r1(y)}). / Holes overlap.`);
      out.push({ x: r1(x), y: r1(y), d: q.d, metric: q.metric, type: q.type });
    }
  }
  return out;
}

/** Hole requests with count and size filled in. */
export function holeGroups(f: PromptFacts, as: Assumptions): { n: number; d: number; metric?: number; type: HoleKind }[] {
  return f.holes.map((q) => {
    if (q.count == null) as.add('delik sayısı 4', '4 holes');
    const unsized = q.metric == null && q.dia == null;
    if (unsized) as.add('delik ölçüsü M8', 'hole size M8');
    const metric = unsized ? 8 : q.metric;
    return { n: q.count ?? 4, d: metric ? clearance(metric) : q.dia!, metric, type: q.kind };
  });
}

export function holesLabel(holes: { d: number; metric?: number }[]): string {
  const groups = new Map<string, number>();
  for (const h of holes) {
    const k = h.metric ? `M${h.metric}` : `Ø${h.d}`;
    groups.set(k, (groups.get(k) || 0) + 1);
  }
  return [...groups].map(([k, n]) => `${n}x ${k}`).join(', ');
}

/** Thread-sized holes stay editable HoleItems; plain diameters become round cuts. */
export function drill(holes: PlateHole[], face: 'front' | 'top', depth: number): { holes: HoleItem[]; cuts: SurfaceCutItem[] } {
  return {
    holes: holes.filter((h) => isIsoSize(h.metric)).map((h, i) => ({ id: `h${i + 1}`, size: `M${h.metric}`, x: h.x, y: h.y, type: h.type, face })),
    cuts: holes.filter((h) => !isIsoSize(h.metric)).map((h, i) => ({ id: `bore${i + 1}`, type: 'circle' as const, face, x: h.x, y: h.y, diameter: h.d, depth, isThroughAll: true })),
  };
}
