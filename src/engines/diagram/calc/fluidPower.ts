/**
 * Hydraulic cylinder circuit (ISO 1219 symbols).
 *
 * Scientific tier — fluid-power fundamentals (e.g. Bosch Rexroth, *The Hydraulic Trainer* Vol. 1):
 *   A_piston = πD²/4, A_annulus = π(D² − d²)/4
 *   F = p·A·η_hm, v = Q/A, t = stroke / v, P = p·Q/η_total
 * Standard bores come from the existing ISO 3320 catalogue of the CylinderDesign module.
 */

import { ISO_3320_BORES } from '@/modules/mechanical/CylinderDesign/engine';

export interface CylinderCircuitInput {
  boreMm: number;
  rodMm: number;
  strokeMm: number;
  /** available pressure at the cylinder port, bar */
  pressureBar: number;
  /** pump flow, L/min */
  flowLMin: number;
  /** hydro-mechanical efficiency of the cylinder (0–1) */
  etaHm: number;
}

export interface CylinderCircuitResult {
  areaPistonMm2: number;
  areaAnnulusMm2: number;
  areaRatio: number;
  forceExtendKn: number;
  forceRetractKn: number;
  speedExtendMs: number;
  speedRetractMs: number;
  timeExtendS: number;
  timeRetractS: number;
  cycleTimeS: number;
}

export function cylinderCircuit(i: CylinderCircuitInput): CylinderCircuitResult {
  const ap = (Math.PI * i.boreMm * i.boreMm) / 4; // mm²
  const aa = (Math.PI * (i.boreMm * i.boreMm - i.rodMm * i.rodMm)) / 4;
  const pMpa = i.pressureBar / 10; // N/mm²
  const qMm3s = (i.flowLMin * 1e6) / 60; // mm³/s
  const vE = qMm3s / ap / 1000; // m/s
  const vR = qMm3s / aa / 1000;
  const tE = i.strokeMm / 1000 / vE;
  const tR = i.strokeMm / 1000 / vR;
  return {
    areaPistonMm2: ap,
    areaAnnulusMm2: aa,
    areaRatio: ap / aa,
    forceExtendKn: (pMpa * ap * i.etaHm) / 1000,
    forceRetractKn: (pMpa * aa * i.etaHm) / 1000,
    speedExtendMs: vE,
    speedRetractMs: vR,
    timeExtendS: tE,
    timeRetractS: tR,
    cycleTimeS: tE + tR,
  };
}

/** Pressure needed at the cap end to push loadKn: p = F/(A·η). Returns bar. */
export function requiredPressureBar(loadKn: number, boreMm: number, etaHm: number): number {
  const ap = (Math.PI * boreMm * boreMm) / 4;
  return ((loadKn * 1000) / (ap * etaHm)) * 10;
}

/** Smallest ISO 3320 bore that pushes loadKn at pressureBar. */
export function smallestIsoBore(loadKn: number, pressureBar: number, etaHm: number): number | null {
  for (const b of ISO_3320_BORES) {
    if (requiredPressureBar(loadKn, b.boreD, etaHm) <= pressureBar) return b.boreD;
  }
  return null;
}

/** Hydraulic input power in kW: P = p·Q / η_total. */
export function pumpPowerKw(pressureBar: number, flowLMin: number, etaTotal: number): number {
  return (pressureBar * 1e5 * (flowLMin / 60000)) / etaTotal / 1000;
}
