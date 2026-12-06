/**
 * src/tests/g3a-architecture-solvers.test.ts
 *
 * Verification & Regression Suite for G3-A Architectural Solvers:
 * - NEW-001: GrossNetFloorAreaEngine (DIN 277:2021-08, TR PAİY 01.07.2026/33297, ISO 9836:2017)
 * - NEW-002: FarTaksKaksEngine (TR PAİY 01.07.2026/33297, DE BauNVO §§16-21a, US Zoning FAR)
 * - NEW-010: StairGeometryEngine (TR PAİY Md.31 & BYKHY, DE DIN 18065:2020-08, US IBC 2024 §1011)
 * - NEW-011: AccessibleRampEngine (US ADA 2010 §405, TR TS 9111 & PAİY Md.33, DE DIN 18040-1:2010)
 */

import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import fs from 'fs';
import path from 'path';
import { describe, expect, it } from 'vitest';
import { GrossNetFloorAreaEngine } from '@/modules/civil/GrossNetFloorArea/engine';
import { useGrossNetFloorAreaStore } from '@/modules/civil/GrossNetFloorArea/store';
import grossNetManifest from '@/modules/civil/GrossNetFloorArea/manifest.json';
import GrossNetFloorAreaModule from '@/modules/civil/GrossNetFloorArea';

import { FarTaksKaksEngine } from '@/modules/civil/FarTaksKaks/engine';
import { useFarTaksKaksStore } from '@/modules/civil/FarTaksKaks/store';
import farTaksKaksManifest from '@/modules/civil/FarTaksKaks/manifest.json';
import FarTaksKaksModule from '@/modules/civil/FarTaksKaks';

import { StairGeometryEngine } from '@/modules/civil/StairGeometry/engine';
import { useStairGeometryStore } from '@/modules/civil/StairGeometry/store';
import stairManifest from '@/modules/civil/StairGeometry/manifest.json';
import StairGeometryModule from '@/modules/civil/StairGeometry';

import { AccessibleRampEngine } from '@/modules/civil/AccessibleRamp/engine';
import { useAccessibleRampStore } from '@/modules/civil/AccessibleRamp/store';
import rampManifest from '@/modules/civil/AccessibleRamp/manifest.json';
import AccessibleRampModule from '@/modules/civil/AccessibleRamp';

import { ModuleRegistry } from '@/engine/module/ModuleRegistry';

