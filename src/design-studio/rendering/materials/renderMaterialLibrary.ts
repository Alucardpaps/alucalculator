/**
 * Render material library: physically based appearance presets for parts and faces.
 *
 * Appearance only — no density or strength data lives here. Each preset names the material
 * family it belongs to and, where one exists, the engineering material id used by
 * resolvePartMaterial() (partMaterial.ts) so mass properties keep coming from the existing
 * density tables (DENSITY_CATALOG / canonical materials). Assigning a preset of another family
 * moves the part's materialId to `engineeringMaterialId`; a preset of the same family keeps the
 * part's grade (a 7075 part can look brushed without becoming 6061).
 *
 * Scientific Tier: base reflectance (F0 / albedo) values follow published measured data for
 * metals in linear sRGB (Physically Based reference charts, e.g. "Real-Time Rendering" 4th ed.
 * table 9.2 and the Disney/Unreal PBR conventions: Al ≈ 0.91/0.92/0.92, Fe ≈ 0.56/0.57/0.58,
 * Cu ≈ 0.95/0.64/0.54, Au-brass ≈ 0.91/0.78/0.42). Roughness, clearcoat and texture strength
 * are Heuristic (tuned by eye against reference photographs of machined parts).
 */

import { resolvePartMaterial, type PartMaterialFamily } from '../../partMaterial';

export type ProceduralTextureKind = 'none' | 'brushed' | 'knurl' | 'cast' | 'bead' | 'orange-peel' | 'grain';

export type RenderMaterialGroup = 'aluminium' | 'steel' | 'iron' | 'copper' | 'polymer' | 'elastomer' | 'glass' | 'coating';

export interface RenderMaterialPreset {
  id: string;
  /** English display name (t12 key). */
  name: string;
  /** Turkish display name. */
  nameTr: string;
  group: RenderMaterialGroup;
  /** Linear-sRGB base colour as a hex string (material data, not a UI colour). */
  baseColor: string;
  metalness: number;
  roughness: number;
  clearcoat?: number;
  clearcoatRoughness?: number;
  /** 0..1 — glass / clear plastics. */
  transmission?: number;
  ior?: number;
  thickness?: number;
  /** Specular tint strength for dielectrics (0..1). */
  specularIntensity?: number;
  sheen?: number;
  texture: ProceduralTextureKind;
  /** Texture repeat in mm per tile. */
  textureScaleMm: number;
  /** 0..1 strength of the roughness / bump variation. */
  textureStrength: number;
  /** Paint and plastics accept a user colour; metals keep their measured base colour. */
  tintable: boolean;
  family: PartMaterialFamily | null;
  /** Engineering material id understood by resolvePartMaterial(); null = appearance only. */
  engineeringMaterialId: string | null;
}

