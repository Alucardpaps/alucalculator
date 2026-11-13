/**
 * ASME B1.20.1 (NPT) basic dimensions — single source of truth for the thread calculator,
 * the lathe drawing, the size selector and the dynamic blocks.
 *
 * Methodology tier: NORMATIVE — ASME B1.20.1-2013 Table 2 (dimensions of taper pipe threads).
 * Pure module: no React, no DOM.
 *
 * Source columns (inches, as printed): D (pipe OD), n (TPI), E0, L1 (hand-tight engagement),
 * L2 (effective thread), L4 (overall external thread). Everything else is derived by the
 * standard's own relations so that a typo shows up in the consistency tests:
 *   P  = 1/n                       h = 0.8 P (thread height, 60° form, 0.033 P flats)
 *   E1 = E0 + L1/16                E2 = E0 + L2/16            (taper 1:16 on diameter)
 *   V  = L4 − L2  (= 3.47 P)       L3 = wrench make-up: 3 P for NPS ≤ 2, 2 P for NPS ≥ 2½
 * Tap-drill sizes are the Machinery's Handbook drill series (informative, Heuristic tier).
 */

export const INCH = 25.4;
/** taper on diameter, 1:16 */
export const NPT_TAPER_ON_DIAMETER = 1 / 16;
/** radial slope per side, 1:32 */
export const NPT_SLOPE_PER_SIDE = 1 / 32;
/** half-angle to the axis, rad (atan 1/32 = 1°47′24″) */
export const NPT_HALF_ANGLE = Math.atan(NPT_SLOPE_PER_SIDE);
export const NPT_HALF_ANGLE_DEG = (NPT_HALF_ANGLE * 180) / Math.PI;
/** included angle, deg (3°34′47″) */
export const NPT_INCLUDED_ANGLE_DEG = 2 * NPT_HALF_ANGLE_DEG;

/** deg → "d°m′s″" */
export function formatDms(deg: number): string {
  const total = Math.round(Math.abs(deg) * 3600);
  const d = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return `${d}°${String(m).padStart(2, '0')}′${String(s).padStart(2, '0')}″`;
}

interface NptRow {
  size: string;
  /** pipe OD, in */
  D: number;
  tpi: number;
  E0: number;
  L1: number;
  L2: number;
  L4: number;
  /** wrench make-up threads (L3 / P) */
  L3turns: number;
  /** tap drill, mm (informative) */
  tap: number;
}

