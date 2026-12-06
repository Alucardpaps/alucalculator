'use client';

/**
 * Hertz contact stress section of the Bearings tool. Math: @/lib/calculations/hertzContact.
 */

import React, { useMemo, useState } from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateHertzContact, type ContactGeometry } from '@/lib/calculations/hertzContact';
import { InputsCard, NumberInput, ResultsCard, SelectInput, fmtNum, safeSolve } from '@/components/calculator-kit/InstrumentFields';

type Body2Shape = 'convex' | 'flat' | 'concave';

export function HertzContactPanel() {
    const { language } = useI18nStore();
    const tr = (en: string, turkish: string) => t12(language, en, turkish);
    const [geometry, setGeometry] = useState<ContactGeometry>('sphere');
    const [shape2, setShape2] = useState<Body2Shape>('flat');
    const [d1, setD1] = useState(25);
    const [d2, setD2] = useState(60);
    const [e1, setE1] = useState(207000);
    const [e2, setE2] = useState(207000);
    const [nu1, setNu1] = useState(0.3);
    const [nu2, setNu2] = useState(0.3);
    const [force, setForce] = useState(1000);
    const [length, setLength] = useState(20);

    const solved = useMemo(() => {
        const diameter2 = shape2 === 'flat' ? Infinity : shape2 === 'concave' ? -Math.abs(d2) : Math.abs(d2);
        return safeSolve(() =>
            calculateHertzContact({
                geometry,
                body1: { diameter_mm: d1, elasticModulus_mpa: e1, poisson: nu1 },
                body2: { diameter_mm: diameter2, elasticModulus_mpa: e2, poisson: nu2 },
                force_n: force,
                length_mm: geometry === 'cylinder' ? length : undefined,
            }),
        );
    }, [geometry, shape2, d1, d2, e1, e2, nu1, nu2, force, length]);

    const half = geometry === 'sphere' ? tr('Contact radius a', 'Temas yarıçapı a') : tr('Contact half-width b', 'Temas yarı genişliği b');

    return (
        <div className="flex flex-col gap-4 lg:flex-row">
            <InputsCard title={tr('Inputs', 'Girdiler')}>
                <SelectInput
                    label={tr('Contact type', 'Temas tipi')}
                    value={geometry}
                    options={[
                        { value: 'sphere', label: tr('Spheres (point contact)', 'Küreler (nokta temas)') },
                        { value: 'cylinder', label: tr('Parallel cylinders (line contact)', 'Paralel silindirler (çizgi temas)') },
                    ]}
                    onChange={setGeometry}
                />
                <SelectInput
                    label={tr('Second body', 'İkinci cisim')}
                    value={shape2}
                    options={[
                        { value: 'convex', label: tr('Convex', 'Dış bükey') },
                        { value: 'flat', label: tr('Flat', 'Düz') },
                        { value: 'concave', label: tr('Concave (groove / bore)', 'İç bükey (yuva / delik)') },
                    ]}
                    onChange={setShape2}
                />
                <NumberInput label={tr('Diameter, body 1', 'Çap, cisim 1')} unit="mm" value={d1} onChange={setD1} />
                <NumberInput label={tr('Diameter, body 2', 'Çap, cisim 2')} unit="mm" value={d2} onChange={setD2} />
                <NumberInput label={tr('Elastic modulus, body 1', 'Elastisite modülü, cisim 1')} unit="MPa" value={e1} onChange={setE1} />
                <NumberInput label={tr('Elastic modulus, body 2', 'Elastisite modülü, cisim 2')} unit="MPa" value={e2} onChange={setE2} />
                <NumberInput label={tr('Poisson ratio, body 1', 'Poisson oranı, cisim 1')} value={nu1} onChange={setNu1} />
                <NumberInput label={tr('Poisson ratio, body 2', 'Poisson oranı, cisim 2')} value={nu2} onChange={setNu2} />
                <NumberInput label={tr('Normal force', 'Normal kuvvet')} unit="N" value={force} onChange={setForce} />
                {geometry === 'cylinder' && <NumberInput label={tr('Contact length', 'Temas boyu')} unit="mm" value={length} onChange={setLength} />}
            </InputsCard>
            {solved.ok ? (
                <ResultsCard
                    language={language}
                    title={tr('Results', 'Sonuçlar')}
                    metadata={solved.value.metadata}
                    rows={[
                        { label: half, value: fmtNum(solved.value.result.contactHalfWidth_mm, 4), unit: 'mm' },
                        { label: tr('Maximum contact pressure', 'En büyük temas basıncı'), value: fmtNum(solved.value.result.maxPressure_mpa, 0), unit: 'MPa' },
                        { label: tr('Maximum shear stress', 'En büyük kayma gerilmesi'), value: fmtNum(solved.value.result.maxShear_mpa, 0), unit: 'MPa' },
                        { label: tr('Depth of maximum shear', 'En büyük kaymanın derinliği'), value: fmtNum(solved.value.result.maxShearDepth_mm, 4), unit: 'mm' },
                        { label: tr('Maximum von Mises stress', 'En büyük von Mises gerilmesi'), value: fmtNum(solved.value.result.maxVonMises_mpa, 0), unit: 'MPa' },
                        { label: tr('Shear / pressure ratio', 'Kayma / basınç oranı'), value: fmtNum(solved.value.result.shearRatio, 3) },
                    ]}
                />
            ) : (
                <ResultsCard language={language} title={tr('Results', 'Sonuçlar')} error={solved.error} />
            )}
        </div>
    );
}
