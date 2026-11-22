/**
 * Collision check of the folded part and the deterministic "Fix collisions" command for the
 * direct sheet metal workspace. Pure functions (no React / window / document).
 *
 * Methodology (Heuristic Tier — geometric check and search, regression-tested in
 * src/tests/sheet-metal-workspace-collisions.test.ts):
 *  - The flat pattern is sampled on a grid (spacing h). Every sample is folded with the
 *    workspace's own fold map (`foldPoint`, top and bottom face → mid-surface point and normal).
 *  - A sample q (mid, top and bottom layer) of one feature collides with a sample p of another
 *    feature when q lies in p's slab (normal distance < t/2 + clearance), the foot of q maps back
 *    onto the flat pattern (not into a corner gap, relief or hole), and p and q are far apart
 *    in the flat (> π/2·(t + clearance) + h), so neighbours across one bend never trip it.
 *  - Default clearance max(0.1 mm, t/10).
 *  - Fix, in order, each step one feature value, reported from → to, applied as one undo step:
 *     1. a flange shorter than its own bend setback (two bends on top of each other):
 *        length raised to the setback sum + clearance;
 *     1b. two coplanar flanges colliding at a corner: a corner join of the chosen shape (miter by
 *        default, overlap or open corner — see SmJoin in model.ts), gap 2 × clearance;
 *     2. a colliding flange on the tip of another flange (box lid lips): the end of its width
 *        interval next to the collision is pulled back — an automatic corner gap — by the
 *        smallest amount that clears it, plus the clearance (at most half the width);
 *     3. otherwise the later of the two flanges is shortened to the longest length that is
 *        clear, minus the clearance (never below its bend setback);
 *     what is still left is returned as `remaining`.
 */
import { classifyPoint, type Poly, type V2 } from './geom2d';
import { cornerPairs, flangeOf, foldPoint, locateFlat, regenerate, updateFeature, type SmFlange, type SmJoin, type SmModel, type SmResult } from './model';

export interface SmCollision {
  /** feature ids, 'base' for the base flange; a precedes b in the feature order */
  a: string;
  b: string;
  /** smallest face-to-face gap found, mm (negative = the sheets pass through each other) */
  gap: number;
  /** worst point in world coordinates of the folded view */
  at: [number, number, number];
  /** flat-pattern points of the worst pair on a and on b */
  flatA: V2;
  flatB: V2;
}

export const smClearance = (m: SmModel) => Math.max(0.1, m.settings.thickness / 10);

type Vec = [number, number, number];
const vsub = (a: Vec, b: Vec): Vec => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const vdot = (a: Vec, b: Vec) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const vnorm = (a: Vec): Vec => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

const inside = (p: V2, polys: Poly[]) => polys.some((q) => classifyPoint(p, q) >= 0);

