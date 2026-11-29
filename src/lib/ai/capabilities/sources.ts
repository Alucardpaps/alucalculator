/**
 * Capability sources — each function derives capability records from one existing
 * registry, so the AeGiS index never drifts from what the OS actually ships.
 *
 * Registries that are *TypeScript unions* rather than runtime lists (2D command ids
 * are a runtime map, but Part Studio feature kinds, FEA analysis types and studio
 * workspaces are not) get a small table here; `src/tests/aiCapabilityCoverage.test.ts`
 * parses the real source and fails when a new member has no record.
 *
 * Pure data mapping — no React. Imported lazily (see ./index).
 */

import type { EngineeringPortType, EngineeringNodeSchema } from '@/flow/types/core';
import type { Capability, CapField } from './types';
import { portForUnitLabel } from './quantities';
import { CANONICAL_TOOLS, resolveCanonicalRoute } from '@/data/canonicalInventory';

const routeOf = (slug: string) => `${resolveCanonicalRoute(slug).replace(/\/$/, '')}/`;

type Tier = Capability['tier'];

const PORT_UNIT: Partial<Record<EngineeringPortType, string>> = {
  module_mm: 'mm', diameter_mm: 'mm', length_mm: 'mm', perimeter_mm: 'mm', radius_of_gyration_mm: 'mm', centroid_mm: 'mm',
  effective_case_depth_mm: 'mm', area_mm2: 'mm²', moment_of_inertia_mm4: 'mm⁴', section_modulus_mm3: 'mm³',
  torque_nm: 'N·m', force_n: 'N', stress_mpa: 'MPa', pressure_mpa: 'MPa', yield_strength_mpa: 'MPa', material_mpa: 'MPa',
  power_kw: 'kW', rpm: 'rpm', life_hours: 'h', mass_kg: 'kg', velocity_m_s: 'm/s', acceleration_m_s2: 'm/s²',
  angular_velocity_rad_s: 'rad/s', energy_joules: 'J', frequency_hz: 'Hz', temperature_c: '°C', temperature_k: 'K',
  pressure_angle_deg: '°', helix_angle_deg: '°', voltage_v: 'V', current_a: 'A', resistance_ohm: 'Ω',
  density_g_cm3: 'g/cm³', hardness_hrc: 'HRC', hardness_hbw: 'HBW', hardness_hv: 'HV', roughness_um: 'µm',
  spring_rate_n_mm: 'N/mm', safety_factor: '-', ratio: '-', tooth_count: '-', number: '-', coil_count: '-',
};
export const unitOfPort = (p: EngineeringPortType) => PORT_UNIT[p] ?? '';

const words = (...s: Array<string | undefined | readonly string[]>) =>
  s.flatMap((x) => (Array.isArray(x) ? x : x ? [x as string] : [])).filter(Boolean) as string[];

function tierFromStandards(stds: readonly string[]): Tier {
  return stds.some((s) => /\b(ISO|DIN|EN|VDI|ASME|AGMA|ASTM|AISC|IEC|IEEE|TS|ADA|Eurocode|API)\b/i.test(s)) ? 'normative' : undefined;
}

// ── 1. Canonical tool pages (src/data/canonicalInventory.ts) ──────────────────
export function canonicalCapabilities(): Capability[] {
  return CANONICAL_TOOLS.map((t) => ({
    id: `tool:${t.id}`,
    title: { en: t.titleEn, tr: t.titleTr },
    domain: 'tool',
    source: 'canonical:CANONICAL_TOOLS',
    sourceKey: t.id,
    keywords: words(t.keywords, t.id.split('-'), t.pillar),
    inputs: [],
    outputs: [],
    standards: [...(t.standards ?? [])],
    tier: tierFromStandards(t.standards ?? []),
    invoke: { tool: 'open.route', args: { route: `${t.route}/` } },
    route: `${t.route}/`,
    computes: false,
  }));
}

// ── 2. Flow Engine nodes (src/flow/nodes/Registry.ts) ─────────────────────────
const portField = (p: EngineeringNodeSchema['inputs'][number]): CapField => ({
  name: p.id,
  unit: unitOfPort(p.type),
  port: p.type,
  label: p.label,
  default: p.defaultValue,
  min: p.min,
  max: p.max,
  options: p.options,
  required: p.required,
});

