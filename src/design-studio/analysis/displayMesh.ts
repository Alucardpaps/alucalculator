/**
 * Render meshes for the Analysis workspace (Three.js; viewer side only — no engineering
 * math). Vertices are split per face group so edges between faces stay crisp while each
 * face is shaded smoothly. Every display vertex remembers its source node so fields and
 * displacements can be written straight into the attribute arrays.
 */

import * as THREE from 'three';
import type { PreparedSurface, TetMesh } from '@/engines/fea/solid/types';

export interface DisplayMesh {
  geometry: THREE.BufferGeometry;
  /** display vertex → source node */
  source: Uint32Array;
  /** face group per display triangle */
  triGroup: Int32Array;
  /** undeformed positions (float32, xyz) */
  base: Float32Array;
  /** FE mesh lines (results view only) */
  edges?: { geometry: THREE.BufferGeometry; source: Uint32Array; base: Float32Array };
}

function build(P: ArrayLike<number>, tris: ArrayLike<number>, groups: ArrayLike<number>): DisplayMesh {
  const nT = groups.length;
  let gMax = 0;
  for (let t = 0; t < nT; t++) if (groups[t] > gMax) gMax = groups[t];
  const gSpan = gMax + 2;
  const map = new Map<number, number>();
  const src: number[] = [];
  const idx = new Uint32Array(nT * 3);
  for (let t = 0; t < nT; t++) {
    const g = groups[t];
    for (let k = 0; k < 3; k++) {
      const v = tris[t * 3 + k];
      const key = v * gSpan + (g + 1);
      let d = map.get(key);
      if (d === undefined) { d = src.length; map.set(key, d); src.push(v); }
      idx[t * 3 + k] = d;
    }
  }
  const n = src.length;
  const pos = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) { const s = src[i] * 3; pos[i * 3] = P[s]; pos[i * 3 + 1] = P[s + 1]; pos[i * 3 + 2] = P[s + 2]; }
  const geometry = new THREE.BufferGeometry();
  geometry.setAttribute('position', new THREE.BufferAttribute(pos.slice(), 3));
  geometry.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(n * 2).fill(0.5), 2));
  geometry.setAttribute('color', new THREE.BufferAttribute(new Float32Array(n * 3).fill(1), 3));
  geometry.setIndex(new THREE.BufferAttribute(idx, 1));
  geometry.computeVertexNormals();
  geometry.computeBoundingBox();
  geometry.computeBoundingSphere();
  return { geometry, source: Uint32Array.from(src), triGroup: Int32Array.from(groups), base: pos };
}

/** The CAD surface coloured by face group (set-up view, before meshing). */
export function buildSurfaceDisplay(s: PreparedSurface): DisplayMesh {
  return build(s.positions, s.indices, s.triGroup);
}

/** FE boundary (Tri6 faces split in four) + mesh lines (results view). */
export function buildMeshDisplay(m: TetMesh): DisplayMesh {
  const F = m.boundaryFaces;
  const npf = m.nodesPerFace;
  const nF = m.boundaryFaceGroup.length;
  const tris: number[] = [];
  const groups: number[] = [];
  const seg = new Set<number>();
  const segs: number[] = [];
  const nN = m.nodes.length / 3;
  const addSeg = (a: number, b: number) => {
    const k = a < b ? a * nN + b : b * nN + a;
    if (!seg.has(k)) { seg.add(k); segs.push(a, b); }
  };
  for (let f = 0; f < nF; f++) {
    const g = m.boundaryFaceGroup[f];
    const a = F[f * npf], b = F[f * npf + 1], c = F[f * npf + 2];
    if (npf === 3) {
      tris.push(a, b, c); groups.push(g);
      addSeg(a, b); addSeg(b, c); addSeg(c, a);
    } else {
      const ab = F[f * npf + 3], bc = F[f * npf + 4], ca = F[f * npf + 5];
      tris.push(a, ab, ca, ab, b, bc, ca, bc, c, ab, bc, ca);
      groups.push(g, g, g, g);
      addSeg(a, ab); addSeg(ab, b); addSeg(b, bc); addSeg(bc, c); addSeg(c, ca); addSeg(ca, a);
    }
  }
  const d = build(m.nodes, tris, groups);
  const lpos = new Float32Array(segs.length * 3);
  for (let i = 0; i < segs.length; i++) {
    const s = segs[i] * 3;
    lpos[i * 3] = m.nodes[s]; lpos[i * 3 + 1] = m.nodes[s + 1]; lpos[i * 3 + 2] = m.nodes[s + 2];
  }
  const eg = new THREE.BufferGeometry();
  eg.setAttribute('position', new THREE.BufferAttribute(lpos.slice(), 3));
  d.edges = { geometry: eg, source: Uint32Array.from(segs), base: lpos };
  return d;
}

/** Write base + scale·u into the position attributes. */
export function applyDeformation(d: DisplayMesh, u: Float64Array | null, scale: number): void {
  const write = (attr: THREE.BufferAttribute, base: Float32Array, src: Uint32Array) => {
    const a = attr.array as Float32Array;
    if (!u || scale === 0) a.set(base);
    else for (let i = 0; i < src.length; i++) {
      const s = src[i] * 3;
      a[i * 3] = base[i * 3] + scale * u[s];
      a[i * 3 + 1] = base[i * 3 + 1] + scale * u[s + 1];
      a[i * 3 + 2] = base[i * 3 + 2] + scale * u[s + 2];
    }
    attr.needsUpdate = true;
  };
  write(d.geometry.attributes.position as THREE.BufferAttribute, d.base, d.source);
  d.geometry.computeVertexNormals();
  d.geometry.computeBoundingSphere();
  if (d.edges) write(d.edges.geometry.attributes.position as THREE.BufferAttribute, d.edges.base, d.edges.source);
}

/** Write normalised field values (0..1) into uv.x for the colour-map texture. */
export function applyField(d: DisplayMesh, values: Float64Array | null, min: number, max: number, invert = false): void {
  const uv = d.geometry.attributes.uv as THREE.BufferAttribute;
  const a = uv.array as Float32Array;
  const span = max - min || 1;
  for (let i = 0; i < d.source.length; i++) {
    let t = values ? (values[d.source[i]] - min) / span : 0.5;
    t = Math.max(0.0005, Math.min(0.9995, t));
    a[i * 2] = invert ? 1 - t : t;
    a[i * 2 + 1] = 0.5;
  }
  uv.needsUpdate = true;
}

/** Per-vertex colour by face group state (set-up view). */
export function applyGroupColors(d: DisplayMesh, colorOf: (group: number) => THREE.Color): void {
  const col = d.geometry.attributes.color as THREE.BufferAttribute;
  const a = col.array as Float32Array;
  const idx = d.geometry.index!.array as Uint32Array;
  const cache = new Map<number, THREE.Color>();
  for (let t = 0; t < d.triGroup.length; t++) {
    const g = d.triGroup[t];
    let c = cache.get(g);
    if (!c) { c = colorOf(g); cache.set(g, c); }
    for (let k = 0; k < 3; k++) {
      const v = idx[t * 3 + k];
      a[v * 3] = c.r; a[v * 3 + 1] = c.g; a[v * 3 + 2] = c.b;
    }
  }
  col.needsUpdate = true;
}

export function disposeDisplay(d: DisplayMesh | null): void {
  if (!d) return;
  d.geometry.dispose();
  d.edges?.geometry.dispose();
}
