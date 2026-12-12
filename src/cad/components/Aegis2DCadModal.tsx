'use client';

/**
 * ⚡ ALUCAD OS — AEGIS 2D CAD DRAFTER MODAL
 *
 * Text → small structured brief (AI if connected, Turkish / English keyword parser
 * otherwise) → the user reviews / edits the brief → deterministic geometry (architectural
 * floor plan or parametric part). Sketch / photo / PDF → real line tracing (vector PDF
 * paths are read directly). The AI never emits coordinates; small local models only fill
 * the brief and, for images, read labels.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertTriangle, ArrowRight, CheckCircle2, FileText, GraduationCap, Image as ImageIcon, KeyRound,
  Loader2, ScanLine, Sparkles, Trash2, Upload, Wand2, X, ListChecks, Ruler, Bot, Building2, Camera, Box, Layers,
} from 'lucide-react';
import { AegisCadTrainingModal } from '@/design-studio/v2/AegisCadTrainingModal';
import {
  addGenerated2DCadToStore,
  extractDrawingBrief,
  generate2DCadWithAI,
  generate2DCadFromPrompt,
  generateDrawingFromBrief,
  pdfSegmentsToDrawing,
  readBuildingPhoto,
  readDrawingLabels,
  traceResultToDrawing,
  traceRgba,
  Ai2DGenerationError,
  reviseDrawing,
  reviseDrawingWithAI,
  sourceOfCanvas,
  type Generated2DCadDrawing,
} from '@/engines/cad/Aegis2DCadEngine';
import { drawingFromSource } from '@/engines/cad/Aegis2DLocalGenerators';
import { insertDrawing, sendSourceTo3D, useDesignProject } from '@/engines/cad/designProject';
import type { DesignSource } from '@/engines/cad/designRevision';
import { DesignProjectPanel, type PanelRevision } from '@/design-studio/v2/DesignProjectPanel';
import { PromptReadingPanel } from '@/design-studio/v2/PromptReadingPanel';
import {
  BUILDING_LIMITS, summarizeBrief, titleForBuilding, parsePartFields, mergeBuilding, parseBuildingFields,
  TYPOLOGIES, TYPOLOGY_LIMITS, TYPOLOGY_NAMES, STOREY_DEFAULT, PLAN_SHAPES, ANNEX_KINDS, defaultMassing,
  classifyRaster, routeImage, photoInputsFromReading, photoToBrief, PHOTO_LIMITS, ROOF_TYPES,
  type BuildingProgram, type Massing, type PlanShape, type AnnexKind, type Typology, type DrawingBrief, type FieldSource, type PartType,
  type PhotoInputs, type PhotoInputKey, type PhotoInputSource, type RasterClass, type RoofType,
} from '@/engines/cad/archPlan';
import { pdfVectorSegments, extractEmbeddedJpeg } from '@/engines/cad/trace/pdfVector';
import { readJpegOrientation, orientationSwapsAxes, isHeic, fitWithin, needsReencode, MAX_IMAGE_SIDE } from '@/engines/cad/trace/imagePrep';
import type { TraceResult } from '@/engines/cad/trace/lineTracer';
import type { TraceLabel, TraceScale } from '@/engines/cad/trace/traceToEntities';
import { entitiesToSvg } from '@/engines/cad/preview/entitiesToSvg';
import { PROVIDERS, readAttachmentFile, type AIFileAttachment } from '@/lib/ai/providers';
import { useAISettings, useAIReady } from '@/lib/ai/aiSettingsStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';
import { useCadStore } from '@/cad/store/cadStore';
import { ArchSitePanel } from './ArchSitePanel';
import { modalScrimClass, modalPanelClass, modalHeaderClass, modalIconTileClass, modalTitleClass, modalBadgeClass, modalSubtitleClass, iconButtonClass } from '@/components/ui/ModalShell';

interface Aegis2DCadModalProps {
  isOpen: boolean;
  onClose: () => void;
  onNotification?: (msg: string) => void;
  /** Prompt handed over by the AeGiS chat; generation starts automatically. */
  initialPrompt?: string;
  /** Changes on every new AeGiS hand-over (re-triggers auto-run). */
  autoRunKey?: number;
}

interface Cad2DPreset {
  labelTr: string;
  labelEn: string;
  icon: string;
  prompt: string;
  tag: string;
}

const CAD_2D_PRESETS: Cad2DPreset[] = [
  { labelTr: '3 Katlı Konut · 4 Daire/Kat', labelEn: '3-Storey Block · 4 Flats/Floor', icon: '🏢', tag: 'KAT PLANI', prompt: '3 katlı apartman, her katta 4 daire, her daire 120 m2, 2 balkon, 2 banyo, 2 tuvalet, 1 asansör, merdiven ve 2 yangın merdiveni' },
  { labelTr: 'DN50 PN16 Boru Flanşı (EN 1092-1)', labelEn: 'DN50 PN16 Pipe Flange (EN 1092-1)', icon: '⭕', tag: 'EN 1092-1', prompt: 'DN50 PN16 boru flanşı: dış çap 165mm, iç çap 60.3mm, 4 adet Ø18 cıvata deliği PCD 125mm, eksen çizgileri ve ISO 128 ölçülendirme' },
  { labelTr: 'L-Braket 80x80x10mm', labelEn: 'L-Bracket 80x80x10mm', icon: '📐', tag: 'ISO 273', prompt: 'L-braket 80x80mm, 10mm et kalınlığı, Ø9mm montaj delikleri ve ölçüler' },
  { labelTr: 'NEMA 23 Step Motor Plakası', labelEn: 'NEMA 23 Stepper Motor Plate', icon: '🤖', tag: 'NEMA ICS 16', prompt: 'NEMA 23 step motor montaj plakası 60x60mm, merkez delik Ø38.1mm, 4x Ø5.2mm delik, eksen çizgileri' },
  { labelTr: 'DIN 6885 Kamalı Mil Kesiti', labelEn: 'DIN 6885 Keyed Shaft Section', icon: '⚡', tag: 'DIN 6885', prompt: 'DIN 6885 kamalı mil 2B kesiti: mil çapı Ø40mm, kama kanalı genişliği 12mm, derinliği 5mm' },
  { labelTr: 'IPE 200 Kiriş Kesiti', labelEn: 'IPE 200 Beam Cross-Section', icon: '🏗️', tag: 'EN 10365', prompt: 'IPE 200 çelik profil kesiti' },
  {
    labelTr: 'Çelik Hangar (Hesaplı)',
    labelEn: 'Steel Hall (Calculated)',
    icon: '🏢',
    prompt: '12x30 m çelik hangar, saçak yüksekliği 5 m, kar yükü 1 kN/m²',
    tag: 'EN 1993-1-1',
  },
  {
    labelTr: 'Çelik Çatı, Duvar Üstü (Hesaplı)',
    labelEn: 'Steel Roof on Walls (Calculated)',
    icon: '🏠',
    prompt: 'çelik çatı 10x20 m betonarme kolon üstü, eğim %20',
    tag: 'EN 1991-1-3',
  },
  {
    labelTr: 'C Kollu Makine Gövdesi (Hesaplı)',
    labelEn: 'C-Arm Machine Body (Calculated)',
    icon: '🦾',
    prompt: 'kolonlu makine gövdesi, C kol radyal 5 kızak, 2 ton, yarıçap 500 mm',
    tag: 'ISO 3408-2',
  },
  {
    labelTr: 'Bantlı Konveyör (Hesaplı)',
    labelEn: 'Belt Conveyor (Calculated)',
    icon: '🏭',
    prompt: '12 m bantlı konveyör, 120 t/h kum, 10 derece eğim',
    tag: 'DIN 22101',
  },
  {
    labelTr: 'Hidrolik Pres (Hesaplı)',
    labelEn: 'Hydraulic Press (Calculated)',
    icon: '🗜️',
    prompt: '100 ton hidrolik pres, tabla 1000x600 mm, strok 400 mm, 250 bar',
    tag: 'ISO 3320',
  },
  {
    labelTr: 'Portal Vinç (Hesaplı)',
    labelEn: 'Gantry Crane (Calculated)',
    icon: '🏗️',
    prompt: '5 ton portal vinç, açıklık 8 m, kanca yüksekliği 5 m',
    tag: 'EN 13001-2',
  },
  {
    labelTr: 'Karıştırıcılı Tank (Hesaplı)',
    labelEn: 'Mixing Tank (Calculated)',
    icon: '🧪',
    prompt: '2000 litre karıştırıcılı tank, viskozite 500 cP, yoğunluk 1,1 t/m³',
    tag: 'DIN 28011',
  },
  {
    labelTr: 'Bükümlü Sac Şasi (Açınım Ölçülü)',
    labelEn: 'Bent Sheet Chassis (Blank Sizes)',
    icon: '🔩',
    prompt: '2500x1000 mm araç şasisi, 4 mm bükümlü sacdan U 100x50x4 profil, 5 travers, üstü 3 mm saç levha kaplı',
    tag: 'DIN 6935',
  },
  {
    labelTr: 'Kaynaklı Şasi (3 Görünüş + Kesim Listesi)',
    labelEn: 'Welded Chassis (3 Views + Cut List)',
    icon: '🧑‍🏭',
    prompt: '3000x900 mm merdiven tipi araç şasisi, 100x50x4 kutu profil, 5 travers, üç görünüş ve kesim listesi',
    tag: 'EN 10219',
  },
];

const BUILDING_FIELDS: Array<{ key: keyof typeof BUILDING_LIMITS; en: string; tr: string; step?: number; flats?: true }> = [
  { key: 'floors', en: 'Storeys', tr: 'Kat sayısı' },
  { key: 'basements', en: 'Basements', tr: 'Bodrum kat' },
  { key: 'unitsPerFloor', en: 'Flats / floor', tr: 'Daire / kat', flats: true },
  { key: 'unitAreaM2', en: 'Flat area m² (gross)', tr: 'Daire alanı m² (brüt)', step: 5, flats: true },
  { key: 'bedrooms', en: 'Bedrooms', tr: 'Yatak odası', flats: true },
  { key: 'bathrooms', en: 'Bathrooms', tr: 'Banyo', flats: true },
  { key: 'wcs', en: 'WCs', tr: 'WC', flats: true },
  { key: 'balconies', en: 'Balconies', tr: 'Balkon', flats: true },
  { key: 'lifts', en: 'Lifts', tr: 'Asansör' },
  { key: 'mainStairs', en: 'Main stairs', tr: 'Ana merdiven' },
  { key: 'fireStairs', en: 'Fire stairs', tr: 'Yangın merdiveni' },
  { key: 'storeyHeightM', en: 'Storey height m', tr: 'Kat yüksekliği m', step: 0.05 },
];

