/**
 * src/modules/civil/PunchingShear/engine.ts
 *
 * Canonical ID: NEW-026 (G3-B Structural Package)
 * Module: Zımbalama Kesmesi ve Donatı Tahkiki (Punching Shear Verification Solver)
 *
 * Normative Standards:
 * - TS 500:2000: Betonarme Yapıların Tasarım ve Yapım Kuralları (Madde 8.3.1 & 12.3)
 * - TBDY 2018: Türkiye Bina Deprem Yönetmeliği (Madde 7.11 — Kirişsiz Döşemeler)
 * - Eurocode 2: EN 1992-1-1:2004 Section 6.4 (Punching)
 * - ACI 318-19: Building Code Requirements for Structural Concrete (Section 22.6)
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type PunchingStandard = 'TR_TS_500_2000' | 'EN_1992_1_1' | 'US_ACI_318_19';
export type StructuralElementType = 'FLAT_SLAB' | 'RAFT_FOUNDATION';
export type ColumnLocationType = 'INTERIOR' | 'EDGE' | 'CORNER';

export interface PunchingShearInput {
    standard: PunchingStandard;
    elementType: StructuralElementType;
    columnLocation: ColumnLocationType;
    /** Kolon Genişliği c1 (mm - x doğrultusu) */
    columnC1Mm: number;
    /** Kolon Derinliği c2 (mm - y doğrultusu) */
    columnC2Mm: number;
    /** Döşeme / Temel Toplam Kalınlığı h (mm) */
    slabThicknessMm: number;
    /** Net Paspayı cnom (mm) */
    concreteCoverMm?: number;
    /** Boyuna Çekme Donatısı Çapı φ (mm) */
    flexuralRebarDiameterMm?: number;
    /** Tasarım Eksenel Kolon Yükü Vd (kN) */
    designAxialLoadVdKN: number;
    /** Bitişik Momentten Kaynaklı Dışmerkezlik Faktörü β (Opsiyonel: İç 1.15, Kenar 1.40, Köşe 1.50) */
    eccentricityBetaFactor?: number;
    /** Beton Karakteristik Basınç Dayanımı fck (MPa, örn. 25, 30, 35) */
    fckMPa: number;
    /** Zımbalama Donatısı Çeliği fyk (MPa, örn. 420) */
    fykShearMPa?: number;
    /** Boyuna Donatı Oranı ρl (% örn. 0.8 için 0.008 - Eurocode 2 için) */
    longitudinalRebarRatio?: number;
    /** Temel durumunda ortalama net taban zemin gerilmesi q_soil (kPa) */
    soilReactionKPa?: number;
}

export interface CalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface PunchingShearResult {
    standard: PunchingStandard;
    elementType: StructuralElementType;
    columnLocation: ColumnLocationType;
    standardCitation: string;
    /** Faydalı Yükseklik d (mm) */
    effectiveDepthMm: number;
    /** Kritik Zımbalama Çevresi up / u1 (mm) */
    criticalPerimeterMm: number;
    /** Kritik Çevre Alanı Ap (m²) */
    criticalPerimeterAreaM2: number;
    /** Net Tasarım Zımbalama Kuvveti Vpd (kN) */
    designPunchingForceVpdKN: number;
    /** Betondan Gelen Zımbalama Dayanımı Vcr / VRd,c (kN) */
    concretePunchingResistanceVcrKN: number;
    /** Donatısız Zımbalama Kapasite Oranı (DCR_unreinforced) */
    dcrWithoutShearRebar: number;
    /** Donatı Gerekli mi? */
    isShearReinforcementRequired: boolean;
    /** Maksimum Ezilme Dayanımı Sınırı Vpr,max / VRd,max (kN) */
    maxCrushingLimitVprMaxKN: number;
    /** Kesit Ezilme Sınırını Sağlıyor mu? (Vpd <= Vpr,max) */
    isCrushingSafe: boolean;
    /** Gerekli Zımbalama Donatısı Alanı Asw (mm²) */
    requiredAswMm2: number;
    /** Donatılı Nihai Dayanım Vpr (kN) */
    finalReinforcedResistanceVprKN: number;
    /** Nihai Kapasite Oranı (DCR_final) */
    finalDCR: number;
    /** TS 500 Md. 8.3.1 moment-transfer factor γ used in Vpr = γ·fctd·up·d (1 = no reduction). */
    ts500Gamma: number;
    /** false: γ was not computed (no unbalanced moments are input); γ = 1 is an assumption, see warnings. */
    ts500GammaComputed: boolean;
    calculationSteps: CalculationStep[];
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

export class PunchingShearEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-026';

