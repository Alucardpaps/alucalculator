'use client';

/**
 * Sketch constraints panel (right sidebar tab of the 2D CAD).
 *
 * - Shows the solver state honestly: DOF, fully / under / over-constrained, and names the
 *   conflicting, redundant, unsatisfied or unsupported constraints.
 * - Applies a constraint to the current selection (the builder works out which endpoints
 *   are meant and stores them explicitly).
 * - Lists every constraint: driving dimensions are editable and move geometry, reference
 *   (driven) dimensions show the measured value only.
 */

import React, { useMemo, useState } from 'react';
import { useCadStore, useDOFCount, useConstraintStatus } from '../store/cadStore';
import { buildConstraint, buildSmartDimension, CONSTRAINT_HINTS } from '../constraints/constraintBuilder';
import { applyToSelection, RELATION_SHORTCUTS, type ApplyKind } from '../constraints/applyToSelection';
import { DIMENSIONAL_TYPES, type ConstraintType } from '../constraints/types';
import { isReferenceDimension } from '../constraints/sketchSolver';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { Trash2 } from 'lucide-react';

const TOOLS: { type: ConstraintType; glyph: string; en: string; tr: string }[] = [
    { type: 'COINCIDENT', glyph: '•', en: 'Coincident', tr: 'Çakışık' },
    { type: 'HORIZONTAL', glyph: '—', en: 'Horizontal', tr: 'Yatay' },
    { type: 'VERTICAL', glyph: '|', en: 'Vertical', tr: 'Dikey' },
    { type: 'PARALLEL', glyph: '∥', en: 'Parallel', tr: 'Paralel' },
    { type: 'COLLINEAR', glyph: '⋯', en: 'Collinear', tr: 'Eşdoğrusal' },
    { type: 'PERPENDICULAR', glyph: '⊥', en: 'Perpendicular', tr: 'Dik' },
    { type: 'TANGENT', glyph: '◡', en: 'Tangent', tr: 'Teğet' },
    { type: 'EQUAL_LENGTH', glyph: '=', en: 'Equal', tr: 'Eşit' },
    { type: 'CONCENTRIC', glyph: '◎', en: 'Concentric', tr: 'Eş merkezli' },
    { type: 'MIDPOINT', glyph: '⋈', en: 'Midpoint', tr: 'Orta nokta' },
    { type: 'SYMMETRIC', glyph: '⇹', en: 'Symmetric', tr: 'Simetrik' },
    { type: 'FIXED', glyph: '⏚', en: 'Fix', tr: 'Sabit' },
    { type: 'DISTANCE', glyph: '↔', en: 'Distance', tr: 'Mesafe' },
    { type: 'ANGLE', glyph: '∠', en: 'Angle', tr: 'Açı' },
    { type: 'RADIUS', glyph: 'R', en: 'Radius', tr: 'Yarıçap' },
    { type: 'DIAMETER', glyph: '⌀', en: 'Diameter', tr: 'Çap' },
];
const TOOL_BY_TYPE = new Map(TOOLS.map((t) => [t.type, t]));

const unitOf = (type: ConstraintType) => (type === 'ANGLE' ? '°' : 'mm');

