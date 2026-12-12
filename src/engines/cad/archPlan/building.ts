/**
 * AluCAD — whole-building model: levels (basement / ground / typical …) generated from one
 * programme with a shared structural grid, opening type codes and pre-drawing checks.
 *
 * The sections, elevations, roof plan and schedules (sheets.ts) are all derived from this
 * model, so every sheet shows the same building (Heuristic tier — see rules.ts).
 */

import { computeDeterministicHash } from '@/lib/calculations/engineTrace';
import type { BuildingProgram } from './brief';
import { runChecks } from './checks';
import { generateBarPlan, barLevels, barModules, type BarTypology } from './layoutBar';
import { generateFloorPlan } from './layout';
import { composeLevel, planWings } from './layoutWings';
import { LEVEL_NAMES, type LevelKind, type PlanCheck, type PlanModel, type PlanOpening, type Structure } from './model';
import { ARCH_SOURCES_EXT, OPENING_HEIGHTS, STRUCT } from './rules';
import { structuralGrid } from './structure';
import { placeOnSite, siteChecks, type SiteResult } from './site';
import { fitResidentialToSite } from './siteFit';

export interface BuildingLevel {
  key: string;
  level: LevelKind;
  /** floor indices this plan serves (0 = ground, −1 = first basement) */
  floors: number[];
  model: PlanModel;
  title: { tr: string; en: string };
}

export interface OpeningType {
  code: string;
  kind: PlanOpening['kind'];
  widthMm: number;
  heightMm: number;
  sillMm: number;
  count: number;
  note: { tr: string; en: string };
}

export interface BuildingModel {
  program: BuildingProgram;
  levels: BuildingLevel[];
  structure: Structure;
  storeyMm: number;
  /** level (mm) of the finished floor of each floor index */
  floorLevel(floor: number): number;
  /** number of floors above ground (incl. ground) */
  floorsAbove: number;
  /** yapı yüksekliği: ground to top of the highest storey slab (m) */
  heightM: number;
  openingTypes: OpeningType[];
  checks: PlanCheck[];
  /** placement on the site, TAKS / KAKS (site.ts) */
  site: SiteResult;
  assumptions: { tr: string; en: string }[];
  warnings: { tr: string; en: string }[];
  standards: string[];
  metadata: { methodologyType: 'heuristic'; standardReference: string; methodologyCitation: string; calculationHash: string };
}

const isBar = (p: BuildingProgram): p is BuildingProgram & { typology: BarTypology } => p.typology === 'school' || p.typology === 'hospital' || p.typology === 'mall';

function levelPlan(p: BuildingProgram): Array<{ level: LevelKind; floors: number[] }> {
  if (isBar(p)) return barLevels(p, p.typology);
  const out: Array<{ level: LevelKind; floors: number[] }> = [];
  for (let b = p.basements; b >= 1; b--) out.push({ level: 'basement', floors: [-b] });
  const F = p.floors;
  if (p.typology === 'mixed') {
    const cf = Math.min(F, Math.max(1, p.mixed.commercialFloors));
    out.push({ level: 'commercial', floors: Array.from({ length: cf }, (_, i) => i) });
    if (F > cf) out.push({ level: 'typical', floors: Array.from({ length: F - cf }, (_, i) => cf + i) });
  } else {
    out.push({ level: 'ground', floors: [0] });
    if (F > 1) out.push({ level: 'typical', floors: Array.from({ length: F - 1 }, (_, i) => i + 1) });
  }
  return out;
}

export function floorName(f: number, tr: boolean): string {
  if (f < 0) return tr ? `${-f}. bodrum` : `basement ${-f}`;
  if (f === 0) return tr ? 'zemin' : 'ground';
  return tr ? `${f}. kat` : `floor ${f}`;
}

export function levelTitle(level: LevelKind, floors: number[]): { tr: string; en: string } {
  const base = LEVEL_NAMES[level];
  const list = (tr: boolean) => (floors.length === 1 ? floorName(floors[0], tr) : `${floorName(floors[0], tr)} – ${floorName(floors[floors.length - 1], tr)}`);
  return { tr: `${base.tr} PLANI (${list(true).toUpperCase()})`, en: `${base.en} PLAN (${list(false).toUpperCase()})` };
}

