'use client';

/**
 * Shared inspector controls — the building blocks of the right-hand PART EDITOR panel.
 *
 * Extracted from Unified3DStudioV2 so the Part editor and Weld Studio edit objects the same
 * way: card sections, dimension rows (−/+ step, number field, slider), position / rotation
 * fields with +90° shortcuts, and quick edge fillet buttons. UI only — no engineering math.
 */

import React from 'react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { resolvePartMaterial } from '../partMaterial';
import { ENGINEERING_MATERIALS } from '../materialsEngine';


/** Engineering materials offered in the part identity card. Colours are 3D material tints, not UI colours. */
export const STUDIO_MATERIALS = [
  { id: 'al-6061-t6', label: 'EN AW-6061 T6 Aluminum (2.70 g/cm³)', color: '#6b9fff' },
  { id: 'al-7075-t6', label: 'EN AW-7075 T6 Aerospace Alu (2.81 g/cm³)', color: '#22d3ee' },
  { id: 'steel-s355', label: 'EN 10025 S355J2 Structural Steel (7.85 g/cm³)', color: '#94a3b8' },
  { id: 'steel-c45', label: 'EN 10083 C45E / 42CrMo4 Shaft Steel (7.85 g/cm³)', color: '#34d399' },
  { id: 'ss-316l', label: 'AISI 316L Stainless Steel (8.00 g/cm³)', color: '#cbd5e1' },
  { id: 'ti-6al-4v', label: 'Ti-6Al-4V Grade 5 Titanium (4.43 g/cm³)', color: '#c084fc' },
];

/**
 * Material options for a part: the studio list plus the part's own material when it is not in that
 * list (AI parts use ids such as steel-304, brass-c360). The extra label comes from the material
 * catalogue (resolvePartMaterial / MATERIAL_ID_SPECS / canonical inventory); unknown ids are shown
 * as such instead of silently displaying the first entry.
 */
export function studioMaterialOptions(materialId?: string): { id: string; label: string; color?: string }[] {
  if (!materialId || STUDIO_MATERIALS.some((m) => m.id === materialId)) return STUDIO_MATERIALS;
  // same lookup order as the mass totals (calculateAssemblyMassProperties): engine catalogue first
  const eng = ENGINEERING_MATERIALS.find((m) => m.id === materialId);
  const spec = resolvePartMaterial({ materialId });
  const label = eng
    ? `${eng.name} (${eng.density.toFixed(2)} g/cm³)`
    : spec.source === 'materialId'
      ? `${spec.designation} (${spec.density.toFixed(2)} g/cm³)`
      : `${materialId} (?)`;
  return [{ id: materialId, label }, ...STUDIO_MATERIALS];
}

/** Quick 3D body tint swatches (scene material colours). */
export const PART_COLOR_SWATCHES = ['#6b9fff', '#22d3ee', '#34d399', '#fbbf24', '#f97316', '#c084fc', '#f43f5e', '#94a3b8'];

