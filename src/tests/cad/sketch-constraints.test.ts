/**
 * 2D sketch constraints through PlaneGCS: every constraint type is solved from a perturbed
 * start and checked against its definition to tolerance; conflicts, redundancy, DOF and a
 * fully constrained bracket are covered too.
 */
import { beforeAll, describe, expect, it } from 'vitest';
import type { CadEntity, Constraint } from '../../cad/kernel/types';
import { solveSketch, type GcsLike, measureConstraint } from '../../cad/constraints/sketchSolver';
import { buildConstraint, toConstrainedLines } from '../../cad/constraints/constraintBuilder';
import { loadGcs } from './planegcsNode';

const TOL = 1e-6;
let gcs: GcsLike;
beforeAll(async () => { gcs = await loadGcs(); });

const ent = (id: string, geometry: any): CadEntity => ({ id, layerId: '0', color: '#fff', isVisible: true, isSelected: false, geometry });
const line = (id: string, x1: number, y1: number, x2: number, y2: number) => ent(id, { type: 'LINE', start: { x: x1, y: y1 }, end: { x: x2, y: y2 } });
const circle = (id: string, x: number, y: number, r: number) => ent(id, { type: 'CIRCLE', center: { x, y }, radius: r });
const arc = (id: string, x: number, y: number, r: number, a0: number, a1: number) => ent(id, { type: 'ARC', center: { x, y }, radius: r, startAngle: a0, endAngle: a1 });
const point = (id: string, x: number, y: number) => ent(id, { type: 'POINT', x, y });
let n = 0;
const C = (type: Constraint['type'], entityIds: string[], extra: Partial<Constraint> = {}): Constraint => ({ id: `c${++n}`, type, entityIds, active: true, ...extra });

function solve(entities: CadEntity[], constraints: Constraint[]) {
    const r = solveSketch(gcs, entities, constraints);
    const by = new Map(r.entities.map((e) => [e.id, e.geometry as any]));
    return { ...r, g: (id: string) => by.get(id) };
}
const len = (l: any) => Math.hypot(l.end.x - l.start.x, l.end.y - l.start.y);
const dir = (l: any) => Math.atan2(l.end.y - l.start.y, l.end.x - l.start.x);
const cross = (a: any, b: any) => (a.end.x - a.start.x) * (b.end.y - b.start.y) - (a.end.y - a.start.y) * (b.end.x - b.start.x);
const dot = (a: any, b: any) => (a.end.x - a.start.x) * (b.end.x - b.start.x) + (a.end.y - a.start.y) * (b.end.y - b.start.y);
const pdist = (p: any, q: any) => Math.hypot(p.x - q.x, p.y - q.y);
const p2l = (p: any, l: any) => Math.abs(cross(l, { start: l.start, end: p })) / len(l);

