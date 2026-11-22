/**
 * 2D AluCAD object snap (OSNAP): nearest-on-entity, priority and pixel tolerance.
 * Heuristic Tier — regression tests for src/cad/geometry/SnapEngine.ts.
 */
import { describe, expect, it } from 'vitest';
import type { CadEntity, GeometryType, OSnapMode } from '../cad/kernel/types';
import {
    SNAP_PRIORITY,
    arcMidpoint,
    collectSnapCandidates,
    findSnapPoint,
    nearestPointOnArc,
    nearestPointOnCircle,
    nearestPointOnEntity,
    nearestPointOnLine,
    pickSnap,
    snapToleranceWorld,
} from '../cad/geometry/SnapEngine';
import { snapLabelKey } from '../cad/render/snapMarkers';

let n = 0;
const ent = (geometry: GeometryType): CadEntity => ({
    id: `e${++n}`, layerId: '0', color: '#ffffff', geometry, isVisible: true, isSelected: false,
});
const line = (x1: number, y1: number, x2: number, y2: number) => ent({ type: 'LINE', start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const ALL: OSnapMode[] = ['END', 'MID', 'CEN', 'INT', 'NEA', 'QUA'];
const close = (a: { x: number; y: number } | null | undefined, x: number, y: number) => {
    expect(a).toBeTruthy();
    expect(a!.x).toBeCloseTo(x, 9);
    expect(a!.y).toBeCloseTo(y, 9);
};

describe('nearest point on entities', () => {
    it('projects onto a line segment and clamps to its ends', () => {
        close(nearestPointOnLine({ x: 30, y: 7 }, { x: 0, y: 0 }, { x: 100, y: 0 }), 30, 0);
        close(nearestPointOnLine({ x: -20, y: 5 }, { x: 0, y: 0 }, { x: 100, y: 0 }), 0, 0);
        close(nearestPointOnLine({ x: 140, y: 5 }, { x: 0, y: 0 }, { x: 100, y: 0 }), 100, 0);
        // oblique line: (10,0) projected on y = x is (5,5)
        close(nearestPointOnLine({ x: 10, y: 0 }, { x: 0, y: 0 }, { x: 20, y: 20 }), 5, 5);
        expect(nearestPointOnLine({ x: 1, y: 1 }, { x: 2, y: 2 }, { x: 2, y: 2 })).toBeNull();
    });

    it('projects radially onto a circle', () => {
        close(nearestPointOnCircle({ x: 13, y: 0 }, { x: 0, y: 0 }, 10), 10, 0);
        const p = nearestPointOnCircle({ x: 3, y: 4 }, { x: 0, y: 0 }, 10);
        close(p, 6, 8);
        expect(Math.hypot(p.x, p.y)).toBeCloseTo(10, 12);
    });

    it('projects onto an arc inside its sweep and falls back to the nearer end outside it', () => {
        // quarter arc 0 → 90° (CCW), radius 10
        const arc = { center: { x: 0, y: 0 }, radius: 10, startAngle: 0, endAngle: Math.PI / 2 };
        close(nearestPointOnArc({ x: 12, y: 12 }, arc), 10 * Math.SQRT1_2, 10 * Math.SQRT1_2);
        close(nearestPointOnArc({ x: 5, y: -8 }, arc), 10, 0); // below the start → start point
        close(nearestPointOnArc({ x: -8, y: 5 }, arc), 0, 10); // left of the end → end point
        // arc crossing 0°: 270° → 90° CCW contains 0°
        const wrap = { center: { x: 0, y: 0 }, radius: 10, startAngle: 1.5 * Math.PI, endAngle: 0.5 * Math.PI };
        close(nearestPointOnArc({ x: 20, y: 0 }, wrap), 10, 0);
        close(arcMidpoint(wrap), 10, 0);
    });

    it('covers polylines including the closing segment', () => {
        const pl = ent({ type: 'POLYLINE', vertices: [{ x: 0, y: 0 }, { x: 10, y: 0 }, { x: 10, y: 10 }], closed: true });
        close(nearestPointOnEntity(pl, { x: 4, y: 5 }), 4.5, 4.5); // closing segment (10,10)→(0,0)
    });
});

describe('snap priority', () => {
    const zoom = 1; // 1 px per mm → 15 px tolerance = 15 mm
    const L = line(0, 0, 100, 0);

    it('catches any point along a line (On line / NEA)', () => {
        const s = findSnapPoint({ x: 30, y: 4 }, [L], ALL, zoom);
        expect(s?.mode).toBe('NEA');
        close(s?.point, 30, 0);
        expect(snapLabelKey(s!)).toBe('On line');
    });

    it('start / end points win over NEA and are told apart', () => {
        const s = findSnapPoint({ x: 6, y: 2 }, [L], ALL, zoom);
        expect(s?.mode).toBe('END');
        expect(s?.endpoint).toBe('start');
        close(s?.point, 0, 0);
        const e = findSnapPoint({ x: 93, y: -3 }, [L], ALL, zoom);
        expect(e?.endpoint).toBe('end');
        close(e?.point, 100, 0);
        expect(snapLabelKey(s!)).toBe('Start point');
        expect(snapLabelKey(e!)).toBe('End point');
    });

    it('midpoint wins over NEA, even though NEA is closer to the cursor', () => {
        const s = findSnapPoint({ x: 58, y: 1 }, [L], ALL, zoom);
        expect(s?.mode).toBe('MID');
        close(s?.point, 50, 0);
    });

    it('arc and circle: start/end/mid/nearest/center', () => {
        const arc = ent({ type: 'ARC', center: { x: 0, y: 0 }, radius: 50, startAngle: 0, endAngle: Math.PI });
        expect(findSnapPoint({ x: 52, y: 3 }, [arc], ALL, zoom)?.endpoint).toBe('start');
        expect(findSnapPoint({ x: -49, y: 4 }, [arc], ALL, zoom)?.endpoint).toBe('end');
        const mid = findSnapPoint({ x: 3, y: 55 }, [arc], ALL, zoom);
        expect(mid?.mode).toBe('MID');
        close(mid?.point, 0, 50);
        const nea = findSnapPoint({ x: 40, y: 32 }, [arc], ['END', 'MID', 'NEA'], zoom);
        expect(nea?.mode).toBe('NEA');
        expect(Math.hypot(nea!.point.x, nea!.point.y)).toBeCloseTo(50, 9);

        const c = ent({ type: 'CIRCLE', center: { x: 200, y: 0 }, radius: 30 });
        expect(findSnapPoint({ x: 203, y: 2 }, [c], ALL, zoom)?.mode).toBe('CEN');
        const onC = findSnapPoint({ x: 200 + 21, y: 23 }, [c], ALL, zoom);
        expect(onC?.mode).toBe('NEA');
        expect(Math.hypot(onC!.point.x - 200, onC!.point.y)).toBeCloseTo(30, 9);
    });

    it('intersection wins over NEA; endpoint wins over intersection', () => {
        const a = line(0, 0, 200, 0); // midpoint (100,0) is out of reach
        const b = line(40, -80, 40, 20); // midpoint (40,-30) is out of reach
        const s = findSnapPoint({ x: 45, y: 3 }, [a, b], ALL, zoom);
        expect(s?.mode).toBe('INT');
        close(s?.point, 40, 0);
        const c = line(0, -50, 0, 50); // crosses `a` at its start point
        const t = findSnapPoint({ x: 2, y: 2 }, [a, c], ALL, zoom);
        expect(t?.mode).toBe('END');
    });

    it('priority order is end > mid > int > cen/qua > nearest', () => {
        const P = SNAP_PRIORITY;
        expect(P.END).toBeLessThan(P.MID);
        expect(P.MID).toBeLessThan(P.INT);
        expect(P.INT).toBeLessThan(P.CEN);
        expect(P.CEN).toBe(P.QUA);
        expect(P.QUA).toBeLessThan(P.NEA);
    });

    it('respects the active mode list', () => {
        expect(findSnapPoint({ x: 30, y: 4 }, [L], ['END', 'MID'], zoom)).toBeNull();
        expect(findSnapPoint({ x: 3, y: 1 }, [L], ['NEA'], zoom)?.mode).toBe('NEA');
    });

    it('ignores hidden entities', () => {
        const hidden = { ...line(0, 0, 100, 0), isVisible: false };
        expect(findSnapPoint({ x: 30, y: 1 }, [hidden], ALL, zoom)).toBeNull();
    });
});

describe('pixel tolerance scales with zoom', () => {
    it('converts pixels to world units through zoom', () => {
        expect(snapToleranceWorld(15, 1)).toBe(15);
        expect(snapToleranceWorld(15, 5)).toBe(3);
        expect(snapToleranceWorld(15, 0.5)).toBe(30);
    });

    it('the same 10 px screen offset snaps at every zoom; 25 px does not', () => {
        const L = line(0, 0, 100, 0);
        for (const zoom of [0.1, 1, 4, 40]) {
            const at10px = findSnapPoint({ x: 30, y: 10 / zoom }, [L], ['NEA'], zoom);
            expect(at10px?.mode).toBe('NEA');
            expect(findSnapPoint({ x: 30, y: 25 / zoom }, [L], ['NEA'], zoom)).toBeNull();
        }
    });

    it('endpoint priority radius is also in pixels: zooming in releases it to NEA', () => {
        const L = line(0, 0, 100, 0);
        const cursor = { x: 5, y: 0.5 };
        expect(findSnapPoint(cursor, [L], ALL, 1)?.mode).toBe('END'); // 5 px away
        expect(findSnapPoint(cursor, [L], ALL, 10)?.mode).toBe('NEA'); // 50 px away
    });

    it('pickSnap drops candidates outside the radius', () => {
        const c = collectSnapCandidates({ x: 30, y: 2 }, [line(0, 0, 100, 0)], ALL, 5);
        expect(c.some((s) => s.mode === 'END')).toBe(true);
        expect(pickSnap({ x: 30, y: 2 }, c, 5)?.mode).toBe('NEA');
    });
});
