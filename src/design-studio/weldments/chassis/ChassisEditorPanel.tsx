'use client';

/**
 * Live editor of a chassis in the 3D scene. The main sizes, the section of any
 * part, positions, additions and removals all change the description of the
 * frame; the parts, welds and lists are rebuilt at once. Parts dragged or deleted
 * in the scene are read back into the description.
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, AlignHorizontalDistributeCenter, CheckCircle2, Copy, Download, PencilRuler, Plus, Redo2, RotateCcw, Trash2, Undo2 } from 'lucide-react';
import { useDesignStore } from '../../designStore';
import { downloadFile } from '../../exporter';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { looksLikeRevision, reviseLocally, stripRevisionWord } from '@/engines/cad/designRevision';
import { activateChassis, chassisSource, sendDrawingTo2D } from '@/engines/cad/designProject';
import { drawingFromSource } from '@/engines/cad/Aegis2DLocalGenerators';
import { buildChassis, PLATE_HOLES, type AdditionKind, type ChassisAddition, type ChassisConfig, type ChassisItem } from './chassisTemplates';
import { cutListCsv, isValidSection, type HollowSection } from './frameKernel';
import { sheetBlanksDxf, type SectionForm } from './sheetParts';
import { absorbSceneChanges, activeChassis, applyChassis, partKey, removeChassis } from './chassisScene';
import {
  addPart, canDuplicate, clearEdits, duplicateItem, hasEdits, moveItem, removeItem, resetPositions, restoreItem, setParam, setSection,
  templateName, updateAdded,
} from './chassisEdit';

/** Common sizes of cold-formed hollow sections, height x width x wall. */
const PRESETS = ['30x30x2', '40x40x3', '50x50x3', '60x60x4', '80x80x4', '100x100x5', '120x120x5', '60x40x3', '80x40x4', '100x50x4', '120x60x4', '120x80x5', '150x100x5', '200x100x6'];

const MATERIALS: [string, string, string][] = [
  ['steel-s235', 'Structural steel S235', 'Yapı çeliği S235'], ['steel-304', 'Stainless 304', 'Paslanmaz 304'], ['al-6061-t6', 'Aluminium 6061-T6', 'Alüminyum 6061-T6'],
];

const inputCls =
  'h-7 w-full min-w-0 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] px-1.5 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--cyan)] aria-[invalid=true]:border-[var(--bad)]';
const btnCls =
  'flex h-7 items-center justify-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] px-2 text-xs font-medium text-[var(--alu)] hover:bg-[var(--bg-2)] hover:text-[var(--ink)] disabled:opacity-40 disabled:pointer-events-none cursor-pointer';
const cardCls = 'space-y-2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-0)] p-2.5';
const headCls = 'text-xs font-semibold text-[var(--ink)]';
const labelCls = 'text-xs text-[var(--alu-dim)]';

interface NumberFieldProps {
  label: string;
  unit?: string;
  value: number;
  min: number;
  max: number;
  step: number;
  slider?: boolean;
  onChange: (v: number) => void;
}

/** Number with an optional slider. A half-typed value waits until it is in range. */
function NumberField({ label, unit, value, min, max, step, slider = true, onChange }: NumberFieldProps) {
  const [text, setText] = useState<string | null>(null);
  const shown = Math.round(value * 10) / 10;
  const n = Number(text);
  const bad = text != null && (text.trim() === '' || !Number.isFinite(n) || n < min - 0.05 || n > max + 0.05);
  return (
    <label className="block">
      <span className="flex items-center justify-between gap-2">
        <span className={labelCls}>{label}{unit ? ` (${unit})` : ''}</span>
        <input
          type="number"
          value={text ?? shown}
          min={Math.round(min)}
          max={Math.round(max)}
          step={step}
          aria-invalid={bad}
          onChange={(e) => {
            setText(e.target.value);
            const v = Number(e.target.value);
            if (e.target.value.trim() !== '' && v >= min - 0.05 && v <= max + 0.05) onChange(v);
          }}
          onBlur={() => setText(null)}
          className={`${inputCls} !w-24 text-right`}
        />
      </span>
      {slider && (
        <input
          type="range"
          aria-label={label}
          tabIndex={-1}
          value={shown}
          min={min}
          max={max}
          step={step}
          onChange={(e) => onChange(Number(e.target.value))}
          className="mt-1 w-full cursor-pointer accent-[var(--cyan)]"
        />
      )}
      {bad && <span className="text-xs text-[var(--bad)]">{Math.ceil(min)}–{Math.floor(max)}</span>}
    </label>
  );
}

