'use client';

/**
 * AeGiS Mini in the 3D workspace (docs/assets/aegis/PLAN.md §3.3.1, ui_3d_voice_bubble_concept.png).
 *
 * Walks a loop around the scene's footprint (outside the parts, so it never stands in a
 * model), sits when clicked and opens a speech bubble tied to its head: type or speak to the
 * one AeGiS conversation, the answer appears (and is read aloud unless muted).
 *
 * Model: public/models/aegis-mini.glb when present (clips idle_quad / walk_quad / idle_biped /
 * walk_biped / listening / speaking / thinking_calc / success_ack / alert_warn, cross-faded);
 * until then a procedural stand-in built from primitives. Geometry and materials are memoised;
 * the frame loop only moves transforms (AGENTS.md §4). Viewport units: 1 = 10 mm.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useFrame } from '@react-three/fiber';
import { Html } from '@react-three/drei';
import * as THREE from 'three';
import { useAegisMascotStore, type MascotActivity, type LocomotionForm } from '@/store/aegisMascotStore';
import { VoiceBubble } from './AegisVoiceBubble';
import { AegisMiniModel, animateMini, newRig, type MiniRig } from './AegisMini3D';

const GLB_URL = '/models/aegis-mini.glb';

/** Footprint loop around the parts (viewport units) and the mascot height for this scene. */
export function roamLoop(parts: { position: { x: number; z: number }; scale?: { x?: number; z?: number } }[]): { pts: THREE.Vector3[]; height: number } {
  if (!parts.length) {
    const r = 6;
    return { pts: [[-r, -r], [r, -r], [r, r], [-r, r]].map(([x, z]) => new THREE.Vector3(x, 0, z)), height: 2.4 };
  }
  let [x0, x1, z0, z1] = [Infinity, -Infinity, Infinity, -Infinity];
  for (const p of parts) {
    x0 = Math.min(x0, p.position.x / 10); x1 = Math.max(x1, p.position.x / 10);
    z0 = Math.min(z0, p.position.z / 10); z1 = Math.max(z1, p.position.z / 10);
  }
  const size = Math.max(x1 - x0, z1 - z0, 8);
  const height = Math.min(60, Math.max(2.4, size * 0.08));
  // positions are part origins: a generous margin keeps the walk clear of the part bodies
  const m = size * 0.25 + height * 2;
  const pts = [[x0 - m, z0 - m], [x1 + m, z0 - m], [x1 + m, z1 + m], [x0 - m, z1 + m]].map(([x, z]) => new THREE.Vector3(x, 0, z));
  return { pts, height };
}


/** GLB when the file exists (checked once), else null. Draco-compressed files need /draco/ decoders served locally. */
function useMiniGlb() {
  const [gltf, setGltf] = useState<{ scene: THREE.Group; animations: THREE.AnimationClip[] } | null>(null);
  useEffect(() => {
    let alive = true;
    (async () => {
      try {
        const head = await fetch(GLB_URL, { method: 'HEAD' });
        if (!head.ok || !alive) return;
        const { GLTFLoader } = await import('three/examples/jsm/loaders/GLTFLoader.js');
        const { DRACOLoader } = await import('three/examples/jsm/loaders/DRACOLoader.js');
        const loader = new GLTFLoader();
        const draco = new DRACOLoader();
        draco.setDecoderPath('/draco/');
        loader.setDRACOLoader(draco);
        const g = await loader.loadAsync(GLB_URL);
        if (alive) setGltf({ scene: g.scene, animations: g.animations });
      } catch {
        /* the procedural stand-in stays */
      }
    })();
    return () => { alive = false; };
  }, []);
  return gltf;
}

const CLIP: Record<MascotActivity, (f: LocomotionForm) => string> = {
  idle: (f) => (f === 'bipedal' ? 'idle_biped' : 'idle_quad'),
  walking: (f) => (f === 'bipedal' ? 'walk_biped' : 'walk_quad'),
  thinking: () => 'thinking_calc',
  listening: () => 'listening',
  speaking: () => 'speaking',
  success: () => 'success_ack',
  warning: () => 'alert_warn',
};

function GlbMini({ gltf, form, activity }: { gltf: { scene: THREE.Group; animations: THREE.AnimationClip[] }; form: LocomotionForm; activity: MascotActivity }) {
  const mixer = useMemo(() => new THREE.AnimationMixer(gltf.scene), [gltf]);
  const current = useRef<THREE.AnimationAction | null>(null);
  useEffect(() => {
    const name = CLIP[activity](form);
    const clip = gltf.animations.find((c) => c.name === name) ?? gltf.animations.find((c) => c.name === CLIP.idle(form));
    if (!clip) return;
    const next = mixer.clipAction(clip);
    next.reset().play();
    if (current.current && current.current !== next) current.current.crossFadeTo(next, 0.35, false);
    current.current = next;
  }, [activity, form, gltf, mixer]);
  useEffect(() => () => { mixer.stopAllAction(); }, [mixer]);
  useFrame((_, dt) => mixer.update(dt));
  return <primitive object={gltf.scene} />;
}

