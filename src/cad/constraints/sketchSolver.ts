/**
 * Sketch constraint solving for the 2D CAD — the single solver path.
 *
 * Maps AluCAD entities (POINT, LINE, CIRCLE, ARC) and constraints onto FreeCAD's PlaneGCS
 * (via @salusoft89/planegcs), solves, and maps the solution back. Pure module: it does not
 * load the WASM itself — callers hand in a `GcsWrapper` (browser: SolverWrapper.ts,
 * tests: a Node loader), so it can be unit-tested and stays out of the SSR bundle.
 *
 * Methodology — Scientific Tier: PlaneGCS (FreeCAD Sketcher solver, LGPL), DogLeg
 * trust-region least squares with QR rank diagnosis for degrees of freedom and
 * conflicting / redundant constraint detection.
 *
 * Honesty rules:
 *  - On conflict or solver failure the geometry is left untouched and the conflicting
 *    constraint ids are reported, never silently dropped.
 *  - Constraint/entity combinations that cannot be expressed are reported as unsupported.
 *  - Reference (driven) dimensions are never sent to the solver; they are measured.
 */

import type { CadEntity, Point } from '../kernel/types';
import type { Constraint, PointRef } from './types';
import { DIMENSIONAL_TYPES } from './types';

type Prim = { id: string; type: string; [key: string]: unknown };

/** The subset of planegcs' GcsWrapper this module uses. */
export interface GcsLike {
    clear_data(): void;
    push_primitives_and_params(objects: Prim[]): void;
    solve(): number;
    apply_solution(): void;
    get_gcs_conflicting_constraints(): string[];
    get_gcs_redundant_constraints(): string[];
    sketch_index: { get_primitives(): Prim[] };
}

export type SketchSolveStatus = 'empty' | 'solved' | 'redundant' | 'conflict' | 'failed';

export interface SketchSolveReport {
    status: SketchSolveStatus;
    /** Remaining degrees of freedom of all sketch geometry (POINT/LINE/CIRCLE/ARC). */
    dof: number;
    /** Constraint ids PlaneGCS identified as contradicting each other. */
    conflicting: string[];
    /** Constraint ids that are consistent but say nothing new (over-constrained). */
    redundant: string[];
    /** Constraints that could not be expressed for the selected entities. */
    unsupported: { id: string; reason: string }[];
    /** Constraints still not met after solving (verified independently of PlaneGCS). */
    unsatisfied: string[];
    /** Current measured value of every dimensional constraint (mm / degrees). */
    measured: Record<string, number>;
}

export interface SketchSolveResult {
    entities: CadEntity[];
    /** Ids of entities whose geometry changed. */
    changedIds: string[];
    report: SketchSolveReport;
}

const SOLVE_SUCCESS = 0;
const SOLVE_CONVERGED = 1;
const DEG = Math.PI / 180;
/** Geometry changes below this (mm / rad) are treated as "unchanged" to avoid churn. */
const CHANGE_EPS = 1e-9;

export const SKETCH_TYPES = new Set(['POINT', 'LINE', 'CIRCLE', 'ARC']);

/** Free parameters of one sketch entity (PlaneGCS counting). */
export function entityDof(e: CadEntity): number {
    if (e.isFixed) return 0;
    switch (e.geometry.type) {
        case 'POINT': return 2;
        case 'LINE': return 4;
        case 'CIRCLE': return 3;
        case 'ARC': return 5;
        default: return 0;
    }
}

export function countSketchDof(entities: CadEntity[]): number {
    let n = 0;
    for (const e of entities) n += entityDof(e);
    return n;
}

// ─────────────────────────────────────────────────────────────────────────────
// Geometry helpers
// ─────────────────────────────────────────────────────────────────────────────

const pid = (entityId: string, part: 's' | 'e' | 'c') => `${entityId}#${part}`;

/** Solver point id for an entity / point ref, or null if the entity has no such point. */
function pointId(e: CadEntity, ref: PointRef | null | undefined): string | null {
    const t = e.geometry.type;
    if (t === 'POINT') return e.id;
    if (t === 'LINE') return ref === 'start' ? pid(e.id, 's') : ref === 'end' ? pid(e.id, 'e') : null;
    if (t === 'CIRCLE') return ref === 'center' ? pid(e.id, 'c') : null;
    if (t === 'ARC') {
        if (ref === 'start') return pid(e.id, 's');
        if (ref === 'end') return pid(e.id, 'e');
        if (ref === 'center') return pid(e.id, 'c');
    }
    return null;
}

/** World position of an entity point ref. */
export function pointOf(e: CadEntity, ref: PointRef | null | undefined): Point | null {
    const g = e.geometry as any;
    switch (g.type) {
        case 'POINT': return { x: g.x, y: g.y };
        case 'LINE': return ref === 'start' ? g.start : ref === 'end' ? g.end : null;
        case 'CIRCLE': return ref === 'center' ? g.center : null;
        case 'ARC':
            if (ref === 'center') return g.center;
            if (ref === 'start') return { x: g.center.x + g.radius * Math.cos(g.startAngle), y: g.center.y + g.radius * Math.sin(g.startAngle) };
            if (ref === 'end') return { x: g.center.x + g.radius * Math.cos(g.endAngle), y: g.center.y + g.radius * Math.sin(g.endAngle) };
            return null;
        default: return null;
    }
}

