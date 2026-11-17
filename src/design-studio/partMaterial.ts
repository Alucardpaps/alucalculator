/**
 * Part material resolver for drawings, BOMs and mass properties.
 *
 * Resolves a normative material designation + nominal density for a DesignPart from
 * (1) an explicit grade in the part name (e.g. "Gövde Taban Kaidesi (EN-GJL-250)"),
 * (2) its materialId, (3) its component kind, falling back to EN AW-6061-T6.
 *
 * Scientific Tier: nominal densities from EN 1561 (EN-GJL), EN 1563 (EN-GJS),
 * EN 10025-2 / EN 10083 / ISO 683-17 (steels), EN 573-3 / EN 485 (wrought Al),
 * ISO 5832-3 (Ti-6Al-4V) and manufacturer datasheets (POM, PA6).
 */

import { DENSITY_CATALOG } from '@/materials/densityCatalog';
import { getCanonicalById } from '@/materials/canonical';

export type PartMaterialFamily = 'aluminum' | 'steel' | 'stainless' | 'cast-iron' | 'titanium' | 'copper-brass' | 'polymer';

export interface PartMaterialSpec {
  /** Normative designation printed on drawings / BOM. */
  designation: string;
  /** Nominal density in g/cm³. */
  density: number;
  family: PartMaterialFamily;
  /** Where the designation came from — lets the UI flag guessed materials. */
  source: 'name' | 'materialId' | 'kind' | 'default';
}

interface NamePattern {
  re: RegExp;
  spec: (m: RegExpMatchArray) => Omit<PartMaterialSpec, 'source'>;
}

const AL_DENSITY: Record<string, number> = {
  '1050': 2.71, '2024': 2.78, '5052': 2.68, '5083': 2.66, '6060': 2.70, '6061': 2.70,
  '6063': 2.69, '6082': 2.71, '7020': 2.78, '7075': 2.81,
};

const NAME_PATTERNS: NamePattern[] = [
  { re: /\b(?:UNS\s*)?C360(?:00)?\b/i, spec: () => ({ ...DENSITY_CATALOG['brass-uns-c36000'], family: 'copper-brass' }) },
  { re: /EN-GJL-(\d{3})/i, spec: (m) => ({ designation: `EN-GJL-${m[1]} (EN 1561)`, density: 7.2, family: 'cast-iron' }) },
  { re: /EN-GJS-(\d{3}(?:-\d+)?)/i, spec: (m) => ({ designation: `EN-GJS-${m[1]} (EN 1563)`, density: 7.1, family: 'cast-iron' }) },
  { re: /\bGG-?(\d{2})\b/i, spec: (m) => ({ designation: `EN-GJL-${Number(m[1]) * 10} (EN 1561, ex GG-${m[1]})`, density: 7.2, family: 'cast-iron' }) },
  { re: /42CrMo4/i, spec: () => ({ designation: '42CrMo4 +QT (1.7225, EN 10083-3)', density: 7.85, family: 'steel' }) },
  { re: /16MnCr5/i, spec: () => ({ designation: '16MnCr5 (1.7131, EN 10084)', density: 7.85, family: 'steel' }) },
  { re: /18CrNiMo7-?6/i, spec: () => ({ designation: '18CrNiMo7-6 (1.6587, EN 10084)', density: 7.85, family: 'steel' }) },
  { re: /100Cr6/i, spec: () => ({ designation: '100Cr6 (1.3505, ISO 683-17)', density: 7.81, family: 'steel' }) },
  { re: /\bC45E?\b/i, spec: () => ({ designation: 'C45 (1.0503, EN 10083-2)', density: 7.85, family: 'steel' }) },
  { re: /\b(S235|S275|S355)(J[R0-2]|K2)?\b/i, spec: (m) => ({ designation: `${m[1].toUpperCase()}${(m[2] || 'JR').toUpperCase()} (EN 10025-2)`, density: 7.85, family: 'steel' }) },
  { re: /\b(AISI\s?316L?|1\.4404)\b/i, spec: () => ({ designation: 'X2CrNiMo17-12-2 (1.4404 / AISI 316L)', density: 8.0, family: 'stainless' }) },
  { re: /\b(AISI\s?304|1\.4301)\b/i, spec: () => ({ designation: 'X5CrNi18-10 (1.4301 / AISI 304)', density: DENSITY_CATALOG['steel-304'].density, family: 'stainless' }) },
  { re: /Ti-?6Al-?4V/i, spec: () => ({ designation: 'Ti-6Al-4V Grade 5 (ISO 5832-3)', density: 4.43, family: 'titanium' }) },
  { re: /\b(CuZn39Pb3|brass|pirinç)\b/i, spec: () => ({ designation: 'CuZn39Pb3 (CW614N)', density: DENSITY_CATALOG['brass-c360'].density, family: 'copper-brass' }) },
  { re: /\b(POM|Delrin)\b/i, spec: () => ({ designation: 'POM-C (Polyacetal)', density: 1.41, family: 'polymer' }) },
  { re: /\b(PA6|Nylon|Poliamid)\b/i, spec: () => ({ designation: 'PA6 (Polyamide 6)', density: 1.14, family: 'polymer' }) },
  {
    re: /(?:EN\s?AW-?|Al\s?|Alu\w*\s?)?\b(1050|2024|5052|5083|6060|6061|6063|6082|7020|7075)\b(?:[-\s]?(T\d{1,2}|H\d{2}|O))?/i,
    spec: (m) => ({
      designation: `EN AW-${m[1]}${m[2] ? `-${m[2].toUpperCase()}` : ''} (EN 573-3)`,
      density: AL_DENSITY[m[1]] ?? 2.70,
      family: 'aluminum',
    }),
  },
  // A part explicitly labelled as a casting without a grade is treated as grey cast iron.
  { re: /\b(döküm|cast(?:ing)?)\b/i, spec: () => ({ designation: 'EN-GJL-250 (EN 1561)', density: 7.2, family: 'cast-iron' }) },
];

