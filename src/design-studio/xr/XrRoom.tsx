'use client';

/**
 * The VR workshop room: an original, procedurally built engineering workshop (no downloaded models or
 * textures). Dark panelled shell, soft floor light strips, a tool wall, holographic-style wall
 * displays, side workbenches and the central work table (XrWorkbench): a machined surface plate whose
 * turntable carries the current 3D model. Stations (drafting table, calculator consoles) stand on the arc.
 *
 * Draw-call budget: the shell, the wall seams, the benches and the tool wall are each ONE merged or
 * instanced mesh; every geometry is built once (useMemo) and disposed on unmount.
 * In mixed reality (passthrough) the shell is hidden and only furniture / devices stay.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { customCADGeometries, useDesignStore, type DesignPart } from '@/design-studio/designStore';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import { outOfScope } from '@/design-studio/subAssemblyScope';
import { clampToRoom, roomLayout, WALL_CLEARANCE_M, type RoomLayout } from './xrMedia';
import { buildFurnitureGeometry, buildSeamGeometry, buildShellGeometry, buildZoneFloorGeometry } from './xrRoomGeo';
import { XrSign } from './XrSigns';
import { XrGarden, XrWindows } from './XrGarden';
import { ConvexGeometry } from 'three/examples/jsm/geometries/ConvexGeometry.js';
import { planLod, sampleIndices } from './xrLod';
import { AmbientParticles, LabClock } from './XrLab';
import { ContactShadow, Turntable, WorkTable } from './XrWorkbench';
import { WORKBENCH, workbenchFraming } from './xrWorkbenchGeo';
import { tabletopFitScale } from './xrMath';
import { LiveWall } from './XrLabWall';
import { SketchWall } from './XrSketchWall';
import { XrLabel, type XrPanelLine } from './XrCanvasUi';
import { useXrScene } from './xrContext';
import { assemblyMassProperties } from '@/design-studio/assembly/tools/massProps';
import { resolvePartMaterial } from '@/design-studio/partMaterial';
import { t12 } from '@/locales/t12';

const noRaycast = () => null;
const COL = {
  shell: '#0d1015',
  panel: '#161b22',
  seam: '#1f8fb8',
  strip: '#38bdf8',
  bench: '#232a33',
  benchTop: '#2f3742',
  tool: '#8b95a3',
};

/** Built once per mount (the room layout is constant), disposed on unmount. */
function useDisposable<T extends { dispose: () => void }>(make: () => T): T {
  const [v] = useState(make);
  useEffect(() => () => v.dispose(), [v]);
  return v;
}

/**
 * Walls (following the floor-plan outline, cut around the windows), ceiling, beams and wall panels:
 * one merged mesh. Emissive seams: a second one. Built from the plan data (xrRoomGeo.ts).
 */
function Shell({ L }: { L: RoomLayout }) {
  const shell = useDisposable(() => buildShellGeometry(L));
  const seams = useDisposable(() => buildSeamGeometry(L));
  // gentle pulse of the light strips (one material colour per frame, no extra draw calls)
  const seamMat = useRef<THREE.MeshBasicMaterial>(null);
  const base = useMemo(() => new THREE.Color(COL.seam), []);
  useFrame((st) => {
    seamMat.current?.color.copy(base).multiplyScalar(0.8 + 0.35 * (0.5 + 0.5 * Math.sin(st.clock.elapsedTime * 1.3)));
  });
  return (
    <group name="xr-room-shell">
      <mesh geometry={shell} raycast={noRaycast}>
        <meshStandardMaterial color={COL.panel} roughness={0.85} metalness={0.25} />
      </mesh>
      <mesh geometry={seams} raycast={noRaycast}>
        <meshBasicMaterial ref={seamMat} color={COL.seam} toneMapped={false} />
      </mesh>
    </group>
  );
}

