'use client';

/**
 * src/modules/mechanical/LinearMotion/index.tsx
 *
 * Linear motion: power screw, ball screw, linear guide.
 * Design System: AluCalc Instrument v6 — tokens only, no hex, radii <= 12px.
 * All math lives in ./engine (pure); this file only renders inputs and results.
 */

import React, { useMemo } from 'react';
import { usePageAdapter } from '@/lib/ai/pageAdapter';
import { ballScrewReading } from '@/lib/ai/pageAdapters';
import { AlertTriangle, CheckCircle2, RotateCcw, Settings } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import {
    calculateBallScrew,
    calculateLinearGuide,
    calculatePowerScrew,
    type RatingBasisKm,
    type RollingElement,
    type ScrewEndFixity,
    type ScrewThreadForm,
} from './engine';
import { useLinearMotionStore, type LinearMotionTab } from './store';

interface ResultRow {
    readonly label: string;
    readonly value: string;
    readonly unit?: string;
    readonly tone?: 'ok' | 'bad';
}

type Solved = { rows: ResultRow[]; metadata: EngineMetadata } | { error: string };

const fmt = (value: number, digits = 2): string =>
    Number.isFinite(value)
        ? value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits })
        : '—';

const fieldClass =
    'w-full rounded-md border border-[var(--line)] bg-[var(--bg-3)] px-2.5 py-1.5 font-mono tabular-nums text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none';

function NumberField(props: { label: string; unit?: string; value: number; step?: number; onChange: (v: number) => void }) {
    const id = React.useId();
    return (
        <div>
            <label htmlFor={id} className="mb-1 flex items-baseline justify-between gap-2 text-[11px] text-[var(--alu-dim)]">
                <span>{props.label}</span>
                {props.unit && <span className="font-mono text-[var(--muted)]">{props.unit}</span>}
            </label>
            <input
                id={id}
                type="number"
                inputMode="decimal"
                step={props.step ?? 'any'}
                value={Number.isFinite(props.value) ? props.value : ''}
                onChange={(e) => props.onChange(e.target.value === '' ? Number.NaN : Number(e.target.value))}
                className={fieldClass}
            />
        </div>
    );
}

function SelectField<T extends string | number>(props: {
    label: string;
    value: T;
    options: ReadonlyArray<{ value: T; label: string }>;
    onChange: (v: T) => void;
}) {
    const id = React.useId();
    return (
        <div>
            <label htmlFor={id} className="mb-1 block text-[11px] text-[var(--alu-dim)]">{props.label}</label>
            <select
                id={id}
                value={String(props.value)}
                onChange={(e) => {
                    const hit = props.options.find((o) => String(o.value) === e.target.value);
                    if (hit) props.onChange(hit.value);
                }}
                className={fieldClass}
            >
                {props.options.map((o) => (
                    <option key={String(o.value)} value={String(o.value)}>{o.label}</option>
                ))}
            </select>
        </div>
    );
}

