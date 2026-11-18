/**
 * src/modules/civil/FoundationBearingCapacity/engine.ts
 *
 * Canonical ID: NEW-039 (G3-B Geotechnical Package)
 * Module: Yüzeysel Temel Taşıma Gücü (Shallow Foundation Bearing Capacity Solver)
 *
 * Normative Standards:
 * - TR_TBDY_2018: Türkiye Bina Deprem Yönetmeliği (2018, Bölüm 16: Madde 16.8 & Tablo 16.2 γRv=1.40)
 * - VESIC_1973: Vesic General Bearing Capacity Equation
 * - MEYERHOF_1963: Some Recent Research on the Bearing Capacity of Foundations
 * - EN_1997_1: Eurocode 7 Geotechnical Design — Annex D
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type FoundationMethod = 'TR_TBDY_2018' | 'VESIC_1973' | 'MEYERHOF_1963' | 'EN_1997_1_ANNEX_D';
export type FoundationLoadingCase = 'STATIC_GRAVITY' | 'SEISMIC_EARTHQUAKE';

export interface FoundationBearingCapacityInput {
    method: FoundationMethod;
    loadingCase: FoundationLoadingCase;
    /** Temel Genişliği B (m) */
    widthM: number;
    /** Temel Uzunluğu L (m) */
    lengthM: number;
    /** Temel Gömülme Derinliği Df (m) */
    depthDfM: number;
    /** Zemin Birim Hacim Ağırlığı γ (kN/m³) */
    gammaKNm3: number;
    /** Zemin Doygun Birim Hacim Ağırlığı γ_sat (kN/m³ - su seviyesi altı) */
    gammaSatKNm3?: number;
    /** Efektif Kohezyon c' (kPa) */
    cohesionKPa: number;
    /** Efektif İçsel Sürtünme Açısı φ' (derece) */
    frictionAngleDeg: number;
    /** Yeraltı Su Seviyesi Derinliği Dw (m - zemin yüzeyinden itibaren) */
    waterTableDepthDwM?: number;
    /** Tasarım Düşey Yükü Vd (kN) */
    verticalLoadKN: number;
    /** B Doğrultusunda Moment M_B (kNm - opsiyonel dışmerkezlik) */
    momentM_B?: number;
    /** L Doğrultusunda Moment M_L (kNm - opsiyonel dışmerkezlik) */
    momentM_L?: number;
    /** Yatay Kesme Yükü H_load (kN - yük eğikliği hesabı için opsiyonel) */
    horizontalLoadKN?: number;
}

export interface CalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface FoundationBearingCapacityResult {
    method: FoundationMethod;
    loadingCase: FoundationLoadingCase;
    standardCitation: string;
    /** Taşıma gücü katsayıları */
    Nc: number;
    Nq: number;
    Ngamma: number;
    /** Düzeltme faktörleri */
    shapeFactors: { sc: number; sq: number; sgamma: number };
    depthFactors: { dc: number; dq: number; dgamma: number };
    inclinationFactors: { ic: number; iq: number; igamma: number };
    /** Efektif temel boyutları */
    B_effectiveM: number;
    L_effectiveM: number;
    eccentricityB_m: number;
    eccentricityL_m: number;
    effectiveAreaM2: number;
    /** Efektif sürşarj gerilmesi q (kPa) */
    effectiveSurchargeQ_kPa: number;
    /** Efektif zemin kama birim ağırlığı γ' (kN/m³) */
    effectiveSoilGamma_kN_m3: number;
    /** Karakteristik Taşıma Gücü qk (kPa) */
    characteristicBearingCapacityQk_kPa: number;
    /** TBDY 2018 Tablo 16.2 Dayanım Katsayısı γRv (hem statik hem deprem 1.40) */
    resistanceFactorGammaRv: number;
    /** Tasarım Taşıma Gücü qt = qk / γRv (kPa) */
    designBearingCapacityQt_kPa: number;
    /** Tasarım Taban Basıncı q_demand = Vd / (B' * L') (kPa) */
    designAppliedPressureQd_kPa: number;
    /** Kapasite Kullanım Oranı DCR = q_demand / qt */
    demandCapacityRatioDCR: number;
    /** Güvenlik Değerlendirmesi */
    isSafe: boolean;
    calculationSteps: CalculationStep[];
    assumptions: string[];
    invalidityConditions: string[];
    settlementDisclaimer: string;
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

export class FoundationBearingCapacityEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-039';

