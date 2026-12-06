/**
 * Part Studio dress-up features on finished bodies: Fillet / Chamfer on picked edges,
 * Draft on picked faces and Rib from an open sketch. Pure geometry (millimetres); every
 * builder returns raw triangle soup or a tool solid, `features.ts` normalises winding and
 * runs the CSG.
 *
 * Methodology:
 *  - Fillet / Chamfer: constant-radius rolling-ball cross-section (tangent distance
 *    s = r / tan(α/2), centre on the bisector at r / sin(α/2)) and equal-distance chamfer,
 *    swept along the edge chain and subtracted from convex edges / added to concave edges —
 *    Heuristic Tier, regression-tested in src/tests/part-dress-features.test.ts.
 *  - Draft: each picked face is rotated about its hinge line on the neutral plane
 *    (n' = n·cosθ + u⊥·sinθ); vertices move to the intersection of the drafted plane with
 *    their unchanged neighbour planes — Heuristic Tier, regression-tested (prismatoid volume).
 *  - Rib: open sketch chain thickened symmetrically about its plane and filled towards
 *    the body by ray casting in the sketch plane — Heuristic Tier, regression-tested.
 */
import * as THREE from 'three';
import { tri, soup, solvePlanes, conformTJunctions, capTriangles, newellNormal } from './advancedFeatures';

type V3 = THREE.Vector3;
export type V3t = [number, number, number];

/** A chain of feature edges picked on the model (world mm). */
export interface EdgeChain { pts: V3t[]; closed: boolean }

const vec = (a: V3t) => new THREE.Vector3(a[0], a[1], a[2]);
const arr = (v: V3): V3t => [round(v.x), round(v.y), round(v.z)];
const round = (x: number) => Math.round(x * 1e5) / 1e5;

// ───────────────────────────── edge picking ─────────────────────────────

function segDist(p: V3, a: V3, b: V3) {
  const d = b.clone().sub(a);
  const t = Math.max(0, Math.min(1, p.clone().sub(a).dot(d) / Math.max(d.lengthSq(), 1e-12)));
  return a.clone().addScaledVector(d, t).distanceTo(p);
}

/**
 * Pick the feature edge nearest to `p` (within `tol`) and grow it into a tangent-continuous
 * chain (SolidWorks "tangent propagation"): neighbours sharing an end point whose direction
 * turns by less than 35° are added, so a picked arc / circle rim comes as one chain.
 * `edges` is the flat segment list of `featureEdges`.
 */
export function chainFromPick(edges: Float32Array, p: V3, tol: number): EdgeChain | null {
  const segs: [V3, V3][] = [];
  for (let i = 0; i < edges.length; i += 6) segs.push([new THREE.Vector3(edges[i], edges[i + 1], edges[i + 2]), new THREE.Vector3(edges[i + 3], edges[i + 4], edges[i + 5])]);
  let best = -1, bestD = tol;
  segs.forEach(([a, b], i) => { const d = segDist(p, a, b); if (d < bestD) { bestD = d; best = i; } });
  if (best < 0) return null;
  const used = new Set([best]);
  const near = (a: V3, b: V3) => a.distanceToSquared(b) < 1e-6;
  const cosTurn = Math.cos((35 * Math.PI) / 180);
  /** extend from `end` heading along `dir` */
  const grow = (end: V3, dir: V3): V3[] => {
    const out: V3[] = [];
    let cur = end.clone(), d = dir.clone();
    for (let guard = 0; guard < 4096; guard++) {
      let pick = -1, pickDot = cosTurn, next: V3 | null = null;
      segs.forEach(([a, b], i) => {
        if (used.has(i)) return;
        const other = near(a, cur) ? b : near(b, cur) ? a : null;
        if (!other) return;
        const nd = other.clone().sub(cur).normalize();
        const c = nd.dot(d);
        if (c > pickDot) { pickDot = c; pick = i; next = other; }
      });
      if (pick < 0 || !next) break;
      used.add(pick);
      out.push(next);
      d = (next as V3).clone().sub(cur).normalize();
      cur = next;
    }
    return out;
  };
  const [a, b] = segs[best];
  const fwd = grow(b, b.clone().sub(a).normalize());
  const closed = fwd.length > 1 && near(fwd[fwd.length - 1], a);
  let pts: V3[];
  if (closed) pts = [a, b, ...fwd.slice(0, -1)];
  else {
    const back = grow(a, a.clone().sub(b).normalize());
    pts = [...back.reverse(), a, b, ...fwd];
  }
  return { pts: pts.map(arr), closed };
}

