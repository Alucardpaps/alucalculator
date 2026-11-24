/**
 * Sparse symmetric linear algebra for 3-D elasticity.
 *
 * Storage: block CSR with 3×3 node blocks, upper triangle only (column ≥ row),
 * 9 doubles per block, row-major inside the block.
 * Ordering: reverse Cuthill–McKee (Cuthill & McKee 1969; George 1971) to shrink the profile.
 * Preconditioners: block incomplete Cholesky IC(0) with diagonal-shift restarts
 * (Manteuffel 1980, "An incomplete factorization technique for positive definite linear
 * systems"), or block Jacobi.
 * Solver: preconditioned conjugate gradients (Hestenes & Stiefel 1952; Saad, "Iterative
 * Methods for Sparse Linear Systems", 2nd ed. 2003, Alg. 9.1).
 * Tier: Scientific.
 */

export interface BlockCsr {
  /** number of block rows (nodes) */
  n: number;
  rowPtr: Int32Array;
  col: Int32Array;
  /** 9 values per block */
  val: Float64Array;
}

/** Reverse Cuthill–McKee permutation of a node graph. Returns order[newId] = oldId. */
export function rcmOrder(n: number, adjPtr: Int32Array, adj: Int32Array): Int32Array {
  const degree = new Int32Array(n);
  for (let i = 0; i < n; i++) degree[i] = adjPtr[i + 1] - adjPtr[i];
  const order = new Int32Array(n);
  const visited = new Uint8Array(n);
  let pos = 0;
  const bfsLevels = (start: number): { last: number[]; depth: number } => {
    const seen = new Uint8Array(n);
    let frontier = [start];
    seen[start] = 1;
    let depth = 0;
    let last = frontier;
    while (frontier.length) {
      last = frontier;
      const next: number[] = [];
      for (const v of frontier) for (let k = adjPtr[v]; k < adjPtr[v + 1]; k++) {
        const w = adj[k];
        if (!seen[w]) { seen[w] = 1; next.push(w); }
      }
      if (next.length) depth++;
      frontier = next;
    }
    return { last, depth };
  };
  for (let s = 0; s < n; s++) {
    if (visited[s]) continue;
    // pseudo-peripheral start node (George–Liu): repeat BFS from a min-degree node of the last level
    let start = s;
    let { last, depth } = bfsLevels(start);
    for (let it = 0; it < 4; it++) {
      let cand = last[0];
      for (const v of last) if (degree[v] < degree[cand]) cand = v;
      const r = bfsLevels(cand);
      if (r.depth <= depth) break;
      start = cand; last = r.last; depth = r.depth;
    }
    const begin = pos;
    order[pos++] = start;
    visited[start] = 1;
    for (let q = begin; q < pos; q++) {
      const v = order[q];
      const nb: number[] = [];
      for (let k = adjPtr[v]; k < adjPtr[v + 1]; k++) {
        const w = adj[k];
        if (!visited[w]) { visited[w] = 1; nb.push(w); }
      }
      nb.sort((a, b) => degree[a] - degree[b]);
      for (const w of nb) order[pos++] = w;
    }
    // reverse this component
    for (let i = begin, j = pos - 1; i < j; i++, j--) { const t = order[i]; order[i] = order[j]; order[j] = t; }
  }
  return order;
}

