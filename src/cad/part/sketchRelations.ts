/**
 * Sketch relations and Smart Dimension for Part Studio sketches — names and behaviour as
 * in Inventor / SolidWorks / NX. Pure (no React / store): the UI passes the sketch and
 * the selection (entity ids and "pt:<pointId>"), and gets a new sketch or a reason.
 */
import {
  addPoint, mergePoints, skId, solveSketch,
  type SkConstraint, type SkEntity, type Sketch,
} from './sketch';
import { measureSkConstraint } from './sketchGcs';

export type RelationType =
  | 'coincident' | 'collinear' | 'concentric' | 'fix' | 'parallel' | 'perpendicular'
  | 'horizontal' | 'vertical' | 'tangent' | 'equal' | 'symmetric' | 'midpoint';

export interface RelationDef {
  type: RelationType;
  en: string;
  tr: string;
  glyph: string;
  /** keyboard shortcut in sketch mode (single key) */
  key: string;
  hint: string;
}

export const RELATIONS: RelationDef[] = [
  { type: 'coincident', en: 'Coincident', tr: 'Çakışık', glyph: '⊙', key: 'i', hint: 'Two points, or a point and a line / circle / arc' },
  { type: 'collinear', en: 'Collinear', tr: 'Eşdoğrusal', glyph: '⋯', key: 'k', hint: 'Two lines' },
  { type: 'concentric', en: 'Concentric', tr: 'Eşmerkezli', glyph: '◎', key: 'o', hint: 'Two circles / arcs (or a point and a circle)' },
  { type: 'fix', en: 'Fix', tr: 'Sabit', glyph: '⏚', key: 'f', hint: 'Points or entities to hold in place' },
  { type: 'parallel', en: 'Parallel', tr: 'Paralel', glyph: '∥', key: 'b', hint: 'Two or more lines' },
  { type: 'perpendicular', en: 'Perpendicular', tr: 'Dik', glyph: '⊥', key: 'q', hint: 'Two lines' },
  { type: 'horizontal', en: 'Horizontal', tr: 'Yatay', glyph: '—', key: 'h', hint: 'Lines, or two points to align' },
  { type: 'vertical', en: 'Vertical', tr: 'Dikey', glyph: '|', key: 'v', hint: 'Lines, or two points to align' },
  { type: 'tangent', en: 'Tangent', tr: 'Teğet', glyph: '◡', key: 'g', hint: 'A line or arc and a circle or arc' },
  { type: 'equal', en: 'Equal', tr: 'Eşit', glyph: '=', key: 'e', hint: 'Two or more lines (length) or circles / arcs (radius)' },
  { type: 'symmetric', en: 'Symmetric', tr: 'Simetrik', glyph: '⇹', key: 'y', hint: 'Two points, lines or circles, then the symmetry line last' },
  { type: 'midpoint', en: 'Midpoint', tr: 'Orta nokta', glyph: '⋈', key: 'm', hint: 'A point and a line' },
];

export type RelationResult = { ok: true; sketch: Sketch; added: string[] } | { ok: false; reason: string };

interface Sel { points: string[]; ents: SkEntity[]; order: ({ kind: 'pt'; id: string } | { kind: 'ent'; e: SkEntity })[] }

function parseSelection(s: Sketch, selection: string[]): Sel {
  const byId = new Map(s.entities.map((e) => [e.id, e]));
  const order: Sel['order'] = [];
  for (const x of selection) {
    if (x.startsWith('cn:')) continue;
    if (x.startsWith('pt:')) { if (s.points[x.slice(3)]) order.push({ kind: 'pt', id: x.slice(3) }); continue; }
    const e = byId.get(x);
    if (!e) continue;
    // a point entity behaves as its point
    if (e.type === 'point') order.push({ kind: 'pt', id: e.p });
    else order.push({ kind: 'ent', e });
  }
  return {
    points: order.filter((o): o is { kind: 'pt'; id: string } => o.kind === 'pt').map((o) => o.id),
    ents: order.filter((o): o is { kind: 'ent'; e: SkEntity } => o.kind === 'ent').map((o) => o.e),
    order,
  };
}

type Line = Extract<SkEntity, { type: 'line' }>;
type Round = Extract<SkEntity, { type: 'circle' | 'arc' }>;
const isLine = (e?: SkEntity): e is Line => e?.type === 'line';
const isRound = (e?: SkEntity): e is Round => e?.type === 'circle' || e?.type === 'arc';
const d2 = (a: { x: number; y: number }, b: { x: number; y: number }) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2;
const has = (s: Sketch, pred: (c: SkConstraint) => boolean) => s.constraints.some(pred);
const pair = (c: { a: string; b: string }, x: string, y: string) => (c.a === x && c.b === y) || (c.a === y && c.b === x);

