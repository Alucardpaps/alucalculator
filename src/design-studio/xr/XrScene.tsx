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
import { XROrigin, useXR } from '@react-three/xr';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import { useDesignStore, type DesignPart } from '@/design-studio/designStore';
import { createCustomGeometry, getPartBoundingMetrics } from '@/design-studio/geometryFactory';
import { appearanceFor } from '@/design-studio/rendering/materialAppearance';
import { resolvePartMaterial } from '@/design-studio/partMaterial';
import { outOfScope } from '@/design-studio/subAssemblyScope';
import { dragBlock } from '@/design-studio/assembly/partDrag';
import { grabGroup, groupBlock, moveGroup } from './xrGrab';
import { t12 } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import {
  type ModelTransform,
  type PartPose,
  type SceneBounds,
  type Vec3,
  angleDeg,
  explodeOffsets,
  formatMm,
  partsBounds,
  collectFramingItems,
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
import { WorkshopRoom } from './XrRoom';
import { RoomDevices } from './XrDevices';
import { ComfortVignette, Locomotion, PostureHeight, QualityManager } from './xrComfort';
import { useXrSettings } from './xrSettingsStore';
import { originHeight } from './xrSettings';
import { SECTION_PLANES, SectionPlane } from './xrSection';
import { ScreenshotService } from './xrProject';
import { EntryFade, makeLabFloorMaterial } from './XrLab';
import { roomLayout } from './xrMedia';
import { ContactShadow, Turntable, WorkbenchLights, WorkbenchRail } from './XrWorkbench';
import { footprintM, workbenchFraming } from './xrWorkbenchGeo';
import { XrAegis } from './XrAegis';

const DEG = Math.PI / 180;
const SELECT_EMISSIVE = new THREE.Color('#1e3a8a');

/** Base colours per material family (visual presets, Heuristic: tuned by eye like FAMILY_APPEARANCE). */
const FAMILY_COLOR: Record<string, string> = {
  steel: '#9aa2ab',
  stainless: '#c4cad0',
  aluminum: '#c9cdd2',
  'cast-iron': '#5f6368',
  titanium: '#8f9398',
  'copper-brass': '#b98a4c',
};

/** Material colour, lightly tinted by the part colour so parts stay distinguishable; polymers / unknown keep the part colour. */
export function materialColor(part: DesignPart): string {
  const spec = resolvePartMaterial(part);
  const base = spec.source === 'default' ? undefined : FAMILY_COLOR[spec.family];
  if (!base) return part.color;
  return '#' + new THREE.Color(base).lerp(new THREE.Color(part.color || base), 0.12).getHexString();
}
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
  /** assembly grab: start poses of every member (the grabbed part included); absent = single part */
  group?: Record<string, PartPose>;
  groupPoses?: Record<string, PartPose>;
}

function setMeshPose(m: THREE.Mesh | undefined, p: PartPose) {
  if (!m) return;
  m.position.set(p.position.x / 10, p.position.y / 10, p.position.z / 10);
  m.rotation.set(p.rotation.x * DEG, p.rotation.y * DEG, p.rotation.z * DEG);
}

type XrPointerEvent = ThreeEvent<PointerEvent> & {
  pointerPosition?: THREE.Vector3;
  pointerQuaternion?: THREE.Quaternion;
};

const ZERO3: Vec3 = [0, 0, 0];

