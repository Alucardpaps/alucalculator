/**
 * 〰 AluCAD — PLINE: one polyline entity built from line and arc segments (AutoCAD PLINE).
 *
 * Line mode:  next point | A (arc mode) | C (close) | U (undo last segment) | W / H (width)
 * Arc mode:   end point (tangent to the previous segment) | A (included angle) |
 *             S (second point, three-point arc) | L (line mode) | C | U | W / H
 * Enter, right-click or double-click finishes; Esc keeps the segments drawn so far (as AutoCAD).
 * Points: click (object snaps apply), x,y | @dx,dy | @dist<angle | a plain distance along the
 * rubber band. ORTHO and polar tracking constrain each new point exactly like LINE.
 *
 * Result: a POLYLINE entity; arc segments are stored as bulges (DXF group code 42,
 * bulge = tan(θ/4)), the width as the constant global width (DXF code 43).
 * Methodology (Scientific tier): tangent continuation from the tangent–chord angle theorem,
 * three-point arcs from the inscribed-angle theorem — see kernel/polylineArcs.ts.
 */

import { BaseCommand } from '../BaseCommand';
import type { Point, PolylineGeometry } from '../../kernel/types';
import { createPolylineEntity } from '../../kernel/types';
import { useCadStore } from '../../store/cadStore';
import { constrainOrthoPolar } from '../orthoPolar';
import { finishWithMessage } from './AutoDimensionTool';
import {
    bulgeFromAngle, bulgeFromTangent, bulgeFromThreePoints, polylineSegmentList,
    segmentEndTangent, tidyBulges,
} from '../../kernel/polylineArcs';
import { canvasPalette } from '../../render/canvasTheme';

type Mode = 'LINE' | 'ARC';
type Pending = null | 'WIDTH' | 'HALFWIDTH' | 'ARC_SECOND' | 'ARC_ANGLE';

const MIN_SEG = 1e-6;
const DEFAULT_TANGENT: Point = { x: 1, y: 0 };

/** Pure state machine of a polyline being drawn — kept separate so it can be unit-tested. */
export class PolylineDraft {
    vertices: Point[] = [];
    /** bulges[i] = segment vertices[i] → vertices[i+1] */
    bulges: number[] = [];
    mode: Mode = 'LINE';
    width = 0;
    /** three-point arc: the point the arc passes through */
    arcThrough: Point | null = null;
    /** fixed included angle (radians, + CCW) for the next arc */
    arcAngle: number | null = null;

    get last(): Point | null { return this.vertices.length ? this.vertices[this.vertices.length - 1] : null; }
    get segmentCount(): number { return Math.max(0, this.vertices.length - 1); }

    /** Direction the polyline leaves its last vertex (start of the next tangent arc). */
    tangent(): Point {
        if (this.vertices.length < 2) return DEFAULT_TANGENT;
        const segs = polylineSegmentList({ vertices: this.vertices, closed: false, bulges: this.bulges });
        return segmentEndTangent(segs[segs.length - 1]);
    }

    /** Bulge of the next segment ending at `end` (0 in line mode). */
    bulgeTo(end: Point): number {
        const a = this.last;
        if (!a || this.mode === 'LINE') return 0;
        if (this.arcThrough) return bulgeFromThreePoints(a, this.arcThrough, end);
        if (this.arcAngle !== null) return bulgeFromAngle(this.arcAngle);
        return bulgeFromTangent(a, this.tangent(), end);
    }

    /** Adds the next vertex; returns false for a zero-length segment. */
    add(p: Point): boolean {
        const a = this.last;
        if (!a) { this.vertices.push(p); return true; }
        if (Math.hypot(p.x - a.x, p.y - a.y) < MIN_SEG) return false;
        this.bulges.push(this.bulgeTo(p));
        this.vertices.push(p);
        this.arcThrough = null;
        this.arcAngle = null;
        return true;
    }

    undo(): boolean {
        if (this.vertices.length === 0) return false;
        this.vertices.pop();
        if (this.bulges.length >= this.vertices.length && this.bulges.length) this.bulges.pop();
        this.arcThrough = null;
        this.arcAngle = null;
        return true;
    }

    /** Closing is possible with two line segments, or one segment when the closing one is an arc. */
    canClose(): boolean {
        return this.mode === 'ARC' ? this.vertices.length >= 2 : this.vertices.length >= 3;
    }

