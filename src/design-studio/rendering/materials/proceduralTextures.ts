/**
 * Procedural surface textures, generated in code (no image downloads — CSP friendly).
 *
 * Each generator fills a tileable single-channel height field in [0,1]; buildTextureSet() turns
 * it into a roughness modulation map (G channel, three.js convention) and a bump map. Everything
 * is deterministic (seeded hash noise), so a project renders the same on every machine.
 *
 * Heuristic Tier: pattern shapes are tuned by eye; knurl follows the DIN 82 RGE 30° diamond
 * layout in shape only (pitch comes from the material's textureScaleMm).
 */

import * as THREE from 'three';
import type { ProceduralTextureKind } from './renderMaterialLibrary';

/** Integer hash → [0,1). Deterministic and fast (no Math.random). */
function hash2(x: number, y: number, seed: number): number {
  let h = (x * 374761393 + y * 668265263 + seed * 2147483647) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h ^= h >>> 16;
  return (h >>> 0) / 4294967296;
}

/** Tileable value noise with period `period` cells over the texture. */
function valueNoise(u: number, v: number, period: number, seed: number): number {
  const x = u * period, y = v * period;
  const xi = Math.floor(x), yi = Math.floor(y);
  const fx = x - xi, fy = y - yi;
  const sx = fx * fx * (3 - 2 * fx), sy = fy * fy * (3 - 2 * fy);
  const w = (i: number) => ((i % period) + period) % period;
  const a = hash2(w(xi), w(yi), seed), b = hash2(w(xi + 1), w(yi), seed);
  const c = hash2(w(xi), w(yi + 1), seed), d = hash2(w(xi + 1), w(yi + 1), seed);
  return a + (b - a) * sx + (c - a) * sy + (a - b - c + d) * sx * sy;
}

function fbm(u: number, v: number, basePeriod: number, octaves: number, seed: number): number {
  let sum = 0, amp = 0.5, norm = 0, p = basePeriod;
  for (let o = 0; o < octaves; o++) {
    sum += amp * valueNoise(u, v, p, seed + o * 17);
    norm += amp;
    amp *= 0.5;
    p *= 2;
  }
  return sum / norm;
}

/** Fills a size×size height field for the given pattern. Values in [0,1]. */
export function generateHeightField(kind: ProceduralTextureKind, size = 256, seed = 7): Float32Array {
  const out = new Float32Array(size * size);
  for (let j = 0; j < size; j++) {
    const v = j / size;
    for (let i = 0; i < size; i++) {
      const u = i / size;
      let h = 0.5;
      switch (kind) {
        case 'brushed': {
          // long streaks along U: high frequency across V, almost constant along U
          const row = hash2(j, 0, seed);
          const streak = valueNoise(u, v, 2, seed + 3) * 0.25 + valueNoise(u * 0.02 + row, v, size / 2, seed) * 0.75;
          h = 0.5 + (streak - 0.5) * 0.9 + (row - 0.5) * 0.35;
          break;
        }
        case 'knurl': {
          // two crossing 30° groove families → diamond pyramids
          const k = 8; // diamonds per tile
          const a = Math.abs(((u + v) * k) % 1 - 0.5) * 2;
          const b = Math.abs(((u - v + 1) * k) % 1 - 0.5) * 2;
          h = Math.min(a, b);
          break;
        }
        case 'cast':
          h = fbm(u, v, 4, 5, seed) * 0.7 + (hash2(i, j, seed) - 0.5) * 0.15 + 0.15;
          break;
        case 'bead':
          h = 0.5 + (hash2(i, j, seed) - 0.5) * 0.6 + (valueNoise(u, v, 64, seed) - 0.5) * 0.3;
          break;
        case 'orange-peel':
          h = fbm(u, v, 16, 3, seed);
          break;
        case 'grain':
          h = fbm(u, v, 32, 2, seed) * 0.6 + hash2(i, j, seed + 1) * 0.4;
          break;
        default:
          h = 0.5;
      }
      out[j * size + i] = Math.min(1, Math.max(0, h));
    }
  }
  return out;
}

export interface SurfaceTextureSet {
  /** Roughness modulation (G channel), multiplied with material.roughness. */
  roughnessMap: THREE.DataTexture;
  /** Height for bumpMap (R channel). */
  bumpMap: THREE.DataTexture;
}

