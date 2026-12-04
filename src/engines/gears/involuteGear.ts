/**
 * AluCAD OS — Exact involute gear kernel (spur / helical, external / internal).
 * Pure TypeScript: no React, no DOM, no Three.js.
 *
 * Geometry is produced by simulating the generating cutter:
 *   - external gears: ISO 53 basic rack (hob / rack cutter) with tip radius ρfP = ρf*·mn,
 *     taken in the transverse section for helical gears (x → x / cos β);
 *   - internal gears: pinion-type shaper cutter with tip rounding, internal meshing kinematics.
 * The involute flank, trochoidal root fillet and undercut all follow from the envelope
 * (see ./envelope.ts), never from an arc guess.
 *
 * Methodology & sources
 *   Normative:  ISO 53:1998 (basic rack ha* = 1, c* = 0.25, ρf* = 0.38, α = 20°);
 *               ISO 21771:2007 / DIN 3960:1987 (d, da, df, db, s, Wk, MdK, εα, εβ, virtual zn);
 *               ISO 1328-1:2013 §5.3 (single pitch fpT and cumulative pitch FpT tolerance formulas);
 *               DIN 3960 §4.3 (A_Wk = A_sn · cos αn; jn relations of DIN 3967).
 *   Scientific: Litvin & Fuentes, Gear Geometry and Applied Theory (2004) — envelope generation.
 * Convention: profile shift x > 0 moves the profile AWAY from the gear axis for both external
 * and internal gears (internal: da and df grow, tooth at d gets thinner) — KHK / DIN 3960 sense.
 */

import { buildEngineMetadata } from '@/lib/calculations/engineTrace';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { din3967Allowances, parseDin3967Fit } from './din3967';
import {
    type CutterElement,
    type PolarSample,
    type Pt,
    polylineToElement,
    rackEnvelope,
    sampleArc,
    sampleSegment,
    shaperEnvelopeInternal,
    makeSpaceHalf,
} from './envelope';
import {
    assembleLoop,
    chamferTip,
    circleLoop,
    findPointedRadius,
    roundTip,
    sampleHalfFlank,
} from './profile';

export const GEAR_KERNEL_VERSION = '1.0.0';
const DEG = Math.PI / 180;

export type GearKind = 'external' | 'internal';
export type HelixHand = 'right' | 'left';

export interface BoltCircle {
    /** Pitch circle diameter of the hole pattern (mm). */
    pcd: number;
    count: number;
    /** Hole diameter (mm). */
    diameter: number;
    /** Angle of the first hole from +X, degrees. */
    startDeg?: number;
}

export interface InvoluteGearInput {
    kind?: GearKind;
    /** Normal module mn (mm). Either module or diametralPitch. */
    module?: number;
    /** Normal diametral pitch Pn (1/in); mn = 25.4 / Pn. */
    diametralPitch?: number;
    z: number;
    /** Normal pressure angle αn (deg), default 20. */
    alphaDeg?: number;
    /** Helix angle β (deg), 0 = spur. */
    betaDeg?: number;
    hand?: HelixHand;
    /** Profile shift coefficient x. */
    x?: number;
    haStar?: number;
    cStar?: number;
    rhoFStar?: number;
    /** Face width b (mm). */
    faceWidth?: number;
    /** Tip diameter override (mm): tip shortening / k-factor (DIN 3960 da = d + 2mn(ha* + x + k)). */
    tipDiameter?: number;
    /** Tip rounding radius (mm) — optional. */
    tipRounding?: number;
    /** Tip chamfer, radial size (mm) — optional. */
    tipChamfer?: number;
    /** Upper / lower normal tooth-thickness allowance (µm, usually negative), DIN 3967 sense. */
    AsneUm?: number;
    AsniUm?: number;
    /**
     * DIN 3967 fit, e.g. "8cd26" / "cd26": when given and AsneUm/AsniUm are not, the allowances
     * come from DIN 3967 Tables 1 & 2 at the reference diameter d.
     */
    din3967Fit?: string;
    /** ISO 1328-1:2013 accuracy grade A (1…11). */
    quality?: number;
    /** Internal gears: shaper cutter teeth z0 and shift x0. */
    cutterTeeth?: number;
    cutterShift?: number;
    /** Mating gear for εα / centre distance / backlash. */
    mate?: { z: number; x?: number; kind?: GearKind; AsneUm?: number; AsniUm?: number; din3967Fit?: string };
    /** Measuring ball / pin diameter DM (mm); default ≈ 1.68·mn external, 1.44·mn internal. */
    ballDiameter?: number;
    /** External: bore diameter (mm). Internal: outer rim diameter (mm). */
    boreDiameter?: number;
    rimDiameter?: number;
    bolts?: BoltCircle;
}

