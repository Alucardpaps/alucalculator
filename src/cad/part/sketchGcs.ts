/**
 * Part Studio sketches solved by PlaneGCS — the same WASM solver (and the same GcsWrapper
 * instance) the 2D CAD uses through src/cad/constraints/SolverWrapper.ts.
 *
 * Methodology — Scientific Tier: PlaneGCS (FreeCAD Sketcher solver, LGPL): DogLeg least
 * squares with QR rank diagnosis for degrees of freedom and conflicting / redundant
 * constraints. Every result is re-checked against each constraint's definition in plain
 * JS (`skConstraintError`) before it is accepted, and conflicts leave the sketch untouched.
 *
 * Pure apart from the registration helper: the caller hands in the GcsWrapper.
 */
import type { GcsLike } from '../constraints/sketchSolver';
import {
  arcSweep, cloneSketch, isSkReference, registerSketchSolver,
  type SkConstraint, type SkEntity, type Sketch, type SketchStatusReport, type SolveOptions, type SolveResult,
} from './sketch';

type Prim = { id: string; type: string; [k: string]: unknown };
const DEG = Math.PI / 180;
const P = (id: string) => `P|${id}`;
const E = (id: string) => `E|${id}`;
const K = (id: string, sub = '') => `K|${id}${sub ? `#${sub}` : ''}`;
const ownerOf = (gid: string) => {
  if (!gid.startsWith('K|')) return null;
  const body = gid.slice(2);
  const i = body.indexOf('#');
  return i < 0 ? body : body.slice(0, i);
};
const dist = (a: { x: number; y: number }, b: { x: number; y: number }) => Math.hypot(b.x - a.x, b.y - a.y);

type Line = Extract<SkEntity, { type: 'line' }>;
type Round = Extract<SkEntity, { type: 'circle' | 'arc' }>;
const entityMap = (s: Sketch) => new Map(s.entities.map((e) => [e.id, e]));
const isLine = (e?: SkEntity): e is Line => e?.type === 'line';
const isRound = (e?: SkEntity): e is Round => e?.type === 'circle' || e?.type === 'arc';

function radiusOf(s: Sketch, e: Round): number {
  return e.type === 'circle' ? e.r : dist(s.points[e.c], s.points[e.p1]);
}

function pointLine(s: Sketch, pid: string, l: Line): number {
  const p = s.points[pid], a = s.points[l.p1], b = s.points[l.p2];
  const L = dist(a, b) || 1e-12;
  return Math.abs((b.x - a.x) * (a.y - p.y) - (a.x - p.x) * (b.y - a.y)) / L;
}

/** Signed angle (rad) from line a's direction to line b's, in (−π, π]. */
function signedAngle(s: Sketch, a: Line, b: Line): number {
  const A = s.points, d = Math.atan2(A[b.p2].y - A[b.p1].y, A[b.p2].x - A[b.p1].x) - Math.atan2(A[a.p2].y - A[a.p1].y, A[a.p2].x - A[a.p1].x);
  return Math.atan2(Math.sin(d), Math.cos(d));
}

/**
 * Current value of a dimension on the geometry (mm, degrees for angle), or null.
 * dx / dy are signed (b − a), everything else unsigned.
 */
export function measureSkConstraint(s: Sketch, c: SkConstraint): number | null {
  const ents = entityMap(s);
  const pts = s.points;
  switch (c.type) {
    case 'length': { const l = ents.get(c.line); return isLine(l) ? dist(pts[l.p1], pts[l.p2]) : null; }
    case 'diameter': case 'radius': { const e = ents.get(c.entity); return isRound(e) ? radiusOf(s, e) * (c.type === 'diameter' ? 2 : 1) : null; }
    case 'dx': case 'dy': return pts[c.a] && pts[c.b] ? (c.type === 'dx' ? pts[c.b].x - pts[c.a].x : pts[c.b].y - pts[c.a].y) : null;
    case 'diameter_dim': { const l = ents.get(c.centerline); return isLine(l) && pts[c.point] ? 2 * pointLine(s, c.point, l) : null; }
    case 'distance': return pts[c.a] && pts[c.b] ? dist(pts[c.a], pts[c.b]) : null;
    case 'p2l': { const l = ents.get(c.line); return isLine(l) && pts[c.point] ? pointLine(s, c.point, l) : null; }
    case 'l2l': { const a = ents.get(c.a), b = ents.get(c.b); return isLine(a) && isLine(b) ? pointLine(s, a.p1, b) : null; }
    case 'angle': { const a = ents.get(c.a), b = ents.get(c.b); return isLine(a) && isLine(b) ? Math.abs(signedAngle(s, a, b)) / DEG : null; }
    default: return null;
  }
}

