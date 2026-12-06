'use client';

import React, { useId, useMemo } from 'react';
import { Dim, CenterLine, DIM_FONT_STYLE } from '@/components/drawing/dims/Dims';
import { DIM_STYLE } from '@/components/drawing/dims/geometry';
import { layoutBearingMounting, FOOTER_Y, type BearingMountingInput } from './bearingMountingLayout';
import { t12, t12f } from '@/locales/t12';
import type { Language } from '@/store/i18nStore';

export interface BearingMountingDrawingProps extends BearingMountingInput {
    code: string;
    /** Where the abutment values come from; 'estimated' is flagged on the drawing. */
    source: 'skf-master' | 'nsk-catalogue' | 'estimated';
    language?: Language;
    /** Set to embed as a nested <svg> inside another drawing. */
    x?: number;
    y?: number;
    width?: number;
    height?: number;
}

/**
 * To-scale mounting section of a radial bearing (shaft shoulder d_a, housing shoulder D_a,
 * fillet r_a, chamfer r) — geometry from bearingMountingLayout.ts, ISO 129-1 dimensions.
 */
export function BearingMountingDrawing({ code, source, language = 'en', x, y, width, height, ...input }: BearingMountingDrawingProps) {
    const rawId = useId().replace(/:/g, '');
    const L = useMemo(() => layoutBearingMounting(input), [
        input.d, input.D, input.B, input.rMin, input.daMin, input.daMax, input.DaMax, input.raMax, input.shaftFit, input.housingFit,
    ]); // eslint-disable-line react-hooks/exhaustive-deps
    const hs = `bm-hatch-shaft-${rawId}`;
    const hh = `bm-hatch-housing-${rawId}`;
    const srcText = source === 'skf-master'
        ? t12(language, 'Abutment data: SKF catalogue', 'Omuz ölçüleri: SKF kataloğu')
        : source === 'nsk-catalogue'
            ? t12(language, 'Abutment data: NSK catalogue (nsk.com)', 'Omuz ölçüleri: NSK kataloğu (nsk.com)')
            : t12(language, 'Abutment data ESTIMATED (no catalogue row) — do not machine to it', 'Omuz ölçüleri TAHMİNİ (katalogda yok) — bu ölçüyle işleme yapmayın');

    return (
        <svg
            viewBox={`0 0 ${L.vbW} ${L.vbH}`}
            x={x}
            y={y}
            width={width}
            height={height}
            className={width === undefined ? 'w-full h-auto' : undefined}
            role="img"
            aria-label={`${code} ${t12(language, 'mounting section', 'montaj kesiti')}`}
            style={DIM_FONT_STYLE}
        >
            <defs>
                <pattern id={hs} patternUnits="userSpaceOnUse" width="7" height="7">
                    <path d="M -1 8 L 8 -1 M -1 1 L 1 -1 M 6 8 L 8 6" stroke="var(--cyan)" strokeWidth="0.6" opacity="0.6" />
                </pattern>
                <pattern id={hh} patternUnits="userSpaceOnUse" width="7" height="7">
                    <path d="M -1 -1 L 8 8 M 6 -1 L 8 1 M -1 6 L 1 8" stroke="var(--alu-dim)" strokeWidth="0.6" opacity="0.7" />
                </pattern>
            </defs>
            <rect width={L.vbW} height={L.vbH} fill="var(--bg-2)" stroke="var(--line)" rx="8" />

            {L.housing.map((p, i) => (
                <path key={`h${i}`} d={p} fill={`url(#${hh})`} stroke="var(--ink)" strokeWidth="1.1" fillRule="evenodd" />
            ))}
            <path d={L.shaft} fill={`url(#${hs})`} stroke="var(--ink)" strokeWidth="1.1" />
            {L.bearing.map((p, i) => (
                <path key={`b${i}`} d={p} fill="var(--bg-3)" stroke="var(--ink)" strokeWidth="1.1" />
            ))}
            {L.cross.map(([a, b], i) => (
                <line key={`c${i}`} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="var(--ink)" strokeWidth="1" />
            ))}
            <CenterLine x1={L.centerLine[0].x} y1={L.centerLine[0].y} x2={L.centerLine[1].x} y2={L.centerLine[1].y} />

            {L.dims.map((g, i) => <Dim key={i} g={g} />)}

            {/* view caption, left-aligned (ViewCaption centres on x) */}
            <text x={24} y={22} fontSize={DIM_STYLE.font + 1.5} fill="var(--ink)" fontWeight={600}>
                {`${code} — ${t12(language, 'MOUNTING SECTION', 'MONTAJ KESİTİ')}`}
            </text>
            <text x={24} y={34} fontSize={DIM_STYLE.tolFont + 0.6} fill="var(--alu-dim)">
                {t12f(language, 'scale ≈ {s} : 1 · bearing per ISO 8826-1 (simplified)', 'ölçek ≈ {s} : 1 · rulman ISO 8826-1 (basitleştirilmiş)', { s: L.scale.toFixed(2) })}
            </text>
            <text x={24} y={FOOTER_Y} fontSize="8.5" fill={source === 'estimated' ? 'var(--warn)' : 'var(--muted)'}>
                {srcText}
            </text>
            {(input.shaftFit || input.housingFit) && (
                <text x={24} y={FOOTER_Y + 12} fontSize="8.5" fill="var(--muted)">
                    {t12(language, 'fits: typical rotating-inner-ring recommendation, check load case', 'geçmeler: dönen iç bilezik için tipik öneri, yük durumunu kontrol edin')}
                </text>
            )}
        </svg>
    );
}
