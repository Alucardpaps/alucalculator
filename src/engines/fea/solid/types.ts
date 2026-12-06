/**
 * Solid finite-element core — shared data types.
 *
 * Units everywhere in this package: millimetre, newton, megapascal (N/mm²), tonne/mm³
 * for density (g/cm³ × 1e-9), mm/s² for acceleration. Pure TypeScript: no React, no DOM,
 * no Three.js, so every module runs unchanged in a Web Worker and in vitest.
 *
 * Extension points for later phases are typed here but not implemented:
 *  - `AnalysisKind` 'thermal-steady' | 'thermal-transient' (phase 2),
 *    'modal' | 'buckling' (phase 3), 'motion-static' (phase 4), 'nonlinear' (phase 5).
 *  - `ElementType` is per-mesh; a new element family plugs into `elements.ts`.
 *  - Field results are a named map (`NodalField`) so a temperature or a mode shape is just
 *    another field for the same viewer.
 */

/** Closed (or nearly closed) triangle surface in mm. */
export interface SurfaceMesh {
  /** xyz triplets, mm */
  positions: Float64Array;
  /** triangle vertex indices */
  indices: Uint32Array;
}

/** Result of surface preparation (weld, orient, close, segment into face groups). */
export interface PreparedSurface extends SurfaceMesh {
  /** face group id per triangle */
  triGroup: Int32Array;
  groups: FaceGroup[];
  /** sharp edges between different face groups: vertex pairs (a, b) */
  featureEdges: Uint32Array;
  diagnostics: SurfaceDiagnostics;
}

export interface FaceGroup {
  id: number;
  /** 'planar' when every triangle shares one normal (±1°), 'cylindrical' when the normals
   *  are all perpendicular to one axis, otherwise 'curved'. */
  kind: 'planar' | 'cylindrical' | 'curved';
  area: number;
  /** area-weighted centroid */
  centroid: [number, number, number];
  /** mean outward normal (unit; for planar faces the face normal) */
  normal: [number, number, number];
  /** cylinder axis direction when kind = 'cylindrical' */
  axis?: [number, number, number];
  /** cylinder radius estimate (mm) when kind = 'cylindrical' */
  radius?: number;
  /** a point on the cylinder axis when kind = 'cylindrical' */
  axisPoint?: [number, number, number];
  /** true when the outward normal points toward the axis (a hole / bore) */
  concave?: boolean;
  triangleCount: number;
}

export interface SurfaceDiagnostics {
  inputTriangles: number;
  weldedVertices: number;
  degenerateRemoved: number;
  /** edges used by exactly one triangle after welding */
  boundaryEdges: number;
  /** boundary edges that lie along another boundary edge (T-junctions, geometrically closed) */
  tJunctionEdges: number;
  /** edges used by more than two triangles */
  nonManifoldEdges: number;
  holesFilled: number;
  /** boundary edges left open after repair (0 = watertight) */
  openEdges: number;
  flippedTriangles: number;
  shells: number;
  volume: number;
  area: number;
  bboxMin: [number, number, number];
  bboxMax: [number, number, number];
  watertight: boolean;
  warnings: string[];
}

export type ElementType = 'tet4' | 'tet10';

export interface TetMesh {
  type: ElementType;
  /** node coordinates, xyz triplets, mm */
  nodes: Float64Array;
  /** 4 (tet4) or 10 (tet10) node ids per element; tet10 uses VTK ordering:
   *  corners 0..3, then mid-edges (0,1) (1,2) (2,0) (0,3) (1,3) (2,3) */
  elements: Uint32Array;
  nodesPerElement: 4 | 10;
  /** boundary faces: 3 (tet4) or 6 (tet10: corners then mids (0,1)(1,2)(2,0)) node ids,
   *  ordered so the right-hand normal points out of the solid */
  boundaryFaces: Uint32Array;
  nodesPerFace: 3 | 6;
  /** face group of every boundary face (from the prepared surface) */
  boundaryFaceGroup: Int32Array;
  /** owning element of each boundary face */
  boundaryFaceElement: Uint32Array;
  /** element size used (mm) */
  elementSize: number;
  quality: MeshQuality;
  // ── assemblies (optional; a single part leaves these undefined) ──
  /** body (part) index per element and per node — nodes are never shared between bodies */
  elementBody?: Uint16Array;
  nodeBody?: Uint16Array;
  bodies?: AssemblyBody[];
  /** bonded contact between bodies */
  ties?: TieSet;
}

