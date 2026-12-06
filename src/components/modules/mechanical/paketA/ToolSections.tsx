'use client';

/**
 * Adds same-family sections to an existing calculator without touching its internals:
 * the original tool stays the first section (children), extra sections are engine-backed
 * panels. The active section is kept in `?section=<id>` so sections are deep-linkable and
 * the tool keeps one route and one catalog entry.
 */

import React, { useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';

const panelLoading = () => <div className="min-h-[320px] w-full bg-[var(--bg-0)]" />;
const BoltGroupPanel = dynamic(() => import('./JointGroupPanel').then((m) => m.BoltGroupPanel), { ssr: false, loading: panelLoading });
const WeldGroupPanel = dynamic(() => import('./JointGroupPanel').then((m) => m.WeldGroupPanel), { ssr: false, loading: panelLoading });
const WormGearPanel = dynamic(() => import('./WormBevelPanel').then((m) => m.WormGearPanel), { ssr: false, loading: panelLoading });
const BevelGearPanel = dynamic(() => import('./WormBevelPanel').then((m) => m.BevelGearPanel), { ssr: false, loading: panelLoading });
const HertzContactPanel = dynamic(() => import('./HertzContactPanel').then((m) => m.HertzContactPanel), { ssr: false, loading: panelLoading });
const DriveComponentsPanel = dynamic(() => import('./DriveComponentsPanel').then((m) => m.DriveComponentsPanel), { ssr: false, loading: panelLoading });
// Paket B (manufacturing)
const CuttingForcePanel = dynamic(() => import('../paketB/MachiningPanels').then((m) => m.CuttingForcePanel), { ssr: false, loading: panelLoading });
const ToolLifePanel = dynamic(() => import('../paketB/MachiningPanels').then((m) => m.ToolLifePanel), { ssr: false, loading: panelLoading });
const PunchingPanel = dynamic(() => import('../paketB/SheetFormingPanels').then((m) => m.PunchingPanel), { ssr: false, loading: panelLoading });
const DeepDrawingPanel = dynamic(() => import('../paketB/SheetFormingPanels').then((m) => m.DeepDrawingPanel), { ssr: false, loading: panelLoading });
const RoughnessPanel = dynamic(() => import('../paketB/SurfacePanels').then((m) => m.RoughnessPanel), { ssr: false, loading: panelLoading });
const CoatingAllowancePanel = dynamic(() => import('../paketB/SurfacePanels').then((m) => m.CoatingAllowancePanel), { ssr: false, loading: panelLoading });
const PolygonSectionPanel = dynamic(() => import('../paketB/PolygonSectionPanel').then((m) => m.PolygonSectionPanel), { ssr: false, loading: panelLoading });
// Paket C (fluid power, drives, thermal)
const HydraulicUnitPanel = dynamic(() => import('../paketC/FluidPowerPanels').then((m) => m.HydraulicUnitPanel), { ssr: false, loading: panelLoading });
const PneumaticPanel = dynamic(() => import('../paketC/FluidPowerPanels').then((m) => m.PneumaticPanel), { ssr: false, loading: panelLoading });
const ServoSizingPanel = dynamic(() => import('../paketC/DrivePanels').then((m) => m.ServoSizingPanel), { ssr: false, loading: panelLoading });
const ConveyorPanel = dynamic(() => import('../paketC/DrivePanels').then((m) => m.ConveyorPanel), { ssr: false, loading: panelLoading });
const HeatExchangerPanel = dynamic(() => import('../paketC/HeatExchangerPanel').then((m) => m.HeatExchangerPanel), { ssr: false, loading: panelLoading });

export type SectionHost =
    | 'bolt-torque'
    | 'welding'
    | 'gears'
    | 'bearings'
    | 'motor-selection'
    | 'machining-details'
    | 'sheet-metal'
    | 'fits'
    | 'handbook'
    | 'profile-weight'
    | 'cylinders'
    | 'heat-sink';

interface SectionSpec {
    readonly id: string;
    readonly en: string;
    readonly tr: string;
    readonly render: () => React.ReactNode;
}

const MAIN_LABEL: Record<SectionHost, { en: string; tr: string }> = {
    'bolt-torque': { en: 'Bolted joint (VDI 2230)', tr: 'Cıvatalı bağlantı (VDI 2230)' },
    welding: { en: 'Weld design', tr: 'Kaynak tasarımı' },
    gears: { en: 'Spur & helical gears', tr: 'Düz ve helisel dişliler' },
    bearings: { en: 'Bearing life', tr: 'Rulman ömrü' },
    'motor-selection': { en: 'Motor selection', tr: 'Motor seçimi' },
    'machining-details': { en: 'Feeds & speeds', tr: 'Kesme hızı ve ilerleme' },
    'sheet-metal': { en: 'Bending & flat pattern', tr: 'Büküm ve açınım' },
    fits: { en: 'Fits & tolerances', tr: 'Geçme ve toleranslar' },
    handbook: { en: 'Handbook', tr: 'El kitabı' },
    'profile-weight': { en: 'Profile weight', tr: 'Profil ağırlığı' },
    cylinders: { en: 'Cylinder design', tr: 'Silindir tasarımı' },
    'heat-sink': { en: 'Heat sink', tr: 'Soğutucu' },
};

const SECTIONS: Record<SectionHost, readonly SectionSpec[]> = {
    'bolt-torque': [{ id: 'bolt-group', en: 'Bolt group (eccentric load)', tr: 'Cıvata grubu (eksantrik yük)', render: () => <BoltGroupPanel /> }],
    welding: [{ id: 'weld-group', en: 'Weld group (eccentric load)', tr: 'Kaynak grubu (eksantrik yük)', render: () => <WeldGroupPanel /> }],
    gears: [
        { id: 'worm', en: 'Worm gear', tr: 'Sonsuz vida' },
        { id: 'bevel', en: 'Bevel gear', tr: 'Konik dişli' },
    ].map((s) => ({ ...s, render: () => (s.id === 'worm' ? <WormGearPanel /> : <BevelGearPanel />) })),
    bearings: [{ id: 'hertz', en: 'Hertz contact stress', tr: 'Hertz temas gerilmesi', render: () => <HertzContactPanel /> }],
    'motor-selection': [
        { id: 'drive-components', en: 'Coupling, clutch & brake', tr: 'Kaplin, kavrama ve fren', render: () => <DriveComponentsPanel /> },
        { id: 'servo-sizing', en: 'Servo sizing (inertia)', tr: 'Servo boyutlandırma (atalet)', render: () => <ServoSizingPanel /> },
        { id: 'conveyor', en: 'Belt conveyor drive', tr: 'Bantlı konveyör tahriki', render: () => <ConveyorPanel /> },
    ],
    'machining-details': [
        { id: 'cutting-force', en: 'Cutting force & power', tr: 'Kesme kuvveti ve güç', render: () => <CuttingForcePanel /> },
        { id: 'tool-life', en: 'Tool life (Taylor)', tr: 'Takım ömrü (Taylor)', render: () => <ToolLifePanel /> },
    ],
    'sheet-metal': [
        { id: 'punching', en: 'Punching & blanking', tr: 'Zımbalama ve kesme', render: () => <PunchingPanel /> },
        { id: 'deep-drawing', en: 'Deep drawing', tr: 'Derin çekme', render: () => <DeepDrawingPanel /> },
    ],
    fits: [{ id: 'coating-allowance', en: 'Anodising & plating allowance', tr: 'Eloksal ve kaplama payı', render: () => <CoatingAllowancePanel /> }],
    handbook: [{ id: 'roughness', en: 'Surface roughness', tr: 'Yüzey pürüzlülüğü', render: () => <RoughnessPanel /> }],
    'profile-weight': [{ id: 'polygon-section', en: 'Section properties (polygon)', tr: 'Kesit özellikleri (poligon)', render: () => <PolygonSectionPanel /> }],
    cylinders: [
        { id: 'hydraulic-unit', en: 'Hydraulic power unit', tr: 'Hidrolik güç ünitesi', render: () => <HydraulicUnitPanel /> },
        { id: 'pneumatic', en: 'Pneumatic cylinder (ISO 15552)', tr: 'Pnömatik silindir (ISO 15552)', render: () => <PneumaticPanel /> },
    ],
    'heat-sink': [{ id: 'heat-exchanger', en: 'Heat exchanger (LMTD / NTU)', tr: 'Isı değiştirici (LMTD / NTU)', render: () => <HeatExchangerPanel /> }],
};

export function ToolSections({ tool, children }: { tool: SectionHost; children: React.ReactNode }) {
    const { language } = useI18nStore();
    const sections = SECTIONS[tool];
    const [active, setActive] = useState<string>('main');

    useEffect(() => {
        const requested = new URLSearchParams(window.location.search).get('section');
        if (requested && sections.some((s) => s.id === requested)) setActive(requested);
    }, [sections]);

    const select = (id: string) => {
        setActive(id);
        const url = new URL(window.location.href);
        if (id === 'main') url.searchParams.delete('section');
        else url.searchParams.set('section', id);
        window.history.replaceState(window.history.state, '', url.toString());
    };

    const current = sections.find((s) => s.id === active);
    const tabs = [{ id: 'main', en: MAIN_LABEL[tool].en, tr: MAIN_LABEL[tool].tr }, ...sections];

    return (
        <div className="flex w-full min-h-0 flex-1 flex-col">
            <div
                role="tablist"
                aria-label={t12(language, 'Tool sections', 'Araç bölümleri')}
                className="flex shrink-0 gap-1 overflow-x-auto border-b border-[var(--line)] bg-[var(--bg-1)] px-3 py-1.5"
            >
                {tabs.map((t) => (
                    <button
                        key={t.id}
                        type="button"
                        role="tab"
                        aria-selected={active === t.id}
                        onClick={() => select(t.id)}
                        className={`whitespace-nowrap rounded-md px-3 py-1.5 text-xs transition-colors focus-visible:[box-shadow:var(--focus-ring)] focus-visible:outline-none ${
                            active === t.id ? 'bg-[var(--bg-3)] font-semibold text-[var(--ink)]' : 'text-[var(--alu-dim)] hover:text-[var(--ink)]'
                        }`}
                    >
                        {t12(language, t.en, t.tr)}
                    </button>
                ))}
            </div>
            {current ? <div className="w-full flex-1 overflow-y-auto bg-[var(--bg-0)] p-4 text-[var(--ink)]">{current.render()}</div> : children}
        </div>
    );
}

export default ToolSections;
