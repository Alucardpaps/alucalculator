'use client';

/**
 * Controller implementations for the XR store. Controller / hand 3D models are disabled (they are
 * fetched from a CDN); a small local stub shows where the controller is. Gamepad layouts come from
 * the local /xr-profiles/ copy.
 *
 * Roles follow the handedness setting (xrSettings): the OFF hand (left by default) holds the palette ·
 *        grip + thumbstick = point at a palette sector, release grip = pick it · thumbstick forward
 *        (grip released) = teleport arc, release to jump (or smooth movement when chosen) · top
 *        button (Y / B) = show / hide palette.
 * The MAIN hand: the ACTION wheel (A / X = show / hide; Undo, Redo, Section, Measure, …) · thumbstick
 *        left / right = snap or smooth turn (Locomotion) · top button (B / Y) = back to room · ray +
 *        trigger to select / grab, grip to grab parts within reach. Each wheel floats above its own
 *        controller facing the head (WheelMount in XrDock.tsx); the other hand's ray or a poke picks.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { createPortal, useFrame, useThree } from '@react-three/fiber';
import { DefaultXRController, XRSpace, useXR, useXRInputSourceStateContext } from '@react-three/xr';
import { roomLayout, teleportTargetOk, WALL_CLEARANCE_M } from './xrMedia';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { XrPalette, PaletteStatus, usePaletteModel, selectPaletteIndex } from './XrPalette';
import { stickSector } from './xrStations';
import { useXrSettings } from './xrSettingsStore';
import { pulseVignette, paletteGrip } from './xrComfort';
import { SectionHandleAnchor } from './xrSection';
import { ActionWheel, WheelMount, WHEEL_RADIUS_M } from './XrDock';
import type { WheelSide } from './xrWheelLayout';
import { goBackToRoom, mainHandMapping, offHandMenuButton } from './xrActions';

const noRaycast = () => null;

/**
 * Simple controller visual (the real models come from a CDN and are disabled): a rounded grip
 * handle tilted like a hand-held controller, a thin tracking ring with a cyan accent and a
 * thumbstick nub. Two draw calls, geometry shared by both hands.
 */
const STUB = (() => {
  const handle = new THREE.CapsuleGeometry(0.017, 0.07, 4, 12);
  handle.rotateX(Math.PI / 2 - 0.45); // leaning forward like a grip
  handle.translate(0, -0.02, 0.045);
  const nub = new THREE.CylinderGeometry(0.007, 0.008, 0.012, 12);
  nub.translate(0, 0.012, 0.01);
  const body = mergeGeometries([handle.toNonIndexed(), nub.toNonIndexed()]);
  handle.dispose();
  nub.dispose();
  const ring = new THREE.TorusGeometry(0.038, 0.004, 6, 32);
  ring.rotateX(Math.PI / 2 - 0.3);
  ring.translate(0, 0.008, -0.012);
  return { body, ring, bodyMat: new THREE.MeshStandardMaterial({ color: '#1f252d', roughness: 0.55, metalness: 0.3 }), ringMat: new THREE.MeshBasicMaterial({ color: '#22d3ee', toneMapped: false }) };
})();

function ControllerStub() {
  return (
    <group raycast={noRaycast as never}>
      <mesh geometry={STUB.body} material={STUB.bodyMat} raycast={noRaycast} />
      <mesh geometry={STUB.ring} material={STUB.ringMat} raycast={noRaycast} />
    </group>
  );
}

/** Rising edge of a gamepad button (pressed this frame, not last frame). */
function usePressEdge(id: string, onPress: () => void) {
  const state = useXRInputSourceStateContext('controller');
  const was = useRef(false);
  useFrame(() => {
    const pressed = state.gamepad[id]?.state === 'pressed';
    if (pressed && !was.current) onPress();
    was.current = pressed;
  });
}

const ARC_POINTS = 40;
const ARC_SPEED = 7; // m/s launch speed of the teleport arc
const GRAVITY = 9.81;
const ARC_MAX_RANGE = 25;
const ARC_OK = new THREE.Color('#22d3ee');
const ARC_BAD = new THREE.Color('#f87171');

