/**
 * AluCAD - OSNAP Engine
 *
 * Real-time geometry-based object snapping.
 *
 * Methodology (Heuristic Tier): the candidate set and the priority rule follow the common
 * 2D drafting OSNAP convention (endpoint > midpoint > intersection > center/quadrant >
 * tangent/perpendicular > nearest). The geometry itself is closed-form analytic geometry
 * (orthogonal projection onto a segment, radial projection onto a circle / arc with sweep
 * clamping, segment/circle intersection). Verified by regression tests in
 * `src/tests/cad-osnap-priority.test.ts`.
 *
 * The core (`collectSnapCandidates`, `pickSnap`, `nearestPointOnEntity`) is pure: no DOM,
 * no store, no spatial index. `findSnapPoint` adds the spatial-index pre-filter on top.
 *
 * Tolerance is given in screen pixels and converted with the current zoom, so the snap
 * "catch radius" feels the same at every zoom level.
 */

import {
    Point,
    CadEntity,
    OSnapMode,
    SnapResult,
    LineGeometry,
    CircleGeometry,
    ArcGeometry,
    PolylineGeometry
} from '../kernel/types';
import { spatialIndex } from './SpatialIndex';
import {
    distance,
    midpoint,
    vector,
    dot,
    add,
    scale
} from '../kernel/GeometryKernel';
import { SNAP_DISTANCE_PX, EPSILON, isZero } from '../kernel/constants';
import { screenToWorldDistance } from '../kernel/CoordinateSystem';
import { isEntityShown } from '../kernel/layers';
import { TAU, ccwSweep, normAngle } from '../kernel/shapes';
import { polylineSegmentList, segmentMidpoint } from '../kernel/polylineArcs';

// ═══════════════════════════════════════════════════════════════
// PRIORITY & TOLERANCE
// ═══════════════════════════════════════════════════════════════

/**
 * Lower rank wins. Within the catch radius a higher-priority snap beats a closer
 * lower-priority one, so the "anywhere on the line" (NEA) snap never hides an endpoint
 * or midpoint the cursor is already near.
 */
export const SNAP_PRIORITY: Readonly<Record<OSnapMode, number>> = {
    END: 0,
    MID: 1,
    INT: 2,
    CEN: 3,
    QUA: 3,
    TAN: 4,
    PER: 4,
    NEA: 5,
};

/** Snap catch radius in world units for a pixel tolerance at the given zoom (px per unit). */
export function snapToleranceWorld(tolerancePx: number, zoom: number): number {
    return screenToWorldDistance(tolerancePx, zoom);
}

/**
 * Pick the winning snap among candidates: only those within `toleranceWorld` count;
 * lowest priority rank wins, distance breaks ties.
 */
export function pickSnap(
    cursor: Point,
    candidates: readonly SnapResult[],
    toleranceWorld: number
): SnapResult | null {
    let best: SnapResult | null = null;
    let bestRank = Infinity;
    let bestDist = Infinity;
    for (const c of candidates) {
        const d = distance(cursor, c.point);
        if (!(d <= toleranceWorld)) continue;
        const rank = SNAP_PRIORITY[c.mode] ?? 99;
        if (rank < bestRank || (rank === bestRank && d < bestDist)) {
            best = c;
            bestRank = rank;
            bestDist = d;
        }
    }
    return best;
}

// ═══════════════════════════════════════════════════════════════
// SNAP ENGINE
// ═══════════════════════════════════════════════════════════════

/**
 * Find the best snap point near the cursor.
 * @param zoom screen pixels per world unit
 * @param tolerancePx catch radius in screen pixels (zoom independent)
 */
