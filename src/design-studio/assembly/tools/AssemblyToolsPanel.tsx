'use client';

/**
 * Floating panel with the assembly productivity tools: patterns / mirror / copy with mates /
 * replace, interference and clearance, saved explode steps, per-part display and named views,
 * measure, BOM roll-up / mass properties / export, motion study and limit mates.
 * All engines live in this folder and are unit-tested; this file is only the UI.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Wrench, X } from 'lucide-react';
import { useDesignStore, type DesignPart } from '../../designStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useAssemblyToolsStore, type ToolsTab } from './assemblyToolsStore';
import { createPattern, syncPatternInstances, prunePatterns, copyWithMates, replaceComponent } from './patterns';
import { checkAssemblyInterference, clearanceBetween } from './interference';
import { suggestExplodeSteps, animatedProgress, type ExplodeStep } from './explode';
import { measureEntities } from './measure';
import { buildBomRollup, bomToCsv, bomToXlsx, BOM_LABELS_EN } from './bomRollup';
import { assemblyMassProperties } from './massProps';
import { assemblyToStep, assemblyToStlAscii, assemblyToStlBinary } from './assemblyExport';
import { runMotionStudy, motionToCsv, isDrivable } from './motion';
import { VIEW_APPLY_EVENT, VIEW_CAPTURE_EVENT } from './AssemblyToolsOverlay';
import { hasLimit } from '../limitMates';
import { prepareMate } from '../mateSolver';

const AXES: Record<string, { x: number; y: number; z: number }> = { X: { x: 1, y: 0, z: 0 }, Y: { x: 0, y: 1, z: 0 }, Z: { x: 0, y: 0, z: 1 } };
const PRESETS: { id: string; label: string; color: string; materialId: string; opacity: number }[] = [
  { id: 'alu', label: 'Aluminium', color: '#c3c9d0', materialId: 'al-6061-t6', opacity: 1 },
  { id: 'steel', label: 'Steel', color: '#8b919a', materialId: 'steel-s235', opacity: 1 },
  { id: 'stainless', label: 'Stainless', color: '#b9bdc4', materialId: 'steel-304', opacity: 1 },
  { id: 'brass', label: 'Brass', color: '#c9a44c', materialId: 'brass-c360', opacity: 1 },
  { id: 'plastic', label: 'Plastic', color: '#2b2d33', materialId: 'pom-delrin', opacity: 1 },
  { id: 'glass', label: 'Glass (transparent)', color: '#9ad7e8', materialId: '', opacity: 0.35 },
];

const download = (data: BlobPart | Uint8Array, name: string, type: string) => {
  const url = URL.createObjectURL(new Blob([data instanceof Uint8Array ? (data.slice().buffer as ArrayBuffer) : data], { type }));
  const a = document.createElement('a');
  a.href = url; a.download = name; a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
};

const card = 'rounded border border-[var(--line)] bg-[var(--bg-2)] p-2 space-y-1.5';
const btn = 'px-2 py-1 text-[11px] font-semibold rounded border border-[var(--line)] bg-[var(--bg-3)] text-[var(--ink)] hover:border-[var(--alu)] disabled:opacity-40';
const btnPrimary = 'px-2 py-1 text-[11px] font-semibold rounded bg-[var(--alu)] text-[var(--accent-ink)] hover:opacity-90 disabled:opacity-40';
const input = 'w-full px-1.5 py-1 text-[11px] rounded border border-[var(--line)] bg-[var(--bg-1)] text-[var(--ink)]';
const label = 'text-[10px] uppercase tracking-wide text-[var(--muted)]';
const fmt = (x: number, d = 2) => (Number.isFinite(x) ? x.toFixed(d) : '–');

const Field = ({ l, children }: { l: string; children: React.ReactNode }) => (<label className="block"><span className={label}>{l}</span>{children}</label>);

export default function AssemblyToolsPanel() {
  const language = useI18nStore((s) => s.language);
  const T = (en: string, tr: string) => t12(language, en, tr);
  const st = useAssemblyToolsStore();
  const parts = useDesignStore((s) => s.parts);
  const mates = useDesignStore((s) => s.mates);
  const selectedId = useDesignStore((s) => s.selectedId);
  const [msg, setMsg] = useState('');

  // dev-only handle so the tools can be exercised from the browser console
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') (window as unknown as Record<string, unknown>).__aluTools = { tools: useAssemblyToolsStore, design: useDesignStore, prepareMate };
  }, []);

  // keep pattern instances following their seeds, even while the panel is closed
  useEffect(() => {
    const pats = useAssemblyToolsStore.getState().patterns;
    if (!pats.length) return;
    const pruned = prunePatterns(parts, pats);
    if (pruned.length !== pats.length || pruned.some((p, i) => p.instanceIds.length !== pats[i].instanceIds.length)) st.set({ patterns: pruned });
    const next = syncPatternInstances(parts, pruned);
    if (next !== parts) useDesignStore.setState({ parts: next });
  }, [parts]); // eslint-disable-line react-hooks/exhaustive-deps

  const tabs: [ToolsTab, string][] = [
    ['pattern', T('Pattern', 'Dizi')], ['check', T('Check', 'Kontrol')], ['explode', T('Explode', 'Patlat')],
    ['display', T('Display', 'Görünüm')], ['measure', T('Measure', 'Ölç')], ['data', T('Data', 'Veri')], ['motion', T('Motion', 'Hareket')],
  ];

  return (
    <>
      <button
        type="button"
        onClick={() => st.set({ open: !st.open })}
        title={T('Assembly tools', 'Montaj araçları')}
        className="absolute bottom-3 left-3 z-[60] flex items-center gap-1 rounded border border-[var(--line)] bg-[var(--bg-2)] px-2 py-1 text-[11px] font-semibold text-[var(--ink)] hover:border-[var(--alu)]"
      >
        <Wrench size={13} /> {T('Assembly tools', 'Montaj araçları')}
      </button>
      {st.open && (
        <div className="absolute bottom-12 left-3 z-[60] w-[340px] max-w-[calc(100%-1.5rem)] max-h-[calc(100%-4rem)] overflow-y-auto rounded border border-[var(--line)] bg-[var(--bg-1)] text-[var(--ink)] shadow-lg">
          <div className="sticky top-0 z-10 bg-[var(--bg-1)] border-b border-[var(--line)] p-1.5">
            <div className="flex items-center justify-between px-1 pb-1">
              <span className="text-[11px] font-bold text-[var(--alu)]">{T('Assembly tools', 'Montaj araçları')}</span>
              <button type="button" onClick={() => st.set({ open: false })} aria-label="close"><X size={13} /></button>
            </div>
            <div className="flex flex-wrap gap-1">
              {tabs.map(([id, name]) => (
                <button key={id} type="button" onClick={() => st.set({ tab: id })}
                  className={`px-1.5 py-0.5 text-[10px] rounded border ${st.tab === id ? 'border-[var(--alu)] text-[var(--alu)]' : 'border-[var(--line)] text-[var(--muted)]'}`}>{name}</button>
              ))}
            </div>
          </div>
          <div className="p-2 space-y-2">
            {st.tab === 'pattern' && <PatternTab T={T} setMsg={setMsg} />}
            {st.tab === 'check' && <CheckTab T={T} />}
            {st.tab === 'explode' && <ExplodeTab T={T} />}
            {st.tab === 'display' && <DisplayTab T={T} />}
            {st.tab === 'measure' && <MeasureTab T={T} />}
            {st.tab === 'data' && <DataTab T={T} setMsg={setMsg} />}
            {st.tab === 'motion' && <MotionTab T={T} setMsg={setMsg} />}
            {msg && <div className="text-[10px] text-[var(--warn)]" data-testid="tools-msg">{msg}</div>}
            <div className="text-[9px] text-[var(--muted)]">{parts.length} {T('parts', 'parça')} · {mates.length} {T('mates', 'mate')}{selectedId ? ` · ${parts.find((p) => p.id === selectedId)?.name ?? ''}` : ''}</div>
          </div>
        </div>
      )}
    </>
  );
}

type TT = { T: (en: string, tr: string) => string };

function PartSelect({ value, onChange, parts }: { value: string; onChange: (v: string) => void; parts: DesignPart[] }) {
  return (
    <select className={input} value={value} onChange={(e) => onChange(e.target.value)}>
      <option value="">—</option>
      {parts.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
    </select>
  );
}

// ───────────────────────────── 1. patterns ─────────────────────────────
function PatternTab({ T, setMsg }: TT & { setMsg: (m: string) => void }) {
  const { patterns, set } = useAssemblyToolsStore();
  const parts = useDesignStore((s) => s.parts);
  const mates = useDesignStore((s) => s.mates);
  const selectedId = useDesignStore((s) => s.selectedId);
  const [kind, setKind] = useState<'linear' | 'circular' | 'mirror'>('linear');
  const [axis, setAxis] = useState('X');
  const [spacing, setSpacing] = useState(50);
  const [count, setCount] = useState(3);
  const [angle, setAngle] = useState(360);
  const [planeOff, setPlaneOff] = useState(0);
  const [src, setSrc] = useState('');
  const seed = parts.find((p) => p.id === selectedId);
  const push = () => useDesignStore.getState().pushHistory();

  const create = () => {
    if (!seed) { setMsg(T('Select a part first.', 'Önce bir parça seçin.')); return; }
    const spec = kind === 'linear' ? { kind, dir: AXES[axis], spacing, count }
      : kind === 'circular' ? { kind, axisDir: AXES[axis], axisPoint: { x: 0, y: 0, z: 0 }, totalAngle: angle, count }
        : { kind, planeNormal: AXES[axis], planePoint: { x: AXES[axis].x * planeOff, y: AXES[axis].y * planeOff, z: AXES[axis].z * planeOff } };
    const { def, instances } = createPattern(seed, spec);
    push();
    useDesignStore.setState((s) => ({ parts: [...s.parts, ...instances] }));
    set({ patterns: [...patterns, def] });
    setMsg('');
  };
  const copy = () => {
    if (!seed) return;
    const r = copyWithMates(parts, mates, [seed.id], { x: spacing, y: 0, z: 0 });
    push();
    useDesignStore.setState((s) => ({ parts: [...s.parts, ...r.parts], mates: [...s.mates, ...r.mates] }));
    setMsg(r.skippedMates ? `${r.skippedMates} ${T('world-frame mates skipped', 'dünya koordinatlı mate atlandı')}` : `${r.mates.length} ${T('mates copied', 'mate kopyalandı')}`);
  };
  const replace = () => {
    const source = parts.find((p) => p.id === src);
    if (!seed || !source || seed.id === source.id) { setMsg(T('Select a part and a replacement.', 'Parça ve yerine geçecek parçayı seçin.')); return; }
    const r = replaceComponent(parts, mates, seed.id, source);
    push();
    useDesignStore.setState({ parts: r.parts, mates: r.mates });
    setMsg(`${r.kept.length} ${T('mates kept', 'mate korundu')}, ${r.dropped.length} ${T('removed (face missing)', 'silindi (yüz yok)')}`);
  };

  return (
    <>
      <div className={card}>
        <div className="text-[10px] text-[var(--muted)]">{T('Seed part', 'Ana parça')}: <b className="text-[var(--ink)]">{seed?.name ?? '—'}</b></div>
        <div className="flex gap-1">
          {(['linear', 'circular', 'mirror'] as const).map((k) => (
            <button key={k} type="button" className={`${btn} ${kind === k ? 'border-[var(--alu)]' : ''}`} onClick={() => setKind(k)}>
              {k === 'linear' ? T('Linear', 'Doğrusal') : k === 'circular' ? T('Circular', 'Dairesel') : T('Mirror', 'Ayna')}
            </button>
          ))}
        </div>
        <div className="grid grid-cols-2 gap-1.5">
          <Field l={kind === 'mirror' ? T('Plane normal', 'Düzlem normali') : T('Axis / direction', 'Eksen / yön')}>
            <select className={input} value={axis} onChange={(e) => setAxis(e.target.value)}>{Object.keys(AXES).map((a) => <option key={a}>{a}</option>)}</select>
          </Field>
          {kind === 'linear' && <Field l={T('Spacing mm', 'Aralık mm')}><input className={input} type="number" value={spacing} onChange={(e) => setSpacing(+e.target.value)} /></Field>}
          {kind === 'circular' && <Field l={T('Total angle °', 'Toplam açı °')}><input className={input} type="number" value={angle} onChange={(e) => setAngle(+e.target.value)} /></Field>}
          {kind === 'mirror' && <Field l={T('Plane offset mm', 'Düzlem ofseti mm')}><input className={input} type="number" value={planeOff} onChange={(e) => setPlaneOff(+e.target.value)} /></Field>}
          {kind !== 'mirror' && <Field l={T('Count (incl. seed)', 'Adet (ana dahil)')}><input className={input} type="number" min={2} value={count} onChange={(e) => setCount(Math.max(2, +e.target.value))} /></Field>}
        </div>
        <button type="button" className={btnPrimary} onClick={create} disabled={!seed}>{T('Create pattern', 'Dizi oluştur')}</button>
      </div>
      <div className={card}>
        <div className="flex gap-1">
          <button type="button" className={btn} onClick={copy} disabled={!seed}>{T('Copy with mates', 'Mate ile kopyala')} (+{spacing} mm X)</button>
        </div>
        <Field l={T('Replace selected with…', 'Seçiliyi şununla değiştir…')}><PartSelect value={src} onChange={setSrc} parts={parts.filter((p) => p.id !== selectedId)} /></Field>
        <button type="button" className={btn} onClick={replace} disabled={!seed || !src}>{T('Replace component', 'Bileşeni değiştir')}</button>
      </div>
      {patterns.length > 0 && (
        <div className={card}>
          {patterns.map((p) => (
            <div key={p.id} className="flex items-center justify-between text-[11px]">
              <span>{p.kind} · {parts.find((x) => x.id === p.seedId)?.name} ×{p.instanceIds.length}</span>
              <button type="button" className={btn} onClick={() => {
                push();
                useDesignStore.setState((s) => ({ parts: s.parts.filter((x) => !p.instanceIds.includes(x.id)) }));
                set({ patterns: patterns.filter((x) => x.id !== p.id) });
              }}>{T('Delete', 'Sil')}</button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

// ───────────────────────────── 1. checks ─────────────────────────────
function CheckTab({ T }: TT) {
  const { interference, clearance, set } = useAssemblyToolsStore();
  const parts = useDesignStore((s) => s.parts);
  const [a, setA] = useState(''); const [b, setB] = useState('');
  const run = () => {
    const hits = checkAssemblyInterference(parts);
    set({ interference: hits, clearance: null, highlightIds: [...new Set(hits.flatMap((h) => [h.aId, h.bId]))] });
  };
  const clr = () => {
    const A = parts.find((p) => p.id === a), B = parts.find((p) => p.id === b);
    if (A && B) set({ clearance: clearanceBetween(A, B), interference: null });
  };
  return (
    <>
      <div className={card}>
        <button type="button" className={btnPrimary} onClick={run}>{T('Check interference', 'Girişim kontrolü')}</button>
        {interference && (interference.length === 0
          ? <div className="text-[11px] text-[var(--ok)]">{T('No interference.', 'Girişim yok.')}</div>
          : <table className="w-full text-[11px]"><thead><tr className="text-[var(--muted)] text-left"><th>{T('Pair', 'Çift')}</th><th className="text-right">mm³</th></tr></thead>
            <tbody>{interference.map((h) => <tr key={h.aId + h.bId} className="text-[var(--bad)]"><td>{h.aName} × {h.bName}</td><td className="text-right">{fmt(h.volumeMm3, 1)}</td></tr>)}</tbody></table>)}
        {interference && <button type="button" className={btn} onClick={() => set({ interference: null, highlightIds: [] })}>{T('Clear highlight', 'Vurguyu temizle')}</button>}
      </div>
      <div className={card}>
        <div className="grid grid-cols-2 gap-1.5">
          <Field l={T('Part A', 'Parça A')}><PartSelect value={a} onChange={setA} parts={parts} /></Field>
          <Field l={T('Part B', 'Parça B')}><PartSelect value={b} onChange={setB} parts={parts} /></Field>
        </div>
        <button type="button" className={btn} onClick={clr} disabled={!a || !b || a === b}>{T('Clearance check', 'Açıklık kontrolü')}</button>
        {clearance && <div className="text-[11px]">{clearance.touching ? T('Parts touch or overlap (0 mm).', 'Parçalar temas ediyor veya kesişiyor (0 mm).') : <>{T('Minimum distance', 'Minimum mesafe')}: <b>{fmt(clearance.distanceMm, 3)} mm</b></>}</div>}
      </div>
    </>
  );
}

// ───────────────────────────── 1. explode ─────────────────────────────
function ExplodeTab({ T }: TT) {
  const s = useAssemblyToolsStore();
  const parts = useDesignStore((x) => x.parts);
  const selectedId = useDesignStore((x) => x.selectedId);
  const raf = useRef(0);
  const animate = (to: number) => {
    cancelAnimationFrame(raf.current);
    const from = useAssemblyToolsStore.getState().explodeT, t0 = performance.now();
    const tick = (now: number) => {
      const v = animatedProgress(from, to, now - t0, 1500);
      useAssemblyToolsStore.getState().setExplodeT(v);
      if (v !== to) raf.current = requestAnimationFrame(tick);
    };
    raf.current = requestAnimationFrame(tick);
  };
  useEffect(() => () => cancelAnimationFrame(raf.current), []);
  const edit = (id: string, patch: Partial<ExplodeStep>) => s.setExplodeSteps(s.explodeSteps.map((x) => (x.id === id ? { ...x, ...patch } : x)));
  return (
    <>
      <div className={card}>
        <div className="flex flex-wrap gap-1">
          <button type="button" className={btn} onClick={() => s.setExplodeSteps(suggestExplodeSteps(parts, 60))}>{T('Auto steps', 'Otomatik adımlar')}</button>
          <button type="button" className={btn} disabled={!selectedId} onClick={() => {
            const p = parts.find((x) => x.id === selectedId); if (!p) return;
            s.setExplodeSteps([...s.explodeSteps, { id: `ex-${Date.now().toString(36)}`, name: p.name, partIds: [p.id], dir: [0, 1, 0], distance: 60 }]);
          }}>{T('Step for selected', 'Seçili için adım')}</button>
          <button type="button" className={btn} onClick={() => s.setExplodeSteps([])}>{T('Clear', 'Temizle')}</button>
        </div>
        <div className="flex items-center gap-2">
          <input type="range" min={0} max={1} step={0.01} value={s.explodeT} onChange={(e) => s.setExplodeT(+e.target.value)} className="flex-1" />
          <span className="text-[11px] w-9 text-right">{Math.round(s.explodeT * 100)}%</span>
        </div>
        <div className="flex gap-1 items-center">
          <button type="button" className={btnPrimary} onClick={() => animate(1)}>{T('Explode', 'Patlat')}</button>
          <button type="button" className={btn} onClick={() => animate(0)}>{T('Collapse', 'Topla')}</button>
          <label className="text-[10px] flex items-center gap-1 ml-auto"><input type="checkbox" checked={s.explodeSequential} onChange={(e) => { s.set({ explodeSequential: e.target.checked }); s.setExplodeT(s.explodeT); }} />{T('Sequential', 'Sıralı')}</label>
        </div>
      </div>
      {s.explodeSteps.map((x, i) => (
        <div key={x.id} className={card}>
          <div className="flex justify-between text-[11px]"><b>{i + 1}. {x.name}</b>
            <button type="button" className="text-[var(--bad)]" onClick={() => s.setExplodeSteps(s.explodeSteps.filter((y) => y.id !== x.id))}>×</button></div>
          <div className="grid grid-cols-4 gap-1">
            {[0, 1, 2].map((k) => (
              <input key={k} className={input} type="number" step={0.1} value={x.dir[k]} title={['X', 'Y', 'Z'][k]}
                onChange={(e) => { const d = [...x.dir] as [number, number, number]; d[k] = +e.target.value; edit(x.id, { dir: d }); }} />
            ))}
            <input className={input} type="number" value={x.distance} title="mm" onChange={(e) => edit(x.id, { distance: +e.target.value })} />
          </div>
        </div>
      ))}
    </>
  );
}

// ───────────────────────────── 2. display ─────────────────────────────
function DisplayTab({ T }: TT) {
  const s = useAssemblyToolsStore();
  const parts = useDesignStore((x) => x.parts);
  const iso = useDesignStore((x) => x.isolatedPartId);
  const secAxis = useDesignStore((x) => x.sectionAxis);
  const secOff = useDesignStore((x) => x.sectionOffset);
  const secInv = useDesignStore((x) => x.sectionInvert);
  const secCap = useDesignStore((x) => x.sectionSolidCap);
  const sec = { axis: secAxis, off: secOff, inv: secInv, cap: secCap };
  const d = useDesignStore;
  const [viewName, setViewName] = useState('');
  return (
    <>
      <div className={card}>
        <div className={label}>{T('Section view', 'Kesit görünümü')}</div>
        <div className="flex gap-1">
          {(['NONE', 'X', 'Y', 'Z'] as const).map((a) => <button key={a} type="button" className={`${btn} ${sec.axis === a ? 'border-[var(--alu)]' : ''}`} onClick={() => d.getState().setSectionAxis(a)}>{a === 'NONE' ? T('Off', 'Kapalı') : a}</button>)}
        </div>
        <input type="range" min={-300} max={300} step={1} value={sec.off} onChange={(e) => d.getState().setSectionOffset(+e.target.value)} disabled={sec.axis === 'NONE'} className="w-full" />
        <div className="flex gap-3 text-[10px]">
          <label><input type="checkbox" checked={sec.inv} onChange={(e) => d.getState().setSectionInvert(e.target.checked)} /> {T('Flip', 'Ters çevir')}</label>
          <label><input type="checkbox" checked={sec.cap} onChange={(e) => d.getState().setSectionSolidCap(e.target.checked)} /> {T('Capped faces', 'Kapaklı yüzey')}</label>
        </div>
      </div>
      <div className={card}>
        <div className={label}>{T('Named views', 'Adlandırılmış görünümler')}</div>
        <div className="flex gap-1">
          <input className={input} placeholder={T('View name', 'Görünüm adı')} value={viewName} onChange={(e) => setViewName(e.target.value)} />
          <button type="button" className={btn} onClick={() => { window.dispatchEvent(new CustomEvent(VIEW_CAPTURE_EVENT, { detail: { name: viewName || `View ${s.namedViews.length + 1}` } })); setViewName(''); }}>{T('Save', 'Kaydet')}</button>
        </div>
        {s.namedViews.map((v) => (
          <div key={v.id} className="flex items-center justify-between text-[11px]">
            <button type="button" className="underline" onClick={() => window.dispatchEvent(new CustomEvent(VIEW_APPLY_EVENT, { detail: v }))}>{v.name}</button>
            <button type="button" className="text-[var(--bad)]" onClick={() => s.set({ namedViews: s.namedViews.filter((x) => x.id !== v.id) })}>×</button>
          </div>
        ))}
      </div>
      <div className={card}>
        <div className={label}>{T('Parts', 'Parçalar')}</div>
        {parts.map((p) => (
          <div key={p.id} className="grid grid-cols-[1fr_auto] gap-1 items-center border-t border-[var(--line)] pt-1 first:border-0">
            <div className="text-[11px] truncate" title={p.name}>{p.name}</div>
            <div className="flex gap-1">
              <button type="button" className={btn} onClick={() => d.getState().updatePart(p.id, { visible: !p.visible })}>{p.visible === false ? T('Show', 'Göster') : T('Hide', 'Gizle')}</button>
              <button type="button" className={`${btn} ${iso === p.id ? 'border-[var(--alu)]' : ''}`} onClick={() => d.getState().setIsolatedPartId(iso === p.id ? null : p.id)}>{T('Isolate', 'İzole')}</button>
            </div>
            <div className="flex items-center gap-1">
              <input type="color" value={/^#[0-9a-f]{6}$/i.test(p.color) ? p.color : '#888888'} onChange={(e) => d.getState().updatePart(p.id, { color: e.target.value })} className="h-5 w-6 p-0 border-0 bg-transparent" />
              <input type="range" min={0.1} max={1} step={0.05} value={p.opacity ?? 1} title={T('Transparency', 'Saydamlık')} onChange={(e) => d.getState().updatePart(p.id, { opacity: +e.target.value })} className="w-20" />
            </div>
            <select className={input} value="" onChange={(e) => {
              const pr = PRESETS.find((x) => x.id === e.target.value); if (!pr) return;
              d.getState().updatePart(p.id, { color: pr.color, opacity: pr.opacity, ...(pr.materialId ? { materialId: pr.materialId } : {}) });
            }}>
              <option value="">{T('Material preset…', 'Malzeme ön ayarı…')}</option>
              {PRESETS.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}
            </select>
          </div>
        ))}
      </div>
    </>
  );
}

// ───────────────────────────── 2. measure ─────────────────────────────
function MeasureTab({ T }: TT) {
  const s = useAssemblyToolsStore();
  const r = s.measureResult;
  const kinds: ['point' | 'edge' | 'face' | 'axis', string][] = [['point', T('Point', 'Nokta')], ['edge', T('Edge', 'Kenar')], ['face', T('Face', 'Yüzey')], ['axis', T('Axis', 'Eksen')]];
  return (
    <div className={card}>
      <div className="flex gap-1">
        {kinds.map(([k, n]) => <button key={k} type="button" className={`${btn} ${s.measureType === k ? 'border-[var(--alu)]' : ''}`} onClick={() => s.set({ measureType: k })}>{n}</button>)}
      </div>
      <div className="flex gap-1">
        <button type="button" className={s.measureActive ? btnPrimary : btn} onClick={() => s.set({ measureActive: !s.measureActive, measurePicks: [], measureResult: null })}>
          {s.measureActive ? T('Picking… (click)', 'Seçim açık (tıklayın)') : T('Start picking', 'Seçimi başlat')}
        </button>
        <button type="button" className={btn} onClick={() => s.set({ measurePicks: [], measureResult: null })}>{T('Clear', 'Temizle')}</button>
      </div>
      <div className="text-[10px] text-[var(--muted)]">{s.measurePicks.length}/2 {T('picked', 'seçildi')}: {s.measurePicks.map((p) => p.kind).join(' → ')}</div>
      {r && (
        <div className="text-[11px] space-y-0.5" data-testid="measure-result">
          <div>{T('Min. distance', 'Min. mesafe')}: <b>{fmt(r.distanceMm, 3)} mm</b>{r.parallel ? ` (${T('parallel', 'paralel')})` : ''}</div>
          {r.angleDeg !== null && <div>{T('Angle', 'Açı')}: <b>{fmt(r.angleDeg, 2)}°</b></div>}
          <div>ΔX {fmt(r.delta[0])} · ΔY {fmt(r.delta[1])} · ΔZ {fmt(r.delta[2])}</div>
        </div>
      )}
    </div>
  );
}

// ───────────────────────────── 3. data ─────────────────────────────
function DataTab({ T, setMsg }: TT & { setMsg: (m: string) => void }) {
  const s = useAssemblyToolsStore();
  const parts = useDesignStore((x) => x.parts);
  const selectedId = useDesignStore((x) => x.selectedId);
  const [onlySel, setOnlySel] = useState(false);
  const [refresh, setRefresh] = useState(0);
  const bom = useMemo(() => buildBomRollup(parts, s.bomOverrides), [parts, s.bomOverrides]);
  const mass = useMemo(() => assemblyMassProperties(parts), [parts, refresh]);
  const ids = onlySel && selectedId ? [selectedId] : undefined;
  const labels = { ...BOM_LABELS_EN, itemNo: T('Item', 'Kalem'), name: T('Part name', 'Parça adı'), qty: T('Qty', 'Adet'), material: T('Material', 'Malzeme'), unitMass: T('Unit mass (kg)', 'Birim kütle (kg)'), totalMass: T('Total mass (kg)', 'Toplam kütle (kg)'), drawingNumber: T('Drawing no.', 'Resim no') };
  const date = new Date().toISOString().slice(0, 10);
  return (
    <>
      <div className={card}>
        <div className={label}>{T('BOM (identical parts rolled up)', 'BOM (aynı parçalar toplanır)')}</div>
        <table className="w-full table-fixed text-[10px]"><colgroup><col style={{ width: "8%" }} /><col style={{ width: "30%" }} /><col style={{ width: "12%" }} /><col style={{ width: "16%" }} /><col style={{ width: "34%" }} /></colgroup>
          <thead><tr className="text-[var(--muted)] text-left"><th>#</th><th>{labels.name}</th><th>{labels.qty}</th><th>kg</th><th>{labels.drawingNumber}</th></tr></thead>
          <tbody>
            {bom.lines.map((l) => (
              <tr key={l.key} className="border-t border-[var(--line)]">
                <td>{l.itemNo}</td><td title={l.material}>{l.name}</td><td>{l.qty}</td><td>{fmt(l.totalMassKg, 3)}</td>
                <td><input className={input} value={l.drawingNumber} onChange={(e) => s.set({ bomOverrides: { ...s.bomOverrides, [l.key]: e.target.value } })} /></td>
              </tr>
            ))}
          </tbody>
        </table>
        <div className="text-[11px]">{T('Total', 'Toplam')}: {bom.totalQty} {T('pcs', 'adet')} · {fmt(bom.totalMassKg, 3)} kg</div>
        <div className="flex gap-1">
          <button type="button" className={btn} onClick={() => download(bomToCsv(bom.lines, labels), `AluCAD_BOM_${date}.csv`, 'text/csv;charset=utf-8')}>CSV</button>
          <button type="button" className={btn} onClick={() => download(bomToXlsx(bom.lines, labels), `AluCAD_BOM_${date}.xlsx`, 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet')}>XLSX</button>
        </div>
      </div>
      <div className={card} data-testid="mass-props">
        <div className="flex justify-between"><span className={label}>{T('Mass properties', 'Kütle özellikleri')}</span><button type="button" className={btn} onClick={() => setRefresh((x) => x + 1)}>↻</button></div>
        <div className="text-[11px] space-y-0.5">
          <div>{T('Mass', 'Kütle')}: <b>{fmt(mass.massKg, 4)} kg</b> · {T('Volume', 'Hacim')}: {fmt(mass.volumeMm3 / 1000, 2)} cm³</div>
          <div>{T('Centre of gravity', 'Ağırlık merkezi')}: X {fmt(mass.cog[0], 2)} · Y {fmt(mass.cog[1], 2)} · Z {fmt(mass.cog[2], 2)} mm</div>
          <div>{T('Principal moments', 'Asal atalet momentleri')} (kg·mm²): {mass.principal.moments.map((m) => m.toExponential(3)).join(' · ')}</div>
        </div>
      </div>
      <div className={card}>
        <div className={label}>{T('Export', 'Dışa aktar')}</div>
        <label className="text-[10px] flex items-center gap-1"><input type="checkbox" checked={onlySel} onChange={(e) => setOnlySel(e.target.checked)} />{T('Selected part only', 'Yalnız seçili parça')}</label>
        <div className="flex gap-1">
          <button type="button" className={btn} onClick={() => { download(assemblyToStep(parts, ids), `AluCAD_Assembly_${date}.step`, 'application/step'); setMsg(T('STEP is faceted (tessellated) solids.', 'STEP, yüzeysel (üçgenli) katı olarak yazılır.')); }}>STEP</button>
          <button type="button" className={btn} onClick={() => download(assemblyToStlBinary(parts, ids), `AluCAD_Assembly_${date}.stl`, 'model/stl')}>STL (bin)</button>
          <button type="button" className={btn} onClick={() => download(assemblyToStlAscii(parts, ids), `AluCAD_Assembly_${date}.stl`, 'model/stl')}>STL (ascii)</button>
        </div>
      </div>
    </>
  );
}

// ───────────────────────────── 4. motion ─────────────────────────────
function MotionTab({ T, setMsg }: TT & { setMsg: (m: string) => void }) {
  const s = useAssemblyToolsStore();
  const parts = useDesignStore((x) => x.parts);
  const mates = useDesignStore((x) => x.mates);
  const drivable = mates.filter(isDrivable);
  const limitable = mates.filter((m) => isDrivable(m) || m.kind === 'distance' || m.kind === 'angle');
  const [keyT, setKeyT] = useState(0);
  const [vals, setVals] = useState<Record<string, number>>({});
  const m = s.motion;
  const setMotion = (patch: Partial<typeof m>) => s.set({ motion: { ...m, ...patch } });
  const mateName = (id: string) => { const x = mates.find((y) => y.id === id); return x?.name || `${x?.kind} ${parts.find((p) => p.id === x?.partBId)?.name ?? ''}`; };
  const unit = (k: string) => (k === 'slider' || k === 'distance' ? 'mm' : '°');
  const setLimit = (id: string, patch: { limitMin?: number | undefined; limitMax?: number | undefined }) =>
    useDesignStore.setState((x) => ({ mates: x.mates.map((y) => (y.id === id ? { ...y, ...patch } : y)) }));
  const num = (v: string) => (v === '' ? undefined : +v);

  const play = () => {
    if (!m.keys.length) { setMsg(T('Add at least one keyframe.', 'En az bir anahtar kare ekleyin.')); return; }
    const run = runMotionStudy(parts, mates, m);
    s.set({ motionRun: run, motionTime: 0, motionPlaying: run.frames.length > 1, poseOverride: run.frames[0]?.poses ?? null });
    setMsg(run.collision ? `${T('Stopped at', 'Durdu')} ${run.stoppedAt?.toFixed(2)} s: ${run.collision.aName} × ${run.collision.bName}` : '');
  };
  return (
    <>
      <div className={card}>
        <div className="grid grid-cols-3 gap-1.5">
          <Field l={T('Duration s', 'Süre s')}><input className={input} type="number" min={0.5} step={0.5} value={m.duration} onChange={(e) => setMotion({ duration: Math.max(0.5, +e.target.value) })} /></Field>
          <Field l="fps"><input className={input} type="number" min={2} max={60} value={m.fps} onChange={(e) => setMotion({ fps: Math.min(60, Math.max(2, +e.target.value)) })} /></Field>
          <div className="text-[10px] pt-3 space-y-0.5">
            <label className="flex gap-1"><input type="checkbox" checked={m.loop} onChange={(e) => setMotion({ loop: e.target.checked })} />{T('Loop', 'Döngü')}</label>
            <label className="flex gap-1"><input type="checkbox" checked={m.collisionStop} onChange={(e) => setMotion({ collisionStop: e.target.checked })} />{T('Stop on collision', 'Çarpışmada dur')}</label>
          </div>
        </div>
        {drivable.length === 0 && <div className="text-[10px] text-[var(--muted)]">{T('Add a hinge, slider or screw mate to drive.', 'Sürmek için menteşe, kızak veya vida mate ekleyin.')}</div>}
        {drivable.length > 0 && (
          <>
            <div className="grid grid-cols-[1fr_70px] gap-1 items-end">
              <div className={label}>{T('Key at time (s)', 'Zaman (s)')}</div>
              <input className={input} type="number" min={0} max={m.duration} step={0.1} value={keyT} onChange={(e) => setKeyT(+e.target.value)} />
              {drivable.map((x) => (
                <React.Fragment key={x.id}>
                  <div className="text-[11px] truncate">{mateName(x.id)} ({unit(x.kind)})</div>
                  <input className={input} type="number" value={vals[x.id] ?? 0} onChange={(e) => setVals({ ...vals, [x.id]: +e.target.value })} />
                </React.Fragment>
              ))}
            </div>
            <button type="button" className={btn} onClick={() => setMotion({ keys: [...m.keys.filter((k) => k.t !== keyT), { t: keyT, values: Object.fromEntries(drivable.map((x) => [x.id, vals[x.id] ?? 0])) }].sort((a, b) => a.t - b.t) })}>{T('Add / update keyframe', 'Anahtar kare ekle / güncelle')}</button>
          </>
        )}
        {m.keys.map((k) => (
          <div key={k.t} className="flex justify-between text-[11px]">
            <span>{k.t.toFixed(2)} s: {Object.entries(k.values).map(([id, v]) => `${v}`).join(' / ')}</span>
            <button type="button" className="text-[var(--bad)]" onClick={() => setMotion({ keys: m.keys.filter((x) => x !== k) })}>×</button>
          </div>
        ))}
        <div className="flex gap-1 flex-wrap">
          <button type="button" className={btnPrimary} onClick={play}>{T('Record & play', 'Kaydet ve oynat')}</button>
          <button type="button" className={btn} onClick={() => s.set({ motionPlaying: false })}>{T('Stop', 'Durdur')}</button>
          <button type="button" className={btn} onClick={() => s.set({ motionPlaying: false, poseOverride: null, motionTime: 0 })}>{T('Reset pose', 'Pozu sıfırla')}</button>
          <button type="button" className={btn} disabled={!s.motionRun} onClick={() => s.motionRun && download(motionToCsv(s.motionRun, parts), 'AluCAD_motion.csv', 'text/csv;charset=utf-8')}>CSV</button>
        </div>
        {s.motionRun && <div className="text-[10px] text-[var(--muted)]">{s.motionRun.frames.length} {T('frames recorded', 'kare kaydedildi')} · t = {s.motionTime.toFixed(2)} s</div>}
      </div>
      <div className={card}>
        <div className={label}>{T('Limit mates (min / max)', 'Limit mate (min / maks)')}</div>
        {limitable.length === 0 && <div className="text-[10px] text-[var(--muted)]">{T('No distance, angle or motion mates yet.', 'Henüz mesafe, açı veya hareket mate yok.')}</div>}
        {limitable.map((x) => (
          <div key={x.id} className="grid grid-cols-[1fr_58px_58px] gap-1 items-center">
            <div className="text-[11px] truncate" title={mateName(x.id)}>{mateName(x.id)} ({unit(x.kind)}){hasLimit(x) ? ' ◆' : ''}</div>
            <input className={input} type="number" placeholder="min" value={x.limitMin ?? ''} onChange={(e) => setLimit(x.id, { limitMin: num(e.target.value) })} />
            <input className={input} type="number" placeholder="max" value={x.limitMax ?? ''} onChange={(e) => setLimit(x.id, { limitMax: num(e.target.value) })} />
          </div>
        ))}
      </div>
    </>
  );
}
