/**
 * Direct sheet metal workspace ("Sac Levha"): collision check of the folded part and the
 * deterministic "Fix collisions" command (Heuristic Tier, src/design-studio/sheetmetal/collisions.ts).
 * The box with lips on all four walls is the case from the user's screenshot: the lips overlap
 * at every corner before the fix and are clear after it.
 */
import { describe, it, expect } from 'vitest';
import { newModel, rectContour, addFlange, regenerate, flangeOf, type SmFlange, type SmModel } from '@/design-studio/sheetmetal/model';
import { foldCollisions, fixFoldCollisions, smClearance } from '@/design-studio/sheetmetal/collisions';

function box(lip: number, lipAngle = 90, wallAngle = 90): SmModel {
  let m = newModel(rectContour(100, 60), { thickness: 2, radius: 2, cornerGap: 2 });
  const walls: string[] = [];
  for (let i = 0; i < 4; i++) { const r = addFlange(m, { kind: 'base', edge: i }, { name: `Wall ${i + 1}`, length: 30, angle: wallAngle }); m = r.model; walls.push(r.id); }
  if (lip > 0) walls.forEach((w, i) => { m = addFlange(m, { kind: 'flange', id: w }, { name: `Flange ${i + 5}`, length: lip, angle: lipAngle }).model; });
  return m;
}
const names = (m: SmModel, ids: string[]) => ids.map((id) => flangeOf(m, id)?.name ?? id).sort();

describe('folded-part collision check', () => {
  it('a plain box and a box with outward lips are clear', () => {
    expect(foldCollisions(box(0))).toEqual([]);
    expect(foldCollisions(box(15, -90))).toEqual([]);
  });

  it('inward lips on all four walls collide at the four corners', () => {
    const m = box(15);
    const c = foldCollisions(m);
    expect(c.map((x) => names(m, [x.a, x.b]).join('+')).sort()).toEqual([
      'Flange 5+Flange 6', 'Flange 5+Flange 8', 'Flange 6+Flange 7', 'Flange 7+Flange 8',
    ]);
    expect(c.every((x) => x.gap < 0)).toBe(true);
    // the worst point of each pair lies on the lid level (wall height ≈ 30)
    for (const x of c) expect(x.at[1]).toBeGreaterThan(25);
  });

  it('walls bent past 90° run into each other', () => {
    const m = box(0, 90, 120);
    expect(foldCollisions(m).length).toBeGreaterThan(0);
  });
});

describe('Fix collisions', () => {
  it('box lips without corner joins: automatic corner gaps, lengths kept, clear after', () => {
    const m = box(15);
    const fx = fixFoldCollisions(m, null);
    expect(fx.remaining).toEqual([]);
    expect(foldCollisions(fx.model)).toEqual([]);
    expect(fx.changes.length).toBe(4);
    expect(fx.changes.every((c) => c.param === 'start' || c.param === 'end')).toBe(true);
    for (const f of fx.model.features as SmFlange[]) expect(f.length).toBe((m.features.find((x) => x.id === f.id) as SmFlange).length);
    // each pull leaves at least half of the flange width
    const res = regenerate(fx.model);
    for (const c of fx.changes) {
      const el = res.elements.find((e) => e.flangeId === c.featureId)!;
      const parentEl = res.elements.find((e) => e.flangeId === (flangeOf(fx.model, c.featureId)!.parent as { id: string }).id)!;
      expect(el.hi - el.lo).toBeGreaterThanOrEqual((parentEl.hi - parentEl.lo) / 2 - 0.02);
    }
    // deterministic
    expect(fixFoldCollisions(m, null).changes).toEqual(fx.changes);
  }, 60000);

  it('lips too long for the box: shortened until clear', () => {
    const fx = fixFoldCollisions(box(40), null);
    expect(fx.remaining).toEqual([]);
    expect(fx.changes.some((c) => c.param === 'length' && c.to < 40)).toBe(true);
  }, 60000);

  it('two bends on top of each other (flange shorter than its setbacks): lengthened to the setback sum + clearance', () => {
    let m = newModel(rectContour(100, 60), { thickness: 2, radius: 2 });
    const w = addFlange(m, { kind: 'base', edge: 0 }, { name: 'Wall 1', length: 5, angle: 90 });
    m = w.model;
    m = addFlange(m, { kind: 'flange', id: w.id }, { name: 'Flange 2', length: 15, angle: 90 }).model;
    expect(regenerate(m).warnings.some((x) => x.code === 'short-straight')).toBe(true);
    const fx = fixFoldCollisions(m);
    const ch = fx.changes.find((c) => c.featureId === w.id)!;
    // setbacks: OSSB = (r + t)·tan 45° = 4 for both bends → 8 mm + clearance
    expect(ch).toEqual({ featureId: w.id, name: 'Wall 1', param: 'length', from: 5, to: Math.ceil((8 + smClearance(m)) * 100) / 100 });
    expect(regenerate(fx.model).warnings.some((x) => x.code === 'short-straight')).toBe(false);
  }, 60000);

  it('leaves a clear part untouched', () => {
    const m = box(0);
    expect(fixFoldCollisions(m)).toEqual({ model: m, changes: [], remaining: [] });
  });
});