const ROWS: NptRow[] = [
  { size: '1/16', D: 0.3125, tpi: 27, E0: 0.27118, L1: 0.160, L2: 0.2611, L4: 0.3896, L3turns: 3, tap: 6.147 },
  { size: '1/8', D: 0.405, tpi: 27, E0: 0.36351, L1: 0.1615, L2: 0.2639, L4: 0.3924, L3turns: 3, tap: 8.611 },
  { size: '1/4', D: 0.540, tpi: 18, E0: 0.47739, L1: 0.2278, L2: 0.4018, L4: 0.5946, L3turns: 3, tap: 11.113 },
  { size: '3/8', D: 0.675, tpi: 18, E0: 0.61201, L1: 0.240, L2: 0.4078, L4: 0.6006, L3turns: 3, tap: 14.684 },
  { size: '1/2', D: 0.840, tpi: 14, E0: 0.75843, L1: 0.320, L2: 0.5337, L4: 0.7815, L3turns: 3, tap: 18.256 },
  { size: '3/4', D: 1.050, tpi: 14, E0: 0.96768, L1: 0.339, L2: 0.5457, L4: 0.7935, L3turns: 3, tap: 23.416 },
  { size: '1', D: 1.315, tpi: 11.5, E0: 1.21363, L1: 0.400, L2: 0.6828, L4: 0.9845, L3turns: 3, tap: 29.370 },
  { size: '1-1/4', D: 1.660, tpi: 11.5, E0: 1.55713, L1: 0.420, L2: 0.7068, L4: 1.0085, L3turns: 3, tap: 38.100 },
  { size: '1-1/2', D: 1.900, tpi: 11.5, E0: 1.79609, L1: 0.420, L2: 0.7235, L4: 1.0252, L3turns: 3, tap: 44.054 },
  { size: '2', D: 2.375, tpi: 11.5, E0: 2.26902, L1: 0.436, L2: 0.7565, L4: 1.0582, L3turns: 3, tap: 56.356 },
  { size: '2-1/2', D: 2.875, tpi: 8, E0: 2.71953, L1: 0.682, L2: 1.1375, L4: 1.5712, L3turns: 2, tap: 66.675 },
  { size: '3', D: 3.500, tpi: 8, E0: 3.34062, L1: 0.766, L2: 1.2000, L4: 1.6337, L3turns: 2, tap: 82.550 },
  { size: '3-1/2', D: 4.000, tpi: 8, E0: 3.83750, L1: 0.821, L2: 1.2500, L4: 1.6837, L3turns: 2, tap: 95.250 },
  { size: '4', D: 4.500, tpi: 8, E0: 4.33438, L1: 0.844, L2: 1.3000, L4: 1.7337, L3turns: 2, tap: 107.950 },
  { size: '5', D: 5.563, tpi: 8, E0: 5.39073, L1: 0.937, L2: 1.4063, L4: 1.8400, L3turns: 2, tap: 134.938 },
  { size: '6', D: 6.625, tpi: 8, E0: 6.44609, L1: 0.958, L2: 1.5125, L4: 1.9462, L3turns: 2, tap: 161.925 },
  { size: '8', D: 8.625, tpi: 8, E0: 8.43359, L1: 1.063, L2: 1.7125, L4: 2.1462, L3turns: 2, tap: 211.138 },
];

/** NPT spec in millimetres (field names match the legacy `NptSpec` of pipeThreadStations). */
export interface NptStandardSpec {
  size: string;
  key: string;
  tpi: number;
  pitch: number;
  /** pipe OD D */
  od: number;
  /** pitch Ø at the small end of the external thread */
  e0: number;
  /** pitch Ø at the hand-tight plane (and at the face of a standard port) */
  e1: number;
  /** pitch Ø at the end of the effective thread */
  e2: number;
  /** pitch Ø at the end of the overall thread (vanish) */
  e4: number;
  /** hand-tight engagement */
  L1: number;
  /** effective thread length */
  L2: number;
  /** wrench make-up length for the internal thread */
  L3: number;
  /** vanish thread length */
  V: number;
  /** overall external thread length */
  L4: number;
  /** thread height, radial, 0.8 P */
  h: number;
  tapDrill: number;
  /** L1 / P */
  handTurns: number;
  /** L3 / P */
  wrenchTurns: number;
}

const mm = (inch: number) => inch * INCH;

function toSpec(r: NptRow): NptStandardSpec {
  const pitch = INCH / r.tpi;
  const e0 = mm(r.E0);
  const L1 = mm(r.L1), L2 = mm(r.L2), L4 = mm(r.L4);
  return {
    size: r.size,
    key: `${r.size} NPT`,
    tpi: r.tpi,
    pitch,
    od: mm(r.D),
    e0,
    e1: e0 + L1 * NPT_TAPER_ON_DIAMETER,
    e2: e0 + L2 * NPT_TAPER_ON_DIAMETER,
    e4: e0 + L4 * NPT_TAPER_ON_DIAMETER,
    L1, L2,
    L3: r.L3turns * pitch,
    V: L4 - L2,
    L4,
    h: 0.8 * pitch,
    tapDrill: r.tap,
    handTurns: Math.round((L1 / pitch) * 10) / 10,
    wrenchTurns: r.L3turns,
  };
}

export const NPT_STANDARD: readonly NptStandardSpec[] = ROWS.map(toSpec);
export const NPT_BY_KEY: Record<string, NptStandardSpec> = Object.fromEntries(NPT_STANDARD.map((s) => [s.key, s]));