/** Collisions of the folded part; `only` restricts the check to the samples of two features. */
export function foldCollisions(model: SmModel, res: SmResult = regenerate(model), opts: { only?: [string, string]; clearance?: number } = {}): SmCollision[] {
  const t = res.settings.thickness;
  const clr = opts.clearance ?? smClearance(model);
  const holes = res.cutLoops.map((c) => c.poly);
  const onSheet = (p: V2) => inside(p, res.outline) && !holes.some((h) => classifyPoint(p, h) > 0);
  const { x0, y0, x1, y1 } = res.bounds;
  const area = Math.max(1, (x1 - x0) * (y1 - y0));
  const h = Math.max(Math.min(0.75 * t, 1.5), Math.sqrt(area / 15000));
  const order = new Map<string, number>([['base', -1], ...model.features.map((f, i) => [f.id, i] as [string, number])]);
  const mid = (p: V2): { P: Vec; n: Vec } => {
    const a = foldPoint(model, res, p, 0), b = foldPoint(model, res, p, 1);
    return { P: [(a.x + b.x) / 2, (a.y + b.y) / 2, (a.z + b.z) / 2], n: vnorm([a.x - b.x, a.y - b.y, a.z - b.z]) };
  };
  type Smp = { f: V2; P: Vec; n: Vec; tS: Vec; tW: Vec; r: string };
  const smp: Smp[] = [];
  const eps = Math.min(0.05, h / 4);
  const nx = Math.ceil((x1 - x0) / h), ny = Math.ceil((y1 - y0) / h);
  for (let i = 0; i <= nx; i++) {
    for (let j = 0; j <= ny; j++) {
      const p = { x: x0 + Math.min(x1 - x0, i * h), y: y0 + Math.min(y1 - y0, j * h) };
      if (!onSheet(p)) continue;
      const loc = locateFlat(model, res, p);
      const r = loc.face === 'flange' ? loc.flangeId! : 'base';
      if (opts.only && !opts.only.includes(r)) continue;
      const m = mid(p);
      // flat unit directions mapped onto the sheet (developable surface → isometric); one-sided
      // differences stay on the sheet at the outline
      const sx = onSheet({ x: p.x + eps, y: p.y }) ? 1 : -1, sy = onSheet({ x: p.x, y: p.y + eps }) ? 1 : -1;
      const tS = vnorm(vsub(mid({ x: p.x + sx * eps, y: p.y }).P, m.P).map((v) => v * sx) as Vec);
      const tW = vnorm(vsub(mid({ x: p.x, y: p.y + sy * eps }).P, m.P).map((v) => v * sy) as Vec);
      smp.push({ f: p, P: m.P, n: m.n, tS, tW, r });
    }
  }
  const cs = t / 2 + clr + h;
  const grid = new Map<string, number[]>();
  const key = (a: number, b: number, c: number) => `${a},${b},${c}`;
  smp.forEach((s, i) => { const k = key(Math.floor(s.P[0] / cs), Math.floor(s.P[1] / cs), Math.floor(s.P[2] / cs)); const l = grid.get(k); if (l) l.push(i); else grid.set(k, [i]); });
  const thr = (Math.PI / 2) * (t + clr) + h;
  const lat2 = (1.5 * h) ** 2;
  const worst = new Map<string, SmCollision>();
  for (const sq of smp) {
    for (const layer of [-t / 2, 0, t / 2]) {
      const q: Vec = [sq.P[0] + sq.n[0] * layer, sq.P[1] + sq.n[1] * layer, sq.P[2] + sq.n[2] * layer];
      const cx = Math.floor(q[0] / cs), cy = Math.floor(q[1] / cs), cz = Math.floor(q[2] / cs);
      for (let dx = -1; dx <= 1; dx++) for (let dy = -1; dy <= 1; dy++) for (let dz = -1; dz <= 1; dz++) {
        const cell = grid.get(key(cx + dx, cy + dy, cz + dz));
        if (!cell) continue;
        for (const jj of cell) {
          const sp = smp[jj];
          if (Math.hypot(sp.f.x - sq.f.x, sp.f.y - sq.f.y) <= thr) continue;
          const v = vsub(q, sp.P);
          const dn = vdot(v, sp.n);
          const l: Vec = [v[0] - dn * sp.n[0], v[1] - dn * sp.n[1], v[2] - dn * sp.n[2]];
          if (vdot(l, l) > lat2) continue;
          const gap = Math.abs(dn) - t / 2;
          if (gap >= clr) continue;
          const foot = { x: sp.f.x + vdot(l, sp.tS), y: sp.f.y + vdot(l, sp.tW) };
          // the foot must lie on the same feature as p (not in a gap, relief, hole or on a neighbour in the flat)
          if (!onSheet(foot)) continue;
          const fl = locateFlat(model, res, foot);
          if ((fl.face === 'flange' ? fl.flangeId! : 'base') !== sp.r) continue;
          // the tangent-plane step must land where the sheet really is (not across a bend into the arc)
          const fm = mid(foot).P;
          const tgt: Vec = [sp.P[0] + l[0], sp.P[1] + l[1], sp.P[2] + l[2]];
          if (Math.hypot(fm[0] - tgt[0], fm[1] - tgt[1], fm[2] - tgt[2]) > Math.max(0.05, 0.25 * h)) continue;
          const swap = (order.get(sp.r) ?? 0) > (order.get(sq.r) ?? 0);
          const [ra, rb] = swap ? [sq.r, sp.r] : [sp.r, sq.r];
          if (ra === rb) continue;
          const k = `${ra}|${rb}`;
          const prev = worst.get(k);
          if (prev && prev.gap <= gap) continue;
          worst.set(k, {
            a: ra, b: rb, gap, at: [(q[0] + sp.P[0]) / 2, (q[1] + sp.P[1]) / 2, (q[2] + sp.P[2]) / 2],
            flatA: swap ? sq.f : sp.f, flatB: swap ? sp.f : sq.f,
          });
        }
      }
    }
  }
  return [...worst.values()].sort((x, y) => x.gap - y.gap);
}

