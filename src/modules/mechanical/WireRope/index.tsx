'use client';

/**
 * src/modules/mechanical/WireRope/index.tsx
 *
 * Wire rope & lifting: hoist rope selection (FEM 1.001 / ISO 4308-1) and rope slings (EN 13414-1).
 * Design System: AluCalc Instrument v6 — tokens only, no hex, radii <= 12px.
 * All math lives in ./engine (pure); this file only renders inputs and results.
 */

import React, { useMemo } from 'react';
import { usePageAdapter } from '@/lib/ai/pageAdapter';
import { wireRopeReading } from '@/lib/ai/pageAdapters';
import { AlertTriangle, Anchor, CheckCircle2, RotateCcw } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import {
    MECHANISM_GROUPS,
    calculateHoistRope,
    calculateSling,
    type BreakingForceSource,
    type MechanismGroup,
    type RopeCore,
    type RopeDuty,
    type SlingLegs,
} from './engine';
import { useWireRopeStore, type WireRopeTab } from './store';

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

export default function WireRopeModule() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const { tab, hoist, sling, setTab, setHoist, setSling, reset } = useWireRopeStore();

    // live values → parameter bus, AeGiS page context and the Bağla bar (same engine, hoist tab)
    const liveReading = useMemo(() => {
        if (tab !== 'hoist') return null;
        try {
            return wireRopeReading({ hoist, r: calculateHoistRope(hoist).result });
        } catch {
            return null;
        }
    }, [tab, hoist]);
    usePageAdapter(liveReading, (key, value) => {
        if (key === 'load') setHoist({ load_kg: Math.round(value) });
    });

    const solved = useMemo<Solved>(() => {
        try {
            if (tab === 'hoist') {
                const { result: r, metadata } = calculateHoistRope(hoist);
                return {
                    metadata,
                    rows: [
                        { label: tr('Hoisted weight', 'Kaldırılan ağırlık'), value: fmt(r.hoistedWeight_n / 1000), unit: 'kN' },
                        { label: tr('Reeving efficiency', 'Donam verimi'), value: fmt(r.reevingEfficiency, 4) },
                        { label: tr('Rope pull S', 'Halat çekme kuvveti S'), value: fmt(r.ropePull_n / 1000), unit: 'kN' },
                        { label: tr('Minimum breaking force Fmin', 'Minimum kopma kuvveti Fmin'), value: fmt(r.minimumBreakingForce_n / 1000, 1), unit: 'kN' },
                        { label: tr('Required safety factor Zp', 'Gereken emniyet katsayısı Zp'), value: fmt(r.requiredSafetyFactor) },
                        { label: tr('Actual safety factor Fmin/S', 'Gerçek emniyet katsayısı Fmin/S'), value: fmt(r.actualSafetyFactor), tone: r.safetyOk ? 'ok' : 'bad' },
                        { label: tr('Minimum rope diameter (same rope type)', 'Minimum halat çapı (aynı halat tipi)'), value: fmt(r.minimumDiameter_mm, 1), unit: 'mm' },
                        { label: tr('Minimum drum diameter h1·d', 'Minimum tambur çapı h1·d'), value: fmt(r.minDrumDiameter_mm, 0), unit: 'mm' },
                        { label: tr('Minimum pulley diameter h2·d', 'Minimum makara çapı h2·d'), value: fmt(r.minPulleyDiameter_mm, 0), unit: 'mm' },
                        { label: tr('Minimum compensating pulley h3·d', 'Minimum dengeleme makarası h3·d'), value: fmt(r.minCompensatingDiameter_mm, 0), unit: 'mm' },
                        { label: tr('Groove radius 0.53·d', 'Oluk yarıçapı 0,53·d'), value: fmt(r.grooveRadius_mm, 2), unit: 'mm' },
                        { label: tr('Rope end attachment 2.5·S', 'Halat ucu bağlantısı 2,5·S'), value: fmt(r.attachmentForce_n / 1000), unit: 'kN' },
                    ],
                };
            }
            const { result: r, metadata } = calculateSling(sling);
            return {
                metadata,
                rows: [
                    { label: tr('Mode factor M', 'Mod faktörü M'), value: fmt(r.modeFactor, 1) },
                    { label: tr('Sling working load limit', 'Sapan çalışma yük sınırı'), value: fmt(r.slingWll_t, 2), unit: 't' },
                    { label: tr('Utilisation', 'Kullanım oranı'), value: fmt(r.utilisation * 100, 1), unit: '%', tone: r.ok ? 'ok' : 'bad' },
                    { label: tr('Leg tension, equal sharing', 'Bacak kuvveti, eşit paylaşım'), value: fmt(r.equalShareLegTension_kn), unit: 'kN' },
                ],
            };
        } catch (err) {
            return { error: err instanceof Error ? err.message : String(err) };
        }
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [tab, hoist, sling, language]);

    const tabs: ReadonlyArray<{ id: WireRopeTab; label: string }> = [
        { id: 'hoist', label: tr('Hoist rope', 'Kaldırma halatı') },
        { id: 'sling', label: tr('Rope sling', 'Halat sapan') },
    ];
    const groups = MECHANISM_GROUPS.map((g) => ({ value: g as MechanismGroup, label: g }));
    const duties: ReadonlyArray<{ value: RopeDuty; label: string }> = [
        { value: 'running', label: tr('Running rope', 'Hareketli halat') },
        { value: 'static', label: tr('Static rope', 'Sabit halat') },
    ];
    const sources: ReadonlyArray<{ value: BreakingForceSource; label: string }> = [
        { value: 'catalogue', label: tr('Rope catalogue', 'Halat kataloğu') },
        { value: 'en12385', label: tr('Estimate (EN 12385-4)', 'Tahmin (EN 12385-4)') },
    ];
    const cores: ReadonlyArray<{ value: RopeCore; label: string }> = [
        { value: 'steel', label: tr('Steel core (IWRC)', 'Çelik öz (IWRC)') },
        { value: 'fibre', label: tr('Fibre core', 'Lif öz') },
    ];
    const grades = [
        { value: 1770, label: '1770 N/mm²' },
        { value: 1960, label: '1960 N/mm²' },
    ];
    const legs: ReadonlyArray<{ value: SlingLegs; label: string }> = [
        { value: 1, label: tr('1 leg', '1 bacak') },
        { value: 2, label: tr('2 legs', '2 bacak') },
        { value: 3, label: tr('3 legs', '3 bacak') },
        { value: 4, label: tr('4 legs', '4 bacak') },
    ];

    return (
        <div className="flex h-full flex-col gap-4 overflow-y-auto bg-[var(--bg-0)] p-4 text-[var(--ink)]">
            <header className="flex flex-wrap items-center gap-3">
                <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--line)] bg-[var(--bg-2)]">
                    <Anchor className="h-4 w-4 text-[var(--cyan)]" />
                </div>
                <div className="min-w-0">
                    <h1 className="text-sm font-semibold text-[var(--ink)]">{tr('Wire rope & lifting', 'Çelik halat ve kaldırma')}</h1>
                    <p className="font-mono text-[11px] text-[var(--std)]">FEM 1.001 · ISO 4308-1 · EN 12385-4 · EN 13414-1</p>
                </div>
                <div role="tablist" aria-label={tr('Wire rope & lifting', 'Çelik halat ve kaldırma')} className="ml-auto flex gap-1 rounded-md border border-[var(--line)] bg-[var(--bg-1)] p-1">
                    {tabs.map((t) => (
                        <button
                            key={t.id}
                            type="button"
                            role="tab"
                            aria-selected={tab === t.id}
                            onClick={() => setTab(t.id)}
                            className={`rounded px-3 py-1.5 text-xs transition-colors focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none ${
                                tab === t.id ? 'bg-[var(--bg-3)] font-semibold text-[var(--ink)]' : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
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
                        {tab === 'hoist' && (
                            <>
                                <NumberField label={tr('Load', 'Yük')} unit="kg" value={hoist.load_kg} onChange={(v) => setHoist({ load_kg: v })} />
                                <NumberField label={tr('Hook block mass', 'Kanca bloğu kütlesi')} unit="kg" value={hoist.hookBlockMass_kg} onChange={(v) => setHoist({ hookBlockMass_kg: v })} />
                                <NumberField label={tr('Rope falls', 'Halat kol sayısı')} step={1} value={hoist.falls} onChange={(v) => setHoist({ falls: v })} />
                                <NumberField label={tr('Guide sheaves', 'Saptırma makaraları')} step={1} value={hoist.guideSheaves} onChange={(v) => setHoist({ guideSheaves: v })} />
                                <NumberField label={tr('Sheave efficiency', 'Makara verimi')} unit="ηs" value={hoist.sheaveEfficiency} onChange={(v) => setHoist({ sheaveEfficiency: v })} />
                                <SelectField label={tr('Mechanism group', 'Mekanizma grubu')} value={hoist.group} options={groups} onChange={(v) => setHoist({ group: v })} />
                                <SelectField label={tr('Rope duty', 'Halat görevi')} value={hoist.duty} options={duties} onChange={(v) => setHoist({ duty: v })} />
                                <NumberField label={tr('Rope diameter', 'Halat çapı')} unit="mm" value={hoist.ropeDiameter_mm} onChange={(v) => setHoist({ ropeDiameter_mm: v })} />
                                <div className="col-span-2">
                                    <SelectField label={tr('Breaking force source', 'Kopma kuvveti kaynağı')} value={hoist.breakingForceSource} options={sources} onChange={(v) => setHoist({ breakingForceSource: v })} />
                                </div>
                                {hoist.breakingForceSource === 'catalogue' ? (
                                    <div className="col-span-2">
                                        <NumberField label={tr('Catalogue minimum breaking force', 'Katalog minimum kopma kuvveti')} unit="kN" value={hoist.catalogueBreakingForce_kn} onChange={(v) => setHoist({ catalogueBreakingForce_kn: v })} />
                                    </div>
                                ) : (
                                    <>
                                        <SelectField label={tr('Rope grade', 'Halat sınıfı')} value={hoist.ropeGrade_mpa} options={grades} onChange={(v) => setHoist({ ropeGrade_mpa: v })} />
                                        <SelectField label={tr('Core', 'Öz')} value={hoist.core} options={cores} onChange={(v) => setHoist({ core: v })} />
                                    </>
                                )}
                            </>
                        )}
                        {tab === 'sling' && (
                            <>
                                <NumberField label={tr('Load', 'Yük')} unit="kg" value={sling.load_kg} onChange={(v) => setSling({ load_kg: v })} />
                                <SelectField label={tr('Number of legs', 'Bacak sayısı')} value={sling.legs} options={legs} onChange={(v) => setSling({ legs: v })} />
                                <NumberField label={tr('Leg angle to vertical', 'Bacağın düşeyle açısı')} unit="°" value={sling.legAngle_deg} onChange={(v) => setSling({ legAngle_deg: v })} />
                                <NumberField label={tr('WLL of one leg', 'Tek bacak WLL')} unit="t" value={sling.legWll_t} onChange={(v) => setSling({ legWll_t: v })} />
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
