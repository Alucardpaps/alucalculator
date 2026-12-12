'use client';

/**
 * Isometric preview of box-like solids (frame kernel solids, or part bounding boxes):
 * shaded faces, back faces culled, painted back to front by a box-separation order.
 * Optional build-up animation (display only): solids appear one after another, bottom first.
 */

import React, { useMemo } from 'react';
import type { FrameSolid, V3 } from './frameKernel';

const COS30 = Math.cos(Math.PI / 6);
export const project = ([x, y, z]: V3): [number, number] => [(x - z) * COS30, -y + (x + z) * 0.5];

export type Face = { key: string; type: FrameSolid['type']; pts: [number, number][]; depth: number; shade: number };

/**
 * Faces of a solid. Members and gussets are prisms (first half of the corners is one end ring);
 * plates and panels are boxes whose corners are ordered by bits (x = 1, y = 2, z = 4).
 */
export function solidFaces(s: FrameSolid): Face[] {
  const c = s.corners;
  const prism = s.type === 'member' || s.type === 'gusset' || c.length !== 8;
  const half = c.length / 2;
  const ringA = prism ? Array.from({ length: half }, (_, i) => i) : [0, 1, 3, 2];
  const ringB = prism ? ringA.map((i) => i + half) : [4, 5, 7, 6];
  const faces = [ringA, ringB, ...ringA.map((_, k) => [ringA[k], ringA[(k + 1) % ringA.length], ringB[(k + 1) % ringB.length], ringB[k]])];
  const mid = c.reduce((m, p) => [m[0] + p[0] / c.length, m[1] + p[1] / c.length, m[2] + p[2] / c.length], [0, 0, 0]);
  const out: Face[] = [];
  faces.forEach((idx, n) => {
    const pts = idx.map((i) => c[i]);
    // Newell normal, turned to point away from the solid centre
    const nrm = [0, 0, 0];
    pts.forEach((p, i) => {
      const q = pts[(i + 1) % pts.length];
      nrm[0] += (p[1] - q[1]) * (p[2] + q[2]);
      nrm[1] += (p[2] - q[2]) * (p[0] + q[0]);
      nrm[2] += (p[0] - q[0]) * (p[1] + q[1]);
    });
    const fc = pts.reduce((m, p) => [m[0] + p[0] / pts.length, m[1] + p[1] / pts.length, m[2] + p[2] / pts.length], [0, 0, 0]);
    if (nrm[0] * (fc[0] - mid[0]) + nrm[1] * (fc[1] - mid[1]) + nrm[2] * (fc[2] - mid[2]) < 0) nrm.forEach((v, k) => { nrm[k] = -v; });
    const len = Math.hypot(nrm[0], nrm[1], nrm[2]);
    if (len < 1e-9) return;
    const [nx, ny, nz] = nrm.map((v) => v / len);
    if (nx + ny + nz <= 1e-6) return; // faces away from the iso viewer
    // Top faces stay light, the two side directions get darker
    const shade = ny > 0.7 ? 0 : nx >= nz ? 0.25 : 0.45;
    out.push({ key: `${s.id}:${n}`, type: s.type, pts: pts.map(project), depth: fc[0] + fc[1] + fc[2], shade });
  });
  return out;
}

/**
 * Back-to-front order of solids for the iso view (viewer towards +x, +y, +z). A solid goes
 * before another when their bounding boxes are apart on some axis and it is on the lower side;
 * the rest falls back to the centre depth. Sorting by face centres alone lets the walls of a
 * box paint over its top plate.
 */