    /** The geometry of the finished polyline (closed: the closing segment follows the current mode). */
    geometry(closed: boolean): PolylineGeometry {
        const bulges = [...this.bulges];
        if (closed) bulges.push(this.bulgeTo(this.vertices[0]));
        const g: PolylineGeometry = { type: 'POLYLINE', vertices: [...this.vertices], closed };
        const b = tidyBulges(bulges);
        if (b) g.bulges = b;
        if (this.width > 0) g.width = this.width;
        return g;
    }

    /** Preview: committed segments plus the rubber band to `cursor`. */
    previewGeometry(cursor: Point): PolylineGeometry {
        const g: PolylineGeometry = { type: 'POLYLINE', vertices: [...this.vertices, cursor], closed: false };
        const b = tidyBulges([...this.bulges, this.bulgeTo(cursor)]);
        if (b) g.bulges = b;
        if (this.width > 0) g.width = this.width;
        return g;
    }
}

/** Parses x,y | @dx,dy | @dist<angle | dist<angle (degrees, CCW from +X, Y up). */
export function parsePointInput(text: string, from: Point | null): Point | null {
    const t = text.trim();
    const num = (s: string) => (s.trim() === '' ? NaN : Number(s.trim()));
    if (t.includes('<')) {
        const rel = t.startsWith('@');
        const [d, a] = (rel ? t.slice(1) : t).split('<').map(num);
        if (!Number.isFinite(d) || !Number.isFinite(a)) return null;
        // dynamic-input convention: polar entry is relative to the last point (with or without @)
        const base = from ?? { x: 0, y: 0 };
        const r = (a * Math.PI) / 180;
        return { x: base.x + d * Math.cos(r), y: base.y + d * Math.sin(r) };
    }
    const parts = (t.startsWith('@') ? t.slice(1) : t).split(',');
    if (parts.length !== 2) return null;
    const [x, y] = parts.map(num);
    if (!Number.isFinite(x) || !Number.isFinite(y)) return null;
    if (t.startsWith('@')) return from ? { x: from.x + x, y: from.y + y } : null;
    return { x, y };
}

export class PolylineTool extends BaseCommand {
    public id = 'PLINE';
    public name = 'PLINE';
    public displayName = 'Polyline';

    private draft = new PolylineDraft();
    private pending: Pending = null;
    private cursor: Point | null = null;

    start(): void {
        this.draft = new PolylineDraft();
        this.pending = null;
        this.cursor = null;
        this.setPrompt('PLINE: specify start point:');
    }

    /** Draft state (read-only use: tests, HUD). */
    get state(): PolylineDraft { return this.draft; }

    private promptNext(): void {
        if (!this.draft.last) { this.setPrompt('PLINE: specify start point:'); return; }
        if (this.pending === 'ARC_SECOND') {
            this.setPrompt(this.draft.arcThrough ? 'Specify end point of arc:' : 'Specify second point of arc:');
            return;
        }
        if (this.draft.mode === 'ARC') {
            this.setPrompt('Specify end point of arc or [Angle/Line/Second pt/Close/Undo/Width] (Enter to finish):');
        } else {
            this.setPrompt('Specify next point or [Arc/Close/Undo/Width] (Enter to finish):');
        }
    }

    /** Snapped point → constrained point (ORTHO / polar from the last vertex). */
    private constrain(p: Point): Point {
        const a = this.draft.last;
        if (!a || this.pending === 'ARC_SECOND' && !this.draft.arcThrough) return p;
        return constrainOrthoPolar(a, p);
    }

    onMouseMove(point: Point): void {
        this.cursor = point;
        const st = useCadStore.getState();
        if (!this.draft.last) return;
        const end = this.constrain(point);
        const g = this.pending === 'ARC_SECOND' && !this.draft.arcThrough
            ? { ...this.draft.previewGeometry(end), bulges: undefined }
            : this.draft.previewGeometry(end);
        const preview = createPolylineEntity(g.vertices, false, st.activeLayerId, '#ffffff');
        preview.geometry = g;
        st.setPreviewEntity(preview);
    }

