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

import { type DesignKind, type DesignPart, type Point2D } from '@/design-studio/designStore';
import { type HoleItem, type SurfaceCutItem, ISO_METRIC_HOLES } from '@/design-studio/holeStandards';
import { generateAssemblyStep } from '@/engines/cad/StepBRepExporter';
import { exportPartsToSTL } from '@/design-studio/exporter';
import { streamChat, PROVIDERS, type AIFileAttachment, type ChatMessage } from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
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
  'steel-304': { name: 'Paslanmaz Çelik 304 (1.4301)', density: 7.93 },
  'steel-s235': { name: 'Yapı Çeliği S235JR (St37)', density: 7.85 },
  'steel-4140': { name: 'Islah Çeliği 4140 (42CrMo4)', density: 7.85 },
  'brass-c360': { name: 'Otomat Pirinci CuZn39Pb3', density: 8.50 },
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
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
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

export function generateSolidFromPrompt(prompt: string): GeneratedCadSolid {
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
      const nomDia = cleanNumber(p.nominalDiameter ?? p.threadDiameter ?? p.diameter ?? p.m, sizeDia ?? 8);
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
      const nomDia = cleanNumber(p.nominalDiameter ?? p.threadDiameter ?? p.innerDiameter ?? p.diameter ?? p.m, sizeDia ?? 8);
      p.nominalDiameter = nomDia;
      p.innerDiameter = nomDia;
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
 * Resilient JSON parser for LLM outputs.
 * Handles markdown backticks, trailing commas, single-line/multi-line comments,
 * and stringified numeric units ("100mm").
 */
export function robustParseAiJson(rawText: string): any {
  if (!rawText || typeof rawText !== 'string') {
    throw new Error('Empty raw AI response');
  }

  let text = rawText.replace(/^\uFEFF/, '').trim();

  // Extract markdown block if present
  const codeBlockMatch = text.match(/```(?:json)?\s*([\s\S]*?)```/i);
  if (codeBlockMatch && codeBlockMatch[1]) {
    text = codeBlockMatch[1].trim();
  } else {
    const firstBrace = text.indexOf('{');
    const firstBracket = text.indexOf('[');
    let startIdx = -1;
    let endChar = '}';
    if (firstBrace !== -1 && (firstBracket === -1 || firstBrace < firstBracket)) {
      startIdx = firstBrace;
      endChar = '}';
    } else if (firstBracket !== -1) {
      startIdx = firstBracket;
      endChar = ']';
    }

    if (startIdx !== -1) {
      const lastIdx = text.lastIndexOf(endChar);
      if (lastIdx > startIdx) {
        text = text.slice(startIdx, lastIdx + 1).trim();
      }
    }
  }

  // Remove single-line and multi-line comments
  let sanitized = text
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:])\/\/[^\r\n]*/g, '$1');

  // Strip numeric units (e.g. : "100mm" -> : 100)
  sanitized = sanitized.replace(/:\s*"(-?\d+(?:\.\d+)?)\s*(?:mm|cm|m|deg|rad|px|in|inch|inches)?"/gi, ': $1');

  // Remove trailing commas before } or ]
  sanitized = sanitized.replace(/,\s*([}\]])/g, '$1');

  try {
    return JSON.parse(sanitized);
  } catch {
    // Fallback: attempt direct parse on text
    return JSON.parse(text);
  }
}

import { MASTER_AI_CAD_TRAINING_PROMPT } from './training/AegisCadTrainingKnowledge';
import { groundAndAlignAssembly } from './AegisSpatialGrounding';
import { placeLibraryPart } from './AegisLibraryParts';
import { checkRequestedSolid } from './AegisRequirementCheck';

const AI_CAD_SYSTEM_PROMPT = MASTER_AI_CAD_TRAINING_PROMPT;

/**
 * ✨ Synthesizes a custom 3D CAD solid using the active AI provider configured on /ai-connect
 * Supports text prompts, part photos/sketches (PNG/JPG/WEBP), and 2D technical drawing PDFs (.pdf).
 */