/** Left thumbstick forward shows a parabolic arc to the floor; releasing the stick teleports there. */
function ThumbstickTeleport() {
  const state = useXRInputSourceStateContext('controller');
  const { originRef } = useXrScene();
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const raySpace = useRef<THREE.Object3D>(null);
  const lineRef = useRef<THREE.Line>(null);
  const markerRef = useRef<THREE.Mesh>(null);
  const aiming = useRef(false);
  const valid = useRef(false);
  const hit = useMemo(() => new THREE.Vector3(), []);
  const positions = useMemo(() => new Float32Array(ARC_POINTS * 3), []);
  const lineGeom = useMemo(() => {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    return g;
  }, [positions]);
  const lineObj = useMemo(() => {
    const l = new THREE.Line(lineGeom, new THREE.LineBasicMaterial({ color: '#22d3ee' }));
    l.visible = false;
    l.frustumCulled = false;
    l.raycast = noRaycast as never;
    return l;
  }, [lineGeom]);
  useEffect(() => () => {
    lineGeom.dispose();
    (lineObj.material as THREE.Material).dispose();
  }, [lineGeom, lineObj]);
  (lineRef as React.MutableRefObject<THREE.Line | null>).current = lineObj;
  const tmp = useMemo(() => ({ p0: new THREE.Vector3(), dir: new THREE.Vector3(), q: new THREE.Quaternion(), head: new THREE.Vector3() }), []);
  const room = useMemo(() => roomLayout(), []);
  const passthrough = useRef(false);
  passthrough.current = useXR((s) => s.mode) === 'immersive-ar';

  useFrame(() => {
    const stick = state.gamepad['xr-standard-thumbstick'];
    // grip held = the stick drives the palette, not the teleport
    const y = state.gamepad['xr-standard-squeeze']?.state === 'pressed' ? 0 : stick?.yAxis ?? 0;
    const line = lineRef.current;
    const marker = markerRef.current;
    const src = raySpace.current;
    if (!line || !marker || !src) return;
    if (y < -0.6) {
      aiming.current = true;
      src.getWorldPosition(tmp.p0);
      src.getWorldQuaternion(tmp.q);
      tmp.dir.set(0, 0, -1).applyQuaternion(tmp.q);
      valid.current = false;
      const dt = 0.04;
      let last = 0;
      for (let i = 0; i < ARC_POINTS; i++) {
        const t = i * dt;
        const px = tmp.p0.x + tmp.dir.x * ARC_SPEED * t;
        const py = tmp.p0.y + tmp.dir.y * ARC_SPEED * t - 0.5 * GRAVITY * t * t;
        const pz = tmp.p0.z + tmp.dir.z * ARC_SPEED * t;
        if (!valid.current && py <= 0 && i > 0) {
          // interpolate the floor crossing between the previous and this sample
          const prevY = positions[(i - 1) * 3 + 1];
          const k = prevY / (prevY - py);
          hit.set(
            positions[(i - 1) * 3] + (px - positions[(i - 1) * 3]) * k,
            0,
            positions[(i - 1) * 3 + 2] + (pz - positions[(i - 1) * 3 + 2]) * k,
          );
          valid.current = Math.hypot(hit.x - tmp.p0.x, hit.z - tmp.p0.z) <= ARC_MAX_RANGE;
          // VR room: never into or behind a wall (MR has no room: the real floor is the limit)
          if (valid.current && !passthrough.current) {
            camera.getWorldPosition(tmp.head);
            valid.current = teleportTargetOk(room, tmp.head.x, tmp.head.z, hit.x, hit.z, WALL_CLEARANCE_M);
          }
          positions.set([hit.x, 0, hit.z], i * 3);
          last = i;
          break;
        }
        positions.set([px, py, pz], i * 3);
        last = i;
      }
      for (let i = last + 1; i < ARC_POINTS; i++) positions.copyWithin(i * 3, last * 3, last * 3 + 3);
      lineGeom.attributes.position.needsUpdate = true;
      line.visible = true;
      // invalid target: the arc turns red and shows no landing ring
      (line.material as THREE.LineBasicMaterial).color.copy(valid.current ? ARC_OK : ARC_BAD);
      marker.visible = valid.current;
      if (valid.current) marker.position.copy(hit);
    } else if (aiming.current) {
      aiming.current = false;
      line.visible = false;
      marker.visible = false;
      const o = originRef.current;
      if (valid.current && o) {
        // move the origin so the HEAD (not the origin) lands on the target
        camera.getWorldPosition(tmp.head);
        o.position.x += hit.x - tmp.head.x;
        o.position.z += hit.z - tmp.head.z;
        pulseVignette(1);
      }
    }
  });

  return (
    <>
      <XRSpace space="target-ray-space" ref={raySpace} />
      {createPortal(
        <group name="xr-teleport">
          <primitive object={lineObj} />
          <mesh ref={markerRef} rotation={[-Math.PI / 2, 0, 0]} visible={false} raycast={noRaycast}>
            <ringGeometry args={[0.18, 0.24, 32]} />
            <meshBasicMaterial color="#22d3ee" side={THREE.DoubleSide} />
          </mesh>
        </group>,
        scene,
      )}
    </>
  );
}