const MATERIAL_ID_SPECS: Record<string, Omit<PartMaterialSpec, 'source'>> = {
  'al-6061-t6': { designation: 'EN AW-6061-T6 (EN 573-3)', density: 2.70, family: 'aluminum' },
  'al-6082-t6': { designation: 'EN AW-6082-T6 (EN 573-3)', density: 2.71, family: 'aluminum' },
  'al-7075-t6': { designation: 'EN AW-7075-T6 (EN 573-3)', density: 2.81, family: 'aluminum' },
  'steel-s235': { designation: 'S235JR (EN 10025-2)', density: 7.85, family: 'steel' },
  'steel-s235jr': { designation: 'S235JR (EN 10025-2)', density: 7.85, family: 'steel' },
  'steel-s355': { designation: 'S355J2 (EN 10025-2)', density: 7.85, family: 'steel' },
  'steel-structural': { designation: 'S235JR (EN 10025-2)', density: 7.85, family: 'steel' },
  'steel-42crmo4': { designation: '42CrMo4 +QT (1.7225, EN 10083-3)', density: 7.85, family: 'steel' },
  'steel-4140': { designation: '42CrMo4 / AISI 4140 (1.7225)', density: 7.85, family: 'steel' },
  'steel-c45': { designation: 'C45 (1.0503, EN 10083-2)', density: 7.85, family: 'steel' },
  'steel-1045': { designation: 'C45 / AISI 1045 (1.0503)', density: 7.85, family: 'steel' },
  'steel-1020': { designation: 'C22 / AISI 1020 (1.0402)', density: 7.85, family: 'steel' },
  'steel-100cr6': { designation: '100Cr6 (1.3505, ISO 683-17)', density: 7.81, family: 'steel' },
  'steel-304': { designation: 'X5CrNi18-10 (1.4301 / AISI 304)', density: DENSITY_CATALOG['steel-304'].density, family: 'stainless' },
  'stainless-316l': { designation: 'X2CrNiMo17-12-2 (1.4404 / AISI 316L)', density: 8.0, family: 'stainless' },
  'brass-c360': { designation: 'CuZn39Pb3 (CW614N)', density: DENSITY_CATALOG['brass-c360'].density, family: 'copper-brass' },
  'ti-6al-4v': { designation: 'Ti-6Al-4V Grade 5 (ISO 5832-3)', density: 4.43, family: 'titanium' },
  'titanium-gr5': { designation: 'Ti-6Al-4V Grade 5 (ISO 5832-3)', density: 4.43, family: 'titanium' },
  'pom-delrin': { designation: 'POM-C (Polyacetal)', density: 1.41, family: 'polymer' },
};