/** Node adjacency (without self) from element connectivity. */
export function nodeAdjacency(elements: Uint32Array, npe: number, n: number): { ptr: Int32Array; adj: Int32Array } {
  const nE = elements.length / npe;
  // node → elements
  const ep = new Int32Array(n + 1);
  for (let i = 0; i < elements.length; i++) ep[elements[i] + 1]++;
  for (let i = 0; i < n; i++) ep[i + 1] += ep[i];
  const fill = ep.slice(0, n);
  const el = new Int32Array(elements.length);
  for (let e = 0; e < nE; e++) for (let k = 0; k < npe; k++) el[fill[elements[e * npe + k]]++] = e;
  const ptr = new Int32Array(n + 1);
  const mark = new Int32Array(n).fill(-1);
  const tmp: number[] = [];
  const chunks: Int32Array[] = [];
  let total = 0;
  for (let i = 0; i < n; i++) {
    tmp.length = 0;
    for (let k = ep[i]; k < ep[i + 1]; k++) {
      const e = el[k];
      for (let a = 0; a < npe; a++) {
        const j = elements[e * npe + a];
        if (j !== i && mark[j] !== i) { mark[j] = i; tmp.push(j); }
      }
    }
    chunks.push(Int32Array.from(tmp));
    total += tmp.length;
    ptr[i + 1] = total;
  }
  const adj = new Int32Array(total);
  for (let i = 0; i < n; i++) adj.set(chunks[i], ptr[i]);
  return { ptr, adj };
}

/** Upper-triangular block pattern in permuted numbering (perm[old] = new). */
export function buildPattern(n: number, adjPtr: Int32Array, adj: Int32Array, perm: Int32Array, order: Int32Array, valuesPerEntry = 9): BlockCsr {
  const rowPtr = new Int32Array(n + 1);
  const rows: Int32Array[] = new Array(n);
  let total = 0;
  for (let r = 0; r < n; r++) {
    const old = order[r];
    const cols: number[] = [r];
    for (let k = adjPtr[old]; k < adjPtr[old + 1]; k++) {
      const c = perm[adj[k]];
      if (c > r) cols.push(c);
    }
    cols.sort((a, b) => a - b);
    rows[r] = Int32Array.from(cols);
    total += cols.length;
    rowPtr[r + 1] = total;
  }
  const col = new Int32Array(total);
  for (let r = 0; r < n; r++) col.set(rows[r], rowPtr[r]);
  return { n, rowPtr, col, val: new Float64Array(total * valuesPerEntry) };
}

/** Position of block (r, c) (c ≥ r) or -1. */
export function blockIndex(K: BlockCsr, r: number, c: number): number {
  let lo = K.rowPtr[r], hi = K.rowPtr[r + 1] - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    const v = K.col[m];
    if (v === c) return m;
    if (v < c) lo = m + 1; else hi = m - 1;
  }
  return -1;
}

/** y = K x for the symmetric matrix stored as its upper triangle. */
export function spmv(K: BlockCsr, x: Float64Array, y: Float64Array): void {
  const { n, rowPtr, col, val } = K;
  y.fill(0);
  for (let r = 0; r < n; r++) {
    const xr0 = x[r * 3], xr1 = x[r * 3 + 1], xr2 = x[r * 3 + 2];
    let y0 = 0, y1 = 0, y2 = 0;
    for (let k = rowPtr[r]; k < rowPtr[r + 1]; k++) {
      const c = col[k];
      const o = k * 9;
      const a00 = val[o], a01 = val[o + 1], a02 = val[o + 2];
      const a10 = val[o + 3], a11 = val[o + 4], a12 = val[o + 5];
      const a20 = val[o + 6], a21 = val[o + 7], a22 = val[o + 8];
      const xc0 = x[c * 3], xc1 = x[c * 3 + 1], xc2 = x[c * 3 + 2];
      y0 += a00 * xc0 + a01 * xc1 + a02 * xc2;
      y1 += a10 * xc0 + a11 * xc1 + a12 * xc2;
      y2 += a20 * xc0 + a21 * xc1 + a22 * xc2;
      if (c !== r) {
        // lower-triangle contribution: block (c, r) = Aᵀ
        y[c * 3] += a00 * xr0 + a10 * xr1 + a20 * xr2;
        y[c * 3 + 1] += a01 * xr0 + a11 * xr1 + a21 * xr2;
        y[c * 3 + 2] += a02 * xr0 + a12 * xr1 + a22 * xr2;
      }
    }
    y[r * 3] += y0; y[r * 3 + 1] += y1; y[r * 3 + 2] += y2;
  }
}

