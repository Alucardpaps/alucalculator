/**
 * ASME B1.20.1 NPT table (Normative), make-up arithmetic and the true-cone drawings.
 * The drawings are rendered to static markup and the cone lines are sampled from the SVG:
 * the slope must be 1/32 per side (1:16 on diameter) for the male and the female thread.
 */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import {
  NPT_STANDARD, NPT_BY_KEY, findNpt, makeUp, formatDms, INCH,
  NPT_HALF_ANGLE_DEG, NPT_INCLUDED_ANGLE_DEG, NPT_SLOPE_PER_SIDE,
} from '@/lib/fastener/nptStandard';
import { coneOf } from '@/lib/fastener/pipeThreadGeometry';
import { PipeNippleDrawing, type PipeGeom, type PipeLabels } from '@/components/modules/mechanical/boltDrawing/PipeNippleDrawing';
import { NptMaleFemaleView, nptViewLayout } from '@/components/modules/mechanical/FastenerTechnicalDrawing';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('ASME B1.20.1 table', () => {
  it('lists 1/16 … 8 (17 sizes) with the printed TPI', () => {
    expect(NPT_STANDARD.map((s) => s.size)).toEqual(['1/16', '1/8', '1/4', '3/8', '1/2', '3/4', '1', '1-1/4', '1-1/2', '2', '2-1/2', '3', '3-1/2', '4', '5', '6', '8']);
    expect(NPT_STANDARD.map((s) => s.tpi)).toEqual([27, 27, 18, 18, 14, 14, 11.5, 11.5, 11.5, 11.5, 8, 8, 8, 8, 8, 8, 8]);
  });

  it('pins E0 / L1 / L2 / L4 of every size (inches as printed → mm)', () => {
    const pins: Record<string, [number, number, number, number]> = {
      '1/16': [0.27118, 0.160, 0.2611, 0.3896], '1/8': [0.36351, 0.1615, 0.2639, 0.3924],
      '1/4': [0.47739, 0.2278, 0.4018, 0.5946], '3/8': [0.61201, 0.240, 0.4078, 0.6006],
      '1/2': [0.75843, 0.320, 0.5337, 0.7815], '3/4': [0.96768, 0.339, 0.5457, 0.7935],
      '1': [1.21363, 0.400, 0.6828, 0.9845], '1-1/4': [1.55713, 0.420, 0.7068, 1.0085],
      '1-1/2': [1.79609, 0.420, 0.7235, 1.0252], '2': [2.26902, 0.436, 0.7565, 1.0582],
      '2-1/2': [2.71953, 0.682, 1.1375, 1.5712], '3': [3.34062, 0.766, 1.2000, 1.6337],
      '3-1/2': [3.83750, 0.821, 1.2500, 1.6837], '4': [4.33438, 0.844, 1.3000, 1.7337],
      '5': [5.39073, 0.937, 1.4063, 1.8400], '6': [6.44609, 0.958, 1.5125, 1.9462],
      '8': [8.43359, 1.063, 1.7125, 2.1462],
    };
    for (const s of NPT_STANDARD) {
      const [E0, L1, L2, L4] = pins[s.size];
      near(s.e0, E0 * INCH, 1e-9); near(s.L1, L1 * INCH, 1e-9); near(s.L2, L2 * INCH, 1e-9); near(s.L4, L4 * INCH, 1e-9);
    }
  });

  it('the values the user questioned: 1/16 E0 = 6.888, L4 = 9.896; 1/2 E0 = 19.263, L2 = 13.555', () => {
    const a = NPT_BY_KEY['1/16 NPT'];
    near(a.e0, 6.888, 0.001); near(a.L4, 9.896, 0.001); near(a.e1, 7.142, 0.001); near(a.e2, 7.3025, 0.001);
    const b = NPT_BY_KEY['1/2 NPT'];
    near(b.e0, 19.264, 0.001); near(b.L1, 8.128, 0.001); near(b.L2, 13.555, 0.001); near(b.e1, 19.771, 0.002);
  });

  it('is self-consistent: E1 = E0 + L1/16, E2 = E0 + L2/16, V = L4 − L2 = 3.47 P, h = 0.8 P, L3 = 3 P (≤ 2) / 2 P', () => {
    for (const s of NPT_STANDARD) {
      near(s.e1, s.e0 + s.L1 / 16, 1e-9);
      near(s.e2, s.e0 + s.L2 / 16, 1e-9);
      near(s.V / s.pitch, 3.47, 0.02);
      near(s.h, 0.8 * s.pitch, 1e-12);
      const big = ['2-1/2', '3', '3-1/2', '4', '5', '6', '8'].includes(s.size);
      near(s.L3 / s.pitch, big ? 2 : 3, 1e-9);
      expect(s.od).toBeGreaterThan(s.e0); // pipe OD larger than the small-end pitch Ø
    }
  });

  it('size lookup accepts the spellings the UI uses', () => {
    expect(findNpt('1/2 NPT')?.size).toBe('1/2');
    expect(findNpt('NPT 1 1/2')?.size).toBe('1-1/2');
    expect(findNpt('3/4 NPTF')?.size).toBe('3/4');
    expect(findNpt('7/8')).toBeNull();
  });
});

