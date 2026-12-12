/**
 * Regression: timing belt drawing mesh (src/engines/math/timing-belt-mesh.ts).
 * Pitch p = π·dp/z (ISO 5294 / ISO 13050), Do = dp − 2u, belt teeth centred in
 * the pulley grooves over both wraps, straight on the spans with the same pitch.
 */
import { describe, expect, it } from 'vitest';
import { createDriveLoop } from '@/engines/math/drive-loop-engine';
import {
    beltOutlineRings,
    layoutBeltOnLoop,
    mapOnLoop,
    pulleyContourPoints,
    resolveTimingToothSpec,
    timingPulleyDims,
    toothPeriodOutline,
    type TimingToothSpec,
} from '@/engines/math/timing-belt-mesh';
import { resolveBeltProfile, timingOutsideDiameterMm, timingPldForProfile } from '@/data/mechanical/driveTypes';
import { timingBeltLengthMm } from '@/components/visualizers/techframe-utils';

const TAU = 2 * Math.PI;
const wrapErr = (a: number, period: number) => {
    const m = ((a % period) + period) % period;
    return Math.min(m, period - m);
};

describe('timing pulley pitch geometry', () => {
    it('HTD 8M z=48: dp = z·p/π and Do = dp − 2u (2u = 1.372 mm)', () => {
        const spec = resolveTimingToothSpec({ profileId: 'htd-8m' });
        const g = timingPulleyDims(spec, 48);
        expect(g.pitchDiameterMm).toBeCloseTo((48 * 8) / Math.PI, 9);
        expect(g.pitchDiameterMm).toBeCloseTo(122.231, 3);
        expect(g.pitchLineOffsetMm).toBeCloseTo(0.686, 6);
        expect(g.outsideDiameterMm).toBeCloseTo(122.231 - 1.372, 3);
        // Arc pitch on the pitch circle equals the belt pitch.
        expect((Math.PI * g.pitchDiameterMm) / g.teeth).toBeCloseTo(8, 12);
    });

    it('ISO 5294 inch series: catalog PLD feeds Do (XL 2u = 0.508, H 2u = 1.372)', () => {
        const xl = resolveBeltProfile('xl', 'timing');
        const h = resolveBeltProfile('h', 'timing');
        expect(timingPldForProfile(xl)).toBeCloseTo(0.508, 6);
        expect(timingPldForProfile(h)).toBeCloseTo(1.372, 6);
        const spec = resolveTimingToothSpec({ profileId: 'xl' });
        expect(timingPulleyDims(spec, 20).outsideDiameterMm).toBeCloseTo(timingOutsideDiameterMm(5.08, 20, 0.508), 9);
    });

    it('catalog PLD override keeps drawn Do equal to calculator Do', () => {
        const spec = resolveTimingToothSpec({ profileId: 'htd-5m', pldMm: 1.14 });
        expect(timingPulleyDims(spec, 30).outsideDiameterMm).toBeCloseTo((30 * 5) / Math.PI - 1.14, 9);
    });
});

