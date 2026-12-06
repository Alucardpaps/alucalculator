/**
 * Sheet metal flat pattern: K-factor by material and r/t (with manual override), true flat
 * outline including partial flanges and bend reliefs, design checks, bend table and DXF.
 * Pure functions (no React / window / document); builds on the chain model of sheetMetalEngine.
 *
 * Methodology:
 *  - Flat length = Σ straight legs + Σ BA, with BA = π/180 · angle · (r + K·t). The correction
 *    form L = a + b + v, v = BA − 2·(r+t)·tan(angle/2) (= −BD) is the DIN 6935 method
 *    (Normative Tier for the method; the standard's tabulated correction values are not
 *    reproduced here).
 *  - K-factor values by material and r/t are typical handbook values for air bending
 *    (Scientific / handbook Tier, NOT normative) — confirm with trial bends on the real tooling.
 *    A manual K override replaces the table.
 *  - Checks (min bend radius, min flange for the die, hole near a bend, flat self-overlap) are
 *    handbook rules of thumb (Heuristic Tier) and report warnings; they never change geometry.
 * Regression tests: src/tests/sheet-metal-flat-pattern.test.ts.
 */
import {
  calcSheetMetalOSSB,
  calculateCutoutFlatCoordinates,
  calculateSheetMetalAnalysis,
  type Point2D,
  type SheetMetalAnalysisResult,
  type SheetMetalBendAnalysisRow,
  type SheetMetalCutout,
  type SheetMetalKRow,
  type SheetMetalSpec,
} from './sheetMetalEngine';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';

export const FLAT_PATTERN_ENGINE_VERSION = '1.0.0';

/* ───────────────────────────── K-factor ───────────────────────────── */

export type SheetMaterialFamily = 'aluminum-soft' | 'aluminum-hard' | 'steel' | 'stainless' | 'copper-brass' | 'generic';

export function sheetMaterialFamily(materialName: string): SheetMaterialFamily {
  const n = (materialName || '').toLowerCase();
  if (/6061|7075|2024|t6|h18|h38/.test(n) && /al|6061|7075|2024/.test(n)) return 'aluminum-hard';
  if (/\bal\b|alu|alumin|en aw|5052|5754|3003|1050|almg/.test(n)) return 'aluminum-soft';
  if (/stainless|1\.4301|1\.4404|304|316|inox|paslanmaz/.test(n)) return 'stainless';
  if (/brass|copper|bakır|pirinç|cu\b|cuzn|ms58/.test(n)) return 'copper-brass';
  if (/steel|çelik|celik|s235|s355|dc01|dx51|st37|st52|fe\b/.test(n)) return 'steel';
  return 'generic';
}

const RT_EDGES: Array<[number, number]> = [[0, 1], [1, 3], [3, 5], [5, 1e9]];
const K_VALUES: Record<SheetMaterialFamily, [number, number, number, number]> = {
  'aluminum-soft': [0.33, 0.38, 0.43, 0.46],
  'aluminum-hard': [0.35, 0.40, 0.44, 0.47],
  steel: [0.35, 0.40, 0.45, 0.48],
  stainless: [0.38, 0.42, 0.46, 0.49],
  'copper-brass': [0.34, 0.39, 0.44, 0.47],
  generic: [0.33, 0.40, 0.45, 0.50],
};

/** K-factor table (r/t bands) for a material — handbook values, not normative. */
export function kTableForMaterial(materialName: string): SheetMetalKRow[] {
  return kTableForFamily(sheetMaterialFamily(materialName));
}

/** K-factor table (r/t bands) for a material family — handbook values, not normative. */
export function kTableForFamily(family: SheetMaterialFamily): SheetMetalKRow[] {
  const v = K_VALUES[family] ?? K_VALUES.generic;
  return RT_EDGES.map(([rtMin, rtMax], i) => ({ rtMin, rtMax, k: v[i] }));
}

