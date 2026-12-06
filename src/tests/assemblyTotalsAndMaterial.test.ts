import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { calculateAssemblyMassProperties, ENGINEERING_MATERIALS } from '@/design-studio/materialsEngine';
import { meshVolumeMm3, partVolumeForTotals } from '@/design-studio/partVolume';
import { studioMaterialOptions, STUDIO_MATERIALS } from '@/design-studio/inspector/InspectorControls';
import type { DesignPart } from '@/design-studio/designStore';

const at = { x: 0, y: 0, z: 0 };

describe('assembly totals include mesh parts with their real volume', () => {
  it('AI feature part: kernel volume × catalogue density, no box estimate', () => {
    const r = calculateAssemblyMassProperties([
      { name: 'flange', kind: 'imported-model', params: { diameter: 160, height: 50 }, position: at, materialId: 'steel-304', volumeMm3: 534031 },
    ]);
    // the mass engine reads its own catalogue first (ENGINEERING_MATERIALS)
    const density = ENGINEERING_MATERIALS.find((m) => m.id === 'steel-304')!.density;
    expect(r.volumeCm3).toBeCloseTo(534.03, 1);
    expect(r.massKg).toBeCloseTo((534031 / 1000) * density / 1000, 3);
    expect(r.partial).toBe(false);
  });

  it('a mesh without material counts its volume but not its mass, and the total is partial', () => {
    const r = calculateAssemblyMassProperties([
      { name: 'plate', kind: 'box', params: { width: 80, height: 40, depth: 10 }, position: at, materialId: 'al-6061-t6' },
      { name: 'scan', kind: 'imported-model', params: {}, position: at, volumeMm3: 10000 },
    ]);
    expect(r.volumeCm3).toBeCloseTo(32 + 10, 1);
    expect(r.massKg).toBeCloseTo(0.0864, 3);
    expect(r.partial).toBe(true);
    expect(r.missingMaterial).toEqual(['scan']);
  });

  it('a mesh whose geometry is not loaded is left out and reported', () => {
    const r = calculateAssemblyMassProperties([{ name: 'step', kind: 'imported-model', params: {}, position: at, materialId: 'steel-s235', volumeMm3: null }]);
    expect(r.volumeCm3).toBe(0);
    expect(r.missingVolume).toEqual(['step']);
    expect(r.partial).toBe(true);
  });

  it('primitives keep the existing estimate (volumeMm3 undefined)', () => {
    const r = calculateAssemblyMassProperties([{ name: 'plate', kind: 'box', params: { width: 80, height: 40, depth: 10 }, position: at, materialId: 'al-6061-t6' }]);
    expect(r.volumeCm3).toBeCloseTo(32, 1);
    expect(r.partial).toBe(false);
  });
});