interface SectionFieldProps { value: HollowSection; onChange: (s: HollowSection) => void; tx: (en: string, tr: string) => string }

function SectionField({ value, onChange, tx }: SectionFieldProps) {
  const [draft, setDraft] = useState<Record<'h' | 'b' | 't', string> | null>(null);
  const now = { h: String(value.h), b: String(value.b), t: String(value.t) };
  const form = value.form ?? 'tube';
  const parse = (d: Record<'h' | 'b' | 't', string>): HollowSection => ({ h: Number(d.h), b: Number(d.b), t: Number(d.t), ...(form !== 'tube' && { form }) });
  const shown = draft ?? now;
  const ok = isValidSection(parse(shown));
  const names = { h: tx('Height', 'Yükseklik'), b: tx('Width', 'Genişlik'), t: tx('Wall', 'Et') };
  const preset = `${value.h}x${value.b}x${value.t}`;
  return (
    <div className="space-y-1">
      <div className="grid grid-cols-[1.3fr_1fr_1fr_0.8fr] gap-1">
        <select
          aria-label={tx('Common sections', 'Yaygın profiller')}
          value={PRESETS.includes(preset) ? preset : ''}
          onChange={(e) => {
            const [h, b, t] = e.target.value.split('x');
            if (!t) return;
            setDraft(null);
            onChange(parse({ h, b, t }));
          }}
          className={`${inputCls} !px-0.5`}
        >
          <option value="">{tx('Custom', 'Özel')}</option>
          {PRESETS.map((p) => <option key={p} value={p} disabled={!isValidSection({ h: +p.split('x')[0], b: +p.split('x')[1], t: +p.split('x')[2], form })}>{p}</option>)}
        </select>
        {(['h', 'b', 't'] as const).map((k) => (
          <input
            key={k}
            type="number"
            step={k === 't' ? 0.5 : 5}
            aria-label={`${names[k]} (mm)`}
            title={`${names[k]} (mm)`}
            aria-invalid={!ok}
            value={shown[k]}
            onChange={(e) => {
              const next = { ...shown, [k]: e.target.value };
              setDraft(next);
              if (isValidSection(parse(next))) onChange(parse(next));
            }}
            onBlur={() => setDraft(null)}
            className={inputCls}
          />
        ))}
      </div>
      {!ok && <p className="text-xs text-[var(--bad)]">{tx('Not a valid section', 'Geçerli bir profil değil')}</p>}
    </div>
  );
}

interface Props { onNotification?: (msg: string) => void; onAddNew?: () => void }

