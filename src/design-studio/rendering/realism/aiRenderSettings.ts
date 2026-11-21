/**
 * "AI best settings": asks the user's in-browser AI connection (src/lib/ai — no server route,
 * no bundled keys) for a render preset plus material / lighting tweaks as JSON, validates it with
 * validateProposal() and falls back to heuristicSettings() when AI is off, fails or answers
 * something unusable. The caller applies the result; nothing here mutates stores.
 */

import { streamChat } from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
import { RENDER_MATERIALS } from '../materials/renderMaterialLibrary';
import { BACKGROUNDS } from '../render/backgroundCatalog';
import type { GpuInfo } from './gpuInfo';
import { extractJsonObject, heuristicSettings, validateProposal, type SceneStats, type SettingsProposal } from './qualityPresets';

export interface AiPartSummary { id: string; name: string; kind: string; materialId: string; family: string | null }

export function buildRenderSettingsPrompt(stats: SceneStats, gpu: GpuInfo, parts: AiPartSummary[]): string {
  const mats = RENDER_MATERIALS.map((m) => `${m.id} (${m.name})`).join(', ');
  const partLines = parts.slice(0, 60).map((p) => `- ${p.id}: "${p.name.slice(0, 60)}" kind=${p.kind} current=${p.materialId}${p.family ? ` family=${p.family}` : ''}`).join('\n');
  return `Pick realistic render settings for a mechanical CAD scene rendered by a WebGL path tracer in the browser.

GPU: ${gpu.renderer} (tier ${gpu.tier}, webgpu=${gpu.webgpu}, float targets=${gpu.floatTargets})
Scene: ${stats.parts} parts, ${stats.triangles} triangles, size ${Math.round(stats.sizeMm)} mm, transparent=${stats.hasTransparent}
Materials in use: ${stats.materials.join(', ') || 'none'}
Parts:
${partLines}

Allowed material ids: ${mats}
Background ids (environment): ${BACKGROUNDS.map((b) => `${b.id} (${b.name}, ${b.kind})`).join(", ")}
Pick a background that flatters the material and size: polished metal → showroom, machined/brushed metal → workshop, cast iron or big machines → factory, glass/clear → beach or day, plastics/paint → living-room, neutral catalogue shots → studio or a cyclorama. Scene backgrounds normally use backdrop "environment" with props true.

Reply with ONE JSON object only, no prose:
{
  "preset": "draft" | "balanced" | "high" | "ultra",
  "render": { "samples": 16-4000, "bounces": 1-16, "transmissiveBounces": 1-16, "renderScale": 0.25-1, "denoise": true|false, "denoiseIterations": 1-6, "denoiseStrength": 0-1, "environment": one of the background ids below, "envIntensity": 0.1-4, "envRotation": degrees, "ground": "none"|"matte"|"glossy"|"shadow", "backdrop": "light"|"dark"|"environment", "props": true|false (show the background scene geometry), "backgroundBlur": 0-1, "dof": true|false, "fStop": 1.2-22, "toneMapping": "aces"|"agx"|"neutral", "exposure": 0.2-4 },
  "live": { "enabled": true, "ssao": true|false, "contactShadows": true|false, "envIntensity": 0.1-4, "exposure": 0.2-4 },
  "materials": [ { "partId": "<id from the list>", "materialId": "<allowed id>", "tint": "#rrggbb (only paint/plastic)" } ],
  "rationale": "one short sentence"
}
Only suggest a material for a part when its name or kind makes the material obvious (e.g. bolts → zinc-plated or black-oxide steel, seals → rubber, housings → cast iron or cast aluminium). Keep the preset within what the GPU tier can render in under a minute.`;
}

export interface AiSettingsResult {
  proposal: SettingsProposal;
  /** Why the heuristic was used, when it was. */
  fallbackReason?: 'not-connected' | 'error' | 'invalid';
  error?: string;
}

export async function proposeRenderSettings(stats: SceneStats, gpu: GpuInfo, parts: AiPartSummary[], signal?: AbortSignal, timeoutMs = 25000): Promise<AiSettingsResult> {
  const fallback = heuristicSettings(stats, gpu);
  const conn = getActiveConnection();
  if (!conn.ready) return { proposal: fallback, fallbackReason: 'not-connected' };
  let raw = '';
  // a provider that never answers (sign-in popup blocked, offline) must not leave the button spinning
  const ctrl = new AbortController();
  const onAbort = () => ctrl.abort();
  signal?.addEventListener('abort', onAbort);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeout = new Promise<never>((_, reject) => { timer = setTimeout(() => { ctrl.abort(); reject(new Error('timeout')); }, timeoutMs); });
  try {
    await Promise.race([
      streamChat({
        provider: conn.provider,
        model: conn.model,
        apiKey: conn.apiKey,
        baseUrl: conn.baseUrl,
        temperature: 0.2,
        maxTokens: 1200,
        signal: ctrl.signal,
        messages: [
          { role: 'system', content: 'You are a product-visualisation lighting technical director. Answer with strictly valid JSON only.' },
          { role: 'user', content: buildRenderSettingsPrompt(stats, gpu, parts) },
        ],
        onDelta: (d) => { raw += d; },
      }),
      timeout,
    ]);
  } catch (e) {
    return { proposal: fallback, fallbackReason: 'error', error: e instanceof Error ? e.message : String(e) };
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onAbort);
  }
  const proposal = validateProposal(extractJsonObject(raw), new Set(parts.map((p) => p.id)), gpu);
  if (!proposal) return { proposal: fallback, fallbackReason: 'invalid' };
  return { proposal };
}
