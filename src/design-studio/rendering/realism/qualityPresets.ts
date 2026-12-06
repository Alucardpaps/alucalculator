/**
 * Render quality presets, the heuristic "best settings" picker and the validator for AI-proposed
 * settings. Pure (no three / DOM) so it is unit-tested in node.
 *
 * Heuristic Tier: preset values tuned on desktop and integrated GPUs; sample counts follow the
 * usual path-tracing convergence rule of thumb (noise ∝ 1/√samples, so 4× samples halve noise).
 */

import type { GpuInfo, GpuTier } from './gpuInfo';
import { getRenderMaterial } from '../materials/renderMaterialLibrary';
import { getBackground, pickBackground } from '../render/backgroundCatalog';

export type QualityPresetId = 'draft' | 'balanced' | 'high' | 'ultra';
export type EnvironmentId =
  | 'studio' | 'softbox' | 'overcast' | 'sunset'
  | 'day' | 'night' | 'beach' | 'factory' | 'workshop' | 'living-room' | 'showroom'
  | 'cyc-white' | 'cyc-grey' | 'cyc-black';
/** shadow = matte floor coloured to match the environment's ground (approximate shadow catcher). */
export type GroundId = 'none' | 'matte' | 'glossy' | 'shadow';
export type BackdropId = 'light' | 'dark' | 'environment';
export type ToneMappingId = 'aces' | 'agx' | 'neutral';

export interface LiveRealism {
  /** Realistic materials + environment reflections in the interactive viewport. */
  enabled: boolean;
  toneMapping: ToneMappingId;
  exposure: number;
  envIntensity: number;
  /** Screen-space ambient occlusion (GTAO). */
  ssao: boolean;
  contactShadows: boolean;
  /** Device-pixel-ratio cap for the live canvas. */
  maxDpr: number;
}

export interface PathTraceSettings {
  /** Stop accumulating at this many samples per pixel. */
  samples: number;
  bounces: number;
  transmissiveBounces: number;
  /** 0.25…1 — trace at a fraction of the output size, then edge-aware upscale. */
  renderScale: number;
  /** Tiles per axis (smaller GPU work units keep the browser responsive). */
  tiles: number;
  denoise: boolean;
  /** À-trous iterations of the edge-aware denoiser (each doubles the footprint). */
  denoiseIterations: number;
  /** 0..1 — colour edge-stopping softness. */
  denoiseStrength: number;
  environment: EnvironmentId;
  envIntensity: number;
  /** Environment rotation in degrees (moves the key light around the part). */
  envRotation: number;
  ground: GroundId;
  /** Background behind the subject: plain light / dark cyclorama or the environment itself. */
  backdrop: BackdropId;
  /** Show the background scene's geometry (factory columns, workbench, sofa…) in the render. */
  props: boolean;
  /** 0..1 blur of the environment when it is the visible backdrop (bokeh-like softness). */
  backgroundBlur: number;
  dof: boolean;
  fStop: number;
  toneMapping: ToneMappingId;
  exposure: number;
  /** Output size for PNG export. */
  width: number;
  height: number;
}

export interface RealismSettings {
  preset: QualityPresetId;
  live: LiveRealism;
  render: PathTraceSettings;
}

const BASE_RENDER: PathTraceSettings = {
  samples: 256, bounces: 6, transmissiveBounces: 8, renderScale: 1, tiles: 2,
  denoise: true, denoiseIterations: 4, denoiseStrength: 0.5,
  environment: 'studio', envIntensity: 1, envRotation: 30, ground: 'matte', backdrop: 'light', props: true, backgroundBlur: 0.1,
  dof: false, fStop: 4, toneMapping: 'agx', exposure: 1, width: 1920, height: 1080,
};

const BASE_LIVE: LiveRealism = { enabled: false, toneMapping: 'agx', exposure: 1, envIntensity: 1, ssao: false, contactShadows: true, maxDpr: 1.5 };