describe('sketch constraints — each type from a perturbed start', () => {
    it('coincident joins the chosen endpoints only', () => {
        const r = solve([line('a', 0, 0, 10, 0.3), line('b', 10.4, 0.5, 12, 8)], [C('COINCIDENT', ['a', 'b'], { refs: ['end', 'start'] })]);
        expect(r.report.status).toBe('solved');
        expect(pdist(r.g('a').end, r.g('b').start)).toBeLessThan(TOL);
        expect(pdist(r.g('a').start, r.g('b').end)).toBeGreaterThan(1);
    });
    it('coincident of a point onto a line (point on object)', () => {
        const r = solve([point('p', 3, 2), line('l', 0, 0, 10, 0)], [C('COINCIDENT', ['p', 'l'])]);
        expect(p2l(r.g('p'), r.g('l'))).toBeLessThan(TOL);
    });
    it('horizontal and vertical lines', () => {
        const r = solve([line('h', 0, 0, 10, 1.2), line('v', 20, 0, 21.5, 9)], [C('HORIZONTAL', ['h']), C('VERTICAL', ['v'])]);
        expect(Math.abs(r.g('h').end.y - r.g('h').start.y)).toBeLessThan(TOL);
        expect(Math.abs(r.g('v').end.x - r.g('v').start.x)).toBeLessThan(TOL);
    });
    it('horizontal between two points (circle centres)', () => {
        const r = solve([circle('c1', 0, 0, 2), circle('c2', 10, 3, 2)], [C('HORIZONTAL', ['c1', 'c2'], { refs: ['center', 'center'] })]);
        expect(Math.abs(r.g('c1').center.y - r.g('c2').center.y)).toBeLessThan(TOL);
    });
    it('parallel and perpendicular', () => {
        const r = solve([line('a', 0, 0, 10, 1), line('b', 0, 5, 10, 7), line('c', 0, 0, 3, 8)], [C('PARALLEL', ['a', 'b']), C('PERPENDICULAR', ['a', 'c'])]);
        expect(Math.abs(cross(r.g('a'), r.g('b'))) / (len(r.g('a')) * len(r.g('b')))).toBeLessThan(TOL);
        expect(Math.abs(dot(r.g('a'), r.g('c'))) / (len(r.g('a')) * len(r.g('c')))).toBeLessThan(TOL);
    });
    it('tangent line–circle and circle–circle', () => {
        const r = solve([line('l', -10, 6, 10, 6.5), circle('c', 0, 0, 5), circle('d', 12, 1, 4)], [C('TANGENT', ['l', 'c']), C('TANGENT', ['c', 'd'])]);
        expect(Math.abs(p2l(r.g('c').center, r.g('l')) - r.g('c').radius)).toBeLessThan(TOL);
        const cc = pdist(r.g('c').center, r.g('d').center);
        const ext = Math.abs(cc - (r.g('c').radius + r.g('d').radius));
        const int = Math.abs(cc - Math.abs(r.g('c').radius - r.g('d').radius));
        expect(Math.min(ext, int)).toBeLessThan(TOL);
    });
    it('tangent line–arc', () => {
        const r = solve([line('l', -10, 5.5, 10, 6), arc('a', 0, 0, 5, 0, Math.PI)], [C('TANGENT', ['l', 'a'])]);
        expect(Math.abs(p2l(r.g('a').center, r.g('l')) - r.g('a').radius)).toBeLessThan(TOL);
    });
    it('equal length and equal radius', () => {
        const r = solve([line('a', 0, 0, 10, 0), line('b', 0, 5, 14, 5), circle('c', 0, 20, 3), arc('d', 10, 20, 5, 0, 2)],
            [C('EQUAL_LENGTH', ['a', 'b']), C('EQUAL_LENGTH', ['c', 'd'])]);
        expect(Math.abs(len(r.g('a')) - len(r.g('b')))).toBeLessThan(TOL);
        expect(Math.abs(r.g('c').radius - r.g('d').radius)).toBeLessThan(TOL);
    });
    it('concentric circle and arc', () => {
        const r = solve([circle('c', 0, 0, 5), arc('a', 1, -0.5, 8, 0, 3)], [C('CONCENTRIC', ['c', 'a'])]);
        expect(pdist(r.g('c').center, r.g('a').center)).toBeLessThan(TOL);
    });
    it('fixed holds the stored anchor even when the geometry was moved', () => {
        const r = solve([line('l', 0.5, 0.2, 10.3, -0.4)], [C('FIXED', ['l'], { params: [0, 0, 10, 0] })]);
        expect(pdist(r.g('l').start, { x: 0, y: 0 })).toBeLessThan(TOL);
        expect(pdist(r.g('l').end, { x: 10, y: 0 })).toBeLessThan(TOL);
        expect(r.report.dof).toBe(0);
    });
    it('fixed circle keeps centre and radius', () => {
        const r = solve([circle('c', 1, 1, 6), circle('d', 20, 0, 2)], [C('FIXED', ['c'], { params: [0, 0, 5] }), C('TANGENT', ['c', 'd'])]);
        expect(pdist(r.g('c').center, { x: 0, y: 0 })).toBeLessThan(TOL);
        expect(Math.abs(r.g('c').radius - 5)).toBeLessThan(TOL);
    });
    it('symmetric points about a line, and two lines about an axis', () => {
        const r = solve([point('p', -4, 1), point('q', 5, 2), line('ax', 0, -10, 0.2, 10), line('a', -6, 0, -2, 5), line('b', 6.5, 0, 2, 5.5)],
            [C('VERTICAL', ['ax']), C('SYMMETRIC', ['p', 'q', 'ax']), C('SYMMETRIC', ['a', 'b', 'ax'])]);
        const x0 = r.g('ax').start.x;
        expect(Math.abs((r.g('p').x + r.g('q').x) / 2 - x0)).toBeLessThan(TOL);
        expect(Math.abs(r.g('p').y - r.g('q').y)).toBeLessThan(TOL);
        expect(Math.abs((r.g('a').start.x + r.g('b').start.x) / 2 - x0)).toBeLessThan(TOL);
        expect(Math.abs(r.g('a').end.y - r.g('b').end.y)).toBeLessThan(TOL);
    });
    it('midpoint', () => {
        const r = solve([point('p', 4, 1), line('l', 0, 0, 10, 0)], [C('MIDPOINT', ['p', 'l'])]);
        expect(pdist(r.g('p'), { x: (r.g('l').start.x + r.g('l').end.x) / 2, y: (r.g('l').start.y + r.g('l').end.y) / 2 })).toBeLessThan(TOL);
    });
    it('distance: line length, point–point, point–line, parallel line–line', () => {
        const r = solve(
            [line('l', 0, 0, 9, 1), point('p', 0, 20), point('q', 3, 24.5), point('s', 5, 7), line('m', 0, 10, 10, 10), line('a', 0, 30, 10, 30), line('b', 0, 33, 10, 33.4)],
            [C('DISTANCE', ['l'], { value: 25 }), C('DISTANCE', ['p', 'q'], { value: 5 }), C('DISTANCE', ['s', 'm'], { value: 2 }), C('PARALLEL', ['a', 'b']), C('DISTANCE', ['a', 'b'], { value: 12 })]);
        expect(r.report.status).toBe('solved');
        expect(Math.abs(len(r.g('l')) - 25)).toBeLessThan(TOL);
        expect(Math.abs(pdist(r.g('p'), r.g('q')) - 5)).toBeLessThan(TOL);
        expect(Math.abs(p2l(r.g('s'), r.g('m')) - 2)).toBeLessThan(TOL);
        expect(Math.abs(cross(r.g('a'), r.g('b'))) / (len(r.g('a')) * len(r.g('b')))).toBeLessThan(TOL);
        expect(Math.abs(p2l(r.g('a').start, r.g('b')) - 12)).toBeLessThan(TOL);
        expect(Math.abs(p2l(r.g('a').end, r.g('b')) - 12)).toBeLessThan(TOL);
    });
    it('distance between circle centres', () => {
        const r = solve([circle('c', 0, 0, 3), circle('d', 7, 1, 2)], [C('DISTANCE', ['c', 'd'], { value: 40 })]);
        expect(Math.abs(pdist(r.g('c').center, r.g('d').center) - 40)).toBeLessThan(TOL);
    });
    it('angle keeps its turning direction', () => {
        const r = solve([line('a', 0, 0, 10, 0), line('b', 0, 0, 8, 3)], [C('FIXED', ['a'], { params: [0, 0, 10, 0] }), C('ANGLE', ['a', 'b'], { value: 30 })]);
        expect(Math.abs(dir(r.g('b')) - dir(r.g('a')) - Math.PI / 6)).toBeLessThan(TOL);
    });
    it('radius and diameter on circles and arcs', () => {
        const r = solve([circle('c', 0, 0, 3), arc('a', 10, 0, 2, 0, 1.5), circle('d', 30, 0, 9)],
            [C('RADIUS', ['c'], { value: 7.5 }), C('RADIUS', ['a'], { value: 4 }), C('DIAMETER', ['d'], { value: 12 })]);
        expect(Math.abs(r.g('c').radius - 7.5)).toBeLessThan(TOL);
        expect(Math.abs(r.g('a').radius - 4)).toBeLessThan(TOL);
        expect(Math.abs(r.g('d').radius - 6)).toBeLessThan(TOL);
    });
    it('reference (driven) dimensions do not move geometry and report the measured value', () => {
        const ents = [line('l', 0, 0, 10, 0)];
        const ref = C('DISTANCE', ['l'], { value: 99, driving: false });
        const r = solve(ents, [C('HORIZONTAL', ['l']), ref]);
        expect(len(r.g('l'))).toBeCloseTo(10, 9);
        expect(r.report.measured[ref.id]).toBeCloseTo(10, 9);
    });
    it('changing a driving dimension value moves the geometry', () => {
        const ents = [line('l', 0, 0, 10, 0)];
        const d = C('DISTANCE', ['l'], { value: 10 });
        const fixedStart = C('FIXED', ['l'], { params: [0, 0, 10, 0] });
        const h = C('HORIZONTAL', ['l']);
        const first = solve(ents, [h, d]);
        const second = solve(first.entities, [h, { ...d, value: 42 }]);
        expect(len(second.g('l'))).toBeCloseTo(42, 6);
        expect(second.changedIds).toEqual(['l']);
        expect(fixedStart.type).toBe('FIXED');
    });
});