export const RENDER_MATERIALS: readonly RenderMaterialPreset[] = [
  // ── aluminium ─────────────────────────────────────────────
  { id: 'al-anodised-clear', name: 'Anodised aluminium (clear)', nameTr: 'Eloksal alüminyum (natürel)', group: 'aluminium', baseColor: '#c9ccd0', metalness: 1, roughness: 0.32, texture: 'bead', textureScaleMm: 20, textureStrength: 0.35, tintable: false, family: 'aluminum', engineeringMaterialId: 'al-6061-t6' },
  { id: 'al-anodised-black', name: 'Anodised aluminium (black)', nameTr: 'Eloksal alüminyum (siyah)', group: 'aluminium', baseColor: '#1b1c1e', metalness: 0.75, roughness: 0.38, clearcoat: 0.25, clearcoatRoughness: 0.35, texture: 'bead', textureScaleMm: 20, textureStrength: 0.3, tintable: false, family: 'aluminum', engineeringMaterialId: 'al-6061-t6' },
  { id: 'al-anodised-colour', name: 'Anodised aluminium (colour)', nameTr: 'Eloksal alüminyum (renkli)', group: 'aluminium', baseColor: '#2f6fb8', metalness: 0.85, roughness: 0.34, clearcoat: 0.2, texture: 'bead', textureScaleMm: 20, textureStrength: 0.3, tintable: true, family: 'aluminum', engineeringMaterialId: 'al-6061-t6' },
  { id: 'al-brushed', name: 'Brushed aluminium', nameTr: 'Fırçalanmış alüminyum', group: 'aluminium', baseColor: '#d2d5d8', metalness: 1, roughness: 0.28, texture: 'brushed', textureScaleMm: 40, textureStrength: 0.7, tintable: false, family: 'aluminum', engineeringMaterialId: 'al-6061-t6' },
  { id: 'al-machined', name: 'Machined aluminium', nameTr: 'Talaşlı işlenmiş alüminyum', group: 'aluminium', baseColor: '#d6d8db', metalness: 1, roughness: 0.18, texture: 'none', textureScaleMm: 30, textureStrength: 0, tintable: false, family: 'aluminum', engineeringMaterialId: 'al-6061-t6' },
  { id: 'al-cast', name: 'Cast aluminium', nameTr: 'Döküm alüminyum', group: 'aluminium', baseColor: '#a9adb1', metalness: 0.9, roughness: 0.62, texture: 'cast', textureScaleMm: 25, textureStrength: 0.8, tintable: false, family: 'aluminum', engineeringMaterialId: 'al-6061-t6' },
  // ── steel ─────────────────────────────────────────────────
  { id: 'ss-brushed', name: 'Stainless steel (brushed)', nameTr: 'Paslanmaz çelik (fırçalı)', group: 'steel', baseColor: '#b4b6b8', metalness: 1, roughness: 0.3, texture: 'brushed', textureScaleMm: 35, textureStrength: 0.65, tintable: false, family: 'stainless', engineeringMaterialId: 'steel-304' },
  { id: 'ss-polished', name: 'Stainless steel (polished)', nameTr: 'Paslanmaz çelik (parlak)', group: 'steel', baseColor: '#c4c5c7', metalness: 1, roughness: 0.07, texture: 'none', textureScaleMm: 30, textureStrength: 0, tintable: false, family: 'stainless', engineeringMaterialId: 'steel-304' },
  { id: 'steel-mild', name: 'Mild steel (bright)', nameTr: 'Yapı çeliği (parlak)', group: 'steel', baseColor: '#8f9194', metalness: 1, roughness: 0.42, texture: 'bead', textureScaleMm: 25, textureStrength: 0.4, tintable: false, family: 'steel', engineeringMaterialId: 'steel-s235' },
  { id: 'steel-black-oxide', name: 'Black-oxide steel', nameTr: 'Siyah oksit çelik', group: 'steel', baseColor: '#26272a', metalness: 0.8, roughness: 0.45, clearcoat: 0.3, clearcoatRoughness: 0.4, texture: 'bead', textureScaleMm: 20, textureStrength: 0.3, tintable: false, family: 'steel', engineeringMaterialId: 'steel-c45' },
  { id: 'steel-zinc', name: 'Zinc-plated steel', nameTr: 'Çinko kaplı çelik', group: 'steel', baseColor: '#b7bcc2', metalness: 1, roughness: 0.35, texture: 'bead', textureScaleMm: 15, textureStrength: 0.35, tintable: false, family: 'steel', engineeringMaterialId: 'steel-s235' },
  { id: 'steel-knurled', name: 'Knurled steel', nameTr: 'Tırtıllı çelik', group: 'steel', baseColor: '#9a9c9f', metalness: 1, roughness: 0.38, texture: 'knurl', textureScaleMm: 6, textureStrength: 0.9, tintable: false, family: 'steel', engineeringMaterialId: 'steel-c45' },
  { id: 'chrome', name: 'Hard chrome', nameTr: 'Sert krom', group: 'steel', baseColor: '#d8d9db', metalness: 1, roughness: 0.04, texture: 'none', textureScaleMm: 30, textureStrength: 0, tintable: false, family: 'steel', engineeringMaterialId: 'steel-c45' },
  // ── iron ──────────────────────────────────────────────────
  { id: 'cast-iron', name: 'Cast iron (raw)', nameTr: 'Dökme demir (ham)', group: 'iron', baseColor: '#5d5f62', metalness: 0.7, roughness: 0.78, texture: 'cast', textureScaleMm: 20, textureStrength: 1, tintable: false, family: 'cast-iron', engineeringMaterialId: null },
  { id: 'cast-iron-machined', name: 'Cast iron (machined)', nameTr: 'Dökme demir (işlenmiş)', group: 'iron', baseColor: '#76787b', metalness: 0.85, roughness: 0.4, texture: 'bead', textureScaleMm: 15, textureStrength: 0.45, tintable: false, family: 'cast-iron', engineeringMaterialId: null },
  // ── copper alloys ─────────────────────────────────────────
  { id: 'brass', name: 'Brass', nameTr: 'Pirinç', group: 'copper', baseColor: '#e1c27a', metalness: 1, roughness: 0.25, texture: 'none', textureScaleMm: 30, textureStrength: 0, tintable: false, family: 'copper-brass', engineeringMaterialId: 'brass-c360' },
  { id: 'brass-brushed', name: 'Brass (brushed)', nameTr: 'Pirinç (fırçalı)', group: 'copper', baseColor: '#dbbb73', metalness: 1, roughness: 0.33, texture: 'brushed', textureScaleMm: 35, textureStrength: 0.6, tintable: false, family: 'copper-brass', engineeringMaterialId: 'brass-c360' },
  { id: 'copper', name: 'Copper', nameTr: 'Bakır', group: 'copper', baseColor: '#ef9e7c', metalness: 1, roughness: 0.27, texture: 'none', textureScaleMm: 30, textureStrength: 0, tintable: false, family: 'copper-brass', engineeringMaterialId: 'brass-c360' },
  // ── polymers ──────────────────────────────────────────────
  { id: 'abs', name: 'ABS plastic', nameTr: 'ABS plastik', group: 'polymer', baseColor: '#2b2d31', metalness: 0, roughness: 0.48, specularIntensity: 0.5, texture: 'grain', textureScaleMm: 8, textureStrength: 0.45, tintable: true, family: 'polymer', engineeringMaterialId: null },
  { id: 'pom', name: 'POM (acetal)', nameTr: 'POM (asetal)', group: 'polymer', baseColor: '#ecebe6', metalness: 0, roughness: 0.32, specularIntensity: 0.55, sheen: 0.15, texture: 'none', textureScaleMm: 20, textureStrength: 0, tintable: true, family: 'polymer', engineeringMaterialId: 'pom-delrin' },
  { id: 'nylon', name: 'Nylon (PA6)', nameTr: 'Naylon (PA6)', group: 'polymer', baseColor: '#e8e2cf', metalness: 0, roughness: 0.55, specularIntensity: 0.45, sheen: 0.2, texture: 'grain', textureScaleMm: 10, textureStrength: 0.3, tintable: true, family: 'polymer', engineeringMaterialId: null },
  { id: 'rubber', name: 'Rubber (NBR/EPDM)', nameTr: 'Kauçuk (NBR/EPDM)', group: 'elastomer', baseColor: '#111214', metalness: 0, roughness: 0.88, specularIntensity: 0.3, sheen: 0.3, texture: 'grain', textureScaleMm: 5, textureStrength: 0.35, tintable: true, family: null, engineeringMaterialId: null },
  { id: 'glass', name: 'Glass (clear)', nameTr: 'Cam (şeffaf)', group: 'glass', baseColor: '#ffffff', metalness: 0, roughness: 0.02, transmission: 1, ior: 1.52, thickness: 2, texture: 'none', textureScaleMm: 30, textureStrength: 0, tintable: true, family: null, engineeringMaterialId: null },
  { id: 'polycarbonate', name: 'Polycarbonate (clear)', nameTr: 'Polikarbonat (şeffaf)', group: 'glass', baseColor: '#f4f8ff', metalness: 0, roughness: 0.05, transmission: 0.95, ior: 1.585, thickness: 3, texture: 'none', textureScaleMm: 30, textureStrength: 0, tintable: true, family: 'polymer', engineeringMaterialId: null },
  // ── coatings ──────────────────────────────────────────────
  { id: 'paint-gloss', name: 'Painted (gloss)', nameTr: 'Boyalı (parlak)', group: 'coating', baseColor: '#2f5f9e', metalness: 0, roughness: 0.35, clearcoat: 1, clearcoatRoughness: 0.08, texture: 'orange-peel', textureScaleMm: 6, textureStrength: 0.25, tintable: true, family: null, engineeringMaterialId: null },
  { id: 'powder-coat', name: 'Powder coat (satin)', nameTr: 'Toz boya (saten)', group: 'coating', baseColor: '#3a3f45', metalness: 0, roughness: 0.55, clearcoat: 0.3, clearcoatRoughness: 0.5, texture: 'orange-peel', textureScaleMm: 4, textureStrength: 0.45, tintable: true, family: null, engineeringMaterialId: null },
  { id: 'paint-ral7016', name: 'Painted RAL 7016 (anthracite)', nameTr: 'Boyalı RAL 7016 (antrasit)', group: 'coating', baseColor: '#2a3036', metalness: 0, roughness: 0.5, clearcoat: 0.4, clearcoatRoughness: 0.4, texture: 'orange-peel', textureScaleMm: 4, textureStrength: 0.4, tintable: false, family: null, engineeringMaterialId: null },
];

