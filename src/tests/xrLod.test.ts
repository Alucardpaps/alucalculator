import { describe, expect, it } from 'vitest';
import { planLod, sampleIndices } from '@/design-studio/xr/xrLod';

describe('hologram triangle budget', () => {
  it('keeps small parts full and turns heavy ones into proxies', () => {
    // a 900k-triangle gear among small plates
    expect(planLod([12, 900_000, 500, 2_000], 60_000, 15_000)).toEqual(['full', 'proxy', 'full', 'full']);
  });
  it('respects the total budget smallest-first', () => {
    expect(planLod([10_000, 10_000, 10_000], 25_000, 15_000)).toEqual(['full', 'full', 'proxy']);
  });
  it('samples evenly and never more than asked', () => {
    expect(sampleIndices(5, 10)).toEqual([0, 1, 2, 3, 4]);
    const s = sampleIndices(10_000, 100);
    expect(s).toHaveLength(100);
    expect(s[0]).toBe(0);
    expect(s[99]).toBeLessThan(10_000);
  });
});
