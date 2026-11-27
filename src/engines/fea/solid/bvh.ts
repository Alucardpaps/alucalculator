/**
 * Triangle bounding-volume hierarchy for the solid mesher (closest point and axis-aligned
 * line casts). Pure typed arrays, no Three.js, safe in a worker.
 *
 * Closest point on a triangle: Ericson, "Real-Time Collision Detection" (2005) §5.1.5.
 * Tier: Scientific (standard computational-geometry algorithms).
 */

export interface TriangleBvh {
  positions: Float64Array;
  indices: Uint32Array;
  /** triangle ids reordered into leaf ranges */
  triOrder: Uint32Array;
  /** per node: minx miny minz maxx maxy maxz */
  bounds: Float64Array;
  /** per node: left child (or -1 for a leaf) */
  left: Int32Array;
  right: Int32Array;
  /** leaf range into triOrder */
  start: Int32Array;
  count: Int32Array;
  nodeCount: number;
}

const LEAF = 4;

export function buildTriangleBvh(positions: Float64Array, indices: Uint32Array): TriangleBvh {
  const nTri = indices.length / 3;
  const cx = new Float64Array(nTri);
  const cy = new Float64Array(nTri);
  const cz = new Float64Array(nTri);
  const tb = new Float64Array(nTri * 6);
  for (let t = 0; t < nTri; t++) {
    let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    for (let k = 0; k < 3; k++) {
      const v = indices[t * 3 + k] * 3;
      const x = positions[v], y = positions[v + 1], z = positions[v + 2];
      if (x < mnx) mnx = x; if (x > mxx) mxx = x;
      if (y < mny) mny = y; if (y > mxy) mxy = y;
      if (z < mnz) mnz = z; if (z > mxz) mxz = z;
    }
    tb[t * 6] = mnx; tb[t * 6 + 1] = mny; tb[t * 6 + 2] = mnz;
    tb[t * 6 + 3] = mxx; tb[t * 6 + 4] = mxy; tb[t * 6 + 5] = mxz;
    cx[t] = (mnx + mxx) / 2; cy[t] = (mny + mxy) / 2; cz[t] = (mnz + mxz) / 2;
  }
  const order = new Uint32Array(nTri);
  for (let i = 0; i < nTri; i++) order[i] = i;
  const maxNodes = 2 * nTri + 1;
  const bounds = new Float64Array(maxNodes * 6);
  const left = new Int32Array(maxNodes).fill(-1);
  const right = new Int32Array(maxNodes).fill(-1);
  const start = new Int32Array(maxNodes);
  const count = new Int32Array(maxNodes);
  let nodeCount = 0;

  const stack: number[] = [];
  const root = nodeCount++;
  start[root] = 0; count[root] = nTri;
  stack.push(root);
  while (stack.length) {
    const n = stack.pop()!;
    const s = start[n], c = count[n];
    let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    let cmnx = Infinity, cmny = Infinity, cmnz = Infinity, cmxx = -Infinity, cmxy = -Infinity, cmxz = -Infinity;
    for (let i = s; i < s + c; i++) {
      const t = order[i];
      const o = t * 6;
      if (tb[o] < mnx) mnx = tb[o];
      if (tb[o + 1] < mny) mny = tb[o + 1];
      if (tb[o + 2] < mnz) mnz = tb[o + 2];
      if (tb[o + 3] > mxx) mxx = tb[o + 3];
      if (tb[o + 4] > mxy) mxy = tb[o + 4];
      if (tb[o + 5] > mxz) mxz = tb[o + 5];
      if (cx[t] < cmnx) cmnx = cx[t]; if (cx[t] > cmxx) cmxx = cx[t];
      if (cy[t] < cmny) cmny = cy[t]; if (cy[t] > cmxy) cmxy = cy[t];
      if (cz[t] < cmnz) cmnz = cz[t]; if (cz[t] > cmxz) cmxz = cz[t];
    }
    const b = n * 6;
    bounds[b] = mnx; bounds[b + 1] = mny; bounds[b + 2] = mnz;
    bounds[b + 3] = mxx; bounds[b + 4] = mxy; bounds[b + 5] = mxz;
    if (c <= LEAF) continue;
    const ex = cmxx - cmnx, ey = cmxy - cmny, ez = cmxz - cmnz;
    const axis = ex >= ey && ex >= ez ? 0 : ey >= ez ? 1 : 2;
    const cArr = axis === 0 ? cx : axis === 1 ? cy : cz;
    const mid = axis === 0 ? (cmnx + cmxx) / 2 : axis === 1 ? (cmny + cmxy) / 2 : (cmnz + cmxz) / 2;
    // partition around the spatial midpoint; fall back to a median split if one side is empty
    let i = s, j = s + c - 1;
    while (i <= j) {
      if (cArr[order[i]] < mid) i++;
      else { const tmp = order[i]; order[i] = order[j]; order[j] = tmp; j--; }
    }
    let split = i;
    if (split === s || split === s + c) {
      const sub = Array.from(order.subarray(s, s + c)).sort((p, q) => cArr[p] - cArr[q]);
      for (let k = 0; k < c; k++) order[s + k] = sub[k];
      split = s + (c >> 1);
    }
    const l = nodeCount++;
    const r = nodeCount++;
    left[n] = l; right[n] = r;
    start[l] = s; count[l] = split - s;
    start[r] = split; count[r] = s + c - split;
    stack.push(l, r);
  }
  return { positions, indices, triOrder: order, bounds, left, right, start, count, nodeCount };
}

