/**
 * Face-picked welds and weldment sub-assemblies.
 *
 * - The bead runs along the line where the two picked faces meet (T-joint, lap joint, butt seam),
 *   and nothing is placed when the faces do not meet.
 * - A weldment is a sub-assembly: members are mated inside Weld Studio, act as one rigid body
 *   outside it, and membership / welds / rigid locks survive save → open.
 * Cites: ISO 2553:2019 (joint and weld symbols), EN 1993-1-8:2005 §4.5.2 (throat a), ISO 5817:2023.
 * Heuristic Tier for the contact-line algorithm (src/design-studio/weldments/weldJoint.ts).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { useDesignStore, customCADGeometries, type DesignPart } from '../design-studio/designStore';
import type { PlanarFaceFeature, MateConstraint } from '../design-studio/assembly/mateTypes';
import { liveJoint } from '../design-studio/weldments/weldJoint';
import { WELDMENT_RIGID_NAME } from '../design-studio/weldments/weldmentAssembly';
import { buildProjectFromStore, applyProjectFile } from '../design-studio/fileio/studioFileActions';
import { parseStudioFile, stringifyStudioFile, type StudioProjectFile } from '../design-studio/fileio/studioFile';

const s = () => useDesignStore.getState();

function reset() {
  customCADGeometries.clear();
  useDesignStore.setState({
    parts: [], subAssemblies: [], mates: [], weldBeads: [], selectedId: null, selectedWeldId: null,
    activeWeldmentId: null, editingWeldmentId: null, weldPick: null, weldPickNotice: null, isWeldStudioOpen: false,
  });
}

/** Box member: width X, height Y, depth Z (mm), centred on `pos`. */
function box(name: string, w: number, h: number, d: number, pos: { x: number; y: number; z: number }): string {
  const id = s().addPart('box');
  s().updatePart(id, { name, params: { width: w, height: h, depth: d }, position: pos, rotation: { x: 0, y: 0, z: 0 } });
  return id;
}

const face = (id: string, origin: { x: number; y: number; z: number }, normal: { x: number; y: number; z: number }): PlanarFaceFeature => ({
  kind: 'planar-face', id, name: id, origin, normal, frame: 'local',
});
const part = (id: string) => s().parts.find((p) => p.id === id) as DesignPart;
const bead = (id: string) => s().weldBeads.find((w) => w.id === id)!;
const near = (a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }, tol = 0.6) =>
  Math.abs(a.x - b.x) <= tol && Math.abs(a.y - b.y) <= tol && Math.abs(a.z - b.z) <= tol;