export function flowNodeCapabilities(nodes: EngineeringNodeSchema[]): Capability[] {
  return nodes.map((n) => ({
    id: `flow:${n.id}`,
    title: { en: n.title, tr: n.title },
    domain: 'flow-node',
    source: 'flow:NODE_REGISTRY',
    sourceKey: n.id,
    description: n.description,
    keywords: words(n.id.split('-'), n.category, n.discipline, n.isoStandard, n.formula),
    inputs: n.inputs.map(portField),
    outputs: n.outputs.map(portField),
    standards: words(n.isoStandard, n.source),
    tier: n.tier ?? (n.isoStandard ? 'normative' : undefined),
    invoke: { tool: 'flow.node', args: { nodeId: n.id } },
    route: '/flow/',
    computes: n.deterministic && !n.heavy && n.category !== 'export' && n.category !== 'visualizer' && !n.id.startsWith('bus-'),
  }));
}

// ── 3. Schema calculators (src/calculators/registry.ts + registry-v2.ts) ──────
export interface CalcSchemaLike {
  id?: string;
  metadata?: { title?: string; description?: string; tags?: string[]; verifiedStandards?: string[]; category?: string };
  inputs?: Array<{ key: string; label?: string; unit?: string; defaultValue?: unknown; validation?: { min?: number; max?: number; required?: boolean }; options?: Array<{ value: unknown }> }>;
  outputs?: Array<{ key: string; label?: string; unit?: string }>;
  documentation?: { standards?: Array<{ code: string }> };
  calculationEngine?: unknown;
}

export function calculatorCapability(id: string, source: string, schema: CalcSchemaLike | null, meta?: { title: string; description: string; category: string }): Capability {
  const md = schema?.metadata ?? {};
  const stds = words(md.verifiedStandards, schema?.documentation?.standards?.map((s) => s.code));
  const field = (f: { key: string; label?: string; unit?: string; defaultValue?: unknown; validation?: { min?: number; max?: number; required?: boolean }; options?: Array<{ value: unknown }> }): CapField => ({
    name: f.key,
    unit: f.unit ?? '',
    port: f.unit ? portForUnitLabel(f.unit) : undefined,
    label: f.label,
    default: f.defaultValue,
    min: f.validation?.min,
    max: f.validation?.max,
    required: f.validation?.required,
    options: f.options?.map((o) => o.value as string | number),
  });
  const title = md.title ?? meta?.title ?? id;
  return {
    id: `calc:${id}`,
    title: { en: title, tr: title },
    domain: 'calculator',
    source,
    sourceKey: id,
    description: md.description ?? meta?.description,
    keywords: words(md.tags, id.split('-'), md.category ?? meta?.category),
    inputs: (schema?.inputs ?? []).map(field),
    outputs: (schema?.outputs ?? []).map(field),
    standards: [...new Set(stds)],
    tier: tierFromStandards(stds),
    invoke: { tool: 'calc.run', args: { calcId: id } },
    computes: typeof schema?.calculationEngine === 'function',
  };
}

// ── 4. UDA modules (src/modules/*/manifest.json) + OS modules (src/config/modules.ts) ──
export interface ManifestLike { id: string; type: string; category: string; title: string; description: string; capabilities?: string[] }

/** routes where a UDA module type is hosted as a page */
const MODULE_ROUTES: Record<string, string> = {
  'shaft-design': '/shafts/', 'cylinder-design': '/cylinders/', 'wire-rope': '/wire-rope/', 'linear-motion': '/linear-motion/',
  'sheet-metal': '/sheet-metal/',
};

export function manifestCapabilities(manifests: ManifestLike[]): Capability[] {
  return manifests.map((m) => ({
    id: `module:${m.type}`,
    title: { en: m.title, tr: m.title },
    domain: 'module',
    source: 'uda:manifest.json',
    sourceKey: m.id,
    description: m.description,
    keywords: words(m.type.split('-'), m.category, m.capabilities),
    inputs: [],
    outputs: [],
    standards: [...new Set((m.description.match(/\b(?:ISO|DIN|EN|VDI|ASME|TS|ADA|Eurocode|EC)\s?[\d.-]+(?:-\d+)?/g) ?? []))],
    tier: /\b(ISO|DIN|EN|VDI|ASME|TS|ADA)\b/.test(m.description) ? 'normative' : undefined,
    invoke: { tool: 'open.route', args: { route: MODULE_ROUTES[m.type] ?? routeOf(m.type) } },
    route: MODULE_ROUTES[m.type] ?? routeOf(m.type),
    computes: false,
  }));
}

