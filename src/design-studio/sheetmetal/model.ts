/**
 * Direct sheet metal feature model: a free closed base contour plus an ordered list of edge
 * flanges (on base edges or on the free end of another flange) and cut-outs. `regenerate`
 * rebuilds the flat pattern (outline, cuts, bend lines, reliefs), the fold map used by the 3D
 * view and the design warnings from scratch, so editing, reordering, suppressing or deleting any
 * feature regenerates everything downstream. Pure functions (no React / window / document).
 *
 * Methodology:
 *  - Flat length uses the neutral-fibre method of DIN 6935 (Normative Tier for the method):
 *    BA = π/180·angle·(r + K·t), OSSB = (r + t)·tan(angle/2), BD = 2·OSSB − BA. A flange of outside
 *    (mould-line) length F therefore adds F − BD to the flat length measured from the sharp edge.
 *  - K-factor values come from the material tables in sheetMetalFlatPattern.ts (handbook /
 *    Scientific Tier, not normative) unless overridden.
 *  - Cut-outs on flanges are stored in folded coordinates (u = distance from the flange's start
 *    sharp corner along the flange, b = width coordinate from the flange interval start); the
 *    flat position is x = X + u − BD, i.e. an exact translation, so holes across a bend map
 *    without distortion in the unrolled neutral fibre.
 *  - Warnings (minimum radius, minimum flange, hole near bend, overlap) are handbook rules of
 *    thumb (Heuristic Tier) and never block an edit.
 */
import { calcSheetMetalBA, calcSheetMetalOSSB, lookupSheetMetalKFactor } from '../sheetMetalEngine';
import { kTableForMaterial, minBendRadiusRatio, minFlangeForDie } from '../sheetMetalFlatPattern';
import { arcPoints, area2, ccw, classifyPoint, distToSegment, lineIntersection, polyOp, rectPoly, subtractAll, unionAll, type Poly, type V2 } from './geom2d';

export const SM_MODEL_VERSION = 1;

export type SmRelief = 'rectangular' | 'obround' | 'tear' | 'none';

export interface SmSettings {
  thickness: number;
  /** default inside bend radius, mm */
  radius: number;
  materialName: string;
  /** manual K-factor, or null to use the material table */
  kOverride: number | null;
  /** corner relief gap between neighbouring flanges, mm */
  cornerGap: number;
  /** base vertices (start of edge i) whose corner is closed instead of ripped */
  closedCorners?: number[];
  /** shape cut at the base end of a rip: gap only, round hole or square */
  cornerRelief?: 'gap' | 'round' | 'square';
  /** relief radius / half side, mm (default: the larger of t and the gap / 2) */
  cornerReliefSize?: number;
}

export interface SmFlange {
  id: string;
  kind: 'flange';
  name: string;
  suppressed?: boolean;
  parent: { kind: 'base'; edge: number } | { kind: 'flange'; id: string };
  /** interval along the parent edge, mm from the edge start; null = to the edge end / start */
  start: number | null;
  end: number | null;
  /** outside (mould-line) length, mm */
  length: number;
  /** signed bend angle in degrees: positive bends up (towards the top face), negative down */
  angle: number;
  /** flush: outer face flush with the sketch edge; tangent: the bend starts at the edge */
  position: 'flush' | 'tangent';
  radius?: number;
  relief: SmRelief;
  reliefWidth?: number;
  reliefDepth?: number;
}

export interface SmCut {
  id: string;
  kind: 'cut';
  name: string;
  suppressed?: boolean;
  face: { kind: 'base' } | { kind: 'flange'; id: string };
  shape: 'circle' | 'slot' | 'rect' | 'poly';
  /** base: plane coordinates; flange: u (from the flange's start sharp corner) */
  x: number;
  /** base: plane coordinates; flange: b (from the flange interval start) */
  y: number;
  d?: number;
  w?: number;
  h?: number;
  /** slot / rect orientation, degrees (flat plane) */
  rot?: number;
  points?: V2[];
  /** set when the cut comes from a Part Studio cut / hole feature */
  source?: { featureId: string; index: number; sig: string };
}

export type SmFeature = SmFlange | SmCut;

/**
 * Corner join of two coplanar flanges that meet at a corner (e.g. the lips of a box rim):
 *  - miter: both run to the corner diagonal (bisector of their root lines), `gap` apart;
 *  - overlap: `a` covers the corner square, `b` stops `gap` short of it;
 *  - open: neither covers the corner square (open corner, `gap` clearance).
 */
export interface SmJoin {
  a: string;
  b: string;
  kind: 'miter' | 'overlap' | 'open';
  /** clearance across the seam, mm */
  gap: number;
}

export interface SmModel {
  version: number;
  name: string;
  settings: SmSettings;
  base: { contour: V2[] };
  features: SmFeature[];
  /** corner joins between flanges (see SmJoin) */
  joins?: SmJoin[];
}

export function newModel(contour: V2[], settings: Partial<SmSettings> = {}, name = 'Sheet metal'): SmModel {
  return {
    version: SM_MODEL_VERSION, name,
    settings: { thickness: 2, radius: 2, materialName: 'EN AW-5052 H32', kOverride: null, cornerGap: 2, ...settings },
    base: { contour: ccw(contour) }, features: [],
  };
}

export const rectContour = (w: number, h: number, x0 = 0, y0 = 0): V2[] => rectPoly(x0, y0, x0 + w, y0 + h);

/** Rounded rectangle with sampled corner arcs. */
export function roundedRectContour(w: number, h: number, r: number, n = 6): V2[] {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  if (rr <= 1e-9) return rectContour(w, h);
  return [
    ...arcPoints(w - rr, rr, rr, -Math.PI / 2, 0, n), ...arcPoints(w - rr, h - rr, rr, 0, Math.PI / 2, n),
    ...arcPoints(rr, h - rr, rr, Math.PI / 2, Math.PI, n), ...arcPoints(rr, rr, rr, Math.PI, 1.5 * Math.PI, n),
  ];
}

/* ───────────────────────────── bend maths ───────────────────────────── */

export function kFactorFor(s: SmSettings, radius: number): number {
  if (s.kOverride !== null && Number.isFinite(s.kOverride)) return Math.min(0.5, Math.max(0.1, s.kOverride));
  return lookupSheetMetalKFactor(radius / Math.max(0.1, s.thickness), kTableForMaterial(s.materialName));
}

