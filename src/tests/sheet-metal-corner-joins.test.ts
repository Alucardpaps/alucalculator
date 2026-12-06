/**
 * Sac Levha workspace: corner joins between coplanar flanges (box rim lips) — miter (diagonal
 * seam, as in the user's sketch), overlap and open corner — and their use by "Fix collisions".
 * Heuristic Tier (plane geometry of the folded mid-surfaces, src/design-studio/sheetmetal/model.ts).
 */
import { describe, it, expect } from 'vitest';
import { newModel, rectContour, addFlange, regenerate, cornerPairs, setCornerJoins, foldPoint, bRange, type SmModel } from '@/design-studio/sheetmetal/model';
import { foldCollisions, fixFoldCollisions } from '@/design-studio/sheetmetal/collisions';
import { buildFoldedMesh } from '@/design-studio/sheetmetal/foldMesh';
import { analyzeMesh } from '@/design-studio/sheetmetal/meshCheck';

/** 100 × 60 box, 30 mm walls, 15 mm lips (+90 = inward lid lips, −90 = outward rim). */
function box(lipAngle: number, lip = 15): SmModel {
  let m = newModel(rectContour(100, 60), { thickness: 2, radius: 2, cornerGap: 2 });
  const walls: string[] = [];
  for (let i = 0; i < 4; i++) { const r = addFlange(m, { kind: 'base', edge: i }, { name: `Wall ${i + 1}`, length: 30, angle: 90 }); m = r.model; walls.push(r.id); }
  walls.forEach((w, i) => { m = addFlange(m, { kind: 'flange', id: w }, { name: `Flange ${i + 5}`, length: lip, angle: lipAngle }).model; });
  return m;
}
const closed = (m: SmModel) => {
  const rep = analyzeMesh(buildFoldedMesh(m, regenerate(m)).positions, 1e-4);
  return rep.boundaryEdges === 0 && rep.nonManifoldEdges === 0 && rep.inconsistentEdges === 0;
};
const tip = (m: SmModel, id: string, end: 'lo' | 'hi') => {
  const r = regenerate(m);
  const el = r.elements.find((e) => e.flangeId === id)!;
  const [l, h] = bRange(el, el.endX - 1e-6);
  const b = end === 'lo' ? l : h, x = el.endX - 1e-6;
  const p = { x: el.frame.origin.x + el.frame.t.x * b + el.frame.n.x * x, y: el.frame.origin.y + el.frame.t.y * b + el.frame.n.y * x };
  const a = foldPoint(m, r, p, 0), c = foldPoint(m, r, p, 1);
  return [(a.x + c.x) / 2, (a.y + c.y) / 2, (a.z + c.z) / 2];
};
const lipIds = (m: SmModel) => m.features.filter((f) => f.name.startsWith('Flange')).map((f) => f.id);

describe('corner pairs', () => {
  it('finds the four rim corners of a box (inward and outward lips), none for walls alone', () => {
    expect(cornerPairs(box(90))).toHaveLength(4);
    expect(cornerPairs(box(-90))).toHaveLength(4);
    let m = newModel(rectContour(100, 60), { thickness: 2, radius: 2 });
    for (let i = 0; i < 4; i++) m = addFlange(m, { kind: 'base', edge: i }, { length: 30, angle: 90 }).model;
    expect(cornerPairs(m)).toEqual([]);
  });
});

describe.each([['inward lid lips', 90], ['outward rim', -90]] as const)('%s', (_label, angle) => {
  it.each(['miter', 'overlap', 'open'] as const)('%s: no collisions, closed solid, no warnings', (kind) => {
    const m = setCornerJoins(box(angle), kind, 0.4);
    expect(m.joins).toHaveLength(4);
    expect(foldCollisions(m)).toEqual([]);
    expect(regenerate(m).warnings).toEqual([]);
    expect(closed(m)).toBe(true);
    // no vertex of a cut lip may fall back to the base plane (spikes down to the floor)
    const pos = buildFoldedMesh(m, regenerate(m)).positions;
    let stray = 0;
    for (let i = 0; i < pos.length; i += 3) {
      const x = pos[i], y = pos[i + 1], z = -pos[i + 2];
      if (y < 3 && (x < -1 || x > 101 || z < -1 || z > 61)) stray++;
    }
    expect(stray).toBe(0);
  });
});

