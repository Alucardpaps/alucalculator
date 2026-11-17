'use client';

/**
 * Everything inside the VR canvas except controllers and menus: the studio parts (read straight
 * from useDesignStore — no copy of the scene format), floor, table, selection label, measure
 * layer, snap turn and render stats.
 *
 * Quest budget: no shadows, a 64 px PMREM room environment instead of the desktop 256 px one,
 * no CAD edge overlay except a thin outline on the selected part, every geometry memoised on its
 * inputs, and nothing re-rendered per frame (grab moves the mesh directly and writes the store once
 * on release).
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber';
import { XROrigin, useXRControllerLocomotion } from '@react-three/xr';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useDesignStore, type DesignPart } from '@/design-studio/designStore';
import { createCustomGeometry, getPartBoundingMetrics } from '@/design-studio/geometryFactory';
import { appearanceFor } from '@/design-studio/rendering/materialAppearance';
import { resolvePartMaterial } from '@/design-studio/partMaterial';
import { outOfScope } from '@/design-studio/subAssemblyScope';
import { dragBlock } from '@/design-studio/assembly/partDrag';
import { t12 } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import {
  type ModelTransform,
  type PartPose,
  type SceneBounds,
  type Vec3,
  formatMm,
  grabMatrix,
  matrixToPartPose,
  measureMm,
  modelTransform,
  partPoseToMatrix,
  posesEqual,
  sceneToWorld,
  snapPoseRelative,
  worldPoseToLocal,
  WALK_SCALE,
} from './xrMath';
import { XrLabel, type XrPanelLine } from './XrCanvasUi';
import { HubRoom, SummonedStations } from './XrStationDesks';
import { TwoHandZoom } from './XrHands';

const DEG = Math.PI / 180;
const SELECT_EMISSIVE = new THREE.Color('#1e3a8a');
const NO_EMISSIVE = new THREE.Color('#000000');
const noRaycast = () => null;

/** Small PMREM room environment (64 px faces) so metals do not render black; built once. */
function XrEnvironment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const room = new RoomEnvironment();
    const target = pmrem.fromScene(room, 0.04, 0.1, 100, { size: 64 });
    scene.environment = target.texture;
    scene.environmentIntensity = 0.6;
    room.traverse((o) => {
      const m = o as THREE.Mesh;
      m.geometry?.dispose?.();
      const mat = m.material as THREE.Material | THREE.Material[] | undefined;
      if (Array.isArray(mat)) mat.forEach((x) => x.dispose());
      else mat?.dispose?.();
    });
    pmrem.dispose();
    return () => {
      if (scene.environment === target.texture) scene.environment = null;
      target.dispose();
    };
  }, [gl, scene]);
  return null;
}

/** Visible parts in the current isolation scope, same rule as the desktop viewport. */
function useVisibleParts(): DesignPart[] {
  const parts = useDesignStore((s) => s.parts);
  const openSubAssemblyId = useDesignStore((s) => s.openSubAssemblyId);
  const isWeldStudioOpen = useDesignStore((s) => s.isWeldStudioOpen);
  const editingWeldmentId = useDesignStore((s) => s.editingWeldmentId);
  const subAssemblies = useDesignStore((s) => s.subAssemblies);
  return useMemo(() => {
    const scope = { openSubAssemblyId, isWeldStudioOpen, editingWeldmentId, subAssemblies };
    const hiddenSa = new Set(subAssemblies.filter((sa) => sa.visible === false).map((sa) => sa.id));
    return parts.filter((p) => p.visible !== false && !(p.subAssemblyId && hiddenSa.has(p.subAssemblyId)) && !outOfScope(scope, p));
  }, [parts, openSubAssemblyId, isWeldStudioOpen, editingWeldmentId, subAssemblies]);
}

function posePos(p: PartPose): Vec3 {
  return [p.position.x / 10, p.position.y / 10, p.position.z / 10];
}

interface GrabState {
  pointerId: number;
  partStart: THREE.Matrix4;
  pointerStart: THREE.Matrix4;
  start: PartPose;
  pose: PartPose;
  lastLive: number;
}

