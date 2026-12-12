'use client';

/**
 * Parametric welded chassis templates: pick a frame, set the sizes, watch the
 * preview, cut list and beam pre-check update, then place it in the 3D scene
 * with its weld beads.
 */

import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { AlertTriangle, CheckCircle2, Download, Frame, Plus, RefreshCw, X } from 'lucide-react';
import { useDesignStore } from '../../designStore';
import { triggerCameraView } from '../../cadCameraDispatcher';
import { downloadFile } from '../../exporter';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { chassisToSolid } from '@/engines/cad/AegisGenerativeEngine';
import { insertSolid } from '@/engines/cad/designProject';
import { cutListCsv, isValidSection, sectionLabel, type HollowSection } from './frameKernel';
import { ChassisPreview } from './isoPreview';
import { sheetBlanksDxf, type SectionForm } from './sheetParts';
import { buildChassis, CHASSIS_TEMPLATES, DEFAULT_OUTLINE, type ChassisDeck, getChassisTemplate, type ChassisTemplateId } from './chassisTemplates';
import { outlineFromEntities, readOutlineHandoff, type OutlinePoint } from './outlineFromDrawing';

const outlineToText = (p: OutlinePoint[]) => p.map((q) => `${Math.round(q.x)},${Math.round(q.y)}`).join('; ');
/** "x,y; x,y; …" in mm → points; null while fewer than three read. */
function parseOutlineText(text: string): OutlinePoint[] | null {
  const pts = text.split(/[;\n]+/).map((pair) => pair.trim().split(/[\s,]+/).map(Number)).filter((v) => v.length >= 2 && v.every(Number.isFinite)).map(([x, y]) => ({ x, y }));
  return pts.length >= 3 ? pts : null;
}

interface Props {
  isOpen: boolean;
  onClose: () => void;
  onNotification?: (msg: string) => void;
}

const MATERIALS = [
  { id: 'steel-s235', tr: 'Yapı çeliği S235', en: 'Structural steel S235' },
  { id: 'steel-304', tr: 'Paslanmaz 304', en: 'Stainless 304' },
  { id: 'al-6061-t6', tr: 'Alüminyum 6061-T6', en: 'Aluminium 6061-T6' },
];

const FORMS: { id: SectionForm; tr: string; en: string }[] = [
  { id: 'tube', tr: 'Hazır profil', en: 'Tube' },
  { id: 'channel', tr: 'Bükümlü U', en: 'Bent U' },
  { id: 'box', tr: 'Bükümlü kutu', en: 'Bent box' },
  { id: 'upn', tr: 'U profil (UPN)', en: 'U channel (UPN)' },
  { id: 'ipe', tr: 'I profil (IPE)', en: 'I beam (IPE)' },
  { id: 'angle', tr: 'Köşebent', en: 'Angle' },
];

const inputCls =
  'h-8 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] px-2 font-mono text-xs text-[var(--ink)] outline-none focus:border-[var(--cyan)]';

