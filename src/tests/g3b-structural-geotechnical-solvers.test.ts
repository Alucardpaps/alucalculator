/**
 * src/tests/g3b-structural-geotechnical-solvers.test.ts
 *
 * Comprehensive Verification & Regression Suite for G3-B Structural & Geotechnical Solvers:
 * - NEW-019: LoadCombinationsEngine (TBDY 2018 Bölüm 4, TS 500:2000, ASCE 7-16)
 * - NEW-037: EarthPressureEngine (Rankine 1857, Coulomb 1776, TBDY 2018 Ek 16D Mononobe-Okabe)
 * - NEW-039: FoundationBearingCapacityEngine (TBDY 2018 Tablo 16.2 γRv=1.40, Vesic 1973, Meyerhof 1963)
 * - NEW-025: TwoWaySlabEngine (TS 500:2000 Çizelge 11.1 & Md. 11.4, Eurocode 2)
 * - NEW-026: PunchingShearEngine (TS 500:2000 Md. 8.3.1, TBDY 2018 Md. 7.11, Eurocode 2 §6.4)
 * - NEW-042: BishopSlopeStabilityEngine (Bishop 1955, TBDY 2018 Denklem 16.28–16.32)
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';

// Modules & Engines
import { LoadCombinationsEngine } from '@/modules/civil/LoadCombinations/engine';
import { useLoadCombinationsStore } from '@/modules/civil/LoadCombinations/store';
import loadCombosManifest from '@/modules/civil/LoadCombinations/manifest.json';
import LoadCombinationsModule from '@/modules/civil/LoadCombinations';

import { EarthPressureEngine } from '@/modules/civil/EarthPressure/engine';
import { useEarthPressureStore } from '@/modules/civil/EarthPressure/store';
import earthPressureManifest from '@/modules/civil/EarthPressure/manifest.json';
import EarthPressureModule from '@/modules/civil/EarthPressure';

import { FoundationBearingCapacityEngine } from '@/modules/civil/FoundationBearingCapacity/engine';
import { useFoundationBearingCapacityStore } from '@/modules/civil/FoundationBearingCapacity/store';
import foundationManifest from '@/modules/civil/FoundationBearingCapacity/manifest.json';
import FoundationBearingCapacityModule from '@/modules/civil/FoundationBearingCapacity';

import { TwoWaySlabEngine } from '@/modules/civil/TwoWaySlab/engine';
import { useTwoWaySlabStore } from '@/modules/civil/TwoWaySlab/store';
import twoWaySlabManifest from '@/modules/civil/TwoWaySlab/manifest.json';
import TwoWaySlabModule from '@/modules/civil/TwoWaySlab';

import { PunchingShearEngine } from '@/modules/civil/PunchingShear/engine';
import { usePunchingShearStore } from '@/modules/civil/PunchingShear/store';
import punchingManifest from '@/modules/civil/PunchingShear/manifest.json';
import PunchingShearModule from '@/modules/civil/PunchingShear';

import { BishopSlopeStabilityEngine } from '@/modules/civil/BishopSlopeStability/engine';
import { useBishopStore } from '@/modules/civil/BishopSlopeStability/store';
import bishopManifest from '@/modules/civil/BishopSlopeStability/manifest.json';
import BishopSlopeStabilityModule from '@/modules/civil/BishopSlopeStability';

import { ModuleRegistry } from '@/engine/module/ModuleRegistry';

describe('G3-B Structural & Geotechnical Solvers — Normative Math, Envelopes & UDA Registry', () => {

    // ==========================================
    // 1. NEW-019: LoadCombinationsEngine
    // ==========================================
    describe('NEW-019: LoadCombinationsEngine (Yük Kombinasyonları ve Zarf Analizi)', () => {
        const standardInput = {
            standard: 'TR_TBDY_2018' as const,
            G: { N: -500, Vy: 15, Vz: 30, T: 5, My: 25, Mz: 120 },
            Q: { N: -250, Vy: 10, Vz: 20, T: 2, My: 15, Mz: 80 },
            Ex: { N: 80, Vy: 120, Vz: 15, T: 10, My: 35, Mz: 240 },
            Ey: { N: 60, Vy: 20, Vz: 110, T: 8, My: 190, Mz: 45 },
            SDS: 0.40,
            liveLoadFactorN: 0.3
        };

        it('generates TBDY 2018 3D directional combinations with vertical seismic Edz and envelopes', () => {
            const { result, metadata } = LoadCombinationsEngine.calculate(standardInput);

            expect(result.standard).toBe('TR_TBDY_2018');
            expect(result.totalCombinationsGenerated).toBeGreaterThanOrEqual(30);

            // ULS Gravity: 1.4G + 1.6Q
            const grav = result.combinations.find(c => c.id === 'TR-ULS-01');
            expect(grav).toBeDefined();
            expect(grav?.forces.N).toBeCloseTo(1.4 * (-500) + 1.6 * (-250), 1); // -1100 kN
            expect(grav?.forces.Mz).toBeCloseTo(1.4 * 120 + 1.6 * 80, 1); // 296 kNm

            // Envelopes: N_min, N_max, Mz_max, Mz_min
            const nEnv = result.envelopes.find(e => e.component === 'N');
            expect(nEnv).toBeDefined();
            expect(nEnv?.min.value).toBeLessThan(-1000); // compression extreme
            expect(nEnv?.max.value).toBeGreaterThan(-500); // tension / reduced compression extreme

            const mzEnv = result.envelopes.find(e => e.component === 'Mz');
            expect(mzEnv).toBeDefined();
            expect(mzEnv?.max.value).toBeGreaterThan(300);

            expect(metadata.validationStatus).toBe('success');
            expect(metadata.calculationHash).toHaveLength(16);
        });

        it('generates TS 500 and ASCE 7-16 load combinations correctly', () => {
            const resTS = LoadCombinationsEngine.calculate({ ...standardInput, standard: 'TR_TS_500_2000' });
            expect(resTS.result.standardCitation).toContain('TS 500');

            const resASCE = LoadCombinationsEngine.calculate({ ...standardInput, standard: 'US_ASCE_7_16' });
            expect(resASCE.result.standardCitation).toContain('ASCE 7-16');
        });

        it('rejects invalid inputs without throwing unhandled exceptions', () => {
            expect(() => LoadCombinationsEngine.calculate({} as any)).toThrow();
        });

        it('renders LoadCombinationsModule UI to static markup cleanly', () => {
            const html = renderToStaticMarkup(React.createElement(LoadCombinationsModule));
            expect(html).toContain('NEW-019');
            expect(html).toContain('Yük Kombinasyonları');
            expect(html).toContain('Zarf Analizi');
        });
    });

    // ==========================================
    // 2. NEW-037: EarthPressureEngine
    // ==========================================
    describe('NEW-037: EarthPressureEngine (Aktif/Pasif Toprak Basıncı ve İtki)', () => {
        it('computes Rankine active and passive coefficients and tension crack correctly', () => {
            const { result } = EarthPressureEngine.calculate({
                theory: 'RANKINE',
                wallHeightM: 5.0,
                gammaKNm3: 18.0,
                cohesionKPa: 10.0,
                frictionAngleDeg: 30.0,
                surchargeKPa: 0.0,
                waterTableDepthM: 10.0 // no water
            });

            // For phi = 30°: Ka = (1 - sin30)/(1 + sin30) = 1/3 = 0.333
            // Kp = 3.0
            expect(result.Ka).toBeCloseTo(0.333, 2);
            expect(result.Kp).toBeCloseTo(3.0, 1);
            expect(result.K0).toBeCloseTo(0.500, 2); // 1 - sin(30)

            // Tension crack zc = 2c / (gamma * sqrt(Ka)) = (2*10)/(18 * sqrt(1/3)) = 20 / (18 * 0.57735) = 1.92 m
            expect(result.tensionCrackDepthM).toBeCloseTo(1.92, 1);
            expect(result.activeThrustPaKNm).toBeGreaterThan(0);
        });

        it('computes Coulomb and Mononobe-Okabe seismic thrust with water table and TBDY Ek 16D', () => {
            const { result } = EarthPressureEngine.calculate({
                theory: 'MONONOBE_OKABE',
                wallHeightM: 6.0,
                gammaKNm3: 18.0,
                gammaSatKNm3: 20.0,
                cohesionKPa: 0.0,
                frictionAngleDeg: 32.0,
                wallFrictionDeg: 20.0,
                backfillSlopeDeg: 0.0,
                surchargeKPa: 10.0,
                waterTableDepthM: 3.0,
                kh: 0.12,
                kv: 0.06
            });

            expect(result.Ka).toBeGreaterThan(0.25);
            expect(result.waterThrustPwKNm).toBeGreaterThan(0); // water table at 3m < 6m
            expect(result.seismicDynamicThrustDeltaPaeKNm).toBeGreaterThanOrEqual(0);
            expect(result.totalSeismicThrustPaeKNm).toBeGreaterThan(result.activeThrustPaKNm);
        });

        it('rejects unphysical slope where backfill slope beta >= phi', () => {
            expect(() => EarthPressureEngine.calculate({
                theory: 'COULOMB',
                wallHeightM: 5.0,
                gammaKNm3: 18.0,
                cohesionKPa: 0.0,
                frictionAngleDeg: 25.0,
                backfillSlopeDeg: 28.0 // 28 >= 25
            })).toThrow();
        });

        it('renders EarthPressureModule UI to static markup cleanly', () => {
            const html = renderToStaticMarkup(React.createElement(EarthPressureModule));
            expect(html).toContain('NEW-037');
            expect(html).toContain('Toprak Basıncı');
            expect(html).toContain('Aktif Katsayı Ka');
        });
    });

    // ==========================================
    // 3. NEW-039: FoundationBearingCapacityEngine
    // ==========================================
    describe('NEW-039: FoundationBearingCapacityEngine (Yüzeysel Temel Taşıma Gücü)', () => {
        it('verifies the exact mutual benchmark: qk = 1455.14 kPa, gamma_Rv = 1.40, qt = 1039.39 kPa', () => {
            const { result, metadata } = FoundationBearingCapacityEngine.calculate({
                method: 'TR_TBDY_2018',
                loadingCase: 'STATIC_GRAVITY',
                widthM: 2.0,
                lengthM: 2.0,
                depthDfM: 1.5,
                gammaKNm3: 18.5,
                cohesionKPa: 10.0,
                frictionAngleDeg: 28.0,
                verticalLoadKN: 2000
            });

            // TBDY 2018 Denklem 16.8 Karakteristik taşıma gücü qk ≈ 1455.14 kPa
            expect(result.characteristicBearingCapacityQk_kPa).toBeCloseTo(1455.14, 0);

            // TBDY 2018 Tablo 16.2 & Madde 16.8.3.1 uyarınca dayanım katsayısı gamma_Rv = 1.40
            expect(result.resistanceFactorGammaRv).toBe(1.40);

            // Tasarım taşıma gücü qt = 1455.14 / 1.40 = 1039.39 kPa
            expect(result.designBearingCapacityQt_kPa).toBeCloseTo(1039.39, 0);

            // Settlement disclaimer is present
            expect(result.settlementDisclaimer).toContain('oturma tahkikleri (TBDY Md. 16.8.4)');
            expect(metadata.validationStatus).toBe('success');
        });

        it('maintains gamma_Rv = 1.40 under SEISMIC_EARTHQUAKE loading case per TBDY Tablo 16.2', () => {
            const { result } = FoundationBearingCapacityEngine.calculate({
                method: 'TR_TBDY_2018',
                loadingCase: 'SEISMIC_EARTHQUAKE',
                widthM: 3.0,
                lengthM: 3.0,
                depthDfM: 1.5,
                gammaKNm3: 18.0,
                cohesionKPa: 20.0,
                frictionAngleDeg: 30.0,
                verticalLoadKN: 2000,
                momentM_B: 150
            });

            expect(result.resistanceFactorGammaRv).toBe(1.40);
            expect(result.B_effectiveM).toBeLessThan(3.0); // B' = B - 2*eB
        });

        it('renders FoundationBearingCapacityModule UI to static markup cleanly', () => {
            const html = renderToStaticMarkup(React.createElement(FoundationBearingCapacityModule));
            expect(html).toContain('NEW-039');
            expect(html).toContain('Temel Taşıma Gücü');
            expect(html).toContain('1.40 (Statik ve Depremde Sabit)');
        });
    });

    // ==========================================
    // 4. NEW-025: TwoWaySlabEngine
    // ==========================================
    describe('NEW-025: TwoWaySlabEngine (Betonarme Çift Yönlü Döşeme Tasarımı)', () => {
        it('computes TS 500 Çizelge 11.1 moments and Md. 11.4 minimum thickness (m = lln / lsn >= 1.0)', () => {
            const { result, metadata } = TwoWaySlabEngine.calculate({
                shortSpanClearM: 4.0,
                longSpanClearM: 5.0, // m_TS500 = 5.0 / 4.0 = 1.25, r_table = 4.0 / 5.0 = 0.80
                edgeCondition: 'CASE_4_TWO_ADJACENT_DISCONT', // Köşe döşeme
                deadLoadExclSelfWeightKPa: 2.5,
                liveLoadKPa: 3.0,
                fckMPa: 30,
                fykMPa: 420
            });

            // TS 500 Md. 11.4 m = lln / lsn
            expect(result.spanRatioM).toBeCloseTo(1.25, 2);
            expect(result.tableRatioR).toBeCloseTo(0.80, 2);
            expect(result.isTwoWayActionValid).toBe(true);

            // Minimum thickness equation: h_min >= [lsn / (15 + 20/m)] * (1 - alphaS/4)
            // for lsn=4.0m, lln=5.0m (Case 4: alphaS = (4+5)/(2*(4+5)) = 0.50):
            // denominator = 15 + 20/1.25 = 15 + 16 = 31
            // h_min = (4000 / 31) * (1 - 0.5/4) = 129.03 * 0.875 = 112.9 mm
            expect(result.minThicknessTS500Mm).toBeCloseTo(112.9, 1);
            expect(result.designThicknessMm).toBeGreaterThanOrEqual(result.minThicknessTS500Mm);

            // Moment verification (for Case 4 at r = 0.8: asx = 0.049, anx = 0.065)
            expect(result.shortSpanField.coefficient).toBeCloseTo(0.049, 3);
            expect(result.shortSpanSupport.coefficient).toBeCloseTo(0.065, 3);
            expect(result.shortSpanField.designMomentKNm_m).toBeGreaterThan(0);
            expect(result.shortSpanField.governingAsMm2_m).toBeGreaterThan(0);

            expect(metadata.validationStatus).toBe('success');
        });

        it('verifies the exact user benchmark: 3.75m x 4.69m, alpha_s = 0.278 -> h_min = 112.6 mm', () => {
            // Case 7: 3 edge discontinuous, 1 long edge continuous
            // perimeter = 2*(3.75 + 4.69) = 16.88m, continuous = 4.69m -> alphaS = 4.69 / 16.88 = 0.27784 ≈ 0.278
            const { result } = TwoWaySlabEngine.calculate({
                shortSpanClearM: 3.75,
                longSpanClearM: 4.69,
                edgeCondition: 'CASE_7_THREE_DISCONT_LONG_CONT',
                deadLoadExclSelfWeightKPa: 2.0,
                liveLoadKPa: 2.5,
                fckMPa: 25,
                fykMPa: 420
            });

            // m = 4.69 / 3.75 = 1.250667 ≈ 1.25
            expect(result.spanRatioM).toBeCloseTo(1.25, 2);
            expect(result.continuousEdgeRatioAlphaS).toBeCloseTo(0.278, 3);

            // TS 500 Md. 11.4: h >= [3750 / (15 + 20/1.25067)] * (1 - 0.278/4)
            // = [3750 / 30.9915] * 0.9305 = 121.00 * 0.9305 = 112.59 mm ≈ 112.6 mm!
            expect(result.minThicknessTS500Mm).toBe(112.6);
            expect(result.isThicknessAdequate).toBe(true);
        });

        it('warns when span ratio m > 2.0 (one-way slab action)', () => {
            const { result, metadata } = TwoWaySlabEngine.calculate({
                shortSpanClearM: 3.0,
                longSpanClearM: 7.0, // m = 7/3 = 2.333 > 2.0 (r = 3/7 = 0.428 < 0.5)
                edgeCondition: 'CASE_1_INTERIOR',
                deadLoadExclSelfWeightKPa: 2.0,
                liveLoadKPa: 2.0,
                fckMPa: 25,
                fykMPa: 420
            });

            expect(result.spanRatioM).toBeCloseTo(2.333, 2);
            expect(result.isTwoWayActionValid).toBe(false);
            expect(metadata.warnings.some(w => w.includes('tek doğrultuda'))).toBe(true);
        });

        it('renders TwoWaySlabModule UI to static markup cleanly', () => {
            const html = renderToStaticMarkup(React.createElement(TwoWaySlabModule));
            expect(html).toContain('NEW-025');
            expect(html).toContain('Çift Yönlü Döşeme');
            expect(html).toContain('TS 500 Çizelge 11.1');
        });
    });

    // ==========================================
    // 5. NEW-026: PunchingShearEngine
    // ==========================================
    describe('NEW-026: PunchingShearEngine (Zımbalama Kesmesi ve Donatı Tahkiki)', () => {
        it('computes TS 500 punching capacity and critical perimeter up at d/2', () => {
            const { result } = PunchingShearEngine.calculate({
                standard: 'TR_TS_500_2000',
                elementType: 'FLAT_SLAB',
                columnLocation: 'INTERIOR',
                columnC1Mm: 400,
                columnC2Mm: 400,
                slabThicknessMm: 240,
                concreteCoverMm: 25,
                flexuralRebarDiameterMm: 16,
                designAxialLoadVdKN: 650,
                eccentricityBetaFactor: 1.15,
                fckMPa: 30
            });

            const d = 240 - 25 - 16; // 199 mm
            expect(result.effectiveDepthMm).toBe(d);
            // up = 2*(c1 + c2) + 4*d = 2*(400 + 400) + 4*199 = 1600 + 796 = 2396 mm
            expect(result.criticalPerimeterMm).toBe(2396);
            expect(result.concretePunchingResistanceVcrKN).toBeGreaterThan(0);
            expect(result.maxCrushingLimitVprMaxKN).toBeCloseTo(1.5 * result.concretePunchingResistanceVcrKN, 1);
        });

        it('computes Eurocode 2 punching perimeter at 2d and verifies raft foundation soil reaction', () => {
            const { result } = PunchingShearEngine.calculate({
                standard: 'EN_1992_1_1',
                elementType: 'RAFT_FOUNDATION',
                columnLocation: 'INTERIOR',
                columnC1Mm: 500,
                columnC2Mm: 500,
                slabThicknessMm: 500,
                concreteCoverMm: 40,
                flexuralRebarDiameterMm: 20,
                designAxialLoadVdKN: 1800,
                eccentricityBetaFactor: 1.15,
                fckMPa: 30,
                soilReactionKPa: 200
            });

            expect(result.criticalPerimeterMm).toBeGreaterThan(3000); // 2d perimeter
            expect(result.designPunchingForceVpdKN).toBeLessThan(1.15 * 1800); // soil reaction deducted
        });

        it('renders PunchingShearModule UI to static markup cleanly', () => {
            const html = renderToStaticMarkup(React.createElement(PunchingShearModule));
            expect(html).toContain('NEW-026');
            expect(html).toContain('Zımbalama Kesmesi');
            expect(html).toContain('Maksimum Ezilme Dayanımı');
        });
    });

    // ==========================================
    // 6. NEW-042: BishopSlopeStabilityEngine
    // ==========================================
    describe('NEW-042: BishopSlopeStabilityEngine (Bishop Şev Stabilitesi ve Kritik Kayma Dairesi)', () => {
        const benchmarkGeom = {
            slope: { heightH_m: 10.0, slopeGradient: 0.50 }, // 1:2
            circle: { centerX_m: 15.0, centerY_m: 20.0, radiusR_m: 18.5 },
            sliceCount: 10
        };

        it('reproduces Benchmark Scenario A: c=15 kPa, ru=0 -> FS_statik = 2.972 (exact 2.971991)', () => {
            const { result, metadata } = BishopSlopeStabilityEngine.calculate({
                ...benchmarkGeom,
                soil: {
                    gammaKNm3: 18.0,
                    cohesionKPa: 15.0,
                    frictionAngleDeg: 25.0,
                    porePressureRatioRu: 0.0
                },
                seismic: { SDS: 0.40, ST: 1.00 }
            });

            // Boundary intersections
            expect(result.entryXM).toBeCloseTo(6.817, 2);
            expect(result.exitXM).toBeCloseTo(30.564, 2);
            expect(result.slices).toHaveLength(10);
            expect(result.totalSliceWeightKN).toBeCloseTo(2070.53, 0);

            // Statik FS Scenario A: 2.972 (2.971991)
            expect(result.staticFS).toBeCloseTo(2.972, 2);

            // TBDY 2018 Denklem 16.28 kh = 0.5 * (0.4 * 0.40 * 1.0) = 0.080
            expect(result.kh).toBe(0.080);
            expect(result.kv).toBe(0.040);

            // Sismik FS (TBDY 16.31 with kv applied to both num and denom)
            expect(result.seismicFS_withKv).toBeGreaterThanOrEqual(1.10);
            expect(result.isSeismicSafe).toBe(true);

            expect(metadata.validationStatus).toBe('success');
        });

        it('reproduces Benchmark Scenario B: c=10 kPa, ru=0.25 -> FS_statik = 2.128 (exact 2.127641)', () => {
            const { result } = BishopSlopeStabilityEngine.calculate({
                ...benchmarkGeom,
                soil: {
                    gammaKNm3: 18.0,
                    cohesionKPa: 10.0,
                    frictionAngleDeg: 25.0,
                    porePressureRatioRu: 0.25
                },
                seismic: { SDS: 0.40, ST: 1.00 }
            });

            // Statik FS Scenario B: 2.128 (2.127641)
            expect(result.staticFS).toBeCloseTo(2.128, 2);
            expect(result.seismicFS_withKv).toBeGreaterThanOrEqual(1.10);
        });

        it('performs critical slip circle grid search and identifies minimum FS circle', () => {
            // Scenario A: c=15 kPa, ru=0
            const resA = BishopSlopeStabilityEngine.calculate({
                ...benchmarkGeom,
                soil: {
                    gammaKNm3: 18.0,
                    cohesionKPa: 15.0,
                    frictionAngleDeg: 25.0,
                    porePressureRatioRu: 0.0
                },
                seismic: { SDS: 0.40, ST: 1.00 },
                performCriticalSearch: true,
                searchGrid: {
                    minXc: 12.0,
                    maxXc: 18.0,
                    stepXc: 2.0,
                    minYc: 16.0,
                    maxYc: 22.0,
                    stepYc: 2.0,
                    radii: [16.0, 17.5, 18.5, 20.0]
                }
            });

            expect(resA.result.criticalSearch).toBeDefined();
            const csA = resA.result.criticalSearch!;
            expect(csA.totalCirclesTested).toBe(64);
            expect(csA.validCirclesCount).toBe(64);
            expect(csA.criticalCircle.centerX_m).toBe(12);
            expect(csA.criticalCircle.centerY_m).toBe(18);
            expect(csA.criticalCircle.radiusR_m).toBe(16);
            expect(csA.minStaticFS).toBeCloseTo(2.409, 2);
            expect(csA.criticalSeismicFS).toBeCloseTo(1.985, 2);
            expect(csA.isBoundaryHit).toBe(true);
            expect(csA.boundaryWarning).toBeDefined();
            expect(csA.independentSeismicCircle).toBeDefined();
            expect(csA.independentSeismicCircle?.centerX_m).toBe(12);
            expect(csA.independentSeismicCircle?.radiusR_m).toBe(16);
            expect(csA.minIndependentSeismicFS).toBeCloseTo(1.985, 2);

            // Scenario B: c=10 kPa, ru=0.25
            const resB = BishopSlopeStabilityEngine.calculate({
                ...benchmarkGeom,
                soil: {
                    gammaKNm3: 18.0,
                    cohesionKPa: 10.0,
                    frictionAngleDeg: 25.0,
                    porePressureRatioRu: 0.25
                },
                seismic: { SDS: 0.40, ST: 1.00 },
                performCriticalSearch: true,
                searchGrid: {
                    minXc: 12.0,
                    maxXc: 18.0,
                    stepXc: 2.0,
                    minYc: 16.0,
                    maxYc: 22.0,
                    stepYc: 2.0,
                    radii: [16.0, 17.5, 18.5, 20.0]
                }
            });

            expect(resB.result.criticalSearch).toBeDefined();
            const csB = resB.result.criticalSearch!;
            expect(csB.totalCirclesTested).toBe(64);
            expect(csB.validCirclesCount).toBe(64);
            expect(csB.minStaticFS).toBeCloseTo(1.698, 2); // 1.698 matches independent benchmark
            expect(csB.isBoundaryHit).toBe(true);
            expect(csB.boundaryWarning).toBeDefined();
            expect(csB.independentSeismicCircle).toBeDefined();
            expect(csB.independentSeismicCircle?.centerX_m).toBe(12);
            expect(csB.independentSeismicCircle?.radiusR_m).toBe(16);
            expect(csB.minIndependentSeismicFS).toBeCloseTo(1.377, 2);
            expect(csB.minStaticFS).toBeLessThan(resB.result.staticFS); // less than 2.128
            expect(csB.minStaticFS).toBeGreaterThan(1.0);
        });

        it('evaluates boundary-extended candidate circles (10, 18, 16) and (8, 18, 16)', () => {
            // Circle (10, 18, 16) Scenario A
            const c10_A = BishopSlopeStabilityEngine.calculate({
                ...benchmarkGeom,
                circle: { centerX_m: 10.0, centerY_m: 18.0, radiusR_m: 16.0 },
                soil: { gammaKNm3: 18.0, cohesionKPa: 15.0, frictionAngleDeg: 25.0, porePressureRatioRu: 0.0 },
                seismic: { SDS: 0.40, ST: 1.00 }
            });

            // Circle (10, 18, 16) Scenario B
            const c10_B = BishopSlopeStabilityEngine.calculate({
                ...benchmarkGeom,
                circle: { centerX_m: 10.0, centerY_m: 18.0, radiusR_m: 16.0 },
                soil: { gammaKNm3: 18.0, cohesionKPa: 10.0, frictionAngleDeg: 25.0, porePressureRatioRu: 0.25 },
                seismic: { SDS: 0.40, ST: 1.00 }
            });

            // Circle (8, 18, 16) Scenario A
            const c8_A = BishopSlopeStabilityEngine.calculate({
                ...benchmarkGeom,
                circle: { centerX_m: 8.0, centerY_m: 18.0, radiusR_m: 16.0 },
                soil: { gammaKNm3: 18.0, cohesionKPa: 15.0, frictionAngleDeg: 25.0, porePressureRatioRu: 0.0 },
                seismic: { SDS: 0.40, ST: 1.00 }
            });

            // Circle (8, 18, 16) Scenario B
            const c8_B = BishopSlopeStabilityEngine.calculate({
                ...benchmarkGeom,
                circle: { centerX_m: 8.0, centerY_m: 18.0, radiusR_m: 16.0 },
                soil: { gammaKNm3: 18.0, cohesionKPa: 10.0, frictionAngleDeg: 25.0, porePressureRatioRu: 0.25 },
                seismic: { SDS: 0.40, ST: 1.00 }
            });

            // Verify user's independent calculations:
            // (10, 18, 16): Scenario A static ≈ 2.211, seismic ≈ 1.859
            expect(c10_A.result.staticFS).toBeCloseTo(2.211, 2);
            expect(c10_A.result.seismicFS_withKv).toBeCloseTo(1.859, 2);
            // (10, 18, 16): Scenario B static ≈ 1.542, seismic ≈ 1.275
            expect(c10_B.result.staticFS).toBeCloseTo(1.542, 2);
            expect(c10_B.result.seismicFS_withKv).toBeCloseTo(1.275, 2);

            // (8, 18, 16): Scenario A static ≈ 2.145, seismic ≈ 1.831
            expect(c8_A.result.staticFS).toBeCloseTo(2.145, 2);
            expect(c8_A.result.seismicFS_withKv).toBeCloseTo(1.831, 2);
            // (8, 18, 16): Scenario B static ≈ 1.478, seismic ≈ 1.240
            expect(c8_B.result.staticFS).toBeCloseTo(1.478, 2);
            expect(c8_B.result.seismicFS_withKv).toBeCloseTo(1.240, 2);
            // (10, 18, 16): Scenario A ≈ 2.211, Scenario B ≈ 1.542
            expect(c10_A.result.staticFS).toBeCloseTo(2.211, 2);
            expect(c10_B.result.staticFS).toBeCloseTo(1.542, 2);

            // (8, 18, 16): Scenario A ≈ 2.145, Scenario B ≈ 1.478
            expect(c8_A.result.staticFS).toBeCloseTo(2.145, 2);
            expect(c8_B.result.staticFS).toBeCloseTo(1.478, 2);
        });

        it('renders BishopSlopeStabilityModule UI to static markup cleanly', () => {
            const html = renderToStaticMarkup(React.createElement(BishopSlopeStabilityModule));
            expect(html).toContain('NEW-042');
            expect(html).toContain('Bishop Şev Stabilitesi');
            expect(html).toContain('TBDY 16.28–16.32');
        });
    });

    // ==========================================
    // 7. UDA ModuleRegistry Verification
    // ==========================================
    describe('UDA ModuleRegistry — All 6 G3-B Modules Registered', () => {
        it('registers all 6 G3-B modules in ModuleRegistry without collisions', () => {
            ModuleRegistry.register(loadCombosManifest as any, LoadCombinationsModule);
            ModuleRegistry.register(earthPressureManifest as any, EarthPressureModule);
            ModuleRegistry.register(foundationManifest as any, FoundationBearingCapacityModule);
            ModuleRegistry.register(twoWaySlabManifest as any, TwoWaySlabModule);
            ModuleRegistry.register(punchingManifest as any, PunchingShearModule);
            ModuleRegistry.register(bishopManifest as any, BishopSlopeStabilityModule);

            expect(ModuleRegistry.getComponent('alucalc.civil.load-combinations')).toBeDefined();
            expect(ModuleRegistry.getComponent('alucalc.civil.earth-pressure')).toBeDefined();
            expect(ModuleRegistry.getComponent('alucalc.civil.foundation-bearing-capacity')).toBeDefined();
            expect(ModuleRegistry.getComponent('alucalc.civil.two-way-slab')).toBeDefined();
            expect(ModuleRegistry.getComponent('alucalc.civil.punching-shear')).toBeDefined();
            expect(ModuleRegistry.getComponent('alucalc.civil.bishop-slope-stability')).toBeDefined();
        });
    });
});
