/**
 * Isoparametric tetrahedral elements for 3-D linear elasticity.
 *
 *  - Tet4: linear, constant strain (1 integration point).
 *  - Tet10: quadratic, linear strain; 4-point Gauss rule (degree 2, exact for the
 *    stiffness of a straight-sided element).
 *
 * Formulation: Zienkiewicz, Taylor & Zhu, "The Finite Element Method: Its Basis and
 * Fundamentals", 7th ed. (2013), §6.5 (3-D elasticity) and §8.8 (tetrahedral shape
 * functions in volume coordinates); quadrature from Table 6.3 / Keast (1986).
 * Tier: Scientific.
 *
 * Node ordering (VTK): corners 0..3, mid-edges 4:(0,1) 5:(1,2) 6:(2,0) 7:(0,3) 8:(1,3) 9:(2,3).
 */

export type Bary = readonly [number, number, number, number];

const GA = 0.5854101966249685;
const GB = 0.1381966011250105;
/** 4-point Gauss rule in volume coordinates; each weight is 1/24 (reference volume 1/6). */
export const TET10_GAUSS: Bary[] = [
  [GA, GB, GB, GB],
  [GB, GA, GB, GB],
  [GB, GB, GA, GB],
  [GB, GB, GB, GA],
];
export const TET10_GAUSS_W = 1 / 24;

/** corner pairs of the 6 mid-edge nodes, in node order 4..9 */
export const TET10_EDGES: readonly [number, number][] = [[0, 1], [1, 2], [2, 0], [0, 3], [1, 3], [2, 3]];

/** natural coordinates (volume coords) of the 10 nodes */
export const TET10_NODE_BARY: Bary[] = [
  [1, 0, 0, 0], [0, 1, 0, 0], [0, 0, 1, 0], [0, 0, 0, 1],
  [0.5, 0.5, 0, 0], [0, 0.5, 0.5, 0], [0.5, 0, 0.5, 0], [0.5, 0, 0, 0.5], [0, 0.5, 0, 0.5], [0, 0, 0.5, 0.5],
];

/** Shape function values at L (10 entries). */
export function tet10N(L: Bary, out: Float64Array): void {
  const [a, b, c, d] = L;
  out[0] = a * (2 * a - 1); out[1] = b * (2 * b - 1); out[2] = c * (2 * c - 1); out[3] = d * (2 * d - 1);
  out[4] = 4 * a * b; out[5] = 4 * b * c; out[6] = 4 * c * a; out[7] = 4 * a * d; out[8] = 4 * b * d; out[9] = 4 * c * d;
}

/** dN/dξ, dN/dη, dN/dζ (with L0 = 1−ξ−η−ζ, L1 = ξ, L2 = η, L3 = ζ) → out[a*3 + j]. */
export function tet10dN(L: Bary, out: Float64Array): void {
  const [a, b, c, d] = L;
  // derivatives with respect to the four volume coordinates
  const dL = [
    [4 * a - 1, 0, 0, 0],
    [0, 4 * b - 1, 0, 0],
    [0, 0, 4 * c - 1, 0],
    [0, 0, 0, 4 * d - 1],
    [4 * b, 4 * a, 0, 0],
    [0, 4 * c, 4 * b, 0],
    [4 * c, 0, 4 * a, 0],
    [4 * d, 0, 0, 4 * a],
    [0, 4 * d, 0, 4 * b],
    [0, 0, 4 * d, 4 * c],
  ];
  for (let n = 0; n < 10; n++) {
    const r = dL[n];
    out[n * 3] = r[1] - r[0];
    out[n * 3 + 1] = r[2] - r[0];
    out[n * 3 + 2] = r[3] - r[0];
  }
}

/** Linear tet: dN/dξ is constant. */
const TET4_DN = new Float64Array([-1, -1, -1, 1, 0, 0, 0, 1, 0, 0, 0, 1]);

/**
 * Global shape-function gradients g[a*3+i] = ∂N_a/∂x_i at L. xe = element node coords
 * (npe×3). Returns det J (6× the volume for a linear tet).
 */
