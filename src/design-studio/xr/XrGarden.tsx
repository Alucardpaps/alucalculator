'use client';

/**
 * Hub room windows and the garden seen through them (VR only; the whole group is unmounted in
 * passthrough MR together with the room shell).
 *
 * All geometry comes from the pure builders in xrGardenGeo.ts and is built ONCE per mount and
 * disposed on unmount. Shading is baked into vertex colours, so every layer is an unlit
 * MeshBasicMaterial: one draw call per layer (trees, bushes and flowers are InstancedMesh), and
 * the budget is locked in src/tests/xrGarden.test.ts.
 *
 * Distance fade: the room's scene fog is tuned for the interior, so the garden opts out of it
 * (fog={false}) and fades toward the sky's horizon colour by itself — ground vertices and instance
 * colours are blended by their distance from the room centre when built (no per-frame cost).
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — art direction, no engineering formulas.
 */

import { useEffect, useState } from 'react';
import * as THREE from 'three';
import {
  buildDecalGeometry,
  buildGroundGeometry,
  buildLightShafts,
  buildPropsGeometry,
  buildSkyGeometry,
  buildTreeGeometries,
  buildBushGeometry,
  buildFlowerGeometries,
  buildWindowFrames,
  buildWindowGlass,
  bushInstances,
  flowerInstances,
  horizonLinear,
  placeGarden,
  treeInstances,
  type InstanceMatrixSet,
} from './xrGardenGeo';
import type { RoomLayout } from './xrMedia';

const noRaycast = () => null;

/** Fade from full colour at FADE_NEAR m to the horizon colour at FADE_FAR m from the room centre. */
export const FADE_NEAR = 22;
export const FADE_FAR = 70;

export function fadeFactor(dist: number): number {
  const t = Math.min(1, Math.max(0, (dist - FADE_NEAR) / (FADE_FAR - FADE_NEAR)));
  return t * t * (3 - 2 * t);
}

/** Blend a vertex-coloured geometry toward `to` by distance (in place). */
function fadeVertices(g: THREE.BufferGeometry, cx: number, cz: number, to: [number, number, number]): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  const col = g.getAttribute('color');
  if (!pos || !col) return g;
  for (let i = 0; i < pos.count; i++) {
    const k = fadeFactor(Math.hypot(pos.getX(i) - cx, pos.getZ(i) - cz));
    col.setXYZ(i, col.getX(i) + (to[0] - col.getX(i)) * k, col.getY(i) + (to[1] - col.getY(i)) * k, col.getZ(i) + (to[2] - col.getZ(i)) * k);
  }
  col.needsUpdate = true;
  return g;
}

function useBuilt<T>(make: () => T, dispose: (v: T) => void): T {
  const [v] = useState(make);
  useEffect(() => () => dispose(v), [v, dispose]);
  return v;
}

interface Built {
  sky: THREE.BufferGeometry;
  ground: THREE.BufferGeometry;
  decals: THREE.BufferGeometry;
  props: THREE.BufferGeometry;
  trunk: THREE.BufferGeometry;
  canopy: THREE.BufferGeometry;
  bush: THREE.BufferGeometry;
  stem: THREE.BufferGeometry;
  head: THREE.BufferGeometry;
  sets: { trunk: InstanceMatrixSet; canopy: InstanceMatrixSet; bush: InstanceMatrixSet; stem: InstanceMatrixSet; head: InstanceMatrixSet };
}

function build(L: RoomLayout): Built {
  const p = placeGarden(L);
  const cx = (L.bounds.x0 + L.bounds.x1) / 2;
  const cz = (L.bounds.z0 + L.bounds.z1) / 2;
  const hz = horizonLinear();
  const tg = buildTreeGeometries();
  const fg = buildFlowerGeometries();
  const tree = treeInstances(p);
  const flower = flowerInstances(p);
  const sets = { trunk: tree.trunk, canopy: tree.canopy, bush: bushInstances(p), stem: flower.stem, head: flower.head };
  // instance colours fade with the instance distance (the matrix translation)
  const v = new THREE.Vector3();
  const hzc = new THREE.Color().setRGB(hz[0], hz[1], hz[2], THREE.LinearSRGBColorSpace);
  for (const s of Object.values(sets))
    s.matrices.forEach((m, i) => {
      v.setFromMatrixPosition(m);
      s.colors[i].lerp(hzc, fadeFactor(Math.hypot(v.x - cx, v.z - cz)));
    });
  return {
    sky: buildSkyGeometry(),
    ground: fadeVertices(buildGroundGeometry(L), cx, cz, hz),
    decals: fadeVertices(buildDecalGeometry(p), cx, cz, hz),
    props: buildPropsGeometry(p),
    trunk: tg.trunk,
    canopy: tg.canopy,
    bush: buildBushGeometry(),
    stem: fg.stem,
    head: fg.head,
    sets,
  };
}

