'use client';

/**
 * Servo sizing and belt conveyor sections of the Motor selection tool.
 * Math: @/lib/calculations/servoSizing, @/lib/calculations/conveyorHeatExchanger.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateServoSizing, type ServoTransmission } from '@/lib/calculations/servoSizing';
import { calculateConveyor } from '@/lib/calculations/conveyorHeatExchanger';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

export function ServoSizingPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [kind, setKind] = useState<'screw' | 'belt'>('screw');
    const [mass, setMass] = useState(50);
    const [force, setForce] = useState(100);
    const [lead, setLead] = useState(10);
    const [sd, setSd] = useState(20);
    const [sl, setSl] = useState(800);
    const [pd, setPd] = useState(60);
    const [pj, setPj] = useState(0.0002);
    const [eta, setEta] = useState(0.9);
    const [ratio, setRatio] = useState(1);
    const [jm, setJm] = useState(0.00012);
    const [dist, setDist] = useState(300);
    const [time, setTime] = useState(0.6);
    const [acc, setAcc] = useState(0.25);
    const [dwell, setDwell] = useState(0.4);
    const [maxRatio, setMaxRatio] = useState(10);

    const solved = useMemo(() => {
        const transmission: ServoTransmission =
            kind === 'screw'
                ? { kind, lead_mm: lead, screwDiameter_mm: sd, screwLength_mm: sl, efficiency: eta }
                : { kind, pulleyDiameter_mm: pd, pulleyInertia_kgm2: pj, efficiency: eta };
        return safeSolve(() =>
            calculateServoSizing({ loadMass_kg: mass, externalForce_n: force, transmission, gearRatio: ratio, motorInertia_kgm2: jm, moveDistance_mm: dist, moveTime_s: time, accelFraction: acc, dwellTime_s: dwell, maxInertiaRatio: maxRatio }),
        );
    }, [kind, mass, force, lead, sd, sl, pd, pj, eta, ratio, jm, dist, time, acc, dwell, maxRatio]);

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <SelectInput
                    label={tr('Transmission', 'İletim')}
                    value={kind}
                    options={[
                        { value: 'screw', label: tr('Ball screw', 'Bilyalı vida') },
                        { value: 'belt', label: tr('Belt / pulley', 'Kayış / kasnak') },
                    ]}
                    onChange={setKind}
                />
                <NumberInput label={tr('Moving mass', 'Hareketli kütle')} unit="kg" value={mass} onChange={setMass} />
                <NumberInput label={tr('External force (friction + process)', 'Dış kuvvet (sürtünme + işlem)')} unit="N" value={force} onChange={setForce} />
                {kind === 'screw' && <NumberInput label={tr('Screw lead', 'Vida hatvesi')} unit="mm" value={lead} onChange={setLead} />}
                {kind === 'screw' && <NumberInput label={tr('Screw diameter', 'Vida çapı')} unit="mm" value={sd} onChange={setSd} />}
                {kind === 'screw' && <NumberInput label={tr('Screw length', 'Vida boyu')} unit="mm" value={sl} onChange={setSl} />}
                {kind === 'belt' && <NumberInput label={tr('Pulley diameter', 'Kasnak çapı')} unit="mm" value={pd} onChange={setPd} />}
                {kind === 'belt' && <NumberInput label={tr('Pulley inertia (each)', 'Kasnak ataleti (her biri)')} unit="kg·m²" value={pj} onChange={setPj} />}
                <NumberInput label={tr('Transmission efficiency', 'İletim verimi')} value={eta} onChange={setEta} />
                <NumberInput label={tr('Gear ratio (motor : drive)', 'Dişli oranı (motor : tahrik)')} value={ratio} onChange={setRatio} />
                <NumberInput label={tr('Motor rotor inertia', 'Motor rotor ataleti')} unit="kg·m²" value={jm} onChange={setJm} />
                <NumberInput label={tr('Move distance', 'Hareket mesafesi')} unit="mm" value={dist} onChange={setDist} />
                <NumberInput label={tr('Move time', 'Hareket süresi')} unit="s" value={time} onChange={setTime} />
                <NumberInput label={tr('Acceleration share of move time', 'Hızlanma payı (hareket süresine oran)')} value={acc} onChange={setAcc} />
                <NumberInput label={tr('Dwell time', 'Bekleme süresi')} unit="s" value={dwell} onChange={setDwell} />
                <NumberInput label={tr('Allowed inertia ratio', 'İzin verilen atalet oranı')} value={maxRatio} onChange={setMaxRatio} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Peak linear speed', 'Tepe doğrusal hız'), value: fmtNum(solved.value.result.peakLinearSpeed_mm_s, 0), unit: 'mm/s' },
                        { label: tr('Acceleration', 'İvme'), value: fmtNum(solved.value.result.acceleration_m_s2, 2), unit: 'm/s²' },
                        { label: tr('Motor speed', 'Motor devri'), value: fmtNum(solved.value.result.motorSpeed_rpm, 0), unit: 'rpm' },
                        { label: tr('Load inertia at motor', 'Motora indirgenmiş yük ataleti'), value: solved.value.result.loadInertiaAtMotor_kgm2.toExponential(3), unit: 'kg·m²' },
                        {
                            label: tr('Inertia ratio load / motor', 'Atalet oranı yük / motor'),
                            value: fmtNum(solved.value.result.inertiaRatio, 2),
                            tone: solved.value.result.inertiaRatioOk ? 'ok' : 'bad',
                        },
                        { label: tr('Load torque', 'Yük torku'), value: fmtNum(solved.value.result.loadTorque_nm, 3), unit: 'N·m' },
                        { label: tr('Peak torque', 'Tepe tork'), value: fmtNum(solved.value.result.peakTorque_nm, 3), unit: 'N·m' },
                        { label: tr('RMS torque', 'RMS tork'), value: fmtNum(solved.value.result.rmsTorque_nm, 3), unit: 'N·m' },
                        { label: tr('Peak power', 'Tepe güç'), value: fmtNum(solved.value.result.peakPower_kw, 3), unit: 'kW' },
                    ]}
                />
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}

export function ConveyorPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [L, setL] = useState(100);
    const [H, setH] = useState(5);
    const [v, setV] = useState(1.5);
    const [cap, setCap] = useState(200);
    const [mb, setMb] = useState(12);
    const [mr, setMr] = useState(18);
    const [f, setF] = useState(0.02);
    const [C, setC] = useState(1.78);
    const [fs, setFs] = useState(0);
    const [D, setD] = useState(500);
    const [wrap, setWrap] = useState(180);
    const [mu, setMu] = useState(0.3);
    const [eta, setEta] = useState(0.9);

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateConveyor({ length_m: L, lift_m: H, beltSpeed_m_s: v, capacity_t_h: cap, beltMass_kg_m: mb, idlerMass_kg_m: mr, frictionFactor: f, coefficientC: C, specialResistances_n: fs, drumDiameter_mm: D, wrapAngle_deg: wrap, frictionCoefficient: mu, driveEfficiency: eta }),
            ),
        [L, H, v, cap, mb, mr, f, C, fs, D, wrap, mu, eta],
    );

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <NumberInput label={tr('Conveyor length', 'Konveyör boyu')} unit="m" value={L} onChange={setL} />
                <NumberInput label={tr('Lift height', 'Kaldırma yüksekliği')} unit="m" value={H} onChange={setH} />
                <NumberInput label={tr('Belt speed', 'Bant hızı')} unit="m/s" value={v} onChange={setV} />
                <NumberInput label={tr('Capacity', 'Kapasite')} unit="t/h" value={cap} onChange={setCap} />
                <NumberInput label={tr('Belt mass per metre', 'Bant metre ağırlığı')} unit="kg/m" value={mb} onChange={setMb} />
                <NumberInput label={tr('Idler rotating mass per metre', 'Rulo dönen kütlesi (metre başına)')} unit="kg/m" value={mr} onChange={setMr} />
                <NumberInput label={tr('Friction factor f', 'Sürtünme faktörü f')} value={f} onChange={setF} />
                <NumberInput label={tr('Coefficient C (from length table)', 'C katsayısı (boy tablosundan)')} value={C} onChange={setC} />
                <NumberInput label={tr('Special resistances', 'Özel dirençler')} unit="N" value={fs} onChange={setFs} />
                <NumberInput label={tr('Drive drum diameter', 'Tahrik tamburu çapı')} unit="mm" value={D} onChange={setD} />
                <NumberInput label={tr('Wrap angle', 'Sarım açısı')} unit="°" value={wrap} onChange={setWrap} />
                <NumberInput label={tr('Drum friction coefficient μ', 'Tambur sürtünme katsayısı μ')} value={mu} onChange={setMu} />
                <NumberInput label={tr('Drive efficiency', 'Tahrik verimi')} value={eta} onChange={setEta} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Load per metre', 'Metre başına yük'), value: fmtNum(solved.value.result.loadPerMetre_kg_m, 1), unit: 'kg/m' },
                        { label: tr('Main + secondary resistance', 'Ana + ikincil direnç'), value: fmtNum(solved.value.result.mainResistance_n, 0), unit: 'N' },
                        { label: tr('Lift resistance', 'Kaldırma direnci'), value: fmtNum(solved.value.result.liftResistance_n, 0), unit: 'N' },
                        { label: tr('Effective pull F_U', 'Efektif çekme F_U'), value: fmtNum(solved.value.result.effectivePull_n, 0), unit: 'N' },
                        { label: tr('Power at drum', 'Tambur gücü'), value: fmtNum(solved.value.result.drumPower_kw, 2), unit: 'kW' },
                        { label: tr('Motor power', 'Motor gücü'), value: fmtNum(solved.value.result.motorPower_kw, 2), unit: 'kW' },
                        { label: tr('Drum speed', 'Tambur devri'), value: fmtNum(solved.value.result.drumSpeed_rpm, 1), unit: 'rpm' },
                        { label: tr('Drum torque', 'Tambur torku'), value: fmtNum(solved.value.result.drumTorque_nm, 0), unit: 'N·m' },
                        { label: tr('Tight side tension T1', 'Gergin taraf kuvveti T1'), value: fmtNum(solved.value.result.tightSideTension_n, 0), unit: 'N' },
                        { label: tr('Minimum slack side tension T2', 'En az gevşek taraf kuvveti T2'), value: fmtNum(solved.value.result.slackSideTension_n, 0), unit: 'N' },
                    ]}
                >
                    <p className="mt-3 text-[11px] text-[var(--muted)]">{tr('Simplified ISO 5048 / DIN 22101 method: take f and C from the standard tables (C ≈ 1.78 for 100 m is a commonly quoted table value, from memory).', 'Basitleştirilmiş ISO 5048 / DIN 22101 yöntemi: f ve C değerlerini standart tablolarından alın (100 m için C ≈ 1,78 sık verilen tablo değeridir, bellekten).')}</p>
                </ResultsCard>
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
