import { describe, it, expect } from 'vitest';
import {
    din3967UpperAllowance,
    din3967Tolerance,
    din3967Allowances,
    parseDin3967Fit,
    generateInvoluteGear,
    gearManufacturingTable,
} from '@/engines/gears';

describe('DIN 3967:1978 gear fits', () => {
    it('standard example §3.1: 27cd at d = 100 mm → Asne −70 µm, Asni −170 µm', () => {
        expect(din3967Allowances(100, 'cd', 27)).toEqual({ AsneUm: -70, AsniUm: -170, TsnUm: 100 });
    });

    it('Table 1 band edges and series ends', () => {
        expect(din3967UpperAllowance(10, 'a')).toBe(-100); // "up to 10" inclusive
        expect(din3967UpperAllowance(10.01, 'a')).toBe(-135);
        expect(din3967UpperAllowance(500, 'e')).toBe(-75);
        expect(din3967UpperAllowance(9000, 'h')).toBe(0);
        expect(din3967UpperAllowance(9000, 'a')).toBe(-2000);
    });

    it('Table 2 rows grow monotonically across series and diameters', () => {
        for (const d of [5, 30, 100, 200, 400, 800, 1200, 2000, 3000, 5000, 8000]) {
            let prev = 0;
            for (let s = 21; s <= 30; s++) {
                const t = din3967Tolerance(d, s as 21);
                expect(t).toBeGreaterThan(prev);
                prev = t;
            }
        }
        expect(din3967Tolerance(100, 26)).toBe(60);
    });

    it('fit symbol parser', () => {
        expect(parseDin3967Fit('8cd26')).toEqual({ allowance: 'cd', tolerance: 26 });
        expect(parseDin3967Fit('e25')).toEqual({ allowance: 'e', tolerance: 25 });
        expect(parseDin3967Fit('8x26')).toBeNull();
    });

    it('gear kernel takes Asne / Asni from the fit and shows it in the data block', () => {
        const g = generateInvoluteGear({ module: 4, z: 25, din3967Fit: '8cd27' }); // d = 100
        expect(g.data.Asne).toBeCloseTo(-0.07, 9);
        expect(g.data.Asni).toBeCloseTo(-0.17, 9);
        expect(g.data.WkMax! - g.data.WkMin!).toBeCloseTo(0.1 * Math.cos((20 * Math.PI) / 180), 9);
        expect(gearManufacturingTable(g.data).some((r) => r.value.startsWith('8cd27'))).toBe(true);
        expect(g.metadata.standardReference).toContain('DIN 3967');
    });
});