/** Programme fields of the non-residential typologies (dotted keys → TYPOLOGY_LIMITS). */
const TYPOLOGY_FIELDS: Record<Typology, Array<{ key: string; en: string; tr: string; step?: number }>> = {
  residential: [],
  mixed: [{ key: 'mixed.commercialFloors', en: 'Retail floors', tr: 'Ticari kat' }],
  school: [
    { key: 'school.classrooms', en: 'Classrooms', tr: 'Derslik' },
    { key: 'school.labs', en: 'Labs', tr: 'Laboratuvar' },
    { key: 'school.corridorWidthM', en: 'Corridor width m', tr: 'Koridor genişliği m', step: 0.1 },
    { key: 'school.classroomAreaM2', en: 'Classroom area m² (0 = standard)', tr: 'Derslik alanı m² (0 = standart)', step: 5 },
  ],
  hospital: [
    { key: 'hospital.clinics', en: 'Outpatient clinics', tr: 'Poliklinik' },
    { key: 'hospital.operatingTheatres', en: 'Operating theatres', tr: 'Ameliyathane' },
    { key: 'hospital.bedLifts', en: 'Bed lifts', tr: 'Yatak asansörü' },
  ],
  mall: [
    { key: 'mall.shops', en: 'Shops', tr: 'Mağaza' },
    { key: 'mall.escalators', en: 'Escalators', tr: 'Yürüyen merdiven' },
  ],
};

const SHAPE_LABELS: Record<PlanShape, { en: string; tr: string }> = {
  auto: { en: 'automatic (fits the programme)', tr: 'otomatik (programa göre)' },
  bar: { en: 'single bar', tr: 'tek blok (düz)' },
  L: { en: 'L-shaped', tr: 'L planlı' },
  U: { en: 'U-shaped', tr: 'U planlı' },
  O: { en: 'closed courtyard (O)', tr: 'kapalı avlulu (O)' },
  T: { en: 'T-shaped', tr: 'T planlı' },
};
const ANNEX_LABELS: Record<AnnexKind, { en: string; tr: string }> = {
  gym: { en: 'Sports hall', tr: 'Spor salonu' },
  cafeteria: { en: 'Cafeteria', tr: 'Yemekhane' },
  auditorium: { en: 'Auditorium', tr: 'Konferans salonu' },
};

const ROOF_LABELS: Record<RoofType, { en: string; tr: string }> = {
  flat: { en: 'flat (terrace)', tr: 'teras (düz)' },
  gable: { en: 'gable', tr: 'beşik' },
  hip: { en: 'hip', tr: 'kırma' },
  shed: { en: 'mono-pitch', tr: 'tek eğimli' },
};

/** Numeric fields of the building-photo form (PHOTO_LIMITS). */
const PHOTO_FIELDS: Array<{ key: keyof typeof PHOTO_LIMITS; en: string; tr: string; step?: number }> = [
  { key: 'floors', en: 'Storeys above ground', tr: 'Zemin üstü kat' },
  { key: 'basements', en: 'Basements', tr: 'Bodrum kat' },
  { key: 'facadeWidthM', en: 'Front facade width m', tr: 'Ön cephe genişliği m', step: 0.5 },
  { key: 'bays', en: 'Windows per floor (front)', tr: 'Katta pencere (ön cephe)' },
  { key: 'balconiesPerFloor', en: 'Balconies per floor (front)', tr: 'Katta balkon (ön cephe)' },
];

const PART_TYPES: PartType[] =['flange', 'bracket', 'nema', 'keyed_shaft', 'ibeam', 'plate', 'desk', 'other'];

const fieldClass = 'w-full px-2 py-1 rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] text-[var(--ink)] tabular-nums focus:outline-none focus-visible:[box-shadow:var(--focus-ring)] focus:border-[var(--cyan)]';
const chipClass = 'px-1.5 py-0.5 rounded-[var(--radius-s)] border text-[10px]';
const secondaryBtn = 'flex items-center gap-1.5 px-3 py-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-50';
const primaryBtn = 'flex items-center gap-2 px-4 py-2 rounded-[var(--radius-s)] bg-[var(--cyan)] text-[var(--accent-ink)] font-bold text-xs uppercase tracking-wider hover:opacity-90 focus-visible:[box-shadow:var(--focus-ring)] disabled:opacity-50';

// ─── browser decoding (DOM only here, the engines stay pure) ───────────────────

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

async function decodeRaster(blob: Blob, maxSide = 1800): Promise<{ rgba: Uint8ClampedArray; width: number; height: number; scaleFromSource: number }> {
  const bmp = await createImageBitmap(blob);
  const k = Math.min(1, maxSide / Math.max(bmp.width, bmp.height));
  const width = Math.max(1, Math.round(bmp.width * k)), height = Math.max(1, Math.round(bmp.height * k));
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  ctx.fillStyle = 'white'; // transparent PNGs trace as ink on paper
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(bmp, 0, 0, width, height);
  bmp.close?.();
  return { rgba: ctx.getImageData(0, 0, width, height).data, width, height, scaleFromSource: k };
}

/** Thrown for HEIC files the browser cannot decode (the UI shows a JPEG hint). */
class HeicUnsupportedError extends Error {}

/**
 * Camera photos → upright, ≤ 2048 px JPEG (EXIF orientation applied by the decoder, HEIC
 * converted where the browser can decode it). Small, upright PNG / JPEG / WebP pass unchanged.
 * Returns the attachment and a short "4032×3024 → 2048×1536" note when it was changed.
 */
async function prepareImageAttachment(att: AIFileAttachment): Promise<{ att: AIFileAttachment; note?: string }> {
  const bytes = base64ToBytes(att.base64);
  const heic = isHeic(att.mimeType, att.name, bytes);
  const orientation = /jpe?g/i.test(att.mimeType) ? readJpegOrientation(bytes) : 1;
  let bmp: ImageBitmap;
  try {
    bmp = await createImageBitmap(new Blob([bytes as BlobPart], { type: heic ? 'image/heic' : att.mimeType }), { imageOrientation: 'from-image' });
  } catch {
    if (heic) throw new HeicUnsupportedError(att.name);
    throw new Error(att.name);
  }
  // the decoder applies EXIF; a decoder that does not would leave a sideways bitmap: swap here
  const sideways = orientationSwapsAxes(orientation) && bmp.width > bmp.height;
  const srcW = bmp.width, srcH = bmp.height;
  if (!needsReencode({ mimeType: att.mimeType, orientation, width: srcW, height: srcH, bytes: bytes.length, heic })) { bmp.close?.(); return { att }; }
  const fit = fitWithin(srcW, srcH, MAX_IMAGE_SIDE);
  const canvas = document.createElement('canvas');
  canvas.width = sideways ? fit.height : fit.width;
  canvas.height = sideways ? fit.width : fit.height;
  const ctx = canvas.getContext('2d')!;
  ctx.fillStyle = 'white';
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  if (sideways) {
    // orientation 6 = rotate 90° clockwise, 8 = 90° counter-clockwise (5 / 7 also mirror; rare from cameras)
    ctx.translate(canvas.width / 2, canvas.height / 2);
    ctx.rotate(orientation === 8 || orientation === 7 ? -Math.PI / 2 : Math.PI / 2);
    ctx.drawImage(bmp, -fit.width / 2, -fit.height / 2, fit.width, fit.height);
  } else ctx.drawImage(bmp, 0, 0, fit.width, fit.height);
  bmp.close?.();
  const keepPng = att.mimeType === 'image/png' && !heic;
  const type = keepPng ? 'image/png' : 'image/jpeg';
  const blob: Blob = await new Promise((res, rej) => canvas.toBlob((b) => (b ? res(b) : rej(new Error(att.name))), type, 0.88));
  const out = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < out.length; i += 0x8000) bin += String.fromCharCode(...out.subarray(i, i + 0x8000));
  const base64 = btoa(bin);
  const name = heic ? att.name.replace(/\.(heic|heif)$/i, '.jpg') : att.name;
  const mb = (n: number) => (n / 1e6).toFixed(1);
  return {
    att: { ...att, name, mimeType: type, base64, dataUrl: `data:${type};base64,${base64}` },
    note: `${srcW}×${srcH} → ${canvas.width}×${canvas.height}${orientation !== 1 ? ' ↻' : ''} · ${mb(bytes.length)} → ${mb(out.length)} MB`,
  };
}

type ScaleMode = 'overallWidth' | 'twoPoints' | 'pdfFactor' | 'none';

