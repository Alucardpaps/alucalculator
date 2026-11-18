/**
 * Audit (calculator honesty pass, item 3) — aluminium fillet welds per EN 1999-1-1 §8.6.3, steel per EN 1993-1-8.
 *
 * EN 1999-1-1:2007 §8.6.3.2 (weld metal, from memory of the text):
 *   √(σ⊥² + 3(τ⊥² + τ∥²)) ≤ fw/γMw   and   σ⊥ ≤ fw/γMw,   γMw = 1.25
 * fw = characteristic strength of weld metal, Table 8.8 — NO correlation factor βw (that is EN 1993).
 * §8.6.3.3 HAZ at the fusion boundary: √(σhaz² + 3τhaz²) ≤ fu,haz/γMw, fu,haz = ρu,haz·fu.
 * Hand values: 6082-T6 + 5356 filler, fw = 210 MPa (Table 8.8, from memory, to be checked)
 *   → fw/γMw = 168.0 MPa, pure shear limit 168/√3 = 96.99 MPa.
 * The old module used fu·ρhaz/(βw·γM2) = 310·0.60/(0.85·1.25) = 175.1 MPa for the same joint.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';
import { computeFilletWeldDesign, en1999WeldMetalFw } from '@/data/mechanical/filletWeldDesign';
import { BASE_METALS_CATALOG, ELECTRODE_CATALOG as ELECTRODES } from '@/data/weldingData';

const metal = (id: string) => BASE_METALS_CATALOG.find((m) => m.id === id)!;
const electrode = (code: string) => ELECTRODES.find((e) => e.code === code)!;
const geom = { legSize: 6, length: 100, numWelds: 1 };

describe('EN 1999-1-1 fillet weld (aluminium)', () => {
    it('Table 8.8 fw for 6082 + 5356 is 210 MPa (unverified ledger value)', () => {
        expect(en1999WeldMetalFw('6082', 'ER5356')).toBe(210);
    });

    it('6082-T6 + ER5356: uses fw/γMw = 168 MPa, no βw', () => {
        const r = computeFilletWeldDesign({ base: metal('al_6082_t6'), electrode: electrode('ER5356'), ...geom, F_parallel: 0, F_transverse: 0 });
        expect(r.code).toBe('EN 1999-1-1');
        expect(r.beta_w).toBeNull();
        expect(r.weldLimitMPa).toBeCloseTo(168.0, 6);
        expect(r.shearStrengthMPa).toBeCloseTo(96.995, 2);
    });

    it('pure longitudinal shear 30 kN on a 6 mm × 100 mm fillet: weld and HAZ utilisation', () => {
        const r = computeFilletWeldDesign({ base: metal('al_6082_t6'), electrode: electrode('ER5356'), ...geom, F_parallel: 30000, F_transverse: 0 });
        const a = 6 / Math.SQRT2;
        const tau = 30000 / (a * 100);
        expect(r.weldCheck.sigma_w).toBeCloseTo(Math.sqrt(3) * tau, 6);
        expect(r.weldCheck.U).toBeCloseTo((Math.sqrt(3) * tau) / 168, 6);
        // HAZ fusion face = leg × length: τhaz = 30000/600 = 50 MPa; limit 0.60·310/1.25 = 148.8 MPa
        expect(r.hazCheck!.sigma_haz).toBeCloseTo(Math.sqrt(3) * 50, 6);
        expect(r.hazCheck!.limit).toBeCloseTo(148.8, 6);
        expect(r.U).toBeCloseTo(Math.max(r.weldCheck.U, r.hazCheck!.U), 12);
    });

    it('Fw,Rd is the smaller of weld throat and HAZ fusion-face shear resistance', () => {
        const r = computeFilletWeldDesign({ base: metal('al_6082_t6'), electrode: electrode('ER5356'), ...geom, F_parallel: 0, F_transverse: 0 });
        const weld = (6 / Math.SQRT2) * 100 * (168 / Math.sqrt(3));
        const haz = 6 * 100 * (148.8 / Math.sqrt(3));
        expect(r.FwRdN).toBeCloseTo(Math.min(weld, haz), 3);
    });

    it('a steel electrode on aluminium has no Table 8.8 value: no resistance is invented', () => {
        const r = computeFilletWeldDesign({ base: metal('al_6082_t6'), electrode: electrode('E7018'), ...geom, F_parallel: 1000, F_transverse: 0 });
        expect(Number.isNaN(r.FwRdN)).toBe(true);
        expect(r.warnings.join(' ')).toMatch(/Table 8\.8/);
    });
});

describe('EN 1993-1-8 fillet weld (steel) is unchanged', () => {
    it('S235: βw 0.80, σw limit fu/(βw·γM2) = 360, fvw,d = 207.8 MPa', () => {
        const s235 = BASE_METALS_CATALOG.find((m) => m.family !== 'aluminum' && m.fyMPa === 235)!;
        const r = computeFilletWeldDesign({ base: s235, electrode: electrode('E7018'), ...geom, F_parallel: 0, F_transverse: 0 });
        expect(r.code).toBe('EN 1993-1-8');
        expect(r.beta_w).toBe(0.8);
        expect(r.weldLimitMPa).toBeCloseTo(360, 6);
        expect(r.shearStrengthMPa).toBeCloseTo(207.85, 1);
        expect(r.hazCheck).toBeNull();
    });
});

describe('WeldingModule uses the dispatcher and shows fvw,d / fw,d, not fu as the limit', () => {
    it('call site', () => {
        const src = readFileSync(join(__dirname, '../components/modules/mechanical/WeldingModule.tsx'), 'utf8');
        expect(src).toMatch(/computeFilletWeldDesign\(/);
        expect(src).not.toMatch(/simplifiedFilletFwRd\(Aw_en, effectiveFu, beta_w/);
        expect(src).toMatch(/results\.weld\.shearStrengthMPa/);
    });
});
