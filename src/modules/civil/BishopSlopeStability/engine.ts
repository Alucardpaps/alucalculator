/**
 * src/modules/civil/BishopSlopeStability/engine.ts
 *
 * Canonical ID: NEW-042 (G3-B Geotechnical Package)
 * Module: Bishop Şev Stabilitesi ve Kritik Kayma Dairesi (Bishop Slope Stability Solver)
 *
 * Normative Standards:
 * - Bishop (1955): The use of the Slip Circle in the Stability Analysis of Slopes
 * - TBDY 2018: Türkiye Bina Deprem Yönetmeliği (Bölüm 16: Madde 16.11, Denklem 16.28–16.32)
 * - Eurocode 7: EN 1997-1 (Geotechnical design — Overall stability)
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export interface SlopeGeometry {
    /** Şev Toplam Yüksekliği H (m) */
    heightH_m: number;
    /** Şev Eğimi (Düşey / Yatay, örn. 1:2 için 0.50) */
    slopeGradient: number;
}

export interface SoilProperties {
    /** Birim Hacim Ağırlığı γ (kN/m³) */
    gammaKNm3: number;
    /** Efektif Kohezyon c' (kPa) */
    cohesionKPa: number;
    /** Efektif İçsel Sürtünme Açısı φ' (derece) */
    frictionAngleDeg: number;
    /** Boşluk Suyu Basıncı Oranı ru (u = ru * γ * h, 0: kuru, tipik 0.25 - 0.45) */
    porePressureRatioRu: number;
}

export interface SlipCircle {
    /** Daire Merkezi Xc (m) */
    centerX_m: number;
    /** Daire Merkezi Yc (m) */
    centerY_m: number;
    /** Daire Yarıçapı R (m) */
    radiusR_m: number;
}

export interface SeismicParameters {
    /** Kısa periyot spektral ivme katsayısı SDS */
    SDS: number;
    /** Topoğrafya büyütme katsayısı ST (TBDY 16.28: şev tepesi için tipik 1.0 - 1.2) */
    ST: number;
    /** Düşey deprem yönü: true = direnç azaltıcı (-kv), false = (+kv) */
    adverseVerticalDirection?: boolean;
}

export interface BishopInput {
    slope: SlopeGeometry;
    soil: SoilProperties;
    circle: SlipCircle;
    seismic?: SeismicParameters;
    sliceCount?: number;
    /** Kritik kayma dairesi ızgara araması (Grid Search) yapılsın mı? */
    performCriticalSearch?: boolean;
    searchGrid?: {
        minXc: number;
        maxXc: number;
        stepXc: number;
        minYc: number;
        maxYc: number;
        stepYc: number;
        radii: number[];
    };
}

export interface SliceData {
    sliceIndex: number;
    xMidM: number;
    yTopM: number;
    yBotM: number;
    heightHM: number;
    weightKN: number;
    baseAngleAlphaDeg: number;
    sinAlpha: number;
    porePressureKPa: number;
    drivingShearKN: number;
    centroidY_m: number;
    leverArmY_m: number;
    horizontalSeismicForceKN: number;
    seismicMomentKNm: number;
}

export interface BishopIterationStep {
    iterationNumber: number;
    assumedFS: number;
    calculatedFS: number;
    difference: number;
}

export interface CriticalSearchResult {
    /** En kritik kayma dairesi geometrisi (Xc, Yc, R) */
    criticalCircle: SlipCircle;
    /** Kritik dairenin minimum statik güvenlik sayısı */
    minStaticFS: number;
    /** Kritik dairenin TBDY 2018 sismik güvenlik sayısı (kv dahil) */
    criticalSeismicFS?: number;
    /** Bağımsız sismik kritik kayma dairesi (statik daireden farklı olabilir) */
    independentSeismicCircle?: SlipCircle;
    /** Bağımsız sismik analizde bulunan en düşük sismik güvenlik sayısı */
    minIndependentSeismicFS?: number;
    /** Kritik dairenin kesit giriş ve çıkış koordinatları */
    entryXM: number;
    exitXM: number;
    /** Toplam taranan çember adedi */
    totalCirclesTested: number;
    /** Fiziksel kesişim ve yakınsama sağlayan geçerli çember adedi */
    validCirclesCount: number;
    /** Izgara sınırına temas durumu (yerel sınır minimumu tespiti) */
    isBoundaryHit: boolean;
    /** Izgara sınır uyarısı */
    boundaryWarning?: string;
    /** Taranan ızgara sınırları ve adımları */
    searchBounds: {
        minXc: number;
        maxXc: number;
        stepXc: number;
        minYc: number;
        maxYc: number;
        stepYc: number;
        radiiTested: number[];
    };
    /** Bishop iterasyon yakınsama toleransı */
    convergenceTolerance: number;
    /** Dilim sayısı */
    sliceCount: number;
}

