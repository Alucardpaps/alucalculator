/**
 * Pure layout for the bearing mounting drawing: full longitudinal section of a radial bearing
 * seated on a stepped shaft and in a housing bore, drawn TO SCALE from catalogue data.
 *
 * Geometry inputs come straight from the bearing record (d, D, B, r_s min) and the abutment
 * table (da min/max, Da max, ra max). The bearing itself is shown in the ISO 8826-1 general
 * simplified representation (envelope + upright cross) — its internal design is not catalogue
 * data, so it is not drawn. Housing wall thickness and shaft lengths are schematic and carry
 * no dimension.
 *
 * Drafting: ISO 128 line types, ISO 129-1 dimensioning via components/drawing/dims.
 * No React, no DOM — unit-tested in src/tests/bearingMountingLayout.test.ts.
 */
import {
    linearDim, leader, mergeGeoms, fmt,
    type DimGeom, type Pt,
} from '@/components/drawing/dims/geometry';

export interface BearingMountingInput {
    d: number;
    D: number;
    /** Ring width (tapered: total width T). */
    B: number;
    rMin: number;
    daMin: number;
    daMax?: number;
    DaMax: number;
    raMax: number;
    shaftFit?: string;
    housingFit?: string;
}

export interface BearingMountingLayout {
    vbW: number;
    vbH: number;
    scale: number;           // drawing units per mm
    axisY: number;
    /** Closed outlines (drawing units) — upper half and mirrored lower half each. */
    shaft: string;           // section of the shaft (hatched)
    housing: string[];       // two housing wall sections (hatched)
    bearing: string[];       // two bearing envelope sections with corner chamfers r
    cross: [Pt, Pt][];       // ISO 8826-1 upright cross lines inside each envelope
    centerLine: [Pt, Pt];
    dims: DimGeom[];
    /** Drawn shoulder diameters (mm): the value the drawing is made at. */
    daDrawn: number;
    DaDrawn: number;
}

const VB_W = 640;
const VB_H = 352;
/** Baseline of the source / fit footer line; all dimension texts stay above FOOTER_Y - 12. */
export const FOOTER_Y = VB_H - 24;

