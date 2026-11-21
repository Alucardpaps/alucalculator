/**
 * Test models for the technical-drawing pipeline, built with the real Part Studio kernel:
 *  (a) machined plate: 120 × 80 × 20 plate, 4 × Ø9 through holes, 60 × 30 × 6 pocket with R4
 *      corners, one vertical edge chamfered C5, the opposite one filleted R8;
 *  (b) DIN 6885 keyway shaft Ø30 × 120 with a 40 mm keyway (8 × 7, t1 = 4);
 *  (c) a small assembly: the plate, the shaft standing in a Ø30 bore block, and the block.
 * Parts are wrapped as the studio does after "Send to assembly" (PartStudioHost): geometry in
 * studio units (mm / 10) plus the `partDoc` feature tree.
 */
import * as THREE from 'three';
import { regenerate, type PartDoc, type Feature, type PlaneFrame } from '@/cad/part/features';
import { buildTemplate } from '@/cad/part/templates';
import type { DesignPart } from '@/design-studio/designStore';

export function machinedPlateDoc(L = 120, W = 80, T = 20): PartDoc {
  const doc: PartDoc = { name: 'Machined plate', features: [] };
  doc.features = buildTemplate(doc, 'holePlate', { L, W, T, hd: 9, e: 12 })!;
  const top: PlaneFrame = { origin: [0, T, 0], normal: [0, 1, 0], xDir: [1, 0, 0] };
  doc.features.push(...buildTemplate(doc, 'pocket', { w: 60, h: 30, r: 4, depth: 6 }, { plane: top, label: 'Top face', bounds: { x0: -L / 2, y0: -W / 2, x1: L / 2, y1: W / 2 } })!);
  // vertical edges at (±L/2, y, ±W/2): the plate is extruded along +Y from the XZ plane
  doc.features.push({ id: 'ch1', type: 'fillet', name: 'Chamfer 1', kind: 'chamfer', radius: 5, edges: [{ pts: [[L / 2, 0, W / 2], [L / 2, T, W / 2]], closed: false }] } as Feature);
  doc.features.push({ id: 'fl1', type: 'fillet', name: 'Fillet 1', kind: 'fillet', radius: 8, edges: [{ pts: [[-L / 2, 0, -W / 2], [-L / 2, T, -W / 2]], closed: false }] } as Feature);
  return doc;
}

export function keywayShaftDoc(d = 30, L = 120, lk = 40): PartDoc {
  const doc: PartDoc = { name: 'Keyway shaft', features: [] };
  doc.features = buildTemplate(doc, 'keywayShaft', { d, L, lk })!;
  return doc;
}

export function blockWithBoreDoc(): PartDoc {
  const doc: PartDoc = { name: 'Bearing block', features: [] };
  doc.features = buildTemplate(doc, 'box', { L: 60, W: 50, H: 40 })!;
  const top: PlaneFrame = { origin: [0, 40, 0], normal: [0, 1, 0], xDir: [1, 0, 0] };
  doc.features.push({ id: 'hb', type: 'hole', name: 'Bore', holeType: 'simple', standardSize: 'Custom', diameter: 30, depth: 40, isThroughAll: true, direction: 'reverse', plane: top, planeLabel: 'Top face', center: { x: 0, y: 0 } } as Feature);
  return doc;
}

/** Regenerated, merged body in mm. */
export function bodyOf(doc: PartDoc): THREE.BufferGeometry {
  const r = regenerate(doc);
  const errs = Object.entries(r.errors);
  if (errs.length) throw new Error(`regenerate failed: ${JSON.stringify(errs)}`);
  const g = r.bodies[0].geometry.clone();
  g.computeVertexNormals();
  return g;
}

/** Wrap a part document as the studio part it becomes after "Send to assembly". */
export function studioPart(id: string, doc: PartDoc, position = { x: 0, y: 0, z: 0 }, extra: Partial<DesignPart> = {}): DesignPart {
  const mm = bodyOf(doc);
  mm.computeBoundingBox();
  const size = mm.boundingBox!.getSize(new THREE.Vector3());
  const scene = mm.clone().scale(0.1, 0.1, 0.1);
  scene.computeBoundingBox();
  return {
    id,
    name: doc.name,
    kind: 'imported-model',
    position,
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#9aa8b6',
    visible: true,
    params: { width: size.x, height: size.y, depth: size.z },
    customGeometry: scene,
    partDoc: doc,
    ...extra,
  } as unknown as DesignPart;
}

export function smallAssembly(): DesignPart[] {
  return [
    studioPart('plate', machinedPlateDoc(), { x: 0, y: 0, z: 0 }),
    // block on the plate (the drawing reads positions in mm)
    studioPart('block', blockWithBoreDoc(), { x: 0, y: 20, z: 0 }),
    // shaft standing in the bore: shaft axis is Z in its own doc → rotate −90° about X to stand up
    studioPart('shaft', keywayShaftDoc(), { x: 0, y: 20, z: 0 }, { rotation: { x: -90, y: 0, z: 0 } } as Partial<DesignPart>),
  ];
}
