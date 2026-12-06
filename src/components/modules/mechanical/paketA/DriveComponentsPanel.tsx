'use client';

/**
 * Coupling sizing, disc clutch / brake capacity and stopping — the "Drive components"
 * section of the Motor selection tool. Math: @/lib/calculations/driveComponents.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import {
    calculateCoupling,
    calculateDiscClutch,
    calculateStopping,
    OPTIMAL_DIAMETER_RATIO,
    type ClutchModel,
} from '@/lib/calculations/driveComponents';
import { InputsCard, NumberInput, ResultsCard, Segmented, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

type DriveTab = 'coupling' | 'clutch' | 'stopping';

export function DriveComponentsPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const yes = tr('Yes', 'Evet');
    const no = tr('No', 'Hayır');
    const [tab, setTab] = useState<DriveTab>('coupling');

    const [power, setPower] = useState(15);
    const [speed, setSpeed] = useState(1460);
    const [serviceFactor, setServiceFactor] = useState(1.5);
    const [catalogTorque, setCatalogTorque] = useState(160);

    const [model, setModel] = useState<ClutchModel>('uniform-wear');
    const [outer, setOuter] = useState(200);
    const [inner, setInner] = useState(120);
    const [pa, setPa] = useState(1);
    const [friction, setFriction] = useState(0.3);
    const [surfaces, setSurfaces] = useState(2);
    const [required, setRequired] = useState(500);

    const [inertia, setInertia] = useState(2);
    const [stopSpeed, setStopSpeed] = useState(1500);
    const [brakeTorque, setBrakeTorque] = useState(100);
    const [loadTorque, setLoadTorque] = useState(0);
    const [mass, setMass] = useState(5);
    const [cp, setCp] = useState(460);

    const coupling = useMemo(() => safeSolve(() => calculateCoupling({ power_kw: power, speed_rpm: speed, serviceFactor, catalogTorque_nm: catalogTorque })), [power, speed, serviceFactor, catalogTorque]);
    const clutch = useMemo(
        () => safeSolve(() => calculateDiscClutch({ model, outerDiameter_mm: outer, innerDiameter_mm: inner, maxPressure_mpa: pa, friction, frictionSurfaces: surfaces, requiredTorque_nm: required })),
        [model, outer, inner, pa, friction, surfaces, required],
    );
    const stopping = useMemo(
        () => safeSolve(() => calculateStopping({ inertia_kgm2: inertia, initialSpeed_rpm: stopSpeed, brakeTorque_nm: brakeTorque, loadTorque_nm: loadTorque, heatMass_kg: mass, specificHeat_j_kgK: cp })),
        [inertia, stopSpeed, brakeTorque, loadTorque, mass, cp],
    );

    const results = tr('Results', 'Sonuçlar');

    return (
        <div className="flex flex-col gap-4">
            <Segmented
                label={tr('Drive components', 'Tahrik elemanları')}
                value={tab}
                onChange={setTab}
                options={[
                    { value: 'coupling', label: tr('Coupling', 'Kaplin') },
                    { value: 'clutch', label: tr('Disc clutch / brake', 'Disk kavrama / fren') },
                    { value: 'stopping', label: tr('Stopping', 'Durdurma') },
                ]}
            />
            {tab === 'coupling' && (
                <div className="flex flex-col gap-4 lg:flex-row">
                    <InputsCard title={tr('Inputs', 'Girdiler')}>
                        <NumberInput label={tr('Power', 'Güç')} unit="kW" value={power} onChange={setPower} />
                        <NumberInput label={tr('Speed', 'Devir')} unit="rpm" value={speed} onChange={setSpeed} />
                        <NumberInput label={tr('Service factor', 'Servis faktörü')} unit="K" value={serviceFactor} onChange={setServiceFactor} />
                        <NumberInput label={tr('Catalogue torque of candidate', 'Aday kaplinin katalog torku')} unit="N·m" value={catalogTorque} onChange={setCatalogTorque} />
                    </InputsCard>
                    {coupling.ok ? (
                        <ResultsCard
                            language={language}
                            title={results}
                            metadata={coupling.value.metadata}
                            rows={[
                                { label: tr('Nominal torque', 'Nominal tork'), value: fmtNum(coupling.value.result.nominalTorque_nm, 1), unit: 'N·m' },
                                { label: tr('Required catalogue torque', 'Gereken katalog torku'), value: fmtNum(coupling.value.result.requiredTorque_nm, 1), unit: 'N·m' },
                                { label: tr('Reserve (catalogue / required)', 'Rezerv (katalog / gereken)'), value: fmtNum(coupling.value.result.utilisationReserve, 2), tone: coupling.value.result.adequate === false ? 'bad' : coupling.value.result.adequate ? 'ok' : undefined },
                                { label: tr('Candidate adequate', 'Aday yeterli'), value: coupling.value.result.adequate === null ? '—' : coupling.value.result.adequate ? yes : no },
                            ]}
                        >
                            <p className="mt-2 text-[11px] text-[var(--alu-dim)]">{tr('Take the service factor from the coupling maker’s table for your driver and driven machine.', 'Servis faktörünü, tahrik eden ve edilen makineye göre kaplin üreticisinin tablosundan alın.')}</p>
                        </ResultsCard>
                    ) : (
                        <ResultsCard language={language} title={results} error={coupling.error} />
                    )}
                </div>
            )}
            {tab === 'clutch' && (
                <div className="flex flex-col gap-4 lg:flex-row">
                    <InputsCard title={tr('Inputs', 'Girdiler')}>
                        <div className="col-span-2">
                            <SelectInput
                                label={tr('Pressure model', 'Basınç modeli')}
                                value={model}
                                onChange={setModel}
                                options={[
                                    { value: 'uniform-wear', label: tr('Uniform wear (worn-in, conservative)', 'Düzgün aşınma (alışmış, emniyetli)') },
                                    { value: 'uniform-pressure', label: tr('Uniform pressure (new faces)', 'Düzgün basınç (yeni yüzeyler)') },
                                ]}
                            />
                        </div>
                        <NumberInput label={tr('Outer diameter', 'Dış çap')} unit="mm" value={outer} onChange={setOuter} />
                        <NumberInput label={tr('Inner diameter', 'İç çap')} unit="mm" value={inner} onChange={setInner} />
                        <NumberInput label={tr('Max. lining pressure', 'En büyük balata basıncı')} unit="MPa" value={pa} onChange={setPa} />
                        <NumberInput label={tr('Friction coefficient', 'Sürtünme katsayısı')} unit="μ" value={friction} onChange={setFriction} />
                        <NumberInput label={tr('Friction surfaces', 'Sürtünme yüzeyi sayısı')} step={1} value={surfaces} onChange={setSurfaces} />
                        <NumberInput label={tr('Required torque', 'Gereken tork')} unit="N·m" value={required} onChange={setRequired} />
                    </InputsCard>
                    {clutch.ok ? (
                        <ResultsCard
                            language={language}
                            title={results}
                            metadata={clutch.value.metadata}
                            rows={[
                                { label: tr('Actuating force', 'Baskı kuvveti'), value: fmtNum(clutch.value.result.actuatingForce_n, 0), unit: 'N' },
                                { label: tr('Torque capacity', 'Tork kapasitesi'), value: fmtNum(clutch.value.result.torqueCapacity_nm, 1), unit: 'N·m' },
                                { label: tr('Safety factor', 'Emniyet katsayısı'), value: fmtNum(clutch.value.result.safetyFactor, 2), tone: clutch.value.result.safetyFactor !== null && clutch.value.result.safetyFactor < 1 ? 'bad' : 'ok' },
                                { label: tr('Diameter ratio d / D (optimum 0.577)', 'Çap oranı d / D (optimum 0,577)'), value: fmtNum(clutch.value.result.diameterRatio, 3) },
                            ]}
                        >
                            <p className="mt-2 text-[11px] text-[var(--alu-dim)]">
                                {tr('Inner diameter for maximum uniform-wear torque', 'Düzgün aşınmada en büyük tork için iç çap')}: {fmtNum(outer * OPTIMAL_DIAMETER_RATIO, 1)} mm
                            </p>
                        </ResultsCard>
                    ) : (
                        <ResultsCard language={language} title={results} error={clutch.error} />
                    )}
                </div>
            )}
            {tab === 'stopping' && (
                <div className="flex flex-col gap-4 lg:flex-row">
                    <InputsCard title={tr('Inputs', 'Girdiler')}>
                        <NumberInput label={tr('Inertia at brake shaft', 'Fren milindeki atalet')} unit="kg·m²" value={inertia} onChange={setInertia} />
                        <NumberInput label={tr('Initial speed', 'Başlangıç devri')} unit="rpm" value={stopSpeed} onChange={setStopSpeed} />
                        <NumberInput label={tr('Brake torque', 'Fren torku')} unit="N·m" value={brakeTorque} onChange={setBrakeTorque} />
                        <NumberInput label={tr('Load torque (+ helps, − drives)', 'Yük torku (+ yardım eder, − sürer)')} unit="N·m" value={loadTorque} onChange={setLoadTorque} />
                        <NumberInput label={tr('Heat-absorbing mass', 'Isıyı yutan kütle')} unit="kg" value={mass} onChange={setMass} />
                        <NumberInput label={tr('Specific heat', 'Özgül ısı')} unit="J/(kg·K)" value={cp} onChange={setCp} />
                    </InputsCard>
                    {stopping.ok ? (
                        <ResultsCard
                            language={language}
                            title={results}
                            metadata={stopping.value.metadata}
                            rows={[
                                { label: tr('Kinetic energy', 'Kinetik enerji'), value: fmtNum(stopping.value.result.kineticEnergy_j / 1000, 2), unit: 'kJ' },
                                { label: tr('Stopping time', 'Durma süresi'), value: fmtNum(stopping.value.result.stoppingTime_s, 2), unit: 's' },
                                { label: tr('Stopping angle', 'Durma açısı'), value: fmtNum(stopping.value.result.stoppingAngle_rev, 1), unit: 'rev' },
                                { label: tr('Heat into brake', 'Frene giren ısı'), value: fmtNum(stopping.value.result.brakeHeat_j / 1000, 2), unit: 'kJ' },
                                { label: tr('Temperature rise per stop', 'Durma başına sıcaklık artışı'), value: fmtNum(stopping.value.result.temperatureRise_k, 1), unit: 'K' },
                            ]}
                        />
                    ) : (
                        <ResultsCard language={language} title={results} error={stopping.error} />
                    )}
                </div>
            )}
        </div>
    );
}