/** Same chain (as a set of segments, either direction / start)? */
export function sameChain(x: EdgeChain, y: EdgeChain): boolean {
  if (x.closed !== y.closed || x.pts.length !== y.pts.length) return false;
  const key = (c: EdgeChain) => c.pts.map((q) => q.map((v) => v.toFixed(2)).join(',')).sort().join('|');
  return key(x) === key(y);
}

// ───────────────────────────── fillet / chamfer ─────────────────────────────

interface EdgeFaces { n1: V3; n2: V3; t1: V3; t2: V3 }

/** The two faces meeting along segment a–b of the body: outward normals and the in-face
 * directions pointing away from the edge. Null when the segment is not a body edge. */
function edgeFaces(pos: THREE.BufferAttribute | THREE.InterleavedBufferAttribute, a: V3, b: V3): EdgeFaces | null {
  const e = b.clone().sub(a);
  const L = e.length();
  if (L < 1e-6) return null;
  e.divideScalar(L);
  const m = a.clone().add(b).multiplyScalar(0.5);
  const tol = Math.max(1e-3, L * 1e-4);
  const clusters: { n: V3; t: V3; reach: number }[] = [];
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3(), q = new THREE.Vector3();
  const trg = new THREE.Triangle();
  for (let i = 0; i < pos.count; i += 3) {
    A.fromBufferAttribute(pos, i); B.fromBufferAttribute(pos, i + 1); C.fromBufferAttribute(pos, i + 2);
    trg.set(A, B, C);
    const n = trg.getNormal(new THREE.Vector3());
    if (n.lengthSq() < 0.5 || Math.abs(n.dot(e)) > 0.02) continue;
    if (trg.closestPointToPoint(m, q).distanceToSquared(m) > tol * tol) continue;
    const t = new THREE.Vector3().crossVectors(e, n).normalize();
    const cen = A.clone().add(B).add(C).divideScalar(3).sub(m);
    const side = cen.dot(t);
    let cl = clusters.find((c) => c.n.dot(n) > 0.999);
    if (!cl) { cl = { n, t: side < 0 ? t.negate() : t, reach: Math.abs(side) }; clusters.push(cl); }
    else if (Math.abs(side) > cl.reach) { cl.t = side < 0 ? t.negate() : t; cl.reach = Math.abs(side); }
  }
  if (clusters.length !== 2) return null;
  return { n1: clusters[0].n, n2: clusters[1].n, t1: clusters[0].t, t2: clusters[1].t };
}

/**
 * Tool solid that rounds (kind 'fillet', radius r) or bevels (kind 'chamfer', distance r)
 * one edge chain of the body. `convex` says whether it must be subtracted (convex edge) or
 * added (concave edge). Null when the chain is not on the body or the faces are tangent.
 */
