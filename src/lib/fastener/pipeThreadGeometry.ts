/**
 * Cone geometry shared by the lathe drawing, the dynamic blocks and the tests.
 * Pure: no React / DOM. Taper threads (NPT, NPTF, BSPT, R/Rc) are true cones over the whole
 * thread: radius grows linearly with the distance from the free (small) end, slope = taper / 2
 * per side (1:16 on diameter = 1:32 per side, half-angle atan(1/32) = 1°47′24″).
 * Methodology tier: Normative for the slope (ASME B1.20.1 / ISO 7-1); the vanish run-out is
 * drawn as the plain extension of the cone (Heuristic).
 */

export interface ConeInput {
  /** major Ø at the small (free) end */
  dTip: number;
  /** radial thread height (0.8 P NPT, 0.640327 P Whitworth) */
  h: number;
  /** taper on diameter (1/16) or 0 for parallel threads */
  taper: number;
}

export interface Cone {
  /** major radius at distance u from the free end */
  rMajor: (u: number) => number;
  /** pitch radius (mid-height of the flank) */
  rPitch: (u: number) => number;
  rMinor: (u: number) => number;
  /** radial slope per side (taper / 2) */
  slope: number;
  halfAngleDeg: number;
  includedAngleDeg: number;
}

export function coneOf(c: ConeInput): Cone {
  const slope = c.taper / 2;
  const half = (Math.atan(slope) * 180) / Math.PI;
  const rMajor = (u: number) => c.dTip / 2 + slope * u;
  return {
    rMajor,
    rPitch: (u) => rMajor(u) - c.h / 2,
    rMinor: (u) => rMajor(u) - c.h,
    slope,
    halfAngleDeg: half,
    includedAngleDeg: 2 * half,
  };
}

/** One gauge plane of a taper thread, at distance u from the free end. */
export interface GaugePlane {
  id: 'E0' | 'E1' | 'E2' | 'E4' | 'HT' | 'WT';
  u: number;
  /** pitch Ø at that plane */
  pitchDia: number;
}

/** Gauge planes for a male taper thread whose small-end pitch Ø is `e0`. */
export function gaugePlanes(e0: number, taper: number, planes: Array<{ id: GaugePlane['id']; u: number }>): GaugePlane[] {
  return planes.map((p) => ({ id: p.id, u: p.u, pitchDia: e0 + p.u * taper }));
}
