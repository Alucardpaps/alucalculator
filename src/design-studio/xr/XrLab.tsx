'use client';

/**
 * "Engineering lab" look for the VR hub, within the Quest budget: no post-processing. Glow is faked
 * with unlit / additive materials and textures generated in code; every effect here is one draw call.
 * - labFloorMaterial: dark polished floor, soft "reflection" gradient, anti-aliased glowing grid and
 *   a slow pulse ring from the holo-table (shader, animated by one uniform).
 * - holoMaterial: additive hologram with fresnel rim and moving scanlines.
 * - HoloRings: two rotating HUD rings (canvas texture) around the hologram.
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

// ─── hologram ────────────────────────────────────────────────────────────────

export const holoMaterial = new THREE.ShaderMaterial({
  uniforms: { uTime: TIME, uColor: { value: new THREE.Color('#38bdf8') } },
  transparent: true,
  depthWrite: false,
  blending: THREE.AdditiveBlending,
  side: THREE.DoubleSide,
  vertexShader: /* glsl */ `
    varying vec3 vNormalV;
    varying vec3 vViewDir;
    varying float vY;
    void main() {
      vec4 mv = modelViewMatrix * vec4(position, 1.0);
      vNormalV = normalize(normalMatrix * normal);
      vViewDir = normalize(-mv.xyz);
      vY = (modelMatrix * vec4(position, 1.0)).y;
      gl_Position = projectionMatrix * mv;
    }`,
  fragmentShader: /* glsl */ `
    uniform float uTime;
    uniform vec3 uColor;
    varying vec3 vNormalV;
    varying vec3 vViewDir;
    varying float vY;
    void main() {
      float fres = pow(1.0 - abs(dot(normalize(vNormalV), normalize(vViewDir))), 2.0);
      float scan = 0.55 + 0.45 * step(0.5, fract(vY * 90.0 - uTime * 1.5));
      float sweep = exp(-pow(fract(vY * 1.2 - uTime * 0.35) - 0.5, 2.0) * 120.0);
      float a = (0.08 + fres * 0.55) * scan + sweep * 0.25;
      gl_FragColor = vec4(uColor * (0.6 + fres + sweep), a);
    }`,
});

function makeRingTexture(): THREE.CanvasTexture {
  const S = 1024;
  const c = document.createElement('canvas');
  c.width = c.height = S;
  const g = c.getContext('2d');
  if (g) {
    const C = S / 2;
    g.strokeStyle = 'rgba(56,189,248,0.9)';
    g.lineWidth = 4;
    g.beginPath();
    g.arc(C, C, C - 8, 0, Math.PI * 2);
    g.stroke();
    g.lineWidth = 2;
    g.strokeStyle = 'rgba(56,189,248,0.45)';
    g.beginPath();
    g.arc(C, C, C - 60, 0, Math.PI * 2);
    g.stroke();
    for (let i = 0; i < 120; i++) {
      const a = (i / 120) * Math.PI * 2;
      const long = i % 10 === 0;
      const r0 = C - 12;
      const r1 = C - (long ? 48 : 26);
      g.strokeStyle = long ? 'rgba(186,230,253,0.95)' : 'rgba(56,189,248,0.6)';
      g.lineWidth = long ? 4 : 2;
      g.beginPath();
      g.moveTo(C + Math.cos(a) * r0, C + Math.sin(a) * r0);
      g.lineTo(C + Math.cos(a) * r1, C + Math.sin(a) * r1);
      g.stroke();
    }
    // three arc segments
    g.lineWidth = 10;
    g.strokeStyle = 'rgba(34,211,238,0.8)';
    for (let k = 0; k < 3; k++) {
      g.beginPath();
      g.arc(C, C, C - 90, (k * 2 * Math.PI) / 3, (k * 2 * Math.PI) / 3 + 0.9);
      g.stroke();
    }
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Two counter-rotating HUD rings around the hologram (one texture, two planes). */
export function HoloRings({ x, y, z, radius }: { x: number; y: number; z: number; radius: number }) {
  const tex = useMemo(() => makeRingTexture(), []);
  const geo = useMemo(() => new THREE.PlaneGeometry(1, 1), []);
  const mat = useMemo(
    () => new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide, toneMapped: false }),
    [tex],
  );
  useEffect(() => () => {
    tex.dispose();
    geo.dispose();
    mat.dispose();
  }, [tex, geo, mat]);
  const a = useRef<THREE.Mesh>(null);
  const b = useRef<THREE.Mesh>(null);
  useFrame((_, dt) => {
    if (a.current) a.current.rotation.z += dt * 0.15;
    if (b.current) b.current.rotation.z -= dt * 0.25;
  });
  return (
    <group position={[x, y, z]} name="xr-holo-rings">
      <mesh ref={a} geometry={geo} material={mat} rotation={[-Math.PI / 2, 0, 0]} scale={radius * 2.3} raycast={noRaycast} />
      <mesh ref={b} geometry={geo} material={mat} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.55, 0]} scale={radius * 1.6} raycast={noRaycast} />
    </group>
  );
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

