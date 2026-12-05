
'use client';

import React, { useCallback } from 'react';
import { useShallow } from 'zustand/react/shallow';
import { useCadStore } from '../store/cadStore';
import { distance } from '../kernel/GeometryKernel';
import { 
    CadEntity, 
    Point, 
    GeometryType, 
    GearGeometry, 
    BeltPulleyGeometry, 
    PlanetaryGearGeometry 
} from '../kernel/types';
import { Info } from 'lucide-react';
import { DynamicBlockRegistry } from '../blocks/dynamic/registry';
import { DynamicBlockPropertiesSection } from './DynamicBlockPropertiesSection';
import { DynamicBlockConfigurator } from './DynamicBlockConfigurator';
import { t12 } from '@/locales/t12';
import { useI18nStore } from '@/store/i18nStore';

const toDeg = (rad: number) => rad * (180 / Math.PI);
const toRad = (deg: number) => deg * (Math.PI / 180);

// ═══════════════════════════════════════════════════════════════
// PROPERTIES PANEL — Full Entity Parameter Editor
// ═══════════════════════════════════════════════════════════════

export function PropertiesPanel() {
    const {
        entities,
        updateEntity,
        layers,
        removeEntity,
        constraints,
        addModifier,
        removeModifier,
        updateModifier,
        updateDynamicBlock,
        explodeSelectedEntities
    } = useCadStore(useShallow((s) => ({ entities: s.entities, updateEntity: s.updateEntity, layers: s.layers, removeEntity: s.removeEntity, constraints: s.constraints, addModifier: s.addModifier, removeModifier: s.removeModifier, updateModifier: s.updateModifier, updateDynamicBlock: s.updateDynamicBlock, explodeSelectedEntities: s.explodeSelectedEntities })));
    const [isConfiguratorOpen, setIsConfiguratorOpen] = React.useState(false);
    const selectedEntities = entities.filter(e => e.isSelected);

    if (selectedEntities.length === 0) {
        return (
            <div className="flex flex-col h-full bg-transparent w-full">
                <div className="px-5 py-4 border-b border-white/5 flex items-center justify-between">
                    <span className="text-[10px] font-mono text-slate-500 uppercase tracking-[0.2em]">Properties</span>
                </div>
                <div className="flex-1 flex flex-col items-center justify-center p-8 opacity-20 text-center select-none pointer-events-none">
                    <Info size={32} className="mb-4 text-slate-400" strokeWidth={1} />
                    <p className="text-[10px] uppercase tracking-[0.2em] leading-relaxed">Select an entity<br />to inspect properties</p>
                </div>
            </div>
        );
    }

    const first = selectedEntities[0];
    const isMulti = selectedEntities.length > 1;

    const isDynamicBlock = Boolean(first && first.isDynamic && first.dynamicBlockId && first.blockInstanceId);
    const dynamicBlockDef = isDynamicBlock ? DynamicBlockRegistry.getById(first.dynamicBlockId!) : undefined;

    return (
        <div className="flex flex-col h-full bg-transparent w-full overflow-hidden">
            {/* Header */}
            <div className="px-5 py-4 border-b border-white/5 flex items-center justify-between shrink-0 bg-white/[0.02]">
                <div className="flex items-center gap-3">
                    <div className="w-1 h-3 bg-cyan-500/50 rounded-full" />
                    <span className="text-[10px] font-mono text-slate-200 uppercase tracking-[0.2em]">Properties</span>
                </div>
                <div className="px-1.5 py-0.5 rounded bg-cyan-500/10 border border-cyan-500/20">
                    <span className="text-[9px] text-cyan-400 font-mono tracking-tighter uppercase">{selectedEntities.length} Selected</span>
                </div>
            </div>

            <div className="flex-1 overflow-y-auto px-3 py-2 space-y-1">
                {/* Entity Type Badge */}
                <div className="flex items-center gap-2 px-1 py-1.5">
                    <div className="px-2 py-0.5 bg-cyan-500/10 border border-cyan-500/20 rounded text-[10px] font-mono text-cyan-400 uppercase">
                        {dynamicBlockDef
                            ? `⚡ DYNAMIC: ${dynamicBlockDef.nameTr}`
                            : (isMulti ? `${selectedEntities.length} Objects` : first.geometry.type)}
                    </div>
                    <span className="text-[9px] text-cyan-900/40 font-mono truncate">{first.id.slice(0, 8)}</span>
                </div>

                {/* === DYNAMIC BLOCK INSPECTOR (Full Live Reconfiguration) === */}
                {dynamicBlockDef && (
                    <DynamicBlockPropertiesSection
                        blockDef={dynamicBlockDef}
                        entity={first}
                        updateDynamicBlock={updateDynamicBlock}
                        onOpenStudio={() => setIsConfiguratorOpen(true)}
                        onExplode={() => explodeSelectedEntities()}
                    />
                )}

                {/* === GENERAL SECTION === */}
                <Section title="General">
                    {/* Color */}
                    <div className="flex items-center gap-2">
                        <label className="text-[10px] text-gray-500 w-14 shrink-0">Color</label>
                        <input
                            type="color"
                            value={first.color}
                            onChange={(e) => selectedEntities.forEach(ent => updateEntity(ent.id, { color: e.target.value }))}
                            className="w-6 h-6 rounded border border-cyan-900/30 bg-transparent cursor-pointer"
                        />
                        <span className="text-[10px] font-mono text-gray-400">{first.color}</span>
                    </div>

                    {/* Layer */}
                    <div className="flex items-center gap-2">
                        <label className="text-[10px] text-gray-500 w-14 shrink-0">Layer</label>
                        <select
                            value={first.layerId}
                            onChange={(e) => selectedEntities.forEach(ent => updateEntity(ent.id, { layerId: e.target.value }))}
                            className="flex-1 bg-[var(--bg-1)] border border-cyan-900/30 rounded px-2 py-1 text-gray-300 text-[11px]"
                        >
                            {layers.map(l => (
                                <option key={l.id} value={l.id}>{l.name}</option>
                            ))}
                        </select>
                    </div>

                    {/* Visibility */}
                    <div className="flex items-center gap-2">
                        <label className="text-[10px] text-gray-500 w-14 shrink-0">Visible</label>
                        <button
                            onClick={() => selectedEntities.forEach(ent => updateEntity(ent.id, { isVisible: !first.isVisible }))}
                            className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${first.isVisible
                                ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-400'
                                : 'bg-gray-500/10 border-gray-500/30 text-gray-400'
                                }`}
                        >
                            {first.isVisible ? 'ON' : 'OFF'}
                        </button>
                    </div>

                    {/* Fixed (Solver) */}
                    <div className="flex items-center gap-2 mt-1">
                        <label className="text-[10px] text-gray-500 w-14 shrink-0">Fixed</label>
                        <button
                            onClick={() => selectedEntities.forEach(ent => updateEntity(ent.id, { isFixed: !first.isFixed }))}
                            className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${first.isFixed
                                ? 'bg-red-500/10 border-red-500/30 text-red-400'
                                : 'bg-gray-500/10 border-gray-500/30 text-gray-400'
                                }`}
                        >
                            {first.isFixed ? 'LOCKED' : 'FREE'}
                        </button>
                    </div>
                </Section>

                {/* === GEOMETRY SECTION === */}
                {!isMulti && (
                    <Section title="Geometry">
                        <GeometryEditor entity={first} updateEntity={updateEntity} />
                    </Section>
                )}

                {/* === COMPUTED SECTION === */}
                {!isMulti && (
                    <Section title="Computed">
                        <ComputedProperties entity={first} />
                    </Section>
                )}

                {/* === CONSTRAINTS SECTION === */}
                {!isMulti && (
                    <Section title="Constraints">
                        <EntityConstraints entity={first} constraints={constraints} />
                    </Section>
                )}

                {/* === MACHINING MODIFIERS === */}
                {!isMulti && (
                    <Section title="Machining Modifiers">
                        <ModifiersEditor 
                            entity={first} 
                            addModifier={addModifier} 
                            removeModifier={removeModifier} 
                            updateModifier={updateModifier} 
                        />
                    </Section>
                )}

                {/* === ACTIONS === */}
                <Section title="Actions">
                    <button
                        onClick={() => selectedEntities.forEach(ent => removeEntity(ent.id))}
                        className="w-full px-3 py-1.5 bg-red-500/10 border border-red-500/20 rounded text-red-400 text-[11px] font-mono uppercase tracking-wider hover:bg-red-500/20 transition-colors"
                    >
                        Delete ({selectedEntities.length})
                    </button>
                </Section>
            </div>

            {/* Modal Dynamic Block Studio for full visual editing */}
            {isConfiguratorOpen && dynamicBlockDef && (
                <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4">
                    <div className="w-full max-w-5xl h-[85vh] bg-[var(--bg-0)] border border-cyan-500/40 rounded-xl overflow-hidden shadow-2xl flex flex-col">
                        <DynamicBlockConfigurator
                            initialBlockId={dynamicBlockDef.id}
                            initialParams={first.dynamicParams}
                            onClose={() => setIsConfiguratorOpen(false)}
                            onSaveInstance={(newParams) => {
                                if (first.blockInstanceId) {
                                    updateDynamicBlock(first.blockInstanceId, newParams);
                                }
                                setIsConfiguratorOpen(false);
                            }}
                        />
                    </div>
                </div>
            )}
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
// SECTION WRAPPER
// ═══════════════════════════════════════════════════════════════

function Section({ title, children }: { title: string; children: React.ReactNode }) {
    return (
        <div className="py-4 first:pt-2 border-b border-white/5 last:border-0 group">
            <div className="flex items-center gap-2 mb-4 px-2">
                <div className="w-1 h-1 rounded-full bg-slate-700 group-hover:bg-cyan-500/50 transition-colors" />
                <div className="text-[9px] font-mono text-slate-500 uppercase tracking-[0.2em]">{title}</div>
            </div>
            <div className="space-y-4 px-3">{children}</div>
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
// ENGINEERING CALCULATORS
// ═══════════════════════════════════════════════════════════════

function GearCalculator({ geom }: { geom: GearGeometry }) {
    const m = (geom as any).module;
    const z = (geom as any).teeth;
    const phi = 20 * (Math.PI / 180); // Default 20deg
    
    const d = m * z;
    const da = d + 2 * m;
    const df = d - 2.5 * m;
    const db = d * Math.cos(phi);

    return (
        <div className="p-2 rounded bg-amber-500/5 border border-amber-500/10 space-y-1">
            <div className="text-[10px] font-bold text-amber-400 mb-1 border-b border-amber-500/10 pb-0.5 uppercase tracking-wider">Gear Analysis</div>
            <div className="flex justify-between text-[9px] font-mono text-gray-400">
                <span>Pitch Diam (d):</span>
                <span className="text-amber-200">{d.toFixed(2)}mm</span>
            </div>
            <div className="flex justify-between text-[9px] font-mono text-gray-400">
                <span>Addendum (da):</span>
                <span className="text-amber-200">{da.toFixed(2)}mm</span>
            </div>
            <div className="flex justify-between text-[9px] font-mono text-gray-400">
                <span>Dedendum (df):</span>
                <span className="text-amber-200">{df.toFixed(2)}mm</span>
            </div>
            <div className="flex justify-between text-[9px] font-mono text-gray-400">
                <span>Base Circle (db):</span>
                <span className="text-amber-200">{db.toFixed(2)}mm</span>
            </div>
        </div>
    );
}

function BeltCalculator({ geom }: { geom: BeltPulleyGeometry }) {
    const { center1: c1, center2: c2, radius1: r1, radius2: r2, beltType } = geom;
    const dx = c2.x - c1.x;
    const dy = c2.y - c1.y;
    const d = Math.sqrt(dx * dx + dy * dy);
    
    let beltLength = 0;
    if (beltType === 'OPEN') {
        const theta = Math.acos((r1 - r2) / d);
        beltLength = 2 * d * Math.sin(theta) + 
                     Math.PI * (r1 + r2) + 
                     2 * (r1 - r2) * Math.asin((r1 - r2) / d);
    } else {
        const crossAngle = Math.asin((r1 + r2) / d);
        beltLength = 2 * d * Math.cos(crossAngle) + 
                     (r1 + r2) * (Math.PI + 2 * crossAngle);
    }

    return (
        <div className="p-2 rounded bg-green-500/5 border border-green-500/10 space-y-1">
            <div className="text-[10px] font-bold text-green-400 mb-1 border-b border-green-500/10 pb-0.5 uppercase tracking-wider">Belt Analysis</div>
            <div className="flex justify-between text-[9px] font-mono text-gray-400">
                <span>Center Dist:</span>
                <span className="text-green-200">{d.toFixed(2)}mm</span>
            </div>
            <div className="flex justify-between text-[9px] font-mono text-gray-400">
                <span>Belt Length:</span>
                <span className="text-green-200">{beltLength.toFixed(2)}mm</span>
            </div>
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
// GEOMETRY EDITOR — Per Type
// ═══════════════════════════════════════════════════════════════

function GeometryEditor({ entity, updateEntity }: { entity: CadEntity; updateEntity: (id: string, data: any) => void }) {
    const language = useI18nStore((s) => s.language);
    const geom = entity.geometry;

    const update = useCallback((patch: any) => {
        updateEntity(entity.id, { geometry: { ...geom, ...patch } });
    }, [entity.id, geom, updateEntity]);

    switch (geom.type) {
        case 'LINE':
            return (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <PropInput label="Start X" value={geom.start.x} onChange={v => update({ start: { ...geom.start, x: v } })} />
                    <PropInput label="Start Y" value={geom.start.y} onChange={v => update({ start: { ...geom.start, y: v } })} />
                    <PropInput label="End X" value={geom.end.x} onChange={v => update({ end: { ...geom.end, x: v } })} />
                    <PropInput label="End Y" value={geom.end.y} onChange={v => update({ end: { ...geom.end, y: v } })} />
                </div>
            );

        case 'CIRCLE':
            return (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <PropInput label="Center X" value={geom.center.x} onChange={v => update({ center: { ...geom.center, x: v } })} />
                    <PropInput label="Center Y" value={geom.center.y} onChange={v => update({ center: { ...geom.center, y: v } })} />
                    <div className="col-span-2">
                        <PropInput label="Radius" value={geom.radius} onChange={v => update({ radius: v })} />
                    </div>
                </div>
            );

        case 'ARC':
            return (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <PropInput label="Center X" value={geom.center.x} onChange={v => update({ center: { ...geom.center, x: v } })} />
                    <PropInput label="Center Y" value={geom.center.y} onChange={v => update({ center: { ...geom.center, y: v } })} />
                    <div className="col-span-2">
                        <PropInput label="Radius" value={geom.radius} onChange={v => update({ radius: v })} />
                    </div>
                    <PropInput label="Start°" value={toDeg(geom.startAngle)} onChange={v => update({ startAngle: toRad(v) })} />
                    <PropInput label="End°" value={toDeg(geom.endAngle)} onChange={v => update({ endAngle: toRad(v) })} />
                </div>
            );

        case 'POLYLINE':
            return (
                <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                        <span className="text-[10px] text-gray-500">Vertices: {geom.vertices.length}</span>
                        <button
                            onClick={() => update({ closed: !geom.closed })}
                            className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${geom.closed
                                ? 'bg-cyan-500/10 border-cyan-500/30 text-cyan-400'
                                : 'bg-gray-500/10 border-gray-500/30 text-gray-400'
                                }`}
                        >
                            {geom.closed ? 'Closed' : 'Open'}
                        </button>
                    </div>
                    <div className="max-h-[200px] overflow-y-auto space-y-1">
                        {geom.vertices.map((v: Point, i: number) => (
                            <div key={i} className="grid grid-cols-2 gap-x-2 gap-y-1">
                                <PropInput
                                    label={`V${i} X`}
                                    value={v.x}
                                    onChange={val => {
                                        const verts = [...geom.vertices];
                                        verts[i] = { ...verts[i], x: val };
                                        update({ vertices: verts });
                                    }}
                                />
                                <PropInput
                                    label={`V${i} Y`}
                                    value={v.y}
                                    onChange={val => {
                                        const verts = [...geom.vertices];
                                        verts[i] = { ...verts[i], y: val };
                                        update({ vertices: verts });
                                    }}
                                />
                            </div>
                        ))}
                    </div>
                </div>
            );

        case 'DIMENSION':
            return (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <PropInput label="P1 X" value={geom.start?.x ?? 0} onChange={v => update({ start: { ...(geom.start || {}), x: v } })} />
                    <PropInput label="P1 Y" value={geom.start?.y ?? 0} onChange={v => update({ start: { ...(geom.start || {}), y: v } })} />
                    <PropInput label="P2 X" value={geom.end?.x ?? 0} onChange={v => update({ end: { ...(geom.end || {}), x: v } })} />
                    <PropInput label="P2 Y" value={geom.end?.y ?? 0} onChange={v => update({ end: { ...(geom.end || {}), y: v } })} />
                    <div className="col-span-2">
                        <PropInput label="Value" value={geom.value ?? 0} onChange={v => update({ value: v })} />
                    </div>
                </div>
            );

        case 'RECTANGLE':
            return (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <PropInput label="Center X" value={(geom as any).center.x} onChange={v => update({ center: { ...(geom as any).center, x: v } })} />
                    <PropInput label="Center Y" value={(geom as any).center.y} onChange={v => update({ center: { ...(geom as any).center, y: v } })} />
                    <PropInput label="Width" value={(geom as any).width} onChange={v => update({ width: v })} />
                    <PropInput label="Height" value={(geom as any).height} onChange={v => update({ height: v })} />
                    <div className="col-span-2">
                        <PropInput label="Rotation°" value={toDeg((geom as any).rotation || 0)} onChange={v => update({ rotation: toRad(v) })} />
                    </div>
                </div>
            );

        case 'HEXAGON':
            return (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <PropInput label="Center X" value={(geom as any).center.x} onChange={v => update({ center: { ...(geom as any).center, x: v } })} />
                    <PropInput label="Center Y" value={(geom as any).center.y} onChange={v => update({ center: { ...(geom as any).center, y: v } })} />
                    <PropInput label="Radius" value={(geom as any).radius} onChange={v => update({ radius: v })} />
                    <PropInput label="Rotation°" value={toDeg((geom as any).rotation || 0)} onChange={v => update({ rotation: toRad(v) })} />
                </div>
            );

        case 'GEAR':
            return (
                <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                        <PropInput label="Module" value={(geom as any).module} onChange={v => update({ module: v })} />
                        <PropInput label="Teeth" value={(geom as any).teeth} onChange={v => update({ teeth: Math.round(v) })} />
                        <PropInput label="Rotation°" value={toDeg((geom as any).rotation || 0)} onChange={v => update({ rotation: toRad(v) })} />
                        <PropInput label="Center X" value={(geom as any).center.x} onChange={v => update({ center: { ...(geom as any).center, x: v } })} />
                        <PropInput label="Center Y" value={(geom as any).center.y} onChange={v => update({ center: { ...(geom as any).center, y: v } })} />
                    </div>
                    <GearCalculator geom={geom as any} />
                </div>
            );

        case 'FASTENER':
            return (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <PropInput label="X" value={(geom as any).origin.x} onChange={v => update({ origin: { ...(geom as any).origin, x: v } })} />
                    <PropInput label="Y" value={(geom as any).origin.y} onChange={v => update({ origin: { ...(geom as any).origin, y: v } })} />
                    <PropInput label="Diameter" value={(geom as any).diameter} onChange={v => update({ diameter: v })} />
                    <PropInput label="Pitch" value={(geom as any).pitch} onChange={v => update({ pitch: v })} />
                    {(geom as any).fastenerType === 'BOLT' && (
                        <div className="col-span-2">
                            <PropInput label="Length" value={(geom as any).length} onChange={v => update({ length: v })} />
                        </div>
                    )}
                </div>
            );

        case 'BELT_PULLEY':
            return (
                <div className="space-y-3">
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                        <PropInput label="R1" value={(geom as any).radius1} onChange={v => update({ radius1: v })} />
                        <PropInput label="R2" value={(geom as any).radius2} onChange={v => update({ radius2: v })} />
                        <div className="col-span-2">
                            <select 
                                value={(geom as any).beltType} 
                                onChange={e => update({ beltType: e.target.value })}
                                className="w-full text-[10px] bg-gray-900 border border-gray-700 rounded px-1 py-1"
                            >
                                <option value="OPEN">Open Belt</option>
                                <option value="CROSSED">Crossed Belt</option>
                            </select>
                        </div>
                    </div>
                    <BeltCalculator geom={geom as any} />
                </div>
            );

        case 'PLANETARY_GEAR':
            return (
                <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                        <PropInput label="Module" value={(geom as any).module} onChange={v => update({ module: v })} />
                        <PropInput label="Sun Z" value={(geom as any).sunTeeth} onChange={v => update({ sunTeeth: Math.round(v) })} />
                        <PropInput label="Planet Z" value={(geom as any).planetTeeth} onChange={v => update({ planetTeeth: Math.round(v) })} />
                        <PropInput label="Count" value={(geom as any).planetCount} onChange={v => update({ planetCount: Math.round(v) })} />
                    </div>
                    <div className="p-2 rounded bg-blue-500/10 border border-blue-500/20">
                        <div className="flex justify-between text-[9px] font-mono text-blue-300">
                            <span>Ring Teeth (Z):</span>
                            <span>{(geom as any).sunTeeth + 2 * (geom as any).planetTeeth}</span>
                        </div>
                        <div className="flex justify-between text-[9px] font-mono text-blue-300 mt-1">
                            <span>Ratio (1:N):</span>
                            <span>{(1 + (geom as any).sunTeeth / (geom as any).sunTeeth + 2 * (geom as any).planetTeeth).toFixed(2)}</span>
                        </div>
                    </div>
                </div>
            );

        case 'SPROCKET': {
            const z = (geom as any).teeth || 19;
            const p = (geom as any).pitch || 12.7;
            const dp = p / Math.sin(Math.PI / Math.max(6, z));
            return (
                <div className="space-y-2">
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                        <PropInput label="Teeth (z)" value={z} onChange={v => update({ teeth: Math.max(6, Math.round(v)) })} />
                        <PropInput label="Pitch (p)" value={p} onChange={v => update({ pitch: v })} />
                        <PropInput label="Roller (d1)" value={(geom as any).rollerDiameter || 8.51} onChange={v => update({ rollerDiameter: v })} />
                        <PropInput label="Bore Dia" value={(geom as any).boreDiameter || 20} onChange={v => update({ boreDiameter: v })} />
                    </div>
                    <div className="p-2 rounded bg-cyan-500/10 border border-cyan-500/20 text-[9px] font-mono text-cyan-300">
                        <div className="flex justify-between">
                            <span>Pitch Dia (d):</span>
                            <span>{dp.toFixed(2)} mm</span>
                        </div>
                        <div className="flex justify-between mt-1">
                            <span>Standard:</span>
                            <span>ISO 606 / DIN 8187</span>
                        </div>
                    </div>
                </div>
            );
        }

        case 'TEXT':
            return (
                <div className="space-y-2">
                    <div>
                        <label className="text-[10px] text-gray-500 block mb-1">{t12(language, 'Note / text content', 'Not / Metin İçeriği')}</label>
                        <textarea
                            value={(geom as any).content || ''}
                            onChange={e => update({ content: e.target.value })}
                            rows={2}
                            className="w-full bg-[var(--bg-1)] border border-cyan-900/40 rounded px-2 py-1 text-cyan-300 text-[11px] font-mono outline-none resize-none focus:border-cyan-400"
                        />
                    </div>
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                        <PropInput label="X Konumu" value={(geom as any).position?.x ?? 0} onChange={v => update({ position: { ...((geom as any).position || {}), x: v } })} />
                        <PropInput label="Y Konumu" value={(geom as any).position?.y ?? 0} onChange={v => update({ position: { ...((geom as any).position || {}), y: v } })} />
                        <PropInput label={t12(language, 'Text size', 'Yazı Boyutu')} value={(geom as any).fontSize || 14} onChange={v => update({ fontSize: v })} />
                        <PropInput label={t12(language, 'Rotation angle°', 'Dönme Açısı°')} value={toDeg((geom as any).rotation || 0)} onChange={v => update({ rotation: toRad(v) })} />
                    </div>
                    <div className="flex items-center gap-2 pt-1">
                        <button
                            type="button"
                            onClick={() => update({ bold: !(geom as any).bold })}
                            className={`px-2 py-0.5 rounded text-[10px] font-bold border transition-colors ${(geom as any).bold ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300' : 'bg-white/5 border-white/10 text-gray-400'}`}
                        >
                            {t12(language, 'B (bold)', 'B (Kalın)')}
                        </button>
                        <button
                            type="button"
                            onClick={() => update({ italic: !(geom as any).italic })}
                            className={`px-2 py-0.5 rounded text-[10px] italic border transition-colors ${(geom as any).italic ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300' : 'bg-white/5 border-white/10 text-gray-400'}`}
                        >
                            {t12(language, 'I (italic)', 'I (İtalik)')}
                        </button>
                    </div>
                </div>
            );

        case 'LEADER':
            return (
                <div className="space-y-2">
                    <div>
                        <label className="text-[10px] text-gray-500 block mb-1">Lider Notu</label>
                        <input
                            type="text"
                            value={(geom as any).text || ''}
                            onChange={e => update({ text: e.target.value })}
                            className="w-full bg-[var(--bg-1)] border border-cyan-900/40 rounded px-2 py-1 text-cyan-300 text-[11px] font-mono outline-none focus:border-cyan-400"
                        />
                    </div>
                    <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                        <PropInput label="Ok X" value={(geom as any).start?.x ?? 0} onChange={v => update({ start: { ...((geom as any).start || {}), x: v } })} />
                        <PropInput label="Ok Y" value={(geom as any).start?.y ?? 0} onChange={v => update({ start: { ...((geom as any).start || {}), y: v } })} />
                        <PropInput label="Not X" value={(geom as any).end?.x ?? 0} onChange={v => update({ end: { ...((geom as any).end || {}), x: v } })} />
                        <PropInput label="Not Y" value={(geom as any).end?.y ?? 0} onChange={v => update({ end: { ...((geom as any).end || {}), y: v } })} />
                    </div>
                </div>
            );

        case 'ELLIPSE':
            return (
                <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                    <PropInput label="Merkez X" value={(geom as any).center?.x ?? 0} onChange={v => update({ center: { ...((geom as any).center || {}), x: v } })} />
                    <PropInput label="Merkez Y" value={(geom as any).center?.y ?? 0} onChange={v => update({ center: { ...((geom as any).center || {}), y: v } })} />
                    <PropInput label="Eksen 1 (Rx)" value={(geom as any).radiusX || 10} onChange={v => update({ radiusX: v })} />
                    <PropInput label="Eksen 2 (Ry)" value={(geom as any).radiusY || 10} onChange={v => update({ radiusY: v })} />
                    <div className="col-span-2">
                        <PropInput label={t12(language, 'Rotation angle°', 'Dönme Açısı°')} value={toDeg((geom as any).rotation || 0)} onChange={v => update({ rotation: toRad(v) })} />
                    </div>
                </div>
            );

        case 'SPLINE':
            return (
                <div className="space-y-2">
                    <div className="flex items-center justify-between text-[11px] text-gray-300">
                        <span>{t12(language, 'Control point:', 'Kontrol Noktası:')}</span>
                        <span className="font-mono text-cyan-400 font-bold">{(geom as any).controlPoints?.length ?? 0} Nokta</span>
                    </div>
                    <div className="flex items-center gap-2">
                        <label className="text-[10px] text-gray-500 w-16">{t12(language, 'Closed curve', 'Kapalı Eğri')}</label>
                        <button
                            type="button"
                            onClick={() => update({ closed: !(geom as any).closed })}
                            className={`px-2 py-0.5 rounded text-[10px] font-mono border transition-colors ${(geom as any).closed ? 'bg-cyan-500/20 border-cyan-400 text-cyan-300' : 'bg-white/5 border-white/10 text-gray-400'}`}
                        >
                            {(geom as any).closed ? 'KAPALI' : 'AÇIK'}
                        </button>
                    </div>
                </div>
            );

        case 'HATCH':
            return (
                <div className="space-y-2">
                    <div>
                        <label className="text-[10px] text-gray-500 block mb-1">Tarama Deseni</label>
                        <select
                            value={(geom as any).pattern || 'ANSI31'}
                            onChange={e => update({ pattern: e.target.value })}
                            className="w-full bg-[var(--bg-1)] border border-cyan-900/40 rounded px-2 py-1 text-gray-300 text-[11px]"
                        >
                            <option value="ANSI31">{t12(language, 'ANSI31 (45° hatch)', 'ANSI31 (45° Çizgili)')}</option>
                            <option value="SOLID">Dolu (Solid)</option>
                            <option value="CROSS">{t12(language, 'Cross', 'Çapraz (Cross)')}</option>
                            <option value="HONEYCOMB">Petek (Honeycomb)</option>
                        </select>
                    </div>
                    <div className="flex justify-between text-[10px] text-gray-400">
                        <span>{t12(language, 'Boundary points:', 'Sınır Noktaları:')}</span>
                        <span className="font-mono text-cyan-400">{(geom as any).boundaryVertices?.length ?? 0} Nokta</span>
                    </div>
                </div>
            );

        default:
            return <div className="text-[10px] text-gray-500 italic">No editable properties</div>;
    }
}

// ═══════════════════════════════════════════════════════════════
// COMPUTED PROPERTIES — Read-only
// ═══════════════════════════════════════════════════════════════

function ComputedProperties({ entity }: { entity: CadEntity }) {
    const geom = entity.geometry;

    const props: { label: string; value: string }[] = [];

    if (geom.type === 'LINE') {
        const len = distance(geom.start, geom.end);
        const angle = Math.atan2(geom.end.y - geom.start.y, geom.end.x - geom.start.x) * 180 / Math.PI;
        props.push({ label: 'Length', value: len.toFixed(3) });
        props.push({ label: 'Angle', value: `${angle.toFixed(1)}°` });
    } else if (geom.type === 'CIRCLE') {
        props.push({ label: 'Diameter', value: (geom.radius * 2).toFixed(3) });
        props.push({ label: 'Circumf.', value: (2 * Math.PI * geom.radius).toFixed(3) });
        props.push({ label: 'Area', value: (Math.PI * geom.radius ** 2).toFixed(3) });
    } else if (geom.type === 'ARC') {
        const sweep = Math.abs(geom.endAngle - geom.startAngle);
        const arcLen = geom.radius * sweep;
        props.push({ label: 'Arc Len.', value: arcLen.toFixed(3) });
        props.push({ label: 'Sweep', value: `${toDeg(sweep).toFixed(1)}°` });
    } else if (geom.type === 'POLYLINE') {
        let len = 0;
        for (let i = 0; i < geom.vertices.length - 1; i++) {
            len += distance(geom.vertices[i], geom.vertices[i + 1]);
        }
        if (geom.closed && geom.vertices.length > 1) {
            len += distance(geom.vertices[geom.vertices.length - 1], geom.vertices[0]);
        }
        props.push({ label: 'Perimeter', value: len.toFixed(3) });
        props.push({ label: 'Segments', value: String(geom.vertices.length - 1) });
    } else if (geom.type === 'DIMENSION') {
        const val = geom.value ?? (geom.start && geom.end ? distance(geom.start, geom.end) : 0);
        props.push({ label: 'Dim Value', value: val.toFixed(3) });
    } else if (geom.type === 'RECTANGLE') {
        const g = geom as any;
        props.push({ label: 'Width', value: g.width.toFixed(3) });
        props.push({ label: 'Height', value: g.height.toFixed(3) });
        props.push({ label: 'Area', value: (g.width * g.height).toFixed(3) });
        props.push({ label: 'Perimeter', value: (2 * (g.width + g.height)).toFixed(3) });
    } else if (geom.type === 'HEXAGON') {
        const g = geom as any;
        const area = (3 * Math.sqrt(3) / 2) * g.radius * g.radius;
        const perimeter = 6 * g.radius;
        props.push({ label: 'Radius', value: g.radius.toFixed(3) });
        props.push({ label: 'Area', value: area.toFixed(3) });
        props.push({ label: 'Perimeter', value: perimeter.toFixed(3) });
    } else if (geom.type === 'ELLIPSE') {
        const g = geom as any;
        const rx = g.radiusX || 1;
        const ry = g.radiusY || 1;
        const area = Math.PI * rx * ry;
        // Ramanujan approximation
        const h = ((rx - ry) ** 2) / ((rx + ry) ** 2);
        const perim = Math.PI * (rx + ry) * (1 + (3 * h) / (10 + Math.sqrt(4 - 3 * h)));
        props.push({ label: 'Major Rx', value: rx.toFixed(3) });
        props.push({ label: 'Minor Ry', value: ry.toFixed(3) });
        props.push({ label: 'Area', value: area.toFixed(3) });
        props.push({ label: 'Perimeter', value: perim.toFixed(3) });
    } else if (geom.type === 'TEXT') {
        const g = geom as any;
        props.push({ label: 'Chars', value: String(g.content?.length || 0) });
        props.push({ label: 'Font Size', value: `${g.fontSize || 14}pt` });
        props.push({ label: 'Style', value: `${g.bold ? 'Bold ' : ''}${g.italic ? 'Italic' : 'Regular'}`.trim() });
    } else if (geom.type === 'LEADER') {
        const g = geom as any;
        const len = g.start && g.end ? distance(g.start, g.end) : 0;
        props.push({ label: 'Leader Len', value: len.toFixed(3) });
        props.push({ label: 'Note Text', value: g.text || '' });
    } else if (geom.type === 'SPLINE') {
        const g = geom as any;
        props.push({ label: 'Control Pts', value: String(g.controlPoints?.length || 0) });
        props.push({ label: 'Closed', value: g.closed ? 'Yes' : 'No' });
    } else if (geom.type === 'HATCH') {
        const g = geom as any;
        props.push({ label: 'Pattern', value: g.pattern || 'ANSI31' });
        props.push({ label: 'Vertices', value: String(g.boundaryVertices?.length || 0) });
    }

    if (props.length === 0) return null;

    return (
        <div className="space-y-1">
            {props.map(p => (
                <div key={p.label} className="flex items-center justify-between">
                    <span className="text-[10px] text-gray-500">{p.label}</span>
                    <span className="text-[11px] font-mono text-cyan-300">{p.value}</span>
                </div>
            ))}
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
// CONSTRAINTS LIST
// ═══════════════════════════════════════════════════════════════

function EntityConstraints({ entity, constraints }: { entity: CadEntity, constraints: any[] }) {
    const entityConstraints = constraints.filter(c => (c.entityIds || []).includes(entity.id));

    if (entityConstraints.length === 0) {
        return <div className="text-[10px] text-gray-500 italic">No constraints applied.</div>;
    }

    return (
        <div className="space-y-1">
            {entityConstraints.map(c => (
                <div key={c.id} className="flex justify-between items-center bg-cyan-900/10 px-2 py-1 rounded border border-cyan-900/20">
                    <span className="text-[10px] font-mono text-cyan-400">{c.type}</span>
                    {c.value !== undefined && (
                        <span className="text-[10px] font-mono text-cyan-200">{c.value.toFixed(2)}</span>
                    )}
                </div>
            ))}
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
// PROP INPUT — Numeric Field
// ═══════════════════════════════════════════════════════════════

function PropInput({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
    return (
        <div className="group/field">
            <div className="flex items-center justify-between mb-1.5 px-1">
                <label className="text-[9px] text-slate-500 font-mono uppercase tracking-widest group-hover/field:text-slate-400 transition-colors">{label}</label>
                <div className="w-1 h-1 rounded-full bg-white/5" />
            </div>
            <input
                type="number"
                value={value.toFixed(2)}
                onChange={(e) => {
                    const v = parseFloat(e.target.value);
                    if (!isNaN(v)) onChange(v);
                }}
                step={0.5}
                className="w-full bg-white/[0.03] border border-white/5 hover:border-white/10 rounded-lg px-3 py-2 text-white text-[11px] font-mono
                           focus:border-cyan-500/30 focus:bg-cyan-500/[0.02] focus:ring-1 focus:ring-cyan-500/10 outline-none transition-all"
            />
        </div>
    );
}

// ═══════════════════════════════════════════════════════════════
// HELPERS
// ═══════════════════════════════════════════════════════════════

// (Utilities defined at top of file)

// ═══════════════════════════════════════════════════════════════
// MODIFIERS EDITOR — Add/Remove Holes, Welds, Milling
// ═══════════════════════════════════════════════════════════════

function ModifiersEditor({ entity, addModifier, removeModifier, updateModifier }: {
    entity: CadEntity;
    addModifier: (entityId: string, modifier: any) => void;
    removeModifier: (entityId: string, index: number) => void;
    updateModifier: (entityId: string, index: number, updates: any) => void;
}) {
    const modifiers = entity.modifiers || [];

    const handleAddHole = () => {
        const geom = entity.geometry as any;
        const cx = geom.center?.x ?? geom.origin?.x ?? geom.start?.x ?? 0;
        const cy = geom.center?.y ?? geom.origin?.y ?? geom.start?.y ?? 0;
        addModifier(entity.id, {
            type: 'HOLE',
            x: cx,
            y: cy,
            diameter: 10,
            depth: 5,
            description: 'Through Hole'
        });
    };

    const handleAddThread = () => {
        const geom = entity.geometry as any;
        const cx = geom.center?.x ?? geom.origin?.x ?? geom.start?.x ?? 0;
        const cy = geom.center?.y ?? geom.origin?.y ?? geom.start?.y ?? 0;
        addModifier(entity.id, {
            type: 'THREADED',
            x: cx,
            y: cy,
            diameter: 8,
            depth: 12,
            description: 'M8x1.25'
        });
    };

    const handleAddWeld = () => {
        const geom = entity.geometry as any;
        const cx = geom.center?.x ?? geom.origin?.x ?? geom.start?.x ?? 0;
        const cy = geom.center?.y ?? geom.origin?.y ?? geom.start?.y ?? 0;
        addModifier(entity.id, {
            type: 'WELDED',
            x: cx,
            y: cy,
            weldSize: 5,
            description: 'Fillet Weld'
        });
    };

    const handleAddMilling = () => {
        const geom = entity.geometry as any;
        const cx = geom.center?.x ?? geom.origin?.x ?? geom.start?.x ?? 0;
        const cy = geom.center?.y ?? geom.origin?.y ?? geom.start?.y ?? 0;
        addModifier(entity.id, {
            type: 'SURFACE_MILLED',
            x: cx,
            y: cy,
            description: 'Surface Finish Ra 1.6'
        });
    };

    const modTypeColors: Record<string, string> = {
        'HOLE': 'text-blue-400 bg-blue-500/10 border-blue-500/20',
        'THREADED': 'text-amber-400 bg-amber-500/10 border-amber-500/20',
        'WELDED': 'text-red-400 bg-red-500/10 border-red-500/20',
        'SURFACE_MILLED': 'text-purple-400 bg-purple-500/10 border-purple-500/20',
    };

    return (
        <div className="space-y-3">
            {/* Existing Modifiers List */}
            {modifiers.length > 0 && (
                <div className="space-y-2">
                    {modifiers.map((mod, idx) => (
                        <div key={idx} className={`p-2 rounded border transition-all ${modTypeColors[mod.type] || 'text-gray-400 bg-gray-500/10 border-gray-500/20'}`}>
                            <div className="flex items-center justify-between mb-2">
                                <span className="text-[10px] font-mono font-bold uppercase tracking-wider">{mod.type.replace('_', ' ')}</span>
                                <button
                                    onClick={() => removeModifier(entity.id, idx)}
                                    className="text-[9px] font-bold px-1.5 py-0.5 rounded bg-red-500/10 text-red-400 hover:bg-red-500/20 transition-colors border border-red-500/20"
                                >
                                    REMOVE
                                </button>
                            </div>
                            
                            <div className="grid grid-cols-2 gap-x-2 gap-y-1.5">
                                <PropInput label="X" value={mod.x ?? 0} onChange={v => updateModifier(entity.id, idx, { x: v })} />
                                <PropInput label="Y" value={mod.y ?? 0} onChange={v => updateModifier(entity.id, idx, { y: v })} />
                                {mod.diameter !== undefined && (
                                    <PropInput label="Diam." value={mod.diameter} onChange={v => updateModifier(entity.id, idx, { diameter: v })} />
                                )}
                                {mod.depth !== undefined && (
                                    <PropInput label="Depth" value={mod.depth} onChange={v => updateModifier(entity.id, idx, { depth: v })} />
                                )}
                                {mod.weldSize !== undefined && (
                                    <PropInput label="Weld Size" value={mod.weldSize} onChange={v => updateModifier(entity.id, idx, { weldSize: v })} />
                                )}
                            </div>
                        </div>
                    ))}
                </div>
            )}
            {modifiers.length === 0 && (
                <div className="text-[10px] text-gray-500 italic">No modifiers applied.</div>
            )}


            {/* Add Modifier Buttons */}
            <div className="grid grid-cols-2 gap-1.5">
                <button onClick={handleAddHole} className="px-2 py-1.5 rounded text-[9px] font-mono uppercase tracking-wider bg-blue-500/10 text-blue-400 border border-blue-500/20 hover:bg-blue-500/20 transition-colors">
                    + Hole
                </button>
                <button onClick={handleAddThread} className="px-2 py-1.5 rounded text-[9px] font-mono uppercase tracking-wider bg-amber-500/10 text-amber-400 border border-amber-500/20 hover:bg-amber-500/20 transition-colors">
                    + Thread
                </button>
                <button onClick={handleAddWeld} className="px-2 py-1.5 rounded text-[9px] font-mono uppercase tracking-wider bg-red-500/10 text-red-400 border border-red-500/20 hover:bg-red-500/20 transition-colors">
                    + Weld
                </button>
                <button onClick={handleAddMilling} className="px-2 py-1.5 rounded text-[9px] font-mono uppercase tracking-wider bg-purple-500/10 text-purple-400 border border-purple-500/20 hover:bg-purple-500/20 transition-colors">
                    + Mill Surface
                </button>
            </div>
        </div>
    );
}