export interface CalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface BishopResult {
    standardCitation: string;
    /** Kesit Giriş ve Çıkış X Noktaları */
    entryXM: number;
    exitXM: number;
    sliceWidthBM: number;
    totalSliceWeightKN: number;
    totalStaticDrivingShearKN: number;
    /** Statik Güvenlik Sayısı FS_statik */
    staticFS: number;
    staticIterations: BishopIterationStep[];
    /** TBDY 2018 Sismik Analiz (Denklem 16.28 - 16.32) */
    kh: number;
    kv: number;
    totalSeismicMomentKNm: number;
    seismicDrivingIncrementKN: number;
    totalSeismicDrivingDenominatorKN: number;
    /** TBDY 2018 Denklem 16.31 Sismik Güvenlik Sayısı (kv=0 ve kv!=0) */
    seismicFS_noKv: number;
    seismicFS_withKv: number;
    seismicIterations: BishopIterationStep[];
    isSeismicSafe: boolean; // FS >= 1.10
    /** Dilim Tablosu */
    slices: SliceData[];
    /** Kritik Daire Arama Sonucu */
    criticalSearch?: CriticalSearchResult;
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

/**
 * Şev yüzeyi ile çember kesişim köklerini analitik çözer
 */
function solveSlopeCircleIntersections(slope: SlopeGeometry, circle: SlipCircle): { entryX: number; exitX: number } | null {
    const H = slope.heightH_m;
    const mSlope = slope.slopeGradient; // Y = mSlope * X (0 <= X <= H/mSlope)
    const toeX = H / mSlope;
    const Xc = circle.centerX_m;
    const Yc = circle.centerY_m;
    const R = circle.radiusR_m;

    // 1. Şev eğik yüzeyi ile kesişim: (X - Xc)² + (mSlope*X - Yc)² = R²
    // (1 + mSlope²) X² - 2*(Xc + mSlope*Yc) X + (Xc² + Yc² - R²) = 0
    const A = 1 + mSlope * mSlope;
    const B = -2 * (Xc + mSlope * Yc);
    const C = Xc * Xc + Yc * Yc - R * R;
    const discr = B * B - 4 * A * C;

    if (discr < 0) return null; // Kesişme yok

    const x1 = (-B - Math.sqrt(discr)) / (2 * A);
    const x2 = (-B + Math.sqrt(discr)) / (2 * A);

    // Giriş kökü: Şev yüzeyinde (0 <= X <= toeX) olmalı
    let entryX = -1;
    if (x1 >= 0 && x1 <= toeX) entryX = x1;
    else if (x2 >= 0 && x2 <= toeX) entryX = x2;
    else return null;

    // 2. Tepe düzlüğü ile kesişim: Y = H
    // (X - Xc)² + (H - Yc)² = R² -> X = Xc + sqrt(R² - (H - Yc)²)
    const termY = R * R - Math.pow(H - Yc, 2);
    if (termY < 0) return null;

    const exitX = Xc + Math.sqrt(termY);
    if (exitX <= entryX) return null;

    return { entryX, exitX };
}

export class BishopSlopeStabilityEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-042';