// ─── holo-table surfaces ─────────────────────────────────────────────────────

function canvasTex(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d');
  if (g) draw(g);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Side of the table base: dark panels with glowing vertical slits and a lit band near the top. */
export function makeTableSideTexture(): THREE.CanvasTexture {
  const t = canvasTex(1024, 256, (g) => {
    g.fillStyle = '#10161d';
    g.fillRect(0, 0, 1024, 256);
    for (let i = 0; i < 24; i++) {
      const x = (i + 0.5) * (1024 / 24);
      const grad = g.createLinearGradient(0, 60, 0, 230);
      grad.addColorStop(0, 'rgba(34,211,238,0.95)');
      grad.addColorStop(1, 'rgba(34,211,238,0.05)');
      g.fillStyle = grad;
      g.fillRect(x - 3, 60, 6, 170);
    }
    g.fillStyle = 'rgba(56,189,248,0.9)';
    g.fillRect(0, 22, 1024, 8);
    g.fillStyle = 'rgba(56,189,248,0.35)';
    g.fillRect(0, 36, 1024, 3);
  });
  t.wrapS = THREE.RepeatWrapping;
  return t;
}

/** Emitter disc on the table top: radial grid, rings and a bright core. */
export function makeEmitterTexture(): THREE.CanvasTexture {
  return canvasTex(1024, 1024, (g) => {
    const C = 512;
    const bg = g.createRadialGradient(C, C, 0, C, C, C);
    bg.addColorStop(0, 'rgba(56,189,248,0.55)');
    bg.addColorStop(0.35, 'rgba(14,60,84,0.9)');
    bg.addColorStop(1, 'rgba(6,20,30,1)');
    g.fillStyle = bg;
    g.fillRect(0, 0, 1024, 1024);
    g.strokeStyle = 'rgba(125,211,252,0.55)';
    g.lineWidth = 2;
    for (let r = 80; r < C; r += 80) {
      g.beginPath();
      g.arc(C, C, r, 0, Math.PI * 2);
      g.stroke();
    }
    for (let i = 0; i < 36; i++) {
      const a = (i / 36) * Math.PI * 2;
      g.beginPath();
      g.moveTo(C + Math.cos(a) * 80, C + Math.sin(a) * 80);
      g.lineTo(C + Math.cos(a) * (C - 8), C + Math.sin(a) * (C - 8));
      g.stroke();
    }
    g.strokeStyle = 'rgba(34,211,238,1)';
    g.lineWidth = 10;
    g.beginPath();
    g.arc(C, C, C - 10, 0, Math.PI * 2);
    g.stroke();
  });
}

/** Alpha ramp for the light column: bright at the emitter, fading upward (no hard bands). */
export function makeColumnTexture(): THREE.CanvasTexture {
  return canvasTex(8, 256, (g) => {
    const grad = g.createLinearGradient(0, 256, 0, 0);
    grad.addColorStop(0, 'rgba(255,255,255,1)');
    grad.addColorStop(0.5, 'rgba(255,255,255,0.35)');
    grad.addColorStop(1, 'rgba(255,255,255,0)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 8, 256);
  });
}
