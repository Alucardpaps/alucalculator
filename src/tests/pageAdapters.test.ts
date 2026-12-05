/**
 * Page adapters: each priority page sent to Flow shows the page's own key result.
 *
 * The page's numbers are computed with the page's own engine and default inputs (the
 * gears page hook is rendered server-side), mapped with the page adapter, and then:
 *   - the Flow engine node prefilled from the reading must reproduce the key result
 *     (same engine — gears, bearings, VDI 2230 bolts, EN 13906 springs, ISO 286 fits);
 *   - the page's judged results (bus-read → val-sf-check → report) must give the page's
 *     PASS/FAIL, also for pages with their own engine (welding, press fit).
 * Plus the opt-in follow rule (same unit only, never itself, no loops).
 */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import React from 'react';
import { renderToString } from 'react-dom/server';
import { getSchema } from '@/flow/nodes/Registry';
import { clearBus, publish, parameterBusStore } from '@/system/parameterBus';
import { publishPageReading, followUpdates, pageKey, type PageReading } from '@/lib/ai/pageAdapter';
import { gearsReading, bearingsReading, boltReading, springReading, fitsReading, pressFitReading, weldingReading, PAGE_ADAPTERS } from '@/lib/ai/pageAdapters';
import { flowFileFor } from '@/lib/ai/moduleAdapters';
import { useDriveTrainCalculator } from '@/hooks/useDriveTrainCalculator';
import { GEAR_MATERIALS } from '@/data/gearsData';
import { BEARING_CATALOG, calculateBearingLife } from '@/data/skfBearings';
import { analyzeBearingLife } from '@/lib/mechanical/bearingLifeEngine';
import { computeBoltAssembly } from '@/lib/fastener/sharedEngine';
import { calculateHelicalSpring } from '@/data/mechanical/springStandards';
import { calculateFit } from '@/lib/engine/iso286';
import { calculatePressFit } from '@/lib/calculations/pressFit';
import { readFileSync } from 'fs';
import path from 'path';

// warm the capability index once (it loads every registry; slow when the whole suite runs)
beforeAll(async () => {
  const { getRetriever } = await import('@/lib/ai/planner/agent');
  await getRetriever();
}, 120000);

beforeEach(() => clearBus());

const near = (a: number, b: number, rel = 1e-6) => Math.abs(a - b) <= rel * Math.max(1, Math.abs(b));

/** run the reading's Flow node exactly as Flow would (inputs merged over port defaults) */
function runFlowNode(r: PageReading): Record<string, unknown> {
  const s = getSchema(r.flow!.nodeId)!;
  const inp: Record<string, unknown> = {};
  for (const p of s.inputs) inp[p.id] = r.flow!.inputs[p.id] !== undefined ? r.flow!.inputs[p.id] : p.defaultValue;
  expect(s.validate(inp).valid, `${s.id}: ${s.validate(inp).errors.join('; ')}`).toBe(true);
  return s.compute(inp) as Record<string, unknown>;
}

/** the page's judged checks through bus-read → val-sf-check: same PASS/FAIL as the page */
function checkVerdicts(r: PageReading): Array<{ key: string; page: boolean; flow: boolean }> {
  publishPageReading(r);
  const read = getSchema('bus-read-safety-factor')!;
  const chk = getSchema('val-sf-check')!;
  return (r.checks ?? []).map((c) => {
    const pageVal = r.values.find((v) => v.key === c.key)!.value as number;
    const got = read.compute({ key: pageKey(r.route, c.key) }) as { value: number };
    expect(got.value).toBe(pageVal);
    const out = chk.compute({ sf: got.value, required: c.required }) as { pass: boolean };
    return { key: c.key, page: pageVal >= c.required, flow: out.pass };
  });
}