type XrPointerEvent = ThreeEvent<PointerEvent> & {
  pointerPosition?: THREE.Vector3;
  pointerQuaternion?: THREE.Quaternion;
};

function XrPart({ part, selected }: { part: DesignPart; selected: boolean }) {
  const ctx = useXrScene();
  const meshRef = useRef<THREE.Mesh>(null);
  const grab = useRef<GrabState | null>(null);

  const geom = useMemo(() => {
    const g = createCustomGeometry(part, false, part.holes ?? [], part.cuts ?? []);
    if (!g.boundingBox) g.computeBoundingBox();
    return g;
    // same inputs as the desktop SolidMesh geometry memo
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [part.id, part.kind, part.params, part.outer, part.inner, part.solidOp, part.customGeometry, part.holes, part.cuts, part.profileRegion]);

  // thin outline on the selected part only; skipped for dense meshes (EdgesGeometry is O(triangles))
  const edges = useMemo(() => {
    if (!selected) return null;
    const tri = geom.index ? geom.index.count / 3 : (geom.getAttribute('position')?.count ?? 0) / 3;
    return tri > 60000 ? null : new THREE.EdgesGeometry(geom, 30);
  }, [selected, geom]);
  useEffect(() => () => edges?.dispose(), [edges]);

  useEffect(() => {
    const m = meshRef.current;
    if (!m) return;
    ctx.partMeshes.set(part.id, m);
    return () => {
      if (ctx.partMeshes.get(part.id) === m) ctx.partMeshes.delete(part.id);
    };
  }, [ctx.partMeshes, part.id]);

  const look = appearanceFor(part);
  const position = posePos(part);
  const rotation: Vec3 = [part.rotation.x * DEG, part.rotation.y * DEG, part.rotation.z * DEG];
  const scale: Vec3 = [part.scale.x, part.scale.y, part.scale.z];

  const applyToMesh = (p: PartPose) => {
    const m = meshRef.current;
    if (!m) return;
    m.position.set(p.position.x / 10, p.position.y / 10, p.position.z / 10);
    m.rotation.set(p.rotation.x * DEG, p.rotation.y * DEG, p.rotation.z * DEG);
  };

  const localPointer = (e: XrPointerEvent): THREE.Matrix4 | null => {
    const sg = ctx.sceneRef.current;
    if (!sg || !e.pointerPosition || !e.pointerQuaternion) return null;
    sg.updateWorldMatrix(true, false);
    return worldPoseToLocal(e.pointerPosition, e.pointerQuaternion, sg.matrixWorld);
  };

  const onDown = (e: XrPointerEvent) => {
    const ui = useXrUiStore.getState();
    e.stopPropagation();
    if (ui.tool === 'measure') {
      const sg = ctx.sceneRef.current;
      if (!sg) return;
      const p = sg.worldToLocal(e.point.clone());
      ui.addMeasurePoint([p.x, p.y, p.z]);
      return;
    }
    const ds = useDesignStore.getState();
    if (ds.selectedId !== part.id) ds.select(part.id);
    if (dragBlock(ds, part.id) !== null) {
      ui.setNotice(t12(ctx.language, 'Part is fixed (grounded, locked or mated) and cannot be moved'));
      return;
    }
    ui.setNotice('');
    const ptr = localPointer(e);
    if (!ptr) return;
    const start: PartPose = { position: { ...part.position }, rotation: { ...part.rotation } };
    grab.current = { pointerId: e.pointerId, partStart: partPoseToMatrix(start), pointerStart: ptr, start, pose: start, lastLive: 0 };
    ui.setGrabbing(true);
    (e.target as unknown as { setPointerCapture?: (id: number) => void })?.setPointerCapture?.(e.pointerId);
  };

  const onMove = (e: XrPointerEvent) => {
    const g = grab.current;
    if (!g || e.pointerId !== g.pointerId) return;
    e.stopPropagation();
    const ptr = localPointer(e);
    if (!ptr) return;
    const ui = useXrUiStore.getState();
    const raw = matrixToPartPose(grabMatrix(g.partStart, g.pointerStart, ptr));
    const pose = snapPoseRelative(g.start, raw, { moveMm: ui.moveSnapMm, angleDeg: ui.angleSnapDeg });
    if (posesEqual(pose, g.pose)) return;
    g.pose = pose;
    applyToMesh(pose);
    const now = performance.now();
    if (now - g.lastLive > 120) {
      g.lastLive = now;
      const p = pose.position;
      const r = pose.rotation;
      ui.setLive(`X ${p.x.toFixed(1)}  Y ${p.y.toFixed(1)}  Z ${p.z.toFixed(1)} mm · ${r.x.toFixed(0)}° ${r.y.toFixed(0)}° ${r.z.toFixed(0)}°`);
    }
  };

  const finish = (e: XrPointerEvent, commit: boolean) => {
    const g = grab.current;
    if (!g || e.pointerId !== g.pointerId) return;
    e.stopPropagation();
    grab.current = null;
    useXrUiStore.getState().setGrabbing(false);
    (e.target as unknown as { releasePointerCapture?: (id: number) => void })?.releasePointerCapture?.(e.pointerId);
    useXrUiStore.getState().setLive('');
    if (!commit || posesEqual(g.pose, g.start)) {
      applyToMesh(g.start);
      return;
    }
    // one undo step, written through the same store actions as the desktop gizmo
    const ds = useDesignStore.getState();
    ds.pushHistory();
    ds.updateSelectedTransform({ position: g.pose.position, rotation: g.pose.rotation });
    ds.applyMates();
  };

  return (
    <mesh
      ref={meshRef}
      name={`xr-part:${part.id}`}
      geometry={geom}
      position={position}
      rotation={rotation}
      scale={scale}
      onPointerDown={onDown}
      onPointerMove={onMove}
      onPointerUp={(e) => finish(e, true)}
      onPointerCancel={(e) => finish(e, false)}
    >
      <meshStandardMaterial
        color={part.color}
        metalness={look.metalness}
        roughness={look.roughness}
        transparent={part.opacity !== undefined && part.opacity < 1}
        opacity={part.opacity ?? 1}
        emissive={selected ? SELECT_EMISSIVE : NO_EMISSIVE}
        side={THREE.DoubleSide}
      />
      {edges && (
        <lineSegments geometry={edges} raycast={noRaycast}>
          <lineBasicMaterial color="#22d3ee" />
        </lineSegments>
      )}
    </mesh>
  );
}

/** Name, material, size (and live pose while held) above the selected part, facing the viewer. */
function SelectionLabel() {
  const ctx = useXrScene();
  const camera = useThree((s) => s.camera);
  const selected = useDesignStore((s) => (s.selectedId ? s.parts.find((p) => p.id === s.selectedId) ?? null : null));
  const live = useXrUiStore((s) => s.live);
  const labelRef = useRef<THREE.Mesh>(null);
  const lang = ctx.language;

  const sizeMm = useMemo(() => {
    if (!selected) return null;
    try {
      const s = getPartBoundingMetrics(selected).size;
      return [s.x * 10 * selected.scale.x, s.y * 10 * selected.scale.y, s.z * 10 * selected.scale.z];
    } catch {
      return null;
    }
    // size depends on geometry inputs and scale only
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.kind, selected?.params, selected?.outer, selected?.customGeometry, selected?.scale]);

  const lines = useMemo<XrPanelLine[]>(() => {
    if (!selected) return [];
    const spec = resolvePartMaterial(selected);
    const mat = spec.source === 'default' ? t12(lang, 'not assigned') : spec.designation;
    const out: XrPanelLine[] = [
      { text: selected.name, bold: true, tone: 'cyan' },
      { text: `${t12(lang, 'Material')}: ${mat}` },
      { text: `${t12(lang, 'Size')}: ${sizeMm ? sizeMm.map((v) => v.toFixed(1)).join(' × ') + ' mm' : '—'}` },
    ];
    if (live) out.push({ text: live, tone: 'warn' });
    return out;
  }, [selected, sizeMm, live, lang]);

  const box = useMemo(() => new THREE.Box3(), []);
  const tmpQ = useMemo(() => new THREE.Quaternion(), []);
  const center = useMemo(() => new THREE.Vector3(), []);
  useFrame(() => {
    const label = labelRef.current;
    if (!label || !selected) return;
    const mesh = ctx.partMeshes.get(selected.id);
    const bb = mesh?.geometry.boundingBox;
    if (!mesh || !bb) {
      label.visible = false;
      return;
    }
    label.visible = true;
    box.copy(bb).applyMatrix4(mesh.matrixWorld);
    box.getCenter(center);
    label.position.set(center.x, box.max.y + 0.09, center.z);
    camera.getWorldQuaternion(tmpQ);
    label.quaternion.copy(tmpQ);
  });

  if (!selected) return null;
  return <XrLabel billboardRef={labelRef} lines={lines} widthM={0.3} rowHeightM={0.03} />;
}

/** Two picked points, the line between them and the distance in mm (scale-independent). */
function MeasureLayer({ t }: { t: ModelTransform }) {
  const a = useXrUiStore((s) => s.measureA);
  const b = useXrUiStore((s) => s.measureB);
  const lang = useXrScene().language;
  const camera = useThree((s) => s.camera);
  const labelRef = useRef<THREE.Mesh>(null);
  const tmpQ = useMemo(() => new THREE.Quaternion(), []);
  const sphere = useMemo(() => new THREE.SphereGeometry(0.008, 12, 8), []);
  useEffect(() => () => sphere.dispose(), [sphere]);
  const wa = a ? sceneToWorld(a, t) : null;
  const wb = b ? sceneToWorld(b, t) : null;
  const line = useMemo(() => {
    if (!wa || !wb) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute([...wa, ...wb], 3));
    return g;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [wa?.[0], wa?.[1], wa?.[2], wb?.[0], wb?.[1], wb?.[2]]);
  useEffect(() => () => line?.dispose(), [line]);
  const r = a && b ? measureMm(a, b) : null;
  const lines = useMemo<XrPanelLine[]>(
    () =>
      r
        ? [
            { text: `${t12(lang, 'Distance')}: ${formatMm(r.distanceMm)}`, bold: true, tone: 'cyan' },
            { text: `ΔX ${formatMm(r.dxMm)}  ΔY ${formatMm(r.dyMm)}  ΔZ ${formatMm(r.dzMm)}`, tone: 'muted' },
          ]
        : [],
    [r?.distanceMm, r?.dxMm, r?.dyMm, r?.dzMm, lang], // eslint-disable-line react-hooks/exhaustive-deps
  );
  useFrame(() => {
    if (!labelRef.current) return;
    camera.getWorldQuaternion(tmpQ);
    labelRef.current.quaternion.copy(tmpQ);
  });
  if (!wa) return null;
  const mid: Vec3 | null = wa && wb ? [(wa[0] + wb[0]) / 2, (wa[1] + wb[1]) / 2 + 0.06, (wa[2] + wb[2]) / 2] : null;
  return (
    <group name="xr-measure">
      <mesh geometry={sphere} position={wa} raycast={noRaycast}>
        <meshBasicMaterial color="#f5b041" depthTest={false} />
      </mesh>
      {wb && (
        <mesh geometry={sphere} position={wb} raycast={noRaycast}>
          <meshBasicMaterial color="#f5b041" depthTest={false} />
        </mesh>
      )}
      {line && (
        <lineSegments geometry={line} raycast={noRaycast} renderOrder={10}>
          <lineBasicMaterial color="#f5b041" depthTest={false} />
        </lineSegments>
      )}
      {mid && <XrLabel billboardRef={labelRef} lines={lines} position={mid} widthM={0.32} />}
    </group>
  );
}

/** World floor (y = 0 = studio ground plane in walk mode), grid, and the measure target on the floor. */
function Floor({ walk }: { walk: boolean }) {
  const ctx = useXrScene();
  const grid1 = useMemo(() => new THREE.GridHelper(40, 40, '#3a4452', '#2a323d'), []);
  const grid01 = useMemo(() => {
    const g = new THREE.GridHelper(6, 60, '#2a323d', '#232a33');
    g.position.y = 0.0005;
    return g;
  }, []);
  useEffect(() => () => {
    grid1.geometry.dispose();
    (grid1.material as THREE.Material).dispose();
    grid01.geometry.dispose();
    (grid01.material as THREE.Material).dispose();
  }, [grid1, grid01]);
  return (
    <group name="xr-floor">
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.001, 0]}
        // the grip's grab sphere must not "grab" the floor (it would take over from the ray near the ground)
        pointerEventsType={{ deny: 'grab' }}
        onPointerDown={(e) => {
          const ui = useXrUiStore.getState();
          if (!walk || ui.tool !== 'measure') return;
          e.stopPropagation();
          const sg = ctx.sceneRef.current;
          if (!sg) return;
          const p = sg.worldToLocal(e.point.clone());
          ui.addMeasurePoint([p.x, 0, p.z]);
        }}
      >
        <planeGeometry args={[40, 40]} />
        <meshStandardMaterial color="#1b2027" roughness={0.95} metalness={0} />
      </mesh>
      <primitive object={grid1} raycast={noRaycast} />
      {walk && <primitive object={grid01} raycast={noRaycast} />}
    </group>
  );
}

