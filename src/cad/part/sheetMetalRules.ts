/**
 * Part Studio sheet metal: K-factor rules, bend table and traceability.
 * Pure functions (no React / window / document).
 *
 * Methodology:
 *  - DIN 6935:2011-10 (Normative Tier) — flat length L = a + b + … + v with the correction
 *    v = π·(180° − β)/180°·(r + s/2·k) − 2·(r + s)·tan((180° − β)/2) (β = opening angle) and the
 *    position factor k = 0.65 + 0.5·lg(r/s) for r/s < 5, k = 1 for r/s ≥ 5. The neutral fibre
 *    therefore lies s/2·k from the inner face, i.e. the K-factor (neutral fibre / t) is k/2.
 *    In terms of the bend angle α = 180° − β:  BA = π·α/180·(r + K·t),  OSSB = (r + t)·tan(α/2),
 *    BD = 2·OSSB − BA,  v = −BD.
 *  - Below r/s = 0.65 the logarithmic k drops toward zero and turns negative for very sharp
 *    bends (closed hems). We hold k at its r/s = 0.65 value there (Heuristic Tier clamp).
 *  - Material K table: typical air-bending K-factors by material and r/t band from fabrication
 *    handbooks (Scientific / handbook Tier, not normative). Confirm with trial bends on the
 *    real tooling. Values are shared with the Design Studio flat pattern (sheetMetalFlatPattern.ts).
 *  - Manual K: user value, clamped to 0…1.
 * Regression tests: src/tests/part-sheet-metal.test.ts.
 */
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { computeDeterministicHash } from '@/lib/calculations/engineTrace';
import { kTableForFamily, type SheetMaterialFamily } from '@/design-studio/sheetMetalFlatPattern';
import { lookupSheetMetalKFactor } from '@/design-studio/sheetMetalEngine';

export const SHEET_METAL_PART_ENGINE_VERSION = '2.0.0';

export type KMethod = 'din6935' | 'material' | 'manual';

export interface KRule {
  method: KMethod;
  /** manual K-factor (method 'manual') */
  k?: number;
  /** material family (method 'material') */
  material?: SheetMaterialFamily;
}

/** Material families offered in the Part Studio (labels are UI side). */
export const SHEET_MATERIALS: SheetMaterialFamily[] = ['aluminum-soft', 'aluminum-hard', 'steel', 'stainless', 'copper-brass'];

const RS_MIN = 0.65;

/** DIN 6935 position factor k of the neutral fibre (k = 1 → neutral fibre at mid thickness). */
export function din6935CorrectionFactor(r: number, s: number): number {
  if (!(s > 0)) return 1;
  const rs = Math.max(RS_MIN, Math.max(0, r) / s);
  if (rs >= 5) return 1;
  return 0.65 + 0.5 * Math.log10(rs);
}

/** K-factor (neutral fibre distance from the inner face / t) per DIN 6935: K = k / 2. */
export function din6935KFactor(r: number, s: number): number {
  return din6935CorrectionFactor(r, s) / 2;
}

/** K-factor for a bend of inner radius r in sheet of thickness t under the given rule. */
export function kFactorFor(rule: KRule, r: number, t: number): number {
  if (rule.method === 'manual' && rule.k !== undefined && rule.k > 0) return Math.min(1, rule.k);
  if (rule.method === 'material') return lookupSheetMetalKFactor(Math.max(0, r) / t, kTableForFamily(rule.material ?? 'aluminum-soft'));
  return din6935KFactor(r, t);
}

/** Backwards compatible rule from the stored feature fields (old docs: kFactor > 0 = manual). */
export function kRuleOf(f: { kFactor: number; kMethod?: KMethod; material?: SheetMaterialFamily }): KRule {
  const method: KMethod = f.kMethod ?? (f.kFactor > 0 ? 'manual' : 'din6935');
  return { method, k: f.kFactor, material: f.material ?? 'aluminum-soft' };
}

/** BA, OSSB and BD of one bend (α = bend angle, deviation from flat). */
export function bendValues(angleDeg: number, r: number, t: number, K: number): { ba: number; ossb: number; bd: number } {
  const a = (Math.max(0, angleDeg) * Math.PI) / 180;
  const ba = a * (Math.max(0, r) + K * t);
  const ossb = angleDeg >= 179.5 ? r + t : (r + t) * Math.tan(a / 2);
  return { ba, ossb, bd: 2 * ossb - ba };
}

