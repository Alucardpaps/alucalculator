/**
 * MEP Studio ← 2D architecture project.
 *
 * Reads a building generated in 2D CAD (archPlan BuildingProgram, deterministic) and fills
 * the MEP BuildingSpec inputs from it: storeys above ground, storey height, typical floor
 * gross area and plan proportion, the shaft area of the typical floor and the building use.
 * Inputs only; every result still comes from the MEP solvers.
 *
 * Tier: Heuristic (documented mapping). The typology → use mapping is an assumption and is
 * reported back with every other value taken over.
 */
import type { BuildingModel, BuildingProgram } from '@/engines/cad/archPlan';
import { buildingOf, programHash } from '@/engines/diagram/project/link';
import { SPEC_LIMITS } from './engine';
import type { BuildingSpec, BuildingUse } from './engine/types';

export interface ArchProjectInput {
  prefix: string;
  title: string;
  program: BuildingProgram;
}

export interface ProjectSpecResult {
  spec: BuildingSpec;
  /** what was taken from the project, one line each */
  taken: { tr: string; en: string }[];
  /** inputs that hit an MEP range limit */
  limited: string[];
  link: { prefix: string; title: string; hash: string };
}

const USE_OF: Record<string, { use: BuildingUse; tr: string; en: string }> = {
  residential: { use: 'residential', tr: 'konut', en: 'residential' },
  mixed: { use: 'residential', tr: 'karma yapı → konut (üst katlar)', en: 'mixed use → residential (upper floors)' },
  mall: { use: 'retail', tr: 'AVM → mağaza', en: 'mall → retail' },
  school: { use: 'office', tr: 'okul → ofis yükleri (derslik yoğunluğu ayrıca girilmeli)', en: 'school → office loads (classroom density to be set)' },
  hospital: { use: 'hotel', tr: 'hastane → otel yükleri (7/24 kullanım; tıbbi gazlar kapsam dışı)', en: 'hospital → hotel loads (24 h use; medical gases out of scope)' },
};

const rectArea = (r: { x0: number; y0: number; x1: number; y1: number }) => Math.abs(r.x1 - r.x0) * Math.abs(r.y1 - r.y0);

/** The above-ground level that serves the most floors (the typical floor). */
function typicalLevel(bm: BuildingModel) {
  const above = bm.levels.filter((l) => l.floors.some((f) => f >= 0));
  return [...above].sort((a, b) => b.floors.filter((f) => f >= 0).length - a.floors.filter((f) => f >= 0).length)[0] ?? bm.levels[0];
}

export function specFromArchProject(ref: ArchProjectInput, base: BuildingSpec): ProjectSpecResult {
  const bm = buildingOf(ref.program);
  const level = typicalLevel(bm);
  const m = level.model;
  const limited: string[] = [];
  const clamp = (key: keyof BuildingSpec, v: number) => {
    const lim = SPEC_LIMITS[key];
    if (!lim) return v;
    const out = Math.min(lim[1], Math.max(lim[0], v));
    if (Math.abs(out - v) > 1e-9) limited.push(`${String(key)} ${Math.round(v * 100) / 100} → ${out}`);
    return out;
  };
  const footprint = m.site?.footprint?.length ? m.site.footprint.reduce((s, r) => s + rectArea(r), 0) : rectArea(m.building);
  const w = Math.abs(m.building.x1 - m.building.x0);
  const d = Math.abs(m.building.y1 - m.building.y0);
  const shafts = m.shafts.reduce((s, q) => s + rectArea(q.rect), 0) / 1e6;
  const use = USE_OF[ref.program.typology] ?? USE_OF.residential;

  const floorHeight = clamp('floorHeight_m', bm.storeyMm / 1000);
  const slab = Math.min(base.slabThickness_m, floorHeight - 2.4);
  const spec: BuildingSpec = {
    ...base,
    name: ref.title,
    use: use.use,
    floors: Math.round(clamp('floors', bm.floorsAbove)),
    floorArea_m2: Math.round(clamp('floorArea_m2', footprint / 1e6)),
    planAspect: Math.round(clamp('planAspect', Math.max(w, d) / Math.max(1, Math.min(w, d))) * 100) / 100,
    floorHeight_m: floorHeight,
    slabThickness_m: clamp('slabThickness_m', slab),
    // Ceiling void for ducts: 0.6 m from 3.5 m storeys up, 0.3 m (no suspended ceiling) below
    clearHeight_m: clamp('clearHeight_m', Math.min(base.clearHeight_m, floorHeight - slab - (floorHeight >= 3.5 ? 0.6 : 0.3))),
    shaftArea_m2: shafts > 0 ? Math.round(clamp('shaftArea_m2', shafts) * 10) / 10 : base.shaftArea_m2,
    occupancyDensity_m2PerPerson: null,
    hazardClass: null,
  };
  const taken = [
    { tr: `Kullanım: ${use.tr}`, en: `Use: ${use.en}` },
    { tr: `Kat: ${spec.floors} (zemin üstü)`, en: `Storeys: ${spec.floors} (above ground)` },
    { tr: `Kat yüksekliği: ${spec.floorHeight_m} m`, en: `Floor to floor: ${spec.floorHeight_m} m` },
    { tr: `Tip kat brüt alanı: ${spec.floorArea_m2} m² (${level.title.tr})`, en: `Typical floor gross area: ${spec.floorArea_m2} m² (${level.title.en})` },
    { tr: `Plan oranı: ${spec.planAspect}`, en: `Plan proportion: ${spec.planAspect}` },
    shafts > 0
      ? { tr: `Tesisat şaftı: ${spec.shaftArea_m2} m² (${m.shafts.length} şaft)`, en: `Services shaft: ${spec.shaftArea_m2} m² (${m.shafts.length} shafts)` }
      : { tr: 'Projede şaft yok; şaft alanı değişmedi', en: 'No shaft in the project; shaft area unchanged' },
  ];
  return { spec, taken, limited, link: { prefix: ref.prefix, title: ref.title, hash: programHash(ref.program) } };
}