/** Spec with the material K table applied, or one fixed K when `kOverride` is given. */
export function withKFactor(spec: SheetMetalSpec, opts: { kOverride?: number | null; useMaterialTable?: boolean } = {}): SheetMetalSpec {
  if (opts.kOverride !== undefined && opts.kOverride !== null && Number.isFinite(opts.kOverride)) {
    const k = Math.min(0.5, Math.max(0.1, opts.kOverride));
    return { ...spec, kTable: [{ rtMin: 0, rtMax: 1e9, k }] };
  }
  if (opts.useMaterialTable !== false) return { ...spec, kTable: kTableForMaterial(spec.materialName) };
  return spec;
}

/** Bend allowance from the BD (round trip): BA = 2·OSSB − BD. */
export function bendAllowanceFromDeduction(angleDeg: number, radius: number, thickness: number, bd: number): number {
  return 2 * calcSheetMetalOSSB(angleDeg, radius, thickness) - bd;
}

/* ───────────────────────────── outline ───────────────────────────── */

export interface FlatSegment { kind: 'flange' | 'bend'; index: number; x0: number; x1: number; lo: number; hi: number }
export interface FlatBendLine { index: number; x: number; xStart: number; xEnd: number; yLo: number; yHi: number; direction: 'up' | 'down'; angle: number; radius: number; ba: number; label: string }
export interface FlatSlit { a: Point2D; b: Point2D }
export interface FlatCutoutShape { id: string; kind: 'circle' | 'polygon'; cx: number; cy: number; r?: number; points?: Point2D[] }

export interface FlatPattern {
  /** closed outer contour (counter-clockwise), mm */
  outline: Point2D[];
  segments: FlatSegment[];
  bendLines: FlatBendLine[];
  cutouts: FlatCutoutShape[];
  /** zero-width tear reliefs */
  slits: FlatSlit[];
  length: number;
  width: number;
  analysis: SheetMetalAnalysisResult;
  warnings: string[];
}

const arc = (cx: number, cy: number, r: number, a0: number, a1: number, n = 10): Point2D[] =>
  Array.from({ length: n + 1 }, (_, i) => {
    const a = a0 + ((a1 - a0) * i) / n;
    return { x: cx + r * Math.cos(a), y: cy + r * Math.sin(a) };
  });

/** One long side of the outline, left → right, in a frame where "narrowing" means y grows. */
function sidePath(segs: FlatSegment[], vals: number[], bendReliefs: Map<number, { type: string; w: number; d: number }>, slits: FlatSlit[], mirrorH: number | null): Point2D[] {
  const map = (y: number) => (mirrorH === null ? y : mirrorH - y);
  const pts: Point2D[] = [];
  const push = (x: number, y: number) => pts.push({ x, y: map(y) });
  segs.forEach((s, i) => {
    const y = vals[i];
    if (i === 0) { push(s.x0, y); }
    else {
      const prev = vals[i - 1];
      const xb = s.x0;
      const rel = s.kind === 'bend' ? bendReliefs.get(s.index) : undefined;
      if (y > prev + 1e-9 && rel && rel.type !== 'none') {
        const w = Math.min(rel.w, y - prev);
        const d = Math.max(0.1, Math.min(rel.d, xb - segs[0].x0));
        if (rel.type === 'tear') {
          push(xb, prev); push(xb, y);
          slits.push({ a: { x: xb - d, y: map(y) }, b: { x: xb, y: map(y) } });
        } else if (rel.type === 'obround' && w > 1e-6) {
          const cx = xb - d + w / 2;
          push(xb, prev); push(xb, y - w); push(cx, y - w);
          for (const p of arc(cx, y - w / 2, w / 2, -Math.PI / 2, -3 * Math.PI / 2, 8).slice(1)) pts.push({ x: p.x, y: map(p.y) });
          push(xb, y);
        } else if (w > 1e-6) {
          push(xb, prev); push(xb, y - w); push(xb - d, y - w); push(xb - d, y); push(xb, y);
        } else { push(xb, prev); push(xb, y); }
      } else {
        push(xb, prev); push(xb, y);
      }
    }
    push(s.x1, y);
  });
  return pts;
}