describe('taper angle', () => {
  it('1:16 on diameter = 1:32 per side, ½α = 1°47′24″, α = 3°34′47″', () => {
    near(NPT_SLOPE_PER_SIDE, 1 / 32, 1e-15);
    expect(formatDms(NPT_HALF_ANGLE_DEG)).toBe('1°47′24″');
    expect(formatDms(NPT_INCLUDED_ANGLE_DEG)).toBe('3°34′47″');
    near(coneOf({ dTip: 20, h: 1, taper: 1 / 16 }).slope, 1 / 32, 1e-15);
  });
});

describe('make-up arithmetic', () => {
  const s = NPT_BY_KEY['1/2 NPT'];
  it('hand-tight: engagement L1, no interference', () => {
    const r = makeUp(s, { turnsPastHandTight: 0 });
    near(r.engagement, s.L1, 1e-9); near(r.interference, 0, 1e-12); expect(r.warnings).toEqual([]);
  });
  it('3 turns past hand-tight advance 3 P, interference 3P/16 on diameter', () => {
    const r = makeUp(s, { turnsPastHandTight: 3 });
    near(r.advance, 3 * s.pitch, 1e-9); near(r.engagement, s.L1 + 3 * s.pitch, 1e-9); near(r.interference, (3 * s.pitch) / 16, 1e-9);
    near(r.remainingEffective, Math.max(0, s.L2 - r.engagement), 1e-9); expect(r.warnings).toEqual([]);
  });
  it('warns outside the standard range', () => {
    expect(makeUp(s, { turnsPastHandTight: -1 }).warnings).toContain('loose');
    expect(makeUp(s, { turnsPastHandTight: 0, handTightOffsetTurns: 1.5 }).warnings).toContain('handTightOutOfTolerance');
    expect(makeUp(s, { turnsPastHandTight: 4.5 }).warnings).toContain('beyondWrenchMakeUp');
    expect(makeUp(s, { turnsPastHandTight: 6 }).warnings).toContain('beyondEffectiveThread');
  });
});

// ───────────── drawings: sample the cone lines from the generated SVG ─────────────

type Seg = [number, number, number, number];
function segs(markup: string, role: string): Seg[] {
  const out: Seg[] = [];
  const re = new RegExp(`<line[^>]*data-role="${role}"[^>]*>`, 'g');
  for (const m of markup.match(re) ?? []) {
    const g = (n: string) => parseFloat((m.match(new RegExp(`\\b${n}="([^"]+)"`)) ?? [])[1]);
    out.push([g('x1'), g('y1'), g('x2'), g('y2')]);
  }
  return out;
}
const slope = ([x1, y1, x2, y2]: Seg) => Math.abs((y2 - y1) / (x2 - x1));

const labels: PipeLabels = { section: 's', view: 'v', coupling: 'c', gauge: 'g', wrench: 'w', thread: 't', taper: 'taper', bore: 'b', hex: 'h', undercut: 'u', seal: 's', title: 'nipple', handTight: 'ht' };
const geomOf = (key: string): PipeGeom => {
  const n = NPT_BY_KEY[key];
  return { kind: 'npt', size: key, P: n.pitch, tpi: n.tpi, Lt: n.L4, L1: n.L1, L2: n.L2, E0: n.e0, E1: n.e1, h: n.h, dTip: n.e0 + n.h, od: n.od, s: n.od * 1.5, tapDrill: n.tapDrill, taper: 1 / 16 };
};

