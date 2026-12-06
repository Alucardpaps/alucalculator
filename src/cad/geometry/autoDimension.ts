/**
 * AluCAD 2D — automatic dimensioning (pure).
 *
 * Methodology (Normative Tier for the rules, Heuristic Tier for the recognisers):
 * ISO 129-1:2018 dimensioning practice —
 *   - each feature is dimensioned once (no redundant chains); overall extents always shown;
 *   - linear sizes as baseline (parallel) dimensioning from one datum corner (§ 8.2);
 *   - full circles by Ø, arcs / fillets / slot ends by R; equal features by "n×" (§ 9.2);
 *   - hole positions from the datum, or on their pitch circle (PCD) when they form one,
 *     with "EQS" when equally spaced;
 *   - angles for edges that are neither horizontal nor vertical;
 *   - dimensions outside the outline, stacked at even spacing, read from the bottom or
 *     the right (text orientation is handled by dimensionPrimitives / readableAngle).
 * Recognisers (profile extents, hole grouping, bolt-circle detection, layout) are
 * deterministic analytic geometry; regression tests: src/tests/cad-auto-dimension.test.ts.
 *
 * The result is a list of plain dimension / leader specs. AutoDimensionTool turns them into
 * ordinary DIMENSION and LEADER entities: annotation only (reference, non-driving), never
 * PlaneGCS constraints, so they cannot over-constrain the sketch.
 */

import type { CadEntity, Point } from '../kernel/types';
import { rectangleCorners, polygonVertices, ccwSweep } from '../kernel/shapes';

// ─── output ─────────────────────────────────────────────────────────────────

export type AutoDimRole =
    | 'overall-width' | 'overall-height' | 'overall-diameter'
    | 'edge-x' | 'edge-y'
    | 'hole-x' | 'hole-y'
    | 'hole-diameter' | 'radius' | 'pcd' | 'angle';

export interface LinearDimSpec {
    kind: 'linear';
    role: AutoDimRole;
    start: Point;
    end: Point;
    /** a point on the dimension line (sets the offset, like the DIMENSION tool) */
    textPoint: Point;
    value: number;
    text: string;
}

export interface LeaderSpec {
    kind: 'leader';
    role: AutoDimRole;
    /** arrow tip, on the feature */
    start: Point;
    /** leader elbow; the text sits on the shoulder after it */
    end: Point;
    text: string;
    value: number;
}

export type AutoDimSpec = LinearDimSpec | LeaderSpec;

export interface AutoDimOptions {
    /** layers whose entities are reference geometry (centre lines) and never dimensioned */
    referenceLayerIds?: readonly string[];
    /** distance of the first dimension row from the outline (mm) */
    firstOffset?: number;
    /** spacing between stacked rows (mm) */
    rowSpacing?: number;
    /** geometric tolerance (mm) */
    tol?: number;
}

// ─── recognised structure ───────────────────────────────────────────────────

export interface Seg { a: Point; b: Point }
export interface ArcF { c: Point; r: number; start: number; end: number }
export interface CircleF { c: Point; r: number }
export interface Box { minX: number; minY: number; maxX: number; maxY: number }

export interface HoleGroup {
    r: number;
    holes: CircleF[];
    /** set when the holes lie on one pitch circle around a profile centre */
    pcd?: { c: Point; r: number; equallySpaced: boolean };
}

export interface Shape2D {
    segs: Seg[];
    arcs: ArcF[];
    circles: CircleF[];
    /** extents of the outline (segments + arcs, or the outer circle) */
    box: Box | null;
    /** outer circle when the profile is round (flange) */
    outerCircle: CircleF | null;
    /** circles concentric with the outer circle (bores) */
    bores: CircleF[];
    holeGroups: HoleGroup[];
}

const TAU = Math.PI * 2;
const dist = (a: Point, b: Point) => Math.hypot(a.x - b.x, a.y - b.y);
const near = (a: number, b: number, tol: number) => Math.abs(a - b) <= tol;
const samePt = (a: Point, b: Point, tol: number) => dist(a, b) <= tol;

/** "12", "12.5", "12.35" — up to 2 decimals, no trailing zeros. */
export function fmtLen(v: number): string {
    const r = Math.round(v * 100) / 100;
    return String(Object.is(r, -0) ? 0 : r);
}

function arcPoint(a: ArcF, ang: number): Point {
    return { x: a.c.x + a.r * Math.cos(ang), y: a.c.y + a.r * Math.sin(ang) };
}

