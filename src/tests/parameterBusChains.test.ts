/**
 * Parameter-bus chains, headless:
 *   shaft engine → bus → FEA load mapping (N·m → N·mm remote moment)
 *   cylinder engine (calculator result) → bus → Flow "bus read" → column buckling → report payload
 *   Flow "bus write" → bus → AeGiS page context
 */
import { describe, it, expect, beforeEach, beforeAll } from 'vitest';
import { clearBus, read, listLinks, consume } from '@/system/parameterBus';
import { getSchema } from '@/flow/nodes/Registry';
import { getRetriever } from '@/lib/ai/planner/agent';
import { executeStep } from '@/lib/ai/tools/executor';
import { busParamToLoad } from '@/design-studio/analysis/BusLoadsStrip';
import { shaftBusValues, publishShaft, linkShaftTo3D } from '@/modules/mechanical/ShaftDesign/busAdapter';
import { collectPageContext } from '@/lib/ai/copilotEngine';

// warm the capability index once (it loads every registry; slow when the whole suite runs)
beforeAll(async () => {
  const { getRetriever } = await import('@/lib/ai/planner/agent');
  await getRetriever();
}, 120000);

beforeEach(() => clearBus());

describe('bus chains', () => {
  it('shaft → 3D link → FEA loads', async () => {
    const r = await getRetriever();
    await executeStep(r.byId.get('engine:shaft')!, { tool: 'engine:shaft', args: { d: 45, T: 250, F: 3000 } }, '');
    linkShaftTo3D();
    const T = read('shaft.torque', 'torque_nm')!;
    const F = read('shaft.radial_force', 'force_n')!;
    expect(busParamToLoad(T)).toEqual({ kind: 'remote', moment: [250000, 0, 0], force: [0, 0, 0] });
    expect(busParamToLoad(F)).toEqual({ kind: 'force', force: [0, -3000, 0] });
    consume('shaft.torque', 'torque_nm', 'fea', { en: 'FEA load', tr: 'FEA yükü' });
    const consumers = listLinks().map((l) => `${l.key}→${l.consumer}`);
    expect(consumers).toEqual(expect.arrayContaining(['shaft.d_max→design-studio', 'shaft.torque→fea']));
  });

  it('cylinder result → Flow bus-read → column buckling → report payload', async () => {
    const r = await getRetriever();
    await executeStep(r.byId.get('engine:cylinder')!, { tool: 'engine:cylinder', args: { D: 80, d: 45, stroke: 600, p: 16 } }, '');
    const busRead = getSchema('bus-read-force-n')!;
    const got = busRead.compute({ key: 'cylinder.push_force' }) as { value: number; source: string };
    expect(got.value).toBeGreaterThan(70000);
    expect(got.source).toMatch(/aegis/);
    const col = getSchema('mech-column-buckling')!;
    const out = col.compute({ ...Object.fromEntries(col.inputs.map((p) => [p.id, p.defaultValue])), P: got.value }) as Record<string, unknown>;
    expect(typeof out.safety_factor).toBe('number');
    expect(out.report_payload).toBeTruthy();
    // a wrong-unit read is refused (no implicit conversion)
    expect(getSchema('bus-read-torque-nm')!.validate({ key: 'cylinder.push_force' }).valid).toBe(false);
  });

  it('Flow bus-write publishes; AeGiS sees it as page context', () => {
    getSchema('bus-write-safety-factor')!.compute({ key: 'flow.sf_gear', value: 1.8 });
    expect(read('flow.sf_gear', 'safety_factor')?.value).toBe(1.8);
    expect(collectPageContext()).toMatch(/flow\.sf_gear = 1\.8/);
  });

  it('/shafts store values map to the bus', () => {
    const v = shaftBusValues({
      segments: [
        { id: 'a', segmentIndex: 0, length: 50, diameter: 35, shoulderFilletRadius: 1, toleranceGrade: 'k6', features: [] },
        { id: 'b', segmentIndex: 1, length: 200, diameter: 45, shoulderFilletRadius: 1, toleranceGrade: 'h9', features: [] },
      ],
      supportAPos: 25,
      radialLoads: [{ id: 'f', position: 120, forceN: -1800 }],
      torque: { torqueNm: 90, inputPosition: 100, outputPosition: 240 },
      operatingRpm: 960,
      materialId: 'c45',
      result: { minSafetyFactor: 2.4, supportReactions: { RaN: 900, RbN: 900 } } as never,
    })!;
    expect(v).toMatchObject({ d: 35, dBody: 45, L: 250, T: 90, F: 1800, rpm: 960 });
    publishShaft(v, 'shafts');
    expect(read('shaft.d_journal', 'diameter_mm')?.source).toBe('shafts');
  });
});
