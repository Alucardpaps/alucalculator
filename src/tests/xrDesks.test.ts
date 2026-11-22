/**
 * Regression walk over every VR desk: each calculator a desk marks "VR" must load, resolve to a V2 schema,
 * render every input with a VR control, run its defaults through the engine, and its desk model / studio
 * plan must not throw. (Owner report from the headset: "some VR desks don't work".)
 */
import { describe, it, expect } from 'vitest';
import { MODULE_REGISTRY } from '@/config/modules';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { buildStations } from '@/design-studio/xr/xrStations';
import { defaultValues, engineResult, evaluateForm, renderability, schemaFromModule, visibleInputs } from '@/design-studio/xr/xrCalcForm';
import { controlKind } from '@/design-studio/xr/xrCalcInputs';
import { calcChecks } from '@/design-studio/xr/xrCalcChecks';
import { buildFamily, detectFamily, outputNumbers } from '@/design-studio/xr/xrCalcVisualGeo';
import { studioPlan } from '@/design-studio/xr/xrCalcSend';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';

const stations = buildStations(MODULE_REGISTRY as never, CALCULATOR_REGISTRY_V2 as never);
const vrEntries = stations.flatMap((s) => s.entries.filter((e) => e.vr).map((e) => ({ station: s.id, key: e.key, title: e.title })));

describe('VR desks', () => {
  it('the hub has the drafting table and calculator desks, each with VR tools', () => {
    expect(stations.some((s) => s.kind === 'drafting')).toBe(true);
    const calc = stations.filter((s) => s.kind === 'calculators');
    expect(calc.length).toBeGreaterThan(3);
    expect(vrEntries.length).toBeGreaterThan(40);
  });

  it('every tool marked VR at a desk opens as a working VR form', async () => {
    const failures: string[] = [];
    for (const e of vrEntries) {
      const where = `${e.station} → ${e.key}`;
      const entry = CALCULATOR_REGISTRY_V2[e.key];
      if (!entry) {
        failures.push(`${where}: no registry entry`);
        continue;
      }
      let mod: unknown;
      try {
        mod = await entry.loader();
      } catch (err) {
        failures.push(`${where}: loader rejected (${String(err)})`);
        continue;
      }
      const schema = schemaFromModule(mod) as CalculatorSchemaV2;
      const r = renderability(schema);
      if (!r.ok) {
        failures.push(`${where}: ${r.reason}${r.detail ? ` (${r.detail})` : ''}`);
        continue;
      }
      const values = defaultValues(schema);
      for (const f of visibleInputs(schema, values)) if (controlKind(f) === 'unsupported') failures.push(`${where}: field ${f.key} has no VR control`);
      const res = evaluateForm(schema, values);
      if (!res.ok) failures.push(`${where}: engine threw on defaults (${res.error})`);
      try {
        calcChecks(schema, engineResult(schema, values));
        const family = detectFamily(e.key, schema.id, schema.metadata.category, schema.metadata.title);
        const outs = outputNumbers(res.outputs);
        const built = buildFamily(family, values, outs);
        built?.body.dispose();
        built?.accent?.dispose();
        studioPlan(family, values, outs);
      } catch (err) {
        failures.push(`${where}: desk model / checks threw (${String(err)})`);
      }
    }
    expect(failures).toEqual([]);
  }, 120000);

  it('both bearings schema files render (webpack and Vitest resolve the registry import differently)', async () => {
    for (const mod of [await import('@/calculators/schemas-v2/bearings.ts' as string), await import('@/calculators/schemas-v2/bearings.tsx' as string)]) {
      expect(renderability(schemaFromModule(mod)).ok).toBe(true);
    }
  });

  it('a module with only a named schema export still loads', async () => {
    const mod = await CALCULATOR_REGISTRY_V2['column-buckling'].loader();
    expect(renderability(schemaFromModule(mod)).ok).toBe(true);
    expect(schemaFromModule({ columnBucklingSchema: (mod as { default: unknown }).default })).toBe((mod as { default: unknown }).default);
  });
});
