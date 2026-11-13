import { describe, it, expect } from 'vitest';
import { selectNpt, requiredWall, maleMajorAtL4, femaleMajorAtFace } from '@/lib/fastener/nptSelector';
import { NPT_BY_KEY } from '@/lib/fastener/nptStandard';

describe('NPT selector', () => {
  it('pipe: OD 21.3 mm → 1/2 NPT first; 26.7 → 3/4; far sizes rejected with a reason', () => {
    const r = selectNpt({ kind: 'pipe', od: 21.3 });
    expect(r[0].spec.size).toBe('1/2');
    expect(r[0].ok).toBe(true);
    expect(r[0].reason).toBe('pipeMatch');
    expect(selectNpt({ kind: 'pipe', od: 26.7 })[0].spec.size).toBe('3/4');
    const bad = r.find((c) => c.spec.size === '2')!;
    expect(bad.ok).toBe(false);
    expect(bad.reason).toBe('pipeMismatch');
    expect(r.filter((c) => c.ok)).toHaveLength(1);
  });

  it('shaft: largest cone that fits the stock, blank cone dimensions from the table', () => {
    const r = selectNpt({ kind: 'shaft', stockDia: 25 });
    const best = r[0];
    expect(best.ok).toBe(true);
    expect(best.reason).toBe('largestThatFits');
    // 3/4 NPT major at L4 = 25.8 > 25, so 1/2 NPT is the largest that fits 25 mm bar
    expect(best.spec.size).toBe('1/2');
    expect(best.blank!.large).toBeCloseTo(maleMajorAtL4(best.spec), 9);
    expect(best.blank!.large).toBeLessThan(25);
    const tooBig = r.find((c) => c.spec.size === '3/4')!;
    expect(tooBig.ok).toBe(false);
    expect(tooBig.reason).toBe('stockTooSmall');
    // every accepted size really fits
    for (const c of r.filter((x) => x.ok)) expect(maleMajorAtL4(c.spec) + 0.2).toBeLessThanOrEqual(25);
  });

  it('shaft with a through bore: the wall at the small end limits the size', () => {
    const noBore = selectNpt({ kind: 'shaft', stockDia: 40 })[0].spec.size;
    const bored = selectNpt({ kind: 'shaft', stockDia: 40, bore: 14 });
    expect(noBore).toBe('1');
    const b = bored.find((c) => c.ok)!;
    for (const c of bored.filter((x) => x.ok)) expect(c.wall!).toBeGreaterThanOrEqual(c.wallRequired!);
    // the Ø14 bore kills the smallest sizes (minor Ø at E0 ≈ 5…12 mm)
    expect(bored.find((c) => c.spec.size === '1/4')!.ok).toBe(false);
    expect(b.spec.size).toBe('1');
  });

  it('port: largest thread leaving the minimum wall; pressure raises the wall', () => {
    const r = selectNpt({ kind: 'port', bossOd: 40, minWall: 4 });
    const best = r[0];
    expect(best.ok).toBe(true);
    expect(best.wall!).toBeGreaterThanOrEqual(4);
    expect(femaleMajorAtFace(best.spec)).toBeLessThanOrEqual(40 - 8);
    const thick = r.find((c) => c.spec.size === '1-1/4')!;
    expect(thick.ok).toBe(false);
    expect(thick.reason).toBe('wallTooThin');
    // a high-pressure rule asks for more wall than the floor
    const hp = selectNpt({ kind: 'port', bossOd: 40 }, { pressure: 25, yieldStrength: 250 });
    expect(hp[0].wallRequired!).toBeCloseTo(requiredWall(femaleMajorAtFace(hp[0].spec), 25, 250), 6);
    expect(hp[0].wallRequired!).toBeGreaterThan(1.5);
  });

  it('requiredWall follows t = P·D / (2(S + 0.4 P)), S = Re / 1.5', () => {
    const S = 250 / 1.5;
    expect(requiredWall(30, 10, 250)).toBeCloseTo((10 * 30) / (2 * (S + 4)), 12);
  });

  it('uses the standard table (no second copy of dimensions)', () => {
    const c = selectNpt({ kind: 'pipe', od: 21.34 })[0];
    expect(c.spec).toBe(NPT_BY_KEY['1/2 NPT']);
  });
});
