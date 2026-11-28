/// <reference lib="webworker" />
/**
 * Web Worker host for the solid FE core. Stateless: every request carries its data, so
 * cancelling is simply terminating the worker.
 *
 * in : { op: 'prepare', surface, featureAngleDeg }
 *      { op: 'mesh', surface: PreparedSurface, options }
 *      { op: 'solve', problem: StaticProblem }
 * out: { type: 'progress', progress } | { type: 'done', result } | { type: 'error', name, message }
 */

import { prepareSurface } from './surface';
import { meshSolid } from './tetMesher';
import { solveStatic } from './staticSolver';
import { solveThermal } from './thermal';
import { combinePrepared, meshAssembly } from './assembly';
import { solveFlow } from './flow';
import type { FeaRequest } from './protocol';

const ctx = self as unknown as DedicatedWorkerGlobalScope;

ctx.onmessage = (ev: MessageEvent<FeaRequest>) => {
  const req = ev.data;
  const onProgress = (progress: unknown) => ctx.postMessage({ type: 'progress', progress });
  try {
    let result: unknown;
    if (req.op === 'prepare') result = prepareSurface(req.surface, { featureAngleDeg: req.featureAngleDeg });
    else if (req.op === 'mesh') result = meshSolid(req.surface, { ...req.options, onProgress });
    else if (req.op === 'thermal') result = solveThermal(req.problem, onProgress);
    else if (req.op === 'flow') result = solveFlow(req.problem, onProgress);
    else if (req.op === 'prepareAssembly') {
      const parts = req.surfaces.map((s, i) => {
        try { return prepareSurface(s, { featureAngleDeg: req.featureAngleDeg }); }
        catch (e) { throw Object.assign(new Error(`${req.names[i] ?? `Part ${i + 1}`}: ${(e as Error).message}`), { name: (e as Error).name }); }
      });
      result = { parts, combined: combinePrepared(parts, req.names) };
    } else if (req.op === 'meshAssembly') result = meshAssembly(req.parts, req.names, { ...req.options, onProgress });
    else if (req.op === 'thermoMechanical') {
      const thermal = solveThermal(req.thermal, (p) => onProgress({ ...p, message: `thermal · ${p.message ?? p.phase}` }));
      const structural = solveStatic({ ...req.structural, thermal: { temperature: thermal.temperature, reference: req.reference, alpha: req.alpha, alphaByBody: req.alphaByBody } }, onProgress);
      result = { thermal, structural };
    } else result = solveStatic(req.problem, onProgress);
    ctx.postMessage({ type: 'done', result });
  } catch (e) {
    const err = e as Error;
    ctx.postMessage({ type: 'error', name: err?.name ?? 'Error', message: err?.message ?? String(e), diagnostics: (e as { diagnostics?: unknown }).diagnostics });
  }
};
