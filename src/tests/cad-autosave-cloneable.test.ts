import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { toCloneable } from '@/cad/persistence/cadIndexedDb';

describe('autosave snapshot is structured-clone safe', () => {
  it('drops THREE objects, BVH trees and functions but keeps plain data', () => {
    const geom = new THREE.BufferGeometry() as THREE.BufferGeometry & { boundsTree?: unknown };
    geom.boundsTree = { _roots: [{ _indirectBuffer: new Uint32Array(3) }] };
    const snap = { a: 1, nested: { arr: [1, 2, { x: 'y' }], fn: () => 1 }, geom, buf: new Float32Array([1, 2]), tree: { _roots: [] } };
    const out = toCloneable(snap) as Record<string, any>;
    expect(out.geom).toBeUndefined();
    expect(out.tree).toBeUndefined();
    expect(out.nested.fn).toBeUndefined();
    expect(out.nested.arr[2]).toEqual({ x: 'y' });
    expect(out.buf).toBeInstanceOf(Float32Array);
    expect(() => structuredClone(out)).not.toThrow();
  });
});
