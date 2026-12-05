/**
 * Page adapters — pure mappings from a bespoke page's own state (inputs + the results
 * its engine already computed) to a PageReading. No formulas here: every number is a page
 * input or a result the page's engine produced; the only arithmetic is explicit unit
 * conversion into the semantic port (kN → N, GPa → MPa, % → ratio, 10⁶ mm⁴ → mm⁴).
 *
 * Flow nodes are chosen so they run the *same* engine as the page (ISO 6336 mesh,
 * analyzeBearingLife, computeBoltAssembly, calculateHelicalSpring, ISO 286); where a page
 * has its own engine (welding, press fit, beam, column, pressure vessel) the page's judged
 * results travel as `checks` (bus value → val-sf-check), so Flow's PASS/FAIL is the page's.
 *
 * PAGE_ADAPTERS is the registry the coverage test reads (live-values column).
 */

import type { PageReading, PageValue } from '../pageAdapter';
import { elasticConstantsForGearMaterial } from '@/lib/iso6336';

const v = (key: string, en: string, tr: string, value: number | string, unit: PageValue['unit'], output = false, standard?: string): PageValue => ({
  key,
  label: { en, tr },
  value,
  unit,
  output,
  standard,
});
const fin = (x: unknown): x is number => typeof x === 'number' && Number.isFinite(x);

// ── /gears (ISO 6336 via useDriveTrainCalculator) ────────────────────────────────────
export interface GearsState {
  route?: string;
  meshType: string;
  gearModule: number;
  z1: number;
  z2: number;
  helixAngle: number;
  pressureAngle: number;
  faceWidth: number;
  x1: number;
  x2: number;
  power: number;
  motorSpeed: number;
  motorTorque: number;
  material: { name: string; sigma_Hlim: number; sigma_Flim: number };
  results: { SF_bending: number; SF_contact: number; SF_bending_gear?: number; a: number; Ft: number; requiredFs: number; estBendingStress: number; estContactStress: number };
}

export function gearsReading(s: GearsState): PageReading {
  const r = s.results;
  const helical = (s.helixAngle || 0) > 0;
  const el = elasticConstantsForGearMaterial(s.material.name);
  const flowInputs: Record<string, unknown> = {
    module_mm: s.gearModule,
    pinion_teeth: s.z1,
    gear_teeth: s.z2,
    pressure_angle_deg: s.pressureAngle,
    face_width_mm: s.faceWidth,
    torque_nm: s.motorTorque,
    rpm: s.motorSpeed,
    profile_shift: s.x1,
    x2: s.x2,
    Ka: r.requiredFs,
    sigma_Hlim: s.material.sigma_Hlim,
    sigma_Flim: s.material.sigma_Flim,
    E_mpa: el.E * 1000, // GPa → MPa
    nu: el.nu,
    quality: 6,
    ...(helical ? { helix_angle_deg: s.helixAngle } : {}),
  };
  const nodeId = helical ? 'mech-gear-helical' : 'mech-gear-spur';
  const external = s.meshType !== 'internal';
  return {
    route: s.route ?? '/gears/',
    title: { en: 'Gear pair (ISO 6336)', tr: 'Dişli çifti (ISO 6336)' },
    standard: 'ISO 6336-2/-3:2019',
    tier: 'normative',
    values: [
      v('module', 'Module m', 'Modül m', s.gearModule, 'module_mm'),
      v('z1', 'Pinion teeth z1', 'Pinyon diş z1', s.z1, 'tooth_count'),
      v('z2', 'Gear teeth z2', 'Çark diş z2', s.z2, 'tooth_count'),
      v('helix', 'Helix angle β', 'Helis açısı β', s.helixAngle || 0, 'helix_angle_deg'),
      v('alpha', 'Pressure angle α', 'Kavrama açısı α', s.pressureAngle, 'pressure_angle_deg'),
      v('b', 'Face width b', 'Diş genişliği b', s.faceWidth, 'length_mm'),
      v('power', 'Motor power', 'Motor gücü', s.power, 'power_kw'),
      v('torque', 'Pinion torque', 'Pinyon torku', s.motorTorque, 'torque_nm'),
      v('rpm', 'Pinion speed', 'Pinyon devri', s.motorSpeed, 'rpm'),
      v('Ka', 'Application factor K_A', 'Uygulama faktörü K_A', r.requiredFs, 'ratio'),
      v('sf_bending', 'Bending safety S_F (pinion)', 'Eğilme emniyeti S_F (pinyon)', r.SF_bending, 'safety_factor', true, 'ISO 6336-3'),
      v('sf_contact', 'Contact safety S_H', 'Temas emniyeti S_H', r.SF_contact, 'safety_factor', true, 'ISO 6336-2'),
      ...(fin(r.SF_bending_gear) ? [v('sf_bending_gear', 'Bending safety S_F (gear)', 'Eğilme emniyeti S_F (çark)', r.SF_bending_gear, 'safety_factor', true, 'ISO 6336-3')] : []),
      v('a', 'Centre distance a', 'Eksen mesafesi a', r.a, 'length_mm', true),
      v('Ft', 'Tangential force Ft (×K_A)', 'Teğetsel kuvvet Ft (×K_A)', r.Ft, 'force_n', true),
      v('sigma_F', 'Root stress σF', 'Diş dibi gerilmesi σF', r.estBendingStress, 'stress_mpa', true),
      v('sigma_H', 'Contact stress σH', 'Temas gerilmesi σH', r.estContactStress, 'stress_mpa', true),
    ],
    checks: [
      { key: 'sf_bending', required: 1.4, label: { en: 'Bending S_F ≥ 1.4', tr: 'Eğilme S_F ≥ 1,4' } },
      { key: 'sf_contact', required: 1.0, label: { en: 'Contact S_H ≥ 1.0', tr: 'Temas S_H ≥ 1,0' } },
    ],
    flow: external ? { nodeId, inputs: flowInputs } : undefined,
    block: {
      blockId: 'dyn_involute_gear',
      params: { module: s.gearModule, teeth: s.z1, teeth2: s.z2, faceWidth: s.faceWidth, helixAngle: s.helixAngle || 0, profileShift: s.x1, profileShift2: s.x2, pressureAngle: s.pressureAngle },
    },
    aegis: external
      ? {
          prompt: { en: `Gear pair m=${s.gearModule}, z=${s.z1}/${s.z2}, ${s.motorTorque.toFixed(1)} N·m at ${s.motorSpeed} rpm — ISO 6336 check`, tr: `Dişli çifti m=${s.gearModule}, z=${s.z1}/${s.z2}, ${s.motorTorque.toFixed(1)} N·m, ${s.motorSpeed} d/dk — ISO 6336 kontrolü` },
          plan: [{ tool: `flow:${nodeId}`, args: flowInputs }],
        }
      : undefined,
  };
}