export const PARAM_LABELS: Record<string, { tr: string; en: string; unit: string }> = {
  width: { tr: '↔ Genişlik (W)', en: '↔ Width (W)', unit: 'mm' },
  height: { tr: '↕ Yükseklik (H)', en: '↕ Height (H)', unit: 'mm' },
  depth: { tr: '⤢ Derinlik / Et (D)', en: '⤢ Depth (D)', unit: 'mm' },
  length: { tr: '📏 Boy / Uzunluk (L)', en: '📏 Length (L)', unit: 'mm' },
  diameter: { tr: '⭕ Dış Çap (ØD)', en: '⭕ Diameter (ØD)', unit: 'mm' },
  innerDiameter: { tr: '⭕ İç Delik Çapı (Ød)', en: '⭕ Bore Dia (Ød)', unit: 'mm' },
  outerDiameter: { tr: '⭕ Dış Çap (ØD)', en: '⭕ Outer Dia (ØD)', unit: 'mm' },
  wall: { tr: '⫽ Et Kalınlığı (t)', en: '⫽ Wall Thick (t)', unit: 'mm' },
  thickness: { tr: '⫽ Sac Kalınlığı (t)', en: '⫽ Thickness (t)', unit: 'mm' },
  flangeW: { tr: '↔ Flanş Genişliği (b)', en: '↔ Flange Width (b)', unit: 'mm' },
  webH: { tr: '↕ Gövde Yüksekliği (h)', en: '↕ Web Height (h)', unit: 'mm' },
  flangeT: { tr: '⫽ Flanş Et Kalınlığı (tf)', en: '⫽ Flange Thick (tf)', unit: 'mm' },
  webT: { tr: '⫽ Gövde Et Kalınlığı (tw)', en: '⫽ Web Thick (tw)', unit: 'mm' },
  rootR: { tr: '◜ Köşe Radyüsü (R)', en: '◜ Root Fillet (R)', unit: 'mm' },
  filletR: { tr: '◜ Kenar Yuvarlatma (R)', en: '◜ Edge Fillet (R)', unit: 'mm' },
  chamferD: { tr: '📐 Kenar Pahı (C)', en: '📐 Edge Chamfer (C)', unit: 'mm' },
  extrudeDepth: { tr: '↕ Ekstrüzyon Boyu (L)', en: '↕ Extrude Depth (L)', unit: 'mm' },
  headSize: { tr: '⬡ Anahtar Ağzı (s)', en: '⬡ Hex Across Flats (s)', unit: 'mm' },
  pitch: { tr: '〰 Hatve / Adım (P)', en: '〰 Pitch (P)', unit: 'mm' },
  module: { tr: '⚙️ Dişli Modülü (m)', en: '⚙️ Gear Module (m)', unit: 'mm' },
  teeth: { tr: '⚙️ Diş Sayısı (z)', en: '⚙️ Teeth Count (z)', unit: 'diş' },
};

/** Internal / legacy numeric params that are not user dimensions. */
const HIDDEN_PARAM = (key: string) => key.startsWith('cut') || key === 'hasSurfaceCut' || key === 'sculptVersion';

/** Numeric, user-editable dimension keys of a part's params. */
export function editableParamKeys(params: Record<string, unknown> | undefined): string[] {
  return Object.entries(params || {})
    .filter(([key, val]) => typeof val === 'number' && !HIDDEN_PARAM(key))
    .map(([key]) => key);
}

const round1 = (v: number) => Math.round(v * 10) / 10;

/** A titled section of the inspector (identity, dimensions, transform …). */
export function InspectorCard({
  title,
  right,
  children,
  testId,
}: {
  title: React.ReactNode;
  right?: React.ReactNode;
  children: React.ReactNode;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className="p-2.5 rounded-[var(--radius-s)] bg-[var(--bg-0)] border border-[var(--line)] space-y-2">
      <div className="flex items-center justify-between gap-2">
        <span className="text-[9px] font-bold text-[var(--cyan)] uppercase">{title}</span>
        {right && <div className="flex items-center gap-1">{right}</div>}
      </div>
      {children}
    </div>
  );
}

/** Small secondary button used in card headers. */
export function MiniButton({
  children,
  onClick,
  title,
  active,
  tone,
  testId,
}: {
  children: React.ReactNode;
  onClick: () => void;
  title?: string;
  active?: boolean;
  tone?: 'ok' | 'bad';
  testId?: string;
}) {
  const toneCls = active
    ? 'bg-[var(--bg-3)] border-[var(--cyan)] text-[var(--cyan)]'
    : tone === 'ok'
      ? 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--ok)] hover:border-[var(--ok)]'
      : tone === 'bad'
        ? 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--bad)] hover:border-[var(--bad)]'
        : 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--alu)] hover:text-[var(--ink)] hover:bg-[var(--bg-3)]';
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      title={title}
      className={`px-1.5 py-0.5 rounded border text-[9px] font-bold flex items-center gap-1 cursor-pointer ${toneCls}`}
    >
      {children}
    </button>
  );
}

