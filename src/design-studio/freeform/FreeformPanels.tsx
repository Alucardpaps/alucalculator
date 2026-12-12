'use client';
/**
 * Freeform panels as separate exports so the studio shell can mount them where it wants:
 * FreeformRibbon (tools), FreeformTree (cage + modifiers) and FreeformInspector (settings,
 * checks, Apply). All read `useFreeformStore`.
 */
import React, { useMemo, useState } from 'react';
import {
  MousePointer2, Spline, Square, ArrowUpFromLine, SquareDashed, Scissors, Slash, Link2, PaintBucket, Merge, Trash2, Eraser,
  Undo2, Redo2, Brush, Box, Cylinder, Circle, Donut, RectangleHorizontal, FlipHorizontal, Layers, Send, AlertTriangle, Check,
  Copy, Grid2x2, Waves, FlipVertical2, Rows3, Plus, Minus,
} from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useDesignStore } from '@/design-studio/designStore';
import { checkTopology, topology, edgeKey } from './mesh';
import { subdivide } from './subdivide';
import { useFreeformStore, present, type Axis } from './freeformStore';
import { checkForApply, applyToAssembly, partToCage, type ApplyCheck } from './freeformBridge';
import type { BrushKind, Falloff } from './sculpt';

const useT = () => { const l = useI18nStore((s) => s.language); return (en: string, tr: string) => t12(l, en, tr); };

function Tool({ icon, label, kbd, onClick, active, disabled, title }: { icon: React.ReactNode; label: string; kbd?: string; onClick: () => void; active?: boolean; disabled?: boolean; title?: string }) {
  return (
    <button type="button" onClick={onClick} disabled={disabled} title={(title || label) + (kbd ? `  (${kbd})` : '')}
      className={`flex min-w-[46px] shrink-0 flex-col items-center gap-0.5 rounded-[var(--radius-s)] border px-1.5 py-1 text-[10px] leading-tight disabled:opacity-35 ${active ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-transparent text-[var(--alu)] hover:bg-[var(--hover)] hover:text-[var(--ink)]'}`}>
      <span className="flex h-4 items-center">{icon}</span>
      <span className="ps-label whitespace-nowrap">{label}</span>
    </button>
  );
}

/** Array step: the cage's X size, so the copies touch and weld. */
function arrayStep(st: { h: { present: { mesh: { v: [number, number, number][] } } }; live: { mesh: { v: [number, number, number][] } } | null }): number {
  const v = (st.live ?? st.h.present).mesh.v;
  if (!v.length) return 20;
  const xs = v.map((p) => p[0]);
  return Math.max(1, Math.max(...xs) - Math.min(...xs));
}

function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="ps-group flex shrink-0 flex-col border-r border-[var(--line)] px-1 last:border-r-0">
      <div className="flex items-end gap-0.5">{children}</div>
      <span className="ps-label text-center text-[9px] uppercase tracking-wide text-[var(--muted)]">{label}</span>
    </div>
  );
}

