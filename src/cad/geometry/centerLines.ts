/**
 * AluCAD 2D — centre lines, centre marks and symmetry axes (pure geometry).
 *
 * Methodology: Normative Tier for the drawing rules — ISO 128-2 / ISO 128-20 line type 04.1
 * (thin long-dash dotted line) for centre lines and axes of symmetry; centre lines cross at a
 * dash and extend a short distance (≈ 2–5 mm) past the feature; the ISO 128-3 symmetry
 * symbol is two short parallel thin lines across each end of the axis. Heuristic Tier for the
 * recognisers (bolt circle, slot, symmetry with tolerance, bisector, polygon centroid):
 * closed-form analytic geometry, regression tests in src/tests/cad-centerlines.test.ts.
 *
 * Everything here returns plain segments / circles / arcs; the CenterLineTool turns them
 * into LINE / CIRCLE / ARC entities on the centre-line layer.
 */

import type { CadEntity, Point } from '../kernel/types';
import { collectFeatures, detectBoltCircle, groupEqualCircles, type ArcF, type CircleF, type Seg } from './autoDimension';
import { ccwSweep } from '../kernel/shapes';

/** Default overhang past the feature (mm), ISO 128-20 practice. */
export const CENTRE_OVERHANG = 3;

export interface CenterGeometry {
    segs: Seg[];
    circles: CircleF[];
    arcs: ArcF[];
}

const TAU = Math.PI * 2;
const sub = (a: Point, b: Point): Point => ({ x: a.x - b.x, y: a.y - b.y });
const add = (a: Point, b: Point): Point => ({ x: a.x + b.x, y: a.y + b.y });
const mul = (a: Point, k: number): Point => ({ x: a.x * k, y: a.y * k });
const dot = (a: Point, b: Point) => a.x * b.x + a.y * b.y;
const cross = (a: Point, b: Point) => a.x * b.y - a.y * b.x;
const len = (a: Point) => Math.hypot(a.x, a.y);
const unit = (a: Point): Point => { const l = len(a) || 1; return { x: a.x / l, y: a.y / l }; };
const dist = (a: Point, b: Point) => len(sub(a, b));
const empty = (): CenterGeometry => ({ segs: [], circles: [], arcs: [] });

/** Segment along `dir` through `p`, covering parameters [t0, t1] (relative to p) plus overhang. */
function lineThrough(p: Point, dir: Point, t0: number, t1: number, overhang: number): Seg {
    const u = unit(dir);
    return { a: add(p, mul(u, t0 - overhang)), b: add(p, mul(u, t1 + overhang)) };
}

// ─── centre marks ───────────────────────────────────────────────────────────

/** Two perpendicular centre lines through a hole / arc centre, `overhang` past the radius. */
export function centerMark(c: Point, r: number, overhang = CENTRE_OVERHANG): CenterGeometry {
    const e = r + overhang;
    return {
        segs: [
            { a: { x: c.x - e, y: c.y }, b: { x: c.x + e, y: c.y } },
            { a: { x: c.x, y: c.y - e }, b: { x: c.x, y: c.y + e } },
        ],
        circles: [], arcs: [],
    };
}

/** Centre marks for arcs / fillets, only when the radius is at least `minRadius`. */
export function arcCenterMarks(arcs: readonly ArcF[], minRadius = 0, overhang = CENTRE_OVERHANG): CenterGeometry {
    const out = empty();
    for (const a of arcs) if (a.r >= minRadius) out.segs.push(...centerMark(a.c, a.r, overhang).segs);
    return out;
}

// ─── bolt circle ────────────────────────────────────────────────────────────

export interface BoltCircle { c: Point; r: number; holes: CircleF[]; equallySpaced: boolean }

function circumcentre(a: Point, b: Point, c: Point): Point | null {
    const d = 2 * (a.x * (b.y - c.y) + b.x * (c.y - a.y) + c.x * (a.y - b.y));
    if (Math.abs(d) < 1e-12) return null;
    const a2 = dot(a, a), b2 = dot(b, b), c2 = dot(c, c);
    return {
        x: (a2 * (b.y - c.y) + b2 * (c.y - a.y) + c2 * (a.y - b.y)) / d,
        y: (a2 * (c.x - b.x) + b2 * (a.x - c.x) + c2 * (b.x - a.x)) / d,
    };
}

/**
 * The bolt circle a hole belongs to: ≥ 3 equal holes on one circle, centred on another
 * circle's centre (flange) or, failing that, on their common circumcentre when the holes
 * are equally spaced (a free-standing pattern).
 */