export function ChassisTemplatesModal({ isOpen, onClose, onNotification }: Props) {
  const { language } = useI18nStore();
  const tr = language === 'tr';
  const T = (en: string, trText: string) => t12(language, en, trText);
  const [templateId, setTemplateId] = useState<ChassisTemplateId>('machine-table');
  // Raw text per template, so a half-typed number does not jump
  const [text, setText] = useState<Record<string, string>>({});
  const [sections, setSections] = useState<Record<string, { h: string; b: string; t: string }>>({});
  const [materialId, setMaterialId] = useState('steel-s235');
  const [form, setForm] = useState<SectionForm>('tube');
  const [deckType, setDeckType] = useState<'none' | ChassisDeck['type']>('none');
  const [deckT, setDeckT] = useState('3');
  const [cutProcess, setCutProcess] = useState<'laser' | 'plasma'>('laser');
  const [allowance, setAllowance] = useState('3');
  const [outlineText, setOutlineText] = useState(() => outlineToText(DEFAULT_OUTLINE));
  const [outlineNote, setOutlineNote] = useState('');

  // Opened from 2D CAD with an outline: start on the outline frame
  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    if (new URLSearchParams(window.location.search).get('chassis') !== 'outline') return;
    const handed = readOutlineHandoff();
    if (handed) {
      setTemplateId('outline-frame');
      setOutlineText(outlineToText(handed));
    }
  }, [isOpen]);

  const takeFromDrawing = async () => {
    const { useCadStore } = await import('@/cad/store/cadStore');
    const live = outlineFromEntities(useCadStore.getState().entities);
    const pts = live ?? readOutlineHandoff();
    if (pts) {
      setOutlineText(outlineToText(pts));
      setOutlineNote(T(`${pts.length} corners taken from the 2D drawing.`, `2D çizimden ${pts.length} köşe alındı.`));
    } else {
      setOutlineNote(T('No closed outline in the 2D drawing. Draw one in 2D CAD, or type the corners.', '2D çizimde kapalı kontur yok. 2D CAD’de çizin ya da köşeleri yazın.'));
    }
  };
  const partCount = useDesignStore((s) => s.parts.length);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const template = getChassisTemplate(templateId)!;
  const def = template.section;
  const sec = sections[templateId] || { h: String(def.h), b: String(def.b), t: String(def.t) };
  const section: HollowSection = { h: Number(sec.h), b: Number(sec.b), t: Number(sec.t), form };
  // The sheet box has no main section
  const sectionOk = templateId === 'sheet-box' || isValidSection(section);

  const config = useMemo(() => {
    const params: Record<string, number> = {};
    for (const p of template.params) {
      const raw = text[`${templateId}.${p.key}`];
      if (raw != null && raw.trim() !== '') params[p.key] = Number(raw);
    }
    const deck = deckType === 'none' ? null : { type: deckType, t: Number(deckT) };
    const cut = { process: cutProcess, allowanceMm: Math.min(10, Math.max(0, Number(allowance) || 0)) };
    const outline = templateId === 'outline-frame' ? parseOutlineText(outlineText) ?? undefined : undefined;
    return { templateId, params, materialId, form, deck, cut, outline, section: sectionOk ? { h: section.h, b: section.b, t: section.t } : undefined, lang: tr ? ('tr' as const) : ('en' as const) };
  }, [template, templateId, text, materialId, form, deckType, deckT, sectionOk, section.h, section.b, section.t, tr, cutProcess, allowance, outlineText]);

  const design = useMemo(() => (isOpen ? buildChassis(config) : null), [isOpen, config]);
  if (!isOpen || !design) return null;

  const insert = (replace: boolean) => {
    if (replace) {
      const store = useDesignStore.getState();
      store.pushHistory();
      // Scene-level cuts and mates refer to the replaced parts
      useDesignStore.setState({ parts: [], weldBeads: [], holes: [], cuts: [], mates: [], selectedId: null, selectedWeldId: null });
    }
    const d = insertSolid({ ...chassisToSolid(buildChassis(config)), source: { type: 'chassis', config, log: [] } });
    useDesignStore.setState({ selectedId: null });
    setTimeout(() => triggerCameraView('fit'), 100);
    onNotification?.(`${tr ? template.tr : template.en}: ${d.parts.length} ${T('parts', 'parça')}`);
    onClose();
  };

  const check = design.check;
  const bentParts = design.sheets.filter((b) => b.kind !== 'plate' && b.kind !== 'gusset');
  const bends = design.sheets.filter((b) => b.bends > 0);
  const longestBend = Math.max(0, ...bends.map((b) => b.lengthMm));
  const brakeTon = Math.max(0, ...bends.map((b) => b.brakeTon));
  const btn = 'flex h-9 items-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--line)] px-3 text-xs font-semibold text-[var(--alu)] hover:bg-[var(--bg-2)] hover:text-[var(--ink)] cursor-pointer';

  // Portal: the studio sits in a lower stacking context than the site header
  return createPortal(
    <div className="fixed inset-0 z-[100] flex items-center justify-center bg-black/70 p-2 sm:p-4" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="chassis-title"
        onClick={(e) => e.stopPropagation()}
        className="flex max-h-[94vh] w-full max-w-6xl flex-col overflow-hidden rounded-[var(--radius-l)] border border-[var(--line)] bg-[var(--bg-1)] text-[var(--ink)] shadow-2xl"
      >
        <header className="flex items-center justify-between gap-3 border-b border-[var(--line)] px-4 py-3">
          <div className="flex items-center gap-2.5">
            <Frame size={18} className="shrink-0 text-[var(--cyan)]" />
            <div>
              <h2 id="chassis-title" className="text-sm font-semibold">{T('Welded chassis templates', 'Kaynaklı şasi şablonları')}</h2>
              <p className="text-xs text-[var(--alu-dim)]">{T('Tube, sheet or bent sheet: set the sizes, the welds, cut list and flat blanks follow.', 'Profil, sac veya bükümlü sac: ölçüleri girin; dikişler, kesim listesi ve açınımlar kendiliğinden çıkar.')}</p>
            </div>
          </div>
          <button type="button" onClick={onClose} aria-label={T('Close', 'Kapat')} className="rounded-[var(--radius-s)] p-2 text-[var(--alu-dim)] hover:bg-[var(--bg-2)] hover:text-[var(--ink)] cursor-pointer">
            <X size={16} />
          </button>
        </header>

        <div className="grid min-h-0 flex-1 auto-rows-max gap-4 overflow-y-auto p-4 lg:grid-cols-[200px_240px_minmax(0,1fr)]">
          <nav aria-label={T('Templates', 'Şablonlar')} className="flex gap-1.5 overflow-x-auto lg:flex-col lg:overflow-visible">
            {CHASSIS_TEMPLATES.map((t) => (
              <button
                key={t.id}
                type="button"
                aria-pressed={t.id === templateId}
                onClick={() => setTemplateId(t.id)}
                className={`min-w-[150px] rounded-[var(--radius-s)] border px-2.5 py-2 text-left text-xs font-medium cursor-pointer lg:min-w-0 ${
                  t.id === templateId
                    ? 'border-[var(--cyan)] bg-[var(--bg-2)] text-[var(--ink)]'
                    : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--bg-2)]'
                }`}
              >
                {tr ? t.tr : t.en}
              </button>
            ))}
          </nav>

          <form className="space-y-2.5" onSubmit={(e) => e.preventDefault()}>
            <p className="text-xs text-[var(--alu)]">{tr ? template.descTr : template.descEn}</p>
            {templateId === 'outline-frame' && (
              <div className="space-y-1">
                <label className="block text-xs text-[var(--alu-dim)]">
                  {T('Outline corners, mm (x,y; x,y; …)', 'Kontur köşeleri, mm (x,y; x,y; …)')}
                  <textarea
                    value={outlineText}
                    onChange={(e) => { setOutlineText(e.target.value); setOutlineNote(''); }}
                    rows={3}
                    aria-invalid={!parseOutlineText(outlineText)}
                    data-testid="chassis-outline-text"
                    className={`${inputCls} mt-1 h-auto py-1.5`}
                  />
                </label>
                <button type="button" onClick={() => void takeFromDrawing()} className="h-8 w-full rounded-[var(--radius-s)] border border-[var(--line)] px-2 text-xs font-semibold text-[var(--alu)] hover:bg-[var(--bg-2)] hover:text-[var(--ink)] cursor-pointer">
                  {T('Take the outline from the 2D drawing', 'Konturu 2D çizimden al')}
                </button>
                {outlineNote && <p className="text-xs text-[var(--alu-dim)]" role="status">{outlineNote}</p>}
              </div>
            )}
            {templateId !== 'sheet-box' && (<>
            <div role="group" aria-label={T('Frame made from', 'Çerçeve yapımı')}>
              <p className="mb-1 text-xs text-[var(--alu-dim)]">{T('Frame made from', 'Çerçeve yapımı')}</p>
              <div className="grid grid-cols-3 gap-1">
                {FORMS.map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    aria-pressed={f.id === form}
                    onClick={() => setForm(f.id)}
                    className={`rounded-[var(--radius-s)] border px-1 py-1.5 text-xs font-medium cursor-pointer ${
                      f.id === form ? 'border-[var(--cyan)] bg-[var(--bg-2)] text-[var(--ink)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--bg-2)]'
                    }`}
                  >
                    {tr ? f.tr : f.en}
                  </button>
                ))}
              </div>
            </div>
            <fieldset>
              <legend className="mb-1 text-xs text-[var(--alu-dim)]">
                {form === 'upn' || form === 'ipe' || form === 'angle'
                  ? T(`Rolled section: the catalogue size at least as stiff is used (${sectionLabel(design?.section ?? section)})`, `Hadde profil: en az bu kadar rijit katalog ölçüsü alınır (${sectionLabel(design?.section ?? section)})`)
                  : form === 'tube'
                  ? T('Section: height x width x wall (mm)', 'Profil: yükseklik x genişlik x et (mm)')
                  : T('Bent section: height x flange x sheet (mm)', 'Büküm: yükseklik x flanş x sac (mm)')}
              </legend>
              <div className="grid grid-cols-3 gap-1.5">
                {(['h', 'b', 't'] as const).map((k) => (
                  <input
                    key={k}
                    type="number"
                    step={k === 't' ? 0.5 : 5}
                    aria-label={{ h: T('Section height', 'Profil yüksekliği'), b: T('Section width', 'Profil genişliği'), t: T('Wall thickness', 'Et kalınlığı') }[k]}
                    aria-invalid={!sectionOk}
                    value={sec[k]}
                    onChange={(e) => setSections((s) => ({ ...s, [templateId]: { ...sec, [k]: e.target.value } }))}
                    className={inputCls}
                  />
                ))}
              </div>
              {!sectionOk && (
                <p className="mt-1 text-xs text-[var(--bad)]">
                  {T('Not a valid section. The default one is used.', 'Geçerli bir profil değil. Varsayılan profil kullanılıyor.')} ({sectionLabel(design.section)})
                </p>
              )}
            </fieldset>
            </>)}
            <div className="grid grid-cols-[1fr_72px] gap-2">
              <label className="block text-xs text-[var(--alu-dim)]">
                {T('Sheet cutting', 'Sac kesimi')}
                <select value={cutProcess} onChange={(e) => setCutProcess(e.target.value as 'laser' | 'plasma')} className={`${inputCls} mt-1`}>
                  <option value="laser">{T('Laser, cut to size', 'Lazer, ölçüsünde')}</option>
                  <option value="plasma">{T('Plasma, allowance + machining', 'Plazma, paylı + işleme')}</option>
                </select>
              </label>
              <label className="block text-xs text-[var(--alu-dim)]">
                {T('Allowance (mm)', 'Pay (mm)')}
                <input type="number" min={0} max={10} step={0.5} value={allowance} disabled={cutProcess !== 'plasma'} onChange={(e) => setAllowance(e.target.value)} className={`${inputCls} mt-1 disabled:opacity-50`} />
              </label>
            </div>
            <label className="block text-xs text-[var(--alu-dim)]">
              {T('Material', 'Malzeme')}
              <select value={materialId} onChange={(e) => setMaterialId(e.target.value)} className={`${inputCls} mt-1`}>
                {MATERIALS.map((m) => <option key={m.id} value={m.id}>{tr ? m.tr : m.en}</option>)}
              </select>
            </label>
            {template.deck && (
              <div className="grid grid-cols-[1fr_72px] gap-2">
                <label className="block text-xs text-[var(--alu-dim)]">
                  {template.deck === 'bottom' ? T('Bottom sheet', 'Alt sac') : template.deck === 'shelves' ? T('Shelf sheets', 'Raf sacları') : T('Top sheet', 'Üst sac')}
                  <select value={deckType} onChange={(e) => setDeckType(e.target.value as typeof deckType)} className={`${inputCls} mt-1`}>
                    <option value="none">{T('None', 'Yok')}</option>
                    <option value="flat">{T('Flat sheet', 'Düz sac')}</option>
                    <option value="tray">{T('Bent edges', 'Kenarı bükümlü')}</option>
                  </select>
                </label>
                <label className="block text-xs text-[var(--alu-dim)]">
                  {T('Sheet (mm)', 'Sac (mm)')}
                  <input type="number" min={1} max={10} step={0.5} value={deckT} disabled={deckType === 'none'} onChange={(e) => setDeckT(e.target.value)} className={`${inputCls} mt-1 disabled:opacity-50`} />
                </label>
              </div>
            )}
            <div className="grid grid-cols-2 gap-x-2 gap-y-2.5">
              {template.params.map((p) => {
                const key = `${templateId}.${p.key}`;
                const value = text[key] ?? String(p.def);
                const n = Number(value);
                const out = value.trim() === '' || !Number.isFinite(n) || n < p.min || n > p.max;
                if (p.choices) {
                  return (
                    <label key={p.key} className="flex flex-col justify-end text-xs text-[var(--alu-dim)]">
                      <span>{tr ? p.tr : p.en}</span>
                      <select value={String(design.params[p.key])} onChange={(e) => setText((s) => ({ ...s, [key]: e.target.value }))} className={`${inputCls} mt-1`}>
                        {p.choices.map((c) => <option key={c.v} value={c.v}>{tr ? c.tr : c.en}</option>)}
                      </select>
                    </label>
                  );
                }
                return (
                  <label key={p.key} className="flex flex-col justify-end text-xs text-[var(--alu-dim)]">
                    <span>{tr ? p.tr : p.en}{p.unit && ` (${p.unit})`}</span>
                    <input
                      type="number"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      value={value}
                      aria-invalid={out}
                      onChange={(e) => setText((s) => ({ ...s, [key]: e.target.value }))}
                      className={`${inputCls} mt-1 ${out ? 'border-[var(--bad)]' : ''}`}
                    />
                    {out && <span className="mt-0.5 text-[var(--bad)]">{p.min}–{p.max} · {T('using', 'kullanılan')} {design.params[p.key]}</span>}
                  </label>
                );
              })}
            </div>
          </form>

          <div className="min-w-0 space-y-3">
            <div className="h-64 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-0)] p-2 sm:h-72">
              <ChassisPreview solids={design.solids} label={`${tr ? template.tr : template.en}, ${design.size.map(Math.round).join(' x ')} mm`} />
            </div>

            <dl className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              {[
                [T('Overall size', 'Dış ölçü'), `${design.size.map(Math.round).join('x')}`],
                [T('Mass', 'Ağırlık'), `${design.massKg} kg`],
                [T('Weld length', 'Kaynak boyu'), `${(design.weldLengthMm / 1000).toFixed(2)} m`],
                design.stock.length
                  ? [T('Stock bars (6 m)', '6 m boy adedi'), design.stock.map((s) => `${s.bars} × ${s.section}`).join(', ')]
                  : [T('Sheet parts', 'Sac parça'), `${design.sheets.reduce((n, b) => n + b.qty, 0)}`],
              ].map(([k, v]) => (
                <div key={k} className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2">
                  <dt className="text-[var(--alu-dim)]">{k}</dt>
                  <dd className="mt-0.5 font-mono font-semibold tabular-nums">{v}</dd>
                </div>
              ))}
            </dl>

            {design.issues.length > 0 && (
              <ul className="space-y-1 text-xs text-[var(--bad)]">
                {design.issues.map((i) => <li key={i}>{i}</li>)}
              </ul>
            )}

            {bends.length > 0 && (
              <p className="text-xs text-[var(--alu)]">
                {T('Longest bend', 'En uzun büküm')} <span className="font-mono">{longestBend} mm</span>, {T('press brake about', 'abkant yaklaşık')} <span className="font-mono">{brakeTon} t</span>.
                {longestBend > 3000 && <span className="text-[var(--warn)]"> {T('Longer than a common 3 m press brake.', 'Yaygın 3 m abkanttan uzun.')}</span>}
                {materialId === 'al-6061-t6' && <span className="text-[var(--warn)]"> {T('6061-T6 can crack when bent; inner radius is set to 3 x sheet thickness.', '6061-T6 bükümde çatlayabilir; iç radyüs sac kalınlığının 3 katı alındı.')}</span>}
                {design.closed.length > 0 && <> {T('Loaded from both sides, so closed with a cover strip:', 'İki yandan yük aldığı için kapak sacıyla kapatılanlar:')} {design.closed.join(', ')}.</>}
              </p>
            )}

            {design.stock.some((s) => s.tooLong) && (
              <p className="flex gap-1.5 text-xs text-[var(--warn)]">
                <AlertTriangle size={14} className="shrink-0" />
                {T('Some members are longer than a 6 m bar and need a splice.', 'Bazı profiller 6 m boydan uzun; ek kaynağı gerekir.')}
              </p>
            )}

            {check && (
              <div className={`rounded-[var(--radius-s)] border p-2.5 text-xs ${check.ok ? 'border-[var(--line)]' : 'border-[var(--bad)]'}`} role="status">
                <p className={`flex items-center gap-1.5 font-semibold ${check.ok ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}`}>
                  {check.ok ? <CheckCircle2 size={14} /> : <AlertTriangle size={14} />}
                  {check.ok ? T('Main beam pre-check passed', 'Ana kiriş ön kontrolü uygun') : T('Main beam too weak: use a larger section', 'Ana kiriş yetersiz: profili büyütün')}
                </p>
                <p className="mt-1 font-mono tabular-nums text-[var(--alu)]">
                  {T('Stress', 'Gerilme')} {check.stressMPa} / {check.limitMPa} MPa · {T('Deflection', 'Sehim')} {check.deflectionMm} / {check.deflectionLimitMm} mm
                </p>
                {check.slender && (
                  <p className="mt-1 text-[var(--bad)]">{T('Wall too thin for its width: it can buckle locally.', 'Et kalınlığı genişliğe göre ince: yerel burkulma riski var.')}</p>
                )}
                {form === 'channel' && (
                  <p className="mt-1 text-[var(--warn)]">{T('An open U twists easily. Torsion is not checked; use the bent box for uneven loads.', 'Açık U kesit kolay burulur. Burulma kontrol edilmez; dengesiz yükte bükümlü kutu seçin.')}</p>
                )}
                <p className="mt-1 text-[var(--alu-dim)]">
                  {T(
                    'Single beam with static load. Buckling, fatigue, joints and road loads are not checked.',
                    'Statik yükte tek kiriş hesabı. Burkulma, yorulma, birleşim ve yol yükleri kontrol edilmez.'
                  )}
                </p>
              </div>
            )}

            {bentParts.length > 0 && (
              <div className="overflow-x-auto rounded-[var(--radius-s)] border border-[var(--line)]">
                <table className="w-full text-xs">
                  <caption className="sr-only">{T('Sheet blanks', 'Sac açınımları')}</caption>
                  <thead className="bg-[var(--bg-2)] text-left text-[var(--alu-dim)]">
                    <tr>
                      <th scope="col" className="px-2 py-1.5 font-medium">{T('Sheet part', 'Sac parça')}</th>
                      <th scope="col" className="px-2 py-1.5 font-medium">{T('Finished', 'Bitmiş ölçü')}</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">{T('Flat blank', 'Açınım')}</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">{T('Bends', 'Büküm')}</th>
                      <th scope="col" className="px-2 py-1.5 text-right font-medium">{T('Qty', 'Adet')}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {bentParts.map((b, i) => (
                      <tr key={i} className="border-t border-[var(--line)]">
                        <td className="px-2 py-1.5">{b.names.join(', ')}{b.kind === 'cover' && ` (${T('cover', 'kapak')})`}</td>
                        <td className="px-2 py-1.5 font-mono whitespace-nowrap">{b.label}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{b.widthMm} x {b.lengthMm}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">{b.bends}</td>
                        <td className="px-2 py-1.5 text-right font-mono tabular-nums">{b.qty}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}

            {design.cutList.length + design.plateList.length > 0 && <div className="overflow-x-auto rounded-[var(--radius-s)] border border-[var(--line)]">
              <table className="w-full text-xs">
                <caption className="sr-only">{T('Cut list', 'Kesim listesi')}</caption>
                <thead className="bg-[var(--bg-2)] text-left text-[var(--alu-dim)]">
                  <tr>
                    <th scope="col" className="px-2 py-1.5 font-medium">{T('Part', 'Parça')}</th>
                    <th scope="col" className="px-2 py-1.5 font-medium">{T('Section', 'Profil')}</th>
                    <th scope="col" className="px-2 py-1.5 text-right font-medium">{T('Length', 'Boy')}</th>
                    <th scope="col" className="px-2 py-1.5 text-right font-medium">{T('Angles', 'Açı')}</th>
                    <th scope="col" className="px-2 py-1.5 text-right font-medium">{T('Qty', 'Adet')}</th>
                  </tr>
                </thead>
                <tbody>
                  {design.cutList.map((l) => (
                    <tr key={`${l.section}-${l.lengthMm}-${l.angles.join()}`} className="border-t border-[var(--line)]">
                      <td className="px-2 py-1.5">{l.names.join(', ')}</td>
                      <td className="px-2 py-1.5 font-mono whitespace-nowrap">{l.section}</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">{l.lengthMm}</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums whitespace-nowrap">{l.angles[0]}° / {l.angles[1]}°</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">{l.qty}</td>
                    </tr>
                  ))}
                  {design.plateList.map((l) => (
                    <tr key={l.sizeMm} className="border-t border-[var(--line)]">
                      <td className="px-2 py-1.5">{l.name}</td>
                      <td className="px-2 py-1.5 font-mono whitespace-nowrap">{l.sizeMm}</td>
                      <td className="px-2 py-1.5 text-right text-[var(--alu-dim)]">–</td>
                      <td className="px-2 py-1.5 text-right text-[var(--alu-dim)]">–</td>
                      <td className="px-2 py-1.5 text-right font-mono tabular-nums">{l.qty}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>}
          </div>
        </div>

        <footer className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--line)] px-4 py-3">
          <button type="button" className={btn} onClick={() => downloadFile(`﻿${cutListCsv(design)}`, `${templateId}-cut-list.csv`, 'text/csv')}>
            <Download size={14} /> {T('Cut list (CSV)', 'Kesim listesi (CSV)')}
          </button>
          {design.sheets.length > 0 && (
            <button type="button" className={`${btn} mr-auto`} onClick={() => downloadFile(sheetBlanksDxf(design.sheets, MATERIALS.find((m) => m.id === materialId)?.tr, config.cut), `${templateId}-sheet-parts.dxf`, 'application/dxf')}>
              <Download size={14} /> {T('Sheet parts (DXF)', 'Sac parçalar (DXF)')}
            </button>
          )}
          <div className="flex flex-wrap gap-2">
            {partCount > 0 && (
              <button type="button" className={btn} onClick={() => insert(true)}>
                <RefreshCw size={14} /> {T('Replace scene', 'Sahneyi değiştir')}
              </button>
            )}
            <button
              type="button"
              onClick={() => insert(false)}
              className="flex h-9 items-center gap-1.5 rounded-[var(--radius-s)] bg-[var(--cyan)] px-4 text-xs font-semibold text-[var(--accent-ink)] hover:brightness-110 cursor-pointer"
            >
              <Plus size={14} /> {T('Add chassis', 'Şasiyi ekle')}
            </button>
          </div>
        </footer>
      </div>
    </div>,
    document.body
  );
}
