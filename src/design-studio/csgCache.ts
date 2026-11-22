/**
 * Content-keyed cache for three-bvh-csg boolean results.
 *
 * Every viewport / exporter / drawing path rebuilds part geometry through createCustomGeometry,
 * and React re-runs those builds on remounts (mode switches), selection changes and store
 * updates. A CSG subtraction (Brush → MeshBVH → half-edge map → evaluate) costs tens to hundreds
 * of milliseconds per cut and allocates large typed arrays; repeating it for unchanged inputs
 * was what flooded the console with BVH warnings and starved the GPU process.
 *
 * Keys are built from the *content* of the inputs (geometry fingerprint + feature JSON), not
 * object identity, so equal inputs hit regardless of which component asks. Callers receive a
 * clone: R3F disposes geometries passed as props on unmount and some callers dispose or mutate
 * what they get, so the cached master is never handed out.
 *
 * Heuristic Tier: memoisation only — results are bit-identical to an uncached evaluation.
 */

import type * as THREE from 'three';

const MAX_ENTRIES = 48;
const cache = new Map<string, THREE.BufferGeometry>();

/** Counters for diagnostics (read in the browser as `globalThis.__aluCsgStats`). */
export const csgStats = { evaluations: 0, hits: 0, recent: [] as string[] };
if (typeof globalThis !== 'undefined') (globalThis as { __aluCsgStats?: typeof csgStats }).__aluCsgStats = csgStats;

const fpCache = new WeakMap<THREE.BufferGeometry, { key: string; pos: number; idx: number }>();

function fnv(h: number, arr: ArrayLike<number>): number {
  for (let i = 0; i < arr.length; i++) {
    h ^= arr[i];
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Stable content fingerprint of a geometry (positions + index), memoised per attribute version. */
export function geometryFingerprint(g: THREE.BufferGeometry): string {
  const pos = g.getAttribute('position') as THREE.BufferAttribute | undefined;
  if (!pos) return 'empty';
  const idx = g.index;
  const pv = pos.version ?? 0;
  const iv = idx ? idx.version ?? 0 : -1;
  const hit = fpCache.get(g);
  if (hit && hit.pos === pv && hit.idx === iv) return hit.key;
  const arr = pos.array as ArrayLike<number> & { buffer?: ArrayBufferLike; byteOffset?: number; byteLength?: number };
  let h = 2166136261;
  // hash the raw bits of float arrays (exact, and cheaper than stringifying)
  if (arr instanceof Float32Array) h = fnv(h, new Uint32Array(arr.buffer, arr.byteOffset, arr.length));
  else h = fnv(h, arr);
  if (idx) h = fnv(h, idx.array as ArrayLike<number>);
  const key = `${pos.count}:${idx ? idx.count : 0}:${h.toString(36)}`;
  fpCache.set(g, { key, pos: pv, idx: iv });
  return key;
}

/**
 * Returns a clone of the cached result for `key`, or runs `compute`, caches and returns a clone.
 * A null/undefined result (failed boolean) is not cached.
 */
export function cachedCsg(key: string, compute: () => THREE.BufferGeometry | null | undefined): THREE.BufferGeometry | null {
  const hit = cache.get(key);
  if (hit) {
    csgStats.hits++;
    // refresh LRU position
    cache.delete(key);
    cache.set(key, hit);
    return hit.clone();
  }
  csgStats.evaluations++;
  csgStats.recent.push(key.slice(0, 96));
  if (csgStats.recent.length > 12) csgStats.recent.shift();
  const out = quietBvhDeprecation(compute);
  if (!out) return null;
  cache.set(key, out);
  if (cache.size > MAX_ENTRIES) {
    const oldest = cache.keys().next().value as string;
    cache.get(oldest)?.dispose();
    cache.delete(oldest);
  }
  return out.clone();
}

/** Drops every cached result (tests, memory pressure). */
export function clearCsgCache(): void {
  for (const g of cache.values()) g.dispose();
  cache.clear();
}

const BVH_DEPRECATION = '"maxLeafSize" option has been deprecated';

/**
 * three-bvh-csg 0.0.18 hard-codes `new MeshBVH(geometry, { maxLeafSize: 3 })` inside Brush, so the
 * `targetLeafSize` option cannot be passed from here. While a boolean runs, drop exactly that one
 * deprecation line (one per Brush) and let every other warning through.
 */
export function quietBvhDeprecation<T>(fn: () => T): T {
  const orig = console.warn;
  console.warn = (...args: unknown[]) => {
    if (typeof args[0] === 'string' && args[0].includes(BVH_DEPRECATION)) return;
    orig.apply(console, args as []);
  };
  try {
    return fn();
  } finally {
    console.warn = orig;
  }
}