export function ChassisEditorPanel({ onNotification, onAddNew }: Props) {
  const { language } = useI18nStore();
  const tr = language === 'tr';
  const tx = (en: string, trText: string) => t12(language, en, trText);
  const parts = useDesignStore((s) => s.parts);
  const selectedId = useDesignStore((s) => s.selectedId);
  const select = useDesignStore((s) => s.select);
  const canUndo = useDesignStore((s) => s.historyPast.length > 0);
  const canRedo = useDesignStore((s) => s.historyFuture.length > 0);
  const [scope, setScope] = useState<'group' | 'one'>('group');
  const [wish, setWish] = useState('');
  const [note, setNote] = useState<string | null>(null);
  const card = useRef<HTMLDivElement>(null);

  const tag = activeChassis(parts, selectedId);
  const id = tag?.id;
  const config = tag?.config;
  const design = useMemo(() => (config ? buildChassis({ ...config, lang: tr ? 'tr' : 'en' }) : null), [config, tr]);
  const selectedPart = parts.find((p) => p.id === selectedId && p.chassis?.id === id);
  const key = selectedPart ? partKey(selectedPart) : null;

  // Parts dragged or deleted in the scene: wait for the end of the drag, then rebuild around them
  const texts = useRef({ tx, notify: onNotification });
  useEffect(() => { texts.current = { tx, notify: onNotification }; });
  useEffect(() => {
    if (!id) return;
    let down = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const check = () => {
      if (down) return;
      const r = absorbSceneChanges(id);
      if (!r) return;
      const { tx: say } = texts.current;
      const names = (list: ChassisItem[]) => [...new Set(list.map((q) => q.name))].join(', ');
      if (r.moved.length) setNote(`${say('Frame rebuilt around the changed part', 'Çerçeve değişen parçaya göre yeniden kuruldu')}: ${names(r.moved)}`);
      else if (r.removed.length) setNote(`${say('Removed', 'Çıkarıldı')}: ${names(r.removed)}`);
      else if (r.fixed.length) setNote(`${say('This part follows the main sizes, so it was put back. Change the sizes below', 'Bu parçanın yeri ana ölçülere bağlı, yerine kondu. Aşağıdan ölçüyü değiştirin')}: ${names(r.fixed)}`);
    };
    const later = () => { clearTimeout(timer); timer = setTimeout(check, 200); };
    const onDown = () => { down = true; };
    const onUp = () => { down = false; later(); };
    window.addEventListener('pointerdown', onDown, true);
    window.addEventListener('pointerup', onUp, true);
    window.addEventListener('pointercancel', onUp, true);
    const stop = useDesignStore.subscribe((s, prev) => { if (s.parts !== prev.parts) later(); });
    return () => {
      clearTimeout(timer);
      stop();
      window.removeEventListener('pointerdown', onDown, true);
      window.removeEventListener('pointerup', onUp, true);
      window.removeEventListener('pointercancel', onUp, true);
    };
  }, [id]);

  useEffect(() => { if (key) card.current?.scrollIntoView({ block: 'nearest' }); }, [key]);

  if (!tag || !config || !design) {
    return (
      <div className={cardCls}>
        <p className={headCls}>{tx('No chassis in the scene', 'Sahnede şasi yok')}</p>
        <p className={labelCls}>{tx('Start from a template, then change everything here.', 'Bir şablonla başlayın, sonra her şeyi buradan değiştirin.')}</p>
        {onAddNew && <button type="button" className={btnCls} onClick={onAddNew}><Plus size={13} /> {tx('New chassis', 'Yeni şasi')}</button>}
      </div>
    );
  }

  const apply = (next: ChassisConfig, step?: string) => {
    setNote(null);
    applyChassis(tag.id, next, step);
    activateChassis(tag.id, templateName(next, true));
  };
  const pick = (k: string) => select(`${tag.id}-${k}`);
  const item = design.items.find((q) => q.key === key && !q.removed) ?? null;
  const addition = item?.added ? config.edits?.added?.find((q) => q.id === item.added) : undefined;
  const removed = design.items.filter((q) => q.removed);
  const groupSize = item ? design.items.filter((q) => q.group === item.group && !q.removed && !q.added).length : 0;
  const form = design.form;
  const c = design.check;

  const add = (kind: AdditionKind) => {
    const r = addPart(config, kind);
    apply(r.config);
    pick(`${r.id}-1`);
  };
  const patchAdded = (patch: Partial<ChassisAddition>) => addition && apply(updateAdded(config, addition.id, patch), `${addition.id}.${Object.keys(patch)[0]}`);

  const runWish = () => {
    const text = wish.trim();
    if (!text) return;
    const r = reviseLocally(chassisSource(tag), looksLikeRevision(text) ? stripRevisionWord(text) : text);
    if (r.source?.type === 'chassis') {
      apply(r.source.config);
      if (!r.note) setWish('');
    }
    setNote([...r.changes, ...(r.note ? [r.note] : [])].map((q) => (tr ? q.tr : q.en)).join(' · ') || null);
  };

  const to2D = () => {
    const d = drawingFromSource(chassisSource(tag));
    if (d && sendDrawingTo2D(d)) window.location.href = '/cad-editor/';
    else setNote(tx('The drawing could not be handed over.', 'Çizim aktarılamadı.'));
  };

  const ADD: Record<AdditionKind, string> = {
    cross: tx('Cross-member', 'Travers'), long: tx('Long rail', 'Boy kayıt'), post: tx('Posts', 'Dikme'), plate: tx('Plate', 'Plaka'),
  };
  const stationLabel = item?.station?.axis === 'y' ? tx('Shelf height', 'Raf yüksekliği') : item?.station?.axis === 'z' ? tx('Offset from centre', 'Merkezden kaçıklık') : tx('Distance from left end', 'Sol uçtan mesafe');

  return (
    <div className="space-y-2.5 font-sans text-[var(--ink)]" aria-label={tx('Chassis editor', 'Şasi düzenleyici')}>
      {/* Summary */}
      <div className={cardCls}>
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-semibold">{templateName(config, tr)}</p>
            <p className="font-mono text-xs text-[var(--alu-dim)] tabular-nums">{design.size.map(Math.round).join('x')} mm · {design.massKg} kg</p>
          </div>
          <div className="flex shrink-0 gap-1">
            <button type="button" className={btnCls} disabled={!canUndo} onClick={() => useDesignStore.getState().undo()} aria-label={tx('Undo', 'Geri al')} title={tx('Undo', 'Geri al')}><Undo2 size={13} /></button>
            <button type="button" className={btnCls} disabled={!canRedo} onClick={() => useDesignStore.getState().redo()} aria-label={tx('Redo', 'Yinele')} title={tx('Redo', 'Yinele')}><Redo2 size={13} /></button>
          </div>
        </div>
        {c ? (
          <p className={`flex items-start gap-1 text-xs ${c.ok ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}`}>
            {c.ok ? <CheckCircle2 size={13} className="mt-0.5 shrink-0" /> : <AlertTriangle size={13} className="mt-0.5 shrink-0" />}
            <span>
              {c.ok ? tx('Main beam pre-check passed', 'Ana kiriş ön kontrolü uygun') : tx('Main beam too weak', 'Ana kiriş yetersiz')}
              <span className="font-mono text-[var(--alu)]"> {c.stressMPa}/{c.limitMPa} MPa · {c.deflectionMm}/{c.deflectionLimitMm} mm</span>
            </span>
          </p>
        ) : design.items.some((q) => q.main && q.removed) && (
          <p className="text-xs text-[var(--warn)]">{tx('A main rail is removed, so the strength is not checked.', 'Ana taşıyıcı çıkarıldığı için dayanım kontrol edilmiyor.')}</p>
        )}
        {design.issues.length > 0 && (
          <ul className="space-y-0.5 text-xs text-[var(--bad)]">{design.issues.map((i) => <li key={i}>{i}</li>)}</ul>
        )}
        {note && <p role="status" className="text-xs text-[var(--alu)]">{note}</p>}
      </div>

      {/* Selected part */}
      <div ref={card} className={`${cardCls} ${item ? '!border-[var(--cyan)]' : ''}`}>
        {!item ? (
          <p className={labelCls}>{tx('Click a part in the scene to change its section or place, or to remove it.', 'Profilini, yerini değiştirmek veya silmek için sahnede bir parçaya tıklayın.')}</p>
        ) : (
          <>
            <div className="flex items-center justify-between gap-2">
              <p className={`${headCls} truncate`}>{item.name}</p>
              <div className="flex shrink-0 gap-1">
                {canDuplicate(design, item) && (
                  <button type="button" className={btnCls} onClick={() => { const r = duplicateItem(config, item); apply(r.config); pick(`${r.id}-1`); }}><Copy size={13} /> {tx('Copy', 'Çoğalt')}</button>
                )}
                <button type="button" className={`${btnCls} hover:!text-[var(--bad)]`} onClick={() => { apply(removeItem(config, item)); select(null); }}><Trash2 size={13} /> {tx('Remove', 'Sil')}</button>
              </div>
            </div>

            {item.section && (
              <>
                {!item.main && !item.added && groupSize > 1 && (
                  <div role="group" aria-label={tx('Apply to', 'Uygula')} className="grid grid-cols-2 gap-1">
                    {(['group', 'one'] as const).map((s) => (
                      <button key={s} type="button" aria-pressed={scope === s} onClick={() => setScope(s)} className={`${btnCls} ${scope === s ? '!border-[var(--cyan)] !bg-[var(--bg-2)] !text-[var(--ink)]' : ''}`}>
                        {s === 'group' ? `${tx('All of this kind', 'Bu türün hepsi')} (${groupSize})` : tx('Only this one', 'Yalnız bu')}
                      </button>
                    ))}
                  </div>
                )}
                <SectionField key={item.key} tx={tx} value={item.section} onChange={(s) => apply(setSection(config, item, s, groupSize > 1 ? scope : 'group'), `sec.${item.key}`)} />
                {item.main && <p className={labelCls}>{tx('This is the main section; the strength check uses it.', 'Bu ana profildir; dayanım kontrolü bununla yapılır.')}</p>}
              </>
            )}

            {item.station && (
              <div className="space-y-1">
                <NumberField key={item.key} label={stationLabel} unit="mm" value={item.station.value} min={item.station.min} max={item.station.max} step={5} onChange={(v) => apply(moveItem(config, item, v), `pos.${item.key}`)} />
                {!item.added && Object.keys(config.edits?.pos ?? {}).some((k) => k.startsWith(item.station!.key.split('@')[0])) && (
                  <button type="button" className={btnCls} onClick={() => apply(resetPositions(config, item.station!.key.split('@')[0]))}><AlignHorizontalDistributeCenter size={13} /> {tx('Equal spacing', 'Eşit aralıkla diz')}</button>
                )}
              </div>
            )}

            {addition && design.levels > 1 && (
              <NumberField label={tx('Shelf level', 'Raf katı')} value={Math.min(addition.level ?? design.levels, design.levels)} min={1} max={design.levels} step={1} slider={false} onChange={(v) => patchAdded({ level: Math.round(v) })} />
            )}
            {addition?.kind === 'post' && (
              <>
                <NumberField label={tx('Height above frame', 'Çerçeveden yükseklik')} unit="mm" value={addition.height ?? 500} min={50} max={3000} step={10} onChange={(v) => patchAdded({ height: v })} />
                <div className="grid grid-cols-2 gap-2">
                  <select aria-label={tx('Side', 'Taraf')} value={addition.side ?? 'both'} onChange={(e) => patchAdded({ side: e.target.value as ChassisAddition['side'] })} className={inputCls}>
                    <option value="both">{tx('Both sides', 'İki taraf')}</option>
                    <option value="front">{tx('Front', 'Ön')}</option>
                    <option value="rear">{tx('Rear', 'Arka')}</option>
                  </select>
                  <label className="flex items-center gap-1.5 text-xs text-[var(--alu)]">
                    <input type="checkbox" checked={Boolean(addition.tie)} disabled={(addition.side ?? 'both') !== 'both'} onChange={(e) => patchAdded({ tie: e.target.checked })} className="accent-[var(--cyan)]" />
                    {tx('Top tie bar', 'Üstten bağla')}
                  </label>
                </div>
              </>
            )}
            {addition?.kind === 'plate' && (
              <>
                <NumberField label={tx('Offset from centre', 'Merkezden kaçıklık')} unit="mm" value={addition.z ?? 0} min={-design.params.width / 2} max={design.params.width / 2} step={5} onChange={(v) => patchAdded({ z: v })} />
                {([[tx('Plate length', 'Plaka boyu'), 40, 3000, 10], [tx('Plate width', 'Plaka eni'), 40, 3000, 10], [tx('Thickness', 'Kalınlık'), 3, 60, 1]] as [string, number, number, number][]).map(([label, min, max, step], i) => (
                  <NumberField key={label} label={label} unit="mm" slider={false} value={(addition.size ?? [200, 200, 10])[i]} min={min} max={max} step={step}
                    onChange={(v) => patchAdded({ size: (addition.size ?? [200, 200, 10]).map((q, k) => (k === i ? v : q)) as [number, number, number] })} />
                ))}
                <label className="flex items-center justify-between gap-2">
                  <span className={labelCls}>{tx('Corner holes', 'Köşe delikleri')}</span>
                  <select value={addition.holes ?? 'M12'} onChange={(e) => patchAdded({ holes: e.target.value as ChassisAddition['holes'] })} className={`${inputCls} !w-24`}>
                    {PLATE_HOLES.map((h) => <option key={h} value={h}>{h === 'none' ? tx('None', 'Yok') : `4x ${h}`}</option>)}
                  </select>
                </label>
              </>
            )}
            {!item.section && !addition && <p className={labelCls}>{tx('The size of this part follows the template.', 'Bu parçanın ölçüsü şablondan gelir.')}</p>}
          </>
        )}
      </div>

      {/* Additions */}
      {design.template && (design.addable.length > 0 || removed.length > 0) && (
        <div className={cardCls}>
          {design.addable.length > 0 && (
            <>
              <p className={headCls}>{tx('Add part', 'Parça ekle')}</p>
              <div className="grid grid-cols-2 gap-1">
                {design.addable.map((k) => <button key={k} type="button" className={btnCls} onClick={() => add(k)}><Plus size={13} /> {ADD[k]}</button>)}
              </div>
            </>
          )}
          {removed.length > 0 && (
            <div className="space-y-1">
              <p className={labelCls}>{tx('Removed parts', 'Çıkarılan parçalar')}</p>
              <ul className="space-y-1">
                {removed.map((q) => (
                  <li key={q.key} className="flex items-center justify-between gap-2 text-xs">
                    <span className="truncate">{q.name} {q.key.match(/\d+$/)?.[0]}</span>
                    <button type="button" className={btnCls} onClick={() => apply(restoreItem(config, q.key))}><RotateCcw size={12} /> {tx('Put back', 'Geri koy')}</button>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </div>
      )}

      {/* Main sizes */}
      <div className={cardCls}>
        <p className={headCls}>{tx('Main sizes', 'Ana ölçüler')}</p>
        {design.template.params.map((p) => (
          p.max === 1 && p.min === 0 ? (
            <label key={p.key} className="flex items-center justify-between gap-2 text-xs text-[var(--alu-dim)]">
              {(tr ? p.tr : p.en).replace(' (0/1)', '')}
              <input type="checkbox" checked={design.params[p.key] === 1} onChange={(e) => apply(setParam(config, p.key, e.target.checked ? 1 : 0))} className="accent-[var(--cyan)]" />
            </label>
          ) : (
            <NumberField key={p.key} label={tr ? p.tr : p.en} unit={p.unit} value={design.params[p.key]} min={p.min} max={p.max} step={p.step} onChange={(v) => apply(setParam(config, p.key, v), `param.${p.key}`)} />
          )
        ))}
      </div>

      {/* Section, material, sheet */}
      <div className={cardCls}>
        <p className={headCls}>{design.template.id === 'sheet-box' ? tx('Material', 'Malzeme') : tx('Main section and material', 'Ana profil ve malzeme')}</p>
        {design.template.id !== 'sheet-box' && (<>
        <div role="group" aria-label={tx('Frame made from', 'Çerçeve yapımı')} className="grid grid-cols-3 gap-1">
          {([['tube', tx('Tube', 'Profil')], ['channel', tx('Bent U', 'Bükümlü U')], ['box', tx('Bent box', 'Bükümlü kutu')], ['upn', tx('UPN', 'U (UPN)')], ['ipe', tx('IPE', 'I (IPE)')], ['angle', tx('Angle', 'Köşebent')]] as [SectionForm, string][]).map(([f, label]) => (
            <button key={f} type="button" aria-pressed={form === f} onClick={() => apply({ ...config, form: f, section: { h: design.section.h, b: design.section.b, t: design.section.t } })} className={`${btnCls} !px-1 ${form === f ? '!border-[var(--cyan)] !bg-[var(--bg-2)] !text-[var(--ink)]' : ''}`}>{label}</button>
          ))}
        </div>
        <SectionField tx={tx} value={{ h: design.section.h, b: design.section.b, t: design.section.t, form }} onChange={(s) => apply({ ...config, section: { h: s.h, b: s.b, t: s.t }, form }, 'section')} />
        </>)}
        <select aria-label={tx('Material', 'Malzeme')} value={design.materialId} onChange={(e) => apply({ ...config, materialId: e.target.value })} className={inputCls}>
          {MATERIALS.map(([v, en, t]) => <option key={v} value={v}>{tr ? t : en}</option>)}
        </select>
        {design.template.deck && (
          <div className="grid grid-cols-[1fr_72px] gap-2">
            <select
              aria-label={tx('Sheet', 'Sac')}
              value={config.deck?.type ?? 'none'}
              onChange={(e) => apply({ ...config, deck: e.target.value === 'none' ? null : { type: e.target.value as 'flat' | 'tray', t: config.deck?.t ?? 3 } })}
              className={inputCls}
            >
              <option value="none">{tx('No sheet', 'Sac yok')}</option>
              <option value="flat">{tx('Flat sheet', 'Düz sac')}</option>
              <option value="tray">{tx('Sheet with bent edges', 'Kenarı bükümlü sac')}</option>
            </select>
            <select aria-label={tx('Sheet thickness (mm)', 'Sac kalınlığı (mm)')} disabled={!config.deck} value={config.deck?.t ?? 3} onChange={(e) => config.deck && apply({ ...config, deck: { ...config.deck, t: Number(e.target.value) } })} className={`${inputCls} disabled:opacity-50`}>
              {[...new Set([1, 1.5, 2, 3, 4, 5, 6, 8, 10, config.deck?.t ?? 3])].sort((a, b) => a - b).map((t) => <option key={t} value={t}>{t} mm</option>)}
            </select>
          </div>
        )}
      </div>

      {/* In words */}
      <form className={cardCls} onSubmit={(e) => { e.preventDefault(); runWish(); }}>
        <label htmlFor="chassis-wish" className={headCls}>{tx('Change it in words', 'Yazarak değiştir')}</label>
        <div className="flex gap-1">
          <input id="chassis-wish" value={wish} onChange={(e) => setWish(e.target.value)} placeholder={tx('e.g. width 1200, cross-members 60x40x3', 'Örn: genişliği 1200 yap, traversler 60x40x3')} className={`${inputCls} font-sans`} />
          <button type="submit" className={btnCls} disabled={!wish.trim()}>{tx('Apply', 'Uygula')}</button>
        </div>
      </form>

      {/* Output */}
      <div className={cardCls}>
        <p className={headCls}>{tx('Output', 'Çıktı')}</p>
        <div className="grid grid-cols-[1fr_72px] gap-2">
          <select aria-label={tx('Cutting', 'Kesim')} value={config.cut?.process ?? 'laser'} onChange={(e) => apply({ ...config, cut: { process: e.target.value as 'laser' | 'plasma', allowanceMm: config.cut?.allowanceMm ?? 3 } })} className={inputCls}>
            <option value="laser">{tx('Laser, cut to size', 'Lazer, ölçüsünde kesim')}</option>
            <option value="plasma">{tx('Plasma, allowance then machined', 'Plazma, paylı kesim + işleme')}</option>
          </select>
          <input type="number" aria-label={tx('Allowance per edge (mm)', 'Kenar başına pay (mm)')} min={0} max={10} step={0.5} disabled={config.cut?.process !== 'plasma'} value={config.cut?.allowanceMm ?? 3} onChange={(e) => apply({ ...config, cut: { process: 'plasma', allowanceMm: Math.min(10, Math.max(0, Number(e.target.value) || 0)) } })} className={`${inputCls} disabled:opacity-50`} />
        </div>
        <div className="grid grid-cols-2 gap-1">
          <button type="button" className={btnCls} onClick={() => downloadFile(`﻿${cutListCsv(design)}`, `${config.templateId}-cut-list.csv`, 'text/csv')}><Download size={13} /> {tx('Cut list', 'Kesim listesi')}</button>
          <button type="button" className={btnCls} disabled={!design.sheets.length} onClick={() => downloadFile(sheetBlanksDxf(design.sheets, MATERIALS.find(([id]) => id === design.materialId)?.[2], config.cut), `${config.templateId}-sheet-parts.dxf`, 'application/dxf')}><Download size={13} /> {tx('Sheets DXF', 'Sac DXF')}</button>
          <button type="button" className={btnCls} onClick={to2D}><PencilRuler size={13} /> {tx('2D drawing', '2B çizim')}</button>
          {onAddNew && <button type="button" className={btnCls} onClick={onAddNew}><Plus size={13} /> {tx('New chassis', 'Yeni şasi')}</button>}
          {hasEdits(config) && <button type="button" className={btnCls} onClick={() => apply(clearEdits(config))}><RotateCcw size={13} /> {tx('Back to template', 'Şablona dön')}</button>}
          <button type="button" className={`${btnCls} hover:!text-[var(--bad)]`} onClick={() => removeChassis(tag.id)}><Trash2 size={13} /> {tx('Delete chassis', 'Şasiyi sil')}</button>
        </div>
      </div>
    </div>
  );
}
