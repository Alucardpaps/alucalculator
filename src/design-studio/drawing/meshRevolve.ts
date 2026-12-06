/**
 * Body-of-revolution analysis of a tessellated part without a feature tree (STEP / STL imports):
 * rings, washers, shafts, flanges, spur gears.
 *
 *  1. Axis: the coaxial set of full cylinders found by `scanMeshCylinders` (normal covariance + Kåsa
 *     circle fit, Scientific Tier) with the largest lateral area.
 *  2. Revolved test: area fraction of triangles whose normal has no tangential component about that
 *     axis (≥ 0.8, after removing off-axis holes and gear-tooth flanks).
 *  3. Meridian profile in (t = axial, ρ = radial) coordinates: cylinders (|n·a| ≈ 0, radius = mean
 *     vertex radius, i.e. the exact radius when the tessellation vertices lie on the circle — this is
 *     what fixes the 46.7-vs-47 bounding-box error of a coarse polygon), shoulders (|n·a| ≈ 1),
 *     chamfers (constant normal angle, i.e. cones) and edge radii (varying normal angle).
 *  4. Off-axis holes parallel to the axis: grouped by radius and pitch-circle radius, equal spacing
 *     checked; coaxial pairs of different radius are merged into counterbores.
 *  5. Gears: tooth flanks detected by their tangential normals; z from the tip clusters, tip / root
 *     radii from the vertices, module etc. from the part name when it carries them
 *     ("… Spur gear 8M 20T 20PA 30FW …"), else m ≈ da / (z + 2) flagged as estimated.
 *
 * Coordinates are part-local mm. Heuristic Tier (geometric classification rules), regression-tested
 * in src/tests/drawing-revolved-mesh.test.ts.
 */
import * as THREE from 'three';
import { scanMeshCylinders, type MeshCylinder } from '../drawingManufacturingDims';

export type V3 = [number, number, number];

export interface ProfileCylinder {
  r: number; t0: number; t1: number; outer: boolean; coverageDeg: number;
  /** partial bands (keyway bottoms, flats): chord width across the band, its mid angle and lowest radius */
  chord?: number; midAngleDeg?: number; rMin?: number;
}
export interface ProfileShoulder { t: number; r0: number; r1: number }
export interface EdgeBreak { kind: 'chamfer' | 'radius'; t: number; r: number; dt: number; dr: number; size: number; angleDeg?: number }
export interface HoleSet {
  r: number;
  /** pitch-circle radius from the main axis (0 = on the axis) */
  pcdR: number;
  count: number;
  equalSpacing: boolean;
  /** angle of the first hole in the local frame (deg, from `ref` towards `ref2`) */
  firstAngleDeg: number;
  centres: V3[];
  /** axial start / end of the hole along the main axis */
  t0: number;
  t1: number;
  through: boolean;
  cbore?: { r: number; depth: number };
}
export interface GearInfo {
  z: number;
  tipR: number;
  rootR: number;
  module: number;
  moduleSource: 'name' | 'estimated';
  pressureAngle?: number;
  faceWidth: number;
  /** axial span of the toothed band */
  t0: number;
  t1: number;
}
export interface HubKeyway { b: number; depth: number; boreR: number; angleDeg: number; /** number of keyways in the bore (e.g. 2 at 180°) */ count?: number }

export interface RevolvedInfo {
  origin: V3;
  axis: V3;
  /** two radial unit vectors completing the frame */
  ref: V3;
  ref2: V3;
  tMin: number;
  tMax: number;
  rMax: number;
  cylinders: ProfileCylinder[];
  shoulders: ProfileShoulder[];
  breaks: EdgeBreak[];
  holes: HoleSet[];
  gear?: GearInfo;
  keyway?: HubKeyway;
  /** axial length / max diameter: > 1 shaft-like, < 1 disc-like */
  slenderness: number;
}