export interface AssemblyBody {
  name: string;
  nodeStart: number;
  nodeCount: number;
  elementStart: number;
  elementCount: number;
  /** face groups of this body are groupStart … groupStart + groupCount − 1 */
  groupStart: number;
  groupCount: number;
  volume: number;
}

/**
 * Bonded-contact ties (node-to-surface): node `slave[i]` follows the point of a master
 * boundary face with nodes `master[i·npf …]` and shape-function weights `weights[i·npf …]`.
 * Enforced by a penalty (structural: spring, thermal: conductance).
 */
export interface TieSet {
  count: number;
  nodesPerFace: 3 | 6;
  slave: Uint32Array;
  master: Uint32Array;
  weights: Float64Array;
  /** search distance used, mm */
  tolerance: number;
  /** tied body pairs with their number of tie points */
  contacts: { a: number; b: number; ties: number }[];
}

export interface MeshQuality {
  elements: number;
  nodes: number;
  /** min / mean scaled Jacobian of the corner tetrahedra (1 = regular, ≤ 0 = inverted) */
  minScaledJacobian: number;
  meanScaledJacobian: number;
  /** aspect ratio L_max / (2·√6·r_in), 1 = regular */
  maxAspectRatio: number;
  meanAspectRatio: number;
  /** tet10: min det J / max det J over the Gauss points of the worst element */
  minJacobianRatio: number;
  /** elements with scaled Jacobian < 0.1 or aspect ratio > 10 */
  poorElements: number;
  invertedElements: number;
  /** histogram of the scaled Jacobian in 10 bins over [0, 1] */
  sjHistogram: number[];
  volume: number;
  /** sharp-feature recovery: CAD corners / snapped, edge-node candidates / snapped */
  features?: { corners: number; cornersSnapped: number; edgeCandidates: number; edgeSnapped: number };
}

/** Isotropic linear-elastic material. */
export interface SolidMaterial {
  id: string;
  name: string;
  /** Young's modulus, MPa */
  E: number;
  nu: number;
  /** yield strength, MPa (for the safety factor) */
  yieldStrength: number;
  /** density, g/cm³ */
  density: number;
}

export type Vec3 = [number, number, number];

/** Boundary conditions and loads. Every face-based item lists face-group ids. */
export type LoadSpec =
  | { kind: 'fixed'; id: string; groups: number[] }
  /** roller / symmetry support: constrain only the flagged global components (x, y, z);
   *  `nodes` optionally adds raw node ids (benchmarks, line supports) */
  | { kind: 'support'; id: string; groups: number[]; fix: [boolean, boolean, boolean]; nodes?: number[] }
  /** total force (N) spread uniformly over the area of the faces */
  | { kind: 'force'; id: string; groups: number[]; force: Vec3 }
  /** pressure (MPa) acting against the outward normal (positive pushes into the solid) */
  | { kind: 'pressure'; id: string; groups: number[]; pressure: number }
  /** force and moment at a remote point, spread over the faces as a rigid-free
   *  distributing coupling (RBE3-like): t(x) = F/A + ω × (x − c) */
  | { kind: 'remote'; id: string; groups: number[]; point: Vec3; force: Vec3; moment: Vec3 }
  /** acceleration of the whole body, mm/s² (standard gravity = [0, −9806.65, 0]) */
  | { kind: 'gravity'; id: string; acceleration: Vec3 }
  /** bolt / pin bearing on a hole: cosine pressure over the half facing the load */
  | { kind: 'bearing'; id: string; groups: number[]; force: Vec3 };

export type AnalysisKind =
  | 'static'
  // ── later phases (types only, not implemented yet) ──
  | 'thermal-steady'
  | 'thermal-transient'
  | 'modal'
  | 'buckling'
  | 'motion-static'
  | 'nonlinear';

export interface SolverOptions {
  /** relative residual ‖r‖/‖b‖ */
  tolerance?: number;
  maxIterations?: number;
  preconditioner?: 'ic0' | 'jacobi';
}

export interface StaticProblem {
  mesh: TetMesh;
  material: SolidMaterial;
  loads: LoadSpec[];
  options?: SolverOptions;
  /** thermo-mechanical coupling: nodal temperature field (°C) → initial strain α·(T − Tref);
   *  alphaByBody overrides alpha per assembly body */
  thermal?: { temperature: Float64Array; reference: number; alpha: number; alphaByBody?: number[] };
  /** assembly: material of every body (mesh.bodies order); `material` is the fallback */
  bodyMaterials?: SolidMaterial[];
  /** bonded-contact penalty factor β (k = β·E·h), default 25 */
  tiePenalty?: number;
}