// ── /bearings (ISO 281) ──────────────────────────────────────────────────────────────
export interface BearingsState {
  code: string;
  d: number;
  D: number;
  B: number;
  fr: number; // N
  fa: number; // N
  rpm: number;
  reliability: number;
  viscosity: number;
  ec: number;
  life: { L10h: number; staticSafety: number; P: number };
  Lnm: number;
}

export function bearingsReading(s: BearingsState): PageReading {
  const flowInputs = { code: s.code, Fr: s.fr, Fa: s.fa, rpm: s.rpm, reliability: String(s.reliability), nu: s.viscosity, ec: s.ec };
  return {
    route: '/bearings/',
    title: { en: 'Bearing life (ISO 281)', tr: 'Rulman ömrü (ISO 281)' },
    standard: 'ISO 281:2007',
    tier: 'normative',
    values: [
      v('code', 'Bearing', 'Rulman', s.code, 'string'),
      v('d', 'Bore d', 'İç çap d', s.d, 'diameter_mm'),
      v('D', 'Outer Ø D', 'Dış çap D', s.D, 'diameter_mm'),
      v('B', 'Width B', 'Genişlik B', s.B, 'length_mm'),
      v('Fr', 'Radial load Fr', 'Radyal yük Fr', s.fr, 'force_n'),
      v('Fa', 'Axial load Fa', 'Eksenel yük Fa', s.fa, 'force_n'),
      v('rpm', 'Speed n', 'Devir n', s.rpm, 'rpm'),
      v('reliability', 'Reliability', 'Güvenilirlik', s.reliability, 'reliability_pct'),
      v('L10h', 'Basic life L10h', 'Temel ömür L10h', s.life.L10h, 'life_hours', true, 'ISO 281'),
      v('Lnm', 'Modified life Lnm', 'Düzeltilmiş ömür Lnm', s.Lnm, 'life_hours', true, 'ISO 281'),
      v('P', 'Equivalent load P', 'Eşdeğer yük P', s.life.P * 1000, 'force_n', true), // kN → N
      v('s0', 'Static safety s0', 'Statik emniyet s0', s.life.staticSafety, 'safety_factor', true, 'ISO 76'),
    ],
    checks: [{ key: 's0', required: 1.0, label: { en: 'Static s0 ≥ 1.0', tr: 'Statik s0 ≥ 1,0' } }],
    flow: { nodeId: 'mech-iso281-bearing', inputs: flowInputs },
    block: { blockId: 'dyn_skf_bearing', params: { d: s.d, D: s.D, B: s.B } },
    aegis: {
      prompt: { en: `Bearing ${s.code}: Fr ${s.fr} N, Fa ${s.fa} N at ${s.rpm} rpm — ISO 281 life`, tr: `${s.code} rulman: Fr ${s.fr} N, Fa ${s.fa} N, ${s.rpm} d/dk — ISO 281 ömür` },
      plan: [{ tool: 'flow:mech-iso281-bearing', args: flowInputs }],
    },
    follow: [
      { key: 'Fr', unit: 'force_n', label: { en: 'Radial load Fr', tr: 'Radyal yük Fr' } },
      { key: 'rpm', unit: 'rpm', label: { en: 'Speed n', tr: 'Devir n' } },
    ],
  };
}

