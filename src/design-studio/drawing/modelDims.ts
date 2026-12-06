/**
 * Associative manual dimensions (ISO 129-1) for the technical drawing.
 *
 * A manual dimension stores *model references*, never sheet coordinates: the axis of a feature-tree
 * hole / boss / shaft instance (by feature id and instance index) or a face of the part's overall
 * box. Every time the sheet is generated the references are resolved against the regenerated part,
 * so the measured value and the dimension position follow the model (change the hole position in
 * Part Studio → the dimension re-measures). A reference that no longer resolves is reported as
 * dangling instead of keeping a stale number.
 *
 * Tolerances: symmetric / limit deviations as typed, or ISO 286 fit codes (H7, g6, …) whose limit
 * deviations come from the repo's table-driven ISO 286-2 engine (src/lib/engine/iso286.ts,
 * Normative Tier). Methodology for the referencing itself: Heuristic Tier, regression-tested in
 * src/tests/drawing-views-hlr.test.ts.
 */
import { holeDeviations, shaftDeviations } from '@/lib/engine/iso286';
import type { AxisGroup } from './featureAxes';

export type V3 = [number, number, number];

export type ModelRef =
  | { kind: 'axis'; featureId: string; instance: number }
  | { kind: 'face'; axis: 0 | 1 | 2; side: 'min' | 'max' };

export type ModelDimView = 'front' | 'top' | 'side';

export interface ModelDim {
  id: string;
  kind: 'linear' | 'diameter' | 'radius';
  view: ModelDimView;
  a: ModelRef;
  /** second reference of a linear dimension */
  b?: ModelRef;
  /** measuring direction on the sheet: horizontal / vertical (linear only) */
  measure?: 'h' | 'v';
  /** distance of the dimension line from the farther reference, mm on paper (sign = side) */
  offset?: number;
  /** typed deviations, e.g. "±0.05" or "+0.1/0" */
  tol?: string;
  /** ISO 286 tolerance class, e.g. "H7", "g6" */
  fit?: string;
  /** replaces the measured text (shown underlined as overridden) */
  text?: string;
}

export interface RefContext {
  /** feature axes in part-local mm */
  groups: AxisGroup[];
  /** part box in part-local mm */
  box: { min: V3; max: V3 } | null;
}

/** Part-local point of a reference; for faces, a point on the face at the box centre. */
export function resolveRef(ref: ModelRef, ctx: RefContext): V3 | null {
  if (ref.kind === 'axis') {
    const g = ctx.groups.find((x) => x.featureId === ref.featureId);
    const i = g?.instances[ref.instance];
    return i ? i.start : null;
  }
  if (!ctx.box) return null;
  const c: V3 = [0, 1, 2].map((k) => (ctx.box!.min[k] + ctx.box!.max[k]) / 2) as V3;
  c[ref.axis] = ref.side === 'min' ? ctx.box.min[ref.axis] : ctx.box.max[ref.axis];
  return c;
}

/** Radius of an axis reference (mm), or null. */
export function refRadius(ref: ModelRef, ctx: RefContext): number | null {
  if (ref.kind !== 'axis') return null;
  const g = ctx.groups.find((x) => x.featureId === ref.featureId);
  return g && g.r > 0 ? g.r : null;
}

/** Selectable references of a part, with labels for the dimension editor. */
export function refCatalog(ctx: RefContext, L: (en: string, tr: string) => string): Array<{ ref: ModelRef; label: string }> {
  const out: Array<{ ref: ModelRef; label: string }> = [];
  const axisName = ['X', 'Y', 'Z'];
  for (const axis of [0, 1, 2] as const) for (const side of ['min', 'max'] as const) {
    out.push({ ref: { kind: 'face', axis, side }, label: `${L('Face', 'Yüz')} ${side === 'min' ? '−' : '+'}${axisName[axis]}` });
  }
  const kindLabel: Record<string, [string, string]> = {
    hole: ['Hole', 'Delik'], bore: ['Bore', 'Delik'], boss: ['Boss', 'Göbek'], shaft: ['Shaft axis', 'Mil ekseni'], revolve: ['Axis', 'Eksen'],
  };
  for (const g of ctx.groups) {
    const [en, tr] = kindLabel[g.kind] ?? ['Axis', 'Eksen'];
    g.instances.forEach((inst, i) => {
      out.push({
        ref: { kind: 'axis', featureId: g.featureId, instance: i },
        label: `${L(en, tr)}${g.r > 0 ? ` Ø${Math.round(2 * g.r * 100) / 100}` : ''}${g.instances.length > 1 ? ` #${i + 1}` : ''}`,
      });
    });
  }
  return out;
}

