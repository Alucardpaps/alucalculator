import { describe, it, expect, beforeEach } from 'vitest';
import { useDesignStore } from '@/design-studio/designStore';

describe('3D studio work modes (Part | Sheet | Freeform | Assembly | Weld | Drawing)', () => {
  beforeEach(() => {
    useDesignStore.setState({ parts: [], selectedId: null, mates: [], weldBeads: [] });
    useDesignStore.getState().enterWorkMode('assembly');
  });

  it('maps every mode to consistent cadMode / workbench / studio flags', () => {
    const { enterWorkMode } = useDesignStore.getState();
    const s = () => useDesignStore.getState();

    enterWorkMode('part');
    expect([s().cadMode, s().partMode, s().isPartStudioOpen, s().isWeldStudioOpen]).toEqual(['part', 'part', true, false]);

    enterWorkMode('sheet');
    expect([s().cadMode, s().partMode, s().isPartStudioOpen, s().activeWorkbench]).toEqual(['part', 'sheet', false, 'cad']);

    enterWorkMode('freeform');
    expect([s().cadMode, s().partMode, s().studioMode, s().activeWorkbench]).toEqual(['part', 'freeform', 'sculpt', 'sculpt']);

    enterWorkMode('weld');
    expect([s().cadMode, s().isWeldStudioOpen, s().studioMode]).toEqual(['weldment', true, 'object']);

    enterWorkMode('assembly');
    expect([s().cadMode, s().isWeldStudioOpen, s().isPartStudioOpen, s().activeWorkbench]).toEqual(['assembly', false, false, 'assembly']);

    enterWorkMode('drawing');
    expect([s().cadMode, s().activeWorkbench]).toEqual(['assembly', 'drawing']);
  });

  it('switching Assembly <-> Weld keeps parts, mates, welds and selection', () => {
    useDesignStore.setState({
      parts: [{ id: 'a' }, { id: 'b' }] as never,
      mates: [{ id: 'm1', partAId: 'a', partBId: 'b' }] as never,
      weldBeads: [{ id: 'w1', partAId: 'a', partBId: 'b' }] as never,
      selectedId: 'a',
    });
    const { enterWorkMode } = useDesignStore.getState();
    enterWorkMode('weld');
    enterWorkMode('assembly');
    enterWorkMode('weld');
    const s = useDesignStore.getState();
    expect([s.parts.length, s.mates.length, s.weldBeads.length, s.selectedId]).toEqual([2, 1, 1, 'a']);
  });

  it('setCadMode(part) only opens Part Studio in part mode and the old workbench ids stay in sync', () => {
    const st = useDesignStore.getState();
    st.setPartMode('sheet');
    st.setCadMode('part');
    expect(useDesignStore.getState().isPartStudioOpen).toBe(false);
    st.setActiveWorkbench('sculpt');
    expect(useDesignStore.getState().partMode).toBe('freeform');
    expect(useDesignStore.getState().cadMode).toBe('part');
  });
});
