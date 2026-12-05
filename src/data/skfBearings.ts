/**
 * Enhanced Bearing Database with SKF Code Detection
 * 
 * Supports: Ball, Roller, Tapered, Needle, Spherical, Thrust
 * Based on SKF catalog naming conventions
 */

export type BearingType =
    | 'deep-groove-ball'
    | 'angular-contact-ball'
    | 'self-aligning-ball'
    | 'cylindrical-roller'
    | 'tapered-roller'
    | 'spherical-roller'
    | 'needle-roller'
    | 'thrust-ball'
    | 'thrust-roller';

export interface BearingData {
    code: string;
    type: BearingType;
    d: number;      // Bore diameter (mm)
    D: number;      // Outer diameter (mm)
    B: number;      // Width (mm)
    C: number;      // Dynamic load rating (kN)
    C0: number;     // Static load rating (kN)
    mass?: number;  // Weight (kg)
    nMax?: number;  // Max speed (rpm)
    f0?: number;    // ISO 281 calculation factor f0 for deep groove ball bearings (default: 14.0)
    e?: number;     // Calculation factor for combined loads
    Y?: number;     // Axial load factor
    Y0?: number;    // Static axial load factor
    Y1?: number;    // ISO 281 axial factor Fa/Fr <= e
    Y2?: number;    // ISO 281 axial factor Fa/Fr > e
    source?: 'skf-master' | 'nsk-catalogue';
    makerDesignation?: string; // maker variant the ratings belong to (e.g. NSK 'HR30205J')
}

/**
 * Detect bearing type from SKF code
 */
export function detectBearingType(code: string): { type: BearingType; series: string; lifeFactor: number } {
    const upperCode = code.toUpperCase().replace(/\s/g, '');

    // Tapered Roller: 30xxx, 31xxx, 32xxx, 33xxx
    if (/^3[0-3]\d{3}/.test(upperCode)) {
        return { type: 'tapered-roller', series: upperCode.slice(0, 2) + '000', lifeFactor: 10 / 3 };
    }

    // Cylindrical Roller: NUxxx, Nxxx, NJxxx, NFxxx, NUPxxx
    if (/^(NU|NJ|NF|NUP|N)\d{3}/.test(upperCode)) {
        return { type: 'cylindrical-roller', series: 'NU', lifeFactor: 10 / 3 };
    }

    // Spherical Roller: 21xxx, 22xxx, 23xxx, 24xxx
    if (/^2[1-4]\d{3}/.test(upperCode)) {
        return { type: 'spherical-roller', series: upperCode.slice(0, 2) + '000', lifeFactor: 10 / 3 };
    }

    // Needle Roller: NAxxx, NKxxx, HKxxx, BKxxx, RNAxxx
    if (/^(NA|NK|HK|BK|RNA)\d{3,4}/.test(upperCode)) {
        return { type: 'needle-roller', series: upperCode.match(/^[A-Z]+/)?.[0] || 'NA', lifeFactor: 10 / 3 };
    }

    // Angular Contact Ball: 72xx, 73xx, QJ
    if (/^7[2-3]\d{2}/.test(upperCode) || /^QJ/.test(upperCode)) {
        return { type: 'angular-contact-ball', series: upperCode.slice(0, 2) + '00', lifeFactor: 3 };
    }

    // Self-Aligning Ball: 12xx, 13xx, 22xx, 23xx with 2RS/ZZ suffix
    if (/^1[2-3]\d{2}/.test(upperCode)) {
        return { type: 'self-aligning-ball', series: upperCode.slice(0, 2) + '00', lifeFactor: 3 };
    }

    // Thrust Ball: 511xx, 512xx, 513xx, 514xx
    if (/^51[1-4]\d{2}/.test(upperCode)) {
        return { type: 'thrust-ball', series: '51000', lifeFactor: 3 };
    }

    // Thrust Roller: 811xx, 812xx, 292xx, 293xx, 294xx
    if (/^81[1-2]\d{2}/.test(upperCode) || /^29[2-4]\d{2}/.test(upperCode)) {
        return { type: 'thrust-roller', series: '81000', lifeFactor: 10 / 3 };
    }

    // Deep Groove Ball (default): 6xxx, 60xx, 62xx, 63xx
    if (/^6[0-3]\d{2}/.test(upperCode)) {
        return { type: 'deep-groove-ball', series: upperCode.slice(0, 2) + '00', lifeFactor: 3 };
    }

    // Default to deep groove ball
    return { type: 'deep-groove-ball', series: '6200', lifeFactor: 3 };
}

