/**
 * POST-WELD FEATURES — a weldment machined like one part.
 *
 * The weldment keeps its own Part Studio feature history (`SubAssembly.weldmentDoc`). The
 * document starts with one `importedSolid` per member and per weld bead (the solids are
 * registered in `importedSolidBases`, all expressed in the frame of the first member, mm),
 * followed by the post-weld features the user adds with the Part Studio tools: extrude cuts,
 * holes, fillets, chamfers … The Part Studio engine (`regenerate`) is used unchanged, so a
 * cut that crosses several members removes material from each of them, and from the welds.
 *
 * The 3D studio shows each member with its machined body (member frame, scene cm) and the
 * machined beads / new bodies through `WeldmentsLayer`.
 *
 * Methodology Tier: Heuristic — CSG feature regeneration of the Part Studio engine
 * (three-bvh-csg), regression-tested in src/tests/weldment-studio.test.ts.
 */

import * as THREE from 'three';
import type { DesignPart, SubAssembly } from '../designStore';
import type { Feature, ImportedSolidFeature, PartDoc, RegenResult } from '@/cad/part/features';
import { regenerate, importedSolidBases } from '@/cad/part/features';
import { createCustomGeometry } from '../geometryFactory';
import { partQuat } from '../assembly/mateGeometry';
import type { WeldBead } from './weldmentTypes';
import { liveJoint } from './weldJoint';
import { buildJointBeadGeometry, buildBaseWeldGeometry } from './weldGeometryFactory';

export const WELD_SOLID_PREFIX = 'weld:';
const solidId = (key: string) => `ws-${key.replace(/[^a-zA-Z0-9_-]/g, '_')}`;

/** Pose (mm, rotation, scale) → world matrix in mm. */
function poseMatrix(p: DesignPart, withScale = true): THREE.Matrix4 {
  const s = withScale ? new THREE.Vector3(p.scale?.x || 1, p.scale?.y || 1, p.scale?.z || 1) : new THREE.Vector3(1, 1, 1);
  return new THREE.Matrix4().compose(new THREE.Vector3(p.position.x, p.position.y, p.position.z), partQuat(p), s);
}

function clean(g: THREE.BufferGeometry): THREE.BufferGeometry {
  let out = g.index ? g.toNonIndexed() : g.clone();
  for (const k of Object.keys(out.attributes)) if (k !== 'position') out.deleteAttribute(k);
  out.clearGroups();
  out = out.index ? out.toNonIndexed() : out;
  out.computeVertexNormals();
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

export interface WeldmentScene {
  weldment: SubAssembly & { weldmentDoc?: PartDoc };
  members: DesignPart[];
  beads: WeldBead[];
  base: DesignPart;
}

export function weldmentScene(parts: DesignPart[], subAssemblies: SubAssembly[], beads: WeldBead[], wid: string): WeldmentScene | null {
  const weldment = subAssemblies.find((sa) => sa.id === wid) as WeldmentScene['weldment'] | undefined;
  if (!weldment?.weldment) return null;
  const members = parts.filter((p) => p.subAssemblyId === wid);
  if (!members.length) return null;
  const ids = new Set(members.map((m) => m.id));
  return { weldment, members, beads: beads.filter((b) => ids.has(b.partAId) && ids.has(b.partBId)), base: members[0] };
}

/** A member's solid in the weldment frame (first member's frame), mm. */
export function memberSolid(part: DesignPart, base: DesignPart): THREE.BufferGeometry {
  const g = createCustomGeometry(part).clone();
  g.scale(10, 10, 10); // scene cm → mm (member local)
  g.applyMatrix4(poseMatrix(part));
  g.applyMatrix4(poseMatrix(base, false).invert());
  return clean(g);
}

/** A weld bead's solid in the weldment frame, mm. */
export function beadSolid(bead: WeldBead, parts: DesignPart[], base: DesignPart): THREE.BufferGeometry | null {
  let g: THREE.BufferGeometry;
  if (bead.joint) {
    const A = parts.find((p) => p.id === bead.partAId);
    if (!A) return null;
    g = buildJointBeadGeometry(bead, liveJoint(bead.joint, A, parts.find((p) => p.id === bead.partBId)));
    g.scale(10, 10, 10); // world cm → mm
  } else {
    g = buildBaseWeldGeometry(bead).clone();
    const d = Math.PI / 180;
    const r = bead.rotation || { x: 0, y: 0, z: 0 };
    g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler(r.x * d, r.y * d, r.z * d, 'XYZ')));
    g.scale(10, 10, 10);
    g.translate(bead.position.x, bead.position.y, bead.position.z);
  }
  g.applyMatrix4(poseMatrix(base, false).invert());
  return clean(g);
}

/** Post-weld features of a weldment document (everything after the imported solids). */
export function postWeldFeatures(doc: PartDoc | undefined): Feature[] {
  return (doc?.features || []).filter((f) => f.type !== 'importedSolid');
}

/**
 * The weldment's Part Studio document for the current members and beads: one imported solid
 * per member / bead (in that order — the welds come before the machining), then the stored
 * post-weld features. Also registers the solids with the Part Studio engine.
 */