/** Virtual table under the tabletop model. */
function Table({ t, bounds }: { t: ModelTransform; bounds: SceneBounds | null }) {
  const w = bounds ? Math.max(0.5, (bounds.max[0] - bounds.min[0]) * t.scale + 0.25) : 0.8;
  const d = bounds ? Math.max(0.4, (bounds.max[2] - bounds.min[2]) * t.scale + 0.25) : 0.6;
  const cx = bounds ? ((bounds.min[0] + bounds.max[0]) / 2) * t.scale + t.position[0] : 0;
  const cz = bounds ? ((bounds.min[2] + bounds.max[2]) / 2) * t.scale + t.position[2] : -0.7;
  const top = bounds ? bounds.min[1] * t.scale + t.position[1] : 0.8;
  return (
    <mesh position={[cx, top / 2 - 0.001, cz]} raycast={noRaycast}>
      <boxGeometry args={[w, top, d]} />
      <meshStandardMaterial color="#2a323d" roughness={0.8} metalness={0.1} />
    </mesh>
  );
}

/** Render stats (draw calls / triangles for the whole stereo frame, fps), published twice a second. */
function StatsProbe() {
  const gl = useThree((s) => s.gl);
  const acc = useRef({ t: 0, frames: 0 });
  useFrame((_, delta) => {
    const a = acc.current;
    a.t += delta;
    a.frames++;
    if (a.t < 0.5) return;
    // read in the next frame's callback: info holds the previous rendered frame (autoReset)
    const stats = { calls: gl.info.render.calls, triangles: gl.info.render.triangles, fps: Math.round(a.frames / a.t) };
    a.t = 0;
    a.frames = 0;
    useXrUiStore.getState().setStats(stats);
  });
  return null;
}

