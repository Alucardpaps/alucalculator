/**
 * Web upscaler + denoiser for the path-traced image (not DLSS / FSR — those need native driver
 * APIs a browser cannot reach). Runs entirely in WebGL2 fragment shaders:
 *
 *  1. G-buffer: rasterised view-space normal + linear depth and albedo at the output resolution.
 *  2. Joint bilateral upsampling (Kopf et al., "Joint Bilateral Upsampling", SIGGRAPH 2007) of the
 *     reduced-resolution path-traced radiance, guided by the full-resolution G-buffer, followed by
 *     albedo demodulation and a 3×3 luminance-variance estimate.
 *  3. Edge-avoiding à-trous wavelet filter (Dammertz et al., HPG 2010) with the SVGF weight set
 *     (Schied et al., "Spatiotemporal Variance-Guided Filtering", HPG 2017): normal, relative-depth
 *     and variance-scaled luminance edge-stopping, variance filtered with squared weights. Temporal
 *     reprojection is unnecessary here — the camera is static and the path tracer itself accumulates
 *     samples over time.
 *  4. Remodulation by albedo, exposure, tone mapping and output colour-space conversion.
 *
 * Scientific Tier: the papers above. Parameter defaults (σn = 128, σz = 0.02, σl = 4) follow SVGF.
 */

import * as THREE from 'three';
import { FullScreenQuad } from 'three/examples/jsm/postprocessing/Pass.js';

const VERT = /* glsl */ `
varying vec2 vUv;
void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }
`;

const COMMON = /* glsl */ `
float lum(vec3 c) { return dot(c, vec3(0.2126, 0.7152, 0.0722)); }
`;

/** View-space normal (rgb) + linear view depth (a); background stays 0. */
function makeNormalDepthMaterial(): THREE.ShaderMaterial {
  return new THREE.ShaderMaterial({
    side: THREE.DoubleSide,
    vertexShader: /* glsl */ `
      varying vec3 vN; varying float vZ;
      void main() {
        vec4 mv = modelViewMatrix * vec4(position, 1.0);
        vN = normalize(normalMatrix * normal);
        vZ = -mv.z;
        gl_Position = projectionMatrix * mv;
      }`,
    fragmentShader: /* glsl */ `
      varying vec3 vN; varying float vZ;
      void main() {
        vec3 n = normalize(vN) * (gl_FrontFacing ? 1.0 : -1.0);
        gl_FragColor = vec4(n, max(vZ, 1e-4));
      }`,
  });
}

