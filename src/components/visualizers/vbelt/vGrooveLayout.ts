/**
 * Pure layout of the V-belt pulley groove section (ISO 4183:1995 Figure 1).
 * The rim is drawn to scale from `vGrooveGeometry` (src/engines/belts/vGroove.ts);
 * dimensions come from the shared ISO 129-1 kit in `src/components/drawing/dims`.
 * No React here: `vGrooveLayout.test.ts` checks positions and label overlaps.
 *
 * Tier: groove sizes Normative (ISO 4183 Tables 2–4); drafting layout itself Heuristic.
 */

import {
    fmt, leader, linearDim, placeText, DIM_STYLE,
    type DimGeom, type PlacedText, type Pt,
} from '@/components/drawing/dims/geometry';
import { vGrooveCentres, vGrooveRimContour, type VGrooveGeometry } from '@/engines/belts/vGroove';

export interface VGrooveLayoutInput {
    g: VGrooveGeometry;
    /** Grooves drawn (the rest of the rim is broken off). Default min(n, 2). */
    shown?: number;
    areaW: number;
    areaH: number;
}

export interface VGrooveLayout {
    s: number;
    /** Closed section polygon (rim with grooves, broken at the bottom) in viewBox units. */
    section: Pt[];
    /** Break line at the bottom of the shown rim (zig-zag polyline). */
    breakLine: Pt[];
    datumY: number;
    /** Groove centre lines (x) and their vertical extent. */
    centreXs: number[];
    centreY0: number;
    centreY1: number;
    dims: DimGeom[];
    /** Angle arc for α (SVG path) + its label. */
    alphaArc: string;
    alphaText: PlacedText;
    alphaExt: { x1: number; y1: number; x2: number; y2: number }[];
    x0: number;
    x1: number;
    yTop: number;
    yBottom: number;
}

