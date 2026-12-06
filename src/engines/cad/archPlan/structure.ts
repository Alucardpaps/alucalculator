/**
 * AluCAD — structural axis grid and columns for a plan model (pure, integer mm).
 *
 * Heuristic tier (preliminary layout, not a structural design — STRUCT in rules.ts):
 *  1. Grid lines are picked from the wall centre lines: from one facade, the farthest wall
 *     line within the maximum span (7.5 m) is taken, so columns hide in walls and spans
 *     stay economical for a flat-slab / beam frame. Building edges are always axes.
 *  2. A column sits on every axis intersection that lies in a wall (oriented along the
 *     wall, 300 × 500 mm; 400 × 400 at wall junctions) or, in open public rooms (shops,
 *     halls, plant rooms), free-standing 500 × 500. RC core walls act as shear walls and get
 *     no extra column. The grid / columns of the typical floor are shared by every level, so
 *     columns are continuous over the height.
 *  3. Doors and windows that clash with a column are slid along their wall past it; what
 *     cannot be resolved is reported by checks.ts (column–door clash).
 */

import { contains, overlapArea, rect, type Rect } from './geometry';
import type { PlanGridAxis, PlanModel, PlanOpening, RoomKind, Structure } from './model';
import { STRUCT } from './rules';

const FREE_OK = new Set<RoomKind>(['shop', 'hall', 'lobby', 'waiting', 'plant', 'shelter', 'atrium', 'corridor']);

function pickAxes(lo: number, hi: number, candidates: number[]): number[] {
  const maxSpan = STRUCT.maxSpanM * 1000;
  const minSpan = STRUCT.minSpanM * 1000;
  const cs = Array.from(new Set(candidates.filter((c) => c > lo && c < hi).map((c) => Math.round(c)))).sort((a, b) => a - b);
  const out = [lo];
  let cur = lo;
  while (hi - cur > maxSpan) {
    const inWindow = cs.filter((c) => c - cur >= minSpan && c - cur <= maxSpan && hi - c >= minSpan);
    let next: number;
    if (inWindow.length) next = inWindow[inWindow.length - 1];
    else {
      const beyond = cs.find((c) => c - cur > maxSpan && hi - c >= minSpan);
      if (beyond === undefined) break;
      next = beyond;
    }
    out.push(next);
    cur = next;
  }
  out.push(hi);
  return out;
}

const label = (values: number[], kind: 'x' | 'y'): PlanGridAxis[] =>
  values.map((value, i) => ({ label: kind === 'x' ? String(i + 1) : String.fromCharCode(65 + (i % 26)) + (i >= 26 ? String(Math.floor(i / 26)) : ''), value }));

/** Axis grid + column set for a model (normally the typical floor). */
export function structuralGrid(model: PlanModel): Structure {
  const b = model.building;
  const vert = model.walls.filter((w) => w.rect.y1 - w.rect.y0 > w.rect.x1 - w.rect.x0);
  const horz = model.walls.filter((w) => w.rect.x1 - w.rect.x0 >= w.rect.y1 - w.rect.y0);
  // a wall line is a candidate when it runs a reasonable length (not a short stub)
  const lineLen = new Map<string, number>();
  for (const w of vert) { const k = `x${Math.round((w.rect.x0 + w.rect.x1) / 2)}`; lineLen.set(k, (lineLen.get(k) ?? 0) + (w.rect.y1 - w.rect.y0)); }
  for (const w of horz) { const k = `y${Math.round((w.rect.y0 + w.rect.y1) / 2)}`; lineLen.set(k, (lineLen.get(k) ?? 0) + (w.rect.x1 - w.rect.x0)); }
  const minLine = 2500;
  const xc = [...lineLen.entries()].filter(([k, l]) => k[0] === 'x' && l >= minLine).map(([k]) => Number(k.slice(1)));
  const yc = [...lineLen.entries()].filter(([k, l]) => k[0] === 'y' && l >= minLine).map(([k]) => Number(k.slice(1)));
  const xs = pickAxes(b.x0, b.x1, xc);
  const ys = pickAxes(b.y0, b.y1, yc);
  const grid = { x: label(xs, 'x'), y: label(ys, 'y') };

  const columns: Rect[] = [];
  const [cw, cl] = STRUCT.columnM.map((v) => v * 1000);
  const free = STRUCT.freeColumnM * 1000;
  for (const x of xs) for (const y of ys) {
    const pt = { x, y };
    const inWalls = model.walls.filter((w) => contains(w.rect, pt, 1));
    if (inWalls.some((w) => w.cls === 'rc')) continue; // shear wall carries it
    if (model.voids.some((v) => contains(v, pt, -1))) continue;
    const h = inWalls.some((w) => w.rect.x1 - w.rect.x0 > w.rect.y1 - w.rect.y0);
    const v = inWalls.some((w) => w.rect.y1 - w.rect.y0 > w.rect.x1 - w.rect.x0);
    let c: Rect | null = null;
    if (h && v) c = rect(x - 200, y - 200, x + 200, y + 200);
    else if (h) c = rect(x - cl / 2, y - cw / 2, x + cl / 2, y + cw / 2);
    else if (v) c = rect(x - cw / 2, y - cl / 2, x + cw / 2, y + cl / 2);
    else {
      const room = model.rooms.find((r) => contains(r.rect, pt, -1));
      if (room && FREE_OK.has(room.kind)) c = rect(x - free / 2, y - free / 2, x + free / 2, y + free / 2);
    }
    if (!c) continue;
    // keep the column inside the building outline (corner / edge columns flush with the facade)
    const t = 125;
    c = rect(Math.max(c.x0, b.x0 - t), Math.max(c.y0, b.y0 - t), Math.min(c.x1, b.x1 + t), Math.min(c.y1, b.y1 + t));
    // a column in a door of the reference plan slides along its wall (≤ 800 mm off the axis)
    const doors = model.openings.filter((o) => o.kind !== 'window');
    const hitsDoor = (r: Rect) => doors.some((o) => overlapArea(r, openingRect(o, 40)) > 0);
    if (hitsDoor(c)) {
      const base: Rect = c;
      const moves: Array<[number, number]> = [];
      for (let d = 50; d <= 800; d += 50) {
        if (h) moves.push([d, 0], [-d, 0]);
        if (v) moves.push([0, d], [0, -d]);
      }
      const ok = moves.map(([dx, dy]) => rect(base.x0 + dx, base.y0 + dy, base.x1 + dx, base.y1 + dy))
        .find((r) => !hitsDoor(r) && r.x0 >= b.x0 - t && r.x1 <= b.x1 + t && r.y0 >= b.y0 - t && r.y1 <= b.y1 + t && model.walls.some((w) => contains(w.rect, { x: (r.x0 + r.x1) / 2, y: (r.y0 + r.y1) / 2 }, 1)));
      if (ok) c = ok;
    }
    columns.push(c);
  }
  return { grid, columns };
}

