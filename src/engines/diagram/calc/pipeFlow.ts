/**
 * Incompressible pipe / duct flow.
 *
 * Scientific tier:
 * - Darcy–Weisbach head loss: Δp = f·(L/D)·ρv²/2, minor losses Δp = ΣK·ρv²/2.
 * - Colebrook–White (Colebrook 1939, J. ICE 11): 1/√f = −2·log10(ε/(3.7D) + 2.51/(Re·√f)),
 *   solved by fixed-point iteration from the Swamee–Jain (1976) explicit start value.
 * - Laminar (Re < 2300): f = 64/Re (Hagen–Poiseuille).
 * - Pump head, hydraulic power and NPSHa: F. M. White, Fluid Mechanics, ch. 6 & 11.
 */

export const G = 9.80665; // m/s², standard gravity (ISO 80000-3)
export const P_ATM_KPA = 101.325; // ISA sea-level standard atmosphere (ISO 2533)

export type FlowRegime = 'laminar' | 'transitional' | 'turbulent';

export function reynolds(v: number, dM: number, rho: number, mu: number): number {
  return (rho * v * dM) / mu;
}

export function swameeJain(re: number, relRough: number): number {
  const a = Math.log10(relRough / 3.7 + 5.74 / Math.pow(re, 0.9));
  return 0.25 / (a * a);
}

/** Darcy friction factor. relRough = ε/D (dimensionless). */
export function darcyFriction(re: number, relRough: number): { f: number; regime: FlowRegime; iterations: number } {
  if (!(re > 0)) return { f: NaN, regime: 'laminar', iterations: 0 };
  if (re < 2300) return { f: 64 / re, regime: 'laminar', iterations: 0 };
  let f = swameeJain(re, Math.max(relRough, 0));
  let it = 0;
  for (; it < 50; it++) {
    const rhs = -2 * Math.log10(relRough / 3.7 + 2.51 / (re * Math.sqrt(f)));
    const fNew = 1 / (rhs * rhs);
    if (Math.abs(fNew - f) < 1e-12) {
      f = fNew;
      break;
    }
    f = fNew;
  }
  return { f, regime: re < 4000 ? 'transitional' : 'turbulent', iterations: it + 1 };
}

/** Residual of the Colebrook equation (for tests). */
export function colebrookResidual(f: number, re: number, relRough: number): number {
  return 1 / Math.sqrt(f) + 2 * Math.log10(relRough / 3.7 + 2.51 / (re * Math.sqrt(f)));
}

export interface PipeSegmentInput {
  /** volumetric flow, m³/s */
  q: number;
  /** internal diameter, m */
  d: number;
  /** length, m */
  length: number;
  /** absolute roughness, m */
  roughness: number;
  /** sum of minor-loss coefficients */
  sumK: number;
  rho: number;
  mu: number;
}

export interface PipeSegmentResult {
  velocity: number; // m/s
  re: number;
  f: number;
  regime: FlowRegime;
  dpMajor: number; // Pa
  dpMinor: number; // Pa
  dp: number; // Pa
  headLoss: number; // m
  gradient: number; // Pa/m (major only)
}

export function pipeSegment(i: PipeSegmentInput): PipeSegmentResult {
  const area = (Math.PI * i.d * i.d) / 4;
  const v = i.q / area;
  const re = reynolds(v, i.d, i.rho, i.mu);
  const { f, regime } = darcyFriction(re, i.roughness / i.d);
  const dyn = (i.rho * v * v) / 2;
  const dpMajor = f * (i.length / i.d) * dyn;
  const dpMinor = i.sumK * dyn;
  const dp = dpMajor + dpMinor;
  return {
    velocity: v,
    re,
    f,
    regime,
    dpMajor,
    dpMinor,
    dp,
    headLoss: dp / (i.rho * G),
    gradient: i.length > 0 ? dpMajor / i.length : f * dyn / i.d,
  };
}

/** Pump total head: H = Δz + Δp_static/(ρg) + Σh_loss. */
export function pumpHead(deltaZ: number, deltaPStatic: number, headLoss: number, rho: number): number {
  return deltaZ + deltaPStatic / (rho * G) + headLoss;
}

/** Hydraulic power ρ·g·Q·H in W. */
export function hydraulicPower(rho: number, q: number, head: number): number {
  return rho * G * q * head;
}

/**
 * NPSH available at the pump inlet:
 * NPSHa = (p_surface,abs − p_v)/(ρg) + z_s − h_loss,suction
 * with z_s = liquid surface elevation minus pump inlet elevation (positive = flooded suction).
 */
export function npshAvailable(pSurfaceAbs: number, pVapour: number, zStatic: number, suctionHeadLoss: number, rho: number): number {
  return (pSurfaceAbs - pVapour) / (rho * G) + zStatic - suctionHeadLoss;
}
