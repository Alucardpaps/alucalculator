'use client';

/**
 * Arbitrary polygon section properties — section of the Profile weight tool.
 * Math: @/lib/calculations/polygonSection. Point lists only (not wired to 2D CAD).
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import {
    angleSectionPoints,
    calculatePolygonSection,
    circlePoints,
    parsePointList,
    rectanglePoints,
    type Point2_mm,
} from '@/lib/calculations/polygonSection';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, instrumentFieldClass, safeSolve } from '@/components/calculator-kit/InstrumentFields';

type Preset = 'points' | 'rect' | 'hollow-rect' | 'angle' | 'tube';

const toText = (pts: readonly Point2_mm[]) => pts.map((p) => `${+p.x.toFixed(3)}, ${+p.y.toFixed(3)}`).join('\n');

export function PolygonSectionPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [preset, setPreset] = useState<Preset>('hollow-rect');
    const [a, setA] = useState(80);
    const [b, setB] = useState(40);
    const [t, setT] = useState(3);
    const [rho, setRho] = useState(2700);
    const [outerText, setOuterText] = useState(toText(angleSectionPoints(60, 40, 5)));
    const [holeText, setHoleText] = useState('');
    const outerId = React.useId();
    const holeId = React.useId();

    const solved = useMemo(
        () =>
            safeSolve(() => {
                let outer: Point2_mm[];
                let holes: Point2_mm[][] = [];
                if (preset === 'points') {
                    outer = parsePointList(outerText);
                    holes = holeText
                        .split(/\n\s*\n/)
                        .map((block) => block.trim())
                        .filter(Boolean)
                        .map(parsePointList);
                } else if (preset === 'rect') outer = rectanglePoints(a, b);
                else if (preset === 'hollow-rect') {
                    outer = rectanglePoints(a, b);
                    holes = [rectanglePoints(a - 2 * t, b - 2 * t, t, t)];
                } else if (preset === 'angle') outer = angleSectionPoints(a, b, t);
                else {
                    outer = circlePoints(a / 2, 360);
                    holes = [circlePoints(a / 2 - t, 360)];
                }
                return calculatePolygonSection({ outer, holes, density_kg_per_m3: rho });
            }),
        [preset, a, b, t, rho, outerText, holeText],
    );

    const dimA = preset === 'tube' ? tr('Outer diameter', 'Dış çap') : tr('Width (x)', 'Genişlik (x)');

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <SelectInput
                    label={tr('Shape', 'Şekil')}
                    value={preset}
                    options={[
                        { value: 'hollow-rect', label: tr('Rectangular tube', 'Dikdörtgen kutu profil') },
                        { value: 'rect', label: tr('Solid rectangle', 'Dolu dikdörtgen') },
                        { value: 'angle', label: tr('Angle (sharp corners)', 'Köşebent (keskin köşe)') },
                        { value: 'tube', label: tr('Round tube (360-gon)', 'Boru (360 kenarlı)') },
                        { value: 'points', label: tr('Point list', 'Nokta listesi') },
                    ]}
                    onChange={setPreset}
                />
                <NumberInput label={tr('Density', 'Yoğunluk')} unit="kg/m³" value={rho} onChange={setRho} />
                {preset !== 'points' && <NumberInput label={dimA} unit="mm" value={a} onChange={setA} />}
                {preset !== 'points' && preset !== 'tube' && <NumberInput label={tr('Height (y)', 'Yükseklik (y)')} unit="mm" value={b} onChange={setB} />}
                {preset !== 'points' && preset !== 'rect' && <NumberInput label={tr('Wall thickness', 'Et kalınlığı')} unit="mm" value={t} onChange={setT} />}
                {preset === 'points' && (
                    <div className="col-span-2">
                        <label htmlFor={outerId} className="mb-1 block text-[11px] text-[var(--alu-dim)]">{tr('Outer contour: one "x, y" per line (mm)', 'Dış kontur: satır başına bir "x, y" (mm)')}</label>
                        <textarea id={outerId} rows={7} value={outerText} onChange={(e) => setOuterText(e.target.value)} className={instrumentFieldClass} />
                        <label htmlFor={holeId} className="mb-1 mt-2 block text-[11px] text-[var(--alu-dim)]">{tr('Holes: same format, blank line between holes', 'Delikler: aynı biçim, delikler arasında boş satır')}</label>
                        <textarea id={holeId} rows={5} value={holeText} onChange={(e) => setHoleText(e.target.value)} className={instrumentFieldClass} />
                    </div>
                )}
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Area', 'Alan'), value: fmtNum(solved.value.result.area_mm2, 1), unit: 'mm²' },
                        { label: tr('Mass per metre', 'Metre ağırlığı'), value: fmtNum(solved.value.result.massPerMetre_kg_per_m, 3), unit: 'kg/m' },
                        { label: tr('Centroid x, y', 'Ağırlık merkezi x, y'), value: `${fmtNum(solved.value.result.centroidX_mm, 2)}, ${fmtNum(solved.value.result.centroidY_mm, 2)}`, unit: 'mm' },
                        { label: 'Ix', value: fmtNum(solved.value.result.ix_mm4 / 1e4, 2), unit: 'cm⁴' },
                        { label: 'Iy', value: fmtNum(solved.value.result.iy_mm4 / 1e4, 2), unit: 'cm⁴' },
                        { label: 'Ixy', value: fmtNum(solved.value.result.ixy_mm4 / 1e4, 2), unit: 'cm⁴' },
                        { label: 'I1 / I2', value: `${fmtNum(solved.value.result.i1_mm4 / 1e4, 2)} / ${fmtNum(solved.value.result.i2_mm4 / 1e4, 2)}`, unit: 'cm⁴' },
                        { label: tr('Principal axis angle', 'Asal eksen açısı'), value: fmtNum(solved.value.result.principalAngle_deg, 2), unit: '°' },
                        { label: 'Wx', value: fmtNum(solved.value.result.wx_mm3 / 1e3, 2), unit: 'cm³' },
                        { label: 'Wy', value: fmtNum(solved.value.result.wy_mm3 / 1e3, 2), unit: 'cm³' },
                        { label: 'ix / iy', value: `${fmtNum(solved.value.result.rx_mm, 2)} / ${fmtNum(solved.value.result.ry_mm, 2)}`, unit: 'mm' },
                        { label: 'Ip = Ix + Iy', value: fmtNum(solved.value.result.polarMoment_mm4 / 1e4, 2), unit: 'cm⁴' },
                    ]}
                />
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
