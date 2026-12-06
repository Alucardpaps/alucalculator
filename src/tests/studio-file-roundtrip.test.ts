import { describe, it, expect, beforeEach } from 'vitest';
import * as THREE from 'three';
import { useDesignStore, customCADGeometries } from '../design-studio/designStore';
import type { MateConstraint } from '../design-studio/assembly/mateTypes';
import type { WeldBead } from '../design-studio/weldments/weldmentTypes';
import {
  STUDIO_FILE_VERSION,
  StudioFileError,
  buildPartFile,
  decodeGeometry,
  encodeGeometry,
  parseStudioFile,
  stringifyStudioFile,
  type StudioAssemblyFile,
  type StudioPartFile,
  type StudioProjectFile,
} from '../design-studio/fileio/studioFile';
import {
  applyProjectFile,
  buildAssemblyFromStore,
  buildPartFromStore,
  buildProjectFromStore,
  liveGeometryLookup,
  openStudioFile,
} from '../design-studio/fileio/studioFileActions';

/**
 * Round-trip tests for the 3D Studio file format (.aluproj / .aluasm / .alupart).
 * Heuristic Tier — documented format spec in src/design-studio/fileio/studioFile.ts.
 */

function resetStore() {
  customCADGeometries.clear();
  useDesignStore.setState({
    projectName: 'Test Rig',
    parts: [],
    subAssemblies: [],
    mates: [],
    weldBeads: [],
    customGeometries: {},
    historyPast: [],
    historyFuture: [],
    selectedId: null,
    editingPartId: null,
    editingSubAssemblyId: null,
  });
}

function mate(id: string, a: string, b: string, kind: MateConstraint['kind'] = 'concentric'): MateConstraint {
  return {
    id,
    kind,
    partAId: a,
    partBId: b,
    featureA: { kind: 'hole-axis', id: 'fa', name: 'Bore', center: { x: 0, y: 5, z: 0 }, axis: { x: 0, y: 1, z: 0 }, radius: 6, depth: 10, frame: 'local' },
    featureB: { kind: 'planar-face', id: 'fb', name: 'Top', origin: { x: 1, y: 2, z: 3 }, normal: { x: 0, y: 0, z: 1 }, frame: 'local' },
    offset: 2.5,
    flip: true,
    refA: { x: 1, y: 0, z: 0 },
    lockPose: { position: { x: 1, y: 2, z: 3 }, quaternion: [0, 0, 0, 1] },
  };
}

function weld(id: string, a: string, b: string): WeldBead {
  return {
    id,
    name: 'Fillet 1',
    type: 'fillet',
    standard: 'ISO 2553',
    partAId: a,
    partBId: b,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    legSizeMm: 5,
    lengthMm: 100,
  } as WeldBead;
}

/** Scene: root bracket, sub-assembly "Drive" (shaft + imported mesh) with a nested sub-assembly. */
function buildScene() {
  const s = useDesignStore.getState();
  const bracket = s.addPart('box');
  const shaft = s.addPart('cylinder');
  const geom = new THREE.BoxGeometry(10, 20, 30); // indexed (u16)
  const mesh = s.importCADModel('Motor (STL)', geom, { x: 5, y: 0, z: 0 });
  const drive = s.addSubAssembly('Drive');
  const inner = s.addSubAssembly('Coupling', drive);
  const pin = s.addPart('cylinder');
  s.movePartToSubAssembly(shaft, drive);
  s.movePartToSubAssembly(mesh, drive);
  s.movePartToSubAssembly(pin, inner);
  s.updatePart(shaft, {
    partDoc: { name: 'Shaft', linkedPartId: shaft, features: [{ id: 'f1', type: 'importedSolid', name: 'Body', partId: shaft }] },
  });
  useDesignStore.setState({
    mates: [mate('m1', shaft, mesh), mate('m2', pin, shaft, 'hinge'), mate('m3', bracket, shaft, 'lock')],
    weldBeads: [weld('w1', shaft, mesh), weld('w2', bracket, shaft)],
  });
  return { bracket, shaft, mesh, drive, inner, pin, geom };
}

/** File content without the timestamp, for equality checks. */
function comparable(file: StudioProjectFile) {
  const { savedAt: _t, ...rest } = file;
  return JSON.parse(JSON.stringify(rest));
}

