/**
 * ✛ AluCAD — centre-line tool family (ISO 128-20 line type 04.1, thin long-dash dotted).
 *
 *   CENTERMARK     pick holes / arcs → two perpendicular centre lines each (repeats until Esc).
 *                  When the hole sits on a bolt circle, type B for the pitch circle + radial lines.
 *   CENTER_BOLT    pick a hole of a bolt circle → pitch circle + radial centre lines.
 *   CENTER_BETWEEN pick two lines → mid-parallel or angle bisector, trimmed to the overlap.
 *   CENTER_SYMMETRY pick a profile (or pre-select) → mirror axes, or "not symmetric".
 *                  Type S to toggle the ISO 128-3 symmetry symbol.
 *   CENTER_SLOT    pick a slot → straight / curved centre line + end-centre marks.
 *   CENTER_ARCS    pick arcs, or type a radius to mark every arc ≥ that radius.
 *   CENTER_SHAFT   pick a turned profile (full or half section) → long axis.
 *   CENTER_POLYGON pick a rectangle / polygon / closed polyline → two centre lines through the centroid.
 *   CENTERLINE     draw a centre line point to point (object snaps apply).
 *
 * Results are LINE / CIRCLE / ARC entities on the "CENTER" layer (linetype CENTER), marked
 * isFixed so they add no sketch DOF — reference geometry, never dimensioned by DIMAUTO.
 * Associativity: centre lines are grouped with the hole / profile they were made from, so
 * moving that group moves them too; they do not follow a later radius or shape edit.
 */

import { BaseCommand } from '../BaseCommand';
import type { CadEntity, Layer, Point } from '../../kernel/types';
import { createArcEntity, createCircleEntity, createLineEntity } from '../../kernel/types';
import { useCadStore } from '../../store/cadStore';
import { findEntityAtPoint } from '../../geometry/GeometryUtils';
import { isEntityShown } from '../../kernel/layers';
import { spatialIndex } from '../../geometry/SpatialIndex';
import { rectangleCorners, polygonVertices } from '../../kernel/shapes';
import {
    CENTRE_OVERHANG, arcCenterMarks, axisSegment, boltCircleCenterlines, centerMark, detectSlot,
    featuresOf, findBoltCircle, findSymmetryAxes, midLineBetween, pickRound, polygonCenterlines,
    shaftAxis, slotCenterlines, symmetrySymbol, type CenterGeometry,
} from '../../geometry/centerLines';
import type { CircleF, Seg } from '../../geometry/autoDimension';
import { centreLayerIds, finishWithMessage } from './AutoDimensionTool';

export type CenterLineMode = 'MARK' | 'BOLT' | 'BETWEEN' | 'SYMMETRY' | 'SLOT' | 'ARCS' | 'SHAFT' | 'POLYGON' | 'DRAW';

export const CENTER_LAYER_NAME = 'CENTER';

/** The centre-line layer (created on first use, without changing the active layer). */
export function ensureCenterLayer(): string {
    const st = useCadStore.getState();
    const found = st.layers.find((l) => l.name.toUpperCase() === CENTER_LAYER_NAME && String(l.lineType).toUpperCase() === 'CENTER')
        ?? st.layers.find((l) => String(l.lineType).toUpperCase() === 'CENTER');
    if (found) return found.id;
    const layer: Layer = {
        id: `layer-center-${Date.now()}`, name: CENTER_LAYER_NAME, color: '#ffffff',
        visible: true, locked: false, frozen: false, lineType: 'CENTER', lineWeight: 0.25,
    };
    useCadStore.setState({ layers: [...st.layers, layer] });
    return layer.id;
}

const PICK_PX = 10;
const ANNOTATION_TYPES = new Set(['DIMENSION', 'LEADER', 'TEXT', 'SURFACE_FINISH', 'HATCH']);

