'use client';

/**
 * WELD EDITOR inspector — the right panel of Weld Studio.
 *
 * Works like the Part editor: select a weld bead or a member (in the tree or the 3D view)
 * and edit it here with live 3D preview. Weld beads get identity / filler, joint type, side,
 * size ↔ throat, length, groove and intermittent data, ISO 4063 process and position;
 * members get the same identity, dimension and transform cards as the Part editor
 * (shared components from ../inspector/InspectorControls).
 *
 * Engineering values come from weldmentEngine (ISO 2553:2019, EN 1993-1-8:2005, EN 1011-1:2009);
 * this file renders and dispatches only.
 */

import React, { useMemo } from 'react';
import { Copy, Trash2, Pencil, Crosshair, Flame, Box } from 'lucide-react';
import { useDesignStore, type DesignPart } from '../designStore';
import { t12, t12f } from '@/locales/t12';
import type { Language } from '@/store/i18nStore';
import type { WeldBead, WeldFillerWire, WeldJointType, WeldProcess, WeldSide } from './weldmentTypes';
import { calculateWeldProperties, detectWeldableJoint, WELD_LIMITS } from './weldmentEngine';
import { liveJoint } from './weldJoint';
import {
  InspectorCard,
  MiniButton,
  ParamStepper,
  PartParamsEditor,
  QuickEdgeBar,
  TransformFields,
  SegmentedChoice,
  STUDIO_MATERIALS,
  PART_COLOR_SWATCHES,
} from '../inspector/InspectorControls';

export type WeldInspectorTab = 'all' | 'dims' | 'transform' | 'report';

const inputCls =
  'w-full bg-[var(--bg-1)] border border-[var(--line)] rounded px-2 py-1 text-[10px] text-[var(--ink)] focus:outline-none focus:border-[var(--cyan)]';

export const FILLER_WIRES: { id: WeldFillerWire; label: string }[] = [
  { id: 'ER70S-6', label: 'ER70S-6 · Steel MAG (EN ISO 14341)' },
  { id: 'E7018', label: 'E7018 · Low-hydrogen electrode (AWS A5.1)' },
  { id: 'AlSi5_4043', label: 'AlSi5 / ER4043 · 6000-series Al' },
  { id: 'AlMg5_5356', label: 'AlMg5 / ER5356 · Marine Al' },
  { id: 'ER308L', label: 'ER308L · Austenitic stainless' },
];

/** Bead tints for the 3D scene (material colours, not UI colours). */
const BEAD_SWATCHES = ['#f59e0b', '#ea580c', '#cbd5e1', '#94a3b8', '#38bdf8'];

/* ─────────────────────────── Weld bead ─────────────────────────── */

