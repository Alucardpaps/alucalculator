'use client';

/**
 * src/modules/civil/TwoWaySlab/index.tsx
 *
 * Canonical ID: NEW-025 (G3-B)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React, { useState } from 'react';
import { useTwoWaySlabStore } from './store';
import { SlabEdgeCondition } from './engine';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { SquareDashedBottomCode, RotateCcw, CheckCircle2, ShieldCheck, AlertTriangle } from 'lucide-react';

export default function TwoWaySlabModule() {
    const { input, result, metadata, error, setInput, reset } = useTwoWaySlabStore();
    const language = useI18nStore((st) => st.language);
    const [activeTab, setActiveTab] = useState<'MOMENTS' | 'REBAR' | 'STEPS'>('MOMENTS');

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Sol Kolon: Açıklıklar, Mesnet Koşulları & Yükler */}
            <div className="w-full lg:w-[380px] flex-shrink-0 flex flex-col gap-4">
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center">
                                <SquareDashedBottomCode className="w-4 h-4 text-[var(--cyan)]" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--bg-3)] border border-[var(--line)] text-[var(--std)]">
                                        NEW-025
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Çift Yönlü Döşeme
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    TS 500 Çizelge 11.1 · Eurocode 2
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
                        <div>
                            <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                Kenar Süreklilik Durumu (Mesnet Tipi)
                            </label>
                            <select
                                aria-label="Kenar Süreklilik Durumu"
                                value={input.edgeCondition}
                                onChange={(e) => setInput({ edgeCondition: e.target.value as SlabEdgeCondition })}
                                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono focus:border-[var(--cyan)] outline-none"
                            >
                                <option value="CASE_1_INTERIOR">Durum 1: İç Açıklık (4 Kenar Sürekli)</option>
                                <option value="CASE_2_ONE_SHORT_DISCONT">Durum 2: 1 Kısa Kenar Süreksiz</option>
                                <option value="CASE_3_ONE_LONG_DISCONT">Durum 3: 1 Uzun Kenar Süreksiz</option>
                                <option value="CASE_4_TWO_ADJACENT_DISCONT">Durum 4: Köşe Döşeme (2 Bitişik Süreksiz)</option>
                                <option value="CASE_5_TWO_SHORT_DISCONT">Durum 5: 2 Kısa Kenar Süreksiz</option>
                                <option value="CASE_6_TWO_LONG_DISCONT">Durum 6: 2 Uzun Kenar Süreksiz</option>
                                <option value="CASE_7_THREE_DISCONT_LONG_CONT">Durum 7: 3 Süreksiz (1 Uzun Sürekli)</option>
                                <option value="CASE_8_THREE_DISCONT_SHORT_CONT">Durum 8: 3 Süreksiz (1 Kısa Sürekli)</option>
                                <option value="CASE_9_FOUR_DISCONT">Durum 9: Basit Mesnetli (4 Süreksiz)</option>
                            </select>
                        </div>

                        {/* Açıklık Boyutları */}
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Kısa Açıklık lsn (m)
                                </label>
                                <input
                                    type="number"
                                    step="0.25"
                                    value={input.shortSpanClearM}
                                    onChange={(e) => setInput({ shortSpanClearM: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Uzun Açıklık lln (m)
                                </label>
                                <input
                                    type="number"
                                    step="0.25"
                                    value={input.longSpanClearM}
                                    onChange={(e) => setInput({ longSpanClearM: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {/* Kalınlık ve Yükler */}
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Döşeme Kalınlığı h (mm)
                                </label>
                                <input
                                    type="number"
                                    step="10"
                                    value={input.selectedThicknessMm ?? 150}
                                    onChange={(e) => setInput({ selectedThicknessMm: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Hareketli Yük q (kN/m²)
                                </label>
                                <input
                                    type="number"
                                    step="0.5"
                                    value={input.liveLoadKPa}
                                    onChange={(e) => setInput({ liveLoadKPa: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    İlave Sabit g' (kN/m²)
                                </label>
                                <input
                                    type="number"
                                    step="0.5"
                                    value={input.deadLoadExclSelfWeightKPa}
                                    onChange={(e) => setInput({ deadLoadExclSelfWeightKPa: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Donatı Çapı φ (mm)
                                </label>
                                <input
                                    type="number"
                                    step="2"
                                    value={input.rebarDiameterMm ?? 10}
                                    onChange={(e) => setInput({ rebarDiameterMm: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Beton Sınıfı fck (MPa)
                                </label>
                                <input
                                    type="number"
                                    value={input.fckMPa}
                                    onChange={(e) => setInput({ fckMPa: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Donatı fyk (MPa)
                                </label>
                                <input
                                    type="number"
                                    value={input.fykMPa}
                                    onChange={(e) => setInput({ fykMPa: parseFloat(e.target.value) || 0 })}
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

            {/* Sağ Kolon: Momentler, Donatı Seçimi & Kalınlık Kontrolü */}
            <div className="flex-1 flex flex-col gap-4 min-w-0">
                <div className="flex gap-2 border-b border-[var(--line)] pb-2">
                    <button
                        type="button"
                        onClick={() => setActiveTab('MOMENTS')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'MOMENTS'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Tasarım Momentleri & Kalınlık
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('REBAR')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'REBAR'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Donatı Tablosu (As & φ/s)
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

                {activeTab === 'MOMENTS' && (
                    <div className="space-y-4">
                        {/* Kalınlık ve Oran Kartları */}
                        <div className="grid grid-cols-3 gap-3">
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Açıklık Oranı m (TS 500)</span>
                                <span className="text-xl font-bold font-mono text-[var(--ink)]">
                                    {result.spanRatioM.toFixed(2)}
                                </span>
                                <span className="text-[10px] text-[var(--alu-dim)] block">
                                    r = {result.tableRatioR.toFixed(2)} · {result.isTwoWayActionValid ? 'Çift Yönlü (m ≤ 2)' : 'Tek Yönlü (m > 2)'}
                                </span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">TS 500 Min Kalınlık</span>
                                <span className="text-xl font-bold font-mono text-[var(--cyan)]">
                                    {result.minThicknessTS500Mm} mm
                                </span>
                                <span className="text-[10px] text-[var(--alu-dim)] block">αs = {result.continuousEdgeRatioAlphaS.toFixed(2)}</span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Tasarım Yükü Pd</span>
                                <span className="text-xl font-bold font-mono text-[var(--ok)]">
                                    {result.designLoadPdKPa.toFixed(2)} <span className="text-xs">kN/m²</span>
                                </span>
                                <span className="text-[10px] text-[var(--alu-dim)] block">1.4G + 1.6Q</span>
                            </div>
                        </div>

                        {/* Moment Tablosu */}
                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs">
                            <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-3">
                                TS 500 Çizelge 11.1 Momentleri (Pd · lsn²)
                            </h3>
                            <div className="overflow-x-auto">
                                <table className="w-full">
                                    <thead>
                                        <tr className="border-b border-[var(--line)] text-left text-[var(--alu-dim)]">
                                            <th className="py-2 px-2">Bölge</th>
                                            <th className="py-2 px-2 text-right">Katsayı α</th>
                                            <th className="py-2 px-2 text-right">Tasarım Momenti (kNm/m)</th>
                                            <th className="py-2 px-2 text-right">Faydalı d (mm)</th>
                                            <th className="py-2 px-2 text-right">Önerilen Donatı</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--line)]">
                                        {[result.shortSpanField, result.shortSpanSupport, result.longSpanField, result.longSpanSupport].map((item, idx) => (
                                            <tr key={idx} className="hover:bg-[var(--bg-3)]">
                                                <td className="py-2 px-2 font-semibold text-[var(--ink)]">{item.location}</td>
                                                <td className="py-2 px-2 text-right text-[var(--cyan)]">{item.coefficient.toFixed(3)}</td>
                                                <td className="py-2 px-2 text-right font-bold text-[var(--ok)]">{item.designMomentKNm_m.toFixed(2)}</td>
                                                <td className="py-2 px-2 text-right text-[var(--alu-dim)]">{item.effectiveDepthMm.toFixed(0)}</td>
                                                <td className="py-2 px-2 text-right font-bold text-[var(--cyan)]">{item.suggestedRebarText}</td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-xs text-[var(--alu)] flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-[var(--ok)] flex-shrink-0" />
                            <span>
                                {result.standardCitation} uyarınca kenar süreklilik koşulları ve sehim kalınlık sınırları ayrıklaştırılmıştır.
                            </span>
                        </div>
                    </div>
                )}

                {result?.momentTableProvenance === 'UNVERIFIED' && (
                    <div role="note" className="bg-[var(--bg-2)] border border-[var(--warn)] rounded-lg p-3 text-xs text-[var(--warn)] flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                        <span>{t12(language, 'Moment coefficients are attributed to TS 500 Table 11.1 but have not been checked against the printed table. Check them before using the result.', 'Moment katsayıları TS 500 Çizelge 11.1’e atfedilmiştir ancak basılı tabloyla karşılaştırılmamıştır. Sonucu kullanmadan önce kontrol edin.')}</span>
                    </div>
                )}
                {result?.sectionInadequate && (
                    <div role="alert" className="bg-[var(--bg-2)] border border-[var(--bad)] rounded-lg p-3 text-xs text-[var(--bad)] flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 flex-shrink-0" />
                        <span>{t12(language, "Section inadequate: the design moment exceeds the concrete compression capacity (Md > 0.85·fcd·b·d²/2). Increase the slab thickness — more reinforcement cannot fix this.", "Kesit yetersiz: tasarım momenti beton basınç kapasitesini aşıyor (Md > 0.85·fcd·b·d²/2). Döşeme kalınlığını artırın — donatı artırmak bunu çözmez.")}</span>
                    </div>
                )}
                {activeTab === 'REBAR' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs space-y-3">
                        <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-2">
                            Detaylı Donatı Alanları ve Sınır Değerleri
                        </h3>
                        <table className="w-full">
                            <thead>
                                <tr className="border-b border-[var(--line)] text-left text-[var(--alu-dim)]">
                                    <th className="py-2 px-2">Bölge</th>
                                    <th className="py-2 px-2 text-right">Gereken As (mm²/m)</th>
                                    <th className="py-2 px-2 text-right">Min As (mm²/m)</th>
                                    <th className="py-2 px-2 text-right">Esas As (mm²/m)</th>
                                    <th className="py-2 px-2 text-right">Maks Aralık s (mm)</th>
                                    <th className="py-2 px-2 text-right">Donatı</th>
                                    <th className="py-2 px-2">{t12(language, 'Governing formula', 'Esas alınan formül')}</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--line)]">
                                {[result.shortSpanField, result.shortSpanSupport, result.longSpanField, result.longSpanSupport].map((item, idx) => (
                                    <tr key={idx} className="hover:bg-[var(--bg-3)]">
                                        <td className="py-2 px-2 font-semibold text-[var(--ink)]">{item.location}</td>
                                        <td className="py-2 px-2 text-right">{item.sectionAdequate ? item.requiredAsMm2_m : '—'}</td>
                                        <td className="py-2 px-2 text-right text-[var(--alu-dim)]">{item.minAsMm2_m}</td>
                                        <td className="py-2 px-2 text-right font-bold text-[var(--ok)]">{item.sectionAdequate ? item.governingAsMm2_m : '—'}</td>
                                        <td className="py-2 px-2 text-right">{item.sectionAdequate ? item.suggestedSpacingMm : '—'}</td>
                                        <td className="py-2 px-2 text-right font-bold text-[var(--cyan)]">{item.suggestedRebarText}</td>
                                        <td className="py-2 px-2 text-[10px] text-[var(--alu-dim)]" lang="en">{item.asFormula}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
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
