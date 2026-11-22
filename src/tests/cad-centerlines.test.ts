/**
 * 2D AluCAD centre lines — centre marks, bolt circles, mid lines, symmetry, slots, shafts.
 * Regression tests for src/cad/geometry/centerLines.ts.
 */
import { describe, expect, it } from 'vitest';
import type { CadEntity, GeometryType, Point } from '../cad/kernel/types';
import {
    axisSegment,
    boltCircleCenterlines,
    centerMark,
    arcCenterMarks,
    detectSlot,
    featuresOf,
    findBoltCircle,
    findSymmetryAxes,
    midLineBetween,
    polygonCentroid,
    polygonCenterlines,
    shaftAxis,
    slotCenterlines,
    symmetrySymbol,
} from '../cad/geometry/centerLines';

let n = 0;
const ent = (geometry: GeometryType, layerId = '0'): CadEntity => ({ id: `e${++n}`, layerId, color: '#fff', geometry, isVisible: true, isSelected: false });
const P = (x: number, y: number): Point => ({ x, y });
const close = (p: Point, x: number, y: number) => { expect(p.x).toBeCloseTo(x, 9); expect(p.y).toBeCloseTo(y, 9); };
const poly = (pts: Array<[number, number]>) => ent({ type: 'POLYLINE', vertices: pts.map(([x, y]) => P(x, y)), closed: true });
const segLen = (s: { a: Point; b: Point }) => Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);

describe('centre marks', () => {
    it('two perpendicular lines through the centre, overhang past the radius', () => {
        const m = centerMark(P(10, 20), 5, 3);
        expect(m.segs).toHaveLength(2);
        close(m.segs[0].a, 2, 20); close(m.segs[0].b, 18, 20);
        close(m.segs[1].a, 10, 12); close(m.segs[1].b, 10, 28);
    });

    it('arc marks respect the radius threshold', () => {
        const arcs = [{ c: P(0, 0), r: 2, start: 0, end: 1 }, { c: P(50, 0), r: 10, start: 0, end: 1 }];
        expect(arcCenterMarks(arcs, 5).segs).toHaveLength(2);
        expect(arcCenterMarks(arcs, 0).segs).toHaveLength(4);
    });
});

describe('bolt circle', () => {
    const holes = [0, 1, 2, 3].map((i) => ({ c: P(30 * Math.cos((i * Math.PI) / 2), 30 * Math.sin((i * Math.PI) / 2)), r: 4 }));

    it('around a flange centre', () => {
        const bore = { c: P(0, 0), r: 10 };
        const bc = findBoltCircle(holes[1], [bore, ...holes]);
        expect(bc?.r).toBeCloseTo(30, 9);
        close(bc!.c, 0, 0);
        const g = boltCircleCenterlines(bc!, 3);
        expect(g.circles).toEqual([{ c: P(0, 0), r: 30 }]);
        expect(g.segs).toHaveLength(4);
        // radial: the line through the hole at 90° is vertical, hole r + overhang each side
        close(g.segs[1].a, 0, 23); close(g.segs[1].b, 0, 37);
    });

    it('free-standing equally spaced pattern, but not a rectangular one', () => {
        expect(findBoltCircle(holes[0], holes)?.r).toBeCloseTo(30, 9);
        const rect = [P(0, 0), P(80, 0), P(0, 40), P(80, 40)].map((c) => ({ c, r: 4 }));
        expect(findBoltCircle(rect[0], rect)).toBeNull();
        expect(findBoltCircle({ c: P(0, 0), r: 4 }, [{ c: P(0, 0), r: 4 }])).toBeNull();
    });
});

