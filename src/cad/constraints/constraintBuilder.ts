/**
 * Builds constraints from the current selection, the way a sketcher user picks them:
 * whole entities are selected and the builder works out which points are meant
 * (e.g. COINCIDENT on two lines joins their nearest endpoints) and stores that choice
 * explicitly in `refs`, so the constraint never has to guess again.
 *
 * Pure module (no store, no React) — unit tested in src/tests/cad.
 */
import type { CadEntity, Point } from '../kernel/types';
import { createLineEntity } from '../kernel/types';
import { polygonVertices, rectangleCorners } from '../kernel/shapes';
import type { Constraint, ConstraintType, PointRef } from './types';
import { fixedParamsFor, measureConstraint, pointOf, SKETCH_TYPES } from './sketchSolver';

export type BuildResult =
    | { ok: true; constraint: Constraint; /** companion constraints to add with it */ extra?: Constraint[] }
    | { ok: false; reason: string };

export interface BuildOptions {
    /** Target value (mm / degrees). Defaults to the current measured value. */
    value?: number;
    /** false = reference (driven) dimension. */
    driving?: boolean;
    id?: string;
    /** Constraints already in the sketch (used to avoid adding duplicates). */
    existing?: Constraint[];
}

const newId = () => `cst_${typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10)}`;

const kind = (e: CadEntity) => e.geometry.type;
const isLine = (e: CadEntity) => kind(e) === 'LINE';
const isRound = (e: CadEntity) => kind(e) === 'CIRCLE' || kind(e) === 'ARC';
const isPoint = (e: CadEntity) => kind(e) === 'POINT';
const d2 = (a: Point, b: Point) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;

/** Endpoints a user can mean when picking an entity for a point constraint. */
function candidatePoints(e: CadEntity): { ref: PointRef | null; p: Point }[] {
    switch (kind(e)) {
        case 'POINT': return [{ ref: null, p: pointOf(e, null)! }];
        case 'LINE': return [{ ref: 'start', p: pointOf(e, 'start')! }, { ref: 'end', p: pointOf(e, 'end')! }];
        case 'ARC': return [{ ref: 'start', p: pointOf(e, 'start')! }, { ref: 'end', p: pointOf(e, 'end')! }, { ref: 'center', p: pointOf(e, 'center')! }];
        case 'CIRCLE': return [{ ref: 'center', p: pointOf(e, 'center')! }];
        default: return [];
    }
}

/** The pair of points (one per entity) closest to each other. */
function nearestPair(a: CadEntity, b: CadEntity): [PointRef | null, PointRef | null] {
    let best: [PointRef | null, PointRef | null] = [null, null];
    let bestD = Infinity;
    for (const ca of candidatePoints(a)) {
        for (const cb of candidatePoints(b)) {
            const d = d2(ca.p, cb.p);
            if (d < bestD) { bestD = d; best = [ca.ref, cb.ref]; }
        }
    }
    return best;
}

const lineDir = (e: CadEntity) => {
    const g = e.geometry as any;
    const L = Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y) || 1;
    return { x: (g.end.x - g.start.x) / L, y: (g.end.y - g.start.y) / L };
};

/** Required selection, in words, for each constraint type (also used as UI hints). */
export const CONSTRAINT_HINTS: Record<ConstraintType, string> = {
    COINCIDENT: 'Select two entities (nearest endpoints are joined) or a point and a curve',
    HORIZONTAL: 'Select one line or two points',
    VERTICAL: 'Select one line or two points',
    PARALLEL: 'Select two lines',
    COLLINEAR: 'Select two lines',
    PERPENDICULAR: 'Select two lines',
    TANGENT: 'Select a line or arc and a circle or arc',
    EQUAL_LENGTH: 'Select two lines or two circles / arcs',
    CONCENTRIC: 'Select two circles / arcs',
    FIXED: 'Select points, lines, circles or arcs',
    MIDPOINT: 'Select a point (or line endpoint) and a line',
    SYMMETRIC: 'Select two entities, then the symmetry line last',
    DISTANCE: 'Select one line, two points, a point and a line, or two parallel lines',
    ANGLE: 'Select two lines',
    RADIUS: 'Select one circle or arc',
    DIAMETER: 'Select one circle or arc',
};

