/**
 * Part Studio sheet metal: self-intersection check of the folded part and the deterministic
 * "Fix collisions" command (Heuristic Tier — geometric check and search, see
 * src/cad/part/sheetMetalFix.ts). Every fix case collides before and is clear after.
 */
import { describe, it, expect } from 'vitest';
import { sheetMetalBody, trimChainEnds, type SheetMetalBodyOptions } from '@/cad/part/advancedFeatures';
import { fixSheetMetalCollisions, sheetMetalClearance } from '@/cad/part/sheetMetalFix';
import { regenerate, ORIGIN_PLANES, sheetMetalOptionsOf, type PartDoc, type SheetMetalFeature, type SketchFeature } from '@/cad/part/features';
import { emptySketch, addPoint, addLine, type Sketch } from '@/cad/part/sketch';
import { minFlangeForDie } from '@/design-studio/sheetMetalFlatPattern';

const P = (x: number, y: number) => ({ x, y });
const base: SheetMetalBodyOptions = { thickness: 2, bendRadius: 2, side: 'left', w0: 0, w1: 80, flat: false };
const errs = (chain: { x: number; y: number }[], o: Partial<SheetMetalBodyOptions>) => {
  const r = sheetMetalBody(chain, { ...base, ...o });
  return r.body ? r.body.collisions.filter((c) => c.severity === 'error') : null;
};

const L = [P(0, 50), P(0, 0), P(60, 0)];
// C channel whose lips overlap: lip 1 runs x 20 → 0, lip 2 runs x 60 → 10 (both at y = 40)
const C_CROSS = [P(20, 40), P(0, 40), P(0, 0), P(60, 0), P(60, 40), P(10, 40)];
const edge = (o: object) => ({ sides: 'front' as const, length: 25, angle: 90, segments: [] as number[], flip: false, gap: 1, ...o });

describe('collision check of the folded part', () => {
  it('a plain bracket and mitered edge flanges with a corner gap are clear', () => {
    expect(errs(L, {})).toEqual([]);
    expect(errs(L, { edge: edge({}) })).toEqual([]);
    expect(errs([P(0, 40), P(0, 0), P(60, 0), P(60, 40)], {})).toEqual([]);
  });

  it('finds overlapping lips of a C channel and names both flanges', () => {
    const c = errs(C_CROSS, {})!;
    expect(c).toHaveLength(1);
    expect([c[0].a.label, c[0].b.label].sort()).toEqual(['F1', 'F5']);
    expect(c[0].gap).toBeLessThan(0);
    // the worst point lies on the lip level, inside the overlap x ∈ [10, 20]
    expect(c[0].at[1]).toBeGreaterThan(37);
    expect(c[0].at[0]).toBeGreaterThan(9);
    expect(c[0].at[0]).toBeLessThan(21);
  });

  it('finds edge flanges that lean into each other (150°, both width edges)', () => {
    const c = errs([P(0, 0), P(100, 0)], { w0: -30, w1: 30, edge: edge({ sides: 'both', length: 40, angle: 150, gap: 2 }) })!;
    expect(c.length).toBeGreaterThan(0);
    expect(c.every((x) => x.a.kind === 'edge' && x.b.kind === 'edge')).toBe(true);
  });

  it('a zero corner gap between mitered edge flanges is reported', () => {
    expect(errs(L, { edge: edge({ gap: 0 }) })!.length).toBeGreaterThan(0);
  });

  it('a closed hem is reported as intended contact, an open hem not at all', () => {
    const closed = sheetMetalBody([P(0, 0), P(100, 0)], { ...base, hemEnd: { length: 10, gap: 0.1 } }).body!;
    expect(closed.collisions).toHaveLength(1);
    expect(closed.collisions[0].severity).toBe('info');
    expect(sheetMetalBody([P(0, 0), P(100, 0)], { ...base, hemEnd: { length: 10, gap: 2 } }).body!.collisions).toEqual([]);
  });

  it('can be switched off', () => {
    expect(sheetMetalBody(C_CROSS, { ...base, checkCollisions: false }).body!.collisions).toEqual([]);
  });

  it('flags flanges shorter than the die minimum (0.7·V rule of thumb)', () => {
    const minF = minFlangeForDie(2);
    const b = sheetMetalBody([P(0, 6), P(0, 0), P(60, 0)], base).body!;
    expect(b.checks).toEqual([{ code: 'min-flange', label: 'F1', value: 6, limit: minF }]);
  });
});

