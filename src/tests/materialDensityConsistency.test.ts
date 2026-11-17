import { describe, expect, it } from 'vitest';
import { DENSITY_CATALOG } from '@/materials/densityCatalog';
import { resolvePartMaterial } from '@/design-studio/partMaterial';
import { ENGINEERING_MATERIALS, calculateAssemblyMassProperties } from '@/design-studio/materialsEngine';

describe('manufacturer density catalogue', () => {
  it.each(['steel-304', 'brass-c360'] as const)('%s is identical in BOM and mass totals', (id) => {
    const density = DENSITY_CATALOG[id].density;
    expect(resolvePartMaterial({ materialId: id }).density).toBe(density);
    expect(ENGINEERING_MATERIALS.find(m => m.id === id)?.density).toBe(density);
    const totals = calculateAssemblyMassProperties([{
      materialId: id, params: {}, position: { x: 0, y: 0, z: 0 }, volumeMm3: 1_000_000,
    }]);
    expect(totals.massKg).toBe(density);
    expect(totals.metadata?.standardReference).toContain(DENSITY_CATALOG[id].source);
  });
  it('keeps explicitly named UNS C36000 distinct from CW614N', () => {
    expect(resolvePartMaterial({ name: 'UNS C36000' }).density).toBe(8.50);
    expect(resolvePartMaterial({ name: 'CuZn39Pb3' }).density).toBe(8.47);
    expect(resolvePartMaterial({ name: 'AISI 304' }).density).toBe(7.90);
  });
});