/**
 * Impose u = 0 on the masked dofs: zero their rows and columns, unit diagonal.
 * (The right-hand side must be zeroed on the same dofs.)
 */
export function applyHomogeneousDirichlet(K: BlockCsr, fixed: Uint8Array): void {
  const { n, rowPtr, col, val } = K;
  for (let r = 0; r < n; r++) {
    for (let k = rowPtr[r]; k < rowPtr[r + 1]; k++) {
      const c = col[k];
      const o = k * 9;
      for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
        const di = r * 3 + i, dj = c * 3 + j;
        if (fixed[di] || fixed[dj]) val[o + i * 3 + j] = di === dj ? 1 : 0;
      }
    }
  }
}

export interface Preconditioner {
  kind: 'ic0' | 'jacobi';
  /** z = M⁻¹ r */
  apply(r: Float64Array, z: Float64Array): void;
  shift: number;
}

/** 3×3 upper Cholesky C with Cᵀ C = A (A row-major). Returns false on breakdown. */
function chol3(a: Float64Array, o: number, out: Float64Array, oo: number): boolean {
  const a00 = a[o], a01 = a[o + 1], a02 = a[o + 2], a11 = a[o + 4], a12 = a[o + 5], a22 = a[o + 8];
  if (!(a00 > 0)) return false;
  const c00 = Math.sqrt(a00);
  const c01 = a01 / c00, c02 = a02 / c00;
  const d11 = a11 - c01 * c01;
  if (!(d11 > 1e-14 * a11)) return false;
  const c11 = Math.sqrt(d11);
  const c12 = (a12 - c01 * c02) / c11;
  const d22 = a22 - c02 * c02 - c12 * c12;
  if (!(d22 > 1e-14 * a22)) return false;
  const c22 = Math.sqrt(d22);
  out[oo] = c00; out[oo + 1] = c01; out[oo + 2] = c02;
  out[oo + 3] = 0; out[oo + 4] = c11; out[oo + 5] = c12;
  out[oo + 6] = 0; out[oo + 7] = 0; out[oo + 8] = c22;
  return true;
}

/**
 * Block IC(0): K ≈ Rᵀ R with R block-upper on the pattern of K. Right-looking: after row k
 * is final, A_ij −= R_kiᵀ R_kj for every pair i ≤ j of row k that exists in the pattern.
 * Returns null on a non-positive pivot.
 */
function blockIc0(K: BlockCsr, shift: number, onProgress?: (f: number) => void): Float64Array | null {
  const { n, rowPtr, col } = K;
  const R = K.val.slice();
  if (shift > 0) {
    for (let r = 0; r < n; r++) {
      const o = rowPtr[r] * 9; // diagonal block is first in the row
      R[o] *= 1 + shift; R[o + 4] *= 1 + shift; R[o + 8] *= 1 + shift;
    }
  }
  const C = new Float64Array(9);
  const step = Math.max(1, Math.floor(n / 50));
  for (let k = 0; k < n; k++) {
    const dk = rowPtr[k] * 9;
    if (!chol3(R, dk, C, 0)) return null;
    // R_kj = C⁻ᵀ A_kj  (forward substitution with Cᵀ, lower triangular), column by column
    for (let p = rowPtr[k] + 1; p < rowPtr[k + 1]; p++) {
      const o = p * 9;
      for (let j = 0; j < 3; j++) {
        const b0 = R[o + j], b1 = R[o + 3 + j], b2 = R[o + 6 + j];
        const y0 = b0 / C[0];
        const y1 = (b1 - C[1] * y0) / C[4];
        const y2 = (b2 - C[2] * y0 - C[5] * y1) / C[8];
        R[o + j] = y0; R[o + 3 + j] = y1; R[o + 6 + j] = y2;
      }
    }
    R.set(C, dk);
    // Schur-complement update restricted to the pattern
    for (let p = rowPtr[k] + 1; p < rowPtr[k + 1]; p++) {
      const i = col[p];
      const oi = p * 9;
      let q = rowPtr[i];
      const qEnd = rowPtr[i + 1];
      for (let s = p; s < rowPtr[k + 1]; s++) {
        const j = col[s];
        while (q < qEnd && col[q] < j) q++;
        if (q >= qEnd) break;
        if (col[q] !== j) continue;
        const oj = s * 9;
        const t = q * 9;
        // A_ij −= R_kiᵀ R_kj
        for (let a = 0; a < 3; a++) {
          const r0 = R[oi + a], r1 = R[oi + 3 + a], r2 = R[oi + 6 + a];
          R[t + a * 3] -= r0 * R[oj] + r1 * R[oj + 3] + r2 * R[oj + 6];
          R[t + a * 3 + 1] -= r0 * R[oj + 1] + r1 * R[oj + 4] + r2 * R[oj + 7];
          R[t + a * 3 + 2] -= r0 * R[oj + 2] + r1 * R[oj + 5] + r2 * R[oj + 8];
        }
      }
    }
    if (onProgress && k % step === 0) onProgress(k / n);
  }
  return R;
}

