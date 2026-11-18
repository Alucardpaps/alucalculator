'use client';

/**
 * Small, token-only form and result primitives shared by the Paket A panels
 * (bolt / weld group, worm / bevel gear, Hertz contact, drive components).
 */

import React from 'react';
import { AlertTriangle, CheckCircle2 } from 'lucide-react';
import type { EngineMetadata } from '@/engine/project/ProjectSchema';
import { t12 } from '@/locales/t12';

export const instrumentFieldClass =
    'w-full rounded-md border border-[var(--line)] bg-[var(--bg-3)] px-2.5 py-1.5 font-mono text-xs tabular-nums text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none';

export function fmtNum(value: number | null | undefined, digits = 2): string {
    if (value === null || value === undefined || !Number.isFinite(value)) return '—';
    return value.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function NumberInput(props: { label: string; unit?: string; value: number; step?: number; onChange: (v: number) => void }) {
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
                className={instrumentFieldClass}
            />
        </div>
    );
}

export function SelectInput<T extends string>(props: {
    label: string;
    value: T;
    options: ReadonlyArray<{ value: T; label: string }>;
    onChange: (v: T) => void;
}) {
    const id = React.useId();
    return (
        <div>
            <label htmlFor={id} className="mb-1 block text-[11px] text-[var(--alu-dim)]">{props.label}</label>
            <select id={id} value={props.value} onChange={(e) => props.onChange(e.target.value as T)} className={instrumentFieldClass}>
                {props.options.map((o) => (
                    <option key={o.value} value={o.value}>{o.label}</option>
                ))}
            </select>
        </div>
    );
}

export function Segmented<T extends string>(props: {
    label: string;
    value: T;
    options: ReadonlyArray<{ value: T; label: string }>;
    onChange: (v: T) => void;
}) {
    return (
        <div role="tablist" aria-label={props.label} className="flex flex-wrap gap-1 rounded-md border border-[var(--line)] bg-[var(--bg-1)] p-1">
            {props.options.map((o) => (
                <button
                    key={o.value}
                    type="button"
                    role="tab"
                    aria-selected={props.value === o.value}
                    onClick={() => props.onChange(o.value)}
                    className={`rounded px-3 py-1.5 text-xs transition-colors focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none ${
                        props.value === o.value ? 'bg-[var(--bg-3)] font-semibold text-[var(--ink)]' : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
                    }`}
                >
                    {o.label}
                </button>
            ))}
        </div>
    );
}

export interface ResultRowSpec {
    readonly label: string;
    readonly value: string;
    readonly unit?: string;
    readonly tone?: 'ok' | 'bad';
}

/** Results card: rows, engine warnings (translated), source and calculation hash. */
export function ResultsCard(props: {
    language: string;
    title: string;
    rows?: readonly ResultRowSpec[];
    metadata?: EngineMetadata;
    error?: string;
    children?: React.ReactNode;
}) {
    const { language } = props;
    return (
        <section aria-label={props.title} aria-live="polite" className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg-1)] p-4">
            <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{props.title}</h2>
            {props.error ? (
                <p role="alert" className="flex items-start gap-2 rounded-md border border-[var(--bad)] bg-[var(--bg-2)] p-3 text-xs text-[var(--bad)]">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    <span>{props.error}</span>
                </p>
            ) : (
                <>
                    {props.rows && (
                        <dl className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                            {props.rows.map((row) => (
                                <div key={row.label} className="flex items-baseline justify-between gap-3 rounded-md border border-[var(--line)] bg-[var(--bg-2)] px-3 py-2">
                                    <dt className="text-[11px] text-[var(--alu-dim)]">{row.label}</dt>
                                    <dd className={`whitespace-nowrap font-mono text-sm tabular-nums ${row.tone === 'ok' ? 'text-[var(--ok)]' : row.tone === 'bad' ? 'text-[var(--bad)]' : 'text-[var(--ink)]'}`}>
                                        {row.value}
                                        {row.unit && <span className="ml-1 text-[11px] text-[var(--muted)]">{row.unit}</span>}
                                    </dd>
                                </div>
                            ))}
                        </dl>
                    )}
                    {props.children}
                    {props.metadata && (
                        <>
                            {(props.metadata.warnings ?? []).map((w) => (
                                <p key={w} className="mt-2 flex items-start gap-2 text-[11px] text-[var(--warn)]">
                                    <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                    <span>{t12(language, w)}</span>
                                </p>
                            ))}
                            <div className="mt-3 border-t border-[var(--line)] pt-3 text-[11px] leading-relaxed text-[var(--alu-dim)]">
                                <p className="flex items-start gap-2">
                                    <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--std)]" />
                                    <span>
                                        <span className="text-[var(--ink)]">{t12(language, 'Source', 'Kaynak')}:</span>{' '}
                                        {(() => {
                                            // Citation text from the engine: translated when the t12 table has it, else marked as English.
                                            const raw = props.metadata.standardReference ?? '';
                                            const ref = raw ? t12(language, raw) : '';
                                            return <span lang={language !== 'en' && ref === raw ? 'en' : undefined}>{ref}</span>;
                                        })()}
                                    </span>
                                </p>
                                <p className="mt-1 font-mono text-[10px] text-[var(--muted)]">
                                    {props.metadata.moduleName} · v{props.metadata.engineVersion} · #{props.metadata.calculationHash}
                                </p>
                            </div>
                        </>
                    )}
                </>
            )}
        </section>
    );
}

/** Input card wrapper. */
export function InputsCard(props: { title: string; children: React.ReactNode }) {
    return (
        <section aria-label={props.title} className="w-full shrink-0 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] p-4 lg:w-[360px]">
            <h2 className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{props.title}</h2>
            <div className="grid grid-cols-2 gap-2.5 text-xs">{props.children}</div>
        </section>
    );
}

/** Run an engine call and turn exceptions into a message for ResultsCard. */
export function safeSolve<T>(fn: () => T): { ok: true; value: T } | { ok: false; error: string } {
    try {
        return { ok: true, value: fn() };
    } catch (err) {
        return { ok: false, error: err instanceof Error ? err.message : String(err) };
    }
}