export function WeldBeadInspector({
  bead,
  parts,
  language,
  tab,
  onPing,
}: {
  bead: WeldBead;
  parts: DesignPart[];
  language: Language;
  tab: WeldInspectorTab;
  onPing: (msg: string) => void;
}) {
  const tt = (en: string, tr: string) => t12(language, en, tr);
  const editWeldBead = useDesignStore((s) => s.editWeldBead);
  const setWeldBeadTransform = useDesignStore((s) => s.setWeldBeadTransform);
  const duplicateWeldBead = useDesignStore((s) => s.duplicateWeldBead);
  const removeWeldBead = useDesignStore((s) => s.removeWeldBead);
  const removeWeldBeadFeature = useDesignStore((s) => s.removeWeldBeadFeature);
  const report = useMemo(() => calculateWeldProperties(bead), [bead]);
  const partA = parts.find((p) => p.id === bead.partAId);
  const partB = parts.find((p) => p.id === bead.partBId);
  const live = useMemo(
    () => (bead.joint && partA ? liveJoint(bead.joint, partA, partB) : null),
    [bead.joint, partA, partB],
  );
  const jointLen = live ? Math.round(live.lengthMm * 10) / 10 : null;

  const edit = (patch: Partial<WeldBead>) => editWeldBead(bead.id, patch);
  const isFilletLike = bead.type === 'fillet' || bead.type === 'seam';
  const isGroove = bead.type === 'butt' || bead.type === 'bevel';
  const show = (t: WeldInspectorTab) => tab === 'all' || tab === t;

  const typeOptions: { value: WeldJointType; label: string; title: string }[] = [
    { value: 'fillet', label: tt('Fillet', 'Köşe'), title: 'ISO 2553 ◺ fillet weld' },
    { value: 'butt', label: tt('Butt V', 'Alın V'), title: 'ISO 2553 V butt weld' },
    { value: 'bevel', label: tt('Bevel', 'Yarım V'), title: 'ISO 2553 single-bevel butt weld' },
    { value: 'seam', label: tt('Seam', 'Dikiş'), title: 'ISO 2553 seam weld' },
    { value: 'plug', label: tt('Plug', 'Tapa'), title: 'ISO 2553 plug / slot weld' },
  ];
  const sideOptions: { value: WeldSide; label: string; title: string }[] = [
    { value: 'arrow', label: tt('Arrow side', 'Ok tarafı'), title: 'ISO 2553 §8 — weld on the arrow side' },
    { value: 'other', label: tt('Other side', 'Karşı taraf'), title: 'ISO 2553 §8 — weld on the other side' },
    { value: 'both', label: tt('Both sides', 'Çift taraf'), title: 'ISO 2553 §8 — symmetrical weld on both sides' },
  ];
  const processOptions: { value: WeldProcess; label: string; title: string }[] = [
    { value: '135', label: '135 MAG', title: 'ISO 4063 135 — metal active gas' },
    { value: '131', label: '131 MIG', title: 'ISO 4063 131 — metal inert gas' },
    { value: '141', label: '141 TIG', title: 'ISO 4063 141 — tungsten inert gas' },
    { value: '111', label: '111 MMA', title: 'ISO 4063 111 — manual metal arc' },
    { value: '121', label: '121 SAW', title: 'ISO 4063 121 — submerged arc' },
  ];

  const snapToJoint = () => {
    const a = parts.find((p) => p.id === bead.partAId);
    const b = parts.find((p) => p.id === bead.partBId);
    const joint = a && b && a.id !== b.id ? detectWeldableJoint(a, b) : null;
    if (!joint) {
      onPing(tt('Pick two different members first', 'Önce iki farklı parça seçin'));
      return;
    }
    setWeldBeadTransform(bead.id, { position: joint.position, rotation: joint.rotation });
    edit({ lengthMm: joint.lengthMm });
    onPing(tt('Bead snapped to the joint seam', 'Dikiş birleşim hattına oturtuldu'));
  };

  const features = [
    ...(bead.cuts || []).map((c) => ({ kind: 'cut' as const, id: c.id, label: `${tt('Cut', 'Kesim')} ${c.type}` })),
    ...(bead.holes || []).map((h) => ({ kind: 'hole' as const, id: h.id, label: `${tt('Hole', 'Delik')} ${h.size} (${h.type})` })),
  ];

  return (
    <div className="space-y-3" data-testid="weld-inspector">
      {show('dims') && (
        <InspectorCard
          title={tt('1. IDENTITY & FILLER', '1. KİMLİK & DOLGU TELİ')}
          right={
            <>
              <MiniButton testId="weld-clone" onClick={() => duplicateWeldBead(bead.id)} title={tt('Duplicate weld', 'Kaynağı kopyala')}>
                <Copy size={10} />
                <span>{tt('Clone', 'Kopyala')}</span>
              </MiniButton>
              <MiniButton tone="bad" onClick={() => removeWeldBead(bead.id)} title={tt('Delete weld', 'Kaynağı sil')}>
                <Trash2 size={10} />
              </MiniButton>
            </>
          }
        >
          <input
            type="text"
            aria-label={tt('Weld name', 'Kaynak adı')}
            value={bead.name}
            onChange={(e) => edit({ name: e.target.value })}
            className={`${inputCls} font-bold text-xs`}
          />
          <div className="grid grid-cols-2 gap-1.5">
            {(['partAId', 'partBId'] as const).map((k, i) => (
              <label key={k} className="flex flex-col gap-0.5">
                <span className="text-[8.5px] text-[var(--alu-dim)] uppercase">{i === 0 ? tt('Member A', 'Parça A') : tt('Member B', 'Parça B')}</span>
                <select value={bead[k]} onChange={(e) => edit({ [k]: e.target.value })} className={inputCls}>
                  {parts.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              </label>
            ))}
          </div>
          <select
            aria-label={tt('Filler wire', 'Dolgu teli')}
            value={bead.material}
            onChange={(e) => edit({ material: e.target.value as WeldFillerWire })}
            className={inputCls}
          >
            {FILLER_WIRES.map((w) => (
              <option key={w.id} value={w.id}>
                {w.label}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            {BEAD_SWATCHES.map((col) => (
              <button
                key={col}
                type="button"
                aria-label={col}
                onClick={() => edit({ color: col })}
                style={{ backgroundColor: col }}
                className={`w-4 h-4 rounded-full border cursor-pointer ${bead.color === col ? 'border-[var(--ink)] scale-110' : 'border-transparent'}`}
              />
            ))}
          </div>
        </InspectorCard>
      )}

      {show('dims') && (
        <InspectorCard title={tt('2. WELD TYPE & SIZE (MM)', '2. KAYNAK TİPİ & ÖLÇÜLER (MM)')} testId="weld-size-card">
          <SegmentedChoice testId="weld-type" value={bead.type} options={typeOptions} onChange={(type) => edit({ type })} />
          <SegmentedChoice testId="weld-side" value={bead.side || 'arrow'} options={sideOptions} onChange={(side) => edit({ side })} />

          <ParamStepper
            testId="weld-size"
            label={isFilletLike ? tt('◺ Leg size (z)', '◺ Bacak boyu (z)') : tt('⫽ Penetration (s)', '⫽ Nüfuziyet (s)')}
            value={bead.legSizeMm}
            step={1}
            min={WELD_LIMITS.sizeMm.min}
            max={WELD_LIMITS.sizeMm.max}
            onChange={(legSizeMm) => edit({ legSizeMm })}
          />
          <ParamStepper
            testId="weld-throat"
            label={tt('△ Throat (a)', '△ Boğaz kalınlığı (a)')}
            value={report.throatThicknessMm}
            step={0.5}
            min={1}
            max={isFilletLike ? 35 : WELD_LIMITS.sizeMm.max}
            sliderStep={0.1}
            onChange={(throatThicknessA) => edit({ throatThicknessA })}
          />
          <ParamStepper
            testId="weld-length"
            label={tt('📏 Weld length (L)', '📏 Dikiş boyu (L)')}
            value={bead.lengthMm}
            step={5}
            min={WELD_LIMITS.lengthMm.min}
            max={jointLen ?? Math.max(500, Math.round(bead.lengthMm * 2))}
            sliderStep={1}
            onChange={(lengthMm) => edit({ lengthMm })}
          />

          {isGroove && (
            <>
              <ParamStepper
                label={tt('∠ Groove angle (α)', '∠ Ağız açısı (α)')}
                unit="°"
                value={bead.grooveAngleDeg ?? 60}
                step={5}
                min={WELD_LIMITS.grooveAngleDeg.min}
                max={WELD_LIMITS.grooveAngleDeg.max}
                sliderStep={1}
                onChange={(grooveAngleDeg) => edit({ grooveAngleDeg })}
              />
              <ParamStepper
                label={tt('↔ Root gap (b)', '↔ Kök aralığı (b)')}
                value={bead.rootOpeningMm ?? 2}
                step={0.5}
                min={WELD_LIMITS.rootOpeningMm.min}
                max={WELD_LIMITS.rootOpeningMm.max}
                sliderStep={0.5}
                onChange={(rootOpeningMm) => edit({ rootOpeningMm })}
              />
            </>
          )}

          <label className="flex items-center gap-1.5 text-[9.5px] text-[var(--alu)] cursor-pointer pt-1">
            <input
              type="checkbox"
              checked={!!bead.intermittent}
              onChange={(e) => edit({ intermittent: e.target.checked })}
              className="accent-[var(--cyan)]"
            />
            <span>{tt('Intermittent weld  l (e)', 'Kesintili kaynak  l (e)')}</span>
          </label>
          {bead.intermittent && (
            <>
              <ParamStepper
                label={tt('Segment (l)', 'Parça boyu (l)')}
                value={bead.segmentLengthMm ?? 40}
                step={5}
                min={WELD_LIMITS.segmentLengthMm.min}
                max={Math.max(200, bead.lengthMm)}
                sliderStep={1}
                onChange={(segmentLengthMm) => edit({ segmentLengthMm })}
              />
              <ParamStepper
                label={tt('Pitch (e)', 'Hatve (e)')}
                value={bead.pitchMm ?? 80}
                step={5}
                min={WELD_LIMITS.pitchMm.min}
                max={Math.max(300, bead.lengthMm)}
                sliderStep={1}
                onChange={(pitchMm) => edit({ pitchMm })}
              />
            </>
          )}

          {/* Quick throat presets — the weld counterpart of the Part editor's quick edge bar */}
          <div className="pt-1 border-t border-[var(--line)] flex items-center justify-between gap-1.5">
            <span className="text-[9px] text-[var(--alu-dim)] font-bold">{tt('Quick throat:', 'Hızlı boğaz:')}</span>
            <div className="flex items-center gap-1" data-testid="weld-quick-throat">
              {[3, 4, 5, 6, 8].map((a) => (
                <MiniButton key={a} active={Math.abs(report.throatThicknessMm - a) < 0.15} onClick={() => edit({ throatThicknessA: a })}>
                  a{a}
                </MiniButton>
              ))}
            </div>
          </div>
        </InspectorCard>
      )}

      {show('dims') && (
        <InspectorCard title={tt('3. WELDING PROCESS (ISO 4063)', '3. KAYNAK YÖNTEMİ (ISO 4063)')}>
          <SegmentedChoice testId="weld-process" value={bead.process || '135'} options={processOptions} onChange={(process) => edit({ process })} cols={3} />
        </InspectorCard>
      )}

      {show('transform') && bead.joint && (
        <InspectorCard title={tt('4. JOINT (PICKED FACES)', '4. BİRLEŞİM (SEÇİLEN YÜZEYLER)')} testId="weld-joint-card">
          {(
            [
              [tt('Joint', 'Birleşim'), bead.joint.config === 'butt' ? tt('Butt (edge to edge)', 'Alın (kenar kenara)') : bead.joint.config === 'tee' ? tt('T / lap', 'T / bindirme') : tt('Corner', 'Köşe')],
              [tt('Face A', 'Yüzey A'), `${partA?.name ?? '?'}`],
              [tt('Face B', 'Yüzey B'), `${partB?.name ?? '?'}`],
              [tt('Joint line', 'Birleşim çizgisi'), `${jointLen ?? '—'} mm`],
              ...(bead.joint.rootGapMm !== undefined ? [[tt('Measured root gap', 'Ölçülen kök aralığı'), `${bead.joint.rootGapMm} mm`] as const] : []),
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex items-center justify-between gap-2 text-[9.5px] text-[var(--alu-dim)]">
              <span>{k}</span>
              <span className="font-bold text-[var(--ink)] truncate">{v}</span>
            </div>
          ))}
          <div className={`text-[9.5px] font-bold ${live?.attached ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}`} data-testid="weld-joint-status">
            {live?.attached
              ? tt('✓ Follows the members — move them with Mate', '✓ Parçalarla birlikte hareket eder — konum için İlişki (Mate) kullanın')
              : tt('Faces no longer meet: re-position the members or re-pick the faces', 'Yüzeyler artık birleşmiyor: parçaları yeniden konumlayın veya yüzeyleri yeniden seçin')}
          </div>
        </InspectorCard>
      )}

      {show('transform') && !bead.joint && (
        <InspectorCard
          title={tt('4. 3D POSITION & ROTATION', '4. 3D KONUM & DÖNDÜRME')}
          right={
            <>
              <MiniButton tone="ok" onClick={snapToJoint} title={tt('Place on the seam between member A and B', 'A ve B parçalarının birleşim hattına yerleştir')}>
                <Crosshair size={10} />
                <span>{tt('Snap to joint', 'Birleşime oturt')}</span>
              </MiniButton>
              <MiniButton onClick={() => setWeldBeadTransform(bead.id, { position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } })}>
                0,0,0
              </MiniButton>
            </>
          }
        >
          <TransformFields position={bead.position} rotation={bead.rotation} onChange={(p) => setWeldBeadTransform(bead.id, p)} />
        </InspectorCard>
      )}

      {show('transform') && features.length > 0 && (
        <InspectorCard title={tt('POST-WELD MACHINING', 'KAYNAK SONRASI İŞLEME')}>
          <div className="space-y-1">
            {features.map((f) => (
              <div key={`${f.kind}-${f.id}`} className="flex items-center justify-between text-[9.5px] text-[var(--alu)] px-1 py-0.5 rounded hover:bg-[var(--bg-2)]">
                <span className="truncate">{f.label}</span>
                <button
                  type="button"
                  onClick={() => removeWeldBeadFeature(bead.id, f.kind, f.id)}
                  className="p-0.5 text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer"
                  title={tt('Remove', 'Kaldır')}
                >
                  <Trash2 size={9} />
                </button>
              </div>
            ))}
          </div>
        </InspectorCard>
      )}

      {show('report') && (
        <InspectorCard
          title={tt('STRENGTH & SIZING · EN 1993-1-8', 'DAYANIM & HESAP · EN 1993-1-8')}
          testId="weld-report"
        >
          {(
            [
              [tt('Throat (a)', 'Boğaz (a)'), `${report.throatThicknessMm} mm`],
              [tt('Deposited length', 'Toplam dikiş boyu'), `${report.totalLengthMm} mm`],
              [tt('Effective length (Leff)', 'Efektif boy (Leff)'), `${Math.round(report.effectiveLengthMm * 10) / 10} mm`],
              [tt('Weld mass', 'Dikiş kütlesi'), `${report.weldMassKg} kg`],
              [tt('Heat input (Q)', 'Isı girdisi (Q)'), `${report.heatInputKjPerMm} kJ/mm`],
              [tt('HAZ width', 'HAZ genişliği'), `~${report.hazWidthMm} mm`],
            ] as const
          ).map(([k, v]) => (
            <div key={k} className="flex items-center justify-between text-[9.5px] text-[var(--alu-dim)]">
              <span>{k}</span>
              <span className="font-bold text-[var(--ink)]">{v}</span>
            </div>
          ))}
          <div className="flex items-center justify-between text-[10px] font-bold p-1 rounded bg-[var(--bg-2)] text-[var(--std)]" data-testid="weld-fwrd">
            <span>{tt('Design resistance Fw,Rd', 'Tasarım dayanımı Fw,Rd')}</span>
            <span>{report.designResistanceKn} kN</span>
          </div>
        </InspectorCard>
      )}
    </div>
  );
}

/* ─────────────────────────── Member / part ─────────────────────────── */

export function MemberInspector({
  part,
  weldBeads,
  language,
  tab,
  onPing,
  onSelectWeld,
}: {
  part: DesignPart;
  weldBeads: WeldBead[];
  language: Language;
  tab: WeldInspectorTab;
  onPing: (msg: string) => void;
  onSelectWeld: (id: string) => void;
}) {
  const isTr = language === 'tr';
  const tt = (en: string, tr: string) => t12(language, en, tr);
  const updatePart = useDesignStore((s) => s.updatePart);
  const updatePartParams = useDesignStore((s) => s.updatePartParams);
  const updateSelectedTransform = useDesignStore((s) => s.updateSelectedTransform);
  const duplicateSelected = useDesignStore((s) => s.duplicateSelected);
  const openPartStudioForPart = useDesignStore((s) => s.openPartStudioForPart);
  const show = (t: WeldInspectorTab) => tab === 'all' || tab === t;
  const fixed = !!(part.grounded || part.locked);
  const attached = weldBeads.filter((w) => w.partAId === part.id || w.partBId === part.id);

  return (
    <div className="space-y-3" data-testid="member-inspector">
      {show('dims') && (
        <InspectorCard
          title={tt('1. IDENTITY & MATERIAL', '1. PARÇA KİMLİĞİ & MALZEME')}
          right={
            <>
              <MiniButton onClick={() => duplicateSelected()} title={tt('Duplicate member', 'Parçayı kopyala')}>
                <Copy size={10} />
                <span>{tt('Clone', 'Kopyala')}</span>
              </MiniButton>
              <MiniButton onClick={() => openPartStudioForPart(part.id)} title={tt('Edit features in Part Modeler', 'Özellikleri Parça Modelleyicide düzenle')}>
                <Pencil size={10} />
                <span>{tt('Part Modeler', 'Parça Modelleyici')}</span>
              </MiniButton>
            </>
          }
        >
          <input
            type="text"
            aria-label={tt('Member name', 'Parça adı')}
            value={part.name}
            onChange={(e) => updatePart(part.id, { name: e.target.value })}
            className={`${inputCls} font-bold text-xs`}
          />
          <select
            value={part.materialId || 'steel-s355'}
            onChange={(e) => {
              const found = STUDIO_MATERIALS.find((m) => m.id === e.target.value);
              updatePart(part.id, { materialId: e.target.value, ...(found ? { color: found.color } : {}) });
            }}
            className={inputCls}
          >
            {STUDIO_MATERIALS.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <div className="flex items-center gap-1">
            {PART_COLOR_SWATCHES.map((col) => (
              <button
                key={col}
                type="button"
                aria-label={col}
                onClick={() => updatePart(part.id, { color: col })}
                style={{ backgroundColor: col }}
                className={`w-4 h-4 rounded-full border cursor-pointer ${part.color === col ? 'border-[var(--ink)] scale-110' : 'border-transparent'}`}
              />
            ))}
          </div>
        </InspectorCard>
      )}

      {show('dims') && (
        <InspectorCard title={tt('2. DIMENSIONS & EDGE MODIFIERS (MM)', '2. ÖLÇÜLER & KENAR PAH/RADYÜS (MM)')} testId="member-dims">
          <PartParamsEditor params={part.params} onChange={(patch) => updatePartParams(part.id, patch)} isTr={isTr} />
          <QuickEdgeBar
            params={part.params}
            onChange={(patch) => updatePartParams(part.id, patch)}
            isTr={isTr}
            onApplied={(r) => onPing(r === 0 ? tt('Sharp edges', 'Keskin kenar') : t12f(language, 'R={r} mm edge fillet', 'R={r} mm kenar radyüsü', { r }))}
          />
        </InspectorCard>
      )}

      {show('transform') && (
        <InspectorCard
          title={tt('3. 3D POSITION & ROTATION', '3. 3D KONUM & DÖNDÜRME')}
          right={
            <MiniButton onClick={() => updateSelectedTransform({ position: { x: 0, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0 } })}>0,0,0</MiniButton>
          }
        >
          {fixed && (
            <div className="text-[9px] text-[var(--warn)]">{tt('Member is grounded / locked', 'Parça sabitlenmiş / kilitli')}</div>
          )}
          <TransformFields position={part.position} rotation={part.rotation} onChange={(p) => updateSelectedTransform(p)} disabled={fixed} />
        </InspectorCard>
      )}

      {(tab === 'all' || tab === 'report') && (
        <InspectorCard title={tt('WELDS ON THIS MEMBER', 'BU PARÇADAKİ KAYNAKLAR')}>
          {attached.length === 0 ? (
            <div className="text-[9.5px] text-[var(--muted)]">{tt('No welds yet', 'Henüz kaynak yok')}</div>
          ) : (
            <div className="space-y-1">
              {attached.map((w) => (
                <button
                  key={w.id}
                  type="button"
                  onClick={() => onSelectWeld(w.id)}
                  className="w-full flex items-center gap-1.5 text-left text-[9.5px] text-[var(--alu)] px-1 py-0.5 rounded hover:bg-[var(--bg-2)] hover:text-[var(--ink)] cursor-pointer"
                >
                  <Flame size={9} className="text-[var(--warn)] shrink-0" />
                  <span className="truncate">{w.name}</span>
                </button>
              ))}
            </div>
          )}
        </InspectorCard>
      )}
    </div>
  );
}

/** Shown when nothing is selected. */
export function InspectorEmptyHint({ language }: { language: Language }) {
  const tt = (en: string, tr: string) => t12(language, en, tr);
  return (
    <div className="p-3 rounded-[var(--radius-s)] border border-dashed border-[var(--line)] text-[10px] text-[var(--alu-dim)] space-y-1.5" data-testid="weld-inspector-empty">
      <div className="flex items-center gap-1.5 text-[var(--ink)] font-bold">
        <Box size={12} className="text-[var(--cyan)]" />
        <span>{tt('Nothing selected', 'Seçim yok')}</span>
      </div>
      <p>{tt('Click a weld bead or a member in the tree or in the 3D view to edit it here.', 'Düzenlemek için ağaçtan veya 3D görünümden bir kaynak dikişine ya da parçaya tıklayın.')}</p>
    </div>
  );
}