describe('centre line between two lines', () => {
    it('parallel pair → mid-parallel trimmed to the overlap', () => {
        const m = midLineBetween({ a: P(0, 0), b: P(100, 0) }, { a: P(20, 10), b: P(140, 10) }, 3)!;
        close(m.a, 17, 5); close(m.b, 103, 5);
    });

    it('reversed direction parallel pair', () => {
        const m = midLineBetween({ a: P(0, 0), b: P(0, 50) }, { a: P(20, 50), b: P(20, 0) }, 0)!;
        expect(m.a.x).toBeCloseTo(10, 9); expect(m.b.x).toBeCloseTo(10, 9);
        expect(segLen(m)).toBeCloseTo(50, 9);
    });

    it('non-parallel pair → angle bisector between them', () => {
        // the two legs of a 90° V meeting at the origin
        const m = midLineBetween({ a: P(10, 0), b: P(50, 0) }, { a: P(0, 10), b: P(0, 50) }, 0)!;
        // bisector along y = x, covering the shared projection range
        expect(m.a.x).toBeCloseTo(m.a.y, 9);
        expect(m.b.x).toBeCloseTo(m.b.y, 9);
        expect(Math.max(m.a.x, m.b.x)).toBeGreaterThan(10);
    });

    it('disjoint parallel lines give nothing', () => {
        expect(midLineBetween({ a: P(0, 0), b: P(10, 0) }, { a: P(20, 5), b: P(30, 5) })).toBeNull();
    });
});

describe('symmetry axis', () => {
    it('rectangle has two axes, a symmetric bracket one, an L-shape none', () => {
        expect(findSymmetryAxes(featuresOf([poly([[0, 0], [100, 0], [100, 40], [0, 40]])]))).toHaveLength(2);

        // U-bracket symmetric about x = 50, with two equal holes
        const bracket = featuresOf([
            poly([[0, 0], [100, 0], [100, 60], [80, 60], [80, 20], [20, 20], [20, 60], [0, 60]]),
            ent({ type: 'CIRCLE', center: P(10, 50), radius: 4 }),
            ent({ type: 'CIRCLE', center: P(90, 50), radius: 4 }),
        ]);
        const axes = findSymmetryAxes(bracket);
        expect(axes).toHaveLength(1);
        expect(Math.abs(axes[0].dir.x)).toBeCloseTo(0, 9);
        expect(axes[0].p.x).toBeCloseTo(50, 9);
        const seg = axisSegment(bracket, axes[0], 3);
        expect(Math.min(seg.a.y, seg.b.y)).toBeCloseTo(-3, 9);
        expect(Math.max(seg.a.y, seg.b.y)).toBeCloseTo(63, 9);

        expect(findSymmetryAxes(featuresOf([poly([[0, 0], [100, 0], [100, 20], [40, 20], [40, 60], [0, 60]])]))).toHaveLength(0);
    });

    it('an asymmetric hole breaks the symmetry', () => {
        const f = featuresOf([poly([[0, 0], [100, 0], [100, 40], [0, 40]]), ent({ type: 'CIRCLE', center: P(30, 20), radius: 4 })]);
        const axes = findSymmetryAxes(f);
        expect(axes).toHaveLength(1); // only the horizontal axis y = 20 survives
        expect(Math.abs(axes[0].dir.y)).toBeCloseTo(0, 9);
    });

    it('diagonal axis of a rotated square-ish kite', () => {
        const f = featuresOf([poly([[0, 0], [40, 10], [50, 50], [10, 40]])]);
        const axes = findSymmetryAxes(f);
        expect(axes.some((a) => Math.abs(Math.abs(a.dir.x) - Math.SQRT1_2) < 1e-9)).toBe(true);
    });

    it('symmetry symbol: two strokes at each end, across the axis', () => {
        const s = symmetrySymbol({ a: P(0, 0), b: P(0, 100) }, 6, 1.5, 1);
        expect(s).toHaveLength(4);
        for (const st of s) { expect(st.a.y).toBeCloseTo(st.b.y, 9); expect(segLen(st)).toBeCloseTo(6, 9); }
    });
});