const cache = new WeakMap<object, RevolvedInfo | null>();
const dot = (a: V3, b: V3) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const sub = (a: V3, b: V3): V3 => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const addS = (a: V3, b: V3, s: number): V3 => [a[0] + b[0] * s, a[1] + b[1] * s, a[2] + b[2] * s];
const cross = (a: V3, b: V3): V3 => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a: V3) => Math.hypot(a[0], a[1], a[2]);
const norm = (a: V3): V3 => { const l = len(a) || 1; return [a[0] / l, a[1] / l, a[2] / l]; };

/** Parse "Spur gear 8M 20T 20PA 30FW" style names (module, teeth, pressure angle, face width). */
export function gearDataFromName(name: string): { module?: number; z?: number; pa?: number; fw?: number } {
  const m = /(\d+(?:[.,]\d+)?)\s*M\b/i.exec(name);
  const z = /\b(\d{1,3})\s*T\b/i.exec(name);
  const pa = /\b(\d{1,2}(?:[.,]\d+)?)\s*PA\b/i.exec(name);
  const fw = /\b(\d+(?:[.,]\d+)?)\s*FW\b/i.exec(name);
  const num = (s?: string) => (s ? Number(s.replace(',', '.')) : undefined);
  return { module: num(m?.[1]), z: num(z?.[1]), pa: num(pa?.[1]), fw: num(fw?.[1]) };
}

interface Tri { c: V3; n: V3; a: number; v: [V3, V3, V3] }

function trianglesOf(g: THREE.BufferGeometry, unitToMm: number): Tri[] {
  const pos = g.attributes.position as THREE.BufferAttribute;
  const idx = g.index;
  const n = idx ? idx.count : pos.count;
  const out: Tri[] = [];
  const P = (i: number): V3 => { const k = idx ? idx.getX(i) : i; return [pos.getX(k) * unitToMm, pos.getY(k) * unitToMm, pos.getZ(k) * unitToMm]; };
  for (let i = 0; i + 2 < n; i += 3) {
    const a = P(i), b = P(i + 1), c = P(i + 2);
    const cr = cross(sub(b, a), sub(c, a));
    const l = len(cr);
    if (l < 1e-12) continue;
    out.push({ c: [(a[0] + b[0] + c[0]) / 3, (a[1] + b[1] + c[1]) / 3, (a[2] + b[2] + c[2]) / 3], n: [cr[0] / l, cr[1] / l, cr[2] / l], a: l / 2, v: [a, b, c] });
  }
  return out;
}

/** Union length (deg) of angular intervals covered by a set of vertex angles. */
function angularCoverage(angles: number[]): number {
  if (angles.length < 3) return 0;
  const s = [...angles].sort((x, y) => x - y);
  let maxGap = 360 - (s[s.length - 1] - s[0]);
  for (let i = 1; i < s.length; i++) maxGap = Math.max(maxGap, s[i] - s[i - 1]);
  // a tessellated full circle has gaps ≤ the segment angle (< 60° here); a partial arc has one big gap
  return maxGap > 60 ? 360 - maxGap : 360;
}

/**
 * Analyse a mesh (studio units × unitToMm = mm). Returns null when the part is not a body of
 * revolution (prismatic parts keep the Cartesian dimensioning).
 */
export function analyzeRevolvedMesh(g: THREE.BufferGeometry | null | undefined, name = '', unitToMm = 10): RevolvedInfo | null {
  if (!g?.attributes?.position) return null;
  if (cache.has(g)) return cache.get(g)!;
  let res: RevolvedInfo | null = null;
  try { res = analyze(g, name, unitToMm); } catch { res = null; }
  cache.set(g, res);
  return res;
}