/** True when the entity acts as a single point for this constraint slot. */
function isPointSlot(e: CadEntity, ref: PointRef | null | undefined): boolean {
    return e.geometry.type === 'POINT' || !!ref;
}

/** Centre point id of a circle / arc / point, used by CONCENTRIC and centre distances. */
function centerId(e: CadEntity): string | null {
    const t = e.geometry.type;
    if (t === 'CIRCLE' || t === 'ARC') return pid(e.id, 'c');
    if (t === 'POINT') return e.id;
    return null;
}

function centerOf(e: CadEntity): Point | null {
    const g = e.geometry as any;
    if (g.type === 'CIRCLE' || g.type === 'ARC') return g.center;
    if (g.type === 'POINT') return { x: g.x, y: g.y };
    return null;
}

const dist = (a: Point, b: Point) => Math.hypot(b.x - a.x, b.y - a.y);

function pointLineDistance(p: Point, a: Point, b: Point): number {
    const L = dist(a, b);
    if (L < 1e-12) return dist(p, a);
    return Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / L;
}

/** Signed angle (rad) from line 1's direction to line 2's direction, in (-π, π]. */
function signedLineAngle(l1: any, l2: any): number {
    const a1 = Math.atan2(l1.end.y - l1.start.y, l1.end.x - l1.start.x);
    const a2 = Math.atan2(l2.end.y - l2.start.y, l2.end.x - l2.start.x);
    let d = a2 - a1;
    while (d <= -Math.PI) d += 2 * Math.PI;
    while (d > Math.PI) d -= 2 * Math.PI;
    return d;
}

/**
 * Measures what a dimensional constraint currently reads on the geometry
 * (mm, or degrees for ANGLE). Returns null when it cannot be measured.
 */
export function measureConstraint(c: Constraint, byId: Map<string, CadEntity>): number | null {
    const ents = c.entityIds.map((id) => byId.get(id));
    if (ents.some((e) => !e)) return null;
    const [a, b] = ents as CadEntity[];
    const [ra, rb] = c.refs ?? [];
    switch (c.type) {
        case 'RADIUS':
        case 'DIAMETER': {
            const g = a.geometry as any;
            if (g.type !== 'CIRCLE' && g.type !== 'ARC') return null;
            return c.type === 'RADIUS' ? g.radius : 2 * g.radius;
        }
        case 'ANGLE': {
            if (!b || a.geometry.type !== 'LINE' || b.geometry.type !== 'LINE') return null;
            return Math.abs(signedLineAngle(a.geometry, b.geometry)) / DEG;
        }
        case 'DISTANCE': {
            if (!b) {
                const g = a.geometry as any;
                return g.type === 'LINE' ? dist(g.start, g.end) : null;
            }
            const pa = isPointSlot(a, ra) ? pointOf(a, ra) : centerOf(a);
            const pb = isPointSlot(b, rb) ? pointOf(b, rb) : centerOf(b);
            if (pa && pb) return dist(pa, pb);
            const ga = a.geometry as any, gb = b.geometry as any;
            if (pa && gb.type === 'LINE') return pointLineDistance(pa, gb.start, gb.end);
            if (pb && ga.type === 'LINE') return pointLineDistance(pb, ga.start, ga.end);
            if (ga.type === 'LINE' && gb.type === 'LINE') return pointLineDistance(ga.start, gb.start, gb.end);
            return null;
        }
        default:
            return null;
    }
}

/** Where a constraint's glyph / dimension value is drawn (world coords). */
export function constraintAnchor(c: Constraint, byId: Map<string, CadEntity>): Point | null {
    const ents = c.entityIds.map((id) => byId.get(id)).filter(Boolean) as CadEntity[];
    if (ents.length === 0) return null;
    const refs = c.refs ?? [];
    const pts: Point[] = [];
    ents.forEach((e, i) => {
        const g = e.geometry as any;
        const p = refs[i] ? pointOf(e, refs[i]) : null;
        if (p) pts.push(p);
        else if (g.type === 'LINE') pts.push({ x: (g.start.x + g.end.x) / 2, y: (g.start.y + g.end.y) / 2 });
        else if (g.type === 'CIRCLE' || g.type === 'ARC') {
            // radius / diameter labels sit on the rim, everything else at the centre
            if (c.type === 'RADIUS' || c.type === 'DIAMETER') pts.push({ x: g.center.x + g.radius * Math.SQRT1_2, y: g.center.y + g.radius * Math.SQRT1_2 });
            else pts.push(g.center);
        } else if (g.type === 'POINT') pts.push({ x: g.x, y: g.y });
    });
    if (pts.length === 0) return null;
    // geometric glyphs of 1-entity constraints sit on the entity; multi-entity ones on the first
    if (DIMENSIONAL_TYPES.includes(c.type) && pts.length > 1) {
        return { x: pts.reduce((s, p) => s + p.x, 0) / pts.length, y: pts.reduce((s, p) => s + p.y, 0) / pts.length };
    }
    return pts[0];
}

