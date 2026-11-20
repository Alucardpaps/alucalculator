import { describe, it, expect } from 'vitest';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { defaultValues, evaluateForm } from '@/design-studio/xr/xrCalcForm';
import { flattenRows, groupInputs, keypadPress, paginateRows, parseKeypadValue } from '@/design-studio/xr/xrKeypad';
import {
  MAX_TRIANGLES,
  beamExaggeration,
  beamParams,
  boltParams,
  buildBeam,
  buildBolt,
  buildFamily,
  buildGear,
  buildShaft,
  buildSpring,
  detectFamily,
  extractSeries,
  gearParams,
  outputNumbers,
  resultVerdict,
  springParams,
  triangleCount,
  vertexCount,
  visualKey,
} from '@/design-studio/xr/xrCalcVisualGeo';

describe('family detection', () => {
  it('maps real registry keys to a model family', () => {
    const fam = (k: string) => detectFamily(k, CALCULATOR_REGISTRY_V2[k] ? k : '', CALCULATOR_REGISTRY_V2[k]?.metadata.category, CALCULATOR_REGISTRY_V2[k]?.metadata.title);
    expect(fam('gear-spur')).toBe('gear');
    expect(fam('planetary-gear')).toBe('gear');
    expect(fam('worm-gear')).toBe('gear');
    expect(fam('agma-gear-analysis')).toBe('gear');
    expect(fam('spring-design')).toBe('spring');
    expect(fam('bolt-stress')).toBe('bolt');
    expect(fam('fasteners')).toBe('bolt');
    expect(fam('thread-geometry')).toBe('bolt');
    expect(fam('beam-deflection')).toBe('beam');
    expect(fam('sfd-bmd-academic')).toBe('beam');
    expect(fam('torsion-shaft')).toBe('shaft');
    expect(fam('shaft-design')).toBe('shaft');
    expect(fam('ohms-law')).toBe('none');
    expect(fam('vat-calculator')).toBe('none');
  });
});

describe('keypad', () => {
  const press = (keys: string[]) => keys.reduce((b, k) => keypadPress(b, k as never), '');
  it('builds numbers key by key', () => {
    expect(press(['1', '2', '.', '5'])).toBe('12.5');
    expect(press(['.', '5'])).toBe('0.5');
    expect(press(['1', '.', '2', '.', '3'])).toBe('1.23');
    expect(press(['0', '7'])).toBe('7');
    expect(press(['5', '±'])).toBe('-5');
    expect(press(['5', '±', '±'])).toBe('5');
    expect(press(['1', '2', '⌫'])).toBe('1');
    expect(press(['1', '2', 'C'])).toBe('');
  });
  it('parses and clamps', () => {
    expect(parseKeypadValue('12.5')).toBe(12.5);
    expect(parseKeypadValue('150', { min: 1, max: 100 })).toBe(100);
    expect(parseKeypadValue('0.01', { min: 0.1 })).toBe(0.1);
    expect(parseKeypadValue('-3', { min: 0 })).toBe(0);
    expect(parseKeypadValue('7.')).toBe(7);
    expect(parseKeypadValue('')).toBeNull();
    expect(parseKeypadValue('-')).toBeNull();
    expect(parseKeypadValue('abc')).toBeNull();
  });
});

describe('input grouping', () => {
  it('groups by the schema group in first-appearance order, one fallback group otherwise', () => {
    const fields = [{ key: 'a', group: 'geometry' }, { key: 'b', group: 'load' }, { key: 'c', group: 'geometry' }, { key: 'd' }];
    const g = groupInputs(fields);
    expect(g.map((x) => x.group)).toEqual(['geometry', 'load', '']);
    expect(g[0].items.map((f) => f.key)).toEqual(['a', 'c']);
    expect(groupInputs([{ key: 'x' }, { key: 'y' }])).toHaveLength(1);
    const rows = flattenRows(fields);
    expect(rows.filter((r) => r.kind === 'header').map((r) => r.group)).toEqual(['geometry', 'load']);
    expect(flattenRows([{ key: 'x' }]).some((r) => r.kind === 'header')).toBe(false);
  });
  it('paginates without ending a page on a header', () => {
    const fields = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, group: i < 6 ? 'g1' : 'g2' }));
    const pages = paginateRows(flattenRows(fields), 10);
    expect(pages.flat().filter((r) => r.kind === 'field')).toHaveLength(12);
    for (const p of pages) expect(p[p.length - 1].kind).toBe('field');
  });
});

