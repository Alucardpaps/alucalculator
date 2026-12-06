/**
 * src/modules/civil/FarTaksKaks/engine.ts
 *
 * Canonical ID: NEW-002 (G3-A Architectural Package)
 * Module: Emsal / TAKS / KAKS Senaryo Hesabı (FAR / Lot Coverage & Zoning Scenario Engine)
 *
 * Normative Methodology Tier 1 Citations:
 * - TR_PAIY_2026_KONSOLIDE: Planlı Alanlar İmar Yönetmeliği Md. 5, Md. 20, Md. 21, Md. 22
 *   (RG: 03.07.2017/30113 + RG: 01.07.2026/33297 Değişikliği Konsolide + Yürürlük/Geçiş Hükümleri + Belediye Uygulama İmar Planı Plan Notları Override)
 * - DE_BAUNVO_2023: Baunutzungsverordnung (BauNVO) §§ 16–21a (GRZ Grundflächenzahl incl. § 19 Abs. 4 50% / 0.8 cap, GFZ Geschossflächenzahl)
 * - US_IBC_ZONING_FAR: US Municipal Zoning / IBC 2024 (Floor Area Ratio FAR & Lot Coverage Ratio LCR)
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type ZoningStandardProfile =
    | 'TR_PAIY_2026_KONSOLIDE'
    | 'DE_BAUNVO_2023'
    | 'US_IBC_ZONING_FAR';

export type TrEffectiveDateRegime =
    | 'POST_2026_07_01_33297'
    | 'PRE_2026_07_01_TRANSITIONAL';

export type ExemptionRegulatoryCategory =
    | 'CAPPED_30_PERCENT'        // %30 sınırına tabi muaf alan (PAİY Md. 5/8-b, Md. 22)
    | 'STATUTORY_FULLY_EXEMPT'   // %30 sınırının dışında kalan, şartlı / kanuni tam muaf alan (PAİY Md. 5/8-a, Md. 22)
    | 'COUNTABLE_INCLUDED'       // Emsale dahil alan (asıl bağımsız bölüm ve iskân edilen piyesler)
    | 'REJECTED_NON_COMPLIANT';  // Şartları sağlanmadığı için muafiyeti reddedilen / emsale eklenen alan

export interface ExemptionScheduleItem {
    id: string;
    label: string;
    areaM2: number;
    category: ExemptionRegulatoryCategory;
    legalCitation: string;
    conditionFulfilled: boolean;
    conditionNote?: string;
}

export interface RegulatoryExemptionCategorySummary {
    category: ExemptionRegulatoryCategory;
    label: string;
    totalAreaM2: number;
    statutoryBasis: string;
    description: string;
}

export interface MunicipalityPlanNotesOverride {
    enabled: boolean;
    municipalityName?: string;
    /** Overrides the standard 30% emsal harici cap ratio (0..1) if specified in local plan notes */
    customExemptionCapRatio?: number;
    /** Additional local plan note bonus or deduction factor on KAKS */
    localKaksBonusRatio?: number;
}

export interface FarTaksKaksInput {
    countryProfile: ZoningStandardProfile;
    effectiveDateRegime: TrEffectiveDateRegime;
    /** Gross cadastral parcel area before public deductions (m²) */
    cadastralParcelAreaM2: number;
    /** Road / green / DOP public cession area (terk miktarı, m²) */
    publicDeductionAreaM2: number;
    /** Proposed ground floor footprint area (A_taban, m²) */
    groundFootprintAreaM2: number;
    /** Footprint-exempt ground elements (TR TAKS harici / DE BauNVO §19(4) ancillary driveways/garages, m²) */
    footprintExemptOrAncillaryM2: number;
    /** Total proposed gross construction area across all floors (m²) */
    totalGrossConstructionAreaM2: number;
    /** Clause-level fully exempt floor areas (fire escape stairs/lobbies, elevator shafts, mandatory shelter/parking, m²) */
    fullExemptAreasM2: number;
    /** Candidate floor areas subject to the 30% emsal exemption cap (Md. 22 %30 tavanına tabi emsal harici alanlar, m²) */
    capped30PercentCandidateAreasM2: number;
    /** Maximum permitted TAKS / GRZ / LCR (0 < maxTaks <= 1.0) */
    maxAllowedTaks: number;
    /** Maximum permitted KAKS / Emsal / GFZ / FAR (maxKaks > 0) */
    maxAllowedKaks: number;
    /** Optional municipality plan notes override */
    municipalityPlanNotesOverride?: MunicipalityPlanNotesOverride;
    /** Optional itemized schedule of floor areas with explicit statutory classifications (PAİY Md. 5/8 & Md. 22) */
    exemptionSchedule?: ExemptionScheduleItem[];
}