export function makeIc0(K: BlockCsr, onProgress?: (f: number) => void): Preconditioner | null {
  for (const shift of [0, 1e-3, 1e-2, 5e-2, 0.2]) {
    const R = blockIc0(K, shift, onProgress);
    if (!R) continue;
    const { n, rowPtr, col } = K;
    const tmp = new Float64Array(n * 3);
    return {
      kind: 'ic0',
      shift,
      apply(r, z) {
        // forward: Rᵀ y = r (column sweep over block rows)
        tmp.set(r);
        for (let k = 0; k < n; k++) {
          const d = rowPtr[k] * 9;
          const y0 = tmp[k * 3] / R[d];
          const y1 = (tmp[k * 3 + 1] - R[d + 1] * y0) / R[d + 4];
          const y2 = (tmp[k * 3 + 2] - R[d + 2] * y0 - R[d + 5] * y1) / R[d + 8];
          tmp[k * 3] = y0; tmp[k * 3 + 1] = y1; tmp[k * 3 + 2] = y2;
          for (let p = rowPtr[k] + 1; p < rowPtr[k + 1]; p++) {
            const c = col[p];
            const o = p * 9;
            // tmp_c −= R_kcᵀ y_k
            tmp[c * 3] -= R[o] * y0 + R[o + 3] * y1 + R[o + 6] * y2;
            tmp[c * 3 + 1] -= R[o + 1] * y0 + R[o + 4] * y1 + R[o + 7] * y2;
            tmp[c * 3 + 2] -= R[o + 2] * y0 + R[o + 5] * y1 + R[o + 8] * y2;
          }
        }
        // backward: R x = y
        for (let k = n - 1; k >= 0; k--) {
          let s0 = tmp[k * 3], s1 = tmp[k * 3 + 1], s2 = tmp[k * 3 + 2];
          for (let p = rowPtr[k] + 1; p < rowPtr[k + 1]; p++) {
            const c = col[p];
            const o = p * 9;
            const z0 = z[c * 3], z1 = z[c * 3 + 1], z2 = z[c * 3 + 2];
            s0 -= R[o] * z0 + R[o + 1] * z1 + R[o + 2] * z2;
            s1 -= R[o + 3] * z0 + R[o + 4] * z1 + R[o + 5] * z2;
            s2 -= R[o + 6] * z0 + R[o + 7] * z1 + R[o + 8] * z2;
          }
          const d = rowPtr[k] * 9;
          const x2 = s2 / R[d + 8];
          const x1 = (s1 - R[d + 5] * x2) / R[d + 4];
          const x0 = (s0 - R[d + 1] * x1 - R[d + 2] * x2) / R[d];
          z[k * 3] = x0; z[k * 3 + 1] = x1; z[k * 3 + 2] = x2;
        }
      },
    };
  }
  return null;
}