/**
 * Get bearing type display info
 */
export function getBearingTypeInfo(type: BearingType): {
    name: string;
    nameTr: string;
    icon: string;
    color: string;
    description: string;
} {
    const types: Record<BearingType, { name: string; nameTr: string; icon: string; color: string; description: string }> = {
        'deep-groove-ball': {
            name: 'Deep Groove Ball',
            nameTr: 'Sabit Bilyalı',
            icon: '⚙️',
            color: '#6366f1',
            description: 'Most common type. Handles radial and moderate axial loads.'
        },
        'angular-contact-ball': {
            name: 'Angular Contact Ball',
            nameTr: 'Açısal Temaslı Bilyalı',
            icon: '📐',
            color: '#8b5cf6',
            description: 'For combined radial and axial loads. Often used in pairs.'
        },
        'self-aligning-ball': {
            name: 'Self-Aligning Ball',
            nameTr: 'Kendinden Ayarlı Bilyalı',
            icon: '🔄',
            color: '#06b6d4',
            description: 'Compensates for shaft misalignment and deflection.'
        },
        'cylindrical-roller': {
            name: 'Cylindrical Roller',
            nameTr: 'Silindirik Makaralı',
            icon: '🛢️',
            color: '#10b981',
            description: 'High radial load capacity, allows axial displacement.'
        },
        'tapered-roller': {
            name: 'Tapered Roller',
            nameTr: 'Konik Makaralı',
            icon: '📉',
            color: '#f59e0b',
            description: 'Handles heavy combined radial and axial loads.'
        },
        'spherical-roller': {
            name: 'Spherical Roller',
            nameTr: 'Küresel Makaralı',
            icon: '🌐',
            color: '#ef4444',
            description: 'Self-aligning with very high load capacity.'
        },
        'needle-roller': {
            name: 'Needle Roller',
            nameTr: 'İğne Makaralı',
            icon: '📍',
            color: '#ec4899',
            description: 'Compact design for tight spaces, high radial loads.'
        },
        'thrust-ball': {
            name: 'Thrust Ball',
            nameTr: 'Eksenel Bilyalı',
            icon: '⬆️',
            color: '#14b8a6',
            description: 'Handles purely axial loads in one direction.'
        },
        'thrust-roller': {
            name: 'Thrust Roller',
            nameTr: 'Eksenel Makaralı',
            icon: '⏫',
            color: '#a855f7',
            description: 'Heavy axial loads, slow to moderate speeds.'
        }
    };
    return types[type];
}

// ═══════════════════════════════════════════════════════════════
// BEARING CATALOG GENERATOR (SKF COMPLIANT)
// ═══════════════════════════════════════════════════════════════

// ═══════════════════════════════════════════════════════════════
// BEARING CATALOG (SKF COMPLIANT HARDCODED & MASTER CATALOG DATA)
// ═══════════════════════════════════════════════════════════════

import { SKF_MASTER_CATALOG, findSKFBearing, SKFBearingRecord } from '@/data/mechanical/skfCatalogDatabase';
import { VERIFIED_BEARINGS, basicBearingCode, type VerifiedBearing } from '@/data/bearings/verifiedBearings';
export { SKF_MASTER_CATALOG, findSKFBearing, type SKFBearingRecord };

const SKF_CATALOG_MAPPED: BearingData[] = SKF_MASTER_CATALOG.map(b => ({
    code: b.code,
    type: b.type,
    d: b.d,
    D: b.D,
    B: b.B,
    C: b.C,
    C0: b.C0,
    mass: b.massKg,
    f0: b.f0 > 0 ? b.f0 : undefined,
    nMax: b.speedLimitingOpenRpm || b.speedLimitingSealedRpm || 10000,
    e: b.e,
    Y: b.Y ?? b.Y1,
    Y0: b.Y0,
    Y1: b.Y1,
    Y2: b.Y2,
}));