const disposeBuilt = (b: Built) => {
  for (const g of [b.sky, b.ground, b.decals, b.props, b.trunk, b.canopy, b.bush, b.stem, b.head]) g.dispose();
};

function Instances({ geometry, set, name }: { geometry: THREE.BufferGeometry; set: InstanceMatrixSet; name: string }) {
  const [mesh] = useState(() => {
    const m = new THREE.InstancedMesh(geometry, new THREE.MeshBasicMaterial({ vertexColors: true, fog: false, toneMapped: false }), set.matrices.length);
    set.matrices.forEach((mx, i) => {
      m.setMatrixAt(i, mx);
      m.setColorAt(i, set.colors[i]);
    });
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    m.raycast = noRaycast;
    m.name = name;
    return m;
  });
  useEffect(
    () => () => {
      (mesh.material as THREE.Material).dispose();
      mesh.dispose();
    },
    [mesh],
  );
  return <primitive object={mesh} />;
}

/** Window frames, glass and sun patches on the floor. Part of the room shell (VR only). */
export function XrWindows({ L }: { L: RoomLayout }) {
  const b = useBuilt(
    () => ({ frames: buildWindowFrames(L), glass: buildWindowGlass(L), shafts: buildLightShafts(L) }),
    (v: { frames: THREE.BufferGeometry; glass: THREE.BufferGeometry; shafts: THREE.BufferGeometry }) => {
      v.frames.dispose();
      v.glass.dispose();
      v.shafts.dispose();
    },
  );
  return (
    <group name="xr-windows">
      <mesh geometry={b.frames} raycast={noRaycast}>
        <meshStandardMaterial color="#2a313b" roughness={0.6} metalness={0.4} />
      </mesh>
      <mesh geometry={b.glass} raycast={noRaycast} renderOrder={2}>
        <meshBasicMaterial color="#cfe6ff" transparent opacity={0.08} depthWrite={false} side={THREE.DoubleSide} fog={false} />
      </mesh>
      <mesh geometry={b.shafts} raycast={noRaycast} renderOrder={1}>
        <meshBasicMaterial vertexColors transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** Sky dome and garden outside the hub room (VR only). */
export function XrGarden({ L }: { L: RoomLayout }) {
  const b = useBuilt(() => build(L), disposeBuilt);
  return (
    <group name="xr-garden">
      <mesh geometry={b.sky} raycast={noRaycast} renderOrder={-1}>
        <meshBasicMaterial vertexColors side={THREE.BackSide} depthWrite={false} fog={false} toneMapped={false} />
      </mesh>
      <mesh geometry={b.ground} raycast={noRaycast}>
        <meshBasicMaterial vertexColors fog={false} toneMapped={false} />
      </mesh>
      <mesh geometry={b.decals} raycast={noRaycast}>
        <meshBasicMaterial vertexColors fog={false} toneMapped={false} polygonOffset polygonOffsetFactor={-1} />
      </mesh>
      <mesh geometry={b.props} raycast={noRaycast}>
        <meshBasicMaterial vertexColors fog={false} toneMapped={false} />
      </mesh>
      <Instances name="xr-garden-trunks" geometry={b.trunk} set={b.sets.trunk} />
      <Instances name="xr-garden-canopies" geometry={b.canopy} set={b.sets.canopy} />
      <Instances name="xr-garden-bushes" geometry={b.bush} set={b.sets.bush} />
      <Instances name="xr-garden-stems" geometry={b.stem} set={b.sets.stem} />
      <Instances name="xr-garden-heads" geometry={b.head} set={b.sets.head} />
    </group>
  );
}