/**
 * How far a constraint is from being met (mm; sine/cosine for directions; radians for
 * angles). Independent of PlaneGCS. Null when it cannot be evaluated.
 */
export function skConstraintError(s: Sketch, c: SkConstraint): number | null {
  const ents = entityMap(s);
  const pts = s.points;
  const dirN = (l: Line) => { const a = pts[l.p1], b = pts[l.p2]; const L = dist(a, b) || 1e-12; return { x: (b.x - a.x) / L, y: (b.y - a.y) / L }; };
  if ('value' in c) {
    const m = measureSkConstraint(s, c);
    if (m === null) return null;
    return c.type === 'angle' ? Math.abs(m - c.value) * DEG : Math.abs(m - c.value);
  }
  switch (c.type) {
    case 'horizontal': case 'vertical': {
      const l = ents.get(c.line); if (!isLine(l)) return null;
      return Math.abs(c.type === 'horizontal' ? pts[l.p2].y - pts[l.p1].y : pts[l.p2].x - pts[l.p1].x);
    }
    case 'horizontal_pts': return pts[c.a] && pts[c.b] ? Math.abs(pts[c.a].y - pts[c.b].y) : null;
    case 'vertical_pts': return pts[c.a] && pts[c.b] ? Math.abs(pts[c.a].x - pts[c.b].x) : null;
    case 'equal': {
      const a = ents.get(c.a), b = ents.get(c.b);
      if (isLine(a) && isLine(b)) return Math.abs(dist(pts[a.p1], pts[a.p2]) - dist(pts[b.p1], pts[b.p2]));
      if (isRound(a) && isRound(b)) return Math.abs(radiusOf(s, a) - radiusOf(s, b));
      return null;
    }
    case 'parallel': case 'perpendicular': case 'collinear': {
      const a = ents.get(c.a), b = ents.get(c.b); if (!isLine(a) || !isLine(b)) return null;
      const da = dirN(a), db = dirN(b);
      if (c.type === 'perpendicular') return Math.abs(da.x * db.x + da.y * db.y);
      const par = Math.abs(da.x * db.y - da.y * db.x);
      return c.type === 'parallel' ? par : Math.max(pointLine(s, b.p1, a), pointLine(s, b.p2, a));
    }
    case 'coincident': {
      const e = ents.get(c.entity); const p = pts[c.point]; if (!p || !e) return null;
      if (isLine(e)) return pointLine(s, c.point, e);
      if (isRound(e)) return Math.abs(dist(pts[e.c], p) - radiusOf(s, e));
      return null;
    }
    case 'concentric': { const a = ents.get(c.a), b = ents.get(c.b); return isRound(a) && isRound(b) ? dist(pts[a.c], pts[b.c]) : null; }
    case 'tangent': {
      const a = ents.get(c.a), b = ents.get(c.b);
      const [l, r] = isLine(a) ? [a, b] : isLine(b) ? [b, a] : [null, null];
      if (l && isRound(r)) return Math.abs(pointLine(s, r.c, l) - radiusOf(s, r));
      if (isRound(a) && isRound(b)) {
        const d = dist(pts[a.c], pts[b.c]), ra = radiusOf(s, a), rb = radiusOf(s, b);
        return Math.min(Math.abs(d - (ra + rb)), Math.abs(d - Math.abs(ra - rb)));
      }
      return null;
    }
    case 'fix': return pts[c.point] ? Math.max(Math.abs(pts[c.point].x - c.x), Math.abs(pts[c.point].y - c.y)) : null;
    case 'symmetric': {
      const l = ents.get(c.line); const a = pts[c.a], b = pts[c.b]; if (!isLine(l) || !a || !b) return null;
      const m = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      const u = dirN(l);
      const L = dist(pts[l.p1], pts[l.p2]) || 1e-12;
      const offAxis = Math.abs((pts[l.p2].x - pts[l.p1].x) * (pts[l.p1].y - m.y) - (pts[l.p1].x - m.x) * (pts[l.p2].y - pts[l.p1].y)) / L;
      return Math.max(offAxis, Math.abs((b.x - a.x) * u.x + (b.y - a.y) * u.y));
    }
    case 'midpoint': {
      const l = ents.get(c.line); const p = pts[c.point]; if (!isLine(l) || !p) return null;
      return dist(p, { x: (pts[l.p1].x + pts[l.p2].x) / 2, y: (pts[l.p1].y + pts[l.p2].y) / 2 });
    }
    default: return null;
  }
}

