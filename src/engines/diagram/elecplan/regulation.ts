/**
 * Regulatory values for dwelling electrical installations.
 *
 * Normative tier. Every value below was read from the published text, not from memory:
 *  - EİTY = Elektrik İç Tesisleri Yönetmeliği (RG 04.11.1984 / 18565, consolidated text,
 *    mevzuat.gov.tr Mevzuat No 10391). Clause letters refer to the "Bağlama aygıtları" block
 *    (between Madde 51 and 53) unless a Madde is given.
 *  - IEC 60364-4-41:2005 §411.3.3 — additional protection by 30 mA RCD for socket-outlets ≤ 32 A.
 *  - IEC 60364-7-701 — locations containing a bath or shower (RCD 30 mA for all circuits).
 *  - IEC 60364-7-722 — EV charging: dedicated circuit, every connecting point at rated current
 *    (diversity 1) unless load management, RCD type A + 6 mA DC detection or type B.
 *  - IEC 60364-4-43 §433.1 — Ib ≤ In ≤ Iz (I2 ≤ 1.45·Iz is met by IEC 60898 MCBs).
 *  - IEC 60898-1 — preferred rated currents of household MCBs.
 *
 * NOT available yet (asked from the user): EİTY Çizelge 13 / IEC 60364-5-52 Annex B current-
 * carrying capacities Iz. Until they are given, the In ≤ Iz check reports "needs data".
 */

export const EITY_REF = 'Elektrik İç Tesisleri Yönetmeliği (RG 04.11.1984/18565, consolidated)';

/** EİTY viii — minimum socket-outlets in dwellings. */
export const EITY_MIN_SOCKETS = {
  /** living rooms larger than 20 m² */
  livingOver20m2: 2,
  kitchen: 2,
  room: 1,
  bathroom: 1,
  livingAreaThresholdM2: 20,
} as const;

/** EİTY viii — washing machine, dishwasher and one more appliance on separate circuits (3). */
export const EITY_DEDICATED_CIRCUITS = 3;

/** EİTY ii — socket-outlets not rated below 16 A. */
export const EITY_SOCKET_MIN_RATING_A = 16;

/** EİTY ix / x — minimum copper cross-sections (mm²). */
export const EITY_MIN_CSA = {
  lightingPoint: 1.5,
  lightingCircuit: 2.5,
  socketPoint: 2.5,
  socketCircuit: 2.5,
} as const;

/** EİTY x — breaking capacity of socket-circuit MCBs (kA); riser MCBs ≥ 10 kA. */
export const EITY_MCB_ICU_SOCKET_KA = 3;
export const EITY_MCB_ICU_RISER_KA = 10;

/** EİTY xi — lighting load where no lighting calculation is made (W/m²); ≥ 2 lighting circuits per dwelling. */
export const EITY_LIGHTING_W_PER_M2 = 12;
export const EITY_MIN_LIGHTING_CIRCUITS = 2;

/** EİTY xii — load per single-phase socket-outlet (W), dedicated-circuit outlets excluded. */
export const EITY_SOCKET_W = 300;

/** EİTY Madde 57 a.2 — dwelling demand factor: 60 % of the first 8 kW, 40 % of the rest; ≥ 3 kW. */
export const EITY_DEMAND = { firstKw: 8, firstFactor: 0.6, restFactor: 0.4, minKw: 3 } as const;

/** EİTY Madde 57 — voltage drop from the building connection box to the consumer (%). */
export const EITY_DU_LIMIT_PCT = { lightingSocket: 1.5, motor: 3 } as const;

/** EİTY bathroom rules (Şekil 21): protection zone height / distance, switches outside the bathroom. */
export const EITY_BATH_ZONE = { heightM: 2.25, distanceM: 0.6 } as const;

/** IEC 60364-4-41 §411.3.3 / IEC 60364-7-701 additional protection. */
export const RCD_ADDITIONAL_MA = 30;

/** IEC 60898-1 preferred rated currents (A). */
export const MCB_SERIES_A = [6, 10, 13, 16, 20, 25, 32, 40, 50, 63] as const;
/** common RCCB rated currents (A) (IEC 61008-1 preferred values). */
export const RCCB_SERIES_A = [16, 25, 40, 63, 80, 100] as const;
/** IEC 60228 nominal cross-sections used in dwellings (mm²). */
export const CSA_SERIES = [1.5, 2.5, 4, 6, 10, 16, 25] as const;

export function nextRating(series: readonly number[], atLeast: number): number | null {
  for (const v of series) if (v >= atLeast - 1e-9) return v;
  return null;
}

/** EİTY Madde 57 a.2 dwelling demand (kW) from installed power (kW). */
export function dwellingDemandKw(installedKw: number): number {
  const { firstKw, firstFactor, restFactor, minKw } = EITY_DEMAND;
  const d = firstFactor * Math.min(installedKw, firstKw) + restFactor * Math.max(installedKw - firstKw, 0);
  return Math.max(d, minKw);
}
