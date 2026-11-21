import type { FastenerSheetInput } from '@/lib/fastener/fastenerSheetNotes';
/**
 * Drawing annotations engine — pure data + rules, no DOM / React.
 *
 * Methodology — Normative Tier unless noted:
 * - Section plane choice and cutting-plane indication: ISO 128-3:2020 / ISO 128-44 (sections),
 *   ISO 128-50 (hatching). Plane choice heuristic (most feature axes cut) — Heuristic Tier,
 *   verified by src/tests/drawing-annotations.test.ts.
 * - Thread representation: ISO 6410-1 (thin 3/4 circle at the major diameter of an internal
 *   thread in the end view, thin lines in longitudinal views).
 * - Surface texture: ISO 1302:2002 / ISO 21920-1:2021 (Ra / Rz, material removal required /
 *   prohibited / any process).
 * - Welding symbols: ISO 2553:2019; process reference numbers: ISO 4063:2023.
 * - General tolerances: ISO 2768-1 / -2.
 * - Heat treatment indication: ISO 15787:2016 (hardness, case depth, operations sequence).
 * - Dimensioning: ISO 129-1:2018.
 *
 * Manual overrides are stored per drawing sheet (project + part) and applied on every
 * regeneration; overridden values are flagged so the sheet can mark them (underlined).
 */
import type { PartManufacturingSpec, MfgCallout, V3 } from './drawingManufacturingDims';
import { iso286Limits, formatLimits, fmtMm, type FitCode } from './drawingManufacturingDims';
import type { ModelDim } from './drawing/modelDims';

/* ── Section plane (ISO 128-3) ───────────────────────────────────────────────────────────── */

/** Section A-A is a plane x = const (part-local mm) viewed from −X, drawn beside the front view. */
export interface SectionPlane {
  /** offset of the cutting plane from the part bounding-box centre along X, mm */
  offset: number;
  /** true when the user moved it; auto choice never replaces a manual plane */
  manual?: boolean;
  /** ISO 128-44 half section: one half of the symmetric view in section, the other as a view */
  half?: boolean;
}

/**
 * Plane x = c through the largest number of hole / pocket axes (callout anchors).
 * Holes whose axis is parallel to X cannot be cut lengthwise by an X plane and are ignored.
 * Ties go to the plane nearest the centre; no features → the centre plane.
 */
export function chooseSectionPlane(spec: Pick<PartManufacturingSpec, 'callouts'> | null, box?: { min: V3; max: V3 }): SectionPlane {
  const cx = box ? (box.min[0] + box.max[0]) / 2 : 0;
  if (!spec || spec.callouts.length === 0) return { offset: 0 };
  const candidates: Array<{ x: number; r: number }> = [];
  for (const c of spec.callouts) {
    if (Math.abs(c.normal[0]) > 0.9) continue;
    for (const a of c.at) candidates.push({ x: a[0], r: Math.max(c.r, 0.5) });
  }
  if (candidates.length === 0) return { offset: 0 };
  let best = { x: cx, n: -1 };
  for (const cand of candidates) {
    const n = candidates.filter((o) => Math.abs(o.x - cand.x) <= o.r * 0.5).length;
    if (n > best.n || (n === best.n && Math.abs(cand.x - cx) < Math.abs(best.x - cx))) best = { x: cand.x, n };
  }
  return { offset: Math.round((best.x - cx) * 100) / 100 };
}

/* ── Threads (ISO 6410-1) ───────────────────────────────────────────────────────────────── */

export interface ThreadSpec { major: number; minor: number; pitch: number; depth: number; through: boolean }

/** ISO 6410-1 end view of an internal thread: thick minor-diameter circle, thin 3/4 arc at the major diameter. */
export function threadEndViewArc(cx: number, cy: number, majorR: number): string {
  // 3/4 arc (screen y down): from 0° clockwise through 90°, 180° to 270°, gap in the upper-right quadrant
  const r = majorR.toFixed(2);
  return `M ${(cx + majorR).toFixed(2)} ${cy.toFixed(2)} A ${r} ${r} 0 1 1 ${cx.toFixed(2)} ${(cy - majorR).toFixed(2)}`;
}

/* ── Manufacturing annotations ─────────────────────────────────────────────────────────── */

export type SurfaceProcess = 'any' | 'removal-required' | 'removal-prohibited';

export interface SurfaceTexture {
  id: string;
  /** e.g. 'Ra 1.6' or 'Rz 6.3' */
  value: string;
  process: SurfaceProcess;
  /** manufacturing method text above the symbol (e.g. "ground") */
  method?: string;
  /** true = general symbol next to the title block; false = placed on the sheet (x, y) */
  general: boolean;
  x?: number;
  y?: number;
}

