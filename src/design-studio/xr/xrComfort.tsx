'use client';

/**
 * Comfort & render quality inside the session, driven by the persisted settings (xrSettingsStore):
 * - Locomotion: snap or smooth turning on the main hand's stick, optional smooth movement on the
 *   off hand's stick (teleport otherwise, see XrControllers); both turn about the HEAD.
 * - ComfortVignette: a dark peripheral fade while moving / turning / after a teleport.
 * - PostureHeight: seated mode lifts the user origin by the calibrated offset.
 * - QualityManager: fixed foveation and target refresh rate applied live; auto quality raises
 *   foveation when frames drop. MSAA and render scale are applied when a session starts (XrStudio).
 */

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { useXR, useXRControllerLocomotion } from '@react-three/xr';
import { useXrScene } from './xrContext';
import { useXrSettings } from './xrSettingsStore';
import { useXrUiStore } from './xrUiStore';
import { autoQualityStep, decayVignette, originHeight, pickRefreshRate } from './xrSettings';
import { t12 } from '@/locales/t12';

/** Shared, non-reactive comfort state (written in frame loops, so no store updates per frame). */
const vignette = { strength: 0 };
/** True while the off-hand grip is held (the stick then drives the palette, not movement). */
export const paletteGrip = { held: false };

/** Shows the vignette at `strength` (0…1); it fades out by itself. */
export function pulseVignette(strength: number) {
  vignette.strength = Math.max(vignette.strength, Math.min(1, strength));
}

const noRaycast = () => null;

/** Turns about the head; smooth movement on the off-hand stick when chosen. */
export function Locomotion() {
  const { originRef } = useXrScene();
  const camera = useThree((s) => s.camera);
  const turn = useXrSettings((s) => s.turn);
  const smoothMove = useXrSettings((s) => s.locomotion === 'smooth');
  const speed = useXrSettings((s) => s.moveSpeed);
  const offHand = useXrSettings((s) => (s.handedness === 'right' ? 'left' : 'right'));
  const head = useMemo(() => new THREE.Vector3(), []);
  useXRControllerLocomotion(
    (velocity, rotYRaw, delta) => {
      const o = originRef.current;
      if (!o) return;
      // the library's smooth-turn sign is opposite to its snap-turn sign: normalise (stick right = turn right)
      const rotY = turn === 0 ? -rotYRaw : rotYRaw;
      if (rotY) {
        camera.getWorldPosition(head);
        const dx = o.position.x - head.x;
        const dz = o.position.z - head.z;
        const c = Math.cos(rotY);
        const s = Math.sin(rotY);
        o.position.x = head.x + dx * c + dz * s;
        o.position.z = head.z - dx * s + dz * c;
        o.rotation.y += rotY;
        pulseVignette(turn === 0 ? 0.7 : 1);
      }
      // velocity is stale when translation is disabled; ignore it unless smooth movement is on
      if (smoothMove && !paletteGrip.held && typeof delta === 'number') {
        const h = Math.hypot(velocity.x, velocity.z);
        if (h > 1e-4) {
          // horizontal only, at full speed even when looking down
          const mag = Math.hypot(velocity.x, velocity.y, velocity.z);
          o.position.x += (velocity.x / h) * mag * delta;
          o.position.z += (velocity.z / h) * mag * delta;
          pulseVignette(0.8);
        }
      }
    },
    smoothMove ? { speed } : false,
    turn === 0 ? { type: 'smooth', speed: 1.6, deadZone: 0.3 } : { type: 'snap', degrees: turn, deadZone: 0.5 },
    offHand,
  );
  return null;
}