describe('priority-1 pages → Flow carry the on-screen result', () => {
  it('/gears: Flow ISO 6336 node reproduces S_F and S_H; report verdict = page', () => {
    let hook: ReturnType<typeof useDriveTrainCalculator> | null = null;
    const Probe = () => {
      hook = useDriveTrainCalculator();
      return null;
    };
    renderToString(React.createElement(Probe));
    const h = hook!;
    const material = GEAR_MATERIALS.find((m) => m.name === h.materialName) ?? GEAR_MATERIALS[0];
    const r = gearsReading({
      meshType: h.meshType, gearModule: h.gearModule, z1: h.z1, z2: h.z2, helixAngle: h.helixAngle, pressureAngle: h.pressureAngle,
      faceWidth: h.faceWidth, x1: h.x1, x2: h.x2, power: h.motor.power, motorSpeed: h.motorSpeed, motorTorque: h.motorTorque,
      material: { name: material.name, sigma_Hlim: material.sigma_Hlim, sigma_Flim: material.sigma_Flim },
      results: h.results as never,
    });
    expect(r.values.find((v) => v.key === 'torque')!.value).toBeGreaterThan(0); // not the node default 0
    const out = runFlowNode(r) as { SF: number; SH: number };
    expect(out.SF).toBeCloseTo(h.results.SF_bending, 2); // node rounds to 3 decimals
    expect(out.SH).toBeCloseTo(h.results.SF_contact, 2);
    for (const c of checkVerdicts(r)) expect(c.flow, c.key).toBe(c.page);
  });

  it('/bearings: Flow ISO 281 node reproduces Lnm; 3D block gets the page bearing size', () => {
    const b = BEARING_CATALOG.find((x) => x.code === '6204')!;
    const [fr, fa, rpm, rel, nu, ec] = [5000, 1000, 3000, 90, 20, 0.55];
    const life = calculateBearingLife(b, fr / 1000, fa / 1000, rpm, rel);
    const iso = analyzeBearingLife({ bearing: b, fr: fr / 1000, fa: fa / 1000, rpm, reliability: rel, baseViscosity: nu, contamination: ec });
    const Lnm = iso.Lna ?? life.Lna;
    const r = bearingsReading({ code: b.code, d: b.d, D: b.D, B: b.B, fr, fa, rpm, reliability: rel, viscosity: nu, ec, life, Lnm });
    const out = runFlowNode(r) as { Lnm: number; L10h: number };
    expect(near(out.Lnm, Lnm, 1e-3)).toBe(true);
    expect(r.block).toEqual({ blockId: 'dyn_skf_bearing', params: { d: b.d, D: b.D, B: b.B } });
    for (const c of checkVerdicts(r)) expect(c.flow, c.key).toBe(c.page);
  });

  it('/bolt-torque: Flow VDI 2230 node reproduces MA and FM,max with the page settings (proof stress)', () => {
    const p = { threadStandard: 'Metric Coarse', size: 'M12', grade: '8.8', muThread: 0.14, muHead: 0.14, yieldUtilization: 70, alphaA: 1.6, clampedMaterialId: 'steel_s235', useProof: true, length: 50 };
    const res = computeBoltAssembly({ threadStandard: 'Metric Coarse', size: p.size, customDia: 12, pitch: 1.75, grade: p.grade, muThread: p.muThread, muHead: p.muHead, yieldUtilization: p.yieldUtilization, clearanceSeries: 'normal', useProofStress: p.useProof, length: p.length, boltType: 'hex_bolt', clampedMaterialId: p.clampedMaterialId, alphaA: p.alphaA } as never);
    const r = boltReading({ ...p, results: res as never });
    const out = runFlowNode(r) as { MA: number; FM_max: number };
    expect(out.MA).toBeCloseTo(res.MA, 1);
    expect(out.FM_max).toBeCloseTo(res.Fm_max * 1000, -1);
    expect(r.aegis!.plan[0].tool).toBe('flow:mech-vdi2230-preload');
    for (const c of checkVerdicts(r)) expect(c.flow, c.key).toBe(c.page);
  });

  it('/advanced-spring: Flow EN 13906-1 node reproduces the static safety', () => {
    const p = { springKind: 'compression', d: 4.5, Dm: 32, L0: 75, n: 7.5, F1: 120, F2: 480, materialId: 'en10270-1-sh', endType: 'squared_ground' };
    const spring = calculateHelicalSpring({ springKind: 'compression', wireDiameter: p.d, meanDiameter: p.Dm, freeLength: p.L0, activeCoils: p.n, endType: p.endType, hookType: 'german', appliedForce1: p.F1, appliedForce2: p.F2, materialId: p.materialId, customShearModulus: 80000, customTensileStrength: 1700, toleranceGrade: 2, operatingTemp: 20, isShotPeened: false, windingDirection: 'right' } as never);
    const r = springReading({ ...p, spring: spring as never });
    const out = runFlowNode(r) as { SF_static: number };
    expect(out.SF_static).toBeCloseTo((spring as { SF_static: number }).SF_static, 2);
    for (const c of checkVerdicts(r)) expect(c.flow, c.key).toBe(c.page);
  });

  it('/fits: Flow ISO 286 node reproduces the clearances', () => {
    const f = calculateFit(50, 'H', 7, 'g', 6) as { maxClearance: number; minClearance: number; fitType: string };
    const r = fitsReading({ route: '/fits/', nominal: 50, holeStr: 'H7', shaftStr: 'g6', fitType: f.fitType, maxClearance: f.maxClearance, minClearance: f.minClearance });
    const out = runFlowNode(r) as { max_clearance: number; min_clearance: number };
    expect(out.max_clearance).toBeCloseTo(f.maxClearance, 6);
    expect(out.min_clearance).toBeCloseTo(f.minClearance, 6);
  });

  it('/press-fit and /welding (page engines): Flow verdicts are the page verdicts, also when failing', () => {
    const pf = calculatePressFit({ contactDiameter: 50, contactLength: 60, hubOuterDiameter: 100, shaftInnerDiameter: 0, tolerancePair: 'H7/s6', customInterferenceUm: 45, hubMaterialId: 'steel', shaftMaterialId: 'steel', assemblyMethod: 'thermal_shrink', operatingTorque: 450, operatingAxialForce: 0 } as never);
    const r1 = pressFitReading({ route: '/press-fit/', contactDia: 50, contactLength: 60, hubOuterDia: 100, tolerancePair: 'H7/s6', torque: 450, axialForce: 0, r: pf as never });
    for (const c of checkVerdicts(r1)) expect(c.flow, c.key).toBe(c.page);
    const failing = weldingReading({ jointType: 'fillet', legSize: 3, thickness: 10, length: 40, loadParallel: 90000, loadTransverse: 0, results: { a_throat: 2.1, stress: 530, safetyFactor: 0.62 } });
    const v = checkVerdicts(failing);
    expect(v).toEqual([{ key: 'sf', page: false, flow: false }]);
  });

  it('the Flow graph wires page checks into the report and the engine node next to it', () => {
    const f = flowFileFor('mech-iso281-bearing', { code: '6204', Fr: 5000 }, 'Bearing', [{ busKey: 'page.bearings.s0', value: 2.3, required: 1, label: 's0' }])!;
    expect(f.nodes.map((n) => n.data.schemaId)).toEqual(['mech-iso281-bearing', 'bus-read-safety-factor', 'val-sf-check', 'export-pdf-report']);
    expect(f.edges.map((e) => `${e.source}.${e.sourceHandle}→${e.target}.${e.targetHandle}`)).toEqual([
      'aegis-r0.value→aegis-c0.sf',
      'aegis-c0.validation_report→aegis-rep.validation_report',
      'aegis-n1.report_payload→aegis-rep.report_payload',
    ]);
  });
});

