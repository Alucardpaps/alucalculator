/**
 * Advanced Part Studio feature builders: Shell, Loft, Coil (helix / spiral) and the
 * sheet-metal Base Flange. Pure geometry — every builder returns raw triangle soup
 * (millimetres); `features.ts` normalises winding and runs the CSG.
 *
 * Methodology:
 *  - Shell: mitered planar offset (each vertex moves to the intersection of its offset
 *    face planes) — Heuristic Tier, regression-tested in src/tests/part-advanced-features.test.ts.
 *  - Coil spring rate: EN 13906-1:2013 §9.2, R = G·d⁴ / (8·D³·n) — Normative Tier.
 *  - Sheet metal developed length: DIN 6935:2011-10 bend allowance
 *    BA = π·β/180·(R + k·t) with the DIN 6935 k table — Normative Tier.
 */
import * as THREE from 'three';
import { calcSheetMetalBA, lookupSheetMetalKFactor } from '@/design-studio/sheetMetalEngine';

type P2 = { x: number; y: number };

const tri = (out: number[], a: THREE.Vector3, b: THREE.Vector3, c: THREE.Vector3) => {
  out.push(a.x, a.y, a.z, b.x, b.y, b.z, c.x, c.y, c.z);
};

const soup = (pos: number[]) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  return g;
};

// ───────────────────────────── Shell ─────────────────────────────

export type ShellFace = '+X' | '-X' | '+Y' | '-Y' | '+Z' | '-Z';

export const SHELL_FACE_DIRS: Record<ShellFace, THREE.Vector3> = {
  '+X': new THREE.Vector3(1, 0, 0), '-X': new THREE.Vector3(-1, 0, 0),
  '+Y': new THREE.Vector3(0, 1, 0), '-Y': new THREE.Vector3(0, -1, 0),
  '+Z': new THREE.Vector3(0, 0, 1), '-Z': new THREE.Vector3(0, 0, -1),
};

/** Minimum-norm displacement d with nᵢ·d = bᵢ for up to three independent planes. */
function solvePlanes(ns: THREE.Vector3[], bs: number[]): THREE.Vector3 {
  if (ns.length === 1) return ns[0].clone().multiplyScalar(bs[0]);
  if (ns.length === 2) {
    const g = ns[0].dot(ns[1]);
    const det = 1 - g * g;
    const a = (bs[0] - g * bs[1]) / det;
    const c = (bs[1] - g * bs[0]) / det;
    return ns[0].clone().multiplyScalar(a).addScaledVector(ns[1], c);
  }
  const [n0, n1, n2] = ns;
  const c12 = new THREE.Vector3().crossVectors(n1, n2);
  const c20 = new THREE.Vector3().crossVectors(n2, n0);
  const c01 = new THREE.Vector3().crossVectors(n0, n1);
  const det = n0.dot(c12);
  return c12.multiplyScalar(bs[0]).addScaledVector(c20, bs[1]).addScaledVector(c01, bs[2]).divideScalar(det);
}

/**
 * Inner solid of a shell: every vertex is moved to the intersection of its adjacent face
 * planes offset inwards by `thickness`. Planes facing an open direction are instead pushed
 * outwards by `pad`, so subtracting the result also removes that face (SolidWorks
 * "faces to remove"). T-junction vertices left by CSG pick up the planes of every triangle
 * they lie on, so the offset surface stays watertight.
 */
