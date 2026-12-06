/**
 * Weld Studio as a part studio for the weldment, and sub-assemblies opened on their own.
 *
 * - A post-weld extrude cut (Part Studio engine) crossing the seam removes material from both
 *   members, and the result shows on each member in the 3D studio.
 * - Welds are not listed in the main feature tree (only in Weld Studio).
 * - Opening a sub-assembly isolates its parts; edits made there write back to the assembly.
 * Heuristic Tier — CSG regeneration of the Part Studio engine (src/cad/part/features.ts).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { useDesignStore, customCADGeometries, type DesignPart } from '../design-studio/designStore';
import { ORIGIN_PLANES, type PartDoc, type SketchFeature, type ExtrudeFeature } from '../cad/part/features';
import { emptySketch } from '../cad/part/sketch';
import { addRoundedRect } from '../cad/part/sketchHelpers';
import { machinedMemberGeometry, meshVolume, weldmentDoc, weldmentScene, postWeldFeatures } from '../design-studio/weldments/weldmentFeatures';
import { outOfScope, partsInScope } from '../design-studio/subAssemblyScope';
import { buildProjectFromStore, applyProjectFile } from '../design-studio/fileio/studioFileActions';
import { parseStudioFile, stringifyStudioFile, type StudioProjectFile } from '../design-studio/fileio/studioFile';
import * as fs from 'node:fs';
import * as path from 'node:path';

const s = () => useDesignStore.getState();

function reset() {
  customCADGeometries.clear();
  useDesignStore.setState({
    parts: [], subAssemblies: [], mates: [], weldBeads: [], selectedId: null, selectedWeldId: null,
    activeWeldmentId: null, editingWeldmentId: null, weldPick: null, weldPickNotice: null,
    isWeldStudioOpen: false, openSubAssemblyId: null,
  });
}

function box(name: string, w: number, h: number, d: number, pos: { x: number; y: number; z: number }): string {
  const id = s().addPart('box');
  s().updatePart(id, { name, params: { width: w, height: h, depth: d }, position: pos, rotation: { x: 0, y: 0, z: 0 } });
  return id;
}
const part = (id: string) => s().parts.find((p) => p.id === id) as DesignPart;
/** member volume in mm³ (machined mesh is in scene cm) */
const machinedVolume = (id: string) => {
  const st = s();
  const g = machinedMemberGeometry(st.parts, st.subAssemblies, st.weldBeads, part(id));
  return g ? meshVolume(g) * 1000 : null;
};

/** Slot 40 × 20 (x × z) centred at x (weldment frame), cut through ±50 mm about the XZ plane. */
function slotCut(x: number): PartDoc['features'] {
  const sketch: SketchFeature = {
    id: 'sk1', type: 'sketch', name: 'Sketch1', plane: ORIGIN_PLANES.XZ, planeLabel: 'Top', visible: true,
    sketch: addRoundedRect(emptySketch('s1', 'Sketch1'), { x, y: 0 }, 40, 20, 0),
  };
  const cut: ExtrudeFeature = { id: 'cut1', type: 'extrude', name: 'Cut-Extrude1', sketchId: 'sk1', regionKeys: [], distance: 100, direction: 'symmetric', operation: 'cut' };
  return [sketch, cut];
}