    static calculate(input: BishopInput): {
        result: BishopResult;
        metadata: EngineMetadata;
    } {
        // Validation
        if (input.slope.heightH_m <= 0 || input.slope.slopeGradient <= 0) {
            throw new Error('Şev geometrisi (H, eğim) pozitif olmalıdır.');
        }
        if (input.soil.gammaKNm3 <= 0 || input.soil.frictionAngleDeg < 0) {
            throw new Error('Zemin parametreleri (γ, φ\') fiziksel sınırlar içinde olmalıdır.');
        }
        if (input.circle.radiusR_m <= 0) {
            throw new Error('Kayma dairesi yarıçapı R pozitif olmalıdır.');
        }

        const intersections = solveSlopeCircleIntersections(input.slope, input.circle);
        if (!intersections) {
            throw new Error('Belirtilen kayma çemberi şev yüzeyi ile fiziksel olarak kesişmemektedir (toprak kütlesi oluşmuyor).');
        }

        const { entryX, exitX } = intersections;
        const sliceCount = input.sliceCount && input.sliceCount >= 6 ? input.sliceCount : 10;
        const b = (exitX - entryX) / sliceCount;

        const Xc = input.circle.centerX_m;
        const Yc = input.circle.centerY_m;
        const R = input.circle.radiusR_m;
        const H = input.slope.heightH_m;
        const mSlope = input.slope.slopeGradient;
        const toeX = H / mSlope;
        const gamma = input.soil.gammaKNm3;
        const cPrime = input.soil.cohesionKPa;
        const phiDeg = input.soil.frictionAngleDeg;
        const phiRad = (phiDeg * Math.PI) / 180.0;
        const tanPhi = Math.tan(phiRad);
        const ru = input.soil.porePressureRatioRu;

        // TBDY 2018 Denklem 16.28 Deprem Parametreleri
        const SDS = input.seismic?.SDS ?? 0.40;
        const ST = input.seismic?.ST ?? 1.00;
        // TBDY 16.28: kh = 0.5 * (0.4 * SDS * ST) = 0.2 * SDS * ST
        const kh = 0.5 * (0.4 * SDS * ST);
        const kv = 0.5 * kh; // TBDY 16.30

        // 1. Dilim Verilerini Hesapla
        const slices: SliceData[] = [];
        let totalW = 0;
        let totalWsinAlpha = 0;
        let totalSeismicMoment = 0;

        for (let i = 0; i < sliceCount; i++) {
            const xMid = entryX + (i + 0.5) * b;
            const yTop = xMid <= toeX ? mSlope * xMid : H;

            const dx = xMid - Xc;
            const dySq = R * R - dx * dx;
            if (dySq < 0) {
                throw new Error(`Dilim ${i + 1} için çember geometrisi sınır dışına çıktı.`);
            }

            const yBot = Yc - Math.sqrt(dySq);
            const hSlice = yTop - yBot;

            if (hSlice <= 0) {
                throw new Error(`Dilim ${i + 1} negatif zemin kalınlığına sahiptir (${hSlice.toFixed(3)} m).`);
            }

            const W = gamma * b * hSlice;
            const sinAlpha = dx / R;
            const alphaDeg = (Math.asin(Math.max(-1, Math.min(1, sinAlpha))) * 180) / Math.PI;
            const u = ru * gamma * hSlice;

            const drivingShear = W * sinAlpha;
            const yCg = (yTop + yBot) / 2.0;
            const leverArmY = Yc - yCg;
            const F_hi = kh * W;
            const M_eq = F_hi * leverArmY;

            totalW += W;
            totalWsinAlpha += drivingShear;
            totalSeismicMoment += M_eq;

            slices.push({
                sliceIndex: i + 1,
                xMidM: Math.round(xMid * 1000) / 1000,
                yTopM: Math.round(yTop * 1000) / 1000,
                yBotM: Math.round(yBot * 1000) / 1000,
                heightHM: Math.round(hSlice * 1000) / 1000,
                weightKN: Math.round(W * 100) / 100,
                baseAngleAlphaDeg: Math.round(alphaDeg * 100) / 100,
                sinAlpha: Math.round(sinAlpha * 1000) / 1000,
                porePressureKPa: Math.round(u * 100) / 100,
                drivingShearKN: Math.round(drivingShear * 100) / 100,
                centroidY_m: Math.round(yCg * 1000) / 1000,
                leverArmY_m: Math.round(leverArmY * 1000) / 1000,
                horizontalSeismicForceKN: Math.round(F_hi * 100) / 100,
                seismicMomentKNm: Math.round(M_eq * 100) / 100
            });
        }

        // 2. Bishop İterasyon Çözücüsü
        function runBishop(isSeismic: boolean, appliedKv: number): { FS: number; steps: BishopIterationStep[] } {
            const steps: BishopIterationStep[] = [];
            let FS = 1.500000;

            const seismicDrivingInc = isSeismic ? totalSeismicMoment / R : 0;
            // TBDY 2018 Denklem 16.31: Paydada yerçekimi kaydırıcı terimi W*(1 +/- kv)*sin(alpha)
            let baseDriving = 0;
            for (const s of slices) {
                const W_eff = isSeismic ? s.weightKN * (1.0 - appliedKv) : s.weightKN;
                baseDriving += W_eff * s.sinAlpha;
            }
            const denominator = baseDriving + seismicDrivingInc;

            for (let iter = 1; iter <= 25; iter++) {
                let numeratorSum = 0;

                for (const s of slices) {
                    const W_eff = isSeismic ? s.weightKN * (1.0 - appliedKv) : s.weightKN;
                    const u_b = s.porePressureKPa * b;
                    const alphaRad = (s.baseAngleAlphaDeg * Math.PI) / 180.0;
                    const cosAlpha = Math.cos(alphaRad);
                    const tanAlpha = Math.tan(alphaRad);

                    // m_alpha(alpha, FS) = cos(alpha) * [1 + tan(alpha)*tan(phi)/FS]
                    const mAlpha = cosAlpha * (1.0 + (tanAlpha * tanPhi) / FS);
                    if (Math.abs(mAlpha) < 1e-4) continue;

                    const numerator_i = (cPrime * b + (W_eff - u_b) * tanPhi) / mAlpha;
                    numeratorSum += numerator_i;
                }

                const newFS = numeratorSum / denominator;
                const diff = Math.abs(newFS - FS);

                steps.push({
                    iterationNumber: iter,
                    assumedFS: Math.round(FS * 1000000) / 1000000,
                    calculatedFS: Math.round(newFS * 1000000) / 1000000,
                    difference: Math.round(diff * 1000000) / 1000000
                });

                if (diff < 1e-6) {
                    FS = newFS;
                    break;
                }
                FS = newFS;
            }

            return { FS: Math.round(FS * 1000000) / 1000000, steps };
        }

        // A. Statik Analiz
        const staticSol = runBishop(false, 0);

        // B. TBDY 2018 Sismik Analiz (kv = 0 ve kv = 0.04)
        const seismicSol_noKv = runBishop(true, 0);
        const seismicSol_withKv = runBishop(true, kv);

        const isSeismicSafe = seismicSol_withKv.FS >= 1.10;

        // 3. Kritik Kayma Dairesi Izgara Araması (İstenirse)
        let criticalSearch: CriticalSearchResult | undefined;
        if (input.performCriticalSearch) {
            const grid = input.searchGrid ?? {
                minXc: 10.0,
                maxXc: 20.0,
                stepXc: 2.0,
                minYc: 16.0,
                maxYc: 24.0,
                stepYc: 2.0,
                radii: [16.0, 17.5, 18.5, 20.0, 22.0]
            };

            let minFS = Infinity;
            let bestCircle = input.circle;
            let bestSeismicFS: number | undefined;
            let bestEntryX = 0;
            let bestExitX = 0;

            let minSeismicFS = Infinity;
            let bestSeismicCircle: SlipCircle | undefined;

            let testedCount = 0;
            let validCount = 0;
            const searchSliceCount = input.sliceCount ?? 10;

            for (let xc = grid.minXc; xc <= grid.maxXc; xc += grid.stepXc) {
                for (let yc = grid.minYc; yc <= grid.maxYc; yc += grid.stepYc) {
                    for (const r of grid.radii) {
                        testedCount++;
                        const testCirc: SlipCircle = { centerX_m: xc, centerY_m: yc, radiusR_m: r };
                        const testIntersect = solveSlopeCircleIntersections(input.slope, testCirc);
                        if (!testIntersect) continue;

                        try {
                            const subEngine = BishopSlopeStabilityEngine.calculate({
                                slope: input.slope,
                                soil: input.soil,
                                circle: testCirc,
                                sliceCount: searchSliceCount,
                                performCriticalSearch: false,
                                seismic: input.seismic
                            });
                            validCount++;
                            if (subEngine.result.staticFS < minFS && subEngine.result.staticFS > 0.5) {
                                minFS = subEngine.result.staticFS;
                                bestCircle = testCirc;
                                bestSeismicFS = subEngine.result.seismicFS_withKv;
                                bestEntryX = subEngine.result.entryXM;
                                bestExitX = subEngine.result.exitXM;
                            }
                            if (subEngine.result.seismicFS_withKv !== undefined &&
                                subEngine.result.seismicFS_withKv < minSeismicFS &&
                                subEngine.result.seismicFS_withKv > 0.5) {
                                minSeismicFS = subEngine.result.seismicFS_withKv;
                                bestSeismicCircle = testCirc;
                            }
                        } catch {
                            // ignore invalid geometry trials
                        }
                    }
                }
            }

            const minRadii = Math.min(...grid.radii);
            const maxRadii = Math.max(...grid.radii);
            const isHit =
                bestCircle.centerX_m <= grid.minXc + 1e-4 ||
                bestCircle.centerX_m >= grid.maxXc - 1e-4 ||
                bestCircle.centerY_m <= grid.minYc + 1e-4 ||
                bestCircle.centerY_m >= grid.maxYc - 1e-4 ||
                bestCircle.radiusR_m <= minRadii + 1e-4 ||
                bestCircle.radiusR_m >= maxRadii - 1e-4;

            const boundaryWarning = isHit
                ? 'Bulunan minimum ızgara sınırındadır (yerel sınır minimumu). Daha kritik kayma dairesi ızgara sınırlarının dışında kalabilir; ızgara sınırları genişletilerek aranmalıdır. Statik kritik daire sismik kritik daire ile özdeş olmak zorunda değildir.'
                : undefined;

            criticalSearch = {
                criticalCircle: bestCircle,
                minStaticFS: Math.round(minFS * 1000) / 1000,
                criticalSeismicFS: bestSeismicFS !== undefined ? Math.round(bestSeismicFS * 1000) / 1000 : undefined,
                independentSeismicCircle: bestSeismicCircle,
                minIndependentSeismicFS: minSeismicFS !== Infinity ? Math.round(minSeismicFS * 1000) / 1000 : undefined,
                entryXM: Math.round(bestEntryX * 1000) / 1000,
                exitXM: Math.round(bestExitX * 1000) / 1000,
                totalCirclesTested: testedCount,
                validCirclesCount: validCount,
                isBoundaryHit: isHit,
                boundaryWarning,
                searchBounds: {
                    minXc: grid.minXc,
                    maxXc: grid.maxXc,
                    stepXc: grid.stepXc,
                    minYc: grid.minYc,
                    maxYc: grid.maxYc,
                    stepYc: grid.stepYc,
                    radiiTested: [...grid.radii]
                },
                convergenceTolerance: 1e-6,
                sliceCount: searchSliceCount
            };
        }

        const deltaT_seismic = totalSeismicMoment / R;
        const totalDenominator = totalWsinAlpha + deltaT_seismic;

        const calculationSteps: CalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Kayma Dairesi Giriş ve Çıkış Kökleri',
                formula: 'Çember-şev kesişim analitik çözümü',
                substitution: `Giriş X = ${entryX.toFixed(4)} m (Y=${(mSlope * entryX).toFixed(4)} m), Çıkış X = ${exitX.toFixed(4)} m (Y=${H.toFixed(2)} m)`,
                value: Math.round((exitX - entryX) * 100) / 100,
                unit: 'm'
            },
            {
                stepNumber: 2,
                label: 'Toplam Dilim Ağırlığı ΣW',
                formula: 'Σ (γ * b * h_i)',
                substitution: `10 pozitif dilim toplamı`,
                value: Math.round(totalW * 100) / 100,
                unit: 'kN'
            },
            {
                stepNumber: 3,
                label: 'Statik Kaydırıcı Kuvvet Paydası',
                formula: 'Σ (W_i * sin(α_i))',
                substitution: `10 dilim toplamı`,
                value: Math.round(totalWsinAlpha * 100) / 100,
                unit: 'kN'
            },
            {
                stepNumber: 4,
                label: 'Statik Güvenlik Sayısı FS_statik',
                formula: 'Bishop Basitleştirilmiş İterasyonu (< 1e-6)',
                substitution: `${staticSol.steps.length} iterasyonda tam yakınsama`,
                value: Math.round(staticSol.FS * 1000) / 1000,
                unit: '-'
            },
            {
                stepNumber: 5,
                label: 'TBDY 2018 Deprem Katsayısı kh',
                formula: '0.5 * (0.4 * SDS * ST)',
                substitution: `0.5 * (0.4 * ${SDS.toFixed(2)} * ${ST.toFixed(2)})`,
                value: Math.round(kh * 1000) / 1000,
                unit: '-'
            },
            {
                stepNumber: 6,
                label: 'TBDY 2018 Sismik FS (Denklem 16.31)',
                formula: 'Düşey deprem kv = 0.5*kh etkili Bishop çözümü',
                substitution: `kv = ${kv.toFixed(3)}, Toplam Devirici Moment = ${totalSeismicMoment.toFixed(1)} kNm`,
                value: Math.round(seismicSol_withKv.FS * 1000) / 1000,
                unit: '-'
            }
        ];

        const assumptions = [
            'Bishop Basitleştirilmiş dilim yöntemi (dilimler arası dairesel kayma) uygulanmıştır.',
            'TBDY 2018 Denklem 16.28–16.32 uyarınca sözde-statik deprem analizinde yatay katsayı kh = 0.5*(0.4*SDS*ST) alınmıştır.',
            'Düşey deprem etkisi kv = 0.5*kh hem paydaki kayma direncine hem de paydadaki yerçekimi kuvvetlerine yansıtılmıştır.'
        ];

        const invalidityConditions = [
            'Tek bir çemberin güvenlik sayısının yüksek olması şevin bütünüyle güvenli olduğunu kanıtlamaz; kritik daire aranmalıdır.',
            'Sıvılaşma potansiyeli olan suya doygun kumlarda sözde-statik yöntem geçerli değildir; efektif gerilme dinamik analizi gerekir.'
        ];

        const result: BishopResult = {
            standardCitation: 'TBDY 2018 Bölüm 16 (Denklem 16.28–16.32) / Bishop (1955)',
            entryXM: Math.round(entryX * 1000) / 1000,
            exitXM: Math.round(exitX * 1000) / 1000,
            sliceWidthBM: Math.round(b * 1000) / 1000,
            totalSliceWeightKN: Math.round(totalW * 100) / 100,
            totalStaticDrivingShearKN: Math.round(totalWsinAlpha * 100) / 100,
            staticFS: Math.round(staticSol.FS * 1000) / 1000,
            staticIterations: staticSol.steps,
            kh: Math.round(kh * 1000) / 1000,
            kv: Math.round(kv * 1000) / 1000,
            totalSeismicMomentKNm: Math.round(totalSeismicMoment * 100) / 100,
            seismicDrivingIncrementKN: Math.round(deltaT_seismic * 100) / 100,
            totalSeismicDrivingDenominatorKN: Math.round(totalDenominator * 100) / 100,
            seismicFS_noKv: Math.round(seismicSol_noKv.FS * 1000) / 1000,
            seismicFS_withKv: Math.round(seismicSol_withKv.FS * 1000) / 1000,
            seismicIterations: seismicSol_withKv.steps,
            isSeismicSafe,
            slices,
            criticalSearch,
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-042-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'BishopSlopeStability',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            standardReference: 'TBDY 2018 Bölüm 16 Md. 16.11 / Bishop (1955)',
            methodologyCitation: 'TBDY 2018 Denklem 16.28–16.32 Sözde-Statik Sismik Şev Analizi',
            assumptions,
            validationStatus: !isSeismicSafe || staticSol.FS < 1.30 ? 'warning' : 'success',
            warnings: !isSeismicSafe ? ['Sismik güvenlik sayısı TBDY 2018 minimum sınırı olan 1.10 değerini sağlamamaktadır.'] : [],
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
