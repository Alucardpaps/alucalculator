/**
 * Planar section query: cut an indexed triangle mesh with the plane
 * `axis = value` and return the closed loops and the enclosed area.
 *
 * Numerical Tier: triangle/plane intersection + segment chaining, area by the
 * shoelace formula (Meister 1769 / Gauss). Each segment is oriented from the
 * triangle normal, so on a consistently wound solid the signed loop areas sum
 * to the net material area (holes subtract automatically).
 * Feature idea ("section(part, z)" loop/area query) from the GPL-3.0 project
 * wrong-nebula/sculta; independent implementation, no code copied.
 */

import { edgeKey, type IndexedMesh } from './meshTopology';

export type SectionAxis = 'x' | 'y' | 'z';

export interface SectionLoop {
  /** 2D points in the section plane (u, v) */
  points: Array<[number, number]>;
  closed: boolean;
  /** signed shoelace area in model units² */
  signedArea: number;
  perimeter: number;
}

export interface SectionResult {
  axis: SectionAxis;
  value: number;
  loops: SectionLoop[];
  /** net enclosed material area (sum of signed loop areas, made positive) */
  area: number;
  openLoops: number;
  segments: number;
}

const AXES: Record<SectionAxis, [number, number, number]> = {
  // [plane axis index, u index, v index] — (u, v, n) right-handed
  x: [0, 1, 2],
  y: [1, 2, 0],
  z: [2, 0, 1],
};

export function sectionMesh(mesh: IndexedMesh, axis: SectionAxis, value: number, tolerance = 1e-6): SectionResult {
  const [n, u, v] = AXES[axis];
  const { positions: p, indices: ix } = mesh;

  // Nudge the plane off exact vertex heights so no vertex lies on it.
  let plane = value;
  for (let i = n; i < p.length; i += 3) {
    if (Math.abs(p[i] - plane) < tolerance) { plane += tolerance * 3.7; break; }
  }

  // Crossing points are identified by the mesh edge they lie on, so chaining
  // is topological (robust to float noise and near-coincident points).
  const pointUV = new Map<number, [number, number]>();
  const segStart: number[] = [];
  const segEnd: number[] = [];
  for (let f = 0; f < ix.length; f += 3) {
    const vs = [ix[f], ix[f + 1], ix[f + 2]];
    const d = vs.map((id) => p[id * 3 + n] - plane);
    const hits: number[] = [];
    for (let e = 0; e < 3; e++) {
      const a = vs[e], b = vs[(e + 1) % 3];
      const da = d[e], db = d[(e + 1) % 3];
      if ((da < 0) === (db < 0)) continue;
      const k = edgeKey(a, b);
      if (!pointUV.has(k)) {
        // parametrise from the lower index so both faces compute the same point
        const [lo, hi, dlo, dhi] = a < b ? [a, b, da, db] : [b, a, db, da];
        const t = dlo / (dlo - dhi);
        pointUV.set(k, [
          p[lo * 3 + u] + (p[hi * 3 + u] - p[lo * 3 + u]) * t,
          p[lo * 3 + v] + (p[hi * 3 + v] - p[lo * 3 + v]) * t,
        ]);
      }
      hits.push(k);
    }
    if (hits.length !== 2) continue;
    // Orient so the material lies left of the segment viewed along +n: the
    // segment's right-hand normal must agree with the face normal's in-plane part.
    const pa = vs.map((id) => [p[id * 3 + u], p[id * 3 + v], p[id * 3 + n]]);
    const e1 = [pa[1][0] - pa[0][0], pa[1][1] - pa[0][1], pa[1][2] - pa[0][2]];
    const e2 = [pa[2][0] - pa[0][0], pa[2][1] - pa[0][1], pa[2][2] - pa[0][2]];
    const nu = e1[1] * e2[2] - e1[2] * e2[1];
    const nv = e1[2] * e2[0] - e1[0] * e2[2];
    const P0 = pointUV.get(hits[0])!, P1 = pointUV.get(hits[1])!;
    const sx = P1[0] - P0[0], sy = P1[1] - P0[1];
    if (sy * nu - sx * nv < 0) hits.reverse();
    segStart.push(hits[0]);
    segEnd.push(hits[1]);
  }

  const byStart = new Map<number, number[]>();
  segStart.forEach((k, i) => {
    const arr = byStart.get(k);
    if (arr) arr.push(i); else byStart.set(k, [i]);
  });
  const used = new Uint8Array(segStart.length);
  const loops: SectionLoop[] = [];
  for (let i = 0; i < segStart.length; i++) {
    if (used[i]) continue;
    used[i] = 1;
    const ids: number[] = [segStart[i], segEnd[i]];
    let closed = false;
    for (let guard = 0; guard < segStart.length; guard++) {
      const last = ids[ids.length - 1];
      if (last === ids[0]) { closed = true; ids.pop(); break; }
      const nextIdx = byStart.get(last)?.find((c) => !used[c]);
      if (nextIdx === undefined) break;
      used[nextIdx] = 1;
      ids.push(segEnd[nextIdx]);
    }
    const pts = ids.map((k) => pointUV.get(k)!);
    let a2 = 0, per = 0;
    for (let k = 0; k < pts.length; k++) {
      const [x0, y0] = pts[k];
      const [x1, y1] = pts[(k + 1) % pts.length];
      if (closed || k < pts.length - 1) per += Math.hypot(x1 - x0, y1 - y0);
      a2 += x0 * y1 - x1 * y0;
    }
    loops.push({ points: pts, closed, signedArea: closed ? a2 / 2 : 0, perimeter: per });
  }
  const net = loops.reduce((s, l) => s + l.signedArea, 0);
  return {
    axis,
    value,
    loops,
    area: Math.abs(net),
    openLoops: loops.filter((l) => !l.closed).length,
    segments: segStart.length,
  };
}