function XrPart({ part, selected, offsetCm = ZERO3, clip }: { part: DesignPart; selected: boolean; offsetCm?: Vec3; clip: boolean }) {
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
  // assigned material drives the colour (steel reads as steel, not as the UI colour it was given)
  const partColor = useMemo(() => materialColor(part), [part]);
  const base = posePos(part);
  // exploded view: a view-only offset on top of the stored pose
  const position: Vec3 = [base[0] + offsetCm[0], base[1] + offsetCm[1], base[2] + offsetCm[2]];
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
    if (ui.tool === 'measure' || ui.tool === 'angle') {
      const sg = ctx.sceneRef.current;
      if (!sg) return;
      const p = sg.worldToLocal(e.point.clone());
      ui.addMeasurePoint([p.x, p.y, p.z]);
      return;
    }
    const ds = useDesignStore.getState();
    if (ds.selectedId !== part.id) ds.select(part.id);
    if (ui.explode > 0) {
      // moving an exploded part would store the exploded position: collapse first
      ui.setNotice(t12(ctx.language, 'Set the exploded view to 0 % to move parts'));
      return;
    }
    // assembly mode (default): the part's sub-assembly / mate group moves as one rigid body
    const ids = ui.grabTarget === 'assembly' ? grabGroup(part.id, ds.parts, ds.mates ?? [], ds.subAssemblies ?? []) : [part.id];
    let group: Record<string, PartPose> | undefined;
    if (ids.length > 1) {
      if (groupBlock(ids, ds.parts, ds.subAssemblies ?? []) !== null) {
        ui.setNotice(t12(ctx.language, 'This assembly is fixed (a part is grounded or locked) and cannot be moved'));
        return;
      }
      group = {};
      for (const id of ids) {
        const q = ds.parts.find((x) => x.id === id);
        if (q) group[id] = { position: { ...q.position }, rotation: { ...q.rotation } };
      }
    } else if (dragBlock(ds, part.id) !== null) {
      ui.setNotice(t12(ctx.language, 'Part is fixed (grounded, locked or mated) and cannot be moved'));
      return;
    }
    ui.setNotice('');
    const ptr = localPointer(e);
    if (!ptr) return;
    const start: PartPose = { position: { ...part.position }, rotation: { ...part.rotation } };
    grab.current = { pointerId: e.pointerId, partStart: partPoseToMatrix(start), pointerStart: ptr, start, pose: start, lastLive: 0, group };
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
    if (g.group) {
      g.groupPoses = moveGroup(g.group, partPoseToMatrix(g.start), partPoseToMatrix(pose));
      for (const [id, p] of Object.entries(g.groupPoses)) setMeshPose(ctx.partMeshes.get(id), p);
    } else applyToMesh(pose);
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
      if (g.group) for (const [id, p] of Object.entries(g.group)) setMeshPose(ctx.partMeshes.get(id), p);
      else applyToMesh(g.start);
      return;
    }
    // one undo step, written through the same store actions as the desktop gizmo
    const ds = useDesignStore.getState();
    ds.pushHistory();
    if (g.group && g.groupPoses) {
      for (const [id, p] of Object.entries(g.groupPoses)) ds.updatePart(id, { position: p.position, rotation: p.rotation });
    } else ds.updateSelectedTransform({ position: g.pose.position, rotation: g.pose.rotation });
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
        color={partColor}
        metalness={look.metalness}
        roughness={look.roughness}
        transparent={part.opacity !== undefined && part.opacity < 1}
        opacity={part.opacity ?? 1}
        emissive={selected ? SELECT_EMISSIVE : NO_EMISSIVE}
        side={THREE.DoubleSide}
        clippingPlanes={clip ? SECTION_PLANES : null}
      />
      {edges && (
        <lineSegments geometry={edges} raycast={noRaycast}>
          <lineBasicMaterial color="#22d3ee" clippingPlanes={clip ? SECTION_PLANES : null} />
        </lineSegments>
      )}
      {/* hidden edges, dimmed: the selection stays readable from every side of the table */}
      {edges && (
        <lineSegments geometry={edges} raycast={noRaycast} renderOrder={5}>
          <lineBasicMaterial color="#22d3ee" transparent opacity={0.18} depthTest={false} depthWrite={false} clippingPlanes={clip ? SECTION_PLANES : null} />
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
      { text: `${t12(lang, 'Overall size')}: ${sizeMm ? sizeMm.map((v) => v.toFixed(1)).join(' × ') + ' mm' : '—'}` },
    ];
    if (live) out.push({ text: live, tone: 'warn' });
    return out;
  }, [selected, sizeMm, live, lang]);

  const box = useMemo(() => new THREE.Box3(), []);
  const tmpQ = useMemo(() => new THREE.Quaternion(), []);
  const center = useMemo(() => new THREE.Vector3(), []);
  const right = useMemo(() => new THREE.Vector3(), []);
  const size = useMemo(() => new THREE.Vector3(), []);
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
    camera.getWorldQuaternion(tmpQ);
    // anchored to the part's right side as you look at it, at its centre height
    right.set(1, 0, 0).applyQuaternion(tmpQ);
    right.y = 0;
    right.normalize();
    box.getSize(size);
    const half = 0.5 * Math.hypot(size.x, size.z);
    label.position.copy(center).addScaledVector(right, half + 0.2);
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

