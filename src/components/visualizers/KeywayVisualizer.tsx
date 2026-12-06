'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { Eye, EyeOff, Zap, Maximize2, Minimize2, ZoomIn, ZoomOut } from 'lucide-react';
import { KeyForm } from '@/lib/calculations/keywayConnection';
import { KeywayFitClass } from '@/data/machiningStandards';
import { useI18nStore, Language } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useGlobalPrecision, formatEngineeringValue } from '@/components/calculator-kit/precisionUtils';
import { Dim, ViewCaption, CenterLine, DIM_FONT_STYLE } from '@/components/drawing/dims/Dims';
import { normalizeKeywayFit } from '@/lib/calculations/keywayTolerances';
import {
    transverseLayout, longitudinalLayout, machiningLayout, hubDiameter, type KeywayLayoutInput,
} from '@/components/visualizers/keyway/keywayLayout';

export interface KeywayVisualizerProps {
    d: number;                      // Shaft diameter (mm)
    b: number;                      // Key width (mm)
    h: number;                      // Key height (mm)
    t1: number;                     // Shaft keyway depth (mm)
    t2: number;                     // Hub keyway depth (mm)
    r?: number;                     // Fillet radius / chamfer (mm)
    keyLength: number;              // Total key length L (mm)
    effectiveLength: number;        // Effective bearing length l_e (mm)
    keyForm: KeyForm;               // 'A' (round ends) | 'B' (square ends)
    keyCount?: 1 | 2;               // 1 key or 2 keys
    doubleKeyAngle?: 120 | 180;     // Angle between double keys
    torque?: number;                // Applied Torque (N·m)
    tangentialForce?: number;       // Tangential force Ft (N)
    pHub?: number;                  // Hub contact pressure (MPa)
    allowablePHub?: number;         // Hub allowable pressure (MPa)
    tauKey?: number;                // Shear stress (MPa)
    allowableTauKey?: number;       // Allowable shear stress (MPa)
    isSafe?: boolean;               // Overall stress safety
    fitClass?: KeywayFitClass;      // DIN 6885-1 width fit; drawing tolerances are derived from it (ISO 286-2)
    /** @deprecated ignored — the drawing derives fit codes and deviations from `fitClass`. */
    shaftToleranceStr?: string;
    /** @deprecated ignored — see `shaftToleranceStr`. */
    hubToleranceStr?: string;
    hubOuterDiameter?: number;      // Hub OD (mm); drawn as a reference ≈1.85·d when omitted
    language?: Language;
    hideLegend?: boolean;
    initialViewMode?: KeywayViewMode;
}

export type KeywayViewMode = 'transverse' | 'longitudinal' | 'machining';

