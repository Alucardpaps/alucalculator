'use client';

/**
 * AeGiS Mini, 3D (docs/assets/aegis/aegis_chibi_master_concept.png + aegis_bipedal_turnaround.png).
 *
 * Procedural chibi wolf-fox robot, 420 mm tall in the concept, modelled at unit height (1 ≈ 420 mm):
 *   big round brushed-aluminium head (≈ 40 % of the height), amber optical eyes in dark rims,
 *   light muzzle with black nose and a smile, pointed ears with dark sensor grilles, amber ear
 *   pods, collar ring, chest plate with an amber core, dark waist band, segmented arms and legs
 *   with dark joints, paw feet with dark pads, a segmented tail that curls up to a light tip.
 * Faces +z. Two forms: bipedal (assistant) and quadruped (walking companion).
 *
 * One model, used by the home page stage (AegisMini3DStage) and the 3D studio (AegisRoamingActor).
 * Geometry and materials are built once per mount and disposed on unmount; animation only writes
 * transforms through the rig (AGENTS.md §4: no allocations in the frame loop).
 */

import React, { useEffect, useMemo } from 'react';
import * as THREE from 'three';
import type { LocomotionForm, MascotActivity } from '@/store/aegisMascotStore';

export interface MiniRig {
  body: THREE.Group | null;
  head: THREE.Group | null;
  earL: THREE.Group | null;
  earR: THREE.Group | null;
  eyes: (THREE.Group | null)[];
  mouth: THREE.Mesh | null;
  armL: THREE.Group | null;
  armR: THREE.Group | null;
  foreL: THREE.Group | null;
  foreR: THREE.Group | null;
  legs: (THREE.Group | null)[];
  shins: (THREE.Group | null)[];
  ankles: (THREE.Group | null)[];
  neck: THREE.Group | null;
  tail: (THREE.Group | null)[];
  core: THREE.Mesh | null;
  /** jet flames (scaled 0 when off) */
  jets: (THREE.Group | null)[];
}

export const newRig = (): MiniRig => ({
  body: null, head: null, earL: null, earR: null, eyes: [], mouth: null,
  armL: null, armR: null, foreL: null, foreR: null, legs: [], shins: [], ankles: [], neck: null, tail: [], core: null, jets: [],
});

export interface MiniMotion {
  form: LocomotionForm;
  activity: MascotActivity;
  /** walking in place (legs swing); the caller moves the root */
  walking: boolean;
  /** greet: right arm waves */
  waving: boolean;
  /** -1…1 gaze target (x right, y up) or null */
  look: { x: number; y: number } | null;
  /** jet thrusters firing (0…1): climbing onto / hopping down from objects */
  jet?: number;
}

const TAIL_SEGS = 7;
const lerp = THREE.MathUtils.lerp;