/** Soft floor light strips: a ring around the holo-table and lines toward the stations (instanced). */
function FloorStrips({ L }: { L: RoomLayout }) {
  const mesh = useDisposable(() => {
    const n = 40;
    const m = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 0.006, 0.035), new THREE.MeshBasicMaterial({ color: COL.strip, toneMapped: false, transparent: true, opacity: 0.55 }), n);
    const o = new THREE.Object3D();
    let i = 0;
    // ring segments around the table
    const R = L.holo.radius + 0.35;
    for (let k = 0; k < 24; k++, i++) {
      const a = (k / 24) * Math.PI * 2;
      o.position.set(L.holo.x + Math.cos(a) * R, 0.004, L.holo.z + Math.sin(a) * R);
      o.rotation.set(0, -a + Math.PI / 2, 0);
      o.scale.set((2 * Math.PI * R) / 24 - 0.04, 1, 1);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    // radial lines from the ring outward (to the arc)
    for (let k = 0; k < 16; k++, i++) {
      const a = Math.PI + (k / 15) * Math.PI; // the half in front (−Z)
      const r0 = R + 0.3;
      const r1 = 2.7;
      o.position.set(L.holo.x + Math.cos(a) * (r0 + r1) / 2, 0.004, L.holo.z + Math.sin(a) * (r0 + r1) / 2);
      o.rotation.set(0, -a, 0);
      o.scale.set(r1 - r0, 1, 0.5);
      o.updateMatrix();
      m.setMatrixAt(i, o.matrix);
    }
    m.count = i;
    m.raycast = noRaycast as never;
    return { dispose: () => { m.geometry.dispose(); (m.material as THREE.Material).dispose(); m.dispose(); }, m };
  });
  return <primitive object={mesh.m} />;
}

/** Benches (lounge sideboards, fabrication workbenches) and seats (sofa, window seat): one merged mesh. */
function Benches({ L }: { L: RoomLayout }) {
  const g = useDisposable(() => buildFurnitureGeometry(L));
  return (
    <mesh geometry={g} raycast={noRaycast} name="xr-benches">
      <meshStandardMaterial color={COL.benchTop} roughness={0.6} metalness={0.4} />
    </mesh>
  );
}

/** Zone floor markings (colour wash + border band per zone): one additive vertex-coloured mesh. */
function ZoneFloor({ L }: { L: RoomLayout }) {
  const g = useDisposable(() => buildZoneFloorGeometry(L));
  return (
    <mesh geometry={g} raycast={noRaycast} name="xr-zone-floor" renderOrder={1}>
      <meshBasicMaterial vertexColors transparent blending={THREE.AdditiveBlending} depthWrite={false} toneMapped={false} />
    </mesh>
  );
}

/** One overhead sign per zone (XrSigns; one canvas texture each, built at a coarse resolution). */
function ZoneSigns({ L, language }: { L: RoomLayout; language: string }) {
  return (
    <group name="xr-zone-signs">
      {L.zones.map((zn) => (
        <XrSign
          key={zn.id}
          name={`xr-zone-sign:${zn.id}`}
          icon={zn.icon}
          title={t12(language, zn.label)}
          desc={t12(language, zn.desc)}
          position={[zn.sign.x, zn.sign.y, zn.sign.z]}
          rotation={[0, zn.sign.rotY, 0]}
          widthM={1.3}
          pxPerM={640}
          nearM={4}
        />
      ))}
    </group>
  );
}


/**
 * Walk limit inside the floor plan (hub, VR only): when the head ends up in or behind a wall — a
 * teleport aimed past a wall, smooth movement, or a step in the real room — the origin is shifted so
 * the head stands at the nearest point inside the room (xrMedia clampToRoom). Allocation-free.
 */
function RoomBoundsGuard({ L }: { L: RoomLayout }) {
  const { originRef } = useXrScene();
  const camera = useThree((s) => s.camera);
  const gl = useThree((s) => s.gl);
  const head = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const o = originRef.current;
    if (!o || !gl.xr.isPresenting) return;
    camera.getWorldPosition(head);
    const c = clampToRoom(L, head.x, head.z, WALL_CLEARANCE_M);
    if (!c.moved) return;
    o.position.x += c.x - head.x;
    o.position.z += c.z - head.z;
  });
  return null;
}


function useHoloParts(): DesignPart[] {
  const parts = useDesignStore((s) => s.parts);
  const subAssemblies = useDesignStore((s) => s.subAssemblies);
  const openSubAssemblyId = useDesignStore((s) => s.openSubAssemblyId);
  return useMemo(() => {
    const scope = { openSubAssemblyId, isWeldStudioOpen: false, editingWeldmentId: null, subAssemblies };
    return parts.filter((p) => p.visible !== false && !outOfScope(scope, p)).slice(0, 400);
  }, [parts, subAssemblies, openSubAssemblyId]);
}