// ── heat transfer (phase 2) ─────────────────────────────────────────────────

/** Time table: (t [s], factor) pairs, linear in between, constant outside. */
export type TimeTable = [number, number][];

export interface ThermalMaterial {
  id: string;
  name: string;
  /** thermal conductivity, W/(m·K) */
  k: number;
  /** density, g/cm³ */
  density: number;
  /** specific heat, J/(kg·K) */
  c: number;
}

export type ThermalLoadSpec =
  /** prescribed temperature (°C) on faces and/or raw nodes */
  | { kind: 'temperature'; id: string; groups: number[]; value: number; nodes?: number[]; table?: TimeTable }
  /** total heat rate into the body through the faces, W */
  | { kind: 'heatFlow'; id: string; groups: number[]; power: number; table?: TimeTable }
  /** heat flux into the body, W/m² */
  | { kind: 'heatFlux'; id: string; groups: number[]; flux: number; table?: TimeTable }
  /** convection to an ambient fluid: q = h (T∞ − T), h in W/(m²·K), T∞ in °C */
  | { kind: 'convection'; id: string; groups: number[]; h: number; ambient: number }
  /** internal heat generation in the whole body, W/m³ */
  | { kind: 'generation'; id: string; power: number; table?: TimeTable };

export interface TransientOptions {
  /** simulated time, s */
  duration: number;
  steps: number;
  /** θ-scheme: 1 = backward Euler (default, no oscillation), 0.5 = Crank–Nicolson */
  theta?: number;
  /** initial temperature, °C */
  initial: number;
  /** keep every n-th step in the history (default: so that ≤ 100 frames are stored) */
  outputEvery?: number;
}

export interface ThermalProblem {
  mesh: TetMesh;
  material: ThermalMaterial;
  /** assembly: material of every body (mesh.bodies order) */
  bodyMaterials?: ThermalMaterial[];
  /** bonded-contact penalty factor β (conductance β·k·h), default 25 */
  tiePenalty?: number;
  loads: ThermalLoadSpec[];
  transient?: TransientOptions;
  options?: SolverOptions;
}

export interface ThermalResult {
  /** nodal temperature at the end (steady: the solution), °C */
  temperature: Float64Array;
  /** nodal heat flux vector q = −k∇T, W/m² (xyz per node) */
  flux: Float64Array;
  fluxMagnitude: Float64Array;
  minTemperature: number;
  maxTemperature: number;
  maxFlux: number;
  /** heat rates into the body at the end time, W (positive = into the body) */
  heat: { fixedTemperature: number; convection: number; flux: number; generation: number; storage: number; imbalance: number };
  /** transient only: output times (s) and nodal temperatures at those times */
  times?: number[];
  history?: Float32Array[];
  iterations: number;
  converged: boolean;
  dofs: number;
  solveMs: number;
  warnings: string[];
}

export interface SolveProgress {
  phase: 'mesh' | 'assemble' | 'factor' | 'solve' | 'recover';
  /** 0..1 within the phase */
  fraction: number;
  message?: string;
  iteration?: number;
  residual?: number;
}

export type ProgressFn = (p: SolveProgress) => void;

/** A named per-node scalar field. */
export interface NodalField {
  name: string;
  unit: string;
  values: Float64Array;
  min: number;
  max: number;
}

export interface StaticResult {
  /** nodal displacement, xyz triplets, mm */
  displacement: Float64Array;
  /** nodal-averaged stress tensor: sxx syy szz sxy syz szx per node, MPa */
  stress: Float64Array;
  vonMises: Float64Array;
  /** principal stresses s1 ≥ s2 ≥ s3 per node */
  principal: Float64Array;
  /** peak element (un-averaged) von Mises — honest companion to the smoothed nodal peak */
  maxElementVonMises: number;
  maxVonMises: number;
  maxVonMisesNode: number;
  maxDisplacement: number;
  maxDisplacementNode: number;
  minSafetyFactor: number;
  /** sum of reaction forces on fixed supports, N */
  reaction: Vec3;
  /** sum of applied loads, N */
  appliedLoad: Vec3;
  /** |applied + reaction| / |applied| */
  equilibriumError: number;
  iterations: number;
  residual: number;
  converged: boolean;
  dofs: number;
  solveMs: number;
  warnings: string[];
}
