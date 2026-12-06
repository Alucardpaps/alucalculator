'use client';

/**
 * Part drawings tab of the Cylinders tool: each part of the selected cylinder drawn from the
 * partDrawings.ts sheet (same data as the DXF / PDF / CSV exports), with its dimension and
 * tolerance table. Rendering only — the geometry and tolerances come from the pure engine.
 */

import React, { useMemo, useState } from 'react';
import { Download, FileText, Table2 } from 'lucide-react';
import type { Language } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import type { CylinderDesignResult } from './engine';
import { buildCylinderPartSheets, toleranceText, type PartId, type PartSheetInput, type Prim } from './partDrawings';
import { drawingScale, partSheetDxf, partSheetsCsv, partSheetsPdf } from './partExports';

const STROKE: Record<Prim['layer'], { stroke: string; dash?: string; width: number }> = {
    outline: { stroke: 'var(--ink)', width: 1.6 },
    hidden: { stroke: 'var(--alu-dim)', dash: '6 3', width: 0.8 },
    center: { stroke: 'var(--muted)', dash: '12 3 2 3', width: 0.6 },
    dim: { stroke: 'var(--cyan)', width: 0.7 },
    text: { stroke: 'var(--ink)', width: 0 },
};

function download(name: string, data: BlobPart, type: string) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function partSheetInputFromResult(r: CylinderDesignResult, opts: { medium: PartSheetInput['medium']; bore: number; rod: number; stroke: number; pressure: number; pistonSeal?: 'K16' | 'K21' | 'K40' }): PartSheetInput {
    const part = (n: number) => r.billOfMaterials.find((p) => p.partNumber === n);
    return {
        medium: opts.medium,
        bore_mm: opts.bore,
        rod_mm: opts.rod,
        stroke_mm: opts.stroke,
        tubeOD_mm: r.tubeOuterDiaDo,
        tubeLength_mm: part(1)?.lengthMm ?? opts.stroke + 100,
        rodLength_mm: part(2)?.lengthMm ?? opts.stroke + 100,
        pistonLength_mm: part(3)?.lengthMm ?? r.pistonLengthMm,
        glandLength_mm: part(4)?.lengthMm ?? r.glandLengthMm,
        rearCapLength_mm: part(5)?.lengthMm ?? r.rearCapLengthMm,
        pressure_bar: opts.pressure,
        tubeMaterial: part(1)?.material ?? '—',
        rodMaterial: part(2)?.material ?? '—',
        oringCord_mm: part(10)?.lengthMm ?? (opts.bore <= 63 ? 3 : 4),
        // K16 compact set → D-A-S housing; K40 PTFE slipper → Glyd Ring + Slydring; K21 U-cup → no table
        pistonSealing: opts.pistonSeal === 'K16' ? 'compact' : opts.pistonSeal === 'K21' ? 'ucup' : 'ptfe_guides',
        portBore_mm: r.portInnerDiaMm,
    };
}