export function edgeTool(body: THREE.BufferGeometry, chain: EdgeChain, kind: 'fillet' | 'chamfer', r: number): { tool: THREE.BufferGeometry; convex: boolean } | null {
  if (!(r > 0) || chain.pts.length < 2) return null;
  const g = body.index ? body.toNonIndexed() : body;
  const pos = g.getAttribute('position');
  const P = chain.pts.map(vec);
  const nSeg = chain.closed ? P.length : P.length - 1;
  const faces: EdgeFaces[] = [];
  for (let i = 0; i < nSeg; i++) {
    const f = edgeFaces(pos, P[i], P[(i + 1) % P.length]);
    if (!f) return null;
    // keep face 1 / face 2 consistent along the chain
    if (faces.length && f.n1.dot(faces[faces.length - 1].n1) < f.n2.dot(faces[faces.length - 1].n1)) {
      faces.push({ n1: f.n2, n2: f.n1, t1: f.t2, t2: f.t1 });
    } else faces.push(f);
  }
  if (chain.closed && faces.length > 1 && faces[0].n1.dot(faces[nSeg - 1].n1) < faces[0].n1.dot(faces[nSeg - 1].n2)) return null;
  const convex = faces[0].t1.dot(faces[0].n2) < 0;
  if (faces.some((f) => (f.t1.dot(f.n2) < 0) !== convex)) return null; // mixed convex / concave chain

  const ARC = 16;
  const sections: V3[][] = [];
  const dirs: V3[] = [];
  const avg = (u: V3, v: V3) => u.clone().add(v).normalize();
  for (let i = 0; i < P.length; i++) {
    const prev = chain.closed ? faces[(i - 1 + nSeg) % nSeg] : faces[Math.max(0, i - 1)];
    const next = chain.closed ? faces[i % nSeg] : faces[Math.min(nSeg - 1, i)];
    const ePrev = chain.closed || i > 0 ? P[i].clone().sub(P[(i - 1 + P.length) % P.length]).normalize() : null;
    const eNext = chain.closed || i < P.length - 1 ? P[(i + 1) % P.length].clone().sub(P[i]).normalize() : null;
    const ev = ePrev && eNext ? avg(ePrev, eNext) : (ePrev || eNext)!;
    const n1 = avg(prev.n1, next.n1), n2 = avg(prev.n2, next.n2);
    // in-face directions perpendicular to the local edge direction
    const t1 = new THREE.Vector3().crossVectors(ev, n1).normalize();
    if (t1.dot(avg(prev.t1, next.t1)) < 0) t1.negate();
    const t2 = new THREE.Vector3().crossVectors(ev, n2).normalize();
    if (t2.dot(avg(prev.t2, next.t2)) < 0) t2.negate();
    const alpha = Math.acos(Math.max(-1, Math.min(1, t1.dot(t2))));
    if (alpha < 1e-3 || alpha > Math.PI - 1e-3) return null; // tangent faces: nothing to round
    const E = P[i];
    const bis = t1.clone().add(t2).normalize();
    // push the outer corner of the tool off the faces so the boolean never meets them edge-on
    const margin = Math.max(0.05, 0.25 * r);
    const Eo = E.clone().addScaledVector(bis, -margin);
    let sec: V3[];
    if (kind === 'chamfer') {
      sec = [Eo, E.clone().addScaledVector(t1, r), E.clone().addScaledVector(t2, r)];
    } else {
      const s = r / Math.tan(alpha / 2);
      const Cc = E.clone().addScaledVector(bis, r / Math.sin(alpha / 2));
      const T1 = E.clone().addScaledVector(t1, s), T2 = E.clone().addScaledVector(t2, s);
      const u = T1.clone().sub(Cc).normalize(), v = T2.clone().sub(Cc).normalize();
      const phi = Math.acos(Math.max(-1, Math.min(1, u.dot(v))));
      sec = [Eo, T1];
      for (let k = 1; k < ARC; k++) {
        const w = k / ARC;
        const d = u.clone().multiplyScalar(Math.sin((1 - w) * phi)).addScaledVector(v, Math.sin(w * phi)).divideScalar(Math.sin(phi));
        sec.push(Cc.clone().addScaledVector(d, r));
      }
      sec.push(T2);
    }
    if (newellNormal(sec).dot(ev) < 0) sec.reverse();
    sections.push(sec);
    dirs.push(ev);
  }
  if (!chain.closed) {
    // 10 µm past both ends so the tool caps never coincide with the end faces
    const ext = 1e-2;
    sections[0] = sections[0].map((q) => q.clone().addScaledVector(dirs[0], -ext));
    const k = sections.length - 1;
    sections[k] = sections[k].map((q) => q.clone().addScaledVector(dirs[k], ext));
  }
  const out: number[] = [];
  const m = sections[0].length;
  const rings = chain.closed ? sections.length : sections.length - 1;
  for (let i = 0; i < rings; i++) {
    const S0 = sections[i], S1 = sections[(i + 1) % sections.length];
    for (let j = 0; j < m; j++) {
      const a = S0[j], b = S0[(j + 1) % m], c = S1[(j + 1) % m], d = S1[j];
      tri(out, a, b, c);
      tri(out, a, c, d);
    }
  }
  if (!chain.closed) {
    capTriangles(out, sections[0], dirs[0].clone().negate());
    capTriangles(out, sections[sections.length - 1], dirs[dirs.length - 1]);
  }
  return { tool: soup(out), convex };
}

