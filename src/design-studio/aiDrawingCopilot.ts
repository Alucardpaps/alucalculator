/**
 * 🧠 AI 2D TECHNICAL DRAWING & MANUFACTURING COPILOT (ISO 128 / ISO 7200)
 *
 * Deterministic normative engineering expert engine paired with browser-based AI Copilot.
 * Automatically analyzes 3D CAD parts or full assemblies to prescribe:
 * - Normative Material specification (ISO / DIN / EN)
 * - Heat Treatment & Core/Surface Hardness (HRC / HB)
 * - Surface Roughness & Machining Requirements (ISO 1302: Ra / Rz)
 * - General & Geometric Tolerances (ISO 2768-mK / ISO 286 / ISO 1101)
 * - Surface Protection & Anti-Corrosion Coating (Eloksal, Fosfatlama, Zn-Ni)
 * - Key Functional Dimensions & Fit Tolerances (H7, k5, P9, etc.)
 * - Standard Manufacturing Notes formatted for production sign-off.
 */

import type { DesignPart } from '@/design-studio/designStore';
import { getPartDimensionsAndMass } from '@/design-studio/technicalDrawingGenerator';
import { streamChat } from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';
import { resolvePartMaterial, defaultProcessSpec, type PartMaterialFamily } from '@/design-studio/partMaterial';

export interface AiDrawingDetailingResult {
  partName: string;
  isAssembly: boolean;
  materialName: string;
  heatTreatment: string;
  surfaceFinish: string;
  tolerance: string;
  surfaceTreatment: string;
  geometricTolerances: string[];
  manufacturingNotes: string[];
  criticalDimensions: Array<{
    label: string;
    value: string;
    feature: string;
    fit?: string;
  }>;
  engineeringRationale: string;
}

interface ComponentArchetype {
  type: 'shaft' | 'gear' | 'flange' | 'housing' | 'sheet_metal' | 'fastener' | 'bearing' | 'pulley' | 'assembly' | 'general';
  confidence: number;
}

function detectArchetype(target: DesignPart | DesignPart[]): ComponentArchetype {
  if (Array.isArray(target) && target.length > 1) {
    return { type: 'assembly', confidence: 1.0 };
  }

  const part = Array.isArray(target) ? target[0] : target;
  if (!part) return { type: 'general', confidence: 0.5 };

  const name = (part.name || '').toLowerCase();
  const kind = (part.kind || '').toLowerCase();
  const p = part.params || {};

  if (kind === 'sheet-metal' || p.sheetMetalSpec || name.includes('büküm') || name.includes('sheet') || name.includes('braket') || name.includes('bracket')) {
    return { type: 'sheet_metal', confidence: 0.95 };
  }

  if (kind === 'hex-bolt' || kind === 'nut' || kind === 'washer' || kind === 'pin' || name.includes('screw') || name.includes('bolt') || name.includes('civata') || name.includes('pul') || name.includes('somun')) {
    return { type: 'fastener', confidence: 0.95 };
  }

  if (kind === 'bearing-race' || name.includes('bearing') || name.includes('rulman')) {
    return { type: 'bearing', confidence: 0.95 };
  }

  if (kind === 'spur-gear' || kind === 'bevel-gear' || name.includes('gear') || name.includes('dişli') || name.includes('pinion') || name.includes('pinyon')) {
    return { type: 'gear', confidence: 0.95 };
  }

  if (kind === 'keyway-shaft' || kind === 'spline-shaft' || name.includes('shaft') || name.includes('mil') || name.includes('spindle')) {
    return { type: 'shaft', confidence: 0.95 };
  }

  if (kind === 'pulley' || name.includes('pulley') || name.includes('kasnak')) {
    return { type: 'pulley', confidence: 0.9 };
  }

  if (kind === 'flange' || name.includes('flange') || name.includes('flanş') || name.includes('kapak') || name.includes('cover')) {
    return { type: 'flange', confidence: 0.9 };
  }

  if (name.includes('housing') || name.includes('gövde') || name.includes('kasa') || name.includes('case')) {
    return { type: 'housing', confidence: 0.85 };
  }

  // Dimension aspect ratio heuristic:
  const { sortedDims } = getPartDimensionsAndMass(part);
  const maxDim = sortedDims[2] || 1;
  const midDim = sortedDims[1] || 1;
  const minDim = sortedDims[0] || 1;

  if (maxDim / midDim > 3.0 && Math.abs(midDim - minDim) / midDim < 0.25) {
    return { type: 'shaft', confidence: 0.75 };
  }

  if (minDim / maxDim < 0.15 && Math.abs(maxDim - midDim) / maxDim < 0.25) {
    return { type: 'flange', confidence: 0.7 };
  }

  return { type: 'general', confidence: 0.6 };
}