describe('follow linked values (opt-in, same unit, no loops)', () => {
  const reading = (Fr: number): PageReading => ({
    route: '/bearings/', title: { en: 'B', tr: 'B' },
    values: [{ key: 'Fr', label: { en: 'Fr', tr: 'Fr' }, value: Fr, unit: 'force_n' }],
    follow: [{ key: 'Fr', unit: 'force_n', label: { en: 'Fr', tr: 'Fr' } }],
  });
  it('takes the linked value once; nothing when equal; refuses other units and itself', () => {
    publish({ key: 'shaft.reaction_a', value: 1340.5, unit: 'force_n', label: { en: 'A', tr: 'A' }, source: 'shafts', verified: true });
    publish({ key: 'shaft.torque', value: 120, unit: 'torque_nm', label: { en: 'T', tr: 'T' }, source: 'shafts', verified: true });
    const params = parameterBusStore.getState().params;
    expect(followUpdates(reading(5000), { Fr: 'shaft.reaction_a' }, params)).toEqual([{ key: 'Fr', value: 1340.5 }]);
    expect(followUpdates(reading(1340.5), { Fr: 'shaft.reaction_a' }, params)).toEqual([]); // converged: no loop
    expect(followUpdates(reading(5000), { Fr: 'shaft.torque' }, params)).toEqual([]); // N·m never becomes N
    publishPageReading(reading(5000));
    expect(followUpdates(reading(4000), { Fr: 'page.bearings.Fr' }, parameterBusStore.getState().params)).toEqual([]); // not itself
  });
});

