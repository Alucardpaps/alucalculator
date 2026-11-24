/**
 * ✎ AluCAD — PEDIT (minimal): edit one polyline.
 *
 *   Select a polyline (a LINE or ARC is converted to a one-segment polyline first), then:
 *   C  close            O  open
 *   J  join — chains every line, arc and open polyline touching its ends (arcs stay exact)
 *   A  arc segment — pick a segment, then a point the arc passes through (3-point bulge)
 *   D  decurve — every arc segment back to a straight line
 *   W  constant width   X / Enter  exit
 *
 * Each option is one undo step. Pure geometry lives in kernel/polylineArcs.ts
 * (Scientific tier: DXF bulge convention, inscribed-angle theorem).
 */

import { BaseCommand } from '../BaseCommand';
import type { CadEntity, Point, PolylineGeometry } from '../../kernel/types';
import { useCadStore } from '../../store/cadStore';
import { findEntityAtPoint } from '../../geometry/GeometryUtils';
import { isEntityEditable, isEntityShown } from '../../kernel/layers';
import {
    bulgeFromThreePoints, joinIntoPolyline, polylineSegmentList, tidyBulges,
} from '../../kernel/polylineArcs';
import { nearestPointOnArc, nearestPointOnLine } from '../../geometry/SnapEngine';
import { finishWithMessage } from './AutoDimensionTool';

type Step = 'SELECT' | 'OPTION' | 'ARC_SEGMENT' | 'ARC_THROUGH' | 'WIDTH';

/** Pure PEDIT edits on a polyline geometry. */
export const peditOps = {
    close(g: PolylineGeometry): PolylineGeometry | null {
        if (g.closed || g.vertices.length < 3) return null;
        return { ...g, closed: true, ...(g.bulges ? { bulges: [...g.bulges.slice(0, g.vertices.length - 1), 0] } : {}) };
    },
    open(g: PolylineGeometry): PolylineGeometry | null {
        if (!g.closed) return null;
        const b = tidyBulges(g.bulges?.slice(0, g.vertices.length - 1));
        const { bulges: _drop, ...rest } = g;
        return { ...rest, closed: false, ...(b ? { bulges: b } : {}) };
    },
    decurve(g: PolylineGeometry): PolylineGeometry | null {
        if (!g.bulges) return null;
        const { bulges: _drop, ...rest } = g;
        return rest;
    },
    /** Turns segment `i` into the arc through `through`. */
    arcSegment(g: PolylineGeometry, i: number, through: Point): PolylineGeometry | null {
        const segs = polylineSegmentList(g);
        const s = segs[i];
        if (!s) return null;
        const bulge = bulgeFromThreePoints(s.a, through, s.b);
        if (bulge === 0) return null;
        const bulges = Array.from({ length: segs.length }, (_, k) => g.bulges?.[k] ?? 0);
        bulges[i] = bulge;
        return { ...g, bulges };
    },
    width(g: PolylineGeometry, w: number): PolylineGeometry {
        const { width: _drop, ...rest } = g;
        return w > 0 ? { ...rest, width: w } : rest;
    },
};

/** Index of the segment of `g` nearest to `p`. */
export function nearestSegmentIndex(g: PolylineGeometry, p: Point): number {
    let best = -1, bestD = Infinity;
    polylineSegmentList(g).forEach((s, i) => {
        const q = s.arc ? nearestPointOnArc(p, s.arc) : nearestPointOnLine(p, s.a, s.b);
        if (!q) return;
        const d = Math.hypot(p.x - q.x, p.y - q.y);
        if (d < bestD) { bestD = d; best = i; }
    });
    return best;
}

export class PeditTool extends BaseCommand {
    public id = 'PEDIT';
    public name = 'PEDIT';
    public displayName = 'Edit polyline';

    private step: Step = 'SELECT';
    private targetId: string | null = null;
    private segIndex = -1;

    start(): void {
        this.step = 'SELECT';
        this.targetId = null;
        const st = useCadStore.getState();
        const pre = st.entities.find((e) => st.selectedIds.includes(e.id) && this.convertible(e));
        if (pre && st.selectedIds.length === 1) { this.take(pre); return; }
        this.setPrompt('PEDIT: select a polyline, line or arc:');
    }

    private convertible(e: CadEntity): boolean {
        const t = e.geometry.type;
        return isEntityShown(e) && isEntityEditable(e) && (t === 'POLYLINE' || t === 'LINE' || t === 'ARC');
    }

    private target(): CadEntity | null {
        return useCadStore.getState().entities.find((e) => e.id === this.targetId) ?? null;
    }

    /** Use `e` as the polyline to edit (a LINE / ARC becomes a one-segment polyline). */
    private take(e: CadEntity): void {
        if (e.geometry.type !== 'POLYLINE') {
            const res = joinIntoPolyline([e]);
            if (!res) { this.setPrompt('PEDIT: select a polyline, line or arc:'); return; }
            const st = useCadStore.getState();
            st.pushHistory('PEDIT convert');
            st.removeEntity(e.id);
            st.addEntity(res.entity);
            this.targetId = res.entity.id;
        } else {
            this.targetId = e.id;
        }
        this.step = 'OPTION';
        this.promptOptions();
    }

