/**
 * src/modules/civil/StairGeometry/engine.ts
 *
 * Canonical ID: NEW-010 (G3-A Architectural Package)
 * Module: Merdiven Rıht-Basamak Geometrisi (Stair Riser / Tread & Code Verification Solver)
 *
 * Normative Methodology Tier 1 Citations:
 * - TR_PAIY_BYKHY: Planlı Alanlar İmar Yönetmeliği Md. 31 & Binaların Yangından Korunması Hakkında Yönetmelik Md. 38–41
 * - DE_DIN_18065_2020_08: DIN 18065:2020-08 (Gebäudetreppen — Begriffe, Messregeln, Hauptmaße, Table 1)
 * - US_IBC_2024_1011: International Building Code (IBC 2024) Section 1011 (Stairways)
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type StairStandardProfile =
    | 'TR_PAIY_BYKHY'
    | 'DE_DIN_18065_2020_08'
    | 'US_IBC_2024_1011';

export type StairBuildingUsage =
    | 'RESIDENTIAL_COMMON'
    | 'PUBLIC_NON_RESIDENTIAL'
    | 'INTERNAL_DWELLING'
    | 'FIRE_ESCAPE';

export interface StairGeometryInput {
    countryProfile: StairStandardProfile;
    buildingUsage: StairBuildingUsage;
    /** Total finished floor-to-floor vertical height H_kat (mm) */
    floorToFloorHeightMm: number;
    /** Target riser height h_target (mm) used to determine integer riser count */
    targetRiserHeightMm: number;
    /** Going / tread depth b (mm) */
    treadGoingMm: number;
    /** Clear stair flight width between handrails/walls w_net (mm) */
    clearWidthMm: number;
    /** Clear vertical headroom h_headroom (mm) */
    headroomMm: number;
    /** Intermediate / end landing length in direction of travel L_landing (mm) */
    landingLengthMm: number;
    /** Number of flights between floors (1 = straight single flight, 2 = half-turn / dog-leg, 3 = three-flight) */
    flightCount: number;
}

export interface StairComplianceCheck {
    id: string;
    parameter: string;
    actualValue: string;
    limitRule: string;
    passed: boolean;
}

export interface StairCalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface StairGeometryResult {
    countryProfile: StairStandardProfile;
    buildingUsage: StairBuildingUsage;
    standardCitation: string;
    /** Pure Geometry Outputs */
    totalRiserCount: number;
    actualRiserHeightMm: number;
    totalTreadCount: number;
    maxRisersPerFlight: number;
    treadsPerFlight: number;
    blondelMeasureMm: number; // 2h + b
    comfortMeasureMm: number; // b - h
    safetyMeasureMm: number; // b + h
    slopeAngleDeg: number;
    slopeRatioPct: number;
    singleFlightHorizontalRunMm: number;
    totalHorizontalRunIncludingLandingsMm: number;
    stringerTotalLengthMm: number;
    /** Normative Code Verification */
    checks: StairComplianceCheck[];
    isOverallCompliant: boolean;
    calculationSteps: StairCalculationStep[];
    assumptions: string[];
    invalidityConditions: string[];
}

interface NormativeStairLimits {
    minRiserMm: number;
    maxRiserMm: number;
    minTreadMm: number;
    maxTreadMm: number;
    minBlondelMm: number;
    maxBlondelMm: number;
    minClearWidthMm: number;
    minHeadroomMm: number;
    minLandingLengthMm: number;
    maxRisersPerFlight: number;
}