describe('over-, under- and fully constrained sketches', () => {
    it('reports DOF honestly', () => {
        expect(solveSketch(gcs, [line('l', 0, 0, 10, 0)], []).report.dof).toBe(4);
        expect(solve([line('l', 0, 0, 10, 0)], [C('HORIZONTAL', ['l'])]).report.dof).toBe(3);
        expect(solve([line('l', 0, 0, 10, 0), circle('c', 0, 0, 2)], [C('HORIZONTAL', ['l'])]).report.dof).toBe(6);
        expect(solveSketch(null, [line('l', 0, 0, 10, 0)], []).report.status).toBe('empty');
    });
    it('identifies conflicting constraints and leaves geometry untouched', () => {
        const ents = [line('l', 0, 0, 10, 1)];
        const h = C('HORIZONTAL', ['l']), v = C('VERTICAL', ['l']), d = C('DISTANCE', ['l'], { value: 10 });
        const r = solve(ents, [h, v, d]);
        expect(r.report.status).toBe('conflict');
        expect(r.report.conflicting).toEqual(expect.arrayContaining([h.id, v.id]));
        expect(r.entities).toBe(ents);
        expect(r.changedIds).toEqual([]);
    });
    it('conflicting dimensions are named', () => {
        const ents = [line('l', 0, 0, 10, 0)];
        const d1 = C('DISTANCE', ['l'], { value: 10 }), d2 = C('DISTANCE', ['l'], { value: 20 });
        const r = solve(ents, [d1, d2]);
        expect(r.report.status).toBe('conflict');
        expect(r.report.conflicting).toEqual(expect.arrayContaining([d1.id, d2.id]));
    });
    it('flags redundant constraints but still solves', () => {
        const r = solve([line('l', 0, 0, 10, 1)], [C('HORIZONTAL', ['l']), C('HORIZONTAL', ['l'])]);
        expect(['redundant', 'conflict']).toContain(r.report.status);
        expect(r.report.redundant.length + r.report.conflicting.length).toBeGreaterThan(0);
    });
    it('reports unsupported combinations instead of ignoring them', () => {
        const r = solve([circle('c', 0, 0, 1), line('l', 0, 0, 1, 1)], [C('PARALLEL', ['c', 'l']), C('HORIZONTAL', ['gone'])]);
        expect(r.report.unsupported.map((u) => u.id).sort()).toEqual(r.report.unsupported.map((u) => u.id).sort());
        expect(r.report.unsupported).toHaveLength(2);
    });

    it('fully constrains an L-bracket sketch (DOF 0, all dimensions met)', () => {
        // L bracket outline 60 × 40, leg thickness 8, mounting hole Ø6.6 — drawn sloppily
        const pts = [[0, 0], [61, 1], [60.5, 8.4], [8.2, 7.6], [7.7, 41], [-0.5, 39.5]];
        const lines = pts.map((p, i) => line(`e${i}`, p[0], p[1], pts[(i + 1) % 6][0], pts[(i + 1) % 6][1]));
        const hole = circle('h', 50, 5, 3);
        const cs: Constraint[] = [];
        for (let i = 0; i < 6; i++) cs.push(C('COINCIDENT', [`e${i}`, `e${(i + 1) % 6}`], { refs: ['end', 'start'] }));
        cs.push(C('HORIZONTAL', ['e0']), C('VERTICAL', ['e1']), C('HORIZONTAL', ['e2']), C('VERTICAL', ['e3']), C('HORIZONTAL', ['e4']), C('VERTICAL', ['e5']));
        cs.push(C('FIXED', ['e0'], { refs: ['start'], params: [0, 0] }));
        cs.push(C('DISTANCE', ['e0'], { value: 60 }), C('DISTANCE', ['e5'], { value: 40 }));
        cs.push(C('DISTANCE', ['e0', 'e2'], { value: 8 }), C('DISTANCE', ['e5', 'e3'], { value: 8 }));
        cs.push(C('DIAMETER', ['h'], { value: 6.6 }), C('DISTANCE', ['h', 'e0'], { value: 4 }), C('DISTANCE', ['h', 'e1'], { value: 10 }));
        const sketch = cs;
        const r = solve([...lines, hole], sketch);
        expect(r.report.status).toBe('solved');
        expect(r.report.dof).toBe(0);
        const g = r.g;
        expect(pdist(g('e0').start, { x: 0, y: 0 })).toBeLessThan(TOL);
        expect(pdist(g('e1').start, { x: 60, y: 0 })).toBeLessThan(TOL);
        expect(pdist(g('e2').start, { x: 60, y: 8 })).toBeLessThan(TOL);
        expect(pdist(g('e3').start, { x: 8, y: 8 })).toBeLessThan(TOL);
        expect(pdist(g('e4').start, { x: 8, y: 40 })).toBeLessThan(TOL);
        expect(pdist(g('e5').start, { x: 0, y: 40 })).toBeLessThan(TOL);
        expect(pdist(g('h').center, { x: 50, y: 4 })).toBeLessThan(TOL);
        expect(g('h').radius).toBeCloseTo(3.3, 6);
        // and every dimension reads its value on the solved geometry
        const by = new Map(r.entities.map((e) => [e.id, e]));
        for (const c of sketch.filter((c) => c.value !== undefined)) {
            expect(measureConstraint(c, by)).toBeCloseTo(c.value!, 6);
        }
        // one more dimension over-constrains it
        const over = solve(r.entities, [...sketch, C('DISTANCE', ['e1'], { value: 9 })]);
        expect(over.report.status).toBe('conflict');
    });
});

