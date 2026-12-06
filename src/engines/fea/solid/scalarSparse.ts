/**
 * Scalar (1 dof per node) symmetric sparse kernels for heat conduction: upper-triangular
 * CSR on the node pattern of `sparse.buildPattern`, IC(0) with shift restarts, Jacobi,
 * PCG with an initial guess, and non-homogeneous Dirichlet lifting.
 * References as in sparse.ts (Saad 2003 Alg. 9.1; Manteuffel 1980). Tier: Scientific.
 */

export interface ScalarCsr {
  n: number;
  rowPtr: Int32Array;
  col: Int32Array;
}

export function sIndex(A: ScalarCsr, r: number, c: number): number {
  let lo = A.rowPtr[r], hi = A.rowPtr[r + 1] - 1;
  while (lo <= hi) {
    const m = (lo + hi) >> 1;
    const v = A.col[m];
    if (v === c) return m;
    if (v < c) lo = m + 1; else hi = m - 1;
  }
  return -1;
}

/** y = A x (A symmetric, upper triangle in `val`). */
export function sSpmv(A: ScalarCsr, val: Float64Array, x: Float64Array, y: Float64Array): void {
  const { n, rowPtr, col } = A;
  y.fill(0);
  for (let r = 0; r < n; r++) {
    const xr = x[r];
    let s = 0;
    for (let k = rowPtr[r]; k < rowPtr[r + 1]; k++) {
      const c = col[k];
      const a = val[k];
      s += a * x[c];
      if (c !== r) y[c] += a * xr;
    }
    y[r] += s;
  }
}

export interface SPrecond { apply(r: Float64Array, z: Float64Array): void; shift: number; kind: 'ic0' | 'jacobi' }

function ic0(A: ScalarCsr, val: Float64Array, shift: number): Float64Array | null {
  const { n, rowPtr, col } = A;
  const R = val.slice();
  if (shift > 0) for (let r = 0; r < n; r++) R[rowPtr[r]] *= 1 + shift;
  for (let k = 0; k < n; k++) {
    const d = R[rowPtr[k]];
    if (!(d > 0)) return null;
    const c = Math.sqrt(d);
    R[rowPtr[k]] = c;
    for (let p = rowPtr[k] + 1; p < rowPtr[k + 1]; p++) R[p] /= c;
    for (let p = rowPtr[k] + 1; p < rowPtr[k + 1]; p++) {
      const i = col[p];
      const rki = R[p];
      let q = rowPtr[i];
      const qEnd = rowPtr[i + 1];
      for (let s = p; s < rowPtr[k + 1]; s++) {
        const j = col[s];
        while (q < qEnd && col[q] < j) q++;
        if (q >= qEnd) break;
        if (col[q] === j) R[q] -= rki * R[s];
      }
    }
  }
  return R;
}

export function sMakeIc0(A: ScalarCsr, val: Float64Array): SPrecond | null {
  for (const shift of [0, 1e-3, 1e-2, 0.1]) {
    const R = ic0(A, val, shift);
    if (!R) continue;
    const { n, rowPtr, col } = A;
    const t = new Float64Array(n);
    return {
      kind: 'ic0', shift,
      apply(r, z) {
        t.set(r);
        for (let k = 0; k < n; k++) {
          const y = t[k] / R[rowPtr[k]];
          t[k] = y;
          for (let p = rowPtr[k] + 1; p < rowPtr[k + 1]; p++) t[col[p]] -= R[p] * y;
        }
        for (let k = n - 1; k >= 0; k--) {
          let s = t[k];
          for (let p = rowPtr[k] + 1; p < rowPtr[k + 1]; p++) s -= R[p] * z[col[p]];
          z[k] = s / R[rowPtr[k]];
        }
      },
    };
  }
  return null;
}

