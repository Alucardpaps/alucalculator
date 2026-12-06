/**
 * Building-services sizing used by the mechanical installation plan (pure functions).
 *
 * - Design heat load per room, EN 12831-1:2017 simplified method (Normative tier, formula):
 *     Φ_T = Σ U_k · A_k · (θ_int − θ_e)          transmission through the envelope
 *     Φ_V = ρ·c_p · n · V · (θ_int − θ_e)        ventilation, ρ·c_p of air = 0.34 Wh/(m³·K)
 *   U values, design outdoor temperature θ_e and air change rate n are PROJECT / NATIONAL ANNEX
 *   data: they are inputs, never defaulted here.
 * - Waste-water flow, EN 12056-2:2000 clause 6 (Normative tier, formula):
 *     Q_ww = K · √ΣDU, and never less than the largest single DU.
 *   DU and K are table values of the standard: inputs, never defaulted here.
 * - Minimum pipe bore from continuity Q = v · π d² / 4 (Scientific tier); the nominal size
 *   comes from the pipe manufacturer's catalogue.
 * - Water heat transport Q = Φ / (ρ · c · Δθ), ρ·c of water ≈ 4.18 MJ/(m³·K) (physical property).
 */

/** ρ·c_p of air (Wh/(m³·K)) used by EN 12831-1 for the ventilation heat loss. */
export const AIR_RHO_CP_WH_M3K = 0.34;
/** volumetric heat capacity of water near 40–70 °C (kJ/(L·K)) — physical property. */
export const WATER_RHO_C_KJ_LK = 4.18;

export interface RoomHeatInput {
  /** net floor area (m²) */
  areaM2: number;
  /** room height (m) */
  heightM: number;
  /** external wall length (m), facade only */
  extWallM: number;
  /** windows / glazed doors in the external wall (m²) */
  windowM2: number;
}

export interface EnvelopeData {
  uWall: number;
  uWindow: number;
  thetaInt: number;
  thetaExt: number;
  airChange: number;
}

export interface RoomHeat {
  transmissionW: number;
  ventilationW: number;
  totalW: number;
  wallNetM2: number;
}

export function roomHeatLoss(r: RoomHeatInput, e: EnvelopeData): RoomHeat {
  const dT = e.thetaInt - e.thetaExt;
  const wallGross = r.extWallM * r.heightM;
  const win = Math.min(r.windowM2, wallGross);
  const wallNetM2 = Math.max(0, wallGross - win);
  const transmissionW = (e.uWall * wallNetM2 + e.uWindow * win) * dT;
  const ventilationW = AIR_RHO_CP_WH_M3K * e.airChange * r.areaM2 * r.heightM * dT;
  return { transmissionW, ventilationW, totalW: transmissionW + ventilationW, wallNetM2 };
}

/** EN 12056-2 clause 6: Q_ww = K·√ΣDU, not less than the largest DU (L/s). */
export function wasteWaterFlow(dus: number[], k: number): number {
  if (!dus.length) return 0;
  const sum = dus.reduce((a, b) => a + b, 0);
  return Math.max(k * Math.sqrt(sum), Math.max(...dus));
}

/** Water flow (L/s) carrying `heatW` at a flow/return difference `dT` (K). */
export function heatingFlowLs(heatW: number, dT: number): number {
  return heatW / 1000 / (WATER_RHO_C_KJ_LK * dT);
}

/** Minimum inner diameter (mm) for flow `qLs` (L/s) at velocity `vMax` (m/s). */
export function minBoreMm(qLs: number, vMax: number): number {
  if (!(qLs > 0) || !(vMax > 0)) return 0;
  return Math.sqrt((4 * (qLs / 1000)) / (Math.PI * vMax)) * 1000;
}