/** ISO 4063 process reference numbers offered in the editor. */
export const ISO_4063_PROCESSES: Array<{ code: string; en: string; tr: string }> = [
  { code: '111', en: 'Manual metal arc (MMA)', tr: 'Örtülü elektrod (MMA)' },
  { code: '114', en: 'Self-shielded flux-cored', tr: 'Gazaltı özlü tel (gazsız)' },
  { code: '121', en: 'Submerged arc', tr: 'Tozaltı kaynağı' },
  { code: '131', en: 'MIG', tr: 'MIG' },
  { code: '135', en: 'MAG (solid wire)', tr: 'MAG (dolu tel)' },
  { code: '136', en: 'MAG (flux-cored)', tr: 'MAG (özlü tel)' },
  { code: '141', en: 'TIG', tr: 'TIG' },
  { code: '15', en: 'Plasma arc', tr: 'Plazma ark' },
  { code: '311', en: 'Oxy-acetylene', tr: 'Oksi-asetilen' },
  { code: '52', en: 'Laser beam', tr: 'Lazer ışın' },
];

export type WeldType = 'fillet' | 'butt-v' | 'butt-square' | 'plug' | 'spot';

export interface WeldAnnotation {
  id: string;
  type: WeldType;
  /** throat thickness a (fillet) or penetration s (butt), mm */
  size: number;
  /** weld length, mm (0 = full length) */
  length?: number;
  process: string;
  allAround?: boolean;
  bothSides?: boolean;
  fieldWeld?: boolean;
  x?: number;
  y?: number;
}

export interface HeatTreatment {
  process: string;
  hardness?: string;
  caseDepth?: string;
  /** ordered operations before heat treatment */
  opsBefore: string[];
}

/** ISO 1101 geometrical characteristics (form, orientation, location, run-out). */
export type GdtCharacteristic =
  | 'straightness' | 'flatness' | 'circularity' | 'cylindricity'
  | 'profile-line' | 'profile-surface'
  | 'parallelism' | 'perpendicularity' | 'angularity'
  | 'position' | 'concentricity' | 'symmetry'
  | 'circular-runout' | 'total-runout';

/** ISO 1101 feature control frame placed on the sheet (sheet units), with an optional leader target. */
export interface GdtFrame {
  id: string;
  characteristic: GdtCharacteristic;
  /** tolerance value, mm */
  tolerance: number;
  /** Ø before the value: cylindrical tolerance zone (axes, positions) */
  diameterZone?: boolean;
  /** material condition modifier on the tolerance (ISO 2692): Ⓜ / Ⓛ */
  modifier?: 'M' | 'L';
  /** datum references in order of precedence, e.g. ['A', 'B', 'C'] (letters, optional "(M)") */
  datums: string[];
  x: number;
  y: number;
  /** leader end point (sheet units); none = frame stands alone / attached to a dimension */
  tx?: number;
  ty?: number;
}

/** ISO 5459 datum feature indicator: letter in a square, triangle on the feature. */
export interface DatumFeature {
  id: string;
  letter: string;
  x: number;
  y: number;
  /** triangle position (sheet units) */
  tx?: number;
  ty?: number;
}

export interface ManufacturingAnnotations {
  /** ISO 1101 feature control frames */
  gdt?: GdtFrame[];
  /** ISO 5459 datum features */
  datums?: DatumFeature[];
  surfaces: SurfaceTexture[];
  welds: WeldAnnotation[];
  /** true once the user edited the welds; until then they follow the Weld Studio beads */
  weldsCustom?: boolean;
  heatTreatment?: HeatTreatment;
  /** ISO 2768 class, e.g. 'mK' */
  generalTolerance?: string;
}

/** ISO 2553 text of the weld symbol: "a5 ▷ 135" etc. (symbol drawn separately). */
export function weldSymbolText(w: WeldAnnotation): { left: string; right: string; tail: string } {
  const sizePrefix = w.type === 'fillet' ? 'a' : w.type === 'spot' || w.type === 'plug' ? 'd' : 's';
  return {
    left: `${sizePrefix}${fmtMm(w.size)}`,
    right: w.length ? fmtMm(w.length) : '',
    tail: w.process,
  };
}

/** ISO 15787 note lines for heat treatment and the operations that come before it. */
export function heatTreatmentLines(ht: HeatTreatment | undefined, t: (en: string, tr: string) => string): string[] {
  if (!ht || !ht.process.trim()) return [];
  const head = [ht.process.trim(), ht.hardness?.trim(), ht.caseDepth?.trim() ? `${t('CHD', 'SSD')} ${ht.caseDepth.trim()}` : '']
    .filter(Boolean).join(' · ');
  const ops = ht.opsBefore.map((o) => o.trim()).filter(Boolean);
  return [
    `${t('HEAT TREATMENT', 'ISIL İŞLEM')}: ${head}`,
    ...(ops.length ? [`${t('Before HT', 'Isıl işlem öncesi')}: ${ops.map((o, i) => `${i + 1}) ${o}`).join('  ')}`] : []),
  ];
}

