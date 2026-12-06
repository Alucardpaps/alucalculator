'use client';

/**
 * src/modules/civil/FoundationBearingCapacity/index.tsx
 *
 * Canonical ID: NEW-039 (G3-B)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React, { useState } from 'react';
import { useFoundationBearingCapacityStore } from './store';
import { FoundationMethod, FoundationLoadingCase } from './engine';
import { BoxSelect, RotateCcw, CheckCircle2, AlertTriangle, ShieldCheck, Info } from 'lucide-react';

export default function FoundationBearingCapacityModule() {
    const { input, result, metadata, error, setInput, reset } = useFoundationBearingCapacityStore();
    const [activeTab, setActiveTab] = useState<'RESULTS' | 'FACTORS' | 'STEPS'>('RESULTS');

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Sol Kolon: Temel Geometrisi, Yükler & Zemin */}
            <div className="w-full lg:w-[380px] flex-shrink-0 flex flex-col gap-4">
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center">
                                <BoxSelect className="w-4 h-4 text-[var(--cyan)]" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--bg-3)] border border-[var(--line)] text-[var(--std)]">
                                        NEW-039
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Temel Taşıma Gücü
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    TBDY 2018 Tablo 16.2 (γRv=1.40) · Vesic
                                </p>
                            </div>
                        </div>
                        <button
                            type="button"
                            onClick={reset}
                            aria-label="Varsayılan değerlere sıfırla"
                            className="p-1.5 rounded-md bg-[var(--bg-3)] border border-[var(--line)] text-[var(--alu)] hover:text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)]"
                        >
                            <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                    </div>

                    <div className="space-y-3 text-xs">
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Hesap Metodu
                                </label>
                                <select
                                    aria-label="Hesap Metodu"
                                    value={input.method}
                                    onChange={(e) => setInput({ method: e.target.value as FoundationMethod })}
                                    className="w-full px-2 py-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono focus:border-[var(--cyan)] outline-none"
                                >
                                    <option value="TR_TBDY_2018">TBDY 2018 / Vesic</option>
                                    <option value="EN_1997_1_ANNEX_D">EN 1997-1 Annex D (EC7)</option>
                                    <option value="MEYERHOF_1963">Meyerhof (1963)</option>
                                    <option value="VESIC_1973">Vesic (1973)</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Yükleme Durumu
                                </label>
                                <select
                                    aria-label="Yükleme Durumu"
                                    value={input.loadingCase}
                                    onChange={(e) => setInput({ loadingCase: e.target.value as FoundationLoadingCase })}
                                    className="w-full px-2 py-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono focus:border-[var(--cyan)] outline-none"
                                >
                                    <option value="STATIC_GRAVITY">Statik (1.4G + 1.6Q)</option>
                                    <option value="SEISMIC_EARTHQUAKE">Deprem (G + Q + E)</option>
                                </select>
                            </div>
                        </div>

                        {/* Temel Boyutları */}
                        <div className="grid grid-cols-3 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Genişlik B (m)</label>
                                <input
                                    type="number"
                                    step="0.25"
                                    value={input.widthM}
                                    onChange={(e) => setInput({ widthM: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Uzunluk L (m)</label>
                                <input
                                    type="number"
                                    step="0.25"
                                    value={input.lengthM}
                                    onChange={(e) => setInput({ lengthM: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Derinlik Df (m)</label>
                                <input
                                    type="number"
                                    step="0.25"
                                    value={input.depthDfM}
                                    onChange={(e) => setInput({ depthDfM: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {/* Zemin Parametreleri */}
                        <div className="grid grid-cols-3 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Birim γ (kN/m³)</label>
                                <input
                                    type="number"
                                    step="0.5"
                                    value={input.gammaKNm3}
                                    onChange={(e) => setInput({ gammaKNm3: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Kohezyon c' (kPa)</label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.cohesionKPa}
                                    onChange={(e) => setInput({ cohesionKPa: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Sürtünme φ' (°)</label>
                                <input
                                    type="number"
                                    step="1"
                                    value={input.frictionAngleDeg}
                                    onChange={(e) => setInput({ frictionAngleDeg: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {/* Yükler */}
                        <div className="grid grid-cols-3 gap-2 border-t border-[var(--line)] pt-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Düşey Vd (kN)</label>
                                <input
                                    type="number"
                                    step="100"
                                    value={input.verticalLoadKN}
                                    onChange={(e) => setInput({ verticalLoadKN: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Moment MB (kNm)</label>
                                <input
                                    type="number"
                                    step="20"
                                    value={input.momentM_B ?? 0}
                                    onChange={(e) => setInput({ momentM_B: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Yatay H (kN)</label>
                                <input
                                    type="number"
                                    step="20"
                                    value={input.horizontalLoadKN ?? 0}
                                    onChange={(e) => setInput({ horizontalLoadKN: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>
                    </div>
                </div>

                {error && (
                    <div className="p-3 rounded-lg bg-[var(--bad-dim)] border border-[var(--bad)] text-xs text-[var(--bad)]">
                        {error}
                    </div>
                )}
            </div>

            {/* Sağ Kolon: Taşıma Gücü Sonuçları & Katsayılar */}
            <div className="flex-1 flex flex-col gap-4 min-w-0">
                <div className="flex gap-2 border-b border-[var(--line)] pb-2">
                    <button
                        type="button"
                        onClick={() => setActiveTab('RESULTS')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'RESULTS'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Taşıma Gücü & DCR
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('FACTORS')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'FACTORS'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Katsayılar (Nc, Nq, Nγ, s, d, i)
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('STEPS')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'STEPS'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Hesap Adımları
                    </button>
                </div>

                {activeTab === 'RESULTS' && (
                    <div className="space-y-4">
                        {/* Büyük Skor Kartı */}
                        <div className="grid grid-cols-3 gap-3">
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Karakteristik qk</span>
                                <span className="text-xl font-bold font-mono text-[var(--ink)]">
                                    {result.characteristicBearingCapacityQk_kPa} <span className="text-xs">kPa</span>
                                </span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Tasarım qt (γRv=1.40)</span>
                                <span className="text-xl font-bold font-mono text-[var(--cyan)]">
                                    {result.designBearingCapacityQt_kPa} <span className="text-xs">kPa</span>
                                </span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Kapasite Oranı (DCR)</span>
                                <span
                                    className={`text-xl font-bold font-mono ${
                                        result.isSafe ? 'text-[var(--ok)]' : 'text-[var(--bad)]'
                                    }`}
                                >
                                    {result.demandCapacityRatioDCR.toFixed(2)}
                                </span>
                            </div>
                        </div>

                        {/* Detay Bilgileri */}
                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs space-y-2.5">
                            <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-2">
                                Efektif Geometri ve Taban Gerilmesi Detayı
                            </h3>
                            <div className="flex justify-between border-b border-[var(--line)] pb-1.5">
                                <span className="text-[var(--alu-dim)]">Efektif Temel Boyutları (B' × L'):</span>
                                <span className="font-semibold text-[var(--ink)]">
                                    {result.B_effectiveM} m × {result.L_effectiveM} m (A' = {result.effectiveAreaM2} m²)
                                </span>
                            </div>
                            <div className="flex justify-between border-b border-[var(--line)] pb-1.5">
                                <span className="text-[var(--alu-dim)]">Dışmerkezlikler (eB, eL):</span>
                                <span className="text-[var(--ink)]">
                                    eB = {result.eccentricityB_m} m, eL = {result.eccentricityL_m} m
                                </span>
                            </div>
                            <div className="flex justify-between border-b border-[var(--line)] pb-1.5">
                                <span className="text-[var(--alu-dim)]">Tasarım Taban Basıncı (qd):</span>
                                <span className="font-semibold text-[var(--ink)]">
                                    {result.designAppliedPressureQd_kPa} kPa
                                </span>
                            </div>
                            <div className="flex justify-between border-b border-[var(--line)] pb-1.5">
                                <span className="text-[var(--alu-dim)]">TBDY 2018 Dayanım Katsayısı (γRv):</span>
                                <span className="font-bold text-[var(--ok)]">
                                    1.40 (Statik ve Depremde Sabit)
                                </span>
                            </div>
                        </div>

                        {/* Oturma Sorumluluk Reddi (Disclaimer) */}
                        <div className="bg-[var(--warn-dim)] border border-[var(--warn)] rounded-lg p-3 text-xs text-[var(--ink)] flex items-start gap-2">
                            <Info className="w-4 h-4 text-[var(--warn)] flex-shrink-0 mt-0.5" />
                            <p className="text-[11px] leading-relaxed">
                                {result.settlementDisclaimer}
                            </p>
                        </div>
                    </div>
                )}

                {activeTab === 'FACTORS' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs space-y-3">
                        <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-2">
                            Taşıma Gücü ve Düzeltme Katsayıları
                        </h3>
                        <div className="grid grid-cols-3 gap-2">
                            <div className="p-2 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                <span className="text-[10px] text-[var(--alu-dim)] block">Nc Katsayısı</span>
                                <span className="text-sm font-bold text-[var(--cyan)]">{result.Nc}</span>
                            </div>
                            <div className="p-2 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                <span className="text-[10px] text-[var(--alu-dim)] block">Nq Katsayısı</span>
                                <span className="text-sm font-bold text-[var(--cyan)]">{result.Nq}</span>
                            </div>
                            <div className="p-2 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                <span className="text-[10px] text-[var(--alu-dim)] block">Nγ Katsayısı</span>
                                <span className="text-sm font-bold text-[var(--cyan)]">{result.Ngamma}</span>
                            </div>
                        </div>
                        <div className="grid grid-cols-3 gap-2">
                            <div className="p-2 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                <span className="text-[10px] text-[var(--alu-dim)] block">Şekil (sc, sq, sγ)</span>
                                <span className="text-xs text-[var(--ink)]">
                                    {result.shapeFactors.sc} · {result.shapeFactors.sq} · {result.shapeFactors.sgamma}
                                </span>
                            </div>
                            <div className="p-2 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                <span className="text-[10px] text-[var(--alu-dim)] block">Derinlik (dc, dq, dγ)</span>
                                <span className="text-xs text-[var(--ink)]">
                                    {result.depthFactors.dc} · {result.depthFactors.dq} · {result.depthFactors.dgamma}
                                </span>
                            </div>
                            <div className="p-2 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                <span className="text-[10px] text-[var(--alu-dim)] block">Eğim (ic, iq, iγ)</span>
                                <span className="text-xs text-[var(--ink)]">
                                    {result.inclinationFactors.ic} · {result.inclinationFactors.iq} · {result.inclinationFactors.igamma}
                                </span>
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === 'STEPS' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 space-y-3">
                        <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-2">
                            Matematiksel Hesaplama Adımları
                        </h3>
                        {result.calculationSteps.map((step) => (
                            <div key={step.stepNumber} className="border-b border-[var(--line)] pb-2 text-xs font-mono">
                                <div className="text-[var(--cyan)] font-semibold">
                                    Adım {step.stepNumber}: {step.label}
                                </div>
                                <div className="text-[var(--alu-dim)] text-[11px]">Bağıntı: {step.formula}</div>
                                <div className="text-[var(--ink)] text-[11px]">Değer: {step.substitution} = {step.value} {step.unit}</div>
                            </div>
                        ))}
                    </div>
                )}

                {/* Metadata Kartı */}
                <div className="p-3 rounded-lg bg-[var(--bg-2)] border border-[var(--line)] text-[11px] font-mono text-[var(--alu-dim)] flex items-center justify-between">
                    <div>
                        <span>Hesap Kodu: {metadata.calculationId}</span> · <span>SHA-256 Hash: {metadata.calculationHash.substring(0, 16)}...</span>
                    </div>
                    <div className="flex items-center gap-1.5 text-[var(--ok)]">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        <span>Doğrulandı</span>
                    </div>
                </div>
            </div>
        </div>
    );
}
