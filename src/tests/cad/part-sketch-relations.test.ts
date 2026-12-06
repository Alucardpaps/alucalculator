/**
 * Part Studio sketch relations and Smart Dimension through PlaneGCS: every relation from a
 * perturbed start, every Smart Dimension case (incl. the line-to-line parallel distance),
 * reference dimensions when over-constraining, conflicts, DOF.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  addCircle, addLine, addPoint, addRectangle, emptySketch, solveSketch, remainingDof, relaxSketch,
  type Sketch, type SkConstraint,
} from '../../cad/part/sketch';
import { useGcsForSketches, skConstraintError, measureSkConstraint } from '../../cad/part/sketchGcs';
import { applyRelation, validRelations, smartDimension, addDimension, type RelationType } from '../../cad/part/sketchRelations';
import { loadGcs } from './planegcsNode';

const TOL = 1e-6;
beforeAll(async () => { useGcsForSketches(await loadGcs()); });
afterAll(() => useGcsForSketches(null));

/** builds sketches with readable handles */
function sk() {
  let s: Sketch = emptySketch('s', 'test');
  const pt = (x: number, y: number) => { const r = addPoint(s, x, y); s = r.sketch; return r.id; };
  const line = (x1: number, y1: number, x2: number, y2: number) => { const a = pt(x1, y1), b = pt(x2, y2); const r = addLine(s, a, b); s = r.sketch; return r.ids[0]; };
  const circle = (x: number, y: number, r: number) => { const res = addCircle(s, { x, y }, r); s = res.sketch; return res.ids[0]; };
  const arc = (cx: number, cy: number, r: number, a1: number, a2: number) => {
    const c = pt(cx, cy), p1 = pt(cx + r * Math.cos(a1), cy + r * Math.sin(a1)), p2 = pt(cx + r * Math.cos(a2), cy + r * Math.sin(a2));
    const id = `A${Math.random().toString(36).slice(2, 7)}`;
    s = { ...s, entities: [...s.entities, { id, type: 'arc', c, p1, p2 }] };
    return id;
  };
  return { get: () => s, set: (x: Sketch) => { s = x; }, pt, line, circle, arc };
}
const lineOf = (s: Sketch, id: string) => s.entities.find((e) => e.id === id) as Extract<Sketch['entities'][number], { type: 'line' }>;
const L = (s: Sketch, id: string) => { const l = lineOf(s, id); return Math.hypot(s.points[l.p2].x - s.points[l.p1].x, s.points[l.p2].y - s.points[l.p1].y); };
const allMet = (s: Sketch) => s.constraints.every((c) => (skConstraintError(s, c) ?? 0) < TOL);

function relate(b: ReturnType<typeof sk>, sel: string[], type: RelationType) {
  const r = applyRelation(b.get(), sel, type);
  if (!r.ok) throw new Error(`${type}: ${r.reason}`);
  const solved = solveSketch(r.sketch);
  expect(solved.converged, `${type} converged`).toBe(true);
  b.set(solved.sketch);
  return solved;
}

