'use client';
/**
 * Side panel of the 2D drawing workbench: edit modes, the selected dimension / note, section
 * plane, manufacturing annotations (ISO 1302 surface texture, ISO 2553 + ISO 4063 welds,
 * ISO 15787 heat treatment and operations before it, ISO 2768 general tolerance) and the
 * AI dimension plan. Pure UI — all rules live in drawingAnnotations.ts.
 */
import React from 'react';
import { MousePointer2, Ruler, StickyNote, X, Trash2, RotateCcw, Plus, Sparkles, EyeOff, Eye } from 'lucide-react';
import { t12 } from '@/locales/t12';
import {
  ISO_4063_PROCESSES, type SheetOverrides, type DimOverride, type SurfaceTexture, type WeldAnnotation, type WeldType,
  type GdtFrame, type GdtCharacteristic, type DatumFeature,
} from '@/design-studio/drawingAnnotations';
import { GDT_INFO, validateGdtFrame } from '@/design-studio/drawing/gdt';

export type DrawingEditMode = 'off' | 'select' | 'dim' | 'note';

interface Props {
  language: string;
  overrides: SheetOverrides;
  update: (fn: (o: SheetOverrides) => SheetOverrides) => void;
  mode: DrawingEditMode;
  setMode: (m: DrawingEditMode) => void;
  selectedId: string | null;
  setSelectedId: (id: string | null) => void;
  /** labels of the auto dimensions on this sheet, for the selection editor */
  labels: Record<string, string>;
  sectionHalf: number;
  /** sheet-metal part: flat pattern view and bend table toggles */
  sheetMetal?: boolean;
  aiBusy: boolean;
  onAiPlan: () => void;
  onClose: () => void;
}