export function shapeGradients(xe: Float64Array, npe: 4 | 10, L: Bary, g: Float64Array, dN: Float64Array = new Float64Array(30)): number {
  if (npe === 10) tet10dN(L, dN); else dN.set(TET4_DN);
  let j00 = 0, j01 = 0, j02 = 0, j10 = 0, j11 = 0, j12 = 0, j20 = 0, j21 = 0, j22 = 0;
  for (let a = 0; a < npe; a++) {
    const x = xe[a * 3], y = xe[a * 3 + 1], z = xe[a * 3 + 2];
    const d0 = dN[a * 3], d1 = dN[a * 3 + 1], d2 = dN[a * 3 + 2];
    j00 += x * d0; j01 += x * d1; j02 += x * d2;
    j10 += y * d0; j11 += y * d1; j12 += y * d2;
    j20 += z * d0; j21 += z * d1; j22 += z * d2;
  }
  const c00 = j11 * j22 - j12 * j21, c01 = j12 * j20 - j10 * j22, c02 = j10 * j21 - j11 * j20;
  const det = j00 * c00 + j01 * c01 + j02 * c02;
  const inv = 1 / det;
  // (J⁻¹)_{ji}: row j = ξ_j, column i = x_i
  const i00 = c00 * inv, i01 = (j02 * j21 - j01 * j22) * inv, i02 = (j01 * j12 - j02 * j11) * inv;
  const i10 = c01 * inv, i11 = (j00 * j22 - j02 * j20) * inv, i12 = (j02 * j10 - j00 * j12) * inv;
  const i20 = c02 * inv, i21 = (j01 * j20 - j00 * j21) * inv, i22 = (j00 * j11 - j01 * j10) * inv;
  for (let a = 0; a < npe; a++) {
    const d0 = dN[a * 3], d1 = dN[a * 3 + 1], d2 = dN[a * 3 + 2];
    g[a * 3] = i00 * d0 + i10 * d1 + i20 * d2;
    g[a * 3 + 1] = i01 * d0 + i11 * d1 + i21 * d2;
    g[a * 3 + 2] = i02 * d0 + i12 * d1 + i22 * d2;
  }
  return det;
}

/** det J of a Tet10 at L (for the Jacobian-ratio quality check). */
export function tet10Jacobian(xe: Float64Array, L: Bary): number {
  const dN = new Float64Array(30);
  tet10dN(L, dN);
  let j00 = 0, j01 = 0, j02 = 0, j10 = 0, j11 = 0, j12 = 0, j20 = 0, j21 = 0, j22 = 0;
  for (let a = 0; a < 10; a++) {
    const x = xe[a * 3], y = xe[a * 3 + 1], z = xe[a * 3 + 2];
    j00 += x * dN[a * 3]; j01 += x * dN[a * 3 + 1]; j02 += x * dN[a * 3 + 2];
    j10 += y * dN[a * 3]; j11 += y * dN[a * 3 + 1]; j12 += y * dN[a * 3 + 2];
    j20 += z * dN[a * 3]; j21 += z * dN[a * 3 + 1]; j22 += z * dN[a * 3 + 2];
  }
  return j00 * (j11 * j22 - j12 * j21) - j01 * (j10 * j22 - j12 * j20) + j02 * (j10 * j21 - j11 * j20);
}

export interface Lame { lambda: number; mu: number }

export function lame(E: number, nu: number): Lame {
  return { lambda: (E * nu) / ((1 + nu) * (1 - 2 * nu)), mu: E / (2 * (1 + nu)) };
}

/**
 * Element stiffness (dense, (3·npe)², row-major, dof = node*3 + component).
 * K_{ai,bj} = ∫ λ g_a,i g_b,j + μ g_a,j g_b,i + μ δ_ij (g_a·g_b) dV.
 * Returns the element volume.
 */