export function Aegis2DCadModal({ isOpen, onClose, onNotification, initialPrompt, autoRunKey }: Aegis2DCadModalProps) {
  const { language } = useI18nStore();
  const lang: 'tr' | 'en' = language === 'tr' ? 'tr' : 'en';
  const aiSettings = useAISettings();
  const aiReady = useAIReady();
  const providerMeta = PROVIDERS[aiSettings.provider];
  const activeModel = aiSettings.models[aiSettings.provider] || providerMeta?.defaultModel || '';

  const [prompt, setPrompt] = useState('');
  const [attachments, setAttachments] = useState<AIFileAttachment[]>([]);
  const [busy, setBusy] = useState<null | 'brief' | 'draw' | 'trace' | 'freeform' | 'photo'>(null);
  const [streamingText, setStreamingText] = useState('');
  const [brief, setBrief] = useState<DrawingBrief | null>(null);
  const [briefInfo, setBriefInfo] = useState<{ aiUsed: boolean; aiError?: string; providerLabel?: string; fromPhoto?: boolean } | null>(null);
  const [lastGenerated, setLastGenerated] = useState<Generated2DCadDrawing | null>(null);
  const [sending3D, setSending3D] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [showTrainingModal, setShowTrainingModal] = useState(false);
  // tracing
  const [scaleMode, setScaleMode] = useState<ScaleMode>('overallWidth');
  const [overallWidthM, setOverallWidthM] = useState('');
  const [knownMm, setKnownMm] = useState('');
  const [pdfFactor, setPdfFactor] = useState('100');
  const [picks, setPicks] = useState<Array<{ x: number; y: number }>>([]);
  const [useVisionLabels, setUseVisionLabels] = useState(true);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const cameraInputRef = useRef<HTMLInputElement>(null);
  const [prepNotes, setPrepNotes] = useState<Record<string, string>>({});
  const abortRef = useRef<AbortController | null>(null);
  const currentEntCount = useCadStore((s) => s.entities.length);
  const project = useDesignProject();
  const [canvasSource, setCanvasSource] = useState<DesignSource | null>(null);
  const isSynthesizing = busy !== null;

  const imageAtt = attachments.find((a) => a.mimeType.startsWith('image/'));
  const pdfAtt = attachments.find((a) => a.mimeType.includes('pdf'));
  // building photo (exterior) → project instead of tracing
  const [raster, setRaster] = useState<RasterClass | null>(null);
  const [routeOverride, setRouteOverride] = useState<'trace' | 'photo' | null>(null);
  const [visionKind, setVisionKind] = useState<{ kind: 'exterior' | 'plan' | 'sketch' | 'other'; kindConfidence: number } | null>(null);
  const [photoForm, setPhotoForm] = useState<{ inputs: PhotoInputs; sources: Record<PhotoInputKey, PhotoInputSource>; confidence: Partial<Record<PhotoInputKey, number>> }>(() => photoInputsFromReading());
  const [photoInfo, setPhotoInfo] = useState<{ aiUsed: boolean; error?: string; notes?: string } | null>(null);
  const imageRoute: 'trace' | 'photo' | null = !imageAtt ? null : routeOverride ?? (raster || visionKind ? routeImage(raster ?? undefined, visionKind ?? undefined) : null);
  const photoAtt = imageRoute === 'photo' ? imageAtt : undefined;
  const traceAtt = photoAtt ? pdfAtt : imageAtt ?? pdfAtt;

  // classify a new image offline (pixel statistics) — drawings are traced, photos become a project form
  const imageKey = imageAtt ? `${imageAtt.name}:${imageAtt.base64.length}` : '';
  useEffect(() => {
    setRaster(null);
    setRouteOverride(null);
    setVisionKind(null);
    setPhotoInfo(null);
    setPhotoForm(photoInputsFromReading());
    if (!imageAtt) return;
    let cancelled = false;
    decodeRaster(new Blob([base64ToBytes(imageAtt.base64) as BlobPart], { type: imageAtt.mimeType }), 320)
      .then((img) => { if (!cancelled) setRaster(classifyRaster(img.rgba, img.width, img.height)); })
      .catch(() => { if (!cancelled) setRaster({ kind: 'drawing', confidence: 0.5, features: { paper: 0, ink: 0, colourful: 0, midtone: 0 } }); });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageKey]);

  const previewSvg = useMemo(
    () => (lastGenerated && lastGenerated.entities.length ? entitiesToSvg(lastGenerated.entities, { width: 860, height: 420 }) : ''),
    [lastGenerated],
  );

  // AeGiS chat hand-over: fill the prompt, extract the brief and draw once per request.
  const autoRunRef = useRef<((p: string) => void) | null>(null);
  useEffect(() => {
    if (!isOpen || !initialPrompt) return;
    setPrompt(initialPrompt);
    const id = window.setTimeout(() => autoRunRef.current?.(initialPrompt), 0);
    return () => window.clearTimeout(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, autoRunKey]);

  if (!isOpen) return null;

  const T = (en: string, tr: string) => t12(language, en, tr);

  const handleFileUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setErrorMessage(null);
    const added: AIFileAttachment[] = [];
    const notes: Record<string, string> = {};
    for (let i = 0; i < files.length; i++) {
      try {
        let att = await readAttachmentFile(files[i]);
        if (att.mimeType.startsWith('image/') || isHeic(att.mimeType, att.name)) {
          if (isHeic(att.mimeType, att.name) && !att.mimeType.startsWith('image/')) att = { ...att, mimeType: 'image/heic' };
          const prep = await prepareImageAttachment(att);
          att = prep.att;
          if (prep.note) notes[att.name] = prep.note;
        }
        added.push(att);
      } catch (err: any) {
        if (err instanceof HeicUnsupportedError) {
          setErrorMessage(t12f(language,
            '{name}: this browser cannot open HEIC photos. On the iPhone choose Settings → Camera → Formats → "Most Compatible" (JPEG), or share / export the photo as JPEG, and attach it again.',
            '{name}: bu tarayıcı HEIC fotoğrafı açamıyor. iPhone’da Ayarlar → Kamera → Formatlar → “En Uyumlu” (JPEG) seçin ya da fotoğrafı JPEG olarak paylaşıp / dışa aktarıp yeniden ekleyin.', { name: err.message }));
        } else setErrorMessage(t12f(language, 'File read error: {message}', 'Dosya okuma hatası: {message}', { message: err?.message || files[i].name }));
      }
    }
    setPrepNotes((p) => ({ ...p, ...notes }));
    setAttachments((prev) => [...prev, ...added]);
    setPicks([]);
  };

  const notify = (d: Generated2DCadDrawing) =>
    onNotification?.(t12f(language, '✨ {n} 2D CAD entities generated!', '✨ {n} adet 2B CAD varlığı üretildi!', { n: d.entities.length }));

  const runWith = async <R,>(kind: NonNullable<typeof busy>, fn: (signal: AbortSignal) => Promise<R>): Promise<R | undefined> => {
    setBusy(kind);
    setErrorMessage(null);
    setStreamingText('');
    const ac = new AbortController();
    abortRef.current = ac;
    try {
      return await fn(ac.signal);
    } catch (err: any) {
      if (err instanceof Ai2DGenerationError) setErrorMessage([err.message].join('\n'));
      else if (err?.name !== 'AbortError') setErrorMessage(err?.message || T('Error during 2D CAD generation.', '2B CAD üretimi sırasında bir hata oluştu.'));
      return undefined;
    } finally {
      setBusy(null);
      abortRef.current = null;
    }
  };

  /** Step 1: text → brief. */
  const analyze = async (text: string, forceLocal = false): Promise<DrawingBrief | undefined> => {
    if (!text.trim()) {
      setErrorMessage(T('Please describe the drawing or attach a sketch / PDF.', 'Lütfen çizimi tarif edin veya bir eskiz / PDF ekleyin.'));
      return undefined;
    }
    setLastGenerated(null);
    const res = await runWith('brief', (signal) => extractDrawingBrief(text, { useAI: aiReady && !forceLocal, signal, onDelta: (d) => setStreamingText((p) => (p + d).slice(-400)) }));
    if (!res) return undefined;
    setBrief(res.brief);
    setBriefInfo({ aiUsed: res.aiUsed, aiError: res.aiError, providerLabel: res.providerLabel });
    return res.brief;
  };

  /** Step 2: brief → geometry. */
  const draw = (b: DrawingBrief | null = brief) => {
    if (!b) return;
    setBusy('draw');
    // let the spinner paint before the (fast, synchronous) generator runs
    window.setTimeout(() => {
      try {
        const d = generateDrawingFromBrief(b, { lang });
        setLastGenerated(d);
        notify(d);
      } catch (err: any) {
        setErrorMessage(err?.message || String(err));
      } finally {
        setBusy(null);
      }
    }, 0);
  };

  const freeformAI = async () => {
    const d = await runWith('freeform', (signal) => generate2DCadWithAI(prompt, attachments, signal, (delta) => setStreamingText((p) => (p + delta).slice(-400))));
    if (d) {
      setLastGenerated(d);
      notify(d);
    }
  };

  /** Image / PDF → traced CAD. */
  const trace = async () => {
    const att = traceAtt;
    if (!att) return;
    setLastGenerated(null);
    const d = await runWith('trace', async (signal) => {
      const name = `${T('Traced', 'İzlenen')}: ${att.name}`;
      let blob: Blob;
      if (att.mimeType.includes('pdf')) {
        const bytes = base64ToBytes(att.base64);
        const vec = await pdfVectorSegments(bytes).catch(() => null);
        if (vec && vec.segments.length >= 20) {
          const scale = scaleMode === 'overallWidth' && Number(overallWidthM) > 0
            ? { mode: 'overallWidth' as const, mm: Number(overallWidthM) * 1000 }
            : { mode: 'factor' as const, factor: Number(pdfFactor) || 1 };
          return pdfSegmentsToDrawing(vec, scale, name);
        }
        const jpeg = extractEmbeddedJpeg(bytes);
        if (!jpeg) throw new Error(T('This PDF has neither vector paths nor an embedded scan to trace. Export the page as PNG and attach it.', 'Bu PDF’te izlenecek ne vektör yol ne de gömülü tarama var. Sayfayı PNG olarak dışa aktarıp ekleyin.'));
        blob = new Blob([jpeg as BlobPart], { type: 'image/jpeg' });
      } else {
        blob = new Blob([base64ToBytes(att.base64) as BlobPart], { type: att.mimeType });
      }
      const img = await decodeRaster(blob);
      await new Promise((r) => setTimeout(r, 0));
      const tr: TraceResult = traceRgba(img.rgba, img.width, img.height);
      let labels: TraceLabel[] = [];
      let aiWidthMm: number | undefined;
      if (aiReady && useVisionLabels && att.mimeType.startsWith('image/')) {
        const v = await readDrawingLabels(att, signal);
        labels = v.labels;
        aiWidthMm = v.overallWidthMm;
      }
      let scale: TraceScale = { mode: 'none' };
      if (scaleMode === 'overallWidth' && Number(overallWidthM) > 0) scale = { mode: 'overallWidth', mm: Number(overallWidthM) * 1000 };
      else if (scaleMode === 'twoPoints' && picks.length === 2 && Number(knownMm) > 0) {
        const k = img.scaleFromSource;
        scale = { mode: 'twoPoints', p1: { x: picks[0].x * k, y: picks[0].y * k }, p2: { x: picks[1].x * k, y: picks[1].y * k }, mm: Number(knownMm) };
      } else if (aiWidthMm) scale = { mode: 'overallWidth', mm: aiWidthMm };
      const drawing = traceResultToDrawing(tr, { scale, labels, name });
      if (scale.mode === 'overallWidth' && aiWidthMm && !(Number(overallWidthM) > 0)) {
        drawing.assumptions = [...(drawing.assumptions ?? []), { tr: `Ölçek, AI’nin okuduğu toplam genişlikten (${(aiWidthMm / 1000).toFixed(2)} m) alındı.`, en: `Scale from the overall width read by the AI (${(aiWidthMm / 1000).toFixed(2)} m).` }];
      }
      return drawing;
    });
    if (d) {
      setLastGenerated(d);
      notify(d);
    }
  };

  /** Exterior photo → vision reading (typed JSON) → prefilled form. */
  const readPhoto = async () => {
    if (!photoAtt) return;
    const res = await runWith('photo', (signal) => readBuildingPhoto(photoAtt, signal));
    if (!res) return;
    if (res.error || !res.reading) { setPhotoInfo({ aiUsed: false, error: res.error ?? 'no answer' }); return; }
    const r = res.reading;
    setVisionKind({ kind: r.kind, kindConfidence: r.kindConfidence });
    if (r.kind !== 'exterior' && r.kindConfidence >= 0.6 && r.kind !== 'other') {
      setPhotoInfo({ aiUsed: true, notes: T('The vision model sees a drawing, not a building photo — switched to tracing.', 'Görsel model bunu bina fotoğrafı değil çizim olarak gördü — izlemeye geçildi.') });
      return;
    }
    setPhotoForm(photoInputsFromReading(r));
    setPhotoInfo({ aiUsed: true, notes: r.notes });
  };

  const setPhotoInput = <K extends PhotoInputKey>(key: K, value: PhotoInputs[K]) =>
    setPhotoForm((f) => ({ ...f, inputs: { ...f.inputs, [key]: value }, sources: { ...f.sources, [key]: 'user' } }));
  const setPhotoNumber = (key: keyof typeof PHOTO_LIMITS, raw: string) => {
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    const [lo, hi] = PHOTO_LIMITS[key];
    setPhotoInput(key, Math.min(hi, Math.max(lo, key === 'facadeWidthM' ? n : Math.round(n))));
  };

  /** Photo form → brief (sources 'photo' / assumed) → full sheet set. */
  const projectFromPhoto = () => {
    setLastGenerated(null);
    setErrorMessage(null);
    const b = photoToBrief(photoForm.inputs, photoForm.sources, lang);
    setBrief(b);
    setBriefInfo({ fromPhoto: true, aiUsed: !!photoInfo?.aiUsed, providerLabel: photoInfo?.aiUsed ? `${providerMeta?.name} · ${activeModel}` : undefined });
    draw(b);
  };

  const handleMain = async () => {
    if (photoAtt && !prompt.trim()) return projectFromPhoto();
    if (traceAtt && !prompt.trim()) return trace();
    if (!attachments.length && drawDirect(prompt)) return;
    const b = await analyze(prompt);
    if (b && !traceAtt) {
      // brief shown for review; drawing waits for the user's "Draw"
    }
  };

  autoRunRef.current = (p: string) => {
    if (drawDirect(p)) return;
    // Puter needs a sign-in popup, which browsers only allow from a click → parse locally.
    void analyze(p, aiSettings.provider === 'puter').then((b) => b && draw(b));
  };

  const handleInsertToCanvas = () => {
    if (!lastGenerated) return;
    const { replaced } = insertDrawing(lastGenerated);
    // Keep the project id, so that the next revision replaces this version
    setLastGenerated({ ...lastGenerated, source: lastGenerated.source && (useDesignProject.getState().source ?? undefined) });
    onNotification?.(
      replaced
        ? t12(language, `✓ The revised drawing replaced the previous one (${lastGenerated.entities.length} entities).`, `✓ Revize çizim eskisinin yerine kondu (${lastGenerated.entities.length} varlık).`)
        : t12f(language, '✓ {n} entities inserted into canvas and zoomed to fit.', '✓ {n} varlık çizim alanına aktarıldı ve ekrana sığdırıldı.', { n: lastGenerated.entities.length })
    );
    onClose();
  };

  /** One click: the set goes to the 2D canvas and the same building model to the 3D studio. */
  const handleSendTo3D = async () => {
    if (!lastGenerated?.building || sending3D) return;
    setSending3D(true);
    setErrorMessage(null);
    try {
      addGenerated2DCadToStore(lastGenerated);
      const { sendProgramTo3D } = await import('@/design-studio/archImport');
      const r = await sendProgramTo3D(lastGenerated.building, { tr: lang === 'tr', title: lastGenerated.name });
      onNotification?.(t12f(language, '✓ Building sent to 3D: {n} solids on {f} levels.', '✓ Bina 3D’ye aktarıldı: {f} seviyede {n} katı.', { n: r.parts, f: r.floors }));
      onClose();
    } catch (err: any) {
      setErrorMessage(err?.message || String(err));
    } finally {
      setSending3D(false);
    }
  };

  // ── design project: revisions, the canvas drawing, 3D model behind a drawing ──
  const handleRevise = (text: string): PanelRevision => {
    if (!lastGenerated?.source) return { applied: false, changes: [] };
    const r = reviseDrawing(lastGenerated.source, text);
    if (r.drawing) setLastGenerated(r.drawing);
    return { applied: Boolean(r.drawing), changes: r.changes, note: r.note };
  };

  const handleReviseWithAI = async (text: string) => {
    const src = lastGenerated?.source ?? canvasSource;
    if (src) setLastGenerated(await reviseDrawingWithAI(src, text));
  };

  const projectOnCanvas = Boolean(project.source && project.entityIds.length);

  const handleOpenProject = () => {
    const drawing = project.source && drawingFromSource(project.source);
    if (drawing) {
      setLastGenerated(drawing);
      return;
    }
    handleOpenCanvas();
  };

  /** A drawing that did not come from this window, e.g. an imported DXF. */
  const handleOpenCanvas = () => {
    const entities = useCadStore.getState().entities;
    const src = sourceOfCanvas(entities);
    if (!src) {
      setErrorMessage(t12(language, 'The drawing is too large for an AI revision (more than 400 entities).', 'Çizim AI revizesi için çok büyük (400 varlıktan fazla).'));
      return;
    }
    // The revised drawing takes the place of what is on the canvas
    const id = `canvas-${Date.now().toString(36)}`;
    const source = { ...src, id };
    useDesignProject.setState({ name: t12(language, 'Canvas drawing', 'Ekrandaki çizim'), source, entityIds: entities.map((e) => e.id), partIds: [], beadIds: [], anchor: null });
    setLastGenerated(null);
    setCanvasSource(source);
  };

  /** Machines, chassis and library parts have a 3D model behind the drawing. */
  const handleOpenIn3D = () => {
    const src = lastGenerated?.source;
    if (!src || !sendSourceTo3D(src)) {
      setErrorMessage(t12(language, 'This drawing has no 3D model behind it.', 'Bu çizimin arkasında 3B model yok.'));
      return;
    }
    window.location.href = '/design-studio/';
  };
  const has3D = Boolean(!lastGenerated?.building && lastGenerated?.source && lastGenerated.source.type !== 'ai');

  /** Calculated machines, chassis and library parts are drawn at once, without the brief step. */
  const drawDirect = (text: string): boolean => {
    // Same routing as the local generator: buildings and drafted part types keep the brief step
    const d = generate2DCadFromPrompt(text, lang);
    if (d.unrecognized || !d.source || d.source.type === 'ai') return false;
    setBrief(null);
    setErrorMessage(null);
    setLastGenerated(d);
    notify(d);
    return true;
  };

  // ── brief editing ──────────────────────────────────────────────────────────
  const setBuildingField = (key: keyof BuildingProgram, raw: string) => {
    if (!brief?.building) return;
    const [lo, hi] = (BUILDING_LIMITS as Record<string, [number, number]>)[key] ?? [0, 1e9];
    const n = Number(raw);
    if (!Number.isFinite(n)) return;
    const v = Math.min(hi, Math.max(lo, key === 'unitAreaM2' || key === 'storeyHeightM' ? n : Math.round(n)));
    const building = { ...brief.building, [key]: v };
    // floors typed by the user are kept: the wing composer no longer adds storeys
    if (key === 'floors') building.massing = { ...(building.massing ?? defaultMassing()), floorsFixed: true };
    setBrief({ ...brief, building, title: titleForBuilding(building, lang), sources: { ...brief.sources, [key]: 'text' } });
  };
  const setMassing = (patch: Partial<Massing>, src: string) => {
    if (!brief?.building) return;
    const building = { ...brief.building, massing: { ...(brief.building.massing ?? defaultMassing()), ...patch } };
    setBrief({ ...brief, building, title: titleForBuilding(building, lang), sources: { ...brief.sources, [src]: 'text' } });
  };
  const setTypology = (typology: Typology) => {
    if (!brief?.building) return;
    const b = brief.building;
    const building = { ...b, typology, storeyHeightM: brief.sources.storeyHeightM === 'text' ? b.storeyHeightM : STOREY_DEFAULT[typology],
      fireStairs: brief.sources.fireStairs === 'text' ? b.fireStairs : typology === 'residential' || typology === 'mixed' ? b.fireStairs : Math.max(2, b.fireStairs),
      sprinklers: brief.sources.sprinklers === 'text' ? b.sprinklers : typology === 'hospital' || typology === 'mall' };
    setBrief({ ...brief, building, title: titleForBuilding(building, lang), sources: { ...brief.sources, typology: 'text' } });
  };
  const setTypologyField = (key: string, raw: string | boolean) => {
    if (!brief?.building) return;
    const [group, field] = key.split('.') as ['school' | 'hospital' | 'mall' | 'mixed', string];
    let v: number | boolean = raw as boolean;
    if (typeof raw === 'string') {
      const n = Number(raw);
      if (!Number.isFinite(n)) return;
      const [lo, hi] = TYPOLOGY_LIMITS[key] ?? [0, 1e9];
      v = Math.min(hi, Math.max(lo, key.endsWith('M') ? n : Math.round(n)));
    }
    const building = { ...brief.building, [group]: { ...brief.building[group], [field]: v } };
    setBrief({ ...brief, building, title: titleForBuilding(building, lang), sources: { ...brief.sources, [key]: 'text' } });
  };
  const switchKind = (kind: 'building' | 'part') => {
    if (!brief || brief.kind === kind) return;
    if (kind === 'building') {
      const { program, sources } = mergeBuilding(parseBuildingFields(prompt));
      setBrief({ kind, title: titleForBuilding(program, lang), building: program, sources });
    } else {
      const part = parsePartFields(prompt);
      setBrief({ kind, title: part.designation || part.type, part, sources: {} });
    }
  };
  const sourceChip = (s: FieldSource | undefined) => {
    if (s === 'text') return <span className={`${chipClass} border-[var(--line)] text-[var(--muted)]`}>{T('text', 'metin')}</span>;
    if (s === 'ai') return <span className={`${chipClass} border-[var(--accent-line)] text-[var(--cyan)]`}>AI</span>;
    if (s === 'photo') return <span className={`${chipClass} border-[var(--std)] text-[var(--std)]`} title={T('Assumed from the photo — check it', 'Fotoğraftan varsayıldı — kontrol edin')}>{T('from photo', 'fotoğraftan')}</span>;
    return <span className={`${chipClass} border-[var(--warn)] text-[var(--warn)]`}>{T('assumed', 'varsayım')}</span>;
  };

  const photoChip = (k: PhotoInputKey) => {
    const s = photoForm.sources[k];
    const chip = sourceChip(s === 'photo' ? 'photo' : s === 'user' ? 'text' : 'default');
    const c = photoForm.confidence[k];
    return s === 'photo' && c !== undefined ? <span className="flex items-center gap-1">{chip}<span className="text-[9px] text-[var(--muted)] tabular-nums">{Math.round(c * 100)}%</span></span> : chip;
  };

  const pickOnImage =(e: React.MouseEvent<HTMLImageElement>) => {
    if (scaleMode !== 'twoPoints') return;
    const img = e.currentTarget;
    const r = img.getBoundingClientRect();
    const x = ((e.clientX - r.left) / r.width) * img.naturalWidth;
    const y = ((e.clientY - r.top) / r.height) * img.naturalHeight;
    setPicks((p) => (p.length >= 2 ? [{ x, y }] : [...p, { x, y }]));
  };

  const busyLabel =
    busy === 'brief' ? T('Reading the request…', 'İstek okunuyor…')
      : busy === 'draw' ? T('Generating geometry…', 'Geometri üretiliyor…')
        : busy === 'trace' ? T('Tracing the image…', 'Görüntü izleniyor…')
          : busy === 'photo' ? T('Reading the building photo…', 'Bina fotoğrafı okunuyor…')
          : T('AI free-form drawing…', 'AI serbest çizim…');

  return (
    <>
      <div className={`${modalScrimClass} animate-in fade-in select-none`}>
        <div className={`${modalPanelClass} w-full max-w-4xl max-h-[92vh] font-mono text-xs`}>
          {/* Header */}
          <div className={modalHeaderClass}>
            <div className="flex items-center gap-2.5">
              <div className={modalIconTileClass}><Wand2 size={16} /></div>
              <div>
                <h2 className={modalTitleClass}>
                  <span>AluCAD · AeGiS AI 2D Drafter</span>
                  <span className={modalBadgeClass}>ISO 128 / ISO 7519</span>
                </h2>
                <p className={modalSubtitleClass}>
                  {T('Floor plans, part drawings and traced sketches as editable 2D CAD', 'Kat planı, parça resmi ve izlenen eskizler — düzenlenebilir 2B CAD olarak')}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              <button type="button" onClick={() => setShowTrainingModal(true)} className={secondaryBtn} title={T('AI CAD Training Knowledge & Prompt', 'AI CAD Eğitim Veri Seti & Kılavuzu')}>
                <GraduationCap size={13} />
                <span className="hidden sm:inline">{T('Training', 'Eğitim & Veri')}</span>
              </button>
              <button type="button" onClick={onClose} className={iconButtonClass} aria-label={T('Close', 'Kapat')}><X size={16} /></button>
            </div>
          </div>

          {/* AI status */}
          <div className="px-4 py-2 border-b border-[var(--line)] bg-[var(--bg-1)] flex items-center justify-between text-[11px] shrink-0">
            <div className="flex items-center gap-2">
              <span className="text-[var(--muted)]">{T('Active Engine:', 'Aktif Motor:')}</span>
              {aiReady ? (
                <div className="flex items-center gap-1.5 text-[var(--ok)] font-bold">
                  <CheckCircle2 size={13} />
                  <span>{providerMeta?.name || 'AI'}</span>
                  <span className="font-normal text-[var(--alu-dim)]">({activeModel}) · {T('reads the brief only', 'yalnızca brief okur')}</span>
                </div>
              ) : (
                <div className="flex items-center gap-1.5 text-[var(--warn)]">
                  <AlertTriangle size={13} />
                  <span>{T('Local rule-based parser (no AI connected)', 'Yerel kural tabanlı ayrıştırıcı (AI bağlı değil)')}</span>
                </div>
              )}
            </div>
            <Link href="/ai-connect" target="_blank" className="flex items-center gap-1 text-[var(--cyan)] hover:underline text-[10px]">
              <KeyRound size={11} />
              <span>{T('Configure AI API', 'API Ayarları / Model Seç')}</span>
            </Link>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4">
            {/* Presets */}
            <div>
              <div className="text-[10px] uppercase font-bold text-[var(--muted)] mb-1.5 flex items-center gap-1">
                <Sparkles size={11} className="text-[var(--warn)]" />
                <span>{T('Quick 2D Drafting Presets', 'Hızlı 2B Çizim Şablonları')}</span>
              </div>
              <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                {CAD_2D_PRESETS.map((preset, idx) => (
                  <button key={idx} type="button" onClick={() => { setPrompt(preset.prompt); setBrief(null); setLastGenerated(null); }}
                    className="p-2 text-left rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] hover:border-[var(--accent-line)] hover:bg-[var(--accent-soft)] focus-visible:[box-shadow:var(--focus-ring)] transition-colors group">
                    <div className="flex items-center justify-between mb-1">
                      <span className="text-sm">{preset.icon}</span>
                      <span className="text-[9px] px-1 rounded-[var(--radius-s)] bg-[var(--bg-3)] text-[var(--muted)]">{preset.tag}</span>
                    </div>
                    <div className="text-[11px] font-bold text-[var(--ink)] group-hover:text-[var(--cyan)] line-clamp-1">{t12(language, preset.labelEn, preset.labelTr)}</div>
                  </button>
                ))}
              </div>
            </div>

            {/* Prompt */}
            <div>
              <div className="flex items-center justify-between mb-1">
                <label htmlFor="aegis2d-prompt" className="text-[10px] uppercase font-bold text-[var(--muted)]">{T('Drawing Prompt / Part Specification', 'Çizim İstemi / Parça Tanımı')}</label>
                <span className="text-[10px] text-[var(--muted)] tabular-nums">{prompt.length} {T('chars', 'karakter')}</span>
              </div>
              <textarea id="aegis2d-prompt" value={prompt} onChange={(e) => setPrompt(e.target.value)} rows={3}
                placeholder={T('e.g. 3-storey block, 4 flats per floor, 120 m² each, 2 baths, 1 lift, 2 fire stairs — or: DN80 PN16 flange', 'Örn: 3 katlı, her katta 4 daire, 120 m², 2 banyo, 1 asansör, 2 yangın merdiveni — veya: DN80 PN16 flanş')}
                className="w-full p-2.5 rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] text-[var(--ink)] focus:outline-none focus:border-[var(--cyan)] placeholder:text-[var(--muted)]" />
              <div className="mt-1.5"><PromptReadingPanel prompt={prompt} aiReady={aiReady} onReplace={setPrompt} /></div>
            </div>

            {/* Attachments */}
            <div>
              <div className="flex items-center justify-between mb-1.5">
                <span className="text-[10px] uppercase font-bold text-[var(--muted)] flex items-center gap-1.5">
                  <Upload size={12} className="text-[var(--cyan)]" />
                  <span>{T('Attach Sketch Image or 2D Drawing PDF', 'Eskiz Görseli veya 2B Teknik Resim PDF Ekleyin')}</span>
                </span>
                <span className="text-[10px] text-[var(--muted)]">{attachments.length} {T('files attached', 'dosya yüklendi')}</span>
              </div>
              <div className="flex gap-2 items-stretch">
              <button type="button" onClick={() => fileInputRef.current?.click()}
                className="flex-1 min-w-0 border-2 border-dashed border-[var(--line)] hover:border-[var(--accent-line)] rounded-[var(--radius-s)] p-3 text-center bg-[var(--bg-0)] focus-visible:[box-shadow:var(--focus-ring)] transition-colors">
                <input ref={fileInputRef} type="file" multiple accept="image/png,image/jpeg,image/webp,image/heic,image/heif,.heic,.heif,application/pdf" onChange={(e) => { void handleFileUpload(e.target.files); e.target.value = ''; }} className="hidden" />
                <div className="flex flex-col items-center gap-1 text-[var(--muted)]">
                  <div className="flex items-center gap-2 text-[var(--cyan)]"><ImageIcon size={16} /><FileText size={16} /></div>
                  <span className="text-[11px] text-[var(--alu)]">{T('Drop a sketch photo (PNG, JPG) or a 2D drawing PDF, or click to browse', 'Eskiz fotoğrafı (PNG, JPG) veya 2B teknik resim PDF sürükleyin ya da tıklayın')}</span>
                  <span className="text-[9px]">{T('Lines, walls, arcs and holes are traced from the pixels; vector PDFs are read directly; AI only reads labels', 'Çizgiler, duvarlar, yaylar ve delikler piksellerden izlenir; vektör PDF doğrudan okunur; AI yalnızca etiketleri okur')}</span>
                </div>
              </button>
              {/* phone camera: opens the rear camera on mobile, a file picker on desktop */}
              <button type="button" onClick={() => cameraInputRef.current?.click()} data-testid="aegis-camera"
                className="shrink-0 w-24 flex flex-col items-center justify-center gap-1 border-2 border-dashed border-[var(--line)] hover:border-[var(--accent-line)] rounded-[var(--radius-s)] p-2 bg-[var(--bg-0)] text-[var(--cyan)] focus-visible:[box-shadow:var(--focus-ring)] transition-colors">
                <Camera size={18} />
                <span className="text-[10.5px] text-[var(--alu)] text-center leading-tight">{T('Take a photo', 'Fotoğraf çek')}</span>
                <input ref={cameraInputRef} type="file" accept="image/*" capture="environment" onChange={(e) => { void handleFileUpload(e.target.files); e.target.value = ''; }} className="hidden" />
              </button>
              </div>
              {attachments.length > 0 && (
                <div className="mt-2 flex flex-wrap gap-2">
                  {attachments.map((att, idx) => (
                    <div key={idx} className="flex items-center gap-1.5 px-2 py-1 rounded-[var(--radius-s)] bg-[var(--bg-2)] border border-[var(--line)] text-[11px]">
                      {att.mimeType.includes('pdf') ? <FileText size={12} className="text-[var(--bad)]" /> : <ImageIcon size={12} className="text-[var(--cyan)]" />}
                      <span className="text-[var(--alu)] max-w-[150px] truncate">{att.name}</span>
                      {prepNotes[att.name] && <span className="text-[9.5px] text-[var(--muted)] tabular-nums" title={T('Turned upright and reduced for tracing / the vision model', 'İzleme / görsel model için düzeltildi ve küçültüldü')}>{prepNotes[att.name]}</span>}
                      <button type="button" onClick={() => { setAttachments((prev) => prev.filter((_, i) => i !== idx)); setPicks([]); }} className="text-[var(--muted)] hover:text-[var(--bad)] ml-1" aria-label={T('Remove', 'Kaldır')}><Trash2 size={11} /></button>
                    </div>
                  ))}
                </div>
              )}
            </div>

            {!isSynthesizing && (currentEntCount > 0 || project.source) && !lastGenerated && !canvasSource && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2 text-[11px] text-[var(--ink)]">
                <span>
                  {project.source
                    ? <>{t12(language, 'Current project:', 'Üzerinde çalışılan proje:')} <b>{project.name}</b></>
                    : t12(language, `${currentEntCount} entities on the canvas`, `Çizim alanında ${currentEntCount} varlık var`)}
                </span>
                <span className="flex flex-wrap gap-2">
                  {project.source && (
                    <button type="button" onClick={handleOpenProject} className="rounded-[var(--radius-s)] border border-[var(--cyan)]/50 px-2.5 py-1 font-bold hover:bg-[var(--cyan)]/15">
                      {t12(language, 'Open to Revise', 'Revize İçin Aç')}
                    </button>
                  )}
                  {currentEntCount > 0 && !projectOnCanvas && (
                    <button type="button" onClick={handleOpenCanvas} className="rounded-[var(--radius-s)] border border-[var(--line)] px-2.5 py-1 font-bold hover:border-[var(--cyan)]/50">
                      {t12(language, 'Revise the Canvas Drawing', 'Ekrandaki Çizimi Revize Et')}
                    </button>
                  )}
                </span>
              </div>
            )}

            {canvasSource && !lastGenerated && (
              <DesignProjectPanel source={canvasSource} aiReady={aiReady} onRevise={handleRevise} onReviseWithAI={handleReviseWithAI} />
            )}

            {/* Building photo → project */}
            {imageAtt && !imageRoute && (
              <div className="p-3 rounded-[var(--radius-s)] bg-[var(--bg-2)] border border-[var(--line)] text-[11px] text-[var(--muted)] flex items-center gap-2"><Loader2 size={12} className="animate-spin" />{T('Checking the image…', 'Görsel inceleniyor…')}</div>
            )}
            {photoAtt && (
              <div className="p-3 rounded-[var(--radius-s)] bg-[var(--bg-2)] border border-[var(--line)] space-y-2" data-testid="aegis-photo">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] font-bold text-[var(--ink)]"><Building2 size={13} className="text-[var(--cyan)]" />{T('Building photo → project', 'Bina fotoğrafı → proje')}</div>
                  <button type="button" onClick={() => setRouteOverride('trace')} className="text-[10.5px] text-[var(--muted)] underline hover:text-[var(--ink)]">{T('It is a drawing — trace it instead', 'Bu bir çizim — izle')}</button>
                </div>
                <p className="text-[10.5px] text-[var(--alu)]">
                  {T('A photo of a building’s outside is not traced. Its storeys, roof, facade width and windows are read (or entered below), and a full project is generated from them: plans, roof, sections, elevations and schedules. The interior is assumed from the building type.',
                    'Binanın dışından çekilmiş bir fotoğraf izlenmez. Kat sayısı, çatı, cephe genişliği ve pencereler okunur (veya aşağıya girilir) ve bunlardan tam proje üretilir: planlar, çatı, kesitler, görünüşler ve tablolar. İç bölümler yapı türüne göre varsayılır.')}
                </p>
                <div className="flex flex-wrap gap-3 items-start">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={imageAtt!.dataUrl} alt={imageAtt!.name} className="max-h-40 max-w-[220px] rounded-[var(--radius-s)] border border-[var(--line)]" />
                  <div className="flex-1 min-w-[240px] space-y-2">
                    <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                      <label className="space-y-1">
                        <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{T('Building type', 'Yapı türü')}{photoChip('typology')}</span>
                        <select className={fieldClass} value={photoForm.inputs.typology} onChange={(e) => setPhotoInput('typology', e.target.value as Typology)} data-testid="aegis-photo-typology">
                          {TYPOLOGIES.map((t) => <option key={t} value={t}>{lang === 'tr' ? TYPOLOGY_NAMES[t].tr : TYPOLOGY_NAMES[t].en}</option>)}
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{T('Roof', 'Çatı')}{photoChip('roof')}</span>
                        <select className={fieldClass} value={photoForm.inputs.roof} onChange={(e) => setPhotoInput('roof', e.target.value as RoofType)} data-testid="aegis-photo-roof">
                          {ROOF_TYPES.map((r) => <option key={r} value={r}>{t12(language, ROOF_LABELS[r].en, ROOF_LABELS[r].tr)}</option>)}
                        </select>
                      </label>
                      {PHOTO_FIELDS.map((f) => (
                        <label key={f.key} className="space-y-1">
                          <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{t12(language, f.en, f.tr)}{photoChip(f.key)}</span>
                          <input type="number" step={f.step ?? 1} min={PHOTO_LIMITS[f.key][0]} max={PHOTO_LIMITS[f.key][1]} className={fieldClass}
                            value={photoForm.inputs[f.key]} onChange={(e) => setPhotoNumber(f.key, e.target.value)} data-testid={`aegis-photo-${f.key}`} />
                        </label>
                      ))}
                      <label className="flex items-center gap-2 text-[10.5px] text-[var(--alu)] self-end pb-1.5">
                        <input type="checkbox" checked={photoForm.inputs.groundCommercial} onChange={(e) => setPhotoInput('groundCommercial', e.target.checked)} />{T('Shops on the ground floor', 'Zemin katta dükkân')}{photoChip('groundCommercial')}
                      </label>
                    </div>
                    {photoInfo?.notes && <p className="text-[10.5px] text-[var(--alu)]">{photoInfo.notes}</p>}
                    {photoInfo?.error && <p className="text-[10.5px] text-[var(--warn)]">{t12f(language, 'Vision answer not usable ({e}) — enter the values above.', 'Görsel model cevabı kullanılamadı ({e}) — değerleri yukarıya girin.', { e: photoInfo.error.slice(0, 120) })}</p>}
                    <p className="text-[10px] text-[var(--muted)]">
                      {photoInfo?.aiUsed ? T('Values marked “from photo” were read by the vision model — check them.', '“fotoğraftan” işaretli değerleri görsel model okudu — kontrol edin.')
                        : aiReady ? T('Not read yet: the fields hold defaults. Read the photo with AI or type the values.', 'Henüz okunmadı: alanlarda varsayılanlar var. Fotoğrafı AI ile okutun veya değerleri yazın.')
                          : T('No AI connected: type what you see (count the rows of windows for storeys). With a vision model connected the form fills itself.', 'AI bağlı değil: gördüğünüzü yazın (kat sayısı için pencere sıralarını sayın). Görsel model bağlıysa form kendiliğinden dolar.')}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      {aiReady && (
                        <button type="button" onClick={readPhoto} disabled={busy !== null} className={secondaryBtn} data-testid="aegis-photo-read">
                          <Bot size={13} />{T('Read the photo with AI', 'Fotoğrafı AI ile oku')}
                        </button>
                      )}
                      <button type="button" onClick={projectFromPhoto} disabled={busy !== null} className={secondaryBtn} data-testid="aegis-photo-project">
                        <Building2 size={13} />{T('Generate the project', 'Projeyi üret')}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            )}

            {/* Trace panel */}
            {traceAtt && (
              <div className="p-3 rounded-[var(--radius-s)] bg-[var(--bg-2)] border border-[var(--line)] space-y-2">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[11px] font-bold text-[var(--ink)]"><ScanLine size={13} className="text-[var(--cyan)]" />{T('Trace to CAD', 'CAD’e izle')}</div>
                  {imageAtt && traceAtt === imageAtt && (
                    <button type="button" onClick={() => setRouteOverride('photo')} className="text-[10.5px] text-[var(--muted)] underline hover:text-[var(--ink)]">{T('It is a photo of a building — make its project', 'Bu bir bina fotoğrafı — projesini çıkar')}</button>
                  )}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-[var(--alu)]">
                  <span className="flex items-center gap-1"><Ruler size={12} />{T('Scale:', 'Ölçek:')}</span>
                  {(['overallWidth', 'twoPoints', ...(pdfAtt && !imageAtt ? ['pdfFactor'] : []), 'none'] as ScaleMode[]).map((m) => (
                    <label key={m} className="flex items-center gap-1 cursor-pointer">
                      <input type="radio" name="aegis-scale" checked={scaleMode === m} onChange={() => setScaleMode(m)} />
                      {m === 'overallWidth' ? T('overall width', 'toplam genişlik') : m === 'twoPoints' ? T('two picked points', 'iki nokta seç') : m === 'pdfFactor' ? T('sheet scale 1:N', 'pafta ölçeği 1:N') : T('none (1 px = 1 mm)', 'yok (1 px = 1 mm)')}
                    </label>
                  ))}
                </div>
                {scaleMode === 'overallWidth' && (
                  <label className="flex items-center gap-2 text-[11px] text-[var(--alu)]">
                    {T('Overall width of the drawing (m)', 'Çizimin toplam genişliği (m)')}
                    <input className={`${fieldClass} w-24`} inputMode="decimal" value={overallWidthM} onChange={(e) => setOverallWidthM(e.target.value)} placeholder="27.8" />
                  </label>
                )}
                {scaleMode === 'pdfFactor' && (
                  <label className="flex items-center gap-2 text-[11px] text-[var(--alu)]">1:
                    <input className={`${fieldClass} w-24`} inputMode="decimal" value={pdfFactor} onChange={(e) => setPdfFactor(e.target.value)} />
                  </label>
                )}
                {scaleMode === 'twoPoints' && (
                  <div className="space-y-1">
                    <p className="text-[10px] text-[var(--muted)]">{T('Click two points of a known dimension on the image, then enter its real length.', 'Görselde ölçüsü bilinen iki noktaya tıklayın, sonra gerçek uzunluğu girin.')} ({picks.length}/2)</p>
                    <label className="flex items-center gap-2 text-[11px] text-[var(--alu)]">
                      {T('Real length (mm)', 'Gerçek uzunluk (mm)')}
                      <input className={`${fieldClass} w-28`} inputMode="decimal" value={knownMm} onChange={(e) => setKnownMm(e.target.value)} placeholder="5000" />
                    </label>
                  </div>
                )}
                {imageAtt && (
                  <div className="relative inline-block max-w-full">
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={imageAtt.dataUrl} alt={imageAtt.name} onClick={pickOnImage}
                      className={`max-h-56 max-w-full rounded-[var(--radius-s)] border border-[var(--line)] ${scaleMode === 'twoPoints' ? 'cursor-crosshair' : ''}`} />
                    {picks.length > 0 && (
                      <PickOverlay picks={picks} />
                    )}
                  </div>
                )}
                {aiReady && imageAtt && (
                  <label className="flex items-center gap-2 text-[11px] text-[var(--alu)] cursor-pointer">
                    <input type="checkbox" checked={useVisionLabels} onChange={(e) => setUseVisionLabels(e.target.checked)} />
                    <Bot size={12} />{T('Let the vision model read room labels and the overall dimension', 'Görsel model oda etiketlerini ve toplam ölçüyü okusun')}
                  </label>
                )}
                <button type="button" onClick={trace} disabled={busy !== null} className={secondaryBtn}>
                  <ScanLine size={13} />{T('Trace image / PDF', 'Görseli / PDF’i izle')}
                </button>
              </div>
            )}

            {/* Error */}
            {errorMessage && (
              <div className="p-2.5 rounded-[var(--radius-s)] bg-[var(--bad-soft)] border border-[var(--bad)] text-[var(--bad)] flex items-start gap-2">
                <AlertTriangle size={14} className="shrink-0 mt-0.5" />
                <span className="text-[11px] whitespace-pre-line break-words">{errorMessage}</span>
              </div>
            )}

            {/* Progress */}
            {busy && (
              <div className="p-3 rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--accent-line)] space-y-2">
                <div className="flex items-center justify-between text-[var(--cyan)]">
                  <div className="flex items-center gap-2"><Loader2 size={13} className="animate-spin" /><span className="font-bold text-[11px]">{busyLabel}</span></div>
                  {busy !== 'draw' && <button type="button" onClick={() => abortRef.current?.abort()} className="text-[10px] text-[var(--bad)] hover:underline">{T('Cancel', 'İptal Et')}</button>}
                </div>
                {streamingText && <pre className="text-[10px] text-[var(--muted)] max-h-20 overflow-y-auto whitespace-pre-wrap p-2 rounded-[var(--radius-s)] bg-[var(--bg-3)]">{streamingText.slice(-300)}</pre>}
              </div>
            )}

            {/* Brief review / edit */}
            {brief && (
              <div className="p-3 rounded-[var(--radius-s)] bg-[var(--bg-2)] border border-[var(--accent-line)] space-y-3" data-testid="aegis-brief">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2 text-[var(--ink)] font-bold text-[12px]"><ListChecks size={14} className="text-[var(--cyan)]" />{T('Drawing brief — check and edit, then draw', 'Çizim özeti — kontrol edin, düzenleyin, sonra çizin')}</div>
                    <p className="mt-1 text-[11px] text-[var(--alu)] tabular-nums" data-testid="aegis-brief-summary">{summarizeBrief(brief, lang)}</p>
                    <p className="mt-0.5 text-[10px] text-[var(--muted)]">
                      {briefInfo?.fromPhoto
                        ? T('Built from the building photo: values marked “from photo” were read from it, “assumed” ones are defaults — check them, then draw again.', 'Bina fotoğrafından kuruldu: “fotoğraftan” işaretliler fotoğraftan okundu, “varsayım” olanlar varsayılan — kontrol edip yeniden çizin.')
                        : briefInfo?.aiUsed
                        ? t12f(language, 'Read by {p}; numbers written in the text always win.', '{p} okudu; metinde yazan sayılar her zaman önceliklidir.', { p: briefInfo.providerLabel ?? 'AI' })
                        : briefInfo?.aiError
                          ? t12f(language, 'AI answer not usable ({e}) — local parser used.', 'AI cevabı kullanılamadı ({e}) — yerel ayrıştırıcı kullanıldı.', { e: briefInfo.aiError.slice(0, 120) })
                          : T('Read by the local Turkish / English parser (no AI).', 'Yerel Türkçe / İngilizce ayrıştırıcı okudu (AI yok).')}
                    </p>
                  </div>
                  <select aria-label={T('Drawing type', 'Çizim türü')} value={brief.kind} onChange={(e) => switchKind(e.target.value as 'building' | 'part')} className={`${fieldClass} w-auto`}>
                    <option value="building">{T('Floor plan', 'Kat planı')}</option>
                    <option value="part">{T('Part drawing', 'Parça resmi')}</option>
                  </select>
                </div>

                {brief.kind === 'building' && brief.building && (
                  <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                    <label className="space-y-1 col-span-2">
                      <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{T('Building type', 'Yapı türü')}{sourceChip(brief.sources.typology)}</span>
                      <select className={fieldClass} value={brief.building.typology} onChange={(e) => setTypology(e.target.value as Typology)} data-testid="aegis-typology">
                        {TYPOLOGIES.map((t) => <option key={t} value={t}>{lang === 'tr' ? TYPOLOGY_NAMES[t].tr : TYPOLOGY_NAMES[t].en}</option>)}
                      </select>
                    </label>
                    {TYPOLOGY_FIELDS[brief.building.typology].map((f) => {
                      const [group, field] = f.key.split('.') as ['school' | 'hospital' | 'mall' | 'mixed', string];
                      return (
                        <label key={f.key} className="space-y-1">
                          <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{t12(language, f.en, f.tr)}{sourceChip(brief.sources[f.key])}</span>
                          <input type="number" step={f.step ?? 1} min={TYPOLOGY_LIMITS[f.key][0]} max={TYPOLOGY_LIMITS[f.key][1]} className={fieldClass}
                            value={(brief.building![group] as unknown as Record<string, number>)[field]} onChange={(e) => setTypologyField(f.key, e.target.value)} />
                        </label>
                      );
                    })}
                    {brief.building.typology !== 'residential' && brief.building.typology !== 'mixed' && (() => {
                      const ms = brief.building!.massing ?? defaultMassing();
                      return (
                        <>
                          <label className="space-y-1">
                            <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{T('Plan shape', 'Plan şekli')}{sourceChip(brief.sources['massing.shape'])}</span>
                            <select className={fieldClass} value={ms.shape} data-testid="aegis-shape" onChange={(e) => setMassing({ shape: e.target.value as PlanShape }, 'massing.shape')}>
                              {PLAN_SHAPES.map((sh) => <option key={sh} value={sh}>{t12(language, SHAPE_LABELS[sh].en, SHAPE_LABELS[sh].tr)}</option>)}
                            </select>
                          </label>
                          <label className="flex items-center gap-2 text-[10.5px] text-[var(--alu)] self-end pb-1.5">
                            <input type="checkbox" checked={ms.courtyard} onChange={(e) => setMassing({ courtyard: e.target.checked }, 'massing.courtyard')} />{T('Courtyard garden', 'Avlu bahçesi')}
                          </label>
                          <div className="col-span-2 space-y-1">
                            <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{T('Extra blocks', 'Ek bloklar')}{sourceChip(brief.sources['massing.annexes'])}</span>
                            <div className="flex flex-wrap gap-3 text-[10.5px] text-[var(--alu)]" data-testid="aegis-annexes">
                              {ANNEX_KINDS.map((k) => (
                                <label key={k} className="flex items-center gap-1.5">
                                  <input type="checkbox" checked={ms.annexes.includes(k)}
                                    onChange={(e) => setMassing({ annexes: e.target.checked ? ANNEX_KINDS.filter((x) => x === k || ms.annexes.includes(x)) : ms.annexes.filter((x) => x !== k) }, 'massing.annexes')} />
                                  {t12(language, ANNEX_LABELS[k].en, ANNEX_LABELS[k].tr)}
                                </label>
                              ))}
                            </div>
                          </div>
                        </>
                      );
                    })()}
                    {brief.building.typology === 'mall' && (
                      <label className="flex items-center gap-2 text-[10.5px] text-[var(--alu)] self-end pb-1.5">
                        <input type="checkbox" checked={brief.building.mall.atrium} onChange={(e) => setTypologyField('mall.atrium', e.target.checked)} />{T('Atrium', 'Atrium')}
                      </label>
                    )}
                    <label className="flex items-center gap-2 text-[10.5px] text-[var(--alu)] self-end pb-1.5">
                      <input type="checkbox" checked={brief.building.sprinklers} onChange={(e) => setBrief({ ...brief, building: { ...brief.building!, sprinklers: e.target.checked }, sources: { ...brief.sources, sprinklers: 'text' } })} />{T('Sprinklers', 'Sprinkler')}
                    </label>
                    {BUILDING_FIELDS.filter((f) => !f.flats || brief.building!.typology === 'residential' || brief.building!.typology === 'mixed').map((f) => (
                      <label key={f.key} className="space-y-1">
                        <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{t12(language, f.en, f.tr)}{f.key === 'floors' && brief.building!.massing?.floorsFixed === false
                          ? <span className={`${chipClass} border-[var(--accent-line)] text-[var(--cyan)]`} title={T('Chosen by the layout so the programme fits; type a value to fix it', 'Programın sığması için yerleşim seçer; sabitlemek için değer yazın')}>{T('automatic', 'otomatik')}</span>
                          : sourceChip(brief.sources[f.key])}</span>
                        <input type="number" step={f.step ?? 1} min={BUILDING_LIMITS[f.key][0]} max={BUILDING_LIMITS[f.key][1]} className={fieldClass}
                          value={brief.building![f.key] as number} onChange={(e) => setBuildingField(f.key, e.target.value)} />
                      </label>
                    ))}
                    {(brief.building.typology === 'residential' || brief.building.typology === 'mixed') && <label className="space-y-1">
                      <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{T('Kitchen', 'Mutfak')}{sourceChip(brief.sources.kitchen)}</span>
                      <select className={fieldClass} value={brief.building.kitchen} onChange={(e) => setBrief({ ...brief, building: { ...brief.building!, kitchen: e.target.value as 'open' | 'closed' }, sources: { ...brief.sources, kitchen: 'text' } })}>
                        <option value="closed">{T('closed', 'kapalı')}</option>
                        <option value="open">{T('open-plan', 'açık (Amerikan)')}</option>
                      </select>
                    </label>}
                    <label className="space-y-1">
                      <span className="flex items-center justify-between gap-1 text-[10px] text-[var(--alu-dim)]">{T('Roof', 'Çatı')}{sourceChip(brief.sources.roof)}</span>
                      <select className={fieldClass} value={brief.building.envelope?.roof ?? 'flat'} data-testid="aegis-roof"
                        onChange={(e) => setBrief({ ...brief, building: { ...brief.building!, envelope: { ...(brief.building!.envelope ?? {}), roof: e.target.value as RoofType } }, sources: { ...brief.sources, roof: 'text' } })}>
                        {ROOF_TYPES.map((r) => <option key={r} value={r}>{t12(language, ROOF_LABELS[r].en, ROOF_LABELS[r].tr)}</option>)}
                      </select>
                    </label>
                    <label className="space-y-1 col-span-2 sm:col-span-1">
                      <span className="text-[10px] text-[var(--alu-dim)]">{T('Sheets', 'Paftalar')}</span>
                      <select className={fieldClass} value={brief.building.sheets} onChange={(e) => setBrief({ ...brief, building: { ...brief.building!, sheets: e.target.value as 'typical' | 'perFloor' } })}>
                        <option value="typical">{T('one plan per level + full set', 'her seviye bir plan + tam set')}</option>
                        <option value="perFloor">{T('one plan per floor + full set', 'her kat ayrı plan + tam set')}</option>
                      </select>
                    </label>
                  </div>
                )}
                {brief.kind === 'building' && brief.building && (
                  <ArchSitePanel site={brief.building.site} language={language}
                    onChange={(site) => setBrief((cur) => (cur?.building ? { ...cur, building: { ...cur.building, site }, sources: { ...cur.sources, site: 'text' } } : cur))}
                    estate={brief.building.estate}
                    onEstate={(estate) => setBrief((cur) => (cur?.building ? { ...cur, building: { ...cur.building, estate }, sources: { ...cur.sources, estate: 'text' } } : cur))} />
                )}

                {brief.kind === 'part' && brief.part && (
                  <div className="space-y-2">
                    <label className="flex items-center gap-2 text-[11px] text-[var(--alu)]">
                      {T('Part type', 'Parça türü')}
                      <select className={`${fieldClass} w-auto`} value={brief.part.type} onChange={(e) => setBrief({ ...brief, part: { ...brief.part!, type: e.target.value as PartType } })}>
                        {PART_TYPES.map((p) => <option key={p} value={p}>{p}</option>)}
                      </select>
                      {brief.part.designation && <span className={`${chipClass} border-[var(--line)] text-[var(--std)]`}>{brief.part.designation}</span>}
                    </label>
                    {Object.keys(brief.part.dims).length > 0 ? (
                      <div className="grid grid-cols-3 sm:grid-cols-6 gap-2">
                        {Object.entries(brief.part.dims).map(([k, v]) => (
                          <label key={k} className="space-y-1">
                            <span className="text-[10px] text-[var(--alu-dim)]">{k}</span>
                            <input type="number" className={fieldClass} value={v} onChange={(e) => { const n = Number(e.target.value); if (Number.isFinite(n)) setBrief({ ...brief, part: { ...brief.part!, dims: { ...brief.part!.dims, [k]: n } } }); }} />
                          </label>
                        ))}
                      </div>
                    ) : (
                      <p className="text-[10px] text-[var(--warn)]">{T('No dimensions found — standard table values / defaults will be used.', 'Ölçü bulunamadı — standart tablo değerleri / varsayılanlar kullanılacak.')}</p>
                    )}
                    {brief.part.type === 'other' && aiReady && (
                      <button type="button" onClick={freeformAI} disabled={busy !== null} className={secondaryBtn}><Bot size={13} />{T('Let the AI draw it free-form (large models)', 'AI serbest çizsin (büyük modeller)')}</button>
                    )}
                  </div>
                )}

                <div className="flex justify-end">
                  <button type="button" onClick={() => draw()} disabled={busy !== null} className={primaryBtn} data-testid="aegis-draw">
                    <Wand2 size={13} />{T('Draw', 'Çiz')}
                  </button>
                </div>
              </div>
            )}

            {/* Result */}
            {lastGenerated && (
              <div className="p-3.5 rounded-[var(--radius-s)] bg-[var(--bg-2)] border border-[var(--ok)] space-y-3" data-testid="aegis-result">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <div className="flex items-center gap-2">
                      <CheckCircle2 size={15} className="text-[var(--ok)]" />
                      <h3 className="text-sm font-bold text-[var(--ink)]">{lastGenerated.name}</h3>
                    </div>
                    <p className="text-[11px] text-[var(--alu)] mt-0.5">{t12(language, lastGenerated.explanation.en, lastGenerated.explanation.tr)}</p>
                  </div>
                  <span className={`${chipClass} border-[var(--ok)] text-[var(--ok)] font-bold shrink-0 tabular-nums`}>{lastGenerated.entities.length} {T('Entities', 'Varlık')}</span>
                </div>
                {previewSvg && (
                  <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] text-[var(--alu)] overflow-hidden [&>svg]:w-full [&>svg]:h-auto [&>svg]:max-h-[420px]"
                    data-testid="aegis-preview" dangerouslySetInnerHTML={{ __html: previewSvg }} />
                )}
                {(lastGenerated.assumptions?.length || lastGenerated.warnings?.length) ? (
                  <div className="space-y-1">
                    <div className="text-[10px] uppercase font-bold text-[var(--muted)]">{T('Assumptions', 'Varsayımlar')}</div>
                    <ul className="list-disc pl-4 space-y-0.5 text-[10.5px] text-[var(--alu)]">
                      {lastGenerated.assumptions?.map((a, i) => <li key={`a${i}`}>{lang === 'tr' ? a.tr : a.en}</li>)}
                      {lastGenerated.warnings?.map((a, i) => <li key={`w${i}`} className="text-[var(--warn)]">{lang === 'tr' ? a.tr : a.en}</li>)}
                    </ul>
                  </div>
                ) : null}
                {lastGenerated.checks?.length ? (
                  <div className="space-y-1" data-testid="aegis-checks">
                    <div className="flex items-center justify-between text-[10px] uppercase font-bold text-[var(--muted)]">
                      <span>{T('Pre-drawing checks', 'Çizim öncesi kontroller')}</span>
                      <span className={`${chipClass} tabular-nums ${lastGenerated.checks.some((c) => c.status === 'fail') ? 'border-[var(--warn)] text-[var(--warn)]' : 'border-[var(--ok)] text-[var(--ok)]'}`}>
                        {t12f(language, '{n} passed · {f} warnings', '{n} uygun · {f} uyarı', { n: lastGenerated.checks.filter((c) => c.status === 'pass').length, f: lastGenerated.checks.filter((c) => c.status === 'fail').length })}
                      </span>
                    </div>
                    <ul className="space-y-0.5 text-[10.5px]">
                      {[...lastGenerated.checks].sort((a, b) => (a.status === 'fail' ? 0 : 1) - (b.status === 'fail' ? 0 : 1)).map((c, i) => (
                        <li key={`${c.id}-${i}`} className="flex items-start gap-1.5" title={c.source}>
                          {c.status === 'fail' ? <AlertTriangle size={11} className="mt-0.5 shrink-0 text-[var(--warn)]" /> : <CheckCircle2 size={11} className="mt-0.5 shrink-0 text-[var(--ok)]" />}
                          <span className={c.status === 'fail' ? 'text-[var(--warn)]' : 'text-[var(--alu)]'}>
                            <b>{lang === 'tr' ? c.title.tr : c.title.en}</b>{c.level ? ` — ${c.level}` : ''}: {lang === 'tr' ? c.detail.tr : c.detail.en}
                          </span>
                          <span className={`${chipClass} ml-auto shrink-0 border-[var(--line)] text-[var(--muted)]`}>{c.tier}</span>
                        </li>
                      ))}
                    </ul>
                  </div>
                ) : null}
                {lastGenerated.sheets?.length ? (
                  <div className="flex flex-wrap gap-1 text-[10px]" data-testid="aegis-sheets">
                    <span className="text-[var(--muted)] uppercase font-bold mr-1">{T('Sheets', 'Paftalar')}</span>
                    {lastGenerated.sheets.map((s) => <span key={s.key} className={`${chipClass} border-[var(--line)] text-[var(--alu)]`}>{s.title}</span>)}
                  </div>
                ) : null}

                {lastGenerated.reviewIssues && lastGenerated.reviewIssues.length > 0 && (
                  <div className="p-2.5 rounded-[var(--radius-s)] bg-[var(--warn)]/10 border border-[var(--warn)]/35 text-[var(--warn)] text-[10.5px] space-y-1">
                    <div className="flex items-center gap-1 font-bold">
                      <AlertTriangle size={13} />
                      <span>{T('Drawing check found open points:', 'Çizim denetiminde kalan noktalar:')}</span>
                    </div>
                    {lastGenerated.reviewIssues.map((w, i) => (
                      <div key={i} className="pl-4">• {w}</div>
                    ))}
                  </div>
                )}
                <div className="flex flex-wrap gap-1.5 text-[10px]">
                  {lastGenerated.standards.map((std, i) => <span key={i} className={`${chipClass} border-[var(--accent-line)] text-[var(--std)]`}>{std}</span>)}
                  {lastGenerated.features.map((feat, i) => <span key={i} className={`${chipClass} border-[var(--line)] text-[var(--alu)]`}>{feat}</span>)}
                  {lastGenerated.metadata && <span className={`${chipClass} border-[var(--line)] text-[var(--muted)]`}>{T('Tier', 'Seviye')}: {lastGenerated.metadata.methodologyType}</span>}
                </div>
                {lastGenerated.source && (
                  <DesignProjectPanel
                    source={lastGenerated.source}
                    machine={lastGenerated.machine}
                    aiReady={aiReady}
                    onRevise={handleRevise}
                    onReviseWithAI={handleReviseWithAI}
                  />
                )}

                <div className="pt-2 border-t border-[var(--line)] flex items-center justify-between">
                  <span className="text-[10px] text-[var(--muted)]">{t12f(language, 'Current Canvas: {currentEntCount} entities', 'Mevcut Çizim Alanı: {currentEntCount} varlık', { currentEntCount })}</span>
                  <div className="flex items-center gap-2">
                  {lastGenerated.building && (
                    <button type="button" onClick={handleSendTo3D} disabled={sending3D} className={secondaryBtn} data-testid="aegis-send-3d"
                      title={T('Insert the set and open the same building as 3D solids in the Design Studio', 'Paftaları çizime ekler ve aynı binayı 3B katılar olarak Tasarım Stüdyosu’nda açar')}>
                      {sending3D ? <Loader2 size={13} className="animate-spin" /> : <Box size={13} />}
                      <span className="text-xs font-bold">{T('Send to 3D', '3D’ye aktar')}</span>
                    </button>
                  )}
                  {has3D && (
                    <button type="button" onClick={handleOpenIn3D} className={secondaryBtn} data-testid="aegis-open-3d">
                      <Layers size={13} />
                      <span className="text-xs font-bold">{T('Open in 3D', '3B’ye Aktar')}</span>
                    </button>
                  )}
                  <button type="button" onClick={handleInsertToCanvas} className={primaryBtn} data-testid="aegis-insert">
                    <span>{T('Insert to Canvas & Zoom Extents', 'Çizimi AluCAD’e Aktar & Odakla')}</span>
                    <ArrowRight size={13} />
                  </button>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Footer */}
          <div className="px-4 py-3 border-t border-[var(--line)] bg-[var(--bg-2)] flex items-center justify-between shrink-0">
            <button type="button" onClick={onClose} className="px-3 py-1.5 rounded-[var(--radius-s)] text-[var(--muted)] hover:text-[var(--ink)] transition-colors">{T('Close', 'Kapat')}</button>
            <div className="flex items-center gap-2">
              {aiReady && (
                <button type="button" onClick={() => analyze(prompt, true)} disabled={busy !== null} className={secondaryBtn} title={T('Parse without AI', 'AI olmadan ayrıştır')}>
                  {T('Local parse', 'Yerel ayrıştır')}
                </button>
              )}
              <button type="button" onClick={handleMain} disabled={busy !== null} className={primaryBtn} data-testid="aegis-analyze">
                {busy ? <Loader2 size={13} className="animate-spin" /> : <Wand2 size={13} />}
                <span>{photoAtt && !prompt.trim() ? T('Generate the project', 'Projeyi üret') : traceAtt && !prompt.trim() ? T('Trace to CAD', 'CAD’e izle') : T('Analyze request', 'İsteği çözümle')}</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      <AegisCadTrainingModal isOpen={showTrainingModal} onClose={() => setShowTrainingModal(false)} />
    </>
  );
}

function PickOverlay({ picks }: { picks: Array<{ x: number; y: number }> }) {
  // markers positioned in percent of the natural image size (the img keeps its aspect ratio)
  const [size, setSize] = useState<{ w: number; h: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const img = ref.current?.parentElement?.querySelector('img');
    if (img) setSize({ w: img.naturalWidth || 1, h: img.naturalHeight || 1 });
  }, [picks]);
  if (!size) return <div ref={ref} />;
  return (
    <div ref={ref} className="pointer-events-none absolute inset-0">
      <svg viewBox={`0 0 ${size.w} ${size.h}`} className="w-full h-full text-[var(--warn)]" preserveAspectRatio="none">
        {picks.length === 2 && <line x1={picks[0].x} y1={picks[0].y} x2={picks[1].x} y2={picks[1].y} stroke="currentColor" strokeWidth={Math.max(2, size.w / 300)} />}
        {picks.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={Math.max(4, size.w / 120)} fill="none" stroke="currentColor" strokeWidth={Math.max(2, size.w / 400)} />)}
      </svg>
    </div>
  );
}