const cache = new WeakMap<SmModel, SmCollision[]>();
/** Memoised full check per model object (the workspace and the 3D view share it). */
export function collisionsOf(model: SmModel): SmCollision[] {
  const hit = cache.get(model);
  if (hit) return hit;
  const c = foldCollisions(model);
  cache.set(model, c);
  return c;
}

/* ───────────────────────────── fix ───────────────────────────── */

export type SmFixParam = 'length' | 'start' | 'end';
export type SmFixChange =
  | { featureId: string; name: string; param: SmFixParam; from: number | null; to: number }
  /** corner join set between two flanges (name = "A / B") */
  | { featureId: string; name: string; param: 'join'; from: SmJoin['kind'] | null; to: SmJoin['kind'] };
export interface SmFixResult { model: SmModel; changes: SmFixChange[]; remaining: SmCollision[] }

const ITER = 12;
const floor2 = (v: number) => Math.floor(v * 100 + 1e-9) / 100;
const ceil2 = (v: number) => Math.ceil(v * 100 - 1e-9) / 100;

/** Smallest outside length whose straight is not negative (own setback + child bend setbacks). */
function minLength(model: SmModel, res: SmResult, id: string): number {
  const el = res.elements.find((e) => e.flangeId === id);
  if (!el) return 1;
  const kids = res.elements.filter((k) => { const f = flangeOf(model, k.flangeId); return f?.parent.kind === 'flange' && f.parent.id === id; });
  return el.calc.ossb + (kids.length ? Math.max(...kids.map((k) => k.calc.ossb)) : 0);
}

/**
 * `joinKind`: shape tried first where two coplanar flanges collide at a corner (miter, overlap
 * or open corner, see SmJoin); null skips corner joins and goes straight to corner gaps / lengths.
 */