export function FreeformRibbon() {
  const T = useT();
  const st = useFreeformStore();
  const msg = (ok: boolean, en: string, tr: string) => { if (!ok) st.set({ status: T(en, tr) }); else st.set({ status: '' }); };
  const faces = st.mode === 'face' && st.sel.faces.length > 0;
  return (
    <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-[var(--line)] bg-[var(--bg-1)] px-2 py-1">
      <Group label={T('Select', 'Seçim')}>
        <Tool icon={<MousePointer2 size={15} />} label={T('Vertex', 'Köşe')} kbd="1" active={st.mode === 'vertex'} onClick={() => st.setMode('vertex')} />
        <Tool icon={<Spline size={15} />} label={T('Edge', 'Kenar')} kbd="2" active={st.mode === 'edge'} onClick={() => st.setMode('edge')} />
        <Tool icon={<Square size={15} />} label={T('Face', 'Yüz')} kbd="3" active={st.mode === 'face'} onClick={() => st.setMode('face')} />
      </Group>
      <Group label={T('Model', 'Modelle')}>
        <Tool icon={<ArrowUpFromLine size={15} />} label={T('Extrude', 'Ekstrüzyon')} kbd="E" disabled={!faces} onClick={() => msg(st.extrude(), 'Select faces to extrude', 'Ekstrüzyon için yüz seçin')} />
        <Tool icon={<SquareDashed size={15} />} label="Inset" kbd="I" disabled={!faces} onClick={() => msg(st.inset(), 'Select faces to inset', 'İçe öteleme için yüz seçin')} />
        <Tool icon={<Scissors size={15} />} label={T('Loop cut', 'Döngü kes')} kbd="Ctrl+R" active={st.cutArmed} onClick={() => st.set({ cutArmed: !st.cutArmed })} />
        <Tool icon={<Slash size={15} />} label={T('Bevel', 'Pah')} kbd="Ctrl+B" disabled={st.mode !== 'edge' || !st.sel.edges.length}
          onClick={() => msg(st.bevel(), 'Bevel needs a closed edge loop on quads (Alt+click an edge)', 'Pah için dörtgenler üzerinde kapalı kenar döngüsü gerekir (kenara Alt+tık)')} />
        <Tool icon={<Link2 size={15} />} label={T('Bridge', 'Köprü')} kbd="F" disabled={!(st.mode === 'face' && st.sel.faces.length === 2)} onClick={() => msg(st.bridge(), 'Bridge needs two faces with the same vertex count', 'Köprü için köşe sayısı eşit iki yüz gerekir')} />
        <Tool icon={<PaintBucket size={15} />} label={T('Fill', 'Doldur')} kbd="F" onClick={() => msg(st.fill(), 'No open boundary at the selection', 'Seçimde açık sınır yok')} />
        <Tool icon={<Merge size={15} />} label={T('Merge', 'Birleştir')} kbd="M" onClick={() => msg(st.merge(), 'Select two or more vertices', 'İki veya daha fazla köşe seçin')} />
        <Tool icon={<Eraser size={15} />} label={T('Dissolve', 'Çöz')} disabled={st.mode !== 'edge' || !st.sel.edges.length} onClick={() => msg(st.dissolve(), 'Select edges to dissolve', 'Çözülecek kenarları seçin')} />
        <Tool icon={<Trash2 size={15} />} label={T('Delete', 'Sil')} kbd="X" onClick={() => msg(st.remove(), 'Nothing selected', 'Seçim yok')} />
      </Group>
      <Group label={T('Mesh', 'Ağ')}>
        <Tool icon={<Copy size={15} />} label={T('Duplicate', 'Çoğalt')} kbd="Shift+D" disabled={!faces} onClick={() => msg(st.duplicate(), 'Select faces to duplicate', 'Çoğaltmak için yüz seçin')} />
        <Tool icon={<Grid2x2 size={15} />} label={T('Subdivide', 'Böl')} onClick={() => st.subdivide()} title={T('Flat subdivide: selected faces (or all) into quads', 'Düz bölme: seçili yüzler (ya da tümü) dörtgenlere')} />
        <Tool icon={<Waves size={15} />} label={T('Smooth', 'Yumuşat')} kbd="Shift+S" onClick={() => st.smooth()} />
        <Tool icon={<FlipVertical2 size={15} />} label={T('Flip', 'Ters çevir')} kbd="Alt+N" onClick={() => st.flip()} title={T('Flip normals', 'Normalleri ters çevir')} />
        <Tool icon={<Layers size={15} />} label={T('Solidify', 'Kalınlık')} onClick={() => msg(st.solidify(st.extrudeDist > 0 ? st.extrudeDist : 2), 'Thickness must be > 0', 'Kalınlık 0’dan büyük olmalı')} title={T('Solidify with the extrude distance as wall thickness', 'Ekstrüzyon mesafesi kadar et kalınlığı ver')} />
        <Tool icon={<Rows3 size={15} />} label={T('Array ×3', 'Dizi ×3')} onClick={() => msg(st.array(3, [arrayStep(st), 0, 0]), 'Nothing to array', 'Dizilecek bir şey yok')} title={T('Array modifier: 3 copies along X, touching copies welded', 'Dizi: X boyunca 3 kopya, değen kopyalar kaynaklanır')} />
      </Group>
      <Group label={T('Selection', 'Seçim+')}>
        <Tool icon={<Link2 size={15} />} label={T('Linked', 'Bağlı')} kbd="L" onClick={() => msg(st.selectLinked(), 'Select something first', 'Önce bir şey seçin')} />
        <Tool icon={<Plus size={15} />} label={T('Grow', 'Büyüt')} kbd="Ctrl++" onClick={() => msg(st.grow(1), 'Select something first', 'Önce bir şey seçin')} />
        <Tool icon={<Minus size={15} />} label={T('Shrink', 'Küçült')} kbd="Ctrl+-" onClick={() => msg(st.grow(-1), 'Select something first', 'Önce bir şey seçin')} />
      </Group>
      <Group label={T('Sculpt', 'Heykel')}>
        <Tool icon={<Brush size={15} />} label={T('Sculpt', 'Heykel')} active={st.sculpt.on} onClick={() => st.set({ sculpt: { ...st.sculpt, on: !st.sculpt.on } })} title={T('Brushes on the cage: draw, inflate, grab, smooth, flatten', 'Kafes üzerinde fırçalar: çiz, şişir, tut-çek, yumuşat, düzle')} />
      </Group>
      <Group label={T('History', 'Geçmiş')}>
        <Tool icon={<Undo2 size={15} />} label={T('Undo', 'Geri')} kbd="Ctrl+Z" disabled={!st.h.past.length} onClick={st.undo} />
        <Tool icon={<Redo2 size={15} />} label={T('Redo', 'İleri')} kbd="Ctrl+Y" disabled={!st.h.future.length} onClick={st.redo} />
      </Group>
    </div>
  );
}