function cutoutHalfExtentX(c: SheetMetalCutout): number {
  if (c.type === 'round_hole') return (c.diameter || 8) / 2;
  if (c.type === 'custom_path' && c.profile?.length) return Math.max(...c.profile.map((p) => Math.abs(p.x)));
  return (c.length || 20) / 2;
}

function cutoutShape(spec: SheetMetalSpec, c: SheetMetalCutout): FlatCutoutShape {
  const { flatX, flatY } = calculateCutoutFlatCoordinates(spec, c);
  if (c.type === 'round_hole') return { id: c.id, kind: 'circle', cx: flatX, cy: flatY, r: (c.diameter || 8) / 2 };
  if (c.type === 'custom_path' && c.profile && c.profile.length >= 3) {
    return { id: c.id, kind: 'polygon', cx: flatX, cy: flatY, points: c.profile.map((p) => ({ x: flatX + p.x, y: flatY + p.y })) };
  }
  const hl = (c.length || (c.type === 'slot' ? 24 : 20)) / 2, hw = (c.width || 10) / 2;
  if (c.type === 'slot') {
    const pts = [...arc(flatX + hl - hw, flatY, hw, -Math.PI / 2, Math.PI / 2, 8), ...arc(flatX - hl + hw, flatY, hw, Math.PI / 2, (3 * Math.PI) / 2, 8)];
    return { id: c.id, kind: 'polygon', cx: flatX, cy: flatY, points: pts };
  }
  return { id: c.id, kind: 'polygon', cx: flatX, cy: flatY, points: [{ x: flatX - hl, y: flatY - hw }, { x: flatX + hl, y: flatY - hw }, { x: flatX + hl, y: flatY + hw }, { x: flatX - hl, y: flatY + hw }] };
}

/** Builds the flat outline, bend lines, cut-outs and reliefs of the spec. */
export function buildFlatPattern(spec: SheetMetalSpec): FlatPattern {
  const analysis = calculateSheetMetalAnalysis(spec);
  const H = Math.max(1, spec.length);
  const t = Math.max(0.2, spec.thickness);
  const warnings: string[] = [];
  const segments: FlatSegment[] = [];
  const reliefs = new Map<number, { type: string; w: number; d: number }>();
  let lo = 0, hi = H, x = 0;
  segments.push({ kind: 'flange', index: 0, x0: 0, x1: analysis.firstStraightFlangeMm, lo, hi });
  x = analysis.firstStraightFlangeMm;
  const bendLines: FlatBendLine[] = [];
  analysis.rows.forEach((row, i) => {
    const b = spec.bends[i];
    if (row.edge === 'side_a' || row.edge === 'side_b' || row.edge === 'start') {
      warnings.push(`Bend ${row.index} is a side-edge flange: its tab is not part of this flat outline.`);
    }
    if (row.widthMode === 'partial') {
      const nlo = Math.max(lo, row.offsetStart ?? 0), nhi = Math.min(hi, nlo + (row.flangeWidth ?? H));
      if (nlo > lo + 1e-9 || nhi < hi - 1e-9) {
        const rt = b.reliefType;
        reliefs.set(row.index, { type: rt || 'rectangular', w: Math.max(0.5, b.reliefWidth ?? t), d: Math.max(0.5, b.reliefDepth ?? row.radius + t) });
      }
      lo = nlo; hi = nhi;
    }
    segments.push({ kind: 'bend', index: row.index, x0: x, x1: x + row.ba, lo, hi });
    bendLines.push({
      index: row.index, x: x + row.ba / 2, xStart: x, xEnd: x + row.ba, yLo: lo, yHi: hi, direction: row.direction, angle: row.angle, radius: row.radius, ba: row.ba,
      label: `B${row.index} ${row.direction === 'up' ? 'UP' : 'DOWN'} ${row.angle}deg R${row.radius}`,
    });
    x += row.ba;
    segments.push({ kind: 'flange', index: row.index, x0: x, x1: x + row.straightFlangeMm, lo, hi });
    x += row.straightFlangeMm;
  });
  const slits: FlatSlit[] = [];
  const bottom = sidePath(segments, segments.map((s) => s.lo), reliefs, slits, null);
  const topMirror = sidePath(segments, segments.map((s) => H - s.hi), reliefs, slits, H);
  const outline = [...bottom, ...topMirror.reverse()];
  const cutouts = (spec.cutouts || []).map((c) => cutoutShape(spec, c));
  return { outline: dedupe(outline), segments, bendLines, cutouts, slits, length: x, width: H, analysis, warnings };
}