export interface GearData {
    kind: GearKind;
    z: number;
    mn: number;
    mt: number;
    alphaN: number;
    alphaT: number;
    beta: number;
    betaB: number;
    hand: HelixHand | 'spur';
    x: number;
    d: number;
    da: number;
    df: number;
    db: number;
    /** Form circle diameter actually generated (start of the true involute). */
    dFf: number;
    pn: number;
    pt: number;
    pbt: number;
    pbn: number;
    /** Nominal normal tooth thickness at d (mm, no allowance). */
    sn: number;
    st: number;
    /** Normal tooth thickness at d with mean allowance, measured on the generated profile. */
    snGenerated: number;
    /** Normal tooth-thickness allowances (mm). */
    Asne: number;
    Asni: number;
    /** DIN 3967 fit the allowances were taken from (when din3967Fit was given). */
    din3967?: { fit: string; AsneUm: number; AsniUm: number; TsnUm: number };
    /** Span measurement (external gears). */
    k?: number;
    Wk?: number;
    WkMax?: number;
    WkMin?: number;
    /** Dimension over balls / between balls. */
    DM: number;
    MdK: number;
    MdKMax: number;
    MdKMin: number;
    /** Theoretical minimum tooth count free of undercut (external, rack generation). */
    zMin?: number;
    undercut: boolean;
    pointedTip: boolean;
    /** Transverse tip land width (mm) on the generated profile. */
    tipLand: number;
    /** Virtual number of teeth (normal section). */
    zn: number;
    faceWidth: number;
    /** Axial twist of the tooth across the face width (deg). */
    faceTwistDeg: number;
    cutter?: { kind: 'rack'; } | { kind: 'shaper'; z0: number; x0: number; a0: number; ra0: number };
    mesh?: {
        a: number;
        alphaWt: number;
        epsAlpha: number;
        epsBeta: number;
        epsGamma: number;
        jnMin: number;
        jnMax: number;
        mateDa: number;
        mateDb: number;
    };
    tolerances?: { grade: number; fpT: number; FpT: number };
    warnings: string[];
}

export interface GearOutline {
    /** Outer boundary, CCW. */
    outer: Pt[];
    /** Inner boundaries (bore, holes, internal teeth), CW. */
    holes: Pt[][];
}

export interface GearResult {
    data: GearData;
    /** Half flank, tooth-local (tooth centred on +Y, x ≥ 0), root → tip, incl. tip modification. */
    halfProfile: Pt[];
    /** Tooth half-angle a(R) on the generated (unmodified) profile. */
    halfAngle: (R: number) => number;
    /** Root and tip radius of the toothed boundary. */
    rootRadius: number;
    tipRadius: number;
    metadata: EngineMetadata;
}

export function inv(a: number): number {
    return Math.tan(a) - a;
}

/** Inverse involute by Newton iteration. */
export function invInverse(v: number): number {
    let a = Math.cbrt(3 * v);
    for (let i = 0; i < 40; i++) {
        const f = Math.tan(a) - a - v;
        const t = Math.tan(a);
        const df = t * t;
        if (df === 0) break;
        const step = f / df;
        a -= step;
        if (Math.abs(step) < 1e-15) break;
    }
    return a;
}

