import { describe, it, expect } from 'vitest';
import { defaultBuilding } from '@/engines/cad/archPlan';
import { buildingOf } from '@/engines/diagram/project/link';
import { DEFAULT_SPEC, runMepProject, validateSpec } from '@/modules/civil/MepStudio/engine';
import { specFromArchProject } from '@/modules/civil/MepStudio/projectSpec';

describe('MEP Studio inputs from a 2D building project', () => {
    const program = { ...defaultBuilding(), typology: 'residential' as const, floors: 6, storeyHeightM: 3.1, unitsPerFloor: 4 };
    const ref = { prefix: 'arch-1', title: 'Konut A Blok', program };

    it('takes storeys, storey height, floor area and shafts from the generated building', () => {
        const bm = buildingOf(program);
        const r = specFromArchProject(ref, DEFAULT_SPEC);
        expect(r.spec.name).toBe('Konut A Blok');
        expect(r.spec.use).toBe('residential');
        expect(r.spec.floors).toBe(Math.min(40, bm.floorsAbove));
        expect(r.spec.floorHeight_m).toBeCloseTo(bm.storeyMm / 1000, 6);
        expect(r.spec.floorArea_m2).toBeGreaterThan(100);
        expect(r.taken.length).toBeGreaterThanOrEqual(5);
        expect(r.link.hash).toHaveLength(16);
        expect(validateSpec(r.spec)).toEqual([]);
        // the solvers run on it
        expect(runMepProject(r.spec).metadata.calculationHash).toMatch(/^[0-9a-f]{64}$/);
    });

    it('maps typologies to MEP uses and says so', () => {
        const mall = specFromArchProject({ ...ref, program: { ...program, typology: 'mall' } }, DEFAULT_SPEC);
        expect(mall.spec.use).toBe('retail');
        expect(mall.taken[0].tr).toContain('AVM');
    });
});
