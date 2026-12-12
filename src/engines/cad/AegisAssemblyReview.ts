/**
 * Geometric review of AI-generated assemblies.
 *
 * Measures the real part meshes (the ones the viewport and STEP export use) and
 * lists defects in plain words, so they can be sent back to the model for one
 * repair round. Closed-loop geometric feedback is the approach described in
 * CADSmith (arXiv 2603.26512). Tier: heuristic.
 */

import * as THREE from 'three';
import type { DesignPart } from '@/design-studio/designStore';
import { createCustomGeometry, createRawBaseShapeGeometry } from '@/design-studio/geometryFactory';

/** Parts closer than this count as touching, mm. */
const CONTACT_GAP_MM = 3;

interface Measured {
  part: DesignPart;
  box: THREE.Box3;
  volumeMm3: number;
}

/** The part mesh in world millimetres, as separate triangles. */
function worldMesh(part: DesignPart, exact: boolean): THREE.BufferGeometry {
  // Extents do not need the holes; mass does
  const src = exact && (part.holes?.length || part.cuts?.length) ? createCustomGeometry(part) : createRawBaseShapeGeometry(part);
  const g = src.index ? src.toNonIndexed() : src.clone();
  const rad = Math.PI / 180;
  g.applyMatrix4(
    new THREE.Matrix4().compose(
      new THREE.Vector3(part.position.x, part.position.y, part.position.z),
      new THREE.Quaternion().setFromEuler(
        new THREE.Euler(part.rotation.x * rad, part.rotation.y * rad, part.rotation.z * rad, 'XYZ')
      ),
      new THREE.Vector3(10, 10, 10) // scene unit = 10 mm
    )
  );
  return g;
}

/** Mesh vertices of a part in world millimetres (for drawing views). */
export function partPoints(part: DesignPart): [number, number, number][] {
  const pos = worldMesh(part, false).attributes.position;
  const seen = new Map<string, [number, number, number]>();
  for (let i = 0; i < pos.count; i++) {
    const p: [number, number, number] = [pos.getX(i), pos.getY(i), pos.getZ(i)];
    seen.set(p.map((v) => v.toFixed(2)).join(), p);
  }
  return [...seen.values()];
}

function measure(part: DesignPart, exact = false): Measured | null {
  try {
    const g = worldMesh(part, exact);
    g.computeBoundingBox();
    const box = g.boundingBox;
    if (!box || box.isEmpty() || !Number.isFinite(box.min.x + box.max.x + box.min.y + box.max.y)) return null;
    const pos = g.attributes.position;
    // Reference point near the part keeps the tetrahedra sum accurate
    const o = box.getCenter(new THREE.Vector3());
    const [a, b, c] = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
    let v = 0;
    for (let i = 0; i + 2 < pos.count; i += 3) {
      a.fromBufferAttribute(pos, i).sub(o);
      b.fromBufferAttribute(pos, i + 1).sub(o);
      c.fromBufferAttribute(pos, i + 2).sub(o);
      v += a.dot(b.cross(c)) / 6;
    }
    return { part, box, volumeMm3: Math.abs(v) };
  } catch {
    return null;
  }
}

/** Volume of one part with its holes and cuts, mm³ (0 when it has no valid solid). */
export const partVolumeMm3 = (part: DesignPart): number => measure(part, true)?.volumeMm3 ?? 0;

/** World extents of a set of parts in mm, or null when none has a solid. */
export function partsExtents(parts: DesignPart[]): THREE.Box3 | null {
  const box = new THREE.Box3();
  parts.forEach((p) => { const m = measure(p); if (m) box.union(m.box); });
  return box.isEmpty() ? null : box;
}

const touches = (a: THREE.Box3, b: THREE.Box3) =>
  a.min.x - b.max.x < CONTACT_GAP_MM && b.min.x - a.max.x < CONTACT_GAP_MM &&
  a.min.y - b.max.y < CONTACT_GAP_MM && b.min.y - a.max.y < CONTACT_GAP_MM &&
  a.min.z - b.max.z < CONTACT_GAP_MM && b.min.z - a.max.z < CONTACT_GAP_MM;

const centre = (b: THREE.Box3) => {
  const c = b.getCenter(new THREE.Vector3());
  return `(${Math.round(c.x)}, ${Math.round(c.y)}, ${Math.round(c.z)})`;
};

export interface AssemblyReview {
  issues: string[];
  /** Sum of part volumes, mm³ (overlaps counted twice). */
  volumeMm3: number;
}

export function reviewAssembly(parts: DesignPart[]): AssemblyReview {
  const issues: string[] = [];
  const ok: Measured[] = [];
  for (const p of parts) {
    const m = measure(p, parts.length <= 40);
    if (m && m.volumeMm3 > 0.1) ok.push(m);
    else issues.push(`Part "${p.name}" has no valid solid; check its kind and params.`);
  }
  const volumeMm3 = ok.reduce((s, m) => s + m.volumeMm3, 0);
  if (ok.length < 2) return { issues, volumeMm3 };

  // Connected groups by bounding-box contact
  const group = ok.map(() => -1);
  const groups: number[][] = [];
  ok.forEach((_, start) => {
    if (group[start] >= 0) return;
    const list: number[] = [];
    const stack = [start];
    group[start] = groups.length;
    while (stack.length) {
      const i = stack.pop()!;
      list.push(i);
      ok.forEach((m, j) => {
        if (group[j] < 0 && touches(ok[i].box, m.box)) {
          group[j] = groups.length;
          stack.push(j);
        }
      });
    }
    groups.push(list);
  });
  const floor = Math.min(...ok.map((m) => m.box.min.y));
  groups.sort((a, b) => b.length - a.length);
  for (const g of groups.slice(1)) {
    // Separate items standing on the floor (a chair next to a desk) are fine
    if (Math.min(...g.map((i) => ok[i].box.min.y)) <= floor + CONTACT_GAP_MM) continue;
    const m = ok[g[0]];
    issues.push(
      `${g.map((i) => `"${ok[i].part.name}"`).slice(0, 4).join(', ')} floats at ${centre(m.box)}: it touches no other part and not the floor. Move it into contact or add a supporting part.`
    );
  }

  for (let i = 0; i < ok.length; i++) {
    for (let j = i + 1; j < ok.length; j++) {
      const a = ok[i].box;
      const b = ok[j].box;
      if (a.min.distanceTo(b.min) < 0.5 && a.max.distanceTo(b.max) < 0.5 && ok[i].part.kind === ok[j].part.kind) {
        issues.push(`"${ok[i].part.name}" and "${ok[j].part.name}" occupy the same space at ${centre(a)}.`);
      }
    }
  }
  return { issues: issues.slice(0, 12), volumeMm3 };
}