export default function KeywayVisualizer({
    d,
    b,
    h,
    t1,
    t2,
    r = 0.4,
    keyLength,
    effectiveLength,
    keyForm,
    keyCount = 1,
    doubleKeyAngle = 180,
    torque = 450,
    tangentialForce = 22500,
    pHub = 75,
    allowablePHub = 100,
    tauKey = 35,
    allowableTauKey = 90,
    isSafe = true,
    fitClass = 'normal',
    hubOuterDiameter,
    language: propLang,
    hideLegend = false,
    initialViewMode = 'transverse',
}: KeywayVisualizerProps) {
    const { language: storeLang } = useI18nStore();
    const language = propLang || storeLang;
    const [viewMode, setViewMode] = useState<KeywayViewMode>(initialViewMode);
    const [showForces, setShowForces] = useState<boolean>(true);
    const [showAssembly, setShowAssembly] = useState<boolean>(true);
    const [zoomLevel, setZoomLevel] = useState<number>(1);
    const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

    useEffect(() => {
        if (initialViewMode) setViewMode(initialViewMode);
    }, [initialViewMode]);

    useEffect(() => {
        const handleKeyDown = (e: KeyboardEvent) => {
            if (e.key === 'Escape' && isFullscreen) {
                setIsFullscreen(false);
            }
        };
        window.addEventListener('keydown', handleKeyDown);
        return () => window.removeEventListener('keydown', handleKeyDown);
    }, [isFullscreen]);

    const rawId = React.useId().replace(/:/g, '');
    const hatchShaftId = `hatch-shaft-${rawId}`;
    const hatchHubId = `hatch-hub-${rawId}`;
    const hatchKeyId = `hatch-key-${rawId}`;

    const precision = useGlobalPrecision();
    // Workshop inspection measurements per DIN 6885
    const shaftInspectionDim = formatEngineeringValue(d - t1, Math.min(precision, 2), false); // Caliper measurement across bottom of shaft groove
    const hubInspectionDim = formatEngineeringValue(d + t2, Math.min(precision, 2), false);   // Caliper measurement across ceiling of hub groove
    const radialClearance = Math.max(0.1, +(t1 + t2 - h).toFixed(2)); // Standard radial clearance above key

    const vbW = hideLegend ? 720 : 1060;
    const vbH = 460;

    const layoutInput: KeywayLayoutInput = useMemo(() => ({
        d, b, h, t1, t2, keyLength, effectiveLength, keyForm, hubOD: hubOuterDiameter,
        fit: normalizeKeywayFit(fitClass),
        torque, tangentialForce, keyCount, doubleKeyAngle, showForces, showAssembly,
        areaW: hideLegend ? 720 : 800, areaH: vbH,
    }), [d, b, h, t1, t2, keyLength, effectiveLength, keyForm, hubOuterDiameter, fitClass,
        torque, tangentialForce, keyCount, doubleKeyAngle, showForces, showAssembly, hideLegend]);
    const hubOdAssumed = hubDiameter(layoutInput).assumed;
    const hatchIds = { shaft: hatchShaftId, hub: hatchHubId, key: hatchKeyId };

    return (
        <div className={isFullscreen
            ? "fixed inset-0 z-[9999] bg-[var(--bg-0)] flex flex-col p-3 sm:p-5 overflow-hidden font-sans select-none"
            : "w-full flex flex-col bg-[var(--bg-0)] border border-[var(--line)] rounded-2xl overflow-hidden shadow-2xl font-sans select-none"
        }>
            {/* Top Toolbar */}
            <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2.5 bg-[var(--bg-1)] border-b border-[var(--line)] text-xs font-mono">
                {/* View Switcher Pills */}
                <div className="flex items-center gap-1 bg-[var(--bg-2)] p-1 rounded-xl border border-[var(--line)]">
                    <button
                        type="button"
                        onClick={() => setViewMode('transverse')}
                        className={`px-3 py-1 rounded-lg font-bold text-xs transition-all cursor-pointer ${
                            viewMode === 'transverse'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)] shadow-sm '
                                : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
                        }`}
                    >
                        {t12(language, 'Transverse Section (A-A)', 'Enine Montaj Kesiti (A-A)')}
                    </button>
                    <button
                        type="button"
                        onClick={() => setViewMode('longitudinal')}
                        className={`px-3 py-1 rounded-lg font-bold text-xs transition-all cursor-pointer ${
                            viewMode === 'longitudinal'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)] shadow-sm '
                                : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
                        }`}
                    >
                        {t12(language, 'Longitudinal Section', 'Boyuna Kesit')} (Form {keyForm} & L)
                    </button>
                    <button
                        type="button"
                        onClick={() => setViewMode('machining')}
                        className={`px-3 py-1 rounded-lg font-bold text-xs transition-all cursor-pointer ${
                            viewMode === 'machining'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)] shadow-sm '
                                : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
                        }`}
                    >
                        {t12(language, 'Workshop Machining & Tolerance', 'Atölye İmalat & Tolerans')}
                    </button>
                </div>

                {/* Right controls */}
                <div className="flex items-center gap-1.5 sm:gap-2">
                    {/* Zoom Stepper */}
                    <div className="flex items-center gap-1 bg-[var(--bg-2)] px-1.5 py-0.5 rounded-lg border border-[var(--line)]">
                        <button
                            type="button"
                            onClick={() => setZoomLevel(z => Math.max(0.7, +(z - 0.15).toFixed(2)))}
                            disabled={zoomLevel <= 0.7}
                            className="p-1 text-[var(--alu-dim)] hover:text-[var(--ink)] disabled:opacity-30 disabled:hover:bg-transparent rounded transition-colors cursor-pointer"
                            title={t12(language, 'Zoom Out', 'Küçült')}
                            aria-label="Zoom Out"
                        >
                            <ZoomOut size={13} />
                        </button>
                        <button
                            type="button"
                            onClick={() => setZoomLevel(1)}
                            className="px-1 text-[11px] font-bold text-[var(--cyan)] hover:text-[var(--cyan)] min-w-[34px] text-center cursor-pointer"
                            title={t12(language, 'Reset Zoom (100%)', 'Yakınlaştırmayı Sıfırla (%100)')}
                        >
                            {Math.round(zoomLevel * 100)}%
                        </button>
                        <button
                            type="button"
                            onClick={() => setZoomLevel(z => Math.min(2.5, +(z + 0.15).toFixed(2)))}
                            disabled={zoomLevel >= 2.5}
                            className="p-1 text-[var(--alu-dim)] hover:text-[var(--ink)] disabled:opacity-30 disabled:hover:bg-transparent rounded transition-colors cursor-pointer"
                            title={t12(language, 'Zoom In', 'Büyüt')}
                            aria-label="Zoom In"
                        >
                            <ZoomIn size={13} />
                        </button>
                    </div>

                    {/* Fullscreen / Inspect Button */}
                    <button
                        type="button"
                        onClick={() => setIsFullscreen(!isFullscreen)}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            isFullscreen
                                ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                : 'bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25'
                        }`}
                        title={isFullscreen ? t12(language, 'Exit Fullscreen (Esc)', 'Tam Ekrandan Çık (Esc)') : t12(language, 'Fullscreen High-Res Blueprint', 'Tam Ekran Yüksek Çözünürlük')}
                    >
                        {isFullscreen ? <Minimize2 size={13} /> : <Maximize2 size={13} />}
                        <span className="hidden sm:inline">{isFullscreen ? t12(language, 'Exit', 'Çıkış') : t12(language, 'Inspect', 'Büyüt')}</span>
                    </button>

                    {viewMode === 'transverse' && (
                        <button
                            type="button"
                            onClick={() => setShowForces(!showForces)}
                            className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                                showForces
                                    ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40'
                                    : 'bg-[var(--bg-2)] text-[var(--alu-dim)] border border-[var(--line)] hover:text-[var(--ink)]'
                            }`}
                            title={t12(language, 'Toggle Force & Stress Vectors', 'Kuvvet ve Gerilme Vektörlerini Aç/Kapat')}
                        >
                            <Zap size={13} className={showForces ? 'text-amber-400' : 'text-[var(--muted)]'} />
                            <span>{t12(language, 'Forces', 'Kuvvetler')}</span>
                        </button>
                    )}
                    <button
                        type="button"
                        onClick={() => setShowAssembly(!showAssembly)}
                        className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-bold transition-all cursor-pointer ${
                            showAssembly
                                ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40'
                                : 'bg-[var(--bg-2)] text-[var(--alu-dim)] border border-[var(--line)] hover:text-[var(--ink)]'
                        }`}
                        title={t12(language, 'Toggle Key Assembly', 'Kama Montajını Göster/Gizle')}
                    >
                        {showAssembly ? <Eye size={13} /> : <EyeOff size={13} />}
                        <span>{t12(language, 'Key', 'Kama')}</span>
                    </button>
                    <span className="text-[10px] text-[var(--muted)] font-mono px-2 py-0.5 rounded bg-[var(--bg-2)] border border-[var(--line)] hidden sm:inline">
                        DIN 6885-1
                    </span>
                </div>
            </div>

            {/* SVG Engineering Blueprint Canvas */}
            <div className={`relative w-full bg-[var(--bg-0)] p-2 sm:p-4 overflow-auto flex items-center justify-center ${
                isFullscreen ? 'flex-1 h-full min-h-0' : 'min-h-[380px] lg:min-h-[460px]'
            }`}>
                <div
                    style={{
                        transform: `scale(${zoomLevel})`,
                        transformOrigin: 'center center',
                        transition: 'transform 0.15s ease-out',
                        width: '100%',
                        height: '100%',
                        display: 'flex',
                        alignItems: 'center',
                        justifyContent: 'center'
                    }}
                >
                    <svg
                        viewBox={`0 0 ${vbW} ${vbH}`}
                        className={isFullscreen ? "w-full h-full max-h-[85vh]" : "w-full h-full max-h-[520px]"}
                        preserveAspectRatio="xMidYMid meet"
                    >
                    <defs>
                        <pattern id={`cadGrid-${rawId}`} width="20" height="20" patternUnits="userSpaceOnUse">
                            <line x1="0" y1="0" x2="20" y2="0" stroke="var(--line-faint)" strokeWidth="0.5" />
                            <line x1="0" y1="0" x2="0" y2="20" stroke="var(--line-faint)" strokeWidth="0.5" />
                        </pattern>
                        {/* ISO 128-50 section hatching: shaft 45°, hub −45°, key 45° fine */}
                        <pattern id={hatchShaftId} patternUnits="userSpaceOnUse" width="7" height="7">
                            <path d="M -1 8 L 8 -1 M -1 1 L 1 -1 M 6 8 L 8 6" stroke="var(--cyan)" strokeWidth="0.6" opacity="0.6" />
                        </pattern>
                        <pattern id={hatchHubId} patternUnits="userSpaceOnUse" width="7" height="7">
                            <path d="M -1 -1 L 8 8 M 6 -1 L 8 1 M -1 6 L 1 8" stroke="var(--alu-dim)" strokeWidth="0.6" opacity="0.7" />
                        </pattern>
                        <pattern id={hatchKeyId} patternUnits="userSpaceOnUse" width="3.5" height="3.5">
                            <path d="M -1 4.5 L 4.5 -1 M -1 1 L 1 -1 M 2.5 4.5 L 4.5 2.5" stroke="var(--alu)" strokeWidth="0.45" opacity="0.7" />
                        </pattern>
                    </defs>

                    {/* Canvas Background */}
                    <rect width={vbW} height={vbH} fill="var(--bg-2)" stroke="var(--line)" rx="8" />
                    <rect width={vbW} height={vbH} fill={`url(#cadGrid-${rawId})`} />
                    <rect x="10" y="10" width={vbW - 20} height={vbH - 20} fill="none" stroke="var(--line)" strokeWidth="1" rx="4" />

                    {viewMode === 'transverse' && (
                        <TransverseSectionView input={layoutInput} hatch={hatchIds} language={language} />
                    )}
                    {viewMode === 'longitudinal' && (
                        <LongitudinalSectionView input={layoutInput} hatch={hatchIds} language={language} />
                    )}
                    {viewMode === 'machining' && (
                        <MachiningWorkshopView input={layoutInput} hatch={hatchIds} language={language} />
                    )}

                    {/* Right CAD Technical Info Overlay Card (Rendered only when not embedded with external specs) */}
                    {!hideLegend && (
                        <g transform="translate(810, 20)">
                            <rect x="0" y="0" width="230" height="420" rx="8" fill="var(--bg-1)" stroke="var(--line)" strokeWidth="1" />
                            <text x="14" y="22" fontSize="10" fontWeight="600" fill="var(--alu)" style={DIM_FONT_STYLE} letterSpacing="0.06em">
                                {t12(language, 'TECHNICAL SPECS & CHECK', 'TEKNİK ÖLÇÜLER & KONTROL')}
                            </text>
                            <line x1="0" y1="34" x2="230" y2="34" stroke="var(--line)" strokeWidth="1" />

                            <g transform="translate(14, 50)">
                                <text x="0" y="0" fontSize="9.5" fill="var(--alu-dim)" style={DIM_FONT_STYLE}>
                                    {t12(language, 'STANDARD:', 'STANDART:')}
                                </text>
                                <text x="0" y="16" fontSize="11.5" fontWeight="600" fill="var(--ink)" style={DIM_FONT_STYLE}>
                                    DIN 6885-1 (Form {keyForm})
                                </text>
                                <line x1="0" y1="26" x2="202" y2="26" stroke="var(--line)" />
                            </g>

                            <g transform="translate(14, 88)">
                                <CadLegendRow y={0} label={t12(language, 'Shaft Nominal Dia (d)', 'Mil Nominal Çapı (d)')} value={`Ø${d} mm`} highlight />
                                <CadLegendRow y={37} label={t12(language, 'Key Cross Section (b × h)', 'Kama Kesiti (b × h)')} value={`${b} × ${h} mm`} />
                                <CadLegendRow y={74} label={t12(language, 'Key Total Length (L)', 'Kama Toplam Boyu (L)')} value={`${keyLength} mm (Form ${keyForm})`} />
                                <CadLegendRow y={111} label={t12(language, 'Effective Bearing Length (l_e)', 'Etkin Taşıma Boyu (l_e)')} value={`${effectiveLength} mm`} />
                                <CadLegendRow y={148} label={t12(language, 'Shaft Keyway Depth (t1)', 'Mil Kanal Derinliği (t1)')} value={`${t1} mm`} />
                                <CadLegendRow y={185} label={t12(language, 'Hub Keyway Depth (t2)', 'Göbek Kanal Derinliği (t2)')} value={`${t2} mm`} />
                                <CadLegendRow y={222} label={t12(language, 'Shaft Caliper Check (d - t1)', 'Mil Ölçüm Ölçüsü (d - t1)')} value={`${shaftInspectionDim} mm`} />
                                <CadLegendRow y={259} label={t12(language, 'Hub Caliper Check (d + t2)', 'Göbek Ölçüm (d + t2)')} value={`${hubInspectionDim} mm`} />
                            </g>

                            <g transform="translate(14, 388)" opacity="0.8">
                                <line x1="0" y1="0" x2="202" y2="0" stroke="var(--line)" />
                                <circle cx="160" cy="14" r="4" fill="none" stroke="var(--line-strong)" strokeWidth="0.8" />
                                <circle cx="160" cy="14" r="8" fill="none" stroke="var(--line-strong)" strokeWidth="0.8" />
                                <path d="M 176,6 L 192,9 L 192,19 L 176,22 Z" fill="none" stroke="var(--line-strong)" strokeWidth="0.8" />
                                <text x="0" y="17" fontSize="9.5" fill="var(--alu-dim)" style={DIM_FONT_STYLE}>
                                    {t12(language, 'ISO 128 / METRIC', 'ISO 128 / METRİK')}
                                </text>
                            </g>
                        </g>
                    )}
                </svg>
                </div>
            </div>

            {/* Result panel — outside the drawing area */}
            <div className="flex flex-wrap items-baseline gap-x-6 gap-y-1.5 px-4 py-2.5 bg-[var(--bg-1)] border-t border-[var(--line)] font-mono text-[11px] tabular-nums">
                <ResultItem
                    label={t12(language, 'Hub pressure', 'Göbek basıncı')}
                    value={`p = ${pHub.toFixed(1)} MPa`}
                    limit={`${pHub <= allowablePHub ? '≤' : '>'} ${allowablePHub} MPa`}
                    state={pHub <= allowablePHub ? 'ok' : 'bad'}
                />
                <ResultItem
                    label={t12(language, 'Key shear stress', 'Kama kayma gerilmesi')}
                    value={`τ = ${tauKey.toFixed(1)} MPa`}
                    limit={`${tauKey <= allowableTauKey ? '≤' : '>'} ${allowableTauKey} MPa`}
                    state={tauKey <= allowableTauKey ? 'ok' : 'bad'}
                />
                <ResultItem label={t12(language, 'Radial clearance', 'Radyal boşluk')} value={`c = ${radialClearance} mm`} />
                {viewMode === 'longitudinal' && (
                    <span className="text-[var(--alu-dim)] basis-full">
                        {keyForm === 'A'
                            ? t12(language, `Form A: Fits closed keyseat milled with DIN 844 end mill (l_e = L - b = ${effectiveLength} mm).`, `Form A: DIN 844 parmak frezeyle açılan kapalı kanala oturur (l_e = L - b = ${effectiveLength} mm).`)
                            : t12(language, `Form B: Mounted into through-keyway cut with slotting cutter (l_e = L = ${effectiveLength} mm).`, `Form B: Disk frezeyle açılan boydan kanala monte edilir (l_e = L = ${effectiveLength} mm).`)}
                    </span>
                )}
                {hubOdAssumed && (
                    <span className="text-[var(--muted)] basis-full">
                        {t12(language, '(Ø…) hub outer diameter is a reference value ≈ 1.85·d', '(Ø…) göbek dış çapı yaklaşık referans değerdir ≈ 1,85·d')}
                    </span>
                )}
            </div>
        </div>
    );
}