describe('3D Studio files: geometry encoding', () => {
  it('round-trips indexed (u16 / u32) and non-indexed meshes with groups', () => {
    const u16 = new THREE.BoxGeometry(1, 2, 3);
    const u32 = new THREE.BufferGeometry();
    u32.setAttribute('position', new THREE.BufferAttribute(new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]), 3));
    u32.setIndex(new THREE.BufferAttribute(new Uint32Array([0, 1, 2]), 1));
    const flat = new THREE.BoxGeometry(1, 1, 1).toNonIndexed();

    for (const g of [u16, u32, flat]) {
      const enc = encodeGeometry(g)!;
      const back = decodeGeometry(JSON.parse(JSON.stringify(enc)));
      expect(Array.from(back.getAttribute('position').array)).toEqual(Array.from(g.getAttribute('position').array));
      expect(Array.from(back.getIndex()?.array ?? [])).toEqual(Array.from(g.getIndex()?.array ?? []));
      expect(back.getIndex()?.array.constructor).toBe(g.getIndex()?.array.constructor);
      expect(back.groups).toEqual(g.groups);
    }
  });
});

describe('3D Studio files: project (.aluproj)', () => {
  beforeEach(resetStore);

  it('save → open gives an equal scene, including mates, welds, sub-assemblies and meshes', async () => {
    const { mesh, geom } = buildScene();
    const saved = await buildProjectFromStore();
    const text = stringifyStudioFile(saved);

    // wipe everything, then open the file
    resetStore();
    useDesignStore.setState({ projectName: 'Other' });
    const parsed = parseStudioFile(text);
    expect(parsed.kind).toBe('project');
    await applyProjectFile(parsed as StudioProjectFile);

    const st = useDesignStore.getState();
    expect(st.projectName).toBe('Test Rig');
    expect(st.mates).toHaveLength(3);
    expect(st.weldBeads).toHaveLength(2);
    expect(st.subAssemblies).toHaveLength(2);
    const restored = liveGeometryLookup(st.parts.find((p) => p.id === mesh)!)!;
    expect(Array.from(restored.getAttribute('position').array)).toEqual(Array.from(geom.getAttribute('position').array));

    const again = await buildProjectFromStore();
    expect(comparable(again)).toEqual(comparable(saved));
  });
});

describe('3D Studio files: assembly (.aluasm)', () => {
  beforeEach(resetStore);

  it('saves a sub-assembly with its nested parts and only the mates inside it', async () => {
    const { shaft, mesh, pin, drive } = buildScene();
    const { file, omittedMates, omittedWelds } = await buildAssemblyFromStore(drive);
    expect(file.root.name).toBe('Drive');
    expect(file.parts.map((p) => p.id).sort()).toEqual([shaft, mesh, pin].sort());
    expect(file.subAssemblies).toHaveLength(1);
    expect(file.subAssemblies[0].parentId).toBeNull();
    expect(file.mates.map((m) => m.id).sort()).toEqual(['m1', 'm2']);
    expect(omittedMates).toBe(1); // bracket ↔ shaft crosses the boundary
    expect(omittedWelds).toBe(1);
    expect(Object.keys(file.geometries)).toEqual([mesh]);
  });

  it('open inserts it as a sub-assembly with fresh ids and mates re-pointed at the new parts', async () => {
    const { drive, shaft } = buildScene();
    const { file } = await buildAssemblyFromStore(drive);
    const parsed = parseStudioFile(stringifyStudioFile(file)) as StudioAssemblyFile;

    const before = useDesignStore.getState();
    const oldPartIds = new Set(before.parts.map((p) => p.id));
    const oldSubIds = new Set(before.subAssemblies.map((s) => s.id));
    const res = await openStudioFile(parsed);
    expect(res).toMatchObject({ status: 'opened', kind: 'assembly', parts: 3, mates: 2 });

    const st = useDesignStore.getState();
    expect(st.parts).toHaveLength(before.parts.length + 3);
    const added = st.parts.filter((p) => !oldPartIds.has(p.id));
    expect(added).toHaveLength(3);

    const newSubs = st.subAssemblies.filter((s) => !oldSubIds.has(s.id));
    const wrapper = newSubs.find((s) => s.name === 'Drive')!;
    const nested = newSubs.find((s) => s.name === 'Coupling')!;
    expect(wrapper.parentId).toBeNull();
    expect(nested.parentId).toBe(wrapper.id);

    // map new → old by name, then check each new mate equals the saved one on the mapped parts
    const byName = (name: string) => added.find((p) => p.name === name)!;
    const oldByName = new Map(file.parts.map((p) => [p.name, p.id]));
    const newToOld = new Map(added.map((p) => [p.id, oldByName.get(p.name)!]));
    expect(added.filter((p) => p.subAssemblyId === nested.id)).toHaveLength(1);
    expect(byName('Motor (STL)').subAssemblyId).toBe(wrapper.id);

    const newMates = st.mates.filter((m) => m.id !== 'm1' && m.id !== 'm2' && m.id !== 'm3');
    expect(newMates).toHaveLength(2);
    for (const m of newMates) {
      expect(newToOld.has(m.partAId) && newToOld.has(m.partBId)).toBe(true);
      const original = file.mates.find((o) => o.partAId === newToOld.get(m.partAId) && o.partBId === newToOld.get(m.partBId))!;
      const { id: _a, partAId: _b, partBId: _c, ...restNew } = m;
      const { id: _d, partAId: _e, partBId: _f, ...restOld } = original;
      expect(restNew).toEqual(restOld);
    }
    const newWeld = st.weldBeads.find((w) => w.id !== 'w1' && w.id !== 'w2')!;
    expect(newToOld.get(newWeld.partAId)).toBeDefined();

    // Part Studio links follow the new id
    const newShaft = added.find((p) => newToOld.get(p.id) === shaft)!;
    expect(newShaft.partDoc.linkedPartId).toBe(newShaft.id);
    expect(newShaft.partDoc.features[0].partId).toBe(newShaft.id);
    // embedded mesh is available under the new id
    expect(liveGeometryLookup(byName('Motor (STL)'))).toBeTruthy();
  });

  it('inserting the same assembly twice never collides ids', async () => {
    buildScene();
    const { file } = await buildAssemblyFromStore(null);
    await openStudioFile(file);
    await openStudioFile(file);
    const st = useDesignStore.getState();
    expect(new Set(st.parts.map((p) => p.id)).size).toBe(st.parts.length);
    expect(new Set(st.mates.map((m) => m.id)).size).toBe(st.mates.length);
    expect(st.mates).toHaveLength(9);
  });
});