/** Entities connected to `seed` through shared end points (one closed profile drawn as lines). */
function connectedProfile(seed: CadEntity, all: readonly CadEntity[], skip: readonly string[]): CadEntity[] {
    const ends = (e: CadEntity): Point[] => {
        const f = featuresOf([e], skip);
        const pts: Point[] = [];
        for (const s of f.segs) pts.push(s.a, s.b);
        for (const a of f.arcs) pts.push({ x: a.c.x + a.r * Math.cos(a.start), y: a.c.y + a.r * Math.sin(a.start) }, { x: a.c.x + a.r * Math.cos(a.end), y: a.c.y + a.r * Math.sin(a.end) });
        return pts;
    };
    const pool = all.filter((e) => isEntityShown(e) && !skip.includes(e.layerId));
    const out = [seed];
    const queue = [seed];
    while (queue.length) {
        const cur = ends(queue.pop()!);
        for (const e of pool) {
            if (out.includes(e)) continue;
            if (ends(e).some((p) => cur.some((q) => Math.hypot(p.x - q.x, p.y - q.y) <= 1e-3))) { out.push(e); queue.push(e); }
        }
    }
    // holes and arcs inside the profile's extents belong to it too
    const f = featuresOf(out, skip);
    const xs = f.segs.flatMap((s) => [s.a.x, s.b.x]).concat(f.arcs.flatMap((a) => [a.c.x - a.r, a.c.x + a.r]));
    const ys = f.segs.flatMap((s) => [s.a.y, s.b.y]).concat(f.arcs.flatMap((a) => [a.c.y - a.r, a.c.y + a.r]));
    if (xs.length) {
        const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
        for (const e of pool) {
            const g = e.geometry as any;
            if (out.includes(e) || g.type !== 'CIRCLE') continue;
            if (g.center.x - g.radius >= x0 && g.center.x + g.radius <= x1 && g.center.y - g.radius >= y0 && g.center.y + g.radius <= y1) out.push(e);
        }
    }
    return out;
}

export class CenterLineTool extends BaseCommand {
    public id: string;
    public name = 'CENTERLINE';
    public displayName: string;
    private firstLine: Seg | null = null;
    private firstPoint: Point | null = null;
    private lastHole: { hole: CircleF; source: CadEntity } | null = null;
    private withSymbol = true;
    private cursor: Point | null = null;

    constructor(public readonly mode: CenterLineMode = 'MARK') {
        super();
        this.id = {
            MARK: 'CENTERMARK', BOLT: 'CENTER_BOLT', BETWEEN: 'CENTER_BETWEEN', SYMMETRY: 'CENTER_SYMMETRY',
            SLOT: 'CENTER_SLOT', ARCS: 'CENTER_ARCS', SHAFT: 'CENTER_SHAFT', POLYGON: 'CENTER_POLYGON', DRAW: 'CENTERLINE',
        }[mode];
        this.displayName = `Centre lines (${mode})`;
    }

    private skip() { return centreLayerIds(); }
    /** Pickable geometry: visible, not on a centre-line layer, not an annotation (dimension, leader, text). */
    private pool() {
        const skip = this.skip();
        return useCadStore.getState().entities.filter((e) => isEntityShown(e) && !skip.includes(e.layerId) && !ANNOTATION_TYPES.has(e.geometry.type));
    }
    private tol() { return PICK_PX / (useCadStore.getState().viewport.zoom || 1); }

    start(): void {
        const st = useCadStore.getState();
        const selected = this.pool().filter((e) => st.selectedIds.includes(e.id));
        switch (this.mode) {
            case 'MARK': return this.setPrompt('Centre mark: pick a hole or arc (Esc to finish):');
            case 'BOLT': return this.setPrompt('Bolt circle: pick a hole of the pattern:');
            case 'BETWEEN': return this.setPrompt('Centre line between: pick the 1st line:');
            case 'SYMMETRY':
                if (selected.length) { this.symmetry(selected); return; }
                return this.setPrompt('Symmetry axis: pick a profile (S = symbol on/off):');
            case 'SLOT': return this.setPrompt('Slot centre line: pick the slot:');
            case 'ARCS': return this.setPrompt('Arc centre marks: pick an arc, or type a minimum radius to mark all arcs:');
            case 'SHAFT': return this.setPrompt('Shaft axis: pick the turned profile:');
            case 'POLYGON': return this.setPrompt('Centre lines: pick a rectangle, polygon or closed polyline:');
            case 'DRAW': return this.setPrompt('Centre line: pick the 1st point:');
        }
    }

    /** Add the geometry as centre-line entities; group them with `source` when given. */
    private emit(g: CenterGeometry, source: CadEntity[] = []): number {
        const layer = ensureCenterLayer();
        const color = '#ffffff';
        const ents: CadEntity[] = [
            ...g.segs.map((s) => createLineEntity(s.a, s.b, layer, color)),
            ...g.circles.map((c) => createCircleEntity(c.c, c.r, layer, color)),
            ...g.arcs.map((a) => createArcEntity(a.c, a.r, a.start, a.end, layer, color)),
        ].map((e) => ({ ...e, isFixed: true }));
        if (ents.length === 0) return 0;
        const st = useCadStore.getState();
        st.pushHistory('Centre lines'); // one undo step for marks + grouping
        let entities = st.entities;
        if (source.length) {
            const gid = source.find((s) => s.groupId)?.groupId ?? `grp_${crypto.randomUUID().slice(0, 8)}`;
            for (const e of ents) e.groupId = gid;
            const ids = new Set(source.map((s) => s.id));
            entities = entities.map((e) => (ids.has(e.id) && e.groupId !== gid ? { ...e, groupId: gid } : e));
        }
        const combined = [...entities, ...ents];
        useCadStore.setState({ entities: combined });
        spatialIndex.rebuild(combined);
        return ents.length;
    }