/** Builds the constraints for a relation; null + reason when the selection does not fit. */
function relationConstraints(s: Sketch, type: RelationType, sel: Sel): { cs: SkConstraint[]; merge?: [string, string] } | string {
  const { points, ents } = sel;
  const lines = ents.filter(isLine);
  const rounds = ents.filter(isRound);
  const id = () => skId('R');
  const hint = RELATIONS.find((r) => r.type === type)!.hint;
  switch (type) {
    case 'coincident': {
      if (points.length === 2 && ents.length === 0) return { cs: [], merge: [points[1], points[0]] };
      if (points.length === 1 && ents.length === 1 && (isLine(ents[0]) || isRound(ents[0]))) {
        const e = ents[0];
        const own = isLine(e) ? [e.p1, e.p2] : [e.c, ...(e.type === 'arc' ? [e.p1, e.p2] : [])];
        if (own.includes(points[0])) return 'The point already belongs to that entity';
        return { cs: [{ id: id(), type: 'coincident', point: points[0], entity: e.id }] };
      }
      return hint;
    }
    case 'horizontal': case 'vertical': {
      if (points.length === 2 && ents.length === 0) return { cs: [{ id: id(), type: type === 'horizontal' ? 'horizontal_pts' : 'vertical_pts', a: points[0], b: points[1] }] };
      if (lines.length && points.length === 0 && lines.length === ents.length) {
        const cs = lines
          .filter((l) => !has(s, (c) => (c.type === 'horizontal' || c.type === 'vertical') && c.line === l.id))
          .map((l): SkConstraint => ({ id: id(), type, line: l.id }));
        return cs.length ? { cs } : 'Already horizontal / vertical';
      }
      return hint;
    }
    case 'parallel': case 'perpendicular': case 'collinear': case 'equal': {
      if (points.length) return hint;
      const pool = type === 'equal' ? (lines.length === ents.length ? lines : rounds.length === ents.length ? rounds : []) : lines.length === ents.length ? lines : [];
      if (pool.length < 2 || (type !== 'parallel' && type !== 'equal' && pool.length !== 2)) return hint;
      const cs: SkConstraint[] = [];
      for (let i = 1; i < pool.length; i++) {
        if (has(s, (c) => c.type === type && pair(c as { a: string; b: string }, pool[0].id, pool[i].id))) continue;
        cs.push({ id: id(), type, a: pool[0].id, b: pool[i].id } as SkConstraint);
      }
      return cs.length ? { cs } : 'That relation already exists';
    }
    case 'concentric': {
      if (rounds.length === 2 && ents.length === 2 && !points.length) return { cs: [{ id: id(), type: 'concentric', a: rounds[0].id, b: rounds[1].id }] };
      if (points.length === 1 && rounds.length === 1 && ents.length === 1) return { cs: [], merge: [points[0], rounds[0].c] };
      return hint;
    }
    case 'tangent': {
      if (points.length || ents.length !== 2) return hint;
      const [a, b] = ents;
      if ((isLine(a) && isRound(b)) || (isRound(a) && isLine(b)) || (isRound(a) && isRound(b))) return { cs: [{ id: id(), type: 'tangent', a: a.id, b: b.id }] };
      return hint;
    }
    case 'fix': {
      const ids = new Set(points);
      for (const e of ents) {
        if (isLine(e)) { ids.add(e.p1); ids.add(e.p2); } else if (e.type === 'circle') ids.add(e.c); else if (e.type === 'arc') { ids.add(e.c); ids.add(e.p1); ids.add(e.p2); }
      }
      const cs = [...ids]
        .filter((p) => !s.points[p]?.fixed && !has(s, (c) => c.type === 'fix' && c.point === p))
        .map((p): SkConstraint => ({ id: id(), type: 'fix', point: p, x: s.points[p].x, y: s.points[p].y }));
      const radii = ents.filter((e): e is Extract<SkEntity, { type: 'circle' }> => e.type === 'circle' && !has(s, (c) => (c.type === 'diameter' || c.type === 'radius') && c.entity === e.id))
        .map((e): SkConstraint => ({ id: id(), type: 'diameter', entity: e.id, value: Math.round(e.r * 2000) / 1000 }));
      return cs.length || radii.length ? { cs: [...cs, ...radii] } : hint;
    }
    case 'midpoint': {
      if (points.length === 1 && lines.length === 1 && ents.length === 1) {
        const l = lines[0];
        if (l.p1 === points[0] || l.p2 === points[0]) return 'Pick a point that is not an end of the line';
        return { cs: [{ id: id(), type: 'midpoint', point: points[0], line: l.id }] };
      }
      return hint;
    }
    case 'symmetric': {
      // the symmetry line is the last picked line
      const last = sel.order[sel.order.length - 1];
      if (!last || last.kind !== 'ent' || !isLine(last.e)) return hint;
      const axis = last.e;
      const rest = sel.order.slice(0, -1);
      if (rest.length === 2 && rest.every((o) => o.kind === 'pt')) {
        return { cs: [{ id: id(), type: 'symmetric', a: (rest[0] as { id: string }).id, b: (rest[1] as { id: string }).id, line: axis.id }] };
      }
      if (rest.length === 2 && rest.every((o) => o.kind === 'ent')) {
        const [a, b] = rest.map((o) => (o as { e: SkEntity }).e);
        if (isLine(a) && isLine(b)) {
          const P = s.points;
          const straight = d2(P[a.p1], P[b.p1]) + d2(P[a.p2], P[b.p2]);
          const cross = d2(P[a.p1], P[b.p2]) + d2(P[a.p2], P[b.p1]);
          const [b1, b2] = cross < straight ? [b.p2, b.p1] : [b.p1, b.p2];
          return { cs: [
            { id: id(), type: 'symmetric', a: a.p1, b: b1, line: axis.id },
            { id: id(), type: 'symmetric', a: a.p2, b: b2, line: axis.id },
          ] };
        }
        if (isRound(a) && isRound(b)) {
          return { cs: [{ id: id(), type: 'symmetric', a: a.c, b: b.c, line: axis.id }, { id: id(), type: 'equal', a: a.id, b: b.id }] };
        }
      }
      return hint;
    }
  }
}