export const QUALITY_PRESETS: Record<QualityPresetId, { live: LiveRealism; render: PathTraceSettings }> = {
  draft: {
    live: { ...BASE_LIVE, ssao: false, contactShadows: false, maxDpr: 1 },
    render: { ...BASE_RENDER, samples: 64, bounces: 3, transmissiveBounces: 4, renderScale: 0.5, tiles: 1, denoiseIterations: 5, denoiseStrength: 0.7, width: 1280, height: 720 },
  },
  balanced: {
    live: { ...BASE_LIVE, ssao: true, contactShadows: true, maxDpr: 1.5 },
    render: { ...BASE_RENDER, samples: 192, bounces: 5, renderScale: 0.75, tiles: 2, denoiseIterations: 4, denoiseStrength: 0.55 },
  },
  high: {
    live: { ...BASE_LIVE, ssao: true, contactShadows: true, maxDpr: 2 },
    render: { ...BASE_RENDER, samples: 512, bounces: 8, renderScale: 1, tiles: 2, denoiseIterations: 4, denoiseStrength: 0.45 },
  },
  ultra: {
    live: { ...BASE_LIVE, ssao: true, contactShadows: true, maxDpr: 2 },
    render: { ...BASE_RENDER, samples: 1500, bounces: 12, transmissiveBounces: 12, renderScale: 1, tiles: 3, denoiseIterations: 3, denoiseStrength: 0.35, width: 2560, height: 1440 },
  },
};

export const TIER_PRESET: Record<GpuTier, QualityPresetId> = { low: 'draft', mid: 'balanced', high: 'high', ultra: 'ultra' };

export function presetSettings(id: QualityPresetId, keep?: Partial<Pick<PathTraceSettings, 'width' | 'height' | 'environment' | 'ground' | 'backdrop' | 'props' | 'backgroundBlur' | 'dof' | 'fStop' | 'envRotation'>>): RealismSettings {
  const p = QUALITY_PRESETS[id];
  return { preset: id, live: { ...p.live }, render: { ...p.render, ...(keep ?? {}) } };
}

export interface SceneStats {
  parts: number;
  triangles: number;
  /** Bounding-box diagonal in mm. */
  sizeMm: number;
  /** Render material ids used (deduplicated). */
  materials: string[];
  hasTransparent: boolean;
}

export interface MaterialSuggestion { partId: string; materialId: string; tint?: string }

export interface SettingsProposal {
  preset: QualityPresetId;
  render: Partial<PathTraceSettings>;
  live: Partial<LiveRealism>;
  materials: MaterialSuggestion[];
  rationale: string;
  source: 'ai' | 'heuristic';
}

/**
 * Deterministic fallback used when AI is not connected or returns something unusable.
 * Picks the GPU tier preset, then trades samples against scene size and turns on what the scene
 * needs (more transmissive bounces for glass, DoF off for large assemblies).
 */
export function heuristicSettings(stats: SceneStats, gpu: Pick<GpuInfo, 'tier' | 'floatTargets' | 'software'>): SettingsProposal {
  let preset = TIER_PRESET[gpu.tier];
  if (!gpu.floatTargets || gpu.software) preset = 'draft';
  // very heavy scenes: one step down (BVH build + per-sample cost scale with triangle count)
  const order: QualityPresetId[] = ['draft', 'balanced', 'high', 'ultra'];
  if (stats.triangles > 3_000_000 && preset !== 'draft') preset = order[order.indexOf(preset) - 1];
  const base = QUALITY_PRESETS[preset].render;
  const render: Partial<PathTraceSettings> = {};
  const why: string[] = [`GPU tier ${gpu.tier} → ${preset}`];
  if (stats.hasTransparent || stats.materials.some((m) => (getRenderMaterial(m)?.transmission ?? 0) > 0)) {
    render.transmissiveBounces = Math.max(base.transmissiveBounces, 10);
    render.bounces = Math.max(base.bounces, 6);
    why.push('glass/clear parts → more transmissive bounces');
  }
  // background that suits the material and size (backgroundCatalog.ts)
  const bg = pickBackground(stats);
  const def = getBackground(bg.id);
  render.environment = bg.id;
  render.backdrop = def.backdrop;
  render.props = def.hasProps;
  render.exposure = def.exposure;
  render.envRotation = def.rotation;
  render.backgroundBlur = def.blur;
  why.push(bg.why);
  // a single part or small assembly reads better with shallow depth of field
  render.dof = stats.parts <= 3 && stats.sizeMm < 400;
  if (render.dof) { render.fStop = 5.6; why.push('small subject → light depth of field'); }
  render.ground = def.ground;
  return { preset, render, live: { enabled: true }, materials: [], rationale: why.join('; '), source: 'heuristic' };
}

