/**
 * AeGiS ↔ architectural floor-plan engine (src/engines/cad/archPlan).
 *
 * The LLM (if any) only extracts the building programme (floors, flats per floor, m²,
 * bedrooms …); the deterministic layout engine places rooms, walls, cores and stairs
 * (TS 9111 / Planlı Alanlar İmar Yönetmeliği rules, Heuristic tier). The same BuildingModel
 * gives the full 2D sheet set (drawBuildingSet: plans per level, roof, sections, elevations,
 * schedules) and, on request, the per-level 3D solids (archPlan/solids.ts via
 * design-studio/archImport.ts — walls with openings cut, slabs, columns, cores, stairs, roof).
 */

import { BUILDING_LIMITS, mergeBuilding, parseBuildingFields, classifyIntent, summarizeBrief, titleForBuilding, generateBuilding, drawBuildingSet, type BuildingProgram } from '@/engines/cad/archPlan';
import type { Capability } from '../capabilities/types';
import { emptyResult, type ToolResult } from './facts';
import { registerArchPlanAdapter } from './engines';
import { publish } from '@/system/parameterBus';

type Args = Record<string, unknown>;

const NUMERIC_FIELDS = Object.keys(BUILDING_LIMITS) as Array<keyof typeof BUILDING_LIMITS>;

/** Inputs the planner may fill (programme fields, never coordinates). */
export const ARCH_INPUTS: Capability['inputs'] = [
  { name: 'prompt', unit: '-', label: 'what to draw' },
  ...NUMERIC_FIELDS.map((k) => ({ name: k, unit: k === 'unitAreaM2' ? 'm²' : k === 'storeyHeightM' ? 'm' : '-', label: k, min: BUILDING_LIMITS[k][0], max: BUILDING_LIMITS[k][1] })),
];

export function runArchPlan(prompt: string, args: Args, capId = 'generator:arch-plan'): ToolResult {
  const out = emptyResult(capId);
  if (classifyIntent(prompt) !== 'building' && !NUMERIC_FIELDS.some((k) => args[k] !== undefined)) {
    // a part drawing ("flanş", "braket"): the 2D drafter handles it
    out.actions.push({ kind: 'cad', target: '2d', prompt });
    return out;
  }
  const ai: Partial<BuildingProgram> = {};
  for (const k of NUMERIC_FIELDS) {
    const v = typeof args[k] === 'number' ? (args[k] as number) : Number(args[k]);
    if (args[k] !== undefined && Number.isFinite(v)) (ai as Record<string, number>)[k] = v;
  }
  const { program, sources } = mergeBuilding(parseBuildingFields(prompt), ai);
  const bm = generateBuilding(program);
  const idPrefix = `aegis-arch-${Date.now().toString(36)}`;
  const set = drawBuildingSet(bm, { lang: 'tr', idPrefix });
  const entities = set.entities;
  // the typical (first upper) floor carries the flats; the ground floor when single-storey
  const model = (bm.levels.find((l) => l.floors.includes(1)) ?? bm.levels.find((l) => l.floors.includes(0)) ?? bm.levels[0]).model;
  const grossFloor = model.units.reduce((s, u) => s + u.grossAreaM2, 0);
  const src = capId;
  const std = model.standards.slice(0, 2).join(', ') || model.metadata.standardReference;
  out.facts.push(
    { key: 'arch.floors', label: { en: 'Storeys', tr: 'Kat sayısı' }, value: program.floors, unit: '-', source: src, input: sources.floors === 'text' },
    { key: 'arch.units_per_floor', label: { en: 'Flats per floor', tr: 'Kat başına daire' }, value: program.unitsPerFloor, unit: '-', source: src, input: sources.unitsPerFloor === 'text' },
    { key: 'arch.unit_area', label: { en: 'Flat gross area', tr: 'Daire brüt alanı' }, value: program.unitAreaM2, unit: 'm²', source: src, input: sources.unitAreaM2 === 'text' },
    { key: 'arch.rooms', label: { en: 'Rooms placed', tr: 'Yerleşen oda' }, value: model.rooms.length, unit: '-', source: src, standard: std, tier: 'heuristic' },
    { key: 'arch.walls', label: { en: 'Wall segments', tr: 'Duvar parçası' }, value: model.walls.length, unit: '-', source: src, tier: 'heuristic' },
    { key: 'arch.floor_area', label: { en: 'Flats area per floor', tr: 'Kat başına daire alanı' }, value: Math.round(grossFloor), unit: 'm²', source: src, tier: 'heuristic' },
    { key: 'arch.footprint', label: { en: 'Footprint', tr: 'Taban ölçüsü' }, value: `${((model.building.x1 - model.building.x0) / 1000).toFixed(1)} × ${((model.building.y1 - model.building.y0) / 1000).toFixed(1)} m`, unit: '', source: src, tier: 'heuristic' },
    { key: 'arch.height', label: { en: 'Building height', tr: 'Bina yüksekliği' }, value: +(program.floors * program.storeyHeightM).toFixed(2), unit: 'm', source: src, tier: 'heuristic' },
    { key: 'arch.sheets', label: { en: 'Drawing sheets', tr: 'Pafta sayısı' }, value: set.sheets.length, unit: '-', source: src, tier: 'heuristic' },
  );
  for (const k of Object.keys(sources)) if (sources[k] === 'default') out.assumptions.push(`${k} = ${String((program as unknown as Record<string, unknown>)[k])} (default)`);
  out.warnings.push(...bm.warnings.map((w) => w.tr));
  out.assumptions.push(...bm.assumptions.slice(0, 3).map((a) => a.tr));
  publish([
    { key: 'arch.floors', value: program.floors, unit: 'number', label: { en: 'Storeys', tr: 'Kat sayısı' }, source: 'aegis-arch', route: '/cad-editor/', tier: 'heuristic', verified: true },
    { key: 'arch.storey_height', value: program.storeyHeightM * 1000, unit: 'length_mm', label: { en: 'Storey height', tr: 'Kat yüksekliği' }, source: 'aegis-arch', route: '/cad-editor/', tier: 'heuristic', verified: true },
  ]);
  const title = titleForBuilding(program);
  out.actions.push({ kind: 'cad2d-entities', entities, title, summary: summarizeBrief({ kind: 'building', title, building: program, sources }) });
  out.actions.push({ kind: 'arch-3d', program, title, idPrefix, levels: bm.levels.reduce((n, l) => n + l.floors.length, 0), label: { en: 'Send building to 3D', tr: 'Binayı 3D’ye aktar' } });
  return out;
}

/** Registered when the capability index loads (lazy chunk). */
export function installArchPlanAdapter() {
  registerArchPlanAdapter((prompt, args) => runArchPlan(prompt, args));
}
