/**
 * First-class engine tools for AeGiS. Each wraps an existing deterministic engine
 * (no formulas here — the numbers come from ShaftDesignEngine, CylinderDesignEngine,
 * DIN 6885 keyway and the Flow power/torque node) and publishes its results to the
 * typed parameter bus so other modules can consume them.
 *
 * Pure TS, no React.
 */

import type { Capability } from '../capabilities/types';
import { emptyResult, type Fact, type ToolResult } from './facts';
import { ShaftDesignEngine, SHAFT_MATERIALS, calculateKeywayFullDIN6885, type ShaftDesignInput, type ShaftSegment } from '@/modules/mechanical/ShaftDesign/engine';
import { CylinderDesignEngine, type CylinderDesignInput } from '@/modules/mechanical/CylinderDesign/engine';
import { PowerTorqueNode } from '@/flow/nodes/Mechanical/mech-power-torque';
import { publish } from '@/system/parameterBus';

type Args = Record<string, unknown>;
const num = (v: unknown): number | undefined => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

export interface EngineTool {
  capability: Capability;
  run: (args: Args) => ToolResult;
}

/** Fill an argument from the request or a documented default (recorded as an assumption). */
function arg(args: Args, name: string, def: number, label: string, unit: string, out: ToolResult): number {
  const v = num(args[name]);
  if (v !== undefined) return v;
  out.assumptions.push(`${label} = ${def} ${unit} (default)`);
  return def;
}

// ── Shaft (DIN 743) ───────────────────────────────────────────────────────────
const SHAFT_CAP: Capability = {
  id: 'engine:shaft',
  title: { en: 'Stepped shaft design & DIN 743 strength check', tr: 'Kademeli mil tasarımı ve DIN 743 mukavemet kontrolü' },
  domain: 'engine',
  source: 'engine:ShaftDesignEngine',
  sourceKey: 'shaft-design',
  description: 'Sizes a 3-step shaft between two bearings, solves reactions, bending/torsion, deflection, critical speed and DIN 743 static+fatigue safety; adds the DIN 6885 keyway check.',
  keywords: ['shaft', 'mil', 'shaft', 'din 743', 'stepped shaft', 'kademeli', 'shaft fatigue', 'shaft deflection', 'critical speed'],
  inputs: [
    { name: 'd', unit: 'mm', port: 'diameter_mm', label: 'bearing-seat diameter', default: 40 },
    { name: 'L', unit: 'mm', port: 'length_mm', label: 'total length', default: 300 },
    { name: 'T', unit: 'N·m', port: 'torque_nm', label: 'transmitted torque', default: 100 },
    { name: 'P', unit: 'kW', port: 'power_kw', label: 'power (alternative to T)' },
    { name: 'rpm', unit: 'rpm', port: 'rpm', label: 'speed', default: 1450 },
    { name: 'F', unit: 'N', port: 'force_n', label: 'radial load at mid-span', default: 2000 },
    { name: 'material', unit: '-', label: 'material id', default: 'c45', options: SHAFT_MATERIALS.map((m) => m.id) },
    { name: 'sf', unit: '-', port: 'safety_factor', label: 'required safety factor', default: 2 },
  ],
  outputs: [
    { name: 'minSF', unit: '-', port: 'safety_factor' },
    { name: 'maxDeflection', unit: 'mm', port: 'length_mm' },
    { name: 'criticalSpeed', unit: 'rpm', port: 'rpm' },
    { name: 'keywaySF', unit: '-', port: 'safety_factor' },
  ],
  standards: ['DIN 743', 'DIN 6885-1', 'DIN 509'],
  tier: 'normative',
  invoke: { tool: 'engine', args: { engineId: 'shaft' } },
  route: '/shafts/',
  example: { en: 'Design a shaft for 120 N·m at 1450 rpm, Ø40 bearings, 2 kN radial load', tr: '1450 d/dk 120 Nm tork için mil tasarla, Ø40 rulman, 2 kN radyal yük' },
  computes: true,
};

