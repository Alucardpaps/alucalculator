'use client';

/**
 * src/modules/civil/StairGeometry/index.tsx
 *
 * Canonical ID: NEW-010 (G3-A)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React from 'react';
import { useStairGeometryStore } from './store';
import { StairBuildingUsage, StairStandardProfile } from './engine';
import { TrendingUp, CheckCircle2, XCircle, RotateCcw, FileCheck2, ShieldAlert } from 'lucide-react';

export default function StairGeometryModule() {
    const { input, result, metadata, error, setInput, reset } = useStairGeometryStore();

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Left Column: Controls */}
            <div className="w-full lg:w-[380px] flex-shrink-0 flex flex-col gap-4">
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center">
                                <TrendingUp className="w-4 h-4 text-[var(--cyan)]" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--bg-3)] border border-[var(--line)] text-[var(--std)]">
                                        NEW-010
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Merdiven Geometrisi (G3-A)
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    PAİY Md.31 · DIN 18065 · IBC 2024 §1011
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
                                aria-label="Merdiven Standart Profili"
                                value={input.countryProfile}
                                onChange={(e) =>
                                    setInput({ countryProfile: e.target.value as StairStandardProfile })
                                }
                                className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono text-[var(--ink)]"
                            >
                                <option value="TR_PAIY_BYKHY">
                                    TR — PAİY Md. 31 & BYKHY Md. 38–41
                                </option>
                                <option value="DE_DIN_18065_2020_08">
                                    DE — DIN 18065:2020-08 (Gebäudetreppen)
                                </option>
                                <option value="US_IBC_2024_1011">
                                    US — IBC 2024 Section 1011 (Stairways)
                                </option>
                            </select>
                        </div>

                        <div>
                            <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                Bina / Merdiven Kullanım Sınıfı
                            </label>
                            <select
                                aria-label="Bina ve Merdiven Kullanım Sınıfı"
                                value={input.buildingUsage}
                                onChange={(e) =>
                                    setInput({ buildingUsage: e.target.value as StairBuildingUsage })
                                }
                                className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono text-[var(--ink)]"
                            >
                                <option value="RESIDENTIAL_COMMON">
                                    Konut Ortak Merdiveni / Notwendige Treppe
                                </option>
                                <option value="PUBLIC_NON_RESIDENTIAL">
                                    Umumi / Kamu / Ofis Binası (h ≤ 160 mm)
                                </option>
                                <option value="INTERNAL_DWELLING">
                                    Konut İçi (Dubleks / ≤ 2 Bağımsız Bölüm)
                                </option>
                                <option value="FIRE_ESCAPE">
                                    Yangın Kaçış Merdiveni (BYKHY / IBC)
                                </option>
                            </select>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Kat Yüksekliği H_kat (mm)
                                </label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.floorToFloorHeightMm}
                                    onChange={(e) =>
                                        setInput({ floorToFloorHeightMm: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Hedef Rıht h_hedef (mm)
                                </label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.targetRiserHeightMm}
                                    onChange={(e) =>
                                        setInput({ targetRiserHeightMm: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Basamak Genişliği b (mm)
                                </label>
                                <input
                                    type="number"
                                    step="5"
                                    value={input.treadGoingMm}
                                    onChange={(e) =>
                                        setInput({ treadGoingMm: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Kol Adedi (n_kol)
                                </label>
                                <input
                                    type="number"
                                    step="1"
                                    min="1"
                                    max="6"
                                    value={input.flightCount}
                                    onChange={(e) =>
                                        setInput({ flightCount: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                            <div>
                                <label className="block text-[10px] text-[var(--alu-dim)] mb-1">
                                    Net Kol Genişliği (mm)
                                </label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.clearWidthMm}
                                    onChange={(e) =>
                                        setInput({ clearWidthMm: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] text-[var(--alu-dim)] mb-1">
                                    Baş Yüksekliği (mm)
                                </label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.headroomMm}
                                    onChange={(e) =>
                                        setInput({ headroomMm: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] text-[var(--alu-dim)] mb-1">
                                    Sahanlık Boyu (mm)
                                </label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.landingLengthMm}
                                    onChange={(e) =>
                                        setInput({ landingLengthMm: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2 py-1.5 font-mono tabular-nums text-[var(--ink)]"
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

                {/* Standard Citation */}
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5 text-xs space-y-1.5">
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

            {/* Right Column: Readout, Normative Checks, Steps & Boundaries */}
            <div className="flex-1 flex flex-col gap-4">
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Rıht Adedi ve Yüksekliği</div>
                        <div className="text-xl font-bold font-mono tabular-nums text-[var(--ink)] mt-1">
                            {result.totalRiserCount} × {result.actualRiserHeightMm.toFixed(1)}{' '}
                            <span className="text-xs text-[var(--muted)]">mm</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            Kol Başına Maks: {result.maxRisersPerFlight} rıht
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Blondel Kuralı (2h + b)</div>
                        <div className="text-xl font-bold font-mono tabular-nums text-[var(--cyan)] mt-1">
                            {result.blondelMeasureMm.toFixed(1)}{' '}
                            <span className="text-xs text-[var(--muted)]">mm</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            Konfor (b-h): {result.comfortMeasureMm.toFixed(1)} mm
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Eğim Açısı ve Yatay Boy</div>
                        <div className="text-xl font-bold font-mono tabular-nums text-[var(--ink)] mt-1">
                            {result.slopeAngleDeg.toFixed(1)}°{' '}
                            <span className="text-xs text-[var(--muted)]">
                                ({result.slopeRatioPct.toFixed(1)}%)
                            </span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            Tek Kol: {result.singleFlightHorizontalRunMm.toFixed(0)} mm
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Mevzuat Uygunluğu</div>
                        <div className="flex items-center gap-1.5 mt-1">
                            {result.isOverallCompliant ? (
                                <CheckCircle2 className="w-4 h-4 text-[var(--ok)]" />
                            ) : (
                                <XCircle className="w-4 h-4 text-[var(--bad)]" />
                            )}
                            <span
                                className={`text-base font-bold font-mono ${
                                    result.isOverallCompliant
                                        ? 'text-[var(--ok)]'
                                        : 'text-[var(--bad)]'
                                }`}
                            >
                                {result.isOverallCompliant ? 'UYGUN' : 'UYGUNSUZ'}
                            </span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            {result.checks.filter((c) => c.passed).length} / {result.checks.length} Kontrol
                        </div>
                    </div>
                </div>

                {/* Normative Check Matrix */}
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--alu)] mb-3">
                        Mevzuat Sınır Denetimi Tablosu
                    </h3>
                    <div className="grid grid-cols-1 md:grid-cols-2 gap-2 text-xs">
                        {result.checks.map((chk) => (
                            <div
                                key={chk.id}
                                className="flex items-center justify-between p-2 rounded bg-[var(--bg-3)] border border-[var(--line)]"
                            >
                                <div>
                                    <div className="font-medium text-[var(--ink)]">{chk.parameter}</div>
                                    <div className="text-[11px] font-mono text-[var(--alu-dim)]">
                                        Kural: {chk.limitRule}
                                    </div>
                                </div>
                                <div className="text-right font-mono tabular-nums">
                                    <div
                                        className={`font-semibold ${
                                            chk.passed ? 'text-[var(--ok)]' : 'text-[var(--bad)]'
                                        }`}
                                    >
                                        {chk.actualValue}
                                    </div>
                                    <div className="text-[10px] text-[var(--muted)]">
                                        {chk.passed ? 'GEÇTİ' : 'KALDI'}
                                    </div>
                                </div>
                            </div>
                        ))}
                    </div>
                </div>

                {/* Calculation Steps Table */}
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--alu)] mb-3">
                        Deterministik Hesap Adımları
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
