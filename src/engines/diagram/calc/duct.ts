/**
 * HVAC duct sizing — equal-friction method.
 *
 * Scientific tier:
 * - Friction gradient from Darcy–Weisbach + Colebrook (see pipeFlow.ts).
 * - Equivalent round diameter of a rectangular duct, Huebscher (1948), as given in
 *   ASHRAE Handbook — Fundamentals, ch. 21: De = 1.30·(a·b)^0.625 / (a + b)^0.25.
 * - Rounding to ISO 3 preferred numbers, series R20 (10^(i/20)), which is the series the
 *   EN 1506 circular duct diameters are taken from.
 */

import { darcyFriction, reynolds } from './pipeFlow';

/** Major-loss gradient (Pa/m) for a round duct. */
export function roundDuctGradient(qM3s: number, dM: number, rho: number, mu: number, roughnessM: number): number {
  const v = qM3s / ((Math.PI * dM * dM) / 4);
  const re = reynolds(v, dM, rho, mu);
  const { f } = darcyFriction(re, roughnessM / dM);
  return (f / dM) * (rho * v * v) / 2;
}

/** Diameter (m) for which the gradient equals targetPaM (bisection; gradient falls with D). */
export function equalFrictionDiameter(qM3s: number, targetPaM: number, rho: number, mu: number, roughnessM: number): number {
  let lo = 0.01;
  let hi = 5;
  for (let i = 0; i < 100; i++) {
    const mid = Math.sqrt(lo * hi);
    if (roundDuctGradient(qM3s, mid, rho, mu, roughnessM) > targetPaM) lo = mid;
    else hi = mid;
    if (hi / lo < 1 + 1e-9) break;
  }
  return hi;
}

/** ISO 3 R20 preferred numbers (mantissas), computed as 10^(i/20) and rounded as published. */
export const R20 = [1.0, 1.12, 1.25, 1.4, 1.6, 1.8, 2.0, 2.24, 2.5, 2.8, 3.15, 3.55, 4.0, 4.5, 5.0, 5.6, 6.3, 7.1, 8.0, 9.0];

/** Round a diameter in mm up to the next R20 preferred number. */
export function roundUpR20(dMm: number): number {
  const decade = Math.pow(10, Math.floor(Math.log10(dMm)));
  for (const m of R20) {
    const v = Math.round(m * decade * 1000) / 1000;
    if (v >= dMm - 1e-9) return v;
  }
  return 10 * decade;
}

/** Huebscher equivalent diameter of an a × b rectangle (same unit in and out). */
export function huebscherDe(a: number, b: number): number {
  return (1.3 * Math.pow(a * b, 0.625)) / Math.pow(a + b, 0.25);
}

/** Rectangle a × b with aspect a/b = ratio whose Huebscher diameter is dE. */
export function rectangleForDe(dE: number, ratio: number): { a: number; b: number } {
  // De = 1.3·(r b²)^0.625 / ((r+1) b)^0.25 = 1.3·r^0.625·(r+1)^-0.25·b
  const b = dE / (1.3 * Math.pow(ratio, 0.625) * Math.pow(ratio + 1, -0.25));
  return { a: ratio * b, b };
}