/** Right thumbstick left/right = 30° snap turn (left stick is used for teleport). */
function SnapTurn() {
  const { originRef } = useXrScene();
  const camera = useThree((s) => s.camera);
  const head = useMemo(() => new THREE.Vector3(), []);
  // callback form: turn about the HEAD (the default rotates about the origin, swinging a user who walked away from it)
  useXRControllerLocomotion(
    (_velocity, rotY) => {
      const o = originRef.current;
      if (!rotY || !o) return;
      camera.getWorldPosition(head);
      const dx = o.position.x - head.x;
      const dz = o.position.z - head.z;
      const c = Math.cos(rotY);
      const s = Math.sin(rotY);
      o.position.x = head.x + dx * c + dz * s;
      o.position.z = head.z - dx * s + dz * c;
      o.rotation.y += rotY;
    },
    false,
    { type: 'snap', degrees: 30, deadZone: 0.5 },
    'left',
  );
  return null;
}

function computeSceneBounds(meshes: Map<string, THREE.Mesh>, sceneGroup: THREE.Group | null): SceneBounds | null {
  if (!sceneGroup || meshes.size === 0) return null;
  sceneGroup.updateWorldMatrix(true, true);
  const inv = sceneGroup.matrixWorld.clone().invert();
  const box = new THREE.Box3();
  const tmp = new THREE.Box3();
  const m = new THREE.Matrix4();
  meshes.forEach((mesh) => {
    const bb = mesh.geometry.boundingBox;
    if (!bb) return;
    m.multiplyMatrices(inv, mesh.matrixWorld);
    box.union(tmp.copy(bb).applyMatrix4(m));
  });
  if (box.isEmpty()) return null;
  return { min: [box.min.x, box.min.y, box.min.z], max: [box.max.x, box.max.y, box.max.z] };
}

