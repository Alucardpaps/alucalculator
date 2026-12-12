/**
 * Timing belt ↔ pulley mesh geometry for 2D drive drawings.
 *
 * Pure math (no React / DOM). Produces belt and pulley outlines in which every
 * belt tooth sits centred in a pulley groove over the wrap arc and runs on
 * straight across the free spans with the same pitch.
 *
 * METHODOLOGY (AGENTS.md §6)
 * - Normative Tier — pitch geometry:
 *     dp = z · p / π                     (ISO 5294 §4, ISO 13050 §5)
 *     Do = dp − 2u   (2u = PLD, pitch line differential)
 *   Belt tooth dimensions (p, 2β, s, ht, hs, rr, ra) and 2u for the inch
 *   trapezoidal series MXL…XXH: ISO 5296 (belts) / ISO 5294 (pulleys).
 *   Metric trapezoidal T / AT: DIN 7721-1/-2 (T) and manufacturer AT tables.
 * - Scientific Tier — curvilinear profiles: tooth height ht, belt height hs and
 *   2u for HTD 3M/5M/8M/14M from the Gates HTD drive design manual (ISO 13050
 *   type H), STD S-series from ISO 13050 type S manufacturer tables, GT2 from the
 *   Gates PowerGrip GT2 profile data.
 * - Heuristic Tier — the curvilinear flank is drawn as a semicircular tip of
 *   width w on short parallel flanks (w ≈ 0.66·p), and the pulley groove is the
 *   belt tooth plus a small drawing clearance. This is a drawing-grade outline,
 *   NOT a hob/cutter profile; production pulley contours come from
 *   pulley-geometry-factory.ts. Regression: src/tests/timing-belt-mesh.test.ts.
 *
 * Coordinate convention ("pitch-line frame"): s = arc length along the belt pitch
 * (cord) line, d = distance inward from the pitch line toward the pulley centre.
 * On a pulley of pitch radius rp the frame maps to polar (r = rp − d, φ = s / rp);
 * on a free span it maps to the straight line offset by d. Because the cord is
 * inextensible, the same (s, d) outline is valid on arcs and spans, which is what
 * keeps belt teeth and pulley grooves in register.
 */

import type { DriveLoop } from './drive-loop-engine';

export type TimingToothForm = 'trapezoidal' | 'curvilinear';

export interface TimingToothSpec {
    key: string;
    form: TimingToothForm;
    /** Belt pitch p (mm). */
    pitchMm: number;
    /** Pitch line differential 2u (mm): Do = dp − 2u. */
    pldMm: number;
    /** Belt tooth height ht (mm). */
    toothHeightMm: number;
    /** Overall belt height hs (tooth tip to back) (mm). */
    beltHeightMm: number;
    /** Tooth width at the land (root line) s (mm). */
    toothBaseWidthMm: number;
    /** Included flank angle 2β (deg) — trapezoidal only. */
    flankAngleDeg: number;
    /** Root fillet (tooth ↔ land) rr (mm). */
    rootRadiusMm: number;
    /** Tip fillet ra (mm) — trapezoidal only. */
    tipRadiusMm: number;
    source: string;
}

type SpecRow = Omit<TimingToothSpec, 'key' | 'form' | 'source'>;

const ISO5296 = 'ISO 5296 (belt) / ISO 5294 (pulley)';
const DIN7721 = 'DIN 7721 / manufacturer T-AT tables';
const HTD = 'Gates HTD design manual (ISO 13050 type H)';
const STD = 'ISO 13050 type S manufacturer tables';
const GT = 'Gates PowerGrip GT2 profile data';

function trap(key: string, source: string, r: SpecRow): TimingToothSpec {
    return { key, form: 'trapezoidal', source, ...r };
}