export interface ClosestHit {
  d2: number;
  tri: number;
  x: number;
  y: number;
  z: number;
}

/** Squared distance from a point to an AABB. */
function boxDist2(bounds: Float64Array, n: number, x: number, y: number, z: number): number {
  const b = n * 6;
  const dx = x < bounds[b] ? bounds[b] - x : x > bounds[b + 3] ? x - bounds[b + 3] : 0;
  const dy = y < bounds[b + 1] ? bounds[b + 1] - y : y > bounds[b + 4] ? y - bounds[b + 4] : 0;
  const dz = z < bounds[b + 2] ? bounds[b + 2] - z : z > bounds[b + 5] ? z - bounds[b + 5] : 0;
  return dx * dx + dy * dy + dz * dz;
}

/** Closest point on triangle (a,b,c) to p — Ericson §5.1.5. Writes into out[0..2]. */
export function closestPointOnTriangle(
  px: number, py: number, pz: number,
  ax: number, ay: number, az: number,
  bx: number, by: number, bz: number,
  cx: number, cy: number, cz: number,
  out: Float64Array,
): void {
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const apx = px - ax, apy = py - ay, apz = pz - az;
  const d1 = abx * apx + aby * apy + abz * apz;
  const d2 = acx * apx + acy * apy + acz * apz;
  if (d1 <= 0 && d2 <= 0) { out[0] = ax; out[1] = ay; out[2] = az; return; }
  const bpx = px - bx, bpy = py - by, bpz = pz - bz;
  const d3 = abx * bpx + aby * bpy + abz * bpz;
  const d4 = acx * bpx + acy * bpy + acz * bpz;
  if (d3 >= 0 && d4 <= d3) { out[0] = bx; out[1] = by; out[2] = bz; return; }
  const vc = d1 * d4 - d3 * d2;
  if (vc <= 0 && d1 >= 0 && d3 <= 0) {
    const v = d1 / (d1 - d3);
    out[0] = ax + v * abx; out[1] = ay + v * aby; out[2] = az + v * abz; return;
  }
  const cpx = px - cx, cpy = py - cy, cpz = pz - cz;
  const d5 = abx * cpx + aby * cpy + abz * cpz;
  const d6 = acx * cpx + acy * cpy + acz * cpz;
  if (d6 >= 0 && d5 <= d6) { out[0] = cx; out[1] = cy; out[2] = cz; return; }
  const vb = d5 * d2 - d1 * d6;
  if (vb <= 0 && d2 >= 0 && d6 <= 0) {
    const w = d2 / (d2 - d6);
    out[0] = ax + w * acx; out[1] = ay + w * acy; out[2] = az + w * acz; return;
  }
  const va = d3 * d6 - d5 * d4;
  if (va <= 0 && d4 - d3 >= 0 && d5 - d6 >= 0) {
    const w = (d4 - d3) / (d4 - d3 + (d5 - d6));
    out[0] = bx + w * (cx - bx); out[1] = by + w * (cy - by); out[2] = bz + w * (cz - bz); return;
  }
  const denom = 1 / (va + vb + vc);
  const v = vb * denom;
  const w = vc * denom;
  out[0] = ax + abx * v + acx * w;
  out[1] = ay + aby * v + acy * w;
  out[2] = az + abz * v + acz * w;
}

