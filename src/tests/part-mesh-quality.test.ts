/**
 * Part Studio mesh quality: booleans give closed solids (no openings), volumes match hand
 * calculations, open sketch profiles are closed or reported with the gap, curves follow the
 * chordal tessellation tolerance and display normals keep creases while curved faces read round.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { addCircle, addRectangle, addPoint, addLine, type Sketch } from '@/cad/part/sketch';
import {
  regenerate, volumeOf, newSketchFeature, ORIGIN_PLANES, planeFromFace, worldToSketch, featureEdges, toBinarySTL,
  type PartDoc, type HoleFeature, type SketchFeature,
} from '@/cad/part/features';
import { checkManifold, smoothShade, crackLimit } from '@/cad/part/meshQuality';
import { segmentsPerTurn, withTessQuality, getTessQuality } from '@/cad/part/tessellation';
import { detectProfiles, AUTO_CLOSE_TOL } from '@/cad/part/profiles';
import { ownerPart, poly } from './partMeshFixtures';

/** No opening larger than the crack limit (tangent-contact slivers are sub-visible). */
function expectClosed(g: THREE.BufferGeometry) {
  const r = checkManifold(g);
  expect(r.triangles).toBeGreaterThan(0);
  expect(r.openLength).toBeLessThanOrEqual(crackLimit(g));
  return r;
}

/** 100 × 60 × 20 plate on the top plane (x 0…100, z −60…0, y 0…20). */
function plate(): PartDoc {
  const doc: PartDoc = { name: 'B', features: [] };
  const s = newSketchFeature(doc, ORIGIN_PLANES.XZ, 'XZ');
  s.sketch = addRectangle(s.sketch, { x: 0, y: 0 }, { x: 100, y: 60 }).sketch;
  doc.features.push(s, { id: 'e', type: 'extrude', name: 'E', sketchId: s.id, regionKeys: [], distance: 20, direction: 'normal', operation: 'new' });
  return doc;
}
const top = planeFromFace(new THREE.Vector3(0, 20, 0), new THREE.Vector3(0, 1, 0));
const w = (x: number, z: number) => { const q = worldToSketch(top, new THREE.Vector3(x, 20, z)); return [q.x, q.y] as [number, number]; };
function onTop(doc: PartDoc, draw: (s: SketchFeature) => void, depth: number, op: 'cut' | 'join' = 'cut') {
  const s = newSketchFeature(doc, top, 'Face');
  draw(s);
  doc.features.push(s, { id: `f${doc.features.length}`, type: 'extrude', name: 'F', sketchId: s.id, regionKeys: [], distance: depth, direction: 'reverse', operation: op });
  return doc;
}
const PLATE = 100 * 60 * 20;

