/**
 * Regression — the 3D cylinder export uses the same seal housing tables as the 2D section and
 * the part sheets (Glyd Ring Table 100, Slydring ISO 10766, Stepseal 2K Table XII, D-A-S Table XLIII).
 */
import { describe, expect, it } from 'vitest';
import { CrossModuleBridge } from '@/system/crossModuleBridge';
import { useDesignStore } from '@/design-studio/designStore';

const exportParts = (boreD: number, rodD: number, pistonSealType: 'K16' | 'K21' | 'K40', pneumatic = false) => {
    CrossModuleBridge.exportCylinderTo3D({ boreD, rodD, strokeS: 300, pistonSealType, pneumatic, switchWindow: false } as Parameters<typeof CrossModuleBridge.exportCylinderTo3D>[0]);
    const parts = useDesignStore.getState().parts;
    const byId = (prefix: string) => parts.filter((p) => p.id.startsWith(prefix)).slice(-1)[0] as unknown as { params: Record<string, number>; manufacturingNotes?: string[] };
    return byId;
};

describe('3D export seal housings', () => {
    it('Ø63 / Ø36 K40: Glyd groove 52 × 4.2, Slydring 58 × 9.7, land 62.5; rod Stepseal 46.7 × 4.2, rod guide 41 × 5.6', () => {
        const p = exportParts(63, 36, 'K40');
        expect(p('cyl-seal-piston-k40').params).toMatchObject({ diameter: 63, innerDiameter: 52, depth: 4.2 });
        expect(p('cyl-seal-guide-rear').params).toMatchObject({ innerDiameter: 58, depth: 9.7 });
        expect(p('cyl-piston-land-rear').params.diameter).toBe(62.5);
        expect(p('cyl-seal-rod').params).toMatchObject({ diameter: 46.7, depth: 4.2 });
        expect(p('cyl-gland-bushing').params).toMatchObject({ diameter: 41, depth: 5.6 });
    });
    it('Ø50 K16: compact set groove d1 38 between steps d2 46 (L2 4.2), piston OD d3 49.4', () => {
        const p = exportParts(50, 28, 'K16');
        expect(p('cyl-seal-piston-k16').params).toMatchObject({ innerDiameter: 38, depth: 20.5 - 2 * 4.2 });
        expect(p('cyl-seal-guide-front').params).toMatchObject({ innerDiameter: 46, depth: 4.2 });
        expect(p('cyl-piston-land-front').params.diameter).toBe(49.4);
    });
    it('the wiper housing is marked as not verified', () => {
        const p = exportParts(63, 36, 'K40');
        expect(p('cyl-seal-wiper').manufacturingNotes!.some((n) => n.includes('not verified'))).toBe(true);
    });
    it('pneumatic: hydraulic tables are not applied, the groove is named schematic', () => {
        const p = exportParts(63, 20, 'K40', true);
        expect(p('cyl-seal-piston-k40').params.innerDiameter).not.toBe(52);
        expect(p('cyl-seal-piston-k40').manufacturingNotes!.some((n) => n.includes('pneumatic'))).toBe(true);
        expect(p('cyl-seal-rod').manufacturingNotes!.some((n) => n.includes('schematic'))).toBe(true);
    });
});
