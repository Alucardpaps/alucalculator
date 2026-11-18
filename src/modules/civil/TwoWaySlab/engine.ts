/**
 * src/modules/civil/TwoWaySlab/engine.ts
 *
 * Canonical ID: NEW-025 (G3-B Structural Package)
 * Module: Betonarme Çift Yönlü Döşeme Tasarımı (Two-Way RC Slab Design)
 *
 * Normative Standards:
 * - TS 500:2000: Betonarme Yapıların Tasarım ve Yapım Kuralları (Bölüm 11: Çizelge 11.1 & Md. 11.4)
 * - Eurocode 2: EN 1992-1-1:2004 Section 9.3 (Slabs)
 * - ACI 318-19: Building Code Requirements for Structural Concrete (Chapter 8)
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type SlabEdgeCondition =
    | 'CASE_1_INTERIOR' // 4 kenar sürekli
    | 'CASE_2_ONE_SHORT_DISCONT' // 1 kısa kenar süreksiz
    | 'CASE_3_ONE_LONG_DISCONT' // 1 uzun kenar süreksiz
    | 'CASE_4_TWO_ADJACENT_DISCONT' // 2 bitişik kenar süreksiz (köşe döşeme)
    | 'CASE_5_TWO_SHORT_DISCONT' // 2 kısa kenar süreksiz
    | 'CASE_6_TWO_LONG_DISCONT' // 2 uzun kenar süreksiz
    | 'CASE_7_THREE_DISCONT_LONG_CONT' // 3 kenar süreksiz (1 uzun kenar sürekli)
    | 'CASE_8_THREE_DISCONT_SHORT_CONT' // 3 kenar süreksiz (1 kısa kenar sürekli)
    | 'CASE_9_FOUR_DISCONT'; // 4 kenar süreksiz (basit mesnetli)

export interface TwoWaySlabInput {
    /** Kısa Açıklık Net Boyu lsn (m) */
    shortSpanClearM: number;
    /** Uzun Açıklık Net Boyu lln (m) */
    longSpanClearM: number;
    /** Kenar Mesnetlenme Durumu (TS 500 Çizelge 11.1) */
    edgeCondition: SlabEdgeCondition;
    /** Sabit Yük g (kN/m² - döşeme öz ağırlığı hariç kaplama, sıva, bölme duvar vb.) */
    deadLoadExclSelfWeightKPa: number;
    /** Hareketli Yük q (kN/m²) */
    liveLoadKPa: number;
    /** Seçilen Döşeme Kalınlığı h (mm - boş bırakılırsa min kalınlık önerilir) */
    selectedThicknessMm?: number;
    /** Beton Karakteristik Basınç Dayanımı fck (MPa, örn. 25, 30, 35) */
    fckMPa: number;
    /** Donatı Çeliği Akma Dayanımı fyk (MPa, örn. 420) */
    fykMPa: number;
    /** Net Paspayı cnom (mm) */
    concreteCoverMm?: number;
    /** Seçilen Donatı Donatı Çapı φ (mm, tipik 8, 10, 12) */
    rebarDiameterMm?: number;
}

export interface MomentAndReinforcement {
    location: string;
    coefficient: number;
    designMomentKNm_m: number;
    effectiveDepthMm: number;
    requiredAsMm2_m: number;
    minAsMm2_m: number;
    governingAsMm2_m: number;
    suggestedSpacingMm: number;
    suggestedRebarText: string;
    /** false when Md > 0.85·fcd·b·d²/2 — compression zone cannot carry the moment; increase depth */
    sectionAdequate: boolean;
    /** Which As formula governs this row (shown in the UI). */
    asBasis: 'flexure' | 'minimum' | 'inadequate' | 'zero-moment';
    /** The governing formula with the reason, in plain text. */
    asFormula: string;
}

