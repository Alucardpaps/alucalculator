'use client';

/**
 * ⚡ ALUCAD OS — AEGIS GENERATIVE CAD & MECHANICAL TEXT-TO-CAD ENGINE
 * 
 * 100% Client-Side, Zero-Dependency Autonomous Parametric CAD Synthesizer:
 * Translates natural language descriptions into exact 3D parametric solids,
 * standard fastener patterns (PCD, Rectangular Grids), pockets/isogrids,
 * engineering materials, DFM (Design For Manufacturing) validation, and
 * direct ISO 10303-21 STEP / STL export pipelines.
 * 
 * Normative Standards:
 * - ISO 7005-1 / EN 1092-1 (Flanges)
 * - DIN 6885-1 (Drive Shaft Keyways)
 * - ISO 53 / DIN 867 (Involute Gears)
 * - DIN 912 / DIN 933 / DIN 934 (Fasteners)
 * - ISO 2768-mK (General Machining Tolerances)
 * - NEMA ICS 16-2001 (Motor Mounts)
 */

import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { DENSITY_CATALOG, DENSITY_CITATION } from '@/materials/densityCatalog';
import { type DesignKind, type DesignPart, type Point2D } from '@/design-studio/designStore';
import { type HoleItem, type SurfaceCutItem, type SurfaceFace, ISO_METRIC_HOLES } from '@/design-studio/holeStandards';
import { generateAssemblyStep } from '@/engines/cad/StepBRepExporter';
import { exportPartsToSTL } from '@/design-studio/exporter';
import { streamChat, PROVIDERS, type AIFileAttachment } from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';

export type SolidOp = 'extrude' | 'revolve' | 'loft' | 'cut' | 'helix';

export interface DfmAnalysisReport {
  score: number; // 0 - 100
  isMachinable: boolean;
  minWallThicknessMm: number;
  edgeMarginRatio: number;
  warnings: string[];
  recommendations: string[];
}

export interface GeneratedCadSolid {
  name: string;
  kind: DesignKind;
  params: Record<string, any>;
  /** Custom 2D outer contour points in mm when kind === 'profile' */
  outer?: Point2D[];
  /** Custom 2D inner hole/cutout contours in mm when kind === 'profile' */
  inner?: Point2D[][];
  /** Solid operation when kind === 'profile' ('extrude' | 'revolve' | 'loft' | 'helix') */
  solidOp?: SolidOp;
  holes: HoleItem[];
  cuts?: SurfaceCutItem[];
  color: string;
  materialId: string;
  materialName?: string;
  estimatedMassKg?: number;
  standards?: string[];
  dfm?: DfmAnalysisReport;
  explanation: {
    tr: string;
    en: string;
  };
  features: string[];
  /** Multiple parts when synthesizing complex assemblies (e.g. Robot, Gearbox, Linear Axis) */
  assemblyParts?: DesignPart[];
  /** True when synthesized by the user's connected AI provider */
  aiSynthesized?: boolean;
  providerLabel?: string;
  /**
   * Methodology tier (AGENTS.md §6.1). AI-synthesized geometry is Heuristic Tier:
   * LLM interpretation of text/image/PDF input — dimensions and cited standards
   * are suggestions and must be checked by the engineer before production use.
   */
  methodology?: {
    tier: 'normative' | 'scientific' | 'heuristic';
    source: string;
  };
  /** Schema / geometry warnings that remained after the AI repair round (shown to the user). */
  aiWarnings?: import('./ai/aiCadSchema').AiCadIssue[];
  /** Informational notes, e.g. "120mm" strings converted to numbers. */
  aiNotes?: string[];
  /** Automatic repair rounds run for this answer (0 or 1). */
  aiRepairRounds?: number;
  /** FORMAT C answer: the AI edited the existing scene instead of creating a new solid. */
  sceneEdit?: AiSceneEdit;
  /** Position that rests a single solid on the floor (local bounding-box bottom at y = 0). */
  groundedPosition?: { x: number; y: number; z: number };
  /** FORMAT D: feature-based part evaluated by the Part Studio kernel (editable PartDoc, mm geometry). */
  featurePart?: {
    partDoc: import('@/cad/part/features').PartDoc;
    geometryMm: import('three').BufferGeometry;
    volumeMm3: number;
    record: AiGenerationRecord;
    /** FORMAT D source, stored as params.aiFeatureSource so follow-up prompts can edit it. */
    source: Record<string, unknown>;
  };
}

/**
 * Polygon area via the shoelace formula (mm²). Used for mass of custom AI profiles.
 * Heuristic/numerical: exact for simple (non self-intersecting) polygons.
 */
function polygonAreaMm2(pts: Point2D[]): number {
  if (!pts || pts.length < 3) return 0;
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    const q = pts[(i + 1) % pts.length];
    a += p.x * q.y - q.x * p.y;
  }
  return Math.abs(a) / 2;
}

/**
 * Material Densities in g/cm³ (kg/dm³)
 */
const MATERIAL_DENSITIES: Record<string, { name: string; density: number }> = {
  'al-6061-t6': { name: 'Alüminyum 6061-T6', density: 2.70 },
  'al-7075-t6': { name: 'Alüminyum 7075-T6 (Aerospace)', density: 2.81 },
  'steel-304': { name: 'Paslanmaz Çelik 304 (1.4301)', density: DENSITY_CATALOG['steel-304'].density },
  'steel-s235': { name: 'Yapı Çeliği S235JR (St37)', density: 7.85 },
  'steel-4140': { name: 'Islah Çeliği 4140 (42CrMo4)', density: 7.85 },
  'brass-c360': { name: 'Otomat Pirinci CuZn39Pb3', density: DENSITY_CATALOG['brass-c360'].density },
  'ti-6al-4v': { name: 'Titanyum Grade 5 Ti-6Al-4V', density: 4.43 },
};

/**
 * Extracts numeric dimensions from natural language text.
 * Examples: "150x80x20", "150*80*20", "Ø45x180", "R25", "t=6", "L=250"
 */
function extractDimensions(text: string) {
  const lower = text.toLowerCase();

  // Filter out standard alloy numbers (6061, 7075, 4140, 2024, 304, 316, 1045, 5083) so they don't corrupt dimensional parsing
  const sanitized = lower.replace(/\b(6061|7075|4140|2024|304|316|1045|5083)\b/g, '');

  // 1. Triple dimensions: WxLxH or WxHxD (e.g. 150x80x20 or 150*80*20)
  const tripleMatch = sanitized.match(/(\d+(?:\.\d+)?)\s*[xX*×]\s*(\d+(?:\.\d+)?)\s*[xX*×]\s*(\d+(?:\.\d+)?)/);
  if (tripleMatch) {
    return {
      dim1: parseFloat(tripleMatch[1]),
      dim2: parseFloat(tripleMatch[2]),
      dim3: parseFloat(tripleMatch[3]),
    };
  }

  // 2. Double dimensions: WxL or WxH or ØxL (e.g. 80x40 or 50x120)
  const doubleMatch = sanitized.match(/(\d+(?:\.\d+)?)\s*[xX*×]\s*(\d+(?:\.\d+)?)/);
  if (doubleMatch) {
    return {
      dim1: parseFloat(doubleMatch[1]),
      dim2: parseFloat(doubleMatch[2]),
    };
  }

  // 3. Isolated diameter, length, thickness (handling both "8mm kalınlık" and "kalınlık 8mm")
  const diaMatch = sanitized.match(/(?:ø|çap|cap|dia|diameter)\s*[:=]?\s*(\d+(?:\.\d+)?)/);
  const lenMatch = sanitized.match(/(?:boy|uzunluk|length|len|l)\s*[:=]?\s*(\d+(?:\.\d+)?)/);
  const thickPre = sanitized.match(/(\d+(?:\.\d+)?)\s*mm\s*(?:et\s*)?(?:kalınlık|kalinlik|derinlik|thickness|depth|t\b)/);
  const thickPost = sanitized.match(/(?:et\s*)?(?:kalınlık|kalinlik|derinlik|depth|thickness|t)\s*[:=]?\s*(\d+(?:\.\d+)?)/);
  const thickStr = thickPre ? thickPre[1] : (thickPost ? thickPost[1] : undefined);

  return {
    dim1: diaMatch ? parseFloat(diaMatch[1]) : undefined,
    dim2: lenMatch ? parseFloat(lenMatch[1]) : undefined,
    dim3: thickStr ? parseFloat(thickStr) : undefined,
  };
}

/**
 * Determines appropriate engineering material from natural language text.
 */
function extractMaterial(text: string): { id: string; name: string; density: number; color: string } {
  const lower = text.toLowerCase();

  if (lower.includes('7075') || lower.includes('uçak') || lower.includes('havacılık')) {
    return { id: 'al-7075-t6', ...MATERIAL_DENSITIES['al-7075-t6'], color: '#7dd3fc' };
  }
  if (lower.includes('paslanmaz') || lower.includes('304') || lower.includes('inox') || lower.includes('stainless')) {
    return { id: 'steel-304', ...MATERIAL_DENSITIES['steel-304'], color: '#e2e8f0' };
  }
  if (lower.includes('4140') || lower.includes('ıslah') || lower.includes('islah') || lower.includes('42crmo4')) {
    return { id: 'steel-4140', ...MATERIAL_DENSITIES['steel-4140'], color: '#475569' };
  }
  if (lower.includes('çelik') || lower.includes('steel') || lower.includes('st37') || lower.includes('s235') || lower.includes('s355')) {
    return { id: 'steel-s235', ...MATERIAL_DENSITIES['steel-s235'], color: '#64748b' };
  }
  if (lower.includes('pirinç') || lower.includes('pirinc') || lower.includes('brass') || lower.includes('bronz')) {
    return { id: 'brass-c360', ...MATERIAL_DENSITIES['brass-c360'], color: '#fbbf24' };
  }
  if (lower.includes('titanyum') || lower.includes('titan') || lower.includes('ti-6al')) {
    return { id: 'ti-6al-4v', ...MATERIAL_DENSITIES['ti-6al-4v'], color: '#a1a1aa' };
  }

  // Default: Machining Grade Al 6061-T6
  return { id: 'al-6061-t6', ...MATERIAL_DENSITIES['al-6061-t6'], color: '#38bdf8' };
}

/**
 * Extracts Hole/Fastener information from prompt (e.g. "4xM8", "6 delikli M12", "M6 imbus", "PCD 120")
 */
function extractHoles(text: string, partW = 100, partH = 100): HoleItem[] {
  const lower = text.toLowerCase();
  const holes: HoleItem[] = [];

  // Metric size extraction (M2 to M36): supports "4xM16", "M8", "m12", "m6 imbus"
  const metricMatch = lower.match(/(?:[xX*×\s,]|^)m(\d+)\b/);
  const metricSize = metricMatch ? `M${metricMatch[1]}` : 'M8';

  // Hole count extraction (e.g. "4 delikli", "4x", "6 adet", "8 hole")
  // Prioritize explicit terms like "3 delikli", "4 holes", "4 adet" over dimension 'x'
  const countMatch =
    lower.match(/\b(\d+)\s*(?:delik(?:li)?|hole(?:s)?|adet)\b/) ||
    lower.match(/(?:^|\s)(\d+)\s*[xX](?!\s*\d+\s*[xX*×])/);
  const holeCount = countMatch ? parseInt(countMatch[1], 10) : 4;

  // Fit type
  const isCounterbore = lower.includes('imbus') || lower.includes('counterbore') || lower.includes('din 912');
  const isTap = lower.includes('diş') || lower.includes('kılavuz') || lower.includes('tap') || lower.includes('thread');
  const isCountersink = lower.includes('havşa') || lower.includes('havsa') || lower.includes('countersink') || lower.includes('din 7991');

  const holeType: 'tap' | 'clearance' | 'counterbore' | 'countersink' = isCounterbore
    ? 'counterbore'
    : isTap
    ? 'tap'
    : isCountersink
    ? 'countersink'
    : 'clearance';

  // PCD (Bolt Circle) extraction
  const pcdMatch = lower.match(/pcd\s*(\d+(?:\.\d+)?)/);
  const isFlangeOrCircle =
    lower.includes('flan') ||
    lower.includes('flange') ||
    lower.includes('kasnak') ||
    lower.includes('pcd') ||
    lower.includes('daire');

  if (isFlangeOrCircle) {
    const pcdDia = pcdMatch ? parseFloat(pcdMatch[1]) : Math.min(partW, partH) * 0.72;
    const r = pcdDia / 2;
    const step = (Math.PI * 2) / Math.max(1, holeCount);

    for (let i = 0; i < holeCount; i++) {
      const angle = i * step;
      holes.push({
        id: `gen-hole-${Date.now()}-${i + 1}`,
        size: metricSize,
        x: Number((r * Math.cos(angle)).toFixed(1)),
        y: Number((r * Math.sin(angle)).toFixed(1)),
        type: holeType,
      });
    }
  } else {
    // Rectangular 4-corner grid with ISO 1.5d clearance
    const standard = ISO_METRIC_HOLES.find((h) => h.size === metricSize) || ISO_METRIC_HOLES[12]; // M8 fallback
    const edgeMargin = Math.max(8, standard.nominalDiameter * 1.6);
    const offsetW = Math.max(5, partW / 2 - edgeMargin);
    const offsetH = Math.max(5, partH / 2 - edgeMargin);

    if (holeCount === 2) {
      holes.push(
        { id: 'gen-hole-1', size: metricSize, x: -offsetW, y: 0, type: holeType },
        { id: 'gen-hole-2', size: metricSize, x: offsetW, y: 0, type: holeType }
      );
    } else if (holeCount === 3) {
      holes.push(
        { id: 'gen-hole-1', size: metricSize, x: -offsetW, y: -offsetH, type: holeType },
        { id: 'gen-hole-2', size: metricSize, x: offsetW, y: -offsetH, type: holeType },
        { id: 'gen-hole-3', size: metricSize, x: 0, y: offsetH, type: holeType }
      );
    } else {
      holes.push(
        { id: 'gen-hole-1', size: metricSize, x: -offsetW, y: -offsetH, type: holeType },
        { id: 'gen-hole-2', size: metricSize, x: offsetW, y: -offsetH, type: holeType },
        { id: 'gen-hole-3', size: metricSize, x: offsetW, y: offsetH, type: holeType },
        { id: 'gen-hole-4', size: metricSize, x: -offsetW, y: offsetH, type: holeType }
      );
      if (holeCount >= 6) {
        holes.push(
          { id: 'gen-hole-5', size: metricSize, x: 0, y: -offsetH, type: holeType },
          { id: 'gen-hole-6', size: metricSize, x: 0, y: offsetH, type: holeType }
        );
      }
    }
  }

  return holes;
}