export function paintOrder(solids: FrameSolid[]): FrameSolid[] {
  const n = solids.length;
  const box = solids.map((s) => {
    const lo = [Infinity, Infinity, Infinity];
    const hi = [-Infinity, -Infinity, -Infinity];
    for (const c of s.corners) for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], c[k]); hi[k] = Math.max(hi[k], c[k]); }
    return { lo, hi, depth: lo[0] + hi[0] + lo[1] + hi[1] + lo[2] + hi[2] };
  });
  const eps = 0.5;
  const after: number[][] = solids.map(() => []);
  const indeg = new Array(n).fill(0);
  for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
    const [a, b] = [box[i], box[j]];
    const aBehind = [0, 1, 2].some((k) => a.hi[k] <= b.lo[k] + eps);
    const bBehind = [0, 1, 2].some((k) => b.hi[k] <= a.lo[k] + eps);
    if (aBehind === bBehind) continue;
    const [from, to] = aBehind ? [i, j] : [j, i];
    after[from].push(to);
    indeg[to] += 1;
  }
  const out: number[] = [];
  const ready = new Set(indeg.map((d, i) => (d === 0 ? i : -1)).filter((i) => i >= 0));
  const left = new Set(solids.map((_, i) => i));
  while (left.size) {
    // Lowest depth among the free ones; on a cycle take the lowest of all that are left
    const pool = ready.size ? [...ready] : [...left];
    const i = pool.reduce((m, k) => (box[k].depth < box[m].depth ? k : m), pool[0]);
    ready.delete(i);
    left.delete(i);
    out.push(i);
    for (const j of after[i]) if (left.has(j) && --indeg[j] === 0) ready.add(j);
  }
  return out.map((i) => solids[i]);
}

/** Isometric preview of the same solids the 3D scene gets: shaded faces, painted back to front. */
export function ChassisPreview({ solids, label, animate = false, testId = 'chassis-preview' }: { solids: FrameSolid[]; label: string; animate?: boolean; testId?: string }) {
  const { faces, viewBox, stroke, delays } = useMemo(() => {
    const ordered = paintOrder(solids);
    const items = ordered.flatMap((s) => solidFaces(s).sort((a, b) => a.depth - b.depth));
    // Build-up: lowest solids first, about two seconds in all
    const lowest = [...ordered].sort((a, b) => Math.min(...a.corners.map((c) => c[1])) - Math.min(...b.corners.map((c) => c[1])));
    const step = Math.min(60, 2000 / Math.max(1, lowest.length));
    const delays = new Map(lowest.map((q, i) => [q.id, Math.round(i * step)]));
    const all = items.flatMap((f) => f.pts);
    const xs = all.map((p) => p[0]);
    const ys = all.map((p) => p[1]);
    const [x0, x1, y0, y1] = [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    const m = Math.max(x1 - x0, y1 - y0) * 0.05;
    return { faces: items, viewBox: `${x0 - m} ${y0 - m} ${x1 - x0 + 2 * m} ${y1 - y0 + 2 * m}`, stroke: Math.max(x1 - x0, y1 - y0) / 700, delays };
  }, [solids]);
  if (!faces.length) return null;
  return (
    <svg viewBox={viewBox} className="h-full w-full" role="img" aria-label={label} data-testid={testId}>
      {animate && <style>{`@keyframes aegis-rise{from{opacity:0;transform:translateY(-3%)}to{opacity:1;transform:none}}@media (prefers-reduced-motion: reduce){.aegis-rise{animation:none!important}}`}</style>}
      {faces.map((f) => {
        const points = f.pts.map((p) => `${p[0].toFixed(1)},${p[1].toFixed(1)}`).join(' ');
        return (
          <g key={f.key} className={animate ? 'aegis-rise' : undefined} style={animate ? { animation: `aegis-rise 380ms ease-out ${delays.get(f.key.slice(0, f.key.lastIndexOf(':'))) ?? 0}ms both` } : undefined}>
            <polygon
              points={points}
              fill={f.type === 'member' ? 'var(--alu)' : f.type === 'panel' ? 'var(--alu-dim)' : 'var(--cyan)'}
              fillOpacity={f.type === 'panel' ? 0.35 : 1}
              stroke="var(--bg-0)"
              strokeWidth={stroke}
              strokeLinejoin="round"
            />
            {f.shade > 0 && <polygon points={points} fill="var(--bg-0)" fillOpacity={f.shade} />}
          </g>
        );
      })}
    </svg>
  );
}

