'use client';

/**
 * Controller implementations for the XR store. Controller / hand 3D models are disabled (they are
 * fetched from a CDN); a small local stub shows where the controller is. Gamepad layouts come from
 * the local /xr-profiles/ copy.
 *
 * Left:  holds the palette · grip + thumbstick = point at a palette sector, release grip = pick it ·
 *        thumbstick forward (grip released) = teleport arc, release to jump · Y = show / hide palette.
 * Right: thumbstick left / right = 30° snap turn (SnapTurn in XrScene) · B = undo · ray + trigger
 *        to select / grab, grip to grab parts within reach.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { createPortal, useFrame, useThree } from '@react-three/fiber';
import { DefaultXRController, XRSpace, useXRInputSourceStateContext } from '@react-three/xr';
import { useDesignStore } from '@/design-studio/designStore';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { XrPalette, PaletteStatus, usePaletteModel, selectPaletteIndex } from './XrPalette';
import { stickSector } from './xrStations';

const noRaycast = () => null;

function ControllerStub() {
  return (
    <mesh position={[0, -0.01, 0.04]} raycast={noRaycast}>
      <boxGeometry args={[0.03, 0.03, 0.11]} />
      <meshStandardMaterial color="#2a323d" roughness={0.6} metalness={0.2} />
    </mesh>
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
  return (
    // above the controller, tilted toward the face
    <group position={[0, 0.07, -0.03]} rotation={[-0.75, 0, 0]}>
      <XrPalette model={model} highlight={highlight} radiusM={0.11} name="xr-grip-palette" />
      <PaletteStatus position={[0, 0.15, 0]} />
    </group>
  );
}

export function LeftController() {
  const menuOpen = useXrUiStore((s) => s.menuOpen);
  usePressEdge('y-button', () => {
    const s = useXrUiStore.getState();
    s.setMenuOpen(!s.menuOpen);
  });
  return (
    <>
      <DefaultXRController model={false} teleportPointer={false} />
      <ThumbstickTeleport />
      <XRSpace space="grip-space">
        <ControllerStub />
        {menuOpen && <GripPalette />}
      </XRSpace>
    </>
  );
}

export function RightController() {
  usePressEdge('b-button', () => useDesignStore.getState().undo());
  return (
    <>
      <DefaultXRController model={false} teleportPointer={false} />
      <XRSpace space="grip-space">
        <ControllerStub />
      </XRSpace>
    </>
  );
}
