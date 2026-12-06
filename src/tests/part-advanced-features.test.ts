/**
 * Part Studio advanced features: Shell, Loft, Coil (helix / spiral) and the sheet-metal
 * Base Flange. Volumes are checked against closed-form solids; the flat length against the
 * DIN 6935 L = a + b + v example (t = 3, R = 3, 60 × 50 L-bracket, k = 0.65 → 104.24 mm).
 */
import { describe, it, expect } from 'vitest';
import {
  regenerate, volumeOf, ORIGIN_PLANES,
  type PartDoc, type SketchFeature, type PlaneFrame, type Feature,
} from '@/cad/part/features';
import { emptySketch, addPoint, addLine, addCircle, type Sketch } from '@/cad/part/sketch';
import * as THREE from 'three';
import { springRateEN13906, baseFlangeSection, lineChain, sheetMetalBody, sheetMetalFlatDxf, loopArea } from '@/cad/part/advancedFeatures';
import { din6935KFactor } from '@/cad/part/sheetMetalRules';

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

  // DIN 6935: r/s = 1 → k = 0.65 + 0.5·lg 1 = 0.65, K = k/2 = 0.325;
  // L = a + b + v = 50 + 60 + π/2·(3 + 1.5·0.65) − 2·(3 + 3) = 104.244 mm
  const L_DIN = 110 + (Math.PI / 2) * (3 + 1.5 * 0.65) - 12;
  it('matches the DIN 6935 flat length (t3 R3 k0.65 → 104.24 mm)', () => {
    const { result } = baseFlangeSection(L.map(([x, y]) => ({ x, y })), 3, 3, 'left');
    expect(result).not.toBeNull();
    expect(result!.kFactor).toBeCloseTo(0.325, 12);
    expect(result!.bends).toHaveLength(1);
    expect(result!.bends[0].angle).toBeCloseTo(90, 6);
    expect(result!.developedLength).toBeCloseTo(L_DIN, 9);
    expect(result!.developedLength).toBeCloseTo(104.244, 3);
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
    expect(r.info.sm.developedLength).toBeCloseTo(L_DIN, 6);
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
    near(volumeOf(r.bodies[0].geometry), L_DIN * 3 * 120, 0.001);
  });

  it('reports radii that do not fit and branching sketches', () => {
    expect(regenerate(smDoc(false, 60)).errors.sm).toBe('sm-radius');
    expect(lineChain([{ p1: 'a', p2: 'b' }, { p1: 'a', p2: 'c' }, { p1: 'a', p2: 'd' }], { a: { x: 0, y: 0 }, b: { x: 1, y: 0 }, c: { x: 0, y: 1 }, d: { x: -1, y: 0 } })).toBeNull();
  });
});

/** every directed edge has exactly one opposite twin → closed, consistently wound 2-manifold */
function closedManifold(g: THREE.BufferGeometry): boolean {
  const p = g.getAttribute('position');
  const k = (i: number) => `${p.getX(i).toFixed(3)},${p.getY(i).toFixed(3)},${p.getZ(i).toFixed(3)}`;
  const count = new Map<string, number>();
  for (let i = 0; i < p.count; i += 3) {
    const v = [k(i), k(i + 1), k(i + 2)];
    if (v[0] === v[1] || v[1] === v[2] || v[0] === v[2]) continue;
    for (let j = 0; j < 3; j++) { const e = `${v[j]}|${v[(j + 1) % 3]}`; count.set(e, (count.get(e) || 0) + 1); }
  }
  for (const [e, c] of count) {
    const [a, b] = e.split('|');
    if (c !== 1 || count.get(`${b}|${a}`) !== 1) return false;
  }
  return true;
}