/** Floor spot ~1.2 m in front of the viewer, in studio mm (for newly added parts); null in tabletop mode. */
export function spotInFrontMm(camera: THREE.Camera, t: ModelTransform, walk: boolean): { x: number; z: number } | null {
  if (!walk) return null;
  const head = new THREE.Vector3();
  const dir = new THREE.Vector3();
  camera.getWorldPosition(head);
  camera.getWorldDirection(dir);
  dir.y = 0;
  if (dir.lengthSq() < 1e-6) dir.set(0, 0, -1);
  dir.normalize().multiplyScalar(1.2);
  const wx = head.x + dir.x;
  const wz = head.z + dir.z;
  return { x: ((wx - t.position[0]) / t.scale) * 10, z: ((wz - t.position[2]) / t.scale) * 10 };
}

export function XrWorld() {
  const ctx = useXrScene();
  const parts = useVisibleParts();
  const selectedId = useDesignStore((s) => s.selectedId);
  const scaleMode = useXrUiStore((s) => s.scaleMode);
  const mode = useXrUiStore((s) => s.mode);
  const tableZoom = useXrUiStore((s) => s.tableZoom);
  const [bounds, setBounds] = useState<SceneBounds | null>(null);
  const studio = mode === 'studio';
  const walk = scaleMode === 'walk';

  // bounds are frozen when tabletop is switched on, so moving a part does not shift the model
  useEffect(() => {
    if (scaleMode !== 'table' || !studio) return;
    const id = requestAnimationFrame(() => setBounds(computeSceneBounds(ctx.partMeshes, ctx.sceneRef.current)));
    return () => cancelAnimationFrame(id);
  }, [scaleMode, studio, ctx.partMeshes, ctx.sceneRef]);

  const t = useMemo(() => modelTransform(scaleMode, walk ? null : bounds, { zoom: tableZoom }), [scaleMode, walk, bounds, tableZoom]);
  ctx.xformRef.current = t;

  // start a step behind the front of the assembly, facing it (−Z); tabletop: stand at the table
  const startZ = useMemo(() => {
    const zs = useDesignStore.getState().parts.map((p) => p.position.z / 1000);
    return Math.max(1.2, (zs.length ? Math.max(...zs) : 0) + 1.2);
  }, []);
  useEffect(() => {
    const o = ctx.originRef.current;
    if (!o) return;
    // hub: stand at the centre of the station arc; studio: 1:1 behind the model or at the table
    if (studio && walk) o.position.set(0, 0, startZ);
    else o.position.set(0, 0, 0);
    o.rotation.set(0, 0, 0);
  }, [studio, walk, startZ, ctx.originRef]);

  return (
    <>
      <color attach="background" args={['#161a20']} />
      <ambientLight intensity={0.5} />
      <hemisphereLight args={['#dfe8ff', '#2b2f36', 0.55]} />
      <directionalLight position={[3, 6, 2]} intensity={1.1} />
      <XrEnvironment />
      {/* position is owned by the effect above, teleport and snap turn (no position prop to re-apply) */}
      <XROrigin ref={ctx.originRef} />
      <SnapTurn />
      <Floor walk={walk || !studio} />
      {studio ? (
        <>
          {!walk && <Table t={t} bounds={bounds} />}
          <group name="xr-model" position={t.position} scale={t.scale}>
            <group ref={ctx.sceneRef} name="xr-scene">
              {parts.map((p) => (
                <XrPart key={p.id} part={p} selected={p.id === selectedId} />
              ))}
            </group>
          </group>
          <SelectionLabel />
          <MeasureLayer t={t} />
        </>
      ) : (
        <HubRoom />
      )}
      <SummonedStations />
      <TwoHandZoom />
      <StatsProbe />
    </>
  );
}

export { WALK_SCALE };
