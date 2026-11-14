'use client';

/**
 * Worm gear and straight bevel gear sections of the Gears tool.
 * Math: @/lib/calculations/wormBevelGears.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateBevelGear, calculateWormGear } from '@/lib/calculations/wormBevelGears';
import { InputsCard, NumberInput, ResultsCard, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

export function WormGearPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const yes = tr('Yes', 'Evet');
    const no = tr('No', 'Hayır');
    const [starts, setStarts] = useState(2);
    const [teeth, setTeeth] = useState(40);
    const [module, setModule] = useState(4);
    const [dw, setDw] = useState(40);
    const [phiN, setPhiN] = useState(20);
    const [friction, setFriction] = useState(0.04);
    const [power, setPower] = useState(2.2);
    const [speed, setSpeed] = useState(1450);

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateWormGear({
                    wormStarts: starts, gearTeeth: teeth, axialModule_mm: module, wormPitchDiameter_mm: dw,
                    normalPressureAngle_deg: phiN, friction, inputPower_kw: power, wormSpeed_rpm: speed,
                }),
            ),
        [starts, teeth, module, dw, phiN, friction, power, speed],
    );

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <NumberInput label={tr('Worm starts', 'Sonsuz vida ağız sayısı')} step={1} value={starts} onChange={setStarts} />
                <NumberInput label={tr('Wheel teeth', 'Karşı çark diş sayısı')} step={1} value={teeth} onChange={setTeeth} />
                <NumberInput label={tr('Axial module', 'Eksenel modül')} unit="mm" value={module} onChange={setModule} />
                <NumberInput label={tr('Worm pitch diameter', 'Sonsuz vida bölüm çapı')} unit="mm" value={dw} onChange={setDw} />
                <NumberInput label={tr('Normal pressure angle', 'Normal kavrama açısı')} unit="°" value={phiN} onChange={setPhiN} />
                <NumberInput label={tr('Mesh friction', 'Kavrama sürtünmesi')} unit="μ" value={friction} onChange={setFriction} />
                <NumberInput label={tr('Input power', 'Giriş gücü')} unit="kW" value={power} onChange={setPower} />
                <NumberInput label={tr('Worm speed', 'Sonsuz vida devri')} unit="rpm" value={speed} onChange={setSpeed} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Ratio', 'Çevrim oranı'), value: fmtNum(solved.value.result.ratio, 2) },
                        { label: tr('Lead angle', 'Helis açısı'), value: fmtNum(solved.value.result.leadAngle_deg), unit: '°' },
                        { label: tr('Centre distance', 'Eksenler arası mesafe'), value: fmtNum(solved.value.result.centerDistance_mm), unit: 'mm' },
                        { label: tr('Sliding velocity', 'Kayma hızı'), value: fmtNum(solved.value.result.slidingVelocity_m_s), unit: 'm/s' },
                        { label: tr('Efficiency', 'Verim'), value: fmtNum(solved.value.result.efficiency * 100, 1), unit: '%' },
                        { label: tr('Self-locking', 'Kendinden kilitli'), value: solved.value.result.selfLocking ? yes : no },
                        { label: tr('Worm tangential force', 'Sonsuz vida teğetsel kuvveti'), value: fmtNum(solved.value.result.wormTangentialForce_n, 0), unit: 'N' },
                        { label: tr('Worm axial force', 'Sonsuz vida eksenel kuvveti'), value: fmtNum(solved.value.result.wormAxialForce_n, 0), unit: 'N' },
                        { label: tr('Separating force', 'Ayırıcı (radyal) kuvvet'), value: fmtNum(solved.value.result.separatingForce_n, 0), unit: 'N' },
                        { label: tr('Wheel torque', 'Çark torku'), value: fmtNum(solved.value.result.gearTorque_nm, 1), unit: 'N·m' },
                        { label: tr('Output power', 'Çıkış gücü'), value: fmtNum(solved.value.result.outputPower_kw, 3), unit: 'kW' },
                    ]}
                >
                    <p className="mt-2 text-[11px] text-[var(--alu-dim)]">{tr('Geometry and forces only — no AGMA strength or thermal rating.', 'Yalnızca geometri ve kuvvetler — AGMA mukavemet veya ısıl değerlendirme içermez.')}</p>
                </ResultsCard>
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}

export function BevelGearPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [zp, setZp] = useState(20);
    const [zg, setZg] = useState(40);
    const [module, setModule] = useState(4);
    const [face, setFace] = useState(25);
    const [phi, setPhi] = useState(20);
    const [power, setPower] = useState(5.5);
    const [speed, setSpeed] = useState(960);

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateBevelGear({ pinionTeeth: zp, gearTeeth: zg, module_mm: module, faceWidth_mm: face, pressureAngle_deg: phi, power_kw: power, pinionSpeed_rpm: speed }),
            ),
        [zp, zg, module, face, phi, power, speed],
    );

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <NumberInput label={tr('Pinion teeth', 'Pinyon diş sayısı')} step={1} value={zp} onChange={setZp} />
                <NumberInput label={tr('Gear teeth', 'Çark diş sayısı')} step={1} value={zg} onChange={setZg} />
                <NumberInput label={tr('Module (outer)', 'Modül (dış)')} unit="mm" value={module} onChange={setModule} />
                <NumberInput label={tr('Face width', 'Diş genişliği')} unit="mm" value={face} onChange={setFace} />
                <NumberInput label={tr('Pressure angle', 'Kavrama açısı')} unit="°" value={phi} onChange={setPhi} />
                <NumberInput label={tr('Power', 'Güç')} unit="kW" value={power} onChange={setPower} />
                <div className="col-span-2">
                    <NumberInput label={tr('Pinion speed', 'Pinyon devri')} unit="rpm" value={speed} onChange={setSpeed} />
                </div>
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Ratio', 'Çevrim oranı'), value: fmtNum(solved.value.result.ratio, 3) },
                        { label: tr('Pinion pitch angle', 'Pinyon koni açısı'), value: fmtNum(solved.value.result.pinionPitchAngle_deg), unit: '°' },
                        { label: tr('Gear pitch angle', 'Çark koni açısı'), value: fmtNum(solved.value.result.gearPitchAngle_deg), unit: '°' },
                        { label: tr('Cone distance', 'Koni uzunluğu'), value: fmtNum(solved.value.result.coneDistance_mm), unit: 'mm' },
                        { label: tr('Pinion mean radius', 'Pinyon ortalama yarıçapı'), value: fmtNum(solved.value.result.pinionMeanRadius_mm), unit: 'mm' },
                        { label: tr('Pinion torque', 'Pinyon torku'), value: fmtNum(solved.value.result.pinionTorque_nm, 1), unit: 'N·m' },
                        { label: tr('Tangential force', 'Teğetsel kuvvet'), value: fmtNum(solved.value.result.tangentialForce_n, 0), unit: 'N' },
                        { label: tr('Pinion radial force', 'Pinyon radyal kuvveti'), value: fmtNum(solved.value.result.pinionRadialForce_n, 0), unit: 'N' },
                        { label: tr('Pinion axial force', 'Pinyon eksenel kuvveti'), value: fmtNum(solved.value.result.pinionAxialForce_n, 0), unit: 'N' },
                        { label: tr('Face width / cone distance', 'Diş genişliği / koni uzunluğu'), value: fmtNum(solved.value.result.faceWidthRatio, 3), tone: solved.value.result.faceWidthRatio <= 1 / 3 ? 'ok' : 'bad' },
                    ]}
                >
                    <p className="mt-2 text-[11px] text-[var(--alu-dim)]">{tr('Geometry and forces only — no AGMA strength or thermal rating.', 'Yalnızca geometri ve kuvvetler — AGMA mukavemet veya ısıl değerlendirme içermez.')}</p>
                </ResultsCard>
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
