'use client';

/**
 * Valve / hose / stroke time and air-cushion sections of the pneumatic cylinder tool.
 * Math: @/lib/calculations/pneumaticCircuit (Scientific tier, cited there).
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { PU_TUBES, calculatePneumaticCushion, calculatePneumaticLine, tubeId } from '@/lib/calculations/pneumaticCircuit';
import type { PneumaticCylinderSize } from '@/data/mechanical/pneumaticCylinderSeries';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

export interface PneumaticCircuitProps {
    readonly size: PneumaticCylinderSize;
    readonly supply_bar: number;
    readonly stroke_mm: number;
    readonly load_n: number;
    readonly direction: 'extend' | 'retract';
    readonly efficiency: number;
    readonly criticalRatio_b: number;
    readonly movingMass_kg: number;
    readonly endSpeed_mm_s: number;
    readonly requiredFlow_nl_min: number;
    readonly requiredC: number;
    readonly requestedStrokeTime_s: number;
}

export function PneumaticCircuitPanels(props: PneumaticCircuitProps) {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [valveC, setValveC] = useState(() => Math.max(0.2, Math.ceil(props.requiredC * 10) / 10));
    const [tube, setTube] = useState('8');
    const [hoseL, setHoseL] = useState(2);
    const [end, setEnd] = useState<'cap' | 'rod'>('cap');
    const [spear, setSpear] = useState(props.size.rod_mm + (end === 'rod' ? 2 : 0));
    const [cushL, setCushL] = useState(props.size.cushionLength_mm ?? 15);
    const [dead, setDead] = useState(3);
    const [ext, setExt] = useState(0);
    const [peakAllowed, setPeakAllowed] = useState(Math.round(props.size.maxPressure_bar * 1.5));

    const t = PU_TUBES.find((x) => String(x.od) === tube) ?? PU_TUBES[2];
    const line = useMemo(
        () =>
            safeSolve(() =>
                calculatePneumaticLine({
                    supply_bar: props.supply_bar, bore_mm: props.size.bore_mm, rod_mm: props.size.rod_mm, stroke_mm: props.stroke_mm,
                    load_n: props.load_n, direction: props.direction, efficiency: props.efficiency, valveC, valveB: props.criticalRatio_b,
                    hoseId_mm: tubeId(t), hoseLength_m: hoseL, requiredFlow_nl_min: props.requiredFlow_nl_min,
                }),
            ),
        [props, valveC, t, hoseL],
    );
    const cushion = useMemo(
        () =>
            safeSolve(() =>
                calculatePneumaticCushion({
                    bore_mm: props.size.bore_mm, rod_mm: props.size.rod_mm, end, spear_mm: spear, cushionLength_mm: cushL, deadLength_mm: dead,
                    supply_bar: props.supply_bar, movingMass_kg: props.movingMass_kg, speed_mm_s: props.endSpeed_mm_s, externalForce_n: ext,
                    efficiency: props.efficiency, allowablePeak_bar: peakAllowed,
                }),
            ),
        [props, end, spear, cushL, dead, ext, peakAllowed],
    );

    return (
        <>
            <div className="flex flex-col gap-4 lg:flex-row">
                <InputsCard title={tr('Valve, hose and stroke time', 'Valf, hortum ve strok süresi')}>
                    <NumberInput label={tr('Valve sonic conductance C', 'Valf sonik iletkenliği C')} unit="dm³/(s·bar)" value={valveC} step={0.1} onChange={setValveC} />
                    <SelectInput
                        label={tr('PU tube OD × wall', 'PU hortum dış çap × et')}
                        value={tube}
                        options={PU_TUBES.map((x) => ({ value: String(x.od), label: `${x.od} × ${x.wall} (ID ${tubeId(x)})` }))}
                        onChange={setTube}
                    />
                    <NumberInput label={tr('Hose length valve → cylinder', 'Hortum boyu valf → silindir')} unit="m" value={hoseL} step={0.5} onChange={setHoseL} />
                </InputsCard>
                {line.ok ? (
                    <ResultsCard
                        language={language}
                        title={tr('Results', 'Sonuçlar')}
                        metadata={line.value.metadata}
                        rows={[
                            { label: tr('Achievable stroke time', 'Ulaşılabilir strok süresi'), value: Number.isFinite(line.value.result.achievableStrokeTime_s) ? fmtNum(line.value.result.achievableStrokeTime_s, 2) : '—', unit: 's', tone: line.value.result.achievableStrokeTime_s <= props.requestedStrokeTime_s ? 'ok' : 'bad' },
                            { label: tr('Achievable speed', 'Ulaşılabilir hız'), value: fmtNum(line.value.result.achievableSpeed_mm_s, 0), unit: 'mm/s' },
                            { label: tr('Load pressure in the chamber', 'Hazne yük basıncı'), value: fmtNum(line.value.result.loadPressure_bar, 2), unit: 'bar' },
                            { label: tr('Hose drop at required flow', 'Gereken debide hortum düşümü'), value: line.value.result.hoseAtRequiredFlow.choked ? tr('choked', 'tıkanık') : fmtNum(line.value.result.hoseAtRequiredFlow.drop_bar, 2), unit: line.value.result.hoseAtRequiredFlow.choked ? undefined : 'bar', tone: !line.value.result.hoseAtRequiredFlow.choked && line.value.result.hoseAtRequiredFlow.drop_bar <= 0.1 * props.supply_bar ? 'ok' : 'bad' },
                            { label: tr('Smallest suitable PU tube', 'Uygun en küçük PU hortum'), value: line.value.result.recommendedTube ? `${line.value.result.recommendedTube.od} mm (ID ${line.value.result.recommendedTube.id})` : tr('none listed', 'listede yok') },
                        ]}
                    />
                ) : (
                    <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={line.error} />
                )}
            </div>
            <div className="flex flex-col gap-4 lg:flex-row">
                <InputsCard title={tr('Air cushioning', 'Hava yastıklama')}>
                    <SelectInput
                        label={tr('End position', 'Uç konum')}
                        value={end}
                        options={[
                            { value: 'cap', label: tr('Cap end (retracting)', 'Arka kapak (geri dönüş)') },
                            { value: 'rod', label: tr('Rod end (extending)', 'Ön kapak (ileri)') },
                        ]}
                        onChange={(v) => { setEnd(v); if (v === 'rod' && spear < props.size.rod_mm) setSpear(props.size.rod_mm + 2); }}
                    />
                    <NumberInput label={end === 'cap' ? tr('Cushion spear Ø', 'Yastık mili Ø') : tr('Cushion bush Ø', 'Yastık burcu Ø')} unit="mm" value={spear} onChange={setSpear} />
                    <NumberInput label={tr('Cushion length', 'Yastık boyu')} unit="mm" value={cushL} onChange={setCushL} />
                    <NumberInput label={tr('Dead length at the cover', 'Kapakta ölü boy')} unit="mm" value={dead} step={0.5} onChange={setDead} />
                    <NumberInput label={tr('External force into the end', 'Uca doğru dış kuvvet')} unit="N" value={ext} onChange={setExt} />
                    <NumberInput label={tr('Allowed peak pressure', 'İzin verilen tepe basıncı')} unit="bar" value={peakAllowed} onChange={setPeakAllowed} />
                    <p className="col-span-2 text-[10px] leading-relaxed text-[var(--muted)]">
                        {tr(
                            'Mass and end speed come from the cylinder inputs above. Spear = rod Ø, dead length 3 mm and 1.5 × rated pressure are starting values, not catalogue data.',
                            'Kütle ve uç hızı yukarıdaki silindir girdilerinden gelir. Yastık mili = mil Ø, ölü boy 3 mm ve 1,5 × anma basıncı başlangıç değerleridir, katalog verisi değildir.',
                        )}
                    </p>
                </InputsCard>
                {cushion.ok ? (
                    <ResultsCard
                        language={language}
                        title={tr('Results', 'Sonuçlar')}
                        metadata={cushion.value.metadata}
                        rows={[
                            { label: tr('Stops inside the cushion', 'Yastık içinde durur'), value: cushion.value.result.stops ? tr('yes', 'evet') : tr('no: strikes the cover', 'hayır: kapağa çarpar'), tone: cushion.value.result.stops ? 'ok' : 'bad' },
                            { label: tr('Stop distance', 'Durma mesafesi'), value: fmtNum(cushion.value.result.stopDistance_mm, 1), unit: 'mm' },
                            { label: tr('Peak cushion pressure', 'Yastık tepe basıncı'), value: fmtNum(cushion.value.result.peakPressure_bar, 1), unit: 'bar', tone: cushion.value.result.peakPressure_bar <= peakAllowed ? 'ok' : 'bad' },
                            { label: tr('Kinetic energy / cushion capacity', 'Kinetik enerji / yastık kapasitesi'), value: `${fmtNum(cushion.value.result.kineticEnergy_j, 2)} / ${fmtNum(cushion.value.result.capacity_j, 2)}`, unit: 'J' },
                            { label: tr('Mean deceleration', 'Ortalama yavaşlama'), value: Number.isFinite(cushion.value.result.meanDeceleration_m_s2) ? fmtNum(cushion.value.result.meanDeceleration_m_s2, 1) : '—', unit: 'm/s²' },
                        ]}
                    />
                ) : (
                    <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={cushion.error} />
                )}
            </div>
        </>
    );
}
