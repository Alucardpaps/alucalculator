'use client';
/**
 * Realistic preview for the interactive viewports (inside an R3F <Canvas>): procedural studio
 * environment reflections (PMREM), tone mapping + exposure, optional GTAO ambient occlusion through
 * an EffectComposer, and soft contact shadows under the parts. Everything is behind the quality
 * settings in realismStore; with `enabled` off nothing here mounts.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { ContactShadows } from '@react-three/drei';
import { EffectComposer } from 'three/examples/jsm/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/examples/jsm/postprocessing/RenderPass.js';
import { GTAOPass } from 'three/examples/jsm/postprocessing/GTAOPass.js';
import { OutputPass } from 'three/examples/jsm/postprocessing/OutputPass.js';
import { useRealism } from './realismStore';
import { getEnvironmentTexture } from '../render/studioEnvironment';
import { registerRenderSource, type RenderSourcePart } from '../render/renderSceneSource';
import type { ToneMappingId } from './qualityPresets';

const TONE: Record<ToneMappingId, THREE.ToneMapping> = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping };

/** Studio environment + tone mapping. Restores the renderer and scene on unmount. */
function RealismEnvironment() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const live = useRealism((s) => s.live);
  const env = useRealism((s) => s.render.environment);
  const rot = useRealism((s) => s.render.envRotation);

  useEffect(() => {
    const pmrem = new THREE.PMREMGenerator(gl);
    const rt = pmrem.fromEquirectangular(getEnvironmentTexture(env, 256));
    pmrem.dispose();
    const prev = scene.environment;
    scene.environment = rt.texture;
    return () => {
      if (scene.environment === rt.texture) scene.environment = prev;
      rt.dispose();
    };
  }, [gl, scene, env]);

  useEffect(() => {
    const prevEI = scene.environmentIntensity;
    scene.environmentIntensity = live.envIntensity;
    scene.environmentRotation.set(0, (rot * Math.PI) / 180, 0);
    return () => { scene.environmentIntensity = prevEI; scene.environmentRotation.set(0, 0, 0); };
  }, [scene, live.envIntensity, rot]);

  useEffect(() => {
    const prevTM = gl.toneMapping;
    gl.toneMapping = TONE[live.toneMapping];
    // tone mapping is part of every material's program key; make them recompile once
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material;
      if (Array.isArray(m)) m.forEach((x) => (x.needsUpdate = true));
      else if (m) m.needsUpdate = true;
    });
    return () => { gl.toneMapping = prevTM; };
  }, [gl, scene, live.toneMapping]);

  // exposure is a uniform: no program rebuild while the slider moves
  useEffect(() => {
    const prevEx = gl.toneMappingExposure;
    gl.toneMappingExposure = live.exposure;
    return () => { gl.toneMappingExposure = prevEx; };
  }, [gl, live.exposure]);

  return null;
}

/** GTAO ambient occlusion: takes over rendering (useFrame priority 1) while mounted. */
function AmbientOcclusion({ maxDpr }: { maxDpr: number }) {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  const camera = useThree((s) => s.camera);
  const size = useThree((s) => s.size);
  const composer = useMemo(() => {
    const dpr = Math.min(gl.getPixelRatio(), maxDpr);
    // stencil for the section-view caps, MSAA for clean edges
    const rt = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, stencilBuffer: true, depthBuffer: true, samples: 4 });
    const c = new EffectComposer(gl, rt);
    c.setPixelRatio(dpr);
    c.addPass(new RenderPass(scene, camera));
    const ao = new GTAOPass(scene, camera, 1, 1);
    ao.output = GTAOPass.OUTPUT.Default;
    ao.blendIntensity = 0.85;
    c.addPass(ao);
    c.addPass(new OutputPass());
    return c;
  }, [gl, scene, camera, maxDpr]);

  useEffect(() => { composer.setSize(size.width, size.height); }, [composer, size.width, size.height]);
  useEffect(() => () => { composer.renderTarget1.dispose(); composer.renderTarget2.dispose(); composer.passes.forEach((p) => p.dispose?.()); }, [composer]);
  useFrame(() => { composer.render(); }, 1);
  return null;
}

/** Contact shadow under the visible part meshes (re-baked when the scene bounds change). */
function GroundContact() {
  const scene = useThree((s) => s.scene);
  const [bounds, setBounds] = useState<{ y: number; x: number; z: number; r: number } | null>(null);
  const last = useRef('');
  const frame = useRef(0);
  useFrame(() => {
    // check the tagged mesh bounds every 30 frames, not every frame
    if (frame.current++ % 30 !== 0) return;
    const box = new THREE.Box3();
    scene.traverseVisible((o) => {
      const ud = o.userData as { renderPartId?: string; renderInstancePartIds?: string[]; renderBody?: boolean };
      if (!(ud.renderPartId || ud.renderInstancePartIds || ud.renderBody)) return;
      const m = o as THREE.Mesh;
      if (!m.geometry) return;
      if (!m.geometry.boundingBox) m.geometry.computeBoundingBox();
      box.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrixWorld));
    });
    if (box.isEmpty()) return;
    const s = box.getBoundingSphere(new THREE.Sphere());
    const key = `${box.min.y.toFixed(2)}|${s.center.x.toFixed(1)}|${s.center.z.toFixed(1)}|${s.radius.toFixed(1)}`;
    if (key !== last.current) { last.current = key; setBounds({ y: box.min.y, x: s.center.x, z: s.center.z, r: s.radius }); }
  });
  if (!bounds) return null;
  const scale = Math.max(4, bounds.r * 4);
  return <ContactShadows key={last.current} position={[bounds.x, bounds.y - 0.001, bounds.z]} scale={scale} far={bounds.r * 1.5} blur={2.4} opacity={0.55} resolution={512} frames={1} />;
}

export function LiveRealism() {
  const live = useRealism((s) => s.live);
  if (!live.enabled) return null;
  return (
    <>
      <RealismEnvironment />
      {live.contactShadows && <GroundContact />}
      {live.ssao && <AmbientOcclusion maxDpr={live.maxDpr} />}
    </>
  );
}

/** Registers this canvas as a Render view source (scene + camera + part lookup). */
export function RenderSourceRegistrar({ kind, getPart, unitToMm }: { kind: 'assembly' | 'part'; getPart: (id: string) => RenderSourcePart | undefined; unitToMm: number }) {
  const get = useThree((s) => s.get);
  const getPartRef = useRef(getPart);
  getPartRef.current = getPart;
  useEffect(() => registerRenderSource(kind, {
    getScene: () => get().scene,
    getCamera: () => get().camera,
    getPart: (id) => getPartRef.current(id),
    unitToMm,
  }), [kind, get, unitToMm]);
  return null;
}
