/**
 * Polyline arc (bulge) helpers — pure geometry, no store, no DOM.
 *
 * Methodology (Scientific/Normative tier): the bulge convention is the one defined by the
 * AutoCAD DXF Reference (LWPOLYLINE group code 42): bulge = tan(θ/4), θ = included angle
 * of the arc segment from vertex i to vertex i+1, positive = counter-clockwise. The
 * tangent-continuation rule (PLINE arc mode) follows from the tangent–chord angle theorem:
 * the angle between the start tangent and the chord equals θ/2.
 *
 * `bulges[i]` belongs to the segment from vertex i to vertex i+1 (the closing segment of
 * a closed polyline uses the last index). Missing entries are straight segments.
 */

import type { Point, PolylineGeometry, CadEntity } from './types';
import { createPolylineEntity } from './types';
import { TAU, ccwSweep } from './shapes';

const EPS = 1e-9;

export interface PolySegment {
    a: Point;
    b: Point;
    bulge: number;
    /** Present for arc segments. `startAngle`/`endAngle` describe the arc counter-clockwise. */
    arc?: { center: Point; radius: number; startAngle: number; endAngle: number; sweep: number };
}

/** Centre / radius / signed sweep of a bulge segment, or null for a straight one. */
export function bulgeToArc(a: Point, b: Point, bulge: number): PolySegment['arc'] | undefined {
    if (!Number.isFinite(bulge) || Math.abs(bulge) < 1e-12) return undefined;
    const chord = Math.hypot(b.x - a.x, b.y - a.y);
    if (chord < EPS) return undefined;
    const theta = 4 * Math.atan(bulge);
    const radius = chord / (2 * Math.sin(Math.abs(theta) / 2));
    const h = chord / 2 / Math.tan(theta / 2); // signed offset of the centre along the left normal
    const nx = -(b.y - a.y) / chord, ny = (b.x - a.x) / chord;
    const center = { x: (a.x + b.x) / 2 + nx * h, y: (a.y + b.y) / 2 + ny * h };
    const angA = Math.atan2(a.y - center.y, a.x - center.x);
    const angB = Math.atan2(b.y - center.y, b.x - center.x);
    // CCW description: positive bulge runs a→b, negative runs b→a
    const [startAngle, endAngle] = theta > 0 ? [angA, angB] : [angB, angA];
    return { center, radius, startAngle, endAngle, sweep: theta };
}

export function hasBulges(g: Pick<PolylineGeometry, 'bulges'>): boolean {
    return Array.isArray(g.bulges) && g.bulges.some((b) => Number.isFinite(b) && Math.abs(b) > 1e-12);
}

/** Straight and arc segments of a polyline, in drawing order. */
export function polylineSegmentList(g: Pick<PolylineGeometry, 'vertices' | 'closed' | 'bulges'>): PolySegment[] {
    const v = g.vertices ?? [];
    const n = v.length;
    const out: PolySegment[] = [];
    const count = g.closed && n > 2 ? n : n - 1;
    for (let i = 0; i < count; i++) {
        const a = v[i], b = v[(i + 1) % n];
        const bulge = g.bulges?.[i] ?? 0;
        const arc = bulgeToArc(a, b, bulge);
        out.push(arc ? { a, b, bulge, arc } : { a, b, bulge: 0 });
    }
    return out;
}

/** Point halfway along a segment (arc midpoint for arc segments). */
export function segmentMidpoint(s: PolySegment): Point {
    if (!s.arc) return { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
    const mid = Math.atan2(s.a.y - s.arc.center.y, s.a.x - s.arc.center.x) + s.arc.sweep / 2;
    return { x: s.arc.center.x + s.arc.radius * Math.cos(mid), y: s.arc.center.y + s.arc.radius * Math.sin(mid) };
}

export function segmentLength(s: PolySegment): number {
    return s.arc ? Math.abs(s.arc.sweep) * s.arc.radius : Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
}

/** Unit tangent leaving `s` at its end point `b` (direction of travel). */
export function segmentEndTangent(s: PolySegment): Point {
    if (!s.arc) {
        const d = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) || 1;
        return { x: (s.b.x - s.a.x) / d, y: (s.b.y - s.a.y) / d };
    }
    const r = { x: s.b.x - s.arc.center.x, y: s.b.y - s.arc.center.y };
    const len = Math.hypot(r.x, r.y) || 1;
    // CCW travel: tangent = left normal of the radius; CW: right normal
    return s.arc.sweep > 0 ? { x: -r.y / len, y: r.x / len } : { x: r.y / len, y: -r.x / len };
}

