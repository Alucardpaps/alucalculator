/**
 * Cylindrical features of a Part Studio feature tree, in part-local mm, for the technical drawing:
 * centre lines / centre marks (ISO 128-24 type 04.1 long-dash-dot narrow line on every axis of
 * symmetry and every hole/boss axis), hole positions, pattern counts and pitch circles.
 *
 * Derived from the feature definitions (exact axes and diameters), not from the tessellation:
 *  - hole features: one instance per linked sketch point (else the hole centre), same rule as
 *    `regenerate` in src/cad/part/features.ts;
 *  - extrudes of sketch circles: 'new' / 'join' → boss (or the base shaft), 'cut' → bore;
 *  - revolves: the revolve axis;
 *  - linear / circular patterns and mirrors of those features: replicated exactly as `regenerate`
 *    replicates their tool bodies (pattern axes through the part origin).
 * Methodology: Heuristic Tier (feature-definition reading), regression-tested in
 * src/tests/drawing-views-hlr.test.ts.
 */
import type { V3 } from '../drawingManufacturingDims';

export type AxisFeatureKind = 'hole' | 'bore' | 'boss' | 'shaft' | 'revolve';

export interface AxisFeature {
  /** id of the defining feature (holes / cuts / extrudes / revolves) */
  featureId: string;
  /** id of the pattern / mirror feature that created this instance, if any */
  patternId?: string;
  kind: AxisFeatureKind;
  /** a point on the axis at the start face (part-local mm) */
  start: V3;
  /** unit axis direction (into the material for holes) */
  axis: V3;
  /** length along the axis (mm); 0 = unknown → clip to the part box */
  length: number;
  /** radius, mm (0 for revolves, whose radii vary) */
  r: number;
  through?: boolean;
}

export interface AxisGroup {
  featureId: string;
  kind: AxisFeatureKind;
  r: number;
  instances: AxisFeature[];
  /** circular pattern: pitch circle (centre on the pattern axis, diameter mm) */
  pcd?: { centre: V3; axis: V3; d: number; count: number; totalAngle: number };
  /** linear pattern: counts and spacings */
  linear?: { dir1: V3; n1: number; s1: number; dir2?: V3; n2?: number; s2?: number };
}

interface PlaneLike { origin: V3; normal: V3; xDir: V3 }
interface SketchPt { x: number; y: number }
interface SketchEnt { id: string; type: string; p?: string; c?: string; r?: number; p1?: string; p2?: string; construction?: boolean; centerline?: boolean }
interface DocFeature {
  id: string; type: string; suppressed?: boolean; operation?: string; sketchId?: string; distance?: number; direction?: string;
  plane?: PlaneLike; sketch?: { points: Record<string, SketchPt>; entities: SketchEnt[] };
  center?: SketchPt; diameter?: number; depth?: number; isThroughAll?: boolean;
  axis?: string; angle?: number;
  targetFeatureId?: string; dir1Axis?: string; dir1Count?: number; dir1Spacing?: number; dir2Enabled?: boolean; dir2Axis?: string; dir2Count?: number; dir2Spacing?: number;
  count?: number; totalAngle?: number;
}

const add = (a: V3, b: V3): V3 => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const mul = (a: V3, s: number): V3 => [a[0] * s, a[1] * s, a[2] * s];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const norm = (a: V3): V3 => { const l = Math.hypot(a[0], a[1], a[2]) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };
const AX: Record<string, V3> = { X: [1, 0, 0], Y: [0, 1, 0], Z: [0, 0, 1] };

function basis(pl: PlaneLike) {
  const n = norm(pl.normal), x = norm(pl.xDir);
  const y = norm(cross(n, x));
  return { o: pl.origin, n, x, y, at: (u: number, v: number): V3 => add(pl.origin, add(mul(x, u), mul(y, v))) };
}

/** Rotate p about the axis through the origin (Rodrigues). */
function rotAbout(p: V3, k: V3, ang: number): V3 {
  const c = Math.cos(ang), s = Math.sin(ang);
  const kxp = cross(k, p), kdp = k[0] * p[0] + k[1] * p[1] + k[2] * p[2];
  return [0, 1, 2].map((i) => p[i] * c + kxp[i] * s + k[i] * kdp * (1 - c)) as V3;
}

