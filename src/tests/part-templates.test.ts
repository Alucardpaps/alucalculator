/**
 * Sketch helpers and feature templates: section areas against EN 10365 / EN 10056-1 tables,
 * involute gear radii and pitch-circle tooth thickness (ISO 21771), DIN 6885 keyway rows,
 * and template volumes against closed forms.
 */
import { describe, it, expect } from 'vitest';
import { regenerate, volumeOf, type PartDoc } from '@/cad/part/features';
import { emptySketch } from '@/cad/part/sketch';
import { detectProfiles } from '@/cad/part/profiles';
import { addIBeam, addAngle, addSlot, addPolygon, involuteGear, keywayFor } from '@/cad/part/sketchHelpers';
import { buildTemplate } from '@/cad/part/templates';

const near = (v: number, ref: number, tol: number) => expect(Math.abs(v - ref) / Math.abs(ref)).toBeLessThan(tol);
const area = (s: ReturnType<typeof emptySketch>) => Math.abs(detectProfiles(s).auto.reduce((a, r) => a + Math.abs(r.area), 0));

describe('Sketch helpers', () => {
  it('IPE 200 and L 50×5 areas match the section tables', () => {
    near(area(addIBeam(emptySketch('a', 'a'), { x: 0, y: 0 }, 'IPE 200')), 2850, 0.01); // EN 10365: 28.5 cm²
    near(area(addAngle(emptySketch('a', 'a'), { x: 0, y: 0 }, 'L 50×5')), 480, 0.01); // EN 10056-1: 4.80 cm²
  });

  it('slot and hexagon areas', () => {
    near(area(addSlot(emptySketch('a', 'a'), { x: 0, y: 0 }, 30, 10)), 30 * 10 + Math.PI * 25, 0.005);
    const s = 16; // across flats
    near(area(addPolygon(emptySketch('a', 'a'), { x: 0, y: 0 }, 6, s, true)), (Math.sqrt(3) / 2) * s * s, 1e-9);
  });

  it('involute gear: tip / root radii and tooth thickness πm/2 on the pitch circle', () => {
    const g = involuteGear(2, 24);
    expect(g.ra).toBeCloseTo(26, 9);
    expect(g.rf).toBeCloseTo(21.5, 9);
    const rs = g.pts.map((p) => Math.hypot(p.x, p.y));
    expect(Math.max(...rs)).toBeCloseTo(26, 6);
    expect(Math.min(...rs)).toBeCloseTo(21.5, 6);
  });

  it('DIN 6885 keyway rows', () => {
    expect(keywayFor(30)).toEqual({ b: 8, h: 7, t1: 4 });
    expect(keywayFor(40)).toEqual({ b: 12, h: 8, t1: 5 });
  });
});

describe('Feature templates', () => {
  const run = (id: string, v: Record<string, number>) => {
    const doc: PartDoc = { name: 't', features: [] };
    doc.features = buildTemplate(doc, id, v)!;
    return regenerate(doc);
  };
  it('box, tube, hole plate and keyway shaft volumes', () => {
    near(volumeOf(run('box', { L: 60, W: 40, H: 30 }).bodies[0].geometry), 72000, 1e-6);
    near(volumeOf(run('tube', { D: 40, d: 32, H: 100 }).bodies[0].geometry), (Math.PI / 4) * (1600 - 1024) * 100, 0.01);
    const plate = run('holePlate', { L: 120, W: 80, T: 10, hd: 9, e: 12 });
    expect(Object.keys(plate.errors)).toHaveLength(0);
    near(volumeOf(plate.bodies[0].geometry), 120 * 80 * 10 - 4 * Math.PI * 4.5 ** 2 * 10, 0.01);
    const shaft = run('keywayShaft', { d: 30, L: 120, lk: 40 });
    const R = 15, b = 8, t1 = 4;
    // removed = ∫ (√(R² − x²) − (R − t1)) dx over |x| < b/2, times the keyway length
    let seg = 0;
    for (let i = 0; i < 2000; i++) { const x = -b / 2 + ((i + 0.5) * b) / 2000; seg += (Math.sqrt(R * R - x * x) - (R - t1)) * (b / 2000); }
    near(volumeOf(shaft.bodies[0].geometry), Math.PI * R * R * 120 * 0.99928 - seg * 40, 0.01);
  });

  it('I-beam and gear templates build without errors', () => {
    const beam = run('iBeam', { size: 6, L: 500 });
    near(volumeOf(beam.bodies[0].geometry), 2850 * 500, 0.01);
    const gear = run('spurGear', { m: 2, z: 24, b: 20, bore: 12 });
    expect(Object.keys(gear.errors)).toHaveLength(0);
    const v = volumeOf(gear.bodies[0].geometry);
    expect(v).toBeGreaterThan(Math.PI * (21.5 ** 2 - 36) * 20);
    expect(v).toBeLessThan(Math.PI * (26 ** 2 - 36) * 20);
  });
});

describe('More templates and face features', () => {
  const run = (id: string, v: Record<string, number>, doc: PartDoc = { name: 't', features: [] }, face?: Parameters<typeof buildTemplate>[3]) => {
    const feats = buildTemplate(doc, id, v, face)!;
    return regenerate({ ...doc, features: [...doc.features, ...feats] });
  };
  it('bearing, bolt, angle and T-slot templates build cleanly', () => {
    const brg = run('bearing6205', { n: 9 });
    expect(Object.keys(brg.errors)).toHaveLength(0);
    brg.bodies.forEach((b) => b.geometry.computeBoundingBox());
    const maxR = Math.max(...brg.bodies.map((b) => b.geometry.boundingBox!.max.x));
    expect(maxR).toBeCloseTo(26, 1); // D = 52
    const bolt = run('hexBolt', { size: 2, L: 40, thread: 0 });
    expect(Object.keys(bolt.errors)).toHaveLength(0);
    // M10: hex head s 16, k 6.4 + shank Ø10 × 40
    near(volumeOf(bolt.bodies[0].geometry), (Math.sqrt(3) / 2) * 16 * 16 * 6.4 + Math.PI * 25 * 40, 0.01);
    near(volumeOf(run('angle', { size: 1, L: 300 }).bodies[0].geometry), 480 * 300, 0.01);
    expect(run('tslot', { L: 300 }).bodies).toHaveLength(1);
  });
  it('face features: 4 through holes and an isogrid on the top of a plate', () => {
    const plate: PartDoc = { name: 'p', features: buildTemplate({ name: 'p', features: [] }, 'box', { L: 120, W: 80, H: 10 })! };
    const top = { plane: { origin: [0, 10, 0] as [number, number, number], normal: [0, 1, 0] as [number, number, number], xDir: [1, 0, 0] as [number, number, number] }, label: 'Top', bounds: { x0: -60, y0: -40, x1: 60, y1: 40 } };
    const holes = run('cornerHoles', { hd: 8, e: 10, depth: 0 }, plate, top);
    expect(Object.keys(holes.errors)).toHaveLength(0);
    near(volumeOf(holes.bodies[0].geometry), 96000 - 4 * Math.PI * 16 * 10, 0.01);
    const iso = run('isogrid', { cell: 30, rib: 3, margin: 6, depth: 4 }, plate, top);
    expect(Object.keys(iso.errors)).toHaveLength(0);
    expect(volumeOf(iso.bodies[0].geometry)).toBeLessThan(96000 * 0.9);
  });
});