/**
 * Bulge of the arc that starts at `a` tangent to `dir` and ends at `b`
 * (PLINE arc mode, tangent continuation). Clamped so a reversing chord stays finite.
 */
export function bulgeFromTangent(a: Point, dir: Point, b: Point): number {
    const cx = b.x - a.x, cy = b.y - a.y;
    if (Math.hypot(cx, cy) < EPS) return 0;
    const half = Math.atan2(dir.x * cy - dir.y * cx, dir.x * cx + dir.y * cy); // θ/2 ∈ (−π, π]
    const theta = 2 * half;
    const limit = TAU - 1e-6;
    return Math.tan(Math.max(-limit, Math.min(limit, theta)) / 4);
}

/** Bulge of the arc from `a` through `m` to `b` (three-point arc); 0 when collinear. */
export function bulgeFromThreePoints(a: Point, m: Point, b: Point): number {
    const ux = a.x - m.x, uy = a.y - m.y, vx = b.x - m.x, vy = b.y - m.y;
    const cross = (m.x - a.x) * (b.y - m.y) - (m.y - a.y) * (b.x - m.x);
    if (Math.abs(cross) < EPS * Math.max(1, Math.hypot(ux, uy) * Math.hypot(vx, vy))) return 0;
    const angleAtM = Math.atan2(Math.abs(ux * vy - uy * vx), ux * vx + uy * vy); // ∠AMB ∈ (0, π)
    // inscribed-angle theorem: included angle θ = 2(π − ∠AMB), so θ/4 = (π − ∠AMB)/2
    return Math.sign(cross) * Math.tan((Math.PI - angleAtM) / 2);
}

/** Bulge for an arc of included angle `theta` (radians, + = CCW). */
export const bulgeFromAngle = (theta: number) => Math.tan(theta / 4);

/** Polyline vertices with arc segments expanded into chords (max deviation `tol`). */
export function flattenPolyline(g: Pick<PolylineGeometry, 'vertices' | 'closed' | 'bulges'>, tol = 0.05): Point[] {
    const v = g.vertices ?? [];
    if (!hasBulges(g)) return [...v];
    const out: Point[] = [];
    const segs = polylineSegmentList(g);
    segs.forEach((s, i) => {
        if (i === 0) out.push(s.a);
        if (s.arc) {
            const step = 2 * Math.acos(Math.max(-1, 1 - tol / Math.max(s.arc.radius, EPS)));
            const n = Math.min(720, Math.max(2, Math.ceil(Math.abs(s.arc.sweep) / Math.max(step, 1e-4))));
            const a0 = Math.atan2(s.a.y - s.arc.center.y, s.a.x - s.arc.center.x);
            for (let k = 1; k < n; k++) {
                const t = a0 + (s.arc.sweep * k) / n;
                out.push({ x: s.arc.center.x + s.arc.radius * Math.cos(t), y: s.arc.center.y + s.arc.radius * Math.sin(t) });
            }
        }
        if (!(g.closed && i === segs.length - 1)) out.push(s.b);
    });
    return out;
}

/** Bulges for reversed vertex order (segment i ↔ n−2−i, sign flipped). */
export function reverseBulges(bulges: readonly number[] | undefined, vertexCount: number, closed: boolean): number[] | undefined {
    if (!bulges) return undefined;
    const segs = closed ? vertexCount : vertexCount - 1;
    const out: number[] = new Array(Math.max(0, closed ? vertexCount : vertexCount - 1)).fill(0);
    if (closed) {
        // reversed vertices: v0, v(n-1), …, v1 → segment j joins rev[j]→rev[j+1]
        for (let j = 0; j < segs; j++) {
            const orig = (vertexCount - 1 - j) % vertexCount; // segment orig joins v(orig)→v(orig+1)
            out[j] = -(bulges[orig] ?? 0);
        }
        return out;
    }
    for (let j = 0; j < segs; j++) out[j] = -(bulges[segs - 1 - j] ?? 0);
    return out;
}

