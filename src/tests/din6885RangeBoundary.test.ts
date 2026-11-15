import { describe, it, expect } from 'vitest';
import { findRangeRow, getKeywayData, DIN_6885 } from '@/data/machiningStandards';
import { getStandardKeywayDimensions } from '@/lib/calculations/keywayConnection';

// machiningStandards.ts documents DIN_6885 as "shaft d1 over-to ranges": min < d ≤ max.
describe('DIN 6885-1 range limits (over min, up to and including max)', () => {
  it.each([
    [22, 6, 3.5],
    [22.01, 8, 4],
    [30, 8, 4],
    [30.01, 10, 5],
    [38, 10, 5],
    [38.01, 12, 5],
  ])('Ø%s → b = %s, t1 = %s', (d, b, t1) => {
    expect(findRangeRow(DIN_6885, d)).toMatchObject({ b, t1 });
    expect(getKeywayData(d)).toMatchObject({ b, t1 });
  });

  it('below the first range and above the last return null', () => {
    expect(findRangeRow(DIN_6885, 6)).toBeNull();
    expect(findRangeRow(DIN_6885, 6.5)!.b).toBe(2);
    expect(findRangeRow(DIN_6885, 500)!.b).toBe(100);
    expect(findRangeRow(DIN_6885, 500.1)).toBeNull();
  });

  it('agrees with the keyway calculator table (keywayConnection.ts) at every limit it covers', () => {
    for (const r of DIN_6885) {
      for (const d of [r.max, r.min + 0.01]) {
        if (d > 230) continue; // the calculator table stops at 230
        const calc = getStandardKeywayDimensions(d);
        expect(findRangeRow(DIN_6885, d)!.b).toBe(calc.b);
      }
    }
  });
});
