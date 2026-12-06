/**
 * Exploded view with saved explode steps (per-part direction and distance) and an animated
 * collapse / explode. Pure maths: the viewport adds `explodeOffsetFor(...)` to the part position.
 */
import type { DesignPart } from '../../designStore';

export interface ExplodeStep {
  id: string;
  name: string;
  partIds: string[];
  /** direction in world space (normalised on use) */
  dir: [number, number, number];
  /** travel at full explode, mm */
  distance: number;
}

const norm = (d: [number, number, number]): [number, number, number] => {
  const l = Math.hypot(d[0], d[1], d[2]) || 1;
  return [d[0] / l, d[1] / l, d[2] / l];
};

/** Sequential steps run one after another when `sequential`, else all together. */
export function stepProgress(index: number, count: number, t: number, sequential: boolean): number {
  const c = Math.min(1, Math.max(0, t));
  if (!sequential || count <= 1) return c;
  const span = 1 / count;
  return Math.min(1, Math.max(0, (c - index * span) / span));
}

export const easeInOut = (x: number): number => (x < 0.5 ? 2 * x * x : 1 - Math.pow(-2 * x + 2, 2) / 2);

/** World offset (mm) of one part at global explode progress t ∈ [0, 1]. */
export function explodeOffsetFor(partId: string, steps: ExplodeStep[], t: number, sequential = false): [number, number, number] {
  let x = 0, y = 0, z = 0;
  steps.forEach((s, i) => {
    if (!s.partIds.includes(partId)) return;
    const k = easeInOut(stepProgress(i, steps.length, t, sequential)) * s.distance;
    const d = norm(s.dir);
    x += d[0] * k; y += d[1] * k; z += d[2] * k;
  });
  return [x, y, z];
}

/** Animation clock: progress from → to after `elapsedMs`. */
export function animatedProgress(from: number, to: number, elapsedMs: number, durationMs: number): number {
  const k = durationMs <= 0 ? 1 : Math.min(1, Math.max(0, elapsedMs / durationMs));
  return from + (to - from) * k;
}

/** Suggests one step per part: dominant world axis away from the assembly centre. */
export function suggestExplodeSteps(parts: DesignPart[], distance = 60, axis?: 'x' | 'y' | 'z'): ExplodeStep[] {
  const vis = parts.filter((p) => p.visible !== false);
  if (!vis.length) return [];
  const c = vis.reduce((a, p) => ({ x: a.x + p.position.x, y: a.y + p.position.y, z: a.z + p.position.z }), { x: 0, y: 0, z: 0 });
  c.x /= vis.length; c.y /= vis.length; c.z /= vis.length;
  const steps: ExplodeStep[] = [];
  vis.forEach((p, i) => {
    const d = { x: p.position.x - c.x, y: p.position.y - c.y, z: p.position.z - c.z };
    const k: 'x' | 'y' | 'z' = axis || (Math.abs(d.x) >= Math.abs(d.y) && Math.abs(d.x) >= Math.abs(d.z) ? 'x' : Math.abs(d.y) >= Math.abs(d.z) ? 'y' : 'z');
    if (Math.abs(d[k]) < 1e-6) return;
    const sign = d[k] >= 0 ? 1 : -1;
    steps.push({
      id: `ex-${p.id}`, name: p.name, partIds: [p.id],
      dir: [k === 'x' ? sign : 0, k === 'y' ? sign : 0, k === 'z' ? sign : 0],
      distance: Math.round(distance * (1 + (i % 3) * 0.25)),
    });
  });
  return steps;
}