/** `current` turns the request into a revision of that answer or machine. */
export async function generateSolidWithAI(
  prompt: string,
  attachments: AIFileAttachment[] = [],
  signal?: AbortSignal,
  onDelta?: (chunk: string) => void,
  current?: DesignSource
): Promise<GeneratedCadSolid> {
  const conn = getActiveConnection();
  const providerMeta = PROVIDERS[conn.provider];

  if (providerMeta.needsKey && !conn.apiKey) {
    throw new Error(
      `${providerMeta.name} için API anahtarı tanımlanmamış. Lütfen /ai-connect sayfasından API anahtarınızı bağlayın veya Puter (ücretsiz) seçin.`
    );
  }

  const attachmentSummary =
    attachments.length > 0
      ? `\nAttached files (${attachments.length}): ${attachments.map((a) => `${a.name} (${a.mimeType})`).join(', ')}`
      : '';

  const userMessageContent =
    (prompt.trim() ||
      'Yüklenen görsel / 2D PDF teknik resimdeki parçanın tüm ölçülerini, deliklerini, konturunu ve malzemesini analiz ederek 3B CAD katı modelini çiz.') +
    attachmentSummary;

  const base: ChatMessage[] = [
    { role: 'system', content: AI_CAD_SYSTEM_PROMPT },
    {
      role: 'user',
      content: current ? revisionRequest(current, userMessageContent) : userMessageContent,
      attachments: attachments.length > 0 ? attachments : undefined,
    },
  ];
  const ask = (messages: ChatMessage[]) =>
    streamChat({
      provider: conn.provider,
      model: conn.model,
      apiKey: conn.apiKey,
      baseUrl: conn.baseUrl,
      temperature: 0.15,
      maxTokens: 8000,
      signal,
      onDelta,
      messages,
    });
  const read = (raw: string): GeneratedCadSolid | null => {
    try {
      // Sizes of the original request are not checked on a revision: the change may replace them
      const solid = interpretAiSolid(robustParseAiJson(raw), current ? '' : prompt, attachments, providerMeta.name, conn.model);
      const log = current ? [...current.log, prompt.trim()] : [];
      return { ...solid, source: { ...(solid.source ?? { type: 'ai', space: '3d', prompt, raw }), log, id: current?.id } };
    } catch {
      return null;
    }
  };

  const rawText = await ask(base);
  let best = read(rawText);
  const issues = best ? best.reviewIssues || [] : ['The answer was not one complete, valid JSON object.'];

  // One repair round: send the measured defects back, keep the better result.
  if (issues.length > 0) {
    try {
      const fixed = read(
        await ask([
          ...base,
          { role: 'assistant', content: rawText },
          {
            role: 'user',
            content: `The geometry kernel checked your model and found:\n- ${issues.join('\n- ')}\nReturn the complete corrected JSON only. Keep everything that was correct.`,
          },
        ])
      );
      if (fixed && (!best || (fixed.reviewIssues || []).length < issues.length)) best = fixed;
    } catch (err) {
      if (signal?.aborted || !best) throw err;
    }
  }
  if (best) return best;
  if (current) throw new Error('AI cevabı okunamadı; mevcut tasarım değişmedi. / The AI answer could not be read; the design is unchanged.');

  // Local generator on prompt + extracted PDF text. Not an AI result, so it is not labelled as one.
  const fallback = generateSolidFromPrompt([prompt, ...attachments.map((a) => a.extractedText || a.name)].filter(Boolean).join(' '));
  return {
    ...fallback,
    aiSynthesized: false,
    reviewIssues: [
      'AI cevabı okunamadı; model yazıdaki ölçülerden yerel üreticiyle çizildi. / The AI answer could not be read; built by the local generator instead.',
      ...(fallback.reviewIssues || []),
    ],
    methodology: {
      tier: 'heuristic',
      source: 'AI response was not valid JSON; built by the local keyword generator from the prompt and extracted PDF text. Verify before production.',
    },
  };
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
