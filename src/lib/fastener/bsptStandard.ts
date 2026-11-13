/**
 * ISO 7-1 / EN 10226-1 taper external pipe thread R (and internal Rc), 55° Whitworth form, 1:16.
 * Pure module. Methodology tier: NORMATIVE — ISO 7-1:1994 Table 3 (gauge plane diameters d, d2, d1,
 * gauge length a, useful thread length l1 of the external thread). The wrench make-up turns are
 * NOT in the standard: ISO 7-1 defines only the gauge plane position (± 1 pitch tolerance),
 * so make-up arithmetic uses a Heuristic 2.5 turns past hand-tight and is labelled as such.
 *
 * Geometry: the gauge plane lies at distance a from the small end of the external thread; there
 * the major Ø is d. Major Ø at the small end = d − a/16. Thread height h = 0.640327 P.
 */
export const BSPT_TAPER = 1 / 16;
export const BSPT_H_FACTOR = 0.640327;
export const BSPT_WRENCH_TURNS_HEURISTIC = 2.5;

interface Row {
  size: string;
  tpi: number;
  /** major Ø at the gauge plane */
  d: number;
  /** pitch Ø at the gauge plane */
  d2: number;
  /** minor Ø at the gauge plane */
  d1: number;
  /** gauge length: gauge plane to the small end of the external thread */
  a: number;
  /** minimum useful length of the external thread */
  l1: number;
}

const ROWS: Row[] = [
  { size: '1/16', tpi: 28, d: 7.723, d2: 7.142, d1: 6.561, a: 4.0, l1: 6.5 },
  { size: '1/8', tpi: 28, d: 9.728, d2: 9.147, d1: 8.566, a: 4.0, l1: 6.5 },
  { size: '1/4', tpi: 19, d: 13.157, d2: 12.301, d1: 11.445, a: 6.0, l1: 9.7 },
  { size: '3/8', tpi: 19, d: 16.662, d2: 15.806, d1: 14.950, a: 6.4, l1: 10.1 },
  { size: '1/2', tpi: 14, d: 20.955, d2: 19.793, d1: 18.631, a: 8.2, l1: 13.2 },
  { size: '3/4', tpi: 14, d: 26.441, d2: 25.279, d1: 24.117, a: 9.5, l1: 14.5 },
  { size: '1', tpi: 11, d: 33.249, d2: 31.770, d1: 30.291, a: 10.4, l1: 16.8 },
  { size: '1-1/4', tpi: 11, d: 41.910, d2: 40.431, d1: 38.952, a: 12.7, l1: 19.1 },
  { size: '1-1/2', tpi: 11, d: 47.803, d2: 46.324, d1: 44.845, a: 12.7, l1: 19.1 },
  { size: '2', tpi: 11, d: 59.614, d2: 58.135, d1: 56.656, a: 15.9, l1: 23.4 },
  { size: '2-1/2', tpi: 11, d: 75.184, d2: 73.705, d1: 72.226, a: 17.5, l1: 26.7 },
  { size: '3', tpi: 11, d: 87.884, d2: 86.405, d1: 84.926, a: 20.6, l1: 29.8 },
  { size: '4', tpi: 11, d: 113.030, d2: 111.551, d1: 110.072, a: 25.4, l1: 35.8 },
  { size: '5', tpi: 11, d: 138.430, d2: 136.951, d1: 135.472, a: 28.6, l1: 40.1 },
  { size: '6', tpi: 11, d: 163.830, d2: 162.351, d1: 160.872, a: 28.6, l1: 40.1 },
];

export interface BsptStandardSpec {
  size: string;
  key: string;
  tpi: number;
  pitch: number;
  /** radial thread height 0.640327 P */
  h: number;
  majorGauge: number;
  pitchGauge: number;
  minorGauge: number;
  /** gauge length a */
  a: number;
  /** useful thread length l1 (min) */
  l1: number;
  /** pitch Ø at the small end of the external thread */
  e0: number;
  /** major Ø at the small end */
  majorSmall: number;
  /** pitch Ø at the end of the useful thread */
  e1End: number;
}

const INCH = 25.4;
export const BSPT_STANDARD: readonly BsptStandardSpec[] = ROWS.map((r) => {
  const pitch = INCH / r.tpi;
  const h = BSPT_H_FACTOR * pitch;
  return {
    size: r.size, key: `R ${r.size}`, tpi: r.tpi, pitch, h,
    majorGauge: r.d, pitchGauge: r.d2, minorGauge: r.d1, a: r.a, l1: r.l1,
    e0: r.d2 - r.a * BSPT_TAPER,
    majorSmall: r.d - r.a * BSPT_TAPER,
    e1End: r.d2 + (r.l1 - r.a) * BSPT_TAPER,
  };
});

export const BSPT_BY_SIZE: Record<string, BsptStandardSpec> = Object.fromEntries(BSPT_STANDARD.map((s) => [s.size, s]));

/** "R 1/2", "Rc 1/2", "R1/2", "1/2" → spec, or null. */
export function findBspt(size: string): BsptStandardSpec | null {
  const m = size.replace(/^(Rc|Rp|R|G)\s*/i, '').replace(/\s+/g, '-').trim();
  return BSPT_BY_SIZE[m] ?? null;
}