/** PlaneGCS primitives for one constraint, or an error text. */
function mapConstraint(s: Sketch, c: SkConstraint): Prim[] | string {
  const ents = entityMap(s);
  const k = (type: string, fields: Record<string, unknown>, sub = ''): Prim => ({ id: K(c.id, sub), type, ...fields });
  const line = (id: string) => { const e = ents.get(id); return isLine(e) ? e : null; };
  const round = (id: string) => { const e = ents.get(id); return isRound(e) ? e : null; };
  switch (c.type) {
    case 'horizontal': case 'vertical': return line(c.line) ? [k(c.type === 'horizontal' ? 'horizontal_l' : 'vertical_l', { l_id: E(c.line) })] : 'missing line';
    case 'horizontal_pts': return [k('horizontal_pp', { p1_id: P(c.a), p2_id: P(c.b) })];
    case 'vertical_pts': return [k('vertical_pp', { p1_id: P(c.a), p2_id: P(c.b) })];
    case 'length': { const l = line(c.line); return l ? [k('p2p_distance', { p1_id: P(l.p1), p2_id: P(l.p2), distance: c.value })] : 'missing line'; }
    case 'distance': return [k('p2p_distance', { p1_id: P(c.a), p2_id: P(c.b), distance: c.value })];
    case 'diameter': case 'radius': {
      const e = round(c.entity); if (!e) return 'needs a circle or arc';
      const kind = e.type === 'circle' ? 'circle' : 'arc';
      const key = e.type === 'circle' ? 'c_id' : 'a_id';
      return [c.type === 'radius' ? k(`${kind}_radius`, { [key]: E(e.id), radius: c.value }) : k(`${kind}_diameter`, { [key]: E(e.id), diameter: c.value })];
    }
    case 'dx': case 'dy': {
      const prop = c.type === 'dx' ? 'x' : 'y';
      return [k('difference', { param1: { o_id: P(c.a), prop }, param2: { o_id: P(c.b), prop }, difference: c.value })];
    }
    case 'equal': {
      const la = line(c.a), lb = line(c.b);
      if (la && lb) return [k('equal_length', { l1_id: E(la.id), l2_id: E(lb.id) })];
      const ra = round(c.a), rb = round(c.b);
      if (!ra || !rb) return 'equal needs two lines or two circles / arcs';
      if (ra.type === 'circle' && rb.type === 'circle') return [k('equal_radius_cc', { c1_id: E(ra.id), c2_id: E(rb.id) })];
      if (ra.type === 'arc' && rb.type === 'arc') return [k('equal_radius_aa', { a1_id: E(ra.id), a2_id: E(rb.id) })];
      const [cc, aa] = ra.type === 'circle' ? [ra, rb] : [rb, ra];
      return [k('equal_radius_ca', { c1_id: E(cc.id), a2_id: E(aa.id) })];
    }
    case 'parallel': case 'perpendicular': {
      if (!line(c.a) || !line(c.b)) return 'needs two lines';
      return [k(c.type === 'parallel' ? 'parallel' : 'perpendicular_ll', { l1_id: E(c.a), l2_id: E(c.b) })];
    }
    case 'collinear': {
      const a = line(c.a), b = line(c.b); if (!a || !b) return 'needs two lines';
      const out: Prim[] = [];
      if (b.p1 !== a.p1 && b.p1 !== a.p2) out.push(k('point_on_line_pl', { p_id: P(b.p1), l_id: E(a.id) }, '1'));
      if (b.p2 !== a.p1 && b.p2 !== a.p2) out.push(k('point_on_line_pl', { p_id: P(b.p2), l_id: E(a.id) }, '2'));
      // lines sharing an end need the other end on the line plus parallel to stay one line
      if (out.length === 1) out.push(k('parallel', { l1_id: E(a.id), l2_id: E(b.id) }, 'p'));
      return out;
    }
    case 'coincident': {
      const e = ents.get(c.entity);
      if (isLine(e)) return [k('point_on_line_pl', { p_id: P(c.point), l_id: E(e.id) })];
      if (e?.type === 'circle') return [k('point_on_circle', { p_id: P(c.point), c_id: E(e.id) })];
      if (e?.type === 'arc') return [k('point_on_arc', { p_id: P(c.point), a_id: E(e.id) })];
      return 'needs a line, circle or arc';
    }
    case 'concentric': {
      const a = round(c.a), b = round(c.b); if (!a || !b) return 'needs two circles / arcs';
      return a.c === b.c ? [] : [k('p2p_coincident', { p1_id: P(a.c), p2_id: P(b.c) })];
    }
    case 'tangent': {
      const a = ents.get(c.a), b = ents.get(c.b);
      const [l, r] = isLine(a) ? [a, b] : isLine(b) ? [b, a] : [null, null];
      if (l && r?.type === 'circle') return [k('tangent_lc', { l_id: E(l.id), c_id: E(r.id) })];
      if (l && r?.type === 'arc') return [k('tangent_la', { l_id: E(l.id), a_id: E(r.id) })];
      if (a?.type === 'circle' && b?.type === 'circle') return [k('tangent_cc', { c1_id: E(a.id), c2_id: E(b.id) })];
      if (a?.type === 'arc' && b?.type === 'arc') return [k('tangent_aa', { a1_id: E(a.id), a2_id: E(b.id) })];
      if (isRound(a) && isRound(b)) { const [cc, aa] = a.type === 'circle' ? [a, b] : [b, a]; return [k('tangent_ca', { c_id: E(cc.id), a_id: E(aa.id) })]; }
      return 'tangent needs a line or arc and a circle or arc';
    }
    case 'fix': return [k('coordinate_x', { p_id: P(c.point), x: c.x }, 'x'), k('coordinate_y', { p_id: P(c.point), y: c.y }, 'y')];
    case 'symmetric': return line(c.line) ? [k('p2p_symmetric_ppl', { p1_id: P(c.a), p2_id: P(c.b), l_id: E(c.line) })] : 'missing line';
    case 'midpoint': { const l = line(c.line); return l ? [k('p2p_symmetric_ppp', { p1_id: P(l.p1), p2_id: P(l.p2), p_id: P(c.point) })] : 'missing line'; }
    case 'diameter_dim': return line(c.centerline) ? [k('p2l_distance', { p_id: P(c.point), l_id: E(c.centerline), distance: c.value / 2 })] : 'missing line';
    case 'p2l': return line(c.line) ? [k('p2l_distance', { p_id: P(c.point), l_id: E(c.line), distance: c.value })] : 'missing line';
    case 'l2l': { const a = line(c.a); return a && line(c.b) ? [k('p2l_distance', { p_id: P(a.p1), l_id: E(c.b), distance: c.value })] : 'needs two lines'; }
    case 'angle': {
      const a = line(c.a), b = line(c.b); if (!a || !b) return 'needs two lines';
      const sign = signedAngle(s, a, b) < 0 ? -1 : 1;
      return [k('l2l_angle_ll', { l1_id: E(a.id), l2_id: E(b.id), angle: sign * c.value * DEG })];
    }
    default: return 'unknown constraint';
  }
}

