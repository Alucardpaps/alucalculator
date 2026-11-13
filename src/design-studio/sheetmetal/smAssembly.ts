/**
 * Bridge between the direct sheet metal workspace and the assembly: folded part geometry in scene
 * units, insert / update of the sheet part, solids that can be converted, and the hand-off to the
 * Part Studio for cuts and holes (its own sketch / cut / hole tools).
 */
import * as THREE from 'three';
import { customCADGeometries, useDesignStore, type DesignPart } from '../designStore';
import { saveCADGeometry } from '../cadGeometryStorage';
import { openPartInPartStudio } from '@/cad/part/partDocBridge';
import { usePartStore } from '@/cad/part/partStore';
import { selectRegions, type PartDoc, type SketchFeature } from '@/cad/part/features';
import { mergeVertices, toCreasedNormals } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { buildFoldedMesh } from './foldMesh';
import { regenerate, type SmModel } from './model';
import { studioAnchor, syncDocCuts, withoutDocCuts } from './partDocCuts';
import type { SolidSource } from './convert';

function meshGeometry(model: SmModel, scale: number, anchor: THREE.Vector3, smooth: boolean): THREE.BufferGeometry {
  const res = regenerate(model);
  const m = buildFoldedMesh(model, res);
  const pos = new Float32Array(m.positions.length);
  for (let i = 0; i < pos.length; i += 3) {
    pos[i] = (m.positions[i] - anchor.x) * scale; pos[i + 1] = (m.positions[i + 1] - anchor.y) * scale; pos[i + 2] = (m.positions[i + 2] - anchor.z) * scale;
  }
  const raw = new THREE.BufferGeometry();
  raw.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  // watertight indexed solid (the Part Studio's CSG needs a closed manifold base); display copy gets creased normals
  const welded = mergeVertices(raw, 1e-4 * scale);
  const g = smooth ? toCreasedNormals(welded, Math.PI / 4) : welded;
  if (!smooth) g.computeVertexNormals();
  g.computeBoundingBox();
  g.computeBoundingSphere();
  return g;
}

/** Folded part in assembly units (cm), centred on the studio anchor so a Part Studio round trip does not shift it. */
export const sceneGeometry = (model: SmModel): THREE.BufferGeometry => meshGeometry(model, 0.1, studioAnchor(model), true);
/** The same part in Part Studio units (mm) without the Part Studio cuts, as the base solid there. */
export const studioBaseGeometry = (model: SmModel): THREE.BufferGeometry => meshGeometry(withoutDocCuts(model), 1, studioAnchor(model), false);

export const sheetModelOf = (p: DesignPart | undefined | null): SmModel | null => (p?.params as { sheetMetalModel?: SmModel } | undefined)?.sheetMetalModel ?? null;

export function listSheetParts(): DesignPart[] { return useDesignStore.getState().parts.filter((p) => !!sheetModelOf(p)); }

/** Writes the model to the assembly (new part or update); returns the part id. */
export async function insertOrUpdateSheetPart(model: SmModel, editingPartId: string | null, opts: { at?: { x: number; y: number; z: number }; rotation?: { x: number; y: number; z: number } } = {}): Promise<string> {
  const geom = sceneGeometry(model);
  geom.computeBoundingBox();
  const bb = geom.boundingBox!.getSize(new THREE.Vector3());
  const dims = { width: Math.round(bb.x * 100) / 10, height: Math.round(bb.y * 100) / 10, depth: Math.round(bb.z * 100) / 10 };
  const ds = useDesignStore.getState();
  const existing = editingPartId ? ds.parts.find((p) => p.id === editingPartId) : undefined;
  if (existing) {
    customCADGeometries.set(existing.id, geom);
    await saveCADGeometry(existing.id, geom).catch(() => {});
    ds.updatePart(existing.id, { name: model.name, customGeometry: geom, params: { ...existing.params, ...dims, sheetMetalModel: model } } as never);
    useDesignStore.setState((s) => ({ customGeometries: { ...s.customGeometries, [existing.id]: geom } } as never));
    ds.select(existing.id);
    return existing.id;
  }
  const id = ds.importCADModel(model.name, geom, opts.at ?? { x: 0, y: (dims.height || 20) / 2, z: 0 }, '#9aa8b6', dims);
  ds.updatePart(id, { params: { ...dims, sheetMetalModel: model }, ...(opts.rotation ? { rotation: opts.rotation } : {}) } as never);
  return id;
}

/** Prismatic solids of the scene that "Convert to sheet metal" can take. */
export function partToSolidSource(p: DesignPart): { source: SolidSource; note?: string } | null {
  const q = p.params || {};
  if (p.kind === 'box') {
    const w = Number(q.width) || 40, h = Number(q.height) || 40, d = Number(q.depth || q.length) || 20;
    return { source: { kind: 'box', w, d, h } };
  }
  if (p.kind === 'plate') {
    return { source: { kind: 'box', w: Number(q.width) || 80, d: Number(q.depth || q.length) || 40, h: Number(q.height || q.thickness) || 10 } };
  }
  if (p.outer && p.outer.length >= 3 && (p.solidOp === 'extrude' || p.solidOp === undefined)) {
    return { source: { kind: 'prism', contour: p.outer.map((v) => ({ x: v.x, y: v.y })), height: Number(q.length || q.extrudeDepth || q.depth) || 20 } };
  }
  const doc = p.partDoc as PartDoc | undefined;
  const ex = doc?.features.find((f) => f.type === 'extrude' && f.operation === 'new');
  if (doc && ex && ex.type === 'extrude') {
    const sk = doc.features.find((f): f is SketchFeature => f.type === 'sketch' && f.id === ex.sketchId);
    const regions = sk ? selectRegions(sk.sketch, ex.regionKeys) : [];
    if (regions.length === 1 && regions[0].outer.length >= 3) {
      const extra = doc.features.some((f) => f !== ex && f !== sk && f.type !== 'importedSolid');
      return { source: { kind: 'prism', contour: regions[0].outer.map((v) => ({ x: v.x, y: v.y })), height: ex.distance }, note: extra ? 'Only the base extrusion is converted.' : undefined };
    }
  }
  return null;
}

export const convertibleParts = (): Array<{ part: DesignPart; source: SolidSource; note?: string }> =>
  useDesignStore.getState().parts.filter((p) => !sheetModelOf(p)).flatMap((part) => { const c = partToSolidSource(part); return c ? [{ part, ...c }] : []; });

/**
 * Opens the sheet part in the Part Studio: its folded solid (without the Part Studio cuts) is the
 * base solid; sketch on any face, then Cut or Hole with the Part Studio's own tools. When the part
 * is sent back and the sheet workspace is opened again, syncDocCuts brings the cuts into the flat pattern.
 */
export function openSheetPartInPartStudio(partId: string, opts?: { featureId?: string; featureSubtype?: 'sketch' | 'feature' }): void {
  const part = useDesignStore.getState().parts.find((p) => p.id === partId);
  const model = sheetModelOf(part);
  if (!part || !model) return;
  openPartInPartStudio(partId, opts);
  const base = studioBaseGeometry(model);
  usePartStore.getState().setBaseGeometry(base);
  usePartStore.getState().requestView('fit');
}

/** Applies the Part Studio document of the part to the model (cuts / holes / patterns). */
export function modelWithPartDocCuts(model: SmModel, part: DesignPart | undefined | null): SmModel {
  const doc = (part?.partDoc as PartDoc | undefined) ?? null;
  return syncDocCuts(model, doc);
}