/** Relations that apply to the current selection (for the "Add Relations" popup). */
export function validRelations(s: Sketch, selection: string[]): RelationType[] {
  const sel = parseSelection(s, selection);
  if (!sel.order.length) return [];
  return RELATIONS.filter((r) => typeof relationConstraints(s, r.type, sel) !== 'string').map((r) => r.type);
}

/** Adds a relation to the selection, solves, and reports the outcome. */
export function applyRelation(s: Sketch, selection: string[], type: RelationType): RelationResult {
  const sel = parseSelection(s, selection);
  const built = relationConstraints(s, type, sel);
  if (typeof built === 'string') return { ok: false, reason: built };
  let next: Sketch = { ...s, constraints: [...s.constraints, ...built.cs] };
  if (built.merge) next = mergePoints(next, built.merge[0], built.merge[1]);
  return { ok: true, sketch: next, added: built.cs.map((c) => c.id) };
}

// ───────────────────────────── Smart Dimension ─────────────────────────────

export type DimPick = { kind: 'pt'; id: string } | { kind: 'ent'; id: string };

export type SmartDimResult =
  | { ok: true; constraint: SkConstraint; extra?: SkConstraint[]; label: string }
  | { ok: false; reason: string };

const round3 = (v: number) => Math.round(v * 1000) / 1000;

/**
 * SolidWorks-style Smart Dimension from one or two picks:
 *  - line → length; circle → Ø; arc → R
 *  - two lines → distance if parallel (keeps them parallel), angle otherwise
 *  - point + line → perpendicular distance; two circles / arcs → centre distance
 *  - point (or centre) + point → aligned, horizontal or vertical depending on where the
 *    cursor is relative to the two points
 */
