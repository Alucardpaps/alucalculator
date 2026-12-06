/**
 * Ideal (potential) flow in a fluid region: incompressible, inviscid, irrotational.
 *
 *   v = −∇φ,   ∇²φ = 0 in the fluid,
 *   inlet  : −∂φ/∂n = V_in (normal velocity into the fluid, Neumann),
 *   outlet : φ = 0 (Dirichlet),   walls: ∂φ/∂n = 0 (no penetration, natural BC),
 *   pressure from Bernoulli along the (irrotational) field: p + ½ρ|v|² = p_out + ½ρ U_out².
 *
 * The Laplace problem is the steady heat-conduction problem with k = 1, so it is solved by
 * the verified conduction solver (thermal.ts): the "heat flux" field −k∇T is the velocity.
 *
 * Validity: no viscosity → no wall friction, no pressure losses, no separation or
 * recirculation; good for flow distribution, local speed-ups and Bernoulli pressure in
 * smooth passages, not for pressure drop of pipes and valves. References: Batchelor,
 * "An Introduction to Fluid Dynamics" (1967) §2.7, §6.1; White, "Fluid Mechanics", 8th ed.,
 * ch. 8 (potential flow), §3.5 (Bernoulli). Tier: Scientific (verified in
 * src/tests/fea-flow.test.ts against continuity and Bernoulli closed forms).
 */

import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import { groupArea } from './loads';
import { solveThermal } from './thermal';
import type { ProgressFn, TetMesh, ThermalLoadSpec } from './types';

export const FLOW_ENGINE_VERSION = '1.0.0';

export type FlowBc =
  /** uniform normal velocity into the fluid, m/s; `area` = CAD face area (mm²), so the
   *  volume flow is V·A of the model even where the mesh rounds a corner */
  | { kind: 'inlet'; id: string; groups: number[]; velocity: number; area?: number }
  /** outlet at a given (gauge) pressure, Pa; `area` = CAD face area (mm²) */
  | { kind: 'outlet'; id: string; groups: number[]; pressure: number; area?: number };

export interface FlowProblem {
  mesh: TetMesh;
  fluid: { name: string; density: number /* kg/m³ */ };
  bcs: FlowBc[];
}

export interface FlowResult {
  /** nodal velocity, m/s (xyz per node) */
  velocity: Float64Array;
  speed: Float64Array;
  /** nodal pressure from Bernoulli, Pa (gauge) */
  pressure: Float64Array;
  maxSpeed: number;
  minPressure: number;
  maxPressure: number;
  /** volume flow in through inlets / out through outlets, m³/s (and L/min) */
  flowIn: number;
  flowOut: number;
  /** |in − out| / in */
  continuityError: number;
  /** mean outlet velocity, m/s */
  outletVelocity: number;
  iterations: number;
  solveMs: number;
  warnings: string[];
}

export class FlowError extends Error {
  constructor(message: string) { super(message); this.name = 'FlowError'; }
}

export function solveFlow(problem: FlowProblem, onProgress?: ProgressFn): FlowResult & { metadata: EngineMetadata } {
  const t0 = Date.now();
  const { mesh, fluid, bcs } = problem;
  const inlets = bcs.filter((b): b is Extract<FlowBc, { kind: 'inlet' }> => b.kind === 'inlet' && b.groups.length > 0);
  const outlets = bcs.filter((b): b is Extract<FlowBc, { kind: 'outlet' }> => b.kind === 'outlet' && b.groups.length > 0);
  if (!inlets.length) throw new FlowError('Add an inlet with its faces (normal velocity into the fluid).');
  if (!outlets.length) throw new FlowError('Add an outlet with its faces — the fluid must be able to leave.');
  if (!(fluid.density > 0)) throw new FlowError('The fluid needs a density > 0.');
  const warnings: string[] = [];
  const p0 = outlets[0].pressure;
  if (outlets.some((o) => o.pressure !== p0)) {
    warnings.push('Ideal flow uses one Bernoulli constant: all outlets are treated at the pressure of the first outlet.');
  }
  // Laplace via the conduction solver: k = 1 W/(m·K), "heat flux" = velocity (m/s)
  const loads: ThermalLoadSpec[] = [
    ...inlets.map((b): ThermalLoadSpec => (b.area && b.area > 0
      ? { kind: 'heatFlow', id: b.id, groups: b.groups, power: b.velocity * b.area * 1e-6 } // Q = V·A, m³/s
      : { kind: 'heatFlux', id: b.id, groups: b.groups, flux: b.velocity })),
    ...outlets.map((b) => ({ kind: 'temperature' as const, id: b.id, groups: b.groups, value: 0 })),
  ];
  const th = solveThermal({ mesh, material: { id: 'potential', name: 'potential', k: 1, density: 1, c: 1 }, loads }, onProgress);
  const n = mesh.nodes.length / 3;
  const velocity = th.flux; // −k∇φ, m/s
  const speed = th.fluxMagnitude;
  // flow rates (the solver works in W ≙ m³/s here)
  const flowIn = th.heat.flux;
  const flowOut = -th.heat.fixedTemperature;
  const continuityError = flowIn > 0 ? Math.abs(flowIn - flowOut) / flowIn : 0;
  let outArea = 0;
  for (const o of outlets) outArea += o.area && o.area > 0 ? o.area : groupArea(mesh, new Set(o.groups)).area; // mm²
  const outletVelocity = outArea > 0 ? flowOut / (outArea * 1e-6) : 0;
  const H = p0 + 0.5 * fluid.density * outletVelocity * outletVelocity;
  const pressure = new Float64Array(n);
  let maxSpeed = 0, minP = Infinity, maxP = -Infinity;
  for (let i = 0; i < n; i++) {
    pressure[i] = H - 0.5 * fluid.density * speed[i] * speed[i];
    if (speed[i] > maxSpeed) maxSpeed = speed[i];
    if (pressure[i] < minP) minP = pressure[i];
    if (pressure[i] > maxP) maxP = pressure[i];
  }
  warnings.push(...th.warnings);
  const result: FlowResult = {
    velocity, speed, pressure, maxSpeed, minPressure: minP, maxPressure: maxP,
    flowIn, flowOut, continuityError, outletVelocity, iterations: th.iterations, solveMs: Date.now() - t0, warnings,
  };
  const metadata = buildEngineMetadata({
    moduleName: 'solid-fea-ideal-flow',
    engineVersion: FLOW_ENGINE_VERSION,
    tier: 'Scientific',
    standardReference: 'Batchelor, An Introduction to Fluid Dynamics (1967) §2.7, §6.1; White, Fluid Mechanics 8th ed. ch. 8, §3.5',
    methodologyCitation: `Potential flow ∇²φ = 0 by Galerkin FE (${mesh.type.toUpperCase()}), velocity −∇φ, pressure from Bernoulli`,
    assumptions: [
      'Incompressible, inviscid, irrotational (potential) flow',
      'No wall friction, no pressure losses, no separation or turbulence',
      'Uniform normal velocity on each inlet; outlets share one Bernoulli constant',
      'Velocity is the volume-weighted nodal average of −∇φ',
    ],
    input: { elements: mesh.elements.length / mesh.nodesPerElement, nodes: n, fluid, bcs: bcs.map((b) => ({ ...b })) },
    result: { maxSpeed, flowIn, flowOut, continuityError, minP, maxP },
    warnings,
  });
  return { ...result, metadata };
}