const PRESET_IDS: QualityPresetId[] = ['draft', 'balanced', 'high', 'ultra'];
const ENV_IDS: EnvironmentId[] = ['studio', 'softbox', 'overcast', 'sunset', 'day', 'night', 'beach', 'factory', 'workshop', 'living-room', 'showroom', 'cyc-white', 'cyc-grey', 'cyc-black'];
const GROUND_IDS: GroundId[] = ['none', 'matte', 'glossy', 'shadow'];
const BACKDROP_IDS: BackdropId[] = ['light', 'dark', 'environment'];
const TONE_IDS: ToneMappingId[] = ['aces', 'agx', 'neutral'];

const clamp = (v: unknown, lo: number, hi: number): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : undefined;

/** Extracts the first JSON object from model text (fenced or bare). */
export function extractJsonObject(text: string): unknown {
  const fenced = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fenced ? fenced[1] : text;
  const start = body.indexOf('{');
  if (start < 0) return null;
  let depth = 0, inStr = false, esc = false;
  for (let i = start; i < body.length; i++) {
    const ch = body[i];
    if (inStr) { if (esc) esc = false; else if (ch === '\\') esc = true; else if (ch === '"') inStr = false; continue; }
    if (ch === '"') inStr = true;
    else if (ch === '{') depth++;
    else if (ch === '}' && --depth === 0) {
      try { return JSON.parse(body.slice(start, i + 1)); } catch { return null; }
    }
  }
  return null;
}

/**
 * Validates an AI proposal: unknown keys dropped, numbers clamped to safe ranges, enum values
 * checked, material suggestions only for existing parts and known presets. Returns null when the
 * proposal has no usable preset.
 */