export interface CalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface TwoWaySlabResult {
    edgeCondition: SlabEdgeCondition;
    edgeConditionDescription: string;
    standardCitation: string;
    /** TS 500 Md. 11.4 Açıklık Oranı m = lln / lsn (1.0 <= m <= 2.0) */
    spanRatioM: number;
    /** Çizelge 11.1 Tablo Katsayısı Oranı r = lsn / lln (0.5 <= r <= 1.0) */
    tableRatioR: number;
    isTwoWayActionValid: boolean;
    /** TS 500 Md. 11.4 Süreklilik Oranı αs */
    continuousEdgeRatioAlphaS: number;
    /** TS 500 Md. 11.4 Minimum Kalınlık h_min (mm) - [lsn / (15 + 20/m)] * (1 - αs/4) */
    minThicknessTS500Mm: number;
    /** Şantiyede Önerilen Modüler Kalınlık (mm, 10 mm katı ve >= 80 mm) */
    recommendedModularThicknessMm: number;
    /** Tasarımda Kullanılan Nihai Kalınlık h (mm) */
    designThicknessMm: number;
    isThicknessAdequate: boolean;
    /** Tasarım Yükü Pd = 1.4*G + 1.6*Q (kN/m²) */
    designLoadPdKPa: number;
    totalDeadLoadG_kPa: number;
    /** Açıklık ve Mesnet Momentleri ile Donatı Hesapları */
    /** true when any design moment exceeds the rectangular-block capacity of the section */
    sectionInadequate: boolean;
    /** The moment-coefficient table has NOT been checked against the printed TS 500 Çizelge 11.1. */
    momentTableProvenance: 'UNVERIFIED';
    shortSpanField: MomentAndReinforcement;
    shortSpanSupport: MomentAndReinforcement;
    longSpanField: MomentAndReinforcement;
    longSpanSupport: MomentAndReinforcement;
    calculationSteps: CalculationStep[];
    assumptions: string[];
    invalidityConditions: string[];
}

