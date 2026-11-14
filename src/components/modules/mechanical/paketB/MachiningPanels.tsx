'use client';

/**
 * Cutting force / power and tool life sections of the Machining feeds & speeds tool.
 * Math: @/lib/calculations/cuttingMechanics.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import {
    calculateCuttingForce,
    calculateTaylorToolLife,
    KIENZLE_MATERIALS,
    type CuttingForceInput,
    type CuttingOperation,
    type MillingEngagement,
    type ToolMaterial,
} from '@/lib/calculations/cuttingMechanics';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

export function CuttingForcePanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [op, setOp] = useState<CuttingOperation>('turning');
    const [matId, setMatId] = useState<string>('c45e');
    const [kc11, setKc11] = useState(2000);
    const [mc, setMc] = useState(0.25);
    const [vc, setVc] = useState(180);
    const [eta, setEta] = useState(0.8);
    const [tool, setTool] = useState<ToolMaterial>('carbide');
    const [rake, setRake] = useState(6);
    const [wear, setWear] = useState(1);
    const [feed, setFeed] = useState(0.25);
    const [ap, setAp] = useState(2);
    const [kappa, setKappa] = useState(90);
    const [dia, setDia] = useState(60);
    const [fz, setFz] = useState(0.12);
    const [ae, setAe] = useState(30);
    const [teeth, setTeeth] = useState(4);
    const [engagement, setEngagement] = useState<MillingEngagement>('side');
    const [sigma, setSigma] = useState(118);

    const mat = KIENZLE_MATERIALS.find((m) => m.id === matId);
    const solved = useMemo(() => {
        const common = {
            kc11_npmm2: mat ? mat.kc11_npmm2 : kc11,
            mc: mat ? mat.mc : mc,
            rakeRef_deg: mat ? mat.rakeRef_deg : 6,
            corrections: { rake_deg: rake, toolMaterial: tool, wearFactor: wear },
            cuttingSpeed_m_per_min: vc,
            efficiency: eta,
        };
        const input: CuttingForceInput =
            op === 'turning'
                ? { ...common, operation: 'turning', feed_mm_per_rev: feed, depthOfCut_mm: ap, approachAngle_deg: kappa, workpieceDiameter_mm: dia }
                : op === 'milling'
                  ? { ...common, operation: 'milling', feedPerTooth_mm: fz, axialDepth_mm: ap, radialWidth_mm: ae, cutterDiameter_mm: dia, teeth, approachAngle_deg: kappa, engagement }
                  : { ...common, operation: 'drilling', feed_mm_per_rev: feed, drillDiameter_mm: dia, pointAngle_deg: sigma };
        return safeSolve(() => calculateCuttingForce(input));
    }, [op, mat, kc11, mc, rake, tool, wear, vc, eta, feed, ap, kappa, dia, fz, ae, teeth, engagement, sigma]);

    const forceLabel = op === 'milling' ? tr('Mean force per tooth in cut', 'Kesmedeki diş başına ortalama kuvvet') : op === 'drilling' ? tr('Cutting force per lip', 'Ağız başına kesme kuvveti') : tr('Main cutting force Fc', 'Ana kesme kuvveti Fc');

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <SelectInput
                    label={tr('Operation', 'İşlem')}
                    value={op}
                    options={[
                        { value: 'turning', label: tr('Turning', 'Tornalama') },
                        { value: 'milling', label: tr('Milling', 'Frezeleme') },
                        { value: 'drilling', label: tr('Drilling', 'Delme') },
                    ]}
                    onChange={setOp}
                />
                <SelectInput
                    label={tr('Work material', 'İş parçası malzemesi')}
                    value={matId}
                    options={[...KIENZLE_MATERIALS.map((m) => ({ value: m.id, label: t12(language, m.name) })), { value: 'custom', label: tr('Custom kc1.1 / mc', 'Özel kc1.1 / mc') }]}
                    onChange={setMatId}
                />
                {!mat && <NumberInput label="kc1.1" unit="N/mm²" value={kc11} onChange={setKc11} />}
                {!mat && <NumberInput label="mc" value={mc} onChange={setMc} />}
                <NumberInput label={tr('Cutting speed vc', 'Kesme hızı vc')} unit="m/min" value={vc} onChange={setVc} />
                {op === 'milling' ? (
                    <NumberInput label={tr('Feed per tooth fz', 'Diş başı ilerleme fz')} unit="mm" value={fz} onChange={setFz} />
                ) : (
                    <NumberInput label={tr('Feed f', 'İlerleme f')} unit="mm/rev" value={feed} onChange={setFeed} />
                )}
                {op !== 'drilling' && <NumberInput label={tr('Depth of cut ap', 'Talaş derinliği ap')} unit="mm" value={ap} onChange={setAp} />}
                {op === 'milling' && <NumberInput label={tr('Width of cut ae', 'Kesme genişliği ae')} unit="mm" value={ae} onChange={setAe} />}
                <NumberInput
                    label={op === 'turning' ? tr('Workpiece diameter', 'İş parçası çapı') : op === 'milling' ? tr('Cutter diameter', 'Freze çapı') : tr('Drill diameter', 'Matkap çapı')}
                    unit="mm"
                    value={dia}
                    onChange={setDia}
                />
                {op === 'milling' && <NumberInput label={tr('Number of teeth', 'Diş sayısı')} value={teeth} step={1} onChange={setTeeth} />}
                {op === 'drilling' ? (
                    <NumberInput label={tr('Point angle', 'Uç açısı')} unit="°" value={sigma} onChange={setSigma} />
                ) : (
                    <NumberInput label={tr('Approach angle κr', 'Yaklaşma açısı κr')} unit="°" value={kappa} onChange={setKappa} />
                )}
                {op === 'milling' && (
                    <SelectInput
                        label={tr('Engagement', 'Kavrama')}
                        value={engagement}
                        options={[
                            { value: 'side', label: tr('Side / shoulder milling', 'Yan / omuz frezeleme') },
                            { value: 'face-centred', label: tr('Face milling, centred', 'Alın frezeleme, ortalı') },
                        ]}
                        onChange={setEngagement}
                    />
                )}
                <SelectInput
                    label={tr('Tool material', 'Takım malzemesi')}
                    value={tool}
                    options={[
                        { value: 'hss', label: 'HSS (×1.2)' },
                        { value: 'carbide', label: tr('Carbide (×1.0)', 'Karbür (×1.0)') },
                        { value: 'ceramic', label: tr('Ceramic (×0.9)', 'Seramik (×0.9)') },
                    ]}
                    onChange={setTool}
                />
                <NumberInput label={tr('Rake angle γ', 'Talaş açısı γ')} unit="°" value={rake} onChange={setRake} />
                <NumberInput label={tr('Wear factor (1.0 sharp – 1.3 worn)', 'Aşınma katsayısı (1.0 keskin – 1.3 aşınmış)')} value={wear} onChange={setWear} />
                <NumberInput label={tr('Drive efficiency', 'Tahrik verimi')} value={eta} onChange={setEta} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Chip thickness h', 'Talaş kalınlığı h'), value: fmtNum(solved.value.result.chipThickness_mm, 3), unit: 'mm' },
                        { label: tr('Specific cutting force kc', 'Özgül kesme kuvveti kc'), value: fmtNum(solved.value.result.specificCuttingForce_npmm2, 0), unit: 'N/mm²' },
                        { label: forceLabel, value: fmtNum(solved.value.result.cuttingForce_n, 0), unit: 'N' },
                        ...(solved.value.result.teethInCut !== undefined ? [{ label: tr('Mean teeth in cut', 'Kesmedeki ortalama diş'), value: fmtNum(solved.value.result.teethInCut, 2) }] : []),
                        { label: tr('Spindle speed', 'İş mili devri'), value: fmtNum(solved.value.result.spindleSpeed_rpm, 0), unit: 'rpm' },
                        { label: tr('Spindle torque', 'İş mili torku'), value: fmtNum(solved.value.result.spindleTorque_nm, 1), unit: 'N·m' },
                        { label: tr('Cutting power', 'Kesme gücü'), value: fmtNum(solved.value.result.cuttingPower_kw, 2), unit: 'kW' },
                        { label: tr('Motor power', 'Motor gücü'), value: fmtNum(solved.value.result.motorPower_kw, 2), unit: 'kW' },
                        { label: tr('Material removal rate', 'Talaş kaldırma hızı'), value: fmtNum(solved.value.result.removalRate_cm3_per_min, 1), unit: 'cm³/min' },
                    ]}
                >
                    {mat && <p className="mt-3 text-[11px] text-[var(--muted)]">kc1.1 = {mat.kc11_npmm2} N/mm², mc = {mat.mc} — {t12(language, mat.source)}</p>}
                </ResultsCard>
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}

const TAYLOR_PRESETS = {
    'hss-steel': { n: 0.125, C: 70 },
    'carbide-steel': { n: 0.25, C: 500 },
    'ceramic-steel': { n: 0.6, C: 3000 },
} as const;

export function ToolLifePanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [preset, setPreset] = useState<keyof typeof TAYLOR_PRESETS | 'custom'>('carbide-steel');
    const [nCustom, setN] = useState(0.25);
    const [cCustom, setC] = useState(500);
    const [vc, setVc] = useState(200);
    const [feed, setFeed] = useState(1);
    const [a, setA] = useState(0);
    const [ap, setAp] = useState(1);
    const [b, setB] = useState(0);
    const [tc, setTc] = useState(2);
    const [ct, setCt] = useState(5);
    const [co, setCo] = useState(0.5);

    const n = preset === 'custom' ? nCustom : TAYLOR_PRESETS[preset].n;
    const C = preset === 'custom' ? cCustom : TAYLOR_PRESETS[preset].C;
    const solved = useMemo(
        () =>
            safeSolve(() =>
                calculateTaylorToolLife({
                    cuttingSpeed_m_per_min: vc,
                    n,
                    C_m_per_min: C,
                    feed_mm_per_rev: feed,
                    feedExponent: a,
                    depthOfCut_mm: ap,
                    depthExponent: b,
                    toolChangeTime_min: tc,
                    toolCostPerEdge: ct,
                    machineRatePerMin: co,
                }),
            ),
        [vc, n, C, feed, a, ap, b, tc, ct, co],
    );

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <SelectInput
                    label={tr('Tool / work pair', 'Takım / malzeme çifti')}
                    value={preset}
                    options={[
                        { value: 'hss-steel', label: tr('HSS on steel (n 0.125, C 70)', 'Çelikte HSS (n 0.125, C 70)') },
                        { value: 'carbide-steel', label: tr('Carbide on steel (n 0.25, C 500)', 'Çelikte karbür (n 0.25, C 500)') },
                        { value: 'ceramic-steel', label: tr('Ceramic on steel (n 0.6, C 3000)', 'Çelikte seramik (n 0.6, C 3000)') },
                        { value: 'custom', label: tr('Custom n / C', 'Özel n / C') },
                    ]}
                    onChange={setPreset}
                />
                {preset === 'custom' && <NumberInput label={tr('Taylor exponent n', 'Taylor üssü n')} value={nCustom} onChange={setN} />}
                {preset === 'custom' && <NumberInput label={tr('Taylor constant C', 'Taylor sabiti C')} unit="m/min" value={cCustom} onChange={setC} />}
                <NumberInput label={tr('Cutting speed vc', 'Kesme hızı vc')} unit="m/min" value={vc} onChange={setVc} />
                <NumberInput label={tr('Feed f', 'İlerleme f')} unit="mm/rev" value={feed} onChange={setFeed} />
                <NumberInput label={tr('Feed exponent a (0 = basic form)', 'İlerleme üssü a (0 = temel form)')} value={a} onChange={setA} />
                <NumberInput label={tr('Depth of cut ap', 'Talaş derinliği ap')} unit="mm" value={ap} onChange={setAp} />
                <NumberInput label={tr('Depth exponent b (0 = basic form)', 'Derinlik üssü b (0 = temel form)')} value={b} onChange={setB} />
                <NumberInput label={tr('Tool change time', 'Takım değiştirme süresi')} unit="min" value={tc} onChange={setTc} />
                <NumberInput label={tr('Tool cost per edge', 'Ağız başına takım maliyeti')} value={ct} onChange={setCt} />
                <NumberInput label={tr('Machine + labour rate per min', 'Dakika başına makine + işçilik')} value={co} onChange={setCo} />
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: tr('Tool life T', 'Takım ömrü T'), value: fmtNum(solved.value.result.toolLife_min, 1), unit: 'min' },
                        { label: tr('Effective constant C', 'Etkin sabit C'), value: fmtNum(solved.value.result.effectiveC_m_per_min, 1), unit: 'm/min' },
                        { label: tr('Minimum-cost tool life', 'En düşük maliyet takım ömrü'), value: fmtNum(solved.value.result.minCostToolLife_min, 1), unit: 'min' },
                        { label: tr('Economic cutting speed', 'Ekonomik kesme hızı'), value: fmtNum(solved.value.result.minCostSpeed_m_per_min, 0), unit: 'm/min' },
                        { label: tr('Maximum-rate tool life', 'En yüksek üretim takım ömrü'), value: fmtNum(solved.value.result.maxRateToolLife_min, 1), unit: 'min' },
                        { label: tr('Maximum-rate cutting speed', 'En yüksek üretim kesme hızı'), value: fmtNum(solved.value.result.maxRateSpeed_m_per_min, 0), unit: 'm/min' },
                    ]}
                >
                    <p className="mt-3 text-[11px] text-[var(--muted)]">{tr('Preset n / C: Groover, Fundamentals of Modern Manufacturing, Taylor table (typical values, from memory). Use your own test data when available.', 'Hazır n / C: Groover, Fundamentals of Modern Manufacturing, Taylor tablosu (tipik değerler, bellekten). Varsa kendi deney verinizi kullanın.')}</p>
                </ResultsCard>
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