/** Write the pose for time t into the rig (no allocations). */
export function animateMini(r: MiniRig, t: number, m: MiniMotion) {
  const biped = m.form === 'bipedal';
  const walking = m.walking;
  const k = 0.18; // smoothing towards the target pose

  // breathing + hop on success
  if (r.body) {
    r.body.scale.y = 1 + Math.sin(t * 2.1) * 0.012;
    const hop = m.activity === 'success' ? Math.abs(Math.sin(t * 6)) * 0.05 : 0;
    const bob = walking ? Math.abs(Math.sin(t * 8)) * 0.015 : 0;
    r.body.position.y = lerp(r.body.position.y, hop + bob, 0.35);
  }

  // head: gaze, thinking tilt, listening lean
  if (r.head) {
    const lx = m.look ? m.look.x : Math.sin(t * 0.37) * 0.25;
    const ly = m.look ? m.look.y : Math.sin(t * 0.23) * 0.08;
    const tilt = m.activity === 'thinking' ? 0.22 : m.activity === 'listening' ? -0.14 : Math.sin(t * 0.8) * 0.03;
    r.head.rotation.y = lerp(r.head.rotation.y, lx * 0.55, k);
    r.head.rotation.x = lerp(r.head.rotation.x, -ly * 0.3 + (m.activity === 'listening' ? 0.08 : 0), k);
    r.head.rotation.z = lerp(r.head.rotation.z, tilt, k);
  }

  // blink every ~3.6 s (double blink now and then)
  const ph = t % 3.6;
  const blink = ph < 0.11 || (t % 10.8 > 7.2 && ph > 0.22 && ph < 0.32);
  for (const e of r.eyes) if (e) e.scale.y = lerp(e.scale.y, blink ? 0.12 : 1, 0.6);

  // ears: alert, flattened on a warning, twitch now and then
  const twitch = t % 5.3 < 0.28 ? Math.sin(t * 40) * 0.12 : 0;
  const back = m.activity === 'warning' ? 0.55 : m.activity === 'listening' ? -0.2 : 0;
  if (r.earL) { r.earL.rotation.x = lerp(r.earL.rotation.x, back, k); r.earL.rotation.z = 0.32 + twitch; }
  if (r.earR) { r.earR.rotation.x = lerp(r.earR.rotation.x, back, k); r.earR.rotation.z = -0.32; }

  // mouth talks
  if (r.mouth) r.mouth.scale.y = m.activity === 'speaking' ? 1 + Math.abs(Math.sin(t * 13)) * 1.8 : lerp(r.mouth.scale.y, 1, 0.3);

  // amber core pulses (faster while thinking)
  if (r.core) {
    const mat = r.core.material as THREE.MeshStandardMaterial;
    mat.emissiveIntensity = 0.6 + Math.sin(t * (m.activity === 'thinking' ? 7 : 2.4)) * 0.35;
  }

  // jet flames flicker with thrust
  const thrust = m.jet ?? 0;
  r.jets.forEach((g, i) => {
    if (!g) return;
    const f = thrust > 0.02 ? thrust * (0.85 + Math.sin(t * 47 + i * 2.1) * 0.15) : 0;
    g.scale.set(f > 0 ? 0.7 + f * 0.3 : 0.0001, f > 0 ? f : 0.0001, f > 0 ? 0.7 + f * 0.3 : 0.0001);
    g.visible = f > 0;
  });
  // legs tuck in while flying
  if (thrust > 0.3) for (const g of r.shins) if (g) g.rotation.x = lerp(g.rotation.x, 0.5, 0.3);

  // tail wag: travelling wave along the chain
  const amp = walking || m.activity === 'success' ? 0.32 : m.activity === 'warning' ? 0.05 : 0.16;
  const sp = walking || m.activity === 'success' ? 9 : 3.2;
  r.tail.forEach((g, i) => { if (g) g.rotation.z = Math.sin(t * sp - i * 0.7) * amp * (0.5 + i * 0.12); });

  // legs + arms
  const s = walking ? Math.sin(t * 8) : 0;
  r.ankles.forEach((g) => { if (g && biped) g.rotation.x = 0; });
  if (biped) {
    r.legs.forEach((g, i) => { if (g) g.rotation.x = lerp(g.rotation.x, (i ? -s : s) * 0.55, 0.4); });
    r.shins.forEach((g, i) => { if (g) g.rotation.x = lerp(g.rotation.x, Math.max(0, i ? s : -s) * 0.7, 0.4); });
    // arms: swing / wave / chin / cheer
    let lx = -s * 0.4, lz = -0.12, rx = s * 0.4, rz = 0.12, fl = -0.25, fr = -0.25, frz = 0;
    if (m.activity === 'thinking') { rx = -1.15; rz = 0.35; fr = -1.9; }
    if (m.activity === 'success') { lz = -2.5; rz = 2.5; fl = 0; fr = 0; lx = 0; rx = 0; }
    if (m.activity === 'speaking') { lx = -0.55 + Math.sin(t * 3) * 0.15; fl = -0.9; }
    if (m.waving) { rz = 2.55; rx = 0; fr = 0; frz = Math.sin(t * 11) * 0.55; }
    if (r.armL) { r.armL.rotation.x = lerp(r.armL.rotation.x, lx, k); r.armL.rotation.z = lerp(r.armL.rotation.z, lz, k); }
    if (r.armR) { r.armR.rotation.x = lerp(r.armR.rotation.x, rx, k); r.armR.rotation.z = lerp(r.armR.rotation.z, rz, k); }
    if (r.foreL) r.foreL.rotation.x = lerp(r.foreL.rotation.x, fl, k);
    if (r.foreR) { r.foreR.rotation.x = lerp(r.foreR.rotation.x, fr, k); r.foreR.rotation.z = lerp(r.foreR.rotation.z, frz, 0.35); }
  } else {
    // diagonal pairs move together (trot)
    r.legs.forEach((g, i) => { if (g) g.rotation.x = lerp(g.rotation.x, (i === 0 || i === 3 ? s : -s) * 0.5, 0.4); });
    // front knees bend backwards, hind hocks forwards (dog leg)
    r.shins.forEach((g, i) => { if (g) g.rotation.x = lerp(g.rotation.x, (i < 2 ? 1 : -1) * Math.max(0, i === 0 || i === 3 ? -s : s) * 0.65, 0.4); });
    r.ankles.forEach((g, i) => { if (g) g.rotation.x = lerp(g.rotation.x, (i < 2 ? -1 : 1) * Math.max(0, i === 0 || i === 3 ? -s : s) * 0.45, 0.4); });
    // sit back a little when listening / thinking, nod while walking
    if (r.neck) r.neck.rotation.x = lerp(r.neck.rotation.x, walking ? Math.sin(t * 16) * 0.04 : m.activity === 'thinking' ? 0.12 : 0, k);
  }
}

