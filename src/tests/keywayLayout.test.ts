import { describe, it, expect } from 'vitest';
import { getStandardKeywayDimensions } from '@/lib/calculations/keywayConnection';
import {
    transverseLayout, longitudinalLayout, machiningLayout, type KeywayLayoutInput, type ViewLayout,
} from '@/components/visualizers/keyway/keywayLayout';
import {
    boxesOverlap, circleCrossesBox, segmentCrossesBox, geomSegments, inflate, type Box,
} from '@/components/drawing/dims/geometry';

/**
 * Drawing-quality regression: in every keyway view, no dimension / load label may touch
 * another label, a part outline, or any dimension, extension or leader line.
 */

const DIAMETERS = [10, 14, 18, 22, 28, 35, 40, 48, 55, 62, 70, 80, 90, 100, 120, 140, 160, 190, 220, 300, 480];
const FITS = ['tight', 'normal', 'loose'] as const;

function input(d: number, over: Partial<KeywayLayoutInput> = {}): KeywayLayoutInput {
    const k = getStandardKeywayDimensions(d);
    const L = Math.round(d * 1.5);
    return {
        d, b: k.b, h: k.h, t1: k.t1, t2: k.t2,
        keyLength: L, effectiveLength: L - k.b, keyForm: 'A',
        fit: 'normal', torque: 450, tangentialForce: 22500,
        keyCount: 1, doubleKeyAngle: 180, showForces: true, showAssembly: true,
        areaW: 720, areaH: 460,
        ...over,
    };
}

function problems(l: ViewLayout, areaW: number, areaH: number): string[] {
    const out: string[] = [];
    const geoms = [...l.dims, ...l.loads];
    const texts = geoms.flatMap((g, gi) => g.texts.map((t) => ({ gi, t, name: `${t.label.name ?? ''}${t.label.value}` })));
    const allSegs = geoms.flatMap((g) => geomSegments(g));
    for (let i = 0; i < texts.length; i++) {
        const A = texts[i];
        const box: Box = A.t.box;
        if (box.x < 12 || box.y < 12 || box.x + box.w > areaW - 4 || box.y + box.h > areaH - 12) out.push(`${A.name} outside the frame`);
        for (let j = i + 1; j < texts.length; j++) {
            if (boxesOverlap(box, texts[j].t.box, 1)) out.push(`${A.name} overlaps ${texts[j].name}`);
        }
        const tight = inflate(box, 0.5);
        for (const c of l.outline.circles) if (circleCrossesBox(c.c, c.r, tight)) out.push(`${A.name} crosses circle r=${c.r.toFixed(1)}`);
        for (const s of l.outline.segs) if (segmentCrossesBox(s, tight)) out.push(`${A.name} crosses outline segment`);
        for (const s of allSegs) if (segmentCrossesBox(s, tight)) out.push(`${A.name} crosses a dimension line (${s.x1.toFixed(0)},${s.y1.toFixed(0)})-(${s.x2.toFixed(0)},${s.y2.toFixed(0)})`);
    }
    return out;
}

describe('keyway drawing layout — labels never collide', () => {
    for (const areaW of [720, 800]) {
        for (const d of DIAMETERS) {
            it(`transverse A–A, d=${d}, area ${areaW}`, () => {
                expect(problems(transverseLayout(input(d, { areaW })), areaW, 460)).toEqual([]);
            });
            it(`transverse A–A without key / forces, d=${d}, area ${areaW}`, () => {
                expect(problems(transverseLayout(input(d, { areaW, showAssembly: false, showForces: false })), areaW, 460)).toEqual([]);
            });
            for (const keyForm of ['A', 'B'] as const) {
                it(`longitudinal B–B Form ${keyForm}, d=${d}, area ${areaW}`, () => {
                    expect(problems(longitudinalLayout(input(d, { areaW, keyForm })), areaW, 460)).toEqual([]);
                });
            }
            for (const fit of FITS) {
                it(`machining views, ${fit} fit, d=${d}, area ${areaW}`, () => {
                    expect(problems(machiningLayout(input(d, { areaW, fit })), areaW, 460)).toEqual([]);
                });
            }
        }
    }

    it('long keys stay inside the frame', () => {
        for (const d of [20, 40, 100]) {
            const l = longitudinalLayout(input(d, { keyLength: d * 4, effectiveLength: d * 4 - 10 }));
            expect(problems(l, 720, 460)).toEqual([]);
        }
    });

    it('the user example (Ø40, b 12, t1 5, t2 3.3) is drawn to scale', () => {
        const l = transverseLayout(input(40));
        expect(l.hubOD).toBe(74);
        expect(l.hubODAssumed).toBe(true);
        expect((l.grooveFloorY - l.topShaftY) / l.s).toBeCloseTo(5, 6);
        expect((l.topShaftY - l.hubRoofY) / l.s).toBeCloseTo(3.3, 6);
        expect((2 * l.halfB) / l.s).toBeCloseTo(12, 6);
        const labels = l.dims.flatMap((g) => g.texts.map((t) => `${t.label.name ?? ''}|${t.label.value}|${t.label.tol ?? ''}`));
        expect(labels).toEqual(expect.arrayContaining(['b|12|N9/h9', 't_2|3.3|', 't_1|5|', 'd−t_1|35|', 'd+t_2|43.3|', '|Ø40|', '|Ø74|']));
    });

    it('workshop views carry DIN 6885-1 seat fits and depth deviations (ISO 286-2)', () => {
        const lab = (l: ViewLayout) => l.dims.flatMap((g) => g.texts.map((t) => `${t.label.value}|${t.label.tol ?? ''}|${(t.label.dev ?? []).join(' ')}`));
        expect(lab(machiningLayout(input(40, { fit: 'normal' })))).toEqual(expect.arrayContaining([
            '12|N9|0 −0.043', '12|JS9|+0.0215 −0.0215', '35||0 −0.2', '43.3||+0.2 0',
        ]));
        expect(lab(machiningLayout(input(40, { fit: 'tight' })))).toEqual(expect.arrayContaining(['12|P9|−0.018 −0.061']));
        expect(lab(machiningLayout(input(40, { fit: 'loose' })))).toEqual(expect.arrayContaining(['12|H9|+0.043 0', '12|D10|+0.12 +0.05']));
        // small keys (≤ 6 × 6): depth tolerance +0.1
        expect(lab(machiningLayout(input(20)))).toEqual(expect.arrayContaining(['16.5||0 −0.1']));
        // key plan view: b h9, h h11, L h14
        const key = lab(longitudinalLayout(input(40)));
        expect(key).toEqual(expect.arrayContaining(['12|h9|0 −0.043', '8|h11|0 −0.09', '60|h14|0 −0.74']));
    });
});
