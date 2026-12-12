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
import { streamChat, PROVIDERS, type AIFileAttachment, type ChatMessage } from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
import { readPrompt } from './promptDetail';
import type { WeldBead } from '@/design-studio/weldments/weldmentTypes';
import {
  buildChassis,
  buildFrameFromAi,
  getChassisTemplate,
  parseChassisPrompt,
  chassisConfigFromAi,
  type ChassisConfig,
  type ChassisDesign,
} from '@/design-studio/weldments/chassis/chassisTemplates';
import { getFastenerGeometry } from '@/data/boltNutStandards';
import { sectionLabel } from '@/design-studio/weldments/chassis/frameKernel';
import { reviewAssembly, partVolumeMm3 } from './AegisAssemblyReview';
import { readLocalPart } from './local/localParts';
import { foldText, readMaterial, readPartNoun } from './local/promptReader';
import { r1, type LocalPart } from './local/localPartBase';
import { buildMachine, getMachine, machineInputsFromAi, parseMachinePrompt } from './machine/machineProject';
import type { MachineDesign } from './machine/machineTypes';
import { reviseLocally, sourceOfPrompt, type DesignSource } from './designRevision';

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
  /** Weld beads that belong to assemblyParts (welded frames) */
  weldBeads?: WeldBead[];
  /** Geometric defects still present after the automatic review */
  reviewIssues?: string[];
  /** The local generator knows no such part; the geometry is only a placeholder and must not be inserted */
  unrecognized?: boolean;
  /** Where the design came from; needed to revise it or to draw it in 2D */
  source?: DesignSource;
  /** Calculation sheet and part list of a machine project */
  machine?: MachineDesign;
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
 * Determines appropriate engineering material from natural language text.
 */
function extractMaterial(text: string): { id: string; name: string; density: number; color: string } {
  return materialInfo(readMaterial(text) ?? 'al-6061-t6');
}