export interface BendCalc { alpha: number; r: number; k: number; ba: number; ossb: number; bd: number }
export function bendCalc(s: SmSettings, f: Pick<SmFlange, 'angle' | 'radius'>): BendCalc {
  const alpha = Math.min(179.5, Math.max(0.5, Math.abs(f.angle)));
  const r = Math.max(0.1, f.radius ?? s.radius);
  const k = kFactorFor(s, r);
  const ba = calcSheetMetalBA(alpha, r, k, s.thickness);
  const ossb = calcSheetMetalOSSB(alpha, r, s.thickness);
  return { alpha, r, k, ba, ossb, bd: 2 * ossb - ba };
}

/* ───────────────────────────── regeneration ───────────────────────────── */

export type WarnCode = 'min-radius' | 'min-flange' | 'hole-near-bend' | 'overlap' | 'bad-edge' | 'short-straight' | 'bad-join';
export interface SmWarning { code: WarnCode; featureId: string; severity: 'warning' | 'error'; messageEn: string; messageTr: string }

/** One bend + the straight that follows it, in the flat pattern. */
export interface SmElement {
  flangeId: string;
  rootId: string;
  /** flat frame of the chain root: point = origin + t·b + n·x */
  frame: { origin: V2; t: V2; n: V2 };
  /** flat x of bend start, bend end and element end (relative to the base edge line L0) */
  sx: number; ex: number; endX: number;
  /** width interval (b coordinates measured from the edge start) */
  lo: number; hi: number;
  /** flat x of the sharp corner of this bend */
  X: number;
  calc: BendCalc;
  signedAngle: number;
  length: number;
  direction: 'up' | 'down';
  /** parent element id or null for base flanges; chain index */
  chainIndex: number;
  /** corner-join cuts of the straight (x ≥ ex): width limit b = c0 + c1·(x − ex) at the lo / hi end */
  cutLo?: { c0: number; c1: number };
  cutHi?: { c0: number; c1: number };
}

/** Width interval of an element at flat x (corner-join cuts apply to the straight only). */
export function bRange(el: SmElement, x: number): [number, number] {
  if (x < el.ex - 1e-9) return [el.lo, el.hi];
  const u = x - el.ex;
  return [el.cutLo ? el.cutLo.c0 + el.cutLo.c1 * u : el.lo, el.cutHi ? el.cutHi.c0 + el.cutHi.c1 * u : el.hi];
}

/** bRange that, right at the start of the straight, accepts both the bend width and the cut width. */
export function bRangeAt(el: SmElement, x: number): [number, number] {
  if (Math.abs(x - el.ex) > 1e-5 || (!el.cutLo && !el.cutHi)) return bRange(el, x);
  const [l, h] = bRange(el, el.ex);
  return [Math.min(l, el.lo), Math.max(h, el.hi)];
}

/** Flat polygon of the straight of an element (x from ex to `end`), with corner-join cuts. */
export function straightPoly(el: SmElement, end: number): V2[] {
  const [l0, h0] = bRange(el, el.ex), [l1, h1] = bRange(el, end);
  return ccw([framePt(el.frame, l0, el.ex), framePt(el.frame, h0, el.ex), framePt(el.frame, h1, end), framePt(el.frame, l1, end)]);
}

/** Flat polygon of bend zone + straight of an element. */
export function elementPoly(el: SmElement, end: number): V2[] {
  const [l0, h0] = bRange(el, el.ex), [l1, h1] = bRange(el, end);
  const pts = [framePt(el.frame, el.lo, el.sx), framePt(el.frame, el.hi, el.sx), framePt(el.frame, el.hi, el.ex)];
  if (Math.abs(h0 - el.hi) > 1e-6) pts.push(framePt(el.frame, h0, el.ex));
  pts.push(framePt(el.frame, h1, end), framePt(el.frame, l1, end));
  if (Math.abs(l0 - el.lo) > 1e-6) pts.push(framePt(el.frame, l0, el.ex));
  pts.push(framePt(el.frame, el.lo, el.ex));
  return ccw(pts);
}

export interface SmBendLine { flangeId: string; p0: V2; p1: V2; direction: 'up' | 'down'; angle: number; radius: number; ba: number; k: number; bd: number }
export interface SmCutLoop { id: string; poly: V2[]; circle?: { cx: number; cy: number; r: number } }
export interface SmEdgeRef { id: string; kind: 'base' | 'flange-tip'; edge?: number; flangeId?: string; a: V2; b: V2; len: number; t: V2; n: V2 }

export interface SmResult {
  outline: Poly[];
  cutLoops: SmCutLoop[];
  bendLines: SmBendLine[];
  slits: Array<{ a: V2; b: V2 }>;
  elements: SmElement[];
  warnings: SmWarning[];
  edges: SmEdgeRef[];
  /** overall flat bounding box */
  bounds: { x0: number; y0: number; x1: number; y1: number };
  settings: SmSettings;
}

const sub = (a: V2, b: V2): V2 => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: V2, b: V2): V2 => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: V2, k: number): V2 => ({ x: a.x * k, y: a.y * k });
const dot = (a: V2, b: V2) => a.x * b.x + a.y * b.y;
const len = (a: V2) => Math.hypot(a.x, a.y);
const unit = (a: V2): V2 => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const framePt = (f: SmElement['frame'], b: number, x: number): V2 => ({ x: f.origin.x + f.t.x * b + f.n.x * x, y: f.origin.y + f.t.y * b + f.n.y * x });

export const flangeOf = (m: SmModel, id: string): SmFlange | undefined => m.features.find((f): f is SmFlange => f.kind === 'flange' && f.id === id);

function isFullFlush(f: SmFlange, edgeLen: number): boolean {
  return f.position === 'flush' && (f.start === null || f.start <= 1e-6) && (f.end === null || f.end >= edgeLen - 1e-6);
}