export interface OsModuleLike { type: string; title: string; category: string }
export function osModuleCapabilities(mods: Record<string, OsModuleLike>): Capability[] {
  return Object.entries(mods).map(([key, m]) => ({
    id: `os:${key}`,
    title: { en: m.title, tr: m.title },
    domain: 'module',
    source: 'os:MODULE_REGISTRY',
    sourceKey: key,
    keywords: words(key.split('-'), m.category),
    inputs: [],
    outputs: [],
    standards: [],
    invoke: { tool: 'open.route', args: { route: routeOf(key) } },
    route: routeOf(key),
    computes: false,
  }));
}

// ── 5. 2D CAD commands (src/cad/commands/CommandProcessor.ts COMMAND_ALIASES) ──
/** One record per command family; `covers` lists the canonical command ids. */
export const CAD2D_FAMILIES: Array<{ id: string; en: string; tr: string; covers: string[]; kw: string[] }> = [
  { id: 'line', en: 'Line, polyline, construction line, ray', tr: 'Çizgi, polyline, yardımcı çizgi, ışın', covers: ['LINE', 'PLINE', 'PEDIT', 'XLINE', 'RAY'], kw: ['line', 'polyline'] },
  { id: 'circle', en: 'Circle (centre/radius/diameter/2P/3P/TTR/TTT)', tr: 'Daire (merkez/yarıçap/çap/2N/3N/TTR/TTT)', covers: ['CIRCLE', 'CIRCLE_RADIUS', 'CIRCLE_DIAMETER', 'CIRCLE_2P', 'CIRCLE_3P', 'CIRCLE_TTR', 'CIRCLE_TTT'], kw: ['circle'] },
  { id: 'arc', en: 'Arc (3-point, start/centre/end, continue)', tr: 'Yay (3 nokta, başlangıç/merkez/bitiş, devam)', covers: ['ARC', 'ARC_3P', 'ARC_SCE', 'ARC_SCA', 'ARC_SCL', 'ARC_SER', 'ARC_SED', 'ARC_CSE', 'ARC_CSA', 'ARC_CONTINUE'], kw: ['arc'] },
  { id: 'rectangle', en: 'Rectangle (2-point, centre, 3-point, filleted, chamfered)', tr: 'Dikdörtgen (2 nokta, merkez, 3 nokta, radyuslu, pahlı)', covers: ['RECTANGLE', 'RECTANGLE_2P', 'RECTANGLE_CENTER', 'RECTANGLE_3P', 'RECTANGLE_FILLET', 'RECTANGLE_CHAMFER'], kw: ['rectangle', 'box'] },
  { id: 'polygon', en: 'Polygon (inscribed, circumscribed, by edge)', tr: 'Çokgen (iç teğet, dış teğet, kenardan)', covers: ['POLYGON', 'POLYGON_INSCRIBED', 'POLYGON_CIRCUMSCRIBED', 'POLYGON_EDGE'], kw: ['polygon', 'hexagon', 'altigen'] },
  { id: 'ellipse', en: 'Ellipse and elliptical arc', tr: 'Elips ve eliptik yay', covers: ['ELLIPSE', 'ELLIPSE_CENTER', 'ELLIPSE_AXIS', 'ELLIPSE_ARC'], kw: ['ellipse', 'elips'] },
  { id: 'spline-hatch', en: 'Spline and hatch', tr: 'Spline ve tarama', covers: ['SPLINE', 'HATCH'], kw: ['spline', 'hatch', 'tarama'] },
  { id: 'modify', en: 'Modify: offset, trim, extend, move, copy, rotate, mirror, scale, erase, join', tr: 'Düzenle: ofset, kırp, uzat, taşı, kopyala, döndür, aynala, ölçekle, sil, birleştir', covers: ['OFFSET', 'TRIM', 'EXTEND', 'MOVE', 'COPY', 'ROTATE', 'MIRROR', 'SCALE', 'ERASE', 'JOIN'], kw: ['offset', 'trim', 'move', 'rotate', 'mirror', 'scale'] },
  { id: 'fillet-chamfer', en: 'Fillet and chamfer corners', tr: 'Köşe radyus ve pah', covers: ['FILLET', 'CHAMFER'], kw: ['fillet', 'chamfer'] },
  { id: 'group-block', en: 'Groups, blocks, insert, explode', tr: 'Grup, blok, ekle, patlat', covers: ['GROUP', 'UNGROUP', 'EXPLODE', 'BLOCK', 'INSERT'], kw: ['block', 'group', 'blok'] },
  { id: 'array', en: 'Rectangular and polar arrays', tr: 'Dikdörtgen ve dairesel dizi', covers: ['RECTARRAY', 'CIRCARRAY'], kw: ['array', 'pattern', 'polar'] },
  { id: 'dimension', en: 'Dimensions: smart, linear, aligned, angular, radial, diameter, auto', tr: 'Ölçülendirme: akıllı, doğrusal, hizalı, açısal, yarıçap, çap, otomatik', covers: ['DIMENSION', 'DIMENSION_SMART', 'DIMENSION_LINEAR', 'DIMENSION_ALIGNED', 'DIMENSION_ANGULAR', 'DIMENSION_RADIAL', 'DIMENSION_DIAMETER', 'DIMENSION_AUTO'], kw: ['dimension', 'olcu'] },
  { id: 'centerlines', en: 'Centre marks and centre lines (bolt circle, slot, shaft axis, symmetry)', tr: 'Merkez işaretleri ve eksen çizgileri (PCD, kanal, mil ekseni, simetri)', covers: ['CENTERMARK', 'CENTERLINE', 'CENTER_BOLT', 'CENTER_BETWEEN', 'CENTER_SYMMETRY', 'CENTER_SLOT', 'CENTER_ARCS', 'CENTER_SHAFT', 'CENTER_POLYGON'], kw: ['centerline', 'eksen', 'pcd'] },
  { id: 'annotation', en: 'Text, leader, measure', tr: 'Yazı, açıklama oku, ölçüm', covers: ['TEXT', 'LEADER', 'MEASURE'], kw: ['text', 'leader', 'measure', 'yazi'] },
  { id: 'surface-finish', en: 'Surface finish symbols ISO 1302 (Ra 0.2–12.5)', tr: 'Yüzey pürüzlülük sembolleri ISO 1302 (Ra 0.2–12.5)', covers: ['SURFACE', 'SURF_LEADER', 'SURFACE_DIRECT', 'SURF_RA_02', 'SURF_RA_04', 'SURF_RA_08', 'SURF_RA_16', 'SURF_RA_32', 'SURF_RA_63', 'SURF_RA_125'], kw: ['roughness', 'surface', 'iso 1302'] },
  { id: 'analysis-2d', en: "Mohr's circle and cross-section properties", tr: 'Mohr dairesi ve kesit özellikleri', covers: ['MOHR', 'CROSS_SECTION'], kw: ['mohr', 'section', 'area', 'kesit'] },
  { id: 'mech-2d', en: 'Mechanical 2D generators: involute gear, mating gears, planetary, belt/pulley, roller chain, fastener, T-slot profile', tr: 'Mekanik 2D üreteçler: evolvent dişli, eş dişli, planet, kayış/kasnak, makaralı zincir, bağlantı elemanı, T-kanal profil', covers: ['GEAR', 'MATING_GEAR', 'PLANETARY_GEAR', 'BELT_PULLEY', 'ROLLER_CHAIN', 'FASTENER', 'TSLOT'], kw: ['gear', 'pulley', 'chain', 'tslot', 'bolt'] },
  { id: 'view', en: 'View and history: zoom, pan, undo, redo, plot', tr: 'Görünüm ve geçmiş: yakınlaş, kaydır, geri al, yinele, çıktı', covers: ['ZOOM', 'PAN', 'UNDO', 'REDO', 'PLOT'], kw: ['zoom', 'pan', 'undo', 'plot', 'print'] },
];

