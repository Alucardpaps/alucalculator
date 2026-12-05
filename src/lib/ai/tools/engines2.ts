/**
 * More first-class engine tools: hoist wire rope (DIN 15020-1 / EN 12385-4, WireRope
 * engine) and ball screw (ISO 3408 life, critical speed, Euler buckling, LinearMotion
 * engine). They run the same engine functions as the /wire-rope and /linear-motion
 * pages, with the pages' default inputs for anything the request does not give.
 */

import type { Capability } from '../capabilities/types';
import { emptyResult, type ToolResult } from './facts';
import { calculateHoistRope, MECHANISM_GROUPS, type HoistRopeInput, type MechanismGroup } from '@/modules/mechanical/WireRope/engine';
import { DEFAULT_HOIST } from '@/modules/mechanical/WireRope/store';
import { calculateBallScrew, type BallScrewInput, type ScrewEndFixity } from '@/modules/mechanical/LinearMotion/engine';
import { DEFAULT_BALL_SCREW } from '@/modules/mechanical/LinearMotion/store';

type Args = Record<string, unknown>;
const num = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : typeof v === 'string' && v.trim() !== '' && Number.isFinite(Number(v)) ? Number(v) : undefined);

export const WIRE_ROPE_CAP: Capability = {
  id: 'engine:wire-rope',
  title: { en: 'Hoist wire rope selection (DIN 15020-1, EN 12385-4)', tr: 'Kaldırma tel halatı seçimi (DIN 15020-1, EN 12385-4)' },
  domain: 'engine',
  source: 'engine:WireRope',
  sourceKey: 'wire-rope',
  description: 'Rope pull from load, falls and sheave losses; minimum breaking force vs Zp; minimum drum and pulley diameters by mechanism group.',
  keywords: ['wire', 'rope', 'halat', 'tel halat', 'hoist', 'vinc', 'crane', 'drum', 'tambur', 'sheave', 'makara', 'falls', 'donam'],
  inputs: [
    { name: 'load', unit: 'kg', port: 'mass_kg', label: 'load', default: DEFAULT_HOIST.load_kg },
    { name: 'd', unit: 'mm', port: 'diameter_mm', label: 'rope diameter', default: DEFAULT_HOIST.ropeDiameter_mm },
    { name: 'falls', unit: '-', label: 'rope falls', default: DEFAULT_HOIST.falls },
    { name: 'group', unit: '-', label: 'mechanism group', default: DEFAULT_HOIST.group, options: [...MECHANISM_GROUPS] },
    { name: 'grade', unit: 'MPa', port: 'stress_mpa', label: 'rope grade', default: DEFAULT_HOIST.ropeGrade_mpa },
  ],
  outputs: [
    { name: 'safety', unit: '-', port: 'safety_factor' },
    { name: 'ropePull', unit: 'N', port: 'force_n' },
    { name: 'minDrum', unit: 'mm', port: 'diameter_mm' },
  ],
  standards: ['DIN 15020-1', 'EN 12385-4', 'ISO 4301-1'],
  tier: 'normative',
  invoke: { tool: 'engine', args: { engineId: 'wire-rope' } },
  route: '/wire-rope/',
  example: { en: 'Wire rope for a 5 t hoist, 4 falls, M5, 14 mm rope', tr: '5 t vinç için tel halat, 4 donam, M5, 14 mm halat' },
  computes: true,
};

export function hoistInputFrom(args: Args): { input: HoistRopeInput; assumed: string[] } {
  const assumed: string[] = [];
  const pick = <K extends keyof HoistRopeInput>(k: K, v: HoistRopeInput[K] | undefined, label: string): HoistRopeInput[K] => {
    if (v !== undefined) return v;
    assumed.push(`${label} = ${String(DEFAULT_HOIST[k])} (page default)`);
    return DEFAULT_HOIST[k];
  };
  const group = typeof args.group === 'string' && (MECHANISM_GROUPS as readonly string[]).includes(args.group) ? (args.group as MechanismGroup) : undefined;
  const input: HoistRopeInput = {
    ...DEFAULT_HOIST,
    load_kg: pick('load_kg', num(args.load), 'load'),
    ropeDiameter_mm: pick('ropeDiameter_mm', num(args.d), 'd'),
    falls: pick('falls', num(args.falls), 'falls'),
    group: pick('group', group, 'group'),
    ropeGrade_mpa: pick('ropeGrade_mpa', num(args.grade), 'grade'),
  };
  return { input, assumed };
}