function curv(key: string, source: string, p: number, pld: number, ht: number, hs: number, wOverP = 0.66): TimingToothSpec {
    return {
        key,
        form: 'curvilinear',
        source,
        pitchMm: p,
        pldMm: pld,
        toothHeightMm: ht,
        beltHeightMm: hs,
        toothBaseWidthMm: wOverP * p,
        flankAngleDeg: 0,
        rootRadiusMm: 0.08 * p,
        tipRadiusMm: 0,
    };
}

/** Tooth spec table keyed by catalog profile id (src/data/mechanical/driveTypes.ts). */
export const TIMING_TOOTH_SPECS: Record<string, TimingToothSpec> = {
    // ISO 5296 inch trapezoidal: p, 2β, s, ht, hs, rr, ra; 2u from ISO 5294.
    mxl: trap('mxl', ISO5296, { pitchMm: 2.032, flankAngleDeg: 40, toothBaseWidthMm: 1.14, toothHeightMm: 0.51, beltHeightMm: 1.14, rootRadiusMm: 0.13, tipRadiusMm: 0.13, pldMm: 0.508 }),
    xl: trap('xl', ISO5296, { pitchMm: 5.08, flankAngleDeg: 50, toothBaseWidthMm: 2.57, toothHeightMm: 1.27, beltHeightMm: 2.3, rootRadiusMm: 0.38, tipRadiusMm: 0.38, pldMm: 0.508 }),
    l: trap('l', ISO5296, { pitchMm: 9.525, flankAngleDeg: 40, toothBaseWidthMm: 4.65, toothHeightMm: 1.91, beltHeightMm: 3.6, rootRadiusMm: 0.51, tipRadiusMm: 0.51, pldMm: 0.762 }),
    h: trap('h', ISO5296, { pitchMm: 12.7, flankAngleDeg: 40, toothBaseWidthMm: 6.12, toothHeightMm: 2.29, beltHeightMm: 4.3, rootRadiusMm: 1.02, tipRadiusMm: 1.02, pldMm: 1.372 }),
    xh: trap('xh', ISO5296, { pitchMm: 22.225, flankAngleDeg: 40, toothBaseWidthMm: 12.57, toothHeightMm: 6.35, beltHeightMm: 11.2, rootRadiusMm: 1.57, tipRadiusMm: 1.19, pldMm: 2.794 }),
    xxh: trap('xxh', ISO5296, { pitchMm: 31.75, flankAngleDeg: 40, toothBaseWidthMm: 19.05, toothHeightMm: 9.53, beltHeightMm: 15.7, rootRadiusMm: 2.29, tipRadiusMm: 1.52, pldMm: 3.048 }),
    // Metric trapezoidal.
    't2.5': trap('t2.5', DIN7721, { pitchMm: 2.5, flankAngleDeg: 40, toothBaseWidthMm: 1.5, toothHeightMm: 0.7, beltHeightMm: 1.3, rootRadiusMm: 0.2, tipRadiusMm: 0.2, pldMm: 0.6 }),
    t5: trap('t5', DIN7721, { pitchMm: 5, flankAngleDeg: 40, toothBaseWidthMm: 2.65, toothHeightMm: 1.2, beltHeightMm: 2.2, rootRadiusMm: 0.4, tipRadiusMm: 0.4, pldMm: 1.0 }),
    t10: trap('t10', DIN7721, { pitchMm: 10, flankAngleDeg: 40, toothBaseWidthMm: 5.3, toothHeightMm: 2.5, beltHeightMm: 4.5, rootRadiusMm: 0.6, tipRadiusMm: 0.6, pldMm: 2.0 }),
    at5: trap('at5', DIN7721, { pitchMm: 5, flankAngleDeg: 50, toothBaseWidthMm: 2.5, toothHeightMm: 1.2, beltHeightMm: 2.7, rootRadiusMm: 0.4, tipRadiusMm: 0.4, pldMm: 1.5 }),
    at10: trap('at10', DIN7721, { pitchMm: 10, flankAngleDeg: 50, toothBaseWidthMm: 5.0, toothHeightMm: 2.5, beltHeightMm: 4.5, rootRadiusMm: 0.6, tipRadiusMm: 0.6, pldMm: 2.0 }),
    // Curvilinear HTD (ISO 13050 type H): p, 2u, ht, hs.
    'htd-3m': curv('htd-3m', HTD, 3, 0.762, 1.17, 2.4),
    'htd-5m': curv('htd-5m', HTD, 5, 1.143, 2.06, 3.8),
    'htd-8m': curv('htd-8m', HTD, 8, 1.372, 3.38, 6.0),
    'htd-14m': curv('htd-14m', HTD, 14, 2.794, 6.02, 10.0),
    // Curvilinear STD (ISO 13050 type S).
    s2m: curv('s2m', STD, 2, 0.508, 0.76, 1.36),
    s3m: curv('s3m', STD, 3, 0.762, 1.14, 1.9),
    s5m: curv('s5m', STD, 5, 1.143, 1.91, 3.4),
    s8m: curv('s8m', STD, 8, 1.372, 3.05, 5.3),
    s14m: curv('s14m', STD, 14, 2.794, 5.3, 10.2),
    // GT2 2 mm (Gates PowerGrip GT2): 2u = 0.508.
    gt2: curv('gt2', GT, 2, 0.508, 0.75, 1.38, 0.6),
};

