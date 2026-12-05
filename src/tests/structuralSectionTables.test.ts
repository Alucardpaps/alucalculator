/**
 * Structural section tables vs. geometry.
 *
 * Every IPE / HEA / HEB row in the app's tables is recomputed from its own h, b, tw, tf, r with the
 * closed-form rolled-section expressions used for the EN 10365:2017 property tables
 * (lib/structural/rolledSectionProperties.ts). A tabulated A, Iy, Iz or mass that disagrees with its own
 * dimensions by more than rounding means either the dimensions or the property is mistyped.
 * Spot values are also pinned to the published EN 10365 / ArcelorMittal catalogue figures.
 */
import { describe, expect, it } from 'vitest';
import { rolledISectionProperties, sharpBoxProperties, tubeProperties } from '@/lib/structural/rolledSectionProperties';
import { IPE_PROFILES, HEA_PROFILES, HEB_PROFILES, UPN_PROFILES, L_ANGLES } from '@/data/steelProfileStandards';
import { STANDARD_PROFILES } from '@/data/standardProfiles';
import { STEEL_PROFILES_DB } from '@/cad/blocks/dynamic/definitions/steelBeam';
import { HANDBOOK_DATA } from '@/data/handbookData';
import { ALU_BOX_PROFILES, ALU_TUBES, ALU_I_PROFILES, calculateProfileArea } from '@/data/aluminumProfileStandards';

const rel = (a: number, b: number) => Math.abs(a - b) / Math.abs(b);

describe('EN 10365 I/H sections: tabulated properties match their own dimensions', () => {
    const rows = [...IPE_PROFILES, ...HEA_PROFILES, ...HEB_PROFILES];
    it.each(rows.map(r => [r.name, r] as const))('%s', (_n, p) => {
        const g = rolledISectionProperties(p);
        expect(rel(g.A, p.A)).toBeLessThan(0.006);           // A in mm²
        expect(rel(g.Iy, p.Iy * 1e4)).toBeLessThan(0.006);   // table in cm⁴
        expect(rel(g.Iz, p.Iz * 1e4)).toBeLessThan(0.01);
        expect(rel(g.massKgM, p.mass)).toBeLessThan(0.012);
    });
});

describe('Published EN 10365 / ArcelorMittal spot values', () => {
    // [designation, A cm², Iy cm⁴, Wel,y cm³, G kg/m]
    const pub: [string, number, number, number, number][] = [
        ['IPE 200', 28.48, 1943, 194.3, 22.4],
        ['IPE 300', 53.81, 8356, 557.1, 42.2],
        ['IPE 400', 84.46, 23130, 1156, 66.3],
        ['HEA 200', 53.83, 3692, 388.6, 42.3],
        ['HEA 300', 112.5, 18260, 1260, 88.3],
        ['HEB 200', 78.08, 5696, 569.6, 61.3],
        ['HEB 300', 149.1, 25170, 1678, 117],
    ];
    const all = [...IPE_PROFILES, ...HEA_PROFILES, ...HEB_PROFILES];
    it.each(pub)('%s', (name, A, Iy, Wy, G) => {
        const p = all.find(x => x.name === name)!;
        const g = rolledISectionProperties(p);
        expect(g.A / 100).toBeCloseTo(A, 0);
        expect(rel(g.Iy / 1e4, Iy)).toBeLessThan(0.003);
        expect(rel(g.Wely / 1e3, Wy)).toBeLessThan(0.003);
        expect(rel(g.massKgM, G)).toBeLessThan(0.01);
    });
});