/**
 * Closest surface point to (x,y,z) within `maxDist`. Returns false when nothing is closer.
 * `hit` is filled in place.
 */
export function closestPoint(
  bvh: TriangleBvh, x: number, y: number, z: number, maxDist: number, hit: ClosestHit,
  stack: Int32Array = new Int32Array(512), tmp: Float64Array = new Float64Array(3),
): boolean {
  const { positions: P, indices: I, bounds, left, right, start, count, triOrder } = bvh;
  let best = maxDist * maxDist;
  let found = false;
  let sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    const n = stack[--sp];
    if (boxDist2(bounds, n, x, y, z) > best) continue;
    const l = left[n];
    if (l < 0) {
      const s = start[n], c = count[n];
      for (let i = s; i < s + c; i++) {
        const t = triOrder[i];
        const a = I[t * 3] * 3, b = I[t * 3 + 1] * 3, cc = I[t * 3 + 2] * 3;
        closestPointOnTriangle(x, y, z,
          P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2], P[cc], P[cc + 1], P[cc + 2], tmp);
        const dx = tmp[0] - x, dy = tmp[1] - y, dz = tmp[2] - z;
        const d2 = dx * dx + dy * dy + dz * dz;
        if (d2 <= best) {
          best = d2; found = true;
          hit.d2 = d2; hit.tri = t; hit.x = tmp[0]; hit.y = tmp[1]; hit.z = tmp[2];
        }
      }
    } else {
      const r = right[n];
      const dl = boxDist2(bounds, l, x, y, z);
      const dr = boxDist2(bounds, r, x, y, z);
      // push the farther child first so the nearer one is popped first
      if (dl < dr) { if (dr <= best) stack[sp++] = r; if (dl <= best) stack[sp++] = l; }
      else { if (dl <= best) stack[sp++] = l; if (dr <= best) stack[sp++] = r; }
    }
  }
  return found;
}

/**
 * All crossings of the axis-parallel line {coord[axis] free, coord[u] = a, coord[v] = b}
 * with the surface, as the free coordinate. Triangles parallel to the line are skipped
 * (they cannot be crossed transversally). Returned unsorted.
 */
export function lineCrossings(bvh: TriangleBvh, axis: 0 | 1 | 2, a: number, b: number, out: number[], stack: Int32Array = new Int32Array(512)): void {
  const u = axis === 0 ? 1 : 0;
  const v = axis === 2 ? 1 : 2;
  const { positions: P, indices: I, bounds, left, right, start, count, triOrder } = bvh;
  out.length = 0;
  let sp = 0;
  stack[sp++] = 0;
  while (sp > 0) {
    const n = stack[--sp];
    const o = n * 6;
    if (a < bounds[o + u] || a > bounds[o + 3 + u] || b < bounds[o + v] || b > bounds[o + 3 + v]) continue;
    const l = left[n];
    if (l >= 0) { stack[sp++] = l; stack[sp++] = right[n]; continue; }
    const s = start[n], c = count[n];
    for (let i = s; i < s + c; i++) {
      const t = triOrder[i];
      const i0 = I[t * 3] * 3, i1 = I[t * 3 + 1] * 3, i2 = I[t * 3 + 2] * 3;
      const u0 = P[i0 + u] - a, v0 = P[i0 + v] - b;
      const u1 = P[i1 + u] - a, v1 = P[i1 + v] - b;
      const u2 = P[i2 + u] - a, v2 = P[i2 + v] - b;
      // signed areas of the sub-triangles around the query point (2-D barycentrics)
      const w0 = u1 * v2 - u2 * v1;
      const w1 = u2 * v0 - u0 * v2;
      const w2 = u0 * v1 - u1 * v0;
      const sum = w0 + w1 + w2;
      if (sum === 0) continue; // triangle parallel to the line
      if ((w0 < 0 || w1 < 0 || w2 < 0) && (w0 > 0 || w1 > 0 || w2 > 0)) continue; // outside
      const inv = 1 / sum;
      out.push((w0 * P[i0 + axis] + w1 * P[i1 + axis] + w2 * P[i2 + axis]) * inv);
    }
    if (sp > stack.length - 4) throw new Error('BVH stack overflow');
  }
}