export interface ZoningCalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface FarTaksKaksResult {
    countryProfile: ZoningStandardProfile;
    effectiveDateRegime: TrEffectiveDateRegime;
    standardCitation: string;
    netParcelAreaM2: number;
    maxAllowedFootprintM2: number;
    effectiveFootprintM2: number;
    calculatedTaks: number;
    taksUtilizationPct: number;
    isTaksCompliant: boolean;
    /** DE BauNVO §19(4) GRZ II (including ancillary structures) */
    bauNvoGrz2?: number;
    bauNvoGrz2Limit?: number;
    isBauNvoGrz2Compliant: boolean;
    /** Emsal / KAKS / GFZ / FAR metrics */
    effectiveKaksMax: number;
    maxAllowedEmsalAreaM2: number;
    appliedExemptionCapRatio: number;
    maxAllowed30PercentExemptionM2: number;
    accepted30PercentExemptionM2: number;
    unacceptedExcessExemptionM2: number;
    netCountableEmsalAreaM2: number;
    calculatedKaks: number;
    kaksUtilizationPct: number;
    remainingEmsalCapacityM2: number;
    isKaksCompliant: boolean;
    estimatedStoreyEquivalent: number;
    isOverallCompliant: boolean;
    /** Technical preliminary evaluation label (Ön imar değerlendirme etiketi) */
    zoningEvaluationStatusLabel: string;
    legalDisclaimer: string;
    /** Regulatory 4-way classification summary per PAİY Md. 5/8 & Md. 22 */
    exemptionClassificationSummary: RegulatoryExemptionCategorySummary[];
    calculationSteps: ZoningCalculationStep[];
    assumptions: string[];
    invalidityConditions: string[];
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

export class FarTaksKaksEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-002';

