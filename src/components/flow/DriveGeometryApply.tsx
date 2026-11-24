'use client';

import React, { useState } from 'react';
import { Check, AlertTriangle, Send } from 'lucide-react';
import { t12 } from '@/locales/t12';
import type { Language } from '@/store/i18nStore';
import { isGeometryPatch } from '@/flow/nodes/StandardLibrary/CADIntegration';
import { CrossModuleBridge } from '@/system/crossModuleBridge';

/**
 * Explicit "Apply" step for the Drive Geometry node. The node itself only
 * computes a patch descriptor; the model changes here, on a user click.
 */
export function DriveGeometryApply({ patch, language }: { patch: unknown; language: Language }) {
    const [result, setResult] = useState<{ ok: boolean; text: string } | null>(null);
    const ready = isGeometryPatch(patch);

    const targetLabel = ready
        ? patch.target === 'design-part'
            ? t12(language, '3D Studio part', '3D Stüdyo parçası')
            : t12(language, '2D CAD entity', '2D CAD nesnesi')
        : '';

    return (
        <div className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-2)] p-2.5 space-y-2" data-testid="drive-geometry-apply">
            <div className="text-[10px] font-mono uppercase tracking-wider text-[var(--muted)]">
                {t12(language, 'Pending geometry change', 'Bekleyen geometri değişikliği')}
            </div>
            {ready ? (
                <div className="font-mono text-[11px] text-[var(--ink)]">
                    <span className="text-[var(--alu-dim)]">{targetLabel}</span>{' '}
                    {patch.entityId}.{patch.property} = <span className="text-[var(--cyan)]">{patch.value}</span> mm
                </div>
            ) : (
                <div className="text-[11px] text-[var(--muted)]">
                    {t12(language, 'Fix the node inputs first — no valid patch yet.', 'Önce düğüm girdilerini düzeltin — henüz geçerli bir değişiklik yok.')}
                </div>
            )}
            <button
                type="button"
                disabled={!ready}
                onClick={() => {
                    if (!ready) return;
                    const res = CrossModuleBridge.applyFlowGeometryPatch(patch);
                    setResult({ ok: res.success, text: res.message });
                }}
                className="flex w-full items-center justify-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-2 py-1 text-[11px] font-bold text-[var(--ink)] hover:bg-[var(--hover)] disabled:cursor-not-allowed disabled:opacity-50"
            >
                <Send size={11} />
                {t12(language, 'Apply to model', 'Modele uygula')}
            </button>
            {result && (
                <div
                    className="flex items-start gap-1.5 text-[11px]"
                    style={{ color: result.ok ? 'var(--ok)' : 'var(--bad)' }}
                    role="status"
                >
                    {result.ok ? <Check size={12} /> : <AlertTriangle size={12} />}
                    <span className="font-mono">{result.text}</span>
                </div>
            )}
        </div>
    );
}