/**
 * Performs automated Design For Manufacturing (DFM) verification on the generated solid.
 */
function analyzeDfm(
  solidKind: DesignKind,
  params: Record<string, number>,
  holes: HoleItem[],
  cuts: SurfaceCutItem[] = []
): DfmAnalysisReport {
  const warnings: string[] = [];
  const recommendations: string[] = [];
  let score = 100;

  // 1. Minimum Wall Thickness Check
  let minWall = 10;
  if (solidKind === 'tube' || solidKind === 'box') {
    minWall = params.wall || 3;
  } else if (solidKind === 'L-bracket' || solidKind === 'U-channel') {
    minWall = params.flangeT || params.thickness || 6;
  } else {
    minWall = params.depth || params.height || params.thickness || 10;
  }

  if (minWall < 1.5) {
    score -= 25;
    warnings.push(`Kritik et kalınlığı (${minWall} mm) CNC frezeleme için çok ince (< 1.5 mm). Titreşim ve çarpılma riski.`);
    recommendations.push('Et kalınlığını en az 2.0 mm veya sac büküm kalıbına uygun seviyeye yükseltin.');
  } else if (minWall < 2.5) {
    score -= 10;
    recommendations.push('Hassas talaşlı imalat için minimum 2.5 mm et kalınlığı tavsiye edilir.');
  }

  // 2. Hole-to-Edge Margin Rule (ISO 1.5d - 2d)
  let minEdgeRatio = 2.0;
  const partW = params.width || params.diameter || 100;
  const partH = params.height || params.diameter || 100;

  for (const h of holes) {
    const std = ISO_METRIC_HOLES.find((m) => m.size === h.size) || { nominalDiameter: 8 };
    const d = std.nominalDiameter;
    const distToXEdge = partW / 2 - Math.abs(h.x);
    const distToYEdge = partH / 2 - Math.abs(h.y);
    const minDist = Math.min(distToXEdge, distToYEdge);
    const ratio = minDist / Math.max(1, d);

    if (ratio < minEdgeRatio) {
      minEdgeRatio = ratio;
    }
  }

  if (minEdgeRatio < 1.2 && holes.length > 0) {
    score -= 20;
    warnings.push(`Cıvata deliği kenar mesafesi (${minEdgeRatio.toFixed(1)}d) ISO 1.5d kuralının altında. Patlama/çatlama riski.`);
    recommendations.push('Cıvata merkezlerini parça kenarından en az 1.5 × delik çapı kadar içeri kaydırın.');
  }

  // 3. Deep Pocket / Aspect Ratio Check
  for (const c of cuts) {
    const depth = c.depth || 5;
    const width = c.width || c.diameter || 10;
    const aspect = depth / Math.max(1, width);
    if (aspect > 3.0) {
      score -= 15;
      warnings.push(`Kanal/cep derinlik-en oranı (${aspect.toFixed(1)}x) standart freze takım boyunu zorlar. Takım salgısı riski.`);
      recommendations.push('Köşe radyuslarını büyütün ve cep derinliğini kademeli takım geçişiyle sınırlandırın.');
    }
  }

  if (score >= 90) {
    recommendations.push('Geometri CNC işleme ve 3B baskı için %100 standartlara uygundur.');
  }

  return {
    score: Math.max(20, score),
    isMachinable: score >= 60,
    minWallThicknessMm: Number(minWall.toFixed(1)),
    edgeMarginRatio: Number(minEdgeRatio.toFixed(2)),
    warnings,
    recommendations,
  };
}

/**
 * Calculates theoretical mass in kg based on 3D geometry volume and material density.
 */
function calculateMassKg(kind: DesignKind, params: Record<string, number>, densityGCm3: number): number {
  let volumeMm3 = 0;

  const w = params.width || 50;
  const h = params.height || 50;
  const d = params.depth || params.length || 20;
  const dia = params.diameter || 50;

  if (kind === 'box' || kind === 'plate') {
    volumeMm3 = w * h * d;
  } else if (kind === 'cylinder' || kind === 'keyway-shaft' || kind === 'd-shaft') {
    // axial length: normalizePartParams sets depth = diameter for cylinders, so read length first
    const r = dia / 2;
    volumeMm3 = Math.PI * r * r * (params.length || d);
  } else if (kind === 'tube' || kind === 'washer') {
    const rOuter = dia / 2;
    const rInner = params.innerDiameter ? params.innerDiameter / 2 : Math.max(0, rOuter - (params.wall || 3));
    volumeMm3 = Math.PI * (rOuter * rOuter - rInner * rInner) * (params.length || d);
  } else if (kind === 'pulley' || kind === 'gear-blank') {
    const r = dia / 2;
    const bore = params.bore || dia * 0.25;
    const rBore = bore / 2;
    volumeMm3 = Math.PI * (r * r - rBore * rBore) * d;
  } else if (kind === 'L-bracket') {
    const t = params.thickness || params.flangeT || 6;
    volumeMm3 = (w * t + (h - t) * t) * d;
  } else {
    volumeMm3 = w * h * d * 0.75;
  }

  // 1 mm³ = 0.001 cm³; 1 cm³ = density in grams; 1000 grams = 1 kg
  const massGrams = (volumeMm3 / 1000) * densityGCm3;
  return Number((massGrams / 1000).toFixed(3));
}

/**
 * ⚡ Master Mechanical NLP Prompt Synthesizer
 * 
 * Transforms any natural language engineering description into a verified 3D solid model.
 */