/** Angle tool: three picked points (arm, vertex, arm), two legs and the angle at the vertex. */
function AngleLayer({ t }: { t: ModelTransform }) {
  const pts = useXrUiStore((s) => s.anglePts);
  const tool = useXrUiStore((s) => s.tool);
  const lang = useXrScene().language;
  const camera = useThree((s) => s.camera);
  const labelRef = useRef<THREE.Mesh>(null);
  const tmpQ = useMemo(() => new THREE.Quaternion(), []);
  const sphere = useMemo(() => new THREE.SphereGeometry(0.008, 12, 8), []);
  useEffect(() => () => sphere.dispose(), [sphere]);
  const world = useMemo(() => pts.map((p) => sceneToWorld(p, t)), [pts, t]);
  const line = useMemo(() => {
    if (world.length < 2) return null;
    const g = new THREE.BufferGeometry();
    // legs: A–B and (when present) B–C
    const arr = [...world[0], ...world[1], ...(world[2] ? [...world[1], ...world[2]] : [])];
    g.setAttribute('position', new THREE.Float32BufferAttribute(arr, 3));
    return g;
  }, [world]);
  useEffect(() => () => line?.dispose(), [line]);
  const deg = pts.length === 3 ? angleDeg(pts[0], pts[1], pts[2]) : null;
  const lines = useMemo<XrPanelLine[]>(
    () => [
      deg === null
        ? { text: t12(lang, 'Pick a point on each arm and the corner between them (3 points)'), tone: 'muted' as const }
        : { text: `${t12(lang, 'Angle')}: ${deg.toFixed(1)}°`, bold: true, tone: 'cyan' as const },
    ],
    [deg, lang],
  );
  useFrame(() => {
    if (!labelRef.current) return;
    camera.getWorldQuaternion(tmpQ);
    labelRef.current.quaternion.copy(tmpQ);
  });
  if (tool !== 'angle' || !world.length) return null;
  const v = world[1] ?? world[0];
  return (
    <group name="xr-angle">
      {world.map((p, i) => (
        <mesh key={i} geometry={sphere} position={p} raycast={noRaycast}>
          <meshBasicMaterial color={i === 1 ? '#22d3ee' : '#f5b041'} depthTest={false} />
        </mesh>
      ))}
      {line && (
        <lineSegments geometry={line} raycast={noRaycast} renderOrder={10}>
          <lineBasicMaterial color="#f5b041" depthTest={false} />
        </lineSegments>
      )}
      <XrLabel billboardRef={labelRef} lines={lines} position={[v[0], v[1] + 0.07, v[2]]} widthM={0.32} />
    </group>
  );
}

