'use client';

/**
 * Hand-held section plane (palette → Tools → Section). While "hand-held" the plane follows the main
 * hand like a blade: it passes through a point 12 cm ahead of the grip, its normal is the hand's
 * sideways (+X) axis, so turning the wrist turns the cut. "Fixed" freezes it where it is. The cut is
 * view only: three.js local clipping on the VR part materials; documents are not touched.
 */

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useXrUiStore } from './xrUiStore';

/** One shared plane, passed to every part material while the section is on (stable array identity). */
export const SECTION_PLANE = new THREE.Plane(new THREE.Vector3(1, 0, 0), 0);
export const SECTION_PLANES = [SECTION_PLANE];

/** The main hand's anchor object (registered by SectionHandleAnchor while the section is hand-held). */
const handle: { obj: THREE.Object3D | null } = { obj: null };

const noRaycast = () => null;
const PLANE_FRONT = new THREE.Vector3(0, 0, 1);

/** Put inside the main hand's grip space (controller) or wrist space (hand tracking). */
export function SectionHandleAnchor() {
  const ref = useRef<THREE.Group>(null);
  useEffect(() => {
    const g = ref.current;
    handle.obj = g;
    return () => {
      if (handle.obj === g) handle.obj = null;
    };
  }, []);
  return <group ref={ref} name="xr-section-anchor" position={[0, 0, -0.12]} />;
}

/** Updates the shared clipping plane from the hand and draws a translucent blade where it cuts. */
export function SectionPlane() {
  const mode = useXrUiStore((s) => s.section);
  const gl = useThree((s) => s.gl);
  const visual = useRef<THREE.Mesh>(null);
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), n: new THREE.Vector3() }), []);

  useEffect(() => {
    gl.localClippingEnabled = mode !== 'off';
    return () => {
      gl.localClippingEnabled = false;
    };
  }, [gl, mode]);

  useFrame(() => {
    const v = visual.current;
    if (!v || mode !== 'hand' || !handle.obj) return;
    handle.obj.getWorldPosition(tmp.p);
    handle.obj.getWorldQuaternion(tmp.q);
    // three.js keeps the side the normal points to: geometry on the hand's left (−X) stays, the right side is cut away
    tmp.n.set(-1, 0, 0).applyQuaternion(tmp.q).normalize();
    SECTION_PLANE.setFromNormalAndCoplanarPoint(tmp.n, tmp.p);
    v.position.copy(tmp.p);
    // plane geometry faces +Z: rotate +Z onto the normal
    v.quaternion.setFromUnitVectors(PLANE_FRONT, tmp.n);
  });

  if (mode === 'off') return null;
  return (
    <mesh ref={visual} name="xr-section-plane" raycast={noRaycast} renderOrder={5}>
      <planeGeometry args={[0.5, 0.5]} />
      <meshBasicMaterial color="#22d3ee" transparent opacity={mode === 'hand' ? 0.14 : 0.07} side={THREE.DoubleSide} depthWrite={false} />
    </mesh>
  );
}