export function elementStiffness(xe: Float64Array, npe: 4 | 10, m: Lame, Ke: Float64Array, ws: ElementWorkspace): number {
  const n = npe * 3;
  Ke.fill(0, 0, n * n);
  const { lambda, mu } = m;
  const pts = npe === 10 ? TET10_GAUSS : TET4_POINT;
  const w = npe === 10 ? TET10_GAUSS_W : 1 / 6;
  let vol = 0;
  for (const L of pts) {
    const det = shapeGradients(xe, npe, L, ws.g, ws.dN);
    const f = det * w;
    vol += f;
    const g = ws.g;
    for (let a = 0; a < npe; a++) {
      const ax = g[a * 3], ay = g[a * 3 + 1], az = g[a * 3 + 2];
      for (let b = a; b < npe; b++) {
        const bx = g[b * 3], by = g[b * 3 + 1], bz = g[b * 3 + 2];
        const dot = mu * (ax * bx + ay * by + az * bz);
        // 3×3 block (a,b)
        const k00 = f * (lambda * ax * bx + mu * ax * bx + dot);
        const k01 = f * (lambda * ax * by + mu * ay * bx);
        const k02 = f * (lambda * ax * bz + mu * az * bx);
        const k10 = f * (lambda * ay * bx + mu * ax * by);
        const k11 = f * (lambda * ay * by + mu * ay * by + dot);
        const k12 = f * (lambda * ay * bz + mu * az * by);
        const k20 = f * (lambda * az * bx + mu * ax * bz);
        const k21 = f * (lambda * az * by + mu * ay * bz);
        const k22 = f * (lambda * az * bz + mu * az * bz + dot);
        const r0 = a * 3 * n + b * 3, r1 = r0 + n, r2 = r1 + n;
        Ke[r0] += k00; Ke[r0 + 1] += k01; Ke[r0 + 2] += k02;
        Ke[r1] += k10; Ke[r1 + 1] += k11; Ke[r1 + 2] += k12;
        Ke[r2] += k20; Ke[r2 + 1] += k21; Ke[r2 + 2] += k22;
        if (b !== a) {
          // symmetric block (b,a) = (a,b)ᵀ
          const s0 = b * 3 * n + a * 3, s1 = s0 + n, s2 = s1 + n;
          Ke[s0] += k00; Ke[s0 + 1] += k10; Ke[s0 + 2] += k20;
          Ke[s1] += k01; Ke[s1 + 1] += k11; Ke[s1 + 2] += k21;
          Ke[s2] += k02; Ke[s2 + 1] += k12; Ke[s2 + 2] += k22;
        }
      }
    }
  }
  return vol;
}

const TET4_POINT: Bary[] = [[0.25, 0.25, 0.25, 0.25]];

export interface ElementWorkspace {
  g: Float64Array;
  dN: Float64Array;
  N: Float64Array;
}

export function makeWorkspace(): ElementWorkspace {
  return { g: new Float64Array(30), dN: new Float64Array(30), N: new Float64Array(10) };
}

/** Consistent nodal body-force vector: f_a = ∫ N_a b dV. Adds into fe (3·npe). */
export function elementBodyForce(xe: Float64Array, npe: 4 | 10, b: readonly [number, number, number], fe: Float64Array, ws: ElementWorkspace): void {
  if (npe === 4) {
    const det = shapeGradients(xe, 4, TET4_POINT[0], ws.g, ws.dN);
    const share = det / 6 / 4;
    for (let a = 0; a < 4; a++) { fe[a * 3] += share * b[0]; fe[a * 3 + 1] += share * b[1]; fe[a * 3 + 2] += share * b[2]; }
    return;
  }
  for (const L of TET10_GAUSS) {
    const det = shapeGradients(xe, 10, L, ws.g, ws.dN);
    tet10N(L, ws.N);
    const f = det * TET10_GAUSS_W;
    for (let a = 0; a < 10; a++) {
      const s = f * ws.N[a];
      fe[a * 3] += s * b[0]; fe[a * 3 + 1] += s * b[1]; fe[a * 3 + 2] += s * b[2];
    }
  }
}

/** Stress (sxx syy szz sxy syz szx) at L from element displacements ue (3·npe). */
export function elementStress(xe: Float64Array, npe: 4 | 10, ue: Float64Array, m: Lame, L: Bary, out: Float64Array, o: number, ws: ElementWorkspace): void {
  shapeGradients(xe, npe, npe === 10 ? L : TET4_POINT[0], ws.g, ws.dN);
  const g = ws.g;
  let exx = 0, eyy = 0, ezz = 0, gxy = 0, gyz = 0, gzx = 0;
  for (let a = 0; a < npe; a++) {
    const ux = ue[a * 3], uy = ue[a * 3 + 1], uz = ue[a * 3 + 2];
    const gx = g[a * 3], gy = g[a * 3 + 1], gz = g[a * 3 + 2];
    exx += ux * gx; eyy += uy * gy; ezz += uz * gz;
    gxy += ux * gy + uy * gx; gyz += uy * gz + uz * gy; gzx += uz * gx + ux * gz;
  }
  const tr = m.lambda * (exx + eyy + ezz);
  out[o] = tr + 2 * m.mu * exx;
  out[o + 1] = tr + 2 * m.mu * eyy;
  out[o + 2] = tr + 2 * m.mu * ezz;
  out[o + 3] = m.mu * gxy;
  out[o + 4] = m.mu * gyz;
  out[o + 5] = m.mu * gzx;
}