const ARCHETYPE_FAMILY: Record<ComponentArchetype['type'], PartMaterialFamily | null> = {
  shaft: 'steel', gear: 'steel', fastener: 'steel', bearing: 'steel',
  flange: 'aluminum', housing: 'aluminum', sheet_metal: 'aluminum', pulley: 'aluminum', general: 'aluminum',
  assembly: null,
};

/**
 * Deterministically generates normative engineering specs based on DIN / ISO / EN standards.
 * A grade stated by the designer (part name or materialId) always wins over the archetype default;
 * heat / surface treatment are then re-derived so they stay valid for that grade.
 */
export function generateDeterministicDrawingDetails(
  target: DesignPart | DesignPart[],
  lang: string = 'tr'
): AiDrawingDetailingResult {
  const base = archetypeDrawingDetails(target, lang);
  if (base.isAssembly) return base;

  const part = Array.isArray(target) ? target[0] : target;
  const resolved = resolvePartMaterial(part);
  if (resolved.source !== 'name' && resolved.source !== 'materialId') return base;

  const archetypeFamily = ARCHETYPE_FAMILY[detectArchetype(target).type];
  if (archetypeFamily === resolved.family) {
    return { ...base, materialName: resolved.designation };
  }

  const process = defaultProcessSpec(resolved, lang);
  const isTr = lang === 'tr';
  return {
    ...base,
    materialName: resolved.designation,
    heatTreatment: process.heatTreatment,
    surfaceTreatment: process.surfaceTreatment,
    engineeringRationale: isTr
      ? `Malzeme tasarımcının belirttiği ${resolved.designation} olarak korundu; ısıl işlem ve yüzey koruma bu malzemeye göre seçildi.`
      : `Designer-specified ${resolved.designation} kept; heat and surface treatment re-derived for that grade.`,
  };
}

