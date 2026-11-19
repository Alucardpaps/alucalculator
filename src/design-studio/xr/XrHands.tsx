'use client';

/**
 * Hand tracking (Quest 3 without controllers). @react-three/xr switches between controller and hand
 * implementations live when the user puts the controllers down / picks them up.
 *
 * Each hand uses the library's default hand pointers (no 3D hand model: those are fetched from a CDN):
 *  - touch (poke) with the index tip on palettes, panels, steppers and the drafting board,
 *  - pinch at a distance = select along the hand ray (same events as a controller trigger),
 *  - pinch close to a part (grab pointer) = grab, move and rotate it.
 * Joints are drawn as small instanced spheres (one draw call per hand).
 * The left (off) hand carries the palette on its palm, shown while the palm faces the user.
 * TwoHandZoom: both hands pinching (or both grips held) in tabletop mode zooms the tabletop VIEW.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { createPortal, useFrame, useThree } from '@react-three/fiber';
import { DefaultXRHand, XRSpace, useXR, useXRInputSourceStateContext } from '@react-three/xr';
import { useXrScene } from './xrContext';
import { useXrUiStore } from './xrUiStore';
import { XrPalette, PaletteStatus, usePaletteModel } from './XrPalette';
import { useXrSettings } from './xrSettingsStore';
import { SectionHandleAnchor } from './xrSection';
import { QuickDock } from './XrDock';
import { nextPinch, twoHandZoom } from './xrStations';

const JOINTS: XRHandJoint[] = [
  'wrist', 'thumb-metacarpal', 'thumb-phalanx-proximal', 'thumb-phalanx-distal', 'thumb-tip',
  'index-finger-metacarpal', 'index-finger-phalanx-proximal', 'index-finger-phalanx-intermediate', 'index-finger-phalanx-distal', 'index-finger-tip',
  'middle-finger-metacarpal', 'middle-finger-phalanx-proximal', 'middle-finger-phalanx-intermediate', 'middle-finger-phalanx-distal', 'middle-finger-tip',
  'ring-finger-metacarpal', 'ring-finger-phalanx-proximal', 'ring-finger-phalanx-intermediate', 'ring-finger-phalanx-distal', 'ring-finger-tip',
  'pinky-finger-metacarpal', 'pinky-finger-phalanx-proximal', 'pinky-finger-phalanx-intermediate', 'pinky-finger-phalanx-distal', 'pinky-finger-tip',
];
const noRaycast = () => null;

/**
 * 25 joint spheres from XRFrame.getJointPose (reference space). Portaled into the XROrigin: the hand
 * implementation itself is rendered inside the hand's own space, where reference-space poses would be
 * applied twice.
 */
function HandJoints() {
  const state = useXRInputSourceStateContext('hand');
  const refSpace = useXR((s) => s.originReferenceSpace);
  const origin = useXR((s) => s.origin);
  const mesh = useMemo(() => {
    const m = new THREE.InstancedMesh(new THREE.SphereGeometry(1, 10, 8), new THREE.MeshStandardMaterial({ color: '#9aa4b2', roughness: 0.6 }), JOINTS.length);
    m.frustumCulled = false;
    m.raycast = noRaycast as never;
    return m;
  }, []);
  const tmp = useMemo(() => ({ m: new THREE.Matrix4(), s: new THREE.Matrix4() }), []);
  useFrame((_s, _d, frame: XRFrame | undefined) => {
    const hand = state.inputSource.hand;
    if (!frame || !refSpace || !hand) return;
    for (let i = 0; i < JOINTS.length; i++) {
      const space = hand.get(JOINTS[i]);
      const pose = space ? frame.getJointPose?.(space, refSpace) : undefined;
      if (pose) {
        const r = Math.max(0.004, (pose.radius ?? 0.008) * 0.9);
        tmp.m.fromArray(pose.transform.matrix).multiply(tmp.s.makeScale(r, r, r));
      } else tmp.m.makeScale(0, 0, 0);
      mesh.setMatrixAt(i, tmp.m);
    }
    mesh.instanceMatrix.needsUpdate = true;
  });
  useEffect(() => () => {
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }, [mesh]);
  return origin ? createPortal(<primitive object={mesh} />, origin) : null;
}

/** Palette on the off-hand palm, shown while the palm faces the head (hysteresis against flicker). */
function PalmPalette() {
  const model = usePaletteModel();
  const uiScale = useXrSettings((s) => s.uiScale);
  const camera = useThree((s) => s.camera);
  const wrist = useRef<THREE.Object3D>(null);
  const [show, setShow] = useState(false);
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), n: new THREE.Vector3(), h: new THREE.Vector3() }), []);
  useFrame(() => {
    const w = wrist.current;
    if (!w) return;
    w.getWorldPosition(tmp.p);
    w.getWorldQuaternion(tmp.q);
    tmp.n.set(0, -1, 0).applyQuaternion(tmp.q); // WebXR: −Y of the wrist points out of the palm
    camera.getWorldPosition(tmp.h);
    const dot = tmp.n.dot(tmp.h.sub(tmp.p).normalize());
    if (!show && dot > 0.5) setShow(true);
    else if (show && dot < 0.25) setShow(false);
  });
  return (
    <XRSpace space="wrist" ref={wrist}>
      {show && (
        // palette plane facing out of the palm, centred over the palm
        <group position={[0, -0.06, -0.07]} rotation={[Math.PI / 2, 0, 0]} scale={uiScale}>
          <XrPalette model={model} radiusM={0.11} name="xr-palm-palette" />
          <PaletteStatus position={[0, 0.15, 0]} crumbs={model.crumbs} />
        </group>
      )}
    </XRSpace>
  );
}

