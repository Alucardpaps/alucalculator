/** Message types shared by the FE worker and its client. */
import type { MeshOptions } from './tetMesher';
import type { AssemblyMeshOptions } from './assembly';
import type { FlowProblem } from './flow';
import type { PreparedSurface, SolveProgress, StaticProblem, SurfaceMesh, ThermalProblem } from './types';

export type FeaRequest =
  | { op: 'prepare'; surface: SurfaceMesh; featureAngleDeg?: number }
  | { op: 'mesh'; surface: PreparedSurface; options: Omit<MeshOptions, 'onProgress'> }
  | { op: 'solve'; problem: StaticProblem }
  | { op: 'thermal'; problem: ThermalProblem }
  | { op: 'flow'; problem: FlowProblem }
  /** assembly: prepare every part surface (result: { parts, combined }) */
  | { op: 'prepareAssembly'; surfaces: SurfaceMesh[]; names: string[]; featureAngleDeg?: number }
  /** assembly: mesh every part and detect bonded contacts */
  | { op: 'meshAssembly'; parts: PreparedSurface[]; names: string[]; options: Omit<AssemblyMeshOptions, 'onProgress'> }
  /** thermo-mechanical: steady thermal solve, then the static solve with α·ΔT strains */
  | { op: 'thermoMechanical'; thermal: ThermalProblem; structural: StaticProblem; reference: number; alpha: number; alphaByBody?: number[] };

export type FeaResponse =
  | { type: 'progress'; progress: SolveProgress }
  | { type: 'done'; result: unknown }
  | { type: 'error'; name: string; message: string; diagnostics?: unknown };