function archetypeDrawingDetails(
  target: DesignPart | DesignPart[],
  lang: string = 'tr'
): AiDrawingDetailingResult {
  const isTr = lang === 'tr';
  const isAssembly = Array.isArray(target) && target.length > 1;
  const archetype = detectArchetype(target);
  const repPart = Array.isArray(target) ? target[0] : target;
  const dims = repPart ? getPartDimensionsAndMass(repPart) : { dimStr: '100x100x50 mm', sortedDims: [50, 100, 100], unitMassKg: 1 };

  const maxD = Math.round(dims.sortedDims[2] || 100);
  const midD = Math.round(dims.sortedDims[1] || 80);
  const minD = Math.round(dims.sortedDims[0] || 20);

  if (isAssembly) {
    const partCount = Array.isArray(target) ? target.length : 1;
    return {
      partName: isTr ? `Genel Montaj (${partCount} Parça)` : `General Assembly (${partCount} Parts)`,
      isAssembly: true,
      materialName: isTr ? 'Çeşitli İmalat Çelikleri & Alüminyum Alaşımları' : 'Mixed Structural Steels & Aluminum Alloys',
      heatTreatment: isTr ? 'Bileşen Teknik Resimlerine Bakınız' : 'Refer to Component Individual Drawings',
      surfaceFinish: isTr ? 'Genel Ra 3.2 µm / Sızdırmazlık Ra 1.6 µm' : 'General Ra 3.2 µm / Sealing Ra 1.6 µm',
      tolerance: 'ISO 2768-mK / DIN EN ISO 13920-B',
      surfaceTreatment: isTr ? 'Montaj Sonrası Korozyon Önleyici Yağlama & Toz Boya' : 'Post-Assembly Anti-Corrosion Oiling & Powder Coating',
      geometricTolerances: isTr
        ? ['◎ Eşmerkezlilik Ø0.03 mm (ISO 1101)', '⏥ Genel Montaj Düzlemselliği 0.05 mm']
        : ['◎ Concentricity Ø0.03 mm (ISO 1101)', '⏥ General Assembly Flatness 0.05 mm'],
      manufacturingNotes: isTr
        ? [
            '1. Tüm ölçüler aksi belirtilmedikçe milimetredir (mm).',
            '2. Montaj genel toleransları ISO 2768-mK standardına uygundur.',
            '3. Tüm bağlantı elemanları VDI 2230 standardına göre kalibreli tork anahtarı ile sıkılacaktır (Tablo 1 tork değerleri).',
            '4. Rulman ve yatak montajları indüksiyonlu ısıtıcı ile 100-110°C sıcaklıkta homojen genleşmeyle yapılacaktır.',
            '5. Flanş ve sızdırmazlık yüzeylerinde sıvı conta (Loctite 518 veya eşdeğeri) uygulanacaktır.',
            '6. Montaj sonrası serbest dönüş kontrolü ve 15 dk yüksüz test çalıştırması yapılacaktır.',
          ]
        : [
            '1. All dimensions are in millimeters (mm) unless otherwise specified.',
            '2. Assembly general tolerances conform to ISO 2768-mK.',
            '3. All fasteners shall be tightened to nominal torques per VDI 2230 with a calibrated torque wrench.',
            '4. Bearing fitments shall be performed using induction heater at 100-110°C.',
            '5. Flange mating faces shall receive anaerobic flange sealant (Loctite 518 or equivalent).',
            '6. Functional spin-test and 15-minute no-load operational check required after assembly.',
          ],
      criticalDimensions: [
        { label: isTr ? 'Toplam Montaj Genişliği' : 'Overall Assembly Width', value: `${maxD} mm`, feature: 'Overall W' },
        { label: isTr ? 'Toplam Montaj Yüksekliği' : 'Overall Assembly Height', value: `${midD} mm`, feature: 'Overall H' },
        { label: isTr ? 'Montaj Derinliği / Eksen Boyu' : 'Assembly Depth / Axis Length', value: `${minD} mm`, feature: 'Overall D' },
      ],
      engineeringRationale: isTr
        ? 'Komple montaj çizelgesi için ISO 7573 BOM tablosu ve ISO 2768-mK montaj toleransları tanımlandı.'
        : 'General assembly parameters configured with ISO 7573 BOM schedule and ISO 2768-mK tolerance class.',
    };
  }

  // Single Part Archetypes:
  switch (archetype.type) {
    case 'shaft': {
      const shaftD = Math.max(12, Math.round(midD));
      const shaftL = Math.max(50, Math.round(maxD));
      return {
        partName: repPart?.name || (isTr ? 'Tahrik Mili' : 'Drive Shaft'),
        isAssembly: false,
        materialName: '42CrMo4 + QT (1.7225 / AISI 4140)',
        heatTreatment: isTr
          ? 'Islah: 28-32 HRC (850-1000 MPa) | Rulman Yuvaları İndüksiyon: 54-58 HRC (Derinlik: 1.5-2.0 mm)'
          : 'Quenched & Tempered: 28-32 HRC | Bearing Seats Induction Hardened: 54-58 HRC (Depth: 1.5-2.0 mm)',
        surfaceFinish: isTr
          ? 'Genel Ra 3.2 µm / Rulman Yuvaları Ra 0.8 µm (Taşlanmış) / Keçe Yatağı Ra 0.4 µm'
          : 'General Ra 3.2 µm / Bearing Seats Ra 0.8 µm (Ground) / Seal Seat Ra 0.4 µm',
        tolerance: 'ISO 2768-mK / Eksenel ISO 286-2 (k5 / h6)',
        surfaceTreatment: isTr ? 'Mangan Fosfatlama + Koruyucu Yağ (DIN 50942)' : 'Manganese Phosphating + Protective Oil (DIN 50942)',
        geometricTolerances: isTr
          ? [`◎ Eşmerkezlilik Ø0.015 | A-B |`, `↗ Alın Salgısı 0.012 | A-B |`, `⌿ Paralellik 0.010 | A |`]
          : [`◎ Concentricity Ø0.015 | A-B |`, `↗ Circular Runout 0.012 | A-B |`, `⌿ Parallelism 0.010 | A |`],
        manufacturingNotes: isTr
          ? [
              '1. Tüm ölçüler aksi belirtilmedikçe milimetredir (mm).',
              '2. Genel toleranslar ISO 2768-mK standardına uygundur.',
              '3. İndüksiyon sertleştirme sonrası taşlama payı 0.25 mm bırakılacaktır.',
              '4. Kama kanalı DIN 6885/1 standardına göre P9 toleransında frezelenecektir.',
              '5. Merkezleme puntaları DIN 332-A standardına uygun açılacaktır.',
              '6. Tüm keskin köşelere R0.5 kavis verilecek, çapaklar temizlenecektir.',
            ]
          : [
              '1. All dimensions are in millimeters (mm) unless noted.',
              '2. General tolerances according to ISO 2768-mK.',
              '3. Allow 0.25 mm grinding stock before induction hardening.',
              '4. Keyway to DIN 6885/1, tolerance class P9.',
              '5. Center bores to DIN 332 Form A.',
              '6. Deburr and break all sharp edges R0.5 min.',
            ],
        criticalDimensions: [
          { label: isTr ? 'Mil Toplam Boyu' : 'Total Shaft Length', value: `${shaftL} mm`, feature: 'Length', fit: '±0.2' },
          { label: isTr ? 'Rulman Yatağı Çapı' : 'Bearing Seat Diameter', value: `Ø${shaftD} mm`, feature: 'Bearing Seat', fit: 'k5 (+0.011/+0.002)' },
          { label: isTr ? 'Kavrama / Çıkış Çapı' : 'Output Hub Diameter', value: `Ø${Math.max(10, Math.round(shaftD * 0.85))} mm`, feature: 'Hub Fit', fit: 'h6 (0/-0.016)' },
        ],
        engineeringRationale: isTr
          ? 'Tork iletimi ve yorulma dayanımı için 42CrMo4 ıslah çeliği; rulman yuvalarında aşınma önleyici indüksiyon sertleştirme seçildi.'
          : '42CrMo4 Q&T steel specified for torsional fatigue strength, paired with localized induction hardening on bearing seats.',
      };
    }

    case 'gear': {
      const gearOD = Math.max(25, Math.round(maxD));
      const gearFaceW = Math.max(15, Math.round(minD));
      const boreD = Math.max(12, Math.round(midD * 0.35));
      return {
        partName: repPart?.name || (isTr ? 'Alın Dişli Çark' : 'Spur Pinion Gear'),
        isAssembly: false,
        materialName: '16MnCr5 (1.7131 / AISI 5115) - Sementasyon Çeliği',
        heatTreatment: isTr
          ? 'Sementasyon & Meneviş: Diş Yüzeyi 58-62 HRC | Çekirdek 32-38 HRC | Sertleşme Derinliği CHD 0.8-1.0 mm'
          : 'Case Hardened & Tempered: Surface 58-62 HRC | Core 32-38 HRC | Effective Case Depth CHD 0.8-1.0 mm',
        surfaceFinish: isTr
          ? 'Diş Yanakları Ra 0.8 µm (Taşlanmış) / Göbek Deliği Ra 0.8 µm / Alınlar Ra 1.6 µm'
          : 'Tooth Flanks Ra 0.8 µm (Ground) / Bore Ra 0.8 µm / Face Ends Ra 1.6 µm',
        tolerance: 'DIN 3962 Kalite 6 / Göbek ISO 286 H7 / ISO 2768-mK',
        surfaceTreatment: isTr ? 'Siyah Oksit Karartma + Korozyon Önleyici Yağlama' : 'Black Oxide Coating + Anti-Corrosion Lubrication',
        geometricTolerances: isTr
          ? [`◎ Göbek Eşmerkezliliği Ø0.012 | A |`, `↗ Alın Salgısı 0.015 | A |`, `⌿ Diş Doğrultu Paralelliği 0.008 | A |`]
          : [`◎ Bore Concentricity Ø0.012 | A |`, `↗ Axial Face Runout 0.015 | A |`, `⌿ Tooth Trace Parallelism 0.008 | A |`],
        manufacturingNotes: isTr
          ? [
              '1. Tüm ölçüler aksi belirtilmedikçe milimetredir (mm).',
              '2. Diş geometrisi ISO 1328-1 ve DIN 3962 Kalite 6 standartlarına uygundur.',
              '3. Sementasyon derinliği (CHD) diş dibinde minimum 0.6 mm olacaktır.',
              '4. Isıl işlem sonrası diş yanakları ve göbek deliği taşlanacaktır.',
              '5. Kama kanalı DIN 6885/1 standardına göre açılacaktır.',
              '6. Manyetik parçacık testi (MPI - ISO 9934) ile mikrokırık kontrolü zorunludur.',
            ]
          : [
              '1. All dimensions are in millimeters (mm) unless noted.',
              '2. Gearing quality conforms to ISO 1328-1 / DIN 3962 Grade 6.',
              '3. Case depth at tooth root shall be min 0.6 mm.',
              '4. Tooth flanks and central bore to be ground post-heat-treatment.',
              '5. Keyway machined according to DIN 6885/1.',
              '6. Magnetic particle inspection (MPI) mandatory per ISO 9934.',
            ],
        criticalDimensions: [
          { label: isTr ? 'Diş Üstü Çapı (da)' : 'Tip Diameter (da)', value: `Ø${gearOD} mm`, feature: 'Outer Diameter', fit: 'h8 (0/-0.033)' },
          { label: isTr ? 'Göbek Delik Çapı (d)' : 'Bore Diameter (d)', value: `Ø${boreD} mm`, feature: 'Shaft Bore', fit: 'H7 (+0.018/0)' },
          { label: isTr ? 'Diş Genişliği (b)' : 'Face Width (b)', value: `${gearFaceW} mm`, feature: 'Face Width', fit: '±0.1' },
        ],
        engineeringRationale: isTr
          ? 'Yüksek temas gerilmesi ve aşınma direnci için 16MnCr5 sementasyon çeliği ile 58-62 HRC diş yanağı sertliği tanımlandı.'
          : '16MnCr5 case hardening steel with 58-62 HRC tooth surface specified for contact fatigue endurance (ISO 6336).',
      };
    }

    case 'flange': {
      const flangeOD = Math.max(50, Math.round(maxD));
      const flangeThk = Math.max(10, Math.round(minD));
      const pcd = Math.round(flangeOD * 0.75);
      return {
        partName: repPart?.name || (isTr ? 'Bağlantı Flanşı / Kapak' : 'Mounting Flange / Cover'),
        isAssembly: false,
        materialName: 'EN AW-6082-T6 (AlMgSi1 / 3.2315)',
        heatTreatment: isTr
          ? 'T6 Çözeltiye Alma 530°C + Yapay Yaşlandırma 175°C 8h (Sertlik: 95-110 HB)'
          : 'T6 Solution Annealed 530°C + Artificial Aging 175°C 8h (Hardness: 95-110 HB)',
        surfaceFinish: isTr
          ? 'Sızdırmazlık Yüzeyi Ra 1.6 µm / Genel İşlenmiş Ra 3.2 µm / Delikler Ra 6.3 µm'
          : 'Sealing Face Ra 1.6 µm / General Machined Ra 3.2 µm / Clearance Holes Ra 6.3 µm',
        tolerance: 'ISO 2768-mK / Merkezleme ISO 286 H8/f7',
        surfaceTreatment: isTr ? 'Eloksal (Anodize) 15-20 µm Naturel Mat (ISO 7599)' : 'Clear Anodized 15-20 µm Satin Matte (ISO 7599)',
        geometricTolerances: isTr
          ? [`⏥ Sızdırmazlık Alın Düzlemselliği 0.02 mm`, `↗ Flanş Alın Salgısı 0.025 | A |`, `⌖ Delik Konum Toleransı ⊕ Ø0.15 | A | B |`]
          : [`⏥ Sealing Face Flatness 0.02 mm`, `↗ Flange Face Runout 0.025 | A |`, `⌖ Hole Position Tolerance ⊕ Ø0.15 | A | B |`],
        manufacturingNotes: isTr
          ? [
              '1. Tüm ölçüler aksi belirtilmedikçe milimetredir (mm).',
              '2. Genel toleranslar ISO 2768-mK standardına uygundur.',
              '3. Sızdırmazlık O-ring kanalında talaş kaldırma izi kalmayacak, yüzey parlatılacaktır.',
              '4. Cıvata delikleri cıvata dairesi (PCD) üzerinde eşit aralıklarla delinecektir.',
              '5. Anodize öncesi asitli matlaştırma uygulanacaktır.',
              '6. Tüm kenarlar 0.5x45° pah kırılacaktır.',
            ]
          : [
              '1. All dimensions are in millimeters (mm) unless noted.',
              '2. General tolerances according to ISO 2768-mK.',
              '3. Sealing O-ring groove shall be free of radial chatter marks.',
              '4. Bolt clearance holes equally spaced on Pitch Circle Diameter (PCD).',
              '5. Pre-anodize chemical matte etching required.',
              '6. Chamfer all sharp corners 0.5x45°.',
            ],
        criticalDimensions: [
          { label: isTr ? 'Flanş Dış Çapı' : 'Flange Outer Diameter', value: `Ø${flangeOD} mm`, feature: 'Outer Rim', fit: '±0.2' },
          { label: isTr ? 'Flanş Kalınlığı' : 'Flange Thickness', value: `${flangeThk} mm`, feature: 'Thickness', fit: '±0.1' },
          { label: isTr ? 'Cıvata Eksen Dairesi (PCD)' : 'Bolt Pitch Circle (PCD)', value: `Ø${pcd} mm`, feature: 'Bolt Circle', fit: '±0.15' },
        ],
        engineeringRationale: isTr
          ? 'Hafiflik ve korozyon dayanımı için EN AW-6082-T6 alüminyum alaşımı ve sızdırmazlık için Ra 1.6 yüzey kalitesi öngörüldü.'
          : 'High strength structural aluminum EN AW-6082-T6 selected with Ra 1.6 sealing face for zero-leakage joint.',
      };
    }

    case 'housing': {
      return {
        partName: repPart?.name || (isTr ? 'Rulmanlı Yatak Gövdesi' : 'Bearing Housing Body'),
        isAssembly: false,
        materialName: 'EN AC-42100 (AlSi7Mg0.3 / 3.2371) veya Döküm GG-25',
        heatTreatment: isTr
          ? 'T6 Çözeltiye Alma 535°C + Yapay Yaşlandırma 160°C (Sertlik: 85-100 HB)'
          : 'T6 Solution Heat Treated & Aged (Hardness: 85-100 HB)',
        surfaceFinish: isTr
          ? 'Rulman Yuvaları Ra 0.8 µm (Raybalanmış/Taşlanmış) / Taban Yüzeyi Ra 1.6 µm / Döküm Ra 12.5 µm'
          : 'Bearing Bores Ra 0.8 µm (Reamed/Honed) / Base Mounting Ra 1.6 µm / Cast Surface Ra 12.5 µm',
        tolerance: 'ISO 2768-mK / Delikler ISO 286 H7',
        surfaceTreatment: isTr ? 'Elektrostatik Toz Boya RAL 7016 (Antrasit Gri) 60-80 µm' : 'Electrostatic Powder Coating RAL 7016 Anthracite 60-80 µm',
        geometricTolerances: isTr
          ? [`◎ Eksen Eşmerkezliliği Ø0.02 | A |`, `⏥ Taban Düzlemselliği 0.03 mm`, `⌿ Eksen - Taban Paralelliği 0.02 mm / 100 mm`]
          : [`◎ Bore Coaxiality Ø0.02 | A |`, `⏥ Base Flatness 0.03 mm`, `⌿ Bore-to-Base Parallelism 0.02 mm / 100 mm`],
        manufacturingNotes: isTr
          ? [
              '1. Tüm ölçüler aksi belirtilmedikçe milimetredir (mm).',
              '2. İşlenmemiş döküm yüzey toleransları ISO 8062-CT8 standardına uygundur.',
              '3. Rulman yatak yuvaları tek bağlamada işlenerek eşmerkezlilik sağlanacaktır.',
              '4. Döküm sonrası gerilim giderme tavı uygulanacaktır.',
              '5. Boya öncesi işlenmiş delikler ve montaj yüzeyleri maskelenecektir.',
              '6. Basınç sızdırmazlık testi (3 bar hava, 60 sn) uygulanacaktır.',
            ]
          : [
              '1. All dimensions are in millimeters (mm) unless noted.',
              '2. As-cast tolerances per ISO 8062-CT8.',
              '3. Bearing seats shall be machined in a single setup for coaxiality.',
              '4. Stress relief annealing required prior to precision machining.',
              '5. Mask all machined bores and mating faces before powder coating.',
              '6. Pressure leakage test (3 bar air, 60s) mandatory.',
            ],
        criticalDimensions: [
          { label: isTr ? 'Gövde Toplam Boyu' : 'Housing Total Length', value: `${maxD} mm`, feature: 'Length', fit: '±0.3' },
          { label: isTr ? 'Rulman Yuva Çapı' : 'Bearing Bore Diameter', value: `Ø${Math.round(midD * 0.5)} mm`, feature: 'Bearing Bore', fit: 'H7 (+0.025/0)' },
          { label: isTr ? 'Eksen Yüksekliği' : 'Centerline Height', value: `${Math.round(minD)} mm`, feature: 'Axis Center', fit: '±0.05' },
        ],
        engineeringRationale: isTr
          ? 'Titreşim sönümleme ve boyutsal kararlılık için döküm alüminyum alaşımı, rulman yatağında H7 alıştırma sınıfı belirlendi.'
          : 'Cast aluminum with T6 aging chosen for vibration damping and precision H7 bearing retention.',
      };
    }

    case 'sheet_metal': {
      return {
        partName: repPart?.name || (isTr ? 'Bükümlü Sac Şasi / Braket' : 'Sheet Metal Bracket / Chassis'),
        isAssembly: false,
        materialName: 'EN AW-5052 H32 (AlMg2.5 / 3.3523) - Sac Levha',
        heatTreatment: isTr ? 'Isıl İşlem Yok (H32 Gerinim Sertleştirmesi Uygulanmış)' : 'None (Pre-Hardened H32 Strain-Hardened)',
        surfaceFinish: isTr ? 'Ham Sac Yüzey / Kesim Çapakları Alınmış / Ra 3.2 µm' : 'Mill Finish / Deburred Edges / Ra 3.2 µm',
        tolerance: 'DIN 6935 (Büküm) / DIN ISO 2768-cL (Sac İmalat)',
        surfaceTreatment: isTr ? 'Kromatlama / Toz Boya Astarı (Alodine 1200) veya Eloksal' : 'Alodine 1200 Conversion Coating / Powder Primer',
        geometricTolerances: isTr
          ? [`⏥ Taban Düzlemselliği 0.4 mm / 300 mm`, `⌿ Büküm Açısı Toleransı ±0° 30'`]
          : [`⏥ Base Flatness 0.4 mm / 300 mm`, `⌿ Bend Angle Tolerance ±0° 30'`],
        manufacturingNotes: isTr
          ? [
              '1. Tüm ölçüler aksi belirtilmedikçe milimetredir (mm).',
              '2. Sac büküm parametreleri DIN 6935 ve K-Faktörü 0.40 baz alınarak açınım yapılmıştır.',
              '3. Lazer / punch kesim sonrası tüm keskin kenarlar çapak alma makinesinde kırılacaktır.',
              '4. Minimum iç büküm yarıçapı R = sac kalınlığı (t) olacaktır.',
              '5. Büküm hattına yakın deliklerde deformasyon olmamasına dikkat edilecektir.',
            ]
          : [
              '1. All dimensions are in millimeters (mm) unless noted.',
              '2. Flat blank developed per DIN 6935 using K-factor 0.40.',
              '3. Deburr and tumble all laser-cut edges prior to bending.',
              '4. Minimum inside bend radius R = sheet thickness (t).',
              '5. Ensure no hole elongation along the bend relief zones.',
            ],
        criticalDimensions: [
          { label: isTr ? 'Sac Kalınlığı (t)' : 'Sheet Thickness (t)', value: `${Math.max(1.5, Math.min(6, Math.round(minD * 10) / 10))} mm`, feature: 'Thickness', fit: '±0.05' },
          { label: isTr ? 'Bükülmüş Toplam Genişlik' : 'Overall Folded Width', value: `${maxD} mm`, feature: 'Width', fit: '±0.3' },
          { label: isTr ? 'Büküm Flanş Boyu' : 'Flange Height', value: `${midD} mm`, feature: 'Flange', fit: '±0.25' },
        ],
        engineeringRationale: isTr
          ? 'DIN 6935 standardına göre açınım hesabı yapılmış, mükemmel bükülebilirlik ve korozyon direnci için 5052-H32 seçilmiştir.'
          : '5052-H32 marine-grade aluminum alloy specified for superior bendability and crack resistance per DIN 6935.',
      };
    }

    default: {
      return {
        partName: repPart?.name || (isTr ? 'Hassas Makine Parçası' : 'Precision Mechanical Part'),
        isAssembly: false,
        materialName: 'EN AW-6061-T6 (AlMg1SiCu / 3.3211)',
        heatTreatment: isTr ? 'T6 Yapay Yaşlandırma (90-105 HB)' : 'T6 Artificial Aging (90-105 HB)',
        surfaceFinish: isTr ? 'Genel Yüzeyler: Ra 3.2 µm / İşlenmiş: Ra 1.6 µm' : 'General Surfaces: Ra 3.2 µm / Machined: Ra 1.6 µm',
        tolerance: 'ISO 2768-mK',
        surfaceTreatment: isTr ? 'Eloksal (Anodize) 15-20 µm Naturel Mat' : 'Clear Anodize 15-20 µm Satin Matte',
        geometricTolerances: isTr
          ? [`⏥ Düzlemsellik 0.03 mm`, `⌿ Paralellik 0.02 mm`]
          : [`⏥ Flatness 0.03 mm`, `⌿ Parallelism 0.02 mm`],
        manufacturingNotes: isTr
          ? [
              '1. Tüm ölçüler aksi belirtilmedikçe milimetredir (mm).',
              '2. Genel toleranslar ISO 2768-mK standardına uygundur.',
              '3. Keskin köşeler 0.5x45° pah kırılacak, delik ağızları havşalanacaktır.',
              '4. Talaşlı imalat sonrası kimyasal temizleme yapılacaktır.',
            ]
          : [
              '1. All dimensions are in millimeters (mm) unless noted.',
              '2. General tolerances according to ISO 2768-mK.',
              '3. Break all sharp edges 0.5x45°, deburr drilled holes.',
              '4. Ultrasonic solvent degreasing post-machining.',
            ],
        criticalDimensions: [
          { label: isTr ? 'Genel Genişlik' : 'Overall Width', value: `${maxD} mm`, feature: 'Width', fit: '±0.2' },
          { label: isTr ? 'Genel Yükseklik' : 'Overall Height', value: `${midD} mm`, feature: 'Height', fit: '±0.2' },
          { label: isTr ? 'Genel Derinlik / Kalınlık' : 'Overall Depth / Thickness', value: `${minD} mm`, feature: 'Thickness', fit: '±0.1' },
        ],
        engineeringRationale: isTr
          ? 'Havacılık ve genel makine imalatına uygun EN AW-6061-T6 ve ISO 2768-mK orta hassasiyet sınıfı tanımlandı.'
          : 'Standard aerospace/machinery alloy EN AW-6061-T6 configured with ISO 2768-mK tolerance standards.',
      };
    }
  }
}