const PROFILE_ALIASES: Record<string, string> = {
    'htd-14m-std': 'htd-14m',
    'gold2-14m-55': 'htd-14m',
    'd-xl': 'xl',
    'd-8m': 'htd-8m',
    'gt2-2m': 'gt2',
    '2gt': 'gt2',
};

/**
 * Resolve the tooth spec for a catalog profile id; falls back to pitch matching
 * (curvilinear HTD first, then ISO 5296 inch) and finally to a scaled HTD-like
 * outline. `pldMm` from the calculator catalog overrides the table so that the
 * drawn Do always equals the Do the calculator reports.
 */
export function resolveTimingToothSpec(input: { profileId?: string; pitchMm?: number; pldMm?: number }): TimingToothSpec {
    const id = (input.profileId ?? '').toLowerCase();
    let spec: TimingToothSpec | undefined = TIMING_TOOTH_SPECS[PROFILE_ALIASES[id] ?? id];
    const p = input.pitchMm;
    if (!spec && p != null && p > 0) {
        const order = ['htd-3m', 'htd-5m', 'htd-8m', 'htd-14m', 'mxl', 'xl', 'l', 'h', 'xh', 'xxh', 'gt2', 't2.5', 't10'];
        const hit = order.find((k) => Math.abs(TIMING_TOOTH_SPECS[k].pitchMm - p) < 0.02);
        if (hit) spec = TIMING_TOOTH_SPECS[hit];
    }
    if (!spec) {
        const pp = p != null && p > 0 ? p : 5;
        spec = curv(`generic-${pp}`, 'Heuristic: HTD proportions scaled to pitch', pp, 0.17 * pp, 0.42 * pp, 0.75 * pp);
    }
    if (input.pldMm != null && input.pldMm > 0 && Math.abs(input.pldMm - spec.pldMm) > 1e-9) {
        spec = { ...spec, pldMm: input.pldMm };
    }
    return spec;
}

export interface TimingPulleyDims {
    teeth: number;
    pitchMm: number;
    /** dp = z·p/π */
    pitchDiameterMm: number;
    /** Do = dp − 2u */
    outsideDiameterMm: number;
    /** u = PLD / 2 */
    pitchLineOffsetMm: number;
    /** Groove bottom diameter (drawing groove). */
    rootDiameterMm: number;
}

/** Drawing clearance of the pulley groove over the belt tooth (Heuristic Tier). */
export function grooveClearanceMm(spec: TimingToothSpec): { width: number; depth: number } {
    return { width: 0.05 * spec.pitchMm, depth: 0.04 * spec.pitchMm };
}