// ── /bolt-torque (VDI 2230 via computeBoltAssembly) ──────────────────────────────────
export interface BoltState {
  threadStandard: string;
  size: string;
  grade: string;
  muThread: number;
  muHead: number;
  yieldUtilization: number; // %
  alphaA: number;
  clampedMaterialId: string;
  useProof: boolean;
  length: number;
  results: { MA: number; Fm_max: number; FM_min_kN?: number; As: number; sigmaEq?: number; surfaceSafety?: number; strippingSafety?: number; d_nom: number };
}

export function boltReading(s: BoltState): PageReading {
  const r = s.results;
  const metric = s.threadStandard === 'Metric Coarse';
  const flowInputs = { size: s.size, grade: s.grade, mu_thread: s.muThread, mu_head: s.muHead, utilization: s.yieldUtilization / 100, alpha_A: s.alphaA, clamped: s.clampedMaterialId, use_proof: s.useProof, length: s.length };
  return {
    route: '/bolt-torque/',
    title: { en: 'Bolted joint (VDI 2230)', tr: 'Cıvatalı bağlantı (VDI 2230)' },
    standard: 'VDI 2230-1:2015',
    tier: 'normative',
    values: [
      v('size', 'Thread', 'Diş', s.size, 'string'),
      v('grade', 'Property class', 'Mukavemet sınıfı', s.grade, 'string'),
      v('d', 'Nominal Ø d', 'Anma çapı d', r.d_nom, 'diameter_mm'),
      v('length', 'Bolt length', 'Cıvata boyu', s.length, 'length_mm'),
      v('mu_thread', 'Thread friction μG', 'Diş sürtünmesi μG', s.muThread, 'ratio'),
      v('mu_head', 'Head friction μK', 'Baş sürtünmesi μK', s.muHead, 'ratio'),
      v('utilization', 'Yield utilisation ν', 'Akma kullanımı ν', s.yieldUtilization / 100, 'ratio'), // % → ratio
      v('MA', 'Tightening torque MA', 'Sıkma torku MA', r.MA, 'torque_nm', true, 'VDI 2230'),
      v('FM_max', 'Preload FM,max', 'Ön yük FM,max', r.Fm_max * 1000, 'force_n', true, 'VDI 2230'), // kN → N
      ...(fin(r.FM_min_kN) ? [v('FM_min', 'Preload FM,min', 'Ön yük FM,min', r.FM_min_kN * 1000, 'force_n', true, 'VDI 2230')] : []),
      v('As', 'Stress area As', 'Gerilme kesiti As', r.As, 'area_mm2', true),
      ...(fin(r.surfaceSafety) ? [v('S_surface', 'Surface pressure safety', 'Yüzey basıncı emniyeti', r.surfaceSafety, 'safety_factor', true, 'VDI 2230')] : []),
      ...(fin(r.strippingSafety) ? [v('S_strip', 'Thread stripping safety', 'Diş sıyırma emniyeti', r.strippingSafety, 'safety_factor', true, 'VDI 2230')] : []),
    ],
    checks: [
      ...(fin(r.surfaceSafety) ? [{ key: 'S_surface', required: 1.0, label: { en: 'Surface pressure S ≥ 1', tr: 'Yüzey basıncı S ≥ 1' } }] : []),
      ...(fin(r.strippingSafety) ? [{ key: 'S_strip', required: 1.0, label: { en: 'Stripping S ≥ 1', tr: 'Sıyırma S ≥ 1' } }] : []),
    ],
    flow: metric ? { nodeId: 'mech-vdi2230-preload', inputs: flowInputs } : undefined,
    block: { blockId: 'dyn_fastener', params: { size: s.size, length: s.length } },
    aegis: metric
      ? {
          prompt: { en: `${s.size} ${s.grade} bolt, μG ${s.muThread}, μK ${s.muHead}, ${s.yieldUtilization}% utilisation — VDI 2230 preload and torque`, tr: `${s.size} ${s.grade} cıvata, μG ${s.muThread}, μK ${s.muHead}, %${s.yieldUtilization} kullanım — VDI 2230 ön yük ve sıkma torku` },
          plan: [{ tool: 'flow:mech-vdi2230-preload', args: flowInputs }],
        }
      : undefined,
  };
}

// ── /advanced-spring (EN 13906-1 via calculateHelicalSpring) ─────────────────────────
export interface SpringState {
  springKind: string;
  d: number;
  Dm: number;
  L0: number;
  n: number;
  F1: number;
  F2: number;
  materialId: string;
  endType: string;
  spring: { SF_static?: number; SF_dynamic?: number; R?: number; tau2?: number; L2?: number };
}