// ═══════════════════════════════════════════════════════════════
// BEARING CATALOG — verified data only
// ═══════════════════════════════════════════════════════════════
// Until 2026-12 this file generated ~1 000 "bearings" from scaling formulas
// (D = d·1.8 + 12, B = d·0.4 + 5, C = d^1.15·k …), e.g. 6210 came out as 50×102×25
// instead of 50×90×20. Those rows were drawn, dimensioned and used for life calculation.
// They are gone: the catalogue is now the SKF master records (skfCatalogDatabase.ts)
// plus the NSK catalogue rows in data/bearings (generated from nsk.com, Scientific tier,
// boundary dimensions per ISO 15 / ISO 355 / ISO 104). A designation that is in neither
// returns nothing — the UI must ask the user for C / C0 rather than invent them.

export type BearingDataSource = 'skf-master' | 'nsk-catalogue';

function fromVerified(v: VerifiedBearing): BearingData {
    const isAcbb40 = v.type === 'angular-contact-ball';
    return {
        code: v.code,
        type: v.type,
        d: v.d,
        D: v.D,
        // tapered roller: the app's convention is B = total width T (see SKFBearingRecord.B)
        B: v.T ?? v.B,
        C: v.Cr,
        C0: v.C0r,
        mass: v.massKg,
        f0: v.f0,
        // ISO 281 Table 3 / ISO 76: single-row 40° ACBB e = 1.14, Y = 0.57, Y0 = 0.26
        e: v.e ?? (isAcbb40 ? 1.14 : undefined),
        Y: v.Y1 ?? (isAcbb40 ? 0.57 : undefined),
        Y0: v.Y0 ?? (isAcbb40 ? 0.26 : v.type === 'deep-groove-ball' ? 0.5 : undefined),
        Y1: v.Y1,
        Y2: v.Y2,
        source: 'nsk-catalogue',
        makerDesignation: v.makerDesignation,
    };
}

function buildCatalog(): BearingData[] {
    const list: BearingData[] = SKF_CATALOG_MAPPED.map(b => ({ ...b, source: 'skf-master' as const }));
    const have = new Set(list.map(b => b.code));
    for (const v of VERIFIED_BEARINGS) {
        if (have.has(v.code)) continue;
        list.push(fromVerified(v));
        have.add(v.code);
    }
    return list.sort((a, b) => a.d - b.d || a.D - b.D || a.B - b.B || a.code.localeCompare(b.code));
}

export const BEARING_CATALOG: BearingData[] = buildCatalog();

/**
 * Designation lookup (kept under its old name). Strips seal / cage / clearance suffixes
 * ('6205-2RSH', 'NU 205 ECP', '30205 J2/Q', '7205 BEP') and returns the catalogue row with the
 * user's designation as code. Returns null when the bearing is not in the verified data —
 * it no longer fabricates dimensions or ratings from the bore code.
 */
export function parseSKFDesignation(code: string): BearingData | null {
    if (!code || !code.trim()) return null;
    const basic = basicBearingCode(code);
    if (!basic) return null;
    const row = BEARING_CATALOG.find(b => b.code === basic);
    return row ? { ...row, code } : null;
}

/**
 * Search bearing by code (fuzzy with dynamic parsing fallback)
 */
export function findBearing(code: string): BearingData | undefined {
    if (!code) return undefined;
    const searchCode = code.toUpperCase().replace(/\s|-/g, '');
    
    // 1. Search in pre-generated catalog
    const exact = BEARING_CATALOG.find(b =>
        b.code.toUpperCase().replace(/\s|-/g, '') === searchCode
    );
    if (exact) return exact;

    // 2. Fall back to dynamic designation parser
    const parsed = parseSKFDesignation(code);
    if (parsed) {
        return parsed;
    }

    return undefined;
}

/**
 * Filter bearings by type
 */
export function getBearingsByType(type: BearingType): BearingData[] {
    return BEARING_CATALOG.filter(b => b.type === type);
}

/**
 * Filter bearings by bore diameter range
 */
export function getBearingsByBore(minD: number, maxD: number): BearingData[] {
    return BEARING_CATALOG.filter(b => b.d >= minD && b.d <= maxD);
}

