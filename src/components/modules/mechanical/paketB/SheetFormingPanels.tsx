'use client';

/**
 * Punching / blanking and deep drawing sections of the Sheet metal tool.
 * Math: @/lib/calculations/sheetForming.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateDeepDrawing, calculatePunching, CLEARANCE_CLASSES } from '@/lib/calculations/sheetForming';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

type CutShape = 'round' | 'rect' | 'length';

export function PunchingPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [shape, setShape] = useState<CutShape>('round');
    const [d, setD] = useState(20);
    const [w, setW] = useState(40);
    const [h, setH] = useState(20);
    const [len, setLen] = useState(100);
    const [t, setT] = useState(2);
    const [rm, setRm] = useState(400);
    const [k, setK] = useState(0.8);
    const [ks, setKs] = useState(0.1);
    const [cls, setCls] = useState('mild-steel');

    const L = shape === 'round' ? Math.PI * d : shape === 'rect' ? 2 * (w + h) : len;
    const solved = useMemo(
        () => safeSolve(() => calculatePunching({ cutLength_mm: L, thickness_mm: t, tensileStrength_mpa: rm, shearRatio: k, strippingRatio: ks, clearanceClassId: cls })),
        [L, t, rm, k, ks, cls],
    );

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <SelectInput
                    label={tr('Cut contour', 'Kesme konturu')}
                    value={shape}
                    options={[
                        { value: 'round', label: tr('Round hole', 'Yuvarlak delik') },
                        { value: 'rect', label: tr('Rectangle', 'Dikdörtgen') },
                        { value: 'length', label: tr('Cut length entered', 'Kesme boyu girilir') },
                    ]}
                    onChange={setShape}
                />
                {shape === 'round' && <NumberInput label={tr('Diameter', 'Çap')} unit="mm" value={d} onChange={setD} />}
                {shape === 'rect' && <NumberInput label={tr('Width', 'Genişlik')} unit="mm" value={w} onChange={setW} />}
                {shape === 'rect' && <NumberInput label={tr('Height', 'Yükseklik')} unit="mm" value={h} onChange={setH} />}
                {shape === 'length' && <NumberInput label={tr('Cut length', 'Kesme boyu')} unit="mm" value={len} onChange={setLen} />}
                <NumberInput label={tr('Sheet thickness', 'Sac kalınlığı')} unit="mm" value={t} onChange={setT} />
                <NumberInput label={tr('Tensile strength Rm', 'Çekme dayanımı Rm')} unit="MPa" value={rm} onChange={setRm} />
                <NumberInput label={tr('Shear ratio τs / Rm', 'Kesme oranı τs / Rm')} value={k} onChange={setK} />
                <NumberInput label={tr('Stripping ratio', 'Sıyırma oranı')} value={ks} onChange={setKs} />
                <SelectInput label={tr('Material class (clearance)', 'Malzeme sınıfı (boşluk)')} value={cls} options={CLEARANCE_CLASSES.map((c) => ({ value: c.id, label: t12(language, c.name) }))} onChange={setCls} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Cut length', 'Kesme boyu'), value: fmtNum(L, 1), unit: 'mm' },
                        { label: tr('Shear strength τs', 'Kesme dayanımı τs'), value: fmtNum(solved.value.result.shearStrength_mpa, 0), unit: 'MPa' },
                        { label: tr('Punching force', 'Zımbalama kuvveti'), value: fmtNum(solved.value.result.punchForce_kn, 1), unit: 'kN' },
                        { label: tr('Stripping force', 'Sıyırma kuvveti'), value: fmtNum(solved.value.result.strippingForce_kn, 1), unit: 'kN' },
                        { label: tr('Suggested press (+20 %)', 'Önerilen pres (+%20)'), value: fmtNum(solved.value.result.suggestedPress_kn, 1), unit: 'kN' },
                        {
                            label: tr('Die clearance per side', 'Tek taraf kalıp boşluğu'),
                            value: `${fmtNum(solved.value.result.clearancePerSideMin_mm, 3)} – ${fmtNum(solved.value.result.clearancePerSideMax_mm, 3)}`,
                            unit: 'mm',
                        },
                        { label: tr('Die opening over punch', 'Kalıp açıklığı − zımba'), value: `+${fmtNum(solved.value.result.dieOverPunch_mm, 3)}`, unit: 'mm' },
                    ]}
                />
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}

export function DeepDrawingPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [d, setD] = useState(50);
    const [h, setH] = useState(40);
    const [r, setR] = useState(0);
    const [t, setT] = useState(1);
    const [rm, setRm] = useState(300);
    const [beta1, setBeta1] = useState(2.0);
    const [betaN, setBetaN] = useState(1.25);
    const [trim, setTrim] = useState(0);

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateDeepDrawing({ cupDiameter_mm: d, cupHeight_mm: h, cornerRadius_mm: r, thickness_mm: t, tensileStrength_mpa: rm, limitingDrawRatio: beta1, redrawRatio: betaN, trimAllowance_mm: trim }),
            ),
        [d, h, r, t, rm, beta1, betaN, trim],
    );

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <NumberInput label={tr('Cup mean diameter d', 'Kap ortalama çapı d')} unit="mm" value={d} onChange={setD} />
                <NumberInput label={tr('Cup height h', 'Kap yüksekliği h')} unit="mm" value={h} onChange={setH} />
                <NumberInput label={tr('Bottom corner radius', 'Taban köşe yarıçapı')} unit="mm" value={r} onChange={setR} />
                <NumberInput label={tr('Trim allowance', 'Kırpma payı')} unit="mm" value={trim} onChange={setTrim} />
                <NumberInput label={tr('Sheet thickness', 'Sac kalınlığı')} unit="mm" value={t} onChange={setT} />
                <NumberInput label={tr('Tensile strength Rm', 'Çekme dayanımı Rm')} unit="MPa" value={rm} onChange={setRm} />
                <NumberInput label={tr('Limiting draw ratio, first draw', 'Sınır çekme oranı, ilk çekme')} value={beta1} onChange={setBeta1} />
                <NumberInput label={tr('Draw ratio per redraw', 'Yeniden çekme oranı')} value={betaN} onChange={setBetaN} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Blank diameter D', 'Taslak çapı D'), value: fmtNum(solved.value.result.blankDiameter_mm, 1), unit: 'mm' },
                        { label: tr('Total draw ratio D/d', 'Toplam çekme oranı D/d'), value: fmtNum(solved.value.result.drawRatio, 2) },
                        { label: tr('Number of draws', 'Çekme sayısı'), value: String(solved.value.result.draws) },
                        { label: tr('Punch diameters per draw', 'Çekme başına zımba çapları'), value: solved.value.result.drawDiameters_mm.map((x) => fmtNum(x, 1)).join(' → '), unit: 'mm' },
                        { label: tr('First-draw punch force', 'İlk çekme zımba kuvveti'), value: fmtNum(solved.value.result.firstDrawForce_kn, 1), unit: 'kN' },
                        { label: tr('Relative thickness t/D', 'Bağıl kalınlık t/D'), value: fmtNum(solved.value.result.relativeThickness_pct, 2), unit: '%' },
                    ]}
                >
                    <p className="mt-3 text-[11px] text-[var(--muted)]">{tr('Typical first-draw limit: deep-drawing steel about 2.0, aluminium about 1.8–2.0, stainless about 2.0 (rule of thumb).', 'Tipik ilk çekme sınırı: derin çekme çeliği yaklaşık 2,0, alüminyum yaklaşık 1,8–2,0, paslanmaz yaklaşık 2,0 (pratik kural).')}</p>
                </ResultsCard>
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