/**
 * Snap vertices closer than `tol` together and drop the triangles that collapse. Booleans
 * against a swept tool recompute the same end-face intersection twice in float32, leaving
 * µm-wide slits; welding closes them without moving anything visibly.
 */
export function weldVertices(g: THREE.BufferGeometry, tol = 2e-3): THREE.BufferGeometry {
  const src = g.index ? g.toNonIndexed() : g;
  const pos = src.getAttribute('position');
  const cell = tol * 2;
  const grid = new Map<string, V3[]>();
  const snap = (v: V3): V3 => {
    const cx = Math.floor(v.x / cell), cy = Math.floor(v.y / cell), cz = Math.floor(v.z / cell);
    for (let i = -1; i <= 1; i++) for (let j = -1; j <= 1; j++) for (let k = -1; k <= 1; k++) {
      for (const q of grid.get(`${cx + i},${cy + j},${cz + k}`) || []) if (q.distanceToSquared(v) <= tol * tol) return q;
    }
    const key = `${cx},${cy},${cz}`;
    const l = grid.get(key);
    if (l) l.push(v); else grid.set(key, [v]);
    return v;
  };
  const out: number[] = [];
  for (let i = 0; i < pos.count; i += 3) {
    const a = snap(new THREE.Vector3().fromBufferAttribute(pos, i));
    const b = snap(new THREE.Vector3().fromBufferAttribute(pos, i + 1));
    const c = snap(new THREE.Vector3().fromBufferAttribute(pos, i + 2));
    if (a === b || b === c || a === c) continue;
    tri(out, a, b, c);
  }
  return soup(out);
}

// ───────────────────────────── draft ─────────────────────────────

export interface DraftFace { n: V3t; d: number }

/**
 * Tilt the picked planar faces by `angleDeg` about their hinge line on the neutral plane
 * u·p = h0 (u = pull direction), tapering the part inwards along u (mould draft).
 * Returns the drafted solid, or an error code.
 */
