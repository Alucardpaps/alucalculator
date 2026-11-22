/**
 * "Fix collisions" for the Part Studio sheet metal feature. Pure and deterministic: the same
 * input always gives the same patch. Every step changes one feature parameter, reports
 * from → to, and is only kept when it removes collisions; the caller applies the patch as
 * an ordinary (undoable) feature edit.
 *
 * Order of the steps (Heuristic Tier — geometric search, regression-tested in
 * src/tests/part-sheet-metal-collisions.test.ts):
 *  1. Two bends overlap on a short segment (error 'sm-radius'): largest inner bend radius
 *     that fits every segment (bisection, rounded down to 0.01 mm).
 *  2. Edge-flange tabs collide with each other: corner (miter) gap raised to 2 × clearance.
 *  3. Edge-flange tabs still collide: longest edge-flange length that is clear, minus the
 *     clearance (bisection, rounded down to 0.01 mm), never shorter than its bend.
 *  4. Base flanges collide and a free end is involved: shortest trim of that free end that
 *     clears it, plus the clearance (rounded up to 0.01 mm).
 *  Anything left needs a sketch change and is returned as `remaining`.
 */
import { sheetMetalBody, type SheetMetalBodyOptions, type SheetMetalCollision } from './advancedFeatures';

type P2 = { x: number; y: number };

export type FixParam = 'bendRadius' | 'edge.gap' | 'edge.length' | 'trimStart' | 'trimEnd';

export interface FixChange {
  param: FixParam;
  from: number;
  to: number;
}

export interface FixPatch {
  bendRadius?: number;
  edgeGap?: number;
  edgeLength?: number;
  trimStart?: number;
  trimEnd?: number;
}

export interface FixResult {
  patch: FixPatch;
  changes: FixChange[];
  /** collisions (severity error) that the fix could not remove */
  remaining: SheetMetalCollision[];
  /** set when the part still does not build (e.g. bends overlap even at R = 0) */
  error?: string;
}

const ITER = 16;
const floor2 = (v: number) => Math.floor(v * 100 + 1e-9) / 100;
const ceil2 = (v: number) => Math.ceil(v * 100 - 1e-9) / 100;

export function sheetMetalClearance(o: Pick<SheetMetalBodyOptions, 'thickness' | 'clearance'>): number {
  return o.clearance !== undefined && o.clearance >= 0 ? o.clearance : Math.max(0.1, o.thickness / 10);
}

const errors = (c: SheetMetalCollision[]) => c.filter((x) => x.severity === 'error');
const hasEdge = (c: SheetMetalCollision) => c.a.kind === 'edge' || c.b.kind === 'edge';

