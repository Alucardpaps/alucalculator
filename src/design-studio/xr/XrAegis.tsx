'use client';

/**
 * AeGiS Mini in VR / MR: a real-size companion (≈ 35 cm tall) on the floor beside the user.
 * It keeps a spot about a metre ahead and half a metre to the right of the head, trots over
 * when the user walks or turns, and faces the user when standing. Selecting it with a
 * controller ray or a pinch opens the voice chat (the 2D bubble shows on the desktop mirror; in
 * the headset AeGiS turns to the user and plays the listening pose).
 *
 * Quest budget: the procedural model (no GLB, no textures), one rig update per frame,
 * no raycasts and no shadows.
 */

import { useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useAegisMascotStore } from '@/store/aegisMascotStore';
import { AegisMiniModel, animateMini, newRig, type MiniRig } from '@/components/aegis/AegisMini3D';

const _head = new THREE.Vector3();
const _fwd = new THREE.Vector3();
const _goal = new THREE.Vector3();

/** model units → metres (the quadruped is ≈ 0.6 units tall at scale 1) */
const SCALE = 0.6;

export function XrAegis({ floorY = 0 }: { floorY?: number }) {
  const enabled = useAegisMascotStore((s) => s.isRoamingEnabled && s.interactionMode !== 'hidden');
  const activity = useAegisMascotStore((s) => s.activity);
  const talking = useAegisMascotStore((s) => s.interactionMode === 'voice_chat');
  const root = useRef<THREE.Group>(null);
  const rig = useRef<MiniRig>(newRig());
  const st = useRef({ init: false, spot: new THREE.Vector3() });

  useFrame((state, dt) => {
    const g = root.current;
    if (!g) return;
    const cam = state.camera;
    cam.getWorldPosition(_head);
    cam.getWorldDirection(_fwd).setY(0);
    if (_fwd.lengthSq() < 1e-6) _fwd.set(0, 0, -1);
    _fwd.normalize();
    // spot: 1.1 m ahead, 0.55 m to the right of the user's view, on the floor
    _goal.copy(_head).addScaledVector(_fwd, 1.1).add(new THREE.Vector3(-_fwd.z, 0, _fwd.x).multiplyScalar(0.55)).setY(floorY);
    const s = st.current;
    if (!s.init) { s.spot.copy(_goal); g.position.copy(_goal); s.init = true; }
    // re-pick the spot only when the user has moved away from it (no jitter while standing)
    if (s.spot.distanceTo(_goal) > 0.45) s.spot.copy(_goal);
    const toSpot = s.spot.clone().sub(g.position).setY(0);
    const far = toSpot.length();
    const walking = !talking && far > 0.06;
    if (walking) {
      const step = Math.min(far, dt * 0.9); // ≈ 0.9 m/s trot
      g.position.addScaledVector(toSpot.normalize(), step);
      g.rotation.y = THREE.MathUtils.lerp(g.rotation.y, Math.atan2(toSpot.x, toSpot.z), 0.12);
    } else {
      const yaw = Math.atan2(_head.x - g.position.x, _head.z - g.position.z);
      g.rotation.y = THREE.MathUtils.lerp(g.rotation.y, yaw, 0.08);
    }
    g.position.y = floorY;
    animateMini(rig.current, state.clock.elapsedTime, {
      form: 'quadruped',
      activity: talking ? 'listening' : activity === 'walking' ? 'idle' : activity,
      walking,
      waving: false,
      look: walking ? null : { x: 0, y: 0.6 },
    });
  });

  if (!enabled) return null;
  return (
    <group ref={root} name="aegis-mini" scale={SCALE}>
      <group
        onClick={(e) => {
          e.stopPropagation();
          const m = useAegisMascotStore.getState();
          if (m.interactionMode === 'voice_chat') m.closeVoiceBubble();
          else m.openVoiceBubble();
        }}
      >
        <AegisMiniModel form="quadruped" rig={rig} />
      </group>
    </group>
  );
}

export default XrAegis;
