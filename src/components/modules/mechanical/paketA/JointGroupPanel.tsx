'use client';

/**
 * Eccentric in-plane load on a bolt group (hosted in the Bolt torque tool) or on a
 * fillet-weld group (hosted in the Welding tool). Math: @/lib/calculations/jointGroups.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import {
    calculateBoltGroup,
    calculateWeldGroup,
    rectangularPattern,
    weldPatternSegments,
    type WeldPattern,
} from '@/lib/calculations/jointGroups';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

export function BoltGroupPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    // Default = Shigley 10th ed. Example 8-7 (printed: 21.0 kN on the two outer bolts).
    const [columns, setColumns] = useState(2);
    const [rows, setRows] = useState(2);
    const [pitchX, setPitchX] = useState(150);
    const [pitchY, setPitchY] = useState(120);
    const [load, setLoad] = useState(16000);
    const [eccentricity, setEccentricity] = useState(425);
    const [area, setArea] = useState(0);

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateBoltGroup({
                    bolts: rectangularPattern(Math.round(columns), Math.round(rows), pitchX, pitchY),
                    load: { forceX_n: 0, forceY_n: -load, pointX_mm: eccentricity, pointY_mm: 0 },
                    boltShearArea_mm2: area,
                }),
            ),
        [columns, rows, pitchX, pitchY, load, eccentricity, area],
    );

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <NumberInput label={tr('Columns', 'Sütun sayısı')} step={1} value={columns} onChange={setColumns} />
                <NumberInput label={tr('Rows', 'Satır sayısı')} step={1} value={rows} onChange={setRows} />
                <NumberInput label={tr('Horizontal pitch', 'Yatay aralık')} unit="mm" value={pitchX} onChange={setPitchX} />
                <NumberInput label={tr('Vertical pitch', 'Düşey aralık')} unit="mm" value={pitchY} onChange={setPitchY} />
                <NumberInput label={tr('Vertical load', 'Düşey yük')} unit="N" value={load} onChange={setLoad} />
                <NumberInput label={tr('Eccentricity from centroid', 'Ağırlık merkezine uzaklık')} unit="mm" value={eccentricity} onChange={setEccentricity} />
                <div className="col-span-2">
                    <NumberInput label={tr('Shear area of one bolt (0 = skip stress)', 'Bir cıvatanın kesme alanı (0 = gerilme yok)')} unit="mm²" value={area} onChange={setArea} />
                </div>
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Number of bolts', 'Cıvata sayısı'), value: String(solved.value.result.bolts.length) },
                        { label: tr('Moment about centroid', 'Ağırlık merkezine göre moment'), value: fmtNum(Math.abs(solved.value.result.moment_nmm) / 1e6, 3), unit: 'kN·m' },
                        { label: tr('Primary shear per bolt', 'Cıvata başına birincil kesme'), value: fmtNum(solved.value.result.primaryShear_n / 1000), unit: 'kN' },
                        { label: tr('Max. secondary shear', 'En büyük ikincil kesme'), value: fmtNum(solved.value.result.maxSecondaryShear_n / 1000), unit: 'kN' },
                        { label: tr('Most loaded bolt', 'En yüklü cıvata'), value: fmtNum(solved.value.result.maxResultant_n / 1000), unit: 'kN' },
                        { label: tr('Least loaded bolt', 'En az yüklü cıvata'), value: fmtNum(solved.value.result.minResultant_n / 1000), unit: 'kN' },
                        { label: tr('Max. bolt shear stress', 'En büyük cıvata kesme gerilmesi'), value: fmtNum(solved.value.result.maxShearStress_mpa, 1), unit: 'MPa' },
                    ]}
                />
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}

export function WeldGroupPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [pattern, setPattern] = useState<WeldPattern>('two-vertical');
    const [b, setB] = useState(80);
    const [d, setD] = useState(120);
    const [leg, setLeg] = useState(6);
    const [load, setLoad] = useState(10000);
    const [lever, setLever] = useState(300);

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateWeldGroup({
                    segments: weldPatternSegments(pattern, b, d),
                    leg_mm: leg,
                    load: { forceX_n: 0, forceY_n: -load, pointX_mm: lever, pointY_mm: d / 2 },
                }),
            ),
        [pattern, b, d, leg, load, lever],
    );

    const patterns: ReadonlyArray<{ value: WeldPattern; label: string }> = [
        { value: 'two-vertical', label: tr('Two vertical welds', 'İki düşey dikiş') },
        { value: 'two-horizontal', label: tr('Two horizontal welds', 'İki yatay dikiş') },
        { value: 'c-shape', label: tr('C-shape (open right)', 'C şekli (sağı açık)') },
        { value: 'box', label: tr('Box (all round)', 'Kutu (çepeçevre)') },
    ];

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <div className="col-span-2">
                    <SelectInput label={tr('Weld pattern', 'Dikiş düzeni')} value={pattern} options={patterns} onChange={setPattern} />
                </div>
                <NumberInput label={tr('Width b', 'Genişlik b')} unit="mm" value={b} onChange={setB} />
                <NumberInput label={tr('Height d', 'Yükseklik d')} unit="mm" value={d} onChange={setD} />
                <NumberInput label={tr('Fillet leg h', 'Köşe dikiş bacağı h')} unit="mm" value={leg} onChange={setLeg} />
                <NumberInput label={tr('Vertical load', 'Düşey yük')} unit="N" value={load} onChange={setLoad} />
                <div className="col-span-2">
                    <NumberInput label={tr('Load position x (from left weld)', 'Yük konumu x (sol dikişten)')} unit="mm" value={lever} onChange={setLever} />
                </div>
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Throat area', 'Boğaz alanı'), value: fmtNum(solved.value.result.throatArea_mm2, 0), unit: 'mm²' },
                        { label: tr('Unit polar moment Ju', 'Birim polar moment Ju'), value: fmtNum(solved.value.result.unitPolarMoment_mm3, 0), unit: 'mm³' },
                        { label: tr('Centroid x', 'Ağırlık merkezi x'), value: fmtNum(solved.value.result.centroidX_mm, 1), unit: 'mm' },
                        { label: tr('Moment about centroid', 'Ağırlık merkezine göre moment'), value: fmtNum(Math.abs(solved.value.result.moment_nmm) / 1e6, 3), unit: 'kN·m' },
                        { label: tr('Primary shear', 'Birincil kesme'), value: fmtNum(solved.value.result.primaryShear_mpa), unit: 'MPa' },
                        { label: tr('Max. secondary shear', 'En büyük ikincil kesme'), value: fmtNum(solved.value.result.maxSecondaryShear_mpa), unit: 'MPa' },
                        { label: tr('Max. throat shear stress', 'En büyük boğaz kesme gerilmesi'), value: fmtNum(solved.value.result.maxShear_mpa), unit: 'MPa' },
                    ]}
                />
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
