/**
 * Solid finite-element core (phase 1: linear static).
 *
 * Pipeline: SurfaceMesh → prepareSurface → meshSolid → solveStatic.
 * Extension points for later phases live in `types.ts` (AnalysisKind, LoadSpec, NodalField).
 */
export * from './types';
export { prepareSurface, SurfaceError } from './surface';
export { meshSolid, MeshError, suggestElementSize } from './tetMesher';
export { solveStatic, SolveError, SOLID_FEA_ENGINE_VERSION } from './staticSolver';
export { boxSurface, cylinderSurface, plateWithHoleSurface, extrudeOutline } from './shapes';