export default function PartDrawingsPanel(props: { language: Language | string; input: PartSheetInput; drawingNumber: string }) {
    const tr = (en: string, trk: string) => t12(props.language as Language, en, trk);
    const { sheets, metadata } = useMemo(() => buildCylinderPartSheets(props.input), [props.input]);
    const [partId, setPartId] = useState<PartId>('tube');
    const [busy, setBusy] = useState(false);
    const sheet = sheets.find((s) => s.id === partId) ?? sheets[0];
    const b = sheet.bounds;
    const pad = Math.max(10, (b.maxX - b.minX) * 0.04);
    // On screen the whole part is fitted, so a 5 mm text on a 500 mm tube would be ~3 px: draw the
    // labels at least 1/55 of the view width (the PDF / DXF keep the model text height), and widen
    // the view so the enlarged right-hand labels stay inside it.
    const minTextH = (b.maxX - b.minX + 2 * pad) / 55;
    const textRight = sheet.prims.reduce((m, p) => (p.k === 'text' && p.anchor === 'start' ? Math.max(m, p.x + p.text.length * Math.max(p.h, minTextH) * 0.62) : m), b.maxX);
    const textLeft = sheet.prims.reduce((m, p) => (p.k === 'text' && p.anchor === 'end' ? Math.min(m, p.x - p.text.length * Math.max(p.h, minTextH) * 0.62) : m), b.minX);
    const vb = `${textLeft - pad} ${-b.maxY - pad} ${textRight - textLeft + 2 * pad} ${b.maxY - b.minY + 2 * pad}`;
    const unverified = sheet.features.filter((f) => !f.verified).length;

    const exportPdf = async () => {
        setBusy(true);
        try {
            download(`${props.drawingNumber}.pdf`, new Uint8Array(await partSheetsPdf(sheets, { drawingNumber: props.drawingNumber })), 'application/pdf');
        } finally {
            setBusy(false);
        }
    };

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center gap-1.5" role="tablist" aria-label={tr('Cylinder parts', 'Silindir parçaları')}>
                {sheets.map((s) => (
                    <button
                        key={s.id}
                        type="button"
                        role="tab"
                        aria-selected={s.id === sheet.id}
                        onClick={() => setPartId(s.id)}
                        className={`rounded-[var(--radius-s)] border px-2.5 py-1 font-mono text-[11px] focus-visible:[box-shadow:var(--focus-ring)] ${s.id === sheet.id ? 'border-[var(--cyan)] bg-[var(--accent-soft)] font-bold text-[var(--ink)]' : 'border-[var(--line)] text-[var(--alu-dim)] hover:text-[var(--ink)]'}`}
                    >
                        {props.language === 'tr' ? s.nameTr : tr(s.name, s.nameTr)}
                    </button>
                ))}
            </div>

            <div className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-0)] p-2">
                <svg viewBox={vb} className="h-auto max-h-[420px] w-full" role="img" aria-label={sheet.name}>
                    <g transform="scale(1,-1)">
                        {sheet.prims.map((p, i) => {
                            const st = STROKE[p.layer];
                            if (p.k === 'line') return <line key={i} x1={p.x1} y1={p.y1} x2={p.x2} y2={p.y2} stroke={st.stroke} strokeWidth={st.width} strokeDasharray={st.dash} vectorEffect="non-scaling-stroke" />;
                            if (p.k === 'circle') return <circle key={i} cx={p.cx} cy={p.cy} r={p.r} fill="none" stroke={st.stroke} strokeWidth={st.width} strokeDasharray={st.dash} vectorEffect="non-scaling-stroke" />;
                            return (
                                <text key={i} x={p.x} y={-p.y} transform="scale(1,-1)" fontSize={Math.max(p.h, minTextH)} textAnchor={p.anchor ?? 'middle'} fill="var(--ink)" style={{ fontFamily: 'var(--font-mono)' }}>
                                    {p.text}
                                </text>
                            );
                        })}
                    </g>
                </svg>
                <p className="mt-1 font-mono text-[10px] text-[var(--muted)]">
                    {tr('Model drawn 1:1 in mm; screen fits the view. Drawing-sheet scale', 'Model mm cinsinden 1:1 çizildi; ekran görünüme sığdırır. Pafta ölçeği')} {drawingScale(sheet)} · {tr('General tolerance', 'Genel tolerans')} ISO 2768-m · {sheet.material} · {sheet.quantity}×
                </p>
            </div>

            <div className="overflow-x-auto rounded-[var(--radius-m)] border border-[var(--line)]">
                <table className="w-full border-collapse font-mono text-[11px] tabular-nums">
                    <thead className="bg-[var(--bg-2)] text-[var(--alu-dim)]">
                        <tr>
                            <th scope="col" className="px-2 py-1.5 text-left font-semibold">{tr('Feature', 'Özellik')}</th>
                            <th scope="col" className="px-2 py-1.5 text-right font-semibold">{tr('Nominal', 'Anma')}</th>
                            <th scope="col" className="px-2 py-1.5 text-left font-semibold">{tr('Tolerance', 'Tolerans')}</th>
                            <th scope="col" className="px-2 py-1.5 text-right font-semibold">Ra µm</th>
                            <th scope="col" className="px-2 py-1.5 text-left font-semibold">{tr('Source', 'Kaynak')}</th>
                        </tr>
                    </thead>
                    <tbody>
                        {sheet.features.map((f) => (
                            <tr key={f.id} className="border-t border-[var(--line)] align-top">
                                <td className="px-2 py-1 text-[var(--ink)]">{f.label}</td>
                                <td className="px-2 py-1 text-right text-[var(--ink)]">{Number.isFinite(f.nominal_mm) ? f.nominal_mm : '—'}</td>
                                <td className={`px-2 py-1 ${f.verified ? 'text-[var(--ink)]' : 'text-[var(--warn)]'}`}>{toleranceText(f)}{f.verified ? '' : ` · ${tr('not verified', 'doğrulanmadı')}`}</td>
                                <td className="px-2 py-1 text-right text-[var(--ink)]">{f.ra_um ?? '—'}</td>
                                <td className="px-2 py-1 text-[var(--alu-dim)]"><span className="text-[var(--std)]">{f.tier}</span> · {f.source}</td>
                            </tr>
                        ))}
                    </tbody>
                </table>
            </div>
            {unverified > 0 && (
                <p className="rounded-[var(--radius-s)] border border-[var(--warn)] bg-[var(--warn-soft)] px-2.5 py-1.5 text-[11px] text-[var(--ink)]">
                    {tr('Rows marked "not verified" have no tolerance from an available source and are left open on the drawing instead of being guessed.', '"Doğrulanmadı" satırlarının erişilebilir bir kaynaktan toleransı yok; tahmin yerine çizimde açık bırakıldı.')}
                </p>
            )}

            <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => download(`${props.drawingNumber}-${sheet.id}.dxf`, partSheetDxf(sheet), 'application/dxf')} className="inline-flex items-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--ink)] hover:bg-[var(--bg-3)] focus-visible:[box-shadow:var(--focus-ring)]">
                    <Download size={13} /> DXF · {sheet.name}
                </button>
                <button type="button" onClick={() => download(`${props.drawingNumber}-dimensions.csv`, partSheetsCsv(sheets), 'text/csv')} className="inline-flex items-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-1.5 font-mono text-[11px] text-[var(--ink)] hover:bg-[var(--bg-3)] focus-visible:[box-shadow:var(--focus-ring)]">
                    <Table2 size={13} /> CSV · {tr('all dimensions', 'tüm ölçüler')}
                </button>
                <button type="button" disabled={busy} onClick={exportPdf} className="inline-flex items-center gap-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] px-2.5 py-1.5 font-mono text-[11px] font-bold text-[var(--accent-ink)] disabled:opacity-60 focus-visible:[box-shadow:var(--focus-ring)]">
                    <FileText size={13} /> PDF · {tr('drawing set', 'resim seti')} ({sheets.length})
                </button>
            </div>
            <p className="font-mono text-[10px] text-[var(--muted)]">{metadata.standardReference}</p>
        </div>
    );
}
