/** Stud / set-screw dynamic block: shared tables, ISO 6410-1 thread convention, registry. */
import { describe, it, expect } from 'vitest';
import { DYNAMIC_BLOCKS } from '@/cad/blocks/dynamic/registry';
import { DYN_STUD_SETSCREW, studGeometry, studSideView, studEndView, minorDia, STUD_SIZES } from '@/cad/blocks/dynamic/definitions/studSetScrew';
import { METRIC_FASTENER_SPECS } from '@/cad/blocks/dynamic/definitions/fastener';
import { STUD_BOLT_DATA, SET_SCREW_DATA } from '@/data/boltHeadStandards';

const near = (a: number, b: number, tol: number) => expect(Math.abs(a - b)).toBeLessThanOrEqual(tol);
type G = any;
const lines = (es: any[]) => es.map((e) => e.geometry as G).filter((g) => g.type === 'LINE');

describe('stud / set screw block', () => {
  it('is registered and its sizes are the calculator sizes (no second copy)', () => {
    expect(DYNAMIC_BLOCKS.some((b) => b.id === 'dyn_stud_setscrew')).toBe(true);
    expect(STUD_SIZES).toEqual(Object.keys(METRIC_FASTENER_SPECS));
  });

  it('takes bm and dp from the shared head tables', () => {
    const stud = studGeometry({ size: 'M12', variant: 'stud_din939', length: 80 });
    near(stud.bm, STUD_BOLT_DATA.M12.bm ?? 15, 1e-9);
    near(stud.P, METRIC_FASTENER_SPECS.M12.pitch, 1e-12);
    const ss = studGeometry({ size: 'M8', variant: 'set_din916', length: 16 });
    near(ss.dp, SET_SCREW_DATA.M8.dp ?? 0, 1e-9);
    near(ss.s, SET_SCREW_DATA.M8.s ?? 0, 1e-9);
  });

  it('thread roots are drawn thin at d3 = d − 1.22687 P, crests thick at d, thread end line present', () => {
    const g = studGeometry({ size: 'M10', variant: 'stud_din939', length: 60, threadLength: 26 });
    const ls = studSideView(g, { x: 0, y: 0 });
    const es = ls.filter((e) => (e.geometry as G).type === 'LINE') as any[];
    const thin = es.filter((e) => e.color === '#94a3b8' && Math.abs(Math.abs(e.geometry.start.y) - minorDia(10, 1.5) / 2) < 1e-9 && e.geometry.start.y === e.geometry.end.y);
    expect(thin.length).toBeGreaterThanOrEqual(4); // free end + metal end, both sides
    const crests = es.filter((e) => e.color === '#e7edf4' && Math.abs(Math.abs(e.geometry.start.y) - 5) < 1e-9 && e.geometry.start.y === e.geometry.end.y);
    expect(crests.length).toBe(2);
    const endLines = lines(ls).filter((l) => l.start.x === l.end.x && Math.abs(l.start.y - 5) < 1e-9);
    expect(endLines.length).toBeGreaterThanOrEqual(2); // thread end lines (full Ø) at b and bm
  });

  it('end view: major circle + open 270° minor arc; set screw adds the socket hexagon', () => {
    const stud = studEndView(studGeometry({ size: 'M10', variant: 'stud_din939' }), { x: 0, y: 0 }).map((e) => (e.geometry as G).type);
    expect(stud).toEqual(['CIRCLE', 'ARC']);
    const ss = studEndView(studGeometry({ size: 'M10', variant: 'set_din916' }), { x: 0, y: 0 }).map((e) => (e.geometry as G).type);
    expect(ss).toEqual(['CIRCLE', 'ARC', 'HEXAGON']);
  });

  it('full-thread rod has no stud metal end; designation carries the standard and size', () => {
    const g = studGeometry({ size: 'M12', variant: 'stud_din975', length: 100 });
    expect(g.bm).toBe(0); expect(g.b).toBe(100);
    expect(g.designation).toContain('DIN 975');
    expect(DYN_STUD_SETSCREW.generate3D({ size: 'M12', variant: 'stud_din975', length: 100 }).length).toBeGreaterThan(0);
  });
});
