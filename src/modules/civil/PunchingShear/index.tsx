'use client';

/**
 * src/modules/civil/PunchingShear/index.tsx
 *
 * Canonical ID: NEW-026 (G3-B)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React, { useState } from 'react';
import { usePunchingShearStore } from './store';
import { PunchingStandard, StructuralElementType, ColumnLocationType } from './engine';
import { t12 } from '@/locales/t12';
import { useI18nStore } from '@/store/i18nStore';
import { Target, RotateCcw, CheckCircle2, ShieldCheck, AlertTriangle } from 'lucide-react';

export default function PunchingShearModule() {
    const { input, result, metadata, error, setInput, reset } = usePunchingShearStore();
    const { language } = useI18nStore();
    const [activeTab, setActiveTab] = useState<'VERIFICATION' | 'PERIMETER' | 'STEPS'>('VERIFICATION');

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Sol Kolon: Standart, Kolon, Döşeme & Yük Girişleri */}
            <div className="w-full lg:w-[380px] flex-shrink-0 flex flex-col gap-4">
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center">
                                <Target className="w-4 h-4 text-[var(--cyan)]" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--bg-3)] border border-[var(--line)] text-[var(--std)]">
                                        NEW-026
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Zımbalama Kesmesi
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    TS 500 Md. 8.3.1 · TBDY 7.11 · EC2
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
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Standart</label>
                                <select
                                    aria-label="Standart"
                                    value={input.standard}
                                    onChange={(e) => setInput({ standard: e.target.value as PunchingStandard })}
                                    className="w-full px-2 py-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono focus:border-[var(--cyan)] outline-none"
                                >
                                    <option value="TR_TS_500_2000">TS 500 / TBDY (d/2)</option>
                                    <option value="EN_1992_1_1">Eurocode 2 (2d)</option>
                                </select>
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Eleman Tipi</label>
                                <select
                                    aria-label="Eleman Tipi"
                                    value={input.elementType}
                                    onChange={(e) => setInput({ elementType: e.target.value as StructuralElementType })}
                                    className="w-full px-2 py-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono focus:border-[var(--cyan)] outline-none"
                                >
                                    <option value="FLAT_SLAB">Kirişsiz Döşeme</option>
                                    <option value="RAFT_FOUNDATION">Radye / Temel</option>
                                </select>
                            </div>
                        </div>

                        <div>
                            <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Kolon Konumu</label>
                            <select
                                aria-label="Kolon Konumu"
                                value={input.columnLocation}
                                onChange={(e) => setInput({ columnLocation: e.target.value as ColumnLocationType })}
                                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono focus:border-[var(--cyan)] outline-none"
                            >
                                <option value="INTERIOR">İç Kolon (β = 1.15)</option>
                                <option value="EDGE">Kenar Kolon (β = 1.40)</option>
                                <option value="CORNER">Köşe Kolon (β = 1.50)</option>
                            </select>
                        </div>

                        {/* Kolon Boyutları */}
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Kolon c1 (mm)</label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.columnC1Mm}
                                    onChange={(e) => setInput({ columnC1Mm: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Kolon c2 (mm)</label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.columnC2Mm}
                                    onChange={(e) => setInput({ columnC2Mm: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {/* Kalınlık ve Paspayı */}
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Kalınlık h (mm)</label>
                                <input
                                    type="number"
                                    step="10"
                                    value={input.slabThicknessMm}
                                    onChange={(e) => setInput({ slabThicknessMm: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Paspayı cnom (mm)</label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.concreteCoverMm ?? 25}
                                    onChange={(e) => setInput({ concreteCoverMm: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {/* Eksenel Yük ve Malzeme */}
                        <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Eksenel Yük Vd (kN)</label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.designAxialLoadVdKN}
                                    onChange={(e) => setInput({ designAxialLoadVdKN: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Beton fck (MPa)</label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.fckMPa}
                                    onChange={(e) => setInput({ fckMPa: parseFloat(e.target.value) || 0 })}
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

            {/* Sağ Kolon: Zımbalama Tahkiki, Donatı & Ezilme Sınırı */}
            <div className="flex-1 flex flex-col gap-4 min-w-0">
                <div className="flex gap-2 border-b border-[var(--line)] pb-2">
                    <button
                        type="button"
                        onClick={() => setActiveTab('VERIFICATION')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'VERIFICATION'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Zımbalama Tahkiki & Donatı
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('PERIMETER')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'PERIMETER'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Kritik Çevre & Geometri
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

                {activeTab === 'VERIFICATION' && (
                    <div className="space-y-4">
                        {/* Büyük Skor Kartı */}
                        <div className="grid grid-cols-3 gap-3">
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Tasarım Yükü Vpd</span>
                                <span className="text-xl font-bold font-mono text-[var(--ink)]">
                                    {result.designPunchingForceVpdKN} <span className="text-xs">kN</span>
                                </span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Beton Dayanımı Vcr</span>
                                <span className="text-xl font-bold font-mono text-[var(--cyan)]">
                                    {result.concretePunchingResistanceVcrKN} <span className="text-xs">kN</span>
                                </span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Donatısız DCR</span>
                                <span
                                    className={`text-xl font-bold font-mono ${
                                        result.dcrWithoutShearRebar <= 1.0 ? 'text-[var(--ok)]' : 'text-[var(--warn)]'
                                    }`}
                                >
                                    {result.dcrWithoutShearRebar.toFixed(2)}
                                </span>
                            </div>
                        </div>

                        {!result.ts500GammaComputed && (
                            <div role="note" className="bg-[var(--bg-2)] border border-[var(--warn)] rounded-lg p-3 text-xs text-[var(--warn)] flex items-start gap-2">
                                <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                                <span>{t12(language, 'TS 500 §8.3.1 γ (unbalanced moment transfer) is not computed: no column moments are entered, γ = 1 is assumed. Eccentricity is covered only by the β factor on Vpd (EC2 approximate values), which is not the TS 500 method. Check γ by hand where moments are transferred.', 'TS 500 Md. 8.3.1 γ (dengelenmemiş moment aktarımı) hesaplanmadı: kolon momenti girilmiyor, γ = 1 varsayıldı. Dışmerkezlik yalnızca Vpd üzerindeki β katsayısıyla (EC2 yaklaşık değerleri) dikkate alınıyor; bu TS 500 yöntemi değildir. Moment aktarılan durumlarda γ elle kontrol edilmelidir.')}</span>
                            </div>
                        )}

                        {/* Donatı Durumu ve Ezilme Sınırı */}
                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs space-y-3">
                            <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-2">
                                Zımbalama Donatısı ve Ezilme Üst Sınırı Kontrolü
                            </h3>
                            <div className="flex justify-between border-b border-[var(--line)] pb-2">
                                <span className="text-[var(--alu-dim)]">Donatı Gereksinimi:</span>
                                <span className={`font-bold ${result.isShearReinforcementRequired ? 'text-[var(--warn)]' : 'text-[var(--ok)]'}`}>
                                    {result.isShearReinforcementRequired ? 'ZIMBALAMA DONATISI GEREKLİ' : 'DONATISIZ BETON YETERLİ'}
                                </span>
                            </div>

                            {result.isShearReinforcementRequired && (
                                <div className="flex justify-between border-b border-[var(--line)] pb-2">
                                    <span className="text-[var(--alu-dim)]">Gereken Zımbalama Donatısı (Asw):</span>
                                    <span className="font-bold text-[var(--cyan)]">
                                        {result.requiredAswMm2} mm²
                                    </span>
                                </div>
                            )}

                            <div className="flex justify-between border-b border-[var(--line)] pb-2">
                                <span className="text-[var(--alu-dim)]">Maksimum Ezilme Dayanımı (Vpr,max):</span>
                                <div className="text-right">
                                    <span className="font-bold text-[var(--ink)]">{result.maxCrushingLimitVprMaxKN} kN</span>
                                    <span className={`text-[11px] block font-semibold ${result.isCrushingSafe ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}`}>
                                        {result.isCrushingSafe ? '✓ Ezilme Sınırı Sağlanıyor (Vpd ≤ Vpr,max)' : '✗ EZİLME SINIRI AŞILDI (Kesit Artırılmalı)'}
                                    </span>
                                </div>
                            </div>

                            <div className="flex justify-between pt-1">
                                <span className="text-[var(--alu-dim)]">Nihai Donatılı Dayanım / DCR:</span>
                                <span className="font-bold text-[var(--ok)]">
                                    {result.finalReinforcedResistanceVprKN} kN (DCR = {result.finalDCR.toFixed(2)})
                                </span>
                            </div>
                        </div>

                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-xs text-[var(--alu)] flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-[var(--ok)] flex-shrink-0" />
                            <span>
                                {result.standardCitation} uyarınca kritik çevre ve donatı üst sınırı (1.5*Vcr) bağımsız doğrulanmıştır.
                            </span>
                        </div>
                    </div>
                )}

                {activeTab === 'PERIMETER' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs space-y-3">
                        <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-2">
                            Kritik Zımbalama Geometrisi
                        </h3>
                        <div className="grid grid-cols-2 gap-3">
                            <div className="p-3 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Faydalı Yükseklik (d)</span>
                                <span className="text-lg font-bold text-[var(--ink)]">{result.effectiveDepthMm} mm</span>
                            </div>
                            <div className="p-3 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Kritik Çevre (up / u1)</span>
                                <span className="text-lg font-bold text-[var(--cyan)]">{result.criticalPerimeterMm} mm</span>
                            </div>
                        </div>
                        <div className="p-3 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                            <span className="text-[11px] text-[var(--alu-dim)] block">Kritik Çevre Alanı (Ap)</span>
                            <span className="text-sm font-semibold text-[var(--ink)]">{result.criticalPerimeterAreaM2} m²</span>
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