/**
 * Solves a sketch with PlaneGCS. Returns null when the sketch needs the relaxation solver
 * (rigid dynamic-block points), so the caller can fall back.
 */
export function solveSketchGcs(gcs: GcsLike, input: Sketch, opts: SolveOptions = {}): SolveResult | null {
  const pts = Object.values(input.points);
  if (pts.some((p) => p.blockInstanceId)) return null;
  const locked = opts.locked ?? new Set<string>();
  const prims: Prim[] = [];
  for (const p of pts) prims.push({ id: P(p.id), type: 'point', x: p.x, y: p.y, fixed: !!p.fixed || locked.has(p.id) });
  for (const e of input.entities) {
    if (e.type === 'line') prims.push({ id: E(e.id), type: 'line', p1_id: P(e.p1), p2_id: P(e.p2) });
    else if (e.type === 'circle') prims.push({ id: E(e.id), type: 'circle', c_id: P(e.c), radius: e.r });
    else if (e.type === 'arc') {
      const { a1, a2, r } = arcSweep(input, e);
      prims.push({ id: E(e.id), type: 'arc', c_id: P(e.c), start_id: P(e.p1), end_id: P(e.p2), radius: r, start_angle: a1, end_angle: a2 });
      prims.push({ id: `R|${e.id}`, type: 'arc_rules', a_id: E(e.id) });
    }
  }
  const unsatisfiedMapping: string[] = [];
  const active = input.constraints.filter((c) => !isSkReference(c));
  const cprims: Prim[] = [];
  for (const c of active) {
    const m = mapConstraint(input, c);
    if (typeof m === 'string') unsatisfiedMapping.push(c.id);
    else cprims.push(...m);
  }

  let status: number;
  let conflicting: string[] = [];
  let redundant: string[] = [];
  let dof = 0;
  let solved: Prim[] = [];
  try {
    gcs.clear_data();
    gcs.push_primitives_and_params([...prims, ...cprims]);
    status = gcs.solve();
    const own = (ids: string[]) => [...new Set(ids.map(ownerOf).filter((x): x is string => !!x))];
    conflicting = own(gcs.get_gcs_conflicting_constraints());
    redundant = own(gcs.get_gcs_redundant_constraints()).filter((id) => !conflicting.includes(id));
    const d = (gcs as unknown as { gcs?: { dof?: () => number } }).gcs?.dof?.();
    dof = typeof d === 'number' && Number.isFinite(d) ? Math.max(0, d) : 0;
    if ((status === 0 || status === 1) && conflicting.length === 0) {
      gcs.apply_solution();
      solved = gcs.sketch_index.get_primitives();
    }
  } catch {
    return null;
  }

  const report = (st: SketchStatusReport['status'], unsatisfied: string[] = []): SketchStatusReport =>
    ({ status: st, dof, conflicting, redundant, unsatisfied: [...unsatisfiedMapping, ...unsatisfied] });
  if (solved.length === 0) {
    return { sketch: input, residual: Infinity, converged: false, report: report(conflicting.length ? 'conflict' : 'failed') };
  }

  const out = cloneSketch(input);
  const byId = new Map(solved.map((p) => [p.id, p as Record<string, number> & Prim]));
  for (const p of Object.values(out.points)) {
    const q = byId.get(P(p.id));
    if (q && !p.fixed) { p.x = q.x as number; p.y = q.y as number; }
  }
  for (const e of out.entities) if (e.type === 'circle') { const q = byId.get(E(e.id)); if (q) e.r = q.radius as number; }

  // verify every driving constraint on the result
  const scale = Math.max(10, ...Object.values(out.points).map((p) => Math.max(Math.abs(p.x), Math.abs(p.y))));
  const tol = 1e-6 * scale;
  let residual = 0;
  const unsatisfied: string[] = [];
  for (const c of active) {
    const err = skConstraintError(out, c);
    if (err === null) continue;
    residual = Math.max(residual, err);
    if (!(err <= tol)) unsatisfied.push(c.id);
  }
  if (unsatisfied.length || unsatisfiedMapping.length) {
    return { sketch: input, residual, converged: false, report: report('failed', unsatisfied) };
  }
  const st = active.length === 0 ? 'empty' : redundant.length ? 'redundant' : 'solved';
  return { sketch: out, residual, converged: true, report: report(st) };
}

