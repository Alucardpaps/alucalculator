/**
 * Regression + geometric tests for the shared exact gear / timing-pulley kernel (src/engines/gears).
 * Reference values: ISO 21771 / DIN 3960 relations, ISO 13050:1999 / 2022 tables, catalogue PD/OD.
 */
import { describe, expect, it } from 'vitest';
import {
    assembleLoop,
    gearOutline,
    generateInvoluteGear,
    generateTimingPulley,
    hasSelfIntersection,
    inv,
    invInverse,
    outlineToDxf,
    pulleyManufacturingTable,
    pointInPolygon,
    signedArea,
    timingPulleyOutline,
} from '@/engines/gears';
import { meshVolume, sweepOutline } from '@/engines/gears/mesh';

const DEG = Math.PI / 180;

describe('involute function', () => {
    it('inv 20° = 0.014904 and inverse round-trips', () => {
        expect(inv(20 * DEG)).toBeCloseTo(0.0149044, 6);
        expect(invInverse(inv(27.3 * DEG)) / DEG).toBeCloseTo(27.3, 9);
    });
});

describe('external spur gear (ISO 53 rack generation)', () => {
    it('m = 1, z = 20: d, db, da, df, Wk(k=3) = 7.6604 (DIN 3960 span table)', () => {
        const g = generateInvoluteGear({ module: 1, z: 20 }).data;
        expect(g.d).toBeCloseTo(20, 9);
        expect(g.db).toBeCloseTo(20 * Math.cos(20 * DEG), 9);
        expect(g.da).toBeCloseTo(22, 9);
        expect(g.df).toBeCloseTo(17.5, 9);
        expect(g.k).toBe(3);
        expect(g.Wk!).toBeCloseTo(7.6604, 4);
    });

    it('generated tooth thickness at d equals mn(π/2 + 2x·tanα) (x = 0.3, m = 3, z = 30)', () => {
        const g = generateInvoluteGear({ module: 3, z: 30, x: 0.3 }).data;
        const sn = 3 * (Math.PI / 2 + 2 * 0.3 * Math.tan(20 * DEG));
        expect(g.sn).toBeCloseTo(sn, 9);
        expect(Math.abs(g.snGenerated - sn)).toBeLessThan(2e-4);
        // Base tangent length = (k−1)·pb + sb, independent formulation.
        const sb = g.db * (g.st / g.d + inv(20 * DEG));
        expect(g.Wk!).toBeCloseTo((g.k! - 1) * g.pbn + sb, 6);
    });

    it('flank coincides with the analytic involute within 1 µm above the form circle', () => {
        const res = generateInvoluteGear({ module: 4, z: 24 }, 0.0005);
        const { d, db } = res.data;
        const r = d / 2;
        const rb = db / 2;
        const st = 4 * Math.PI / 2;
        let checked = 0;
        for (const p of res.halfProfile) {
            const R = Math.hypot(p.x, p.y);
            if (R < res.data.dFf / 2 + 0.01 || R > res.tipRadius - 0.01) continue;
            const a = Math.atan2(p.x, p.y);
            const aInv = st / (2 * r) + inv(20 * DEG) - inv(Math.acos(rb / R));
            expect(Math.abs(a - aInv) * R).toBeLessThan(0.001);
            checked++;
        }
        expect(checked).toBeGreaterThan(5);
    });

    it('z = 9 pinion is undercut: tooth thinner than the involute just above the base circle', () => {
        const res = generateInvoluteGear({ module: 2, z: 9 });
        const g = res.data;
        expect(g.undercut).toBe(true);
        expect(g.zMin!).toBeCloseTo(2 / Math.sin(20 * DEG) ** 2, 6);
        expect(g.dFf).toBeGreaterThan(g.db);
        const R = g.db / 2 * 1.002;
        const aInv = (Math.PI / 2 * 2) / g.d + inv(20 * DEG) - inv(Math.acos(g.db / 2 / R));
        expect(res.halfAngle(R)).toBeLessThan(aInv - 1e-4);
        // No undercut once shifted by x = 1 − z sin²α / 2.
        const x = 1 - (9 * Math.sin(20 * DEG) ** 2) / 2;
        expect(generateInvoluteGear({ module: 2, z: 9, x: x + 0.01 }).data.undercut).toBe(false);
    });

    it('outline is closed, CCW and free of self-intersections (spur, helical, chamfered, rounded)', () => {
        for (const inp of [
            { module: 2, z: 9 },
            { module: 2, z: 25, betaDeg: 20 },
            { module: 1.5, z: 40, tipRounding: 0.3 },
            { module: 3, z: 17, tipChamfer: 0.4 },
        ]) {
            const o = gearOutline({ ...inp, boreDiameter: 8 }, 0.002);
            expect(signedArea(o.outer)).toBeGreaterThan(0);
            expect(hasSelfIntersection(o.outer)).toBe(false);
            expect(o.holes.length).toBe(1);
        }
    });

    it('helical: transverse module, helix data and span measurement (mn 2, z 25, β 20°)', () => {
        const g = generateInvoluteGear({ module: 2, z: 25, betaDeg: 20, faceWidth: 30, mate: { z: 50 } }).data;
        const mt = 2 / Math.cos(20 * DEG);
        const at = Math.atan(Math.tan(20 * DEG) / Math.cos(20 * DEG));
        expect(g.mt).toBeCloseTo(mt, 9);
        expect(g.d).toBeCloseTo(25 * mt, 9);
        expect(g.Wk!).toBeCloseTo(2 * Math.cos(20 * DEG) * (Math.PI * (g.k! - 0.5) + 25 * inv(at)), 9);
        expect(Math.abs(g.snGenerated - Math.PI)).toBeLessThan(2e-4);
        expect(g.mesh!.epsBeta).toBeCloseTo((30 * Math.sin(20 * DEG)) / (Math.PI * 2), 9);
        expect(g.mesh!.a).toBeCloseTo((75 * mt) / 2, 9);
    });

    it('ISO 1328-1:2013 pitch tolerances, grade 6, d = 100, mn = 2', () => {
        const g = generateInvoluteGear({ module: 2, z: 50, quality: 6 }).data;
        expect(g.tolerances!.fpT).toBeCloseTo((0.1 + 0.8 + 5) * Math.SQRT2, 6);
        expect(g.tolerances!.FpT).toBeCloseTo((0.2 + 0.55 * 10 + 1.4 + 12) * Math.SQRT2, 6);
    });
});