export const generalToleranceNote = (cls: string | undefined, t: (en: string, tr: string) => string) =>
  cls ? `${t('General tolerances', 'Genel toleranslar')} ISO 2768-${cls}` : '';

/* ── Manual overrides (ISO 129-1 dimensions, notes) ───────────────────────────────────────── */

export interface DimOverride {
  dx?: number;
  dy?: number;
  text?: string;
  tol?: string;
  prefix?: string;
  suffix?: string;
  hidden?: boolean;
  /** dimension state relative to heat treatment, with grinding allowance (mm) */
  ht?: 'before' | 'after';
  grind?: number;
}

export interface ManualDim {
  id: string;
  /** sheet coordinates of the two picked points */
  a: [number, number];
  b: [number, number];
  /** measured model size, mm (picked distance / view scale) */
  value: number;
  offset: number;
  text?: string;
  tol?: string;
}

export interface FreeNote { id: string; x: number; y: number; text: string }

export interface SheetOverrides {
  dims: Record<string, DimOverride>;
  added: ManualDim[];
  notes: FreeNote[];
  annotations: ManufacturingAnnotations;
  section?: SectionPlane;
  plan?: DimensionPlan;
  /** associative manual dimensions: model references, re-measured on every regeneration (drawing/modelDims.ts) */
  modelDims?: ModelDim[];
  /** sheet-metal parts: where the flat pattern view + bend table go (auto = second sheet only when sheet 1 is full) */
  sheetMetal?: { flatOn?: 'auto' | 'first' | 'second' };
  /** fastener / taper-thread part sent to the sheet: callout, thread representation, taper notes and the stored calculation snapshot */
  fastener?: FastenerSheetInput;
}

export const emptyOverrides = (): SheetOverrides => ({ dims: {}, added: [], notes: [], annotations: { surfaces: [], welds: [] } });

/** Final label of a dimension after the user's override; `overridden` marks values typed by hand. */
export function applyDimOverride(label: string, tol: string | undefined, o: DimOverride | undefined, t: (en: string, tr: string) => string) {
  if (!o) return { label, tol, overridden: false };
  const base = o.text?.trim() ? o.text.trim() : label;
  const htTag = o.ht === 'before'
    ? ` ${t('(before HT', '(ısıl işlem öncesi')}${o.grind ? ` +${fmtMm(o.grind)} ${t('grind', 'taşlama')}` : ''})`
    : o.ht === 'after' ? ` ${t('(after HT)', '(ısıl işlem sonrası)')}` : '';
  return {
    label: `${o.prefix ?? ''}${base}${o.suffix ?? ''}${htTag}`,
    tol: o.tol !== undefined ? (o.tol.trim() || undefined) : tol,
    overridden: !!(o.text?.trim() || o.tol !== undefined),
  };
}

/** Size printed for a dimension machined before heat treatment: nominal + grinding allowance on the size. */
export const beforeHtSize = (nominal: number, grind: number) => Math.round((nominal + grind) * 1000) / 1000;

/* ── AI dimension plan ─────────────────────────────────────────────────────────────────── */

export type PlanView = 'front' | 'top' | 'side';
export type PlanSide = 'up' | 'down' | 'left' | 'right';

export interface DimensionPlanEntry { id: string; view?: PlanView; side?: PlanSide; fit?: FitCode; hide?: boolean }

export interface DimensionPlan {
  source: 'ai' | 'rules';
  datum?: 'min' | 'center';
  entries: DimensionPlanEntry[];
  note?: string;
}

const FITS: FitCode[] = ['h6', 'h9', 'h11', 'H7', 'N9', 'P9', 'JS9'];
const VIEWS: PlanView[] = ['front', 'top', 'side'];
const SIDES: PlanSide[] = ['up', 'down', 'left', 'right'];

/** Compact feature list given to the AI: ids, kinds and the real values (it may not change them). */
export function planFeatureList(spec: PartManufacturingSpec) {
  return {
    dims: spec.dims.map((d) => ({ id: d.id, feature: d.feature, value: Math.round(d.value * 1000) / 1000, label: d.label, diameter: d.label.startsWith('Ø') })),
    callouts: spec.callouts.map((c) => ({ id: c.id, feature: c.feature, text: c.lines.join(' / '), count: c.at.length })),
  };
}