// ─────────────────────────────────────────────────────────────────────────────
// Entity → primitives
// ─────────────────────────────────────────────────────────────────────────────

function pushEntity(prims: Prim[], e: CadEntity, fixedPoints: Set<string>) {
    const g = e.geometry as any;
    const fx = (id: string) => !!e.isFixed || fixedPoints.has(id);
    switch (g.type) {
        case 'POINT':
            prims.push({ id: e.id, type: 'point', x: g.x, y: g.y, fixed: fx(e.id) });
            break;
        case 'LINE':
            prims.push({ id: pid(e.id, 's'), type: 'point', x: g.start.x, y: g.start.y, fixed: fx(pid(e.id, 's')) });
            prims.push({ id: pid(e.id, 'e'), type: 'point', x: g.end.x, y: g.end.y, fixed: fx(pid(e.id, 'e')) });
            prims.push({ id: e.id, type: 'line', p1_id: pid(e.id, 's'), p2_id: pid(e.id, 'e') });
            break;
        case 'CIRCLE':
            prims.push({ id: pid(e.id, 'c'), type: 'point', x: g.center.x, y: g.center.y, fixed: fx(pid(e.id, 'c')) });
            prims.push({ id: e.id, type: 'circle', c_id: pid(e.id, 'c'), radius: g.radius });
            break;
        case 'ARC': {
            const s = pointOf(e, 'start')!, en = pointOf(e, 'end')!;
            // planegcs arcs run counter-clockwise from start_angle to end_angle (same as AluCAD)
            let end = g.endAngle;
            while (end <= g.startAngle) end += 2 * Math.PI;
            prims.push({ id: pid(e.id, 'c'), type: 'point', x: g.center.x, y: g.center.y, fixed: fx(pid(e.id, 'c')) });
            prims.push({ id: pid(e.id, 's'), type: 'point', x: s.x, y: s.y, fixed: fx(pid(e.id, 's')) });
            prims.push({ id: pid(e.id, 'e'), type: 'point', x: en.x, y: en.y, fixed: fx(pid(e.id, 'e')) });
            prims.push({
                id: e.id, type: 'arc', c_id: pid(e.id, 'c'), start_id: pid(e.id, 's'), end_id: pid(e.id, 'e'),
                radius: g.radius, start_angle: g.startAngle, end_angle: end,
            });
            prims.push({ id: `${e.id}#rules`, type: 'arc_rules', a_id: e.id });
            break;
        }
    }
}

const isLine = (e?: CadEntity) => e?.geometry.type === 'LINE';
const isCircle = (e?: CadEntity) => e?.geometry.type === 'CIRCLE';
const isArc = (e?: CadEntity) => e?.geometry.type === 'ARC';
const isRound = (e?: CadEntity) => isCircle(e) || isArc(e);

/** Ids of the solver points a FIXED constraint anchors, in params order. */
export function fixedPointRefs(e: CadEntity): PointRef[] | null {
    switch (e.geometry.type) {
        case 'POINT': return [null as unknown as PointRef];
        case 'LINE': return ['start', 'end'];
        case 'CIRCLE': return ['center'];
        case 'ARC': return ['center', 'start', 'end'];
        default: return null;
    }
}

/** Points a FIXED constraint anchors on one entity: the given ref only, or all of them. */
function fixedRefsFor(e: CadEntity, ref: PointRef | null | undefined): PointRef[] {
    if (ref && e.geometry.type !== 'POINT') return [ref];
    return fixedPointRefs(e) ?? [];
}

/** Anchor values to store on a FIXED constraint for the given entities (and optional refs). */
export function fixedParamsFor(entities: CadEntity[], refs: (PointRef | null | undefined)[] = []): number[] {
    const out: number[] = [];
    entities.forEach((e, i) => {
        for (const r of fixedRefsFor(e, refs[i])) {
            const p = pointOf(e, r)!;
            out.push(p.x, p.y);
        }
        if (e.geometry.type === 'CIRCLE' && !refs[i]) out.push((e.geometry as any).radius);
    });
    return out;
}

/**
 * Translates one constraint into PlaneGCS constraint primitives.
 * Returns an error string when the combination is not supported.
 */