const UPSAMPLE_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D tColor; uniform sampler2D tND; uniform sampler2D tAlb;
uniform vec2 lowSize; uniform float guideSharpness;
varying vec2 vUv;
void main() {
  vec4 nd = texture2D(tND, vUv);
  vec2 x = vUv * lowSize - 0.5;
  vec2 base = floor(x); vec2 f = x - base;
  if (nd.a <= 0.0) {
    // background: plain bilinear, flagged with alpha = -1
    gl_FragColor = vec4(texture2D(tColor, vUv).rgb, -1.0);
    return;
  }
  vec3 sum = vec3(0.0); float wsum = 0.0;
  vec3 bil = vec3(0.0);
  float m1 = 0.0, m2 = 0.0, mw = 0.0;
  for (int j = -1; j <= 2; j++) for (int i = -1; i <= 2; i++) {
    vec2 o = vec2(float(i), float(j));
    vec2 q = base + o;
    vec2 quv = (q + 0.5) / lowSize;
    vec3 c = texelFetch(tColor, ivec2(clamp(q, vec2(0.0), lowSize - 1.0)), 0).rgb;
    vec4 g = texture2D(tND, quv);
    // tent weight over the 4×4 footprint
    float wx = max(0.0, 1.0 - abs(o.x - f.x) * 0.5), wy = max(0.0, 1.0 - abs(o.y - f.y) * 0.5);
    float wb = wx * wy;
    if (i >= 0 && i <= 1 && j >= 0 && j <= 1) bil += c * (i == 0 ? 1.0 - f.x : f.x) * (j == 0 ? 1.0 - f.y : f.y);
    if (g.a <= 0.0) continue;
    float wn = pow(max(dot(nd.xyz, g.xyz), 0.0), 32.0 * guideSharpness);
    float wz = exp(-abs(nd.a - g.a) / (0.02 * nd.a + 1e-4));
    float w = wb * wn * wz;
    sum += c * w; wsum += w;
    float l = lum(c);
    m1 += l * w; m2 += l * l * w; mw += w;
  }
  vec3 col = wsum > 1e-6 ? sum / wsum : bil;
  float var = mw > 1e-6 ? max(m2 / mw - (m1 / mw) * (m1 / mw), 0.0) : 0.0;
  vec3 alb = max(texture2D(tAlb, vUv).rgb, vec3(0.03));
  float la = max(lum(alb), 0.03);
  gl_FragColor = vec4(col / alb, var / (la * la));
}
`;

const ATROUS_FRAG = /* glsl */ `
${COMMON}
uniform sampler2D tIn; uniform sampler2D tND;
uniform vec2 size; uniform float stepSize; uniform float sigmaL; uniform float sigmaN; uniform float sigmaZ;
varying vec2 vUv;
const float K[3] = float[3](0.375, 0.25, 0.0625);
void main() {
  vec4 cp = texture2D(tIn, vUv);
  vec4 np = texture2D(tND, vUv);
  if (np.a <= 0.0 || cp.a < 0.0) { gl_FragColor = cp; return; }
  float lp = lum(cp.rgb);
  float sd = sigmaL * sqrt(max(cp.a, 0.0)) + 1e-4;
  vec3 sum = vec3(0.0); float var = 0.0; float wsum = 0.0;
  for (int j = -2; j <= 2; j++) for (int i = -2; i <= 2; i++) {
    vec2 uv = vUv + vec2(float(i), float(j)) * stepSize / size;
    vec4 cq = texture2D(tIn, uv);
    vec4 nq = texture2D(tND, uv);
    if (nq.a <= 0.0 || cq.a < 0.0) continue;
    float h = K[abs(i)] * K[abs(j)];
    float wn = pow(max(dot(np.xyz, nq.xyz), 0.0), sigmaN);
    float wz = exp(-abs(np.a - nq.a) / (sigmaZ * np.a * stepSize + 1e-4));
    float wl = exp(-abs(lp - lum(cq.rgb)) / sd);
    float w = h * wn * wz * wl;
    sum += cq.rgb * w; var += w * w * cq.a; wsum += w;
  }
  gl_FragColor = wsum > 1e-6 ? vec4(sum / wsum, var / (wsum * wsum)) : cp;
}
`;

const FINAL_FRAG = /* glsl */ `
uniform sampler2D tIrr; uniform sampler2D tAlb; uniform float exposure;
varying vec2 vUv;
void main() {
  vec4 s = texture2D(tIrr, vUv);
  vec3 c = s.a < 0.0 ? s.rgb : s.rgb * max(texture2D(tAlb, vUv).rgb, vec3(0.03));
  gl_FragColor = vec4(c * exposure, 1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}
`;

export interface DenoiseParams {
  enabled: boolean;
  iterations: number;
  /** 0..1 — softer colour edge-stopping at higher values. */
  strength: number;
  exposure: number;
  /** Depth of field blurs the traced image but not the rasterised guide → relax the guides. */
  dof: boolean;
}

export class RenderPostPipeline {
  private renderer: THREE.WebGLRenderer;
  private nd: THREE.WebGLRenderTarget;
  private alb: THREE.WebGLRenderTarget;
  private ping: THREE.WebGLRenderTarget;
  private pong: THREE.WebGLRenderTarget;
  private ndMat = makeNormalDepthMaterial();
  private upMat: THREE.ShaderMaterial;
  private atMat: THREE.ShaderMaterial;
  private finalMat: THREE.ShaderMaterial;
  private quad: FullScreenQuad;
  private albedoMats = new Map<string, THREE.MeshBasicMaterial>();
  width = 1;
  height = 1;

  constructor(renderer: THREE.WebGLRenderer) {
    this.renderer = renderer;
    const f = { type: THREE.HalfFloatType, format: THREE.RGBAFormat, depthBuffer: false, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter } as const;
    this.nd = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    this.alb = new THREE.WebGLRenderTarget(1, 1, { type: THREE.HalfFloatType, depthBuffer: true, magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter });
    this.ping = new THREE.WebGLRenderTarget(1, 1, f);
    this.pong = new THREE.WebGLRenderTarget(1, 1, f);
    this.upMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: UPSAMPLE_FRAG, uniforms: { tColor: { value: null }, tND: { value: null }, tAlb: { value: null }, lowSize: { value: new THREE.Vector2(1, 1) }, guideSharpness: { value: 1 } }, depthTest: false, depthWrite: false });
    this.atMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: ATROUS_FRAG, uniforms: { tIn: { value: null }, tND: { value: null }, size: { value: new THREE.Vector2(1, 1) }, stepSize: { value: 1 }, sigmaL: { value: 4 }, sigmaN: { value: 128 }, sigmaZ: { value: 0.02 } }, depthTest: false, depthWrite: false });
    this.finalMat = new THREE.ShaderMaterial({ vertexShader: VERT, fragmentShader: FINAL_FRAG, uniforms: { tIrr: { value: null }, tAlb: { value: null }, exposure: { value: 1 } }, depthTest: false, depthWrite: false, toneMapped: true });
    this.quad = new FullScreenQuad(this.upMat);
  }

  setSize(w: number, h: number) {
    this.width = w; this.height = h;
    for (const t of [this.nd, this.alb, this.ping, this.pong]) t.setSize(w, h);
    (this.atMat.uniforms.size.value as THREE.Vector2).set(w, h);
  }

  private albedoFor(m: THREE.Material): THREE.MeshBasicMaterial {
    const pm = m as THREE.MeshPhysicalMaterial;
    const transmissive = (pm.transmission ?? 0) > 0.5;
    const key = `${m.uuid}|${transmissive}`;
    let b = this.albedoMats.get(key);
    if (!b) {
      b = new THREE.MeshBasicMaterial({ side: THREE.DoubleSide, toneMapped: false });
      this.albedoMats.set(key, b);
    }
    // glass: albedo 1 (its radiance is all transmission / reflection)
    if (transmissive) b.color.setRGB(1, 1, 1);
    else if (pm.color) b.color.copy(pm.color);
    else b.color.setRGB(0.8, 0.8, 0.8);
    return b;
  }

  /** Rasterises the guide buffers for the given scene / camera (call when the view changes). */
  renderGBuffer(scene: THREE.Scene, camera: THREE.Camera) {
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const prevClear = r.getClearColor(new THREE.Color());
    const prevAlpha = r.getClearAlpha();
    const prevBg = scene.background;
    const prevEnv = scene.environment;
    scene.background = null;
    scene.environment = null;
    r.setClearColor(0x000000, 0);

    scene.overrideMaterial = this.ndMat;
    r.setRenderTarget(this.nd);
    r.clear();
    r.render(scene, camera);
    scene.overrideMaterial = null;

    // albedo: swap each mesh's material(s) for flat basic colours
    const swapped: Array<[THREE.Mesh, THREE.Material | THREE.Material[]]> = [];
    scene.traverse((o) => {
      const mesh = o as THREE.Mesh;
      if (!mesh.isMesh) return;
      swapped.push([mesh, mesh.material]);
      mesh.material = Array.isArray(mesh.material) ? mesh.material.map((m) => this.albedoFor(m)) : this.albedoFor(mesh.material);
    });
    r.setRenderTarget(this.alb);
    r.clear();
    r.render(scene, camera);
    for (const [mesh, mat] of swapped) mesh.material = mat;

    scene.background = prevBg;
    scene.environment = prevEnv;
    r.setRenderTarget(prevTarget);
    r.setClearColor(prevClear, prevAlpha);
  }

  /**
   * Upsamples + denoises the accumulated radiance texture and draws the tone-mapped result to the
   * renderer's canvas (or `target`).
   */
  process(color: THREE.Texture, lowW: number, lowH: number, p: DenoiseParams, target: THREE.WebGLRenderTarget | null = null) {
    const r = this.renderer;
    const prevTarget = r.getRenderTarget();
    const autoClear = r.autoClear;
    r.autoClear = false;

    const up = this.upMat.uniforms;
    up.tColor.value = color;
    up.tND.value = this.nd.texture;
    up.tAlb.value = this.alb.texture;
    (up.lowSize.value as THREE.Vector2).set(lowW, lowH);
    up.guideSharpness.value = p.dof ? 0.15 : 1;
    this.quad.material = this.upMat;
    r.setRenderTarget(this.ping);
    this.quad.render(r);

    let src = this.ping, dst = this.pong;
    if (p.enabled) {
      const at = this.atMat.uniforms;
      at.tND.value = this.nd.texture;
      at.sigmaL.value = 2 + 8 * p.strength;
      at.sigmaN.value = p.dof ? 8 : 128;
      at.sigmaZ.value = p.dof ? 0.2 : 0.02;
      this.quad.material = this.atMat;
      for (let i = 0; i < p.iterations; i++) {
        at.tIn.value = src.texture;
        at.stepSize.value = 1 << i;
        r.setRenderTarget(dst);
        this.quad.render(r);
        [src, dst] = [dst, src];
      }
    }

    const fin = this.finalMat.uniforms;
    fin.tIrr.value = src.texture;
    fin.tAlb.value = this.alb.texture;
    fin.exposure.value = p.exposure;
    this.quad.material = this.finalMat;
    r.setRenderTarget(target);
    this.quad.render(r);

    r.setRenderTarget(prevTarget);
    r.autoClear = autoClear;
  }

  dispose() {
    for (const t of [this.nd, this.alb, this.ping, this.pong]) t.dispose();
    for (const m of [this.ndMat, this.upMat, this.atMat, this.finalMat]) m.dispose();
    for (const m of this.albedoMats.values()) m.dispose();
    this.quad.dispose();
  }
}