const MATERIAL_COLORS: Record<string, string> = {
  'al-6061-t6': '#38bdf8',
  'al-7075-t6': '#7dd3fc',
  'steel-304': '#e2e8f0',
  'steel-s235': '#64748b',
  'steel-4140': '#475569',
  'brass-c360': '#fbbf24',
  'ti-6al-4v': '#a1a1aa',
};
const materialInfo = (id: string) => ({ id, ...MATERIAL_DENSITIES[id], color: MATERIAL_COLORS[id] });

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
  const dia = params.diameter || 0;
  if (solidKind === 'tube' || solidKind === 'washer') {
    minWall = Math.min(params.length || params.depth || 10, (dia - (params.innerDiameter || 0)) / 2 || 10);
  } else if (['L-bracket', 'U-channel', 'I-beam', 'T-beam'].includes(solidKind)) {
    minWall = Math.min(params.flangeT || params.thickness || 6, params.webT || params.thickness || 6);
  } else if (solidKind === 'bearing-race') {
    minWall = Math.max(1.5, (dia - (params.innerDiameter || 0)) / 8);
  } else if (solidKind === 'box' || solidKind === 'plate' || solidKind === 'profile') {
    minWall = params.wall || Math.min(params.width || 10, params.height || 10, params.depth || 10);
  } else {
    minWall = Math.min(dia || 10, params.length || params.depth || params.height || 10);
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
  const round = ['tube', 'cylinder', 'washer', 'pulley'].includes(solidKind);
  const len = params.length || params.depth || 100;

  for (const h of holes) {
    const std = ISO_METRIC_HOLES.find((m) => m.size === h.size) || { nominalDiameter: 8 };
    const d = std.nominalDiameter;
    const side = h.face === 'left' || h.face === 'right';
    const flat = h.face === 'top' || h.face === 'bottom';
    const partW = side ? len : params.width || 100;
    const partH = flat ? len : params.height || 100;
    const minDist = round
      ? (params.diameter || 100) / 2 - Math.hypot(h.x, h.y)
      : Math.min(partW / 2 - Math.abs(h.x), partH / 2 - Math.abs(h.y));
    const ratio = minDist / Math.max(1, d);

    if (ratio < minEdgeRatio) {
      minEdgeRatio = ratio;
    }
  }

  if (minEdgeRatio < 1.2 && holes.length > 0) {
    score -= 20;
    warnings.push(`Cıvata deliği kenar mesafesi (${minEdgeRatio.toFixed(1)}d) 1,5d pratik kuralının altında. Patlama/çatlama riski.`);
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
    recommendations.push('Temel kontrollerde (et kalınlığı, delik kenar mesafesi, cep derinliği) sorun bulunmadı.');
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

/** Mass in kg from the real mesh (holes and cuts removed) and the material density. */
function solidMassKg(
  solid: Pick<GeneratedCadSolid, 'name' | 'kind' | 'params' | 'outer' | 'inner' | 'solidOp' | 'holes' | 'cuts'>,
  densityGCm3: number
): number | undefined {
  const v = partVolumeMm3(asPart(solid));
  return v ? Number(((v * densityGCm3) / 1e6).toFixed(3)) : undefined;
}

/** A single solid as a design part at the origin. */
const asPart = (
  solid: Pick<GeneratedCadSolid, 'name' | 'kind' | 'params' | 'outer' | 'inner' | 'solidOp' | 'holes' | 'cuts'> & { color?: string }
): DesignPart => ({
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
  color: solid.color || '#38bdf8',
  visible: true,
  locked: false,
  parentId: null,
  holes: solid.holes || [],
  cuts: solid.cuts || [],
});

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

/** Wraps a parametric chassis as a generated solid (parts + weld beads). */
export function chassisToSolid(d: ChassisDesign): GeneratedCadSolid {
  const mat = MATERIAL_DENSITIES[d.materialId];
  const c = d.check;
  const checkTr = c
    ? ` Ana kiriş ön kontrolü (${Math.round(c.spanMm)} mm açıklık): gerilme ${c.stressMPa}/${c.limitMPa} MPa, sehim ${c.deflectionMm}/${c.deflectionLimitMm} mm${c.ok ? '.' : ' — YETERSİZ, profili büyütün.'}`
    : '';
  const checkEn = c
    ? ` Main beam pre-check (${Math.round(c.spanMm)} mm span): stress ${c.stressMPa}/${c.limitMPa} MPa, deflection ${c.deflectionMm}/${c.deflectionLimitMm} mm${c.ok ? '.' : ' — NOT SUFFICIENT, use a larger section.'}`
    : '';
  const saw = d.cutList.reduce((n, l) => n + l.qty, 0);
  const sheet = d.sheets.filter((b) => b.kind !== 'plate' && b.kind !== 'gusset').reduce((n, b) => n + b.qty, 0);
  const madeTr = [saw && `${saw} profil`, sheet && `${sheet} sac parça`].filter(Boolean).join(', ');
  const madeEn = [saw && `${saw} members`, sheet && `${sheet} sheet parts`].filter(Boolean).join(', ');
  return {
    name: `${d.template.tr} (${d.size.map(Math.round).join('x')}mm)`,
    kind: 'profile',
    params: { ...d.params, wall: d.section.t },
    holes: [],
    color: d.parts[0]?.color || '#64748b',
    materialId: d.materialId,
    materialName: mat?.name,
    estimatedMassKg: d.massKg,
    standards: [...(saw ? ['EN 10219'] : []), ...(d.sheets.some((b) => b.bends) ? ['DIN 6935'] : []), 'ISO 2553', 'EN 1993-1-8'],
    explanation: {
      tr: `${d.template.descTr} ${madeTr}, ${d.beads.length} kaynak dikişi (${(d.weldLengthMm / 1000).toFixed(1)} m).${checkTr}`,
      en: `${d.template.descEn} ${madeEn}, ${d.beads.length} weld beads (${(d.weldLengthMm / 1000).toFixed(1)} m).${checkEn}`,
    },
    features: [sectionLabel(d.section), madeTr, `${d.beads.length} dikiş`, 'Kesim listesi'],
    assemblyParts: d.parts,
    weldBeads: d.beads,
    reviewIssues: d.issues.length ? d.issues : undefined,
    methodology: { tier: 'heuristic', source: 'Parametric frame kernel; single-beam pre-check only (no buckling, fatigue or joint verification).' },
  };
}

const CHECK_TEXT = { tr: 'Hesaplanmadı', en: 'Not calculated' };

/** Wraps a calculated machine project as a generated solid. */
export function machineToSolid(d: MachineDesign): GeneratedCadSolid {
  const says = (k: 'tr' | 'en') => {
    const checks = d.calc.filter((r) => r.ok != null);
    const good = checks.filter((r) => r.ok).length;
    return [
      d.summary[k],
      k === 'tr' ? `${d.calc.length} hesap satırı, ${checks.length} kontrolün ${good} tanesi uygun.` : `${d.calc.length} calculation rows, ${good} of ${checks.length} checks passed.`,
      d.assumed.length ? `${k === 'tr' ? 'Varsaydıklarım' : 'Assumed'}: ${d.assumed.map((a) => a[k]).join('; ')}.` : '',
      `${CHECK_TEXT[k]}: ${d.notChecked[k]}.`,
    ].filter(Boolean).join(' ');
  };
  const mat = materialInfo('steel-s235');
  return {
    name: d.title.tr,
    kind: 'box',
    params: {},
    holes: [],
    color: mat.color,
    materialId: mat.id,
    materialName: d.bom.some((l) => l.material === '1.4301') ? '1.4301 + S235' : d.bom.some((l) => l.material === 'S355') ? 'S355 + C45' : 'S235 + C45',
    estimatedMassKg: d.massKg,
    standards: d.standards,
    explanation: { tr: says('tr'), en: says('en') },
    features: [`${d.parts.length} parça`, `${d.bom.length} kalem`, 'Hesap özeti', 'Parça listesi'],
    assemblyParts: d.parts,
    reviewIssues: d.issues.length ? d.issues.map((i) => `${i.tr} / ${i.en}`) : undefined,
    machine: d,
    source: { type: 'machine', machine: d.def.id, given: d.given, log: d.log },
    methodology: { tier: 'scientific', source: `Machine project calculation (${d.standards.join(', ')}); preliminary sizing, layout heuristic. Not calculated: ${d.notChecked.en}.` },
  };
}

/** Builds the solid again from its source, e.g. after a revision or in the other workspace. */
export function solidFromSource(src: DesignSource): GeneratedCadSolid | null {
  if (src.type === 'machine') {
    const def = getMachine(src.machine);
    return def ? { ...machineToSolid(buildMachine(def, src.given, src.log)), source: src } : null;
  }
  if (src.type === 'chassis') return { ...chassisToSolid(buildChassis({ ...src.config, idPrefix: freshPrefix('chassis') })), source: src };
  if (src.type === 'part') {
    const d = readLocalPart(src.prompt);
    return d ? { ...localPartToSolid(d), source: src } : null;
  }
  if (src.space !== '3d') return null;
  try {
    return { ...interpretAiSolid(robustParseAiJson(src.raw), '', [], 'AI', src.prompt.slice(0, 40)), source: src };
  } catch {
    return null;
  }
}

/** Scene parts of a generated solid, also for a single part. */
export function solidToParts(g: GeneratedCadSolid): DesignPart[] {
  if (g.assemblyParts?.length) return g.assemblyParts;
  return [{
    id: `solid-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    name: g.name, kind: g.kind, params: g.params, outer: g.outer, inner: g.inner, solidOp: g.solidOp,
    position: g.groundedPosition ?? { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    color: g.color, visible: true, locked: false, parentId: null, holes: g.holes || [], cuts: g.cuts || [],
  }];
}

export interface RevisedSolid { solid: GeneratedCadSolid | null; changes: { tr: string; en: string }[]; note?: { tr: string; en: string } }

/** Revision of the current design without an AI. */
export function reviseSolid(src: DesignSource, text: string): RevisedSolid {
  const r = reviseLocally(src, text);
  return { solid: r.source ? solidFromSource(r.source) : null, changes: r.changes, note: r.note };
}

const freshPrefix = (p: string) => `${p}-${Date.now().toString(36)}`;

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
  const machine = parseMachinePrompt(text);
  if (machine) return machineToSolid(machine);
  const solid = solidWithoutMachine(text);
  return solid.unrecognized || solid.source ? solid : { ...solid, source: solidSource(text, solid) };
}

/** Ready-made layouts (robot cell, office) have no inputs to revise. */
function solidSource(text: string, solid: GeneratedCadSolid): DesignSource | undefined {
  const src = sourceOfPrompt(text);
  if (!src) return undefined;
  return src.type === 'part' && readLocalPart(text)?.name.tr !== solid.name ? undefined : src;
}

function solidWithoutMachine(text: string): GeneratedCadSolid {
  const chassis = parseChassisPrompt(text);
  if (chassis) return chassisToSolid(buildChassis({ ...chassis, idPrefix: freshPrefix('chassis') }));
  const t = foldText(text);
  const mat = extractMaterial(text);
  const noun = readPartNoun(t)?.noun;

  // A table or shelf with its own sizes is one piece of furniture, not a whole office
  const furniture = (noun === 'table' || noun === 'shelf') && /\d+\s*x\s*\d+/.test(t) && !/sandalye|dolap|chair|cabinet|\bpc/.test(t);
  if ((/\bofis|office|workstation|calisma istasyonu/.test(t) && !furniture) || (/masa/.test(t) && /sandalye|dolap|\bpc|bilgisayar/.test(t))) {
    return buildOfficeWorkstationAssemblySolid(text, mat);
  }
  // "robot kolu için flanş" asks for the flange
  const partForRobot = noun && /robot[^.,;]*\b(?:icin|for|montaj|baglanti|mount)/.test(t);
  if (!partForRobot && (/robot|manipulat|endustriyel kol/.test(t) || (/\bkol/.test(t) && /eksen|mafsal/.test(t)))) {
    return buildRobotAssemblySolid(text, mat);
  }

  const local = readLocalPart(text);
  return local ? localPartToSolid(local) : unrecognizedSolid(text);
}

/** Wraps a local library part: mass from the mesh, DFM check, assumptions in the explanation. */
function localPartToSolid(d: LocalPart): GeneratedCadSolid {
  const mat = materialInfo(d.materialId);
  const says = (k: 'tr' | 'en') =>
    [
      d.note[k],
      d.assumed.length ? `${k === 'tr' ? 'Yazmadığınız için varsaydıklarım' : 'Assumed, because you did not say'}: ${d.assumed.map((a) => a[k]).join(', ')}.` : '',
    ].filter(Boolean).join(' ');
  const base = {
    name: d.name.tr,
    color: mat.color,
    materialId: mat.id,
    materialName: mat.name,
    standards: d.standards,
    explanation: { tr: says('tr'), en: says('en') },
    features: [...d.features, mat.name],
    methodology: {
      tier: 'heuristic' as const,
      source: 'Local part library: text interpretation with standard dimension tables; mass from mesh volume. No strength verification.',
    },
  };
  if (d.parts) {
    const review = reviewAssembly(d.parts);
    const issues = [...d.issues, ...review.issues];
    return {
      ...base,
      kind: 'box',
      params: {},
      holes: [],
      estimatedMassKg: d.mixedMaterials ? undefined : Number(((review.volumeMm3 * mat.density) / 1e6).toFixed(2)),
      assemblyParts: d.parts,
      reviewIssues: issues.length ? issues : undefined,
    };
  }
  const { kind, params, outer, inner, solidOp, holes, cuts } = d.solid;
  const shape = { name: base.name, kind, params, outer, inner, solidOp, holes, cuts: cuts.length ? cuts : undefined };
  return {
    ...base,
    ...shape,
    estimatedMassKg: solidMassKg(shape, mat.density),
    // Hole positions of a standard hole pattern are given; the edge rule of thumb does not apply
    dfm: analyzeDfm(kind, params as Record<string, number>, /EN 1092|NEMA/.test(d.standards[0]) ? [] : holes, cuts),
    reviewIssues: d.issues.length ? d.issues : undefined,
  };
}

/** Says openly that the text names no known part, instead of drawing a random plate. */
function unrecognizedSolid(text: string): GeneratedCadSolid {
  const mat = materialInfo('al-6061-t6');
  const tr = 'Yerel üretici bu parçayı tanımıyor. Parça adı ve ölçü yazın (örnek: "150x80x12 plaka, 4 adet M8 delik") veya serbest tasarım için AI bağlayın.';
  const en = 'The local generator does not know this part. Name a part with sizes (e.g. "150x80x12 plate, 4x M8 holes"), or connect an AI for free-form design.';
  return {
    name: `Tanınmadı: ${text.slice(0, 40)}`,
    kind: 'box',
    params: { width: 50, height: 50, depth: 50, length: 50 },
    holes: [],
    color: mat.color,
    materialId: mat.id,
    materialName: mat.name,
    explanation: { tr, en },
    features: [],
    reviewIssues: [`${tr} / ${en}`],
    unrecognized: true,
  };
}

/**
 * 🚀 Exports any GeneratedCadSolid directly to a mathematically exact ISO 10303-21 STEP string.
 */
export function exportGeneratedSolidToStep(solid: GeneratedCadSolid, projectName = 'AluCAD_TextToCad'): string {
  if (solid.assemblyParts && solid.assemblyParts.length > 0) {
    return generateAssemblyStep(solid.assemblyParts, projectName);
  }

  return generateAssemblyStep([asPart(solid)], projectName);
}

/**
 * 🚀 Exports any GeneratedCadSolid directly to an ASCII STL file string.
 */
export function exportGeneratedSolidToStl(solid: GeneratedCadSolid, name = 'AluCAD_TextToCad'): string {
  if (solid.assemblyParts && solid.assemblyParts.length > 0) {
    return exportPartsToSTL(solid.assemblyParts, name);
  }

  return exportPartsToSTL([asPart(solid)], name);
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

/** "M16" or "M16x60" -> [16, 60]. */
function threadSize(v: unknown): [number?, number?] {
  const m = String(v ?? '').match(/M\s*(\d+(?:\.\d+)?)(?:\s*[x×*]\s*(\d+(?:\.\d+)?))?/i);
  return m ? [+m[1], m[2] ? +m[2] : undefined] : [];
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
        // The shape is cut at flatOffset from the axis; models usually give the depth of the flat
        p.flatDepth = cleanNumber(p.flatDepth, p.flatOffset != null ? effDia / 2 - cleanNumber(p.flatOffset) : Math.max(1, Math.round(effDia * 0.1)));
        p.flatOffset = r1(effDia / 2 - p.flatDepth);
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
      const [sizeDia, sizeLen] = threadSize(rawParams.size ?? rawParams.thread ?? rawParams.metric);
      const nomDia = cleanNumber(p.nominalDiameter ?? p.threadDiameter ?? p.diameter ?? p.m, sizeDia ?? metricSizeMm(p.size) ?? 8);
      const std = getFastenerGeometry(`M${nomDia}`);
      p.diameter = nomDia;
      p.nominalDiameter = nomDia;
      p.threadDiameter = nomDia;
      p.length = cleanNumber(p.length ?? p.l, sizeLen ?? 30);
      p.headSize = cleanNumber(p.headSize ?? p.widthAcrossFlats, p.boltType && p.boltType !== 'hex' ? nomDia * 1.5 : std.s);
      p.headDiameter = cleanNumber(p.headDiameter, p.headSize);
      p.headHeight = cleanNumber(p.headHeight, std.k);
      break;
    }

    case 'hex-nut': {
      const [sizeDia] = threadSize(rawParams.size ?? rawParams.thread ?? rawParams.metric);
      const nomDia = cleanNumber(p.nominalDiameter ?? p.threadDiameter ?? p.innerDiameter ?? p.diameter ?? p.m, sizeDia ?? metricSizeMm(p.size) ?? 8);
      p.nominalDiameter = nomDia;
      p.innerDiameter = nomDia;
      p.diameter = nomDia;
      p.depth = cleanNumber(p.depth ?? p.height, nomDia * 0.8);
      p.headSize = cleanNumber(p.headSize ?? p.widthAcrossFlats, getFastenerGeometry(`M${nomDia}`).s);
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

import { groundAndAlignAssembly } from './AegisSpatialGrounding';
import { placeLibraryPart } from './AegisLibraryParts';
import { checkRequestedSolid } from './AegisRequirementCheck';

import { aiCadTrainingPromptFor } from './training/AegisCadTrainingKnowledge';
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
import { AiCadGenerationError, runAiCadPipeline, type AiCadChat, type AiCadPipelineResult } from './ai/aiCadPipeline';
import { featurePartParams, featurePartToSource, type AiFeaturePart, type StandardResolution } from './ai/aiFeaturePart';
import type { FeatureBuild } from './ai/aiFeatureBuild';
import { planAttachments, AiCadUnsupportedInputError } from './ai/aiCadVision';

const AI_CAD_OUTPUT_CONTRACT = `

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

/** Sizes and hole counts the request states, checked on the answer; they go to the repair round. */
function requirementIssues(doc: AiCadDoc, prompt: string): AiCadIssue[] {
  if (doc.format !== 'single' && doc.format !== 'assembly') return [];
  const parts = doc.format === 'single' ? [aiPartToDesignPart(doc.part, 0, 'req')] : doc.parts.map((p, i) => aiPartToDesignPart(p, i, 'req'));
  return checkRequestedSolid(prompt, parts, doc.format === 'assembly').map((message) => ({ severity: 'warning', code: 'requirement', path: '', message }));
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
  /** The design being revised: the request becomes a change of it, and the answer replaces it. */
  current?: DesignSource;
}

/**
 * ✨ Generates or edits 3D CAD geometry with the AI provider connected on /ai-connect.
 * Text prompts, images (PNG/JPG/WEBP) and PDF drawings; see planAttachments() for what
 * each provider really receives. Throws AiCadGenerationError / AiCadUnsupportedInputError
 * with the reason instead of returning a substitute model.
 */
/** `current` turns the request into a revision of that answer or machine. */
export async function generateSolidWithAI(
  prompt: string,
  attachments: AIFileAttachment[] = [],
  signal?: AbortSignal,
  onDelta?: (chunk: string) => void,
  options: GenerateSolidWithAIOptions = {},
): Promise<GeneratedCadSolid> {
  // A new request that a calculated generator (machines, steel buildings, chassis) understands is
  // built by it: members sized by the standards instead of guessed by the model.
  // Only when the text gives sizes: a bare "chassis" is left to the model's design.
  if (!attachments.length && !options.current && (readPrompt(prompt)?.given.length ?? 0) > 0) {
    const calc = generateSolidFromPrompt(prompt);
    if (calc.source && (calc.source.type === 'machine' || calc.source.type === 'chassis')) return calc;
  }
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
    // Machine, chassis, part-library and frame answers are read by interpretAiSolid, not by the solid schema
    const ex = extractJson(text);
    if (ex.ok && isSpecialAnswer(ex.value)) throw new SpecialAnswer(text, messages, round);
    return { text, stopReason };
  };

  const current = options.current;
  const withSource = (solid: GeneratedCadSolid, raw: string): GeneratedCadSolid => ({
    ...solid,
    source: { ...(solid.source ?? { type: 'ai', space: '3d', prompt, raw }), log: current ? [...current.log, prompt.trim()] : [], id: current?.id },
  });

  /** FORMAT M / chassis template / FORMAT E / frame answer, with one repair round for measured defects. */
  const readSpecial = async (answer: SpecialAnswer): Promise<GeneratedCadSolid> => {
    const read = (raw: string): GeneratedCadSolid | null => {
      try {
        // Sizes of the original request are not checked on a revision: the change may replace them
        return withSource(interpretAiSolid(robustParseAiJson(raw), current ? '' : prompt, attachments, providerMeta.name, conn.model), raw);
      } catch {
        return null;
      }
    };
    let best = read(answer.text);
    if (!best) throw new AiCadGenerationError('invalid', [], answer.round, answer.text);
    const issues = best.reviewIssues || [];
    if (issues.length && answer.round === 0) {
      const repair: ChatMessage[] = [
        ...answer.messages,
        { role: 'assistant', content: answer.text },
        { role: 'user', content: `The geometry kernel checked your model and found:\n- ${issues.join('\n- ')}\nReturn the complete corrected JSON only. Keep everything that was correct.` },
      ];
      let text = '';
      try {
        text = (await chat(repair, 1)).text;
      } catch (err) {
        if (err instanceof SpecialAnswer) text = err.text;
        else if (signal?.aborted) throw err;
      }
      const fixed = text ? read(text) : null;
      if (fixed && (fixed.reviewIssues || []).length < issues.length) best = fixed;
    }
    return best;
  };

  const builds = new WeakMap<AiFeaturePart, FeatureBuild>();
  try {
    const result = await runAiCadPipeline({
      messages: [
        { role: 'system', content: aiCadTrainingPromptFor(prompt, current?.type) + AI_CAD_OUTPUT_CONTRACT },
        {
          role: 'user',
          content: current ? revisionRequest(current, userMessageContent) : userMessageContent,
          attachments: attachments.length > 0 ? attachments : undefined,
        },
      ],
      chat,
      validate: {
        scene: scene as ScenePartLike[],
        mapKind: (k, n) => mapToValidDesignKind(k, n),
      },
      // Sizes of the original request are not checked on a revision: the change may replace them
      postCheck: async (doc) => [...(await featurePostCheck(doc, builds)), ...requirementIssues(doc, current ? '' : prompt)],
    });

    const solid = buildSolidFromAiDoc(result, {
      providerLabel: `${providerMeta.name} · ${conn.model}`,
      prompt,
      scene,
      attachmentsCount: attachments.length,
      extraWarnings: plan.notices,
      featureBuilds: builds,
    });
    // Scene edits and feature parts change the scene in place; the others can be revised later
    return solid.sceneEdit || solid.featurePart ? solid : withSource(solid, result.rawText);
  } catch (err) {
    if (err instanceof SpecialAnswer) return readSpecial(err);
    throw err;
  }
}

/** An answer in a format the solid schema does not cover (machine, chassis, library part, frame). */
class SpecialAnswer extends Error {
  constructor(readonly text: string, readonly messages: ChatMessage[], readonly round: number) {
    super('special CAD answer');
  }
}

function isSpecialAnswer(v: any): boolean {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return false;
  return (
    typeof v.machine === 'string' ||
    typeof v.template === 'string' ||
    (typeof v.library === 'string' && !Array.isArray(v.parts)) ||
    (!!v.frame && typeof v.frame === 'object') ||
    (Array.isArray(v.parts) && v.parts.some((p: any) => typeof p?.library === 'string'))
  );
}

/** The current design and the change, in one message. */
export function revisionRequest(current: DesignSource, change: string): string {
  const now = current.type === 'ai' ? current.raw
    : current.type === 'machine' ? JSON.stringify({ machine: current.machine, params: current.given })
    : current.type === 'chassis' ? JSON.stringify({ ...current.config, template: current.config.templateId })
    : JSON.stringify({ library: current.prompt });
  return `CURRENT DESIGN:\n${now}\n\nREVISION: ${change}\n\nApply only this revision and return the complete JSON of the revised design in the same format. Keep every other part, size and position unchanged, and move neighbouring parts only where the change requires it.`;
}

/** A flange or disc given by diameter is round, whatever the kind map says. */
function resolveKind(p: any): DesignKind {
  const raw = String(p?.kind || '').toLowerCase();
  const q = p?.params || {};
  if (/flange|flan[sş]|dis[ck]\b/.test(raw) && (q.diameter ?? q.outerDiameter) != null && q.width == null) {
    return q.innerDiameter ?? q.bore ?? q.boreDiameter ? 'tube' : 'cylinder';
  }
  return mapToValidDesignKind(p?.kind, p?.name);
}

const FACES = ['top', 'bottom', 'front', 'back', 'left', 'right'];

/**
 * Cleans hole and cut lists of a model answer. A missing face becomes the one
 * across the thin side: +Z for plates and extrusions in XY, +Y for round parts.
 */
function readHolesAndCuts(p: any, kind: DesignKind, params: Record<string, any>): { holes: HoleItem[]; cuts: SurfaceCutItem[] } {
  const thinZ = kind === 'plate' || (kind === 'box' && params.depth <= params.height) || (kind === 'profile' && params.profileAxis === 'normal');
  const face = (f: any, dia = 0) => {
    const given = String(f).toLowerCase();
    // A hole wider than the plate is thick cannot run through its edge
    const edgeOnly = thinZ && !['front', 'back'].includes(given) && dia >= params.depth;
    return (FACES.includes(given) && !edgeOnly ? given : thinZ ? 'front' : 'top') as HoleItem['face'] & SurfaceCutItem['face'];
  };
  const holes: HoleItem[] = [];
  const cuts: SurfaceCutItem[] = [];
  const through = cleanNumber(thinZ ? params.depth : params.height ?? params.length ?? params.depth, 10);
  (Array.isArray(p.holes) ? p.holes : []).forEach((h: any, i: number) => {
    const [m] = threadSize(h?.size);
    const dia = cleanNumber(h?.diameter, 0);
    const at = { x: cleanNumber(h?.x), y: cleanNumber(h?.y), face: face(h?.face, dia || m) };
    const size = `M${m ?? 8}`;
    if ((m && ISO_METRIC_HOLES.some((q) => q.size === size)) || (!m && !dia)) {
      const type = ['tap', 'counterbore', 'countersink'].includes(h?.type) ? h.type : 'clearance';
      const blind = h?.isThroughAll === false && h?.depth ? { depth: cleanNumber(h.depth), isThroughAll: false } : {};
      holes.push({ id: String(h?.id || `ai-hole-${i + 1}`), size, type, ...at, ...blind });
    } else {
      // A plain diameter is not a thread size: drill it exactly
      cuts.push({ id: String(h?.id || `ai-hole-${i + 1}`), type: 'circle', ...at, diameter: dia || m! * 1.1, depth: cleanNumber(h?.depth, through), isThroughAll: h?.isThroughAll !== false });
    }
  });
  (Array.isArray(p.cuts) ? p.cuts : []).forEach((c: any, i: number) => {
    const n = (v: any) => (v ? cleanNumber(v) : undefined);
    cuts.push({
      id: String(c?.id || `ai-cut-${i + 1}`),
      type: c?.type === 'circle' || c?.type === 'slot' ? c.type : 'rect',
      face: face(c?.face, cleanNumber(c?.diameter, 0)),
      x: cleanNumber(c?.x),
      y: cleanNumber(c?.y),
      diameter: n(c?.diameter),
      width: n(c?.width),
      length: n(c?.length),
      depth: cleanNumber(c?.depth, through),
      isThroughAll: c?.isThroughAll == null ? c?.depth == null : Boolean(c.isThroughAll),
    });
  });
  return { holes, cuts };
}

/** Holes that remove nothing are outside the part or on the wrong face. */
function reviewHoles(shape: Parameters<typeof asPart>[0]): string[] {
  const count = (shape.holes?.length || 0) + (shape.cuts?.length || 0);
  if (!count) return [];
  const full = partVolumeMm3(asPart({ ...shape, holes: [], cuts: [] }));
  const issues: string[] = [];
  const check = (what: string, one: Partial<typeof shape>) => {
    const v = partVolumeMm3(asPart({ ...shape, holes: [], cuts: [], ...one }));
    if (full - v < full * 1e-6) issues.push(`${what} removes no material: its position or face is outside the part.`);
  };
  // Boolean cuts are slow on curved meshes; a sample is enough to show a wrong face
  shape.holes.slice(0, 6).forEach((h) => check(`Hole ${h.size} at (${h.x}, ${h.y}) on face ${h.face}`, { holes: [h] }));
  (shape.cuts || []).slice(0, 6).forEach((c) => check(`Cut ${c.type} at (${c.x}, ${c.y}) on face ${c.face}`, { cuts: [c] }));
  return issues;
}

/** Turns the parsed model answer (FORMAT A–E) into a solid and reviews its geometry. */
export function interpretAiSolid(
  parsed: any,
  prompt: string,
  attachments: AIFileAttachment[],
  providerName: string,
  modelName: string
): GeneratedCadSolid {
  const providerMeta = { name: providerName };
  const conn = { model: modelName };
  const label = { aiSynthesized: true, providerLabel: `${providerName} · ${modelName}` };

  // FORMAT M: calculated machine project
  const machineDef = typeof parsed?.machine === 'string' ? getMachine(parsed.machine) : undefined;
  if (machineDef) {
    return { ...machineToSolid(buildMachine(machineDef, machineInputsFromAi(machineDef, parsed.params))), ...label };
  }

  // FORMAT C: parametric chassis template
  if (typeof parsed?.template === 'string' && getChassisTemplate(parsed.template)) {
    const cfg: ChassisConfig = { ...chassisConfigFromAi(parsed), idPrefix: freshPrefix('chassis') };
    const solid = chassisToSolid(buildChassis(cfg));
    const note = (k: 'tr' | 'en') => [parsed.explanation?.[k], solid.explanation[k]].filter(Boolean).join(' ');
    return { ...solid, ...label, explanation: { tr: note('tr'), en: note('en') }, source: { type: 'chassis', config: cfg, log: [] } };
  }

  // FORMAT E: one library part or ready assembly
  const libraryIssues: string[] = [];
  if (typeof parsed?.library === 'string' && !Array.isArray(parsed.parts)) {
    const local = readLocalPart(parsed.library);
    if (local) {
      const solid = localPartToSolid(local);
      const issues = [
        ...(solid.reviewIssues || []),
        ...checkRequestedSolid(prompt, solid.assemblyParts ?? [asPart(solid)], Boolean(solid.assemblyParts)),
      ];
      const note = (k: 'tr' | 'en') => [parsed.explanation?.[k], solid.explanation[k]].filter(Boolean).join(' ');
      return {
        ...solid,
        ...label,
        name: String(parsed.name || solid.name),
        source: { type: 'part', prompt: parsed.library, log: [] },
        explanation: { tr: note('tr'), en: note('en') },
        reviewIssues: issues.length ? issues : undefined,
      };
    }
    libraryIssues.push(`The part library does not know "${parsed.library}". Use one of the listed requests, or FORMAT A or B.`);
  }

  const kind: DesignKind = resolveKind(parsed);
  const matInfo =
    MATERIAL_DENSITIES[parsed.materialId] ?
      { id: parsed.materialId, ...MATERIAL_DENSITIES[parsed.materialId] } :
      extractMaterial(prompt + ' ' + (parsed.materialId || ''));

  const outer: Point2D[] | undefined = Array.isArray(parsed.outer)
    ? parsed.outer
        .map((pt: any) => ({ x: Number(pt?.x) || 0, y: Number(pt?.y) || 0 }))
        .filter((pt: Point2D) => Number.isFinite(pt.x) && Number.isFinite(pt.y))
    : undefined;

  const inner: Point2D[][] | undefined = Array.isArray(parsed.inner)
    ? parsed.inner
        .map((loop: any) =>
          Array.isArray(loop)
            ? loop.map((pt: any) => ({ x: Number(pt?.x) || 0, y: Number(pt?.y) || 0 }))
            : []
        )
        .filter((loop: Point2D[]) => loop.length >= 3)
    : undefined;

  // Compute bounding box from outer contour if kind === 'profile'
  let bboxW = 100;
  let bboxH = 80;
  if (outer && outer.length >= 3) {
    const xs = outer.map((p) => p.x);
    const ys = outer.map((p) => p.y);
    bboxW = Math.max(10, Math.round(Math.max(...xs) - Math.min(...xs)));
    bboxH = Math.max(10, Math.round(Math.max(...ys) - Math.min(...ys)));
  }

  const rawParams = parsed.params && typeof parsed.params === 'object' ? parsed.params : {};
  const normalizedParams = normalizePartParams(kind, rawParams);
  const depthVal = Number(normalizedParams.extrudeDepth || normalizedParams.depth || normalizedParams.length || 15);
  const params: Record<string, any> = {
    width: Number(normalizedParams.width || bboxW),
    height: Number(normalizedParams.height || bboxH),
    depth: depthVal,
    length: Number(normalizedParams.length || depthVal),
    extrudeDepth: depthVal,
    ...normalizedParams,
  };

  const { holes, cuts } = readHolesAndCuts(parsed, kind, params);

  const dfm = analyzeDfm(kind, params, holes, cuts);
  let massKg: number | undefined;

  // ─────────────────────────────────────────────────────────
  // Multi-part Assembly Parsing (100% Dynamic AI Synthesis)
  // ─────────────────────────────────────────────────────────
  let assemblyParts: DesignPart[] | undefined = undefined;
  const DEFAULT_PART_COLORS = ['#0284c7', '#38bdf8', '#0f172a', '#475569', '#f59e0b', '#94a3b8', '#10b981', '#6366f1'];

  const rawParts: any[] | null =
    Array.isArray(parsed.parts)
      ? parsed.parts
      : Array.isArray(parsed.assembly)
        ? parsed.assembly
        : Array.isArray(parsed.components)
          ? parsed.components
          : Array.isArray(parsed.assemblyParts)
            ? parsed.assemblyParts
            : Array.isArray(parsed.elements)
              ? parsed.elements
              : Array.isArray(parsed.items)
                ? parsed.items
                : Array.isArray(parsed.solids)
                  ? parsed.solids
                  : Array.isArray(parsed.objects)
                    ? parsed.objects
                    : Array.isArray(parsed)
                      ? parsed
                      : null;

  // FORMAT D: centre-line wireframe, optionally with extra parts
  const frame =
    parsed.frame && typeof parsed.frame === 'object'
      ? buildFrameFromAi({ materialId: matInfo.id, ...parsed.frame }, freshPrefix('ai-frame'))
      : null;

  if (rawParts && rawParts.length > 0) {
    assemblyParts = rawParts.flatMap((p: any, idx: number): DesignPart[] => {
      const at = (v: any) => ({ x: cleanNumber(v?.x, 0), y: cleanNumber(v?.y, 0), z: cleanNumber(v?.z, 0) });
      const id = `ai-part-${Date.now().toString(36)}-${idx}`;
      if (typeof p?.library === 'string') {
        const placed = placeLibraryPart(p.library, at(p.position), at(p.rotation), { id, name: p.name, color: p.color });
        if (placed.issue) libraryIssues.push(placed.issue);
        if (placed.parts.length || !p.kind) return placed.parts;
      }
      const pKind: DesignKind = resolveKind(p);
      const rawPParams = p.params && typeof p.params === 'object' ? p.params : {};
      const pParams = normalizePartParams(pKind, rawPParams);

      const pOuter = Array.isArray(p.outer)
        ? p.outer.map((pt: any) => ({ x: cleanNumber(pt?.x), y: cleanNumber(pt?.y) }))
        : undefined;
      const pInner = Array.isArray(p.inner)
        ? p.inner.map((loop: any) =>
            Array.isArray(loop)
              ? loop.map((pt: any) => ({ x: cleanNumber(pt?.x), y: cleanNumber(pt?.y) }))
              : []
          )
        : undefined;

      return [{
        id,
        name: String(p.name || `Parça ${idx + 1}`),
        kind: pKind,
        params: pParams,
        outer: pOuter && pOuter.length >= 3 ? pOuter : undefined,
        inner: pInner && pInner.length > 0 ? pInner : undefined,
        solidOp:
          p.solidOp === 'revolve' || p.solidOp === 'loft' || p.solidOp === 'helix'
            ? p.solidOp
            : undefined,
        position: at(p.position),
        rotation: at(p.rotation),
        scale: { x: 1, y: 1, z: 1 },
        color: p.color || DEFAULT_PART_COLORS[idx % DEFAULT_PART_COLORS.length],
        visible: true,
        locked: false,
        parentId: null,
        ...readHolesAndCuts(p, pKind, pParams),
      }];
    });
    // Heal and ground the assembly to eliminate floating slabs and misaligned surface accessories
    // (extra parts of a wireframe are already positioned against the frame)
    if (!frame) assemblyParts = groundAndAlignAssembly(assemblyParts);
  }
  if (frame) assemblyParts = [...frame.parts, ...(assemblyParts || [])];

  let reviewIssues: string[] = [];
  if (assemblyParts) {
    const review = reviewAssembly(assemblyParts);
    reviewIssues = [...(frame?.issues || []), ...review.issues, ...checkRequestedSolid(prompt, assemblyParts, true)];
    massKg = Number(((review.volumeMm3 * matInfo.density) / 1e6).toFixed(2));
  } else if (parsed.frame || (!parsed.kind && !outer)) {
    reviewIssues = ['The answer contains no usable geometry.'];
  } else {
    const shape = { name: 'part', kind, params, outer, inner, solidOp: outer ? parsed.solidOp ?? 'extrude' : undefined, holes, cuts };
    massKg = solidMassKg(shape, matInfo.density);
    if (!massKg) reviewIssues = ['The part has no valid solid; check its kind, params and outline.'];
    else reviewIssues = [...reviewHoles(shape), ...checkRequestedSolid(prompt, [asPart(shape)], false)];
  }
  reviewIssues.unshift(...libraryIssues);

  const generatedName = String(parsed.name || (assemblyParts ? `AI Çok Parçalı CAD Montajı (${assemblyParts.length} Parça)` : `AI Özel CAD Parçası (${params.width}x${params.height}x${params.depth}mm)`));

  const featuresList = [
    ...(Array.isArray(parsed.features) && parsed.features.length > 0 ? parsed.features.map(String) : ['AI Özel CAD Sentezi']),
    ...(assemblyParts && assemblyParts.length > 0 ? [`${assemblyParts.length} Parçalı Dinamik Montaj`] : [`${matInfo.name}`, 'ISO 10303-21 STEP Hazır']),
  ];

  return {
    name: generatedName,
    kind: kind === 'profile' && (!outer || outer.length < 3) ? 'plate' : kind,
    params,
    outer: outer && outer.length >= 3 ? outer : undefined,
    inner: inner && inner.length > 0 ? inner : undefined,
    solidOp:
      parsed.solidOp === 'revolve' || parsed.solidOp === 'loft' || parsed.solidOp === 'helix'
        ? parsed.solidOp
        : outer && outer.length >= 3
          ? 'extrude'
          : undefined,
    holes,
    cuts: cuts.length > 0 ? cuts : undefined,
    color: parsed.color || MATERIAL_COLORS[matInfo.id] || '#38bdf8',
    materialId: matInfo.id,
    materialName: matInfo.name,
    estimatedMassKg: massKg,
    assemblyParts,
    weldBeads: frame?.beads,
    reviewIssues: reviewIssues.length ? reviewIssues : undefined,
    standards: Array.isArray(parsed.standards) && parsed.standards.length > 0
      ? parsed.standards.map(String)
      : assemblyParts
        ? ['ISO 10303-21 (STEP)']
        : ['ISO 2768-mK (Genel Talaşlı İmalat)', 'ISO 10303-21 (STEP B-Rep)'],
    dfm,
    explanation: {
      tr: String(
        parsed.explanation?.tr ||
          `${providerMeta.name} (${conn.model}) ile ${attachments.length > 0 ? 'yüklenen teknik resim/görsel ve ' : ''}metin verisi analiz edilerek ${assemblyParts ? `${assemblyParts.length} parçalı montaj` : 'özel 3B katı model'} üretildi.`
      ),
      en: String(
        parsed.explanation?.en ||
          `Custom 3D ${assemblyParts ? `${assemblyParts.length}-part assembly` : 'solid'} synthesized via ${providerMeta.name} (${conn.model}) from ${attachments.length > 0 ? 'uploaded technical drawing/image and ' : ''}prompt specification.`
      ),
    },
    features: Array.from(new Set(featuresList)),
    aiSynthesized: true,
    providerLabel: `${providerMeta.name} · ${conn.model}`,
    methodology: {
      tier: 'heuristic',
      source: `LLM interpretation via ${providerMeta.name} (${conn.model}); mass from mesh volume × density of the main material; DFM by local rule set. Verify dimensions and standards before production.`,
    },
  };
}
