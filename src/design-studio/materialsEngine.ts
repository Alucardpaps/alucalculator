'use client';

import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { DENSITY_CATALOG, DENSITY_CITATION } from '@/materials/densityCatalog';
import { getCanonicalById } from '@/materials/canonical';
import { resolvePartMaterial } from './partMaterial';

export interface EngineeringMaterial {
  id: string;
  name: string;
  nameTr: string;
  category: 'aluminum' | 'steel' | 'titanium' | 'copper-brass' | 'polymer' | 'composite';
  density: number; // g/cm^3
  yieldStrength: number; // MPa
  ultimateStrength: number; // MPa
  elasticModulus: number; // GPa
  poissonRatio: number;
  thermalConductivity: number; // W/(m·K)
  thermalExpansion: number; // µm/(m·K)
  color: string;
  metalness: number;
  roughness: number;
  description: string;
}

const RAW_ENGINEERING_MATERIALS: EngineeringMaterial[] = [
  {
    id: 'al-6061-t6',
    name: 'Aluminum 6061-T6',
    nameTr: 'Alüminyum 6061-T6 (Genel İmalat)',
    category: 'aluminum',
    density: 2.70,
    yieldStrength: 276,
    ultimateStrength: 310,
    elasticModulus: 68.9,
    poissonRatio: 0.33,
    thermalConductivity: 167,
    thermalExpansion: 23.2,
    color: '#cbd5e1',
    metalness: 0.85,
    roughness: 0.25,
    description: 'Yüksek işlenebilirlik, iyi korozyon direnci ve kaynaklanabilirlik sunan standart havacılık ve makine alüminyumu.',
  },
  {
    id: 'al-7075-t6',
    name: 'Aluminum 7075-T6 (Aerospace)',
    nameTr: 'Alüminyum 7075-T6 (Havacılık & Savunma)',
    category: 'aluminum',
    density: 2.81,
    yieldStrength: 503,
    ultimateStrength: 572,
    elasticModulus: 71.7,
    poissonRatio: 0.33,
    thermalConductivity: 130,
    thermalExpansion: 23.4,
    color: '#94a3b8',
    metalness: 0.9,
    roughness: 0.2,
    description: 'Çelik dayanımına yakın ultra yüksek mukavemetli çinko alaşımlı havacılık alüminyumu.',
  },
  {
    id: 'steel-304',
    name: 'Stainless Steel 304 (1.4301)',
    nameTr: 'Paslanmaz Çelik 304 (Gıda & Kimya)',
    category: 'steel',
    density: DENSITY_CATALOG['steel-304'].density,
    yieldStrength: 215,
    ultimateStrength: 505,
    elasticModulus: 193,
    poissonRatio: 0.29,
    thermalConductivity: 16.2,
    thermalExpansion: 17.2,
    color: '#e2e8f0',
    metalness: 0.95,
    roughness: 0.15,
    description: 'Mükemmel korozyon ve asit direnci, medikal, gıda ve kimya sanayi standardı ostenitik paslanmaz çelik.',
  },
  {
    id: 'steel-s235',
    name: 'Structural Steel S235JR',
    nameTr: 'Yapı Çeliği S235JR (St37)',
    category: 'steel',
    density: 7.85,
    yieldStrength: 235,
    ultimateStrength: 360,
    elasticModulus: 210,
    poissonRatio: 0.30,
    thermalConductivity: 45,
    thermalExpansion: 12.0,
    color: '#64748b',
    metalness: 0.75,
    roughness: 0.45,
    description: 'Genel konstrüksiyon, şasi ve kaynaklı imalatlarda en yaygın kullanılan karbon çeliği.',
  },
  {
    id: 'steel-4140',
    name: 'Alloy Steel 4140 (42CrMo4)',
    nameTr: 'Islah Çeliği 4140 (42CrMo4 - Mil & Dişli)',
    category: 'steel',
    density: 7.85,
    yieldStrength: 655,
    ultimateStrength: 850,
    elasticModulus: 205,
    poissonRatio: 0.29,
    thermalConductivity: 42.6,
    thermalExpansion: 12.3,
    color: '#475569',
    metalness: 0.88,
    roughness: 0.3,
    description: 'Yüksek yorulma ömrü ve tokluk gerektiren miller, dişliler, akslar ve yüksek torklu tahrik elemanları.',
  },
  {
    id: 'brass-c360',
    name: 'Brass CuZn39Pb3 (C36000)',
    nameTr: 'Otomat Pirinci CuZn39Pb3 (Burç & Vana)',
    category: 'copper-brass',
    density: DENSITY_CATALOG['brass-c360'].density,
    yieldStrength: 310,
    ultimateStrength: 450,
    elasticModulus: 105,
    poissonRatio: 0.34,
    thermalConductivity: 115,
    thermalExpansion: 20.5,
    color: '#fbbf24',
    metalness: 0.8,
    roughness: 0.25,
    description: '%100 işlenebilirlik referansı, sürtünmesiz kaymalı yataklar, burçlar, fittings ve dekoratif parçalar.',
  },
  {
    id: 'ti-6al-4v',
    name: 'Titanium Grade 5 (Ti-6Al-4V)',
    nameTr: 'Titanyum Grade 5 (Havacılık & Biyomedikal)',
    category: 'titanium',
    density: 4.43,
    yieldStrength: 880,
    ultimateStrength: 950,
    elasticModulus: 113.8,
    poissonRatio: 0.34,
    thermalConductivity: 6.7,
    thermalExpansion: 8.6,
    color: '#a1a1aa',
    metalness: 0.7,
    roughness: 0.3,
    description: 'Ultra hafiflik ve ekstrem mukavemet oranı, biyouyumlu medikal implantlar ve jet motoru bileşenleri.',
  },
  {
    id: 'pom-delrin',
    name: 'Polyacetal POM-C (Delrin)',
    nameTr: 'Kestamid / Delrin (POM-C Mühendislik Plastiği)',
    category: 'polymer',
    density: 1.41,
    yieldStrength: 65,
    ultimateStrength: 70,
    elasticModulus: 2.8,
    poissonRatio: 0.35,
    thermalConductivity: 0.31,
    thermalExpansion: 110,
    color: '#f8fafc',
    metalness: 0.05,
    roughness: 0.5,
    description: 'Sürtünmesiz hassas dişliler, makaralar, yatak burçları ve elektriksel yalıtım parçaları.',
  },
  {
    id: 'carbon-fiber',
    name: 'Carbon Fiber CFRP',
    nameTr: 'Karbon Fiber Kompozit (CFRP)',
    category: 'composite',
    density: 1.55,
    yieldStrength: 800,
    ultimateStrength: 1500,
    elasticModulus: 150,
    poissonRatio: 0.28,
    thermalConductivity: 5.0,
    thermalExpansion: 1.5,
    color: '#18181b',
    metalness: 0.3,
    roughness: 0.4,
    description: 'Motorsporları ve havacılık için maksimum rijitlik ve minimum ağırlık sağlayan örgü karbon lif kompoziti.',
  },
  {
    id: 'pla-3dprint',
    name: 'PLA / PETG (3D Print)',
    nameTr: 'PLA / PETG (Katmanlı Üretim & Prototip)',
    category: 'polymer',
    density: 1.24,
    yieldStrength: 45,
    ultimateStrength: 50,
    elasticModulus: 3.5,
    poissonRatio: 0.36,
    thermalConductivity: 0.13,
    thermalExpansion: 68,
    color: '#38bdf8',
    metalness: 0.1,
    roughness: 0.6,
    description: 'Hızlı prototipleme, fonksiyonel test aparatları ve 3D yazıcı üretimleri için termoplastik.',
  },
];

