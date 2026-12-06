'use client';

/**
 * Heat exchanger (LMTD / ε-NTU) section of the Heat sink tool.
 * Math: @/lib/calculations/conveyorHeatExchanger.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateHeatExchanger, type HxArrangement } from '@/lib/calculations/conveyorHeatExchanger';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

export function HeatExchangerPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [arr, setArr] = useState<HxArrangement>('counter');
    const [mode, setMode] = useState<'rating' | 'sizing'>('sizing');
    const [thi, setThi] = useState(100);
    const [tci, setTci] = useState(30);
    const [mh, setMh] = useState(0.1);
    const [cph, setCph] = useState(2131);
    const [mc, setMc] = useState(0.2);
    const [cpc, setCpc] = useState(4178);
    const [U, setU] = useState(38.1);
    const [A, setA] = useState(5);
    const [tho, setTho] = useState(60);
    const [F, setF] = useState(1);

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateHeatExchanger({
                    arrangement: arr,
                    mode,
                    hotInlet_c: thi,
                    coldInlet_c: tci,
                    hotCapacityRate_w_k: mh * cph,
                    coldCapacityRate_w_k: mc * cpc,
                    overallU_w_m2k: U,
                    area_m2: A,
                    hotOutletTarget_c: tho,
                    correctionF: F,
                }),
            ),
        [arr, mode, thi, tci, mh, cph, mc, cpc, U, A, tho, F],
    );

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <SelectInput
                    label={tr('Flow arrangement', 'Akış düzeni')}
                    value={arr}
                    options={[
                        { value: 'counter', label: tr('Counterflow', 'Ters akış') },
                        { value: 'parallel', label: tr('Parallel flow', 'Paralel akış') },
                        { value: 'shell-tube-1-2', label: tr('Shell & tube, 1 shell / 2 tube passes', 'Gövde-boru, 1 gövde / 2 boru geçişi') },
                        { value: 'crossflow-unmixed', label: tr('Crossflow, both unmixed', 'Çapraz akış, ikisi de karışmasız') },
                    ]}
                    onChange={setArr}
                />
                <SelectInput
                    label={tr('Mode', 'Mod')}
                    value={mode}
                    options={[
                        { value: 'sizing', label: tr('Sizing: required area', 'Boyutlandırma: gerekli alan') },
                        { value: 'rating', label: tr('Rating: outlet temperatures', 'Değerlendirme: çıkış sıcaklıkları') },
                    ]}
                    onChange={setMode}
                />
                <NumberInput label={tr('Hot inlet', 'Sıcak giriş')} unit="°C" value={thi} onChange={setThi} />
                <NumberInput label={tr('Cold inlet', 'Soğuk giriş')} unit="°C" value={tci} onChange={setTci} />
                <NumberInput label={tr('Hot mass flow', 'Sıcak kütle debisi')} unit="kg/s" value={mh} onChange={setMh} />
                <NumberInput label={tr('Hot specific heat', 'Sıcak özgül ısı')} unit="J/(kg·K)" value={cph} onChange={setCph} />
                <NumberInput label={tr('Cold mass flow', 'Soğuk kütle debisi')} unit="kg/s" value={mc} onChange={setMc} />
                <NumberInput label={tr('Cold specific heat', 'Soğuk özgül ısı')} unit="J/(kg·K)" value={cpc} onChange={setCpc} />
                <NumberInput label={tr('Overall U', 'Toplam U')} unit="W/(m²·K)" value={U} onChange={setU} />
                {mode === 'rating' ? (
                    <NumberInput label={tr('Area', 'Alan')} unit="m²" value={A} onChange={setA} />
                ) : (
                    <NumberInput label={tr('Hot outlet target', 'Hedef sıcak çıkış')} unit="°C" value={tho} onChange={setTho} />
                )}
                <NumberInput label={tr('LMTD correction factor F', 'LMTD düzeltme katsayısı F')} value={F} onChange={setF} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Heat duty', 'Isı yükü'), value: fmtNum(solved.value.result.duty_w / 1000, 3), unit: 'kW' },
                        { label: tr('Hot outlet', 'Sıcak çıkış'), value: fmtNum(solved.value.result.hotOutlet_c, 1), unit: '°C' },
                        { label: tr('Cold outlet', 'Soğuk çıkış'), value: fmtNum(solved.value.result.coldOutlet_c, 1), unit: '°C' },
                        { label: 'LMTD', value: fmtNum(solved.value.result.lmtd_k, 2), unit: 'K' },
                        { label: tr('Area', 'Alan'), value: fmtNum(solved.value.result.area_m2, 3), unit: 'm²' },
                        { label: 'NTU', value: fmtNum(solved.value.result.ntu, 3) },
                        { label: tr('Capacity ratio Cr', 'Kapasite oranı Cr'), value: fmtNum(solved.value.result.capacityRatio, 3) },
                        { label: tr('Effectiveness ε', 'Etkinlik ε'), value: fmtNum(solved.value.result.effectiveness, 3) },
                    ]}
                >
                    <p className="mt-3 text-[11px] text-[var(--muted)]">{tr('Sizing uses Q = U·A·F·LMTD; for multipass or crossflow enter F from the correction charts. Rating uses ε-NTU, which already includes the arrangement.', 'Boyutlandırma Q = U·A·F·LMTD kullanır; çok geçişli veya çapraz akışta F değerini düzeltme diyagramlarından girin. Değerlendirme ε-NTU kullanır ve akış düzenini zaten içerir.')}</p>
                </ResultsCard>
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
