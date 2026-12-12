/**
 * MEP Studio — fluid-flow and hashing primitives (pure).
 *
 * Darcy–Weisbach with the Colebrook–White friction factor (Colebrook 1939,
 * J. ICE 11:133), Swamee–Jain explicit start (ASCE J. Hydraulics 1976).
 * Hazen–Williams in the form used by EN 12845:2015 §13.2.2.
 */

export const AIR = { rho: 1.2, nu: 1.5e-5, cp: 1005 } as const; // 20 °C, 101.325 kPa
export const G = 9.81;

/** Water properties at the given mean temperature (IAPWS-IF97 tabulated, 5–70 °C, linearised segments). */
export function water(t_c: number): { rho: number; nu: number; cp: number } {
  const pts: [number, number, number][] = [
    // T, rho, kinematic viscosity
    [5, 999.9, 1.519e-6],
    [10, 999.7, 1.306e-6],
    [20, 998.2, 1.004e-6],
    [40, 992.2, 0.658e-6],
    [50, 988.0, 0.553e-6],
    [60, 983.2, 0.474e-6],
    [70, 977.8, 0.413e-6],
  ];
  const t = Math.min(70, Math.max(5, t_c));
  let i = 0;
  while (i < pts.length - 2 && t > pts[i + 1][0]) i++;
  const [t0, r0, n0] = pts[i];
  const [t1, r1, n1] = pts[i + 1];
  const w = (t - t0) / (t1 - t0);
  return { rho: r0 + w * (r1 - r0), nu: n0 + w * (n1 - n0), cp: 4186 };
}

/** Darcy friction factor (Colebrook–White, iterated; laminar 64/Re). */
export function darcyFriction(re: number, relRough: number): number {
  if (re <= 0) return 0;
  if (re < 2300) return 64 / re;
  let f = 0.25 / Math.pow(Math.log10(relRough / 3.7 + 5.74 / Math.pow(re, 0.9)), 2);
  for (let i = 0; i < 30; i++) {
    const rhs = -2 * Math.log10(relRough / 3.7 + 2.51 / (re * Math.sqrt(f)));
    const next = 1 / (rhs * rhs);
    if (Math.abs(next - f) < 1e-10) return next;
    f = next;
  }
  return f;
}

export interface FlowState {
  velocity_ms: number;
  re: number;
  f: number;
  /** pressure gradient, Pa/m */
  r_paPerM: number;
}

/** Flow in a circular conduit of hydraulic diameter d. */
export function conduitFlow(q_m3s: number, d_m: number, area_m2: number, rough_mm: number, rho: number, nu: number): FlowState {
  const v = q_m3s / area_m2;
  const re = (v * d_m) / nu;
  const f = darcyFriction(re, rough_mm / 1000 / d_m);
  return { velocity_ms: v, re, f, r_paPerM: (f / d_m) * ((rho * v * v) / 2) };
}

export const circleArea = (d_m: number) => (Math.PI * d_m * d_m) / 4;

/**
 * Equivalent round diameter of a rectangular duct for equal friction and flow —
 * Huebscher (1948), ASHRAE Fundamentals 2021 ch.21 Eq. 25: De = 1.30·(ab)^0.625/(a+b)^0.25.
 */
export function huebscherDe(a: number, b: number): number {
  return (1.3 * Math.pow(a * b, 0.625)) / Math.pow(a + b, 0.25);
}

/**
 * Hazen–Williams loss, bar/m — EN 12845:2015 §13.2.2:
 * p = 6.05·10⁵ · Q^1.85 / (C^1.85 · d^4.87), Q in l/min, d in mm.
 */
export function hazenWilliams_barPerM(q_lmin: number, d_mm: number, c = 120): number {
  return (6.05e5 * Math.pow(q_lmin, 1.85)) / (Math.pow(c, 1.85) * Math.pow(d_mm, 4.87));
}

// ── SHA-256 (FIPS 180-4), synchronous so engines stay pure and worker-safe ──
const K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01,
  0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc,
  0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08,
  0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

export function sha256Hex(text: string): string {
  const bytes = new TextEncoder().encode(text);
  const bitLen = bytes.length * 8;
  const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
  padded.set(bytes);
  padded[bytes.length] = 0x80;
  const view = new DataView(padded.buffer);
  view.setUint32(padded.length - 8, Math.floor(bitLen / 0x100000000));
  view.setUint32(padded.length - 4, bitLen >>> 0);
  const h = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const w = new Uint32Array(64);
  const rotr = (x: number, n: number) => (x >>> n) | (x << (32 - n));
  for (let off = 0; off < padded.length; off += 64) {
    for (let i = 0; i < 16; i++) w[i] = view.getUint32(off + i * 4);
    for (let i = 16; i < 64; i++) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }
    let [a, b, c, d, e, f, g, hh] = h;
    for (let i = 0; i < 64; i++) {
      const S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const t1 = (hh + S1 + ch + K[i] + w[i]) >>> 0;
      const S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const t2 = (S0 + maj) >>> 0;
      hh = g;
      g = f;
      f = e;
      e = (d + t1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) >>> 0;
    }
    h[0] += a; h[1] += b; h[2] += c; h[3] += d; h[4] += e; h[5] += f; h[6] += g; h[7] += hh;
  }
  return Array.from(h, (x) => x.toString(16).padStart(8, '0')).join('');
}
