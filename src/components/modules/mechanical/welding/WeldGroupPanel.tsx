'use client';

/**
 * Weld group tab of the /welding tool: eccentric in-plane load on a fillet weld group.
 * Math lives in src/data/mechanical/weldGroup.ts (elastic method + EN 1993-1-8 §4.5.3.3).
 */
import React, { useMemo, useState } from 'react';
import type { Language } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import type { BaseMetalSpec } from '@/data/weldingData';
import { computeWeldGroup, weldGroupMetadata, WELD_GROUP_SHAPES, type WeldGroupShape } from '@/data/mechanical/weldGroup';

const SHAPE_LABEL: Record<WeldGroupShape, [string, string]> = {
    line: ['Single line', 'Tek dikiş'],
    'two-v': ['Two vertical', 'İki düşey'],
    'two-h': ['Two horizontal', 'İki yatay'],
    l: ['L shape', 'L biçimi'],
    c: ['C shape', 'C biçimi'],
    box: ['All round', 'Çepeçevre'],
};

function Num({ label, unit, value, onChange, min = 0, step }: { label: string; unit: string; value: number; onChange: (v: number) => void; min?: number; step?: number }) {
    return (
        <label className="block">
            <span className="mb-1 block font-mono text-[10px] uppercase tracking-wider text-[var(--alu-dim)]">{label}</span>
            <span className="flex items-center overflow-hidden rounded-[var(--radius-s)] border border-[var(--line-strong)] bg-[var(--bg-0)] focus-within:border-[var(--cyan)]">
                <input
                    type="number"
                    value={value}
                    min={min}
                    step={step ?? 'any'}
                    onChange={(e) => onChange(Number(e.target.value))}
                    className="w-full bg-transparent px-2.5 py-1.5 font-mono text-xs font-bold tabular-nums text-[var(--ink)] outline-none"
                />
                <span className="shrink-0 px-2 font-mono text-[10px] text-[var(--muted)]">{unit}</span>
            </span>
        </label>
    );
}

function Readout({ label, value, sub, tone = 'var(--ink)' }: { label: string; value: string; sub?: string; tone?: string }) {
    return (
        <div className="flex flex-col justify-between rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2.5">
            <span className="truncate font-mono text-[10px] uppercase tracking-wider text-[var(--alu-dim)]">{label}</span>
            <span className="mt-1 truncate font-mono text-base font-bold tabular-nums" style={{ color: tone }}>{value}</span>
            {sub && <span className="mt-0.5 truncate font-mono text-[10px] text-[var(--muted)]">{sub}</span>}
        </div>
    );
}