describe('geometry builders', () => {
  it('gear: stays under budget and grows with the tooth count', () => {
    const a = buildGear(gearParams({ m: 3, z1: 12, b: 25 })).body;
    const b = buildGear(gearParams({ m: 3, z1: 24, b: 25 })).body;
    expect(vertexCount(b)).toBeGreaterThan(vertexCount(a));
    for (const z of [12, 24, 60, 200]) expect(triangleCount(buildGear(gearParams({ m: 3, z1: z, b: 25 })).body)).toBeLessThan(MAX_TRIANGLES);
  });
  it('gear is fitted into the 0.3 m desk box and rests on the desk', () => {
    const g = buildGear(gearParams({ m: 3, z1: 20, b: 25 }));
    g.body.computeBoundingBox();
    const bb = g.body.boundingBox!;
    expect(Math.max(bb.max.x - bb.min.x, bb.max.y - bb.min.y, bb.max.z - bb.min.z)).toBeLessThanOrEqual(0.3 + 1e-6);
    expect(bb.min.y).toBeCloseTo(0, 6);
    expect(g.accent).not.toBeNull();
  });
  it('spring: more coils → more vertices, bounded', () => {
    const a = buildSpring(springParams({ d: 5, D: 40, Na: 4 })).body;
    const b = buildSpring(springParams({ d: 5, D: 40, Na: 12 })).body;
    expect(vertexCount(b)).toBeGreaterThan(vertexCount(a));
    expect(triangleCount(buildSpring(springParams({ d: 5, D: 40, Na: 40 })).body)).toBeLessThan(MAX_TRIANGLES);
  });
  it('bolt: longer bolt → more thread vertices, bounded', () => {
    const a = buildBolt(boltParams({ diameter: 12, length: 20, pitch: 1.75 })).body;
    const b = buildBolt(boltParams({ diameter: 12, length: 60, pitch: 1.75 })).body;
    expect(vertexCount(b)).toBeGreaterThan(vertexCount(a));
    expect(triangleCount(buildBolt(boltParams({ diameter: 8, length: 1000, pitch: 0.5 })).body)).toBeLessThan(MAX_TRIANGLES);
  });
  it('shaft and beam stay under budget and react to inputs', () => {
    expect(triangleCount(buildShaft({ diameter: 30, length: 300 }).body)).toBeLessThan(MAX_TRIANGLES);
    const box = beamParams({ length: 1000, height: 100, width: 50, webThk: 5, flangeThk: 8, profileType: 2, supportType: 1 });
    const iBeam = { ...box, profile: 'I' as const };
    expect(vertexCount(buildBeam(iBeam).body)).not.toBe(vertexCount(buildBeam(box).body));
    for (const profile of ['I', 'box', 'channel', 'rect'] as const)
      for (const support of ['simple', 'cantilever'] as const) expect(triangleCount(buildBeam({ ...box, profile, support, deflection: 2 }).body)).toBeLessThan(MAX_TRIANGLES);
  });
  it('beam deflection moves the vertices and is exaggerated only when tiny', () => {
    const p = beamParams({ length: 1000, height: 100, width: 50, profileType: 1, supportType: 1 });
    const flat = buildBeam({ ...p, deflection: 0 }).body;
    const sag = buildBeam({ ...p, deflection: 5 }).body;
    expect(Array.from(sag.getAttribute('position').array)).not.toEqual(Array.from(flat.getAttribute('position').array));
    expect(beamExaggeration(0, 1000)).toBe(1);
    expect(beamExaggeration(100, 1000)).toBe(1);
    expect(beamExaggeration(1, 1000)).toBeGreaterThan(1);
  });
  it('visualKey ignores inputs a model does not use', () => {
    expect(visualKey('gear', { m: 3, z1: 20, b: 25, T: 100 })).toBe(visualKey('gear', { m: 3, z1: 20, b: 25, T: 999 }));
    expect(visualKey('gear', { m: 3, z1: 20, b: 25 })).not.toBe(visualKey('gear', { m: 3, z1: 21, b: 25 }));
    expect(buildFamily('none', {})).toBeNull();
  });
});

describe('real schemas', () => {
  it('builds a model under budget from each family default inputs', async () => {
    const report: Record<string, number> = {};
    for (const key of ['gear-spur', 'agma-gear-analysis', 'planetary-gear', 'worm-gear', 'shaft-design', 'torsion-shaft', 'bolt-stress', 'fasteners', 'thread-geometry', 'spring-design', 'beam-deflection', 'sfd-bmd-academic']) {
      const schema = ((await CALCULATOR_REGISTRY_V2[key].loader()) as { default: CalculatorSchemaV2 }).default;
      const values = defaultValues(schema);
      const res = evaluateForm(schema, values);
      const fam = detectFamily(key, schema.id, schema.metadata.category, schema.metadata.title);
      const built = buildFamily(fam, values, outputNumbers(res.outputs));
      expect(built, key).not.toBeNull();
      const tris = triangleCount(built!.body) + (built!.accent ? triangleCount(built!.accent) : 0);
      expect(tris, key).toBeLessThan(MAX_TRIANGLES);
      report[key] = tris;
    }
    console.info('[xrCalcVisuals] triangles', JSON.stringify(report));
  }, 60000);
});

describe('result helpers', () => {
  it('verdict only reflects what the engine reports', () => {
    expect(resultVerdict([{ warn: false }], [])).toBe('ok');
    expect(resultVerdict([{ warn: true }], [])).toBe('warn');
    expect(resultVerdict([{ warn: false }], [{ severity: 'warning' }])).toBe('warn');
    expect(resultVerdict([{ warn: false }], [{ severity: 'critical' }])).toBe('bad');
  });
  it('extracts an array output as a chart series', () => {
    expect(extractSeries(null)).toBeNull();
    expect(extractSeries({ outputs: { a: { value: 3 } } })).toBeNull();
    expect(extractSeries({ outputs: { a: { value: [1, 2, 3, 4] } } })?.points).toEqual([1, 2, 3, 4]);
    expect(extractSeries({ outputs: { a: { value: [{ x: 0, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 3 }] } } })?.points).toEqual([1, 2, 3]);
  });
});
