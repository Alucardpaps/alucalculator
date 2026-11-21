import { describe, it, expect } from 'vitest';
import { GDT_INFO, validateGdtFrame, renderGdtFrameSvg, renderDatumSvg } from '@/design-studio/drawing/gdt';
import type { GdtFrame, GdtCharacteristic } from '@/design-studio/drawingAnnotations';

const pal = { stroke: '#000', text: '#000', bg: '#fff' };
const lw = { wide: 0.5, narrow: 0.25 };
const frame = (p: Partial<GdtFrame>): GdtFrame => ({ id: 'g1', characteristic: 'flatness', tolerance: 0.05, datums: [], x: 10, y: 10, ...p });

/** Minimal well-formedness check: tags nest and close. */
function balanced(xml: string): boolean {
  const stack: string[] = [];
  const re = /<(\/?)([a-zA-Z][\w-]*)([^>]*?)(\/?)>/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(xml))) {
    if (m[4] === '/') continue;
    if (m[1] === '/') { if (stack.pop() !== m[2]) return false; } else stack.push(m[2]);
  }
  return stack.length === 0;
}

describe('validateGdtFrame', () => {
  it('flatness with a datum is an error', () => {
    expect(validateGdtFrame(frame({ datums: ['A'] })).length).toBeGreaterThan(0);
  });
  it('position with diameter zone and A,B,C is ok', () => {
    expect(validateGdtFrame(frame({ characteristic: 'position', diameterZone: true, datums: ['A', 'B', 'C'] }))).toEqual([]);
  });
  it('perpendicularity without a datum is an error', () => {
    expect(validateGdtFrame(frame({ characteristic: 'perpendicularity' })).some((s) => /required/.test(s))).toBe(true);
  });
  it('MMC on flatness is an error', () => {
    expect(validateGdtFrame(frame({ modifier: 'M' })).some((s) => /modifier/.test(s))).toBe(true);
  });
  it('rejects diameter zone on flatness, zero tolerance, 4 datums and duplicates', () => {
    expect(validateGdtFrame(frame({ diameterZone: true })).length).toBe(1);
    expect(validateGdtFrame(frame({ tolerance: 0 })).length).toBe(1);
    expect(validateGdtFrame(frame({ characteristic: 'position', datums: ['A', 'B', 'C', 'D'] })).some((s) => /At most 3/.test(s))).toBe(true);
    expect(validateGdtFrame(frame({ characteristic: 'position', datums: ['A', 'a'] })).some((s) => /Duplicate/.test(s))).toBe(true);
  });
});

describe('renderGdtFrameSvg', () => {
  const chars = Object.keys(GDT_INFO) as GdtCharacteristic[];
  it('renders every characteristic as balanced XML with the symbol as geometry only', () => {
    for (const c of chars) {
      const { svg } = renderGdtFrameSvg(frame({ characteristic: c, datums: [], tx: 80, ty: 60 }), pal, lw);
      expect(balanced(svg)).toBe(true);
      expect(svg).toContain('data-layer="ANNOTATION"');
      // the only text is the tolerance value (one <text>); no glyph for the symbol
      expect((svg.match(/<text/g) ?? []).length).toBe(1);
    }
  });
  it('frame width grows with datum count', () => {
    const w = (d: string[]) => renderGdtFrameSvg(frame({ characteristic: 'position', datums: d }), pal, lw).w;
    expect(w(['A'])).toBeGreaterThan(w([]));
    expect(w(['A', 'B'])).toBeGreaterThan(w(['A']));
    expect(w(['A', 'B', 'C'])).toBeGreaterThan(w(['A', 'B']));
  });
  it('escapes text and draws the modifier', () => {
    const { svg } = renderGdtFrameSvg(frame({ id: 'a"<b', characteristic: 'position', modifier: 'M', diameterZone: true, datums: ['A'] }), pal, lw);
    expect(svg).not.toContain('a"<b');
    expect(svg).toContain('Ø0.05');
    expect(balanced(svg)).toBe(true);
  });
});

describe('renderDatumSvg', () => {
  it('contains the letter, a triangle and is balanced', () => {
    const svg = renderDatumSvg({ id: 'd1', letter: 'A', x: 20, y: 20 }, pal, lw);
    expect(svg).toContain('>A</text>');
    expect(svg).toContain('<path');
    expect(balanced(svg)).toBe(true);
  });
});