    static calculate(input: PunchingShearInput): {
        result: PunchingShearResult;
        metadata: EngineMetadata;
    } {
        // Validation
        if (!Number.isFinite(input.columnC1Mm) || input.columnC1Mm <= 0 || !Number.isFinite(input.columnC2Mm) || input.columnC2Mm <= 0) {
            throw new Error('Kolon boyutları (c1, c2) pozitif olmalıdır.');
        }
        if (!Number.isFinite(input.slabThicknessMm) || input.slabThicknessMm <= 0) {
            throw new Error('Döşeme/temel kalınlığı (h) pozitif olmalıdır.');
        }
        if (!Number.isFinite(input.designAxialLoadVdKN) || input.designAxialLoadVdKN <= 0) {
            throw new Error('Eksenel yük Vd pozitif bir basınç yükü olmalıdır.');
        }
        if (input.fckMPa <= 0) {
            throw new Error('Beton karakteristik dayanımı fck pozitif olmalıdır.');
        }

        const c1 = input.columnC1Mm;
        const c2 = input.columnC2Mm;
        const h = input.slabThicknessMm;
        const cnom = input.concreteCoverMm ?? (input.elementType === 'RAFT_FOUNDATION' ? 40.0 : 25.0);
        const phiBar = input.flexuralRebarDiameterMm ?? 16.0;
        const d = Math.max(20, h - cnom - phiBar); // average effective depth

        // Dışmerkezlik Katsayısı β
        let beta = input.eccentricityBetaFactor;
        if (!beta || beta < 1.0) {
            if (input.columnLocation === 'INTERIOR') beta = 1.15;
            else if (input.columnLocation === 'EDGE') beta = 1.40;
            else beta = 1.50; // CORNER
        }

        const warnings: string[] = [];
        const assumptions = [
            'TS 500 Madde 8.3.1 ve Eurocode 2 Bölüm 6.4 kritik çevre modelleri uygulanmıştır.',
            'Temel durumunda kritik çevre içindeki zemin taban reaksiyonu zımbalama kuvvetini azaltıcı yönde çıkarılmıştır.',
            'Zımbalama donatısı ile artırılabilecek maksimum zımbalama dayanımı TS 500 uyarınca 1.5*Vcr ile sınırlandırılmıştır.'
        ];
        const invalidityConditions = [
            'Kritik çevre içinde büyük döşeme yırtıkları (boşluklar) bulunması durumunda çevre kısaltılmalıdır.',
            'Düzlem içi çekme gerilmeleri bulunan döşemelerde zımbalama dayanımı ayrıca azaltılmalıdır.'
        ];

        let standardCitation = '';
        let up = 0; // Kritik çevre (mm)
        let Ap = 0; // Kritik çevre alanı (m²)
        let Vcr = 0; // Betondan gelen dayanım (kN)
        let VprMax = 0; // Maksimum ezilme dayanımı (kN)

        let ts500GammaComputed = true;
        // 1. TS 500 ve Eurocode 2 Kritik Çevre ve Dayanım Hesabı
        if (input.standard === 'EN_1992_1_1') {
            standardCitation = 'Eurocode 2: EN 1992-1-1:2004 §6.4 (2d Kritik Çevresi)';
            // Eurocode 2: 2d mesafede kontrol çevresi u1 (köşeler yuvarlatılmış)
            if (input.columnLocation === 'INTERIOR') {
                up = 2 * (c1 + c2) + 2 * Math.PI * (2 * d);
                Ap = ((c1 + 4 * d) * (c2 + 4 * d) - (4 - Math.PI) * Math.pow(2 * d, 2)) / 1e6;
            } else if (input.columnLocation === 'EDGE') {
                up = c1 + 2 * c2 + Math.PI * (2 * d);
                Ap = ((c1 + 2 * d) * (c2 + 4 * d)) / 1e6;
            } else {
                // CORNER
                up = c1 + c2 + 0.5 * Math.PI * (2 * d);
                Ap = ((c1 + 2 * d) * (c2 + 2 * d)) / 1e6;
            }

            const rhoL = input.longitudinalRebarRatio ?? 0.008;
            const k = Math.min(2.0, 1.0 + Math.sqrt(200.0 / d));
            const CRdc = 0.18 / 1.5;
            const vMin = 0.035 * Math.pow(k, 1.5) * Math.sqrt(input.fckMPa);
            const vRdc = Math.max(vMin, CRdc * k * Math.pow(100.0 * rhoL * input.fckMPa, 1.0 / 3.0)); // MPa
            Vcr = (vRdc * up * d) / 1000.0; // kN

            // Maksimum ezilme dayanımı: Kolon çevresi u0 üzerinde
            const u0 = input.columnLocation === 'INTERIOR' ? 2 * (c1 + c2) : (input.columnLocation === 'EDGE' ? c1 + 2 * c2 : c1 + c2);
            const nu = 0.6 * (1.0 - input.fckMPa / 250.0);
            const fcd = input.fckMPa / 1.5;
            const vRdMax = 0.5 * nu * fcd;
            VprMax = (vRdMax * u0 * d) / 1000.0;

        } else {
            // TR_TS_500_2000 & TBDY 2018 (veya US_ACI_318_19)
            standardCitation = 'TS 500:2000 Madde 8.3.1 & TBDY 2018 Md. 7.11 (d/2 Kritik Çevresi)';
            // TS 500: d/2 mesafesinde kontrol çevresi up
            if (input.columnLocation === 'INTERIOR') {
                up = 2 * (c1 + c2) + 4 * d;
                Ap = ((c1 + d) * (c2 + d)) / 1e6;
            } else if (input.columnLocation === 'EDGE') {
                up = 2 * c1 + c2 + 2 * d;
                Ap = ((c1 + d / 2) * (c2 + d)) / 1e6;
            } else {
                // CORNER
                up = c1 + c2 + d;
                Ap = ((c1 + d / 2) * (c2 + d / 2)) / 1e6;
            }

            // fctd (MPa) = 0.35 * sqrt(fck) / 1.5 (veya TS 500 değerleri)
            const fctd = (0.35 * Math.sqrt(input.fckMPa)) / 1.5;

            // TS 500 Md. 8.3.1: Vpr = γ·fctd·up·d, γ reduces the resistance for unbalanced moment transfer.
            // The old code used γ = min(1, 1 + 2/βc), which is always 1 (1 + 2/βc ≥ 1): it looked like a
            // calculation but never reduced anything. The tool has no moment inputs, so γ is NOT computed:
            // γ = 1 is stated as an assumption and the EC2-style β on Vpd (below) stands in for eccentricity.
            const gammaPunch = 1.0;
            ts500GammaComputed = false;
            warnings.push(`TS 500 Md. 8.3.1 γ (unbalanced moment transfer) is not computed — no column moments are input; γ = 1 is assumed. Eccentricity is covered only by β = ${beta.toFixed(2)} on Vpd (EC2 §6.4.3(6) approximate values), which is not the TS 500 method. Check γ by hand where moments are transferred / TS 500 γ hesaplanmadı (γ = 1 varsayıldı).`);

            Vcr = (gammaPunch * fctd * up * d) / 1000.0; // kN
            // TS 500 Md. 8.3.1 Donatı ile taşınabilecek maksimum üst sınır: 1.5 * Vcr
            VprMax = 1.5 * Vcr;
        }

        // 2. Net Tasarım Zımbalama Yükü Vpd
        let Vpd = beta * input.designAxialLoadVdKN;
        if (input.elementType === 'RAFT_FOUNDATION' && input.soilReactionKPa && input.soilReactionKPa > 0) {
            const deltaSoil = input.soilReactionKPa * Ap;
            Vpd = Math.max(0, beta * (input.designAxialLoadVdKN - deltaSoil));
        }

        // 3. Kapasite Oranları ve Donatı
        const dcrUnreinforced = Vpd / Vcr;
        const isShearReinforcementRequired = dcrUnreinforced > 1.0;
        const isCrushingSafe = Vpd <= VprMax;

        if (!isCrushingSafe) {
            warnings.push(`Tasarım zımbalama kuvveti (${Vpd.toFixed(1)} kN) maksimum beton ezilme sınırını (${VprMax.toFixed(1)} kN) aşmaktadır! Döşeme/temel kalınlığı artırılmalıdır; donatı tek başına yeterli olamaz.`);
        }

        // Gerekli Zımbalama Donatısı Asw
        // TS 500: Vpr = 0.5 * Vcr + 0.8 * Asw * fywd <= 1.5 * Vcr
        let requiredAsw = 0;
        let finalVpr = Vcr;
        const fywd = (input.fykShearMPa ?? 420.0) / 1.15;

        if (isShearReinforcementRequired && isCrushingSafe) {
            const neededFromSteel = Vpd - 0.5 * Vcr; // kN
            requiredAsw = (neededFromSteel * 1000.0) / (0.8 * fywd); // mm²
            finalVpr = Math.min(VprMax, 0.5 * Vcr + (0.8 * requiredAsw * fywd) / 1000.0);
        } else if (!isShearReinforcementRequired) {
            finalVpr = Vcr;
        } else {
            finalVpr = VprMax;
        }

        const finalDCR = Vpd / finalVpr;

        const calculationSteps: CalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Faydalı Yükseklik d',
                formula: 'd = h - cnom - φ',
                substitution: `${h} - ${cnom} - ${phiBar}`,
                value: d,
                unit: 'mm'
            },
            {
                stepNumber: 2,
                label: 'Kritik Zımbalama Çevresi',
                formula: input.standard === 'EN_1992_1_1' ? 'u1 (2d mesafede)' : 'up (d/2 mesafede)',
                substitution: `Kolon: ${c1}x${c2} mm, Konum: ${input.columnLocation}`,
                value: Math.round(up),
                unit: 'mm'
            },
            {
                stepNumber: 3,
                label: 'Beton Zımbalama Dayanımı Vcr',
                formula: 'γ * fctd * up * d',
                substitution: `${input.standard === 'EN_1992_1_1' ? '' : 'γ = 1 (assumed, not computed), '}fctd = ${((0.35 * Math.sqrt(input.fckMPa)) / 1.5).toFixed(2)} MPa, up = ${Math.round(up)} mm, d = ${d} mm`,
                value: Math.round(Vcr * 100) / 100,
                unit: 'kN'
            },
            {
                stepNumber: 4,
                label: 'Tasarım Zımbalama Kuvveti Vpd',
                formula: 'β * (Vd - ΔV_soil)',
                substitution: `${beta.toFixed(2)} * ${input.designAxialLoadVdKN.toFixed(1)} kN`,
                value: Math.round(Vpd * 100) / 100,
                unit: 'kN'
            },
            {
                stepNumber: 5,
                label: 'Maksimum Ezilme Dayanımı Sınırı Vpr,max',
                formula: '1.5 * Vcr (TS 500) veya 0.5*nu*fcd*u0*d (EC2)',
                substitution: `${VprMax.toFixed(1)} kN`,
                value: Math.round(VprMax * 100) / 100,
                unit: 'kN'
            },
            {
                stepNumber: 6,
                label: 'Gerekli Zımbalama Donatısı Alanı Asw',
                formula: '(Vpd - 0.5*Vcr) / (0.8*fywd)',
                substitution: isShearReinforcementRequired ? `(${Vpd.toFixed(1)} - 0.5*${Vcr.toFixed(1)}) / (0.8*${fywd.toFixed(0)})` : 'Donatı gerekmiyor (Vpd <= Vcr)',
                value: Math.round(requiredAsw),
                unit: 'mm²'
            }
        ];

        const result: PunchingShearResult = {
            standard: input.standard,
            elementType: input.elementType,
            columnLocation: input.columnLocation,
            standardCitation,
            effectiveDepthMm: d,
            criticalPerimeterMm: Math.round(up),
            criticalPerimeterAreaM2: Math.round(Ap * 1000) / 1000,
            designPunchingForceVpdKN: Math.round(Vpd * 100) / 100,
            concretePunchingResistanceVcrKN: Math.round(Vcr * 100) / 100,
            dcrWithoutShearRebar: Math.round(dcrUnreinforced * 100) / 100,
            isShearReinforcementRequired,
            maxCrushingLimitVprMaxKN: Math.round(VprMax * 100) / 100,
            isCrushingSafe,
            requiredAswMm2: Math.round(requiredAsw),
            finalReinforcedResistanceVprKN: Math.round(finalVpr * 100) / 100,
            finalDCR: Math.round(finalDCR * 100) / 100,
            ts500Gamma: 1,
            ts500GammaComputed, // true also where TS 500 γ does not apply (EC2 / ACI branches)
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-026-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'PunchingShear',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            standardReference: standardCitation,
            methodologyCitation: 'TS 500:2000 Madde 8.3.1 / TBDY 2018 Md. 7.11 / Eurocode 2 §6.4',
            assumptions,
            validationStatus: warnings.length > 0 ? 'warning' : 'success',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
