'use client';

/**
 * Surface roughness conversion (Handbook section) and coating allowance (Fits section).
 * Math: @/lib/calculations/surfaceRoughness, @/lib/calculations/coatingAllowance.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { convertRoughness, N_GRADES, turningRoughness, type RoughnessProcess } from '@/lib/calculations/surfaceRoughness';
import { calculateCoatingFit, type CoatingType } from '@/lib/calculations/coatingAllowance';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

type RoughFrom = 'ra' | 'rz' | 'n';

export function RoughnessPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [from, setFrom] = useState<RoughFrom>('ra');
    const [value, setValue] = useState(1.6);
    const [grade, setGrade] = useState('7');
    const [process, setProcess] = useState<RoughnessProcess>('turning');
    const [feed, setFeed] = useState(0.2);
    const [nose, setNose] = useState(0.8);

    const conv = useMemo(
        () => safeSolve(() => convertRoughness(from === 'n' ? { from, grade: Number(grade), process } : { from, value_um: value, process })),
        [from, value, grade, process],
    );
    const turn = useMemo(() => safeSolve(() => turningRoughness(feed, nose, conv.ok ? conv.value.result.ra_um : undefined)), [feed, nose, conv]);

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-4 lg:flex-row">
                <InputsCard title={tr('Roughness conversion', 'Pürüzlülük dönüşümü')}>
                    <SelectInput
                        label={tr('Given value', 'Verilen değer')}
                        value={from}
                        options={[
                            { value: 'ra', label: 'Ra' },
                            { value: 'rz', label: 'Rz' },
                            { value: 'n', label: tr('ISO N grade', 'ISO N sınıfı') },
                        ]}
                        onChange={setFrom}
                    />
                    {from === 'n' ? (
                        <SelectInput label={tr('N grade', 'N sınıfı')} value={grade} options={N_GRADES.map((g) => ({ value: String(g.grade), label: `N${g.grade}` }))} onChange={setGrade} />
                    ) : (
                        <NumberInput label={from === 'ra' ? 'Ra' : 'Rz'} unit="µm" value={value} onChange={setValue} />
                    )}
                    <SelectInput
                        label={tr('Process (sets Rz/Ra)', 'İşlem (Rz/Ra belirler)')}
                        value={process}
                        options={[
                            { value: 'turning', label: tr('Turning', 'Tornalama') },
                            { value: 'milling', label: tr('Milling', 'Frezeleme') },
                            { value: 'grinding', label: tr('Grinding', 'Taşlama') },
                            { value: 'lapping-honing', label: tr('Lapping / honing', 'Lepleme / honlama') },
                            { value: 'generic', label: tr('Unknown process', 'Bilinmeyen işlem') },
                        ]}
                        onChange={setProcess}
                    />
                </InputsCard>
                {conv.ok ? (
                    <ResultsCard
                        language={language}
                        title={tr('Results', 'Sonuçlar')}
                        metadata={conv.value.metadata}
                        rows={[
                            { label: 'Ra', value: fmtNum(conv.value.result.ra_um, 3), unit: 'µm' },
                            { label: tr('Rz typical', 'Rz tipik'), value: fmtNum(conv.value.result.rzTypical_um, 2), unit: 'µm' },
                            { label: tr('Rz range', 'Rz aralığı'), value: `${fmtNum(conv.value.result.rzMin_um, 2)} – ${fmtNum(conv.value.result.rzMax_um, 2)}`, unit: 'µm' },
                            { label: tr('Nearest N grade', 'En yakın N sınıfı'), value: `N${conv.value.result.nearestGrade}` },
                            { label: tr('N grade to specify (Ra not exceeded)', 'Belirtilecek N sınıfı (Ra aşılmaz)'), value: conv.value.result.requiredGrade ? `N${conv.value.result.requiredGrade}` : '—' },
                        ]}
                    />
                ) : (
                    <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={conv.error} />
                )}
            </div>
            <div className="flex flex-col gap-4 lg:flex-row">
                <InputsCard title={tr('Theoretical turning roughness', 'Teorik tornalama pürüzlülüğü')}>
                    <NumberInput label={tr('Feed f', 'İlerleme f')} unit="mm/rev" value={feed} onChange={setFeed} />
                    <NumberInput label={tr('Nose radius rε', 'Uç yarıçapı rε')} unit="mm" value={nose} onChange={setNose} />
                </InputsCard>
                {turn.ok ? (
                    <ResultsCard
                        language={language}
                        title={tr('Results', 'Sonuçlar')}
                        metadata={turn.value.metadata}
                        rows={[
                            { label: 'Rth = f²/(8rε)', value: fmtNum(turn.value.result.rth_um, 2), unit: 'µm' },
                            { label: 'Ra,th ≈ f²/(18√3·rε)', value: fmtNum(turn.value.result.raTh_um, 2), unit: 'µm' },
                            { label: tr('Feed for the Ra above', 'Yukarıdaki Ra için ilerleme'), value: fmtNum(turn.value.result.feedForTargetRa_mm, 3), unit: 'mm/rev' },
                        ]}
                    />
                ) : (
                    <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={turn.error} />
                )}
            </div>
        </div>
    );
}

export function CoatingAllowancePanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [holeMin, setHoleMin] = useState(25.0);
    const [holeMax, setHoleMax] = useState(25.021);
    const [shaftMin, setShaftMin] = useState(24.98);
    const [shaftMax, setShaftMax] = useState(24.993);
    const [holeType, setHoleType] = useState<CoatingType>('anodise-ii');
    const [holeT, setHoleT] = useState(10);
    const [shaftType, setShaftType] = useState<CoatingType>('anodise-ii');
    const [shaftT, setShaftT] = useState(10);
    const [tol, setTol] = useState(0);

    const coatingOptions: { value: CoatingType; label: string }[] = [
        { value: 'none', label: tr('None', 'Yok') },
        { value: 'anodise-ii', label: tr('Anodising (type II)', 'Eloksal (tip II)') },
        { value: 'anodise-hard', label: tr('Hard anodising (type III)', 'Sert eloksal (tip III)') },
        { value: 'zinc', label: tr('Zinc plating', 'Çinko kaplama') },
        { value: 'nickel', label: tr('Nickel plating', 'Nikel kaplama') },
        { value: 'electroless-nickel', label: tr('Electroless nickel', 'Akımsız nikel') },
    ];

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateCoatingFit({
                    holeMin_mm: holeMin,
                    holeMax_mm: holeMax,
                    shaftMin_mm: shaftMin,
                    shaftMax_mm: shaftMax,
                    holeCoating: { type: holeType, thickness_um: holeT, thicknessTol_um: tol },
                    shaftCoating: { type: shaftType, thickness_um: shaftT, thicknessTol_um: tol },
                }),
            ),
        [holeMin, holeMax, shaftMin, shaftMax, holeType, holeT, shaftType, shaftT, tol],
    );
    const range = (a: number, b: number, d = 3) => `${fmtNum(a, d)} – ${fmtNum(b, d)}`;

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <NumberInput label={tr('Hole minimum', 'Delik en küçük')} unit="mm" value={holeMin} onChange={setHoleMin} />
                <NumberInput label={tr('Hole maximum', 'Delik en büyük')} unit="mm" value={holeMax} onChange={setHoleMax} />
                <NumberInput label={tr('Shaft minimum', 'Mil en küçük')} unit="mm" value={shaftMin} onChange={setShaftMin} />
                <NumberInput label={tr('Shaft maximum', 'Mil en büyük')} unit="mm" value={shaftMax} onChange={setShaftMax} />
                <SelectInput label={tr('Hole coating', 'Delik kaplaması')} value={holeType} options={coatingOptions} onChange={setHoleType} />
                <NumberInput label={tr('Hole layer thickness', 'Delik katman kalınlığı')} unit="µm" value={holeT} onChange={setHoleT} />
                <SelectInput label={tr('Shaft coating', 'Mil kaplaması')} value={shaftType} options={coatingOptions} onChange={setShaftType} />
                <NumberInput label={tr('Shaft layer thickness', 'Mil katman kalınlığı')} unit="µm" value={shaftT} onChange={setShaftT} />
                <NumberInput label={tr('Layer thickness tolerance ±', 'Katman kalınlığı toleransı ±')} unit="µm" value={tol} onChange={setTol} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results (Heuristic)', 'Sonuçlar (Sezgisel)')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Hole diameter change', 'Delik çapı değişimi'), value: fmtNum(solved.value.result.holeDiameterChange_um, 1), unit: 'µm' },
                        { label: tr('Shaft diameter change', 'Mil çapı değişimi'), value: `+${fmtNum(solved.value.result.shaftDiameterChange_um, 1)}`, unit: 'µm' },
                        { label: tr('Clearance before coating', 'Kaplama öncesi boşluk'), value: range(solved.value.result.clearanceBeforeMin_um, solved.value.result.clearanceBeforeMax_um, 1), unit: 'µm' },
                        {
                            label: tr('Clearance after coating', 'Kaplama sonrası boşluk'),
                            value: range(solved.value.result.clearanceAfterMin_um, solved.value.result.clearanceAfterMax_um, 1),
                            unit: 'µm',
                            tone: solved.value.result.fitChanged ? 'bad' : 'ok',
                        },
                        { label: tr('Hole after coating', 'Kaplama sonrası delik'), value: range(solved.value.result.holeAfterMin_mm, solved.value.result.holeAfterMax_mm), unit: 'mm' },
                        { label: tr('Shaft after coating', 'Kaplama sonrası mil'), value: range(solved.value.result.shaftAfterMin_mm, solved.value.result.shaftAfterMax_mm), unit: 'mm' },
                        { label: tr('Machine hole to', 'Delik işleme ölçüsü'), value: range(solved.value.result.holeMachineMin_mm, solved.value.result.holeMachineMax_mm), unit: 'mm' },
                        { label: tr('Machine shaft to', 'Mil işleme ölçüsü'), value: range(solved.value.result.shaftMachineMin_mm, solved.value.result.shaftMachineMax_mm), unit: 'mm' },
                    ]}
                />
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