describe('mesh volume', () => {
  it('a 2 × 3 × 4 cm box (scene units) is 24 000 mm³', () => {
    expect(meshVolumeMm3(new THREE.BoxGeometry(2, 3, 4))).toBeCloseTo(24000, 3);
  });

  it('partVolumeForTotals: record volume for AI parts, undefined for primitives, null without geometry', () => {
    const base = { position: at, rotation: at, scale: { x: 1, y: 1, z: 1 }, color: '#888', visible: true, locked: false, parentId: null } as const;
    expect(partVolumeForTotals({ ...base, id: 'a', name: 'a', kind: 'imported-model', params: { aiGeneration: { volumeMm3: 1234 } } } as unknown as DesignPart)).toBe(1234);
    expect(partVolumeForTotals({ ...base, id: 'b', name: 'b', kind: 'box', params: {} } as unknown as DesignPart)).toBeUndefined();
    expect(partVolumeForTotals({ ...base, id: 'c-not-loaded', name: 'c', kind: 'imported-model', params: {} } as unknown as DesignPart)).toBeNull();
  });

  it('gear / ring / pulley primitives are measured from their toothed solid, not a box', () => {
    const base = { position: at, rotation: at, scale: { x: 1, y: 1, z: 1 }, color: '#888', visible: true, locked: false, parentId: null } as const;
    // Spur m2 z30, b 20, bore 20: between the root-circle disc and the tip-circle disc minus the bore.
    const spur = partVolumeForTotals({ ...base, id: 'g', name: 'g', kind: 'gear-blank', params: { module: 2, teeth: 30, depth: 20, bore: 20, hasKeyway: false } } as unknown as DesignPart) as number;
    expect(spur).toBeGreaterThan(Math.PI * (27.5 ** 2 - 10 ** 2) * 20);
    expect(spur).toBeLessThan(Math.PI * (32 ** 2 - 10 ** 2) * 20);
    // Internal ring m3 z120, OD 420, b 40 (the 3D-studio case that read 64 cm³): ~ annulus df…OD.
    const ring = partVolumeForTotals({ ...base, id: 'r', name: 'r', kind: 'gear-blank', params: { module: 3, teeth: 120, depth: 40, isInternal: true, ringOuterDia: 420 } } as unknown as DesignPart) as number;
    expect(ring / 1000).toBeGreaterThan((Math.PI / 4) * (420 ** 2 - 367.5 ** 2) * 40 / 1000);
    expect(ring / 1000).toBeLessThan((Math.PI / 4) * (420 ** 2 - 354 ** 2) * 40 / 1000);
  });
  it('timing-pulley flanges are built in studio units and add their annulus volume', () => {
    const base = { position: at, rotation: at, scale: { x: 1, y: 1, z: 1 }, color: '#888', visible: true, locked: false, parentId: null } as const;
    const params = { form: 'timing', kernelProfile: 'T10', pulleyProfileType: 'timing-t', teeth: 40, pitch: 10, diameter: 127.32, outsideDiameter: 125.47, bore: 40, depth: 44, hasKeyway: true };
    const bare = partVolumeForTotals({ ...base, id: 'p1', name: 'p1', kind: 'pulley', params } as unknown as DesignPart) as number;
    const flanged = partVolumeForTotals({ ...base, id: 'p2', name: 'p2', kind: 'pulley', params: { ...params, flanges: true, flangeDiameter: 136.87, flangeThickness: 1.5 } } as unknown as DesignPart) as number;
    const annulus = 2 * (Math.PI / 4) * (136.87 ** 2 - 40 ** 2) * 1.5;
    expect(Math.abs(flanged - bare - annulus) / annulus).toBeLessThan(0.01);
  });

  it('hole features are subtracted from a measured pulley (same CSG pass as the viewport)', () => {
    const base = { position: at, rotation: at, scale: { x: 1, y: 1, z: 1 }, color: '#888', visible: true, locked: false, parentId: null } as const;
    const params = { form: 'timing', kernelProfile: 'T10', pulleyProfileType: 'timing-t', teeth: 40, pitch: 10, diameter: 127.32, outsideDiameter: 125.47, bore: 40, depth: 44, hasKeyway: true };
    const solid = partVolumeForTotals({ ...base, id: 'h0', name: 'h0', kind: 'pulley', params } as unknown as DesignPart) as number;
    const holes = [{ id: 'b1', size: 'M10', type: 'clearance', diameter: 10, x: 40, y: 0, face: 'top', isThroughAll: true }];
    const drilled = partVolumeForTotals({ ...base, id: 'h1', name: 'h1', kind: 'pulley', params, holes } as unknown as DesignPart) as number;
    const hole = Math.PI * 5 ** 2 * 44;
    expect(Math.abs(solid - drilled - hole) / hole).toBeLessThan(0.002);
    // A blind Ø10 × 20 hole removes a 20 mm long plug.
    const blind = partVolumeForTotals({ ...base, id: 'h2', name: 'h2', kind: 'pulley', params, holes: [{ ...holes[0], isThroughAll: false, depth: 20 }] } as unknown as DesignPart) as number;
    expect(Math.abs(solid - blind - Math.PI * 25 * 20) / (Math.PI * 25 * 20)).toBeLessThan(0.002);
  });

  it('measured gear parts without a material still get a mass (default grade)', () => {
    const r = calculateAssemblyMassProperties([{ name: 'Spur gear', kind: 'gear-blank', params: {}, position: at, volumeMm3: 100000 }]);
    expect(r.massKg).toBeGreaterThan(0.2);
    expect(r.missingMaterial).toEqual([]);
  });
});

describe('part editor material options', () => {
  it('adds the part\'s catalogue material when it is not in the studio list', () => {
    const opts = studioMaterialOptions('steel-304');
    expect(opts[0]).toEqual({ id: 'steel-304', label: 'Stainless Steel 304 (1.4301) (7.90 g/cm³)' });
    expect(studioMaterialOptions('steel-4140')[0].label).toContain('g/cm³');
    expect(opts.length).toBe(STUDIO_MATERIALS.length + 1);
    expect(studioMaterialOptions('al-6061-t6')).toBe(STUDIO_MATERIALS);
    expect(studioMaterialOptions('unobtainium')[0].label).toBe('unobtainium (?)');
  });
});
