/**
 * Audit (calculator honesty pass, item 5) — one bend-angle convention for sheet metal.
 *
 * Convention: θ = BEND angle = deviation from flat (0° flat, 90° right angle, 180° hem).
 * Included (opening) angle β = 180° − θ (the angle DIN 6935 calls β).
 * BA = θ·(ri + K·s), OSSB = (ri + s)·tan(θ/2), BD = 2·OSSB − BA (every engine in the repo uses this).
 *
 * DIN 6935:2011 (from memory, to be checked): k = 0.65 + 0.5·lg(ri/s) for ri/s ≤ 5 (k ≤ 1, i.e. K = k/2),
 * compensation v for 90° ≤ β ≤ 165°: v = π·(180 − β)/180·(ri + s·k/2) − 2·(ri + s)·tan((180 − β)/2),
 * for 0° ≤ β < 90°: v = π·(180 − β)/180·(ri + s·k/2) − 2·(ri + s).
 * Hand values: ri 2, s 2 → k = 0.65, K = 0.325; β = 90°: v = π/2·(2 + 0.65) − 8 = −3.837 mm.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import {
    bendAllowance, outsideSetback, bendDeduction, includedFromBend, bendFromIncluded,
    din6935KFactor, din6935Compensation, profileTurnRad,
} from '@/lib/calculations/sheetMetalBend';

describe('bend-angle convention', () => {
    it('included ↔ bend round trip in both directions', () => {
        for (const t of [0, 30, 90, 135, 180]) expect(bendFromIncluded(includedFromBend(t))).toBeCloseTo(t, 12);
        expect(includedFromBend(30)).toBe(150);
        expect(bendFromIncluded(60)).toBe(120);
    });
    it('the drawing turns the profile by θ (not 180° − θ)', () => {
        expect(profileTurnRad(90)).toBeCloseTo(Math.PI / 2, 12);
        expect(profileTurnRad(30)).toBeCloseTo(Math.PI / 6, 12); // a 30° bend leaves a nearly flat part (β = 150°)
    });
    it('θ = 90°, ri 2, s 2, K 0.325: BA, OSSB, BD', () => {
        expect(bendAllowance(90, 2, 0.325, 2)).toBeCloseTo((Math.PI / 2) * 2.65, 9);
        expect(outsideSetback(90, 2, 2)).toBeCloseTo(4, 9);
        expect(bendDeduction(90, 2, 0.325, 2)).toBeCloseTo(8 - (Math.PI / 2) * 2.65, 9);
    });
    it('θ = 30° and θ = 150° are different parts (old drawing showed one as the other)', () => {
        expect(outsideSetback(30, 2, 2)).toBeCloseTo(4 * Math.tan(Math.PI / 12), 9);
        expect(outsideSetback(150, 2, 2)).toBeCloseTo(4 * Math.tan((5 * Math.PI) / 12), 9);
    });
});

describe('DIN 6935 K-factor relation', () => {
    it('k = 0.65 + 0.5·lg(ri/s), K = k/2, capped at ri/s > 5', () => {
        expect(din6935KFactor(2, 2)).toBeCloseTo(0.325, 9);
        expect(din6935KFactor(10, 2)).toBeCloseTo((0.65 + 0.5 * Math.log10(5)) / 2, 9);
        expect(din6935KFactor(20, 2)).toBeCloseTo(0.5, 9);
    });
    it('v at β = 90° equals −BD with the same K', () => {
        expect(din6935Compensation(90, 2, 2)).toBeCloseTo(-3.8373, 3);
        expect(din6935Compensation(90, 2, 2)).toBeCloseTo(-bendDeduction(90, 2, din6935KFactor(2, 2), 2), 9);
    });
    it('90° < β ≤ 165° (θ < 90°): v = −BD', () => {
        const beta = 120;
        expect(din6935Compensation(beta, 3, 2)).toBeCloseTo(-bendDeduction(60, 3, din6935KFactor(3, 2), 2), 9);
    });
});

describe('call sites use the shared convention', () => {
    it('SheetMetalModule profile drawing no longer turns by 180° − θ', () => {
        const src = readFileSync(join(__dirname, '../components/modules/mechanical/SheetMetalModule.tsx'), 'utf8');
        expect(src).not.toMatch(/\(\(180 - (angleDeg|b\.angle)\) \* Math\.PI\) \/ 180/);
        expect(src).toMatch(/profileTurnRad\(/);
    });
    it('useSheetMetalCalculator uses θ for OSSB as for BA', () => {
        const src = readFileSync(join(__dirname, '../hooks/useSheetMetalCalculator.ts'), 'utf8');
        expect(src).not.toMatch(/180 - angle/);
        expect(src).toMatch(/outsideSetback\(angle/);
    });
});
