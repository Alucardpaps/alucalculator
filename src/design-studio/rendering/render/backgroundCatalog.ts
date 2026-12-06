/**
 * Render backgrounds: procedural studio lighting, physical-looking skies and built interiors.
 * Pure data + the heuristic background pick (no three.js), shared by the Render view, the live
 * realistic preview, the AI prompt and the tests.
 *
 * Every background is generated in code: an analytic HDR environment (studioEnvironment.ts) that
 * lights the subject and, for scene backgrounds, real-scale props built at render time
 * (sceneProps.ts). Nothing is downloaded (CSP), so the bundle grows only by this code.
 */

import { getRenderMaterial } from '../materials/renderMaterialLibrary';
import type { BackdropId, EnvironmentId, GroundId } from '../realism/qualityPresets';

export type BackgroundKind = 'studio' | 'sky' | 'interior' | 'cyclorama';

export interface BackgroundDef {
  id: EnvironmentId;
  name: string;
  nameTr: string;
  kind: BackgroundKind;
  /** What the camera sees behind the subject by default. */
  backdrop: BackdropId;
  /** Ground used when scene props are off. */
  ground: GroundId;
  /** Has buildable scene geometry (sceneProps.ts). */
  hasProps: boolean;
  /** Suggested exposure for the scene's brightness range. */
  exposure: number;
  /** Default backdrop blur (0 keeps point lights such as street lamps crisp). */
  blur: number;
  /** Suggested default environment rotation (degrees). */
  rotation: number;
}

export const BACKGROUNDS: readonly BackgroundDef[] = [
  { id: 'studio', name: 'Studio', nameTr: 'Stüdyo', kind: 'studio', backdrop: 'light', ground: 'matte', hasProps: false, exposure: 1, rotation: 30, blur: 0.1 },
  { id: 'softbox', name: 'Softbox (dark)', nameTr: 'Softbox (karanlık)', kind: 'studio', backdrop: 'dark', ground: 'glossy', hasProps: false, exposure: 1, rotation: 0, blur: 0.1 },
  { id: 'cyc-white', name: 'Cyclorama white', nameTr: 'Sonsuz fon beyaz', kind: 'cyclorama', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 1, rotation: 20, blur: 0 },
  { id: 'cyc-grey', name: 'Cyclorama grey', nameTr: 'Sonsuz fon gri', kind: 'cyclorama', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 1, rotation: 20, blur: 0 },
  { id: 'cyc-black', name: 'Cyclorama black', nameTr: 'Sonsuz fon siyah', kind: 'cyclorama', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 1.1, rotation: 20, blur: 0 },
  { id: 'showroom', name: 'Showroom', nameTr: 'Showroom', kind: 'interior', backdrop: 'environment', ground: 'glossy', hasProps: true, exposure: 1, rotation: 0, blur: 0.1 },
  { id: 'day', name: 'Outdoor daylight', nameTr: 'Dış mekân gün ışığı', kind: 'sky', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 0.8, rotation: 40, blur: 0.1 },
  { id: 'sunset', name: 'Golden hour', nameTr: 'Altın saat', kind: 'sky', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 1, rotation: 30, blur: 0.1 },
  { id: 'overcast', name: 'Overcast sky', nameTr: 'Kapalı gökyüzü', kind: 'sky', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 1, rotation: 0, blur: 0.1 },
  { id: 'night', name: 'Night, street lights', nameTr: 'Gece, sokak lambaları', kind: 'sky', backdrop: 'environment', ground: 'glossy', hasProps: true, exposure: 1.6, rotation: 0, blur: 0 },
  { id: 'beach', name: 'Beach', nameTr: 'Plaj', kind: 'sky', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 0.8, rotation: 60, blur: 0.1 },
  { id: 'factory', name: 'Factory hall', nameTr: 'Fabrika holü', kind: 'interior', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 0.85, rotation: 0, blur: 0.1 },
  { id: 'workshop', name: 'Machine shop', nameTr: 'Atölye', kind: 'interior', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 1.1, rotation: 0, blur: 0.1 },
  { id: 'living-room', name: 'Living room', nameTr: 'Oturma odası', kind: 'interior', backdrop: 'environment', ground: 'shadow', hasProps: true, exposure: 1.1, rotation: 0, blur: 0.1 },
];

const BY_ID = new Map(BACKGROUNDS.map((b) => [b.id, b]));
export function getBackground(id: EnvironmentId): BackgroundDef {
  return BY_ID.get(id) ?? BACKGROUNDS[0];
}

export interface BackgroundStats { materials: string[]; sizeMm: number; parts: number; hasTransparent: boolean }

/**
 * Heuristic background for a scene (Heuristic Tier, product-photography conventions):
 * polished metal → showroom (clean reflections), brushed / machined metal → machine shop,
 * cast iron or very large assemblies → factory hall, glass / clear parts → beach (bright,
 * colourful surroundings to refract), plastics and paint → living room, otherwise studio.
 */
export function pickBackground(s: BackgroundStats): { id: EnvironmentId; why: string } {
  const presets = s.materials.map((m) => getRenderMaterial(m)).filter((p): p is NonNullable<typeof p> => !!p);
  if (s.hasTransparent || presets.some((p) => (p.transmission ?? 0) > 0)) return { id: 'beach', why: 'clear parts → bright outdoor scene to refract' };
  if (s.sizeMm > 1500 || presets.some((p) => p.group === 'iron')) return { id: 'factory', why: 'large assembly / cast iron → factory hall' };
  if (!presets.length) return { id: 'studio', why: 'no material information → neutral studio' };
  const metals = presets.filter((p) => p.metalness > 0.5);
  if (metals.length >= presets.length / 2) {
    const polished = metals.filter((p) => p.roughness <= 0.12).length;
    if (polished >= metals.length / 2) return { id: 'showroom', why: 'polished metal → showroom for clean reflections' };
    return { id: 'workshop', why: 'machined / brushed metal → machine shop' };
  }
  if (presets.some((p) => p.group === 'polymer' || p.group === 'coating' || p.group === 'elastomer')) return { id: 'living-room', why: 'plastics / paint → living room' };
  return { id: 'studio', why: 'neutral studio' };
}