function runShaft(args: Args): ToolResult {
  const out = emptyResult(SHAFT_CAP.id);
  const d = arg(args, 'd', 40, 'd', 'mm', out);
  const L = arg(args, 'L', 300, 'L', 'mm', out);
  const rpm = arg(args, 'rpm', 1450, 'n', 'rpm', out);
  const F = arg(args, 'F', 2000, 'F', 'N', out);
  const sf = arg(args, 'sf', 2, 'S_req', '-', out);
  const matId = typeof args.material === 'string' && SHAFT_MATERIALS.some((m) => m.id === args.material) ? (args.material as string) : 'c45';
  if (matId !== args.material) out.assumptions.push(`material = ${matId}`);

  let T = num(args.T);
  const P = num(args.P);
  if (T === undefined && P !== undefined) {
    // T from P and n through the Flow power/torque engine (IEC 60034), not inline maths
    const r = PowerTorqueNode.compute({ power_kw: P, rpm }) as { torque_nm: number };
    T = r.torque_nm;
    out.facts.push({ key: 'shaft.torque', label: { en: 'Torque from P, n', tr: 'P, n’den tork' }, value: T, unit: 'N·m', port: 'torque_nm', source: 'flow:mech-power-torque', standard: 'IEC 60034', tier: 'normative' });
  }
  if (T === undefined) T = arg(args, 'T', 100, 'T', 'N·m', out);

  // three steps: bearing seat | body (next 5 mm up, ≥ +10 %) | bearing seat
  const dBody = Math.ceil((d * 1.1) / 5) * 5;
  const seg = (i: number, length: number, diameter: number): ShaftSegment => ({
    id: `s${i}`, segmentIndex: i, length, diameter, shoulderFilletRadius: 1.5, shoulderTransition: 'radius', toleranceGrade: i === 1 ? 'h9' : 'k6', features: [],
  });
  const l1 = Math.round(L * 0.2);
  const segments = [seg(0, l1, d), seg(1, L - 2 * l1, dBody), seg(2, l1, d)];
  out.assumptions.push(`geometry: Ø${d}×${l1} | Ø${dBody}×${L - 2 * l1} | Ø${d}×${l1} mm, bearings at the seat centres, load at mid-span`);
  const input: ShaftDesignInput = {
    totalLength: L,
    segments,
    materialId: matId,
    supportAPos: l1 / 2,
    supportBPos: L - l1 / 2,
    radialLoads: [{ id: 'F1', position: L / 2, forceN: F }],
    torque: { torqueNm: T, inputPosition: L / 2, outputPosition: L - l1 / 2 },
    targetSafetyFactor: sf,
  };
  const { result: r, metadata } = ShaftDesignEngine.analyze(input);
  const src = SHAFT_CAP.id;
  const std = metadata.standardReference ?? 'DIN 743';
  const status = (v: number, req: number): Fact['status'] => (v >= req ? 'pass' : v >= req * 0.85 ? 'warn' : 'fail');
  out.facts.push(
    { key: 'shaft.d_journal', label: { en: 'Bearing-seat Ø', tr: 'Rulman yatağı Ø' }, value: d, unit: 'mm', port: 'diameter_mm', source: src, input: true },
    { key: 'shaft.d_max', label: { en: 'Body Ø', tr: 'Gövde Ø' }, value: dBody, unit: 'mm', port: 'diameter_mm', source: src, input: true },
    { key: 'shaft.torque', label: { en: 'Torque', tr: 'Tork' }, value: T, unit: 'N·m', port: 'torque_nm', source: src, input: true },
    { key: 'shaft.min_sf', label: { en: 'Min. safety DIN 743', tr: 'Min. emniyet DIN 743' }, value: r.minSafetyFactor, unit: '-', port: 'safety_factor', source: src, standard: std, tier: 'normative', status: status(r.minSafetyFactor, sf) },
  );
  if (r.minStaticSafety !== undefined) out.facts.push({ key: 'shaft.static_sf', label: { en: 'Static safety S_F', tr: 'Statik emniyet S_F' }, value: r.minStaticSafety, unit: '-', port: 'safety_factor', source: src, standard: 'DIN 743-1 §7', tier: 'normative' });
  if (r.minFatigueSafety !== undefined) out.facts.push({ key: 'shaft.fatigue_sf', label: { en: 'Fatigue safety S_D', tr: 'Yorulma emniyeti S_D' }, value: r.minFatigueSafety, unit: '-', port: 'safety_factor', source: src, standard: 'DIN 743-1 §6', tier: 'normative' });
  out.facts.push(
    { key: 'shaft.max_moment', label: { en: 'Max bending moment', tr: 'Maks. eğilme momenti' }, value: r.maxBendingMomentNm, unit: 'N·m', port: 'torque_nm', source: src, tier: 'normative' },
    { key: 'shaft.max_deflection', label: { en: 'Max deflection', tr: 'Maks. sehim' }, value: r.maxDeflectionMm, unit: 'mm', port: 'length_mm', source: src, tier: 'normative' },
    { key: 'shaft.reaction_a', label: { en: 'Bearing A reaction', tr: 'A yatağı tepkisi' }, value: r.supportReactions.RaN, unit: 'N', port: 'force_n', source: src },
    { key: 'shaft.reaction_b', label: { en: 'Bearing B reaction', tr: 'B yatağı tepkisi' }, value: r.supportReactions.RbN, unit: 'N', port: 'force_n', source: src },
    { key: 'shaft.critical_speed', label: { en: 'Critical speed', tr: 'Kritik devir' }, value: r.criticalSpeedRpm, unit: 'rpm', port: 'rpm', source: src, status: r.criticalSpeedRpm > rpm * 1.25 ? 'pass' : 'fail' },
    { key: 'shaft.mass', label: { en: 'Mass', tr: 'Kütle' }, value: r.totalMassKg, unit: 'kg', port: 'mass_kg', source: src },
  );
  // interconnection: the same Ø and T drive the DIN 6885 keyway check
  const kw = calculateKeywayFullDIN6885({ shaftDiameter: dBody, torqueNm: T });
  out.facts.push(
    { key: 'keyway.callout', label: { en: 'Keyway', tr: 'Kama' }, value: kw.callout, unit: '', source: 'engine:keyway', standard: 'DIN 6885-1', tier: 'normative' },
    { key: 'keyway.sf_pressure', label: { en: 'Keyway hub-pressure safety', tr: 'Kama yüzey basıncı emniyeti' }, value: kw.safetyPressure, unit: '-', port: 'safety_factor', source: 'engine:keyway', standard: 'DIN 6892', tier: 'normative', status: kw.isSafe ? 'pass' : 'fail' },
  );
  out.warnings.push(...r.summaryWarnings.slice(0, 4));
  publishShaft({ d, dBody, L, T, F, rpm, matId, minSF: r.minSafetyFactor, Ra: r.supportReactions.RaN, Rb: r.supportReactions.RbN }, 'aegis');
  out.actions.push({ kind: 'navigate', route: '/shafts/', label: { en: 'Open shaft designer', tr: 'Mil tasarımını aç' } });
  return out;
}