    onMouseMove(point: Point): void {
        this.cursor = point;
    }

    onPointInput(point: Point): void {
        const st = useCadStore.getState();
        const pool = this.pool();
        const tol = this.tol();
        const roundModes = this.mode === 'MARK' || this.mode === 'BOLT' || this.mode === 'ARCS';
        const pickPool = roundModes ? pool.filter((e) => e.geometry.type === 'CIRCLE' || e.geometry.type === 'ARC') : pool;
        const picked = findEntityAtPoint(point, pickPool, st.viewport.zoom);

        switch (this.mode) {
            case 'MARK':
            case 'BOLT':
            case 'ARCS': {
                if (!picked) return; // empty space: nothing
                const f = featuresOf([picked], this.skip());
                const hit = pickRound(point, f, Number.POSITIVE_INFINITY);
                if (!hit) return;
                if (this.mode === 'ARCS' && hit.kind !== 'arc') return;
                const round = hit.kind === 'circle' ? hit.c : { c: hit.a.c, r: hit.a.r };
                if (this.mode === 'BOLT') { this.boltFor(round, picked); return; }
                this.emit(centerMark(round.c, round.r, CENTRE_OVERHANG), [picked]);
                if (hit.kind === 'circle') {
                    const all = featuresOf(pool, this.skip()).circles;
                    const bc = findBoltCircle(round, all);
                    this.lastHole = { hole: round, source: picked };
                    if (bc) { this.setPrompt('Hole is on a bolt circle (PCD Ø{d}): type B for pitch circle + radial lines, or pick the next hole:', { d: Math.round(bc.r * 200) / 100 }); return; }
                }
                this.setPrompt(this.mode === 'ARCS' ? 'Arc centre marks: pick the next arc (Esc to finish):' : 'Centre mark: pick the next hole or arc (Esc to finish):');
                return;
            }
            case 'BETWEEN': {
                const seg = picked ? featuresOf([picked], this.skip()).segs.sort((a, b) => distToSeg(point, a) - distToSeg(point, b))[0] : null;
                if (!seg || distToSeg(point, seg) > tol * 3) return;
                if (!this.firstLine) { this.firstLine = seg; this.setPrompt('Centre line between: pick the 2nd line:'); return; }
                const mid = midLineBetween(this.firstLine, seg, CENTRE_OVERHANG);
                this.firstLine = null;
                if (!mid) { this.setPrompt('The lines do not overlap — pick the 1st line again:'); return; }
                this.emit({ segs: [mid], circles: [], arcs: [] });
                this.setPrompt('Centre line between: pick the 1st line of the next pair (Esc to finish):');
                return;
            }
            case 'SYMMETRY': {
                if (!picked) return;
                this.symmetry(connectedProfile(picked, pool, this.skip()));
                return;
            }
            case 'SLOT': {
                if (!picked) return;
                const prof = connectedProfile(picked, pool, this.skip());
                const slot = detectSlot(featuresOf(prof, this.skip()));
                if (!slot) { this.setPrompt('Not a slot (needs two equal end arcs joined by parallel lines or concentric arcs). Pick again:'); return; }
                this.emit(slotCenterlines(slot, CENTRE_OVERHANG), prof);
                this.setPrompt('Slot centre line added. Pick the next slot (Esc to finish):');
                return;
            }
            case 'SHAFT': {
                if (!picked) return;
                const prof = connectedProfile(picked, pool, this.skip());
                const ax = shaftAxis(featuresOf(prof, this.skip()), CENTRE_OVERHANG);
                if (!ax) { this.setPrompt('No axis found: the profile is neither symmetric nor a half-section on a straight edge. Pick again:'); return; }
                this.emit({ segs: [ax], circles: [], arcs: [] }, prof);
                this.setPrompt('Shaft axis added. Pick the next profile (Esc to finish):');
                return;
            }
            case 'POLYGON': {
                if (!picked) return;
                const g = picked.geometry as any;
                const pts: Point[] | null = g.type === 'RECTANGLE' ? rectangleCorners(g)
                    : g.type === 'HEXAGON' || g.type === 'POLYGON' ? polygonVertices(g)
                    : g.type === 'POLYLINE' && g.closed && g.vertices?.length > 2 ? g.vertices
                    : null;
                if (!pts) { this.setPrompt('Pick a rectangle, polygon or closed polyline:'); return; }
                this.emit(polygonCenterlines(pts, CENTRE_OVERHANG), [picked]);
                this.setPrompt('Centre lines added. Pick the next shape (Esc to finish):');
                return;
            }
            case 'DRAW': {
                if (!this.firstPoint) { this.firstPoint = point; this.setPrompt('Centre line: pick the 2nd point:'); return; }
                this.emit({ segs: [{ a: this.firstPoint, b: point }], circles: [], arcs: [] });
                this.firstPoint = null;
                this.setPrompt('Centre line: pick the 1st point of the next line (Esc to finish):');
                return;
            }
        }
    }