/** World floor (y = 0 = studio ground plane in walk mode), grid, and the measure target on the floor. */
function Floor({ walk, visible = true }: { walk: boolean; visible?: boolean }) {
  const ctx = useXrScene();
  const floorMat = useMemo(() => {
    const L = roomLayout();
    return makeLabFloorMaterial({ x: L.holo.x, z: L.holo.z });
  }, []);
  useEffect(() => () => floorMat.dispose(), [floorMat]);
  return (
    <group name="xr-floor">
      <mesh
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, -0.001, 0]}
        // the grip's grab sphere must not "grab" the floor (it would take over from the ray near the ground)
        pointerEventsType={{ deny: 'grab' }}
        onPointerDown={(e) => {
          const ui = useXrUiStore.getState();
          if (!walk || (ui.tool !== 'measure' && ui.tool !== 'angle')) return;
          e.stopPropagation();
          const sg = ctx.sceneRef.current;
          if (!sg) return;
          const p = sg.worldToLocal(e.point.clone());
          ui.addMeasurePoint([p.x, 0, p.z]);
        }}
      >
        <planeGeometry args={[40, 40]} />
        {/* MR: the real floor shows through; the plane stays as an invisible measure target */}
        {visible ? (
          // lab floor: polished base, glowing grid, pulse ring (one shader, replaces the grid helpers)
          <primitive object={floorMat} attach="material" />
        ) : (
          <meshBasicMaterial colorWrite={false} depthWrite={false} />
        )}
      </mesh>
    </group>
  );
}

