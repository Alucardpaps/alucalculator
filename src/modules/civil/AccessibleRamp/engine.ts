/**
 * src/modules/civil/AccessibleRamp/engine.ts
 *
 * Canonical ID: NEW-011 (G3-A Architectural Package)
 * Module: Erişilebilir Rampa Eğimi (Accessible Ramp Slope, Run Segmentation & Landing Solver)
 *
 * Scope Boundary:
 * - Strictly covers accessible ramp geometry & landings (NEW-011).
 * - Parking capacity and accessible parking stall calculations belong exclusively to NEW-253 (locked under G3-B).
 *
 * Normative Methodology Tier 1 Citations:
 * - US_ADA_2010_405: 2010 ADA Standards for Accessible Design — Chapter 4, Section 405 (Ramps) & Section 505 (Handrails)
 * - TR_TS_9111_PAIY: TS 9111:2011 (Özürlüler ve Hareket Kısıtlılığı Bulunan Kişiler İçin Binalarda Ulaşılabilirlik Gerekleri) & Planlı Alanlar İmar Yönetmeliği Md. 33
 * - DE_DIN_18040_1_2010: DIN 18040-1:2010-10 (Barrierefreies Bauen — Planungsgrundlagen — Teil 1: Öffentlich zugängliche Gebäude, Abschnitt 4.3.7 Rampen)
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type RampStandardProfile =
    | 'US_ADA_2010_405'
    | 'TR_TS_9111_PAIY'
    | 'DE_DIN_18040_1_2010';

export interface AccessibleRampInput {
    countryProfile: RampStandardProfile;
    /** Total vertical elevation difference ΔH to overcome (mm) */
    totalVerticalRiseMm: number;
    /** Proposed longitudinal running slope in percent (e.g., 6.0 for 6%, 8.333 for 1:12) */
    designSlopePct: number;
    /** Transverse cross slope in percent (e.g., 0% indoor, 1.5% outdoor drainage) */
    crossSlopePct: number;
    /** Clear width between handrails / curbs w_net (mm) */
    clearWidthMm: number;
    /** Provided landing clear length in direction of travel L_landing (mm) */
    landingLengthMm: number;
    /** Whether the ramp includes a 180° turn at intermediate landing */
    has180DegreeTurn: boolean;
    /** Provided turning landing width perpendicular to travel w_turning (mm) */
    turningLandingWidthMm: number;
    /** Top handrail height above ramp surface (mm) */
    handrailHeightMm: number;
    /** Edge protection / wheel curb height (mm) */
    edgeCurbHeightMm: number;
}

export interface RampComplianceCheck {
    id: string;
    parameter: string;
    actualValue: string;
    limitRule: string;
    passed: boolean;
}

export interface RampCalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface AccessibleRampResult {
    countryProfile: RampStandardProfile;
    standardCitation: string;
    /** Pure Geometry & Run Segmentation */
    slopeRatioOneInX: number; // e.g. 12.0 for 8.333%, 16.67 for 6%
    slopeAngleDeg: number;
    totalNetRampHorizontalLengthMm: number;
    maxAllowedSingleRunRiseMm: number;
    maxAllowedSingleRunLengthMm: number;
    requiredRampRunCount: number;
    requiredIntermediateLandingCount: number;
    singleRunRiseMm: number;
    singleRunHorizontalLengthMm: number;
    totalStructureHorizontalLengthMm: number; // runs + intermediate + top/bottom landings (walking route)
    planFootprintLengthMm: number; // bounding length in plan view (straight route vs folded switchback)
    planFootprintWidthMm: number; // bounding width in plan view
    handrailsRequired: boolean;
    /** Normative Compliance Checks */
    checks: RampComplianceCheck[];
    isOverallCompliant: boolean;
    calculationSteps: RampCalculationStep[];
    assumptions: string[];
    invalidityConditions: string[];
}

interface NormativeRampLimits {
    maxRunningSlopePct: number;
    maxCrossSlopePct: number;
    minClearWidthMm: number;
    maxSingleRunRiseMm: number;
    maxSingleRunLengthMm: number;
    minStraightLandingLengthMm: number;
    minTurningLandingWidthMm: number;
    minHandrailHeightMm: number;
    maxHandrailHeightMm: number;
    minEdgeCurbHeightMm: number;
    handrailRiseThresholdMm: number;
}

