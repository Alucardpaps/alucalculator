/**
 * Cuts and holes made with the Part Studio's own tools (sketch + extrude-cut, hole feature, linear /
 * circular / mirror patterns) become sheet-metal cut-outs in the flat pattern.
 *
 * The Part Studio edits the folded sheet part as an imported solid in its own space, which is the
 * folded mesh translated by `studioAnchor(model)`. Every cut / hole feature of that document is
 * turned into 3D loops (pattern copies included), each loop point is projected onto the folded
 * sheet with a BVH closest-point query and read back in flat-pattern coordinates through the mesh's
 * flat attribute; the loop is then stored as an SmCut in the folded coordinates of the face it
 * lies on (base plane, or flange u / b), so it follows that face when the model is edited and a
 * cut across a bend maps into the unrolled neutral fibre without distortion.
 *
 * Methodology: projection onto the sheet = normal cut (perpendicular to the sheet) — the
 * SolidWorks "normal cut" semantics. Heuristic Tier; regression tests in sheet-metal-direct.test.ts.
 */
import * as THREE from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import { planeBasis, selectRegions, sketchToWorld, type Feature, type HoleFeature, type PartDoc, type SketchFeature } from '@/cad/part/features';
import { buildFoldedMesh } from './foldMesh';
import { locateFlat, regenerate, type SmCut, type SmModel } from './model';
import type { V2 } from './geom2d';

export interface DocLoop {
  featureId: string;
  index: number;
  name: string;
  sig: string;
  /** closed loop in Part Studio space (mm) */
  pts: THREE.Vector3[];
  /** set for hole features: centre and diameter */
  circle?: { c: THREE.Vector3; d: number };
  /** cut direction (plane normal) and the span along it, mm: everything of the sheet inside it is cut */
  normal: THREE.Vector3;
  span: [number, number];
}

/** Part Studio space = world mm minus this anchor (centre of the base bounding box, at height 0). */
export function studioAnchor(model: SmModel): THREE.Vector3 {
  const c = model.base.contour;
  const x0 = Math.min(...c.map((p) => p.x)), x1 = Math.max(...c.map((p) => p.x));
  const y0 = Math.min(...c.map((p) => p.y)), y1 = Math.max(...c.map((p) => p.y));
  return new THREE.Vector3((x0 + x1) / 2, 0, -(y0 + y1) / 2);
}

const sigOf = (pts: THREE.Vector3[], extra = ''): string => `v2|${extra}|${pts.map((p) => `${p.x.toFixed(2)},${p.y.toFixed(2)},${p.z.toFixed(2)}`).join(';')}`;

function baseLoops(doc: PartDoc, f: Feature): DocLoop[] {
  if ((f as { suppressed?: boolean }).suppressed) return [];
  if (f.type === 'extrude' && f.operation === 'cut') {
    const sk = doc.features.find((x): x is SketchFeature => x.type === 'sketch' && x.id === f.sketchId);
    if (!sk) return [];
    return selectRegions(sk.sketch, f.regionKeys).map((r, i) => {
      const pts = r.outer.map((p) => sketchToWorld(sk.plane, p.x, p.y));
      const n = planeBasis(sk.plane).n;
      const d = f.distance;
      const span: [number, number] = f.direction === 'normal' ? [-0.5, d] : f.direction === 'reverse' ? [-d, 0.5] : [-d / 2, d / 2];
      return { featureId: f.id, index: i, name: f.name, sig: sigOf(pts, `${f.direction}${d}`), pts, normal: n, span };
    });
  }
  if (f.type === 'hole') {
    const h = f as HoleFeature;
    const centers: Array<{ x: number; y: number }> = [];
    const sk = h.sketchId ? doc.features.find((x): x is SketchFeature => x.type === 'sketch' && x.id === h.sketchId) : undefined;
    if (sk) for (const e of sk.sketch.entities) if (e.type === 'point' && sk.sketch.points[e.p]) centers.push({ x: sk.sketch.points[e.p].x, y: sk.sketch.points[e.p].y });
    if (!centers.length) centers.push(h.center);
    const frame = sk && h.sketchId ? sk.plane : h.plane;
    return centers.map((c, i) => {
      const ctr = sketchToWorld(frame, c.x, c.y);
      const r = h.diameter / 2;
      const pts = Array.from({ length: 24 }, (_, k) => sketchToWorld(frame, c.x + r * Math.cos((k * Math.PI) / 12), c.y + r * Math.sin((k * Math.PI) / 12)));
      const depth = Math.max(0.5, h.isThroughAll ? 1000 : h.depth);
      const span: [number, number] = h.direction === 'normal' ? [-1, depth] : [-depth, 1];
      return { featureId: f.id, index: i, name: h.name, sig: sigOf(pts, `d${h.diameter}|${h.direction ?? ''}${depth}`), pts, circle: { c: ctr, d: h.diameter }, normal: planeBasis(frame).n, span };
    });
  }
  return [];
}