export function findBoltCircle(hole: CircleF, circles: readonly CircleF[], tol = 1e-3): BoltCircle | null {
    const group = groupEqualCircles(circles, tol).find((g) => g.some((c) => c === hole || (dist(c.c, hole.c) <= tol && Math.abs(c.r - hole.r) <= tol)));
    if (!group || group.length < 3) return null;
    const others = circles.filter((c) => !group.includes(c));
    for (const o of others) {
        const bc = detectBoltCircle(group, o.c, tol);
        if (bc) return { c: o.c, r: bc.r, holes: group, equallySpaced: bc.equallySpaced };
    }
    const cc = circumcentre(group[0].c, group[1].c, group[2].c);
    if (cc) {
        const bc = detectBoltCircle(group, cc, tol);
        if (bc && bc.equallySpaced) return { c: cc, r: bc.r, holes: group, equallySpaced: true };
    }
    return null;
}

/** Pitch circle plus a short radial centre line through every hole. */
export function boltCircleCenterlines(bc: BoltCircle, overhang = CENTRE_OVERHANG): CenterGeometry {
    const out: CenterGeometry = { segs: [], circles: [{ c: bc.c, r: bc.r }], arcs: [] };
    for (const h of bc.holes) {
        const u = unit(sub(h.c, bc.c));
        const e = h.r + overhang;
        out.segs.push({ a: add(h.c, mul(u, -e)), b: add(h.c, mul(u, e)) });
    }
    return out;
}

// ─── centre line between two lines ─────────────────────────────────────────

/**
 * Mid line between two segments: the mid-parallel of a parallel pair, or the bisector of
 * the angle they enclose; trimmed to the part both segments cover, plus overhang.
 */
export function midLineBetween(l1: Seg, l2: Seg, overhang = CENTRE_OVERHANG, angTol = 1e-6): Seg | null {
    let d1 = unit(sub(l1.b, l1.a));
    let d2 = unit(sub(l2.b, l2.a));
    if (dot(d1, d2) < 0) d2 = mul(d2, -1);
    if (Math.abs(cross(d1, d2)) <= angTol) {
        // parallel: mid-parallel over the overlap of both projections onto d1
        const p0 = l1.a;
        const t = (p: Point) => dot(sub(p, p0), d1);
        const lo = Math.max(Math.min(t(l1.a), t(l1.b)), Math.min(t(l2.a), t(l2.b)));
        const hi = Math.min(Math.max(t(l1.a), t(l1.b)), Math.max(t(l2.a), t(l2.b)));
        if (hi - lo <= 1e-9) return null;
        const off = mul(sub(l2.a, add(p0, mul(d1, t(l2.a)))), 0.5); // half the normal gap
        const base = add(p0, off);
        return lineThrough(base, d1, lo, hi, overhang);
    }
    // non-parallel: bisector through the intersection of the infinite lines
    const denom = cross(d1, d2);
    const s = cross(sub(l2.a, l1.a), d2) / denom;
    const x = add(l1.a, mul(d1, s));
    // pick the bisector that lies between the two segments (toward their midpoints)
    const m1 = mul(add(l1.a, l1.b), 0.5), m2 = mul(add(l2.a, l2.b), 0.5);
    const s1 = dot(sub(m1, x), d1) >= 0 ? d1 : mul(d1, -1);
    const s2 = dot(sub(m2, x), d2) >= 0 ? d2 : mul(d2, -1);
    const bis = unit(add(s1, s2));
    if (len(add(s1, s2)) < 1e-9) return null;
    const proj = (seg: Seg) => [dot(sub(seg.a, x), bis), dot(sub(seg.b, x), bis)];
    const [a1, b1] = proj(l1), [a2, b2] = proj(l2);
    const lo = Math.max(0, Math.max(Math.min(a1, b1), Math.min(a2, b2)));
    const hi = Math.min(Math.max(a1, b1), Math.max(a2, b2));
    if (hi - lo <= 1e-9) return null;
    return lineThrough(x, bis, lo, hi, overhang);
}

// ─── symmetry ───────────────────────────────────────────────────────────────

export interface Axis { p: Point; dir: Point }

function reflect(p: Point, ax: Axis): Point {
    const u = unit(ax.dir);
    const v = sub(p, ax.p);
    const along = mul(u, dot(v, u));
    return add(ax.p, sub(mul(along, 2), v));
}