/** Geometry stored on the part (imported / CAD), as returned by createCustomGeometry: not ours to dispose. */
function isSharedGeometry(p: DesignPart, g: THREE.BufferGeometry): boolean {
  return (
    g === (p.customGeometry as unknown) ||
    customCADGeometries.get(p.id) === g ||
    (useDesignStore.getState().customGeometries as Record<string, unknown> | undefined)?.[p.id] === g
  );
}

function triangleCount(g: THREE.BufferGeometry): number {
  return Math.floor((g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3);
}

/** Convex hull of sampled vertices (falls back to the bounding box). */
function hullProxy(g: THREE.BufferGeometry): THREE.BufferGeometry {
  const pos = g.getAttribute('position');
  try {
    const pts = sampleIndices(pos?.count ?? 0).map((i) => new THREE.Vector3(pos.getX(i), pos.getY(i), pos.getZ(i)));
    if (pts.length >= 4) return new ConvexGeometry(pts);
  } catch {
    /* degenerate (flat) point set: use the box */
  }
  g.computeBoundingBox();
  const b = g.boundingBox ?? new THREE.Box3(new THREE.Vector3(), new THREE.Vector3(1, 1, 1));
  const size = b.getSize(new THREE.Vector3());
  const c = b.getCenter(new THREE.Vector3());
  return new THREE.BoxGeometry(Math.max(size.x, 1e-3), Math.max(size.y, 1e-3), Math.max(size.z, 1e-3)).translate(c.x, c.y, c.z);
}

/**
 * Hub preview: the current 3D model standing on the work table's turntable, the two turning slowly
 * together (view only, solid neutral material; the studio shows the real, editable parts instead).
 */
function ModelPreview({ L }: { L: RoomLayout }) {
  const parts = useHoloParts();
  const lang = useXrScene().language;
  const group = useRef<THREE.Group>(null);
  // triangle budget (xrLod): heavy parts become convex-hull proxies, so a dense gear cannot cost
  // millions of triangles on the Quest; old geometries are disposed when the model changes
  const items = useMemo(() => {
    const built = parts.map((p) => {
      let g: THREE.BufferGeometry | null = null;
      try {
        g = createCustomGeometry(p, false, p.holes ?? [], p.cuts ?? []);
      } catch {
        g = null;
      }
      const m = new THREE.Matrix4().compose(
        new THREE.Vector3(p.position.x / 10, p.position.y / 10, p.position.z / 10),
        new THREE.Quaternion().setFromEuler(new THREE.Euler((p.rotation.x * Math.PI) / 180, (p.rotation.y * Math.PI) / 180, (p.rotation.z * Math.PI) / 180)),
        new THREE.Vector3(p.scale.x, p.scale.y, p.scale.z),
      );
      // imported / CAD parts return their own stored geometry: shared with the studio, never disposed here
      return { id: p.id, g, m, owned: !!g && !isSharedGeometry(p, g) };
    });
    const plan = planLod(built.map((b) => (b.g ? triangleCount(b.g) : 0)));
    return built.map((b, i) => {
      if (b.g && plan[i] === 'proxy') {
        const proxy = hullProxy(b.g);
        if (b.owned) b.g.dispose();
        b.g = proxy;
        b.owned = true;
      }
      if (b.g && b.owned) b.g.computeBoundingBox();
      else if (b.g && !b.g.boundingBox) b.g.computeBoundingBox();
      return b;
    });
  }, [parts]);
  useEffect(() => () => items.forEach((it) => it.owned && it.g?.dispose()), [items]);
  // fit: same rule as the studio tabletop (inside the turntable, resting on its face)
  const fit = useMemo(() => {
    const b = new THREE.Box3();
    const t = new THREE.Box3();
    for (const it of items) if (it.g?.boundingBox) b.union(t.copy(it.g.boundingBox).applyMatrix4(it.m));
    if (b.isEmpty()) return null;
    const size = b.getSize(new THREE.Vector3());
    const c = b.getCenter(new THREE.Vector3());
    const s = tabletopFitScale({ min: [b.min.x, b.min.y, b.min.z], max: [b.max.x, b.max.y, b.max.z] }, workbenchFraming(L.holo));
    return { s, c, minY: b.min.y, size: [size.x, size.y, size.z] };
  }, [items, L.holo]);
  const mat = useMemo(() => new THREE.MeshStandardMaterial({ color: '#b4bbc3', roughness: 0.45, metalness: 0.35 }), []);
  useEffect(() => () => mat.dispose(), [mat]);
  useFrame((_, d) => {
    if (group.current) group.current.rotation.y += d * 0.2;
  });
  const callout = useMemo<XrPanelLine[]>(() => {
    if (!fit) return [];
    let mass = '';
    try {
      const m = assemblyMassProperties(parts);
      if (m.massKg > 0) mass = m.massKg >= 1 ? `${m.massKg.toFixed(2)} kg` : `${(m.massKg * 1000).toFixed(0)} g`;
    } catch {
      mass = '';
    }
    const mats = Array.from(
      new Set(parts.map((p) => {
        const s = resolvePartMaterial(p);
        return s.source === 'default' ? '' : s.designation;
      }).filter(Boolean)),
    );
    const mm = fit.size.map((v) => (v * 10).toFixed(0)).join(' × ');
    return [
      { text: `${parts.length} ${t12(lang, 'parts')}${mass ? ` · ${mass}` : ''}`, bold: true, tone: 'cyan' },
      { text: `${t12(lang, 'Overall size')}: ${mm} mm` },
      { text: `${t12(lang, 'Material')}: ${mats.length ? mats.slice(0, 2).join(', ') + (mats.length > 2 ? ' …' : '') : t12(lang, 'not assigned')}`, tone: 'muted' },
    ];
  }, [fit, parts, lang]);
  const calloutRef = useRef<THREE.Mesh>(null);
  const camera = useThree((s) => s.camera);
  const camQ = useMemo(() => new THREE.Quaternion(), []);
  useFrame(() => {
    if (!calloutRef.current) return;
    camera.getWorldQuaternion(camQ);
    calloutRef.current.quaternion.copy(camQ);
  });
  const rise = WORKBENCH.turntableRise;
  return (
    <group position={[L.holo.x, L.holo.height, L.holo.z]}>
      {fit && <XrLabel billboardRef={calloutRef} lines={callout} widthM={0.36} rowHeightM={0.03} position={[WORKBENCH.width / 2 + 0.12, 0.55, 0]} />}
      <group ref={group} name="xr-model-preview">
        <Turntable />
        {fit && <ContactShadow w={(fit.size[0] as number) * fit.s} d={(fit.size[2] as number) * fit.s} />}
        {fit && (
          <group scale={fit.s} position={[-fit.c.x * fit.s, rise - fit.minY * fit.s, -fit.c.z * fit.s]}>
            {items.map((it) =>
              it.g ? <mesh key={it.id} geometry={it.g} matrix={it.m} matrixAutoUpdate={false} material={mat} raycast={noRaycast} /> : null,
            )}
          </group>
        )}
      </group>
    </group>
  );
}

/**
 * The central work table (the 3D studio station; the room layout still calls its spot `holo`):
 * machined surface plate on a frame (XrWorkbench). preview: the hub's turning model preview on the
 * turntable; off in the studio, where XrScene puts the turntable under the real, editable model.
 */
export function HoloTable({ L = roomLayout(), hologram = true }: { L?: RoomLayout; hologram?: boolean }) {
  const { x, z, height: h } = L.holo;
  return (
    <group name="xr-holo-table">
      <group position={[x, 0, z]}>
        <WorkTable height={h} />
      </group>
      {hologram && <ModelPreview L={L} />}
    </group>
  );
}

/**
 * The room. `shell` = false in passthrough MR: then NOTHING of the room is drawn (walls, windows,
 * garden, furniture, Sketch wall, holo-table, clock) — only the parts and the UI stay (XrScene).
 */
export function WorkshopRoom({ shell, hub }: { shell: boolean; hub: boolean }) {
  const L = useMemo(() => roomLayout(), []);
  const lang = useXrScene().language;
  if (!shell) return <group name="xr-workshop" />;
  return (
    <group name="xr-workshop">
      {hub && <RoomBoundsGuard L={L} />}
      <LabClock />
      <Shell L={L} />
      <XrWindows L={L} />
      <XrGarden L={L} />
      <ZoneFloor L={L} />
      <FloorStrips L={L} />
      <ZoneSigns L={L} language={lang} />
      {/* live data screens replace the decorative tool wall / fake displays */}
      <LiveWall L={L} language={lang} />
      <AmbientParticles L={L} />
      <Benches L={L} />
      {/* right wall: the big Sketch Pad board (same storage as /sketch-pad/) */}
      <SketchWall />
      {/* the holo-table is the work table in the studio too (model on it), the hologram only in the hub */}
      <HoloTable L={L} hologram={hub} />
    </group>
  );
}
