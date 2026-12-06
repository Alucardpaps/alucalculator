import { describe, it, expect } from 'vitest';
import { partQuat } from '@/design-studio/assembly/mateGeometry';
import type { DesignPart } from '@/design-studio/designStore';
import type { MateConstraint } from '@/design-studio/assembly/mateTypes';
import { createPattern, syncPatternInstances, copyWithMates, replaceComponent, patternPoses } from '@/design-studio/assembly/tools/patterns';
import { checkAssemblyInterference, clearanceBetween } from '@/design-studio/assembly/tools/interference';
import { explodeOffsetFor, stepProgress, suggestExplodeSteps, animatedProgress } from '@/design-studio/assembly/tools/explode';
import { partWorldBox } from '@/design-studio/assembly/tools/partMesh';

const box = (id: string, x: number, y: number, z: number, size = 20, over: Partial<DesignPart> = {}): DesignPart => ({
  id, name: id, kind: 'box', color: '#888', visible: true, locked: false, parentId: null,
  position: { x, y, z }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
  params: { width: size, height: size, depth: size }, ...over,
} as DesignPart);

describe('component patterns', () => {
  it('linear pattern places instances at spacing along the direction', () => {
    const seed = box('s', 0, 0, 0);
    const { def, instances } = createPattern(seed, { kind: 'linear', dir: { x: 1, y: 0, z: 0 }, spacing: 30, count: 4 });
    expect(instances).toHaveLength(3);
    expect(instances.map((p) => p.position.x)).toEqual([30, 60, 90]);
    expect(def.instanceIds).toEqual(instances.map((p) => p.id));
  });
  it('circular pattern spreads a full circle over n steps and rotates instances', () => {
    const seed = box('s', 50, 0, 0);
    const poses = patternPoses(seed, { id: 'p', kind: 'circular', seedId: 's', instanceIds: [], axisPoint: { x: 0, y: 0, z: 0 }, axisDir: { x: 0, y: 1, z: 0 }, count: 4, totalAngle: 360 });
    expect(poses).toHaveLength(3);
    expect(poses[0].position.x).toBeCloseTo(0, 6);
    expect(Math.abs(poses[0].position.z)).toBeCloseTo(50, 6);
    expect(poses[1].position.x).toBeCloseTo(-50, 6);
    expect(2 * Math.acos(Math.abs(partQuat({ rotation: poses[1].rotation } as DesignPart).w)) * 180 / Math.PI).toBeCloseTo(180, 3);
  });
  it('instances follow the seed when it moves or is edited', () => {
    const seed = box('s', 0, 0, 0);
    const { def, instances } = createPattern(seed, { kind: 'linear', dir: { x: 0, y: 1, z: 0 }, spacing: 40, count: 3 });
    const parts = [seed, ...instances];
    expect(syncPatternInstances(parts, [def])).toBe(parts);
    const moved = [{ ...seed, position: { x: 5, y: 10, z: 0 }, params: { width: 30, height: 20, depth: 20 } }, ...instances];
    const sync = syncPatternInstances(moved, [def]);
    expect(sync[1].position).toEqual({ x: 5, y: 50, z: 0 });
    expect(sync[2].position.y).toBe(90);
    expect(sync[1].params.width).toBe(30);
    expect(sync[1].name).toBe(instances[0].name);
  });
  it('mirror reflects position and produces a mirrored (negative-scale) mesh', () => {
    const seed = box('s', 30, 5, 0, 20, { params: { width: 20, height: 10, depth: 10 } });
    const { instances } = createPattern(seed, { kind: 'mirror', planePoint: { x: 0, y: 0, z: 0 }, planeNormal: { x: 1, y: 0, z: 0 } });
    expect(instances[0].position.x).toBeCloseTo(-30, 6);
    expect(instances[0].position.y).toBeCloseTo(5, 6);
    const a = partWorldBox(seed)!, b = partWorldBox(instances[0])!;
    expect(b.min.x).toBeCloseTo(-a.max.x, 4);
    expect(b.max.x).toBeCloseTo(-a.min.x, 4);
    expect(b.min.y).toBeCloseTo(a.min.y, 4);
  });
});

const planeMate = (id: string, a: string, b: string): MateConstraint => ({
  id, kind: 'coincident', partAId: a, partBId: b, active: true,
  featureA: { kind: 'planar-face', id: 'fa', name: 'fa', origin: { x: 0, y: 10, z: 0 }, normal: { x: 0, y: 1, z: 0 }, frame: 'local' },
  featureB: { kind: 'planar-face', id: 'fb', name: 'fb', origin: { x: 0, y: -10, z: 0 }, normal: { x: 0, y: -1, z: 0 }, frame: 'local' },
} as MateConstraint);

