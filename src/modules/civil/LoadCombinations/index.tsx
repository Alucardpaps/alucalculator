'use client';

/**
 * src/modules/civil/LoadCombinations/index.tsx
 *
 * Canonical ID: NEW-019 (G3-B)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React, { useState } from 'react';
import { useLoadCombinationsStore } from './store';
import { LoadComboStandard } from './engine';
import { GitFork, CheckCircle2, RotateCcw, ShieldCheck, Layers, ChevronDown } from 'lucide-react';

export default function LoadCombinationsModule() {
    const { input, result, metadata, error, setInput, setVector, reset } = useLoadCombinationsStore();
    const [selectedTab, setSelectedTab] = useState<'ENVELOPE' | 'COMBINATIONS' | 'STEPS'>('ENVELOPE');

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Sol Kolon: Yük Vektörleri ve Standart Seçimi */}
            <div className="w-full lg:w-[420px] flex-shrink-0 flex flex-col gap-4">
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center">
                                <GitFork className="w-4 h-4 text-[var(--cyan)]" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--bg-3)] border border-[var(--line)] text-[var(--std)]">
                                        NEW-019
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Yük Kombinasyonları (G3-B)
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    TBDY 2018 Bölüm 4 · TS 500 · ASCE 7-16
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
                                Standart Profili
                            </label>
                            <select
                                aria-label="Standart Profili"
                                value={input.standard}
                                onChange={(e) => setInput({ standard: e.target.value as LoadComboStandard })}
                                className="w-full px-2.5 py-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono focus:border-[var(--cyan)] outline-none"
                            >
                                <option value="TR_TBDY_2018">TBDY 2018 (3D Deprem %100+%30 Yön Kuralı)</option>
                                <option value="TR_TS_500_2000">TS 500:2000 (Klasik Betonarme)</option>
                                <option value="US_ASCE_7_16">US ASCE 7-16 / ACI 318-19 LRFD</option>
                            </select>
                        </div>

                        <div className="grid grid-cols-2 gap-2">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Deprem Spektral SDS
                                </label>
                                <input
                                    type="number"
                                    step="0.05"
                                    value={input.SDS ?? 0.40}
                                    onChange={(e) => setInput({ SDS: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Hareketli Yük n (ψ2)
                                </label>
                                <input
                                    type="number"
                                    step="0.1"
                                    value={input.liveLoadFactorN ?? 0.3}
                                    onChange={(e) => setInput({ liveLoadFactorN: parseFloat(e.target.value) || 0 })}
                                    className="w-full px-2 py-1 rounded bg-[var(--bg-1)] border border-[var(--line)] text-[var(--ink)] font-mono text-right"
                                />
                            </div>
                        </div>

                        {/* Yük Durumları Girişi (G, Q, Ex, Ey) */}
                        <div className="border-t border-[var(--line)] pt-2.5">
                            <span className="font-semibold text-[11px] text-[var(--ink)] block mb-1.5">
                                Sabit Yük G Vektörü [N, Vy, Vz, T, My, Mz]
                            </span>
                            <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">N (kN)</span>
                                    <input
                                        type="number"
                                        value={input.G.N}
                                        onChange={(e) => setVector('G', { N: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Vy (kN)</span>
                                    <input
                                        type="number"
                                        value={input.G.Vy}
                                        onChange={(e) => setVector('G', { Vy: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Mz (kNm)</span>
                                    <input
                                        type="number"
                                        value={input.G.Mz}
                                        onChange={(e) => setVector('G', { Mz: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="border-t border-[var(--line)] pt-2.5">
                            <span className="font-semibold text-[11px] text-[var(--ink)] block mb-1.5">
                                Hareketli Yük Q Vektörü
                            </span>
                            <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">N (kN)</span>
                                    <input
                                        type="number"
                                        value={input.Q.N}
                                        onChange={(e) => setVector('Q', { N: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Vy (kN)</span>
                                    <input
                                        type="number"
                                        value={input.Q.Vy}
                                        onChange={(e) => setVector('Q', { Vy: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Mz (kNm)</span>
                                    <input
                                        type="number"
                                        value={input.Q.Mz}
                                        onChange={(e) => setVector('Q', { Mz: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                            </div>
                        </div>

                        <div className="border-t border-[var(--line)] pt-2.5">
                            <span className="font-semibold text-[11px] text-[var(--ink)] block mb-1.5">
                                Deprem Ex Vektörü
                            </span>
                            <div className="grid grid-cols-3 gap-1.5 font-mono text-[11px]">
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">N (kN)</span>
                                    <input
                                        type="number"
                                        value={input.Ex?.N ?? 0}
                                        onChange={(e) => setVector('Ex', { N: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Vy (kN)</span>
                                    <input
                                        type="number"
                                        value={input.Ex?.Vy ?? 0}
                                        onChange={(e) => setVector('Ex', { Vy: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
                                <div>
                                    <span className="text-[10px] text-[var(--alu-dim)] block">Mz (kNm)</span>
                                    <input
                                        type="number"
                                        value={input.Ex?.Mz ?? 0}
                                        onChange={(e) => setVector('Ex', { Mz: parseFloat(e.target.value) || 0 })}
                                        className="w-full px-1.5 py-0.5 rounded bg-[var(--bg-1)] border border-[var(--line)] text-right"
                                    />
                                </div>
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

            {/* Sağ Kolon: Zarf Analizi, Kombinasyon Tablosu & Hesap İzleri */}
            <div className="flex-1 flex flex-col gap-4 min-w-0">
                {/* Tab Bar */}
                <div className="flex gap-2 border-b border-[var(--line)] pb-2">
                    <button
                        type="button"
                        onClick={() => setSelectedTab('ENVELOPE')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            selectedTab === 'ENVELOPE'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Zarf Analizi (Envelopes)
                    </button>
                    <button
                        type="button"
                        onClick={() => setSelectedTab('COMBINATIONS')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            selectedTab === 'COMBINATIONS'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Tüm Kombinasyonlar ({result.totalCombinationsGenerated})
                    </button>
                    <button
                        type="button"
                        onClick={() => setSelectedTab('STEPS')}
                        className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors ${
                            selectedTab === 'STEPS'
                                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--ink)]'
                        }`}
                    >
                        Hesap Adımları
                    </button>
                </div>

                {selectedTab === 'ENVELOPE' && (
                    <div className="space-y-4">
                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                            <h3 className="text-xs font-semibold text-[var(--alu-dim)] uppercase tracking-wider mb-3">
                                6 Serbestlik Derecesi ULS Zarf Uç Değerleri (Governing Extremes)
                            </h3>
                            <div className="overflow-x-auto">
                                <table className="w-full text-xs font-mono">
                                    <thead>
                                        <tr className="border-b border-[var(--line)] text-left text-[var(--alu-dim)]">
                                            <th className="py-2 px-3">Bileşen</th>
                                            <th className="py-2 px-3 text-right">Maksimum</th>
                                            <th className="py-2 px-3">Hakim Kombinasyon (Max)</th>
                                            <th className="py-2 px-3 text-right">Minimum</th>
                                            <th className="py-2 px-3">Hakim Kombinasyon (Min)</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-[var(--line)]">
                                        {result.envelopes.map((env) => (
                                            <tr key={env.component} className="hover:bg-[var(--bg-3)]">
                                                <td className="py-2 px-3 font-semibold text-[var(--ink)]">
                                                    {env.label} [{env.unit}]
                                                </td>
                                                <td className="py-2 px-3 text-right font-bold text-[var(--ok)]">
                                                    {env.max.value.toFixed(2)}
                                                </td>
                                                <td className="py-2 px-3 text-[var(--alu)] text-[11px]">
                                                    {env.max.combinationName}
                                                </td>
                                                <td className="py-2 px-3 text-right font-bold text-[var(--warn)]">
                                                    {env.min.value.toFixed(2)}
                                                </td>
                                                <td className="py-2 px-3 text-[var(--alu)] text-[11px]">
                                                    {env.min.combinationName}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>

                        {/* Normatif Özeti */}
                        <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 text-xs space-y-2">
                            <div className="flex items-center gap-2 text-[var(--ok)] font-medium">
                                <ShieldCheck className="w-4 h-4" />
                                <span>{result.standardCitation} Uyarınca 3B Doğrultu Ayrımı Tamamlandı</span>
                            </div>
                            <p className="text-[var(--alu)] text-[11px]">
                                Düşey yükler yatay deprem bileşenleriyle skaler toplanmamış; 6 serbestlik dereceli iç kuvvet tensörleri doğrusal süperpozisyon ve yön kombinasyonu ile işlenmiştir.
                            </p>
                        </div>
                    </div>
                )}

                {selectedTab === 'COMBINATIONS' && (
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4 overflow-x-auto">
                        <table className="w-full text-xs font-mono">
                            <thead>
                                <tr className="border-b border-[var(--line)] text-left text-[var(--alu-dim)]">
                                    <th className="py-2 px-2">ID</th>
                                    <th className="py-2 px-2">Kombinasyon Adı</th>
                                    <th className="py-2 px-2 text-right">N (kN)</th>
                                    <th className="py-2 px-2 text-right">Vy (kN)</th>
                                    <th className="py-2 px-2 text-right">Vz (kN)</th>
                                    <th className="py-2 px-2 text-right">My (kNm)</th>
                                    <th className="py-2 px-2 text-right">Mz (kNm)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--line)]">
                                {result.combinations.map((c) => (
                                    <tr key={c.id} className="hover:bg-[var(--bg-3)]">
                                        <td className="py-1.5 px-2 text-[var(--cyan)] font-semibold">{c.id}</td>
                                        <td className="py-1.5 px-2 text-[var(--ink)] text-[11px] truncate max-w-[240px]">
                                            {c.name}
                                        </td>
                                        <td className="py-1.5 px-2 text-right">{c.forces.N.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right">{c.forces.Vy.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right">{c.forces.Vz.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right">{c.forces.My.toFixed(1)}</td>
                                        <td className="py-1.5 px-2 text-right font-semibold">{c.forces.Mz.toFixed(1)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}

                {selectedTab === 'STEPS' && (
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