export function fixSheetMetalCollisions(chain: P2[], input: SheetMetalBodyOptions): FixResult {
  let o: SheetMetalBodyOptions = { ...input, flat: false, checkCollisions: true, edge: input.edge ? { ...input.edge } : input.edge };
  const changes: FixChange[] = [];
  const patch: FixPatch = {};
  const build = (x: SheetMetalBodyOptions, check = true) => sheetMetalBody(chain, { ...x, checkCollisions: check });

  // 1 ── overlapping bends on a short segment → largest radius that fits
  let r = build(o, false);
  if (r.error === 'sm-radius') {
    const fits = (R: number) => build({ ...o, bendRadius: R }, false).error !== 'sm-radius';
    if (!fits(0)) return { patch, changes, remaining: [], error: 'sm-radius' };
    let lo = 0, hi = o.bendRadius;
    for (let i = 0; i < ITER; i++) { const m = (lo + hi) / 2; if (fits(m)) lo = m; else hi = m; }
    const R = floor2(lo);
    changes.push({ param: 'bendRadius', from: o.bendRadius, to: R });
    patch.bendRadius = R;
    o = { ...o, bendRadius: R };
  }
  r = build(o);
  if (!r.body) return { patch, changes, remaining: [], error: r.error };
  let col = errors(r.body.collisions);
  const clr = sheetMetalClearance(o);

  // 2 ── corner gap between neighbouring edge flanges
  if (o.edge && col.some((c) => c.a.kind === 'edge' && c.b.kind === 'edge') && o.edge.gap < 2 * clr - 1e-9) {
    const g = ceil2(2 * clr);
    const trial = { ...o, edge: { ...o.edge, gap: g } };
    const tb = build(trial).body;
    if (tb && errors(tb.collisions).length < col.length) {
      changes.push({ param: 'edge.gap', from: o.edge.gap, to: g });
      patch.edgeGap = g;
      o = trial;
      col = errors(tb.collisions);
    }
  }

  // 3 ── shorten the edge flanges until their tabs are clear
  if (o.edge && col.some(hasEdge)) {
    const e = o.edge;
    const Re = e.radius !== undefined && e.radius >= 0 ? e.radius : o.bendRadius;
    const be = (Math.min(160, Math.max(1, e.angle)) * Math.PI) / 180;
    const minLen = (Re + o.thickness) * Math.tan(be / 2) + 0.01;
    const clear = (L: number) => {
      const b = build({ ...o, edge: { ...e, length: L } }).body;
      return !!b && !errors(b.collisions).some(hasEdge);
    };
    if (e.length > minLen && clear(minLen)) {
      let lo = minLen, hi = e.length;
      for (let i = 0; i < ITER; i++) { const m = (lo + hi) / 2; if (clear(m)) lo = m; else hi = m; }
      // the bisection stops where the tabs just meet; keep the clearance as a gap too
      let L = floor2(Math.max(minLen, lo - clr));
      if (!clear(L)) L = floor2(minLen);
      changes.push({ param: 'edge.length', from: e.length, to: L });
      patch.edgeLength = L;
      o = { ...o, edge: { ...e, length: L } };
      col = errors(build(o).body?.collisions ?? []);
    }
  }

  // 4 ── base flanges: trim a free end that takes part in a collision
  const nSeg = chain.length - 1;
  const segLen = (i: number) => Math.hypot(chain[i + 1].x - chain[i].x, chain[i + 1].y - chain[i].y);
  for (const end of ['end', 'start'] as const) {
    const base = col.filter((c) => !hasEdge(c));
    if (!base.length) break;
    const labels = new Set(base.flatMap((c) => [c.a.label, c.b.label]));
    const involved = end === 'end' ? labels.has(`F${nSeg}`) || labels.has('H2') : labels.has('F1') || labels.has('H1');
    if (!involved) continue;
    const key = end === 'end' ? 'trimEnd' : 'trimStart';
    const cur = o[key] ?? 0;
    const maxTrim = segLen(end === 'end' ? nSeg - 1 : 0) - 1;
    const baseCount = (T: number) => {
      const b = build({ ...o, [key]: T }).body;
      return b ? errors(b.collisions).filter((c) => !hasEdge(c)).length : Infinity;
    };
    const before = base.length;
    // the longest trim must still leave room for the end bend
    let maxT = maxTrim;
    for (let k = 0; k < 30 && maxT > cur && baseCount(maxT) === Infinity; k++) maxT = cur + (maxT - cur) * 0.75;
    if (!(maxT > cur) || baseCount(maxT) >= before) continue;
    // smallest trim that removes every base collision this end can remove
    const target = baseCount(maxT);
    let lo = cur, hi = maxT;
    for (let i = 0; i < ITER; i++) { const m = (lo + hi) / 2; if (baseCount(m) <= target) hi = m; else lo = m; }
    // the bisection stops where the sheets just meet; keep the clearance as an in-plane gap too
    const T = Math.min(maxT, ceil2(hi + clr));
    changes.push({ param: key, from: cur, to: T });
    patch[key] = T;
    o = { ...o, [key]: T };
    col = errors(build(o).body?.collisions ?? []);
  }

  return { patch, changes, remaining: col };
}