/** Rebuilds everything from the model. */
export function regenerate(model: SmModel): SmResult {
  const s = model.settings;
  const t = Math.max(0.1, s.thickness);
  const C = ccw(model.base.contour);
  const n = C.length;
  const warnings: SmWarning[] = [];
  const active = model.features.filter((f) => !f.suppressed);
  const flanges = active.filter((f): f is SmFlange => f.kind === 'flange');
  const cuts = active.filter((f): f is SmCut => f.kind === 'cut');

  // base edges
  const edge = (i: number) => {
    const a = C[i], b = C[(i + 1) % n], d = sub(b, a), l = len(d), tt = unit(d);
    return { a, b, l, t: tt, n: { x: tt.y, y: -tt.x } };
  };
  const baseFlangesOn = (i: number) => flanges.filter((f) => f.parent.kind === 'base' && f.parent.edge === i);

  // inset base polygon for full flush flanges
  const fullFlush = new Map<number, number>(); // edge index → O
  const fullAny = new Set<number>();
  for (let i = 0; i < n; i++) {
    for (const f of baseFlangesOn(i)) {
      const e = edge(i);
      const full = (f.start === null || f.start <= 1e-6) && (f.end === null || f.end >= e.l - 1e-6);
      if (full) fullAny.add(i);
      if (isFullFlush(f, e.l)) fullFlush.set(i, bendCalc(s, f).ossb);
    }
  }
  const lineOf = (i: number) => {
    const e = edge(i);
    const o = fullFlush.get(i) ?? 0;
    return { p: sub(e.a, mul(e.n, o)), d: e.t };
  };
  const P1: Poly = C.map((v, j) => {
    const li = lineOf((j - 1 + n) % n), lj = lineOf(j);
    const hit = lineIntersection(li.p, li.d, lj.p, lj.d);
    return hit ?? v;
  });

  // flange chains
  const elements: SmElement[] = [];
  const elemOf = new Map<string, SmElement>();
  const resolve = (f: SmFlange, depth = 0): SmElement | null => {
    if (elemOf.has(f.id)) return elemOf.get(f.id)!;
    if (depth > 20) return null;
    const c = bendCalc(s, f);
    const dir: 'up' | 'down' = f.angle >= 0 ? 'up' : 'down';
    let el: SmElement;
    if (f.parent.kind === 'base') {
      const i = f.parent.edge;
      if (i < 0 || i >= n) { warnings.push({ code: 'bad-edge', featureId: f.id, severity: 'error', messageEn: `${f.name}: the base edge no longer exists.`, messageTr: `${f.name}: taban kenarı artık yok.` }); return null; }
      const e = edge(i);
      let lo = Math.max(0, f.start ?? 0), hi = Math.min(e.l, f.end ?? e.l);
      if (fullFlush.has(i) && isFullFlush(f, e.l)) {
        const c0 = P1[i], c1 = P1[(i + 1) % n];
        lo = dot(sub(c0, e.a), e.t); hi = dot(sub(c1, e.a), e.t);
      }
      const gapAt = (v: number) => ((s.closedCorners ?? []).includes(v) ? 0 : s.cornerGap);
      const full = (f.start === null || f.start <= 1e-6) && (f.end === null || f.end >= e.l - 1e-6);
      if (full) {
        if (fullAny.has((i - 1 + n) % n)) lo += gapAt(i) / 2;
        if (fullAny.has((i + 1) % n)) hi -= gapAt((i + 1) % n) / 2;
      }
      if (hi - lo < 0.5) { warnings.push({ code: 'bad-edge', featureId: f.id, severity: 'error', messageEn: `${f.name}: the flange width is zero.`, messageTr: `${f.name}: flanş genişliği sıfır.` }); return null; }
      const X = f.position === 'flush' ? 0 : c.ossb;
      const sx = X - c.ossb;
      el = { flangeId: f.id, rootId: f.id, frame: { origin: e.a, t: e.t, n: e.n }, sx, ex: sx + c.ba, endX: X + f.length - c.bd, lo, hi, X, calc: c, signedAngle: f.angle, length: f.length, direction: dir, chainIndex: 0 };
    } else {
      const pf = flangeOf(model, f.parent.id);
      const pe = pf && !pf.suppressed ? resolve(pf, depth + 1) : null;
      if (!pe) return null;
      const X = pe.endX; // sharp corner of the child bend = end of the parent's flat extent (mould-line sharp)
      const sx = X - c.ossb;
      const lo = Math.max(pe.lo, pe.lo + (f.start ?? 0)), hi = Math.min(pe.hi, f.end === null ? pe.hi : pe.lo + f.end);
      el = { flangeId: f.id, rootId: pe.rootId, frame: pe.frame, sx, ex: sx + c.ba, endX: X + f.length - c.bd, lo, hi, X, calc: c, signedAngle: f.angle, length: f.length, direction: dir, chainIndex: pe.chainIndex + 1 };
      if (hi - lo < 0.5) return null;
    }
    elemOf.set(f.id, el);
    elements.push(el);
    return el;
  };
  flanges.forEach((f) => resolve(f));
  // the straight of a flange ends where its child bends start
  for (const el of elements) {
    const kids = elements.filter((k) => flangeOf(model, k.flangeId)?.parent.kind === 'flange' && (flangeOf(model, k.flangeId)!.parent as { id: string }).id === el.flangeId);
    if (kids.length) el.endX = Math.min(...kids.map((k) => k.sx));
    const straight = el.endX - el.ex;
    if (straight < -1e-6) warnings.push({ code: 'short-straight', featureId: el.flangeId, severity: 'warning', messageEn: `${flangeOf(model, el.flangeId)?.name}: the flange is shorter than its own bend setback; increase the length.`, messageTr: `${flangeOf(model, el.flangeId)?.name}: flanş kendi büküm payından kısa; boyu artırın.` });
  }

  // corner joins (miter / overlap / open) between coplanar flanges
  applyJoins(model, elements, s, warnings);

  // flat regions
  const quads: Poly[] = elements.map((el) => elementPoly(el, Math.max(el.endX, el.ex + 0.01)));

  // relief notches next to partial flanges (base flanges)
  const notches: Poly[] = [];
  const slits: Array<{ a: V2; b: V2 }> = [];
  for (const el of elements) {
    const f = flangeOf(model, el.flangeId)!;
    if (f.parent.kind !== 'base' || f.relief === 'none') continue;
    const e = edge(f.parent.edge);
    const w = Math.max(0.5, f.reliefWidth ?? t);
    const depth = Math.max(0.5, f.reliefDepth ?? el.calc.ossb + el.calc.r);
    const sides: Array<{ at: number; dir: 1 | -1; avail: number }> = [];
    if (el.lo > 1e-6) sides.push({ at: el.lo, dir: -1, avail: el.lo });
    if (el.hi < e.l - 1e-6) sides.push({ at: el.hi, dir: 1, avail: e.l - el.hi });
    for (const sd of sides) {
      const ww = Math.min(w, sd.avail);
      const b0 = sd.dir === -1 ? sd.at - ww : sd.at, b1 = sd.dir === -1 ? sd.at : sd.at + ww;
      const xTop = Math.max(0, el.ex) + 0.001, xBot = -depth;
      if (f.relief === 'tear') {
        slits.push({ a: framePt(el.frame, sd.at, xBot), b: framePt(el.frame, sd.at, xTop) });
      } else if (f.relief === 'obround') {
        const cb = (b0 + b1) / 2, r = ww / 2;
        const pts: V2[] = [framePt(el.frame, b0, xTop), framePt(el.frame, b1, xTop), framePt(el.frame, b1, xBot + r)];
        for (const p of arcPoints(cb, xBot + r, r, 0, -Math.PI, 8).slice(1, -1)) pts.push(framePt(el.frame, p.x, p.y));
        pts.push(framePt(el.frame, b0, xBot + r));
        notches.push(ccw(pts));
      } else {
        notches.push(ccw([framePt(el.frame, b0, xBot), framePt(el.frame, b1, xBot), framePt(el.frame, b1, xTop), framePt(el.frame, b0, xTop)]));
      }
    }
  }

  // corner reliefs at ripped corners between two full flanges
  const kind = s.cornerRelief ?? 'gap';
  if (kind !== 'gap') {
    for (let j = 0; j < n; j++) {
      if (!fullAny.has((j - 1 + n) % n) || !fullAny.has(j) || (s.closedCorners ?? []).includes(j)) continue;
      const rho = Math.max(0.5, s.cornerReliefSize ?? Math.max(t, s.cornerGap / 2));
      const c = P1[j];
      notches.push(ccw(kind === 'round' ? arcPoints(c.x, c.y, rho, 0, 2 * Math.PI, 24).slice(0, -1) : [{ x: c.x - rho, y: c.y - rho }, { x: c.x + rho, y: c.y - rho }, { x: c.x + rho, y: c.y + rho }, { x: c.x - rho, y: c.y + rho }]));
    }
  }

  let outline = unionAll([ccw(P1), ...quads]);
  outline = subtractAll(outline, notches);
  outline.sort((a, b) => Math.abs(area2(b)) - Math.abs(area2(a)));

  // bend lines
  const bendLines: SmBendLine[] = elements.map((el) => {
    const xc = (el.sx + el.ex) / 2;
    return { flangeId: el.flangeId, p0: framePt(el.frame, el.lo, xc), p1: framePt(el.frame, el.hi, xc), direction: el.direction, angle: el.calc.alpha, radius: el.calc.r, ba: el.calc.ba, k: el.calc.k, bd: el.calc.bd };
  });

  // cut-outs
  const cutLoops: SmCutLoop[] = [];
  for (const c of cuts) {
    let place: (p: V2) => V2 = (p) => p;
    let owner: SmElement | null = null;
    if (c.face.kind === 'flange') {
      owner = elemOf.get(c.face.id) ?? null;
      if (!owner) continue;
      const o = owner;
      place = (p) => framePt(o.frame, o.lo + p.y, o.X + p.x - o.calc.bd);
    }
    const cx = c.x, cy = c.y;
    const local = cutShape(c).map((p) => ({ x: cx + p.x, y: cy + p.y }));
    const poly = local.map(place);
    if (c.shape === 'circle') {
      const ctr = place({ x: cx, y: cy });
      cutLoops.push({ id: c.id, poly, circle: { cx: ctr.x, cy: ctr.y, r: (c.d ?? 6) / 2 } });
    } else cutLoops.push({ id: c.id, poly });
  }

  // edges for picking
  const edges: SmEdgeRef[] = [];
  for (let i = 0; i < n; i++) {
    if (fullAny.has(i)) continue;
    const e = edge(i);
    edges.push({ id: `base:${i}`, kind: 'base', edge: i, a: e.a, b: e.b, len: e.l, t: e.t, n: e.n });
  }
  for (const el of elements) {
    const hasChild = elements.some((k) => { const kf = flangeOf(model, k.flangeId); return kf?.parent.kind === 'flange' && kf.parent.id === el.flangeId; });
    if (hasChild) continue;
    const [tl, th] = bRange(el, el.endX);
    edges.push({ id: `tip:${el.flangeId}`, kind: 'flange-tip', flangeId: el.flangeId, a: framePt(el.frame, tl, el.endX), b: framePt(el.frame, th, el.endX), len: th - tl, t: el.frame.t, n: el.frame.n });
  }

  // warnings
  const ratio = minBendRadiusRatio(s.materialName);
  for (const el of elements) {
    const f = flangeOf(model, el.flangeId)!;
    if (el.calc.r < ratio * t - 1e-9) {
      warnings.push({ code: 'min-radius', featureId: f.id, severity: el.calc.r < t ? 'error' : 'warning',
        messageEn: `${f.name}: inside radius ${el.calc.r} mm is below ${(ratio * t).toFixed(2)} mm (${ratio}·t) for ${s.materialName}.`,
        messageTr: `${f.name}: iç yarıçap ${el.calc.r} mm, ${s.materialName} için ${(ratio * t).toFixed(2)} mm (${ratio}·t) altında.` });
    }
    const minF = minFlangeForDie(t);
    if (f.length < minF - 1e-9) {
      warnings.push({ code: 'min-flange', featureId: f.id, severity: 'warning',
        messageEn: `${f.name}: length ${f.length} mm is below ${minF.toFixed(1)} mm (0.7·V) for the die.`,
        messageTr: `${f.name}: boy ${f.length} mm, kalıp için ${minF.toFixed(1)} mm (0.7·V) altında.` });
    }
  }
  for (const c of cutLoops) {
    for (const el of elements) {
      const zoneLim = 2 * t + el.calc.r;
      const zone: Poly = [framePt(el.frame, el.lo - zoneLim, el.sx - zoneLim), framePt(el.frame, el.hi + zoneLim, el.sx - zoneLim), framePt(el.frame, el.hi + zoneLim, el.ex + zoneLim), framePt(el.frame, el.lo - zoneLim, el.ex + zoneLim)];
      const hit = c.poly.some((p) => classifyPoint(p, zone) >= 0);
      if (hit) {
        const f = flangeOf(model, el.flangeId)!;
        warnings.push({ code: 'hole-near-bend', featureId: c.id, severity: 'warning',
          messageEn: `${model.features.find((x) => x.id === c.id)?.name}: within ${zoneLim.toFixed(1)} mm (2·t + r) of bend ${f.name}; it will distort.`,
          messageTr: `${model.features.find((x) => x.id === c.id)?.name}: ${f.name} bükümüne ${zoneLim.toFixed(1)} mm (2·t + r) içinde; deformasyon olur.` });
        break;
      }
    }
  }
  const joined = new Set((model.joins ?? []).flatMap((j) => [`${j.a}|${j.b}`, `${j.b}|${j.a}`]));
  for (let i = 0; i < quads.length; i++) for (let j = i + 1; j < quads.length; j++) {
    const a = elements[i], b = elements[j];
    if (a.rootId === b.rootId && a.chainIndex !== b.chainIndex) continue;
    if (joined.has(`${a.flangeId}|${b.flangeId}`)) continue;
    const inter = Math.abs(area2(quads[i])) - polyOp(quads[i], quads[j], 'diff').reduce((s2, p) => s2 + Math.abs(area2(p)), 0);
    if (inter > 0.5) {
      warnings.push({ code: 'overlap', featureId: b.flangeId, severity: 'error',
        messageEn: `${flangeOf(model, b.flangeId)?.name} overlaps ${flangeOf(model, a.flangeId)?.name} in the flat pattern (${inter.toFixed(1)} mm²).`,
        messageTr: `${flangeOf(model, b.flangeId)?.name}, düz açınımda ${flangeOf(model, a.flangeId)?.name} ile çakışıyor (${inter.toFixed(1)} mm²).` });
    }
  }

  const all = [...outline.flat(), ...cutLoops.flatMap((c) => c.poly)];
  const bounds = all.length
    ? { x0: Math.min(...all.map((p) => p.x)), y0: Math.min(...all.map((p) => p.y)), x1: Math.max(...all.map((p) => p.x)), y1: Math.max(...all.map((p) => p.y)) }
    : { x0: 0, y0: 0, x1: 1, y1: 1 };
  return { outline, cutLoops, bendLines, slits, elements, warnings, edges, bounds, settings: s };
}

