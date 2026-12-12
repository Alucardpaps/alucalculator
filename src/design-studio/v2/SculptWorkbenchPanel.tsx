'use client';

/**
 * Sculpt & Surface workbench panel (V2 studio).
 *
 * Brush controls for the in-viewport sculpt mode plus Sculta-inspired mesh
 * tools: subdivide, twist / taper / bend deformers, a mesh invariant
 * inspector (watertight, non-manifold, genus, volume) and a planar section
 * query. All math lives in `src/design-studio/meshKernel` (headless).
 */

import React, { useMemo, useState } from 'react';
import { X, Brush, Undo2, RotateCcw, Grid3x3, Activity, Scissors, Waves } from 'lucide-react';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { useDesignStore, type DesignPart, type SculptBrush } from '@/design-studio/designStore';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import {
  computeMeshInvariants,
  meshKernelMetadata,
  sectionMesh,
  type DeformKind,
  type IndexedMesh,
  type SectionAxis,
} from '@/design-studio/meshKernel';
import {
  SCULPT_MAX_TRIANGLES,
  bakeSculptMesh,
  canUndoSculpt,
  deformSculptMesh,
  geometryToIndexedMesh,
  getSculptGeometry,
  isSculptBaked,
  subdividePartForSculpt,
  undoSculptStroke,
} from '@/design-studio/sculpt/sculptSession';

interface Props {
  onClose?: () => void;
  onNotification?: (msg: string) => void;
}

const BRUSHES: Array<{ id: SculptBrush; en: string; tr: string }> = [
  { id: 'draw', en: 'Draw', tr: 'Çiz' },
  { id: 'clay', en: 'Clay', tr: 'Kil' },
  { id: 'inflate', en: 'Inflate', tr: 'Şişir' },
  { id: 'smooth', en: 'Smooth', tr: 'Yumuşat' },
  { id: 'pinch', en: 'Pinch', tr: 'Sıkıştır' },
  { id: 'flatten', en: 'Flatten', tr: 'Düzle' },
  { id: 'grab', en: 'Grab', tr: 'Tut-Çek' },
];

const chip = (active: boolean) =>
  `px-1.5 py-0.5 rounded-[var(--radius-s)] border text-[10px] font-semibold transition-colors focus-visible:[box-shadow:var(--focus-ring)] ${
    active
      ? 'bg-[var(--accent-soft)] border-[var(--accent-line)] text-[var(--cyan)]'
      : 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'
  }`;

const actionBtn =
  'flex items-center justify-center gap-1 px-2 py-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] text-[var(--ink)] text-[10px] font-semibold hover:bg-[var(--hover)] disabled:opacity-40 disabled:cursor-not-allowed focus-visible:[box-shadow:var(--focus-ring)]';

function Section({ title, icon, children }: { title: string; icon: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="px-3 py-2 border-b border-[var(--line)] space-y-1.5">
      <div className="flex items-center gap-1.5 text-[10px] font-semibold text-[var(--alu-dim)] uppercase">
        {icon}
        <span>{title}</span>
      </div>
      {children}
    </div>
  );
}

function Row({ label, value, tone }: { label: string; value: React.ReactNode; tone?: 'ok' | 'warn' | 'bad' }) {
  const color = tone === 'ok' ? 'text-[var(--ok)]' : tone === 'bad' ? 'text-[var(--bad)]' : tone === 'warn' ? 'text-[var(--warn)]' : 'text-[var(--ink)]';
  return (
    <div className="flex items-center justify-between gap-2">
      <span className="text-[var(--muted)]">{label}</span>
      <span className={`font-mono tabular-nums ${color}`}>{value}</span>
    </div>
  );
}