/** von Mises equivalent stress of (sxx syy szz sxy syz szx). */
export function vonMises(s: ArrayLike<number>, o = 0): number {
  const a = s[o], b = s[o + 1], c = s[o + 2], xy = s[o + 3], yz = s[o + 4], zx = s[o + 5];
  return Math.sqrt(0.5 * ((a - b) ** 2 + (b - c) ** 2 + (c - a) ** 2) + 3 * (xy * xy + yz * yz + zx * zx));
}

/**
 * Principal stresses s1 ≥ s2 ≥ s3 (closed-form trigonometric solution of the
 * characteristic cubic; Smith 1961, "Eigenvalues of a symmetric 3×3 matrix").
 */
export function principalStresses(s: ArrayLike<number>, o: number, out: Float64Array, oo: number): void {
  const a = s[o], b = s[o + 1], c = s[o + 2], xy = s[o + 3], yz = s[o + 4], zx = s[o + 5];
  const p1 = xy * xy + yz * yz + zx * zx;
  const q = (a + b + c) / 3;
  if (p1 <= 1e-30 * (a * a + b * b + c * c + 1e-300)) {
    const v = [a, b, c].sort((x, y) => y - x);
    out[oo] = v[0]; out[oo + 1] = v[1]; out[oo + 2] = v[2];
    return;
  }
  const p2 = (a - q) ** 2 + (b - q) ** 2 + (c - q) ** 2 + 2 * p1;
  const p = Math.sqrt(p2 / 6);
  const B00 = (a - q) / p, B11 = (b - q) / p, B22 = (c - q) / p, B01 = xy / p, B12 = yz / p, B02 = zx / p;
  const detB = B00 * (B11 * B22 - B12 * B12) - B01 * (B01 * B22 - B12 * B02) + B02 * (B01 * B12 - B11 * B02);
  const r = Math.max(-1, Math.min(1, detB / 2));
  const phi = Math.acos(r) / 3;
  const e1 = q + 2 * p * Math.cos(phi);
  const e3 = q + 2 * p * Math.cos(phi + (2 * Math.PI) / 3);
  out[oo] = e1;
  out[oo + 1] = 3 * q - e1 - e3;
  out[oo + 2] = e3;
}

// ── heat conduction ────────────────────────────────────────────────────────

/**
 * Element conductivity matrix (npe × npe, row-major): K_ab = ∫ k ∇N_a·∇N_b dV.
 * Returns the element volume.
 */
export function elementConductivity(xe: Float64Array, npe: 4 | 10, k: number, Ke: Float64Array, ws: ElementWorkspace): number {
  Ke.fill(0, 0, npe * npe);
  const pts = npe === 10 ? TET10_GAUSS : TET4_POINT;
  const w = npe === 10 ? TET10_GAUSS_W : 1 / 6;
  let vol = 0;
  for (const L of pts) {
    const det = shapeGradients(xe, npe, L, ws.g, ws.dN);
    const f = det * w;
    vol += f;
    const g = ws.g;
    for (let a = 0; a < npe; a++) {
      const ax = g[a * 3], ay = g[a * 3 + 1], az = g[a * 3 + 2];
      for (let b = a; b < npe; b++) {
        const v = f * k * (ax * g[b * 3] + ay * g[b * 3 + 1] + az * g[b * 3 + 2]);
        Ke[a * npe + b] += v;
        if (b !== a) Ke[b * npe + a] += v;
      }
    }
  }
  return vol;
}

/**
 * Consistent mass / capacity matrix per unit volume, ∫ N_a N_b dV / V, integrated exactly
 * with ∫ L1^a L2^b L3^c L4^d dV = 3! a! b! c! d! / (a+b+c+d+3)! · V
 * (Zienkiewicz, Taylor & Zhu 2013, eq. 6.41). Exact for straight-sided elements.
 */
