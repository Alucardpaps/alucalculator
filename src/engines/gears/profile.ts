/**
 * AluCAD OS — Tooth profile assembly (pure math, no React / DOM).
 *
 * Turns a tooth half-angle function a(R) (angle from the tooth centre line to the flank at
 * radius R) into an adaptively sampled half flank, applies optional tip rounding / chamfer,
 * and assembles the closed outline of all z teeth. Sampling is adaptive on chord error, so
 * the polyline never deviates from the generated curve by more than `tol` (mm).
 *
 * Methodology (Heuristic tier, verified by src/tests/gear-exact-kernel.test.ts): recursive
 * chord-deviation subdivision; tip rounding = circle tangent to the tip circle and the flank.
 */

import type { Pt } from './envelope';

const TAU = Math.PI * 2;

/** Point in tooth-local frame: tooth centred on +Y, the flank sampled here lies at x >= 0. */
function localPoint(R: number, a: number): Pt {
    return { x: R * Math.sin(a), y: R * Math.cos(a) };
}

function distToSegment(p: Pt, a: Pt, b: Pt): { d: number; q: Pt; t: number } {
    const vx = b.x - a.x;
    const vy = b.y - a.y;
    const l2 = vx * vx + vy * vy;
    let t = l2 > 0 ? ((p.x - a.x) * vx + (p.y - a.y) * vy) / l2 : 0;
    t = Math.max(0, Math.min(1, t));
    const q = { x: a.x + t * vx, y: a.y + t * vy };
    return { d: Math.hypot(p.x - q.x, p.y - q.y), q, t };
}

/**
 * Adaptive half flank from `Rroot` to `Rtip` (Rroot > Rtip for internal teeth).
 * Returns tooth-local points ordered root → tip.
 */
export function sampleHalfFlank(halfAngle: (R: number) => number, Rroot: number, Rtip: number, tol: number): Pt[] {
    const eps = Math.abs(Rtip - Rroot) * 1e-6;
    const r0 = Rroot + Math.sign(Rtip - Rroot) * eps;
    const r1 = Rtip - Math.sign(Rtip - Rroot) * eps;
    const at = (R: number): Pt => localPoint(R, halfAngle(R));
    const out: Pt[] = [at(r0)];
    const rec = (Ra: number, Pa: Pt, Rb: number, Pb: Pt, depth: number) => {
        const Rm = 0.5 * (Ra + Rb);
        const Pm = at(Rm);
        const { d } = distToSegment(Pm, Pa, Pb);
        // Also guard against curves that bulge between the quarter points.
        const Pq1 = at(0.5 * (Ra + Rm));
        const Pq2 = at(0.5 * (Rm + Rb));
        const d1 = distToSegment(Pq1, Pa, Pm).d;
        const d2 = distToSegment(Pq2, Pm, Pb).d;
        if (depth < 22 && (d > tol || d1 > tol || d2 > tol)) {
            rec(Ra, Pa, Rm, Pm, depth + 1);
            rec(Rm, Pm, Rb, Pb, depth + 1);
        } else {
            out.push(Pb);
        }
    };
    // Seed with a few uniform intervals so features are not skipped.
    const seeds = 8;
    let Rprev = r0;
    let Pprev = out[0];
    for (let i = 1; i <= seeds; i++) {
        const R = r0 + ((r1 - r0) * i) / seeds;
        const P = at(R);
        rec(Rprev, Pprev, R, P, 0);
        Rprev = R;
        Pprev = P;
    }
    return out;
}

/** Finds the radius where the half-angle drops to zero (pointed tooth), by bisection. */
export function findPointedRadius(halfAngle: (R: number) => number, Rroot: number, Rtip: number): number | null {
    if (halfAngle(Rtip) > 0) return null;
    let lo = Rroot + (Rtip - Rroot) * 1e-6;
    let hi = Rtip;
    if (halfAngle(lo) <= 0) return null;
    for (let i = 0; i < 80; i++) {
        const mid = 0.5 * (lo + hi);
        if (halfAngle(mid) > 0) lo = mid;
        else hi = mid;
    }
    return lo;
}

function minDistToPolyline(p: Pt, pts: Pt[]): { d: number; q: Pt; idx: number } {
    let best = { d: Number.POSITIVE_INFINITY, q: pts[0], idx: 0 };
    for (let i = 0; i + 1 < pts.length; i++) {
        const r = distToSegment(p, pts[i], pts[i + 1]);
        if (r.d < best.d) best = { d: r.d, q: r.q, idx: i };
    }
    return best;
}