function mapConstraint(c: Constraint, ents: CadEntity[]): Prim[] | string {
    const refs = c.refs ?? [];
    const [a, b, k] = ents;
    const [ra, rb, rk] = refs;
    const id = c.id;
    const n = ents.length;
    const sub = (suffix: string, p: Omit<Prim, 'id'>): Prim => ({ id: suffix ? `${id}#${suffix}` : id, ...p } as Prim);

    switch (c.type) {
        case 'COINCIDENT': {
            if (n !== 2) return 'Coincident needs exactly two entities';
            const pa = isPointSlot(a, ra) ? pointId(a, ra) : null;
            const pb = isPointSlot(b, rb) ? pointId(b, rb) : null;
            if (pa && pb) return [sub('', { type: 'p2p_coincident', p1_id: pa, p2_id: pb })];
            const [p, curve] = pa ? [pa, b] : pb ? [pb, a] : [null, null];
            if (!p || !curve) return 'Coincident needs a point (pick line endpoints)';
            if (isLine(curve)) return [sub('', { type: 'point_on_line_pl', p_id: p, l_id: curve.id })];
            if (isCircle(curve)) return [sub('', { type: 'point_on_circle', p_id: p, c_id: curve.id })];
            if (isArc(curve)) return [sub('', { type: 'point_on_arc', p_id: p, a_id: curve.id })];
            return 'Coincident is not supported for this entity';
        }
        case 'HORIZONTAL':
        case 'VERTICAL': {
            const h = c.type === 'HORIZONTAL';
            if (n === 1 && isLine(a) && !ra) return [sub('', { type: h ? 'horizontal_l' : 'vertical_l', l_id: a.id })];
            if (n === 2) {
                const pa = pointId(a, ra), pb = pointId(b, rb);
                if (pa && pb) return [sub('', { type: h ? 'horizontal_pp' : 'vertical_pp', p1_id: pa, p2_id: pb })];
            }
            return 'Horizontal / vertical needs one line or two points';
        }
        case 'PARALLEL':
            if (n === 2 && isLine(a) && isLine(b)) return [sub('', { type: 'parallel', l1_id: a.id, l2_id: b.id })];
            return 'Parallel needs two lines';
        case 'PERPENDICULAR':
            if (n === 2 && isLine(a) && isLine(b)) return [sub('', { type: 'perpendicular_ll', l1_id: a.id, l2_id: b.id })];
            return 'Perpendicular needs two lines';
        case 'COLLINEAR':
            // both ends of line B on line A's carrier
            if (n === 2 && isLine(a) && isLine(b)) return [
                sub('', { type: 'point_on_line_pl', p_id: pid(b.id, 's'), l_id: a.id }),
                sub('2', { type: 'point_on_line_pl', p_id: pid(b.id, 'e'), l_id: a.id }),
            ];
            return 'Collinear needs two lines';
        case 'TANGENT': {
            if (n !== 2) return 'Tangent needs a line or arc and a circle or arc';
            const [x, y] = isLine(b) ? [b, a] : [a, b];
            if (isLine(x) && isCircle(y)) return [sub('', { type: 'tangent_lc', l_id: x.id, c_id: y.id })];
            if (isLine(x) && isArc(y)) return [sub('', { type: 'tangent_la', l_id: x.id, a_id: y.id })];
            if (isCircle(a) && isCircle(b)) return [sub('', { type: 'tangent_cc', c1_id: a.id, c2_id: b.id })];
            if (isArc(a) && isArc(b)) return [sub('', { type: 'tangent_aa', a1_id: a.id, a2_id: b.id })];
            if (isCircle(a) && isArc(b)) return [sub('', { type: 'tangent_ca', c_id: a.id, a_id: b.id })];
            if (isArc(a) && isCircle(b)) return [sub('', { type: 'tangent_ca', c_id: b.id, a_id: a.id })];
            return 'Tangent needs a line or arc and a circle or arc';
        }
        case 'EQUAL_LENGTH': {
            if (n !== 2) return 'Equal needs two lines or two circles / arcs';
            if (isLine(a) && isLine(b)) return [sub('', { type: 'equal_length', l1_id: a.id, l2_id: b.id })];
            if (isCircle(a) && isCircle(b)) return [sub('', { type: 'equal_radius_cc', c1_id: a.id, c2_id: b.id })];
            if (isArc(a) && isArc(b)) return [sub('', { type: 'equal_radius_aa', a1_id: a.id, a2_id: b.id })];
            if (isCircle(a) && isArc(b)) return [sub('', { type: 'equal_radius_ca', c1_id: a.id, a2_id: b.id })];
            if (isArc(a) && isCircle(b)) return [sub('', { type: 'equal_radius_ca', c1_id: b.id, a2_id: a.id })];
            return 'Equal needs two lines or two circles / arcs';
        }
        case 'CONCENTRIC': {
            if (n !== 2) return 'Concentric needs two circles / arcs';
            const ca = centerId(a), cb = centerId(b);
            if (!ca || !cb || (!isRound(a) && !isRound(b))) return 'Concentric needs two circles / arcs';
            return [sub('', { type: 'p2p_coincident', p1_id: ca, p2_id: cb })];
        }
        case 'MIDPOINT': {
            // [point, line]: the point sits at the line's midpoint
            const [p, l, rp] = isLine(b) ? [a, b, ra] : [b, a, rb];
            const ppid = p && isPointSlot(p, rp) ? pointId(p, rp) : null;
            if (n !== 2 || !isLine(l) || !ppid) return 'Midpoint needs a point and a line';
            return [sub('', { type: 'p2p_symmetric_ppp', p1_id: pid(l.id, 's'), p2_id: pid(l.id, 'e'), p_id: ppid })];
        }
        case 'SYMMETRIC': {
            if (n !== 3) return 'Symmetric needs two entities and a symmetry line or point';
            const axisIsLine = isLine(k) && !rk;
            const axisPoint = !axisIsLine ? (isPointSlot(k, rk) ? pointId(k, rk) : centerId(k)) : null;
            if (!axisIsLine && !axisPoint) return 'Symmetric needs a symmetry line or point';
            const sym = (suffix: string, p1: string, p2: string) => axisIsLine
                ? sub(suffix, { type: 'p2p_symmetric_ppl', p1_id: p1, p2_id: p2, l_id: k.id })
                : sub(suffix, { type: 'p2p_symmetric_ppp', p1_id: p1, p2_id: p2, p_id: axisPoint });
            if (isLine(a) && isLine(b) && !ra && !rb) {
                const cross = c.params?.[0] === 1;
                return [
                    sym('', pid(a.id, 's'), pid(b.id, cross ? 'e' : 's')),
                    sym('2', pid(a.id, 'e'), pid(b.id, cross ? 's' : 'e')),
                ];
            }
            const pa = isPointSlot(a, ra) ? pointId(a, ra) : centerId(a);
            const pb = isPointSlot(b, rb) ? pointId(b, rb) : centerId(b);
            if (!pa || !pb) return 'Symmetric needs two points, two lines or two circles';
            const out = [sym('', pa, pb)];
            if (isRound(a) && isRound(b) && !ra && !rb) {
                out.push(isCircle(a) && isCircle(b)
                    ? sub('r', { type: 'equal_radius_cc', c1_id: a.id, c2_id: b.id })
                    : isArc(a) && isArc(b) ? sub('r', { type: 'equal_radius_aa', a1_id: a.id, a2_id: b.id })
                    : sub('r', { type: 'equal_radius_ca', c1_id: isCircle(a) ? a.id : b.id, a2_id: isCircle(a) ? b.id : a.id }));
            }
            return out;
        }
        case 'FIXED': {
            const out: Prim[] = [];
            const params = c.params ?? fixedParamsFor(ents, refs);
            let i = 0;
            for (let ei = 0; ei < ents.length; ei++) {
                const e = ents[ei];
                if (!fixedPointRefs(e)) return 'Fixed is not supported for this entity';
                for (const r of fixedRefsFor(e, refs[ei])) {
                    const p = pointId(e, r)!;
                    const x = params[i++], y = params[i++];
                    if (!Number.isFinite(x) || !Number.isFinite(y)) return 'Fixed constraint has no stored position';
                    out.push(sub(`${p}#x`, { type: 'coordinate_x', p_id: p, x }));
                    out.push(sub(`${p}#y`, { type: 'coordinate_y', p_id: p, y }));
                }
                if (isCircle(e) && !refs[ei]) {
                    const r = params[i++];
                    if (!Number.isFinite(r)) return 'Fixed constraint has no stored radius';
                    out.push(sub(`${e.id}#r`, { type: 'circle_radius', c_id: e.id, radius: r }));
                }
            }
            return out;
        }
        case 'DISTANCE': {
            const v = c.value;
            if (v === undefined || !Number.isFinite(v) || v < 0) return 'Distance needs a value of zero or more';
            if (n === 1) {
                if (isLine(a) && !ra) return [sub('', { type: 'p2p_distance', p1_id: pid(a.id, 's'), p2_id: pid(a.id, 'e'), distance: v })];
                return 'Distance on one entity needs a line';
            }
            if (n !== 2) return 'Distance needs one line or two entities';
            const pa = isPointSlot(a, ra) ? pointId(a, ra) : (isRound(a) ? centerId(a) : null);
            const pb = isPointSlot(b, rb) ? pointId(b, rb) : (isRound(b) ? centerId(b) : null);
            if (pa && pb) return [sub('', { type: 'p2p_distance', p1_id: pa, p2_id: pb, distance: v })];
            if (pa && isLine(b)) return [sub('', { type: 'p2l_distance', p_id: pa, l_id: b.id, distance: v })];
            if (pb && isLine(a)) return [sub('', { type: 'p2l_distance', p_id: pb, l_id: a.id, distance: v })];
            if (isLine(a) && isLine(b)) {
                // distance between parallel lines: A's start at distance v from line B. Keeping
                // the lines parallel is a separate constraint (the builder adds PARALLEL when they
                // are not already constrained so), which avoids a hidden redundant equation.
                return [sub('', { type: 'p2l_distance', p_id: pid(a.id, 's'), l_id: b.id, distance: v })];
            }
            return 'Distance is not supported for these entities';
        }
        case 'ANGLE': {
            const v = c.value;
            if (n !== 2 || !isLine(a) || !isLine(b)) return 'Angle needs two lines';
            if (v === undefined || !Number.isFinite(v)) return 'Angle needs a value';
            // keep the current turning direction so the solver does not flip the sketch
            const sign = signedLineAngle(a.geometry, b.geometry) < 0 ? -1 : 1;
            return [sub('', { type: 'l2l_angle_ll', l1_id: a.id, l2_id: b.id, angle: sign * v * DEG })];
        }
        case 'RADIUS':
        case 'DIAMETER': {
            const v = c.value;
            if (n !== 1 || !isRound(a)) return `${c.type === 'RADIUS' ? 'Radius' : 'Diameter'} needs one circle or arc`;
            if (v === undefined || !Number.isFinite(v) || v <= 0) return `${c.type === 'RADIUS' ? 'Radius' : 'Diameter'} needs a positive value`;
            const kind = isCircle(a) ? 'circle' : 'arc';
            const key = isCircle(a) ? 'c_id' : 'a_id';
            return c.type === 'RADIUS'
                ? [sub('', { type: `${kind}_radius`, [key]: a.id, radius: v })]
                : [sub('', { type: `${kind}_diameter`, [key]: a.id, diameter: v })];
        }
        default:
            return `Unknown constraint type ${c.type}`;
    }
}

