/**
 * Roller-chain sprocket tooth form — ISO 606:2015 §8 / Annex (tooth gap form), pure geometry.
 *
 * Normative tier — ISO 606:2015 "Short-pitch transmission precision roller and bush chains,
 * attachments and associated chain sprockets", chain-wheel tooth form:
 *   d   = p / sin(180°/z)                    pitch diameter
 *   df  = d − d1                             root diameter
 *   da  = d + 1.25·p − d1 (max) … d + p·(1 − 1.6/z) − d1 (min)
 *   ri  = 0.505·d1 (min) … 0.505·d1 + 0.069·d1^(1/3) (max)      roller seating radius
 *   α   = 120° − 90°/z (min) … 140° − 90°/z (max)                 roller seating angle
 *   re  = 0.12·d1·(z + 2) (min) … 0.008·d1·(z² + 180) (max)      tooth flank radius
 * Minimum tooth-gap form = ri min, α max, re max; maximum tooth-gap form = ri max, α min, re min.
 * Construction (ISO 606 figure): the seating arc ri is centred on the roller centre on the pitch
 * circle and spans α; the flank arc re is tangent to it at the arc end (internal tangency, centre
 * on the line junction → roller centre), and runs up to the tip circle da or to the tooth
 * centre line (pointed tooth). The kernel takes the arithmetic mean of each min/max pair by
 * default ("mean" form) or the min / max tooth-gap form on request.
 */

import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import type { Pt } from './envelope';
import type { GearOutline } from './involuteGear';
import { assembleLoop, circleLoop, dedupe } from './profile';

export const SPROCKET_KERNEL_VERSION = '1.0.0';

export interface SprocketInput {
    z: number;
    /** Chain pitch p (mm). */
    pitch: number;
    /** Roller diameter d1 (mm). */
    rollerDiameter: number;
    /** Which ISO 606 tooth-gap form: 'min', 'max' or the mean of both (default). */
    form?: 'min' | 'mean' | 'max';
    /** Tip diameter override (mm), clamped to the ISO da range. */
    tipDiameter?: number;
    boreDiameter?: number;
}

export interface SprocketData {
    z: number;
    pitch: number;
    d1: number;
    d: number;
    df: number;
    da: number;
    daMin: number;
    daMax: number;
    ri: number;
    alphaDeg: number;
    re: number;
    form: 'min' | 'mean' | 'max';
    pointed: boolean;
    warnings: string[];
}

export interface SprocketResult {
    data: SprocketData;
    /** Half tooth, tooth-local (tooth centred on +Y, x ≥ 0), root (gap centre) → tip. */
    halfProfile: Pt[];
    metadata: EngineMetadata;
}

const DEG = Math.PI / 180;

function pick(form: 'min' | 'mean' | 'max', lo: number, hi: number): number {
    return form === 'min' ? lo : form === 'max' ? hi : 0.5 * (lo + hi);
}