describe('Weld between two picked faces', () => {
  beforeEach(reset);

  it('T-joint: fillet along the column foot on the plate top', () => {
    const plate = box('Plate', 200, 10, 100, { x: 0, y: 0, z: 0 });           // top at y = 5
    const col = box('Column', 20, 80, 40, { x: 0, y: 45, z: 0 });            // stands on the plate
    s().createWeldment('W1', [plate, col]);
    const r = s().addWeldBetweenFaces(plate, face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 }), col, face('side+x', { x: 10, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = bead(r.id);
    expect(b.type).toBe('fillet');
    expect(b.joint?.config).toBe('tee');
    expect(b.lengthMm).toBeCloseTo(40, 0);
    const j = liveJoint(b.joint!, part(plate), part(col));
    const ends = [j.start, j.end].sort((p, q) => p.z - q.z);
    expect(near(ends[0], { x: 10, y: 5, z: -20 })).toBe(true);
    expect(near(ends[1], { x: 10, y: 5, z: 20 })).toBe(true);
    // legs point into the open corner: along the plate (+x) and up the column (+y)
    expect(j.legA.x).toBeCloseTo(1, 3);
    expect(j.legB.y).toBeCloseTo(1, 3);
    expect(j.attached).toBe(true);

    // sliding the column up along its own face plane breaks the joint
    s().updatePart(col, { position: { x: 0, y: 75, z: 0 } });
    expect(liveJoint(b.joint!, part(plate), part(col)).attached).toBe(false);
  });

  it('lap joint: fillet along the end of the upper plate', () => {
    const lower = box('Lower', 200, 10, 100, { x: 0, y: 0, z: 0 });          // top y = 5
    const upper = box('Upper', 100, 10, 100, { x: 50, y: 10, z: 0 });        // x 0..100, y 5..15
    s().createWeldment('W1', [lower, upper]);
    const r = s().addWeldBetweenFaces(lower, face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 }), upper, face('end-x', { x: -50, y: 0, z: 0 }, { x: -1, y: 0, z: 0 }));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = bead(r.id);
    expect(b.type).toBe('fillet');
    expect(b.lengthMm).toBeCloseTo(100, 0);
    const j = liveJoint(b.joint!, part(lower), part(upper));
    const ends = [j.start, j.end].sort((p, q) => p.z - q.z);
    expect(near(ends[0], { x: 0, y: 5, z: -50 })).toBe(true);
    expect(near(ends[1], { x: 0, y: 5, z: 50 })).toBe(true);
    expect(j.legA.x).toBeCloseTo(-1, 3);
  });

  it('butt joint: seam between two plates edge to edge, root gap measured', () => {
    const a = box('A', 100, 10, 100, { x: -50, y: 0, z: 0 });               // x -100..0
    const b2 = box('B', 100, 10, 100, { x: 51, y: 0, z: 0 });               // x 1..101 (1 mm gap)
    s().createWeldment('W1', [a, b2]);
    const top = face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 });
    const r = s().addWeldBetweenFaces(a, top, b2, top);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const b = bead(r.id);
    expect(b.type).toBe('butt');
    expect(b.joint?.config).toBe('butt');
    expect(b.rootOpeningMm).toBeCloseTo(1, 1);
    expect(b.lengthMm).toBeCloseTo(100, 0);
    const j = liveJoint(b.joint!, part(a), part(b2));
    expect(j.start.x).toBeCloseTo(0.5, 1);
    expect(j.start.y).toBeCloseTo(5, 1);
  });

  it('refuses faces that do not meet and places no bead', () => {
    const plate = box('Plate', 200, 10, 100, { x: 0, y: 0, z: 0 });
    const col = box('Column', 20, 80, 40, { x: 0, y: 65, z: 0 });            // floats 20 mm above
    s().createWeldment('W1', [plate, col]);
    const r = s().addWeldBetweenFaces(plate, face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 }), col, face('side', { x: 10, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }));
    expect(r).toEqual({ ok: false, reason: 'no-contact' });
    const r2 = s().addWeldBetweenFaces(plate, face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 }), col, face('top', { x: 0, y: 40, z: 0 }, { x: 0, y: 1, z: 0 }));
    expect(r2).toEqual({ ok: false, reason: 'parallel-apart' });
    expect(s().weldBeads).toHaveLength(0);
  });

  it('only welds members of the active weldment', () => {
    const plate = box('Plate', 200, 10, 100, { x: 0, y: 0, z: 0 });
    const col = box('Column', 20, 80, 40, { x: 0, y: 45, z: 0 });
    const top = face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 });
    const side = face('side', { x: 10, y: 0, z: 0 }, { x: 1, y: 0, z: 0 });
    expect(s().addWeldBetweenFaces(plate, top, col, side)).toEqual({ ok: false, reason: 'no-weldment' });
    s().createWeldment('W1', [plate]);
    expect(s().addWeldBetweenFaces(plate, top, col, side)).toEqual({ ok: false, reason: 'not-member' });
    // the two-click pick flow
    s().addPartsToWeldment(s().activeWeldmentId!, [col]);
    s().startWeldPick('fillet');
    expect(s().pickWeldFace(plate, top)).toBe('pick-second');
    expect(s().pickWeldFace(col, side)).toBe('placed');
    expect(s().weldBeads).toHaveLength(1);
  });
});