/** Assigns type codes to every opening of every level and builds the opening schedule. */
function assignCodes(levels: BuildingLevel[], p: BuildingProgram): OpeningType[] {
  const prefix: Record<PlanOpening['kind'], string> = { door: 'K', entrance: 'GK', fireDoor: 'YK', balconyDoor: 'BK', liftDoor: 'AK', window: 'P', opening: '' };
  const groups = new Map<string, { kind: PlanOpening['kind']; w: number; count: number }>();
  const keyOf = (o: PlanOpening) => `${o.kind}:${Math.round((o.to - o.from) / 50) * 50}`;
  for (const l of levels) for (const o of l.model.openings) {
    if (o.kind === 'opening') continue;
    const k = keyOf(o);
    const g = groups.get(k) ?? { kind: o.kind, w: Math.round((o.to - o.from) / 50) * 50, count: 0 };
    g.count += l.floors.length;
    groups.set(k, g);
  }
  const codes = new Map<string, string>();
  const out: OpeningType[] = [];
  const byPrefix = new Map<string, Array<[string, { kind: PlanOpening['kind']; w: number; count: number }]>>();
  for (const [k, g] of groups) {
    const pf = prefix[g.kind];
    if (!byPrefix.has(pf)) byPrefix.set(pf, []);
    byPrefix.get(pf)!.push([k, g]);
  }
  const servesMany = p.floors + p.basements > 4 || p.basements > 0;
  for (const [pf, list] of [...byPrefix.entries()].sort()) {
    list.sort((a, b) => a[1].w - b[1].w);
    list.forEach(([k, g], i) => {
      const code = `${pf}${i + 1}`;
      codes.set(k, code);
      const isWin = g.kind === 'window';
      const h = isWin ? (OPENING_HEIGHTS.windowHeadM - OPENING_HEIGHTS.windowSillM) * 1000 : g.kind === 'entrance' ? 2400 : OPENING_HEIGHTS.doorM * 1000;
      const note = g.kind === 'fireDoor'
        ? { tr: `Duman sızdırmaz, ${servesMany ? 90 : 60} dk yangına dayanıklı, kendiliğinden kapanan (BYKHY Md. 47(3))`, en: `Smoke-tight, ${servesMany ? 90 : 60} min fire-resisting, self-closing (BYKHY Art. 47(3))` }
        : g.kind === 'entrance' ? { tr: 'Dış / giriş kapısı, temiz geçiş ≥ 100 cm', en: 'External / entrance door, clear width ≥ 1000 mm' }
          : g.kind === 'liftDoor' ? { tr: 'Asansör kat kapısı, teleskopik', en: 'Lift landing door, telescopic' }
            : g.kind === 'balconyDoor' ? { tr: 'Balkon kapısı, ısı yalıtımlı doğrama', en: 'Balcony door, insulated frame' }
              : isWin ? { tr: 'Isıcam doğrama, parapet 90 cm', en: 'Double-glazed window, sill 900 mm' }
                : { tr: 'İç kapı', en: 'Internal door' };
      out.push({ code, kind: g.kind, widthMm: g.w, heightMm: h, sillMm: isWin ? OPENING_HEIGHTS.windowSillM * 1000 : 0, count: g.count, note });
    });
  }
  for (const l of levels) for (const o of l.model.openings) if (o.kind !== 'opening') o.code = codes.get(keyOf(o));
  return out;
}