export function draftSolid(g: THREE.BufferGeometry, faces: DraftFace[], pull: V3, h0: number, angleDeg: number): { geometry: THREE.BufferGeometry | null; error?: string } {
  if (!faces.length) return { geometry: null, error: 'draft-faces' };
  if (!(Math.abs(angleDeg) > 0) || Math.abs(angleDeg) >= 45) return { geometry: null, error: 'draft-angle' };
  const raw = g.index ? g.toNonIndexed() : g;
  raw.computeBoundingBox();
  const size = raw.boundingBox!.getSize(new THREE.Vector3());
  const eps = Math.max(size.x, size.y, size.z, 1e-6) * 1e-5;
  const src = conformTJunctions(raw, eps);
  const pos = src.getAttribute('position');
  const u = pull.clone().normalize();
  const th = (angleDeg * Math.PI) / 180;
  const planeTol = Math.max(eps * 10, 1e-3);

  // drafted planes: n'·p = d'
  const drafted: { n: V3; d: number; n2: V3; d2: number }[] = [];
  for (const f of faces) {
    const n = vec(f.n).normalize();
    if (Math.abs(n.dot(u)) > 0.99) return { geometry: null, error: 'draft-face' };
    const up = u.clone().addScaledVector(n, -u.dot(n)).normalize();
    const n2 = n.clone().multiplyScalar(Math.cos(th)).addScaledVector(up, Math.sin(th)).normalize();
    const hinge = solvePlanes([n, u], [f.d, h0]);
    drafted.push({ n, d: f.d, n2, d2: n2.dot(hinge) });
  }

  // planes around every vertex
  const vk = (p: V3) => `${Math.round(p.x / eps)},${Math.round(p.y / eps)},${Math.round(p.z / eps)}`;
  const around = new Map<string, { p: V3; planes: { n: V3; d: number }[] }>();
  const A = new THREE.Vector3(), B = new THREE.Vector3(), C = new THREE.Vector3();
  let hit = 0;
  for (let i = 0; i < pos.count; i += 3) {
    A.fromBufferAttribute(pos, i); B.fromBufferAttribute(pos, i + 1); C.fromBufferAttribute(pos, i + 2);
    const n = new THREE.Triangle(A, B, C).getNormal(new THREE.Vector3());
    if (n.lengthSq() < 0.5) continue;
    const d = n.dot(A);
    if (drafted.some((q) => q.n.dot(n) > 0.999 && Math.abs(q.d - d) < planeTol)) hit++;
    for (const p of [A, B, C]) {
      const k = vk(p);
      let rec = around.get(k);
      if (!rec) { rec = { p: p.clone(), planes: [] }; around.set(k, rec); }
      if (!rec.planes.some((q) => q.n.dot(n) > 0.99999)) rec.planes.push({ n, d });
    }
  }
  if (!hit) return { geometry: null, error: 'draft-faces' };

  const moved = new Map<string, V3>();
  for (const [k, rec] of around) {
    const rows: { n: V3; b: number }[] = [];
    const fixed: { n: V3; b: number }[] = [];
    for (const pl of rec.planes) {
      const dr = drafted.find((q) => q.n.dot(pl.n) > 0.999 && Math.abs(q.d - pl.d) < planeTol);
      if (dr) rows.push({ n: dr.n2, b: dr.d2 - dr.n2.dot(rec.p) });
      else fixed.push({ n: pl.n, b: 0 });
    }
    if (!rows.length) continue;
    // drafted planes first, then the most independent fixed neighbours (up to three rows)
    for (const f of fixed) {
      if (rows.length >= 3) break;
      if (rows.length === 1 && Math.abs(f.n.dot(rows[0].n)) > 0.999) continue;
      if (rows.length === 2) {
        const ax = new THREE.Vector3().crossVectors(rows[0].n, rows[1].n);
        if (Math.abs(f.n.dot(ax)) < 1e-3 * ax.length()) continue;
      }
      rows.push(f);
    }
    const dlt = solvePlanes(rows.map((r) => r.n), rows.map((r) => r.b));
    if (!Number.isFinite(dlt.x) || dlt.length() > size.length()) return { geometry: null, error: 'draft-angle' };
    moved.set(k, rec.p.clone().add(dlt));
  }
  const out: number[] = [];
  const P = (i: number) => { const v = new THREE.Vector3().fromBufferAttribute(pos, i); return moved.get(vk(v)) ?? v; };
  for (let i = 0; i < pos.count; i += 3) tri(out, P(i), P(i + 1), P(i + 2));
  return { geometry: soup(out) };
}

// ───────────────────────────── rib ─────────────────────────────

/**
 * Rib: the open chain `chain` (world points on the sketch plane with normal `nrm`) filled
 * in the sketch plane up to the body and thickened symmetrically by `thickness`.
 * The side is chosen automatically (the one whose rays meet the body); `flip` swaps it.
 */