function onArc(a: ArcF, ang: number): boolean {
    const sweep = ccwSweep(a.start, a.end);
    let rel = (ang - a.start) % TAU;
    if (rel < 0) rel += TAU;
    return rel <= sweep + 1e-9;
}

/** Points that bound an arc: its ends plus the quadrant points inside its sweep. */
function arcExtremes(a: ArcF): Point[] {
    const pts = [arcPoint(a, a.start), arcPoint(a, a.end)];
    for (const q of [0, Math.PI / 2, Math.PI, 1.5 * Math.PI]) if (onArc(a, q)) pts.push(arcPoint(a, q));
    return pts;
}

function boxOf(points: Point[]): Box | null {
    if (points.length === 0) return null;
    const b = { minX: Infinity, minY: Infinity, maxX: -Infinity, maxY: -Infinity };
    for (const p of points) {
        b.minX = Math.min(b.minX, p.x); b.maxX = Math.max(b.maxX, p.x);
        b.minY = Math.min(b.minY, p.y); b.maxY = Math.max(b.maxY, p.y);
    }
    return b;
}

/** Decompose entities into segments, arcs and circles (dimensions, text, centre lines skipped). */
export function collectFeatures(entities: readonly CadEntity[], referenceLayerIds: readonly string[] = []): { segs: Seg[]; arcs: ArcF[]; circles: CircleF[] } {
    const segs: Seg[] = [], arcs: ArcF[] = [], circles: CircleF[] = [];
    const ring = (pts: Point[], closed: boolean) => {
        for (let i = 0; i < pts.length - 1; i++) segs.push({ a: pts[i], b: pts[i + 1] });
        if (closed && pts.length > 2) segs.push({ a: pts[pts.length - 1], b: pts[0] });
    };
    for (const e of entities) {
        if (e.isVisible === false || referenceLayerIds.includes(e.layerId)) continue;
        const g = e.geometry as any;
        switch (g.type) {
            case 'LINE': segs.push({ a: g.start, b: g.end }); break;
            case 'POLYLINE': ring(g.vertices ?? [], Boolean(g.closed)); break;
            case 'RECTANGLE': ring(rectangleCorners(g), true); break;
            case 'HEXAGON': case 'POLYGON': ring(polygonVertices(g), true); break;
            case 'CIRCLE': if (g.radius > 0) circles.push({ c: g.center, r: g.radius }); break;
            case 'ARC': {
                if (!(g.radius > 0)) break;
                const sweep = ccwSweep(g.startAngle, g.endAngle);
                if (sweep >= TAU - 1e-9) circles.push({ c: g.center, r: g.radius });
                else arcs.push({ c: g.center, r: g.radius, start: g.startAngle, end: g.endAngle });
                break;
            }
        }
    }
    return { segs: segs.filter((s) => dist(s.a, s.b) > 1e-9), arcs, circles };
}

/** Group circles of equal radius (largest group first, then larger radius). */
export function groupEqualCircles(circles: readonly CircleF[], tol = 1e-3): CircleF[][] {
    const groups: CircleF[][] = [];
    for (const c of circles) {
        const g = groups.find((gr) => near(gr[0].r, c.r, tol));
        if (g) g.push(c); else groups.push([c]);
    }
    return groups.sort((a, b) => b.length - a.length || b[0].r - a[0].r);
}

/**
 * Bolt circle: ≥ 3 equal holes whose centres are equidistant from `centre`.
 * Returns the pitch radius and whether the holes are equally spaced.
 */
export function detectBoltCircle(holes: readonly CircleF[], centre: Point, tol = 1e-3): { r: number; equallySpaced: boolean } | null {
    if (holes.length < 3) return null;
    const r = dist(holes[0].c, centre);
    if (r <= tol) return null;
    if (!holes.every((h) => near(dist(h.c, centre), r, Math.max(tol, r * 1e-6)))) return null;
    const angs = holes.map((h) => Math.atan2(h.c.y - centre.y, h.c.x - centre.x)).sort((a, b) => a - b);
    const step = TAU / holes.length;
    const equallySpaced = angs.every((a, i) => {
        const next = i + 1 < angs.length ? angs[i + 1] : angs[0] + TAU;
        return near(next - a, step, 1e-3);
    });
    return { r, equallySpaced };
}

