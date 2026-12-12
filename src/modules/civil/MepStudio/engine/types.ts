/**
 * MEP Studio — shared types (pure, DOM-free).
 *
 * Units are carried in the field names (`_m`, `_m2`, `_ls`, `_w`, `_pa`, …) so a
 * value is never converted implicitly between disciplines.
 */

export type BuildingUse = 'office' | 'hotel' | 'retail' | 'residential';
export type HazardClass = 'LH' | 'OH1' | 'OH2' | 'OH3' | 'OH4';
export type Discipline = 'ventilation' | 'thermal' | 'plumbing' | 'electrical' | 'fire' | 'coordination';

/** The building brief — everything the five discipline solvers start from. */
export interface BuildingSpec {
  name: string;
  use: BuildingUse;
  floors: number;
  /** gross floor area of one storey */
  floorArea_m2: number;
  /** plan length / width of the rectangular floor plate */
  planAspect: number;
  floorHeight_m: number;
  clearHeight_m: number;
  slabThickness_m: number;
  /** net (ventilated, occupied) / gross area */
  netToGross: number;
  /** m² per person; null = default for the building use */
  occupancyDensity_m2PerPerson: number | null;
  glazingRatio: number;
  uWall_wm2k: number;
  uWindow_wm2k: number;
  uRoof_wm2k: number;
  uGround_wm2k: number;
  windowGValue: number;
  winterOutdoor_c: number;
  summerOutdoor_c: number;
  winterIndoor_c: number;
  summerIndoor_c: number;
  heatRecovery: number;
  /** available plan area of the main MEP shaft (all risers share it) */
  shaftArea_m2: number;
  /** mains water pressure at the building entry */
  mainsPressure_bar: number;
  /** null = default hazard class for the building use (EN 12845 Annex A) */
  hazardClass: HazardClass | null;
  /** target specific fan power category limit (EN 16798-3), W/(m³/s) */
  sfpLimit_wPerM3s: number;
  /** allowed voltage drop on floor sub-mains, % */
  voltageDropLimit_pct: number;
  /** cable grouping factor (IEC 60364-5-52 Table B.52.17) */
  cableGroupingFactor: number;
}

/**
 * Design knobs the checker may change between iterations. Every change is a
 * logged, deterministic resolution — never a silent edit.
 */
export interface DesignKnobs {
  /** catalogue index floor per element id (forces a bigger size) */
  minSizeIndex: Record<string, number>;
  /** target friction rate used for duct sizing, Pa/m */
  ductFrictionTarget_paPerM: number;
  /** aspect ratio of the floor-main supply/extract duct (1 = round) */
  mainDuctAspect: number;
  /** number of parallel floor mains each side of the core */
  mainDuctSplit: number;
  /** number of parallel supply (and extract) risers */
  ductRisers: number;
  drainStacks: number;
  boosterPump: boolean;
}

export interface Issue {
  id: string;
  discipline: Discipline;
  severity: 'error' | 'warning';
  /** rule that failed, with its source */
  rule: string;
  message: string;
  /** element ids involved (cross-discipline clashes list several) */
  elements: string[];
  /** set when the checker can resolve it deterministically */
  fix?: {
    description: string;
    apply: (k: DesignKnobs) => DesignKnobs;
    /**
     * Element-id prefix this structural fix re-plans (e.g. splitting the riser
     * re-sizes every 'vent.riser.' segment). Same-pass size bumps under the prefix
     * are dropped and their forced sizes reset, so nothing ends up oversized.
     */
    supersedes?: string;
  };
}

/** A sized network element (duct, pipe, cable, stack). */
export interface SizedElement {
  id: string;
  discipline: Discipline;
  kind: 'duct' | 'pipe' | 'cable' | 'stack' | 'sprinkler-pipe';
  label: string;
  /** human-readable size, e.g. "Ø500", "600×300", "DN80", "5G95" */
  size: string;
  /** catalogue index actually used */
  sizeIndex: number;
  /** outer footprint dimension used for coordination, m (width; height for rect) */
  outerWidth_m: number;
  outerHeight_m: number;
  length_m: number;
  flow: number;
  flowUnit: 'l/s' | 'A';
  velocity_ms?: number;
  friction_paPerM?: number;
  /** extra per-element results (voltage drop, capacity, …) */
  extra?: Record<string, number>;
}

export interface VentilationResult {
  occupantsPerFloor: number;
  occupantsTotal: number;
  floorAirflow_ls: number;
  totalAirflow_ls: number;
  diffusersPerFloor: number;
  indexRunFriction_pa: number;
  fanTotalPressure_pa: number;
  fanPowerEach_kw: number;
  sfp_wPerM3s: number;
  elements: SizedElement[];
}

export interface ThermalResult {
  heatLossPerFloor_kw: number[];
  heatingTotal_kw: number;
  coolingSensiblePerFloor_kw: number[];
  coolingTotal_kw: number;
  coolingLatent_kw: number;
  heatingFlow_ls: number;
  coolingFlow_ls: number;
  pumpPowerHeating_kw: number;
  pumpPowerCooling_kw: number;
  breakdown: { label: string; value_kw: number }[];
  elements: SizedElement[];
}

export interface PlumbingResult {
  fixturesPerFloor: { wc: number; basin: number; urinal: number; sink: number; shower: number };
  coldSumFlow_ls: number;
  coldPeakFlow_ls: number;
  hotPeakFlow_ls: number;
  wastewaterFlow_ls: number;
  topFixturePressure_bar: number;
  boosterHead_bar: number;
  elements: SizedElement[];
}

export interface ElectricalResult {
  floorLoad_kw: number;
  plantLoad_kw: number;
  totalDemand_kw: number;
  transformer_kva: number;
  elements: SizedElement[];
}

export interface FireResult {
  hazardClass: HazardClass;
  designDensity_mmMin: number;
  operationArea_m2: number;
  headsPerFloor: number;
  headsTotal: number;
  spacingX_m: number;
  spacingY_m: number;
  areaPerHead_m2: number;
  designFlow_lmin: number;
  remoteHeadPressure_bar: number;
  pumpPressure_bar: number;
  tankVolume_m3: number;
  durationMin: number;
  elements: SizedElement[];
}

export interface Geometry {
  length_m: number;
  width_m: number;
  perimeter_m: number;
  ceilingVoid_m: number;
  height_m: number;
}

/** Positions for the 3D viewer — computed here, rendered by the viewer only. */
export interface MepLayout {
  floors: { level: number; z_m: number }[];
  risers: { id: string; discipline: Discipline; x_m: number; y_m: number; z0_m: number; z1_m: number; d_m: number }[];
  mains: { id: string; discipline: Discipline; z_m: number; x0_m: number; x1_m: number; y_m: number; w_m: number; h_m: number }[];
  heads: { x_m: number; y_m: number }[];
  shaft: { x_m: number; y_m: number; w_m: number; d_m: number };
}

export interface Quantities {
  ductLength_m: number;
  pipeLength_m: number;
  cableLength_m: number;
  sprinklerHeads: number;
  diffusers: number;
}

export interface IterationRecord {
  iteration: number;
  issuesFound: number;
  fixed: string[];
  open: number;
}

export interface MepDesign {
  geometry: Geometry;
  ventilation: VentilationResult;
  thermal: ThermalResult;
  plumbing: PlumbingResult;
  electrical: ElectricalResult;
  fire: FireResult;
  shaftRequired_m2: number;
  ceilingRequired_m: number;
  layout: MepLayout;
  quantities: Quantities;
}