export function validateProposal(raw: unknown, partIds: ReadonlySet<string>, gpu: Pick<GpuInfo, 'tier'>): SettingsProposal | null {
  if (!raw || typeof raw !== 'object') return null;
  const o = raw as Record<string, unknown>;
  if (typeof o.preset !== 'string' || !PRESET_IDS.includes(o.preset as QualityPresetId)) return null;
  let preset = o.preset as QualityPresetId;
  // never above what the GPU tier allows by more than one step
  const cap = PRESET_IDS.indexOf(TIER_PRESET[gpu.tier]) + 1;
  if (PRESET_IDS.indexOf(preset) > cap) preset = PRESET_IDS[Math.min(cap, PRESET_IDS.length - 1)];

  const r = (o.render && typeof o.render === 'object' ? o.render : {}) as Record<string, unknown>;
  const render: Partial<PathTraceSettings> = {};
  const set = <K extends keyof PathTraceSettings>(k: K, v: PathTraceSettings[K] | undefined) => { if (v !== undefined) render[k] = v; };
  set('samples', clamp(r.samples, 16, 4000) !== undefined ? Math.round(clamp(r.samples, 16, 4000)!) : undefined);
  set('bounces', clamp(r.bounces, 1, 16) !== undefined ? Math.round(clamp(r.bounces, 1, 16)!) : undefined);
  set('transmissiveBounces', clamp(r.transmissiveBounces, 1, 16) !== undefined ? Math.round(clamp(r.transmissiveBounces, 1, 16)!) : undefined);
  set('renderScale', clamp(r.renderScale, 0.25, 1));
  set('denoiseIterations', clamp(r.denoiseIterations, 1, 6) !== undefined ? Math.round(clamp(r.denoiseIterations, 1, 6)!) : undefined);
  set('denoiseStrength', clamp(r.denoiseStrength, 0, 1));
  set('envIntensity', clamp(r.envIntensity, 0.1, 4));
  set('envRotation', clamp(r.envRotation, -360, 360));
  set('fStop', clamp(r.fStop, 1.2, 22));
  set('exposure', clamp(r.exposure, 0.2, 4));
  if (typeof r.denoise === 'boolean') render.denoise = r.denoise;
  if (typeof r.dof === 'boolean') render.dof = r.dof;
  if (typeof r.props === 'boolean') render.props = r.props;
  set('backgroundBlur', clamp(r.backgroundBlur, 0, 1));
  if (typeof r.environment === 'string' && ENV_IDS.includes(r.environment as EnvironmentId)) render.environment = r.environment as EnvironmentId;
  if (typeof r.ground === 'string' && GROUND_IDS.includes(r.ground as GroundId)) render.ground = r.ground as GroundId;
  if (typeof r.backdrop === 'string' && BACKDROP_IDS.includes(r.backdrop as BackdropId)) render.backdrop = r.backdrop as BackdropId;
  if (typeof r.toneMapping === 'string' && TONE_IDS.includes(r.toneMapping as ToneMappingId)) render.toneMapping = r.toneMapping as ToneMappingId;

  const l = (o.live && typeof o.live === 'object' ? o.live : {}) as Record<string, unknown>;
  const live: Partial<LiveRealism> = {};
  if (typeof l.enabled === 'boolean') live.enabled = l.enabled;
  if (typeof l.ssao === 'boolean') live.ssao = l.ssao;
  if (typeof l.contactShadows === 'boolean') live.contactShadows = l.contactShadows;
  const ei = clamp(l.envIntensity, 0.1, 4); if (ei !== undefined) live.envIntensity = ei;
  const ex = clamp(l.exposure, 0.2, 4); if (ex !== undefined) live.exposure = ex;
  if (typeof l.toneMapping === 'string' && TONE_IDS.includes(l.toneMapping as ToneMappingId)) live.toneMapping = l.toneMapping as ToneMappingId;

  const materials: MaterialSuggestion[] = [];
  if (Array.isArray(o.materials)) {
    for (const m of o.materials.slice(0, 200)) {
      if (!m || typeof m !== 'object') continue;
      const mm = m as Record<string, unknown>;
      if (typeof mm.partId !== 'string' || !partIds.has(mm.partId)) continue;
      if (typeof mm.materialId !== 'string' || !getRenderMaterial(mm.materialId)) continue;
      const s: MaterialSuggestion = { partId: mm.partId, materialId: mm.materialId };
      if (typeof mm.tint === 'string' && /^#[0-9a-f]{6}$/i.test(mm.tint)) s.tint = mm.tint;
      materials.push(s);
    }
  }
  const rationale = typeof o.rationale === 'string' ? o.rationale.slice(0, 400) : '';
  return { preset, render, live, materials, rationale, source: 'ai' };
}

/** Merges a proposal into current settings (preset first, then the explicit overrides). */
export function applyProposal(current: RealismSettings, p: SettingsProposal): RealismSettings {
  const base = presetSettings(p.preset, { width: current.render.width, height: current.render.height });
  return { preset: p.preset, live: { ...base.live, ...p.live, enabled: p.live.enabled ?? true }, render: { ...base.render, ...p.render } };
}