export function cad2dCapabilities(): Capability[] {
  return CAD2D_FAMILIES.map((f) => ({
    id: `cad2d:${f.id}`,
    title: { en: f.en, tr: f.tr },
    domain: 'cad2d',
    source: 'cad2d:COMMAND_ALIASES',
    sourceKey: f.covers.join(','),
    keywords: words(f.kw, f.covers.map((c) => c.toLowerCase().replace(/_/g, ' ')), 'drawing', '2d'),
    inputs: [],
    outputs: [],
    standards: f.id === 'surface-finish' ? ['ISO 1302'] : f.id === 'dimension' ? ['ISO 129-1'] : [],
    invoke: { tool: 'open.route', args: { route: '/cad-editor/', command: f.covers[0] } },
    route: '/cad-editor/',
    example: { en: `Type ${f.covers[0]} in the 2D command line` },
    computes: false,
  }));
}

// ── 6. 2D dynamic blocks (src/cad/blocks/dynamic/registry.ts) ─────────────────
export interface DynamicBlockLike {
  id: string; name: string; nameTr: string; category: string; description: string; descriptionTr: string;
  calculatorRoute?: string;
  linearParams: Array<{ id: string; label: string; min: number; max: number; default: number; unit: string }>;
  citation: { tier: 1 | 2 | 3; standard: string };
}
export function dynamicBlockCapabilities(blocks: DynamicBlockLike[]): Capability[] {
  return blocks.map((b) => ({
    id: `block:${b.id}`,
    title: { en: b.name, tr: b.nameTr },
    domain: 'cad2d',
    source: 'cad2d:DYNAMIC_BLOCKS',
    sourceKey: b.id,
    description: b.description,
    keywords: words(b.category, b.id.replace(/^dyn_/, '').split('_'), b.descriptionTr.split(/[\s,]+/).slice(0, 8)),
    inputs: b.linearParams.map((p) => ({ name: p.id, unit: p.unit, port: portForUnitLabel(p.unit), label: p.label, default: p.default, min: p.min, max: p.max })),
    outputs: [],
    standards: b.citation.standard.split(/\s*\/\s*/).filter(Boolean),
    tier: b.citation.tier === 1 ? 'normative' : b.citation.tier === 2 ? 'scientific' : 'heuristic',
    invoke: { tool: 'open.route', args: { route: '/cad-editor/', block: b.id } },
    route: '/cad-editor/',
    computes: false,
  }));
}