describe('tooth profiles', () => {
    const cases: Array<[string, 'trapezoidal' | 'curvilinear']> = [
        ['mxl', 'trapezoidal'], ['xl', 'trapezoidal'], ['l', 'trapezoidal'], ['h', 'trapezoidal'],
        ['htd-3m', 'curvilinear'], ['htd-5m', 'curvilinear'], ['htd-8m', 'curvilinear'], ['htd-14m', 'curvilinear'], ['gt2', 'curvilinear'],
    ];
    it.each(cases)('%s uses the %s form with height ht, land at d = u', (id, form) => {
        const spec = resolveTimingToothSpec({ profileId: id });
        expect(spec.form).toBe(form);
        const pts = toothPeriodOutline(spec, 'belt');
        const u = spec.pldMm / 2;
        expect(pts[0]).toEqual({ s: -spec.pitchMm / 2, d: u });
        expect(pts[pts.length - 1]).toEqual({ s: spec.pitchMm / 2, d: u });
        const maxD = Math.max(...pts.map((p) => p.d));
        expect(maxD - u).toBeCloseTo(spec.toothHeightMm, 2);
        // Symmetric about the tooth centre and monotone in s (no self-intersection).
        for (let i = 1; i < pts.length; i++) expect(pts[i].s).toBeGreaterThanOrEqual(pts[i - 1].s - 1e-9);
        const leftW = -Math.min(...pts.filter((p) => p.d > u + 1e-6).map((p) => p.s));
        const rightW = Math.max(...pts.filter((p) => p.d > u + 1e-6).map((p) => p.s));
        expect(leftW).toBeCloseTo(rightW, 6);
    });

    it.each(cases)('%s belt tooth fits inside the pulley groove at every depth', (id) => {
        const spec = resolveTimingToothSpec({ profileId: id });
        const halfWidthAt = (pts: { s: number; d: number }[], d: number) =>
            Math.max(0, ...pts.filter((p) => p.d >= d && p.s >= 0).map((p) => p.s));
        const belt = toothPeriodOutline(spec, 'belt');
        const groove = toothPeriodOutline(spec, 'groove');
        const u = spec.pldMm / 2;
        for (let f = 0.05; f < 1; f += 0.1) {
            const d = u + f * spec.toothHeightMm;
            expect(halfWidthAt(groove, d)).toBeGreaterThanOrEqual(halfWidthAt(belt, d) - 1e-6);
        }
        expect(Math.max(...groove.map((p) => p.d))).toBeGreaterThan(Math.max(...belt.map((p) => p.d)));
    });

    it('ISO 5296 XL trapezoid: 2β = 50°, base width 2.57 mm', () => {
        const spec = resolveTimingToothSpec({ profileId: 'xl' }) as TimingToothSpec;
        expect(spec.flankAngleDeg).toBe(50);
        expect(spec.toothBaseWidthMm).toBeCloseTo(2.57, 6);
        expect(spec.toothHeightMm).toBeCloseTo(1.27, 6);
    });
});

