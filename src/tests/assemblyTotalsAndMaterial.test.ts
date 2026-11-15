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
});

describe('part editor material options', () => {
  it('adds the part\'s catalogue material when it is not in the studio list', () => {
    const opts = studioMaterialOptions('steel-304');
    expect(opts[0]).toEqual({ id: 'steel-304', label: 'Stainless Steel 304 (1.4301) (7.93 g/cm³)' });
    expect(studioMaterialOptions('steel-4140')[0].label).toContain('g/cm³');
    expect(opts.length).toBe(STUDIO_MATERIALS.length + 1);
    expect(studioMaterialOptions('al-6061-t6')).toBe(STUDIO_MATERIALS);
    expect(studioMaterialOptions('unobtainium')[0].label).toBe('unobtainium (?)');
  });
});