const input = 'w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-3)] px-2 py-1 text-[11px] text-[var(--ink)] font-mono focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]';
const btn = 'inline-flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1 text-[10.5px] text-[var(--alu)] hover:text-[var(--ink)] hover:bg-[var(--hover)] cursor-pointer focus-visible:outline-none focus-visible:[box-shadow:var(--focus-ring)]';
const label = 'block text-[10px] font-medium text-[var(--alu-dim)]';
const section = 'space-y-2 border-t border-[var(--line)] pt-3';
const GDT_ORDER = Object.keys(GDT_INFO) as GdtCharacteristic[];
const GDT_TR: Record<GdtCharacteristic, string> = {
  straightness: 'Doğrusallık', flatness: 'Düzlemsellik', circularity: 'Dairesellik', cylindricity: 'Silindiriklik',
  'profile-line': 'Çizgi profili', 'profile-surface': 'Yüzey profili', parallelism: 'Paralellik', perpendicularity: 'Diklik',
  angularity: 'Eğimlilik', position: 'Konum', concentricity: 'Eş merkezlilik', symmetry: 'Simetri',
  'circular-runout': 'Dairesel salgı', 'total-runout': 'Toplam salgı',
};
const numVal = (v: string) => (v === '' || !Number.isFinite(Number(v)) ? undefined : Number(v));
const uid = (p: string) => `${p}${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

export function DrawingEditPanel(p: Props) {
  const tr = (en: string, trk: string) => t12(p.language, en, trk);
  const o = p.overrides;
  const ann = o.annotations;
  const sel = p.selectedId;
  const selOv: DimOverride = sel ? o.dims[sel] || {} : {};
  const manual = sel?.startsWith('manual:') ? o.added.find((m) => `manual:${m.id}` === sel) : undefined;
  const note = sel?.startsWith('note:') ? o.notes.find((n) => `note:${n.id}` === sel) : undefined;

  const setDim = (patch: Partial<DimOverride>) => sel && p.update((s) => ({ ...s, dims: { ...s.dims, [sel]: { ...s.dims[sel], ...patch } } }));
  const resetDim = () => sel && p.update((s) => { const dims = { ...s.dims }; delete dims[sel]; return { ...s, dims }; });
  const setAnn = (patch: Partial<SheetOverrides['annotations']>) => p.update((s) => ({ ...s, annotations: { ...s.annotations, ...patch } }));
  const setSurface = (id: string, patch: Partial<SurfaceTexture>) => setAnn({ surfaces: ann.surfaces.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const setWeld = (id: string, patch: Partial<WeldAnnotation>) => setAnn({ welds: ann.welds.map((x) => (x.id === id ? { ...x, ...patch } : x)), weldsCustom: true });
  const gdtList = ann.gdt ?? [];
  const datumList = ann.datums ?? [];
  const setGdt = (id: string, patch: Partial<GdtFrame>) => setAnn({ gdt: gdtList.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const setDatum = (id: string, patch: Partial<DatumFeature>) => setAnn({ datums: datumList.map((x) => (x.id === id ? { ...x, ...patch } : x)) });
  const ht = ann.heatTreatment ??{ process: '', opsBefore: [] };

  const modes: Array<[DrawingEditMode, React.ReactNode, string]> = [
    ['select', <MousePointer2 key="s" size={12} />, tr('Select / drag', 'Seç / sürükle')],
    ['dim', <Ruler key="d" size={12} />, tr('Add dimension', 'Ölçü ekle')],
    ['note', <StickyNote key="n" size={12} />, tr('Add note', 'Not ekle')],
  ];

  return (
    <aside className="w-[290px] shrink-0 overflow-y-auto border-l border-[var(--line)] bg-[var(--bg-1)] p-3 space-y-3 text-[11px] text-[var(--ink)] font-sans">
      <div className="flex items-center justify-between">
        <h3 className="text-[12px] font-semibold">{tr('Drawing editor', 'Resim düzenleyici')}</h3>
        <button type="button" className={btn} onClick={p.onClose} aria-label={tr('Close', 'Kapat')}><X size={12} /></button>
      </div>

      <div className="flex flex-wrap gap-1">
        {modes.map(([m, icon, text]) => (
          <button key={m} type="button" onClick={() => p.setMode(p.mode === m ? 'off' : m)}
            className={`${btn} ${p.mode === m ? 'border-[var(--accent-line)] bg-[var(--accent-soft)] text-[var(--ink)]' : ''}`}>
            {icon}{text}
          </button>
        ))}
      </div>
      <p className="text-[10px] text-[var(--muted)]">
        {p.mode === 'dim' ? tr('Click two points on the sheet; endpoints snap to drawn edges.', 'Paftada iki nokta seçin; uçlar çizgilere yapışır.')
          : p.mode === 'note' ? tr('Click where the note goes.', 'Notun yerine tıklayın.')
            : p.mode === 'select' ? tr('Click a dimension, callout, symbol or note to edit it; drag to move.', 'Düzenlemek için ölçü, not veya sembole tıklayın; taşımak için sürükleyin.')
              : tr('Choose a tool to edit the sheet.', 'Paftayı düzenlemek için bir araç seçin.')}
      </p>

      {sel && (
        <div className={section}>
          <div className="flex items-center justify-between">
            <span className="font-mono text-[10.5px] text-[var(--alu)] truncate">{p.labels[sel] ?? manual?.text ?? note?.text?.split('\n')[0] ?? sel}</span>
            <button type="button" className={btn} onClick={() => p.setSelectedId(null)} aria-label={tr('Deselect', 'Seçimi kaldır')}><X size={11} /></button>
          </div>
          {note ? (
            <label className="block space-y-1">
              <span className={label}>{tr('Note text', 'Not metni')}</span>
              <textarea rows={3} className={input} value={note.text}
                onChange={(e) => p.update((s) => ({ ...s, notes: s.notes.map((n) => (n.id === note.id ? { ...n, text: e.target.value } : n)) }))} />
            </label>
          ) : manual ? (
            <div className="grid grid-cols-2 gap-2">
              <label className="space-y-1"><span className={label}>{tr('Value text', 'Değer metni')}</span>
                <input className={input} value={manual.text ?? ''} placeholder={String(Math.round(manual.value * 10) / 10)}
                  onChange={(e) => p.update((s) => ({ ...s, added: s.added.map((m) => (m.id === manual.id ? { ...m, text: e.target.value } : m)) }))} /></label>
              <label className="space-y-1"><span className={label}>{tr('Tolerance', 'Tolerans')}</span>
                <input className={input} value={manual.tol ?? ''} placeholder="±0.1"
                  onChange={(e) => p.update((s) => ({ ...s, added: s.added.map((m) => (m.id === manual.id ? { ...m, tol: e.target.value } : m)) }))} /></label>
              <label className="col-span-2 space-y-1"><span className={label}>{tr('Offset from the points', 'Noktalardan uzaklık')}</span>
                <input type="range" min={-80} max={80} value={manual.offset} className="w-full accent-[var(--cyan)]"
                  onChange={(e) => p.update((s) => ({ ...s, added: s.added.map((m) => (m.id === manual.id ? { ...m, offset: Number(e.target.value) } : m)) }))} /></label>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-2">
              <label className="col-span-2 space-y-1"><span className={label}>{tr('Value text (empty = model value)', 'Değer metni (boş = model değeri)')}</span>
                <input className={input} value={selOv.text ?? ''} onChange={(e) => setDim({ text: e.target.value })} /></label>
              <label className="space-y-1"><span className={label}>{tr('Prefix', 'Ön ek')}</span>
                <input className={input} value={selOv.prefix ?? ''} placeholder="2×" onChange={(e) => setDim({ prefix: e.target.value })} /></label>
              <label className="space-y-1"><span className={label}>{tr('Suffix', 'Son ek')}</span>
                <input className={input} value={selOv.suffix ?? ''} onChange={(e) => setDim({ suffix: e.target.value })} /></label>
              <label className="col-span-2 space-y-1"><span className={label}>{tr('Tolerance (empty = none)', 'Tolerans (boş = yok)')}</span>
                <input className={input} value={selOv.tol ?? ''} placeholder="+0.1/0" onChange={(e) => setDim({ tol: e.target.value })} /></label>
              <label className="space-y-1"><span className={label}>{tr('Heat treatment', 'Isıl işlem')}</span>
                <select className={input} value={selOv.ht ?? ''} onChange={(e) => setDim({ ht: (e.target.value || undefined) as DimOverride['ht'] })}>
                  <option value="">—</option>
                  <option value="before">{tr('before HT', 'öncesi')}</option>
                  <option value="after">{tr('after HT', 'sonrası')}</option>
                </select></label>
              <label className="space-y-1"><span className={label}>{tr('Grinding allowance, mm', 'Taşlama payı, mm')}</span>
                <input type="number" step={0.05} min={0} className={input} value={selOv.grind ?? ''} onChange={(e) => setDim({ grind: e.target.value ? Number(e.target.value) : undefined })} /></label>
            </div>
          )}
          <div className="flex flex-wrap gap-1">
            {!manual && !note && (
              <>
                <button type="button" className={btn} onClick={() => setDim({ hidden: !selOv.hidden })}>
                  {selOv.hidden ? <Eye size={11} /> : <EyeOff size={11} />}{selOv.hidden ? tr('Show', 'Göster') : tr('Hide', 'Gizle')}
                </button>
                <button type="button" className={btn} onClick={resetDim}><RotateCcw size={11} />{tr('Reset', 'Sıfırla')}</button>
              </>
            )}
            {(manual || note) && (
              <button type="button" className={btn} onClick={() => {
                p.update((s) => ({ ...s, added: s.added.filter((m) => `manual:${m.id}` !== sel), notes: s.notes.filter((n) => `note:${n.id}` !== sel) }));
                p.setSelectedId(null);
              }}><Trash2 size={11} />{tr('Delete', 'Sil')}</button>
            )}
          </div>
          <p className="text-[10px] text-[var(--muted)]">{tr('Values typed by hand are underlined on the sheet.', 'Elle girilen değerler paftada altı çizili görünür.')}</p>
        </div>
      )}

      {Object.values(o.dims).some((d) => d.hidden) && (
        <div className={section}>
          <span className={label}>{tr('Hidden items', 'Gizli öğeler')}</span>
          <div className="flex flex-wrap gap-1">
            {Object.entries(o.dims).filter(([, d]) => d.hidden).map(([id]) => (
              <button key={id} type="button" className={btn} onClick={() => p.update((s) => ({ ...s, dims: { ...s.dims, [id]: { ...s.dims[id], hidden: false } } }))}>
                <Eye size={11} />{p.labels[id] ?? id}
              </button>
            ))}
          </div>
        </div>
      )}

      {p.sheetMetal && (
        <div className={section}>
          <span className={label}>{tr('Sheet metal (DIN 6935)', 'Sac levha (DIN 6935)')}</span>
          {([['flat-view', tr('Flat pattern view', 'Açınım görünüşü')], ['bend-table', tr('Bend table', 'Büküm tablosu')]] as const).map(([id, text]) => (
            <label key={id} className="flex items-center gap-2 text-[11px] text-[var(--alu)]">
              <input type="checkbox" className="accent-[var(--cyan)]" checked={!o.dims[id]?.hidden}
                onChange={(e) => p.update((s) => ({ ...s, dims: { ...s.dims, [id]: { ...s.dims[id], hidden: !e.target.checked } } }))} />
              {text}
            </label>
          ))}
          <label className="block space-y-1">
            <span className={label}>{tr('Flat pattern placement', 'Açınımın yeri')}</span>
            <select className={input} value={o.sheetMetal?.flatOn ?? 'auto'}
              onChange={(e) => p.update((s) => ({ ...s, sheetMetal: { ...s.sheetMetal, flatOn: e.target.value as 'auto' | 'first' | 'second' } }))}>
              <option value="auto">{tr('automatic (sheet 2/2 when sheet 1 is full)', 'otomatik (1. pafta doluysa 2/2)')}</option>
              <option value="first">{tr('on sheet 1', '1. paftada')}</option>
              <option value="second">{tr('separate sheet 2/2', 'ayrı pafta 2/2')}</option>
            </select>
          </label>
        </div>
      )}

      <div className={section}>
        <span className={label}>{tr('Section A-A plane (offset from centre, mm)', 'A-A kesit düzlemi (merkezden kaçıklık, mm)')}</span>
        <div className="flex items-center gap-2">
          <input type="range" className="flex-1 accent-[var(--cyan)]" min={-Math.max(1, p.sectionHalf)} max={Math.max(1, p.sectionHalf)} step={0.5}
            value={o.section?.offset ?? 0} onChange={(e) => p.update((s) => ({ ...s, section: { offset: Number(e.target.value), manual: true } }))} />
          <span className="w-12 text-right font-mono tabular-nums">{(o.section?.offset ?? 0).toFixed(1)}</span>
        </div>
        <button type="button" className={btn} onClick={() => p.update((s) => ({ ...s, section: undefined }))}>
          <RotateCcw size={11} />{tr('Automatic (through most hole axes)', 'Otomatik (en çok delik ekseninden)')}
        </button>
      </div>

      <div className={section}>
        <div className="flex items-center justify-between">
          <span className={label}>{tr('Surface texture (ISO 1302)', 'Yüzey pürüzlülüğü (ISO 1302)')}</span>
          <button type="button" className={btn} onClick={() => setAnn({ surfaces: [...ann.surfaces, { id: uid('s'), value: 'Ra 3.2', process: 'removal-required', general: !ann.surfaces.some((s) => s.general) }] })}>
            <Plus size={11} />{tr('Add', 'Ekle')}
          </button>
        </div>
        {ann.surfaces.map((s) => (
          <div key={s.id} className="grid grid-cols-[1fr_1fr_auto] gap-1 items-center">
            <input className={input} value={s.value} onChange={(e) => setSurface(s.id, { value: e.target.value })} aria-label="Ra / Rz" />
            <select className={input} value={s.process} onChange={(e) => setSurface(s.id, { process: e.target.value as SurfaceTexture['process'] })}>
              <option value="removal-required">{tr('machined', 'talaşlı')}</option>
              <option value="removal-prohibited">{tr('no removal', 'talaşsız')}</option>
              <option value="any">{tr('any process', 'herhangi')}</option>
            </select>
            <button type="button" className={btn} aria-label={tr('Delete', 'Sil')} onClick={() => setAnn({ surfaces: ann.surfaces.filter((x) => x.id !== s.id) })}><Trash2 size={11} /></button>
            <input className={`${input} col-span-2`} value={s.method ?? ''} placeholder={tr('method (e.g. ground)', 'yöntem (ör. taşlanmış)')} onChange={(e) => setSurface(s.id, { method: e.target.value })} />
            <label className="inline-flex items-center gap-1 text-[10px] text-[var(--alu)]">
              <input type="checkbox" className="accent-[var(--cyan)]" checked={s.general} onChange={(e) => setSurface(s.id, { general: e.target.checked })} />{tr('general', 'genel')}
            </label>
          </div>
        ))}
      </div>

      <div className={section}>
        <div className="flex items-center justify-between">
          <span className={label}>{tr('Welds (ISO 2553 / ISO 4063)', 'Kaynaklar (ISO 2553 / ISO 4063)')}</span>
          <button type="button" className={btn} onClick={() => setAnn({ welds: [...ann.welds, { id: uid('w'), type: 'fillet', size: 4, process: '135' }], weldsCustom: true })}>
            <Plus size={11} />{tr('Add', 'Ekle')}
          </button>
        </div>
        {ann.welds.map((w) => (
          <div key={w.id} className="grid grid-cols-3 gap-1 items-center">
            <select className={input} value={w.type} onChange={(e) => setWeld(w.id, { type: e.target.value as WeldType })}>
              <option value="fillet">{tr('fillet', 'köşe')}</option>
              <option value="butt-v">{tr('V butt', 'V alın')}</option>
              <option value="butt-square">{tr('square butt', 'I alın')}</option>
              <option value="plug">{tr('plug', 'tapa')}</option>
              <option value="spot">{tr('spot', 'nokta')}</option>
            </select>
            <input type="number" step={0.5} min={0} className={input} value={w.size} aria-label={tr('size a / s, mm', 'boyut a / s, mm')} onChange={(e) => setWeld(w.id, { size: Number(e.target.value) })} />
            <input type="number" min={0} className={input} value={w.length ?? ''} placeholder={tr('length', 'boy')} onChange={(e) => setWeld(w.id, { length: e.target.value ? Number(e.target.value) : undefined })} />
            <select className={`${input} col-span-2`} value={w.process} onChange={(e) => setWeld(w.id, { process: e.target.value })}>
              {ISO_4063_PROCESSES.map((pr) => <option key={pr.code} value={pr.code}>{pr.code} · {tr(pr.en, pr.tr)}</option>)}
            </select>
            <button type="button" className={btn} aria-label={tr('Delete', 'Sil')} onClick={() => setAnn({ welds: ann.welds.filter((x) => x.id !== w.id), weldsCustom: true })}><Trash2 size={11} /></button>
            <label className="col-span-3 flex flex-wrap gap-2 text-[10px] text-[var(--alu)]">
              <span className="inline-flex items-center gap-1"><input type="checkbox" className="accent-[var(--cyan)]" checked={!!w.allAround} onChange={(e) => setWeld(w.id, { allAround: e.target.checked })} />{tr('all around', 'çevresel')}</span>
              <span className="inline-flex items-center gap-1"><input type="checkbox" className="accent-[var(--cyan)]" checked={!!w.bothSides} onChange={(e) => setWeld(w.id, { bothSides: e.target.checked })} />{tr('both sides', 'iki taraf')}</span>
              <span className="inline-flex items-center gap-1"><input type="checkbox" className="accent-[var(--cyan)]" checked={!!w.fieldWeld} onChange={(e) => setWeld(w.id, { fieldWeld: e.target.checked })} />{tr('site weld', 'şantiye')}</span>
            </label>
          </div>
        ))}
      </div>

      <div className={section}>
        <div className="flex items-center justify-between">
          <span className={label}>{tr('Geometric tolerances (ISO 1101)', 'Geometrik toleranslar (ISO 1101)')}</span>
          <button type="button" className={btn} onClick={() => setAnn({ gdt: [...gdtList, { id: uid('g'), characteristic: 'flatness', tolerance: 0.05, datums: [], x: 400, y: 300 }] })}>
            <Plus size={11} />{tr('Add', 'Ekle')}
          </button>
        </div>
        {gdtList.map((g) => {
          const info = GDT_INFO[g.characteristic];
          const problems = validateGdtFrame(g);
          return (
            <div key={g.id} className="grid grid-cols-[1fr_1fr_auto] gap-1 items-center">
              <select className={`${input} col-span-2`} value={g.characteristic}
                onChange={(e) => {
                  const c = e.target.value as GdtCharacteristic;
                  setGdt(g.id, { characteristic: c, ...(GDT_INFO[c].diameterAllowed ? {} : { diameterZone: undefined }) });
                }}>
                {GDT_ORDER.map((c) => <option key={c} value={c}>{tr(GDT_INFO[c].label, GDT_TR[c])}</option>)}
              </select>
              <button type="button" className={btn} aria-label={tr('Delete', 'Sil')} onClick={() => setAnn({ gdt: gdtList.filter((x) => x.id !== g.id) })}><Trash2 size={11} /></button>
              <input type="number" step={0.01} min={0} className={input} value={g.tolerance} aria-label={tr('Tolerance, mm', 'Tolerans, mm')}
                onChange={(e) => setGdt(g.id, { tolerance: Number(e.target.value) })} />
              <select className={input} value={g.modifier ?? ''} aria-label={tr('Modifier', 'Değiştirici')}
                onChange={(e) => setGdt(g.id, { modifier: (e.target.value || undefined) as GdtFrame['modifier'] })}>
                <option value="">—</option>
                <option value="M">M</option>
                <option value="L">L</option>
              </select>
              <label className="inline-flex items-center gap-1 text-[10px] text-[var(--alu)]">
                <input type="checkbox" className="accent-[var(--cyan)]" checked={!!g.diameterZone} disabled={!info.diameterAllowed}
                  onChange={(e) => setGdt(g.id, { diameterZone: e.target.checked || undefined })} />{tr('Ø zone', 'Ø bölge')}
              </label>
              <div className="col-span-3 grid grid-cols-3 gap-1" aria-label={tr('Datum letters (up to 3)', 'Datum harfleri (en fazla 3)')}>
                {[0, 1, 2].map((i) => (
                  <input key={i} className={input} maxLength={4} value={g.datums[i] ?? ''} placeholder={`${tr('Datum', 'Datum')} ${i + 1}`}
                    onChange={(e) => {
                      const arr = [0, 1, 2].map((k) => (k === i ? e.target.value.toUpperCase() : g.datums[k] ?? ''));
                      while (arr.length && arr[arr.length - 1] === '') arr.pop();
                      setGdt(g.id, { datums: arr });
                    }} />
                ))}
              </div>
              <span className="text-[10px] text-[var(--muted)]">{tr('Frame position x / y', 'Çerçeve konumu x / y')}</span>
              <input type="number" className={input} value={g.x} onChange={(e) => setGdt(g.id, { x: Number(e.target.value) || 0 })} />
              <input type="number" className={input} value={g.y} onChange={(e) => setGdt(g.id, { y: Number(e.target.value) || 0 })} />
              <span className="text-[10px] text-[var(--muted)]">{tr('Leader target x / y', 'Gösterge ucu x / y')}</span>
              <input type="number" className={input} value={g.tx ?? ''} onChange={(e) => setGdt(g.id, { tx: numVal(e.target.value) })} />
              <input type="number" className={input} value={g.ty ?? ''} onChange={(e) => setGdt(g.id, { ty: numVal(e.target.value) })} />
              {problems.map((m) => <p key={m} className="col-span-3 text-[10px] text-[var(--warn)]">{m}</p>)}
            </div>
          );
        })}
      </div>

      <div className={section}>
        <div className="flex items-center justify-between">
          <span className={label}>{tr('Datum features (ISO 5459)', 'Datum özellikleri (ISO 5459)')}</span>
          <button type="button" className={btn} onClick={() => {
            const used = new Set(datumList.map((d) => d.letter));
            const letter = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split('').find((c) => !used.has(c)) ?? 'A';
            setAnn({ datums: [...datumList, { id: uid('d'), letter, x: 400, y: 340 }] });
          }}>
            <Plus size={11} />{tr('Add', 'Ekle')}
          </button>
        </div>
        {datumList.map((d) => (
          <div key={d.id} className="grid grid-cols-[1fr_1fr_1fr] gap-1 items-center">
            <input className={input} maxLength={2} value={d.letter} aria-label={tr('Letter', 'Harf')}
              onChange={(e) => setDatum(d.id, { letter: e.target.value.toUpperCase() })} />
            <input type="number" className={input} value={d.x} aria-label="x" onChange={(e) => setDatum(d.id, { x: Number(e.target.value) || 0 })} />
            <input type="number" className={input} value={d.y} aria-label="y" onChange={(e) => setDatum(d.id, { y: Number(e.target.value) || 0 })} />
            <span className="text-[10px] text-[var(--muted)]">{tr('Triangle x / y', 'Üçgen x / y')}</span>
            <input type="number" className={input} value={d.tx ?? ''} onChange={(e) => setDatum(d.id, { tx: numVal(e.target.value) })} />
            <div className="flex gap-1">
              <input type="number" className={input} value={d.ty ?? ''} onChange={(e) => setDatum(d.id, { ty: numVal(e.target.value) })} />
              <button type="button" className={btn} aria-label={tr('Delete', 'Sil')} onClick={() => setAnn({ datums: datumList.filter((x) => x.id !== d.id) })}><Trash2 size={11} /></button>
            </div>
          </div>
        ))}
      </div>

      <div className={section}>
        <span className={label}>{tr('Heat treatment (ISO 15787)', 'Isıl işlem (ISO 15787)')}</span>
        <input className={input} value={ht.process} placeholder={tr('e.g. Hardened and tempered', 'ör. Islah (sertleştirme + menevişleme)')} onChange={(e) => setAnn({ heatTreatment: { ...ht, process: e.target.value } })} />
        <div className="grid grid-cols-2 gap-1">
          <input className={input} value={ht.hardness ?? ''} placeholder="58–62 HRC" onChange={(e) => setAnn({ heatTreatment: { ...ht, hardness: e.target.value } })} />
          <input className={input} value={ht.caseDepth ?? ''} placeholder={tr('case depth 0.6–0.8', 'sertlik der. 0.6–0.8')} onChange={(e) => setAnn({ heatTreatment: { ...ht, caseDepth: e.target.value } })} />
        </div>
        <label className="block space-y-1">
          <span className={label}>{tr('Operations before heat treatment (one per line)', 'Isıl işlem öncesi operasyonlar (her satıra bir)')}</span>
          <textarea rows={3} className={input} value={ht.opsBefore.join('\n')}
            placeholder={tr('Rough machining\nStress relief 600 °C\nLeave 0.3 mm grinding allowance', 'Kaba talaşlı işleme\nGerilim giderme 600 °C\n0.3 mm taşlama payı bırak')}
            onChange={(e) => setAnn({ heatTreatment: { ...ht, opsBefore: e.target.value.split('\n') } })} />
        </label>
      </div>

      <div className={section}>
        <span className={label}>{tr('General tolerance (ISO 2768)', 'Genel tolerans (ISO 2768)')}</span>
        <select className={input} value={ann.generalTolerance ?? ''} onChange={(e) => setAnn({ generalTolerance: e.target.value || undefined })}>
          <option value="">—</option>
          {['fH', 'mK', 'mH', 'cL', 'f', 'm', 'c', 'v'].map((c) => <option key={c} value={c}>ISO 2768-{c}</option>)}
        </select>
      </div>

      <div className={section}>
        <span className={label}>{tr('Automatic dimensioning', 'Otomatik ölçülendirme')}</span>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={`${btn} border-[var(--accent-line)]`} disabled={p.aiBusy} onClick={p.onAiPlan}>
            <Sparkles size={11} />{p.aiBusy ? tr('AeGiS is planning…', 'AeGiS planlıyor…') : tr('Plan with AeGiS', 'AeGiS ile planla')}
          </button>
          {o.plan && (
            <button type="button" className={btn} onClick={() => p.update((s) => ({ ...s, plan: undefined }))}><RotateCcw size={11} />{tr('Rules only', 'Yalnız kurallar')}</button>
          )}
        </div>
        <p className="text-[10px] text-[var(--muted)]">
          {o.plan?.source === 'ai'
            ? `${tr('AI plan applied', 'AI planı uygulandı')}: ${o.plan.entries.length} · ${o.plan.note ?? ''}`
            : tr('Rule-based placement. The AI only chooses views, sides and tolerance classes; sizes always come from the model.', 'Kural tabanlı yerleşim. AI yalnızca görünüş, kenar ve tolerans sınıfı seçer; ölçüler her zaman modelden gelir.')}
        </p>
      </div>
    </aside>
  );
}

export default DrawingEditPanel;