describe('slots', () => {
    it('straight slot: axis through both end centres plus centre marks', () => {
        const f = featuresOf([
            ent({ type: 'LINE', start: P(10, 0), end: P(70, 0) }),
            ent({ type: 'LINE', start: P(70, 20), end: P(10, 20) }),
            ent({ type: 'ARC', center: P(70, 10), radius: 10, startAngle: -Math.PI / 2, endAngle: Math.PI / 2 }),
            ent({ type: 'ARC', center: P(10, 10), radius: 10, startAngle: Math.PI / 2, endAngle: 1.5 * Math.PI }),
        ]);
        const s = detectSlot(f)!;
        expect(s.kind).toBe('straight');
        const g = slotCenterlines(s, 3);
        expect(g.segs).toHaveLength(3);
        const axis = g.segs[0];
        expect(axis.a.y).toBeCloseTo(10, 9);
        expect(Math.min(axis.a.x, axis.b.x)).toBeCloseTo(-3, 9);
        expect(Math.max(axis.a.x, axis.b.x)).toBeCloseTo(83, 9);
    });

    it('arc slot: curved centre line at the mean radius', () => {
        // 90° arc slot around the origin, mean radius 50, width 10
        const f = featuresOf([
            ent({ type: 'ARC', center: P(0, 0), radius: 55, startAngle: 0, endAngle: Math.PI / 2 }),
            ent({ type: 'ARC', center: P(0, 0), radius: 45, startAngle: 0, endAngle: Math.PI / 2 }),
            ent({ type: 'ARC', center: P(50, 0), radius: 5, startAngle: Math.PI, endAngle: TAU0() }),
            ent({ type: 'ARC', center: P(0, 50), radius: 5, startAngle: Math.PI / 2, endAngle: 1.5 * Math.PI }),
        ]);
        const s = detectSlot(f)!;
        expect(s.kind).toBe('arc');
        if (s.kind !== 'arc') return;
        expect(s.r).toBeCloseTo(50, 9);
        expect(s.width).toBeCloseTo(10, 9);
        const g = slotCenterlines(s, 3);
        expect(g.arcs).toHaveLength(1);
        expect(g.segs).toHaveLength(2);
    });

    it('a plain rectangle is not a slot', () => {
        expect(detectSlot(featuresOf([poly([[0, 0], [10, 0], [10, 5], [0, 5]])]))).toBeNull();
    });
});

function TAU0() { return 2 * Math.PI; }

describe('polygons and shafts', () => {
    it('rectangle / hexagon centroid and centre lines', () => {
        close(polygonCentroid([P(0, 0), P(100, 0), P(100, 40), P(0, 40)]), 50, 20);
        const g = polygonCenterlines([P(0, 0), P(100, 0), P(100, 40), P(0, 40)], 3);
        close(g.segs[0].a, -3, 20); close(g.segs[0].b, 103, 20);
        close(g.segs[1].a, 50, -3); close(g.segs[1].b, 50, 43);
    });

    it('shaft half-section: axis along the long base edge over the full length', () => {
        // stepped shaft half-section sitting on y = 0: Ø40 × 60, Ø30 × 40
        const f = featuresOf([poly([[0, 0], [100, 0], [100, 15], [60, 15], [60, 20], [0, 20]])]);
        const ax = shaftAxis(f, 3)!;
        expect(ax.a.y).toBeCloseTo(0, 9); expect(ax.b.y).toBeCloseTo(0, 9);
        expect(Math.min(ax.a.x, ax.b.x)).toBeCloseTo(-3, 9);
        expect(Math.max(ax.a.x, ax.b.x)).toBeCloseTo(103, 9);
    });

    it('full symmetric shaft: the long mirror axis', () => {
        const f = featuresOf([poly([[0, -20], [60, -20], [60, -15], [100, -15], [100, 15], [60, 15], [60, 20], [0, 20]])]);
        const ax = shaftAxis(f, 3)!;
        expect(ax.a.y).toBeCloseTo(0, 9);
        expect(segLen(ax)).toBeCloseTo(106, 9);
    });
});
