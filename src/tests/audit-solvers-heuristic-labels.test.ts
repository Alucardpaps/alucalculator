/**
 * Audit regression (AUDIT_SOLVERS.md, batch 5) — heuristic numbers must be labelled as such.
 *
 * Independent value for the filter-design worked example (the tool's own default, R = 10 kΩ,
 * C = 100 nF): fc = 1/(2π·10⁴·10⁻⁷) = 159.15 Hz, |H(10·fc)| = 20·log10(1/√101) = −20.04 dB.
 * The page used to show a 2nd-order Sallen-Key example (9.497 kHz) the tool does not compute.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { getModuleMethod } from '@/data/moduleMethodology';
import t12table from '@/locales/t12table.json';

const read = (rel: string) => readFileSync(join(__dirname, '..', rel), 'utf8');

describe('heuristic labels (audit batch 5)', () => {
    it('filter-design worked example is the first-order RC case the tool computes', () => {
        const fc = 1 / (2 * Math.PI * 1e4 * 1e-7);
        expect(fc).toBeCloseTo(159.15, 2);
        expect(20 * Math.log10(1 / Math.sqrt(101))).toBeCloseTo(-20.04, 2);
        const m = getModuleMethod('filter-design') as unknown as { workedExample?: { title: string; result: string } };
        expect(m.workedExample?.title).toMatch(/First-order RC/);
        expect(m.workedExample?.result).toMatch(/159\.15 Hz/);
        expect(JSON.stringify(m)).not.toMatch(/Sallen-Key 2nd-Order|9,497/);
    });

    it('circlip groove load is not presented as the DIN 471/472 F_N rating', () => {
        const src = read('components/modules/mechanical/KeywayConnectionModule.tsx');
        expect(src).not.toMatch(/'Axial Load Capacity \(F_N\):'/);
        expect(src).toMatch(/Groove load, rough estimate \(Heuristic\)/);
    });

    it('heat-sink h and motor IE efficiency are labelled as estimates', () => {
        expect(read('components/modules/mechanical/HeatSinkModule.tsx')).toMatch(/Heat Transfer Coeff \(h\), rough estimate/);
        const motor = read('modules/mechanical/MotorSelection/index.tsx');
        expect(motor).toMatch(/motorEfficiencyPct/);
        expect(motor).not.toMatch(/\{effClass\} \(%\{results\.matchedMotor\.ie3_eff\}\)/);
        const hs = getModuleMethod('heat-sink') as unknown as { standards: string[] };
        expect(hs.standards.join(' ')).not.toMatch(/JEDEC|MIL-HDBK/);
    });

    it('new UI strings exist in all 11 non-English tables', () => {
        const keys = [
            'Groove load, rough estimate (Heuristic):',
            'Heat Transfer Coeff (h), rough estimate:',
            'estimate',
            'Empirical K-factor table',
        ];
        const tbl = t12table as Record<string, Record<string, string>>;
        for (const k of keys) {
            for (const l of ['tr', 'de', 'es', 'fr', 'it', 'pt', 'ru', 'zh', 'ja', 'ko', 'ar']) {
                expect(tbl[k]?.[l], `${k} [${l}]`).toBeTruthy();
            }
        }
    });
});
