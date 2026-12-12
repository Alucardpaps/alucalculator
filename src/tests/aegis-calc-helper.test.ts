import { describe, expect, it } from 'vitest';
import { buildCalcHelperContext, findSafetyOutput } from '@/lib/ai/calcHelperContext';
import { roamLoop } from '@/components/aegis/AegisRoamingActor';
import { speakable } from '@/hooks/useAegisVoice';

const base = { calculatorId: 'bearing', calculatorName: 'Bearing life', standard: 'ISO 281', language: 'tr' };

describe('AeGiS calc companion context', () => {
  it('finds a safety-factor output by key or label', () => {
    expect(findSafetyOutput([{ key: 'L10h', label: 'Life', value: 2e4 }, { key: 'S0', label: 'Static safety factor', value: 1.6 }])?.key).toBe('S0');
    expect(findSafetyOutput([{ key: 'sf', label: 'x', value: 2 }])?.key).toBe('sf');
    expect(findSafetyOutput([{ key: 'force', label: 'Force', value: 2 }])).toBeUndefined();
  });

  it('is safe only on the engine word: SF present and no warning', () => {
    const c = buildCalcHelperContext({ ...base, outputs: [{ key: 'S0', label: 'S0', value: 1.62 }], warnings: [], formulaTrace: { S0: 'S_0 = C_0 / P_0' } });
    expect(c.status).toBe('safe');
    expect(c.formulaHint).toBe('S_0 = C_0 / P_0');
    expect(c.summaryMessage.tr).toContain('S0 = 1.62');
    expect(c.summaryMessage.tr).toContain('ISO 281');
  });

  it('engine warnings decide; SF below 1 is critical; no SF is neutral', () => {
    const w = buildCalcHelperContext({ ...base, outputs: [{ key: 'S0', label: 'S0', value: 3 }], warnings: [{ message: 'Speed above limit', messageTr: 'Devir sınırın üstünde', severity: 'warning' }] });
    expect(w.status).toBe('warning');
    expect(w.warnings).toEqual(['Devir sınırın üstünde']);
    expect(buildCalcHelperContext({ ...base, outputs: [{ key: 'S0', label: 'S0', value: 0.8 }], warnings: [] }).status).toBe('critical');
    expect(buildCalcHelperContext({ ...base, outputs: [{ key: 'L10h', label: 'Life', value: 1e4 }], warnings: [] }).status).toBe('neutral');
  });
});

describe('AeGiS Mini roaming and voice helpers', () => {
  it('walks a loop outside the parts', () => {
    const parts = [{ position: { x: 0, z: 0 } }, { position: { x: 1000, z: 500 } }];
    const { pts, height } = roamLoop(parts);
    expect(pts).toHaveLength(4);
    for (const p of pts) expect(p.x < 0 || p.x > 100 || p.z < 0 || p.z > 50).toBe(true);
    expect(height).toBeGreaterThan(0);
  });

  it('strips markdown and emoji before speaking', () => {
    expect(speakable('**Merhaba** 🛠️ [link](http://x) `kod`')).toBe('Merhaba link kod');
  });
});