/** Shared by the AeGiS tool and the /shafts page adapter. */
export function publishShaft(v: { d: number; dBody: number; L: number; T: number; F: number; rpm: number; matId: string; minSF: number; Ra: number; Rb: number }, source: string) {
  const base = { source, route: '/shafts/', standard: 'DIN 743', tier: 'normative' as const, verified: true };
  publish([
    { ...base, key: 'shaft.d_journal', value: v.d, unit: 'diameter_mm', label: { en: 'Shaft bearing-seat Ø', tr: 'Mil rulman yatağı Ø' } },
    { ...base, key: 'shaft.d_max', value: v.dBody, unit: 'diameter_mm', label: { en: 'Shaft max Ø', tr: 'Mil maks. Ø' } },
    { ...base, key: 'shaft.length', value: v.L, unit: 'length_mm', label: { en: 'Shaft length', tr: 'Mil boyu' } },
    { ...base, key: 'shaft.torque', value: v.T, unit: 'torque_nm', label: { en: 'Shaft torque', tr: 'Mil torku' } },
    { ...base, key: 'shaft.radial_force', value: v.F, unit: 'force_n', label: { en: 'Shaft radial load', tr: 'Mil radyal yükü' } },
    { ...base, key: 'shaft.rpm', value: v.rpm, unit: 'rpm', label: { en: 'Shaft speed', tr: 'Mil devri' } },
    { ...base, key: 'shaft.material', value: v.matId, unit: 'material_id', label: { en: 'Shaft material', tr: 'Mil malzemesi' } },
    { ...base, key: 'shaft.min_sf', value: v.minSF, unit: 'safety_factor', label: { en: 'Shaft min. safety', tr: 'Mil min. emniyet' } },
    { ...base, key: 'shaft.reaction_a', value: v.Ra, unit: 'force_n', label: { en: 'Bearing A load', tr: 'A yatağı yükü' } },
    { ...base, key: 'shaft.reaction_b', value: v.Rb, unit: 'force_n', label: { en: 'Bearing B load', tr: 'B yatağı yükü' } },
  ]);
}

