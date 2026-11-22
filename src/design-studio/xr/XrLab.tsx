'use client';

/**
 * "Engineering lab" look for the VR hub, within the Quest budget: no post-processing. Glow is faked
 * with unlit / additive materials and textures generated in code; every effect here is one draw call.
 * - labFloorMaterial: dark polished floor, soft "reflection" gradient, anti-aliased glowing grid and
 *   a slow pulse ring from the holo-table (shader, animated by one uniform).
 * (The 3D work table — formerly a holo-table with hologram shader and HUD rings — is XrWorkbench.)
 * - Wall screens with real data live in XrLabWall.tsx.
 * - AmbientParticles: a few hundred drifting motes (GPU-animated points).
 * - EntryFade: the room fades in from black when VR starts, with a soft synthesized chime.
 * Colours are three.js material colours (design-system exception for 3D materials).
 */

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { sampleFloor, type RoomLayout } from './xrMedia';

const noRaycast = () => null;

/** Shared clock uniform for every lab shader (advanced once per frame by LabClock). */
const TIME = { value: 0 };

export function LabClock() {
  useFrame((_, dt) => {
    TIME.value += Math.min(dt, 0.1);
  });
  return null;
}

// ─── floor ───────────────────────────────────────────────────────────────────

export function makeLabFloorMaterial(center: { x: number; z: number }): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    uniforms: { uTime: TIME, uCenter: { value: new THREE.Vector2(center.x, center.z) } },
    vertexShader: /* glsl */ `
      varying vec3 vWorld;
      void main() {
        vec4 w = modelMatrix * vec4(position, 1.0);
        vWorld = w.xyz;
        gl_Position = projectionMatrix * viewMatrix * w;
      }`,
    fragmentShader: /* glsl */ `
      uniform float uTime;
      uniform vec2 uCenter;
      varying vec3 vWorld;
      float gridLine(vec2 p, float spacing, float width) {
        vec2 g = abs(fract(p / spacing - 0.5) - 0.5) / fwidth(p / spacing);
        return 1.0 - clamp(min(g.x, g.y) / width, 0.0, 1.0);
      }
      void main() {
        vec2 p = vWorld.xz;
        float d = length(p - uCenter);
        // polished dark base with a soft light pool (fake reflection of the ceiling light)
        vec3 col = mix(vec3(0.075, 0.095, 0.12), vec3(0.03, 0.038, 0.05), smoothstep(0.0, 12.0, d));
        col += vec3(0.02, 0.05, 0.065) * (1.0 - smoothstep(0.0, 2.5, d));
        // glowing grid: 1 m major, 0.25 m minor, fading with distance
        float fade = 1.0 - smoothstep(4.0, 14.0, d);
        float major = gridLine(p, 1.0, 1.2);
        float minor = gridLine(p, 0.25, 0.8) * 0.35;
        // slow pulse ring travelling outward from the holo-table
        float r = mod(uTime * 0.9, 12.0);
        float pulse = exp(-pow((d - r) * 3.0, 2.0)) * (1.0 - r / 12.0);
        vec3 glow = vec3(0.13, 0.83, 0.93);
        col += glow * (major * 0.22 + minor * 0.12) * fade * (0.75 + pulse * 2.0);
        col += glow * pulse * 0.05;
        gl_FragColor = vec4(col, 1.0);
        #include <colorspace_fragment>
      }`,
  });
}

// ─── particles ───────────────────────────────────────────────────────────────

export function AmbientParticles({ L, count = 320 }: { L: RoomLayout; count?: number }) {
  const points = useMemo(() => {
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const pos = new Float32Array(count * 3);
    const ph = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      // inside the floor plan only (the plan is not a box)
      const [px, pz] = sampleFloor(L, rnd);
      pos[i * 3] = px;
      pos[i * 3 + 1] = 0.2 + rnd() * (L.height - 0.4);
      pos[i * 3 + 2] = pz;
      ph[i] = rnd() * 6.283;
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    g.setAttribute('aPhase', new THREE.BufferAttribute(ph, 1));
    const m = new THREE.ShaderMaterial({
      uniforms: { uTime: TIME },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        uniform float uTime;
        attribute float aPhase;
        varying float vA;
        void main() {
          vec3 p = position;
          p.y += sin(uTime * 0.25 + aPhase) * 0.15;
          p.x += cos(uTime * 0.18 + aPhase * 1.7) * 0.1;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          gl_PointSize = 7.0 / max(0.5, -mv.z);
          vA = 0.35 + 0.35 * sin(uTime * 0.9 + aPhase * 3.0);
          gl_Position = projectionMatrix * mv;
        }`,
      fragmentShader: /* glsl */ `
        varying float vA;
        void main() {
          float d = length(gl_PointCoord - 0.5);
          gl_FragColor = vec4(0.45, 0.85, 1.0, vA * smoothstep(0.5, 0.0, d));
        }`,
    });
    const pts = new THREE.Points(g, m);
    pts.name = 'xr-particles';
    pts.frustumCulled = false;
    pts.raycast = noRaycast as never;
    return pts;
  }, [L, count]);
  useEffect(() => () => {
    points.geometry.dispose();
    (points.material as THREE.Material).dispose();
  }, [points]);
  return <primitive object={points} />;
}

// ─── entry fade + chime ──────────────────────────────────────────────────────

function chime() {
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    const t = ctx.currentTime;
    [523.25, 783.99, 1046.5].forEach((f, i) => {
      const o = ctx.createOscillator();
      const g = ctx.createGain();
      o.type = 'sine';
      o.frequency.value = f;
      g.gain.setValueAtTime(0, t + i * 0.09);
      g.gain.linearRampToValueAtTime(0.05, t + i * 0.09 + 0.03);
      g.gain.exponentialRampToValueAtTime(0.0001, t + i * 0.09 + 0.9);
      o.connect(g).connect(ctx.destination);
      o.start(t + i * 0.09);
      o.stop(t + i * 0.09 + 1);
    });
    setTimeout(() => void ctx.close().catch(() => undefined), 1500);
  } catch {
    /* audio optional */
  }
}

/** Black sphere around the head fading out over ~1.4 s when the room appears. */
export function EntryFade() {
  const camera = useThree((s) => s.camera);
  const mesh = useRef<THREE.Mesh>(null);
  const t = useRef(0);
  const mat = useMemo(() => new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 1, side: THREE.BackSide, depthTest: false, depthWrite: false }), []);
  const geo = useMemo(() => new THREE.SphereGeometry(0.5, 16, 12), []);
  useEffect(() => {
    chime();
    return () => {
      mat.dispose();
      geo.dispose();
    };
  }, [mat, geo]);
  const tmp = useMemo(() => new THREE.Vector3(), []);
  useFrame((_, dt) => {
    const m = mesh.current;
    if (!m || !m.visible) return;
    t.current += dt;
    mat.opacity = Math.max(0, 1 - t.current / 1.4);
    camera.getWorldPosition(tmp);
    m.position.copy(tmp);
    if (mat.opacity <= 0) m.visible = false;
  });
  return <mesh ref={mesh} geometry={geo} material={mat} renderOrder={20000} frustumCulled={false} raycast={noRaycast} name="xr-entry-fade" />;
}