export function timingPulleyDims(spec: TimingToothSpec, teeth: number): TimingPulleyDims {
    const z = Math.max(1, Math.round(teeth));
    const dp = (z * spec.pitchMm) / Math.PI;
    const u = spec.pldMm / 2;
    const Do = dp - 2 * u;
    const hg = spec.toothHeightMm + grooveClearanceMm(spec).depth;
    return {
        teeth: z,
        pitchMm: spec.pitchMm,
        pitchDiameterMm: dp,
        outsideDiameterMm: Do,
        pitchLineOffsetMm: u,
        rootDiameterMm: Do - 2 * hg,
    };
}

export interface SD { s: number; d: number }

function filletCorner(a: SD, p: SD, b: SD, r: number, steps: number): SD[] {
    const ax = a.s - p.s, ay = a.d - p.d;
    const bx = b.s - p.s, by = b.d - p.d;
    const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
    if (r <= 0 || la < 1e-9 || lb < 1e-9) return [p];
    const u1 = { x: ax / la, y: ay / la };
    const u2 = { x: bx / lb, y: by / lb };
    const cos = Math.max(-1, Math.min(1, u1.x * u2.x + u1.y * u2.y));
    const alpha = Math.acos(cos);
    if (alpha < 1e-3 || Math.PI - alpha < 1e-3) return [p];
    let t = r / Math.tan(alpha / 2);
    const tMax = 0.49 * Math.min(la, lb);
    let rr = r;
    if (t > tMax) { t = tMax; rr = t * Math.tan(alpha / 2); }
    const t1 = { x: p.s + u1.x * t, y: p.d + u1.y * t };
    const t2 = { x: p.s + u2.x * t, y: p.d + u2.y * t };
    const bis = { x: u1.x + u2.x, y: u1.y + u2.y };
    const bl = Math.hypot(bis.x, bis.y);
    const h = rr / Math.sin(alpha / 2);
    const c = { x: p.s + (bis.x / bl) * h, y: p.d + (bis.y / bl) * h };
    const a1 = Math.atan2(t1.y - c.y, t1.x - c.x);
    const a2 = Math.atan2(t2.y - c.y, t2.x - c.x);
    let da = a2 - a1;
    while (da > Math.PI) da -= 2 * Math.PI;
    while (da < -Math.PI) da += 2 * Math.PI;
    const out: SD[] = [];
    for (let i = 0; i <= steps; i++) {
        const a = a1 + (da * i) / steps;
        out.push({ s: c.x + rr * Math.cos(a), d: c.y + rr * Math.sin(a) });
    }
    return out;
}

/**
 * One pitch period of the toothed surface in the pitch-line frame, from
 * s = −period/2 to +period/2, tooth centred at s = 0. d = u on the land,
 * d = u + height at the tooth tip / groove bottom.
 *
 * kind 'belt'   → the belt tooth (ht, s).
 * kind 'groove' → the pulley groove (belt tooth + clearance).
 */
