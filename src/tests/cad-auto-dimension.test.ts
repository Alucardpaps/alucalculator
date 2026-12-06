/**
 * 2D AluCAD automatic dimensioning — ISO 129-1 dimension sets for typical shapes.
 * Regression tests for src/cad/geometry/autoDimension.ts.
 */
import { describe, expect, it } from 'vitest';
import type { CadEntity, GeometryType, Point } from '../cad/kernel/types';
import {
    analyzeShape,
    boxesOverlap,
    detectBoltCircle,
    leaderTextBox,
    linearDimBox,
    planAutoDimensions,
    type AutoDimSpec,
    type Box,
    type LinearDimSpec,
    type LeaderSpec,
} from '../cad/geometry/autoDimension';

let n = 0;
const ent = (geometry: GeometryType, layerId = '0'): CadEntity => ({ id: `e${++n}`, layerId, color: '#fff', geometry, isVisible: true, isSelected: false });
const line = (a: Point, b: Point, layer?: string) => ent({ type: 'LINE', start: a, end: b }, layer);
const circle = (x: number, y: number, r: number) => ent({ type: 'CIRCLE', center: { x, y }, radius: r });
const arc = (x: number, y: number, r: number, s: number, e: number) => ent({ type: 'ARC', center: { x, y }, radius: r, startAngle: s, endAngle: e });
const poly = (pts: Array<[number, number]>) => ent({ type: 'POLYLINE', vertices: pts.map(([x, y]) => ({ x, y })), closed: true });

const linear = (d: AutoDimSpec[]) => d.filter((x): x is LinearDimSpec => x.kind === 'linear');
const leaders = (d: AutoDimSpec[]) => d.filter((x): x is LeaderSpec => x.kind === 'leader');
const texts = (d: AutoDimSpec[], role: string) => d.filter((x) => x.role === role).map((x) => x.text).sort();

/** No two annotations overlap, and outside dimensions stay clear of the outline box. */
function expectNoOverlaps(dims: AutoDimSpec[], outline: Box) {
    const boxes = [
        ...linear(dims).filter((d) => d.role !== 'angle').map((d) => ({ d, b: linearDimBox(d), outside: true })),
        ...leaders(dims).map((d) => ({ d, b: leaderTextBox(d), outside: false })),
    ];
    for (let i = 0; i < boxes.length; i++) {
        if (boxes[i].outside) expect(boxesOverlap(boxes[i].b, outline), `${boxes[i].d.role} ${boxes[i].d.text} hits outline`).toBe(false);
        for (let j = i + 1; j < boxes.length; j++) {
            expect(boxesOverlap(boxes[i].b, boxes[j].b), `${boxes[i].d.text} × ${boxes[j].d.text}`).toBe(false);
        }
    }
}

describe('plate with 4 holes', () => {
    const ents = [
        poly([[0, 0], [100, 0], [100, 60], [0, 60]]),
        circle(15, 15, 4), circle(85, 15, 4), circle(15, 45, 4), circle(85, 45, 4),
    ];
    const dims = planAutoDimensions(ents);

    it('overall extents, one grouped hole callout, hole positions from the datum', () => {
        expect(texts(dims, 'overall-width')).toEqual(['100']);
        expect(texts(dims, 'overall-height')).toEqual(['60']);
        expect(texts(dims, 'hole-diameter')).toEqual(['4× Ø8']);
        expect(texts(dims, 'hole-x')).toEqual(['15', '85']);
        expect(texts(dims, 'hole-y')).toEqual(['15', '45']);
        // nothing else: rectangle edges are implied by the extents, no PCD for a rectangular pattern
        expect(dims).toHaveLength(7);
        expect(dims.some((d) => d.role === 'pcd')).toBe(false);
    });

    it('places everything without overlaps', () => {
        expectNoOverlaps(dims, { minX: 0, minY: 0, maxX: 100, maxY: 60 });
    });

    it('dimensions are horizontal / vertical with the correct measured value', () => {
        for (const d of linear(dims)) {
            const horiz = Math.abs(d.end.y - d.start.y) < 1e-9;
            const vert = Math.abs(d.end.x - d.start.x) < 1e-9;
            expect(horiz || vert).toBe(true);
            expect(Math.hypot(d.end.x - d.start.x, d.end.y - d.start.y)).toBeCloseTo(d.value, 9);
        }
    });
});

