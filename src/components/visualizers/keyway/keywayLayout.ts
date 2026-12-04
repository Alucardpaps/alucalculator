/**
 * Pure layout of the keyway drawings (DIN 6885-1 parallel key connection).
 * Geometry is drawn to scale; dimensions come from the shared kit in
 * `src/components/drawing/dims` so they follow ISO 129-1 placement rules.
 * No React here: `keywayLayout.test.ts` checks the label boxes for overlaps.
 *
 * Tier: Heuristic (drafting layout). Key/keyseat sizes come from the caller
 * (DIN 6885-1 table in `src/lib/calculations/keywayConnection.ts`); fits and limit
 * deviations from `src/lib/calculations/keywayTolerances.ts` (DIN 6885-1 / ISO 286-2).
 */

import {
    chainDim, diameterDim, fmt, forceArrow, labelHeight, labelWidth, linearDim, radiusDim, torqueArc,
    DIM_STYLE, type Box, type DimGeom, type Pt, type Seg,
} from '@/components/drawing/dims/geometry';
import { deviationPair, keywayTolerances, type KeywayFit, type ToleranceZone } from '@/lib/calculations/keywayTolerances';

export interface KeywayLayoutInput {
    d: number;
    b: number;
    h: number;
    t1: number;
    t2: number;
    keyLength: number;
    effectiveLength: number;
    keyForm: 'A' | 'B';
    /** Hub outer diameter (mm). When omitted ≈ 1.85·d is drawn and dimensioned as auxiliary. */
    hubOD?: number;
    /** DIN 6885-1 width fit: tight P9/P9, normal N9/JS9, loose H9/D10. */
    fit: KeywayFit;
    torque: number;
    tangentialForce: number;
    keyCount: 1 | 2;
    doubleKeyAngle: 120 | 180;
    showForces: boolean;
    showAssembly: boolean;
    /** Drawing area width in viewBox units (the legend card, when shown, sits to the right of it). */
    areaW: number;
    areaH: number;
}

/** Part outline primitives the labels must stay clear of. */
export interface Outline {
    circles: { c: Pt; r: number }[];
    segs: Seg[];
}

export interface ViewLayout {
    dims: DimGeom[];
    loads: DimGeom[];
    outline: Outline;
    captions: { x: number; y: number; key: string }[];
}

export interface TransverseLayout extends ViewLayout {
    cx: number; cy: number; s: number;
    rShaft: number; rHub: number; halfB: number;
    topShaftY: number; grooveFloorY: number; hubRoofY: number; keyTopY: number; sideIntersectY: number;
    hubOD: number; hubODAssumed: boolean;
}

/** Keyseat / key tolerances for the layout input. */
export function layoutTolerances(p: KeywayLayoutInput) {
    return keywayTolerances({ d: p.d, b: p.b, h: p.h, t1: p.t1, t2: p.t2, keyLength: p.keyLength, fit: p.fit });
}

/** Label parts for a toleranced size: ISO class + stacked limit deviations. */
const tolOf = (z: ToleranceZone) => ({ tol: z.code, dev: deviationPair(z) });

export function hubDiameter(input: Pick<KeywayLayoutInput, 'd' | 'hubOD'>): { Dh: number; assumed: boolean } {
    if (input.hubOD && input.hubOD > input.d) return { Dh: input.hubOD, assumed: false };
    return { Dh: Math.round(input.d * 1.85), assumed: true };
}

export function forceLabel(N: number): string {
    return Math.abs(N) >= 1000 ? `${fmt(N / 1000, 2)} kN` : `${fmt(N, 0)} N`;
}

/** Highest half-width of a circle over a y-range (for placing dimensions just outside it). */
function halfWidthOver(r: number, cy: number, y0: number, y1: number): number {
    if ((y0 - cy) * (y1 - cy) <= 0) return r;
    const dy = Math.min(Math.abs(y0 - cy), Math.abs(y1 - cy));
    return Math.sqrt(Math.max(0, r * r - dy * dy));
}

// ═══════════════════════════════════════════════════════════════════════════
// VIEW 1 — transverse section A–A (assembly)
// ═══════════════════════════════════════════════════════════════════════════

