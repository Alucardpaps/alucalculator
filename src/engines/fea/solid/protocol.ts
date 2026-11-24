/** Message types shared by the FE worker and its client. */
import type { MeshOptions } from './tetMesher';
import type { PreparedSurface, SolveProgress, StaticProblem, SurfaceMesh } from './types';

export type FeaRequest =
  | { op: 'prepare'; surface: SurfaceMesh; featureAngleDeg?: number }
  | { op: 'mesh'; surface: PreparedSurface; options: Omit<MeshOptions, 'onProgress'> }
  | { op: 'solve'; problem: StaticProblem };

export type FeaResponse =
  | { type: 'progress'; progress: SolveProgress }
  | { type: 'done'; result: unknown }
  | { type: 'error'; name: string; message: string; diagnostics?: unknown };