/** ISO 286-2 limit deviations (mm) of a tolerance class such as "H7" or "g6"; null if not supported. */
export function fitLimitsMm(nominal: number, code: string): { upper: number; lower: number } | null {
  const m = /^([A-Za-z]{1,2})(\d{1,2})$/.exec(code.trim());
  if (!m || !(nominal > 0)) return null;
  const letters = m[1], grade = Number(m[2]);
  const isHole = letters[0] === letters[0].toUpperCase();
  const d = isHole ? holeDeviations(nominal, letters, grade) : shaftDeviations(nominal, letters, grade);
  if (!d.supported) return null;
  return { upper: d.upper / 1000, lower: d.lower / 1000 };
}

const fmt = (v: number) => String(Math.round(v * 1000) / 1000).replace('-', '−');
const sgn = (v: number) => (Math.abs(v) < 1e-9 ? '0' : `${v > 0 ? '+' : '−'}${Math.round(Math.abs(v) * 1000) / 1000}`);

/** Printed text and deviations of a resolved model dimension. */
export function modelDimLabel(dim: ModelDim, value: number): { text: string; tol?: string; overridden: boolean } {
  const prefix = dim.kind === 'diameter' ? 'Ø' : dim.kind === 'radius' ? 'R' : '';
  let tol = dim.tol?.trim() || undefined;
  let fitTxt = '';
  if (dim.fit) {
    const lim = fitLimitsMm(value, dim.fit);
    if (lim) {
      fitTxt = ` ${dim.fit.trim()}`;
      tol = Math.abs(lim.upper + lim.lower) < 1e-9 && lim.upper > 0 ? `±${fmt(lim.upper)}` : `${sgn(lim.upper)}/${sgn(lim.lower)}`;
    }
  }
  const measured = `${prefix}${fmt(value)}${fitTxt}`;
  return { text: dim.text?.trim() ? dim.text.trim() : measured, tol, overridden: !!dim.text?.trim() };
}

/**
 * Measure a model dimension. `toWorld` maps part-local → world mm; `h`/`v` are the world directions
 * of the view's sheet axes (unit vectors). Returns the two local anchor points and the value (mm),
 * or a reason when a reference dangles.
 */
export function measureModelDim(
  dim: ModelDim,
  ctx: RefContext,
  toWorld: (p: V3) => V3,
  h: V3,
  v: V3,
): { ok: true; a: V3; b: V3; value: number } | { ok: false; reason: string } {
  const a = resolveRef(dim.a, ctx);
  if (!a) return { ok: false, reason: 'reference A no longer exists' };
  if (dim.kind !== 'linear') {
    const r = refRadius(dim.a, ctx);
    if (!r) return { ok: false, reason: 'reference A has no radius' };
    return { ok: true, a, b: a, value: dim.kind === 'diameter' ? 2 * r : r };
  }
  if (!dim.b) return { ok: false, reason: 'reference B missing' };
  const b = resolveRef(dim.b, ctx);
  if (!b) return { ok: false, reason: 'reference B no longer exists' };
  const wa = toWorld(a), wb = toWorld(b);
  const d: V3 = [wb[0] - wa[0], wb[1] - wa[1], wb[2] - wa[2]];
  const dir = dim.measure === 'v' ? v : h;
  return { ok: true, a, b, value: Math.abs(d[0] * dir[0] + d[1] * dir[1] + d[2] * dir[2]) };
}