const BY_ID = new Map(RENDER_MATERIALS.map((m) => [m.id, m]));

export function getRenderMaterial(id: string | undefined | null): RenderMaterialPreset | undefined {
  return id ? BY_ID.get(id) : undefined;
}

export const RENDER_MATERIAL_GROUPS: readonly { id: RenderMaterialGroup; name: string; nameTr: string }[] = [
  { id: 'aluminium', name: 'Aluminium', nameTr: 'Alüminyum' },
  { id: 'steel', name: 'Steel', nameTr: 'Çelik' },
  { id: 'iron', name: 'Cast iron', nameTr: 'Dökme demir' },
  { id: 'copper', name: 'Copper alloys', nameTr: 'Bakır alaşımları' },
  { id: 'polymer', name: 'Plastics', nameTr: 'Plastikler' },
  { id: 'elastomer', name: 'Rubber', nameTr: 'Kauçuk' },
  { id: 'glass', name: 'Glass & clear', nameTr: 'Cam ve şeffaf' },
  { id: 'coating', name: 'Paint & coatings', nameTr: 'Boya ve kaplamalar' },
];

/** Persisted per-part appearance (stored on DesignPart.appearance and Part Studio docs). */
export interface FaceAppearance {
  /** Seed triangle of the face region (grown by normal continuity, see faceRegions.ts). */
  seedTri: number;
  /** Seed triangle normal at assignment time — a regenerated mesh whose seed no longer matches drops the override. */
  seedNormal: [number, number, number];
  materialId: string;
  tint?: string;
}