describe('lathe drawing (PipeNippleDrawing) is a true cone', () => {
  for (const key of ['1/16 NPT', '1/2 NPT', '2 NPT', '4 NPT']) {
    it(`${key}: major / pitch / minor lines slope 1/32 per side over the whole thread, male and female`, () => {
      const html = renderToStaticMarkup(React.createElement(PipeNippleDrawing, { g: geomOf(key), callout: key, standard: 'ASME B1.20.1', showPort: true, turns: 2, labels }));
      for (const role of ['cone-major-top', 'cone-major-bottom', 'cone-pitch-top', 'cone-pitch-bottom', 'cone-minor-top', 'cone-minor-bottom']) {
        const l = segs(html, role);
        expect(l.length, role).toBe(1);
        near(slope(l[0]), 1 / 32, 2e-4);
        // spans the whole threaded length L4 (user-unit mm)
        near(Math.abs(l[0][2] - l[0][0]), NPT_BY_KEY[key].L4, 0.05);
      }
      for (const role of ['cone-female-major-top', 'cone-female-major-bottom']) {
        const l = segs(html, role);
        expect(l.length, role).toBe(1);
        near(slope(l[0]), 1 / 32, 2e-4);
      }
      // male converges toward the small end: the free end (largest x) has the smallest |y|
      const top = segs(html, 'cone-major-top')[0];
      expect(Math.abs(top[3])).toBeLessThan(Math.abs(top[1]));
      // taper angle is dimensioned in the drawing itself
      expect(html).toContain('3.58°');
      expect(html).toContain('half angle 1°47′24″');
    });
  }
  it('gauge planes carry their pitch diameters', () => {
    const n = NPT_BY_KEY['1/2 NPT'];
    const html = renderToStaticMarkup(React.createElement(PipeNippleDrawing, { g: geomOf('1/2 NPT'), callout: 'x', standard: 'y', showPort: false, turns: 0, labels }));
    expect(html).toContain(`E₀ Ød₂ ${parseFloat(n.e0.toFixed(2))}`);
    expect(html).toContain(`E₁ Ød₂ ${parseFloat(n.e1.toFixed(2))}`);
  });
});

describe('coordinate view (NptMaleFemaleView) uses one scale', () => {
  for (const key of ['1/16 NPT', '1/2 NPT', '3 NPT']) {
    it(`${key}: male and female cone lines have slope 1/32 on screen`, () => {
      const html = renderToStaticMarkup(React.createElement(NptMaleFemaleView, { uid: 'u', npt: NPT_BY_KEY[key], lang: 'en' }));
      for (const role of ['male-major-top', 'male-pitch-top', 'male-minor-bottom', 'female-major-top', 'female-minor-bottom']) {
        const l = segs(html, role);
        expect(l.length, role).toBe(1);
        near(slope(l[0]), 1 / 32, 2e-4);
      }
      // male grows away from the small end, female closes inward (opposite signs of dy/dx)
      const m = segs(html, 'male-major-bottom')[0], f = segs(html, 'female-major-bottom')[0];
      expect(Math.sign((m[3] - m[1]) / (m[2] - m[0]))).toBe(1);
      expect(Math.sign((f[3] - f[1]) / (f[2] - f[0]))).toBe(-1);
      expect(nptViewLayout(NPT_BY_KEY[key]).H).toBeGreaterThan(200);
    });
  }
});

import { vi } from 'vitest';
describe('React keys in the drawings', () => {
  it('lathe drawing with the female port renders without duplicate-key warnings', () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    renderToStaticMarkup(React.createElement(PipeNippleDrawing, { g: geomOf('1/2 NPT'), callout: 'x', standard: 'y', showPort: true, turns: 2, labels }));
    renderToStaticMarkup(React.createElement(NptMaleFemaleView, { uid: 'u', npt: NPT_BY_KEY['1/2 NPT'], lang: 'en' }));
    const msgs = spy.mock.calls.map((c) => String(c[0]));
    spy.mockRestore();
    expect(msgs.filter((m) => /same key/.test(m))).toEqual([]);
  });
});

import { taperAngles, taperAngleLabels, decimal } from '@/lib/fastener/taperAngle';
describe('taper angle formatter', () => {
  it('1:16 → included 3.58° (3°34′47″), half 1°47′24″ — computed, not hard-coded', () => {
    const a = taperAngles(1 / 16);
    near(a.included, 3.5798, 1e-3); near(a.half, 1.7899, 1e-3);
    expect(a.halfDms).toBe('1°47′24″'); expect(a.includedDms).toBe('3°34′47″');
    // another ratio goes through the same function: 1:20 → included 2.8648°
    near(taperAngles(1 / 20).included, 2.8648, 1e-3);
  });
  it('English labels never print the half angle without the word half', () => {
    const l = taperAngleLabels(1 / 16, 'en');
    expect(l.primary).toBe('Included taper angle 3.58°');
    expect(l.secondary).toBe('(half angle 1°47′24″ per side)');
    expect(l.ratio).toBe('1:16 on Ø');
    expect(l.chip).toBe('1:16 · 3.58° (half 1°47′24″)');
  });
  it('Turkish uses the decimal comma and "yarım"', () => {
    const l = taperAngleLabels(1 / 16, 'tr');
    expect(l.primary).toBe('Toplam koniklik açısı 3,58°');
    expect(l.secondary).toBe('(yarım açı 1°47′24″ · eksene göre tek taraf)');
    expect(l.ratio).toBe('1:16 çapta');
    expect(l.chip).toBe('1:16 · 3,58° (yarım 1°47′24″)');
    expect(decimal(3.5798, 'en')).toBe('3.58');
  });
});