// ── 7. Part Studio features (src/cad/part/features.ts `Feature` union) ────────
export const PART_FEATURES: Record<string, { en: string; tr: string; kw: string[] }> = {
  sketch: { en: 'Sketch on a plane or face', tr: 'Düzlem/yüz üzerinde eskiz', kw: ['sketch'] },
  extrude: { en: 'Extrude (new / join / cut / intersect)', tr: 'Ekstrüzyon (yeni / birleştir / kes / kesişim)', kw: ['extrude', 'pad', 'pocket'] },
  revolve: { en: 'Revolve a profile around an axis', tr: 'Profili eksen etrafında döndür', kw: ['revolve'] },
  hole: { en: 'Hole: simple, counterbore, countersink, tapped (ISO 273 / ISO 965)', tr: 'Delik: düz, havşa başlı, konik havşa, kılavuzlu', kw: ['hole', 'counterbore', 'countersink', 'tapped'] },
  thread: { en: 'Cosmetic/modelled thread (ISO metric, UNC, UNF, G pipe)', tr: 'Diş (ISO metrik, UNC, UNF, G boru)', kw: ['thread'] },
  linearPattern: { en: 'Linear pattern', tr: 'Doğrusal çoğaltma', kw: ['pattern', 'linear'] },
  circularPattern: { en: 'Circular pattern', tr: 'Dairesel çoğaltma', kw: ['pattern', 'circular', 'polar'] },
  mirror: { en: 'Mirror features or bodies', tr: 'Özellik/gövde aynala', kw: ['mirror'] },
  importedSolid: { en: 'Imported solid (STL/STEP)', tr: 'İçe aktarılmış katı (STL/STEP)', kw: ['import', 'stl', 'step'] },
  shell: { en: 'Shell (hollow out with wall thickness)', tr: 'Kabuk (et kalınlığıyla boşalt)', kw: ['shell'] },
  loft: { en: 'Loft between profiles', tr: 'Profiller arası loft', kw: ['loft'] },
  coil: { en: 'Coil / helical spring body', tr: 'Helis / yay gövdesi', kw: ['coil', 'spring', 'helix'] },
  sheetMetal: { en: 'Sheet metal base flange with bends and K-factor', tr: 'Sac taban flanşı, büküm ve K-faktörü', kw: ['sheet', 'bend', 'flange'] },
  sweep: { en: 'Sweep a profile along a path', tr: 'Profili yol boyunca süpür', kw: ['sweep'] },
  surface: { en: 'Surface (patch, extrude, revolve)', tr: 'Yüzey (yama, ekstrüzyon, döndürme)', kw: ['surface'] },
  thicken: { en: 'Thicken a surface into a solid', tr: 'Yüzeyi kalınlaştırıp katıya çevir', kw: ['thicken'] },
  fillet: { en: 'Edge fillet', tr: 'Kenar radyusu', kw: ['fillet', 'round'] },
  draft: { en: 'Draft faces (mould release angle)', tr: 'Yüz eğimi (kalıp çıkma açısı)', kw: ['draft'] },
  rib: { en: 'Rib / web', tr: 'Nervür', kw: ['rib', 'nervur'] },
  refPlane: { en: 'Reference plane', tr: 'Referans düzlemi', kw: ['plane', 'reference'] },
  refAxis: { en: 'Reference axis', tr: 'Referans ekseni', kw: ['axis', 'reference'] },
  refPoint: { en: 'Reference point', tr: 'Referans noktası', kw: ['point', 'reference'] },
  combine: { en: 'Combine bodies (union / subtract / intersect)', tr: 'Gövdeleri birleştir (birleşim / çıkar / kesişim)', kw: ['combine', 'boolean'] },
  split: { en: 'Split a body by a plane', tr: 'Gövdeyi düzlemle böl', kw: ['split'] },
  moveBody: { en: 'Move / rotate a body', tr: 'Gövdeyi taşı / döndür', kw: ['move', 'rotate'] },
  scaleBody: { en: 'Scale a body', tr: 'Gövdeyi ölçekle', kw: ['scale'] },
};