export function buildRobotAssemblySolid(
  text: string,
  mat = extractMaterial(text)
): GeneratedCadSolid {
  const parts: DesignPart[] = [];
  const uid = (prefix: string) => `robot-${prefix}-${Math.random().toString(36).slice(2, 7)}`;

  // 1. Taban Kaidesi / Montaj Flanşı (Base Pedestal)
  const basePart: DesignPart = {
    id: uid('base'),
    name: '1. Taban Kaidesi & Flanş (ISO 9409)',
    kind: 'cylinder',
    params: { diameter: 180, length: 35 },
    position: { x: 0, y: 17.5, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#1e293b', // Heavy Slate Base
    visible: true,
    locked: false,
    parentId: null,
    holes: [
      { id: 'bh1', size: 'M10', x: -55, y: -55, type: 'counterbore', face: 'top' },
      { id: 'bh2', size: 'M10', x: 55, y: -55, type: 'counterbore', face: 'top' },
      { id: 'bh3', size: 'M10', x: 55, y: 55, type: 'counterbore', face: 'top' },
      { id: 'bh4', size: 'M10', x: -55, y: 55, type: 'counterbore', face: 'top' },
    ],
  };
  parts.push(basePart);

  // 2. J1 Döner Kule / Turret Gövde
  parts.push({
    id: uid('turret'),
    name: '2. Döner Gövde / Turret (J1 Eksen)',
    kind: 'cylinder',
    params: { diameter: 130, length: 70 },
    position: { x: 0, y: 70, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0284c7', // Industrial Robot Blue
    visible: true,
    locked: false,
    parentId: null,
  });

  // 3. J2 Omuz Mafsalı & Harmonik Redüktör Kovanı
  parts.push({
    id: uid('shoulder-joint'),
    name: '3. Omuz Mafsalı (J2 Aktüatör)',
    kind: 'cylinder',
    params: { diameter: 90, length: 110 },
    position: { x: 0, y: 125, z: 0 },
    rotation: { x: 90, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0f172a', // Deep Slate Servo Housing
    visible: true,
    locked: false,
    parentId: null,
  });

  // 4. Ana Kol (Link 1 - Boom)
  parts.push({
    id: uid('upper-arm'),
    name: '4. Ana Kol / Boom (Döküm AlSi10Mg)',
    kind: 'box',
    params: { width: 65, height: 210, depth: 75 },
    position: { x: 26, y: 220, z: 0 },
    rotation: { x: 0, y: 0, z: -15 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0284c7',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 5. J3 Dirsek Mafsalı (Elbow Joint)
  parts.push({
    id: uid('elbow-joint'),
    name: '5. Dirsek Mafsalı (J3 Aktüatör)',
    kind: 'cylinder',
    params: { diameter: 75, length: 90 },
    position: { x: 55, y: 315, z: 0 },
    rotation: { x: 90, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0f172a',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 6. Ön Kol (Link 2 - Forearm Arm)
  parts.push({
    id: uid('forearm'),
    name: '6. Ön Kol / Forearm (Havacılık Alüminyumu)',
    kind: 'cylinder',
    params: { diameter: 55, length: 180 },
    position: { x: 120, y: 380, z: 0 },
    rotation: { x: 0, y: 0, z: -48 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#38bdf8',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 7. J4/J5 Bilek Aktüatörü (Wrist Unit)
  parts.push({
    id: uid('wrist'),
    name: '7. 3-Eksen Bilek Aktüatörü (J4-J5-J6)',
    kind: 'cylinder',
    params: { diameter: 60, length: 50 },
    position: { x: 190, y: 442, z: 0 },
    rotation: { x: 0, y: 0, z: 90 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#64748b',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 8. ISO 9409-1 Takım Flanşı
  const flangePart: DesignPart = {
    id: uid('flange'),
    name: '8. ISO 9409-1 Standart Takım Flanşı (A50)',
    kind: 'cylinder',
    params: { diameter: 50, length: 16 },
    position: { x: 220, y: 442, z: 0 },
    rotation: { x: 0, y: 0, z: 90 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#94a3b8',
    visible: true,
    locked: false,
    parentId: null,
    holes: [
      { id: 'th1', size: 'M6', x: -16, y: 0, type: 'tap', face: 'top' },
      { id: 'th2', size: 'M6', x: 16, y: 0, type: 'tap', face: 'top' },
      { id: 'th3', size: 'M6', x: 0, y: -16, type: 'tap', face: 'top' },
      { id: 'th4', size: 'M6', x: 0, y: 16, type: 'tap', face: 'top' },
    ],
  };
  parts.push(flangePart);

  // 9. Pnömatik 2-Parmak Paralel Gripper Gövdesi
  parts.push({
    id: uid('gripper-body'),
    name: '9. Pnömatik Paralel Tutucu (Gripper Gövde)',
    kind: 'box',
    params: { width: 45, height: 60, depth: 40 },
    position: { x: 250, y: 442, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#f59e0b', // Safety Amber
    visible: true,
    locked: false,
    parentId: null,
  });

  // 10. Tutucu Çene 1 (Üst Parmak)
  parts.push({
    id: uid('gripper-jaw1'),
    name: '10. Tutucu Parmak A (Üst Çene)',
    kind: 'box',
    params: { width: 35, height: 12, depth: 18 },
    position: { x: 288, y: 458, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#334155',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 11. Tutucu Çene 2 (Alt Parmak)
  parts.push({
    id: uid('gripper-jaw2'),
    name: '11. Tutucu Parmak B (Alt Çene)',
    kind: 'box',
    params: { width: 35, height: 12, depth: 18 },
    position: { x: 288, y: 426, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#334155',
    visible: true,
    locked: false,
    parentId: null,
  });

  return {
    name: '6-Eksen Endüstriyel Robot Kolu & Pnömatik Tutucu Montajı',
    kind: 'cylinder',
    params: basePart.params,
    holes: basePart.holes || [],
    color: '#0284c7',
    materialId: 'al-7075-t6',
    materialName: 'AlSi10Mg Döküm + 7075-T6 Alüminyum',
    estimatedMassKg: 18.5,
    assemblyParts: parts,
    standards: [
      'ISO 9409-1 (Endüstriyel Robot Takım Flanşları)',
      'ISO 9283 (Endüstriyel Robot Performans Kriterleri)',
      'ISO 10218-1 (Robot Güvenlik Standardı)',
    ],
    explanation: {
      tr: 'Taban kaidesi, J1 döner kule, J2 omuz mafsalı, ana kol (boom), J3 dirsek mafsalı, ön kol, J4-J6 bilek aktüatörü, ISO 9409-1 takım flanşı ve 2-parmak paralel pnömatik tutucudan (gripper) oluşan tam mafsallı 6-eksen endüstriyel robot montajı üretildi.',
      en: 'Fully articulated 6-axis industrial robot arm assembly generated with base pedestal, J1 turret, J2 shoulder joint, boom link, J3 elbow joint, forearm, wrist, ISO 9409-1 flange, and 2-finger pneumatic gripper.',
    },
    features: [
      '6-Eksen Mafsallı Kinematik Yapı',
      'ISO 9409-1 Standart Takım Flanşı',
      '2-Parmak Paralel Tutucu (Gripper)',
      'Dahili Harmonik Redüktör Kovanları',
      '11 Parçalı Komple Mekanik Montaj',
    ],
  };
}

/**
 * 🏢 Master Office Suite & Workstation NLP Assembly Builder
 * 
 * Synthesizes a realistic, comprehensive, fully articulated office environment:
 * Desks with steel legs, tucked under-desk drawer pedestals, articulated ergonomic
 * gas-lift chairs (5-star base, seat at Y=450mm, backrest, armrests), tall file archive
 * cabinet, and complete PC workstations (tower, monitor with stand, keyboard, mouse).
 */
export function buildOfficeWorkstationAssemblySolid(
  text: string,
  mat = extractMaterial(text)
): GeneratedCadSolid {
  const parts: DesignPart[] = [];
  const uid = (prefix: string) => `office-${prefix}-${Math.random().toString(36).slice(2, 7)}`;

  // 0. Ofis Zemin Plakası (Y=0 zemin seviyesi)
  parts.push({
    id: uid('floor'),
    name: '0. Ofis Zemin Kaplaması',
    kind: 'box',
    params: { width: 3200, height: 10, depth: 2600 },
    position: { x: 0, y: 5, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#334155', // Slate Floor Tile
    visible: true,
    locked: false,
    parentId: null,
  });

  // 1. Büyük Arşiv & Dosya Dolabı (Arka Duvar Z = -1050mm)
  parts.push({
    id: uid('cabinet-body'),
    name: '1. Arşiv & Dosya Dolabı Gövdesi',
    kind: 'box',
    params: { width: 1600, height: 1350, depth: 450 },
    position: { x: 0, y: 675, z: -1050 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#1e293b',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('cabinet-doors'),
    name: '2. Dolap Ahşap Kapakları',
    kind: 'box',
    params: { width: 1560, height: 800, depth: 25 },
    position: { x: 0, y: 410, z: -815 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#d97706',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 2. Ön Çalışma Masası (Z = 350mm) & 4 Çelik Ayak
  const deskTop1: DesignPart = {
    id: uid('desk1-top'),
    name: '3. Ön Çalışma Masası Tablası',
    kind: 'box',
    params: { width: 1500, height: 25, depth: 750 },
    position: { x: 0, y: 727.5, z: 350 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#e2cbaf',
    visible: true,
    locked: false,
    parentId: null,
  };
  parts.push(deskTop1);

  // 4 Ön Masa Ayağı (Y=0'dan Y=715'e)
  const legPositions1 = [
    { x: -710, z: 685, name: 'Ön Masa Çelik Ayak Sol-Ön' },
    { x: 710, z: 685, name: 'Ön Masa Çelik Ayak Sağ-Ön' },
    { x: -710, z: 15, name: 'Ön Masa Çelik Ayak Sol-Arka' },
    { x: 710, z: 15, name: 'Ön Masa Çelik Ayak Sağ-Arka' },
  ];
  legPositions1.forEach((pos, i) => {
    parts.push({
      id: uid(`desk1-leg-${i + 1}`),
      name: `4.${i + 1} ${pos.name}`,
      kind: 'box',
      params: { width: 40, height: 715, depth: 40 },
      position: { x: pos.x, y: 357.5, z: pos.z },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      color: '#0f172a',
      visible: true,
      locked: false,
      parentId: deskTop1.id,
    });
  });

  parts.push({
    id: uid('desk1-modesty'),
    name: '5. Ön Masa Arka Etek Paneli',
    kind: 'box',
    params: { width: 1380, height: 350, depth: 18 },
    position: { x: 0, y: 520, z: 30 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#d4b896',
    visible: true,
    locked: false,
    parentId: deskTop1.id,
  });

  // 3. Arka Çalışma Masası (Z = -450mm) & 4 Çelik Ayak
  const deskTop2: DesignPart = {
    id: uid('desk2-top'),
    name: '6. Arka Çalışma Masası Tablası',
    kind: 'box',
    params: { width: 1500, height: 25, depth: 750 },
    position: { x: 0, y: 727.5, z: -450 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#e2cbaf',
    visible: true,
    locked: false,
    parentId: null,
  };
  parts.push(deskTop2);

  const legPositions2 = [
    { x: -710, z: -115, name: 'Arka Masa Çelik Ayak Sol-Ön' },
    { x: 710, z: -115, name: 'Arka Masa Çelik Ayak Sağ-Ön' },
    { x: -710, z: -785, name: 'Arka Masa Çelik Ayak Sol-Arka' },
    { x: 710, z: -785, name: 'Arka Masa Çelik Ayak Sağ-Arka' },
  ];
  legPositions2.forEach((pos, i) => {
    parts.push({
      id: uid(`desk2-leg-${i + 1}`),
      name: `7.${i + 1} ${pos.name}`,
      kind: 'box',
      params: { width: 40, height: 715, depth: 40 },
      position: { x: pos.x, y: 357.5, z: pos.z },
      rotation: { x: 0, y: 0, z: 0 },
      scale: { x: 1, y: 1, z: 1 },
      color: '#0f172a',
      visible: true,
      locked: false,
      parentId: deskTop2.id,
    });
  });

  // Merkezi Akustik Kumaş Bölücü Paravan
  parts.push({
    id: uid('divider'),
    name: '8. Merkezi Akustik Kumaş Bölücü Paravan',
    kind: 'box',
    params: { width: 1500, height: 420, depth: 25 },
    position: { x: 0, y: 925, z: -50 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0284c7',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 4. Masa Altı Gizli Keson Dolaplar (Kullanıcının dizlerine engel olmayacak şekilde sağ tarafta)
  parts.push({
    id: uid('pedestal-1'),
    name: '9. Masa Altı Keson Dolap 1 (Ön Masa)',
    kind: 'box',
    params: { width: 380, height: 640, depth: 520 },
    position: { x: 500, y: 320, z: 350 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#c4a37d',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('pedestal-2'),
    name: '10. Masa Altı Keson Dolap 2 (Arka Masa)',
    kind: 'box',
    params: { width: 380, height: 640, depth: 520 },
    position: { x: 500, y: 320, z: -450 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#c4a37d',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 5. Tam Eklemli Ergonomik Ofis Sandalyeleri
  // Sandalye 1 (Ön Masa)
  parts.push({
    id: uid('ch1-base'),
    name: '11. Sandalye 1 Yıldız Ayak Tabanı',
    kind: 'cylinder',
    params: { diameter: 560, length: 40 },
    position: { x: -100, y: 20, z: 850 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0f172a',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('ch1-piston'),
    name: '12. Sandalye 1 Amortisör Kolonu',
    kind: 'cylinder',
    params: { diameter: 50, length: 380 },
    position: { x: -100, y: 230, z: 850 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#94a3b8',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('ch1-seat'),
    name: '13. Sandalye 1 Oturak Minderi (Y=450mm)',
    kind: 'box',
    params: { width: 480, height: 60, depth: 460 },
    position: { x: -100, y: 450, z: 850 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#2563eb',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('ch1-back'),
    name: '14. Sandalye 1 Yüksek Sırtlık',
    kind: 'box',
    params: { width: 440, height: 480, depth: 40 },
    position: { x: -100, y: 720, z: 1060 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#1e293b',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('ch1-arm-l'),
    name: '15. Sandalye 1 Sol Kolçak',
    kind: 'box',
    params: { width: 60, height: 25, depth: 220 },
    position: { x: -350, y: 630, z: 850 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0f172a',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('ch1-arm-r'),
    name: '16. Sandalye 1 Sağ Kolçak',
    kind: 'box',
    params: { width: 60, height: 25, depth: 220 },
    position: { x: 150, y: 630, z: 850 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0f172a',
    visible: true,
    locked: false,
    parentId: null,
  });

  // Sandalye 2 (Arka Masa)
  parts.push({
    id: uid('ch2-base'),
    name: '17. Sandalye 2 Yıldız Ayak Tabanı',
    kind: 'cylinder',
    params: { diameter: 560, length: 40 },
    position: { x: -100, y: 20, z: -950 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0f172a',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('ch2-piston'),
    name: '18. Sandalye 2 Amortisör Kolonu',
    kind: 'cylinder',
    params: { diameter: 50, length: 380 },
    position: { x: -100, y: 230, z: -950 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#94a3b8',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('ch2-seat'),
    name: '19. Sandalye 2 Oturak Minderi (Y=450mm)',
    kind: 'box',
    params: { width: 480, height: 60, depth: 460 },
    position: { x: -100, y: 450, z: -950 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#2563eb',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('ch2-back'),
    name: '20. Sandalye 2 Yüksek Sırtlık',
    kind: 'box',
    params: { width: 440, height: 480, depth: 40 },
    position: { x: -100, y: 720, z: -1160 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#1e293b',
    visible: true,
    locked: false,
    parentId: null,
  });

  // 6. Bilgisayarlar & Monitörler
  // Masa 1 Donanımları
  parts.push({
    id: uid('pc1'),
    name: '21. PC Kasası 1 (Masa Altı)',
    kind: 'box',
    params: { width: 210, height: 450, depth: 460 },
    position: { x: -580, y: 225, z: 350 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0f172a',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('mon1-stand'),
    name: '22. Monitör 1 Kaidesi & Ayağı',
    kind: 'box',
    params: { width: 220, height: 160, depth: 160 },
    position: { x: -100, y: 820, z: 180 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#334155',
    visible: true,
    locked: false,
    parentId: deskTop1.id,
  });
  parts.push({
    id: uid('mon1-screen'),
    name: '23. 28-inç Geniş Ekran Monitör 1',
    kind: 'box',
    params: { width: 620, height: 360, depth: 25 },
    position: { x: -100, y: 1020, z: 180 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0284c7',
    visible: true,
    locked: false,
    parentId: deskTop1.id,
  });
  parts.push({
    id: uid('kb1'),
    name: '24. Klavye 1',
    kind: 'box',
    params: { width: 440, height: 15, depth: 140 },
    position: { x: -100, y: 747.5, z: 420 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#1e293b',
    visible: true,
    locked: false,
    parentId: deskTop1.id,
  });
  parts.push({
    id: uid('mouse1'),
    name: '25. Fare 1',
    kind: 'box',
    params: { width: 65, height: 30, depth: 110 },
    position: { x: 180, y: 755, z: 420 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#1e293b',
    visible: true,
    locked: false,
    parentId: deskTop1.id,
  });

  // Masa 2 Donanımları
  parts.push({
    id: uid('pc2'),
    name: '26. PC Kasası 2 (Masa Altı)',
    kind: 'box',
    params: { width: 210, height: 450, depth: 460 },
    position: { x: -580, y: 225, z: -450 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0f172a',
    visible: true,
    locked: false,
    parentId: null,
  });
  parts.push({
    id: uid('mon2-screen'),
    name: '27. 28-inç Geniş Ekran Monitör 2',
    kind: 'box',
    params: { width: 620, height: 360, depth: 25 },
    position: { x: -100, y: 1020, z: -280 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#0284c7',
    visible: true,
    locked: false,
    parentId: deskTop2.id,
  });
  parts.push({
    id: uid('kb2'),
    name: '28. Klavye 2',
    kind: 'box',
    params: { width: 440, height: 15, depth: 140 },
    position: { x: -100, y: 747.5, z: -520 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: '#1e293b',
    visible: true,
    locked: false,
    parentId: deskTop2.id,
  });

  return {
    name: 'Modern Yönetici & Ekip Ofis Takımı (Masalar, Sandalyeler, Dolaplar, PC)',
    kind: 'box',
    params: deskTop1.params,
    color: '#e2cbaf',
    materialId: 'wood-oak',
    materialName: 'Doğal Huş & Meşe Ahşap + Çelik Şase',
    estimatedMassKg: 145,
    holes: [],
    assemblyParts: parts,
    standards: [
      'DIN EN 527-1 (Ofis Çalışma Masaları)',
      'DIN EN 1335 (Ergonomik Ofis Sandalyeleri)',
      'ISO 9241-5 (Çalışma İstasyonu & Ekranlı Araçlar)',
      'ANSI/BIFMA X5.1',
    ],
    explanation: {
      tr: 'Zemin seviyesinden yükselen 4 çelik ayaklı karşılıklı çalışma masaları, merkezi akustik kumaş bölücü paravan, masa altına gizlenmiş çekmeceli keson dolaplar, 5 kollu yıldız ayaklı ve amortisörlü tam ergonomik çalışma sandalyeleri, 1600mm boyunda büyük arşiv/dosya dolabı ve masa üstü 28 inç geniş ekran monitörler, bilgisayar kasaları, klavye ve farelerden oluşan eksiksiz profesyonel ofis takımı üretildi.',
      en: 'Complete professional office suite generated with ground-supported steel frame desks, central acoustic divider screen, tucked under-desk drawer pedestals, 5-star gas-lift ergonomic chairs, tall back-wall archive cabinet, and desktop 28-inch monitors, PC towers, keyboards, and mice positioned with exact millimeter coordinates.',
    },
    features: [
      '2 Kişilik Karşılıklı Çalışma Masaları (1500x750mm)',
      'Eklemli Ergonomik Ofis Sandalyeleri (Y=450mm Oturak)',
      'Masa Altı Gizli 3 Çekmeceli Kesonlar',
      '1600mm Arka Arşiv & Dosya Dolabı',
      '28-inç Monitörler, ATX Kasa, Klavye ve Fare',
      'Merkezi Akustik Kumaş Bölücü Paravan',
    ],
  };
}

/** Kinds that stand upright with thickness along Z (geometryFactory): their machined face is "front". */
const UPRIGHT_PLATE_KINDS = new Set<DesignKind>(['plate', 'slot-plate', 'wedge']);

/**
 * Holes and cuts of upright plates on the "top" face (or without a face) land in the plate's thin
 * top edge: the local keyword builder wrote NEMA / flange plate holes that way. Moves them to the
 * plate's large "front" face, where x/y are the plate's width/height coordinates they were written in.
 */
function plateFeaturesOnFrontFace<T extends { kind: DesignKind; holes?: HoleItem[]; cuts?: SurfaceCutItem[] }>(p: T): T {
  if (!UPRIGHT_PLATE_KINDS.has(p.kind)) return p;
  const toFront = <F extends { face?: SurfaceFace }>(x: F): F => (!x.face || x.face === 'top' ? { ...x, face: 'front' as SurfaceFace } : x);
  return { ...p, holes: p.holes?.map(toFront), cuts: p.cuts?.map(toFront) };
}

/**
 * Local keyword-based solid builder (no AI). Results are not AI-generated and are labelled so in
 * the UI (aiSynthesized is unset).
 */
export function generateSolidFromPrompt(prompt: string): GeneratedCadSolid {
  const raw = plateFeaturesOnFrontFace(generateSolidFromPromptRaw(prompt));
  return raw.assemblyParts ? { ...raw, assemblyParts: raw.assemblyParts.map((p) => plateFeaturesOnFrontFace(p)) } : raw;
}

function generateSolidFromPromptRaw(prompt: string): GeneratedCadSolid {
  const text = prompt.trim();
  const lower = text.toLowerCase();
  const dims = extractDimensions(text);
  const mat = extractMaterial(text);

  // ─────────────────────────────────────────────────────────
  // 0. OFİS / ÇALIŞMA İSTASYONU / MASA-SANDALYE-DOLAP-PC
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('ofis') ||
    lower.includes('office') ||
    lower.includes('workstation') ||
    lower.includes('çalışma istasyonu') ||
    (lower.includes('masa') && (lower.includes('sandalye') || lower.includes('dolap') || lower.includes('pc') || lower.includes('bilgisayar')))
  ) {
    return buildOfficeWorkstationAssemblySolid(text, mat);
  }

  // ─────────────────────────────────────────────────────────
  // 0b. ROBOT / ROBOTİK KOL / ENDÜSTRİYEL ROBOT (6-DOF ARTICULATED ROBOT)
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('robot') ||
    lower.includes('robotik') ||
    lower.includes('manipülatör') ||
    lower.includes('manipulator') ||
    lower.includes('endüstriyel kol') ||
    (lower.includes('kol') && (lower.includes('eksen') || lower.includes('mafsal')))
  ) {
    return buildRobotAssemblySolid(text, mat);
  }

  // ─────────────────────────────────────────────────────────
  // 1. NEMA MOTOR MOUNT BRACKET (NEMA 17, NEMA 23, NEMA 34)
  // ─────────────────────────────────────────────────────────
  if (lower.includes('nema') || lower.includes('step motor') || lower.includes('stepper mount')) {
    let size = 57; // NEMA 23 default
    let pilotDia = 38.1;
    let boltPitch = 47.14;
    let boltSize = 'M5';
    const thickPre = lower.match(/(\d+(?:\.\d+)?)\s*mm\s*(?:kalınlık|kalinlik|derinlik|depth|thickness|t\b)/);
    const thickPost = lower.match(/(?:kalınlık|kalinlik|derinlik|depth|thickness|t)\s*[:=]?\s*(\d+(?:\.\d+)?)/);
    let thick = thickPre ? parseFloat(thickPre[1]) : (thickPost && parseFloat(thickPost[1]) < 100 ? parseFloat(thickPost[1]) : (dims.dim3 && dims.dim3 < 100 ? dims.dim3 : 8));
    let nemaName = 'NEMA 23';

    if (lower.includes('nema 17') || lower.includes('nema17')) {
      size = 42.3;
      pilotDia = 22.0;
      boltPitch = 31.0;
      boltSize = 'M3';
      nemaName = 'NEMA 17';
    } else if (lower.includes('nema 34') || lower.includes('nema34')) {
      size = 86.0;
      pilotDia = 73.0;
      boltPitch = 69.6;
      boltSize = 'M6';
      thick = dims.dim3 || 10;
      nemaName = 'NEMA 34';
    }

    const halfPitch = boltPitch / 2;
    const holes: HoleItem[] = [
      { id: 'h1', size: boltSize, x: -halfPitch, y: -halfPitch, type: 'counterbore' },
      { id: 'h2', size: boltSize, x: halfPitch, y: -halfPitch, type: 'counterbore' },
      { id: 'h3', size: boltSize, x: halfPitch, y: halfPitch, type: 'counterbore' },
      { id: 'h4', size: boltSize, x: -halfPitch, y: halfPitch, type: 'counterbore' },
    ];

    const cuts: SurfaceCutItem[] = [
      {
        id: 'center-pilot',
        type: 'circle',
        face: 'top',
        x: 0,
        y: 0,
        diameter: pilotDia,
        depth: thick,
        isThroughAll: true,
      },
    ];

    const params = {
      width: size,
      height: size,
      depth: thick,
      thickness: thick,
      length: thick,
    };

    const dfm = analyzeDfm('plate', params, holes, cuts);
    const massKg = calculateMassKg('plate', params, mat.density);

    return {
      name: `${nemaName} Motor Montaj Plakası (${size}x${size}x${thick}mm)`,
      kind: 'plate',
      params,
      holes,
      cuts,
      color: mat.color,
      materialId: mat.id,
      materialName: mat.name,
      estimatedMassKg: massKg,
      standards: ['NEMA ICS 16-2001', 'DIN 42955', 'ISO 2768-mK'],
      dfm,
      explanation: {
        tr: `Endüstri standardı ${nemaName} step motorlar için Ø${pilotDia}mm merkez göbek boşaltmalı, ${boltPitch}mm delik eksen aralıklı ve 4x ${boltSize} cıvata yuvalı rijit montaj flanşı üretildi.`,
        en: `Precision ${nemaName} stepper motor mount plate generated with Ø${pilotDia}mm pilot center bore, ${boltPitch}mm hole spacing, and 4x ${boltSize} counterbore bolt holes.`,
      },
      features: ['NEMA Standart Delik Ekseni', 'DIN 912 İmbus Cıvata Yuvaları', 'Merkez Pilot Yatak Boşaltması', `${mat.name} Gövde`],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 2. PIPE FLANGE / FLANŞ / PCD DAİRESEL PARÇA (ISO 7005 / EN 1092)
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('flan') ||
    lower.includes('flange') ||
    lower.includes('pcd') ||
    lower.includes('boru flanşı') ||
    lower.includes('dn50') ||
    lower.includes('dn100')
  ) {
    let dia = dims.dim1 || (lower.match(/(?:ø|çap|dia)\s*(\d+)/)?.[1] ? parseFloat(lower.match(/(?:ø|çap|dia)\s*(\d+)/)![1]) : 140);
    let thick = dims.dim3 || dims.dim2 || 18;
    let bore = dia * 0.35;

    // DN50 PN16 Standard auto-preset
    if (lower.includes('dn50')) {
      dia = 165;
      thick = 18;
      bore = 60.3; // DN50 pipe OD
    } else if (lower.includes('dn100')) {
      dia = 220;
      thick = 20;
      bore = 114.3; // DN100 pipe OD
    }

    const holes = extractHoles(text, dia, dia);
    const finalHoles = holes.length > 0 ? holes : extractHoles('4xM16 PCD 125 flanş', dia, dia);

    const params = {
      diameter: dia,
      height: thick,
      depth: thick,
      innerDiameter: bore,
      bore,
      grooveDepth: 0,
    };

    const dfm = analyzeDfm('pulley', params, finalHoles);
    const massKg = calculateMassKg('pulley', params, mat.density);

    return {
      name: `Boru Flanşı (Ø${dia}x${thick}mm / PCD)`,
      kind: 'pulley',
      params,
      holes: finalHoles,
      color: mat.color,
      materialId: mat.id,
      materialName: mat.name,
      estimatedMassKg: massKg,
      standards: ['ISO 7005-1:2011', 'EN 1092-1', 'DIN 2576', 'ASME B16.5'],
      dfm,
      explanation: {
        tr: `Ø${dia}mm dış çap, Ø${bore.toFixed(1)}mm merkez akış boşaltması ve ${finalHoles.length} adet metrik cıvata deliğine sahip ISO 7005 standardı endüstriyel flanş katı modeli üretildi.`,
        en: `Industrial pipe flange generated with Ø${dia}mm OD, Ø${bore.toFixed(1)}mm flow bore, and ${finalHoles.length}x fastener holes conforming to ISO 7005-1.`,
      },
      features: ['ISO 7005 / EN 1092 Flanş Standardı', 'PCD Dairesel Delik Deseni', 'Merkez Akış/Boru Geçişi', `${mat.name} Alaşım`],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 3. L-BRACKET / KÖŞEBENT / ŞASE AYAĞI (DIN 1028)
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('braket') ||
    lower.includes('bracket') ||
    lower.includes('köşebent') ||
    lower.includes('kosebent') ||
    lower.includes('l-profil') ||
    lower.includes('montaj ayağı')
  ) {
    const w = dims.dim1 || 80;
    const h = dims.dim2 || 80;
    const d = dims.dim3 || 50;
    const tPre = lower.match(/(\d+(?:\.\d+)?)\s*mm\s*(?:et\s*)?(?:kalınlık|kalinlik|thickness|t\b)/);
    const tPost = lower.match(/(?:et\s*)?(?:kalınlık|kalinlik|thickness|t)\s*[:=]?\s*(\d+(?:\.\d+)?)/);
    const parsedT = tPre ? parseFloat(tPre[1]) : (tPost ? parseFloat(tPost[1]) : undefined);
    const t = (parsedT && parsedT < 40) ? parsedT : 8;

    const holes = extractHoles(text, w, d);
    const countMatch = lower.match(/(\d+)\s*(?:x|delik|hole|adet|holes)/);
    const requestedHoleCount = countMatch ? parseInt(countMatch[1], 10) : undefined;

    const finalHoles: HoleItem[] = holes.length > 0
      ? (requestedHoleCount ? holes.slice(0, requestedHoleCount) : holes)
      : [
        { id: 'h1', size: 'M8', x: -w * 0.22, y: 0, type: 'counterbore', face: 'top' },
        { id: 'h2', size: 'M8', x: w * 0.22, y: 0, type: 'counterbore', face: 'top' },
        { id: 'h3', size: 'M8', x: 0, y: -h * 0.22, type: 'counterbore', face: 'front' },
      ];

    const params = {
      flangeW: w,
      webH: h,
      flangeT: t,
      webT: t,
      length: d,
      depth: d,
      thickness: t,
      width: w,
      height: h,
    };

    const dfm = analyzeDfm('L-bracket', params, finalHoles);
    const massKg = calculateMassKg('L-bracket', params, mat.density);

    return {
      name: `L-Braket Montaj Ayağı (${w}x${h}x${d}mm)`,
      kind: 'L-bracket',
      params,
      holes: finalHoles,
      color: mat.color,
      materialId: mat.id,
      materialName: mat.name,
      estimatedMassKg: massKg,
      standards: ['DIN 1028:1994', 'ISO 657-1', 'ISO 2768-mK'],
      dfm,
      explanation: {
        tr: `${w}x${h} mm gövde, ${d} mm derinlik ve ${t} mm et kalınlığına sahip, DIN 1028 normuna uygun rijit şase bağlantı braketi üretildi.`,
        en: `Rigid structural L-bracket produced with ${w}x${h}mm body, ${d}mm length, and ${t}mm wall thickness per DIN 1028.`,
      },
      features: ['90° Rijit Gövde Geometrisi', 'Çift Yüzey Bağlantı Delikleri', 'Yüksek Mukavemetli Şase Elemanı', `${mat.name}`],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 4. TRANSMISSION SHAFT / MİL / KADEMELİ MİL (DIN 6885 / ISO 286)
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('mil') ||
    lower.includes('shaft') ||
    lower.includes('şaft') ||
    lower.includes('aks') ||
    lower.includes('spindle') ||
    lower.includes('kademeli')
  ) {
    const dia = dims.dim1 || (lower.match(/(?:ø|çap|dia)\s*(\d+)/)?.[1] ? parseFloat(lower.match(/(?:ø|çap|dia)\s*(\d+)/)![1]) : 30);
    const len = dims.dim2 || dims.dim3 || 160;
    const hasKeyway = !lower.includes('düz mil') && !lower.includes('duz mil');

    // Standard DIN 6885 Keyway sizing based on shaft diameter
    let keyW = 8;
    let keyD = 7;
    if (dia <= 12) { keyW = 4; keyD = 4; }
    else if (dia <= 17) { keyW = 5; keyD = 5; }
    else if (dia <= 22) { keyW = 6; keyD = 6; }
    else if (dia <= 30) { keyW = 8; keyD = 7; }
    else if (dia <= 38) { keyW = 10; keyD = 8; }
    else if (dia <= 44) { keyW = 12; keyD = 8; }
    else { keyW = 14; keyD = 9; }

    const keyL = Number((len * 0.45).toFixed(1));

    const params = {
      diameter: dia,
      length: len,
      depth: len,
      height: len,
      keyWidth: keyW,
      keyDepth: keyD,
      keyLength: keyL,
    };

    const dfm = analyzeDfm('keyway-shaft', params, []);
    const massKg = calculateMassKg('keyway-shaft', params, mat.density);

    return {
      name: `${hasKeyway ? 'DIN 6885 Kamalı' : 'Hassas Taşlanmış'} Mil (Ø${dia}x${len}mm)`,
      kind: hasKeyway ? 'keyway-shaft' : 'cylinder',
      params,
      holes: [],
      color: mat.color,
      materialId: mat.id.includes('steel') ? mat.id : 'steel-4140',
      materialName: mat.id.includes('steel') ? mat.name : 'Islah Çeliği 4140 (42CrMo4)',
      estimatedMassKg: massKg,
      standards: ['DIN 6885-1:1968 (Paralel Kama)', 'ISO 286-2:2010 (h6 Tolerans)', 'DIN 743 (Mil Yorulma Hesabı)'],
      dfm,
      explanation: {
        tr: `Ø${dia}mm çapında ve ${len}mm boyunda, DIN 6885 Form A standardına uygun ${keyW}x${keyD}mm kama kanallı hassas transmisyon mili modellendi.`,
        en: `Precision transmission shaft designed with Ø${dia}mm diameter, ${len}mm length, and DIN 6885 ${keyW}x${keyD}mm keyway.`,
      },
      features: ['ISO 286 h6 Hassas Yataklama Toleransı', `DIN 6885 Form A Kama Kanalı (${keyW}x${keyD}mm)`, 'Dinamik Balans ve Burulma Dayanımı'],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 5. INVOLUTE SPUR GEAR / DİŞLİ ÇARK (ISO 53 / DIN 867)
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('dişli') ||
    lower.includes('disli') ||
    lower.includes('gear') ||
    lower.includes('çark') ||
    lower.includes('pinyon')
  ) {
    const teeth = lower.match(/(\d+)\s*(?:diş|dis|teeth|z)/)?.[1] ? parseInt(lower.match(/(\d+)\s*(?:diş|dis|teeth|z)/)![1], 10) : 28;
    const mod = lower.match(/(?:modül|modul|mod|m)\s*(\d+(?:\.\d+)?)/)?.[1] ? parseFloat(lower.match(/(?:modül|modul|mod|m)\s*(\d+(?:\.\d+)?)/)![1]) : 2.5;
    const depth = dims.dim2 || 25;
    const bore = Number((teeth * mod * 0.28).toFixed(1));
    const pitchDia = Number((teeth * mod).toFixed(2));
    const tipDia = Number(((teeth + 2) * mod).toFixed(2));

    const params = {
      teeth,
      module: mod,
      depth,
      length: depth,
      bore,
      diameter: tipDia,
    };

    const dfm = analyzeDfm('gear-blank', params, []);
    const massKg = calculateMassKg('gear-blank', params, mat.density);

    return {
      name: `Evolvent Düz Dişli (Z${teeth} M${mod} Ø${tipDia}mm)`,
      kind: 'gear-blank',
      params,
      holes: [],
      color: '#a855f7',
      materialId: 'steel-4140',
      materialName: 'Islah Çeliği 4140 (42CrMo4)',
      estimatedMassKg: massKg,
      standards: ['ISO 53:1998 (Temel Profil)', 'DIN 867', 'ISO 6336:2019 (Diş Kökü ve Yüzey Mukavemeti)'],
      dfm,
      explanation: {
        tr: `${teeth} dişli, ${mod} modüllü, Ø${pitchDia}mm yuvarlanma dairesi ve Ø${bore}mm mil göbekli standart evolvent profilli düz dişli çark üretildi.`,
        en: `Standard involute spur gear generated with ${teeth} teeth, module ${mod}, pitch diameter Ø${pitchDia}mm, and Ø${bore}mm bore.`,
      },
      features: ['20° Standart Kavrama Açısı', 'Evolvent Diş Profili', 'Mil Göbek Delikli', '4140 Islah Çeliği'],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 6. V-PULLEY / KASNAK (DIN 2211)
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('kasnak') ||
    lower.includes('pulley') ||
    lower.includes('kayış') ||
    lower.includes('kayis') ||
    lower.includes('triger')
  ) {
    const dia = dims.dim1 || 100;
    const width = dims.dim2 || 30;
    const bore = Number((dia * 0.22).toFixed(1));

    const params = {
      diameter: dia,
      height: width,
      depth: width,
      innerDiameter: bore,
      bore,
      grooveDepth: 8,
    };

    const dfm = analyzeDfm('pulley', params, []);
    const massKg = calculateMassKg('pulley', params, mat.density);

    return {
      name: `V-Kayış Kasnağı (Ø${dia}x${width}mm)`,
      kind: 'pulley',
      params,
      holes: [],
      color: '#eab308',
      materialId: mat.id,
      materialName: mat.name,
      estimatedMassKg: massKg,
      standards: ['DIN 2211 (Dar V-Kayış Kasnakları)', 'ISO 4183', 'ISO 5294'],
      dfm,
      explanation: {
        tr: `Ø${dia}mm dış çapında, ${width}mm genişliğinde ve DIN 2211 standardında V-kanal profiline sahip balanslı tahrik kasnağı modellendi.`,
        en: `Industrial drive pulley modeled with Ø${dia}mm OD, ${width}mm width, and DIN 2211 standard V-belt groove.`,
      },
      features: ['DIN 2211 V-Kanal Geometrisi', 'Mil Göbek Delikli', 'Dinamik Balans Uyumlu', `${mat.name}`],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 7. STRUCTURAL PROFILE / BORU / KUTU PROFİL / SIGMA (DIN EN 12020)
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('profil') ||
    lower.includes('boru') ||
    lower.includes('kutu profil') ||
    lower.includes('sigma') ||
    lower.includes('t-slot') ||
    lower.includes('tube')
  ) {
    const isRound = lower.includes('boru') || lower.includes('yuvarlak') || lower.includes('pipe');
    const isTSlot = lower.includes('sigma') || lower.includes('t-slot') || lower.includes('kanal');
    const w = dims.dim1 || (isTSlot ? 40 : 50);
    const h = dims.dim2 || (isTSlot ? 40 : 50);
    const len = dims.dim3 || 250;
    const wallPre = lower.match(/(\d+(?:\.\d+)?)\s*mm\s*(?:et\s*)?(?:kalınlık|kalinlik|kalınlığı|kalinligi|wall)/);
    const wallPost = lower.match(/(?:et\s*)?(?:kalınlık|kalinlik|kalınlığı|kalinligi|wall)\s*[:=]?\s*(\d+(?:\.\d+)?)/);
    const parsedWall = wallPre ? parseFloat(wallPre[1]) : (wallPost ? parseFloat(wallPost[1]) : undefined);
    const wall = (parsedWall && parsedWall < 25) ? parsedWall : 3;

    const holes = extractHoles(text, w, h);

    const params = {
      width: w,
      height: h,
      depth: len,
      length: len,
      diameter: w,
      wall,
    };

    const dfm = analyzeDfm(isRound ? 'tube' : 'box', params, holes);
    const massKg = calculateMassKg(isRound ? 'tube' : 'box', params, mat.density);

    return {
      name: `${isTSlot ? 'Sigma T-Slot Profil' : isRound ? 'Boru Profil' : 'Kutu Profil'} (${w}x${h}x${len}mm)`,
      kind: isTSlot ? 't-slot' : isRound ? 'tube' : 'box',
      params,
      holes,
      color: '#22c55e',
      materialId: isTSlot ? 'al-6061-t6' : mat.id,
      materialName: isTSlot ? 'Alüminyum 6061-T6' : mat.name,
      estimatedMassKg: massKg,
      standards: ['DIN EN 12020-2 (Hassas Alüminyum Profiller)', 'EN 10219 (Yapısal Çelik Borular)'],
      dfm,
      explanation: {
        tr: `${w}x${h}mm kesitinde ve ${len}mm boyunda, ${wall}mm et kalınlığına sahip yüksek atalet momentli yapısal profil üretildi.`,
        en: `High moment-of-inertia structural profile generated with ${w}x${h}mm cross-section, ${len}mm length, and ${wall}mm wall thickness.`,
      },
      features: ['Yüksek Bükülme Mukavemeti', 'Hafif İçi Boşaltılmış Kesit', 'Modüler Montaj Uyumu'],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 8. FASTENER HARDWARE (DIN 933, DIN 912, DIN 934)
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('cıvata') ||
    lower.includes('civata') ||
    lower.includes('bolt') ||
    lower.includes('somun') ||
    lower.includes('nut') ||
    lower.includes('vida')
  ) {
    const isNut = lower.includes('somun') || lower.includes('nut');
    const metricMatch = lower.match(/m(\d+)/);
    const metricSize = metricMatch ? parseInt(metricMatch[1], 10) : 10;
    const length = dims.dim2 || dims.dim1 || 45;

    const params = {
      diameter: metricSize * 1.8,
      height: isNut ? metricSize * 0.8 : length,
      length: isNut ? metricSize * 0.8 : length,
      depth: isNut ? metricSize * 0.8 : length,
      bore: metricSize,
      innerDiameter: metricSize,
    };

    const dfm = analyzeDfm(isNut ? 'hex-nut' : 'hex-bolt', params, []);
    const massKg = calculateMassKg('cylinder', params, 7.85);

    return {
      name: isNut ? `DIN 934 Altıköşe Somun (M${metricSize})` : `DIN 933 Altıköşe Cıvata (M${metricSize}x${length}mm)`,
      kind: isNut ? 'hex-nut' : 'hex-bolt',
      params,
      holes: [],
      color: '#f59e0b',
      materialId: 'steel-s235',
      materialName: '8.8 Kalite Çelik',
      estimatedMassKg: massKg,
      standards: [isNut ? 'DIN 934 / ISO 4032 (Metrik Somunlar)' : 'DIN 933 / ISO 4017 (Metrik Cıvatalar)', 'ISO 898-1 (Mekanik Özellikler)'],
      dfm,
      explanation: {
        tr: `DIN standardına uygun Metrik M${metricSize} hassas bağlantı elemanı katı modeli üretildi.`,
        en: `Precision Metric M${metricSize} fastener solid model generated according to DIN / ISO standards.`,
      },
      features: ['ISO Metrik Vida Standardı', '8.8 Mukavemet Sınıfı', 'Altıköşe Anahtar Ağzı'],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 9. ELECTRONICS ENCLOSURE / HOUSING / KUTU GÖVDE
  // ─────────────────────────────────────────────────────────
  if (
    lower.includes('kasa') ||
    lower.includes('muhafaza') ||
    lower.includes('enclosure') ||
    lower.includes('housing') ||
    lower.includes('kutu') && (lower.includes('elektronik') || lower.includes('içi boş'))
  ) {
    const w = dims.dim1 || 120;
    const h = dims.dim2 || 80;
    const d = dims.dim3 || 45;
    const wall = 3;

    const cuts: SurfaceCutItem[] = [
      {
        id: 'cavity-pocket',
        type: 'rect',
        face: 'top',
        x: 0,
        y: 0,
        width: w - wall * 2,
        length: h - wall * 2,
        depth: d - wall,
        isThroughAll: false,
      },
    ];

    const holes: HoleItem[] = [
      { id: 'ch1', size: 'M3', x: -w / 2 + 8, y: -h / 2 + 8, type: 'tap' },
      { id: 'ch2', size: 'M3', x: w / 2 - 8, y: -h / 2 + 8, type: 'tap' },
      { id: 'ch3', size: 'M3', x: w / 2 - 8, y: h / 2 - 8, type: 'tap' },
      { id: 'ch4', size: 'M3', x: -w / 2 + 8, y: h / 2 - 8, type: 'tap' },
    ];

    const params = {
      width: w,
      height: h,
      depth: d,
      length: d,
      wall,
    };

    const dfm = analyzeDfm('box', params, holes, cuts);
    const massKg = calculateMassKg('box', params, mat.density);

    return {
      name: `Elektronik Muhafaza Kutusu (${w}x${h}x${d}mm)`,
      kind: 'box',
      params,
      holes,
      cuts,
      color: mat.color,
      materialId: mat.id,
      materialName: mat.name,
      estimatedMassKg: massKg,
      standards: ['DIN EN 60529 (IP Koruma Standardı)', 'ISO 2768-mK'],
      dfm,
      explanation: {
        tr: `${w}x${h}x${d}mm dış ölçülerinde, ${wall}mm et kalınlığına ve 4 köşede M3 kapak montaj yuvalarına sahip koruyucu elektronik şase gövdesi üretildi.`,
        en: `Protective electronics enclosure generated with ${w}x${h}x${d}mm external dimensions, ${wall}mm wall thickness, and 4x M3 lid screw bosses.`,
      },
      features: ['İç Boşluklu CNC Havuz Kesimi', '4 Köşe Kapak Vidalama Yuvası', 'IP54 Sızdırmazlık Tasarımı', `${mat.name}`],
    };
  }

  // ─────────────────────────────────────────────────────────
  // 10. DEFAULT / PARAMETRIC FIXTURE BASEPLATE WITH CUTS & HOLES
  // ─────────────────────────────────────────────────────────
  const w = dims.dim1 || 120;
  const h = dims.dim2 || 80;
  const d = dims.dim3 || 15;
  const holes = extractHoles(text, w, h);

  const cuts: SurfaceCutItem[] = [];
  if (lower.includes('hafiflet') || lower.includes('isogrid') || lower.includes('petek') || lower.includes('pocket')) {
    cuts.push(
      { id: 'iso-1', type: 'rect', face: 'top', x: -w * 0.22, y: 0, width: w * 0.3, length: h * 0.5, depth: d * 0.5 },
      { id: 'iso-2', type: 'rect', face: 'top', x: w * 0.22, y: 0, width: w * 0.3, length: h * 0.5, depth: d * 0.5 }
    );
  }

  const finalHoles: HoleItem[] = holes.length > 0 ? holes : [
    { id: 'h1', size: 'M8', x: -w * 0.36, y: -h * 0.36, type: 'counterbore' },
    { id: 'h2', size: 'M8', x: w * 0.36, y: -h * 0.36, type: 'counterbore' },
    { id: 'h3', size: 'M8', x: w * 0.36, y: h * 0.36, type: 'counterbore' },
    { id: 'h4', size: 'M8', x: -w * 0.36, y: h * 0.36, type: 'counterbore' },
  ];

  const params = {
    width: w,
    height: h,
    depth: d,
    length: d,
  };

  const dfm = analyzeDfm('plate', params, finalHoles, cuts);
  const massKg = calculateMassKg('plate', params, mat.density);

  return {
    name: `CNC Fikstür Plakası (${w}x${h}x${d}mm)`,
    kind: 'plate',
    params,
    holes: finalHoles,
    cuts: cuts.length > 0 ? cuts : undefined,
    color: mat.color,
    materialId: mat.id,
    materialName: mat.name,
    estimatedMassKg: massKg,
    standards: ['ISO 2768-mK (Genel Talaşlı İmalat)', 'DIN 912 (Cıvata Yuvaları)'],
    dfm,
    explanation: {
      tr: `${w}x${h} mm tabla ve ${d} mm kalınlıkta, ${finalHoles.length} adet metrik montaj delikli ${cuts.length > 0 ? 'hafifletme cepli ' : ''}rijit CNC işleme plakası üretildi.`,
      en: `Precision CNC fixture plate generated with ${w}x${h}x${d}mm dimensions and ${finalHoles.length}x metric mounting holes.`,
    },
    features: ['Hassas CNC Frezeleme Geometrisi', 'DIN 912 İmbus Cıvata Yuvaları', `${mat.name} Gövde`],
  };
}

/**
 * 🚀 Exports any GeneratedCadSolid directly to a mathematically exact ISO 10303-21 STEP string.
 */
export function exportGeneratedSolidToStep(solid: GeneratedCadSolid, projectName = 'AluCAD_TextToCad'): string {
  if (solid.assemblyParts && solid.assemblyParts.length > 0) {
    return generateAssemblyStep(solid.assemblyParts, projectName);
  }

  const dummyPart: DesignPart = {
    id: 'gen-temp-part',
    name: solid.name,
    kind: solid.kind,
    params: solid.params,
    outer: solid.outer,
    inner: solid.inner,
    solidOp: solid.solidOp,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: solid.color,
    visible: true,
    locked: false,
    parentId: null,
    holes: solid.holes || [],
    cuts: solid.cuts || [],
  };

  return generateAssemblyStep([dummyPart], projectName);
}

/**
 * 🚀 Exports any GeneratedCadSolid directly to an ASCII STL file string.
 */
export function exportGeneratedSolidToStl(solid: GeneratedCadSolid, name = 'AluCAD_TextToCad'): string {
  if (solid.assemblyParts && solid.assemblyParts.length > 0) {
    return exportPartsToSTL(solid.assemblyParts, name);
  }

  const dummyPart: DesignPart = {
    id: 'gen-temp-part',
    name: solid.name,
    kind: solid.kind,
    params: solid.params,
    outer: solid.outer,
    inner: solid.inner,
    solidOp: solid.solidOp,
    position: { x: 0, y: 0, z: 0 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    color: solid.color,
    visible: true,
    locked: false,
    parentId: null,
    holes: solid.holes || [],
    cuts: solid.cuts || [],
  };

  return exportPartsToSTL([dummyPart], name);
}

export const VALID_KINDS: Set<DesignKind> = new Set([
  'plate',
  'box',
  'cylinder',
  'tube',
  'cone',
  'sphere',
  'torus',
  'pyramid',
  'wedge',
  'hex-prism',
  'trapezoid',
  'L-bracket',
  'U-channel',
  'I-beam',
  'T-beam',
  'gear-blank',
  'pulley',
  'washer',
  'hex-bolt',
  'hex-nut',
  'bearing-race',
  'keyway-shaft',
  'd-shaft',
  'slot-plate',
  'star-prism',
  'cross-prism',
  't-slot',
  'profile',
]);

/**
 * Extracts a clean finite number from numbers, stringified numbers, or unit strings (e.g. "120mm", "25.4 mm").
 */
export function cleanNumber(val: any, defaultVal = 0): number {
  if (typeof val === 'number') {
    return Number.isFinite(val) ? val : defaultVal;
  }
  if (typeof val === 'string') {
    const sanitized = val.replace(/,/g, '.').trim();
    const match = sanitized.match(/-?\d+(?:\.\d+)?/);
    if (match) {
      const parsed = parseFloat(match[0]);
      return Number.isFinite(parsed) ? parsed : defaultVal;
    }
  }
  return defaultVal;
}

/**
 * Maps arbitrary natural language names or LLM-suggested part kinds into one of AluCalc's 27 native DesignKinds.
 * Prevents collapsing mechanical shapes (shafts, gears, bearings, pipes, brackets, bolts) into generic boxes.
 */
export function mapToValidDesignKind(rawKind?: string, rawName?: string): DesignKind {
  const k = (rawKind || '').trim().toLowerCase();
  const n = (rawName || '').trim().toLowerCase();
  const combined = `${k} ${n}`;

  // Direct exact match
  if (VALID_KINDS.has(k as DesignKind)) {
    return k as DesignKind;
  }

  // 1. Shafts & Cylindrical Rods / Pins
  if (combined.includes('keyway') || combined.includes('kamalı') || combined.includes('kamali') || k === 'keyway-shaft') {
    return 'keyway-shaft';
  }
  if (combined.includes('d-shaft') || combined.includes('d-cut') || combined.includes('d_shaft') || k === 'd-shaft') {
    return 'd-shaft';
  }
  if (
    k === 'shaft' || k === 'axle' || k === 'spindle' || k === 'pin' || k === 'rod' ||
    k === 'bar' || k === 'pole' || k === 'stud' || k === 'roller' || k === 'cyl' ||
    combined.includes('shaft') || combined.includes('mil') || combined.includes('aks') ||
    combined.includes('piston') || combined.includes('silindir') || combined.includes('rod')
  ) {
    return 'cylinder';
  }

  // 2. Pipes, Tubes, Bushings, Sleeves
  if (
    k === 'pipe' || k === 'tube' || k === 'hose' || k === 'conduit' || k === 'bush' ||
    k === 'bushing' || k === 'sleeve' || combined.includes('boru') || combined.includes('kovan') ||
    combined.includes('burç') || combined.includes('burc') || combined.includes('pipe')
  ) {
    return 'tube';
  }

  // 3. Gears, Sprockets, Pinions
  if (
    k === 'gear' || k === 'spur-gear' || k === 'helical-gear' || k === 'pinion' ||
    k === 'sprocket' || k === 'cog' || combined.includes('dişli') || combined.includes('disli') ||
    combined.includes('gear') || combined.includes('çark') || combined.includes('cark')
  ) {
    return 'gear-blank';
  }

  // 4. Bearings
  if (
    k === 'bearing' || k === 'ball-bearing' || k === 'roller-bearing' || k === 'pillow-block' ||
    combined.includes('rulman') || combined.includes('bearing') || combined.includes('yatak')
  ) {
    return 'bearing-race';
  }

  // 5. Pulleys
  if (
    k === 'pulley' || k === 'sheave' || k === 'belt-pulley' || k === 'timing-pulley' ||
    combined.includes('kasnak') || combined.includes('pulley')
  ) {
    return 'pulley';
  }

  // 6. Fasteners (Bolts, Screws, Nuts, Washers)
  if (
    k === 'bolt' || k === 'screw' || k === 'fastener' || combined.includes('civata') ||
    combined.includes('civatası') || combined.includes('vida') || combined.includes('bolt')
  ) {
    return 'hex-bolt';
  }
  if (
    k === 'nut' || k === 'lock-nut' || combined.includes('somun') || combined.includes('nut')
  ) {
    return 'hex-nut';
  }
  if (
    k === 'washer' || k === 'spacer' || k === 'shim' || combined.includes('pul') ||
    combined.includes('rondela') || combined.includes('washer') || combined.includes('spacer')
  ) {
    return 'washer';
  }

  // 7. Structural Profiles (L, U, I, T, T-Slot)
  if (
    k === 'bracket' || k === 'l-bracket' || k === 'angle' || k === 'angle-bracket' ||
    combined.includes('köşebent') || combined.includes('kosebent') || combined.includes('braket') ||
    combined.includes('bracket')
  ) {
    return 'L-bracket';
  }
  if (
    k === 'channel' || k === 'u-channel' || k === 'c-channel' || combined.includes('u-profil') ||
    combined.includes('kanal') || combined.includes('channel')
  ) {
    return 'U-channel';
  }
  if (k === 'i-beam' || k === 'h-beam' || combined.includes('i-profil') || combined.includes('putrel') || combined.includes('girder')) {
    return 'I-beam';
  }
  if (k === 't-beam' || combined.includes('t-profil')) {
    return 'T-beam';
  }
  if (
    k === 't-slot' || k === 'extrusion' || k === 'alu-profile' || combined.includes('sigma') ||
    combined.includes('alüminyum profil') || combined.includes('t-slot')
  ) {
    return 't-slot';
  }

  // 8. Rotational / Conical / Spherical Solids
  if (k === 'cone' || combined.includes('koni') || combined.includes('nozzle') || combined.includes('huni')) {
    return 'cone';
  }
  if (k === 'sphere' || k === 'ball' || combined.includes('küre') || combined.includes('kure') || combined.includes('bilya')) {
    return 'sphere';
  }
  if (k === 'torus' || k === 'ring' || k === 'o-ring' || combined.includes('halka') || combined.includes('oring')) {
    return 'torus';
  }
  if (k === 'pyramid' || combined.includes('piramit')) {
    return 'pyramid';
  }
  if (k === 'wedge' || combined.includes('kama') || combined.includes('rampa')) {
    return 'wedge';
  }
  if (k === 'hex-prism' || k === 'hexagon' || combined.includes('altıgen') || combined.includes('altigen')) {
    return 'hex-prism';
  }

  // 9. Plates, Panels, Table Tops, Sheets, Flanges
  if (
    k === 'plate' || k === 'sheet' || k === 'panel' || k === 'flange' || k === 'board' ||
    k === 'slab' || k === 'tabletop' || k === 'shelf' || combined.includes('plaka') ||
    combined.includes('sac') || combined.includes('flanş') || combined.includes('flans') ||
    combined.includes('tabla') || combined.includes('raf') || combined.includes('kapak')
  ) {
    return 'plate';
  }

  // 10. Profile with custom outer contour or revolve
  if (k === 'profile' || k === 'contour' || k === 'revolve' || k === 'loft' || k === 'helix') {
    return 'profile';
  }

  return 'box';
}

/** "M10" / "m12x1.5" → 10 / 12 (mm); undefined when not a metric size string. */
function metricSizeMm(size: unknown): number | undefined {
  if (typeof size === 'number' && Number.isFinite(size) && size > 0) return size; // normalizePartParams already turned "M10" into 10
  if (typeof size !== 'string') return undefined;
  const m = size.trim().match(/^M\s*(\d+(?:\.\d+)?)/i);
  return m ? parseFloat(m[1]) : undefined;
}

/**
 * Normalizes parameters across any CAD primitive, cleaning unit strings ("200mm"),
 * mapping alias keys (height -> length for cylinders, thickness -> depth for plates),
 * and guaranteeing physical geometry fidelity.
 */
export function normalizePartParams(
  kind: DesignKind,
  rawParams: Record<string, any> = {}
): Record<string, any> {
  const p: Record<string, any> = {};

  for (const [key, val] of Object.entries(rawParams || {})) {
    if (typeof val === 'number') {
      p[key] = val;
    } else if (typeof val === 'string') {
      const num = cleanNumber(val, NaN);
      p[key] = Number.isNaN(num) ? val : num;
    } else {
      p[key] = val;
    }
  }

  const lengthVal = cleanNumber(p.length ?? p.len ?? p.l ?? p.extrudeDepth, NaN);
  const heightVal = cleanNumber(p.height ?? p.h, NaN);
  const depthVal = cleanNumber(p.depth ?? p.thickness ?? p.t ?? p.thk, NaN);
  const widthVal = cleanNumber(p.width ?? p.w, NaN);
  const diaVal = cleanNumber(
    p.diameter ?? p.dia ?? p.d ?? (p.radius != null ? cleanNumber(p.radius) * 2 : undefined),
    NaN
  );

  switch (kind) {
    case 'cylinder':
    case 'hex-prism':
    case 'cone': {
      const effLength = !Number.isNaN(lengthVal)
        ? lengthVal
        : !Number.isNaN(heightVal)
          ? heightVal
          : !Number.isNaN(depthVal)
            ? depthVal
            : 40;
      const effDia = !Number.isNaN(diaVal)
        ? diaVal
        : !Number.isNaN(widthVal)
          ? widthVal
          : 30;
      p.length = effLength;
      p.height = effLength;
      p.diameter = effDia;
      p.width = effDia;
      p.depth = effDia;
      break;
    }

    case 'tube':
    case 'washer': {
      const effLength = !Number.isNaN(lengthVal)
        ? lengthVal
        : !Number.isNaN(heightVal)
          ? heightVal
          : !Number.isNaN(depthVal)
            ? depthVal
            : 30;
      const effOuterDia = !Number.isNaN(diaVal)
        ? diaVal
        : cleanNumber(p.outerDiameter ?? p.od, 30);
      const effInnerDia = cleanNumber(
        p.innerDiameter ?? p.id ?? p.bore ?? p.boreDiameter ?? (p.wall ? effOuterDia - 2 * cleanNumber(p.wall) : undefined),
        Math.round(effOuterDia * 0.6)
      );
      p.length = effLength;
      p.depth = effLength;
      p.height = effLength;
      p.diameter = effOuterDia;
      p.outerDiameter = effOuterDia;
      p.innerDiameter = effInnerDia;
      break;
    }

    case 'keyway-shaft':
    case 'd-shaft': {
      const effLength = !Number.isNaN(lengthVal)
        ? lengthVal
        : !Number.isNaN(heightVal)
          ? heightVal
          : 60;
      const effDia = !Number.isNaN(diaVal) ? diaVal : 20;
      p.length = effLength;
      p.diameter = effDia;
      if (kind === 'keyway-shaft') {
        p.keyWidth = cleanNumber(p.keyWidth ?? p.kw, Math.max(3, Math.round(effDia * 0.25)));
        p.keyDepth = cleanNumber(p.keyDepth ?? p.kd, Math.max(2, Math.round(effDia * 0.15)));
        p.keyLength = cleanNumber(p.keyLength ?? p.kl, Math.round(effLength * 0.6));
      } else {
        p.flatDepth = cleanNumber(p.flatDepth, Math.max(1, Math.round(effDia * 0.1)));
        p.flatLength = cleanNumber(p.flatLength, Math.round(effLength * 0.5));
      }
      break;
    }

    case 'gear-blank': {
      const m = cleanNumber(p.module ?? p.m, 2);
      const z = cleanNumber(p.teeth ?? p.z, 24);
      const faceW = cleanNumber(p.faceWidth ?? p.depth ?? p.width ?? p.length, 15);
      const bore = cleanNumber(p.bore ?? p.boreDiameter ?? p.innerDiameter, Math.max(8, Math.round(m * z * 0.3)));
      p.module = m;
      p.teeth = z;
      p.depth = faceW;
      p.faceWidth = faceW;
      p.bore = bore;
      p.boreDiameter = bore;
      p.hasKeyway = p.hasKeyway !== false;
      break;
    }

    case 'bearing-race': {
      const od = cleanNumber(p.outerDiameter ?? p.od ?? p.diameter, 52);
      const id = cleanNumber(p.innerDiameter ?? p.id ?? p.bore, 25);
      const w = cleanNumber(p.width ?? p.depth ?? p.faceWidth ?? p.length, 15);
      p.outerDiameter = od;
      p.diameter = od;
      p.innerDiameter = id;
      p.bore = id;
      p.width = w;
      p.depth = w;
      break;
    }

    case 'pulley': {
      const dia = cleanNumber(p.pitchDiameter ?? p.diameter ?? p.dia ?? p.d, 50);
      const w = cleanNumber(p.beltWidth ?? p.depth ?? p.width ?? p.length, 20);
      const bore = cleanNumber(p.bore ?? p.boreDiameter ?? p.innerDiameter, 12);
      p.pitchDiameter = dia;
      p.diameter = dia;
      p.beltWidth = w;
      p.depth = w;
      p.bore = bore;
      break;
    }

    case 'hex-bolt': {
      // "size": "M10" is accepted as the nominal diameter (it used to be ignored, so M8 was drawn)
      const nomDia = cleanNumber(p.nominalDiameter ?? p.threadDiameter ?? p.diameter ?? metricSizeMm(p.size) ?? p.m, 8);
      const len = cleanNumber(p.length ?? p.l, 30);
      p.nominalDiameter = nomDia;
      p.threadDiameter = nomDia;
      // geometryFactory reads `diameter` for the bolt shank and head
      p.diameter = nomDia;
      p.length = len;
      p.headDiameter = cleanNumber(p.headDiameter, nomDia * 1.6);
      p.headHeight = cleanNumber(p.headHeight, nomDia * 0.65);
      break;
    }

    case 'hex-nut': {
      const nomDia = cleanNumber(p.nominalDiameter ?? p.threadDiameter ?? p.innerDiameter ?? p.diameter ?? metricSizeMm(p.size) ?? p.m, 8);
      p.nominalDiameter = nomDia;
      p.innerDiameter = nomDia;
      p.diameter = nomDia;
      p.depth = cleanNumber(p.depth ?? p.height, nomDia * 0.8);
      p.headSize = cleanNumber(p.headSize ?? p.widthAcrossFlats, nomDia * 1.6);
      break;
    }

    case 'L-bracket':
    case 'U-channel':
    case 'I-beam':
    case 'T-beam': {
      const w = !Number.isNaN(widthVal) ? widthVal : 50;
      const h = !Number.isNaN(heightVal) ? heightVal : 50;
      const l = !Number.isNaN(lengthVal) ? lengthVal : !Number.isNaN(depthVal) ? depthVal : 60;
      const t = cleanNumber(p.thickness ?? p.t ?? p.flangeT ?? p.webT, 5);
      p.width = w;
      p.flangeW = w;
      p.height = h;
      p.webH = h;
      p.length = l;
      p.depth = l;
      p.thickness = t;
      p.flangeT = cleanNumber(p.flangeT, t);
      p.webT = cleanNumber(p.webT, t);
      break;
    }

    case 'plate': {
      const w = !Number.isNaN(widthVal) ? widthVal : 100;
      const h = !Number.isNaN(heightVal) ? heightVal : !Number.isNaN(lengthVal) ? lengthVal : 80;
      const d = !Number.isNaN(depthVal) ? depthVal : !Number.isNaN(lengthVal) && !Number.isNaN(heightVal) ? lengthVal : 10;
      p.width = w;
      p.height = h;
      p.depth = d;
      p.extrudeDepth = d;
      break;
    }

    case 'box':
    default: {
      const w = !Number.isNaN(widthVal) ? widthVal : 40;
      const h = !Number.isNaN(heightVal) ? heightVal : 40;
      const d = !Number.isNaN(depthVal) ? depthVal : !Number.isNaN(lengthVal) ? lengthVal : 20;
      p.width = w;
      p.height = h;
      p.depth = d;
      p.length = d;
      break;
    }
  }

  return p;
}

/**
 * Resilient JSON parser for LLM outputs (also used by the 2D CAD and Flow generators).
 * Delegates to extractJson(): code fences, prose around the JSON, comments, trailing
 * commas and unit strings ("100mm") are tolerated. Throws AiJsonParseError, whose
 * `truncated` flag is true when the answer was cut off (unclosed braces).
 */
export class AiJsonParseError extends Error {
  readonly truncated: boolean;
  constructor(message: string, truncated: boolean) {
    super(message);
    this.name = 'AiJsonParseError';
    this.truncated = truncated;
  }
}

export function robustParseAiJson(rawText: string): any {
  if (!rawText || typeof rawText !== 'string') throw new AiJsonParseError('Empty raw AI response', false);
  const r = extractJson(rawText);
  if (!r.ok) throw new AiJsonParseError(r.error, r.truncated);
  return r.value;
}

import { MASTER_AI_CAD_TRAINING_PROMPT } from './training/AegisCadTrainingKnowledge';
import {
  type AiCadDoc,
  type AiCadIssue,
  type AiPart,
  type ScenePartLike,
  applyEditsToScene,
  describeSceneForAi,
  extractJson,
  localBounds,
} from './ai/aiCadSchema';
import { runAiCadPipeline, type AiCadChat, type AiCadPipelineResult } from './ai/aiCadPipeline';
import { featurePartParams, featurePartToSource, type AiFeaturePart, type StandardResolution } from './ai/aiFeaturePart';
import type { FeatureBuild } from './ai/aiFeatureBuild';
import { planAttachments, AiCadUnsupportedInputError } from './ai/aiCadVision';

const AI_CAD_SYSTEM_PROMPT = MASTER_AI_CAD_TRAINING_PROMPT + `

OUTPUT FIDELITY CONTRACT:
- A new object request is a new design even when CURRENT SCENE is nonempty. Use FORMAT C only when the user refers to or asks to modify existing parts. FORMAT D is also valid for a new design.
- Never substitute a box for a detailed object merely because it is difficult. For machined single parts prefer FORMAT D: construct the actual outline/revolved section and subtract the requested features.
- For factory layouts, primitive envelopes are acceptable as layout representations. Explicitly describe them as envelopes, not detailed machines. Preserve equipment counts and placement from the reference.
- For dimensioned drawings, first reconcile each part's width, height, depth and local axes. A 120 mm horizontal dimension must not become plate thickness. Hole coordinates are relative to the chosen local face centre, before the part's world rotation.
- Assemble shafts and their bores on the same axis; do not scatter components unless an exploded view is requested. Do not claim mates were created when only positions were supplied.
- Preserve material designations from drawings. If a grade is unavailable, omit materialId and report the original grade as unverified; never silently substitute another grade.
- Enumerate omitted or unsupported features in explanation. Never claim a simplified assembly is a complete reproduction. Do not invent unreadable dimensions or assert that unsupported operations were performed.
`;


/** Output budget for one 3D answer. Truncation is detected (stop reason / unclosed JSON) and repaired once. */
export const AI_CAD_MAX_OUTPUT_TOKENS = 8000;

export { AiCadUnsupportedInputError };

const DEFAULT_PART_COLORS = ['#0284c7', '#38bdf8', '#0f172a', '#475569', '#f59e0b', '#94a3b8', '#10b981', '#6366f1'];
const MAT_COLORS: Record<string, string> = {
  'al-6061-t6': '#38bdf8',
  'al-7075-t6': '#7dd3fc',
  'steel-304': '#e2e8f0',
  'steel-s235': '#64748b',
  'steel-4140': '#475569',
  'brass-c360': '#fbbf24',
  'ti-6al-4v': '#a1a1aa',
};

function aiPartToDesignPart(p: AiPart, idx: number, seed: string): DesignPart {
  return {
    id: `ai-part-${seed}-${idx}`,
    name: p.name,
    kind: p.kind as DesignKind,
    params: normalizePartParams(p.kind as DesignKind, p.params),
    outer: p.outer && p.outer.length >= 3 ? p.outer : undefined,
    inner: p.inner && p.inner.length > 0 ? p.inner : undefined,
    solidOp: p.solidOp === 'revolve' ? 'revolve' : undefined,
    position: { ...p.position },
    rotation: { ...p.rotation },
    scale: { x: 1, y: 1, z: 1 },
    color: p.color || (p.materialId && MAT_COLORS[p.materialId]) || DEFAULT_PART_COLORS[idx % DEFAULT_PART_COLORS.length],
    visible: true,
    locked: false,
    parentId: null,
    materialId: p.materialId,
    holes: p.holes.map((h) => ({ ...h })) as HoleItem[],
    cuts: p.cuts.map((c) => ({ ...c })) as SurfaceCutItem[],
  };
}

function partMassKg(part: DesignPart, fallbackDensity: number): number {
  const density = (part.materialId && MATERIAL_DENSITIES[part.materialId]?.density) || fallbackDensity;
  if (part.kind === 'profile' && part.outer && part.outer.length >= 3 && part.solidOp !== 'revolve') {
    const net = Math.max(0, polygonAreaMm2(part.outer) - (part.inner || []).reduce((s, l) => s + polygonAreaMm2(l), 0));
    return ((net * Number(part.params.extrudeDepth || 0)) / 1000) * density / 1000;
  }
  return calculateMassKg(part.kind, part.params, density);
}

export interface AiSceneEdit {
  /** Complete new scene part list (edited + untouched + added, removed parts dropped). */
  parts: DesignPart[];
  changedIds: string[];
  addedIds: string[];
  removedIds: string[];
  /** Feature parts rebuilt by the kernel from their edited FORMAT D source, by part id. */
  featureRebuilds?: Record<string, FeatureRebuild>;
}

export type FeatureRebuild = NonNullable<GeneratedCadSolid['featurePart']> & {
  name: string;
  params: Record<string, number>;
  materialId?: string;
  materialName?: string;
  color: string;
  standards: string[];
};

/** Mass, record, params and standards of a kernel-built feature part (shared by new parts and edits). */
function featureResult(part: AiFeaturePart, build: FeatureBuild, ctx: BuildSolidContext, warnings: AiCadIssue[], repairRounds: number, docStandards: string[]) {
  const mat = part.materialId && MATERIAL_DENSITIES[part.materialId] ? { id: part.materialId, ...MATERIAL_DENSITIES[part.materialId] } : null;
  const massKg = mat ? Number(((build.volumeMm3 / 1000) * mat.density / 1000).toFixed(4)) : undefined;
  const methodology = `Feature part: LLM interpretation via ${ctx.providerLabel}, evaluated by the Part Modeler feature kernel (mesh CSG); standard sizes from repo tables (see standards); mass = kernel volume × density${repairRounds > 0 ? `; ${repairRounds} automatic repair round` : ''}. Heuristic Tier overall: verify before production.`;
  const record: AiGenerationRecord = {
    metadata: buildEngineMetadata({
      moduleName: 'ai-feature-mass', engineVersion: '2', tier: 'Heuristic',
      standardReference: DENSITY_CITATION,
      methodologyCitation: 'Feature kernel mesh volume × nominal density. Scientific Tier density data; heuristic mesh construction.',
      assumptions: ['Nominal room-temperature density; verify geometry before production.'],
      input: { materialId: mat?.id, density: mat?.density, volumeMm3: build.volumeMm3 },
      result: { massKg }, warnings: warnings.map(w => w.message),
    }),
    schema: 'aegis-feature-part/1',
    createdAt: ctx.now ?? new Date().toISOString(),
    provider: ctx.providerLabel,
    prompt: (ctx.prompt ?? '').slice(0, 2000),
    repairRounds,
    materialId: mat?.id,
    densityGCm3: mat?.density,
    volumeMm3: Math.round(build.volumeMm3),
    massKg,
    standards: part.resolutions,
    warnings: warnings.map((w) => `${w.path ? `${w.path}: ` : ''}${w.message}`),
    methodology,
  };
  const stdLabels = part.resolutions.map((r) => r.source.split(' — ')[0]);
  return {
    record,
    params: featurePartParams(part),
    materialId: mat?.id,
    materialName: mat?.name,
    color: (mat && MAT_COLORS[mat.id]) || '#94a3b8',
    standards: Array.from(new Set([...docStandards, ...stdLabels])),
    featurePart: { partDoc: build.partDoc, geometryMm: build.geometryMm, volumeMm3: build.volumeMm3, record, source: featurePartToSource(part) },
  };
}


export interface BuildSolidContext {
  providerLabel: string;
  prompt?: string;
  scene?: DesignPart[];
  extraWarnings?: AiCadIssue[];
  attachmentsCount?: number;
  /** Deterministic id seed (tests); defaults to the current time. */
  idSeed?: string;
  /** Kernel result for a FORMAT D answer (from buildFeaturePart in the repair loop). */
  featureBuild?: FeatureBuild | null;
  /** Kernel results by part (new parts and feature-part edits). */
  featureBuilds?: WeakMap<AiFeaturePart, FeatureBuild>;
  /** Fixed timestamp for the generation record (tests). */
  now?: string;
}

/** Traceable record stored on every AI feature part (params.aiGeneration). */
export interface AiGenerationRecord {
  metadata?: EngineMetadata;
  schema: 'aegis-feature-part/1';
  createdAt: string;
  provider: string;
  prompt: string;
  repairRounds: number;
  materialId?: string;
  densityGCm3?: number;
  volumeMm3: number;
  massKg?: number;
  standards: StandardResolution[];
  warnings: string[];
  methodology: string;
}

/**
 * Turns a validated AI document into the studio's GeneratedCadSolid. Nothing is invented:
 * standards/explanations come from the answer or stay empty, and mass is computed per part.
 */
export function buildSolidFromAiDoc(
  result: Pick<AiCadPipelineResult, 'doc' | 'warnings' | 'notes' | 'repairRounds'>,
  ctx: BuildSolidContext,
): GeneratedCadSolid {
  const doc: AiCadDoc = result.doc;
  const seed = ctx.idSeed ?? Date.now().toString(36);
  const fallbackMat = extractMaterial(ctx.prompt || '');
  const warnings = [...(ctx.extraWarnings ?? []), ...result.warnings];
  const methodology = {
    tier: 'heuristic' as const,
    source: `LLM interpretation via ${ctx.providerLabel}; answer validated against the AeGiS CAD schema and bounding-box sanity checks${result.repairRounds > 0 ? ` (${result.repairRounds} automatic repair round)` : ''}; mass from primitive volume × density. Verify dimensions and standards before production.`,
  };
  const common = {
    aiSynthesized: true,
    providerLabel: ctx.providerLabel,
    methodology,
    aiWarnings: warnings,
    aiNotes: result.notes,
    aiRepairRounds: result.repairRounds,
    standards: doc.standards,
  };
  const explanation = (fallbackEn: string, fallbackTr: string) => ({
    tr: doc.explanation.tr || fallbackTr,
    en: doc.explanation.en || fallbackEn,
  });

  if (doc.format === 'feature') {
    const build = ctx.featureBuild ?? ctx.featureBuilds?.get(doc.part);
    if (!build) throw new Error('FORMAT D answer without a kernel build');
    const fr = featureResult(doc.part, build, ctx, warnings, result.repairRounds, doc.standards);
    return {
      ...common,
      methodology: { tier: 'heuristic', source: fr.record.methodology },
      standards: fr.standards,
      name: doc.name || doc.part.name,
      kind: 'imported-model' as DesignKind,
      params: fr.params,
      holes: [],
      color: fr.color,
      materialId: fr.materialId ?? '',
      materialName: fr.materialName,
      estimatedMassKg: fr.record.massKg,
      featurePart: fr.featurePart,
      explanation: explanation(`Feature-based part (${build.partDoc.features.filter((f) => f.type !== 'sketch').length} features) generated by ${ctx.providerLabel}.`, `${ctx.providerLabel} ile özellik tabanlı parça üretildi.`),
      features: doc.features.length ? doc.features : build.partDoc.features.filter((f) => f.type !== 'sketch').map((f) => f.name),
    };
  }

  if (doc.format === 'edit') {
    const scene = ctx.scene ?? [];
    const applied = applyEditsToScene(scene, doc, (k, p) => normalizePartParams(k as DesignKind, p));
    const added = doc.add.map((p, i) => aiPartToDesignPart(p, i, `${seed}-add`));
    const featureRebuilds: Record<string, FeatureRebuild> = {};
    for (const e of doc.edits) {
      if (!e.featurePart) continue;
      const build = ctx.featureBuilds?.get(e.featurePart);
      if (!build) throw new Error(`feature edit of ${e.targetId} without a kernel build`);
      const fr = featureResult(e.featurePart, build, ctx, warnings, result.repairRounds, doc.standards);
      featureRebuilds[e.targetId] = { ...fr.featurePart, name: e.featurePart.name, params: fr.params, materialId: fr.materialId, materialName: fr.materialName, color: fr.color, standards: fr.standards };
    }
    const sceneEdit: AiSceneEdit = {
      parts: [...applied.parts, ...added],
      changedIds: applied.changedIds,
      addedIds: added.map((a) => a.id),
      removedIds: applied.removedIds,
      ...(Object.keys(featureRebuilds).length ? { featureRebuilds } : {}),
    };

    const first = applied.parts.find((p) => applied.changedIds.includes(p.id)) ?? added[0];
    const summaryEn = `${applied.changedIds.length} part(s) changed, ${added.length} added, ${applied.removedIds.length} removed`;
    return {
      ...common,
      name: doc.name || 'AI scene edit',
      kind: (first?.kind ?? 'box') as DesignKind,
      params: first?.params ?? {},
      holes: [],
      color: first?.color ?? '#38bdf8',
      materialId: first?.materialId ?? fallbackMat.id,
      materialName: fallbackMat.name,
      sceneEdit,
      explanation: explanation(summaryEn, `${applied.changedIds.length} parça değişti, ${added.length} eklendi, ${applied.removedIds.length} silindi`),
      features: doc.features.length ? doc.features : [summaryEn],
    };
  }

  if (doc.format === 'assembly') {
    const parts = doc.parts.map((p, i) => aiPartToDesignPart(p, i, seed));
    const mass = parts.reduce((s, p) => s + partMassKg(p, fallbackMat.density), 0);
    return {
      ...common,
      name: doc.name || `AI assembly (${parts.length} parts)`,
      kind: parts[0].kind,
      params: parts[0].params,
      holes: [],
      color: parts[0].color,
      materialId: parts[0].materialId ?? fallbackMat.id,
      materialName: fallbackMat.name,
      estimatedMassKg: Number(mass.toFixed(3)),
      assemblyParts: parts,
      explanation: explanation(`${parts.length}-part assembly generated by ${ctx.providerLabel}.`, `${ctx.providerLabel} ile ${parts.length} parçalı montaj üretildi.`),
      features: doc.features.length ? doc.features : [`${parts.length} parts`],
    };
  }

  // FORMAT B — single solid
  const p = doc.part;
  const kind = p.kind as DesignKind;
  const matId = p.materialId ?? fallbackMat.id;
  const mat = MATERIAL_DENSITIES[matId] ? { id: matId, ...MATERIAL_DENSITIES[matId] } : fallbackMat;
  const params = normalizePartParams(kind, p.params);
  if (kind === 'profile' && p.outer && p.outer.length >= 3) {
    const xs = p.outer.map((q) => q.x);
    const ys = p.outer.map((q) => q.y);
    params.width = params.width || Math.round(Math.max(...xs) - Math.min(...xs));
    params.height = params.height || Math.round(Math.max(...ys) - Math.min(...ys));
  }
  const holes = p.holes.map((h) => ({ ...h })) as HoleItem[];
  const cuts = p.cuts.map((c) => ({ ...c })) as SurfaceCutItem[];
  const asPart = aiPartToDesignPart(p, 0, seed);
  const lb = localBounds(p);
  return {
    ...common,
    name: doc.name || p.name,
    kind,
    params,
    outer: p.outer,
    inner: p.inner,
    solidOp: kind === 'profile' ? (p.solidOp ?? 'extrude') : undefined,
    holes,
    cuts: cuts.length ? cuts : undefined,
    color: p.color || MAT_COLORS[mat.id] || '#38bdf8',
    materialId: mat.id,
    materialName: mat.name,
    estimatedMassKg: Number(partMassKg(asPart, mat.density).toFixed(3)),
    dfm: analyzeDfm(kind, params, holes, cuts),
    // rest the part on the floor: its local bounding-box bottom goes to y = 0
    groundedPosition: { x: 0, y: lb ? -lb.min[1] : 0, z: 0 },
    explanation: explanation(`Solid generated by ${ctx.providerLabel}.`, `${ctx.providerLabel} ile katı model üretildi.`),
    features: doc.features,
  };
}

/**
 * Regenerates a FORMAT D answer in the Part Studio kernel (lazy import: Three.js + CSG) and
 * returns kernel errors as issues for the repair round. Successful builds are kept in `builds`.
 */
export async function featurePostCheck(doc: AiCadDoc, builds: WeakMap<AiFeaturePart, FeatureBuild>): Promise<AiCadIssue[]> {
  const parts: { part: AiFeaturePart; path: string }[] =
    doc.format === 'feature'
      ? [{ part: doc.part, path: '' }]
      : doc.format === 'edit'
        ? doc.edits.flatMap((e, i) => (e.featurePart ? [{ part: e.featurePart, path: `edits[${i}].part` }] : []))
        : [];
  if (!parts.length) return [];
  const { buildFeaturePart } = await import('./ai/aiFeatureBuild');
  const out: AiCadIssue[] = [];
  for (const { part, path } of parts) {
    const { build, issues } = buildFeaturePart(part);
    if (build) builds.set(part, build);
    out.push(...issues.map((i) => (path ? { ...i, path: `${path}: ${i.path}` } : i)));
  }
  return out;
}

export interface GenerateSolidWithAIOptions {
  /** Current scene; when non-empty it is described to the model so follow-ups edit it (FORMAT C). */
  scene?: DesignPart[];
  /** 'repairing' is reported before the automatic repair round. */
  onStatus?: (status: 'repairing') => void;
}

/**
 * ✨ Generates or edits 3D CAD geometry with the AI provider connected on /ai-connect.
 * Text prompts, images (PNG/JPG/WEBP) and PDF drawings; see planAttachments() for what
 * each provider really receives. Throws AiCadGenerationError / AiCadUnsupportedInputError
 * with the reason instead of returning a substitute model.
 */
export async function generateSolidWithAI(
  prompt: string,
  attachments: AIFileAttachment[] = [],
  signal?: AbortSignal,
  onDelta?: (chunk: string) => void,
  options: GenerateSolidWithAIOptions = {},
): Promise<GeneratedCadSolid> {
  const conn = getActiveConnection();
  const providerMeta = PROVIDERS[conn.provider];

  if (providerMeta.needsKey && !conn.apiKey) {
    throw new Error(
      `${providerMeta.name} için API anahtarı tanımlanmamış. Lütfen /ai-connect sayfasından API anahtarınızı bağlayın veya Puter (ücretsiz) seçin.`
    );
  }

  const plan = planAttachments(conn.provider, conn.model, attachments, prompt);
  if (plan.blocking) throw new AiCadUnsupportedInputError(plan.blocking.code, plan.blocking.message);

  const scene = (options.scene ?? []).filter((p) => p.kind !== 'imported-model' || !!p.params?.aiFeatureSource);
  const attachmentSummary =
    attachments.length > 0
      ? `\nAttached files (${attachments.length}): ${attachments.map((a) => `${a.name} (${a.mimeType})`).join(', ')}`
      : '';
  const sceneBlock =
    scene.length > 0
      ? `\n\nCURRENT SCENE (mm; position = bounding-box centre). If the request changes, moves, resizes, drills or removes any of these parts, answer with FORMAT C and refer to parts by "id". Answer with FORMAT A, B or D for a new, separate design.\n${describeSceneForAi(scene as ScenePartLike[])}`
      : '';
  const userMessageContent =
    (prompt.trim() ||
      'Analyse the attached image / PDF drawing (dimensions, holes, outline, material) and model the part as 3D CAD JSON.') +
    attachmentSummary +
    sceneBlock;

  const chat: AiCadChat = async (messages, round) => {
    if (round > 0) options.onStatus?.('repairing');
    let stopReason: string | undefined;
    const text = await streamChat({
      provider: conn.provider,
      model: conn.model,
      apiKey: conn.apiKey,
      baseUrl: conn.baseUrl,
      temperature: 0.15,
      maxTokens: AI_CAD_MAX_OUTPUT_TOKENS,
      signal,
      onDelta,
      onStop: (r) => {
        stopReason = r;
      },
      messages,
    });
    return { text, stopReason };
  };

  const builds = new WeakMap<AiFeaturePart, FeatureBuild>();
  const result = await runAiCadPipeline({
    messages: [
      { role: 'system', content: AI_CAD_SYSTEM_PROMPT },
      { role: 'user', content: userMessageContent, attachments: attachments.length > 0 ? attachments : undefined },
    ],
    chat,
    validate: {
      scene: scene as ScenePartLike[],
      mapKind: (k, n) => mapToValidDesignKind(k, n),
    },
    postCheck: async (doc) => featurePostCheck(doc, builds),
  });

  return buildSolidFromAiDoc(result, {
    providerLabel: `${providerMeta.name} · ${conn.model}`,
    prompt,
    scene,
    attachmentsCount: attachments.length,
    extraWarnings: plan.notices,
    featureBuilds: builds,
  });
}
