/**
 * Regression — both oil ports reach their chamber.
 * Port A (rear cap) → chamber A, port B (front head) → chamber B (annulus between bore and rod): the
 * drilled passages are real voids in the 3D export, they clear the rod seal / guide grooves, and the
 * part sheets dimension them. Layout: @/data/mechanical/cylinderPorts.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { CrossModuleBridge } from '@/system/crossModuleBridge';
import { useDesignStore, type DesignPart } from '@/design-studio/designStore';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import { portBAxialPos, portPassageDia } from '@/data/mechanical/cylinderPorts';
import { buildCylinderPartSheets } from '@/modules/mechanical/CylinderDesign/partDrawings';

/** World-space solid test by ray parity (geometry units are cm, part positions mm). */
function insideSolid(part: DesignPart, pWorldMm: THREE.Vector3): boolean {
    const g = createCustomGeometry(part);
    const mesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ side: THREE.DoubleSide }));
    const r = part.rotation;
    mesh.rotation.set((r.x * Math.PI) / 180, (r.y * Math.PI) / 180, (r.z * Math.PI) / 180, 'XYZ');
    mesh.position.set(part.position.x / 10, part.position.y / 10, part.position.z / 10);
    mesh.updateMatrixWorld(true);
    const origin = pWorldMm.clone().multiplyScalar(0.1);
    const dir = new THREE.Vector3(1, 0.137, 0.291).normalize();
    const hits = new THREE.Raycaster(origin, dir).intersectObject(mesh);
    const distinct = hits.filter((h, i) => i === 0 || Math.abs(h.distance - hits[i - 1].distance) > 1e-5);
    return distinct.length % 2 === 1;
}

const CASES = ['welded_cap_bolted_gland', 'welded_cap_threaded_gland', 'bolted_flange', 'tie_rod_studs'] as const;

describe('oil passages in the 3D export', () => {
    for (const style of CASES) {
        it(`${style}: port A and port B passages are open voids into their chambers, clear of the rod seal and guide`, () => {
            const boreD = 80, rodD = 45, glandLengthMm = 65, rearCapLengthMm = 50;
            CrossModuleBridge.exportCylinderTo3D({
                boreD, rodD, strokeS: 400, glandLengthMm, rearCapLengthMm, portInnerDiaMm: 14,
                barrelConnectionStyle: style, hasTieRods: style === 'tie_rod_studs', switchWindow: false,
            } as Parameters<typeof CrossModuleBridge.exportCylinderTo3D>[0]);
            const parts = useDesignStore.getState().parts;
            const stamp = parts.filter((q) => /^cyl-tube-/.test(q.id)).slice(-1)[0].id.replace('cyl-tube-', '');
            const byRe = (re: RegExp) => parts.find((q) => re.test(q.id) && q.id.endsWith(stamp))!;
            const tube = byRe(/^cyl-tube-(?!cover)/);
            const tubeLen = Number(tube.params.length);
            const head = byRe(/^cyl-(head-block|threaded-gland|bolted-gland)-/);
            const rear = byRe(/^cyl-(rear-block|rear-flange-cap|rear-welded)-/);
            const dp = portPassageDia(boreD, rodD, 14);
            const xpB = portBAxialPos(glandLengthMm, dp);
            const rc = boreD / 2 - dp / 2;

            // port B boss sits over the radial drill
            const portB = parts.filter((q) => q.id.startsWith('cyl-port-b') && q.id.endsWith(stamp))[0];
            expect(portB.position.z).toBeCloseTo(tubeLen + xpB, 6);

            // B: axial drill just inside the inner face, radial drill under the port — both voids
            expect(insideSolid(head, new THREE.Vector3(0, rc, tubeLen + 1))).toBe(false);
            expect(insideSolid(head, new THREE.Vector3(0, rc + dp / 2 + 2, tubeLen + xpB))).toBe(false);
            // and the head is solid next to the passage (the passage did not remove the whole head)
            expect(insideSolid(head, new THREE.Vector3(0, -rc, tubeLen + 1))).toBe(true);

            // A: axial drill at the inner face and radial drill at the cap centre are voids
            expect(insideSolid(rear, new THREE.Vector3(0, rc, -1))).toBe(false);
            expect(insideSolid(rear, new THREE.Vector3(0, rc + dp / 2 + 2, -rearCapLengthMm / 2))).toBe(false);
            expect(insideSolid(rear, new THREE.Vector3(0, -rc, -1))).toBe(true);

            // passages open into the chambers: chamber B is the annulus, chamber A the full bore
            expect(rc - dp / 2).toBeGreaterThan(rodD / 2);
            expect(rc + dp / 2).toBeLessThanOrEqual(boreD / 2);

            // clear of the rod seal and guide rings housed in the head
            const zMax = tubeLen + xpB + dp / 2, rMin = rc - dp / 2;
            for (const re of [/^cyl-seal-rod-/, /^cyl-gland-bushing-/]) {
                const ring = byRe(re);
                const z0 = ring.position.z - Number(ring.params.depth) / 2;
                const overlapZ = z0 < zMax && ring.position.z + Number(ring.params.depth) / 2 > tubeLen;
                if (overlapZ) expect(Number(ring.params.diameter) / 2, ring.id).toBeLessThan(rMin);
            }
        });
    }
});

describe('oil passages on the part sheets', () => {
    it('front head and rear cap carry the passage Ø and position, verified clear of grooves', () => {
        const { sheets } = buildCylinderPartSheets({
            medium: 'hydraulic_mineral_oil', bore_mm: 80, rod_mm: 45, stroke_mm: 400, tubeOD_mm: 95, tubeLength_mm: 480,
            rodLength_mm: 520, pistonLength_mm: 40, glandLength_mm: 65, rearCapLength_mm: 50, pressure_bar: 160,
            tubeMaterial: 'E355', rodMaterial: 'CK45', oringCord_mm: 3.53, portBore_mm: 14,
        });
        const f = (sheet: string, id: string) => sheets.find((s) => s.id === sheet)!.features.find((x) => x.id === id)!;
        expect(f('gland', 'portPassage').nominal_mm).toBe(portPassageDia(80, 45, 14));
        expect(f('gland', 'portPassage').verified).toBe(true);
        expect(f('gland', 'portPassageX').nominal_mm).toBe(portBAxialPos(65, portPassageDia(80, 45, 14)));
        expect(f('rearCap', 'portPassage').verified).toBe(true);
    });
});