/** Drops repeated points and points lying on a straight run between their neighbours. */
function dedupe(p: Point2D[]): Point2D[] {
  const d = p.filter((q, i) => { const n = p[(i + 1) % p.length]; return Math.hypot(q.x - n.x, q.y - n.y) > 1e-9; });
  return d.filter((q, i) => {
    const a = d[(i - 1 + d.length) % d.length], b = d[(i + 1) % d.length];
    return Math.abs((q.x - a.x) * (b.y - q.y) - (q.y - a.y) * (b.x - q.x)) > 1e-9;
  });
}

export function polygonArea(p: Point2D[]): number {
  let a = 0;
  for (let i = 0; i < p.length; i++) { const q = p[(i + 1) % p.length]; a += p[i].x * q.y - q.x * p[i].y; }
  return a / 2;
}

/* ───────────────────────────── checks ───────────────────────────── */

export type CheckCode = 'min-radius' | 'min-flange' | 'hole-near-bend' | 'self-overlap' | 'side-flange' | 'cracking';
export interface SheetMetalCheck { code: CheckCode; severity: 'warning' | 'error'; bendIndex?: number; cutoutId?: string; messageEn: string; messageTr: string; value?: number; limit?: number }

/** Minimum inside bend radius / t by material (handbook, air bending). */
export function minBendRadiusRatio(materialName: string): number {
  const n = materialName.toLowerCase();
  const fam = sheetMaterialFamily(materialName);
  if (/7075/.test(n)) return 4;
  if (/6061|2024/.test(n)) return 2.5;
  switch (fam) {
    case 'aluminum-hard': return 2.5;
    case 'aluminum-soft': return 1;
    case 'stainless': return 1.5;
    case 'copper-brass': return 0.5;
    case 'steel': return 1;
    default: return 1;
  }
}

/** Die opening V (mm) by thickness: 6t below 3 mm, 8t to 10 mm, 10t above. */
export function dieOpeningV(t: number): number { return t < 3 ? 6 * t : t <= 10 ? 8 * t : 10 * t; }
/** Minimum outside flange length for that die: 0.7·V. */
export function minFlangeForDie(t: number): number { return 0.7 * dieOpeningV(t); }

const rectOverlap = (a: { x0: number; x1: number; y0: number; y1: number }, b: { x0: number; x1: number; y0: number; y1: number }) =>
  Math.min(a.x1, b.x1) - Math.max(a.x0, b.x0) > 1e-6 && Math.min(a.y1, b.y1) - Math.max(a.y0, b.y0) > 1e-6;