export type BendKind = 'bend' | 'jog' | 'hem' | 'edge';

export interface BendTableRow {
  id: string;
  kind: BendKind;
  angle: number;
  radius: number;
  k: number;
  ba: number;
  ossb: number;
  bd: number;
  up: boolean;
  /** bend centre line in the flat pattern (blank lower-left at 0,0) */
  a: { x: number; y: number };
  b: { x: number; y: number };
}

/** Bend table rows from the flat bend lines; ids B1… follow the array order. */
export function bendTable(lines: { a: { x: number; y: number }; b: { x: number; y: number }; angle: number; radius: number; up: boolean; k: number; ba: number; kind: BendKind }[], t: number): BendTableRow[] {
  return lines.map((l, i) => {
    const { ossb } = bendValues(l.angle, l.radius, t, l.k);
    return { id: `B${i + 1}`, kind: l.kind, angle: l.angle, radius: l.radius, k: l.k, ba: l.ba, ossb, bd: 2 * ossb - l.ba, up: l.up, a: l.a, b: l.b };
  });
}

/** Bend table as CSV (mm, degrees). */
export function bendTableCsv(rows: BendTableRow[]): string {
  const f = (v: number, d = 3) => v.toFixed(d);
  const head = 'id,kind,direction,angle_deg,inner_radius_mm,k_factor,ba_mm,ossb_mm,bd_mm,x1_mm,y1_mm,x2_mm,y2_mm';
  return [head, ...rows.map((r) => [r.id, r.kind, r.up ? 'up' : 'down', f(r.angle, 2), f(r.radius), f(r.k, 4), f(r.ba), f(r.ossb), f(r.bd), f(r.a.x), f(r.a.y), f(r.b.x), f(r.b.y)].join(','))].join('\n') + '\n';
}

export const SHEET_METAL_STANDARD_REFERENCE: Record<KMethod, string> = {
  din6935: 'DIN 6935:2011-10 — flat length with correction v, position factor k = 0.65 + 0.5·lg(r/s) (r/s < 5), K = k/2',
  material: 'DIN 6935:2011-10 flat-length method; K-factor from handbook air-bending table by material and r/t (empirical, not normative)',
  manual: 'DIN 6935:2011-10 flat-length method; K-factor entered by the user',
};

/** EngineMetadata for a Part Studio sheet-metal feature (AGENTS.md §2 traceability). */
export function sheetMetalPartMetadata(
  input: { thickness: number; bendRadius: number; depth: number; rule: KRule },
  result: { developedLength: number; rows: BendTableRow[]; blank: { length: number; width: number } },
  timestamp = 0,
): EngineMetadata {
  const warnings: string[] = [];
  for (const r of result.rows) {
    if (r.kind !== 'hem' && r.radius < input.thickness - 1e-9) warnings.push(`${r.id}: inner radius ${r.radius.toFixed(2)} mm < t — check the minimum bend radius of the material`);
  }
  if (result.rows.some((r) => r.kind === 'hem' && r.radius / input.thickness < RS_MIN)) {
    warnings.push('hem: r/t below 0.65 — DIN 6935 k held at its r/s = 0.65 value (heuristic)');
  }
  const snapshot = { ...input, developedLength: +result.developedLength.toFixed(4), blank: result.blank, bends: result.rows.map((r) => [r.kind, +r.angle.toFixed(3), +r.radius.toFixed(4), +r.k.toFixed(5)]) };
  const hash = computeDeterministicHash(snapshot);
  return {
    calculationId: `sm-part-${hash.slice(0, 8)}`,
    engineVersion: SHEET_METAL_PART_ENGINE_VERSION,
    moduleName: 'PartStudioSheetMetal',
    timestamp,
    inputSnapshot: snapshot,
    methodologyType: input.rule.method === 'din6935' ? 'normative' : 'empirical',
    standardReference: SHEET_METAL_STANDARD_REFERENCE[input.rule.method],
    methodologyCitation: 'BA = π/180·α·(r + K·t); OSSB = (r+t)·tan(α/2); BD = 2·OSSB − BA; flat length = Σ straight mid-surface runs + Σ BA. Miter and relief geometry: heuristic.',
    assumptions: ['bend radius constant along each bend', 'no thinning in the bend zone', 'flat pattern = meshed blank of the folded part (same topology)'],
    validationStatus: warnings.length ? 'warning' : 'success',
    warnings,
    calculationHash: hash,
  };
}
