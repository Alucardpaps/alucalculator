/**
 * AeGiS ↔ architectural floor-plan engine (src/engines/cad/archPlan).
 *
 * The LLM (if any) only extracts the building programme (floors, flats per floor, m²,
 * bedrooms …); the deterministic layout engine places rooms, walls, cores and stairs
 * (TS 9111 / Planlı Alanlar İmar Yönetmeliği rules, Heuristic tier) and drawPlan()
 * turns it into 2D entities. A simple 3D massing extrudes the walls to the building
 * height and adds one slab per storey.
 */

import { BUILDING_LIMITS, mergeBuilding, parseBuildingFields, classifyIntent, summarizeBrief, titleForBuilding, generateFloorPlan, drawPlan, type BuildingProgram, type PlanModel } from '@/engines/cad/archPlan';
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

/** One massing part per wall (full building height) + one slab per storey, in design-studio units. */
export interface MassingPart {
  id: string;
  kind: 'box';
  name: string;
  color: string;
  visible: true;
  locked: false;
  parentId: null;
  position: { x: number; y: number; z: number };
  rotation: { x: 0; y: 0; z: 0 };
  scale: { x: 1; y: 1; z: 1 };
  params: { width: number; height: number; depth: number };
  designStandard: string;
}

/**
 * Massing from the plan: params in mm, positions in studio units (cm = mm / 10, Y up,
 * plan Y → −Z). Heuristic tier: geometry only, no structure.
 */
export function planMassing(model: PlanModel, maxParts = 400): MassingPart[] {
  const p = model.program;
  const Hmm = p.floors * p.storeyHeightM * 1000;
  const slabT = 200;
  const stamp = Date.now().toString(36);
  const out: MassingPart[] = [];
  const box = (name: string, x0: number, y0: number, x1: number, y1: number, h: number, baseY: number, color: string): MassingPart => ({
    id: `arch-${stamp}-${out.length}`,
    kind: 'box',
    name,
    color,
    visible: true,
    locked: false,
    parentId: null,
    position: { x: (x0 + x1) / 2 / 10, y: (baseY + h / 2) / 10, z: -((y0 + y1) / 2) / 10 },
    rotation: { x: 0, y: 0, z: 0 },
    scale: { x: 1, y: 1, z: 1 },
    params: { width: Math.max(1, x1 - x0), height: Math.max(1, h), depth: Math.max(1, y1 - y0) },
    designStandard: 'Massing — Heuristic (AluCAD archPlan)',
  });
  for (let f = 0; f < p.floors && out.length < maxParts; f++) {
    const b = model.building;
    out.push(box(`Slab ${f + 1}`, b.x0, b.y0, b.x1, b.y1, slabT, f * p.storeyHeightM * 1000, '#9aa3ad'));
  }
  for (const w of model.walls) {
    if (out.length >= maxParts) break;
    out.push(box(w.exterior ? 'Exterior wall' : 'Interior wall', w.rect.x0, w.rect.y0, w.rect.x1, w.rect.y1, Hmm, 0, w.exterior ? '#c8b89a' : '#d9d4cc'));
  }
  return out;
}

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
  const model = generateFloorPlan(program);
  const entities = drawPlan(model, { lang: 'tr', idPrefix: `aegis-arch-${Date.now().toString(36)}` });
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
  );
  for (const k of Object.keys(sources)) if (sources[k] === 'default') out.assumptions.push(`${k} = ${String((program as unknown as Record<string, unknown>)[k])} (default)`);
  out.warnings.push(...model.warnings.map((w) => w.tr));
  out.assumptions.push(...model.assumptions.slice(0, 3).map((a) => a.tr));
  publish([
    { key: 'arch.floors', value: program.floors, unit: 'number', label: { en: 'Storeys', tr: 'Kat sayısı' }, source: 'aegis-arch', route: '/cad-editor/', tier: 'heuristic', verified: true },
    { key: 'arch.storey_height', value: program.storeyHeightM * 1000, unit: 'length_mm', label: { en: 'Storey height', tr: 'Kat yüksekliği' }, source: 'aegis-arch', route: '/cad-editor/', tier: 'heuristic', verified: true },
  ]);
  const title = titleForBuilding(program);
  out.actions.push({ kind: 'cad2d-entities', entities, title, summary: summarizeBrief({ kind: 'building', title, building: program, sources }) });
  out.actions.push({ kind: 'design-parts', parts: planMassing(model), label: { en: 'Send massing to 3D', tr: 'Kütleyi 3D’ye gönder' } });
  return out;
}

/** Registered when the capability index loads (lazy chunk). */
export function installArchPlanAdapter() {
  registerArchPlanAdapter((prompt, args) => runArchPlan(prompt, args));
}
