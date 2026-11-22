'use client';

/**
 * 🌉 PART DOC BRIDGE
 * Connects AluCAD DesignStudio assembly parts with Part Studio.
 * Allows any part in the assembly (whether created via Part Studio, primitive,
 * or complex 3D imported/assembly/sheet metal solid) to be opened and edited as an
 * authentic solid body with full parametric sketch & solid modeling in Part Studio.
 */

import * as THREE from 'three';
import {
  type PartDoc,
  type SketchFeature,
  type ExtrudeFeature,
  type ImportedSolidFeature,
  ORIGIN_PLANES,
  featureId,
} from './features';
import { type Sketch, emptySketch, skId } from './sketch';
import { usePartStore } from './partStore';
import { useDesignStore, customCADGeometries, type DesignPart } from '@/design-studio/designStore';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import { buildSheetMetal3DGeometry } from '@/design-studio/sheetMetalEngine';
import { loadCADGeometry } from '@/design-studio/cadGeometryStorage';

/**
 * Ensures a DesignPart has a valid PartDoc. If part already has a saved PartDoc,
 * returns it. Otherwise, synthesizes an initial parametric sketch + extrude feature
 * for basic primitives, or an empty feature set for assembly/CAD solids.
 */
export function createOrGetPartDoc(part: DesignPart): PartDoc {
  if (part.partDoc && Array.isArray(part.partDoc.features) && part.partDoc.features.length > 0) {
    try {
      return JSON.parse(JSON.stringify(part.partDoc));
    } catch {
      // fallback
    }
  }

  // If part has custom geometry, imported CAD model, or sheet metal spec,
  // do NOT synthesize a generic box; return clean doc without fake features.
  const hasCustom3D =
    part.kind === 'imported-model' ||
    !!part.params?.sheetMetalSpec ||
    !!part.customGeometry ||
    customCADGeometries.has(part.id);

  if (hasCustom3D) {
    return {
      name: part.name || 'Part',
      features: [],
    };
  }

  const p = part.params || {};
  const width = Number(p.width) || 50;
  // cylinders are stored as { diameter, length } (designStore addPart): read those first so the
  // synthesised history matches the part instead of falling back to 30 mm / Ø40
  const height = Number(p.height) || Number(p.length) || Number(p.extrudeDepth) || 30;
  const depth = Number(p.depth) || 40;
  const radius = Number(p.radius) || Number(p.diameter) / 2 || Math.min(width, depth) / 2 || 20;

  const doc: PartDoc = {
    name: part.name || 'Part',
    features: [],
  };

  if (part.kind === 'cylinder') {
    // Top Plane (XZ) circle sketch + extrude
    const sId = skId('sk');
    const sketch: Sketch = emptySketch(sId, 'Sketch 1');
    const cId = skId('c');
    sketch.points[cId] = { id: cId, x: 0, y: 0, fixed: true };
    const entId = skId('circ');
    sketch.entities.push({
      id: entId,
      type: 'circle',
      c: cId,
      r: radius,
    });
    sketch.constraints.push({
      id: skId('cn'),
      type: 'diameter',
      entity: entId,
      value: radius * 2,
    });
    const skFeature: SketchFeature = {
      id: featureId('sk'),
      type: 'sketch',
      name: 'Sketch 1',
      plane: ORIGIN_PLANES.XZ,
      planeLabel: ORIGIN_PLANES.XZ.label.en,
      sketch,
      visible: false,
    };
    const exFeature: ExtrudeFeature = {
      id: featureId('ex'),
      type: 'extrude',
      name: 'Extrude 1',
      sketchId: skFeature.id,
      regionKeys: [],
      distance: height,
      direction: 'normal',
      operation: 'new',
    };
    doc.features.push(skFeature, exFeature);
  } else if (part.outer && part.outer.length >= 3) {
    // Polygon sketch on Top plane (XZ)
    const sId = skId('sk');
    const sketch: Sketch = emptySketch(sId, 'Sketch 1');
    const ptIds: string[] = [];
    part.outer.forEach((pt) => {
      const id = skId('pt');
      sketch.points[id] = { id, x: pt.x, y: pt.y };
      ptIds.push(id);
    });
    for (let i = 0; i < ptIds.length; i++) {
      const nextIdx = (i + 1) % ptIds.length;
      sketch.entities.push({
        id: skId('ln'),
        type: 'line',
        p1: ptIds[i],
        p2: ptIds[nextIdx],
      });
    }
    const skFeature: SketchFeature = {
      id: featureId('sk'),
      type: 'sketch',
      name: 'Sketch 1',
      plane: ORIGIN_PLANES.XZ,
      planeLabel: ORIGIN_PLANES.XZ.label.en,
      sketch,
      visible: false,
    };
    const exFeature: ExtrudeFeature = {
      id: featureId('ex'),
      type: 'extrude',
      name: 'Extrude 1',
      sketchId: skFeature.id,
      regionKeys: [],
      distance: height,
      direction: 'normal',
      operation: 'new',
    };
    doc.features.push(skFeature, exFeature);
  } else if (part.kind === 'box') {
    // Centered rectangle sketch on Top plane (XZ) + extrude
    const sId = skId('sk');
    const sketch: Sketch = emptySketch(sId, 'Sketch 1');
    const hw = Math.round((width / 2) * 10) / 10;
    const hd = Math.round((depth / 2) * 10) / 10;
    const p1 = skId('pt'), p2 = skId('pt'), p3 = skId('pt'), p4 = skId('pt');
    sketch.points[p1] = { id: p1, x: -hw, y: -hd };
    sketch.points[p2] = { id: p2, x: hw, y: -hd };
    sketch.points[p3] = { id: p3, x: hw, y: hd };
    sketch.points[p4] = { id: p4, x: -hw, y: hd };
    const l1 = skId('ln'), l2 = skId('ln'), l3 = skId('ln'), l4 = skId('ln');
    sketch.entities.push(
      { id: l1, type: 'line', p1, p2 },
      { id: l2, type: 'line', p1: p2, p2: p3 },
      { id: l3, type: 'line', p1: p3, p2: p4 },
      { id: l4, type: 'line', p1: p4, p2: p1 },
    );
    sketch.constraints.push(
      { id: skId('cn'), type: 'horizontal', line: l1 },
      { id: skId('cn'), type: 'vertical', line: l2 },
      { id: skId('cn'), type: 'horizontal', line: l3 },
      { id: skId('cn'), type: 'vertical', line: l4 },
      { id: skId('cn'), type: 'length', line: l1, value: width },
      { id: skId('cn'), type: 'length', line: l2, value: depth },
    );
    const skFeature: SketchFeature = {
      id: featureId('sk'),
      type: 'sketch',
      name: 'Sketch 1',
      plane: ORIGIN_PLANES.XZ,
      planeLabel: ORIGIN_PLANES.XZ.label.en,
      sketch,
      visible: false,
    };
    const exFeature: ExtrudeFeature = {
      id: featureId('ex'),
      type: 'extrude',
      name: 'Extrude 1',
      sketchId: skFeature.id,
      regionKeys: [],
      distance: height,
      direction: 'normal',
      operation: 'new',
    };
    doc.features.push(skFeature, exFeature);
  }

  return doc;
}