    private boltFor(hole: CircleF, source: CadEntity): void {
        const pool = this.pool();
        const circles = featuresOf(pool, this.skip()).circles;
        const bc = findBoltCircle(hole, circles);
        if (!bc) { this.setPrompt('This hole is not part of a bolt circle (≥ 3 equal holes on one circle). Pick another:'); return; }
        const sources = pool.filter((e) => e.geometry.type === 'CIRCLE' && bc.holes.some((h) => Math.hypot(h.c.x - (e.geometry as any).center.x, h.c.y - (e.geometry as any).center.y) <= 1e-3 && Math.abs(h.r - (e.geometry as any).radius) <= 1e-3));
        this.emit(boltCircleCenterlines(bc, CENTRE_OVERHANG), sources.length ? sources : [source]);
        this.setPrompt('Bolt circle centre lines added ({n} holes). Pick the next hole (Esc to finish):', { n: bc.holes.length });
    }

    private symmetry(profile: CadEntity[]): void {
        const f = featuresOf(profile, this.skip());
        const axes = findSymmetryAxes(f);
        if (axes.length === 0) { this.setPrompt('Not symmetric. Pick another profile (Esc to finish):'); return; }
        const segs: Seg[] = [];
        for (const ax of axes) {
            const s = axisSegment(f, ax, CENTRE_OVERHANG + 2);
            segs.push(s);
            if (this.withSymbol) segs.push(...symmetrySymbol(s));
        }
        this.emit({ segs, circles: [], arcs: [] }, profile);
        this.setPrompt('{n} symmetry axis/axes added. Pick another profile (Esc to finish):', { n: axes.length });
    }

    onValueInput(value: string): void {
        const v = value.trim().toUpperCase();
        // Enter / right-click / double-click end the command (AutoCAD convention)
        if (v === '' || v === 'ENTER') { this.end(); return; }
        if (this.mode === 'MARK' && v === 'B' && this.lastHole) { this.boltFor(this.lastHole.hole, this.lastHole.source); return; }
        if (this.mode === 'SYMMETRY' && v === 'S') {
            this.withSymbol = !this.withSymbol;
            this.setPrompt(this.withSymbol ? 'Symmetry symbol on. Pick a profile:' : 'Symmetry symbol off. Pick a profile:');
            return;
        }
        if (this.mode === 'ARCS') {
            const r = parseFloat(v.replace(/^R/, ''));
            if (Number.isFinite(r)) {
                const st = useCadStore.getState();
                const pool = this.pool();
                const scope = st.selectedIds.length ? pool.filter((e) => st.selectedIds.includes(e.id)) : pool;
                const arcs = featuresOf(scope, this.skip()).arcs;
                const n = this.emit(arcCenterMarks(arcs, r, CENTRE_OVERHANG));
                finishWithMessage(() => this.finish(), 'Centre marks added to {n} arcs with R ≥ {r}.', { n: n / 2, r });
                return;
            }
        }
        super.onValueInput(value);
    }

    onKeyInput(key: string): void {
        if (key === 'Escape' || key === 'Enter') { this.end(); return; }
        super.onKeyInput(key);
    }

    /** Ends the command: drops the half-picked state and its rubber band, then returns to idle. */
    private end(): void {
        this.firstLine = null;
        this.firstPoint = null;
        this.cursor = null;
        this.finish();
    }

    cancel(): void {
        this.firstLine = null;
        this.firstPoint = null;
        super.cancel();
    }

    renderPreview(ctx: CanvasRenderingContext2D, w2s: (p: Point) => Point): void {
        if (this.mode !== 'DRAW' || !this.firstPoint || !this.cursor) return;
        const a = w2s(this.firstPoint), b = w2s(this.cursor);
        ctx.save();
        ctx.setLineDash([12, 3, 2, 3]);
        ctx.lineWidth = 1;
        ctx.strokeStyle = getComputedStyle(document.documentElement).getPropertyValue('--cyan').trim() || 'currentColor';
        ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke();
        ctx.restore();
    }
}

function distToSeg(p: Point, s: Seg): number {
    const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
    const l2 = dx * dx + dy * dy || 1;
    const t = Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2));
    return Math.hypot(p.x - (s.a.x + t * dx), p.y - (s.a.y + t * dy));
}