export function vGrooveLayout(input: VGrooveLayoutInput): VGrooveLayout {
    const full = input.g;
    const shown = Math.max(1, Math.min(full.grooves, input.shown ?? Math.min(full.grooves, 2)));
    // Draw a rim with `shown` grooves: same f, e, profile.
    const g: VGrooveGeometry = { ...full, grooves: shown, faceWidth: (shown - 1) * full.e + 2 * full.f };
    const re = g.de / 2;
    const rimT = Math.max(4, 0.45 * g.h);
    const rBottom = g.dr / 2 - rimT;
    const radialSpan = re - rBottom;

    const padL = 150, padR = 120, padT = 96, padB = 46;
    const s = Math.min((input.areaW - padL - padR) / g.faceWidth, (input.areaH - padT - padB) / radialSpan, 40);
    const drawnW = g.faceWidth * s;
    const x0 = padL + (input.areaW - padL - padR - drawnW) / 2;
    const yTop = padT;
    const X = (z: number) => x0 + (z + g.faceWidth / 2) * s;
    const Y = (r: number) => yTop + (re - r) * s;
    const x1 = X(g.faceWidth / 2);
    const yBottom = Y(rBottom);

    const rim = vGrooveRimContour(g).map((p) => ({ x: X(p.z), y: Y(p.r) }));
    const section: Pt[] = [...rim, { x: x1, y: yBottom }, { x: x0, y: yBottom }];
    // Break line (thin zig-zag) along the bottom edge.
    const zig = 7;
    const breakLine: Pt[] = [];
    for (let i = 0; i <= zig; i++) breakLine.push({ x: x0 + ((x1 - x0) * i) / zig, y: yBottom + (i % 2 === 0 ? 0 : 3) });

    const centres = vGrooveCentres(g).map(X);
    const datumY = Y(g.dd / 2);
    const tanHalf = Math.tan((g.alpha * Math.PI) / 360);
    const dims: DimGeom[] = [];
    const S = DIM_STYLE;

    // ── wd on the datum line inside groove 1 (text below the line, inside the groove) ──
    const c1 = centres[0];
    const wdHalf = (g.wd / 2) * s;
    dims.push(linearDim({
        axis: 'h', a: { x: c1 - wdHalf, y: datumY }, b: { x: c1 + wdHalf, y: datumY }, at: datumY,
        label: { name: 'w_d', value: fmt(g.wd, 2) }, side: 1, ext: [false, false], halo: true,
    }));
    // ── above the rim: α arc, then the f / e chain ──
    // Flanks of groove 1 meet at the apex below the bottom; the arc radius is the rim-edge
    // distance along the flank + 16 units, so the arc clears the rim.
    const apexY = datumY + (wdHalf / tanHalf);
    const rArc = (apexY - yTop) / Math.cos((g.alpha * Math.PI) / 360) + 16;
    const yArcTop = apexY - rArc;
    const yChain = yArcTop - 34;
    dims.push(linearDim({
        axis: 'h', a: { x: x0, y: yTop }, b: { x: c1, y: yTop - 4 }, at: yChain,
        label: { name: 'f', value: `${fmt(g.f, 2)} min` }, outside: 'start',
    }));
    if (centres.length > 1) {
        dims.push(linearDim({
            axis: 'h', a: { x: centres[0], y: yTop - 4 }, b: { x: centres[1], y: yTop - 4 }, at: yChain,
            label: { name: 'e', value: `${fmt(g.e, 2)} ±${fmt(g.eTol, 2)}` },
        }));
    }

    // ── right of the last groove: b (rim edge above datum) and h (depth below datum) ──
    const cl = centres[centres.length - 1];
    const botR = cl + (g.bb / 2) * s;
    const xB = x1 + S.firstOffset;
    dims.push(linearDim({
        axis: 'v', a: { x: x1, y: yTop }, b: { x: x1, y: datumY }, at: xB,
        label: { name: 'b', value: `${fmt(g.b, 2)} min` }, text: 'beside', side: 1,
    }));
    dims.push(linearDim({
        axis: 'v', a: { x: x1, y: datumY }, b: { x: botR, y: Y(g.dr / 2) }, at: xB,
        label: { name: 'h', value: `${fmt(g.h, 2)} min` }, text: 'beside', side: 1, ext: [false, true],
    }));

    // ── left: diameters as leaders on the datum line and the rim ──
    dims.push(leader({
        from: { x: x0 + 2, y: datumY }, knee: { x: x0 - 26, y: datumY + 18 }, dir: -1, end: 'dot',
        label: { name: 'd_d', value: `Ø${fmt(g.dd, 1)} ±${fmt(g.ddTolerance, 2)}` }, halo: true,
    }));
    dims.push(leader({
        from: { x: x0, y: yTop }, knee: { x: x0 - 26, y: yTop - 14 }, dir: -1, end: 'arrow',
        label: { name: 'd_e', value: `Ø${fmt(g.de, 2)}` }, halo: true,
    }));

    // ── groove angle α between the flanks of groove 1, arc above the rim ──
    const a0 = -90 - g.alpha / 2, a1 = -90 + g.alpha / 2;
    const P = (deg: number) => ({ x: c1 + rArc * Math.cos((deg * Math.PI) / 180), y: apexY + rArc * Math.sin((deg * Math.PI) / 180) });
    const p0 = P(a0), p1 = P(a1);
    const alphaArc = `M ${p0.x.toFixed(2)} ${p0.y.toFixed(2)} A ${rArc.toFixed(2)} ${rArc.toFixed(2)} 0 0 1 ${p1.x.toFixed(2)} ${p1.y.toFixed(2)}`;
    const alphaText = placeText({ name: 'α', value: `${g.alpha}° ±${fmt(g.alphaTol, 1)}°` }, c1, yArcTop - 9, 0, true);
    // Flank extension lines from the rim edges up to the arc.
    const eL = { x: c1 - (g.b1 / 2) * s, y: yTop }, eR = { x: c1 + (g.b1 / 2) * s, y: yTop };
    const alphaExt = [
        { x1: eL.x, y1: eL.y - S.gap, x2: p0.x, y2: p0.y },
        { x1: eR.x, y1: eR.y - S.gap, x2: p1.x, y2: p1.y },
    ];

    return {
        s, section, breakLine, datumY, centreXs: centres, centreY0: yTop - 8, centreY1: yBottom + 6,
        dims, alphaArc, alphaText, alphaExt, x0, x1, yTop, yBottom,
    };
}