describe('relations (Inventor / SolidWorks set)', () => {
  it('coincident: two points merge; point onto a line / circle', () => {
    const b = sk();
    const l = b.line(0, 0, 10, 1);
    const p = b.pt(4, 3);
    const c = b.circle(30, 0, 5);
    const q = b.pt(36, 2);
    relate(b, [`pt:${p}`, l], 'coincident');
    relate(b, [`pt:${q}`, c], 'coincident');
    expect(allMet(b.get())).toBe(true);
    const l2 = b.line(50, 0, 60, 0);
    const end = lineOf(b.get(), l2).p1;
    const lEnd = lineOf(b.get(), l).p2;
    relate(b, [`pt:${end}`, `pt:${lEnd}`], 'coincident');
    expect(lineOf(b.get(), l).p2).toBe(end); // the second picked point moves onto the first
  });
  it('collinear', () => {
    const b = sk(); const a = b.line(0, 0, 10, 0.5); const c = b.line(15, 2, 25, 3);
    relate(b, [a, c], 'collinear');
    expect(allMet(b.get())).toBe(true);
  });
  it('concentric (two circles, circle + arc)', () => {
    const b = sk(); const c1 = b.circle(0, 0, 5); const c2 = b.circle(2, 1, 9); const a = b.arc(-3, 1, 4, 0, 2);
    relate(b, [c1, c2], 'concentric');
    relate(b, [c1, a], 'concentric');
    expect(allMet(b.get())).toBe(true);
  });
  it('fix holds a point while a dimension changes the rest', () => {
    const b = sk(); const l = b.line(5, 5, 15, 5);
    relate(b, [`pt:${lineOf(b.get(), l).p1}`], 'fix');
    b.set({ ...b.get(), constraints: [...b.get().constraints, { id: 'len', type: 'length', line: l, value: 40 }] });
    const r = solveSketch(b.get());
    expect(r.converged).toBe(true);
    expect(r.sketch.points[lineOf(r.sketch, l).p1]).toMatchObject({ x: expect.closeTo(5, 9), y: expect.closeTo(5, 9) });
    expect(L(r.sketch, l)).toBeCloseTo(40, 6);
  });
  it('parallel, perpendicular', () => {
    const b = sk(); const a = b.line(0, 0, 10, 1); const c = b.line(0, 5, 10, 7); const d = b.line(0, 0, 3, 8);
    relate(b, [a, c], 'parallel');
    relate(b, [a, d], 'perpendicular');
    expect(allMet(b.get())).toBe(true);
  });
  it('horizontal / vertical on lines and on two points (align)', () => {
    const b = sk(); const h = b.line(0, 0, 10, 1); const v = b.line(20, 0, 21, 9);
    const p = b.pt(0, 20), q = b.pt(15, 23), r = b.pt(40, 0), t = b.pt(42, 10);
    relate(b, [h], 'horizontal');
    relate(b, [v], 'vertical');
    relate(b, [`pt:${p}`, `pt:${q}`], 'horizontal');
    relate(b, [`pt:${r}`, `pt:${t}`], 'vertical');
    const s = b.get();
    expect(Math.abs(s.points[p].y - s.points[q].y)).toBeLessThan(TOL);
    expect(Math.abs(s.points[r].x - s.points[t].x)).toBeLessThan(TOL);
    expect(allMet(s)).toBe(true);
  });
  it('tangent: line–circle, circle–circle, line–arc', () => {
    const b = sk(); const l = b.line(-10, 6, 10, 6.5); const c = b.circle(0, 0, 5); const d = b.circle(12, 1, 4); const a = b.arc(30, 0, 5, 0, Math.PI); const l2 = b.line(20, 5.5, 40, 6);
    relate(b, [l, c], 'tangent');
    relate(b, [c, d], 'tangent');
    relate(b, [l2, a], 'tangent');
    expect(allMet(b.get())).toBe(true);
  });
  it('equal: line lengths and radii', () => {
    const b = sk(); const a = b.line(0, 0, 10, 0); const c = b.line(0, 5, 14, 5); const d = b.circle(0, 20, 3); const e = b.circle(10, 20, 6);
    relate(b, [a, c], 'equal');
    relate(b, [d, e], 'equal');
    expect(Math.abs(L(b.get(), a) - L(b.get(), c))).toBeLessThan(TOL);
    expect(allMet(b.get())).toBe(true);
  });
  it('symmetric: two points and two lines about a line', () => {
    const b = sk(); const axis = b.line(0, -10, 0.3, 10); const p = b.pt(-4, 1), q = b.pt(5, 2);
    const l1 = b.line(-6, 0, -2, 5), l2 = b.line(6.5, 0, 2, 5.5);
    relate(b, [axis], 'vertical');
    relate(b, [`pt:${p}`, `pt:${q}`, axis], 'symmetric');
    relate(b, [l1, l2, axis], 'symmetric');
    const s = b.get();
    expect(s.points[p].x + s.points[q].x).toBeCloseTo(2 * s.points[lineOf(s, axis).p1].x, 6);
    expect(allMet(s)).toBe(true);
  });
  it('midpoint', () => {
    const b = sk(); const l = b.line(0, 0, 10, 0); const p = b.pt(3, 2);
    relate(b, [`pt:${p}`, l], 'midpoint');
    expect(b.get().points[p]).toMatchObject({});
    expect(allMet(b.get())).toBe(true);
  });
  it('the popup offers only relations valid for the selection', () => {
    const b = sk(); const a = b.line(0, 0, 10, 0); const c = b.line(0, 5, 10, 6); const ci = b.circle(30, 0, 3);
    expect(validRelations(b.get(), [a, c])).toEqual(expect.arrayContaining(['parallel', 'perpendicular', 'collinear', 'equal', 'horizontal', 'vertical']));
    expect(validRelations(b.get(), [a, c])).not.toContain('concentric');
    expect(validRelations(b.get(), [a, ci])).toEqual(expect.arrayContaining(['tangent']));
    expect(validRelations(b.get(), [a, ci])).not.toContain('parallel');
  });
  it('rectangles and polygons accept relations directly (their edges are lines)', () => {
    const b = sk();
    const r = addRectangle(b.get(), { x: 0, y: 0 }, { x: 100, y: 50 });
    b.set(r.sketch);
    const c = b.circle(50, 25, 10);
    expect(validRelations(b.get(), [r.ids[0], r.ids[1]])).toContain('equal');
    relate(b, [r.ids[0], r.ids[1]], 'equal');
    expect(L(b.get(), r.ids[0])).toBeCloseTo(L(b.get(), r.ids[1]), 6);
    expect(validRelations(b.get(), [r.ids[0], c])).toContain('tangent');
  });
});

