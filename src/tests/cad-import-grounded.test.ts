import { describe, it, expect, beforeEach } from 'vitest';
import { useDesignStore } from '../design-studio/designStore';
import { loadCADFile } from '../design-studio/cadImporter';

// Imported CAD files come in grounded (fixed in place); parts created by other tools do not.
const STL = `solid tri
facet normal 0 0 1
 outer loop
  vertex 0 0 0
  vertex 10 0 0
  vertex 0 10 0
 endloop
endfacet
endsolid tri
`;

describe('3D import grounding', () => {
  beforeEach(() => {
    useDesignStore.setState({ parts: [], selectedId: null });
  });

  it('grounds a part imported from a file', async () => {
    const file = new File([STL], 'bracket.stl', { type: 'model/stl' });
    const res = await loadCADFile(file);
    expect(res.success).toBe(true);
    const parts = useDesignStore.getState().parts;
    expect(parts.length).toBe(1);
    expect(parts[0].grounded).toBe(true);
  });

  it('leaves importCADModel floating unless asked', () => {
    const s = useDesignStore.getState();
    const a = s.importCADModel('A', null);
    const b = s.importCADModel('B', null, undefined, undefined, undefined, { grounded: true });
    const parts = useDesignStore.getState().parts;
    expect(parts.find((p) => p.id === a)?.grounded).toBe(false);
    expect(parts.find((p) => p.id === b)?.grounded).toBe(true);
  });
});