interface Normalised {
    kind: GearKind;
    z: number;
    mn: number;
    an: number;
    beta: number;
    hand: HelixHand;
    x: number;
    ha: number;
    c: number;
    rho: number;
    b: number;
    Asne: number;
    Asni: number;
    din3967?: { fit: string; AsneUm: number; AsniUm: number; TsnUm: number };
}

function normalise(inp: InvoluteGearInput): Normalised {
    const mn = inp.module ?? (inp.diametralPitch ? 25.4 / inp.diametralPitch : 1);
    if (!(mn > 0)) throw new Error('module must be > 0');
    const z = Math.round(inp.z);
    if (!(z >= 3)) throw new Error('z must be >= 3');
    const an = (inp.alphaDeg ?? 20) * DEG;
    if (!(an > 5 * DEG && an < 40 * DEG)) throw new Error('pressure angle out of range');
    const beta = Math.abs(inp.betaDeg ?? 0) * DEG;
    if (!(beta < 60 * DEG)) throw new Error('helix angle out of range');
    return {
        kind: inp.kind ?? 'external',
        z,
        mn,
        an,
        beta,
        hand: inp.hand ?? 'right',
        x: inp.x ?? 0,
        ha: inp.haStar ?? 1,
        c: inp.cStar ?? 0.25,
        rho: inp.rhoFStar ?? 0.38,
        b: inp.faceWidth ?? 10 * mn,
        ...allowancesMm(inp, z, mn, beta),
    };
}

/** Tooth-thickness allowances (mm): explicit µm inputs win, else the DIN 3967 fit symbol, else 0. */
function allowancesMm(
    inp: { AsneUm?: number; AsniUm?: number; din3967Fit?: string },
    z: number,
    mn: number,
    beta: number,
): { Asne: number; Asni: number; din3967?: { fit: string; AsneUm: number; AsniUm: number; TsnUm: number } } {
    if (inp.AsneUm === undefined && inp.AsniUm === undefined && inp.din3967Fit) {
        const fit = parseDin3967Fit(inp.din3967Fit);
        if (!fit) throw new Error(`DIN 3967: cannot read fit symbol "${inp.din3967Fit}"`);
        const d = (z * mn) / Math.cos(beta);
        const r = din3967Allowances(d, fit.allowance, fit.tolerance);
        return { Asne: r.AsneUm / 1000, Asni: r.AsniUm / 1000, din3967: { fit: inp.din3967Fit.trim(), ...r } };
    }
    return { Asne: (inp.AsneUm ?? 0) / 1000, Asni: (inp.AsniUm ?? inp.AsneUm ?? 0) / 1000 };
}

/** ISO 1328-1:2013 eq. (single pitch / total cumulative pitch), unrounded, µm. */
export function iso1328PitchTolerances(d: number, mn: number, grade: number): { fpT: number; FpT: number } {
    const f = Math.pow(Math.SQRT2, grade - 5);
    return {
        fpT: (0.001 * d + 0.4 * mn + 5) * f,
        FpT: (0.002 * d + 0.55 * Math.sqrt(d) + 0.7 * mn + 12) * f,
    };
}

/** Densifies a polyline so that no segment is longer than `maxSeg`. */
function densify(pts: Pt[], maxSeg: number): Pt[] {
    const out: Pt[] = [pts[0]];
    for (let i = 1; i < pts.length; i++) {
        const a = pts[i - 1];
        const b = pts[i];
        const n = Math.max(1, Math.ceil(Math.hypot(b.x - a.x, b.y - a.y) / maxSeg));
        for (let k = 1; k <= n; k++) out.push({ x: a.x + ((b.x - a.x) * k) / n, y: a.y + ((b.y - a.y) * k) / n });
    }
    return out;
}

