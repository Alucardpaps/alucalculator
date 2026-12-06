/**
 * Triangle budget for view-only previews (the holo-table hologram). Pure.
 * Heuristic tier (regression-tested in src/tests/xrLod.test.ts): parts are kept at full detail
 * smallest-first while the running total stays within the budget and no single part exceeds the
 * per-part cap; the rest are drawn as a convex-hull proxy of sampled vertices (a few hundred
 * triangles), which keeps a gear's or casting's silhouette at a tiny fraction of its cost.
 */

export type LodChoice = 'full' | 'proxy';

export const HOLO_TOTAL_BUDGET = 60_000;
export const HOLO_PART_CAP = 15_000;
/** Vertices sampled from a heavy mesh for its hull proxy. */
export const HULL_SAMPLE = 1500;

export function planLod(triangles: number[], budget = HOLO_TOTAL_BUDGET, partCap = HOLO_PART_CAP): LodChoice[] {
  const out: LodChoice[] = triangles.map(() => 'proxy');
  const order = triangles.map((t, i) => [t, i] as const).sort((a, b) => a[0] - b[0]);
  let used = 0;
  for (const [t, i] of order) {
    if (!(t >= 0) || t > partCap || used + t > budget) continue;
    out[i] = 'full';
    used += t;
  }
  return out;
}

/** Evenly spaced vertex indices (at most `max`) out of `count`. */
export function sampleIndices(count: number, max = HULL_SAMPLE): number[] {
  if (count <= 0) return [];
  if (count <= max) return Array.from({ length: count }, (_, i) => i);
  const step = count / max;
  return Array.from({ length: max }, (_, i) => Math.floor(i * step));
}
