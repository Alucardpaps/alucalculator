/**
 * One normalised view of every taper pipe thread the tool offers (NPT, NPTF, BSPT/R-Rc), built
 * only from nptStandard.ts / bsptStandard.ts — the dynamic blocks, the calculator drawing and
 * the technical-drawing transfer all read dimensions through here (single source of truth).
 * Pure module. Tiers: dimensions Normative (ASME B1.20.1 / B1.20.3 / ISO 7-1); see those files.
 *
 * NPTF (ASME B1.20.3 Dryseal): the basic taper dimensions E0 / L1 / L2 / L4 equal those of
 * B1.20.1; only crest/root conditions differ (flank + crest interference, no sealant).
 */
import { NPT_STANDARD, NPT_BY_KEY, makeUpTaper, type MakeUpInput, type MakeUpResult } from './nptStandard';
import { BSPT_STANDARD, BSPT_BY_SIZE, BSPT_WRENCH_TURNS_HEURISTIC } from './bsptStandard';

export type TaperStd = 'npt' | 'nptf' | 'bspt';

export interface GaugePlaneSpec {
  id: 'E0' | 'E1' | 'E2';
  /** distance from the free (small) end */
  u: number;
  /** pitch Ø at that plane */
  pitchDia: number;
}

export interface TaperThreadSpec {
  std: TaperStd;
  size: string;
  /** callout, e.g. "1/2-14 NPT", "R 1/2" */
  designation: string;
  /** standard + edition line for notes / EngineMetadata */
  standardRef: string;
  tier: 'Normative' | 'Heuristic';
  pitch: number;
  tpi: number;
  /** radial thread height */
  h: number;
  /** pipe OD (NPT) or major Ø at the gauge plane (BSPT), mm */
  od: number;
  /** pitch Ø at the small end */
  e0: number;
  /** major Ø at the small end */
  dTipMajor: number;
  /** hand-tight engagement (NPT L1) / gauge length a (BSPT) */
  L1: number;
  /** effective thread (NPT L2) / useful thread l1 (BSPT) */
  L2: number;
  /** overall threaded length from the free end (NPT L4, BSPT l1) */
  Lt: number;
  /** wrench make-up turns (NPT L3/P, BSPT Heuristic 2.5) */
  wrenchTurns: number;
  /** tap drill for the female thread, mm (NPT table informative; BSPT: minor Ø at gauge plane) */
  tapDrill: number;
  planes: GaugePlaneSpec[];
}

export const TAPER_RATIO = 1 / 16;

export function taperThreadSpec(std: TaperStd, size: string): TaperThreadSpec | null {
  if (std === 'npt' || std === 'nptf') {
    const n = NPT_BY_KEY[`${size} NPT`];
    if (!n) return null;
    const tag = std === 'npt' ? 'NPT' : 'NPTF';
    return {
      std, size, designation: `${size}-${n.tpi} ${tag}`,
      standardRef: std === 'npt' ? 'ASME B1.20.1-2013' : 'ASME B1.20.3-1976 (R2013)',
      tier: 'Normative', pitch: n.pitch, tpi: n.tpi, h: n.h, od: n.od, e0: n.e0, dTipMajor: n.e0 + n.h,
      L1: n.L1, L2: n.L2, Lt: n.L4, wrenchTurns: n.wrenchTurns, tapDrill: n.tapDrill,
      planes: [{ id: 'E0', u: 0, pitchDia: n.e0 }, { id: 'E1', u: n.L1, pitchDia: n.e1 }, { id: 'E2', u: n.L2, pitchDia: n.e2 }],
    };
  }
  const b = BSPT_BY_SIZE[size];
  if (!b) return null;
  return {
    std, size, designation: `R ${size}`, standardRef: 'ISO 7-1:1994 / EN 10226-1', tier: 'Normative',
    pitch: b.pitch, tpi: b.tpi, h: b.h, od: b.majorGauge, e0: b.e0, dTipMajor: b.majorSmall,
    L1: b.a, L2: b.l1, Lt: b.l1, wrenchTurns: BSPT_WRENCH_TURNS_HEURISTIC, tapDrill: b.minorGauge,
    planes: [{ id: 'E0', u: 0, pitchDia: b.e0 }, { id: 'E1', u: b.a, pitchDia: b.pitchGauge }, { id: 'E2', u: b.l1, pitchDia: b.e1End }],
  };
}

/** Every (std, size) pair, for lookup lists. */
export function allTaperThreads(): TaperThreadSpec[] {
  const out: TaperThreadSpec[] = [];
  for (const n of NPT_STANDARD) { out.push(taperThreadSpec('npt', n.size)!); }
  for (const n of NPT_STANDARD) { out.push(taperThreadSpec('nptf', n.size)!); }
  for (const b of BSPT_STANDARD) { out.push(taperThreadSpec('bspt', b.size)!); }
  return out;
}

export function makeUpOf(s: TaperThreadSpec, inp: MakeUpInput): MakeUpResult {
  return makeUpTaper({ pitch: s.pitch, L1: s.L1, L2: s.L2, wrenchTurns: s.wrenchTurns }, inp);
}

/** Major / pitch / minor radius of the male cone at distance u from the free end. */
export const maleRadii = (s: TaperThreadSpec, u: number) => {
  const rMaj = s.dTipMajor / 2 + (u * TAPER_RATIO) / 2;
  return { major: rMaj, pitch: rMaj - s.h / 2, minor: rMaj - s.h };
};

/** Female cone radii at depth x from the port face when the male pitch Ø at the face is `ePort`. */
export const femaleRadii = (s: TaperThreadSpec, ePort: number, x: number) => {
  const rP = (ePort - x * TAPER_RATIO) / 2;
  return { major: rP + s.h / 2, pitch: rP, minor: rP - s.h / 2 };
};