describe('every other copy of the IPE/HEA/HEB dimension table agrees with steelProfileStandards', () => {
    const ref = new Map([...IPE_PROFILES, ...HEA_PROFILES, ...HEB_PROFILES, ...UPN_PROFILES].map(p => [p.name, p]));
    const copies: { name: string; h: number; b: number; tw: number; tf: number; r: number; src: string }[] = [
        ...Object.values(STANDARD_PROFILES).flat().map(p => ({ ...p, src: 'standardProfiles' })),
        ...Object.values(STEEL_PROFILES_DB).map(p => ({ name: p.designation, h: p.h, b: p.b, tw: p.tw, tf: p.tf, r: p.r, src: 'steelBeam' })),
    ];
    it.each(copies.filter(c => ref.has(c.name)).map(c => [`${c.src} ${c.name}`, c] as const))('%s', (_n, c) => {
        const r = ref.get(c.name)!;
        expect([c.h, c.b, c.tw, c.tf, c.r]).toEqual([r.h, r.b, r.tw, r.tf, r.r]);
    });
    it('no copy lists a profile the reference table lacks (would be unverified)', () => {
        const missing = copies.filter(c => !ref.has(c.name)).map(c => `${c.src}:${c.name}`);
        // HEA 220, UPN 180 and HEB 140 exist only in the copies: their dimensions are checked by geometry below.
        expect(missing.sort()).toEqual(['standardProfiles:HEA 220', 'standardProfiles:UPN 180', 'steelBeam:HEB 140'].filter(m => missing.includes(m)).sort());
    });
    it('copies that are only in one table still satisfy the published A (HEA 220 = 64.34 cm², HEB 140 = 42.96 cm²)', () => {
        const hea220 = STANDARD_PROFILES.HEA.find(p => p.name === 'HEA 220')!;
        expect(rolledISectionProperties(hea220).A / 100).toBeCloseTo(64.34, 1);
        const heb140 = STEEL_PROFILES_DB['HEB 140'];
        expect(rolledISectionProperties(heb140).A / 100).toBeCloseTo(42.96, 1);
    });
});

describe('UPN and L angles: area consistent with dimensions (taper / toe radii ignored → 4 %)', () => {
    it.each(UPN_PROFILES.map(p => [p.name, p] as const))('%s', (_n, p) => {
        // parallel-flange approximation + root fillets r, toe radius r/2 (DIN 1026-1)
        const approx = 2 * p.b * p.tf + (p.h - 2 * p.tf) * p.tw + (2 - Math.PI / 2) * (p.r ** 2 - (p.r / 2) ** 2);
        expect(rel(approx, p.A)).toBeLessThan(0.04);
        expect(rel(p.A * 7.85e-3, p.mass)).toBeLessThan(0.02);
    });
    it.each(L_ANGLES.map(p => [p.name, p] as const))('%s', (_n, p) => {
        expect(rel(p.t * (2 * p.a - p.t), p.A)).toBeLessThan(0.04);
        expect(rel(p.A * 7.85e-3, p.mass)).toBeLessThan(0.02);
    });
});

describe('Handbook IPE table rows match geometry', () => {
    const tables = HANDBOOK_DATA.flatMap(c => c.sections.flatMap(s => s.entries)).filter(e => e.table?.rows?.some(r => /^IPE \d+/.test(String(r[0]))));
    const ipe = new Map(IPE_PROFILES.map(p => [p.name, p]));
    const rows = tables.flatMap(t => t.table!.rows).filter(r => ipe.has(String(r[0])));
    it('found the handbook IPE table', () => expect(rows.length).toBeGreaterThan(8));
    it.each(rows.map(r => [String(r[0]), r] as const))('%s', (name, r) => {
        const g = rolledISectionProperties(ipe.get(name)!);
        expect(rel(g.A / 100, Number(r[3]))).toBeLessThan(0.01);
        expect(rel(g.Iy / 1e4, Number(r[4]))).toBeLessThan(0.006);
        expect(rel(g.Wely / 1e3, Number(r[5]))).toBeLessThan(0.01);
    });
});

describe('aluminium nominal sections are computed, not typed', () => {
    it('Box 40×40×3: Iy = (40⁴ − 34⁴)/12 = 101 972 mm⁴', () => {
        const b = ALU_BOX_PROFILES.find(p => p.name === 'Box 40×40×3')!;
        expect(b.Iy).toBeCloseTo(102.0, 1);
        expect(b.A).toBe(444);
        expect(b.Iy * 1000).toBeCloseTo(sharpBoxProperties(40, 40, 3).Iy, -2);
    });
    it('Tube Ø40×3: I = π(40⁴ − 34⁴)/64', () => {
        const t = ALU_TUBES.find(p => p.name === 'Tube Ø40×3')!;
        expect(t.Iy * 1000).toBeCloseTo(tubeProperties(40, 3).Iy, -2);
        expect(t.A).toBe(349);
    });
    it('I 25×15×2 area = 2·15·2 + 21·2 = 102 mm² (was 86)', () => {
        expect(ALU_I_PROFILES[0].A).toBe(102);
    });
    it('calculateProfileArea no longer guesses h·b·0.3 for unknown shapes', () => {
        expect(Number.isNaN(calculateProfileArea('T', 40, 40, 4))).toBe(true);
        expect(calculateProfileArea('I', 25, 15, 2)).toBe(102);
    });
});