export function ribSolid(bodies: THREE.BufferGeometry[], chain: V3[], nrm: V3, thickness: number, flip: boolean): { geometry: THREE.BufferGeometry | null; error?: string } {
  if (chain.length < 2) return { geometry: null, error: 'rib-sketch' };
  if (!(thickness > 0)) return { geometry: null, error: 'empty' };
  // ribs are usually drawn corner to corner: pull the ends in by 1 µm so the rib's outer
  // face never runs exactly along a body edge (edge-on-edge booleans drop whole facets)
  chain = chain.map((p) => p.clone());
  for (const [i, j] of [[0, 1], [chain.length - 1, chain.length - 2]]) {
    const d = chain[j].clone().sub(chain[i]);
    if (d.length() > 1e-2) chain[i].addScaledVector(d.normalize(), 1e-3);
  }
  const n = nrm.clone().normalize();
  const mat = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide });
  const meshes = bodies.map((b) => new THREE.Mesh(b, mat));
  const ray = new THREE.Raycaster();
  const span = bodies.reduce((a, b) => { b.computeBoundingBox(); return a.union(b.boundingBox!); }, new THREE.Box3()).getSize(new THREE.Vector3()).length();
  ray.far = span * 2 + 1;

  // samples along the chain with their in-plane normals
  const total = chain.slice(1).reduce((a, p, i) => a + p.distanceTo(chain[i]), 0);
  const step = total / 96;
  const samples: { p: V3; side: V3 }[] = [];
  for (let i = 0; i < chain.length - 1; i++) {
    const a = chain[i], b = chain[i + 1];
    const L = a.distanceTo(b);
    if (L < 1e-9) continue;
    const side = new THREE.Vector3().crossVectors(n, b.clone().sub(a)).normalize();
    const k = Math.max(1, Math.ceil(L / step));
    for (let j = 0; j <= k; j++) {
      if (j === 0 && samples.length) continue;
      samples.push({ p: a.clone().lerp(b, j / k), side });
    }
  }
  const shoot = (sgn: number) => samples.map(({ p, side }) => {
    ray.set(p, side.clone().multiplyScalar(sgn));
    const hits = ray.intersectObjects(meshes, false);
    return hits.length ? hits[0].distance : null;
  });
  const left = shoot(1), right = shoot(-1);
  const score = (h: (number | null)[]) => h.filter((x) => x !== null).length;
  const mean = (h: (number | null)[]) => { const v = h.filter((x): x is number => x !== null); return v.length ? v.reduce((a, b) => a + b, 0) / v.length : Infinity; };
  let sgn = score(left) > score(right) || (score(left) === score(right) && mean(left) <= mean(right)) ? 1 : -1;
  if (flip) sgn = -sgn;
  const hits = sgn > 0 ? left : right;
  if (!hits.some((h) => h !== null)) return { geometry: null, error: 'rib-no-body' };
  // fill gaps from the nearest sampled neighbour
  for (let i = 0; i < hits.length; i++) if (hits[i] === null) {
    let j = 1;
    while (i - j >= 0 || i + j < hits.length) {
      const c = (i - j >= 0 ? hits[i - j] : null) ?? (i + j < hits.length ? hits[i + j] : null);
      if (c !== null) { hits[i] = c; break; }
      j++;
    }
  }
  // overlap into the body so the join is a clean boolean
  const overlap = Math.min(thickness, 1);
  const far = samples.map(({ p, side }, i) => p.clone().addScaledVector(side, sgn * (hits[i]! + overlap)));
  const loop = [...samples.map((s) => s.p), ...far.reverse()];

  // extrude the loop symmetrically along the sketch normal
  const x = chain[chain.length - 1].clone().sub(chain[0]).normalize();
  const y = new THREE.Vector3().crossVectors(n, x);
  const o = chain[0];
  let flat = loop.map((p) => new THREE.Vector2(p.clone().sub(o).dot(x), p.clone().sub(o).dot(y)));
  // drop duplicate and collinear samples: the triangulator skips them anyway, and the caps
  // must share every vertex with the side walls to stay watertight
  for (let changed = true; changed && flat.length > 3;) {
    changed = false;
    for (let i = 0; i < flat.length && flat.length > 3; i++) {
      const a = flat[(i - 1 + flat.length) % flat.length], b = flat[i], c = flat[(i + 1) % flat.length];
      const ab = b.clone().sub(a), bc = c.clone().sub(b);
      if (ab.lengthSq() < 1e-10 || Math.abs(ab.cross(bc)) < 1e-6 * Math.max(ab.length() * bc.length(), 1e-12)) {
        flat = flat.filter((_, j) => j !== i);
        changed = true;
        i--;
      }
    }
  }
  if (THREE.ShapeUtils.isClockWise(flat)) flat.reverse();
  const out: number[] = [];
  const h = thickness / 2;
  const lift = (q: THREE.Vector2, z: number) => o.clone().addScaledVector(x, q.x).addScaledVector(y, q.y).addScaledVector(n, z);
  // x × y = n, so a counter-clockwise loop faces +n on top and its walls face outwards
  for (let [i, j, k] of THREE.ShapeUtils.triangulateShape(flat, [])) {
    if (THREE.ShapeUtils.area([flat[i], flat[j], flat[k]]) < 0) [j, k] = [k, j];
    tri(out, lift(flat[i], h), lift(flat[j], h), lift(flat[k], h));
    tri(out, lift(flat[i], -h), lift(flat[k], -h), lift(flat[j], -h));
  }
  for (let i = 0; i < flat.length; i++) {
    const a = flat[i], b = flat[(i + 1) % flat.length];
    tri(out, lift(a, -h), lift(b, -h), lift(b, h));
    tri(out, lift(a, -h), lift(b, h), lift(a, h));
  }
  return { geometry: soup(out) };
}