function useMiniAssets() {
  const geo = useMemo(() => {
    const cap = (r: number, l: number) => new THREE.CapsuleGeometry(r, l, 6, 16);
    return {
      skull: new THREE.SphereGeometry(0.2, 48, 36),
      muzzle: new THREE.SphereGeometry(0.085, 32, 24),
      nose: new THREE.SphereGeometry(0.024, 20, 14),
      mouth: new THREE.TorusGeometry(0.028, 0.006, 8, 24, Math.PI),
      earOut: new THREE.ConeGeometry(0.1, 0.18, 4, 1),
      earIn: new THREE.ConeGeometry(0.07, 0.13, 4, 1),
      grille: new THREE.BoxGeometry(0.05, 0.006, 0.01),
      rim: new THREE.CylinderGeometry(0.06, 0.06, 0.026, 40),
      iris: new THREE.SphereGeometry(0.053, 32, 20),
      pupil: new THREE.SphereGeometry(0.026, 20, 14),
      spec: new THREE.SphereGeometry(0.012, 12, 8),
      pod: new THREE.CylinderGeometry(0.05, 0.05, 0.04, 32),
      podLens: new THREE.CylinderGeometry(0.033, 0.033, 0.046, 32),
      rivet: new THREE.SphereGeometry(0.008, 8, 6),
      collar: new THREE.CylinderGeometry(0.072, 0.08, 0.05, 32),
      collarRing: new THREE.TorusGeometry(0.08, 0.011, 10, 40),
      chest: new THREE.SphereGeometry(0.13, 40, 30),
      plate: new THREE.SphereGeometry(0.085, 32, 20),
      core: new THREE.CylinderGeometry(0.019, 0.019, 0.012, 24),
      waist: new THREE.CylinderGeometry(0.094, 0.098, 0.045, 32),
      pelvis: new THREE.SphereGeometry(0.105, 32, 20),
      shoulder: new THREE.SphereGeometry(0.048, 24, 16),
      upper: cap(0.028, 0.06),
      joint: new THREE.SphereGeometry(0.031, 20, 14),
      fore: cap(0.031, 0.05),
      hand: new THREE.SphereGeometry(0.036, 20, 14),
      thigh: cap(0.043, 0.04),
      knee: new THREE.SphereGeometry(0.04, 20, 14),
      shin: cap(0.041, 0.035),
      foot: new THREE.SphereGeometry(0.055, 24, 16),
      pad: new THREE.SphereGeometry(0.05, 20, 10),
      hip: new THREE.CylinderGeometry(0.05, 0.05, 0.05, 28),
      drum: new THREE.CylinderGeometry(0.075, 0.075, 0.2, 32),
      drumCap: new THREE.CylinderGeometry(0.06, 0.06, 0.212, 32),
      ankle: new THREE.SphereGeometry(0.03, 16, 12),
      toe: new THREE.SphereGeometry(0.019, 14, 10),
      armour: new THREE.SphereGeometry(0.12, 36, 24, 0, Math.PI * 2, 0, Math.PI * 0.42),
      tailSeg: new THREE.CylinderGeometry(0.05, 0.042, 0.058, 24),
      tailRing: new THREE.CylinderGeometry(0.038, 0.038, 0.016, 20),
      tailTip: new THREE.ConeGeometry(0.058, 0.13, 24),
      shadow: new THREE.CircleGeometry(0.3, 40),
      nozzle: new THREE.CylinderGeometry(0.03, 0.042, 0.07, 24, 1, true),
      nozzleBody: new THREE.CylinderGeometry(0.036, 0.036, 0.06, 24),
      flame: new THREE.ConeGeometry(0.034, 0.16, 20, 1, true),
      flameCore: new THREE.ConeGeometry(0.018, 0.1, 16, 1, true),
    };
  }, []);
  const mat = useMemo(() => ({
    shell: new THREE.MeshStandardMaterial({ color: 0xc8cdd4, metalness: 0.82, roughness: 0.3 }),
    light: new THREE.MeshStandardMaterial({ color: 0xe9ecf0, metalness: 0.45, roughness: 0.32 }),
    dark: new THREE.MeshStandardMaterial({ color: 0x2a3038, metalness: 0.55, roughness: 0.48 }),
    joint: new THREE.MeshStandardMaterial({ color: 0x5b636d, metalness: 0.85, roughness: 0.35 }),
    amber: new THREE.MeshStandardMaterial({ color: 0xf0a531, emissive: 0xc0700c, emissiveIntensity: 0.7, metalness: 0.3, roughness: 0.25 }),
    iris: new THREE.MeshStandardMaterial({ color: 0xd9962a, emissive: 0x8f560a, emissiveIntensity: 0.55, metalness: 0.15, roughness: 0.12 }),
    pupil: new THREE.MeshStandardMaterial({ color: 0x0b0d10, metalness: 0.2, roughness: 0.08 }),
    spec: new THREE.MeshBasicMaterial({ color: 0xffffff }),
    nose: new THREE.MeshStandardMaterial({ color: 0x15181c, metalness: 0.3, roughness: 0.18 }),
    core: new THREE.MeshStandardMaterial({ color: 0xf6b544, emissive: 0xe08a12, emissiveIntensity: 0.8, roughness: 0.2 }),
    shadow: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.28, depthWrite: false }),
    flame: new THREE.MeshBasicMaterial({ color: 0x5fd4ff, transparent: true, opacity: 0.75, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
    flameCore: new THREE.MeshBasicMaterial({ color: 0xfff1c9, transparent: true, opacity: 0.95, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }),
  }), []);
  useEffect(() => () => {
    Object.values(geo).forEach((g) => g.dispose());
    Object.values(mat).forEach((m) => m.dispose());
  }, [geo, mat]);
  return { geo, mat };
}

