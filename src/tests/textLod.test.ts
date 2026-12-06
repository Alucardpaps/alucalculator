import { describe, it, expect } from 'vitest';
import { textLod, GREEK_PX, MIN_PX } from '@/cad/render/textLod';

describe('canvas text level of detail', () => {
  it('greeks text that would be under 5 px instead of inflating it to 10 px', () => {
    // a 220 mm room label on a zoomed-out 30 m plan (0.015 px/mm) → 3.3 px
    const l = textLod(220, 0.015, 'YATAK ODASI');
    expect(l.mode).toBe('greek');
    if (l.mode === 'greek') expect(l.widthPx).toBeCloseTo(3.3 * 0.6 * 11, 6);
  });
  it('keeps readable text at least 10 px and never inflates more than 2×', () => {
    expect(textLod(220, 0.03, 'SALON')).toEqual({ mode: 'text', px: MIN_PX });
    expect(textLod(4, 5, 'Ø18')).toEqual({ mode: 'text', px: 20 });
    expect(MIN_PX / GREEK_PX).toBeLessThanOrEqual(2);
  });
  it('falls back to the default height when the entity has none', () => {
    expect(textLod(undefined, 1, 'x')).toEqual({ mode: 'text', px: 14 });
  });
});
