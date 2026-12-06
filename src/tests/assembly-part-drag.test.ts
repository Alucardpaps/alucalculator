import { describe, it, expect } from 'vitest';
import type { DesignPart } from '@/design-studio/designStore';
import type { MateConstraint } from '@/design-studio/assembly/mateTypes';
import { dragBlock, type DragContext } from '@/design-studio/assembly/partDrag';

const part = (id: string, over: Partial<DesignPart> = {}): DesignPart => ({
  id, name: id, kind: 'box' as DesignPart['kind'], color: '#888888', visible: true, locked: false, parentId: null,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 }, params: {},
  ...over,
} as DesignPart);
const mate = (a: string, b: string, extra: Partial<MateConstraint> = {}): MateConstraint => ({
  id: `m-${a}-${b}`, kind: 'coincident', partAId: a, partBId: b, active: true,
  featureA: { kind: 'planar-face', id: 'fa', name: 'fa', origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: 1, z: 0 } },
  featureB: { kind: 'planar-face', id: 'fb', name: 'fb', origin: { x: 0, y: 0, z: 0 }, normal: { x: 0, y: -1, z: 0 } },
  ...extra,
} as MateConstraint);
const ctx = (parts: DesignPart[], mates: MateConstraint[] = [], over: Partial<DragContext> = {}): DragContext =>
  ({ parts, mates, subAssemblies: [], editingWeldmentId: null, ...over });

describe('Dragging parts in an assembly', () => {
  it('lets a free part move', () => {
    expect(dragBlock(ctx([part('a'), part('b')]), 'a')).toBeNull();
  });
  it('keeps grounded and locked parts fixed', () => {
    expect(dragBlock(ctx([part('a', { grounded: true })]), 'a')).toBe('fixed');
    expect(dragBlock(ctx([part('a', { locked: true })]), 'a')).toBe('fixed');
  });
  it('a face-coincident mate leaves the in-plane slide (draggable); a lock holds; suppressed or inactive mates do not hold', () => {
    expect(dragBlock(ctx([part('a'), part('b')], [mate('a', 'b')]), 'b')).toBeNull();
    expect(dragBlock(ctx([part('a'), part('b')], [mate('a', 'b', { kind: 'lock' })]), 'b')).toBe('mated');
    expect(dragBlock(ctx([part('a'), part('b')], [mate('a', 'b', { suppressed: true })]), 'b')).toBeNull();
    expect(dragBlock(ctx([part('a'), part('b')], [mate('a', 'b', { active: false })]), 'b')).toBeNull();
  });
  it('moves a weldment as one body: internal mates do not hold it, outside mates do', () => {
    const parts = [part('w1', { subAssemblyId: 'W' }), part('w2', { subAssemblyId: 'W' }), part('x')];
    const sub = [{ id: 'W', weldment: true }];
    expect(dragBlock(ctx(parts, [mate('w1', 'w2')], { subAssemblies: sub }), 'w1')).toBeNull();
    expect(dragBlock(ctx(parts, [mate('w2', 'x')], { subAssemblies: sub }), 'w1')).toBe('mated');
    expect(dragBlock(ctx([parts[0], part('w2', { subAssemblyId: 'W', grounded: true })], [], { subAssemblies: sub }), 'w1')).toBe('fixed');
  });
  it('inside Weld Studio each member moves on its own', () => {
    const parts = [part('w1', { subAssemblyId: 'W' }), part('w2', { subAssemblyId: 'W' })];
    const c = ctx(parts, [mate('w1', 'w2', { kind: 'lock' })], { subAssemblies: [{ id: 'W', weldment: true }], editingWeldmentId: 'W' });
    expect(dragBlock(c, 'w1')).toBe('mated');
    expect(dragBlock(ctx(parts, [], { subAssemblies: [{ id: 'W', weldment: true }], editingWeldmentId: 'W' }), 'w1')).toBeNull();
  });
});
