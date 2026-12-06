import { describe, it, expect } from 'vitest';
import type { SchemaInputField, SchemaOutputField } from '@/types/calculator-schema-v2';
import { detentValues, emptyHistory, fieldMessages, nearestDetent, optionLegend, presetsFor, rangeOf, rangeText, recordChange, redoValues, segmentable, undoValues } from '@/design-studio/xr/xrCalcInputs';
import { barFill, calcChecks, checkOf, hasValue, utilText } from '@/design-studio/xr/xrCalcChecks';

const f = (p: Partial<SchemaInputField>): SchemaInputField => ({ key: 'k', label: 'k', unit: 'mm' as never, defaultValue: 10, validation: { required: true }, description: '', ...p });
const o = (p: Partial<SchemaOutputField>): SchemaOutputField => ({ key: 'x', label: 'x', unit: '-' as never, formulaLatex: '', description: '', ...p });

describe('VR input helpers', () => {
  it('ranges and range text', () => {
    expect(rangeOf(f({ validation: { required: true, min: 1, max: 9 } }))).toEqual({ min: 1, max: 9 });
    expect(rangeOf(f({ validation: { required: true, min: 1 } }))).toBeNull();
    expect(rangeText(f({ validation: { required: true, min: 0.5, max: 50 } }))).toBe('0.5 … 50');
    expect(rangeText(f({ validation: { required: true, min: 1 } }))).toBe('≥ 1');
    expect(rangeText(f({}))).toBe('');
  });
  it('detents: schema step when few, else a nice grid incl. both ends', () => {
    expect(detentValues(f({ validation: { required: true, min: 0, max: 5, step: 1 } }))).toEqual([0, 1, 2, 3, 4, 5]);
    const d = detentValues(f({ validation: { required: true, min: 0.5, max: 50 } }))!;
    expect(d[0]).toBe(0.5);
    expect(d[d.length - 1]).toBe(50);
    expect(d.length).toBeLessThanOrEqual(21);
    expect(d).toContain(10);
    expect(nearestDetent([0, 10, 20], 13)).toBe(1);
    expect(detentValues(f({ validation: { required: true, min: 1 } }))).toBeNull();
  });
  it('options', () => {
    expect(optionLegend('Counter-Current Flow (Recommended)')).toBe('Counter-Current Flow');
    expect(segmentable(f({ options: [{ label: 'A', value: 1 }, { label: 'B', value: 2 }] }))).toBe(true);
    expect(segmentable(f({ options: Array.from({ length: 6 }, (_, i) => ({ label: `o${i}`, value: i })) }))).toBe(false);
  });
  it('field messages from schema rules and engine warnings', () => {
    const fld = f({ key: 'z', validation: { required: true, warnings: [{ condition: (v) => v < 17, message: 'Undercut', severity: 'warning', standardRef: 'ISO 21771' }] } });
    expect(fieldMessages(fld, { z: 12 })).toEqual([{ text: 'Undercut', severity: 'warning', standard: 'ISO 21771' }]);
    expect(fieldMessages(fld, { z: 20 }, [{ field: 'z', message: 'Engine says', severity: 'critical' }])).toEqual([{ text: 'Engine says', severity: 'critical' }]);
  });
  it('undo / redo history', () => {
    let h = emptyHistory();
    h = recordChange(h, { a: 1 }, { a: 2 });
    h = recordChange(h, { a: 2 }, { a: 2 });
    expect(h.past).toHaveLength(1);
    const u = undoValues(h, { a: 2 })!;
    expect(u.values).toEqual({ a: 1 });
    const r = redoValues(u.h, u.values)!;
    expect(r.values).toEqual({ a: 2 });
    expect(undoValues(emptyHistory(), {})).toBeNull();
  });
  it('presets: example + newest saved results of this schema', () => {
    const schema = { id: 's1', inputs: [f({ key: 'a' })] } as never;
    const p = presetsFor(schema, { a: 1 }, [
      { name: 'old', type: 'calculation', timestamp: 1, snapshot: { schemaId: 's1', inputs: { a: 5, junk: 3 } } },
      { name: 'new', type: 'calculation', timestamp: 9, snapshot: { schemaId: 's1', inputs: { a: 7 } } },
      { name: 'other', type: 'calculation', timestamp: 5, snapshot: { schemaId: 's2', inputs: { a: 9 } } },
    ]);
    expect(p.map((x) => x.label)).toEqual(['Example', 'new', 'old']);
    expect(p[2].values).toEqual({ a: 5 });
  });
});

describe('VR result checks', () => {
  it('threshold min / max, utilisation %, safety factor', () => {
    expect(checkOf(o({ key: 'SF', warningThreshold: { min: 1.5, message: '' } }), 3)!.util).toBeCloseTo(0.5);
    expect(checkOf(o({ key: 's', unit: 'MPa' as never, warningThreshold: { max: 200, message: '' } }), 250)!.pass).toBe(false);
    expect(checkOf(o({ key: 'speedUtilization', unit: '%' as never }), 41)!.util).toBeCloseTo(0.41);
    const sf = checkOf(o({ key: 'breakingSafety', label: 'Breaking Safety Factor' }), 25)!;
    expect(sf.basis).toBe('safety');
    expect(sf.util).toBeCloseTo(0.04);
    expect(checkOf(o({ key: 'ratio' }), 3)).toBeNull();
    expect(checkOf(o({ key: 'undercut', label: 'Undercut Safety' }), 1)).toBeNull();
    expect(checkOf(o({ key: 'SF' }), NaN)).toBeNull();
  });
  it('governing check and overall pass', () => {
    const s = calcChecks({ outputs: [o({ key: 'SF' }), o({ key: 'usage', unit: '%' as never })] }, { outputs: { SF: { value: 2 }, usage: { value: 133 } } });
    expect(s.checks).toHaveLength(2);
    expect(s.governing).toBe(1);
    expect(s.pass).toBe(false);
    expect(utilText(1.33)).toBe('133 %');
    expect(barFill(2)).toBe(1);
    expect(hasValue('—')).toBe(false);
  });
});