export function findSnapPoint(
    cursorWorld: Point,
    entities: CadEntity[],
    activeSnaps: OSnapMode[],
    zoom: number,
    tolerancePx: number = SNAP_DISTANCE_PX
): SnapResult | null {
    const tol = snapToleranceWorld(tolerancePx, zoom);

    // Spatial index limits the entities checked; when it is empty (not populated yet)
    // fall back to all entities.
    const nearbyIds = spatialIndex.queryRadius(cursorWorld, tol);
    let candidates = entities;
    if (nearbyIds.length > 0) {
        const ids = new Set(nearbyIds);
        candidates = entities.filter(e => ids.has(e.id));
    }

    return pickSnap(cursorWorld, collectSnapCandidates(cursorWorld, candidates, activeSnaps, tol), tol);
}

/**
 * All snap candidates the given entities offer for this cursor position (pure).
 * `toleranceWorld` limits intersection search to entities that pass near the cursor.
 */
export function collectSnapCandidates(
    cursor: Point,
    entities: readonly CadEntity[],
    activeSnaps: readonly OSnapMode[],
    toleranceWorld: number
): SnapResult[] {
    const out: SnapResult[] = [];
    const near: CadEntity[] = [];

    for (const entity of entities) {
        // objects on layers that are off or frozen are not snappable (locked ones are)
        if (!isEntityShown(entity)) continue;
        out.push(...getEntitySnapPoints(entity, cursor, activeSnaps));
        if (activeSnaps.includes('INT')) {
            const np = nearestPointOnEntity(entity, cursor);
            if (np && distance(cursor, np) <= toleranceWorld) near.push(entity);
        }
    }

    if (activeSnaps.includes('INT')) {
        for (let i = 0; i < near.length; i++) {
            for (let j = i + 1; j < near.length; j++) {
                for (const point of getEntityIntersections(near[i], near[j])) {
                    out.push({ point, mode: 'INT', entityId: `${near[i].id}:${near[j].id}` });
                }
            }
        }
    }
    return out;
}

/**
 * Get all snap points for an entity
 */
function getEntitySnapPoints(
    entity: CadEntity,
    cursor: Point,
    activeSnaps: readonly OSnapMode[]
): SnapResult[] {
    const geom = entity.geometry;

    switch (geom.type) {
        case 'LINE':
            return getLineSnaps(geom, cursor, entity.id, activeSnaps);
        case 'CIRCLE':
            return getCircleSnaps(geom, cursor, entity.id, activeSnaps);
        case 'ARC':
            return getArcSnaps(geom, cursor, entity.id, activeSnaps);
        case 'POLYLINE':
            return getPolylineSnaps(geom, cursor, entity.id, activeSnaps);
    }
    return [];
}

/**
 * Closest point on an entity's curve (anywhere along it), or null for unsupported /
 * degenerate geometry. Pure.
 */
export function nearestPointOnEntity(entity: CadEntity, cursor: Point): Point | null {
    const g = entity.geometry;
    switch (g.type) {
        case 'LINE':
            return nearestPointOnLine(cursor, g.start, g.end);
        case 'CIRCLE':
            return g.radius > 0 ? nearestPointOnCircle(cursor, g.center, g.radius) : null;
        case 'ARC':
            return nearestPointOnArc(cursor, g);
        case 'POLYLINE': {
            let best: Point | null = null;
            let bestD = Infinity;
            for (const s of polylineSegmentList(g)) {
                const p = s.arc ? nearestPointOnArc(cursor, s.arc) : nearestPointOnLine(cursor, s.a, s.b);
                if (!p) continue;
                const d = distance(cursor, p);
                if (d < bestD) { bestD = d; best = p; }
            }
            return best;
        }
    }
    return null;
}

// ═══════════════════════════════════════════════════════════════
// LINE SNAPS
// ═══════════════════════════════════════════════════════════════