export function shellInnerSolid(g: THREE.BufferGeometry, thickness: number, openDirs: THREE.Vector3[], pad: number): THREE.BufferGeometry | null {
  const src = g.index ? g.toNonIndexed() : g;
  const pos = src.getAttribute('position');
  const triN = pos.count / 3;
  if (!triN || !(thickness > 0)) return null;

  src.computeBoundingBox();
  const bb = src.boundingBox!;
  const size = bb.getSize(new THREE.Vector3());
  const scale = Math.max(size.x, size.y, size.z, 1e-6);
  const eps = scale * 1e-5;

  // per-triangle plane + spatial grid for the "vertex lies on triangle" query
  const tris: THREE.Triangle[] = [];
  const normals: THREE.Vector3[] = [];
  const cell = scale / 24;
  const grid = new Map<string, number[]>();
  const key = (x: number, y: number, z: number) => `${x},${y},${z}`;
  const ci = (v: number, o: number) => Math.floor((v - o) / cell);
  for (let i = 0; i < triN; i++) {
    const a = new THREE.Vector3().fromBufferAttribute(pos, 3 * i);
    const b = new THREE.Vector3().fromBufferAttribute(pos, 3 * i + 1);
    const c = new THREE.Vector3().fromBufferAttribute(pos, 3 * i + 2);
    const t = new THREE.Triangle(a, b, c);
    const n = t.getNormal(new THREE.Vector3());
    tris.push(t);
    normals.push(n);
    if (n.lengthSq() < 0.5) continue; // degenerate sliver
    const lo = new THREE.Vector3(Math.min(a.x, b.x, c.x), Math.min(a.y, b.y, c.y), Math.min(a.z, b.z, c.z));
    const hi = new THREE.Vector3(Math.max(a.x, b.x, c.x), Math.max(a.y, b.y, c.y), Math.max(a.z, b.z, c.z));
    for (let x = ci(lo.x - eps, bb.min.x); x <= ci(hi.x + eps, bb.min.x); x++)
      for (let y = ci(lo.y - eps, bb.min.y); y <= ci(hi.y + eps, bb.min.y); y++)
        for (let z = ci(lo.z - eps, bb.min.z); z <= ci(hi.z + eps, bb.min.z); z++) {
          const k = key(x, y, z);
          const list = grid.get(k);
          if (list) list.push(i); else grid.set(k, [i]);
        }
  }

  const cosSame = Math.cos((0.5 * Math.PI) / 180);
  const moved = new Map<string, THREE.Vector3>();
  const closest = new THREE.Vector3();
  const offsetOf = (p: THREE.Vector3): THREE.Vector3 => {
    const vk = `${Math.round(p.x / eps)},${Math.round(p.y / eps)},${Math.round(p.z / eps)}`;
    const hit = moved.get(vk);
    if (hit) return hit;
    const cand = grid.get(key(ci(p.x, bb.min.x), ci(p.y, bb.min.y), ci(p.z, bb.min.z))) || [];
    const planes: { n: THREE.Vector3; b: number }[] = [];
    for (const i of cand) {
      const n = normals[i];
      if (n.lengthSq() < 0.5) continue;
      tris[i].closestPointToPoint(p, closest);
      if (closest.distanceToSquared(p) > eps * eps * 4) continue;
      if (planes.some((q) => q.n.dot(n) > cosSame)) continue;
      const open = openDirs.some((d) => d.dot(n) > 0.999);
      planes.push({ n, b: open ? pad : -thickness });
    }
    let d = new THREE.Vector3();
    if (planes.length) {
      // pick up to three well-conditioned planes: first, most different, most independent
      const pick = [planes[0]];
      let best = -1, bestV = 1 - 1e-6;
      planes.forEach((q, i) => { const v = Math.abs(q.n.dot(pick[0].n)); if (v < bestV) { bestV = v; best = i; } });
      if (best >= 0) pick.push(planes[best]);
      if (pick.length === 2) {
        const axis = new THREE.Vector3().crossVectors(pick[0].n, pick[1].n);
        let b3 = -1, b3v = 1e-3;
        planes.forEach((q, i) => { const v = Math.abs(q.n.dot(axis)); if (v > b3v) { b3v = v; b3 = i; } });
        if (b3 >= 0) pick.push(planes[b3]);
      }
      d = solvePlanes(pick.map((q) => q.n), pick.map((q) => q.b));
      const lim = 6 * Math.max(thickness, pad);
      if (d.length() > lim) d.setLength(lim);
    }
    const out = p.clone().add(d);
    moved.set(vk, out);
    return out;
  };

  const out: number[] = [];
  const v = new THREE.Vector3();
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const m = offsetOf(v);
    out.push(m.x, m.y, m.z);
  }
  return soup(out);
}

// ───────────────────────────── Loft ─────────────────────────────

