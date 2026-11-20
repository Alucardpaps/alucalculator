'use client';

/**
 * SolidWorks-style "Add Relations" popup over the 2D CAD canvas: after a selection it offers
 * only the relations valid for it, plus Smart Dimension. Also wires the Alt+key relation
 * shortcuts (plain letters go to the command line in AluCAD, so relations use Alt).
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useCadStore } from '../store/cadStore';
import { applyToSelection, RELATION_SHORTCUTS, validRelationTypes } from '../constraints/applyToSelection';
import { buildSmartDimension } from '../constraints/constraintBuilder';
import type { ConstraintType } from '../constraints/types';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

const LABELS: Partial<Record<ConstraintType, { glyph: string; en: string; tr: string }>> = {
    COINCIDENT: { glyph: '•', en: 'Coincident', tr: 'Çakışık' },
    COLLINEAR: { glyph: '⋯', en: 'Collinear', tr: 'Eşdoğrusal' },
    CONCENTRIC: { glyph: '◎', en: 'Concentric', tr: 'Eş merkezli' },
    FIXED: { glyph: '⏚', en: 'Fix', tr: 'Sabit' },
    PARALLEL: { glyph: '∥', en: 'Parallel', tr: 'Paralel' },
    PERPENDICULAR: { glyph: '⊥', en: 'Perpendicular', tr: 'Dik' },
    HORIZONTAL: { glyph: '—', en: 'Horizontal', tr: 'Yatay' },
    VERTICAL: { glyph: '|', en: 'Vertical', tr: 'Dikey' },
    TANGENT: { glyph: '◡', en: 'Tangent', tr: 'Teğet' },
    EQUAL_LENGTH: { glyph: '=', en: 'Equal', tr: 'Eşit' },
    SYMMETRIC: { glyph: '⇹', en: 'Symmetric', tr: 'Simetrik' },
    MIDPOINT: { glyph: '⋈', en: 'Midpoint', tr: 'Orta nokta' },
};

export function CadRelationPopup() {
    const language = useI18nStore((s) => s.language);
    const L = (en: string, tr?: string) => t12(language, en, tr);
    const entities = useCadStore((s) => s.entities);
    const constraints = useCadStore((s) => s.constraints);
    const selectedIds = useCadStore((s) => s.selectedIds);
    const activeCommand = useCadStore((s) => s.activeCommand);
    const [message, setMessage] = useState<string | null>(null);

    const selected = useMemo(() => {
        const byId = new Map(entities.map((e) => [e.id, e]));
        return selectedIds.map((id) => byId.get(id)).filter(Boolean) as NonNullable<ReturnType<typeof byId.get>>[];
    }, [entities, selectedIds]);
    const convertible = selected.some((e) => e.geometry.type === 'RECTANGLE' || e.geometry.type === 'POLYLINE' || e.geometry.type === 'HEXAGON');
    const choices = useMemo(() => validRelationTypes(selected, constraints), [selected, constraints]);
    const canDim = useMemo(() => buildSmartDimension(selected, { existing: constraints }).ok, [selected, constraints]);

    // a new selection clears the hint — except the one our own conversion just made
    const keepMessage = useRef(false);
    useEffect(() => { if (keepMessage.current) keepMessage.current = false; else setMessage(null); }, [selectedIds]);

    useEffect(() => {
        const onKey = (e: KeyboardEvent) => {
            if (!e.altKey || e.ctrlKey || e.metaKey) return;
            const tgt = e.target as HTMLElement;
            if (tgt?.closest?.('input,textarea,select,[contenteditable=true]')) return;
            const k = e.key.toLowerCase();
            const rel = RELATION_SHORTCUTS.find((r) => r.key === k);
            if (k === 'd' || rel) {
                e.preventDefault();
                const out = applyToSelection(k === 'd' ? 'SMART_DIMENSION' : rel!.type);
                keepMessage.current = !!out.message?.startsWith('Converted');
                setMessage(out.message ?? null);
            }
        };
        window.addEventListener('keydown', onKey);
        return () => window.removeEventListener('keydown', onKey);
    }, []);

    const sketchable = selected.length > 0 && selected.every((e) => ['LINE', 'CIRCLE', 'ARC', 'POINT', 'RECTANGLE', 'POLYLINE', 'HEXAGON'].includes(e.geometry.type));
    if (activeCommand || !sketchable || (!choices.length && !canDim && !convertible && !message)) return null;

    const run = (k: Parameters<typeof applyToSelection>[0]) => {
        const out = applyToSelection(k);
        keepMessage.current = !!out.message?.startsWith('Converted');
        setMessage(out.message ?? null);
    };

    return (
        <div
            data-testid="cad-add-relations"
            className="absolute left-1/2 top-2 z-30 flex max-w-[92%] -translate-x-1/2 flex-wrap items-center gap-1 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-2 py-1 shadow-[var(--shadow-2)]"
        >
            <span className="mr-1 text-[10px] font-medium text-[var(--alu-dim)]">{L('Add Relations', 'İlişki Ekle')}</span>
            {convertible && (
                <button type="button" data-testid="cad-popup-convert" onClick={() => run('COINCIDENT')} className="rounded-[var(--radius-s)] border border-[var(--accent-line)] bg-[var(--accent-soft)] px-1.5 py-0.5 text-[10px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]">
                    {L('Edit edges with relations', 'Kenarlara ilişki ver')}
                </button>
            )}
            {choices.map((type) => {
                const lab = LABELS[type]!;
                const key = RELATION_SHORTCUTS.find((r) => r.type === type)?.key ?? '';
                return (
                    <button
                        key={type}
                        type="button"
                        data-testid={`cad-popup-${type.toLowerCase()}`}
                        onClick={() => run(type)}
                        title={`${L(lab.en, lab.tr)} (Alt+${key.toUpperCase()})`}
                        className="flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px] text-[var(--ink)] hover:border-[var(--accent-line)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]"
                    >
                        <span className="font-mono font-bold">{lab.glyph}</span>{L(lab.en, lab.tr)}
                    </button>
                );
            })}
            {canDim && (
                <button type="button" data-testid="cad-popup-smart" onClick={() => run('SMART_DIMENSION')} title={`${L('Smart Dimension', 'Akıllı Ölçü')} (Alt+D)`} className="flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--accent-line)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px] text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]">
                    <span className="font-mono">↔</span>{L('Smart Dimension', 'Akıllı Ölçü')}
                </button>
            )}
            {message && <span data-testid="cad-popup-message" className="w-full text-[10px] text-[var(--warn)]">{L(message)}</span>}
        </div>
    );
}

export default CadRelationPopup;