describe('internal ring gear (pinion-type shaper generation)', () => {
    it('z = 120, m = 3: da, df and tooth thickness at d; MdK between balls', () => {
        const res = generateInvoluteGear({ kind: 'internal', module: 3, z: 120 });
        const g = res.data;
        expect(g.d).toBeCloseTo(360, 9);
        expect(g.da).toBeCloseTo(354, 9);
        expect(g.df).toBeCloseTo(367.5, 9);
        expect(Math.abs(g.snGenerated - 3 * Math.PI / 2)).toBeLessThan(5e-4);
        expect(g.MdK).toBeLessThan(g.d);
        expect(g.MdK).toBeGreaterThan(g.da - 2 * g.DM);
        expect(g.cutter?.kind).toBe('shaper');
    });

    it('internal profile shift x = +0.2 thins the tooth at d by 2x·m·tanα', () => {
        const g = generateInvoluteGear({ kind: 'internal', module: 2, z: 60, x: 0.2 }).data;
        expect(Math.abs(g.snGenerated - 2 * (Math.PI / 2 - 0.4 * Math.tan(20 * DEG)))).toBeLessThan(5e-4);
        expect(g.da).toBeCloseTo(120 - 2 * 0.8 * 2, 9);
    });

    it('ring outline with bolt holes: rim CCW, tooth loop and holes CW, no self-intersection', () => {
        const o = gearOutline(
            { kind: 'internal', module: 3, z: 120, rimDiameter: 420, bolts: { pcd: 395, count: 12, diameter: 13.5 } },
            0.005,
        );
        expect(signedArea(o.outer)).toBeGreaterThan(0);
        expect(o.holes.length).toBe(13);
        for (const h of o.holes) expect(signedArea(h)).toBeLessThan(0);
        expect(hasSelfIntersection(o.holes[0])).toBe(false);
    });
});

