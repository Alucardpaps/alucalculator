'use client';

/**
 * V-belt pulley groove section (ISO 4183:1995 Figure 1), drawn to scale from the exact
 * groove kernel with the shared ISO 129-1 dimension kit. Layout lives in `vGrooveLayout.ts`.
 */

import React, { useId, useMemo } from 'react';
import { Dim, DimText, ViewCaption } from '@/components/drawing/dims';
import { vGrooveGeometry, vGrooveManufacturingTable, type VGrooveSection } from '@/engines/belts/vGroove';
import { vGrooveLayout } from './vGrooveLayout';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

export interface VGrooveSectionViewProps {
    section: VGrooveSection;
    dd: number;
    grooves?: number;
    width?: number;
    height?: number;
    /** Show the groove data table on the right (default true). */
    showTable?: boolean;
    svgId?: string;
}

export function VGrooveSectionView({ section, dd, grooves = 2, width = 760, height = 420, showTable = true, svgId }: VGrooveSectionViewProps) {
    const { language } = useI18nStore();
    const hatchId = `vg-hatch-${useId().replace(/:/g, '')}`;
    const g = useMemo(() => vGrooveGeometry({ section, dd, grooves }), [section, dd, grooves]);
    const tableW = showTable ? 236 : 0;
    const L = useMemo(() => vGrooveLayout({ g, areaW: width - tableW, areaH: height - 30 }), [g, width, height, tableW]);
    const rows = useMemo(() => vGrooveManufacturingTable(g), [g]);
    const path = L.section.map((p, i) => `${i ? 'L' : 'M'} ${p.x.toFixed(2)} ${p.y.toFixed(2)}`).join(' ') + ' Z';

    return (
        <svg id={svgId} viewBox={`0 0 ${width} ${height}`} className="w-full h-full select-none" preserveAspectRatio="xMidYMid meet">
            <defs>
                <pattern id={hatchId} width="7" height="7" patternTransform="rotate(45)" patternUnits="userSpaceOnUse">
                    <line x1="0" y1="0" x2="0" y2="7" stroke="var(--alu-dim)" strokeWidth="0.6" />
                </pattern>
            </defs>
            <rect width={width} height={height} fill="var(--bg-2)" stroke="var(--line)" rx="8" />

            {/* section (ISO 128-50 hatching), datum line, groove centre lines */}
            <path d={path} fill={`url(#${hatchId})`} stroke="var(--ink)" strokeWidth="1.3" strokeLinejoin="round" />
            <polyline points={L.breakLine.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="var(--ink)" strokeWidth="0.6" />
            <line x1={L.x0 - 8} y1={L.datumY} x2={L.x1 + 8} y2={L.datumY} stroke="var(--cyan)" strokeWidth="0.7" strokeDasharray="12 3 2 3" />
            {L.centreXs.map((x) => (
                <line key={x} x1={x} y1={L.centreY0} x2={x} y2={L.centreY1} stroke="var(--alu-dim)" strokeWidth="0.55" strokeDasharray="12 3 2 3" />
            ))}

            {/* groove angle α */}
            {L.alphaExt.map((s, i) => (
                <line key={i} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke="var(--alu-dim)" strokeWidth="0.55" />
            ))}
            <path d={L.alphaArc} fill="none" stroke="var(--alu)" strokeWidth="0.7" />
            <DimText t={L.alphaText} />

            {L.dims.map((d, i) => <Dim key={i} g={d} />)}

            <ViewCaption x={(L.x0 + L.x1) / 2} y={height - 14} sub={`ISO 4183 · ${section} · 1:${(1 / L.s).toFixed(3)} mm/unit`}>
                {t12(language, 'GROOVE SECTION', 'KANAL KESİTİ')}
            </ViewCaption>

            {showTable && (
                <g transform={`translate(${width - tableW + 8}, 16)`}>
                    <rect width={tableW - 24} height={rows.length * 24 + 34} rx={6} fill="var(--bg-1)" stroke="var(--line)" />
                    <text x={10} y={20} fontSize="9" fontWeight={700} fill="var(--alu-dim)" style={{ fontFamily: 'var(--font-mono)', letterSpacing: '0.08em' }}>
                        {t12(language, 'GROOVE DATA · ISO 4183', 'KANAL VERİSİ · ISO 4183')}
                    </text>
                    {rows.map((r, i) => (
                        <g key={r.label} transform={`translate(10, ${40 + i * 24})`} style={{ fontFamily: 'var(--font-mono)' }}>
                            <text x={0} y={0} fontSize="7.5" fill="var(--muted)">{r.label}</text>
                            <text x={0} y={11} fontSize="9" fontWeight={700} fill="var(--ink)">{r.value}</text>
                        </g>
                    ))}
                </g>
            )}
        </svg>
    );
}

export default VGrooveSectionView;