/** Trim trailing zeros; return undefined when every segment is straight. */
export function tidyBulges(bulges: readonly number[] | undefined): number[] | undefined {
    if (!bulges || !bulges.some((b) => Math.abs(b) > 1e-12)) return undefined;
    return bulges.map((b) => (Math.abs(b) > 1e-12 ? b : 0));
}

// ─── join (PEDIT J / JOIN) ──────────────────────────────────────────────────

interface Piece { id: string; pts: Point[]; bulges: number[] }

function pieceOf(e: CadEntity): Piece | null {
    const g = e.geometry as any;
    if (g.type === 'LINE') return { id: e.id, pts: [g.start, g.end], bulges: [0] };
    if (g.type === 'ARC') {
        const sweep = ccwSweep(g.startAngle, g.endAngle);
        if (!(g.radius > 0) || sweep < 1e-9 || sweep >= TAU - 1e-9) return null;
        const p = (t: number) => ({ x: g.center.x + g.radius * Math.cos(t), y: g.center.y + g.radius * Math.sin(t) });
        return { id: e.id, pts: [p(g.startAngle), p(g.startAngle + sweep)], bulges: [bulgeFromAngle(sweep)] };
    }
    if (g.type === 'POLYLINE' && !g.closed && (g.vertices?.length ?? 0) >= 2) {
        const n = g.vertices.length;
        return { id: e.id, pts: [...g.vertices], bulges: Array.from({ length: n - 1 }, (_, i) => g.bulges?.[i] ?? 0) };
    }
    return null;
}

function reversePiece(p: Piece): Piece {
    return { id: p.id, pts: [...p.pts].reverse(), bulges: [...p.bulges].reverse().map((b) => -b) };
}

const near = (a: Point, b: Point, tol: number) => Math.hypot(a.x - b.x, a.y - b.y) <= tol;

/**
 * Chain touching LINE / ARC / open POLYLINE entities end-to-end into one polyline,
 * keeping arcs exact as bulges. Starts from `seedId` (or the first entity).
 * Returns the polyline and the ids it consumed, or null when nothing joins.
 */
export function joinIntoPolyline(
    entities: readonly CadEntity[],
    tol = 1e-3,
    seedId?: string,
): { entity: CadEntity; usedIds: string[] } | null {
    const pieces = entities.map(pieceOf).filter((p): p is Piece => p !== null);
    if (pieces.length === 0) return null;
    const seedIdx = Math.max(0, seedId ? pieces.findIndex((p) => p.id === seedId) : 0);
    const seed = pieces.splice(seedIdx, 1)[0];
    let pts = [...seed.pts];
    let bulges = [...seed.bulges];
    const used = [seed.id];
    let grew = true;
    while (grew && pieces.length) {
        grew = false;
        for (let i = 0; i < pieces.length; i++) {
            const p = pieces[i];
            const head = pts[0], tail = pts[pts.length - 1];
            let add: Piece | null = null, atTail = true;
            if (near(tail, p.pts[0], tol)) add = p;
            else if (near(tail, p.pts[p.pts.length - 1], tol)) add = reversePiece(p);
            else if (near(head, p.pts[p.pts.length - 1], tol)) { add = p; atTail = false; }
            else if (near(head, p.pts[0], tol)) { add = reversePiece(p); atTail = false; }
            if (!add) continue;
            if (atTail) { pts = [...pts, ...add.pts.slice(1)]; bulges = [...bulges, ...add.bulges]; }
            else { pts = [...add.pts.slice(0, -1), ...pts]; bulges = [...add.bulges, ...bulges]; }
            used.push(p.id);
            pieces.splice(i, 1);
            grew = true;
            break;
        }
    }
    let closed = false;
    if (pts.length > 2 && near(pts[0], pts[pts.length - 1], tol)) {
        pts = pts.slice(0, -1); // closing vertex merges with the first; its bulge stays as the closing segment's
        closed = true;
    }
    const src = entities.find((e) => e.id === seed.id)!;
    const ent = createPolylineEntity(pts, closed, src.layerId, src.color);
    const b = tidyBulges(bulges);
    if (b) (ent.geometry as PolylineGeometry).bulges = b;
    const w = (src.geometry as any).type === 'POLYLINE' ? (src.geometry as PolylineGeometry).width : undefined;
    if (w) (ent.geometry as PolylineGeometry).width = w;
    return { entity: ent, usedIds: used };
}