export function springReading(s: SpringState): PageReading {
  const sp = s.spring;
  const compression = s.springKind === 'compression';
  const flowInputs = { d: s.d, Dm: s.Dm, L0: s.L0, n: s.n, F1: s.F1, F2: s.F2, material: s.materialId, end_type: s.endType };
  return {
    route: '/advanced-spring/',
    title: { en: 'Helical spring (EN 13906-1)', tr: 'Helisel yay (EN 13906-1)' },
    standard: 'EN 13906-1:2013',
    tier: 'normative',
    values: [
      v('d', 'Wire Ø d', 'Tel çapı d', s.d, 'diameter_mm'),
      v('Dm', 'Mean coil Ø Dm', 'Ortalama çap Dm', s.Dm, 'diameter_mm'),
      v('L0', 'Free length L0', 'Serbest boy L0', s.L0, 'length_mm'),
      v('n', 'Active coils n', 'Aktif sarım n', s.n, 'coil_count'),
      v('F1', 'Preload F1', 'Ön yük F1', s.F1, 'force_n'),
      v('F2', 'Working load F2', 'Çalışma yükü F2', s.F2, 'force_n'),
      ...(fin(sp.R) ? [v('R', 'Spring rate R', 'Yay sabiti R', sp.R, 'spring_rate_n_mm', true)] : []),
      ...(fin(sp.tau2) ? [v('tau2', 'Stress τ2', 'Gerilme τ2', sp.tau2, 'stress_mpa', true)] : []),
      ...(fin(sp.SF_static) ? [v('SF_static', 'Static safety', 'Statik emniyet', sp.SF_static, 'safety_factor', true, 'EN 13906-1')] : []),
      ...(fin(sp.SF_dynamic) ? [v('SF_dynamic', 'Fatigue safety', 'Yorulma emniyeti', sp.SF_dynamic, 'safety_factor', true, 'EN 13906-1')] : []),
    ],
    checks: fin(sp.SF_static) ? [{ key: 'SF_static', required: 1.15, label: { en: 'Static S ≥ 1.15', tr: 'Statik S ≥ 1,15' } }] : [],
    flow: compression ? { nodeId: 'mech-en13906-spring', inputs: flowInputs } : undefined,
    aegis: compression
      ? {
          prompt: { en: `Compression spring d=${s.d} mm, Dm=${s.Dm} mm, n=${s.n}, F2=${s.F2} N — EN 13906-1`, tr: `Basma yayı d=${s.d} mm, Dm=${s.Dm} mm, n=${s.n}, F2=${s.F2} N — EN 13906-1` },
          plan: [{ tool: 'flow:mech-en13906-spring', args: flowInputs }],
        }
      : undefined,
    follow: [{ key: 'F2', unit: 'force_n', label: { en: 'Working load F2', tr: 'Çalışma yükü F2' } }],
  };
}

// ── /welding (page's own fillet-weld engine) ─────────────────────────────────────────
export interface WeldingState {
  jointType: string;
  legSize: number;
  thickness: number;
  length: number;
  loadParallel: number;
  loadTransverse: number;
  results: { a_throat: number; stress: number; safetyFactor: number };
}

export function weldingReading(s: WeldingState): PageReading {
  const r = s.results;
  return {
    route: '/welding/',
    title: { en: 'Welded joint', tr: 'Kaynaklı bağlantı' },
    standard: 'EN 1993-1-8 / AWS D1.1',
    tier: 'normative',
    values: [
      v('joint', 'Joint', 'Bağlantı', s.jointType, 'string'),
      v('z', 'Leg z', 'Bacak z', s.legSize, 'length_mm'),
      v('t', 'Plate thickness', 'Levha kalınlığı', s.thickness, 'length_mm'),
      v('L', 'Weld length', 'Dikiş boyu', s.length, 'length_mm'),
      v('F_par', 'Load parallel', 'Paralel yük', s.loadParallel, 'force_n'),
      v('F_tr', 'Load transverse', 'Enine yük', s.loadTransverse, 'force_n'),
      v('a', 'Throat a', 'Boğaz a', r.a_throat, 'length_mm', true),
      v('stress', 'Weld stress', 'Dikiş gerilmesi', r.stress, 'stress_mpa', true),
      v('sf', 'Weld safety', 'Dikiş emniyeti', r.safetyFactor, 'safety_factor', true),
    ],
    checks: [{ key: 'sf', required: 1.0, label: { en: 'Weld S ≥ 1.0', tr: 'Dikiş S ≥ 1,0' } }],
    flow: s.jointType === 'fillet' ? { nodeId: 'mech-weld-joint', inputs: { L: s.length, z: s.legSize, F_parallel: s.loadParallel, F_transverse: s.loadTransverse, F: Math.hypot(s.loadParallel, s.loadTransverse) } } : undefined,
    follow: [
      { key: 'F_par', unit: 'force_n', label: { en: 'Load parallel', tr: 'Paralel yük' } },
      { key: 'F_tr', unit: 'force_n', label: { en: 'Load transverse', tr: 'Enine yük' } },
    ],
  };
}

// ── /fits (ISO 286) and /press-fit (DIN 7190), same module ──────────────────────────
export interface FitsState {
  route: string;
  nominal: number;
  holeStr: string;
  shaftStr: string;
  fitType: string;
  maxClearance: number; // mm
  minClearance: number; // mm
}

