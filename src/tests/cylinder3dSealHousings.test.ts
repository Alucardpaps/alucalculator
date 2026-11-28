/**
 * Regression — the 3D cylinder export uses the same seal housing tables as the 2D section and
 * the part sheets (Glyd Ring Table 100, Slydring ISO 10766, Stepseal 2K Table XII, D-A-S Table XLIII).
 */
import { describe, expect, it } from 'vitest';
import { CrossModuleBridge } from '@/system/crossModuleBridge';
import { useDesignStore } from '@/design-studio/designStore';
import * as THREE from 'three';
import { createRawBaseShapeGeometry } from '@/design-studio/geometryFactory';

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
        expect(p('cyl-piston-').params.landDiameter).toBe(62.5);
        expect(p('cyl-seal-rod').params).toMatchObject({ diameter: 46.7, depth: 4.2 });
        expect(p('cyl-gland-bushing').params).toMatchObject({ diameter: 41, depth: 5.6 });
    });
    it('Ø50 K16: compact set groove d1 38 between steps d2 46 (L2 4.2), piston OD d3 49.4', () => {
        const p = exportParts(50, 28, 'K16');
        expect(p('cyl-seal-piston-k16').params).toMatchObject({ innerDiameter: 38, depth: 20.5 - 2 * 4.2 });
        expect(p('cyl-seal-guide-front').params).toMatchObject({ innerDiameter: 46, depth: 4.2 });
        expect(p('cyl-piston-').params.landDiameter).toBe(49.4);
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

describe('3D export axes', () => {
    it('tube, gland, seals and piston all run along the cylinder axis (Z); the tube is closed by default', () => {
        CrossModuleBridge.exportCylinderTo3D({ boreD: 63, rodD: 36, strokeS: 300, pistonSealType: 'K40', switchWindow: false } as Parameters<typeof CrossModuleBridge.exportCylinderTo3D>[0]);
        const parts = useDesignStore.getState().parts;
        const last = (prefix: string) => parts.filter((q) => q.id.startsWith(prefix)).slice(-1)[0];
        const worldSize = (prefix: string) => {
            const part = last(prefix);
            const g = createRawBaseShapeGeometry(part);
            const r = part.rotation;
            g.applyMatrix4(new THREE.Matrix4().makeRotationFromEuler(new THREE.Euler((r.x * Math.PI) / 180, (r.y * Math.PI) / 180, (r.z * Math.PI) / 180, 'XYZ')));
            g.computeBoundingBox();
            return g.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(10); // mm
        };
        for (const id of ['cyl-tube-', 'cyl-rod-', 'cyl-seal-piston-k40', 'cyl-seal-rod', 'cyl-seal-guide-rear']) {
            const sz = worldSize(id);
            const part = last(id) as unknown as { params: Record<string, number> };
            const axial = part.params.length ?? part.params.depth;
            expect(sz.z, id).toBeCloseTo(axial, 3);
            expect(sz.x, id).toBeGreaterThan(sz.z > sz.x ? 0 : -1);
        }
        expect(worldSize('cyl-tube-').z).toBeGreaterThan(worldSize('cyl-tube-').y);
        // the piston (one revolved body incl. the rear spear) also lies along Z
        const ps = worldSize('cyl-piston-');
        expect(ps.z).toBeGreaterThanOrEqual(Number(last('cyl-piston-').params.length) - 1e-6);
        expect(ps.z).toBeLessThan(ps.x + Number(last('cyl-piston-').params.length));
        // one closed tube: no cutaway shell, no closure part
        expect(parts.some((q) => q.id.startsWith('cyl-tube-cover'))).toBe(false);
        expect(last('cyl-tube-').params.cutaway).toBeUndefined();
    });
});

describe('tube cutaway shells stay on the axis', () => {
    it('270° shell and 90° cover together span ±r_outer in X and Y and are centred on the part origin', () => {
        const mk = (cutaway: string) => {
            const g = createRawBaseShapeGeometry({ id: 't', kind: 'tube', params: { diameter: 83, wall: 10, length: 400, cutaway } } as never);
            g.computeBoundingBox();
            return g.boundingBox!;
        };
        const shell = mk('quarter'), cover = mk('cover');
        const all = shell.clone().union(cover);
        expect(all.min.x).toBeCloseTo(-8.3 / 2, 3);
        expect(all.max.x).toBeCloseTo(8.3 / 2, 3);
        expect(all.min.z).toBeCloseTo(-8.3 / 2, 3);
        expect(all.max.z).toBeCloseTo(8.3 / 2, 3);
        expect(all.min.y).toBeCloseTo(-20, 3);
        expect(all.max.y).toBeCloseTo(20, 3);
    });
});

describe('ports on the end caps, not on the honed tube', () => {
    for (const style of ['welded_cap_bolted_gland', 'welded_cap_threaded_gland', 'bolted_flange', 'tie_rod_studs']) {
        it(style, () => {
            CrossModuleBridge.exportCylinderTo3D({ boreD: 80, rodD: 45, strokeS: 400, barrelConnectionStyle: style, hasTieRods: style === 'tie_rod_studs', switchWindow: false } as Parameters<typeof CrossModuleBridge.exportCylinderTo3D>[0]);
            const parts = useDesignStore.getState().parts;
            const tube = parts.filter((q) => /^cyl-tube-(?!cover)/.test(q.id)).slice(-1)[0];
            const tubeLen = tube.params.length as number;
            const ports = parts.filter((q) => q.id.startsWith('cyl-port-')).slice(-2);
            expect(ports).toHaveLength(2);
            for (const port of ports) {
                const z = port.position.z;
                expect(z < 0 || z > tubeLen, port.id).toBe(true);
            }
        });
    }
});