/** Axis features of a part document; `extent(axis)` gives the part length along a unit direction (for THRU holes). */
export function axisFeaturesOf(doc: { features?: unknown[] } | undefined | null, extent?: (start: V3, axis: V3) => number): AxisGroup[] {
  const features = (Array.isArray(doc?.features) ? doc!.features : []) as DocFeature[];
  const live = features.filter((f) => !f.suppressed);
  const sketches = new Map(live.filter((f) => f.type === 'sketch').map((f) => [f.id, f]));
  const groups = new Map<string, AxisGroup>();
  let baseSeen = false;

  for (const f of live) {
    if (f.type === 'hole' && f.plane) {
      const sk = f.sketchId ? sketches.get(f.sketchId) : undefined;
      const plane = (sk?.plane ?? f.plane) as PlaneLike;
      const b = basis(plane);
      const pts: SketchPt[] = [];
      if (sk?.sketch) {
        const pe = sk.sketch.entities.filter((e) => e.type === 'point');
        if (pe.length) for (const e of pe) { const q = e.p ? sk.sketch.points[e.p] : undefined; if (q) pts.push(q); }
        else for (const [pid, q] of Object.entries(sk.sketch.points)) if (pid !== 'O') pts.push(q);
      }
      if (!pts.length) pts.push(f.center ?? { x: 0, y: 0 });
      // regenerate drills along −normal for direction 'reverse' (into a face whose normal points out)
      const axis = f.direction === 'reverse' ? mul(b.n, -1) as V3 : b.n;
      const r = (Number(f.diameter) || 0) / 2;
      const inst = pts.map((q): AxisFeature => {
        const start = b.at(q.x, q.y);
        const L = f.isThroughAll ? (extent ? extent(start, axis) : 0) : Number(f.depth) || 0;
        return { featureId: f.id, kind: 'hole', start, axis, length: L, r, through: !!f.isThroughAll };
      });
      groups.set(f.id, { featureId: f.id, kind: 'hole', r, instances: inst });
    } else if (f.type === 'extrude' && f.sketchId) {
      const sk = sketches.get(f.sketchId);
      if (!sk?.sketch || !sk.plane) continue;
      const b = basis(sk.plane);
      const circles = sk.sketch.entities.filter((e) => e.type === 'circle' && !e.construction && e.r && e.c);
      const others = sk.sketch.entities.filter((e) => !e.construction && !e.centerline && e.type !== 'circle' && e.type !== 'point');
      if (!circles.length) continue;
      const cut = f.operation === 'cut';
      const dist = Number(f.distance) || 0;
      const dirSign = f.direction === 'reverse' ? -1 : 1;
      const symmetric = f.direction === 'symmetric';
      const axis = mul(b.n, dirSign) as V3;
      const isBase = !cut && !baseSeen;
      if (!cut) baseSeen = true;
      // a base extrude of concentric circles only (a shaft / tube blank) defines the part axis
      const concentric = circles.every((c) => {
        const p0 = sk.sketch!.points[circles[0].c!], p = sk.sketch!.points[c.c!];
        return p0 && p && Math.hypot(p.x - p0.x, p.y - p0.y) < 1e-6;
      });
      for (const c of circles) {
        const q = sk.sketch.points[c.c!];
        if (!q) continue;
        let start = b.at(q.x, q.y);
        if (symmetric) start = add(start, mul(b.n, -dist / 2));
        const kind: AxisFeatureKind = cut ? 'bore' : isBase && concentric && !others.length ? 'shaft' : 'boss';
        const id = `${f.id}:${c.id}`;
        // nested circles of one tube share the axis: keep only the outer one per centre
        const dup = [...groups.values()].find((g) => g.featureId.startsWith(`${f.id}:`) && g.instances[0] && Math.hypot(...(g.instances[0].start.map((v, i) => v - start[i]) as V3)) < 1e-6);
        if (dup) { if (c.r! > dup.r) { dup.r = c.r!; dup.instances[0].r = c.r!; } continue; }
        const thruLen = cut && extent ? Math.min(dist, extent(start, axis)) : dist;
        groups.set(id, { featureId: id, kind, r: c.r!, instances: [{ featureId: id, kind, start, axis, length: thruLen, r: c.r! }] });
      }
    } else if (f.type === 'revolve' && f.sketchId) {
      const sk = sketches.get(f.sketchId);
      if (!sk?.sketch || !sk.plane) continue;
      const b = basis(sk.plane);
      let p: SketchPt = { x: 0, y: 0 }, d: SketchPt | null = null;
      if (f.axis === 'X') d = { x: 1, y: 0 };
      else if (f.axis === 'Y') d = { x: 0, y: 1 };
      else {
        const e = sk.sketch.entities.find((x) => x.id === f.axis && x.type === 'line');
        const p1 = e?.p1 ? sk.sketch.points[e.p1] : undefined, p2 = e?.p2 ? sk.sketch.points[e.p2] : undefined;
        if (p1 && p2) { p = p1; const L = Math.hypot(p2.x - p1.x, p2.y - p1.y) || 1; d = { x: (p2.x - p1.x) / L, y: (p2.y - p1.y) / L }; }
      }
      if (!d) continue;
      const start = b.at(p.x, p.y);
      const axis = norm(add(mul(b.x, d.x), mul(b.y, d.y)));
      const kind: AxisFeatureKind = !baseSeen && f.operation !== 'cut' ? 'shaft' : 'revolve';
      if (f.operation !== 'cut') baseSeen = true;
      groups.set(f.id, { featureId: f.id, kind, r: 0, instances: [{ featureId: f.id, kind, start, axis, length: 0, r: 0 }] });
    } else if ((f.type === 'linearPattern' || f.type === 'circularPattern' || f.type === 'mirror') && f.targetFeatureId) {
      const targets = [...groups.values()].filter((g) => g.featureId === f.targetFeatureId || g.featureId.startsWith(`${f.targetFeatureId}:`));
      for (const g of targets) {
        const seed = g.instances.filter((i) => !i.patternId);
        if (f.type === 'linearPattern') {
          const v1 = AX[f.dir1Axis || 'X'], v2 = AX[f.dir2Axis || (f.dir1Axis === 'X' ? 'Y' : 'X')];
          const n1 = Math.max(1, Number(f.dir1Count) || 1), n2 = f.dir2Enabled ? Math.max(1, Number(f.dir2Count) || 1) : 1;
          const s1 = Number(f.dir1Spacing) || 0, s2 = Number(f.dir2Spacing) || 0;
          for (let i = 0; i < n1; i++) for (let j = 0; j < n2; j++) {
            if (!i && !j) continue;
            const off = add(mul(v1, i * s1), mul(v2, j * s2));
            for (const s of seed) g.instances.push({ ...s, start: add(s.start, off), patternId: f.id });
          }
          g.linear = { dir1: v1, n1, s1, ...(n2 > 1 ? { dir2: v2, n2, s2 } : {}) };
        } else if (f.type === 'circularPattern') {
          const k = AX[f.axis || 'Z'];
          const n = Math.max(2, Number(f.count) || 2), tot = Number(f.totalAngle) || 360;
          const step = (tot / n) * (Math.PI / 180);
          for (let i = 1; i < n; i++) for (const s of seed) g.instances.push({ ...s, start: rotAbout(s.start, k, i * step), axis: rotAbout(s.axis, k, i * step), patternId: f.id });
          const s0 = seed[0];
          if (s0) {
            // pitch circle: distance of the seed axis from the pattern axis
            const along = s0.start[0] * k[0] + s0.start[1] * k[1] + s0.start[2] * k[2];
            const radial = add(s0.start, mul(k, -along));
            g.pcd = { centre: mul(k, along), axis: k, d: 2 * Math.hypot(...radial), count: n * seed.length, totalAngle: tot };
          }
        } else {
          const sc: V3 = f.axis === 'YZ' || (f as { plane?: unknown }).plane === 'YZ' ? [-1, 1, 1] : (f as { plane?: unknown }).plane === 'XZ' ? [1, -1, 1] : [1, 1, -1];
          for (const s of seed) g.instances.push({ ...s, start: [s.start[0] * sc[0], s.start[1] * sc[1], s.start[2] * sc[2]], axis: [s.axis[0] * sc[0], s.axis[1] * sc[1], s.axis[2] * sc[2]], patternId: f.id });
        }
      }
    }
  }
  return [...groups.values()];
}

/** The part's principal axis (shaft / revolved blank), part-local; null for prismatic parts. */
export function principalAxisOf(groups: AxisGroup[]): V3 | null {
  const g = groups.find((x) => x.kind === 'shaft');
  return g ? g.instances[0].axis : null;
}