function ResultItem({ label, value, limit, state }: { label: string; value: string; limit?: string; state?: 'ok' | 'bad' }) {
    const color = state === 'bad' ? 'text-[var(--bad)]' : state === 'ok' ? 'text-[var(--ok)]' : 'text-[var(--ink)]';
    return (
        <span className="inline-flex items-baseline gap-2">
            <span className="text-[var(--alu-dim)] font-sans">{label}</span>
            <span className={`font-semibold ${color}`}>{value}</span>
            {limit && <span className="text-[var(--alu-dim)]">{limit}</span>}
        </span>
    );
}

interface ViewProps {
    input: KeywayLayoutInput;
    hatch: { shaft: string; hub: string; key: string };
    language?: Language;
}

// ═══════════════════════════════════════════════════════════════════════════
// VIEW 1: TRANSVERSE ASSEMBLY SECTION A–A — geometry to scale, ISO 129-1 dimensions
// ═══════════════════════════════════════════════════════════════════════════

function TransverseSectionView({ input, hatch }: ViewProps) {
    const L = useMemo(() => transverseLayout(input), [input]);
    const { cx, cy, rShaft, rHub, halfB, topShaftY, grooveFloorY, hubRoofY, keyTopY, sideIntersectY } = L;
    const ext = rHub + 10;

    const hubPath = `
        M ${cx - rHub} ${cy} A ${rHub} ${rHub} 0 1 1 ${cx + rHub} ${cy} A ${rHub} ${rHub} 0 0 1 ${cx - rHub} ${cy}
        M ${cx - rShaft} ${cy} A ${rShaft} ${rShaft} 0 1 0 ${cx + rShaft} ${cy}
        A ${rShaft} ${rShaft} 0 0 0 ${cx + halfB} ${sideIntersectY}
        L ${cx + halfB} ${hubRoofY} L ${cx - halfB} ${hubRoofY} L ${cx - halfB} ${sideIntersectY}
        A ${rShaft} ${rShaft} 0 0 0 ${cx - rShaft} ${cy} Z`;
    const shaftPath = `
        M ${cx - rShaft} ${cy} A ${rShaft} ${rShaft} 0 1 0 ${cx + rShaft} ${cy}
        A ${rShaft} ${rShaft} 0 0 0 ${cx + halfB} ${sideIntersectY}
        L ${cx + halfB} ${grooveFloorY} L ${cx - halfB} ${grooveFloorY} L ${cx - halfB} ${sideIntersectY}
        A ${rShaft} ${rShaft} 0 0 0 ${cx - rShaft} ${cy} Z`;
    const seatOutline = `M ${cx - halfB} ${sideIntersectY} L ${cx - halfB} ${grooveFloorY} L ${cx + halfB} ${grooveFloorY} L ${cx + halfB} ${sideIntersectY}`;
    const hubSlotOutline = `M ${cx - halfB} ${sideIntersectY} L ${cx - halfB} ${hubRoofY} L ${cx + halfB} ${hubRoofY} L ${cx + halfB} ${sideIntersectY}`;
    const key = (
        <rect x={cx - halfB + 0.4} y={keyTopY} width={2 * halfB - 0.8} height={grooveFloorY - keyTopY}
            fill={`url(#${hatch.key})`} stroke="var(--ink)" strokeWidth="1" />
    );

    return (
        <g>
            <CenterLine x1={cx - ext} y1={cy} x2={cx + ext} y2={cy} />
            <CenterLine x1={cx} y1={cy - ext} x2={cx} y2={cy + ext} />

            {/* hub (−45° hatch) and shaft (45° hatch) */}
            <path d={hubPath} fill={`url(#${hatch.hub})`} fillRule="evenodd" stroke="var(--alu)" strokeWidth="1.2" />
            <path d={shaftPath} fill={`url(#${hatch.shaft})`} stroke="var(--cyan)" strokeWidth="1.4" />
            <path d={hubSlotOutline} fill="none" stroke="var(--alu)" strokeWidth="1.2" />

            {input.showAssembly && key}

            {input.keyCount === 2 && (
                <g transform={`rotate(${input.doubleKeyAngle}, ${cx}, ${cy})`}>
                    <path d={seatOutline} fill="var(--bg-2)" stroke="var(--cyan)" strokeWidth="1.4" />
                    <path d={hubSlotOutline} fill="var(--bg-2)" stroke="var(--alu)" strokeWidth="1.2" />
                    {input.showAssembly && key}
                </g>
            )}

            {/* shear plane of the key + hub contact face (load annotation style) */}
            {input.showForces && input.showAssembly && (
                <g>
                    <line x1={cx - halfB} y1={topShaftY} x2={cx + halfB} y2={topShaftY} stroke="var(--bad)" strokeWidth="0.8" strokeDasharray="3 2" />
                    <line x1={cx + halfB} y1={keyTopY} x2={cx + halfB} y2={topShaftY} stroke="var(--warn)" strokeWidth="2" />
                </g>
            )}

            {L.dims.map((g, i) => <Dim key={`d${i}`} g={g} />)}
            {L.loads.map((g, i) => <Dim key={`f${i}`} g={g} />)}

            {L.captions.map((c) => <ViewCaption key={c.key} x={c.x} y={c.y}>{c.key}</ViewCaption>)}
        </g>
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// VIEW 2: LONGITUDINAL SECTION B–B + PLAN VIEW OF THE KEY (Form A / B)
// Shaft and key are not hatched in a longitudinal section (ISO 128-50).
// ═══════════════════════════════════════════════════════════════════════════

function LongitudinalSectionView({ input, hatch, language }: ViewProps) {
    const L = useMemo(() => longitudinalLayout(input), [input]);
    const { cy, shaftX0, shaftX1, rShaft, hubX0, hubX1, rHub, keyX0, keyX1, keyTopY, keyBotY, seatFloorY, hubRoofY, plan } = L;
    const top = cy - rShaft;
    const isFormA = input.keyForm === 'A';
    const breakX = shaftX0;
    // freehand-style break line at the free shaft end (ISO 128-20 type 01.1)
    const breakPath = `M ${breakX} ${top} C ${breakX - 5} ${cy - rShaft / 2}, ${breakX + 5} ${cy - rShaft / 4}, ${breakX} ${cy} S ${breakX - 5} ${cy + rShaft * 0.75}, ${breakX} ${cy + rShaft}`;
    const pr = plan.r;
    const planPath = isFormA
        ? `M ${plan.x0 + pr} ${plan.y0} L ${plan.x1 - pr} ${plan.y0} A ${pr} ${pr} 0 0 1 ${plan.x1 - pr} ${plan.y1} L ${plan.x0 + pr} ${plan.y1} A ${pr} ${pr} 0 0 1 ${plan.x0 + pr} ${plan.y0} Z`
        : `M ${plan.x0 + pr} ${plan.y0} L ${plan.x1 - pr} ${plan.y0} L ${plan.x1} ${plan.y0 + pr} L ${plan.x1} ${plan.y1 - pr} L ${plan.x1 - pr} ${plan.y1} L ${plan.x0 + pr} ${plan.y1} L ${plan.x0} ${plan.y1 - pr} L ${plan.x0} ${plan.y0 + pr} Z`;
    const planCy = (plan.y0 + plan.y1) / 2;
    const designation = `${t12(language, 'Key', 'Kama')} ${input.keyForm} ${input.b} × ${input.h} × ${input.keyLength} DIN 6885`;

    return (
        <g>
            <CenterLine x1={shaftX0 - 8} y1={cy} x2={hubX1 + 10} y2={cy} />

            {/* hub section: above (with through keyway) and below the shaft */}
            <rect x={hubX0} y={cy - rHub} width={hubX1 - hubX0} height={hubRoofY - (cy - rHub)} fill={`url(#${hatch.hub})`} stroke="var(--alu)" strokeWidth="1.2" />
            <rect x={hubX0} y={cy + rShaft} width={hubX1 - hubX0} height={rHub - rShaft} fill={`url(#${hatch.hub})`} stroke="var(--alu)" strokeWidth="1.2" />
            <line x1={hubX0} y1={hubRoofY} x2={hubX0} y2={top} stroke="var(--alu)" strokeWidth="1.2" />
            <line x1={hubX1} y1={hubRoofY} x2={hubX1} y2={top} stroke="var(--alu)" strokeWidth="1.2" />

            {/* shaft (view, not sectioned) with the keyseat */}
            <path d={`M ${shaftX0} ${top} L ${keyX0} ${top} L ${keyX0} ${seatFloorY} L ${keyX1} ${seatFloorY} L ${keyX1} ${top} L ${shaftX1} ${top} L ${shaftX1} ${cy + rShaft} L ${shaftX0} ${cy + rShaft}`}
                fill="var(--bg-2)" stroke="var(--cyan)" strokeWidth="1.4" />
            <path d={breakPath} fill="none" stroke="var(--cyan)" strokeWidth="0.7" />

            {input.showAssembly && (
                <rect x={keyX0} y={keyTopY} width={keyX1 - keyX0} height={keyBotY - keyTopY} fill="var(--bg-3)" stroke="var(--ink)" strokeWidth="1" />
            )}

            {/* plan view of the key */}
            <CenterLine x1={plan.x0 - 8} y1={planCy} x2={plan.x1 + 8} y2={planCy} />
            <path d={planPath} fill="var(--bg-3)" stroke="var(--ink)" strokeWidth="1" />

            {L.dims.map((g, i) => <Dim key={`d${i}`} g={g} />)}

            <ViewCaption x={L.captions[0].x} y={L.captions[0].y}>B–B</ViewCaption>
            <ViewCaption x={L.captions[1].x} y={L.captions[1].y}>{designation}</ViewCaption>
        </g>
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// VIEW 3: WORKSHOP PART DRAWINGS — shaft keyseat and hub keyway with tolerances
// ═══════════════════════════════════════════════════════════════════════════

function MachiningWorkshopView({ input, hatch, language }: ViewProps) {
    const L = useMemo(() => machiningLayout(input), [input]);
    const { cy, shaft, hub } = L;
    const sx = shaft.cx, hx = hub.cx, rS = shaft.r;
    const shaftPath = `
        M ${sx - rS} ${cy} A ${rS} ${rS} 0 1 0 ${sx + rS} ${cy}
        A ${rS} ${rS} 0 0 0 ${sx + shaft.halfB} ${shaft.sideY}
        L ${sx + shaft.halfB} ${shaft.floorY} L ${sx - shaft.halfB} ${shaft.floorY} L ${sx - shaft.halfB} ${shaft.sideY}
        A ${rS} ${rS} 0 0 0 ${sx - rS} ${cy} Z`;
    const hubPath = `
        M ${hx - hub.r} ${cy} A ${hub.r} ${hub.r} 0 1 1 ${hx + hub.r} ${cy} A ${hub.r} ${hub.r} 0 0 1 ${hx - hub.r} ${cy}
        M ${hx - rS} ${cy} A ${rS} ${rS} 0 1 0 ${hx + rS} ${cy}
        A ${rS} ${rS} 0 0 0 ${hx + hub.halfB} ${hub.sideY}
        L ${hx + hub.halfB} ${hub.roofY} L ${hx - hub.halfB} ${hub.roofY} L ${hx - hub.halfB} ${hub.sideY}
        A ${rS} ${rS} 0 0 0 ${hx - rS} ${cy} Z`;
    const e1 = rS + 10, e2 = hub.r + 10;

    return (
        <g>
            <CenterLine x1={sx - e1} y1={cy} x2={sx + e1} y2={cy} />
            <CenterLine x1={sx} y1={cy - e1} x2={sx} y2={cy + e1} />
            <path d={shaftPath} fill={`url(#${hatch.shaft})`} stroke="var(--cyan)" strokeWidth="1.4" />

            <CenterLine x1={hx - e2} y1={cy} x2={hx + e2} y2={cy} />
            <CenterLine x1={hx} y1={cy - e2} x2={hx} y2={cy + e2} />
            <path d={hubPath} fill={`url(#${hatch.hub})`} fillRule="evenodd" stroke="var(--alu)" strokeWidth="1.2" />

            {L.dims.map((g, i) => <Dim key={`d${i}`} g={g} />)}

            <ViewCaption x={L.captions[0].x} y={L.captions[0].y}>{t12(language, 'Shaft keyseat', 'Mil kama kanalı')}</ViewCaption>
            <ViewCaption x={L.captions[1].x} y={L.captions[1].y}>{t12(language, 'Hub keyway', 'Göbek kama yuvası')}</ViewCaption>
        </g>
    );
}

// ═══════════════════════════════════════════════════════════════════════════
// LEGEND ROW (side card when the visualizer is not embedded)
// ═══════════════════════════════════════════════════════════════════════════

function CadLegendRow({
    y,
    label,
    value,
    highlight = false,
}: {
    y: number;
    label: string;
    value: string;
    highlight?: boolean;
}) {
    return (
        <g transform={`translate(0, ${y})`}>
            <text x="0" y="0" fontSize="10" fill="var(--alu-dim)" style={{ fontFamily: 'var(--font-ui)' }}>
                {label}
            </text>
            <text x="0" y="17" fontSize="12.5" fontWeight="600" fill={highlight ? 'var(--cyan)' : 'var(--ink)'} style={DIM_FONT_STYLE}>
                {value}
            </text>
        </g>
    );
}
