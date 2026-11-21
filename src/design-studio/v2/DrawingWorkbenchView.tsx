'use client';

/**
 * 📐 2D DRAWING & DRAFTING WORKBENCH (V2 UNIFIED 3D WORKSTATION)
 * 
 * Provides dual 2D capabilities:
 * 1. ISO 128 / DIN 2D Technical Drawing (Automatic multi-view projection blueprint of 3D parts)
 * 2. 2D AluCAD Drafting (Parametric sketch canvas with geometric constraints & DXF)
 */

import React, { useState, useMemo, useRef, useEffect, useCallback } from 'react';
import dynamic from 'next/dynamic';
import {
  FileText,
  Pencil,
  X,
  Download,
  Printer,
  Maximize2,
  Sliders,
  Layers,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Check,
  Move,
  Sparkles,
  Tag,
  Wand2,
  Edit3,
  Info,
  SlidersHorizontal,
  Plus,
} from 'lucide-react';

import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';
import { useDesignStore, type DesignPart } from '@/design-studio/designStore';
import {
  generateTechnicalDrawingSVG,
  sheetMassProperties,
  generateBatchDrawingsHTML,
  formatDrawingScale,
  type DrawingSheetConfig,
  type DrawingTemplateStyle,
  type DrawingColorTheme,
} from '@/design-studio/technicalDrawingGenerator';
import {
  generateAiDrawingDetailsWithLLM,
  generateDeterministicDrawingDetails,
  type AiDrawingDetailingResult,
} from '@/design-studio/aiDrawingCopilot';
import { resolvePartMaterial, defaultProcessSpec } from '@/design-studio/partMaterial';
import { downloadFile } from '@/design-studio/exporter';
import { extractPartManufacturingSpec } from '@/design-studio/drawingManufacturingDims';
import { sheetMetalTitleInfo, isSheetMetalPart } from '@/design-studio/drawingFlatPattern';
import { useDrawingDetailsStore, drawingSheetKey, sheetTitleBlockConfig, detailsFromAi, sheetOverrides } from './drawingDetailsStore';
import { DrawingEditPanel, type DrawingEditMode } from './DrawingEditPanel';
import { weldsFromBeads, buildDimensionPlanPrompt, validateDimensionPlan, rulesPlan, type SheetOverrides } from '@/design-studio/drawingAnnotations';
import { askCopilot } from '@/lib/ai/copilotEngine';
import { Slot } from './studioRegions';
import { DrawingToolbarMenu } from './DrawingToolbarMenu';
import { sheetGeometry, type SheetSize, type SheetOrientation, type RevisionRow } from '@/design-studio/drawing/sheetFrame';
import { sheetSvgToDxf } from '@/design-studio/drawing/sheetSvgToDxf';
import {
  useReportBranding,
  peekDocumentNumber,
  assignDocumentNumber,
  setAssignedDocumentNumber,
} from '@/lib/report/reportBranding';

// Dynamic 2D AluCAD Drafting Engine
const AluCAD = dynamic(() => import('@/cad/components/AluCAD').then((m) => m.AluCAD || m.default), {
  ssr: false,
  loading: () => (
    <div className="flex h-full w-full items-center justify-center bg-[var(--bg-0)] text-[11px] font-mono text-cyan-400">
      <div className="flex flex-col items-center gap-2">
        <div className="h-7 w-7 animate-spin rounded-full border-2 border-cyan-400 border-t-transparent" />
        <span>{t12(useI18nStore.getState().language, 'LOADING: 2D ALUCAD DRAFTING ENGINE...', 'YÜKLENİYOR: 2D ALUCAD DRAFTING MOTORU...')}</span>
      </div>
    </div>
  ),
});

/** Revision rows with content only (blank rows are not printed). */
function cleanRevisions(rows: RevisionRow[] | undefined): RevisionRow[] | undefined {
  const r = (rows || []).filter((x) => x.rev.trim() || x.description.trim());
  return r.length ? r : undefined;
}

interface DrawingWorkbenchViewProps {
  onClose: () => void;
}