export function FreeformTree({ selectedPartName }: { selectedPartName?: string }) {
  const T = useT();
  const st = useFreeformStore();
  const c = present(st);
  const stats = useMemo(() => ({ v: c.mesh.v.length, e: topology(c.mesh).edges.size, f: c.mesh.f.length }), [c.mesh]);
  const row = 'flex items-center gap-1.5 px-2 py-1 text-[12px] text-[var(--alu)]';
  return (
    <aside className="flex w-52 shrink-0 flex-col border-r border-[var(--line)] bg-[var(--bg-1)]">
      <div className="border-b border-[var(--line)] px-2 py-1.5 text-[12px] font-semibold text-[var(--ink)]">{T('Freeform', 'Serbest Form')}{selectedPartName ? ` · ${selectedPartName}` : ''}</div>
      <div className={row}><Box size={13} className="text-[var(--cyan)]" />{T('Cage', 'Kafes')}: {st.baseName}</div>
      <div className="px-6 pb-1 font-mono text-[10px] text-[var(--muted)]">V {stats.v} · E {stats.e} · F {stats.f}</div>
      {c.mirror.length > 0 && <div className={row}><FlipHorizontal size={13} className="text-[var(--cyan)]" />{T('Mirror', 'Ayna')} {c.mirror.map((a) => 'XYZ'[a]).join(' ')}</div>}
      <div className={row}><Layers size={13} className="text-[var(--cyan)]" />{T('Subdivision', 'Alt bölüm')} · {c.subdiv}</div>
      <div className="px-2 pt-2 text-[10px] uppercase tracking-wide text-[var(--muted)]">{T('History', 'Geçmiş')}</div>
      <div className="px-2 font-mono text-[11px] text-[var(--muted)]">{st.h.past.length} {T('steps', 'adım')}{st.h.future.length ? ` · ${st.h.future.length} ${T('redo', 'ileri')}` : ''}</div>
      <div className="mt-auto border-t border-[var(--line)] px-2 py-1.5 text-[10px] leading-snug text-[var(--muted)]">
        {T('Left: select / box · Alt+click: loop · Ctrl+Alt+click: ring · Right: orbit · Middle: pan · G/R/S + X/Y/Z + number · O: soft · [ ]: radius',
          'Sol: seç / kutu · Alt+tık: döngü · Ctrl+Alt+tık: halka · Sağ: döndür · Orta: kaydır · G/R/S + X/Y/Z + sayı · O: yumuşak · [ ]: yarıçap')}
      </div>
    </aside>
  );
}

function Num({ value, onChange, step = 0.5, min }: { value: number; onChange: (v: number) => void; step?: number; min?: number }) {
  return (
    <input type="number" value={Number.isFinite(value) ? value : 0} step={step} min={min}
      onChange={(e) => { const v = Number(e.target.value); if (Number.isFinite(v)) onChange(min !== undefined ? Math.max(min, v) : v); }}
      className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-0.5 font-mono text-[11px] text-[var(--ink)]" />
  );
}