/**
 * Rounds the tooth tip with radius `rho`: circle tangent to the tip circle (radius Rtip) and
 * to the flank. Returns a new half profile (root → tip) whose last point lies on the tip circle.
 * `internal` — tip circle is the inner circle (internal gear / tooth points to the axis).
 */
export function roundTip(half: Pt[], Rtip: number, rho: number, internal: boolean, tol: number): Pt[] {
    if (!(rho > 0) || half.length < 3) return half;
    const Rc = internal ? Rtip + rho : Rtip - rho;
    const aTip = Math.atan2(half[half.length - 1].x, half[half.length - 1].y);
    const f = (g: number) => minDistToPolyline(localPoint(Rc, g), half).d - rho;
    let lo = 0;
    let hi = aTip;
    if (f(lo) < 0) return half; // tooth thinner than 2·rho: leave sharp, caller warns
    if (f(hi) > 0) return half;
    for (let i = 0; i < 70; i++) {
        const mid = 0.5 * (lo + hi);
        if (f(mid) > 0) lo = mid;
        else hi = mid;
    }
    const g = lo;
    const C = localPoint(Rc, g);
    const { q, idx } = minDistToPolyline(C, half);
    const kept = half.slice(0, idx + 1);
    kept.push(q);
    // Arc from tangent point q to the tip-circle tangent point T (on the ray through C).
    const T = localPoint(Rtip, g);
    const a0 = Math.atan2(q.y - C.y, q.x - C.x);
    let a1 = Math.atan2(T.y - C.y, T.x - C.x);
    let da = a1 - a0;
    while (da > Math.PI) da -= TAU;
    while (da < -Math.PI) da += TAU;
    a1 = a0 + da;
    const step = 2 * Math.acos(Math.max(-1, 1 - tol / rho));
    const n = Math.max(3, Math.ceil(Math.abs(da) / Math.max(step, 1e-4)));
    for (let i = 1; i <= n; i++) {
        const t = a0 + ((a1 - a0) * i) / n;
        kept.push({ x: C.x + rho * Math.cos(t), y: C.y + rho * Math.sin(t) });
    }
    return kept;
}

/**
 * Tip chamfer: straight cut from the flank point at radius Rtip ∓ c to the tip circle,
 * offset c along the tip circle (≈45° chamfer of radial size c).
 */
export function chamferTip(half: Pt[], halfAngle: (R: number) => number, Rtip: number, c: number, internal: boolean): Pt[] {
    if (!(c > 0) || half.length < 3) return half;
    const Ra = internal ? Rtip + c : Rtip - c;
    const kept = half.filter((p) => {
        const R = Math.hypot(p.x, p.y);
        return internal ? R >= Ra : R <= Ra;
    });
    kept.push(localPoint(Ra, halfAngle(Ra)));
    const aTip = Math.atan2(half[half.length - 1].x, half[half.length - 1].y);
    const aB = Math.max(0, aTip - c / Rtip);
    kept.push(localPoint(Rtip, aB));
    return kept;
}

export interface LoopOptions {
    z: number;
    /** Chord tolerance for root/tip arcs (mm). */
    tol: number;
    /** Rotation of tooth 0 from the +Y axis, radians (CCW). */
    rotation?: number;
    center?: Pt;
}

/**
 * Assembles the closed outline (CCW) of z teeth from a half profile (root → tip, x >= 0).
 * Tooth 0 is centred on +Y (rotated by `rotation`). Works for internal teeth too
 * (then the outline is the inner boundary of the ring).
 */
export function assembleLoop(half: Pt[], opts: LoopOptions): Pt[] {
    const { z, tol } = opts;
    const rot = opts.rotation ?? 0;
    const cx = opts.center?.x ?? 0;
    const cy = opts.center?.y ?? 0;
    const polar = half.map((p) => ({ R: Math.hypot(p.x, p.y), a: Math.atan2(p.x, p.y) }));
    const root = polar[0];
    const tip = polar[polar.length - 1];
    const pitchAng = TAU / z;
    const out: Pt[] = [];
    const push = (R: number, th: number) => out.push({ x: cx + R * Math.cos(th), y: cy + R * Math.sin(th) });
    const arc = (R: number, t0: number, t1: number, includeEnd: boolean) => {
        const step = 2 * Math.acos(Math.max(-1, 1 - tol / Math.max(R, 1e-9)));
        const n = Math.max(1, Math.ceil(Math.abs(t1 - t0) / Math.max(step, 1e-5)));
        for (let i = 1; i < (includeEnd ? n + 1 : n); i++) push(R, t0 + ((t1 - t0) * i) / n);
    };
    for (let k = 0; k < z; k++) {
        const th = Math.PI / 2 + rot + k * pitchAng;
        for (const p of polar) push(p.R, th - p.a);
        arc(tip.R, th - tip.a, th + tip.a, false);
        for (let i = polar.length - 1; i >= 0; i--) push(polar[i].R, th + polar[i].a);
        arc(root.R, th + root.a, th + pitchAng - root.a, false);
    }
    return dedupe(out, 1e-9);
}