describe('Sheet metal hems, edge flanges and flat pattern', () => {
  const k1 = din6935KFactor(2, 2); // R/t = 1 → 0.325
  const BA90 = (Math.PI / 2) * (2 + k1 * 2);

  it('adds a hem: developed length = straight runs + two 90° hem bends (neutral fibre)', () => {
    const { body } = sheetMetalBody([{ x: 0, y: 0 }, { x: 100, y: 0 }], { thickness: 2, bendRadius: 2, side: 'left', w0: 0, w1: 50, hemEnd: { length: 10, gap: 2 }, flat: false });
    expect(body).not.toBeNull();
    const kh = din6935KFactor(1, 2); // r/s = 0.5 < 0.65 → held at k(0.65)/2
    // chain (0,0)→(100,0)→(100,6)→(90,6); mid straights 97 + 0 + 7, hem radius 1
    expect(body!.section.developedLength).toBeCloseTo(104 + 2 * (Math.PI / 2) * (1 + kh * 2), 6);
    const g = body!.geometry; g.computeBoundingBox();
    expect(g.boundingBox!.max.y).toBeCloseTo(6, 3);
    expect(g.boundingBox!.max.x).toBeCloseTo(100, 3);
    expect(closedManifold(g)).toBe(true);
  });

  it('rejects a hem longer than its flange', () => {
    expect(sheetMetalBody([{ x: 0, y: 0 }, { x: 20, y: 0 }], { thickness: 2, bendRadius: 2, side: 'left', w0: 0, w1: 50, hemStart: { length: 30, gap: 2 }, flat: false }).error).toBe('sm-hem');
  });

  it('turns a flat strip into a U channel with edge flanges on both width edges', () => {
    const opts = { thickness: 2, bendRadius: 2, side: 'left' as const, w0: -30, w1: 30, edge: { sides: 'both' as const, length: 20, angle: 90, segments: [], flip: false, gap: 2 } };
    const { body } = sheetMetalBody([{ x: 0, y: 0 }, { x: 100, y: 0 }], { ...opts, flat: false });
    const g = body!.geometry; g.computeBoundingBox();
    const bb = g.boundingBox!;
    expect(bb.min.z).toBeCloseTo(-30, 3);
    expect(bb.max.z).toBeCloseTo(30, 3);
    expect(bb.max.y).toBeCloseTo(20, 3);
    expect(closedManifold(g)).toBe(true);
    // mid-surface section: 52 base + 2 × (16 straight + 3·π/2 arc), polygonal arcs (7.5° chords)
    near(volumeOf(g), 2 * 100 * (84 + 3 * Math.PI), 0.003);
    // DIN 6935 blank width: a + b + c − 2·BD, BD = 2·(R+t) − BA
    const flat = sheetMetalBody([{ x: 0, y: 0 }, { x: 100, y: 0 }], { ...opts, flat: true }).body!;
    expect(flat.blank.width).toBeCloseTo(60 + 40 - 2 * (8 - BA90), 6);
    expect(flat.blank.length).toBeCloseTo(100, 6);
    expect(flat.flatLoops).toHaveLength(1);
    near(volumeOf(flat.geometry), 2 * Math.abs(loopArea(flat.flatLoops[0])), 1e-6);
    expect(flat.bendLines).toHaveLength(2);
  });

  it('miters neighbouring edge flanges of an L bracket so they do not collide', () => {
    const L = [{ x: 0, y: 50 }, { x: 0, y: 0 }, { x: 60, y: 0 }];
    const { body } = sheetMetalBody(L, { thickness: 2, bendRadius: 2, side: 'left', w0: 0, w1: 80, edge: { sides: 'front', length: 25, angle: 90, segments: [], flip: false, gap: 1 }, flat: false });
    const g = body!.geometry;
    expect(closedManifold(g)).toBe(true);
    // both tabs bend inwards (+x for the wall, +y for the floor); with the 45° miter every
    // tab point keeps clear of the bisector x = y
    const p = g.getAttribute('position');
    for (let i = 0; i < p.count; i++) {
      if (p.getZ(i) < 80 - 2 - 1e-6) continue; // only the tab straight walls
      const x = p.getX(i), y = p.getY(i);
      if (x > 4.5 && y > 4.5) expect(Math.abs(x - y)).toBeGreaterThan(0.4);
    }
    expect(body!.bendLines).toHaveLength(3); // 1 base bend + 2 edge flange bends
  });

  it('writes a DXF flat pattern with outline and bend layers', () => {
    const flat = sheetMetalBody([{ x: 0, y: 0 }, { x: 100, y: 0 }], { thickness: 2, bendRadius: 2, side: 'left', w0: 0, w1: 60, edge: { sides: 'front', length: 20, angle: 90, segments: [], flip: false, gap: 2 }, flat: true }).body!;
    const dxf = sheetMetalFlatDxf(flat, 2);
    expect(dxf).toContain('0_CUT_OUTLINE');
    expect(dxf).toContain('1_BEND_UP');
    expect(dxf.trim().endsWith('EOF')).toBe(true);
    // outline + 1 bend centre line + 2 bend-zone tangent lines (centre ± BA/2)
    expect((dxf.match(/\nLINE\n/g) || []).length).toBe(flat.flatLoops[0].length + 3);
    expect((sheetMetalFlatDxf(flat, 2, 'X', { bendZones: false }).match(/\nLINE\n/g) || []).length).toBe(flat.flatLoops[0].length + 1);
  });

  it('carries hems and edge flanges through the Part Studio history', () => {
    const doc: PartDoc = {
      name: 'sm',
      features: [
        sketchF('s', ORIGIN_PLANES.XY, polySketch([[0, 50], [0, 0], [60, 0]], false)),
        { id: 'sm', type: 'sheetMetal', name: 'sm', sketchId: 's', thickness: 2, bendRadius: 2, depth: 80, direction: 'normal', side: 'left', kFactor: 0, flat: false, operation: 'new',
          hemEnd: { length: 12, gap: 2 }, edge: { sides: 'back', length: 20, angle: 90, segments: [1], flip: false, gap: 1 } },
      ],
    };
    const r = regenerate(doc);
    expect(r.errors.sm).toBeUndefined();
    expect(r.info.sm.bends).toHaveLength(3);
    expect(r.info.sm.bendLines).toHaveLength(4);
    expect(closedManifold(r.bodies[0].geometry)).toBe(true);
  });
});