export default function LinearMotionModule() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const { tab, powerScrew, ballScrew, linearGuide, setTab, setPowerScrew, setBallScrew, setLinearGuide, reset } =
        useLinearMotionStore();

    // live values → parameter bus, AeGiS page context and the Bağla bar (same engine, ball-screw tab)
    const liveReading = useMemo(() => {
        if (tab !== 'ball-screw') return null;
        try {
            return ballScrewReading({ b: ballScrew, r: calculateBallScrew(ballScrew).result });
        } catch {
            return null;
        }
    }, [tab, ballScrew]);
    usePageAdapter(liveReading, (key, value) => {
        if (key === 'F') setBallScrew({ axialLoad_n: Math.round(value) });
        if (key === 'rpm') setBallScrew({ speed_rpm: Math.round(value) });
    });

    const yes = tr('Yes', 'Evet');
    const no = tr('No', 'Hayır');

    const solved = useMemo<Solved>(() => {
        try {
            if (tab === 'power-screw') {
                const { result: r, metadata } = calculatePowerScrew(powerScrew);
                return {
                    metadata,
                    rows: [
                        { label: tr('Torque to raise the load', 'Yükü kaldırma torku'), value: fmt(r.raiseTorque_nm), unit: 'N·m' },
                        { label: tr('Torque to lower the load', 'Yükü indirme torku'), value: fmt(r.lowerTorque_nm), unit: 'N·m' },
                        { label: tr('Collar friction torque', 'Yaka sürtünme torku'), value: fmt(r.collarTorque_nm), unit: 'N·m' },
                        { label: tr('Efficiency', 'Verim'), value: fmt(r.efficiency * 100, 1), unit: '%' },
                        { label: tr('Self-locking', 'Kendinden kilitli'), value: r.selfLocking ? yes : no, tone: r.selfLocking ? 'ok' : 'bad' },
                        { label: tr('Mean diameter', 'Ortalama çap'), value: fmt(r.meanDiameter_mm), unit: 'mm' },
                        { label: tr('Root diameter', 'Diş dibi çapı'), value: fmt(r.rootDiameter_mm), unit: 'mm' },
                        { label: tr('Lead', 'Hatve (kurs)'), value: fmt(r.lead_mm), unit: 'mm' },
                        { label: tr('Lead angle', 'Helis açısı'), value: fmt(r.leadAngle_deg), unit: '°' },
                        { label: tr('Body shear stress', 'Gövde kayma gerilmesi'), value: fmt(r.bodyShearStress_mpa), unit: 'MPa' },
                        { label: tr('Axial stress (compressive)', 'Eksenel basma gerilmesi'), value: fmt(Math.abs(r.axialStress_mpa)), unit: 'MPa' },
                        { label: tr('Thread bearing pressure (compressive)', 'Diş yüzey basıncı (basma)'), value: fmt(Math.abs(r.threadBearingStress_mpa), 1), unit: 'MPa' },
                        { label: tr('Thread root bending stress', 'Diş dibi eğilme gerilmesi'), value: fmt(r.threadRootBendingStress_mpa, 1), unit: 'MPa' },
                        { label: tr('Von Mises stress at thread root', 'Diş dibinde von Mises gerilmesi'), value: fmt(r.vonMisesStress_mpa, 1), unit: 'MPa' },
                    ],
                };
            }
            if (tab === 'ball-screw') {
                const { result: r, metadata } = calculateBallScrew(ballScrew);
                return {
                    metadata,
                    rows: [
                        { label: tr('Drive torque', 'Tahrik torku'), value: fmt(r.driveTorque_nm, 3), unit: 'N·m' },
                        { label: tr('Back-drive torque', 'Geri sürüş torku'), value: fmt(r.backdriveTorque_nm, 3), unit: 'N·m' },
                        { label: tr('Linear speed', 'Doğrusal hız'), value: fmt(r.linearSpeed_mm_min / 1000, 2), unit: 'm/min' },
                        { label: tr('Rating life L10', 'Nominal ömür L10'), value: fmt(r.life_rev / 1e6, 1), unit: '10⁶ rev' },
                        { label: tr('Rating life (hours)', 'Nominal ömür (saat)'), value: fmt(r.life_h, 0), unit: 'h' },
                        { label: tr('Rating life (distance)', 'Nominal ömür (mesafe)'), value: fmt(r.life_km, 0), unit: 'km' },
                        { label: tr('Critical speed', 'Kritik devir'), value: fmt(r.criticalSpeed_rpm, 0), unit: 'rpm' },
                        { label: tr('Permissible speed (0.8 × critical)', 'İzin verilen devir (0,8 × kritik)'), value: fmt(r.permissibleSpeed_rpm, 0), unit: 'rpm', tone: r.speedOk ? 'ok' : 'bad' },
                        { label: tr('Euler buckling load', 'Euler burkulma yükü'), value: fmt(r.bucklingLoad_n / 1000, 2), unit: 'kN' },
                        { label: tr('Permissible axial load (0.5 × buckling)', 'İzin verilen eksenel yük (0,5 × burkulma)'), value: fmt(r.permissibleAxialLoad_n / 1000, 2), unit: 'kN', tone: r.bucklingOk ? 'ok' : 'bad' },
                    ],
                };
            }
            const { result: r, metadata } = calculateLinearGuide(linearGuide);
            return {
                metadata,
                rows: [
                    { label: tr('Rating life (distance)', 'Nominal ömür (mesafe)'), value: fmt(r.life_km, 0), unit: 'km' },
                    { label: tr('Rating life (hours)', 'Nominal ömür (saat)'), value: fmt(r.life_h, 0), unit: 'h' },
                    { label: tr('Load ratio C / (fw · P)', 'Yük oranı C / (fw · P)'), value: fmt(r.loadRatio, 2), tone: r.loadRatio >= 2 ? 'ok' : 'bad' },
                    { label: tr('Life exponent', 'Ömür üssü'), value: fmt(r.lifeExponent, 3) },
                ],
            };
        } catch (err) {
            return { error: err instanceof Error ? err.message : String(err) };
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab, powerScrew, ballScrew, linearGuide, language]);

    const tabs: ReadonlyArray<{ id: LinearMotionTab; label: string }> = [
        { id: 'power-screw', label: tr('Power screw', 'Güç vidası') },
        { id: 'ball-screw', label: tr('Ball screw', 'Bilyalı vida') },
        { id: 'linear-guide', label: tr('Linear guide', 'Lineer kızak') },
    ];

    const threadForms: ReadonlyArray<{ value: ScrewThreadForm; label: string }> = [
        { value: 'square', label: tr('Square thread', 'Kare diş') },
        { value: 'acme', label: 'Acme 29°' },
        { value: 'trapezoidal', label: tr('Trapezoidal ISO 2904 (30°)', 'Trapez ISO 2904 (30°)') },
    ];
    const fixities: ReadonlyArray<{ value: ScrewEndFixity; label: string }> = [
        { value: 'fixed-free', label: tr('Fixed – free', 'Ankastre – serbest') },
        { value: 'supported-supported', label: tr('Supported – supported', 'Mesnetli – mesnetli') },
        { value: 'fixed-supported', label: tr('Fixed – supported', 'Ankastre – mesnetli') },
        { value: 'fixed-fixed', label: tr('Fixed – fixed', 'Ankastre – ankastre') },
    ];
    const elements: ReadonlyArray<{ value: RollingElement; label: string }> = [
        { value: 'ball', label: tr('Ball', 'Bilya') },
        { value: 'roller', label: tr('Roller', 'Makara') },
    ];
    const bases: ReadonlyArray<{ value: RatingBasisKm; label: string }> = [
        { value: 50, label: '50 km' },
        { value: 100, label: '100 km (ISO 14728-1)' },
    ];

    return (
        <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[var(--bg-0)] p-4 text-[var(--ink)]">
            <header className="flex flex-wrap items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--line)] bg-[var(--bg-2)]">
                    <Settings className="h-4 w-4 text-[var(--cyan)]" />
                </div>
                <div className="min-w-0">
                    <h1 className="text-sm font-semibold text-[var(--ink)]">{tr('Linear motion', 'Doğrusal hareket')}</h1>
                    <p className="font-mono text-[11px] text-[var(--std)]">Shigley §8-2 · ISO 3408-5 · ISO 14728-1</p>
                </div>
                <div role="tablist" aria-label={tr('Linear motion', 'Doğrusal hareket')} className="ml-auto flex gap-1 rounded-md border border-[var(--line)] bg-[var(--bg-1)] p-1">
                    {tabs.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            role="tab"
                            aria-selected={tab === t.id}
                            onClick={() => setTab(t.id)}
                            className={`rounded px-3 py-1.5 text-xs transition-colors focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none ${
                                tab === t.id
                                    ? 'bg-[var(--bg-3)] font-semibold text-[var(--ink)]'
                                    : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
                            }`}
                        >
                            {t.label}
                        </button>
                    ))}
                </div>
                <button
                    type="button"
                    onClick={reset}
                    aria-label={tr('Reset to defaults', 'Varsayılanlara sıfırla')}
                    className="rounded-md border border-[var(--line)] bg-[var(--bg-3)] p-1.5 text-[var(--alu)] hover:text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none"
                >
                    <RotateCcw className="h-3.5 w-3.5" />
                </button>
            </header>

            <div className="flex flex-col gap-4 lg:flex-row">
                <section aria-label={tr('Inputs', 'Girdiler')} className="w-full shrink-0 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] p-4 lg:w-[360px]">
                    <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{tr('Inputs', 'Girdiler')}</h2>
                    <div className="grid grid-cols-2 gap-2.5 text-xs">
                        {tab === 'power-screw' && (
                            <>
                                <div className="col-span-2">
                                    <SelectField label={tr('Thread form', 'Diş profili')} value={powerScrew.threadForm} options={threadForms} onChange={(v) => setPowerScrew({ threadForm: v })} />
                                </div>
                                <NumberField label={tr('Major diameter', 'Diş üstü çapı')} unit="mm" value={powerScrew.majorDiameter_mm} onChange={(v) => setPowerScrew({ majorDiameter_mm: v })} />
                                <NumberField label={tr('Pitch', 'Adım')} unit="mm" value={powerScrew.pitch_mm} onChange={(v) => setPowerScrew({ pitch_mm: v })} />
                                <NumberField label={tr('Thread starts', 'Ağız sayısı')} step={1} value={powerScrew.starts} onChange={(v) => setPowerScrew({ starts: v })} />
                                <NumberField label={tr('Axial load', 'Eksenel yük')} unit="N" value={powerScrew.axialLoad_n} onChange={(v) => setPowerScrew({ axialLoad_n: v })} />
                                <NumberField label={tr('Thread friction', 'Diş sürtünmesi')} unit="μ" value={powerScrew.threadFriction} onChange={(v) => setPowerScrew({ threadFriction: v })} />
                                <NumberField label={tr('Collar friction', 'Yaka sürtünmesi')} unit="μc" value={powerScrew.collarFriction} onChange={(v) => setPowerScrew({ collarFriction: v })} />
                                <div className="col-span-2">
                                    <NumberField label={tr('Collar mean diameter', 'Yaka ortalama çapı')} unit="mm" value={powerScrew.collarMeanDiameter_mm} onChange={(v) => setPowerScrew({ collarMeanDiameter_mm: v })} />
                                </div>
                            </>
                        )}
                        {tab === 'ball-screw' && (
                            <>
                                <NumberField label={tr('Lead', 'Hatve (kurs)')} unit="mm" value={ballScrew.lead_mm} onChange={(v) => setBallScrew({ lead_mm: v })} />
                                <NumberField label={tr('Root diameter', 'Diş dibi çapı')} unit="mm" value={ballScrew.rootDiameter_mm} onChange={(v) => setBallScrew({ rootDiameter_mm: v })} />
                                <NumberField label={tr('Axial load', 'Eksenel yük')} unit="N" value={ballScrew.axialLoad_n} onChange={(v) => setBallScrew({ axialLoad_n: v })} />
                                <NumberField label={tr('Efficiency', 'Verim')} unit="0–1" value={ballScrew.efficiency} onChange={(v) => setBallScrew({ efficiency: v })} />
                                <NumberField label={tr('Dynamic load rating', 'Dinamik yük sayısı')} unit="N" value={ballScrew.dynamicLoadRating_n} onChange={(v) => setBallScrew({ dynamicLoadRating_n: v })} />
                                <NumberField label={tr('Speed', 'Devir')} unit="rpm" value={ballScrew.speed_rpm} onChange={(v) => setBallScrew({ speed_rpm: v })} />
                                <NumberField label={tr('Unsupported length', 'Mesnetsiz boy')} unit="mm" value={ballScrew.unsupportedLength_mm} onChange={(v) => setBallScrew({ unsupportedLength_mm: v })} />
                                <SelectField label={tr('End fixity', 'Uç bağlantısı')} value={ballScrew.endFixity} options={fixities} onChange={(v) => setBallScrew({ endFixity: v })} />
                            </>
                        )}
                        {tab === 'linear-guide' && (
                            <>
                                <SelectField label={tr('Rolling element', 'Yuvarlanma elemanı')} value={linearGuide.rollingElement} options={elements} onChange={(v) => setLinearGuide({ rollingElement: v })} />
                                <SelectField label={tr('Rating distance of C', 'C için nominal mesafe')} value={linearGuide.ratingBasis_km} options={bases} onChange={(v) => setLinearGuide({ ratingBasis_km: v })} />
                                <NumberField label={tr('Dynamic load rating', 'Dinamik yük sayısı')} unit="N" value={linearGuide.dynamicLoadRating_n} onChange={(v) => setLinearGuide({ dynamicLoadRating_n: v })} />
                                <NumberField label={tr('Equivalent load', 'Eşdeğer yük')} unit="N" value={linearGuide.equivalentLoad_n} onChange={(v) => setLinearGuide({ equivalentLoad_n: v })} />
                                <NumberField label={tr('Load factor', 'Yük faktörü')} unit="fw" value={linearGuide.loadFactor} onChange={(v) => setLinearGuide({ loadFactor: v })} />
                                <NumberField label={tr('Stroke', 'Strok')} unit="mm" value={linearGuide.stroke_mm} onChange={(v) => setLinearGuide({ stroke_mm: v })} />
                                <div className="col-span-2">
                                    <NumberField label={tr('Cycles per minute', 'Dakikadaki çevrim')} unit="1/min" value={linearGuide.cyclesPerMinute} onChange={(v) => setLinearGuide({ cyclesPerMinute: v })} />
                                </div>
                            </>
                        )}
                    </div>
                </section>

                <section aria-label={tr('Results', 'Sonuçlar')} aria-live="polite" className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg-1)] p-4">
                    <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{tr('Results', 'Sonuçlar')}</h2>
                    {'error' in solved ? (
                        <p role="alert" className="flex items-start gap-2 rounded-md border border-[var(--bad)] bg-[var(--bg-2)] p-3 text-xs text-[var(--bad)]">
                            <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                            <span>{solved.error}</span>
                        </p>
                    ) : (
                        <>
                            <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                                {solved.rows.map((row) => (
                                    <div key={row.label} className="flex items-baseline justify-between gap-3 rounded-md border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2">
                                        <dt className="text-[11px] text-[var(--alu-dim)]">{row.label}</dt>
                                        <dd className={`whitespace-nowrap font-mono text-sm tabular-nums ${row.tone === 'ok' ? 'text-[var(--ok)]' : row.tone === 'bad' ? 'text-[var(--bad)]' : 'text-[var(--ink)]'}`}>
                                            {row.value}
                                            {row.unit && <span className="ml-1 text-[11px] text-[var(--muted)]">{row.unit}</span>}
                                        </dd>
                                    </div>
                                ))}
                            </dl>
                            {(solved.metadata.warnings ?? []).map((w) => (
                                <p key={w} className="mt-2 flex items-start gap-2 text-[11px] text-[var(--warn)]">
                                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                    <span>{t12(language, w)}</span>
                                </p>
                            ))}
                            <div className="mt-3 border-t border-[var(--line)] pt-3 text-[11px] leading-relaxed text-[var(--alu-dim)]">
                                <p className="flex items-start gap-2">
                                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--std)]" />
                                    <span>
                                        <span className="text-[var(--ink)]">{tr('Source', 'Kaynak')}:</span> <span lang="en">{solved.metadata.standardReference}</span>
                                    </span>
                                </p>
                                <p className="mt-1 font-mono text-[10px] text-[var(--muted)]">
                                    {solved.metadata.moduleName} · v{solved.metadata.engineVersion} · #{solved.metadata.calculationHash}
                                </p>
                            </div>
                        </>
                    )}
                </section>
            </div>
        </div>
    );
}