describe('Weldment sub-assembly', () => {
  beforeEach(reset);

  it('mates inside a weldment solve while it is edited, then it moves as one rigid body', () => {
    const plate = box('Plate', 200, 10, 100, { x: 0, y: 0, z: 0 });
    const col = box('Column', 20, 80, 40, { x: 30, y: 120, z: 10 });         // loose, above the plate
    const wid = s().createWeldment('W1', [plate, col]);
    expect(s().subAssemblies.find((sa) => sa.id === wid)?.weldment).toBe(true);
    expect(s().mates.filter((m) => m.name === WELDMENT_RIGID_NAME)).toHaveLength(1);

    s().beginWeldmentEdit(wid);
    expect(s().mates.find((m) => m.name === WELDMENT_RIGID_NAME)?.suppressed).toBe(true);
    const mate: MateConstraint = {
      id: 'm1', kind: 'coincident', partAId: plate, partBId: col, active: true,
      featureA: face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 }),
      featureB: face('bottom', { x: 0, y: -40, z: 0 }, { x: 0, y: -1, z: 0 }),
    };
    s().addMate(mate);
    expect(part(col).position.y).toBeCloseTo(45, 3);                        // column foot on the plate top

    // weld it, finish editing → rigid again
    const r = s().addWeldBetweenFaces(plate, face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 }), col, face('side', { x: 10, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }));
    expect(r.ok).toBe(true);
    s().endWeldmentEdit();
    const rigid = s().mates.filter((m) => m.name === WELDMENT_RIGID_NAME);
    expect(rigid).toHaveLength(1);
    expect(rigid[0].suppressed).toBeFalsy();

    // moving the plate carries the column, and the weld stays on the joint
    const colBefore = { ...part(col).position };
    s().select(plate);
    s().updateSelectedTransform({ position: { x: 100 }, rotation: { y: 90 } });
    const c = part(col).position;
    expect(c.y).toBeCloseTo(colBefore.y, 3);
    // 90° about Y through the plate origin: column (30, ·, 10) relative → (10, ·, -30), plus x = 100
    expect(c.x).toBeCloseTo(110, 3);
    expect(c.z).toBeCloseTo(-30, 3);
    s().applyMates();
    expect(part(col).position.x).toBeCloseTo(110, 3);
    const w = s().weldBeads[0];
    expect(liveJoint(w.joint!, part(plate), part(col)).attached).toBe(true);

    // a grounded member anchors the whole weldment: moving another member is refused
    s().updatePart(plate, { grounded: true });
    const pinned = { ...part(col).position };
    s().select(col);
    s().updateSelectedTransform({ position: { x: 500 } });
    expect(part(col).position).toEqual(pinned);
  });

  it('membership, welds and rigid locks survive save → open', async () => {
    const plate = box('Plate', 200, 10, 100, { x: 0, y: 0, z: 0 });
    const col = box('Column', 20, 80, 40, { x: 0, y: 45, z: 0 });
    const wid = s().createWeldment('Frame', [plate, col]);
    const r = s().addWeldBetweenFaces(plate, face('top', { x: 0, y: 5, z: 0 }, { x: 0, y: 1, z: 0 }), col, face('side', { x: 10, y: 0, z: 0 }, { x: 1, y: 0, z: 0 }));
    expect(r.ok).toBe(true);

    const text = stringifyStudioFile(await buildProjectFromStore());
    reset();
    await applyProjectFile(parseStudioFile(text) as StudioProjectFile);

    const sa = s().subAssemblies.find((x) => x.name === 'Frame');
    expect(sa?.weldment).toBe(true);
    expect(sa?.id).toBe(wid);
    expect(s().parts.filter((p) => p.subAssemblyId === sa?.id)).toHaveLength(2);
    expect(s().mates.filter((m) => m.name === WELDMENT_RIGID_NAME)).toHaveLength(1);
    const w = s().weldBeads[0];
    expect(w.joint?.config).toBe('tee');
    expect(w.joint?.faceA.frame).toBe('local');
    expect(liveJoint(w.joint!, part(plate), part(col)).attached).toBe(true);
  });
});
