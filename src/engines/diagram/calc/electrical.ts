/**
 * LV single-line calculations.
 *
 * Normative tier:
 * - Voltage drop, IEC 60364-5-52:2009 Annex G (G.52.2):
 *     u = b·(ρ1·L/S·cosφ + λ·L·sinφ)·Ib,  Δu% = 100·u/U0
 *     b = 1 (three-phase), 2 (single-phase); ρ1 = 0.0225 Ω·mm²/m (Cu), 0.036 Ω·mm²/m (Al)
 *     (1.25 × the 20 °C resistivity); λ = 0.08 mΩ/m when the reactance is unknown.
 * - Conductor resistance at 20 °C for maximum short-circuit current, from the material resistivity:
 *     Cu 1/58 Ω·mm²/m (IEC 60028, annealed copper), Al 0.028264 Ω·mm²/m (IEC 60889, hard-drawn Al).
 *     (IEC 60909-0 gives its own conductor-resistance guidance; confirm against the standard when supplied.)
 * - Short-circuit, IEC 60909-0:2016:
 *     network feeder ZQ = c·Un²/S"kQ, XQ = 0.995·ZQ, RQ = 0.1·XQ (§6.2, when R/X unknown)
 *     transformer ZT = ukr/100·UrT²/SrT, RT = PkrT·UrT²/SrT², KT = 0.95·cmax/(1 + 0.6·xT) (§6.3.3)
 *     I"k3 = c·Un/(√3·|Zk|)
 * Voltage factor c and voltage-drop limits are user inputs (defaults documented in the template).
 */

export type Conductor = 'Cu' | 'Al';

export const RHO1_ANNEX_G: Record<Conductor, number> = { Cu: 0.0225, Al: 0.036 }; // Ω·mm²/m
export const RHO20: Record<Conductor, number> = { Cu: 1 / 58, Al: 0.028264 }; // Ω·mm²/m
export const LAMBDA_ANNEX_G = 0.08e-3; // Ω/m

export interface Complex {
  re: number;
  im: number;
}
export const cAdd = (a: Complex, b: Complex): Complex => ({ re: a.re + b.re, im: a.im + b.im });
export const cAbs = (a: Complex): number => Math.hypot(a.re, a.im);

/** Annex G voltage drop. Returns volts and percent of U0. */
export function voltageDropAnnexG(args: {
  phases: 1 | 3;
  conductor: Conductor;
  lengthM: number;
  csaMm2: number;
  currentA: number;
  cosPhi: number;
  u0V: number;
}): { uV: number; percent: number } {
  const b = args.phases === 3 ? 1 : 2;
  const sin = Math.sqrt(Math.max(0, 1 - args.cosPhi * args.cosPhi));
  const uV =
    b *
    ((RHO1_ANNEX_G[args.conductor] * args.lengthM) / args.csaMm2 * args.cosPhi + LAMBDA_ANNEX_G * args.lengthM * sin) *
    args.currentA;
  return { uV, percent: (100 * uV) / args.u0V };
}

/** Load current from active power. Three-phase uses the line-to-line voltage. */
export function loadCurrent(pKw: number, cosPhi: number, phases: 1 | 3, unV: number): number {
  const u0 = unV / Math.sqrt(3);
  return phases === 3 ? (pKw * 1000) / (Math.sqrt(3) * unV * cosPhi) : (pKw * 1000) / (u0 * cosPhi);
}

/** Network feeder impedance referred to the LV side (Ω). */
export function feederImpedance(c: number, unV: number, skMva: number): Complex {
  const z = (c * unV * unV) / (skMva * 1e6);
  const x = 0.995 * z;
  return { re: 0.1 * x, im: x };
}

/** Network transformer impedance referred to the LV side, with IEC 60909 correction KT (Ω). */
export function transformerImpedance(args: { srKva: number; ukrPct: number; pkrKw: number; urV: number; cMax: number }): Complex {
  const sr = args.srKva * 1e3;
  const z = (args.ukrPct / 100) * (args.urV * args.urV) / sr;
  const r = (args.pkrKw * 1e3 * args.urV * args.urV) / (sr * sr);
  const x = Math.sqrt(Math.max(0, z * z - r * r));
  const xT = x / ((args.urV * args.urV) / sr); // relative reactance
  const kt = (0.95 * args.cMax) / (1 + 0.6 * xT);
  return { re: r * kt, im: x * kt };
}

/** Cable impedance for maximum short-circuit current (20 °C resistance, Annex G reactance). */
export function cableImpedance(conductor: Conductor, lengthM: number, csaMm2: number): Complex {
  return { re: (RHO20[conductor] * lengthM) / csaMm2, im: LAMBDA_ANNEX_G * lengthM };
}

/** Initial symmetrical three-phase short-circuit current I"k3 in kA. */
export function ik3kA(c: number, unV: number, z: Complex): number {
  return (c * unV) / (Math.sqrt(3) * cAbs(z)) / 1000;
}