/** ISO 53 basic rack as cutter, transverse section, right half of the cutter tooth. */
function rackCutter(N: Normalised, cosB: number, sMeanShift: number): { elements: CutterElement[]; rhoUsed: number; hLim: number } {
    const { mn, an, ha, c } = N;
    const ta = Math.tan(an);
    const sh = (Math.PI * mn) / 4 - sMeanShift / 2; // normal half thickness at datum (cutter tooth)
    const hT = (ha + c) * mn;
    let rho = N.rho * mn;
    const rhoMax = (sh - hT * ta) / (1 / Math.cos(an) - ta);
    if (rho > rhoMax) rho = Math.max(0, rhoMax);
    const hc = hT - rho;
    const xc = sh - hc * ta - rho / Math.cos(an);
    const yTop = (ha + 0.6) * mn;
    const hTan = hc + rho * Math.sin(an);
    const flankTop = { x: sh + yTop * ta, y: yTop };
    const flankBot = { x: sh - hTan * ta, y: -hTan };
    const len = Math.hypot(flankTop.x - flankBot.x, flankTop.y - flankBot.y);
    const nFl = Math.max(200, Math.ceil(len / (mn * 0.002)));
    const els: CutterElement[] = [
        sampleSegment(flankTop, flankBot, { x: Math.cos(an), y: -Math.sin(an) }, nFl),
    ];
    if (rho > 0) els.push(sampleArc({ x: xc, y: -hc }, rho, -an, -Math.PI / 2, 600, true));
    if (xc > 0) els.push(sampleSegment({ x: xc, y: -hT }, { x: 0, y: -hT }, { x: 0, y: -1 }, 40));
    const toT = (el: CutterElement): CutterElement =>
        el.map(({ p, n }) => {
            const nx = n.x * cosB;
            const l = Math.hypot(nx, n.y);
            return { p: { x: p.x / cosB, y: p.y }, n: { x: nx / l, y: n.y / l } };
        });
    return { elements: els.map(toT), rhoUsed: rho, hLim: hTan };
}

const cache = new Map<string, GearResult>();

/**
 * Generates the exact tooth geometry and the derived manufacturing data of one gear.
 * `tol` — chord tolerance of the returned half profile (mm).
 */
