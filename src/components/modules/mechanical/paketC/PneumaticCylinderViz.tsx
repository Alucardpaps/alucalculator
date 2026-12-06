'use client';

/**
 * Drawings for the pneumatic cylinder section of the Cylinders tool. Rendering only: every number
 * comes from the engine result (calculatePneumaticCylinder) or the series table.
 */

import React from 'react';
import type { PneumaticCylinderSize } from '@/data/mechanical/pneumaticCylinderSeries';
import { BUCKLING_K, ROD_E_MPA, pneumaticMaxStroke, type BucklingMounting } from '@/lib/calculations/fluidPowerSizing';

const mono = { fontFamily: 'var(--font-mono)' } as const;

/**
 * Side view. Bore, rod, stroke and WH are drawn to one scale; the cover lengths are not part of the
 * verified data and are drawn as 0.45·bore each (marked as schematic in the caption).
 */
export function PneumaticCylinderSketch(props: { size: PneumaticCylinderSize; stroke_mm: number; caption: string }) {
    const { size, stroke_mm } = props;
    const cover = 0.45 * size.bore_mm;
    const wh = size.wh_mm ?? 0.8 * size.rod_mm;
    const bodyLen = stroke_mm + 2 * cover;
    const totalLen = bodyLen + wh + stroke_mm; // rod fully extended
    const W = 560, H = 210, pad = 28;
    const s = Math.min((W - 2 * pad) / totalLen, (H - 70) / (size.bore_mm * 1.25));
    const cy = 92;
    const x0 = pad;
    const bodyW = bodyLen * s, boreH = size.bore_mm * s, outerH = size.bore_mm * 1.2 * s, rodH = size.rod_mm * s;
    const pistonX = x0 + cover * s + stroke_mm * s; // extended position
    const rodEnd = x0 + bodyW + wh * s + stroke_mm * s;
    const dim = (xa: number, xb: number, y: number, label: string) => (
        <g>
            <line x1={xa} y1={y} x2={xb} y2={y} stroke="var(--alu-dim)" strokeWidth={0.8} />
            <line x1={xa} y1={y - 4} x2={xa} y2={y + 4} stroke="var(--alu-dim)" strokeWidth={0.8} />
            <line x1={xb} y1={y - 4} x2={xb} y2={y + 4} stroke="var(--alu-dim)" strokeWidth={0.8} />
            <text x={(xa + xb) / 2} y={y - 4} textAnchor="middle" fontSize={10} fill="var(--alu)" style={mono}>{label}</text>
        </g>
    );
    return (
        <figure className="m-0">
            <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)]" role="img" aria-label={props.caption}>
                {/* barrel */}
                <rect x={x0} y={cy - outerH / 2} width={bodyW} height={outerH} fill="var(--bg-2)" stroke="var(--line-strong)" />
                <rect x={x0 + cover * s} y={cy - boreH / 2} width={stroke_mm * s} height={boreH} fill="var(--bg-3)" stroke="var(--line)" />
                {/* piston */}
                <rect x={pistonX - 0.25 * cover * s} y={cy - boreH / 2} width={0.25 * cover * s} height={boreH} fill="var(--cyan)" opacity={0.55} />
                {/* rod */}
                <rect x={pistonX} y={cy - rodH / 2} width={rodEnd - pistonX} height={rodH} fill="var(--alu-dim)" stroke="var(--line-strong)" />
                {/* centre line */}
                <line x1={x0 - 8} y1={cy} x2={rodEnd + 8} y2={cy} stroke="var(--muted)" strokeDasharray="6 3 1 3" strokeWidth={0.7} />
                {/* ports */}
                <rect x={x0 + 0.3 * cover * s} y={cy - outerH / 2 - 6} width={6} height={6} fill="var(--warn)" />
                <rect x={x0 + bodyW - 0.3 * cover * s - 6} y={cy - outerH / 2 - 6} width={6} height={6} fill="var(--warn)" />
                <text x={x0 + 0.3 * cover * s + 10} y={cy - outerH / 2 - 1} fontSize={9} fill="var(--warn)" style={mono}>EE {size.port}</text>
                {/* dimensions */}
                {dim(x0 + cover * s, x0 + cover * s + stroke_mm * s, cy + outerH / 2 + 18, `stroke ${stroke_mm}`)}
                {size.wh_mm !== null && dim(x0 + bodyW, x0 + bodyW + wh * s, cy + outerH / 2 + 38, `WH ${size.wh_mm}`)}
                <text x={rodEnd} y={cy - rodH / 2 - 6} textAnchor="end" fontSize={10} fill="var(--alu)" style={mono}>KK {size.rodThread}</text>
                <text x={x0 + 4} y={cy - outerH / 2 - 12} fontSize={10} fill="var(--ink)" style={mono}>Ø{size.bore_mm} / Ø{size.rod_mm}</text>
            </svg>
            <figcaption className="mt-1 text-[10px] text-[var(--muted)]">{props.caption}</figcaption>
        </figure>
    );
}

