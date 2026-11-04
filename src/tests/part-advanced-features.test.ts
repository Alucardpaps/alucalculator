/**
 * Part Studio advanced features: Shell, Loft, Coil (helix / spiral) and the sheet-metal
 * Base Flange. Volumes are checked against closed-form solids; the flat length against the
 * DIN 6935 L = a + b − BD worked example (t = 3, R = 3, 60 × 50 L-bracket → 104.60 mm).
 */
import { describe, it, expect } from 'vitest';
import {
  regenerate, volumeOf, ORIGIN_PLANES,
  type PartDoc, type SketchFeature, type PlaneFrame, type Feature,
} from '@/cad/part/features';
import { emptySketch, addPoint, addLine, type Sketch } from '@/cad/part/sketch';
import { springRateEN13906, baseFlangeSection, lineChain } from '@/cad/part/advancedFeatures';

function polySketch(pts: [number, number][], closed: boolean): Sketch {
  let s = emptySketch('sk', 'sk');
  const ids: string[] = [];
  for (const [x, y] of pts) { const r = addPoint(s, x, y); s = r.sketch; ids.push(r.id); }
  const n = closed ? ids.length : ids.length - 1;
  for (let i = 0; i < n; i++) s = addLine(s, ids[i], ids[(i + 1) % ids.length]).sketch;
  return s;
}

const sketchF = (id: string, plane: PlaneFrame, sketch: Sketch): SketchFeature => ({ id, type: 'sketch', name: id, plane, planeLabel: id, sketch, visible: false });

const rect = (w: number, h: number): [number, number][] => [[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]];

/** 60 (X) × 40 (Y) × 30 (Z) block standing on the top plane. */
function blockDoc(extra: Feature[]): PartDoc {
  return {
    name: 'block',
    features: [
      sketchF('s1', ORIGIN_PLANES.XZ, polySketch(rect(60, 30), true)),
      { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 40, direction: 'normal', operation: 'new' },
      ...extra,
    ],
  };
}

const near = (v: number, ref: number, tol: number) => expect(Math.abs(v - ref) / ref).toBeLessThan(tol);

describe('Shell', () => {
  it('hollows a block with the top face removed (open box)', () => {
    const r = regenerate(blockDoc([{ id: 'sh', type: 'shell', name: 'sh', thickness: 2, openFaces: ['+Y'] }]));
    expect(r.errors.sh).toBeUndefined();
    expect(r.bodies).toHaveLength(1);
    // 60·40·30 − 56·38·26
    near(volumeOf(r.bodies[0].geometry), 72000 - 56 * 38 * 26, 0.01);
  });

  it('makes a closed hollow when no face is removed', () => {
    const r = regenerate(blockDoc([{ id: 'sh', type: 'shell', name: 'sh', thickness: 2, openFaces: [] }]));
    near(volumeOf(r.bodies[0].geometry), 72000 - 56 * 36 * 26, 0.01);
  });

  it('rejects a wall thicker than the part', () => {
    const r = regenerate(blockDoc([{ id: 'sh', type: 'shell', name: 'sh', thickness: 20, openFaces: [] }]));
    expect(r.errors.sh).toBe('shell-too-thick');
  });

  it('shells a block that already carries a cut (CSG T-junctions stay watertight)', () => {
    const cut: Feature[] = [
      sketchF('s2', ORIGIN_PLANES.XY, polySketch(rect(10, 10).map(([x, y]) => [x, y + 20] as [number, number]), true)),
      { id: 'c1', type: 'extrude', name: 'c1', sketchId: 's2', regionKeys: [], distance: 40, direction: 'symmetric', operation: 'cut' },
    ];
    const before = volumeOf(regenerate(blockDoc(cut)).bodies[0].geometry);
    const r = regenerate(blockDoc([...cut, { id: 'sh', type: 'shell', name: 'sh', thickness: 1.5, openFaces: ['-Y'] }]));
    expect(r.errors.sh).toBeUndefined();
    const v = volumeOf(r.bodies[0].geometry);
    expect(v).toBeGreaterThan(0.1 * before);
    expect(v).toBeLessThan(0.6 * before);
  });
});

describe('Loft', () => {
  it('lofts a 40×40 square into a 20×20 square 50 mm away (square frustum)', () => {
    const top: PlaneFrame = { origin: [0, 0, 50], normal: [0, 0, 1], xDir: [1, 0, 0] };
    const doc: PartDoc = {
      name: 'loft',
      features: [
        sketchF('a', ORIGIN_PLANES.XY, polySketch(rect(40, 40), true)),
        sketchF('b', top, polySketch(rect(20, 20), true)),
        { id: 'lf', type: 'loft', name: 'lf', sketchIds: ['a', 'b'], operation: 'new' },
      ],
    };
    const r = regenerate(doc);
    expect(r.errors.lf).toBeUndefined();
    near(volumeOf(r.bodies[0].geometry), (50 / 3) * (1600 + 400 + Math.sqrt(1600 * 400)), 0.005);
  });

  it('needs two profiles', () => {
    const doc: PartDoc = { name: 'l', features: [sketchF('a', ORIGIN_PLANES.XY, polySketch(rect(40, 40), true)), { id: 'lf', type: 'loft', name: 'lf', sketchIds: ['a'], operation: 'new' }] };
    expect(regenerate(doc).errors.lf).toBe('loft-profiles');
  });
});