describe('G3-A Architectural Solvers — Normative Math, Boundary Guards & UDA Registry', () => {
    describe('NEW-001: GrossNetFloorAreaEngine (Brüt-Net Kat Alanı ve Kullanım Oranı)', () => {
        it('computes DIN 277:2021-08 hierarchy (BGF = KGF + NRF, NRF = NUF + TF + VF) accurately', () => {
            const { result, metadata } = GrossNetFloorAreaEngine.calculate({
                countryProfile: 'DE_DIN_277_2021_08',
                grossFloorAreaM2: 1000,
                storeyCount: 5,
                structuralWallColumnAreaM2: 140,
                technicalAreaM2: 45,
                circulationAreaM2: 115,
                balconyTerraceAreaM2: 40,
                targetEfficiencyRatioMin: 0.68
            });

            // BGF = 1000, KGF = 140 -> NRF = 860 m²
            expect(result.BGF_m2).toBe(1000);
            expect(result.KGF_m2).toBe(140);
            expect(result.NRF_m2).toBe(860);
            // NUF = NRF - (TF + VF) = 860 - (45 + 115) = 700 m²
            expect(result.NUF_m2).toBe(700);
            expect(result.TF_m2).toBe(45);
            expect(result.VF_m2).toBe(115);
            expect(result.totalBGF_m2).toBe(5000);
            expect(result.totalNRF_m2).toBe(4300);
            expect(result.totalNUF_m2).toBe(3500);
            expect(result.netToGrossRatio).toBeCloseTo(0.86, 4);
            expect(result.usableToGrossRatio).toBeCloseTo(0.7, 4);
            expect(result.constructionAreaRatio).toBeCloseTo(0.14, 4);
            expect(result.meetsTargetEfficiency).toBe(true);
            expect(result.calculationSteps).toHaveLength(6);
            expect(result.assumptions.length).toBeGreaterThanOrEqual(2);
            expect(result.invalidityConditions.length).toBeGreaterThanOrEqual(3);
            expect(metadata.standardReference).toContain('DIN 277:2021-08');
            expect(metadata.calculationHash).toHaveLength(16);
        });

        it('computes TR PAİY (01.07.2026/33297) and ISO 9836:2017 profiles distinctly per PAİY Md. 4', () => {
            const tr = GrossNetFloorAreaEngine.calculate({
                countryProfile: 'TR_PAIY_2026_KONSOLIDE',
                grossFloorAreaM2: 500,
                storeyCount: 2,
                structuralWallColumnAreaM2: 75,
                technicalAreaM2: 25,
                circulationAreaM2: 60,
                balconyTerraceAreaM2: 30
            });
            // NUF = 500 - 75 - 25 - 60 = 340 m²
            // Under TR PAİY Md. 4 (Tanımlar): Açık balkonlar ve açık teraslar bağımsız bölüm net alanına dahil EDİLMEZ!
            expect(tr.result.NUF_m2).toBe(340);
            expect(tr.result.trNetUsableAreaM2).toBe(340);
            expect(tr.result.trBalconyAreaM2).toBe(30);
            expect(tr.result.standardCitation).toContain('Md. 4');
            expect(tr.result.assumptions[1]).toContain('Md. 4');

            const iso = GrossNetFloorAreaEngine.calculate({
                countryProfile: 'INT_ISO_9836_2017',
                grossFloorAreaM2: 500,
                storeyCount: 2,
                structuralWallColumnAreaM2: 75,
                technicalAreaM2: 25,
                circulationAreaM2: 60,
                balconyTerraceAreaM2: 30
            });
            expect(iso.result.trNetUsableAreaM2).toBe(340);
            expect(iso.result.standardCitation).toContain('ISO 9836:2017');
        });

        it('rejects negative/zero areas, excessive deductions, and overlapping IFC/CAD zones (overlapGuard)', () => {
            expect(() =>
                GrossNetFloorAreaEngine.calculate({
                    countryProfile: 'DE_DIN_277_2021_08',
                    grossFloorAreaM2: 0,
                    storeyCount: 1,
                    structuralWallColumnAreaM2: 10,
                    technicalAreaM2: 5,
                    circulationAreaM2: 5,
                    balconyTerraceAreaM2: 0
                })
            ).toThrow(/strictly greater than 0/i);

            expect(() =>
                GrossNetFloorAreaEngine.calculate({
                    countryProfile: 'DE_DIN_277_2021_08',
                    grossFloorAreaM2: 200,
                    storeyCount: 1,
                    structuralWallColumnAreaM2: 120,
                    technicalAreaM2: 50,
                    circulationAreaM2: 40,
                    balconyTerraceAreaM2: 0
                })
            ).toThrow(/cannot equal or exceed gross floor area/i);

            expect(() =>
                GrossNetFloorAreaEngine.calculate({
                    countryProfile: 'DE_DIN_277_2021_08',
                    grossFloorAreaM2: 500,
                    storeyCount: 1,
                    structuralWallColumnAreaM2: 50,
                    technicalAreaM2: 20,
                    circulationAreaM2: 40,
                    balconyTerraceAreaM2: 0,
                    zones: [
                        { zoneId: 'Z1', label: 'Salon', category: 'NUF', minX: 0, minY: 0, maxX: 10, maxY: 10 },
                        { zoneId: 'Z2', label: 'Koridor', category: 'VF', minX: 8, minY: 0, maxX: 14, maxY: 10 }
                    ]
                })
            ).toThrow(/overlapGuard/i);
        });

        it('updates Zustand store state and captures validation errors cleanly', () => {
            const store = useGrossNetFloorAreaStore.getState();
            store.reset();
            store.setInput({ grossFloorAreaM2: 1200 });
            expect(useGrossNetFloorAreaStore.getState().result.BGF_m2).toBe(1200);
            expect(useGrossNetFloorAreaStore.getState().error).toBeNull();

            store.setInput({ grossFloorAreaM2: -50 });
            expect(useGrossNetFloorAreaStore.getState().error).toMatch(/strictly greater than 0/i);
            store.reset();
        });
    });

    describe('NEW-002: FarTaksKaksEngine (Emsal / TAKS / KAKS Senaryo Hesabı)', () => {
        it('enforces TR PAİY (01.07.2026/33297) net parcel, TAKS, and 30% emsal exemption cap accurately', () => {
            // Net parcel = 2400 - 400 = 2000 m²
            // Max TAKS = 0.35 -> max footprint = 700 m²; effective footprint = 680 - 40 = 640 m² -> TAKS = 0.32 (PASS)
            // Max KAKS = 1.50 -> max emsal area = 3000 m²
            // 30% cap on 3000 m² = 900 m². Candidate 30% exemption = 920 m² -> accepted = 900 m², excess = 20 m²
            // Net countable emsal = 4350 - 550 (full exempt) - 900 (capped 30%) = 2900 m² -> KAKS = 1.45 <= 1.50 (PASS)
            const { result, metadata } = FarTaksKaksEngine.calculate({
                countryProfile: 'TR_PAIY_2026_KONSOLIDE',
                effectiveDateRegime: 'POST_2026_07_01_33297',
                cadastralParcelAreaM2: 2400,
                publicDeductionAreaM2: 400,
                groundFootprintAreaM2: 680,
                footprintExemptOrAncillaryM2: 40,
                totalGrossConstructionAreaM2: 4350,
                fullExemptAreasM2: 550,
                capped30PercentCandidateAreasM2: 920,
                maxAllowedTaks: 0.35,
                maxAllowedKaks: 1.5
            });

            expect(result.netParcelAreaM2).toBe(2000);
            expect(result.effectiveFootprintM2).toBe(640);
            expect(result.calculatedTaks).toBeCloseTo(0.32, 4);
            expect(result.isTaksCompliant).toBe(true);

            expect(result.maxAllowedEmsalAreaM2).toBe(3000);
            expect(result.maxAllowed30PercentExemptionM2).toBe(900);
            expect(result.accepted30PercentExemptionM2).toBe(900);
            expect(result.unacceptedExcessExemptionM2).toBe(20);
            expect(result.netCountableEmsalAreaM2).toBe(2900);
            expect(result.calculatedKaks).toBeCloseTo(1.45, 4);
            expect(result.remainingEmsalCapacityM2).toBe(100);
            expect(result.isKaksCompliant).toBe(true);
            expect(result.isOverallCompliant).toBe(true);
            expect(result.legalDisclaimer).toContain('Uygulama İmar Planı Plan Notları');
            expect(metadata.validationStatus).toBe('warning'); // warns about 20 m² excess over 30% cap

            // Verify 4-way statutory classification summary per PAİY Md. 5/8 & Md. 22
            expect(result.exemptionClassificationSummary).toHaveLength(4);
            const cat30 = result.exemptionClassificationSummary.find((c) => c.category === 'CAPPED_30_PERCENT');
            const catFull = result.exemptionClassificationSummary.find((c) => c.category === 'STATUTORY_FULLY_EXEMPT');
            const catIncluded = result.exemptionClassificationSummary.find((c) => c.category === 'COUNTABLE_INCLUDED');
            const catRejected = result.exemptionClassificationSummary.find((c) => c.category === 'REJECTED_NON_COMPLIANT');

            expect(cat30?.totalAreaM2).toBe(900);
            expect(cat30?.statutoryBasis).toContain('PAİY Md. 5/8-b');
            expect(catFull?.totalAreaM2).toBe(550);
            expect(catFull?.statutoryBasis).toContain('PAİY Md. 5/8-a');
            expect(catIncluded?.totalAreaM2).toBe(2900);
            expect(catRejected?.totalAreaM2).toBe(20);
        });

        it('classifies itemized exemption schedule into 4 statutory categories per PAİY Md. 5/8 & Md. 22', () => {
            const { result } = FarTaksKaksEngine.calculate({
                countryProfile: 'TR_PAIY_2026_KONSOLIDE',
                effectiveDateRegime: 'POST_2026_07_01_33297',
                cadastralParcelAreaM2: 2400,
                publicDeductionAreaM2: 400,
                groundFootprintAreaM2: 680,
                footprintExemptOrAncillaryM2: 40,
                totalGrossConstructionAreaM2: 4350,
                fullExemptAreasM2: 0,
                capped30PercentCandidateAreasM2: 0,
                maxAllowedTaks: 0.35,
                maxAllowedKaks: 1.5,
                exemptionSchedule: [
                    // Category 2: %30 Dışında Kalan Kanuni Tam Muaf (PAİY Md. 5/8-a)
                    {
                        id: 'EX-01',
                        label: 'Zorunlu Yangın Merdiveni ve Güvenlik Holü',
                        areaM2: 180,
                        category: 'STATUTORY_FULLY_EXEMPT',
                        legalCitation: 'PAİY Md. 5/8-a (Zorunlu yangın merdiveni/holü)',
                        conditionFulfilled: true
                    },
                    {
                        id: 'EX-02',
                        label: 'Zorunlu Bodrum Otoparkı ve Tesisat Hacmi',
                        areaM2: 370,
                        category: 'STATUTORY_FULLY_EXEMPT',
                        legalCitation: 'PAİY Md. 5/8-a (Otopark & sığınak & trafo)',
                        conditionFulfilled: true
                    },
                    // Category 1: %30 Sınırına Tabi Aday Alanlar (PAİY Md. 5/8-b)
                    {
                        id: 'EX-03',
                        label: 'Açık Balkonlar ve Zemin Terasları',
                        areaM2: 220,
                        category: 'CAPPED_30_PERCENT',
                        legalCitation: 'PAİY Md. 5/8-b (Açık balkon & teras)',
                        conditionFulfilled: true
                    },
                    {
                        id: 'EX-04',
                        label: 'Kat Holleri ve Ortak Alanlar',
                        areaM2: 700,
                        category: 'CAPPED_30_PERCENT',
                        legalCitation: 'PAİY Md. 5/8-b (Kat holü & sirkülasyon)',
                        conditionFulfilled: true
                    }
                ]
            });

            // 180 + 370 = 550 m² statutory full exempt (Md. 5/8-a)
            // 220 + 700 = 920 m² candidate 30% exempt (Md. 5/8-b) -> capped at 900 m², 20 m² rejected/excess
            // Net countable emsal = 4350 - 550 - 900 = 2900 m²
            expect(result.maxAllowed30PercentExemptionM2).toBe(900);
            expect(result.accepted30PercentExemptionM2).toBe(900);
            expect(result.unacceptedExcessExemptionM2).toBe(20);
            expect(result.netCountableEmsalAreaM2).toBe(2900);
            expect(result.calculatedKaks).toBeCloseTo(1.45, 4);
            expect(result.isKaksCompliant).toBe(true);
        });

        it('verifies DE BauNVO § 19 Abs. 4 GRZ II (50% ancillary allowance capped at 0.80)', () => {
            const { result } = FarTaksKaksEngine.calculate({
                countryProfile: 'DE_BAUNVO_2023',
                effectiveDateRegime: 'POST_2026_07_01_33297',
                cadastralParcelAreaM2: 1000,
                publicDeductionAreaM2: 0,
                groundFootprintAreaM2: 380, // GRZ I = 0.38 <= 0.40
                footprintExemptOrAncillaryM2: 250, // Total sealed = 630 -> GRZ II = 0.63 > 0.60 (1.5 * 0.40)
                totalGrossConstructionAreaM2: 1100,
                fullExemptAreasM2: 0,
                capped30PercentCandidateAreasM2: 0,
                maxAllowedTaks: 0.4,
                maxAllowedKaks: 1.2
            });

            expect(result.isTaksCompliant).toBe(true);
            expect(result.bauNvoGrz2).toBeCloseTo(0.63, 4);
            expect(result.bauNvoGrz2Limit).toBeCloseTo(0.6, 4);
            expect(result.isBauNvoGrz2Compliant).toBe(false);
            expect(result.isOverallCompliant).toBe(false);
        });

        it('rejects invalid parcel deductions, TAKS > 1.0, and negative inputs', () => {
            expect(() =>
                FarTaksKaksEngine.calculate({
                    countryProfile: 'TR_PAIY_2026_KONSOLIDE',
                    effectiveDateRegime: 'POST_2026_07_01_33297',
                    cadastralParcelAreaM2: 1000,
                    publicDeductionAreaM2: 1000,
                    groundFootprintAreaM2: 200,
                    footprintExemptOrAncillaryM2: 0,
                    totalGrossConstructionAreaM2: 800,
                    fullExemptAreasM2: 100,
                    capped30PercentCandidateAreasM2: 100,
                    maxAllowedTaks: 0.4,
                    maxAllowedKaks: 1.5
                })
            ).toThrow(/Net parcel area/i);

            expect(() =>
                FarTaksKaksEngine.calculate({
                    countryProfile: 'TR_PAIY_2026_KONSOLIDE',
                    effectiveDateRegime: 'POST_2026_07_01_33297',
                    cadastralParcelAreaM2: 1000,
                    publicDeductionAreaM2: 0,
                    groundFootprintAreaM2: 200,
                    footprintExemptOrAncillaryM2: 0,
                    totalGrossConstructionAreaM2: 800,
                    fullExemptAreasM2: 100,
                    capped30PercentCandidateAreasM2: 100,
                    maxAllowedTaks: 1.2,
                    maxAllowedKaks: 1.5
                })
            ).toThrow(/TAKS/i);
        });

        it('updates FarTaksKaks Zustand store and handles invalid inputs', () => {
            const store = useFarTaksKaksStore.getState();
            store.reset();
            store.setInput({ maxAllowedKaks: 2.0 });
            expect(useFarTaksKaksStore.getState().result.maxAllowedEmsalAreaM2).toBe(4000);
            store.setInput({ maxAllowedTaks: -0.2 });
            expect(useFarTaksKaksStore.getState().error).toMatch(/TAKS/i);
            store.reset();
        });
    });

    describe('NEW-010: StairGeometryEngine (Merdiven Rıht-Basamak Geometrisi)', () => {
        it('computes riser/tread geometry and verifies TR PAİY Md. 31 & BYKHY compliance', () => {
            // H_kat = 3060 mm, h_target = 170 mm -> n_r = 18 risers, h = 170.00 mm
            // flightCount = 2 -> 9 risers per flight, 8 treads per flight
            // b = 290 mm -> Blondel 2h + b = 2(170) + 290 = 630 mm (in [600, 650] mm)
            const { result, metadata } = StairGeometryEngine.calculate({
                countryProfile: 'TR_PAIY_BYKHY',
                buildingUsage: 'RESIDENTIAL_COMMON',
                floorToFloorHeightMm: 3060,
                targetRiserHeightMm: 170,
                treadGoingMm: 290,
                clearWidthMm: 1250,
                headroomMm: 2200,
                landingLengthMm: 1300,
                flightCount: 2
            });

            expect(result.totalRiserCount).toBe(18);
            expect(result.actualRiserHeightMm).toBe(170);
            expect(result.maxRisersPerFlight).toBe(9);
            expect(result.treadsPerFlight).toBe(8);
            expect(result.blondelMeasureMm).toBe(630);
            expect(result.comfortMeasureMm).toBe(120);
            expect(result.safetyMeasureMm).toBe(460);
            expect(result.singleFlightHorizontalRunMm).toBe(2320);
            expect(result.isOverallCompliant).toBe(true);
            expect(metadata.validationStatus).toBe('success');
        });

        it('flags non-compliant riser height in public buildings (TR PAİY max 160 mm) and DIN 18065 / IBC 2024', () => {
            const trPublicFail = StairGeometryEngine.calculate({
                countryProfile: 'TR_PAIY_BYKHY',
                buildingUsage: 'PUBLIC_NON_RESIDENTIAL',
                floorToFloorHeightMm: 3060,
                targetRiserHeightMm: 170, // 170 mm > 160 mm limit for public buildings
                treadGoingMm: 290,
                clearWidthMm: 1250,
                headroomMm: 2200,
                landingLengthMm: 1300,
                flightCount: 2
            });
            expect(trPublicFail.result.isOverallCompliant).toBe(false);
            expect(trPublicFail.result.checks.find((c) => c.id === 'CHK-RISER')?.passed).toBe(false);

            const dinPass = StairGeometryEngine.calculate({
                countryProfile: 'DE_DIN_18065_2020_08',
                buildingUsage: 'RESIDENTIAL_COMMON',
                floorToFloorHeightMm: 2880,
                targetRiserHeightMm: 180, // 16 risers × 180 mm (<= 190 mm DIN 18065 limit)
                treadGoingMm: 270, // 2(180)+270 = 630 mm
                clearWidthMm: 1050,
                headroomMm: 2100,
                landingLengthMm: 1100,
                flightCount: 2
            });
            expect(dinPass.result.isOverallCompliant).toBe(true);

            const ibcPass = StairGeometryEngine.calculate({
                countryProfile: 'US_IBC_2024_1011',
                buildingUsage: 'PUBLIC_NON_RESIDENTIAL',
                floorToFloorHeightMm: 3500,
                targetRiserHeightMm: 175, // 20 risers × 175 mm (<= 177.8 mm = 7 in)
                treadGoingMm: 285, // >= 279.4 mm = 11 in
                clearWidthMm: 1150, // >= 1118 mm = 44 in
                headroomMm: 2100, // >= 2032 mm = 80 in
                landingLengthMm: 1200,
                flightCount: 2
            });
            expect(ibcPass.result.isOverallCompliant).toBe(true);
        });

        it('rejects non-positive dimensions and invalid flight counts', () => {
            expect(() =>
                StairGeometryEngine.calculate({
                    countryProfile: 'TR_PAIY_BYKHY',
                    buildingUsage: 'RESIDENTIAL_COMMON',
                    floorToFloorHeightMm: 0,
                    targetRiserHeightMm: 170,
                    treadGoingMm: 290,
                    clearWidthMm: 1200,
                    headroomMm: 2100,
                    landingLengthMm: 1200,
                    flightCount: 2
                })
            ).toThrow(/strictly greater than 0/i);

            const store = useStairGeometryStore.getState();
            store.reset();
            store.setInput({ flightCount: 0 });
            expect(useStairGeometryStore.getState().error).toMatch(/Flight count/i);
            store.reset();
        });
    });

    describe('NEW-011: AccessibleRampEngine (Erişilebilir Rampa Eğimi)', () => {
        it('segments ramp runs per US ADA 2010 §405.6 (max 760 mm rise per run, max 1:12 slope)', () => {
            // ΔH = 1200 mm > 760 mm -> requires 2 runs (600 mm rise each) + 1 intermediate landing
            // Slope = 8.0% (1:12.5 <= 8.333%) -> total net horizontal = 1200 / 0.08 = 15000 mm (7500 mm per run)
            // Landings = 1 intermediate + 2 end = 3 landings × 1550 mm = 4650 mm -> total structure = 19650 mm
            const { result, metadata } = AccessibleRampEngine.calculate({
                countryProfile: 'US_ADA_2010_405',
                totalVerticalRiseMm: 1200,
                designSlopePct: 8.0,
                crossSlopePct: 1.5,
                clearWidthMm: 1050,
                landingLengthMm: 1550,
                has180DegreeTurn: true,
                turningLandingWidthMm: 1600,
                handrailHeightMm: 900,
                edgeCurbHeightMm: 60
            });

            expect(result.totalNetRampHorizontalLengthMm).toBe(15000);
            expect(result.requiredRampRunCount).toBe(2);
            expect(result.requiredIntermediateLandingCount).toBe(1);
            expect(result.singleRunRiseMm).toBe(600);
            expect(result.singleRunHorizontalLengthMm).toBe(7500);
            expect(result.totalStructureHorizontalLengthMm).toBe(19650);
            expect(result.planFootprintLengthMm).toBe(10650);
            expect(result.planFootprintWidthMm).toBe(2300);
            expect(result.isOverallCompliant).toBe(true);
            expect(metadata.validationStatus).toBe('success');
        });

        it('distinguishes total straight walking route (19.65 m) vs 180° switchback plan footprint (10.65 m) and ADA 1:12 steep limit (18.98 m / 10.25 m)', () => {
            // Case A: Designed at 8.0% slope (1:12.5) with 1550 mm landing
            const caseA = AccessibleRampEngine.calculate({
                countryProfile: 'US_ADA_2010_405',
                totalVerticalRiseMm: 1200,
                designSlopePct: 8.0,
                crossSlopePct: 1.0,
                clearWidthMm: 1050,
                landingLengthMm: 1550,
                has180DegreeTurn: true,
                turningLandingWidthMm: 1600,
                handrailHeightMm: 900,
                edgeCurbHeightMm: 60
            });
            // Total net sloped length: 1200 / 0.08 = 15,000 mm (2 runs @ 7500 mm each, 600 mm rise <= 760 mm)
            // 3 landings × 1550 mm = 4650 mm -> Total straight walking route = 15,000 + 4650 = 19,650 mm
            expect(caseA.result.totalStructureHorizontalLengthMm).toBe(19650);
            // 180° switchback plan bounding footprint: 7500 mm run + 1550 mm top landing + 1600 mm turning landing = 10,650 mm
            expect(caseA.result.planFootprintLengthMm).toBe(10650);
            expect(caseA.result.planFootprintWidthMm).toBe(2300);

            // Case B: Designed at ADA maximum steep limit 1:12 (8.333%) with absolute minimum 1525 mm landing
            const caseB = AccessibleRampEngine.calculate({
                countryProfile: 'US_ADA_2010_405',
                totalVerticalRiseMm: 1200,
                designSlopePct: 100 / 12, // 8.3333% (1:12)
                crossSlopePct: 1.0,
                clearWidthMm: 1050,
                landingLengthMm: 1525,
                has180DegreeTurn: true,
                turningLandingWidthMm: 1525,
                handrailHeightMm: 900,
                edgeCurbHeightMm: 60
            });
            // Net sloped length: 1200 / (1/12) = 14,400 mm (2 runs @ 7200 mm each)
            expect(caseB.result.totalNetRampHorizontalLengthMm).toBe(14400);
            expect(caseB.result.singleRunHorizontalLengthMm).toBe(7200);
            // 3 landings × 1525 mm = 4575 mm -> Total walking route = 14,400 + 4575 = 18,975 mm
            expect(caseB.result.totalStructureHorizontalLengthMm).toBe(18975);
            // 180° switchback plan bounding footprint: 7200 mm run + 1525 mm top + 1525 mm turning = 10,250 mm
            expect(caseB.result.planFootprintLengthMm).toBe(10250);
            expect(caseB.result.isOverallCompliant).toBe(true);
        });

        it('rigorously enforces ADA §405 negative boundaries: slope > 8.333%, landing < 1525 mm, turning width < 1525 mm, width < 915 mm', () => {
            // Negative 1: Slope exceeds ADA §405.2 limit (9.0% > 8.333% / 1:12)
            const steepSlope = AccessibleRampEngine.calculate({
                countryProfile: 'US_ADA_2010_405',
                totalVerticalRiseMm: 1200,
                designSlopePct: 9.0, // Fails ADA §405.2
                crossSlopePct: 1.0,
                clearWidthMm: 1050,
                landingLengthMm: 1550,
                has180DegreeTurn: false,
                turningLandingWidthMm: 1550,
                handrailHeightMm: 900,
                edgeCurbHeightMm: 60
            });
            expect(steepSlope.result.isOverallCompliant).toBe(false);
            expect(steepSlope.result.checks.find((c) => c.id === 'CHK-SLOPE')?.passed).toBe(false);

            // Negative 2: Straight landing length violates ADA §405.7.3 (1400 mm < 1525 mm / 60 in)
            const shortLanding = AccessibleRampEngine.calculate({
                countryProfile: 'US_ADA_2010_405',
                totalVerticalRiseMm: 600,
                designSlopePct: 8.0,
                crossSlopePct: 1.0,
                clearWidthMm: 1050,
                landingLengthMm: 1400, // Fails ADA §405.7.3
                has180DegreeTurn: false,
                turningLandingWidthMm: 1550,
                handrailHeightMm: 900,
                edgeCurbHeightMm: 60
            });
            expect(shortLanding.result.isOverallCompliant).toBe(false);
            expect(shortLanding.result.checks.find((c) => c.id === 'CHK-LANDING')?.passed).toBe(false);

            // Negative 3: 180° switchback turning landing width violates ADA §405.7.4 (1400 mm < 1525 mm / 60 in)
            const narrowTurn = AccessibleRampEngine.calculate({
                countryProfile: 'US_ADA_2010_405',
                totalVerticalRiseMm: 1200,
                designSlopePct: 8.0,
                crossSlopePct: 1.0,
                clearWidthMm: 1050,
                landingLengthMm: 1550,
                has180DegreeTurn: true,
                turningLandingWidthMm: 1400, // Fails ADA §405.7.4 (min 60 in = 1525 mm)
                handrailHeightMm: 900,
                edgeCurbHeightMm: 60
            });
            expect(narrowTurn.result.isOverallCompliant).toBe(false);
            expect(narrowTurn.result.checks.find((c) => c.id === 'CHK-TURNING')?.passed).toBe(false);

            // Negative 4: Clear width between handrails violates ADA §405.5 (850 mm < 915 mm / 36 in)
            const narrowRamp = AccessibleRampEngine.calculate({
                countryProfile: 'US_ADA_2010_405',
                totalVerticalRiseMm: 600,
                designSlopePct: 8.0,
                crossSlopePct: 1.0,
                clearWidthMm: 850, // Fails ADA §405.5
                landingLengthMm: 1550,
                has180DegreeTurn: false,
                turningLandingWidthMm: 1550,
                handrailHeightMm: 900,
                edgeCurbHeightMm: 60
            });
            expect(narrowRamp.result.isOverallCompliant).toBe(false);
            expect(narrowRamp.result.checks.find((c) => c.id === 'CHK-WIDTH')?.passed).toBe(false);

            // Negative 5: Cross slope violates ADA §405.3 (2.5% > 2.0833% / 1:48)
            const steepCrossSlope = AccessibleRampEngine.calculate({
                countryProfile: 'US_ADA_2010_405',
                totalVerticalRiseMm: 600,
                designSlopePct: 8.0,
                crossSlopePct: 2.5, // Fails ADA §405.3
                clearWidthMm: 1050,
                landingLengthMm: 1550,
                has180DegreeTurn: false,
                turningLandingWidthMm: 1550,
                handrailHeightMm: 900,
                edgeCurbHeightMm: 60
            });
            expect(steepCrossSlope.result.isOverallCompliant).toBe(false);
            expect(steepCrossSlope.result.checks.find((c) => c.id === 'CHK-CROSS-SLOPE')?.passed).toBe(false);
        });
    });

    describe('UDA ModuleRegistry Integration & UI Verification for G3-A Modules', () => {
        it('registers NEW-001, NEW-002, NEW-010, and NEW-011 in ModuleRegistry without touching osStore', () => {
            ModuleRegistry.register(grossNetManifest as any, GrossNetFloorAreaModule);
            ModuleRegistry.register(farTaksKaksManifest as any, FarTaksKaksModule);
            ModuleRegistry.register(stairManifest as any, StairGeometryModule);
            ModuleRegistry.register(rampManifest as any, AccessibleRampModule);

            expect(ModuleRegistry.getComponentByType('gross-net-floor-area')).toBe(
                GrossNetFloorAreaModule
            );
            expect(ModuleRegistry.getComponentByType('far-taks-kaks')).toBe(FarTaksKaksModule);
            expect(ModuleRegistry.getComponentByType('stair-geometry')).toBe(StairGeometryModule);
            expect(ModuleRegistry.getComponentByType('accessible-ramp')).toBe(AccessibleRampModule);
        });

        it('renders all 4 G3-A UI components with standard citations, step-by-step tables, assumptions, and invalidity conditions', () => {
            const html001 = renderToStaticMarkup(React.createElement(GrossNetFloorAreaModule));
            expect(html001).toContain('NEW-001');
            expect(html001).toContain('DIN 277:2021-08');
            expect(html001).toContain('Nettoraumfläche (NRF)');
            expect(html001).toContain('Sonucun Geçersiz Olacağı Durumlar');

            const html002 = renderToStaticMarkup(React.createElement(FarTaksKaksModule));
            expect(html002).toContain('NEW-002');
            expect(html002).toContain('01.07.2026/33297');
            expect(html002).toContain('Hukuki ve Ruhsat Sınır Şerhi');
            expect(html002).toContain('Sonucun Geçersiz Olacağı Durumlar');

            const html010 = renderToStaticMarkup(React.createElement(StairGeometryModule));
            expect(html010).toContain('NEW-010');
            expect(html010).toContain('Blondel');
            expect(html010).toContain('Mevzuat Sınır Denetimi Tablosu');
            expect(html010).toContain('Sonucun Geçersiz Olacağı Durumlar');

            const html011 = renderToStaticMarkup(React.createElement(AccessibleRampModule));
            expect(html011).toContain('NEW-011');
            expect(html011).toContain('2010 ADA Standards');
            expect(html011).toContain('Ara Dinlenme Sahanlığı');
            expect(html011).toContain('Sonucun Geçersiz Olacağı Durumlar');
        });

        it('enforces AluCalc Instrument v6 design system rules (zero hex colors, zero backdrop-blur) across all 4 G3-A UI files', () => {
            const uiPaths = [
                'src/modules/civil/GrossNetFloorArea/index.tsx',
                'src/modules/civil/FarTaksKaks/index.tsx',
                'src/modules/civil/StairGeometry/index.tsx',
                'src/modules/civil/AccessibleRamp/index.tsx'
            ];

            for (const relPath of uiPaths) {
                const fullPath = path.resolve(process.cwd(), relPath);
                const src = fs.readFileSync(fullPath, 'utf8');
                expect(src).not.toMatch(/#[0-9a-fA-F]{3,8}/);
                expect(src).not.toMatch(/backdrop-blur/);
                expect(src).toContain('var(--bg-');
                expect(src).toContain('var(--ink)');
            }
        });
    });
});
