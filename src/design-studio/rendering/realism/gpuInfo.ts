/**
 * GPU detection for picking a default render quality preset.
 *
 * Reads the WebGL renderer string (WEBGL_debug_renderer_info, unmasked where the browser allows),
 * WebGL2 limits and WebGPU adapter info. classifyGpu() is a pure function so it is unit-testable.
 *
 * Heuristic Tier: tiering by renderer-string patterns (GPU family / generation), cross-checked by
 * MAX_TEXTURE_SIZE; no benchmark numbers are claimed.
 */

export type GpuTier = 'low' | 'mid' | 'high' | 'ultra';

export interface GpuInfo {
  vendor: string;
  renderer: string;
  webgl2: boolean;
  webgpu: boolean;
  maxTextureSize: number;
  /** Float render targets + float blending: required by the path tracer. */
  floatTargets: boolean;
  /** Software rasteriser (SwiftShader, llvmpipe, Microsoft Basic Render). */
  software: boolean;
  tier: GpuTier;
  deviceMemoryGb?: number;
  cores?: number;
}

const SOFTWARE = /swiftshader|llvmpipe|softpipe|basic render|microsoft basic|software/i;

/** Tier from the renderer string + limits. Order matters: the first matching rule wins. */
export function classifyGpu(input: { renderer: string; vendor?: string; maxTextureSize?: number; software?: boolean; webgl2?: boolean }): GpuTier {
  const r = `${input.vendor ?? ''} ${input.renderer}`.toLowerCase();
  if (input.software || SOFTWARE.test(r) || input.webgl2 === false) return 'low';
  // NVIDIA
  if (/rtx\s?(50|40)\d{2}|rtx\s?(a|)\s?[56]000|rtx\s?ada|rtx\s?pro\s?\d{4}/.test(r)) return 'ultra';
  if (/rtx\s?(30|20)\d{2}|titan|quadro rtx|rtx a\d{4}|rtx\s?\d{4}/.test(r)) return 'high';
  if (/gtx\s?16\d{2}|gtx\s?10[6-8]0|gtx\s?9[78]0/.test(r)) return 'mid';
  if (/gtx|geforce mx|nvidia/.test(r)) return 'mid';
  // AMD
  if (/rx\s?(9[0-9]{3}|79[0-9]{2})/.test(r)) return 'ultra';
  if (/rx\s?(7[0-8][0-9]{2}|6[7-9][0-9]{2})/.test(r)) return 'high';
  if (/rx\s?(6[0-6][0-9]{2}|5[0-9]{3}|vega)/.test(r)) return 'mid';
  if (/radeon\s?(780m|880m|890m|8[0-9]0m)/.test(r)) return 'mid';
  // Intel
  if (/arc\s?(a7|a5|b5|b7)|arc\(tm\)\s?(a7|a5|b5|b7)/.test(r)) return 'high';
  if (/arc|iris\s?xe|iris\(r\)\s?xe/.test(r)) return 'mid';
  if (/intel|uhd|hd graphics/.test(r)) return 'low';
  // Apple
  if (/apple m[1-9]\s?(max|ultra)/.test(r)) return 'ultra';
  if (/apple m[2-9]\s?pro|apple m[3-9]/.test(r)) return 'high';
  if (/apple (m[1-9]|gpu)/.test(r)) return 'mid';
  // mobile
  if (/adreno\s?(7[3-9]\d|8\d\d)|mali-g7[1-9]|mali-g[89]\d|immortalis|xclipse/.test(r)) return 'mid';
  if (/adreno|mali|powervr|videocore/.test(r)) return 'low';
  // unknown: decide by limits
  if ((input.maxTextureSize ?? 0) >= 16384) return 'mid';
  return 'low';
}

let cached: GpuInfo | null = null;

/** Synchronous WebGL probe (cached). Safe to call during SSR: returns a conservative 'low' record. */
export function detectGpu(): GpuInfo {
  if (cached) return cached;
  const fallback: GpuInfo = { vendor: '', renderer: 'unknown', webgl2: false, webgpu: false, maxTextureSize: 0, floatTargets: false, software: false, tier: 'low' };
  if (typeof document === 'undefined') return fallback;
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2', { powerPreference: 'high-performance' }) as WebGL2RenderingContext | null;
    if (!gl) return (cached = fallback);
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    const renderer = String(dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
    const vendor = String(dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : gl.getParameter(gl.VENDOR));
    const maxTextureSize = Number(gl.getParameter(gl.MAX_TEXTURE_SIZE)) || 0;
    const floatTargets = !!gl.getExtension('EXT_color_buffer_float') && !!gl.getExtension('EXT_float_blend');
    const software = SOFTWARE.test(renderer);
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    const nav = navigator as Navigator & { deviceMemory?: number; gpu?: unknown };
    cached = {
      vendor, renderer, webgl2: true, webgpu: !!nav.gpu, maxTextureSize, floatTargets, software,
      tier: classifyGpu({ renderer, vendor, maxTextureSize, software, webgl2: true }),
      deviceMemoryGb: nav.deviceMemory, cores: nav.hardwareConcurrency,
    };
    return cached;
  } catch {
    return (cached = fallback);
  }
}

/** Adds WebGPU adapter details when available (some browsers mask the WebGL string but not this). */
export async function detectGpuAsync(): Promise<GpuInfo> {
  const base = detectGpu();
  const nav = (typeof navigator !== 'undefined' ? navigator : undefined) as (Navigator & { gpu?: { requestAdapter: (o?: object) => Promise<{ info?: { vendor?: string; architecture?: string; description?: string } } | null> } }) | undefined;
  if (!nav?.gpu) return base;
  try {
    const adapter = await nav.gpu.requestAdapter({ powerPreference: 'high-performance' });
    const info = adapter?.info;
    if (!info) return base;
    const desc = [info.vendor, info.architecture, info.description].filter(Boolean).join(' ');
    if (!desc) return base;
    const tierWebGpu = classifyGpu({ renderer: desc, maxTextureSize: base.maxTextureSize, software: base.software, webgl2: base.webgl2 });
    const order: GpuTier[] = ['low', 'mid', 'high', 'ultra'];
    // trust the more specific answer: take the higher tier only when WebGL was masked/unknown
    const masked = /unknown|angle \(.*\)$/i.test(base.renderer) && !/(nvidia|amd|radeon|intel|apple)/i.test(base.renderer);
    const tier = masked && order.indexOf(tierWebGpu) > order.indexOf(base.tier) ? tierWebGpu : base.tier;
    cached = { ...base, webgpu: true, tier, renderer: base.renderer === 'unknown' ? desc : base.renderer };
    return cached;
  } catch {
    return base;
  }
}

/** Short label like "NVIDIA GeForce RTX 4070" from an ANGLE string. */
export function shortGpuName(renderer: string): string {
  const m = renderer.match(/ANGLE \([^,]*,\s*([^,(]+?)(?:\s*\(0x[0-9a-f]+\))?\s*(?:Direct3D|OpenGL|Vulkan|Metal|,|\))/i);
  return (m ? m[1] : renderer).trim().slice(0, 64);
}