describe('miter (the diagonal seam of the sketch)', () => {
  it('outward rim: the lips run out to the corner diagonal, the tip corners are one gap apart', () => {
    const m0 = box(-90);
    const m = setCornerJoins(m0, 'miter', 0.4);
    const r = regenerate(m);
    const [f5, f6] = lipIds(m);
    const e5 = r.elements.find((e) => e.flangeId === f5)!;
    // the cut widens the lip beyond its wall: slope ±1 for a right-angle corner
    expect(Math.abs(e5.cutHi!.c1)).toBeCloseTo(1, 6);
    expect(bRange(e5, e5.endX)[1]).toBeGreaterThan(e5.hi + 10);
    // F5 (edge 0) and F6 (edge 1) meet at the corner (100, 0): tip corners mirror across the seam
    const a = tip(m, f5, 'hi'), b = tip(m, f6, 'lo');
    expect(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2])).toBeCloseTo(0.4, 2);
    // seam on the diagonal through the rim corner: |Δx| = |Δz| from the box corner
    expect(Math.abs(a[0] - 100)).toBeCloseTo(Math.abs(a[2] - 0), 0);
  });

  it('inward lid lips: narrowed to the inner diagonal, clear after', () => {
    const m = setCornerJoins(box(90), 'miter', 0.4);
    const r = regenerate(m);
    for (const id of lipIds(m)) {
      const el = r.elements.find((e) => e.flangeId === id)!;
      const [l, h] = bRange(el, el.endX);
      expect(h - l).toBeLessThan(el.hi - el.lo);
    }
  });
});

describe('overlap and open corner', () => {
  it('overlap: the first lip of each pair owns the corner square', () => {
    const m = setCornerJoins(box(-90), 'overlap', 0.4);
    const r = regenerate(m);
    const [f5] = lipIds(m);
    const e5 = r.elements.find((e) => e.flangeId === f5)!;
    // F5 is "a" in both of its pairs: it reaches over both corner squares (+ the other lip's depth)
    expect(bRange(e5, e5.endX)[0]).toBeLessThan(e5.lo - 10);
    expect(bRange(e5, e5.endX)[1]).toBeGreaterThan(e5.hi + 10);
  });

  it('open: inward lips stop short of the corner square', () => {
    const m = setCornerJoins(box(90), 'open', 0.4);
    const r = regenerate(m);
    for (const id of lipIds(m)) {
      const el = r.elements.find((e) => e.flangeId === id)!;
      const [l, h] = bRange(el, el.ex);
      expect(l).toBeGreaterThan(el.lo + 10);
      expect(h).toBeLessThan(el.hi - 10);
    }
  });

  it('removing the joins restores the plain lips', () => {
    const m0 = box(90);
    const m = setCornerJoins(setCornerJoins(m0, 'miter', 0.4), null, 0);
    expect(m.joins).toEqual([]);
    expect(foldCollisions(m)).toHaveLength(4);
  });
});

describe('Fix collisions with a corner-join shape', () => {
  it.each(['miter', 'overlap', 'open'] as const)('%s: one join per colliding corner, clear after', (kind) => {
    const m = box(90);
    expect(foldCollisions(m)).toHaveLength(4);
    const fx = fixFoldCollisions(m, kind);
    expect(fx.remaining).toEqual([]);
    expect(fx.changes).toHaveLength(4);
    expect(fx.changes.every((c) => c.param === 'join' && c.to === kind)).toBe(true);
    expect(fx.model.joins).toHaveLength(4);
    expect(closed(fx.model)).toBe(true);
  }, 60000);
});
