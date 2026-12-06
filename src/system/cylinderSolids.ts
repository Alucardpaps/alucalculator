/**
 * Single-body solids for the hydraulic / pneumatic cylinder 3D export.
 *
 * - Piston rod: one revolved shaft built by the ShaftDesign pipeline (buildMonolithicShaftSolid, the same
 *   generator behind /shafts → 3D): piston journal with the piston thread, shoulder, rod Ø f7 over the
 *   stroke, optional male rod-end thread KK, lead-in chamfers, then the wrench flats cut by CSG.
 * - Piston: one revolved ring (bore = journal Ø) carrying its seal / guide grooves and the rear cushion spear.
 *
 * Geometry units follow the design studio: centimetres (mm / 10). Revolved bodies lie along local +X;
 * the exporter turns them onto the cylinder axis (world Z) with a Y −90° rotation.
 *
 * Tier: Heuristic layout (journal Ø, thread length, flat length) — the rod Ø, f7 fit, stroke, KK thread and
 * piston grooves come from the sizing engine and the housing tables.
 */
import * as THREE from 'three';
import { ADDITION, Brush, Evaluator, SUBTRACTION } from 'three-bvh-csg';
import { buildMonolithicShaftSolid, revolveProfileAroundX } from '@/modules/mechanical/ShaftDesign/transferTo3D';
import type { ShaftSegment } from '@/modules/mechanical/ShaftDesign/engine';

/** Piston journal Ø on the rod: one shoulder step of max(2, 0.1·d) mm per side (Heuristic). */
export function rodJournalDia(rodD: number): number {
    return Math.max(8, rodD - 2 * Math.max(2, Math.round(0.1 * rodD)));
}

/** ISO 261 coarse / fine pitch for the piston thread on the journal (fine series above M24). */
function threadPitch(d: number): number {
    if (d <= 10) return 1.25;
    if (d <= 16) return 1.5;
    if (d <= 24) return 1.5;
    if (d <= 64) return 2;
    return 3;
}

export interface RodSolidInput {
    readonly rodD: number;
    /** Rod length from the piston front face to the rod tip, mm. */
    readonly rodLen: number;
    /** Journal length through the piston (and rear cushion spear), mm. */
    readonly journalLen: number;
    /** Length of the piston thread at the rear end of the journal, mm. */
    readonly pistonThreadLen: number;
    /** Male rod-end thread KK (null for eye / clevis / flange rod ends). */
    readonly maleThread: { readonly dia: number; readonly len: number; readonly designation: string } | null;
    /** Wrench flats SW across flats, length and start from the rod tip, mm. */
    readonly flats: { readonly sw: number; readonly len: number; readonly fromTip: number } | null;
}

export function rodShaftSegments(input: RodSolidInput): ShaftSegment[] {
    const dj = rodJournalDia(input.rodD);
    const pJ = threadPitch(dj);
    const segs: ShaftSegment[] = [
        {
            id: 'journal', segmentIndex: 0, length: input.journalLen, diameter: dj, shoulderFilletRadius: 0.8,
            shoulderTransition: 'radius', chamferLeft: 1, toleranceGrade: 'h7',
            features: input.pistonThreadLen > 0 ? [{ type: 'thread', id: 'piston-thread', standard: 'ISO 965 Metric', designation: `M${dj}x${pJ}`, pitch: pJ, length: input.pistonThreadLen, offsetFromStart: 0 }] : [],
        },
        {
            id: 'rod', segmentIndex: 1, length: input.rodLen, diameter: input.rodD, shoulderFilletRadius: 1,
            shoulderTransition: 'radius', chamferRight: input.maleThread ? 1 : 1.5, chamferAngle: 15, toleranceGrade: 'f7', features: [],
        },
    ];
    if (input.maleThread) {
        segs.push({
            id: 'kk', segmentIndex: 2, length: input.maleThread.len, diameter: input.maleThread.dia, shoulderFilletRadius: 0.6,
            shoulderTransition: 'radius', chamferRight: 1, toleranceGrade: '6g',
            features: [{ type: 'thread', id: 'kk-thread', standard: 'ISO 965 Metric', designation: input.maleThread.designation, pitch: 2, length: input.maleThread.len, offsetFromStart: 0 }],
        });
    }
    return segs;
}

/** One watertight rod body along local X, centred on its length (cm). */
export function buildRodSolid(input: RodSolidInput): { geometry: THREE.BufferGeometry; totalLen: number; segments: ShaftSegment[] } {
    const segments = rodShaftSegments(input);
    let g = buildMonolithicShaftSolid(segments);
    const totalLen = segments.reduce((a, s) => a + s.length, 0);
    if (input.flats && input.flats.sw < input.rodD) {
        // flats on ±Y: x position measured from the rod tip end (local +X end)
        const xEnd = totalLen / 2 - (input.maleThread?.len ?? 0) - input.flats.fromTip; // mm
        const xMid = (xEnd - input.flats.len / 2) / 10;
        const depth = (input.rodD - input.flats.sw) / 2 + 2; // mm, cut box thickness
        const evaluator = new Evaluator();
        evaluator.useGroups = false;
        let brush = new Brush(g);
        brush.updateMatrixWorld();
        for (const sign of [1, -1]) {
            const cutter = new Brush(new THREE.BoxGeometry(input.flats.len / 10, depth / 10, (input.rodD + 4) / 10));
            cutter.position.set(xMid, sign * (input.flats.sw / 2 + depth / 2) / 10, 0);
            cutter.updateMatrixWorld();
            brush = evaluator.evaluate(brush, cutter, SUBTRACTION);
        }
        g = brush.geometry;
        g.computeVertexNormals();
    }
    return { geometry: g, totalLen, segments };
}

