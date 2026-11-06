/**
 * Weld Studio editor — Part-editor-style store actions for weld beads.
 *
 * Covers selectWeldBead, editWeldBead (validated edit), setWeldBeadTransform,
 * duplicateWeldBead and removeWeldBeadFeature, plus the engine rules they rely on.
 * Cites: ISO 2553:2019 (a = 0.7071 z for fillets, §8 weld side), EN 1993-1-8:2005 §4.5 / §4.7.1,
 * EN 1011-1:2009 Table 1 (thermal efficiency k), ISO 4063 (process numbers).
 */

import { describe, it, expect, beforeEach } from 'vitest';
import { useDesignStore } from '../design-studio/designStore';
import {
  applyWeldBeadEdit,
  calculateWeldProperties,
  throatFromSize,
  sizeFromThroat,
  WELD_LIMITS,
} from '../design-studio/weldments/weldmentEngine';
import type { WeldBead } from '../design-studio/weldments/weldmentTypes';

const s = () => useDesignStore.getState();

function addBead(over: Partial<WeldBead> = {}) {
  return s().addWeldBead({
    name: 'W1',
    type: 'fillet',
    standard: 'ISO 2553',
    partAId: 'a',
    partBId: 'b',
    position: { x: 10, y: 20, z: 30 },
    rotation: { x: 0, y: 0, z: 0 },
    legSizeMm: 6,
    lengthMm: 100,
    material: 'ER70S-6',
    ...over,
  });
}
const bead = (id: string) => s().weldBeads.find((w) => w.id === id)!;

