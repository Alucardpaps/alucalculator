/**
 * Verified rolling-bearing dataset (single source of truth for boundary and mounting dimensions).
 *
 * Every row comes from the NSK online catalogue (see nskCatalogueData.ts — generated, not hand typed).
 * Methodology tier: Scientific (manufacturer catalogue). Boundary dimensions are the ISO 15 (radial),
 * ISO 355 (metric tapered roller) and ISO 104 (thrust) values, so they hold for any maker's bearing of
 * the same basic designation; load ratings, e/Y factors, f0, abutment diameters and mass are NSK's and
 * can differ a few percent from SKF / Schaeffler figures for the "same" bearing.
 *
 * Nothing here is estimated: a designation that is not in the table returns `undefined`.
 * Pure module: no React, no DOM.
 */
import type { BearingType } from '@/data/skfBearings';
import { NSK_COLUMNS, NSK_RETRIEVED, NSK_ROWS } from './nskCatalogueData';

export interface VerifiedBearing {
    code: string;            // basic designation used in the app, e.g. '6205', 'NU205', '30205', '7205B'
    makerDesignation: string; // NSK variant the figures belong to, e.g. 'HR30205J', 'NU205EW'
    type: BearingType;
    d: number;
    D: number;
    /** Ring width B; for thrust bearings the height T; for tapered roller bearings the cone width B. */
    B: number;
    /** Tapered roller: total width T and cup width C. */
    T?: number;
    C?: number;
    rMin: number;            // r_s min of the inner ring / cone / shaft washer (ISO 582)
    r1Min?: number;          // r_s min of the second chamfer (cup, outer ring front face)
    Fw?: number;             // cylindrical roller: roller set bore (NU: inner raceway diameter F)
    Cr: number;              // basic dynamic load rating, kN (Ca for thrust)
    C0r: number;             // basic static load rating, kN (C0a for thrust)
    daMin?: number;
    daMax?: number;
    DaMin?: number;
    DaMax?: number;
    dbMax?: number;
    DbMin?: number;
    raMax?: number;          // max shaft / housing fillet radius
    rbMax?: number;          // max fillet radius at the outer ring / cup side
    a?: number;              // tapered: effective load centre from the back face
    e?: number;
    Y1?: number;
    Y2?: number;
    Y0?: number;
    f0?: number;
    massKg?: number;
    source: string;
}

const FAMILY_TYPE: Record<string, BearingType> = {
    dgbb: 'deep-groove-ball',
    acbb: 'angular-contact-ball',
    crb: 'cylindrical-roller',
    sabb: 'self-aligning-ball',
    srb: 'spherical-roller',
    thrust: 'thrust-ball',
    trb: 'tapered-roller',
};

export const VERIFIED_BEARING_SOURCE =
    `NSK online catalogue (nsk.com/engineering/products/bearings), retrieved ${NSK_RETRIEVED}; boundary dimensions per ISO 15 / ISO 355 / ISO 104`;

function parse(): VerifiedBearing[] {
    const out: VerifiedBearing[] = [];
    const idx = Object.fromEntries(NSK_COLUMNS.map((c, i) => [c, i])) as Record<(typeof NSK_COLUMNS)[number], number>;
    for (const [fam, blob] of Object.entries(NSK_ROWS)) {
        for (const line of blob.split(';')) {
            if (!line) continue;
            const f = line.split('|');
            const n = (c: (typeof NSK_COLUMNS)[number]) => {
                const v = f[idx[c]];
                return v === undefined || v === '' ? undefined : Number(v);
            };
            const isTrb = fam === 'trb';
            out.push({
                code: f[idx.code],
                makerDesignation: f[idx.maker],
                type: FAMILY_TYPE[fam],
                d: n('d')!,
                D: n('D')!,
                B: n('B')!,
                T: isTrb ? n('T') : undefined,
                C: isTrb ? n('C') : undefined,
                rMin: n('r') ?? NaN,
                r1Min: n('r1'),
                Fw: n('Fw'),
                Cr: n('Cr')!,
                C0r: n('C0r')!,
                daMin: n('daMin'),
                daMax: n('daMax'),
                DaMin: n('DaMin'),
                DaMax: n('DaMax'),
                dbMax: n('dbMax'),
                DbMin: n('DbMin'),
                raMax: n('ra'),
                rbMax: n('rb'),
                a: n('a'),
                e: n('e'),
                Y1: n('Y1'),
                Y2: n('Y2'),
                Y0: n('Y0'),
                f0: n('f0'),
                massKg: n('mass'),
                source: VERIFIED_BEARING_SOURCE,
            });
        }
    }
    return out;
}

export const VERIFIED_BEARINGS: readonly VerifiedBearing[] = parse();

const BY_CODE = new Map(VERIFIED_BEARINGS.map(b => [b.code, b]));

/** Normalise a user designation to the basic code: '6205-2RSH' → '6205', 'NU 205 ECP' → 'NU205', '30205 J2/Q' → '30205'. */
export function basicBearingCode(designation: string): string | undefined {
    const raw = designation.toUpperCase().trim();
    if (!raw) return undefined;
    const head = raw.split(/[-\s]/)[0];
    const compact = raw.replace(/[\s-]/g, '');
    for (const cand of [head, compact]) {
        if (BY_CODE.has(cand)) return cand;
        // plain 72xx / 73xx / 70xx: the 40° B design is the default single-row ACBB
        if (/^7[023]\d\d$/.test(cand) && BY_CODE.has(cand + 'B')) return cand + 'B';
    }
    // longest catalogue code that prefixes the designation and is followed by a suffix (not a digit)
    let best: string | undefined;
    for (const code of BY_CODE.keys()) {
        if (!compact.startsWith(code)) continue;
        const rest = compact.slice(code.length);
        const ok = rest === '' || /^[A-Z/]/.test(rest) || /^2(RS|Z|RZ)/.test(rest);
        if (ok && (!best || code.length > best.length)) best = code;
    }
    if (best) return best;
    const acbb = compact.match(/^(7[023]\d\d)(?:BE|BEP|BECBP|BECBM)?$/);
    if (acbb && BY_CODE.has(acbb[1] + 'B')) return acbb[1] + 'B';
    return undefined;
}

export function findVerifiedBearing(designation: string): VerifiedBearing | undefined {
    const code = basicBearingCode(designation);
    return code ? BY_CODE.get(code) : undefined;
}

/** Look up by boundary dimensions (used by drawings that only receive d, D, B). */
export function findVerifiedBearingByDims(type: BearingType, d: number, D: number, B: number): VerifiedBearing | undefined {
    return VERIFIED_BEARINGS.find(b => b.type === type && b.d === d && b.D === D &&
        (Math.abs(b.B - B) < 0.01 || (b.T !== undefined && Math.abs(b.T - B) < 0.01)));
}