// ── Hydraulic / pneumatic cylinder (ISO 6020-2, DIN 2413, ISO/TR 10461) ───────
const CYL_CAP: Capability = {
  id: 'engine:cylinder',
  title: { en: 'Hydraulic/pneumatic cylinder design (forces, tube, buckling)', tr: 'Hidrolik/pnömatik silindir tasarımı (kuvvet, boru, burkulma)' },
  domain: 'engine',
  source: 'engine:CylinderDesignEngine',
  sourceKey: 'cylinder-design',
  description: 'Push/pull force, speeds, tube wall (DIN 2413 / Lamé), rod buckling (Euler/Tetmajer, ISO/TR 10461), cushioning and port sizing.',
  keywords: ['cylinder', 'silindir', 'cylinder', 'hydraulic', 'hidrolik', 'pneumatic', 'piston', 'rod', 'stroke', 'strok', 'bore'],
  inputs: [
    { name: 'D', unit: 'mm', port: 'diameter_mm', label: 'bore', default: 63 },
    { name: 'd', unit: 'mm', port: 'diameter_mm', label: 'rod diameter', default: 36 },
    { name: 'stroke', unit: 'mm', port: 'length_mm', label: 'stroke', default: 500 },
    { name: 'p', unit: 'MPa', port: 'pressure_mpa', label: 'operating pressure', default: 16 },
    { name: 'flow', unit: 'L/min', label: 'pump flow', default: 20 },
    { name: 'medium', unit: '-', label: 'hydraulic | pneumatic', default: 'hydraulic', options: ['hydraulic', 'pneumatic'] },
  ],
  outputs: [
    { name: 'pushForce', unit: 'N', port: 'force_n' },
    { name: 'pullForce', unit: 'N', port: 'force_n' },
    { name: 'bucklingSF', unit: '-', port: 'safety_factor' },
    { name: 'tubeSF', unit: '-', port: 'safety_factor' },
  ],
  standards: ['ISO 6020-2', 'DIN 2413', 'ISO/TR 10461', 'ISO 3320'],
  tier: 'normative',
  invoke: { tool: 'engine', args: { engineId: 'cylinder' } },
  route: '/cylinders/',
  example: { en: 'Hydraulic cylinder bore 80, rod 45, stroke 600 mm at 160 bar', tr: '160 bar, Ø80 piston, Ø45 mil, 600 mm strok hidrolik silindir' },
  computes: true,
};

