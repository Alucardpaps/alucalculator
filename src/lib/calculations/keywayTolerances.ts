/**
 * Parallel-key keyseat and key tolerances — DIN 6885-1 with ISO 286-2 limit deviations.
 *
 * Methodology — Normative Tier:
 *  - Keyway width fits (DIN 6885-1):
 *      tight  ("fester Sitz")      shaft P9 · hub P9
 *      normal ("leichter Sitz")    shaft N9 · hub JS9
 *      loose  ("Gleitsitz")        shaft H9 · hub D10
 *  - Key (DIN 6885-1): width b h9; height h h11 (h9 for square keys, b = h); length l h14.
 *  - Keyway depths t1 (shaft) and t2 (hub, with back clearance): one-sided plus tolerance
 *      +0.1 for keys 2×2 … 6×6, +0.2 for 8×7 … 32×18, +0.3 from 36×20 up.
 *    On a drawing the depth is dimensioned from the opposite side of the bore/shaft:
 *      d − t1 (deviation 0 / −tol) and d + t2 (deviation +tol / 0).
 *  - Limit deviations come from the table-driven ISO 286 engine (`@/lib/engine/iso286`),
 *    never from approximations.
 *
 * Pure module — no React, no DOM.
 */

import { holeDeviations, shaftDeviations } from '@/lib/engine/iso286';

export type KeywayFit = 'tight' | 'normal' | 'loose';

interface ToleranceClass { letter: string; grade: number }

/** DIN 6885-1 width fits for the shaft keyseat and the hub keyway. */
export const DIN6885_WIDTH_FITS: Record<KeywayFit, { shaft: ToleranceClass; hub: ToleranceClass }> = {
    tight: { shaft: { letter: 'P', grade: 9 }, hub: { letter: 'P', grade: 9 } },
    normal: { shaft: { letter: 'N', grade: 9 }, hub: { letter: 'JS', grade: 9 } },
    loose: { shaft: { letter: 'H', grade: 9 }, hub: { letter: 'D', grade: 10 } },
};

export const keywayFitCode = (c: ToleranceClass) => `${c.letter}${c.grade}`;

/** A toleranced size; deviations in mm. */
export interface ToleranceZone {
    nominal: number;
    /** ISO 286 class, e.g. "P9", "h11"; undefined for plain ± depth tolerances. */
    code?: string;
    upper: number;
    lower: number;
    /** false when ISO 286 does not define the class at this size. */
    supported: boolean;
}

/** Clearance (+) / interference (−) between a keyway width and the key width, mm. */
export interface KeyFit {
    maxClearance: number;
    minClearance: number;
    kind: 'clearance' | 'transition' | 'interference';
}

export interface KeywayToleranceResult {
    fit: KeywayFit;
    shaftSeatWidth: ToleranceZone;
    hubSeatWidth: ToleranceZone;
    keyWidth: ToleranceZone;
    keyHeight: ToleranceZone;
    keyLength: ToleranceZone | null;
    /** Shaft keyway depth t1 (+tol / 0). */
    t1: ToleranceZone;
    /** Hub keyway depth t2 (+tol / 0). */
    t2: ToleranceZone;
    /** Drawing dimension d − t1 (0 / −tol). */
    dMinusT1: ToleranceZone;
    /** Drawing dimension d + t2 (+tol / 0). */
    dPlusT2: ToleranceZone;
    shaftKeyFit: KeyFit;
    hubKeyFit: KeyFit;
}

const round4 = (v: number) => Math.round(v * 1e4) / 1e4;

function zone(nominal: number, c: ToleranceClass, hole: boolean): ToleranceZone {
    const dv = hole ? holeDeviations(nominal, c.letter, c.grade) : shaftDeviations(nominal, c.letter, c.grade);
    return {
        nominal,
        code: hole ? keywayFitCode(c) : `${c.letter.toLowerCase()}${c.grade}`,
        upper: round4(dv.upper / 1000),
        lower: round4(dv.lower / 1000),
        supported: dv.supported,
    };
}

/** One-sided depth tolerance for t1 / t2 (DIN 6885-1), chosen by key width. */
export function keywayDepthTolerance(b: number): number {
    if (b < 8) return 0.1;
    if (b < 36) return 0.2;
    return 0.3;
}

function keyFit(seat: ToleranceZone, key: ToleranceZone): KeyFit {
    const maxClearance = round4(seat.upper - key.lower);
    const minClearance = round4(seat.lower - key.upper);
    const kind = minClearance >= 0 ? 'clearance' : maxClearance <= 0 ? 'interference' : 'transition';
    return { maxClearance, minClearance, kind };
}

/** Accepts legacy names: 'free' was this codebase's name for the loose (sliding) fit. */
export function normalizeKeywayFit(fit: string | undefined): KeywayFit {
    if (fit === 'tight' || fit === 'loose') return fit;
    if (fit === 'free') return 'loose';
    return 'normal';
}

export function keywayTolerances(input: {
    d: number; b: number; h: number; t1: number; t2: number; keyLength?: number; fit?: string;
}): KeywayToleranceResult {
    const fit = normalizeKeywayFit(input.fit);
    const { d, b, h, t1, t2 } = input;
    const f = DIN6885_WIDTH_FITS[fit];
    const shaftSeatWidth = zone(b, f.shaft, true);
    const hubSeatWidth = zone(b, f.hub, true);
    const keyWidth = zone(b, { letter: 'h', grade: 9 }, false);
    const keyHeight = zone(h, { letter: 'h', grade: h === b ? 9 : 11 }, false);
    const keyLength = input.keyLength && input.keyLength > 0
        ? zone(input.keyLength, { letter: 'h', grade: 14 }, false)
        : null;
    const tol = keywayDepthTolerance(b);
    const depth = (nominal: number, upper: number, lower: number): ToleranceZone =>
        ({ nominal: round4(nominal), upper, lower, supported: true });
    return {
        fit,
        shaftSeatWidth,
        hubSeatWidth,
        keyWidth,
        keyHeight,
        keyLength,
        t1: depth(t1, tol, 0),
        t2: depth(t2, tol, 0),
        dMinusT1: depth(d - t1, 0, -tol),
        dPlusT2: depth(d + t2, tol, 0),
        shaftKeyFit: keyFit(shaftSeatWidth, keyWidth),
        hubKeyFit: keyFit(hubSeatWidth, keyWidth),
    };
}

/** Deviation as drawn: "+0.043", "0", "−0.061" (typographic minus). */
export function formatDeviation(mm: number): string {
    if (mm === 0) return '0';
    const s = Math.abs(mm).toFixed(4).replace(/0+$/, '').replace(/\.$/, '');
    return `${mm > 0 ? '+' : '−'}${s}`;
}

/** Stacked deviation pair for a drawing label: [upper, lower]. */
export const deviationPair = (z: ToleranceZone): [string, string] => [formatDeviation(z.upper), formatDeviation(z.lower)];

/** One-line text, e.g. "12 P9 (−0.018 / −0.061)". */
export function formatZone(z: ToleranceZone): string {
    return `${z.nominal}${z.code ? ` ${z.code}` : ''} (${formatDeviation(z.upper)} / ${formatDeviation(z.lower)})`;
}
