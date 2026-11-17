import { describe, it, expect } from 'vitest';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import { renderability, defaultValues, evaluateForm, stepFor, clampToField, fieldKind } from '@/design-studio/xr/xrCalcForm';
import type { CalculatorSchemaV2, SchemaInputField } from '@/types/calculator-schema-v2';

describe('generic VR calculator form over every registry schema', () => {
  it('classifies each registered calculator (renderable or with an honest reason)', async () => {
    const report: Record<string, string> = {};
    for (const [key, entry] of Object.entries(CALCULATOR_REGISTRY_V2)) {
      const mod = (await entry.loader()) as { default?: unknown };
      const r = renderability(mod.default ?? mod);
      report[key] = r.ok ? 'ok' : `${r.reason}${r.detail ? ` (${r.detail})` : ''}`;
    }
    const ok = Object.values(report).filter((v) => v === 'ok').length;
    // printed for the hand-over report; the assertion is that every entry got a verdict
    console.info(`[xrCalcForm] renderable ${ok}/${Object.keys(report).length}`, JSON.stringify(Object.fromEntries(Object.entries(report).filter(([, v]) => v !== 'ok'))));
    expect(Object.keys(report).length).toBe(Object.keys(CALCULATOR_REGISTRY_V2).length);
    expect(ok).toBeGreaterThan(0);
  }, 60000);

  it('evaluates bolt-stress through the schema engine with defaults', async () => {
    const schema = ((await CALCULATOR_REGISTRY_V2['bolt-stress'].loader()) as { default: CalculatorSchemaV2 }).default;
    const r = evaluateForm(schema, defaultValues(schema));
    expect(r.ok).toBe(true);
    const sigma = r.outputs.find((o) => o.key === 'tensileStress');
    expect(sigma).toBeDefined();
    expect(Number(sigma!.text)).toBeGreaterThan(0);
  });
});

describe('form helpers', () => {
  const f = (p: Partial<SchemaInputField>): SchemaInputField => ({ key: 'k', label: 'k', unit: 'mm' as never, defaultValue: 10, validation: { required: true }, description: '', ...p });
  it('nice steps and clamping', () => {
    expect(stepFor(f({ validation: { required: true, step: 0.25 } }), 3)).toBe(0.25);
    expect(stepFor(f({ validation: { required: true, min: 0, max: 100 } }), 3)).toBe(1);
    expect(stepFor(f({ validation: { required: true, min: 0, max: 5000 } }), 3)).toBe(50);
    expect(stepFor(f({}), 200)).toBe(10);
    expect(clampToField(f({ validation: { required: true, min: 1, max: 9 } }), 12)).toBe(9);
    expect(fieldKind(f({ options: [{ label: 'a', value: 1 }] }))).toBe('option');
    expect(fieldKind(f({ defaultValue: 'text' }))).toBe('unsupported');
  });
});
