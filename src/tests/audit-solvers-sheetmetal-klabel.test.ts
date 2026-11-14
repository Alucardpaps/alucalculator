/**
 * Audit regression (AUDIT_SOLVERS.md, batch 3) — sheet-metal K-factor table label.
 *
 * DIN 6935 defines the correction factor k = 0.65 + 0.5·lg(r/s) (r/s < 5), i.e. K = 0.325 + 0.25·lg(r/s):
 * r/s = 1 → K = 0.325. The module's default table gives 0.40 at r/s = 1 (empirical steps), so the UI must
 * not call it "DIN 6935".
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { getSheetMetalModuleStrings } from '@/locales/sheetMetalModuleTranslations';

const LOCALES = ['en', 'tr', 'de', 'es', 'fr', 'it', 'pt', 'ru', 'ja', 'zh', 'ko', 'ar'];

describe('sheet-metal K-table label (audit)', () => {
    it('new empirical labels exist in all 12 locales and do not cite DIN 6935', () => {
        for (const l of LOCALES) {
            const s = getSheetMetalModuleStrings(l);
            for (const v of [s.kSourceSubtitle, s.flatPatternMethod, s.resetDefaultEmpirical]) {
                expect(v && v.length > 0).toBe(true);
                expect(v).not.toContain('DIN 6935');
            }
        }
    });

    it('the module renders the empirical labels, not the DIN 6935 ones', () => {
        const src = readFileSync(join(__dirname, '../components/modules/mechanical/SheetMetalModule.tsx'), 'utf8');
        expect(src).not.toMatch(/\{s\.(dinStandard|resetDefault|standardsSubtitle)\}/);
        expect(src).not.toMatch(/'DIN 6935 Standard'/);
    });
});