export function checkSheetMetal(spec: SheetMetalSpec): SheetMetalCheck[] {
  const out: SheetMetalCheck[] = [];
  const fp = buildFlatPattern(spec);
  const t = Math.max(0.2, spec.thickness);
  const ratio = minBendRadiusRatio(spec.materialName);
  fp.analysis.rows.forEach((r: SheetMetalBendAnalysisRow) => {
    if (r.radius < ratio * t - 1e-9) {
      out.push({ code: 'min-radius', severity: r.radius < t ? 'error' : 'warning', bendIndex: r.index, value: r.radius, limit: ratio * t,
        messageEn: `Bend ${r.index}: inside radius ${r.radius} mm is below the minimum ${(ratio * t).toFixed(2)} mm (${ratio}·t) for ${spec.materialName}; cracking risk.`,
        messageTr: `Büküm ${r.index}: iç yarıçap ${r.radius} mm, ${spec.materialName} için asgari ${(ratio * t).toFixed(2)} mm (${ratio}·t) değerinin altında; çatlama riski.` });
    }
    const minF = minFlangeForDie(t);
    if (r.flange < minF - 1e-9) {
      out.push({ code: 'min-flange', severity: 'warning', bendIndex: r.index, value: r.flange, limit: minF,
        messageEn: `Bend ${r.index}: flange ${r.flange} mm is shorter than ${minF.toFixed(1)} mm (0.7·V, V=${dieOpeningV(t).toFixed(1)} mm); it may not seat on the die.`,
        messageTr: `Büküm ${r.index}: flanş ${r.flange} mm, ${minF.toFixed(1)} mm (0.7·V, V=${dieOpeningV(t).toFixed(1)} mm) değerinden kısa; kalıba oturmayabilir.` });
    }
    if (r.edge === 'side_a' || r.edge === 'side_b' || r.edge === 'start') {
      out.push({ code: 'side-flange', severity: 'warning', bendIndex: r.index,
        messageEn: `Bend ${r.index}: side-edge flange is not included in the flat outline / DXF.`,
        messageTr: `Büküm ${r.index}: yan kenar flanşı düz açınım konturuna / DXF'e dahil edilmedi.` });
    }
  });
  // hole edge to nearest bend tangent line
  (spec.cutouts || []).forEach((c, i) => {
    const s = fp.cutouts[i];
    if (!s) return;
    const half = cutoutHalfExtentX(c);
    for (const bl of fp.bendLines) {
      if (s.cy < bl.yLo - half || s.cy > bl.yHi + half) continue;
      const gap = Math.max(bl.xStart - (s.cx + half), (s.cx - half) - bl.xEnd, 0);
      const limit = 2 * t + bl.radius;
      if (gap < limit - 1e-9) {
        out.push({ code: 'hole-near-bend', severity: 'warning', cutoutId: c.id, bendIndex: bl.index, value: gap, limit,
          messageEn: `${c.name || c.id}: ${gap.toFixed(1)} mm from bend ${bl.index}, below ${limit.toFixed(1)} mm (2·t + r); it will distort.`,
          messageTr: `${c.name || c.id}: büküm ${bl.index}'e ${gap.toFixed(1)} mm, asgari ${limit.toFixed(1)} mm (2·t + r) altında; deformasyon olur.` });
        break;
      }
    }
  });
  // self-overlap: relief notches must not run into a cut-out, and side tabs of one flange must not overlap
  const tabs: Array<{ x0: number; x1: number; y0: number; y1: number; bend: number; side: string }> = [];
  fp.analysis.rows.forEach((r) => {
    if (r.edge !== 'side_a' && r.edge !== 'side_b') return;
    const seg = fp.segments.find((s) => s.kind === 'flange' && s.index === (r.targetFlangeIndex ?? 0));
    if (!seg) return;
    const len = r.flange;
    tabs.push(r.edge === 'side_a' ? { x0: seg.x0, x1: seg.x1, y0: -len, y1: 0, bend: r.index, side: 'a' } : { x0: seg.x0, x1: seg.x1, y0: fp.width, y1: fp.width + len, bend: r.index, side: 'b' });
  });
  for (let i = 0; i < tabs.length; i++) for (let j = i + 1; j < tabs.length; j++) {
    if (rectOverlap(tabs[i], tabs[j])) {
      out.push({ code: 'self-overlap', severity: 'error', bendIndex: tabs[j].bend,
        messageEn: `Flat pattern overlaps itself: side flanges of bends ${tabs[i].bend} and ${tabs[j].bend} cover the same area.`,
        messageTr: `Düz açınım kendi üzerine biniyor: büküm ${tabs[i].bend} ve ${tabs[j].bend} yan flanşları aynı alanı kaplıyor.` });
    }
  }
  const cuts = fp.cutouts.map((c) => { const xs = (c.points || []).map((p) => p.x), ys = (c.points || []).map((p) => p.y); return c.kind === 'circle' ? { x0: c.cx - c.r!, x1: c.cx + c.r!, y0: c.cy - c.r!, y1: c.cy + c.r!, id: c.id } : { x0: Math.min(...xs), x1: Math.max(...xs), y0: Math.min(...ys), y1: Math.max(...ys), id: c.id }; });
  for (let i = 0; i < cuts.length; i++) for (let j = i + 1; j < cuts.length; j++) {
    if (rectOverlap(cuts[i], cuts[j])) {
      out.push({ code: 'self-overlap', severity: 'error', cutoutId: cuts[j].id,
        messageEn: `Cut-outs ${cuts[i].id} and ${cuts[j].id} overlap in the flat pattern.`,
        messageTr: `${cuts[i].id} ve ${cuts[j].id} kesikleri düz açınımda üst üste biniyor.` });
    }
  }
  return out;
}