/**
 * ISO 281:2007 Table 3 dynamic factor interpolation for single-row deep groove ball bearings.
 * e and Y factors vary continuously with the relative axial load ratio (f0 * Fa / C0).
 */
export function getIso281DeepGrooveFactors(
    fa: number, // in kN
    C0: number, // in kN
    f0 = 14.0
): { e: number; Y: number; f0Fa_C0: number } {
    if (fa <= 0 || C0 <= 0) {
        return { e: 0.19, Y: 2.30, f0Fa_C0: 0 };
    }
    const val = (f0 * fa) / C0;
    // ISO 281:2007 Table 3 standardized discrete points:
    const table = [
        { x: 0.172, e: 0.19, Y: 2.30 },
        { x: 0.345, e: 0.22, Y: 1.99 },
        { x: 0.689, e: 0.26, Y: 1.71 },
        { x: 1.030, e: 0.28, Y: 1.55 },
        { x: 1.380, e: 0.30, Y: 1.45 },
        { x: 2.070, e: 0.34, Y: 1.31 },
        { x: 3.450, e: 0.38, Y: 1.15 },
        { x: 5.170, e: 0.42, Y: 1.04 },
        { x: 6.890, e: 0.44, Y: 1.00 },
    ];

    if (val <= table[0].x) {
        return { e: table[0].e, Y: table[0].Y, f0Fa_C0: val };
    }
    if (val >= table[table.length - 1].x) {
        return { e: table[table.length - 1].e, Y: table[table.length - 1].Y, f0Fa_C0: val };
    }

    for (let i = 0; i < table.length - 1; i++) {
        if (val >= table[i].x && val <= table[i + 1].x) {
            const t = (val - table[i].x) / (table[i + 1].x - table[i].x);
            const e = table[i].e + t * (table[i + 1].e - table[i].e);
            const Y = table[i].Y + t * (table[i + 1].Y - table[i].Y);
            return {
                e: Number(e.toFixed(3)),
                Y: Number(Y.toFixed(3)),
                f0Fa_C0: Number(val.toFixed(4)),
            };
        }
    }
    return { e: 0.25, Y: 1.5, f0Fa_C0: val };
}

/**
 * Compute Equivalent Loads and Warnings per ISO 281
 */
