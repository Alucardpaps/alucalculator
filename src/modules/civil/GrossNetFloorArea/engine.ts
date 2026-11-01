/**
 * src/modules/civil/GrossNetFloorArea/engine.ts
 *
 * Canonical ID: NEW-001 (G3-A Architectural Package)
 * Module: Brüt-Net Kat Alanı ve Kullanım Oranı (Gross / Net Floor Area & Efficiency Solver)
 *
 * Normative Methodology Tier 1 Citations:
 * - TR_PAIY_2026_KONSOLIDE: Planlı Alanlar İmar Yönetmeliği (RG: 03.07.2017/30113 + RG: 01.07.2026/33297 Değişikliği, Md. 4 & Md. 22)
 * - DE_DIN_277_2021_08: DIN 277:2021-08 (Grundflächen und Rauminhalte im Hochbau):
 *     BGF = KGF + NRF (Bruttogrundfläche = Konstruktions-Grundfläche + Nettoraumfläche)
 *     NRF = NUF + TF + VF (Nettoraumfläche = Nutzungsfläche + Technikfläche + Verkehrsfläche)
 *     Note: NGF is NOT confused with NRF under DIN 277:2021-08.
 * - INT_ISO_9836_2017: ISO 9836:2017 (Performance standards in building — Definition and calculation of area and space indicators)
 */

import { EngineMetadata } from '@/engine/project/ProjectSchema';

export type FloorAreaStandardProfile =
    | 'TR_PAIY_2026_KONSOLIDE'
    | 'DE_DIN_277_2021_08'
    | 'INT_ISO_9836_2017';

export interface ZonePolygonBBox {
    zoneId: string;
    label: string;
    category: 'NUF' | 'TF' | 'VF' | 'KGF' | 'BALCONY';
    minX: number;
    minY: number;
    maxX: number;
    maxY: number;
}

export interface GrossNetFloorAreaInput {
    countryProfile: FloorAreaStandardProfile;
    /** Gross external contour floor area per storey (m²) — BGF / Brüt Kat Alanı */
    grossFloorAreaM2: number;
    /** Number of identical storeys (>= 1) */
    storeyCount: number;
    /** Structural walls, columns, facades, partitions (m²) — KGF / Konstruktions-Grundfläche */
    structuralWallColumnAreaM2: number;
    /** Technical service rooms, HVAC/MEP shafts, plant rooms (m²) — TF / Technikfläche */
    technicalAreaM2: number;
    /** Horizontal & vertical circulation: corridors, lobbies, stairs, elevator shafts (m²) — VF / Verkehrsfläche */
    circulationAreaM2: number;
    /** Unenclosed or semi-enclosed balconies / loggias / terraces per storey (m²) — DIN 277 Bereich R (Regelfall/Sonderfall) or TR Balkon */
    balconyTerraceAreaM2: number;
    /** Optional municipality plan note net-to-gross minimum target ratio (0..1) */
    targetEfficiencyRatioMin?: number;
    /** Optional bounding-box zones for IFC / CAD double-counting (overlap) guard */
    zones?: ZonePolygonBBox[];
}

export interface CalculationStep {
    stepNumber: number;
    label: string;
    formula: string;
    substitution: string;
    value: number;
    unit: string;
}