export function toothPeriodOutline(
    spec: TimingToothSpec,
    kind: 'belt' | 'groove',
    periodMm: number = spec.pitchMm,
    arcSteps = 6,
): SD[] {
    const clr = kind === 'groove' ? grooveClearanceMm(spec) : { width: 0, depth: 0 };
    const u = spec.pldMm / 2;
    const ht = spec.toothHeightMm + clr.depth;
    const half = periodMm / 2;
    const w = Math.min(spec.toothBaseWidthMm + clr.width, 0.92 * periodMm);
    const a = w / 2;
    const start: SD = { s: -half, d: u };
    const end: SD = { s: half, d: u };

    if (spec.form === 'trapezoidal') {
        const tanB = Math.tan(((spec.flankAngleDeg / 2) * Math.PI) / 180);
        const b = Math.max(0.05 * a, a - ht * tanB);
        const poly: SD[] = [start, { s: -a, d: u }, { s: -b, d: u + ht }, { s: b, d: u + ht }, { s: a, d: u }, end];
        const radii = [0, spec.rootRadiusMm, spec.tipRadiusMm, spec.tipRadiusMm, spec.rootRadiusMm, 0];
        const out: SD[] = [start];
        for (let i = 1; i < poly.length - 1; i++) {
            out.push(...filletCorner(poly[i - 1], poly[i], poly[i + 1], radii[i], arcSteps));
        }
        out.push(end);
        return out;
    }

    // Curvilinear: semicircular tip of radius R on parallel flanks (or a
    // shallower circular arc when the tooth is lower than half its width).
    const R = a;
    const flat = Math.max(0, ht - R);
    const tip: SD[] = [];
    const n = Math.max(8, arcSteps * 2);
    if (ht >= R) {
        for (let i = 0; i <= n; i++) {
            const th = Math.PI - (Math.PI * i) / n; // from left (π) to right (0)
            tip.push({ s: R * Math.cos(th), d: u + flat + R * Math.sin(th) });
        }
    } else {
        const Rc = (a * a + ht * ht) / (2 * ht);
        const cd = u + ht - Rc;
        const half0 = Math.asin(Math.min(1, a / Rc));
        for (let i = 0; i <= n; i++) {
            const th = Math.PI / 2 + half0 - (2 * half0 * i) / n;
            tip.push({ s: Rc * Math.cos(th), d: cd + Rc * Math.sin(th) });
        }
    }
    // tip[0] / tip[last] lie at (∓a, u + flat). With flat = 0 they coincide with
    // the root corner, so the fillet uses the next arc point as its neighbour.
    const raised = tip.filter((q) => q.d - u > 1e-6);
    const cornerL: SD = { s: -a, d: u };
    const cornerR: SD = { s: a, d: u };
    const left = filletCorner(start, cornerL, raised[0], spec.rootRadiusMm, arcSteps);
    const right = filletCorner(raised[raised.length - 1], cornerR, end, spec.rootRadiusMm, arcSteps);
    return [start, ...left, ...raised, ...right, end];
}

/** Subdivide so that land segments follow the pitch circle when mapped onto an arc. */
export function densify(pts: SD[], maxStep: number): SD[] {
    const out: SD[] = [];
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i];
        if (i > 0) {
            const q = pts[i - 1];
            const len = Math.hypot(p.s - q.s, p.d - q.d);
            const k = Math.ceil(len / maxStep);
            for (let j = 1; j < k; j++) {
                out.push({ s: q.s + ((p.s - q.s) * j) / k, d: q.d + ((p.d - q.d) * j) / k });
            }
        }
        out.push(p);
    }
    return out;
}

export interface XY { x: number; y: number }

/**
 * Closed pulley contour (OD lands + grooves), centred on (cx, cy), with groove k
 * centred at angle phaseRad + k·2π/z (SVG y-down angles). `scale` = px per mm.
 */
export function pulleyContourPoints(
    spec: TimingToothSpec,
    teeth: number,
    cx: number,
    cy: number,
    scale: number,
    phaseRad = 0,
): XY[] {
    const z = Math.max(1, Math.round(teeth));
    const rp = ((z * spec.pitchMm) / Math.PI / 2) * scale;
    const period = densify(toothPeriodOutline(spec, 'groove'), spec.pitchMm / 10);
    const pts: XY[] = [];
    for (let k = 0; k < z; k++) {
        const phi0 = phaseRad + (k * 2 * Math.PI) / z;
        for (let i = 0; i < period.length - 1; i++) {
            const q = period[i];
            const r = rp - q.d * scale;
            const phi = phi0 + (q.s * scale) / rp;
            pts.push({ x: cx + r * Math.cos(phi), y: cy + r * Math.sin(phi) });
        }
    }
    return pts;
}

