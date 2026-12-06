/** ISO 7-1 / EN 10226-1 R taper thread table (Normative) and the BSPT lathe drawing cone. */
import { describe, it, expect } from 'vitest';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { BSPT_STANDARD, BSPT_BY_SIZE, findBspt, BSPT_H_FACTOR } from '@/lib/fastener/bsptStandard';
import { makeUpTaper } from '@/lib/fastener/nptStandard';
import { PipeNippleDrawing, type PipeGeom, type PipeLabels } from '@/components/modules/mechanical/boltDrawing/PipeNippleDrawing';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);

describe('ISO 7-1 table', () => {
  it('pins d / a / l1 / TPI of every size (R 1/16 … R 6)', () => {
    const pins: Record<string, [number, number, number, number]> = {
      '1/16': [28, 7.723, 4.0, 6.5], '1/8': [28, 9.728, 4.0, 6.5], '1/4': [19, 13.157, 6.0, 9.7], '3/8': [19, 16.662, 6.4, 10.1],
      '1/2': [14, 20.955, 8.2, 13.2], '3/4': [14, 26.441, 9.5, 14.5], '1': [11, 33.249, 10.4, 16.8], '1-1/4': [11, 41.910, 12.7, 19.1],
      '1-1/2': [11, 47.803, 12.7, 19.1], '2': [11, 59.614, 15.9, 23.4], '2-1/2': [11, 75.184, 17.5, 26.7], '3': [11, 87.884, 20.6, 29.8],
      '4': [11, 113.030, 25.4, 35.8], '5': [11, 138.430, 28.6, 40.1], '6': [11, 163.830, 28.6, 40.1],
    };
    expect(BSPT_STANDARD.map((s) => s.size)).toEqual(['1/16', '1/8', '1/4', '3/8', '1/2', '3/4', '1', '1-1/4', '1-1/2', '2', '2-1/2', '3', '4', '5', '6']);
    for (const s of BSPT_STANDARD) {
      const [tpi, d, a, l1] = pins[s.size];
      expect(s.tpi).toBe(tpi); near(s.majorGauge, d, 1e-9); near(s.a, a, 1e-9); near(s.l1, l1, 1e-9);
    }
  });

  it('is self-consistent: d2 = d − 0.640327 P, d1 = d − 1.280654 P (±0.003), small end = d − a/16', () => {
    for (const s of BSPT_STANDARD) {
      near(s.pitchGauge, s.majorGauge - s.h, 0.003);
      near(s.minorGauge, s.majorGauge - 2 * s.h, 0.003);
      near(s.h, BSPT_H_FACTOR * s.pitch, 1e-12);
      near(s.majorSmall, s.majorGauge - s.a / 16, 1e-12);
      expect(s.l1).toBeGreaterThan(s.a);
    }
  });

  it('lookup accepts R / Rc / bare sizes', () => {
    expect(findBspt('R 1/2')?.size).toBe('1/2');
    expect(findBspt('Rc 1-1/2')?.size).toBe('1-1/2');
    expect(findBspt('3')?.size).toBe('3');
    expect(findBspt('R 7/8')).toBeNull();
    expect(BSPT_BY_SIZE['6'].a).toBe(28.6);
  });

  it('make-up for BSPT: hand-tight at the gauge plane, 1:16 interference', () => {
    const s = BSPT_BY_SIZE['1/2'];
    const r = makeUpTaper({ pitch: s.pitch, L1: s.a, L2: s.l1, wrenchTurns: 2.5 }, { turnsPastHandTight: 2 });
    near(r.engagement, s.a + 2 * s.pitch, 1e-9);
    near(r.interference, (2 * s.pitch) / 16, 1e-12);
  });
});

const labels: PipeLabels = { section: 's', view: 'v', coupling: 'c', gauge: 'g', wrench: 'w', thread: 't', taper: 'taper', bore: 'b', hex: 'h', undercut: 'u', seal: 's', title: 'nipple', handTight: 'ht' };

describe('BSPT lathe drawing', () => {
  for (const size of ['1/2', '3', '6']) {
    it(`R ${size}: true 1:32 per side cone, gauge plane at a, angle dimension`, () => {
      const b = BSPT_BY_SIZE[size];
      const g: PipeGeom = { kind: 'bspt', size: `R ${size}`, P: b.pitch, tpi: b.tpi, Lt: b.l1, L1: b.a, h: b.h, E0: b.e0, E1: b.pitchGauge, dTip: b.majorSmall, od: b.majorGauge + 1, s: b.majorGauge * 1.5, tapDrill: 0, taper: 1 / 16 };
      const html = renderToStaticMarkup(React.createElement(PipeNippleDrawing, { g, callout: `R ${size}`, standard: 'ISO 7-1', showPort: true, turns: 1, labels }));
      const m = html.match(/<line[^>]*data-role="cone-major-top"[^>]*>/)![0];
      const n = (k: string) => parseFloat(m.match(new RegExp(`\\b${k}="([^"]+)"`))![1]);
      near(Math.abs((n('y2') - n('y1')) / (n('x2') - n('x1'))), 1 / 32, 2e-4);
      near(Math.abs(n('x2') - n('x1')), b.l1, 0.05);
      expect(html).toContain('3.58°');
      expect(html).toContain('half angle 1°47′24″');
      expect(html).toContain(`E₁ Ød₂ ${parseFloat(b.pitchGauge.toFixed(2))}`);
    });
  }
});
