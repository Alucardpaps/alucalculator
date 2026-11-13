/**
 * Flat pattern + bend table for technical drawings of sheet-metal parts — data only, no DOM.
 *
 * Every number comes from the sheet-metal engine's own result; nothing here evaluates a bend
 * formula (AGENTS.md §2: export / drawing code consumes validated data):
 *  - parts from the direct sheet-metal workspace: `params.sheetMetalModel` → `regenerate()`
 *    (sheetmetal/model.ts) → outline, cut loops, bend lines (direction, angle, inside radius,
 *    K-factor, BA, BD), flat bounds. Part Studio cuts on the part are merged with `syncDocCuts`
 *    exactly as the workspace does before regenerating.
 *  - legacy parts: `params.sheetMetalSpec` → `buildFlatPattern()` (sheetMetalFlatPattern.ts),
 *    with K and BD from its DIN 6935 analysis rows.
 *
 * Methodology — Normative Tier for the conventions drawn from this data:
 *  - Developed view / bend lines: ISO 128-3 (developed views), bend lines as thin long-dash
 *    double-dot / chain lines (ISO 128-2 type 05) with direction, angle and inside radius.
 *  - Bend allowance / deduction method: DIN 6935 (neutral fibre with K-factor), as computed by
 *    the engine; K values are handbook values (Scientific Tier) unless the part overrides K.
 * Regression tests: src/tests/drawing-flat-pattern.test.ts.
 */
import type { DesignPart } from './designStore';
import { regenerate, type SmModel, type SmResult } from './sheetmetal/model';
import { syncDocCuts } from './sheetmetal/partDocCuts';
import { buildFlatPattern } from './sheetMetalFlatPattern';
import type { SheetMetalSpec } from './sheetMetalEngine';
import type { PartDoc } from '@/cad/part/features';

export interface FlatPt { x: number; y: number }

export interface DrawingBend {
  /** 1-based number, matches the balloon on the bend line */
  no: number;
  p0: FlatPt;
  p1: FlatPt;
  direction: 'up' | 'down';
  /** bend angle, degrees (absolute) */
  angle: number;
  /** inside radius, mm */
  radius: number;
  k: number;
  /** bend allowance, mm */
  ba: number;
  /** bend deduction, mm */
  bd: number;
}

export interface DrawingCutout { id: string; poly: FlatPt[]; circle?: { cx: number; cy: number; r: number } }

export interface DrawingFlatPattern {
  source: 'sheet-model' | 'sheet-spec';
  /** outer contour(s), flat mm, y up */
  outline: FlatPt[][];
  cutouts: DrawingCutout[];
  bends: DrawingBend[];
  slits: Array<{ a: FlatPt; b: FlatPt }>;
  bounds: { x0: number; y0: number; x1: number; y1: number };
  /** flat blank size, mm */
  length: number;
  width: number;
  thickness: number;
  material: string;
  /** manual K override or null (material table) */
  kOverride: number | null;
  /** rolling / grain direction, if the part stores one (not stored by the engine yet) */
  grain?: 'x' | 'y';
}

function fromModel(model: SmModel, part: DesignPart): DrawingFlatPattern {
  let m = model;
  try {
    m = syncDocCuts(model, (part.partDoc as PartDoc | undefined) ?? null);
  } catch {
    m = model;
  }
  const res: SmResult = regenerate(m);
  return {
    source: 'sheet-model',
    outline: res.outline.map((p) => p.map((v) => ({ x: v.x, y: v.y }))),
    cutouts: res.cutLoops.map((c) => ({ id: c.id, poly: c.poly.map((v) => ({ x: v.x, y: v.y })), circle: c.circle ? { ...c.circle } : undefined })),
    bends: res.bendLines.map((b, i) => ({
      no: i + 1, p0: { ...b.p0 }, p1: { ...b.p1 }, direction: b.direction,
      angle: b.angle, radius: b.radius, k: b.k, ba: b.ba, bd: b.bd,
    })),
    slits: res.slits.map((s) => ({ a: { ...s.a }, b: { ...s.b } })),
    bounds: { ...res.bounds },
    length: res.bounds.x1 - res.bounds.x0,
    width: res.bounds.y1 - res.bounds.y0,
    thickness: res.settings.thickness,
    material: res.settings.materialName,
    kOverride: res.settings.kOverride,
  };
}