function getNormativeStairLimits(
    profile: StairStandardProfile,
    usage: StairBuildingUsage,
    clearWidthMm: number
): NormativeStairLimits {
    if (profile === 'TR_PAIY_BYKHY') {
        if (usage === 'INTERNAL_DWELLING') {
            return {
                minRiserMm: 130,
                maxRiserMm: 180,
                minTreadMm: 250,
                maxTreadMm: 360,
                minBlondelMm: 600,
                maxBlondelMm: 650,
                minClearWidthMm: 900,
                minHeadroomMm: 2100,
                minLandingLengthMm: Math.max(900, clearWidthMm),
                maxRisersPerFlight: 18
            };
        }
        if (usage === 'PUBLIC_NON_RESIDENTIAL') {
            return {
                minRiserMm: 130,
                maxRiserMm: 160,
                minTreadMm: 280,
                maxTreadMm: 360,
                minBlondelMm: 600,
                maxBlondelMm: 650,
                minClearWidthMm: 1200,
                minHeadroomMm: 2100,
                minLandingLengthMm: Math.max(1200, clearWidthMm),
                maxRisersPerFlight: 16
            };
        }
        // RESIDENTIAL_COMMON or FIRE_ESCAPE (PAİY Md. 31 & BYKHY Md. 38-41)
        return {
            minRiserMm: 130,
            maxRiserMm: 175,
            minTreadMm: 270,
            maxTreadMm: 360,
            minBlondelMm: 600,
            maxBlondelMm: 650,
            minClearWidthMm: 1200,
            minHeadroomMm: 2100,
            minLandingLengthMm: Math.max(1200, clearWidthMm),
            maxRisersPerFlight: 17
        };
    }

    if (profile === 'DE_DIN_18065_2020_08') {
        if (usage === 'INTERNAL_DWELLING') {
            // DIN 18065 Table 1: Wohngebäude mit bis zu 2 Wohnungen / innerhalb von Wohnungen
            return {
                minRiserMm: 140,
                maxRiserMm: 200,
                minTreadMm: 230,
                maxTreadMm: 370,
                minBlondelMm: 590,
                maxBlondelMm: 650,
                minClearWidthMm: 800,
                minHeadroomMm: 2000,
                minLandingLengthMm: Math.max(800, clearWidthMm),
                maxRisersPerFlight: 18
            };
        }
        // DIN 18065 Table 1: Sonstige Gebäude (Notwendige Treppen)
        return {
            minRiserMm: 140,
            maxRiserMm: 190,
            minTreadMm: 260,
            maxTreadMm: 370,
            minBlondelMm: 590,
            maxBlondelMm: 650,
            minClearWidthMm: 1000,
            minHeadroomMm: 2000,
            minLandingLengthMm: Math.max(1000, clearWidthMm),
            maxRisersPerFlight: 18
        };
    }

    // US_IBC_2024_1011 (IBC 2024 Sec. 1011.5.2, 1011.2, 1011.3, 1011.6)
    const isSmallResidential = usage === 'INTERNAL_DWELLING';
    return {
        minRiserMm: 102, // 4 in
        maxRiserMm: isSmallResidential ? 196.8 : 177.8, // 7.75 in (R-3) vs 7.0 in (178 mm) standard IBC
        minTreadMm: isSmallResidential ? 254 : 279.4, // 10 in vs 11 in (279 mm)
        maxTreadMm: 400,
        minBlondelMm: 590,
        maxBlondelMm: 660,
        minClearWidthMm: isSmallResidential ? 914 : 1118, // 36 in vs 44 in
        minHeadroomMm: 2032, // 80 in
        minLandingLengthMm: Math.min(1219, clearWidthMm), // IBC 1011.6: width of stair, need not exceed 48 in (1219 mm) in straight run
        maxRisersPerFlight: 20 // IBC 1011.8 max 12 ft (3658 mm) vertical rise between landings
    };
}

function computeDeterministicHash(payload: unknown): string {
    const raw = JSON.stringify(payload);
    let h1 = 0xdeadbeef ^ raw.length;
    let h2 = 0x41c6ce57 ^ raw.length;
    for (let i = 0; i < raw.length; i++) {
        const ch = raw.charCodeAt(i);
        h1 = Math.imul(h1 ^ ch, 2654435761);
        h2 = Math.imul(h2 ^ ch, 1597334677);
    }
    h1 = Math.imul(h1 ^ (h1 >>> 16), 2246822507) ^ Math.imul(h2 ^ (h2 >>> 13), 3266489909);
    h2 = Math.imul(h2 ^ (h2 >>> 16), 2246822507) ^ Math.imul(h1 ^ (h1 >>> 13), 3266489909);
    return (h2 >>> 0).toString(16).padStart(8, '0') + (h1 >>> 0).toString(16).padStart(8, '0');
}