/** All cut / hole loops of a Part Studio document, with the copies made by patterns. */
export function docCutLoops(doc: PartDoc): DocLoop[] {
  const byFeature = new Map<string, DocLoop[]>();
  const out: DocLoop[] = [];
  const add = (id: string, loops: DocLoop[]) => { byFeature.set(id, loops); out.push(...loops); };
  const clone = (l: DocLoop, id: string, idx: number, name: string, fn: (v: THREE.Vector3) => THREE.Vector3): DocLoop => {
    const pts = l.pts.map((p) => fn(p.clone()));
    // directions follow the transform (a point 1 mm along the normal is transformed too)
    const o = fn(new THREE.Vector3(0, 0, 0)), n = fn(l.normal.clone()).sub(o).normalize();
    return { featureId: id, index: idx, name, sig: sigOf(pts, `${l.circle ? `d${l.circle.d}` : ''}${l.sig.split('|')[0]}`), pts, circle: l.circle ? { c: fn(l.circle.c.clone()), d: l.circle.d } : undefined, normal: n, span: l.span };
  };
  const axisVec = (a: 'X' | 'Y' | 'Z') => (a === 'X' ? new THREE.Vector3(1, 0, 0) : a === 'Y' ? new THREE.Vector3(0, 1, 0) : new THREE.Vector3(0, 0, 1));
  for (const f of doc.features) {
    if ((f as { suppressed?: boolean }).suppressed) continue;
    if (f.type === 'extrude' || f.type === 'hole') { add(f.id, baseLoops(doc, f)); continue; }
    if (f.type !== 'linearPattern' && f.type !== 'circularPattern' && f.type !== 'mirror') continue;
    const src = byFeature.get(f.targetFeatureId);
    if (!src || !src.length) continue;
    const copies: DocLoop[] = [];
    let k = 0;
    if (f.type === 'linearPattern') {
      const v1 = axisVec(f.dir1Axis), v2 = axisVec(f.dir2Axis || (f.dir1Axis === 'X' ? 'Y' : 'X'));
      const c1 = Math.max(1, f.dir1Count), c2 = f.dir2Enabled ? Math.max(1, f.dir2Count || 1) : 1;
      for (let i = 0; i < c1; i++) for (let j = 0; j < c2; j++) {
        if (i === 0 && j === 0) continue;
        const off = v1.clone().multiplyScalar(i * f.dir1Spacing).addScaledVector(v2, j * (f.dir2Spacing || 0));
        for (const l of src) copies.push(clone(l, f.id, k++, f.name, (v) => v.add(off)));
      }
    } else if (f.type === 'circularPattern') {
      const count = Math.max(2, f.count), step = (((f.totalAngle || 360) / count) * Math.PI) / 180, ax = axisVec(f.axis);
      for (let i = 1; i < count; i++) {
        const m = new THREE.Matrix4().makeRotationAxis(ax, i * step);
        for (const l of src) copies.push(clone(l, f.id, k++, f.name, (v) => v.applyMatrix4(m)));
      }
    } else {
      const sc = f.plane === 'YZ' ? [-1, 1, 1] : f.plane === 'XZ' ? [1, -1, 1] : [1, 1, -1];
      for (const l of src) copies.push(clone(l, f.id, k++, f.name, (v) => v.set(v.x * sc[0], v.y * sc[1], v.z * sc[2])));
    }
    add(f.id, copies);
  }
  return out;
}

export const withoutDocCuts = (m: SmModel): SmModel => ({ ...m, features: m.features.filter((f) => !(f.kind === 'cut' && f.source)) });

interface Projector {
  /** flat coordinates of the sheet point nearest to a world point */
  flatOf: (world: THREE.Vector3) => V2 | null;
  /** flat coordinates of every crossing of the sheet by a line along `normal` through each point, within the span */
  crossings: (pts: THREE.Vector3[], normal: THREE.Vector3, span: [number, number]) => V2[][];
}