function segMatches(a: Seg, b: Seg, tol: number) {
    return (dist(a.a, b.a) <= tol && dist(a.b, b.b) <= tol) || (dist(a.a, b.b) <= tol && dist(a.b, b.a) <= tol);
}

const arcEnds = (a: ArcF): [Point, Point, Point] => {
    const m = a.start + ccwSweep(a.start, a.end) / 2;
    const at = (t: number) => ({ x: a.c.x + a.r * Math.cos(t), y: a.c.y + a.r * Math.sin(t) });
    return [at(a.start), at(m), at(a.end)];
};

/** True when the features map onto themselves when mirrored about `ax`. */
export function isSymmetricAbout(f: { segs: Seg[]; arcs: ArcF[]; circles: CircleF[] }, ax: Axis, tol = 1e-3): boolean {
    for (const s of f.segs) {
        const r: Seg = { a: reflect(s.a, ax), b: reflect(s.b, ax) };
        if (!f.segs.some((t) => segMatches(r, t, tol))) return false;
    }
    for (const c of f.circles) {
        const rc = reflect(c.c, ax);
        if (!f.circles.some((d) => Math.abs(d.r - c.r) <= tol && dist(d.c, rc) <= tol)) return false;
    }
    for (const a of f.arcs) {
        const [s, m, e] = arcEnds(a).map((p) => reflect(p, ax));
        const rc = reflect(a.c, ax);
        const ok = f.arcs.some((b) => {
            if (Math.abs(b.r - a.r) > tol || dist(b.c, rc) > tol) return false;
            const [bs, bm, be] = arcEnds(b);
            return dist(bm, m) <= tol && ((dist(bs, e) <= tol && dist(be, s) <= tol) || (dist(bs, s) <= tol && dist(be, e) <= tol));
        });
        if (!ok) return false;
    }
    return true;
}

function featurePoints(f: { segs: Seg[]; arcs: ArcF[]; circles: CircleF[] }): Point[] {
    const pts: Point[] = [];
    for (const s of f.segs) pts.push(s.a, s.b);
    for (const a of f.arcs) pts.push(...arcEnds(a));
    for (const c of f.circles) pts.push(c.c, { x: c.c.x + c.r, y: c.c.y }, { x: c.c.x - c.r, y: c.c.y }, { x: c.c.x, y: c.c.y + c.r }, { x: c.c.x, y: c.c.y - c.r });
    return pts;
}

/**
 * All mirror axes of the features (deduplicated). An axis of a mirror-symmetric set passes
 * through the centroid of its vertices, and is either the perpendicular bisector of a
 * mirrored vertex pair or runs through a vertex lying on it — those are the candidates.
 */
export function findSymmetryAxes(f: { segs: Seg[]; arcs: ArcF[]; circles: CircleF[] }, tol = 1e-3): Axis[] {
    const verts: Point[] = [];
    for (const p of [...f.segs.flatMap((s) => [s.a, s.b]), ...f.arcs.map((a) => a.c), ...f.circles.map((c) => c.c)]) {
        if (!verts.some((v) => dist(v, p) <= tol)) verts.push(p);
    }
    if (verts.length === 0) return [];
    const g = mul(verts.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / verts.length);
    const dirs: Point[] = [{ x: 1, y: 0 }, { x: 0, y: 1 }];
    const capped = verts.slice(0, 80);
    for (let i = 0; i < capped.length; i++) {
        const gv = sub(capped[i], g);
        if (len(gv) > tol) dirs.push(unit(gv));
        for (let j = i + 1; j < capped.length; j++) {
            const d = sub(capped[j], capped[i]);
            if (len(d) > tol) dirs.push(unit({ x: -d.y, y: d.x }));
        }
    }
    const axes: Axis[] = [];
    for (const d of dirs) {
        const dn = d.x < -1e-12 || (Math.abs(d.x) <= 1e-12 && d.y < 0) ? mul(d, -1) : d;
        if (axes.some((a) => Math.abs(cross(a.dir, dn)) < 1e-6)) continue;
        const ax = { p: g, dir: dn };
        if (isSymmetricAbout(f, ax, tol)) axes.push(ax);
    }
    return axes;
}

/** The axis as a centre-line segment spanning the features, plus overhang. */
export function axisSegment(f: { segs: Seg[]; arcs: ArcF[]; circles: CircleF[] }, ax: Axis, overhang = CENTRE_OVERHANG): Seg {
    const u = unit(ax.dir);
    const ts = featurePoints(f).map((p) => dot(sub(p, ax.p), u));
    return lineThrough(ax.p, u, Math.min(...ts), Math.max(...ts), overhang);
}