/** Block Jacobi: inverse of every 3×3 diagonal block. */
export function makeBlockJacobi(K: BlockCsr): Preconditioner {
  const { n, rowPtr, val } = K;
  const inv = new Float64Array(n * 9);
  for (let r = 0; r < n; r++) {
    const o = rowPtr[r] * 9;
    const a = val[o], b = val[o + 1], c = val[o + 2], d = val[o + 3], e = val[o + 4], f = val[o + 5], g = val[o + 6], h = val[o + 7], i = val[o + 8];
    const A = e * i - f * h, B = -(d * i - f * g), C = d * h - e * g;
    const det = a * A + b * B + c * C;
    const s = det !== 0 ? 1 / det : 0;
    const q = r * 9;
    inv[q] = A * s; inv[q + 1] = -(b * i - c * h) * s; inv[q + 2] = (b * f - c * e) * s;
    inv[q + 3] = B * s; inv[q + 4] = (a * i - c * g) * s; inv[q + 5] = -(a * f - c * d) * s;
    inv[q + 6] = C * s; inv[q + 7] = -(a * h - b * g) * s; inv[q + 8] = (a * e - b * d) * s;
  }
  return {
    kind: 'jacobi',
    shift: 0,
    apply(r, z) {
      for (let k = 0; k < n; k++) {
        const q = k * 9;
        const r0 = r[k * 3], r1 = r[k * 3 + 1], r2 = r[k * 3 + 2];
        z[k * 3] = inv[q] * r0 + inv[q + 1] * r1 + inv[q + 2] * r2;
        z[k * 3 + 1] = inv[q + 3] * r0 + inv[q + 4] * r1 + inv[q + 5] * r2;
        z[k * 3 + 2] = inv[q + 6] * r0 + inv[q + 7] * r1 + inv[q + 8] * r2;
      }
    },
  };
}

export interface PcgResult {
  x: Float64Array;
  iterations: number;
  /** final relative residual ‖b − Kx‖ / ‖b‖ */
  residual: number;
  converged: boolean;
}

/** Preconditioned conjugate gradients (Saad 2003, Alg. 9.1). */
export function pcg(
  K: BlockCsr, b: Float64Array, M: Preconditioner, tol: number, maxIter: number,
  onIter?: (it: number, rel: number) => void,
): PcgResult {
  const N = b.length;
  const x = new Float64Array(N);
  const r = b.slice();
  const z = new Float64Array(N);
  const p = new Float64Array(N);
  const q = new Float64Array(N);
  let bnorm = 0;
  for (let i = 0; i < N; i++) bnorm += b[i] * b[i];
  bnorm = Math.sqrt(bnorm);
  if (bnorm === 0) return { x, iterations: 0, residual: 0, converged: true };
  M.apply(r, z);
  p.set(z);
  let rz = 0;
  for (let i = 0; i < N; i++) rz += r[i] * z[i];
  let rel = 1;
  let it = 0;
  for (; it < maxIter; it++) {
    spmv(K, p, q);
    let pq = 0;
    for (let i = 0; i < N; i++) pq += p[i] * q[i];
    if (!(pq > 0)) break; // loss of positive definiteness (insufficient supports)
    const alpha = rz / pq;
    let rr = 0;
    for (let i = 0; i < N; i++) {
      x[i] += alpha * p[i];
      r[i] -= alpha * q[i];
      rr += r[i] * r[i];
    }
    rel = Math.sqrt(rr) / bnorm;
    if (onIter && (it % 10 === 0)) onIter(it, rel);
    if (rel < tol) { it++; break; }
    M.apply(r, z);
    let rzNew = 0;
    for (let i = 0; i < N; i++) rzNew += r[i] * z[i];
    const beta = rzNew / rz;
    rz = rzNew;
    for (let i = 0; i < N; i++) p[i] = z[i] + beta * p[i];
  }
  return { x, iterations: it, residual: rel, converged: rel < tol };
}