type Assets = ReturnType<typeof useMiniAssets>;

function Head({ a, rig }: { a: Assets; rig: React.MutableRefObject<MiniRig> }) {
  const { geo, mat } = a;
  return (
    <group ref={(g) => { rig.current.head = g; }}>
      {/* skull: slightly wider than tall */}
      <mesh geometry={geo.skull} material={mat.shell} scale={[1.08, 0.95, 0.95]} castShadow />
      {/* rivets on the forehead */}
      {[-1, 1].map((s) => <mesh key={s} geometry={geo.rivet} material={mat.joint} position={[0.045 * s, 0.135, 0.125]} />)}
      {/* ears with dark grille inside */}
      {[-1, 1].map((s) => (
        <group key={s} position={[0.12 * s, 0.15, -0.01]} ref={(g) => { if (s < 0) rig.current.earL = g; else rig.current.earR = g; }} rotation={[0, 0, -0.32 * s]}>
          <mesh geometry={geo.earOut} material={mat.shell} position={[0, 0.08, 0]} rotation={[0, Math.PI / 4, 0]} scale={[1.15, 1, 0.5]} castShadow />
          <mesh geometry={geo.earIn} material={mat.dark} position={[0, 0.07, 0.024]} rotation={[0, Math.PI / 4, 0]} scale={[1.15, 1, 0.3]} />
          {[0, 1, 2].map((i) => <mesh key={i} geometry={geo.grille} material={mat.joint} position={[0, 0.045 + i * 0.022, 0.034]} scale={[1 - i * 0.25, 1, 1]} />)}
        </group>
      ))}
      {/* amber ear sensor pods on the sides */}
      {[-1, 1].map((s) => (
        <group key={s} position={[0.212 * s, -0.025, 0]} rotation={[0, 0, Math.PI / 2]}>
          <mesh geometry={geo.pod} material={mat.dark} />
          <mesh geometry={geo.podLens} material={mat.amber} />
        </group>
      ))}
      {/* eyes: dark rim, amber iris, pupil, two highlights */}
      {[-1, 1].map((s, i) => (
        <group key={s} position={[0.076 * s, 0.01, 0.172]} rotation={[0, 0.24 * s, 0]}>
          <group ref={(g) => { rig.current.eyes[i] = g; }}>
            <mesh geometry={geo.rim} material={mat.dark} rotation={[Math.PI / 2, 0, 0]} />
            <mesh geometry={geo.iris} material={mat.iris} position={[0, 0, 0.012]} scale={[1, 1, 0.45]} />
            <mesh geometry={geo.pupil} material={mat.pupil} position={[0, -0.003, 0.03]} scale={[1, 1.05, 0.4]} />
            <mesh geometry={geo.spec} material={mat.spec} position={[-0.019, 0.021, 0.037]} />
            <mesh geometry={geo.spec} material={mat.spec} position={[0.017, -0.019, 0.036]} scale={0.5} />
          </group>
        </group>
      ))}
      {/* muzzle, nose, smile */}
      <mesh geometry={geo.muzzle} material={mat.light} position={[0, -0.08, 0.15]} scale={[1.2, 0.8, 1.0]} />
      <mesh geometry={geo.nose} material={mat.nose} position={[0, -0.05, 0.235]} scale={[1.5, 1, 1.1]} />
      <mesh ref={(m) => { rig.current.mouth = m; }} geometry={geo.mouth} material={mat.dark} position={[0, -0.097, 0.226]} rotation={[-0.3, 0, Math.PI]} scale={[1.1, 1, 1]} />
    </group>
  );
}

