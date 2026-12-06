/**
 * src/modules/civil/EarthPressure/engine.ts
 *
 * Canonical ID: NEW-037 (G3-B Geotechnical Package)
 * Module: Aktif / Pasif Toprak Basıncı ve İtki Analizi (Lateral Earth Pressure Solver)
 *
 * Normative Standards:
 * - Rankine (1857): On the Stability of Loose Earth
 * - Coulomb (1776): Essai sur une application des règles de maximis et minimis
 * - TBDY 2018 Ek 16D & Mononobe-Okabe (1926/1929): Deprem Etkisinde Dayanma Yapılarına Gelen Toprak İtkileri
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type EarthPressureTheory = 'RANKINE' | 'COULOMB' | 'MONONOBE_OKABE';

export interface EarthPressureInput {
    theory: EarthPressureTheory;
    /** Duvar Toplam Yüksekliği H (m) */
    wallHeightM: number;
    /** Zemin Doğal / Kuru Birim Hacim Ağırlığı γ (kN/m³) */
    gammaKNm3: number;
    /** Zemin Doygun Birim Hacim Ağırlığı γ_sat (kN/m³ - su tablası altı için) */
    gammaSatKNm3?: number;
    /** Efektif Kohezyon c' (kPa) */
    cohesionKPa: number;
    /** Efektif İçsel Sürtünme Açısı φ' (derece) */
    frictionAngleDeg: number;
    /** Duvar-Zemin Sürtünme Açısı δ (derece - Coulomb / M-O için, tipik 0.5φ - 0.67φ) */
    wallFrictionDeg?: number;
    /** Dolgu Yüzeyi Eğim Açısı β (derece - yataydan yukarı +) */
    backfillSlopeDeg?: number;
    /** Duvar Sırtı Eğim Açısı θ (derece - düşeyden sapma, tipik 0) */
    wallBackSlopeDeg?: number;
    /** Sürşarj Yükü q (kPa) */
    surchargeKPa?: number;
    /** Yeraltı Su Tablası Derinliği Hw (m - yüzeyden itibaren, H'den büyükse su yok) */
    waterTableDepthM?: number;
    /** Yatay Deprem Katsayısı kh (TBDY Denklem 16D.1) */
    kh?: number;
    /** Düşey Deprem Katsayısı kv (TBDY Denklem 16D.2) */
    kv?: number;
}

export interface PressureAtDepth {
    depthM: number;
    sigmaV_effectiveKPa: number;
    poreWaterPressureKPa: number;
    activeLateralPressureKPa: number;
    passiveLateralPressureKPa: number;
}

export interface CalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface EarthPressureResult {
    theory: EarthPressureTheory;
    standardCitation: string;
    /** Aktif Toprak Basıncı Katsayısı Ka (veya Kae) */
    Ka: number;
    /** Pasif Toprak Basıncı Katsayısı Kp */
    Kp: number;
    /** Sükunette Toprak Basıncı Katsayısı K0 (Jaky 1944: 1 - sinφ) */
    K0: number;
    /** Çekme Çatlağı Derinliği zc (m) */
    tensionCrackDepthM: number;
    /** Toplam Statik Aktif Toprak İtkisi Pa (kN/m) */
    activeThrustPaKNm: number;
    /** Aktif İtki Uygulama Noktası Taban Kotu ya (m) */
    activeThrustHeightM: number;
    /** Toplam Pasif Toprak İtkisi Pp (kN/m) */
    passiveThrustPpKNm: number;
    /** Su Basıncı İtkisi Pw (kN/m) */
    waterThrustPwKNm: number;
    /** Su İtkisi Uygulama Noktası yw (m) */
    waterThrustHeightM: number;
    /** Sismik Dinamik İtki Artışı ΔPae (kN/m - Mononobe-Okabe durumunda) */
    seismicDynamicThrustDeltaPaeKNm: number;
    /** Toplam Sismik Aktif İtki Pae = Pa + ΔPae (kN/m) */
    totalSeismicThrustPaeKNm: number;
    /** Sismik İtki Uygulama Noktası yae (m) */
    seismicThrustHeightM: number;
    /** Derinlik boyunca gerilme profili */
    pressureProfile: PressureAtDepth[];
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

export class EarthPressureEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-037';

