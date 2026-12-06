/**
 * Thermal properties of the canonical materials (src/materials/canonical.ts), typical values
 * at 20–25 °C. Tier: Scientific (handbook data).
 *
 * k  thermal conductivity, W/(m·K)
 * c  specific heat capacity, J/(kg·K)
 * alpha  mean linear thermal expansion 20–100 °C, 1/K
 *
 * Sources:
 *  - EN 1993-1-2:2005 §3.4.1 (carbon steel at 20 °C: λ = 54 − 3.33·10⁻²·θ → 53.3 W/(m·K),
 *    c = 425 + 0.773θ − 1.69·10⁻³θ² + 2.22·10⁻⁶θ³ → 440 J/(kg·K)); EN 1993-1-1 §3.2.6 (α = 12·10⁻⁶).
 *  - ASM Handbook Vol. 2 (1990), Properties of Wrought Aluminum Alloys: 6061-T6, 7075-T6.
 *  - ASM Handbook Vol. 1 (1990), carbon and low-alloy steels: AISI 1020, 1045, 4140.
 *  - Incropera, DeWitt, Bergman, Lavine, "Fundamentals of Heat and Mass Transfer", 7th ed.,
 *    Table A.1 (AISI 316 stainless; Ti-6Al-4V).
 *  - DuPont Delrin® 100 product data sheet (POM homopolymer).
 */

export interface ThermalProps {
  k: number;
  c: number;
  alpha: number;
  source: string;
}

export const THERMAL_PROPS: Record<string, ThermalProps> = {
  'al-6061-t6': { k: 167, c: 896, alpha: 23.6e-6, source: 'ASM Handbook Vol. 2, 6061-T6' },
  'al-7075-t6': { k: 130, c: 960, alpha: 23.4e-6, source: 'ASM Handbook Vol. 2, 7075-T6' },
  'steel-s355': { k: 53.3, c: 440, alpha: 12e-6, source: 'EN 1993-1-2 §3.4.1 (20 °C); EN 1993-1-1 §3.2.6' },
  'steel-4140': { k: 42.6, c: 473, alpha: 12.3e-6, source: 'ASM Handbook Vol. 1, AISI 4140' },
  'stainless-316l': { k: 13.4, c: 468, alpha: 16.0e-6, source: 'Incropera 7th ed. Table A.1 (AISI 316); ASM Vol. 1 (α)' },
  'titanium-gr5': { k: 7.1, c: 526, alpha: 8.6e-6, source: 'Incropera 7th ed. Table A.1 (Ti-6Al-4V); ASM (α)' },
  'pom-delrin': { k: 0.31, c: 1465, alpha: 110e-6, source: 'DuPont Delrin 100 data sheet' },
  'steel-1020': { k: 51.9, c: 486, alpha: 11.7e-6, source: 'ASM Handbook Vol. 1, AISI 1020' },
  'steel-1045': { k: 49.8, c: 486, alpha: 11.2e-6, source: 'ASM Handbook Vol. 1, AISI 1045' },
};

/** Thermal properties for a canonical id; falls back by family (aluminium / steel). */
export function thermalPropsFor(id: string): ThermalProps {
  if (THERMAL_PROPS[id]) return THERMAL_PROPS[id];
  if (/^al/.test(id)) return THERMAL_PROPS['al-6061-t6'];
  if (/stainless/.test(id)) return THERMAL_PROPS['stainless-316l'];
  return THERMAL_PROPS['steel-s355'];
}
