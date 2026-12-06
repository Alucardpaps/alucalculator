/**
 * Bridge between the interactive viewports and the Render view. A viewport registers a source
 * that returns its live three.js scene + camera; buildRenderScene() snapshots the tagged part
 * meshes into a fresh scene with physically based materials (the live scene is never modified).
 *
 * Tags (userData on meshes):
 *   renderPartId: string              — assembly part (designStore units: mm/10)
 *   renderInstancePartIds: string[]   — InstancedMesh, one part id per instance
 *   renderBody: true                  — Part Studio body (units: mm)
 */

import * as THREE from 'three';
import { partRenderMaterials } from '../materials/buildRenderMaterial';
import { getRenderMaterial, type PartAppearance } from '../materials/renderMaterialLibrary';
import type { SceneStats } from '../realism/qualityPresets';

export interface RenderSourcePart { id: string; name?: string; kind?: string; materialId?: string; appearance?: PartAppearance; color?: string }

export interface RenderSource {
  getScene: () => THREE.Scene | null;
  getCamera: () => THREE.Camera | null;
  /** Lookup for tagged part ids (assembly) — Part Studio returns the one body appearance. */
  getPart: (id: string) => RenderSourcePart | undefined;
  /** Mesh units → mm (assembly 10, Part Studio 1). */
  unitToMm: number;
}

const sources = new Map<string, RenderSource>();

export function registerRenderSource(key: 'assembly' | 'part', src: RenderSource): () => void {
  sources.set(key, src);
  return () => { if (sources.get(key) === src) sources.delete(key); };
}

export function getRenderSource(key: 'assembly' | 'part'): RenderSource | undefined {
  return sources.get(key);
}

export interface BuiltRenderScene {
  scene: THREE.Scene;
  /** Bounding box of the parts (scene units). */
  box: THREE.Box3;
  stats: SceneStats;
  partIds: string[];
  /** Camera copied from the viewport, converted to perspective. */
  camera: THREE.PerspectiveCamera;
}

function triangles(g: THREE.BufferGeometry): number {
  return Math.floor((g.index ? g.index.count : g.getAttribute('position')?.count ?? 0) / 3);
}

/**
 * Perspective camera matching the viewport view. An orthographic view (Part Studio) becomes a
 * 30° perspective camera on the same view axis, far enough back to frame the same height.
 */
export function perspectiveFrom(cam: THREE.Camera, aspect: number, target: THREE.Vector3, box: THREE.Box3): THREE.PerspectiveCamera {
  const out = new THREE.PerspectiveCamera(35, aspect, 0.01, 1e6);
  cam.updateMatrixWorld();
  const pos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld);
  const dir = new THREE.Vector3(0, 0, -1).transformDirection(cam.matrixWorld);
  const up = new THREE.Vector3(0, 1, 0).transformDirection(cam.matrixWorld);
  const sphere = box.getBoundingSphere(new THREE.Sphere());
  if ((cam as THREE.PerspectiveCamera).isPerspectiveCamera) {
    const pc = cam as THREE.PerspectiveCamera;
    out.fov = pc.fov;
    out.position.copy(pos);
    out.up.copy(up);
    out.lookAt(pos.clone().add(dir));
  } else {
    const oc = cam as THREE.OrthographicCamera;
    const viewH = (oc.top - oc.bottom) / (oc.zoom || 1);
    out.fov = 30;
    const dist = viewH / 2 / Math.tan((out.fov * Math.PI) / 360);
    // aim through the ortho camera's look line, at the point closest to the scene centre
    const toC = sphere.center.clone().sub(pos);
    const along = toC.dot(dir);
    const focus = pos.clone().add(dir.clone().multiplyScalar(along));
    out.position.copy(focus).sub(dir.clone().multiplyScalar(dist));
    out.up.copy(up);
    out.lookAt(focus);
  }
  const d = out.position.distanceTo(sphere.center);
  out.near = Math.max(1e-3, (d - sphere.radius * 1.5) * 0.5);
  out.far = Math.max(d + sphere.radius * 50, d * 4000); // scene backgrounds reach far beyond the subject
  out.updateProjectionMatrix();
  void target;
  return out;
}

const splitCache = new WeakMap<THREE.BufferGeometry, Array<[THREE.BufferGeometry, number]>>();

