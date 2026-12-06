/**
 * Diagram Studio — typed diagram schema (headless; no React / DOM).
 *
 * A diagram is a typed graph: nodes are standard symbols with unit-typed parameters,
 * edges are typed connections (pipe, cable, duct, shaft, dependency …) with their own
 * parameters. A template's deterministic solver turns the graph into results.
 * AI only ever produces or edits this schema; it never produces numbers for results.
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';

/** Semantic unit kinds. A parameter is always stored in the unit named by its kind. */
export type QuantityKind =
  | 'length_m'
  | 'diameter_mm'
  | 'roughness_mm'
  | 'elevation_m'
  | 'flow_m3_h'
  | 'flow_l_min'
  | 'airflow_m3_h'
  | 'pressure_bar'
  | 'pressure_kpa'
  | 'pressure_pa'
  | 'friction_pa_m'
  | 'velocity_m_s'
  | 'density_kg_m3'
  | 'viscosity_pa_s'
  | 'head_m'
  | 'power_kw'
  | 'speed_rpm'
  | 'torque_nm'
  | 'force_kn'
  | 'voltage_v'
  | 'current_a'
  | 'current_ka'
  | 'apparent_power_kva'
  | 'apparent_power_mva'
  | 'area_mm2'
  | 'percent'
  | 'power_w'
  | 'height_m'
  | 'temperature_c'
  | 'temp_diff_k'
  | 'u_value'
  | 'flow_l_s'
  | 'ratio'
  | 'efficiency'
  | 'power_factor'
  | 'loss_coefficient'
  | 'probability'
  | 'rate_per_h'
  | 'time_h'
  | 'duration_d'
  | 'rating_1_10'
  | 'count'
  | 'choice'
  | 'text';

export const UNIT_LABEL: Record<QuantityKind, string> = {
  length_m: 'm',
  diameter_mm: 'mm',
  roughness_mm: 'mm',
  elevation_m: 'm',
  flow_m3_h: 'm³/h',
  flow_l_min: 'L/min',
  airflow_m3_h: 'm³/h',
  pressure_bar: 'bar',
  pressure_kpa: 'kPa',
  pressure_pa: 'Pa',
  friction_pa_m: 'Pa/m',
  velocity_m_s: 'm/s',
  density_kg_m3: 'kg/m³',
  viscosity_pa_s: 'Pa·s',
  head_m: 'm',
  power_kw: 'kW',
  speed_rpm: 'rpm',
  torque_nm: 'N·m',
  force_kn: 'kN',
  voltage_v: 'V',
  current_a: 'A',
  current_ka: 'kA',
  apparent_power_kva: 'kVA',
  apparent_power_mva: 'MVA',
  area_mm2: 'mm²',
  percent: '%',
  power_w: 'W',
  height_m: 'm',
  temperature_c: '°C',
  temp_diff_k: 'K',
  u_value: 'W/(m²·K)',
  flow_l_s: 'L/s',
  ratio: '—',
  efficiency: '—',
  power_factor: '—',
  loss_coefficient: 'K',
  probability: '—',
  rate_per_h: '1/h',
  time_h: 'h',
  duration_d: 'd',
  rating_1_10: '1–10',
  count: '—',
  choice: '',
  text: '',
};

export interface I18nText {
  en: string;
  tr: string;
}

export type ParamValue = number | string;

export interface ParamDef {
  key: string;
  label: I18nText;
  kind: QuantityKind;
  default: ParamValue;
  min?: number;
  max?: number;
  /** for kind 'choice' */
  options?: { value: string; label: I18nText }[];
  /** optional parameter: empty / NaN means "not given" */
  optional?: boolean;
  help?: I18nText;
}

/** Drawing primitive in symbol-local coordinates (origin = symbol centre, y down, 1 unit = 1 mm on export). */
export type ShapePrim =
  | { k: 'rect'; x: number; y: number; w: number; h: number; fill?: boolean }
  | { k: 'circle'; cx: number; cy: number; r: number; fill?: boolean }
  | { k: 'line'; x1: number; y1: number; x2: number; y2: number; dash?: boolean }
  | { k: 'poly'; pts: [number, number][]; closed?: boolean; fill?: boolean }
  | { k: 'text'; x: number; y: number; s: string; size?: number };

export interface SymbolDef {
  id: string;
  title: I18nText;
  /** bounding box used for selection, edge anchoring and layout */
  w: number;
  h: number;
  shape: ShapePrim[];
  params: ParamDef[];
  /** short tag prefix for auto labels (ISA-5.1 style for P&ID: P, V, FT …) */
  tag?: string;
  /** CAD layer for DXF / PDF export (per installation system); default DIAGRAM-SYMBOLS */
  layer?: string;
}

export interface EdgeKindDef {
  id: string;
  title: I18nText;
  style: 'solid' | 'dashed' | 'thick' | 'double';
  arrow: boolean;
  params: ParamDef[];
}

export interface DiagramNode {
  id: string;
  symbol: string;
  label: string;
  x: number;
  y: number;
  params: Record<string, ParamValue>;
}

export interface DiagramEdge {
  id: string;
  from: string;
  to: string;
  kind: string;
  label?: string;
  params: Record<string, ParamValue>;
}