export function computeEquivalentLoadsAndWarnings(
    bearing: BearingData,
    fr: number, // in kN
    fa: number  // in kN
): { P: number; P0: number; warnings: string[]; e?: number; Y?: number; X?: number } {
    let P = fr;
    let P0 = fr;
    const e = bearing.e || 0.25;
    const Y = bearing.Y || 1.5;
    let computedE = e;
    let computedY = Y;
    let computedX = 1.0;
    const warnings: string[] = [];
    
    const Y0 = bearing.Y0 || 0.5;

    switch (bearing.type) {
        case 'deep-groove-ball': {
            // ISO 281:2007 Table 3 dynamic calculation factor
            const factors = getIso281DeepGrooveFactors(fa, bearing.C0, bearing.f0 ?? 14.0);
            computedE = factors.e;
            computedY = factors.Y;

            if (fr === 0) {
                computedX = 0;
                P = computedY * fa;
            } else if (fa / fr > computedE) {
                computedX = 0.56;
                P = 0.56 * fr + computedY * fa;
            } else {
                computedX = 1.0;
                computedY = 0;
                P = fr;
            }
            P0 = Math.max(fr, 0.6 * fr + Y0 * fa);
            if (fr > 0 && fa / fr > 0.5) {
                warnings.push("High axial load ratio for deep groove ball bearing. Check axial limits.");
            }
            break;
        }
            
        case 'angular-contact-ball': {
            // single-row 40° (SKF 72..B / 73..B): e = 1.14, X = 0.35, Y = 0.57, X0 = 0.5, Y0 = 0.26
            const eA = bearing.e ?? 1.14;
            const yA = bearing.Y ?? 0.57;
            computedE = eA;
            if (fr === 0) {
                computedX = 0; computedY = yA;
                P = yA * fa;
            } else if (fa / fr > eA) {
                computedX = 0.35; computedY = yA;
                P = 0.35 * fr + yA * fa;
            } else {
                computedX = 1; computedY = 0;
                P = fr;
            }
            P0 = Math.max(fr, 0.5 * fr + (bearing.Y0 ?? 0.26) * fa);
            if (fr > 0 && fa / fr < 0.1) {
                warnings.push("Açısal temaslı bilyalı rulmanlarda bilyaların kaymasını önlemek için minimum eksenel yük gereklidir.");
            }
            break;
        }
            
        case 'self-aligning-ball': {
            const y1 = bearing.Y1 ?? bearing.Y ?? 2.3;
            const y2 = bearing.Y2 ?? 3.5;
            const y0 = bearing.Y0 ?? 2.5;
            if (fr === 0) {
                computedX = 0; computedY = y2;
                P = y2 * fa;
            } else if (fa / fr > e) {
                computedX = 0.65; computedY = y2;
                P = 0.65 * fr + y2 * fa;
            } else {
                computedX = 1; computedY = y1;
                P = fr + y1 * fa;
            }
            P0 = fr + y0 * fa;
            if (fr > 0 && fa / fr > 0.4) {
                warnings.push("Oynak bilyalı rulman için yüksek eksenel yük oranı. Mil faturasını kontrol edin.");
            }
            break;
        }

        case 'cylindrical-roller':
            computedX = 1; computedY = 0;
            P = fr;
            P0 = fr;
            if (fa > 0.02 * fr) {
                warnings.push("NU tipi silindirik makaralı rulmanlar eksenel yük taşıyamaz (serbest yatak / non-locating).");
            }
            break;

        case 'needle-roller':
            computedX = 1; computedY = 0;
            P = fr;
            P0 = fr;
            if (fa > 0.001) {
                warnings.push("İğne makaralı rulmanlar eksenel yük taşıyamaz (Fa = 0 olmalıdır).");
            }
            break;
            
        case 'tapered-roller':
            computedE = e;
            if (fr === 0) {
                computedX = 0; computedY = bearing.Y ?? 1.6;
                P = (bearing.Y ?? 1.6) * fa;
            } else if (fa / fr > e) {
                computedX = 0.4; computedY = bearing.Y ?? 1.6;
                P = 0.4 * fr + (bearing.Y ?? 1.6) * fa;
            } else {
                computedX = 1; computedY = 0;
                P = fr;
            }
            P0 = Math.max(fr, 0.5 * fr + (bearing.Y0 ?? 0.9) * fa);
            if (fr > 0 && fa / fr < 0.2) {
                warnings.push("Konik makaralı rulmanlarda makaraların oturması için asgari eksenel ön yük gereklidir.");
            }
            break;
            
        case 'spherical-roller': {
            const y1 = bearing.Y1 ?? bearing.Y ?? 1.9;
            const y2 = bearing.Y2 ?? 2.9;
            const y0 = bearing.Y0 ?? 1.8;
            if (fr === 0) {
                computedX = 0; computedY = y2;
                P = y2 * fa;
            } else if (fa / fr > e) {
                computedX = 0.67; computedY = y2;
                P = 0.67 * fr + y2 * fa;
            } else {
                computedX = 1; computedY = y1;
                P = fr + y1 * fa;
            }
            P0 = fr + y0 * fa;
            if (fr > 0 && fa / fr > 0.45) {
                warnings.push("Oynak makaralı rulmanda yüksek eksenel yük. Gövde kilitlemesini teyit edin.");
            }
            break;
        }
            
        case 'thrust-ball':
        case 'thrust-roller':
            computedX = 0; computedY = 1;
            P = fa;
            P0 = fa;
            if (fr > 0.001) {
                warnings.push("Eksenel rulmanlar radyal yük taşıyamaz (Fr = 0 olmalıdır).");
            }
            break;

        default:
            if (fr === 0) {
                P = Y * fa;
            } else if (fa / fr > e) {
                P = 0.56 * fr + Y * fa;
            } else {
                P = fr;
            }
            P0 = Math.max(fr, 0.6 * fr + Y0 * fa);
            break;
    }

    return { P, P0, warnings, e: computedE, Y: computedY, X: computedX };
}

/**
 * Calculate bearing life per ISO 281
 */