describe('booleans yield closed solids with exact volumes', () => {
  it('owner part (Ø500 disc ∪ chamfered block − polyline pocket − Ø20 hole): one closed body, volume = hand calculation', () => {
    const r = regenerate(ownerPart());
    expect(r.errors).toEqual({});
    expect(r.bodies).toHaveLength(1);
    const g = r.bodies[0].geometry;
    expectClosed(g);
    // disc ∪ block: πR²·h + block − circular segment beyond x = 60 (R = 250)
    const R = 250, d = 60;
    const segment = R * R * Math.acos(d / R) - d * Math.sqrt(R * R - d * d);
    const block = 260 * 600 - 2 * (20 * 20) / 2;
    const union = (Math.PI * R * R + block - segment) * 100;
    const pocket = 20250 * 60; // shoelace area of the pentagon × depth
    const hole = Math.PI * 10 * 10 * 100;
    expect(volumeOf(g) / (union - pocket - hole)).toBeCloseTo(1, 3);
  });

  it('pocket flush with a side face (coplanar walls)', () => {
    const r = regenerate(onTop(plate(), (s) => { s.sketch = poly(s.sketch, [w(60, 0), w(100, 0), w(100, -30), w(60, -30)]); }, 10));
    expect(r.errors).toEqual({});
    expectClosed(r.bodies[0].geometry);
    expect(volumeOf(r.bodies[0].geometry) / (PLATE - 40 * 30 * 10)).toBeCloseTo(1, 4); // a ±1 µm nudge retry is allowed
  });

  it('slot through the full width and thickness splits the plate into two closed bodies', () => {
    const r = regenerate(onTop(plate(), (s) => { s.sketch = poly(s.sketch, [w(40, 0), w(60, 0), w(60, -60), w(40, -60)]); }, 20));
    expect(r.errors).toEqual({});
    const total = r.bodies.reduce((v, b) => { expectClosed(b.geometry); return v + volumeOf(b.geometry); }, 0);
    expect(total).toBeCloseTo(PLATE - 20 * 60 * 20, 0);
  });

  it('pocket as deep as the plate (cap coplanar with the bottom face)', () => {
    const r = regenerate(onTop(plate(), (s) => { s.sketch = poly(s.sketch, [w(20, -20), w(40, -20), w(40, -40), w(20, -40)]); }, 20));
    expect(r.errors).toEqual({});
    expectClosed(r.bodies[0].geometry);
    expect(volumeOf(r.bodies[0].geometry)).toBeCloseTo(PLATE - 20 * 20 * 20, 0);
  });

  it('circular pocket tangent to the plate edge', () => {
    const r = regenerate(onTop(plate(), (s) => { const [x, y] = w(50, -10); s.sketch = addCircle(s.sketch, { x, y }, 10).sketch; }, 10));
    expect(r.errors).toEqual({});
    expectClosed(r.bodies[0].geometry);
    expect(volumeOf(r.bodies[0].geometry) / (PLATE - Math.PI * 100 * 10)).toBeCloseTo(1, 3);
  });

  it('join with coplanar top and side faces', () => {
    const doc = onTop(plate(), (s) => { s.sketch = poly(s.sketch, [w(100, 0), w(140, 0), w(140, -60), w(100, -60)]); }, 20, 'join');
    const j = regenerate(doc);
    expect(j.errors).toEqual({});
    expect(j.bodies).toHaveLength(1);
    expectClosed(j.bodies[0].geometry);
    expect(volumeOf(j.bodies[0].geometry)).toBeCloseTo(140 * 60 * 20, 0);
  });

  it('counterbore hole tool is one closed solid; material removed = Ø11 × 6 + Ø6.6 through', () => {
    const doc = plate();
    const [cx, cy] = w(50, -30);
    const hole: HoleFeature = {
      id: 'h', type: 'hole', name: 'H', holeType: 'counterbore', standardSize: 'M6', diameter: 6.6, depth: 20, isThroughAll: true,
      cboreDiameter: 11, cboreDepth: 6, plane: top, center: { x: cx, y: cy },
    };
    doc.features.push(hole);
    const r = regenerate(doc);
    expect(r.errors).toEqual({});
    expectClosed(r.tools.h);
    expectClosed(r.bodies[0].geometry);
    const n = segmentsPerTurn(5.5);
    const polyArea = (rad: number) => 0.5 * n * rad * rad * Math.sin((2 * Math.PI) / n);
    const removed = polyArea(5.5) * 6 + polyArea(3.3) * 14;
    expect((PLATE - volumeOf(r.bodies[0].geometry)) / removed).toBeCloseTo(1, 3);
  });
});

describe('open sketch profiles', () => {
  const pocket = (gap: number) => onTop(plate(), (s) => {
    let sk = poly(s.sketch, [w(20, -20), w(60, -20), w(60, -40), w(20, -40)], false); // three sides
    const a = addPoint(sk, ...w(20, -40)); sk = a.sketch;
    const b = addPoint(sk, ...w(20, -20 - gap)); sk = b.sketch;
    s.sketch = addLine(sk, a.id, b.id).sketch; // fourth side stops `gap` short of the start
  }, 5);
  const sketchOf = (doc: PartDoc): Sketch => (doc.features[2] as SketchFeature).sketch;

  it(`closes a gap below ${AUTO_CLOSE_TOL} mm automatically`, () => {
    const doc = pocket(0.2);
    expect(detectProfiles(sketchOf(doc)).autoClosed).toBe(1);
    const r = regenerate(doc);
    expect(r.errors).toEqual({});
    expectClosed(r.bodies[0].geometry);
    expect((PLATE - volumeOf(r.bodies[0].geometry)) / (40 * 20 * 5)).toBeCloseTo(1, 2);
  });

  it('rejects a larger gap with an error that points at it; the body stays intact', () => {
    const r = regenerate(pocket(2));
    const err = r.errors.f2;
    expect(err).toMatch(/^open-profile:/);
    const [, at, gap] = err.split(':');
    const [x, y] = at.split(',').map(Number);
    const ends = [w(20, -22), w(20, -20)];
    expect(ends.some(([ex, ey]) => Math.hypot(ex - x, ey - y) < 0.01)).toBe(true);
    expect(Number(gap)).toBeCloseTo(2, 2);
    expect(volumeOf(r.bodies[0].geometry)).toBeCloseTo(PLATE, 0);
  });
});