export function generateSprocket(input: SprocketInput, tol = 0.002): SprocketResult {
    const z = Math.round(input.z);
    if (!(z >= 6)) throw new Error('sprocket: z must be >= 6');
    const p = input.pitch;
    const d1 = input.rollerDiameter;
    if (!(p > 0 && d1 > 0 && d1 < p)) throw new Error('sprocket: need 0 < d1 < p');
    const form = input.form ?? 'mean';
    const warnings: string[] = [];

    const d = p / Math.sin(Math.PI / z);
    const df = d - d1;
    const daMax = d + 1.25 * p - d1;
    const daMin = d + p * (1 - 1.6 / z) - d1;
    const da = Math.min(daMax, Math.max(daMin, input.tipDiameter ?? 0.5 * (daMin + daMax)));
    if (input.tipDiameter !== undefined && Math.abs(input.tipDiameter - da) > 1e-9) {
        warnings.push(`Tip diameter clamped to the ISO 606 range ${daMin.toFixed(2)} … ${daMax.toFixed(2)} mm`);
    }
    const ri = pick(form, 0.505 * d1, 0.505 * d1 + 0.069 * Math.cbrt(d1));
    // Minimum gap ↔ largest seating angle and flattest flank; maximum gap ↔ the opposite.
    const alpha = pick(form, 140 - 90 / z, 120 - 90 / z) * DEG;
    const reA = 0.12 * d1 * (z + 2);
    const reB = 0.008 * d1 * (z * z + 180);
    const re = pick(form, Math.max(reA, reB), Math.min(reA, reB));

    // Gap frame: roller centre C on +Y at the pitch radius, gap centred on +Y.
    const r = d / 2;
    const ra = da / 2;
    const C = { x: 0, y: r };
    const pts: Pt[] = [];
    // Seating arc (right half): from the gap bottom (t = 0) to the junction (t = α/2).
    const nSeat = Math.max(8, Math.ceil((alpha / 2) / (2 * Math.acos(Math.max(-1, 1 - tol / ri)))));
    for (let i = 0; i <= nSeat; i++) {
        const t = (alpha / 2) * (i / nSeat);
        pts.push({ x: C.x + ri * Math.sin(t), y: C.y - ri * Math.cos(t) });
    }
    // Flank arc re, centre E on the line junction → C (internal tangency).
    const s0 = alpha / 2;
    const E = { x: C.x - (re - ri) * Math.sin(s0), y: C.y + (re - ri) * Math.cos(s0) };
    // Tooth centre line: polar angle −π/z from +Y (the neighbouring tooth to the right).
    const lineAng = Math.PI / 2 - Math.PI / z;
    const ux = Math.cos(lineAng), uy = Math.sin(lineAng);
    const side = (q: Pt) => q.x * uy - q.y * ux; // < 0 left of the centre line (inside this half)
    const ds = 2 * Math.acos(Math.max(-1, 1 - tol / re));
    let pointed = false;
    let s = s0;
    let prev = pts[pts.length - 1];
    for (let guard = 0; guard < 200000; guard++) {
        s += ds;
        const q = { x: E.x + re * Math.sin(s), y: E.y - re * Math.cos(s) };
        const R = Math.hypot(q.x, q.y);
        if (R >= ra || side(q) >= 0) {
            // Bisect the exact end between prev and q.
            let lo = s - ds, hi = s;
            for (let k = 0; k < 60; k++) {
                const mid = 0.5 * (lo + hi);
                const m = { x: E.x + re * Math.sin(mid), y: E.y - re * Math.cos(mid) };
                if (Math.hypot(m.x, m.y) >= ra || side(m) >= 0) hi = mid;
                else lo = mid;
            }
            const end = { x: E.x + re * Math.sin(hi), y: E.y - re * Math.cos(hi) };
            pts.push(end);
            pointed = side(end) >= -1e-9 && Math.hypot(end.x, end.y) < ra - 1e-6;
            break;
        }
        pts.push(q);
        prev = q;
        if (s > s0 + Math.PI) throw new Error('sprocket: flank does not reach the tip');
    }
    void prev;
    if (pointed) warnings.push('Pointed tooth: the flank arcs meet below the tip circle');

    // To tooth-local frame: rotate by +π/z (tooth centre → +Y), mirror x so x ≥ 0.
    const c = Math.cos(Math.PI / z), sn = Math.sin(Math.PI / z);
    const half = dedupe(
        pts.map((q) => {
            const x = c * q.x - sn * q.y;
            const y = sn * q.x + c * q.y;
            return { x: -x, y };
        }),
        1e-9,
    );
    // Last point lies on the tip circle (or the centre line); assembleLoop adds the tip land.

    const data: SprocketData = { z, pitch: p, d1, d, df, da, daMin, daMax, ri, alphaDeg: alpha / DEG, re, form, pointed, warnings };
    const metadata = buildEngineMetadata({
        moduleName: 'sprocket-iso606-kernel',
        engineVersion: SPROCKET_KERNEL_VERSION,
        tier: 'Normative',
        standardReference: 'ISO 606:2015 §8 chain-wheel tooth form (ri, α, re, da, df)',
        methodologyCitation: `ISO 606 tooth gap, ${form} form: seating arc ri on the roller centre over α, flank arc re tangent to it, tip circle da.`,
        assumptions: [
            form === 'mean' ? 'Mean of the ISO 606 min / max tooth-gap form' : `ISO 606 ${form} tooth-gap form`,
            'Flank arc re internally tangent to the seating arc at the end of the seating angle',
        ],
        input: { ...input },
        result: { d, df, da, ri, re, alphaDeg: alpha / DEG },
        warnings,
    });
    return { data, halfProfile: half, metadata };
}

export function sprocketOutline(input: SprocketInput, tol = 0.005, rotationRad = 0): GearOutline {
    const s = generateSprocket(input, tol);
    const outer = assembleLoop(s.halfProfile, { z: s.data.z, tol, rotation: rotationRad });
    const holes: Pt[][] = [];
    const bore = input.boreDiameter ?? 0;
    if (bore > 0 && bore < s.data.df - 2) holes.push(circleLoop({ x: 0, y: 0 }, bore / 2, tol, 32).reverse());
    return { outer, holes };
}
