import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { useDesignStore, customCADGeometries, type DesignPart } from '@/design-studio/designStore';
import { pruneRefsToRemovedParts } from '@/design-studio/partRefs';
import type { MateConstraint } from '@/design-studio/assembly/mateTypes';
import type { WeldBead } from '@/design-studio/weldments/weldmentTypes';

const part = (id: string, extra: Partial<DesignPart> = {}): DesignPart => ({
  id, kind: 'box', name: id, color: '#888888', visible: true, locked: false,
  position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
  params: {}, ...extra,
} as DesignPart);

const mate = (id: string, a: string, b: string) => ({ id, kind: 'coincident', partAId: a, partBId: b } as unknown as MateConstraint);
const bead = (id: string, a: string, b: string) => ({ id, partAId: a, partBId: b } as unknown as WeldBead);

describe('3D Design Studio: references to removed parts', () => {
  beforeEach(() => {
    customCADGeometries.clear();
    useDesignStore.setState({
      parts: [part('a'), part('b'), part('c')],
      mates: [mate('m1', 'a', 'b'), mate('m2', 'b', 'c')],
      weldBeads: [bead('w1', 'a', 'b'), bead('w2', 'b', 'c')],
      selectedId: 'a', selectedMateId: 'm1', selectedWeldId: 'w1',
      subAssemblies: [], historyPast: [], historyFuture: [],
    });
  });

  it('pruneRefsToRemovedParts drops mates/welds/selections of removed ids', () => {
    const s = useDesignStore.getState();
    const r = pruneRefsToRemovedParts(s, new Set(['a']));
    expect(r.mates.map((m) => m.id)).toEqual(['m2']);
    expect(r.weldBeads.map((w) => w.id)).toEqual(['w2']);
    expect(r.selectedMateId).toBeNull();
    expect(r.selectedWeldId).toBeNull();
  });

  it('deleteSelected removes dangling mates and weld beads', () => {
    useDesignStore.getState().deleteSelected();
    const s = useDesignStore.getState();
    expect(s.parts.map((p) => p.id)).toEqual(['b', 'c']);
    expect(s.mates.map((m) => m.id)).toEqual(['m2']);
    expect(s.weldBeads.map((w) => w.id)).toEqual(['w2']);
    expect(s.selectedMateId).toBeNull();
    expect(s.selectedWeldId).toBeNull();
  });

  it('duplicate keeps stored geometry of parts that are not imported-model kind', () => {
    const g = new THREE.BoxGeometry(1, 1, 1);
    customCADGeometries.set('a', g);
    useDesignStore.getState().duplicateSelected();
    const copy = useDesignStore.getState().parts.find((p) => p.name === 'a copy')!;
    expect(customCADGeometries.has(copy.id)).toBe(true);
    expect(customCADGeometries.get(copy.id)).not.toBe(g);
  });
});

describe('3D Design Studio: undo of a delete keeps geometry', () => {
  it('deleteSelected does not drop the stored geometry so undo can restore it', () => {
    customCADGeometries.clear();
    const g = new THREE.BoxGeometry(2, 2, 2);
    customCADGeometries.set('a', g);
    useDesignStore.setState({ parts: [part('a')], mates: [], weldBeads: [], selectedId: 'a', historyPast: [], historyFuture: [] });
    useDesignStore.getState().deleteSelected();
    expect(customCADGeometries.get('a')).toBe(g);
    useDesignStore.getState().undo();
    expect(useDesignStore.getState().parts[0].customGeometry).toBe(g);
  });
});