/** Read-only architectural background for plan-type templates (units: cm, y down). */
export interface UnderlayRoom {
  id: string;
  /** archPlan RoomKind or 'balcony' */
  kind: string;
  name: I18nText;
  /** closed polygon, wall centre lines */
  poly: [number, number][];
  /** net floor area (m²) */
  areaM2: number;
}
export interface UnderlayOpening {
  id: string;
  kind: 'door' | 'entrance' | 'window' | 'balconyDoor' | 'opening';
  /** centre of the opening */
  x: number;
  y: number;
  /** 'h' = in a wall running along x */
  axis: 'h' | 'v';
  width: number;
  /** room ids on either side ('outside' for the facade) */
  rooms: [string, string];
  /** clear height from the project's opening schedule (cm), when known */
  height?: number;
}
export interface PlanUnderlay {
  /** where the plan came from (archPlan generator, import, user) */
  source: string;
  rooms: UnderlayRoom[];
  walls: { x0: number; y0: number; x1: number; y1: number; exterior: boolean }[];
  openings: UnderlayOpening[];
  /** model position of the underlay origin (cm): CAD mm = (x + origin[0]) × 10, (y + origin[1]) × 10 */
  origin?: [number, number];
  /** vertical shafts of the level (cm, underlay coordinates) */
  shafts?: { id: string; kind: string; x0: number; y0: number; x1: number; y1: number }[];
  /** storey height (m) of the linked project */
  storeyHeightM?: number;
}

/**
 * Link of a plan diagram to a generated architecture project (archPlan BuildingProgram kept with
 * the 2D drawing). The installation is regenerated from the project's rooms; the hash and the
 * room snapshot tell when the project changed since the last generation.
 */
export interface ProjectLink {
  /** 2D entity id prefix of the building set (= project id) */
  projectId: string;
  title: string;
  /** hash of the BuildingProgram at generation time (project version) */
  programHash: string;
  /** archPlan level key (BuildingLevel.key) */
  levelKey: string;
  /** flat index for per-flat templates (electrical plan); null = whole level */
  unitIndex: number | null;
  /** room snapshot at generation time: id → kind, net area (m²) and rect signature */
  rooms: { id: string; kind: string; areaM2: number; sig: string }[];
  linkedAt: number;
}

export interface DiagramDoc {
  version: 1;
  templateId: string;
  title: string;
  globals: Record<string, ParamValue>;
  nodes: DiagramNode[];
  edges: DiagramEdge[];
  /** architectural background for plan templates (never written by the AI) */
  underlay?: PlanUnderlay;
  /** generated architecture project this plan was generated from */
  link?: ProjectLink;
}

export interface ResultRow {
  key: string;
  label: I18nText;
  value: number | string;
  unit: string;
  digits?: number;
}

/** Tabular result (panel schedule, BOM …) */
export interface ResultTable {
  id: string;
  title: I18nText;
  columns: I18nText[];
  rows: (string | number)[][];
}

export interface CheckRow {
  id: string;
  ok: boolean | null; // null = cannot be checked (data missing)
  message: I18nText;
  target?: string; // node / edge id
}

export interface DiagramSolution {
  nodeResults: Record<string, ResultRow[]>;
  edgeResults: Record<string, ResultRow[]>;
  summary: ResultRow[];
  checks: CheckRow[];
  /** ids of nodes/edges to highlight (critical path, governing branch …) */
  highlight: string[];
  /** standard tables the user must supply before a check can run */
  needsData: I18nText[];
  /** optional tables (panel schedule, bill of materials …) */
  tables?: ResultTable[];
  metadata: EngineMetadata;
}

export type TemplateCategory =
  | 'process'
  | 'fluid-power'
  | 'electrical'
  | 'hvac'
  | 'mechanical'
  | 'reliability'
  | 'project'
  | 'business';

export interface DiagramTemplate {
  id: string;
  category: TemplateCategory;
  title: I18nText;
  description: I18nText;
  /** drawing standard for the symbols */
  drawingStandard: string;
  methodologyType: NonNullable<EngineMetadata['methodologyType']>;
  standardReference: string;
  methodologyCitation: string;
  symbols: SymbolDef[];
  edgeKinds: EdgeKindDef[];
  globals: ParamDef[];
  /** extra guidance for the AI schema generator */
  aiHint: string;
  /** related AluCAD calculators for detailed design */
  related?: { href: string; label: I18nText }[];
  /** 'plan' = symbols placed on an architectural underlay; edges are optional (no isolated-node check) */
  layout?: 'graph' | 'plan';
  example(): DiagramDoc;
  solve(doc: DiagramDoc): DiagramSolution;
  /** deterministic completion after AI / user edits (e.g. build underlay, auto-place devices) */
  prepare?(doc: DiagramDoc, previous?: DiagramDoc): DiagramDoc;
}

// ───────────────────────── helpers ─────────────────────────

export const tx = (en: string, tr: string): I18nText => ({ en, tr });

export function num(v: ParamValue | undefined, fallback = NaN): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v.replace(',', '.'));
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

/** Parameter value with the symbol's default applied. */
export function paramOf(defs: ParamDef[], params: Record<string, ParamValue>, key: string): ParamValue {
  const d = defs.find((p) => p.key === key);
  const v = params[key];
  if (v === undefined || v === '') return d ? d.default : NaN;
  return v;
}

export function defaultParams(defs: ParamDef[]): Record<string, ParamValue> {
  const out: Record<string, ParamValue> = {};
  for (const d of defs) out[d.key] = d.default;
  return out;
}

export function row(key: string, en: string, tr: string, value: number | string, unit = '', digits = 3): ResultRow {
  return { key, label: { en, tr }, value, unit, digits };
}