/** "1/2", "1/2 NPT", "NPT 1/2", "1-1/2 NPTF" → spec, or null. */
export function findNpt(size: string): NptStandardSpec | null {
  const m = size.replace(/NPTF?|NPT/gi, '').replace(/\s+/g, ' ').trim();
  const hit = NPT_STANDARD.find((s) => s.size === m.replace(/\s/g, '-'));
  return hit ?? null;
}

// ───────────────────────────── cone geometry ─────────────────────────────

/** External thread: pitch Ø at distance x from the small end (x = 0 at E0 plane). */
export const maleE = (s: NptStandardSpec, x: number) => s.e0 + x * NPT_TAPER_ON_DIAMETER;
/** Internal thread: pitch Ø at depth x from the port face (E1 at the face of a standard port). */
export const femaleE = (s: NptStandardSpec, x: number) => s.e1 - x * NPT_TAPER_ON_DIAMETER;

// ───────────────────────────── make-up ─────────────────────────────

export interface MakeUpInput {
  /** turns past the hand-tight position (negative = loose) */
  turnsPastHandTight: number;
  /** deviation of the hand-tight plane from L1, in turns (standard tolerance ±1 turn) */
  handTightOffsetTurns?: number;
}

export interface MakeUpResult {
  /** engagement of the male thread in the port, from the pipe end to the port face */
  engagement: number;
  /** axial advance past hand-tight */
  advance: number;
  /** diametral interference of pitch diameters at the port face */
  interference: number;
  /** effective thread (L2) still outside the port, ≥ 0 */
  remainingEffective: number;
  /** distance of the pipe end from the port face (= engagement; pipe end is inside the port) */
  pipeEndDepth: number;
  /** wrench make-up turns allowed by the standard (L3 / P) */
  standardWrenchTurns: number;
  warnings: MakeUpWarning[];
}

export type MakeUpWarning = 'loose' | 'handTightOutOfTolerance' | 'beyondWrenchMakeUp' | 'beyondEffectiveThread';

/**
 * Hand-tight → wrench make-up arithmetic (ASME B1.20.1 §3: L1 hand-tight engagement ± 1 turn,
 * L3 wrench make-up = 3 threads for NPS ≤ 2, 2 threads above). Interference follows from the
 * 1:16 cone: every axial advance `a` raises the male pitch diameter at the port face by a/16.
 * Warning thresholds: hand-tight offset beyond ±1 turn, advance beyond L3 + 1 turn
 * (Heuristic — the standard defines L3 as the nominal wrench make-up, not a hard limit).
 */
/** Minimal taper-thread data the make-up arithmetic needs (NPT, NPTF, BSPT share it). */
export interface TaperMakeUpSpec { pitch: number; L1: number; L2: number; wrenchTurns: number }

export function makeUpTaper(s: TaperMakeUpSpec, inp: MakeUpInput): MakeUpResult {
  const off = inp.handTightOffsetTurns ?? 0;
  const advance = inp.turnsPastHandTight * s.pitch;
  const engagement = s.L1 + off * s.pitch + advance;
  const warnings: MakeUpWarning[] = [];
  if (inp.turnsPastHandTight < -0.25) warnings.push('loose');
  if (Math.abs(off) > 1 + 1e-9) warnings.push('handTightOutOfTolerance');
  if (inp.turnsPastHandTight > s.wrenchTurns + 1 + 1e-9) warnings.push('beyondWrenchMakeUp');
  // L1 + L3 ≈ L2 by construction of the table; allow a quarter pitch of rounding before warning
  if (engagement > s.L2 + 0.25 * s.pitch) warnings.push('beyondEffectiveThread');
  return {
    engagement,
    advance,
    interference: (off * s.pitch + advance) * NPT_TAPER_ON_DIAMETER,
    remainingEffective: Math.max(0, s.L2 - engagement),
    pipeEndDepth: engagement,
    standardWrenchTurns: s.wrenchTurns,
    warnings,
  };
}

export const makeUp = (s: NptStandardSpec, inp: MakeUpInput): MakeUpResult => makeUpTaper(s, inp);
