/**
 * Turns render material presets into three.js MeshPhysicalMaterial instances (cached) and builds
 * per-face material groups on a part geometry. Used by the live realistic preview and the
 * path-traced Render view, so both show the same material.
 */

import * as THREE from 'three';
import { getRenderMaterial, resolvePartAppearance, type PartAppearance, type RenderMaterialPreset } from './renderMaterialLibrary';
import { getSurfaceTextures, withBoxUVs } from './proceduralTextures';
import { faceRegion } from './faceRegions';

export interface MaterialBuildOptions {
  /** Use bump maps (live viewport). The path tracer ignores bumpMap; roughness variation stays. */
  bump?: boolean;
  clippingPlanes?: THREE.Plane[] | null;
  /** Live viewport transparency override (part.opacity). */
  opacity?: number;
  side?: THREE.Side;
}

const matCache = new Map<string, THREE.MeshPhysicalMaterial>();
const texCache = new Map<string, THREE.Texture>();

function scaledTexture(base: THREE.Texture, key: string, scaleMm: number): THREE.Texture {
  const k = `${key}|${scaleMm}`;
  let t = texCache.get(k);
  if (!t) {
    t = base.clone();
    t.repeat.set(1 / scaleMm, 1 / scaleMm);
    t.needsUpdate = true;
    texCache.set(k, t);
  }
  return t;
}

/** Linear-sRGB hex (library values) → THREE.Color without a second sRGB conversion. */
function linearColor(hex: string): THREE.Color {
  const c = new THREE.Color();
  c.setHex(parseInt(hex.slice(1), 16), THREE.LinearSRGBColorSpace);
  return c;
}

export function buildPhysicalMaterial(preset: RenderMaterialPreset, tint: string | undefined, opts: MaterialBuildOptions = {}): THREE.MeshPhysicalMaterial {
  // planes are live objects (section offset moves them); the cache key only needs whether there are any
  const planesKey = opts.clippingPlanes?.length ? `clip${opts.clippingPlanes.length}` : '';
  const key = `${preset.id}|${tint ?? ''}|${opts.bump ? 1 : 0}|${opts.opacity ?? 1}|${opts.side ?? THREE.FrontSide}|${planesKey}`;
  const hit = matCache.get(key);
  if (hit) {
    if (opts.clippingPlanes) hit.clippingPlanes = opts.clippingPlanes;
    return hit;
  }
  const m = new THREE.MeshPhysicalMaterial({
    name: preset.id,
    metalness: preset.metalness,
    roughness: preset.roughness,
    clearcoat: preset.clearcoat ?? 0,
    clearcoatRoughness: preset.clearcoatRoughness ?? 0.1,
    transmission: preset.transmission ?? 0,
    ior: preset.ior ?? 1.5,
    thickness: preset.thickness ?? 0,
    specularIntensity: preset.specularIntensity ?? 1,
    sheen: preset.sheen ?? 0,
    side: opts.side ?? THREE.FrontSide,
  });
  // user tint is a UI-picked sRGB colour; library base colours are linear
  if (tint && preset.tintable) m.color.set(tint);
  else m.color.copy(linearColor(preset.baseColor));
  if (preset.transmission) {
    m.attenuationColor.copy(m.color);
    m.color.setRGB(1, 1, 1);
  }
  const tex = getSurfaceTextures(preset.texture, preset.textureStrength);
  if (tex) {
    m.roughnessMap = scaledTexture(tex.roughnessMap, `${preset.texture}|${preset.textureStrength}|r`, preset.textureScaleMm);
    if (opts.bump) {
      m.bumpMap = scaledTexture(tex.bumpMap, `${preset.texture}|${preset.textureStrength}|b`, preset.textureScaleMm);
      m.bumpScale = preset.texture === 'knurl' ? 1.2 * preset.textureStrength : 0.25 * preset.textureStrength;
    }
    // roughness map stores 0.75 at the mean → rescale so the mean equals preset.roughness
    m.roughness = Math.min(1, preset.roughness / 0.75);
  }
  if (opts.opacity !== undefined && opts.opacity < 1) {
    m.transparent = true;
    m.opacity = opts.opacity;
  }
  if (opts.clippingPlanes?.length) {
    m.clippingPlanes = opts.clippingPlanes;
    m.clipShadows = true;
  }
  if (matCache.size > 400) matCache.clear();
  matCache.set(key, m);
  return m;
}