const KIND_SPECS: Array<{ test: (kind: string) => boolean; spec: Omit<PartMaterialSpec, 'source'> }> = [
  { test: (k) => /bearing/.test(k), spec: { designation: '100Cr6 (1.3505, ISO 683-17)', density: 7.81, family: 'steel' } },
  { test: (k) => /bolt|screw|nut|washer|pin|fastener/.test(k), spec: { designation: 'Steel property class 8.8 (ISO 898-1)', density: 7.85, family: 'steel' } },
  { test: (k) => /gear/.test(k), spec: { designation: '16MnCr5 (1.7131, EN 10084)', density: 7.85, family: 'steel' } },
  { test: (k) => /shaft|spindle/.test(k), spec: { designation: 'C45 (1.0503, EN 10083-2)', density: 7.85, family: 'steel' } },
  { test: (k) => /i-beam|ibeam|hea|heb|ipe|channel|angle-steel/.test(k), spec: { designation: 'S235JR (EN 10025-2)', density: 7.85, family: 'steel' } },
];

const DEFAULT_SPEC: Omit<PartMaterialSpec, 'source'> = { designation: 'EN AW-6061-T6 (EN 573-3)', density: 2.70, family: 'aluminum' };

/**
 * Conservative default heat / surface treatment for a resolved material, used until the
 * engineer (or the AI detailing pass) overrides it. Never prescribes a temper the grade cannot take.
 */
export function defaultProcessSpec(spec: PartMaterialSpec, lang: string = 'en'): { heatTreatment: string; surfaceTreatment: string } {
  const tr = lang === 'tr';
  switch (spec.family) {
    case 'aluminum':
      return {
        heatTreatment: /-T6/.test(spec.designation) ? (tr ? 'T6 temper (EN 515)' : 'T6 temper (EN 515)') : '-',
        surfaceTreatment: tr ? 'Eloksal 15-20 µm (ISO 7599)' : 'Anodize 15-20 µm (ISO 7599)',
      };
    case 'cast-iron':
      return {
        heatTreatment: tr ? 'Gerilim giderme tavı 500-550 °C' : 'Stress relief anneal 500-550 °C',
        surfaceTreatment: tr ? 'Astar + toz boya RAL 7016' : 'Primer + powder coat RAL 7016',
      };
    case 'steel':
      return {
        heatTreatment: /\+QT/.test(spec.designation)
          ? (tr ? 'Islah (+QT) 28-32 HRC' : 'Quenched & tempered (+QT) 28-32 HRC')
          : /16MnCr5|18CrNiMo7/.test(spec.designation)
            ? (tr ? 'Sementasyon 58-62 HRC, CHD 0.6-0.9 mm' : 'Case hardened 58-62 HRC, CHD 0.6-0.9 mm')
            : /100Cr6/.test(spec.designation)
              ? (tr ? 'Su verme + temperleme 58-64 HRC' : 'Through hardened 58-64 HRC')
              : '-',
        surfaceTreatment: tr ? 'Siyah oksit + koruyucu yağ' : 'Black oxide + protective oil',
      };
    case 'stainless':
      return { heatTreatment: '-', surfaceTreatment: tr ? 'Asitleme + pasivasyon (ASTM A967)' : 'Pickled & passivated (ASTM A967)' };
    default:
      return { heatTreatment: '-', surfaceTreatment: '-' };
  }
}

export function resolvePartMaterial(part: { name?: string; kind?: string; materialId?: string } | null | undefined): PartMaterialSpec {
  if (!part) return { ...DEFAULT_SPEC, source: 'default' };

  const name = part.name || '';
  for (const p of NAME_PATTERNS) {
    const m = name.match(p.re);
    if (m) return { ...p.spec(m), source: 'name' };
  }

  if (part.materialId) {
    const known = MATERIAL_ID_SPECS[part.materialId];
    if (known) return { ...known, source: 'materialId' };
    const canon = getCanonicalById(part.materialId);
    if (canon) {
      const family: PartMaterialFamily = canon.category === 'plastic' ? 'polymer' : canon.category;
      return { designation: `${canon.name} (${canon.standard})`, density: canon.density, family, source: 'materialId' };
    }
  }

  const kind = (part.kind || '').toLowerCase();
  for (const k of KIND_SPECS) {
    if (k.test(kind)) return { ...k.spec, source: 'kind' };
  }

  return { ...DEFAULT_SPEC, source: 'default' };
}