function runCylinder(args: Args): ToolResult {
  const out = emptyResult(CYL_CAP.id);
  const pneumatic = typeof args.medium === 'string' && /pn|hava|air/i.test(args.medium);
  const D = arg(args, 'D', pneumatic ? 50 : 63, 'D', 'mm', out);
  const d = arg(args, 'd', Math.round(D * 0.56), 'd', 'mm', out);
  const S = arg(args, 'stroke', 500, 'stroke', 'mm', out);
  const pMPa = arg(args, 'p', pneumatic ? 0.6 : 16, 'p', 'MPa', out);
  const flow = arg(args, 'flow', 20, 'Q', 'L/min', out);
  const pBar = pMPa * 10; // MPa → bar, explicit (engine API takes bar)
  const input: CylinderDesignInput = {
    fluidMedium: pneumatic ? 'pneumatic_air' : 'hydraulic_mineral_oil',
    operatingPressureBar: pBar,
    peakPressureBar: pBar * 1.25,
    boreDiameterD: D,
    rodDiameterD: d,
    strokeS: S,
    mountingStyle: 'clevis_rear',
    pumpFlowRateLMin: flow,
    mechanicalEfficiency: 0.92,
    pistonSealType: 'K16',
    rodSealType: 'K33',
    wiperType: 'K01',
    hasCushioningFront: false,
    hasCushioningRear: false,
    rodMaterialId: 'c45_chrome',
    tubeMaterialId: 'st52_e355',
  };
  out.assumptions.push('rear clevis mounting (ν = 1.0), peak = 1.25 × p, η = 0.92, C45 chrome rod, E355 tube');
  const { result: r } = CylinderDesignEngine.analyze(input);
  const src = CYL_CAP.id;
  const pushN = r.pushForceKN * 1000; // kN → N, explicit
  const pullN = r.pullForceKN * 1000;
  out.facts.push(
    { key: 'cylinder.bore', label: { en: 'Bore', tr: 'Piston çapı' }, value: D, unit: 'mm', port: 'diameter_mm', source: src, input: true },
    { key: 'cylinder.rod', label: { en: 'Rod', tr: 'Mil çapı' }, value: d, unit: 'mm', port: 'diameter_mm', source: src, input: true },
    { key: 'cylinder.push_force', label: { en: 'Push force', tr: 'İtme kuvveti' }, value: pushN, unit: 'N', port: 'force_n', source: src, standard: 'ISO 6020-2', tier: 'normative' },
    { key: 'cylinder.pull_force', label: { en: 'Pull force', tr: 'Çekme kuvveti' }, value: pullN, unit: 'N', port: 'force_n', source: src, standard: 'ISO 6020-2', tier: 'normative' },
    { key: 'cylinder.tube_wall', label: { en: 'Tube wall', tr: 'Boru et kalınlığı' }, value: r.tubeWallThicknessT, unit: 'mm', port: 'length_mm', source: src, standard: 'DIN 2413', tier: 'normative' },
    { key: 'cylinder.tube_sf', label: { en: 'Tube yield safety', tr: 'Boru akma emniyeti' }, value: r.tubeYieldSafetyFactor, unit: '-', port: 'safety_factor', source: src, standard: 'DIN 2413', tier: 'normative', status: r.tubeYieldSafetyFactor >= 1.5 ? 'pass' : 'fail' },
    { key: 'cylinder.buckling_sf', label: { en: 'Rod buckling safety', tr: 'Mil burkulma emniyeti' }, value: r.bucklingSafetyFactor, unit: '-', port: 'safety_factor', source: src, standard: 'ISO/TR 10461', tier: 'normative', status: r.isBucklingSafe ? 'pass' : 'fail' },
    { key: 'cylinder.max_stroke', label: { en: 'Max permissible stroke', tr: 'İzin verilen maks. strok' }, value: r.maxPermissibleStrokeMm, unit: 'mm', port: 'length_mm', source: src, standard: 'ISO/TR 10461', tier: 'normative' },
    { key: 'cylinder.push_speed', label: { en: 'Extend speed', tr: 'Çıkış hızı' }, value: r.pushSpeedMPerSec, unit: 'm/s', port: 'velocity_m_s', source: src },
    { key: 'cylinder.port', label: { en: 'Port', tr: 'Port' }, value: r.recommendedPortSize, unit: '', source: src, standard: r.portThreadStandard },
  );
  const base = { source: 'aegis', route: '/cylinders/', standard: 'ISO 6020-2', tier: 'normative' as const, verified: true };
  publish([
    { ...base, key: 'cylinder.bore', value: D, unit: 'diameter_mm', label: { en: 'Cylinder bore', tr: 'Silindir piston çapı' } },
    { ...base, key: 'cylinder.rod', value: d, unit: 'diameter_mm', label: { en: 'Cylinder rod Ø', tr: 'Silindir mil çapı' } },
    { ...base, key: 'cylinder.stroke', value: S, unit: 'length_mm', label: { en: 'Cylinder stroke', tr: 'Silindir stroku' } },
    { ...base, key: 'cylinder.pressure', value: pMPa, unit: 'pressure_mpa', label: { en: 'Cylinder pressure', tr: 'Silindir basıncı' } },
    { ...base, key: 'cylinder.push_force', value: pushN, unit: 'force_n', label: { en: 'Cylinder push force', tr: 'Silindir itme kuvveti' } },
    { ...base, key: 'cylinder.pull_force', value: pullN, unit: 'force_n', label: { en: 'Cylinder pull force', tr: 'Silindir çekme kuvveti' } },
  ]);
  out.actions.push({ kind: 'navigate', route: '/cylinders/', label: { en: 'Open cylinder designer', tr: 'Silindir tasarımını aç' } });
  return out;
}