describe('Shell with faces picked on the model', () => {
  it('opens only the picked face, not every face facing the same way', () => {
    // stepped block: 60×40×30 plus a 20×30×10 boss on top → two upward faces (y = 40 and y = 50)
    const boss: Feature[] = [
      sketchF('s3', { origin: [0, 40, 0], normal: [0, 1, 0], xDir: [1, 0, 0] }, polySketch(rect(20, 30), true)),
      { id: 'e2', type: 'extrude', name: 'e2', sketchId: 's3', regionKeys: [], distance: 10, direction: 'normal', operation: 'join' },
    ];
    const byDir = regenerate(blockDoc([...boss, { id: 'sh', type: 'shell', name: 'sh', thickness: 2, openFaces: ['+Y'] }]));
    const byPick = regenerate(blockDoc([...boss, { id: 'sh', type: 'shell', name: 'sh', thickness: 2, openFaces: [], openPicks: [{ n: [0, 1, 0], d: 50 }] }]));
    expect(byPick.errors.sh).toBeUndefined();
    const vDir = volumeOf(byDir.bodies[0].geometry), vPick = volumeOf(byPick.bodies[0].geometry);
    // keeping the y = 40 shoulder closed leaves its 2 mm wall in place
    expect(vPick).toBeGreaterThan(vDir + 100);
  });
});

describe('Shell openings on curved bodies', () => {
  // C ring: 10 × 10 section, radius 20…30, revolved 270° about Y
  const ring = (shell: Feature): PartDoc => ({ name: 'r', features: [
    sketchF('s1', ORIGIN_PLANES.XY, polySketch([[20, 0], [30, 0], [30, 10], [20, 10]], true)),
    { id: 'rv', type: 'revolve', name: 'rv', sketchId: 's1', regionKeys: [], axis: 'Y', angle: 270, operation: 'new' },
    shell,
  ] });

  it('opens an end face of a revolved ring flush, with no slit at the opening', () => {
    const closed = regenerate(ring({ id: 'sh', type: 'shell', name: 'sh', thickness: 2, openFaces: [] }));
    const open = regenerate(ring({ id: 'sh', type: 'shell', name: 'sh', thickness: 2, openFaces: [], openPicks: [{ n: [0, 0, 1], d: 0 }] }));
    expect(open.errors.sh).toBeUndefined();
    expect(closedManifold(open.bodies[0].geometry)).toBe(true);
    // removing the end face takes away exactly its 2 mm wall over the 6 × 6 cavity section
    expect(volumeOf(closed.bodies[0].geometry) - volumeOf(open.bodies[0].geometry)).toBeCloseTo(6 * 6 * 2, 0);
    // the cavity preview stops at the opening plane instead of poking through it
    expect(volumeOf(open.tools.sh) - volumeOf(closed.tools.sh)).toBeCloseTo(6 * 6 * 2, 0);
  });

  it('opens the top of a cylinder into a watertight cup', () => {
    let s = emptySketch('c', 'c');
    s = addCircle(s, { x: 0, y: 0 }, 20).sketch;
    const r = regenerate({ name: 'cup', features: [
      sketchF('s1', ORIGIN_PLANES.XZ, s),
      { id: 'e1', type: 'extrude', name: 'e1', sketchId: 's1', regionKeys: [], distance: 30, direction: 'normal', operation: 'new' },
      { id: 'sh', type: 'shell', name: 'sh', thickness: 2, openFaces: [], openPicks: [{ n: [0, 1, 0], d: 30 }] },
    ] });
    expect(r.errors.sh).toBeUndefined();
    expect(closedManifold(r.bodies[0].geometry)).toBe(true);
    near(volumeOf(r.bodies[0].geometry), Math.PI * (20 ** 2 * 30 - 18 ** 2 * 28), 0.01);
  });

  it('keeps cut blocks watertight when a face is removed', () => {
    const cut: Feature[] = [
      sketchF('s2', ORIGIN_PLANES.XY, polySketch(rect(10, 10).map(([x, y]) => [x, y + 20] as [number, number]), true)),
      { id: 'c1', type: 'extrude', name: 'c1', sketchId: 's2', regionKeys: [], distance: 40, direction: 'symmetric', operation: 'cut' },
    ];
    const r = regenerate(blockDoc([...cut, { id: 'sh', type: 'shell', name: 'sh', thickness: 1.5, openFaces: ['-Y'] }]));
    expect(r.errors.sh).toBeUndefined();
    expect(closedManifold(r.bodies[0].geometry)).toBe(true);
  });
});