export function partFeatureCapabilities(): Capability[] {
  return Object.entries(PART_FEATURES).map(([k, f]) => ({
    id: `part3d:${k}`,
    title: { en: f.en, tr: f.tr },
    domain: 'part3d',
    source: 'part3d:Feature',
    sourceKey: k,
    keywords: words(f.kw, 'part', 'model', '3d', 'feature'),
    inputs: [],
    outputs: [],
    standards: k === 'hole' ? ['ISO 273', 'ISO 965'] : k === 'thread' ? ['ISO 261', 'ISO 965'] : [],
    invoke: { tool: 'open.route', args: { route: '/design-studio/', partFeature: k } },
    route: '/design-studio/',
    computes: false,
  }));
}

// ── 8. Design-studio workspaces ───────────────────────────────────────────────
export const STUDIO_TOOLS: Record<string, { en: string; tr: string; kw: string[]; std?: string[] }> = {
  'sheet-metal': { en: 'Sheet metal workspace: flanges, bends, flat pattern, K-factor', tr: 'Sac metal çalışma alanı: flanş, büküm, açınım, K-faktörü', kw: ['sheet', 'bend', 'flat pattern', 'acinim'], std: ['DIN 6935'] },
  weldments: { en: 'Weldments: structural members, trim/extend, cut list', tr: 'Kaynaklı konstrüksiyon: profil elemanlar, kesim listesi', kw: ['weld', 'frame', 'profile', 'cut list'] },
  assembly: { en: 'Assembly with mates (coincident, concentric, distance, angle)', tr: 'Montaj ve eşlemeler (çakışık, eş merkezli, mesafe, açı)', kw: ['assembly', 'mate', 'concentric'] },
  bom: { en: 'Bill of materials (BOM) with mass and material', tr: 'Malzeme listesi (BOM), kütle ve malzeme', kw: ['bom', 'list', 'parts list', 'malzeme listesi'] },
  drawings: { en: 'Technical drawings from 3D: views, sections, dimensions (ISO 128)', tr: '3D’den teknik resim: görünüş, kesit, ölçü (ISO 128)', kw: ['drawing', 'views', 'section'], std: ['ISO 128', 'ISO 129-1'] },
  'text-to-cad': { en: 'Text-to-CAD 3D generator', tr: 'Metinden 3D model üretici', kw: ['generate', 'model', 'ai'] },
};

