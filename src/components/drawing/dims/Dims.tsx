'use client';

/**
 * SVG renderers for the shared dimension kit (`geometry.ts`).
 * Thin continuous lines, small filled arrowheads, unboxed text in one size —
 * colours from design tokens only.
 */

import React from 'react';
import {
    DIM_STYLE as S, labelWidth, linearDim, mainPart, nameLayout, parseDimLabel, placeText,
    type DimGeom, type DimLabel, type PlacedText, type Term, type Tone,
} from './geometry';

const TONE: Record<Tone, { line: string; ext: string; text: string; sub: string; w: number }> = {
    dim: { line: 'var(--alu)', ext: 'var(--alu-dim)', text: 'var(--ink)', sub: 'var(--alu)', w: S.lineW },
    force: { line: 'var(--bad)', ext: 'var(--bad)', text: 'var(--bad)', sub: 'var(--bad)', w: 1.4 },
    torque: { line: 'var(--warn)', ext: 'var(--warn)', text: 'var(--warn)', sub: 'var(--warn)', w: 1.2 },
    note: { line: 'var(--alu-dim)', ext: 'var(--alu-dim)', text: 'var(--alu)', sub: 'var(--alu-dim)', w: S.lineW },
};

export const DIM_FONT_STYLE: React.CSSProperties = {
    fontFamily: 'var(--font-mono)',
    fontVariantNumeric: 'tabular-nums',
};

function haloProps(on: boolean | undefined, halo: string) {
    return on
        ? { stroke: halo, strokeWidth: 3, strokeLinejoin: 'round' as const, paintOrder: 'stroke' as const }
        : {};
}

/** One dimension label: dimmed symbol, value, small fit code / stacked deviations. */
export function DimText({ t, tone = 'dim', halo = 'var(--bg-2)' }: { t: PlacedText; tone?: Tone; halo?: string }) {
    const c = TONE[tone];
    const l = t.label;
    const cw = S.font * S.charW;
    const nl = nameLayout(l);
    const lead = nl.width + mainPart(l).length * cw;
    const hp = haloProps(t.halo, halo);
    const tolX = lead + 1.5;
    const devX = lead + 1.5 + (l.tol ? l.tol.length * S.tolFont * S.charW + 1.5 : 0);
    return (
        <g transform={`translate(${t.ox} ${t.oy})${t.rot ? ` rotate(${t.rot})` : ''}`} style={DIM_FONT_STYLE}>
            {nl.runs.map((r, i) => (
                <text key={i} x={r.x} y={r.sub ? S.font * 0.2 : 0} fontSize={r.sub ? S.tolFont : S.font} fill={c.sub} {...hp}>{r.t}</text>
            ))}
            <text x={nl.width} y={0} fontSize={S.font} fill={c.text} {...hp}>{mainPart(l)}</text>
            {l.tol && (
                <text x={tolX} y={0} fontSize={S.tolFont} fill={c.sub} {...hp}>{l.tol}</text>
            )}
            {l.dev && (
                <>
                    <text x={devX} y={-S.font * 0.42} fontSize={S.tolFont} fill={c.sub} {...hp}>{l.dev[0]}</text>
                    <text x={devX} y={S.font * 0.22} fontSize={S.tolFont} fill={c.sub} {...hp}>{l.dev[1]}</text>
                </>
            )}
            {l.aux && (
                <text x={labelWidth(l) - cw} y={0} fontSize={S.font} fill={c.text} {...hp}>)</text>
            )}
        </g>
    );
}

function Terminator({ t, color, w }: { t: Term; color: string; w: number }) {
    if (t.kind === 'arrow') {
        const L = t.size ?? S.arrowLen;
        const hw = t.size ? t.size * 0.3 : S.arrowHalfW;
        const { tip, dir } = t;
        const bx = tip.x - dir.x * L, by = tip.y - dir.y * L;
        const nx = -dir.y * hw, ny = dir.x * hw;
        return <path d={`M ${tip.x} ${tip.y} L ${bx + nx} ${by + ny} L ${bx - nx} ${by - ny} Z`} fill={color} stroke="none" />;
    }
    if (t.kind === 'tick') {
        const k = S.tick;
        return <line x1={t.at.x - k} y1={t.at.y + k} x2={t.at.x + k} y2={t.at.y - k} stroke={color} strokeWidth={w * 1.8} strokeLinecap="round" />;
    }
    return <circle cx={t.at.x} cy={t.at.y} r={1.6} fill={color} />;
}

