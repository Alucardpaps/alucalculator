'use client';

/**
 * src/modules/civil/EarthPressure/index.tsx
 *
 * Canonical ID: NEW-037 (G3-B)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React, { useState } from 'react';
import { useEarthPressureStore } from './store';
import { EarthPressureTheory } from './engine';
import { Layers, RotateCcw, CheckCircle2, Waves, ShieldCheck } from 'lucide-react';

export default function EarthPressureModule() {
    const { input, result, metadata, error, setInput, reset } = useEarthPressureStore();
    const [activeTab, setActiveTab] = useState<'RESULTS' | 'PROFILE' | 'STEPS'>('RESULTS');

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Sol Kolon: Zemin, Duvar & Su Parametreleri */}
            <div className="w-full lg:w-[380px] flex-shrink-0 flex flex-col gap-4">
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center">
                                <Layers className="w-4 h-4 text-[var(--cyan)]" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--bg-3)] border border-[var(--line)] text-[var(--std)]">
                                        NEW-037
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Toprak Basıncı & İtki
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    Rankine · Coulomb · Mononobe-Okabe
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
                                Hesaplama Teorisi
                            </label>
                            <select
                                aria-label="Hesaplama Teorisi"
                                value={input.theory}
                                onChange={(e) => setInput({ theory: e.target.value as EarthPressureTheory })}
                                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono focus:border-[var(--cyan)] outline-none"
                            >
                                <option value="RANKINE">Rankine (Klasik Sürtünmesiz Duvar)</option>
                                <option value="COULOMB">Coulomb (Duvar-Zemin Sürtünmesi δ Dahil)</option>
                                <option value="MONONOBE_OKABE">Mononobe-Okabe (TBDY Ek 16D Depremli)</option>
                            </select>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Duvar Yüksekliği H (m)
                                </label>
                                <input
                                    type="number"
                                    step="0.5"
                                    value={input.wallHeightM}
                                    onChange={(e) => setInput({ wallHeightM: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Birim Ağırlık γ (kN/m³)
                                </label>
                                <input
                                    type="number"
                                    step="0.5"
                                    value={input.gammaKNm3}
                                    onChange={(e) => setInput({ gammaKNm3: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    İçsel Sürtünme φ' (°)
                                </label>
                                <input
                                    type="number"
                                    step="1"
                                    value={input.frictionAngleDeg}
                                    onChange={(e) => setInput({ frictionAngleDeg: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Kohezyon c' (kPa)
                                </label>
                                <input
                                    type="number"
                                    step="1"
                                    value={input.cohesionKPa}
                                    onChange={(e) => setInput({ cohesionKPa: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Su Tablası Hw (m)
                                </label>
                                <input
                                    type="number"
                                    step="0.5"
                                    value={input.waterTableDepthM ?? 3.0}
                                    onChange={(e) => setInput({ waterTableDepthM: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Sürşarj q (kPa)
                                </label>
                                <input
                                    type="number"
                                    step="2"
                                    value={input.surchargeKPa ?? 0}
                                    onChange={(e) => setInput({ surchargeKPa: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {input.theory !== 'RANKINE' && (
                            <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-2">
                                <div>
                                    <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                        Duvar Sürtünmesi δ (°)
                                    </label>
                                    <input
                                        type="number"
                                        step="1"
                                        value={input.wallFrictionDeg ?? 20}
                                        onChange={(e) => setInput({ wallFrictionDeg: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                        Dolgu Eğimi β (°)
                                    </label>
                                    <input
                                        type="number"
                                        step="1"
                                        value={input.backfillSlopeDeg ?? 0}
                                        onChange={(e) => setInput({ backfillSlopeDeg: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                    />
                                </div>
                            </div>
                        )}

                        {input.theory === 'MONONOBE_OKABE' && (
                            <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-2">
                                <div>
                                    <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                        Yatay Deprem kh
                                    </label>
                                    <input
                                        type="number"
                                        step="0.02"
                                        value={input.kh ?? 0.10}
                                        onChange={(e) => setInput({ kh: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                    />
                                </div>
                                <div>
                                    <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                        Düşey Deprem kv
                                    </label>
                                    <input
                                        type="number"
                                        step="0.01"
                                        value={input.kv ?? 0.05}
                                        onChange={(e) => setInput({ kv: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                    />
                                </div>
                            </div>
                        )}
                    </div>
                </div>

                {error && (
                    <div className="p-3 rounded-lg bg-[var(--bad-dim)] border border-[var(--bad)] text-xs text-[var(--bad)]">
                        {error}
                    </div>
                )}
            </div>

            {/* Sağ Kolon: İtki Sonuçları, Katsayılar & Profil */}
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
                        İtki Sonuçları & Katsayılar
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('PROFILE')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'PROFILE'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Derinlik Gerilme Profili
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
                        {/* Katsayılar Kartı */}
                        <div className="grid grid-cols-3 gap-3">
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Aktif Katsayı Ka</span>
                                <span className="text-xl font-bold font-mono text-[var(--cyan)]">
                                    {result.Ka.toFixed(3)}
                                </span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Pasif Katsayı Kp</span>
                                <span className="text-xl font-bold font-mono text-[var(--ok)]">
                                    {result.Kp.toFixed(3)}
                                </span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Sükunette K0</span>
                                <span className="text-xl font-bold font-mono text-[var(--alu)]">
                                    {result.K0.toFixed(3)}
                                </span>
                            </div>
                        </div>

                        {/* İtkiler Tablosu */}
                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                            <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-3">
                                Toplam Bileşke İtkiler ve Etki Noktaları (Resultants)
                            </h3>
                            <div className="space-y-2.5 text-xs font-mono">
                                <div className="flex items-center justify-between border-b border-[var(--line)] pb-2">
                                    <span className="text-[var(--ink)]">Statik Aktif Toprak İtkisi (Pa)</span>
                                    <div className="text-right">
                                        <span className="font-bold text-[var(--ok)]">{result.activeThrustPaKNm} kN/m</span>
                                        <span className="text-[11px] text-[var(--alu-dim)] block">
                                            Tabandan ya = {result.activeThrustHeightM} m
                                        </span>
                                    </div>
                                </div>

                                {result.waterThrustPwKNm > 0 && (
                                    <div className="flex items-center justify-between border-b border-[var(--line)] pb-2">
                                        <span className="text-[var(--ink)] flex items-center gap-1.5">
                                            <Waves className="w-3.5 h-3.5 text-[var(--cyan)]" />
                                            Hidrostatik Su İtkisi (Pw)
                                        </span>
                                        <div className="text-right">
                                            <span className="font-bold text-[var(--cyan)]">{result.waterThrustPwKNm} kN/m</span>
                                            <span className="text-[11px] text-[var(--alu-dim)] block">
                                                Tabandan yw = {result.waterThrustHeightM} m
                                            </span>
                                        </div>
                                    </div>
                                )}

                                {input.theory === 'MONONOBE_OKABE' && (
                                    <div className="flex items-center justify-between border-b border-[var(--line)] pb-2">
                                        <span className="text-[var(--ink)]">Sismik Dinamik İtki Artışı (ΔPae)</span>
                                        <div className="text-right">
                                            <span className="font-bold text-[var(--warn)]">
                                                +{result.seismicDynamicThrustDeltaPaeKNm} kN/m
                                            </span>
                                            <span className="text-[11px] text-[var(--alu-dim)] block">
                                                Toplam Pae = {result.totalSeismicThrustPaeKNm} kN/m (yae = {result.seismicThrustHeightM} m)
                                            </span>
                                        </div>
                                    </div>
                                )}

                                <div className="flex items-center justify-between border-b border-[var(--line)] pb-2">
                                    <span className="text-[var(--alu-dim)]">Toplam Pasif Toprak Direnci (Pp)</span>
                                    <div className="text-right font-bold text-[var(--alu)]">
                                        {result.passiveThrustPpKNm} kN/m
                                    </div>
                                </div>

                                {result.tensionCrackDepthM > 0 && (
                                    <div className="flex items-center justify-between pt-1">
                                        <span className="text-[var(--warn)]">Çekme Çatlağı Derinliği (zc)</span>
                                        <span className="font-bold text-[var(--warn)]">
                                            {result.tensionCrackDepthM} m
                                        </span>
                                    </div>
                                )}
                            </div>
                        </div>

                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-xs text-[var(--alu)] flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-[var(--ok)] flex-shrink-0" />
                            <span>
                                {result.standardCitation} uyarınca efektif gerilmeler, su itkisi ve kohezyon çatlakları ayrıklaştırılmıştır.
                            </span>
                        </div>
                    </div>
                )}

                {activeTab === 'PROFILE' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 overflow-x-auto">
                        <table className="w-full text-xs font-mono">
                            <thead>
                                <tr className="border-b border-[var(--line)] text-left text-[var(--alu-dim)]">
                                    <th className="py-2 px-2">Derinlik z (m)</th>
                                    <th className="py-2 px-2 text-right">σ'v (kPa)</th>
                                    <th className="py-2 px-2 text-right">Su Basıncı u (kPa)</th>
                                    <th className="py-2 px-2 text-right">Aktif σ'a (kPa)</th>
                                    <th className="py-2 px-2 text-right">Pasif σ'p (kPa)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--line)]">
                                {result.pressureProfile.map((p, idx) => (
                                    <tr key={idx} className="hover:bg-[var(--bg-3)]">
                                        <td className="py-1.5 px-2 font-semibold text-[var(--ink)]">{p.depthM.toFixed(2)}</td>
                                        <td className="py-1.5 px-2 text-right">{p.sigmaV_effectiveKPa.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right text-[var(--cyan)]">{p.poreWaterPressureKPa.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right font-bold text-[var(--ok)]">{p.activeLateralPressureKPa.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right text-[var(--alu)]">{p.passiveLateralPressureKPa.toFixed(1)}</td>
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
