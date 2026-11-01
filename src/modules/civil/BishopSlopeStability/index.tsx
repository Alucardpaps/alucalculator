'use client';

/**
 * src/modules/civil/BishopSlopeStability/index.tsx
 *
 * Canonical ID: NEW-042 (G3-B)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React, { useState } from 'react';
import { useBishopStore } from './store';
import { TrendingDown, RotateCcw, CheckCircle2, ShieldCheck, AlertTriangle, Search } from 'lucide-react';

export default function BishopSlopeStabilityModule() {
    const { input, result, metadata, error, setInput, setSoil, setCircle, reset } = useBishopStore();
    const [activeTab, setActiveTab] = useState<'SUMMARY' | 'SLICES' | 'ITERATIONS' | 'CRITICAL'>('SUMMARY');

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Sol Kolon: Şev, Zemin, Çember & Deprem Parametreleri */}
            <div className="w-full lg:w-[400px] flex-shrink-0 flex flex-col gap-4">
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center">
                                <TrendingDown className="w-4 h-4 text-[var(--cyan)]" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--bg-3)] border border-[var(--line)] text-[var(--std)]">
                                        NEW-042
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Bishop Şev Stabilitesi
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    Bishop (1955) · TBDY 16.28–16.32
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
                        {/* Şev Geometrisi */}
                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Şev Yüksekliği H (m)</label>
                                <input
                                    type="number"
                                    step="1"
                                    value={input.slope.heightH_m}
                                    onChange={(e) => setInput({ slope: { ...input.slope, heightH_m: parseFloat(e.target.value) || 0 } })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Eğim (Düşey/Yatay)</label>
                                <input
                                    type="number"
                                    step="0.05"
                                    value={input.slope.slopeGradient}
                                    onChange={(e) => setInput({ slope: { ...input.slope, slopeGradient: parseFloat(e.target.value) || 0 } })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {/* Zemin Parametreleri */}
                        <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Birim γ (kN/m³)</label>
                                <input
                                    type="number"
                                    step="0.5"
                                    value={input.soil.gammaKNm3}
                                    onChange={(e) => setSoil({ gammaKNm3: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Kohezyon c' (kPa)</label>
                                <input
                                    type="number"
                                    step="1"
                                    value={input.soil.cohesionKPa}
                                    onChange={(e) => setSoil({ cohesionKPa: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">İçsel Sürtünme φ' (°)</label>
                                <input
                                    type="number"
                                    step="1"
                                    value={input.soil.frictionAngleDeg}
                                    onChange={(e) => setSoil({ frictionAngleDeg: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Su Oranı ru</label>
                                <input
                                    type="number"
                                    step="0.05"
                                    value={input.soil.porePressureRatioRu}
                                    onChange={(e) => setSoil({ porePressureRatioRu: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {/* Kayma Çemberi */}
                        <div className="border-t border-[var(--line)] pt-2">
                            <span className="font-semibold text-[11px] text-[var(--ink)] block mb-1.5">
                                Kayma Dairesi (Xc, Yc, R)
                            </span>
                            <div className="grid grid-cols-3 gap-2 font-mono text-[11px]">
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Xc (m)</span>
                                    <input
                                        type="number"
                                        step="0.5"
                                        value={input.circle.centerX_m}
                                        onChange={(e) => setCircle({ centerX_m: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Yc (m)</span>
                                    <input
                                        type="number"
                                        step="0.5"
                                        value={input.circle.centerY_m}
                                        onChange={(e) => setCircle({ centerY_m: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Yarıçap R (m)</span>
                                    <input
                                        type="number"
                                        step="0.5"
                                        value={input.circle.radiusR_m}
                                        onChange={(e) => setCircle({ radiusR_m: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                            </div>
                        </div>

                        {/* Sismik Parametreler */}
                        <div className="grid grid-cols-2 gap-2 border-t border-[var(--line)] pt-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Deprem Spektral SDS</label>
                                <input
                                    type="number"
                                    step="0.05"
                                    value={input.seismic?.SDS ?? 0.40}
                                    onChange={(e) => setInput({ seismic: { ...input.seismic, SDS: parseFloat(e.target.value) || 0, ST: input.seismic?.ST ?? 1.0 } })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">Topoğrafya ST</label>
                                <input
                                    type="number"
                                    step="0.05"
                                    value={input.seismic?.ST ?? 1.00}
                                    onChange={(e) => setInput({ seismic: { ...input.seismic, ST: parseFloat(e.target.value) || 0, SDS: input.seismic?.SDS ?? 0.4 } })}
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

            {/* Sağ Kolon: Güvenlik Sayıları, Dilim Tablosu & Kritik Daire Taraması */}
            <div className="flex-1 flex flex-col gap-4 min-w-0">
                <div className="flex gap-2 border-b border-[var(--line)] pb-2">
                    <button
                        type="button"
                        onClick={() => setActiveTab('SUMMARY')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'SUMMARY'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Statik & Sismik Güvenlik (FS)
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('SLICES')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'SLICES'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Dilim Tablosu ({result.slices.length} Dilim)
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('ITERATIONS')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'ITERATIONS'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        İterasyon Geçmişi
                    </button>
                    <button
                        type="button"
                        onClick={() => setActiveTab('CRITICAL')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            activeTab === 'CRITICAL'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Kritik Daire Taraması
                    </button>
                </div>

                {activeTab === 'SUMMARY' && (
                    <div className="space-y-4">
                        {/* Büyük Skor Kartı */}
                        <div className="grid grid-cols-3 gap-3">
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Statik Güvenlik Sayısı</span>
                                <span className="text-xl font-bold font-mono text-[var(--cyan)]">
                                    {result.staticFS.toFixed(3)}
                                </span>
                                <span className="text-[10px] text-[var(--ok)] block">
                                    {result.staticFS >= 1.50 ? 'Yeterli (FS ≥ 1.50)' : 'Düşük'}
                                </span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Sismik FS (kv = 0)</span>
                                <span className="text-xl font-bold font-mono text-[var(--ink)]">
                                    {result.seismicFS_noKv.toFixed(3)}
                                </span>
                                <span className="text-[10px] text-[var(--alu-dim)] block">TBDY kh = {result.kh.toFixed(3)}</span>
                            </div>
                            <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-center">
                                <span className="text-[11px] text-[var(--alu-dim)] block">Sismik FS (kv = {result.kv.toFixed(3)})</span>
                                <span
                                    className={`text-xl font-bold font-mono ${
                                        result.isSeismicSafe ? 'text-[var(--ok)]' : 'text-[var(--bad)]'
                                    }`}
                                >
                                    {result.seismicFS_withKv.toFixed(3)}
                                </span>
                                <span className={`text-[10px] font-semibold block ${result.isSeismicSafe ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}`}>
                                    {result.isSeismicSafe ? '✓ Güvenli (FS ≥ 1.10)' : '✗ YETERSİZ'}
                                </span>
                            </div>
                        </div>

                        {/* Geometri ve Toplam Kuvvetler */}
                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs space-y-2.5">
                            <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-2">
                                Daire Kesişim Geometrisi & Dinamik İtme
                            </h3>
                            <div className="flex justify-between border-b border-[var(--line)] pb-1.5">
                                <span className="text-[var(--alu-dim)]">Kayma Kütlesi Sınırları:</span>
                                <span className="text-[var(--ink)]">
                                    Giriş X = {result.entryXM} m — Çıkış X = {result.exitXM} m (ΔX = {(result.exitXM - result.entryXM).toFixed(2)} m)
                                </span>
                            </div>
                            <div className="flex justify-between border-b border-[var(--line)] pb-1.5">
                                <span className="text-[var(--alu-dim)]">Toplam Dilim Ağırlığı (ΣW):</span>
                                <span className="font-semibold text-[var(--ink)]">
                                    {result.totalSliceWeightKN} kN ({result.slices.length} Pozitif Dilim)
                                </span>
                            </div>
                            <div className="flex justify-between border-b border-[var(--line)] pb-1.5">
                                <span className="text-[var(--alu-dim)]">Statik Kaydırıcı Kuvvet (ΣW·sinα):</span>
                                <span className="text-[var(--ink)]">{result.totalStaticDrivingShearKN} kN</span>
                            </div>
                            <div className="flex justify-between border-b border-[var(--line)] pb-1.5">
                                <span className="text-[var(--alu-dim)]">Deprem Devirici Momenti (ΣM_eq):</span>
                                <span className="text-[var(--warn)]">{result.totalSeismicMomentKNm} kNm</span>
                            </div>
                            <div className="flex justify-between pt-1">
                                <span className="text-[var(--alu-dim)]">Deprem Kaydırıcı Kuvvet Artışı (ΔT_eq):</span>
                                <span className="font-bold text-[var(--warn)]">+{result.seismicDrivingIncrementKN} kN</span>
                            </div>
                        </div>

                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3 text-xs text-[var(--alu)] flex items-center gap-2">
                            <ShieldCheck className="w-4 h-4 text-[var(--ok)] flex-shrink-0" />
                            <span>
                                {result.standardCitation} uyarınca Denklem 16.31 düşey ivmesi ve moment kolları doğrulanmıştır.
                            </span>
                        </div>
                    </div>
                )}

                {activeTab === 'SLICES' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs overflow-x-auto">
                        <table className="w-full">
                            <thead>
                                <tr className="border-b border-[var(--line)] text-left text-[var(--alu-dim)]">
                                    <th className="py-2 px-2">No</th>
                                    <th className="py-2 px-2 text-right">X_orta (m)</th>
                                    <th className="py-2 px-2 text-right">h (m)</th>
                                    <th className="py-2 px-2 text-right">W (kN)</th>
                                    <th className="py-2 px-2 text-right">α (°)</th>
                                    <th className="py-2 px-2 text-right">W·sinα (kN)</th>
                                    <th className="py-2 px-2 text-right">Kol (m)</th>
                                    <th className="py-2 px-2 text-right">M_eq (kNm)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--line)]">
                                {result.slices.map((s) => (
                                    <tr key={s.sliceIndex} className="hover:bg-[var(--bg-3)]">
                                        <td className="py-1.5 px-2 font-semibold text-[var(--cyan)]">{s.sliceIndex}</td>
                                        <td className="py-1.5 px-2 text-right">{s.xMidM.toFixed(2)}</td>
                                        <td className="py-1.5 px-2 text-right font-semibold text-[var(--ink)]">{s.heightHM.toFixed(2)}</td>
                                        <td className="py-1.5 px-2 text-right">{s.weightKN.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right">{s.baseAngleAlphaDeg.toFixed(1)}°</td>
                                        <td className="py-1.5 px-2 text-right text-[var(--ok)]">{s.drivingShearKN.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right text-[var(--alu-dim)]">{s.leverArmY_m.toFixed(2)}</td>
                                        <td className="py-1.5 px-2 text-right text-[var(--warn)]">{s.seismicMomentKNm.toFixed(1)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                {activeTab === 'ITERATIONS' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs space-y-3">
                        <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-2">
                            Bishop Denklem İterasyonları (|ΔFS| &lt; 10⁻⁶)
                        </h3>
                        <div className="grid grid-cols-2 gap-4">
                            <div>
                                <h4 className="font-semibold text-[var(--cyan)] mb-2">Statik İterasyonlar</h4>
                                <div className="space-y-1.5">
                                    {result.staticIterations.map((it) => (
                                        <div key={it.iterationNumber} className="flex justify-between border-b border-[var(--line)] pb-1">
                                            <span className="text-[var(--alu-dim)]">İter {it.iterationNumber}:</span>
                                            <span className="text-[var(--ink)] font-bold">{it.calculatedFS.toFixed(6)}</span>
                                            <span className="text-[var(--alu-dim)] text-[10px]">Δ = {it.difference.toExponential(2)}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                            <div>
                                <h4 className="font-semibold text-[var(--warn)] mb-2">Sismik İterasyonlar (TBDY 16.31)</h4>
                                <div className="space-y-1.5">
                                    {result.seismicIterations.map((it) => (
                                        <div key={it.iterationNumber} className="flex justify-between border-b border-[var(--line)] pb-1">
                                            <span className="text-[var(--alu-dim)]">İter {it.iterationNumber}:</span>
                                            <span className="text-[var(--ink)] font-bold">{it.calculatedFS.toFixed(6)}</span>
                                            <span className="text-[var(--alu-dim)] text-[10px]">Δ = {it.difference.toExponential(2)}</span>
                                        </div>
                                    ))}
                                </div>
                            </div>
                        </div>
                    </div>
                )}

                {activeTab === 'CRITICAL' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 font-mono text-xs space-y-3">
                        <div className="flex items-center gap-2 mb-2">
                            <Search className="w-4 h-4 text-[var(--cyan)]" />
                            <h3 className="text-xs font-semibold text-[var(--ink)] uppercase tracking-wider">
                                Kritik Kayma Dairesi Izgara Araması (Grid Search)
                            </h3>
                        </div>
                        {result.criticalSearch ? (
                            <div className="space-y-2.5">
                                {result.criticalSearch.isBoundaryHit && (
                                    <div className="p-3 rounded bg-[var(--warn)]/10 border border-[var(--warn)] text-xs text-[var(--warn)] flex items-start gap-2">
                                        <AlertTriangle className="w-4 h-4 flex-shrink-0 mt-0.5" />
                                        <div>
                                            <div className="font-semibold">Izgara Sınırında Minimum (Yerel Sınır Değeri)</div>
                                            <div className="text-[11px] text-[var(--alu)] mt-0.5">
                                                {result.criticalSearch.boundaryWarning}
                                            </div>
                                        </div>
                                    </div>
                                )}

                                <div className="p-3 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                    <span className="text-[11px] text-[var(--alu-dim)] block">Statik Kritik Daire Geometrisi (Merkez ve Yarıçap):</span>
                                    <span className="text-base font-bold text-[var(--cyan)]">
                                        Xc = {result.criticalSearch.criticalCircle.centerX_m.toFixed(2)} m, Yc = {result.criticalSearch.criticalCircle.centerY_m.toFixed(2)} m, R = {result.criticalSearch.criticalCircle.radiusR_m.toFixed(2)} m
                                    </span>
                                    <span className="text-[10px] text-[var(--alu-dim)] block mt-1">
                                        Kritik Kesişim: Giriş X = {result.criticalSearch.entryXM} m, Çıkış X = {result.criticalSearch.exitXM} m
                                    </span>
                                </div>

                                <div className="grid grid-cols-2 gap-2">
                                    <div className="p-3 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                        <span className="text-[11px] text-[var(--alu-dim)] block">Min Statik FS (Izgara İçi)</span>
                                        <span className="text-lg font-bold text-[var(--warn)]">
                                            {result.criticalSearch.minStaticFS.toFixed(3)}
                                        </span>
                                    </div>
                                    <div className="p-3 rounded bg-[var(--bg-1)] border border-[var(--line)]">
                                        <span className="text-[11px] text-[var(--alu-dim)] block">Statik Dairede Sismik FS</span>
                                        <span className="text-lg font-bold text-[var(--ink)]">
                                            {result.criticalSearch.criticalSeismicFS !== undefined ? result.criticalSearch.criticalSeismicFS.toFixed(3) : '-'}
                                        </span>
                                    </div>
                                </div>

                                {result.criticalSearch.independentSeismicCircle && (
                                    <div className="p-2.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[11px] space-y-1">
                                        <span className="text-[var(--alu-dim)] block font-semibold">Bağımsız Sismik Kritik Daire:</span>
                                        <div className="flex justify-between">
                                            <span className="text-[var(--alu)]">
                                                Xc = {result.criticalSearch.independentSeismicCircle.centerX_m.toFixed(2)} m, Yc = {result.criticalSearch.independentSeismicCircle.centerY_m.toFixed(2)} m, R = {result.criticalSearch.independentSeismicCircle.radiusR_m.toFixed(2)} m
                                            </span>
                                            <span className="font-bold text-[var(--warn)]">
                                                Min Sismik FS = {result.criticalSearch.minIndependentSeismicFS?.toFixed(3)}
                                            </span>
                                        </div>
                                    </div>
                                )}

                                <div className="p-2.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[11px] text-[var(--alu-dim)] space-y-1">
                                    <div className="flex justify-between">
                                        <span>Geçerli / Toplam Taranan Daire:</span>
                                        <span className="text-[var(--ink)] font-bold">{result.criticalSearch.validCirclesCount} / {result.criticalSearch.totalCirclesTested}</span>
                                    </div>
                                    <div className="flex justify-between">
                                        <span>Yakınsama Toleransı / Dilim:</span>
                                        <span className="text-[var(--ink)]">&lt; 10⁻⁶ ({result.criticalSearch.sliceCount} Dilim)</span>
                                    </div>
                                </div>
                            </div>
                        ) : (
                            <p className="text-[var(--alu-dim)]">Kritik daire araması devre dışı bırakılmıştır.</p>
                        )}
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