/**
 * Where AeGiS walks: a small loop around the point the camera orbits (OrbitControls target, else
 * where the view ray meets the ground), sized by the camera distance. So it stays on screen and
 * reachable in a 200 m plant as well as on a 20 mm bracket; when the view moves it trots over.
 */
const _dir = new THREE.Vector3();
const _ray = new THREE.Raycaster();
const _down = new THREE.Vector3(0, -1, 0);
const _from = new THREE.Vector3();

type Phase = 'roam' | 'up' | 'top' | 'down';

/** Is the object part of the model (not AeGiS itself, a gizmo, the grid or a hidden helper)? */
function isModelMesh(o: THREE.Object3D): boolean {
  if (!(o as THREE.Mesh).isMesh) return false;
  for (let p: THREE.Object3D | null = o; p; p = p.parent) {
    if (!p.visible || p.name === 'aegis-mini' || /TransformControls|Gizmo|grid/i.test(p.type + p.name)) return false;
  }
  return true;
}

/** Highest model surface under (x, z), or null. */
function topAt(scene: THREE.Object3D, x: number, z: number, above: number): THREE.Vector3 | null {
  _ray.set(_from.set(x, above, z), _down);
  _ray.far = above * 2;
  const hit = _ray.intersectObjects(scene.children, true).find((h) => isModelMesh(h.object));
  return hit ? hit.point.clone() : null;
}

const _box = new THREE.Box3();
const _c = new THREE.Vector3();
/** Top of the model part nearest to (x, z): its bounding-box centre, then a ray straight down onto it. */
function nearestTop(scene: THREE.Object3D, x: number, z: number, above: number): THREE.Vector3 | null {
  let best: THREE.Vector3 | null = null, bestD = Infinity;
  scene.traverse((o) => {
    if (!isModelMesh(o)) return;
    _box.setFromObject(o);
    if (_box.isEmpty()) return;
    _box.getCenter(_c);
    const d = (_c.x - x) ** 2 + (_c.z - z) ** 2;
    if (d < bestD) { bestD = d; best = _c.clone(); }
  });
  if (!best) return null;
  const b = best as THREE.Vector3;
  return topAt(scene, b.x, b.z, Math.max(above, b.y * 4));
}

const ease = (k: number) => (k < 0.5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2);
const _goal = new THREE.Vector3();
const _to = new THREE.Vector3();