export function SculptWorkbenchPanel({ onClose, onNotification }: Props) {
  const { language } = useI18nStore();
  const tt = (en: string, tr: string) => t12(language, en, tr);

  const selected = useDesignStore((s) => s.getSelected());
  const sculptBrush = useDesignStore((s) => s.sculptBrush);
  const setSculptBrush = useDesignStore((s) => s.setSculptBrush);
  const sculptRadius = useDesignStore((s) => s.sculptRadius);
  const setSculptRadius = useDesignStore((s) => s.setSculptRadius);
  const sculptStrength = useDesignStore((s) => s.sculptStrength);
  const setSculptStrength = useDesignStore((s) => s.setSculptStrength);
  const sculptDirection = useDesignStore((s) => s.sculptDirection);
  const setSculptDirection = useDesignStore((s) => s.setSculptDirection);
  const sculptSymmetry = useDesignStore((s) => s.sculptSymmetry);
  const setSculptSymmetry = useDesignStore((s) => s.setSculptSymmetry);
  const sculptSymmetryAxis = useDesignStore((s) => s.sculptSymmetryAxis);
  const setSculptSymmetryAxis = useDesignStore((s) => s.setSculptSymmetryAxis);
  const sculptVersion = useDesignStore((s) => s.sculptVersion);
  const resetSculpt = useDesignStore((s) => s.resetSculpt);

  const [deformKind, setDeformKind] = useState<DeformKind>('twist');
  const [deformAxis, setDeformAxis] = useState<SectionAxis>('y');
  const [deformAmount, setDeformAmount] = useState<number>(45);
  const [sectionAxis, setSectionAxis] = useState<SectionAxis>('y');
  const [sectionT, setSectionT] = useState<number>(0.5);

  const baked = selected ? isSculptBaked(selected) : false;
  // The selected part's live holes/cuts sit in the store (same rule as the viewport).
  const storeHoles = useDesignStore((s) => s.holes);
  const storeCuts = useDesignStore((s) => s.cuts);
  const partGeometry = (part: DesignPart) => createCustomGeometry(part, false, storeHoles, storeCuts);

  // Indexed (welded) mesh of the selected part: the live sculpt mesh when baked,
  // otherwise its current parametric/CSG geometry.
  const mesh: IndexedMesh | null = useMemo(() => {
    if (!selected) return null;
    try {
      const live = baked ? getSculptGeometry(selected.id) : null;
      if (live && live.getIndex()) {
        return {
          positions: live.getAttribute('position').array as Float32Array,
          indices: live.getIndex()!.array as Uint32Array,
        };
      }
      return geometryToIndexedMesh(partGeometry(selected));
    } catch {
      return null;
    }
    // sculptVersion: re-read after each committed stroke / deform
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selected?.id, selected?.params, selected?.holes, selected?.cuts, storeHoles, storeCuts, baked, sculptVersion]);

  const report = useMemo(() => (mesh ? computeMeshInvariants(mesh) : null), [mesh]);

  const section = useMemo(() => {
    if (!mesh || !report || report.faces === 0) return null;
    const ai = sectionAxis === 'x' ? 0 : sectionAxis === 'y' ? 1 : 2;
    const lo = report.bbox.min[ai], hi = report.bbox.max[ai];
    const value = lo + (hi - lo) * sectionT;
    return { value, res: sectionMesh(mesh, sectionAxis, value) };
  }, [mesh, report, sectionAxis, sectionT]);

  const traceHash = useMemo(() => {
    if (!report || !selected) return null;
    const md = meshKernelMetadata('inspect', { partId: selected.id, faces: report.faces }, report);
    return md.calculationHash.slice(0, 12);
  }, [report, selected]);

  // 1 model unit = 10 mm in the design studio.
  const cm3 = (v: number) => v.toFixed(v < 10 ? 3 : 1);
  const mm = (u: number) => (u * 10).toFixed(1);

  const ensureBaked = (): boolean => {
    if (!selected) {
      onNotification?.(tt('Select a part first', 'Önce bir parça seçin'));
      return false;
    }
    if (baked) return true;
    const geom = partGeometry(selected);
    bakeSculptMesh(selected, geom, Math.max(0.05, sculptRadius / 10 / 4));
    return true;
  };

  const onSubdivide = () => {
    if (!selected) return;
    const ok = subdividePartForSculpt(selected, () => partGeometry(selected), Math.max(0.05, sculptRadius / 40));
    if (!ok) onNotification?.(tt(`Triangle limit reached (${SCULPT_MAX_TRIANGLES.toLocaleString()})`, `Üçgen sınırına ulaşıldı (${SCULPT_MAX_TRIANGLES.toLocaleString('tr-TR')})`));
  };

  const onDeform = () => {
    if (!ensureBaked() || !selected) return;
    const ok = deformSculptMesh(selected.id, { kind: deformKind, axis: deformAxis, amount: deformAmount });
    onNotification?.(ok
      ? tt(`${deformKind} applied along ${deformAxis.toUpperCase()}`, `${deformAxis.toUpperCase()} ekseninde deformasyon uygulandı`)
      : tt('Part is flat along that axis', 'Parça bu eksende düz'));
  };

  const onUndo = () => {
    if (!selected) return;
    if (!undoSculptStroke(selected.id)) onNotification?.(tt('Nothing to undo', 'Geri alınacak işlem yok'));
  };

  const canUndo = selected ? canUndoSculpt(selected.id) : false;
  const deformLabel = deformKind === 'taper' ? tt('End scale', 'Uç ölçeği') : tt('Angle °', 'Açı °');

  return (
    <div className="absolute top-3 right-4 z-30 w-72 max-w-[calc(100vw-2rem)] max-h-[calc(100%-1.5rem)] overflow-y-auto bg-[var(--bg-1)] border border-[var(--line)] rounded-[var(--radius-m)] shadow-[var(--shadow-2)] text-[11px] text-[var(--ink)]">
      <div className="flex items-center justify-between px-3 py-2 border-b border-[var(--line)] bg-[var(--bg-2)] rounded-t-[var(--radius-m)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <Brush size={14} className="text-[var(--cyan)] shrink-0" />
          <span className="font-semibold text-[var(--ink)]">{tt('Sculpt & Surface', 'Heykel & Yüzey')}</span>
        </div>
        {onClose && (
          <button type="button" onClick={onClose} aria-label={tt('Close', 'Kapat')} className="p-0.5 rounded-[var(--radius-s)] text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]">
            <X size={14} />
          </button>
        )}
      </div>

      <div className="px-3 py-1.5 border-b border-[var(--line)] text-[10px]">
        {selected ? (
          <div className="flex items-center justify-between gap-2">
            <span className="truncate text-[var(--alu)]">{selected.name}</span>
            <span className={`font-mono ${baked ? 'text-[var(--cyan)]' : 'text-[var(--muted)]'}`}>
              {baked ? tt('MESH', 'MESH') : tt('PARAMETRIC', 'PARAMETRİK')}
            </span>
          </div>
        ) : (
          <span className="text-[var(--warn)]">{tt('Click a part in the viewport to sculpt it', 'Yontmak için görünümde bir parçaya tıklayın')}</span>
        )}
      </div>

      <Section title={tt('Brush', 'Fırça')} icon={<Brush size={11} />}>
        <div className="flex flex-wrap gap-1">
          {BRUSHES.map((b) => (
            <button key={b.id} type="button" className={chip(sculptBrush === b.id)} onClick={() => setSculptBrush(b.id)} aria-pressed={sculptBrush === b.id}>
              {tt(b.en, b.tr)}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <button type="button" className={chip(sculptDirection === 'add')} onClick={() => setSculptDirection('add')} aria-pressed={sculptDirection === 'add'}>+ {tt('Add', 'Ekle')}</button>
          <button type="button" className={chip(sculptDirection === 'sub')} onClick={() => setSculptDirection('sub')} aria-pressed={sculptDirection === 'sub'}>− {tt('Subtract', 'Çıkar')}</button>
        </div>
        <label className="flex items-center gap-2">
          <span className="w-16 text-[var(--muted)]">{tt('Radius', 'Yarıçap')}</span>
          <input type="range" min={5} max={100} step={1} value={sculptRadius} onChange={(e) => setSculptRadius(Number(e.target.value))} className="flex-1 accent-[var(--cyan)]" />
          <span className="w-12 text-right font-mono tabular-nums">{sculptRadius} mm</span>
        </label>
        <label className="flex items-center gap-2">
          <span className="w-16 text-[var(--muted)]">{tt('Strength', 'Kuvvet')}</span>
          <input type="range" min={0.05} max={1} step={0.05} value={sculptStrength} onChange={(e) => setSculptStrength(Number(e.target.value))} className="flex-1 accent-[var(--cyan)]" />
          <span className="w-12 text-right font-mono tabular-nums">{Math.round(sculptStrength * 100)}%</span>
        </label>
        <div className="flex items-center gap-1">
          <button type="button" className={chip(sculptSymmetry)} onClick={() => setSculptSymmetry(!sculptSymmetry)} aria-pressed={sculptSymmetry}>
            {tt('Mirror', 'Ayna')}
          </button>
          {(['x', 'y', 'z'] as const).map((a) => (
            <button key={a} type="button" disabled={!sculptSymmetry} className={`${chip(sculptSymmetry && sculptSymmetryAxis === a)} disabled:opacity-40`} onClick={() => setSculptSymmetryAxis(a)} aria-pressed={sculptSymmetryAxis === a}>
              {a.toUpperCase()}
            </button>
          ))}
        </div>
        <p className="text-[10px] text-[var(--muted)] leading-snug">
          {tt('Drag on the selected part to sculpt. The camera is locked while a stroke is active.', 'Yontmak için seçili parçanın üzerinde sürükleyin. Darbe sürerken kamera kilitlenir.')}
        </p>
      </Section>

      <Section title={tt('Mesh', 'Ağ')} icon={<Grid3x3 size={11} />}>
        <div className="grid grid-cols-3 gap-1">
          <button type="button" className={actionBtn} onClick={onSubdivide} disabled={!selected} title={tt('Split every triangle into four (shape is kept)', 'Her üçgeni dörde böl (şekil korunur)')}>
            <Grid3x3 size={11} /> {tt('Subdivide', 'Böl')}
          </button>
          <button type="button" className={actionBtn} onClick={onUndo} disabled={!canUndo} title={tt('Undo last stroke / deform', 'Son darbeyi / deformasyonu geri al')}>
            <Undo2 size={11} /> {tt('Undo', 'Geri')}
          </button>
          <button type="button" className={actionBtn} onClick={resetSculpt} disabled={!baked} title={tt('Back to the shape before sculpting', 'Yontmadan önceki şekle dön')}>
            <RotateCcw size={11} /> {tt('Reset', 'Sıfırla')}
          </button>
        </div>
      </Section>

      <Section title={tt('Deform', 'Deforme et')} icon={<Waves size={11} />}>
        <div className="flex items-center gap-1">
          {(['twist', 'taper', 'bend'] as DeformKind[]).map((k) => (
            <button key={k} type="button" className={chip(deformKind === k)} aria-pressed={deformKind === k}
              onClick={() => { setDeformKind(k); setDeformAmount(k === 'taper' ? 0.5 : k === 'bend' ? 90 : 45); }}>
              {k === 'twist' ? tt('Twist', 'Burgu') : k === 'taper' ? tt('Taper', 'Konik') : tt('Bend', 'Bük')}
            </button>
          ))}
        </div>
        <div className="flex items-center gap-1">
          <span className="text-[var(--muted)] w-10">{tt('Axis', 'Eksen')}</span>
          {(['x', 'y', 'z'] as const).map((a) => (
            <button key={a} type="button" className={chip(deformAxis === a)} onClick={() => setDeformAxis(a)} aria-pressed={deformAxis === a}>{a.toUpperCase()}</button>
          ))}
        </div>
        <label className="flex items-center gap-2">
          <span className="w-16 text-[var(--muted)]">{deformLabel}</span>
          <input
            type="number"
            step={deformKind === 'taper' ? 0.05 : 5}
            min={deformKind === 'taper' ? 0 : -720}
            max={deformKind === 'taper' ? 5 : 720}
            value={deformAmount}
            onChange={(e) => setDeformAmount(Number(e.target.value))}
            className="flex-1 min-w-0 px-1.5 py-0.5 rounded-[var(--radius-s)] bg-[var(--bg-3)] border border-[var(--line)] font-mono tabular-nums text-[var(--ink)] focus-visible:[box-shadow:var(--focus-ring)]"
          />
          <button type="button" className={actionBtn} onClick={onDeform} disabled={!selected}>{tt('Apply', 'Uygula')}</button>
        </label>
      </Section>

      <Section title={tt('Mesh inspector', 'Ağ denetçisi')} icon={<Activity size={11} />}>
        {report ? (
          <div className="space-y-0.5">
            <Row label={tt('Watertight', 'Su geçirmez')} value={report.watertight ? tt('yes', 'evet') : tt('OPEN', 'AÇIK')} tone={report.watertight ? 'ok' : 'bad'} />
            <Row label={tt('Non-manifold edges', 'Manifold olmayan kenar')} value={report.nonManifoldEdges} tone={report.nonManifoldEdges ? 'bad' : 'ok'} />
            <Row label={tt('Boundary edges', 'Sınır kenarı')} value={report.boundaryEdges} tone={report.boundaryEdges ? 'warn' : 'ok'} />
            <Row label={tt('Winding conflicts', 'Yön çakışması')} value={report.windingConflicts} tone={report.windingConflicts ? 'warn' : 'ok'} />
            <Row label={tt('Degenerate faces', 'Dejenere yüz')} value={report.degenerateFaces} tone={report.degenerateFaces ? 'warn' : 'ok'} />
            <Row label={tt('Vertices / faces', 'Köşe / yüz')} value={`${report.vertices.toLocaleString()} / ${report.faces.toLocaleString()}`} />
            <Row label={tt('Bodies · genus', 'Gövde · cins')} value={`${report.components} · ${report.genus ?? '–'}`} />
            <Row label={tt('Volume', 'Hacim')} value={`${cm3(Math.abs(report.volume))} cm³`} />
            <Row label={tt('Surface area', 'Yüzey alanı')} value={`${report.surfaceArea.toFixed(2)} cm²`} />
            <Row
              label={tt('Solid check', 'Katı kontrolü')}
              value={report.ok ? tt('valid solid', 'geçerli katı') : tt('not a clean solid', 'temiz katı değil')}
              tone={report.ok ? 'ok' : 'warn'}
            />
            {traceHash && (
              <div className="pt-0.5 text-[9px] text-[var(--muted)] font-mono" title="SHA-256 (EngineMetadata)">#{traceHash}</div>
            )}
          </div>
        ) : (
          <span className="text-[var(--muted)]">{tt('No part selected', 'Parça seçili değil')}</span>
        )}
      </Section>

      <Section title={tt('Section query', 'Kesit sorgusu')} icon={<Scissors size={11} />}>
        <div className="flex items-center gap-1">
          <span className="text-[var(--muted)] w-10">{tt('Plane', 'Düzlem')}</span>
          {(['x', 'y', 'z'] as const).map((a) => (
            <button key={a} type="button" className={chip(sectionAxis === a)} onClick={() => setSectionAxis(a)} aria-pressed={sectionAxis === a}>{a.toUpperCase()}</button>
          ))}
        </div>
        <input type="range" min={0.01} max={0.99} step={0.01} value={sectionT} onChange={(e) => setSectionT(Number(e.target.value))} className="w-full accent-[var(--cyan)]" aria-label={tt('Section position', 'Kesit konumu')} />
        {section ? (
          <div className="space-y-0.5">
            <Row label={`${sectionAxis.toUpperCase()} =`} value={`${mm(section.value)} mm`} />
            <Row label={tt('Loops', 'Halka')} value={section.res.loops.length} />
            <Row label={tt('Open loops', 'Açık halka')} value={section.res.openLoops} tone={section.res.openLoops ? 'warn' : 'ok'} />
            <Row label={tt('Section area', 'Kesit alanı')} value={`${(section.res.area * 100).toFixed(1)} mm²`} />
          </div>
        ) : (
          <span className="text-[var(--muted)]">–</span>
        )}
      </Section>

      <div className="px-3 py-1.5 text-[9px] text-[var(--muted)] leading-snug">
        {tt('Mesh tools inspired by the open-source Sculta engine (GPL-3.0); independent implementation.', 'Ağ araçları açık kaynaklı Sculta motorundan esinlenmiştir (GPL-3.0); bağımsız uygulama.')}
      </div>
    </div>
  );
}

export default SculptWorkbenchPanel;