    onPointInput(point: Point): void {
        if (this.pending === 'WIDTH' || this.pending === 'HALFWIDTH' || this.pending === 'ARC_ANGLE') {
            // a click while a value is expected: take the distance / direction from the last vertex
            const a = this.draft.last;
            if (a && this.pending !== 'ARC_ANGLE') { this.applyWidth(Math.hypot(point.x - a.x, point.y - a.y)); return; }
            if (a && this.pending === 'ARC_ANGLE') {
                this.applyAngle(Math.atan2(point.y - a.y, point.x - a.x) * 180 / Math.PI);
                return;
            }
        }
        if (this.pending === 'ARC_SECOND' && !this.draft.arcThrough) {
            this.draft.arcThrough = point;
            this.promptNext();
            return;
        }
        this.commitPoint(this.draft.last ? this.constrain(point) : point);
    }

    private commitPoint(p: Point): void {
        if (!this.draft.add(p)) return; // zero-length: ignore the click
        if (this.pending === 'ARC_SECOND') this.pending = null;
        useCadStore.getState().setPreviewEntity(null);
        this.promptNext();
    }

    private applyWidth(v: number): void {
        if (!Number.isFinite(v) || v < 0) { this.setPrompt('Invalid width: {v}', { v }); return; }
        this.draft.width = this.pending === 'HALFWIDTH' ? 2 * v : v;
        this.pending = null;
        this.promptNext();
    }

    private applyAngle(deg: number): void {
        if (!Number.isFinite(deg) || deg === 0 || Math.abs(deg) >= 360) { this.setPrompt('Invalid angle: {v}', { v: deg }); return; }
        this.draft.arcAngle = (deg * Math.PI) / 180;
        this.pending = null;
        this.setPrompt('Specify end point of arc:');
    }

    onValueInput(value: string): void {
        const raw = value.trim();
        const v = raw.toUpperCase();
        if (v === '' || v === 'ENTER') { this.complete(false); return; }

        if (this.pending === 'WIDTH' || this.pending === 'HALFWIDTH') {
            this.applyWidth(Number(raw));
            return;
        }
        if (this.pending === 'ARC_ANGLE') {
            this.applyAngle(Number(raw));
            return;
        }

        switch (v) {
            case 'A': case 'ARC':
                if (this.draft.mode === 'ARC' && v === 'A') {
                    this.pending = 'ARC_ANGLE';
                    this.setPrompt('Specify included angle (degrees, + = counter-clockwise):');
                } else {
                    this.draft.mode = 'ARC';
                    this.pending = null;
                    this.promptNext();
                }
                return;
            case 'AN': case 'ANGLE':
                if (this.draft.mode === 'ARC') {
                    this.pending = 'ARC_ANGLE';
                    this.setPrompt('Specify included angle (degrees, + = counter-clockwise):');
                    return;
                }
                break;
            case 'L': case 'LINE':
                this.draft.mode = 'LINE';
                this.draft.arcThrough = null;
                this.draft.arcAngle = null;
                this.pending = null;
                this.promptNext();
                return;
            case 'S': case 'SECOND':
                if (this.draft.mode === 'ARC' && this.draft.last) {
                    this.pending = 'ARC_SECOND';
                    this.draft.arcThrough = null;
                    this.promptNext();
                    return;
                }
                break;
            case 'C': case 'CL': case 'CLOSE':
                if (!this.draft.canClose()) { this.setPrompt('Close needs more segments — keep drawing:'); return; }
                this.complete(true);
                return;
            case 'U': case 'UNDO':
                if (!this.draft.undo()) { this.setPrompt('PLINE: specify start point:'); return; }
                this.pending = null;
                useCadStore.getState().setPreviewEntity(null);
                if (this.cursor) this.onMouseMove(this.cursor);
                this.promptNext();
                return;
            case 'W': case 'WIDTH':
                this.pending = 'WIDTH';
                this.setPrompt('Specify width <{w}>:', { w: this.draft.width });
                return;
            case 'H': case 'HALFWIDTH':
                this.pending = 'HALFWIDTH';
                this.setPrompt('Specify half-width <{w}>:', { w: this.draft.width / 2 });
                return;
        }

        const from = this.draft.last;
        const p = parsePointInput(raw, from);
        if (p) { this.onTypedPoint(p); return; }

        // plain distance along the rubber band (direction of the cursor from the last vertex)
        const dist = Number(raw);
        if (from && Number.isFinite(dist) && dist > 0) {
            const cur = this.cursor ? this.constrain(this.cursor) : null;
            let dx = 1, dy = 0;
            if (cur) {
                const len = Math.hypot(cur.x - from.x, cur.y - from.y);
                if (len > 1e-9) { dx = (cur.x - from.x) / len; dy = (cur.y - from.y) / len; }
            }
            this.onTypedPoint({ x: from.x + dx * dist, y: from.y + dy * dist });
            return;
        }
        this.setPrompt('Invalid input: {v}. Use a point, distance, x,y, @dx,dy, @dist<angle or an option letter.', { v: raw });
    }