describe('curve tessellation', () => {
  it('follows the chordal tolerance, clamped, multiple of 4', () => {
    expect(getTessQuality()).toBe('normal');
    for (const r of [1, 5, 10, 50, 250]) {
      const n = segmentsPerTurn(r);
      expect(n % 4).toBe(0);
      expect(n).toBeGreaterThanOrEqual(64);
      expect(n).toBeLessThanOrEqual(256);
    }
    expect(segmentsPerTurn(5)).toBeGreaterThan(60); // a Ø10 hole is not a decagon
    expect(segmentsPerTurn(250)).toBe(256);
    expect(segmentsPerTurn(250, 'coarse')).toBeLessThan(segmentsPerTurn(250, 'normal'));
    expect(segmentsPerTurn(250, 'fine')).toBeGreaterThan(segmentsPerTurn(250, 'normal'));
    // sagitta of the normal-quality Ø500 disc stays below 0.02 mm
    const n = segmentsPerTurn(250);
    expect(250 * (1 - Math.cos(Math.PI / n))).toBeLessThan(0.02);
  });

  it('fine (export) tessellation gives more triangles; the quality is restored afterwards', () => {
    const normal = regenerate(ownerPart()).bodies[0].geometry;
    const fine = withTessQuality('fine', () => regenerate(ownerPart()).bodies[0].geometry);
    expect(getTessQuality()).toBe('normal');
    const tris = (g: THREE.BufferGeometry) => g.getAttribute('position').count / 3;
    expect(tris(fine)).toBeGreaterThan(tris(normal));
    expectClosed(fine);
    expect(new DataView(toBinarySTL([fine])).getUint32(80, true)).toBe(tris(fine));
  });
});

describe('display normals and edges', () => {
  const disc = () => {
    const doc: PartDoc = { name: 'D', features: [] };
    const s = newSketchFeature(doc, ORIGIN_PLANES.XZ, 'XZ');
    s.sketch = addCircle(s.sketch, { x: 0, y: 0 }, 250).sketch;
    doc.features.push(s, { id: 'e', type: 'extrude', name: 'E', sketchId: s.id, regionKeys: [], distance: 100, direction: 'normal', operation: 'new' });
    return regenerate(doc).bodies[0].geometry;
  };

  it('crease-angle normals: the cylinder wall is smooth (radial), the caps stay flat', () => {
    const src = disc();
    const g = smoothShade(src, 30);
    expect(smoothShade(src, 30)).toBe(g); // cached per geometry
    const p = g.getAttribute('position'), n = g.getAttribute('normal');
    let side = 0, cap = 0;
    for (let i = 0; i < p.count; i++) {
      const nv = new THREE.Vector3().fromBufferAttribute(n, i);
      const pv = new THREE.Vector3().fromBufferAttribute(p, i);
      if (Math.abs(nv.y) > 0.5) { expect(Math.abs(nv.y)).toBeCloseTo(1, 6); cap++; continue; }
      const radial = new THREE.Vector3(pv.x, 0, pv.z).normalize();
      expect(nv.angleTo(radial)).toBeLessThan((0.5 * Math.PI) / 180); // vertex normal = surface normal
      side++;
    }
    expect(side).toBeGreaterThan(0);
    expect(cap).toBeGreaterThan(0);
  });

  it('edge lines show the two rims only, not the tessellation seams of the wall', () => {
    const e = featureEdges(disc(), 25);
    let vertical = 0;
    for (let i = 0; i < e.length; i += 6) if (Math.abs(e[i + 1] - e[i + 4]) > 1e-6) vertical++;
    expect(vertical).toBe(0);
    expect(e.length).toBeGreaterThan(0);
  });
});