/** Render any geometry produced by the kit. */
export function Dim({ g, halo = 'var(--bg-2)' }: { g: DimGeom; halo?: string }) {
    const c = TONE[g.tone];
    return (
        <g>
            {g.ext.map((s, i) => (
                <line key={`e${i}`} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={c.ext} strokeWidth={S.extW} />
            ))}
            {g.lines.map((s, i) => (
                <line key={`l${i}`} x1={s.x1} y1={s.y1} x2={s.x2} y2={s.y2} stroke={c.line} strokeWidth={c.w} />
            ))}
            {g.paths.map((d, i) => (
                <path key={`p${i}`} d={d} fill="none" stroke={c.line} strokeWidth={c.w} />
            ))}
            {g.terms.map((t, i) => <Terminator key={`t${i}`} t={t} color={c.line} w={S.lineW} />)}
            {g.texts.map((t, i) => <DimText key={`x${i}`} t={t} tone={g.tone} halo={halo} />)}
        </g>
    );
}

/** View caption under a drawing view, e.g. "A–A" or "Kama A 12 × 8 × 60 DIN 6885". */
export function ViewCaption({ x, y, children, sub }: { x: number; y: number; children: React.ReactNode; sub?: string }) {
    return (
        <g style={DIM_FONT_STYLE}>
            <text x={x} y={y} textAnchor="middle" fontSize={S.font + 1.5} fill="var(--ink)" fontWeight={600}>{children}</text>
            {sub && <text x={x} y={y + 12} textAnchor="middle" fontSize={S.tolFont + 0.6} fill="var(--alu-dim)">{sub}</text>}
        </g>
    );
}

/** Centre line (long dash – dot), thin. */
export function CenterLine({ x1, y1, x2, y2, color = 'var(--alu-dim)' }: { x1: number; y1: number; x2: number; y2: number; color?: string }) {
    return <line x1={x1} y1={y1} x2={x2} y2={y2} stroke={color} strokeWidth={0.5} strokeDasharray="14 3 2 3" />;
}

// ── drop-in replacements for the old badge-style helpers ───────────────────
// Same props as the per-file HorizDim / VertDim / DimBadge they replace; `scale`
// enlarges the kit's text/arrows for drawings authored in a larger viewBox.

interface HorizDimProps {
    x1: number; x2: number; y: number; extY1: number; extY2?: number; label: string;
    /** Ignored: dimensions use one colour (kept for call-site compatibility). */
    color?: string; arrowId?: string; scale?: number; halo?: boolean; outside?: 'start' | 'end';
}

export function HorizDim({ x1, x2, y, extY1, extY2, label, scale = 1, halo, outside }: HorizDimProps) {
    const k = scale;
    const g = linearDim({
        axis: 'h', a: { x: x1 / k, y: extY1 / k }, b: { x: x2 / k, y: (extY2 ?? extY1) / k }, at: y / k,
        label: parseDimLabel(label), halo, outside,
    });
    return <g transform={k === 1 ? undefined : `scale(${k})`}><Dim g={g} /></g>;
}

interface VertDimProps {
    x: number; y1: number; y2: number; extX1: number; extX2?: number; label: string;
    color?: string; arrowId?: string; scale?: number; halo?: boolean; outside?: 'start' | 'end';
}

export function VertDim({ x, y1, y2, extX1, extX2, label, scale = 1, halo, outside }: VertDimProps) {
    const k = scale;
    const g = linearDim({
        axis: 'v', a: { x: extX1 / k, y: y1 / k }, b: { x: (extX2 ?? extX1) / k, y: y2 / k }, at: x / k,
        label: parseDimLabel(label), halo, outside,
    });
    return <g transform={k === 1 ? undefined : `scale(${k})`}><Dim g={g} /></g>;
}

/** Unboxed annotation text (replaces bordered "badge" callouts). */
export function DimNote({ x, y, text, scale = 1, halo = true }: { x: number; y: number; text: string; color?: string; bg?: string; scale?: number; halo?: boolean }) {
    const k = scale;
    const t = placeText(parseDimLabel(text), x / k, y / k, 0, halo);
    return <g transform={k === 1 ? undefined : `scale(${k})`}><DimText t={t} tone="note" /></g>;
}

export type { DimLabel };