export function fitsReading(s: FitsState): PageReading {
  const fit = `${s.holeStr}/${s.shaftStr}`;
  return {
    route: s.route,
    title: { en: `Fit ${fit} (ISO 286)`, tr: `Geçme ${fit} (ISO 286)` },
    standard: 'ISO 286-1/-2:2010',
    tier: 'normative',
    values: [
      v('nominal', 'Nominal Ø', 'Anma çapı', s.nominal, 'diameter_mm'),
      v('fit', 'Fit', 'Geçme', fit, 'string'),
      v('max_clearance', 'Max clearance', 'Maks. boşluk', s.maxClearance, 'length_mm', true, 'ISO 286'),
      v('min_clearance', 'Min clearance', 'Min. boşluk', s.minClearance, 'length_mm', true, 'ISO 286'),
      v('fit_type', 'Fit type', 'Geçme türü', s.fitType, 'string', true),
    ],
    flow: { nodeId: 'mech-iso286-fit', inputs: { nominal: s.nominal, fit } },
    aegis: { prompt: { en: `ISO 286 fit ${fit} at Ø${s.nominal}`, tr: `Ø${s.nominal} için ISO 286 ${fit} geçmesi` }, plan: [{ tool: 'flow:mech-iso286-fit', args: { nominal: s.nominal, fit } }] },
    follow: [{ key: 'nominal', unit: 'diameter_mm', label: { en: 'Nominal Ø', tr: 'Anma çapı' } }],
  };
}

export interface PressFitState {
  route: string;
  contactDia: number;
  contactLength: number;
  hubOuterDia: number;
  tolerancePair: string;
  torque: number;
  axialForce: number;
  r: { transmissibleTorque: number; combinedSafetyFactor: number; hubSafetyFactor: number; shaftSafetyFactor: number; interferenceMinUm: number; interferenceMaxUm: number };
}

export function pressFitReading(s: PressFitState): PageReading {
  const r = s.r;
  return {
    route: s.route,
    title: { en: 'Press fit (DIN 7190-1)', tr: 'Sıkı geçme (DIN 7190-1)' },
    standard: 'DIN 7190-1:2017',
    tier: 'normative',
    values: [
      v('d', 'Joint Ø', 'Geçme çapı', s.contactDia, 'diameter_mm'),
      v('l', 'Joint length', 'Geçme boyu', s.contactLength, 'length_mm'),
      v('DaA', 'Hub outer Ø', 'Göbek dış çapı', s.hubOuterDia, 'diameter_mm'),
      v('pair', 'Tolerance pair', 'Tolerans çifti', s.tolerancePair, 'string'),
      v('T', 'Operating torque', 'Çalışma torku', s.torque, 'torque_nm'),
      v('Fax', 'Operating axial force', 'Çalışma eksenel kuvveti', s.axialForce, 'force_n'),
      v('T_R', 'Transmissible torque', 'İletilebilir tork', r.transmissibleTorque, 'torque_nm', true, 'DIN 7190-1'),
      v('S_slip', 'Slip safety', 'Kayma emniyeti', r.combinedSafetyFactor, 'safety_factor', true, 'DIN 7190-1'),
      v('S_hub', 'Hub yield safety', 'Göbek akma emniyeti', r.hubSafetyFactor, 'safety_factor', true, 'DIN 7190-1'),
      v('S_shaft', 'Shaft safety', 'Mil emniyeti', r.shaftSafetyFactor, 'safety_factor', true, 'DIN 7190-1'),
    ],
    checks: [
      { key: 'S_slip', required: 1.0, label: { en: 'Slip S ≥ 1', tr: 'Kayma S ≥ 1' } },
      { key: 'S_hub', required: 1.0, label: { en: 'Hub S ≥ 1', tr: 'Göbek S ≥ 1' } },
    ],
    follow: [
      { key: 'T', unit: 'torque_nm', label: { en: 'Operating torque', tr: 'Çalışma torku' } },
      { key: 'd', unit: 'diameter_mm', label: { en: 'Joint Ø', tr: 'Geçme çapı' } },
    ],
  };
}

// ── /beam-deflection ─────────────────────────────────────────────────────────────────
export interface BeamState {
  type: 'simple' | 'cantilever';
  length: number;
  loadKN: number;
  modulusGPa: number;
  inertia1e6: number;
  height: number;
  yieldStrength: number;
  results: { delta: number; maxMomentNmm: number; sigmaB: number; sectionModulusCm3: number; safetyFactor: number; limit: number };
}

export function beamReading(s: BeamState): PageReading {
  const r = s.results;
  return {
    route: '/beam-deflection/',
    title: { en: 'Beam deflection', tr: 'Kiriş sehimi' },
    standard: 'EN 1993-1-1 (SLS)',
    tier: 'normative',
    values: [
      v('L', 'Span L', 'Açıklık L', s.length, 'length_mm'),
      v('F', 'Point load F', 'Tekil yük F', s.loadKN * 1000, 'force_n'), // kN → N
      v('E', 'Young modulus E', 'Elastisite modülü E', s.modulusGPa * 1000, 'stress_mpa'), // GPa → MPa
      v('I', 'Second moment I', 'Atalet momenti I', s.inertia1e6 * 1e6, 'moment_of_inertia_mm4'), // 10⁶ mm⁴ → mm⁴
      v('delta', 'Max deflection', 'Maks. sehim', r.delta, 'length_mm', true),
      v('M', 'Max moment', 'Maks. moment', r.maxMomentNmm / 1000, 'torque_nm', true), // N·mm → N·m
      v('sigma', 'Bending stress', 'Eğilme gerilmesi', r.sigmaB, 'stress_mpa', true),
      v('sf', 'Yield safety', 'Akma emniyeti', r.safetyFactor, 'safety_factor', true),
    ],
    checks: [{ key: 'sf', required: 1.0, label: { en: 'Yield S ≥ 1', tr: 'Akma S ≥ 1' } }],
    flow:
      s.type === 'simple'
        ? { nodeId: 'mech-beam-deflection', inputs: { beamType: 'simply_supported', loadType: 'point_center', L: s.length, P: s.loadKN * 1000, E: s.modulusGPa, I: s.inertia1e6 * 1e6, Z: r.sectionModulusCm3 * 1000 } }
        : undefined,
    follow: [{ key: 'F', unit: 'force_n', label: { en: 'Point load F', tr: 'Tekil yük F' } }],
  };
}