/** Constraint id a PlaneGCS primitive id belongs to (sub-constraints use `<id>#...`). */
const ownerOf = (gcsId: string) => {
    const i = gcsId.indexOf('#');
    return i < 0 ? gcsId : gcsId.slice(0, i);
};

/** True when a constraint is a reference (driven) dimension. */
export const isReferenceDimension = (c: Constraint) => c.driving === false && DIMENSIONAL_TYPES.includes(c.type);

// ─────────────────────────────────────────────────────────────────────────────
// Solve
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Solves the sketch. `gcs` may be null (WASM not loaded): then nothing moves and the
 * report carries measurements and the unconstrained DOF only.
 */
export function solveSketch(gcs: GcsLike | null, entities: CadEntity[], constraints: Constraint[]): SketchSolveResult {
    const byId = new Map(entities.map((e) => [e.id, e]));
    const measured: Record<string, number> = {};
    const unsupported: { id: string; reason: string }[] = [];
    for (const c of constraints) {
        if (!DIMENSIONAL_TYPES.includes(c.type)) continue;
        const m = measureConstraint(c, byId);
        if (m !== null) measured[c.id] = m;
    }

    // 1. constraints that take part, and the entities they touch
    const active: { c: Constraint; ents: CadEntity[] }[] = [];
    for (const c of constraints) {
        if (!c.active || isReferenceDimension(c)) continue;
        const ents = c.entityIds.map((id) => byId.get(id));
        if (ents.length === 0 || ents.some((e) => !e)) {
            unsupported.push({ id: c.id, reason: 'Constraint refers to a deleted entity' });
            continue;
        }
        const bad = (ents as CadEntity[]).find((e) => !SKETCH_TYPES.has(e.geometry.type));
        if (bad) {
            unsupported.push({ id: c.id, reason: `${bad.geometry.type} cannot be constrained (convert it to lines / arcs first)` });
            continue;
        }
        active.push({ c, ents: ents as CadEntity[] });
    }

    const involved = new Map<string, CadEntity>();
    const prims: Prim[] = [];
    const cprims: Prim[] = [];
    for (const { c, ents } of active) {
        const mapped = mapConstraint(c, ents);
        if (typeof mapped === 'string') {
            unsupported.push({ id: c.id, reason: mapped });
            continue;
        }
        ents.forEach((e) => involved.set(e.id, e));
        cprims.push(...mapped);
    }

    const allDof = countSketchDof(entities);
    const involvedDof = countSketchDof([...involved.values()]);
    const baseReport = { conflicting: [] as string[], redundant: [] as string[], unsatisfied: [] as string[], unsupported, measured };

    if (cprims.length === 0 || !gcs) {
        return {
            entities, changedIds: [],
            report: { ...baseReport, status: cprims.length === 0 ? 'empty' : 'failed', dof: allDof },
        };
    }

    for (const e of involved.values()) pushEntity(prims, e, new Set());

    // 2. solve
    let status: number;
    let conflicting: string[] = [];
    let redundant: string[] = [];
    let solvedPrims: Prim[] = [];
    let dofInvolved = involvedDof;
    try {
        gcs.clear_data();
        gcs.push_primitives_and_params([...prims, ...cprims]);
        status = gcs.solve();
        conflicting = [...new Set(gcs.get_gcs_conflicting_constraints().map(ownerOf))];
        redundant = [...new Set(gcs.get_gcs_redundant_constraints().map(ownerOf))].filter((id) => !conflicting.includes(id));
        const d = (gcs as unknown as { gcs?: { dof?: () => number } }).gcs?.dof?.();
        if (typeof d === 'number' && Number.isFinite(d)) dofInvolved = d;
        // Success (0), or Converged (1) which PlaneGCS also returns after it dropped redundant
        // constraints; either way the result is verified against every constraint below.
        if ((status === SOLVE_SUCCESS || status === SOLVE_CONVERGED) && conflicting.length === 0) {
            gcs.apply_solution();
            solvedPrims = gcs.sketch_index.get_primitives();
        }
    } catch (err) {
        return {
            entities, changedIds: [],
            report: { ...baseReport, status: 'failed', dof: allDof, unsupported: [...unsupported, { id: '*', reason: String((err as Error)?.message ?? err) }] },
        };
    }

    const dof = allDof - involvedDof + Math.max(0, dofInvolved);
    if (conflicting.length > 0 || solvedPrims.length === 0) {
        return {
            entities, changedIds: [],
            report: { ...baseReport, status: conflicting.length > 0 ? 'conflict' : 'failed', conflicting, redundant, dof },
        };
    }

    // 3. map back
    const P = new Map(solvedPrims.map((p) => [p.id, p as any]));
    const xy = (id: string): Point => ({ x: P.get(id).x, y: P.get(id).y });
    const near = (p: Point, q: Point) => Math.abs(p.x - q.x) < CHANGE_EPS && Math.abs(p.y - q.y) < CHANGE_EPS;
    const changedIds: string[] = [];
    const out = entities.map((e) => {
        if (!involved.has(e.id)) return e;
        const g = e.geometry as any;
        let ng: any = null;
        switch (g.type) {
            case 'POINT': {
                const p = xy(e.id);
                if (!near(p, g)) ng = { ...g, x: p.x, y: p.y };
                break;
            }
            case 'LINE': {
                const s = xy(pid(e.id, 's')), en = xy(pid(e.id, 'e'));
                if (!near(s, g.start) || !near(en, g.end)) ng = { ...g, start: s, end: en };
                break;
            }
            case 'CIRCLE': {
                const cc = xy(pid(e.id, 'c'));
                const r = P.get(e.id).radius;
                if (!near(cc, g.center) || Math.abs(r - g.radius) > CHANGE_EPS) ng = { ...g, center: cc, radius: r };
                break;
            }
            case 'ARC': {
                const cc = xy(pid(e.id, 'c'));
                const a = P.get(e.id);
                const norm = (t: number) => Math.atan2(Math.sin(t), Math.cos(t));
                const sa = norm(a.start_angle), ea = norm(a.end_angle);
                if (!near(cc, g.center) || Math.abs(a.radius - g.radius) > CHANGE_EPS
                    || Math.abs(norm(sa - g.startAngle)) > CHANGE_EPS || Math.abs(norm(ea - g.endAngle)) > CHANGE_EPS) {
                    ng = { ...g, center: cc, radius: a.radius, startAngle: sa, endAngle: ea };
                }
                break;
            }
        }
        if (!ng) return e;
        changedIds.push(e.id);
        return { ...e, geometry: ng };
    });

    // re-measure on the solved geometry
    const outById = new Map(out.map((e) => [e.id, e]));
    for (const c of constraints) {
        if (!DIMENSIONAL_TYPES.includes(c.type)) continue;
        const m = measureConstraint(c, outById);
        if (m !== null) measured[c.id] = m;
    }

    // verify: every constraint sent to the solver must hold on the solved geometry
    const unsupportedIds = new Set(unsupported.map((u) => u.id));
    const scale = Math.max(10, ...[...involved.keys()].map((id) => entityScale(outById.get(id)!)));
    const tol = 1e-6 * scale;
    const unsatisfied = active
        .filter(({ c }) => !unsupportedIds.has(c.id))
        .filter(({ c }) => {
            const err = constraintError(c, outById);
            return err !== null && !(err <= tol);
        })
        .map(({ c }) => c.id);
    if (unsatisfied.length > 0) {
        return {
            entities, changedIds: [],
            report: { ...baseReport, status: 'failed', conflicting, redundant, unsatisfied, dof },
        };
    }

    return {
        entities: out, changedIds,
        report: { ...baseReport, status: redundant.length > 0 ? 'redundant' : 'solved', conflicting, redundant, dof },
    };
}