function resampleLoop(loop: THREE.Vector3[], m: number): THREE.Vector3[] {
  const n = loop.length;
  const cum = [0];
  for (let i = 0; i < n; i++) cum.push(cum[i] + loop[i].distanceTo(loop[(i + 1) % n]));
  const L = cum[n];
  const res: THREE.Vector3[] = [];
  let seg = 0;
  for (let k = 0; k < m; k++) {
    const s = (L * k) / m;
    while (seg < n - 1 && cum[seg + 1] < s) seg++;
    const t = (s - cum[seg]) / Math.max(1e-12, cum[seg + 1] - cum[seg]);
    res.push(loop[seg].clone().lerp(loop[(seg + 1) % n], t));
  }
  return res;
}

const centroidOf = (pts: THREE.Vector3[]) => pts.reduce((a, p) => a.add(p), new THREE.Vector3()).divideScalar(pts.length);

function newellNormal(pts: THREE.Vector3[]) {
  const n = new THREE.Vector3();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    n.x += (a.y - b.y) * (a.z + b.z);
    n.y += (a.z - b.z) * (a.x + b.x);
    n.z += (a.x - b.x) * (a.y + b.y);
  }
  return n.normalize();
}

function capTriangles(out: number[], loop: THREE.Vector3[], outward: THREE.Vector3) {
  const n = newellNormal(loop);
  const x = new THREE.Vector3().subVectors(loop[1], loop[0]);
  x.addScaledVector(n, -x.dot(n)).normalize();
  const y = new THREE.Vector3().crossVectors(n, x);
  const c = loop[0];
  const flat = loop.map((p) => new THREE.Vector2(p.clone().sub(c).dot(x), p.clone().sub(c).dot(y)));
  for (const [i, j, k] of THREE.ShapeUtils.triangulateShape(flat, [])) {
    const a = loop[i], b = loop[j], d = loop[k];
    const tn = new THREE.Vector3().subVectors(b, a).cross(new THREE.Vector3().subVectors(d, a));
    if (tn.dot(outward) >= 0) tri(out, a, b, d); else tri(out, a, d, b);
  }
}

/**
 * Ruled loft through closed section loops (world space, in loft order). Sections are
 * resampled by arc length to the same count, oriented consistently and start-aligned to
 * minimise twist (SolidWorks "connectors" picked automatically).
 */
export function loftSolid(loops: THREE.Vector3[][], samples = 72): THREE.BufferGeometry | null {
  if (loops.length < 2 || loops.some((l) => l.length < 3)) return null;
  const cents = loops.map(centroidOf);
  const D = new THREE.Vector3().subVectors(cents[cents.length - 1], cents[0]);
  if (D.lengthSq() < 1e-12) return null;
  D.normalize();

  const secs = loops.map((l) => {
    const r = resampleLoop(l, samples);
    return newellNormal(r).dot(D) < 0 ? r.reverse() : r;
  });
  for (let i = 1; i < secs.length; i++) {
    const prev = secs[i - 1], cur = secs[i];
    const cp = cents[i - 1], cc = cents[i];
    let bestS = 0, bestE = Infinity;
    for (let s = 0; s < samples; s++) {
      let e = 0;
      for (let j = 0; j < samples; j += 3) e += cur[(j + s) % samples].clone().sub(cc).distanceToSquared(prev[j].clone().sub(cp));
      if (e < bestE) { bestE = e; bestS = s; }
    }
    secs[i] = cur.slice(bestS).concat(cur.slice(0, bestS));
  }

  const out: number[] = [];
  for (let i = 0; i < secs.length - 1; i++) {
    const A = secs[i], B = secs[i + 1];
    for (let j = 0; j < samples; j++) {
      const a = A[j], b = A[(j + 1) % samples], c = B[(j + 1) % samples], d = B[j];
      tri(out, a, b, c);
      tri(out, a, c, d);
    }
  }
  capTriangles(out, secs[0], D.clone().negate());
  capTriangles(out, secs[secs.length - 1], D);
  return soup(out);
}

// ───────────────────────────── Coil (helix / spiral) ─────────────────────────────

export interface CoilParams {
  mode: 'helix' | 'spiral';
  /** mean coil radius (helix) or start radius (spiral), mm */
  radius: number;
  /** axial pitch (helix) or radial growth per turn (spiral), mm */
  pitch: number;
  turns: number;
  /** wire / section diameter, mm */
  wireDiameter: number;
  /** helix taper half-angle, degrees (positive = widening) */
  taperDeg?: number;
  leftHand?: boolean;
}

