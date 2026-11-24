/**
 * Regression — pressure vessel heads (ASME VIII-1) and EN 13445-3 §7 shells / ends.
 * Case: P = 2.5 MPa, Di = 1200 mm, SA-516-70 (Rp0.2 260, Rm 485, ASME S = 138), E = z = 0.85, c = 0.
 */
import { describe, expect, it } from 'vitest';
import { asmeHeads, en13445, en13445Beta006, en13445DesignStress, pressureVesselMetadata } from '@/lib/mechanical/pressureVesselEngine';

const P = 2.5, D = 1200, S = 138, E = 0.85;

describe('ASME VIII-1 formed heads', () => {
    const h = asmeHeads({ P, D, S, E, c: 0 });
    it('UG-32(d) 2:1 ellipsoidal t = PD/(2SE − 0.2P) = 12.81 mm', () => expect(h.ellipsoidal).toBeCloseTo(3000 / (234.6 - 0.5), 9));
    it('UG-32(e) torispherical t = 0.885PL/(SE − 0.1P) = 22.71 mm', () => expect(h.torispherical).toBeCloseTo((0.885 * 2.5 * 1200) / (117.3 - 0.25), 9));
    it('UG-32(f) hemispherical t = PL/(2SE − 0.2P) = 6.40 mm', () => expect(h.hemispherical).toBeCloseTo(1500 / 234.1, 9));
    it('UG-34 flat t = d√(0.33P/SE)', () => expect(h.flat).toBeCloseTo(1200 * Math.sqrt(0.825 / 117.3), 9));
    it('corrosion allowance is added once', () => expect(asmeHeads({ P, D, S, E, c: 3 }).ellipsoidal - h.ellipsoidal).toBeCloseTo(3, 9));
});

describe('EN 13445-3', () => {
    const f = en13445DesignStress(260, 485);
    it('§6.2.1 f = min(Rp0.2/1.5, Rm/2.4) = 173.33 MPa', () => expect(f).toBeCloseTo(260 / 1.5, 9));

    const r = en13445({ P, Di: D, f, z: E, c: 0 });
    it('§7.4.2 cylinder e = P·Di/(2fz − P) = 10.27 mm', () => expect(r.cylinder).toBeCloseTo(3000 / (2 * f * 0.85 - 2.5), 9));
    it('§7.4.3 / §7.5.2 sphere & hemispherical e = P·Di/(4fz − P) = 5.11 mm', () => {
        expect(r.sphere).toBeCloseTo(3000 / (4 * f * 0.85 - 2.5), 9);
        expect(r.hemispherical).toBe(r.sphere);
    });

    it('β0.06 matches the independent worked value 1.11 at Z = 2.05', () => {
        expect(en13445Beta006(Math.pow(10, -2.05))).toBeCloseTo(1.112, 2);
    });

    it('§7.5.3 torispherical r = 0.06Di: es, ey (iterated β), eb, governing = max', () => {
        const t = r.torispherical;
        expect(t.es).toBeCloseTo((2.5 * 1200) / (2 * f * 0.85 - 1.25), 9);
        // fixed point: ey = β(ey/R)·P(0.75R + 0.2Di)/f
        expect(t.ey).toBeCloseTo((en13445Beta006(t.ey / 1200) * 2.5 * (0.95 * 1200)) / f, 5);
        expect(t.eb).toBeCloseTo(0.95 * 1200 * Math.pow((2.5 / (111 * f)) * Math.pow(1 / 0.06, 0.825), 1 / 1.5), 9);
        expect(t.e).toBe(Math.max(t.es, t.ey, t.eb));
        expect(t.governing).toBe('ey');                 // knuckle governs for a 6 % knuckle
        expect(t.e).toBeGreaterThan(r.cylinder);         // torispherical end thicker than the shell
        expect(t.iterations).toBeLessThan(50);
    });

    it('corrosion: Di is corroded (Di + 2c) and c is added to e', () => {
        const rc = en13445({ P, Di: D, f, z: E, c: 2 });
        expect(rc.cylinder).toBeCloseTo((2.5 * 1204) / (2 * f * 0.85 - 2.5) + 2, 9);
    });

    it('metadata names both codes', () => {
        const m = pressureVesselMetadata({ P }, r);
        expect(m.standardReference).toContain('EN 13445-3');
        expect(m.standardReference).toContain('UG-32');
    });
});
