'use client';

/**
 * Direct sheet metal workspace: free base sketch or "Convert to sheet metal" from a solid, edge
 * flanges picked in the 3D view with drag handles, cuts and holes through the Part Studio's own
 * sketch / cut / hole tools, a feature tree with suppress / reorder / delete, undo / redo and a
 * live flat pattern with inline warnings. All engines are pure (see model.ts, convert.ts,
 * partDocCuts.ts); this file is the UI shell.
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import { AlertTriangle, ArrowDown, ArrowUp, Box, Download, Eye, EyeOff, FileSpreadsheet, MousePointer2, PenLine, Redo2, Scissors, Square, Trash2, Undo2, X } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useDesignStore } from '../designStore';
import { Slot, useStudioRegions } from '../v2/studioRegions';
import { usePartStore } from '@/cad/part/partStore';
import { evalExpr } from './expr';
import { clickFlatPoint } from './smActions';
import { modelToDxf, modelBendTable } from './dxf';
import { solidToSheetModel, type BoxFace, type ConvertOptions, type SolidSource } from './convert';
import {
  deleteFeature, flatSize, moveFeature, newModel, regenerate, roundedRectContour, rectContour, toggleSuppress, updateFeature, warningsFor,
  type SmCut, type SmFeature, type SmFlange, type SmModel, type SmRelief, type SmSettings,
} from './model';
import { convertibleParts, insertOrUpdateSheetPart, listSheetParts, modelWithPartDocCuts, openSheetPartInPartStudio, sheetModelOf } from './smAssembly';
import { useSmStore, type SmTool } from './smStore';
import { smClearance } from './collisions';
import { cornerPairs, setCornerJoins, type SmJoin } from './model';
import { runCollisionFix } from './smActions';
import { useFoldCollisions } from './useFoldCollisions';
import type { V2 } from './geom2d';

const SheetMetalViewport = dynamic(() => import('./SheetMetalViewport').then((m) => m.SheetMetalViewport), { ssr: false });

const MATERIALS = ['EN AW-5052 H32 (soft aluminium)', 'EN AW-6061 T6 (hard aluminium)', 'S235 steel', '304 stainless steel', 'CuZn37 brass'];

const inputCls = 'w-full px-1.5 py-1 text-[11px] rounded border border-[var(--line)] bg-[var(--bg-0)] text-[var(--ink)]';
const btnCls = 'px-2 py-1 text-[11px] font-semibold rounded border border-[var(--line)] bg-[var(--bg-2)] text-[var(--ink)] hover:border-[var(--alu)] disabled:opacity-40 flex items-center gap-1';
const btnOn = 'px-2 py-1 text-[11px] font-semibold rounded border border-[var(--alu)] bg-[var(--alu)] text-[var(--accent-ink)] flex items-center gap-1';
const lbl = 'block text-[9px] uppercase tracking-wide text-[var(--muted)]';

type TFn = (en: string, tr: string) => string;

/** Numeric field that accepts typed values and expressions (t, r are the thickness and radius). */
function NumField({ label, value, onChange, vars, step = 1, nullable, testId }: { label: string; value: number | null; onChange: (v: number | null) => void; vars: Record<string, number>; step?: number; nullable?: boolean; testId?: string }) {
  const [text, setText] = useState<string | null>(null);
  const shown = text ?? (value === null ? '' : String(Math.round(value * 100) / 100));
  const bad = text !== null && text !== '' && evalExpr(text, vars) === null;
  const commit = () => {
    if (text === null) return;
    if (text.trim() === '' && nullable) onChange(null);
    else { const v = evalExpr(text, vars); if (v !== null) onChange(Math.round(v * 1000) / 1000); }
    setText(null);
  };
  return (
    <label className="block">
      <span className={lbl}>{label}</span>
      <input
        className={`${inputCls} ${bad ? 'border-[var(--bad)]' : ''}`}
        value={shown}
        data-testid={testId}
        inputMode="decimal"
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') { commit(); (e.target as HTMLInputElement).blur(); }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') { e.preventDefault(); const cur = evalExpr(shown, vars) ?? value ?? 0; onChange(cur + (e.key === 'ArrowUp' ? step : -step)); setText(null); }
        }}
      />
    </label>
  );
}

/* ─────────────────────────── flat pattern view ─────────────────────────── */

