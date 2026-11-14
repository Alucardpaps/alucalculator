'use client';

/**
 * Hydraulic power unit and pneumatic air / valve sections of the Cylinders tool.
 * Math: @/lib/calculations/fluidPowerSizing.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateAirConsumption, calculateHydraulicUnit, calculatePneumaticValve, liquidKv } from '@/lib/calculations/fluidPowerSizing';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

export function HydraulicUnitPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [bore, setBore] = useState(80);
    const [rod, setRod] = useState(45);
    const [vExt, setVExt] = useState(100);
    const [vRet, setVRet] = useState(150);
    const [load, setLoad] = useState(60000);
    const [losses, setLosses] = useState(10);
    const [etaV, setEtaV] = useState(0.92);
    const [etaT, setEtaT] = useState(0.85);
    const [etaM, setEtaM] = useState(0.9);
    const [n, setN] = useState(1450);
    const [tank, setTank] = useState(3);
    const [dS, setDS] = useState(40);
    const [dP, setDP] = useState(16);
    const [dR, setDR] = useState(25);

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateHydraulicUnit({
                    bore_mm: bore,
                    rod_mm: rod,
                    extendSpeed_mm_s: vExt,
                    retractSpeed_mm_s: vRet,
                    extendLoad_n: load,
                    pressureLosses_bar: losses,
                    pumpVolumetricEfficiency: etaV,
                    pumpOverallEfficiency: etaT,
                    motorEfficiency: etaM,
                    motorSpeed_rpm: n,
                    tankFactor: tank,
                    lineId_mm: { suction: dS, pressure: dP, return: dR },
                }),
            ),
        [bore, rod, vExt, vRet, load, losses, etaV, etaT, etaM, n, tank, dS, dP, dR],
    );
    const line = (l: 'suction' | 'pressure' | 'return', label: string) =>
        solved.ok ? { label, value: fmtNum(solved.value.result.lines[l].velocity_m_s, 2), unit: 'm/s', tone: (solved.value.result.lines[l].ok ? 'ok' : 'bad') as 'ok' | 'bad' } : { label, value: '—' };

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <NumberInput label={tr('Bore', 'Piston çapı')} unit="mm" value={bore} onChange={setBore} />
                <NumberInput label={tr('Rod diameter', 'Mil çapı')} unit="mm" value={rod} onChange={setRod} />
                <NumberInput label={tr('Extend speed', 'Açılma hızı')} unit="mm/s" value={vExt} onChange={setVExt} />
                <NumberInput label={tr('Retract speed', 'Kapanma hızı')} unit="mm/s" value={vRet} onChange={setVRet} />
                <NumberInput label={tr('Load (extend)', 'Yük (açılma)')} unit="N" value={load} onChange={setLoad} />
                <NumberInput label={tr('Line and valve losses', 'Hat ve valf kayıpları')} unit="bar" value={losses} onChange={setLosses} />
                <NumberInput label={tr('Pump volumetric efficiency', 'Pompa hacimsel verimi')} value={etaV} onChange={setEtaV} />
                <NumberInput label={tr('Pump overall efficiency', 'Pompa toplam verimi')} value={etaT} onChange={setEtaT} />
                <NumberInput label={tr('Motor efficiency', 'Motor verimi')} value={etaM} onChange={setEtaM} />
                <NumberInput label={tr('Motor speed', 'Motor devri')} unit="rpm" value={n} onChange={setN} />
                <NumberInput label={tr('Tank factor (× pump flow per min)', 'Tank katsayısı (× dakikalık pompa debisi)')} value={tank} onChange={setTank} />
                <NumberInput label={tr('Suction line ID', 'Emme hattı iç çapı')} unit="mm" value={dS} onChange={setDS} />
                <NumberInput label={tr('Pressure line ID', 'Basınç hattı iç çapı')} unit="mm" value={dP} onChange={setDP} />
                <NumberInput label={tr('Return line ID', 'Dönüş hattı iç çapı')} unit="mm" value={dR} onChange={setDR} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Extend flow', 'Açılma debisi'), value: fmtNum(solved.value.result.extendFlow_lpm, 1), unit: 'L/min' },
                        { label: tr('Retract flow', 'Kapanma debisi'), value: fmtNum(solved.value.result.retractFlow_lpm, 1), unit: 'L/min' },
                        { label: tr('Pump flow', 'Pompa debisi'), value: fmtNum(solved.value.result.pumpFlow_lpm, 1), unit: 'L/min' },
                        { label: tr('System pressure', 'Sistem basıncı'), value: fmtNum(solved.value.result.systemPressure_bar, 1), unit: 'bar' },
                        { label: tr('Hydraulic power', 'Hidrolik güç'), value: fmtNum(solved.value.result.hydraulicPower_kw, 2), unit: 'kW' },
                        { label: tr('Pump shaft power', 'Pompa mil gücü'), value: fmtNum(solved.value.result.pumpShaftPower_kw, 2), unit: 'kW' },
                        { label: tr('Motor input power', 'Motor giriş gücü'), value: fmtNum(solved.value.result.motorInputPower_kw, 2), unit: 'kW' },
                        { label: tr('Pump displacement', 'Pompa hacmi'), value: fmtNum(solved.value.result.pumpDisplacement_cm3_rev, 1), unit: 'cm³/rev' },
                        { label: tr('Tank volume (rule of thumb)', 'Tank hacmi (pratik kural)'), value: fmtNum(solved.value.result.tankVolume_l, 0), unit: 'L' },
                        line('suction', tr('Suction line velocity', 'Emme hattı hızı')),
                        line('pressure', tr('Pressure line velocity', 'Basınç hattı hızı')),
                        line('return', tr('Return line velocity', 'Dönüş hattı hızı')),
                    ]}
                />
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}

export function PneumaticPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [bore, setBore] = useState(50);
    const [rod, setRod] = useState(20);
    const [stroke, setStroke] = useState(200);
    const [p, setP] = useState(6);
    const [cycles, setCycles] = useState(20);
    const [action, setAction] = useState<'double' | 'single'>('double');
    const [p2, setP2] = useState(5);
    const [b, setB] = useState(0.3);
    const [qLiq, setQLiq] = useState(2);
    const [dpLiq, setDpLiq] = useState(1);
    const [sg, setSg] = useState(0.87);

    const air = useMemo(() => safeSolve(() => calculateAirConsumption({ bore_mm: bore, rod_mm: rod, stroke_mm: stroke, pressure_bar: p, cyclesPerMin: cycles, action })), [bore, rod, stroke, p, cycles, action]);
    // Valve sized for the peak flow of one extend stroke taking half a second (shown in the note).
    const valveFlow = air.ok ? Math.max(air.value.result.freeAirFlow_nl_min, 1e-6) : 0;
    const valve = useMemo(() => safeSolve(() => calculatePneumaticValve({ flow_nl_min: valveFlow, upstream_bar: p, downstream_bar: p2, criticalRatio_b: b })), [valveFlow, p, p2, b]);
    const liq = useMemo(() => safeSolve(() => liquidKv(qLiq, dpLiq, sg)), [qLiq, dpLiq, sg]);

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-4 lg:flex-row">
                <InputsCard title={tr('Air consumption', 'Hava tüketimi')}>
                    <SelectInput
                        label={tr('Cylinder type', 'Silindir tipi')}
                        value={action}
                        options={[
                            { value: 'double', label: tr('Double-acting', 'Çift etkili') },
                            { value: 'single', label: tr('Single-acting (spring return)', 'Tek etkili (yay geri dönüşlü)') },
                        ]}
                        onChange={setAction}
                    />
                    <NumberInput label={tr('Bore', 'Piston çapı')} unit="mm" value={bore} onChange={setBore} />
                    <NumberInput label={tr('Rod diameter', 'Mil çapı')} unit="mm" value={rod} onChange={setRod} />
                    <NumberInput label={tr('Stroke', 'Strok')} unit="mm" value={stroke} onChange={setStroke} />
                    <NumberInput label={tr('Supply pressure (gauge)', 'Besleme basıncı (gösterge)')} unit="bar" value={p} onChange={setP} />
                    <NumberInput label={tr('Cycles per minute', 'Dakikadaki çevrim')} value={cycles} onChange={setCycles} />
                </InputsCard>
                {air.ok ? (
                    <ResultsCard
                        language={language}
                        title={tr('Results', 'Sonuçlar')}
                        metadata={air.value.metadata}
                        rows={[
                            { label: tr('Compression ratio', 'Sıkıştırma oranı'), value: fmtNum(air.value.result.compressionRatio, 2) },
                            { label: tr('Free air per cycle', 'Çevrim başına serbest hava'), value: fmtNum(air.value.result.freeAirPerCycle_l, 3), unit: 'NL' },
                            { label: tr('Air consumption', 'Hava tüketimi'), value: fmtNum(air.value.result.freeAirFlow_nl_min, 1), unit: 'NL/min' },
                            { label: tr('Extend force (theoretical)', 'Açılma kuvveti (teorik)'), value: fmtNum(air.value.result.extendForceTheoretical_n, 0), unit: 'N' },
                            { label: tr('Retract force (theoretical)', 'Kapanma kuvveti (teorik)'), value: fmtNum(air.value.result.retractForceTheoretical_n, 0), unit: 'N' },
                        ]}
                    />
                ) : (
                    <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={air.error} />
                )}
            </div>
            <div className="flex flex-col gap-4 lg:flex-row">
                <InputsCard title={tr('Pneumatic valve (ISO 6358)', 'Pnömatik valf (ISO 6358)')}>
                    <NumberInput label={tr('Pressure after valve (gauge)', 'Valf sonrası basınç (gösterge)')} unit="bar" value={p2} onChange={setP2} />
                    <NumberInput label={tr('Critical pressure ratio b', 'Kritik basınç oranı b')} value={b} onChange={setB} />
                </InputsCard>
                {valve.ok ? (
                    <ResultsCard
                        language={language}
                        title={tr('Results', 'Sonuçlar')}
                        metadata={valve.value.metadata}
                        rows={[
                            { label: tr('Design flow (average consumption)', 'Tasarım debisi (ortalama tüketim)'), value: fmtNum(valveFlow, 1), unit: 'NL/min' },
                            { label: tr('Pressure ratio p2/p1', 'Basınç oranı p2/p1'), value: fmtNum(valve.value.result.pressureRatio, 3) },
                            { label: tr('Flow regime', 'Akış rejimi'), value: valve.value.result.choked ? tr('Choked (sonic)', 'Tıkanmış (sonik)') : tr('Subsonic', 'Ses altı') },
                            { label: tr('Required sonic conductance C', 'Gerekli sonik iletkenlik C'), value: fmtNum(valve.value.result.sonicConductance, 3), unit: 'dm³/(s·bar)' },
                            { label: tr('Approximate Cv', 'Yaklaşık Cv'), value: fmtNum(valve.value.result.approxCv, 2) },
                        ]}
                    >
                        <p className="mt-3 text-[11px] text-[var(--muted)]">{tr('Average consumption understates the stroke peak; for a required stroke time size with the stroke volume divided by that time.', 'Ortalama tüketim strok anındaki tepe debiyi düşük gösterir; belirli bir strok süresi için strok hacmini bu süreye bölerek boyutlandırın.')}</p>
                    </ResultsCard>
                ) : (
                    <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={valve.error} />
                )}
            </div>
            <div className="flex flex-col gap-4 lg:flex-row">
                <InputsCard title={tr('Liquid valve Kv / Cv', 'Sıvı valfi Kv / Cv')}>
                    <NumberInput label={tr('Flow', 'Debi')} unit="m³/h" value={qLiq} onChange={setQLiq} />
                    <NumberInput label={tr('Pressure drop', 'Basınç düşümü')} unit="bar" value={dpLiq} onChange={setDpLiq} />
                    <NumberInput label={tr('Specific gravity', 'Özgül ağırlık')} value={sg} onChange={setSg} />
                </InputsCard>
                {liq.ok ? (
                    <ResultsCard
                        language={language}
                        title={tr('Results', 'Sonuçlar')}
                        metadata={liq.value.metadata}
                        rows={[
                            { label: 'Kv', value: fmtNum(liq.value.kv, 3), unit: 'm³/h' },
                            { label: 'Cv', value: fmtNum(liq.value.cv, 3), unit: 'US gpm' },
                        ]}
                    />
                ) : (
                    <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={liq.error} />
                )}
            </div>
        </div>
    );
}