// the palm palette sits on the OFF hand (handedness setting); WebXR wrist −Y is the palm normal on both hands
/** Main hand under hand tracking: carries the section blade (wrist −Z points toward the fingers). */
function MainHandExtras() {
  const sectionInHand = useXrUiStore((s) => s.section === 'hand');
  return sectionInHand ? (
    <XRSpace space="wrist">
      <SectionHandleAnchor />
    </XRSpace>
  ) : null;
}

/** Off hand: palette on the palm, quick dock on the back of the wrist (+Y of the wrist joint). */
function OffHandExtras() {
  return (
    <>
      <PalmPalette />
      <XRSpace space="wrist">
        <QuickDock position={[0, 0.035, 0.05]} rotation={[-Math.PI / 2, 0, 0]} />
      </XRSpace>
    </>
  );
}

export function LeftHand() {
  const offHand = useXrSettings((s) => s.handedness === 'right');
  return (
    <>
      <DefaultXRHand model={false} />
      <HandJoints />
      {offHand ? <OffHandExtras /> : <MainHandExtras />}
    </>
  );
}

export function RightHand() {
  const offHand = useXrSettings((s) => s.handedness === 'left');
  return (
    <>
      <DefaultXRHand model={false} />
      <HandJoints />
      {offHand ? <OffHandExtras /> : <MainHandExtras />}
    </>
  );
}

/**
 * Two-hand pinch (hands) or both grips (controllers) while nothing is held: zooms the tabletop view.
 * Pinch is filtered with hysteresis (closes < 1.8 cm, opens > 3.5 cm thumb–index distance).
 */
export function TwoHandZoom() {
  const { store } = useXrScene();
  const refSpace = useXR((s) => s.originReferenceSpace);
  const pinch = useRef<{ left: boolean; right: boolean }>({ left: false, right: false });
  const active = useRef<{ dist0: number; zoom0: number } | null>(null);
  const a = useMemo(() => new THREE.Vector3(), []);
  const b = useMemo(() => new THREE.Vector3(), []);
  const pointOf = (src: XRInputSource, frame: XRFrame, out: THREE.Vector3, side: 'left' | 'right'): boolean => {
    if (!refSpace) return false;
    if (src.hand) {
      const t = src.hand.get('thumb-tip');
      const i = src.hand.get('index-finger-tip');
      const pt = t ? frame.getJointPose?.(t, refSpace) : undefined;
      const pi = i ? frame.getJointPose?.(i, refSpace) : undefined;
      if (!pt || !pi) return false;
      const d = Math.hypot(pt.transform.position.x - pi.transform.position.x, pt.transform.position.y - pi.transform.position.y, pt.transform.position.z - pi.transform.position.z);
      pinch.current[side] = nextPinch(pinch.current[side], d);
      out.set((pt.transform.position.x + pi.transform.position.x) / 2, (pt.transform.position.y + pi.transform.position.y) / 2, (pt.transform.position.z + pi.transform.position.z) / 2);
      return pinch.current[side];
    }
    const squeeze = src.gamepad?.buttons?.[1];
    const pose = src.gripSpace ? frame.getPose(src.gripSpace, refSpace) : undefined;
    if (!pose) return false;
    out.set(pose.transform.position.x, pose.transform.position.y, pose.transform.position.z);
    return !!squeeze?.pressed;
  };
  useFrame((_s, _d, frame: XRFrame | undefined) => {
    const session = store.getState().session;
    const ui = useXrUiStore.getState();
    if (!frame || !session || ui.mode !== 'studio' || ui.scaleMode !== 'table') {
      active.current = null;
      return;
    }
    let left: XRInputSource | undefined;
    let right: XRInputSource | undefined;
    for (const s of session.inputSources) {
      if (s.handedness === 'left') left = s;
      else if (s.handedness === 'right') right = s;
    }
    const both = !!left && !!right && pointOf(left, frame, a, 'left') && pointOf(right, frame, b, 'right') && !ui.grabbing;
    if (!both) {
      active.current = null;
      return;
    }
    const dist = a.distanceTo(b);
    if (!active.current) {
      active.current = { dist0: dist, zoom0: ui.tableZoom };
      return;
    }
    const z = twoHandZoom(active.current.dist0, dist, active.current.zoom0);
    if (Math.abs(z - ui.tableZoom) / ui.tableZoom > 0.01) ui.setTableZoom(z);
  });
  return null;
}