function makeVignetteTexture(): THREE.CanvasTexture {
  const c = document.createElement('canvas');
  c.width = c.height = 256;
  const g = c.getContext('2d');
  if (g) {
    const grad = g.createRadialGradient(128, 128, 40, 128, 128, 128);
    grad.addColorStop(0, 'rgba(0,0,0,0)');
    grad.addColorStop(0.55, 'rgba(0,0,0,0.35)');
    grad.addColorStop(1, 'rgba(0,0,0,1)');
    g.fillStyle = grad;
    g.fillRect(0, 0, 256, 256);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Peripheral darkening in front of the eyes; invisible (no draw call) when not moving. */
export function ComfortVignette() {
  const enabled = useXrSettings((s) => s.vignette);
  const camera = useThree((s) => s.camera);
  const scene = useThree((s) => s.scene);
  const mesh = useMemo(() => {
    const m = new THREE.Mesh(
      new THREE.PlaneGeometry(0.62, 0.62),
      new THREE.MeshBasicMaterial({ map: makeVignetteTexture(), transparent: true, depthTest: false, depthWrite: false, opacity: 0, toneMapped: false }),
    );
    m.name = 'xr-comfort-vignette';
    m.renderOrder = 10000;
    m.frustumCulled = false;
    m.visible = false;
    m.raycast = noRaycast as never;
    return m;
  }, []);
  useEffect(() => {
    scene.add(mesh);
    return () => {
      scene.remove(mesh);
      mesh.geometry.dispose();
      const mat = mesh.material as THREE.MeshBasicMaterial;
      mat.map?.dispose();
      mat.dispose();
    };
  }, [scene, mesh]);
  const tmp = useMemo(() => ({ p: new THREE.Vector3(), q: new THREE.Quaternion(), f: new THREE.Vector3() }), []);
  useFrame((_, dt) => {
    vignette.strength = enabled ? decayVignette(vignette.strength, dt) : 0;
    const s = vignette.strength;
    mesh.visible = s > 0.01;
    if (!mesh.visible) return;
    camera.getWorldPosition(tmp.p);
    camera.getWorldQuaternion(tmp.q);
    tmp.f.set(0, 0, -0.2).applyQuaternion(tmp.q);
    mesh.position.copy(tmp.p).add(tmp.f);
    mesh.quaternion.copy(tmp.q);
    (mesh.material as THREE.MeshBasicMaterial).opacity = Math.min(1, s) * 0.9;
  });
  return null;
}

/** Seated mode: origin height = calibrated offset (standing: 0). */
export function PostureHeight() {
  const { originRef } = useXrScene();
  const posture = useXrSettings((s) => s.posture);
  const offset = useXrSettings((s) => s.seatedOffsetM);
  useEffect(() => {
    const o = originRef.current;
    if (o) o.position.y = originHeight({ posture, seatedOffsetM: offset });
  }, [originRef, posture, offset]);
  return null;
}

/** Live foveation / refresh rate + auto quality. */
export function QualityManager() {
  const gl = useThree((s) => s.gl);
  const session = useXR((s) => s.session);
  const lang = useXrScene().language;
  const foveation = useXrSettings((s) => s.foveation);
  const refresh = useXrSettings((s) => s.refresh);
  const auto = useXrSettings((s) => s.autoQuality);
  const autoFov = useRef(0);
  const bad = useRef(0);

  const applyFoveation = () => {
    try {
      gl.xr.setFoveation(Math.max(foveation, autoFov.current));
    } catch {
      /* not supported by this layer type */
    }
  };

  useEffect(() => {
    autoFov.current = 0;
    bad.current = 0;
  }, [session]);

  useEffect(applyFoveation, [gl, foveation, session]);

  useEffect(() => {
    const s = session as (XRSession & { supportedFrameRates?: Float32Array; updateTargetFrameRate?: (r: number) => Promise<void> }) | null;
    if (!s?.supportedFrameRates || !s.updateTargetFrameRate) return;
    const r = pickRefreshRate(s.supportedFrameRates, refresh);
    if (r !== false) s.updateTargetFrameRate(r).catch(() => undefined);
  }, [session, refresh]);

  useEffect(() => {
    if (!auto) return;
    return useXrUiStore.subscribe((st, prev) => {
      if (st.stats === prev.stats || !session) return;
      const s = session as XRSession & { frameRate?: number };
      const target = s.frameRate ?? 72;
      bad.current = st.stats.fps < target * 0.85 ? bad.current + 1 : 0;
      const cur = Math.max(foveation, autoFov.current);
      // stats arrive every 0.5 s: 4 bad windows = 2 s of dropped frames
      const next = autoQualityStep(st.stats.fps, target, cur, bad.current, 4);
      if (next !== null && next !== cur) {
        autoFov.current = next;
        bad.current = 0;
        applyFoveation();
        useXrUiStore.getState().setNotice(t12(lang, 'Frame rate dropped: foveation raised to keep motion smooth.'));
      }
    });
  }, [auto, session, foveation, lang]); // eslint-disable-line react-hooks/exhaustive-deps

  return null;
}