/* ───────────────────────────── corner joins ───────────────────────────── */

type V3 = [number, number, number];
const d3 = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const s3 = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const n3 = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const x3 = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];

/** Folded straight of an element as a plane frame: point(b, x) = O + (b − bRef)·tA + (x − ex)·vA (mid-surface). */
export interface StraightFrame { el: SmElement; O: V3; t: V3; v: V3; n: V3; bRef: number; depth: number }

function straightFrame(model: SmModel, pres: SmResult, el: SmElement, bRef: number): StraightFrame | null {
  const depth = el.endX - el.ex;
  if (depth < 0.05) return null;
  const mid = (b: number, x: number): V3 => {
    const a = foldPoint(model, pres, framePt(el.frame, b, x), 0), c = foldPoint(model, pres, framePt(el.frame, b, x), 1);
    return [(a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2];
  };
  const bm = (el.lo + el.hi) / 2, xm = el.ex + depth / 2, h = Math.min(1, depth / 4, (el.hi - el.lo) / 4);
  const P = mid(bm, xm);
  const t = n3(s3(mid(bm + h, xm), P)), v = n3(s3(mid(bm, xm + h), P));
  const O: V3 = [P[0] + t[0] * (bRef - bm) - v[0] * (xm - el.ex), P[1] + t[1] * (bRef - bm) - v[1] * (xm - el.ex), P[2] + t[2] * (bRef - bm) - v[2] * (xm - el.ex)];
  return { el, O, t, v, n: n3(x3(t, v)), bRef, depth };
}

/**
 * Geometry of a corner between two flanges whose straights are coplanar: f_A / f_B are the signed
 * distances (in their common plane) from each flange's root line (start of its straight), the
 * corner square is {f_A ≥ 0, f_B ≥ 0}. Returns null when they are not coplanar or parallel.
 * Heuristic Tier (plane geometry of the folded mid-surfaces).
 */
export function cornerGeometry(model: SmModel, pres: SmResult, A: SmElement, B: SmElement, t: number) {
  const fa = straightFrame(model, pres, A, A.lo), fb = straightFrame(model, pres, B, B.lo);
  if (!fa || !fb) return null;
  if (Math.abs(d3(fa.n, fb.n)) < 0.999) return null;
  if (Math.abs(d3(s3(fb.O, fa.O), fa.n)) > t / 2) return null;
  if (Math.abs(d3(fa.t, fb.t)) > 0.98) return null;
  const fA = (P: V3) => d3(s3(P, fa.O), fa.v), fB = (P: V3) => d3(s3(P, fb.O), fb.v);
  const at = (f: StraightFrame, b: number): V3 => [f.O[0] + f.t[0] * (b - f.bRef), f.O[1] + f.t[1] * (b - f.bRef), f.O[2] + f.t[2] * (b - f.bRef)];
  // the end of each flange nearer the other's root line is the corner end
  const endA: 'lo' | 'hi' = Math.abs(fB(at(fa, A.lo))) < Math.abs(fB(at(fa, A.hi))) ? 'lo' : 'hi';
  const endB: 'lo' | 'hi' = Math.abs(fA(at(fb, B.lo))) < Math.abs(fA(at(fb, B.hi))) ? 'lo' : 'hi';
  const nearA = Math.abs(fB(at(fa, endA === 'lo' ? A.lo : A.hi))), nearB = Math.abs(fA(at(fb, endB === 'lo' ? B.lo : B.hi)));
  // interior of each flange lies towards +f of the other (inward lips) or −f (outward lips)
  const inA = Math.sign(fB(at(fa, (A.lo + A.hi) / 2))), inB = Math.sign(fA(at(fb, (B.lo + B.hi) / 2)));
  return { fa, fb, fA, fB, endA, endB, nearA, nearB, inA, inB, angle: Math.acos(Math.max(-1, Math.min(1, -d3(fa.v, fb.v)))) };
}

/** Line b = c0 + c1·(x − ex) on flange f where the linear function k·P + k0 = 0. */
function cutLine(f: StraightFrame, k: V3, k0: number): { c0: number; c1: number } | null {
  const kt = d3(f.t, k);
  if (Math.abs(kt) < 1e-6) return null;
  return { c0: f.bRef - (d3(f.O, k) + k0) / kt, c1: -d3(f.v, k) / kt };
}

function applyJoins(model: SmModel, elements: SmElement[], s: SmSettings, warnings: SmWarning[]) {
  const joins = model.joins ?? [];
  if (!joins.length) return;
  const t = Math.max(0.1, s.thickness);
  const pres = { elements, settings: s } as unknown as SmResult;
  const geo = joins.map((j) => {
    const A = elements.find((e) => e.flangeId === j.a), B = elements.find((e) => e.flangeId === j.b);
    return { j, A, B, g: A && B ? cornerGeometry(model, pres, A, B, t) : null };
  });
  for (const { j, A, B, g } of geo) {
    if (!A || !B) continue;
    if (!g) {
      warnings.push({ code: 'bad-join', featureId: j.b, severity: 'warning', messageEn: `${flangeOf(model, j.a)?.name} / ${flangeOf(model, j.b)?.name}: the corner join needs two flanges in one plane; it was skipped.`, messageTr: `${flangeOf(model, j.a)?.name} / ${flangeOf(model, j.b)?.name}: köşe birleşimi aynı düzlemde iki flanş gerektirir; atlandı.` });
      continue;
    }
    const gap = Math.max(0, j.gap);
    const { fa, fb } = g;
    // f_X(P) = v_X·P − v_X·O_X ; lines on flange Y through f_X = value
    const setCut = (el: SmElement, end: 'lo' | 'hi', c: { c0: number; c1: number } | null) => { if (c) { if (end === 'lo') el.cutLo = c; else el.cutHi = c; } };
    const along = (onF: StraightFrame, other: StraightFrame, value: number) => cutLine(onF, other.v, -d3(other.O, other.v) - value);
    // extent of the corner square along each root line: the other flange's straight depth
    if (j.kind === 'miter') {
      // seam on the bisector f_A = f_B, shifted so the faces are gap apart (|f_A − f_B| = gap·sin(θ/2)
      // per side). Inward flanges keep the triangle next to their own root (own depth smaller),
      // outward flanges the one beyond it (own depth larger).
      const k: V3 = s3(fa.v, fb.v);
      const off = gap * Math.sin(g.angle / 2);
      const sA = g.inA > 0 ? -1 : 1, sB = g.inB > 0 ? -1 : 1;
      // A: f_A − f_B = sA·off ; B: f_B − f_A = sB·off
      setCut(A, g.endA, cutLine(fa, k, -d3(fa.O, fa.v) + d3(fb.O, fb.v) - sA * off));
      setCut(B, g.endB, cutLine(fb, [-k[0], -k[1], -k[2]], d3(fa.O, fa.v) - d3(fb.O, fb.v) - sB * off));
    } else if (j.kind === 'overlap') {
      // a owns the corner square; b stops short of it
      if (g.inA < 0) setCut(A, g.endA, along(fa, fb, fb.depth));
      setCut(B, g.endB, along(fb, fa, g.inB > 0 ? fa.depth + gap : -gap));
    } else {
      // open corner: both stop short of the corner square
      setCut(A, g.endA, along(fa, fb, g.inA > 0 ? fb.depth + gap / 2 : -gap / 2));
      setCut(B, g.endB, along(fb, fa, g.inB > 0 ? fa.depth + gap / 2 : -gap / 2));
    }
    for (const el of [A, B]) {
      const [l, h] = bRange(el, el.ex), [l1, h1] = bRange(el, el.endX);
      if (h - l < 0.5 || h1 - l1 < 0.5) {
        warnings.push({ code: 'bad-join', featureId: el.flangeId, severity: 'error', messageEn: `${flangeOf(model, el.flangeId)?.name}: the corner join cuts the flange away; choose another join or shorten the flange.`, messageTr: `${flangeOf(model, el.flangeId)?.name}: köşe birleşimi flanşı tamamen kesiyor; başka bir birleşim seçin veya flanşı kısaltın.` });
        delete el.cutLo; delete el.cutHi;
      }
    }
  }
}

/** Pairs of flanges that meet at a corner in one plane (candidates for a corner join). */
export function cornerPairs(model: SmModel, res: SmResult = regenerate(model)): Array<{ a: string; b: string }> {
  const t = res.settings.thickness;
  const els = res.elements.filter((e) => e.endX - e.ex > 0.05);
  const out: Array<{ a: string; b: string }> = [];
  for (let i = 0; i < els.length; i++) for (let k = i + 1; k < els.length; k++) {
    const A = els[i], B = els[k];
    if (A.rootId === B.rootId) continue;
    const g = cornerGeometry(model, res, A, B, t);
    if (!g) continue;
    // the ends must sit at the corner: within one bend setback + the corner gap of the other root line
    const reach = Math.max(A.calc.ossb, B.calc.ossb) + s3Max(model) + 2 * t;
    if (g.nearA > reach || g.nearB > reach) continue;
    const ia = model.features.findIndex((f) => f.id === A.flangeId), ib = model.features.findIndex((f) => f.id === B.flangeId);
    out.push(ia <= ib ? { a: A.flangeId, b: B.flangeId } : { a: B.flangeId, b: A.flangeId });
  }
  return out;
}
const s3Max = (m: SmModel) => Math.max(0, m.settings.cornerGap);

/** Sets one join kind on every corner pair (kind null removes the joins). */
export function setCornerJoins(model: SmModel, kind: SmJoin['kind'] | null, gap: number): SmModel {
  const base = { ...model, joins: [] as SmJoin[] };
  if (!kind) return { ...model, joins: [] };
  const pairs = cornerPairs(base);
  return { ...model, joins: pairs.map((p) => ({ ...p, kind, gap })) };
}

/** Cut-out outline relative to its centre. */
export function cutShape(c: SmCut): V2[] {
  const rot = ((c.rot ?? 0) * Math.PI) / 180, cs = Math.cos(rot), sn = Math.sin(rot);
  const rotate = (p: V2): V2 => ({ x: p.x * cs - p.y * sn, y: p.x * sn + p.y * cs });
  if (c.shape === 'circle') return arcPoints(0, 0, (c.d ?? 6) / 2, 0, 2 * Math.PI, 32).slice(0, -1);
  if (c.shape === 'slot') {
    const L = c.w ?? 20, W = c.h ?? 6, r = W / 2;
    return [...arcPoints(L / 2 - r, 0, r, -Math.PI / 2, Math.PI / 2, 10), ...arcPoints(-L / 2 + r, 0, r, Math.PI / 2, 1.5 * Math.PI, 10)].map(rotate);
  }
  if (c.shape === 'rect') { const w = c.w ?? 10, h = c.h ?? 10; return [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }].map(rotate); }
  return (c.points && c.points.length >= 3 ? c.points : [{ x: -3, y: -3 }, { x: 3, y: -3 }, { x: 0, y: 3 }]).map(rotate);
}