// ── /column-buckling (EN 1993-1-1 via computeColumnBuckling) ─────────────────────────
export interface ColumnState {
  L: number;
  N: number;
  E: number; // MPa
  fy: number;
  r: { section: { A: number; I: number }; K: number; NbRd: number; ec3Util: number; lambdaBar: number; Ncr: number; fos: number };
}

export function columnReading(s: ColumnState): PageReading {
  const r = s.r;
  return {
    route: '/column-buckling/',
    title: { en: 'Column buckling (EN 1993-1-1)', tr: 'Kolon burkulması (EN 1993-1-1)' },
    standard: 'EN 1993-1-1 §6.3.1',
    tier: 'normative',
    values: [
      v('L', 'Length L', 'Boy L', s.L, 'length_mm'),
      v('N', 'Axial load N', 'Eksenel yük N', s.N, 'force_n'),
      v('E', 'Young modulus E', 'Elastisite modülü E', s.E, 'stress_mpa'),
      v('fy', 'Yield fy', 'Akma fy', s.fy, 'yield_strength_mpa'),
      v('A', 'Area A', 'Alan A', r.section.A, 'area_mm2'),
      v('I', 'Second moment I', 'Atalet momenti I', r.section.I, 'moment_of_inertia_mm4'),
      v('NbRd', 'Buckling resistance Nb,Rd', 'Burkulma dayanımı Nb,Rd', r.NbRd, 'force_n', true, 'EN 1993-1-1 (6.47)'),
      v('Ncr', 'Euler load Ncr', 'Euler yükü Ncr', r.Ncr, 'force_n', true),
      v('util', 'Utilisation N/Nb,Rd', 'Kullanım N/Nb,Rd', r.ec3Util, 'ratio', true, 'EN 1993-1-1 (6.46)'),
      v('sf', 'Safety Nb,Rd/N (= 1/η)', 'Emniyet Nb,Rd/N (= 1/η)', r.ec3Util > 0 ? 1 / r.ec3Util : 99, 'safety_factor', true, 'EN 1993-1-1 (6.46)'),
    ],
    checks: [{ key: 'sf', required: 1.0, label: { en: 'EC3 Nb,Rd ≥ N', tr: 'EC3 Nb,Rd ≥ N' } }],
    flow: { nodeId: 'mech-column-buckling', inputs: { L: s.L, I: r.section.I, A: r.section.A, E: s.E / 1000, fy: s.fy, K: r.K, P: s.N } }, // E MPa → GPa (node unit)
    follow: [{ key: 'N', unit: 'force_n', label: { en: 'Axial load N', tr: 'Eksenel yük N' } }],
  };
}

// ── /pressure-vessel (ASME VIII-1 UG-27, page engine) ────────────────────────────────
export interface VesselState {
  P: number; // MPa
  R: number;
  t: number;
  CA: number;
  E: number;
  S: number;
  shell: { reqThicknessMm: number; hoopStressMpa: number; safetyFactor: number; isThicknessAdequate: boolean };
}

export function vesselReading(s: VesselState): PageReading {
  return {
    route: '/pressure-vessel/',
    title: { en: 'Pressure vessel shell (ASME VIII-1)', tr: 'Basınçlı kap gövdesi (ASME VIII-1)' },
    standard: 'ASME BPVC VIII-1 UG-27',
    tier: 'normative',
    values: [
      v('P', 'Design pressure', 'Tasarım basıncı', s.P, 'pressure_mpa'),
      v('R', 'Inner radius', 'İç yarıçap', s.R, 'length_mm'),
      v('t', 'Nominal thickness', 'Anma et kalınlığı', s.t, 'length_mm'),
      v('CA', 'Corrosion allowance', 'Korozyon payı', s.CA, 'length_mm'),
      v('E', 'Joint efficiency', 'Kaynak verimi', s.E, 'ratio'),
      v('t_req', 'Required thickness', 'Gerekli et kalınlığı', s.shell.reqThicknessMm, 'length_mm', true, 'UG-27'),
      v('hoop', 'Hoop stress', 'Çevresel gerilme', s.shell.hoopStressMpa, 'stress_mpa', true),
      v('sf', 'Yield safety', 'Akma emniyeti', s.shell.safetyFactor, 'safety_factor', true),
    ],
    checks: [{ key: 'sf', required: 1.0, label: { en: 'Yield S ≥ 1', tr: 'Akma S ≥ 1' } }],
    flow: { nodeId: 'mech-pressure-vessel-code', inputs: { P: s.P, R: s.R, S: s.S, E: s.E, CA: s.CA } },
    follow: [{ key: 'P', unit: 'pressure_mpa', label: { en: 'Design pressure', tr: 'Tasarım basıncı' } }],
  };
}

