/**
 * Viewport appearance (PBR metalness / roughness) per material family, for the default "solid"
 * render mode. Purely visual presets — not engineering data — chosen so metals read as metals
 * under the local room environment map (see ViewportEnvironment). Family comes from
 * resolvePartMaterial() (materialId, part name or kind).
 */

import { resolvePartMaterial, type PartMaterialFamily } from '../partMaterial';

export interface Appearance {
  metalness: number;
  roughness: number;
}

/** Visual presets (Heuristic: tuned by eye, no physical measurement behind them). */
export const FAMILY_APPEARANCE: Record<PartMaterialFamily, Appearance> = {
  aluminum: { metalness: 0.85, roughness: 0.38 },
  steel: { metalness: 0.8, roughness: 0.45 },
  stainless: { metalness: 0.9, roughness: 0.28 },
  'cast-iron': { metalness: 0.55, roughness: 0.7 },
  titanium: { metalness: 0.8, roughness: 0.4 },
  'copper-brass': { metalness: 0.9, roughness: 0.32 },
  polymer: { metalness: 0.0, roughness: 0.55 },
};

/** Appearance used when nothing identifies the material (the previous fixed look). */
export const NEUTRAL_APPEARANCE: Appearance = { metalness: 0.2, roughness: 0.3 };

const cache = new Map<string, Appearance>();

/** Cached per (name, kind, materialId): render code calls this every frame for every part. */
export function appearanceFor(part: { name?: string; kind?: string; materialId?: string }): Appearance {
  const key = `${part.name ?? ''}|${part.kind ?? ''}|${part.materialId ?? ''}`;
  let a = cache.get(key);
  if (!a) {
    const spec = resolvePartMaterial(part);
    a = spec.source === 'default' ? NEUTRAL_APPEARANCE : FAMILY_APPEARANCE[spec.family] ?? NEUTRAL_APPEARANCE;
    if (cache.size > 2000) cache.clear();
    cache.set(key, a);
  }
  return a;
}
