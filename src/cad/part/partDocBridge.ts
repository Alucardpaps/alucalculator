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
  const height = Number(p.height) || Number(p.extrudeDepth) || 30;
  const depth = Number(p.depth) || 40;
  const radius = Number(p.radius) || Math.min(width, depth) / 2 || 20;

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
      name: 'Boss-Extrude 1',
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
      name: 'Boss-Extrude 1',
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
      name: 'Boss-Extrude 1',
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

  // 1. If part has a pre-existing parametric feature history, use it directly
  if (part.partDoc && Array.isArray(part.partDoc.features) && part.partDoc.features.length > 0) {
    let partDoc: PartDoc;
    try {
      partDoc = JSON.parse(JSON.stringify(part.partDoc));
    } catch {
      partDoc = part.partDoc;
    }

    partStore.setDoc(partDoc);
    partStore.setBaseGeometry(null);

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

    ds.setPartStudioOpen(true);
    ds.setWeldStudioOpen(false);
    return partDoc;
  }

  // 2. Otherwise, extract the ACTUAL 3D assembly geometry of this part
  let actualGeom: THREE.BufferGeometry | null = null;

  if (part.params?.sheetMetalSpec) {
    try {
      actualGeom = buildSheetMetal3DGeometry(part.params.sheetMetalSpec, 0);
    } catch (err) {
      console.warn('Failed to build sheet metal geometry for part:', err);
    }
  }

  if (!actualGeom && customCADGeometries.has(part.id)) {
    actualGeom = customCADGeometries.get(part.id) || null;
  }

  if (!actualGeom && part.customGeometry) {
    if ((part.customGeometry as THREE.BufferGeometry).isBufferGeometry) {
      actualGeom = part.customGeometry as THREE.BufferGeometry;
    } else if (part.customGeometry.attributes?.position) {
      actualGeom = part.customGeometry as THREE.BufferGeometry;
    }
  }

  if (!actualGeom && ds.customGeometries && ds.customGeometries[part.id]) {
    actualGeom = ds.customGeometries[part.id];
  }

  if (!actualGeom) {
    try {
      actualGeom = createCustomGeometry(part, false, part.holes || [], part.cuts || []);
    } catch (err) {
      console.warn('Failed to create custom geometry for assembly part:', err);
    }
  }

  if (actualGeom) {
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
        Number(part.params?.sheetMetalSpec?.length) || 0
      );
      // Assembly space uses cm (mm/10); PartStudio uses mm.
      // If maxDim is ~10x smaller than nominal dimensions or typical scale, scale by 10.
      if (pDim > 0 && maxDim > 0 && pDim / maxDim > 3) {
        studioGeom.scale(10, 10, 10);
      } else if (maxDim > 0 && maxDim < 15 && (!pDim || pDim < 5)) {
        studioGeom.scale(10, 10, 10);
      }
    }
    studioGeom.computeVertexNormals();
    studioGeom.computeBoundingBox();
    studioGeom.computeBoundingSphere();
    partStore.setBaseGeometry(studioGeom);
  } else {
    partStore.setBaseGeometry(null);
  }

  const features: (SketchFeature | ExtrudeFeature | ImportedSolidFeature)[] = [];
  if (actualGeom) {
    const solidFeat: ImportedSolidFeature = {
      id: featureId('solid'),
      type: 'importedSolid',
      name: `${part.name || 'Solid'} (Katı Gövde)`,
    };
    features.push(solidFeat);
  }

  const cleanDoc: PartDoc = {
    name: part.name || 'Part',
    features,
  };
  partStore.setDoc(cleanDoc);

  // Open Part Studio in DesignStore
  ds.setPartStudioOpen(true);
  ds.setWeldStudioOpen(false);

  return cleanDoc;
}
