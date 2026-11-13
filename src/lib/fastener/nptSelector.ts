/**
 * "Best NPT for my pipe / shaft / port" — ranked candidates with the reason for each size.
 * Pure module (no React / DOM). Dimensions come from nptStandard.ts (ASME B1.20.1, Normative).
 *
 * Methodology tiers:
 *  - Size ↔ pipe OD match, major Ø at L4, tap drill, thread length: Normative geometry (B1.20.1).
 *  - Minimum wall rule (Barlow form of ASME B31.3 eq. 3a, t = P·D / (2(S·E + P·Y)), Y = 0.4,
 *    S = Re / 1.5): Normative for pipe, APPLIED HERE to a drilled boss or turned nipple =
 *    Heuristic. A fixed floor `minWallFloor` (default 1.5 mm) is a Heuristic machining rule,
 *    not a standard value. The UI labels both as Heuristic.
 */
import { NPT_STANDARD, type NptStandardSpec } from './nptStandard';

export type SelectorInput =
  | { kind: 'pipe'; od: number; tolerance?: number }
  | { kind: 'shaft'; stockDia: number; bore?: number }
  | { kind: 'port'; bossOd: number; minWall?: number };

export interface SelectorOptions {
  /** operating pressure, MPa (optional) */
  pressure?: number;
  /** yield strength of the part material, MPa (optional) */
  yieldStrength?: number;
  /** floor for the wall regardless of pressure, mm (Heuristic) */
  minWallFloor?: number;
}

export interface Candidate {
  spec: NptStandardSpec;
  /** true when this size is usable */
  ok: boolean;
  /** higher is better */
  score: number;
  /** why it was accepted or rejected (machine keys, translated by the UI) */
  reason: 'pipeMatch' | 'largestThatFits' | 'fits' | 'pipeMismatch' | 'stockTooSmall' | 'wallTooThin' | 'boreTooLarge';
  /** numbers behind the reason */
  detail: Record<string, number>;
  /** blank cone to turn before threading: Ø at the small end / at L4 (shaft) */
  blank?: { small: number; large: number };
  /** wall left at the critical section, mm */
  wall?: number;
  /** wall required, mm */
  wallRequired?: number;
}

/** Required wall for internal pressure, ASME B31.3 eq. 3a form (Heuristic when applied to a boss). */
export function requiredWall(outerDia: number, pressure: number, yieldStrength: number): number {
  const S = yieldStrength / 1.5;
  const E = 1;
  const Y = 0.4;
  return (pressure * outerDia) / (2 * (S * E + pressure * Y));
}

/** Largest major Ø of an external thread (at L4). */
export const maleMajorAtL4 = (s: NptStandardSpec) => s.e4 + s.h;
/** Smallest major Ø of an external thread (E0 plane). */
export const maleMajorAtE0 = (s: NptStandardSpec) => s.e0 + s.h;
/** Female major Ø at the face of a standard port. */
export const femaleMajorAtFace = (s: NptStandardSpec) => s.e1 + s.h;

function floorOf(o?: SelectorOptions) { return o?.minWallFloor ?? 1.5; }
function wallNeeded(outer: number, o?: SelectorOptions) {
  const base = floorOf(o);
  if (o?.pressure && o?.yieldStrength) return Math.max(base, requiredWall(outer, o.pressure, o.yieldStrength));
  return base;
}

export function selectNpt(input: SelectorInput, opts?: SelectorOptions): Candidate[] {
  const out: Candidate[] = [];
  for (const s of NPT_STANDARD) {
    if (input.kind === 'pipe') {
      const tol = input.tolerance ?? 0.5;
      const dev = Math.abs(s.od - input.od);
      const ok = dev <= tol;
      out.push({ spec: s, ok, score: -dev, reason: ok ? 'pipeMatch' : 'pipeMismatch', detail: { od: s.od, deviation: dev } });
    } else if (input.kind === 'shaft') {
      const major = maleMajorAtL4(s);
      // the cone must fit inside the stock with a minimal 0.2 mm cleanup allowance
      if (major + 0.2 > input.stockDia) {
        out.push({ spec: s, ok: false, score: -1e3 - major, reason: 'stockTooSmall', detail: { majorAtL4: major, stock: input.stockDia } });
        continue;
      }
      const minorSmall = s.e0 - s.h;
      const bore = input.bore ?? 0;
      const wall = (minorSmall - bore) / 2;
      const need = wallNeeded(minorSmall, opts);
      if (bore > 0 && wall < need) {
        out.push({ spec: s, ok: false, score: -500 - bore, reason: bore >= minorSmall ? 'boreTooLarge' : 'wallTooThin', detail: { minorSmall, bore }, wall, wallRequired: need });
        continue;
      }
      out.push({
        spec: s, ok: true, score: major, reason: 'fits', detail: { majorAtL4: major, stock: input.stockDia },
        blank: { small: maleMajorAtE0(s), large: major }, wall: bore > 0 ? wall : undefined, wallRequired: bore > 0 ? need : undefined,
      });
    } else {
      const portMajor = femaleMajorAtFace(s);
      const wall = (input.bossOd - portMajor) / 2;
      const need = input.minWall ?? wallNeeded(portMajor, opts);
      const ok = wall >= need;
      out.push({ spec: s, ok, score: ok ? portMajor : -1e3 - portMajor, reason: ok ? 'fits' : 'wallTooThin', detail: { portMajor, bossOd: input.bossOd }, wall, wallRequired: need });
    }
  }
  // best first: usable sizes by score (largest thread that fits, or closest pipe OD), rejected last
  const ranked = out.slice().sort((a, b) => Number(b.ok) - Number(a.ok) || b.score - a.score);
  const best = ranked.find((c) => c.ok);
  if (best && input.kind !== 'pipe') best.reason = 'largestThatFits';
  return ranked;
}