export class StairGeometryEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-010';

    static calculate(input: StairGeometryInput): {
        result: StairGeometryResult;
        metadata: EngineMetadata;
    } {
        // 1. Strict Domain & Boundary Validation
        if (!Number.isFinite(input.floorToFloorHeightMm) || input.floorToFloorHeightMm <= 0) {
            throw new Error('Floor-to-floor height (H_kat) must be strictly greater than 0 mm.');
        }
        if (!Number.isFinite(input.targetRiserHeightMm) || input.targetRiserHeightMm <= 0) {
            throw new Error('Target riser height must be strictly greater than 0 mm.');
        }
        if (!Number.isFinite(input.treadGoingMm) || input.treadGoingMm <= 0) {
            throw new Error('Tread going / depth (b) must be strictly greater than 0 mm.');
        }
        if (!Number.isFinite(input.clearWidthMm) || input.clearWidthMm <= 0) {
            throw new Error('Stair clear width (w_net) must be strictly greater than 0 mm.');
        }
        if (!Number.isFinite(input.headroomMm) || input.headroomMm <= 0) {
            throw new Error('Headroom height must be strictly greater than 0 mm.');
        }
        if (!Number.isFinite(input.landingLengthMm) || input.landingLengthMm <= 0) {
            throw new Error('Landing length must be strictly greater than 0 mm.');
        }
        if (!Number.isInteger(input.flightCount) || input.flightCount < 1 || input.flightCount > 6) {
            throw new Error('Flight count must be an integer between 1 and 6.');
        }

        // 2. Pure Geometric Solver
        const totalRiserCount = Math.max(1, Math.round(input.floorToFloorHeightMm / input.targetRiserHeightMm));
        const actualRiserHeightMm = Number((input.floorToFloorHeightMm / totalRiserCount).toFixed(2));
        const maxRisersPerFlight = Math.ceil(totalRiserCount / input.flightCount);
        const treadsPerFlight = Math.max(1, maxRisersPerFlight - 1);
        const totalTreadCount = Math.max(1, totalRiserCount - input.flightCount);

        const blondelMeasureMm = Number((2 * actualRiserHeightMm + input.treadGoingMm).toFixed(2));
        const comfortMeasureMm = Number((input.treadGoingMm - actualRiserHeightMm).toFixed(2));
        const safetyMeasureMm = Number((input.treadGoingMm + actualRiserHeightMm).toFixed(2));

        const slopeAngleRad = Math.atan2(actualRiserHeightMm, input.treadGoingMm);
        const slopeAngleDeg = Number(((slopeAngleRad * 180) / Math.PI).toFixed(2));
        const slopeRatioPct = Number(((actualRiserHeightMm / input.treadGoingMm) * 100).toFixed(2));

        const singleFlightHorizontalRunMm = Number((treadsPerFlight * input.treadGoingMm).toFixed(1));
        const totalHorizontalRunIncludingLandingsMm = Number(
            (
                totalTreadCount * input.treadGoingMm +
                Math.max(0, input.flightCount - 1) * input.landingLengthMm
            ).toFixed(1)
        );
        const stringerTotalLengthMm = Number(
            Math.hypot(totalTreadCount * input.treadGoingMm, input.floorToFloorHeightMm).toFixed(1)
        );

        // 3. Normative Code Verification Layer
        const limits = getNormativeStairLimits(
            input.countryProfile,
            input.buildingUsage,
            input.clearWidthMm
        );

        const maxVerticalRisePerFlightMm = maxRisersPerFlight * actualRiserHeightMm;
        const ibcVerticalRisePass =
            input.countryProfile !== 'US_IBC_2024_1011' || maxVerticalRisePerFlightMm <= 3658; // 12 ft

        const checks: StairComplianceCheck[] = [
            {
                id: 'CHK-RISER',
                parameter: 'Rıht Yüksekliği (h)',
                actualValue: `${actualRiserHeightMm.toFixed(2)} mm`,
                limitRule: `${limits.minRiserMm} mm ≤ h ≤ ${limits.maxRiserMm} mm`,
                passed:
                    actualRiserHeightMm >= limits.minRiserMm - 1e-3 &&
                    actualRiserHeightMm <= limits.maxRiserMm + 1e-3
            },
            {
                id: 'CHK-TREAD',
                parameter: 'Basamak Genişliği (b)',
                actualValue: `${input.treadGoingMm.toFixed(1)} mm`,
                limitRule: `${limits.minTreadMm} mm ≤ b ≤ ${limits.maxTreadMm} mm`,
                passed:
                    input.treadGoingMm >= limits.minTreadMm - 1e-3 &&
                    input.treadGoingMm <= limits.maxTreadMm + 1e-3
            },
            {
                id: 'CHK-BLONDEL',
                parameter: 'Blondel Adım Kuralı (2h + b)',
                actualValue: `${blondelMeasureMm.toFixed(1)} mm`,
                limitRule: `${limits.minBlondelMm} mm ≤ 2h + b ≤ ${limits.maxBlondelMm} mm`,
                passed:
                    blondelMeasureMm >= limits.minBlondelMm - 1e-3 &&
                    blondelMeasureMm <= limits.maxBlondelMm + 1e-3
            },
            {
                id: 'CHK-WIDTH',
                parameter: 'Net Merdiven Kol Genişliği (w_net)',
                actualValue: `${input.clearWidthMm.toFixed(0)} mm`,
                limitRule: `w_net ≥ ${limits.minClearWidthMm} mm`,
                passed: input.clearWidthMm >= limits.minClearWidthMm - 1e-3
            },
            {
                id: 'CHK-HEADROOM',
                parameter: 'Net Baş Kurtarma Yüksekliği (h_baş)',
                actualValue: `${input.headroomMm.toFixed(0)} mm`,
                limitRule: `h_baş ≥ ${limits.minHeadroomMm} mm`,
                passed: input.headroomMm >= limits.minHeadroomMm - 1e-3
            },
            {
                id: 'CHK-LANDING',
                parameter: 'Sahanlık Uzunluğu (L_sahanlık)',
                actualValue: `${input.landingLengthMm.toFixed(0)} mm`,
                limitRule: `L_sahanlık ≥ ${limits.minLandingLengthMm} mm`,
                passed: input.landingLengthMm >= limits.minLandingLengthMm - 1e-3
            },
            {
                id: 'CHK-FLIGHT-STEPS',
                parameter: 'Tek Kolda Maksimum Rıht / Kot',
                actualValue: `${maxRisersPerFlight} rıht (${maxVerticalRisePerFlightMm.toFixed(0)} mm)`,
                limitRule:
                    input.countryProfile === 'US_IBC_2024_1011'
                        ? `ΔH_kol ≤ 3658 mm (12 ft)`
                        : `n_kol_max ≤ ${limits.maxRisersPerFlight} rıht`,
                passed:
                    maxRisersPerFlight <= limits.maxRisersPerFlight && ibcVerticalRisePass
            }
        ];

        const isOverallCompliant = checks.every((c) => c.passed);

        const standardCitations: Record<StairStandardProfile, string> = {
            TR_PAIY_BYKHY:
                'Planlı Alanlar İmar Yönetmeliği Md. 31 & Binaların Yangından Korunması Hakkında Yönetmelik Md. 38–41',
            DE_DIN_18065_2020_08:
                'DIN 18065:2020-08 (Gebäudetreppen — Begriffe, Messregeln, Hauptmaße, Table 1)',
            US_IBC_2024_1011:
                'International Building Code (IBC 2024) Section 1011 (Stairways — 1011.2, 1011.3, 1011.5.2, 1011.6, 1011.8)'
        };

        const calculationSteps: StairCalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Tam Sayı Rıht Adedi (n_r)',
                formula: 'n_r = round(H_kat / h_hedef)',
                substitution: `round(${input.floorToFloorHeightMm} / ${input.targetRiserHeightMm})`,
                value: totalRiserCount,
                unit: 'adet'
            },
            {
                stepNumber: 2,
                label: 'Gerçek Rıht Yüksekliği (h)',
                formula: 'h = H_kat / n_r',
                substitution: `${input.floorToFloorHeightMm} / ${totalRiserCount}`,
                value: actualRiserHeightMm,
                unit: 'mm'
            },
            {
                stepNumber: 3,
                label: 'Blondel Adım Bağıntısı (2h + b)',
                formula: 'M_Blondel = 2 × h + b',
                substitution: `2 × ${actualRiserHeightMm.toFixed(2)} + ${input.treadGoingMm}`,
                value: blondelMeasureMm,
                unit: 'mm'
            },
            {
                stepNumber: 4,
                label: 'Merdiven Eğim Açısı (α)',
                formula: 'α = arctan(h / b)',
                substitution: `arctan(${actualRiserHeightMm.toFixed(2)} / ${input.treadGoingMm})`,
                value: slopeAngleDeg,
                unit: '°'
            },
            {
                stepNumber: 5,
                label: 'Tek Kol Yatay İzdüşüm Boyu (L_kol)',
                formula: 'L_kol = (n_kol_rıht - 1) × b',
                substitution: `(${maxRisersPerFlight} - 1) × ${input.treadGoingMm}`,
                value: singleFlightHorizontalRunMm,
                unit: 'mm'
            }
        ];

        const assumptions: string[] = [
            'Tüm rıhtların aynı kat içinde eşit yükseklikte (h = H_kat / n_r) imal edildiği ve bitmiş döşeme üstünden bitmiş döşeme üstüne ölçüldüğü varsayılmıştır.',
            'Basamak genişliği (b / Auftritt) burun çıkıntısı (nosing) hariç iki rıht yüzeyi arasındaki yatay yürüme hattı izdüşümüdür.',
            `Seçili mevzuat profili (${standardCitations[input.countryProfile]}) ve kullanım sınıfı (${input.buildingUsage}) sınırları saf geometrik çözümden bağımsız denetim katmanı olarak uygulanmıştır.`
        ];

        const invalidityConditions: string[] = [
            'Döner / yelpaze basamaklı (winder/spiral) merdivenlerde yürüme hattı (walking line / Lauflinie) iç kenar daralması ayrıca denetlenmelidir; bu motor doğrusal kollu (straight/dog-leg) merdivenler içindir.',
            'Aynı merdiven kolu içinde ardışık iki rıht arasındaki imalat toleransı farkı > 4 mm (IBC: 3/8 in = 9.5 mm, DIN 18065: ≤ 5 mm) olursa düşme/takılma tehlikesi nedeniyle merdiven kabul edilemez.',
            'Yangın kaçış merdivenlerinde kullanıcı yükü (occupant load) yüksek olduğunda BYKHY / IBC kişi başı çıkış genişliği hesabı (ör. ≥ 1200 mm üzeri ek genişlik) ayrıca kontrol edilmelidir.'
        ];

        const warnings = checks
            .filter((c) => !c.passed)
            .map((c) => `${c.parameter} (${c.actualValue}) mevzuat sınırını sağlamıyor (${c.limitRule}).`);

        const result: StairGeometryResult = {
            countryProfile: input.countryProfile,
            buildingUsage: input.buildingUsage,
            standardCitation: standardCitations[input.countryProfile],
            totalRiserCount,
            actualRiserHeightMm,
            totalTreadCount,
            maxRisersPerFlight,
            treadsPerFlight,
            blondelMeasureMm,
            comfortMeasureMm,
            safetyMeasureMm,
            slopeAngleDeg,
            slopeRatioPct,
            singleFlightHorizontalRunMm,
            totalHorizontalRunIncludingLandingsMm,
            stringerTotalLengthMm,
            checks,
            isOverallCompliant,
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-010-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'StairGeometry',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            methodologyType: 'normative',
            standardReference: standardCitations[input.countryProfile],
            methodologyCitation: 'TR PAİY Md. 31 & BYKHY / DIN 18065:2020-08 / IBC 2024 Sec. 1011',
            assumptions,
            validationStatus: isOverallCompliant ? 'success' : 'error',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