    static calculate(input: FarTaksKaksInput): {
        result: FarTaksKaksResult;
        metadata: EngineMetadata;
    } {
        // 1. Domain & Boundary Validation
        if (!Number.isFinite(input.cadastralParcelAreaM2) || input.cadastralParcelAreaM2 <= 0) {
            throw new Error('Cadastral parcel area must be strictly greater than 0 m².');
        }
        if (input.publicDeductionAreaM2 < 0) {
            throw new Error('Public deduction / cession area (terk miktarı) cannot be negative.');
        }
        const netParcelAreaM2 = Number(
            (input.cadastralParcelAreaM2 - input.publicDeductionAreaM2).toFixed(3)
        );
        if (netParcelAreaM2 <= 0) {
            throw new Error(
                `Net parcel area after public deductions (${netParcelAreaM2.toFixed(2)} m²) must be strictly greater than 0 m².`
            );
        }
        if (input.maxAllowedTaks <= 0 || input.maxAllowedTaks > 1.0) {
            throw new Error('Maximum allowed TAKS / GRZ / LCR must be in the interval (0, 1.0].');
        }
        if (input.maxAllowedKaks <= 0) {
            throw new Error('Maximum allowed KAKS / GFZ / FAR must be strictly greater than 0.');
        }
        if (
            input.groundFootprintAreaM2 <= 0 ||
            input.footprintExemptOrAncillaryM2 < 0 ||
            input.totalGrossConstructionAreaM2 <= 0 ||
            input.fullExemptAreasM2 < 0 ||
            input.capped30PercentCandidateAreasM2 < 0
        ) {
            throw new Error(
                'Footprint and construction areas must be positive, and exemption components cannot be negative.'
            );
        }
        if (input.fullExemptAreasM2 >= input.totalGrossConstructionAreaM2) {
            throw new Error(
                'Fully exempt areas cannot equal or exceed total gross construction area.'
            );
        }

        // 2. Effective KAKS & Exemption Cap Configuration
        const override = input.municipalityPlanNotesOverride;
        const bonusRatio =
            override?.enabled && override.localKaksBonusRatio ? override.localKaksBonusRatio : 0;
        const effectiveKaksMax = Number((input.maxAllowedKaks * (1 + bonusRatio)).toFixed(4));
        const maxAllowedEmsalAreaM2 = Number((netParcelAreaM2 * effectiveKaksMax).toFixed(3));

        // Under TR PAİY Md. 22 (01.07.2026/33297 konsolide), capped emsal exemptions are limited to 30% of max allowed emsal area (unless overridden by municipality plan notes).
        const defaultCapRatio =
            input.countryProfile === 'TR_PAIY_2026_KONSOLIDE'
                ? input.effectiveDateRegime === 'POST_2026_07_01_33297'
                    ? 0.30
                    : 0.30
                : 0.0;
        const appliedExemptionCapRatio =
            override?.enabled && typeof override.customExemptionCapRatio === 'number'
                ? Math.max(0, Math.min(1, override.customExemptionCapRatio))
                : defaultCapRatio;

        // 3. Footprint / TAKS / GRZ / LCR Calculation
        const maxAllowedFootprintM2 = Number((netParcelAreaM2 * input.maxAllowedTaks).toFixed(3));
        const effectiveFootprintM2 =
            input.countryProfile === 'TR_PAIY_2026_KONSOLIDE'
                ? Number(
                      Math.max(
                          0,
                          input.groundFootprintAreaM2 - input.footprintExemptOrAncillaryM2
                      ).toFixed(3)
                  )
                : Number(input.groundFootprintAreaM2.toFixed(3));

        const calculatedTaks = Number((effectiveFootprintM2 / netParcelAreaM2).toFixed(4));
        const taksUtilizationPct = Number(
            ((calculatedTaks / input.maxAllowedTaks) * 100).toFixed(2)
        );
        const isTaksCompliant = calculatedTaks <= input.maxAllowedTaks + 1e-6;

        // DE BauNVO § 19 Abs. 4 GRZ II check (main footprint + ancillary structures <= min(1.5 * GRZ_max, 0.80))
        let bauNvoGrz2: number | undefined;
        let bauNvoGrz2Limit: number | undefined;
        let isBauNvoGrz2Compliant = true;
        if (input.countryProfile === 'DE_BAUNVO_2023') {
            const totalSealedM2 =
                input.groundFootprintAreaM2 + input.footprintExemptOrAncillaryM2;
            bauNvoGrz2 = Number((totalSealedM2 / netParcelAreaM2).toFixed(4));
            bauNvoGrz2Limit = Number(Math.min(input.maxAllowedTaks * 1.5, 0.8).toFixed(4));
            isBauNvoGrz2Compliant = bauNvoGrz2 <= bauNvoGrz2Limit + 1e-6;
        }

        // 4. Floor Area / KAKS / Emsal / GFZ / FAR Calculation with Regulatory 4-Way Classification
        let scheduleCappedCandidateM2 = 0;
        let scheduleFullExemptM2 = 0;
        let scheduleRejectedM2 = 0;

        if (input.exemptionSchedule && input.exemptionSchedule.length > 0) {
            for (const item of input.exemptionSchedule) {
                if (!item.conditionFulfilled || item.category === 'REJECTED_NON_COMPLIANT') {
                    scheduleRejectedM2 += item.areaM2;
                } else if (item.category === 'STATUTORY_FULLY_EXEMPT') {
                    scheduleFullExemptM2 += item.areaM2;
                } else if (item.category === 'CAPPED_30_PERCENT') {
                    scheduleCappedCandidateM2 += item.areaM2;
                }
            }
        }

        const effectiveFullExemptM2 = Number(
            (
                (input.exemptionSchedule && input.exemptionSchedule.length > 0)
                    ? scheduleFullExemptM2
                    : input.fullExemptAreasM2
            ).toFixed(3)
        );

        const effectiveCappedCandidateM2 = Number(
            (
                (input.exemptionSchedule && input.exemptionSchedule.length > 0)
                    ? scheduleCappedCandidateM2
                    : input.capped30PercentCandidateAreasM2
            ).toFixed(3)
        );

        const maxAllowed30PercentExemptionM2 = Number(
            (maxAllowedEmsalAreaM2 * appliedExemptionCapRatio).toFixed(3)
        );
        const accepted30PercentExemptionM2 = Number(
            Math.min(
                effectiveCappedCandidateM2,
                maxAllowed30PercentExemptionM2
            ).toFixed(3)
        );
        const unacceptedExcessExemptionM2 = Number(
            Math.max(
                0,
                effectiveCappedCandidateM2 - maxAllowed30PercentExemptionM2
            ).toFixed(3)
        );

        const totalRejectedM2 = Number(
            (unacceptedExcessExemptionM2 + scheduleRejectedM2).toFixed(3)
        );

        const netCountableEmsalAreaM2 = Number(
            Math.max(
                0,
                input.totalGrossConstructionAreaM2 -
                    effectiveFullExemptM2 -
                    accepted30PercentExemptionM2
            ).toFixed(3)
        );

        const calculatedKaks = Number((netCountableEmsalAreaM2 / netParcelAreaM2).toFixed(4));
        const kaksUtilizationPct = Number(
            ((calculatedKaks / effectiveKaksMax) * 100).toFixed(2)
        );
        const remainingEmsalCapacityM2 = Number(
            (maxAllowedEmsalAreaM2 - netCountableEmsalAreaM2).toFixed(3)
        );
        const isKaksCompliant = calculatedKaks <= effectiveKaksMax + 1e-6;

        const estimatedStoreyEquivalent =
            effectiveFootprintM2 > 0
                ? Number((netCountableEmsalAreaM2 / effectiveFootprintM2).toFixed(2))
                : 0;

        const isOverallCompliant =
            isTaksCompliant && isKaksCompliant && isBauNvoGrz2Compliant;

        const standardCitations: Record<ZoningStandardProfile, string> = {
            TR_PAIY_2026_KONSOLIDE:
                'Planlı Alanlar İmar Yönetmeliği Md. 5, 20, 21, 22 (RG: 03.07.2017/30113 + RG: 01.07.2026/33297 Değişikliği Konsolide)',
            DE_BAUNVO_2023:
                'Baunutzungsverordnung (BauNVO) §§ 16–21a (GRZ I / GRZ II § 19 Abs. 4 & GFZ § 20)',
            US_IBC_ZONING_FAR:
                'US Municipal Zoning Code & IBC 2024 Chapter 5 (Floor Area Ratio FAR & Lot Coverage Ratio LCR)'
        };

        const exemptionClassificationSummary: RegulatoryExemptionCategorySummary[] = [
            {
                category: 'CAPPED_30_PERCENT',
                label: '%30 Sınırına Tabi Muaf Alanlar',
                totalAreaM2: accepted30PercentExemptionM2,
                statutoryBasis: 'PAİY Md. 5/8-b & Md. 22',
                description:
                    'Açık balkonlar, zemin terasları, kat holleri ve ortak sirkülasyon alanları (emsal hakkının azami %30\'u ile sınırlı).'
            },
            {
                category: 'STATUTORY_FULLY_EXEMPT',
                label: '%30 Sınırı Dışındaki Kanuni Tam / Şartlı Muaf Alanlar',
                totalAreaM2: effectiveFullExemptM2,
                statutoryBasis: 'PAİY Md. 5/8-a & Md. 22',
                description:
                    'Zorunlu yangın merdivenleri, yangın güvenlik holleri, asgari sığınak, bodrum otoparkları, trafo, su deposu ve jeneratör gibi zorunlu tesisat alanları.'
            },
            {
                category: 'COUNTABLE_INCLUDED',
                label: 'Emsale Dahil Net İnşaat Alanı',
                totalAreaM2: netCountableEmsalAreaM2,
                statutoryBasis: 'PAİY Md. 5/1, Md. 21 & Md. 22',
                description:
                    'Bağımsız bölümler, iskân edilebilir piyesler ve muafiyet şartlarını taşımayan mekanlar.'
            },
            {
                category: 'REJECTED_NON_COMPLIANT',
                label: 'Muafiyet Şartı Sağlanmayan / Tavan Aşımı Nedeniyle Emsale Eklenen Alan',
                totalAreaM2: totalRejectedM2,
                statutoryBasis: 'PAİY Md. 5/8 son fıkra',
                description:
                    '%30 tavanını aşan kısım veya mevzuat şartlarını sağlamayan mahaller muafiyetten çıkarılıp emsale dahil edilmiştir.'
            }
        ];

        const calculationSteps: ZoningCalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Net İmar Parseli Alanı (A_net_parsel)',
                formula: 'A_net_parsel = A_kadastral - A_terk',
                substitution: `${input.cadastralParcelAreaM2.toFixed(2)} - ${input.publicDeductionAreaM2.toFixed(2)}`,
                value: netParcelAreaM2,
                unit: 'm²'
            },
            {
                stepNumber: 2,
                label: 'TAKS / Taban Oturumu Denetimi',
                formula: 'TAKS_hesap = A_taban_net / A_net_parsel',
                substitution: `${effectiveFootprintM2.toFixed(2)} / ${netParcelAreaM2.toFixed(2)}`,
                value: calculatedTaks,
                unit: `oran (Maks: ${input.maxAllowedTaks})`
            },
            {
                stepNumber: 3,
                label: 'Maksimum Emsale Esas İnşaat Hakkı (A_emsal_max)',
                formula: 'A_emsal_max = A_net_parsel × KAKS_max',
                substitution: `${netParcelAreaM2.toFixed(2)} × ${effectiveKaksMax}`,
                value: maxAllowedEmsalAreaM2,
                unit: 'm²'
            },
            {
                stepNumber: 4,
                label: 'PAİY Md. 5/8-b & Md. 22 %30 Muafiyet Tavanı (A_tavan_30)',
                formula: 'A_tavan_30 = κ_tavan × A_emsal_max',
                substitution: `${(appliedExemptionCapRatio * 100).toFixed(0)}% × ${maxAllowedEmsalAreaM2.toFixed(2)}`,
                value: maxAllowed30PercentExemptionM2,
                unit: 'm²'
            },
            {
                stepNumber: 5,
                label: 'Tavana Tabi Emsal Harici Kabul ve Tavan Aşımı Reddi',
                formula: 'A_kabul_30 = min(A_aday_30, A_tavan_30); A_aşan = max(0, A_aday_30 - A_tavan_30)',
                substitution: `min(${effectiveCappedCandidateM2.toFixed(2)}, ${maxAllowed30PercentExemptionM2.toFixed(2)}) -> Aşan: ${unacceptedExcessExemptionM2.toFixed(2)} m²`,
                value: accepted30PercentExemptionM2,
                unit: 'm²'
            },
            {
                stepNumber: 6,
                label: 'Net Emsale Dahil Alan ve Gerçekleşen KAKS',
                formula: 'A_emsal_net = A_toplam - A_tam_muaf - A_kabul_30',
                substitution: `${input.totalGrossConstructionAreaM2.toFixed(2)} - ${effectiveFullExemptM2.toFixed(2)} - ${accepted30PercentExemptionM2.toFixed(2)}`,
                value: netCountableEmsalAreaM2,
                unit: `m² (KAKS = ${calculatedKaks})`
            }
        ];

        const legalDisclaimer =
            'UYARI: Bu hesaplama teknik ön etüt amaçlıdır; ilgili belediyenin onaylı 1/1000 Uygulama İmar Planı Plan Notları, İmar Durum Belgesi ve resmî yapı ruhsatı incelemesi yerine geçmez.';

        const zoningEvaluationStatusLabel = isOverallCompliant
            ? 'Seçilen mevzuat profili ve girilen muafiyet varsayımları kapsamında ön değerlendirmede uygun (Resmî ruhsat ve plan notu şartına bağlı teknik ön etüt)'
            : 'Mevzuat Sınır Aşımı: Seçilen mevzuat profili ve girilen muafiyet varsayımları kapsamında uygun değildir (Teknik ön etüt)';

        const assumptions: string[] = [
            'Emsal ve TAKS hesabı terkler (DOP/yol/yeşil alan) düşüldükten sonraki net imar parseli alanı üzerinden yapılmıştır.',
            input.countryProfile === 'TR_PAIY_2026_KONSOLIDE'
                ? `Planlı Alanlar İmar Yönetmeliği 01.07.2026/33297 konsolide hükümleri (${input.effectiveDateRegime}) kapsamında tam muaf zorunlu alanlar ile %${(appliedExemptionCapRatio * 100).toFixed(0)} tavanına tabi emsal harici alanlar ayrı modellenmiştir.`
                : input.countryProfile === 'DE_BAUNVO_2023'
                  ? 'BauNVO § 19 Abs. 4 uyarınca yan tesisler (Garagen, Stellplätze, Nebenanlagen) için GRZ II üst sınırı min(1.5 × GRZ, 0.80) olarak denetlenmiştir.'
                  : 'US FAR/LCR profilinde brüt kat alanı esas alınmış, yerel imar muafiyetleri (mechanical/parking exemptions) ayrıştırılmıştır.'
        ];

        const invalidityConditions: string[] = [
            'Parselin 3194 sayılı İmar Kanunu Md. 18 uygulaması tamamlanmamış kadastral parsel olması halinde net parsel alanı kesinleşmeden ruhsat hesabı yapılamaz.',
            'Belediye meclisi kararıyla onaylı Uygulama İmar Planı Plan Notlarında emsal harici oran veya TAKS tanımı kısıtlanmışsa genel yönetmelik tavanı doğrudan uygulanamaz.',
            '01.07.2026 tarihli ve 33297 sayılı yönetmelik değişikliğinin yürürlük/geçiş tarihine göre kazanılmış hak kapsamındaki eski ruhsat başvurularında başvuru tarihindeki mevzuat rejimi geçerlidir.'
        ];

        const warnings: string[] = [];
        if (!isTaksCompliant) {
            warnings.push(
                `TAKS / GRZ limit exceeded: calculated ${calculatedTaks} > allowed ${input.maxAllowedTaks}.`
            );
        }
        if (!isKaksCompliant) {
            warnings.push(
                `KAKS / FAR limit exceeded: calculated ${calculatedKaks} > allowed ${effectiveKaksMax} (excess: ${Math.abs(remainingEmsalCapacityM2).toFixed(2)} m²).`
            );
        }
        if (!isBauNvoGrz2Compliant && bauNvoGrz2 !== undefined && bauNvoGrz2Limit !== undefined) {
            warnings.push(
                `BauNVO §19(4) GRZ II limit exceeded: ${bauNvoGrz2} > ${bauNvoGrz2Limit}.`
            );
        }
        if (unacceptedExcessExemptionM2 > 0) {
            warnings.push(
                `${unacceptedExcessExemptionM2.toFixed(2)} m² of candidate emsal-exempt area exceeded the ${(appliedExemptionCapRatio * 100).toFixed(0)}% cap and was added back to countable emsal area.`
            );
        }

        const result: FarTaksKaksResult = {
            countryProfile: input.countryProfile,
            effectiveDateRegime: input.effectiveDateRegime,
            standardCitation: standardCitations[input.countryProfile],
            netParcelAreaM2,
            maxAllowedFootprintM2,
            effectiveFootprintM2,
            calculatedTaks,
            taksUtilizationPct,
            isTaksCompliant,
            bauNvoGrz2,
            bauNvoGrz2Limit,
            isBauNvoGrz2Compliant,
            effectiveKaksMax,
            maxAllowedEmsalAreaM2,
            appliedExemptionCapRatio,
            maxAllowed30PercentExemptionM2,
            accepted30PercentExemptionM2,
            unacceptedExcessExemptionM2,
            netCountableEmsalAreaM2,
            calculatedKaks,
            kaksUtilizationPct,
            remainingEmsalCapacityM2,
            isKaksCompliant,
            estimatedStoreyEquivalent,
            isOverallCompliant,
            zoningEvaluationStatusLabel,
            legalDisclaimer,
            exemptionClassificationSummary,
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-002-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'FarTaksKaks',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            methodologyType: 'normative',
            standardReference: standardCitations[input.countryProfile],
            methodologyCitation:
                'TR PAİY (RG 01.07.2026/33297) Md. 5, 20-22 / DE BauNVO §§ 16-21a / US Zoning FAR',
            assumptions,
            validationStatus: !isOverallCompliant
                ? 'error'
                : warnings.length > 0
                  ? 'warning'
                  : 'success',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