    /** A typed point is exact: no ORTHO / polar adjustment (AutoCAD direct entry). */
    private onTypedPoint(p: Point): void {
        if (this.pending === 'ARC_SECOND' && !this.draft.arcThrough) {
            this.draft.arcThrough = p;
            this.promptNext();
            return;
        }
        this.commitPoint(p);
    }

    onKeyInput(key: string): void {
        if (key === 'Enter') { this.complete(false); return; }
        if (key === 'Escape') { this.cancel(); return; }
    }

    /** Adds the polyline (when it has a segment) and ends the command. */
    private complete(closed: boolean): void {
        const n = this.draft.vertices.length;
        let segments = 0;
        if (n >= 2) {
            const st = useCadStore.getState();
            const g = this.draft.geometry(closed);
            const ent = createPolylineEntity(g.vertices, closed, st.activeLayerId, '#ffffff');
            ent.geometry = g;
            st.pushHistory('Polyline');
            st.addEntity(ent);
            segments = closed ? n : n - 1;
        }
        this.draft = new PolylineDraft();
        this.pending = null;
        useCadStore.getState().setPreviewEntity(null);
        if (segments) finishWithMessage(() => this.finish(), 'Polyline created ({n} segments).', { n: segments });
        else this.finish();
    }

    /** Esc / switching command: keep what was drawn (AutoCAD), then reset. */
    cancel(): void {
        if (this.draft.vertices.length >= 2) {
            const st = useCadStore.getState();
            const g = this.draft.geometry(false);
            const ent = createPolylineEntity(g.vertices, false, st.activeLayerId, '#ffffff');
            ent.geometry = g;
            st.pushHistory('Polyline');
            st.addEntity(ent);
        }
        this.draft = new PolylineDraft();
        this.pending = null;
        this.cursor = null;
        useCadStore.getState().setPreviewEntity(null);
        super.cancel();
    }

    renderPreview(ctx: CanvasRenderingContext2D, w2s: (p: Point) => Point): void {
        const a = this.draft.last;
        if (!a || !this.cursor) return;
        const end = this.constrain(this.cursor);
        const sp = w2s(this.cursor);
        let text: string;
        const b = this.pending === 'ARC_SECOND' && !this.draft.arcThrough ? 0 : this.draft.bulgeTo(end);
        if (Math.abs(b) > 1e-12) {
            const chord = Math.hypot(end.x - a.x, end.y - a.y);
            const theta = 4 * Math.atan(b);
            const r = chord / (2 * Math.sin(Math.abs(theta) / 2));
            text = `ARC  R ${r.toFixed(2)} | ${(theta * 180 / Math.PI).toFixed(1)}°`;
        } else {
            const d = Math.hypot(end.x - a.x, end.y - a.y);
            let ang = Math.atan2(end.y - a.y, end.x - a.x) * 180 / Math.PI;
            if (ang < 0) ang += 360;
            text = `L ${d.toFixed(2)} | ∠${ang.toFixed(1)}°`;
        }
        if (this.draft.width > 0) text += ` | W ${this.draft.width}`;
        const pal = canvasPalette();
        ctx.save();
        ctx.font = '500 10px "JetBrains Mono", monospace';
        const w = ctx.measureText(text).width + 12;
        const x = sp.x + 14, y = sp.y - 12;
        ctx.setLineDash([]);
        ctx.fillStyle = pal.labelBg;
        ctx.strokeStyle = pal.preview;
        ctx.lineWidth = 1;
        ctx.fillRect(x, y - 8, w, 16);
        ctx.strokeRect(x, y - 8, w, 16);
        ctx.fillStyle = pal.preview;
        ctx.textBaseline = 'middle';
        ctx.fillText(text, x + 6, y);
        ctx.restore();
    }
}