/** Source triangle index for a raycast faceIndex on a mesh drawn with partRenderMaterials(). */
export function sourceTriangle(geometry: THREE.BufferGeometry, faceIndex: number): number {
  const order = geometry.userData?.triOrder as Int32Array | undefined;
  return order && faceIndex < order.length ? order[faceIndex] : faceIndex;
}

export interface PartRenderMaterials {
  geometry: THREE.BufferGeometry;
  material: THREE.Material | THREE.Material[];
}

const groupCache = new WeakMap<THREE.BufferGeometry, Map<string, THREE.BufferGeometry>>();

/**
 * Geometry + material(s) for a part with its appearance. With face overrides the geometry gets one
 * group per material (triangles re-ordered by material); without, a single material.
 */
export function partRenderMaterials(
  geometry: THREE.BufferGeometry,
  part: { name?: string; kind?: string; materialId?: string; appearance?: PartAppearance; color?: string },
  unitToMm: number,
  opts: MaterialBuildOptions = {},
): PartRenderMaterials {
  const base = resolvePartAppearance(part);
  const needsUV = !!getSurfaceTextures(base.preset.texture, base.preset.textureStrength) || !!part.appearance?.faces?.length;
  const g = needsUV || !geometry.getAttribute('uv') ? withBoxUVs(geometry, unitToMm) : geometry;
  const baseMat = buildPhysicalMaterial(base.preset, base.tint, opts);
  const faces = part.appearance?.faces;
  if (!faces?.length) return { geometry: g, material: baseMat };

  const sig = JSON.stringify(faces);
  let perGeom = groupCache.get(g);
  if (!perGeom) { perGeom = new Map(); groupCache.set(g, perGeom); }
  const triCount = g.getAttribute('position').count / 3;
  // triangle → material slot (0 = base)
  const slotOf = new Int32Array(triCount);
  const slotMats: THREE.Material[] = [baseMat];
  const slotKey = new Map<string, number>();
  for (const f of faces) {
    const preset = getRenderMaterial(f.materialId);
    if (!preset) continue;
    const region = faceRegion(g, f.seedTri, f.seedNormal);
    if (!region) continue;
    const k = `${f.materialId}|${f.tint ?? ''}`;
    let slot = slotKey.get(k);
    if (slot === undefined) {
      slot = slotMats.length;
      slotKey.set(k, slot);
      slotMats.push(buildPhysicalMaterial(preset, f.tint, opts));
    }
    for (const t of region) slotOf[t] = slot;
  }
  if (slotMats.length === 1) return { geometry: g, material: baseMat };

  let grouped = perGeom.get(sig);
  if (!grouped) {
    grouped = regroup(g, slotOf, slotMats.length);
    perGeom.set(sig, grouped);
  }
  return { geometry: grouped, material: slotMats };
}

/** Non-indexed copy whose triangles are sorted by slot, with one draw group per slot. */
function regroup(g: THREE.BufferGeometry, slotOf: Int32Array, slots: number): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  const triCount = slotOf.length;
  const order: number[] = [];
  const counts = new Array(slots).fill(0);
  for (let s = 0; s < slots; s++) for (let t = 0; t < triCount; t++) if (slotOf[t] === s) { order.push(t); counts[s]++; }
  const out = new THREE.BufferGeometry();
  for (const name of Object.keys(src.attributes)) {
    const a = src.getAttribute(name) as THREE.BufferAttribute;
    const isz = a.itemSize;
    const arr = new (a.array.constructor as Float32ArrayConstructor)(a.count * isz);
    let w = 0;
    for (const t of order) for (let k = 0; k < 3; k++) {
      const v = 3 * t + k;
      for (let c = 0; c < isz; c++) arr[w++] = a.array[v * isz + c];
    }
    out.setAttribute(name, new THREE.BufferAttribute(arr, isz, a.normalized));
  }
  let start = 0;
  for (let s = 0; s < slots; s++) {
    if (counts[s]) out.addGroup(start * 3, counts[s] * 3, s);
    start += counts[s];
  }
  out.computeBoundingBox();
  out.computeBoundingSphere();
  // picking on the grouped mesh maps back to the source triangle index through triOrder
  out.userData = { ...g.userData, faceGroups: true, triOrder: Int32Array.from(order) };
  return out;
}