export interface GrossNetFloorAreaResult {
    countryProfile: FloorAreaStandardProfile;
    standardCitation: string;
    /** Single-storey metrics (m²) */
    BGF_m2: number;
    KGF_m2: number;
    /** Nettoraumfläche (NRF = BGF - KGF = NUF + TF + VF) */
    NRF_m2: number;
    /** Nutzungsfläche (Primary usable net area) */
    NUF_m2: number;
    /** Technikfläche */
    TF_m2: number;
    /** Verkehrsfläche */
    VF_m2: number;
    /** TR specific: Net Bağımsız Bölüm / Kullanım Alanı (PAİY Md. 4 gereği açık balkonlar dahil EDİLMEZ, m²) */
    trNetUsableAreaM2: number;
    /** TR specific: Açık Balkon / Açık Teras Alanı (PAİY Md. 4 uyarınca net alandan ayrı raporlanan açık alan, m²) */
    trBalconyAreaM2: number;
    /** Multi-storey totals (m²) */
    totalBGF_m2: number;
    totalNRF_m2: number;
    totalNUF_m2: number;
    /** Efficiency & area indicators */
    netToGrossRatio: number; // NRF / BGF
    usableToGrossRatio: number; // NUF / BGF
    constructionAreaRatio: number; // KGF / BGF
    circulationToNetRatio: number; // VF / NRF
    /** Double-counting & boundary verification */
    overlapDetected: boolean;
    overlappingZonePairs: string[];
    meetsTargetEfficiency: boolean;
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

function detectZoneOverlaps(zones?: ZonePolygonBBox[]): { overlapDetected: boolean; pairs: string[] } {
    if (!zones || zones.length === 0) {
        return { overlapDetected: false, pairs: [] };
    }
    const pairs: string[] = [];
    const seenIds = new Set<string>();
    for (let i = 0; i < zones.length; i++) {
        const a = zones[i];
        if (a.maxX <= a.minX || a.maxY <= a.minY) {
            throw new Error(`Invalid zone geometry for '${a.zoneId}': bounding box dimensions must be strictly positive.`);
        }
        if (seenIds.has(a.zoneId)) {
            pairs.push(`DUPLICATE_ID:${a.zoneId}`);
        }
        seenIds.add(a.zoneId);

        for (let j = i + 1; j < zones.length; j++) {
            const b = zones[j];
            const overlapX = Math.max(0, Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX));
            const overlapY = Math.max(0, Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY));
            const overlapArea = overlapX * overlapY;
            if (overlapArea > 1e-6) {
                pairs.push(`${a.zoneId}<->${b.zoneId} (${overlapArea.toFixed(2)} m²)`);
            }
        }
    }
    return { overlapDetected: pairs.length > 0, pairs };
}

export class GrossNetFloorAreaEngine {
    static readonly VERSION = '1.0.0';
    static readonly CANONICAL_ID = 'NEW-001';