/** Palette on the left grip; grip + stick highlights a sector, releasing the grip picks it. */
function GripPalette() {
  const state = useXRInputSourceStateContext('controller');
  const model = usePaletteModel();
  const [highlight, setHighlight] = useState<number | null>(null);
  const held = useRef(false);
  const hl = useRef<number | null>(null);
  const modelRef = useRef(model);
  modelRef.current = model;
  useFrame(() => {
    const squeeze = state.gamepad['xr-standard-squeeze']?.state === 'pressed';
    const stick = state.gamepad['xr-standard-thumbstick'];
    paletteGrip.held = squeeze;
    if (squeeze) {
      held.current = true;
      const s = stickSector(stick?.xAxis ?? 0, stick?.yAxis ?? 0, modelRef.current.items.length);
      // a stick click while gripping = the centre (back) button
      const next = stick?.state === 'pressed' ? -1 : s;
      if (next !== null && next !== hl.current) {
        hl.current = next;
        setHighlight(next);
      }
    } else if (held.current) {
      held.current = false;
      const pick = hl.current;
      hl.current = null;
      setHighlight(null);
      selectPaletteIndex(modelRef.current, pick);
    }
  });
  // the wheel floats above / outside the controller facing the head (WheelMount), so the
  // controller never covers it; uiScale is applied by the mount
  return (
    <>
      <XrPalette model={model} highlight={highlight} radiusM={WHEEL_RADIUS_M} name="xr-grip-palette" />
      <PaletteStatus position={[0, WHEEL_RADIUS_M + 0.04, 0]} crumbs={model.crumbs} />
    </>
  );
}

/** Off hand: navigation palette (top button Y / B shows or hides it) and teleport. */
function OffHandController({ side, menuButton }: { side: WheelSide; menuButton: string }) {
  const menuOpen = useXrUiStore((s) => s.menuOpen);
  const teleport = useXrSettings((s) => s.locomotion === 'teleport');
  usePressEdge(menuButton, () => {
    const s = useXrUiStore.getState();
    s.setMenuOpen(!s.menuOpen);
  });
  useEffect(() => () => void (paletteGrip.held = false), []);
  return (
    <>
      <DefaultXRController model={false} teleportPointer={false} />
      {teleport && <ThumbstickTeleport />}
      <XRSpace space="grip-space">
        <ControllerStub />
        {menuOpen && (
          <WheelMount side={side}>
            <GripPalette />
          </WheelMount>
        )}
      </XRSpace>
    </>
  );
}

/** Main hand: action wheel (A / X shows or hides it), ray, grab, turn (Locomotion) and back to room. */
function MainHandController({ side, topButton, wheelButton }: { side: WheelSide; topButton: string; wheelButton: string }) {
  // B (right) / Y (left): always back to the room
  usePressEdge(topButton, goBackToRoom);
  // A (right) / X (left): show or hide this hand's action wheel
  usePressEdge(wheelButton, () => {
    const s = useXrUiStore.getState();
    s.setActionWheelOpen(!s.actionWheelOpen);
  });
  const sectionInHand = useXrUiStore((s) => s.section === 'hand');
  const wheelOpen = useXrUiStore((s) => s.actionWheelOpen);
  return (
    <>
      <DefaultXRController model={false} teleportPointer={false} />
      <XRSpace space="grip-space">
        <ControllerStub />
        {sectionInHand && <SectionHandleAnchor />}
        {wheelOpen && (
          <WheelMount side={side}>
            <ActionWheel name="xr-action-wheel" />
          </WheelMount>
        )}
      </XRSpace>
    </>
  );
}

export function LeftController() {
  const leftHanded = useXrSettings((s) => s.handedness === 'left');
  const m = mainHandMapping(true);
  return leftHanded ? <MainHandController side="left" topButton={m.top} wheelButton={m.wheel} /> : <OffHandController side="left" menuButton={offHandMenuButton(false)} />;
}

export function RightController() {
  const leftHanded = useXrSettings((s) => s.handedness === 'left');
  const m = mainHandMapping(false);
  return leftHanded ? <OffHandController side="right" menuButton={offHandMenuButton(true)} /> : <MainHandController side="right" topButton={m.top} wheelButton={m.wheel} />;
}