/** Non-indexed sub-geometries, one per draw group, with the group's material index. */
export function splitGroups(g: THREE.BufferGeometry): Array<[THREE.BufferGeometry, number]> {
  const hit = splitCache.get(g);
  if (hit) return hit;
  const src = g.index ? g.toNonIndexed() : g;
  const out: Array<[THREE.BufferGeometry, number]> = [];
  for (const grp of g.groups) {
    const sub = new THREE.BufferGeometry();
    for (const name of Object.keys(src.attributes)) {
      const a = src.getAttribute(name) as THREE.BufferAttribute;
      const s = a.itemSize;
      sub.setAttribute(name, new THREE.BufferAttribute(a.array.slice(grp.start * s, (grp.start + grp.count) * s), s, a.normalized));
    }
    sub.computeBoundingBox();
    sub.computeBoundingSphere();
    out.push([sub, grp.materialIndex ?? 0]);
  }
  splitCache.set(g, out);
  return out;
}

/** Snapshot of the source's tagged meshes with render materials. */
export function buildRenderScene(src: RenderSource, aspect: number): BuiltRenderScene | null {
  const live = src.getScene();
  const cam = src.getCamera();
  if (!live || !cam) return null;
  live.updateMatrixWorld(true);
  const scene = new THREE.Scene();
  const box = new THREE.Box3();
  const used = new Set<string>();
  const ids = new Set<string>();
  let tris = 0;
  let transparent = false;

  const add = (shown: THREE.BufferGeometry, part: RenderSourcePart, matrix: THREE.Matrix4) => {
    // the live realistic preview draws a UV / face-grouped copy; rebuild from the picked source geometry
    const geometry = (shown.userData?.renderSource as THREE.BufferGeometry | undefined) ?? shown;
    const { geometry: g, material } = partRenderMaterials(geometry, part, src.unitToMm, { bump: false, side: THREE.DoubleSide });
    // one mesh per material: the path tracer's scene generator did not resolve group material
    // indices for these face-grouped meshes (faces rendered with the base material), so split them
    const pieces: Array<[THREE.BufferGeometry, THREE.Material]> = Array.isArray(material)
      ? splitGroups(g).map(([sub, mi]) => [sub, material[mi]] as [THREE.BufferGeometry, THREE.Material])
      : [[g, material]];
    for (const [pg, pm] of pieces) {
      const mesh = new THREE.Mesh(pg, pm);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(matrix);
      mesh.matrixWorld.copy(matrix);
      scene.add(mesh);
    }
    if (!g.boundingBox) g.computeBoundingBox();
    box.union(g.boundingBox!.clone().applyMatrix4(matrix));
    tris += triangles(g);
    const mats = Array.isArray(material) ? material : [material];
    for (const m of mats) {
      used.add(m.name);
      if ((getRenderMaterial(m.name)?.transmission ?? 0) > 0) transparent = true;
    }
    ids.add(part.id);
  };

  live.traverseVisible((o) => {
    const ud = o.userData as { renderPartId?: string; renderInstancePartIds?: string[]; renderBody?: boolean; renderBodyId?: string };
    const mesh = o as THREE.Mesh;
    if (!mesh.isMesh || !mesh.geometry) return;
    if (ud.renderInstancePartIds && (o as THREE.InstancedMesh).isInstancedMesh) {
      const im = o as THREE.InstancedMesh;
      const m = new THREE.Matrix4();
      for (let i = 0; i < Math.min(im.count, ud.renderInstancePartIds.length); i++) {
        const part = src.getPart(ud.renderInstancePartIds[i]);
        if (!part) continue;
        im.getMatrixAt(i, m);
        add(im.geometry, part, m.clone().premultiply(im.matrixWorld));
      }
      return;
    }
    const id = ud.renderPartId ?? (ud.renderBody ? ud.renderBodyId ?? 'body' : undefined);
    if (!id) return;
    const part = src.getPart(id);
    if (!part) return;
    add(mesh.geometry, part, mesh.matrixWorld.clone());
  });
  if (box.isEmpty()) return null;

  const size = box.getSize(new THREE.Vector3());
  const stats: SceneStats = {
    parts: ids.size,
    triangles: tris,
    sizeMm: size.length() * src.unitToMm,
    materials: [...used].filter((m) => !!getRenderMaterial(m)),
    hasTransparent: transparent,
  };
  const camera = perspectiveFrom(cam, aspect, box.getCenter(new THREE.Vector3()), box);
  return { scene, box, stats, partIds: [...ids], camera };
}

/** Stats without building materials (for the AI prompt from outside the Render view). */
export function sceneStatsFromSource(src: RenderSource): SceneStats | null {
  const built = buildRenderScene(src, 16 / 9);
  return built ? built.stats : null;
}