/** Recognise the profile, bores and hole groups of a 2D shape. */
export function analyzeShape(entities: readonly CadEntity[], opts: AutoDimOptions = {}): Shape2D {
    const tol = opts.tol ?? 1e-3;
    const { segs, arcs, circles } = collectFeatures(entities, opts.referenceLayerIds);

    let box: Box | null = null;
    let outerCircle: CircleF | null = null;
    const pts: Point[] = [];
    for (const s of segs) pts.push(s.a, s.b);
    for (const a of arcs) pts.push(...arcExtremes(a));
    let rest = circles.slice();

    if (pts.length > 0) {
        box = boxOf(pts);
    } else if (circles.length > 0) {
        // round profile: the largest circle that contains all others
        const big = circles.reduce((m, c) => (c.r > m.r ? c : m));
        if (circles.every((c) => c === big || dist(c.c, big.c) + c.r <= big.r + tol)) {
            outerCircle = big;
            rest = circles.filter((c) => c !== big);
            box = { minX: big.c.x - big.r, maxX: big.c.x + big.r, minY: big.c.y - big.r, maxY: big.c.y + big.r };
        } else {
            box = boxOf(circles.flatMap((c) => [{ x: c.c.x - c.r, y: c.c.y - c.r }, { x: c.c.x + c.r, y: c.c.y + c.r }]));
        }
    }

    const centre = outerCircle?.c ?? null;
    const bores = centre ? rest.filter((c) => samePt(c.c, centre, tol)) : [];
    const holes = rest.filter((c) => !bores.includes(c));

    // profile centres a bolt circle can be around: the round profile, or a bore / arc centre
    const pitchCentres: Point[] = [];
    if (centre) pitchCentres.push(centre);
    for (const c of circles) if (!pitchCentres.some((p) => samePt(p, c.c, tol))) pitchCentres.push(c.c);

    const holeGroups: HoleGroup[] = groupEqualCircles(holes, tol).map((g) => {
        const group: HoleGroup = { r: g[0].r, holes: g };
        for (const pc of pitchCentres) {
            if (g.some((h) => samePt(h.c, pc, tol))) continue;
            const bc = detectBoltCircle(g, pc, tol);
            if (bc) { group.pcd = { c: pc, ...bc }; break; }
        }
        return group;
    });

    return { segs, arcs, circles, box, outerCircle, bores, holeGroups };
}

// ─── dimension planning ────────────────────────────────────────────────────

function uniqueSorted(values: number[], tol: number): number[] {
    const out: number[] = [];
    for (const v of values.slice().sort((a, b) => a - b)) if (!out.length || !near(out[out.length - 1], v, tol)) out.push(v);
    return out;
}

/**
 * Plan a non-redundant ISO 129-1 dimension set for the given entities.
 * Layout: overall width + edge x-coordinates below, overall height + edge y-coordinates on
 * the right, hole x-positions above, hole y-positions on the left; one dimension per row,
 * shortest nearest the outline. Callouts (Ø, R, PCD) are leaders.
 */