describe('Smart Dimension', () => {
  const dim = (b: ReturnType<typeof sk>, picks: Parameters<typeof smartDimension>[1], cursor?: { x: number; y: number }) => {
    const r = smartDimension(b.get(), picks, cursor);
    if (!r.ok) throw new Error(r.reason);
    return r;
  };
  it('line → length, circle → Ø, arc → R', () => {
    const b = sk(); const l = b.line(0, 0, 30, 40); const c = b.circle(0, 0, 5); const a = b.arc(20, 0, 7, 0, 1);
    expect(dim(b, [{ kind: 'ent', id: l }]).constraint).toMatchObject({ type: 'length', value: 50 });
    expect(dim(b, [{ kind: 'ent', id: c }]).constraint).toMatchObject({ type: 'diameter', value: 10 });
    expect(dim(b, [{ kind: 'ent', id: a }]).constraint).toMatchObject({ type: 'radius', value: 7 });
  });
  it('two parallel lines → line-to-line distance, editable, lines stay parallel', () => {
    const b = sk(); const a = b.line(0, 0, 100, 0); const c = b.line(0, 30, 100, 30);
    const r = dim(b, [{ kind: 'ent', id: a }, { kind: 'ent', id: c }]);
    expect(r.constraint).toMatchObject({ type: 'l2l', value: 30 });
    expect(r.extra?.[0]).toMatchObject({ type: 'parallel' });
    const added = addDimension(b.get(), r);
    expect(added.reference).toBe(false);
    const edited = { ...added.sketch, constraints: added.sketch.constraints.map((k) => (k.id === r.constraint.id ? { ...k, value: 45 } as SkConstraint : k)) };
    const solved = solveSketch(edited);
    expect(solved.converged).toBe(true);
    expect(measureSkConstraint(solved.sketch, { ...r.constraint, value: 45 } as SkConstraint)).toBeCloseTo(45, 6);
    expect(allMet(solved.sketch)).toBe(true);
  });
  it('rectangle opposite sides → parallel distance without an extra parallel (H/H already)', () => {
    const b = sk(); const r = addRectangle(b.get(), { x: 0, y: 0 }, { x: 500, y: 250 }); b.set(r.sketch);
    const d = dim(b, [{ kind: 'ent', id: r.ids[0] }, { kind: 'ent', id: r.ids[2] }]);
    expect(d.constraint).toMatchObject({ type: 'l2l', value: 250 });
    expect(d.extra).toEqual([]);
  });
  it('two non-parallel lines → angle', () => {
    const b = sk(); const a = b.line(0, 0, 10, 0); const c = b.line(0, 0, 10, 10);
    const r = dim(b, [{ kind: 'ent', id: a }, { kind: 'ent', id: c }]);
    expect(r.constraint.type).toBe('angle');
    expect((r.constraint as { value: number }).value).toBeCloseTo(45, 6);
    const added = addDimension(b.get(), r);
    const edited = { ...added.sketch, constraints: added.sketch.constraints.map((k) => (k.id === r.constraint.id ? { ...k, value: 30 } as SkConstraint : k)) };
    const solved = solveSketch(edited);
    expect(measureSkConstraint(solved.sketch, { ...r.constraint, value: 30 } as SkConstraint)).toBeCloseTo(30, 6);
  });
  it('line + point → perpendicular distance', () => {
    const b = sk(); const l = b.line(0, 0, 100, 0); const p = b.pt(40, 25);
    expect(dim(b, [{ kind: 'ent', id: l }, { kind: 'pt', id: p }]).constraint).toMatchObject({ type: 'p2l', value: 25 });
  });
  it('two circles → centre distance', () => {
    const b = sk(); const c1 = b.circle(0, 0, 5); const c2 = b.circle(30, 40, 5);
    expect(dim(b, [{ kind: 'ent', id: c1 }, { kind: 'ent', id: c2 }]).constraint).toMatchObject({ type: 'distance', value: 50 });
  });
  it('point–point → aligned / horizontal / vertical by cursor position', () => {
    const b = sk(); const p = b.pt(0, 0); const q = b.pt(30, 40);
    const picks = [{ kind: 'pt' as const, id: p }, { kind: 'pt' as const, id: q }];
    expect(dim(b, picks, { x: 15, y: -10 }).constraint).toMatchObject({ type: 'dx', value: 30 });
    expect(dim(b, picks, { x: 45, y: 20 }).constraint).toMatchObject({ type: 'dy', value: 40 });
    expect(dim(b, picks, { x: 10, y: 30 }).constraint).toMatchObject({ type: 'distance', value: 50 });
  });
  it('a dimension that would over-constrain becomes a reference dimension', () => {
    const b = sk(); const r = addRectangle(b.get(), { x: 0, y: 0 }, { x: 100, y: 50 }); b.set(r.sketch);
    let s = addDimension(b.get(), dim(b, [{ kind: 'ent', id: r.ids[0] }])).sketch;
    b.set(s);
    const opposite = dim(b, [{ kind: 'ent', id: r.ids[2] }]);
    const res = addDimension(b.get(), opposite);
    expect(res.reference).toBe(true);
    expect(res.sketch.constraints.find((k) => k.id === opposite.constraint.id)).toMatchObject({ ref: true });
    s = res.sketch;
    expect(solveSketch(s).converged).toBe(true);
  });
});