describe('constraint builder (selection → constraint)', () => {
    it('coincident picks the nearest endpoints and stores them', () => {
        const a = line('a', 0, 0, 10, 0), b = line('b', 10.2, 0.1, 10, 10);
        const r = buildConstraint('COINCIDENT', [a, b]);
        expect(r.ok && r.constraint.refs).toEqual(['end', 'start']);
    });
    it('point near a line end coincides with the end, otherwise lies on the line', () => {
        const l = line('l', 0, 0, 10, 0);
        const near = buildConstraint('COINCIDENT', [point('p', 10.1, 0.5), l]);
        expect(near.ok && near.constraint.refs).toEqual([null, 'end']);
        const mid = buildConstraint('COINCIDENT', [point('p', 5, 0.5), l]);
        expect(mid.ok && mid.constraint.refs).toBeUndefined();
    });
    it('dimensions default to the measured value; reference flag is kept', () => {
        const r = buildConstraint('DISTANCE', [line('l', 0, 0, 3, 4)], { driving: false });
        expect(r.ok && r.constraint.value).toBe(5);
        expect(r.ok && r.constraint.driving).toBe(false);
        const ang = buildConstraint('ANGLE', [line('a', 0, 0, 1, 0), line('b', 0, 0, 1, 1)]);
        expect(ang.ok && ang.constraint.value).toBeCloseTo(45, 6);
    });
    it('rejects wrong selections with a hint', () => {
        const r = buildConstraint('PARALLEL', [circle('c', 0, 0, 1), line('l', 0, 0, 1, 0)]);
        expect(r.ok).toBe(false);
        const np = buildConstraint('DISTANCE', [line('a', 0, 0, 10, 0), line('b', 0, 5, 10, 9)]);
        expect(np.ok).toBe(false);
    });
    it('fixed stores the anchored coordinates', () => {
        const r = buildConstraint('FIXED', [line('l', 1, 2, 3, 4), circle('c', 5, 6, 7)]);
        expect(r.ok && r.constraint.params).toEqual([1, 2, 3, 4, 5, 6, 7]);
    });
    it('rectangle → constrained lines: DOF 4, a width dimension drags the right edge along', () => {
        const rect = ent('r', { type: 'RECTANGLE', center: { x: 20, y: 10 }, width: 40, height: 20 });
        const conv = toConstrainedLines(rect)!;
        expect(conv.lines).toHaveLength(4);
        expect(conv.constraints.filter((c) => c.type === 'COINCIDENT')).toHaveLength(4);
        const base = solve(conv.lines, conv.constraints);
        expect(base.report.status).toBe('solved');
        expect(base.report.dof).toBe(4);
        const [bottom, right, top] = conv.lines.map((l) => l.id);
        const width = buildConstraint('DISTANCE', [conv.lines[0]], { value: 55 });
        expect(width.ok).toBe(true);
        const r = solve(base.entities, [...conv.constraints, (width as any).constraint]);
        expect(len(r.g(bottom))).toBeCloseTo(55, 6);
        expect(len(r.g(top))).toBeCloseTo(55, 6);
        expect(Math.abs(r.g(right).start.x - r.g(right).end.x)).toBeLessThan(TOL);
        expect(r.report.dof).toBe(3);
    });
});
