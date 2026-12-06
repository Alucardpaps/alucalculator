/** Low-head / heavy-hex / carriage / eye bolt dynamic blocks: stable entity count, dimensions equal the shared tables. */
import { describe, it, expect } from 'vitest';
import { DYNAMIC_BLOCKS } from '@/cad/blocks/dynamic/registry';
import { DYN_LOW_HEAD_SCREW, DYN_HEAVY_HEX_BOLT, DYN_CARRIAGE_BOLT, DYN_EYE_BOLT } from '@/cad/blocks/dynamic/definitions/boltHeadVariants';
import { LOW_HEAD_DATA, HEAVY_HEX_DATA, CARRIAGE_BOLT_DATA, EYE_BOLT_DATA } from '@/data/boltHeadStandards';

type G = any;
const geoms = (es: any[], type: string) => es.map((e) => e.geometry as G).filter((g) => g.type === type);
const bp = { x: 0, y: 0 };
const gen = (b: typeof DYN_LOW_HEAD_SCREW, params: Record<string, any>) => b.generate2D(params, bp);
const near = (a: number, b: number) => expect(Math.abs(a - b)).toBeLessThan(1e-6);
/** extent of all LINE y-values for vertical dimension checks */
const vSpan = (es: any[]) => {
  const ys = geoms(es, 'LINE').flatMap((g) => [g.start.y, g.end.y]);
  return Math.max(...ys) - Math.min(...ys);
};

describe('bolt head variant blocks', () => {
  it('are registered', () => {
    for (const id of ['dyn_low_head_screw', 'dyn_heavy_hex_bolt', 'dyn_carriage_bolt', 'dyn_eye_bolt']) expect(DYNAMIC_BLOCKS.some((b) => b.id === id)).toBe(true);
  });

  it('size lists equal the table keys (no second copy)', () => {
    expect(DYN_LOW_HEAD_SCREW.lookupParams![0].options.map((o) => o.id)).toEqual(Object.keys(LOW_HEAD_DATA));
    expect(DYN_HEAVY_HEX_BOLT.lookupParams![0].options.map((o) => o.id)).toEqual(Object.keys(HEAVY_HEX_DATA));
    expect(DYN_CARRIAGE_BOLT.lookupParams![0].options.map((o) => o.id)).toEqual(Object.keys(CARRIAGE_BOLT_DATA));
    expect(DYN_EYE_BOLT.lookupParams![0].options.map((o) => o.id)).toEqual(Object.keys(EYE_BOLT_DATA));
  });

  it('entity count is stable (same inputs, same count; independent of base point)', () => {
    for (const [b, p] of [[DYN_LOW_HEAD_SCREW, { size: 'M8', length: 25 }], [DYN_HEAVY_HEX_BOLT, { size: 'M24', length: 90 }], [DYN_CARRIAGE_BOLT, { size: 'M10', length: 50 }], [DYN_EYE_BOLT, { size: 'M12', length: 20 }]] as const) {
      const a = gen(b, p), c = gen(b, p), moved = b.generate2D(p, { x: 100, y: -40 });
      expect(a.length).toBe(c.length);
      expect(moved.length).toBe(a.length);
      expect(a.length).toBeGreaterThan(10);
    }
  });

  it('low-head: head diameter dk and head height k equal DIN 7984 table (M6, M16)', () => {
    for (const size of ['M6', 'M16']) {
      const t = LOW_HEAD_DATA[size];
      const es = gen(DYN_LOW_HEAD_SCREW, { size, length: 30 });
      // end view outer circle radius = dk / 2
      const circles = geoms(es, 'CIRCLE');
      near(circles[0].radius, t.dk! / 2);
      // head height k: x extent of the head rectangle (vertical lines at x=0 and x=k whose span equals dk)
      const vert = geoms(es, 'LINE').filter((g) => Math.abs(g.start.x - g.end.x) < 1e-9 && Math.abs(Math.abs(g.start.y - g.end.y) - t.dk!) < 1e-9);
      const xs = vert.map((g) => g.start.x).sort((a, b) => a - b);
      near(xs[xs.length - 1] - xs[0], t.k);
    }
  });

  it('heavy hex: head height k and across-corners e equal the table (M20, 3/4-10)', () => {
    for (const size of ['M20', '3/4-10']) {
      const t = HEAVY_HEX_DATA[size];
      const es = gen(DYN_HEAVY_HEX_BOLT, { size, length: 80 });
      const hex = geoms(es, 'HEXAGON')[0];
      near(hex.radius, t.e! / 2);
      const vert = geoms(es, 'LINE').filter((g) => Math.abs(g.start.x - g.end.x) < 1e-9 && Math.abs(Math.abs(g.start.y - g.end.y) - t.e!) < 1e-9);
      const xs = vert.map((g) => g.start.x).sort((a, b) => a - b);
      near(xs[xs.length - 1] - xs[0], t.k);
    }
  });

  it('carriage: head diameter dk and square neck v equal DIN 603 table (M8, M16)', () => {
    for (const size of ['M8', 'M16']) {
      const t = CARRIAGE_BOLT_DATA[size];
      const es = gen(DYN_CARRIAGE_BOLT, { size, length: 60 });
      near(geoms(es, 'CIRCLE')[0].radius, t.dk! / 2);
      // flat face line of the dome has length dk; neck lines at ±v/2
      const flat = geoms(es, 'LINE').filter((g) => Math.abs(g.start.x - g.end.x) < 1e-9 && Math.abs(Math.abs(g.start.y - g.end.y) - t.dk!) < 1e-9);
      expect(flat.length).toBe(1);
      const neck = geoms(es, 'LINE').filter((g) => Math.abs(g.start.y - g.end.y) < 1e-9 && Math.abs(Math.abs(g.start.y) - t.v! / 2) < 1e-9);
      expect(neck.length).toBe(4); // 2 in the side view + 2 horizontal edges of the end-view square
    }
  });

  it('eye bolt: eye inner and outer diameters equal DIN 580 table (M10, M20)', () => {
    for (const size of ['M10', 'M20']) {
      const t = EYE_BOLT_DATA[size];
      const es = gen(DYN_EYE_BOLT, { size, length: 25 });
      const radii = geoms(es, 'CIRCLE').map((c) => c.radius);
      expect(radii.some((r) => Math.abs(r - t.d3_eye! / 2) < 1e-9)).toBe(true);
      expect(radii.some((r) => Math.abs(r - t.d2_eye! / 2) < 1e-9)).toBe(true);
      // overall height from collar face to eye top equals h_eye
      const eye = geoms(es, 'CIRCLE').find((c) => Math.abs(c.radius - t.d3_eye! / 2) < 1e-9 && c.center.x < 0)!;
      near(-(eye.center.x - eye.radius), t.h_eye!);
      expect(vSpan(es)).toBeGreaterThan(0);
    }
  });
});