function Arm({ a, side, rig }: { a: Assets; side: -1 | 1; rig: React.MutableRefObject<MiniRig> }) {
  const { geo, mat } = a;
  return (
    <group position={[0.152 * side, 0.465, 0]} ref={(g) => { if (side < 0) rig.current.armL = g; else rig.current.armR = g; }}>
      <mesh geometry={geo.shoulder} material={mat.shell} castShadow />
      <mesh geometry={geo.upper} material={mat.shell} position={[0, -0.065, 0]} castShadow />
      <group position={[0, -0.118, 0]} ref={(g) => { if (side < 0) rig.current.foreL = g; else rig.current.foreR = g; }}>
        <mesh geometry={geo.joint} material={mat.dark} />
        <mesh geometry={geo.fore} material={mat.shell} position={[0, -0.052, 0]} castShadow />
        <mesh geometry={geo.hand} material={mat.light} position={[0, -0.105, 0.006]} scale={[1, 0.9, 0.8]} />
      </group>
    </group>
  );
}

function Leg({ a, pos, i, rig, scale = 1 }: { a: Assets; pos: [number, number, number]; i: number; rig: React.MutableRefObject<MiniRig>; scale?: number }) {
  const { geo, mat } = a;
  // hip drum → thigh → knee → shin → ankle → paw with three toe pads
  return (
    <group position={pos} scale={scale} ref={(g) => { rig.current.legs[i] = g; }}>
      <mesh geometry={geo.hip} material={mat.joint} rotation={[0, 0, Math.PI / 2]} />
      <mesh geometry={geo.thigh} material={mat.shell} position={[0, -0.045, 0]} castShadow />
      <group position={[0, -0.1, 0]} ref={(g) => { rig.current.shins[i] = g; }}>
        <mesh geometry={geo.knee} material={mat.joint} />
        <mesh geometry={geo.shin} material={mat.shell} position={[0, -0.045, 0]} castShadow />
        <group position={[0, -0.09, 0]} ref={(g) => { rig.current.ankles[i] = g; }}>
          <mesh geometry={geo.ankle} material={mat.dark} />
          <mesh geometry={geo.foot} material={mat.shell} position={[0, -0.024, 0.024]} scale={[1, 0.55, 1.35]} castShadow />
          <mesh geometry={geo.pad} material={mat.dark} position={[0, -0.043, 0.024]} scale={[0.95, 0.2, 1.25]} />
          {[-1, 0, 1].map((t) => <mesh key={t} geometry={geo.toe} material={mat.light} position={[0.026 * t, -0.03, 0.085 - Math.abs(t) * 0.01]} scale={[1, 0.8, 1.1]} />)}
        </group>
      </group>
    </group>
  );
}