describe('Fix collisions', () => {
  it('two bends on a short segment: largest radius that fits, then it builds', () => {
    const U = [P(0, 40), P(0, 0), P(8, 0), P(8, 40)];
    expect(sheetMetalBody(U, { ...base, bendRadius: 5 }).error).toBe('sm-radius');
    const fix = fixSheetMetalCollisions(U, { ...base, bendRadius: 5 });
    expect(fix.error).toBeUndefined();
    expect(fix.changes).toEqual([{ param: 'bendRadius', from: 5, to: fix.patch.bendRadius }]);
    const R = fix.patch.bendRadius!;
    expect(R).toBeLessThan(5);
    expect(sheetMetalBody(U, { ...base, bendRadius: R }).body).not.toBeNull();
    expect(sheetMetalBody(U, { ...base, bendRadius: R + 0.02 }).error).toBe('sm-radius');
  });

  it('reports when even a sharp bend does not fit', () => {
    const fix = fixSheetMetalCollisions([P(0, 40), P(0, 0), P(1, 0), P(1, 40)], { ...base, bendRadius: 2 });
    expect(fix.error).toBe('sm-radius');
    expect(fix.changes).toEqual([]);
  });

  it('overlapping C lips: trims the free end just enough, keeps the clearance', () => {
    const fix = fixSheetMetalCollisions(C_CROSS, base);
    expect(fix.remaining).toEqual([]);
    expect(fix.changes.map((c) => c.param)).toEqual(['trimEnd']);
    const T = fix.patch.trimEnd!;
    // lips meet at x = 20; trimming 10 mm closes the overlap, + clearance as an in-plane gap
    const clr = sheetMetalClearance(base);
    expect(T).toBeGreaterThanOrEqual(10 - 1.5);
    expect(T).toBeLessThanOrEqual(10 + clr + 1.6);
    expect(errs(C_CROSS, { trimEnd: T })).toEqual([]);
    expect(errs(C_CROSS, { trimEnd: 5 })!.length).toBeGreaterThan(0);
    // deterministic
    expect(fixSheetMetalCollisions(C_CROSS, base)).toEqual(fix);
  }, 30000);

  it('edge flanges leaning into each other: shortened until clear', () => {
    const o = { w0: -30, w1: 30, edge: edge({ sides: 'both', length: 40, angle: 150, gap: 2 }) };
    const strip = [P(0, 0), P(100, 0)];
    const fix = fixSheetMetalCollisions(strip, { ...base, ...o });
    const ch = fix.changes.find((c) => c.param === 'edge.length')!;
    expect(ch.from).toBe(40);
    expect(ch.to).toBeLessThan(40);
    expect(fix.remaining).toEqual([]);
    expect(errs(strip, { ...o, edge: { ...o.edge, length: ch.to } })).toEqual([]);
  });

  it('zero corner gap: the miter gap is opened to 2 × clearance', () => {
    const fix = fixSheetMetalCollisions(L, { ...base, edge: edge({ gap: 0 }) });
    const clr = sheetMetalClearance(base);
    expect(fix.changes[0]).toEqual({ param: 'edge.gap', from: 0, to: Math.ceil(2 * clr * 100) / 100 });
    expect(fix.remaining).toEqual([]);
    expect(errs(L, { edge: edge({ gap: fix.patch.edgeGap }) })).toEqual([]);
  });

  it('leaves a clear part untouched', () => {
    expect(fixSheetMetalCollisions(L, base)).toEqual({ patch: {}, changes: [], remaining: [] });
  });

  it('trimChainEnds shortens only the free ends', () => {
    expect(trimChainEnds([P(0, 0), P(10, 0), P(10, 10)], 2, 3)).toEqual([P(2, 0), P(10, 0), P(10, 7)]);
    expect(trimChainEnds([P(0, 0), P(10, 0)], 6, 5)).toBeNull();
  });
});

describe('Part Studio history', () => {
  function polySketch(pts: { x: number; y: number }[]): Sketch {
    let s = emptySketch('sk', 'sk');
    const ids: string[] = [];
    for (const p of pts) { const r = addPoint(s, p.x, p.y); s = r.sketch; ids.push(r.id); }
    for (let i = 0; i < ids.length - 1; i++) s = addLine(s, ids[i], ids[i + 1]).sketch;
    return s;
  }
  const sk: SketchFeature = { id: 's', type: 'sketch', name: 's', plane: ORIGIN_PLANES.XY, planeLabel: 'XY', sketch: polySketch(C_CROSS), visible: false };
  const sm = (extra: Partial<SheetMetalFeature> = {}): SheetMetalFeature => ({ id: 'sm', type: 'sheetMetal', name: 'sm', sketchId: 's', thickness: 2, bendRadius: 2, depth: 80, direction: 'normal', side: 'left', kFactor: 0, flat: false, operation: 'new', ...extra });
  const doc = (f: SheetMetalFeature): PartDoc => ({ name: 'c', features: [sk, f] });

  it('reports the collision in world coordinates and clears it with the fix patch', () => {
    const before = regenerate(doc(sm())).info.sm;
    expect(before.collisions.filter((c) => c.severity === 'error')).toHaveLength(1);
    const at = before.collisions[0].at;
    expect(at[1]).toBeGreaterThan(37); // XY plane: sketch y = world y
    const fix = fixSheetMetalCollisions(C_CROSS, sheetMetalOptionsOf(sm()));
    const after = regenerate(doc(sm({ trimEnd: fix.patch.trimEnd }))).info.sm;
    expect(after.collisions).toEqual([]);
  });
});