export function coilValidation(p: CoilParams): string | null {
  if (!(p.radius > 0) || !(p.pitch > 0) || !(p.turns > 0) || !(p.wireDiameter > 0)) return 'coil-params';
  if (p.wireDiameter >= p.pitch) return 'coil-pitch';
  if (p.mode === 'helix' && p.wireDiameter / 2 >= p.radius) return 'coil-radius';
  return null;
}

/** Closed circular-section tube swept along a helix (local +Z axis) or a planar Archimedean spiral. */
export function coilSolid(p: CoilParams): THREE.BufferGeometry | null {
  if (coilValidation(p)) return null;
  const hand = p.leftHand ? -1 : 1;
  const tanT = Math.tan(((p.taperDeg || 0) * Math.PI) / 180);
  const total = p.turns * 2 * Math.PI;
  const steps = Math.min(4000, Math.max(24, Math.ceil(p.turns * 64)));
  const S = 16;
  const rw = p.wireDiameter / 2;

  const center = (th: number) => {
    const z = p.mode === 'helix' ? (p.pitch * th) / (2 * Math.PI) : 0;
    const R = p.mode === 'helix' ? p.radius + z * tanT : p.radius + (p.pitch * th) / (2 * Math.PI);
    return new THREE.Vector3(R * Math.cos(th), hand * R * Math.sin(th), z);
  };

  const rings: THREE.Vector3[][] = [];
  for (let i = 0; i <= steps; i++) {
    const th = (total * i) / steps;
    const c = center(th);
    const T = center(th + 1e-4).sub(center(th - 1e-4)).normalize();
    const radial = new THREE.Vector3(Math.cos(th), hand * Math.sin(th), 0);
    const N = radial.addScaledVector(T, -radial.dot(T)).normalize();
    const B = new THREE.Vector3().crossVectors(T, N);
    const ring: THREE.Vector3[] = [];
    for (let k = 0; k < S; k++) {
      const a = (2 * Math.PI * k) / S;
      ring.push(c.clone().addScaledVector(N, rw * Math.cos(a)).addScaledVector(B, rw * Math.sin(a)));
    }
    rings.push(ring);
  }

  const out: number[] = [];
  for (let i = 0; i < steps; i++) {
    const A = rings[i], Bn = rings[i + 1];
    for (let k = 0; k < S; k++) {
      const a = A[k], b = A[(k + 1) % S], c = Bn[(k + 1) % S], d = Bn[k];
      tri(out, a, c, b);
      tri(out, a, d, c);
    }
  }
  const capFan = (ring: THREE.Vector3[], flip: boolean) => {
    const c = centroidOf(ring);
    for (let k = 0; k < S; k++) {
      const a = ring[k], b = ring[(k + 1) % S];
      if (flip) tri(out, c, b, a); else tri(out, c, a, b);
    }
  };
  capFan(rings[0], false);
  capFan(rings[steps], true);
  return soup(out);
}

/**
 * EN 13906-1 helical compression spring rate R = G·d⁴ / (8·D³·n) [N/mm] with D the mean
 * coil diameter and n the active turns. G defaults to 81 500 MPa (patented spring wire,
 * EN 10270-1).
 */
export function springRateEN13906(wireDiameter: number, meanDiameter: number, activeTurns: number, G = 81500): { rate: number; index: number } {
  const rate = (G * wireDiameter ** 4) / (8 * meanDiameter ** 3 * Math.max(0.5, activeTurns));
  return { rate, index: meanDiameter / wireDiameter };
}

// ───────────────────────────── Sheet metal base flange ─────────────────────────────

export interface SheetMetalBend {
  /** bend angle β (deviation from straight), degrees */
  angle: number;
  /** bend allowance per DIN 6935, mm */
  ba: number;
}

export interface BaseFlangeResult {
  /** closed outline of the folded section (sketch coords) */
  outline: P2[];
  /** DIN 6935 developed (flat blank) length, mm */
  developedLength: number;
  kFactor: number;
  bends: SheetMetalBend[];
  /** flat strip outline when `flat` is requested */
  flatOutline: P2[];
}