describe('Sweep', () => {
  // 10 × 10 square profile on the front plane, centred on the origin
  const profile = () => sketchF('pf', ORIGIN_PLANES.XY, polySketch(rect(10, 10), true));

  it('sweeps along a straight path: volume = section × length', () => {
    const doc: PartDoc = {
      name: 'sw',
      features: [
        profile(),
        sketchF('pa', ORIGIN_PLANES.YZ, polySketch([[0, 0], [80, 0]], false)), // YZ plane x-axis = world z? → path along the plane's x direction
        { id: 'sw', type: 'sweep', name: 'sw', profileSketchId: 'pf', pathSketchId: 'pa', twist: 0, endScale: 1, operation: 'new' },
      ],
    };
    const r = regenerate(doc);
    expect(r.errors.sw).toBeUndefined();
    near(volumeOf(r.bodies[0].geometry), 100 * 80, 0.002);
    expect(closedManifold(r.bodies[0].geometry)).toBe(true);
  });

  it('follows a quarter-circle path (Pappus: V = A · R · θ) and keeps volume under twist', () => {
    // path: arc of radius 50 about (−50, 0) in the top plane, starting at the origin heading along the profile normal
    const pathSketch = (): Sketch => {
      let s = emptySketch('pa', 'pa');
      const c = addPoint(s, -50, 0); s = c.sketch;
      const a = addPoint(s, 0, 0); s = a.sketch;
      const b = addPoint(s, -50, 50); s = b.sketch;
      return { ...s, entities: [...s.entities, { id: 'arc1', type: 'arc', c: c.id, p1: a.id, p2: b.id }] };
    };
    const doc = (twist: number): PartDoc => ({
      name: 'sw',
      features: [
        profile(),
        sketchF('pa', ORIGIN_PLANES.XZ, pathSketch()),
        { id: 'sw', type: 'sweep', name: 'sw', profileSketchId: 'pf', pathSketchId: 'pa', twist, endScale: 1, operation: 'new' },
      ],
    });
    const r = regenerate(doc(0));
    expect(r.errors.sw).toBeUndefined();
    near(volumeOf(r.bodies[0].geometry), 100 * 50 * (Math.PI / 2), 0.005);
    expect(closedManifold(r.bodies[0].geometry)).toBe(true);
    near(volumeOf(regenerate(doc(90)).bodies[0].geometry), 100 * 50 * (Math.PI / 2), 0.01);
  });

  it('scales the section linearly: frustum volume', () => {
    const doc: PartDoc = {
      name: 'sw',
      features: [
        profile(),
        sketchF('pa', ORIGIN_PLANES.YZ, polySketch([[0, 0], [60, 0]], false)),
        { id: 'sw', type: 'sweep', name: 'sw', profileSketchId: 'pf', pathSketchId: 'pa', twist: 0, endScale: 2, operation: 'new' },
      ],
    };
    // A(s) = 100·(1 + s/60)² → V = 100·60·(1 + 1 + 1/3)·… = 100·60·7/3
    near(volumeOf(regenerate(doc).bodies[0].geometry), (100 * 60 * 7) / 3, 0.003);
  });

  it('reports a missing path', () => {
    const doc: PartDoc = { name: 'sw', features: [profile(), sketchF('pa', ORIGIN_PLANES.YZ, emptySketch('pa', 'pa')), { id: 'sw', type: 'sweep', name: 'sw', profileSketchId: 'pf', pathSketchId: 'pa', twist: 0, endScale: 1, operation: 'new' }] };
    expect(regenerate(doc).errors.sw).toBe('sweep-path');
  });
});