// Moment coefficient table attributed to TS 500 Çizelge 11.1 (m = [1.0 … 0.5]).
// UNVERIFIED: not checked against the printed table. Note: here the long-direction coefficients vary
// with m; TS 500 Çizelge 11.1 (as remembered) gives one long-direction value per edge case — a human must check.
// Format: [alpha_sx, alpha_nx, alpha_sy, alpha_ny]
const TS500_MOMENT_TABLE: Record<SlabEdgeCondition, Array<{ m: number; asx: number; anx: number; asy: number; any: number }>> = {
    CASE_1_INTERIOR: [
        { m: 1.0, asx: 0.024, anx: 0.033, asy: 0.024, any: 0.033 },
        { m: 0.9, asx: 0.029, anx: 0.040, asy: 0.021, any: 0.029 },
        { m: 0.8, asx: 0.036, anx: 0.048, asy: 0.018, any: 0.025 },
        { m: 0.7, asx: 0.044, anx: 0.058, asy: 0.015, any: 0.021 },
        { m: 0.6, asx: 0.054, anx: 0.071, asy: 0.012, any: 0.017 },
        { m: 0.5, asx: 0.065, anx: 0.086, asy: 0.009, any: 0.013 }
    ],
    CASE_2_ONE_SHORT_DISCONT: [
        { m: 1.0, asx: 0.028, anx: 0.038, asy: 0.028, any: 0.038 },
        { m: 0.9, asx: 0.034, anx: 0.046, asy: 0.024, any: 0.033 },
        { m: 0.8, asx: 0.041, anx: 0.054, asy: 0.021, any: 0.028 },
        { m: 0.7, asx: 0.049, anx: 0.065, asy: 0.017, any: 0.024 },
        { m: 0.6, asx: 0.059, anx: 0.078, asy: 0.013, any: 0.019 },
        { m: 0.5, asx: 0.070, anx: 0.093, asy: 0.010, any: 0.014 }
    ],
    CASE_3_ONE_LONG_DISCONT: [
        { m: 1.0, asx: 0.028, anx: 0.038, asy: 0.028, any: 0.038 },
        { m: 0.9, asx: 0.033, anx: 0.044, asy: 0.026, any: 0.035 },
        { m: 0.8, asx: 0.039, anx: 0.052, asy: 0.023, any: 0.031 },
        { m: 0.7, asx: 0.047, anx: 0.062, asy: 0.019, any: 0.026 },
        { m: 0.6, asx: 0.056, anx: 0.074, asy: 0.015, any: 0.020 },
        { m: 0.5, asx: 0.067, anx: 0.088, asy: 0.011, any: 0.015 }
    ],
    CASE_4_TWO_ADJACENT_DISCONT: [
        { m: 1.0, asx: 0.036, anx: 0.048, asy: 0.036, any: 0.048 },
        { m: 0.9, asx: 0.042, anx: 0.056, asy: 0.030, any: 0.041 },
        { m: 0.8, asx: 0.049, anx: 0.065, asy: 0.025, any: 0.034 },
        { m: 0.7, asx: 0.057, anx: 0.076, asy: 0.020, any: 0.028 },
        { m: 0.6, asx: 0.067, anx: 0.089, asy: 0.016, any: 0.022 },
        { m: 0.5, asx: 0.078, anx: 0.103, asy: 0.012, any: 0.016 }
    ],
    CASE_5_TWO_SHORT_DISCONT: [
        { m: 1.0, asx: 0.033, anx: 0.044, asy: 0.033, any: 0.044 },
        { m: 0.9, asx: 0.039, anx: 0.052, asy: 0.027, any: 0.037 },
        { m: 0.8, asx: 0.046, anx: 0.061, asy: 0.023, any: 0.031 },
        { m: 0.7, asx: 0.055, anx: 0.073, asy: 0.018, any: 0.025 },
        { m: 0.6, asx: 0.065, anx: 0.086, asy: 0.014, any: 0.019 },
        { m: 0.5, asx: 0.076, anx: 0.100, asy: 0.010, any: 0.014 }
    ],
    CASE_6_TWO_LONG_DISCONT: [
        { m: 1.0, asx: 0.033, anx: 0.044, asy: 0.033, any: 0.044 },
        { m: 0.9, asx: 0.037, anx: 0.050, asy: 0.032, any: 0.043 },
        { m: 0.8, asx: 0.043, anx: 0.057, asy: 0.030, any: 0.040 },
        { m: 0.7, asx: 0.050, anx: 0.067, asy: 0.027, any: 0.036 },
        { m: 0.6, asx: 0.059, anx: 0.078, asy: 0.023, any: 0.031 },
        { m: 0.5, asx: 0.069, anx: 0.091, asy: 0.018, any: 0.024 }
    ],
    CASE_7_THREE_DISCONT_LONG_CONT: [
        { m: 1.0, asx: 0.042, anx: 0.056, asy: 0.042, any: 0.056 },
        { m: 0.9, asx: 0.048, anx: 0.064, asy: 0.037, any: 0.050 },
        { m: 0.8, asx: 0.055, anx: 0.073, asy: 0.033, any: 0.044 },
        { m: 0.7, asx: 0.063, anx: 0.084, asy: 0.028, any: 0.038 },
        { m: 0.6, asx: 0.073, anx: 0.097, asy: 0.022, any: 0.030 },
        { m: 0.5, asx: 0.084, anx: 0.111, asy: 0.016, any: 0.022 }
    ],
    CASE_8_THREE_DISCONT_SHORT_CONT: [
        { m: 1.0, asx: 0.042, anx: 0.056, asy: 0.042, any: 0.056 },
        { m: 0.9, asx: 0.049, anx: 0.065, asy: 0.035, any: 0.047 },
        { m: 0.8, asx: 0.057, anx: 0.076, asy: 0.029, any: 0.039 },
        { m: 0.7, asx: 0.066, anx: 0.087, asy: 0.023, any: 0.031 },
        { m: 0.6, asx: 0.076, anx: 0.101, asy: 0.017, any: 0.023 },
        { m: 0.5, asx: 0.087, anx: 0.115, asy: 0.012, any: 0.016 }
    ],
    CASE_9_FOUR_DISCONT: [
        { m: 1.0, asx: 0.048, anx: 0.000, asy: 0.048, any: 0.000 },
        { m: 0.9, asx: 0.056, anx: 0.000, asy: 0.040, any: 0.000 },
        { m: 0.8, asx: 0.065, anx: 0.000, asy: 0.032, any: 0.000 },
        { m: 0.7, asx: 0.075, anx: 0.000, asy: 0.025, any: 0.000 },
        { m: 0.6, asx: 0.086, anx: 0.000, asy: 0.019, any: 0.000 },
        { m: 0.5, asx: 0.098, anx: 0.000, asy: 0.013, any: 0.000 }
    ]
};