export function buildDimensionPlanPrompt(spec: PartManufacturingSpec, partName: string, lang: string) {
  return [
    'You are planning ISO 129-1 dimensions for a 2D part drawing with front, top and side views.',
    'Choose for each dimension the view and side where it reads best, whether to hide redundant ones,',
    'and, only for functional diameters / widths, an ISO 286 tolerance class from: ' + FITS.join(', ') + '.',
    'Never output sizes or numbers other than tolerance classes; the values below are fixed by the model.',
    `Part: ${partName}. Language for the note: ${lang}.`,
    'Features (JSON):',
    JSON.stringify(planFeatureList(spec)),
    'Plan schema: {"datum":"min"|"center","entries":[{"id":"…","view":"front|top|side","side":"up|down|left|right","fit":"H7","hide":false}],"note":"one short sentence"}',
    'Reply in your usual JSON envelope with the plan JSON as an escaped string in "answer": {"answer":"{\\"datum\\":\\"min\\",\\"entries\\":[…]}"}',
  ].join('\n');
}

/**
 * Validate an AI answer against the real feature list. Unknown ids, views, sides and tolerance
 * classes are dropped; any number in the answer is ignored. Returns null when nothing usable is left.
 */
export function validateDimensionPlan(raw: string, spec: PartManufacturingSpec): DimensionPlan | null {
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return null;
  let obj: unknown;
  try {
    obj = JSON.parse(m[0]);
  } catch {
    return null;
  }
  if (!obj || typeof obj !== 'object' || !Array.isArray((obj as { entries?: unknown }).entries)) return null;
  const ids = new Set(spec.dims.map((d) => d.id));
  const entries: DimensionPlanEntry[] = [];
  for (const e of (obj as { entries: Array<Record<string, unknown>> }).entries) {
    if (!e || typeof e.id !== 'string' || !ids.has(e.id)) continue;
    const entry: DimensionPlanEntry = { id: e.id };
    if (typeof e.view === 'string' && VIEWS.includes(e.view as PlanView)) entry.view = e.view as PlanView;
    if (typeof e.side === 'string' && SIDES.includes(e.side as PlanSide)) entry.side = e.side as PlanSide;
    if (typeof e.fit === 'string' && FITS.includes(e.fit as FitCode)) entry.fit = e.fit as FitCode;
    if (e.hide === true) entry.hide = true;
    if (entry.view || entry.side || entry.fit || entry.hide) entries.push(entry);
  }
  if (entries.length === 0) return null;
  const datum = (obj as { datum?: unknown }).datum;
  const note = (obj as { note?: unknown }).note;
  return { source: 'ai', datum: datum === 'center' ? 'center' : 'min', entries, note: typeof note === 'string' ? note.slice(0, 200) : undefined };
}

/** Deterministic fallback: the rule-based placement of the generator, no extra preferences. */
export const rulesPlan = (): DimensionPlan => ({ source: 'rules', datum: 'min', entries: [] });

/** Label + limits of a diameter with a planned ISO 286 class (value from the model, limits from ISO 286-2). */
export function labelWithFit(label: string, value: number, fit: FitCode): { label: string; tol: string } {
  const lim = iso286Limits(value, fit);
  const base = label.replace(/\s+(h6|h9|h11|H7|N9|P9|JS9)$/, '');
  return { label: `${base} ${fit}`, tol: formatLimits(lim.upper, lim.lower) };
}

/** Thread data of a tapped-hole callout ("M8×1.25-6H …"), for the ISO 6410 representation. */
export function threadOfCallout(c: MfgCallout): ThreadSpec | null {
  const m = c.lines[0]?.match(/M(\d+(?:\.\d+)?)×(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const major = Number(m[1]), pitch = Number(m[2]);
  const depthM = c.lines[0].match(/↧\s*(\d+(?:\.\d+)?)/);
  return { major, pitch, minor: Math.round((major - 1.0825 * pitch) * 100) / 100, depth: depthM ? Number(depthM[1]) : 0, through: !depthM };
}

/** Weld Studio beads → ISO 2553 symbols (throat a for fillets, ISO 4063 process, default 135 MAG). */
export function weldsFromBeads(beads: Array<{ id: string; type: string; legSizeMm: number; lengthMm: number; throatThicknessA?: number; grooveAngleDeg?: number; side?: string; process?: string }>): WeldAnnotation[] {
  return beads.map((b) => {
    const type: WeldType = b.type === 'fillet' ? 'fillet'
      : b.type === 'plug' ? 'plug'
        : b.type === 'butt' && !b.grooveAngleDeg ? 'butt-square' : 'butt-v';
    const size = type === 'fillet' ? (b.throatThicknessA ?? Math.round(b.legSizeMm * 0.707 * 10) / 10) : b.legSizeMm;
    return { id: `bead-${b.id}`, type, size, length: b.lengthMm || undefined, process: b.process || '135', bothSides: b.side === 'both' };
  });
}
