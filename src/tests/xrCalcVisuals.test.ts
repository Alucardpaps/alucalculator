import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { CALCULATOR_REGISTRY_V2 } from '@/calculators/registry-v2';
import type { CalculatorSchemaV2 } from '@/types/calculator-schema-v2';
import { defaultValues, evaluateForm, renderability } from '@/design-studio/xr/xrCalcForm';
import { flattenRows, groupInputs, keypadPress, paginateRows, parseKeypadValue } from '@/design-studio/xr/xrKeypad';
import {
  DESK_BOX_M,
  DESK_MAX_H_M,
  DESK_TRIANGLE_BUDGET,
  beamExaggeration,
  beamParams,
  boltParams,
  buildBeam,
  buildBolt,
  buildFamily,
  buildGear,
  buildShaft,
  buildSpring,
  deflectionShape,
  detectFamily,
  extractSeries,
  gearParams,
  gearSet,
  hexHead,
  outputNumbers,
  resultVerdict,
  signedVolume,
  springParams,
  triangleCount,
  vertexCount,
  visualKey,
  type Built,
  type VisualFamily,
} from '@/design-studio/xr/xrCalcVisualGeo';
import { gearOutline, pitchRadius, type GearSet, type Pt } from '@/design-studio/xr/xrCalcGearGeo';

type Vals = Record<string, number | string | boolean>;

const tris = (b: Built) => triangleCount(b.body) + (b.accent ? triangleCount(b.accent) : 0);

/** Finite positions + unit normals, a sane fitted bounding box resting on the desk, outward closed body. */
function expectSaneModel(b: Built, label: string, closed = true) {
  for (const g of [b.body, b.accent].filter(Boolean) as THREE.BufferGeometry[]) {
    const p = g.getAttribute('position').array as Float32Array;
    expect(p.length, label).toBeGreaterThan(0);
    expect(p.every(Number.isFinite), `${label}: finite positions`).toBe(true);
    const n = g.getAttribute('normal');
    if (n) {
      for (let i = 0; i < n.count; i++) {
        const l = Math.hypot(n.getX(i), n.getY(i), n.getZ(i));
        expect(Math.abs(l - 1) < 1e-3, `${label}: unit normal`).toBe(true);
      }
    }
  }
  b.body.computeBoundingBox();
  const bb = b.body.boundingBox!;
  const size = bb.getSize(new THREE.Vector3());
  const max = Math.max(size.x, size.y, size.z);
  expect(max, `${label}: fits the desk box`).toBeLessThanOrEqual(DESK_BOX_M + 1e-6);
  expect(max, `${label}: not microscopic`).toBeGreaterThan(0.1);
  expect(size.y, `${label}: below the panels`).toBeLessThanOrEqual(DESK_MAX_H_M + 1e-6);
  expect(Math.abs(bb.min.y), `${label}: rests on the desk`).toBeLessThan(1e-6);
  expect(Math.abs(bb.min.x + bb.max.x), `${label}: centred x`).toBeLessThan(1e-4);
  expect(Math.abs(bb.min.z + bb.max.z), `${label}: centred z`).toBeLessThan(1e-4);
  // winding agrees with the stored normals (no inside-out faces)
  const pa = b.body.getAttribute('position');
  const na = b.body.getAttribute('normal');
  const A = new THREE.Vector3();
  const B = new THREE.Vector3();
  const C = new THREE.Vector3();
  const N = new THREE.Vector3();
  let bad = 0;
  for (let i = 0; i < pa.count; i += 3) {
    A.fromBufferAttribute(pa, i);
    B.fromBufferAttribute(pa, i + 1).sub(A);
    C.fromBufferAttribute(pa, i + 2).sub(A);
    const f = B.cross(C);
    if (f.lengthSq() < 1e-16) continue;
    N.set(na.getX(i) + na.getX(i + 1) + na.getX(i + 2), na.getY(i) + na.getY(i + 1) + na.getY(i + 2), na.getZ(i) + na.getZ(i + 1) + na.getZ(i + 2));
    if (f.dot(N) < 0) bad++;
  }
  expect(bad, `${label}: faces wound against their normals`).toBe(0);
  if (closed) expect(signedVolume(b.body), `${label}: outward closed shell`).toBeGreaterThan(0);
}