export interface BeltLayout {
    /** Pitch in drawing units actually used on the loop (L / n). */
    pitchPx: number;
    teeth: number;
    /** Loop positions (drawing units) of belt tooth centres. */
    stations: number[];
    /** Groove phase (rad) that seats the belt on pulley 1 / pulley 2. */
    phase1: number;
    phase2: number;
}

function mod(a: number, m: number) {
    return ((a % m) + m) % m;
}

/**
 * Place belt teeth on a closed pitch-line loop.
 *
 * pitchPx = π·dp/z in drawing units. The loop length is divided into
 * n = round(L / pitchPx) equal steps (for a belt whose length is an exact
 * tooth multiple — the timing calculator uses the actual C for this — the
 * step equals pitchPx). Tooth 0 sits at the middle of the pulley 1 wrap when
 * offsetPx = 0; offsetPx = θ1·rp1 moves the belt with pulley 1. Groove phases
 * are taken from the belt so that each tooth inside a wrap is centred in a groove.
 */
export function layoutBeltOnLoop(
    loop: DriveLoop,
    pitchPx: number,
    c1: XY,
    c2: XY,
    offsetPx = 0,
): BeltLayout {
    const L = loop.totalLength;
    const n = Math.max(3, Math.round(L / pitchPx));
    const step = L / n;
    const arc1Start = loop.span1Len + loop.arc2Len + loop.span2Len;
    const mid1 = arc1Start + loop.arc1Len / 2;
    const mid2 = loop.span1Len + loop.arc2Len / 2;
    const s0 = mod(mid1 + offsetPx, L);
    const stations: number[] = [];
    for (let k = 0; k < n; k++) stations.push(mod(s0 + k * step, L));

    const phaseAt = (mid: number, c: XY) => {
        // Tooth whose station is closest to the wrap midpoint.
        const k = Math.round(mod(mid - s0, L) / step);
        const s = mod(s0 + k * step, L);
        const pt = loop.getPointAt(s);
        return Math.atan2(pt.y - c.y, pt.x - c.x);
    };
    return {
        pitchPx: step,
        teeth: n,
        stations,
        phase1: phaseAt(mid1, c1),
        phase2: phaseAt(mid2, c2),
    };
}

/** Map a pitch-line-frame point onto the loop (d inward = against the outward normal). */
export function mapOnLoop(loop: DriveLoop, s: number, d: number): XY {
    const pt = loop.getPointAt(s);
    return { x: pt.x - pt.nx * d, y: pt.y - pt.ny * d };
}

/**
 * Belt outline on the loop: outer back line and toothed inner surface, as two
 * closed point rings (use fill-rule evenodd). All spec lengths are mm and are
 * multiplied by `scale` (px/mm).
 */
export function beltOutlineRings(
    loop: DriveLoop,
    spec: TimingToothSpec,
    layout: BeltLayout,
    scale: number,
): { back: XY[]; inner: XY[] } {
    const stepMm = layout.pitchPx / scale;
    const period = densify(toothPeriodOutline(spec, 'belt', stepMm), stepMm / 10);
    const inner: XY[] = [];
    for (const st of layout.stations) {
        for (let i = 0; i < period.length - 1; i++) {
            const q = period[i];
            inner.push(mapOnLoop(loop, st + q.s * scale, q.d * scale));
        }
    }
    const dBack = (spec.pldMm / 2 - (spec.beltHeightMm - spec.toothHeightMm)) * scale;
    const back: XY[] = [];
    const nBack = Math.max(60, layout.teeth * 4);
    for (let i = 0; i < nBack; i++) {
        back.push(mapOnLoop(loop, (i / nBack) * loop.totalLength, dBack));
    }
    return { back, inner };
}

export function ringToPath(pts: XY[]): string {
    if (pts.length === 0) return '';
    let d = `M${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
    for (let i = 1; i < pts.length; i++) d += `L${pts[i].x.toFixed(2)} ${pts[i].y.toFixed(2)}`;
    return `${d}Z`;
}