describe('L-shape', () => {
    // 100 wide, 60 high, 40-wide upright leg, 20-thick foot
    const ents = [poly([[0, 0], [100, 0], [100, 20], [40, 20], [40, 60], [0, 60]])];
    const dims = planAutoDimensions(ents);

    it('baseline from the datum corner, no redundant chain', () => {
        expect(texts(dims, 'overall-width')).toEqual(['100']);
        expect(texts(dims, 'overall-height')).toEqual(['60']);
        expect(texts(dims, 'edge-x')).toEqual(['40']);
        expect(texts(dims, 'edge-y')).toEqual(['20']);
        expect(dims).toHaveLength(4);
        // baseline: every edge dimension starts at the datum
        for (const d of linear(dims)) {
            if (d.role === 'edge-x' || d.role === 'overall-width') expect(d.start.x).toBe(0);
            if (d.role === 'edge-y' || d.role === 'overall-height') expect(d.start.y).toBe(0);
        }
    });

    it('stacks the shorter dimension nearer the part, without overlaps', () => {
        const ex = linear(dims).find((d) => d.role === 'edge-x')!;
        const ow = linear(dims).find((d) => d.role === 'overall-width')!;
        expect(ex.textPoint.y).toBeGreaterThan(ow.textPoint.y); // nearer (bottom side)
        expect(ex.textPoint.y - ow.textPoint.y).toBeCloseTo(8, 9); // even spacing
        expectNoOverlaps(dims, { minX: 0, minY: 0, maxX: 100, maxY: 60 });
    });

    it('also works for separate LINE entities and ignores centre-line layers', () => {
        const segs: Array<[number, number]> = [[0, 0], [100, 0], [100, 20], [40, 20], [40, 60], [0, 60]];
        const lines = segs.map((p, i) => line({ x: p[0], y: p[1] }, { x: segs[(i + 1) % segs.length][0], y: segs[(i + 1) % segs.length][1] }));
        const axis = line({ x: -5, y: 30 }, { x: 105, y: 30 }, 'center');
        const d2 = planAutoDimensions([...lines, axis], { referenceLayerIds: ['center'] });
        expect(texts(d2, 'edge-x')).toEqual(['40']);
        expect(texts(d2, 'edge-y')).toEqual(['20']);
        expect(d2).toHaveLength(4);
    });
});

describe('flange with a bolt circle', () => {
    const holes = [0, 1, 2, 3, 4, 5].map((i) => circle(40 * Math.cos((i * Math.PI) / 3), 40 * Math.sin((i * Math.PI) / 3), 5));
    const ents = [circle(0, 0, 60), circle(0, 0, 20), ...holes];

    it('detects the pitch circle with equal spacing', () => {
        const s = analyzeShape(ents);
        expect(s.outerCircle?.r).toBe(60);
        expect(s.bores.map((b) => b.r)).toEqual([20]);
        expect(s.holeGroups).toHaveLength(1);
        expect(s.holeGroups[0].pcd?.r).toBeCloseTo(40, 9);
        expect(s.holeGroups[0].pcd?.equallySpaced).toBe(true);
    });

    it('Ø outer, Ø bore, "6× Ø10 EQS" and PCD Ø80; no x/y hole positions', () => {
        const dims = planAutoDimensions(ents);
        expect(texts(dims, 'overall-diameter')).toEqual(['Ø120']);
        expect(texts(dims, 'hole-diameter')).toEqual(['6× Ø10 EQS', 'Ø40']);
        expect(texts(dims, 'pcd')).toEqual(['PCD Ø80']);
        expect(dims.some((d) => d.role === 'hole-x' || d.role === 'hole-y')).toBe(false);
        expect(dims).toHaveLength(4);
        expectNoOverlaps(dims, { minX: -60, minY: -60, maxX: 60, maxY: 60 });
    });

    it('unequal spacing drops EQS; non-concyclic holes are not a bolt circle', () => {
        const c = { x: 0, y: 0 };
        const on = (deg: number) => ({ c: { x: 40 * Math.cos((deg * Math.PI) / 180), y: 40 * Math.sin((deg * Math.PI) / 180) }, r: 5 });
        expect(detectBoltCircle([on(0), on(90), on(200)], c)?.equallySpaced).toBe(false);
        expect(detectBoltCircle([on(0), on(120), { c: { x: 0, y: 30 }, r: 5 }], c)).toBeNull();
    });
});

describe('slot', () => {
    // obround 80 × 20: straight edges from x=10 to x=70, R10 ends
    const ents = [
        line({ x: 10, y: 0 }, { x: 70, y: 0 }),
        line({ x: 70, y: 20 }, { x: 10, y: 20 }),
        arc(70, 10, 10, -Math.PI / 2, Math.PI / 2),
        arc(10, 10, 10, Math.PI / 2, 1.5 * Math.PI),
    ];
    const dims = planAutoDimensions(ents);

    it('overall length and width plus one "2× R10"; tangent points are not dimensioned', () => {
        expect(texts(dims, 'overall-width')).toEqual(['80']);
        expect(texts(dims, 'overall-height')).toEqual(['20']);
        expect(texts(dims, 'radius')).toEqual(['2× R10']);
        expect(dims.some((d) => d.role === 'edge-x' || d.role === 'edge-y')).toBe(false);
        expect(dims).toHaveLength(3);
        expectNoOverlaps(dims, { minX: 0, minY: 0, maxX: 80, maxY: 20 });
    });
});

describe('slanted edge', () => {
    it('adds an angle and a baseline coordinate, but not a redundant edge length', () => {
        // trapezoid: 45° chamfer on the right
        const dims = planAutoDimensions([poly([[0, 0], [100, 0], [100, 30], [70, 60], [0, 60]])]);
        expect(texts(dims, 'angle')).toEqual(['45°']);
        expect(texts(dims, 'edge-x')).toEqual(['70']);
        expect(texts(dims, 'edge-y')).toEqual(['30']);
    });
});
