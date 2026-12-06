'use client';

/**
 * src/modules/civil/GrossNetFloorArea/index.tsx
 *
 * Canonical ID: NEW-001 (G3-A)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React from 'react';
import { useGrossNetFloorAreaStore } from './store';
import { FloorAreaStandardProfile } from './engine';
import { Layers, CheckCircle2, AlertTriangle, RotateCcw, FileCheck2, ShieldAlert } from 'lucide-react';

export default function GrossNetFloorAreaModule() {
    const { input, result, metadata, error, setInput, reset } = useGrossNetFloorAreaStore();

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Left Column: Normative Profile & Area Inputs */}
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
                                        NEW-001
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Brüt / Net Kat Alanı (G3-A)
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    DIN 277:2021-08 · ISO 9836 · TR PAİY 2026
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
                                Mevzuat / Standart Profili
                            </label>
                            <select
                                aria-label="Mevzuat ve Standart Profili"
                                value={input.countryProfile}
                                onChange={(e) =>
                                    setInput({ countryProfile: e.target.value as FloorAreaStandardProfile })
                                }
                                className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 text-xs font-mono text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)]"
                            >
                                <option value="DE_DIN_277_2021_08">
                                    DE — DIN 277:2021-08 (BGF = KGF + NRF)
                                </option>
                                <option value="TR_PAIY_2026_KONSOLIDE">
                                    TR — PAİY (RG 01.07.2026 / 33297 Konsolide)
                                </option>
                                <option value="INT_ISO_9836_2017">
                                    INT — ISO 9836:2017 (Intra-Muros / GFA)
                                </option>
                            </select>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Kat Brüt Alanı BGF (m²)
                                </label>
                                <input
                                    type="number"
                                    step="10"
                                    value={input.grossFloorAreaM2}
                                    onChange={(e) => setInput({ grossFloorAreaM2: Number(e.target.value) })}
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Kat Adedi (n_kat)
                                </label>
                                <input
                                    type="number"
                                    step="1"
                                    min="1"
                                    value={input.storeyCount}
                                    onChange={(e) => setInput({ storeyCount: Number(e.target.value) })}
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Taşıyıcı / Duvar KGF (m²)
                                </label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.structuralWallColumnAreaM2}
                                    onChange={(e) =>
                                        setInput({ structuralWallColumnAreaM2: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Teknik Hacim TF (m²)
                                </label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.technicalAreaM2}
                                    onChange={(e) => setInput({ technicalAreaM2: Number(e.target.value) })}
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Sirkülasyon VF (m²)
                                </label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.circulationAreaM2}
                                    onChange={(e) => setInput({ circulationAreaM2: Number(e.target.value) })}
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Balkon / Teras (m²)
                                </label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.balconyTerraceAreaM2}
                                    onChange={(e) => setInput({ balconyTerraceAreaM2: Number(e.target.value) })}
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                        </div>
                    </div>

                    {error && (
                        <div
                            role="alert"
                            className="mt-3 p-2.5 rounded-md bg-[var(--bad-soft)] border border-[var(--bad)] text-[var(--bad)] text-xs flex items-start gap-2"
                        >
                            <ShieldAlert className="w-4 h-4 flex-shrink-0 mt-0.5" />
                            <span>{error}</span>
                        </div>
                    )}
                </div>

                {/* Normative Citation & Hash Box */}
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--alu)] flex items-center gap-1.5">
                            <FileCheck2 className="w-3.5 h-3.5 text-[var(--std)]" />
                            Aktif Standart Referansı
                        </span>
                        <span className="font-mono text-[10px] text-[var(--muted)]">
                            SHA: {metadata.calculationHash}
                        </span>
                    </div>
                    <p className="font-mono text-[11px] text-[var(--ink)] leading-relaxed">
                        {result.standardCitation}
                    </p>
                </div>
            </div>

            {/* Right Column: Readout, Steps, Assumptions & Invalidity Conditions */}
            <div className="flex-1 flex flex-col gap-4">
                {/* Primary Readout Cards */}
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Brüt Alan (BGF)</div>
                        <div className="text-xl font-bold font-mono tabular-nums text-[var(--ink)] mt-1">
                            {result.BGF_m2.toFixed(2)} <span className="text-xs text-[var(--muted)]">m²/kat</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            Toplam: {result.totalBGF_m2.toFixed(1)} m²
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">
                            Nettoraumfläche (NRF)
                        </div>
                        <div className="text-xl font-bold font-mono tabular-nums text-[var(--cyan)] mt-1">
                            {result.NRF_m2.toFixed(2)} <span className="text-xs text-[var(--muted)]">m²/kat</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            NRF/BGF: {(result.netToGrossRatio * 100).toFixed(1)}%
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">
                            {input.countryProfile === 'TR_PAIY_2026_KONSOLIDE'
                                ? 'Bağımsız Bölüm Net (PAİY Md. 4)'
                                : 'Nutzungsfläche (NUF)'}
                        </div>
                        <div className="text-xl font-bold font-mono tabular-nums text-[var(--ok)] mt-1">
                            {result.NUF_m2.toFixed(2)} <span className="text-xs text-[var(--muted)]">m²/kat</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            {input.countryProfile === 'TR_PAIY_2026_KONSOLIDE'
                                ? `Açık Balkon (Ayrı): ${result.trBalconyAreaM2.toFixed(2)} m²`
                                : `NUF/BGF: ${(result.usableToGrossRatio * 100).toFixed(1)}%`}
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">
                            Verimlilik & KGF Oranı
                        </div>
                        <div className="flex items-center gap-1.5 mt-1">
                            {result.meetsTargetEfficiency ? (
                                <CheckCircle2 className="w-4 h-4 text-[var(--ok)]" />
                            ) : (
                                <AlertTriangle className="w-4 h-4 text-[var(--warn)]" />
                            )}
                            <span className="text-base font-bold font-mono tabular-nums text-[var(--ink)]">
                                {result.meetsTargetEfficiency ? 'UYGUN' : 'DÜŞÜK VERİM'}
                            </span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            KGF/BGF: {(result.constructionAreaRatio * 100).toFixed(1)}%
                        </div>
                    </div>
                </div>

                {/* Step-by-Step Calculation Table */}
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--alu)] mb-3">
                        Deterministik Hesap Adımları (DIN 277:2021-08 / PAİY)
                    </h3>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                            <thead>
                                <tr className="border-b border-[var(--line)] text-[var(--alu-dim)]">
                                    <th className="py-1.5 pr-3 font-medium">#</th>
                                    <th className="py-1.5 pr-3 font-medium">Hesap Kalemi</th>
                                    <th className="py-1.5 pr-3 font-medium">Formül</th>
                                    <th className="py-1.5 pr-3 font-medium">Yerine Koyma</th>
                                    <th className="py-1.5 text-right font-medium">Sonuç</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--line-faint)] font-mono tabular-nums">
                                {result.calculationSteps.map((step) => (
                                    <tr key={step.stepNumber}>
                                        <td className="py-2 pr-3 text-[var(--muted)]">{step.stepNumber}</td>
                                        <td className="py-2 pr-3 font-sans text-[var(--ink)]">{step.label}</td>
                                        <td className="py-2 pr-3 text-[var(--alu)]">{step.formula}</td>
                                        <td className="py-2 pr-3 text-[var(--alu-dim)]">{step.substitution}</td>
                                        <td className="py-2 text-right font-semibold text-[var(--ink)]">
                                            {step.value} {step.unit}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Assumptions & Invalidity Conditions */}
                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                        <h4 className="text-xs font-semibold text-[var(--alu)] mb-2">
                            Mühendislik Varsayımları
                        </h4>
                        <ul className="space-y-1.5 text-xs text-[var(--alu-dim)] list-disc pl-4">
                            {result.assumptions.map((item, idx) => (
                                <li key={idx}>{item}</li>
                            ))}
                        </ul>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                        <h4 className="text-xs font-semibold text-[var(--warn)] mb-2">
                            Sonucun Geçersiz Olacağı Durumlar (Sınır Koşulları)
                        </h4>
                        <ul className="space-y-1.5 text-xs text-[var(--alu-dim)] list-disc pl-4">
                            {result.invalidityConditions.map((item, idx) => (
                                <li key={idx}>{item}</li>
                            ))}
                        </ul>
                    </div>
                </div>
            </div>
        </div>
    );
}