/* ───────────────────────────── bend table ───────────────────────────── */

export interface BendTableRow { sequence: number; angle: number; radius: number; direction: 'up' | 'down'; k: number; ba: number; bd: number; bendLineMm: number; lengthMm: number; flange: number }

export function bendTable(spec: SheetMetalSpec): BendTableRow[] {
  return calculateSheetMetalAnalysis(spec).rows.map((r) => ({
    sequence: r.index, angle: r.angle, radius: r.radius, direction: r.direction, k: r.kFactor,
    ba: Number(r.ba.toFixed(3)), bd: Number(r.bd.toFixed(3)), bendLineMm: Number(r.bendLineMm.toFixed(3)),
    lengthMm: Number(r.effectiveBendLengthMm.toFixed(3)), flange: r.flange,
  }));
}

export function bendTableToCsv(rows: BendTableRow[], sep = ';'): string {
  const head = ['Seq', 'Angle (deg)', 'Radius (mm)', 'Direction', 'K', 'BA (mm)', 'BD (mm)', 'Bend line x (mm)', 'Bend length (mm)', 'Flange (mm)'];
  return '﻿' + [head, ...rows.map((r) => [r.sequence, r.angle, r.radius, r.direction.toUpperCase(), r.k, r.ba, r.bd, r.bendLineMm, r.lengthMm, r.flange])].map((r) => r.join(sep)).join('\r\n');
}

/* ───────────────────────────── DXF ───────────────────────────── */

export const DXF_LAYER_CUT = 'CUT';
export const DXF_LAYER_BEND_UP = 'BEND_UP';
export const DXF_LAYER_BEND_DOWN = 'BEND_DOWN';
export const DXF_LAYER_TEXT = 'ANNOTATION';