export function dedupe(pts: Pt[], eps: number): Pt[] {
    const out: Pt[] = [];
    for (const p of pts) {
        const q = out[out.length - 1];
        if (!q || Math.hypot(p.x - q.x, p.y - q.y) > eps) out.push(p);
    }
    if (out.length > 1) {
        const a = out[0];
        const b = out[out.length - 1];
        if (Math.hypot(a.x - b.x, a.y - b.y) <= eps) out.pop();
    }
    return out;
}

/** Closed circle polyline (CCW) with chord error <= tol. */
export function circleLoop(c: Pt, R: number, tol: number, minSegments = 24): Pt[] {
    const step = 2 * Math.acos(Math.max(-1, 1 - tol / Math.max(R, 1e-9)));
    const n = Math.max(minSegments, Math.ceil(TAU / Math.max(step, 1e-4)));
    const out: Pt[] = [];
    for (let i = 0; i < n; i++) {
        const t = (TAU * i) / n;
        out.push({ x: c.x + R * Math.cos(t), y: c.y + R * Math.sin(t) });
    }
    return out;
}

/** Signed area (positive = CCW). */
export function signedArea(pts: Pt[]): number {
    let a = 0;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        const q = pts[(i + 1) % pts.length];
        a += p.x * q.y - q.x * p.y;
    }
    return a / 2;
}

/** True when any two non-adjacent edges of the closed polyline cross (grid-accelerated). */
export function hasSelfIntersection(pts: Pt[]): boolean {
    const n = pts.length;
    if (n < 4) return false;
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    for (const p of pts) {
        minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
        minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    const cells = Math.max(8, Math.ceil(Math.sqrt(n)));
    const cw = (maxX - minX) / cells || 1;
    const ch = (maxY - minY) / cells || 1;
    const grid = new Map<number, number[]>();
    for (let i = 0; i < n; i++) {
        const a = pts[i];
        const b = pts[(i + 1) % n];
        const x0 = Math.floor((Math.min(a.x, b.x) - minX) / cw);
        const x1 = Math.floor((Math.max(a.x, b.x) - minX) / cw);
        const y0 = Math.floor((Math.min(a.y, b.y) - minY) / ch);
        const y1 = Math.floor((Math.max(a.y, b.y) - minY) / ch);
        for (let gx = x0; gx <= x1; gx++) for (let gy = y0; gy <= y1; gy++) {
            const key = gx * 100003 + gy;
            let list = grid.get(key);
            if (!list) { list = []; grid.set(key, list); }
            list.push(i);
        }
    }
    const cross = (p: Pt, q: Pt, r: Pt) => (q.x - p.x) * (r.y - p.y) - (q.y - p.y) * (r.x - p.x);
    for (const list of grid.values()) {
        for (let u = 0; u < list.length; u++) for (let v = u + 1; v < list.length; v++) {
            const i = list[u];
            const j = list[v];
            if (Math.abs(i - j) <= 1 || (i === 0 && j === n - 1) || (j === 0 && i === n - 1)) continue;
            const a = pts[i], b = pts[(i + 1) % n], c = pts[j], d = pts[(j + 1) % n];
            const d1 = cross(c, d, a), d2 = cross(c, d, b), d3 = cross(a, b, c), d4 = cross(a, b, d);
            if (((d1 > 0 && d2 < 0) || (d1 < 0 && d2 > 0)) && ((d3 > 0 && d4 < 0) || (d3 < 0 && d4 > 0))) return true;
        }
    }
    return false;
}

/** Point-in-polygon (even-odd). */
export function pointInPolygon(p: Pt, poly: Pt[]): boolean {
    let inside = false;
    for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
        const a = poly[i];
        const b = poly[j];
        if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
    }
    return inside;
}
