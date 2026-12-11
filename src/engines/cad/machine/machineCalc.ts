/**
 * Formulas shared by the machine projects. Pure functions, SI-mm units
 * (N, mm, MPa) unless the name says otherwise.
 *
 * Normative: EN 1993-1-1 6.3.1 / 6.3.2.2 (buckling), DIN 22101 (belt conveyor).
 * Scientific: ASME shaft equation, Lamé, Roark, Timoshenko beam.
 */

export const G = 9.81;
export const E_STEEL = 210000;
export const G_STEEL = 81000;

/** IEC 60072-1 four-pole motors: rated power kW, shaft height mm. */
export const MOTORS: [number, number][] = [
  [0.37, 71], [0.55, 80], [0.75, 80], [1.1, 90], [1.5, 90], [2.2, 100], [3, 100], [4, 112], [5.5, 132], [7.5, 132], [11, 160],
  [15, 160], [18.5, 180], [22, 180], [30, 200], [37, 225], [45, 225], [55, 250], [75, 280], [90, 280], [110, 315], [132, 315], [160, 315], [200, 315],
];
export const pickMotor = (kW: number) => MOTORS.find(([p]) => p >= kW) ?? MOTORS[MOTORS.length - 1];
export const MOTOR_RPM = 1450;

/** Smallest member of a rising series that is not below v; the last one when none is. */
export const nextOf = (series: readonly number[], v: number) => series.find((s) => s >= v - 1e-9) ?? series[series.length - 1];
export const roundUp = (v: number, step: number) => Math.ceil(v / step - 1e-9) * step;

/** Flexural buckling factor, EN 1993-1-1 eq. (6.49). */
export function bucklingChi(slenderness: number, alpha: number): number {
  if (slenderness <= 0.2) return 1;
  const phi = 0.5 * (1 + alpha * (slenderness - 0.2) + slenderness ** 2);
  return Math.min(1, 1 / (phi + Math.sqrt(phi * phi - slenderness ** 2)));
}

/** Resistance of a centrally loaded column, N. */
export function columnResistance(A: number, I: number, Lcr: number, fy: number, alpha: number, gammaM1 = 1.1): number {
  const Ncr = (Math.PI ** 2 * E_STEEL * I) / Lcr ** 2;
  return (bucklingChi(Math.sqrt((A * fy) / Ncr), alpha) * A * fy) / gammaM1;
}

export interface ISection { h: number; b: number; tw: number; tf: number; Iy: number; Iz: number }

/**
 * Lateral torsional buckling resistance of a doubly symmetric I section, N mm
 * (EN 1993-1-1 6.3.2.2, general case). Mcr for a point load at midspan applied at
 * the shear centre, C1 = 1.35; a load hung from the lower flange is more favourable.
 * Torsion constants without root radii (conservative). Iy, Iz in mm4.
 */
export function ltbResistance(s: ISection, L: number, fy: number, gammaM1 = 1.1): { MRd: number; chi: number; Mcr: number } {
  const It = (2 * s.b * s.tf ** 3 + (s.h - 2 * s.tf) * s.tw ** 3) / 3;
  const Iw = (s.Iz * (s.h - s.tf) ** 2) / 4;
  const Ncr = (Math.PI ** 2 * E_STEEL * s.Iz) / L ** 2;
  const Mcr = 1.35 * Ncr * Math.sqrt(Iw / s.Iz + (G_STEEL * It) / Ncr);
  const W = s.Iy / (s.h / 2);
  const chi = bucklingChi(Math.sqrt((W * fy) / Mcr), s.h / s.b <= 2 ? 0.21 : 0.34);
  return { MRd: (chi * W * fy) / gammaM1, chi, Mcr };
}

/** Shaft diameter for bending M and torque T with service factors (ASME shaft equation, maximum shear stress). */
export const shaftDiameter = (M: number, T: number, tauAllow: number, Kb = 1.5, Kt = 1.5) =>
  Math.cbrt((16 * Math.hypot(Kb * M, Kt * T)) / (Math.PI * tauAllow));

/** Outer diameter of a thick-walled cylinder under inner pressure p (Lamé, maximum shear stress). */
export const thickCylinderOuter = (bore: number, p: number, sigmaAllow: number) => bore * Math.sqrt(sigmaAllow / (sigmaAllow - 2 * p));

/** Thickness of a circular plate clamped at its edge (Roark): sigma = 0.75 p R^2 / t^2. */
export const clampedPlateThickness = (bore: number, p: number, sigmaAllow: number) => (bore / 2) * Math.sqrt((0.75 * p) / sigmaAllow);

// ─── Belt conveyor, DIN 22101 ───────────────────────────────────────────────

/**
 * Theoretical load cross-section on a three-roll troughed belt, m2.
 * B belt width, lM centre roll length (mm); trough and equivalent slope angle (deg).
 */
export function troughArea(B: number, lM: number, trough: number, slope: number): { lower: number; upper: number } {
  const b = 0.9 * B - 50;
  const l = Math.min(lM, b);
  const [a, s] = [(trough * Math.PI) / 180, (slope * Math.PI) / 180];
  const wing = (b - l) / 2;
  return {
    upper: ((l + 2 * wing * Math.cos(a)) ** 2 * Math.tan(s)) / 6 / 1e6,
    lower: ((l + wing * Math.cos(a)) * wing * Math.sin(a)) / 1e6,
  };
}

/** Reduction of the upper part of the cross-section on an inclined belt; 0 when the bulk would slide. */
export function inclineFactor(incline: number, slope: number): number {
  const [d, b] = [Math.cos((incline * Math.PI) / 180) ** 2, Math.cos((slope * Math.PI) / 180) ** 2];
  return d <= b ? 0 : Math.sqrt((d - b) / (1 - b));
}

/** Power number of a 45° pitched four-blade turbine: turbulent 1.27, laminar 44.5/Re (Handbook of Industrial Mixing). */
export const powerNumberPbt = (Re: number) => 1.27 + 44.5 / Re;