function getNormativeRampLimits(
    profile: RampStandardProfile,
    totalVerticalRiseMm: number
): NormativeRampLimits {
    if (profile === 'US_ADA_2010_405') {
        // 2010 ADA Standards Chapter 4 § 405.2–405.9 & § 505.4
        return {
            maxRunningSlopePct: (1 / 12) * 100, // 8.3333% (1:12)
            maxCrossSlopePct: (1 / 48) * 100, // 2.0833% (1:48)
            minClearWidthMm: 915, // 36 in between handrails (§ 405.5)
            maxSingleRunRiseMm: 760, // 30 in max rise per run (§ 405.6)
            maxSingleRunLengthMm: 9144, // 30 ft @ 1:12
            minStraightLandingLengthMm: 1525, // 60 in (§ 405.7.3)
            minTurningLandingWidthMm: 1525, // 60 in × 60 in (§ 405.7.4)
            minHandrailHeightMm: 865, // 34 in (§ 505.4)
            maxHandrailHeightMm: 965, // 38 in (§ 505.4)
            minEdgeCurbHeightMm: 50, // 2 in curb / barrier (§ 405.9.2)
            handrailRiseThresholdMm: 150 // 6 in (§ 405.8)
        };
    }

    if (profile === 'DE_DIN_18040_1_2010') {
        // DIN 18040-1:2010-10 Abschnitt 4.3.7 Rampen
        return {
            maxRunningSlopePct: 6.0, // max 6% Längsneigung
            maxCrossSlopePct: 0.0, // 0% Querneigung
            minClearWidthMm: 1200, // >= 120 cm nutzbare Laufbreite
            maxSingleRunRiseMm: 360, // 6% × 6000 mm = 360 mm per 6 m run
            maxSingleRunLengthMm: 6000, // max 6.0 m before Zwischenpodest
            minStraightLandingLengthMm: 1500, // >= 150 cm Zwischenpodest / Bewegungsfläche
            minTurningLandingWidthMm: 1500, // >= 150 cm × 150 cm
            minHandrailHeightMm: 850, // 85 cm .. 90 cm beidseitig
            maxHandrailHeightMm: 900,
            minEdgeCurbHeightMm: 100, // >= 10 cm Radabweiser
            handrailRiseThresholdMm: 0 // always required on DIN 18040-1 ramps
        };
    }

    // TR_TS_9111_PAIY (TS 9111:2011 & Planlı Alanlar İmar Yönetmeliği Md. 33)
    // Slope limit depends on total vertical elevation difference ΔH:
    // ΔH <= 150 mm -> max 10% (1:10); 150 < ΔH <= 500 mm -> max 8% (1:12.5); ΔH > 500 mm -> max 6% (TS 9111)
    const maxSlopeByRise =
        totalVerticalRiseMm <= 150 ? 10.0 : totalVerticalRiseMm <= 500 ? 8.0 : 6.0;
    return {
        maxRunningSlopePct: maxSlopeByRise,
        maxCrossSlopePct: 2.0,
        minClearWidthMm: 1000, // min 100 cm net genişlik
        maxSingleRunRiseMm: 540, // 6% × 9000 mm = 540 mm
        maxSingleRunLengthMm: 9000, // max 9.0 m tek kol yatay uzunluğu (dinlenme sahanlığı zorunlu)
        minStraightLandingLengthMm: 1500, // min 150 cm sahanlık boyu
        minTurningLandingWidthMm: 1500, // min 150 cm × 150 cm manevra sahanlığı
        minHandrailHeightMm: 850, // üst küpeşte 850–950 mm (ikinci seviye 700 mm)
        maxHandrailHeightMm: 950,
        minEdgeCurbHeightMm: 50, // min 50 mm koruma bordürü
        handrailRiseThresholdMm: 150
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

export class AccessibleRampEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-011';

    static calculate(input: AccessibleRampInput): {
        result: AccessibleRampResult;
        metadata: EngineMetadata;
    } {
        // 1. Strict Domain & Boundary Validation
        if (!Number.isFinite(input.totalVerticalRiseMm) || input.totalVerticalRiseMm <= 0) {
            throw new Error('Total vertical rise (ΔH) must be strictly greater than 0 mm.');
        }
        if (!Number.isFinite(input.designSlopePct) || input.designSlopePct <= 0 || input.designSlopePct > 25) {
            throw new Error('Design longitudinal slope must be in the interval (0%, 25%].');
        }
        if (!Number.isFinite(input.crossSlopePct) || input.crossSlopePct < 0) {
            throw new Error('Cross slope cannot be negative.');
        }
        if (!Number.isFinite(input.clearWidthMm) || input.clearWidthMm <= 0) {
            throw new Error('Ramp clear width (w_net) must be strictly greater than 0 mm.');
        }
        if (!Number.isFinite(input.landingLengthMm) || input.landingLengthMm <= 0) {
            throw new Error('Landing length must be strictly greater than 0 mm.');
        }
        if (!Number.isFinite(input.turningLandingWidthMm) || input.turningLandingWidthMm <= 0) {
            throw new Error('Turning landing width must be strictly greater than 0 mm.');
        }
        if (input.handrailHeightMm <= 0 || input.edgeCurbHeightMm < 0) {
            throw new Error('Handrail height must be > 0 mm and edge curb height must be >= 0 mm.');
        }

        // 2. Pure Ramp Geometry & Automatic Run Segmentation
        const limits = getNormativeRampLimits(input.countryProfile, input.totalVerticalRiseMm);
        const slopeDecimal = input.designSlopePct / 100;
        const slopeRatioOneInX = Number((100 / input.designSlopePct).toFixed(2));
        const slopeAngleDeg = Number(((Math.atan(slopeDecimal) * 180) / Math.PI).toFixed(2));

        const totalNetRampHorizontalLengthMm = Number(
            (input.totalVerticalRiseMm / slopeDecimal).toFixed(1)
        );

        // Determine required number of ramp runs to satisfy BOTH max single-run vertical rise AND max single-run horizontal length
        const runsByRise = Math.ceil(input.totalVerticalRiseMm / limits.maxSingleRunRiseMm);
        const runsByLength = Math.ceil(
            totalNetRampHorizontalLengthMm / limits.maxSingleRunLengthMm
        );
        const requiredRampRunCount = Math.max(1, runsByRise, runsByLength);
        const requiredIntermediateLandingCount = Math.max(0, requiredRampRunCount - 1);

        const singleRunRiseMm = Number(
            (input.totalVerticalRiseMm / requiredRampRunCount).toFixed(1)
        );
        const singleRunHorizontalLengthMm = Number(
            (totalNetRampHorizontalLengthMm / requiredRampRunCount).toFixed(1)
        );

        // Total horizontal footprint including top, bottom, and intermediate landings (walking route)
        const totalLandingCount = requiredIntermediateLandingCount + 2;
        const totalStructureHorizontalLengthMm = Number(
            (
                totalNetRampHorizontalLengthMm +
                totalLandingCount * input.landingLengthMm
            ).toFixed(1)
        );

        // Plan footprint bounding dimensions:
        // In straight layout, bounding length = totalStructureHorizontalLengthMm.
        // In switchback (180° turn) layout, the ramp runs are side-by-side, so bounding length is:
        // singleRunHorizontalLengthMm + top/bottom landingLengthMm + turningLandingWidthMm
        const planFootprintLengthMm = input.has180DegreeTurn
            ? Number(
                  (
                      singleRunHorizontalLengthMm +
                      input.landingLengthMm +
                      input.turningLandingWidthMm
                  ).toFixed(1)
              )
            : totalStructureHorizontalLengthMm;

        const planFootprintWidthMm = input.has180DegreeTurn
            ? Number(
                  Math.max(input.turningLandingWidthMm, 2 * input.clearWidthMm + 200).toFixed(1)
              )
            : Number((input.clearWidthMm + 100).toFixed(1));

        const handrailsRequired = input.totalVerticalRiseMm > limits.handrailRiseThresholdMm;

        // 3. Normative Code Verification Checks
        const checks: RampComplianceCheck[] = [
            {
                id: 'CHK-SLOPE',
                parameter: 'Boyuna Rampa Eğimi (s)',
                actualValue: `%${input.designSlopePct.toFixed(2)} (1:${slopeRatioOneInX})`,
                limitRule: `s ≤ %${limits.maxRunningSlopePct.toFixed(2)} (1:${(100 / limits.maxRunningSlopePct).toFixed(1)})`,
                passed: input.designSlopePct <= limits.maxRunningSlopePct + 1e-3
            },
            {
                id: 'CHK-CROSS-SLOPE',
                parameter: 'Enine Eğim (s_enine)',
                actualValue: `%${input.crossSlopePct.toFixed(2)}`,
                limitRule: `s_enine ≤ %${limits.maxCrossSlopePct.toFixed(2)}`,
                passed: input.crossSlopePct <= limits.maxCrossSlopePct + 1e-3
            },
            {
                id: 'CHK-WIDTH',
                parameter: 'Küpeşteler Arası Net Genişlik (w_net)',
                actualValue: `${input.clearWidthMm.toFixed(0)} mm`,
                limitRule: `w_net ≥ ${limits.minClearWidthMm} mm`,
                passed: input.clearWidthMm >= limits.minClearWidthMm - 1e-3
            },
            {
                id: 'CHK-RUN-RISE',
                parameter: 'Tek Kol Kot Farkı ve Uzunluğu',
                actualValue: `Δh_kol = ${singleRunRiseMm} mm, L_kol = ${singleRunHorizontalLengthMm} mm`,
                limitRule: `Δh ≤ ${limits.maxSingleRunRiseMm} mm, L ≤ ${limits.maxSingleRunLengthMm} mm`,
                passed:
                    singleRunRiseMm <= limits.maxSingleRunRiseMm + 1e-1 &&
                    singleRunHorizontalLengthMm <= limits.maxSingleRunLengthMm + 1
            },
            {
                id: 'CHK-LANDING',
                parameter: 'Sahanlık Boyu (L_sahanlık)',
                actualValue: `${input.landingLengthMm.toFixed(0)} mm`,
                limitRule: `L_sahanlık ≥ ${limits.minStraightLandingLengthMm} mm`,
                passed: input.landingLengthMm >= limits.minStraightLandingLengthMm - 1e-3
            },
            {
                id: 'CHK-TURNING',
                parameter: '180° Dönüş Sahanlığı Genişliği',
                actualValue: input.has180DegreeTurn
                    ? `${input.turningLandingWidthMm.toFixed(0)} mm`
                    : 'Düz Kol (Dönüş Yok)',
                limitRule: input.has180DegreeTurn
                    ? `w_dönüş ≥ ${limits.minTurningLandingWidthMm} mm`
                    : 'Uygulanmaz',
                passed:
                    !input.has180DegreeTurn ||
                    input.turningLandingWidthMm >= limits.minTurningLandingWidthMm - 1e-3
            },
            {
                id: 'CHK-HANDRAIL-CURB',
                parameter: 'Küpeşte Yüksekliği & Tekerlek Bordürü',
                actualValue: `h_küp = ${input.handrailHeightMm} mm, h_bordür = ${input.edgeCurbHeightMm} mm`,
                limitRule: `${limits.minHandrailHeightMm}–${limits.maxHandrailHeightMm} mm, bordür ≥ ${limits.minEdgeCurbHeightMm} mm`,
                passed:
                    (!handrailsRequired ||
                        (input.handrailHeightMm >= limits.minHandrailHeightMm - 1e-3 &&
                            input.handrailHeightMm <= limits.maxHandrailHeightMm + 1e-3)) &&
                    input.edgeCurbHeightMm >= limits.minEdgeCurbHeightMm - 1e-3
            }
        ];

        const isOverallCompliant = checks.every((c) => c.passed);

        const standardCitations: Record<RampStandardProfile, string> = {
            US_ADA_2010_405:
                '2010 ADA Standards for Accessible Design — Chapter 4 Section 405 (Ramps) & Section 505 (Handrails)',
            TR_TS_9111_PAIY:
                'TS 9111:2011 & Planlı Alanlar İmar Yönetmeliği Md. 33 (Erişilebilir Rampa Eğim, Kol ve Sahanlık Kuralları)',
            DE_DIN_18040_1_2010:
                'DIN 18040-1:2010-10 Abschnitt 4.3.7 (Barrierefreies Bauen — Rampen: max. 6 %, L_max ≤ 6.0 m, Radabweiser ≥ 10 cm)'
        };

        const calculationSteps: RampCalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Toplam Net Rampa Yatay İzdüşüm Boyu (L_net)',
                formula: 'L_net = ΔH / (s / 100)',
                substitution: `${input.totalVerticalRiseMm} / (${input.designSlopePct} / 100)`,
                value: totalNetRampHorizontalLengthMm,
                unit: 'mm'
            },
            {
                stepNumber: 2,
                label: 'Zorunlu Rampa Kolu Sayısı (n_kol)',
                formula: 'n_kol = max(ceil(ΔH / Δh_max), ceil(L_net / L_kol_max))',
                substitution: `max(ceil(${input.totalVerticalRiseMm} / ${limits.maxSingleRunRiseMm}), ceil(${totalNetRampHorizontalLengthMm} / ${limits.maxSingleRunLengthMm}))`,
                value: requiredRampRunCount,
                unit: `kol (${requiredIntermediateLandingCount} ara sahanlık)`
            },
            {
                stepNumber: 3,
                label: 'Tek Rampa Kolu Kot Farkı (Δh_kol)',
                formula: 'Δh_kol = ΔH / n_kol',
                substitution: `${input.totalVerticalRiseMm} / ${requiredRampRunCount}`,
                value: singleRunRiseMm,
                unit: 'mm'
            },
            {
                stepNumber: 4,
                label: 'Tek Rampa Kolu Yatay Boyu (L_kol)',
                formula: 'L_kol = L_net / n_kol',
                substitution: `${totalNetRampHorizontalLengthMm} / ${requiredRampRunCount}`,
                value: singleRunHorizontalLengthMm,
                unit: 'mm'
            },
            {
                stepNumber: 5,
                label: 'Sahanlıklar Dahil Doğrusal Güzergâh Boyu (L_güzergâh)',
                formula: 'L_güzergâh = L_net + (n_ara_sahanlık + 2) × L_sahanlık',
                substitution: `${totalNetRampHorizontalLengthMm} + (${requiredIntermediateLandingCount} + 2) × ${input.landingLengthMm}`,
                value: totalStructureHorizontalLengthMm,
                unit: 'mm'
            },
            {
                stepNumber: 6,
                label: input.has180DegreeTurn
                    ? 'Kat Planı Oturum Boyu (180° U Dönüşlü Bounding Box)'
                    : 'Kat Planı Oturum Boyu (Doğrusal Güzergâh)',
                formula: input.has180DegreeTurn
                    ? 'L_plan = L_kol + L_üst_sahanlık + L_dönüş_sahanlığı'
                    : 'L_plan = L_güzergâh',
                substitution: input.has180DegreeTurn
                    ? `${singleRunHorizontalLengthMm} + ${input.landingLengthMm} + ${input.turningLandingWidthMm}`
                    : `${totalStructureHorizontalLengthMm}`,
                value: planFootprintLengthMm,
                unit: 'mm'
            }
        ];

        const assumptions: string[] = [
            'Rampa boyuna eğiminin (s) her rampa kolu boyunca sabit olduğu ve sahanlıkların yatay (eğim ≤ %2 drenaj sınırı içinde) teşkil edildiği varsayılmıştır.',
            'Net genişlik (w_net) duvar yüzeyleri arasındaki kaba açıklık değil, karşılıklı küpeşte iç yüzeyleri arasındaki serbest geçiş genişliğidir.',
            'Kapsam ayrımı: Bu modül (NEW-011) yalnızca erişilebilir rampa geometrisini denetler; erişilebilir otopark kontenjanı (ADA §208.2 / TR Otopark Yön.) NEW-253 modülüne aittir.'
        ];

        const invalidityConditions: string[] = [
            'Boyuna eğimi %5.0 (1:20) değerinin altında olan yürüyüş yolları ADA 2010 §403 kapsamında "rampa" (ramp) değil "eğimli yürüyüş yolu" (walking surface) olarak sınıflandırılır.',
            'Sahanlık alanında kapı açılış kanadı (door swing) tekerlekli sandalye manevra dairesini (1500 mm × 1500 mm / 60 in × 60 in) daraltıyorsa sahanlık boyu geçersiz olur.',
            'Kavisli (curved) rampalarda iç yarıçap boyunca eğim artışı ve enine süper-elevasyon oluştuğundan doğrusal rampa formülleri doğrudan kullanılamaz.'
        ];

        const warnings = checks
            .filter((c) => !c.passed)
            .map((c) => `${c.parameter} (${c.actualValue}) mevzuat sınırını sağlamıyor (${c.limitRule}).`);

        const result: AccessibleRampResult = {
            countryProfile: input.countryProfile,
            standardCitation: standardCitations[input.countryProfile],
            slopeRatioOneInX,
            slopeAngleDeg,
            totalNetRampHorizontalLengthMm,
            maxAllowedSingleRunRiseMm: limits.maxSingleRunRiseMm,
            maxAllowedSingleRunLengthMm: limits.maxSingleRunLengthMm,
            requiredRampRunCount,
            requiredIntermediateLandingCount,
            singleRunRiseMm,
            singleRunHorizontalLengthMm,
            totalStructureHorizontalLengthMm,
            planFootprintLengthMm,
            planFootprintWidthMm,
            handrailsRequired,
            checks,
            isOverallCompliant,
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-011-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'AccessibleRamp',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            methodologyType: 'normative',
            standardReference: standardCitations[input.countryProfile],
            methodologyCitation: 'US ADA 2010 Ch. 4 § 405 / TR TS 9111:2011 & PAİY Md. 33 / DE DIN 18040-1:2010',
            assumptions,
            validationStatus: isOverallCompliant ? 'success' : 'error',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