function analyze(g: THREE.BufferGeometry, name: string, unitToMm: number): RevolvedInfo | null {
  const tris = trianglesOf(g, unitToMm);
  if (tris.length < 12 || tris.length > 400000) return null;
  const totalArea = tris.reduce((s, t) => s + t.a, 0);
  const cyl = scanMeshCylinders(g, '__revolve', 480, unitToMm).filter((c) => c.radius > 0.2);
  // candidate axes: every scanned cylinder; score = area of triangles consistent with revolution
  // about its axis (normal without tangential component). Best candidate wins.
  const candidates: MeshCylinder[] = [];
  for (const c of cyl) if (!candidates.some((d) => Math.abs(dot(norm(d.axis), norm(c.axis))) > 0.9998 && distToAxis(c.center, d.center, norm(d.axis)) < 0.05)) candidates.push(c);
  // a gear has teeth instead of an outer cylinder: also try the bbox axis of the thinnest extent
  g.computeBoundingBox();
  const bb = g.boundingBox!;
  const bmin: V3 = [bb.min.x * unitToMm, bb.min.y * unitToMm, bb.min.z * unitToMm], bmax: V3 = [bb.max.x * unitToMm, bb.max.y * unitToMm, bb.max.z * unitToMm];
  const bc: V3 = [(bmin[0] + bmax[0]) / 2, (bmin[1] + bmax[1]) / 2, (bmin[2] + bmax[2]) / 2];
  for (const k of [0, 1, 2]) { const ax: V3 = [0, 0, 0]; ax[k] = 1; candidates.push({ center: bc, axis: ax, radius: 0, depth: 0, inner: false }); }

  let best: { axis: V3; origin: V3; score: number; flank: number } | null = null;
  for (const c of candidates) {
    const a = norm(c.axis);
    // refine the axis position: centre of the circle through the outermost vertices (least squares)
    const o = c.radius > 0 ? c.center : bc;
    let ok = 0, flank = 0;
    for (const t of tris) {
      const r = sub(t.c, o);
      const radial = sub(r, [a[0] * dot(r, a), a[1] * dot(r, a), a[2] * dot(r, a)]);
      const rl = len(radial);
      if (rl < 1e-6) { ok += t.a; continue; }
      const tang = norm(cross(a, radial));
      const tc = Math.abs(dot(t.n, tang));
      if (tc < 0.12) ok += t.a;
      else if (tc > 0.3) flank += t.a;
    }
    const score = ok / totalArea;
    if (!best || score > best.score) best = { axis: a, origin: o, score, flank: flank / totalArea };
  }
  if (!best) return null;
  const a = best.axis;
  // scanned cylinders carry an exact (least-squares) centre; bbox candidates use the bbox centre
  const o = best.origin;
  // off-axis holes are not part of the revolution: discount their wall area before judging
  const offHoles = cyl.filter((c) => c.inner && Math.abs(dot(norm(c.axis), a)) > 0.999 && distToAxis(c.center, o, a) > c.radius + 0.5);
  // The seeded cylinder scan often finds only one hole of a bolt circle. For every hole found, look
  // for its siblings on the same pitch circle: wall triangles (normal ⟂ axis) in the ring band are
  // clustered by angle; each cluster's vertex centroid is a hole centre, accepted when its vertices
  // sit on the same radius (least-squares check).
  {
    const ref0 = Math.abs(a[0]) < 0.9 ? norm(cross(a, [1, 0, 0])) : norm(cross(a, [0, 1, 0]));
    const ref1 = norm(cross(a, ref0));
    for (const seed of [...offHoles]) {
      const rh = seed.radius, pcd = distToAxis(seed.center, o, a);
      const band = tris.filter((t) => {
        if (Math.abs(dot(t.n, a)) > 0.1) return false;
        const d = distToAxis(t.c, o, a);
        return d > pcd - rh - 0.3 && d < pcd + rh + 0.3;
      });
      const angle = (p: V3) => { const r = sub(p, o); return ((Math.atan2(dot(r, ref1), dot(r, ref0)) * 180) / Math.PI + 360) % 360; };
      const half = (Math.asin(Math.min(1, (rh + 0.3) / Math.max(pcd, rh + 0.31))) * 180) / Math.PI;
      const items = band.map((t) => ({ t, ang: angle(t.c) })).sort((x, y) => x.ang - y.ang);
      const clusters: Array<typeof items> = [];
      for (const it of items) {
        const last = clusters[clusters.length - 1];
        if (last && it.ang - last[last.length - 1].ang < half) last.push(it); else clusters.push([it]);
      }
      if (clusters.length > 1 && 360 - clusters[clusters.length - 1][clusters[clusters.length - 1].length - 1].ang + clusters[0][0].ang < half) clusters[0] = [...clusters.pop()!, ...clusters[0]];
      for (const cl of clusters) {
        const vs = cl.flatMap((i) => i.t.v);
        if (vs.length < 9) continue;
        const tm = vs.reduce((m, v) => m + dot(sub(v, o), a), 0) / vs.length;
        // Kåsa least-squares circle through the projected wall vertices (unbiased by uneven tessellation)
        const fit = kasaFit(vs.map((v) => [dot(sub(v, o), ref0), dot(sub(v, o), ref1)] as [number, number]));
        if (!fit) continue;
        const cu = fit.cx, cv = fit.cy;
        const centre: V3 = [o[0] + a[0] * tm + ref0[0] * cu + ref1[0] * cv, o[1] + a[1] * tm + ref0[1] * cu + ref1[1] * cv, o[2] + a[2] * tm + ref0[2] * cu + ref1[2] * cv];
        const rr = vs.map((v) => distToAxis(v, centre, a));
        const mean = rr.reduce((m, x) => m + x, 0) / rr.length;
        const dev = Math.max(...rr.map((x) => Math.abs(x - mean)));
        if (Math.abs(mean - rh) > Math.max(0.1, rh * 0.05) || dev > Math.max(0.15, rh * 0.08)) continue;
        if (offHoles.some((h) => distToAxis(centre, h.center, a) < rh * 0.5 && Math.abs(h.radius - rh) < 0.2)) continue;
        offHoles.push({ center: centre, axis: a, radius: rh, depth: seed.depth, inner: true });
      }
    }
  }
  let holeArea = 0;
  for (const t of tris) for (const h of offHoles) { if (Math.abs(distToAxis(t.c, h.center, norm(h.axis)) - h.radius) < Math.max(0.15, h.radius * 0.06)) { holeArea += t.a; break; } }
  const revolvedScore = best.score + holeArea / totalArea;
  const isGearish = best.flank > 0.08;
  if (revolvedScore + (isGearish ? best.flank : 0) < 0.8) return null;

  const ref = Math.abs(a[0]) < 0.9 ? norm(cross(a, [1, 0, 0])) : norm(cross(a, [0, 1, 0]));
  const ref2 = norm(cross(a, ref));
  const tOf = (p: V3) => dot(sub(p, o), a);
  const rOf = (p: V3) => { const r = sub(p, o); return len(sub(r, [a[0] * dot(r, a), a[1] * dot(r, a), a[2] * dot(r, a)])); };
  const angOf = (p: V3) => { const r = sub(p, o); return ((Math.atan2(dot(r, ref2), dot(r, ref)) * 180) / Math.PI + 360) % 360; };

  // rotational symmetry of the outline: the largest radius must be the same in every 30° sector
  // (rejects plates / brackets whose flat faces alone look "consistent with revolution")
  {
    const sec = new Array(12).fill(0);
    for (const t of tris) for (const v of t.v) { const k = Math.min(11, Math.floor(angOf(v) / 30)); sec[k] = Math.max(sec[k], rOf(v)); }
    const hi = Math.max(...sec), lo = Math.min(...sec);
    if (!(hi > 0) || (hi - lo) / hi > 0.04) return null;
  }
  let tMin = Infinity, tMax = -Infinity, rMax = 0;
  for (const t of tris) for (const v of t.v) { const tv = tOf(v), rv = rOf(v); tMin = Math.min(tMin, tv); tMax = Math.max(tMax, tv); rMax = Math.max(rMax, rv); }
  const size = Math.max(tMax - tMin, 2 * rMax);
  const tolR = Math.max(0.02, size * 2e-4);

  // classify triangles of the revolution (skip off-axis hole walls and tooth flanks)
  type Band = { r: number; outer: boolean; tris: Tri[] };
  const cylBands: Band[] = [];
  const shoulderTris: Tri[] = [];
  const breakTris: Array<{ t: Tri; ang: number }> = [];
  const flankTris: Tri[] = [];
  for (const t of tris) {
    if (offHoles.some((h) => Math.abs(distToAxis(t.c, h.center, norm(h.axis)) - h.radius) < Math.max(0.15, h.radius * 0.06))) continue;
    const r = sub(t.c, o);
    const radial = norm(sub(r, [a[0] * dot(r, a), a[1] * dot(r, a), a[2] * dot(r, a)]));
    const tang = norm(cross(a, radial));
    if (Math.abs(dot(t.n, tang)) > 0.12) { flankTris.push(t); continue; }
    const na = dot(t.n, a), nr = dot(t.n, radial);
    if (Math.abs(na) < 0.03) {
      const rr = (rOf(t.v[0]) + rOf(t.v[1]) + rOf(t.v[2])) / 3;
      const outer = nr > 0;
      const band = cylBands.find((b) => b.outer === outer && Math.abs(b.r - rr) < Math.max(tolR * 4, rr * 0.004));
      if (band) band.tris.push(t); else cylBands.push({ r: rr, outer, tris: [t] });
    } else if (Math.abs(na) > 0.995) shoulderTris.push(t);
    else breakTris.push({ t, ang: (Math.acos(Math.min(1, Math.abs(na))) * 180) / Math.PI });
  }

  const cylinders: ProfileCylinder[] = [];
  for (const b of cylBands) {
    const vs = b.tris.flatMap((t) => t.v);
    const r = vs.reduce((s, v) => s + rOf(v), 0) / vs.length;
    const ts = vs.map(tOf);
    const coverage = angularCoverage(vs.map(angOf));
    const area = b.tris.reduce((s, t) => s + t.a, 0);
    if (area < totalArea * 0.002) continue;
    const cy: ProfileCylinder = { r: roundSize(r), t0: Math.min(...ts), t1: Math.max(...ts), outer: b.outer, coverageDeg: coverage };
    if (coverage < 300) {
      const mid = circularMean(vs.map(angOf));
      const dU = addS(addS([0, 0, 0], ref, Math.cos((mid * Math.PI) / 180)), ref2, Math.sin((mid * Math.PI) / 180));
      const dW = norm(cross(a, dU));
      const ws = vs.map((v) => dot(sub(v, o), dW));
      cy.chord = roundSize(Math.max(...ws) - Math.min(...ws));
      cy.midAngleDeg = mid;
      cy.rMin = roundSize(Math.min(...vs.map((v) => dot(sub(v, o), dU))));
    }
    cylinders.push(cy);
  }
  const shoulders: ProfileShoulder[] = [];
  for (const t of shoulderTris) {
    const tt = tOf(t.c);
    const rs = t.v.map(rOf);
    const s = shoulders.find((x) => Math.abs(x.t - tt) < tolR * 2);
    if (s) { s.r0 = Math.min(s.r0, ...rs); s.r1 = Math.max(s.r1, ...rs); } else shoulders.push({ t: tt, r0: Math.min(...rs), r1: Math.max(...rs) });
  }
  shoulders.sort((x, y) => x.t - y.t);

  // edge breaks: cluster transition triangles by their (t, ρ) neighbourhood
  const breaks: EdgeBreak[] = [];
  const clusters: Array<{ items: Array<{ t: Tri; ang: number }> }> = [];
  for (const bt of breakTris) {
    const tc = tOf(bt.t.c), rc = rOf(bt.t.c);
    const cl = clusters.find((c) => c.items.some((i) => Math.abs(tOf(i.t.c) - tc) < size * 0.03 && Math.abs(rOf(i.t.c) - rc) < size * 0.03));
    if (cl) cl.items.push(bt); else clusters.push({ items: [bt] });
  }
  for (const cl of clusters) {
    const vs = cl.items.flatMap((i) => i.t.v);
    const ts = vs.map(tOf), rs = vs.map(rOf);
    const dt = Math.max(...ts) - Math.min(...ts), dr = Math.max(...rs) - Math.min(...rs);
    if (dt < 0.05 && dr < 0.05) continue;
    const angs = cl.items.map((i) => i.ang);
    const spread = Math.max(...angs) - Math.min(...angs);
    const cone = spread < 4;
    const ang = angs.reduce((s, x) => s + x, 0) / angs.length;
    breaks.push({
      kind: cone ? 'chamfer' : 'radius',
      t: (Math.max(...ts) + Math.min(...ts)) / 2, r: (Math.max(...rs) + Math.min(...rs)) / 2,
      dt: roundSize(dt), dr: roundSize(dr),
      // a fillet's band spans R both axially and radially; any excess on one side is the adjacent face
      size: roundSize(Math.min(dt, dr)),
      ...(cone ? { angleDeg: Math.round(90 - ang) } : {}),
    });
  }

  // off-axis hole sets parallel to the axis (bolt circles, counterbores)
  const holes: HoleSet[] = [];
  const holeRaw = offHoles.map((h) => {
    const near = tris.filter((t) => Math.abs(distToAxis(t.c, h.center, norm(h.axis)) - h.radius) < Math.max(0.15, h.radius * 0.06) && Math.abs(dot(t.n, norm(h.axis))) < 0.1);
    const ts = near.flatMap((t) => t.v.map(tOf));
    // hole centre projected onto the radial plane through the origin
    const c = sub(h.center, [a[0] * tOf(h.center), a[1] * tOf(h.center), a[2] * tOf(h.center)]);
    const cen: V3 = [c[0], c[1], c[2]];
    return { r: roundSize(h.radius), pcdR: rOf(h.center), ang: angOf(h.center), t0: ts.length ? Math.min(...ts) : tMin, t1: ts.length ? Math.max(...ts) : tMax, cen };
  });
  // de-duplicate (scan may report one hole twice)
  const uniq: typeof holeRaw = [];
  for (const h of holeRaw) if (!uniq.some((u) => Math.abs(u.r - h.r) < 0.05 && Math.abs(u.ang - h.ang) < 1 && Math.abs(u.pcdR - h.pcdR) < 0.1)) uniq.push(h);
  const groups: Array<typeof holeRaw> = [];
  for (const h of uniq) {
    const g0 = groups.find((gr) => Math.abs(gr[0].r - h.r) < 0.05 && Math.abs(gr[0].pcdR - h.pcdR) < Math.max(0.1, h.pcdR * 0.002) && Math.abs(gr[0].t0 - h.t0) < 0.2 && Math.abs(gr[0].t1 - h.t1) < 0.2);
    if (g0) g0.push(h); else groups.push([h]);
  }
  for (const gr of groups) {
    const angs = gr.map((h) => h.ang).sort((x, y) => x - y);
    const n = angs.length;
    const step = 360 / n;
    const equal = n > 1 && angs.every((x, i) => i === 0 || Math.abs(x - angs[i - 1] - step) < 1);
    const throughLen = tMax - tMin;
    const t0 = Math.min(...gr.map((h) => h.t0)), t1 = Math.max(...gr.map((h) => h.t1));
    holes.push({
      r: gr[0].r, pcdR: roundSize(gr[0].pcdR), count: n, equalSpacing: equal || n === 1,
      firstAngleDeg: Math.round(angs[0] * 10) / 10, centres: gr.map((h) => h.cen), t0, t1,
      through: t1 - t0 >= materialSpanAt(shoulders, gr[0].pcdR, throughLen) - 0.15,
    });
  }
  // counterbores: a larger, shorter set at the same angles / PCD sharing one end with a smaller set
  for (const big of [...holes]) {
    // same pattern: compare the first-hole angles modulo the pattern pitch
    const pitch = 360 / Math.max(1, big.count);
    const dAng = (x: number, y: number) => { const d = Math.abs(x - y) % pitch; return Math.min(d, pitch - d); };
    const small = holes.find((s) => s !== big && s.r < big.r && s.count === big.count && Math.abs(s.pcdR - big.pcdR) < 0.2 && dAng(s.firstAngleDeg, big.firstAngleDeg) < 1.5);
    if (!small) continue;
    const shareStart = Math.abs(big.t0 - small.t0) < 0.2 || Math.abs(big.t1 - small.t1) < 0.2 || Math.abs(big.t1 - small.t0) < 0.2 || Math.abs(big.t0 - small.t1) < 0.2;
    if (!shareStart) continue;
    small.cbore = { r: big.r, depth: roundSize(big.t1 - big.t0) };
    small.t0 = Math.min(small.t0, big.t0); small.t1 = Math.max(small.t1, big.t1);
    small.through = small.t1 - small.t0 >= materialSpanAt(shoulders, small.pcdR, tMax - tMin) - 0.15;
    holes.splice(holes.indexOf(big), 1);
  }

  // gear: tooth flanks with tangential normals in the outer band
  let gear: GearInfo | undefined;
  const flankArea = flankTris.reduce((s, t) => s + t.a, 0);
  const nameData = gearDataFromName(name);
  if (flankArea > totalArea * 0.08 || (nameData.z && nameData.module && /gear|pinion|dişli|çark/i.test(name))) {
    // tooth flanks only: the bore keyway walls are tangential too, but sit far inside the tip circle
    const rFlankMax = Math.max(0, ...flankTris.map((t) => rOf(t.c)));
    const fv = flankTris.filter((t) => rOf(t.c) > rFlankMax * 0.55).flatMap((t) => t.v);
    const outerV = fv.length ? fv : tris.flatMap((t) => t.v).filter((v) => rOf(v) > rMax * 0.8);
    const tipR = Math.max(...outerV.map(rOf));
    const rootR = Math.min(...outerV.map(rOf));
    const tipAngles = outerV.filter((v) => rOf(v) > tipR - (tipR - rootR) * 0.15).map(angOf).sort((x, y) => x - y);
    let z = 0;
    for (let i = 0; i < tipAngles.length; i++) if (i === 0 || tipAngles[i] - tipAngles[i - 1] > 360 / 400 + (180 / Math.max(6, tipAngles.length))) z++;
    if (tipAngles.length && 360 - tipAngles[tipAngles.length - 1] + tipAngles[0] < 2 && z > 1) z--;
    if (nameData.z) z = nameData.z;
    const ts = outerV.map(tOf);
    const module = nameData.module ?? (z > 0 ? roundSize((2 * tipR) / (z + 2)) : 0);
    gear = {
      z, tipR: roundSize(tipR), rootR: roundSize(rootR), module, moduleSource: nameData.module ? 'name' : 'estimated',
      pressureAngle: nameData.pa, faceWidth: roundSize(Math.max(...ts) - Math.min(...ts)), t0: Math.min(...ts), t1: Math.max(...ts),
    };
  }

  // hub keyway (DIN 6885-1): a slot in the smallest bore — vertices outside the bore radius in a narrow angular window
  let keyway: HubKeyway | undefined;
  const bore = cylinders.filter((c) => !c.outer && c.coverageDeg < 360 && c.coverageDeg > 250).sort((x, y) => x.r - y.r)[0]
    ?? cylinders.filter((c) => !c.outer).sort((x, y) => x.r - y.r)[0];
  if (bore) {
    // keyway walls: radial-tangential flat faces near the bore (flank-like normals at radius just above the bore)
    const kv = flankTris.filter((t) => { const r = rOf(t.c); return r > bore.r - 0.05 && r < bore.r * 1.6 && (!gear || r < gear.rootR * 0.9); }).flatMap((t) => t.v);
    if (kv.length >= 6) {
      // one cluster per keyway (gears often carry two at 180°): split the wall vertices by angle
      const items = kv.map((v) => ({ v, ang: angOf(v) })).sort((x, y) => x.ang - y.ang);
      const clusters: Array<typeof items> = [];
      for (const it of items) {
        const last = clusters[clusters.length - 1];
        if (last && it.ang - last[last.length - 1].ang < 25) last.push(it); else clusters.push([it]);
      }
      if (clusters.length > 1 && 360 - clusters[clusters.length - 1][clusters[clusters.length - 1].length - 1].ang + clusters[0][0].ang < 25) {
        clusters[0] = [...clusters.pop()!, ...clusters[0]];
      }
      const found: HubKeyway[] = [];
      for (const cl of clusters) {
        if (cl.length < 4) continue;
        const mean = circularMean(cl.map((i) => i.ang));
        const dirU = addS(addS([0, 0, 0], ref, Math.cos((mean * Math.PI) / 180)), ref2, Math.sin((mean * Math.PI) / 180));
        const dirW = norm(cross(a, dirU));
        const ws = cl.map((i) => dot(sub(i.v, o), dirW));
        const us = cl.map((i) => dot(sub(i.v, o), dirU));
        const b = roundSize(Math.max(...ws) - Math.min(...ws));
        const depth = roundSize(Math.max(...us) - bore.r);
        if (b > 0.5 && depth > 0.3 && b < bore.r * 1.5) found.push({ b, depth, boreR: bore.r, angleDeg: Math.round(mean) });
      }
      if (found.length) keyway = { ...found[0], count: found.length };
    }
  }

  return {
    origin: o, axis: a, ref, ref2, tMin, tMax, rMax: roundSize(rMax),
    cylinders, shoulders, breaks, holes, gear, keyway,
    slenderness: (tMax - tMin) / Math.max(1e-6, 2 * rMax),
  };
}