function entityScale(e: CadEntity): number {
    const g = e.geometry as any;
    const vals: number[] = [];
    if (g.type === 'POINT') vals.push(g.x, g.y);
    if (g.start) vals.push(g.start.x, g.start.y, g.end.x, g.end.y);
    if (g.center) vals.push(g.center.x, g.center.y, g.radius);
    return Math.max(0, ...vals.map(Math.abs));
}

/**
 * How far a constraint is from being satisfied (mm; dimensionless sine / cosine for
 * directions, radians for angles). Independent of PlaneGCS; used to verify its result.
 * Returns null when the constraint cannot be evaluated.
 */
export function constraintError(c: Constraint, byId: Map<string, CadEntity>): number | null {
    const ents = c.entityIds.map((id) => byId.get(id));
    if (ents.length === 0 || ents.some((e) => !e)) return null;
    const E = ents as CadEntity[];
    const refs = c.refs ?? [];
    const [a, b, k] = E;
    const G = (e: CadEntity) => e.geometry as any;
    const pt = (e: CadEntity, r: PointRef | null | undefined) => (isPointSlot(e, r) ? pointOf(e, r) : null);
    const L = (e: CadEntity) => Math.hypot(G(e).end.x - G(e).start.x, G(e).end.y - G(e).start.y) || 1e-12;
    const crossN = (x: CadEntity, y: CadEntity) => {
        const gx = G(x), gy = G(y);
        return ((gx.end.x - gx.start.x) * (gy.end.y - gy.start.y) - (gx.end.y - gx.start.y) * (gy.end.x - gy.start.x)) / (L(x) * L(y));
    };
    const dotN = (x: CadEntity, y: CadEntity) => {
        const gx = G(x), gy = G(y);
        return ((gx.end.x - gx.start.x) * (gy.end.x - gy.start.x) + (gx.end.y - gx.start.y) * (gy.end.y - gy.start.y)) / (L(x) * L(y));
    };
    const onCurve = (p: Point, e: CadEntity): number | null => {
        const g = G(e);
        if (g.type === 'LINE') return pointLineDistance(p, g.start, g.end);
        if (g.type === 'CIRCLE' || g.type === 'ARC') return Math.abs(dist(p, g.center) - g.radius);
        return null;
    };
    const symErr = (p: Point, q: Point, axis: CadEntity, axisPt: Point | null): number => {
        const m = { x: (p.x + q.x) / 2, y: (p.y + q.y) / 2 };
        if (axisPt) return dist(m, axisPt);
        const g = G(axis);
        const ux = (g.end.x - g.start.x) / L(axis), uy = (g.end.y - g.start.y) / L(axis);
        const along = Math.abs((q.x - p.x) * ux + (q.y - p.y) * uy);
        return Math.max(pointLineDistance(m, g.start, g.end), along);
    };
    const measuredErr = () => {
        const m = measureConstraint(c, byId);
        return m === null || c.value === undefined ? null : Math.abs(m - c.value);
    };

    switch (c.type) {
        case 'COINCIDENT': {
            const pa = pt(a, refs[0]), pb = pt(b, refs[1]);
            if (pa && pb) return dist(pa, pb);
            if (pa) return onCurve(pa, b);
            if (pb) return onCurve(pb, a);
            return null;
        }
        case 'HORIZONTAL':
        case 'VERTICAL': {
            const h = c.type === 'HORIZONTAL';
            if (E.length === 1) { const g = G(a); return Math.abs(h ? g.end.y - g.start.y : g.end.x - g.start.x); }
            const pa = pointOf(a, refs[0]), pb = pointOf(b, refs[1]);
            return pa && pb ? Math.abs(h ? pa.y - pb.y : pa.x - pb.x) : null;
        }
        case 'PARALLEL': return Math.abs(crossN(a, b));
        case 'PERPENDICULAR': return Math.abs(dotN(a, b));
        case 'COLLINEAR': return Math.max(pointLineDistance(G(b).start, G(a).start, G(a).end), pointLineDistance(G(b).end, G(a).start, G(a).end));
        case 'TANGENT': {
            const [x, y] = isLine(b) ? [b, a] : [a, b];
            if (isLine(x)) return Math.abs(pointLineDistance(G(y).center, G(x).start, G(x).end) - G(y).radius);
            const d = dist(G(a).center, G(b).center);
            return Math.min(Math.abs(d - (G(a).radius + G(b).radius)), Math.abs(d - Math.abs(G(a).radius - G(b).radius)));
        }
        case 'EQUAL_LENGTH':
            return isLine(a) ? Math.abs(L(a) - L(b)) : Math.abs(G(a).radius - G(b).radius);
        case 'CONCENTRIC': return dist(centerOf(a)!, centerOf(b)!);
        case 'MIDPOINT': {
            const [p, l, rp] = isLine(b) ? [a, b, refs[0]] : [b, a, refs[1]];
            const pp = pt(p, rp);
            const g = G(l);
            return pp ? dist(pp, { x: (g.start.x + g.end.x) / 2, y: (g.start.y + g.end.y) / 2 }) : null;
        }
        case 'SYMMETRIC': {
            const axisIsLine = isLine(k) && !refs[2];
            const axisPt = axisIsLine ? null : (isPointSlot(k, refs[2]) ? pointOf(k, refs[2]) : centerOf(k));
            if (isLine(a) && isLine(b) && !refs[0] && !refs[1]) {
                const crossPair = c.params?.[0] === 1;
                return Math.max(
                    symErr(G(a).start, crossPair ? G(b).end : G(b).start, k, axisPt),
                    symErr(G(a).end, crossPair ? G(b).start : G(b).end, k, axisPt));
            }
            const pa = isPointSlot(a, refs[0]) ? pointOf(a, refs[0]) : centerOf(a);
            const pb = isPointSlot(b, refs[1]) ? pointOf(b, refs[1]) : centerOf(b);
            if (!pa || !pb) return null;
            let err = symErr(pa, pb, k, axisPt);
            if (isRound(a) && isRound(b) && !refs[0] && !refs[1]) err = Math.max(err, Math.abs(G(a).radius - G(b).radius));
            return err;
        }
        case 'FIXED': {
            const params = c.params ?? [];
            let i = 0, err = 0;
            E.forEach((e, ei) => {
                for (const r of fixedRefsFor(e, refs[ei])) {
                    const p = pointOf(e, r)!;
                    err = Math.max(err, Math.abs(p.x - params[i++]), Math.abs(p.y - params[i++]));
                }
                if (isCircle(e) && !refs[ei]) err = Math.max(err, Math.abs(G(e).radius - params[i++]));
            });
            return Number.isFinite(err) ? err : null;
        }
        case 'DISTANCE': {
            const m = measuredErr();
            if (m === null) return null;
            return m;
        }
        case 'ANGLE': {
            const m = measuredErr();
            return m === null ? null : m * DEG;
        }
        case 'RADIUS':
        case 'DIAMETER':
            return measuredErr();
        default:
            return null;
    }
}