/** ISO 128-3 symmetry symbol: two short parallel strokes across each end of the axis. */
export function symmetrySymbol(axis: Seg, size = 6, gap = 1.5, inset = 1): Seg[] {
    const u = unit(sub(axis.b, axis.a));
    const n = { x: -u.y, y: u.x };
    const out: Seg[] = [];
    for (const [end, sgn] of [[axis.a, 1], [axis.b, -1]] as const) {
        for (const k of [0, 1]) {
            const c = add(end, mul(u, sgn * (inset + k * gap)));
            out.push({ a: add(c, mul(n, -size / 2)), b: add(c, mul(n, size / 2)) });
        }
    }
    return out;
}

// ─── slots ──────────────────────────────────────────────────────────────────

export type Slot =
    | { kind: 'straight'; a: Point; b: Point; r: number }
    | { kind: 'arc'; c: Point; r: number; start: number; end: number; width: number; ends: [Point, Point] };

/**
 * Recognise a slot: two semicircular end arcs of equal radius joined by two parallel lines
 * (straight slot), or by two concentric arcs (arc slot).
 */
export function detectSlot(f: { segs: Seg[]; arcs: ArcF[] }, tol = 1e-3): Slot | null {
    const half = f.arcs.filter((a) => Math.abs(ccwSweep(a.start, a.end) - Math.PI) <= 1e-3);
    for (let i = 0; i < half.length; i++) {
        for (let j = i + 1; j < half.length; j++) {
            const e1 = half[i], e2 = half[j];
            if (Math.abs(e1.r - e2.r) > tol || dist(e1.c, e2.c) <= tol) continue;
            const r = e1.r;
            // straight: two segments parallel to e1→e2 at ±r
            const u = unit(sub(e2.c, e1.c));
            const n = { x: -u.y, y: u.x };
            const sides = f.segs.filter((s) => Math.abs(cross(unit(sub(s.b, s.a)), u)) <= 1e-6
                && Math.abs(Math.abs(dot(sub(s.a, e1.c), n)) - r) <= tol);
            const covers = (sgn: number) => sides.some((s) => Math.sign(dot(sub(s.a, e1.c), n)) === sgn
                && Math.abs(Math.abs(dot(sub(s.b, s.a), u)) - dist(e1.c, e2.c)) <= tol);
            if (covers(1) && covers(-1)) return { kind: 'straight', a: e1.c, b: e2.c, r };
            // arc slot: concentric pair of arcs at Rm ± r around a common centre
            for (const o of f.arcs) {
                if (o === e1 || o === e2) continue;
                const rm1 = dist(e1.c, o.c), rm2 = dist(e2.c, o.c);
                if (Math.abs(rm1 - rm2) > tol || Math.abs(Math.abs(o.r - rm1) - r) > tol) continue;
                const partner = f.arcs.find((q) => q !== o && q !== e1 && q !== e2 && dist(q.c, o.c) <= tol && Math.abs(q.r + o.r - 2 * rm1) <= tol);
                if (!partner) continue;
                const a1 = Math.atan2(e1.c.y - o.c.y, e1.c.x - o.c.x);
                const a2 = Math.atan2(e2.c.y - o.c.y, e2.c.x - o.c.x);
                // the centre arc runs the same way as the outer arc's sweep
                const outer = o.r > partner.r ? o : partner;
                const onOuter = (t: number) => {
                    let rel = (t - outer.start) % TAU; if (rel < 0) rel += TAU;
                    return rel <= ccwSweep(outer.start, outer.end) + 1e-6;
                };
                const mid1 = a1 + ccwSweep(a1, a2) / 2;
                const [s, e] = onOuter(mid1) ? [a1, a2] : [a2, a1];
                return { kind: 'arc', c: o.c, r: rm1, start: s, end: e, width: 2 * r, ends: [e1.c, e2.c] };
            }
        }
    }
    return null;
}

/** Slot centre line (straight or curved) through both end-arc centres plus their centre marks. */
export function slotCenterlines(slot: Slot, overhang = CENTRE_OVERHANG): CenterGeometry {
    const out = empty();
    if (slot.kind === 'straight') {
        const u = unit(sub(slot.b, slot.a));
        out.segs.push(lineThrough(slot.a, u, 0, dist(slot.a, slot.b), slot.r + overhang));
        for (const c of [slot.a, slot.b]) {
            const n = { x: -u.y, y: u.x };
            out.segs.push({ a: add(c, mul(n, -(slot.r + overhang))), b: add(c, mul(n, slot.r + overhang)) });
        }
    } else {
        const extra = (slot.width / 2 + overhang) / slot.r;
        out.arcs.push({ c: slot.c, r: slot.r, start: slot.start - extra, end: slot.end + extra });
        for (const c of slot.ends) {
            const u = unit(sub(c, slot.c));
            const e = slot.width / 2 + overhang;
            out.segs.push({ a: add(c, mul(u, -e)), b: add(c, mul(u, e)) });
        }
    }
    return out;
}