export interface PistonSolidInput {
    /** Bore of the piston = rod journal Ø, mm. */
    readonly boreOnRod: number;
    readonly pistonLen: number;
    /** Axial bands from the rear face: [x0, x1, radius] in mm (lands and groove roots). */
    readonly bands: readonly { readonly x0: number; readonly x1: number; readonly r: number }[];
    /** Rear cushion spear (behind the rear face), or null. */
    readonly spear: { readonly dia: number; readonly len: number } | null;
}

/** One watertight revolved piston (closed profile loop) along local X; x = 0 at the piston rear face (cm). */
export function buildPistonSolid(input: PistonSolidInput): THREE.BufferGeometry {
    const ri = input.boreOnRod / 2;
    const x0 = input.spear ? -input.spear.len : 0;
    const pts: { x: number; r: number }[] = [{ x: x0, r: ri }];
    if (input.spear) {
        pts.push({ x: x0, r: input.spear.dia / 2 }, { x: 0, r: input.spear.dia / 2 });
    }
    for (const b of input.bands) {
        if (b.x1 - b.x0 <= 1e-9) continue;
        pts.push({ x: b.x0, r: b.r }, { x: b.x1, r: b.r });
    }
    pts.push({ x: input.pistonLen, r: ri }, { x: x0, r: ri });
    // drop consecutive duplicates (zero-length edges)
    const clean = pts.filter((p, i) => i === 0 || Math.abs(p.x - pts[i - 1].x) > 1e-9 || Math.abs(p.r - pts[i - 1].r) > 1e-9);
    return revolveProfileAroundX(clean.map((p) => ({ x: p.x / 10, r: p.r / 10 })), 64);
}

/** Signed volume of a closed triangle mesh (cm³ for studio geometry). */
export function meshVolume(g: THREE.BufferGeometry): number {
    const pos = g.getAttribute('position');
    const idx = g.getIndex();
    const n = idx ? idx.count : pos.count;
    const a = new THREE.Vector3(), b = new THREE.Vector3(), c = new THREE.Vector3();
    let v = 0;
    for (let i = 0; i < n; i += 3) {
        a.fromBufferAttribute(pos, idx ? idx.getX(i) : i);
        b.fromBufferAttribute(pos, idx ? idx.getX(i + 1) : i + 1);
        c.fromBufferAttribute(pos, idx ? idx.getX(i + 2) : i + 2);
        v += a.dot(b.clone().cross(c)) / 6;
    }
    return v;
}

/** Rod inputs from the cylinder data — one rule for the 3D export and the "open in Shaft Design" hand-off. */
export function rodInputFromCylinder(c: {
    rodD: number; strokeS: number; pistonLen: number; glandLen: number; cushionLen: number; rearCushion: boolean;
    rodEnd: string; rodEndThread?: string;
}): RodSolidInput {
    const kkDia = Math.round(c.rodD * 0.9);
    const spear = c.rearCushion ? c.cushionLen : 0;
    return {
        rodD: c.rodD,
        rodLen: c.strokeS + c.glandLen + c.pistonLen + 50,
        journalLen: c.pistonLen + spear,
        pistonThreadLen: spear > 0 ? spear : Math.round(c.pistonLen / 2),
        maleThread: c.rodEnd === 'male_thread' ? { dia: kkDia, len: 38, designation: c.rodEndThread || `M${kkDia}x2` } : null,
        flats: { sw: Math.round(c.rodD * 0.84), len: 16, fromTip: 14 },
    };
}

/** sessionStorage key the Shaft Design page reads once on load to open a cylinder rod. */
export const ROD_TO_SHAFT_KEY = 'alucalc-rod-to-shaft-v1';

/**
 * Rear clevis fork (ISO 6020-2 MP1) as ONE solid: base plate + two ears with the pin bore through both,
 * built by CSG union / subtraction. Local origin on the cap face, the fork extends along −Z (mm → cm).
 */
export function buildClevisForkSolid(c: { width: number; height: number; baseL: number; earL: number; earThk: number; pinD: number; pinZ: number }): THREE.BufferGeometry {
    const ev = new Evaluator();
    ev.useGroups = false;
    const box = (w: number, h: number, d: number, x: number, z: number) => {
        const b = new Brush(new THREE.BoxGeometry(w / 10, h / 10, d / 10));
        b.position.set(x / 10, 0, z / 10);
        b.updateMatrixWorld();
        return b;
    };
    const gap = c.width - 2 * c.earThk;
    let body = box(c.width, c.height, c.baseL, 0, -c.baseL / 2);
    for (const s of [-1, 1]) body = ev.evaluate(body, box(c.earThk, c.height, c.earL + 0.2, s * (gap / 2 + c.earThk / 2), -c.baseL - c.earL / 2 + 0.1), ADDITION);
    const pin = new Brush(new THREE.CylinderGeometry(c.pinD / 20, c.pinD / 20, (c.width + 10) / 10, 48));
    pin.rotation.z = Math.PI / 2;
    pin.position.set(0, 0, c.pinZ / 10);
    pin.updateMatrixWorld();
    body = ev.evaluate(body, pin, SUBTRACTION);
    const g = body.geometry;
    g.computeVertexNormals();
    return g;
}