describe('status, conflicts, DOF', () => {
  it('DOF from PlaneGCS: free rectangle 4, after two dims and a fixed corner 0', () => {
    const b = sk(); const r = addRectangle(b.get(), { x: 10, y: 10 }, { x: 110, y: 60 }); b.set(r.sketch);
    expect(remainingDof(b.get())).toBe(4);
    relate(b, [`pt:${lineOf(b.get(), r.ids[0]).p1}`], 'fix');
    b.set({ ...b.get(), constraints: [...b.get().constraints, { id: 'w', type: 'length', line: r.ids[0], value: 100 }, { id: 'h', type: 'length', line: r.ids[1], value: 50 }] });
    const res = solveSketch(b.get());
    expect(res.report?.status).toBe('solved');
    expect(res.report?.dof).toBe(0);
  });
  it('conflicting dimensions are named and the sketch is left as it was', () => {
    const b = sk(); const l = b.line(0, 0, 10, 0);
    const s: Sketch = { ...b.get(), constraints: [{ id: 'a', type: 'length', line: l, value: 10 }, { id: 'b', type: 'length', line: l, value: 20 }] };
    const res = solveSketch(s);
    expect(res.converged).toBe(false);
    expect(res.report?.status).toBe('conflict');
    expect(res.report?.conflicting).toEqual(expect.arrayContaining(['a', 'b']));
    expect(res.sketch).toBe(s);
  });
  it('existing dx / dy dimensions keep their sign through PlaneGCS', () => {
    const b = sk(); const p = b.pt(0, 0); const q = b.pt(10, 5);
    const s: Sketch = { ...b.get(), constraints: [{ id: 'fx', type: 'fix', point: p, x: 0, y: 0 }, { id: 'd', type: 'dx', a: p, b: q, value: -25 }, { id: 'e', type: 'dy', a: p, b: q, value: 12 }] };
    const res = solveSketch(s);
    expect(res.converged).toBe(true);
    expect(res.sketch.points[q]).toMatchObject({ x: expect.closeTo(-25, 6), y: expect.closeTo(12, 6) });
  });
  it('relaxation fallback still handles the original relation set', () => {
    const b = sk(); const l = b.line(0, 0, 10, 1);
    const s: Sketch = { ...b.get(), constraints: [{ id: 'h', type: 'horizontal', line: l }, { id: 'n', type: 'length', line: l, value: 20 }] };
    const res = relaxSketch(s);
    expect(res.converged).toBe(true);
    expect(L(res.sketch, l)).toBeCloseTo(20, 3);
  });
});