describe('3D Studio files: part (.alupart)', () => {
  beforeEach(resetStore);

  it('save → open inserts an equal part with a fresh id and its feature history', async () => {
    const { shaft } = buildScene();
    const file = await buildPartFromStore(shaft);
    const parsed = parseStudioFile(stringifyStudioFile(file)) as StudioPartFile;
    const res = await openStudioFile(parsed);
    expect(res.kind).toBe('part');

    const st = useDesignStore.getState();
    const inserted = st.parts.find((p) => p.id === st.selectedId)!;
    expect(inserted.id).not.toBe(shaft);
    expect(inserted.subAssemblyId).toBeNull();
    const { id: _i, partDoc: docNew, subAssemblyId: _s, ...restNew } = inserted;
    const { id: _j, partDoc: docOld, subAssemblyId: _t, ...restOld } = file.part;
    expect(restNew).toEqual(restOld);
    expect(docNew.features).toHaveLength(1);
    expect(docNew.linkedPartId).toBe(inserted.id);
    expect(docOld.linkedPartId).toBe(shaft);
  });

  it('carries the embedded mesh of an imported part', async () => {
    const { mesh, geom } = buildScene();
    const part = useDesignStore.getState().parts.find((p) => p.id === mesh)!;
    const file = buildPartFile(part, liveGeometryLookup);
    resetStore();
    await openStudioFile(parseStudioFile(stringifyStudioFile(file)));
    const inserted = useDesignStore.getState().parts[0];
    const g = liveGeometryLookup(inserted)!;
    expect(Array.from(g.getIndex()!.array)).toEqual(Array.from(geom.getIndex()!.array));
  });
});

describe('3D Studio files: validation', () => {
  it('rejects non-JSON, foreign JSON and newer versions with typed errors', () => {
    const code = (text: string) => {
      try {
        parseStudioFile(text);
        return 'ok';
      } catch (e) {
        return (e as StudioFileError).code;
      }
    };
    expect(code('{not json')).toBe('not-json');
    expect(code('{"hello":1}')).toBe('wrong-format');
    expect(code(JSON.stringify({ format: 'alucad-studio-3d', version: STUDIO_FILE_VERSION + 1, kind: 'part' }))).toBe('newer-version');
    expect(code(JSON.stringify({ format: 'alucad-studio-3d', version: 1, kind: 'project', scene: { parts: 3 } }))).toBe('corrupt');
  });

  it('drops mates that point at parts missing from the file', () => {
    const text = JSON.stringify({
      format: 'alucad-studio-3d',
      version: 1,
      kind: 'assembly',
      name: 'A',
      root: { name: 'A' },
      parts: [{ id: 'p1', kind: 'box', position: { x: 0, y: 0, z: 0 } }],
      subAssemblies: [],
      mates: [mate('m', 'p1', 'ghost')],
      weldBeads: [],
      geometries: {},
    });
    const f = parseStudioFile(text) as StudioAssemblyFile;
    expect(f.mates).toHaveLength(0);
  });
});
