/**
 * VR assembly grab rules (src/design-studio/xr/xrGrab.ts).
 * Heuristic Tier: documented interaction spec (owner feedback round, item 5), locked by these cases.
 */
import { describe, expect, it } from 'vitest';
import { grabGroup, groupBlock, moveGroup, rootSubAssembly } from '../design-studio/xr/xrGrab';
import { partPoseToMatrix, type PartPose } from '../design-studio/xr/xrMath';

const pose = (x: number, y: number, z: number, ry = 0): PartPose => ({ position: { x, y, z }, rotation: { x: 0, y: ry, z: 0 } });

describe('grabGroup', () => {
  const subs = [
    { id: 'top', parentId: null },
    { id: 'child', parentId: 'top' },
    { id: 'other', parentId: null },
  ];
  const parts = [
    { id: 'a', subAssemblyId: 'child' },
    { id: 'b', subAssemblyId: 'top' },
    { id: 'c', subAssemblyId: 'other' },
    { id: 'm1' },
    { id: 'm2' },
    { id: 'm3' },
    { id: 'lone' },
  ];
  const mates = [
    { partAId: 'm1', partBId: 'm2' },
    { partAId: 'm2', partBId: 'm3' },
    { partAId: 'm3', partBId: 'lone', suppressed: true },
  ];

  it('takes the top-level sub-assembly with all nested members', () => {
    expect(rootSubAssembly('child', subs)).toBe('top');
    expect(grabGroup('a', parts, mates, subs).sort()).toEqual(['a', 'b']);
    expect(grabGroup('b', parts, mates, subs).sort()).toEqual(['a', 'b']);
  });

  it('does not leak into a sibling sub-assembly', () => {
    expect(grabGroup('c', parts, mates, subs)).toEqual(['c']);
  });

  it('follows active mates transitively for loose parts, skipping suppressed ones', () => {
    expect(grabGroup('m1', parts, mates, subs).sort()).toEqual(['m1', 'm2', 'm3']);
    expect(grabGroup('lone', parts, mates, subs)).toEqual(['lone']);
  });

  it('ignores inactive mates and unknown ids', () => {
    expect(grabGroup('m1', parts, [{ partAId: 'm1', partBId: 'm2', active: false }], subs)).toEqual(['m1']);
    expect(grabGroup('ghost', parts, mates, subs)).toEqual(['ghost']);
  });

  it('survives a sub-assembly parent cycle', () => {
    const cyc = [
      { id: 'x', parentId: 'y' },
      { id: 'y', parentId: 'x' },
    ];
    expect(() => rootSubAssembly('x', cyc)).not.toThrow();
  });
});

describe('groupBlock', () => {
  it('blocks a group holding a grounded or locked part, or inside a locked sub-assembly', () => {
    const subs = [{ id: 's', locked: true }];
    expect(groupBlock(['p', 'q'], [{ id: 'p' }, { id: 'q', grounded: true }], [])).toBe('fixed');
    expect(groupBlock(['p'], [{ id: 'p', locked: true }], [])).toBe('fixed');
    expect(groupBlock(['p'], [{ id: 'p', subAssemblyId: 's' }], subs)).toBe('fixed');
    expect(groupBlock(['p'], [{ id: 'p' }, { id: 'q', grounded: true }], [])).toBeNull();
  });
});

describe('moveGroup', () => {
  it('applies the grabbed part delta rigidly: translation', () => {
    const out = moveGroup({ a: pose(0, 0, 0), b: pose(100, 0, 0) }, partPoseToMatrix(pose(0, 0, 0)), partPoseToMatrix(pose(10, 20, 30)));
    expect(out.a.position.x).toBeCloseTo(10, 6);
    expect(out.b.position.x).toBeCloseTo(110, 6);
    expect(out.b.position.y).toBeCloseTo(20, 6);
    expect(out.b.position.z).toBeCloseTo(30, 6);
  });

  it('applies the grabbed part delta rigidly: rotation about the grabbed part keeps distances', () => {
    // b sits 100 mm along +X of a; turning a by 90° about Y swings b to −Z (right-handed)
    const out = moveGroup({ a: pose(0, 0, 0), b: pose(100, 0, 0) }, partPoseToMatrix(pose(0, 0, 0)), partPoseToMatrix(pose(0, 0, 0, 90)));
    expect(out.b.position.x).toBeCloseTo(0, 4);
    expect(out.b.position.z).toBeCloseTo(-100, 4);
    expect(out.b.rotation.y).toBeCloseTo(90, 4);
    expect(Math.hypot(out.b.position.x - out.a.position.x, out.b.position.z - out.a.position.z)).toBeCloseTo(100, 4);
  });
});
