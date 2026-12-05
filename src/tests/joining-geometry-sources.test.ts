/**
 * Regression tests for joining / sealing geometry against published values.
 *
 * Sources (fetched 2026-12-05):
 *  - ISO 965 6g limits of size (M1.6…M39 coarse): table on https://en.wikipedia.org/wiki/ISO_965
 *  - 6H limits (M3…M36 coarse), ASME B1.13M = ISO 965 M-profile:
 *    https://amesweb.info/Screws/metric-internal-thread-dimensions-chart.aspx
 *  - DIN 471 / DIN 472 (2011, normal type): https://fasten.it/en/Norms/Norm/DIN%20471 and DIN%20472
 *  - DIN 472 Ø100/Ø110 rows: Mädler catalogue page K43_N79 ("like DIN 472:2017")
 *  - ISO 7093-1 large washers: JC Fasteners ISO 7093 data sheet
 *  - EN 14399-4 HV bolts M16/M20/M24: supplier tables (s 27/32/41, e min 29.56/35.03/45.2,
 *    dw min 24.9/29.5/38.0)
 */
import { describe, expect, it } from 'vitest';
import { iso965Limits, iso965Grade6 } from '@/lib/fastener/iso965';
import { iso68Profile } from '@/lib/fastener/iso68';
import { DIN_471, DIN_472, getCirclipData } from '@/data/machiningStandards';
import { getStandardCirclipDIN471 } from '@/modules/mechanical/ShaftDesign/engine';
import { trapezoidalClearance, defaultPitchMm, METRIC_FINE_PITCH, METRIC_COARSE_PITCH } from '@/lib/fastener/threadProfiles';
import { NUT_DIMENSIONS } from '@/data/boltNutStandards';
import { HEAVY_HEX_DATA, SOCKET_CAP_DATA, getBoltHeadDimensions } from '@/data/boltHeadStandards';
import { METRIC_FASTENER_SPECS } from '@/cad/blocks/dynamic/definitions/fastener';

function limits(d: number, p: number) {
  const pr = iso68Profile(d, p);
  return iso965Limits(d, pr.d2, pr.d3, pr.D1, p);
}

describe('ISO 965-2 6g external limits (published table)', () => {
  // [d, P, dMax, dMin, d2Max, d2Min]
  const rows: [number, number, number, number, number, number][] = [
    [1.6, 0.35, 1.581, 1.496, 1.354, 1.291],
    [2, 0.4, 1.981, 1.886, 1.721, 1.654],
    [3, 0.5, 2.98, 2.874, 2.655, 2.58],
    [3.5, 0.6, 3.479, 3.354, 3.089, 3.004],
    [4, 0.7, 3.978, 3.838, 3.523, 3.433],
    [5, 0.8, 4.976, 4.826, 4.456, 4.361],
    [6, 1, 5.974, 5.794, 5.324, 5.212],
    [8, 1.25, 7.972, 7.76, 7.16, 7.042],
    [10, 1.5, 9.968, 9.732, 8.994, 8.862],
    [12, 1.75, 11.966, 11.701, 10.829, 10.679],
    [14, 2, 13.962, 13.682, 12.663, 12.503],
    [16, 2, 15.962, 15.682, 14.663, 14.503],
    [20, 2.5, 19.958, 19.623, 18.334, 18.164],
    [24, 3, 23.952, 23.577, 22.003, 21.803],
    [30, 3.5, 29.947, 29.522, 27.674, 27.462],
    [36, 4, 35.94, 35.465, 33.342, 33.118],
    [39, 4, 38.94, 38.465, 36.342, 36.118],
  ];
  it.each(rows)('M%s×%s', (d, p, dMax, dMin, d2Max, d2Min) => {
    const l = limits(d, p);
    expect(l.dMax).toBeCloseTo(dMax, 3);
    expect(l.dMin).toBeCloseTo(dMin, 3);
    expect(l.d2Max).toBeCloseTo(d2Max, 3);
    expect(l.d2Min).toBeCloseTo(d2Min, 3);
  });
});