describe('Surfaces and Thicken', () => {
  const surf = (over: Partial<Extract<Feature, { type: 'surface' }>>): Feature => ({
    id: 'sf', type: 'surface', name: 'sf', kind: 'extrude', sketchId: 'c', distance: 40, direction: 'normal', axis: 'Y', angle: 360, sketchIds: [], pathSketchId: '', ...over,
  });
  // open L-shaped curve 30 + 20 mm on the front plane
  const curve = () => sketchF('c', ORIGIN_PLANES.XY, polySketch([[0, 20], [0, 0], [30, 0]], false));

  it('extrudes an open curve into a surface (area = length × distance) and stays out of the solids', () => {
    const r = regenerate({ name: 's', features: [curve(), surf({})] });
    expect(r.errors.sf).toBeUndefined();
    expect(r.bodies).toHaveLength(0);
    expect(r.surfaces).toHaveLength(1);
    near(r.surfaces[0].area, 50 * 40, 1e-6);
  });

  it('thickens the surface into a watertight solid (volume ≈ area × t) and consumes it', () => {
    const r = regenerate({ name: 's', features: [curve(), surf({}), { id: 'tk', type: 'thicken', name: 'tk', surfaceId: 'sf', thickness: 2, side: 'both', operation: 'new' }] });
    expect(r.errors.tk).toBeUndefined();
    expect(r.surfaces).toHaveLength(0);
    expect(closedManifold(r.bodies[0].geometry)).toBe(true);
    // mid-surface thickening of an L: exact apart from the mitred corner
    near(volumeOf(r.bodies[0].geometry), 50 * 40 * 2, 0.01);
  });

  it('revolves a line into a cylinder surface and thickens it outwards into a tube', () => {
    const doc: PartDoc = {
      name: 's',
      features: [
        sketchF('c', ORIGIN_PLANES.XY, polySketch([[20, 0], [20, 50]], false)),
        surf({ kind: 'revolve', axis: 'Y', angle: 360 }),
        { id: 'tk', type: 'thicken', name: 'tk', surfaceId: 'sf', thickness: 3, side: 'out', operation: 'new' },
      ],
    };
    const r = regenerate(doc);
    expect(r.errors.tk).toBeUndefined();
    expect(closedManifold(r.bodies[0].geometry)).toBe(true);
    // 96-gon tube, 20 → 23 mm radius, 50 mm long
    near(volumeOf(r.bodies[0].geometry), Math.PI * (23 ** 2 - 20 ** 2) * 50, 0.01);
  });

  it('lofts open curves and rejects mixed open / closed sections', () => {
    const top: PlaneFrame = { origin: [0, 0, 30], normal: [0, 0, 1], xDir: [1, 0, 0] };
    const ok = regenerate({ name: 's', features: [
      sketchF('a', ORIGIN_PLANES.XY, polySketch([[0, 0], [40, 0]], false)),
      sketchF('b', top, polySketch([[0, 10], [40, 10]], false)),
      surf({ kind: 'loft', sketchIds: ['a', 'b'] }),
    ] });
    expect(ok.errors.sf).toBeUndefined();
    near(ok.surfaces[0].area, 40 * Math.hypot(30, 10), 1e-6);
    const bad = regenerate({ name: 's', features: [
      sketchF('a', ORIGIN_PLANES.XY, polySketch([[0, 0], [40, 0]], false)),
      sketchF('b', top, polySketch(rect(20, 20), true)),
      surf({ kind: 'loft', sketchIds: ['a', 'b'] }),
    ] });
    expect(bad.errors.sf).toBe('surf-curve');
  });

  it('needs a surface to thicken', () => {
    expect(regenerate({ name: 's', features: [{ id: 'tk', type: 'thicken', name: 'tk', surfaceId: 'nope', thickness: 2, side: 'out', operation: 'new' }] }).errors.tk).toBe('thicken-surface');
  });
});