function runWireRope(args: Args): ToolResult {
  const out = emptyResult(WIRE_ROPE_CAP.id);
  const { input, assumed } = hoistInputFrom(args);
  out.assumptions.push(...assumed);
  const { result: r, metadata } = calculateHoistRope(input);
  const src = WIRE_ROPE_CAP.id;
  const std = metadata.standardReference ?? 'DIN 15020-1';
  out.facts.push(
    { key: 'rope.pull', label: { en: 'Rope pull S', tr: 'Halat çekme kuvveti S' }, value: r.ropePull_n, unit: 'N', port: 'force_n', source: src, standard: std, tier: 'normative' },
    { key: 'rope.fmin', label: { en: 'Minimum breaking force', tr: 'Minimum kopma kuvveti' }, value: r.minimumBreakingForce_n, unit: 'N', port: 'force_n', source: src, standard: 'EN 12385-4', tier: 'normative' },
    { key: 'rope.zp', label: { en: 'Required Zp', tr: 'Gereken Zp' }, value: r.requiredSafetyFactor, unit: '-', port: 'safety_factor', source: src, standard: 'DIN 15020-1', tier: 'normative' },
    { key: 'rope.safety', label: { en: 'Actual safety Fmin/S', tr: 'Gerçek emniyet Fmin/S' }, value: r.actualSafetyFactor, unit: '-', port: 'safety_factor', source: src, standard: 'DIN 15020-1', tier: 'normative', status: r.safetyOk ? 'pass' : 'fail' },
    { key: 'rope.min_d', label: { en: 'Minimum rope Ø', tr: 'Minimum halat çapı' }, value: r.minimumDiameter_mm, unit: 'mm', port: 'diameter_mm', source: src },
    { key: 'rope.drum', label: { en: 'Minimum drum Ø', tr: 'Minimum tambur çapı' }, value: r.minDrumDiameter_mm, unit: 'mm', port: 'diameter_mm', source: src, standard: 'DIN 15020-1', tier: 'normative' },
    { key: 'rope.pulley', label: { en: 'Minimum pulley Ø', tr: 'Minimum makara çapı' }, value: r.minPulleyDiameter_mm, unit: 'mm', port: 'diameter_mm', source: src, standard: 'DIN 15020-1', tier: 'normative' },
  );
  out.actions.push({ kind: 'navigate', route: '/wire-rope/', label: { en: 'Open wire rope', tr: 'Tel halatı aç' } });
  return out;
}

export const BALL_SCREW_CAP: Capability = {
  id: 'engine:ball-screw',
  title: { en: 'Ball screw drive (ISO 3408 life, critical speed, buckling)', tr: 'Bilyalı vida (ISO 3408 ömür, kritik devir, burkulma)' },
  domain: 'engine',
  source: 'engine:LinearMotion',
  sourceKey: 'ball-screw',
  description: 'Drive and back-drive torque, rating life, critical speed and Euler buckling of a ball screw.',
  keywords: ['ball screw', 'bilyali vida', 'ballscrew', 'linear', 'lead', 'hatve', 'critical speed', 'buckling'],
  inputs: [
    { name: 'lead', unit: 'mm', port: 'length_mm', label: 'lead', default: DEFAULT_BALL_SCREW.lead_mm },
    { name: 'd', unit: 'mm', port: 'diameter_mm', label: 'root diameter', default: DEFAULT_BALL_SCREW.rootDiameter_mm },
    { name: 'F', unit: 'N', port: 'force_n', label: 'axial load', default: DEFAULT_BALL_SCREW.axialLoad_n },
    { name: 'rpm', unit: 'rpm', port: 'rpm', label: 'speed', default: DEFAULT_BALL_SCREW.speed_rpm },
    { name: 'Ca', unit: 'N', port: 'force_n', label: 'dynamic rating Ca', default: DEFAULT_BALL_SCREW.dynamicLoadRating_n },
    { name: 'L', unit: 'mm', port: 'length_mm', label: 'unsupported length', default: DEFAULT_BALL_SCREW.unsupportedLength_mm },
  ],
  outputs: [
    { name: 'torque', unit: 'N·m', port: 'torque_nm' },
    { name: 'life', unit: 'h', port: 'life_hours' },
    { name: 'criticalSpeed', unit: 'rpm', port: 'rpm' },
  ],
  standards: ['ISO 3408-5', 'ISO 3408-3'],
  tier: 'normative',
  invoke: { tool: 'engine', args: { engineId: 'ball-screw' } },
  route: '/linear-motion/',
  example: { en: 'Ball screw lead 10 mm, Ø20 root, 5 kN at 1000 rpm, 1 m unsupported', tr: 'Bilyalı vida 10 mm hatve, Ø20, 5 kN, 1000 d/dk, 1 m serbest boy' },
  computes: true,
};