/** Algebraic (Kåsa) circle fit: minimise Σ (x² + y² + Dx + Ey + F)². */
function kasaFit(pts: Array<[number, number]>): { cx: number; cy: number; r: number } | null {
  if (pts.length < 3) return null;
  let sx = 0, sy = 0, sxx = 0, syy = 0, sxy = 0, sz = 0, sxz = 0, syz = 0;
  const n = pts.length;
  for (const [x, y] of pts) { const z = x * x + y * y; sx += x; sy += y; sxx += x * x; syy += y * y; sxy += x * y; sz += z; sxz += x * z; syz += y * z; }
  // normal equations [sxx sxy sx; sxy syy sy; sx sy n] [D E F]ᵀ = −[sxz syz sz]ᵀ
  const M = [[sxx, sxy, sx], [sxy, syy, sy], [sx, sy, n]], b = [-sxz, -syz, -sz];
  const det = (m: number[][]) => m[0][0] * (m[1][1] * m[2][2] - m[1][2] * m[2][1]) - m[0][1] * (m[1][0] * m[2][2] - m[1][2] * m[2][0]) + m[0][2] * (m[1][0] * m[2][1] - m[1][1] * m[2][0]);
  const d0 = det(M);
  if (Math.abs(d0) < 1e-12) return null;
  const col = (k: number) => M.map((row, i) => row.map((v, j) => (j === k ? b[i] : v)));
  const D = det(col(0)) / d0, E = det(col(1)) / d0, F = det(col(2)) / d0;
  const cx = -D / 2, cy = -E / 2, rr = cx * cx + cy * cy - F;
  return rr > 0 ? { cx, cy, r: Math.sqrt(rr) } : null;
}

function distToAxis(p: V3, o: V3, a: V3): number {
  const r = sub(p, o);
  return len(sub(r, [a[0] * dot(r, a), a[1] * dot(r, a), a[2] * dot(r, a)]));
}
function circularMean(degs: number[]): number {
  let s = 0, c = 0;
  for (const d of degs) { s += Math.sin((d * Math.PI) / 180); c += Math.cos((d * Math.PI) / 180); }
  return ((Math.atan2(s, c) * 180) / Math.PI + 360) % 360;
}
/** Axial material thickness at radius ρ from the shoulder faces covering it (fallback: full length). */
function materialSpanAt(shoulders: ProfileShoulder[], rho: number, full: number): number {
  const cov = shoulders.filter((s) => s.r0 - 0.05 <= rho && s.r1 + 0.05 >= rho).map((s) => s.t);
  return cov.length >= 2 ? Math.max(...cov) - Math.min(...cov) : full;
}
/** Round a measured size: snap to 0.01 mm, and to the integer / half when within 0.03 mm (tessellation noise). */
export function roundSize(v: number): number {
  const r2 = Math.round(v * 100) / 100;
  const half = Math.round(v * 2) / 2;
  return Math.abs(v - half) < 0.03 ? half : r2;
}