export function FreeformInspector({ onApplied }: { onApplied?: (partId: string) => void }) {
  const T = useT();
  const st = useFreeformStore();
  const c = present(st);
  const [seg, setSeg] = useState(8);
  const [check, setCheck] = useState<ApplyCheck | null>(null);
  const [name, setName] = useState('Freeform');
  const selectedId = useDesignStore((s) => s.selectedId);
  const parts = useDesignStore((s) => s.parts);
  const selected = parts.find((p) => p.id === selectedId);
  const chip = (on: boolean) => `rounded-[var(--radius-s)] border px-1.5 py-1 text-[11px] ${on ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`;
  const sec = 'mb-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2';
  const h = (s: string) => <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--muted)]">{s}</div>;
  const creaseNow = st.mode === 'edge' && st.sel.edges.length ? Math.max(...st.sel.edges.map((k) => c.mesh.crease[k] || 0)) : 0;
  const topo = useMemo(() => checkTopology(c.mesh), [c.mesh]);

  return (
    <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-l border-[var(--line)] bg-[var(--bg-1)] p-2 text-[12px] text-[var(--ink)]">
      <div className={sec}>
        {h(T('Start from', 'Başlangıç'))}
        <div className="mb-1 grid grid-cols-5 gap-1">
          {([['cube', <Box key="c" size={14} />, T('Cube', 'Küp')], ['cylinder', <Cylinder key="y" size={14} />, T('Cylinder', 'Silindir')], ['sphere', <Circle key="s" size={14} />, T('Sphere', 'Küre')], ['plane', <RectangleHorizontal key="p" size={14} />, T('Plane', 'Düzlem')], ['torus', <Donut key="t" size={14} />, T('Torus', 'Simit')]] as const)
            .map(([k, icon, label]) => (
              <button key={k} type="button" title={label} className={`flex flex-col items-center ${chip(false)}`} onClick={() => st.newPrimitive(k, seg)}>{icon}<span className="text-[9px]">{label}</span></button>
            ))}
        </div>
        <label className="flex items-center gap-2 text-[11px] text-[var(--muted)]">{T('Segments', 'Segment')}<Num value={seg} step={1} min={3} onChange={(v) => setSeg(Math.round(v))} /></label>
        {selected && (
          <button type="button" className={`mt-1 w-full ${chip(false)}`} onClick={() => {
            const cage = partToCage(selected.id);
            if (!cage) { st.set({ status: T('This part has no mesh to convert', 'Bu parçada dönüştürülecek ağ yok') }); return; }
            st.load(cage, selected.name, selected.id);
          }}>{T('Convert selected part to freeform', 'Seçili parçayı serbest forma çevir')} · {selected.name}</button>
        )}
      </div>

      <div className={sec}>
        {h(T('Modifiers', 'Değiştiriciler'))}
        <div className="mb-1 flex items-center gap-1">
          <span className="w-24 text-[11px] text-[var(--muted)]">{T('Mirror', 'Ayna')}</span>
          {([0, 1, 2] as Axis[]).map((a) => <button key={a} type="button" className={chip(c.mirror.includes(a))} onClick={() => st.toggleMirror(a)}>{'XYZ'[a]}</button>)}
        </div>
        <div className="flex items-center gap-1">
          <span className="w-24 text-[11px] text-[var(--muted)]">{T('Subdivision', 'Alt bölüm')}</span>
          {[0, 1, 2, 3].map((n) => <button key={n} type="button" className={chip(c.subdiv === n)} onClick={() => st.setSubdiv(n)}>{n}</button>)}
        </div>
        <div className="mt-1 text-[10px] text-[var(--muted)]">Catmull–Clark 1978 · {T('creases', 'kırışık')}: DeRose 1998</div>
      </div>

      <div className={sec}>
        {h(T('Tool settings', 'Araç ayarları'))}
        <div className="grid grid-cols-2 gap-1.5 text-[11px] text-[var(--muted)]">
          <label>{T('Extrude (mm)', 'Ekstrüzyon (mm)')}<Num value={st.extrudeDist} onChange={(v) => st.set({ extrudeDist: v })} /></label>
          <label>{T('Inset (mm)', 'İçe öteleme (mm)')}<Num value={st.insetAmount} min={0} onChange={(v) => st.set({ insetAmount: v })} /></label>
          <label>{T('Bevel width (mm)', 'Pah genişliği (mm)')}<Num value={st.bevelWidth} min={0.01} onChange={(v) => st.set({ bevelWidth: v })} /></label>
          <label>{T('Snap step (mm)', 'Yakalama adımı (mm)')}<Num value={st.snap.step} min={0.01} onChange={(v) => st.set({ snap: { ...st.snap, step: v } })} /></label>
        </div>
        <label className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--alu)]"><input type="checkbox" checked={st.snap.on} onChange={(e) => st.set({ snap: { ...st.snap, on: e.target.checked } })} />{T('Snap to grid (Ctrl while moving: snap to vertex)', 'Izgaraya yakala (taşırken Ctrl: köşeye yakala)')}</label>
        <label className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--alu)]"><input type="checkbox" checked={st.proportional.on} onChange={(e) => st.set({ proportional: { ...st.proportional, on: e.target.checked } })} />{T('Proportional editing (O)', 'Orantılı düzenleme (O)')}</label>
        {st.proportional.on && (
          <div className="mt-1 grid grid-cols-2 gap-1.5 text-[11px] text-[var(--muted)]">
            <label>{T('Radius (mm, [ ])', 'Yarıçap (mm, [ ])')}<Num value={Math.round(st.proportional.radius * 100) / 100} min={0.1} onChange={(v) => st.set({ proportional: { ...st.proportional, radius: v } })} /></label>
            <label>{T('Falloff', 'Düşüş')}
              <select value={st.proportional.falloff} onChange={(e) => st.set({ proportional: { ...st.proportional, falloff: e.target.value as Falloff } })} className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-0.5 text-[11px]">
                <option value="smooth">{T('Smooth', 'Yumuşak')}</option><option value="sphere">{T('Sphere', 'Küre')}</option><option value="linear">{T('Linear', 'Doğrusal')}</option><option value="constant">{T('Constant', 'Sabit')}</option>
              </select>
            </label>
          </div>
        )}
        {st.lastCut && (
          <label className="mt-1 block text-[11px] text-[var(--muted)]">{T('Loop cut slide', 'Döngü kesme kaydırma')} · {st.lastCut.t.toFixed(2)}
            <input type="range" min={0.02} max={0.98} step={0.01} value={st.lastCut.t} onChange={(e) => st.slideCut(Number(e.target.value))} className="w-full" />
          </label>
        )}
        {st.mode === 'edge' && st.sel.edges.length > 0 && (
          <label className="mt-1 block text-[11px] text-[var(--muted)]">{T('Crease of selected edges', 'Seçili kenarların kırışıklığı')} · {creaseNow.toFixed(1)}
            <input type="range" min={0} max={3} step={0.1} value={creaseNow} onChange={(e) => st.setCrease(Number(e.target.value))} className="w-full" />
          </label>
        )}
      </div>

      {st.sculpt.on && (
        <div className={sec}>
          {h(T('Sculpt', 'Heykel'))}
          <div className="mb-1 grid grid-cols-5 gap-1">
            {(['draw', 'inflate', 'grab', 'smooth', 'flatten'] as BrushKind[]).map((b) => (
              <button key={b} type="button" className={chip(st.sculpt.brush === b)} onClick={() => st.set({ sculpt: { ...st.sculpt, brush: b } })}>
                {b === 'draw' ? T('Draw', 'Çiz') : b === 'inflate' ? T('Inflate', 'Şişir') : b === 'grab' ? T('Grab', 'Tut') : b === 'smooth' ? T('Smooth', 'Yumuşat') : T('Flatten', 'Düzle')}
              </button>
            ))}
          </div>
          <div className="grid grid-cols-2 gap-1.5 text-[11px] text-[var(--muted)]">
            <label>{T('Radius (mm)', 'Yarıçap (mm)')}<Num value={st.sculpt.radius} min={0.2} onChange={(v) => st.set({ sculpt: { ...st.sculpt, radius: v } })} /></label>
            <label>{T('Strength', 'Kuvvet')}<Num value={st.sculpt.strength} step={0.05} min={0.01} onChange={(v) => st.set({ sculpt: { ...st.sculpt, strength: Math.min(1, v) } })} /></label>
          </div>
          <div className="mt-1 flex items-center gap-1">
            <span className="text-[11px] text-[var(--muted)]">{T('Symmetry', 'Simetri')}</span>
            {([0, 1, 2] as Axis[]).map((a) => <button key={a} type="button" className={chip(st.sculpt.symmetry.includes(a))} onClick={() => st.set({ sculpt: { ...st.sculpt, symmetry: st.sculpt.symmetry.includes(a) ? st.sculpt.symmetry.filter((x) => x !== a) : [...st.sculpt.symmetry, a] } })}>{'XYZ'[a]}</button>)}
          </div>
          <button type="button" className={`mt-1 w-full ${chip(false)}`} onClick={() => st.commit({ mesh: subdivide(c.mesh, 1), subdiv: Math.max(0, c.subdiv - 1) }, { verts: [], edges: [], faces: [] })}>
            {T('Add detail: bake one subdivision level into the cage', 'Ayrıntı ekle: bir alt bölüm seviyesini kafese işle')}
          </button>
          <div className="mt-1 text-[10px] text-[var(--muted)]">{T('Left-drag paints · Ctrl inverts · brushes move cage vertices', 'Sol sürükle boyar · Ctrl ters çevirir · fırçalar kafes köşelerini oynatır')}</div>
        </div>
      )}

      <div className={sec}>
        {h(T('Cage checks', 'Kafes denetimi'))}
        <div className="font-mono text-[11px]">
          <div className={topo.closed ? 'text-[var(--ok)]' : 'text-[var(--warn)]'}>{topo.closed ? T('✓ closed (watertight)', '✓ kapalı (su geçirmez)') : `${T('open edges', 'açık kenar')}: ${topo.boundaryEdges}`}</div>
          {topo.nonManifoldEdges > 0 && <div className="text-[var(--bad)]">{T('non-manifold edges', 'manifold olmayan kenar')}: {topo.nonManifoldEdges}</div>}
          <div className="text-[var(--muted)]">χ = {topo.euler}</div>
        </div>
      </div>

      <div className={sec}>
        {h(T('Send to assembly', 'Montaja gönder'))}
        <label className="mb-1 block text-[11px] text-[var(--muted)]">{T('Part name', 'Parça adı')}
          <input value={st.partId ? (parts.find((p) => p.id === st.partId)?.name ?? name) : name} disabled={!!st.partId} onChange={(e) => setName(e.target.value)}
            className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[11px] text-[var(--ink)] disabled:opacity-60" />
        </label>
        {!check ? (
          <button type="button" className="w-full rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--alu)] hover:bg-[var(--hover)]" onClick={() => setCheck(checkForApply(c))}>
            {T('Check and apply…', 'Denetle ve uygula…')}
          </button>
        ) : (
          <>
            <div className="mb-1 font-mono text-[11px]">
              <div className={check.topo.closed ? 'text-[var(--ok)]' : 'text-[var(--bad)]'}>{check.topo.closed ? <><Check size={11} className="inline" /> {T('watertight', 'su geçirmez')}</> : <><AlertTriangle size={11} className="inline" /> {T('not watertight', 'su geçirmez değil')} ({check.topo.boundaryEdges})</>}</div>
              <div className={check.minWall < 1 ? 'text-[var(--warn)]' : 'text-[var(--muted)]'}>{T('thinnest wall', 'en ince et')} ≈ {Number.isFinite(check.minWall) ? check.minWall.toFixed(2) : '—'} mm{check.minWall < 1 ? ` · ${T('below 1 mm', '1 mm altında')}` : ''}</div>
              <div className="text-[var(--muted)]">{check.triangles} {T('triangles', 'üçgen')}</div>
            </div>
            <div className="flex gap-1">
              <button type="button" className="flex-1 rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--alu)]" onClick={() => setCheck(null)}>{T('Cancel', 'Vazgeç')}</button>
              <button type="button" className="flex flex-1 items-center justify-center gap-1 rounded-[var(--radius-s)] bg-[var(--ok)] px-2 py-1 text-[11px] text-[var(--accent-ink)]"
                onClick={() => {
                  const id = applyToAssembly(c, st.partId, name);
                  st.set({ partId: id, status: '' });
                  setCheck(null);
                  onApplied?.(id);
                }}><Send size={12} />{st.partId ? T('Update part', 'Parçayı güncelle') : T('Apply as new part', 'Yeni parça olarak uygula')}</button>
            </div>
          </>
        )}
        <div className="mt-2 text-[10px] leading-snug text-[var(--muted)]">
          {T('A freeform body is a triangle mesh: STEP export is a faceted shell (no exact B-rep), and mates use the faceted faces, not analytic cylinders or planes. The cage is stored with the part and reopens for editing.',
            'Serbest form gövde bir üçgen ağdır: STEP dışa aktarımı yüzeyli bir kabuktur (tam B-rep değildir); ilişkiler analitik silindir / düzlem yerine yüzey parçalarını kullanır. Kafes parçayla saklanır ve düzenlemek için yeniden açılır.')}
        </div>
      </div>
      <div className="font-mono text-[10px] text-[var(--muted)]">{T('Units: mm', 'Birim: mm')}</div>
    </aside>
  );
}