describe('mating gears do not interfere at the centre distance', () => {
    const rot = (pts: { x: number; y: number }[], t: number, dx: number, dy: number) =>
        pts.map((p) => ({ x: Math.cos(t) * p.x - Math.sin(t) * p.y + dx, y: Math.sin(t) * p.x + Math.cos(t) * p.y + dy }));

    it('external pair z 20 / 40, m 2, Asn −40 µm', () => {
        const A = { module: 2, z: 20, AsneUm: -40, AsniUm: -40, mate: { z: 40 } };
        const B = { module: 2, z: 40, AsneUm: -40, AsniUm: -40 };
        const a = generateInvoluteGear(A).data.mesh!.a;
        const pin = gearOutline(A, 0.002).outer;
        const gear = gearOutline(B, 0.002).outer;
        for (let s = 0; s < 12; s++) {
            const t1 = (s / 12) * (2 * Math.PI / 20);
            const p = rot(pin, t1, 0, 0);
            // Gear on +X, its tooth space (not tooth) facing the pinion: tooth 0 on +Y, so offset half a pitch.
            const g = rot(gear, -t1 / 2 + Math.PI / 2 + Math.PI / 40 + 0, a, 0);
            const hits = p.filter((q) => Math.hypot(q.x - a, q.y) < 42 && pointInPolygon(q, g)).length;
            expect(hits).toBe(0);
        }
    });

    it('internal pair: pinion z 20 inside ring z 60, m 2, Asn −40 µm', () => {
        const ring = { kind: 'internal' as const, module: 2, z: 60, AsneUm: -40, AsniUm: -40, mate: { z: 20 } };
        const a = generateInvoluteGear(ring).data.mesh!.a;
        const ringRes = generateInvoluteGear(ring, 0.002);
        const ringLoop = assembleLoop(ringRes.halfProfile, { z: 60, tol: 0.002 });
        const pin = gearOutline({ module: 2, z: 20, AsneUm: -40, AsniUm: -40 }, 0.002).outer;
        for (let s = 0; s < 12; s++) {
            const t1 = (s / 12) * (2 * Math.PI / 20);
            // Pinion centre at (0, −a)... place it so its tooth 0 (on +Y) engages the ring space on +Y.
            const p = rot(pin, t1, 0, 0).map((q) => ({ x: q.x, y: q.y + a }));
            const ringRot = rot(ringLoop, (t1 * 20) / 60 + Math.PI / 60, 0, 0);
            // Pinion material must stay inside the ring's free region (inside the tooth loop).
            const outside = p.filter((q) => !pointInPolygon(q, ringRot)).length;
            expect(outside).toBe(0);
        }
    });
});

describe('3D helicoid sweep', () => {
    it('closed mesh: every edge shared by exactly two triangles, volume = area × b', () => {
        const inp = { module: 2, z: 18, betaDeg: 15, faceWidth: 20, boreDiameter: 10 };
        const g = generateInvoluteGear(inp, 0.02);
        const o = gearOutline(inp, 0.02);
        const twist = Math.tan(15 * DEG) / (g.data.d / 2);
        const m = sweepOutline(o, { length: 20, twistPerMm: twist });
        const key = (i: number) => `${m.positions[i * 3].toFixed(5)},${m.positions[i * 3 + 1].toFixed(5)},${m.positions[i * 3 + 2].toFixed(5)}`;
        const edges = new Map<string, number>();
        for (let i = 0; i < m.indices.length; i += 3) {
            const t = [key(m.indices[i]), key(m.indices[i + 1]), key(m.indices[i + 2])];
            for (let e = 0; e < 3; e++) {
                const a = t[e], b = t[(e + 1) % 3];
                const k = a < b ? `${a}|${b}` : `${b}|${a}`;
                edges.set(k, (edges.get(k) ?? 0) + 1);
            }
        }
        for (const c of edges.values()) expect(c).toBe(2);
        const area = signedArea(o.outer) + o.holes.reduce((s, h) => s + signedArea(h), 0);
        expect(Math.abs(meshVolume(m) / (area * 20) - 1)).toBeLessThan(1e-3);
        // True helix: the top face is rotated by b·tanβ / r.
        expect(twist * 20).toBeCloseTo((20 * Math.tan(15 * DEG)) / (g.data.d / 2), 12);
    });
});