/**
 * Builds a constraint of `type` from the selected entities (in selection order).
 */
export function buildConstraint(type: ConstraintType, selected: CadEntity[], opts: BuildOptions = {}): BuildResult {
    const fail = (): BuildResult => ({ ok: false, reason: CONSTRAINT_HINTS[type] });
    if (selected.length === 0) return fail();
    const nonSketch = selected.find((e) => !SKETCH_TYPES.has(kind(e)));
    if (nonSketch) {
        return {
            ok: false,
            reason: kind(nonSketch) === 'RECTANGLE' || kind(nonSketch) === 'POLYLINE'
                ? 'Convert rectangles / polylines to constrained lines first'
                : `${kind(nonSketch)} cannot be constrained`,
        };
    }
    const [a, b, k] = selected;
    const n = selected.length;
    const ids = selected.map((e) => e.id);
    const base = { id: opts.id ?? newId(), type, active: true } as const;
    const make = (entityIds: string[], refs?: (PointRef | null)[], extra: Partial<Constraint> = {}): BuildResult => ({
        ok: true,
        constraint: { ...base, entityIds, ...(refs && refs.some(Boolean) ? { refs } : {}), ...extra },
    });

    switch (type) {
        case 'COINCIDENT': {
            if (n !== 2) return fail();
            // a point and a curve: snap to the nearest end / centre when it is close compared
            // with the curve itself, otherwise put the point on the curve (point-on-object)
            if (isPoint(a) !== isPoint(b)) {
                const [pt, curve] = isPoint(a) ? [a, b] : [b, a];
                const p = pointOf(pt, null)!;
                const cands = candidatePoints(curve);
                const best = cands.reduce((m, c) => (d2(c.p, p) < d2(m.p, p) ? c : m), cands[0]);
                if (best && Math.sqrt(d2(best.p, p)) >= 3 * distanceToCurve(p, curve)) return make(ids);
            }
            const [ra, rb] = nearestPair(a, b);
            return make(ids, [ra, rb]);
        }
        case 'HORIZONTAL':
        case 'VERTICAL':
            if (n === 1 && isLine(a)) return make(ids);
            if (n === 2 && !(isLine(a) && isLine(b))) {
                const [ra, rb] = nearestPair(a, b);
                if ((isPoint(a) || ra) && (isPoint(b) || rb)) return make(ids, [ra, rb]);
            }
            return fail();
        case 'PARALLEL':
        case 'PERPENDICULAR':
        case 'COLLINEAR':
        case 'ANGLE':
            if (n !== 2 || !isLine(a) || !isLine(b)) return fail();
            if (type === 'ANGLE') return withValue(make(ids), selected, opts);
            return make(ids);
        case 'TANGENT':
            if (n !== 2 || !(isRound(a) || isRound(b)) || isPoint(a) || isPoint(b)) return fail();
            return make(ids);
        case 'EQUAL_LENGTH':
            if (n !== 2 || !((isLine(a) && isLine(b)) || (isRound(a) && isRound(b)))) return fail();
            return make(ids);
        case 'CONCENTRIC':
            if (n !== 2 || !(isRound(a) || isRound(b)) || isLine(a) || isLine(b)) return fail();
            return make(ids);
        case 'FIXED':
            return make(ids, undefined, { params: fixedParamsFor(selected) });
        case 'MIDPOINT': {
            if (n !== 2) return fail();
            const [line, other] = isLine(b) ? [b, a] : [a, b];
            if (!isLine(line)) return fail();
            if (isPoint(other)) return make([other.id, line.id]);
            // a line / arc endpoint: the one closest to the line's midpoint
            const lg = line.geometry as any;
            const mid = { x: (lg.start.x + lg.end.x) / 2, y: (lg.start.y + lg.end.y) / 2 };
            const cands = candidatePoints(other);
            if (cands.length === 0) return fail();
            const best = cands.reduce((m, c) => (d2(c.p, mid) < d2(m.p, mid) ? c : m));
            return make([other.id, line.id], [best.ref, null]);
        }
        case 'SYMMETRIC': {
            if (n !== 3 || !(isLine(k) || isPoint(k) || isRound(k))) return fail();
            if (isLine(a) && isLine(b)) {
                // pair endpoints so that each pair straddles the axis as closely as possible
                const ga = a.geometry as any, gb = b.geometry as any;
                const straight = d2(ga.start, gb.start) + d2(ga.end, gb.end);
                const cross = d2(ga.start, gb.end) + d2(ga.end, gb.start);
                return make(ids, undefined, cross < straight ? { params: [1] } : {});
            }
            const refFor = (e: CadEntity): PointRef | null => (isLine(e) ? nearestEndTo(e, k) : null);
            if (isLine(a) !== isLine(b)) return fail();
            return make(ids, [refFor(a), refFor(b), null]);
        }
        case 'DISTANCE': {
            if (n === 1) return isLine(a) ? withValue(make(ids), selected, opts) : fail();
            if (n !== 2) return fail();
            if (isLine(a) && isLine(b)) {
                const da = lineDir(a), db = lineDir(b);
                if (Math.abs(da.x * db.y - da.y * db.x) > 0.02) {
                    return { ok: false, reason: 'Lines are not parallel: add a Parallel constraint first' };
                }
                const res = withValue(make(ids), selected, opts);
                if (res.ok && !constrainedParallel(a.id, b.id, opts.existing ?? [])) {
                    res.extra = [{ id: newId(), type: 'PARALLEL', entityIds: [a.id, b.id], active: true }];
                }
                return res;
            }
            // point / centre to point / centre, or point / centre to a line
            return withValue(make(ids), selected, opts);
        }
        case 'RADIUS':
        case 'DIAMETER':
            if (n !== 1 || !isRound(a)) return fail();
            return withValue(make(ids), selected, opts);
        default:
            return fail();
    }
}

