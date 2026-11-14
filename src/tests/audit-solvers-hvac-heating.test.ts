/**
 * Audit regression (AUDIT_SOLVERS.md, batch 3) — HVAC design heating load vs EN 12831.
 *
 * Independent reference (quoted from memory): EN 12831:2003 §6 / EN 12831-1:2017 — the design heat
 * load is transmission + ventilation (+ optional heat-up) heat loss; internal heat gains are NOT
 * credited, so the system still copes with an unoccupied building at design outdoor temperature.
 * The module subtracted 0.7 × internal sensible gains in heating mode. Default office (100 m², 3 m,
 * Istanbul 0 °C / 21 °C): heat loss 5670 W, internal sensible 3450 W → old 3255 W, EN 12831: 5670 W.
 * The calculation lives inside a React useMemo, so this test guards the heating branch in the source.
 */
import { describe, expect, it } from 'vitest';
import { readFileSync } from 'fs';
import { join } from 'path';

describe('HVAC heating load per EN 12831 (audit)', () => {
    it('heating branch does not subtract internal gains', () => {
        const src = readFileSync(join(__dirname, '../components/modules/mechanical/HvacLoadModule.tsx'), 'utf8');
        const branch = src.slice(src.indexOf('In heating: Transmission'), src.indexOf('const totalLoadKW'));
        expect(branch.length).toBeGreaterThan(0);
        expect(branch).not.toMatch(/totalHeatLoss\s*-\s*\(totalInternalSensibleW/);
        expect(branch).toMatch(/sensibleLoadW = totalHeatLoss;/);
    });

    it('default office heat loss reproduces 5670 W from U·A·ΔT + 0.34·V̇·ΔT', () => {
        const dT = 21;
        const wallGross = 4 * Math.sqrt(100) * 3;
        const win = wallGross * 0.2;
        const q = (wallGross - win) * 0.35 * dT + win * 1.6 * dT + 100 * 0.25 * dT + 100 * 0.4 * dT * 0.5 + 0.34 * 300 * 1.5 * dT;
        expect(q).toBeCloseTo(5670, 0);
    });
});