export function generateInvoluteGear(input: InvoluteGearInput, tol = 0.001): GearResult {
    const key = JSON.stringify({ ...input, tol });
    const hit = cache.get(key);
    if (hit) return hit;
    const N = normalise(input);
    const warnings: string[] = [];
    const { z, mn, an, beta, x, ha, c } = N;
    const cosB = Math.cos(beta);
    const mt = mn / cosB;
    const at = Math.atan(Math.tan(an) / cosB);
    const r = (z * mt) / 2;
    const rb = r * Math.cos(at);
    const betaB = Math.atan(Math.tan(beta) * Math.cos(at));
    const AsMean = 0.5 * (N.Asne + N.Asni); // normal, mm (≤ 0 for backlash)
    const internal = N.kind === 'internal';

    let rootR: number;
    let tipR: number;
    let curves: PolarSample[][];
    let cutterInfo: GearData['cutter'];
    let hLimRack = 0;

    if (!internal) {
        rootR = r + (x - ha - c) * mn;
        tipR = r + (x + ha) * mn;
        const { elements, rhoUsed, hLim } = rackCutter(N, cosB, AsMean);
        hLimRack = hLim;
        if (rhoUsed < N.rho * mn - 1e-9) warnings.push(`Root radius limited to ${rhoUsed.toFixed(3)} mm (full round)`);
        curves = rackEnvelope(elements, r, -x * mn);
        cutterInfo = { kind: 'rack' };
    } else {
        rootR = r + (ha + c + x) * mn;
        tipR = r - (ha - x) * mn;
        const x0 = input.cutterShift ?? 0;
        const z0 = Math.round(input.cutterTeeth ?? Math.max(12, Math.min(z - 10, Math.round(100 / mt))));
        if (z - z0 < 6) throw new Error('internal gear: cutter must have at least 6 teeth fewer than the gear');
        const invAw0 = inv(at) + (2 * Math.tan(an) * (x - x0)) / (z - z0);
        const aw0 = invInverse(invAw0);
        const a0 = ((z - z0) * mt * Math.cos(at)) / (2 * Math.cos(aw0));
        const rw = (a0 * z) / (z - z0);
        const rw0 = (a0 * z0) / (z - z0);
        const r0 = (z0 * mt) / 2;
        const rb0 = r0 * Math.cos(at);
        const ra0 = rootR - a0;
        // Cutter tooth: thicker by −AsMean so the generated internal tooth gets thinner.
        const s0t = (mn * (Math.PI / 2 + 2 * x0 * Math.tan(an)) - AsMean) / cosB;
        const h0 = (R: number) => s0t / (2 * r0) + inv(at) - inv(Math.acos(Math.min(1, rb0 / R)));
        const Rlow = Math.max(rb0 * (1 + 1e-9), r0 - (ha + 0.8) * mn);
        let cut = sampleHalfFlank(h0, Rlow, ra0, mn * 1e-5);
        cut = roundTip(cut, ra0, N.rho * mn, false, mn * 1e-5);
        const tipCorner = cut[cut.length - 1];
        const aCorner = Math.atan2(tipCorner.x, tipCorner.y);
        const edge: Pt[] = [];
        const nTip = 40;
        for (let i = 0; i <= nTip; i++) {
            const a = (aCorner * i) / nTip;
            edge.push({ x: ra0 * Math.sin(a), y: ra0 * Math.cos(a) });
        }
        for (let i = cut.length - 2; i >= 0; i--) edge.push(cut[i]);
        const dense = densify(edge, mn * 0.002);
        curves = shaperEnvelopeInternal([polylineToElement(dense, false)], a0, rw, rw0);
        cutterInfo = { kind: 'shaper', z0, x0, a0, ra0 };
        if (h0(ra0) <= 0) warnings.push('Shaper cutter tooth is pointed — reduce cutter shift');
    }

    const spaceHalf = makeSpaceHalf(curves);

    if (input.tipDiameter && input.tipDiameter > 0) {
        const t = input.tipDiameter / 2;
        if (internal ? t > tipR - 1e-9 && t < rootR : t < tipR + 1e-9 && t > rootR) tipR = t;
        else warnings.push('tipDiameter outside the generated tooth height — ignored');
    }
    const pitchAng = Math.PI / z;
    const rawHalf = (R: number): number => {
        return pitchAng - spaceHalf(R);
    };

    // Pointed tip?
    let pointedTip = false;
    const Rp = findPointedRadius(rawHalf, rootR, tipR);
    if (Rp !== null) {
        pointedTip = true;
        warnings.push(`Pointed tooth: tip land vanishes at d = ${(2 * Rp).toFixed(3)} mm`);
        tipR = Rp;
    }

    let half = sampleHalfFlank(rawHalf, rootR, tipR, tol);
    const tipRound = input.tipRounding ?? 0;
    const tipCham = input.tipChamfer ?? 0;
    if (tipRound > 0) {
        const before = half.length;
        half = roundTip(half, tipR, tipRound, internal, tol);
        if (half.length === before) warnings.push('Tip rounding does not fit the tip land');
    } else if (tipCham > 0) {
        half = chamferTip(half, rawHalf, tipR, tipCham, internal);
    }
    const last = half[half.length - 1];
    const tipLand = 2 * tipR * Math.atan2(last.x, last.y);

    // Involute reference half-angle (nominal thickness incl. allowance).
    const stGen = internal
        ? (mn * (Math.PI / 2 - 2 * x * Math.tan(an)) + AsMean) / cosB
        : (mn * (Math.PI / 2 + 2 * x * Math.tan(an)) + AsMean) / cosB;
    // External tooth narrows outward; internal tooth widens outward (toward its root).
    const invHalf = (R: number) =>
        internal
            ? stGen / (2 * r) - inv(at) + inv(Math.acos(Math.min(1, rb / R)))
            : stGen / (2 * r) + inv(at) - inv(Math.acos(Math.min(1, rb / R)));

    // Form circle: lowest radius from which the generated flank is the true involute.
    let rFf = Math.max(rb, Math.min(rootR, tipR));
    {
        const lo = Math.max(rb, Math.min(rootR, tipR));
        const hi = Math.max(rootR, tipR);
        const steps = 400;
        const dev = (R: number) => Math.abs(rawHalf(R) - invHalf(R)) * R;
        // Walk from the tip toward the root until the deviation exceeds 0.2 µm.
        const start = tipR;
        const end = internal ? hi : lo;
        let last = start;
        for (let i = 0; i <= steps; i++) {
            const R = start + ((end - start) * i) / steps;
            if (R < rb) break;
            if (dev(R) > 2e-4) break;
            last = R;
        }
        rFf = last;
    }

    // Undercut (external, rack): the straight flank ends beyond the interference point.
    let undercut = false;
    let zMin: number | undefined;
    if (!internal) {
        const hBelowRolling = hLimRack - x * mn;
        undercut = hBelowRolling > r * Math.sin(at) ** 2 + 1e-9;
        zMin = (2 * (ha - x) * cosB) / Math.sin(at) ** 2;
        if (undercut) warnings.push(`Undercut: z = ${z} < z_min ≈ ${zMin.toFixed(1)} for x = ${x}`);
    }

    // Derived data.
    const d = 2 * r;
    const db = 2 * rb;
    const da = pointedTip ? 2 * (internal ? r - (ha - x) * mn : r + (x + ha) * mn) : 2 * tipR;
    const df = 2 * (internal ? r + (ha + c + x) * mn : r + (x - ha - c) * mn);
    const sn = mn * (Math.PI / 2 + (internal ? -2 : 2) * x * Math.tan(an));
    const st = sn / cosB;
    const snGenerated = 2 * r * rawHalf(r) * cosB;
    const pbt = Math.PI * mt * Math.cos(at);
    const pbn = Math.PI * mn * Math.cos(an);

    let k: number | undefined;
    let Wk: number | undefined;
    let WkMax: number | undefined;
    let WkMin: number | undefined;
    if (!internal) {
        const aMt = Math.acos(Math.min(1, db / (d + 2 * x * mn)));
        k = Math.max(
            1,
            Math.round((z / Math.PI) * (Math.tan(aMt) / Math.cos(betaB) ** 2 - (2 * x * Math.tan(an)) / z - inv(at)) + 0.5),
        );
        Wk = mn * Math.cos(an) * (Math.PI * (k - 0.5) + z * inv(at)) + 2 * x * mn * Math.sin(an);
        WkMax = Wk + N.Asne * Math.cos(an);
        WkMin = Wk + N.Asni * Math.cos(an);
        if (beta > 0 && N.b < Wk * Math.sin(betaB) + 5) {
            warnings.push(`Face width too small for span measurement over k = ${k} (needs b > ${(Wk * Math.sin(betaB) + 5).toFixed(1)} mm)`);
        }
    }

    const DM = input.ballDiameter ?? Math.round((internal ? 1.44 : 1.68) * mn * 100) / 100;
    const mdk = (As: number): number => {
        const snA = sn + As; // normal thickness with allowance
        if (!internal) {
            const invAK = inv(at) + DM / (mn * z * Math.cos(an)) - Math.PI / (2 * z) + (snA - mn * Math.PI / 2) / (mn * z);
            const aK = invInverse(invAK);
            const dK = db / Math.cos(aK);
            return z % 2 === 0 ? dK + DM : dK * Math.cos(Math.PI / (2 * z)) + DM;
        }
        // Internal: ball in the tooth space, space width e = π·mn − sn.
        const en = Math.PI * mn - snA;
        const invAK = inv(at) - DM / (mn * z * Math.cos(an)) + en / (mn * z);
        const aK = invInverse(invAK);
        const dK = db / Math.cos(aK);
        return z % 2 === 0 ? dK - DM : dK * Math.cos(Math.PI / (2 * z)) - DM;
    };
    const MdK = mdk(0);
    const MdKMax = internal ? mdk(N.Asni) : mdk(N.Asne);
    const MdKMin = internal ? mdk(N.Asne) : mdk(N.Asni);

    const zn = z / (Math.cos(betaB) ** 2 * cosB);
    const faceTwistDeg = (N.b * Math.tan(beta)) / r / DEG;

    let mesh: GearData['mesh'];
    if (input.mate) {
        const z2 = Math.round(input.mate.z);
        const x2 = input.mate.x ?? 0;
        const mateInternal = input.mate.kind === 'internal';
        const r2 = (z2 * mt) / 2;
        const rb2 = r2 * Math.cos(at);
        let aW: number;
        let a: number;
        let mateDa: number;
        if (!internal && !mateInternal) {
            aW = invInverse(inv(at) + (2 * Math.tan(an) * (x + x2)) / (z + z2));
            a = ((z + z2) * mt * Math.cos(at)) / (2 * Math.cos(aW));
            mateDa = 2 * (r2 + (x2 + ha) * mn);
        } else {
            const zi = internal ? z : z2;
            const xi = internal ? x : x2;
            const ze = internal ? z2 : z;
            const xe = internal ? x2 : x;
            aW = invInverse(inv(at) + (2 * Math.tan(an) * (xi - xe)) / (zi - ze));
            a = ((zi - ze) * mt * Math.cos(at)) / (2 * Math.cos(aW));
            mateDa = mateInternal ? 2 * (r2 - (ha - x2) * mn) : 2 * (r2 + (x2 + ha) * mn);
        }
        const ra1 = da / 2;
        const ra2 = mateDa / 2;
        let gA: number;
        if (!internal && !mateInternal) {
            gA = Math.sqrt(ra1 ** 2 - rb ** 2) + Math.sqrt(ra2 ** 2 - rb2 ** 2) - a * Math.sin(aW);
        } else {
            const [raE, rbE, raI, rbI] = internal ? [ra2, rb2, ra1, rb] : [ra1, rb, ra2, rb2];
            gA = Math.sqrt(raE ** 2 - rbE ** 2) - Math.sqrt(raI ** 2 - rbI ** 2) + a * Math.sin(aW);
        }
        const epsAlpha = gA / pbt;
        const epsBeta = (N.b * Math.sin(beta)) / (Math.PI * mn);
        const mateAllow = input.mate.AsneUm !== undefined || input.mate.AsniUm !== undefined || input.mate.din3967Fit
            ? allowancesMm(input.mate, Math.round(input.mate.z), N.mn, N.beta)
            : { Asne: N.Asne, Asni: N.Asni };
        const mAsne = mateAllow.Asne;
        const mAsni = mateAllow.Asni;
        mesh = {
            a,
            alphaWt: aW / DEG,
            epsAlpha,
            epsBeta,
            epsGamma: epsAlpha + epsBeta,
            jnMin: -(N.Asne + mAsne) * Math.cos(an),
            jnMax: -(N.Asni + mAsni) * Math.cos(an),
            mateDa,
            mateDb: 2 * rb2,
        };
        if (epsAlpha < 1.1) warnings.push(`Transverse contact ratio εα = ${epsAlpha.toFixed(3)} < 1.1`);
    }

    let tolerances: GearData['tolerances'];
    if (input.quality !== undefined) {
        const g = Math.round(input.quality);
        tolerances = { grade: g, ...iso1328PitchTolerances(d, mn, g) };
    }

    const data: GearData = {
        kind: N.kind,
        z,
        mn,
        mt,
        alphaN: an / DEG,
        alphaT: at / DEG,
        beta: beta / DEG,
        betaB: betaB / DEG,
        hand: beta > 0 ? N.hand : 'spur',
        x,
        d,
        da,
        df,
        db,
        dFf: 2 * rFf,
        pn: Math.PI * mn,
        pt: Math.PI * mt,
        pbt,
        pbn,
        sn,
        st,
        snGenerated,
        Asne: N.Asne,
        Asni: N.Asni,
        din3967: N.din3967,
        k,
        Wk,
        WkMax,
        WkMin,
        DM,
        MdK,
        MdKMax,
        MdKMin,
        zMin,
        undercut,
        pointedTip,
        tipLand,
        zn,
        faceWidth: N.b,
        faceTwistDeg,
        cutter: cutterInfo,
        mesh,
        tolerances,
        warnings,
    };

    const metadata = buildEngineMetadata({
        moduleName: 'gear-exact-kernel',
        engineVersion: GEAR_KERNEL_VERSION,
        tier: 'Normative',
        standardReference: `ISO 53:1998; ISO 21771:2007; DIN 3960:1987; ISO 1328-1:2013 §5.3${N.din3967 ? '; DIN 3967:1978 Tables 1 & 2' : ''}`,
        methodologyCitation:
            'Tooth form by generating-cutter envelope (Litvin & Fuentes 2004, Scientific); gear data per ISO 21771 / DIN 3960; pitch tolerances per ISO 1328-1:2013.',
        assumptions: [
            internal ? 'Internal gear generated by pinion-type shaper cutter' : 'External gear generated by ISO 53 basic rack (hob)',
            'Helical: transverse section generated by the transverse section of the normal basic rack',
            'Profile shift x > 0 moves the profile away from the gear axis (internal: da grows)',
            N.din3967
                ? `Tooth-thickness allowances from DIN 3967:1978 Tables 1 & 2, fit ${N.din3967.fit}: Asne = ${N.din3967.AsneUm} µm, Tsn = ${N.din3967.TsnUm} µm`
                : 'Tooth-thickness allowances Asne / Asni are user inputs (or DIN 3967 fit symbol via din3967Fit)',
        ],
        input: { ...input },
        result: { d, da, df, db, sn, Wk: Wk ?? null, MdK },
        warnings,
    });

    const res: GearResult = { data, halfProfile: half, halfAngle: rawHalf, rootRadius: rootR, tipRadius: tipR, metadata };
    if (cache.size > 64) cache.clear();
    cache.set(key, res);
    return res;
}