export function planAutoDimensions(entities: readonly CadEntity[], opts: AutoDimOptions = {}): AutoDimSpec[] {
    const tol = opts.tol ?? 1e-3;
    const first = opts.firstOffset ?? 10;
    const step = opts.rowSpacing ?? 8;
    const shape = analyzeShape(entities, opts);
    const box = shape.box;
    if (!box) return [];
    const out: AutoDimSpec[] = [];
    const cx = (box.minX + box.maxX) / 2, cy = (box.minY + box.maxY) / 2;

    // row helpers: each side keeps its own row counter
    const rows = { bottom: 0, right: 0, top: 0, left: 0 };
    const hDim = (side: 'bottom' | 'top', role: AutoDimRole, x1: number, x2: number, y: number) => {
        const lineY = side === 'bottom' ? box.minY - first - step * rows.bottom++ : box.maxY + first + step * rows.top++;
        const v = Math.abs(x2 - x1);
        out.push({ kind: 'linear', role, start: { x: Math.min(x1, x2), y }, end: { x: Math.max(x1, x2), y }, textPoint: { x: (x1 + x2) / 2, y: lineY }, value: v, text: fmtLen(v) });
    };
    const vDim = (side: 'right' | 'left', role: AutoDimRole, y1: number, y2: number, x: number) => {
        const lineX = side === 'right' ? box.maxX + first + step * rows.right++ : box.minX - first - step * rows.left++;
        const v = Math.abs(y2 - y1);
        out.push({ kind: 'linear', role, start: { x, y: Math.min(y1, y2) }, end: { x, y: Math.max(y1, y2) }, textPoint: { x: lineX, y: (y1 + y2) / 2 }, value: v, text: fmtLen(v) });
    };

    // ── outline: edge coordinates (baseline from the datum corner), then overall extents
    if (shape.outerCircle) {
        const o = shape.outerCircle;
        out.push(diameterLeader('overall-diameter', o, `Ø${fmtLen(2 * o.r)}`, { x: cx, y: cy }, true));
        for (const b of shape.bores) out.push(diameterLeader('hole-diameter', b, `Ø${fmtLen(2 * b.r)}`, { x: cx, y: cy }, false, Math.PI / 4 + Math.PI));
    } else {
        const arcEnds = shape.arcs.flatMap((a) => [arcPoint(a, a.start), arcPoint(a, a.end)]);
        const vertices = shape.segs.flatMap((s) => [s.a, s.b]).filter((p) => !arcEnds.some((q) => samePt(p, q, 1e-6 + tol)));
        const xs = uniqueSorted(vertices.map((p) => p.x), tol).filter((x) => !near(x, box.minX, tol) && !near(x, box.maxX, tol));
        const ys = uniqueSorted(vertices.map((p) => p.y), tol).filter((y) => !near(y, box.minY, tol) && !near(y, box.maxY, tol));
        for (const x of xs) hDim('bottom', 'edge-x', box.minX, x, box.minY);
        hDim('bottom', 'overall-width', box.minX, box.maxX, box.minY);
        for (const y of ys) vDim('right', 'edge-y', box.minY, y, box.maxX);
        vDim('right', 'overall-height', box.minY, box.maxY, box.maxX);

        // angles of slanted edges, against the horizontal
        for (const s of shape.segs) {
            const ang = Math.atan2(s.b.y - s.a.y, s.b.x - s.a.x);
            const deg = Math.abs(((ang * 180) / Math.PI) % 180);
            const acute = Math.min(deg, 180 - deg);
            if (acute < 0.5 || acute > 89.5) continue;
            const apex = s.a.y <= s.b.y ? s.a : s.b;
            const other = apex === s.a ? s.b : s.a;
            const L = Math.min(dist(s.a, s.b) * 0.5, 15);
            const ux = (other.x - apex.x) / dist(apex, other), uy = (other.y - apex.y) / dist(apex, other);
            const onLeg = { x: apex.x + ux * L, y: apex.y + uy * L };
            const onRef = { x: apex.x + Math.sign(ux || 1) * L, y: apex.y };
            out.push({ kind: 'linear', role: 'angle', start: onRef, end: onLeg, textPoint: { x: (onRef.x + onLeg.x) / 2, y: (onRef.y + onLeg.y) / 2 }, value: acute, text: `${fmtLen(acute)}°` });
        }
    }

    // ── arcs (fillets, slot ends): grouped radius callouts
    for (const g of groupArcsByRadius(shape.arcs, tol)) {
        const a = g[0];
        // leave the arc diagonally (45° / 135°) so the text clears the side dimension rows
        const mid = [Math.PI / 4, (3 * Math.PI) / 4, -Math.PI / 4, (-3 * Math.PI) / 4].find((q) => onArc(a, q))
            ?? a.start + ccwSweep(a.start, a.end) / 2;
        const tip = arcPoint(a, mid);
        const dir = { x: Math.cos(mid), y: Math.sin(mid) };
        const len = Math.max(6, a.r * 0.6);
        out.push({ kind: 'leader', role: 'radius', start: tip, end: { x: tip.x + dir.x * len, y: tip.y + dir.y * len }, text: `${g.length > 1 ? `${g.length}× ` : ''}R${fmtLen(a.r)}`, value: a.r });
    }

    // ── holes: one callout per group of equal holes, positions from the datum or a PCD
    const holeXs: Array<{ x: number; y: number }> = [];
    const holeYs: Array<{ x: number; y: number }> = [];
    for (const g of shape.holeGroups) {
        const n = g.holes.length;
        const eqs = g.pcd?.equallySpaced ? ' EQS' : '';
        // representative hole: top-right one; callout points toward the profile centre
        const rep = g.holes.slice().sort((p, q) => q.c.y - p.c.y || q.c.x - p.c.x)[0];
        out.push(diameterLeader('hole-diameter', rep, `${n > 1 ? `${n}× ` : ''}Ø${fmtLen(2 * rep.r)}${eqs}`, { x: cx, y: cy }, false));
        if (g.pcd) {
            const pc: CircleF = { c: g.pcd.c, r: g.pcd.r };
            // the pitch circle callout, at 225° so it stays clear of the hole callout
            out.push(diameterLeader('pcd', pc, `PCD Ø${fmtLen(2 * g.pcd.r)}`, { x: cx, y: cy }, false, 1.25 * Math.PI));
        } else if (!shape.outerCircle) {
            for (const h of g.holes) { holeXs.push(h.c); holeYs.push(h.c); }
        }
    }
    const hx = uniqueSorted(holeXs.map((p) => p.x), tol);
    for (const x of hx) {
        const topHole = holeXs.filter((p) => near(p.x, x, tol)).sort((a, b) => b.y - a.y)[0];
        hDim('top', 'hole-x', box.minX, x, topHole.y);
    }
    const hy = uniqueSorted(holeYs.map((p) => p.y), tol);
    for (const y of hy) {
        const leftHole = holeYs.filter((p) => near(p.y, y, tol)).sort((a, b) => a.x - b.x)[0];
        vDim('left', 'hole-y', box.minY, y, leftHole.x);
    }
    return out;
}