export function smartDimension(s: Sketch, picks: DimPick[], cursor?: { x: number; y: number }): SmartDimResult {
  const byId = new Map(s.entities.map((e) => [e.id, e]));
  const P = s.points;
  const pointOf = (p: DimPick): string | null => {
    if (p.kind === 'pt') return p.id;
    const e = byId.get(p.id);
    if (e?.type === 'point') return e.p;
    if (isRound(e)) return e.c;
    return null;
  };
  const id = skId('D');
  if (picks.length === 1) {
    const p = picks[0];
    if (p.kind === 'ent') {
      const e = byId.get(p.id);
      if (isLine(e)) return { ok: true, constraint: { id, type: 'length', line: e.id, value: round3(Math.hypot(P[e.p2].x - P[e.p1].x, P[e.p2].y - P[e.p1].y)) }, label: 'length' };
      if (e?.type === 'circle') return { ok: true, constraint: { id, type: 'diameter', entity: e.id, value: round3(e.r * 2) }, label: 'diameter' };
      if (e?.type === 'arc') return { ok: true, constraint: { id, type: 'radius', entity: e.id, value: round3(Math.hypot(P[e.p1].x - P[e.c].x, P[e.p1].y - P[e.c].y)) }, label: 'radius' };
    }
    return { ok: false, reason: 'Pick a second item' };
  }
  if (picks.length !== 2) return { ok: false, reason: 'Pick one or two items' };
  const [a, b] = picks;
  const ea = a.kind === 'ent' ? byId.get(a.id) : undefined;
  const eb = b.kind === 'ent' ? byId.get(b.id) : undefined;

  if (isLine(ea) && isLine(eb)) {
    const ux = P[ea.p2].x - P[ea.p1].x, uy = P[ea.p2].y - P[ea.p1].y;
    const vx = P[eb.p2].x - P[eb.p1].x, vy = P[eb.p2].y - P[eb.p1].y;
    const sin = (ux * vy - uy * vx) / ((Math.hypot(ux, uy) * Math.hypot(vx, vy)) || 1);
    if (Math.abs(sin) < 1e-3) {
      const c: SkConstraint = { id, type: 'l2l', a: ea.id, b: eb.id, value: 0 };
      c.value = round3(measureSkConstraint(s, c) ?? 0);
      const parallelAlready = s.constraints.some((k) => (k.type === 'parallel' || k.type === 'collinear') && pair(k, ea.id, eb.id))
        || (['horizontal', 'vertical'] as const).some((t) => s.constraints.some((k) => k.type === t && k.line === ea.id) && s.constraints.some((k) => k.type === t && k.line === eb.id));
      return { ok: true, constraint: c, extra: parallelAlready ? [] : [{ id: skId('R'), type: 'parallel', a: ea.id, b: eb.id }], label: 'parallel distance' };
    }
    const c: SkConstraint = { id, type: 'angle', a: ea.id, b: eb.id, value: 0 };
    c.value = round3(measureSkConstraint(s, c) ?? 0);
    return { ok: true, constraint: c, label: 'angle' };
  }
  const [line, other] = isLine(ea) ? [ea, b] : isLine(eb) ? [eb, a] : [null, null];
  if (line && other) {
    const pid = pointOf(other);
    if (!pid) return { ok: false, reason: 'Pick a point, a circle or a second line' };
    if (pid === line.p1 || pid === line.p2) return { ok: true, constraint: { id, type: 'length', line: line.id, value: round3(Math.hypot(P[line.p2].x - P[line.p1].x, P[line.p2].y - P[line.p1].y)) }, label: 'length' };
    const c: SkConstraint = { id, type: 'p2l', point: pid, line: line.id, value: 0 };
    c.value = round3(measureSkConstraint(s, c) ?? 0);
    return { ok: true, constraint: c, label: 'point–line distance' };
  }
  const pa = pointOf(a), pb = pointOf(b);
  if (!pa || !pb || pa === pb) return { ok: false, reason: 'Pick two different points, circles or lines' };
  const A = P[pa], B = P[pb];
  let kind: 'distance' | 'dx' | 'dy' = 'distance';
  if (cursor) {
    const inX = cursor.x > Math.min(A.x, B.x) && cursor.x < Math.max(A.x, B.x);
    const inY = cursor.y > Math.min(A.y, B.y) && cursor.y < Math.max(A.y, B.y);
    if (inX && !inY) kind = 'dx';
    else if (inY && !inX) kind = 'dy';
  }
  if (kind === 'dx') return { ok: true, constraint: { id, type: 'dx', a: pa, b: pb, value: round3(B.x - A.x) }, label: 'horizontal distance' };
  if (kind === 'dy') return { ok: true, constraint: { id, type: 'dy', a: pa, b: pb, value: round3(B.y - A.y) }, label: 'vertical distance' };
  return { ok: true, constraint: { id, type: 'distance', a: pa, b: pb, value: round3(Math.hypot(B.x - A.x, B.y - A.y)) }, label: isRound(ea) && isRound(eb) ? 'centre distance' : 'aligned distance' };
}

/**
 * Adds a dimension as driving; if that over-constrains the sketch (conflicting or
 * redundant) it is added as a reference dimension instead, like SolidWorks offers.
 */
export function addDimension(s: Sketch, res: Extract<SmartDimResult, { ok: true }>): { sketch: Sketch; reference: boolean } {
  const driving: Sketch = { ...s, constraints: [...s.constraints, ...(res.extra ?? []), res.constraint] };
  const before = solveSketch(s).report;
  const solved = solveSketch(driving);
  const r = solved.report;
  // PlaneGCS may name any member of a dependent group, so compare against the sketch before
  const over = r
    ? r.status === 'conflict' || r.status === 'failed' || r.redundant.length > (before?.redundant.length ?? 0)
    : !solved.converged;
  if (!over) return { sketch: solved.sketch, reference: false };
  const ref = { ...res.constraint, ref: true } as SkConstraint;
  return { sketch: { ...s, constraints: [...s.constraints, ref] }, reference: true };
}

/** Helper for tests / tools: add a free point. */
export const addFreePoint = (s: Sketch, x: number, y: number) => addPoint(s, x, y);