/** Allowed span of an opening along its wall (shared edge of its rooms, minus end margins). */
function allowedSpan(m: PlanModel, o: PlanOpening): [number, number] {
  let lo = -Infinity, hi = Infinity;
  for (const id of o.rooms) {
    if (id === 'outside') continue;
    const r = m.rooms.find((x) => x.id === id);
    if (!r) continue;
    if (o.axis === 'v') { lo = Math.max(lo, r.rect.y0); hi = Math.min(hi, r.rect.y1); }
    else { lo = Math.max(lo, r.rect.x0); hi = Math.min(hi, r.rect.x1); }
  }
  return [lo + 200, hi - 200];
}

export function openingRect(o: PlanOpening, grow = 0): Rect {
  const h = o.thickness / 2 + grow;
  return o.axis === 'v' ? rect(o.at - h, o.from - grow, o.at + h, o.to + grow) : rect(o.from - grow, o.at - h, o.to + grow, o.at + h);
}

/** Sets the shared grid / columns and slides clashing openings along their walls. */
export function applyStructure(m: PlanModel, s: Structure) {
  m.grid = { x: s.grid.x.map((a) => ({ ...a })), y: s.grid.y.map((a) => ({ ...a })) };
  m.columns = s.columns.map((c) => ({ ...c }));
  const clash = (o: PlanOpening) => m.columns.find((c) => overlapArea(c, openingRect(o, 40)) > 0);
  const sameLine = (o: PlanOpening) => m.openings.filter((x) => x !== o && x.axis === o.axis && Math.abs(x.at - o.at) < 1);
  for (const o of m.openings) {
    const col = clash(o);
    if (!col) continue;
    const [lo, hi] = allowedSpan(m, o);
    const w = o.to - o.from;
    const cMin = o.axis === 'v' ? col.y0 : col.x0;
    const cMax = o.axis === 'v' ? col.y1 : col.x1;
    const tries: Array<[number, number]> = [[cMax + 60, cMax + 60 + w], [cMin - 60 - w, cMin - 60]];
    // windows may also shrink to the free part
    if (o.kind === 'window') tries.push([cMax + 60, o.to], [o.from, cMin - 60]);
    // then any position along the wall (50 mm steps), nearest first — clears a second column
    for (let f = Math.ceil(lo / 50) * 50; f + w <= hi; f += 50) tries.push([f, f + w]);
    tries.sort((a, b) => Math.abs(a[0] - o.from) - Math.abs(b[0] - o.from));
    for (const [f, t] of tries) {
      if (f < lo || t > hi || t - f < (o.kind === 'window' ? 600 : w)) continue;
      const cand = { ...o, from: f, to: t };
      if (clash(cand)) continue;
      if (sameLine(o).some((x) => (o.kind === 'window' || x.kind !== 'window') && x.from < t + 100 && x.to > f - 100)) continue;
      o.from = f;
      o.to = t;
      break;
    }
  }
  // windows give way to doors that slid onto them: keep the larger free part (≥ 600) or drop
  const drop = new Set<PlanOpening>();
  for (const w of m.openings) {
    if (w.kind !== 'window') continue;
    for (const d of sameLine(w)) {
      if (d.kind === 'window' || d.from >= w.to + 100 || d.to <= w.from - 100) continue;
      const left: [number, number] = [w.from, d.from - 100], right: [number, number] = [d.to + 100, w.to];
      const best = left[1] - left[0] >= right[1] - right[0] ? left : right;
      if (best[1] - best[0] < 600) { drop.add(w); break; }
      [w.from, w.to] = best;
    }
  }
  // a window a column still sits in keeps its larger free part (≥ 400 mm) or is dropped
  for (const w of m.openings) {
    if (w.kind !== 'window' || drop.has(w)) continue;
    const col = clash(w);
    if (!col) continue;
    const c0 = w.axis === 'v' ? col.y0 : col.x0, c1 = w.axis === 'v' ? col.y1 : col.x1;
    const left: [number, number] = [w.from, c0 - 60], right: [number, number] = [c1 + 60, w.to];
    const best = left[1] - left[0] >= right[1] - right[0] ? left : right;
    if (best[1] - best[0] < 400) drop.add(w);
    else [w.from, w.to] = best;
  }
  if (drop.size) m.openings = m.openings.filter((o) => !drop.has(o));
}
