import { describe, expect, it } from 'vitest';
import { solveFrame } from '@/engines/cad/machine/planeFrame';

describe('plane frame solver', () => {
  it('matches the closed forms of a beam under uniform load', () => {
    const [L, q, I, A] = [6000, 5, 1e8, 5000];
    const [r] = solveFrame(
      [{ x: 0, y: 0, fix: { x: true, y: true } }, { x: L / 2, y: 0 }, { x: L, y: 0, fix: { y: true } }],
      [{ a: 0, b: 1, A, I }, { a: 1, b: 2, A, I }], [{ spans: [[0, 0, -q], [1, 0, -q]] }]
    )!;
    expect(-r.u[1][1]).toBeCloseTo((5 * q * L ** 4) / (384 * 210000 * I), 6);
    expect(r.el[0].M).toBeCloseTo((q * L * L) / 8, 0);
    expect(r.reactions[0][1]).toBeCloseTo((q * L) / 2, 3);
    // One element: the largest moment lies inside it
    const [one] = solveFrame([{ x: 0, y: 0, fix: { x: true, y: true } }, { x: L, y: 0, fix: { y: true } }], [{ a: 0, b: 1, A, I }], [{ spans: [[0, 0, -q]] }])!;
    expect(one.el[0].M).toBeCloseTo((q * L * L) / 8, 0);
  });

  it('solves an inclined cantilever and a symmetric truss', () => {
    const [tip] = solveFrame([{ x: 0, y: 0, fix: { x: true, y: true, r: true } }, { x: 3000, y: 4000 }], [{ a: 0, b: 1, A: 1e9, I: 1e7 }], [{ nodes: [[1, -800, 600]] }])!;
    expect(Math.hypot(tip.u[1][0], tip.u[1][1])).toBeCloseTo((1000 * 5000 ** 3) / (3 * 210000 * 1e7), 2);
    const [t] = solveFrame(
      [{ x: 0, y: 0, fix: { x: true, y: true } }, { x: 4000, y: 0, fix: { y: true } }, { x: 2000, y: 2000 }],
      [{ a: 0, b: 1, A: 500 }, { a: 0, b: 2, A: 500 }, { a: 1, b: 2, A: 500 }], [{ nodes: [[2, 0, -10000]] }]
    )!;
    expect(t.el[0].N).toBeCloseTo(5000, 3);
    expect(t.el[1].N).toBeCloseTo(-5000 * Math.SQRT2, 3);
  });

  it('gives the portal frame sway of the textbook formula and reports a mechanism', () => {
    // Pinned feet, H at the beam: M = H h / 2
    const [p] = solveFrame(
      [{ x: 0, y: 0, fix: { x: true, y: true } }, { x: 0, y: 4000 }, { x: 8000, y: 4000 }, { x: 8000, y: 0, fix: { x: true, y: true } }],
      [{ a: 0, b: 1, A: 1e7, I: 1e8 }, { a: 1, b: 2, A: 1e7, I: 1e8 }, { a: 2, b: 3, A: 1e7, I: 1e8 }], [{ nodes: [[1, 10000, 0]] }]
    )!;
    expect(p.el[0].M / 1e6).toBeCloseTo(20, 1);
    expect(solveFrame([{ x: 0, y: 0, fix: { x: true, y: true } }, { x: 1000, y: 0 }], [{ a: 0, b: 1, A: 100 }], [{}])).toBeNull();
  });
});
