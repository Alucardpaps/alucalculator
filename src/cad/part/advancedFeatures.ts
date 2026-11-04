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
/** A face removed by Shell: every triangle with outward normal `n` and, when `d` is set,
 * lying in the plane n·p = d (a face picked in the viewport). */
export interface ShellOpenPlane { n: THREE.Vector3; d?: number }

export function shellInnerSolid(g: THREE.BufferGeometry, thickness: number, openPlanes: ShellOpenPlane[], pad: number): THREE.BufferGeometry | null {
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
  const planeTol = Math.max(eps * 10, 1e-3);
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
      const a = tris[i].a;
      const open = openPlanes.some((q) => q.n.dot(n) > 0.999 && (q.d === undefined || Math.abs(q.n.dot(a) - q.d) < planeTol));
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

/** Piece of the folded mid-surface trace, addressed by its flat (developed) coordinate s. */
export type MidPiece =
  | { kind: 'line'; p: P2; d: P2; s0: number; len: number; seg: number }
  | { kind: 'arc'; c: P2; r: number; a0: number; turn: number; beta: number; s0: number; len: number; vertex: number };

export interface BaseFlangeResult {
  /** closed outline of the folded section (sketch coords) */
  outline: P2[];
  /** DIN 6935 developed (flat blank) length, mm */
  developedLength: number;
  kFactor: number;
  bends: SheetMetalBend[];
  /** flat strip outline when `flat` is requested */
  flatOutline: P2[];
  /** mid-surface trace: straight runs and bend arcs, each mapped to its flat length */
  pieces: MidPiece[];
}

/**
 * Folds an open polyline (sketch lines) into a sheet-metal section: thickness `t` on the
 * chosen side of the sketch, every corner rounded to inner radius `R` (SolidWorks Base
 * Flange). `radii` overrides the inner radius per chain vertex (hems). Returns null with an
 * error code when a radius does not fit its segments.
 */
export function baseFlangeSection(
  chain: P2[],
  t: number,
  R: number,
  side: 'left' | 'right' | 'mid',
  kOverride?: number,
  radii?: number[],
): { result: BaseFlangeResult | null; error?: string } {
  if (chain.length < 2 || !(t > 0) || !(R >= 0)) return { result: null, error: 'sm-params' };
  const h0 = side === 'left' ? t / 2 : side === 'right' ? -t / 2 : 0;
  const kOf = (r: number) => (kOverride && kOverride > 0 ? kOverride : lookupSheetMetalKFactor(r / t));
  const kFactor = kOf(R);
  const rAt = (i: number) => Math.max(0, radii?.[i] ?? R);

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

  const midLens = dirs.map((_, i) => Math.hypot(mid[i + 1].x - mid[i].x, mid[i + 1].y - mid[i].y));
  const tanD: number[] = new Array(chain.length).fill(0);
  const angles: number[] = new Array(chain.length).fill(0);
  const rms: number[] = new Array(chain.length).fill(0);
  for (let i = 1; i < chain.length - 1; i++) {
    const u = dirs[i - 1], v = dirs[i];
    const beta = Math.acos(Math.max(-1, Math.min(1, u.x * v.x + u.y * v.y)));
    if (beta > (179 * Math.PI) / 180) return { result: null, error: 'sm-fold-back' };
    angles[i] = beta;
    rms[i] = rAt(i) + t / 2;
    tanD[i] = rms[i] * Math.tan(beta / 2);
  }
  for (let i = 0; i < dirs.length; i++) {
    if (tanD[i] + tanD[i + 1] > midLens[i] + 1e-6) return { result: null, error: 'sm-radius' };
  }

  // walk the trace: straight run of every segment, then the arc of the following corner
  type Sample = { p: P2; n: P2 };
  const samples: Sample[] = [];
  const bends: SheetMetalBend[] = [];
  const pieces: MidPiece[] = [];
  let sCur = 0;
  samples.push({ p: mid[0], n: left(dirs[0]) });
  for (let i = 0; i < dirs.length; i++) {
    const u = dirs[i];
    const p = { x: mid[i].x + u.x * tanD[i], y: mid[i].y + u.y * tanD[i] };
    const len = Math.max(0, midLens[i] - tanD[i] - tanD[i + 1]);
    pieces.push({ kind: 'line', p, d: u, s0: sCur, len, seg: i });
    sCur += len;
    const j = i + 1;
    if (j >= chain.length - 1) break;
    const v = dirs[j];
    const beta = angles[j];
    const t1 = { x: mid[j].x - u.x * tanD[j], y: mid[j].y - u.y * tanD[j] };
    samples.push({ p: t1, n: left(u) });
    if (beta < 1e-6) continue;
    const Rm = rms[j];
    const turn = Math.sign(u.x * v.y - u.y * v.x); // +1 left turn
    const nu = left(u);
    const c = { x: t1.x + nu.x * Rm * turn, y: t1.y + nu.y * Rm * turn };
    const a0 = Math.atan2(t1.y - c.y, t1.x - c.x);
    const segs = Math.max(4, Math.ceil(beta / ((7.5 * Math.PI) / 180)));
    for (let k = 1; k <= segs; k++) {
      const a = a0 + turn * (beta * k) / segs;
      const q = { x: c.x + Rm * Math.cos(a), y: c.y + Rm * Math.sin(a) };
      // radial unit vector; the left normal of the travel direction points to the centre on left turns
      const radial = { x: Math.cos(a), y: Math.sin(a) };
      samples.push({ p: q, n: turn > 0 ? { x: -radial.x, y: -radial.y } : radial });
    }
    const angleDeg = (beta * 180) / Math.PI;
    const ba = calcSheetMetalBA(angleDeg, Math.max(rAt(j), 0.1), kOf(rAt(j)), t);
    bends.push({ angle: angleDeg, ba });
    pieces.push({ kind: 'arc', c, r: Rm, a0, turn, beta, s0: sCur, len: ba, vertex: j });
    sCur += ba;
  }
  samples.push({ p: mid[mid.length - 1], n: left(lastD) });

  const ht = t / 2;
  const leftSide = samples.map((s) => ({ x: s.p.x + s.n.x * ht, y: s.p.y + s.n.y * ht }));
  const rightSide = samples.map((s) => ({ x: s.p.x - s.n.x * ht, y: s.p.y - s.n.y * ht })).reverse();
  const outline = dedupe([...leftSide, ...rightSide]);

  const developedLength = sCur;
  const d0 = dirs[0], n0 = left(d0), s0 = mid[0];
  const flatOutline = [
    { x: s0.x + n0.x * ht, y: s0.y + n0.y * ht },
    { x: s0.x - n0.x * ht, y: s0.y - n0.y * ht },
    { x: s0.x - n0.x * ht + d0.x * developedLength, y: s0.y - n0.y * ht + d0.y * developedLength },
    { x: s0.x + n0.x * ht + d0.x * developedLength, y: s0.y + n0.y * ht + d0.y * developedLength },
  ];
  return { result: { outline, developedLength, kFactor, bends, flatOutline, pieces } };
}

// ───────────────────────────── Sheet metal body: hems, edge flanges, flat pattern ─────────────────────────────

/** Hem at a free end of the base flange: folded 180° back onto the material side. */
export interface HemSpec {
  /** return length, outer mould, mm */
  length: number;
  /** gap between base and return, mm (inner radius = gap / 2) */
  gap: number;
}

/** Edge flanges on the width edges (front = end of the depth range, back = start). */
export interface EdgeFlangeSpec {
  sides: 'none' | 'front' | 'back' | 'both';
  /** outer mould length measured from the base outer face, mm */
  length: number;
  /** bend angle, degrees (90 = square) */
  angle: number;
  /** sketch segment indices (0-based); empty = every segment */
  segments: number[];
  /** bend away from the inside of the base profile */
  flip: boolean;
  /** relief width at bends / miter clearance between neighbouring flanges, mm */
  gap: number;
}

export interface SheetMetalBodyOptions {
  thickness: number;
  bendRadius: number;
  side: 'left' | 'right' | 'mid';
  kFactor?: number;
  /** depth range along the sketch normal, mm */
  w0: number;
  w1: number;
  hemStart?: HemSpec | null;
  hemEnd?: HemSpec | null;
  edge?: EdgeFlangeSpec | null;
  flat: boolean;
}

export interface FlatBendLine { a: P2; b: P2; angle: number; radius: number; up: boolean }

export interface SheetMetalBody {
  /** watertight solid in the sketch frame: (x, y) sketch coords, z = depth coordinate */
  geometry: THREE.BufferGeometry;
  section: BaseFlangeResult;
  /** flat pattern boundary loops, blank lower-left at (0, 0) */
  flatLoops: P2[][];
  bendLines: FlatBendLine[];
  blank: { length: number; width: number };
}

/** Extends the chain with hem return legs; radii per vertex. */
function chainWithHems(chain: P2[], t: number, R: number, side: SheetMetalBodyOptions['side'], hemStart?: HemSpec | null, hemEnd?: HemSpec | null):
  { pts: P2[]; radii: number[]; offset: number; hems: Set<number>; error?: string } {
  const pts = chain.map((p) => ({ ...p }));
  const radii = pts.map(() => R);
  const hems = new Set<number>();
  const sigma = side === 'right' ? -1 : 1;
  const perp = (gap: number) => gap + t + (side === 'mid' ? 0 : t);
  const append = (hem: HemSpec, turn: number): string | undefined => {
    const n = pts.length;
    const a = pts[n - 2], b = pts[n - 1];
    const L = Math.hypot(b.x - a.x, b.y - a.y);
    const d = { x: (b.x - a.x) / L, y: (b.y - a.y) / L };
    const m = { x: -d.y * turn, y: d.x * turn };
    const gap = Math.max(0.1, hem.gap);
    if (!(hem.length > 0) || hem.length > L) return 'sm-hem';
    const p1 = { x: b.x + m.x * perp(gap), y: b.y + m.y * perp(gap) };
    const p2 = { x: p1.x - d.x * hem.length, y: p1.y - d.y * hem.length };
    pts.push(p1, p2);
    radii[n - 1] = gap / 2;
    radii.push(gap / 2, R);
    return undefined;
  };
  let error: string | undefined;
  if (hemEnd) error = append(hemEnd, sigma);
  let offset = 0;
  if (hemStart && !error) {
    // the reversed chain keeps the material on the same physical side → opposite turn
    pts.reverse(); radii.reverse();
    error = append(hemStart, -sigma);
    pts.reverse(); radii.reverse();
    offset = 2;
  }
  const nSeg = pts.length - 1;
  if (hemStart) { hems.add(0); hems.add(1); }
  if (hemEnd) { hems.add(nSeg - 1); hems.add(nSeg - 2); }
  return { pts, radii, offset, hems, error };
}

/**
 * Builds the complete sheet-metal part as one watertight mesh by folding its flat pattern:
 * the blank (developed length × depth, plus edge-flange tabs) is meshed in flat coordinates
 * (s, w) and every vertex is mapped onto the folded mid-surface, then offset ±t/2 along the
 * surface normal. Flat and folded states therefore share one topology, and the DXF flat
 * pattern is exactly the meshed blank.
 *
 * Bend allowances: DIN 6935 (Normative Tier). Miter / relief geometry: Heuristic Tier
 * (bisector miter of neighbouring flanges, rectangular relief of width `gap`).
 */
export function sheetMetalBody(chain: P2[], o: SheetMetalBodyOptions): { body: SheetMetalBody | null; error?: string } {
  const t = o.thickness, R = o.bendRadius;
  if (!(o.w1 - o.w0 > 0) || !(t > 0)) return { body: null, error: 'sm-params' };
  const hem = chainWithHems(chain, t, R, o.side, o.hemStart, o.hemEnd);
  if (hem.error) return { body: null, error: hem.error };
  const { result, error } = baseFlangeSection(hem.pts, t, R, o.side, o.kFactor, hem.radii);
  if (!result) return { body: null, error };
  const pieces = result.pieces;
  const D = result.developedLength;
  const left = (d: P2): P2 => ({ x: -d.y, y: d.x });

  // ── edge flange parameters
  const e = o.edge && o.edge.sides !== 'none' && o.edge.length > 0 ? o.edge : null;
  const front = !!e && (e.sides === 'front' || e.sides === 'both');
  const back = !!e && (e.sides === 'back' || e.sides === 'both');
  const nOrig = chain.length - 1;
  const segSel = e ? (e.segments.length ? e.segments : [...Array(nOrig).keys()]).filter((i) => i >= 0 && i < nOrig).map((i) => i + hem.offset) : [];
  let turnSum = 0;
  for (let i = 1; i < chain.length - 1; i++) {
    const ux = chain[i].x - chain[i - 1].x, uy = chain[i].y - chain[i - 1].y;
    const vx = chain[i + 1].x - chain[i].x, vy = chain[i + 1].y - chain[i].y;
    turnSum += Math.atan2(ux * vy - uy * vx, ux * vx + uy * vy);
  }
  const inward = turnSum > 1e-9 ? 1 : turnSum < -1e-9 ? -1 : (o.side === 'right' ? -1 : 1);
  const sigma = inward * (e?.flip ? -1 : 1);
  const be = e ? (Math.min(160, Math.max(1, e.angle)) * Math.PI) / 180 : 0;
  const Rm = R + t / 2;
  const Te = (R + t) * Math.tan(be / 2);
  const BAe = e ? calcSheetMetalBA((be * 180) / Math.PI, Math.max(R, 0.1), o.kFactor && o.kFactor > 0 ? o.kFactor : lookupSheetMetalKFactor(R / t), t) : 0;
  const straightE = e ? e.length - Te : 0;
  if (e && (front || back) && segSel.length) {
    if (straightE < 0) return { body: null, error: 'sm-edge-length' };
    const room = o.w1 - o.w0 - (front ? Te : 0) - (back ? Te : 0);
    if (room <= 1e-3) return { body: null, error: 'sm-edge-depth' };
  }
  const g = e ? Math.max(0, e.gap) : 0;
  const wbF = o.w1 - Te, wbB = o.w0 + Te;

  // h(e): rise of the tab mid-surface above the base mid-surface along the bend direction
  const rise = (ee: number) => (ee <= BAe ? Rm * (1 - Math.cos((ee / BAe) * be)) : Rm * (1 - Math.cos(be)) + (ee - BAe) * Math.sin(be));

  type Tab = { line: Extract<MidPiece, { kind: 'line' }>; prev?: Extract<MidPiece, { kind: 'arc' }>; next?: Extract<MidPiece, { kind: 'arc' }>; sMin0: number; sMax0: number; lo: (h: number) => number; hi: (h: number) => number; exA: number; exB: number };
  const tabs: Tab[] = [];
  if (e && (front || back)) {
    for (const j of segSel) {
      if (hem.hems.has(j)) continue;
      const k = pieces.findIndex((p) => p.kind === 'line' && p.seg === j);
      if (k < 0) continue;
      const line = pieces[k] as Extract<MidPiece, { kind: 'line' }>;
      const prev = pieces[k - 1]?.kind === 'arc' ? (pieces[k - 1] as Extract<MidPiece, { kind: 'arc' }>) : undefined;
      const next = pieces[k + 1]?.kind === 'arc' ? (pieces[k + 1] as Extract<MidPiece, { kind: 'arc' }>) : undefined;
      const sa = line.s0, sb = line.s0 + line.len;
      const flanged = (seg: number) => segSel.includes(seg) && !hem.hems.has(seg);
      // limit along s imposed by the corner at one end (bisector miter or clearance to the plain neighbour)
      const cornerLimit = (arc: Extract<MidPiece, { kind: 'arc' }> | undefined, neighbour: number, h: number) => {
        if (!arc || arc.turn !== sigma) return 0; // no corner, or flange bends away from it
        const tanD = arc.r * Math.tan(arc.beta / 2);
        if (flanged(neighbour)) return tanD - h * Math.tan(arc.beta / 2) - g / 2;
        const sb2 = Math.sin(arc.beta);
        if (sb2 < 0.02) return Infinity;
        return tanD - Math.max(0, t + g - h * Math.cos(arc.beta)) / sb2;
      };
      const lo = (h: number) => Math.max(sa + (prev ? g : 0), prev ? sa - cornerLimit(prev, j - 1, h) : -Infinity);
      const hi = (h: number) => Math.min(sb - (next ? g : 0), next ? sb + cornerLimit(next, j + 1, h) : Infinity);
      const sMin0 = lo(0), sMax0 = hi(0);
      if (sMax0 - sMin0 < 0.1) continue;
      tabs.push({ line, prev, next, sMin0, sMax0, lo, hi, exA: prev ? prev.s0 : sa, exB: next ? next.s0 + next.len : sb });
    }
  }

  // ── base grid in flat coords (s, w)
  const sBreaks: number[] = [0, D];
  for (const p of pieces) {
    sBreaks.push(p.s0, p.s0 + p.len);
    if (p.kind === 'arc') {
      const n = Math.max(4, Math.ceil(p.beta / ((7.5 * Math.PI) / 180)));
      for (let k = 1; k < n; k++) sBreaks.push(p.s0 + (p.len * k) / n);
    }
  }
  for (const tb of tabs) sBreaks.push(tb.sMin0, tb.sMax0);
  const uniq = (arr: number[]) => {
    const s = [...arr].sort((a, b) => a - b);
    const out: number[] = [];
    for (const v of s) if (!out.length || v - out[out.length - 1] > 1e-6) out.push(v);
    return out;
  };
  const S = uniq(sBreaks.filter((v) => v >= -1e-9 && v <= D + 1e-9));
  const hasF = front && tabs.length > 0, hasB = back && tabs.length > 0;
  const W = uniq([o.w0, o.w1, ...(hasF ? [wbF] : []), ...(hasB ? [wbB] : [])]);
  const sIdx = (v: number) => { let bi = 0, bd = Infinity; S.forEach((x, i) => { const d = Math.abs(x - v); if (d < bd) { bd = d; bi = i; } }); return bi; };
  const wIdx = (v: number) => { let bi = 0, bd = Infinity; W.forEach((x, i) => { const d = Math.abs(x - v); if (d < bd) { bd = d; bi = i; } }); return bi; };

  // ── fold maps
  const pieceAt = (s: number): MidPiece => {
    for (const p of pieces) if (s <= p.s0 + p.len + 1e-9) return p;
    return pieces[pieces.length - 1];
  };
  const midAt = (s: number): { p: P2; d: P2 } => {
    if (o.flat) {
      const l0 = pieces[0] as Extract<MidPiece, { kind: 'line' }>;
      return { p: { x: l0.p.x + l0.d.x * s, y: l0.p.y + l0.d.y * s }, d: l0.d };
    }
    const pc = pieceAt(s);
    if (pc.kind === 'line') {
      const u = Math.min(pc.len, Math.max(0, s - pc.s0));
      return { p: { x: pc.p.x + pc.d.x * u, y: pc.p.y + pc.d.y * u }, d: pc.d };
    }
    const phi = (Math.min(pc.len, Math.max(0, s - pc.s0)) / pc.len) * pc.beta;
    const a = pc.a0 + pc.turn * phi;
    return { p: { x: pc.c.x + pc.r * Math.cos(a), y: pc.c.y + pc.r * Math.sin(a) }, d: { x: -Math.sin(a) * pc.turn, y: Math.cos(a) * pc.turn } };
  };

  type Vtx = { f: P2; P: THREE.Vector3; n: THREE.Vector3 };
  const verts: Vtx[] = [];
  const baseVert = new Map<number, number>();
  const baseV = (i: number, k: number) => {
    const key = i * W.length + k;
    const hit = baseVert.get(key);
    if (hit !== undefined) return hit;
    const m = midAt(S[i]);
    const n = left(m.d);
    verts.push({ f: { x: S[i], y: W[k] }, P: new THREE.Vector3(m.p.x, m.p.y, W[k]), n: new THREE.Vector3(n.x, n.y, 0) });
    baseVert.set(key, verts.length - 1);
    return verts.length - 1;
  };
  const tabV = (tb: Tab, s: number, ee: number, isFront: boolean): number => {
    const wb = isFront ? wbF : wbB;
    const wf = isFront ? wb + ee : wb - ee;
    const f = { x: s, y: wf };
    if (o.flat) {
      const m = midAt(s);
      const n = left(m.d);
      verts.push({ f, P: new THREE.Vector3(m.p.x, m.p.y, wf), n: new THREE.Vector3(n.x, n.y, 0) });
      return verts.length - 1;
    }
    const L = tb.line;
    const u = s - L.s0;
    const B = new THREE.Vector3(L.p.x + L.d.x * u, L.p.y + L.d.y * u, wb);
    const om = new THREE.Vector3(0, 0, isFront ? 1 : -1);
    const nl = left(L.d);
    const m = new THREE.Vector3(nl.x * sigma, nl.y * sigma, 0);
    const phi = ee <= BAe ? (ee / BAe) * be : be;
    const P = B.clone().addScaledVector(om, Rm * Math.sin(phi)).addScaledVector(m, Rm * (1 - Math.cos(phi)));
    if (ee > BAe) P.addScaledVector(om, (ee - BAe) * Math.cos(be)).addScaledVector(m, (ee - BAe) * Math.sin(be));
    const n = om.clone().multiplyScalar(-Math.sin(phi)).addScaledVector(m, Math.cos(phi)).multiplyScalar(sigma);
    verts.push({ f, P, n });
    return verts.length - 1;
  };

  const tris: [number, number, number][] = [];
  const addTri = (a: number, b: number, c: number) => {
    const A = verts[a].f, B = verts[b].f, C = verts[c].f;
    const area = (B.x - A.x) * (C.y - A.y) - (B.y - A.y) * (C.x - A.x);
    if (Math.abs(area) < 1e-12) return;
    tris.push(area > 0 ? [a, b, c] : [a, c, b]);
  };

  const excluded = (sm: number, wm: number) => {
    if (hasF && wm > wbF) for (const tb of tabs) if (sm > tb.exA && sm < tb.exB) return true;
    if (hasB && wm < wbB) for (const tb of tabs) if (sm > tb.exA && sm < tb.exB) return true;
    return false;
  };
  for (let i = 0; i < S.length - 1; i++) {
    for (let k = 0; k < W.length - 1; k++) {
      if (excluded((S[i] + S[i + 1]) / 2, (W[k] + W[k + 1]) / 2)) continue;
      const a = baseV(i, k), b = baseV(i + 1, k), c = baseV(i + 1, k + 1), d = baseV(i, k + 1);
      addTri(a, b, c); addTri(a, c, d);
    }
  }

  // ── tabs
  const bendLines: FlatBendLine[] = [];
  const eRows: number[] = [];
  if (e) {
    const nb = Math.max(4, Math.ceil(be / ((7.5 * Math.PI) / 180)));
    for (let k = 0; k <= nb; k++) eRows.push((BAe * k) / nb);
    const ns = straightE > 1e-6 ? 4 : 0;
    for (let k = 1; k <= ns; k++) eRows.push(BAe + (straightE * k) / ns);
  }
  for (const tb of tabs) {
    for (const isFront of [true, false]) {
      if (isFront ? !hasF : !hasB) continue;
      let lo0 = baseV(sIdx(tb.sMin0), wIdx(isFront ? wbF : wbB));
      let hi0 = baseV(sIdx(tb.sMax0), wIdx(isFront ? wbF : wbB));
      for (let r = 1; r < eRows.length; r++) {
        const h = rise(eRows[r]);
        const sl = tb.lo(h), sh = tb.hi(h);
        if (sh - sl < 0.05) break;
        const lo1 = tabV(tb, sl, eRows[r], isFront), hi1 = tabV(tb, sh, eRows[r], isFront);
        addTri(lo0, hi0, hi1); addTri(lo0, hi1, lo1);
        lo0 = lo1; hi0 = hi1;
      }
      const hm = rise(BAe / 2);
      const wl = isFront ? wbF + BAe / 2 : wbB - BAe / 2;
      bendLines.push({ a: { x: tb.lo(hm), y: wl }, b: { x: tb.hi(hm), y: wl }, angle: (be * 180) / Math.PI, radius: R, up: sigma > 0 });
    }
  }

  // ── base bend lines (centre of each bend zone, across the material that is present)
  for (const p of pieces) {
    if (p.kind !== 'arc') continue;
    const sc = p.s0 + p.len / 2;
    const wa = hasB && tabs.some((tb) => sc > tb.exA && sc < tb.exB) ? wbB : o.w0;
    const wz = hasF && tabs.some((tb) => sc > tb.exA && sc < tb.exB) ? wbF : o.w1;
    bendLines.push({ a: { x: sc, y: wa }, b: { x: sc, y: wz }, angle: (p.beta * 180) / Math.PI, radius: p.r - t / 2, up: p.turn > 0 });
  }

  // ── solid: top (+n), bottom (−n), side walls along the flat boundary
  const ht = t / 2;
  const top = verts.map((v) => v.P.clone().addScaledVector(v.n, ht));
  const bot = verts.map((v) => v.P.clone().addScaledVector(v.n, -ht));
  const out: number[] = [];
  const edgeSet = new Set<string>();
  for (const [a, b, c] of tris) { edgeSet.add(`${a},${b}`); edgeSet.add(`${b},${c}`); edgeSet.add(`${c},${a}`); }
  for (const [a, b, c] of tris) {
    tri(out, top[a], top[c], top[b]);
    tri(out, bot[a], bot[b], bot[c]);
  }
  const boundary: [number, number][] = [];
  for (const [a, b, c] of tris) {
    for (const [x, y] of [[a, b], [b, c], [c, a]] as [number, number][]) {
      if (edgeSet.has(`${y},${x}`)) continue;
      boundary.push([x, y]);
      tri(out, top[x], top[y], bot[y]);
      tri(out, top[x], bot[y], bot[x]);
    }
  }

  // ── flat pattern loops from the boundary edges
  const nextOf = new Map<number, number>();
  for (const [x, y] of boundary) nextOf.set(x, y);
  const seen = new Set<number>();
  const loops: P2[][] = [];
  for (const [x0] of boundary) {
    if (seen.has(x0)) continue;
    const loop: P2[] = [];
    let cur = x0;
    while (!seen.has(cur)) {
      seen.add(cur);
      loop.push({ ...verts[cur].f });
      const nx = nextOf.get(cur);
      if (nx === undefined) break;
      cur = nx;
    }
    if (loop.length > 2) loops.push(simplifyLoop(loop));
  }
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const l of loops) for (const p of l) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); maxX = Math.max(maxX, p.x); maxY = Math.max(maxY, p.y); }
  const shift = (p: P2) => ({ x: p.x - minX, y: p.y - minY });

  return {
    body: {
      geometry: soup(out),
      section: result,
      flatLoops: loops.map((l) => l.map(shift)),
      bendLines: bendLines.map((b) => ({ ...b, a: shift(b.a), b: shift(b.b) })),
      blank: { length: maxX - minX, width: maxY - minY },
    },
  };
}