function getLineSnaps(
    geom: LineGeometry,
    cursor: Point,
    entityId: string,
    activeSnaps: readonly OSnapMode[]
): SnapResult[] {
    const snaps: SnapResult[] = [];

    if (activeSnaps.includes('END')) {
        snaps.push({ point: geom.start, mode: 'END', endpoint: 'start', entityId });
        snaps.push({ point: geom.end, mode: 'END', endpoint: 'end', entityId });
    }

    if (activeSnaps.includes('MID')) {
        snaps.push({ point: midpoint(geom.start, geom.end), mode: 'MID', entityId });
    }

    // NEA - anywhere on the segment
    if (activeSnaps.includes('NEA')) {
        const nearest = nearestPointOnLine(cursor, geom.start, geom.end);
        if (nearest) snaps.push({ point: nearest, mode: 'NEA', entityId });
    }

    // PER - perpendicular projection of the cursor onto the line
    if (activeSnaps.includes('PER')) {
        const perpPoint = nearestPointOnLine(cursor, geom.start, geom.end);
        if (perpPoint) snaps.push({ point: perpPoint, mode: 'PER', entityId });
    }

    return snaps;
}

/**
 * Find nearest point on a line segment (orthogonal projection clamped to [start, end]).
 */
export function nearestPointOnLine(
    point: Point,
    lineStart: Point,
    lineEnd: Point
): Point | null {
    const v = vector(lineStart, lineEnd);
    const w = vector(lineStart, point);

    const c1 = dot(w, v);
    const c2 = dot(v, v);

    if (isZero(c2)) return null; // Degenerate line

    const t = Math.max(0, Math.min(1, c1 / c2));

    return add(lineStart, scale(v, t));
}

/**
 * Distance from point to line segment
 */
export function distanceToLine(
    point: Point,
    lineStart: Point,
    lineEnd: Point
): number {
    const nearest = nearestPointOnLine(point, lineStart, lineEnd);
    return nearest ? distance(point, nearest) : Infinity;
}

// ═══════════════════════════════════════════════════════════════
// CIRCLE SNAPS
// ═══════════════════════════════════════════════════════════════

function getCircleSnaps(
    geom: CircleGeometry,
    cursor: Point,
    entityId: string,
    activeSnaps: readonly OSnapMode[]
): SnapResult[] {
    const snaps: SnapResult[] = [];

    if (activeSnaps.includes('CEN')) {
        snaps.push({ point: geom.center, mode: 'CEN', entityId });
    }

    if (activeSnaps.includes('NEA') && geom.radius > 0) {
        snaps.push({ point: nearestPointOnCircle(cursor, geom.center, geom.radius), mode: 'NEA', entityId });
    }

    // QUADRANT (QUA) points (0°, 90°, 180°, 270°)
    if (activeSnaps.includes('QUA')) {
        const quadrants: Point[] = [
            { x: geom.center.x + geom.radius, y: geom.center.y },
            { x: geom.center.x, y: geom.center.y + geom.radius },
            { x: geom.center.x - geom.radius, y: geom.center.y },
            { x: geom.center.x, y: geom.center.y - geom.radius }
        ];
        for (const q of quadrants) snaps.push({ point: q, mode: 'QUA', entityId });
    }

    // TANGENT (TAN) - the two tangent points on the circle from the cursor
    if (activeSnaps.includes('TAN')) {
        const dist = distance(cursor, geom.center);
        if (dist > geom.radius) {
            const angleC = Math.acos(geom.radius / dist);
            const angleCursor = Math.atan2(cursor.y - geom.center.y, cursor.x - geom.center.x);
            for (const a of [angleCursor + angleC, angleCursor - angleC]) {
                snaps.push({ point: pointAtAngle(geom.center, geom.radius, a), mode: 'TAN', entityId });
            }
        }
    }

    if (activeSnaps.includes('PER')) {
        snaps.push({ point: nearestPointOnCircle(cursor, geom.center, geom.radius), mode: 'PER', entityId });
    }

    return snaps;
}

/**
 * Nearest point on circle
 */
export function nearestPointOnCircle(
    point: Point,
    center: Point,
    radius: number
): Point {
    const v = vector(center, point);
    const dist = Math.sqrt(v.x * v.x + v.y * v.y);

    if (isZero(dist)) {
        return { x: center.x + radius, y: center.y };
    }

    return {
        x: center.x + (v.x / dist) * radius,
        y: center.y + (v.y / dist) * radius
    };
}