describe('Weld editor store actions', () => {
  beforeEach(() => {
    s().clearScene();
    s().clearWeldBeads();
  });

  it('selectWeldBead selects the weld and clears the part selection', () => {
    s().addPart('box');
    const partId = s().parts[0].id;
    const id = addBead();
    s().select(partId);
    expect(s().selectedId).toBe(partId);

    s().selectWeldBead(id);
    expect(s().selectedWeldId).toBe(id);
    expect(s().selectedId).toBeNull();

    s().selectWeldBead('does-not-exist');
    expect(s().selectedWeldId).toBe(id);

    s().selectWeldBead(null);
    expect(s().selectedWeldId).toBeNull();
  });

  it('editWeldBead keeps leg size z and throat a consistent (fillet a = 0.7071 z)', () => {
    const id = addBead();
    s().editWeldBead(id, { legSizeMm: 10 });
    expect(bead(id).legSizeMm).toBe(10);
    expect(bead(id).throatThicknessA).toBe(7.1);
    expect(calculateWeldProperties(bead(id)).throatThicknessMm).toBe(7.1);

    // Editing the throat back-computes the leg size
    s().editWeldBead(id, { throatThicknessA: 4 });
    expect(bead(id).legSizeMm).toBeCloseTo(5.7, 5);
    expect(bead(id).throatThicknessA).toBe(4);
  });

  it('editWeldBead recomputes a on type change and seeds groove data for butt welds', () => {
    const id = addBead({ legSizeMm: 8 });
    s().editWeldBead(id, { type: 'butt' });
    const b = bead(id);
    expect(b.type).toBe('butt');
    expect(b.throatThicknessA).toBe(8); // full-penetration butt: a = t (EN 1993-1-8 §4.7.1)
    expect(b.grooveAngleDeg).toBe(60);
    expect(b.rootOpeningMm).toBe(2);
  });

  it('editWeldBead clamps sizes, lengths and intermittent pitch', () => {
    const id = addBead();
    s().editWeldBead(id, { legSizeMm: 999, lengthMm: -5 });
    expect(bead(id).legSizeMm).toBe(WELD_LIMITS.sizeMm.max);
    expect(bead(id).lengthMm).toBe(WELD_LIMITS.lengthMm.min);

    s().editWeldBead(id, { intermittent: true, segmentLengthMm: 50, pitchMm: 20 });
    expect(bead(id).pitchMm).toBeGreaterThan(bead(id).segmentLengthMm!);
  });

  it('editWeldBead stores side and process; both sides doubles deposited length', () => {
    const id = addBead({ legSizeMm: 6, lengthMm: 100 });
    const single = calculateWeldProperties(bead(id));
    s().editWeldBead(id, { side: 'both', process: '141' });
    const b = bead(id);
    expect(b.side).toBe('both');
    expect(b.process).toBe('141');
    const both = calculateWeldProperties(b);
    expect(both.totalLengthMm).toBe(2 * single.totalLengthMm);
    expect(both.designResistanceKn).toBeCloseTo(2 * single.designResistanceKn, 0);
    // TIG k = 0.6 vs MAG k = 0.8 (EN 1011-1 Table 1)
    expect(both.heatInputKjPerMm).toBeLessThan(single.heatInputKjPerMm);
  });

  it('setWeldBeadTransform merges partial position and rotation, ignoring non-finite values', () => {
    const id = addBead();
    s().setWeldBeadTransform(id, { position: { y: 55 }, rotation: { z: 90 } });
    expect(bead(id).position).toEqual({ x: 10, y: 55, z: 30 });
    expect(bead(id).rotation).toEqual({ x: 0, y: 0, z: 90 });
    s().setWeldBeadTransform(id, { position: { x: Number.NaN } });
    expect(bead(id).position.x).toBe(10);
  });

  it('duplicateWeldBead clones, offsets along the bead and selects the copy', () => {
    const id = addBead();
    s().cutWeldBead(id, { id: 'c1', type: 'rect', face: 'top', x: 0, y: 0, depth: 2 } as never);
    const copyId = s().duplicateWeldBead(id)!;
    expect(copyId).toBeTruthy();
    expect(copyId).not.toBe(id);
    expect(s().weldBeads).toHaveLength(2);
    expect(s().selectedWeldId).toBe(copyId);
    const c = bead(copyId);
    expect(c.legSizeMm).toBe(6);
    expect(c.position.z).toBeCloseTo(30 + 110, 5); // rotation y = 0 → offset along +Z by L + 10
    expect(c.cuts).toEqual([]); // machining belongs to the original bead
    expect(s().duplicateWeldBead('nope')).toBeNull();
  });

  it('removeWeldBeadFeature removes one cut or hole from a weld', () => {
    const id = addBead();
    s().cutWeldBead(id, { id: 'c1', type: 'rect', face: 'top', x: 0, y: 0, depth: 2 } as never);
    s().drillWeldBeadHole(id, { id: 'h1', size: 'M6', x: 0, y: 0, type: 'clearance' });
    s().drillWeldBeadHole(id, { id: 'h2', size: 'M8', x: 5, y: 0, type: 'clearance' });
    s().removeWeldBeadFeature(id, 'hole', 'h1');
    expect(bead(id).holes!.map((h) => h.id)).toEqual(['h2']);
    s().removeWeldBeadFeature(id, 'cut', 'c1');
    expect(bead(id).cuts).toEqual([]);
  });
});

describe('Weld size ↔ throat rules', () => {
  it('round-trips fillet and butt sizes', () => {
    expect(throatFromSize('fillet', 6)).toBe(4.2);
    expect(sizeFromThroat('fillet', 4.2)).toBeCloseTo(5.9, 5);
    expect(throatFromSize('butt', 8)).toBe(8);
    expect(sizeFromThroat('bevel', 8)).toBe(8);
  });

  it('applyWeldBeadEdit is pure', () => {
    const b: WeldBead = {
      id: 'x', name: 'x', type: 'fillet', standard: 'ISO 2553', partAId: 'a', partBId: 'b',
      position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 },
      legSizeMm: 5, lengthMm: 80, material: 'ER70S-6', createdAt: 0,
    };
    const next = applyWeldBeadEdit(b, { legSizeMm: 8 });
    expect(b.legSizeMm).toBe(5);
    expect(next.legSizeMm).toBe(8);
    expect(next.throatThicknessA).toBe(5.7);
  });
});
