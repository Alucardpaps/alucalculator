/**
 * Body-of-revolution analysis of meshes WITHOUT a feature tree (STEP / STL imports) and the ISO 129-1
 * dimensioning / ISO 128-30 view layout derived from it: rings, washers, spur gears, bolt-circle flanges,
 * counterbores, keyway shafts. Synthetic meshes come from the Part Studio kernel, then the tree is dropped.
 * Heuristic Tier (geometric classification), regression tests for src/design-studio/drawing/meshRevolve.ts.
 */
import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { regenerate, type PartDoc, type Feature, type PlaneFrame } from '@/cad/part/features';
import { buildTemplate } from '@/cad/part/templates';
import { emptySketch, addCircle } from '@/cad/part/sketch';
import { analyzeRevolvedMesh } from '@/design-studio/drawing/meshRevolve';
import { generateTechnicalDrawingSVG, sheetMassProperties, worldAxisGroups, orientPartForDrawing } from '@/design-studio/technicalDrawingGenerator';
import type { DesignPart } from '@/design-studio/designStore';

function docOf(id: string, v: Record<string, number>): PartDoc {
  const doc: PartDoc = { name: id, features: [] };
  doc.features = buildTemplate(doc, id, v)!;
  return doc;
}

/** Regenerate the doc, then wrap only the mesh (studio units = mm / 10) as an imported part: no partDoc. */
function meshPart(doc: PartDoc, name: string, id = 'p1'): DesignPart {
  const r = regenerate(doc);
  expect(Object.keys(r.errors)).toHaveLength(0);
  const g = r.bodies[0].geometry.clone().scale(0.1, 0.1, 0.1);
  g.computeVertexNormals();
  return {
    id, name, kind: 'imported-model',
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    visible: true, color: '#999', params: {}, customGeometry: g,
  } as unknown as DesignPart;
}

const geomOf = (p: DesignPart) => p.customGeometry as THREE.BufferGeometry;

const sheet = (part: DesignPart) =>
  generateTechnicalDrawingSVG(part, sheetMassProperties([part]), {
    sheetSize: 'A3', templateStyle: 'iso7200', lang: 'en', scale: 1, projection: 'first-angle',
    projectName: 'T', partName: part.name, materialName: 'Steel', massKg: 1, author: 'T', date: '2026-01-01',
  });

const frontView = (svg: string) => {
  const i = svg.indexOf('<!-- 1. FRONT VIEW -->');
  const j = svg.indexOf('<!-- ', i + 10);
  return svg.slice(i, j);
};

const revAxis = (part: DesignPart) =>
  worldAxisGroups(orientPartForDrawing(part)).find((gr) => gr.featureId === 'rev-axis')!.instances[0].axis;

/** Flange Ø100 x 12 with a Ø40 x 40 hub on top (axis +Y, y = 0..52). */
function flangeDoc(): PartDoc {
  const doc = docOf('cylinder', { D: 100, H: 12 });
  const top: PlaneFrame = { origin: [0, 12, 0], normal: [0, 1, 0], xDir: [1, 0, 0] };
  const sk = { id: 'skHub', type: 'sketch', name: 'Hub sketch', plane: top, planeLabel: 'Top face', visible: false, sketch: addCircle(emptySketch('skHub', 'skHub'), { x: 0, y: 0 }, 20).sketch } as unknown as Feature;
  const ex = { id: 'exHub', type: 'extrude', name: 'Hub', sketchId: 'skHub', regionKeys: [], distance: 40, direction: 'normal', operation: 'join' } as unknown as Feature;
  doc.features.push(sk, ex);
  return doc;
}
function boltCircle(doc: PartDoc, extra: Record<string, unknown> = {}): PartDoc {
  const top: PlaneFrame = { origin: [0, 12, 0], normal: [0, 1, 0], xDir: [1, 0, 0] };
  doc.features.push(
    { id: 'hb', type: 'hole', name: 'Bolt hole', holeType: 'simple', standardSize: 'Custom', diameter: 9, depth: 12, isThroughAll: true, direction: 'reverse', plane: top, planeLabel: 'Top face', center: { x: 35, y: 0 }, ...extra } as unknown as Feature,
    { id: 'pat', type: 'circularPattern', name: 'Bolt circle', targetFeatureId: 'hb', axis: 'Y', count: 8, totalAngle: 360 } as unknown as Feature,
  );
  return doc;
}