function FlatView({ model, onWarnClick, T }: { model: SmModel; onWarnClick: (id: string) => void; T: TFn }) {
  const res = useMemo(() => regenerate(model), [model]);
  const sel = useSmStore((s) => s.selectedId);
  const pad = 12;
  const w = res.bounds.x1 - res.bounds.x0 + 2 * pad, h = res.bounds.y1 - res.bounds.y0 + 2 * pad;
  const path = (p: V2[]) => `M${p.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`).join('L')}Z`;
  const markers = res.warnings.map((wn) => {
    const cut = res.cutLoops.find((c) => c.id === wn.featureId);
    if (cut) { const x = cut.poly.reduce((s, p) => s + p.x, 0) / cut.poly.length, y = cut.poly.reduce((s, p) => s + p.y, 0) / cut.poly.length; return { wn, x, y }; }
    const bl = res.bendLines.find((b) => b.flangeId === wn.featureId);
    return bl ? { wn, x: (bl.p0.x + bl.p1.x) / 2, y: (bl.p0.y + bl.p1.y) / 2 } : null;
  }).filter(Boolean) as Array<{ wn: (typeof res.warnings)[number]; x: number; y: number }>;
  return (
    <svg
      viewBox={`${res.bounds.x0 - pad} ${-(res.bounds.y1 + pad)} ${w} ${h}`}
      className="w-full bg-[var(--bg-0)] border border-[var(--line)] rounded"
      style={{ maxHeight: 260 }}
      data-testid="sm-flat"
      onClick={(e) => {
        const svg = e.currentTarget, r = svg.getBoundingClientRect(), vb = svg.viewBox.baseVal;
        const px = vb.x + ((e.clientX - r.left) * vb.width) / r.width, py = vb.y + ((e.clientY - r.top) * vb.height) / r.height;
        clickFlatPoint({ x: px, y: -py });
      }}
    >
      <g transform="scale(1,-1)">
        {res.outline.map((p, i) => <path key={i} d={path(p)} fill="var(--bg-2)" stroke="var(--ink)" strokeWidth={0.6} />)}
        {res.cutLoops.map((c) => (
          <path key={c.id} d={path(c.poly)} fill="var(--bg-0)" stroke={sel === c.id ? 'var(--alu)' : 'var(--ink)'} strokeWidth={sel === c.id ? 1.4 : 0.6} />
        ))}
        {res.slits.map((s, i) => <line key={i} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} stroke="var(--ink)" strokeWidth={0.6} />)}
        {res.bendLines.map((b) => (
          <g key={b.flangeId}>
            <line x1={b.p0.x} y1={b.p0.y} x2={b.p1.x} y2={b.p1.y} stroke={b.direction === 'up' ? 'var(--cyan)' : 'var(--warn)'} strokeWidth={sel === b.flangeId ? 2 : 1.1} strokeDasharray="6 3" />
          </g>
        ))}
        {markers.map((m, i) => (
          <circle key={i} cx={m.x} cy={m.y} r={4} fill="none" stroke={m.wn.severity === 'error' ? 'var(--bad)' : 'var(--warn)'} strokeWidth={1.2} onClick={(e) => { e.stopPropagation(); onWarnClick(m.wn.featureId); }}>
            <title>{T(m.wn.messageEn, m.wn.messageTr)}</title>
          </circle>
        ))}
      </g>
    </svg>
  );
}

/* ─────────────────────────── start: sketch base / convert ─────────────────────────── */

function StartPanel({ T, onModel }: { T: TFn; onModel: (m: SmModel, replacePartId?: string) => void }) {
  const [tab, setTab] = useState<'sketch' | 'convert' | 'existing'>('convert');
  const [shape, setShape] = useState<'rect' | 'rounded' | 'circle' | 'polygon'>('rect');
  const [dims, setDims] = useState({ w: 100, h: 60, r: 8, d: 80 });
  const [pts, setPts] = useState<V2[]>([]);
  const [settings, setSettings] = useState({ t: 2, r: 2, mat: MATERIALS[2] });
  const parts = useDesignStore((s) => s.parts);
  const sources = useMemo(() => convertibleParts(), [parts]); // eslint-disable-line react-hooks/exhaustive-deps
  const [srcId, setSrcId] = useState<string>('new');
  const [newBox, setNewBox] = useState({ w: 200, d: 100, h: 50 });
  const [opt, setOpt] = useState<{ side: 'inside' | 'outside'; face: BoxFace; lid: number; relief: 'gap' | 'round' | 'square'; replace: boolean }>({ side: 'inside', face: 'bottom', lid: 0, relief: 'gap', replace: true });
  const src: { source: SolidSource; part?: string; note?: string } | null = srcId === 'new' ? { source: { kind: 'box', w: newBox.w, d: newBox.d, h: newBox.h } } : (() => { const s = sources.find((x) => x.part.id === srcId); return s ? { source: s.source, part: s.part.id, note: s.note } : null; })();
  const nEdges = src ? (src.source.kind === 'box' ? 4 : src.source.contour.length) : 4;
  const [bend, setBend] = useState<boolean[]>([]);
  const [closed, setClosed] = useState<number[]>([]);
  const bendEdges = bend.length === nEdges ? bend : Array.from({ length: nEdges }, () => true);
  const convOpts: ConvertOptions = { thickness: settings.t, radius: settings.r, materialName: settings.mat, side: opt.side, baseFace: opt.face, lidFlange: opt.lid, bendEdges, closedCorners: closed, cornerRelief: opt.relief, cornerGap: Math.max(settings.t, 1) };
  const preview = useMemo(() => (src ? solidToSheetModel(src.source, convOpts) : null), [src?.source, settings, opt, bend, closed]); // eslint-disable-line react-hooks/exhaustive-deps
  const prevRes = useMemo(() => (preview ? regenerate(preview.model) : null), [preview]);
  const S = { thickness: settings.t, radius: settings.r, materialName: settings.mat, kOverride: null as number | null, cornerGap: Math.max(settings.t, 1) } satisfies Partial<SmSettings>;

  const polygonOk = pts.length >= 3;
  const createSketch = () => {
    const contour = shape === 'rect' ? rectContour(dims.w, dims.h) : shape === 'rounded' ? roundedRectContour(dims.w, dims.h, dims.r) : shape === 'circle' ? Array.from({ length: 48 }, (_, i) => ({ x: dims.d / 2 + (dims.d / 2) * Math.cos((i * Math.PI) / 24), y: dims.d / 2 + (dims.d / 2) * Math.sin((i * Math.PI) / 24) })) : pts;
    onModel(newModel(contour, S));
  };

  return (
    <div className="absolute inset-0 overflow-auto p-6 bg-[var(--bg-0)]" data-testid="sm-start">
      <div className="max-w-4xl mx-auto space-y-4 text-[var(--ink)]">
        <div className="flex gap-2">
          <button type="button" className={tab === 'convert' ? btnOn : btnCls} onClick={() => setTab('convert')} data-testid="tab-convert"><Box size={13} />{T('Convert to sheet metal', 'Sac metale dönüştür')}</button>
          <button type="button" className={tab === 'sketch' ? btnOn : btnCls} onClick={() => setTab('sketch')} data-testid="tab-sketch"><PenLine size={13} />{T('Sketch a base', 'Taban çiz')}</button>
        </div>
        <div className="grid grid-cols-4 gap-2">
          <NumField label={T('Thickness t mm', 'Kalınlık t mm')} value={settings.t} onChange={(v) => setSettings({ ...settings, t: Math.max(0.2, v ?? 2) })} vars={{}} step={0.5} testId="st-t" />
          <NumField label={T('Inside radius r mm', 'İç yarıçap r mm')} value={settings.r} onChange={(v) => setSettings({ ...settings, r: Math.max(0.2, v ?? 2) })} vars={{ t: settings.t }} step={0.5} testId="st-r" />
          <label className="block col-span-2"><span className={lbl}>{T('Material', 'Malzeme')}</span>
            <select className={inputCls} value={settings.mat} onChange={(e) => setSettings({ ...settings, mat: e.target.value })}>{MATERIALS.map((m) => <option key={m}>{m}</option>)}</select></label>
        </div>

        {tab === 'sketch' && (
          <div className="grid grid-cols-2 gap-4">
            <div className="space-y-2">
              <div className="flex gap-1 flex-wrap">
                {(['rect', 'rounded', 'circle', 'polygon'] as const).map((s) => <button key={s} type="button" className={shape === s ? btnOn : btnCls} onClick={() => setShape(s)}>{s === 'rect' ? T('Rectangle', 'Dikdörtgen') : s === 'rounded' ? T('Rounded rectangle', 'Yuvarlak köşeli') : s === 'circle' ? T('Circle', 'Daire') : T('Polygon (click points)', 'Çokgen (nokta tıkla)')}</button>)}
              </div>
              {shape !== 'circle' && shape !== 'polygon' && (
                <div className="grid grid-cols-3 gap-2">
                  <NumField label="X mm" value={dims.w} onChange={(v) => setDims({ ...dims, w: Math.max(5, v ?? 100) })} vars={{}} testId="sk-w" />
                  <NumField label="Y mm" value={dims.h} onChange={(v) => setDims({ ...dims, h: Math.max(5, v ?? 60) })} vars={{}} testId="sk-h" />
                  {shape === 'rounded' && <NumField label={T('Corner R mm', 'Köşe R mm')} value={dims.r} onChange={(v) => setDims({ ...dims, r: Math.max(0, v ?? 8) })} vars={{}} />}
                </div>
              )}
              {shape === 'circle' && <NumField label={T('Diameter mm', 'Çap mm')} value={dims.d} onChange={(v) => setDims({ ...dims, d: Math.max(5, v ?? 80) })} vars={{}} />}
              {shape === 'polygon' && (
                <div className="space-y-1">
                  <svg viewBox="0 0 300 220" className="w-full border border-[var(--line)] rounded bg-[var(--bg-1)]" onClick={(e) => {
                    const r = e.currentTarget.getBoundingClientRect();
                    const x = Math.round(((e.clientX - r.left) / r.width) * 150), y = Math.round((1 - (e.clientY - r.top) / r.height) * 110);
                    setPts([...pts, { x, y }]);
                  }}>
                    <g transform="scale(2,-2) translate(0,-110)">
                      {pts.length > 1 && <path d={`M${pts.map((p) => `${p.x},${p.y}`).join('L')}${polygonOk ? 'Z' : ''}`} fill="var(--bg-2)" stroke="var(--alu)" strokeWidth={0.8} />}
                      {pts.map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={1.6} fill="var(--cyan)" />)}
                    </g>
                  </svg>
                  <div className="text-[10px] text-[var(--muted)]">{T('Click to add vertices (1 mm grid); edit coordinates below.', 'Köşe eklemek için tıklayın (1 mm ızgara); koordinatları aşağıdan düzenleyin.')}</div>
                  {pts.map((p, i) => (
                    <div key={i} className="grid grid-cols-[18px_1fr_1fr_60px] gap-1 items-center text-[10px]">
                      <span>{i + 1}</span>
                      <input className={inputCls} type="number" value={p.x} onChange={(e) => setPts(pts.map((q, k) => (k === i ? { ...q, x: +e.target.value } : q)))} />
                      <input className={inputCls} type="number" value={p.y} onChange={(e) => setPts(pts.map((q, k) => (k === i ? { ...q, y: +e.target.value } : q)))} />
                      <span className="text-[var(--muted)]">{i < pts.length ? `${Math.hypot(pts[(i + 1) % pts.length].x - p.x, pts[(i + 1) % pts.length].y - p.y).toFixed(1)} mm` : ''}</span>
                    </div>
                  ))}
                  <button type="button" className={btnCls} onClick={() => setPts([])}>{T('Clear', 'Temizle')}</button>
                </div>
              )}
              <button type="button" className={btnOn} disabled={shape === 'polygon' && !polygonOk} onClick={createSketch} data-testid="create-sketch">{T('Create base flange', 'Taban flanşı oluştur')}</button>
            </div>
            <div className="text-[11px] text-[var(--muted)]">{T('The base can be any closed contour. Flanges are then added by clicking its edges in the 3D view.', 'Taban herhangi bir kapalı kontur olabilir. Flanşlar daha sonra 3B görünümde kenarlara tıklanarak eklenir.')}</div>
          </div>
        )}

        {tab === 'convert' && (
          <div className="grid grid-cols-2 gap-4" data-testid="convert-panel">
            <div className="space-y-2">
              <label className="block"><span className={lbl}>{T('Solid', 'Katı')}</span>
                <select className={inputCls} value={srcId} onChange={(e) => { setSrcId(e.target.value); setBend([]); setClosed([]); }} data-testid="conv-source">
                  <option value="new">{T('New box…', 'Yeni kutu…')}</option>
                  {sources.map((s) => <option key={s.part.id} value={s.part.id}>{s.part.name}</option>)}
                </select></label>
              {srcId === 'new' && (
                <div className="grid grid-cols-3 gap-2">
                  <NumField label="W mm" value={newBox.w} onChange={(v) => setNewBox({ ...newBox, w: Math.max(5, v ?? 200) })} vars={{}} testId="box-w" />
                  <NumField label="D mm" value={newBox.d} onChange={(v) => setNewBox({ ...newBox, d: Math.max(5, v ?? 100) })} vars={{}} testId="box-d" />
                  <NumField label="H mm" value={newBox.h} onChange={(v) => setNewBox({ ...newBox, h: Math.max(5, v ?? 50) })} vars={{}} testId="box-h" />
                </div>
              )}
              {src?.note && <div className="text-[10px] text-[var(--warn)]">{src.note}</div>}
              <div className="grid grid-cols-2 gap-2">
                <label className="block"><span className={lbl}>{T('Material side', 'Malzeme tarafı')}</span>
                  <select className={inputCls} value={opt.side} onChange={(e) => setOpt({ ...opt, side: e.target.value as 'inside' | 'outside' })} data-testid="conv-side">
                    <option value="inside">{T('Inside the volume (outer faces kept)', 'Hacmin içinde (dış yüzler korunur)')}</option>
                    <option value="outside">{T('Outside the volume (inner faces kept)', 'Hacmin dışında (iç yüzler korunur)')}</option>
                  </select></label>
                {srcId === 'new' || sources.find((s) => s.part.id === srcId)?.source.kind === 'box' ? (
                  <label className="block"><span className={lbl}>{T('Base face', 'Taban yüzü')}</span>
                    <select className={inputCls} value={opt.face} onChange={(e) => setOpt({ ...opt, face: e.target.value as BoxFace })}>
                      {(['bottom', 'top', 'front', 'back', 'left', 'right'] as BoxFace[]).map((f) => <option key={f} value={f}>{f}</option>)}
                    </select></label>
                ) : <div />}
                <NumField label={T('Lid flange mm (0 = open top)', 'Kapak flanşı mm (0 = açık)')} value={opt.lid} onChange={(v) => setOpt({ ...opt, lid: Math.max(0, v ?? 0) })} vars={{}} testId="conv-lid" />
                <label className="block"><span className={lbl}>{T('Corner relief', 'Köşe boşaltması')}</span>
                  <select className={inputCls} value={opt.relief} onChange={(e) => setOpt({ ...opt, relief: e.target.value as 'gap' | 'round' | 'square' })} data-testid="conv-relief">
                    <option value="gap">{T('Gap only', 'Yalnız aralık')}</option><option value="round">{T('Round', 'Yuvarlak')}</option><option value="square">{T('Square', 'Kare')}</option>
                  </select></label>
              </div>
              <div>
                <span className={lbl}>{T('Edges around the base face: bend (wall) or open', 'Taban kenarları: büküm (duvar) veya açık')}</span>
                <div className="flex gap-2 flex-wrap">
                  {bendEdges.map((b, i) => (
                    <label key={i} className="text-[10px] flex items-center gap-1"><input type="checkbox" checked={b} data-testid={`edge-${i}`} onChange={() => setBend(bendEdges.map((x, k) => (k === i ? !x : x)))} />{T('Edge', 'Kenar')} {i + 1}</label>
                  ))}
                </div>
                <span className={`${lbl} mt-1`}>{T('Corners: rip (gap) or closed', 'Köşeler: yırtık (aralıklı) veya kapalı')}</span>
                <div className="flex gap-2 flex-wrap">
                  {preview?.cornerRoles.map((r, i) => r === 'none' ? null : (
                    <label key={i} className="text-[10px] flex items-center gap-1"><input type="checkbox" checked={r === 'rip'} data-testid={`corner-${i}`} onChange={() => setClosed(closed.includes(i) ? closed.filter((x) => x !== i) : [...closed, i])} />{T('Rip', 'Yırtık')} {i + 1}</label>
                  ))}
                </div>
              </div>
              <label className="text-[10px] flex items-center gap-1"><input type="checkbox" checked={opt.replace} onChange={(e) => setOpt({ ...opt, replace: e.target.checked })} />{T('Replace the solid in the scene', 'Sahnedeki katıyı değiştir')}</label>
              <button type="button" className={btnOn} disabled={!preview} onClick={() => preview && onModel(preview.model, opt.replace ? src?.part : undefined)} data-testid="create-convert">{T('Create sheet-metal part', 'Sac parçayı oluştur')}</button>
            </div>
            <div className="space-y-2 text-[11px]" data-testid="convert-preview">
              {prevRes && (
                <div className="rounded border border-[var(--line)] bg-[var(--bg-1)] p-2 space-y-1">
                  <div>{T('Flat pattern', 'Düz açınım')}: <b data-testid="conv-flat">{flatSize(prevRes).w.toFixed(3)} × {flatSize(prevRes).h.toFixed(3)} mm</b></div>
                  <div>{T('Bend allowance / bend deduction', 'Büküm payı / büküm kaybı')}: {prevRes.bendLines[0] ? `${prevRes.bendLines[0].ba.toFixed(3)} / ${prevRes.bendLines[0].bd.toFixed(3)} mm (K ${prevRes.bendLines[0].k})` : '—'}</div>
                  <div>{T('Walls', 'Duvar')}: {prevRes.bendLines.length} · {T('Unfolds as one piece', 'Tek parça açılır')}: {prevRes.outline.length === 1 ? '✓' : '✗'}</div>
                  {preview?.warnings.map((w, i) => <div key={i} className="text-[var(--warn)]">⚠ {w}</div>)}
                  {prevRes.warnings.filter((w) => w.code !== 'overlap').slice(0, 4).map((w, i) => <div key={i} className="text-[var(--warn)]">⚠ {T(w.messageEn, w.messageTr)}</div>)}
                </div>
              )}
              {prevRes && <FlatPreview res={prevRes} />}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

function FlatPreview({ res }: { res: ReturnType<typeof regenerate> }) {
  const pad = 8, w = res.bounds.x1 - res.bounds.x0 + 2 * pad, h = res.bounds.y1 - res.bounds.y0 + 2 * pad;
  const path = (p: V2[]) => `M${p.map((q) => `${q.x.toFixed(2)},${q.y.toFixed(2)}`).join('L')}Z`;
  return (
    <svg viewBox={`${res.bounds.x0 - pad} ${-(res.bounds.y1 + pad)} ${w} ${h}`} className="w-full bg-[var(--bg-0)] border border-[var(--line)] rounded" style={{ maxHeight: 220 }}>
      <g transform="scale(1,-1)">
        {res.outline.map((p, i) => <path key={i} d={path(p)} fill="var(--bg-2)" stroke="var(--ink)" strokeWidth={0.6} />)}
        {res.bendLines.map((b) => <line key={b.flangeId} x1={b.p0.x} y1={b.p0.y} x2={b.p1.x} y2={b.p1.y} stroke={b.direction === 'up' ? 'var(--cyan)' : 'var(--warn)'} strokeWidth={1} strokeDasharray="5 3" />)}
      </g>
    </svg>
  );
}

/* ─────────────────────────── main workspace ─────────────────────────── */

export interface SheetMetalWorkspaceProps {
  editingPartId?: string | null;
  onClose: () => void;
}

export function SheetMetalWorkspace({ editingPartId = null, onClose }: SheetMetalWorkspaceProps) {
  const regions = useStudioRegions();
  const language = useI18nStore((s) => s.language);
  const T: TFn = (en, tr) => t12(language, en, tr);
  const model = useSmStore((s) => s.model);
  const selectedId = useSmStore((s) => s.selectedId);
  const tool = useSmStore((s) => s.tool);
  const past = useSmStore((s) => s.past.length), future = useSmStore((s) => s.future.length);
  const partId = useSmStore((s) => s.editingPartId);
  const [msg, setMsg] = useState('');
  const [replaceId, setReplaceId] = useState<string | undefined>();
  const res = useMemo(() => (model ? regenerate(model) : null), [model]);
  const collisions = useFoldCollisions(model);
  const fixBusy = useSmStore((s) => s.fixBusy);

  // load the part being edited (or the selected sheet part) once
  const loaded = useRef(false);
  useEffect(() => {
    if (loaded.current) return;
    loaded.current = true;
    const ds = useDesignStore.getState();
    const id = editingPartId || (sheetModelOf(ds.parts.find((p) => p.id === ds.selectedId)) ? ds.selectedId : null);
    const part = id ? ds.parts.find((p) => p.id === id) : undefined;
    const m = sheetModelOf(part);
    if (part && m) {
      const merged = modelWithPartDocCuts(m, part);
      useSmStore.setState({ editingPartId: part.id });
      useSmStore.getState().setModel(merged);
      // the Part Studio hands back its CSG result; replace it by the clean watertight folded part of the model
      if (merged !== m) void insertOrUpdateSheetPart(merged, part.id);
    } else if (!useSmStore.getState().model) {
      useSmStore.setState({ editingPartId: null });
    }
  }, [editingPartId]);

  // dev-only handle for browser checks
  useEffect(() => {
    if (process.env.NODE_ENV !== 'production') { (window as unknown as Record<string, unknown>).__smStore = useSmStore; (window as unknown as Record<string, unknown>).__partStore = usePartStore; }
  }, []);

  // keyboard: undo / redo / delete / escape
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA')) return;
      const st = useSmStore.getState();
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? st.redo() : st.undo(); }
      else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'y') { e.preventDefault(); st.redo(); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && st.selectedId && st.model) { st.commit(deleteFeature(st.model, st.selectedId)); st.select(null); }
      else if (e.key === 'Escape') { st.setTool('select'); st.select(null); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const commit = (m: SmModel) => useSmStore.getState().commit(m);
  const vars: Record<string, number> = model ? { t: model.settings.thickness, r: model.settings.radius } : {};
  const sel = model?.features.find((f) => f.id === selectedId) ?? null;

  const setSettings = (patch: Partial<SmSettings>) => model && commit({ ...model, settings: { ...model.settings, ...patch } });

  const save = async (): Promise<string | null> => {
    if (!model) return null;
    const id = await insertOrUpdateSheetPart(model, partId);
    useSmStore.setState({ editingPartId: id });
    return id;
  };

  const sendToAssembly = async () => {
    if (!model) return;
    const ds = useDesignStore.getState();
    const orig = replaceId ? ds.parts.find((p) => p.id === replaceId) : undefined;
    const id = await insertOrUpdateSheetPart(model, partId, orig ? { at: { ...orig.position }, rotation: { ...orig.rotation } } : undefined);
    if (orig) { useDesignStore.getState().select(orig.id); useDesignStore.getState().deleteSelected(); useDesignStore.getState().select(id); setReplaceId(undefined); }
    useSmStore.setState({ editingPartId: id });
    setMsg(T('Sheet part sent to the assembly.', 'Sac parça montaja gönderildi.'));
    onClose();
  };

  const openPartEditor = async () => {
    const id = await save();
    if (!id) return;
    onClose();
    window.setTimeout(() => openSheetPartInPartStudio(id), 60);
  };

  const download = (data: string, name: string, type: string) => {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const a = document.createElement('a'); a.href = url; a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(url), 800);
  };
  const base = model ? model.name.replace(/\s+/g, '_').toLowerCase() : 'sheet';

  const toolBtn = (id: SmTool, icon: React.ReactNode, label: string) => (
    <button type="button" className={tool === id ? btnOn : btnCls} onClick={() => useSmStore.getState().setTool(id)} data-testid={`tool-${id}`}>{icon}{label}</button>
  );

  if (!model || !res) {
    return (
      <div className="relative w-full h-full flex flex-col bg-[var(--bg-0)] text-[var(--ink)]">
        <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--line)] bg-[var(--bg-1)]">
          <span className="text-[12px] font-bold text-[var(--alu)]">{T('Sheet metal', 'Sac levha')}</span>
          <div className="flex gap-2">
            <button type="button" className={btnCls} onClick={onClose} data-testid="sm-close"><X size={13} />{T('Close', 'Kapat')}</button>
          </div>
        </div>
        <div className="relative flex-1">
          <StartPanel T={T} onModel={(m, rep) => { useSmStore.getState().setModel(m); setReplaceId(rep); }} />
        </div>
      </div>
    );
  }

  const size = flatSize(res);
  const warnCount = res.warnings.length;
  const featureTitle = (f: SmFeature) => f.name;

  const treeContent = (
    <>
          <div className={lbl}>{T('Feature tree', 'Özellik ağacı')}</div>
          <div className={`px-2 py-1 rounded border text-[11px] ${selectedId === null ? 'border-[var(--alu)]' : 'border-[var(--line)]'} bg-[var(--bg-2)]`} onClick={() => useSmStore.getState().select(null)}>{T('Base flange', 'Taban flanşı')} · {model.base.contour.length} {T('edges', 'kenar')}</div>
          {model.features.map((f) => {
            const w = warningsFor(res, f.id);
            const isSel = selectedId === f.id;
            return (
              <div key={f.id} className={`px-2 py-1 rounded border text-[11px] ${isSel ? 'border-[var(--alu)] bg-[var(--bg-3)]' : 'border-[var(--line)] bg-[var(--bg-2)]'} ${f.suppressed ? 'opacity-50' : ''}`} onClick={() => useSmStore.getState().select(f.id)} data-testid={`feat-${f.kind}`}>
                <div className="flex items-center gap-1">
                  <span className="flex-1 truncate">{f.kind === 'flange' ? '⌐ ' : '○ '}{featureTitle(f)}{f.kind === 'cut' && f.source ? ` · ${T('Part editor', 'Part editörü')}` : ''}</span>
                  {w.length > 0 && <span title={w.map((x) => T(x.messageEn, x.messageTr)).join('\n')} className={w.some((x) => x.severity === 'error') ? 'text-[var(--bad)]' : 'text-[var(--warn)]'}><AlertTriangle size={12} /></span>}
                </div>
                {isSel && (
                  <div className="flex gap-1 mt-1">
                    <button type="button" className={btnCls} title={T('Suppress', 'Bastır')} onClick={(e) => { e.stopPropagation(); commit(toggleSuppress(model, f.id)); }}>{f.suppressed ? <EyeOff size={12} /> : <Eye size={12} />}</button>
                    <button type="button" className={btnCls} title={T('Move up', 'Yukarı')} onClick={(e) => { e.stopPropagation(); commit(moveFeature(model, f.id, -1)); }}><ArrowUp size={12} /></button>
                    <button type="button" className={btnCls} title={T('Move down', 'Aşağı')} onClick={(e) => { e.stopPropagation(); commit(moveFeature(model, f.id, 1)); }}><ArrowDown size={12} /></button>
                    <button type="button" className={btnCls} title={T('Delete', 'Sil')} data-testid="feat-delete" onClick={(e) => { e.stopPropagation(); commit(deleteFeature(model, f.id)); useSmStore.getState().select(null); }}><Trash2 size={12} /></button>
                  </div>
                )}
              </div>
            );
          })}
    </>
  );

  return (
    <div className="relative w-full h-full flex flex-col bg-[var(--bg-0)] text-[var(--ink)]" data-testid="sm-workspace">
      {/* top bar */}
      <Slot region="ribbon" className="flex items-center gap-1.5 px-2 py-1.5 border-b border-[var(--line)] bg-[var(--bg-1)] flex-wrap" hostedClassName="flex shrink-0 flex-nowrap items-center gap-1">
        <button type="button" className={btnCls} disabled={!past} onClick={() => useSmStore.getState().undo()} title="Ctrl+Z" data-testid="sm-undo"><Undo2 size={13} />{T('Undo', 'Geri al')}</button>
        <button type="button" className={btnCls} disabled={!future} onClick={() => useSmStore.getState().redo()} title="Ctrl+Y" data-testid="sm-redo"><Redo2 size={13} />{T('Redo', 'Yinele')}</button>
        {collisions.length > 0 && (
          <button type="button" className={btnCls} disabled={fixBusy} onClick={runCollisionFix} data-testid="sm-fix-collisions-ribbon" title={T('Fix collisions', 'Çakışmaları düzelt')}>
            <AlertTriangle size={13} className="text-[var(--bad)]" />{T('Fix collisions', 'Çakışmaları düzelt')} ({collisions.length})
          </button>
        )}
        <span className="w-px h-5 bg-[var(--line)]" />
        {toolBtn('select', <MousePointer2 size={13} />, T('Select', 'Seç'))}
        {toolBtn('flange', <Square size={13} />, T('Edge flange', 'Kenar flanşı'))}
        {toolBtn('hole', <span className="text-[11px]">◯</span>, T('Hole', 'Delik'))}
        {toolBtn('slot', <span className="text-[11px]">▭</span>, T('Slot', 'Yuva'))}
        <button type="button" className={btnCls} onClick={openPartEditor} data-testid="sm-parteditor" title={T('Sketch on any face and Cut / Hole with the Part editor tools', 'Herhangi bir yüzeye eskiz çiz; Part editörünün Kes / Delik araçları')}><Scissors size={13} />{T('Cut / hole (Part editor)', 'Kes / delik (Part editörü)')}</button>
        <span className="w-px h-5 bg-[var(--line)]" />
        <button type="button" className={btnCls} onClick={() => download(modelToDxf(model, res), `${base}_flat.dxf`, 'application/dxf')} data-testid="sm-dxf"><Download size={13} />DXF</button>
        <button type="button" className={btnCls} onClick={() => download('﻿' + ['Seq;Angle;Radius;Direction;K;BA;BD', ...modelBendTable(res).map((r) => [r.sequence, r.angle, r.radius, r.direction, r.k, r.ba, r.bd].join(';'))].join('\r\n'), `${base}_bend_table.csv`, 'text/csv;charset=utf-8')}><FileSpreadsheet size={13} />{T('Bend table', 'Büküm tablosu')}</button>
        <div className="ml-auto flex items-center gap-1.5">
          <button type="button" className={btnCls} onClick={() => { useSmStore.getState().setModel(null); setReplaceId(undefined); }} data-testid="sm-new">{T('New / convert', 'Yeni / dönüştür')}</button>
          <button type="button" className={btnOn} onClick={sendToAssembly} data-testid="sm-send">{partId ? T('Update part', 'Parçayı güncelle') : T('Send to assembly', 'Montaja gönder')}</button>
          <button type="button" className={btnCls} onClick={onClose} data-testid="sm-close"><X size={13} />{T('Close', 'Kapat')}</button>
        </div>
      </Slot>
      {/* settings bar */}
      <Slot region="right" className="grid grid-cols-[repeat(8,minmax(0,1fr))] gap-2 px-2 py-1.5 border-b border-[var(--line)] bg-[var(--bg-1)] items-end" hostedClassName="grid grid-cols-2 gap-2 px-2 py-2 border-b border-[var(--line)] items-end">
        <NumField label={T('Thickness t', 'Kalınlık t')} value={model.settings.thickness} onChange={(v) => setSettings({ thickness: Math.max(0.2, v ?? 2) })} vars={{}} step={0.5} testId="set-t" />
        <NumField label={T('Radius r', 'Yarıçap r')} value={model.settings.radius} onChange={(v) => setSettings({ radius: Math.max(0.2, v ?? 2) })} vars={{ t: model.settings.thickness }} step={0.5} testId="set-r" />
        <label className="block col-span-2"><span className={lbl}>{T('Material', 'Malzeme')}</span>
          <select className={inputCls} value={MATERIALS.includes(model.settings.materialName) ? model.settings.materialName : MATERIALS[2]} onChange={(e) => setSettings({ materialName: e.target.value })}>{MATERIALS.map((m) => <option key={m}>{m}</option>)}</select></label>
        <NumField label={T('K-factor (blank = table)', 'K-faktör (boş = tablo)')} value={model.settings.kOverride} onChange={(v) => setSettings({ kOverride: v })} vars={{}} step={0.01} nullable testId="set-k" />
        <NumField label={T('Corner gap', 'Köşe aralığı')} value={model.settings.cornerGap} onChange={(v) => setSettings({ cornerGap: Math.max(0, v ?? 0) })} vars={{ t: model.settings.thickness }} step={0.5} />
        <label className="block"><span className={lbl}>{T('Corner relief', 'Köşe boşaltması')}</span>
          <select className={inputCls} value={model.settings.cornerRelief ?? 'gap'} onChange={(e) => setSettings({ cornerRelief: e.target.value as 'gap' | 'round' | 'square' })}>
            <option value="gap">{T('Gap only', 'Yalnız aralık')}</option><option value="round">{T('Round', 'Yuvarlak')}</option><option value="square">{T('Square', 'Kare')}</option></select></label>
        <div className="text-[10px] text-[var(--muted)] leading-tight" data-testid="sm-flat-size">{T('Flat', 'Düz')}: <b className="text-[var(--ink)]">{size.w.toFixed(2)} × {size.h.toFixed(2)}</b> mm<br />{warnCount ? <span className="text-[var(--warn)]">{warnCount} {T('warnings', 'uyarı')}</span> : <span className="text-[var(--ok)]">{T('no warnings', 'uyarı yok')}</span>}{collisions.length > 0 && <><br /><span className="text-[var(--bad)]">{collisions.length} {T('collisions', 'çakışma')}</span></>}</div>
      </Slot>

      <div className={regions ? "flex-1 min-h-0 flex" : "flex-1 min-h-0 grid grid-cols-[230px_minmax(0,1fr)_330px]"}>
        {/* feature tree */}
        {/* feature tree: in the shell's left region; inline when that region is closed */}
        {regions && !regions.left ? (
          <div data-testid="sm-tree" className="w-[230px] shrink-0 border-r border-[var(--line)] overflow-auto p-2 space-y-1 bg-[var(--bg-1)]">{treeContent}</div>
        ) : (
          <Slot region="left" testId="sm-tree" className="border-r border-[var(--line)] overflow-auto p-2 space-y-1 bg-[var(--bg-1)]" hostedClassName="min-h-0 flex-1 overflow-auto p-2 space-y-1">{treeContent}</Slot>
        )}

        {/* viewport */}
        <div className="relative min-w-0 min-h-0 flex-1 bg-[var(--bg-0)]">
          <SheetMetalViewport />
          <div className="absolute left-2 bottom-2 right-2 text-[10px] text-[var(--muted)] pointer-events-none">
            {tool === 'flange' ? T('Click a highlighted edge to add a flange.', 'Flanş eklemek için vurgulanan bir kenara tıklayın.') : tool === 'hole' || tool === 'slot' ? T('Click a face to place the cut (or click in the flat pattern).', 'Kesimi yerleştirmek için bir yüzeye tıklayın (ya da düz açınımda).') : T('Click a flange to select it; drag its handles. Ctrl+Z undo.', 'Seçmek için flanşa tıklayın; tutamaçları sürükleyin. Ctrl+Z geri al.')}
          </div>
        </div>

        {/* inspector + flat pattern */}
        <Slot region="right" className="border-l border-[var(--line)] overflow-auto p-2 space-y-2 bg-[var(--bg-1)]" hostedClassName="p-2 space-y-2">
          {sel?.kind === 'flange' && <FlangeInspector f={sel} model={model} vars={vars} T={T} onChange={(p) => commit(updateFeature<SmFlange>(model, sel.id, p))} />}
          {sel?.kind === 'cut' && <CutInspector c={sel} vars={vars} T={T} onChange={(p) => commit(updateFeature<SmCut>(model, sel.id, p))} onPartEditor={sel.source ? () => { void (async () => { const id = await save(); if (id) { onClose(); window.setTimeout(() => openSheetPartInPartStudio(id, { featureId: sel.source!.featureId, featureSubtype: 'feature' }), 60); } })(); } : undefined} />}
          {!sel && <div className="text-[11px] text-[var(--muted)]">{T('Select a feature in the tree or in the view to edit its values.', 'Değerlerini düzenlemek için ağaçtan veya görünümden bir özellik seçin.')}</div>}
          <div>
            <div className={lbl}>{T('Flat pattern (live)', 'Düz açınım (canlı)')}</div>
            <FlatView model={model} T={T} onWarnClick={(id) => useSmStore.getState().select(id)} />
          </div>
          <div className="space-y-1" data-testid="sm-warnings">
            {res.warnings.length === 0 ? <div className="text-[11px] text-[var(--ok)]">{T('No warnings.', 'Uyarı yok.')}</div> : res.warnings.map((w, i) => (
              <div key={i} className={`text-[10px] cursor-pointer ${w.severity === 'error' ? 'text-[var(--bad)]' : 'text-[var(--warn)]'}`} onClick={() => useSmStore.getState().select(w.featureId)}>⚠ {T(w.messageEn, w.messageTr)}</div>
            ))}
          </div>
          <CollisionPanel model={model} res={res} T={T} />
          {msg && <div className="text-[10px] text-[var(--muted)]">{msg}</div>}
        </Slot>
      </div>
    </div>
  );
}

/**
 * Collisions of the folded part (flanges or bends that run into each other) and the
 * "Fix collisions" command. The fix is one history step, so Ctrl+Z / Undo puts it back.
 */
function CollisionPanel({ model, res, T }: { model: SmModel; res: ReturnType<typeof regenerate>; T: TFn }) {
  const col = useFoldCollisions(model);
  const log = useSmStore((s) => s.fixLog);
  const busy = useSmStore((s) => s.fixBusy);
  const shortStraight = res.warnings.some((w) => w.code === 'short-straight');
  const name = (id: string) => (id === 'base' ? T('Base flange', 'Taban flanşı') : model.features.find((f) => f.id === id)?.name ?? id);
  const paramLabel = (p: 'length' | 'start' | 'end') => (p === 'length' ? T('Length (outside) mm', 'Boy (dış) mm') : p === 'start' ? T('Start offset mm', 'Başlangıç ofseti mm') : T('End offset mm', 'Bitiş ofseti mm'));
  const joinKind = useSmStore((s) => s.joinKind);
  const pairs = useMemo(() => cornerPairs(model, res), [model, res]);
  const joinLabel = (k: SmJoin['kind'] | null) => (k === 'miter' ? T('Miter (diagonal seam)', 'Gönye (köşegen dikiş)') : k === 'overlap' ? T('Overlap', 'Bindirme') : k === 'open' ? T('Open corner', 'Açık köşe') : T('None', 'Yok'));
  const current = model.joins?.length ? model.joins[0].kind : null;
  const shownLog = log && (log.model === model || !log.changes.length) ? log : null;
  return (
    <div className="space-y-1 rounded border border-[var(--line)] p-2" data-testid="sm-collisions">
      <div className={lbl}>{T('Corner join', 'Köşe birleşimi')}</div>
      <div className="grid grid-cols-2 gap-1" data-testid="sm-join-kinds">
        {(['miter', 'overlap', 'open', null] as const).map((k) => (
          <button key={k ?? 'none'} type="button" className={joinKind === k ? btnOn : btnCls} onClick={() => useSmStore.getState().set({ joinKind: k })} data-testid={`sm-join-${k ?? 'none'}`}>{joinLabel(k)}</button>
        ))}
      </div>
      <JoinSketch kind={joinKind} />
      <button type="button" className={btnCls} disabled={!pairs.length && !model.joins?.length} data-testid="sm-join-apply"
        onClick={() => useSmStore.getState().commit(setCornerJoins(model, joinKind, Math.ceil(2 * smClearance(model) * 100) / 100))}>
        {T('Apply to all corners', 'Tüm köşelere uygula')} ({pairs.length})
      </button>
      <div className="text-[10px] text-[var(--muted)]">
        {pairs.length ? `${T('Corners found', 'Bulunan köşe')}: ${pairs.length} · ${T('Current', 'Şu an')}: ${joinLabel(current)}` : T('No two flanges meet at a corner in one plane.', 'Aynı düzlemde köşede buluşan iki flanş yok.')}
      </div>
      <div className={`${lbl} pt-1`}>{T('Collision check', 'Çakışma kontrolü')}</div>
      {col.length === 0 && !shortStraight && <div className="text-[11px] text-[var(--ok)]">{T('No collisions (clearance {c} mm).', 'Çakışma yok (emniyet aralığı {c} mm).').replace('{c}', smClearance(model).toFixed(2))}</div>}
      {col.map((c, i) => (
        <div key={i} className="cursor-pointer text-[10px] text-[var(--bad)]" onClick={() => useSmStore.getState().select(c.b === 'base' ? c.a : c.b)}>
          ⚠ {name(c.a)} ↔ {name(c.b)}: {c.gap < 0 ? T('overlap {v} mm', '{v} mm iç içe').replace('{v}', (-c.gap).toFixed(2)) : T('gap {v} mm < clearance', 'boşluk {v} mm < emniyet aralığı').replace('{v}', c.gap.toFixed(2))}
        </div>
      ))}
      <button type="button" className={btnCls} disabled={busy || (!col.length && !shortStraight)} onClick={runCollisionFix} data-testid="sm-fix-collisions">
        <AlertTriangle size={12} />{busy ? '…' : T('Fix collisions', 'Çakışmaları düzelt')}
      </button>
      {shownLog && (
        <div className="space-y-0.5 border-t border-[var(--line)] pt-1 font-mono text-[10px]" data-testid="sm-fix-log">
          {shownLog.changes.map((c, i) => (
            <div key={i} className="text-[var(--cyan)]">
              {c.param === 'join'
                ? `${c.name} · ${T('Corner join', 'Köşe birleşimi')}: ${joinLabel(c.from)} → ${joinLabel(c.to)}`
                : `${c.name} · ${paramLabel(c.param)}: ${c.from === null ? '—' : c.from.toFixed(2)} → ${c.to.toFixed(2)}`}
            </div>
          ))}
          {!shownLog.changes.length && <div className="text-[var(--muted)]">{T('Nothing could be changed automatically.', 'Otomatik değiştirilebilecek bir şey bulunamadı.')}</div>}
          {shownLog.remaining.length > 0 && <div className="text-[var(--warn)]">{T('{n} collision(s) need a manual change.', '{n} çakışma için elle değişiklik gerekiyor.').replace('{n}', String(shownLog.remaining.length))}</div>}
          {shownLog.changes.length > 0 && <div className="text-[var(--muted)]">{T('Undo with Ctrl+Z or the Undo button.', 'Ctrl+Z veya Geri al ile geri alınır.')}</div>}
        </div>
      )}
    </div>
  );
}

/** Top-view sketch of the chosen corner join (two lips at a box corner), drawn with theme tokens. */
function JoinSketch({ kind }: { kind: SmJoin['kind'] | null }) {
  // box corner at (20, 20), walls along +x and +y, outward lips 0…20 beyond them
  const lipA = kind === 'miter' ? 'M20,20 L60,20 L60,0 L0,0 Z' : kind === 'overlap' ? 'M0,0 L60,0 L60,20 L0,20 Z' : 'M20,0 L60,0 L60,20 L20,20 Z';
  const lipB = kind === 'miter' ? 'M20,20 L20,60 L0,60 L0,0 Z' : kind === 'overlap' ? 'M0,22 L20,22 L20,60 L0,60 Z' : 'M0,20 L20,20 L20,60 L0,60 Z';
  return (
    <svg viewBox="-4 -4 68 68" className="h-14 w-14" aria-hidden data-testid="sm-join-sketch">
      <rect x="20" y="20" width="40" height="40" fill="none" stroke="var(--line)" strokeDasharray="2 2" />
      <path d={lipA} fill="var(--bg-3)" stroke="var(--cyan)" strokeWidth="1.2" />
      <path d={lipB} fill="var(--bg-3)" stroke="var(--alu)" strokeWidth="1.2" />
      {kind === 'miter' && <line x1="0" y1="0" x2="20" y2="20" stroke="var(--ink)" strokeWidth="0.8" />}
    </svg>
  );
}

function FlangeInspector({ f, model, vars, T, onChange }: { f: SmFlange; model: SmModel; vars: Record<string, number>; T: TFn; onChange: (p: Partial<SmFlange>) => void }) {
  const parentLen = f.parent.kind === 'base' ? (() => { const c = model.base.contour, a = c[f.parent.edge], b = c[(f.parent.edge + 1) % c.length]; return a && b ? Math.hypot(b.x - a.x, b.y - a.y) : 0; })() : 0;
  return (
    <div className="space-y-2" data-testid="flange-inspector">
      <div className="text-[11px] font-bold">{f.name}</div>
      <div className="grid grid-cols-2 gap-2">
        <NumField label={T('Length (outside) mm', 'Boy (dış) mm')} value={f.length} onChange={(v) => onChange({ length: Math.max(1, v ?? 20) })} vars={vars} testId="fl-length" />
        <NumField label={T('Angle °  (− = down)', 'Açı °  (− = aşağı)')} value={f.angle} onChange={(v) => onChange({ angle: Math.max(-175, Math.min(175, v ?? 90)) || 90 })} vars={vars} testId="fl-angle" />
        <NumField label={T('Start offset mm', 'Başlangıç ofseti mm')} value={f.start} nullable onChange={(v) => onChange({ start: v })} vars={vars} testId="fl-start" />
        <NumField label={T(`End mm (edge ${parentLen.toFixed(0)})`, `Bitiş mm (kenar ${parentLen.toFixed(0)})`)} value={f.end} nullable onChange={(v) => onChange({ end: v })} vars={vars} testId="fl-end" />
        <NumField label={T('Radius mm (blank = default)', 'Yarıçap mm (boş = varsayılan)')} value={f.radius ?? null} nullable onChange={(v) => onChange({ radius: v ?? undefined })} vars={vars} />
        <label className="block"><span className={lbl}>{T('Position', 'Konum')}</span>
          <select className={inputCls} value={f.position} onChange={(e) => onChange({ position: e.target.value as 'flush' | 'tangent' })}>
            <option value="flush">{T('Material inside (outer flush)', 'Malzeme içte (dış hizalı)')}</option><option value="tangent">{T('Bend outside (starts at edge)', 'Büküm dışta (kenarda başlar)')}</option></select></label>
        <label className="block"><span className={lbl}>{T('Relief', 'Boşaltma')}</span>
          <select className={inputCls} value={f.relief} onChange={(e) => onChange({ relief: e.target.value as SmRelief })}>
            <option value="rectangular">{T('Rectangular', 'Dikdörtgen')}</option><option value="obround">{T('Obround', 'Oval')}</option><option value="tear">{T('Tear', 'Yırtma')}</option><option value="none">{T('None', 'Yok')}</option></select></label>
        <NumField label={T('Relief width / depth', 'Boşaltma genişlik')} value={f.reliefWidth ?? null} nullable onChange={(v) => onChange({ reliefWidth: v ?? undefined })} vars={vars} />
      </div>
    </div>
  );
}

function CutInspector({ c, vars, T, onChange, onPartEditor }: { c: SmCut; vars: Record<string, number>; T: TFn; onChange: (p: Partial<SmCut>) => void; onPartEditor?: () => void }) {
  return (
    <div className="space-y-2" data-testid="cut-inspector">
      <div className="text-[11px] font-bold">{c.name}</div>
      {c.source ? (
        <div className="space-y-1">
          <div className="text-[10px] text-[var(--muted)]">{T('This cut comes from a Part editor feature; edit its sketch or values there.', 'Bu kesim bir Part editörü özelliğinden gelir; eskizini veya değerlerini orada düzenleyin.')}</div>
          <button type="button" className={btnCls} onClick={onPartEditor}><Scissors size={12} />{T('Edit in Part editor', 'Part editöründe düzenle')}</button>
        </div>
      ) : (
        <div className="grid grid-cols-2 gap-2">
          <label className="block"><span className={lbl}>{T('Shape', 'Şekil')}</span>
            <select className={inputCls} value={c.shape} onChange={(e) => onChange({ shape: e.target.value as SmCut['shape'] })}>
              <option value="circle">{T('Hole', 'Delik')}</option><option value="slot">{T('Slot', 'Yuva')}</option><option value="rect">{T('Rectangle', 'Dikdörtgen')}</option></select></label>
          <div />
          <NumField label={c.face.kind === 'flange' ? T('Position u mm', 'Konum u mm') : 'X mm'} value={c.x} onChange={(v) => onChange({ x: v ?? 0 })} vars={vars} testId="cut-x" />
          <NumField label={c.face.kind === 'flange' ? T('Position b mm', 'Konum b mm') : 'Y mm'} value={c.y} onChange={(v) => onChange({ y: v ?? 0 })} vars={vars} testId="cut-y" />
          {c.shape === 'circle' && <NumField label={T('Diameter mm', 'Çap mm')} value={c.d ?? 6} onChange={(v) => onChange({ d: Math.max(0.5, v ?? 6) })} vars={vars} testId="cut-d" />}
          {c.shape !== 'circle' && <NumField label={T('Length mm', 'Uzunluk mm')} value={c.w ?? 20} onChange={(v) => onChange({ w: Math.max(0.5, v ?? 20) })} vars={vars} />}
          {c.shape !== 'circle' && <NumField label={T('Width mm', 'Genişlik mm')} value={c.h ?? 6} onChange={(v) => onChange({ h: Math.max(0.5, v ?? 6) })} vars={vars} />}
          {c.shape !== 'circle' && <NumField label={T('Rotation °', 'Dönüş °')} value={c.rot ?? 0} onChange={(v) => onChange({ rot: v ?? 0 })} vars={vars} />}
        </div>
      )}
    </div>
  );
}

export { listSheetParts };