/** True when existing constraints already keep two lines parallel. */
function constrainedParallel(a: string, b: string, existing: Constraint[]): boolean {
    const has = (type: ConstraintType, ids: string[]) => existing.some((c) => c.active && c.type === type
        && c.entityIds.length === ids.length && ids.every((id) => c.entityIds.includes(id)));
    return has('PARALLEL', [a, b])
        || (has('HORIZONTAL', [a]) && has('HORIZONTAL', [b]))
        || (has('VERTICAL', [a]) && has('VERTICAL', [b]));
}

/** Distance from p to a line's carrier or a circle / arc circumference. */
function distanceToCurve(p: Point, e: CadEntity): number {
    const g = e.geometry as any;
    if (g.type === 'LINE') {
        const L = Math.hypot(g.end.x - g.start.x, g.end.y - g.start.y) || 1;
        return Math.abs((g.end.x - g.start.x) * (g.start.y - p.y) - (g.start.x - p.x) * (g.end.y - g.start.y)) / L;
    }
    if (g.type === 'CIRCLE' || g.type === 'ARC') return Math.abs(Math.hypot(p.x - g.center.x, p.y - g.center.y) - g.radius);
    return Infinity;
}

/** The endpoint of line `e` nearest to the symmetry element. */
function nearestEndTo(e: CadEntity, axis: CadEntity): PointRef {
    const g = e.geometry as any;
    const ag = axis.geometry as any;
    const ref: Point = ag.type === 'LINE' ? { x: (ag.start.x + ag.end.x) / 2, y: (ag.start.y + ag.end.y) / 2 } : (ag.center ?? { x: ag.x, y: ag.y });
    return d2(g.start, ref) <= d2(g.end, ref) ? 'start' : 'end';
}

function withValue(res: BuildResult, selected: CadEntity[], opts: BuildOptions): BuildResult {
    if (!res.ok) return res;
    const c = res.constraint;
    const byId = new Map(selected.map((e) => [e.id, e]));
    const measured = measureConstraint(c, byId);
    const value = opts.value ?? (measured !== null ? Math.round(measured * 1e6) / 1e6 : undefined);
    if (value === undefined) return { ok: false, reason: CONSTRAINT_HINTS[c.type] };
    return { ok: true, constraint: { ...c, value, ...(opts.driving === false ? { driving: false } : {}) } };
}

/**
 * Turns a RECTANGLE or POLYLINE into separate lines joined by COINCIDENT constraints
 * (an axis-aligned rectangle also gets HORIZONTAL / VERTICAL edges, a rotated one
 * PARALLEL / PERPENDICULAR), so its edges can be constrained individually.
 * Returns null for other entity types.
 */