/** Total flat length of a straight chain, measured along the flange direction from the edge (L0). */
export function flatReach(model: SmModel, flangeId: string): number {
  const r = regenerate(model);
  return r.elements.find((e) => e.flangeId === flangeId)?.endX ?? 0;
}

/* ───────────────────────────── locating a flat point ───────────────────────────── */

export interface SmLocation { face: 'base' | 'flange'; flangeId?: string; x: number; y: number }

/** Which feature face a flat-pattern point belongs to, in the cut-out coordinates of that face. */
export function locateFlat(model: SmModel, res: SmResult, p: V2): SmLocation {
  for (const el of res.elements) {
    const q = sub(p, el.frame.origin);
    const b = dot(q, el.frame.t), x = dot(q, el.frame.n);
    const [bl, bh] = bRangeAt(el, x);
    if (b >= bl - 1e-9 && b <= bh + 1e-9 && x >= el.sx - 1e-9 && x <= el.endX + 1e-9) {
      return { face: 'flange', flangeId: el.flangeId, x: x - el.X + el.calc.bd, y: b - el.lo };
    }
  }
  return { face: 'base', x: p.x, y: p.y };
}

/* ───────────────────────────── fold map (flat → 3D) ───────────────────────────── */

export interface FoldPoint { x: number; y: number; z: number }