/**
 * Folds an open polyline (sketch lines) into a sheet-metal section: thickness `t` on the
 * chosen side of the sketch, every corner rounded to inner radius `R` (SolidWorks Base
 * Flange). Returns null with an error code when a radius does not fit its segments.
 */
export function baseFlangeSection(
  chain: P2[],
  t: number,
  R: number,
  side: 'left' | 'right' | 'mid',
  kOverride?: number,
): { result: BaseFlangeResult | null; error?: string } {
  if (chain.length < 2 || !(t > 0) || !(R >= 0)) return { result: null, error: 'sm-params' };
  const h0 = side === 'left' ? t / 2 : side === 'right' ? -t / 2 : 0;
  const Rm = R + t / 2;
  const kFactor = kOverride && kOverride > 0 ? kOverride : lookupSheetMetalKFactor(R / t);

  const dirs: P2[] = [];
  const lens: number[] = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const dx = chain[i + 1].x - chain[i].x, dy = chain[i + 1].y - chain[i].y;
    const L = Math.hypot(dx, dy);
    if (L < 1e-9) return { result: null, error: 'sm-params' };
    dirs.push({ x: dx / L, y: dy / L });
    lens.push(L);
  }
  const left = (d: P2): P2 => ({ x: -d.y, y: d.x });

  // midline = sketch chain shifted by h0; corners become the intersections of offset lines
  const mid: P2[] = [];
  mid.push({ x: chain[0].x + left(dirs[0]).x * h0, y: chain[0].y + left(dirs[0]).y * h0 });
  for (let i = 1; i < chain.length - 1; i++) {
    const u = dirs[i - 1], v = dirs[i];
    const nu = left(u), nv = left(v);
    const cross = u.x * v.y - u.y * v.x;
    if (Math.abs(cross) < 1e-9) { mid.push({ x: chain[i].x + nu.x * h0, y: chain[i].y + nu.y * h0 }); continue; }
    // P + nu*h0 + s*u = P + nv*h0 + r*v → solve s
    const wx = (nv.x - nu.x) * h0, wy = (nv.y - nu.y) * h0;
    const s = (wx * v.y - wy * v.x) / cross;
    mid.push({ x: chain[i].x + nu.x * h0 + u.x * s, y: chain[i].y + nu.y * h0 + u.y * s });
  }
  const lastD = dirs[dirs.length - 1];
  mid.push({ x: chain[chain.length - 1].x + left(lastD).x * h0, y: chain[chain.length - 1].y + left(lastD).y * h0 });

  // fillet each interior corner with the mid-surface radius Rm
  type Sample = { p: P2; n: P2 };
  const samples: Sample[] = [];
  const bends: SheetMetalBend[] = [];
  const midLens = dirs.map((_, i) => Math.hypot(mid[i + 1].x - mid[i].x, mid[i + 1].y - mid[i].y));
  const tanD: number[] = new Array(chain.length).fill(0);
  const angles: number[] = new Array(chain.length).fill(0);
  for (let i = 1; i < chain.length - 1; i++) {
    const u = dirs[i - 1], v = dirs[i];
    const beta = Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y)));
    if (beta > (179 * Math.PI) / 180) return { result: null, error: 'sm-fold-back' };
    angles[i] = beta;
    tanD[i] = Rm * Math.tan(beta / 2);
  }
  for (let i = 0; i < dirs.length; i++) {
    if (tanD[i] + tanD[i + 1] > midLens[i] + 1e-6) return { result: null, error: 'sm-radius' };
  }

  let straight = 0;
  samples.push({ p: mid[0], n: left(dirs[0]) });
  for (let i = 1; i < chain.length - 1; i++) {
    const u = dirs[i - 1], v = dirs[i];
    const beta = angles[i];
    const t1 = { x: mid[i].x - u.x * tanD[i], y: mid[i].y - u.y * tanD[i] };
    samples.push({ p: t1, n: left(u) });
    if (beta < 1e-6) continue;
    const turn = Math.sign(u.x * v.y - u.y * v.x); // +1 left turn
    const nu = left(u);
    const c = { x: t1.x + nu.x * Rm * turn, y: t1.y + nu.y * Rm * turn };
    const a0 = Math.atan2(t1.y - c.y, t1.x - c.x);
    const segs = Math.max(4, Math.ceil(beta / ((7.5 * Math.PI) / 180)));
    for (let k = 1; k <= segs; k++) {
      const a = a0 + turn * (beta * k) / segs;
      const p = { x: c.x + Rm * Math.cos(a), y: c.y + Rm * Math.sin(a) };
      // radial unit vector; the left normal of the travel direction points to the centre on left turns
      const radial = { x: Math.cos(a), y: Math.sin(a) };
      samples.push({ p, n: turn > 0 ? { x: -radial.x, y: -radial.y } : radial });
    }
    const angleDeg = (beta * 180) / Math.PI;
    bends.push({ angle: angleDeg, ba: calcSheetMetalBA(angleDeg, Math.max(R, 0.1), kFactor, t) });
  }
  samples.push({ p: mid[mid.length - 1], n: left(lastD) });
  for (let i = 0; i < dirs.length; i++) straight += midLens[i] - tanD[i] - tanD[i + 1];

  const ht = t / 2;
  const leftSide = samples.map((s) => ({ x: s.p.x + s.n.x * ht, y: s.p.y + s.n.y * ht }));
  const rightSide = samples.map((s) => ({ x: s.p.x - s.n.x * ht, y: s.p.y - s.n.y * ht })).reverse();
  const outline = dedupe([...leftSide, ...rightSide]);

  const developedLength = straight + bends.reduce((a, b) => a + b.ba, 0);
  const d0 = dirs[0], n0 = left(d0), s0 = mid[0];
  const flatOutline = [
    { x: s0.x + n0.x * ht, y: s0.y + n0.y * ht },
    { x: s0.x - n0.x * ht, y: s0.y - n0.y * ht },
    { x: s0.x - n0.x * ht + d0.x * developedLength, y: s0.y - n0.y * ht + d0.y * developedLength },
    { x: s0.x + n0.x * ht + d0.x * developedLength, y: s0.y + n0.y * ht + d0.y * developedLength },
  ];
  return { result: { outline, developedLength, kFactor, bends, flatOutline } };
}