export function toConstrainedLines(e: CadEntity): { lines: CadEntity[]; constraints: Constraint[] } | null {
    const g = e.geometry as any;
    let pts: Point[];
    let closed: boolean;
    if (g.type === 'RECTANGLE') {
        pts = rectangleCorners(g);
        closed = true;
    } else if (g.type === 'POLYLINE' && Array.isArray(g.vertices) && g.vertices.length >= 2) {
        // arc (bulge) segments have no line equivalent: leave such polylines alone (EXPLODE first)
        if (Array.isArray(g.bulges) && g.bulges.some((b: number) => Math.abs(b) > 1e-12)) return null;
        pts = g.vertices;
        closed = Boolean(g.closed) && pts.length > 2;
    } else if (g.type === 'HEXAGON') {
        // regular polygon (HEXAGON is also the N-sided POLYGON)
        pts = polygonVertices(g);
        closed = true;
    } else {
        return null;
    }
    const segs = closed ? pts.length : pts.length - 1;
    const lines: CadEntity[] = [];
    for (let i = 0; i < segs; i++) {
        const line = createLineEntity(pts[i], pts[(i + 1) % pts.length], e.layerId, e.color);
        lines.push({ ...line, isSelected: e.isSelected });
    }
    const constraints: Constraint[] = [];
    const c = (type: ConstraintType, entityIds: string[], refs?: (PointRef | null)[]) =>
        constraints.push({ id: newId(), type, entityIds, active: true, ...(refs ? { refs } : {}) });
    for (let i = 0; i < segs - (closed ? 0 : 1); i++) {
        c('COINCIDENT', [lines[i].id, lines[(i + 1) % segs].id], ['end', 'start']);
    }
    if (g.type === 'RECTANGLE') {
        const rot = g.rotation || 0;
        const axisAligned = Math.abs(Math.sin(2 * rot)) < 1e-9;
        if (axisAligned) {
            const firstHorizontal = Math.abs(Math.cos(rot)) > 0.5;
            c(firstHorizontal ? 'HORIZONTAL' : 'VERTICAL', [lines[0].id]);
            c(firstHorizontal ? 'VERTICAL' : 'HORIZONTAL', [lines[1].id]);
            c(firstHorizontal ? 'HORIZONTAL' : 'VERTICAL', [lines[2].id]);
            c(firstHorizontal ? 'VERTICAL' : 'HORIZONTAL', [lines[3].id]);
        } else {
            c('PERPENDICULAR', [lines[0].id, lines[1].id]);
            c('PARALLEL', [lines[0].id, lines[2].id]);
            c('PARALLEL', [lines[1].id, lines[3].id]);
        }
    }
    if (g.type === 'HEXAGON') {
        // equal sides keep the polygon equilateral; angles stay free until dimensioned
        for (let i = 1; i < segs; i++) c('EQUAL_LENGTH', [lines[0].id, lines[i].id]);
    }
    return { lines, constraints };
}

/**
 * Smart Dimension (SolidWorks-style) for the 2D CAD: picks the dimension type from the
 * selection — line → length; circle → Ø; arc → R; two lines → distance when parallel,
 * angle otherwise; point / centre + line → perpendicular distance; two points / centres →
 * aligned distance.
 */
export function buildSmartDimension(selected: CadEntity[], opts: BuildOptions = {}): BuildResult {
    const [a, b] = selected;
    if (selected.length === 1) {
        if (isLine(a)) return buildConstraint('DISTANCE', selected, opts);
        if (kind(a) === 'CIRCLE') return buildConstraint('DIAMETER', selected, opts);
        if (kind(a) === 'ARC') return buildConstraint('RADIUS', selected, opts);
    }
    if (selected.length === 2) {
        if (isLine(a) && isLine(b)) {
            const da = lineDir(a), db = lineDir(b);
            const parallel = Math.abs(da.x * db.y - da.y * db.x) <= 0.02;
            return buildConstraint(parallel ? 'DISTANCE' : 'ANGLE', selected, opts);
        }
        return buildConstraint('DISTANCE', selected, opts);
    }
    return { ok: false, reason: 'Select one line / circle / arc, or two entities' };
}
