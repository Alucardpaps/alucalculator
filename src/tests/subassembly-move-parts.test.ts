import { describe, it, expect, beforeEach } from 'vitest';
import { useDesignStore } from '../design-studio/designStore';

/**
 * Regression: parts could not be moved into a sub-assembly from the feature tree
 * (drag & drop / "Move to" menu). Covers the store action the tree calls.
 * Heuristic Tier — SolidWorks/Inventor FeatureManager behaviour, verified by these tests.
 */
describe('Moving parts between the root assembly and sub-assemblies', () => {
  beforeEach(() => {
    useDesignStore.setState({
      parts: [],
      subAssemblies: [],
      mates: [],
      historyPast: [],
      historyFuture: [],
      selectedId: null,
      editingPartId: null,
    });
  });

  it('moves a root part into a sub-assembly and back to the root', () => {
    const store = useDesignStore.getState();
    const saId = store.addSubAssembly('Sub-Assembly 2');
    const gear = store.addPart('cylinder');

    store.movePartToSubAssembly(gear, saId);
    expect(useDesignStore.getState().parts.find((p) => p.id === gear)?.subAssemblyId).toBe(saId);

    store.movePartToSubAssembly(gear, null);
    expect(useDesignStore.getState().parts.find((p) => p.id === gear)?.subAssemblyId).toBeNull();
  });

  it('moves a part directly from one sub-assembly to another', () => {
    const store = useDesignStore.getState();
    const a = store.addSubAssembly('A');
    const b = store.addSubAssembly('B');
    const part = store.addPart('box');
    store.movePartToSubAssembly(part, a);
    store.movePartToSubAssembly(part, b);
    expect(useDesignStore.getState().parts.find((p) => p.id === part)?.subAssemblyId).toBe(b);
  });

  it('ignores an unknown sub-assembly id instead of orphaning the part', () => {
    const store = useDesignStore.getState();
    const part = store.addPart('box');
    store.movePartToSubAssembly(part, 'subassy-missing');
    expect(useDesignStore.getState().parts.find((p) => p.id === part)?.subAssemblyId ?? null).toBeNull();
  });

  it('a moved part takes on a hidden / locked folder state, and folder toggles keep working', () => {
    const store = useDesignStore.getState();
    const saId = store.addSubAssembly('Locked');
    store.toggleSubAssemblyLocked(saId);
    store.toggleSubAssemblyVisible(saId);
    const part = store.addPart('box');

    store.movePartToSubAssembly(part, saId);
    let moved = useDesignStore.getState().parts.find((p) => p.id === part)!;
    expect(moved.locked).toBe(true);
    expect(moved.visible).toBe(false);

    store.toggleSubAssemblyVisible(saId);
    store.toggleSubAssemblyLocked(saId);
    moved = useDesignStore.getState().parts.find((p) => p.id === part)!;
    expect(moved.visible).toBe(true);
    expect(moved.locked).toBe(false);
  });

  it('deleting a sub-assembly with its contents removes only the moved parts', () => {
    const store = useDesignStore.getState();
    const saId = store.addSubAssembly('Delete me');
    const inside = store.addPart('box');
    const outside = store.addPart('box');
    store.movePartToSubAssembly(inside, saId);

    store.removeSubAssembly(saId, false);
    const ids = useDesignStore.getState().parts.map((p) => p.id);
    expect(ids).toContain(outside);
    expect(ids).not.toContain(inside);
  });

  it('keeps mates intact when a mated part changes group, and the move is undoable', () => {
    const store = useDesignStore.getState();
    const saId = store.addSubAssembly('Gears');
    const shaft = store.addPart('cylinder');
    const gear = store.addPart('cylinder');
    const mate = { id: 'mate-1', type: 'concentric', partA: shaft, partB: gear } as any;
    useDesignStore.setState({ mates: [mate], historyPast: [] });

    store.movePartToSubAssembly(gear, saId);
    const s = useDesignStore.getState();
    expect(s.mates).toEqual([mate]);
    expect(s.parts.map((p) => p.id)).toEqual(expect.arrayContaining([shaft, gear]));
    expect(s.historyPast.length).toBe(1);

    store.undo();
    expect(useDesignStore.getState().parts.find((p) => p.id === gear)?.subAssemblyId ?? null).toBeNull();
  });
});