export function SketchConstraintPanel() {
    const language = useI18nStore((s) => s.language);
    const L = (en: string, tr?: string) => t12(language, en, tr);
    const entities = useCadStore((s) => s.entities);
    const constraints = useCadStore((s) => s.constraints);
    const selectedIds = useCadStore((s) => s.selectedIds);
    const report = useCadStore((s) => s.sketchReport);
    const dof = useDOFCount();
    const status = useConstraintStatus();
    const [reference, setReference] = useState(false);
    const [message, setMessage] = useState<string | null>(null);

    const byId = useMemo(() => new Map(entities.map((e) => [e.id, e])), [entities]);
    // keep selection order (selectedIds is ordered by picking)
    const selected = useMemo(() => selectedIds.map((id) => byId.get(id)).filter(Boolean) as NonNullable<ReturnType<typeof byId.get>>[], [selectedIds, byId]);
    const convertible = selected.some((e) => e.geometry.type === 'RECTANGLE' || e.geometry.type === 'POLYLINE' || e.geometry.type === 'HEXAGON');

    const problems = useMemo(() => {
        const m = new Map<string, string>();
        report?.unsupported.forEach((u) => m.set(u.id, u.reason));
        report?.unsatisfied.forEach((id) => m.set(id, 'Not satisfied after solving'));
        report?.redundant.forEach((id) => m.set(id, 'Redundant: already implied by other constraints'));
        report?.conflicting.forEach((id) => m.set(id, 'Conflicts with other constraints'));
        return m;
    }, [report]);

    const apply = (kind: ApplyKind) => {
        const out = applyToSelection(kind, { reference });
        setMessage(out.message ?? null);
    };
    const shortcutOf = (type: ConstraintType) => RELATION_SHORTCUTS.find((r) => r.type === type)?.key;

    const select = (ids: string[]) => {
        const st = useCadStore.getState();
        st.deselectAll();
        ids.forEach((id, i) => st.selectEntity(id, i > 0));
    };

    const statusText = report?.status === 'conflict' ? L('Conflicting constraints', 'Çelişen kısıtlar')
        : report?.status === 'failed' ? L('Solver could not satisfy the constraints', 'Çözücü kısıtları sağlayamadı')
        : status === 'OVER_CONSTRAINED' ? L('Over-constrained', 'Aşırı kısıtlı')
        : status === 'FULLY_CONSTRAINED' ? L('Fully constrained', 'Tam kısıtlı')
        : L('Under-constrained', 'Eksik kısıtlı');
    const statusTone = status === 'OVER_CONSTRAINED' ? 'var(--bad)' : status === 'FULLY_CONSTRAINED' ? 'var(--ok)' : 'var(--warn)';

    return (
        <div data-testid="cad-constraint-panel" className="flex flex-col gap-3 p-3 text-[11px] text-[var(--ink)]">
            {/* solver state */}
            <div className="flex items-center justify-between rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-3)] px-2.5 py-2">
                <div className="flex items-center gap-2">
                    <span className="h-2 w-2 rounded-full" style={{ background: statusTone }} />
                    <span data-testid="cad-constraint-status" className="font-medium">{statusText}</span>
                </div>
                <span data-testid="cad-constraint-dof" className="font-mono tabular-nums text-[var(--alu)]">{L('DOF', 'SD')}: {dof}</span>
            </div>
            {report && report.status === 'conflict' && (
                <p className="text-[10px] leading-snug text-[var(--bad)]">
                    {L('The geometry was left unchanged. Delete or edit one of the constraints marked in red.', 'Geometri değiştirilmedi. Kırmızı işaretli kısıtlardan birini silin veya düzenleyin.')}
                </p>
            )}

            {/* apply to selection */}
            <section className="flex flex-col gap-1.5">
                <div className="flex items-center justify-between">
                    <span className="text-[10px] font-medium text-[var(--alu-dim)]">
                        {L('Constrain selection', 'Seçimi kısıtla')} ({selected.length})
                    </span>
                    <label className="flex cursor-pointer items-center gap-1 text-[10px] text-[var(--alu)]" title={L('New dimensions only display the measured value', 'Yeni ölçüler yalnızca ölçülen değeri gösterir')}>
                        <input type="checkbox" checked={reference} onChange={(e) => setReference(e.target.checked)} className="accent-[var(--cyan)]" />
                        {L('Reference dimension', 'Referans ölçü')}
                    </label>
                </div>
                <button
                    type="button"
                    data-testid="cad-constraint-smart"
                    onClick={() => apply('SMART_DIMENSION')}
                    disabled={!convertible && !buildSmartDimension(selected, { existing: constraints }).ok}
                    title={L('Smart Dimension: line → length · circle Ø · arc R · two lines → distance (parallel) or angle · point + line → distance · two circles → centre distance', 'Akıllı ölçü: çizgi → uzunluk · daire Ø · yay R · iki çizgi → mesafe (paralel) veya açı · nokta + çizgi → mesafe · iki daire → merkez mesafesi')}
                    className="flex items-center justify-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--accent-line)] bg-[var(--accent-soft)] py-1.5 text-[10.5px] font-medium text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-35"
                >
                    <span className="font-mono">↔∠⌀</span>{L('Smart Dimension', 'Akıllı Ölçü')}
                </button>
                <div className="grid grid-cols-4 gap-1">
                    {TOOLS.map((t) => {
                        const ok = convertible || buildConstraint(t.type, selected, { existing: constraints }).ok;
                        const key = shortcutOf(t.type);
                        return (
                            <button
                                key={t.type}
                                type="button"
                                data-testid={`cad-constraint-${t.type.toLowerCase()}`}
                                onClick={() => apply(t.type)}
                                disabled={!ok}
                                title={`${L(t.en, t.tr)}${key ? ` (Alt+${key.toUpperCase()})` : ''} — ${L(CONSTRAINT_HINTS[t.type])}`}
                                aria-label={L(t.en, t.tr)}
                                className="flex flex-col items-center gap-0.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] py-1.5 text-[var(--ink)] transition-colors hover:border-[var(--accent-line)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)] disabled:cursor-not-allowed disabled:opacity-35"
                            >
                                <span className="font-mono text-[13px] leading-none">{t.glyph}</span>
                                <span className="max-w-full truncate px-0.5 text-[8.5px] text-[var(--alu)]">{L(t.en, t.tr)}</span>
                            </button>
                        );
                    })}
                </div>
                {convertible && (
                    <button
                        type="button"
                        data-testid="cad-constraint-convert"
                        onClick={() => {
                            const n = useCadStore.getState().convertToConstrainedLines(selectedIds);
                            setMessage(n ? null : L('Nothing to convert', 'Dönüştürülecek nesne yok'));
                        }}
                        className="rounded-[var(--radius-s)] border border-[var(--accent-line)] bg-[var(--accent-soft)] px-2 py-1.5 text-[10px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]"
                    >
                        {L('Convert rectangles / polylines to constrained lines', 'Dikdörtgen / çoklu çizgiyi kısıtlı çizgilere dönüştür')}
                    </button>
                )}
                {message && <p data-testid="cad-constraint-message" className="text-[10px] leading-snug text-[var(--warn)]">{L(message)}</p>}
                {selected.length === 0 && (
                    <p className="text-[10px] leading-snug text-[var(--muted)]">
                        {L('Select lines, circles, arcs or points (in order), then pick a constraint. Double-click a dimension value on the drawing to change it.', 'Çizgi, çember, yay veya noktaları sırayla seçin, sonra bir kısıt seçin. Değiştirmek için çizimdeki ölçü değerine çift tıklayın.')}
                    </p>
                )}
            </section>

            {/* list */}
            <section className="flex flex-col gap-1">
                <span className="text-[10px] font-medium text-[var(--alu-dim)]">{L('Constraints', 'Kısıtlar')} ({constraints.length})</span>
                {constraints.length === 0 && <p className="text-[10px] text-[var(--muted)]">{L('No constraints yet.', 'Henüz kısıt yok.')}</p>}
                <ul className="flex flex-col gap-1">
                    {constraints.map((c) => {
                        const tool = TOOL_BY_TYPE.get(c.type);
                        const dimensional = DIMENSIONAL_TYPES.includes(c.type);
                        const ref = isReferenceDimension(c);
                        const problem = problems.get(c.id);
                        const isBad = !!problem && !report?.redundant.includes(c.id);
                        const measured = report?.measured[c.id];
                        return (
                            <li
                                key={c.id}
                                data-testid="cad-constraint-row"
                                data-state={isBad ? 'conflict' : problem ? 'redundant' : 'ok'}
                                className={`flex flex-col gap-1 rounded-[var(--radius-s)] border px-2 py-1.5 ${isBad ? 'border-[var(--bad)] bg-[var(--bad-soft)]' : problem ? 'border-[var(--warn)] bg-[var(--warn-soft)]' : 'border-[var(--line)] bg-[var(--bg-2)]'}`}
                            >
                                <div className="flex items-center gap-1.5">
                                    <button
                                        type="button"
                                        onClick={() => select(c.entityIds)}
                                        className="flex min-w-0 flex-1 items-center gap-1.5 text-left hover:text-[var(--cyan)] focus-visible:[box-shadow:var(--focus-ring)]"
                                        title={L('Select the constrained entities', 'Kısıtlı nesneleri seç')}
                                    >
                                        <span className="w-4 text-center font-mono">{tool?.glyph ?? '?'}</span>
                                        <span className="truncate">{tool ? L(tool.en, tool.tr) : c.type}</span>
                                        <span className="font-mono text-[9px] text-[var(--muted)]">×{c.entityIds.length}</span>
                                    </button>
                                    {dimensional && (ref ? (
                                        <span data-testid="cad-constraint-measured" className="font-mono tabular-nums text-[var(--alu)]">
                                            ({measured !== undefined ? measured.toFixed(3) : '—'}) {unitOf(c.type)}
                                        </span>
                                    ) : (
                                        <span className="flex items-center gap-1">
                                            <input
                                                key={`${c.id}-${c.value}`}
                                                type="number"
                                                step="any"
                                                data-testid="cad-constraint-value"
                                                defaultValue={c.value}
                                                aria-label={L('Dimension value', 'Ölçü değeri')}
                                                onKeyDown={(e) => {
                                                    if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                                }}
                                                onBlur={(e) => {
                                                    const v = parseFloat(e.target.value);
                                                    if (Number.isFinite(v) && v !== c.value) useCadStore.getState().editDimension(c.id, v);
                                                }}
                                                className="w-20 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-1 py-0.5 text-right font-mono tabular-nums text-[var(--ink)] outline-none focus-visible:[box-shadow:var(--focus-ring)]"
                                            />
                                            <span className="text-[9px] text-[var(--muted)]">{unitOf(c.type)}</span>
                                        </span>
                                    ))}
                                    {dimensional && (
                                        <button
                                            type="button"
                                            data-testid="cad-constraint-driving"
                                            onClick={() => useCadStore.getState().updateConstraint(c.id, ref
                                                ? { driving: true, value: measured ?? c.value }
                                                : { driving: false })}
                                            title={ref ? L('Make driving (edits geometry)', 'Sürücü yap (geometriyi değiştirir)') : L('Make reference (display only)', 'Referans yap (yalnızca gösterir)')}
                                            className="rounded-[var(--radius-s)] border border-[var(--line)] px-1 py-0.5 font-mono text-[9px] text-[var(--alu)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]"
                                        >
                                            {ref ? L('REF', 'REF') : L('DRV', 'SÜR')}
                                        </button>
                                    )}
                                    <button
                                        type="button"
                                        onClick={() => useCadStore.getState().removeConstraint(c.id)}
                                        aria-label={L('Delete constraint', 'Kısıtı sil')}
                                        title={L('Delete constraint', 'Kısıtı sil')}
                                        className="rounded-[var(--radius-s)] p-0.5 text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--bad)] focus-visible:[box-shadow:var(--focus-ring)]"
                                    >
                                        <Trash2 size={12} />
                                    </button>
                                </div>
                                {problem && <span className="text-[9.5px] leading-snug text-[var(--alu)]">{L(problem)}</span>}
                            </li>
                        );
                    })}
                </ul>
            </section>
        </div>
    );
}

export default SketchConstraintPanel;