function fromSpec(spec: SheetMetalSpec): DrawingFlatPattern {
  const fp = buildFlatPattern(spec);
  const xs = fp.outline.map((p) => p.x), ys = fp.outline.map((p) => p.y);
  const bounds = { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys) };
  return {
    source: 'sheet-spec',
    outline: [fp.outline.map((p) => ({ x: p.x, y: p.y }))],
    cutouts: fp.cutouts.map((c) => ({
      id: c.id,
      poly: c.points ? c.points.map((p) => ({ x: p.x, y: p.y })) : [],
      circle: c.kind === 'circle' && c.r ? { cx: c.cx, cy: c.cy, r: c.r } : undefined,
    })),
    bends: fp.bendLines.map((b, i) => {
      const row = fp.analysis.rows[b.index - 1] ?? fp.analysis.rows[i];
      return {
        no: i + 1, p0: { x: b.x, y: b.yLo }, p1: { x: b.x, y: b.yHi }, direction: b.direction,
        angle: Math.abs(b.angle), radius: b.radius, k: row?.kFactor ?? NaN, ba: b.ba, bd: row?.bd ?? NaN,
      };
    }),
    slits: fp.slits.map((s) => ({ a: { x: s.a.x, y: s.a.y }, b: { x: s.b.x, y: s.b.y } })),
    bounds,
    length: fp.length,
    width: fp.width,
    thickness: spec.thickness,
    material: spec.materialName,
    kOverride: null,
  };
}

/** Sheet-metal data of a part, or null for any other part. */
export function flatPatternOfPart(part: DesignPart | null | undefined): DrawingFlatPattern | null {
  if (!part) return null;
  const p = (part.params || {}) as { sheetMetalModel?: SmModel; sheetMetalSpec?: SheetMetalSpec };
  try {
    if (p.sheetMetalModel?.base?.contour?.length) return fromModel(p.sheetMetalModel, part);
    if (p.sheetMetalSpec?.bends) return fromSpec(p.sheetMetalSpec);
  } catch {
    return null;
  }
  return null;
}

/** Cheap check without regenerating (title block, layout decisions). */
export function isSheetMetalPart(part: DesignPart | null | undefined): boolean {
  const p = (part?.params || {}) as { sheetMetalModel?: SmModel; sheetMetalSpec?: SheetMetalSpec };
  return !!(p.sheetMetalModel?.base?.contour?.length || p.sheetMetalSpec?.bends);
}

/** Title-block data of a sheet part: the sheet material and thickness, no HT / coating defaults. */
export function sheetMetalTitleInfo(part: DesignPart | null | undefined): { material: string; thickness: number } | null {
  const p = (part?.params || {}) as { sheetMetalModel?: SmModel; sheetMetalSpec?: SheetMetalSpec };
  if (p.sheetMetalModel?.settings) return { material: p.sheetMetalModel.settings.materialName, thickness: p.sheetMetalModel.settings.thickness };
  if (p.sheetMetalSpec) return { material: p.sheetMetalSpec.materialName, thickness: p.sheetMetalSpec.thickness };
  return null;
}

export const fmtFlat = (v: number, digits = 2) => (Number.isFinite(v) ? String(Math.round(v * 10 ** digits) / 10 ** digits) : '—');

/** Bend table rows (DIN 6935 values from the engine): No | dir | angle | Ri | K | BA | BD. */
export function bendTableRows(fp: DrawingFlatPattern, t: (en: string, tr: string) => string): string[][] {
  return fp.bends.map((b) => [
    String(b.no),
    b.direction === 'up' ? t('UP', 'YUKARI') : t('DOWN', 'AŞAĞI'),
    `${fmtFlat(b.angle, 1)}°`,
    fmtFlat(b.radius, 2),
    fmtFlat(b.k, 3),
    fmtFlat(b.ba, 3),
    fmtFlat(b.bd, 3),
  ]);
}

/** Header line of the bend table: thickness, material and the method used. */
export function bendTableHeader(fp: DrawingFlatPattern, t: (en: string, tr: string) => string): string {
  const method = fp.kOverride !== null && Number.isFinite(fp.kOverride)
    ? `${t('DIN 6935, manual K', 'DIN 6935, elle K')} = ${fmtFlat(fp.kOverride, 3)}`
    : t('DIN 6935, K from the material table', 'DIN 6935, K malzeme tablosundan');
  return `t = ${fmtFlat(fp.thickness)} mm · ${fp.material} · ${method}`;
}

/** Note line: flat blank size, thickness and material. */
export function flatBlankNote(fp: DrawingFlatPattern, t: (en: string, tr: string) => string): string {
  return `${t('Flat blank', 'Açınım')} ${fmtFlat(fp.length, 1)} × ${fmtFlat(fp.width, 1)} mm, t = ${fmtFlat(fp.thickness)} mm, ${fp.material}`;
}