    private promptOptions(): void {
        const g = this.target()?.geometry as PolylineGeometry | undefined;
        this.setPrompt(g?.closed
            ? 'PEDIT: [Open/Join/Arc segment/Decurve/Width/eXit] (Enter to finish):'
            : 'PEDIT: [Close/Join/Arc segment/Decurve/Width/eXit] (Enter to finish):');
    }

    private apply(label: string, next: PolylineGeometry | null, nothing: string): void {
        const e = this.target();
        if (!e || !next) { this.setPrompt(nothing); return; }
        const st = useCadStore.getState();
        st.pushHistory(label);
        st.updateEntity(e.id, { geometry: next });
        this.step = 'OPTION';
        this.promptOptions();
    }

    onPointInput(point: Point): void {
        const st = useCadStore.getState();
        if (this.step === 'SELECT') {
            const pool = st.entities.filter((e) => this.convertible(e));
            const hit = findEntityAtPoint(point, pool, st.viewport.zoom);
            if (hit) this.take(hit);
            return;
        }
        const e = this.target();
        if (!e || e.geometry.type !== 'POLYLINE') return;
        const g = e.geometry;
        if (this.step === 'ARC_SEGMENT') {
            this.segIndex = nearestSegmentIndex(g, point);
            if (this.segIndex < 0) return;
            this.step = 'ARC_THROUGH';
            this.setPrompt('PEDIT: pick a point the arc passes through:');
            return;
        }
        if (this.step === 'ARC_THROUGH') {
            this.apply('PEDIT arc segment', peditOps.arcSegment(g, this.segIndex, point), 'Point is on the segment — pick a point off it:');
        }
    }

    onValueInput(value: string): void {
        const raw = value.trim();
        const v = raw.toUpperCase();
        if (v === '' || v === 'ENTER' || v === 'X' || v === 'EXIT') { this.onKeyInput('Enter'); return; }
        const e = this.target();
        if (this.step === 'SELECT' || !e || e.geometry.type !== 'POLYLINE') { this.setPrompt('PEDIT: select a polyline, line or arc:'); return; }
        const g = e.geometry;
        if (this.step === 'WIDTH') {
            const w = Number(raw);
            if (!Number.isFinite(w) || w < 0) { this.setPrompt('Invalid width: {v}', { v: raw }); return; }
            this.apply('PEDIT width', peditOps.width(g, w), '');
            return;
        }
        switch (v) {
            case 'C': case 'CLOSE':
                this.apply('PEDIT close', peditOps.close(g), 'Already closed, or fewer than 3 vertices.');
                return;
            case 'O': case 'OPEN':
                this.apply('PEDIT open', peditOps.open(g), 'The polyline is already open.');
                return;
            case 'D': case 'DECURVE':
                this.apply('PEDIT decurve', peditOps.decurve(g), 'No arc segments to straighten.');
                return;
            case 'W': case 'WIDTH':
                this.step = 'WIDTH';
                this.setPrompt('Specify width <{w}>:', { w: g.width ?? 0 });
                return;
            case 'A': case 'ARC':
                this.step = 'ARC_SEGMENT';
                this.setPrompt('PEDIT: pick the segment to turn into an arc:');
                return;
            case 'J': case 'JOIN': {
                if (g.closed) { this.setPrompt('A closed polyline cannot be joined — open it first (O).'); return; }
                const st = useCadStore.getState();
                const pool = st.entities.filter((x) => x.id === e.id || (this.convertible(x) && !(x.geometry.type === 'POLYLINE' && (x.geometry as PolylineGeometry).closed)));
                const res = joinIntoPolyline(pool, 1e-3, e.id);
                if (!res || res.usedIds.length < 2) { this.setPrompt('Nothing touches the polyline ends.'); this.promptLater(); return; }
                st.pushHistory('PEDIT join');
                for (const id of res.usedIds) st.removeEntity(id);
                st.addEntity({ ...res.entity, id: e.id, layerId: e.layerId, color: e.color });
                this.targetId = e.id;
                this.setPrompt('{n} objects joined into the polyline.', { n: res.usedIds.length - 1 });
                this.promptLater();
                return;
            }
        }
        this.setPrompt('Invalid input: {v}. Use a point, distance, x,y, @dx,dy, @dist<angle or an option letter.', { v: raw });
    }

    /** Shows the option list again after a short status message. */
    private promptLater(): void {
        setTimeout(() => { if (this.targetId && this.step === 'OPTION') this.promptOptions(); }, 1500);
    }

    onKeyInput(key: string): void {
        if (key === 'Enter') {
            const done = this.targetId !== null;
            this.targetId = null;
            this.step = 'SELECT';
            if (done) finishWithMessage(() => this.finish(), 'Polyline edited.');
            else this.finish();
            return;
        }
        if (key === 'Escape') this.cancel();
    }

    cancel(): void {
        this.targetId = null;
        this.step = 'SELECT';
        super.cancel();
    }
}
