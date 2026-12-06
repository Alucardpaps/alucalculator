/**
 * Surface roughness conversion — reference checks.
 *
 * References:
 *  - ISO 1302:1992 roughness grade numbers: N7 = Ra 1.6 µm, N10 = Ra 12.5 µm, N6 = Ra 0.8 µm
 *    (the table is widely reprinted; quoted from memory).
 *  - Boothroyd & Knight, Fundamentals of Machining and Machine Tools: Rth = f²/(8rε) and
 *    Ra ≈ f²/(18√3·rε) (quoted from memory). f = 0.2 mm, rε = 0.8 mm ⇒ Rth = 6.25 µm,
 *    Ra = 1.604 µm; the ratio Rth/Ra = 18√3/8 = 3.897 is fixed by the geometry.
 */

import { describe, expect, it } from 'vitest';
import { convertRoughness, turningRoughness } from '@/lib/calculations/surfaceRoughness';

describe('Roughness conversion', () => {
    it('N grade ↔ Ra table', () => {
        expect(convertRoughness({ from: 'n', grade: 7, process: 'turning' }).result.ra_um).toBe(1.6);
        expect(convertRoughness({ from: 'n', grade: 10, process: 'turning' }).result.ra_um).toBe(12.5);
        const r = convertRoughness({ from: 'ra', value_um: 0.8, process: 'grinding' }).result;
        expect(r.nearestGrade).toBe(6);
        expect(r.requiredGrade).toBe(6);
        expect(convertRoughness({ from: 'ra', value_um: 1.0, process: 'turning' }).result.requiredGrade).toBe(7);
    });
    it('Rz is a process-dependent range and always warns', () => {
        const out = convertRoughness({ from: 'rz', value_um: 10, process: 'turning' });
        expect(out.result.ra_um).toBeCloseTo(2, 9);
        expect(out.result.rzMin_um).toBeLessThan(10);
        expect(out.result.rzMax_um).toBeGreaterThan(10);
        expect(out.metadata.warnings[0]).toMatch(/process-dependent/);
        expect(() => convertRoughness({ from: 'n', grade: 13, process: 'turning' })).toThrow();
    });
});

describe('Theoretical turning roughness', () => {
    it('f = 0.2, rε = 0.8', () => {
        const r = turningRoughness(0.2, 0.8, 1.6).result;
        expect(r.rth_um).toBeCloseTo(6.25, 9);
        expect(r.raTh_um).toBeCloseTo(1.604, 3);
        expect(r.rth_um / r.raTh_um).toBeCloseTo((18 * Math.sqrt(3)) / 8, 9);
        expect(turningRoughness(r.feedForTargetRa_mm!, 0.8).result.raTh_um).toBeCloseTo(1.6, 9);
    });
    it('feed above nose radius warns', () => {
        expect(turningRoughness(1.0, 0.4).metadata.warnings.length).toBe(2);
    });
});
