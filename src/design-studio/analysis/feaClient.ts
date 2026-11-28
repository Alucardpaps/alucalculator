/**
 * Client for the solid FE worker: one worker per job, so cancel = terminate.
 * Falls back to running in the main thread when Worker is unavailable.
 */

import type { FeaRequest, FeaResponse } from '@/engines/fea/solid/protocol';
import type { SolveProgress } from '@/engines/fea/solid/types';

export interface FeaJob<T> {
  promise: Promise<T>;
  cancel: () => void;
}

export class FeaJobError extends Error {
  constructor(message: string, readonly kind: string, readonly diagnostics?: unknown) {
    super(message);
    this.name = kind;
  }
}

export class FeaCancelled extends Error {
  constructor() { super('cancelled'); this.name = 'FeaCancelled'; }
}

export function runFeaJob<T>(req: FeaRequest, onProgress?: (p: SolveProgress) => void): FeaJob<T> {
  if (typeof Worker === 'undefined') return runInline<T>(req, onProgress);
  let worker: Worker | null = null;
  let rejectFn: (e: Error) => void = () => {};
  const promise = new Promise<T>((resolve, reject) => {
    rejectFn = reject;
    try {
      worker = new Worker(new URL('../../engines/fea/solid/fea.worker.ts', import.meta.url), { type: 'module' });
    } catch {
      runInline<T>(req, onProgress).promise.then(resolve, reject);
      return;
    }
    worker.onmessage = (ev: MessageEvent<FeaResponse>) => {
      const msg = ev.data;
      if (msg.type === 'progress') { onProgress?.(msg.progress); return; }
      worker?.terminate();
      worker = null;
      if (msg.type === 'done') resolve(msg.result as T);
      else reject(new FeaJobError(msg.message, msg.name, msg.diagnostics));
    };
    worker.onerror = (ev) => {
      worker?.terminate();
      worker = null;
      reject(new FeaJobError(ev.message || 'The analysis worker crashed (out of memory?). Try a larger element size.', 'WorkerError'));
    };
    worker.postMessage(req);
  });
  return {
    promise,
    cancel: () => {
      if (worker) { worker.terminate(); worker = null; rejectFn(new FeaCancelled()); }
    },
  };
}

function runInline<T>(req: FeaRequest, onProgress?: (p: SolveProgress) => void): FeaJob<T> {
  let cancelled = false;
  const promise = (async () => {
    const m = await import('@/engines/fea/solid');
    if (cancelled) throw new FeaCancelled();
    try {
      if (req.op === 'prepare') return m.prepareSurface(req.surface, { featureAngleDeg: req.featureAngleDeg }) as T;
      if (req.op === 'mesh') return m.meshSolid(req.surface, { ...req.options, onProgress }) as T;
      if (req.op === 'thermal') return m.solveThermal(req.problem, onProgress) as T;
      if (req.op === 'flow') return m.solveFlow(req.problem, onProgress) as T;
      if (req.op === 'prepareAssembly') {
        const parts = req.surfaces.map((s) => m.prepareSurface(s, { featureAngleDeg: req.featureAngleDeg }));
        return { parts, combined: m.combinePrepared(parts, req.names) } as T;
      }
      if (req.op === 'meshAssembly') return m.meshAssembly(req.parts, req.names, { ...req.options, onProgress }) as T;
      if (req.op === 'thermoMechanical') {
        const thermal = m.solveThermal(req.thermal, onProgress);
        const structural = m.solveStatic({ ...req.structural, thermal: { temperature: thermal.temperature, reference: req.reference, alpha: req.alpha, alphaByBody: req.alphaByBody } }, onProgress);
        return { thermal, structural } as T;
      }
      return m.solveStatic(req.problem, onProgress) as T;
    } catch (e) {
      const err = e as Error & { diagnostics?: unknown };
      throw new FeaJobError(err.message, err.name, err.diagnostics);
    }
  })();
  return { promise, cancel: () => { cancelled = true; } };
}
