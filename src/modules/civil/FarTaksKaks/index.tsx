'use client';

/**
 * src/modules/civil/FarTaksKaks/index.tsx
 *
 * Canonical ID: NEW-002 (G3-A)
 * Design System: AluCalc Instrument v6 (token-only styling, zero hex colors, tabular-nums)
 */

import React from 'react';
import { useFarTaksKaksStore } from './store';
import { TrEffectiveDateRegime, ZoningStandardProfile } from './engine';
import { Building2, CheckCircle2, XCircle, RotateCcw, Scale, ShieldAlert } from 'lucide-react';

export default function FarTaksKaksModule() {
    const { input, result, metadata, error, setInput, reset } = useFarTaksKaksStore();

    return (
        <div className="flex flex-col lg:flex-row h-full bg-[var(--bg-0)] text-[var(--ink)] p-4 gap-4 overflow-y-auto">
            {/* Left Column: Zoning Inputs */}
            <div className="w-full lg:w-[390px] flex-shrink-0 flex flex-col gap-4">
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <div className="flex items-center justify-between mb-3">
                        <div className="flex items-center gap-2.5">
                            <div className="w-8 h-8 rounded-md bg-[var(--accent-soft)] border border-[var(--accent-line)] flex items-center justify-center">
                                <Building2 className="w-4 h-4 text-[var(--cyan)]" />
                            </div>
                            <div>
                                <div className="flex items-center gap-2">
                                    <span className="text-xs font-mono px-1.5 py-0.5 rounded bg-[var(--bg-3)] border border-[var(--line)] text-[var(--std)]">
                                        NEW-002
                                    </span>
                                    <h2 className="text-sm font-semibold text-[var(--ink)]">
                                        Emsal / TAKS / KAKS (G3-A)
                                    </h2>
                                </div>
                                <p className="text-[11px] text-[var(--alu-dim)] font-mono">
                                    PAİY 01.07.2026/33297 · BauNVO · US FAR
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
                                İmar Mevzuatı Profili
                            </label>
                            <select
                                aria-label="İmar Mevzuatı Profili"
                                value={input.countryProfile}
                                onChange={(e) =>
                                    setInput({ countryProfile: e.target.value as ZoningStandardProfile })
                                }
                                className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono text-[var(--ink)]"
                            >
                                <option value="TR_PAIY_2026_KONSOLIDE">
                                    TR — PAİY (RG 01.07.2026 / 33297 Konsolide)
                                </option>
                                <option value="DE_BAUNVO_2023">
                                    DE — BauNVO §§ 16–21a (GRZ / GFZ)
                                </option>
                                <option value="US_IBC_ZONING_FAR">
                                    US — Municipal Zoning (FAR / LCR)
                                </option>
                            </select>
                        </div>

                        {input.countryProfile === 'TR_PAIY_2026_KONSOLIDE' && (
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Yürürlük / Geçiş Rejimi (RG 01.07.2026 / 33297)
                                </label>
                                <select
                                    aria-label="Yürürlük ve Geçiş Rejimi"
                                    value={input.effectiveDateRegime}
                                    onChange={(e) =>
                                        setInput({
                                            effectiveDateRegime: e.target.value as TrEffectiveDateRegime
                                        })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono text-[var(--ink)]"
                                >
                                    <option value="POST_2026_07_01_33297">
                                        01.07.2026 / 33297 Sonrası Güncel Rejim
                                    </option>
                                    <option value="PRE_2026_07_01_TRANSITIONAL">
                                        Geçiş Hükmü / Kazanılmış Hak İncelemesi
                                    </option>
                                </select>
                            </div>
                        )}

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Kadastral Parsel (m²)
                                </label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.cadastralParcelAreaM2}
                                    onChange={(e) =>
                                        setInput({ cadastralParcelAreaM2: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Terk / DOP Miktarı (m²)
                                </label>
                                <input
                                    type="number"
                                    step="25"
                                    value={input.publicDeductionAreaM2}
                                    onChange={(e) =>
                                        setInput({ publicDeductionAreaM2: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Maks. TAKS / GRZ
                                </label>
                                <input
                                    type="number"
                                    step="0.05"
                                    value={input.maxAllowedTaks}
                                    onChange={(e) =>
                                        setInput({ maxAllowedTaks: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Maks. KAKS / Emsal
                                </label>
                                <input
                                    type="number"
                                    step="0.10"
                                    value={input.maxAllowedKaks}
                                    onChange={(e) =>
                                        setInput({ maxAllowedKaks: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-2 gap-2.5">
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    Taban Oturumu (m²)
                                </label>
                                <input
                                    type="number"
                                    step="20"
                                    value={input.groundFootprintAreaM2}
                                    onChange={(e) =>
                                        setInput({ groundFootprintAreaM2: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[11px] text-[var(--alu-dim)] mb-1">
                                    TAKS Muaf / Yan Tesis (m²)
                                </label>
                                <input
                                    type="number"
                                    step="10"
                                    value={input.footprintExemptOrAncillaryM2}
                                    onChange={(e) =>
                                        setInput({
                                            footprintExemptOrAncillaryM2: Number(e.target.value)
                                        })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                        </div>

                        <div className="grid grid-cols-3 gap-2">
                            <div>
                                <label className="block text-[10px] text-[var(--alu-dim)] mb-1">
                                    Toplam İnşaat (m²)
                                </label>
                                <input
                                    type="number"
                                    step="50"
                                    value={input.totalGrossConstructionAreaM2}
                                    onChange={(e) =>
                                        setInput({
                                            totalGrossConstructionAreaM2: Number(e.target.value)
                                        })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] text-[var(--alu-dim)] mb-1">
                                    Tam Muaf (m²)
                                </label>
                                <input
                                    type="number"
                                    step="25"
                                    value={input.fullExemptAreasM2}
                                    onChange={(e) =>
                                        setInput({ fullExemptAreasM2: Number(e.target.value) })
                                    }
                                    className="w-full bg-[var(--bg-3)] border border-[var(--line)] rounded-md px-2 py-1.5 font-mono tabular-nums text-[var(--ink)]"
                                />
                            </div>
                            <div>
                                <label className="block text-[10px] text-[var(--alu-dim)] mb-1">
                                    %30 Aday Muaf (m²)
                                </label>
                                <input
                                    type="number"
                                    step="25"
                                    value={input.capped30PercentCandidateAreasM2}
                                    onChange={(e) =>
                                        setInput({
                                            capped30PercentCandidateAreasM2: Number(e.target.value)
                                        })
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

                {/* Legal Disclaimer Box */}
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5 text-xs space-y-2">
                    <div className="flex items-center justify-between">
                        <span className="font-semibold text-[var(--warn)] flex items-center gap-1.5">
                            <Scale className="w-3.5 h-3.5" />
                            Hukuki ve Ruhsat Sınır Şerhi
                        </span>
                        <span className="font-mono text-[10px] text-[var(--muted)]">
                            SHA: {metadata.calculationHash}
                        </span>
                    </div>
                    <div className="p-2 rounded bg-[var(--bg-1)] border border-[var(--line-faint)] flex items-start gap-2">
                        {result.isOverallCompliant ? (
                            <CheckCircle2 className="w-3.5 h-3.5 text-[var(--ok)] flex-shrink-0 mt-0.5" />
                        ) : (
                            <XCircle className="w-3.5 h-3.5 text-[var(--bad)] flex-shrink-0 mt-0.5" />
                        )}
                        <span className="text-[11px] leading-relaxed font-medium text-[var(--ink)]">
                            {result.zoningEvaluationStatusLabel}
                        </span>
                    </div>
                    <p className="text-[11px] text-[var(--alu-dim)] leading-relaxed">
                        {result.legalDisclaimer}
                    </p>
                </div>
            </div>

            {/* Right Column: Readout, Steps, Assumptions & Invalidity Conditions */}
            <div className="flex-1 flex flex-col gap-4">
                <div className="grid grid-cols-2 xl:grid-cols-4 gap-3">
                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Net İmar Parseli</div>
                        <div className="text-xl font-bold font-mono tabular-nums text-[var(--ink)] mt-1">
                            {result.netParcelAreaM2.toFixed(1)} <span className="text-xs text-[var(--muted)]">m²</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            Emsal Hak: {result.maxAllowedEmsalAreaM2.toFixed(1)} m²
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Gerçekleşen TAKS / GRZ</div>
                        <div className="flex items-center gap-1.5 mt-1">
                            {result.isTaksCompliant ? (
                                <CheckCircle2 className="w-4 h-4 text-[var(--ok)]" />
                            ) : (
                                <XCircle className="w-4 h-4 text-[var(--bad)]" />
                            )}
                            <span className="text-xl font-bold font-mono tabular-nums text-[var(--ink)]">
                                {result.calculatedTaks.toFixed(3)}
                            </span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            Sınır: {input.maxAllowedTaks.toFixed(2)} ({result.taksUtilizationPct.toFixed(1)}%)
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Gerçekleşen KAKS / Emsal</div>
                        <div className="flex items-center gap-1.5 mt-1">
                            {result.isKaksCompliant ? (
                                <CheckCircle2 className="w-4 h-4 text-[var(--ok)]" />
                            ) : (
                                <XCircle className="w-4 h-4 text-[var(--bad)]" />
                            )}
                            <span className="text-xl font-bold font-mono tabular-nums text-[var(--cyan)]">
                                {result.calculatedKaks.toFixed(3)}
                            </span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            Sınır: {result.effectiveKaksMax.toFixed(2)} ({result.kaksUtilizationPct.toFixed(1)}%)
                        </div>
                    </div>

                    <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-3.5">
                        <div className="text-[11px] text-[var(--alu-dim)]">Kalan Emsal Kapasitesi</div>
                        <div
                            className={`text-xl font-bold font-mono tabular-nums mt-1 ${
                                result.remainingEmsalCapacityM2 >= 0
                                    ? 'text-[var(--ok)]'
                                    : 'text-[var(--bad)]'
                            }`}
                        >
                            {result.remainingEmsalCapacityM2.toFixed(1)}{' '}
                            <span className="text-xs text-[var(--muted)]">m²</span>
                        </div>
                        <div className="text-[11px] font-mono tabular-nums text-[var(--alu-dim)] mt-1">
                            %30 Muaf Kabul: {result.accepted30PercentExemptionM2.toFixed(1)} m²
                        </div>
                    </div>
                </div>

                {/* Calculation Steps Table */}
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--alu)] mb-3">
                        Deterministik İmar ve Emsal Hesap Adımları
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

                {/* Regulatory 4-Way Exemption Classification Table (PAİY Md. 5/8 & Md. 22) */}
                <div className="bg-[var(--bg-2)] border border-[var(--line)] rounded-lg p-4">
                    <h3 className="text-xs font-semibold uppercase tracking-wider text-[var(--cyan)] mb-3">
                        Mevzuat Sınıflandırma ve Hukuki Uygunluk Matrisi (PAİY Md. 5/8 &amp; Md. 22)
                    </h3>
                    <div className="overflow-x-auto">
                        <table className="w-full text-left text-xs border-collapse">
                            <thead>
                                <tr className="border-b border-[var(--line)] text-[var(--alu-dim)]">
                                    <th className="py-1.5 pr-3 font-medium">Hukuki Kategori</th>
                                    <th className="py-1.5 pr-3 font-medium">Yasal Dayanak</th>
                                    <th className="py-1.5 pr-3 font-medium">Kapsam ve Nitelik</th>
                                    <th className="py-1.5 text-right font-medium">Hesaplanan Alan</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-[var(--line-faint)]">
                                {result.exemptionClassificationSummary.map((cat) => (
                                    <tr key={cat.category}>
                                        <td className="py-2 pr-3 font-medium text-[var(--ink)]">{cat.label}</td>
                                        <td className="py-2 pr-3 font-mono text-[11px] text-[var(--alu)]">{cat.statutoryBasis}</td>
                                        <td className="py-2 pr-3 text-[11px] text-[var(--alu-dim)]">{cat.description}</td>
                                        <td className="py-2 text-right font-mono font-semibold tabular-nums text-[var(--ink)]">
                                            {cat.totalAreaM2.toFixed(2)} m²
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
                            Mühendislik ve Mevzuat Varsayımları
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