/** Virtual table under the tabletop model. */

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
  const tableYaw = useXrUiStore((s) => s.tableYaw);
  const explode = useXrUiStore((s) => s.explode);
  const section = useXrUiStore((s) => s.section);
  const offsets = useMemo(
    () => explodeOffsets(parts.map((p) => ({ id: p.id, p: posePos(p) })), explode),
    [parts, explode],
  );
  const [bounds, setBounds] = useState<SceneBounds | null>(null);
  const studio = mode === 'studio';
  const walk = scaleMode === 'walk';
  // passthrough mixed reality: no room shell / background, the real room shows through
  const passthrough = useXR((s) => s.mode) === 'immersive-ar';
  const gl = useThree((s) => s.gl);
  useEffect(() => {
    if (passthrough) gl.setClearColor(0x000000, 0);
    else gl.setClearColor('#161a20', 1);
  }, [gl, passthrough]);

  // Tabletop framing from the parts' own data (local geometry box + stored pose, see partsBounds):
  // recomputed when the parts change, but not while a part is held (the model would shift under
  // the hand); retried for a few frames until every visible part's mesh has its geometry box.
  // The retries run in R3F's frame loop, NOT window.requestAnimationFrame: during an immersive
  // session the headset browser (Quest) stops calling the window's rAF, so the model on the
  // holo-table was never framed and stayed hidden. After the retries, parts that still can't be
  // measured are framed as small stand-in boxes, so the model is always shown.
  const grabbing = useXrUiStore((s) => s.grabbing);
  const framing = useRef<{ tries: number } | null>(null);
  useEffect(() => {
    framing.current = scaleMode === 'table' && studio && !grabbing ? { tries: 0 } : null;
  }, [scaleMode, studio, grabbing, parts, ctx.partMeshes]);
  useFrame(() => {
    const f = framing.current;
    if (!f) return;
    const giveUp = f.tries++ >= 30;
    const { items, missing } = collectFramingItems(parts, (id) => ctx.partMeshes.get(id)?.geometry, giveUp);
    if (missing && !giveUp) return;
    framing.current = null;
    setBounds(partsBounds(items));
  });

  // tabletop = on the work table's turntable: centred on it, resting on its face, inside its disc
  // (xrWorkbenchGeo workbenchFraming); small models are enlarged a little so they read at arm's length
  const holo = useMemo(() => roomLayout().holo, []);
  const t = useMemo(() => {
    const base = modelTransform(scaleMode, walk ? null : bounds, workbenchFraming(holo, tableZoom));
    // two-hand turn of the whole assembly about the holo-table centre (tabletop only)
    return walk ? base : { ...base, yaw: tableYaw, pivot: [holo.x, holo.z] as [number, number] };
  }, [scaleMode, walk, bounds, tableZoom, tableYaw, holo]);
  ctx.xformRef.current = t;
  const footprint = useMemo(() => (walk ? null : footprintM(bounds, t.scale)), [walk, bounds, t.scale]);

  // start a step behind the front of the assembly, facing it (−Z); tabletop: stand at the table
  const startZ = useMemo(() => {
    const zs = useDesignStore.getState().parts.map((p) => p.position.z / 1000);
    return Math.max(1.2, (zs.length ? Math.max(...zs) : 0) + 1.2);
  }, []);
  useEffect(() => {
    const o = ctx.originRef.current;
    if (!o) return;
    // hub: stand behind the holo-table, facing it and the station arc; studio: 1:1 behind the model or at the table
    const y = originHeight(useXrSettings.getState()); // seated offset
    if (studio && walk) o.position.set(0, y, startZ);
    else if (!studio) o.position.set(0, y, 0.9);
    else o.position.set(holo.x, y, holo.z + 0.85); // tabletop: standing at the work table's front edge
    o.rotation.set(0, 0, 0);
  }, [studio, walk, startZ, ctx.originRef, holo]);

  return (
    <>
      {!passthrough && <color attach="background" args={['#161a20']} />}
      {/* depth: far walls fade slightly into the room tone (VR only, no draw calls) */}
      {/* ~375 m² floor plan (xrMedia roomLayout): its farthest corners are ~16.5 m from the hub start, so
          fog starts past them and only softens long looks down a wing; the garden opts out (XrGarden fades itself) */}
      {!passthrough && <fog attach="fog" args={['#121821', 17, 40]} />}
      <ambientLight intensity={0.5} />
      <hemisphereLight args={['#dfe8ff', '#2b2f36', 0.55]} />
      {/* tabletop studio: key + rim aimed at the work table (replaces the general light, +1 light) */}
      {studio && !walk ? <WorkbenchLights x={holo.x} y={holo.height} z={holo.z} /> : <directionalLight position={[3, 6, 2]} intensity={1.1} />}
      <XrEnvironment />
      {/* position is owned by the effect above, teleport and snap turn (no position prop to re-apply) */}
      <XROrigin ref={ctx.originRef} />
      <Locomotion />
      <PostureHeight />
      <QualityManager />
      <ComfortVignette />
      <EntryFade />
      <ScreenshotService />
      <Floor walk={walk || !studio} visible={!passthrough} />
      {/* AeGiS Mini joins the session: a real-size companion trotting beside the user */}
      <XrAegis />
      <WorkshopRoom shell={!passthrough} hub={!studio} />
      {/* MR: no TV / radio / laptop either, only the parts and the UI */}
      {!passthrough && <RoomDevices />}
      {studio ? (
        <>
          {/* tabletop: the model stands on the work table's turntable (table: XrRoom → XrWorkbench); the
              turntable and the contact shadow turn with the model (same yaw about the table centre) */}
          {(!walk || !passthrough) && (
            <group position={[holo.x, holo.height, holo.z]} rotation={[0, walk ? 0 : tableYaw, 0]}>
              <Turntable />
              {!walk && footprint && <ContactShadow w={footprint.w} d={footprint.d} />}
            </group>
          )}
          {!walk && !passthrough && (
            <group position={[holo.x, 0, holo.z]}>
              <WorkbenchRail height={holo.height} scale={t.scale} yaw={tableYaw} />
            </group>
          )}
          {/* tabletop: hidden until framed (never shown 1:1 at table height) */}
          <group position={[t.pivot?.[0] ?? 0, 0, t.pivot?.[1] ?? 0]} rotation={[0, t.yaw ?? 0, 0]}>
          <group
            name="xr-model"
            position={[t.position[0] - (t.pivot?.[0] ?? 0), t.position[1], t.position[2] - (t.pivot?.[1] ?? 0)]}
            scale={t.scale}
            visible={walk || !!bounds || parts.length === 0}
          >
            <group ref={ctx.sceneRef} name="xr-scene">
              {parts.map((p) => (
                <XrPart key={p.id} part={p} selected={p.id === selectedId} offsetCm={offsets[p.id]} clip={section !== 'off'} />
              ))}
            </group>
          </group>
          </group>
          <SelectionLabel />
          <MeasureLayer t={t} />
          <AngleLayer t={t} />
          <SectionPlane />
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