export function calculateBearingLife(
    bearing: BearingData,
    fr: number,       // Radial load (kN)
    fa: number,       // Axial load (kN)
    rpm: number,
    reliability: number = 90  // L10 = 90%
): {
    P: number;        // Equivalent load (kN)
    P0: number;       // Equivalent static load (kN)
    L10: number;      // Basic life (million revs)
    L10h: number;     // Basic life (hours)
    Lna: number;      // Adjusted life (hours)
    staticSafety: number;
    warnings: string[];
    X?: number;
    Y?: number;
    e?: number;
} {
    const lifeFactor = bearing.type.includes('roller') ? 10 / 3 : bearing.type.includes('ball') ? 3 : detectBearingType(bearing.code).lifeFactor;

    const { P, P0, warnings, X, Y, e } = computeEquivalentLoadsAndWarnings(bearing, fr, fa);

    // Basic rating life L10 (million revs)
    const L10 = Math.pow(bearing.C / Math.max(0.1, P), lifeFactor);

    // Life in hours
    const L10h = (L10 * 1e6) / (Math.max(1, rpm) * 60);

    // Reliability adjustment factor a1
    // ISO 281:2007 Table 12
    const a1Map: Record<number, number> = {
        90: 1.0, 95: 0.64, 96: 0.55, 97: 0.47, 98: 0.37, 99: 0.25
    };
    const a1 = a1Map[reliability] || 1.0;

    const Lna = a1 * L10h;

    // Static safety factor
    const staticSafety = bearing.C0 / Math.max(0.1, P0);

    return { P, P0, L10, L10h, Lna, staticSafety, warnings, X, Y, e };
}

/**
 * SKF Rolling Bearings Catalogue (PUB BU/P1 10000/2 EN & 17000/1 EN, p. 682, Table 7):
 * Axial loading of shaft assemblies incorporating two single-row tapered roller bearings
 * in Back-to-Back (O) or Face-to-Face (X) arrangement.
 *
 * Boundary Condition (SKF Table 7):
 * Valid for bearing pairs adjusted to practically zero clearance during operation, without preload.
 * Basic rating life L10h is a design screening value; actual operating life requires EHL viscosity (kappa),
 * contamination (ec), thermal expansion/preload, and shaft deflection evaluation.
 */
export interface SkfPairedTaperedResult {
    skfTableCase: 'Case 1a' | 'Case 1b' | 'Case 1c' | 'Case 2a' | 'Case 2b' | 'Case 2c';
    arrangement: 'O-back-to-back' | 'X-face-to-face';
    kaDirection: 'towards_A' | 'towards_B';
    bearingA: {
        Fr: number;
        Fa: number;
        P: number;
        L10: number;
        L10h: number;
        staticSafety: number;
    };
    bearingB: {
        Fr: number;
        Fa: number;
        P: number;
        L10: number;
        L10h: number;
        staticSafety: number;
    };
    governingL10h: number;
    boundaryMetadata: {
        standardRef: string;
        zeroClearanceNoPreloadAssumption: true;
        lifeClassification: 'BASELINE_SCREENING_L10H';
        operatingLifeWarning: string;
    };
}