/**
 * Opens a given assembly part directly inside Part Studio.
 * Preserves the actual 3D geometry of assembly parts, sheet metal parts,
 * and imported models so the exact model from the assembly is displayed as an
 * authentic, editable Solid Body in Part Studio.
 */
/**
 * Prepares and normalizes geometry for Part Studio:
 * 1. Scales from assembly units (cm) to Part Studio units (mm) if needed.
 * 2. Centers the solid at local (0, 0, 0) so the origin planes (Front, Top, Right)
 *    cleanly intersect the part for sketching and feature modeling.
 */
export function prepareStudioGeometry(actualGeom: THREE.BufferGeometry, part: DesignPart): THREE.BufferGeometry {
  const studioGeom = actualGeom.clone();
  studioGeom.computeBoundingBox();
  const bb = studioGeom.boundingBox;
  if (bb) {
    const size = bb.getSize(new THREE.Vector3());
    const maxDim = Math.max(size.x, size.y, size.z);
    const pDim = Math.max(
      Number(part.params?.width) || 0,
      Number(part.params?.height) || 0,
      Number(part.params?.depth) || 0,
      Number(part.params?.diameter) || 0,
      Number(part.params?.length) || 0,
      2 * (Number(part.params?.radius) || 0),
      Number(part.params?.sheetMetalSpec?.length) || 0
    );
    // Assembly space uses cm (mm/10); PartStudio uses mm.
    if (pDim > 0 && maxDim > 0 && pDim / maxDim > 3) {
      studioGeom.scale(10, 10, 10);
    } else if (maxDim > 0 && maxDim < 15 && (!pDim || pDim < 5)) {
      studioGeom.scale(10, 10, 10);
    }
  }

  // Center the geometry around (0,0,0) in Part Studio space so Front/Top/Right planes pass through it
  studioGeom.computeBoundingBox();
  if (studioGeom.boundingBox) {
    const center = new THREE.Vector3();
    studioGeom.boundingBox.getCenter(center);
    studioGeom.translate(-center.x, -center.y, -center.z);
  }

  studioGeom.computeVertexNormals();
  studioGeom.computeBoundingBox();
  studioGeom.computeBoundingSphere();
  return studioGeom;
}