describe('Post-weld machining in Weld Studio', () => {
  beforeEach(reset);

  it('an extrude cut across the seam removes material from both members', () => {
    // two 100 × 10 × 100 plates edge to edge; weldment frame = first member (centred at x = -50)
    const a = box('Plate A', 100, 10, 100, { x: -50, y: 0, z: 0 });
    const b = box('Plate B', 100, 10, 100, { x: 50, y: 0, z: 0 });
    const wid = s().createWeldment('W1', [a, b]);
    expect(machinedVolume(a)).toBeNull(); // nothing to machine yet

    // the Part Studio document of the weldment: one solid per member, then the features
    const st = s();
    const scene = weldmentScene(st.parts, st.subAssemblies, st.weldBeads, wid)!;
    const doc = weldmentDoc(scene, st.parts);
    expect(doc.features.filter((f) => f.type === 'importedSolid')).toHaveLength(2);

    // slot centred on the seam (x = +50 in the weldment frame)
    s().setWeldmentDoc(wid, { ...doc, features: [...doc.features, ...slotCut(50)] });
    const stored = s().subAssemblies.find((x) => x.id === wid)!.weldmentDoc!;
    expect(stored.features.some((f) => f.type === 'importedSolid')).toBe(false); // solids rebuilt on open
    expect(postWeldFeatures(stored).map((f) => f.type)).toEqual(['sketch', 'extrude']);

    const full = 100 * 10 * 100;
    const removedEach = 20 * 20 * 10; // half of the 40 mm slot in each plate
    expect(machinedVolume(a)!).toBeCloseTo(full - removedEach, -1);
    expect(machinedVolume(b)!).toBeCloseTo(full - removedEach, -1);
  });

  it('post-weld features survive save → open', async () => {
    const a = box('Plate A', 100, 10, 100, { x: -50, y: 0, z: 0 });
    const b = box('Plate B', 100, 10, 100, { x: 50, y: 0, z: 0 });
    const wid = s().createWeldment('W1', [a, b]);
    s().setWeldmentDoc(wid, { name: 'W1', features: slotCut(50) });
    const text = stringifyStudioFile(await buildProjectFromStore());
    reset();
    await applyProjectFile(parseStudioFile(text) as StudioProjectFile);
    expect(postWeldFeatures(s().subAssemblies[0].weldmentDoc).length).toBe(2);
    expect(machinedVolume(s().parts[0].id)!).toBeLessThan(100 * 10 * 100 - 1000);
  });
});

describe('Main feature tree', () => {
  it('does not list weld beads — welds live in Weld Studio only', () => {
    const src = fs.readFileSync(path.join(__dirname, '../design-studio/AssemblyFeatureTree.tsx'), 'utf8');
    // the tree no longer renders the bead list (weldBeads.map) nor the WELDS section title
    expect(src).not.toMatch(/weldBeads\.map\(/);
    expect(src).not.toMatch(/'WELDS \(KAYNAKLAR/);
  });
});

describe('Opening a sub-assembly on its own', () => {
  beforeEach(reset);

  it('isolates its parts and writes edits back to the assembly', () => {
    const a = box('Frame A', 40, 40, 40, { x: 0, y: 20, z: 0 });
    const b = box('Frame B', 40, 40, 40, { x: 60, y: 20, z: 0 });
    const loose = box('Loose', 40, 40, 40, { x: 200, y: 20, z: 0 });
    const sub = s().addSubAssembly('Frame');
    const nested = s().addSubAssembly('Bracket set', sub);
    s().updatePart(a, { subAssemblyId: sub });
    s().updatePart(b, { subAssemblyId: nested });

    s().openSubAssembly(sub);
    expect(s().openSubAssemblyId).toBe(sub);
    expect(partsInScope(s()).map((p) => p.id).sort()).toEqual([a, b].sort()); // nested sub-assembly included
    expect(outOfScope(s(), part(loose))).toBe(true);

    // edit inside the opened sub-assembly
    s().select(a);
    s().updateSelectedParams({ width: 55 });
    s().updateSelectedTransform({ position: { x: 5 } });
    s().closeSubAssembly();

    expect(s().openSubAssemblyId).toBeNull();
    expect(outOfScope(s(), part(loose))).toBe(false);
    expect(part(a).params.width).toBe(55);
    expect(part(a).position.x).toBe(5);
  });

  it('a weldment opens in Weld Studio, isolated to its members', () => {
    const a = box('A', 40, 10, 40, { x: 0, y: 0, z: 0 });
    const other = box('Other', 40, 10, 40, { x: 200, y: 0, z: 0 });
    const wid = s().createWeldment('W', [a]);
    s().openSubAssembly(wid);
    expect(s().isWeldStudioOpen).toBe(true);
    expect(s().editingWeldmentId).toBe(wid);
    expect(outOfScope(s(), part(other))).toBe(true);
    expect(outOfScope(s(), part(a))).toBe(false);
  });
});