describe('ISO 965 6H internal limits (published table)', () => {
  // [d, P, D1min, D1max, D2min, D2max]
  const rows: [number, number, number, number, number, number][] = [
    [3, 0.5, 2.459, 2.599, 2.675, 2.775],
    [4, 0.7, 3.242, 3.422, 3.545, 3.663],
    [5, 0.8, 4.134, 4.334, 4.48, 4.605],
    [6, 1, 4.917, 5.153, 5.35, 5.5],
    [8, 1.25, 6.647, 6.912, 7.188, 7.348],
    [10, 1.5, 8.376, 8.676, 9.026, 9.206],
    [12, 1.75, 10.106, 10.441, 10.863, 11.063],
    [14, 2, 11.835, 12.21, 12.701, 12.913],
    [16, 2, 13.835, 14.21, 14.701, 14.913],
    [20, 2.5, 17.294, 17.744, 18.376, 18.6],
    [24, 3, 20.752, 21.252, 22.051, 22.316],
    [30, 3.5, 26.211, 26.771, 27.727, 28.007],
    [36, 4, 31.67, 32.27, 33.402, 33.702],
  ];
  it.each(rows)('M%s×%s', (d, p, D1min, D1max, D2min, D2max) => {
    const l = limits(d, p);
    expect(l.D1Min).toBeCloseTo(D1min, 3);
    expect(l.D1Max).toBeCloseTo(D1max, 3);
    expect(l.D2Min).toBeCloseTo(D2min, 3);
    expect(l.D2Max).toBeCloseTo(D2max, 3);
    expect(l.verified).toBe(true);
  });

  it('flags pitch/diameter pairs outside the checked tables as unverified', () => {
    expect(iso965Grade6(100, 6).verified).toBe(false);
    expect(iso965Grade6(10, 1.5).verified).toBe(true);
  });
});

describe('DIN 471 / DIN 472 groove diameters (fasten.it DIN 471/472:2011, Mädler DIN 472:2017)', () => {
  const d2Of = (t: typeof DIN_471, d1: number) => t.find((r) => r.d1 === d1)?.d2;
  it.each([
    [145, 141], [150, 145], [155, 150], [160, 155], [170, 165], [175, 170], [180, 175],
    [200, 195], [250, 244], [260, 252], [280, 272], [300, 292],
  ])('DIN 471 d1=%s → d2=%s', (d1, d2) => expect(d2Of(DIN_471, d1)).toBe(d2));

  it.each([
    [100, 103.5], [102, undefined], [108, 112], [110, 114], [120, 124], [140, 144], [150, 155],
    [175, 180], [180, 185], [200, 205], [260, 268], [300, 308],
  ])('DIN 472 d1=%s → d2=%s', (d1, d2) => {
    if (d2 === undefined) return;
    expect(d2Of(DIN_472, d1)).toBe(d2);
  });

  it('groove widths m = s + 0.15 for s ≥ 1.2… and published spot values', () => {
    expect(getCirclipData(30, true)).toMatchObject({ d2: 28.6, m: '1.60', s: '1.50' });
    expect(getCirclipData(47, false)).toMatchObject({ d2: 49.5, m: '1.85', s: '1.75' });
  });

  it('ShaftDesign circlip lookup uses the DIN 471 table, not the proportional fallback', () => {
    // d = 24 and 40 were not in the engine's short table and fell back to a 5 %/4 % depth guess.
    expect(getStandardCirclipDIN471(24)).toMatchObject({ grooveDia: 22.9, grooveWidth: 1.3, thickness: 1.2 });
    expect(getStandardCirclipDIN471(40)).toMatchObject({ grooveDia: 37.5, grooveWidth: 1.85, thickness: 1.75 });
    expect(getStandardCirclipDIN471(160)).toMatchObject({ grooveDia: 155, grooveWidth: 4.15, thickness: 4 });
  });
});