    static calculate(input: FoundationBearingCapacityInput): {
        result: FoundationBearingCapacityResult;
        metadata: EngineMetadata;
    } {
        // 1. Strict Domain Validation
        if (!Number.isFinite(input.widthM) || input.widthM <= 0) {
            throw new Error('Temel genişliği B pozitif olmalıdır.');
        }
        if (!Number.isFinite(input.lengthM) || input.lengthM <= 0) {
            throw new Error('Temel uzunluğu L pozitif olmalıdır.');
        }
        if (input.depthDfM < 0) {
            throw new Error('Gömülme derinliği Df negatif olamaz.');
        }
        if (input.verticalLoadKN <= 0) {
            throw new Error('Düşey yük Vd pozitif bir basınç yükü olmalıdır.');
        }
        if (input.frictionAngleDeg < 0 || input.frictionAngleDeg > 50) {
            throw new Error('İçsel sürtünme açısı 0° ile 50° arasında olmalıdır.');
        }

        const B = Math.min(input.widthM, input.lengthM);
        const L = Math.max(input.widthM, input.lengthM);
        const Df = input.depthDfM;
        const gamma = input.gammaKNm3;
        const gammaSat = input.gammaSatKNm3 && input.gammaSatKNm3 > gamma ? input.gammaSatKNm3 : gamma + 2.0;
        const gammaW = 9.81;
        const c = input.cohesionKPa;
        const phiDeg = input.frictionAngleDeg;
        const phiRad = (phiDeg * Math.PI) / 180;
        const Dw = input.waterTableDepthDwM !== undefined && input.waterTableDepthDwM >= 0 ? input.waterTableDepthDwM : Infinity;

        // 2. Dışmerkezlik Kontrolü (Meyerhof Efektif Alanı)
        const MB = Math.abs(input.momentM_B ?? 0);
        const ML = Math.abs(input.momentM_L ?? 0);
        const eB = MB / input.verticalLoadKN;
        const eL = ML / input.verticalLoadKN;

        if (eB >= B / 2 || eL >= L / 2) {
            throw new Error('Dışmerkezlik temel boyutunun yarısını aşıyor (devrilme kararsızlığı).');
        }

        const B_eff = Math.max(0.1, B - 2 * eB);
        const L_eff = Math.max(0.1, L - 2 * eL);
        const effectiveArea = B_eff * L_eff;

        const warnings: string[] = [];
        if (eB > B / 6 || eL > L / 6) {
            warnings.push('Dışmerkezlik çekirdek sınırını (B/6 veya L/6) aştı; temelde çekme gerilmesi oluşabilir.');
        }

        // 3. Su Tablası Düzeltmeleri
        let q_surcharge = 0;
        let gamma_wedge = gamma;

        if (Dw <= Df) {
            // Su seviyesi temel tabanının üzerinde
            q_surcharge = gamma * Dw + (gammaSat - gammaW) * (Df - Dw);
            gamma_wedge = gammaSat - gammaW;
        } else if (Dw <= Df + B_eff) {
            // Su seviyesi temel tabanı ile tabanın B altı arasında
            q_surcharge = gamma * Df;
            const d = Dw - Df;
            gamma_wedge = (gammaSat - gammaW) + (d / B_eff) * (gamma - (gammaSat - gammaW));
        } else {
            // Su seviyesi temel etkime derinliğinin altında
            q_surcharge = gamma * Df;
            gamma_wedge = gamma;
        }

        // 4. Taşıma Gücü Katsayıları (Bearing Capacity Factors)
        let Nq = 0;
        let Nc = 0;
        let Ngamma = 0;

        if (phiDeg === 0) {
            Nq = 1.0;
            Nc = 5.14;
            Ngamma = 0.0;
        } else {
            Nq = Math.exp(Math.PI * Math.tan(phiRad)) * Math.pow(Math.tan(Math.PI / 4 + phiRad / 2), 2);
            Nc = (Nq - 1.0) / Math.tan(phiRad);

            if (input.method === 'MEYERHOF_1963') {
                Ngamma = (Nq - 1.0) * Math.tan(1.4 * phiRad);
            } else if (input.method === 'TR_TBDY_2018' || input.method === 'EN_1997_1_ANNEX_D') {
                // Nγ = 2(Nq − 1)tanφ' (EN 1997-1 Annex D.4, rough base δ ≥ φ'/2)
                Ngamma = 2.0 * (Nq - 1.0) * Math.tan(phiRad);
            } else {
                // VESIC_1973: Nγ = 2*(Nq + 1)*tanφ
                Ngamma = 2.0 * (Nq + 1.0) * Math.tan(phiRad);
            }
        }

        // 5. Şekil Faktörleri (Shape Factors)
        // Vesic (1973) shape factors for TBDY / Vesic / Meyerhof branches; EN 1997-1 Annex D for the EC7 method.
        const isEc7 = input.method === 'EN_1997_1_ANNEX_D';
        const BL = B_eff / L_eff;
        let sc = 1.0 + BL * (Nq / Nc);
        let sq = 1.0 + BL * Math.tan(phiRad);
        let sgamma = Math.max(0.6, 1.0 - 0.4 * BL);
        if (isEc7) {
            if (phiDeg === 0) {
                // Annex D.3 (undrained): sc = 1 + 0.2·B'/L'; the surcharge term is plain q.
                sc = 1.0 + 0.2 * BL;
                sq = 1.0;
                sgamma = 1.0;
            } else {
                // Annex D.4 (drained): sq = 1 + (B'/L')sinφ', sγ = 1 − 0.3·B'/L', sc = (sq·Nq − 1)/(Nq − 1)
                sq = 1.0 + BL * Math.sin(phiRad);
                sgamma = 1.0 - 0.3 * BL;
                sc = (sq * Nq - 1.0) / (Nq - 1.0);
            }
        }

        // 6. Derinlik Faktörleri (Depth Factors)
        const k = Df / B_eff <= 1.0 ? Df / B_eff : Math.atan(Df / B_eff);
        let dq = 1.0;
        let dc = 1.0;
        const dgamma = 1.0;

        if (isEc7) {
            // EN 1997-1 Annex D has no depth factors.
            dc = 1.0;
            dq = 1.0;
        } else if (input.method === 'TR_TBDY_2018') {
            dc = 1.0 + 0.4 * k;
            dq = phiDeg > 0 ? 1.0 + 2.0 * Math.tan(phiRad) * Math.pow(1.0 - Math.sin(phiRad), 2) * k : 1.0;
        } else if (phiDeg > 0) {
            dq = 1.0 + 2.0 * Math.tan(phiRad) * Math.pow(1.0 - Math.sin(phiRad), 2) * k;
            dc = dq - (1.0 - dq) / (Nc * Math.tan(phiRad));
        } else {
            dc = 1.0 + 0.4 * k;
            dq = 1.0;
        }

        // 7. Eğim Faktörleri (Load Inclination Factors)
        const H_load = Math.abs(input.horizontalLoadKN ?? 0);
        let ic = 1.0;
        let iq = 1.0;
        let igamma = 1.0;

        if (H_load > 0 && input.verticalLoadKN > 0) {
            const m_param = (2.0 + B_eff / L_eff) / (1.0 + B_eff / L_eff);
            iq = Math.pow(Math.max(0, 1.0 - H_load / (input.verticalLoadKN + effectiveArea * c * (1 / Math.tan(phiRad || 0.001)))), m_param);
            ic = iq - (1.0 - iq) / (Nc * Math.tan(phiRad || 0.001));
            igamma = Math.pow(Math.max(0, 1.0 - H_load / (input.verticalLoadKN + effectiveArea * c * (1 / Math.tan(phiRad || 0.001)))), m_param + 1.0);
            if (isEc7 && phiDeg === 0) {
                // Annex D.3: ic = ½·(1 + √(1 − H/(A'·cu))), H ≤ A'·cu
                ic = 0.5 * (1.0 + Math.sqrt(Math.max(0, 1.0 - H_load / Math.max(1e-9, effectiveArea * c))));
                iq = 1.0;
            }
        }

        // 8. Karakteristik Taşıma Gücü (qk)
        const termCohesion = c * Nc * sc * dc * ic;
        const termSurcharge = q_surcharge * Nq * sq * dq * iq;
        const termWedge = 0.5 * gamma_wedge * B_eff * Ngamma * sgamma * dgamma * igamma;
        const qk = termCohesion + termSurcharge + termWedge;

        // 9. Normatif Dayanım Katsayısı γRv (TBDY 2018 Tablo 16.2 & Md. 16.8.3.1: Kesinlikle 1.40!)
        const gammaRv = 1.40;
        const qt = qk / gammaRv;

        // 10. Tasarım Taban Gerilmesi ve DCR Kontrolü
        const q_applied = input.verticalLoadKN / effectiveArea;
        const dcr = q_applied / qt;
        const isSafe = dcr <= 1.0;

        if (!isSafe) {
            warnings.push(`Tasarım taban gerilmesi (${q_applied.toFixed(1)} kPa) tasarım taşıma gücünü (${qt.toFixed(1)} kPa) aşmaktadır (DCR = ${dcr.toFixed(2)} > 1.0).`);
        }

        const standardCitation =
            input.method === 'EN_1997_1_ANNEX_D'
                ? "EN 1997-1:2004 Annex D (Nγ = 2(Nq−1)tanφ', Annex D shape and inclination factors, no depth factors); γR;v = 1.40 (DA2 / TBDY Tablo 16.2)"
                : input.method === 'TR_TBDY_2018'
                    ? "TBDY 2018 Bölüm 16 γRv = 1.40; Nγ = 2(Nq−1)tanφ, Vesic shape factors, Hansen depth factors (not EN 1997-1 Annex D; TBDY equation set not checked)"
                    : input.method === 'MEYERHOF_1963'
                        ? 'Meyerhof (1963) Nγ = (Nq−1)tan(1.4φ); Vesic shape factors; γRv = 1.40 (TBDY Tablo 16.2)'
                        : 'Vesic (1973) Nγ = 2(Nq+1)tanφ, shape and depth factors; γRv = 1.40 (TBDY Tablo 16.2)';

        const calculationSteps: CalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Efektif Temel Boyutları (Meyerhof)',
                formula: "B' = B - 2*eB, L' = L - 2*eL",
                substitution: `B' = ${B.toFixed(2)} - 2*${eB.toFixed(2)} = ${B_eff.toFixed(2)} m, L' = ${L.toFixed(2)} - 2*${eL.toFixed(2)} = ${L_eff.toFixed(2)} m`,
                value: Math.round(effectiveArea * 100) / 100,
                unit: 'm²'
            },
            {
                stepNumber: 2,
                label: 'Taşıma Gücü Katsayıları (Nc, Nq, Nγ)',
                formula: `Nq = exp(π*tanφ)*tan²(45+φ/2), Nc = (Nq-1)/tanφ, ${input.method === 'VESIC_1973' ? 'Nγ = 2*(Nq+1)*tanφ' : input.method === 'MEYERHOF_1963' ? 'Nγ = (Nq-1)*tan(1.4φ)' : 'Nγ = 2*(Nq-1)*tanφ'}`,
                substitution: `φ = ${phiDeg}° → Nc = ${Nc.toFixed(2)}, Nq = ${Nq.toFixed(2)}, Nγ = ${Ngamma.toFixed(2)}`,
                value: Math.round(Nc * 100) / 100,
                unit: '-'
            },
            {
                stepNumber: 3,
                label: 'Karakteristik Taşıma Gücü qk',
                formula: 'qk = c*Nc*sc*dc + q*Nq*sq*dq + 0.5*γ*B*Nγ*sγ*dγ',
                substitution: `${termCohesion.toFixed(1)} + ${termSurcharge.toFixed(1)} + ${termWedge.toFixed(1)}`,
                value: Math.round(qk * 100) / 100,
                unit: 'kPa'
            },
            {
                stepNumber: 4,
                label: 'TBDY 2018 Dayanım Katsayısı γRv',
                formula: 'Tablo 16.2 & Madde 16.8.3.1 (Statik ve Deprem)',
                substitution: 'γRv = 1.40',
                value: 1.40,
                unit: '-'
            },
            {
                stepNumber: 5,
                label: 'Tasarım Taşıma Gücü qt',
                formula: 'qt = qk / γRv',
                substitution: `${qk.toFixed(2)} / 1.40`,
                value: Math.round(qt * 100) / 100,
                unit: 'kPa'
            },
            {
                stepNumber: 6,
                label: 'Tasarım Taban Gerilmesi ve DCR',
                formula: "qd = Vd / A', DCR = qd / qt",
                substitution: `${input.verticalLoadKN} / ${effectiveArea.toFixed(2)} = ${q_applied.toFixed(2)} kPa`,
                value: Math.round(dcr * 100) / 100,
                unit: '-'
            }
        ];

        const settlementDisclaimer =
            'ÖNEMLİ MÜHENDİSLİK NOTU: Taşıma gücü tahkiki tamamlanmıştır. Ancak izin verilen toplam ve farklı oturma tahkikleri (TBDY Md. 16.8.4) zemin elastisite modülü (Es), hacimsel sıkışma (mv) ve konsolidasyon parametreleri ile ayrıca yapılmalıdır. Taşıma gücünün yeterli olması oturma şartlarının sağlandığı anlamına gelmez.';

        const assumptions = [
            'Genel kayma göçmesi (General Shear Failure) modu hakimdir.',
            'Temel rijit kabul edilmiş ve taban gerilme dağılımı eşdeğer dikdörtgen gerilme bloğuyla modellenmiştir.',
            'TBDY 2018 Tablo 16.2 gereğince yüzeysel temellerde dayanım katsayısı γRv=1.40 hem statik hem deprem etkili yükleme durumlarında sabittir.'
        ];

        const invalidityConditions = [
            'Dışmerkezliğin temel sınırlarını aşması durumunda temelde devrilme oluşur.',
            'Gevşek kum ve yumuşak killerde lokal veya zımbalama göçmesi formülasyonu uygulanmalıdır.'
        ];

        const result: FoundationBearingCapacityResult = {
            method: input.method,
            loadingCase: input.loadingCase,
            standardCitation,
            Nc: Math.round(Nc * 100) / 100,
            Nq: Math.round(Nq * 100) / 100,
            Ngamma: Math.round(Ngamma * 100) / 100,
            shapeFactors: {
                sc: Math.round(sc * 100) / 100,
                sq: Math.round(sq * 100) / 100,
                sgamma: Math.round(sgamma * 100) / 100
            },
            depthFactors: {
                dc: Math.round(dc * 100) / 100,
                dq: Math.round(dq * 100) / 100,
                dgamma: Math.round(dgamma * 100) / 100
            },
            inclinationFactors: {
                ic: Math.round(ic * 100) / 100,
                iq: Math.round(iq * 100) / 100,
                igamma: Math.round(igamma * 100) / 100
            },
            B_effectiveM: Math.round(B_eff * 100) / 100,
            L_effectiveM: Math.round(L_eff * 100) / 100,
            eccentricityB_m: Math.round(eB * 100) / 100,
            eccentricityL_m: Math.round(eL * 100) / 100,
            effectiveAreaM2: Math.round(effectiveArea * 100) / 100,
            effectiveSurchargeQ_kPa: Math.round(q_surcharge * 100) / 100,
            effectiveSoilGamma_kN_m3: Math.round(gamma_wedge * 100) / 100,
            characteristicBearingCapacityQk_kPa: Math.round(qk * 100) / 100,
            resistanceFactorGammaRv: gammaRv,
            designBearingCapacityQt_kPa: Math.round(qt * 100) / 100,
            designAppliedPressureQd_kPa: Math.round(q_applied * 100) / 100,
            demandCapacityRatioDCR: Math.round(dcr * 100) / 100,
            isSafe,
            calculationSteps,
            assumptions,
            invalidityConditions,
            settlementDisclaimer
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-039-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'FoundationBearingCapacity',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            standardReference: standardCitation,
            methodologyCitation: 'TBDY 2018 Tablo 16.2 / Vesic (1973) / Meyerhof (1963)',
            assumptions,
            validationStatus: warnings.length > 0 ? 'warning' : 'success',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