export function DrawingWorkbenchView({ onClose }: DrawingWorkbenchViewProps) {
  const { language } = useI18nStore();
  const parts = useDesignStore((s) => s.parts);
  const projectName = useDesignStore((s) => s.projectName);

  // Drawing View Mode: 'blueprint' (ISO 128 Technical Drawing) vs 'cad2d' (AluCAD Drafting)
  const [viewMode, setViewMode] = useState<'blueprint' | 'cad2d'>('blueprint');

  // Blueprint Controls
  const [targetPartId, setTargetPartId] = useState<string>('all');
  const [sheetSize, setSheetSize] = useState<SheetSize>('A3');
  const [orientation, setOrientation] = useState<SheetOrientation>('landscape');
  const [viewOrientation, setViewOrientation] = useState<'auto' | 'model'>('auto');
  const [showSheetOpts, setShowSheetOpts] = useState(false);
  const [projection, setProjection] = useState<'first-angle' | 'third-angle'>('first-angle');
  const [colorTheme, setColorTheme] = useState<DrawingColorTheme>('blueprint');
  const [templateStyle, setTemplateStyle] = useState<DrawingTemplateStyle>('iso7200');
  // 0 = automatic ISO 5455 scale that fits the sheet
  const [drawingScale, setDrawingScale] = useState<number>(0);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Optional AI Detailing & Balloon Controls
  const [showAiModal, setShowAiModal] = useState<boolean>(false);
  const [isAiLoading, setIsAiLoading] = useState<boolean>(false);
  const [aiDetails, setAiDetails] = useState<AiDrawingDetailingResult | null>(null);
  const [showBalloons, setShowBalloons] = useState<boolean>(false);

  // Title-block specs and AI detailing live per sheet (project + part), persisted.
  const sheetKey = drawingSheetKey(projectName, targetPartId);
  const sheetDetails = useDrawingDetailsStore((s) => s.byKey[sheetKey]);
  const allSheetDetails = useDrawingDetailsStore((s) => s.byKey);
  const setSheetDetails = useDrawingDetailsStore((s) => s.setSheetDetails);
  // The AI modal edits a draft of exactly one sheet.
  const [aiDraftKey, setAiDraftKey] = useState<string | null>(null);

  // Manual drawing edits (per sheet, persisted with the sheet details)
  const updateOverridesFor = useDrawingDetailsStore((s) => s.updateOverrides);
  const overrides = useMemo(() => sheetOverrides(sheetDetails), [sheetDetails]);
  const updateOverrides = useCallback((fn: (o: SheetOverrides) => SheetOverrides) => updateOverridesFor(sheetKey, fn), [updateOverridesFor, sheetKey]);
  const weldBeads = useDesignStore((s) => s.weldBeads);
  const [showEditor, setShowEditor] = useState(false);
  const [editMode, setEditMode] = useState<DrawingEditMode>('off');
  const [selectedItem, setSelectedItem] = useState<string | null>(null);
  const [pickA, setPickA] = useState<[number, number] | null>(null);
  const [planBusy, setPlanBusy] = useState(false);
  const sheetRef = useRef<HTMLDivElement>(null);
  const itemDragRef = useRef<{ id: string; el: SVGGElement; sx: number; sy: number; dx0: number; dy0: number; k: number; moved: boolean } | null>(null);
  // sheet-metal parts can have a second sheet "2/2 — flat pattern" (ISO 128-3 developed view)
  const [sheetPage, setSheetPage] = useState<1 | 2>(1);
  useEffect(() => { setSelectedItem(null); setPickA(null); setSheetPage(1); }, [sheetKey]);

  // Drawing number from Settings → Reports & branding. A number is reserved only when assigned,
  // then it stays with this project + part.
  const brand = useReportBranding();
  const [docDept, setDocDept] = useState<string>('');
  const numberKey = `${projectName || 'project'}::${targetPartId}`;
  const assignedNumber = brand.assigned[numberKey];
  const deptCode = docDept || brand.defaultDept;
  const drawingNumber = assignedNumber || peekDocumentNumber(brand, { dept: deptCode });
  const usesDept = /\{DEPT\}/.test(brand.docTemplate) && brand.departments.length > 0;

  // Interactive Pan & Zoom Canvas State
  const containerRef = useRef<HTMLDivElement>(null);
  const [zoom, setZoom] = useState<number>(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [isDragging, setIsDragging] = useState<boolean>(false);
  const dragStartRef = useRef<{ x: number; y: number; panX: number; panY: number }>({
    x: 0,
    y: 0,
    panX: 0,
    panY: 0,
  });

  const geo = useMemo(() => sheetGeometry(sheetSize, orientation), [sheetSize, orientation]);
  const { W: sheetW, H: sheetH } = geo;

  // Auto-fit sheet to container screen with generous margin
  const fitToScreen = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pad = 36;
    const availW = Math.max(100, rect.width - pad);
    const availH = Math.max(100, rect.height - pad);

    const sScale = Math.min(availW / sheetW, availH / sheetH);
    const scaledW = sheetW * sScale;
    const scaledH = sheetH * sScale;
    const newPanX = (rect.width - scaledW) / 2;
    const newPanY = (rect.height - scaledH) / 2;

    setZoom(sScale);
    setPan({ x: newPanX, y: newPanY });
  }, [sheetW, sheetH]);

  // Fit sheet width to container
  const fitToWidth = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const pad = 24;
    const availW = Math.max(100, rect.width - pad);

    const sScale = availW / sheetW;
    const scaledW = sheetW * sScale;
    const newPanX = (rect.width - scaledW) / 2;
    const newPanY = Math.max(16, (rect.height - sheetH * sScale) / 2);

    setZoom(sScale);
    setPan({ x: newPanX, y: newPanY });
  }, [sheetW, sheetH]);

  // Set 1:1 true scale
  const setActualSize = useCallback(() => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const newPanX = (rect.width - sheetW) / 2;
    const newPanY = (rect.height - sheetH) / 2;

    setZoom(1);
    setPan({ x: newPanX, y: newPanY });
  }, [sheetW, sheetH]);

  // Initial auto-fit on mount & when sheetSize changes
  useEffect(() => {
    if (viewMode !== 'blueprint') return;
    const timer = setTimeout(() => {
      fitToScreen();
    }, 60);
    return () => clearTimeout(timer);
  }, [fitToScreen, sheetSize, orientation, viewMode]);

  // Re-fit on container resize
  useEffect(() => {
    if (viewMode !== 'blueprint') return;
    const el = containerRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;

    let hasInitiallyFitted = false;
    const ro = new ResizeObserver(() => {
      if (!hasInitiallyFitted) {
        fitToScreen();
        hasInitiallyFitted = true;
      }
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fitToScreen, viewMode]);

  // Native non-passive Wheel Zoom to guarantee smooth zoom without page scroll
  useEffect(() => {
    if (viewMode !== 'blueprint') return;
    const el = containerRef.current;
    if (!el) return;

    const handleWheelNative = (e: WheelEvent) => {
      e.preventDefault();
      const rect = el.getBoundingClientRect();
      const mouseX = e.clientX - rect.left;
      const mouseY = e.clientY - rect.top;

      const zoomFactor = e.deltaY < 0 ? 1.15 : 0.87;
      setZoom((prevZoom) => {
        const nextZoom = Math.min(5.0, Math.max(0.15, prevZoom * zoomFactor));
        const scaleRatio = nextZoom / prevZoom;
        setPan((prevPan) => ({
          x: mouseX - (mouseX - prevPan.x) * scaleRatio,
          y: mouseY - (mouseY - prevPan.y) * scaleRatio,
        }));
        return nextZoom;
      });
    };

    el.addEventListener('wheel', handleWheelNative, { passive: false });
    return () => {
      el.removeEventListener('wheel', handleWheelNative);
    };
  }, [viewMode]);

  // Mouse pan handlers
  const handleMouseDown = (e: React.MouseEvent) => {
    if (e.button !== 0 && e.button !== 1) return;
    setIsDragging(true);
    dragStartRef.current = {
      x: e.clientX,
      y: e.clientY,
      panX: pan.x,
      panY: pan.y,
    };
  };

  const handleMouseMove = (e: React.MouseEvent) => {
    if (!isDragging) return;
    const dx = e.clientX - dragStartRef.current.x;
    const dy = e.clientY - dragStartRef.current.y;
    setPan({
      x: dragStartRef.current.panX + dx,
      y: dragStartRef.current.panY + dy,
    });
  };

  const handleMouseUp = () => {
    setIsDragging(false);
  };

  useEffect(() => {
    const handleGlobalMouseUp = () => setIsDragging(false);
    window.addEventListener('mouseup', handleGlobalMouseUp);
    return () => window.removeEventListener('mouseup', handleGlobalMouseUp);
  }, []);

  // Touch pan & pinch-zoom handlers
  const touchStateRef = useRef<{
    mode: 'none' | 'pan' | 'pinch';
    startDist: number;
    startZoom: number;
    startX: number;
    startY: number;
    startPanX: number;
    startPanY: number;
  }>({
    mode: 'none',
    startDist: 0,
    startZoom: 1,
    startX: 0,
    startY: 0,
    startPanX: 0,
    startPanY: 0,
  });

  const handleTouchStart = (e: React.TouchEvent) => {
    if (e.touches.length === 1) {
      const t = e.touches[0];
      touchStateRef.current = {
        mode: 'pan',
        startDist: 0,
        startZoom: zoom,
        startX: t.clientX,
        startY: t.clientY,
        startPanX: pan.x,
        startPanY: pan.y,
      };
    } else if (e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      touchStateRef.current = {
        mode: 'pinch',
        startDist: dist,
        startZoom: zoom,
        startX: 0,
        startY: 0,
        startPanX: pan.x,
        startPanY: pan.y,
      };
    }
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchStateRef.current.mode === 'pan' && e.touches.length === 1) {
      const t = e.touches[0];
      const dx = t.clientX - touchStateRef.current.startX;
      const dy = t.clientY - touchStateRef.current.startY;
      setPan({
        x: touchStateRef.current.startPanX + dx,
        y: touchStateRef.current.startPanY + dy,
      });
    } else if (touchStateRef.current.mode === 'pinch' && e.touches.length === 2) {
      const t0 = e.touches[0];
      const t1 = e.touches[1];
      const dist = Math.hypot(t1.clientX - t0.clientX, t1.clientY - t0.clientY);
      if (touchStateRef.current.startDist > 0) {
        const factor = dist / touchStateRef.current.startDist;
        setZoom(Math.min(5.0, Math.max(0.15, touchStateRef.current.startZoom * factor)));
      }
    }
  };

  const handleTouchEnd = () => {
    touchStateRef.current.mode = 'none';
  };

  // Zoom step buttons
  const handleZoomIn = () => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    setZoom((prevZoom) => {
      const nextZoom = Math.min(5.0, prevZoom * 1.25);
      const scaleRatio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: centerX - (centerX - prevPan.x) * scaleRatio,
        y: centerY - (centerY - prevPan.y) * scaleRatio,
      }));
      return nextZoom;
    });
  };

  const handleZoomOut = () => {
    if (!containerRef.current) return;
    const rect = containerRef.current.getBoundingClientRect();
    const centerX = rect.width / 2;
    const centerY = rect.height / 2;
    setZoom((prevZoom) => {
      const nextZoom = Math.max(0.15, prevZoom * 0.8);
      const scaleRatio = nextZoom / prevZoom;
      setPan((prevPan) => ({
        x: centerX - (centerX - prevPan.x) * scaleRatio,
        y: centerY - (centerY - prevPan.y) * scaleRatio,
      }));
      return nextZoom;
    });
  };

  const activeParts = useMemo(() => {
    if (targetPartId === 'all') return parts;
    const p = parts.find((pt) => pt.id === targetPartId);
    return p ? [p] : parts;
  }, [parts, targetPartId]);

  // Mass of what is actually on the sheet (a single-part drawing used to show the whole assembly mass).
  const massProps = useMemo(() => sheetMassProperties(activeParts), [activeParts]);

  const isSinglePartSheet = targetPartId !== 'all' || parts.length === 1;
  const resolvedMaterial = useMemo(
    () => (isSinglePartSheet ? resolvePartMaterial(activeParts[0]) : null),
    [isSinglePartSheet, activeParts],
  );
  const defaultProcess = useMemo(
    () => (resolvedMaterial ? defaultProcessSpec(resolvedMaterial, language) : { heatTreatment: '-', surfaceTreatment: '-' }),
    [resolvedMaterial, language],
  );
  /** Title-block defaults: sheet-metal parts use the sheet material + thickness and no HT / coating defaults. */
  const titleDefaultsFor = useCallback((part: DesignPart | null): { material: string; heatTreatment: string; surfaceTreatment: string } => {
    if (!part) return { material: t12(language, 'See BOM', 'Bkz. Malzeme Listesi'), heatTreatment: '-', surfaceTreatment: '-' };
    const sm = sheetMetalTitleInfo(part);
    if (sm) return { material: `${sm.material}, t = ${sm.thickness} mm`, heatTreatment: '-', surfaceTreatment: '-' };
    const mat = resolvePartMaterial(part);
    const proc = defaultProcessSpec(mat, language);
    return { material: mat.designation, heatTreatment: proc.heatTreatment, surfaceTreatment: proc.surfaceTreatment };
  }, [language]);

  // ISO 128-3: show a section A-A when the part has internal features (bores, holes, pockets).
  const hasInternalFeatures = useMemo(
    () => isSinglePartSheet && activeParts.some((p) =>
      (p.holes?.length ?? 0) > 0 || (p.cuts?.length ?? 0) > 0 || ['gear-blank', 'tube', 'pulley', 'bearing-race', 'washer', 'hex-nut'].includes(p.kind)),
    [isSinglePartSheet, activeParts],
  );

  // A draft written for one sheet is never applied to another.
  useEffect(() => {
    if (aiDraftKey && aiDraftKey !== sheetKey) {
      setShowAiModal(false);
      setAiDetails(null);
      setAiDraftKey(null);
    }
  }, [sheetKey, aiDraftKey]);

  /** Title-block config of any sheet from its own stored details. */
  const sheetConfigFor = useCallback((targetId: string, sheetParts: DesignPart[]): Partial<DrawingSheetConfig> => {
    const single = targetId !== 'all' || sheetParts.length === 1;
    const key = drawingSheetKey(projectName, targetId);
    return {
      ...sheetTitleBlockConfig(allSheetDetails[key], titleDefaultsFor(single ? sheetParts[0] : null)),
      drawingNumber: brand.assigned[key] || undefined,
      overrides: sheetOverrides(allSheetDetails[key]),
      revisions: cleanRevisions(allSheetDetails[key]?.revisions),
    };
  }, [allSheetDetails, projectName, language, brand]);

  // Welds follow the Weld Studio beads of the parts on this sheet until the user edits them (ISO 2553 / ISO 4063).
  const effectiveOverrides = useMemo<SheetOverrides>(() => {
    if (overrides.annotations.weldsCustom) return overrides;
    const ids = new Set(activeParts.map((p) => p.id));
    const beads = (weldBeads || []).filter((b) => ids.has(b.partAId) || ids.has(b.partBId));
    return beads.length ? { ...overrides, annotations: { ...overrides.annotations, welds: weldsFromBeads(beads) } } : overrides;
  }, [overrides, activeParts, weldBeads]);

  // Feature list of a single-part sheet (same ids as on the sheet) for the editor and the AI plan.
  const sheetSpec = useMemo(() => {
    if (!isSinglePartSheet || !activeParts[0]) return null;
    try { return extractPartManufacturingSpec(activeParts[0], language); } catch { return null; }
  }, [isSinglePartSheet, activeParts, language]);

  // Generate Technical Drawing SVG
  const drawingSvgString = useMemo(() => {
    if (parts.length === 0) return '';
    const config: Partial<DrawingSheetConfig> = {
      sheetSize,
      orientation,
      viewOrientation,
      revisions: cleanRevisions(sheetDetails?.revisions),
      projection,
      scale: drawingScale,
      projectName: projectName || 'ALUCALC_PROJECT',
      partName: targetPartId === 'all' ? (parts.length > 1 ? 'ASSEMBLY' : parts[0]?.name || 'PART') : activeParts[0]?.name || 'PART',
      ...sheetTitleBlockConfig(sheetDetails, titleDefaultsFor(isSinglePartSheet ? activeParts[0] : null)),
      drawingNumber,
      showSectionView: hasInternalFeatures || undefined,
      overrides: effectiveOverrides,
      sheetRole: sheetPage === 2 ? 'flat' : undefined,
      date: new Date().toISOString().split('T')[0],
      templateStyle,
      colorTheme,
      lang: language,
      showBomTable: targetPartId === 'all' && parts.length > 1,
      showBalloons: showBalloons && targetPartId === 'all' && parts.length > 1,
    };

    try {
      return generateTechnicalDrawingSVG(activeParts, massProps, config);
    } catch (err) {
      console.error('Error generating technical drawing SVG:', err);
      return '';
    }
  }, [
    activeParts,
    massProps,
    parts,
    targetPartId,
    sheetSize,
    orientation,
    viewOrientation,
    projection,
    drawingScale,
    projectName,
    templateStyle,
    colorTheme,
    language,
    sheetDetails,
    hasInternalFeatures,
    effectiveOverrides,
    sheetPage,
    showBalloons,
    resolvedMaterial,
    defaultProcess,
    drawingNumber,
    brand,
  ]);

  const ping =(msg: string) => {
    setToastMsg(msg);
    setTimeout(() => setToastMsg(null), 2500);
  };

  /** The AI may suggest specs; the functional dimensions shown with them come from the geometry. */
  const withGeometryDims = (result: AiDrawingDetailingResult, sheetParts: DesignPart[]): AiDrawingDetailingResult => {
    if (sheetParts.length !== 1) return result;
    const spec = extractPartManufacturingSpec(sheetParts[0], language);
    if (spec.dims.length === 0) return result;
    return {
      ...result,
      criticalDimensions: spec.dims.map((d) => ({ label: d.feature, value: d.tol ? `${d.label} (${d.tol})` : d.label, feature: d.standard })),
    };
  };

  const handleOpenAiModal = async (deepPrompt: boolean = false) => {
    const key = sheetKey;
    const sheetParts = activeParts;
    setIsAiLoading(true);
    let result: AiDrawingDetailingResult;
    try {
      result = deepPrompt
        ? await generateAiDrawingDetailsWithLLM(sheetParts, language)
        : sheetDetails?.ai ?? generateDeterministicDrawingDetails(sheetParts, language);
    } catch (err) {
      console.error('AI Detailing Error:', err);
      result = generateDeterministicDrawingDetails(sheetParts, language);
    } finally {
      setIsAiLoading(false);
    }
    setAiDetails(withGeometryDims(result, sheetParts));
    setAiDraftKey(key);
    setShowAiModal(true);
  };

  const handleApplyAiDetails = () => {
    if (!aiDetails || aiDraftKey !== sheetKey) return;
    setSheetDetails(sheetKey, detailsFromAi(aiDetails));
    setShowAiModal(false);
    setAiDraftKey(null);
    ping(t12(language, '✨ AI Manufacturing & Tolerance Detailing Applied!', '✨ AI İmalat ve Tolerans Detayları Teknik Resme Uygulandı!'));
  };

  /** Detail every part sheet on its own (sheets that already have details keep them). */
  const handleAutoDetailAllSheets = () => {
    let n = 0;
    for (const p of parts) {
      const key = drawingSheetKey(projectName, p.id);
      if (allSheetDetails[key]?.aiApplied) continue;
      setSheetDetails(key, detailsFromAi(withGeometryDims(generateDeterministicDrawingDetails([p], language), [p])));
      n++;
    }
    if (parts.length > 1 && !allSheetDetails[drawingSheetKey(projectName, 'all')]?.aiApplied) {
      setSheetDetails(drawingSheetKey(projectName, 'all'), detailsFromAi(generateDeterministicDrawingDetails(parts, language)));
      n++;
    }
    setShowAiModal(false);
    setAiDraftKey(null);
    ping(t12f(language, '✨ {n} sheets detailed individually', '✨ {n} pafta ayrı ayrı detaylandırıldı', { n }));
  };

  /* ── Manual editing on the sheet (ISO 129-1 dimensions, notes, symbols) ── */
  const newId = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 5)}`;
  const toSheet = (clientX: number, clientY: number): [number, number] | null => {
    const el = sheetRef.current;
    if (!el) return null;
    const r = el.getBoundingClientRect();
    return [((clientX - r.left) / r.width) * sheetW, ((clientY - r.top) / r.height) * sheetH];
  };
  /** Snap a picked point to the nearest end of a drawn model edge within 6 sheet units. */
  const snapToEdges = (pt: [number, number]): [number, number] => {
    const svg = sheetRef.current?.querySelector('svg');
    if (!svg) return pt;
    let best = pt, bd = 6;
    svg.querySelectorAll('line').forEach((ln) => {
      if (ln.closest('[data-dim]')) return;
      const m = ln.getCTM();
      if (!m) return;
      for (const [xa, ya] of [['x1', 'y1'], ['x2', 'y2']] as const) {
        const q = new DOMPoint(Number(ln.getAttribute(xa)), Number(ln.getAttribute(ya))).matrixTransform(m);
        const d = Math.hypot(q.x - pt[0], q.y - pt[1]);
        if (d < bd) { bd = d; best = [q.x, q.y]; }
      }
    });
    return best;
  };
  const sheetViewScale = () => Number(sheetRef.current?.querySelector('svg')?.getAttribute('data-view-scale')) || 1;

  const onSheetPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (editMode === 'off' || e.button !== 0) return;
    e.stopPropagation();
    const pt = toSheet(e.clientX, e.clientY);
    if (!pt) return;
    if (editMode === 'dim') {
      const s = snapToEdges(pt);
      if (!pickA) {
        setPickA(s);
        ping(t12(language, 'First point picked — click the second point', 'İlk nokta seçildi — ikinci noktaya tıklayın'));
        return;
      }
      const value = Math.hypot(s[0] - pickA[0], s[1] - pickA[1]) / sheetViewScale();
      if (value > 0.05) {
        const id = newId('m');
        const a = pickA;
        updateOverrides((o) => ({ ...o, added: [...o.added, { id, a, b: s, value, offset: 14 }] }));
        setSelectedItem(`manual:${id}`);
      }
      setPickA(null);
      return;
    }
    if (editMode === 'note') {
      const id = newId('n');
      updateOverrides((o) => ({ ...o, notes: [...o.notes, { id, x: pt[0], y: pt[1], text: t12(language, 'Note', 'Not') }] }));
      setSelectedItem(`note:${id}`);
      setEditMode('select');
      return;
    }
    const g = (e.target as Element).closest('[data-dim]') as SVGGElement | null;
    if (!g) { setSelectedItem(null); return; }
    const id = g.getAttribute('data-dim') || '';
    setSelectedItem(id);
    const cur = overrides.dims[id] || {};
    const r = e.currentTarget.getBoundingClientRect();
    itemDragRef.current = { id, el: g, sx: e.clientX, sy: e.clientY, dx0: cur.dx || 0, dy0: cur.dy || 0, k: sheetW / r.width, moved: false };
    try { e.currentTarget.setPointerCapture(e.pointerId); } catch { /* pen / synthetic pointer without capture */ }
  };
  const onSheetPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = itemDragRef.current;
    if (!d) return;
    const dx = (e.clientX - d.sx) * d.k, dy = (e.clientY - d.sy) * d.k;
    if (Math.hypot(dx, dy) > 1) d.moved = true;
    // live preview; the committed offset regenerates the sheet (extension lines stay on the feature)
    const base = d.el.getAttribute('transform') ? [d.dx0, d.dy0] : [0, 0];
    d.el.style.transform = `translate(${base[0] + dx}px, ${base[1] + dy}px)`;
  };
  const onSheetPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const d = itemDragRef.current;
    itemDragRef.current = null;
    if (!d) return;
    if (d.moved) {
      const dx = d.dx0 + (e.clientX - d.sx) * d.k, dy = d.dy0 + (e.clientY - d.sy) * d.k;
      updateOverrides((o) => ({ ...o, dims: { ...o.dims, [d.id]: { ...o.dims[d.id], dx: Math.round(dx * 10) / 10, dy: Math.round(dy * 10) / 10 } } }));
    }
    d.el.style.transform = '';
  };

  // Selection frame drawn into the regenerated sheet (dashed box around the selected item).
  useEffect(() => {
    const svg = sheetRef.current?.querySelector('svg');
    if (!svg) return;
    svg.querySelector('#sel-frame')?.remove();
    if (!selectedItem || editMode === 'off') return;
    const el = [...svg.querySelectorAll('[data-dim]')].find((g) => g.getAttribute('data-dim') === selectedItem) as SVGGraphicsElement | undefined;
    if (!el) return;
    const bb = el.getBBox();
    const m = el.getCTM();
    if (!m) return;
    const p0 = new DOMPoint(bb.x, bb.y).matrixTransform(m), p1 = new DOMPoint(bb.x + bb.width, bb.y + bb.height).matrixTransform(m);
    const r = document.createElementNS('http://www.w3.org/2000/svg', 'rect');
    r.setAttribute('id', 'sel-frame');
    r.setAttribute('x', String(Math.min(p0.x, p1.x) - 3));
    r.setAttribute('y', String(Math.min(p0.y, p1.y) - 3));
    r.setAttribute('width', String(Math.abs(p1.x - p0.x) + 6));
    r.setAttribute('height', String(Math.abs(p1.y - p0.y) + 6));
    r.setAttribute('fill', 'none');
    r.setAttribute('stroke', '#06b6d4');
    r.setAttribute('stroke-width', '0.8');
    r.setAttribute('stroke-dasharray', '3,2');
    r.setAttribute('pointer-events', 'none');
    svg.appendChild(r);
  }, [selectedItem, drawingSvgString, editMode]);

  // Delete / Backspace hides an auto item or removes a manual one.
  useEffect(() => {
    if (!showEditor || !selectedItem) return;
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key !== 'Delete' && ev.key !== 'Backspace') return;
      const t = ev.target as HTMLElement | null;
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.tagName === 'SELECT' || t.isContentEditable)) return;
      const id = selectedItem;
      updateOverrides((o) => (id.startsWith('manual:') || id.startsWith('note:')
        ? { ...o, added: o.added.filter((m) => `manual:${m.id}` !== id), notes: o.notes.filter((n) => `note:${n.id}` !== id) }
        : { ...o, dims: { ...o.dims, [id]: { ...o.dims[id], hidden: true } } }));
      setSelectedItem(null);
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [showEditor, selectedItem, updateOverrides]);

  /** Labels of the sheet items for the editor (same ids as on the sheet). */
  const itemLabels = useMemo(() => {
    const out: Record<string, string> = {};
    for (const d of sheetSpec?.dims || []) out[d.id] = `${d.feature}: ${d.label}`;
    for (const c of sheetSpec?.callouts || []) out[c.id] = `${c.feature}: ${c.lines[0]}`;
    for (const od of sheetSpec?.ordinates || []) out[od.id] = od.feature;
    out['overall-x'] = t12(language, 'Overall width', 'Toplam genişlik');
    out['overall-y'] = t12(language, 'Overall height', 'Toplam yükseklik');
    out['overall-z'] = t12(language, 'Overall depth', 'Toplam derinlik');
    out['flat-view'] = t12(language, 'Flat pattern view', 'Açınım görünüşü');
    out['bend-table'] = t12(language, 'Bend table', 'Büküm tablosu');
    for (const w of effectiveOverrides.annotations.welds) out[`weld:${w.id}`] = `${t12(language, 'Weld', 'Kaynak')} ${w.process}`;
    for (const s of effectiveOverrides.annotations.surfaces) out[`surf:${s.id}`] = s.value;
    return out;
  }, [sheetSpec, effectiveOverrides, language]);

  /**
   * AeGiS dimension plan: the AI picks views, sides and ISO 286 classes for the real features;
   * the answer is validated against the feature list. No connection / unusable answer → rules.
   */
  const handleAiPlan = async () => {
    if (!sheetSpec || sheetSpec.dims.length === 0) {
      updateOverrides((o) => ({ ...o, plan: rulesPlan() }));
      ping(t12(language, 'No feature dimensions to plan — rule-based placement', 'Planlanacak özellik ölçüsü yok — kural tabanlı yerleşim'));
      return;
    }
    setPlanBusy(true);
    // a provider that never answers (e.g. waiting for a sign-in) must not block the sheet
    const ac = new AbortController();
    const timer = window.setTimeout(() => ac.abort(), 30000);
    try {
      const ans = await Promise.race([
        askCopilot({
          query: buildDimensionPlanPrompt(sheetSpec, activeParts[0]?.name || 'part', language),
          history: [], language, pathname: '/design-studio', signal: ac.signal,
        }),
        new Promise<never>((_, reject) => ac.signal.addEventListener('abort', () => reject(new Error('timeout')))),
      ]);
      const plan = validateDimensionPlan(ans.answer, sheetSpec);
      updateOverrides((o) => ({ ...o, plan: plan ?? rulesPlan() }));
      ping(plan
        ? t12(language, 'AI dimension plan applied', 'AI ölçü planı uygulandı')
        : t12(language, 'AI answer was not usable — rule-based placement kept', 'AI yanıtı kullanılamadı — kural tabanlı yerleşim korundu'));
    } catch {
      updateOverrides((o) => ({ ...o, plan: rulesPlan() }));
      ping(t12(language, 'No AI connection — rule-based placement', 'AI bağlantısı yok — kural tabanlı yerleşim'));
    } finally {
      window.clearTimeout(timer);
      setPlanBusy(false);
    }
  };

  /** Every sheet (assembly + each part) with its own details and drawing number, one print job. */
  const handleBatchPdf = () => {
    const common: Partial<DrawingSheetConfig> = {
      sheetSize, orientation, viewOrientation, projection, projectName: projectName || 'ALUCALC_PROJECT', templateStyle, colorTheme, lang: language,
      date: new Date().toISOString().split('T')[0],
    };
    const sheets: Parameters<typeof generateBatchDrawingsHTML>[0] = [];
    if (parts.length > 1) {
      sheets.push({
        target: parts, massProps: sheetMassProperties(parts),
        config: { ...common, ...sheetConfigFor('all', parts), partName: 'ASSEMBLY', showBomTable: true },
      });
    }
    for (const p of parts) {
      const config: Partial<DrawingSheetConfig> = {
        ...common, ...sheetConfigFor(p.id, [p]), partName: p.name || 'PART',
        showSectionView: (p.holes?.length ?? 0) > 0 || (p.cuts?.length ?? 0) > 0 || ['gear-blank', 'tube', 'pulley', 'bearing-race'].includes(p.kind) || undefined,
      };
      const massProps = sheetMassProperties([p]);
      sheets.push({ target: [p], massProps, config });
      // sheet-metal part whose flat pattern went to sheet 2/2: print that sheet right after it
      if (isSheetMetalPart(p)) {
        const flatOn = config.overrides?.sheetMetal?.flatOn ?? 'auto';
        const second = flatOn === 'second' || (flatOn === 'auto' && /data-flat-sheet="2"/.test(generateTechnicalDrawingSVG([p], massProps, config)));
        if (second) sheets.push({ target: [p], massProps, config: { ...config, sheetRole: 'flat' } });
      }
    }
    const html = generateBatchDrawingsHTML(sheets, `${projectName || 'ALUCALC'} — ${t12(language, 'Drawing set', 'Resim seti')}`);
    const w = window.open('', '_blank');
    if (w) {
      w.document.write(html);
      w.document.close();
    }
  };

  const handleDownloadSVG = () => {
    if (!drawingSvgString) return;
    // Shops file drawings under their drawing number (e.g. 262516-MAK-155615.svg).
    const filename = `${drawingNumber.replace(/[\\/:*?"<>|\s]+/g, '_')}.svg`;
    downloadFile(drawingSvgString, filename, 'image/svg+xml');
    ping(t12(language, 'Technical Drawing SVG exported', 'Teknik Resim SVG olarak indirildi'));
  };

  /** Regenerates the current sheet with paper (classic) colours for DXF and print. */
  const buildPaperSvg = (): string => {
    const config: Partial<DrawingSheetConfig> = {
      sheetSize, orientation, viewOrientation,
      revisions: cleanRevisions(sheetDetails?.revisions),
      projection, scale: drawingScale,
      projectName: projectName || 'ALUCALC_PROJECT',
      partName: targetPartId === 'all' ? (parts.length > 1 ? 'ASSEMBLY' : parts[0]?.name || 'PART') : activeParts[0]?.name || 'PART',
      ...sheetTitleBlockConfig(sheetDetails, titleDefaultsFor(isSinglePartSheet ? activeParts[0] : null)),
      drawingNumber,
      showSectionView: hasInternalFeatures || undefined,
      overrides: effectiveOverrides,
      sheetRole: sheetPage === 2 ? 'flat' : undefined,
      date: new Date().toISOString().split('T')[0],
      templateStyle,
      colorTheme: 'classic',
      lang: language,
      showBomTable: targetPartId === 'all' && parts.length > 1,
      showBalloons: showBalloons && targetPartId === 'all' && parts.length > 1,
    };
    try { return generateTechnicalDrawingSVG(activeParts, massProps, config); } catch (err) { console.error('Paper SVG generation failed:', err); return ''; }
  };

  const handleDownloadDXF = () => {
    const svg = buildPaperSvg();
    if (!svg) return;
    try {
      const result = sheetSvgToDxf(svg);
      downloadFile(result.dxf, drawingNumber.replace(/[\\/:*?"<>|\s]+/g, '_') + '.dxf', 'application/dxf');
      const base = t12(language, 'Technical Drawing DXF exported', 'Teknik Resim DXF olarak indirildi');
      ping(result.warnings.length
        ? base + ' — ' + t12f(language, '{n} warnings', '{n} uyarı', { n: result.warnings.length })
        : base);
    } catch (err) {
      console.error('DXF export failed:', err);
      ping(t12(language, 'DXF export failed', 'DXF dışa aktarma başarısız'));
    }
  };

  /** Half-section toggle (ISO 128-44); keeps the current cutting-plane offset. */
  const toggleHalfSection = () => {
    const autoOffset = Number(drawingSvgString.match(/data-section-offset="(-?[\d.]+)"/)?.[1] || 0);
    updateOverrides((o) => {
      const cur = o.section ?? { offset: autoOffset };
      return { ...o, section: { ...cur, half: !cur.half } };
    });
  };

  const updateRevisions = (fn: (rows: RevisionRow[]) => RevisionRow[]) =>
    setSheetDetails(sheetKey, { revisions: fn(sheetDetails?.revisions || []) });

  const handlePrint = () => {
    const paperSvg = buildPaperSvg();
    if (!paperSvg) return;
    const { paperW, paperH } = geo;
    const printWindow = window.open('', '_blank');
    if (printWindow) {
      printWindow.document.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <title>${drawingNumber} - ${projectName} (${t12(language, 'Print at 100 % / Actual size for true scale', '%100 / Gerçek boyut ile yazdırın (ölçek doğru olur)')})</title>
            <style>
              @page { size: ${paperW}mm ${paperH}mm; margin: 0 }
              html, body { margin: 0; padding: 0; background: white; }
              svg { width: ${paperW}mm !important; height: ${paperH}mm !important; display: block; }
            </style>
          </head>
          <body>
            ${paperSvg}
            <script>
              window.onload = function() { window.print(); window.close(); }
            </script>
          </body>
        </html>
      `);
      printWindow.document.close();
    }
  };

  return (
    <div className="relative flex h-full w-full flex-col overflow-hidden bg-[var(--bg-0)] text-[var(--ink)] select-none font-mono">
      {/* ─── WORKBENCH SUB-HEADER BAR ─── */}
      <Slot region="ribbon" className="flex min-h-10 flex-wrap items-center justify-between gap-x-2 gap-y-1 border-b border-[var(--line)] bg-[var(--bg-1)] px-3 py-1 shrink-0 z-30" hostedClassName="region-ribbon-flat flex min-w-0 flex-1 flex-wrap items-center justify-between gap-x-2 gap-y-1">
        {/* Left: mode switch + primary sheet controls (wraps, never clips) */}
        <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
          <div className="flex items-center gap-1.5 p-0.5 rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)]">
            <button
              onClick={() => setViewMode('blueprint')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-s)] text-[10px] font-bold transition-all cursor-pointer ${
                viewMode === 'blueprint'
                  ? 'bg-[var(--cyan)] text-[var(--accent-ink)] shadow-sm'
                  : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
              }`}
            >
              <FileText size={12} />
              <span>{t12(language, 'ISO 128 BLUEPRINT', '2D TEKNİK RESİM')}</span>
            </button>

            <button
              onClick={() => setViewMode('cad2d')}
              className={`flex items-center gap-1 px-2.5 py-1 rounded-[var(--radius-s)] text-[10px] font-bold transition-all cursor-pointer ${
                viewMode === 'cad2d'
                  ? 'bg-[var(--cyan)] text-[var(--accent-ink)] shadow-sm'
                  : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
              }`}
            >
              <Pencil size={12} />
              <span>{t12(language, '2D ALUCAD DRAFTING', '2D PARAMETRİK ÇİZİM')}</span>
            </button>
          </div>

        {viewMode === 'blueprint' && (<>
            {/* Target Selector */}
            <select
              value={targetPartId}
              onChange={(e) => setTargetPartId(e.target.value)}
              className="bg-[var(--bg-0)] border border-[var(--line)] rounded-[var(--radius-s)] px-2 py-1 text-[10px] text-[var(--ink)] font-bold outline-none cursor-pointer"
            >
              <option value="all">🏢 {t12f(language, 'Full Assembly ({n})', 'Tüm Montaj ({n} Parça)', { n: parts.length })}</option>
              {parts.map((p, idx) => (
                <option key={p.id} value={p.id}>
                  🧩 {p.name || `Parça ${idx + 1}`}
                </option>
              ))}
            </select>

            {/* Sheet Size */}
            <div className="flex items-center bg-[var(--bg-0)] border border-[var(--line)] rounded-[var(--radius-s)] p-0.5">
              {(['A4', 'A3', 'A2', 'A1', 'A0'] as const).map((sz) => (
                <button
                  key={sz}
                  onClick={() => setSheetSize(sz)}
                  className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold ${
                    sheetSize === sz ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {sz}
                </button>
              ))}
            </div>

            {/* View Projection Scale */}
            <div className="flex items-center bg-[var(--bg-0)] border border-[var(--line)] rounded-[var(--radius-s)] px-1.5 py-0.5 gap-1">
              <span className="text-[9px] text-[var(--muted)] font-bold">{t12(language, 'Scale:', 'Ölçek:')}</span>
              <select
                value={drawingScale}
                onChange={(e) => setDrawingScale(Number(e.target.value))}
                className="bg-transparent text-[9.5px] text-[var(--cyan)] font-bold outline-none cursor-pointer"
                title={t12(language, 'Drawing Projection Scale', 'Teknik Resim Görünüş Ölçeği')}
              >
                {/* ISO 5455 scales; a scale that does not fit the sheet falls back to Auto and the title block shows the real one. */}
                <option value={0} className="bg-[var(--bg-1)] text-[var(--ink)]">{t12(language, 'Auto (ISO 5455)', 'Otomatik (ISO 5455)')}</option>
                {[5, 2, 1, 0.5, 0.4, 0.2, 0.1, 0.05].map((s) => (
                  <option key={s} value={s} className="bg-[var(--bg-1)] text-[var(--ink)]">{formatDrawingScale(s)}</option>
                ))}
              </select>
            </div>

            {/* Sheet setup menu: orientation + projection */}
            <DrawingToolbarMenu
              ariaLabel={t12(language, 'Sheet setup: orientation and projection', 'Pafta düzeni: yön ve izdüşüm')}
              label={t12(language, 'Layout', 'Düzen')}
              icon={<SlidersHorizontal size={11} />}
              width={300}
            >
            {/* Orientation */}
            <div className="flex items-center bg-[var(--bg-0)] border border-[var(--line)] rounded-[var(--radius-s)] p-0.5">
              {(['landscape', 'portrait'] as const).map((o) => (
                <button
                  key={o}
                  type="button"
                  onClick={() => setOrientation(o)}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold cursor-pointer ${orientation === o ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--muted)] hover:text-[var(--ink)]'}`}
                >
                  {o === 'landscape' ? t12(language, 'Landscape', 'Yatay') : t12(language, 'Portrait', 'Dikey')}
                </button>
              ))}
            </div>

            {/* Projection Angle */}
            <div className="flex items-center bg-[var(--bg-0)] border border-[var(--line)] rounded-[var(--radius-s)] p-0.5">
              <button
                onClick={() => setProjection('first-angle')}
                className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                  projection === 'first-angle' ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
                title="1st Angle Projection (ISO / European Standard)"
              >
                {t12(language, '1st angle (ISO)', '1. Açı (ISO)')}
              </button>
              <button
                onClick={() => setProjection('third-angle')}
                className={`px-1.5 py-0.5 rounded text-[9px] font-bold ${
                  projection === 'third-angle' ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                }`}
                title="3rd Angle Projection (ASME / US Standard)"
              >
                {t12(language, '3rd angle (ASME)', '3. Açı (ASME)')}
              </button>
            </div>

            </DrawingToolbarMenu>

            {/* Appearance menu: colour theme */}
            <DrawingToolbarMenu
              ariaLabel={t12(language, 'Appearance: drawing colour theme', 'Görünüm: resim renk teması')}
              label={t12(language, 'Appearance', 'Görünüm')}
              width={220}
            >
            {/* Theme */}
            <div className="flex items-center bg-[var(--bg-0)] border border-[var(--line)] rounded-[var(--radius-s)] p-0.5">
              {(['blueprint', 'classic', 'dark'] as const).map((th) => (
                <button
                  key={th}
                  onClick={() => setColorTheme(th)}
                  className={`px-1.5 py-0.5 rounded text-[9px] font-bold capitalize ${
                    colorTheme === th ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--muted)] hover:text-[var(--ink)]'
                  }`}
                >
                  {th === 'blueprint' ? 'Mavi' : th === 'classic' ? 'Beyaz' : 'Koyu'}
                </button>
              ))}
            </div>

            </DrawingToolbarMenu>

            {/* Document menu: drawing number */}
            <DrawingToolbarMenu
              ariaLabel={t12(language, 'Document: drawing number', 'Doküman: resim numarası')}
              label={t12(language, 'Drawing no.', 'Resim no.')}
              width={340}
            >
            {/* Drawing number (Settings → Reports & branding numbering template) */}
            <div className="flex items-center bg-[var(--bg-0)] border border-[var(--line)] rounded-[var(--radius-s)] px-1.5 py-0.5 gap-1">
              <span className="text-[9px] text-[var(--muted)] font-bold">{t12(language, 'No:', 'Resim No:')}</span>
              {usesDept && !assignedNumber && (
                <select
                  value={deptCode}
                  onChange={(e) => setDocDept(e.target.value)}
                  className="bg-transparent text-[9.5px] text-[var(--ink)] font-bold font-mono outline-none cursor-pointer"
                  title={t12(language, 'Department / part group', 'Bölüm / parça grubu')}
                >
                  {brand.departments.map((d) => (
                    <option key={d.code} value={d.code} className="bg-[var(--bg-1)] text-[var(--ink)]">
                      {d.code}{d.name ? ` · ${d.name}` : ''}
                    </option>
                  ))}
                </select>
              )}
              <input
                value={assignedNumber ?? ''}
                placeholder={drawingNumber}
                onChange={(e) => setAssignedDocumentNumber(numberKey, e.target.value)}
                spellCheck={false}
                className={`w-[132px] bg-transparent text-[9.5px] font-bold font-mono outline-none ${assignedNumber ? 'text-[var(--cyan)]' : 'text-[var(--alu-dim)] placeholder:text-[var(--alu-dim)]'}`}
                title={assignedNumber
                  ? t12(language, 'Number assigned to this drawing (editable)', 'Bu resme atanmış numara (düzenlenebilir)')
                  : t12(language, 'Next free number — not reserved yet', 'Sıradaki boş numara — henüz ayrılmadı')}
              />
              {!assignedNumber && (
                <button
                  type="button"
                  onClick={() => ping(`${t12(language, 'Assigned', 'Atandı')}: ${assignDocumentNumber(numberKey, { dept: deptCode })}`)}
                  className="px-1.5 py-0.5 rounded text-[9px] font-bold bg-[var(--cyan)] text-[var(--accent-ink)] cursor-pointer"
                  title={t12(language, 'Reserve this number for the drawing', 'Bu numarayı resme ayır')}
                >
                  {t12(language, 'Assign', 'Ata')}
                </button>
              )}
            </div>
            </DrawingToolbarMenu>
        </>)}
        </div>

        {/* Right: view, edit, AI and export (wraps, never clips) */}
        <div className="ml-auto flex min-w-0 flex-wrap items-center justify-end gap-1.5">
          {viewMode === 'blueprint' && (
            <>
              {/* Zoom & Fit controls */}
              <div className="flex items-center bg-[var(--bg-0)] border border-[var(--line)] rounded-[var(--radius-s)] p-0.5 mr-1 gap-0.5">
                <button
                  onClick={handleZoomOut}
                  className="p-1 text-[var(--muted)] hover:text-[var(--ink)] rounded hover:bg-white/5 cursor-pointer"
                  title={t12(language, 'Zoom Out', 'Uzaklaş (-)')}
                >
                  <ZoomOut size={12} />
                </button>
                <button
                  onClick={fitToScreen}
                  className="px-1.5 py-0.5 text-[9px] text-[var(--cyan)] font-bold hover:bg-cyan-500/10 rounded cursor-pointer"
                  title={t12(language, 'Click to fit to screen', 'Ekrana Sığdır')}
                >
                  {Math.round(zoom * 100)}%
                </button>
                <button
                  onClick={handleZoomIn}
                  className="p-1 text-[var(--muted)] hover:text-[var(--ink)] rounded hover:bg-white/5 cursor-pointer"
                  title={t12(language, 'Zoom In', 'Yakınlaş (+)')}
                >
                  <ZoomIn size={12} />
                </button>
                <button
                  onClick={fitToScreen}
                  className="p-1 text-[var(--muted)] hover:text-[var(--cyan)] rounded hover:bg-white/5 cursor-pointer"
                  title={t12(language, 'Fit to Screen (Double Click Canvas)', 'Ekrana Sığdır (Çift Tık)')}
                >
                  <Maximize2 size={12} />
                </button>
                <button
                  onClick={setActualSize}
                  className="px-1 text-[9px] text-[var(--muted)] hover:text-[var(--ink)] rounded hover:bg-white/5 font-bold cursor-pointer"
                  title={t12(language, '1:1 Actual Size', '1:1 Gerçek Boyut')}
                >
                  1:1
                </button>
              </div>

              {/* Balloons Toggle (Assembly mode only) */}
              {targetPartId === 'all' && parts.length > 1 && (
                <button
                  onClick={() => setShowBalloons(!showBalloons)}
                  className={`px-2 py-1 rounded-[var(--radius-s)] border text-[9.5px] font-bold flex items-center gap-1 cursor-pointer transition-all ${
                    showBalloons
                      ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300'
                      : 'bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border-[var(--line)] text-[var(--muted)]'
                  }`}
                  title={t12(language, 'Toggle BOM Item Balloons on Isometric View', 'İzometrik Görünüşte Parça Poz Numarası Balonlarını Aç/Kapat')}
                >
                  <Tag size={11} className={showBalloons ? 'text-cyan-400' : 'text-[var(--muted)]'} />
                  <span>{showBalloons ? t12(language, 'Balloons: ON', 'Balonlar: Açık') : t12(language, 'Balloons: OFF', 'Balonlar: Kapalı')}</span>
                </button>
              )}

              <button
                type="button"
                onClick={() => setShowSheetOpts((v) => !v)}
                aria-expanded={showSheetOpts}
                className={`px-2 py-1 rounded-[var(--radius-s)] border text-[9.5px] font-bold flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${showSheetOpts ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--ink)]' : 'border-[var(--line)] bg-[var(--bg-2)] text-[var(--alu)]'}`}
                title={t12(language, 'Sheet options: section, view orientation, revisions', 'Pafta seçenekleri: kesit, görünüş yönü, revizyonlar')}
              >
                <SlidersHorizontal size={11} />
                <span>{t12(language, 'Sheet', 'Pafta')}</span>
              </button>

              <button
                type="button"
                onClick={() => { const next = !showEditor; setShowEditor(next); setEditMode(next ? 'select' : 'off'); }}
                className={`px-2 py-1 rounded-[var(--radius-s)] border text-[9.5px] font-bold flex items-center gap-1 cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${showEditor ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--ink)]' : 'border-[var(--line)] bg-[var(--bg-2)] text-[var(--alu)]'}`}
                title={t12(language, 'Edit dimensions, notes, surface, weld and heat-treatment data', 'Ölçüleri, notları, yüzey, kaynak ve ısıl işlem bilgilerini düzenle')}
              >
                <Edit3 size={11} />
                <span>{t12(language, 'Edit drawing', 'Resmi düzenle')}</span>
              </button>

              {(sheetPage === 2 || /data-flat-sheet="2"/.test(drawingSvgString)) && (
                <div className="flex items-center rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-0.5" role="group" aria-label={t12(language, 'Sheet', 'Pafta')}>
                  {([1, 2] as const).map((pg) => (
                    <button
                      key={pg}
                      type="button"
                      onClick={() => { setSheetPage(pg); setSelectedItem(null); }}
                      className={`px-1.5 py-0.5 rounded text-[9.5px] font-bold cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)] ${sheetPage === pg ? 'bg-[var(--cyan)] text-[var(--accent-ink)]' : 'text-[var(--alu)] hover:text-[var(--ink)]'}`}
                      title={pg === 2 ? t12(language, 'Flat pattern and bend table', 'Açınım ve büküm tablosu') : undefined}
                    >
                      {pg === 1 ? '1/2' : `2/2 · ${t12(language, 'Flat pattern', 'Açınım')}`}
                    </button>
                  ))}
                </div>
              )}

              {/* ✨ AI Auto-Detailing & Smart Dimensions Button */}
              <button
                onClick={() => handleOpenAiModal(false)}
                disabled={isAiLoading}
                className="px-2.5 py-1 rounded-[var(--radius-s)] bg-gradient-to-r from-cyan-500/20 to-blue-600/30 hover:from-cyan-500/30 hover:to-blue-600/40 border border-cyan-400 text-cyan-300 text-[9.5px] font-bold flex items-center gap-1.5 cursor-pointer shadow-sm transition-all"
                title={t12(language, 'AI Auto-Dimension & Engineering Detailing (Material, Heat Treatment, Roughness, Tolerances)', 'Yapay Zeka Otomatik Ölçülendirme ve İmalat Detayları')}
              >
                <Sparkles size={12} className={isAiLoading ? 'animate-spin text-cyan-400' : 'animate-pulse text-cyan-400'} />
                <span>{isAiLoading ? t12(language, 'AI Analyzing...', 'AI Analiz Ediyor...') : t12(language, '✨ AI AUTO-DETAIL', '✨ AI AKILLI TEKNİK RESİM')}</span>
              </button>



              <button
                onClick={handlePrint}
                className="px-2 py-1 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-[var(--ink)] text-[9.5px] font-bold flex items-center gap-1 cursor-pointer"
                title={t12(language, 'Print or save as PDF — print at 100 % / Actual size for true scale', 'Yazdır veya PDF kaydet — doğru ölçek için %100 / Gerçek boyut')}
              >
                <Printer size={11} className="text-cyan-400" />
                <span>PDF</span>
              </button>

              <DrawingToolbarMenu
                ariaLabel={t12(language, 'More export formats', 'Diğer dışa aktarma biçimleri')}
                label={t12(language, 'Export', 'Dışa aktar')}
                icon={<Download size={11} className="text-[var(--cyan)]" />}
                closeOnAction
                width={190}
              >
              <button
                onClick={handleDownloadSVG}
                className="w-full justify-start px-2 py-1.5 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-[var(--ink)] text-[9.5px] font-bold flex items-center gap-1 cursor-pointer"
                title="Download Technical Drawing SVG"
              >
                <Download size={11} className="text-purple-400" />
                <span>SVG</span>
              </button>
              <button
                onClick={handleDownloadDXF}
                className="w-full justify-start px-2 py-1.5 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-[var(--ink)] text-[9.5px] font-bold flex items-center gap-1 cursor-pointer"
                title={t12(language, 'Download DXF (ISO 128 layers, paper mm 1:1)', 'DXF indir (ISO 128 katmanları, kağıt mm 1:1)')}
              >
                <Download size={11} className="text-[var(--cyan)]" />
                <span>DXF</span>
              </button>
              {parts.length > 1 && (
                <button
                  onClick={handleBatchPdf}
                  className="w-full justify-start px-2 py-1.5 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-[var(--ink)] text-[9.5px] font-bold flex items-center gap-1 cursor-pointer"
                  title={t12(language, 'All sheets (assembly + every part) with their own details, one PDF', 'Tüm paftalar (montaj + her parça) kendi detaylarıyla, tek PDF')}
                >
                  <Printer size={11} className="text-[var(--cyan)]" />
                  <span>{t12(language, 'All sheets', 'Tüm paftalar')}</span>
                </button>
              )}
              </DrawingToolbarMenu>
            </>
          )}

        </div>
      </Slot>

      {/* Sheet options: half section, view orientation, revisions */}
      {viewMode === 'blueprint' && showSheetOpts && (
        <div className="absolute right-3 top-12 z-40 flex max-h-[70vh] w-[min(380px,calc(100%-24px))] flex-col gap-3 overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[10px] text-[var(--ink)] shadow-2xl">
          <div className="flex items-center justify-between">
            <span className="font-bold uppercase tracking-wider text-[var(--muted)]">{t12(language, 'Sheet options', 'Pafta seçenekleri')}</span>
            <button type="button" onClick={() => setShowSheetOpts(false)} className="cursor-pointer rounded p-0.5 text-[var(--muted)] hover:text-[var(--ink)]" aria-label={t12(language, 'Close', 'Kapat')}>
              <X size={13} />
            </button>
          </div>

          <label className="flex cursor-pointer items-center justify-between gap-2">
            <span title={t12(language, 'ISO 128-44: one half of a symmetric view in section, the other half as a view', 'ISO 128-44: simetrik görünüşün yarısı kesit, yarısı görünüş')}>
              {t12(language, 'Half section', 'Yarım kesit')}
            </span>
            <input type="checkbox" className="accent-[var(--cyan)]" checked={!!overrides.section?.half} onChange={toggleHalfSection} />
          </label>

          <label className="flex items-center justify-between gap-2">
            <span>{t12(language, 'View orientation', 'Görünüş yönü')}</span>
            <select
              value={viewOrientation}
              onChange={(e) => setViewOrientation(e.target.value as 'auto' | 'model')}
              className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-1.5 py-1 text-[var(--ink)] font-mono text-[9.5px] outline-none focus:border-[var(--cyan)] min-w-0 cursor-pointer"
            >
              <option value="auto">{t12(language, 'Auto (shaft horizontal)', 'Otomatik (mil yatay)')}</option>
              <option value="model">{t12(language, 'As modelled', 'Modellendiği gibi')}</option>
            </select>
          </label>

          <div className="flex flex-col gap-1.5">
            <div className="flex items-center justify-between">
              <span className="font-bold">{t12(language, 'Revisions', 'Revizyonlar')}</span>
              <button
                type="button"
                onClick={() => updateRevisions((r) => [...r, { rev: String.fromCharCode(65 + Math.min(r.length, 25)), date: new Date().toISOString().split('T')[0], description: '', by: '' }])}
                className="flex cursor-pointer items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-0.5 font-bold hover:bg-[var(--bg-3)]"
              >
                <Plus size={10} />
                <span>{t12(language, 'Add revision', 'Revizyon ekle')}</span>
              </button>
            </div>
            {(sheetDetails?.revisions || []).map((r, i) => (
              <div key={i} className="grid grid-cols-[34px_86px_1fr_44px_20px] items-center gap-1">
                <input value={r.rev} aria-label="Rev" onChange={(e) => updateRevisions((rows) => rows.map((x, j) => (j === i ? { ...x, rev: e.target.value } : x)))} className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-1.5 py-1 text-[var(--ink)] font-mono text-[9.5px] outline-none focus:border-[var(--cyan)] min-w-0" />
                <input value={r.date} aria-label={t12(language, 'Date', 'Tarih')} onChange={(e) => updateRevisions((rows) => rows.map((x, j) => (j === i ? { ...x, date: e.target.value } : x)))} className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-1.5 py-1 text-[var(--ink)] font-mono text-[9.5px] outline-none focus:border-[var(--cyan)] min-w-0" />
                <input value={r.description} placeholder={t12(language, 'Description', 'Açıklama')} aria-label={t12(language, 'Description', 'Açıklama')} onChange={(e) => updateRevisions((rows) => rows.map((x, j) => (j === i ? { ...x, description: e.target.value } : x)))} className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-1.5 py-1 text-[var(--ink)] font-mono text-[9.5px] outline-none focus:border-[var(--cyan)] min-w-0" />
                <input value={r.by ?? ''} placeholder={t12(language, 'By', 'Yapan')} aria-label={t12(language, 'By', 'Yapan')} onChange={(e) => updateRevisions((rows) => rows.map((x, j) => (j === i ? { ...x, by: e.target.value } : x)))} className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-1.5 py-1 text-[var(--ink)] font-mono text-[9.5px] outline-none focus:border-[var(--cyan)] min-w-0" />
                <button type="button" onClick={() => updateRevisions((rows) => rows.filter((_, j) => j !== i))} className="cursor-pointer text-[var(--muted)] hover:text-[var(--warn)]" aria-label={t12(language, 'Remove', 'Kaldır')}>
                  <X size={12} />
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Toast Alert */}
      {toastMsg && (
        <div className="absolute top-12 left-1/2 -translate-x-1/2 z-50 px-4 py-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] text-[var(--accent-ink)] font-bold text-xs shadow-2xl flex items-center gap-2 animate-in fade-in">
          <Check size={14} />
          <span>{toastMsg}</span>
        </div>
      )}

      {/* ─── WORKBENCH CANVAS CONTENT ─── */}
      <div className="flex-1 min-h-0 relative overflow-hidden">
        {viewMode === 'blueprint' && showEditor && (
          <Slot region="right" className="absolute right-0 top-0 bottom-0 z-30 flex" hostedClassName="region-fit flex h-full min-h-0 flex-col">
            <DrawingEditPanel
              language={language}
              overrides={effectiveOverrides}
              update={updateOverrides}
              mode={editMode}
              setMode={(m) => { setEditMode(m); setPickA(null); }}
              selectedId={selectedItem}
              setSelectedId={setSelectedItem}
              labels={itemLabels}
              sectionHalf={Number(drawingSvgString.match(/data-section-half="([\d.]+)"/)?.[1] || 0)}
              sheetMetal={isSinglePartSheet && isSheetMetalPart(activeParts[0])}
              aiBusy={planBusy}
              onAiPlan={handleAiPlan}
              onClose={() => { setShowEditor(false); setEditMode('off'); setSelectedItem(null); }}
            />
          </Slot>
        )}
        {viewMode === 'blueprint' ? (
          <div
            ref={containerRef}
            onMouseDown={handleMouseDown}
            onMouseMove={handleMouseMove}
            onMouseUp={handleMouseUp}
            onTouchStart={handleTouchStart}
            onTouchMove={handleTouchMove}
            onTouchEnd={handleTouchEnd}
            onDoubleClick={fitToScreen}
            className={`w-full h-full relative overflow-hidden bg-[var(--bg-0)] select-none ${
              isDragging ? 'cursor-grabbing' : 'cursor-grab'
            }`}
          >
            {parts.length === 0 ? (
              <div className="flex h-full w-full items-center justify-center text-center text-[var(--muted)] text-xs">
                {t12(language, 'No 3D parts to generate drawing from.', 'Teknik resim oluşturmak için sahnede en az 1 parça olmalıdır.')}
              </div>
            ) : (
              <div
                style={{
                  width: `${sheetW}px`,
                  height: `${sheetH}px`,
                  transform: `translate3d(${pan.x}px, ${pan.y}px, 0) scale(${zoom})`,
                  transformOrigin: '0 0',
                  boxShadow: '0 25px 70px -15px rgba(0, 0, 0, 0.9), 0 0 0 1px rgba(255, 255, 255, 0.12)',
                  transition: isDragging ? 'none' : 'transform 0.08s ease-out',
                }}
                ref={sheetRef}
                onPointerDown={onSheetPointerDown}
                onPointerMove={onSheetPointerMove}
                onPointerUp={onSheetPointerUp}
                className={`absolute top-0 left-0 rounded-sm bg-white overflow-hidden ${editMode === 'off' ? 'pointer-events-none' : editMode === 'select' ? 'cursor-pointer [&_[data-dim]]:cursor-move' : 'cursor-crosshair'}`}
                dangerouslySetInnerHTML={{ __html: drawingSvgString }}
              />
            )}

            {/* Floating Navigation HUD at bottom right */}
            <div className="absolute bottom-3 right-3 z-20 flex items-center gap-1.5 bg-[var(--bg-1)]/90 border border-[var(--line)] px-2 py-1 rounded-[var(--radius-s)] text-[10px] text-[var(--ink)] shadow-2xl">
              <button
                onClick={handleZoomOut}
                className="p-1 hover:text-[var(--ink)] hover:bg-white/10 rounded cursor-pointer"
                title={t12(language, 'Zoom Out', 'Uzaklaş (-)')}
              >
                <ZoomOut size={13} />
              </button>

              <button
                onClick={fitToScreen}
                className="px-1.5 py-0.5 font-bold text-[var(--cyan)] hover:bg-cyan-500/10 rounded transition-colors cursor-pointer"
                title={t12(language, 'Click to fit to screen', 'Ekrana Sığdır')}
              >
                {Math.round(zoom * 100)}%
              </button>

              <button
                onClick={handleZoomIn}
                className="p-1 hover:text-[var(--ink)] hover:bg-white/10 rounded cursor-pointer"
                title={t12(language, 'Zoom In', 'Yakınlaş (+)')}
              >
                <ZoomIn size={13} />
              </button>

              <div className="h-3 w-[1px] bg-[var(--line)] mx-0.5" />

              <button
                onClick={fitToScreen}
                className="p-1 hover:text-[var(--ink)] hover:bg-white/10 rounded flex items-center gap-1 text-[9.5px] font-bold cursor-pointer"
                title={t12(language, 'Fit to Screen (Double Click Canvas)', 'Ekrana Sığdır (Çift Tık)')}
              >
                <Maximize2 size={12} />
                <span>{t12(language, 'Fit', 'Sığdır')}</span>
              </button>

              <button
                onClick={fitToWidth}
                className="p-1 hover:text-[var(--ink)] hover:bg-white/10 rounded text-[9.5px] font-bold cursor-pointer"
                title={t12(language, 'Fit to Width', 'Genişliğe Sığdır')}
              >
                {t12(language, 'Width', 'Genişlik')}
              </button>

              <button
                onClick={setActualSize}
                className="p-1 hover:text-[var(--ink)] hover:bg-white/10 rounded text-[9.5px] font-bold cursor-pointer"
                title={t12(language, '1:1 Actual Size', '1:1 Boyut')}
              >
                1:1
              </button>
            </div>

            {/* Quick helper badge at bottom left */}
            <div className="hidden md:flex absolute bottom-3 left-3 z-10 items-center gap-2 px-2.5 py-1 rounded-[var(--radius-s)] bg-black/70 border border-white/10 text-[9.5px] text-[var(--ink)] pointer-events-none">
              <span className="text-[var(--cyan)] font-bold">💡 {t12(language, 'Tip:', 'İpucu:')}</span>
              <span>{t12(language, 'Mouse wheel to zoom • Drag to pan • Double-click to fit', 'Tekerlek ile Yakınlaş • Sürükle: Kaydır • Çift Tık: Sığdır')}</span>
            </div>
          </div>
        ) : (
          <div className="w-full h-full relative">
            <AluCAD />
          </div>
        )}
      </div>
      {/* ─── AI TECHNICAL DETAILING REVIEW MODAL ─── */}
      {showAiModal && aiDetails && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-xs p-4 animate-in fade-in">
          <div className="relative w-full max-w-2xl rounded-[var(--radius-m)] border border-cyan-500/40 bg-[var(--bg-1)] p-5 shadow-2xl flex flex-col gap-4 max-h-[90vh] overflow-y-auto">
            {/* Modal Header */}
            <div className="flex items-center justify-between border-b border-[var(--line)] pb-3">
              <div className="flex items-center gap-2">
                <div className="p-1.5 rounded-md bg-cyan-500/20 border border-cyan-400 text-cyan-300">
                  <Sparkles size={16} />
                </div>
                <div>
                  <h3 className="text-xs font-bold text-[var(--ink)] tracking-wide">
                    {t12(language, 'AI TECHNICAL DRAWING & MANUFACTURING SPECIFICATION', 'YAPAY ZEKA TEKNİK RESİM VE İMALAT DETAYLANDIRMASI')}
                  </h3>
                  <p className="text-[10px] text-cyan-400 font-medium">
                    ISO 128 • ISO 7200 • ISO 2768-mK • ISO 1302 • DIN / EN Normative Spec
                  </p>
                </div>
              </div>
              <button
                onClick={() => setShowAiModal(false)}
                className="p-1 rounded text-[var(--muted)] hover:text-[var(--ink)] hover:bg-white/10 cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>

            {/* Target & Rationale Badge */}
            <div className="flex flex-col gap-1.5 rounded-[var(--radius-s)] bg-[var(--bg-0)] p-2.5 border border-[var(--line)]">
              <div className="flex items-center justify-between text-[10px]">
                <span className="font-bold text-[var(--ink)]">
                  🎯 {t12(language, 'Target Component:', 'Hedef Parça:')} <span className="text-[var(--ink)]">{aiDetails.partName}</span>
                </span>
                <span className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/30 text-cyan-300 text-[9px] font-bold">
                  {aiDetails.isAssembly ? t12(language, 'Assembly Mode', 'Montaj Modu') : t12(language, 'Single Part Mode', 'Tek Parça Modu')}
                </span>
              </div>
              <p className="text-[9.5px] text-[var(--muted)] italic">
                &ldquo;{aiDetails.engineeringRationale}&rdquo;
              </p>
            </div>

            {/* Form Fields Grid */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3 text-[10.5px]">
              {/* Material */}
              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-[var(--muted)] uppercase tracking-wider">
                  {t12(language, 'Material (ISO / DIN / EN)', 'Malzeme (Standart Tanım)')}
                </label>
                <input
                  type="text"
                  value={aiDetails.materialName}
                  onChange={(e) => setAiDetails({ ...aiDetails, materialName: e.target.value })}
                  className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-2.5 py-1.5 text-[var(--ink)] font-mono text-[10px] outline-none focus:border-cyan-400"
                />
              </div>

              {/* Heat Treatment */}
              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-[var(--muted)] uppercase tracking-wider">
                  {t12(language, 'Heat Treatment & Hardness', 'Isıl İşlem & Sertlik Değeri')}
                </label>
                <input
                  type="text"
                  value={aiDetails.heatTreatment}
                  onChange={(e) => setAiDetails({ ...aiDetails, heatTreatment: e.target.value })}
                  className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-2.5 py-1.5 text-[var(--ink)] font-mono text-[10px] outline-none focus:border-cyan-400"
                />
              </div>

              {/* Surface Finish */}
              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-[var(--muted)] uppercase tracking-wider">
                  {t12(language, 'Surface Roughness (ISO 1302)', 'Yüzey Hassaslığı (Pürüzlülük)')}
                </label>
                <input
                  type="text"
                  value={aiDetails.surfaceFinish}
                  onChange={(e) => setAiDetails({ ...aiDetails, surfaceFinish: e.target.value })}
                  className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-2.5 py-1.5 text-[var(--ink)] font-mono text-[10px] outline-none focus:border-cyan-400"
                />
              </div>

              {/* Tolerances */}
              <div className="flex flex-col gap-1">
                <label className="text-[9px] font-bold text-[var(--muted)] uppercase tracking-wider">
                  {t12(language, 'General & Fit Tolerances', 'Genel ve Boyut Toleransları')}
                </label>
                <input
                  type="text"
                  value={aiDetails.tolerance}
                  onChange={(e) => setAiDetails({ ...aiDetails, tolerance: e.target.value })}
                  className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-2.5 py-1.5 text-[var(--ink)] font-mono text-[10px] outline-none focus:border-cyan-400"
                />
              </div>

              {/* Surface Treatment */}
              <div className="flex flex-col gap-1 md:col-span-2">
                <label className="text-[9px] font-bold text-[var(--muted)] uppercase tracking-wider">
                  {t12(language, 'Surface Protection / Coating', 'Yüzey Koruma / Kaplama')}
                </label>
                <input
                  type="text"
                  value={aiDetails.surfaceTreatment}
                  onChange={(e) => setAiDetails({ ...aiDetails, surfaceTreatment: e.target.value })}
                  className="rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] px-2.5 py-1.5 text-[var(--ink)] font-mono text-[10px] outline-none focus:border-cyan-400"
                />
              </div>
            </div>

            {/* Critical Dimensions Readout */}
            {aiDetails.criticalDimensions.length > 0 && (
              <div className="flex flex-col gap-1.5 rounded-[var(--radius-s)] bg-[var(--bg-0)] p-2.5 border border-[var(--line)]">
                <span className="text-[9px] font-bold text-[var(--muted)] uppercase">
                  📏 {t12(language, 'Auto-Calculated Functional Dimensions & Fits:', 'Otomatik Alınan Ölçüler ve Alıştırmalar:')}
                </span>
                <div className="flex flex-wrap gap-2 text-[10px]">
                  {aiDetails.criticalDimensions.map((dim, i) => (
                    <div key={i} className="px-2 py-1 rounded bg-[var(--bg-2)] border border-[var(--line)] flex items-center gap-1.5">
                      <span className="text-[var(--muted)]">{dim.label}:</span>
                      <span className="text-cyan-300 font-bold">{dim.value}</span>
                      {dim.fit && <span className="text-amber-400 font-bold text-[9px]">({dim.fit})</span>}
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* Manufacturing Notes List */}
            <div className="flex flex-col gap-1.5">
              <label className="text-[9px] font-bold text-[var(--muted)] uppercase tracking-wider">
                📝 {t12(language, 'Standard Manufacturing Notes (Antet Notları):', 'Standart İmalat ve Kontrol Notları:')}
              </label>
              <textarea
                rows={4}
                value={aiDetails.manufacturingNotes.join('\n')}
                onChange={(e) => setAiDetails({ ...aiDetails, manufacturingNotes: e.target.value.split('\n') })}
                className="w-full rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] p-2 text-[var(--ink)] font-mono text-[9.5px] outline-none focus:border-cyan-400 resize-none leading-relaxed"
              />
            </div>

            {/* Modal Actions */}
            <div className="flex items-center justify-between border-t border-[var(--line)] pt-3">
              <button
                type="button"
                onClick={() => handleOpenAiModal(true)}
                disabled={isAiLoading}
                className="px-2.5 py-1.5 rounded-[var(--radius-s)] bg-white/5 hover:bg-white/10 border border-[var(--line)] text-[var(--ink)] text-[10px] font-bold flex items-center gap-1.5 cursor-pointer"
                title="Use connected LLM Copilot for contextual reasoning"
              >
                <Wand2 size={12} className="text-cyan-400" />
                <span>{t12(language, 'Deep Copilot AI Analysis', 'Derin AI Copilot Analizi')}</span>
              </button>

              <div className="flex items-center gap-2">
                {parts.length > 1 && (
                  <button
                    type="button"
                    onClick={handleAutoDetailAllSheets}
                    className="px-3 py-1.5 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-[var(--ink)] text-[10px] font-bold cursor-pointer"
                    title={t12(language, 'Detail every part sheet separately; sheets already detailed keep their data', 'Her parça paftasını ayrı detaylandır; detaylı paftalar korunur')}
                  >
                    {t12(language, 'Detail all sheets', 'Tüm paftaları ayrı detaylandır')}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setShowAiModal(false)}
                  className="px-3 py-1.5 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-[var(--ink)] text-[10px] font-bold cursor-pointer"
                >
                  {t12(language, 'Cancel', 'İptal')}
                </button>
                <button
                  type="button"
                  onClick={handleApplyAiDetails}
                  className="px-4 py-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] hover:opacity-90 text-[var(--accent-ink)] text-[10px] font-bold flex items-center gap-1.5 cursor-pointer shadow-md"
                >
                  <Check size={12} />
                  <span>{t12(language, 'Apply to 2D Drawing', 'Antete ve Çizime Uygula')}</span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default DrawingWorkbenchView;