export interface PartAppearance {
  materialId: string;
  /** User colour for tintable presets (paint, plastics, coloured anodise). */
  tint?: string;
  faces?: FaceAppearance[];
}

/** Default preset per material family when a part has no explicit appearance. */
export const FAMILY_DEFAULT_MATERIAL: Record<PartMaterialFamily, string> = {
  aluminum: 'al-anodised-clear',
  steel: 'steel-mild',
  stainless: 'ss-brushed',
  'cast-iron': 'cast-iron',
  titanium: 'ss-brushed',
  'copper-brass': 'brass',
  polymer: 'pom',
};

/**
 * Appearance used for a part: its explicit choice, otherwise the family default of its resolved
 * engineering material. Parts with nothing identifying the material get `null` — the viewport then
 * keeps the part colour the user picked (painted look) instead of guessing a metal.
 */
export function resolvePartAppearance(part: { name?: string; kind?: string; materialId?: string; appearance?: PartAppearance; color?: string }): { preset: RenderMaterialPreset; tint?: string; explicit: boolean } {
  const explicit = part.appearance ? getRenderMaterial(part.appearance.materialId) : undefined;
  if (explicit) return { preset: explicit, tint: explicit.tintable ? part.appearance?.tint : undefined, explicit: true };
  const spec = resolvePartMaterial(part);
  if (spec.source === 'default') {
    // no material information: painted in the part's own colour
    return { preset: BY_ID.get('paint-gloss')!, tint: part.color, explicit: false };
  }
  return { preset: BY_ID.get(FAMILY_DEFAULT_MATERIAL[spec.family])!, explicit: false };
}

/**
 * The part patch for assigning a preset. Keeps the engineering grade when the family is unchanged,
 * otherwise moves materialId to the preset's engineering material so mass properties follow.
 */