export function transverseLayout(p: KeywayLayoutInput): TransverseLayout {
    const { Dh, assumed } = hubDiameter(p);
    const rHub = 166;
    const s = rHub / (Dh / 2);
    const rShaft = (p.d / 2) * s;
    const cx = Math.round(p.areaW / 2);
    const cy = 216;
    const halfB = (p.b * s) / 2;
    const topShaftY = cy - rShaft;
    const grooveFloorY = topShaftY + p.t1 * s;
    const hubRoofY = topShaftY - p.t2 * s;
    const keyTopY = grooveFloorY - p.h * s;
    const sideIntersectY = cy - Math.sqrt(Math.max(0, rShaft * rShaft - halfB * halfB));
    const bottom = cy + rShaft;

    const dims: DimGeom[] = [];
    const loads: DimGeom[] = [];
    const tz = layoutTolerances(p);

    // b — key width with the fit (ISO 286 fit notation: keyway / key)
    const bRefY = p.showAssembly ? keyTopY : hubRoofY;
    dims.push(linearDim({
        axis: 'h', a: { x: cx - halfB, y: bRefY }, b: { x: cx + halfB, y: bRefY },
        at: cy - rHub - 16,
        label: p.showAssembly
            ? { name: 'b', value: fmt(p.b), tol: `${tz.shaftSeatWidth.code}/${tz.keyWidth.code}` }
            : { name: 'b', value: fmt(p.b), tol: tz.hubSeatWidth.code },
    }));

    // t2 | t1 — chain dimension left of the hub, from hub keyway roof, shaft top line, shaft seat floor
    const chainHalfW = halfWidthOver(rHub, cy, hubRoofY, grooveFloorY);
    const chainX = cx - chainHalfW - DIM_STYLE.firstOffset;
    dims.push(chainDim({
        axis: 'v',
        pts: [{ x: cx - halfB, y: hubRoofY }, { x: cx - halfB, y: topShaftY }, { x: cx - halfB, y: grooveFloorY }],
        at: chainX,
        labels: [{ name: 't_2', value: fmt(p.t2) }, { name: 't_1', value: fmt(p.t1) }],
        side: -1,
    }));

    // inspection dimensions d−t1 and d+t2 on the right, stacked outside the hub
    const showInspection = !(p.keyCount === 2 && p.doubleKeyAngle === 180);
    if (showInspection) {
        const x1 = cx + rHub + DIM_STYLE.firstOffset;
        const x2 = x1 + DIM_STYLE.stackStep;
        dims.push(linearDim({
            axis: 'v', a: { x: cx + halfB, y: grooveFloorY }, b: { x: cx, y: bottom }, at: x1,
            label: { name: 'd−t_1', value: fmt(p.d - p.t1) },
        }));
        dims.push(linearDim({
            axis: 'v', a: { x: cx + halfB, y: hubRoofY }, b: { x: cx, y: bottom }, at: x2,
            label: { name: 'd+t_2', value: fmt(p.d + p.t2) }, ext: [true, true],
        }));
    }

    // shaft Ø — through the centre, leader to the lower left outside the hub
    dims.push(diameterDim({
        c: { x: cx, y: cy }, r: rShaft, angle: 120, clearR: rHub, leaderLen: 10,
        label: { value: `Ø${fmt(p.d)}` },
    }));

    // hub OD — below the hub, tangent extension lines
    dims.push(linearDim({
        axis: 'h', a: { x: cx - rHub, y: cy }, b: { x: cx + rHub, y: cy }, at: cy + rHub + 16,
        label: { value: `Ø${fmt(Dh)}`, aux: assumed },
    }));

    // loads: F_t on the hub-side key flank, T as an arc in the shaft
    if (p.showForces) {
        const yF = (hubRoofY + grooveFloorY) / 2;
        loads.push(forceArrow({
            tip: { x: cx + halfB + 2, y: yF }, dir: { x: -1, y: 0 }, len: 30,
            label: { name: 'F_t', value: forceLabel(p.tangentialForce) }, halo: true,
        }));
        const rT = rShaft * 0.42;
        const tail = { x: cx + rT * Math.cos(85 * Math.PI / 180), y: cy + rT * Math.sin(85 * Math.PI / 180) };
        const tl = { name: 'T', value: `${fmt(p.torque, 1)} N·m` };
        loads.push(torqueArc({
            c: { x: cx, y: cy }, r: rT, a0: 85, a1: 5,
            label: tl, labelAt: { x: tail.x + labelWidth(tl) / 2 - 6, y: tail.y + 4 + labelHeight(tl) / 2 }, halo: true,
        }));
    }

    // outline primitives
    const segs: Seg[] = [
        { x1: cx - halfB, y1: sideIntersectY, x2: cx - halfB, y2: hubRoofY },
        { x1: cx + halfB, y1: sideIntersectY, x2: cx + halfB, y2: hubRoofY },
        { x1: cx - halfB, y1: hubRoofY, x2: cx + halfB, y2: hubRoofY },
        { x1: cx - halfB, y1: grooveFloorY, x2: cx + halfB, y2: grooveFloorY },
    ];
    if (p.showAssembly) {
        segs.push(
            { x1: cx - halfB, y1: keyTopY, x2: cx + halfB, y2: keyTopY },
            { x1: cx - halfB, y1: keyTopY, x2: cx - halfB, y2: grooveFloorY },
            { x1: cx + halfB, y1: keyTopY, x2: cx + halfB, y2: grooveFloorY },
        );
    }

    return {
        cx, cy, s, rShaft, rHub, halfB, topShaftY, grooveFloorY, hubRoofY, keyTopY, sideIntersectY,
        hubOD: Dh, hubODAssumed: assumed,
        dims, loads,
        outline: { circles: [{ c: { x: cx, y: cy }, r: rShaft }, { c: { x: cx, y: cy }, r: rHub }], segs },
        captions: [{ x: cx, y: cy + rHub + 44, key: 'A–A' }],
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// VIEW 2 — longitudinal section B–B + plan view of the key (Form A / B)
// ═══════════════════════════════════════════════════════════════════════════

export interface LongitudinalLayout extends ViewLayout {
    s: number;
    cy: number;
    shaftX0: number; shaftX1: number; rShaft: number;
    hubX0: number; hubX1: number; rHub: number;
    keyX0: number; keyX1: number; keyTopY: number; keyBotY: number; seatFloorY: number; hubRoofY: number;
    plan: { x0: number; x1: number; y0: number; y1: number; r: number };
    hubOD: number; hubODAssumed: boolean;
}

export function longitudinalLayout(p: KeywayLayoutInput): LongitudinalLayout {
    const { Dh, assumed } = hubDiameter(p);
    const L = p.keyLength;
    const hubLen = L + Math.max(6, Math.round(p.d * 0.2));
    const shaftLen = hubLen + p.d * 0.9;
    const top = 44;
    const gapPlan = 46;
    const below = 52;
    const sV = (p.areaH - top - gapPlan - below - 10) / (Dh + p.b);
    const tz = layoutTolerances(p);
    const hLabel = { name: 'h', value: fmt(p.h), ...tolOf(tz.keyHeight) };
    const hubDimGap = Math.max(44, labelWidth(hLabel) + 16); // h text sits between the h and hub Ø lines
    const extraR = hubDimGap - 44;
    const sH = (p.areaW - 170 - extraR) / shaftLen;
    const s = Math.min(sV, sH);
    const rShaft = (p.d / 2) * s;
    const rHub = (Dh / 2) * s;
    const shaftX0 = Math.round((p.areaW - shaftLen * Math.min(sV, sH) - 110 - extraR) / 2 + 40);
    const cy = top + rHub;
    const shaftX1 = shaftX0 + shaftLen * s;
    const hubX1 = shaftX1, hubX0 = hubX1 - hubLen * s;
    const cx = (hubX0 + hubX1) / 2;

    const keyX0 = cx - (L / 2) * s, keyX1 = cx + (L / 2) * s;
    const seatFloorY = cy - rShaft + p.t1 * s;
    const hubRoofY = cy - rShaft - p.t2 * s;
    const keyBotY = seatFloorY;
    const keyTopY = seatFloorY - p.h * s;

    const dims: DimGeom[] = [];
    // Ø d — left of the shaft, extension lines continue the shaft outline
    dims.push(linearDim({
        axis: 'v', a: { x: shaftX0, y: cy - rShaft }, b: { x: shaftX0, y: cy + rShaft }, at: shaftX0 - 18,
        label: { value: `Ø${fmt(p.d)}` },
    }));
    // h (key) then hub Ø — right of the hub
    const xR1 = hubX1 + DIM_STYLE.firstOffset;
    dims.push(linearDim({
        axis: 'v', a: { x: keyX1, y: keyTopY }, b: { x: keyX1, y: keyBotY }, at: xR1,
        label: hLabel, text: 'beside', side: 1, halo: false,
    }));
    // hub Ø clears the h text written beside its dimension line
    dims.push(linearDim({
        axis: 'v', a: { x: hubX1, y: cy - rHub }, b: { x: hubX1, y: cy + rHub }, at: xR1 + hubDimGap,
        label: { value: `Ø${fmt(Dh)}`, aux: assumed },
    }));

    // plan view of the key, projected below the section
    const planY0 = cy + rHub + gapPlan;
    const bPx = p.b * s;
    const planY1 = planY0 + bPx;
    const r = p.keyForm === 'A' ? bPx / 2 : Math.min(2, bPx * 0.08);
    // L overall
    dims.push(linearDim({
        axis: 'h', a: { x: keyX0, y: planY1 }, b: { x: keyX1, y: planY1 }, at: planY1 + 18,
        label: tz.keyLength ? { name: 'L', value: fmt(L), ...tolOf(tz.keyLength) } : { name: 'L', value: fmt(L) },
    }));
    // l_e (Form A: between the end-radius centres)
    if (p.keyForm === 'A') {
        dims.push(linearDim({
            axis: 'h', a: { x: keyX0 + r, y: planY0 }, b: { x: keyX1 - r, y: planY0 }, at: planY0 - 14,
            label: { name: 'l_e', value: fmt(p.effectiveLength) },
        }));
        dims.push(radiusDim({
            c: { x: keyX1 - r, y: planY0 + r }, r, angle: -35, leaderLen: 12,
            label: { value: `R${fmt(p.b / 2)}` },
        }));
    }
    // b on the left end of the plan view
    dims.push(linearDim({
        axis: 'v', a: { x: keyX0 + r, y: planY0 }, b: { x: keyX0 + r, y: planY1 }, at: keyX0 - 16,
        label: { name: 'b', value: fmt(p.b), ...tolOf(tz.keyWidth) }, text: 'beside', side: -1,
    }));

    const segs: Seg[] = [
        // shaft outline
        { x1: shaftX0, y1: cy - rShaft, x2: shaftX1, y2: cy - rShaft },
        { x1: shaftX0, y1: cy + rShaft, x2: shaftX1, y2: cy + rShaft },
        { x1: shaftX0, y1: cy - rShaft, x2: shaftX0, y2: cy + rShaft },
        { x1: shaftX1, y1: cy - rShaft, x2: shaftX1, y2: cy + rShaft },
        // hub outline
        { x1: hubX0, y1: cy - rHub, x2: hubX1, y2: cy - rHub },
        { x1: hubX0, y1: cy + rHub, x2: hubX1, y2: cy + rHub },
        { x1: hubX0, y1: cy - rHub, x2: hubX0, y2: cy + rHub },
        { x1: hubX1, y1: cy - rHub, x2: hubX1, y2: cy + rHub },
        // key (section) and plan view outline
        { x1: keyX0, y1: keyTopY, x2: keyX1, y2: keyTopY },
        { x1: keyX0, y1: planY0, x2: keyX1, y2: planY0 },
        { x1: keyX0, y1: planY1, x2: keyX1, y2: planY1 },
        { x1: keyX0, y1: planY0, x2: keyX0, y2: planY1 },
        { x1: keyX1, y1: planY0, x2: keyX1, y2: planY1 },
    ];

    return {
        s, cy, shaftX0, shaftX1, rShaft, hubX0, hubX1, rHub, keyX0, keyX1, keyTopY, keyBotY, seatFloorY, hubRoofY,
        plan: { x0: keyX0, x1: keyX1, y0: planY0, y1: planY1, r },
        hubOD: Dh, hubODAssumed: assumed,
        dims, loads: [],
        outline: { circles: [], segs },
        captions: [
            { x: shaftX0 + 14, y: top - 18, key: 'B–B' },
            { x: cx, y: planY1 + 50, key: 'KEY' },
        ],
    };
}

// ═══════════════════════════════════════════════════════════════════════════
// VIEW 3 — workshop part drawings: shaft keyseat and hub keyway
// ═══════════════════════════════════════════════════════════════════════════

export interface MachiningLayout extends ViewLayout {
    s: number;
    cy: number;
    shaft: { cx: number; r: number; halfB: number; floorY: number; sideY: number };
    hub: { cx: number; r: number; rBore: number; halfB: number; roofY: number; sideY: number };
    hubOD: number; hubODAssumed: boolean;
}

export function machiningLayout(p: KeywayLayoutInput): MachiningLayout {
    const { Dh, assumed } = hubDiameter(p);
    const rHub = 128;
    const s = rHub / (Dh / 2);
    const rS = (p.d / 2) * s;
    const halfB = (p.b * s) / 2;
    const cy = 200;
    const cx1 = Math.round(p.areaW * 0.27);
    const cx2 = Math.round(p.areaW * 0.7);
    const sideYc = cy - Math.sqrt(Math.max(0, rS * rS - halfB * halfB));
    const sideY = (_cx: number) => sideYc;
    const floorY = cy - rS + p.t1 * s;
    const roofY = cy - rS - p.t2 * s;
    const tz = layoutTolerances(p);

    const dims: DimGeom[] = [];
    // ── shaft keyseat ──
    dims.push(linearDim({
        axis: 'h', a: { x: cx1 - halfB, y: sideY(cx1) }, b: { x: cx1 + halfB, y: sideY(cx1) }, at: cy - rS - 16,
        label: { value: fmt(p.b), ...tolOf(tz.shaftSeatWidth) },
    }));
    dims.push(linearDim({
        axis: 'v', a: { x: cx1 + halfB, y: floorY }, b: { x: cx1, y: cy + rS }, at: cx1 + rS + DIM_STYLE.firstOffset,
        label: { value: fmt(tz.dMinusT1.nominal), dev: deviationPair(tz.dMinusT1) },
    }));
    dims.push(diameterDim({
        c: { x: cx1, y: cy }, r: rS, angle: 125, leaderLen: 14,
        label: { value: `Ø${fmt(p.d)}` },
    }));
    // ── hub keyway ──
    dims.push(linearDim({
        axis: 'h', a: { x: cx2 - halfB, y: roofY }, b: { x: cx2 + halfB, y: roofY }, at: cy - rHub - 16,
        label: { value: fmt(p.b), ...tolOf(tz.hubSeatWidth) },
    }));
    dims.push(linearDim({
        axis: 'v', a: { x: cx2 + halfB, y: roofY }, b: { x: cx2, y: cy + rS }, at: cx2 + rHub + DIM_STYLE.firstOffset,
        label: { value: fmt(tz.dPlusT2.nominal), dev: deviationPair(tz.dPlusT2) },
    }));
    dims.push(diameterDim({
        c: { x: cx2, y: cy }, r: rS, angle: 125, clearR: rHub, leaderLen: 10,
        label: { value: `Ø${fmt(p.d)}` },
    }));
    dims.push(linearDim({
        axis: 'h', a: { x: cx2 - rHub, y: cy }, b: { x: cx2 + rHub, y: cy }, at: cy + rHub + 16,
        label: { value: `Ø${fmt(Dh)}`, aux: assumed },
    }));

    const segs: Seg[] = [
        { x1: cx1 - halfB, y1: sideY(cx1), x2: cx1 - halfB, y2: floorY },
        { x1: cx1 + halfB, y1: sideY(cx1), x2: cx1 + halfB, y2: floorY },
        { x1: cx1 - halfB, y1: floorY, x2: cx1 + halfB, y2: floorY },
        { x1: cx2 - halfB, y1: sideY(cx2), x2: cx2 - halfB, y2: roofY },
        { x1: cx2 + halfB, y1: sideY(cx2), x2: cx2 + halfB, y2: roofY },
        { x1: cx2 - halfB, y1: roofY, x2: cx2 + halfB, y2: roofY },
    ];

    return {
        s, cy,
        shaft: { cx: cx1, r: rS, halfB, floorY, sideY: sideY(cx1) },
        hub: { cx: cx2, r: rHub, rBore: rS, halfB, roofY, sideY: sideY(cx2) },
        hubOD: Dh, hubODAssumed: assumed,
        dims, loads: [],
        outline: {
            circles: [{ c: { x: cx1, y: cy }, r: rS }, { c: { x: cx2, y: cy }, r: rS }, { c: { x: cx2, y: cy }, r: rHub }],
            segs,
        },
        captions: [
            { x: cx1, y: cy + rHub + 44, key: 'SHAFT' },
            { x: cx2, y: cy + rHub + 44, key: 'HUB' },
        ],
    };
}

/** All text boxes of a layout (for tests and debugging). */
export function layoutTextBoxes(l: ViewLayout): { box: Box; text: string }[] {
    return [...l.dims, ...l.loads].flatMap((g) => g.texts.map((t) => ({ box: t.box, text: `${t.label.name ?? ''} ${t.label.value}` })));
}