// ── /sheet-metal ─────────────────────────────────────────────────────────────────────
export interface SheetState {
  thickness: number;
  length: number;
  firstFlange: number;
  bends: Array<{ angle: number; radius: number; flange: number }>;
  kFactor?: number;
}

export function sheetReading(s: SheetState): PageReading {
  const b0 = s.bends[0];
  return {
    route: '/sheet-metal/',
    title: { en: 'Sheet metal part', tr: 'Sac parça' },
    standard: 'DIN 6935',
    tier: 'heuristic',
    values: [
      v('t', 'Thickness t', 'Kalınlık t', s.thickness, 'length_mm'),
      v('L', 'Bend length', 'Büküm boyu', s.length, 'length_mm'),
      v('F0', 'First flange', 'İlk flanş', s.firstFlange, 'length_mm'),
      v('bends', 'Bends', 'Büküm sayısı', s.bends.length, 'number'),
    ],
    flow: b0
      ? { nodeId: 'mech-sheet-metal', inputs: { thickness: s.thickness, radius: b0.radius, angle: b0.angle, flangeA: s.firstFlange, flangeB: b0.flange, width: s.length, ...(fin(s.kFactor) ? { kFactor: s.kFactor } : {}) } }
      : undefined,
    block: { blockId: 'dyn_sheet_metal_plate', params: { thickness: s.thickness, length: s.length } },
  };
}

// ── /wire-rope (hoist tab, DIN 15020-1 via calculateHoistRope) ───────────────────────
export interface WireRopeState {
  hoist: { load_kg: number; falls: number; ropeDiameter_mm: number; group: string; ropeGrade_mpa: number };
  r: { ropePull_n: number; minimumBreakingForce_n: number; requiredSafetyFactor: number; actualSafetyFactor: number; minDrumDiameter_mm: number; minPulleyDiameter_mm: number };
}

export function wireRopeReading(s: WireRopeState): PageReading {
  const h = s.hoist;
  const args = { load: h.load_kg, d: h.ropeDiameter_mm, falls: h.falls, group: h.group, grade: h.ropeGrade_mpa };
  return {
    route: '/wire-rope/',
    title: { en: 'Hoist wire rope (DIN 15020-1)', tr: 'Kaldırma tel halatı (DIN 15020-1)' },
    standard: 'DIN 15020-1 / EN 12385-4',
    tier: 'normative',
    values: [
      v('load', 'Load', 'Yük', h.load_kg, 'mass_kg'),
      v('falls', 'Falls', 'Donam', h.falls, 'number'),
      v('d', 'Rope Ø', 'Halat çapı', h.ropeDiameter_mm, 'diameter_mm'),
      v('group', 'Mechanism group', 'Mekanizma grubu', h.group, 'string'),
      v('pull', 'Rope pull S', 'Halat çekme kuvveti S', s.r.ropePull_n, 'force_n', true, 'DIN 15020-1'),
      v('fmin', 'Minimum breaking force', 'Minimum kopma kuvveti', s.r.minimumBreakingForce_n, 'force_n', true, 'EN 12385-4'),
      v('sf', 'Actual safety Fmin/S', 'Gerçek emniyet Fmin/S', s.r.actualSafetyFactor, 'safety_factor', true, 'DIN 15020-1'),
      v('drum', 'Minimum drum Ø', 'Minimum tambur çapı', s.r.minDrumDiameter_mm, 'diameter_mm', true, 'DIN 15020-1'),
      v('pulley', 'Minimum pulley Ø', 'Minimum makara çapı', s.r.minPulleyDiameter_mm, 'diameter_mm', true, 'DIN 15020-1'),
    ],
    checks: [{ key: 'sf', required: s.r.requiredSafetyFactor, label: { en: `Fmin/S ≥ Zp ${s.r.requiredSafetyFactor}`, tr: `Fmin/S ≥ Zp ${s.r.requiredSafetyFactor}` } }],
    aegis: {
      prompt: { en: `Hoist rope: ${h.load_kg} kg, ${h.falls} falls, ${h.group}, Ø${h.ropeDiameter_mm} mm`, tr: `Kaldırma halatı: ${h.load_kg} kg, ${h.falls} donam, ${h.group}, Ø${h.ropeDiameter_mm} mm` },
      plan: [{ tool: 'engine:wire-rope', args }],
    },
    follow: [{ key: 'load', unit: 'mass_kg', label: { en: 'Load', tr: 'Yük' } }],
  };
}

// ── /linear-motion (ball-screw tab, ISO 3408 via calculateBallScrew) ─────────────────
export interface BallScrewState {
  b: { lead_mm: number; rootDiameter_mm: number; axialLoad_n: number; speed_rpm: number; dynamicLoadRating_n: number; unsupportedLength_mm: number; endFixity: string };
  r: { driveTorque_nm: number; life_h: number; permissibleSpeed_rpm: number; permissibleAxialLoad_n: number; criticalSpeed_rpm: number };
}