export function ballScrewInputFrom(args: Args): { input: BallScrewInput; assumed: string[] } {
  const assumed: string[] = [];
  const pick = <K extends keyof BallScrewInput>(k: K, v: BallScrewInput[K] | undefined, label: string): BallScrewInput[K] => {
    if (v !== undefined) return v;
    assumed.push(`${label} = ${String(DEFAULT_BALL_SCREW[k])} (page default)`);
    return DEFAULT_BALL_SCREW[k];
  };
  const fixity = typeof args.fixity === 'string' ? (args.fixity as ScrewEndFixity) : undefined;
  return {
    input: {
      ...DEFAULT_BALL_SCREW,
      lead_mm: pick('lead_mm', num(args.lead), 'lead'),
      rootDiameter_mm: pick('rootDiameter_mm', num(args.d), 'd'),
      axialLoad_n: pick('axialLoad_n', num(args.F), 'F'),
      speed_rpm: pick('speed_rpm', num(args.rpm), 'n'),
      dynamicLoadRating_n: pick('dynamicLoadRating_n', num(args.Ca), 'Ca'),
      unsupportedLength_mm: pick('unsupportedLength_mm', num(args.L), 'L'),
      endFixity: pick('endFixity', fixity, 'end fixity'),
    },
    assumed,
  };
}

function runBallScrew(args: Args): ToolResult {
  const out = emptyResult(BALL_SCREW_CAP.id);
  const { input, assumed } = ballScrewInputFrom(args);
  out.assumptions.push(...assumed);
  const { result: r, metadata } = calculateBallScrew(input);
  const src = BALL_SCREW_CAP.id;
  const std = metadata.standardReference ?? 'ISO 3408-5';
  out.facts.push(
    { key: 'screw.torque', label: { en: 'Drive torque', tr: 'Tahrik torku' }, value: r.driveTorque_nm, unit: 'N·m', port: 'torque_nm', source: src, standard: std, tier: 'normative' },
    { key: 'screw.life_h', label: { en: 'Rating life', tr: 'Nominal ömür' }, value: r.life_h, unit: 'h', port: 'life_hours', source: src, standard: 'ISO 3408-5', tier: 'normative' },
    { key: 'screw.n_crit', label: { en: 'Permissible speed (0.8 × critical)', tr: 'İzin verilen devir (0,8 × kritik)' }, value: r.permissibleSpeed_rpm, unit: 'rpm', port: 'rpm', source: src, status: r.speedOk ? 'pass' : 'fail' },
    { key: 'screw.F_perm', label: { en: 'Permissible axial load (0.5 × Euler)', tr: 'İzin verilen eksenel yük (0,5 × Euler)' }, value: r.permissibleAxialLoad_n, unit: 'N', port: 'force_n', source: src, status: r.bucklingOk ? 'pass' : 'fail' },
    { key: 'screw.speed', label: { en: 'Linear speed', tr: 'Doğrusal hız' }, value: r.linearSpeed_mm_min / 60000, unit: 'm/s', port: 'velocity_m_s', source: src }, // mm/min → m/s
  );
  out.actions.push({ kind: 'navigate', route: '/linear-motion/', label: { en: 'Open linear motion', tr: 'Doğrusal hareketi aç' } });
  return out;
}

export const MORE_ENGINE_TOOLS = {
  'wire-rope': { capability: WIRE_ROPE_CAP, run: runWireRope },
  'ball-screw': { capability: BALL_SCREW_CAP, run: runBallScrew },
};