// ═══════════════════════════════════════════════════════════════
// ARC SNAPS
// ═══════════════════════════════════════════════════════════════

const pointAtAngle = (c: Point, r: number, a: number): Point => ({
    x: c.x + r * Math.cos(a),
    y: c.y + r * Math.sin(a),
});

/** True when angle `a` lies on the CCW sweep from `start` to `end` (as the arc is drawn). */
export function angleOnArc(a: number, start: number, end: number): boolean {
    const sweep = ccwSweep(start, end);
    if (sweep >= TAU) return true;
    return normAngle(a - start) <= sweep + 1e-12;
}

/**
 * Closest point on an arc (CCW from startAngle to endAngle): the radial projection when it
 * falls inside the sweep, otherwise the nearer arc endpoint.
 */
export function nearestPointOnArc(point: Point, arc: Pick<ArcGeometry, 'center' | 'radius' | 'startAngle' | 'endAngle'>): Point | null {
    if (!(arc.radius > 0)) return null;
    const onCircle = nearestPointOnCircle(point, arc.center, arc.radius);
    const a = Math.atan2(onCircle.y - arc.center.y, onCircle.x - arc.center.x);
    if (angleOnArc(a, arc.startAngle, arc.endAngle)) return onCircle;
    const s = pointAtAngle(arc.center, arc.radius, arc.startAngle);
    const e = pointAtAngle(arc.center, arc.radius, arc.endAngle);
    return distance(point, s) <= distance(point, e) ? s : e;
}

/** Midpoint of an arc along its CCW sweep (handles sweeps that cross 0°). */
export function arcMidpoint(arc: Pick<ArcGeometry, 'center' | 'radius' | 'startAngle' | 'endAngle'>): Point {
    return pointAtAngle(arc.center, arc.radius, arc.startAngle + ccwSweep(arc.startAngle, arc.endAngle) / 2);
}

function getArcSnaps(
    geom: ArcGeometry,
    cursor: Point,
    entityId: string,
    activeSnaps: readonly OSnapMode[]
): SnapResult[] {
    const snaps: SnapResult[] = [];

    if (activeSnaps.includes('CEN')) {
        snaps.push({ point: geom.center, mode: 'CEN', entityId });
    }

    if (activeSnaps.includes('END')) {
        snaps.push({ point: pointAtAngle(geom.center, geom.radius, geom.startAngle), mode: 'END', endpoint: 'start', entityId });
        snaps.push({ point: pointAtAngle(geom.center, geom.radius, geom.endAngle), mode: 'END', endpoint: 'end', entityId });
    }

    if (activeSnaps.includes('MID')) {
        snaps.push({ point: arcMidpoint(geom), mode: 'MID', entityId });
    }

    if (activeSnaps.includes('NEA')) {
        const p = nearestPointOnArc(cursor, geom);
        if (p) snaps.push({ point: p, mode: 'NEA', entityId });
    }

    if (activeSnaps.includes('PER') && geom.radius > 0) {
        const p = nearestPointOnCircle(cursor, geom.center, geom.radius);
        const a = Math.atan2(p.y - geom.center.y, p.x - geom.center.x);
        if (angleOnArc(a, geom.startAngle, geom.endAngle)) snaps.push({ point: p, mode: 'PER', entityId });
    }

    if (activeSnaps.includes('QUA')) {
        for (const q of [0, Math.PI / 2, Math.PI, 3 * Math.PI / 2]) {
            if (angleOnArc(q, geom.startAngle, geom.endAngle)) {
                snaps.push({ point: pointAtAngle(geom.center, geom.radius, q), mode: 'QUA', entityId });
            }
        }
    }

    if (activeSnaps.includes('TAN')) {
        const dist = distance(cursor, geom.center);
        if (dist > geom.radius) {
            const angleC = Math.acos(geom.radius / dist);
            const angleCursor = Math.atan2(cursor.y - geom.center.y, cursor.x - geom.center.x);
            for (const a of [angleCursor + angleC, angleCursor - angleC]) {
                if (angleOnArc(a, geom.startAngle, geom.endAngle)) {
                    snaps.push({ point: pointAtAngle(geom.center, geom.radius, a), mode: 'TAN', entityId });
                }
            }
        }
    }

    return snaps;
}