export const ENGINEERING_MATERIALS: EngineeringMaterial[] = RAW_ENGINEERING_MATERIALS.map((m) => {
  const c = getCanonicalById(m.id);
  if (!c) return m;
  return {
    ...m,
    density: c.density,
    yieldStrength: c.Sy_typical,
    ultimateStrength: c.Su_typical,
    elasticModulus: c.E,
    poissonRatio: c.nu,
  };
});

/** Densities (g/cm³) of grades the part editor offers but the table above does not hold. */
const EXTRA_DENSITIES: Record<string, number> = { 'steel-s355': 7.85, 'steel-c45': 7.85, 'ss-316l': 8.0, 'sandwich-panel': 0.2 };

export interface MassProperties {
  metadata?: EngineMetadata;
  volumeMm3: number;
  volumeCm3: number;
  massGrams: number;
  massKg: number;
  surfaceAreaMm2: number;
  surfaceAreaCm2: number;
  centerOfGravity: { x: number; y: number; z: number };
  boundingBox: {
    width: number;
    height: number;
    depth: number;
  };
  /** True when some mesh parts are left out (no volume) or have no material (volume only). */
  partial?: boolean;
  missingVolume?: string[];
  missingMaterial?: string[];
  momentOfInertia: {
    ixx: number;
    iyy: number;
    izz: number;
  };
}