function groupArcsByRadius(arcs: readonly ArcF[], tol: number): ArcF[][] {
    const groups: ArcF[][] = [];
    for (const a of arcs) {
        const g = groups.find((gr) => near(gr[0].r, a.r, tol));
        if (g) g.push(a); else groups.push([a]);
    }
    return groups;
}

/**
 * Leader on a circle at angle `at` (default: toward `towards`, i.e. into the part for holes,
 * or 45° outward for an outer profile).
 */
function diameterLeader(role: AutoDimRole, c: CircleF, text: string, towards: Point, outward: boolean, at?: number): LeaderSpec {
    let ang: number;
    if (at !== undefined) ang = at;
    else if (outward) ang = Math.PI / 4;
    else {
        const d = dist(c.c, towards);
        ang = d > 1e-9 ? Math.atan2(towards.y - c.c.y, towards.x - c.c.x) : Math.PI / 4;
    }
    const dir = { x: Math.cos(ang), y: Math.sin(ang) };
    const tip = { x: c.c.x + dir.x * c.r, y: c.c.y + dir.y * c.r };
    const len = outward ? Math.max(10, c.r * 0.3) : 6;
    return { kind: 'leader', role, start: tip, end: { x: tip.x + dir.x * len, y: tip.y + dir.y * len }, text, value: 2 * c.r };
}

// ─── overlap checking (used by tests and the command's self-check) ─────────

/** Axis-aligned box covering a linear dimension's line, arrows and text band. */
export function linearDimBox(d: LinearDimSpec, textHeight = 3.5, gap = 1): Box {
    const len = dist(d.start, d.end) || 1;
    const ux = (d.end.x - d.start.x) / len, uy = (d.end.y - d.start.y) / len;
    const nx = -uy, ny = ux;
    const off = (d.textPoint.x - d.start.x) * nx + (d.textPoint.y - d.start.y) * ny;
    const d1 = { x: d.start.x + nx * off, y: d.start.y + ny * off };
    const d2 = { x: d.end.x + nx * off, y: d.end.y + ny * off };
    // ISO 129 text sits above a horizontal line, left of a vertical one (readable from the right)
    const ang = Math.atan2(uy, ux);
    const up = Math.abs(Math.sin(ang)) > Math.SQRT1_2 ? { x: -1, y: 0 } : { x: 0, y: 1 };
    const band = textHeight + gap;
    const b = boxOf([d1, d2, { x: d1.x + up.x * band, y: d1.y + up.y * band }, { x: d2.x + up.x * band, y: d2.y + up.y * band }])!;
    return b;
}

/** Box of a leader's text on its shoulder. */
export function leaderTextBox(l: LeaderSpec, textHeight = 3.5, shoulder = 6, charW = 0.62): Box {
    const right = l.end.x >= l.start.x;
    const w = l.text.length * textHeight * charW;
    const x0 = right ? l.end.x + 1 : l.end.x - 1 - w;
    return { minX: Math.min(x0, l.end.x), maxX: Math.max(x0 + w, l.end.x + (right ? shoulder : -shoulder)), minY: l.end.y, maxY: l.end.y + 1 + textHeight };
}

export const boxesOverlap = (a: Box, b: Box, eps = 1e-6) =>
    a.minX < b.maxX - eps && b.minX < a.maxX - eps && a.minY < b.maxY - eps && b.minY < a.maxY - eps;