// ═══════════════════════════════════════════════════════════════
// POLYLINE SNAPS
// ═══════════════════════════════════════════════════════════════

function getPolylineSnaps(
    geom: PolylineGeometry,
    cursor: Point,
    entityId: string,
    activeSnaps: readonly OSnapMode[]
): SnapResult[] {
    const snaps: SnapResult[] = [];
    const vertices = geom.vertices ?? [];

    // END - all vertices; the first / last of an open polyline are its start / end
    if (activeSnaps.includes('END')) {
        vertices.forEach((v, i) => {
            const endpoint = geom.closed ? undefined : i === 0 ? 'start' : i === vertices.length - 1 ? 'end' : undefined;
            snaps.push(endpoint ? { point: v, mode: 'END', endpoint, entityId } : { point: v, mode: 'END', entityId });
        });
    }

    const segs = polylineSegmentList(geom);
    if (activeSnaps.includes('MID')) {
        // arc segments snap to the arc's midpoint, not the chord's
        for (const s of segs) snaps.push({ point: segmentMidpoint(s), mode: 'MID', entityId });
    }
    if (activeSnaps.includes('CEN')) {
        for (const s of segs) if (s.arc) snaps.push({ point: s.arc.center, mode: 'CEN', entityId });
    }

    if (activeSnaps.includes('NEA')) {
        const p = nearestPointOnEntity({ geometry: geom } as CadEntity, cursor);
        if (p) snaps.push({ point: p, mode: 'NEA', entityId });
    }

    return snaps;
}

// ═══════════════════════════════════════════════════════════════
// INTERSECTION SNAPS
// ═══════════════════════════════════════════════════════════════

/**
 * Find all intersection points between entities
 */
export function findIntersections(
    entities: CadEntity[],
    activeSnaps: OSnapMode[]
): SnapResult[] {
    if (!activeSnaps.includes('INT')) return [];

    const intersections: SnapResult[] = [];

    for (let i = 0; i < entities.length; i++) {
        for (let j = i + 1; j < entities.length; j++) {
            const points = getEntityIntersections(entities[i], entities[j]);
            for (const point of points) {
                intersections.push({
                    point,
                    mode: 'INT',
                    entityId: `${entities[i].id}:${entities[j].id}`
                });
            }
        }
    }

    return intersections;
}

/** Curve pieces used for intersection: segments, full circles and arcs. */
type Piece =
    | { k: 'seg'; a: Point; b: Point }
    | { k: 'circ'; c: Point; r: number; arc?: { start: number; end: number } };

function entityPieces(e: CadEntity): Piece[] {
    const g = e.geometry;
    switch (g.type) {
        case 'LINE': return [{ k: 'seg', a: g.start, b: g.end }];
        case 'CIRCLE': return g.radius > 0 ? [{ k: 'circ', c: g.center, r: g.radius }] : [];
        case 'ARC': return g.radius > 0 ? [{ k: 'circ', c: g.center, r: g.radius, arc: { start: g.startAngle, end: g.endAngle } }] : [];
        case 'POLYLINE': return polylineSegmentList(g).map((s): Piece => (s.arc
            ? { k: 'circ', c: s.arc.center, r: s.arc.radius, arc: { start: s.arc.startAngle, end: s.arc.endAngle } }
            : { k: 'seg', a: s.a, b: s.b }));
    }
    return [];
}

const onPiece = (p: Point, pc: Piece) =>
    pc.k === 'seg' || !pc.arc || angleOnArc(Math.atan2(p.y - pc.c.y, p.x - pc.c.x), pc.arc.start, pc.arc.end);

