/**
 * Audit regression (AUDIT_SOLVERS.md, batch 2) — profile-weight brass preset density.
 *
 * Independent reference (quoted from memory): Copper Development Association data sheet for
 * C36000 free-cutting brass (CuZn36Pb3, ASTM B16): density 8.50 g/cm³ (0.307 lb/in³).
 * Pure copper Cu-ETP (C11000) is 8.89–8.94 g/cm³ — 5 % heavier.
 * The "Brass" quick preset in ProfileWeightModule selected Cu-ETP, so every brass weight was ~5 % high.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { MATERIALS_DB } from '@/data/materialsData';

describe('profile-weight brass preset (audit)', () => {
    it('Brass (C360) in the materials DB has ρ = 8.50 g/cm³', () => {
        expect(MATERIALS_DB.find((m) => m.name === 'Brass (C360)')?.density).toBeCloseTo(8.5, 2);
    });

    it('the Brass quick preset selects Brass (C360), not Cu-ETP', () => {
        const src = readFileSync(join(__dirname, '../components/modules/mechanical/ProfileWeightModule.tsx'), 'utf8');
        const line = src.split('\n').find((l) => /labelEn: 'Brass/.test(l)) ?? '';
        expect(line).toContain("name: 'Brass (C360)'");
        expect(line).not.toContain('Cu-ETP');
    });
});