/**
 * One dimension row: label, −step / number / +step, unit and a slider — the same control
 * the Part editor uses for every parametric dimension.
 */
export function ParamStepper({
  label,
  value,
  onChange,
  unit = 'mm',
  step = 5,
  min = 0.5,
  max,
  sliderStep = 0.5,
  testId,
}: {
  label: React.ReactNode;
  value: number;
  onChange: (v: number) => void;
  unit?: string;
  step?: number;
  min?: number;
  max?: number;
  sliderStep?: number;
  testId?: string;
}) {
  const v = Number(value) || 0;
  const sliderMax = max ?? Math.max(250, Math.round(v * 2.5));
  const clampV = (n: number) => Math.min(max ?? Infinity, Math.max(min, round1(n)));
  return (
    <div data-testid={testId} className="space-y-1 p-1.5 rounded bg-[var(--bg-1)] border border-[var(--line)]">
      <div className="flex items-center justify-between text-[10px]">
        <span className="text-[var(--ink)] font-bold truncate pr-1">{label}</span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            type="button"
            aria-label={`-${step}`}
            onClick={() => onChange(clampV(v - step))}
            className="px-1 rounded bg-[var(--bg-2)] hover:bg-[var(--bg-3)] text-[var(--bad)] text-[9px] font-bold cursor-pointer"
          >
            -{step}
          </button>
          <input
            type="number"
            value={round1(v)}
            step={sliderStep}
            onChange={(e) => {
              const n = Number(e.target.value);
              if (Number.isFinite(n)) onChange(clampV(n));
            }}
            className="w-14 bg-[var(--bg-0)] border border-[var(--line)] rounded px-1.5 py-0.5 text-right text-[var(--cyan)] font-bold text-[10.5px] focus:outline-none focus:border-[var(--cyan)]"
          />
          <button
            type="button"
            aria-label={`+${step}`}
            onClick={() => onChange(clampV(v + step))}
            className="px-1 rounded bg-[var(--bg-2)] hover:bg-[var(--bg-3)] text-[var(--ok)] text-[9px] font-bold cursor-pointer"
          >
            +{step}
          </button>
          <span className="text-[8.5px] text-[var(--alu-dim)]">{unit}</span>
        </div>
      </div>
      <input
        type="range"
        min={min}
        max={sliderMax}
        step={sliderStep}
        value={v}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full h-1.5 accent-[var(--cyan)] cursor-pointer"
      />
    </div>
  );
}

/** All numeric dimensions of a part as ParamStepper rows. */
export function PartParamsEditor({
  params,
  onChange,
  isTr,
}: {
  params: Record<string, unknown> | undefined;
  onChange: (patch: Record<string, number>) => void;
  isTr: boolean;
}) {
  const language = useI18nStore((s) => s.language);
  const keys = editableParamKeys(params);
  if (keys.length === 0) {
    return <div className="text-[9.5px] text-[var(--muted)]">{t12(language, 'No editable dimensions', 'Düzenlenebilir ölçü yok')}</div>;
  }
  return (
    <div className="space-y-2">
      {keys.map((key) => {
        const meta = PARAM_LABELS[key] || { tr: key, en: key, unit: 'mm' };
        return (
          <ParamStepper
            key={key}
            testId={`param-${key}`}
            label={t12(language, meta.en, meta.tr)}
            unit={meta.unit}
            value={Number(params?.[key]) || 0}
            min={key === 'filletR' || key === 'rootR' || key === 'chamferD' ? 0 : 0.5}
            onChange={(v) => onChange({ [key]: v })}
          />
        );
      })}
    </div>
  );
}

