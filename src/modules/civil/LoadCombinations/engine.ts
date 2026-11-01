/**
 * src/modules/civil/LoadCombinations/engine.ts
 *
 * Canonical ID: NEW-019 (G3-B Structural Package)
 * Module: Yük Kombinasyonları ve Zarf Analizi (Load Combinations & Envelope Solver)
 *
 * Normative Standards:
 * - TR_TBDY_2018: Türkiye Bina Deprem Yönetmeliği (2018, Bölüm 4: Md. 4.4.2, 4.4.3, 4.4.4)
 * - TR_TS_500_2000: Betonarme Yapıların Tasarım ve Yapım Kuralları (Md. 6.2.6)
 * - US_ASCE_7_16: Minimum Design Loads and Associated Criteria for Buildings and Other Structures (Ch. 2)
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type LoadComboStandard =
    | 'TR_TBDY_2018'
    | 'TR_TS_500_2000'
    | 'US_ASCE_7_16';

export interface InternalForceVector {
    /** Eksenel Kuvvet N (kN) — Çekme (+), Basınç (-) */
    N: number;
    /** Kesme Kuvveti Vy (kN) — Yerel y doğrultusu */
    Vy: number;
    /** Kesme Kuvveti Vz (kN) — Yerel z doğrultusu */
    Vz: number;
    /** Burulma Momenti T (kNm) */
    T: number;
    /** Eğilme Momenti My (kNm) — Yerel y ekseni etrafında */
    My: number;
    /** Eğilme Momenti Mz (kNm) — Yerel z ekseni etrafında */
    Mz: number;
}

export interface LoadCombinationsInput {
    standard: LoadComboStandard;
    /** Sabit Yük G / Dead Load D (kN, kNm) */
    G: InternalForceVector;
    /** Hareketli Yük Q / Live Load L (kN, kNm) */
    Q: InternalForceVector;
    /** Deprem X Doğrultusu Ex / Earthquake X (kN, kNm) */
    Ex?: InternalForceVector;
    /** Deprem Y Doğrultusu Ey / Earthquake Y (kN, kNm) */
    Ey?: InternalForceVector;
    /** Deprem Z Doğrultusu Ez / Earthquake Z (kN, kNm - opsiyonel) */
    Ez?: InternalForceVector;
    /** Rüzgar Yükü W / Wind Load (kN, kNm - opsiyonel) */
    W?: InternalForceVector;
    /** Kar Yükü S / Snow Load (kN, kNm - opsiyonel) */
    S?: InternalForceVector;
    /** Kısa periyot spektral ivme katsayısı SDS (TBDY 4.4.3 için düşey deprem Edz = (2/3)*SDS*G) */
    SDS?: number;
    /** Hareketli yük katılım katsayısı n (TBDY Tablo 4.3: Konut 0.3, Ofis 0.6 vb.) */
    liveLoadFactorN?: number;
}

export interface EvaluatedCombination {
    id: string;
    name: string;
    formula: string;
    category: 'ULS_GRAVITY' | 'ULS_SEISMIC' | 'ULS_WIND' | 'SLS';
    forces: InternalForceVector;
}

export interface ExtremeResult {
    component: keyof InternalForceVector;
    label: string;
    unit: string;
    max: {
        value: number;
        combinationId: string;
        combinationName: string;
    };
    min: {
        value: number;
        combinationId: string;
        combinationName: string;
    };
}

export interface CalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface LoadCombinationsResult {
    standard: LoadComboStandard;
    standardCitation: string;
    totalCombinationsGenerated: number;
    combinations: EvaluatedCombination[];
    envelopes: ExtremeResult[];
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

function zeroVector(): InternalForceVector {
    return { N: 0, Vy: 0, Vz: 0, T: 0, My: 0, Mz: 0 };
}

function scaleVector(v: InternalForceVector, factor: number): InternalForceVector {
    return {
        N: v.N * factor,
        Vy: v.Vy * factor,
        Vz: v.Vz * factor,
        T: v.T * factor,
        My: v.My * factor,
        Mz: v.Mz * factor
    };
}

function addVectors(...vectors: InternalForceVector[]): InternalForceVector {
    const res = zeroVector();
    for (const v of vectors) {
        res.N += v.N;
        res.Vy += v.Vy;
        res.Vz += v.Vz;
        res.T += v.T;
        res.My += v.My;
        res.Mz += v.Mz;
    }
    return res;
}

export class LoadCombinationsEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-019';

