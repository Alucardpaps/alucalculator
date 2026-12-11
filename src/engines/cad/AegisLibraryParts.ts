/**
 * Library parts inside an AI answer ("library": "DN80 PN16 flange").
 *
 * The model only names and places a catalogue part; its exact geometry comes from
 * the local part library. Tier: heuristic (text interpretation with standard tables).
 */

import * as THREE from 'three';
import type { DesignPart } from '@/design-studio/designStore';
import { partsExtents } from './AegisAssemblyReview';
import { readLocalPart } from './local/localParts';
import type { LocalPart } from './local/localPartBase';

type Vec = { x: number; y: number; z: number };

const DEG = Math.PI / 180;
const quat = (r: Vec) => new THREE.Quaternion().setFromEuler(new THREE.Euler(r.x * DEG, r.y * DEG, r.z * DEG, 'XYZ'));
const round = (v: number) => Math.round(v * 1000) / 1000;
const xyz = (v: { x: number; y: number; z: number }, k = 1): Vec => ({ x: round(v.x * k), y: round(v.y * k), z: round(v.z * k) });

/** The parts of a library answer at the origin; holes and cuts included. */
export function localDesignParts(d: LocalPart): DesignPart[] {
  if (d.parts) return d.parts;
  return [
    {
      id: 'library-part', name: d.name.tr, ...d.solid,
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
      color: '#94a3b8', visible: true, locked: false, parentId: null,
    },
  ];
}

export interface PlacedLibraryPart {
  parts: DesignPart[];
  issue?: string;
}

/**
 * Builds and places one library request. `at` is the centre of a single part, or the
 * centre of the bottom face of a ready assembly (which may only turn about Y).
 */
export function placeLibraryPart(request: string, at: Vec, rotation: Vec, look: { id: string; name?: string; color?: string }): PlacedLibraryPart {
  const d = readLocalPart(request);
  const src = d ? localDesignParts(d) : [];
  const box = partsExtents(src);
  if (!d || !box) return { parts: [], issue: `The part library does not know "${request}". Use one of the listed requests, or give "kind" and "params".` };

  const anchor = box.getCenter(new THREE.Vector3());
  if (d.parts) anchor.y = box.min.y;
  const q = quat(d.parts ? { x: 0, y: rotation.y, z: 0 } : rotation);
  const parts = src.map((p, i) => {
    const pos = new THREE.Vector3(p.position.x, p.position.y, p.position.z).sub(anchor).applyQuaternion(q);
    const e = new THREE.Euler().setFromQuaternion(q.clone().multiply(quat(p.rotation)), 'XYZ');
    return {
      ...p,
      id: src.length > 1 ? `${look.id}-${i}` : look.id,
      name: src.length > 1 ? [look.name, p.name].filter(Boolean).join(': ') : look.name || p.name,
      position: xyz({ x: pos.x + at.x, y: pos.y + at.y, z: pos.z + at.z }),
      rotation: xyz(e, 1 / DEG),
      color: (src.length === 1 && look.color) || p.color,
    };
  });
  const tilted = d.parts && (Math.abs(rotation.x) > 0.01 || Math.abs(rotation.z) > 0.01);
  return { parts, issue: tilted ? `"${look.name || request}" is a ready assembly and can only be turned about Y.` : undefined };
}