/** Drops collinear vertices of a closed loop. */
function simplifyLoop(l: P2[]): P2[] {
  const out: P2[] = [];
  for (let i = 0; i < l.length; i++) {
    const a = l[(i - 1 + l.length) % l.length], b = l[i], c = l[(i + 1) % l.length];
    const cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
    if (Math.abs(cr) > 1e-9) out.push(b);
  }
  return out;
}

/** Signed area of a closed loop (positive = counter-clockwise). */
export function loopArea(l: P2[]): number {
  let a = 0;
  for (let i = 0; i < l.length; i++) { const p = l[i], q = l[(i + 1) % l.length]; a += p.x * q.y - q.x * p.y; }
  return a / 2;
}

/**
 * AutoCAD R12 DXF of a flat pattern: cut contour on 0_CUT_OUTLINE, bend centre lines on
 * 1_BEND_UP / 2_BEND_DOWN with a callout on 4_ANNOTATION (same layers as the Sheet Metal
 * workbench export).
 */
export function sheetMetalFlatDxf(flat: { flatLoops: P2[][]; bendLines: FlatBendLine[] }, thickness: number, title = 'FLAT PATTERN'): string {
  const L: string[] = ['0', 'SECTION', '2', 'HEADER', '9', '$INSUNITS', '70', '4', '0', 'ENDSEC', '0', 'SECTION', '2', 'ENTITIES'];
  const f = (v: number) => v.toFixed(4);
  const line = (a: P2, b: P2, layer: string, color: number) =>
    L.push('0', 'LINE', '8', layer, '62', String(color), '10', f(a.x), '20', f(a.y), '30', '0.0', '11', f(b.x), '21', f(b.y), '31', '0.0');
  const text = (p: P2, h: number, s: string, layer: string, color: number) =>
    L.push('0', 'TEXT', '8', layer, '62', String(color), '10', f(p.x), '20', f(p.y), '30', '0.0', '40', h.toFixed(2), '1', s);
  for (const loop of flat.flatLoops) for (let i = 0; i < loop.length; i++) line(loop[i], loop[(i + 1) % loop.length], '0_CUT_OUTLINE', 7);
  flat.bendLines.forEach((b, i) => {
    line(b.a, b.b, b.up ? '1_BEND_UP' : '2_BEND_DOWN', b.up ? 3 : 2);
    text({ x: (b.a.x + b.b.x) / 2 + 1, y: (b.a.y + b.b.y) / 2 + 1 }, 2.5, `B${i + 1} ${b.up ? 'UP' : 'DOWN'} ${b.angle.toFixed(1)}deg R${b.radius.toFixed(2)}`, '4_ANNOTATION', b.up ? 3 : 2);
  });
  text({ x: 0, y: -6 }, 3, `${title} t=${thickness}`, '4_ANNOTATION', 7);
  L.push('0', 'ENDSEC', '0', 'EOF');
  return L.join('\n');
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