    static calculate(input: LoadCombinationsInput): {
        result: LoadCombinationsResult;
        metadata: EngineMetadata;
    } {
        // Validate inputs
        if (!input.G || typeof input.G.N !== 'number') {
            throw new Error('Sabit yük (G) vektörü geçerli 6 bileşen içermelidir.');
        }
        if (!input.Q || typeof input.Q.N !== 'number') {
            throw new Error('Hareketli yük (Q) vektörü geçerli 6 bileşen içermelidir.');
        }

        const G = input.G;
        const Q = input.Q;
        const Ex = input.Ex || zeroVector();
        const Ey = input.Ey || zeroVector();
        const W = input.W || zeroVector();
        const S = input.S || zeroVector();
        const n = Number.isFinite(input.liveLoadFactorN) && input.liveLoadFactorN! >= 0 ? input.liveLoadFactorN! : 0.3;
        const SDS = Number.isFinite(input.SDS) && input.SDS! >= 0 ? input.SDS! : 0.40;

        // Vertical seismic effect Ez per TBDY 4.4.3: Edz = (2/3) * SDS * G
        // or user Ez if provided
        const autoEz = input.Ez || scaleVector(G, (2 / 3) * SDS);

        const combinations: EvaluatedCombination[] = [];
        const warnings: string[] = [];
        const assumptions: string[] = [
            'İç kuvvet vektörleri yerel eleman koordinat eksenlerinde tanımlanmıştır.',
            'Doğrusal elastik süperpozisyon ilkesi geçerlidir.',
            'Yatay ve düşey deprem etkileri TBDY 2018 Md. 4.4.2 yön kombinasyon kuralına göre (%100 + %30 kuralı) kombine edilmiştir.'
        ];
        const invalidityConditions: string[] = [
            'Doğrusal olmayan (geometrik veya malzeme) davranış durumunda süperpozisyon uygulanamaz.',
            'Zaman tanım alanında (Time-History) yapılan analiz sonuçları bu statik kombinasyon zarfıyla doğrudan toplanamaz.'
        ];

        let standardCitation = '';

        if (input.standard === 'TR_TBDY_2018') {
            standardCitation = 'TBDY 2018 Bölüm 4 & TS 500:2000 Md. 6.2.6';

            // 1. Düşey yük kombinasyonları (ULS Gravity)
            combinations.push({
                id: 'TR-ULS-01',
                name: '1.4G + 1.6Q',
                formula: '1.4G + 1.6Q',
                category: 'ULS_GRAVITY',
                forces: addVectors(scaleVector(G, 1.4), scaleVector(Q, 1.6))
            });

            // 2. Kar yükü içeren düşey durum
            if (input.S) {
                combinations.push({
                    id: 'TR-ULS-02',
                    name: '1.4G + 1.6Q + 0.2S',
                    formula: '1.4G + 1.6Q + 0.2S',
                    category: 'ULS_GRAVITY',
                    forces: addVectors(scaleVector(G, 1.4), scaleVector(Q, 1.6), scaleVector(S, 0.2))
                });
            }

            // 3. Deprem kombinasyonları (TBDY Md. 4.4.2 & 4.4.4):
            // G + n*Q +/- Edx +/- 0.3*Edy +/- 0.3*Edz
            // 0.9G +/- Edx +/- 0.3*Edy +/- 0.3*Edz
            const signs = [1, -1];
            let seismicCounter = 1;

            // Kombinasyon serisi A: X hakim (1.0 Ex + 0.3 Ey + 0.3 Ez)
            for (const sx of signs) {
                for (const sy of signs) {
                    for (const sz of signs) {
                        const Ed = addVectors(
                            scaleVector(Ex, sx),
                            scaleVector(Ey, sy * 0.3),
                            scaleVector(autoEz, sz * 0.3)
                        );

                        // G + n*Q + Ed
                        combinations.push({
                            id: `TR-EQ-X${seismicCounter}`,
                            name: `G + ${n}Q + (${sx > 0 ? '+' : '-'}Ex ${sy > 0 ? '+' : '-'}0.3Ey ${sz > 0 ? '+' : '-'}0.3Ez)`,
                            formula: `G + ${n}Q + Ed`,
                            category: 'ULS_SEISMIC',
                            forces: addVectors(scaleVector(G, 1.0), scaleVector(Q, n), Ed)
                        });

                        // 0.9G + Ed (devrilme / çekme)
                        combinations.push({
                            id: `TR-EQ-X${seismicCounter}_MIN`,
                            name: `0.9G + (${sx > 0 ? '+' : '-'}Ex ${sy > 0 ? '+' : '-'}0.3Ey ${sz > 0 ? '+' : '-'}0.3Ez)`,
                            formula: `0.9G + Ed`,
                            category: 'ULS_SEISMIC',
                            forces: addVectors(scaleVector(G, 0.9), Ed)
                        });

                        seismicCounter++;
                    }
                }
            }

            // Kombinasyon serisi B: Y hakim (0.3 Ex + 1.0 Ey + 0.3 Ez)
            let seismicCounterY = 1;
            for (const sy of signs) {
                for (const sx of signs) {
                    for (const sz of signs) {
                        const Ed = addVectors(
                            scaleVector(Ex, sx * 0.3),
                            scaleVector(Ey, sy),
                            scaleVector(autoEz, sz * 0.3)
                        );

                        combinations.push({
                            id: `TR-EQ-Y${seismicCounterY}`,
                            name: `G + ${n}Q + (${sy > 0 ? '+' : '-'}Ey ${sx > 0 ? '+' : '-'}0.3Ex ${sz > 0 ? '+' : '-'}0.3Ez)`,
                            formula: `G + ${n}Q + Ed`,
                            category: 'ULS_SEISMIC',
                            forces: addVectors(scaleVector(G, 1.0), scaleVector(Q, n), Ed)
                        });

                        combinations.push({
                            id: `TR-EQ-Y${seismicCounterY}_MIN`,
                            name: `0.9G + (${sy > 0 ? '+' : '-'}Ey ${sx > 0 ? '+' : '-'}0.3Ex ${sz > 0 ? '+' : '-'}0.3Ez)`,
                            formula: `0.9G + Ed`,
                            category: 'ULS_SEISMIC',
                            forces: addVectors(scaleVector(G, 0.9), Ed)
                        });

                        seismicCounterY++;
                    }
                }
            }

            // 4. Rüzgar kombinasyonları (varsa)
            if (input.W) {
                for (const sw of signs) {
                    combinations.push({
                        id: `TR-WIND-${sw > 0 ? 'P' : 'N'}`,
                        name: `1.0G + 1.3Q + ${sw > 0 ? '+1.3W' : '-1.3W'}`,
                        formula: `1.0G + 1.3Q + ${sw * 1.3}W`,
                        category: 'ULS_WIND',
                        forces: addVectors(scaleVector(G, 1.0), scaleVector(Q, 1.3), scaleVector(W, sw * 1.3))
                    });
                    combinations.push({
                        id: `TR-WIND-MIN-${sw > 0 ? 'P' : 'N'}`,
                        name: `0.9G + ${sw > 0 ? '+1.3W' : '-1.3W'}`,
                        formula: `0.9G + ${sw * 1.3}W`,
                        category: 'ULS_WIND',
                        forces: addVectors(scaleVector(G, 0.9), scaleVector(W, sw * 1.3))
                    });
                }
            }

            // 5. SLS İşletme Durumları
            combinations.push({
                id: 'TR-SLS-01',
                name: 'G + Q (İşletme)',
                formula: '1.0G + 1.0Q',
                category: 'SLS',
                forces: addVectors(scaleVector(G, 1.0), scaleVector(Q, 1.0))
            });
            combinations.push({
                id: 'TR-SLS-02',
                name: `G + ${n}Q (Yarı Sabit)`,
                formula: `1.0G + ${n}Q`,
                category: 'SLS',
                forces: addVectors(scaleVector(G, 1.0), scaleVector(Q, n))
            });

        } else if (input.standard === 'TR_TS_500_2000') {
            standardCitation = 'TS 500:2000 Madde 6.2.6';
            combinations.push({
                id: 'TS500-01',
                name: '1.4G + 1.6Q',
                formula: '1.4G + 1.6Q',
                category: 'ULS_GRAVITY',
                forces: addVectors(scaleVector(G, 1.4), scaleVector(Q, 1.6))
            });
            for (const s of [1, -1]) {
                combinations.push({
                    id: `TS500-EQ-X${s > 0 ? 'P' : 'N'}`,
                    name: `1.0G + 1.0Q ${s > 0 ? '+' : '-'} 1.0Ex`,
                    formula: `1.0G + 1.0Q ${s > 0 ? '+' : '-'} 1.0Ex`,
                    category: 'ULS_SEISMIC',
                    forces: addVectors(scaleVector(G, 1.0), scaleVector(Q, 1.0), scaleVector(Ex, s))
                });
                combinations.push({
                    id: `TS500-EQ-X-MIN${s > 0 ? 'P' : 'N'}`,
                    name: `0.9G ${s > 0 ? '+' : '-'} 1.0Ex`,
                    formula: `0.9G ${s > 0 ? '+' : '-'} 1.0Ex`,
                    category: 'ULS_SEISMIC',
                    forces: addVectors(scaleVector(G, 0.9), scaleVector(Ex, s))
                });
                combinations.push({
                    id: `TS500-EQ-Y${s > 0 ? 'P' : 'N'}`,
                    name: `1.0G + 1.0Q ${s > 0 ? '+' : '-'} 1.0Ey`,
                    formula: `1.0G + 1.0Q ${s > 0 ? '+' : '-'} 1.0Ey`,
                    category: 'ULS_SEISMIC',
                    forces: addVectors(scaleVector(G, 1.0), scaleVector(Q, 1.0), scaleVector(Ey, s))
                });
            }
        } else {
            // US_ASCE_7_16
            standardCitation = 'US ASCE 7-16 Section 2.3 & ACI 318-19';
            combinations.push({
                id: 'ASCE-01',
                name: '1.4D',
                formula: '1.4D',
                category: 'ULS_GRAVITY',
                forces: scaleVector(G, 1.4)
            });
            combinations.push({
                id: 'ASCE-02',
                name: '1.2D + 1.6L',
                formula: '1.2D + 1.6L',
                category: 'ULS_GRAVITY',
                forces: addVectors(scaleVector(G, 1.2), scaleVector(Q, 1.6))
            });
            for (const s of [1, -1]) {
                combinations.push({
                    id: `ASCE-EQ-${s > 0 ? 'P' : 'N'}`,
                    name: `(1.2 + 0.2SDS)D + 1.0L ${s > 0 ? '+' : '-'} 1.0Eh`,
                    formula: `(1.2 + 0.2*${SDS})D + 1.0L ${s > 0 ? '+' : '-'} 1.0Eh`,
                    category: 'ULS_SEISMIC',
                    forces: addVectors(scaleVector(G, 1.2 + 0.2 * SDS), scaleVector(Q, 1.0), scaleVector(Ex, s))
                });
                combinations.push({
                    id: `ASCE-EQ-MIN-${s > 0 ? 'P' : 'N'}`,
                    name: `(0.9 - 0.2SDS)D ${s > 0 ? '+' : '-'} 1.0Eh`,
                    formula: `(0.9 - 0.2*${SDS})D ${s > 0 ? '+' : '-'} 1.0Eh`,
                    category: 'ULS_SEISMIC',
                    forces: addVectors(scaleVector(G, Math.max(0, 0.9 - 0.2 * SDS)), scaleVector(Ex, s))
                });
            }
        }

        // Calculate Envelopes (Max and Min across all ULS combinations)
        const ulsCombinations = combinations.filter((c) => c.category !== 'SLS');
        const candidateCombos = ulsCombinations.length > 0 ? ulsCombinations : combinations;

        const components: Array<{ key: keyof InternalForceVector; label: string; unit: string }> = [
            { key: 'N', label: 'Eksenel Kuvvet N', unit: 'kN' },
            { key: 'Vy', label: 'Kesme Kuvveti Vy', unit: 'kN' },
            { key: 'Vz', label: 'Kesme Kuvveti Vz', unit: 'kN' },
            { key: 'T', label: 'Burulma Momenti T', unit: 'kNm' },
            { key: 'My', label: 'Eğilme Momenti My', unit: 'kNm' },
            { key: 'Mz', label: 'Eğilme Momenti Mz', unit: 'kNm' }
        ];

        const envelopes: ExtremeResult[] = components.map(({ key, label, unit }) => {
            let maxVal = -Infinity;
            let maxCombo = candidateCombos[0];
            let minVal = Infinity;
            let minCombo = candidateCombos[0];

            for (const c of candidateCombos) {
                const val = c.forces[key];
                if (val > maxVal) {
                    maxVal = val;
                    maxCombo = c;
                }
                if (val < minVal) {
                    minVal = val;
                    minCombo = c;
                }
            }

            return {
                component: key,
                label,
                unit,
                max: {
                    value: Math.round(maxVal * 100) / 100,
                    combinationId: maxCombo.id,
                    combinationName: maxCombo.name
                },
                min: {
                    value: Math.round(minVal * 100) / 100,
                    combinationId: minCombo.id,
                    combinationName: minCombo.name
                }
            };
        });

        // Calculation Steps trace
        const nEnv = envelopes.find((e) => e.component === 'N')!;
        const mzEnv = envelopes.find((e) => e.component === 'Mz')!;

        const calculationSteps: CalculationStep[] = [
            {
                stepNumber: 1,
                label: 'TBDY 2018 Düşey Deprem Katsayısı',
                formula: 'Edz = (2/3) * SDS * G',
                substitution: `(2/3) * ${SDS.toFixed(2)} * G`,
                value: Math.round((2 / 3) * SDS * 1000) / 1000,
                unit: '-'
            },
            {
                stepNumber: 2,
                label: 'Toplam Üretilen Kombinasyon Sayısı',
                formula: 'Σ ULS + SLS',
                substitution: `${combinations.length} kombinasyon`,
                value: combinations.length,
                unit: 'adet'
            },
            {
                stepNumber: 3,
                label: 'Zarf Maksimum Eksenel Kuvvet N_max',
                formula: 'max(N_i)',
                substitution: `${nEnv.max.combinationName} (${nEnv.max.combinationId})`,
                value: nEnv.max.value,
                unit: 'kN'
            },
            {
                stepNumber: 4,
                label: 'Zarf Minimum Eksenel Kuvvet N_min',
                formula: 'min(N_i)',
                substitution: `${nEnv.min.combinationName} (${nEnv.min.combinationId})`,
                value: nEnv.min.value,
                unit: 'kN'
            },
            {
                stepNumber: 5,
                label: 'Zarf Maksimum Eğilme Momenti Mz_max',
                formula: 'max(Mz_i)',
                substitution: `${mzEnv.max.combinationName} (${mzEnv.max.combinationId})`,
                value: mzEnv.max.value,
                unit: 'kNm'
            }
        ];

        const result: LoadCombinationsResult = {
            standard: input.standard,
            standardCitation,
            totalCombinationsGenerated: combinations.length,
            combinations,
            envelopes,
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-019-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'LoadCombinations',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            standardReference: standardCitation,
            methodologyCitation: 'TBDY 2018 Bölüm 4 / TS 500:2000 Md. 6.2.6 / ASCE 7-16',
            assumptions,
            validationStatus: warnings.length > 0 ? 'warning' : 'success',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