function dedupe(pts: P2[]): P2[] {
  const out: P2[] = [];
  for (const p of pts) {
    const q = out[out.length - 1];
    if (!q || Math.hypot(p.x - q.x, p.y - q.y) > 1e-7) out.push(p);
  }
  if (out.length > 2 && Math.hypot(out[0].x - out[out.length - 1].x, out[0].y - out[out.length - 1].y) < 1e-7) out.pop();
  return out;
}

/**
 * Orders the non-construction sketch lines into one chain. Returns `closed: true` for a
 * loop (a base-flange plate) and null when the lines branch or are disconnected.
 */
export function lineChain(
  lines: { p1: string; p2: string }[],
  points: Record<string, P2>,
): { pts: P2[]; closed: boolean } | null {
  if (!lines.length) return null;
  const adj = new Map<string, string[]>();
  const add = (a: string, b: string) => { const l = adj.get(a); if (l) l.push(b); else adj.set(a, [b]); };
  for (const l of lines) { add(l.p1, l.p2); add(l.p2, l.p1); }
  for (const v of adj.values()) if (v.length > 2) return null;
  const ends = [...adj.entries()].filter(([, v]) => v.length === 1).map(([k]) => k);
  const closed = ends.length === 0;
  if (!closed && ends.length !== 2) return null;
  const start = closed ? lines[0].p1 : ends[0];
  const order = [start];
  let prev = '', cur = start;
  for (;;) {
    const next = (adj.get(cur) || []).find((n) => n !== prev);
    if (!next || next === start) break;
    order.push(next);
    prev = cur; cur = next;
    if (order.length > lines.length + 1) return null;
  }
  if (order.length !== (closed ? lines.length : lines.length + 1)) return null;
  const pts = order.map((id) => points[id]);
  if (pts.some((p) => !p)) return null;
  return { pts: pts.map((p) => ({ x: p.x, y: p.y })), closed };
}