export function WeldGroupPanel({ language, baseMetal }: { language: Language | string; baseMetal: BaseMetalSpec }) {
    const tr = (en: string, trk: string) => t12(language as Language, en, trk);
    const [shape, setShape] = useState<WeldGroupShape>('c');
    const [b, setB] = useState(100);
    const [d, setD] = useState(200);
    const [z, setZ] = useState(6);
    const [PkN, setPkN] = useState(30);
    const [xP, setXP] = useState(250);
    const [HkN, setHkN] = useState(0);

    const isAluminium = baseMetal.family === 'aluminum';
    const input = { shape, b, d, z, P: PkN * 1000, xP, H: HkN * 1000, fu: baseMetal.fuMPa, fy: baseMetal.fyMPa };
    const r = useMemo(() => computeWeldGroup(input), [shape, b, d, z, PkN, xP, HkN, baseMetal.fuMPa, baseMetal.fyMPa]); // eslint-disable-line react-hooks/exhaustive-deps
    const meta = useMemo(() => weldGroupMetadata(input, r), [r]); // eslint-disable-line react-hooks/exhaustive-deps
    const ok = r.valid && r.utilisation <= 1 && !isAluminium;
    const f = (v: number, dp = 1) => (Number.isFinite(v) ? v.toFixed(dp) : '—');

    // drawing: fit the weld group + load line into a 260 × 220 box
    const W = 260, Hh = 220, pad = 28;
    const spanX = Math.max(b, xP, 1), spanY = Math.max(d, 1);
    const s = Math.min((W - 2 * pad) / spanX, (Hh - 2 * pad) / spanY);
    const X = (x: number) => pad + x * s;
    const Y = (y: number) => Hh - pad - y * s;

    return (
        <div className="mx-auto grid w-full max-w-[1680px] grid-cols-1 gap-5 p-4 sm:p-6 lg:grid-cols-12">
            <div className="space-y-4 lg:col-span-5">
                <div className="space-y-3 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-4">
                    <div className="flex items-center justify-between border-b border-[var(--line)] pb-2">
                        <span className="font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--cyan)]">{tr('Weld group layout', 'Kaynak grubu düzeni')}</span>
                        <span className="font-mono text-[10px] text-[var(--alu-dim)]">Shigley T. 9-1</span>
                    </div>
                    <div className="flex flex-wrap gap-1.5" role="group" aria-label={tr('Weld group layout', 'Kaynak grubu düzeni')}>
                        {WELD_GROUP_SHAPES.map((k) => (
                            <button
                                key={k}
                                type="button"
                                aria-pressed={shape === k}
                                onClick={() => setShape(k)}
                                className={`rounded-[2px] border px-2.5 py-1 font-mono text-[11px] font-bold focus-visible:[box-shadow:var(--focus-ring)] ${shape === k ? 'border-[var(--cyan)] bg-[var(--cyan)] text-[var(--accent-ink)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--bg-2)]'}`}
                            >
                                {tr(SHAPE_LABEL[k][0], SHAPE_LABEL[k][1])}
                            </button>
                        ))}
                    </div>
                    <div className="grid grid-cols-2 gap-3">
                        <Num label={tr('Width b', 'Genişlik b')} unit="mm" value={b} onChange={setB} />
                        <Num label={tr('Depth d', 'Yükseklik d')} unit="mm" value={d} onChange={setD} />
                        <Num label={tr('Fillet leg z', 'Köşe kaynak kenarı z')} unit="mm" value={z} step={0.5} onChange={setZ} />
                        <Readout label={tr('Throat a = z/√2', 'Boğaz a = z/√2')} value={`${f(r.a, 2)} mm`} />
                    </div>
                </div>
                <div className="space-y-3 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-4">
                    <span className="block border-b border-[var(--line)] pb-2 font-mono text-[11px] font-bold uppercase tracking-wider text-[var(--cyan)]">{tr('Eccentric load', 'Eksantrik yük')}</span>
                    <div className="grid grid-cols-2 gap-3">
                        <Num label={tr('Vertical load P', 'Düşey yük P')} unit="kN" value={PkN} onChange={setPkN} />
                        <Num label={tr('Load line from left weld', 'Yük hattı – sol dikişten')} unit="mm" value={xP} min={-10000} onChange={setXP} />
                        <Num label={tr('Horizontal load H', 'Yatay yük H')} unit="kN" value={HkN} min={-1e6} onChange={setHkN} />
                        <Readout label={tr('Base metal', 'Ana malzeme')} value={baseMetal.name.split(' ')[0]} sub={`fu ${baseMetal.fuMPa} MPa · βw ${r.betaW}`} />
                    </div>
                    <p className="font-mono text-[10px] leading-relaxed text-[var(--muted)]">
                        {tr('Base metal comes from tab 1. H acts through the weld centroid.', 'Ana malzeme 1. sekmeden gelir. H, kaynak ağırlık merkezinden etki eder.')}
                    </p>
                </div>
            </div>

            <div className="space-y-4 lg:col-span-7">
                <div className="grid grid-cols-1 gap-4 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-4 md:grid-cols-[280px_1fr]">
                    <svg viewBox={`0 0 ${W} ${Hh}`} className="h-auto w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)]" role="img" aria-label={tr('Weld group sketch', 'Kaynak grubu çizimi')}>
                        {r.segments.map((g, i) => (
                            <line key={i} x1={X(g.x1)} y1={Y(g.y1)} x2={X(g.x2)} y2={Y(g.y2)} stroke="var(--warn)" strokeWidth={4} strokeLinecap="round" />
                        ))}
                        <circle cx={X(r.xc)} cy={Y(r.yc)} r={4} fill="none" stroke="var(--cyan)" strokeWidth={1.5} />
                        <line x1={X(r.xc) - 7} y1={Y(r.yc)} x2={X(r.xc) + 7} y2={Y(r.yc)} stroke="var(--cyan)" />
                        <line x1={X(r.xc)} y1={Y(r.yc) - 7} x2={X(r.xc)} y2={Y(r.yc) + 7} stroke="var(--cyan)" />
                        <line x1={X(xP)} y1={pad - 18} x2={X(xP)} y2={pad + 10} stroke="var(--bad)" strokeWidth={2} />
                        <polygon points={`${X(xP) - 5},${pad + 4} ${X(xP) + 5},${pad + 4} ${X(xP)},${pad + 14}`} fill="var(--bad)" />
                        <text x={X(xP) + 6} y={pad - 6} fill="var(--bad)" fontSize={10} fontFamily="var(--font-mono)">P</text>
                        <circle cx={X(r.critical.x)} cy={Y(r.critical.y)} r={6} fill="none" stroke="var(--bad)" strokeWidth={2} />
                        <text x={6} y={Hh - 8} fill="var(--muted)" fontSize={9} fontFamily="var(--font-mono)">e = {f(xP - r.xc, 0)} mm</text>
                    </svg>
                    <div className="grid grid-cols-2 content-start gap-2">
                        <Readout label="Lw" value={`${f(r.Lw, 0)} mm`} sub={`x̄ ${f(r.xc, 1)} · ȳ ${f(r.yc, 1)} mm`} />
                        <Readout label={tr('Unit polar moment Ju', 'Birim polar moment Ju')} value={`${f(r.Ju / 1e3, 1)}·10³ mm³`} sub={`J = a·Ju = ${f(r.J / 1e6, 2)}·10⁶ mm⁴`} />
                        <Readout label={tr('Moment about centroid', 'Ağırlık merkezine göre moment')} value={`${f(Math.abs(r.M) / 1e6, 2)} kN·m`} />
                        <Readout label="τ′ = F/(a·Lw)" value={`${f(r.tauDirect)} MPa`} />
                        <Readout label={tr('Max resultant τ', 'En büyük bileşke τ')} value={`${f(r.critical.tau)} MPa`} sub={`@ (${f(r.critical.x, 0)}, ${f(r.critical.y, 0)}) mm`} tone="var(--bad)" />
                        <Readout label="fvw,d = fu/(√3·βw·γM2)" value={`${f(r.fvwd)} MPa`} sub="EN 1993-1-8 eq. 4.4" tone="var(--cyan)" />
                        <Readout label={tr('Utilisation', 'Kullanım oranı')} value={`${f(r.utilisation * 100, 1)} %`} tone={ok ? 'var(--ok)' : 'var(--bad)'} sub={`Fw,Ed ${f(r.FwEd, 0)} / Fw,Rd ${f(r.FwRd, 0)} N/mm`} />
                        <Readout label={tr('Leg for 100 %', '%100 için kenar')} value={`${f(r.zRequired, 1)} mm`} sub={`a = ${f(r.zRequired / Math.SQRT2, 1)} mm`} />
                    </div>
                </div>
                {isAluminium && (
                    <p className="rounded-[var(--radius-s)] border border-[var(--warn)] bg-[var(--warn-soft)] px-3 py-2 font-mono text-[11px] text-[var(--ink)]">
                        {tr('Aluminium base metal: this check uses EN 1993-1-8 (steel). Use the EN 1999-1-1 check in tab 1.', 'Alüminyum ana malzeme: bu kontrol EN 1993-1-8 (çelik) kullanır. 1. sekmedeki EN 1999-1-1 kontrolünü kullanın.')}
                    </p>
                )}
                <div className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-4 font-mono text-[11px] leading-relaxed text-[var(--alu-dim)]">
                    <p className="text-[var(--ink)]">τ = |F/(a·Lw) + M·r/(a·Ju)| ≤ fvw,d</p>
                    <p>{tr('Elastic method — conservative vs the AISC instantaneous centre method.', 'Elastik yöntem — AISC ani dönme merkezi yöntemine göre güvenli taraftadır.')}</p>
                    <p className="mt-1 text-[var(--muted)]">{meta.standardReference}</p>
                </div>
            </div>
        </div>
    );
}