function pieceIntersections(p: Piece, q: Piece): Point[] {
    let pts: Point[];
    if (p.k === 'seg' && q.k === 'seg') pts = lineLineIntersection(p.a, p.b, q.a, q.b);
    else if (p.k === 'seg' && q.k === 'circ') pts = lineCircleIntersection(p.a, p.b, q.c, q.r);
    else if (p.k === 'circ' && q.k === 'seg') pts = lineCircleIntersection(q.a, q.b, p.c, p.r);
    else if (p.k === 'circ' && q.k === 'circ') pts = circleCircleIntersection(p.c, p.r, q.c, q.r);
    else pts = [];
    return pts.filter(pt => onPiece(pt, p) && onPiece(pt, q));
}

/**
 * Get intersection points between two entities (lines, circles, arcs, polylines)
 */
export function getEntityIntersections(e1: CadEntity, e2: CadEntity): Point[] {
    const out: Point[] = [];
    for (const p of entityPieces(e1)) {
        for (const q of entityPieces(e2)) out.push(...pieceIntersections(p, q));
    }
    return out;
}

/**
 * Line-Line intersection
 */
export function lineLineIntersection(
    p1: Point, p2: Point,
    p3: Point, p4: Point
): Point[] {
    const x1 = p1.x, y1 = p1.y;
    const x2 = p2.x, y2 = p2.y;
    const x3 = p3.x, y3 = p3.y;
    const x4 = p4.x, y4 = p4.y;

    const denom = (x1 - x2) * (y3 - y4) - (y1 - y2) * (x3 - x4);

    if (Math.abs(denom) < EPSILON) return []; // Parallel

    const t = ((x1 - x3) * (y3 - y4) - (y1 - y3) * (x3 - x4)) / denom;
    const u = -((x1 - x2) * (y1 - y3) - (y1 - y2) * (x1 - x3)) / denom;

    // Check if intersection is within both line segments
    if (t >= 0 && t <= 1 && u >= 0 && u <= 1) {
        return [{
            x: x1 + t * (x2 - x1),
            y: y1 + t * (y2 - y1)
        }];
    }

    return [];
}

/**
 * Line-Circle intersection
 */
export function lineCircleIntersection(
    lineStart: Point,
    lineEnd: Point,
    center: Point,
    radius: number
): Point[] {
    const d = vector(lineStart, lineEnd);
    const f = vector(center, lineStart);

    const a = dot(d, d);
    if (isZero(a)) return [];
    const b = 2 * dot(f, d);
    const c = dot(f, f) - radius * radius;

    const discriminant = b * b - 4 * a * c;

    if (discriminant < 0) return [];

    const points: Point[] = [];
    const sqrtDisc = Math.sqrt(discriminant);

    const t1 = (-b - sqrtDisc) / (2 * a);
    const t2 = (-b + sqrtDisc) / (2 * a);

    if (t1 >= 0 && t1 <= 1) {
        points.push(add(lineStart, scale(d, t1)));
    }
    if (t2 >= 0 && t2 <= 1 && Math.abs(t2 - t1) > EPSILON) {
        points.push(add(lineStart, scale(d, t2)));
    }

    return points;
}

/**
 * Circle-Circle intersection
 */
export function circleCircleIntersection(
    c1: Point, r1: number,
    c2: Point, r2: number
): Point[] {
    const d = distance(c1, c2);

    // Too far apart or one inside other
    if (d > r1 + r2 || d < Math.abs(r1 - r2) || isZero(d)) {
        return [];
    }

    const a = (r1 * r1 - r2 * r2 + d * d) / (2 * d);
    const h = Math.sqrt(Math.max(0, r1 * r1 - a * a));

    const p2: Point = {
        x: c1.x + a * (c2.x - c1.x) / d,
        y: c1.y + a * (c2.y - c1.y) / d
    };

    const points: Point[] = [
        {
            x: p2.x + h * (c2.y - c1.y) / d,
            y: p2.y - h * (c2.x - c1.x) / d
        }
    ];

    // Two intersection points
    if (h > EPSILON) {
        points.push({
            x: p2.x - h * (c2.y - c1.y) / d,
            y: p2.y + h * (c2.x - c1.x) / d
        });
    }

    return points;
}