describe('Revolved mesh analysis and sheet (no feature tree)', { timeout: 30000 }, () => {
  it('1. ring D47/d35 x 17: diameters from vertex radii (ISO 129-1), circles in front view (ISO 128-30), centre lines (ISO 128-20)', () => {
    const part = meshPart(docOf('tube', { D: 47, d: 35, H: 17 }), 'Ring');
    const info = analyzeRevolvedMesh(geomOf(part), part.name)!;
    expect(info).not.toBeNull();
    expect(Math.abs(info.axis[1])).toBeGreaterThan(0.999);
    const outer = info.cylinders.find((c) => c.outer)!;
    const inner = info.cylinders.find((c) => !c.outer)!;
    expect(Math.abs(outer.r - 23.5)).toBeLessThan(0.01);
    expect(Math.abs(inner.r - 17.5)).toBeLessThan(0.01);
    expect(Math.abs(info.tMax - info.tMin - 17)).toBeLessThan(0.01);
    expect(info.slenderness).toBeLessThan(1);

    const svg = sheet(part);
    expect(svg).toContain('Ø47');
    expect(svg).toContain('Ø35');
    expect(svg).toMatch(/>\s*17(\.0+)?\s*</);
    expect(svg).not.toMatch(/>46\.\d*</);
    expect(svg).toContain('class="centre-lines"');
    expect(frontView(svg).split('class="fitted-circle"').length - 1).toBe(2);
    expect(Math.abs(revAxis(part)[2])).toBeGreaterThan(0.999);
    expect(svg).not.toContain('NaN');
  });

  it('2. thin washer D60/d47 x 0.5: no running ordinates (ISO 129-1 chain only for shafts), no THRU', () => {
    const part = meshPart(docOf('tube', { D: 60, d: 47, H: 0.5 }), 'Washer');
    const svg = sheet(part);
    expect(svg).toContain('Ø60');
    expect(svg).toContain('Ø47');
    expect(svg).toContain('0.5');
    expect(svg).not.toContain('data-dim="ordinate');
    expect(svg).not.toContain('rev-shoulders');
    expect(svg).not.toContain('THRU');
    expect(svg).not.toContain('NaN');
  });

  it('3. spur gear 2M 24T 20PA: ISO 2203 conventional representation, data table (ISO 1328-1 practice)', () => {
    const name = 'Spur gear 2M 24T 20PA 20FW';
    const part = meshPart(docOf('spurGear', { m: 2, z: 24, b: 20, bore: 12 }), name);
    const info = analyzeRevolvedMesh(geomOf(part), name)!;
    expect(info).not.toBeNull();
    expect(info.gear).toBeDefined();
    expect(info.gear!.z).toBe(24);
    expect(info.gear!.module).toBe(2);
    expect(info.gear!.moduleSource).toBe('name');
    expect(Math.abs(info.gear!.tipR - 26)).toBeLessThan(0.1);
    expect(info.gear!.pressureAngle).toBe(20);

    const svg = sheet(part);
    expect(svg).toContain('SPUR GEAR DATA');
    expect(svg).toContain('Ø52');
    expect(svg).toContain('Ø12 H7');
    expect(svg).toContain('class="pitch-circle"');
    expect(svg).toContain('class="pitch-line"');
    // teeth are not drawn one by one
    const visible = (frontView(svg).match(/data-layer="VISIBLE"/g) ?? []).length;
    expect(visible).toBeLessThan(200);
    expect(svg).not.toContain('NaN');
  });

  // Regression: the seeded cylinder scan finds only one hole of a patterned bolt circle; meshRevolve.ts
  // recovers the siblings on the same pitch circle (wall-triangle clusters + Kåsa circle fit).
  it('4. flanged hub with 8x D9 on PCD 70: hole-pattern callout with EQS, PCD circle (ISO 129-1 / ISO 128-20)', () => {
    const part = meshPart(boltCircle(flangeDoc()), 'Flanged hub');
    const info = analyzeRevolvedMesh(geomOf(part), part.name)!;
    expect(info).not.toBeNull();
    expect(info.holes.length).toBeGreaterThan(0);
    const h = info.holes[0];
    expect(h.count).toBe(8);
    expect(Math.abs(h.r - 4.5)).toBeLessThan(0.01);
    expect(Math.abs(h.pcdR - 35)).toBeLessThan(0.01);
    expect(h.equalSpacing).toBe(true);
    expect(h.through).toBe(true);

    const svg = sheet(part);
    expect(svg).toContain('8× Ø9 THRU');
    expect(svg).toContain('EQS on PCD Ø70');
    expect(svg).toContain('class="pcd"');
    // holes are located by the pitch circle, not by ordinates from the bounding-box corner
    expect(svg).not.toMatch(/>H[12]</);
    expect(svg).not.toMatch(/>(15|85)(\.0+)?</);
    expect(svg).not.toContain('NaN');
  });

  it('5. counterbored bolt holes D9 + D15 depth 5 merge into one set (ISO 129-1 callout)', () => {
    const part = meshPart(boltCircle(flangeDoc(), { holeType: 'counterbore', cboreDiameter: 15, cboreDepth: 5 }), 'Counterbored flange');
    const info = analyzeRevolvedMesh(geomOf(part), part.name)!;
    expect(info).not.toBeNull();
    expect(info.holes).toHaveLength(1);
    expect(info.holes[0].count).toBe(8);
    expect(Math.abs(info.holes[0].r - 4.5)).toBeLessThan(0.01);
    expect(info.holes[0].cbore).toBeDefined();
    expect(Math.abs(info.holes[0].cbore!.r - 7.5)).toBeLessThan(0.01);
    expect(Math.abs(info.holes[0].cbore!.depth - 5)).toBeLessThan(0.01);
    const svg = sheet(part);
    expect(svg).toContain('⌴ Ø15');
    expect(svg).not.toContain('NaN');
  });

  it('6. keyway shaft D30 x 120 without tree: shaft lies along X (ISO 128-30), keyway width 8 (DIN 6885-1)', () => {
    const part = meshPart(docOf('keywayShaft', { d: 30, L: 120, lk: 40 }), 'Shaft');
    const info = analyzeRevolvedMesh(geomOf(part), part.name)!;
    expect(info).not.toBeNull();
    expect(info.slenderness).toBeGreaterThan(1);
    expect(Math.abs(revAxis(part)[0])).toBeGreaterThan(0.999);
    const svg = sheet(part);
    expect(svg).toContain('Ø30');
    expect(svg).toMatch(/>8(\.0+)?</);
    expect(svg).not.toContain('NaN');
  });

  it('7. prismatic box 60 x 40 x 30 is not a body of revolution (Cartesian dimensioning kept)', () => {
    const part = meshPart(docOf('box', { L: 60, W: 40, H: 30 }), 'Box');
    expect(analyzeRevolvedMesh(geomOf(part), part.name)).toBeNull();
  });
});