export function solveSkfPairedTaperedRollerOArrangement(params: {
    bearingA: BearingData;
    bearingB: BearingData;
    FrA: number; // kN
    FrB: number; // kN
    Ka: number;  // External axial force magnitude (kN, >= 0)
    kaDirection: 'towards_A' | 'towards_B';
    rpm: number;
    arrangement?: 'O-back-to-back' | 'X-face-to-face';
}): SkfPairedTaperedResult {
    const {
        bearingA,
        bearingB,
        FrA,
        FrB,
        Ka,
        kaDirection,
        rpm,
        arrangement = 'O-back-to-back',
    } = params;

    const YA = bearingA.Y ?? 1.4;
    const YB = bearingB.Y ?? 1.4;
    const SA = (0.5 * FrA) / YA;
    const SB = (0.5 * FrB) / YB;
    const deltaS = SA - SB; // 0.5 * (FrA/YA - FrB/YB)

    let FaA = 0;
    let FaB = 0;
    let skfTableCase: SkfPairedTaperedResult['skfTableCase'];

    if (FrA / YA >= FrB / YB) {
        // Group 1 & 2a/2b when FrA/YA >= FrB/YB
        if (kaDirection === 'towards_B') {
            // Case 1a: Ka acts onto Bearing B (same direction as induced SA)
            skfTableCase = 'Case 1a';
            FaA = SA;
            FaB = SA + Ka;
        } else {
            // Ka acts onto Bearing A (opposing SB)
            if (Ka >= deltaS) {
                skfTableCase = 'Case 2a';
                FaA = SB + Ka;
                FaB = SB;
            } else {
                skfTableCase = 'Case 1b';
                FaA = SA;
                FaB = SA - Ka;
            }
        }
    } else {
        // FrA/YA < FrB/YB (i.e. SB > SA)
        const absDeltaS = SB - SA;
        if (kaDirection === 'towards_A') {
            skfTableCase = 'Case 2c';
            FaA = SB + Ka;
            FaB = SB;
        } else {
            if (Ka >= absDeltaS) {
                skfTableCase = 'Case 1c';
                FaA = SA;
                FaB = SA + Ka;
            } else {
                skfTableCase = 'Case 2b';
                FaA = SB - Ka;
                FaB = SB;
            }
        }
    }

    const resA = calculateBearingLife(bearingA, FrA, FaA, rpm);
    const resB = calculateBearingLife(bearingB, FrB, FaB, rpm);

    return {
        skfTableCase,
        arrangement,
        kaDirection,
        bearingA: {
            Fr: FrA,
            Fa: FaA,
            P: resA.P,
            L10: resA.L10,
            L10h: resA.L10h,
            staticSafety: resA.staticSafety,
        },
        bearingB: {
            Fr: FrB,
            Fa: FaB,
            P: resB.P,
            L10: resB.L10,
            L10h: resB.L10h,
            staticSafety: resB.staticSafety,
        },
        governingL10h: Math.min(resA.L10h, resB.L10h),
        boundaryMetadata: {
            standardRef: 'SKF PUB BU/P1 10000/2 EN & 17000/1 EN Table 7 (p. 682) / ISO 281:2007',
            zeroClearanceNoPreloadAssumption: true,
            lifeClassification: 'BASELINE_SCREENING_L10H',
            operatingLifeWarning:
                'Basic rating life L10h assumes zero operating clearance without preload and rigid shaft alignment. Real operating life Lnmh requires EHL viscosity ratio (kappa), thermal preload shift, and misalignment evaluation.',
        },
    };
}

/**
 * 3D Spatial Shaft Static Equilibrium Solver (ΣF = 0, ΣM = 0)
 * Coordinates: z = shaft axial coordinate (mm), x = horizontal transverse (mm), y = vertical transverse (mm).
 * Computes exact 3D bearing reactions at Station A (zA) and Station B (zB) and verifies static residuals.
 */
export interface Shaft3DForceStation {
    label: string;
    zMm: number;      // Axial position along shaft (mm)
    rPitchMm: number; // Pitch radius (mm) where axial force creates bending moment couple
    contactAnglePhiRad?: number; // Angular position of gear mesh around shaft (default 0 -> +y radial)
    FxN: number;      // Transverse horizontal force (N, e.g. Ft component)
    FyN: number;      // Transverse vertical force (N, e.g. Fr component)
    FzN: number;      // Axial force along shaft z-axis (N, Fa)
    MxNmm?: number;   // Overturning moment about x-axis from axial force at pitch radius (N·mm)
    MyNmm?: number;   // Overturning moment about y-axis from axial force at pitch radius (N·mm)
    MzNmm?: number;   // Torsional moment about z-axis (N·mm, e.g. gear mesh torque ±Ft * rPitchMm)
}

export interface Shaft3DEquilibriumResult {
    zAMm: number;
    zBMm: number;
    RAxN: number;
    RAyN: number;
    RAzN: number; // Net axial reaction carried by locating bearing/pair (N)
    RBxN: number;
    RByN: number;
    RMzNmm: number; // External driving/absorbing shaft coupling torque for torsional balance (N·mm)
    bearingTorsionalMomentConstraint: {
        bearingAMzNmm: 0;
        bearingBMzNmm: 0;
        torqueTransmissionPath: string;
    };
    FrAN: number; // Resultant radial load at Bearing A (N)
    FrBN: number; // Resultant radial load at Bearing B (N)
    FrAkN: number;
    FrBkN: number;
    residuals: {
        sumFxN: number;
        sumFyN: number;
        sumFzN: number;
        sumMxAboutANmm: number;
        sumMyAboutANmm: number;
        sumMzNmm: number;
    };
}