export function appearancePatch(
  part: { name?: string; kind?: string; materialId?: string; appearance?: PartAppearance },
  materialId: string,
  tint?: string,
): { appearance: PartAppearance; materialId?: string } {
  const preset = getRenderMaterial(materialId);
  if (!preset) throw new Error(`unknown render material ${materialId}`);
  const appearance: PartAppearance = { ...(part.appearance ?? {}), materialId, tint: preset.tintable ? tint ?? part.appearance?.tint : undefined };
  if (!appearance.tint) delete appearance.tint;
  if (!appearance.faces?.length) delete appearance.faces;
  const current = resolvePartMaterial(part);
  if (preset.engineeringMaterialId && (current.source === 'default' || current.family !== preset.family)) {
    return { appearance, materialId: preset.engineeringMaterialId };
  }
  return { appearance };
}

/** Patch adding / replacing a face override (same seed triangle replaces). */
export function faceAppearancePatch(part: { appearance?: PartAppearance; name?: string; kind?: string; materialId?: string; color?: string }, face: FaceAppearance): { appearance: PartAppearance } {
  const base = part.appearance ?? { materialId: resolvePartAppearance(part).preset.id };
  const faces = (base.faces ?? []).filter((f) => f.seedTri !== face.seedTri);
  faces.push(face);
  return { appearance: { ...base, faces } };
}

export function clearFaceAppearancePatch(part: { appearance?: PartAppearance }, seedTri?: number): { appearance?: PartAppearance } {
  if (!part.appearance) return {};
  const faces = seedTri === undefined ? [] : (part.appearance.faces ?? []).filter((f) => f.seedTri !== seedTri);
  const next: PartAppearance = { ...part.appearance, faces };
  if (!faces.length) delete next.faces;
  return { appearance: next };
}

/**
 * Part Studio mass-properties ids (lib/parametric/materials ENGINEERING_MATERIALS) → ids that
 * resolvePartMaterial() understands, so the Part Studio body gets the same family default look.
 */
const PART_STUDIO_IDS: Record<string, string> = {
  'alu-6061': 'al-6061-t6', 'alu-7075': 'al-7075-t6', 'steel-s235': 'steel-s235', 'steel-ss304': 'steel-304',
  'titanium-g5': 'titanium-gr5', 'brass-c360': 'brass-c360', 'pom-c': 'pom-delrin',
};
export function partStudioPart(doc: { name?: string; appearance?: PartAppearance }, massMaterialId: string | undefined): { id: string; name: string; kind: string; materialId?: string; appearance?: PartAppearance } {
  const mapped = massMaterialId ? PART_STUDIO_IDS[massMaterialId] : undefined;
  const copper = massMaterialId === 'copper-c110';
  return {
    id: 'body',
    name: doc.name ?? 'Part',
    kind: 'part',
    materialId: mapped,
    appearance: doc.appearance ?? (copper ? { materialId: 'copper' } : undefined),
  };
}

/** Validates an unknown value (project file, AI output) into a PartAppearance, or null. */
export function sanitizeAppearance(v: unknown): PartAppearance | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  if (typeof o.materialId !== 'string' || !BY_ID.has(o.materialId)) return null;
  const out: PartAppearance = { materialId: o.materialId };
  if (typeof o.tint === 'string' && /^#[0-9a-f]{6}$/i.test(o.tint)) out.tint = o.tint;
  if (Array.isArray(o.faces)) {
    const faces: FaceAppearance[] = [];
    for (const f of o.faces) {
      if (!f || typeof f !== 'object') continue;
      const ff = f as Record<string, unknown>;
      const n = ff.seedNormal;
      if (!Number.isInteger(ff.seedTri) || (ff.seedTri as number) < 0) continue;
      if (typeof ff.materialId !== 'string' || !BY_ID.has(ff.materialId)) continue;
      if (!Array.isArray(n) || n.length !== 3 || !n.every((x) => typeof x === 'number' && Number.isFinite(x))) continue;
      const face: FaceAppearance = { seedTri: ff.seedTri as number, seedNormal: [n[0], n[1], n[2]], materialId: ff.materialId };
      if (typeof ff.tint === 'string' && /^#[0-9a-f]{6}$/i.test(ff.tint)) face.tint = ff.tint;
      faces.push(face);
    }
    if (faces.length) out.faces = faces;
  }
  return out;
}
