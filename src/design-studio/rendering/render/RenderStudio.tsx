'use client';
/**
 * Render view: on-demand, progressive GPU path tracing of the current assembly or Part Studio part
 * (three-gpu-pathtracer, WebGL2), with a procedural studio HDRI, ground contact shadows, depth of
 * field, reduced-resolution tracing + edge-aware upscaling and the SVGF-style denoiser
 * (denoise.ts), and PNG export at a chosen resolution.
 *
 * Load with dynamic(() => import(...), { ssr: false }) — it pulls in the path tracer.
 */

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { WebGLPathTracer, PhysicalCamera } from 'three-gpu-pathtracer';
import { X, Play, Pause, RotateCcw, Download, Sparkles, Cpu, Info } from 'lucide-react';
import { t12, t12f } from '@/locales/t12';
import { useI18nStore } from '@/store/i18nStore';
import { useDesignStore } from '@/design-studio/designStore';
import { usePartStore } from '@/cad/part/partStore';
import { useRealism } from '../realism/realismStore';
import { detectGpu, detectGpuAsync, shortGpuName, type GpuInfo } from '../realism/gpuInfo';
import { applyProposal, type QualityPresetId, type PathTraceSettings, type SettingsProposal, type ToneMappingId } from '../realism/qualityPresets';
import { proposeRenderSettings, type AiPartSummary } from '../realism/aiRenderSettings';
import { appearancePatch, getRenderMaterial, resolvePartAppearance } from '../materials/renderMaterialLibrary';
import { resolvePartMaterial } from '../../partMaterial';
import { buildRenderScene, getRenderSource, type BuiltRenderScene } from './renderSceneSource';
import { getEnvironmentTexture, shadowCatcherAlbedo } from './studioEnvironment';
import { buildSceneProps, type BuiltProps } from './sceneProps';
import { getBackground } from './backgroundCatalog';
import { BackgroundPicker } from './BackgroundPicker';
import { RenderPostPipeline } from './denoise';

const RESOLUTIONS: Array<[number, number]> = [[1280, 720], [1920, 1080], [2560, 1440], [3840, 2160], [1080, 1080], [2048, 2048]];
const TONE: Record<ToneMappingId, THREE.ToneMapping> = { aces: THREE.ACESFilmicToneMapping, agx: THREE.AgXToneMapping, neutral: THREE.NeutralToneMapping };
/** Cyclorama colours in linear RGB (scene data, not UI colours). */
const BACKDROP_RGB = { light: [0.55, 0.56, 0.58], dark: [0.018, 0.019, 0.021] } as const;

/**
 * Lowers a steep camera to ~10° above the horizon around `target`, keeping azimuth and distance
 * (product-photo eye level). Cameras already below 18° are left alone.
 */
function toEyeLevel(cam: THREE.Camera, target: THREE.Vector3) {
  const off = cam.position.clone().sub(target);
  const sph = new THREE.Spherical().setFromVector3(off);
  const elevation = 90 - THREE.MathUtils.radToDeg(sph.phi);
  if (elevation <= 18) return;
  sph.phi = THREE.MathUtils.degToRad(80);
  cam.position.copy(target).add(new THREE.Vector3().setFromSpherical(sph));
  cam.up.set(0, 1, 0);
  cam.lookAt(target);
  cam.updateMatrixWorld();
}

interface Status { samples: number; elapsed: number; phase: 'idle' | 'building' | 'compiling' | 'tracing' | 'paused' | 'done' | 'error'; message?: string; lowW: number; lowH: number }