describe('Thread series data', () => {
  it('ISO 2904 trapezoidal crest clearance a_c', () => {
    expect(trapezoidalClearance(1.5)).toBe(0.15);
    expect(trapezoidalClearance(4)).toBe(0.25);
    expect(trapezoidalClearance(6)).toBe(0.5);
    expect(trapezoidalClearance(12)).toBe(0.5);
    expect(trapezoidalClearance(16)).toBe(1.0);
  });
  it('DIN 103 preferred pitches', () => {
    expect(defaultPitchMm('Tr', 8)).toBe(1.5);
    expect(defaultPitchMm('Tr', 20)).toBe(4);
    expect(defaultPitchMm('Tr', 22)).toBe(5);
    expect(defaultPitchMm('Tr', 40)).toBe(7);
    expect(defaultPitchMm('Tr', 60)).toBe(9);
    expect(defaultPitchMm('Tr', 100)).toBe(12);
  });
  it('ISO 262 pitches', () => {
    expect(METRIC_FINE_PITCH[52]).toBe(4);
    expect(METRIC_COARSE_PITCH[60]).toBe(5.5);
    expect(METRIC_COARSE_PITCH[1.4]).toBe(0.3);
  });
  it('ISO 68-1 basic profile (M10×1.5)', () => {
    const pr = iso68Profile(10, 1.5);
    expect(pr.d2).toBeCloseTo(9.026, 3);
    expect(pr.D1).toBeCloseTo(8.376, 3);
    expect(pr.d3).toBeCloseTo(8.160, 3);
  });
});

describe('Nuts, washers, bolts', () => {
  it('ISO 4032 grade B (> M16) nuts use e min = 1.13·s min', () => {
    const e = (size: string) => NUT_DIMENSIONS.find((n) => n.size === size)?.widthCorners;
    expect(e('M16')).toBe(26.75);
    expect(e('M20')).toBe(32.95);
    expect(e('M22')).toBe(37.29);
    expect(e('M24')).toBe(39.55);
    expect(e('M30')).toBe(50.85);
    expect(e('M36')).toBe(60.79);
    expect(e('M42')).toBe(71.3);
  });
  it('ISO 7093-1 large washer thickness', () => {
    expect(METRIC_FASTENER_SPECS.M20.tWasherLarge).toBe(4);
    expect(METRIC_FASTENER_SPECS.M22.tWasherLarge).toBe(5);
    expect(METRIC_FASTENER_SPECS.M24.tWasherLarge).toBe(5);
    expect(METRIC_FASTENER_SPECS.M27.tWasherLarge).toBe(6);
    expect(METRIC_FASTENER_SPECS.M30.tWasherLarge).toBe(6);
    expect(METRIC_FASTENER_SPECS.M30.dWasherLarge).toBe(92);
  });
  it('ISO 7089 / ISO 273 / ISO 4032 spot values', () => {
    expect(METRIC_FASTENER_SPECS.M10).toMatchObject({ dWasher: 20, tWasher: 2, dhClose: 10.5, dhMed: 11, dhFree: 12, mNut: 8.4, sHex: 16 });
    expect(METRIC_FASTENER_SPECS.M20).toMatchObject({ dWasher: 37, tWasher: 3, dhClose: 21, dhMed: 22, dhFree: 24, mNut: 18 });
  });
  it('EN 14399-4 HV bolt heads', () => {
    expect(HEAVY_HEX_DATA.M16).toMatchObject({ s: 27, e: 29.56, dw: 24.9 });
    expect(HEAVY_HEX_DATA.M20).toMatchObject({ s: 32, e: 35.03, dw: 29.5 });
    expect(HEAVY_HEX_DATA.M24).toMatchObject({ s: 41, e: 45.2, dw: 38 });
  });
  it('ISO 4762 socket depth t min', () => {
    expect(SOCKET_CAP_DATA.M24.t).toBe(12);
    expect(SOCKET_CAP_DATA.M30.t).toBe(15.5);
    expect(SOCKET_CAP_DATA.M36.t).toBe(19);
  });
  it('DIN 974-1 row 1 counterbore Ø for ISO 4762 (Strobel "DIN 974-1 series 1" + engineersbible.com)', () => {
    const cb: [string, number][] = [
      ['M3', 6.5], ['M4', 8], ['M5', 10], ['M6', 11], ['M8', 15], ['M10', 18], ['M12', 20],
      ['M16', 26], ['M20', 33], ['M24', 40], ['M36', 58],
    ];
    for (const [size, d] of cb) {
      expect(METRIC_FASTENER_SPECS[size as keyof typeof METRIC_FASTENER_SPECS].cbDia).toBe(d);
      expect(SOCKET_CAP_DATA[size as keyof typeof SOCKET_CAP_DATA].cbDia).toBe(d);
    }
  });
  it('sizes outside the standard tables are flagged as estimated', () => {
    expect(getBoltHeadDimensions('countersunk', 'M24').estimated).toBe(true);
    expect(getBoltHeadDimensions('countersunk', 'M10').estimated).toBeUndefined();
  });
});
