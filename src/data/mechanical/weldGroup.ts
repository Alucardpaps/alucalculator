/**
 * Fillet weld GROUP under an eccentric in-plane load (bracket welded to a column face).
 *
 * Scientific tier — elastic (vector) method, welds treated as lines of uniform throat a:
 *   direct shear      τ′  = F / (a·Lw)
 *   torsional shear   τ″ = M·r / J,  J = a·Ju,  Ju = Σ [L³/12 + L·r_c²]  (unit polar moment)
 *   resultant          τ  = |τ′ + τ″| at every weld end (the maximum lies at an end because
 *                      |τ| is convex along a straight weld).
 *   Shigley's Mechanical Engineering Design 10th ed. §9-5 and Table 9-1;
 *   O. W. Blodgett, Design of Welded Structures (Lincoln, 1966) §7.4 Table 5.
 *   The elastic method is conservative compared with the AISC instantaneous-centre method.
 *
 * Normative tier — resistance, EN 1993-1-8:2005 §4.5.3.3 (simplified method):
 *   Fw,Ed ≤ Fw,Rd = fvw,d·a,  fvw,d = fu / (√3·βw·γM2)   eqs. (4.3), (4.4); βw Table 4.1.
 *
 * Pure functions — no React / DOM. Units: N, mm, MPa.
 */
import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { betaWFromFy, filletThroatMm } from './en1993Weld';

export const WELD_GROUP_ENGINE_VERSION = '1.0.0';

/**
 * Layouts, b = horizontal width, d = vertical depth, origin at the bottom-left weld end.
 *  line   — one vertical weld (length d)
 *  two-v  — two vertical welds b apart          (Shigley Table 9-1 case 3)
 *  two-h  — two horizontal welds d apart        (case 2 rotated)
 *  l      — vertical + bottom horizontal         (case 4)
 *  c      — vertical + top and bottom horizontals, open to the right (case 5)
 *  box    — all round                            (case 6)
 */
export type WeldGroupShape = 'line' | 'two-v' | 'two-h' | 'l' | 'c' | 'box';
export const WELD_GROUP_SHAPES: WeldGroupShape[] = ['line', 'two-v', 'two-h', 'l', 'c', 'box'];

export interface WeldSegment { x1: number; y1: number; x2: number; y2: number }

export interface WeldGroupInput {
    shape: WeldGroupShape;
    b: number;        // mm
    d: number;        // mm
    z: number;        // fillet leg, mm (throat a = z/√2)
    P: number;        // vertical load, N (positive = downward)
    xP: number;       // horizontal position of the load line from the left weld (x = 0), mm
    H?: number;       // horizontal load through the centroid, N (positive = +x)
    fu: number;       // base metal ultimate strength, MPa
    fy: number;       // base metal yield (selects βw), MPa
    gammaM2?: number; // default 1.25 (EN 1993-1-8 Table 2.1)
}

export interface WeldGroupPoint { x: number; y: number; tauX: number; tauY: number; tau: number }

export interface WeldGroupResult {
    segments: WeldSegment[];
    Lw: number;         // total weld length, mm
    xc: number;         // centroid, mm
    yc: number;
    Ju: number;         // unit polar moment, mm³
    a: number;          // throat, mm
    Aw: number;         // throat area, mm²
    J: number;          // polar moment of the throat area, mm⁴
    M: number;          // moment about the centroid, N·mm (positive = counter-clockwise)
    tauDirect: number;  // |τ′|, MPa
    points: WeldGroupPoint[];
    critical: WeldGroupPoint;
    betaW: number;
    fvwd: number;       // MPa
    FwEd: number;       // force per unit length at the critical point, N/mm
    FwRd: number;       // N/mm
    utilisation: number;
    zRequired: number;  // leg that gives utilisation 1.0, mm
    valid: boolean;
}

export function weldGroupSegments(shape: WeldGroupShape, b: number, d: number): WeldSegment[] {
    const v0 = { x1: 0, y1: 0, x2: 0, y2: d };
    const vb = { x1: b, y1: 0, x2: b, y2: d };
    const h0 = { x1: 0, y1: 0, x2: b, y2: 0 };
    const hd = { x1: 0, y1: d, x2: b, y2: d };
    switch (shape) {
        case 'line': return [v0];
        case 'two-v': return [v0, vb];
        case 'two-h': return [h0, hd];
        case 'l': return [v0, h0];
        case 'c': return [v0, h0, hd];
        case 'box': return [v0, vb, h0, hd];
    }
}

const segLen = (s: WeldSegment) => Math.hypot(s.x2 - s.x1, s.y2 - s.y1);