/**
 * Transverse-section outline of the gear body: tooth loop + bore / rim + bolt holes.
 * `rotationRad` rotates tooth 0 from the +Y axis (CCW).
 */
export function gearOutline(input: InvoluteGearInput, tol = 0.005, rotationRad = 0): GearOutline {
    const g = generateInvoluteGear(input, tol);
    const loop = assembleLoop(g.halfProfile, { z: g.data.z, tol, rotation: rotationRad });
    const holes: Pt[][] = [];
    const bolt = input.bolts;
    const boltHoles = (): Pt[][] => {
        if (!bolt || !(bolt.count > 0) || !(bolt.diameter > 0)) return [];
        const out: Pt[][] = [];
        for (let i = 0; i < bolt.count; i++) {
            const t = ((bolt.startDeg ?? 0) * Math.PI) / 180 + (2 * Math.PI * i) / bolt.count;
            out.push(circleLoop({ x: (bolt.pcd / 2) * Math.cos(t), y: (bolt.pcd / 2) * Math.sin(t) }, bolt.diameter / 2, tol, 16).reverse());
        }
        return out;
    };
    if (g.data.kind === 'internal') {
        const rim = (input.rimDiameter ?? g.data.df + 6 * g.data.mn * 2) / 2;
        return { outer: circleLoop({ x: 0, y: 0 }, rim, tol, 64), holes: [loop.slice().reverse(), ...boltHoles()] };
    }
    const bore = input.boreDiameter ?? 0;
    if (bore > 0 && bore < g.data.df) holes.push(circleLoop({ x: 0, y: 0 }, bore / 2, tol, 32).reverse());
    holes.push(...boltHoles());
    return { outer: loop, holes };
}

/** Normal-section tooth of a helical gear: the virtual spur gear (ISO 21771, zn). */
export function normalSectionInput(input: InvoluteGearInput): InvoluteGearInput {
    const g = generateInvoluteGear(input);
    return { ...input, z: Math.max(3, Math.round(g.data.zn)), betaDeg: 0, mate: undefined };
}

/** Rotation per unit face length for a helical gear (rad/mm), signed by hand (right = +). */
export function helixTwistRate(data: GearData): number {
    if (data.hand === 'spur') return 0;
    const r = data.d / 2;
    const rate = Math.tan(data.beta * DEG) / r;
    return data.hand === 'right' ? rate : -rate;
}