function referenceMass(npe: 4 | 10): Float64Array {
  // shape functions as monomials in (L0..L3): [coef, e0, e1, e2, e3]
  type Mono = [number, number, number, number, number];
  const unit = (i: number) => { const e = [0, 0, 0, 0]; e[i] = 1; return e; };
  const polys: Mono[][] = [];
  if (npe === 4) {
    for (let i = 0; i < 4; i++) polys.push([[1, ...unit(i)] as Mono]);
  } else {
    for (let i = 0; i < 4; i++) {
      const sq = [0, 0, 0, 0]; sq[i] = 2;
      polys.push([[2, ...sq] as Mono, [-1, ...unit(i)] as Mono]);
    }
    for (const [i, j] of TET10_EDGES) {
      const e = [0, 0, 0, 0]; e[i] = 1; e[j] = 1;
      polys.push([[4, ...e] as Mono]);
    }
  }
  const fact = (n: number) => { let f = 1; for (let i = 2; i <= n; i++) f *= i; return f; };
  const M = new Float64Array(npe * npe);
  for (let a = 0; a < npe; a++) for (let b = 0; b < npe; b++) {
    let s = 0;
    for (const p of polys[a]) for (const q of polys[b]) {
      const e = [p[1] + q[1], p[2] + q[2], p[3] + q[3], p[4] + q[4]];
      s += p[0] * q[0] * (6 * fact(e[0]) * fact(e[1]) * fact(e[2]) * fact(e[3])) / fact(e[0] + e[1] + e[2] + e[3] + 3);
    }
    M[a * npe + b] = s;
  }
  return M;
}

const MASS_REF: Record<4 | 10, Float64Array> = { 4: referenceMass(4), 10: referenceMass(10) };

/** Consistent capacity matrix ρc ∫ N_a N_b dV using the corner-tet volume. */
export function elementCapacity(xe: Float64Array, npe: 4 | 10, rhoC: number, Ce: Float64Array): number {
  const ux = xe[3] - xe[0], uy = xe[4] - xe[1], uz = xe[5] - xe[2];
  const vx = xe[6] - xe[0], vy = xe[7] - xe[1], vz = xe[8] - xe[2];
  const wx = xe[9] - xe[0], wy = xe[10] - xe[1], wz = xe[11] - xe[2];
  const V = Math.abs(ux * (vy * wz - vz * wy) - uy * (vx * wz - vz * wx) + uz * (vx * wy - vy * wx)) / 6;
  const R = MASS_REF[npe];
  for (let i = 0; i < npe * npe; i++) Ce[i] = rhoC * V * R[i];
  return V;
}

/** Temperature gradient ∇T at L from element nodal temperatures. */
export function elementGradient(xe: Float64Array, npe: 4 | 10, te: Float64Array, L: Bary, out: Float64Array, ws: ElementWorkspace): void {
  shapeGradients(xe, npe, npe === 10 ? L : TET4_POINT[0], ws.g, ws.dN);
  let gx = 0, gy = 0, gz = 0;
  for (let a = 0; a < npe; a++) { gx += te[a] * ws.g[a * 3]; gy += te[a] * ws.g[a * 3 + 1]; gz += te[a] * ws.g[a * 3 + 2]; }
  out[0] = gx; out[1] = gy; out[2] = gz;
}

/**
 * Thermal load of an initial strain ε₀ = α ΔT I:  f_a = ∫ Bᵀ D ε₀ dV  =  ∫ (3λ+2μ) α ΔT ∇N_a dV
 * (Zienkiewicz, Taylor & Zhu 2013, §6.2.4). Adds into fe (3·npe). te = nodal temperatures.
 */
export function elementThermalLoad(xe: Float64Array, npe: 4 | 10, te: Float64Array, tRef: number, alpha: number, m: Lame, fe: Float64Array, ws: ElementWorkspace): void {
  const beta = (3 * m.lambda + 2 * m.mu) * alpha;
  const pts = npe === 10 ? TET10_GAUSS : TET4_POINT;
  const w = npe === 10 ? TET10_GAUSS_W : 1 / 6;
  for (const L of pts) {
    const det = shapeGradients(xe, npe, L, ws.g, ws.dN);
    let T = 0;
    if (npe === 10) { tet10N(L, ws.N); for (let a = 0; a < 10; a++) T += ws.N[a] * te[a]; }
    else T = 0.25 * (te[0] + te[1] + te[2] + te[3]);
    const s = beta * (T - tRef) * det * w;
    for (let a = 0; a < npe; a++) { fe[a * 3] += s * ws.g[a * 3]; fe[a * 3 + 1] += s * ws.g[a * 3 + 1]; fe[a * 3 + 2] += s * ws.g[a * 3 + 2]; }
  }
}