export function fixFoldCollisions(input: SmModel, joinKind: SmJoin['kind'] | null = 'miter'): SmFixResult {
  let model = input;
  const clr = smClearance(model);
  const changes: SmFixChange[] = [];
  const set = (id: string, param: SmFixParam, to: number) => {
    const f = flangeOf(model, id)!;
    changes.push({ featureId: id, name: f.name, param, from: f[param] ?? null, to });
    model = updateFeature<SmFlange>(model, id, { [param]: to } as Partial<SmFlange>);
  };

  // 1 ── two bends on top of each other: lengthen to the setback sum
  for (const w of regenerate(model).warnings.filter((x) => x.code === 'short-straight')) {
    const res = regenerate(model);
    const f = flangeOf(model, w.featureId);
    if (!f) continue;
    const L = ceil2(minLength(model, res, f.id) + clr);
    if (L > f.length) set(f.id, 'length', L);
  }

  // 2 / 3 ── collisions of the folded part, pair by pair
  const pairClear = (m: SmModel, a: string, b: string) => !foldCollisions(m, regenerate(m), { only: [a, b] }).some((c) => (c.a === a && c.b === b) || (c.a === b && c.b === a));
  const tried = new Set<string>();
  for (let pass = 0; pass < 12; pass++) {
    const col = foldCollisions(model).find((c) => !tried.has(`${c.a}|${c.b}`));
    if (!col) break;
    tried.add(`${col.a}|${col.b}`);
    const res = regenerate(model);
    const targets = [col.b, col.a].filter((id) => id !== 'base' && flangeOf(model, id));
    let fixed = false;
    // 1b · two flanges meeting at a corner in one plane: corner join of the chosen shape
    const existing = (model.joins ?? []).find((j) => (j.a === col.a && j.b === col.b) || (j.a === col.b && j.b === col.a));
    if (joinKind && !existing && col.a !== 'base') {
      const pair = cornerPairs(model, res).find((p) => (p.a === col.a && p.b === col.b) || (p.a === col.b && p.b === col.a));
      if (pair) {
        const trial: SmModel = { ...model, joins: [...(model.joins ?? []), { ...pair, kind: joinKind, gap: ceil2(2 * clr) }] };
        const tr = regenerate(trial);
        if (!tr.warnings.some((w) => w.code === 'bad-join') && pairClear(trial, col.a, col.b)) {
          changes.push({ featureId: pair.b, name: `${flangeOf(model, pair.a)?.name} / ${flangeOf(model, pair.b)?.name}`, param: 'join', from: null, to: joinKind });
          model = trial;
          tried.clear();
          continue;
        }
      }
    }
    for (const id of targets) {
      const f = flangeOf(model, id)!;
      const other = id === col.b ? col.a : col.b;
      const el = res.elements.find((e) => e.flangeId === id);
      if (!el) continue;
      // 2 · corner gap on a flange that sits on another flange's tip
      if (f.parent.kind === 'flange') {
        const pe = res.elements.find((e) => e.flangeId === (f.parent as { id: string }).id);
        if (pe) {
          const off0 = el.lo - pe.lo, off1 = el.hi - pe.lo;
          // a corner gap may take at most half the width; a bigger pull means the flange is too long
          const maxD = (off1 - off0) / 2;
          // try both ends of the width interval; keep the smaller pull (ties: the start)
          const pullFor = (low: boolean): number | null => {
            const withPull = (d: number) => updateFeature<SmFlange>(model, id, low ? { start: off0 + d } : { end: off1 - d });
            if (!(maxD > 0) || !pairClear(withPull(maxD), id, other)) return null;
            let lo = 0, hi = maxD;
            for (let i = 0; i < ITER; i++) { const m = (lo + hi) / 2; if (pairClear(withPull(m), id, other)) hi = m; else lo = m; }
            return Math.min(maxD, ceil2(hi + clr));
          };
          const dLow = pullFor(true), dHigh = pullFor(false);
          if (dLow !== null || dHigh !== null) {
            if (dHigh === null || (dLow !== null && dLow <= dHigh)) set(id, 'start', ceil2(off0 + dLow!));
            else set(id, 'end', floor2(off1 - dHigh));
            fixed = true;
            break;
          }
        }
      }
      // 3 · shorten the flange
      const minL = ceil2(minLength(model, res, id) + 0.01);
      const withLen = (L: number) => updateFeature<SmFlange>(model, id, { length: L });
      if (f.length > minL && pairClear(withLen(minL), id, other)) {
        let lo = minL, hi = f.length;
        for (let i = 0; i < ITER; i++) { const m = (lo + hi) / 2; if (pairClear(withLen(m), id, other)) lo = m; else hi = m; }
        set(id, 'length', Math.max(minL, floor2(lo - clr)));
        fixed = true;
        break;
      }
    }
    if (fixed) tried.clear();
  }
  return { model, changes, remaining: foldCollisions(model) };
}