/** DXF R12 flat pattern: outer contour, cut-outs and reliefs on CUT; bend lines on BEND_UP / BEND_DOWN. */
export function flatPatternToDxf(spec: SheetMetalSpec): string {
  const fp = buildFlatPattern(spec);
  const f = (n: number) => n.toFixed(4);
  const e: string[] = [];
  const line = (a: Point2D, b: Point2D, layer: string, color: number) => e.push('0', 'LINE', '8', layer, '62', String(color), '10', f(a.x), '20', f(a.y), '30', '0.0', '11', f(b.x), '21', f(b.y), '31', '0.0');
  const closed = (p: Point2D[], layer: string, color: number) => p.forEach((q, i) => line(q, p[(i + 1) % p.length], layer, color));
  closed(fp.outline, DXF_LAYER_CUT, 7);
  for (const c of fp.cutouts) {
    if (c.kind === 'circle') e.push('0', 'CIRCLE', '8', DXF_LAYER_CUT, '62', '7', '10', f(c.cx), '20', f(c.cy), '30', '0.0', '40', f(c.r!));
    else closed(c.points!, DXF_LAYER_CUT, 7);
  }
  fp.slits.forEach((s) => line(s.a, s.b, DXF_LAYER_CUT, 7));
  for (const b of fp.bendLines) {
    const up = b.direction === 'up';
    line({ x: b.x, y: b.yLo }, { x: b.x, y: b.yHi }, up ? DXF_LAYER_BEND_UP : DXF_LAYER_BEND_DOWN, up ? 3 : 2);
    e.push('0', 'TEXT', '8', DXF_LAYER_TEXT, '62', '8', '10', f(b.x + 1.5), '20', f((b.yLo + b.yHi) / 2), '30', '0.0', '40', '2.5', '1', b.label);
  }
  e.push('0', 'TEXT', '8', DXF_LAYER_TEXT, '62', '8', '10', f(0), '20', f(-8), '30', '0.0', '40', '3.5', '1',
    `${spec.name} | FLAT ${fp.length.toFixed(2)} x ${fp.width.toFixed(2)} x ${spec.thickness} mm | ${spec.materialName}`);
  const layers = [[DXF_LAYER_CUT, 7], [DXF_LAYER_BEND_UP, 3], [DXF_LAYER_BEND_DOWN, 2], [DXF_LAYER_TEXT, 8]];
  const table = ['0', 'SECTION', '2', 'TABLES', '0', 'TABLE', '2', 'LAYER', '70', String(layers.length),
    ...layers.flatMap(([n, c]) => ['0', 'LAYER', '2', String(n), '70', '0', '62', String(c), '6', 'CONTINUOUS']), '0', 'ENDTAB', '0', 'ENDSEC'];
  return ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', ...table, '0', 'SECTION', '2', 'ENTITIES', ...e, '0', 'ENDSEC', '0', 'EOF'].join('\n');
}

/* ───────────────────────────── metadata ───────────────────────────── */

function hashOf(payload: unknown): string {
  const raw = JSON.stringify(payload);
  let h1 = 0xdeadbeef ^ raw.length, h2 = 0x41c6ce57 ^ raw.length;
  for (let i = 0; i < raw.length; i++) { const ch = raw.charCodeAt(i); h1 = Math.imul(h1 ^ ch, 2654435761); h2 = Math.imul(h2 ^ ch, 1597334677); }
  h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
  h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
  return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export function flatPatternMetadata(spec: SheetMetalSpec, timestamp = Date.now()): EngineMetadata {
  const checks = checkSheetMetal(spec);
  const fp = buildFlatPattern(spec);
  return {
    calculationId: `flat-${hashOf(spec).slice(0, 8)}`,
    engineVersion: FLAT_PATTERN_ENGINE_VERSION,
    moduleName: 'SheetMetalFlatPattern',
    timestamp,
    inputSnapshot: { name: spec.name, material: spec.materialName, thickness: spec.thickness, width: spec.length, bends: spec.bends.length },
    methodologyType: 'normative',
    standardReference: 'DIN 6935 (flat length L = a + b + v, neutral-fibre method); K-factor values: handbook (empirical), not normative',
    methodologyCitation: 'BA = pi/180 * angle * (r + K*t); BD = 2*(r+t)*tan(angle/2) - BA. Checks are heuristic rules of thumb.',
    assumptions: ['K-factor by material and r/t from handbook tables unless overridden', 'side-edge flanges are not part of the flat outline', 'cut-out rotation is ignored in the flat pattern'],
    validationStatus: checks.some((c) => c.severity === 'error') ? 'error' : checks.length ? 'warning' : 'success',
    warnings: [...fp.warnings, ...checks.map((c) => c.messageEn)],
    calculationHash: hashOf({ spec, checks: checks.length, len: fp.length }),
  };
}