// ─── polygons and shafts ───────────────────────────────────────────────────

/** Area centroid of a simple polygon (shoelace). */
export function polygonCentroid(pts: readonly Point[]): Point {
    let a = 0, cx = 0, cy = 0;
    for (let i = 0; i < pts.length; i++) {
        const p = pts[i], q = pts[(i + 1) % pts.length];
        const k = p.x * q.y - q.x * p.y;
        a += k; cx += (p.x + q.x) * k; cy += (p.y + q.y) * k;
    }
    if (Math.abs(a) < 1e-12) return mul(pts.reduce((s, p) => add(s, p), { x: 0, y: 0 }), 1 / pts.length);
    return { x: cx / (3 * a), y: cy / (3 * a) };
}

/** Two perpendicular centre lines through the centroid, aligned with the first edge. */
export function polygonCenterlines(pts: readonly Point[], overhang = CENTRE_OVERHANG): CenterGeometry {
    if (pts.length < 3) return empty();
    const g = polygonCentroid(pts);
    const u = unit(sub(pts[1], pts[0]));
    const n = { x: -u.y, y: u.x };
    const span = (d: Point) => { const ts = pts.map((p) => dot(sub(p, g), d)); return [Math.min(...ts), Math.max(...ts)] as const; };
    const [u0, u1] = span(u), [n0, n1] = span(n);
    return { segs: [lineThrough(g, u, u0, u1, overhang), lineThrough(g, n, n0, n1, overhang)], circles: [], arcs: [] };
}

/**
 * Long axis of a turned part: the mirror axis along the longest extent when the profile is
 * symmetric, otherwise (half-section) the longest straight edge with the whole profile on
 * one side of it. Extended over the full length plus overhang.
 */
export function shaftAxis(f: { segs: Seg[]; arcs: ArcF[]; circles: CircleF[] }, overhang = CENTRE_OVERHANG, tol = 1e-3): Seg | null {
    const axes = findSymmetryAxes(f, tol);
    const pts = featurePoints(f);
    if (axes.length > 0) {
        const extent = (ax: Axis) => { const u = unit(ax.dir); const ts = pts.map((p) => dot(sub(p, ax.p), u)); return Math.max(...ts) - Math.min(...ts); };
        const best = axes.slice().sort((a, b) => extent(b) - extent(a))[0];
        return axisSegment(f, best, overhang);
    }
    const edges = f.segs.slice().sort((a, b) => dist(b.a, b.b) - dist(a.a, a.b));
    for (const s of edges) {
        const u = unit(sub(s.b, s.a));
        const n = { x: -u.y, y: u.x };
        const side = pts.map((p) => dot(sub(p, s.a), n));
        if (side.every((v) => v >= -tol) || side.every((v) => v <= tol)) {
            return axisSegment(f, { p: s.a, dir: u }, overhang);
        }
    }
    return null;
}

// ─── entity helpers ────────────────────────────────────────────────────────

/** Features of the given entities (centre-line layers excluded). */
export const featuresOf = (entities: readonly CadEntity[], referenceLayerIds: readonly string[] = []) =>
    collectFeatures(entities, referenceLayerIds);

/** Hole / arc picked near `p`: the circle or arc whose curve is closest, within `tol`. */
export function pickRound(p: Point, f: { arcs: ArcF[]; circles: CircleF[] }, tol: number): { kind: 'circle'; c: CircleF } | { kind: 'arc'; a: ArcF } | null {
    let best: { kind: 'circle'; c: CircleF } | { kind: 'arc'; a: ArcF } | null = null;
    let bestD = tol;
    for (const c of f.circles) {
        const d = Math.min(Math.abs(dist(p, c.c) - c.r), dist(p, c.c));
        if (d <= bestD) { bestD = d; best = { kind: 'circle', c }; }
    }
    for (const a of f.arcs) {
        const d = Math.abs(dist(p, a.c) - a.r);
        if (d <= bestD) { bestD = d; best = { kind: 'arc', a }; }
    }
    return best;
}