function makeProjector(model: SmModel): Projector {
  const clean = withoutDocCuts(model);
  const res = regenerate(clean);
  const mesh = buildFoldedMesh(clean, res, 4);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(mesh.positions, 3));
  const bvh = new MeshBVH(g);
  const target = { point: new THREE.Vector3(), distance: 0, faceIndex: 0 };
  // MeshBVH reorders the index buffer: face → original vertices through it
  const flatAt = (faceIndex: number, point: THREE.Vector3): V2 => {
    const idx = g.getIndex()!;
    const v = [idx.getX(faceIndex * 3), idx.getX(faceIndex * 3 + 1), idx.getX(faceIndex * 3 + 2)];
    const P = v.map((i) => new THREE.Vector3().fromArray(mesh.positions, i * 3));
    const bc = new THREE.Vector3();
    new THREE.Triangle(P[0], P[1], P[2]).getBarycoord(point, bc);
    const fl = mesh.flat;
    return { x: fl[v[0] * 2] * bc.x + fl[v[1] * 2] * bc.y + fl[v[2] * 2] * bc.z, y: fl[v[0] * 2 + 1] * bc.x + fl[v[1] * 2 + 1] * bc.y + fl[v[2] * 2 + 1] * bc.z };
  };
  return {
    flatOf: (w) => {
      const hit = bvh.closestPointToPoint(w, target);
      return hit ? flatAt(hit.faceIndex, hit.point) : null;
    },
    crossings: (pts, normal, span) => {
      const per = pts.map((p) => {
        const ray = new THREE.Ray(p.clone().addScaledVector(normal, span[0]), normal.clone().normalize());
        const hits = bvh.raycast(ray, THREE.DoubleSide, 0, span[1] - span[0]).sort((x, y) => x.distance - y.distance);
        const uniq = hits.filter((h, i) => i === 0 || h.distance - hits[i - 1].distance > 1e-4);
        const entries: V2[] = [];
        for (let i = 0; i + 1 < uniq.length; i += 2) entries.push(flatAt(uniq[i].faceIndex as number, uniq[i].point));
        return entries;
      });
      const n = Math.min(...per.map((e) => e.length));
      return Array.from({ length: Number.isFinite(n) ? n : 0 }, (_, j) => per.map((e) => e[j]));
    },
  };
}

/**
 * Brings the sheet-metal cuts in line with the Part Studio document: new cut / hole features add
 * cuts (one per sheet crossing along the cut direction, so a through-all hole in a tray goes
 * through both walls), removed or suppressed ones delete theirs, edited ones are replaced;
 * unchanged ones keep their (face-relative) position.
 */
export function syncDocCuts(model: SmModel, doc: PartDoc | null | undefined): SmModel {
  const loops = doc ? docCutLoops(doc) : [];
  const key = (featureId: string, index: number) => `${featureId}#${index}`;
  const wanted = new Map(loops.map((l) => [key(l.featureId, l.index), l]));
  const have = new Map<string, SmCut[]>();
  for (const f of model.features) if (f.kind === 'cut' && f.source) { const k = key(f.source.featureId, Math.floor(f.source.index / 16)); (have.get(k) || have.set(k, []).get(k)!).push(f); }
  const stale = (f: SmCut) => { const l = wanted.get(key(f.source!.featureId, Math.floor(f.source!.index / 16))); return !l || l.sig !== f.source!.sig; };
  const keep = model.features.filter((f) => !(f.kind === 'cut' && f.source && stale(f)));
  const need = loops.filter((l) => !(have.get(key(l.featureId, l.index)) ?? []).some((c) => c.source!.sig === l.sig));
  if (!need.length && keep.length === model.features.length) return model;
  const anchor = studioAnchor(model);
  const proj = makeProjector(model);
  const res = regenerate(withoutDocCuts(model));
  const added: SmCut[] = [];
  const total = (id: string) => loops.filter((x) => x.featureId === id).length;
  for (const l of need) {
    const world = l.pts.map((p) => p.clone().add(anchor));
    const centerW = l.circle ? l.circle.c.clone().add(anchor) : null;
    const nrm = l.normal.clone().normalize();
    let sets = proj.crossings(centerW ? [...world, centerW] : world, nrm, l.span);
    if (!sets.length) {
      const fp = world.map((p) => proj.flatOf(p));
      const cp = centerW ? proj.flatOf(centerW) : null;
      if (fp.some((p) => !p)) continue;
      sets = [centerW ? [...(fp as V2[]), cp as V2] : (fp as V2[])];
    }
    sets.forEach((flatSet, j) => {
      const fp = centerW ? flatSet.slice(0, -1) : flatSet;
      const cen = centerW ? flatSet[flatSet.length - 1] : { x: fp.reduce((s2, p) => s2 + p.x, 0) / fp.length, y: fp.reduce((s2, p) => s2 + p.y, 0) / fp.length };
      const loc = locateFlat(model, res, cen);
      const owner = loc.face === 'flange' ? res.elements.find((e) => e.flangeId === loc.flangeId) : undefined;
      const rel = fp.map((p) => {
        const d = { x: p.x - cen.x, y: p.y - cen.y };
        return owner ? { x: d.x * owner.frame.n.x + d.y * owner.frame.n.y, y: d.x * owner.frame.t.x + d.y * owner.frame.t.y } : d;
      });
      const many = total(l.featureId) > 1 || sets.length > 1;
      added.push({
        id: `pd-${l.featureId}-${l.index}-${j}`, kind: 'cut',
        name: many ? `${l.name} (${l.index + 1}.${j + 1})` : l.name,
        face: loc.face === 'flange' ? { kind: 'flange', id: loc.flangeId! } : { kind: 'base' },
        shape: l.circle ? 'circle' : 'poly', x: loc.x, y: loc.y,
        ...(l.circle ? { d: l.circle.d } : { points: rel }),
        source: { featureId: l.featureId, index: l.index * 16 + j, sig: l.sig },
      });
    });
  }
  return { ...model, features: [...keep, ...added] };
}