export function ballScrewReading(s: BallScrewState): PageReading {
  const b = s.b;
  const args = { lead: b.lead_mm, d: b.rootDiameter_mm, F: b.axialLoad_n, rpm: b.speed_rpm, Ca: b.dynamicLoadRating_n, L: b.unsupportedLength_mm, fixity: b.endFixity };
  return {
    route: '/linear-motion/',
    title: { en: 'Ball screw (ISO 3408)', tr: 'Bilyalı vida (ISO 3408)' },
    standard: 'ISO 3408-5',
    tier: 'normative',
    values: [
      v('lead', 'Lead', 'Hatve', b.lead_mm, 'length_mm'),
      v('d', 'Root Ø', 'Diş dibi çapı', b.rootDiameter_mm, 'diameter_mm'),
      v('F', 'Axial load', 'Eksenel yük', b.axialLoad_n, 'force_n'),
      v('rpm', 'Speed', 'Devir', b.speed_rpm, 'rpm'),
      v('L', 'Unsupported length', 'Serbest boy', b.unsupportedLength_mm, 'length_mm'),
      v('torque', 'Drive torque', 'Tahrik torku', s.r.driveTorque_nm, 'torque_nm', true, 'ISO 3408'),
      v('life', 'Rating life', 'Nominal ömür', s.r.life_h, 'life_hours', true, 'ISO 3408-5'),
      v('n_perm', 'Permissible speed', 'İzin verilen devir', s.r.permissibleSpeed_rpm, 'rpm', true),
      v('F_perm', 'Permissible axial load', 'İzin verilen eksenel yük', s.r.permissibleAxialLoad_n, 'force_n', true),
      // margins are explicit ratios of the engine's own limits to the operating point
      v('speed_margin', 'Speed margin n_perm/n', 'Devir payı n_izin/n', b.speed_rpm > 0 ? s.r.permissibleSpeed_rpm / b.speed_rpm : 99, 'safety_factor', true),
      v('buckling_margin', 'Buckling margin F_perm/F', 'Burkulma payı F_izin/F', b.axialLoad_n > 0 ? s.r.permissibleAxialLoad_n / b.axialLoad_n : 99, 'safety_factor', true),
    ],
    checks: [
      { key: 'speed_margin', required: 1, label: { en: 'n ≤ 0.8·n_crit', tr: 'n ≤ 0,8·n_kritik' } },
      { key: 'buckling_margin', required: 1, label: { en: 'F ≤ 0.5·F_Euler', tr: 'F ≤ 0,5·F_Euler' } },
    ],
    aegis: {
      prompt: { en: `Ball screw lead ${b.lead_mm} mm, Ø${b.rootDiameter_mm}, ${b.axialLoad_n} N at ${b.speed_rpm} rpm`, tr: `Bilyalı vida ${b.lead_mm} mm hatve, Ø${b.rootDiameter_mm}, ${b.axialLoad_n} N, ${b.speed_rpm} d/dk` },
      plan: [{ tool: 'engine:ball-screw', args }],
    },
    follow: [
      { key: 'F', unit: 'force_n', label: { en: 'Axial load', tr: 'Eksenel yük' } },
      { key: 'rpm', unit: 'rpm', label: { en: 'Speed', tr: 'Devir' } },
    ],
  };
}

/**
 * Registry for coverage: route → mapping function name and the component that must
 * call it through usePageAdapter (checked against the source by the coverage test).
 */
export const PAGE_ADAPTERS: Record<string, { fn: string; component: string }> = {
  '/gears/': { fn: 'gearsReading', component: 'src/components/modules/mechanical/GearsModule.tsx' },
  '/bearings/': { fn: 'bearingsReading', component: 'src/components/modules/mechanical/BearingsModule.tsx' },
  '/bolt-torque/': { fn: 'boltReading', component: 'src/components/modules/mechanical/FastenerAssemblyModule.tsx' },
  '/advanced-spring/': { fn: 'springReading', component: 'src/components/modules/mechanical/AdvancedSpringModule.tsx' },
  '/welding/': { fn: 'weldingReading', component: 'src/components/modules/mechanical/WeldingModule.tsx' },
  '/fits/': { fn: 'fitsReading', component: 'src/components/modules/mechanical/FitsTolerancesModule.tsx' },
  '/press-fit/': { fn: 'pressFitReading', component: 'src/components/modules/mechanical/FitsTolerancesModule.tsx' },
  '/beam-deflection/': { fn: 'beamReading', component: 'src/components/modules/civil/BeamDeflectionModule.tsx' },
  '/column-buckling/': { fn: 'columnReading', component: 'src/components/modules/mechanical/ColumnBucklingModule.tsx' },
  '/pressure-vessel/': { fn: 'vesselReading', component: 'src/components/modules/mechanical/PressureVesselModule.tsx' },
  '/sheet-metal/': { fn: 'sheetReading', component: 'src/components/modules/mechanical/SheetMetalModule.tsx' },
  '/wire-rope/': { fn: 'wireRopeReading', component: 'src/modules/mechanical/WireRope/index.tsx' },
  '/linear-motion/': { fn: 'ballScrewReading', component: 'src/modules/mechanical/LinearMotion/index.tsx' },
};