describe('every registered page adapter is mounted by its page', () => {
  it('the component calls usePageAdapter with the registered mapping', () => {
    for (const [route, a] of Object.entries(PAGE_ADAPTERS)) {
      const src = readFileSync(path.resolve(__dirname, '../..', a.component), 'utf8');
      expect(src.includes('usePageAdapter('), route).toBe(true);
      expect(src.includes(`${a.fn}(`), route).toBe(true);
    }
  });
});

describe('wire rope and ball screw: engine tools + live readings', () => {
  it('engine:wire-rope and engine:ball-screw run the page engines; readings judge with the page limits', async () => {
    const { executeStep } = await import('@/lib/ai/tools/executor');
    const { getRetriever } = await import('@/lib/ai/planner/agent');
    const { wireRopeReading, ballScrewReading } = await import('@/lib/ai/pageAdapters');
    const { calculateHoistRope } = await import('@/modules/mechanical/WireRope/engine');
    const { DEFAULT_HOIST } = await import('@/modules/mechanical/WireRope/store');
    const { calculateBallScrew } = await import('@/modules/mechanical/LinearMotion/engine');
    const { DEFAULT_BALL_SCREW } = await import('@/modules/mechanical/LinearMotion/store');
    const ret = await getRetriever();
    const rope = await executeStep(ret.byId.get('engine:wire-rope')!, { tool: 'engine:wire-rope', args: { load: DEFAULT_HOIST.load_kg, d: DEFAULT_HOIST.ropeDiameter_mm, falls: DEFAULT_HOIST.falls, group: DEFAULT_HOIST.group } }, '');
    const page = calculateHoistRope(DEFAULT_HOIST).result;
    expect(rope.facts.find((f) => f.key === 'rope.safety')!.value).toBeCloseTo(page.actualSafetyFactor, 9);
    const rr = wireRopeReading({ hoist: DEFAULT_HOIST, r: page });
    for (const c of checkVerdicts(rr)) expect(c.flow, c.key).toBe(c.page);
    const screw = await executeStep(ret.byId.get('engine:ball-screw')!, { tool: 'engine:ball-screw', args: rr ? { lead: 10, d: 20, F: 5000, rpm: 1000, Ca: 25000, L: 1000 } : {} }, '');
    const pageScrew = calculateBallScrew(DEFAULT_BALL_SCREW).result;
    expect(screw.facts.find((f) => f.key === 'screw.life_h')!.value).toBeCloseTo(pageScrew.life_h, 6);
    const br = ballScrewReading({ b: DEFAULT_BALL_SCREW, r: pageScrew });
    for (const c of checkVerdicts(br)) expect(c.flow, c.key).toBe(c.page);
    expect((await quickRouteTool('5 t vinç için tel halat 4 donam 14 mm halat'))).toBe('engine:wire-rope');
  }, 60000);
});

async function quickRouteTool(q: string) {
  const { quickRoute } = await import('@/lib/ai/planner/agent');
  return (await quickRoute(q)).top?.id;
}