export function studioCapabilities(): Capability[] {
  return Object.entries(STUDIO_TOOLS).map(([k, t]) => ({
    id: `studio:${k}`,
    title: { en: t.en, tr: t.tr },
    domain: 'studio',
    source: 'studio:STUDIO_TOOLS',
    sourceKey: k,
    keywords: words(t.kw, '3d', 'studio'),
    inputs: [],
    outputs: [],
    standards: t.std ?? [],
    tier: t.std ? 'normative' : undefined,
    invoke: k === 'text-to-cad' ? { tool: 'cad.generate', args: { target: '3d' } } : { tool: 'open.route', args: { route: '/design-studio/', workspace: k } },
    route: '/design-studio/',
    computes: false,
  }));
}

// ── 9. FEA analysis types (src/design-studio/analysis/AnalysisWorkspace.tsx `AnalysisType`) ──
export const FEA_TYPES: Record<string, { en: string; tr: string; kw: string[] }> = {
  structural: { en: 'Solid FEA — linear static structural (Tet10/Tet4, von Mises, safety factor)', tr: 'Katı FEA — doğrusal statik (Tet10/Tet4, von Mises, emniyet katsayısı)', kw: ['stress', 'static', 'displacement', 'von mises'] },
  'thermal-steady': { en: 'Solid FEA — steady-state thermal', tr: 'Katı FEA — kararlı ısı iletimi', kw: ['heat', 'steady', 'conduction'] },
  'thermal-transient': { en: 'Solid FEA — transient thermal', tr: 'Katı FEA — zamana bağlı ısı', kw: ['heat', 'transient', 'time'] },
  'thermo-mechanical': { en: 'Solid FEA — thermo-mechanical (thermal stress)', tr: 'Katı FEA — termo-mekanik (ısıl gerilme)', kw: ['thermal stress', 'expansion', 'heat'] },
  flow: { en: 'Ideal (potential) flow through a part', tr: 'Parça içinden ideal (potansiyel) akış', kw: ['flow', 'velocity', 'pressure', 'fluid'] },
  assembly: { en: 'Assembly FEA with bonded contact between parts', tr: 'Parçalar arası yapışık temaslı montaj FEA', kw: ['assembly', 'contact', 'bonded'] },
};

export function feaCapabilities(): Capability[] {
  return Object.entries(FEA_TYPES).map(([k, t]) => ({
    id: `fea:${k}`,
    title: { en: t.en, tr: t.tr },
    domain: 'fea',
    source: 'fea:AnalysisType',
    sourceKey: k,
    keywords: words(t.kw, 'fea', 'simulation', 'mesh'),
    inputs: [],
    outputs: [],
    standards: [],
    tier: 'scientific',
    invoke: { tool: 'open.route', args: { route: '/fea/', analysis: k } },
    route: '/fea/',
    computes: false,
  }));
}

// ── 10. Exports ───────────────────────────────────────────────────────────────
export const EXPORTS: Record<string, { en: string; tr: string; std?: string }> = {
  dxf: { en: 'DXF export (2D drawings, shafts, sheet flat patterns)', tr: 'DXF dışa aktarma (2D çizim, mil, sac açınım)', std: 'AutoCAD DXF R12/2000' },
  step: { en: 'STEP export (3D solids)', tr: 'STEP dışa aktarma (3D katı)', std: 'ISO 10303-21' },
  stl: { en: 'STL export (3D mesh)', tr: 'STL dışa aktarma (3D ağ)' },
  pdf: { en: 'PDF report / drawing', tr: 'PDF rapor / çizim' },
  csv: { en: 'CSV table export (BOM, cut lists, results)', tr: 'CSV tablo (BOM, kesim listesi, sonuçlar)' },
};
export function exportCapabilities(): Capability[] {
  return Object.entries(EXPORTS).map(([k, e]) => ({
    id: `export:${k}`,
    title: { en: e.en, tr: e.tr },
    domain: 'export',
    source: 'export:EXPORTS',
    sourceKey: k,
    keywords: words(k, 'export', 'download', 'file'),
    inputs: [],
    outputs: [],
    standards: e.std ? [e.std] : [],
    invoke: { tool: 'open.route', args: { route: k === 'dxf' ? '/cad-editor/' : '/design-studio/' } },
    computes: false,
  }));
}