export function weldmentDoc(scene: WeldmentScene, parts: DesignPart[]): PartDoc {
  const solids: ImportedSolidFeature[] = [];
  for (const m of scene.members) {
    importedSolidBases.set(m.id, memberSolid(m, scene.base));
    solids.push({ id: solidId(m.id), type: 'importedSolid', name: `Profil · ${m.name}`, partId: m.id });
  }
  for (const b of scene.beads) {
    const g = beadSolid(b, parts, scene.base);
    if (!g) continue;
    const key = `${WELD_SOLID_PREFIX}${b.id}`;
    importedSolidBases.set(key, g);
    solids.push({ id: solidId(key), type: 'importedSolid', name: `Kaynak · ${b.name}`, partId: key });
  }
  return { name: `⚙ ${scene.weldment.name}`, features: [...solids, ...postWeldFeatures(scene.weldment.weldmentDoc)] };
}

export interface MachinedWeldment {
  regen: RegenResult;
  /** machined body per owner (member id or `weld:<beadId>`), weldment frame mm */
  byOwner: Map<string, THREE.BufferGeometry>;
  /** bodies not tied to a member / bead (e.g. a new gusset extruded in the weldment), weldment frame mm */
  extra: THREE.BufferGeometry[];
  base: DesignPart;
}

const cache = new Map<string, { key: string; value: MachinedWeldment | null }>();

/**
 * Regenerates a weldment with its post-weld features (cached on the inputs).
 * Returns null when the weldment has no post-weld features (nothing to machine).
 */
export function machinedWeldment(parts: DesignPart[], subAssemblies: SubAssembly[], beads: WeldBead[], wid: string): MachinedWeldment | null {
  const scene = weldmentScene(parts, subAssemblies, beads, wid);
  if (!scene || !postWeldFeatures(scene.weldment.weldmentDoc).length) return null;
  const key = JSON.stringify([
    scene.weldment.weldmentDoc?.features,
    scene.members.map((m) => [m.id, m.kind, m.params, m.position, m.rotation, m.scale, m.holes, m.cuts]),
    scene.beads.map((b) => [b.id, b.type, b.legSizeMm, b.lengthMm, b.joint, b.position, b.rotation, b.intermittent, b.segmentLengthMm, b.pitchMm, b.rootOpeningMm]),
  ]);
  const hit = cache.get(wid);
  if (hit && hit.key === key) return hit.value;

  const doc = weldmentDoc(scene, parts);
  const regen = regenerate(doc);
  const ownerOf = new Map(doc.features.filter((f): f is ImportedSolidFeature => f.type === 'importedSolid').map((f) => [f.id, f.partId!]));
  const byOwner = new Map<string, THREE.BufferGeometry>();
  const extra: THREE.BufferGeometry[] = [];
  for (const b of regen.bodies) {
    const owner = ownerOf.get(b.featureId);
    if (owner && !byOwner.has(owner)) byOwner.set(owner, b.geometry);
    else extra.push(b.geometry);
  }
  const value: MachinedWeldment = { regen, byOwner, extra, base: scene.base };
  cache.set(wid, { key, value });
  return value;
}

/** Weldment frame (mm) → world scene units (cm). */
export function weldmentToWorldCm(g: THREE.BufferGeometry, base: DesignPart): THREE.BufferGeometry {
  const out = g.clone();
  out.applyMatrix4(poseMatrix(base, false));
  out.scale(0.1, 0.1, 0.1);
  out.computeVertexNormals();
  return out;
}

const EMPTY = new THREE.BufferGeometry();
EMPTY.setAttribute('position', new THREE.BufferAttribute(new Float32Array(0), 3));

const memberCache = new WeakMap<MachinedWeldment, Map<string, THREE.BufferGeometry>>();

/**
 * The machined body of one member in its own mesh frame (scene cm), or null when its weldment
 * has no post-weld features. A member merged into another body by a join shows nothing itself.
 */
export function machinedMemberGeometry(parts: DesignPart[], subAssemblies: SubAssembly[], beads: WeldBead[], part: DesignPart): THREE.BufferGeometry | null {
  const wid = part.subAssemblyId;
  if (!wid) return null;
  const mw = machinedWeldment(parts, subAssemblies, beads, wid);
  if (!mw) return null;
  let per = memberCache.get(mw);
  if (!per) { per = new Map(); memberCache.set(mw, per); }
  const hit = per.get(part.id);
  if (hit) return hit;
  const body = mw.byOwner.get(part.id);
  let out = EMPTY;
  if (body) {
    out = body.clone();
    out.applyMatrix4(poseMatrix(mw.base, false));
    out.applyMatrix4(poseMatrix(part).invert());
    out.scale(0.1, 0.1, 0.1);
    out.computeVertexNormals();
    out.computeBoundingBox();
    out.computeBoundingSphere();
  }
  per.set(part.id, out);
  return out;
}

/** Signed volume of a closed triangle mesh (mm³ when the geometry is in mm). */
export function meshVolume(g: THREE.BufferGeometry): number {
  const p = g.getAttribute('position');
  if (!p) return 0;
  const idx = g.getIndex();
  const n = idx ? idx.count : p.count;
  const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
  let v = 0;
  for (let i = 0; i < n; i += 3) {
    const i0 = idx ? idx.getX(i) : i, i1 = idx ? idx.getX(i + 1) : i + 1, i2 = idx ? idx.getX(i + 2) : i + 2;
    a.fromBufferAttribute(p, i0); b.fromBufferAttribute(p, i1); c.fromBufferAttribute(p, i2);
    v += a.dot(b.clone().cross(c)) / 6;
  }
  return Math.abs(v);
}