/**
 * 3D position of a flat point on the top (s = 0) or bottom (s = 1) face. Flat (x, y) maps to world
 * (x, z = height, −y); the base lies at height 0…t with its top face at t.
 */
export function foldPoint(model: SmModel, res: SmResult, p: V2, s: 0 | 1): FoldPoint {
  const t = res.settings.thickness;
  for (const el of res.elements) {
    const q = sub(p, el.frame.origin);
    const b = dot(q, el.frame.t), xf = dot(q, el.frame.n);
    const [bl, bh] = bRangeAt(el, xf);
    if (b < bl - 1e-7 || b > bh + 1e-7 || xf < el.sx - 1e-7 || xf > el.endX + 1e-7) continue;
    const prof = chainProfile(model, res, el.flangeId);
    const [d, h] = evalProfile(prof, xf, s, t);
    const w = add(el.frame.origin, add(mul(el.frame.t, b), mul(el.frame.n, d)));
    return { x: w.x, y: h, z: -w.y };
  }
  // vertices on a slanted corner-join cut (or on the step at the start of the straight) can
  // miss the strict test by rounding; give them to the cut flange instead of the base plane
  for (const el of res.elements) {
    if (!el.cutLo && !el.cutHi) continue;
    const q = sub(p, el.frame.origin);
    const b = dot(q, el.frame.t), xf = dot(q, el.frame.n);
    if (xf < el.ex - 1e-4 || xf > el.endX + 1e-4) continue;
    const [bl, bh] = bRange(el, Math.max(xf, el.ex));
    if (b < bl - 1e-3 || b > bh + 1e-3) continue;
    const prof = chainProfile(model, res, el.flangeId);
    const [d, h] = evalProfile(prof, Math.max(xf, el.ex), s, t);
    const w = add(el.frame.origin, add(mul(el.frame.t, b), mul(el.frame.n, d)));
    return { x: w.x, y: h, z: -w.y };
  }
  return { x: p.x, y: t - s * t, z: -p.y };
}