    static calculate(input: EarthPressureInput): {
        result: EarthPressureResult;
        metadata: EngineMetadata;
    } {
        // Validation
        if (!Number.isFinite(input.wallHeightM) || input.wallHeightM <= 0) {
            throw new Error('Duvar yüksekliği (H) pozitif ve sıfırdan büyük olmalıdır.');
        }
        if (!Number.isFinite(input.gammaKNm3) || input.gammaKNm3 <= 0) {
            throw new Error('Zemin birim hacim ağırlığı (γ) pozitif olmalıdır.');
        }
        if (!Number.isFinite(input.frictionAngleDeg) || input.frictionAngleDeg < 0 || input.frictionAngleDeg > 50) {
            throw new Error('İçsel sürtünme açısı (φ\') 0° ile 50° arasında olmalıdır.');
        }
        if (input.cohesionKPa < 0) {
            throw new Error('Kohezyon c\' negatif olamaz.');
        }

        const H = input.wallHeightM;
        const gamma = input.gammaKNm3;
        const gammaSat = input.gammaSatKNm3 && input.gammaSatKNm3 > gamma ? input.gammaSatKNm3 : gamma + 2.0;
        const gammaW = 9.81;
        const c = input.cohesionKPa;
        const phiDeg = input.frictionAngleDeg;
        const phiRad = (phiDeg * Math.PI) / 180;
        const deltaDeg = input.wallFrictionDeg ?? (input.theory === 'RANKINE' ? 0 : (2 / 3) * phiDeg);
        const deltaRad = (deltaDeg * Math.PI) / 180;
        const betaDeg = input.backfillSlopeDeg ?? 0;
        const betaRad = (betaDeg * Math.PI) / 180;
        const thetaDeg = input.wallBackSlopeDeg ?? 0;
        const thetaRad = (thetaDeg * Math.PI) / 180;
        const q = input.surchargeKPa ?? 0;
        const Hw = input.waterTableDepthM !== undefined && input.waterTableDepthM >= 0 ? input.waterTableDepthM : Infinity;
        const kh = input.kh ?? 0;
        const kv = input.kv ?? 0;

        if (betaDeg >= phiDeg) {
            throw new Error(`Dolgu eğim açısı β (${betaDeg}°) içsel sürtünme açısından φ' (${phiDeg}°) küçük olmalıdır.`);
        }

        const warnings: string[] = [];
        const assumptions: string[] = [
            'Zemin homojen, izotrop ve Mohr-Coulomb göçme kriterine uygundur.',
            'Kohezyon kaynaklı çekme gerilmesi bölgesinde (zc) toprak itkisi sıfır kabul edilmiştir.',
            'Yeraltı suyu seviyesi altındaki zemin tabakasında batık birim ağırlık (γ\' = γ_sat - γ_w) ve hidrostatik basınç ayrı toplanmıştır.'
        ];
        const invalidityConditions: string[] = [
            'Şevli dolguda β ≥ φ\' durumunda sonsuz şev kayması oluşur.',
            'Deprem analizinde θ + ψ ≥ φ\' durumunda Mononobe-Okabe göçme düzlemi oluşamaz.'
        ];

        // 1. Sükunette Basınç Katsayısı K0 (Jaky 1944)
        const K0 = 1 - Math.sin(phiRad);

        // 2. Katsayılar (Ka, Kp)
        let Ka = 0;
        let Kp = 0;
        let standardCitation = '';

        if (input.theory === 'RANKINE') {
            standardCitation = 'Rankine (1857) Limit Denge Toprak Basıncı';
            if (betaDeg === 0) {
                Ka = Math.pow(Math.tan(Math.PI / 4 - phiRad / 2), 2);
                Kp = Math.pow(Math.tan(Math.PI / 4 + phiRad / 2), 2);
            } else {
                const cosBeta = Math.cos(betaRad);
                const cosPhi = Math.cos(phiRad);
                const sqrtDisc = Math.sqrt(Math.max(0, cosBeta * cosBeta - cosPhi * cosPhi));
                Ka = cosBeta * ((cosBeta - sqrtDisc) / (cosBeta + sqrtDisc));
                Kp = cosBeta * ((cosBeta + sqrtDisc) / (cosBeta - sqrtDisc));
            }
        } else if (input.theory === 'COULOMB') {
            standardCitation = 'Coulomb (1776) Kama Teorisi (Duvar Sürtünmeli)';
            // Ka Coulomb
            const numA = Math.pow(Math.cos(phiRad - thetaRad), 2);
            const denA1 = Math.pow(Math.cos(thetaRad), 2) * Math.cos(thetaRad + deltaRad);
            const termA = Math.sin(phiRad + deltaRad) * Math.sin(phiRad - betaRad);
            const termA2 = Math.cos(thetaRad + deltaRad) * Math.cos(thetaRad - betaRad);
            const bracketA = 1 + Math.sqrt(Math.max(0, termA / termA2));
            Ka = numA / (denA1 * Math.pow(bracketA, 2));

            // Kp Coulomb
            const numP = Math.pow(Math.cos(phiRad + thetaRad), 2);
            const denP1 = Math.pow(Math.cos(thetaRad), 2) * Math.cos(thetaRad - deltaRad);
            const termP = Math.sin(phiRad + deltaRad) * Math.sin(phiRad + betaRad);
            const termP2 = Math.cos(thetaRad - deltaRad) * Math.cos(thetaRad - betaRad);
            const bracketP = 1 - Math.sqrt(Math.max(0, termP / termP2));
            Kp = numP / (denP1 * Math.pow(bracketP, 2));
        } else {
            // MONONOBE_OKABE (TBDY 2018 Ek 16D)
            standardCitation = 'TBDY 2018 Ek 16D & Mononobe-Okabe Sismik İtki';
            const psiRad = Math.atan(kh / Math.max(0.001, 1 - kv));
            const psiDeg = (psiRad * 180) / Math.PI;

            if (phiDeg - psiDeg - betaDeg < 0) {
                warnings.push('Sismik atalet açısı ψ dolgu eğimiyle kritik sınıra yakındır (φ\' - ψ - β < 0).');
            }

            const numAE = Math.pow(Math.cos(phiRad - psiRad - thetaRad), 2);
            const denAE1 = Math.cos(psiRad) * Math.pow(Math.cos(thetaRad), 2) * Math.cos(psiRad + thetaRad + deltaRad);
            const termAE = Math.sin(phiRad + deltaRad) * Math.sin(Math.max(0, phiRad - psiRad - betaRad));
            const termAE2 = Math.cos(psiRad + thetaRad + deltaRad) * Math.cos(thetaRad - betaRad);
            const bracketAE = 1 + Math.sqrt(Math.max(0, termAE / termAE2));
            Ka = numAE / (denAE1 * Math.pow(bracketAE, 2));

            // Statik Ka Coulomb
            const numA = Math.pow(Math.cos(phiRad - thetaRad), 2);
            const denA1 = Math.pow(Math.cos(thetaRad), 2) * Math.cos(thetaRad + deltaRad);
            const termA = Math.sin(phiRad + deltaRad) * Math.sin(phiRad - betaRad);
            const termA2 = Math.cos(thetaRad + deltaRad) * Math.cos(thetaRad - betaRad);
            const bracketA = 1 + Math.sqrt(Math.max(0, termA / termA2));
            const staticKa = numA / (denA1 * Math.pow(bracketA, 2));

            Kp = Math.pow(Math.tan(Math.PI / 4 + phiRad / 2), 2); // Rankine approx for passive
        }

        // 3. Çekme çatlağı derinliği zc (Rankine kohezyonlu zemin)
        let zc = 0;
        if (c > 0 && Ka > 0) {
            zc = (2 * c) / (gamma * Math.sqrt(Ka)) - q / gamma;
            zc = Math.max(0, Math.min(H, zc));
        }

        // 4. Derinlik boyunca gerilme profili ve entegrasyon
        const depthSteps = 10;
        const dz = H / depthSteps;
        const pressureProfile: PressureAtDepth[] = [];

        let totalPaMoment = 0;
        let totalActiveThrust = 0;
        let totalPassiveThrust = 0;
        let totalWaterThrust = 0;
        let totalWaterMoment = 0;

        for (let i = 0; i <= depthSteps; i++) {
            const z = i * dz;
            let sigmaV_eff = q;
            let u = 0;

            if (z <= Hw) {
                sigmaV_eff += gamma * z;
                u = 0;
            } else {
                sigmaV_eff += gamma * Hw + (gammaSat - gammaW) * (z - Hw);
                u = gammaW * (z - Hw);
            }

            // Aktif yatay gerilme: σ'a = Ka * σ'v - 2c*sqrt(Ka)
            let sigmaA_eff = Ka * sigmaV_eff - (c > 0 ? 2 * c * Math.sqrt(Ka) : 0);
            if (sigmaA_eff < 0) sigmaA_eff = 0; // Çekme çatlağı ihmali

            // Pasif yatay gerilme: σ'p = Kp * σ'v + 2c*sqrt(Kp)
            const sigmaP_eff = Kp * sigmaV_eff + (c > 0 ? 2 * c * Math.sqrt(Kp) : 0);

            pressureProfile.push({
                depthM: Math.round(z * 100) / 100,
                sigmaV_effectiveKPa: Math.round(sigmaV_eff * 100) / 100,
                poreWaterPressureKPa: Math.round(u * 100) / 100,
                activeLateralPressureKPa: Math.round(sigmaA_eff * 100) / 100,
                passiveLateralPressureKPa: Math.round(sigmaP_eff * 100) / 100
            });
        }

        // Sayısal trapezoid integrali ile itki ve moment hesabı
        for (let i = 0; i < depthSteps; i++) {
            const z1 = pressureProfile[i].depthM;
            const z2 = pressureProfile[i + 1].depthM;
            const p1 = pressureProfile[i].activeLateralPressureKPa;
            const p2 = pressureProfile[i + 1].activeLateralPressureKPa;
            const u1 = pressureProfile[i].poreWaterPressureKPa;
            const u2 = pressureProfile[i + 1].poreWaterPressureKPa;
            const pp1 = pressureProfile[i].passiveLateralPressureKPa;
            const pp2 = pressureProfile[i + 1].passiveLateralPressureKPa;

            const segmentDz = z2 - z1;
            const segmentPa = ((p1 + p2) / 2) * segmentDz;
            const segmentPw = ((u1 + u2) / 2) * segmentDz;
            const segmentPp = ((pp1 + pp2) / 2) * segmentDz;

            // Taban kotundan yükseklik arm_y = H - z_mid
            const zMid = (z1 + z2) / 2;
            const armY = H - zMid;

            totalActiveThrust += segmentPa;
            totalPaMoment += segmentPa * armY;

            totalWaterThrust += segmentPw;
            totalWaterMoment += segmentPw * armY;

            totalPassiveThrust += segmentPp;
        }

        const activeThrustHeight = totalActiveThrust > 0 ? totalPaMoment / totalActiveThrust : H / 3;
        const waterThrustHeight = totalWaterThrust > 0 ? totalWaterMoment / totalWaterThrust : (H - Hw) / 3;

        // Mononobe-Okabe Sismik İtki Artışı (TBDY Ek 16D)
        let deltaPae = 0;
        let totalPae = totalActiveThrust;
        let seismicThrustHeight = activeThrustHeight;

        if (kh > 0 || input.theory === 'MONONOBE_OKABE') {
            // Statik Ka Coulomb
            const staticKa = Math.pow(Math.tan(Math.PI / 4 - phiRad / 2), 2);
            const staticThrust = 0.5 * gamma * H * H * staticKa;
            const totalSeismicCalc = 0.5 * gamma * H * H * (1 - kv) * Ka;
            deltaPae = Math.max(0, totalSeismicCalc - staticThrust);
            totalPae = totalActiveThrust + deltaPae;
            // Seed & Whitman (1970) ve TBDY Ek 16D uyarınca sismik artış itkisi 0.6H'den etkir
            seismicThrustHeight = (totalActiveThrust * activeThrustHeight + deltaPae * (0.6 * H)) / totalPae;
        }

        const calculationSteps: CalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Aktif Toprak Basıncı Katsayısı Ka',
                formula: input.theory === 'RANKINE' ? 'tan²(45° - φ/2)' : 'Coulomb / M-O formülasyonu',
                substitution: `φ = ${phiDeg}°, δ = ${deltaDeg}°, β = ${betaDeg}°`,
                value: Math.round(Ka * 1000) / 1000,
                unit: '-'
            },
            {
                stepNumber: 2,
                label: 'Pasif Toprak Basıncı Katsayısı Kp',
                formula: 'tan²(45° + φ/2)',
                substitution: `φ = ${phiDeg}°`,
                value: Math.round(Kp * 1000) / 1000,
                unit: '-'
            },
            {
                stepNumber: 3,
                label: 'Sükunette Toprak Basıncı Katsayısı K0',
                formula: '1 - sin(φ)',
                substitution: `1 - sin(${phiDeg}°)`,
                value: Math.round(K0 * 1000) / 1000,
                unit: '-'
            },
            {
                stepNumber: 4,
                label: 'Çekme Çatlağı Derinliği zc',
                formula: '(2*c)/(γ*√Ka) - q/γ',
                substitution: `(2*${c}) / (${gamma} * √${Ka.toFixed(3)}) - ${q}/${gamma}`,
                value: Math.round(zc * 100) / 100,
                unit: 'm'
            },
            {
                stepNumber: 5,
                label: 'Toplam Aktif Toprak İtkisi Pa',
                formula: '∫ σ\'a dz',
                substitution: `Derinlik entegrasyonu (H = ${H} m)`,
                value: Math.round(totalActiveThrust * 100) / 100,
                unit: 'kN/m'
            },
            {
                stepNumber: 6,
                label: 'Su Basıncı İtkisi Pw',
                formula: '0.5 * γw * (H - Hw)²',
                substitution: Hw < H ? `0.5 * 9.81 * (${H} - ${Hw})²` : 'Su tablası yok (0)',
                value: Math.round(totalWaterThrust * 100) / 100,
                unit: 'kN/m'
            }
        ];

        const result: EarthPressureResult = {
            theory: input.theory,
            standardCitation,
            Ka: Math.round(Ka * 1000) / 1000,
            Kp: Math.round(Kp * 1000) / 1000,
            K0: Math.round(K0 * 1000) / 1000,
            tensionCrackDepthM: Math.round(zc * 100) / 100,
            activeThrustPaKNm: Math.round(totalActiveThrust * 100) / 100,
            activeThrustHeightM: Math.round(activeThrustHeight * 100) / 100,
            passiveThrustPpKNm: Math.round(totalPassiveThrust * 100) / 100,
            waterThrustPwKNm: Math.round(totalWaterThrust * 100) / 100,
            waterThrustHeightM: Math.round(waterThrustHeight * 100) / 100,
            seismicDynamicThrustDeltaPaeKNm: Math.round(deltaPae * 100) / 100,
            totalSeismicThrustPaeKNm: Math.round(totalPae * 100) / 100,
            seismicThrustHeightM: Math.round(seismicThrustHeight * 100) / 100,
            pressureProfile,
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-037-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'EarthPressure',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            standardReference: standardCitation,
            methodologyCitation: 'Rankine (1857) / Coulomb (1776) / TBDY 2018 Ek 16D Mononobe-Okabe',
            assumptions,
            validationStatus: warnings.length > 0 ? 'warning' : 'success',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