/** Shoelace area of a closed outline and the x of its centroid. */
function outlineArea(pts: { x: number; y: number }[]): { A: number; x: number } {
  let [A, Sx] = [0, 0];
  pts.forEach((p, i) => {
    const q = pts[(i + 1) % pts.length];
    const k = p.x * q.y - q.x * p.y;
    A += k / 2;
    Sx += ((p.x + q.x) * k) / 6;
  });
  return { A: Math.abs(A), x: A ? Sx / A : 0 };
}

/**
 * Calculates physical mass properties (Volume, Mass, Area, CoG, Inertia) of a set of 3D parts.
 */
export function calculateAssemblyMassProperties(
  parts: Array<{
    params: Record<string, number>;
    position: { x: number; y: number; z: number };
    materialId?: string;
    name?: string;
    kind?: string;
    scale?: { x: number; y: number; z: number };
    /** Real solid volume (mm³) of mesh parts; null = mesh whose volume is not known (yet). */
    volumeMm3?: number | null;
    outer?: { x: number; y: number }[];
    inner?: { x: number; y: number }[][];
    solidOp?: string;
  }>,
  defaultMaterialId = 'al-6061-t6'
): MassProperties {
  // Catalogue entry first, then grade from name / materialId / kind — steel and cast-iron
  // ids missing from ENGINEERING_MATERIALS used to silently fall back to aluminium density.
  const densityOf = (part: { materialId?: string; name?: string; kind?: string }): number => {
    const cat = ENGINEERING_MATERIALS.find((m) => m.id === (part.materialId || (part.name || part.kind ? '' : defaultMaterialId)));
    if (cat) return cat.density;
    const extra = part.materialId ? EXTRA_DENSITIES[part.materialId] : undefined;
    return extra ?? resolvePartMaterial(part).density;
  };

  let totalVolMm3 = 0;
  let totalMassG = 0;
  let totalAreaMm2 = 0;

  let weightedX = 0;
  let weightedY = 0;
  let weightedZ = 0;

  let minX = Infinity, maxX = -Infinity;
  let minY = Infinity, maxY = -Infinity;
  let minZ = Infinity, maxZ = -Infinity;

  const missingVolume: string[] = [];
  const missingMaterial: string[] = [];

  parts.forEach((part) => {
    const p = part.params || {};
    const sx = part.scale?.x ?? 1;
    const sy = part.scale?.y ?? 1;
    const sz = part.scale?.z ?? 1;

    // Meshes (imported / AI feature parts) carry their real solid volume; a mesh part with
    // no known volume or no assigned material is left out and the total is marked partial.
    if (part.volumeMm3 !== undefined) {
      if (part.volumeMm3 === null || !(part.volumeMm3 > 0)) {
        missingVolume.push(part.name || part.kind || '?');
        return;
      }
      const vol = part.volumeMm3 * sx * sy * sz;
      totalVolMm3 += vol;
      // Imported meshes have no implied material; measured parametric solids (gears, pulleys)
      // fall back to the same grade resolution as the primitive estimate below.
      if (!part.materialId && (!part.kind || part.kind === 'imported-model')) {
        missingMaterial.push(part.name || part.kind || '?');
        return;
      }
      const massG = (vol / 1000) * densityOf(part);
      totalMassG += massG;
      weightedX += part.position.x * massG;
      weightedY += part.position.y * massG;
      weightedZ += part.position.z * massG;
      return;
    }

    // Approximate part dimensions in mm
    const w = (p.width || p.length || 40) * sx;
    const h = (p.height || 40) * sy;
    const d = (p.depth || (p.radius ? p.radius * 2 : 20)) * sz;

    // Bounding limits
    const px = part.position.x;
    const py = part.position.y;
    const pz = part.position.z;

    minX = Math.min(minX, px - w / 2);
    maxX = Math.max(maxX, px + w / 2);
    minY = Math.min(minY, py - h / 2);
    maxY = Math.max(maxY, py + h / 2);
    minZ = Math.min(minZ, pz - d / 2);
    maxZ = Math.max(maxZ, pz + d / 2);

    // Approximate Volume & Surface Area
    let vol = w * h * d;
    let area = 2 * (w * h + w * d + h * d);

    if (p.sectionAreaMm2 && (p.length || p.extrudeDepth)) {
      const len = (p.length || p.extrudeDepth) * sy;
      vol = p.sectionAreaMm2 * len * sx * sz;
      const peri = 2 * (p.width || 40) + 2 * (p.height || 40);
      area = p.sectionAreaMm2 * 2 + peri * len;
    } else if (p.massPerM && (p.length || p.extrudeDepth)) {
      const lenM = ((p.length || p.extrudeDepth) * sy) / 1000;
      vol = (p.massPerM * lenM * 1000) / Math.max(0.1, densityOf(part)) * 1000;
    } else if (part.outer && part.outer.length > 2 && (part.solidOp === 'extrude' || part.solidOp === 'revolve')) {
      // Profile: section minus holes, times length (extrude) or centroid path (revolve, Pappus)
      const o = outlineArea(part.outer);
      const holes = (part.inner ?? []).reduce((sum, q) => sum + outlineArea(q).A, 0);
      const path = part.solidOp === 'extrude' ? p.extrudeDepth || p.length || p.depth || 0 : 2 * Math.PI * Math.abs(o.x);
      if (path > 0) vol = (o.A - (part.solidOp === 'extrude' ? holes : 0)) * path * sx * sy * sz;
    } else if (p.diameter && p.length && !p.width) {
      vol = (Math.PI / 4) * (p.diameter ** 2 - (p.innerDiameter ?? 0) ** 2) * p.length * sx * sy * sz;
      area = Math.PI * p.diameter * p.length;
    } else if (p.radius && !p.width) {
      // Cylinder / Tube approx
      const r = (p.radius || 20) * sx;
      const len = (p.length || 50) * sy;
      vol = Math.PI * r * r * len;
      area = 2 * Math.PI * r * len + 2 * Math.PI * r * r;
    }

    const volCm3 = vol / 1000; // 1 cm^3 = 1000 mm^3
    const massG = volCm3 * densityOf(part);

    totalVolMm3 += vol;
    totalMassG += massG;
    totalAreaMm2 += area;

    weightedX += px * massG;
    weightedY += py * massG;
    weightedZ += pz * massG;
  });

  const cogX = totalMassG > 0 ? weightedX / totalMassG : 0;
  const cogY = totalMassG > 0 ? weightedY / totalMassG : 0;
  const cogZ = totalMassG > 0 ? weightedZ / totalMassG : 0;

  const width = maxX > minX ? maxX - minX : 0;
  const height = maxY > minY ? maxY - minY : 0;
  const depth = maxZ > minZ ? maxZ - minZ : 0;

  // Moment of Inertia approximations (kg·mm^2)
  const mKg = totalMassG / 1000;
  const ixx = (1 / 12) * mKg * (height * height + depth * depth);
  const iyy = (1 / 12) * mKg * (width * width + depth * depth);
  const izz = (1 / 12) * mKg * (width * width + height * height);

  return {
    metadata: buildEngineMetadata({
      moduleName: 'assembly-mass', engineVersion: '2', tier: 'Heuristic',
      standardReference: DENSITY_CITATION,
      methodologyCitation: 'Mass = volume × nominal density; primitive volume, surface and inertia estimates remain heuristic.',
      assumptions: ['Nominal room-temperature densities; brass-c360 is the legacy id for CW614N, not UNS C36000.'],
      input: { parts, defaultMaterialId }, result: { totalVolMm3, totalMassG },
      warnings: [...missingVolume, ...missingMaterial],
    }),
    volumeMm3: Math.round(totalVolMm3),
    volumeCm3: Number((totalVolMm3 / 1000).toFixed(2)),
    massGrams: Number(totalMassG.toFixed(1)),
    massKg: Number((totalMassG / 1000).toFixed(3)),
    surfaceAreaMm2: Math.round(totalAreaMm2),
    surfaceAreaCm2: Number((totalAreaMm2 / 100).toFixed(2)),
    centerOfGravity: {
      x: Number(cogX.toFixed(2)),
      y: Number(cogY.toFixed(2)),
      z: Number(cogZ.toFixed(2)),
    },
    boundingBox: {
      width: Number(width.toFixed(1)),
      height: Number(height.toFixed(1)),
      depth: Number(depth.toFixed(1)),
    },
    partial: missingVolume.length > 0 || missingMaterial.length > 0,
    missingVolume,
    missingMaterial,
    momentOfInertia: {
      ixx: Number(ixx.toFixed(2)),
      iyy: Number(iyy.toFixed(2)),
      izz: Number(izz.toFixed(2)),
    },
  };
}