interface ProfSeg { sx: number; ex: number; endX: number; alpha: number; ba: number; r: number; T: [number, number]; theta: number }

const profCache = new WeakMap<SmResult, Map<string, ProfSeg[]>>();
function chainProfile(model: SmModel, res: SmResult, flangeId: string): ProfSeg[] {
  let m = profCache.get(res);
  if (!m) { m = new Map(); profCache.set(res, m); }
  const hit = m.get(flangeId);
  if (hit) return hit;
  const made = buildChainProfile(model, res, flangeId);
  m.set(flangeId, made);
  return made;
}

function buildChainProfile(model: SmModel, res: SmResult, flangeId: string): ProfSeg[] {
  const chain: SmElement[] = [];
  let cur: SmElement | undefined = res.elements.find((e) => e.flangeId === flangeId);
  while (cur) {
    chain.unshift(cur);
    const f = flangeOf(model, cur.flangeId);
    cur = f && f.parent.kind === 'flange' ? res.elements.find((e) => e.flangeId === (f.parent as { id: string }).id) : undefined;
  }
  const t = res.settings.thickness;
  const segs: ProfSeg[] = [];
  let T: [number, number] = [chain[0].sx, t];
  let theta = 0;
  for (const el of chain) {
    // straight between the previous bend end and this bend start
    const alpha = (el.signedAngle >= 0 ? 1 : -1) * (el.calc.alpha * Math.PI) / 180;
    // advance T along the previous direction to this bend's start (handled by caller via sx offsets)
    segs.push({ sx: el.sx, ex: el.ex, endX: el.endX, alpha, ba: el.calc.ba, r: el.calc.r, T: [T[0], T[1]], theta });
    // end of bend
    const up = alpha > 0;
    const nUp: [number, number] = [-Math.sin(theta), Math.cos(theta)];
    const C: [number, number] = up ? [T[0] + nUp[0] * el.calc.r, T[1] + nUp[1] * el.calc.r] : [T[0] - nUp[0] * (t + el.calc.r), T[1] - nUp[1] * (t + el.calc.r)];
    const v: [number, number] = [T[0] - C[0], T[1] - C[1]];
    const cs = Math.cos(alpha), sn = Math.sin(alpha);
    T = [C[0] + v[0] * cs - v[1] * sn, C[1] + v[0] * sn + v[1] * cs];
    theta += alpha;
    // straight after the bend up to the next element start
    const next = chain[chain.indexOf(el) + 1];
    const straight = next ? next.sx - el.ex : 0;
    T = [T[0] + Math.cos(theta) * straight, T[1] + Math.sin(theta) * straight];
  }
  return segs;
}

