'use client';

/**
 * 1D tolerance stack-up (worst case + RSS). Lives inside the Fits & Tolerances tool as
 * its "Stack-up" tab; the legacy `tolerance-stackup` window type renders the same panel.
 *
 * All math is in @/lib/calculations/toleranceStackup (Engine-Sharing Rule) — this file
 * only edits the contributor list and renders the result. Tokens only, no hex.
 */

import React, { useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Layers, Plus, Trash2 } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateToleranceStackup, type StackContributor } from '@/lib/calculations/toleranceStackup';

/** Default = Shigley 10th ed. Example 1-7 (printed result: gap 0.005 ± 0.010). */
const DEFAULT_STACK: StackContributor[] = [
    { id: 'a', name: 'a', nominal_mm: 1.75, plusTol_mm: 0.003, minusTol_mm: 0.003, direction: 1 },
    { id: 'b', name: 'b', nominal_mm: 0.75, plusTol_mm: 0.001, minusTol_mm: 0.001, direction: -1 },
    { id: 'c', name: 'c', nominal_mm: 0.12, plusTol_mm: 0.005, minusTol_mm: 0.005, direction: -1 },
    { id: 'd', name: 'd', nominal_mm: 0.875, plusTol_mm: 0.001, minusTol_mm: 0.001, direction: -1 },
];

const fmt = (value: number): string =>
    Number.isFinite(value) ? value.toLocaleString('en-US', { minimumFractionDigits: 3, maximumFractionDigits: 4 }) : '—';

const cellInput =
    'w-full min-w-0 rounded-md border border-[var(--line)] bg-[var(--bg-3)] px-2 py-1.5 font-mono text-xs tabular-nums text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none';

