'use client';

/**
 * Hydraulic power unit and pneumatic cylinder (ISO 15552 / ISO 6432: force, selection, buckling,
 * impact energy, air, valve) sections of the Cylinders tool.
 * Math: @/lib/calculations/fluidPowerSizing.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateHydraulicUnit, calculatePneumaticCylinder, liquidKv, type BucklingMounting, type PneumaticCheck } from '@/lib/calculations/fluidPowerSizing';
import { PNEUMATIC_SERIES, type PneumaticSeries } from '@/data/mechanical/pneumaticCylinderSeries';
import { MaxStrokeChart, PneumaticCylinderSketch } from './PneumaticCylinderViz';
import { PneumaticCircuitPanels } from './PneumaticCircuitPanels';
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
    const [series, setSeries] = useState<PneumaticSeries>('iso15552');
    const [bore, setBore] = useState('50');
    const [stroke, setStroke] = useState(200);
    const [p, setP] = useState(6);
    const [load, setLoad] = useState(400);
    const [direction, setDirection] = useState<'extend' | 'retract'>('extend');
    const [eta, setEta] = useState(0.9);
    const [lr, setLr] = useState(0.5);
    const [mounting, setMounting] = useState<BucklingMounting>('pinned-pinned');
    const [safety, setSafety] = useState(3.5);
    const [mass, setMass] = useState(5);
    const [vEnd, setVEnd] = useState(300);
    const [cycles, setCycles] = useState(20);
    const [tStroke, setTStroke] = useState(1);
    const [dp, setDp] = useState(1);
    const [b, setB] = useState(0.3);
    const [qLiq, setQLiq] = useState(2);
    const [dpLiq, setDpLiq] = useState(1);
    const [sg, setSg] = useState(0.87);

    const sizes = PNEUMATIC_SERIES[series].sizes;
    const pickSeries = (s: PneumaticSeries) => {
        setSeries(s);
        const list = PNEUMATIC_SERIES[s].sizes;
        if (!list.some((x) => String(x.bore_mm) === bore)) setBore(String(list[Math.min(2, list.length - 1)].bore_mm));
    };

    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculatePneumaticCylinder({
                    series, bore_mm: Number(bore), stroke_mm: stroke, pressure_bar: p, load_n: load, loadDirection: direction,
                    efficiency: eta, maxLoadRatio: lr, mounting, bucklingSafety: safety, movingMass_kg: mass,
                    endSpeed_mm_s: vEnd, cyclesPerMin: cycles, strokeTime_s: tStroke, valveDrop_bar: dp, criticalRatio_b: b,
                }),
            ),
        [series, bore, stroke, p, load, direction, eta, lr, mounting, safety, mass, vEnd, cycles, tStroke, dp, b],
    );
    const liq = useMemo(() => safeSolve(() => liquidKv(qLiq, dpLiq, sg)), [qLiq, dpLiq, sg]);

    const checkLabel: Record<PneumaticCheck['id'], string> = {
        force: tr('Load ratio F / F_eff', 'Yük oranı F / F_ef'),
        buckling: tr('Rod buckling (full extend force)', 'Mil burkulması (tam itme kuvveti)'),
        energy: tr('End-position impact energy', 'Uç konum çarpma enerjisi'),
        pressure: tr('Operating pressure', 'Çalışma basıncı'),
    };
    const fmtCheck = (c: PneumaticCheck) =>
        c.id === 'force' ? `${fmtNum(c.value, 2)} ≤ ${fmtNum(c.limit, 2)}`
            : c.id === 'buckling' ? `${fmtNum(c.value, 0)} ≤ ${fmtNum(c.limit, 0)} N`
                : c.id === 'energy' ? `${fmtNum(c.value, 2)} ≤ ${Number.isFinite(c.limit) ? fmtNum(c.limit, 2) : '—'} J`
                    : `${fmtNum(c.value, 1)} ≤ ${fmtNum(c.limit, 0)} bar`;

    return (
        <div className="flex flex-col gap-4">
            <div className="flex flex-col gap-4 lg:flex-row">
                <InputsCard title={tr('Pneumatic cylinder', 'Pnömatik silindir')}>
                    <div className="col-span-2">
                        <SelectInput
                            label={tr('Standard series', 'Standart seri')}
                            value={series}
                            options={(Object.keys(PNEUMATIC_SERIES) as PneumaticSeries[]).map((k) => ({ value: k, label: PNEUMATIC_SERIES[k].label }))}
                            onChange={pickSeries}
                        />
                    </div>
                    <SelectInput
                        label={tr('Bore / rod', 'Piston / mil çapı')}
                        value={bore}
                        options={sizes.map((s) => ({ value: String(s.bore_mm), label: `Ø${s.bore_mm} / Ø${s.rod_mm}` }))}
                        onChange={setBore}
                    />
                    <NumberInput label={tr('Stroke', 'Strok')} unit="mm" value={stroke} onChange={setStroke} />
                    <NumberInput label={tr('Supply pressure (gauge)', 'Besleme basıncı (gösterge)')} unit="bar" value={p} onChange={setP} />
                    <NumberInput label={tr('Required force', 'Gereken kuvvet')} unit="N" value={load} onChange={setLoad} />
                    <SelectInput
                        label={tr('Load acts on', 'Yükün etkidiği strok')}
                        value={direction}
                        options={[
                            { value: 'extend', label: tr('Extend (push)', 'Açılma (itme)') },
                            { value: 'retract', label: tr('Retract (pull)', 'Kapanma (çekme)') },
                        ]}
                        onChange={setDirection}
                    />
                    <SelectInput
                        label={tr('Mounting (Euler case)', 'Bağlantı (Euler durumu)')}
                        value={mounting}
                        options={[
                            { value: 'fixed-free', label: tr('Fixed body, free rod end (K = 2)', 'Sabit gövde, serbest mil ucu (K = 2)') },
                            { value: 'pinned-pinned', label: tr('Pinned – pinned (K = 1)', 'Mafsallı – mafsallı (K = 1)') },
                            { value: 'fixed-pinned', label: tr('Fixed – guided pin (K = 0.7)', 'Sabit – kılavuzlu mafsal (K = 0,7)') },
                            { value: 'fixed-fixed', label: tr('Fixed – fixed guided (K = 0.5)', 'Sabit – sabit kılavuzlu (K = 0,5)') },
                        ]}
                        onChange={setMounting}
                    />
                    <NumberInput label={tr('Moving mass', 'Hareketli kütle')} unit="kg" value={mass} onChange={setMass} />
                    <NumberInput label={tr('Speed at end position', 'Uç konumdaki hız')} unit="mm/s" value={vEnd} onChange={setVEnd} />
                    <NumberInput label={tr('Cycles per minute', 'Dakikadaki çevrim')} value={cycles} onChange={setCycles} />
                    <details className="col-span-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] px-2.5 py-1.5">
                        <summary className="cursor-pointer text-[11px] font-semibold text-[var(--alu-dim)]">{tr('Advanced: friction, safety, valve', 'Gelişmiş: sürtünme, emniyet, valf')}</summary>
                        <div className="mt-2 grid grid-cols-2 gap-2">
                            <NumberInput label={tr('Efficiency η (friction)', 'Verim η (sürtünme)')} value={eta} step={0.05} onChange={setEta} />
                            <NumberInput label={tr('Max load ratio', 'En büyük yük oranı')} value={lr} step={0.05} onChange={setLr} />
                            <NumberInput label={tr('Buckling safety S', 'Burkulma emniyeti S')} value={safety} step={0.5} onChange={setSafety} />
                            <NumberInput label={tr('Extend stroke time', 'Açılma strok süresi')} unit="s" value={tStroke} step={0.1} onChange={setTStroke} />
                            <NumberInput label={tr('Valve pressure drop', 'Valf basınç düşümü')} unit="bar" value={dp} step={0.1} onChange={setDp} />
                            <NumberInput label={tr('Critical pressure ratio b', 'Kritik basınç oranı b')} value={b} step={0.05} onChange={setB} />
                        </div>
                    </details>
                </InputsCard>
                {solved.ok ? (
                    <ResultsCard
                        language={language}
                        title={tr('Results', 'Sonuçlar')}
                        metadata={solved.value.metadata}
                        rows={[
                            { label: tr('Effective force extend / retract', 'Efektif kuvvet itme / çekme'), value: `${fmtNum(solved.value.result.extendEffective_n, 0)} / ${fmtNum(solved.value.result.retractEffective_n, 0)}`, unit: 'N' },
                            { label: tr('Smallest suitable bore', 'Uygun en küçük çap'), value: solved.value.result.recommendedBore_mm ? `Ø${solved.value.result.recommendedBore_mm}` : tr('none in series', 'seride yok'), tone: solved.value.result.recommendedBore_mm !== null && solved.value.result.recommendedBore_mm <= Number(bore) ? 'ok' : 'bad' },
                            { label: tr('Max stroke for buckling', 'Burkulmaya göre en büyük strok'), value: fmtNum(solved.value.result.maxStrokeForBuckling_mm, 0), unit: 'mm', tone: stroke <= solved.value.result.maxStrokeForBuckling_mm ? 'ok' : 'bad' },
                            { label: tr('Air consumption', 'Hava tüketimi'), value: fmtNum(solved.value.result.airConsumption_nl_min, 1), unit: 'NL/min' },
                            { label: tr('Required sonic conductance C', 'Gerekli sonik iletkenlik C'), value: fmtNum(solved.value.result.requiredSonicConductance, 3), unit: 'dm³/(s·bar)' },
                        ]}
                    >
                        <ul className="mt-3 space-y-1" aria-label={tr('Checks', 'Kontroller')}>
                            {solved.value.result.checks.map((c) => (
                                <li key={c.id} className="flex items-baseline justify-between gap-3 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2.5 py-1.5 text-[11px]">
                                    <span className="text-[var(--alu-dim)]">{checkLabel[c.id]}</span>
                                    <span className="font-mono tabular-nums text-[var(--ink)]">{fmtCheck(c)}</span>
                                    <span className={`font-mono font-bold ${c.ok === null ? 'text-[var(--muted)]' : c.ok ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}`}>
                                        {c.ok === null ? tr('n/a', 'yok') : c.ok ? tr('PASS', 'GEÇTİ') : tr('FAIL', 'KALDI')}
                                    </span>
                                </li>
                            ))}
                        </ul>
                        <details className="mt-3 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] px-2.5 py-1.5 text-[11px]">
                            <summary className="cursor-pointer font-semibold text-[var(--alu-dim)]">{tr('More results', 'Diğer sonuçlar')}</summary>
                            <dl className="mt-2 space-y-1 font-mono tabular-nums">
                                {[
                                    { label: tr('Extend force (theoretical / effective)', 'Açılma kuvveti (teorik / efektif)'), value: `${fmtNum(solved.value.result.extendTheoretical_n, 0)} / ${fmtNum(solved.value.result.extendEffective_n, 0)}`, unit: 'N' },
                                    { label: tr('Retract force (theoretical / effective)', 'Kapanma kuvveti (teorik / efektif)'), value: `${fmtNum(solved.value.result.retractTheoretical_n, 0)} / ${fmtNum(solved.value.result.retractEffective_n, 0)}`, unit: 'N' },
                                    { label: tr('Euler load / permissible', 'Euler yükü / izin verilen'), value: `${fmtNum(solved.value.result.eulerLoad_n, 0)} / ${fmtNum(solved.value.result.permissibleAxialLoad_n, 0)}`, unit: 'N' },
                                    { label: tr('Impact energy ½mv²', 'Çarpma enerjisi ½mv²'), value: fmtNum(solved.value.result.impactEnergy_j, 3), unit: 'J' },
                                    { label: tr('Free air per cycle', 'Çevrim başına serbest hava'), value: fmtNum(solved.value.result.freeAirPerCycle_nl, 3), unit: 'NL' },
                                    { label: tr('Peak flow (extend stroke)', 'Tepe debi (açılma stroku)'), value: fmtNum(solved.value.result.peakFlow_nl_min, 0), unit: 'NL/min' },
                                ].map((row) => (
                                    <div key={row.label} className="flex justify-between gap-3 border-b border-[var(--line)] py-0.5">
                                        <dt className="text-[var(--alu-dim)]">{row.label}</dt>
                                        <dd className="text-[var(--ink)]">{row.value}{row.unit ? ` ${row.unit}` : ''}</dd>
                                    </div>
                                ))}
                            </dl>
                        </details>
                    </ResultsCard>
                ) : (
                    <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
                )}
            </div>
            {solved.ok && (
                <div className="flex flex-col gap-4 lg:flex-row">
                    <section className="min-w-0 flex-1 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3">
                        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">
                            {tr('Dimensions', 'Ölçüler')} · {PNEUMATIC_SERIES[series].standard} · Ø{bore}
                        </h3>
                        <PneumaticCylinderSketch
                            size={solved.value.result.size}
                            stroke_mm={stroke}
                            caption={tr('Bore, rod, stroke and WH to scale; cover lengths schematic.', 'Piston, mil, strok ve WH ölçekli; kapak boyları şematik.')}
                        />
                        <table className="mt-3 w-full border-collapse font-mono text-[11px] tabular-nums">
                            <tbody>
                                {[
                                    [tr('Piston rod Ø (MM)', 'Mil çapı (MM)'), `${solved.value.result.size.rod_mm} mm`],
                                    [tr('Rod thread (KK)', 'Mil dişi (KK)'), solved.value.result.size.rodThread],
                                    [tr('Port thread (EE)', 'Bağlantı dişi (EE)'), solved.value.result.size.port],
                                    ['WH', solved.value.result.size.wh_mm !== null ? `${solved.value.result.size.wh_mm} mm` : '—'],
                                    ['TG', solved.value.result.size.tg_mm !== null ? `${solved.value.result.size.tg_mm} mm` : '—'],
                                    [tr('Piston / annulus area', 'Piston / halka alanı'), `${fmtNum(solved.value.result.pistonArea_mm2, 0)} / ${fmtNum(solved.value.result.annulusArea_mm2, 0)} mm²`],
                                    [tr('Cushioning length', 'Yastıklama boyu'), solved.value.result.size.cushionLength_mm !== null ? `${solved.value.result.size.cushionLength_mm} mm` : '—'],
                                    [tr('Max impact energy', 'En büyük çarpma enerjisi'), solved.value.result.size.maxImpactEnergy_j !== null ? `${solved.value.result.size.maxImpactEnergy_j} J` : '—'],
                                    [tr('Rated pressure', 'Anma basıncı'), `${solved.value.result.size.maxPressure_bar} bar`],
                                ].map(([k, v]) => (
                                    <tr key={k} className="border-b border-[var(--line)]">
                                        <th scope="row" className="py-1 pr-3 text-left font-normal text-[var(--alu-dim)]">{k}</th>
                                        <td className="py-1 text-right text-[var(--ink)]">{v}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                        <p className="mt-2 text-[10px] leading-relaxed text-[var(--muted)]">
                            {tr(
                                'Bore and rod: ISO 15552 / ISO 6432 series. KK, EE, WH, cushioning and impact energy: Festo DSBC / DSNU catalogue data (EE and cushioning differ between makers). TG partly verified.',
                                'Piston ve mil: ISO 15552 / ISO 6432 serisi. KK, EE, WH, yastıklama ve çarpma enerjisi: Festo DSBC / DSNU katalog verisi (EE ve yastıklama üreticiye göre değişir). TG kısmen doğrulandı.',
                            )}
                        </p>
                    </section>
                    <section className="min-w-0 flex-1 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3">
                        <h3 className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{tr('Buckling: max stroke vs load', 'Burkulma: yüke göre en büyük strok')}</h3>
                        <MaxStrokeChart
                            size={solved.value.result.size}
                            mounting={mounting}
                            safety={safety}
                            maxLoad_n={solved.value.result.extendEffective_n}
                            point={{ load_n: solved.value.result.extendEffective_n, stroke_mm: stroke }}
                            labels={{
                                x: tr('Axial load (N)', 'Eksenel yük (N)'),
                                y: tr('Max stroke (mm)', 'En büyük strok (mm)'),
                                title: tr('Point = full effective extend force at the chosen stroke (green: below the curve).', 'Nokta = seçilen strokta tam efektif itme kuvveti (yeşil: eğrinin altında).'),
                            }}
                        />
                    </section>
                </div>
            )}
            {solved.ok && (
                <PneumaticCircuitPanels
                    key={`${series}-${bore}`}
                    size={solved.value.result.size}
                    supply_bar={p}
                    stroke_mm={stroke}
                    load_n={load}
                    direction={direction}
                    efficiency={eta}
                    criticalRatio_b={b}
                    movingMass_kg={mass}
                    endSpeed_mm_s={vEnd}
                    requiredFlow_nl_min={solved.value.result.peakFlow_nl_min}
                    requiredC={solved.value.result.requiredSonicConductance}
                    requestedStrokeTime_s={tStroke}
                    airConsumption_nl_min={solved.value.result.airConsumption_nl_min}
                />
            )}
            <details className="rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3">
                <summary className="cursor-pointer text-[11px] font-semibold uppercase tracking-wider text-[var(--alu-dim)]">{tr('Liquid valve Kv / Cv (separate tool)', 'Sıvı valfi Kv / Cv (ayrı araç)')}</summary>
            <div className="mt-3 flex flex-col gap-4 lg:flex-row">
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
            </details>
        </div>
    );
}