function evalProfile(segs: ProfSeg[], x: number, s: 0 | 1, t: number): [number, number] {
  let seg = segs[0];
  for (const g of segs) if (x >= g.sx - 1e-9) seg = g;
  const up = seg.alpha > 0;
  const nUp: [number, number] = [-Math.sin(seg.theta), Math.cos(seg.theta)];
  const P0: [number, number] = [seg.T[0] - nUp[0] * t * s, seg.T[1] - nUp[1] * t * s];
  if (x <= seg.ex) {
    const phi = seg.alpha * Math.max(0, (x - seg.sx) / Math.max(1e-9, seg.ba));
    const C: [number, number] = up ? [seg.T[0] + nUp[0] * seg.r, seg.T[1] + nUp[1] * seg.r] : [seg.T[0] - nUp[0] * (t + seg.r), seg.T[1] - nUp[1] * (t + seg.r)];
    const v: [number, number] = [P0[0] - C[0], P0[1] - C[1]];
    return [C[0] + v[0] * Math.cos(phi) - v[1] * Math.sin(phi), C[1] + v[0] * Math.sin(phi) + v[1] * Math.cos(phi)];
  }
  // after the bend: start of straight = end of arc
  const C: [number, number] = up ? [seg.T[0] + nUp[0] * seg.r, seg.T[1] + nUp[1] * seg.r] : [seg.T[0] - nUp[0] * (t + seg.r), seg.T[1] - nUp[1] * (t + seg.r)];
  const v: [number, number] = [P0[0] - C[0], P0[1] - C[1]];
  const cs = Math.cos(seg.alpha), sn = Math.sin(seg.alpha);
  const E: [number, number] = [C[0] + v[0] * cs - v[1] * sn, C[1] + v[0] * sn + v[1] * cs];
  const th = seg.theta + seg.alpha, dx = x - seg.ex;
  return [E[0] + Math.cos(th) * dx, E[1] + Math.sin(th) * dx];
}

/* ───────────────────────────── model editing helpers (pure) ───────────────────────────── */

let idSeq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(idSeq++).toString(36)}`;

export function addFlange(m: SmModel, parent: SmFlange['parent'], over: Partial<SmFlange> = {}): { model: SmModel; id: string } {
  const id = newId('fl');
  const count = m.features.filter((f) => f.kind === 'flange').length + 1;
  const f: SmFlange = { id, kind: 'flange', name: `Flange ${count}`, parent, start: null, end: null, length: 20, angle: 90, position: 'flush', relief: 'rectangular', ...over };
  return { model: { ...m, features: [...m.features, f] }, id };
}

export function addCut(m: SmModel, cut: Omit<SmCut, 'id' | 'kind' | 'name'> & { name?: string }): { model: SmModel; id: string } {
  const id = newId('cu');
  const count = m.features.filter((f) => f.kind === 'cut').length + 1;
  return { model: { ...m, features: [...m.features, { id, kind: 'cut', name: cut.name ?? `Cut ${count}`, ...cut } as SmCut] }, id };
}

export function updateFeature<T extends SmFeature>(m: SmModel, id: string, patch: Partial<T>): SmModel {
  return { ...m, features: m.features.map((f) => (f.id === id ? ({ ...f, ...patch } as SmFeature) : f)) };
}

/** Deletes a feature together with everything that depends on it (child flanges, cuts on it). */
export function deleteFeature(m: SmModel, id: string): SmModel {
  const gone = new Set([id]);
  let grew = true;
  while (grew) {
    grew = false;
    for (const f of m.features) {
      if (gone.has(f.id)) continue;
      const dep = (f.kind === 'flange' && f.parent.kind === 'flange' && gone.has(f.parent.id)) || (f.kind === 'cut' && f.face.kind === 'flange' && gone.has(f.face.id));
      if (dep) { gone.add(f.id); grew = true; }
    }
  }
  return { ...m, features: m.features.filter((f) => !gone.has(f.id)) };
}

/** Moves a feature one step in the order; a feature never moves before the flange it depends on. */
export function moveFeature(m: SmModel, id: string, dir: -1 | 1): SmModel {
  const i = m.features.findIndex((f) => f.id === id);
  const j = i + dir;
  if (i < 0 || j < 0 || j >= m.features.length) return m;
  const arr = [...m.features];
  [arr[i], arr[j]] = [arr[j], arr[i]];
  const pos = new Map(arr.map((f, k) => [f.id, k]));
  for (const f of arr) {
    const dep = f.kind === 'flange' && f.parent.kind === 'flange' ? f.parent.id : f.kind === 'cut' && f.face.kind === 'flange' ? f.face.id : null;
    if (dep && (pos.get(dep) ?? -1) > (pos.get(f.id) ?? 0)) return m;
  }
  return { ...m, features: arr };
}

export const toggleSuppress = (m: SmModel, id: string): SmModel => ({ ...m, features: m.features.map((f) => (f.id === id ? { ...f, suppressed: !f.suppressed } : f)) });

/** Warnings attached to one feature. */
export const warningsFor = (res: SmResult, id: string) => res.warnings.filter((w) => w.featureId === id);

/** Overall flat size, mm. */
export const flatSize = (res: SmResult) => ({ w: res.bounds.x1 - res.bounds.x0, h: res.bounds.y1 - res.bounds.y0 });

export { distToSegment };
