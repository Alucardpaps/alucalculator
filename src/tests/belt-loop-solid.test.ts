import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { createRawBaseShapeGeometry } from '@/design-studio/geometryFactory';
import type { DesignPart } from '@/design-studio/designStore';

const loopPart = (params: Record<string, unknown>): DesignPart => ({
    id: 'belt', kind: 'torus', name: 'belt', color: '#000', visible: true, locked: false, parentId: null,
    position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 }, scale: { x: 1, y: 1, z: 1 },
    params: { form: 'drive-loop', ...params },
} as unknown as DesignPart);

const box = (g: THREE.BufferGeometry) => { g.computeBoundingBox(); return g.boundingBox!; };

describe('open drive belt solid (3D export)', () => {
    it('V-belt is a trapezoid section as wide as the belt, wrapped on the datum circles', () => {
        const g = createRawBaseShapeGeometry(loopPart({ d1: 100, d2: 250, centerDist: 500, beltType: 'classical-v', topWidthMm: 13, heightMm: 8, beltWidth: 13 }));
        const b = box(g);
        // belt width along the pulley axis (y), 1 CAD unit = 10 mm
        expect(b.max.y - b.min.y).toBeCloseTo(1.3, 3);
        // length: span C plus both radii plus the part of the section above the datum line
        const lenMm = (b.max.x - b.min.x) * 10;
        expect(lenMm).toBeGreaterThan(500 + 50 + 125);
        expect(lenMm).toBeLessThan(500 + 50 + 125 + 2 * 8);
        expect(Array.from(g.getAttribute('position').array).every(Number.isFinite)).toBe(true);
    });

    it('timing belt carries teeth and the full belt width', () => {
        const g = createRawBaseShapeGeometry(loopPart({ d1: 76.39, d2: 152.79, centerDist: 400, beltType: 'timing', beltProfile: 'htd-8m', pitch: 8, beltWidth: 30 }));
        const b = box(g);
        expect(b.max.y - b.min.y).toBeCloseTo(3, 3);
        // a toothed outline has far more vertices than a plain ring
        expect(g.getAttribute('position').count).toBeGreaterThan(5000);
    });
});
