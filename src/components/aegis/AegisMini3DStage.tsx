'use client';

/**
 * Small 3D stage for AeGiS Mini (home page hero and other 2D pages). Loaded with
 * dynamic(..., { ssr: false }) so Three.js never reaches the first paint (AGENTS.md §4).
 * Lighting: RoomEnvironment (procedural, no HDR download — CSP safe) + key/rim lights.
 * The figure follows the pointer with its head, trots in place on hover, and renders only
 * while on screen.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame, useThree } from '@react-three/fiber';
import * as THREE from 'three';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { MascotActivity } from '@/store/aegisMascotStore';
import { AegisMiniModel, animateMini, newRig } from './AegisMini3D';

function Env() {
  const { gl, scene } = useThree();
  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const env = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = env;
    return () => { scene.environment = null; env.dispose(); pmrem.dispose(); };
  }, [gl, scene]);
  return null;
}

function Figure({ activity, walking, waving, pointer }: { activity: MascotActivity; walking: boolean; waving: boolean; pointer: React.MutableRefObject<{ x: number; y: number } | null> }) {
  const rig = useRef(newRig());
  const turn = useRef<THREE.Group>(null);
  useFrame((state) => {
    const t = state.clock.elapsedTime;
    const p = pointer.current;
    animateMini(rig.current, t, { form: 'quadruped', activity, walking, waving, look: p });
    // the body turns a little towards the pointer, three-quarter view at rest (like the concept sheet)
    if (turn.current) turn.current.rotation.y = THREE.MathUtils.lerp(turn.current.rotation.y, 0.55 + (p ? p.x * 0.45 : Math.sin(t * 0.3) * 0.12), 0.05);
  });
  return (
    <group ref={turn}>
      <AegisMiniModel form="quadruped" rig={rig} />
    </group>
  );
}

/**
 * Machined display pedestal in the same scene as the figure, so the base and AeGiS share one
 * camera, light and perspective (the old SVG base was a flat drawing under a 3D figure).
 * Geometry memoised once; the emitter ring breathes via its material only.
 */
function Pedestal() {
  const ring = useRef<THREE.MeshStandardMaterial>(null);
  const a = useMemo(() => ({
    cap: new THREE.CylinderGeometry(0.4, 0.42, 0.04, 72),
    well: new THREE.CylinderGeometry(0.3, 0.3, 0.012, 64),
    lens: new THREE.CircleGeometry(0.11, 48),
    emit: new THREE.TorusGeometry(0.3, 0.008, 8, 96),
    body: new THREE.CylinderGeometry(0.43, 0.48, 0.13, 72),
    band: new THREE.TorusGeometry(0.455, 0.01, 8, 96),
    plinth: new THREE.CylinderGeometry(0.53, 0.56, 0.05, 72),
    vent: new THREE.BoxGeometry(0.05, 0.016, 0.01),
    floor: new THREE.CircleGeometry(0.85, 48),
    metal: new THREE.MeshStandardMaterial({ color: 0x8f98a3, metalness: 0.85, roughness: 0.32 }),
    metalDark: new THREE.MeshStandardMaterial({ color: 0x3a4048, metalness: 0.8, roughness: 0.45 }),
    lensMat: new THREE.MeshBasicMaterial({ color: 0xbff0ff, transparent: true, opacity: 0.55 }),
    floorMat: new THREE.MeshBasicMaterial({ color: 0x000000, transparent: true, opacity: 0.22, depthWrite: false }),
  }), []);
  useEffect(() => () => { for (const v of Object.values(a)) (v as { dispose?: () => void }).dispose?.(); }, [a]);
  useFrame((st) => { if (ring.current) ring.current.emissiveIntensity = 1.6 + Math.sin(st.clock.elapsedTime * 1.3) * 0.6; });
  const vents = useMemo(() => Array.from({ length: 16 }, (_, i) => (i / 16) * Math.PI * 2), []);
  return (
    <group position={[0, -0.002, 0]}>
      <mesh geometry={a.cap} material={a.metal} position={[0, -0.02, 0]} />
      <mesh geometry={a.well} material={a.metalDark} position={[0, 0.0, 0]} />
      <mesh geometry={a.lens} material={a.lensMat} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.007, 0]} />
      <mesh geometry={a.emit} rotation={[Math.PI / 2, 0, 0]} position={[0, 0.004, 0]}>
        <meshStandardMaterial ref={ring} color={0x2fc7ff} emissive={0x2fc7ff} emissiveIntensity={1.6} />
      </mesh>
      <mesh geometry={a.body} material={a.metalDark} position={[0, -0.105, 0]} />
      <mesh geometry={a.band} material={a.metal} rotation={[Math.PI / 2, 0, 0]} position={[0, -0.075, 0]} />
      {vents.map((ang) => (
        <mesh key={ang} geometry={a.vent} material={a.metal} position={[Math.sin(ang) * 0.462, -0.12, Math.cos(ang) * 0.462]} rotation={[0, ang, 0]} />
      ))}
      <mesh geometry={a.plinth} material={a.metal} position={[0, -0.195, 0]} />
      <mesh geometry={a.floor} material={a.floorMat} rotation={[-Math.PI / 2, 0, 0]} position={[0, -0.221, 0]} />
    </group>
  );
}