export function resolvePartGeometry(part: DesignPart): THREE.BufferGeometry | null {
  const ds = useDesignStore.getState();
  let actualGeom: THREE.BufferGeometry | null = null;

  if (part.params?.sheetMetalSpec) {
    try {
      actualGeom = buildSheetMetal3DGeometry(part.params.sheetMetalSpec, 0);
    } catch {}
  }
  if (!actualGeom && customCADGeometries.has(part.id)) {
    actualGeom = customCADGeometries.get(part.id) || null;
  }
  if (!actualGeom && part.customGeometry) {
    if ((part.customGeometry as THREE.BufferGeometry).isBufferGeometry) {
      actualGeom = part.customGeometry as THREE.BufferGeometry;
    } else if ((part.customGeometry as any).attributes?.position) {
      actualGeom = part.customGeometry as THREE.BufferGeometry;
    }
  }
  if (!actualGeom && ds.customGeometries && ds.customGeometries[part.id]) {
    actualGeom = ds.customGeometries[part.id];
  }
  if (!actualGeom) {
    try {
      actualGeom = createCustomGeometry(part, false, part.holes || [], part.cuts || []);
    } catch {}
  }
  return actualGeom;
}

export function openPartInPartStudio(
  partOrId: DesignPart | string,
  opts?: {
    featureId?: string;
    featureSubtype?: 'sketch' | 'feature';
  }
): PartDoc | null {
  const ds = useDesignStore.getState();
  const part = typeof partOrId === 'string'
    ? ds.parts.find((p) => p.id === partOrId)
    : partOrId;

  if (!part) return null;

  const partStore = usePartStore.getState();
  partStore.setLinkedPartId(part.id);

  // Extract base geometry
  const actualGeom = resolvePartGeometry(part);
  let studioGeom: THREE.BufferGeometry | null = null;
  if (actualGeom) {
    studioGeom = prepareStudioGeometry(actualGeom, part);
    partStore.setBaseGeometry(studioGeom);
  } else {
    // Attempt asynchronous load from IndexedDB for imported CAD / STEP models
    loadCADGeometry(part.id).then((loaded) => {
      if (loaded) {
        customCADGeometries.set(part.id, loaded);
        const prepared = prepareStudioGeometry(loaded, part);
        usePartStore.getState().setBaseGeometry(prepared);
        usePartStore.getState().requestView('fit');
      }
    }).catch(() => {});
  }

  // 1. If part has pre-existing feature history:
  if (part.partDoc && Array.isArray(part.partDoc.features) && part.partDoc.features.length > 0) {
    let partDoc: PartDoc;
    try {
      partDoc = JSON.parse(JSON.stringify(part.partDoc));
    } catch {
      partDoc = part.partDoc;
    }

    const hasImportedSolid = partDoc.features.some((f) => f.type === 'importedSolid');
    // A history that builds its own body (sketch + extrude/revolve… "new", or sheet metal) must not
    // get the stored mesh prepended as a second body: that doubled the volume and, because the mesh
    // is re-centred while the features build from the floor, showed two offset solids.
    const buildsOwnBody = partDoc.features.some(
      (f) => f.type === 'sheetMetal' || ((f.type === 'extrude' || f.type === 'revolve' || f.type === 'loft' || f.type === 'sweep') && (f as { operation?: string }).operation === 'new'),
    );
    if (!hasImportedSolid && !buildsOwnBody && studioGeom) {
      const solidFeat: ImportedSolidFeature = {
        id: featureId('solid'),
        type: 'importedSolid',
        name: `${part.name || 'Solid'} (Katı Gövde)`,
        partId: part.id,
      };
      partDoc.features.unshift(solidFeat);
    }
    partDoc.linkedPartId = part.id;
    partStore.setDoc(partDoc);
    partStore.setLinkedPartId(part.id);

    if (opts?.featureId) {
      if (opts.featureSubtype === 'sketch') {
        partStore.editSketch(opts.featureId);
      } else {
        partStore.editFeature(opts.featureId);
      }
    } else if (opts?.featureSubtype === 'sketch') {
      const lastSketch = partDoc.features.filter((f) => f.type === 'sketch').pop();
      if (lastSketch) partStore.editSketch(lastSketch.id);
    } else if (opts?.featureSubtype === 'feature') {
      const lastSolid = partDoc.features.filter((f) => f.type !== 'sketch').pop();
      if (lastSolid) partStore.editFeature(lastSolid.id);
    }

    partStore.requestView('fit');
    ds.setPartStudioOpen(true);
    ds.setWeldStudioOpen(false);
    return partDoc;
  }

  // 2. Otherwise create a clean PartDoc with an importedSolid feature
  const features: (SketchFeature | ExtrudeFeature | ImportedSolidFeature)[] = [];
  const solidFeat: ImportedSolidFeature = {
    id: featureId('solid'),
    type: 'importedSolid',
    name: `${part.name || 'Solid'} (Katı Gövde)`,
    partId: part.id,
  };
  features.push(solidFeat);

  const cleanDoc: PartDoc = {
    name: part.name || 'Part',
    features,
    linkedPartId: part.id,
  };
  partStore.setDoc(cleanDoc);
  partStore.setLinkedPartId(part.id);
  partStore.requestView('fit');

  ds.setPartStudioOpen(true);
  ds.setWeldStudioOpen(false);
  return cleanDoc;
}