describe('copy with mates and replace component', () => {
  it('repeats a mate to an outside part on the copy and links copies of mated pairs', () => {
    const parts = [box('a', 0, 0, 0), box('b', 0, 20, 0), box('c', 0, 40, 0)];
    const mates = [planeMate('m1', 'a', 'b'), planeMate('m2', 'b', 'c')];
    const r = copyWithMates(parts, mates, ['b'], { x: 100, y: 0, z: 0 });
    expect(r.parts).toHaveLength(1);
    expect(r.parts[0].position.x).toBe(100);
    expect(r.mates.map((m) => [m.partAId, m.partBId])).toEqual([['a', r.idMap.b], [r.idMap.b, 'c']]);
    const both = copyWithMates(parts, mates, ['a', 'b']);
    expect(both.mates.find((m) => m.partAId === both.idMap.a && m.partBId === both.idMap.b)).toBeTruthy();
    expect(both.mates.find((m) => m.partAId === both.idMap.b && m.partBId === 'c')).toBeTruthy();
  });
  it('skips world-frame mates that cannot follow a moved copy', () => {
    const m = planeMate('m', 'a', 'b');
    (m.featureB as { frame?: string }).frame = undefined;
    const r = copyWithMates([box('a', 0, 0, 0), box('b', 0, 20, 0)], [m], ['b']);
    expect(r.skippedMates).toBe(1);
    expect(r.mates).toHaveLength(0);
  });
  it('replace keeps mates whose face still exists and drops the others', () => {
    const parts = [box('a', 0, 0, 0), box('b', 0, 20, 0)];
    const mates = [planeMate('keep', 'a', 'b')];
    // same height 20 → bottom face at y = -10 still exists
    const same = replaceComponent(parts, mates, 'b', box('src', 0, 0, 0, 20, { params: { width: 40, height: 20, depth: 40 } }));
    expect(same.kept).toEqual(['keep']);
    expect(same.parts[1].id).toBe('b');
    expect(same.parts[1].position).toEqual(parts[1].position);
    expect(same.parts[1].params.width).toBe(40);
    // taller part: bottom face now at y = -30 → mate dropped
    const tall = replaceComponent(parts, mates, 'b', box('src', 0, 0, 0, 20, { params: { width: 20, height: 60, depth: 20 } }));
    expect(tall.dropped).toEqual(['keep']);
    expect(tall.mates).toHaveLength(0);
  });
});

describe('interference and clearance', () => {
  it('reports overlapping pairs with volume and not touching or separate ones', () => {
    const parts = [box('a', 0, 0, 0), box('b', 10, 0, 0), box('c', 20, 0, 0), box('d', 100, 0, 0)];
    const hits = checkAssemblyInterference(parts);
    // a∩b = 10×20×20 = 4000, b∩c = 4000; a and c only touch; d is far away
    expect(hits).toHaveLength(2);
    for (const h of hits) expect(h.volumeMm3).toBeGreaterThan(3800);
    for (const h of hits) expect(h.volumeMm3).toBeLessThan(4200);
    expect(hits.map((h) => [h.aId, h.bId].join('-')).sort()).toEqual(['a-b', 'b-c']);
  });
  it('hidden parts are ignored', () => {
    expect(checkAssemblyInterference([box('a', 0, 0, 0), box('b', 5, 0, 0, 20, { visible: false })])).toHaveLength(0);
  });
  it('measures the minimum clearance between two parts', () => {
    const r = clearanceBetween(box('a', 0, 0, 0), box('b', 35, 0, 0))!;
    expect(r.distanceMm).toBeCloseTo(15, 2);
    expect(r.touching).toBe(false);
    expect(clearanceBetween(box('a', 0, 0, 0), box('b', 10, 0, 0))!.touching).toBe(true);
  });
});

describe('explode steps', () => {
  const steps = [
    { id: '1', name: 'one', partIds: ['a'], dir: [0, 2, 0] as [number, number, number], distance: 50 },
    { id: '2', name: 'two', partIds: ['b'], dir: [1, 0, 0] as [number, number, number], distance: 30 },
  ];
  it('moves parts along their own direction by their own distance', () => {
    expect(explodeOffsetFor('a', steps, 1)).toEqual([0, 50, 0]);
    expect(explodeOffsetFor('b', steps, 1)).toEqual([30, 0, 0]);
    expect(explodeOffsetFor('c', steps, 1)).toEqual([0, 0, 0]);
    expect(explodeOffsetFor('a', steps, 0)).toEqual([0, 0, 0]);
  });
  it('sequential mode runs step 2 only after step 1 is done', () => {
    expect(stepProgress(1, 2, 0.5, true)).toBe(0);
    expect(stepProgress(0, 2, 0.5, true)).toBe(1);
    expect(explodeOffsetFor('b', steps, 0.5, true)[0]).toBe(0);
    expect(explodeOffsetFor('b', steps, 0.75, true)[0]).toBeCloseTo(15, 6);
  });
  it('animation interpolates between collapsed and exploded', () => {
    expect(animatedProgress(0, 1, 500, 1000)).toBe(0.5);
    expect(animatedProgress(1, 0, 2000, 1000)).toBe(0);
  });
  it('suggests an outward axis step for each off-centre part', () => {
    const s = suggestExplodeSteps([box('a', -50, 0, 0), box('b', 50, 0, 0)], 40);
    expect(s).toHaveLength(2);
    expect(s[0].dir).toEqual([-1, 0, 0]);
    expect(s[1].dir).toEqual([1, 0, 0]);
  });
});