export default function RenderStudio() {
  const { language } = useI18nStore();
  const tr = (en: string, trText: string) => t12(language, en, trText);
  const open = useRealism((s) => s.renderOpen);
  const target = useRealism((s) => s.renderTarget);
  const close = useRealism((s) => s.closeRender);
  const settings = useRealism((s) => s.render);
  const preset = useRealism((s) => s.preset);
  const setRender = useRealism((s) => s.setRender);
  const setPreset = useRealism((s) => s.setPreset);
  const replace = useRealism((s) => s.replace);

  const hostRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [fit, setFit] = useState({ w: 0, h: 0 });
  const [status, setStatus] = useState<Status>({ samples: 0, elapsed: 0, phase: 'idle', lowW: 0, lowH: 0 });
  const [gpu, setGpu] = useState<GpuInfo>(() => detectGpu());
  const [rebuildKey, setRebuildKey] = useState(0);
  const [proposal, setProposal] = useState<{ p: SettingsProposal; note?: string } | null>(null);
  const [aiBusy, setAiBusy] = useState(false);

  // engine objects live in refs: the render loop must not re-run React on every sample
  const eng = useRef<{
    renderer: THREE.WebGLRenderer; pt: WebGLPathTracer; post: RenderPostPipeline; camera: PhysicalCamera;
    controls: OrbitControls; built: BuiltRenderScene; ground: THREE.Mesh | null; props: BuiltProps | null; unitToMm: number; start: number; pausedAt: number;
    paused: boolean; done: boolean; perFrame: number; raf: number; lastUi: number; settings: PathTraceSettings; gbufferDirty: boolean;
  } | null>(null);

  useEffect(() => { if (open) void detectGpuAsync().then(setGpu); }, [open]);

  // fit the output aspect into the available area
  useEffect(() => {
    const el = hostRef.current;
    if (!el || !open) return;
    const ro = new ResizeObserver(() => {
      const r = el.getBoundingClientRect();
      const a = settings.width / settings.height;
      let w = r.width, h = r.width / a;
      if (h > r.height) { h = r.height; w = h * a; }
      setFit({ w: Math.floor(w), h: Math.floor(h) });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [open, settings.width, settings.height]);

  const resetAccumulation = useCallback(() => {
    const e = eng.current;
    if (!e) return;
    e.pt.reset();
    e.start = performance.now();
    e.done = false;
    e.gbufferDirty = true;
  }, []);

  /** Environment, background and exposure from settings (no BVH rebuild). */
  const applyEnvironment = useCallback((s: PathTraceSettings) => {
    const e = eng.current;
    if (!e) return;
    const scene = e.built.scene;
    scene.environment = getEnvironmentTexture(s.environment);
    scene.environmentIntensity = s.envIntensity;
    scene.environmentRotation.set(0, (s.envRotation * Math.PI) / 180, 0);
    if (s.backdrop === 'environment') {
      scene.background = scene.environment;
      scene.backgroundBlurriness = s.backgroundBlur;
      scene.backgroundIntensity = s.envIntensity;
      scene.backgroundRotation.copy(scene.environmentRotation);
    } else {
      const c = BACKDROP_RGB[s.backdrop];
      scene.background = new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);
      scene.backgroundBlurriness = 0;
      scene.backgroundIntensity = 1;
    }
    e.renderer.toneMapping = TONE[s.toneMapping];
    e.pt.updateEnvironment();
    resetAccumulation();
  }, [resetAccumulation]);

  /** Scene props when the background has them and they are on, otherwise the ground option. */
  const makeSet = (built: BuiltRenderScene, s: PathTraceSettings, cameraPosition: THREE.Vector3, unitToMm: number): { ground: THREE.Mesh | null; props: BuiltProps | null } => {
    if (s.props && getBackground(s.environment).hasProps) {
      const props = buildSceneProps({ id: s.environment, box: built.box, unitToMm, cameraPosition });
      if (props) return { ground: null, props };
    }
    return { ground: makeGround(built, s), props: null };
  };

  const makeGround = (built: BuiltRenderScene, s: PathTraceSettings): THREE.Mesh | null => {
    if (s.ground === 'none') return null;
    const sphere = built.box.getBoundingSphere(new THREE.Sphere());
    const geo = new THREE.CircleGeometry(sphere.radius * 60, 96);
    geo.rotateX(-Math.PI / 2);
    let c: readonly number[] = s.backdrop === 'dark' ? BACKDROP_RGB.dark : BACKDROP_RGB.light;
    if (s.ground === 'shadow' && s.backdrop === 'environment') {
      // approximate shadow catcher: a matte floor coloured like the environment's own ground,
      // so the contact shadow sits on a floor that blends into the backdrop
      c = shadowCatcherAlbedo(s.environment);
    }
    const mat = new THREE.MeshPhysicalMaterial({
      color: new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace),
      roughness: s.ground === 'glossy' ? 0.12 : 0.92,
      metalness: 0,
      clearcoat: s.ground === 'glossy' ? 0.6 : 0,
      name: 'ground',
    });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(sphere.center.x, built.box.min.y - sphere.radius * 0.002, sphere.center.z);
    m.updateMatrixWorld(true);
    return m;
  };

  const applyCamera = (cam: PhysicalCamera, s: PathTraceSettings, focusDist: number, unitToMm: number) => {
    cam.aspect = s.width / s.height;
    cam.updateProjectionMatrix();
    if (s.dof) {
      cam.focusDistance = focusDist;
      // physical aperture: focal length / N in mm, converted to scene units
      cam.bokehSize = cam.getFocalLength() / s.fStop / unitToMm;
      cam.apertureBlades = 6;
    } else {
      cam.bokehSize = 0;
    }
  };

  // ── build / teardown ─────────────────────────────────────────────
  useEffect(() => {
    if (!open) return;
    const canvas = canvasRef.current;
    const src = getRenderSource(target);
    if (!canvas) return;
    if (!src) { setStatus((s) => ({ ...s, phase: 'error', message: 'no-source' })); return; }
    const s0 = useRealism.getState().render;
    setStatus({ samples: 0, elapsed: 0, phase: 'building', lowW: 0, lowH: 0 });
    let cancelled = false;
    let renderer: THREE.WebGLRenderer | null = null;
    // A real context loss (GPU memory exhausted / driver reset) stops the trace with a message instead
    // of letting the loop throw; the browser may hand the context back, which rebuilds the render.
    // The listeners are removed before the deliberate forceContextLoss() on close / rebuild.
    const onLost = (ev: Event) => {
      ev.preventDefault();
      const e = eng.current;
      if (e) cancelAnimationFrame(e.raf);
      setStatus((st) => ({ ...st, phase: 'error', message: 'context-lost' }));
    };
    const onRestored = () => setRebuildKey((k) => k + 1);
    canvas.addEventListener('webglcontextlost', onLost, false);
    canvas.addEventListener('webglcontextrestored', onRestored, false);

    const timer = window.setTimeout(() => {
      if (cancelled) return;
      try {
        renderer = new THREE.WebGLRenderer({ canvas, antialias: false, preserveDrawingBuffer: true, powerPreference: 'high-performance', alpha: false });
        renderer.setPixelRatio(1);
        renderer.setSize(s0.width, s0.height, false);
        renderer.outputColorSpace = THREE.SRGBColorSpace;
        renderer.toneMapping = TONE[s0.toneMapping];

        const built = buildRenderScene(src, s0.width / s0.height);
        if (!built) { setStatus((s) => ({ ...s, phase: 'error', message: 'empty' })); return; }
        // a scene background needs a lower camera than a CAD top-down view to show the set behind
        if (s0.props && getBackground(s0.environment).hasProps) toEyeLevel(built.camera, built.box.getCenter(new THREE.Vector3()));
        const { ground, props } = makeSet(built, s0, built.camera.position, src.unitToMm);
        if (ground) built.scene.add(ground);
        if (props) built.scene.add(props.group);

        const camera = new PhysicalCamera(built.camera.fov, s0.width / s0.height, built.camera.near, built.camera.far);
        camera.position.copy(built.camera.position);
        camera.quaternion.copy(built.camera.quaternion);
        camera.up.copy(built.camera.up);
        const center = built.box.getCenter(new THREE.Vector3());
        applyCamera(camera, s0, camera.position.distanceTo(center), src.unitToMm);
        camera.updateMatrixWorld();

        const pt = new WebGLPathTracer(renderer);
        pt.renderToCanvas = false;
        pt.rasterizeScene = false;
        pt.renderDelay = 0;
        pt.minSamples = 0;
        pt.fadeDuration = 0;
        pt.dynamicLowRes = false;
        pt.bounces = s0.bounces;
        pt.transmissiveBounces = s0.transmissiveBounces;
        pt.filterGlossyFactor = 0.5;
        pt.renderScale = s0.renderScale;
        pt.tiles.set(s0.tiles, s0.tiles);
        pt.textureSize.set(512, 512);
        pt.setScene(built.scene, camera);

        const post = new RenderPostPipeline(renderer);
        post.setSize(s0.width, s0.height);

        const controls = new OrbitControls(camera, canvas);
        controls.target.copy(center);
        // keep the viewport's aim: orbit around the point the camera looks at, at the subject's depth
        const look = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion);
        controls.target.copy(camera.position).add(look.multiplyScalar(camera.position.distanceTo(center)));
        controls.enableDamping = false;
        controls.update();

        eng.current = { renderer, pt, post, camera, controls, built, ground, props, unitToMm: src.unitToMm, start: performance.now(), pausedAt: 0, paused: false, done: false, perFrame: 1, raf: 0, lastUi: 0, settings: s0, gbufferDirty: true };
        controls.addEventListener('change', () => {
          const e = eng.current; if (!e) return;
          if (e.settings.dof) applyCamera(e.camera, e.settings, e.camera.position.distanceTo(e.controls.target), src.unitToMm);
          e.pt.updateCamera();
          resetAccumulation();
        });
        applyEnvironment(s0);
        setStatus({ samples: 0, elapsed: 0, phase: 'tracing', lowW: 0, lowH: 0 });

        let lastFrame = performance.now();
        const loop = () => {
          const e = eng.current;
          if (!e || cancelled) return;
          e.raf = requestAnimationFrame(loop);
          const now = performance.now();
          const dt = now - lastFrame; lastFrame = now;
          const goal = e.settings.samples;
          // the first frames compile the path-tracing shader (can take tens of seconds on ANGLE/D3D11):
          // shown as its own phase and not counted as render time
          if ((e.pt as unknown as { isCompiling?: boolean }).isCompiling && !e.paused) { // getter exists at runtime, missing from the .d.ts
            e.pt.renderSample();
            e.start = now;
            if (now - e.lastUi > 250) { e.lastUi = now; setStatus((s) => ({ ...s, samples: 0, elapsed: 0, phase: 'compiling' })); }
            return;
          }
          if (!e.paused && !e.done) {
            // work per frame: adaptive while frames come at a normal rate (more tiles while the page
            // stays above ~40 fps). When the browser throttles animation frames (window not in view,
            // frames ≥ 100 ms apart) two full samples per frame keep it progressing without
            // queueing seconds of GPU work at once.
            let n: number;
            if (dt > 100) n = 2 * e.settings.tiles * e.settings.tiles; // two samples per throttled frame
            else {
              if (dt < 25) e.perFrame = Math.min(e.perFrame + 1, 32);
              else if (dt > 45) e.perFrame = Math.max(1, e.perFrame - 1);
              n = e.perFrame;
            }
            for (let i = 0; i < n && e.pt.samples < goal; i++) e.pt.renderSample();
            if (e.gbufferDirty) { e.post.renderGBuffer(e.built.scene, e.camera); e.gbufferDirty = false; }
            const t = e.pt.target;
            e.post.process(t.texture, t.width, t.height, { enabled: e.settings.denoise, iterations: e.settings.denoiseIterations, strength: e.settings.denoiseStrength, exposure: e.settings.exposure, dof: e.settings.dof });
            if (e.pt.samples >= goal) {
              e.done = true;
              e.pausedAt = now; // freezes the elapsed time shown after finishing
              setStatus({ samples: Math.floor(e.pt.samples), elapsed: (now - e.start) / 1000, phase: 'done', lowW: t.width, lowH: t.height });
              return;
            }
          }
          if (now - e.lastUi > 250) {
            e.lastUi = now;
            const t = e.pt.target;
            setStatus({ samples: Math.floor(e.pt.samples), elapsed: (((e.paused || e.done) ? e.pausedAt : now) - e.start) / 1000, phase: e.done ? 'done' : e.paused ? 'paused' : 'tracing', lowW: t.width, lowH: t.height });
          }
        };
        eng.current.raf = requestAnimationFrame(loop);
      } catch (err) {
        console.error('[RenderStudio]', err);
        setStatus((s) => ({ ...s, phase: 'error', message: err instanceof Error ? err.message : String(err) }));
      }
    }, 30);

    return () => {
      cancelled = true;
      window.clearTimeout(timer);
      canvas.removeEventListener('webglcontextlost', onLost, false);
      canvas.removeEventListener('webglcontextrestored', onRestored, false);
      const e = eng.current;
      if (e) {
        cancelAnimationFrame(e.raf);
        e.controls.dispose();
        e.post.dispose();
        e.pt.dispose();
        e.ground?.geometry.dispose();
        (e.ground?.material as THREE.Material | undefined)?.dispose();
        e.props?.dispose();
      }
      eng.current = null;
      renderer?.dispose();
      renderer?.forceContextLoss();
    };
    // settings are read through the store when (re)building; live changes go through the effect below
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [open, target, rebuildKey]);

  // ── live setting changes ──────────────────────────────────────────
  useEffect(() => {
    const e = eng.current;
    if (!e) return;
    const prev = e.settings;
    const s = settings;
    e.settings = s;
    const src = getRenderSource(target);
    const unit = src?.unitToMm ?? 10;
    let reset = false;
    if (prev.width !== s.width || prev.height !== s.height) {
      e.renderer.setSize(s.width, s.height, false);
      e.post.setSize(s.width, s.height);
      applyCamera(e.camera, s, e.camera.position.distanceTo(e.controls.target), unit);
      e.pt.updateCamera();
      reset = true;
    }
    if (prev.bounces !== s.bounces) { e.pt.bounces = s.bounces; reset = true; }
    if (prev.transmissiveBounces !== s.transmissiveBounces) { e.pt.transmissiveBounces = s.transmissiveBounces; reset = true; }
    if (prev.renderScale !== s.renderScale) { e.pt.renderScale = s.renderScale; reset = true; }
    if (prev.tiles !== s.tiles) { e.pt.tiles.set(s.tiles, s.tiles); reset = true; }
    if (prev.dof !== s.dof || prev.fStop !== s.fStop) {
      applyCamera(e.camera, s, e.camera.position.distanceTo(e.controls.target), unit);
      e.pt.updateCamera();
      reset = true;
    }
    if (prev.ground !== s.ground || prev.props !== s.props || prev.environment !== s.environment || (prev.backdrop !== s.backdrop && s.ground !== 'none')) {
      // rebuild the set (ground or scene props) and the BVH
      if (e.ground) { e.built.scene.remove(e.ground); e.ground.geometry.dispose(); (e.ground.material as THREE.Material).dispose(); }
      if (e.props) { e.built.scene.remove(e.props.group); e.props.dispose(); }
      if (s.props && getBackground(s.environment).hasProps && (prev.environment !== s.environment || !prev.props)) {
        toEyeLevel(e.camera, e.controls.target);
        e.controls.update();
        e.pt.updateCamera();
      }
      const set = makeSet(e.built, s, e.camera.position, e.unitToMm);
      e.ground = set.ground; e.props = set.props;
      if (e.ground) e.built.scene.add(e.ground);
      if (e.props) e.built.scene.add(e.props.group);
      e.pt.setScene(e.built.scene, e.camera);
      reset = true;
    }
    if (prev.environment !== s.environment || prev.envIntensity !== s.envIntensity || prev.envRotation !== s.envRotation || prev.backdrop !== s.backdrop || prev.backgroundBlur !== s.backgroundBlur || prev.toneMapping !== s.toneMapping) {
      applyEnvironment(s);
      reset = false;
    }
    if (reset) resetAccumulation();
    // finishing more samples after "done" (goal raised) or re-showing denoise changes
    if (e.done && s.samples > e.pt.samples) e.done = false;
    if (e.done && (prev.denoise !== s.denoise || prev.denoiseIterations !== s.denoiseIterations || prev.denoiseStrength !== s.denoiseStrength || prev.exposure !== s.exposure || prev.toneMapping !== s.toneMapping)) {
      const t = e.pt.target;
      e.post.process(t.texture, t.width, t.height, { enabled: s.denoise, iterations: s.denoiseIterations, strength: s.denoiseStrength, exposure: s.exposure, dof: s.dof });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [settings]);

  const togglePause = () => {
    const e = eng.current; if (!e) return;
    if (e.paused) { e.start += performance.now() - e.pausedAt; e.paused = false; }
    else { e.pausedAt = performance.now(); e.paused = true; }
    setStatus((s) => ({ ...s, phase: e.paused ? 'paused' : 'tracing' }));
  };

  const focusAt = (ev: React.MouseEvent<HTMLCanvasElement>) => {
    const e = eng.current; if (!e || !e.settings.dof) return;
    const r = (ev.target as HTMLCanvasElement).getBoundingClientRect();
    const ndc = new THREE.Vector2(((ev.clientX - r.left) / r.width) * 2 - 1, -((ev.clientY - r.top) / r.height) * 2 + 1);
    const rc = new THREE.Raycaster();
    rc.setFromCamera(ndc, e.camera);
    const hit = rc.intersectObjects(e.built.scene.children.filter((o) => o !== e.ground), false)[0];
    if (!hit) return;
    e.camera.focusDistance = hit.distance;
    e.pt.updateCamera();
    resetAccumulation();
  };

  const savePng = () => {
    const e = eng.current; if (!e) return;
    const t = e.pt.target;
    e.post.process(t.texture, t.width, t.height, { enabled: e.settings.denoise, iterations: e.settings.denoiseIterations, strength: e.settings.denoiseStrength, exposure: e.settings.exposure, dof: e.settings.dof });
    const name = (target === 'part' ? usePartStore.getState().doc.name : useDesignStore.getState().projectName) || 'render';
    const file = `${name.replace(/[^\w\-]+/g, '_')}_${e.settings.width}x${e.settings.height}_${Math.floor(e.pt.samples)}spp.png`;
    e.renderer.domElement.toBlob((blob) => {
      if (!blob) return;
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url; a.download = file;
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 2000);
    }, 'image/png');
  };

  const aiParts = (): AiPartSummary[] => {
    if (target === 'part') {
      const doc = usePartStore.getState().doc;
      return [{ id: 'body', name: doc.name, kind: 'part', materialId: doc.appearance?.materialId ?? 'auto', family: null }];
    }
    return useDesignStore.getState().parts.filter((p) => p.visible).map((p) => ({ id: p.id, name: p.name, kind: p.kind, materialId: resolvePartAppearance(p).preset.id, family: resolvePartMaterial(p).family }));
  };

  const runAi = async () => {
    const e = eng.current;
    if (!e) return;
    setAiBusy(true);
    try {
      const g = await detectGpuAsync();
      const res = await proposeRenderSettings(e.built.stats, g, aiParts());
      const note = res.fallbackReason === 'not-connected'
        ? tr('AI is not connected — heuristic settings from GPU and scene size.', 'Yapay zekâ bağlı değil — GPU ve sahne boyutuna göre sezgisel ayarlar.')
        : res.fallbackReason
          ? tr('AI answer was unusable — heuristic settings used instead.', 'Yapay zekâ yanıtı kullanılamadı — yerine sezgisel ayarlar kullanıldı.')
          : undefined;
      setProposal({ p: res.proposal, note });
    } finally {
      setAiBusy(false);
    }
  };

  const applyAi = () => {
    if (!proposal) return;
    const cur = useRealism.getState();
    replace(applyProposal({ preset: cur.preset, live: cur.live, render: cur.render }, proposal.p));
    if (proposal.p.materials.length) {
      const ds = useDesignStore.getState();
      for (const m of proposal.p.materials) {
        if (target === 'part') {
          const st = usePartStore.getState();
          st.setDoc({ ...st.doc, appearance: { materialId: m.materialId, ...(m.tint ? { tint: m.tint } : {}) } });
          continue;
        }
        const part = ds.parts.find((p) => p.id === m.partId);
        if (part) ds.updatePart(part.id, appearancePatch(part, m.materialId, m.tint) as never);
      }
      setRebuildKey((k) => k + 1);
    }
    setProposal(null);
  };

  const progress = Math.min(1, status.samples / Math.max(1, settings.samples));
  const sps = status.elapsed > 0 ? status.samples / status.elapsed : 0;

  const num = (label: string, value: number, min: number, max: number, step: number, on: (v: number) => void, fmt?: (v: number) => string) => (
    <label className="block">
      <span className="flex justify-between text-[11px] text-[var(--muted)]"><span>{label}</span><span className="font-mono text-[var(--ink)]">{fmt ? fmt(value) : value}</span></span>
      <input type="range" min={min} max={max} step={step} value={value} onChange={(e) => on(Number(e.target.value))} className="w-full accent-[var(--cyan)]" />
    </label>
  );
  const sel = <T extends string>(label: string, value: T, options: Array<[T, string]>, on: (v: T) => void) => (
    <label className="block">
      <span className="text-[11px] text-[var(--muted)]">{label}</span>
      <select value={value} onChange={(e) => on(e.target.value as T)} className="mt-0.5 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[12px] text-[var(--ink)]">
        {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
      </select>
    </label>
  );
  const check = (label: string, value: boolean, on: (v: boolean) => void) => (
    <label className="flex items-center gap-2 text-[12px] text-[var(--ink)]">
      <input type="checkbox" checked={value} onChange={(e) => on(e.target.checked)} className="accent-[var(--cyan)]" />{label}
    </label>
  );

  const presetOptions: Array<[QualityPresetId, string]> = useMemo(() => [
    ['draft', tr('Draft', 'Taslak')], ['balanced', tr('Balanced', 'Dengeli')], ['high', tr('High', 'Yüksek')], ['ultra', tr('Ultra', 'Ultra')],
    // eslint-disable-next-line react-hooks/exhaustive-deps
  ], [language]);

  if (!open) return null;

  const phaseText = status.phase === 'building' ? tr('Building scene (BVH)…', 'Sahne hazırlanıyor (BVH)…')
    : status.phase === 'compiling' ? tr('Compiling path-tracing shaders (first run can take up to a minute)…', 'Işın izleme gölgelendiricileri derleniyor (ilk çalıştırma bir dakikayı bulabilir)…')
    : status.phase === 'done' ? tr('Finished', 'Tamamlandı')
      : status.phase === 'paused' ? tr('Paused', 'Duraklatıldı')
        : status.phase === 'error' ? (status.message === 'empty' ? tr('Nothing to render — the viewport has no visible parts.', 'Çizilecek bir şey yok — görünümde görünür parça yok.') : status.message === 'no-source' ? tr('Open the 3D viewport first.', 'Önce 3B görünümü açın.') : status.message === 'context-lost' ? tr('Render stopped: the GPU ran out of memory or was reset. Lower the resolution or quality, then rebuild.', 'Render durdu: GPU belleği doldu veya sıfırlandı. Çözünürlüğü veya kaliteyi düşürüp yeniden oluşturun.') : tr('Render failed: ', 'Render başarısız: ') + (status.message ?? ''))
          : tr('Path tracing…', 'Işın izleniyor…');

  // portal to <body>: the studio shell creates stacking contexts that would sit under the site header
  return createPortal(
    <div className="fixed inset-0 z-[1000] flex flex-col bg-[var(--bg-0)] text-[var(--ink)]" role="dialog" aria-label={tr('Render', 'Render')}>
      <div className="flex items-center gap-3 border-b border-[var(--line)] bg-[var(--bg-1)] px-3 py-2">
        <span className="text-[13px] font-semibold">{tr('Realistic render', 'Gerçekçi render')}</span>
        <span className="rounded-[var(--radius-s)] border border-[var(--line)] px-1.5 py-0.5 text-[11px] text-[var(--muted)]">{target === 'part' ? tr('Part Modeler', 'Parça Modelleyici') : tr('Assembly', 'Montaj')}</span>
        <span className="flex items-center gap-1 text-[11px] text-[var(--muted)]" title={gpu.renderer}><Cpu size={13} />{shortGpuName(gpu.renderer)} · {tr('tier', 'seviye')} {gpu.tier}{gpu.webgpu ? ' · WebGPU' : ''}</span>
        <div className="flex-1" />
        <button type="button" onClick={close} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)]" aria-label={tr('Close', 'Kapat')}><X size={16} /></button>
      </div>

      <div className="flex min-h-0 flex-1 flex-col md:flex-row">
        <div ref={hostRef} className="relative flex min-h-[240px] flex-1 items-center justify-center overflow-hidden bg-[var(--bg-2)] p-2">
          <canvas
            // a fresh element per build: a canvas whose context was force-lost cannot give a new one
            key={rebuildKey}
            ref={canvasRef}
            onDoubleClick={focusAt}
            style={{ width: fit.w || '100%', height: fit.h || 'auto' }}
            className="block touch-none rounded-[var(--radius-s)] border border-[var(--line)]"
            data-testid="render-canvas"
          />
          <div className="pointer-events-none absolute bottom-3 left-3 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-2 py-1 font-mono text-[11px]" data-testid="render-status">
            {phaseText} · {status.samples}/{settings.samples} spp · {status.elapsed.toFixed(1)} s · {sps.toFixed(1)} spp/s{status.lowW ? ` · ${status.lowW}×${status.lowH} → ${settings.width}×${settings.height}` : ''}
          </div>
          <div className="absolute inset-x-0 top-0 h-0.5 bg-[var(--line)]"><div className="h-full bg-[var(--cyan)]" style={{ width: `${progress * 100}%` }} /></div>
        </div>

        <aside className="w-full shrink-0 space-y-3 overflow-y-auto max-md:max-h-[55%] border-t border-[var(--line)] bg-[var(--bg-1)] p-3 md:w-72 md:border-l md:border-t-0">
          <div className="flex gap-1.5">
            <button type="button" onClick={togglePause} disabled={status.phase === 'done' || status.phase === 'building'} className="flex flex-1 items-center justify-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1.5 text-[12px] hover:bg-[var(--hover)] disabled:opacity-50">
              {status.phase === 'paused' ? <Play size={13} /> : <Pause size={13} />}{status.phase === 'paused' ? tr('Resume', 'Devam') : tr('Pause', 'Duraklat')}
            </button>
            <button type="button" onClick={() => setRebuildKey((k) => k + 1)} className="flex flex-1 items-center justify-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1.5 text-[12px] hover:bg-[var(--hover)]" title={tr('Re-read parts and materials from the viewport', 'Parçaları ve malzemeleri görünümden yeniden oku')}>
              <RotateCcw size={13} />{tr('Restart', 'Yeniden')}
            </button>
          </div>
          <button type="button" onClick={savePng} disabled={status.samples < 1} className="flex w-full items-center justify-center gap-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] px-2 py-1.5 text-[12px] font-semibold text-[var(--accent-ink)] disabled:opacity-50" data-testid="render-save-png">
            <Download size={14} />{t12f(language, 'Save PNG ({w}×{h})', '{w}×{h} PNG kaydet', { w: settings.width, h: settings.height })}
          </button>

          <div className="space-y-1.5 rounded-[var(--radius-m)] border border-[var(--line)] p-2">
            <button type="button" onClick={runAi} disabled={aiBusy || status.phase === 'building'} className="flex w-full items-center justify-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--cyan)] px-2 py-1.5 text-[12px] text-[var(--cyan)] hover:bg-[var(--hover)] disabled:opacity-50" data-testid="render-ai-settings">
              <Sparkles size={14} />{aiBusy ? tr('Asking AI…', 'Yapay zekâya soruluyor…') : tr('AI best settings', 'Yapay zekâ ile en iyi ayarlar')}
            </button>
            {proposal && (
              <div className="space-y-1 text-[11px]" data-testid="render-ai-proposal">
                {proposal.note && <div className="text-[var(--warn)]">{proposal.note}</div>}
                <div><span className="text-[var(--muted)]">{tr('Source', 'Kaynak')}:</span> {proposal.p.source === 'ai' ? tr('AI', 'Yapay zekâ') : tr('Heuristic', 'Sezgisel')} · <span className="text-[var(--muted)]">{tr('Preset', 'Ön ayar')}:</span> {proposal.p.preset}</div>
                {proposal.p.rationale && <div className="text-[var(--muted)]">{proposal.p.rationale}</div>}
                {proposal.p.materials.length > 0 && <div>{t12f(language, '{n} material suggestions', '{n} malzeme önerisi', { n: proposal.p.materials.length })}: {proposal.p.materials.slice(0, 4).map((m) => getRenderMaterial(m.materialId)?.name).join(', ')}{proposal.p.materials.length > 4 ? '…' : ''}</div>}
                <div className="flex gap-1.5 pt-1">
                  <button type="button" onClick={applyAi} className="flex-1 rounded-[var(--radius-s)] bg-[var(--cyan)] px-2 py-1 text-[var(--accent-ink)]" data-testid="render-ai-apply">{tr('Apply', 'Uygula')}</button>
                  <button type="button" onClick={() => setProposal(null)} className="flex-1 rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1">{tr('Dismiss', 'Vazgeç')}</button>
                </div>
              </div>
            )}
          </div>

          {sel(tr('Quality preset', 'Kalite ön ayarı'), preset, presetOptions, (v) => setPreset(v))}
          {sel(tr('Output size', 'Çıktı boyutu'), `${settings.width}x${settings.height}`, RESOLUTIONS.map(([w, h]) => [`${w}x${h}`, `${w} × ${h}`] as [string, string]), (v) => { const [w, h] = v.split('x').map(Number); setRender({ width: w, height: h }); })}
          {num(tr('Samples per pixel', 'Piksel başına örnek'), settings.samples, 16, 4000, 16, (v) => setRender({ samples: v }))}
          {num(tr('Light bounces', 'Işık sekmesi'), settings.bounces, 1, 16, 1, (v) => setRender({ bounces: v }))}

          <div className="space-y-1.5 rounded-[var(--radius-m)] border border-[var(--line)] p-2">
            <div className="text-[11px] font-semibold">{tr('Lighting', 'Aydınlatma')}</div>
            <BackgroundPicker
              value={settings.environment}
              onChange={(id) => {
                // each background brings its own backdrop, ground, props, exposure and rotation defaults
                const d = getBackground(id);
                setRender({ environment: id, backdrop: d.backdrop, ground: d.ground, props: d.hasProps, exposure: d.exposure, envRotation: d.rotation, backgroundBlur: d.blur });
              }}
            />
            {getBackground(settings.environment).hasProps && check(tr('Show the scene (floor, walls, furniture)', 'Sahneyi göster (zemin, duvarlar, mobilya)'), settings.props, (v) => setRender({ props: v }))}
            {num(tr('Intensity', 'Yoğunluk'), settings.envIntensity, 0.1, 4, 0.05, (v) => setRender({ envIntensity: v }), (v) => v.toFixed(2))}
            {num(tr('Rotation', 'Döndürme'), settings.envRotation, -180, 180, 5, (v) => setRender({ envRotation: v }), (v) => `${v}°`)}
            {sel(tr('Backdrop', 'Fon'), settings.backdrop, [['light', tr('Light', 'Açık')], ['dark', tr('Dark', 'Koyu')], ['environment', tr('Environment', 'Ortam')]], (v) => setRender({ backdrop: v }))}
            {settings.backdrop === 'environment' && num(tr('Background blur', 'Arka plan bulanıklığı'), settings.backgroundBlur, 0, 1, 0.05, (v) => setRender({ backgroundBlur: v }), (v) => v.toFixed(2))}
            {settings.props && getBackground(settings.environment).hasProps
              ? <div className="text-[11px] text-[var(--muted)]">{tr('The scene provides the floor; turn the scene off to choose a ground.', 'Zemini sahne sağlıyor; zemin seçmek için sahneyi kapatın.')}</div>
              : sel(tr('Ground (contact shadows)', 'Zemin (temas gölgesi)'), settings.ground, [['shadow', tr('Shadow catcher (matches background)', 'Gölge yakalayıcı (arka plana uyumlu)')], ['matte', tr('Matte', 'Mat')], ['glossy', tr('Reflective', 'Yansıtıcı')], ['none', tr('None', 'Yok')]], (v) => setRender({ ground: v }))}
          </div>

          <div className="space-y-1.5 rounded-[var(--radius-m)] border border-[var(--line)] p-2">
            <div className="text-[11px] font-semibold">{tr('Camera', 'Kamera')}</div>
            {check(tr('Depth of field', 'Alan derinliği'), settings.dof, (v) => setRender({ dof: v }))}
            {settings.dof && num(tr('Aperture (f-stop)', 'Diyafram (f)'), settings.fStop, 1.4, 22, 0.1, (v) => setRender({ fStop: v }), (v) => `f/${v.toFixed(1)}`)}
            {settings.dof && <div className="text-[11px] text-[var(--muted)]">{tr('Double-click the image to set the focus point.', 'Odak noktası için görüntüye çift tıklayın.')}</div>}
            {sel(tr('Tone mapping', 'Ton eşleme'), settings.toneMapping, [['agx', 'AgX'], ['aces', 'ACES'], ['neutral', tr('Neutral', 'Nötr')]], (v) => setRender({ toneMapping: v }))}
            {num(tr('Exposure', 'Pozlama'), settings.exposure, 0.2, 4, 0.05, (v) => setRender({ exposure: v }), (v) => v.toFixed(2))}
          </div>

          <div className="space-y-1.5 rounded-[var(--radius-m)] border border-[var(--line)] p-2">
            <div className="text-[11px] font-semibold">{tr('Web upscaler & denoiser', 'Web ölçekleyici ve gürültü giderici')}</div>
            {num(tr('Trace resolution', 'İzleme çözünürlüğü'), settings.renderScale, 0.25, 1, 0.05, (v) => setRender({ renderScale: v }), (v) => `${Math.round(v * 100)}%`)}
            {check(tr('Denoise (edge-aware)', 'Gürültü gider (kenar korumalı)'), settings.denoise, (v) => setRender({ denoise: v }))}
            {settings.denoise && num(tr('Denoise strength', 'Gürültü giderme gücü'), settings.denoiseStrength, 0, 1, 0.05, (v) => setRender({ denoiseStrength: v }), (v) => v.toFixed(2))}
            {settings.denoise && num(tr('Filter passes', 'Filtre geçişi'), settings.denoiseIterations, 1, 6, 1, (v) => setRender({ denoiseIterations: v }))}
            <div className="flex gap-1.5 text-[11px] text-[var(--muted)]"><Info size={13} className="mt-0.5 shrink-0" /><span>{tr('This is a web upscaler/denoiser (joint bilateral upsampling + SVGF-style à-trous filter running in WebGL), not NVIDIA DLSS or AMD FSR — browsers cannot access those driver features.', 'Bu bir web ölçekleyici/gürültü gidericidir (WebGL\'de çalışan ortak bilateral büyütme + SVGF tarzı à-trous filtre); NVIDIA DLSS veya AMD FSR değildir — tarayıcılar bu sürücü özelliklerine erişemez.')}</span></div>
          </div>
          <div className="text-[11px] text-[var(--muted)]">{tr('Drag to orbit, right-drag to pan, wheel to zoom — the image restarts accumulating after each move.', 'Döndürmek için sürükleyin, kaydırmak için sağ tuşla sürükleyin, yakınlaştırmak için tekerlek — her hareketten sonra görüntü yeniden birikir.')}</div>
        </aside>
      </div>
    </div>
  , document.body);
}