/** Line properties: total length, centroid and unit polar moment about the centroid. */
export function weldGroupProperties(segments: WeldSegment[]) {
    let Lw = 0, sx = 0, sy = 0;
    for (const s of segments) {
        const L = segLen(s);
        Lw += L;
        sx += L * (s.x1 + s.x2) / 2;
        sy += L * (s.y1 + s.y2) / 2;
    }
    const xc = Lw > 0 ? sx / Lw : 0;
    const yc = Lw > 0 ? sy / Lw : 0;
    let Ju = 0;
    for (const s of segments) {
        const L = segLen(s);
        const cx = (s.x1 + s.x2) / 2 - xc;
        const cy = (s.y1 + s.y2) / 2 - yc;
        Ju += (L ** 3) / 12 + L * (cx * cx + cy * cy);
    }
    return { Lw, xc, yc, Ju };
}

export function computeWeldGroup(input: WeldGroupInput): WeldGroupResult {
    const b = Math.max(0, input.b);
    const d = Math.max(0, input.d);
    const segments = weldGroupSegments(input.shape, b, d).filter((s) => segLen(s) > 0);
    const { Lw, xc, yc, Ju } = weldGroupProperties(segments);
    const a = filletThroatMm(Math.max(0, input.z));
    const Aw = a * Lw;
    const J = a * Ju;
    const H = input.H ?? 0;
    const gammaM2 = input.gammaM2 ?? 1.25;

    // Load: P downward at x = xP (through no particular y), H along +x through the centroid.
    // Moment about the centroid (counter-clockwise positive): M = r × F = (xP − xc)·(−P).
    const M = -(input.xP - xc) * input.P;
    const tdx = Aw > 0 ? H / Aw : 0;
    const tdy = Aw > 0 ? -input.P / Aw : 0;

    const ends: { x: number; y: number }[] = [];
    for (const s of segments) {
        for (const p of [{ x: s.x1, y: s.y1 }, { x: s.x2, y: s.y2 }]) {
            if (!ends.some((q) => Math.abs(q.x - p.x) < 1e-9 && Math.abs(q.y - p.y) < 1e-9)) ends.push(p);
        }
    }
    const points: WeldGroupPoint[] = ends.map(({ x, y }) => {
        const rx = x - xc, ry = y - yc;
        // rotation ω × r for a CCW moment: (−ry, rx)
        const tauX = tdx + (J > 0 ? (-M * ry) / J : 0);
        const tauY = tdy + (J > 0 ? (M * rx) / J : 0);
        return { x, y, tauX, tauY, tau: Math.hypot(tauX, tauY) };
    });
    const critical = points.reduce((m, p) => (p.tau > m.tau ? p : m), points[0] ?? { x: 0, y: 0, tauX: 0, tauY: 0, tau: 0 });

    const betaW = betaWFromFy(input.fy);
    const fvwd = input.fu / (Math.sqrt(3) * betaW * gammaM2);
    const FwEd = critical.tau * a;
    const FwRd = fvwd * a;
    const utilisation = fvwd > 0 ? critical.tau / fvwd : Infinity;
    // τ ∝ 1/a for a fixed layout, so the leg for U = 1 scales linearly.
    const zRequired = Math.max(0, input.z) * utilisation;

    return {
        segments, Lw, xc, yc, Ju, a, Aw, J, M,
        tauDirect: Math.hypot(tdx, tdy),
        points, critical, betaW, fvwd, FwEd, FwRd, utilisation, zRequired,
        valid: Lw > 0 && a > 0 && Ju > 0,
    };
}

export function weldGroupMetadata(input: WeldGroupInput, r: WeldGroupResult, warnings: string[] = []): EngineMetadata {
    return buildEngineMetadata({
        moduleName: 'welding-weld-group',
        engineVersion: WELD_GROUP_ENGINE_VERSION,
        tier: 'Scientific',
        standardReference: "Shigley 10th ed. §9-5 / Table 9-1; Blodgett, Design of Welded Structures §7.4; resistance EN 1993-1-8:2005 §4.5.3.3 eqs. (4.3)-(4.4), Table 4.1",
        methodologyCitation: 'Elastic vector method for an eccentrically loaded fillet weld group, checked with the EN 1993-1-8 simplified method',
        assumptions: ['welds act as lines of equal throat a = z/√2', 'rigid connected parts, elastic stress distribution', 'in-plane load only (no out-of-plane bending)'],
        input: { ...input },
        result: { Lw: r.Lw, xc: r.xc, yc: r.yc, Ju: r.Ju, J: r.J, M: r.M, tauMax: r.critical.tau, fvwd: r.fvwd, utilisation: r.utilisation },
        warnings,
    });
}
