/** Message types shared by the FE worker and its client. */
import type { MeshOptions } from './tetMesher';
import type { PreparedSurface, SolveProgress, StaticProblem, SurfaceMesh, ThermalProblem } from './types';

export type FeaRequest =
  | { op: 'prepare'; surface: SurfaceMesh; featureAngleDeg?: number }
  | { op: 'mesh'; surface: PreparedSurface; options: Omit<MeshOptions, 'onProgress'> }
  | { op: 'solve'; problem: StaticProblem }
  | { op: 'thermal'; problem: ThermalProblem }
  /** thermo-mechanical: steady thermal solve, then the static solve with α·ΔT strains */
  | { op: 'thermoMechanical'; thermal: ThermalProblem; structural: StaticProblem; reference: number; alpha: number };

export type FeaResponse =
  | { type: 'progress'; progress: SolveProgress }
  | { type: 'done'; result: unknown }
  | { type: 'error'; name: string; message: string; diagnostics?: unknown };