export function sMakeJacobi(A: ScalarCsr, val: Float64Array): SPrecond {
  const inv = new Float64Array(A.n);
  for (let r = 0; r < A.n; r++) { const d = val[A.rowPtr[r]]; inv[r] = d !== 0 ? 1 / d : 0; }
  return { kind: 'jacobi', shift: 0, apply(r, z) { for (let i = 0; i < r.length; i++) z[i] = inv[i] * r[i]; } };
}

/** PCG for A x = b starting from x (overwritten). */
export function sPcg(
  A: ScalarCsr, val: Float64Array, b: Float64Array, x: Float64Array, M: SPrecond, tol: number, maxIter: number,
  onIter?: (it: number, rel: number) => void,
): { iterations: number; residual: number; converged: boolean } {
  const N = b.length;
  const r = new Float64Array(N);
  const z = new Float64Array(N);
  const p = new Float64Array(N);
  const q = new Float64Array(N);
  sSpmv(A, val, x, q);
  let bn = 0, rr = 0;
  for (let i = 0; i < N; i++) { r[i] = b[i] - q[i]; bn += b[i] * b[i]; rr += r[i] * r[i]; }
  bn = Math.sqrt(bn);
  if (bn === 0) bn = 1;
  let rel = Math.sqrt(rr) / bn;
  if (rel < tol) return { iterations: 0, residual: rel, converged: true };
  M.apply(r, z);
  p.set(z);
  let rz = 0;
  for (let i = 0; i < N; i++) rz += r[i] * z[i];
  let it = 0;
  for (; it < maxIter; it++) {
    sSpmv(A, val, p, q);
    let pq = 0;
    for (let i = 0; i < N; i++) pq += p[i] * q[i];
    if (!(pq > 0)) break;
    const alpha = rz / pq;
    rr = 0;
    for (let i = 0; i < N; i++) { x[i] += alpha * p[i]; r[i] -= alpha * q[i]; rr += r[i] * r[i]; }
    rel = Math.sqrt(rr) / bn;
    if (onIter && it % 10 === 0) onIter(it, rel);
    if (rel < tol) { it++; break; }
    M.apply(r, z);
    let rzn = 0;
    for (let i = 0; i < N; i++) rzn += r[i] * z[i];
    const beta = rzn / rz;
    rz = rzn;
    for (let i = 0; i < N; i++) p[i] = z[i] + beta * p[i];
  }
  return { iterations: it, residual: rel, converged: rel < tol };
}

/**
 * Prescribed values on `fixed` rows: returns the modified matrix (rows/columns zeroed,
 * unit diagonal) and the coupling list used to lift the right-hand side:
 *   b[free] −= a · T[fixed],  b[fixed] = T[fixed].
 */
export function sDirichlet(A: ScalarCsr, val: Float64Array, fixed: Uint8Array): { val: Float64Array; liftFree: Int32Array; liftFixed: Int32Array; liftA: Float64Array } {
  const out = val.slice();
  const lf: number[] = [], lx: number[] = [], la: number[] = [];
  for (let r = 0; r < A.n; r++) {
    for (let k = A.rowPtr[r]; k < A.rowPtr[r + 1]; k++) {
      const c = A.col[k];
      const fr = fixed[r], fc = fixed[c];
      if (!fr && !fc) continue;
      if (r === c) { out[k] = 1; continue; }
      if (fr && !fc) { lf.push(c); lx.push(r); la.push(val[k]); }
      else if (fc && !fr) { lf.push(r); lx.push(c); la.push(val[k]); }
      out[k] = 0;
    }
  }
  return { val: out, liftFree: Int32Array.from(lf), liftFixed: Int32Array.from(lx), liftA: Float64Array.from(la) };
}

export function sApplyDirichlet(
  b: Float64Array, fixed: Uint8Array, values: Float64Array,
  lift: { liftFree: Int32Array; liftFixed: Int32Array; liftA: Float64Array },
): void {
  for (let i = 0; i < lift.liftFree.length; i++) b[lift.liftFree[i]] -= lift.liftA[i] * values[lift.liftFixed[i]];
  for (let i = 0; i < b.length; i++) if (fixed[i]) b[i] = values[i];
}