export function layoutBearingMounting(inp: BearingMountingInput): BearingMountingLayout {
    const { d, D, B } = inp;
    const r = Math.max(0, inp.rMin);
    const daDrawn = inp.daMax !== undefined ? (inp.daMin + inp.daMax) / 2 : inp.daMin;
    // housing shoulder: drawn exactly at the catalogue maximum (bore of the shoulder must not exceed it)
    const DaDrawn = inp.DaMax;
    const wall = Math.max(4, 0.45 * (D - d));            // schematic housing wall (mm)
    const Dh = D + 2 * wall;                              // schematic housing OD
    const L1 = Math.max(0.9 * B, 0.35 * d, 8);            // shoulder length left of the bearing
    const L2 = Math.max(0.6 * B, 6);                      // seat length right of the bearing
    const Lh1 = Math.max(0.6 * B, 6);                     // housing shoulder length

    // drawing area: up to 420 wide, 230 high below the caption; B dimension and footer underneath
    const areaW = 420, areaH = 230;
    const scale = Math.min(areaW / (L1 + B + L2), areaH / Dh);
    const axisY = 44 + areaH / 2;
    // centre the part plus its left (d_a, D_a) and right (Ø d, Ø D) dimension columns in the view
    const left0 = Math.min(0, L1 - Lh1);
    const blockW = (L1 + B + L2 - left0) * scale + 60 + 62;
    const x0 = (VB_W - blockW) / 2 + 60 - left0 * scale;
    const X = (mm: number) => x0 + mm * scale;           // axial position from shaft left end
    const Y = (rad: number) => axisY - rad * scale;       // upper half
    const Ym = (rad: number) => axisY + rad * scale;      // lower half

    const xb = L1;           // bearing left face (mm)
    const xe = L1 + B;       // bearing right face
    const xs = L1 + B + L2;  // shaft right end

    // ── shaft: shoulder Ø daDrawn from 0..xb, seat Ø d from xb..xs, fillet ra at the shoulder corner
    const ra = Math.min(inp.raMax, (daDrawn - d) / 2 * 0.9, r);
    const shaftUpper = [
        `M ${X(0)} ${Y(daDrawn / 2)}`,
        `L ${X(xb)} ${Y(daDrawn / 2)}`,
        `L ${X(xb)} ${Y(d / 2 + ra)}`,
        `A ${ra * scale} ${ra * scale} 0 0 0 ${X(xb + ra)} ${Y(d / 2)}`,
        `L ${X(xs)} ${Y(d / 2)}`,
        `L ${X(xs)} ${Ym(d / 2)}`,
        `L ${X(xb + ra)} ${Ym(d / 2)}`,
        `A ${ra * scale} ${ra * scale} 0 0 0 ${X(xb)} ${Ym(d / 2 + ra)}`,
        `L ${X(xb)} ${Ym(daDrawn / 2)}`,
        `L ${X(0)} ${Ym(daDrawn / 2)}`,
        'Z',
    ].join(' ');

    // ── housing: bore Ø D over the bearing + right side, shoulder Ø DaDrawn left of the bearing
    const hx0 = xb - Lh1, hx1 = xs;
    const housingHalf = (yf: (v: number) => number, sweep: 0 | 1) => [
        `M ${X(hx0)} ${yf(DaDrawn / 2)}`,
        `L ${X(xb)} ${yf(DaDrawn / 2)}`,
        `L ${X(xb)} ${yf(D / 2 - ra)}`,
        `A ${ra * scale} ${ra * scale} 0 0 ${sweep} ${X(xb + ra)} ${yf(D / 2)}`,
        `L ${X(hx1)} ${yf(D / 2)}`,
        `L ${X(hx1)} ${yf(Dh / 2)}`,
        `L ${X(hx0)} ${yf(Dh / 2)}`,
        'Z',
    ].join(' ');
    const housing = [housingHalf(Y, 1), housingHalf(Ym, 0)];

    // ── bearing envelope with 45° corner chamfers of size r (r_s min, ISO 582 representation)
    const c = Math.min(r, B / 4, (D - d) / 8);
    const env = (yf: (v: number) => number) => {
        const yi = d / 2, yo = D / 2;
        return [
            `M ${X(xb + c)} ${yf(yi)}`, `L ${X(xe - c)} ${yf(yi)}`, `L ${X(xe)} ${yf(yi + c)}`,
            `L ${X(xe)} ${yf(yo - c)}`, `L ${X(xe - c)} ${yf(yo)}`, `L ${X(xb + c)} ${yf(yo)}`,
            `L ${X(xb)} ${yf(yo - c)}`, `L ${X(xb)} ${yf(yi + c)}`, 'Z',
        ].join(' ');
    };
    const bearing = [env(Y), env(Ym)];
    const crossOf = (yf: (v: number) => number): [Pt, Pt][] => {
        const xm = X((xb + xe) / 2), ym = yf((d + D) / 4);
        const h = Math.min(B, (D - d) / 2) * scale * 0.32;
        return [[{ x: xm - h, y: ym }, { x: xm + h, y: ym }], [{ x: xm, y: ym - h }, { x: xm, y: ym + h }]];
    };
    const cross = [...crossOf(Y), ...crossOf(Ym)];

    // ── dimensions (ISO 129-1)
    const dims: DimGeom[] = [];
    const right1 = X(hx1) + 24, right2 = right1 + 22;
    dims.push(linearDim({
        axis: 'v', a: { x: X(xs), y: Y(d / 2) }, b: { x: X(xs), y: Ym(d / 2) }, at: right1,
        label: { value: `Ø${fmt(d)}`, tol: inp.shaftFit },
    }));
    dims.push(linearDim({
        axis: 'v', a: { x: X(hx1), y: Y(D / 2) }, b: { x: X(hx1), y: Ym(D / 2) }, at: right2,
        label: { value: `Ø${fmt(D)}`, tol: inp.housingFit },
    }));
    const left1 = X(Math.min(0, hx0)) - 22, left2 = left1 - 22;
    dims.push(linearDim({
        axis: 'v', a: { x: X(0), y: Y(daDrawn / 2) }, b: { x: X(0), y: Ym(daDrawn / 2) }, at: left2,
        label: { name: 'd_a', value: inp.daMax !== undefined && inp.daMax !== inp.daMin ? `Ø${fmt(inp.daMin)}…${fmt(inp.daMax)}` : `Ø≥${fmt(inp.daMin)}` },
    }));
    dims.push(linearDim({
        axis: 'v', a: { x: X(hx0), y: Y(DaDrawn / 2) }, b: { x: X(hx0), y: Ym(DaDrawn / 2) }, at: left1,
        label: { name: 'D_a', value: `Ø≤${fmt(inp.DaMax)}` },
    }));
    dims.push(linearDim({
        axis: 'h', a: { x: X(xb), y: Ym(Dh / 2) }, b: { x: X(xe), y: Ym(Dh / 2) }, at: Ym(Dh / 2) + 22,
        label: { name: 'B', value: fmt(B) }, side: 1,
    }));
    // fillet r_a (catalogue: max shaft AND housing fillet) — shown at the housing shoulder, bearing chamfer r
    dims.push(leader({
        from: { x: X(xb + ra * 0.3), y: Y(D / 2 - ra * 0.3) }, knee: { x: X(hx0) - 10, y: Y(Dh / 2) + 12 },
        label: { name: 'r_a', value: `≤${fmt(inp.raMax)}` }, dir: -1,
    }));
    dims.push(leader({
        from: { x: X(xe - c / 2), y: Y(D / 2 - c / 2) }, knee: { x: X(xe) + 26, y: Y(Dh / 2) - 12 },
        label: { name: 'r', value: `${fmt(r)} min` }, dir: 1,
    }));

    return {
        vbW: VB_W,
        vbH: VB_H,
        scale,
        axisY,
        shaft: shaftUpper,
        housing,
        bearing,
        cross,
        centerLine: [{ x: X(Math.min(0, hx0)) - 10, y: axisY }, { x: X(Math.max(xs, hx1)) + 10, y: axisY }],
        dims: dims.map(g => mergeGeoms('dim', g)),
        daDrawn,
        DaDrawn,
    };
}