/** Maximum stroke against axial load (Euler / safety), with the operating point. */
export function MaxStrokeChart(props: {
    size: PneumaticCylinderSize;
    mounting: BucklingMounting;
    safety: number;
    maxLoad_n: number;
    point: { load_n: number; stroke_mm: number };
    labels: { x: string; y: string; title: string };
}) {
    const { size, mounting, safety, maxLoad_n, point } = props;
    const W = 560, H = 230, l = 56, r = 14, t = 16, b = 36;
    // Load axis runs past the permissible buckling load at the chosen stroke, so the curve crosses
    // the stroke line inside the plot; the stroke axis shows three times the chosen stroke.
    const sel = Math.max(point.stroke_mm, 1);
    const I = (Math.PI * size.rod_mm ** 4) / 64;
    const Lk = BUCKLING_K[mounting] * (sel + (size.wh_mm ?? 0));
    const fPermAtStroke = (Math.PI ** 2 * ROD_E_MPA * I) / (Lk * Lk) / safety;
    const Fmax = Math.max(maxLoad_n, point.load_n, fPermAtStroke) * 1.15;
    const sMax = 3 * sel;
    const pts = Array.from({ length: 120 }, (_, i) => {
        const F = (Fmax * (i + 1)) / 120;
        return { F, s: pneumaticMaxStroke(size, mounting, F, safety) };
    }).filter((q) => q.s <= sMax * 1.02);
    const X = (F: number) => l + (F / Fmax) * (W - l - r);
    const Y = (s: number) => H - b - (Math.min(s, sMax) / sMax) * (H - t - b);
    const path = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.F).toFixed(1)},${Y(p.s).toFixed(1)}`).join(' ');
    const ok = point.stroke_mm <= pneumaticMaxStroke(size, mounting, Math.max(point.load_n, 1e-9), safety);
    const ticksX = [0, 0.25, 0.5, 0.75, 1].map((f) => f * Fmax);
    const ticksY = [0, 0.25, 0.5, 0.75, 1].map((f) => f * sMax);
    return (
        <figure className="m-0">
            <svg viewBox={`0 0 ${W} ${H}`} className="h-auto w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)]" role="img" aria-label={props.labels.title}>
                {ticksY.map((v) => (
                    <g key={`y${v}`}>
                        <line x1={l} x2={W - r} y1={Y(v)} y2={Y(v)} stroke="var(--line-faint)" />
                        <text x={l - 6} y={Y(v) + 3} textAnchor="end" fontSize={9} fill="var(--muted)" style={mono}>{Math.round(v)}</text>
                    </g>
                ))}
                {ticksX.map((v) => (
                    <text key={`x${v}`} x={X(v)} y={H - b + 14} textAnchor="middle" fontSize={9} fill="var(--muted)" style={mono}>{Math.round(v)}</text>
                ))}
                <path d={path} fill="none" stroke="var(--cyan)" strokeWidth={2} />
                <line x1={l} x2={W - r} y1={Y(sel)} y2={Y(sel)} stroke="var(--alu-dim)" strokeDasharray="4 3" />
                <line x1={X(fPermAtStroke)} x2={X(fPermAtStroke)} y1={t} y2={H - b} stroke="var(--alu-dim)" strokeDasharray="4 3" />
                <text x={X(fPermAtStroke) + 4} y={t + 12} fontSize={9} fill="var(--alu)" style={mono}>F_perm {Math.round(fPermAtStroke)} N</text>
                <circle cx={X(point.load_n)} cy={Y(point.stroke_mm)} r={5} fill={ok ? 'var(--ok)' : 'var(--bad)'} />
                <text x={l + 6} y={t + 12} fontSize={10} fill="var(--alu)" style={mono}>K = {BUCKLING_K[mounting]} · S = {safety}</text>
                <text x={(l + W - r) / 2} y={H - 6} textAnchor="middle" fontSize={10} fill="var(--alu-dim)">{props.labels.x}</text>
                <text x={12} y={(t + H - b) / 2} textAnchor="middle" fontSize={10} fill="var(--alu-dim)" transform={`rotate(-90 12 ${(t + H - b) / 2})`}>{props.labels.y}</text>
            </svg>
            <figcaption className="mt-1 text-[10px] text-[var(--muted)]">{props.labels.title}</figcaption>
        </figure>
    );
}
