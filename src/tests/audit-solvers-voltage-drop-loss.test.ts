/**
 * Audit regression (AUDIT_SOLVERS.md, batch 3) — three-phase cable power loss.
 *
 * Independent reference: Joule loss of a balanced three-phase feeder is P = 3·I²·R_c with
 * R_c = ρ·L/A per conductor (IEC 60287-1-1 §2 / any power-systems text, e.g. Grainger & Stevenson).
 * Cu (ρ20 = 0.01724 Ω·mm²/m), L = 100 m, A = 16 mm², I = 32 A at 20 °C:
 *   R_c = 0.10775 Ω → P = 3·32²·0.10775 = 331.0 W.
 * The module stores R = √3·ρL/A (for the line-drop formula) and used P = I²·R = 191.1 W (√3 too low).
 * The formula sits inside a React useMemo, so the test pins the value and guards the source line.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('voltage-drop three-phase power loss (audit)', () => {
    it('3·I²·Rc = 331.0 W equals √3·I²·R_line', () => {
        const Rc = (0.01724 * 100) / 16;
        const Rline = Math.sqrt(3) * Rc;
        expect(3 * 32 * 32 * Rc).toBeCloseTo(331.0, 1);
        expect(Math.sqrt(3) * 32 * 32 * Rline).toBeCloseTo(331.0, 1);
    });

    it('module uses √3·I²·R for three-phase loss', () => {
        const src = readFileSync(join(__dirname, '../components/modules/electrical/VoltageDropModule.tsx'), 'utf8');
        expect(src).toMatch(/const powerLoss = phases === 1 \? current \*\* 2 \* R : Math\.sqrt\(3\) \* current \*\* 2 \* R;/);
    });
});