function interpolateCoefficients(caseKey: SlabEdgeCondition, m: number) {
    const table = TS500_MOMENT_TABLE[caseKey];
    const clampedM = Math.max(0.5, Math.min(1.0, m));

    // Find bounding intervals
    for (let i = 0; i < table.length - 1; i++) {
        const top = table[i];
        const bot = table[i + 1];
        if (clampedM <= top.m && clampedM >= bot.m) {
            const frac = (clampedM - bot.m) / (top.m - bot.m);
            return {
                asx: bot.asx + frac * (top.asx - bot.asx),
                anx: bot.anx + frac * (top.anx - bot.anx),
                asy: bot.asy + frac * (top.asy - bot.asy),
                any: bot.any + frac * (top.any - bot.any)
            };
        }
    }
    return table[0];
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

export class TwoWaySlabEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-025';

    static calculate(input: TwoWaySlabInput): {
        result: TwoWaySlabResult;
        metadata: EngineMetadata;
    } {
        // Validation
        if (!Number.isFinite(input.shortSpanClearM) || input.shortSpanClearM <= 0) {
            throw new Error('Kısa açıklık lsn pozitif olmalıdır.');
        }
        if (!Number.isFinite(input.longSpanClearM) || input.longSpanClearM <= 0) {
            throw new Error('Uzun açıklık lln pozitif olmalıdır.');
        }
        if (input.shortSpanClearM > input.longSpanClearM) {
            throw new Error('Kısa açıklık (lsn) uzun açıklıktan (lln) büyük olamaz.');
        }
        if (input.fckMPa <= 0 || input.fykMPa <= 0) {
            throw new Error('Malzeme dayanımları fck ve fyk pozitif olmalıdır.');
        }

        const lsn = input.shortSpanClearM;
        const lln = input.longSpanClearM;
        // TS 500:2000 Madde 11.4 tanımı: m = uzun açıklık / kısa açıklık >= 1.0
        const mTS500 = lln / lsn;
        // TS 500 Çizelge 11.1 tablosu oranı: r = kısa açıklık / uzun açıklık (0.5 <= r <= 1.0)
        const tableRatioR = lsn / lln;
        // Çift doğrultuda döşeme sınırı: m <= 2.0 (yani r >= 0.50)
        const isTwoWayActionValid = mTS500 <= 2.0;

        const warnings: string[] = [];
        if (!isTwoWayActionValid) {
            warnings.push(`Açıklık oranı m = lln / lsn = ${mTS500.toFixed(2)} > 2.0 (lsn / lln < 0.5). TS 500 uyarınca döşeme tek doğrultuda çalışan döşeme olarak tasarlanmalıdır.`);
        }

        // 1. TS 500 Md. 11.4 Süreklilik Oranı αs
        let continuousEdgesLength = 0;
        const perimeter = 2 * (lsn + lln);

        switch (input.edgeCondition) {
            case 'CASE_1_INTERIOR': continuousEdgesLength = perimeter; break;
            case 'CASE_2_ONE_SHORT_DISCONT': continuousEdgesLength = perimeter - lsn; break;
            case 'CASE_3_ONE_LONG_DISCONT': continuousEdgesLength = perimeter - lln; break;
            case 'CASE_4_TWO_ADJACENT_DISCONT': continuousEdgesLength = lsn + lln; break;
            case 'CASE_5_TWO_SHORT_DISCONT': continuousEdgesLength = 2 * lln; break;
            case 'CASE_6_TWO_LONG_DISCONT': continuousEdgesLength = 2 * lsn; break;
            case 'CASE_7_THREE_DISCONT_LONG_CONT': continuousEdgesLength = lln; break;
            case 'CASE_8_THREE_DISCONT_SHORT_CONT': continuousEdgesLength = lsn; break;
            case 'CASE_9_FOUR_DISCONT': continuousEdgesLength = 0; break;
        }

        const alphaS = continuousEdgesLength / perimeter;

        // TS 500 Md. 11.4 Minimum Kalınlık Formülü
        // h >= [lsn / (15 + 20/m)] * (1 - alphaS/4) >= 80 mm (burada m = lln / lsn >= 1.0)
        const denominator = 15.0 + 20.0 / Math.min(2.0, Math.max(1.0, mTS500));
        const rawHminMm = (lsn * 1000.0 / denominator) * (1.0 - alphaS / 4.0);
        const minThicknessTS500Mm = Math.max(80, Math.round(rawHminMm * 10) / 10);
        const recommendedModularThicknessMm = Math.max(80, Math.ceil(minThicknessTS500Mm / 10) * 10);

        const designThicknessMm = input.selectedThicknessMm && input.selectedThicknessMm >= 50
            ? input.selectedThicknessMm
            : recommendedModularThicknessMm;

        const isThicknessAdequate = designThicknessMm >= minThicknessTS500Mm;
        if (!isThicknessAdequate) {
            warnings.push(`Seçilen kalınlık (${designThicknessMm} mm) TS 500 Md. 11.4 sınırından (${minThicknessTS500Mm} mm) küçüktür; detaylı sehim hesabı zorunludur.`);
        }

        // 2. Yükler
        // Beton birim ağırlığı = 25 kN/m³
        const selfWeightKPa = (designThicknessMm / 1000.0) * 25.0;
        const totalG_kPa = selfWeightKPa + input.deadLoadExclSelfWeightKPa;
        const totalQ_kPa = input.liveLoadKPa;
        const Pd_kPa = 1.4 * totalG_kPa + 1.6 * totalQ_kPa;

        // 3. Moment Katsayıları (TS 500 Çizelge 11.1 - r = lsn/lln oranına göre)
        const coeffs = interpolateCoefficients(input.edgeCondition, tableRatioR);

        // Tasarım Momentleri: M = alpha * Pd * lsn²
        const lsn_sq = lsn * lsn;
        const Msx = coeffs.asx * Pd_kPa * lsn_sq;
        const Mnx = coeffs.anx * Pd_kPa * lsn_sq;
        const Msy = coeffs.asy * Pd_kPa * lsn_sq;
        const Mny = coeffs.any * Pd_kPa * lsn_sq;

        // 4. Donatı Hesabı
        const cnom = input.concreteCoverMm ?? 20.0;
        const phiBar = input.rebarDiameterMm ?? 10.0;
        const fcd = input.fckMPa / 1.5;
        const fyd = input.fykMPa / 1.15;
        const rhoMin = 0.0015; // B420C için TS 500 minimum donatı oranı

        // dx (kısa doğrultu dış katman), dy (uzun doğrultu iç katman)
        const dx = Math.max(20, designThicknessMm - cnom - phiBar / 2.0);
        const dy = Math.max(20, dx - phiBar);

        function designReinforcement(M_kNm: number, d_mm: number, label: string, coef: number): MomentAndReinforcement {
            if (M_kNm <= 0) {
                return {
                    location: label,
                    coefficient: coef,
                    designMomentKNm_m: 0,
                    effectiveDepthMm: d_mm,
                    requiredAsMm2_m: 0,
                    minAsMm2_m: rhoMin * 1000 * d_mm,
                    governingAsMm2_m: Math.round(rhoMin * 1000 * d_mm),
                    suggestedSpacingMm: 200,
                    suggestedRebarText: `φ${phiBar}/200`,
                    sectionAdequate: true,
                    asBasis: 'zero-moment',
                    asFormula: 'M = 0 (no negative moment at a discontinuous edge): As = ρmin·b·d'
                };
            }

            // M_d (Nmm) = M_kNm * 1e6
            // a = d - sqrt(d² - 2*M_d / (0.85*fcd*b))
            const Md_Nmm = M_kNm * 1e6;
            const b = 1000.0;
            const discr = d_mm * d_mm - (2.0 * Md_Nmm) / (0.85 * fcd * b);
            let reqAs = 0;
            // discr < 0 → Md > 0.85·fcd·b·d²/2: the concrete block cannot carry the moment. Flag it
            // instead of the old silent fallback As = M/(0.87·fyd·0.9d) (steel factor twice) — audit fix.
            const sectionAdequate = discr >= 0;
            if (sectionAdequate) {
                const a = d_mm - Math.sqrt(discr);
                reqAs = Md_Nmm / (fyd * (d_mm - a / 2.0));
            } else {
                reqAs = Number.NaN;
            }

            const minAs = rhoMin * b * d_mm;
            const govAs = sectionAdequate ? Math.max(reqAs, minAs) : Number.NaN;
            const asBasis: MomentAndReinforcement['asBasis'] = !sectionAdequate ? 'inadequate' : reqAs >= minAs ? 'flexure' : 'minimum';
            const asFormula =
                asBasis === 'inadequate'
                    ? `Md = ${M_kNm.toFixed(2)} kN·m/m > 0.85·fcd·b·d²/2 = ${((0.85 * fcd * b * d_mm * d_mm) / 2 / 1e6).toFixed(2)} kN·m/m: no As (increase thickness)`
                    : asBasis === 'flexure'
                        ? `As = Md/(fyd·(d − a/2)), a = d − √(d² − 2Md/(0.85·fcd·b)) = ${Math.round(reqAs)} mm²/m ≥ ρmin·b·d = ${Math.round(minAs)}`
                        : `ρmin·b·d = ${Math.round(minAs)} mm²/m governs (flexure needs only ${Math.round(reqAs)} mm²/m)`;

            // Spacing for single rebar: s = 1000 * (pi * phi² / 4) / govAs
            const barArea = (Math.PI * phiBar * phiBar) / 4.0;
            const rawSpacing = sectionAdequate ? (1000.0 * barArea) / govAs : 0;
            const maxSpacing = Math.min(1.5 * designThicknessMm, 200.0);
            const finalSpacing = Math.max(50, Math.min(maxSpacing, Math.floor(rawSpacing / 10.0) * 10.0));

            return {
                location: label,
                coefficient: Math.round(coef * 1000) / 1000,
                designMomentKNm_m: Math.round(M_kNm * 100) / 100,
                effectiveDepthMm: d_mm,
                requiredAsMm2_m: sectionAdequate ? Math.round(reqAs) : Number.NaN,
                minAsMm2_m: Math.round(minAs),
                governingAsMm2_m: sectionAdequate ? Math.round(govAs) : Number.NaN,
                suggestedSpacingMm: sectionAdequate ? finalSpacing : 0,
                suggestedRebarText: sectionAdequate ? `φ${phiBar}/${finalSpacing}` : '—',
                sectionAdequate,
                asBasis,
                asFormula
            };
        }

        const shortSpanField = designReinforcement(Msx, dx, 'Kısa Açıklık (Msx)', coeffs.asx);
        const shortSpanSupport = designReinforcement(Mnx, dx, 'Kısa Mesnet (Mnx)', coeffs.anx);
        const longSpanField = designReinforcement(Msy, dy, 'Uzun Açıklık (Msy)', coeffs.asy);
        const longSpanSupport = designReinforcement(Mny, dy, 'Uzun Mesnet (Mny)', coeffs.any);
        const sectionInadequate = [shortSpanField, shortSpanSupport, longSpanField, longSpanSupport].some((r) => !r.sectionAdequate);
        if (sectionInadequate) {
            warnings.push('Section inadequate: design moment exceeds the concrete compression capacity (Md > 0.85·fcd·b·d²/2) — increase slab thickness / Kesit yetersiz: döşeme kalınlığını artırın.');
        }

        const calculationSteps: CalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Açıklık Oranları ve TS 500 Sınır Kontrolü',
                formula: 'm = lln / lsn (TS 500 Md. 11.4) ve r = lsn / lln (Çizelge 11.1 tablosu)',
                substitution: `m = ${lln.toFixed(2)} / ${lsn.toFixed(2)} = ${mTS500.toFixed(3)} ${isTwoWayActionValid ? '<= 2.0 (Çift Doğrultulu)' : '> 2.0 (Tek Doğrultulu)'}, r = ${tableRatioR.toFixed(3)}`,
                value: Math.round(mTS500 * 1000) / 1000,
                unit: '-'
            },
            {
                stepNumber: 2,
                label: 'TS 500 Md. 11.4 Minimum Plak Kalınlığı',
                formula: 'h_min = [lsn / (15 + 20/m)] * (1 - αs/4) >= 80 mm',
                substitution: `[${(lsn * 1000).toFixed(0)} / (15 + 20/${mTS500.toFixed(3)})] * (1 - ${alphaS.toFixed(3)}/4) = [${(lsn * 1000).toFixed(0)} / ${denominator.toFixed(3)}] * ${(1.0 - alphaS / 4.0).toFixed(4)} = ${rawHminMm.toFixed(1)} mm`,
                value: minThicknessTS500Mm,
                unit: 'mm'
            },
            {
                stepNumber: 3,
                label: 'Tasarım Düzgün Yayılı Yükü Pd',
                formula: 'Pd = 1.4G + 1.6Q',
                substitution: `1.4*${totalG_kPa.toFixed(2)} + 1.6*${totalQ_kPa.toFixed(2)}`,
                value: Math.round(Pd_kPa * 100) / 100,
                unit: 'kN/m²'
            },
            {
                stepNumber: 4,
                label: 'Kısa Doğrultu Açıklık Momenti Msx',
                formula: 'Msx = α_sx * Pd * lsn²',
                substitution: `${coeffs.asx.toFixed(3)} * ${Pd_kPa.toFixed(2)} * ${lsn_sq.toFixed(2)}`,
                value: shortSpanField.designMomentKNm_m,
                unit: 'kNm/m'
            },
            {
                stepNumber: 5,
                label: 'Kısa Doğrultu Mesnet Momenti Mnx',
                formula: 'Mnx = α_nx * Pd * lsn²',
                substitution: `${coeffs.anx.toFixed(3)} * ${Pd_kPa.toFixed(2)} * ${lsn_sq.toFixed(2)}`,
                value: shortSpanSupport.designMomentKNm_m,
                unit: 'kNm/m'
            }
        ];

        const assumptions = [
            'Döşeme her dört kenarından rijit kirişler veya perdelerle mesnetlenmiştir.',
            'Moment katsayıları TS 500 Çizelge 11.1’e atfedilen tablodan alınmıştır; tablo basılı standartla doğrulanmamıştır (UNVERIFIED).',
            'Minimum donatı oranı B420C çeliği için ρ_min = 0.0015 olarak uygulanmıştır.'
        ];

        const invalidityConditions = [
            'Açıklık oranı m = lln / lsn > 2.0 (yani lsn / lln < 0.5) durumunda döşeme tek doğrultuda çalışan döşeme olarak çözülmelidir.',
            'Kirişsiz (mantar) döşemelerde TS 500 Bölüm 11 değil, Bölüm 12 kuralları geçerlidir.'
        ];

        const result: TwoWaySlabResult = {
            edgeCondition: input.edgeCondition,
            edgeConditionDescription: input.edgeCondition,
            standardCitation: 'TS 500:2000 Bölüm 11 (Çizelge 11.1 & Md. 11.4) / Eurocode 2',
            spanRatioM: Math.round(mTS500 * 1000) / 1000,
            tableRatioR: Math.round(tableRatioR * 1000) / 1000,
            isTwoWayActionValid,
            continuousEdgeRatioAlphaS: Math.round(alphaS * 1000) / 1000,
            minThicknessTS500Mm,
            recommendedModularThicknessMm,
            designThicknessMm,
            isThicknessAdequate,
            designLoadPdKPa: Math.round(Pd_kPa * 100) / 100,
            totalDeadLoadG_kPa: Math.round(totalG_kPa * 100) / 100,
            sectionInadequate,
            momentTableProvenance: 'UNVERIFIED',
            shortSpanField,
            shortSpanSupport,
            longSpanField,
            longSpanSupport,
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-025-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'TwoWaySlab',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            standardReference: 'TS 500:2000 Çizelge 11.1 & Md. 11.4 / Eurocode 2',
            methodologyCitation: 'TS 500 Moment Katsayıları Metodu / Eurocode 2 EN 1992-1-1',
            assumptions,
            validationStatus: warnings.length > 0 ? 'warning' : 'success',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
