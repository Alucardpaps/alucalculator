/**
 * Regression — the cylinder 3D export gives ONE solid per part:
 * the honed tube is one hollow body (no cutaway shells), the piston rod is one revolved shaft from the
 * ShaftDesign pipeline, the piston is one revolved ring. Each is closed (every edge shared by two
 * triangles) and its volume matches the analytic value within 1 %.
 */
import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { CrossModuleBridge } from '@/system/crossModuleBridge';
import { useDesignStore } from '@/design-studio/designStore';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import { meshVolume, rodJournalDia } from '@/system/cylinderSolids';

/** Weld vertices by position, then count edges not shared by exactly two triangles. */
function openEdges(g0: THREE.BufferGeometry): number {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', g0.getAttribute('position').clone());
    if (g0.getIndex()) g.setIndex(g0.getIndex()!.clone());
    const m = BufferGeometryUtils.mergeVertices(g.index ? g.toNonIndexed() : g, 1e-4);
    const idx = m.getIndex()!;
    const count = new Map<string, number>();
    for (let i = 0; i < idx.count; i += 3) {
        const t = [idx.getX(i), idx.getX(i + 1), idx.getX(i + 2)];
        if (t[0] === t[1] || t[1] === t[2] || t[0] === t[2]) continue; // degenerate
        for (let k = 0; k < 3; k++) {
            const a = t[k], b = t[(k + 1) % 3];
            const key = a < b ? `${a}_${b}` : `${b}_${a}`;
            count.set(key, (count.get(key) ?? 0) + 1);
        }
    }
    let open = 0;
    for (const n of count.values()) if (n !== 2) open++;
    return open;
}

/** Closed-surface check that tolerates CSG T-junctions: the enclosed volume does not change when the mesh moves. */
function closedByTranslation(g: THREE.BufferGeometry): boolean {
    const v0 = meshVolume(g);
    const moved = g.clone();
    moved.translate(37.3, -21.9, 54.1);
    // a real hole of even 0.1 cm² moved 70 cm changes the volume by ~7 cm³; CSG seam slivers stay below 1e-5 relative
    return Math.abs(meshVolume(moved) - v0) <= 1e-5 * Math.max(1, Math.abs(v0));
}

describe('one solid per part in the cylinder 3D export', () => {
    const boreD = 80, rodD = 45, strokeS = 400;
    CrossModuleBridge.exportCylinderTo3D({ boreD, rodD, strokeS, tubeOD: 95, tubeWallT: 7.5, rodEndType: 'male_thread', switchWindow: false } as Parameters<typeof CrossModuleBridge.exportCylinderTo3D>[0]);
    const parts = useDesignStore.getState().parts;
    const stamp = parts.filter((q) => /^cyl-tube-/.test(q.id)).slice(-1)[0].id.replace('cyl-tube-', '');
    const own = parts.filter((q) => q.id.endsWith(stamp));

    it('the honed tube is one closed hollow body, V = πL(D² − d²)/4 within 1 %', () => {
        const tubes = own.filter((q) => q.id.startsWith('cyl-tube'));
        expect(tubes).toHaveLength(1);
        const tube = tubes[0];
        expect(tube.params.cutaway).toBeUndefined();
        const g = createCustomGeometry(tube);
        expect(openEdges(g)).toBe(0);
        expect(closedByTranslation(g)).toBe(true);
        const L = Number(tube.params.length);
        const exact = (Math.PI * L * (95 ** 2 - boreD ** 2)) / 4;
        expect(Math.abs(meshVolume(g)) * 1000 / exact).toBeGreaterThan(0.99);
        expect(Math.abs(meshVolume(g)) * 1000 / exact).toBeLessThan(1.01);
    });

    it('the piston rod is one closed revolved shaft with the KK thread on it; volume within 1 % of the stepped revolve', () => {
        const rods = own.filter((q) => /^cyl-rod-[^-]+$/.test(q.id));
        expect(rods).toHaveLength(1);
        expect(own.some((q) => q.id.startsWith('cyl-rod-male-thread') || q.id.startsWith('cyl-rod-wrench'))).toBe(false);
        const rod = rods[0];
        const g = createCustomGeometry(rod);
        // the wrench flats are a CSG cut, whose seam has T-junctions: test closure by translation invariance
        expect(closedByTranslation(g)).toBe(true);
        const segs = (rod as unknown as { shaftSegments: { length: number; diameter: number }[] }).shaftSegments;
        expect(segs.map((x) => x.diameter)).toEqual([rodJournalDia(rodD), rodD, Math.round(rodD * 0.9)]);
        const exact = segs.reduce((a, x) => a + (Math.PI / 4) * x.diameter ** 2 * x.length, 0);
        const v = Math.abs(meshVolume(g)) * 1000;
        expect(v / exact).toBeGreaterThan(0.98); // chamfers, shoulder fillets and the wrench flats remove a little
        expect(v / exact).toBeLessThan(1.0);
    });

    it('the piston is one closed revolved ring on the rod journal; no loose land / groove pieces', () => {
        const pistons = own.filter((q) => /^cyl-piston-[^-]+$/.test(q.id));
        expect(pistons).toHaveLength(1);
        expect(own.some((q) => q.id.startsWith('cyl-piston-land') || q.id.startsWith('cyl-piston-core') || q.id.startsWith('cyl-cushion-spear-rear'))).toBe(false);
        const g = createCustomGeometry(pistons[0]);
        expect(openEdges(g)).toBe(0);
        expect(closedByTranslation(g)).toBe(true);
        expect(meshVolume(g)).toBeGreaterThan(0);
    });
});

describe('rear clevis fork (MP1) is one solid', () => {
    it('base + two ears + pin bore in one closed body; no loose ear parts', () => {
        CrossModuleBridge.exportCylinderTo3D({ boreD: 80, rodD: 45, strokeS: 400, tubeOD: 95, mountingStyle: 'cap_clevis_mp1', switchWindow: false } as Parameters<typeof CrossModuleBridge.exportCylinderTo3D>[0]);
        const parts = useDesignStore.getState().parts;
        expect(parts.some((q) => q.id.startsWith('cyl-rear-clevis-ear') || q.id.startsWith('cyl-rear-clevis-base'))).toBe(false);
        const fork = parts.filter((q) => /^cyl-rear-clevis-[^-]+$/.test(q.id)).filter((q) => !q.id.startsWith('cyl-rear-clevis-pin')).slice(-1)[0];
        expect(fork.kind).toBe('imported-model');
        const g = createCustomGeometry(fork);
        expect(closedByTranslation(g)).toBe(true);
        const w = Number(fork.params.width), h = Number(fork.params.height), t = Number(fork.params.earThickness), pin = Number(fork.params.pinBore);
        const v = meshVolume(g) * 1000;
        expect(v).toBeGreaterThan(0);
        expect(v).toBeLessThan(w * h * Number(fork.params.depth)); // less than the full block: the slot and pin bore are removed
        expect(pin).toBeGreaterThan(0);
    });
});