// ----------------------------------------------------------------------------- 2D gear mesh checks

function inside(pt: Pt, poly: Pt[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i];
    const [xj, yj] = poly[j];
    if (yi > pt[1] !== yj > pt[1] && pt[0] < ((xj - xi) * (pt[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

function dense(poly: Pt[], k = 6): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < poly.length; i++) {
    const [x0, y0] = poly[i];
    const [x1, y1] = poly[(i + 1) % poly.length];
    for (let s = 0; s < k; s++) out.push([x0 + ((x1 - x0) * s) / k, y0 + ((y1 - y0) * s) / k]);
  }
  return out;
}

function placed(set: GearSet, i: number, dTheta = 0): Pt[] {
  const g = set.gears[i];
  return gearOutline(g.spec, g.theta + dTheta).map(([x, y]) => [x + g.cx, y + g.cy] as Pt);
}

function minDist(a: Pt[], b: Pt[]): number {
  let d = Infinity;
  for (const p of a) for (const q of b) d = Math.min(d, Math.hypot(p[0] - q[0], p[1] - q[1]));
  return d;
}

/** Rolls the set through one tooth pitch of gear 0 and checks no two meshing outlines overlap, while they stay engaged. */
function expectMeshes(set: GearSet, label: string, ratios: number[]) {
  const z0 = set.gears[0].spec.z;
  const m = set.gears[0].spec.m;
  for (let step = 0; step < 6; step++) {
    const d0 = ((2 * Math.PI) / z0) * (step / 6);
    const outl = set.gears.map((_, i) => placed(set, i, d0 * ratios[i]));
    for (let i = 0; i < set.gears.length; i++) {
      for (let j = i + 1; j < set.gears.length; j++) {
        const gi = set.gears[i];
        const gj = set.gears[j];
        const ringJ = !!gj.spec.internal;
        const cd = Math.hypot(gi.cx - gj.cx, gi.cy - gj.cy);
        const meshes = ringJ ? Math.abs(cd - (pitchRadius(gj.spec) - pitchRadius(gi.spec))) < m * 0.6 : Math.abs(cd - pitchRadius(gi.spec) - pitchRadius(gj.spec)) < m * 1.2;
        if (!meshes) continue;
        // only points that can touch the mate matter (inside its tip circle band)
        const near = (pts: Pt[], g: typeof gi, r: number) => pts.filter((p) => Math.abs(Math.hypot(p[0] - g.cx, p[1] - g.cy) - r) < 2.5 * m);
        const A = near(dense(outl[i]), gj, pitchRadius(gj.spec));
        const B = near(dense(outl[j]), gi, pitchRadius(gi.spec));
        if (ringJ) {
          // planet inside the ring bore everywhere, ring teeth outside the planet
          expect(A.filter((p) => !inside(p, outl[j])).length, `${label}: planet ${i} cuts ring (step ${step})`).toBe(0);
          expect(B.filter((p) => inside(p, outl[i])).length, `${label}: ring cuts planet ${i} (step ${step})`).toBe(0);
        } else {
          expect(A.filter((p) => inside(p, outl[j])).length, `${label}: gear ${i} cuts gear ${j} (step ${step})`).toBe(0);
          expect(B.filter((p) => inside(p, outl[i])).length, `${label}: gear ${j} cuts gear ${i} (step ${step})`).toBe(0);
        }
        // engaged: teeth come within a fraction of the module of each other
        expect(minDist(A, B), `${label}: ${i}/${j} engaged`).toBeLessThan(0.25 * m);
      }
    }
  }
}

describe('family detection', () => {
  it('maps real registry keys to a model family', () => {
    const fam = (k: string) => detectFamily(k, CALCULATOR_REGISTRY_V2[k] ? k : '', CALCULATOR_REGISTRY_V2[k]?.metadata.category, CALCULATOR_REGISTRY_V2[k]?.metadata.title);
    expect(fam('gear-spur')).toBe('gear');
    expect(fam('planetary-gear')).toBe('gear');
    expect(fam('worm-gear')).toBe('gear');
    expect(fam('agma-gear-analysis')).toBe('gear');
    expect(fam('spring-design')).toBe('spring');
    expect(fam('bolt-stress')).toBe('bolt');
    expect(fam('fasteners')).toBe('bolt');
    expect(fam('thread-geometry')).toBe('bolt');
    expect(fam('beam-deflection')).toBe('beam');
    expect(fam('sfd-bmd-academic')).toBe('beam');
    expect(fam('concrete-beam-design')).toBe('rcSection');
    expect(fam('torsion-shaft')).toBe('shaft');
    expect(fam('torsion-non-circular')).toBe('bar');
    expect(fam('shaft-design')).toBe('shaft');
    expect(fam('bearings')).toBe('bearing');
    expect(fam('bearings-advanced')).toBe('bearing');
    expect(fam('foundation-bearing')).toBe('none');
    expect(fam('ohms-law')).toBe('none');
    expect(fam('vat-calculator')).toBe('none');
  });
});

describe('keypad', () => {
  const press = (keys: string[]) => keys.reduce((b, k) => keypadPress(b, k as never), '');
  it('builds numbers key by key', () => {
    expect(press(['1', '2', '.', '5'])).toBe('12.5');
    expect(press(['.', '5'])).toBe('0.5');
    expect(press(['1', '.', '2', '.', '3'])).toBe('1.23');
    expect(press(['0', '7'])).toBe('7');
    expect(press(['5', '±'])).toBe('-5');
    expect(press(['5', '±', '±'])).toBe('5');
    expect(press(['1', '2', '⌫'])).toBe('1');
    expect(press(['1', '2', 'C'])).toBe('');
  });
  it('parses and clamps', () => {
    expect(parseKeypadValue('12.5')).toBe(12.5);
    expect(parseKeypadValue('150', { min: 1, max: 100 })).toBe(100);
    expect(parseKeypadValue('0.01', { min: 0.1 })).toBe(0.1);
    expect(parseKeypadValue('-3', { min: 0 })).toBe(0);
    expect(parseKeypadValue('7.')).toBe(7);
    expect(parseKeypadValue('')).toBeNull();
    expect(parseKeypadValue('-')).toBeNull();
    expect(parseKeypadValue('abc')).toBeNull();
  });
});

describe('input grouping', () => {
  it('groups by the schema group in first-appearance order, one fallback group otherwise', () => {
    const fields = [{ key: 'a', group: 'geometry' }, { key: 'b', group: 'load' }, { key: 'c', group: 'geometry' }, { key: 'd' }];
    const g = groupInputs(fields);
    expect(g.map((x) => x.group)).toEqual(['geometry', 'load', '']);
    expect(g[0].items.map((f) => f.key)).toEqual(['a', 'c']);
    expect(groupInputs([{ key: 'x' }, { key: 'y' }])).toHaveLength(1);
    const rows = flattenRows(fields);
    expect(rows.filter((r) => r.kind === 'header').map((r) => r.group)).toEqual(['geometry', 'load']);
    expect(flattenRows([{ key: 'x' }]).some((r) => r.kind === 'header')).toBe(false);
  });
  it('paginates without ending a page on a header', () => {
    const fields = Array.from({ length: 12 }, (_, i) => ({ key: `k${i}`, group: i < 6 ? 'g1' : 'g2' }));
    const pages = paginateRows(flattenRows(fields), 10);
    expect(pages.flat().filter((r) => r.kind === 'field')).toHaveLength(12);
    for (const p of pages) expect(p[p.length - 1].kind).toBe('field');
  });
});

describe('gear sets mesh', () => {
  it('spur pair: both gears drawn at the engine centre distance, wheel phased, no interference while rolling', { timeout: 60000 }, () => {
    for (const [z1, z2, x1, x2, beta] of [[20, 40, 0, 0, 0], [17, 53, 0.3, -0.3, 0], [12, 31, 0.5, 0, 0], [25, 25, 0, 0, 15], [8, 80, 0.6, 0, 0]]) {
      const p = gearParams({ m: 2, z1, z2, b: 20, alpha: 20, x1, x2, helixAngle: beta });
      const set = gearSet(p);
      expect(set.gears).toHaveLength(2);
      const label = `pair ${z1}/${z2} x=${x1}/${x2} β=${beta}`;
      expectMeshes(set, label, [1, -z1 / z2]);
    }
  });
  it('uses the engine working centre distance when it reports one', () => {
    const set = gearSet(gearParams({ m: 2, z1: 20, z2: 40, b: 20 }, { a: 61.3 }));
    expect(set.gears[1].cx).toBeCloseTo(61.3, 6);
  });
  it('planetary: sun, N planets and ring all mesh', { timeout: 60000 }, () => {
    for (const [zs, zp, N] of [[18, 18, 3], [24, 18, 4], [30, 21, 3]]) {
      const zr = zs + 2 * zp;
      const set = gearSet(gearParams({ m: 3, zs, zp, N, faceWidth: 30 }, { zr }));
      expect(set.gears).toHaveLength(N + 2);
      // ring fixed: sun turns 1, planets −zs/zp about their own axes relative to the carrier frame, ring 0 — check in the carrier frame
      const ratios = [1, ...Array.from({ length: N }, () => -zs / zp), -zs / zr];
      expectMeshes(set, `planetary ${zs}/${zp}/${zr} N=${N}`, ratios);
    }
  });
  it('worm: wheel gap faces the worm crest, worm at the centre distance', () => {
    const set = gearSet(gearParams({ m: 4, z1: 2, z2: 40, d1: 50, alpha: 20 }, { a: 105 }));
    expect(set.worm).toBeDefined();
    expect(set.worm!.cy).toBeCloseTo(-105, 6);
    const wheel = set.gears[0];
    // worm root clears the wheel tips
    const rf1 = Math.min(...set.worm!.profile.filter(([r]) => r > 1).map(([r]) => r));
    expect(105 - wheel.spec.ra).toBeGreaterThan(rf1);
    // a tooth gap of the wheel sits in the worm direction (−90°)
    const outline = gearOutline(wheel.spec, wheel.theta);
    const near = outline.filter(([x, y]) => Math.abs(Math.atan2(y, x) + Math.PI / 2) < 0.02);
    expect(Math.max(...near.map(([x, y]) => Math.hypot(x, y)))).toBeLessThan(pitchRadius(wheel.spec));
  });
});

describe('geometry builders', () => {
  it('gear pair grows with the tooth count and stays under the desk budget', () => {
    const a = buildGear(gearParams({ m: 3, z1: 12, z2: 24, b: 25 })).body;
    const b = buildGear(gearParams({ m: 3, z1: 24, z2: 48, b: 25 })).body;
    expect(vertexCount(b)).toBeGreaterThan(vertexCount(a));
    for (const [z1, z2] of [[12, 30], [24, 96], [60, 200], [200, 400]]) {
      const g = buildGear(gearParams({ m: 3, z1, z2, b: 25 }));
      expect(tris(g)).toBeLessThan(DESK_TRIANGLE_BUDGET);
      expectSaneModel(g, `gear ${z1}/${z2}`);
    }
  });
  it('spring: more coils → more vertices; pitch follows the engine deflection', () => {
    const a = buildSpring(springParams({ d: 5, D: 40, Na: 4 })).body;
    const b = buildSpring(springParams({ d: 5, D: 40, Na: 12 })).body;
    expect(vertexCount(b)).toBeGreaterThan(vertexCount(a));
    expect(triangleCount(buildSpring(springParams({ d: 5, D: 40, Na: 40 })).body)).toBeLessThan(DESK_TRIANGLE_BUDGET);
    expect(springParams({ d: 5, D: 40, Na: 10 }, { delta: 50 }).pitch).toBeCloseTo(5 + (1.15 * 50) / 10, 6);
  });
  it('bolt: longer bolt → more thread vertices, ISO 4017 head, root at the minor diameter', () => {
    const a = buildBolt(boltParams({ diameter: 12, length: 20, pitch: 1.75 })).body;
    const b = buildBolt(boltParams({ diameter: 12, length: 60, pitch: 1.75 })).body;
    expect(vertexCount(b)).toBeGreaterThan(vertexCount(a));
    expect(triangleCount(buildBolt(boltParams({ diameter: 8, length: 1000, pitch: 0.5 })).body)).toBeLessThan(DESK_TRIANGLE_BUDGET);
    expect(hexHead(10)).toEqual({ s: 16, k: 6.4 });
    expect(boltParams({ diameter: 10, pitch: 1.5, length: 40 }, { minorDiameter: 8.376 }).minor).toBe(8.376);
    expect(boltParams({ nominalDia: 10, pitch: 1.5 }).length).toBeNull();
  });
  it('shaft is a plain cylinder of the input size', () => {
    const s = buildShaft({ diameter: 30, length: 300 });
    s.body.computeBoundingBox();
    const sz = s.body.boundingBox!.getSize(new THREE.Vector3());
    expect(sz.x / sz.y).toBeCloseTo(10, 2);
  });
  it('beam variants stay under budget and react to inputs', () => {
    const box = beamParams({ length: 1000, height: 100, width: 50, webThk: 5, flangeThk: 8, profileType: 2, supportType: 1 });
    const iBeam = { ...box, profile: 'I' as const };
    expect(vertexCount(buildBeam(iBeam).body)).not.toBe(vertexCount(buildBeam(box).body));
    for (const profile of ['I', 'box', 'channel', 'rect'] as const)
      for (const support of ['simple', 'cantilever'] as const) {
        const b = buildBeam({ ...box, profile, support, deflection: 2 });
        expect(tris(b)).toBeLessThan(DESK_TRIANGLE_BUDGET);
        expectSaneModel(b, `beam ${profile} ${support}`);
      }
  });
  it('cantilever sags at the free end, away from the wall; the load arrow sits there', () => {
    const p = beamParams({ length: 1000, height: 100, width: 50, profileType: 1, supportType: 2 }, { deflection: 5 });
    const flat = buildBeam({ ...p, deflection: 0 });
    const sag = buildBeam(p);
    const fp = flat.body.getAttribute('position');
    const sp = sag.body.getAttribute('position');
    sag.body.computeBoundingBox();
    const bb = sag.body.boundingBox!;
    // compare vertex drops near the wall (min x) and at the free end (max x)
    let dropWall = 0;
    let dropFree = 0;
    const span = bb.max.x - bb.min.x;
    for (let i = 0; i < sp.count; i++) {
      const x = sp.getX(i);
      const d = fp.getY(i) - sp.getY(i);
      if (x > bb.max.x - span * 0.02) dropFree = Math.max(dropFree, d);
      else if (x < bb.min.x + span * 0.1) dropWall = Math.max(dropWall, d);
    }
    expect(dropFree).toBeGreaterThan(dropWall * 5);
    sag.accent!.computeBoundingBox();
    const ax = (sag.accent!.boundingBox!.min.x + sag.accent!.boundingBox!.max.x) / 2;
    expect(ax).toBeGreaterThan(bb.max.x - span * 0.1);
    expect(deflectionShape(0, 'cantilever')).toBe(0);
    expect(deflectionShape(1, 'cantilever')).toBe(1);
  });
  it('point load drawn at the engine input position a', () => {
    const p = beamParams({ L: 10, P: 50, a: 2 });
    expect(p.loadAt).toBeCloseTo(0.2, 6);
    const b = buildBeam(p);
    b.body.computeBoundingBox();
    b.accent!.computeBoundingBox();
    const bb = b.body.boundingBox!;
    const ax = (b.accent!.boundingBox!.min.x + b.accent!.boundingBox!.max.x) / 2;
    expect((ax - bb.min.x) / (bb.max.x - bb.min.x)).toBeLessThan(0.35);
  });
  it('beam deflection moves the vertices and is exaggerated only when tiny', () => {
    const p = beamParams({ length: 1000, height: 100, width: 50, profileType: 1, supportType: 1 });
    const flat = buildBeam({ ...p, deflection: 0 }).body;
    const sag = buildBeam({ ...p, deflection: 5 }).body;
    expect(Array.from(sag.getAttribute('position').array)).not.toEqual(Array.from(flat.getAttribute('position').array));
    expect(beamExaggeration(0, 1000)).toBe(1);
    expect(beamExaggeration(100, 1000)).toBe(1);
    expect(beamExaggeration(1, 1000)).toBeGreaterThan(1);
  });
  it('visualKey ignores inputs a model does not use', () => {
    expect(visualKey('gear', { m: 3, z1: 20, z2: 40, b: 25, T: 100 })).toBe(visualKey('gear', { m: 3, z1: 20, z2: 40, b: 25, T: 999 }));
    expect(visualKey('gear', { m: 3, z1: 20, z2: 40, b: 25 })).not.toBe(visualKey('gear', { m: 3, z1: 21, z2: 40, b: 25 }));
    expect(buildFamily('none', {})).toBeNull();
    expect(buildFamily('bearing', { model: 99999 })).toBeNull();
  });
});

describe('real schemas', () => {
  it('every registry calculator with a model family builds a sane model from its defaults, under the desk budget', async () => {
    const report: Record<string, number> = {};
    const expected: Record<string, VisualFamily> = {};
    for (const key of Object.keys(CALCULATOR_REGISTRY_V2)) {
      const e = CALCULATOR_REGISTRY_V2[key];
      const fam = detectFamily(key, key, e.metadata.category, e.metadata.title);
      if (fam === 'none') continue;
      expected[key] = fam;
      const schema = ((await e.loader()) as { default: CalculatorSchemaV2 }).default;
      if (!renderability(schema).ok) continue; // not shown in VR (desktop only)
      const values = defaultValues(schema) as Vals;
      const res = evaluateForm(schema, values);
      const built = buildFamily(fam, values, outputNumbers(res.outputs));
      expect(built, key).not.toBeNull();
      expect(tris(built!), key).toBeLessThan(DESK_TRIANGLE_BUDGET);
      expectSaneModel(built!, key);
      report[key] = tris(built!);
    }
    // every family with a builder is reached by at least one real calculator
    expect(new Set(Object.values(expected))).toEqual(new Set(['gear', 'shaft', 'bar', 'bolt', 'spring', 'beam', 'rcSection', 'bearing', 'vessel', 'hydraulic', 'pulleys', 'flywheel', 'weld', 'sheet', 'section', 'pipe', 'disc', 'cam', 'drag', 'torque', 'slab', 'butt']));
    console.info('[xrCalcVisuals] triangles', JSON.stringify(report));
    // ~8 s alone; in a full parallel run the first import of every registry schema module is
    // transformed while the other workers compete for CPU, which pushed it past 60 s.
  }, 240000);
  it('gear calculators draw every gear they compute', async () => {
    const load = async (k: string) => ((await CALCULATOR_REGISTRY_V2[k].loader()) as { default: CalculatorSchemaV2 }).default;
    const count = async (k: string) => {
      const s = await load(k);
      const v = defaultValues(s) as Vals;
      const set = gearSet(gearParams(v, outputNumbers(evaluateForm(s, v).outputs)));
      return { n: set.gears.length, worm: !!set.worm, set };
    };
    expect((await count('gear-spur')).n).toBe(2);
    expect((await count('agma-gear-analysis')).n).toBe(2);
    const w = await count('worm-gear');
    expect(w.n).toBe(1);
    expect(w.worm).toBe(true);
    const pl = await count('planetary-gear');
    expect(pl.n).toBe(2 + 3);
    expectMeshes((await count('gear-spur')).set, 'gear-spur defaults', [1, -0.5]);
  }, 60000);
});

describe('result helpers', () => {
  it('verdict only reflects what the engine reports', () => {
    expect(resultVerdict([{ warn: false }], [])).toBe('ok');
    expect(resultVerdict([{ warn: true }], [])).toBe('warn');
    expect(resultVerdict([{ warn: false }], [{ severity: 'warning' }])).toBe('warn');
    expect(resultVerdict([{ warn: false }], [{ severity: 'critical' }])).toBe('bad');
  });
  it('extracts an array output as a chart series', () => {
    expect(extractSeries(null)).toBeNull();
    expect(extractSeries({ outputs: { a: { value: 3 } } })).toBeNull();
    expect(extractSeries({ outputs: { a: { value: [1, 2, 3, 4] } } })?.points).toEqual([1, 2, 3, 4]);
    expect(extractSeries({ outputs: { a: { value: [{ x: 0, y: 1 }, { x: 1, y: 2 }, { x: 2, y: 3 }] } } })?.points).toEqual([1, 2, 3]);
  });
});