    static calculate(input: GrossNetFloorAreaInput): {
        result: GrossNetFloorAreaResult;
        metadata: EngineMetadata;
    } {
        // 1. Strict Domain & Boundary Validation
        if (!Number.isFinite(input.grossFloorAreaM2) || input.grossFloorAreaM2 <= 0) {
            throw new Error('Gross floor area (BGF / Brüt Kat Alanı) must be a finite number strictly greater than 0 m².');
        }
        if (!Number.isInteger(input.storeyCount) || input.storeyCount < 1) {
            throw new Error('Storey count must be an integer >= 1.');
        }
        if (
            input.structuralWallColumnAreaM2 < 0 ||
            input.technicalAreaM2 < 0 ||
            input.circulationAreaM2 < 0 ||
            input.balconyTerraceAreaM2 < 0
        ) {
            throw new Error('Area components (structural, technical, circulation, balcony) cannot be negative.');
        }

        const totalNonUsableDeductions =
            input.structuralWallColumnAreaM2 + input.technicalAreaM2 + input.circulationAreaM2;
        if (totalNonUsableDeductions >= input.grossFloorAreaM2) {
            throw new Error(
                `Sum of structural, technical, and circulation areas (${totalNonUsableDeductions.toFixed(2)} m²) cannot equal or exceed gross floor area (${input.grossFloorAreaM2.toFixed(2)} m²).`
            );
        }

        // 2. Overlap Guard for IFC / CAD Zones
        const overlapCheck = detectZoneOverlaps(input.zones);
        if (overlapCheck.overlapDetected) {
            throw new Error(
                `Double-counting guard (overlapGuard) triggered: overlapping or duplicate floor zones detected [${overlapCheck.pairs.join(', ')}].`
            );
        }

        // 3. Normative Calculations per Standard Profile
        const BGF_m2 = Number(input.grossFloorAreaM2.toFixed(3));
        const KGF_m2 = Number(input.structuralWallColumnAreaM2.toFixed(3));
        const NRF_m2 = Number((BGF_m2 - KGF_m2).toFixed(3));
        const TF_m2 = Number(input.technicalAreaM2.toFixed(3));
        const VF_m2 = Number(input.circulationAreaM2.toFixed(3));
        const NUF_m2 = Number((NRF_m2 - TF_m2 - VF_m2).toFixed(3));

        // Under TR Planlı Alanlar İmar Yönetmeliği (01.07.2026/33297 konsolide) Md. 4 (Tanımlar - Bağımsız Bölüm Net Alanı):
        // "Bağımsız bölüm içerisindeki kapalı olup duvarlar arasında kalan süpürülebilir net alandır... açık çıkmalar, açık balkonlar ve zemin terasları bağımsız bölüm net alanına dahil edilmez."
        // Açık balkon ve teraslar net alana (340 m²) eklenmez; ayrı bir açık alan kalemi olarak (30 m²) raporlanır.
        const trNetUsableAreaM2 = NUF_m2;
        const trBalconyAreaM2 = Number(input.balconyTerraceAreaM2.toFixed(3));

        const totalBGF_m2 = Number((BGF_m2 * input.storeyCount).toFixed(3));
        const totalNRF_m2 = Number((NRF_m2 * input.storeyCount).toFixed(3));
        const totalNUF_m2 = Number((NUF_m2 * input.storeyCount).toFixed(3));

        const netToGrossRatio = Number((NRF_m2 / BGF_m2).toFixed(4));
        const usableToGrossRatio = Number((NUF_m2 / BGF_m2).toFixed(4));
        const constructionAreaRatio = Number((KGF_m2 / BGF_m2).toFixed(4));
        const circulationToNetRatio = NRF_m2 > 0 ? Number((VF_m2 / NRF_m2).toFixed(4)) : 0;

        const targetMin = input.targetEfficiencyRatioMin ?? 0.72;
        const meetsTargetEfficiency = usableToGrossRatio >= targetMin;

        const standardCitations: Record<FloorAreaStandardProfile, string> = {
            TR_PAIY_2026_KONSOLIDE:
                'Planlı Alanlar İmar Yönetmeliği (RG: 03.07.2017/30113 + RG: 01.07.2026/33297 Değişikliği Konsolide, Md. 4 & Md. 22)',
            DE_DIN_277_2021_08:
                'DIN 277:2021-08 (Grundflächen und Rauminhalte im Hochbau — BGF = KGF + NRF, NRF = NUF + TF + VF)',
            INT_ISO_9836_2017:
                'ISO 9836:2017 (Performance standards in building — Definition and calculation of area and space indicators, Clauses 5.1.3–5.1.7)'
        };

        const calculationSteps: CalculationStep[] = [
            {
                stepNumber: 1,
                label: 'Nettoraumfläche (NRF) / İç Net Kat Alanı',
                formula: 'NRF = BGF - KGF',
                substitution: `${BGF_m2.toFixed(2)} - ${KGF_m2.toFixed(2)}`,
                value: NRF_m2,
                unit: 'm²'
            },
            {
                stepNumber: 2,
                label:
                    input.countryProfile === 'TR_PAIY_2026_KONSOLIDE'
                        ? 'Bağımsız Bölüm Net Alanı (PAİY Md. 4 - Açık Balkonlar Hariç Süpürülebilir Net Alan)'
                        : input.countryProfile === 'DE_DIN_277_2021_08'
                          ? 'Nutzungsfläche (NUF - DIN 277:2021-08 Ana Kullanım Alanı)'
                          : 'Net Usable Area (NUF / BOMA / ISO 9836)',
                formula: 'NUF = NRF - (TF + VF)',
                substitution: `${NRF_m2.toFixed(2)} - (${TF_m2.toFixed(2)} + ${VF_m2.toFixed(2)})`,
                value: NUF_m2,
                unit: 'm²'
            },
            {
                stepNumber: 3,
                label: 'Açık Balkon / Teras Alanı (PAİY Md. 4 uyarınca Net Alan Harici)',
                formula: 'A_balkon (Ayrı Kalem Olarak Raporlanır)',
                substitution: `${trBalconyAreaM2.toFixed(2)} m² (Net alana dahil edilmez)`,
                value: trBalconyAreaM2,
                unit: 'm²'
            },
            {
                stepNumber: 4,
                label: 'Toplam Brüt İnşaat Alanı (Tüm Katlar)',
                formula: 'BGF_toplam = BGF × n_kat',
                substitution: `${BGF_m2.toFixed(2)} × ${input.storeyCount}`,
                value: totalBGF_m2,
                unit: 'm²'
            },
            {
                stepNumber: 5,
                label: 'Kullanım Verimliliği Oranı (NUF / BGF)',
                formula: 'η_NUF = NUF / BGF',
                substitution: `${NUF_m2.toFixed(2)} / ${BGF_m2.toFixed(2)}`,
                value: Number((usableToGrossRatio * 100).toFixed(2)),
                unit: '%'
            },
            {
                stepNumber: 6,
                label: 'Taşıyıcı Kesit Oranı (KGF / BGF)',
                formula: 'η_KGF = KGF / BGF',
                substitution: `${KGF_m2.toFixed(2)} / ${BGF_m2.toFixed(2)}`,
                value: Number((constructionAreaRatio * 100).toFixed(2)),
                unit: '%'
            }
        ];

        const assumptions: string[] = [
            'Ölçüler bitmiş yapı elemanları üzerinden SI birimiyle (m²) ve sıfır poligon çakışması (overlapGuard) varsayımıyla alınmıştır.',
            'Normatif Ayrım Şerhi: DIN 277:2021-08 Nutzungsfläche (NUF) ile Türkiye PAİY Md. 4 Bağımsız Bölüm Net Alanı farklı normatif tanımlardır; eşanlamlı veya birbirinin yerine ikame kabul edilmez.',
            input.countryProfile === 'DE_DIN_277_2021_08'
                ? 'DIN 277:2021-08 uyarınca BGF = KGF + NRF ve NRF = NUF + TF + VF hiyerarşisi uygulanmıştır; NRF (Nettoraumfläche) eski NGF kısaltmasıyla karıştırılmaz.'
                : input.countryProfile === 'TR_PAIY_2026_KONSOLIDE'
                  ? 'TR Planlı Alanlar İmar Yönetmeliği (01.07.2026/33297 RG Konsolide) Md. 4 (Tanımlar — Bağımsız Bölüm Net Alanı): Açık balkonlar, açık çıkmalar ve zemin terasları bağımsız bölüm net alanına dahil edilmez; projesinde bağımsız bölüm net alanından ayrı bir kalem olarak gösterilir.'
                  : 'ISO 9836:2017 Clause 5.1 kapsamında dıştan dışa brüt alan (Gross Floor Area) ve duvar içi net alan (Intra-muros Area) ayrımı uygulanmıştır.'
        ];

        const invalidityConditions: string[] = [
            'Kat yüksekliği veya eğimli çatı altında serbest yüksekliği < 1.50 m olan hacimler (DIN 277 / TR çatı arası kuralları) standart tam kat katsayısıyla doğrudan toplanamaz.',
            'IFC veya 2B CAD poligonlarında kesişen (overlapping) mahaller mevcutsa sonuç geçersizdir (overlapGuard hatası üretir).',
            'Türkiye uygulamasında ilgili büyükşehir/ilçe belediyesi Uygulama İmar Planı Plan Notları özel bir net alan tanımı getiriyorsa yerel plan notu önceliklidir; bu hesap resmî ruhsat onayı yerine geçmez.'
        ];

        const warnings: string[] = [];
        if (!meetsTargetEfficiency) {
            warnings.push(
                `Usable efficiency ratio (${(usableToGrossRatio * 100).toFixed(1)}%) is below target threshold (${(targetMin * 100).toFixed(1)}%).`
            );
        }
        if (constructionAreaRatio > 0.25) {
            warnings.push(
                `Structural construction ratio KGF/BGF (${(constructionAreaRatio * 100).toFixed(1)}%) exceeds typical 25% threshold.`
            );
        }

        const result: GrossNetFloorAreaResult = {
            countryProfile: input.countryProfile,
            standardCitation: standardCitations[input.countryProfile],
            BGF_m2,
            KGF_m2,
            NRF_m2,
            NUF_m2,
            TF_m2,
            VF_m2,
            trNetUsableAreaM2,
            trBalconyAreaM2,
            totalBGF_m2,
            totalNRF_m2,
            totalNUF_m2,
            netToGrossRatio,
            usableToGrossRatio,
            constructionAreaRatio,
            circulationToNetRatio,
            overlapDetected: overlapCheck.overlapDetected,
            overlappingZonePairs: overlapCheck.pairs,
            meetsTargetEfficiency,
            calculationSteps,
            assumptions,
            invalidityConditions
        };

        const metadata: EngineMetadata = {
            calculationId: `NEW-001-${Date.now()}`,
            engineVersion: this.VERSION,
            moduleName: 'GrossNetFloorArea',
            timestamp: Date.now(),
            inputSnapshot: { ...input },
            methodologyType: 'normative',
            standardReference: standardCitations[input.countryProfile],
            methodologyCitation: 'DIN 277:2021-08 / ISO 9836:2017 / TR PAİY (RG 01.07.2026/33297)',
            assumptions,
            validationStatus: warnings.length > 0 ? 'warning' : 'success',
            warnings,
            calculationHash: computeDeterministicHash({ i: input, r: result })
        };

        return { result, metadata };
    }
}