describe('timing pulleys', () => {
    it('HTD 14M PD/OD: ISO 13050 measuring pulley z = 40 → OD 175.46; catalogue PD z = 28 / 68', () => {
        expect(generateTimingPulley({ profile: 'HTD14M', z: 40 }).data.OD).toBeCloseTo(175.46, 2);
        expect(generateTimingPulley({ profile: 'HTD14M', z: 28 }).data.PD).toBeCloseTo(124.78, 2);
        expect(generateTimingPulley({ profile: 'HTD14M', z: 68 }).data.PD).toBeCloseTo(303.03, 2);
        expect(generateTimingPulley({ profile: 'HTD14M', z: 68 }).data.OD).toBeCloseTo(303.03 - 2.794, 2);
    });

    it('HTD 8M z = 34 → OD 85.209 (ISO 13050:1999 Table 3)', () => {
        expect(generateTimingPulley({ profile: 'HTD8M', z: 34 }).data.OD).toBeCloseTo(85.209, 2);
    });

    it('HTD 14M groove: depth = belt tooth ht, radiused (no sharp corners), width changes with z (hobbed)', () => {
        const widths = [28, 40, 72].map((z) => {
            const p = generateTimingPulley({ profile: 'HTD14M', z });
            expect(p.data.grooveDepth).toBeCloseTo(6.02, 9);
            expect(p.data.verified.groove).toBe(false);
            // Smooth: turning angle between consecutive segments stays small everywhere.
            const h = p.halfProfile;
            for (let i = 1; i + 1 < h.length; i++) {
                const a1 = Math.atan2(h[i].y - h[i - 1].y, h[i].x - h[i - 1].x);
                const a2 = Math.atan2(h[i + 1].y - h[i].y, h[i + 1].x - h[i].x);
                let d = Math.abs(a2 - a1);
                if (d > Math.PI) d = 2 * Math.PI - d;
                // Crest rounded with the belt root fillet rr → no envelope kink left below the OD.
                expect(d).toBeLessThan(20 * DEG);
            }
            return p.data.grooveWidthMid;
        });
        expect(new Set(widths.map((w) => w.toFixed(4))).size).toBe(3);
    });

    it('G14M / G8M groove matches ISO 13050:2022 Table 6 (hg, br per z range)', () => {
        const g14 = generateTimingPulley({ profile: 'G14M', z: 40 }).data;
        expect(g14.grooveDepth).toBeCloseTo(6.0, 9);
        expect(g14.grooveWidth).toBeCloseTo(9.45, 1);
        expect(g14.verified.groove).toBe(true);
        expect(generateTimingPulley({ profile: 'G8M', z: 30 }).data.grooveWidth).toBeCloseTo(5.4, 1);
        expect(generateTimingPulley({ profile: 'G8M', z: 120 }).data.grooveWidth).toBeCloseTo(5.66, 1);
    });

    it('GT2 z = 20 → PD 12.73, OD 12.22 (Gates GT2 catalogue)', () => {
        const d = generateTimingPulley({ profile: 'GT2', z: 20 }).data;
        expect(d.PD).toBeCloseTo(12.732, 3);
        expect(d.OD).toBeCloseTo(12.224, 3);
        expect(d.verified.groove).toBe(false);
    });

    it('T10 z = 20 → PD 63.662, OD 61.812 (MISUMI catalogue table 63.66 / 61.80)', () => {
        const r = generateTimingPulley({ profile: 'T10', z: 20 });
        const d = r.data;
        expect(d.PD).toBeCloseTo(63.662, 3);
        expect(d.OD).toBeCloseTo(61.812, 3);
        expect(Math.abs(d.OD - 61.8)).toBeLessThan(0.03);
        expect(d.verified.pdOd).toBe(true);
        expect(d.grooveDepth).toBeCloseTo(3.2, 9);
        expect(r.metadata.methodologyType).toBe('empirical'); // Scientific tier (manufacturer data)
    });

    it('AT5 O.D. = P.D. − 1.2 (MISUMI p.1135: z = 15 → 23.87 / 22.65, z = 30 → 47.75 / 46.55)', () => {
        expect(generateTimingPulley({ profile: 'AT5', z: 15 }).data.OD).toBeCloseTo(22.67, 1);
        expect(generateTimingPulley({ profile: 'AT5', z: 30 }).data.OD).toBeCloseTo(46.55, 1);
    });

    it('ISO 5294:2012 Table 2 grooves (XL, L, H): bottom width, depth, flank angle, 2a', () => {
        const rows: [('XL' | 'L' | 'H'), number, number, number, number][] = [
            ['XL', 1.32, 1.65, 25, 0.508],
            ['L', 3.05, 2.67, 20, 0.762],
            ['H', 4.19, 3.05, 20, 1.372],
        ];
        for (const [id, bw, hg, phi, twoA] of rows) {
            const r = generateTimingPulley({ profile: id, z: 30 });
            expect(r.data.verified).toEqual({ pdOd: true, groove: true });
            expect(r.data.PD - r.data.OD).toBeCloseTo(twoA, 6);
            expect(r.data.grooveDepth).toBeCloseTo(hg, 9);
            expect(r.data.rootDiameter).toBeCloseTo(r.data.OD - 2 * hg, 9);
            // Width at the OD of a straight-flanked groove = bw + 2·hg·tan φ (wrapped arc ≈ chord here).
            const open = bw + 2 * hg * Math.tan(phi * DEG);
            expect(Math.abs(r.data.grooveWidth - open) / open).toBeLessThan(0.03);
            expect(r.metadata.methodologyType).toBe('normative');
        }
    });

    it('every profile outline is closed and non-self-intersecting', () => {
        for (const profile of ['HTD3M', 'HTD5M', 'HTD8M', 'HTD14M', 'G8M', 'G14M', 'GT2', 'GT3', 'T5', 'T10', 'T20', 'AT10', 'XL', 'L', 'H'] as const) {
            const o = timingPulleyOutline({ profile, z: 30, boreDiameter: 8 }, 0.002);
            expect(hasSelfIntersection(o.outer)).toBe(false);
            expect(signedArea(o.outer)).toBeGreaterThan(0);
        }
    });
});