const cache = new Map<string, SurfaceTextureSet>();

/**
 * Cached texture set per (kind, strength). Roughness varies ±strength·0.5 around 1, so the material's
 * roughness stays the mean value; textures are tiny (256² RGBA8 = 256 kB) and shared by all parts.
 */
export function getSurfaceTextures(kind: ProceduralTextureKind, strength: number): SurfaceTextureSet | null {
  if (kind === 'none' || strength <= 0) return null;
  const s = Math.round(Math.min(1, strength) * 20) / 20;
  const key = `${kind}|${s}`;
  const hit = cache.get(key);
  if (hit) return hit;
  const size = kind === 'brushed' ? 512 : 256;
  const hf = generateHeightField(kind, size);
  const rough = new Uint8Array(size * size * 4);
  const bump = new Uint8Array(size * size * 4);
  for (let p = 0; p < size * size; p++) {
    const h = hf[p];
    // brushed: grooves (low h) are rougher; others: peaks rougher
    const r = kind === 'brushed' ? 1 + (0.5 - h) * s : 1 + (h - 0.5) * s;
    const rv = Math.round(Math.min(1, Math.max(0, r * 0.75)) * 255);
    rough[p * 4] = rv; rough[p * 4 + 1] = rv; rough[p * 4 + 2] = rv; rough[p * 4 + 3] = 255;
    const bv = Math.round(h * 255);
    bump[p * 4] = bv; bump[p * 4 + 1] = bv; bump[p * 4 + 2] = bv; bump[p * 4 + 3] = 255;
  }
  const mk = (data: Uint8Array) => {
    const t = new THREE.DataTexture(data, size, size, THREE.RGBAFormat, THREE.UnsignedByteType);
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.magFilter = THREE.LinearFilter;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    t.generateMipmaps = true;
    t.colorSpace = THREE.NoColorSpace;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  };
  const set = { roughnessMap: mk(rough), bumpMap: mk(bump) };
  cache.set(key, set);
  return set;
}

/**
 * Box-projected UVs in mm (dominant normal axis per triangle), so tiling textures keep real-world
 * scale on meshes that come without UVs (CSG results, imported STL). Brushed grain runs along the
 * longest in-plane axis. Returns a non-indexed copy only if the input had no usable UVs.
 * `unitToMm`: designStore geometries are mm/10 → 10; Part Studio kernel geometries are mm → 1.
 */
const uvCache = new WeakMap<THREE.BufferGeometry, THREE.BufferGeometry>();
export function withBoxUVs(geometry: THREE.BufferGeometry, unitToMm: number): THREE.BufferGeometry {
  const hit = uvCache.get(geometry);
  if (hit) return hit;
  const g = geometry.index ? geometry.toNonIndexed() : geometry.clone();
  const pos = g.getAttribute('position');
  if (!g.getAttribute('normal')) g.computeVertexNormals();
  const uv = new Float32Array(pos.count * 2);
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  const n = new THREE.Vector3(), e1 = new THREE.Vector3(), e2 = new THREE.Vector3();
  for (let t = 0; t < pos.count; t += 3) {
    a.fromBufferAttribute(pos, t); b.fromBufferAttribute(pos, t + 1); c.fromBufferAttribute(pos, t + 2);
    n.crossVectors(e1.subVectors(b, a), e2.subVectors(c, a));
    const ax = Math.abs(n.x), ay = Math.abs(n.y), az = Math.abs(n.z);
    for (let k = 0; k < 3; k++) {
      const p = k === 0 ? a : k === 1 ? b : c;
      let u: number, v: number;
      if (ax >= ay && ax >= az) { u = p.z; v = p.y; }
      else if (ay >= az) { u = p.x; v = p.z; }
      else { u = p.x; v = p.y; }
      uv[(t + k) * 2] = u * unitToMm;
      uv[(t + k) * 2 + 1] = v * unitToMm;
    }
  }
  g.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  // renderSource: the geometry face overrides were picked on (triangle order + index space)
  g.userData = { ...geometry.userData, boxUV: true, renderSource: geometry.userData?.renderSource ?? geometry };
  uvCache.set(geometry, g);
  return g;
}