/**
 * AI-assisted generator that enhances the deterministic spec using the active browser AI connection if available.
 */
export async function generateAiDrawingDetailsWithLLM(
  target: DesignPart | DesignPart[],
  lang: string = 'tr',
  onDelta?: (text: string) => void
): Promise<AiDrawingDetailingResult> {
  const base = generateDeterministicDrawingDetails(target, lang);
  const conn = getActiveConnection();

  if (!conn) {
    return base;
  }

  const prompt = `You are a Senior Mechanical QA & Technical Drawing Expert (ISO 128 / ISO 7200).
Analyze this CAD part/assembly:
- Name: "${base.partName}"
- Type: ${base.isAssembly ? 'Assembly' : 'Single Part'}
- Dimensions: ${base.criticalDimensions.map(d => `${d.label}: ${d.value}`).join(', ')}
- Baseline Material: ${base.materialName}
- Baseline Heat Treatment: ${base.heatTreatment}
- Baseline Surface Finish: ${base.surfaceFinish}
- Baseline Tolerance: ${base.tolerance}

Review and provide enhanced, production-ready manufacturing specifications in Turkish or English (match language: "${lang}").
Respond in JSON format with:
{
  "materialName": "...",
  "heatTreatment": "...",
  "surfaceFinish": "...",
  "tolerance": "...",
  "surfaceTreatment": "...",
  "manufacturingNotes": ["note 1", "note 2", "note 3", "note 4", "note 5"],
  "engineeringRationale": "one concise sentence explaining the metallurgical and manufacturing choices"
}`;

  try {
    let fullOutput = '';
    await streamChat({
      provider: conn.provider,
      model: conn.model,
      apiKey: conn.apiKey,
      baseUrl: conn.baseUrl,
      messages: [
        { role: 'system', content: 'You are an industrial mechanical design engineer. Always respond strictly in valid JSON format without markdown ticks.' },
        { role: 'user', content: prompt },
      ],
      onDelta: (chunk) => {
        fullOutput += chunk;
        if (onDelta) onDelta(chunk);
      },
    });

    const clean = fullOutput.replace(/```json/g, '').replace(/```/g, '').trim();
    const parsed = JSON.parse(clean);

    return {
      ...base,
      materialName: parsed.materialName || base.materialName,
      heatTreatment: parsed.heatTreatment || base.heatTreatment,
      surfaceFinish: parsed.surfaceFinish || base.surfaceFinish,
      tolerance: parsed.tolerance || base.tolerance,
      surfaceTreatment: parsed.surfaceTreatment || base.surfaceTreatment,
      manufacturingNotes: Array.isArray(parsed.manufacturingNotes) && parsed.manufacturingNotes.length > 0
        ? parsed.manufacturingNotes
        : base.manufacturingNotes,
      engineeringRationale: parsed.engineeringRationale || base.engineeringRationale,
    };
  } catch (err) {
    // Graceful fallback to deterministic expert system
    return base;
  }
}