export const ENGINE_TOOLS: Record<string, EngineTool> = {
  shaft: { capability: SHAFT_CAP, run: runShaft },
  cylinder: { capability: CYL_CAP, run: runCylinder },
};

// ── Generators (LLM plans, engine draws) ──────────────────────────────────────
export type ArchPlanAdapter = (prompt: string, args: Args) => Promise<ToolResult> | ToolResult;
let archPlanAdapter: ArchPlanAdapter | null = null;
/** The architectural floor-plan engine registers itself here when it lands. */
export function registerArchPlanAdapter(fn: ArchPlanAdapter | null) {
  archPlanAdapter = fn;
}
export const getArchPlanAdapter = () => archPlanAdapter;

const gen = (id: string, en: string, tr: string, target: '3d' | '2d' | 'flow', kw: string[], route: string): Capability => ({
  id: `generator:${id}`,
  title: { en, tr },
  domain: 'generator',
  source: 'aegis:generators',
  sourceKey: id,
  keywords: kw,
  inputs: [{ name: 'prompt', unit: '-', label: 'what to generate' }],
  outputs: [],
  standards: [],
  tier: 'heuristic',
  invoke: id === 'arch-plan' ? { tool: 'arch.plan', args: {} } : { tool: 'cad.generate', args: { target } },
  route,
  computes: false,
});

export const GENERATOR_CAPS: Capability[] = [
  gen('text-to-cad-3d', 'Text-to-CAD: generate a 3D solid part', 'Metinden 3D katı parça üret', '3d', ['3d', 'model', 'solid', 'part', 'generate', 'bracket', 'flange', 'plate', 'housing'], '/design-studio/'),
  gen('text-to-cad-2d', 'AI 2D drafter: generate a technical drawing', 'AI 2D çizici: teknik resim üret', '2d', ['2d', 'drawing', 'dxf', 'sketch', 'generate'], '/cad-editor/'),
  gen('text-to-flow', 'Flow AI: build a calculation graph', 'Flow AI: hesap akışı kur', 'flow', ['flow', 'graph', 'node', 'pipeline', 'chain'], '/flow/'),
  gen('arch-plan', 'Architectural floor plan generator (rooms, walls, doors)', 'Mimari kat planı üretici (oda, duvar, kapı)', '2d', ['plan', 'floor', 'apartment', 'room', 'wall', 'door', 'architectural', 'building'], '/cad-editor/'),
];