export interface AegisMini3DStageProps {
  /** draw the 3D display pedestal under the figure (home page) */
  pedestal?: boolean;
  activity?: MascotActivity;
  walking?: boolean;
  waving?: boolean;
  /** CSS size of the square stage */
  size?: number | string;
  className?: string;
}

export function AegisMini3DStage({ activity = 'idle', walking = false, waving = false, size = 280, className = '', pedestal = false }: AegisMini3DStageProps) {
  const box = useRef<HTMLDivElement>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const [onScreen, setOnScreen] = useState(true);

  // gaze follows the pointer anywhere on the page (no React renders)
  useEffect(() => {
    const move = (e: PointerEvent) => {
      const r = box.current?.getBoundingClientRect();
      if (!r) return;
      const x = (e.clientX - (r.left + r.width / 2)) / (window.innerWidth / 2);
      const y = -(e.clientY - (r.top + r.height * 0.35)) / (window.innerHeight / 2);
      pointer.current = { x: Math.max(-1, Math.min(1, x)), y: Math.max(-1, Math.min(1, y)) };
    };
    const leave = () => { pointer.current = null; };
    window.addEventListener('pointermove', move, { passive: true });
    document.addEventListener('pointerleave', leave);
    return () => { window.removeEventListener('pointermove', move); document.removeEventListener('pointerleave', leave); };
  }, []);

  useEffect(() => {
    const el = box.current;
    if (!el || typeof IntersectionObserver === 'undefined') return;
    const io = new IntersectionObserver(([e]) => setOnScreen(e.isIntersecting));
    io.observe(el);
    return () => io.disconnect();
  }, []);

  // with the pedestal the camera pulls back and looks a little lower, so base and figure both fit
  const camera = useMemo(() => ({ position: (pedestal ? [0, 0.95, 2.75] : [0, 0.62, 2.25]) as [number, number, number], fov: 28, near: 0.05, far: 50 }), [pedestal]);
  const target = pedestal ? 0.2 : 0.36;
  return (
    <div ref={box} data-testid="aegis-mini-3d" className={className} style={typeof size === 'string' ? { width: size, aspectRatio: '1 / 1' } : { width: size, height: size }}>
      <Canvas
        dpr={[1, 2]}
        camera={camera}
        frameloop={onScreen ? 'always' : 'never'}
        gl={{ antialias: true, alpha: true, toneMapping: THREE.ACESFilmicToneMapping }}
        onCreated={({ camera: c }) => c.lookAt(0, target, 0)}
        aria-label="AeGiS Mini"
      >
        <Env />
        <hemisphereLight args={[0xdfe8ff, 0x1a1d22, 0.55]} />
        <directionalLight position={[1.6, 2.4, 2]} intensity={1.7} />
        {/* cyan rim from behind, amber kicker from below-left */}
        <directionalLight position={[-1.8, 1.2, -1.6]} intensity={1.1} color={0x7fd8ff} />
        <pointLight position={[-0.8, 0.2, 1]} intensity={0.5} color={0xffb347} distance={4} />
        {pedestal && <Pedestal />}
        <Figure activity={activity} walking={walking} waving={waving} pointer={pointer} />
      </Canvas>
    </div>
  );
}

export default AegisMini3DStage;