/** One-click edge fillet buttons (R0 / R2 / R5 / R10). */
export function QuickEdgeBar({
  params,
  onChange,
  isTr,
  onApplied,
}: {
  params: Record<string, unknown> | undefined;
  onChange: (patch: Record<string, number>) => void;
  isTr: boolean;
  onApplied?: (r: number) => void;
}) {
  const language = useI18nStore((s) => s.language);
  const current = Number(params?.filletR || params?.rootR || 0);
  return (
    <div className="pt-1 border-t border-[var(--line)] flex items-center justify-between gap-1.5">
      <span className="text-[9px] text-[var(--alu-dim)] font-bold">{t12(language, 'Quick Edge:', 'Hızlı Pah / Radyüs:')}</span>
      <div className="flex items-center gap-1">
        {[0, 2, 5, 10].map((r) => (
          <MiniButton
            key={r}
            active={current === r}
            onClick={() => {
              onChange({ filletR: r, rootR: r });
              onApplied?.(r);
            }}
          >
            R{r}
          </MiniButton>
        ))}
      </div>
    </div>
  );
}

type Vec3 = { x: number; y: number; z: number };

/** Position (mm) and rotation (°) fields with +90° shortcuts — the Part editor transform block. */
export function TransformFields({
  position,
  rotation,
  onChange,
  disabled,
}: {
  position: Vec3;
  rotation: Vec3;
  onChange: (patch: { position?: Partial<Vec3>; rotation?: Partial<Vec3> }) => void;
  disabled?: boolean;
}) {
  const field =
    'w-full bg-[var(--bg-1)] border border-[var(--line)] rounded px-1.5 py-1 font-bold text-center focus:outline-none focus:border-[var(--cyan)] disabled:opacity-50';
  return (
    <>
      <div className="grid grid-cols-3 gap-1.5 text-[9.5px]">
        {(['x', 'y', 'z'] as const).map((ax) => (
          <label key={`pos-${ax}`} className="flex flex-col gap-0.5">
            <span className="text-[8.5px] text-[var(--alu-dim)] uppercase">Pos {ax.toUpperCase()} (mm)</span>
            <input
              type="number"
              data-testid={`pos-${ax}`}
              disabled={disabled}
              value={round1(position?.[ax] || 0)}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) onChange({ position: { [ax]: n } });
              }}
              className={`${field} text-[var(--ink)]`}
            />
          </label>
        ))}
      </div>
      <div className="grid grid-cols-3 gap-1.5 text-[9.5px] pt-1">
        {(['x', 'y', 'z'] as const).map((ax) => (
          <div key={`rot-${ax}`} className="flex flex-col gap-0.5">
            <div className="flex items-center justify-between">
              <span className="text-[8.5px] text-[var(--alu-dim)] uppercase">Rot {ax.toUpperCase()} (°)</span>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange({ rotation: { [ax]: ((rotation?.[ax] || 0) + 90) % 360 } })}
                className="text-[8px] text-[var(--cyan)] hover:underline cursor-pointer disabled:opacity-50"
              >
                +90°
              </button>
            </div>
            <input
              type="number"
              data-testid={`rot-${ax}`}
              disabled={disabled}
              value={Math.round(rotation?.[ax] || 0)}
              onChange={(e) => {
                const n = Number(e.target.value);
                if (Number.isFinite(n)) onChange({ rotation: { [ax]: n } });
              }}
              className={`${field} text-[var(--warn)]`}
            />
          </div>
        ))}
      </div>
    </>
  );
}

/** Segmented choice buttons (weld type, side, process …). */
export function SegmentedChoice<V extends string>({
  value,
  options,
  onChange,
  cols,
  testId,
}: {
  value: V;
  options: { value: V; label: React.ReactNode; title?: string }[];
  onChange: (v: V) => void;
  cols?: number;
  testId?: string;
}) {
  return (
    <div data-testid={testId} className="grid gap-1" style={{ gridTemplateColumns: `repeat(${cols ?? options.length}, minmax(0, 1fr))` }}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          title={o.title}
          aria-pressed={value === o.value}
          onClick={() => onChange(o.value)}
          className={`py-1 px-1 rounded text-[9.5px] font-bold cursor-pointer border truncate ${
            value === o.value
              ? 'bg-[var(--cyan)] border-[var(--cyan)] text-[var(--accent-ink)]'
              : 'bg-[var(--bg-1)] border-[var(--line)] text-[var(--alu)] hover:text-[var(--ink)]'
          }`}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