describe('DXF export', () => {
    it('writes closed R12 polylines with chord tolerance well below 0.005 mm', () => {
        const res = generateInvoluteGear({ module: 1, z: 20 }, 0.001);
        // Midpoints of consecutive half-profile points stay within 1 µm of the true curve.
        const h = res.halfProfile;
        let worst = 0;
        for (let i = 0; i + 1 < h.length; i++) {
            const R = 0.5 * (Math.hypot(h[i].x, h[i].y) + Math.hypot(h[i + 1].x, h[i + 1].y));
            const a = res.halfAngle(R);
            const true_ = { x: R * Math.sin(a), y: R * Math.cos(a) };
            const mx = 0.5 * (h[i].x + h[i + 1].x), my = 0.5 * (h[i].y + h[i + 1].y);
            const vx = h[i + 1].x - h[i].x, vy = h[i + 1].y - h[i].y;
            const l = Math.hypot(vx, vy) || 1;
            worst = Math.max(worst, Math.abs(((true_.x - mx) * vy - (true_.y - my) * vx) / l));
        }
        expect(worst).toBeLessThan(0.005);
        const dxf = outlineToDxf({ outline: gearOutline({ module: 1, z: 20 }, 0.001), table: [{ label: 'm', value: '1' }] });
        expect(dxf).toContain('AC1009');
        expect(dxf).toContain('POLYLINE');
        expect(dxf.trim().endsWith('EOF')).toBe(true);
    });
});

describe('pulley drawing table', () => {
    it('names the real groove source per profile', () => {
        const row = (profile: Parameters<typeof generateTimingPulley>[0]['profile']) =>
            pulleyManufacturingTable(generateTimingPulley({ profile, z: 20, faceWidth: 20 }).data).find((r) => r.label === 'Groove form')?.value;
        expect(row('XL')).toBe('ISO 5294:2012 Table 2 (verified)');
        expect(row('T10')).toBe('MISUMI FA catalogue 2010 p.1133 (verified)');
        expect(row('G8M')).toBe('ISO 13050:2022 Table 6 + eq. (2) (verified)');
        expect(row('HTD8M')).toBe('UNVERIFIED approximation');
    });
});

describe('ISO 17396 Table 4 measuring pulleys', () => {
    // (profile, grooves, OD) — nominal OD of the belt-length measuring pulley, tolerance −0.05 / −0.08 mm.
    const rows: [Parameters<typeof generateTimingPulley>[0]['profile'], number, number, number][] = [
        ['T20', 20, 124.47, 0.005], ['AT20', 25, 156.33, 0.005],
        // MISUMI-sourced pitch-line differentials agree with the ISO measuring pulleys to within 0.05 mm.
        ['T5', 20, 30.99, 0.05], ['T10', 20, 61.8, 0.05], ['AT5', 20, 30.61, 0.05], ['AT10', 24, 74.57, 0.05],
    ];
    it.each(rows)('%s z=%i → OD %f', (profile, z, od, tol) => {
        const d = generateTimingPulley({ profile, z, faceWidth: 20 }).data;
        expect(Math.abs(d.OD - od)).toBeLessThan(tol);
    });
    it('T20 / AT20 pitch-line differential is marked verified (Normative)', () => {
        for (const profile of ['T20', 'AT20'] as const) {
            const d = generateTimingPulley({ profile, z: 30, faceWidth: 50 }).data;
            expect(d.verified.pdOd).toBe(true);
            expect(d.verified.groove).toBe(false);
        }
    });
});