export function solve3DShaftStaticEquilibrium(params: {
    zAMm: number;
    zBMm: number;
    loads: Shaft3DForceStation[];
    externalTorqueMzNmm?: number;
}): Shaft3DEquilibriumResult {
    const { zAMm, zBMm, loads, externalTorqueMzNmm } = params;
    const L = zBMm - zAMm;
    if (Math.abs(L) < 1e-6) {
        throw new Error('Bearing span L = zB - zA must be non-zero');
    }

    // Sum moments about Bearing A (z = zA):
    // In X-Z plane (forces Fx and concentrated moments My):
    // ΣM_y(A) = Σ [ Fx_i * (z_i - zA) + My_i ] + RBx * (zB - zA) = 0
    // In Y-Z plane (forces Fy and concentrated moments Mx):
    // ΣM_x(A) = Σ [ Fy_i * (z_i - zA) + Mx_i ] + RBy * (zB - zA) = 0
    // About Z-axis (torsional equilibrium about shaft rotation axis):
    // ΣM_z = Σ Mz_i + RMz = 0 (bearings are free to rotate about z-axis)
    let momentXLoadSum = 0;
    let momentYLoadSum = 0;
    let momentZLoadSum = 0;
    let sumLoadFx = 0;
    let sumLoadFy = 0;
    let sumLoadFz = 0;

    for (const ld of loads) {
        const dz = ld.zMm - zAMm;
        const mx = ld.MxNmm ?? 0;
        const my = ld.MyNmm ?? 0;
        const mz = ld.MzNmm ?? (ld.FxN * ld.rPitchMm);
        momentYLoadSum += ld.FxN * dz + my;
        momentXLoadSum += ld.FyN * dz + mx;
        momentZLoadSum += mz;
        sumLoadFx += ld.FxN;
        sumLoadFy += ld.FyN;
        sumLoadFz += ld.FzN;
    }

    const RBxN = -momentYLoadSum / L;
    const RByN = -momentXLoadSum / L;
    const RAxN = -sumLoadFx - RBxN;
    const RAyN = -sumLoadFy - RByN;
    const RAzN = -sumLoadFz;
    const RMzNmm = externalTorqueMzNmm !== undefined ? externalTorqueMzNmm : -momentZLoadSum;

    const FrAN = Math.hypot(RAxN, RAyN);
    const FrBN = Math.hypot(RBxN, RByN);

    // Compute exact 6-DOF equilibrium residuals
    const sumFxN = sumLoadFx + RAxN + RBxN;
    const sumFyN = sumLoadFy + RAyN + RByN;
    const sumFzN = sumLoadFz + RAzN;
    const sumMyAboutANmm = momentYLoadSum + RBxN * L;
    const sumMxAboutANmm = momentXLoadSum + RByN * L;
    const sumMzNmm = momentZLoadSum + RMzNmm;

    return {
        zAMm,
        zBMm,
        RAxN,
        RAyN,
        RAzN,
        RBxN,
        RByN,
        RMzNmm,
        bearingTorsionalMomentConstraint: {
            bearingAMzNmm: 0,
            bearingBMzNmm: 0,
            torqueTransmissionPath:
                'Motor/External Coupling Torque (RMz) <-> Shaft Torsional Section <-> Gear Mesh Tangential Forces (±Ft * rPitch). Rolling bearings A & B are free to rotate about the z-axis (Mz_A = 0, Mz_B = 0) and carry zero torsional moment.',
        },
        FrAN,
        FrBN,
        FrAkN: FrAN / 1000,
        FrBkN: FrBN / 1000,
        residuals: {
            sumFxN,
            sumFyN,
            sumFzN,
            sumMxAboutANmm,
            sumMyAboutANmm,
            sumMzNmm,
        },
    };
}