export function AegisRoamingActor() {
  const enabled = useAegisMascotStore((s) => s.isRoamingEnabled && s.interactionMode !== 'hidden');
  const activity = useAegisMascotStore((s) => s.activity);
  const mode = useAegisMascotStore((s) => s.interactionMode);
  const root = useRef<THREE.Group>(null);
  const rig = useRef<MiniRig>(newRig());
  const nav = useRef({ angle: 0, center: new THREE.Vector3(), init: false, scale: 1 });
  // climbing: now and then AeGiS fires its jets, lands on top of the part nearest the view centre,
  // trots a little up there and hops back down (phase timer in seconds of the frame clock)
  const climb = useRef({ phase: 'roam' as Phase, t0: 0, next: 9, from: new THREE.Vector3(), to: new THREE.Vector3(), topR: 0, jet: 0 });
  const gltf = useMiniGlb();
  const talking = mode === 'voice_chat';

  useEffect(() => {
    const m = useAegisMascotStore.getState();
    if (!talking && m.activity === 'idle') m.setActivity('walking');
  }, [talking]);

  useFrame((state, dt) => {
    const g = root.current;
    if (!g) return;
    const n = nav.current;
    const time = state.clock.elapsedTime;
    const cam = state.camera;
    // view centre on the ground
    const controls = state.controls as unknown as { target?: THREE.Vector3 } | null;
    if (controls?.target) _goal.copy(controls.target).setY(0);
    else {
      cam.getWorldDirection(_dir);
      const tt = _dir.y < -1e-3 ? -cam.position.y / _dir.y : 20;
      _goal.copy(cam.position).addScaledVector(_dir, tt).setY(0);
    }
    const dist = Math.max(0.5, cam.position.distanceTo(_goal));
    // walk on the camera side of the model (never hidden behind it): shift the loop towards the
    // camera and a little to the lower right of the view
    _dir.set(cam.position.x - _goal.x, 0, cam.position.z - _goal.z);
    if (_dir.lengthSq() < 1e-6) _dir.set(0, 0, 1);
    _dir.normalize();
    _goal.addScaledVector(_dir, dist * 0.3).add(_to.set(_dir.z, 0, -_dir.x).multiplyScalar(-dist * 0.12));
    // constant on-screen size: ~7 % of the view distance tall
    const scale = dist * 0.06;
    n.scale = THREE.MathUtils.lerp(n.scale, scale, n.init ? 0.08 : 1);
    if (!n.init) { n.center.copy(_goal); n.init = true; }
    n.center.lerp(_goal, Math.min(1, dt * 2.5));
    const radius = dist * 0.09;
    const c = climb.current;
    let moving = !talking && activity === 'walking';
    const prevX = g.position.x, prevZ = g.position.z;
    let jetTarget = 0;
    // ── climb state machine ──
    if (c.phase === 'roam' && moving && time > c.next) {
      // the model's top under the view centre (the controls target), if it is clearly above the floor
      const top = nearestTop(state.scene, g.position.x, g.position.z, Math.max(50, dist * 3));
      if (top && top.y > n.scale * 0.6 && top.y < dist) {
        c.phase = 'up'; c.t0 = time; c.from.copy(g.position); c.to.copy(top);
        // room to trot on top: every point of a small ring must be at about the same height
        const r = n.scale * 0.7;
        const flat = [0, 1, 2, 3, 4, 5].every((i) => {
          const a = (i / 6) * Math.PI * 2;
          const h = topAt(state.scene, top.x + Math.cos(a) * r, top.z + Math.sin(a) * r, Math.max(50, dist * 3));
          return !!h && Math.abs(h.y - top.y) < n.scale * 0.15;
        });
        c.topR = flat ? r : 0;
      } else c.next = time + 6;
    }
    if (c.phase === 'up' || c.phase === 'down') {
      const dur = c.phase === 'up' ? 1.7 : 1.3;
      const k = Math.min(1, (time - c.t0) / dur);
      const e = ease(k);
      // ballistic-looking arc: lift above the higher end, thrust strongest on take-off
      const peak = Math.max(c.from.y, c.to.y) + n.scale * 1.2;
      g.position.set(
        THREE.MathUtils.lerp(c.from.x, c.to.x, e),
        THREE.MathUtils.lerp(c.from.y, c.to.y, e) + Math.sin(Math.PI * k) * (peak - Math.max(c.from.y, c.to.y) + Math.abs(c.to.y - c.from.y) * 0.25),
        THREE.MathUtils.lerp(c.from.z, c.to.z, e),
      );
      jetTarget = c.phase === 'up' ? (k < 0.85 ? 1 : 0.3) : (k < 0.25 ? 0.7 : k > 0.75 ? 0.9 : 0.2);
      moving = false;
      if (k >= 1) {
        if (c.phase === 'up') { c.phase = 'top'; c.t0 = time; }
        else { c.phase = 'roam'; c.next = time + 14 + Math.random() * 12; }
      }
    } else if (c.phase === 'top') {
      // a few seconds up there: a small trot ring if the top is flat, else a look around
      if (moving && c.topR > 0) {
        const a = (time - c.t0) * 0.9;
        _to.set(c.to.x + Math.cos(a) * c.topR - c.topR, c.to.y, c.to.z + Math.sin(a) * c.topR);
        g.position.lerp(_to, Math.min(1, dt * 6));
      } else {
        g.position.lerp(c.to, Math.min(1, dt * 6));
        moving = false;
      }
      if (!talking && time - c.t0 > 6) {
        c.phase = 'down'; c.t0 = time; c.from.copy(g.position);
        c.to.set(Math.cos(n.angle) * radius, 0, Math.sin(n.angle) * radius).add(n.center);
      }
    } else {
      if (moving) n.angle += (dt * n.scale * 0.9) / radius;
      // walking point on the small loop
      _to.set(Math.cos(n.angle) * radius, 0, Math.sin(n.angle) * radius).add(n.center);
      g.position.lerp(_to, Math.min(1, dt * 6));
    }
    c.jet = THREE.MathUtils.lerp(c.jet, jetTarget, Math.min(1, dt * 10));
    g.scale.setScalar(n.scale);
    const vx = g.position.x - prevX, vz = g.position.z - prevZ;
    if (talking) {
      const yaw = Math.atan2(cam.position.x - g.position.x, cam.position.z - g.position.z);
      g.rotation.y = THREE.MathUtils.lerp(g.rotation.y, yaw, 0.1);
    } else if (vx * vx + vz * vz > 1e-8) {
      g.rotation.y = THREE.MathUtils.lerp(g.rotation.y, Math.atan2(vx, vz), 0.15);
    }
    animateMini(rig.current, time, { form: 'quadruped', activity, walking: moving, waving: false, look: talking ? { x: 0, y: 0.3 } : null, jet: c.jet });
  });

  if (!enabled) return null;
  return (
    <group ref={root} name="aegis-mini">
      <group onClick={(e) => { e.stopPropagation(); useAegisMascotStore.getState().openVoiceBubble(); }}>
        {gltf ? <GlbMini gltf={gltf} form="quadruped" activity={activity} /> : <AegisMiniModel form="quadruped" rig={rig} />}
      </group>
      {talking && (
        <Html position={[0, 1.1, 0]} center zIndexRange={[50, 0]}>
          <VoiceBubble />
        </Html>
      )}
    </group>
  );
}

export default AegisRoamingActor;