describe('Coil', () => {
  const coil = (over: Partial<Extract<Feature, { type: 'coil' }>> = {}): Feature => ({
    id: 'cl', type: 'coil', name: 'cl', mode: 'helix', radius: 15, pitch: 8, turns: 6, wireDiameter: 3, taperDeg: 0, leftHand: false,
    plane: ORIGIN_PLANES.XZ, center: { x: 0, y: 0 }, operation: 'new', ...over,
  });

  it('sweeps a closed wire along the helix (volume ≈ wire area × helix length)', () => {
    const r = regenerate({ name: 'c', features: [coil()] });
    expect(r.errors.cl).toBeUndefined();
    const len = 6 * Math.hypot(2 * Math.PI * 15, 8);
    // 16-gon section area = 0.9745 × circle
    near(volumeOf(r.bodies[0].geometry), 0.9745 * Math.PI * 1.5 ** 2 * len, 0.03);
    r.bodies[0].geometry.computeBoundingBox();
    const bb = r.bodies[0].geometry.boundingBox!;
    near(bb.max.y - bb.min.y, 6 * 8 + 3, 0.02); // axis along +Y on the top plane
  });

  it('builds a flat spiral and rejects overlapping coils', () => {
    expect(regenerate({ name: 'c', features: [coil({ mode: 'spiral', radius: 10, pitch: 6, turns: 3, wireDiameter: 2 })] }).errors.cl).toBeUndefined();
    expect(regenerate({ name: 'c', features: [coil({ wireDiameter: 9 })] }).errors.cl).toBe('coil-pitch');
  });

  it('EN 13906-1 spring rate', () => {
    const s = springRateEN13906(3, 30, 6);
    expect(s.rate).toBeCloseTo((81500 * 3 ** 4) / (8 * 30 ** 3 * 6), 6);
    expect(s.index).toBe(10);
  });
});

describe('Sheet metal base flange', () => {
  // sketch = outer mould lines of a 50 × 60 L-bracket, material inside (left of travel)
  const L: [number, number][] = [[0, 50], [0, 0], [60, 0]];

  it('matches the DIN 6935 flat length (t3 R3 k0.40 → 104.60 mm)', () => {
    const { result } = baseFlangeSection(L.map(([x, y]) => ({ x, y })), 3, 3, 'left');
    expect(result).not.toBeNull();
    expect(result!.kFactor).toBe(0.4);
    expect(result!.bends).toHaveLength(1);
    expect(result!.bends[0].angle).toBeCloseTo(90, 6);
    expect(result!.developedLength).toBeCloseTo(104.6, 2);
  });

  const smDoc = (flat: boolean, R = 3): PartDoc => ({
    name: 'sm',
    features: [
      sketchF('s', ORIGIN_PLANES.XY, polySketch(L, false)),
      { id: 'sm', type: 'sheetMetal', name: 'sm', sketchId: 's', thickness: 3, bendRadius: R, depth: 120, direction: 'symmetric', side: 'left', kFactor: 0, flat, operation: 'new' },
    ],
  });

  it('folds the solid and stays inside the outer mould lines', () => {
    const r = regenerate(smDoc(false));
    expect(r.errors.sm).toBeUndefined();
    expect(r.info.sm.developedLength).toBeCloseTo(104.6, 2);
    const g = r.bodies[0].geometry;
    g.computeBoundingBox();
    expect(g.boundingBox!.min.x).toBeGreaterThan(-1e-3);
    expect(g.boundingBox!.max.x).toBeCloseTo(60, 3);
    expect(g.boundingBox!.max.y).toBeCloseTo(50, 3);
    // section area = t × mid-surface length (44 + 54 straight + π/2·4.5 arc)
    near(volumeOf(g), 3 * (98 + (Math.PI / 2) * 4.5) * 120, 0.005);
  });

  it('flattens to the developed blank', () => {
    const r = regenerate(smDoc(true));
    near(volumeOf(r.bodies[0].geometry), 104.597 * 3 * 120, 0.001);
  });

  it('reports radii that do not fit and branching sketches', () => {
    expect(regenerate(smDoc(false, 60)).errors.sm).toBe('sm-radius');
    expect(lineChain([{ p1: 'a', p2: 'b' }, { p1: 'a', p2: 'c' }, { p1: 'a', p2: 'd' }], { a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, c: { x: 0, y: 1 }, d: { x: -1, y: 0 } })).toBeNull();
  });
});
