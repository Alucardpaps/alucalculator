'use client';
/**
 * MEP Studio ↔ AeGiS: optional AI reading of a building brief.
 *
 * Runs on the user's own AI connection (src/lib/ai). The model only extracts
 * INPUT fields as JSON; the deterministic parser runs first and the result is
 * range-checked against SPEC_LIMITS, so a hallucinated value can never become a
 * design number. Without a connection the offline parser is used as-is.
 */
import { streamChat, puterIsSignedIn } from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
import { SPEC_LIMITS } from './engine';
import type { BuildingSpec } from './engine/types';
import { parseBuildingBrief, type BriefParse } from './briefParser';

const AI_FIELDS: (keyof BuildingSpec)[] = [
  'use', 'floors', 'floorArea_m2', 'planAspect', 'floorHeight_m', 'clearHeight_m', 'glazingRatio',
  'winterOutdoor_c', 'summerOutdoor_c', 'heatRecovery', 'shaftArea_m2', 'mainsPressure_bar', 'hazardClass',
];

const SYSTEM = `You extract building-services design INPUTS from a brief. Reply with ONE JSON object only, no prose.
Allowed keys (omit any not stated or clearly implied by the text):
use: "office"|"hotel"|"retail"|"residential"; floors: integer; floorArea_m2: gross area of ONE storey (divide a stated total by floors);
planAspect: length/width; floorHeight_m; clearHeight_m; glazingRatio: 0..0.9; winterOutdoor_c; summerOutdoor_c: design outdoor temperatures;
heatRecovery: 0..0.9; shaftArea_m2; mainsPressure_bar; hazardClass: "LH"|"OH1"|"OH2"|"OH3"|"OH4".
For a named city you may give its usual design outdoor temperatures. Never invent sizes or results.`;

export async function readBriefWithAi(text: string, base: BuildingSpec, signal?: AbortSignal): Promise<BriefParse & { usedAi: boolean }> {
  const offline = parseBuildingBrief(text, base);
  // The deterministic parser is enough when it found the core of the brief.
  const core: (keyof BuildingSpec)[] = ['use', 'floors', 'floorArea_m2'];
  if (core.every((k) => offline.recognized.includes(k))) return { ...offline, usedAi: false };
  const conn = getActiveConnection();
  if (!conn.ready) return { ...offline, usedAi: false };
  // Never pop a sign-in / consent window from here: Puter is used only when already signed in.
  if (conn.provider === 'puter' && !(await puterIsSignedIn())) return { ...offline, usedAi: false };

  let raw = '';
  try {
    raw = await streamChat({
      ...conn,
      messages: [
        { role: 'system', content: SYSTEM },
        { role: 'user', content: text },
      ],
      temperature: 0,
      maxTokens: 400,
      signal,
    });
  } catch {
    return { ...offline, usedAi: false };
  }
  const m = raw.match(/\{[\s\S]*\}/);
  if (!m) return { ...offline, usedAi: false };
  let obj: Record<string, unknown>;
  try {
    obj = JSON.parse(m[0]);
  } catch {
    return { ...offline, usedAi: false };
  }

  const spec: BuildingSpec = { ...offline.spec };
  const recognized = [...offline.recognized];
  const rejected = [...offline.rejected];
  for (const key of AI_FIELDS) {
    if (!(key in obj)) continue;
    const v = obj[key];
    if (key === 'use') {
      if (v === 'office' || v === 'hotel' || v === 'retail' || v === 'residential') spec.use = v;
      else continue;
    } else if (key === 'hazardClass') {
      if (typeof v === 'string' && /^(LH|OH[1-4])$/.test(v)) spec.hazardClass = v as BuildingSpec['hazardClass'];
      else continue;
    } else {
      const n = typeof v === 'number' ? v : NaN;
      const lim = SPEC_LIMITS[key];
      if (!Number.isFinite(n) || (lim && (n < lim[0] || n > lim[1]))) {
        rejected.push(`AI ${String(key)}=${String(v)}`);
        continue;
      }
      (spec as unknown as Record<string, number>)[key] = key === 'floors' ? Math.round(n) : n;
    }
    if (!recognized.includes(key)) recognized.push(key);
  }
  return { spec, recognized, rejected, usedAi: true };
}