export default function ToleranceStackupModule() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [stack, setStack] = useState<StackContributor[]>(DEFAULT_STACK);

    const update = (id: string, patch: Partial<StackContributor>) =>
        setStack((s) => s.map((c) => (c.id === id ? { ...c, ...patch } : c)));
    const add = () =>
        setStack((s) => [
            ...s,
            { id: `d${Date.now()}`, name: String.fromCharCode(97 + (s.length % 26)), nominal_mm: 10, plusTol_mm: 0.05, minusTol_mm: 0.05, direction: 1 },
        ]);
    const remove = (id: string) => setStack((s) => s.filter((c) => c.id !== id));
    const num = (v: string) => (v === '' ? Number.NaN : Number(v));

    const solved = useMemo(() => {
        try {
            return { ok: true as const, ...calculateToleranceStackup(stack) };
        } catch (err) {
            return { ok: false as const, error: err instanceof Error ? err.message : String(err) };
        }
    }, [stack]);

    const headers = [
        tr('Name', 'Ad'),
        tr('Direction', 'Yön'),
        tr('Nominal', 'Nominal'),
        tr('Upper tol. (+)', 'Üst tol. (+)'),
        tr('Lower tol. (−)', 'Alt tol. (−)'),
    ];

    return (
        <div className="flex h-full w-full flex-col gap-4 overflow-y-auto bg-[var(--bg-0)] p-4 text-[var(--ink)] lg:flex-row">
            <section aria-label={tr('Dimension chain', 'Ölçü zinciri')} className="w-full shrink-0 rounded-lg border border-[var(--line)] bg-[var(--bg-2)] p-4 lg:w-[520px]">
                <div className="mb-3 flex items-center gap-2.5">
                    <div className="flex h-8 w-8 items-center justify-center rounded-md border border-[var(--line)] bg-[var(--bg-3)]">
                        <Layers className="h-4 w-4 text-[var(--cyan)]" />
                    </div>
                    <div className="min-w-0">
                        <h2 className="text-sm font-semibold">{tr('Tolerance stack-up', 'Tolerans zinciri')}</h2>
                        <p className="text-[11px] text-[var(--alu-dim)]">{tr('Worst case and RSS, one-dimensional chain (mm)', 'En kötü durum ve RSS, tek boyutlu zincir (mm)')}</p>
                    </div>
                    <button
                        type="button"
                        onClick={add}
                        className="ml-auto inline-flex items-center gap-1 rounded-md border border-[var(--line)] bg-[var(--bg-3)] px-2.5 py-1.5 text-xs text-[var(--ink)] hover:border-[var(--cyan)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none"
                    >
                        <Plus className="h-3.5 w-3.5" />
                        {tr('Add dimension', 'Ölçü ekle')}
                    </button>
                </div>

                <div className="overflow-x-auto">
                    <table className="w-full min-w-[440px] border-separate border-spacing-y-1 text-xs">
                        <thead>
                            <tr>
                                {headers.map((h) => (
                                    <th key={h} scope="col" className="px-1 pb-1 text-left text-[10px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{h}</th>
                                ))}
                                <th scope="col" className="w-7"><span className="sr-only">{tr('Remove', 'Kaldır')}</span></th>
                            </tr>
                        </thead>
                        <tbody>
                            {stack.map((c) => (
                                <tr key={c.id}>
                                    <td className="w-16 pr-1">
                                        <input aria-label={headers[0]} type="text" value={c.name ?? ''} onChange={(e) => update(c.id, { name: e.target.value })} className={cellInput} />
                                    </td>
                                    <td className="w-14 pr-1">
                                        <button
                                            type="button"
                                            aria-label={c.direction === 1 ? tr('Adds to the gap', 'Boşluğu artırır') : tr('Subtracts from the gap', 'Boşluğu azaltır')}
                                            onClick={() => update(c.id, { direction: c.direction === 1 ? -1 : 1 })}
                                            className={`w-full rounded-md border px-2 py-1.5 font-mono text-xs font-bold focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none ${
                                                c.direction === 1 ? 'border-[var(--ok)] text-[var(--ok)]' : 'border-[var(--warn)] text-[var(--warn)]'
                                            }`}
                                        >
                                            {c.direction === 1 ? '+' : '−'}
                                        </button>
                                    </td>
                                    <td className="pr-1"><input aria-label={headers[2]} type="number" step="any" value={Number.isFinite(c.nominal_mm) ? c.nominal_mm : ''} onChange={(e) => update(c.id, { nominal_mm: num(e.target.value) })} className={cellInput} /></td>
                                    <td className="pr-1"><input aria-label={headers[3]} type="number" step="any" min={0} value={Number.isFinite(c.plusTol_mm) ? c.plusTol_mm : ''} onChange={(e) => update(c.id, { plusTol_mm: num(e.target.value) })} className={cellInput} /></td>
                                    <td className="pr-1"><input aria-label={headers[4]} type="number" step="any" min={0} value={Number.isFinite(c.minusTol_mm) ? c.minusTol_mm : ''} onChange={(e) => update(c.id, { minusTol_mm: num(e.target.value) })} className={cellInput} /></td>
                                    <td>
                                        <button type="button" aria-label={tr('Remove', 'Kaldır')} onClick={() => remove(c.id)} className="rounded-md p-1.5 text-[var(--muted)] hover:text-[var(--bad)] focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none">
                                            <Trash2 className="h-3.5 w-3.5" />
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </section>

            <section aria-label={tr('Results', 'Sonuçlar')} aria-live="polite" className="min-w-0 flex-1 rounded-lg border border-[var(--line)] bg-[var(--bg-1)] p-4">
                {!solved.ok ? (
                    <p role="alert" className="flex items-start gap-2 rounded-md border border-[var(--bad)] bg-[var(--bg-2)] p-3 text-xs text-[var(--bad)]">
                        <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                        <span>{solved.error}</span>
                    </p>
                ) : (
                    <>
                        <div className="mb-3 rounded-md border border-[var(--line)] bg-[var(--bg-2)] p-3">
                            <div className="text-[11px] text-[var(--alu-dim)]">{tr('Closing dimension (mean)', 'Kapanış ölçüsü (ortalama)')}</div>
                            <div className="font-mono text-2xl font-semibold tabular-nums">{fmt(solved.result.mean_mm)} <span className="text-sm text-[var(--muted)]">mm</span></div>
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                            {[
                                { title: tr('Worst case', 'En kötü durum'), tol: solved.result.worstCaseTol_mm, min: solved.result.worstCaseMin_mm, max: solved.result.worstCaseMax_mm },
                                { title: tr('Statistical (RSS)', 'İstatistiksel (RSS)'), tol: solved.result.rssTol_mm, min: solved.result.rssMin_mm, max: solved.result.rssMax_mm },
                            ].map((b) => (
                                <div key={b.title} className="rounded-md border border-[var(--line)] bg-[var(--bg-2)] p-3">
                                    <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{b.title}</h3>
                                    <dl className="space-y-1 font-mono text-sm tabular-nums">
                                        <div className="flex justify-between gap-3"><dt className="font-sans text-[11px] text-[var(--alu-dim)]">{tr('Tolerance (±)', 'Tolerans (±)')}</dt><dd>{fmt(b.tol)}</dd></div>
                                        <div className="flex justify-between gap-3"><dt className="font-sans text-[11px] text-[var(--alu-dim)]">{tr('Minimum', 'Minimum')}</dt><dd className={b.min < 0 ? 'text-[var(--bad)]' : ''}>{fmt(b.min)}</dd></div>
                                        <div className="flex justify-between gap-3"><dt className="font-sans text-[11px] text-[var(--alu-dim)]">{tr('Maximum', 'Maksimum')}</dt><dd>{fmt(b.max)}</dd></div>
                                    </dl>
                                </div>
                            ))}
                        </div>

                        <h3 className="mb-1.5 mt-4 text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{tr('Contribution to RSS variance', 'RSS varyansına katkı')}</h3>
                        <ul className="space-y-1">
                            {solved.result.contributions.map((c) => {
                                const name = stack.find((s) => s.id === c.id)?.name || c.id;
                                return (
                                    <li key={c.id} className="flex items-center gap-2 text-[11px]">
                                        <span className="w-16 truncate font-mono text-[var(--ink)]">{name}</span>
                                        <span className="h-2 flex-1 overflow-hidden rounded-sm bg-[var(--bg-3)]">
                                            <span className="block h-full bg-[var(--cyan)]" style={{ width: `${(c.rssShare * 100).toFixed(1)}%` }} />
                                        </span>
                                        <span className="w-12 text-right font-mono tabular-nums text-[var(--alu-dim)]">{(c.rssShare * 100).toFixed(1)}%</span>
                                    </li>
                                );
                            })}
                        </ul>

                        {(solved.metadata.warnings ?? []).map((w) => (
                            <p key={w} className="mt-2 flex items-start gap-2 text-[11px] text-[var(--warn)]">
                                <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                <span>{t12(language, w)}</span>
                            </p>
                        ))}
                        <div className="mt-3 border-t border-[var(--line)] pt-3 text-[11px] leading-relaxed text-[var(--alu-dim)]">
                            <p className="flex items-start gap-2">
                                <CheckCircle2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[var(--std)]" />
                                <span><span className="text-[var(--ink)]">{tr('Source', 'Kaynak')}:</span> <span lang="en">{solved.metadata.standardReference}</span></span>
                            </p>
                            <p className="mt-1">{tr('RSS assumes independent, centred, normally distributed dimensions (±3σ).', 'RSS; bağımsız, merkezlenmiş ve normal dağılımlı ölçüler (±3σ) varsayar.')}</p>
                        </div>
                    </>
                )}
            </section>
        </div>
    );
}