export type EntityDefinition = 'full' | 'under' | 'conflict';

/**
 * Per-entity definition state for status colours: entities of conflicting / unsatisfied
 * constraints are 'conflict'; otherwise each connected group of geometry (linked by shared
 * points and constraints) is solved on its own and is 'full' when its DOF is 0.
 */
export function entityDefinitions(gcs: GcsLike, s: Sketch, report?: SketchStatusReport): Map<string, EntityDefinition> {
  const out = new Map<string, EntityDefinition>();
  const bad = new Set([...(report?.conflicting ?? []), ...(report?.unsatisfied ?? [])]);
  // union-find over point ids
  const parent = new Map<string, string>();
  const find = (x: string): string => { let r = x; while (parent.get(r) !== r && parent.has(r)) r = parent.get(r)!; parent.set(x, r); return r; };
  const unite = (a: string, b: string) => { if (!parent.has(a)) parent.set(a, a); if (!parent.has(b)) parent.set(b, b); parent.set(find(a), find(b)); };
  const entPts = (e: SkEntity) => (e.type === 'line' ? [e.p1, e.p2] : e.type === 'circle' ? [e.c] : e.type === 'point' ? [e.p] : [e.c, e.p1, e.p2]);
  const byId = entityMap(s);
  for (const e of s.entities) { const ps = entPts(e); ps.forEach((p) => unite(p, ps[0])); }
  const cPts = (c: SkConstraint): string[] => {
    const ids: string[] = [];
    const add = (x?: string) => { if (!x) return; if (s.points[x]) ids.push(x); else { const e = byId.get(x); if (e) ids.push(entPts(e)[0]); } };
    for (const k of ['a', 'b', 'point', 'line', 'entity', 'centerline'] as const) add((c as Record<string, unknown>)[k] as string | undefined);
    return ids;
  };
  for (const c of s.constraints) { if (isSkReference(c)) continue; const ids = cPts(c); ids.forEach((p) => unite(p, ids[0])); }
  // the origin is fixed: it does not link otherwise unrelated geometry
  const groups = new Map<string, SkEntity[]>();
  for (const e of s.entities) { const r = find(entPts(e)[0]); groups.set(r, [...(groups.get(r) ?? []), e]); }
  if (groups.size > 60) return out;
  for (const ents of groups.values()) {
    const ids = new Set(ents.map((e) => e.id));
    const pts = new Set(ents.flatMap(entPts));
    const cons = s.constraints.filter((c) => cPts(c).every((p) => pts.has(p)));
    const points = Object.fromEntries(Object.entries(s.points).filter(([id]) => pts.has(id)));
    const sub: Sketch = { ...s, points, entities: ents, constraints: cons };
    const r = solveSketchGcs(gcs, sub, {});
    const conflict = cons.some((c) => bad.has(c.id));
    const state: EntityDefinition = conflict ? 'conflict' : r?.report && r.report.dof === 0 && r.report.status !== 'failed' ? 'full' : 'under';
    for (const id of ids) out.set(id, state);
  }
  return out;
}

/** Routes every Part Studio `solveSketch` call through PlaneGCS. */
export function useGcsForSketches(gcs: GcsLike | null): void {
  registerSketchSolver(gcs ? (s, opts) => solveSketchGcs(gcs, s, opts) : null);
}