describe('belt teeth seat in the pulley grooves (pitch + phase)', () => {
    // HTD 8M, z1 = 48, z2 = 96, belt length = whole number of teeth (as the calculator's C_actual gives).
    const p = 8;
    const z1 = 48;
    const z2 = 96;
    const spec = resolveTimingToothSpec({ profileId: 'htd-8m' });
    const r1 = (z1 * p) / Math.PI / 2;
    const r2 = (z2 * p) / Math.PI / 2;
    // Find C whose pitch length is exactly 200 teeth.
    let lo = r1 + r2 + 1;
    let hi = 2000;
    for (let i = 0; i < 200; i++) {
        const mid = (lo + hi) / 2;
        const loop = createDriveLoop(0, 0, r1, mid, 0, r2)!;
        if (loop.totalLength < 200 * p) lo = mid; else hi = mid;
    }
    const C = (lo + hi) / 2;
    const loop = createDriveLoop(0, 0, r1, C, 0, r2)!;

    it('loop length is an exact tooth multiple and consistent with ISO 5291 length', () => {
        expect(loop.totalLength / p).toBeCloseTo(200, 6);
        expect(timingBeltLengthMm(p, z1, z2, C).lengthMm).toBeCloseTo(loop.totalLength, 0);
    });

    for (const offset of [0, 3.7, 11.2, 123.45]) {
        it(`every tooth in each wrap is centred in a groove (belt offset ${offset} mm)`, () => {
            const lay = layoutBeltOnLoop(loop, (TAU * r1) / z1, { x: 0, y: 0 }, { x: C, y: 0 }, offset);
            expect(lay.teeth).toBe(200);
            expect(lay.pitchPx).toBeCloseTo(p, 9);
            const arc1Start = loop.span1Len + loop.arc2Len + loop.span2Len;
            let seated1 = 0;
            let seated2 = 0;
            for (const s of lay.stations) {
                const pt = loop.getPointAt(s);
                if (pt.seg === 4 && s > arc1Start + 1e-6) {
                    const a = Math.atan2(pt.y, pt.x);
                    expect(wrapErr(a - lay.phase1, TAU / z1)).toBeLessThan(1e-6);
                    seated1++;
                }
                if (pt.seg === 2) {
                    const a = Math.atan2(pt.y, pt.x - C);
                    expect(wrapErr(a - lay.phase2, TAU / z2)).toBeLessThan(1e-6);
                    seated2++;
                }
            }
            // Roughly half the teeth of each pulley are in mesh (θ ≈ 180° ∓ β).
            expect(seated1).toBeGreaterThan(z1 * 0.35);
            expect(seated2).toBeGreaterThan(z2 * 0.45);
        });
    }

    it('teeth on the free spans keep pitch p along a straight line', () => {
        const lay = layoutBeltOnLoop(loop, (TAU * r1) / z1, { x: 0, y: 0 }, { x: C, y: 0 }, 0);
        const span = lay.stations.filter((s) => s < loop.span1Len).sort((a, b) => a - b);
        expect(span.length).toBeGreaterThan(10);
        for (let i = 1; i < span.length; i++) {
            const a = loop.getPointAt(span[i - 1]);
            const b = loop.getPointAt(span[i]);
            expect(Math.hypot(b.x - a.x, b.y - a.y)).toBeCloseTo(p, 6);
            expect(a.ang).toBeCloseTo(b.ang, 12);
        }
    });

    it('belt tooth tips land at the groove centre, below OD and above the groove bottom', () => {
        const lay = layoutBeltOnLoop(loop, (TAU * r1) / z1, { x: 0, y: 0 }, { x: C, y: 0 }, 0);
        const dims = timingPulleyDims(spec, z1);
        const s = lay.stations.find((st) => loop.getPointAt(st).seg === 4)!;
        const tip = mapOnLoop(loop, s, spec.pldMm / 2 + spec.toothHeightMm);
        const rTip = Math.hypot(tip.x, tip.y);
        expect(rTip).toBeLessThan(dims.outsideDiameterMm / 2);
        expect(rTip).toBeGreaterThan(dims.rootDiameterMm / 2);
        // Pulley contour at the belt-derived phase has its deepest point on that same ray.
        const contour = pulleyContourPoints(spec, z1, 0, 0, 1, lay.phase1);
        const a = Math.atan2(tip.y, tip.x);
        const near = contour.filter((q) => wrapErr(Math.atan2(q.y, q.x) - a, TAU) < 0.2 * (TAU / z1));
        const deepest = near.reduce((m, q) => (Math.hypot(q.x, q.y) < Math.hypot(m.x, m.y) ? q : m));
        expect(Math.hypot(deepest.x, deepest.y)).toBeCloseTo(dims.rootDiameterMm / 2, 3);
    });

    it('pulley contour: lands at Do/2, z grooves, groove bottom at root', () => {
        const dims = timingPulleyDims(spec, z1);
        const pts = pulleyContourPoints(spec, z1, 0, 0, 1, 0);
        const radii = pts.map((q) => Math.hypot(q.x, q.y));
        expect(Math.max(...radii)).toBeCloseTo(dims.outsideDiameterMm / 2, 6);
        expect(Math.min(...radii)).toBeCloseTo(dims.rootDiameterMm / 2, 3);
        // Groove centres every 2π/z: the point at angle 0 is a groove bottom.
        const atZero = pts.reduce((m, q) => (Math.abs(Math.atan2(q.y, q.x)) < Math.abs(Math.atan2(m.y, m.x)) ? q : m));
        expect(Math.hypot(atZero.x, atZero.y)).toBeCloseTo(dims.rootDiameterMm / 2, 2);
    });

    it('belt rings: back line at hs − ht − u outside the pitch line', () => {
        const lay = layoutBeltOnLoop(loop, (TAU * r1) / z1, { x: 0, y: 0 }, { x: C, y: 0 }, 0);
        const { back, inner } = beltOutlineRings(loop, spec, lay, 1);
        expect(inner.length).toBeGreaterThan(200 * 10);
        const onArc1 = back.filter((q) => q.x < -r1 * 0.5);
        const expected = r1 + (spec.beltHeightMm - spec.toothHeightMm) - spec.pldMm / 2;
        for (const q of onArc1) expect(Math.hypot(q.x, q.y)).toBeCloseTo(expected, 6);
    });
});