/** Generates every level of the building, the shared structure, opening codes and checks. */
export function generateBuilding(program: BuildingProgram): BuildingModel {
  // flat blocks follow the parcel (bar typologies fit inside planWings)
  const fit = isBar(program) ? { program, notes: [] } : fitResidentialToSite(program);
  const p = { ...fit.program };
  const wings = isBar(p) ? planWings(p, p.typology) : null;
  if (wings) p.floors = wings.floors;
  const plan = levelPlan(p);
  const make = (level: LevelKind, structure?: Structure) =>
    wings ? composeLevel(p, wings, level, structure) : generateFloorPlan(p, { level, structure });
  // structure from the most repeated upper level (continuous columns over the height)
  const pref: LevelKind[] = ['typical', 'ward', 'surgery', 'commercial', 'ground'];
  const refLevel = pref.find((k) => plan.some((l) => l.level === k)) ?? 'ground';
  const structure = structuralGrid(make(refLevel));
  const levels: BuildingLevel[] = plan.map((l, i) => ({
    key: `${l.level}-${i}`,
    level: l.level,
    floors: l.floors,
    model: make(l.level, structure),
    title: levelTitle(l.level, l.floors),
  }));
  const storeyMm = Math.round(p.storeyHeightM * 1000);
  const floorsAbove = p.floors;
  const heightM = +(Math.max(0, p.floors - 1) * p.storeyHeightM).toFixed(2);
  const openingTypes = assignCodes(levels, p);
  const typical = levels.find((l) => l.level === refLevel)!.model;
  const assumptions = [...fit.notes, ...typical.assumptions];
  for (const l of levels) for (const a of l.model.assumptions) if (!assumptions.some((x) => x.tr === a.tr)) assumptions.push(a);
  assumptions.push(
    { tr: `Taşıyıcı sistem: betonarme çerçeve + perde çekirdek; aks aralığı ≤ ${STRUCT.maxSpanM} m, kolon ${STRUCT.columnM[0] * 100}×${STRUCT.columnM[1] * 100} cm (ön boyut, statik hesap değildir).`, en: `Structure: RC frame + shear-wall cores; spans ≤ ${STRUCT.maxSpanM} m, columns ${STRUCT.columnM[0] * 1000}×${STRUCT.columnM[1] * 1000} mm (preliminary, not a structural design).` },
    p.sprinklers
      ? { tr: 'Otomatik sprinkler sistemi var kabul edildi (hastane / AVM: BYKHY Md. 96); kaçış uzaklıkları Ek-5/B sprinklerli sütunundan.', en: 'Automatic sprinklers assumed (hospital / mall: BYKHY Art. 96); travel limits from the sprinklered column of Ek-5/B.' }
      : { tr: 'Sprinkler yok kabul edildi; kaçış uzaklıkları Ek-5/B sprinklersiz sütunundan.', en: 'No sprinklers assumed; travel limits from the unsprinklered column of Ek-5/B.' },
    { tr: `Döşeme ${STRUCT.slabM * 100} cm, parapet ${STRUCT.parapetM} m; yapı yüksekliği ≈ ${heightM.toFixed(2)} m (zeminden son kat döşemesine).`, en: `Slab ${STRUCT.slabM * 1000} mm, parapet ${STRUCT.parapetM} m; building height ≈ ${heightM.toFixed(2)} m (ground to top floor slab).` },
  );
  const warnings: { tr: string; en: string }[] = [];
  for (const l of levels) for (const w of l.model.warnings) if (!warnings.some((x) => x.tr === w.tr)) warnings.push(w);
  const standards = Array.from(new Set([...levels.flatMap((l) => l.model.standards), ARCH_SOURCES_EXT.bykhyEk5b, ARCH_SOURCES_EXT.bykhy33, ARCH_SOURCES_EXT.ts500]));
  const bm: BuildingModel = {
    program: p,
    levels,
    structure,
    storeyMm,
    floorLevel: (f) => f * storeyMm,
    floorsAbove,
    heightM,
    openingTypes,
    checks: [],
    site: placeOnSite(levels, p.site),
    assumptions,
    warnings,
    standards,
    metadata: {
      methodologyType: 'heuristic',
      standardReference: standards.join('; '),
      methodologyCitation: typical.metadata.methodologyCitation,
      calculationHash: '',
    },
  };
  bm.checks = [...runChecks(bm), ...siteChecks(bm.site)];
  bm.metadata.calculationHash = computeDeterministicHash({ program: p, levels: levels.map((l) => l.model.metadata.calculationHash), checks: bm.checks.map((c) => [c.id, c.status]) });
  return bm;
}
