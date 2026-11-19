import { describe, expect, it } from 'vitest';
import {
  DEFAULT_XR_SETTINGS,
  autoQualityStep,
  cycle,
  decayVignette,
  originHeight,
  parseSettings,
  pickRefreshRate,
  sanitizeSettings,
  seatedOffsetFor,
  TURN_STEPS,
} from '@/design-studio/xr/xrSettings';
import { angleDeg, explodeOffsets } from '@/design-studio/xr/xrMath';

describe('VR comfort settings', () => {
  it('falls back to defaults for missing, broken or foreign data', () => {
    expect(parseSettings(null)).toEqual(DEFAULT_XR_SETTINGS);
    expect(parseSettings('{not json')).toEqual(DEFAULT_XR_SETTINGS);
    const s = sanitizeSettings({ handedness: 'both', turn: 33, uiScale: 9, seatedOffsetM: 99, vignette: 'yes', refresh: 90, msaa: false });
    expect(s.handedness).toBe('right');
    expect(s.turn).toBe(30);
    expect(s.uiScale).toBe(DEFAULT_XR_SETTINGS.uiScale);
    expect(s.seatedOffsetM).toBe(1.2); // clamped
    expect(s.vignette).toBe(true);
    expect(s.refresh).toBe(90); // valid values survive
    expect(s.msaa).toBe(false);
  });

  it('cycles through option lists', () => {
    expect(cycle(TURN_STEPS, 30)).toBe(45);
    expect(cycle(TURN_STEPS, 0)).toBe(15);
  });

  it('picks the refresh rate from what the headset offers', () => {
    const quest3 = [72, 80, 90, 120];
    expect(pickRefreshRate(quest3, 72)).toBe(72);
    expect(pickRefreshRate(quest3, 90)).toBe(90);
    expect(pickRefreshRate(quest3, 0)).toBe(120);
    expect(pickRefreshRate([60, 72, 80], 90)).toBe(80); // best below 90
    expect(pickRefreshRate([60], 72)).toBe(60); // nothing ≥ 72: highest offered
    expect(pickRefreshRate([], 90)).toBe(false);
  });

  it('computes the seated height offset and origin lift', () => {
    expect(seatedOffsetFor(1.2)).toBe(0.4);
    expect(seatedOffsetFor(1.6)).toBe(0);
    expect(seatedOffsetFor(0)).toBe(0);
    expect(seatedOffsetFor(0.1)).toBe(1.2); // clamped
    expect(originHeight({ posture: 'standing', seatedOffsetM: 0.4 })).toBe(0);
    expect(originHeight({ posture: 'seated', seatedOffsetM: 0.4 })).toBe(0.4);
  });

  it('raises foveation only after sustained frame drops', () => {
    expect(autoQualityStep(60, 72, 0, 1, 4)).toBeNull(); // not long enough
    expect(autoQualityStep(60, 72, 0, 4, 4)).toBe(0.5);
    expect(autoQualityStep(60, 72, 0.5, 4, 4)).toBe(1);
    expect(autoQualityStep(60, 72, 1, 4, 4)).toBeNull(); // already at max
    expect(autoQualityStep(70, 72, 0, 9, 4)).toBeNull(); // ≥ 85 % of target
  });

  it('fades the vignette out', () => {
    expect(decayVignette(1, 0.35)).toBeCloseTo(0, 6);
    expect(decayVignette(0.2, 1)).toBe(0);
  });
});

describe('VR measuring and exploded view', () => {
  it('measures the angle at the vertex', () => {
    expect(angleDeg([1, 0, 0], [0, 0, 0], [0, 1, 0])).toBeCloseTo(90, 9);
    expect(angleDeg([1, 0, 0], [0, 0, 0], [1, 1, 0])).toBeCloseTo(45, 9);
    expect(angleDeg([1, 0, 0], [0, 0, 0], [-1, 0, 0])).toBeCloseTo(180, 9);
    expect(angleDeg([0, 0, 0], [0, 0, 0], [1, 0, 0])).toBeNull();
  });

  it('explodes parts radially from their centroid (view only)', () => {
    const off = explodeOffsets(
      [
        { id: 'a', p: [-10, 0, 0] },
        { id: 'b', p: [10, 0, 0] },
      ],
      0.5,
    );
    expect(off.a).toEqual([-5, 0, 0]);
    expect(off.b).toEqual([5, 0, 0]);
    expect(explodeOffsets([{ id: 'a', p: [1, 2, 3] }], 0)).toEqual({});
    // stacked at the centroid: spread vertically by index
    const stacked = explodeOffsets(
      [
        { id: 'a', p: [0, 0, 0] },
        { id: 'b', p: [0, 0, 0] },
      ],
      1,
    );
    expect(stacked.a[1]).toBeLessThan(0);
    expect(stacked.b[1]).toBeGreaterThan(0);
  });
});
