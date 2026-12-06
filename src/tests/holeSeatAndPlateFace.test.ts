import { describe, it, expect } from 'vitest';
import { createCustomGeometry, holeSeatDims } from '@/design-studio/geometryFactory';
import { volumeOf } from '@/cad/part/features';
import { generateSolidFromPrompt } from '@/engines/cad/AegisGenerativeEngine';
import type { DesignPart } from '@/design-studio/designStore';

const base = (over: Partial<DesignPart>): DesignPart => ({
  id: 't',
  name: 't',
  kind: 'box',
  params: { width: 60, height: 20, depth: 60 },
  position: { x: 0, y: 0, z: 0 },
  rotation: { x: 0, y: 0, z: 0 },
  scale: { x: 1, y: 1, z: 1 },
  color: '#888',
  visible: true,
  locked: false,
  parentId: null,
  ...over,
});
/** geometryFactory works in cm (mm / 10) → mm³ */
const vMm3 = (p: DesignPart) => Math.abs(volumeOf(createCustomGeometry(p))) * 1000;

describe('counterbore / countersink holes use the clearance hole and the DIN seat sizes', () => {
  it('seat dimensions come from DIN 974-1 and DIN 7991 tables', () => {
    expect(holeSeatDims('M8')).toEqual({ cboreDiameter: 15, cboreDepth: 8.6, csinkDiameter: 17.2 });
  });

  it('M8 counterbore in a 20 mm block removes Ø15 × 8.6 + Ø9 (clearance) × 11.4', () => {
    const solid = vMm3(base({}));
    const holed = vMm3(base({ holes: [{ id: 'h', size: 'M8', x: 0, y: 0, face: 'top', type: 'counterbore' }] }));
    const expected = Math.PI * 7.5 ** 2 * 8.6 + Math.PI * 4.5 ** 2 * (20 - 8.6);
    expect((solid - holed) / expected).toBeGreaterThan(0.97);
    expect((solid - holed) / expected).toBeLessThan(1.03);
  });

  it('M8 countersink drills the Ø9 clearance hole (was Ø8 nominal)', () => {
    const solid = vMm3(base({}));
    const holed = vMm3(base({ holes: [{ id: 'h', size: 'M8', x: 0, y: 0, face: 'top', type: 'countersink' }] }));
    // cone 17.2 → 9 at 90° (depth 4.1) + Ø9 for the rest
    const coneH = (17.2 - 9) / 2;
    const cone = (Math.PI * coneH / 3) * (8.6 ** 2 + 8.6 * 4.5 + 4.5 ** 2);
    const expected = cone + Math.PI * 4.5 ** 2 * (20 - coneH);
    expect((solid - holed) / expected).toBeGreaterThan(0.95);
    expect((solid - holed) / expected).toBeLessThan(1.05);
  });
});

describe('local keyword builder: upright plate holes go on the large front face', () => {
  it('NEMA 23 plate: pilot bore and 4 × M5 counterbores cut through the 8 mm plate', () => {
    const solid = generateSolidFromPrompt('NEMA 23 step motor montaj plakası 8mm kalınlık 6061 alüminyum');
    expect(solid.kind).toBe('plate');
    expect(solid.holes.every((h) => h.face === 'front')).toBe(true);
    expect(solid.cuts!.every((c) => c.face === 'front')).toBe(true);
    const part = base({ kind: 'plate', params: solid.params, holes: solid.holes, cuts: solid.cuts });
    const blank = vMm3(base({ kind: 'plate', params: solid.params }));
    const removed = blank - vMm3(part);
    const cb = holeSeatDims('M5');
    const expected = Math.PI * (38.1 / 2) ** 2 * 8 + 4 * (Math.PI * (cb.cboreDiameter! / 2) ** 2 * cb.cboreDepth! + Math.PI * 2.75 ** 2 * (8 - cb.cboreDepth!));
    expect(removed / expected).toBeGreaterThan(0.95);
    expect(removed / expected).toBeLessThan(1.05);
  });
});