function Tail({ a, rig, pos, rot }: { a: Assets; rig: React.MutableRefObject<MiniRig>; pos: [number, number, number]; rot: number }) {
  const { geo, mat } = a;
  // nested chain: each segment hangs off the end of the previous one and curls up a little
  const seg = (i: number): React.ReactNode => {
    // thick at the root, thinner towards the light tip (like the concept's bushy fox tail, inverted taper)
    const sc = 1.05 - i * 0.05;
    if (i === TAIL_SEGS) {
      return <mesh geometry={geo.tailTip} material={mat.light} position={[0, 0.06, 0]} castShadow />;
    }
    return (
      <group position={[0, 0, 0]} rotation={[i === 0 ? rot : 0.24, 0, 0]} ref={(g) => { rig.current.tail[i] = g; }}>
        <mesh geometry={geo.tailRing} material={mat.dark} scale={sc} />
        <mesh geometry={geo.tailSeg} material={mat.shell} position={[0, 0.032 * sc, 0]} scale={sc} castShadow />
        <group position={[0, 0.05 * sc, 0]}>{seg(i + 1)}</group>
      </group>
    );
  };
  return <group position={pos}>{seg(0)}</group>;
}

/** The AeGiS Mini figure (unit height, feet on y = 0, facing +z). */
export function AegisMiniModel({ form, rig, shadow = true }: { form: LocomotionForm; rig: React.MutableRefObject<MiniRig>; shadow?: boolean }) {
  const a = useMiniAssets();
  const { geo, mat } = a;
  const biped = form === 'bipedal';
  // refs from the other form must not linger
  rig.current.legs.length = 0; rig.current.shins.length = 0; rig.current.ankles.length = 0; rig.current.tail.length = 0; rig.current.jets.length = 0; rig.current.neck = null;
  if (!biped) { rig.current.armL = rig.current.armR = rig.current.foreL = rig.current.foreR = null; }
  return (
    <group>
      {shadow && <mesh geometry={geo.shadow} material={mat.shadow} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.002, 0]} scale={biped ? [0.85, 0.7, 1] : [0.9, 1.2, 1]} />}
      <group ref={(g) => { rig.current.body = g; }}>
        {biped ? (
          <>
            <group position={[0, 0.72, 0.005]}><Head a={a} rig={rig} /></group>
            <mesh geometry={geo.collar} material={mat.dark} position={[0, 0.515, 0]} />
            <mesh geometry={geo.collarRing} material={mat.shell} position={[0, 0.5, 0]} rotation={[Math.PI / 2, 0, 0]} />
            <mesh geometry={geo.chest} material={mat.shell} position={[0, 0.41, 0]} scale={[1.05, 1.1, 0.85]} castShadow />
            <mesh geometry={geo.plate} material={mat.light} position={[0, 0.43, 0.075]} scale={[1.1, 1.0, 0.4]} />
            <mesh ref={(m) => { rig.current.core = m; }} geometry={geo.core} material={mat.core} position={[0, 0.425, 0.111]} rotation={[Math.PI / 2, 0, 0]} />
            <mesh geometry={geo.waist} material={mat.dark} position={[0, 0.315, 0]} />
            <mesh geometry={geo.pelvis} material={mat.shell} position={[0, 0.27, 0]} scale={[1.05, 0.65, 0.85]} castShadow />
            <Arm a={a} side={-1} rig={rig} />
            <Arm a={a} side={1} rig={rig} />
            <Leg a={a} pos={[-0.065, 0.245, 0]} i={0} rig={rig} />
            <Leg a={a} pos={[0.065, 0.245, 0]} i={1} rig={rig} />
            <Tail a={a} rig={rig} pos={[0, 0.27, -0.085]} rot={-1.75} />
          </>
        ) : (
          <>
            {/* neck joint carries the head (nods while trotting) */}
            <group position={[0, 0.4, 0.17]} ref={(g) => { rig.current.neck = g; }}>
              <mesh geometry={geo.collar} material={mat.dark} rotation={[0.75, 0, 0]} />
              <mesh geometry={geo.collarRing} material={mat.shell} position={[0, 0.01, 0.01]} rotation={[Math.PI / 2 + 0.75, 0, 0]} />
              <group position={[0, 0.16, 0.06]} scale={0.95}><Head a={a} rig={rig} /></group>
            </group>
            {/* torso: chest + rear shell, dark joint drums at the shoulders and hips, back armour */}
            <mesh geometry={geo.chest} material={mat.shell} position={[0, 0.31, 0.07]} scale={[0.95, 0.9, 0.95]} castShadow />
            <mesh geometry={geo.chest} material={mat.shell} position={[0, 0.3, -0.1]} scale={[0.9, 0.82, 0.9]} castShadow />
            <mesh geometry={geo.waist} material={mat.dark} position={[0, 0.305, -0.015]} rotation={[Math.PI / 2, 0, 0]} scale={[0.92, 1.2, 0.85]} />
            <mesh geometry={geo.armour} material={mat.light} position={[0, 0.33, -0.015]} scale={[0.9, 0.9, 1.45]} castShadow />
            <mesh geometry={geo.plate} material={mat.light} position={[0, 0.3, 0.165]} scale={[0.95, 0.85, 0.35]} />
            <mesh ref={(m) => { rig.current.core = m; }} geometry={geo.core} material={mat.core} position={[0, 0.3, 0.196]} rotation={[Math.PI / 2, 0, 0]} />
            {[0.1, -0.13].map((z) => (
              <group key={z} position={[0, 0.235, z]} rotation={[0, 0, Math.PI / 2]}>
                <mesh geometry={geo.drum} material={mat.dark} />
                <mesh geometry={geo.drumCap} material={mat.amber} scale={[0.35, 1, 0.35]} />
              </group>
            ))}
            {([[-0.1, 0.235, 0.1], [0.1, 0.235, 0.1], [-0.1, 0.235, -0.13], [0.1, 0.235, -0.13]] as [number, number, number][]).map((p, i) => (
              <Leg key={i} a={a} pos={p} i={i} rig={rig} scale={0.92} />
            ))}
            <Tail a={a} rig={rig} pos={[0, 0.34, -0.2]} rot={-1.2} />
            {/* jet thrusters on the flanks: for hopping onto parts in the 3D studio */}
            {[-1, 1].map((sx, i) => (
              <group key={sx} position={[0.125 * sx, 0.3, -0.06]} rotation={[0, 0, 0.18 * sx]}>
                <mesh geometry={geo.nozzleBody} material={mat.joint} position={[0, 0.03, 0]} />
                <mesh geometry={geo.nozzle} material={mat.dark} position={[0, -0.02, 0]} />
                <group position={[0, -0.06, 0]} ref={(g) => { rig.current.jets[i] = g; }} visible={false}>
                  <mesh geometry={geo.flame} material={mat.flame} position={[0, -0.08, 0]} rotation={[Math.PI, 0, 0]} />
                  <mesh geometry={geo.flameCore} material={mat.flameCore} position={[0, -0.05, 0]} rotation={[Math.PI, 0, 0]} />
                </group>
              </group>
            ))}
          </>
        )}
      </group>
    </group>
  );
}
