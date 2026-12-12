'use client';
/**
 * AluCAD Part Studio — sketch-based parametric part modelling
 * (Inventor / SolidWorks workflow):
 *
 *   1. New Sketch → pick Front / Top / Right plane or a planar face
 *   2. Draw (line chain, rectangle, circle, 3-point arc), snap to points / grid,
 *      H/V inferred automatically; Smart Dimension drives the geometry
 *   3. Finish Sketch → Extrude / Revolve dialog opens with the profile
 *   4. Everything stays editable: double-click a sketch or feature in the tree,
 *      change it, the solid regenerates.
 */
import { Region, useStudioRegions } from '@/design-studio/v2/studioRegions';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import dynamic from 'next/dynamic';
import * as THREE from 'three';
import {
  MousePointer2, Slash, Square, Circle as CircleIcon, Spline, Ruler, Check, X, Undo2, Redo2, Trash2,
  PenLine, Box, RotateCw, Scissors, Eye, EyeOff, Download, Send, Plus, Pencil, AlertTriangle, ArrowLeftRight,
  Maximize2, Minus, CornerDownRight, Equal, GripHorizontal, GripVertical, HelpCircle, Layers,
  Sparkles, CircleDot, Disc, Grid, Repeat, FlipHorizontal, Target,
  PackageOpen, Shapes, Waves, FoldVertical, Route, Layers3, SquareStack,
  LayoutTemplate, Hexagon,
  SquareRoundCorner, TriangleRight, Columns3, SquareDashed, Axis3d, Crosshair, Merge, Split, Move, Scaling, Weight, Slice,
  SlidersHorizontal, Aperture,
} from 'lucide-react';
import { springRateEN13906, lineChain, curveChain, sheetMetalFlatDxf, type ShellFace, type EdgeFlangeSpec, type JogSpec } from './advancedFeatures';
import { SHEET_MATERIALS, bendTableCsv, kRuleOf, type KMethod, type BendKind } from './sheetMetalRules';
import { fixSheetMetalCollisions, sheetMetalClearance, type FixParam, type FixResult } from './sheetMetalFix';
import type { CollisionRegion } from './advancedFeatures';
import type { SheetMaterialFamily } from '@/design-studio/sheetMetalFlatPattern';
import { TEMPLATES, buildTemplate } from './templates';
import { addPolygon, addSlot, addRoundedRect, addGear, addIBeam, addAngle, addTSlot40, addKeywaySlot, keywayFor, IPE, ANGLES } from './sketchHelpers';
import { massProperties, principalMoments, measureOne, measureTwo } from './inspect';
import { ENGINEERING_MATERIALS } from '@/lib/parametric/materials';
import { PLANE_CONSTRAINTS, refLabel, type RefEntity, type PlaneConstraint } from './refGeometry';
import { THREAD_FORMS, pipeThreadSizes, pipeThreadPreset, type HelixProfile } from './threadFeatures';
import { useI18nStore } from '@/store/i18nStore';
import { t12, t12f } from '@/locales/t12';
import { usePartStore, activeSketchFeature, type SketchTool } from './partStore';
import { usePartHud } from './PartViewport';
import {
  regenerate, volumeOf, toBinarySTL, ORIGIN_PLANES, newSketchFeature, entityFromSource,
  type Feature, type ExtrudeFeature, type RevolveFeature, type HoleFeature, type ThreadFeature,
  type LinearPatternFeature, type CircularPatternFeature, type MirrorFeature,
  type HoleType, type ThreadStandard, type SketchFeature, type Operation,
  type SheetMetalFeature, type SheetMetalInfo, sheetMetalOptionsOf,
  ORIGIN_PLANES as PLANES,
} from './features';
import { deleteEntities, solveSketch } from './sketch';
import { RELATIONS, applyRelation, validRelations, type RelationType } from './sketchRelations';
import { useGcsForSketches } from './sketchGcs';
import { solverWrapper } from '../constraints/SolverWrapper';
import { detectProfiles } from './profiles';
import { usePartDisplay } from './partDisplayStore';
import { withTessQuality, setTessQuality, TESS_QUALITIES, type TessQuality } from './tessellation';
import { DynamicBlockConfigurator } from '@/cad/components/DynamicBlockConfigurator';
import { useDesignStore, customCADGeometries } from '@/design-studio/designStore';
import { loadCADGeometry } from '@/design-studio/cadGeometryStorage';
import { prepareStudioGeometry, resolvePartGeometry } from './partDocBridge';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import { ISO_METRIC_HOLES } from '@/design-studio/holeStandards';
import { useRealism } from '@/design-studio/rendering/realism/realismStore';
import { RENDER_MATERIALS, RENDER_MATERIAL_GROUPS, getRenderMaterial } from '@/design-studio/rendering/materials/renderMaterialLibrary';

const PartViewport = dynamic(() => import('./PartViewport').then((m) => m.PartViewport), { ssr: false });
// path-traced render view (standalone /part-studio; inside the 3D studio the host mounts its own)
const RenderStudio = dynamic(() => import('@/design-studio/rendering/render/RenderStudio'), { ssr: false });

export interface PartStudioProps {
  /** close button (when embedded in the 3D studio) */
  onClose?: () => void;
  /** hosted by the 3D studio shell: its mode bar owns back/close, so the own close button is hidden */
  embedded?: boolean;
  /** hand finished bodies to the host (e.g. add to assembly). Geometry in mm. */
  onSendBodies?: (bodies: { name: string; geometry: THREE.BufferGeometry }[], partName: string) => void;
  /** label of the send button (e.g. 'Apply to weldment' when hosted by Weld Studio) */
  sendLabel?: string;
}


function Btn({ icon, label, onClick, active, disabled, title, tone, kbd, testId }: { icon: React.ReactNode; label?: string; onClick?: () => void; active?: boolean; disabled?: boolean; title?: string; tone?: 'ok' | 'bad' | 'accent'; kbd?: string; testId?: string }) {
  const toneCls = tone === 'ok' ? 'bg-[var(--ok)] text-[var(--accent-ink)] border-transparent' : tone === 'bad' ? 'text-[var(--bad)]' : tone === 'accent' ? 'bg-[var(--cyan)] text-[var(--accent-ink)] border-transparent' : '';
  return (
    <button
      type="button"
      data-testid={testId}
      onClick={onClick}
      disabled={disabled}
      title={(title || label || '') + (kbd ? `  (${kbd})` : '')}
      className={`flex min-w-[44px] shrink-0 flex-col items-center gap-0.5 rounded-[var(--radius-s)] border px-1.5 py-1 text-[10px] leading-tight transition-colors disabled:opacity-35 ${
        // Filled tones must not also carry the neutral text colour — both utilities competed and the
        // accent button's label rendered grey-on-blue (unreadable in light themes).
        active
          ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]'
          : tone === 'ok' || tone === 'accent'
            ? `${toneCls} hover:opacity-90`
            : `border-transparent hover:bg-[var(--hover)] ${tone === 'bad' ? toneCls : 'text-[var(--alu)] hover:text-[var(--ink)]'}`
      }`}
    >
      <span className="flex h-4 items-center">{icon}</span>
      {label && <span className="ps-label whitespace-nowrap">{label}</span>}
    </button>
  );
}

/**
 * Sheet metal collision check + "Fix collisions": lists the self-intersections of the folded
 * part and the minimum-flange warnings, applies the deterministic fix as a draft edit, says
 * what it changed and can put the old values back.
 */
function SheetMetalCollisionPanel({ f, chain, info, err, language, patch }: {
  f: SheetMetalFeature;
  chain: { x: number; y: number }[] | null;
  info?: SheetMetalInfo;
  err?: string;
  language: string;
  patch: (p: Partial<SheetMetalFeature>) => void;
}) {
  const [log, setLog] = useState<{ fix: FixResult; prev: Partial<SheetMetalFeature> } | null>(null);
  const chipCls = 'rounded-[var(--radius-s)] border border-[var(--line)] px-1.5 py-1 text-[11px] text-[var(--alu)] hover:bg-[var(--hover)] disabled:opacity-40';
  const errs = info?.collisions.filter((c) => c.severity === 'error') ?? [];
  const infos = info?.collisions.filter((c) => c.severity === 'info') ?? [];
  const overlap = err === 'sm-radius';
  const clr = sheetMetalClearance(f);
  const paramLabel = (p: FixParam) =>
    p === 'bendRadius' ? t12(language, 'Inner bend R (mm)', 'İç büküm R (mm)')
      : p === 'edge.gap' ? t12(language, 'Edge flange corner gap (mm)', 'Kenar flanşı köşe boşluğu (mm)')
        : p === 'edge.length' ? t12(language, 'Edge flange length (mm)', 'Kenar flanşı boyu (mm)')
          : p === 'trimStart' ? t12(language, 'Trim at the start (mm)', 'Başlangıç kırpması (mm)')
            : t12(language, 'Trim at the end (mm)', 'Bitiş kırpması (mm)');
  const regionName = (r: CollisionRegion) =>
    r.kind === 'flange' ? t12f(language, 'flange {n}', 'flanş {n}', { n: r.label.slice(1) })
      : r.kind === 'jog' ? t12f(language, 'jog on flange {n}', 'flanş {n} kademesi', { n: r.label.slice(1) })
        : r.kind === 'hem' ? t12(language, 'Hem', 'Kıvırma (hem)')
          : r.kind === 'edge' ? `${t12(language, 'Edge flange', 'Kenar flanşı')} ${r.label}`
            : `${t12(language, 'Bend', 'Büküm')} ${r.label}`;
  const runFix = () => {
    if (!chain) return;
    const fix = fixSheetMetalCollisions(chain, sheetMetalOptionsOf(f));
    const prev: Partial<SheetMetalFeature> = { bendRadius: f.bendRadius, edge: f.edge ?? null, trimStart: f.trimStart ?? 0, trimEnd: f.trimEnd ?? 0 };
    const p: Partial<SheetMetalFeature> = {};
    if (fix.patch.bendRadius !== undefined) p.bendRadius = fix.patch.bendRadius;
    if (f.edge && (fix.patch.edgeGap !== undefined || fix.patch.edgeLength !== undefined)) {
      p.edge = { ...f.edge, ...(fix.patch.edgeGap !== undefined ? { gap: fix.patch.edgeGap } : {}), ...(fix.patch.edgeLength !== undefined ? { length: fix.patch.edgeLength } : {}) };
    }
    if (fix.patch.trimStart !== undefined) p.trimStart = fix.patch.trimStart;
    if (fix.patch.trimEnd !== undefined) p.trimEnd = fix.patch.trimEnd;
    if (Object.keys(p).length) patch(p);
    setLog({ fix, prev });
  };
  return (
    <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] p-2" data-testid="sm-collisions">
      <div className="mb-1 text-[11px] font-medium text-[var(--ink)]">{t12(language, 'Collision check', 'Çakışma kontrolü')}</div>
      {overlap && <div className="mb-1 text-[11px] text-[var(--bad)]">{t12(language, 'Two bends overlap on a short segment: the bend radius does not fit.', 'İki büküm kısa bir çizgide üst üste biniyor: büküm yarıçapı sığmıyor.')}</div>}
      {errs.map((c, i) => (
        <div key={`e${i}`} className="text-[11px] text-[var(--bad)]">
          ⚠ {regionName(c.a)} ↔ {regionName(c.b)}: {c.gap < 0 ? t12f(language, 'overlap {v} mm', '{v} mm iç içe', { v: (-c.gap).toFixed(2) }) : t12f(language, 'gap {v} mm < clearance', 'boşluk {v} mm < emniyet aralığı', { v: c.gap.toFixed(2) })}
        </div>
      ))}
      {infos.map((c, i) => (
        <div key={`i${i}`} className="text-[11px] text-[var(--warn)]">{t12(language, 'Closed hem touches its flange (intended).', 'Kapalı kıvırma flanşına değiyor (bilinçli).')}</div>
      ))}
      {info?.checks.map((c, i) => (
        <div key={`c${i}`} className="text-[10px] text-[var(--warn)]">
          {t12f(language, '{f}: {v} mm is shorter than the {lim} mm minimum flange for the die (0.7·V, rule of thumb).', '{f}: {v} mm, kalıp için {lim} mm minimum flanştan kısa (0.7·V, pratik kural).', { f: c.label === 'edge' ? t12(language, 'Edge flange', 'Kenar flanşı') : c.label, v: c.value.toFixed(1), lim: c.limit.toFixed(1) })}
        </div>
      ))}
      {!overlap && !errs.length && info && <div className="text-[11px] text-[var(--ok)]">{t12f(language, 'No collisions (clearance {c} mm).', 'Çakışma yok (emniyet aralığı {c} mm).', { c: clr.toFixed(2) })}</div>}
      <div className="mt-1.5 grid grid-cols-2 gap-1.5">
        <div>
          <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{t12(language, 'Clearance (mm)', 'Emniyet aralığı (mm)')}</label>
          <NumberField value={+clr.toFixed(3)} onChange={(v) => patch({ clearance: Math.max(0, v) })} />
        </div>
        <div className="flex items-end">
          <button type="button" data-testid="sm-fix-collisions" className={`w-full ${chipCls}`} disabled={!chain || (!overlap && !errs.length)} onClick={runFix}>
            {t12(language, 'Fix collisions', 'Çakışmaları düzelt')}
          </button>
        </div>
      </div>
      {((f.trimStart ?? 0) > 0 || (f.trimEnd ?? 0) > 0) && (
        <div className="mt-1.5 grid grid-cols-2 gap-1.5">
          <div>
            <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{t12(language, 'Trim at the start (mm)', 'Başlangıç kırpması (mm)')}</label>
            <NumberField value={f.trimStart ?? 0} onChange={(v) => patch({ trimStart: Math.max(0, v) })} />
          </div>
          <div>
            <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{t12(language, 'Trim at the end (mm)', 'Bitiş kırpması (mm)')}</label>
            <NumberField value={f.trimEnd ?? 0} onChange={(v) => patch({ trimEnd: Math.max(0, v) })} />
          </div>
        </div>
      )}
      {log && (
        <div className="mt-1.5 border-t border-[var(--line)] pt-1.5 font-mono text-[10px]" data-testid="sm-fix-log">
          {log.fix.changes.map((c, i) => (
            <div key={i} className="text-[var(--cyan)]">{paramLabel(c.param)}: {c.from.toFixed(2)} → {c.to.toFixed(2)}</div>
          ))}
          {!log.fix.changes.length && <div className="text-[var(--muted)]">{t12(language, 'Nothing could be changed automatically.', 'Otomatik değiştirilebilecek bir şey bulunamadı.')}</div>}
          {log.fix.error === 'sm-radius' && <div className="text-[var(--bad)]">{t12(language, 'Even a sharp bend does not fit: lengthen the segment between the bends in the sketch.', 'Keskin büküm bile sığmıyor: eskizde iki büküm arasındaki çizgiyi uzatın.')}</div>}
          {log.fix.remaining.length > 0 && <div className="text-[var(--warn)]">{t12f(language, '{n} collision(s) need a sketch change.', '{n} çakışma için eskizi değiştirmek gerekiyor.', { n: log.fix.remaining.length })}</div>}
          {log.fix.changes.length > 0 && (
            <button type="button" className={`mt-1 w-full ${chipCls}`} onClick={() => { patch(log.prev); setLog(null); }}>
              {t12(language, 'Undo fix', 'Düzeltmeyi geri al')}
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function NumberField({ value, onChange, autoFocus, allowNegative = false }: { value: number; onChange: (v: number) => void; autoFocus?: boolean; allowNegative?: boolean }) {
  const apply = usePartStore((s) => s.applyFeature);
  const cancel = usePartStore((s) => s.cancelFeature);
  const [txt, setTxt] = useState(String(value));
  const last = useRef(value);
  useEffect(() => { if (value !== last.current) { setTxt(String(value)); last.current = value; } }, [value]);
  const commit = (t: string) => {
    const sanitized = t.trim().replace(',', '.');
    let n: number;
    try {
      n = /^[-+\d\s.*/()]+$/.test(sanitized) ? Number(Function(`"use strict";return (${sanitized})`)()) : Number(sanitized);
    } catch { n = NaN; }
    const valid = isFinite(n) && (allowNegative ? true : n > 0);
    if (valid) { last.current = n; onChange(n); }
  };
  return (
    <input
      value={txt}
      autoFocus={autoFocus}
      onFocus={(e) => e.target.select()}
      onChange={(e) => { setTxt(e.target.value); commit(e.target.value); }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(txt); window.setTimeout(apply, 0); return; }
        if (e.key === 'Escape') { e.preventDefault(); cancel(); return; }
        if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
          e.preventDefault();
          const step = e.shiftKey ? 10 : 1;
          const n = Math.max(0.01, (Number(txt) || value) + (e.key === 'ArrowUp' ? step : -step));
          setTxt(String(n)); commit(String(n));
        }
      }}
      inputMode="decimal"
      className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 font-mono text-[var(--ink)] outline-none focus:border-[var(--cyan)]"
    />
  );
}

const Sep = () => <div className="mx-1 h-9 w-px shrink-0 bg-[var(--line)]" />;

const ERR: Record<string, [string, string]> = {
  'no-profile': ['Kapalı profil yok', 'No closed profile'],
  'mesh-open': ['Boolean işlemi kapalı bir katı vermedi — gövde değiştirilmedi; ölçüleri biraz değiştirin', 'The boolean did not give a closed solid — the body was left unchanged; adjust a size slightly'],
  'sketch-missing': ['Eskiz bulunamadı', 'Sketch missing'],
  'crosses-axis': ['Profil ekseni kesiyor', 'Profile crosses the axis'],
  axis: ['Eksen geçersiz', 'Invalid axis'],
  'nothing-to-cut': ['Kesilecek gövde yok', 'Nothing to cut'],
  'no-intersection': ['Gövdeyle kesişmiyor', 'Does not touch a body'],
  empty: ['Boş sonuç', 'Empty result'],
  'shell-too-thick': ['Et kalınlığı parça için fazla', 'Wall is too thick for this part'],
  'sweep-profile': ['Profil eskizinde kapalı bir şekil yok', 'The profile sketch has no closed shape'],
  'sweep-path': ['Yol eskizi tek bir çizgi/yay zinciri olmalı', 'The path sketch must be one chain of lines / arcs'],
  'solver-failed': ['Bu özellik hesaplanamadı — değerleri kontrol edin', 'This feature could not be computed — check its values'],
  'sweep-parallel': ['Profil düzlemi yola paralel — profili yola dik bir düzlemde çizin', 'The profile plane is parallel to the path — draw the profile on a plane normal to the path'],
  'surf-curve': ['Eğri eskizi tek bir zincir olmalı (loft: hepsi açık ya da hepsi kapalı)', 'Curve sketch must be one chain (loft: all open or all closed)'],
  'thicken-surface': ['Kalınlaştırılacak yüzeyi seçin', 'Pick the surface to thicken'],
  'loft-profiles': ['En az iki kapalı profil eskizi seçin', 'Pick at least two closed-profile sketches'],
  'coil-params': ['Helis değerleri pozitif olmalı', 'Helix values must be positive'],
  'coil-pitch': ['Tel çapı hatveden küçük olmalı (sarımlar çakışıyor)', 'Wire diameter must be below the pitch (coils overlap)'],
  'coil-radius': ['Tel çapı sarım çapına sığmıyor', 'Wire does not fit the coil radius'],
  'sm-hem': ['Kıvırma boyu bitişik flanştan uzun olamaz', 'Hem length cannot exceed its flange'],
  'sm-edge-length': ['Kenar flanşı büküm payından kısa', 'Edge flange is shorter than its bend'],
  'sm-edge-depth': ['Kenar flanşları için flanş genişliği yetersiz', 'Flange width too small for these edge flanges'],
  'sm-chain': ['Eskiz tek bir çizgi zinciri olmalı (dallanma yok)', 'Sketch must be one chain of lines (no branches)'],
  'sm-radius': ['Büküm yarıçapı kenar boyuna sığmıyor', 'Bend radius does not fit the flange length'],
  'sm-fold-back': ['180° geri katlama için Hem (kıvırma) kullanın', 'Use a hem for a 180° fold-back'],
  'sm-params': ['Sac değerleri geçersiz', 'Invalid sheet-metal values'],
  'sm-trim': ['Kırpma, uçtaki çizgiden uzun', 'The trim is longer than the end segment'],
  'sm-jog': ['Kademe (jog) segmente sığmıyor: konumu veya açıyı değiştirin', 'The jog does not fit its segment: change its position or angle'],
  'fillet-edges': ['Modelde kenar seçin', 'Pick edges on the model'],
  'fillet-edge-missing': ['Seçili kenarlardan biri artık gövdede yok', 'A picked edge is no longer on the body'],
  'draft-faces': ['Modelde draft verilecek yüzleri seçin', 'Pick the faces to draft on the model'],
  'draft-face': ['Draft yüzü nötr düzleme paralel olamaz', 'A drafted face cannot be parallel to the neutral plane'],
  'draft-angle': ['Draft açısı 0° ile 45° arasında olmalı', 'Draft angle must be between 0° and 45°'],
  'rib-sketch': ['Rib için açık bir eskiz (çizgi / yay zinciri) gerekli', 'A rib needs an open sketch (line / arc chain)'],
  'rib-no-body': ['Rib gövdeye ulaşmıyor — dolgu yönünü çevirin', 'The rib does not reach the body — flip the fill side'],
  'ref-base': ['Referans düzlem bulunamadı', 'Reference plane not found'],
  'ref-axis': ['Referans eksen bulunamadı', 'Reference axis not found'],
  'ref-parallel': ['Düzlemler paralel — kesişim ekseni yok', 'The planes are parallel — no intersection axis'],
  'ref-points': ['İki nokta çakışık', 'The two points coincide'],
  'ref-under': ['Referans geometri tanımlı değil — referans ekleyin', 'Reference geometry is not defined — add a reference'],
  'ref-over': ['Referanslar çelişiyor (aşırı tanımlı)', 'The references conflict (over-defined)'],
  'ref-lost': ['Bir referans modelde artık bulunamıyor', 'A reference can no longer be found on the model'],
  'body-missing': ['Seçili gövde bu noktada yok', 'A selected body does not exist at this point'],
  'combine-tools': ['Ana gövdeye ek olarak en az bir araç gövdesi seçin', 'Pick at least one tool body besides the main body'],
  'combine-empty': ['İşlem sonucu boş (gövdeler kesişmiyor)', 'The result is empty (the bodies do not overlap)'],
  'split-miss': ['Düzlem hiçbir gövdeyi kesmiyor', 'The plane does not cut any body'],
  'scale-factor': ['Ölçek katsayısı sıfırdan büyük olmalı', 'Scale factors must be greater than zero'],
};

/** Feature error code → message; `open-profile:<x>,<y>:<gap>` names the open end in sketch mm. */
function errText(language: string, err: string): string {
  if (err.startsWith('open-profile:')) {
    const [, at, gap] = err.split(':');
    const [x, y] = at.split(',');
    return Number(gap) > 0
      ? t12f(language, 'Profile is open: gap of {gap} mm at ({x}, {y}) — join the end points', 'Profil açık: ({x}, {y}) noktasında {gap} mm boşluk — uç noktaları birleştirin', { gap, x, y })
      : t12f(language, 'Profile is open: loose end at ({x}, {y}) — close the contour', 'Profil açık: ({x}, {y}) noktasında serbest uç — konturu kapatın', { x, y });
  }
  return ERR[err] ? t12(language, ERR[err][1], ERR[err][0]) : err;
}

/** Labelled ribbon group (Features / Modify / Reference …). */
function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-label={label} className="ps-group flex shrink-0 flex-col border-r border-[var(--line)] px-1 last:border-r-0">
      <div className="flex items-end gap-0.5">{children}</div>
      <span className="ps-label text-center text-[9px] uppercase tracking-wide text-[var(--muted)]">{label}</span>
    </div>
  );
}

export function PartStudio({ onClose, embedded, onSendBodies, sendLabel }: PartStudioProps) {
  const regions = useStudioRegions();
  const language = useI18nStore((s) => s.language);
  const isTr = language === 'tr';
  const st = usePartStore();
  const hud = usePartHud();
  const { doc, mode, tool, draft, featureDraft } = st;
  const sketchFeature = activeSketchFeature(st);
  const [toast, setToast] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<string | null>(null);
  const [showHelp, setShowHelp] = useState(false);
  const [isDynModalOpen, setIsDynModalOpen] = useState(false);
  const [isSketchArrayModalOpen, setIsSketchArrayModalOpen] = useState(false);
  const [arrayTab, setArrayTab] = useState<'linear' | 'circular'>('linear');
  const [arrCountX, setArrCountX] = useState(3);
  const [arrStepX, setArrStepX] = useState(20);
  const [arrCountY, setArrCountY] = useState(1);
  const [arrStepY, setArrStepY] = useState(20);
  const [arrAngle, setArrAngle] = useState(0);
  const [arrCircCenterX, setArrCircCenterX] = useState(0);
  const [arrCircCenterY, setArrCircCenterY] = useState(0);
  const [arrCircCount, setArrCircCount] = useState(4);
  const [arrCircAngle, setArrCircAngle] = useState(360);
  const [showTemplates, setShowTemplates] = useState(false);
  const [tplId, setTplId] = useState('box');
  const [tplValues, setTplValues] = useState<Record<string, Record<string, number>>>({});
  const [showShapes, setShowShapes] = useState(false);
  const [shapeKind, setShapeKind] = useState<'polygon' | 'slot' | 'roundRect' | 'gear' | 'ibeam' | 'angle' | 'tslot' | 'keyway'>('polygon');
  const [shapeV, setShapeV] = useState<Record<string, number>>({ n: 6, size: 20, L: 30, W: 10, w: 40, h: 25, r: 4, m: 2, z: 20, bore: 10, ipe: 6, ang: 1, d: 30, cx: 0, cy: 0 });
  const ping = (m: string) => { setToast(m); window.setTimeout(() => setToast((t) => (t === m ? null : t)), 2600); };

  // ── regeneration (committed doc) ──
  const baseGeometry = st.baseGeometry;
  useEffect(() => {
    const linkedId = st.linkedPartId || doc.linkedPartId;
    if (!st.baseGeometry) {
      const ds = useDesignStore.getState();
      const part = (linkedId ? ds.parts.find((p) => p.id === linkedId) : null)
        || (doc.name ? ds.parts.find((p) => p.name === doc.name || doc.name.startsWith(p.name) || p.name.startsWith(doc.name)) : null);
      if (part) {
        if (!st.linkedPartId) st.setLinkedPartId(part.id);
        const actual = resolvePartGeometry(part);
        if (actual) {
          const studioGeom = prepareStudioGeometry(actual, part);
          st.setBaseGeometry(studioGeom);
          st.requestView('fit');
        } else {
          loadCADGeometry(part.id).then((loaded) => {
            if (loaded) {
              customCADGeometries.set(part.id, loaded);
              const studioGeom = prepareStudioGeometry(loaded, part);
              st.setBaseGeometry(studioGeom);
              st.requestView('fit');
            } else {
              try {
                const fb = createCustomGeometry(part);
                if (fb) {
                  const studioGeom = prepareStudioGeometry(fb, part);
                  st.setBaseGeometry(studioGeom);
                  st.requestView('fit');
                }
              } catch {}
            }
          }).catch(() => {});
        }
      }
    }
  }, [st.baseGeometry, st.linkedPartId, doc, st]);

  const display = usePartDisplay();
  const [showDisplay, setShowDisplay] = useState(false);
  const realismLive = useRealism((s) => s.live.enabled);
  const renderViewOpen = useRealism((s) => s.renderOpen);
  // the kernel reads the tessellation quality globally; keep it in step before rebuilding
  setTessQuality(display.tessQuality);
  const regen = useMemo(() => regenerate(doc, undefined, baseGeometry), [doc, baseGeometry, display.tessQuality]);
  // bodies as they are just before the feature being added / edited (body pickers)
  const bodiesBefore = useMemo(() => {
    if (mode !== 'feature' || !featureDraft) return regen.bodies;
    const idx = featureDraft.editingId ? doc.features.findIndex((x) => x.id === featureDraft.editingId) : -1;
    return idx >= 0 ? regenerate(doc, idx - 1, baseGeometry).bodies : regen.bodies;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, featureDraft?.editingId, doc, baseGeometry, regen]);

  // sketches on a reference plane follow it (the plane may hang on faces / edges of bodies,
  // so the regenerated frame is the authority)
  useEffect(() => {
    let changed = false;
    const features = doc.features.map((f) => {
      if (f.type !== 'sketch' || !f.planeRef) return f;
      const r = regen.refs[f.planeRef];
      if (!r || r.kind !== 'plane') return f;
      if (JSON.stringify(r.frame) === JSON.stringify({ origin: f.plane.origin, normal: f.plane.normal, xDir: f.plane.xDir })) return f;
      changed = true;
      return { ...f, plane: r.frame };
    });
    if (changed) st.setDoc({ ...doc, features }, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [regen]);

  // ── feature preview (debounced) ──
  const [preview, setPreview] = useState<{ regen: ReturnType<typeof regenerate>; tool: THREE.BufferGeometry | null } | null>(null);
  useEffect(() => {
    if (mode !== 'feature' || !featureDraft) { setPreview(null); return; }
    const id = window.setTimeout(() => {
      const f = featureDraft.feature;
      const features = featureDraft.editingId ? doc.features.map((x) => (x.id === featureDraft.editingId ? f : x)) : [...doc.features, f];
      const r = regenerate({ ...doc, features }, undefined, baseGeometry);
      setPreview({ regen: r, tool: r.tools[f.id] ?? null });
    }, 120);
    return () => window.clearTimeout(id);
  }, [mode, featureDraft, doc, baseGeometry]);

  const shownRegen = mode === 'feature' && preview ? preview.regen : regen;

  // ── PlaneGCS (shared with the 2D CAD) solves sketches once loaded ──
  useEffect(() => {
    let alive = true;
    solverWrapper.init().then(() => {
      if (!alive || !solverWrapper.instance) return;
      useGcsForSketches(solverWrapper.instance);
      usePartStore.setState({ gcsReady: true });
    });
    return () => { alive = false; };
  }, []);

  // ── keyboard ──
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const tgt = e.target as HTMLElement;
      if (tgt?.closest?.('input,textarea,select,[contenteditable=true]')) return;
      const s = usePartStore.getState();
      const k = e.key.toLowerCase();
      if ((e.ctrlKey || e.metaKey) && k === 'z') { e.preventDefault(); if (s.mode === 'sketch') s.undoSketch(); else s.undoDoc(); return; }
      if ((e.ctrlKey || e.metaKey) && (k === 'y' || (e.shiftKey && k === 'z'))) { e.preventDefault(); if (s.mode === 'sketch') s.redoSketch(); else s.redoDoc(); return; }
      const plainKey = !e.ctrlKey && !e.metaKey && !e.altKey;
      if (s.mode === 'sketch') {
        if (k === 'enter' && (e.ctrlKey || e.metaKey)) { finish(); return; }
        if (!plainKey) return;
        if (k === 'escape') { if (s.tool !== 'select') s.setTool('select'); else s.setSelection([]); return; }
        if (k === 'l') s.setTool('line');
        else if (k === 'r') s.setTool('rect');
        else if (k === 'c') s.setTool('circle');
        else if (k === 'a') s.setTool('arc');
        else if (k === 'p') s.setTool('point');
        else if (k === 't') s.setTool('trim');
        else if (k === 'd') s.setTool('dimension');
        else if (k === 's') s.setTool('select');
        else if (k === 'x') toggleConstructionSel();
        else if (k === 'delete' || k === 'backspace') deleteSelection();
        else {
          const rel = RELATIONS.find((r) => r.key === k);
          if (rel) addRelation(rel.type);
        }
        return;
      }
      if (s.mode === 'feature') {
        // preventDefault: a focused ribbon button would otherwise re-fire on Enter
        if (k === 'escape') { e.preventDefault(); s.cancelFeature(); }
        if (k === 'enter') { e.preventDefault(); (document.activeElement as HTMLElement | null)?.blur?.(); s.applyFeature(); }
        return;
      }
      if (s.mode === 'pickPlane' && k === 'escape') { usePartStore.setState({ mode: 'model' }); return; }
      if (s.mode === 'model' && plainKey) {
        if (k === 's') s.beginPickPlane();
        else if (k === 'e') s.openFeature('extrude');
        else if (k === 'f') s.requestView('fit');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // ── sketch actions ──
  const selEntities = () => {
    const s = usePartStore.getState();
    return s.selection.filter((x) => !x.startsWith('pt:') && !x.startsWith('cn:'));
  };
  function deleteSelection() {
    const s = usePartStore.getState();
    if (!s.draft || !s.selection.length) return;
    const ents = selEntities();
    let sk = s.draft;
    const pts = s.selection.filter((x) => x.startsWith('pt:')).map((x) => x.slice(3));
    if (pts.length) {
      const kill = sk.entities.filter((e) => (
        e.type === 'line' ? pts.includes(e.p1) || pts.includes(e.p2) :
        e.type === 'circle' ? pts.includes(e.c) :
        e.type === 'point' ? pts.includes(e.p) :
        pts.includes(e.c) || pts.includes(e.p1) || pts.includes(e.p2)
      )).map((e) => e.id);
      ents.push(...kill);
    }
    // If any entity or point belongs to a dynamic block, delete the whole block cleanly
    const blockIds = new Set<string>();
    for (const id of ents) {
      const e = sk.entities.find((x) => x.id === id);
      if (e?.blockInstanceId) blockIds.add(e.blockInstanceId);
    }
    for (const pid of pts) {
      const p = sk.points[pid];
      if (p?.blockInstanceId) blockIds.add(p.blockInstanceId);
    }
    if (blockIds.size > 0) {
      const allBlockEnts = sk.entities
        .filter((e) => e.blockInstanceId && blockIds.has(e.blockInstanceId))
        .map((e) => e.id);
      ents.push(...allBlockEnts);
    }
    const cons = new Set(s.selection.filter((x) => x.startsWith('cn:')).map((x) => x.slice(3)));
    if (cons.size) sk = { ...sk, constraints: sk.constraints.filter((c) => !cons.has(c.id)) };
    sk = deleteEntities(sk, ents);
    s.commitDraft(sk, { solve: cons.size > 0 && ents.length === 0 });
    s.setSelection([]);
  }
  function toggleConstructionSel() {
    const s = usePartStore.getState();
    if (!s.draft) return;
    const ents = selEntities();
    if (!ents.length) { s.setConstruction(!s.construction); return; }
    s.commitDraft({ ...s.draft, entities: s.draft.entities.map((e) => (ents.includes(e.id) ? { ...e, construction: !e.construction } : e)) }, { solve: false });
  }
  function toggleCenterlineSel() {
    const s = usePartStore.getState();
    if (!s.draft) return;
    const ents = selEntities();
    if (!ents.length) { s.setCenterline(!s.centerline); return; }
    s.commitDraft({
      ...s.draft,
      entities: s.draft.entities.map((e) => {
        if (!ents.includes(e.id) || e.type !== 'line') return e;
        const nextCl = !e.centerline;
        return {
          ...e,
          centerline: nextCl,
          construction: nextCl ? true : e.construction,
        };
      }),
    }, { solve: false });
  }
  function addRelation(type: RelationType) {
    const s = usePartStore.getState();
    if (!s.draft) return;
    const def = RELATIONS.find((r) => r.type === type)!;
    const res = applyRelation(s.draft, s.selection, type);
    if (!res.ok) { ping(`${t12(language, def.en, def.tr)}: ${t12(language, res.reason)}`); return; }
    const solved = solveSketch(res.sketch);
    if (!solved.converged) {
      // keep the relation so the conflict is visible (red) and can be deleted, as in SolidWorks
      s.commitDraft(res.sketch, { solve: false });
      ping(t12(language, 'The relation conflicts with existing ones — shown in red; delete one of them', 'İlişki mevcut kısıtlarla çelişiyor — kırmızı gösterildi; birini silin'));
    } else s.commitDraft(solved.sketch, { solve: false });
    s.setSelection([]);
  }
  function finish() {
    const r = usePartStore.getState().finishSketch();
    if (!r) return;
    const d = usePartStore.getState().doc;
    const used = d.features.some((f) => 'sketchId' in f && f.sketchId === r.featureId);
    if (r.hasProfile && !used) {
      usePartStore.getState().openFeature('extrude', { sketchId: r.featureId });
      ping(t12(language, 'Profile ready: set the distance and press ✓', 'Profil hazır: mesafeyi girip ✓ ile katı oluşturun'));
    } else if (!r.hasProfile) ping(t12(language, 'No closed profile in this sketch', 'Eskizde kapalı profil yok — katı için kapalı bir şekil çizin'));
  }

  // ── output ──
  const totalVolume = regen.bodies.reduce((a, b) => a + volumeOf(b.geometry), 0);
  const downloadSTL = () => {
    if (!regen.bodies.length) return;
    // export always rebuilds with the fine chordal tolerance, whatever the viewport uses
    const fine = withTessQuality('fine', () => regenerate(doc, undefined, baseGeometry));
    const blob = new Blob([toBinarySTL((fine.bodies.length ? fine : regen).bodies.map((b) => b.geometry))], { type: 'model/stl' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `${doc.name || 'part'}.stl`;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };
  const downloadText = (text: string, name: string, type: string) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([text], { type }));
    a.download = name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 2000);
  };

  const prof = useMemo(() => (draft ? detectProfiles(draft) : null), [draft]);
  const gcsReady = usePartStore((x) => x.gcsReady);
  const solveState = useMemo(() => (draft ? solveSketch(draft) : null), [draft, gcsReady]);
  const sketchReport = solveState?.report ?? null;
  const dof = sketchReport ? sketchReport.dof : 0;
  const conflicting = sketchReport ? sketchReport.conflicting.length + sketchReport.unsatisfied.length : solveState && !solveState.converged ? 1 : 0;
  const relationChoices = useMemo(() => (mode === 'sketch' && draft && st.selection.length ? validRelations(draft, st.selection) : []), [mode, draft, st.selection]);

  const sketches = doc.features.filter((f): f is SketchFeature => f.type === 'sketch');

  // ───────────────────────────── ribbon ─────────────────────────────
  const toolBtn = (t: SketchTool, icon: React.ReactNode, label: string, kbd: string) => (
    <Btn icon={icon} label={label} kbd={kbd} active={tool === t} onClick={() => st.setTool(t)} />
  );

  const dynBlockBtn = (
    <Btn
      icon={<Sparkles size={15} className="text-cyan-400" />}
      label={t12(language, 'Dyn Block', 'Dinamik Blok')}
      onClick={() => setIsDynModalOpen(true)}
      title={t12(language, 'Open 2D CAD Dynamic Blocks Library (Flanges, Gears, Pulleys, Profiles, Bolts, etc.)', '2D CAD Dinamik Blok Kütüphanesini Aç (Flanş, Dişli, Kasnak, Profil, Cıvata vb.)')}
    />
  );

  const ribbon = mode === 'sketch' ? (
    <>
      {toolBtn('select', <MousePointer2 size={15} />, t12(language, 'Select', 'Seç'), 'S')}
      <Sep />
      {toolBtn('point', <CircleDot size={15} />, t12(language, 'Point', 'Nokta'), 'P')}
      {toolBtn('line', <Slash size={15} />, t12(language, 'Line', 'Çizgi'), 'L')}
      {toolBtn('rect', <Square size={15} />, t12(language, 'Rectangle', 'Dikdörtgen'), 'R')}
      {toolBtn('circle', <CircleIcon size={15} />, t12(language, 'Circle', 'Daire'), 'C')}
      {toolBtn('arc', <Spline size={15} />, t12(language, 'Arc 3-pt', 'Yay (3 nk)'), 'A')}
      <Btn icon={<CornerDownRight size={15} />} label={t12(language, 'Construction', 'Yapı çizgisi')} kbd="X" active={st.construction} onClick={toggleConstructionSel} title={t12(language, 'Toggle construction for selection / new geometry', 'Seçili öğeleri yapı çizgisine çevir / yeni çizimleri yapı çizgisi yap')} />
      <Btn
        icon={<span className="font-mono text-[12px] font-bold tracking-tighter text-[var(--cyan)]">⸺·⸺</span>}
        label={t12(language, 'Centerline', 'Eksen Çizgisi')}
        active={st.centerline || (!!st.draft?.entities.some((e) => e.type === 'line' && (e as any).centerline && st.selection.includes(e.id)))}
        onClick={toggleCenterlineSel}
        title={t12(language, 'Convert selected line to Centerline for Revolve Axis & Diametric Dimensions', 'Seçili çizgiyi Dönme Ekseni ve Çap Ölçüsü için Eksen Çizgisine dönüştür')}
      />
      <Sep />
      {toolBtn('trim', <Scissors size={15} />, t12(language, 'Trim', 'Buda (Trim)'), 'T')}
      <div className="flex items-center gap-1">
        {toolBtn('fillet', <Spline size={15} className="rotate-90" />, t12(language, 'Fillet', 'Radius'), '')}
        {tool === 'fillet' && (
          <div className="flex items-center gap-0.5 rounded border border-[var(--cyan)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[11px]">
            <span className="font-mono font-bold text-[var(--cyan)]">R:</span>
            <input
              type="number"
              value={st.filletRadius}
              onChange={(e) => st.setFilletRadius(Number(e.target.value))}
              className="w-10 bg-transparent text-right font-mono text-[11px] text-[var(--ink)] outline-none"
              title={t12(language, 'Fillet radius (mm)', 'Radius yarıçapı (mm)')}
            />
            <span className="text-[10px] text-[var(--muted)]">mm</span>
          </div>
        )}
      </div>
      <div className="flex items-center gap-1">
        {toolBtn('chamfer', <Slash size={15} className="rotate-45" />, t12(language, 'Chamfer', 'Pah'), '')}
        {tool === 'chamfer' && (
          <div className="flex items-center gap-0.5 rounded border border-[var(--cyan)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[11px]">
            <span className="font-mono font-bold text-[var(--cyan)]">d:</span>
            <input
              type="number"
              value={st.chamferDistance}
              onChange={(e) => st.setChamferDistance(Number(e.target.value))}
              className="w-10 bg-transparent text-right font-mono text-[11px] text-[var(--ink)] outline-none"
              title={t12(language, 'Chamfer distance (mm)', 'Pah mesafesi (mm)')}
            />
            <span className="text-[10px] text-[var(--muted)]">mm</span>
          </div>
        )}
      </div>
      <Sep />
      {toolBtn('dimension', <Ruler size={15} />, t12(language, 'Smart Dimension', 'Akıllı Ölçü'), 'D')}
      <Btn icon={<Hexagon size={15} />} label={t12(language, 'Shapes', 'Şekiller')} active={showShapes} onClick={() => setShowShapes((v) => !v)} title={t12(language, 'Polygon, slot, gear, IPE, angle, T-slot, keyway', 'Çokgen, kanal, dişli, IPE, köşebent, T-kanal, kama yuvası')} />
      {dynBlockBtn}
      <Btn
        icon={<Grid size={15} />}
        label={t12(language, 'Array', 'Çoğalt (Array)')}
        onClick={() => {
          if (!st.selection.length) {
            ping(t12(language, 'Select entities to pattern first', 'Önce çoğaltılacak çizgileri/noktaları seçin'));
            return;
          }
          setIsSketchArrayModalOpen(true);
        }}
        title={t12(language, '2D Pattern: Linear or Circular Array', '2D Çoğaltma: Doğrusal veya Dairesel Dizi')}
      />
      <Sep />
      {RELATIONS.map((r) => (
        <Btn
          key={r.type}
          testId={`sketch-rel-${r.type}`}
          icon={<span className="font-mono text-[13px] font-bold leading-none">{r.glyph}</span>}
          label={t12(language, r.en, r.tr)}
          kbd={r.key.toUpperCase()}
          disabled={!!st.selection.length && !relationChoices.includes(r.type)}
          onClick={() => addRelation(r.type)}
          title={`${t12(language, r.en, r.tr)} (${r.key.toUpperCase()}) — ${t12(language, r.hint)}`}
        />
      ))}
      <Btn
        testId="sketch-auto-relations"
        icon={<span className="font-mono text-[11px] font-bold leading-none">A⊙</span>}
        label={t12(language, 'Auto relations', 'Otomatik ilişki')}
        active={st.autoRelations}
        onClick={() => st.setAutoRelations(!st.autoRelations)}
        title={t12(language, 'Add horizontal / vertical / coincident / midpoint relations while drawing', 'Çizerken yatay / dikey / çakışık / orta nokta ilişkilerini ekle')}
      />
      <Sep />
      <Btn icon={<Trash2 size={15} />} label={t12(language, 'Delete', 'Sil')} kbd="Del" onClick={deleteSelection} disabled={!st.selection.length} />
      <Btn icon={<Undo2 size={15} />} label={t12(language, 'Undo', 'Geri')} kbd="Ctrl+Z" onClick={st.undoSketch} disabled={!st.draftPast.length} />
      <Btn icon={<Redo2 size={15} />} label={t12(language, 'Redo', 'İleri')} kbd="Ctrl+Y" onClick={st.redoSketch} disabled={!st.draftFuture.length} />
      <Sep />
      <label className="flex flex-col items-center gap-0.5 px-1 text-[10px] text-[var(--muted)]">
        <select value={st.gridStep} onChange={(e) => st.setGridStep(Number(e.target.value))} className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-0.5 text-[11px] text-[var(--ink)]">
          {[0, 0.5, 1, 2, 5, 10].map((g) => <option key={g} value={g}>{g === 0 ? t12(language, 'off', 'kapalı') : `${g} mm`}</option>)}
        </select>
        {t12(language, 'Grid snap', 'Izgara')}
      </label>
      <Btn icon={<Maximize2 size={15} />} label={t12(language, 'Look at', 'Normal bak')} onClick={() => st.requestView('normal')} />
      <div className="flex-1" />
      <Btn icon={<X size={15} />} label={t12(language, 'Cancel', 'Vazgeç')} onClick={st.cancelSketch} tone="bad" />
      <Btn icon={<Check size={15} />} label={t12(language, 'Finish sketch', 'Eskizi bitir')} kbd="Ctrl+Enter" onClick={finish} tone="ok" />
    </>
  ) : (
    <>
      <Group label={t12(language, 'Sketch', 'Eskiz')}>
        <Btn icon={<PenLine size={15} />} label={t12(language, 'New sketch', 'Yeni eskiz')} kbd="S" active={mode === 'pickPlane'} onClick={st.beginPickPlane} tone={regen.bodies.length === 0 && mode === 'model' ? 'accent' : undefined} />
        {dynBlockBtn}
        <Btn icon={<LayoutTemplate size={15} />} label={t12(language, 'Templates', 'Şablonlar')} active={showTemplates || !!st.templateFace} onClick={() => { setShowTemplates((v) => !v); st.setTemplateFace(null); }} title={t12(language, 'Catalogue parts as editable feature history', 'Katalog parçaları düzenlenebilir özellik geçmişi olarak')} />
      </Group>
      <Group label={t12(language, 'Features', 'Özellikler')}>
        <Btn icon={<Box size={15} />} label={t12(language, 'Extrude', 'Ekstrüzyon')} kbd="E" disabled={!sketches.length} onClick={() => st.openFeature('extrude')} />
        <Btn icon={<Scissors size={15} />} label={t12(language, 'Extrude cut', 'Ekstrüzyon kes')} disabled={!sketches.length || !regen.bodies.length} onClick={() => st.openFeature('extrude', { operation: 'cut' })} />
        <Btn icon={<RotateCw size={15} />} label={t12(language, 'Revolve', 'Döndür')} disabled={!sketches.length} onClick={() => st.openFeature('revolve')} />
        <Btn icon={<Route size={15} />} label={t12(language, 'Sweep', 'Sweep')} disabled={sketches.length < 2} onClick={() => st.openFeature('sweep')} title={t12(language, 'Sweep a closed profile along a path', 'Kapalı profili bir yol boyunca süpür')} />
        <Btn icon={<Shapes size={15} />} label={t12(language, 'Loft', 'Loft')} disabled={sketches.length < 2} onClick={() => st.openFeature('loft')} title={t12(language, 'Blend a solid through two or more profiles', 'İki veya daha fazla profil arasında geçişli katı')} />
        <Btn icon={<Columns3 size={15} />} label={t12(language, 'Rib', 'Rib')} disabled={!sketches.length || !regen.bodies.length} onClick={() => st.openFeature('rib')} title={t12(language, 'Stiffening rib from an open sketch, filled up to the body', 'Açık eskizden gövdeye kadar uzanan takviye kaburgası')} />
        <Btn icon={<Waves size={15} />} label={t12(language, 'Helix/Spiral', 'Helis/Spiral')} onClick={() => st.openFeature('coil')} title={t12(language, 'Spring, helical groove or flat spiral', 'Yay, helisel kanal veya düz spiral')} />
        <Btn icon={<CircleDot size={15} />} label={t12(language, 'Hole', 'Delik Aç')} disabled={!regen.bodies.length} onClick={() => st.openFeature('hole')} />
        <Btn icon={<Disc size={15} />} label={t12(language, 'Thread', 'Diş Aç')} disabled={!regen.bodies.length} onClick={() => st.openFeature('thread')} />
      </Group>
      <Group label={t12(language, 'Modify', 'Düzenle')}>
        <Btn icon={<SquareRoundCorner size={15} />} label={t12(language, 'Fillet', 'Radius')} disabled={!regen.bodies.length} onClick={() => st.openFeature('fillet')} title={t12(language, 'Round picked edges (constant radius)', 'Seçili kenarları yuvarlat (sabit yarıçap)')} />
        <Btn icon={<Slash size={15} />} label={t12(language, 'Chamfer', 'Pah')} disabled={!regen.bodies.length} onClick={() => st.openFeature('chamfer')} title={t12(language, 'Equal-distance chamfer on picked edges', 'Seçili kenarlara eşit mesafeli pah')} />
        <Btn icon={<TriangleRight size={15} />} label={t12(language, 'Draft', 'Koniklik')} disabled={!regen.bodies.length} onClick={() => st.openFeature('draft')} title={t12(language, 'Mould draft: tilt picked faces about the neutral plane', 'Kalıptan çıkma açısı: seçili yüzleri nötr düzlemden eğ')} />
        <Btn icon={<PackageOpen size={15} />} label={t12(language, 'Shell', 'Kabuk')} disabled={!regen.bodies.length} onClick={() => st.openFeature('shell')} title={t12(language, 'Hollow the body with a constant wall', 'Gövdeyi sabit et kalınlığıyla boşalt')} />
      </Group>
      <Group label={t12(language, 'Surface · Sheet', 'Yüzey · Sac')}>
        <Btn icon={<Layers3 size={15} />} label={t12(language, 'Surface', 'Yüzey')} disabled={!sketches.length} onClick={() => st.openFeature('surface')} title={t12(language, 'Surface from curves: extrude, revolve, loft, sweep', 'Eğriden yüzey: ekstrüzyon, döndürme, loft, sweep')} />
        <Btn icon={<SquareStack size={15} />} label={t12(language, 'Thicken', 'Kalınlaştır')} disabled={!doc.features.some((x) => x.type === 'surface')} onClick={() => st.openFeature('thicken')} title={t12(language, 'Turn a surface into a solid of constant thickness', 'Yüzeyi sabit kalınlıkta katıya çevir')} />
        <Btn icon={<FoldVertical size={15} />} label={t12(language, 'Sheet flange', 'Sac flanş')} disabled={!sketches.length} onClick={() => st.openFeature('sheetMetal')} title={t12(language, 'Folded sheet from an open sketch (DIN 6935 flat length)', 'Açık eskizden bükümlü sac (DIN 6935 açınım)')} />
      </Group>
      <Group label={t12(language, 'Pattern', 'Çoğalt')}>
        <Btn icon={<Grid size={15} />} label={t12(language, 'Linear', 'Doğrusal')} disabled={!regen.bodies.length} onClick={() => st.openFeature('linearPattern')} title={t12(language, 'Linear pattern', 'Doğrusal çoğaltma')} />
        <Btn icon={<Repeat size={15} />} label={t12(language, 'Circular', 'Dairesel')} disabled={!regen.bodies.length} onClick={() => st.openFeature('circularPattern')} title={t12(language, 'Circular pattern', 'Dairesel çoğaltma')} />
        <Btn icon={<FlipHorizontal size={15} />} label={t12(language, 'Mirror', 'Aynala')} disabled={!regen.bodies.length} onClick={() => st.openFeature('mirror')} />
      </Group>
      <Group label={t12(language, 'Bodies', 'Gövdeler')}>
        <Btn icon={<Merge size={15} />} label={t12(language, 'Combine', 'Birleştir')} disabled={regen.bodies.length < 2} onClick={() => st.openFeature('combine')} title={t12(language, 'Add / subtract / intersect bodies', 'Gövdeleri birleştir / çıkar / kesiştir')} />
        <Btn icon={<Split size={15} />} label={t12(language, 'Split', 'Böl')} disabled={!regen.bodies.length} onClick={() => st.openFeature('split')} title={t12(language, 'Split bodies with a plane', 'Gövdeyi bir düzlemle ikiye böl')} />
        <Btn icon={<Move size={15} />} label={t12(language, 'Move/Copy', 'Taşı/Kopyala')} disabled={!regen.bodies.length} onClick={() => st.openFeature('moveBody')} title={t12(language, 'Translate, rotate or copy bodies', 'Gövdeyi ötele, döndür veya kopyala')} />
        <Btn icon={<Scaling size={15} />} label={t12(language, 'Scale', 'Ölçekle')} disabled={!regen.bodies.length} onClick={() => st.openFeature('scaleBody')} title={t12(language, 'Scale bodies', 'Gövdeyi ölçekle')} />
      </Group>
      <Group label={t12(language, 'Reference', 'Referans')}>
        <Btn icon={<SquareDashed size={15} />} label={t12(language, 'Plane', 'Düzlem')} onClick={() => st.openFeature('refPlane')} title={t12(language, 'Offset or angled reference plane (sketch on it)', 'Ötelenmiş veya açılı referans düzlem (üzerinde eskiz çizilebilir)')} />
        <Btn icon={<Axis3d size={15} />} label={t12(language, 'Axis', 'Eksen')} onClick={() => st.openFeature('refAxis')} title={t12(language, 'Reference axis: origin axis, two-plane intersection or two points', 'Referans eksen: orijin ekseni, iki düzlem kesişimi veya iki nokta')} />
        <Btn icon={<Crosshair size={15} />} label={t12(language, 'Point', 'Nokta')} onClick={() => st.openFeature('refPoint')} title={t12(language, 'Reference point', 'Referans nokta')} />
      </Group>
      <Group label={t12(language, 'Inspect', 'İncele')}>
        <Btn icon={<Ruler size={15} />} label={t12(language, 'Measure', 'Ölç')} active={st.inspect === 'measure'} disabled={!regen.bodies.length} onClick={() => st.setInspect('measure')} title={t12(language, 'Measure by picking edges, faces, vertices', 'Kenar, yüz, köşe seçerek ölç')} />
        <Btn icon={<Weight size={15} />} label={t12(language, 'Mass', 'Kütle')} active={st.inspect === 'mass'} disabled={!regen.bodies.length} onClick={() => st.setInspect('mass')} title={t12(language, 'Volume, mass, centre of gravity, inertia', 'Hacim, kütle, ağırlık merkezi, atalet')} />
        <Btn icon={<Slice size={15} />} label={t12(language, 'Section', 'Kesit')} active={st.section.on} disabled={!regen.bodies.length} onClick={() => st.setSection({ on: !st.section.on })} title={t12(language, 'Section view', 'Kesit görünümü')} />
      </Group>
      <Group label={t12(language, 'History', 'Geçmiş')}>
        <Btn icon={<Undo2 size={15} />} label={t12(language, 'Undo', 'Geri')} kbd="Ctrl+Z" onClick={st.undoDoc} disabled={!st.docPast.length} />
        <Btn icon={<Redo2 size={15} />} label={t12(language, 'Redo', 'İleri')} kbd="Ctrl+Y" onClick={st.redoDoc} disabled={!st.docFuture.length} />
      </Group>
      <Group label={t12(language, 'View', 'Görünüm')}>
        <Btn icon={<span className="text-[11px] font-bold">ISO</span>} label={t12(language, 'Iso', 'İzometrik')} onClick={() => st.requestView('iso')} />
        <Btn icon={<span className="text-[11px] font-bold">F</span>} label={t12(language, 'Front', 'Ön')} onClick={() => st.requestView('front')} />
        <Btn icon={<span className="text-[11px] font-bold">T</span>} label={t12(language, 'Top', 'Üst')} onClick={() => st.requestView('top')} />
        <Btn icon={<span className="text-[11px] font-bold">R</span>} label={t12(language, 'Right', 'Sağ')} onClick={() => st.requestView('right')} />
        <Btn icon={<Maximize2 size={15} />} label={t12(language, 'Fit', 'Sığdır')} kbd="F" onClick={() => st.requestView('fit')} />
        <Btn icon={<SlidersHorizontal size={15} />} label={t12(language, 'Display', 'Görüntü')} active={showDisplay} onClick={() => setShowDisplay((v) => !v)} title={t12(language, 'Display options: smooth shading and tessellation quality', 'Görüntü seçenekleri: yumuşak gölgeleme ve tessellation kalitesi')} />
      </Group>
      <div className="flex-1" />
      <Btn icon={<Sparkles size={15} />} label={t12(language, 'Realistic', 'Gerçekçi')} active={realismLive} onClick={() => useRealism.getState().setLive({ enabled: !realismLive })} title={t12(language, 'Realistic preview: materials, studio reflections, tone mapping, AO and contact shadows', 'Gerçekçi önizleme: malzemeler, stüdyo yansımaları, ton eşleme, AO ve temas gölgeleri')} />
      <Btn icon={<Aperture size={15} />} label={t12(language, 'Render', 'Render')} onClick={() => useRealism.getState().openRender('part')} disabled={!regen.bodies.length} title={t12(language, 'Path-traced render with PNG export', 'PNG dışa aktarımlı ışın izlemeli render')} />
      <Btn icon={<Download size={15} />} label="STL" onClick={downloadSTL} disabled={!regen.bodies.length} />
      {onSendBodies && (
        <Btn
          icon={<Send size={15} />}
          label={sendLabel ?? t12(language, 'Send to assembly', 'Montaja gönder')}
          tone="accent"
          disabled={!regen.bodies.length}
          onClick={() => {
            onSendBodies(regen.bodies.map((b) => ({ name: b.name, geometry: b.geometry })), doc.name);
            ping(t12(language, 'Part sent to the 3D scene', 'Parça 3D sahneye gönderildi'));
          }}
        />
      )}
      <Btn icon={<Plus size={15} />} label={t12(language, 'New part', 'Yeni parça')} onClick={() => { if (!doc.features.length || window.confirm(t12(language, 'Discard the current part?', 'Mevcut parça silinsin mi?'))) st.newPart(); }} />
      {onClose && !embedded && <Btn icon={<X size={15} />} label={t12(language, 'Close', 'Kapat')} onClick={onClose} />}
    </>
  );

  // ───────────────────────────── feature panel ─────────────────────────────
  const fdPanel = mode === 'feature' && featureDraft && (() => {
    const f = featureDraft.feature;
    const err = preview?.regen.errors[f.id];

    if (f.type === 'hole') {
      const hf = f as HoleFeature;
      const onStandardChange = (sz: string) => {
        if (sz === 'custom') {
          st.patchFeatureDraft({ standardSize: 'custom' });
          return;
        }
        const std = ISO_METRIC_HOLES.find((h) => h.size === sz);
        if (!std) return;
        const patch: Partial<HoleFeature> = { standardSize: sz };
        if (hf.holeType === 'tapped') {
          patch.diameter = std.tapDrillDiameter;
          patch.threadPitch = std.coarsePitch;
        } else if (hf.holeType === 'counterbore') {
          patch.diameter = std.clearanceMedium;
          patch.cboreDiameter = std.counterboreDiameter;
          patch.cboreDepth = std.counterboreDepth;
        } else if (hf.holeType === 'countersink') {
          patch.diameter = std.clearanceMedium;
          patch.csinkDiameter = std.countersinkDiameter;
          patch.csinkAngle = 90;
        } else {
          patch.diameter = std.clearanceMedium;
        }
        st.patchFeatureDraft(patch);
      };

      const onHoleTypeChange = (ht: HoleType) => {
        const patch: Partial<HoleFeature> = { holeType: ht };
        const std = ISO_METRIC_HOLES.find((h) => h.size === hf.standardSize);
        if (std) {
          if (ht === 'tapped') {
            patch.diameter = std.tapDrillDiameter;
            patch.threadPitch = std.coarsePitch;
          } else if (ht === 'counterbore') {
            patch.diameter = std.clearanceMedium;
            patch.cboreDiameter = std.counterboreDiameter;
            patch.cboreDepth = std.counterboreDepth;
          } else if (ht === 'countersink') {
            patch.diameter = std.clearanceMedium;
            patch.csinkDiameter = std.countersinkDiameter;
            patch.csinkAngle = 90;
          } else {
            patch.diameter = std.clearanceMedium;
          }
        }
        st.patchFeatureDraft(patch);
      };

      return (
        <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold">
              <CircleDot size={15} className="text-[var(--cyan)]" />
              <span>{t12(language, 'Hole Wizard', 'Delik Sihirbazı')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={t12(language, 'Cancel (Esc)', 'Vazgeç (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={t12(language, 'OK (Enter)', 'Tamam (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          {/* Hole Type selector */}
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Hole Type', 'Delik Tipi')}</label>
          <div className="mb-2 grid grid-cols-2 gap-1">
            {([
              { id: 'counterbore', label: t12(language, 'Counterbore', 'İmbus / Havşalı') },
              { id: 'countersink', label: t12(language, 'Countersink', 'Konik Havşa') },
              { id: 'tapped', label: t12(language, 'Tapped Hole', 'Kılavuz / Dişli') },
              { id: 'simple', label: t12(language, 'Simple Hole', 'Basit Delik') },
            ] as const).map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => onHoleTypeChange(t.id)}
                className={`rounded-[var(--radius-s)] border px-1.5 py-1 text-[11px] text-center font-medium ${hf.holeType === t.id ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}
              >
                {t.label}
              </button>
            ))}
          </div>

          {/* Standard & Size */}
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Standard Size (ISO Metric)', 'Standart Ebat (ISO Metrik)')}</label>
          <select
            value={hf.standardSize}
            onChange={(e) => onStandardChange(e.target.value)}
            className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 font-mono text-[11px] text-[var(--ink)]"
          >
            {ISO_METRIC_HOLES.map((h) => (
              <option key={h.size} value={h.size}>
                {h.size} (Nominal Ø{h.nominalDiameter} mm · {h.coarsePitch} mm pitch)
              </option>
            ))}
            <option value="custom">{t12(language, 'Custom Size', 'Özel Boyut (Custom)')}</option>
          </select>

          {/* Dimensions */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Hole Diameter (mm)', 'Delik Çapı (mm)')}</span>
              <div className="w-24">
                <NumberField value={hf.diameter} onChange={(v) => st.patchFeatureDraft({ diameter: v })} />
              </div>
            </div>

            {hf.holeType === 'counterbore' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Cbore Dia (dk, mm)', 'Havşa Çapı (dk, mm)')}</span>
                  <div className="w-24">
                    <NumberField value={hf.cboreDiameter ?? (hf.diameter * 1.6)} onChange={(v) => st.patchFeatureDraft({ cboreDiameter: v })} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Cbore Depth (t, mm)', 'Havşa Derinliği (t, mm)')}</span>
                  <div className="w-24">
                    <NumberField value={hf.cboreDepth ?? (hf.diameter * 0.8)} onChange={(v) => st.patchFeatureDraft({ cboreDepth: v })} />
                  </div>
                </div>
              </>
            )}

            {hf.holeType === 'countersink' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Csink Dia (dk, mm)', 'Havşa Çapı (dk, mm)')}</span>
                  <div className="w-24">
                    <NumberField value={hf.csinkDiameter ?? (hf.diameter * 2.0)} onChange={(v) => st.patchFeatureDraft({ csinkDiameter: v })} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Csink Angle (°)', 'Havşa Açısı (°)')}</span>
                  <div className="w-24">
                    <NumberField value={hf.csinkAngle ?? 90} onChange={(v) => st.patchFeatureDraft({ csinkAngle: v })} />
                  </div>
                </div>
              </>
            )}

            {hf.holeType === 'tapped' && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Thread Pitch (mm)', 'Diş Adımı / Hatve (mm)')}</span>
                <div className="w-24">
                  <NumberField value={hf.threadPitch ?? 1.0} onChange={(v) => st.patchFeatureDraft({ threadPitch: v })} />
                </div>
              </div>
            )}
          </div>

          {/* End Condition / Depth */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--ink)]">{t12(language, 'Through All', 'Tümünden Geç')}</span>
              <input
                type="checkbox"
                checked={hf.isThroughAll}
                onChange={(e) => st.patchFeatureDraft({ isThroughAll: e.target.checked })}
                className="h-4 w-4 rounded accent-[var(--cyan)]"
              />
            </div>
            {!hf.isThroughAll && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Depth (mm)', 'Derinlik (mm)')}</span>
                <div className="w-24">
                  <NumberField value={hf.depth} onChange={(v) => st.patchFeatureDraft({ depth: v })} />
                </div>
              </div>
            )}
          </div>

          {/* Sketch-based Position & Points */}
          <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[var(--ink)]">
              <span>{t12(language, 'Position with Sketch Points', 'Çizim / Nokta ile Konumlandırma')}</span>
              {hf.sketchId && <span className="font-mono text-[10px] text-[var(--cyan)]">✓ {t12(language, 'Linked', 'Eskiz Bağlı')}</span>}
            </div>
            <div className="mb-2 text-[10px] leading-tight text-[var(--muted)]">
              {t12(language, 'Open a sketch to place and dimension points. Holes will be drilled at all points.', 'Eskiz açıp istediğiniz yerlere noktalar koyun ve ölçülendirin. Çizimdeki tüm noktalara delik açılacaktır.')}
            </div>
            <div className="flex gap-1">
              <button
                type="button"
                onClick={() => {
                  if (hf.sketchId) {
                    st.editSketch(hf.sketchId);
                    st.setTool('point');
                  } else {
                    const sk = newSketchFeature(doc, hf.plane, hf.planeLabel || 'Delik Eskizi', 'HolePoints');
                    st.setDoc({ ...doc, features: [...doc.features, sk] });
                    st.patchFeatureDraft({ sketchId: sk.id });
                    st.editSketch(sk.id);
                    st.setTool('point');
                  }
                }}
                className="flex flex-1 items-center justify-center gap-1.5 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--cyan)]/15 py-1.5 text-[11px] font-medium text-[var(--cyan)] hover:bg-[var(--cyan)]/25"
              >
                <Pencil size={13} />
                {hf.sketchId ? t12(language, 'Edit Positions Sketch', 'Konum Eskizini Düzenle') : t12(language, 'Open Sketch & Place Points', 'Çizim Aç & Noktaları Yerleştir')}
              </button>
              {hf.sketchId && (
                <button
                  type="button"
                  onClick={() => st.patchFeatureDraft({ sketchId: undefined })}
                  title={t12(language, 'Unlink sketch', 'Eskiz bağlantısını kaldır')}
                  className="rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--bad)] hover:bg-[var(--hover)]"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Plane & Placement */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="text-[11px] font-medium text-[var(--ink)]">{t12(language, 'Location & Plane', 'Konum & Düzlem')}</div>
            <label className="block text-[10px] text-[var(--muted)]">{t12(language, 'Plane', 'Düzlem')}</label>
            <select
              value={hf.planeLabel ?? 'Üst düzlem (XZ)'}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'XZ') st.patchFeatureDraft({ plane: ORIGIN_PLANES.XZ, planeLabel: 'Üst düzlem (XZ)' });
                else if (val === 'XY') st.patchFeatureDraft({ plane: ORIGIN_PLANES.XY, planeLabel: 'Ön düzlem (XY)' });
                else if (val === 'YZ') st.patchFeatureDraft({ plane: ORIGIN_PLANES.YZ, planeLabel: 'Sağ düzlem (YZ)' });
              }}
              className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-1 text-[11px]"
            >
              <option value="XZ">{t12(language, 'Top plane (XZ)', 'Üst düzlem (XZ)')}</option>
              <option value="XY">{t12(language, 'Front plane (XY)', 'Ön düzlem (XY)')}</option>
              <option value="YZ">{t12(language, 'Right plane (YZ)', 'Sağ düzlem (YZ)')}</option>
              {hf.planeLabel && !['Üst düzlem (XZ)', 'Ön düzlem (XY)', 'Sağ düzlem (YZ)', 'Top plane (XZ)', 'Front plane (XY)', 'Right plane (YZ)'].includes(hf.planeLabel) && (
                <option value={hf.planeLabel}>{hf.planeLabel}</option>
              )}
            </select>
            <div className="text-[10px] text-[var(--muted)] leading-tight">
              {t12(language, '💡 Click any planar face on the 3D model to place the hole directly on that face.', '💡 3D görünümde modelin herhangi bir yüzeyine tıklayarak deliği doğrudan o yüzeye oturtabilirsiniz.')}
            </div>
            <div className="flex gap-2">
              <div className="flex-1">
                <span className="text-[10px] text-[var(--muted)]">X (mm)</span>
                <NumberField value={hf.center.x} onChange={(v) => st.patchFeatureDraft({ center: { ...hf.center, x: v } })} />
              </div>
              <div className="flex-1">
                <span className="text-[10px] text-[var(--muted)]">Y (mm)</span>
                <NumberField value={hf.center.y} onChange={(v) => st.patchFeatureDraft({ center: { ...hf.center, y: v } })} />
              </div>
            </div>
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ direction: hf.direction === 'normal' ? 'reverse' : 'normal' })}
              className="mt-1 flex w-full items-center justify-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] py-1 text-[11px] text-[var(--ink)] hover:bg-[var(--hover)]"
            >
              <ArrowLeftRight size={13} />
              {t12(language, 'Flip Drilling Direction', 'Delme Yönünü Çevir')}
            </button>
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{errText(language, err)}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Tool volume', 'Araç hacmi')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
        </div>
      );
    }

    if (f.type === 'thread') {
      const tf = f as ThreadFeature;
      const onStandardChange = (sz: string) => {
        if (sz === 'custom') {
          st.patchFeatureDraft({ size: 'custom' });
          return;
        }
        const std = ISO_METRIC_HOLES.find((h) => h.size === sz);
        if (!std) return;
        st.patchFeatureDraft({
          size: sz,
          nominalDiameter: std.nominalDiameter,
          pitch: std.coarsePitch,
        });
      };

      return (
        <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold">
              <Disc size={15} className="text-[var(--cyan)]" />
              <span>{t12(language, 'Thread Wizard', 'Diş Açma (Thread)')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={t12(language, 'Cancel (Esc)', 'Vazgeç (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={t12(language, 'OK (Enter)', 'Tamam (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          {/* Internal vs External */}
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Thread Type', 'Diş Tipi')}</label>
          <div className="mb-2 flex gap-1">
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ isInternal: true })}
              className={`flex-1 rounded-[var(--radius-s)] border px-1.5 py-1 text-[11px] font-medium ${tf.isInternal ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}
            >
              {t12(language, 'Internal (Female)', 'İç Diş (Dişi / Delik)')}
            </button>
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ isInternal: false })}
              className={`flex-1 rounded-[var(--radius-s)] border px-1.5 py-1 text-[11px] font-medium ${!tf.isInternal ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}
            >
              {t12(language, 'External (Male)', 'Dış Diş (Erkek / Mil)')}
            </button>
          </div>

          {/* Standard & Size */}
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Standard Size (ISO Metric)', 'Standart Ebat (ISO Metrik)')}</label>
          <select
            value={tf.size}
            onChange={(e) => onStandardChange(e.target.value)}
            className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 font-mono text-[11px] text-[var(--ink)]"
          >
            {ISO_METRIC_HOLES.map((h) => (
              <option key={h.size} value={h.size}>
                {h.size} (Nominal Ø{h.nominalDiameter} mm · {h.coarsePitch} mm)
              </option>
            ))}
            <option value="custom">{t12(language, 'Custom Thread', 'Özel Diş (Custom)')}</option>
          </select>

          {/* Dimensions */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Nominal Dia (d, mm)', 'Anma Çapı (d, mm)')}</span>
              <div className="w-24">
                <NumberField value={tf.nominalDiameter} onChange={(v) => st.patchFeatureDraft({ nominalDiameter: v })} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Pitch (P, mm)', 'Diş Adımı / Hatve (P, mm)')}</span>
              <div className="w-24">
                <NumberField value={tf.pitch} onChange={(v) => st.patchFeatureDraft({ pitch: v })} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Thread Length (L, mm)', 'Diş Boyu (L, mm)')}</span>
              <div className="w-24">
                <NumberField value={tf.length} onChange={(v) => st.patchFeatureDraft({ length: v })} />
              </div>
            </div>
          </div>

          {/* Plane & Location */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="text-[11px] font-medium text-[var(--ink)]">{t12(language, 'Location & Plane', 'Konum & Düzlem')}</div>
            <select
              value={tf.planeLabel ?? 'Üst düzlem (XZ)'}
              onChange={(e) => {
                const val = e.target.value;
                if (val === 'XZ') st.patchFeatureDraft({ plane: ORIGIN_PLANES.XZ, planeLabel: 'Üst düzlem (XZ)' });
                else if (val === 'XY') st.patchFeatureDraft({ plane: ORIGIN_PLANES.XY, planeLabel: 'Ön düzlem (XY)' });
                else if (val === 'YZ') st.patchFeatureDraft({ plane: ORIGIN_PLANES.YZ, planeLabel: 'Sağ düzlem (YZ)' });
              }}
              className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-1 text-[11px]"
            >
              <option value="XZ">{t12(language, 'Top plane (XZ)', 'Üst düzlem (XZ)')}</option>
              <option value="XY">{t12(language, 'Front plane (XY)', 'Ön düzlem (XY)')}</option>
              <option value="YZ">{t12(language, 'Right plane (YZ)', 'Sağ düzlem (YZ)')}</option>
              {tf.planeLabel && !['Üst düzlem (XZ)', 'Ön düzlem (XY)', 'Sağ düzlem (YZ)', 'Top plane (XZ)', 'Front plane (XY)', 'Right plane (YZ)'].includes(tf.planeLabel) && (
                <option value={tf.planeLabel}>{tf.planeLabel}</option>
              )}
            </select>
            <div className="flex gap-2">
              <div className="flex-1">
                <span className="text-[10px] text-[var(--muted)]">X (mm)</span>
                <NumberField value={tf.center.x} onChange={(v) => st.patchFeatureDraft({ center: { ...tf.center, x: v } })} />
              </div>
              <div className="flex-1">
                <span className="text-[10px] text-[var(--muted)]">Y (mm)</span>
                <NumberField value={tf.center.y} onChange={(v) => st.patchFeatureDraft({ center: { ...tf.center, y: v } })} />
              </div>
            </div>
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ direction: tf.direction === 'normal' ? 'reverse' : 'normal' })}
              className="mt-1 flex w-full items-center justify-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] py-1 text-[11px] text-[var(--ink)] hover:bg-[var(--hover)]"
            >
              <ArrowLeftRight size={13} />
              {t12(language, 'Flip Thread Direction', 'Diş Yönünü Çevir')}
            </button>
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{errText(language, err)}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Tool volume', 'Araç hacmi')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
        </div>
      );
    }

    const patternableFeatures = doc.features.filter((x) => x.type !== 'sketch' && x.id !== f.id);

    if (f.type === 'linearPattern') {
      const lp = f as LinearPatternFeature;
      return (
        <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold">
              <Grid size={15} className="text-[var(--cyan)]" />
              <span>{t12(language, 'Linear Pattern', 'Doğrusal Çoğaltma')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={t12(language, 'Cancel (Esc)', 'Vazgeç (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={t12(language, 'OK (Enter)', 'Tamam (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Feature to Pattern', 'Çoğaltılacak Unsur')}</label>
          <select
            value={lp.targetFeatureId}
            onChange={(e) => st.patchFeatureDraft({ targetFeatureId: e.target.value })}
            className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]"
          >
            {patternableFeatures.map((pf) => (
              <option key={pf.id} value={pf.id}>{pf.name} ({pf.type})</option>
            ))}
          </select>

          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="text-[11px] font-semibold text-[var(--ink)]">{t12(language, 'Direction 1', 'Yön 1')}</div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Axis', 'Eksen')}</span>
              <select
                value={lp.dir1Axis}
                onChange={(e) => st.patchFeatureDraft({ dir1Axis: e.target.value as 'X' | 'Y' | 'Z' })}
                className="w-24 rounded border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 text-[11px]"
              >
                <option value="X">X {t12(language, 'Axis', 'Ekseni')}</option>
                <option value="Y">Y {t12(language, 'Axis', 'Ekseni')}</option>
                <option value="Z">Z {t12(language, 'Axis', 'Ekseni')}</option>
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Count (n1)', 'Adet (n1)')}</span>
              <div className="w-24">
                <NumberField value={lp.dir1Count} onChange={(v) => st.patchFeatureDraft({ dir1Count: Math.max(1, Math.round(v)) })} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Spacing (d1, mm)', 'Aralık (d1, mm)')}</span>
              <div className="w-24">
                <NumberField value={lp.dir1Spacing} onChange={(v) => st.patchFeatureDraft({ dir1Spacing: v })} />
              </div>
            </div>
          </div>

          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--ink)]">{t12(language, 'Direction 2', 'Yön 2 (İkinci Boyut)')}</span>
              <input
                type="checkbox"
                checked={!!lp.dir2Enabled}
                onChange={(e) => st.patchFeatureDraft({ dir2Enabled: e.target.checked })}
                className="h-4 w-4 rounded accent-[var(--cyan)]"
              />
            </div>
            {lp.dir2Enabled && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Axis', 'Eksen')}</span>
                  <select
                    value={lp.dir2Axis || (lp.dir1Axis === 'X' ? 'Y' : 'X')}
                    onChange={(e) => st.patchFeatureDraft({ dir2Axis: e.target.value as 'X' | 'Y' | 'Z' })}
                    className="w-24 rounded border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 text-[11px]"
                  >
                    <option value="X">X {t12(language, 'Axis', 'Ekseni')}</option>
                    <option value="Y">Y {t12(language, 'Axis', 'Ekseni')}</option>
                    <option value="Z">Z {t12(language, 'Axis', 'Ekseni')}</option>
                  </select>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Count (n2)', 'Adet (n2)')}</span>
                  <div className="w-24">
                    <NumberField value={lp.dir2Count || 2} onChange={(v) => st.patchFeatureDraft({ dir2Count: Math.max(1, Math.round(v)) })} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Spacing (d2, mm)', 'Aralık (d2, mm)')}</span>
                  <div className="w-24">
                    <NumberField value={lp.dir2Spacing || 20} onChange={(v) => st.patchFeatureDraft({ dir2Spacing: v })} />
                  </div>
                </div>
              </>
            )}
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{errText(language, err)}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Tool volume', 'Araç hacmi')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
        </div>
      );
    }

    if (f.type === 'circularPattern') {
      const cp = f as CircularPatternFeature;
      return (
        <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold">
              <Repeat size={15} className="text-[var(--cyan)]" />
              <span>{t12(language, 'Circular Pattern', 'Dairesel Çoğaltma')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={t12(language, 'Cancel (Esc)', 'Vazgeç (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={t12(language, 'OK (Enter)', 'Tamam (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Feature to Pattern', 'Çoğaltılacak Unsur')}</label>
          <select
            value={cp.targetFeatureId}
            onChange={(e) => st.patchFeatureDraft({ targetFeatureId: e.target.value })}
            className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]"
          >
            {patternableFeatures.map((pf) => (
              <option key={pf.id} value={pf.id}>{pf.name} ({pf.type})</option>
            ))}
          </select>

          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Rotation Axis', 'Dönme Ekseni')}</span>
              <select
                value={cp.axis}
                onChange={(e) => st.patchFeatureDraft({ axis: e.target.value as 'X' | 'Y' | 'Z' })}
                className="w-24 rounded border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 text-[11px]"
              >
                <option value="Y">Y {t12(language, 'Axis (Vertical)', 'Ekseni (Dikey)')}</option>
                <option value="X">X {t12(language, 'Axis', 'Ekseni')}</option>
                <option value="Z">Z {t12(language, 'Axis', 'Ekseni')}</option>
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Total Count (n)', 'Toplam Adet (n)')}</span>
              <div className="w-24">
                <NumberField value={cp.count} onChange={(v) => st.patchFeatureDraft({ count: Math.max(2, Math.round(v)) })} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Total Angle (°)', 'Toplam Açı (°)')}</span>
              <div className="w-24">
                <NumberField value={cp.totalAngle} onChange={(v) => st.patchFeatureDraft({ totalAngle: v })} />
              </div>
            </div>
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{errText(language, err)}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Tool volume', 'Araç hacmi')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
        </div>
      );
    }

    if (f.type === 'mirror') {
      const mr = f as MirrorFeature;
      return (
        <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold">
              <FlipHorizontal size={15} className="text-[var(--cyan)]" />
              <span>{t12(language, 'Mirror', 'Aynalama')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={t12(language, 'Cancel (Esc)', 'Vazgeç (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={t12(language, 'OK (Enter)', 'Tamam (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Feature to Mirror', 'Aynalanacak Unsur')}</label>
          <select
            value={mr.targetFeatureId}
            onChange={(e) => st.patchFeatureDraft({ targetFeatureId: e.target.value })}
            className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]"
          >
            {patternableFeatures.map((pf) => (
              <option key={pf.id} value={pf.id}>{pf.name} ({pf.type})</option>
            ))}
          </select>

          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <label className="block text-[11px] text-[var(--muted)]">{t12(language, 'Mirror Plane', 'Aynalama Düzlemi')}</label>
            <select
              value={mr.plane}
              onChange={(e) => st.patchFeatureDraft({ plane: e.target.value as 'XY' | 'XZ' | 'YZ' })}
              className="w-full rounded border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-1 text-[11px]"
            >
              <option value="YZ">{t12(language, 'Right Plane (YZ)', 'Sağ Düzlem (YZ)')}</option>
              <option value="XZ">{t12(language, 'Top Plane (XZ)', 'Üst Düzlem (XZ)')}</option>
              <option value="XY">{t12(language, 'Front Plane (XY)', 'Ön Düzlem (XY)')}</option>
            </select>
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{errText(language, err)}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Tool volume', 'Araç hacmi')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
        </div>
      );
    }

    if (f.type === 'shell' || f.type === 'loft' || f.type === 'coil' || f.type === 'sheetMetal' || f.type === 'sweep' || f.type === 'surface' || f.type === 'thicken'
      || f.type === 'fillet' || f.type === 'draft' || f.type === 'rib' || f.type === 'refPlane' || f.type === 'refAxis' || f.type === 'refPoint'
      || f.type === 'combine' || f.type === 'split' || f.type === 'moveBody' || f.type === 'scaleBody') {
      const chip = (on: boolean) => `rounded-[var(--radius-s)] border px-1.5 py-1 text-[11px] ${on ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`;
      const field = (label: string, value: number, onChange: (v: number) => void, allowNegative = false, autoFocus = false) => (
        <div>
          <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{label}</label>
          <NumberField value={value} onChange={onChange} allowNegative={allowNegative} autoFocus={autoFocus} />
        </div>
      );
      const opRow = 'operation' in f && (
        <div className="mb-2 flex gap-1">
          {(['new', 'join', 'cut'] as Operation[]).map((op) => (
            <button key={op} type="button" onClick={() => st.patchFeatureDraft({ operation: op })} className={`flex-1 ${chip(f.operation === op)}`}>
              {op === 'new' ? t12(language, 'New body', 'Yeni gövde') : op === 'join' ? t12(language, 'Join', 'Birleştir') : t12(language, 'Cut', 'Kes')}
            </button>
          ))}
        </div>
      );
      const title = f.type === 'shell' ? t12(language, 'Shell', 'Kabuk')
        : f.type === 'loft' ? t12(language, 'Loft', 'Loft')
          : f.type === 'coil' ? (f.mode === 'spiral' ? t12(language, 'Spiral', 'Spiral') : t12(language, 'Helix / coil', 'Helis / yay'))
            : f.type === 'sweep' ? t12(language, 'Sweep', 'Sweep')
              : f.type === 'surface' ? t12(language, 'Surface', 'Yüzey')
                : f.type === 'thicken' ? t12(language, 'Thicken', 'Kalınlaştır')
                  : f.type === 'fillet' ? (f.kind === 'fillet' ? t12(language, 'Fillet', 'Radius (fillet)') : t12(language, 'Chamfer', 'Pah'))
                    : f.type === 'draft' ? t12(language, 'Draft', 'Koniklik')
                      : f.type === 'rib' ? t12(language, 'Rib', 'Rib')
                        : f.type === 'refPlane' ? t12(language, 'Reference plane', 'Referans düzlem')
                          : f.type === 'refAxis' ? t12(language, 'Reference axis', 'Referans eksen')
                            : f.type === 'refPoint' ? t12(language, 'Reference point', 'Referans nokta')
                              : f.type === 'combine' ? t12(language, 'Combine bodies', 'Gövdeleri birleştir')
                                : f.type === 'split' ? t12(language, 'Split body', 'Gövdeyi böl')
                                  : f.type === 'moveBody' ? t12(language, 'Move / copy', 'Taşı / kopyala')
                                    : f.type === 'scaleBody' ? t12(language, 'Scale', 'Ölçekle')
                              : t12(language, 'Sheet metal · base flange', 'Sac levha · taban flanşı');
      const icon = f.type === 'shell' ? <PackageOpen size={15} className="text-[var(--cyan)]" />
        : f.type === 'loft' ? <Shapes size={15} className="text-[var(--cyan)]" />
          : f.type === 'coil' ? <Waves size={15} className="text-[var(--cyan)]" />
            : f.type === 'sweep' ? <Route size={15} className="text-[var(--cyan)]" />
              : f.type === 'surface' ? <Layers3 size={15} className="text-[var(--cyan)]" />
                : f.type === 'thicken' ? <SquareStack size={15} className="text-[var(--cyan)]" />
                  : f.type === 'fillet' ? (f.kind === 'fillet' ? <SquareRoundCorner size={15} className="text-[var(--cyan)]" /> : <Slash size={15} className="text-[var(--cyan)]" />)
                    : f.type === 'draft' ? <TriangleRight size={15} className="text-[var(--cyan)]" />
                      : f.type === 'rib' ? <Columns3 size={15} className="text-[var(--cyan)]" />
                        : f.type === 'refPlane' ? <SquareDashed size={15} className="text-[var(--cyan)]" />
                          : f.type === 'refAxis' ? <Axis3d size={15} className="text-[var(--cyan)]" />
                            : f.type === 'refPoint' ? <Crosshair size={15} className="text-[var(--cyan)]" />
                              : f.type === 'combine' ? <Merge size={15} className="text-[var(--cyan)]" />
                                : f.type === 'split' ? <Split size={15} className="text-[var(--cyan)]" />
                                  : f.type === 'moveBody' ? <Move size={15} className="text-[var(--cyan)]" />
                                    : f.type === 'scaleBody' ? <Scaling size={15} className="text-[var(--cyan)]" />
                              : <FoldVertical size={15} className="text-[var(--cyan)]" />;
      const profileSketches = sketches.filter((s) => detectProfiles(s.sketch).regions.length > 0);
      const smInfo = preview?.regen.info?.[f.id];

      let body: React.ReactNode = null;
      const sel = 'mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]';
      const sketchSelect = (label: string, value: string, list: typeof sketches, onChange: (id: string) => void) => (
        <>
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{label}</label>
          <select value={value} onChange={(e) => onChange(e.target.value)} className={sel}>
            {!list.some((s) => s.id === value) && <option value="">—</option>}
            {list.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.planeLabel}</option>)}
          </select>
        </>
      );
      if (f.type === 'sweep') {
        body = (
          <>
            {sketchSelect(t12(language, 'Profile (closed shape)', 'Profil (kapalı şekil)'), f.profileSketchId, profileSketches, (id) => st.patchFeatureDraft({ profileSketchId: id }))}
            {sketchSelect(t12(language, 'Path (line / arc chain)', 'Yol (çizgi / yay zinciri)'), f.pathSketchId, sketches.filter((s) => s.id !== f.profileSketchId), (id) => st.patchFeatureDraft({ pathSketchId: id }))}
            <div className="mb-2 grid grid-cols-2 gap-1.5">
              {field(t12(language, 'Twist (°)', 'Burulma (°)'), f.twist, (v) => st.patchFeatureDraft({ twist: v }), true)}
              {field(t12(language, 'End scale', 'Bitiş ölçeği'), f.endScale, (v) => st.patchFeatureDraft({ endScale: Math.max(0.01, v) }))}
            </div>
            {opRow}
            <div className="text-[11px] text-[var(--muted)]">{t12(language, 'The profile keeps its position relative to the path start and is carried with rotation-minimising frames.', 'Profil, yolun başlangıcına göre konumunu korur; yönelim dönmesi en az çerçeveyle (RMF) taşınır.')}</div>
          </>
        );
      } else if (f.type === 'surface') {
        const surfArea = preview?.regen.surfaceAreas?.[f.id];
        const curSk = sketches.find((s) => s.id === f.sketchId);
        const axisLines = curSk ? curSk.sketch.entities.filter((en) => en.type === 'line' && en.construction) : [];
        body = (
          <>
            <div className="mb-2 grid grid-cols-4 gap-1">
              {(['extrude', 'revolve', 'loft', 'sweep'] as const).map((k) => (
                <button key={k} type="button" className={chip(f.kind === k)} onClick={() => st.patchFeatureDraft({ kind: k })}>
                  {k === 'extrude' ? t12(language, 'Extrude', 'Ekstrüzyon') : k === 'revolve' ? t12(language, 'Revolve', 'Döndür') : k === 'loft' ? t12(language, 'Loft', 'Loft') : t12(language, 'Sweep', 'Sweep')}
                </button>
              ))}
            </div>
            {f.kind !== 'loft' && sketchSelect(t12(language, 'Curve (open or closed chain)', 'Eğri (açık ya da kapalı zincir)'), f.sketchId, sketches, (id) => st.patchFeatureDraft({ sketchId: id }))}
            {f.kind === 'extrude' && (
              <>
                <div className="mb-2">{field(t12(language, 'Distance (mm)', 'Mesafe (mm)'), f.distance, (v) => st.patchFeatureDraft({ distance: v }))}</div>
                <div className="mb-2 flex gap-1">
                  {(['normal', 'reverse', 'symmetric'] as const).map((d) => (
                    <button key={d} type="button" className={`flex-1 ${chip(f.direction === d)}`} onClick={() => st.patchFeatureDraft({ direction: d })}>
                      {d === 'normal' ? t12(language, 'Dir 1', 'Yön 1') : d === 'reverse' ? t12(language, 'Reverse', 'Ters') : t12(language, 'Mid-plane', 'Simetrik')}
                    </button>
                  ))}
                </div>
              </>
            )}
            {f.kind === 'revolve' && (
              <>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Axis', 'Eksen')}</label>
                <select value={f.axis} onChange={(e) => st.patchFeatureDraft({ axis: e.target.value })} className={sel}>
                  <option value="X">{t12(language, 'Sketch X axis', 'Eskiz X ekseni')}</option>
                  <option value="Y">{t12(language, 'Sketch Y axis', 'Eskiz Y ekseni')}</option>
                  {axisLines.map((en, i) => <option key={en.id} value={en.id}>{t12(language, 'Construction line', 'Yapı çizgisi')} {i + 1}</option>)}
                </select>
                <div className="mb-2">{field(t12(language, 'Angle (°)', 'Açı (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: Math.max(0.1, Math.min(360, v)) }))}</div>
              </>
            )}
            {f.kind === 'loft' && (
              <>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Section curves (in history order)', 'Kesit eğrileri (geçmiş sırasıyla)')}</label>
                <div className="mb-2 space-y-1">
                  {sketches.map((s) => {
                    const on = f.sketchIds.includes(s.id);
                    return (
                      <button key={s.id} type="button" className={`w-full text-left ${chip(on)}`}
                        onClick={() => {
                          const next = on ? f.sketchIds.filter((x) => x !== s.id) : [...f.sketchIds, s.id];
                          const order = sketches.map((x) => x.id);
                          st.patchFeatureDraft({ sketchIds: next.sort((a, b) => order.indexOf(a) - order.indexOf(b)) });
                        }}>
                        {on ? `${f.sketchIds.indexOf(s.id) + 1}. ` : ''}{s.name} · {s.planeLabel}
                      </button>
                    );
                  })}
                </div>
              </>
            )}
            {f.kind === 'sweep' && sketchSelect(t12(language, 'Path', 'Yol'), f.pathSketchId, sketches.filter((s) => s.id !== f.sketchId), (id) => st.patchFeatureDraft({ pathSketchId: id }))}
            {surfArea !== undefined && <div className="font-mono text-[11px] text-[var(--muted)]">{t12(language, 'Surface area', 'Yüzey alanı')} = <span className="text-[var(--cyan)]">{(surfArea / 100).toFixed(2)} cm²</span></div>}
            <div className="mt-1 text-[11px] text-[var(--muted)]">{t12(language, 'A surface has no thickness; turn it into a solid with Thicken.', 'Yüzey kalınlıksızdır; Kalınlaştır ile katıya çevirin.')}</div>
          </>
        );
      } else if (f.type === 'thicken') {
        const surfFeatures = doc.features.filter((x) => x.type === 'surface');
        body = (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Surface', 'Yüzey')}</label>
            <select value={f.surfaceId} onChange={(e) => st.patchFeatureDraft({ surfaceId: e.target.value })} className={sel}>
              {!surfFeatures.some((s) => s.id === f.surfaceId) && <option value="">—</option>}
              {surfFeatures.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <div className="mb-2">{field(t12(language, 'Thickness (mm)', 'Kalınlık (mm)'), f.thickness, (v) => st.patchFeatureDraft({ thickness: v }), false, true)}</div>
            <div className="mb-2 flex gap-1">
              {(['out', 'in', 'both'] as const).map((sd) => (
                <button key={sd} type="button" className={`flex-1 ${chip(f.side === sd)}`} onClick={() => st.patchFeatureDraft({ side: sd })}>
                  {sd === 'out' ? t12(language, 'Outward', 'Dışa') : sd === 'in' ? t12(language, 'Inward', 'İçe') : t12(language, 'Both sides', 'İki yöne')}
                </button>
              ))}
            </div>
            {opRow}
          </>
        );
      } else if (f.type === 'fillet') {
        body = (
          <>
            <div className="mb-2 grid grid-cols-2 gap-1">
              {(['fillet', 'chamfer'] as const).map((k) => (
                <button key={k} type="button" className={chip(f.kind === k)} onClick={() => st.patchFeatureDraft({ kind: k })}>
                  {k === 'fillet' ? t12(language, 'Fillet', 'Radius') : t12(language, 'Chamfer', 'Pah')}
                </button>
              ))}
            </div>
            <div className="mb-2">{field(f.kind === 'fillet' ? t12(language, 'Radius R (mm)', 'Yarıçap R (mm)') : t12(language, 'Chamfer distance (mm)', 'Pah mesafesi (mm)'), f.radius, (v) => st.patchFeatureDraft({ radius: Math.max(0.01, v) }), false, true)}</div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Edges — click an edge on the model (tangent edges come as one chain)', 'Kenarlar — modelde kenara tıkla (teğet kenarlar tek zincir seçilir)')}</label>
            <div className="mb-2 flex flex-wrap gap-1">
              {f.edges.map((e, i) => (
                <button key={i} type="button" className={chip(true)} title={t12(language, 'Click to remove', 'Kaldırmak için tıkla')}
                  onClick={() => st.patchFeatureDraft({ edges: f.edges.filter((_, j) => j !== i) })}>
                  {t12(language, 'Edge', 'Kenar')} {i + 1}{e.pts.length > 2 ? ` · ${e.closed ? e.pts.length : e.pts.length - 1} ${t12(language, 'seg', 'parça')}` : ''} ×
                </button>
              ))}
              {!f.edges.length && <span className="text-[11px] text-[var(--muted)]">{t12(language, 'No edge picked yet', 'Henüz kenar seçilmedi')}</span>}
            </div>
            <div className="text-[11px] text-[var(--muted)]">{t12(language, 'Outside (convex) edges lose material, inside corners gain it.', 'Dış kenarlardan malzeme alınır, iç köşelere malzeme eklenir.')}</div>
          </>
        );
      } else if (f.type === 'draft') {
        const before = featureDraft.editingId ? doc.features.slice(0, doc.features.findIndex((x) => x.id === featureDraft.editingId)) : doc.features;
        const refPlanes = before.filter((x) => x.type === 'refPlane');
        body = (
          <>
            <div className="mb-2">{field(t12(language, 'Draft angle (°)', 'Draft açısı (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: v }), false, true)}</div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Neutral plane (pull direction = its normal)', 'Nötr düzlem (çekme yönü = normali)')}</label>
            <select value={f.neutralPlane} onChange={(e) => st.patchFeatureDraft({ neutralPlane: e.target.value })} className={sel}>
              <option value="XY">{t12(language, 'Front plane (XY)', 'Ön düzlem (XY)')}</option>
              <option value="XZ">{t12(language, 'Top plane (XZ)', 'Üst düzlem (XZ)')}</option>
              <option value="YZ">{t12(language, 'Right plane (YZ)', 'Sağ düzlem (YZ)')}</option>
              {refPlanes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button type="button" className={`mb-2 w-full ${chip(f.reverse)}`} onClick={() => st.patchFeatureDraft({ reverse: !f.reverse })}>{t12(language, 'Reverse pull direction', 'Çekme yönünü ters çevir')}</button>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Faces to draft — click faces on the model', 'Draft yüzleri — modelde yüzlere tıkla')}</label>
            <div className="mb-2 flex flex-wrap gap-1">
              {f.faces.map((p, i) => (
                <button key={i} type="button" className={chip(true)} title={`n = (${p.n.map((x) => x.toFixed(2)).join(', ')}), d = ${p.d.toFixed(2)} mm`}
                  onClick={() => st.patchFeatureDraft({ faces: f.faces.filter((_, j) => j !== i) })}>
                  {t12(language, 'Face', 'Yüz')} {i + 1} ×
                </button>
              ))}
              {!f.faces.length && <span className="text-[11px] text-[var(--muted)]">{t12(language, 'No face picked yet', 'Henüz yüz seçilmedi')}</span>}
            </div>
            <div className="text-[11px] text-[var(--muted)]">{t12(language, 'Faces turn about their hinge on the neutral plane; the part narrows along the pull direction.', 'Yüzler nötr düzlemdeki menteşe çizgisi etrafında döner; parça çekme yönünde incelir.')}</div>
          </>
        );
      } else if (f.type === 'rib') {
        const openSketches = sketches.filter((x) => { const c = curveChain(x.sketch); return !!c && !c.closed; });
        body = (
          <>
            {sketchSelect(t12(language, 'Open sketch (line / arc chain)', 'Açık eskiz (çizgi / yay zinciri)'), f.sketchId, openSketches, (id) => st.patchFeatureDraft({ sketchId: id }))}
            <div className="mb-2">{field(t12(language, 'Thickness (mm, symmetric to the sketch plane)', 'Kalınlık (mm, eskiz düzlemine simetrik)'), f.thickness, (v) => st.patchFeatureDraft({ thickness: v }), false, true)}</div>
            <button type="button" className={`mb-2 w-full ${chip(f.flip)}`} onClick={() => st.patchFeatureDraft({ flip: !f.flip })}>{t12(language, 'Flip fill side', 'Dolgu yönünü çevir')}</button>
            <div className="text-[11px] text-[var(--muted)]">{t12(language, 'The rib fills from the line to the body in the sketch plane and joins it.', 'Rib, çizgiden gövdeye kadar eskiz düzleminde doldurulur ve gövdeyle birleşir.')}</div>
          </>
        );
      } else if (f.type === 'combine' || f.type === 'split' || f.type === 'moveBody' || f.type === 'scaleBody') {
        const bodyRow = (b: { id: string; name: string; geometry: THREE.BufferGeometry }, on: boolean, toggle: () => void, disabled = false) => (
          <button key={b.id} type="button" disabled={disabled} onClick={toggle} className={`flex w-full items-center justify-between disabled:opacity-40 ${chip(on)}`}>
            <span>{b.name}</span><span className="font-mono text-[10px] text-[var(--muted)]">{(volumeOf(b.geometry) / 1000).toFixed(2)} cm³</span>
          </button>
        );
        const ids = 'bodyIds' in f ? f.bodyIds : [];
        const toggleId = (id: string) => st.patchFeatureDraft({ bodyIds: ids.includes(id) ? ids.filter((x) => x !== id) : [...ids, id] });
        const pickList = (label: string) => (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{label}</label>
            <div className="mb-2 space-y-1">{bodiesBefore.map((b) => bodyRow(b, ids.includes(b.id), () => toggleId(b.id)))}</div>
          </>
        );
        const before = featureDraft.editingId ? doc.features.slice(0, doc.features.findIndex((x) => x.id === featureDraft.editingId)) : doc.features;
        if (f.type === 'combine') {
          body = (
            <>
              <div className="mb-2 grid grid-cols-3 gap-1">
                {(['add', 'subtract', 'intersect'] as const).map((op) => (
                  <button key={op} type="button" className={chip(f.op === op)} onClick={() => st.patchFeatureDraft({ op })}>
                    {op === 'add' ? t12(language, 'Add', 'Ekle') : op === 'subtract' ? t12(language, 'Subtract', 'Çıkar') : t12(language, 'Common', 'Ortak')}
                  </button>
                ))}
              </div>
              <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Main body', 'Ana gövde')}</label>
              <select value={f.mainBodyId} className={sel} onChange={(e) => st.patchFeatureDraft({ mainBodyId: e.target.value, toolBodyIds: f.toolBodyIds.filter((x) => x !== e.target.value) })}>
                {bodiesBefore.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <label className="mb-1 block text-[11px] text-[var(--muted)]">{f.op === 'subtract' ? t12(language, 'Bodies to subtract', 'Çıkarılacak gövdeler') : t12(language, 'Tool bodies', 'Araç gövdeler')}</label>
              <div className="mb-2 space-y-1">
                {bodiesBefore.map((b) => bodyRow(b, f.toolBodyIds.includes(b.id), () => st.patchFeatureDraft({ toolBodyIds: f.toolBodyIds.includes(b.id) ? f.toolBodyIds.filter((x) => x !== b.id) : [...f.toolBodyIds, b.id] }), b.id === f.mainBodyId))}
              </div>
              <div className="text-[11px] text-[var(--muted)]">{t12(language, 'Tool bodies are consumed by the operation.', 'Araç gövdeler işlemden sonra ana gövdeye katılır / silinir.')}</div>
            </>
          );
        } else if (f.type === 'split') {
          const refPlanes = before.filter((x) => x.type === 'refPlane');
          body = (
            <>
              <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Split plane', 'Bölme düzlemi')}</label>
              <select value={f.plane} className={sel} onChange={(e) => st.patchFeatureDraft({ plane: e.target.value })}>
                <option value="XY">{t12(language, 'Front plane (XY)', 'Ön düzlem (XY)')}</option>
                <option value="XZ">{t12(language, 'Top plane (XZ)', 'Üst düzlem (XZ)')}</option>
                <option value="YZ">{t12(language, 'Right plane (YZ)', 'Sağ düzlem (YZ)')}</option>
                {refPlanes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="mb-2 grid grid-cols-3 gap-1">
                {(['both', 'front', 'back'] as const).map((k) => (
                  <button key={k} type="button" className={chip(f.keep === k)} onClick={() => st.patchFeatureDraft({ keep: k })}>
                    {k === 'both' ? t12(language, 'Both', 'İkisi de') : k === 'front' ? t12(language, 'Normal side', 'Normal tarafı') : t12(language, 'Back side', 'Arka taraf')}
                  </button>
                ))}
              </div>
              {pickList(t12(language, 'Bodies to split (none = every body it cuts)', 'Bölünecek gövdeler (boş = kestiği hepsi)'))}
            </>
          );
        } else if (f.type === 'moveBody') {
          const refAxes = before.filter((x) => x.type === 'refAxis');
          const xyz3 = (label: string, v: [number, number, number], on: (n: [number, number, number]) => void) => (
            <>
              <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{label}</label>
              <div className="mb-2 grid grid-cols-3 gap-1">
                {(['X', 'Y', 'Z'] as const).map((k, i) => (
                  <div key={k} className="flex items-center gap-1"><span className="font-mono text-[10px] text-[var(--muted)]">{k}</span>
                    <NumberField value={v[i]} allowNegative onChange={(n) => { const x = [...v] as [number, number, number]; x[i] = n; on(x); }} /></div>
                ))}
              </div>
            </>
          );
          body = (
            <>
              {pickList(t12(language, 'Bodies (none = all)', 'Gövdeler (boş = hepsi)'))}
              {xyz3(t12(language, 'Translate (mm)', 'Öteleme (mm)'), f.translate, (translate) => st.patchFeatureDraft({ translate }))}
              <div className="mb-2 grid grid-cols-2 gap-1.5">
                <div>
                  <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{t12(language, 'Rotation axis', 'Döndürme ekseni')}</label>
                  <select value={f.axis} className={sel} onChange={(e) => st.patchFeatureDraft({ axis: e.target.value })}>
                    <option value="X">X</option><option value="Y">Y</option><option value="Z">Z</option>
                    {refAxes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
                {field(t12(language, 'Angle (°)', 'Açı (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: v }), true)}
              </div>
              <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                <input type="checkbox" checked={f.copy} onChange={(e) => st.patchFeatureDraft({ copy: e.target.checked })} />
                {t12(language, 'Copy (the original stays)', 'Kopyala (aslı yerinde kalır)')}
              </label>
            </>
          );
        } else {
          body = (
            <>
              {pickList(t12(language, 'Bodies (none = all)', 'Gövdeler (boş = hepsi)'))}
              <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                <input type="checkbox" checked={!!f.perAxis} onChange={(e) => st.patchFeatureDraft({ perAxis: e.target.checked ? [f.factor, f.factor, f.factor] : null })} />
                {t12(language, 'Different factor per axis', 'Eksen başına farklı katsayı')}
              </label>
              {f.perAxis ? (
                <div className="mb-2 grid grid-cols-3 gap-1">
                  {(['X', 'Y', 'Z'] as const).map((k, i) => (
                    <div key={k} className="flex items-center gap-1"><span className="font-mono text-[10px] text-[var(--muted)]">{k}</span>
                      <NumberField value={f.perAxis![i]} onChange={(n) => { const x = [...f.perAxis!] as [number, number, number]; x[i] = n; st.patchFeatureDraft({ perAxis: x }); }} /></div>
                  ))}
                </div>
              ) : <div className="mb-2">{field(t12(language, 'Scale factor', 'Ölçek katsayısı'), f.factor, (v) => st.patchFeatureDraft({ factor: v }), false, true)}</div>}
              <div className="mb-2 grid grid-cols-2 gap-1">
                {(['centroid', 'origin'] as const).map((k) => (
                  <button key={k} type="button" className={chip(f.about === k)} onClick={() => st.patchFeatureDraft({ about: k })}>
                    {k === 'centroid' ? t12(language, 'About body centre', 'Gövde merkezine göre') : t12(language, 'About origin', 'Orijine göre')}
                  </button>
                ))}
              </div>
            </>
          );
        }
      } else if (f.type === 'refPlane' || f.type === 'refAxis' || f.type === 'refPoint') {
        const before = featureDraft.editingId ? doc.features.slice(0, doc.features.findIndex((x) => x.id === featureDraft.editingId)) : doc.features;
        const refPlanes = before.filter((x) => x.type === 'refPlane');
        const refAxes = before.filter((x) => x.type === 'refAxis');
        const refPoints = before.filter((x) => x.type === 'refPoint');
        const planeOptions = (
          <>
            <option value="XY">{t12(language, 'Front plane (XY)', 'Ön düzlem (XY)')}</option>
            <option value="XZ">{t12(language, 'Top plane (XZ)', 'Üst düzlem (XZ)')}</option>
            <option value="YZ">{t12(language, 'Right plane (YZ)', 'Sağ düzlem (YZ)')}</option>
            {refPlanes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
          </>
        );
        const xyz = (label: string, v: [number, number, number], onChange: (n: [number, number, number]) => void) => (
          <>
            <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{label}</label>
            <div className="mb-2 grid grid-cols-3 gap-1">
              {(['X', 'Y', 'Z'] as const).map((k, i) => (
                <div key={k} className="flex items-center gap-1">
                  <span className="font-mono text-[10px] text-[var(--muted)]">{k}</span>
                  <NumberField value={v[i]} allowNegative onChange={(n) => { const next = [...v] as [number, number, number]; next[i] = n; onChange(next); }} />
                </div>
              ))}
            </div>
          </>
        );
        // ── reference slots (SolidWorks-style): pick on the model or add from the tree ──
        const usesRefs = f.mode === 'refs';
        const max = f.type === 'refPlane' ? 3 : 2;
        const ents: RefEntity[] = f.type === 'refPlane' ? (f.refs || []).map((r) => r.ent) : f.refs || [];
        const setEnts = (list: RefEntity[], cons?: PlaneConstraint[]) => {
          if (f.type === 'refPlane') st.patchFeatureDraft({ refs: list.map((ent, i) => ({ ent, c: cons?.[i] ?? (f.refs || [])[i]?.c ?? PLANE_CONSTRAINTS[ent.kind][0] })) });
          else st.patchFeatureDraft({ refs: list });
        };
        const sources: { src: string; label: string }[] = [
          { src: 'XY', label: t12(language, 'Front plane (XY)', 'Ön düzlem (XY)') },
          { src: 'XZ', label: t12(language, 'Top plane (XZ)', 'Üst düzlem (XZ)') },
          { src: 'YZ', label: t12(language, 'Right plane (YZ)', 'Sağ düzlem (YZ)') },
          { src: 'axis:X', label: t12(language, 'X axis', 'X ekseni') }, { src: 'axis:Y', label: t12(language, 'Y axis', 'Y ekseni') }, { src: 'axis:Z', label: t12(language, 'Z axis', 'Z ekseni') },
          { src: 'origin', label: t12(language, 'Origin', 'Orijin') },
          ...[...refPlanes, ...refAxes, ...refPoints].map((x) => ({ src: x.id, label: x.name })),
          ...sketches.filter((sk) => before.includes(sk)).flatMap((sk) => sk.sketch.entities
            .filter((en) => en.type === 'line' || en.type === 'circle' || en.type === 'arc' || en.type === 'point')
            .map((en, i) => ({ src: `sk:${sk.id}:${en.id}`, label: `${sk.name} · ${en.type === 'line' ? t12(language, 'line', 'çizgi') : en.type === 'point' ? t12(language, 'point', 'nokta') : t12(language, 'circle/arc', 'daire/yay')} ${i + 1}` }))),
        ];
        const errNow = preview?.regen.errors[f.id];
        const status = !usesRefs ? null : errNow === 'ref-under' || !ents.length ? 'under' : errNow === 'ref-over' ? 'over' : errNow ? 'bad' : 'full';
        const consName: Record<PlaneConstraint, string> = {
          coincident: t12(language, 'Coincident / through', 'Çakışık / içinden'), parallel: t12(language, 'Parallel', 'Paralel'), offset: t12(language, 'Offset', 'Ötele'),
          perpendicular: t12(language, 'Perpendicular', 'Dik'), angle: t12(language, 'At angle', 'Açılı'), mid: t12(language, 'Mid-plane', 'Arasında (orta)'), tangent: t12(language, 'Tangent', 'Teğet'),
        };
        const slots = usesRefs && (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12f(language, 'References (up to {max}) — pick vertices / edges / faces on the model', 'Referanslar (en çok {max}) — modelde köşe / kenar / yüz seçin', { max })}</label>
            <div className="mb-2 space-y-1">
              {Array.from({ length: max }, (_, i) => {
                const e = ents[i];
                if (!e) return (
                  <div key={i} className="rounded-[var(--radius-s)] border border-dashed border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)]">
                    {i + 1}. {i === ents.length ? t12(language, 'Pick on the model or add below', 'Modelde seçin veya aşağıdan ekleyin') : '—'}
                  </div>
                );
                return (
                  <div key={i} className="flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--cyan)]/10 px-1.5 py-1 text-[11px]">
                    <span className="min-w-0 flex-1 truncate text-[var(--ink)]" title={e.src || ''}>{i + 1}. {refLabel(e, language)}</span>
                    {f.type === 'refPlane' && (
                      <select value={(f.refs || [])[i]?.c} onChange={(ev) => setEnts(ents, ents.map((_, j) => (j === i ? (ev.target.value as PlaneConstraint) : (f.refs || [])[j].c)))}
                        className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-0.5 text-[11px]">
                        {PLANE_CONSTRAINTS[e.kind].map((c) => <option key={c} value={c}>{consName[c]}</option>)}
                      </select>
                    )}
                    <button type="button" title={t12(language, 'Remove', 'Kaldır')} className="px-1 text-[var(--bad)]" onClick={() => setEnts(ents.filter((_, j) => j !== i), f.type === 'refPlane' ? (f.refs || []).filter((_, j) => j !== i).map((r) => r.c) : undefined)}>×</button>
                  </div>
                );
              })}
            </div>
            {ents.length < max && (
              <select value="" className={sel} onChange={(ev) => {
                const src = sources.find((x) => x.src === ev.target.value);
                if (!src) return;
                const ent = entityFromSource(doc, (preview?.regen ?? regen).refs, src.src, src.label);
                if (ent) setEnts([...ents, ent]);
              }}>
                <option value="">{t12(language, '+ Add from the tree (plane, axis, point, sketch entity)…', '+ Ağaçtan ekle (düzlem, eksen, nokta, eskiz öğesi)…')}</option>
                {sources.map((x) => <option key={x.src} value={x.src}>{x.label}</option>)}
              </select>
            )}
            {status && (
              <div className={`mb-2 rounded-[var(--radius-s)] border px-2 py-1 text-[11px] ${status === 'full' ? 'border-[var(--ok)] text-[var(--ok)]' : status === 'under' ? 'border-[var(--warn)] text-[var(--warn)]' : 'border-[var(--bad)] text-[var(--bad)]'}`}>
                {status === 'full' ? t12(language, '✓ Fully defined', '✓ Tam tanımlı') : status === 'under' ? t12(language, '… Not defined — add a reference', '… Tanımlı değil — referans ekleyin') : status === 'over' ? t12(language, '✕ Over-defined / conflicting', '✕ Aşırı tanımlı / çelişkili') : t12(language, '✕ Reference lost', '✕ Referans bulunamadı')}
              </div>
            )}
          </>
        );
        const modeChips = (modes: [string, string][]) => (
          <div className={`mb-2 grid gap-1`} style={{ gridTemplateColumns: `repeat(${modes.length}, minmax(0, 1fr))` }}>
            {modes.map(([m, label]) => (
              <button key={m} type="button" className={chip(f.mode === m || (!f.mode && m === 'xyz'))} onClick={() => st.patchFeatureDraft({ mode: m } as never)}>{label}</button>
            ))}
          </div>
        );
        if (f.type === 'refPlane') {
          const cons = (f.refs || []).map((r) => r.c);
          body = (
            <>
              {modeChips([['refs', t12(language, 'From references', 'Referanslardan')], ['offset', t12(language, 'Offset', 'Ötele')], ['angle', t12(language, 'At angle', 'Açılı')]])}
              {usesRefs ? (
                <>
                  {slots}
                  {cons.includes('offset') && <div className="mb-2">{field(t12(language, 'Offset (mm)', 'Öteleme (mm)'), f.offset, (v) => st.patchFeatureDraft({ offset: v }), true)}</div>}
                  {cons.includes('angle') && <div className="mb-2">{field(t12(language, 'Angle (°)', 'Açı (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: v }), true)}</div>}
                  <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                    <input type="checkbox" checked={!!f.flip} onChange={(e) => st.patchFeatureDraft({ flip: e.target.checked })} />
                    {t12(language, 'Flip (other side / other tangent / angle sense)', 'Ters çevir (öteki taraf / öteki teğet / açı yönü)')}
                  </label>
                  <div className="text-[11px] text-[var(--muted)]">{t12(language, 'Examples: face + Offset · face Parallel + vertex · two faces Mid-plane · 3 vertices · edge + vertex · edge Perpendicular + vertex (sweep profile) · cylinder Tangent + vertex · plane At angle + edge.', 'Örnekler: yüz + Ötele · yüz + Paralel + köşe · iki yüz Arasında · 3 köşe · kenar + köşe · kenar Dik + köşe (sweep profili) · silindir Teğet + köşe · düzlem Açılı + kenar.')}</div>
                </>
              ) : (
                <>
                  <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Base — pick from the list or click a planar face on the model', 'Taban — listeden seç veya modelde düz bir yüze tıkla')}</label>
                  <select value={f.base} onChange={(e) => st.patchFeatureDraft({ base: e.target.value })} className={sel}>
                    {planeOptions}
                    {f.baseFrame && <option value="face">{t12(language, 'Picked face', 'Seçili yüz')}</option>}
                  </select>
                  {f.mode === 'angle' && (
                    <>
                      <div className="mb-2">{field(t12(language, 'Angle (°)', 'Açı (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: v }), true)}</div>
                      <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Rotation axis', 'Dönme ekseni')}</label>
                      <select value={f.axis} onChange={(e) => st.patchFeatureDraft({ axis: e.target.value })} className={sel}>
                        <option value="x">{t12(language, 'Base X axis', 'Tabanın X ekseni')}</option>
                        <option value="y">{t12(language, 'Base Y axis', 'Tabanın Y ekseni')}</option>
                        {refAxes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </>
                  )}
                  <div className="mb-2">{field(t12(language, 'Offset (mm, along the normal)', 'Öteleme (mm, normal yönünde)'), f.offset, (v) => st.patchFeatureDraft({ offset: v }), true, f.mode === 'offset')}</div>
                </>
              )}
              <div className="mt-1 text-[11px] text-[var(--muted)]">{t12(language, 'Sketch on it from the tree or “New sketch”; the sketch moves when the plane changes.', 'Ağaçta düzlemin kalem simgesi veya “Yeni eskiz” ile üzerinde eskiz çizin; düzlem değişince eskiz de taşınır.')}</div>
            </>
          );
        } else if (f.type === 'refAxis') {
          body = (
            <>
              {modeChips([['refs', t12(language, 'References', 'Referanslar')], ['origin', t12(language, 'Origin', 'Orijin')], ['planes', t12(language, '2 planes', '2 düzlem')], ['points', t12(language, '2 points', '2 nokta')]])}
              {usesRefs && (
                <>
                  {slots}
                  <div className="text-[11px] text-[var(--muted)]">{t12(language, 'Edge / line · cylindrical face (its axis) · circular edge · two planes (intersection) · two vertices · vertex + plane (normal).', 'Kenar / çizgi · silindirik yüz (ekseni) · daire kenarı · iki düzlem (kesişim) · iki köşe · köşe + düzlem (normal).')}</div>
                </>
              )}
              {f.mode === 'origin' && (
                <div className="mb-2 grid grid-cols-3 gap-1">
                  {(['X', 'Y', 'Z'] as const).map((a) => <button key={a} type="button" className={chip(f.originAxis === a)} onClick={() => st.patchFeatureDraft({ originAxis: a })}>{a}</button>)}
                </div>
              )}
              {f.mode === 'planes' && (
                <>
                  <select value={f.planeA} onChange={(e) => st.patchFeatureDraft({ planeA: e.target.value })} className={sel}>{planeOptions}</select>
                  <select value={f.planeB} onChange={(e) => st.patchFeatureDraft({ planeB: e.target.value })} className={sel}>{planeOptions}</select>
                </>
              )}
              {f.mode === 'points' && (
                <>
                  {xyz(t12(language, 'Point 1 (mm)', '1. nokta (mm)'), f.p1, (p1) => st.patchFeatureDraft({ p1 }))}
                  {xyz(t12(language, 'Point 2 (mm)', '2. nokta (mm)'), f.p2, (p2) => st.patchFeatureDraft({ p2 }))}
                </>
              )}
            </>
          );
        } else {
          const along = ents.length === 1 && (ents[0].kind === 'line' || ents[0].kind === 'curve');
          body = (
            <>
              {modeChips([['refs', t12(language, 'References', 'Referanslar')], ['xyz', t12(language, 'Coordinates', 'Koordinat')]])}
              {usesRefs ? (
                <>
                  {slots}
                  {along && (
                    <>
                      <div className="mb-2 grid grid-cols-2 gap-1">
                        <button type="button" className={chip(!f.alongMm)} onClick={() => st.patchFeatureDraft({ alongMm: false, along: 0.5 })}>{t12(language, 'Ratio (0…1)', 'Oran (0…1)')}</button>
                        <button type="button" className={chip(!!f.alongMm)} onClick={() => st.patchFeatureDraft({ alongMm: true })}>{t12(language, 'Distance (mm)', 'Mesafe (mm)')}</button>
                      </div>
                      <div className="mb-2">{field(f.alongMm ? t12(language, 'Distance from start (mm)', 'Baştan mesafe (mm)') : t12(language, 'Ratio along the edge (0.5 = midpoint)', 'Kenar boyunca oran (0,5 = orta nokta)'), f.along ?? 0.5, (v) => st.patchFeatureDraft({ along: v }))}</div>
                    </>
                  )}
                  <div className="text-[11px] text-[var(--muted)]">{t12(language, 'Vertex · circle centre · face centre · along an edge (ratio / mm, midpoint) · edge × plane · vertex projected on a plane / edge.', 'Köşe · daire merkezi · yüz merkezi · kenar üzerinde (oran / mm, orta nokta) · kenar × düzlem · köşenin düzleme / kenara izdüşümü.')}</div>
                </>
              ) : xyz(t12(language, 'Position (mm)', 'Konum (mm)'), f.p, (p) => st.patchFeatureDraft({ p }))}
            </>
          );
        }
      } else if (f.type === 'shell') {
        const faces: ShellFace[] = ['+Y', '-Y', '+X', '-X', '+Z', '-Z'];
        body = (
          <>
            <div className="mb-2">{field(t12(language, 'Wall thickness (mm)', 'Et kalınlığı (mm)'), f.thickness, (v) => st.patchFeatureDraft({ thickness: v }), false, true)}</div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Faces to remove — click faces on the model', 'Kaldırılacak yüzler — modelde yüzlere tıkla')}</label>
            <div className="mb-2 flex flex-wrap gap-1">
              {(f.openPicks || []).map((p, i) => (
                <button key={i} type="button" className={chip(true)} title={`n = (${p.n.map((x) => x.toFixed(2)).join(', ')}), d = ${p.d.toFixed(2)} mm`}
                  onClick={() => st.patchFeatureDraft({ openPicks: (f.openPicks || []).filter((_, j) => j !== i) })}>
                  {t12(language, 'Face', 'Yüz')} {i + 1} ×
                </button>
              ))}
              {!(f.openPicks || []).length && <span className="text-[11px] text-[var(--muted)]">{t12(language, 'No face picked yet', 'Henüz yüz seçilmedi')}</span>}
            </div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Quick pick by direction (every face facing it)', 'Yöne göre hızlı seçim (o yöne bakan tüm yüzler)')}</label>
            <div className="mb-1 grid grid-cols-3 gap-1">
              {faces.map((k) => (
                <button key={k} type="button" className={chip(f.openFaces.includes(k))}
                  onClick={() => st.patchFeatureDraft({ openFaces: f.openFaces.includes(k) ? f.openFaces.filter((x) => x !== k) : [...f.openFaces, k] })}>
                  {k} {k[1] === 'Y' ? (k[0] === '+' ? t12(language, 'top', 'üst') : t12(language, 'bottom', 'alt')) : k[1] === 'Z' ? (k[0] === '+' ? t12(language, 'front', 'ön') : t12(language, 'back', 'arka')) : (k[0] === '+' ? t12(language, 'right', 'sağ') : t12(language, 'left', 'sol'))}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-[var(--muted)]">{t12(language, 'With no face picked the body becomes a closed hollow.', 'Yüz seçilmezse kapalı, içi boş gövde oluşur.')}</div>
          </>
        );
      } else if (f.type === 'loft') {
        body = (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Profiles (in history order)', 'Profiller (geçmiş sırasıyla)')}</label>
            <div className="mb-2 space-y-1">
              {profileSketches.map((s) => {
                const on = f.sketchIds.includes(s.id);
                return (
                  <button key={s.id} type="button" className={`w-full text-left ${chip(on)}`}
                    onClick={() => {
                      const next = on ? f.sketchIds.filter((x) => x !== s.id) : [...f.sketchIds, s.id];
                      const order = sketches.map((x) => x.id);
                      st.patchFeatureDraft({ sketchIds: next.sort((a, b) => order.indexOf(a) - order.indexOf(b)) });
                    }}>
                    {on ? `${f.sketchIds.indexOf(s.id) + 1}. ` : ''}{s.name} · {s.planeLabel}
                  </button>
                );
              })}
            </div>
            {opRow}
            <div className="text-[11px] text-[var(--muted)]">{t12(language, 'The largest closed profile of each sketch is used; keep profiles on offset planes.', 'Her eskizin en büyük kapalı profili kullanılır; profiller paralel düzlemlerde olmalı.')}</div>
          </>
        );
      } else if (f.type === 'coil') {
        const prof: HelixProfile = f.mode === 'helix' ? f.profile ?? 'circle' : 'circle';
        const isForm = prof !== 'circle' && prof !== 'sketch';
        const preset = f.pipeStd && f.pipeSize ? pipeThreadPreset(f.pipeStd, f.pipeSize, !!f.internal) : null;
        const thInfo = preview?.regen.threads?.[f.id];
        const dms = (deg: number) => { const d = Math.floor(Math.abs(deg)); const m = Math.floor((Math.abs(deg) - d) * 60); const sec = Math.round(((Math.abs(deg) - d) * 60 - m) * 60); return `${deg < 0 ? '−' : ''}${d}°${m}′${sec}″`; };
        const spring = f.mode === 'helix' && prof === 'circle' ? springRateEN13906(f.wireDiameter, 2 * f.radius, f.turns) : null;
        const wireLen = f.mode === 'helix' ? f.turns * Math.hypot(Math.PI * 2 * f.radius, f.pitch) : 0;
        body = (
          <>
            <div className="mb-2 flex gap-1">
              {(['helix', 'spiral'] as const).map((m) => (
                <button key={m} type="button" className={`flex-1 ${chip(f.mode === m)}`} onClick={() => st.patchFeatureDraft({ mode: m })}>
                  {m === 'helix' ? t12(language, 'Helix', 'Helis') : 'Spiral'}
                </button>
              ))}
            </div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Base plane', 'Taban düzlemi')}</label>
            <select value={f.planeLabel || 'XZ'} onChange={(e) => { const k = e.target.value as 'XY' | 'XZ' | 'YZ'; st.patchFeatureDraft({ plane: PLANES[k], planeLabel: k }); }}
              className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
              <option value="XZ">{t12(language, 'Top plane (XZ) · axis Y', 'Üst düzlem (XZ) · eksen Y')}</option>
              <option value="XY">{t12(language, 'Front plane (XY) · axis Z', 'Ön düzlem (XY) · eksen Z')}</option>
              <option value="YZ">{t12(language, 'Right plane (YZ) · axis X', 'Sağ düzlem (YZ) · eksen X')}</option>
            </select>
            {f.mode === 'helix' && (
              <>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Section', 'Kesit')}</label>
                <select value={prof} className={sel}
                  onChange={(e) => {
                    const v = e.target.value as HelixProfile;
                    st.patchFeatureDraft({ profile: v, ...(v === 'npt' || v === 'bspt' ? {} : { pipeStd: undefined, pipeSize: undefined }), ...(v !== 'circle' && v !== 'sketch' && f.operation !== 'cut' && regen.bodies.length ? { operation: 'cut' as Operation } : {}) });
                  }}>
                  <option value="circle">{t12(language, 'Circle (wire / spring)', 'Daire (tel / yay)')}</option>
                  {(Object.keys(THREAD_FORMS) as (keyof typeof THREAD_FORMS)[]).map((k) => <option key={k} value={k}>{THREAD_FORMS[k].label} · {THREAD_FORMS[k].std}</option>)}
                  <option value="sketch">{t12(language, 'Sketch profile (custom)', 'Eskiz profili (özel)')}</option>
                </select>
                {prof === 'sketch' && (
                  <>
                    {sketchSelect(t12(language, 'Profile sketch (closed)', 'Profil eskizi (kapalı)'), f.profileSketchId || '', profileSketches, (id) => st.patchFeatureDraft({ profileSketchId: id }))}
                    <div className="mb-2 text-[11px] text-[var(--muted)]">{t12(language, 'In the sketch X = radius from the axis, Y = along it. The profile stays in the axial plane while it follows the helix.', 'Eskizde X = eksenden yarıçap, Y = eksen boyunca. Profil eksen düzleminde kalarak helis boyunca süpürülür.')}</div>
                  </>
                )}
                {isForm && (
                  <>
                    <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                      <input type="checkbox" checked={!!f.internal} onChange={(e) => st.patchFeatureDraft({ internal: e.target.checked })} />
                      {t12(language, 'Internal thread (in a bore)', 'İç diş (delik içinde)')}
                    </label>
                    {(prof === 'npt' || prof === 'bspt') && (
                      <>
                        <label className="mb-1 block text-[11px] text-[var(--muted)]">{prof === 'npt' ? t12(language, 'NPT size (ASME B1.20.1)', 'NPT boyutu (ASME B1.20.1)') : t12(language, 'BSPT size (ISO 7-1)', 'BSPT boyutu (ISO 7-1)')}</label>
                        <select value={f.pipeStd === prof ? f.pipeSize || '' : ''} className={sel}
                          onChange={(e) => st.patchFeatureDraft(e.target.value ? { pipeStd: prof, pipeSize: e.target.value, operation: 'cut' } : { pipeStd: undefined, pipeSize: undefined, ...(preset ? { radius: +preset.radius.toFixed(4), pitch: +preset.pitch.toFixed(4), turns: +preset.turns.toFixed(3), taperDeg: +preset.taperDeg.toFixed(5) } : {}) })}>
                          <option value="">{t12(language, 'Manual (pitch / taper)', 'Elle (hatve / konik açı)')}</option>
                          {pipeThreadSizes(prof).map((z) => <option key={z.size} value={z.size}>{z.size}″ · {z.tpi} TPI · {z.ref}</option>)}
                        </select>
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {preset && <div className="mb-2 text-[11px] text-[var(--muted)]">{t12(language, 'Sizes come from the standard table; pick “Manual” to edit them.', 'Ölçüler standart tablodan gelir; elle değiştirmek için “Elle” seçin.')}</div>}
            <div className={`mb-2 grid grid-cols-2 gap-1.5 ${preset ? 'pointer-events-none opacity-50' : ''}`}>
              {field(f.mode === 'helix' ? (isForm ? (f.internal ? t12(language, 'Start minor radius (mm)', 'Başlangıç diş dibi yarıçapı (mm)') : t12(language, 'Start major radius (mm)', 'Başlangıç diş üstü yarıçapı (mm)')) : t12(language, 'Mean radius (mm)', 'Ortalama yarıçap (mm)')) : t12(language, 'Start radius (mm)', 'Başlangıç yarıçapı (mm)'), preset ? +preset.radius.toFixed(4) : f.radius, (v) => st.patchFeatureDraft({ radius: v }), false, true)}
              {field(f.mode === 'helix' ? t12(language, 'Pitch (mm)', 'Hatve (mm)') : t12(language, 'Growth per turn (mm)', 'Tur başı açılma (mm)'), preset ? +preset.pitch.toFixed(4) : f.pitch, (v) => st.patchFeatureDraft({ pitch: v }))}
              {field(t12(language, 'Turns', 'Tur sayısı'), preset ? +preset.turns.toFixed(3) : f.turns, (v) => st.patchFeatureDraft({ turns: v }))}
              {prof === 'circle' && field(t12(language, 'Wire / section Ø (mm)', 'Tel / kesit Ø (mm)'), f.wireDiameter, (v) => st.patchFeatureDraft({ wireDiameter: v }))}
              {f.mode === 'helix' && field(t12(language, 'Taper half-angle (°, − narrows)', 'Konik yarım açı (°, − daralır)'), preset ? +preset.taperDeg.toFixed(5) : f.taperDeg, (v) => st.patchFeatureDraft({ taperDeg: v }), true)}
              {field(t12(language, 'Centre X (mm)', 'Merkez X (mm)'), f.center.x, (v) => st.patchFeatureDraft({ center: { ...f.center, x: v } }), true)}
              {field(t12(language, 'Centre Y (mm)', 'Merkez Y (mm)'), f.center.y, (v) => st.patchFeatureDraft({ center: { ...f.center, y: v } }), true)}
            </div>
            <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
              <input type="checkbox" checked={f.leftHand} onChange={(e) => st.patchFeatureDraft({ leftHand: e.target.checked })} />
              {t12(language, 'Left-hand winding', 'Sol el sarım')}
            </label>
            {opRow}
            {thInfo && (
              <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">{thInfo.std} · {thInfo.form} · {thInfo.tier} Tier</div>
                <div>P = <span className="text-[var(--cyan)]">{thInfo.pitch.toFixed(4)} mm</span>{isForm ? ` (${(25.4 / thInfo.pitch).toFixed(2)} TPI)` : ''}</div>
                <div>{t12(language, 'Taper', 'Konik')} = {dms(thInfo.taperDeg)}{Math.abs(thInfo.taperDeg) > 0 ? ` (1:${(1 / (2 * Math.tan((Math.abs(thInfo.taperDeg) * Math.PI) / 180))).toFixed(1)} Ø)` : ''}</div>
                <div>{t12(language, 'Start Ø', 'Başlangıç Ø')} = {thInfo.startDiameter.toFixed(3)} mm · L = {thInfo.length.toFixed(2)} mm</div>
              </div>
            )}
            {spring && (
              <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">EN 13906-1 · {t12(language, 'compression spring', 'basma yayı')}</div>
                <div>R = G·d⁴/(8·D³·n) = <span className="text-[var(--cyan)]">{spring.rate.toFixed(2)} N/mm</span></div>
                <div className={spring.index < 4 || spring.index > 20 ? 'text-[var(--warn)]' : ''}>w = D/d = {spring.index.toFixed(1)} {spring.index < 4 || spring.index > 20 ? t12(language, '(recommended 4…20)', '(önerilen 4…20)') : ''}</div>
                <div>L₀ ≈ {(f.turns * f.pitch + f.wireDiameter).toFixed(1)} mm · {t12(language, 'wire length', 'tel boyu')} ≈ {wireLen.toFixed(0)} mm</div>
                <div className="mt-1 text-[10px] text-[var(--muted)]">G = 81 500 MPa (EN 10270-1), n = {t12(language, 'active turns', 'aktif tur')}</div>
              </div>
            )}
          </>
        );
      } else {
        body = (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Sketch (open line chain)', 'Eskiz (açık çizgi zinciri)')}</label>
            <select value={f.sketchId} onChange={(e) => st.patchFeatureDraft({ sketchId: e.target.value })} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
              {sketches.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.planeLabel}</option>)}
            </select>
            <div className="mb-2 grid grid-cols-2 gap-1.5">
              {field(t12(language, 'Thickness t (mm)', 'Sac kalınlığı t (mm)'), f.thickness, (v) => st.patchFeatureDraft({ thickness: v }), false, true)}
              {field(t12(language, 'Inner bend R (mm)', 'İç büküm R (mm)'), f.bendRadius, (v) => st.patchFeatureDraft({ bendRadius: v }))}
              {field(t12(language, 'Flange width (mm)', 'Flanş genişliği (mm)'), f.depth, (v) => st.patchFeatureDraft({ depth: v }))}
            </div>
            {(() => {
              const rule = kRuleOf(f);
              const matLabel = (m: SheetMaterialFamily) =>
                m === 'aluminum-soft' ? t12(language, 'Aluminium (soft, 5xxx)', 'Alüminyum (yumuşak, 5xxx)')
                  : m === 'aluminum-hard' ? t12(language, 'Aluminium (hard, 6061-T6)', 'Alüminyum (sert, 6061-T6)')
                    : m === 'steel' ? t12(language, 'Steel (S235, DC01)', 'Çelik (S235, DC01)')
                      : m === 'stainless' ? t12(language, 'Stainless', 'Paslanmaz')
                        : t12(language, 'Copper / brass', 'Bakır / pirinç');
              return (
                <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] p-2">
                  <div className="mb-1 text-[11px] font-medium text-[var(--ink)]">{t12(language, 'Bend allowance (K-factor)', 'Büküm payı (K faktörü)')}</div>
                  <div className="mb-1.5 grid grid-cols-3 gap-1">
                    {(['din6935', 'material', 'manual'] as KMethod[]).map((m) => (
                      <button key={m} type="button" className={chip(rule.method === m)}
                        onClick={() => st.patchFeatureDraft({ kMethod: m, ...(m === 'manual' && !(f.kFactor > 0) ? { kFactor: 0.4 } : {}), ...(m === 'material' && !f.material ? { material: 'aluminum-soft' as SheetMaterialFamily } : {}) })}>
                        {m === 'din6935' ? 'DIN 6935' : m === 'material' ? t12(language, 'Material', 'Malzeme') : t12(language, 'Manual', 'Elle')}
                      </button>
                    ))}
                  </div>
                  {rule.method === 'material' && (
                    <div className="mb-1.5 flex flex-wrap gap-1">
                      {SHEET_MATERIALS.map((m) => (
                        <button key={m} type="button" className={chip(rule.material === m)} onClick={() => st.patchFeatureDraft({ material: m })}>{matLabel(m)}</button>
                      ))}
                    </div>
                  )}
                  {rule.method === 'manual' && (
                    <div className="mb-1.5 grid grid-cols-2 gap-1.5">
                      {field(t12(language, 'K-factor (0…1)', 'K faktörü (0…1)'), f.kFactor, (v) => st.patchFeatureDraft({ kFactor: Math.max(0.01, Math.min(1, v)) }))}
                    </div>
                  )}
                  <div className="text-[10px] text-[var(--muted)]">
                    {rule.method === 'din6935'
                      ? t12(language, 'DIN 6935: k = 0.65 + 0.5·lg(R/t) below R/t = 5, K = k/2 (normative).', 'DIN 6935: R/t < 5 için k = 0.65 + 0.5·lg(R/t), K = k/2 (normatif).')
                      : rule.method === 'material'
                        ? t12(language, 'Handbook air-bending K by material and R/t band (empirical) — confirm with a test bend.', 'Malzeme ve R/t aralığına göre el kitabı serbest büküm K değeri (ampirik) — deneme bükümüyle doğrulayın.')
                        : t12(language, 'Your own K-factor, e.g. from a test bend on your press brake.', 'Kendi K faktörünüz, ör. abkantınızdaki deneme bükümünden.')}
                  </div>
                </div>
              );
            })()}
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Material side', 'Malzeme tarafı')}</label>
            <div className="mb-2 flex gap-1">
              {(['left', 'mid', 'right'] as const).map((sd) => (
                <button key={sd} type="button" className={`flex-1 ${chip(f.side === sd)}`} onClick={() => st.patchFeatureDraft({ side: sd })}>
                  {sd === 'left' ? t12(language, 'Left', 'Sol') : sd === 'mid' ? t12(language, 'Mid', 'Orta') : t12(language, 'Right', 'Sağ')}
                </button>
              ))}
            </div>
            <div className="mb-2 flex gap-1">
              {(['normal', 'reverse', 'symmetric'] as const).map((d) => (
                <button key={d} type="button" className={`flex-1 ${chip(f.direction === d)}`} onClick={() => st.patchFeatureDraft({ direction: d })}>
                  {d === 'normal' ? t12(language, 'Dir 1', 'Yön 1') : d === 'reverse' ? t12(language, 'Reverse', 'Ters') : t12(language, 'Mid-plane', 'Simetrik')}
                </button>
              ))}
            </div>
            <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
              <input type="checkbox" checked={f.flat} onChange={(e) => st.patchFeatureDraft({ flat: e.target.checked })} />
              {t12(language, 'Flatten (show flat pattern)', 'Düzle (açınımı göster)')}
            </label>
            {(() => {
              const skf = sketches.find((s) => s.id === f.sketchId);
              const lines = skf ? skf.sketch.entities.filter((en): en is Extract<typeof en, { type: 'line' }> => en.type === 'line' && !en.construction) : [];
              const ch = skf ? lineChain(lines, skf.sketch.points) : null;
              if (!ch || ch.closed) return null;
              const nSeg = ch.pts.length - 1;
              const edge: EdgeFlangeSpec = f.edge ?? { sides: 'none', length: 20, angle: 90, segments: [], flip: false, gap: f.thickness };
              const jogs: JogSpec[] = f.jogs ?? [];
              const setEdge = (p: Partial<EdgeFlangeSpec>) => st.patchFeatureDraft({ edge: { ...edge, ...p } });
              const hemRow = (key: 'hemStart' | 'hemEnd', label: string) => {
                const h = f[key];
                return (
                  <div className="mb-1.5">
                    <label className="mb-1 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                      <input type="checkbox" checked={!!h} onChange={(e) => st.patchFeatureDraft({ [key]: e.target.checked ? { length: Math.max(5, 4 * f.thickness), gap: f.thickness } : null })} />
                      {label}
                    </label>
                    {h && (
                      <div className="grid grid-cols-2 gap-1.5">
                        {field(t12(language, 'Return length (mm)', 'Dönüş boyu (mm)'), h.length, (v) => st.patchFeatureDraft({ [key]: { ...h, length: v } }))}
                        {field(t12(language, 'Gap (0.1 = closed)', 'Aralık (0.1 = kapalı)'), h.gap, (v) => st.patchFeatureDraft({ [key]: { ...h, gap: Math.max(0.1, v) } }))}
                      </div>
                    )}
                  </div>
                );
              };
              return (
                <>
                  <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] p-2">
                    <div className="mb-1 text-[11px] font-medium text-[var(--ink)]">{t12(language, 'Hem', 'Kıvırma (hem)')}</div>
                    {hemRow('hemStart', t12(language, 'At the start end', 'Başlangıç ucunda'))}
                    {hemRow('hemEnd', t12(language, 'At the finish end', 'Bitiş ucunda'))}
                  </div>
                  <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] p-2">
                    <div className="mb-1 text-[11px] font-medium text-[var(--ink)]">{t12(language, 'Edge flange (width edges)', 'Kenar flanşı (genişlik kenarları)')}</div>
                    <div className="mb-1.5 grid grid-cols-4 gap-1">
                      {(['none', 'front', 'back', 'both'] as const).map((sd) => (
                        <button key={sd} type="button" className={chip(edge.sides === sd)} onClick={() => setEdge({ sides: sd })}>
                          {sd === 'none' ? t12(language, 'None', 'Yok') : sd === 'front' ? t12(language, 'Front', 'Ön') : sd === 'back' ? t12(language, 'Back', 'Arka') : t12(language, 'Both', 'İkisi')}
                        </button>
                      ))}
                    </div>
                    {edge.sides !== 'none' && (
                      <>
                        <div className="mb-1.5 grid grid-cols-2 gap-1.5">
                          {field(t12(language, 'Length (mm)', 'Boy (mm)'), edge.length, (v) => setEdge({ length: v }))}
                          {field(t12(language, 'Angle (°)', 'Açı (°)'), edge.angle, (v) => setEdge({ angle: Math.max(1, Math.min(160, v)) }))}
                          {field(t12(language, 'Inner bend R (mm)', 'İç büküm R (mm)'), edge.radius ?? f.bendRadius, (v) => setEdge({ radius: Math.max(0, v) }))}
                          {field(t12(language, 'Relief gap (mm)', 'Boşaltma aralığı (mm)'), edge.gap, (v) => setEdge({ gap: Math.max(0, v) }))}
                        </div>
                        <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Edges (sketch segment order; none = all)', 'Kenarlar (eskiz çizgisi sırası; hiçbiri = tümü)')}</label>
                        <div className="mb-1.5 flex flex-wrap gap-1">
                          {Array.from({ length: nSeg }, (_, i) => (
                            <button key={i} type="button" className={chip(edge.segments.includes(i))}
                              onClick={() => setEdge({ segments: edge.segments.includes(i) ? edge.segments.filter((x) => x !== i) : [...edge.segments, i].sort((a, b) => a - b) })}>
                              {i + 1}
                            </button>
                          ))}
                        </div>
                        <label className="flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                          <input type="checkbox" checked={edge.flip} onChange={(e) => setEdge({ flip: e.target.checked })} />
                          {t12(language, 'Flip direction (bend outwards)', 'Yönü çevir (dışa bük)')}
                        </label>
                        <div className="mt-1 text-[10px] text-[var(--muted)]">{t12(language, 'Neighbouring flanges are mitered on the bisector; bends get a relief cut of the gap width.', 'Komşu flanşlar açıortaydan gönyelenir; bükümlerde boşluk genişliğinde kabartma boşluğu açılır.')}</div>
                      </>
                    )}
                  </div>
                  <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] p-2">
                    <div className="mb-1 flex items-center justify-between">
                      <span className="text-[11px] font-medium text-[var(--ink)]">{t12(language, 'Jog (Z-offset)', 'Kademe (jog, Z-ofset)')}</span>
                      <button type="button" className={chip(false)} onClick={() => {
                        const used = new Set(jogs.map((j) => j.segment));
                        const seg = [...Array(nSeg).keys()].find((i) => !used.has(i));
                        if (seg === undefined) return;
                        const segLen = Math.hypot(ch.pts[seg + 1].x - ch.pts[seg].x, ch.pts[seg + 1].y - ch.pts[seg].y);
                        const jog: JogSpec = { segment: seg, position: Math.round(segLen / 3), offset: Math.ceil(2 * (f.bendRadius + f.thickness) + f.thickness), angle: 90, flip: false };
                        st.patchFeatureDraft({ jogs: [...jogs, jog] });
                      }}>+ {t12(language, 'Add jog', 'Kademe ekle')}</button>
                    </div>
                    {jogs.map((j, idx) => {
                      const setJog = (p: Partial<JogSpec>) => st.patchFeatureDraft({ jogs: jogs.map((x, i) => (i === idx ? { ...x, ...p } : x)) });
                      return (
                        <div key={idx} className="mb-1.5 border-t border-[var(--line)] pt-1.5">
                          <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Sketch segment', 'Eskiz çizgisi')}</label>
                          <div className="mb-1.5 flex flex-wrap gap-1">
                            {Array.from({ length: nSeg }, (_, i) => (
                              <button key={i} type="button" className={chip(j.segment === i)} disabled={i !== j.segment && jogs.some((x) => x.segment === i)} onClick={() => setJog({ segment: i })}>{i + 1}</button>
                            ))}
                          </div>
                          <div className="mb-1.5 grid grid-cols-3 gap-1.5">
                            {field(t12(language, 'Position (mm)', 'Konum (mm)'), j.position, (v) => setJog({ position: Math.max(0, v) }))}
                            {field(t12(language, 'Offset (mm)', 'Ofset (mm)'), j.offset, (v) => setJog({ offset: Math.max(0, v) }))}
                            {field(t12(language, 'Angle (°)', 'Açı (°)'), j.angle, (v) => setJog({ angle: Math.max(5, Math.min(90, v)) }))}
                          </div>
                          <div className="flex items-center justify-between">
                            <label className="flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                              <input type="checkbox" checked={j.flip} onChange={(e) => setJog({ flip: e.target.checked })} />
                              {t12(language, 'Flip direction', 'Yönü çevir')}
                            </label>
                            <button type="button" className={chip(false)} onClick={() => st.patchFeatureDraft({ jogs: jogs.filter((_, i) => i !== idx) })}>{t12(language, 'Remove', 'Kaldır')}</button>
                          </div>
                        </div>
                      );
                    })}
                    {!jogs.length && <div className="text-[10px] text-[var(--muted)]">{t12(language, 'Steps a straight segment by an offset with two opposite bends; the overall length stays the same.', 'Düz bir çizgiyi iki zıt bükümle ofset kadar kaydırır; toplam boy değişmez.')}</div>}
                  </div>
                </>
              );
            })()}
            {opRow}
            {smInfo && smInfo.bendTable?.length > 0 && (() => {
              const kindLabel = (k: BendKind) => k === 'jog' ? t12(language, 'Jog', 'Kademe') : k === 'hem' ? t12(language, 'Hem', 'Kıvırma') : k === 'edge' ? t12(language, 'Edge flange', 'Kenar flanşı') : t12(language, 'Bend', 'Büküm');
              const meta = smInfo.metadata;
              return (
                <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]" data-testid="sm-bend-table">
                  <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">DIN 6935 · {t12(language, 'flat pattern', 'açınım')}</div>
                  <div>{t12(language, 'Flat length', 'Açınım boyu')} = <span className="text-[var(--cyan)]">{smInfo.developedLength.toFixed(2)} mm</span></div>
                  <div>{t12(language, 'Blank', 'Kesim ölçüsü')}: {smInfo.blank.length.toFixed(1)} × {smInfo.blank.width.toFixed(1)} × t{smInfo.thickness}</div>
                  <div className="mb-1">K = {smInfo.kFactor.toFixed(3)} (R/t = {(f.bendRadius / f.thickness).toFixed(2)})</div>
                  <div className="mb-0.5 text-[10px] uppercase tracking-wide text-[var(--std)]">{t12(language, 'Bend table', 'Büküm tablosu')}</div>
                  <table className="w-full border-collapse text-[10px]">
                    <thead>
                      <tr className="text-[var(--muted)]">
                        <th className="text-left font-normal">#</th>
                        <th className="text-left font-normal">{t12(language, 'Type', 'Tip')}</th>
                        <th className="pl-2 text-right font-normal">α°</th>
                        <th className="pl-2 text-right font-normal">R</th>
                        <th className="pl-2 text-right font-normal">K</th>
                        <th className="pl-2 text-right font-normal">BA</th>
                        <th className="pl-2 text-right font-normal">BD</th>
                      </tr>
                    </thead>
                    <tbody>
                      {smInfo.bendTable.map((r) => (
                        <tr key={r.id} className="border-t border-[var(--line)]">
                          <td className="pr-1">{r.id}</td>
                          <td className="leading-tight">{kindLabel(r.kind)} {r.up ? '↑' : '↓'}</td>
                          <td className="whitespace-nowrap pl-2 text-right">{r.angle.toFixed(1)}</td>
                          <td className="whitespace-nowrap pl-2 text-right">{r.radius.toFixed(2)}</td>
                          <td className="whitespace-nowrap pl-2 text-right">{r.k.toFixed(3)}</td>
                          <td className="whitespace-nowrap pl-2 text-right text-[var(--cyan)]">{r.ba.toFixed(2)}</td>
                          <td className="whitespace-nowrap pl-2 text-right">{r.bd.toFixed(2)}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                  <div className="mt-1 text-[10px] text-[var(--muted)]">{t12(language, '↑ up / ↓ down as seen on the flat pattern; BD = 2·OSSB − BA (mm).', '↑ yukarı / ↓ aşağı (açınımdan bakışla); BD = 2·OSSB − BA (mm).')}</div>
                  {smInfo.bendTable.filter((r) => r.kind !== 'hem' && r.radius < smInfo.thickness - 1e-9).map((r) => (
                    <div key={r.id} className="mt-0.5 text-[10px] text-[var(--warn)]">{t12f(language, '{id}: inner radius below the sheet thickness — check the minimum bend radius of the material.', '{id}: iç yarıçap sac kalınlığından küçük — malzemenin minimum büküm yarıçapını kontrol edin.', { id: r.id })}</div>
                  ))}
                  {meta && (
                    <div className="mt-1 text-[10px] text-[var(--muted)]">
                      {meta.methodologyType === 'normative' ? t12(language, 'Normative Tier · DIN 6935:2011-10', 'Normatif Seviye · DIN 6935:2011-10') : t12(language, 'Scientific Tier · handbook K-factor, DIN 6935 flat length', 'Bilimsel Seviye · el kitabı K faktörü, DIN 6935 açınım')} · #{meta.calculationHash.slice(0, 8)}
                    </div>
                  )}
                </div>
              );
            })()}
            {smInfo && smInfo.flatLoops.length > 0 && (
              <button type="button" className={`mt-2 w-full ${chip(false)}`}
                onClick={() => downloadText(sheetMetalFlatDxf(smInfo, smInfo.thickness, `${doc.name || 'PART'} ${f.name}`), `${doc.name || 'part'}-${f.name}-flat.dxf`, 'application/dxf')}>
                {t12(language, 'Download flat pattern DXF (cut + bend lines)', 'Açınım DXF indir (kesim + büküm hatları)')}
              </button>
            )}
            {(() => {
              const skc = sketches.find((s) => s.id === f.sketchId);
              const lns = skc ? skc.sketch.entities.filter((en): en is Extract<typeof en, { type: 'line' }> => en.type === 'line' && !en.construction) : [];
              const chn = skc ? lineChain(lns, skc.sketch.points) : null;
              if (!chn || chn.closed) return null;
              return (
                <div className="mt-2">
                  <SheetMetalCollisionPanel f={f} chain={chn.pts} info={smInfo} err={preview?.regen.errors[f.id]} language={language} patch={(p) => st.patchFeatureDraft(p)} />
                </div>
              );
            })()}
            {smInfo && smInfo.bendTable?.length > 0 && (
              <button type="button" className={`mt-1 w-full ${chip(false)}`}
                onClick={() => downloadText(bendTableCsv(smInfo.bendTable), `${doc.name || 'part'}-${f.name}-bend-table.csv`, 'text/csv')}>
                {t12(language, 'Download bend table (CSV)', 'Büküm tablosunu indir (CSV)')}
              </button>
            )}
            <div className="mt-1 text-[11px] text-[var(--muted)]">{t12(language, 'A closed sketch makes a flat plate of sheet thickness. Add holes and cut-outs with Extrude cut.', 'Kapalı eskiz sac kalınlığında düz plaka üretir. Delik ve kesimler için sonra Ekstrüzyon kes kullanın.')}</div>
          </>
        );
      }

      return (
        <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
          <div className="mb-2 flex items-center justify-between">
            <div className="flex items-center gap-1.5 font-semibold">
              {icon}
              <span>{title}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={t12(language, 'Cancel (Esc)', 'Vazgeç (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={t12(language, 'OK (Enter)', 'Tamam (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>
          {body}
          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{errText(language, err)}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Tool volume', 'Araç hacmi')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
        </div>
      );
    }

    const sketchId = 'sketchId' in f ? f.sketchId : undefined;
    const sk = sketchId ? (doc.features.find((x) => x.id === sketchId) as SketchFeature | undefined) : undefined;
    const lines = sk ? sk.sketch.entities.filter((e) => e.type === 'line') : [];
    const prof = sk ? detectProfiles(sk.sketch) : null;
    const availableRegions = prof?.regions || [];
    const selectedRegionKeys = f.regionKeys || [];
    const opBtn = (op: Operation, label: string) => (
      <button type="button" onClick={() => st.patchFeatureDraft({ operation: op })} className={`flex-1 rounded-[var(--radius-s)] border px-1 py-1 text-[11px] ${f.operation === op ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}>{label}</button>
    );
    return (
      <div className="absolute right-3 top-3 z-20 w-72 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
        <div className="mb-2 flex items-center justify-between">
          <div className="font-semibold">{f.type === 'extrude' ? (f.operation === 'cut' ? t12(language, 'Extrude cut', 'Ekstrüzyon kes') : t12(language, 'Extrude', 'Ekstrüzyon')) : t12(language, 'Revolve', 'Döndür')} <span className="font-mono text-[var(--muted)]">{f.name}</span></div>
          <div className="flex gap-1">
            <button type="button" onClick={st.cancelFeature} title={t12(language, 'Cancel (Esc)', 'Vazgeç (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
            <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={t12(language, 'OK (Enter)', 'Tamam (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
          </div>
        </div>

        <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Sketch', 'Eskiz')}</label>
        <select value={f.sketchId} onChange={(e) => st.patchFeatureDraft({ sketchId: e.target.value, regionKeys: [] })} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1">
          {sketches.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.planeLabel}</option>)}
        </select>

        {f.type === 'extrude' ? (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Distance (mm)', 'Mesafe (mm)')}</label>
            <div className="mb-2 flex gap-1">
              <NumberField value={f.distance} onChange={(v) => st.patchFeatureDraft({ distance: v })} autoFocus />
              <button type="button" title={t12(language, 'Flip direction', 'Yönü çevir')} onClick={() => st.patchFeatureDraft({ direction: f.direction === 'normal' ? 'reverse' : 'normal' })} className="rounded-[var(--radius-s)] border border-[var(--line)] px-2 hover:bg-[var(--hover)]"><ArrowLeftRight size={14} /></button>
            </div>
            <div className="mb-2 flex gap-1">
              {(['normal', 'reverse', 'symmetric'] as ExtrudeFeature['direction'][]).map((d) => (
                <button key={d} type="button" onClick={() => st.patchFeatureDraft({ direction: d })} className={`flex-1 rounded-[var(--radius-s)] border px-1 py-1 text-[11px] ${f.direction === d ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}>
                  {d === 'normal' ? t12(language, 'Dir 1', 'Yön 1') : d === 'reverse' ? t12(language, 'Reverse', 'Ters') : t12(language, 'Mid-plane', 'Simetrik')}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Axis', 'Eksen')}</label>
            <select value={(f as RevolveFeature).axis} onChange={(e) => st.patchFeatureDraft({ axis: e.target.value })} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1">
              {lines.filter((l) => (l as any).centerline).map((l, i) => (
                <option key={l.id} value={l.id}>⭐ {t12f(language, 'Centerline {n}', 'Eksen Çizgisi (Centerline) {n}', { n: i + 1 })}</option>
              ))}
              <option value="Y">{t12(language, 'Sketch vertical axis (V)', 'Eskiz dikey ekseni (V)')}</option>
              <option value="X">{t12(language, 'Sketch horizontal axis (U)', 'Eskiz yatay ekseni (U)')}</option>
              {lines.filter((l) => !(l as any).centerline).map((l, i) => (
                <option key={l.id} value={l.id}>{(l.construction ? t12(language, 'Construction line', 'Yapı çizgisi') : t12(language, 'Line', 'Çizgi')) + ` ${i + 1}`}</option>
              ))}
            </select>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Angle (°)', 'Açı (°)')}</label>
            <div className="mb-2"><NumberField value={(f as RevolveFeature).angle} onChange={(v) => st.patchFeatureDraft({ angle: Math.min(360, v) })} /></div>
          </>
        )}

        <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Operation', 'İşlem')}</label>
        <div className="mb-2 flex gap-1">
          {opBtn('new', t12(language, 'New body', 'Yeni gövde'))}
          {opBtn('join', t12(language, 'Join', 'Birleştir'))}
          {opBtn('cut', t12(language, 'Cut', 'Kes'))}
          {opBtn('intersect', t12(language, 'Intersect', 'Kesişim'))}
        </div>

        {/* Selected Contours / Profiles */}
        <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--ink)]">
              {t12(language, 'Selected Contours / Profiles', 'Seçili Konturlar / Profiller')}
            </span>
            <span className="font-mono text-[10px] text-[var(--muted)]">
              {availableRegions.length > 0
                ? `${selectedRegionKeys.length === 0 ? t12(language, 'All (Auto)', 'Tümü (Oto)') : `${selectedRegionKeys.filter((k) => k !== '__none__').length}/${availableRegions.length}`} (${availableRegions.length} ${t12(language, 'prof', 'profil')})`
                : t12(language, 'No profile', 'Profil yok')}
            </span>
          </div>

          {/* Quick selection action buttons */}
          <div className="mb-2 flex gap-1">
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ regionKeys: availableRegions.map((r) => r.key) })}
              disabled={availableRegions.length === 0}
              className="flex-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-1 text-[10px] font-medium text-[var(--ink)] hover:border-[var(--cyan)] hover:text-[var(--cyan)] disabled:opacity-40"
              title={t12(language, 'Select all closed profiles', 'Tüm kapalı profilleri seç')}
            >
              {t12(language, 'Select All', 'Tümünü Seç')}
            </button>
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ regionKeys: [] })}
              className={`flex-1 rounded-[var(--radius-s)] border px-1.5 py-1 text-[10px] font-medium ${
                selectedRegionKeys.length === 0
                  ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]'
                  : 'border-[var(--line)] bg-[var(--bg-1)] text-[var(--alu)] hover:bg-[var(--hover)]'
              }`}
              title={t12(language, 'Detect all profiles automatically', 'Tüm profilleri otomatik algıla')}
            >
              {t12(language, 'Auto', 'Otomatik')}
            </button>
            {selectedRegionKeys.length > 0 && (
              <button
                type="button"
                onClick={() => st.patchFeatureDraft({ regionKeys: ['__none__'] })}
                className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-1 text-[10px] text-[var(--bad)] hover:bg-[var(--hover)]"
                title={t12(language, 'Clear selection', 'Seçimi temizle')}
              >
                {t12(language, 'Clear', 'Temizle')}
              </button>
            )}
          </div>

          {/* Region item checklist */}
          {availableRegions.length > 0 ? (
            <div className="max-h-36 space-y-1 overflow-y-auto pr-0.5">
              {availableRegions.map((r, idx) => {
                const isChecked = selectedRegionKeys.length === 0 || selectedRegionKeys.includes(r.key);
                const toggle = () => {
                  if (selectedRegionKeys.length === 0) {
                    st.patchFeatureDraft({ regionKeys: [r.key] });
                  } else {
                    const activeKeys = selectedRegionKeys.filter((k) => k !== '__none__');
                    const next = activeKeys.includes(r.key)
                      ? activeKeys.filter((k) => k !== r.key)
                      : [...activeKeys, r.key];
                    st.patchFeatureDraft({ regionKeys: next.length === 0 ? ['__none__'] : next });
                  }
                };
                return (
                  <button
                    key={r.key}
                    type="button"
                    onClick={toggle}
                    className={`flex w-full items-center justify-between rounded-[var(--radius-s)] border px-2 py-1 text-left text-[11px] transition-colors ${
                      isChecked
                        ? 'border-[var(--cyan)]/50 bg-[var(--cyan)]/10 text-[var(--ink)]'
                        : 'border-transparent bg-[var(--bg-1)]/60 text-[var(--muted)] hover:bg-[var(--hover)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 overflow-hidden">
                      <div
                        className={`flex h-3.5 w-3.5 shrink-0 items-center justify-center rounded-[3px] border ${
                          isChecked
                            ? 'border-[var(--cyan)] bg-[var(--cyan)] text-[var(--accent-ink)]'
                            : 'border-[var(--muted)]/50'
                        }`}
                      >
                        {isChecked && <Check size={10} />}
                      </div>
                      <span className="truncate font-medium">{t12f(language, 'Profile {n}', 'Profil {n}', { n: idx + 1 })}</span>
                      {r.holes.length > 0 && (
                        <span className="text-[10px] text-[var(--muted)]">
                          ({r.holes.length} {t12(language, 'hole', 'delik')})
                        </span>
                      )}
                    </div>
                    <span className="font-mono text-[10px] text-[var(--muted)]">
                      {Math.round(r.area)} mm²
                    </span>
                  </button>
                );
              })}
            </div>
          ) : (
            <div className="text-[11px] text-[var(--bad)]">
              {t12(language, 'No closed profile (connect line ends to form a loop)', 'Kapalı profil yok (çizgiler kesişiyorsa uçları birleştirin)')}
            </div>
          )}
        </div>
        {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{errText(language, err)}</div>}
        {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Tool volume', 'Araç hacmi')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
      </div>
    );
  })();

  // ───────────────────────────── tree ─────────────────────────────
  const iconOf = (f: Feature) => (
    f.type === 'sketch' ? <PenLine size={13} /> :
    f.type === 'revolve' ? <RotateCw size={13} /> :
    f.type === 'hole' ? <CircleDot size={13} /> :
    f.type === 'thread' ? <Disc size={13} /> :
    f.type === 'linearPattern' ? <Grid size={13} /> :
    f.type === 'circularPattern' ? <Repeat size={13} /> :
    f.type === 'mirror' ? <FlipHorizontal size={13} /> :
    f.type === 'importedSolid' ? <Box size={13} className="text-[var(--cyan)]" /> :
    f.type === 'shell' ? <PackageOpen size={13} /> :
    f.type === 'loft' ? <Shapes size={13} /> :
    f.type === 'coil' ? <Waves size={13} /> :
    f.type === 'sheetMetal' ? <FoldVertical size={13} /> :
    f.type === 'sweep' ? <Route size={13} /> :
    f.type === 'surface' ? <Layers3 size={13} className="text-[var(--cyan)]" /> :
    f.type === 'thicken' ? <SquareStack size={13} /> :
    f.type === 'fillet' ? (f.kind === 'fillet' ? <SquareRoundCorner size={13} /> : <Slash size={13} />) :
    f.type === 'draft' ? <TriangleRight size={13} /> :
    f.type === 'rib' ? <Columns3 size={13} /> :
    f.type === 'refPlane' ? <SquareDashed size={13} className="text-[var(--muted)]" /> :
    f.type === 'refAxis' ? <Axis3d size={13} className="text-[var(--muted)]" /> :
    f.type === 'refPoint' ? <Crosshair size={13} className="text-[var(--muted)]" /> :
    f.type === 'combine' ? <Merge size={13} /> :
    f.type === 'split' ? <Split size={13} /> :
    f.type === 'moveBody' ? <Move size={13} /> :
    f.type === 'scaleBody' ? <Scaling size={13} /> :
    f.operation === 'cut' ? <Scissors size={13} /> : <Box size={13} />
  );
  const tree = (
    <aside className={regions ? 'flex h-full min-h-0 w-full flex-col text-[12px]' : 'flex w-[250px] xl:w-[270px] shrink-0 flex-col border-r border-[var(--line)] bg-[var(--bg-1)] text-[12px] max-sm:w-full max-sm:max-h-[36%] max-sm:overflow-y-auto max-sm:border-r-0 max-sm:border-t'}>
      <div className="flex items-center justify-between border-b border-[var(--line)] px-2 py-1.5">
        <input value={doc.name} onChange={(e) => st.setDoc({ ...doc, name: e.target.value }, false)} className="w-full bg-transparent font-semibold text-[var(--ink)] outline-none" />
      </div>
      <div className="px-2 pt-2 text-[10px] uppercase tracking-wide text-[var(--muted)]">{t12(language, 'Origin', 'Orijin')}</div>
      {(['XY', 'XZ', 'YZ'] as const).map((p) => (
        <button key={p} type="button" disabled={mode === 'sketch'} onClick={() => st.startSketch(ORIGIN_PLANES[p], p)}
          title={t12(language, 'Start a sketch on this plane', 'Bu düzlemde eskiz başlat')}
          className="flex items-center gap-1.5 px-3 py-0.5 text-left text-[var(--alu)] hover:bg-[var(--hover)] disabled:opacity-50">
          <Layers size={12} className="text-[var(--muted)]" />
          {p === 'XY' ? t12(language, 'Front plane', 'Ön düzlem') : p === 'XZ' ? t12(language, 'Top plane', 'Üst düzlem') : t12(language, 'Right plane', 'Sağ düzlem')} <span className="ml-auto font-mono text-[10px] text-[var(--muted)]">{p}</span>
        </button>
      ))}
      <div className="px-2 pt-2 text-[10px] uppercase tracking-wide text-[var(--muted)]">{t12(language, 'Features', 'Özellikler')}</div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {doc.features.length === 0 && (
          <div className="px-3 py-2 text-[11px] leading-snug text-[var(--muted)]">
            {t12(language, '1) “New sketch” → pick a plane  2) draw + dimension  3) “Finish sketch” → distance → ✓', '1) “Yeni eskiz” → bir düzlem seç  2) çiz + ölçülendir  3) “Eskizi bitir” → mesafe gir → ✓')}
          </div>
        )}
        {doc.features.map((f) => {
          const sel = st.selectedFeatureId === f.id;
          const err = regen.errors[f.id];
          const editing = st.sketchFeatureId === f.id || featureDraft?.editingId === f.id;
          return (
            <div
              key={f.id}
              onClick={() => st.selectFeature(f.id)}
              onDoubleClick={() => (f.type === 'sketch' ? st.editSketch(f.id) : st.editFeature(f.id))}
              className={`group flex cursor-default items-center gap-1.5 px-2 py-1 ${sel ? 'bg-[var(--cyan)]/12 text-[var(--ink)]' : 'text-[var(--alu)] hover:bg-[var(--hover)]'} ${f.type !== 'sketch' && f.suppressed ? 'opacity-45' : ''} ${f.type !== 'sketch' ? 'pl-2' : ''}`}
              title={t12(language, 'Double-click: edit', 'Çift tık: düzenle')}
            >
              <span className={err ? 'text-[var(--bad)]' : 'text-[var(--cyan)]'}>{err ? <AlertTriangle size={13} /> : iconOf(f)}</span>
              {renaming === f.id ? (
                <input autoFocus defaultValue={f.name} onBlur={(e) => { st.renameFeature(f.id, e.target.value || f.name); setRenaming(null); }} onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); if (e.key === 'Escape') setRenaming(null); }} className="w-full rounded-[var(--radius-s)] bg-[var(--bg-2)] px-1 outline-none" />
              ) : (
                <span className={`truncate ${editing ? 'font-semibold text-[var(--cyan)]' : ''}`} onDoubleClick={(e) => { if (e.altKey) { e.stopPropagation(); setRenaming(f.id); } }}>{f.name}</span>
              )}
              {f.type === 'sketch' && <span className="truncate font-mono text-[9px] text-[var(--muted)]">{f.planeLabel}</span>}
              <span className="ml-auto hidden items-center gap-0.5 group-hover:flex">
                {f.type === 'refPlane' && regen.refs[f.id]?.kind === 'plane' && (
                  <button type="button" disabled={mode === 'sketch'} title={t12(language, 'Start a sketch on this plane', 'Bu düzlemde eskiz başlat')}
                    onClick={(e) => { e.stopPropagation(); const r = regen.refs[f.id]; if (r?.kind === 'plane') st.startSketch(r.frame, f.name, f.id); }}
                    className="rounded p-0.5 hover:text-[var(--cyan)]"><PenLine size={11} /></button>
                )}
                <button type="button" title={t12(language, 'Edit', 'Düzenle')} onClick={(e) => { e.stopPropagation(); f.type === 'sketch' ? st.editSketch(f.id) : st.editFeature(f.id); }} className="rounded p-0.5 hover:text-[var(--cyan)]"><Pencil size={11} /></button>
                {f.type === 'sketch' ? (
                  <button type="button" title={t12(language, 'Show/hide', 'Göster/gizle')} onClick={(e) => { e.stopPropagation(); st.toggleSketchVisible(f.id); }} className="rounded p-0.5 hover:text-[var(--cyan)]">{f.visible ? <Eye size={11} /> : <EyeOff size={11} />}</button>
                ) : (
                  <button type="button" title={t12(language, 'Suppress', 'Bastır')} onClick={(e) => { e.stopPropagation(); st.toggleSuppress(f.id); }} className="rounded p-0.5 hover:text-[var(--cyan)]">{f.suppressed ? <EyeOff size={11} /> : <Eye size={11} />}</button>
                )}
                <button type="button" title={t12(language, 'Rename', 'Yeniden adlandır')} onClick={(e) => { e.stopPropagation(); setRenaming(f.id); }} className="rounded p-0.5 hover:text-[var(--cyan)]"><Minus size={11} /></button>
                <button type="button" title={t12(language, 'Delete (with dependents)', 'Sil (bağlı özelliklerle)')} onClick={(e) => { e.stopPropagation(); st.deleteFeature(f.id); }} className="rounded p-0.5 hover:text-[var(--bad)]"><Trash2 size={11} /></button>
              </span>
            </div>
          );
        })}
        {mode === 'sketch' && st.pendingSketch && st.sketchFeatureId === st.pendingSketch.id && (
          <div className="flex items-center gap-1.5 px-2 py-1 font-semibold text-[var(--cyan)]"><PenLine size={13} />{st.pendingSketch.name} <span className="font-mono text-[9px] text-[var(--muted)]">{st.pendingSketch.planeLabel}</span></div>
        )}
      </div>
      <div className="border-t border-[var(--line)] px-2 py-1.5 text-[11px] text-[var(--muted)]">
        {regen.bodies.length} {t12(language, 'bodies', 'gövde')} · {(totalVolume / 1000).toFixed(2)} cm³
      </div>
    </aside>
  );

  // ───────────────────────────── status / hint ─────────────────────────────
  const hint = (() => {
    if (mode === 'model' && st.templateFace) return t12(language, 'Click a planar face for the face feature (it glows on hover)', 'Yüz özelliği için düz bir yüze tıklayın (üzerine gelince parlar)');
    if (mode === 'pickPlane') return t12(language, 'Click a plane (reference planes too) or a planar face for the sketch · Esc: cancel', 'Eskiz için bir düzleme (referans düzlemler dahil) veya gövdenin düz bir yüzeyine tıklayın · Esc: vazgeç');
    if (mode === 'feature' && featureDraft?.feature.type === 'fillet') return t12(language, 'Click an edge to add / remove it · Tangent edges come as a chain · Enter: OK', 'Kenara tıkla: ekle / çıkar · Teğet kenarlar zincir olarak seçilir · Enter: tamam');
    if (mode === 'feature' && (featureDraft?.feature.type === 'refPlane' || featureDraft?.feature.type === 'refAxis' || featureDraft?.feature.type === 'refPoint') && featureDraft.feature.mode === 'refs') return t12(language, 'Hover a vertex, edge or face (it glows) and click · Enter: OK', 'Köşe, kenar veya yüz üzerine gelin (parlar) ve tıklayın · Enter: tamam');
    if (mode === 'feature' && featureDraft?.feature.type === 'draft') return t12(language, 'Click the faces to draft · Enter: OK', 'Draft verilecek yüzlere tıkla · Enter: tamam');
    if (mode === 'feature') return t12(language, 'Set values; preview updates live · Enter: OK · Esc: cancel', 'Değerleri girin, önizleme anında güncellenir · Enter: tamam · Esc: vazgeç');
    if (mode === 'sketch') {
      switch (tool) {
        case 'select': return t12(language, 'Click: select (Shift = add) · Drag point/line to edit · Del: delete · Click a dimension to change it', 'Tıkla: seç (Shift çoklu) · Noktayı/çizgiyi sürükle: düzenle · Del: sil · Ölçüye tıkla: değer gir');
        case 'point': return t12(language, 'Click to place a hole center or reference point', 'Tıklayarak delik merkezi veya referans nokta ekleyin');
        case 'line': return t12(language, 'Click-click to chain lines · Clicking an existing point closes · Double-click/Esc ends', 'Tıkla-tıkla zincir çizgi · Var olan noktaya tıklayınca kapanır · Çift tık/Esc: bitir');
        case 'rect': return t12(language, 'Click two opposite corners', 'İki köşe noktasına tıklayın');
        case 'circle': return t12(language, 'Click the centre, then a point on the radius', 'Merkeze, sonra yarıçap noktasına tıklayın');
        case 'arc': return t12(language, 'Start, end, then a point on the arc', 'Başlangıç, bitiş, sonra yay üstünde bir nokta');
        case 'trim': return t12(language, 'Click any line segment to trim between intersections', 'Budamak istediğiniz çizgiye veya taşkın uca tıklayın (kesişimler arasını budar)');
        case 'fillet': return t12(language, 'Click a corner vertex or two lines to create a fillet arc', 'Radius için köşe noktasına veya sırayla 2 çizgiye tıklayın (kavis açar)');
        case 'chamfer': return t12(language, 'Click a corner vertex or two lines to create a chamfer', 'Pah için köşe noktasına veya sırayla 2 çizgiye tıklayın (pah kırar)');
        case 'dimension': return t12(language, 'Smart Dimension: line → length · circle Ø · arc R · two lines → distance (parallel) or angle · point + line → distance · two points / circles → move the cursor for aligned / horizontal / vertical, then click empty space', 'Akıllı ölçü: çizgi → uzunluk · daire Ø · yay R · iki çizgi → mesafe (paralel) veya açı · nokta + çizgi → mesafe · iki nokta / daire → hizalı / yatay / dikey için imleci gezdirip boş yere tıklayın');
      }
    }
    return regen.bodies.length ? t12(language, 'Double-click in the tree to edit · Left: orbit · Right/middle: pan · Wheel: zoom', 'Ağaçta çift tık: düzenle · Sol tuş: döndür · Sağ/orta: kaydır · Tekerlek: yakınlaştır') : t12(language, 'Press “New sketch” (S) to start', 'Başlamak için “Yeni eskiz”e (S) basın');
  })();

  return (
    <div className="flex h-full w-full flex-col bg-[var(--bg-0)] text-[var(--ink)]">
      {regions ? (
        // hosted by the studio shell: the tool strip lives in the shell's single ribbon
        <Region region="ribbon">
          <div className="ribbon-compact flex shrink-0 items-center gap-0.5">
            {ribbon}
            <Sep />
            <Btn icon={<HelpCircle size={15} />} label={t12(language, 'Shortcuts', 'Kısayollar')} active={showHelp} onClick={() => setShowHelp((v) => !v)} />
          </div>
        </Region>
      ) : (
      <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-[var(--line)] bg-[var(--bg-1)] px-2 py-1">
        <div className="mr-2 flex shrink-0 flex-col leading-tight">
          <span className="text-[12px] font-semibold text-[var(--ink)]">{t12(language, 'Part Modeler', 'Parça Modelleyici')}</span>
          <span className="text-[10px] text-[var(--cyan)]">{mode === 'sketch' ? `✏️ ${sketchFeature?.name ?? ''} · ${sketchFeature?.planeLabel ?? ''}` : mode === 'feature' ? t12(language, 'Feature', 'Özellik') : t12(language, 'Model', 'Model')}</span>
        </div>
        <Sep />
        {ribbon}
        <Sep />
        <Btn icon={<HelpCircle size={15} />} label={t12(language, 'Shortcuts', 'Kısayollar')} active={showHelp} onClick={() => setShowHelp((v) => !v)} />
      </div>

      )}

      {/* phones (standalone page): the view on top at full width, the feature tree below it */}
      <div className={`flex min-h-0 flex-1 ${regions ? '' : 'max-sm:flex-col-reverse'}`}>
        {regions ? <Region region="left">{tree}</Region> : tree}
        <div className="relative min-w-0 flex-1">
          <PartViewport doc={doc} regen={shownRegen} previewTool={preview?.tool ?? null} isTr={isTr} />
          {mode === 'sketch' && tool === 'select' && relationChoices.length > 0 && (
            <div data-testid="sketch-add-relations" className="absolute left-1/2 top-2 z-20 flex -translate-x-1/2 items-center gap-1 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-2 py-1 shadow-[var(--shadow-2)]">
              <span className="mr-1 text-[10px] font-medium text-[var(--alu-dim)]">{t12(language, 'Add Relations', 'İlişki Ekle')}</span>
              {relationChoices.map((type) => {
                const r = RELATIONS.find((x) => x.type === type)!;
                return (
                  <button
                    key={type}
                    type="button"
                    data-testid={`sketch-popup-${type}`}
                    onClick={() => addRelation(type)}
                    title={`${t12(language, r.en, r.tr)} (${r.key.toUpperCase()})`}
                    className="flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[10px] text-[var(--ink)] hover:border-[var(--accent-line)] hover:bg-[var(--hover)] focus-visible:[box-shadow:var(--focus-ring)]"
                  >
                    <span className="font-mono font-bold">{r.glyph}</span>{t12(language, r.en, r.tr)}
                  </button>
                );
              })}
            </div>
          )}
          {regions ? (fdPanel ? <Region region="right"><div className="region-flat">{fdPanel}</div></Region> : null) : fdPanel}
          {mode === 'model' && (showTemplates || st.templateFace) && (() => {
            const def = TEMPLATES.find((t) => t.id === tplId) ?? TEMPLATES[0];
            const vals: Record<string, number> = { ...Object.fromEntries(def.params.map((p) => [p.key, p.def])), ...(tplValues[def.id] || {}) };
            const setVal = (k: string, v: number) => setTplValues((s) => ({ ...s, [def.id]: { ...(s[def.id] || {}), [k]: v } }));
            const insert = () => {
              const feats = buildTemplate(doc, def.id, vals);
              if (!feats) { ping(t12(language, 'Invalid values', 'Değerler geçersiz')); return; }
              st.setDoc({ ...doc, features: [...doc.features, ...feats] });
              st.requestView('fit');
              ping(t12f(language, '{name} added — every step is editable in the tree', '{name} eklendi — ağaçta her adım düzenlenebilir', { name: t12(language, def.en, def.tr) }));
            };
            const kd = def.id === 'keywayShaft' ? keywayFor(vals.d) : null;
            return (
              <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
                <div className="mb-2 flex items-center justify-between font-semibold">
                  <span className="flex items-center gap-1.5"><LayoutTemplate size={15} className="text-[var(--cyan)]" />{t12(language, 'Templates', 'Şablonlar')}</span>
                  <button type="button" onClick={() => { setShowTemplates(false); st.setTemplateFace(null); }} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={14} /></button>
                </div>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Body template / face feature', 'Gövde şablonu / yüz özelliği')}</label>
                <select value={def.id} onChange={(e) => { setTplId(e.target.value); st.setTemplateFace(null); }} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
                  <optgroup label={t12(language, 'Bodies', 'Gövdeler')}>{TEMPLATES.filter((t) => !t.face).map((t) => <option key={t.id} value={t.id}>{t12(language, t.en, t.tr)}</option>)}</optgroup>
                  <optgroup label={t12(language, 'Face features (pick a face)', 'Yüz özellikleri (yüz seçilir)')}>{TEMPLATES.filter((t) => t.face).map((t) => <option key={t.id} value={t.id}>{t12(language, t.en, t.tr)}</option>)}</optgroup>
                </select>
                <div className="mb-2 grid grid-cols-2 gap-1.5">
                  {def.params.map((p) => (
                    <div key={p.key}>
                      <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{t12(language, p.en, p.tr)}</label>
                      {p.options ? (
                        <select value={vals[p.key]} onChange={(e) => setVal(p.key, Number(e.target.value))} className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-1 text-[11px]">
                          {p.options.map((opt, i) => <option key={opt} value={i}>{opt}</option>)}
                        </select>
                      ) : <NumberField value={vals[p.key]} onChange={(v) => setVal(p.key, Math.max(p.min ?? 0, v))} />}
                    </div>
                  ))}
                </div>
                {kd && <div className="mb-2 font-mono text-[11px] text-[var(--muted)]">DIN 6885: b × h = {kd.b} × {kd.h} mm · t1 = {kd.t1} mm</div>}
                {def.id === 'keywayShaft' && !kd && <div className="mb-2 text-[11px] text-[var(--bad)]">{t12(language, 'DIN 6885 covers shaft Ø 6–85 mm', 'DIN 6885 tablosu 6–85 mm mil çapını kapsar')}</div>}
                {def.face ? (
                  <button type="button" onClick={() => st.setTemplateFace(st.templateFace ? null : { id: def.id, values: vals })}
                    className={`w-full rounded-[var(--radius-s)] border px-2 py-1.5 text-[12px] ${st.templateFace ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}>
                    {st.templateFace ? t12(language, 'Click a planar face on the model… (press again to cancel)', 'Modelde düz bir yüze tıklayın… (iptal için tekrar basın)') : t12(language, 'Pick a face and add', 'Yüz seç ve ekle')}
                  </button>
                ) : (
                  <button type="button" onClick={insert} className="w-full rounded-[var(--radius-s)] bg-[var(--ok)] px-2 py-1.5 text-[12px] text-[var(--accent-ink)]">{t12(language, 'Insert', 'Ekle')}</button>
                )}
                <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Not a one-shot block: it lands as sketch + extrude / revolve / cut / hole steps; edit any step afterwards.', 'Şablon tek parça değil: eskiz + ekstrüzyon / döndürme / kesim / delik adımları olarak ağaca eklenir; her adım sonradan düzenlenir.')}</div>
              </div>
            );
          })()}
          {mode === 'sketch' && showShapes && (() => {
            const v = shapeV;
            const set = (k: string, x: number) => setShapeV((s) => ({ ...s, [k]: x }));
            const fld = (k: string, tr: string, en: string, neg = false) => (
              <div key={k}><label className="mb-0.5 block text-[11px] text-[var(--muted)]">{t12(language, en, tr)}</label><NumberField value={v[k]} allowNegative={neg} onChange={(x) => set(k, x)} /></div>
            );
            const kinds: [typeof shapeKind, string, string][] = [
              ['polygon', 'Çokgen', 'Polygon'], ['slot', 'Kanal', 'Slot'], ['roundRect', 'Yuvarlak dikdörtgen', 'Rounded rectangle'], ['gear', 'Evolvent dişli (ISO 53)', 'Involute gear (ISO 53)'],
              ['ibeam', 'IPE profil (EN 10365)', 'IPE section (EN 10365)'], ['angle', 'Köşebent (EN 10056-1)', 'Equal angle (EN 10056-1)'], ['tslot', '40×40 T-kanal', '40×40 T-slot'], ['keyway', 'Kama yuvası (DIN 6885)', 'Keyway (DIN 6885)'],
            ];
            const c = { x: v.cx, y: v.cy };
            const apply = () => {
              if (!st.draft) return;
              const d = st.draft;
              const next = shapeKind === 'polygon' ? addPolygon(d, c, v.n, v.size, true)
                : shapeKind === 'slot' ? addSlot(d, c, v.L, v.W)
                  : shapeKind === 'roundRect' ? addRoundedRect(d, c, v.w, v.h, v.r)
                    : shapeKind === 'gear' ? addGear(d, c, v.m, Math.round(v.z), 20, 0, v.bore)
                      : shapeKind === 'ibeam' ? addIBeam(d, c, Object.keys(IPE)[Math.round(v.ipe)])
                        : shapeKind === 'angle' ? addAngle(d, c, Object.keys(ANGLES)[Math.round(v.ang)])
                          : shapeKind === 'tslot' ? addTSlot40(d, c)
                            : addKeywaySlot(d, c, v.d);
              st.commitDraft(next, { solve: false });
              ping(t12(language, 'Shape added', 'Şekil eklendi'));
            };
            const kw = keywayFor(v.d);
            return (
              <div className="absolute right-3 top-3 z-20 w-72 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
                <div className="mb-2 flex items-center justify-between font-semibold">
                  <span className="flex items-center gap-1.5"><Hexagon size={15} className="text-[var(--cyan)]" />{t12(language, 'Shapes', 'Şekiller')}</span>
                  <button type="button" onClick={() => setShowShapes(false)} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={14} /></button>
                </div>
                <select value={shapeKind} onChange={(e) => setShapeKind(e.target.value as typeof shapeKind)} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
                  {kinds.map(([k, tr, en]) => <option key={k} value={k}>{t12(language, en, tr)}</option>)}
                </select>
                <div className="mb-2 grid grid-cols-2 gap-1.5">
                  {shapeKind === 'polygon' && [fld('n', 'Kenar sayısı', 'Sides'), fld('size', 'Karşılıklı yüzler arası', 'Across flats')]}
                  {shapeKind === 'slot' && [fld('L', 'Merkezler arası', 'Centre distance'), fld('W', 'Genişlik', 'Width')]}
                  {shapeKind === 'roundRect' && [fld('w', 'En', 'Width'), fld('h', 'Boy', 'Height'), fld('r', 'Köşe R', 'Corner R')]}
                  {shapeKind === 'gear' && [fld('m', 'Modül m', 'Module m'), fld('z', 'Diş sayısı z', 'Teeth z'), fld('bore', 'Delik Ø', 'Bore Ø')]}
                  {shapeKind === 'ibeam' && (
                    <div className="col-span-2"><select value={v.ipe} onChange={(e) => set('ipe', Number(e.target.value))} className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-1 text-[11px]">{Object.keys(IPE).map((k, i) => <option key={k} value={i}>{k}</option>)}</select></div>
                  )}
                  {shapeKind === 'angle' && (
                    <div className="col-span-2"><select value={v.ang} onChange={(e) => set('ang', Number(e.target.value))} className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-1 text-[11px]">{Object.keys(ANGLES).map((k, i) => <option key={k} value={i}>{k}</option>)}</select></div>
                  )}
                  {shapeKind === 'keyway' && fld('d', 'Mil Ø', 'Shaft Ø')}
                  {fld('cx', 'Merkez X', 'Centre X', true)}
                  {fld('cy', 'Merkez Y', 'Centre Y', true)}
                </div>
                {shapeKind === 'keyway' && <div className="mb-2 font-mono text-[11px] text-[var(--muted)]">{kw ? `DIN 6885: ${kw.b} × ${kw.h} · t1 = ${kw.t1} mm` : t12(language, 'Ø outside the table (6–85 mm)', 'Tablo dışı çap (6–85 mm)')}</div>}
                <button type="button" onClick={apply} className="w-full rounded-[var(--radius-s)] bg-[var(--ok)] px-2 py-1.5 text-[12px] text-[var(--accent-ink)]">{t12(language, 'Add to sketch', 'Eskize ekle')}</button>
                <div className="mt-2 text-[11px] text-[var(--muted)]">{t12(language, 'Added as ordinary lines and arcs you can drag and dimension. Finishing the sketch opens the extrude panel straight away.', 'Normal çizgi ve yaylar olarak eklenir; sürükleyip ölçülendirerek düzenleyebilirsiniz. Eskizi bitirince ekstrüzyon paneli kendiliğinden açılır.')}</div>
              </div>
            );
          })()}
          {mode === 'model' && st.inspect === 'mass' && (() => {
            const mat = ENGINEERING_MATERIALS.find((m) => m.id === st.materialId) ?? ENGINEERING_MATERIALS[0];
            const rows = [{ name: t12(language, 'Total', 'Toplam'), m: massProperties(regen.bodies.map((b) => b.geometry)) }, ...(regen.bodies.length > 1 ? regen.bodies.map((b) => ({ name: b.name, m: massProperties([b.geometry]) })) : [])];
            const k = mat.density * 1e-6; // g/cm³ → kg/mm³ … kg·mm² per mm⁵
            const tot = rows[0].m;
            const pm = principalMoments(tot.inertia);
            return (
              <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
                <div className="mb-2 flex items-center justify-between font-semibold"><span className="flex items-center gap-1.5"><Weight size={15} className="text-[var(--cyan)]" />{t12(language, 'Mass properties', 'Kütle özellikleri')}</span>
                  <button type="button" onClick={() => st.setInspect('mass')} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={14} /></button></div>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{t12(language, 'Material', 'Malzeme')}</label>
                <select value={mat.id} onChange={(e) => st.setMaterialId(e.target.value)} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
                  {ENGINEERING_MATERIALS.map((m) => <option key={m.id} value={m.id}>{m.name} · {m.density} g/cm³</option>)}
                </select>
                {rows.map(({ name, m }) => (
                  <div key={name} className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                    <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">{name}</div>
                    <div>V = <span className="text-[var(--cyan)]">{(m.volume / 1000).toFixed(3)} cm³</span> · A = {(m.area / 100).toFixed(2)} cm²</div>
                    <div>m = <span className="text-[var(--cyan)]">{(m.volume * mat.density / 1000).toFixed(2)} g</span> ({(m.volume * mat.density / 1e6).toFixed(4)} kg)</div>
                    <div>CG = ({m.cg.map((x) => x.toFixed(2)).join(', ')}) mm</div>
                  </div>
                ))}
                <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                  <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">{t12(language, 'Inertia about CG (kg·mm²)', 'Atalet (CG\'ye göre, kg·mm²)')}</div>
                  <div>Ixx {(tot.inertia.xx * k).toFixed(2)} · Iyy {(tot.inertia.yy * k).toFixed(2)} · Izz {(tot.inertia.zz * k).toFixed(2)}</div>
                  <div>Ixy {(tot.inertia.xy * k).toFixed(2)} · Iyz {(tot.inertia.yz * k).toFixed(2)} · Ixz {(tot.inertia.xz * k).toFixed(2)}</div>
                  <div>{t12(language, 'Principal', 'Asal')}: {pm.map((x) => (x * k).toFixed(2)).join(' / ')}</div>
                  <div className="mt-1 text-[10px] text-[var(--muted)]">{t12(language, 'Closed polyhedral integrals (Eberly 2002 / Mirtich 1996)', 'Kapalı çokyüzlü integralleri (Eberly 2002 / Mirtich 1996)')}</div>
                </div>
              </div>
            );
          })()}
          {mode === 'model' && st.inspect === 'measure' && (
            <div className="absolute right-3 top-3 z-20 w-72 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
              <div className="mb-2 flex items-center justify-between font-semibold"><span className="flex items-center gap-1.5"><Ruler size={15} className="text-[var(--cyan)]" />{t12(language, 'Measure', 'Ölç')}</span>
                <button type="button" onClick={() => st.setInspect('measure')} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={14} /></button></div>
              {!st.measurePicks.length && <div className="text-[11px] text-[var(--muted)]">{t12(language, 'Click a vertex, edge or face; a second pick measures between the two.', 'Köşe, kenar veya yüze tıklayın; ikinci seçim ikisi arasını ölçer.')}</div>}
              {st.measurePicks.map((p, i) => (
                <div key={i} className="mb-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                  <div className="mb-0.5 text-[10px] uppercase tracking-wide text-[var(--std)]">{i + 1}. {refLabel(p.ent, language)}</div>
                  {measureOne(p.ent, p.glow).map((m, j) => <div key={j}>{t12(language, m.label.en, m.label.tr)} = <span className="text-[var(--cyan)]">{m.value.toFixed(3)} {m.unit}</span></div>)}
                </div>
              ))}
              {st.measurePicks.length === 2 && (
                <div className="mb-1 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--cyan)]/10 p-2 font-mono text-[11px]">
                  {measureTwo(st.measurePicks[0].ent, st.measurePicks[1].ent).map((m, j) => <div key={j}>{t12(language, m.label.en, m.label.tr)} = <span className="text-[var(--cyan)]">{m.value.toFixed(3)} {m.unit}</span></div>)}
                </div>
              )}
              {st.measurePicks.length > 0 && <button type="button" onClick={st.clearMeasure} className="mt-1 w-full rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--alu)] hover:bg-[var(--hover)]">{t12(language, 'Clear', 'Temizle')}</button>}
            </div>
          )}
          {st.section.on && (
            <div className="absolute bottom-3 left-3 z-20 w-64 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-2 text-[11px] text-[var(--ink)] shadow-xl">
              <div className="mb-1 flex items-center justify-between font-semibold"><span className="flex items-center gap-1.5"><Slice size={14} className="text-[var(--cyan)]" />{t12(language, 'Section view', 'Kesit görünümü')}</span>
                <button type="button" onClick={() => st.setSection({ on: false })} className="rounded-[var(--radius-s)] p-0.5 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={13} /></button></div>
              <select value={st.section.plane} onChange={(e) => st.setSection({ plane: e.target.value })} className="mb-1 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
                <option value="XY">{t12(language, 'Front plane (XY)', 'Ön düzlem (XY)')}</option>
                <option value="XZ">{t12(language, 'Top plane (XZ)', 'Üst düzlem (XZ)')}</option>
                <option value="YZ">{t12(language, 'Right plane (YZ)', 'Sağ düzlem (YZ)')}</option>
                {doc.features.filter((x) => x.type === 'refPlane').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="mb-1 flex items-center gap-2">
                <span className="text-[var(--muted)]">{t12(language, 'Offset', 'Öteleme')}</span>
                <input type="range" min={-200} max={200} step={0.5} value={st.section.offset} onChange={(e) => st.setSection({ offset: Number(e.target.value) })} className="flex-1" />
                <span className="w-12 text-right font-mono">{st.section.offset.toFixed(1)}</span>
              </div>
              <label className="flex items-center gap-1.5 text-[var(--alu)]"><input type="checkbox" checked={st.section.flip} onChange={(e) => st.setSection({ flip: e.target.checked })} />{t12(language, 'Flip side', 'Ters taraf')}</label>
            </div>
          )}
          {!embedded && renderViewOpen && <RenderStudio />}
          {showDisplay && (
            <div data-testid="part-display-options" className="absolute bottom-3 right-3 z-20 w-60 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-2 text-[11px] text-[var(--ink)] shadow-xl">
              <div className="mb-1.5 flex items-center justify-between font-semibold"><span className="flex items-center gap-1.5"><SlidersHorizontal size={14} className="text-[var(--cyan)]" />{t12(language, 'Display options', 'Görüntü seçenekleri')}</span>
                <button type="button" onClick={() => setShowDisplay(false)} className="rounded-[var(--radius-s)] p-0.5 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={13} /></button></div>
              <label className="mb-1.5 flex items-center gap-1.5 text-[var(--alu)]">
                <input type="checkbox" checked={display.smoothShading} onChange={(e) => display.setSmoothShading(e.target.checked)} />
                {t12(language, 'Smooth shading', 'Yumuşak gölgeleme')}
              </label>
              <div className="mb-1 text-[var(--muted)]">{t12(language, 'Tessellation quality', 'Tessellation kalitesi')}</div>
              <div role="radiogroup" className="grid grid-cols-3 gap-1">
                {TESS_QUALITIES.map((q: TessQuality) => (
                  <button
                    key={q}
                    type="button"
                    role="radio"
                    aria-checked={display.tessQuality === q}
                    onClick={() => display.setTessQuality(q)}
                    className={`rounded-[var(--radius-s)] border px-1 py-1 ${display.tessQuality === q ? 'border-[var(--cyan)] text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}
                  >
                    {q === 'coarse' ? t12(language, 'Coarse quality', 'Kaba') : q === 'normal' ? t12(language, 'Normal quality', 'Normal') : t12(language, 'Fine quality', 'İnce')}
                  </button>
                ))}
              </div>
              <div className="mt-1.5 text-[10px] text-[var(--muted)]">{t12(language, 'STL export always uses the fine tessellation.', 'STL dışa aktarımı her zaman ince tessellation kullanır.')}</div>
              {/* render material of the bodies (saved with the part document) */}
              <div className="mb-1 mt-2 text-[var(--muted)]">{t12(language, 'Body material (appearance)', 'Gövde malzemesi (görünüm)')}</div>
              <select
                data-testid="part-appearance-select"
                value={doc.appearance?.materialId ?? ''}
                onChange={(e) => {
                  const id = e.target.value;
                  const next = { ...doc };
                  if (id) next.appearance = { materialId: id, ...(doc.appearance?.tint ? { tint: doc.appearance.tint } : {}) };
                  else delete next.appearance;
                  st.setDoc(next);
                  if (id && !realismLive) useRealism.getState().setLive({ enabled: true });
                }}
                className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]"
              >
                <option value="">{t12(language, 'Automatic (from mass material)', 'Otomatik (kütle malzemesinden)')}</option>
                {RENDER_MATERIAL_GROUPS.map((g) => (
                  <optgroup key={g.id} label={language === 'tr' ? g.nameTr : t12(language, g.name)}>
                    {RENDER_MATERIALS.filter((m) => m.group === g.id).map((m) => <option key={m.id} value={m.id}>{language === 'tr' ? m.nameTr : t12(language, m.name)}</option>)}
                  </optgroup>
                ))}
              </select>
              {getRenderMaterial(doc.appearance?.materialId)?.tintable && (
                <label className="mt-1.5 flex items-center gap-1.5 text-[var(--alu)]">
                  <input type="color" value={doc.appearance?.tint ?? '#2f5f9e'} onChange={(e) => st.setDoc({ ...doc, appearance: { materialId: doc.appearance!.materialId, tint: e.target.value } })} />
                  {t12(language, 'Colour', 'Renk')}
                </label>
              )}
            </div>
          )}
          {mode === 'sketch' && hud.readout && (
            <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-2 py-0.5 font-mono text-[12px] text-[var(--ink)]">{hud.readout}</div>
          )}
          {toast && <div className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-3 py-1.5 text-[12px] text-[var(--ink)] shadow-lg">{toast}</div>}
          {showHelp && (
            <div className="absolute right-3 top-3 z-30 w-72 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[11px] leading-relaxed text-[var(--alu)] shadow-xl">
              <div className="mb-1 font-semibold text-[var(--ink)]">{t12(language, 'Shortcuts', 'Kısayollar')}</div>
              <div className="grid grid-cols-[70px_1fr] gap-x-2 font-mono">
                <span>S</span><span>{t12(language, 'New sketch / Select', 'Yeni eskiz / Seç')}</span>
                <span>L R C A</span><span>{t12(language, 'Line, Rect, Circle, Arc', 'Çizgi, Dikdörtgen, Daire, Yay')}</span>
                <span>T</span><span>{t12(language, 'Trim', 'Buda (Trim)')}</span>
                <span>D</span><span>{t12(language, 'Dimension', 'Ölçü')}</span>
                <span>H / V</span><span>{t12(language, 'Horizontal/vertical', 'Seçiliye yatay/dikey')}</span>
                <span>X</span><span>{t12(language, 'Construction', 'Yapı çizgisi')}</span>
                <span>Del</span><span>{t12(language, 'Delete', 'Sil')}</span>
                <span>Ctrl+Z/Y</span><span>{t12(language, 'Undo/Redo', 'Geri/İleri')}</span>
                <span>Ctrl+Enter</span><span>{t12(language, 'Finish sketch', 'Eskizi bitir')}</span>
                <span>E</span><span>{t12(language, 'Extrude', 'Ekstrüzyon')}</span>
                <span>F</span><span>{t12(language, 'Fit', 'Sığdır')}</span>
                <span>{t12(language, 'Mouse', 'Fare')}</span><span>{t12(language, 'In sketch: right = pan, middle = orbit', 'Eskizde: sağ = kaydır, orta = döndür')}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3 h-6 border-t border-[var(--line)] bg-[var(--bg-1)] px-3 text-[10px] font-mono text-[var(--muted)]">
        <span className="truncate">{hint}</span>
        <span className="ml-auto flex shrink-0 items-center gap-3 font-mono">
          {mode === 'sketch' && hud.cursor && <span>u {hud.cursor.x.toFixed(2)} · v {hud.cursor.y.toFixed(2)} mm</span>}
          {mode === 'sketch' && hud.snap && <span className="text-[var(--ok)]">{hud.snap}</span>}
          {mode === 'sketch' && draft && (
            <span data-testid="sketch-status" data-state={conflicting ? 'conflict' : !sketchReport ? 'unknown' : draft.entities.length === 0 ? 'empty' : dof === 0 ? 'full' : 'under'} className={conflicting ? 'text-[var(--bad)]' : sketchReport && dof === 0 && draft.entities.length ? 'text-[var(--ok)]' : 'text-[var(--cyan)]'}>
              {conflicting
                ? `${t12(language, 'Conflicting constraints', 'Çelişen kısıtlar')} (${conflicting})`
                : !sketchReport ? t12(language, 'Loading solver…', 'Çözücü yükleniyor…')
                : draft.entities.length === 0 ? t12(language, 'Empty sketch', 'Boş eskiz')
                : dof === 0 ? t12(language, 'Fully defined', 'Tam tanımlı')
                : `${t12(language, 'Under-defined', 'Eksik tanımlı')} · ${dof} ${t12(language, 'DOF free', 'serbestlik')}`}
              {sketchReport && sketchReport.redundant.length > 0 && ` · ${sketchReport.redundant.length} ${t12(language, 'redundant', 'gereksiz')}`}
            </span>
          )}
          {mode === 'sketch' && prof && (
            <span className={prof.auto.length ? 'text-[var(--ok)]' : 'text-[var(--warn)]'}>
              {prof.auto.length ? `${prof.auto.length} ${t12(language, 'closed profile(s)', 'kapalı profil')}` : t12(language, 'no closed profile', 'kapalı profil yok')}
              {prof.openEdges > 0 && ` · ${prof.openEdges} ${t12(language, 'open edges', 'açık kenar')}`}
            </span>
          )}
        </span>
      </div>

      {/* ─── 2D Sketch Pattern / Array Modal ─── */}
      {isSketchArrayModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="relative w-full max-w-sm rounded-[var(--radius-m)] border border-[var(--line-strong)] bg-[var(--bg-1)] p-4 shadow-2xl text-[12px] text-[var(--ink)]">
            <div className="mb-3 flex items-center justify-between border-b border-[var(--line)] pb-2">
              <div className="flex items-center gap-1.5 font-semibold text-[var(--cyan)]">
                <Grid size={15} />
                <span>{t12(language, '2D Sketch Array', '2D Eskiz Çoğaltma (Array)')}</span>
              </div>
              <button
                type="button"
                onClick={() => setIsSketchArrayModalOpen(false)}
                className="rounded p-1 text-[var(--muted)] hover:text-[var(--ink)] hover:bg-[var(--hover)] cursor-pointer"
              >
                <X size={15} />
              </button>
            </div>

            {/* Pattern Type Tabs */}
            <div className="mb-3 flex rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-0.5">
              <button
                type="button"
                onClick={() => setArrayTab('linear')}
                className={`flex-1 rounded py-1 text-center font-medium ${arrayTab === 'linear' ? 'bg-[var(--bg-0)] text-[var(--cyan)] shadow-sm' : 'text-[var(--muted)] hover:text-[var(--ink)]'}`}
              >
                {t12(language, 'Linear', 'Doğrusal Dizi')}
              </button>
              <button
                type="button"
                onClick={() => setArrayTab('circular')}
                className={`flex-1 rounded py-1 text-center font-medium ${arrayTab === 'circular' ? 'bg-[var(--bg-0)] text-[var(--cyan)] shadow-sm' : 'text-[var(--muted)] hover:text-[var(--ink)]'}`}
              >
                {t12(language, 'Circular', 'Dairesel Dizi')}
              </button>
            </div>

            {arrayTab === 'linear' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Count X (n1)', 'X Adedi (n1)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCountX} onChange={(v) => setArrCountX(Math.max(1, Math.round(v)))} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Spacing X (mm)', 'X Aralığı (mm)')}</span>
                  <div className="w-24">
                    <NumberField value={arrStepX} onChange={(v) => setArrStepX(v)} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Count Y (n2)', 'Y Adedi (n2)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCountY} onChange={(v) => setArrCountY(Math.max(1, Math.round(v)))} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Spacing Y (mm)', 'Y Aralığı (mm)')}</span>
                  <div className="w-24">
                    <NumberField value={arrStepY} onChange={(v) => setArrStepY(v)} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Angle (°)', 'Açı (°)')}</span>
                  <div className="w-24">
                    <NumberField value={arrAngle} onChange={(v) => setArrAngle(v)} />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Center X (mm)', 'Merkez X (mm)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCircCenterX} onChange={(v) => setArrCircCenterX(v)} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Center Y (mm)', 'Merkez Y (mm)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCircCenterY} onChange={(v) => setArrCircCenterY(v)} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Total Count (n)', 'Toplam Adet (n)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCircCount} onChange={(v) => setArrCircCount(Math.max(2, Math.round(v)))} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{t12(language, 'Total Angle (°)', 'Toplam Açı (°)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCircAngle} onChange={(v) => setArrCircAngle(v)} />
                  </div>
                </div>
              </div>
            )}

            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => setIsSketchArrayModalOpen(false)}
                className="flex-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] py-1.5 text-center font-medium text-[var(--muted)] hover:bg-[var(--hover)] hover:text-[var(--ink)] cursor-pointer"
              >
                {t12(language, 'Cancel', 'Vazgeç')}
              </button>
              <button
                type="button"
                onClick={() => {
                  if (arrayTab === 'linear') {
                    st.applySketchLinearPattern(arrCountX, arrStepX, arrCountY, arrStepY, arrAngle);
                  } else {
                    st.applySketchCircularPattern(arrCircCenterX, arrCircCenterY, arrCircCount, arrCircAngle);
                  }
                  setIsSketchArrayModalOpen(false);
                  ping(t12(language, 'Pattern applied', 'Çoğaltma uygulandı'));
                }}
                className="flex-1 rounded-[var(--radius-s)] bg-[var(--cyan)] py-1.5 text-center font-semibold text-[var(--accent-ink)] hover:opacity-90 cursor-pointer"
              >
                {t12(language, 'Apply', 'Uygula')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* ─── AutoCAD / 2D CAD Dynamic Block Library Modal ─── */}
      {isDynModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm animate-in fade-in duration-150">
          <div className="relative w-full max-w-6xl h-[85vh] rounded-[var(--radius-m)] border border-[var(--line-strong)] bg-[var(--bg-0)] shadow-2xl flex flex-col overflow-hidden">
            <div className="flex items-center justify-between px-4 py-2.5 bg-[var(--bg-1)] border-b border-[var(--line)]">
              <div className="flex items-center gap-2">
                <Sparkles size={16} className="text-cyan-400" />
                <span className="text-xs font-bold text-[var(--cyan)] font-mono">
                  {t12(language, 'ALUCAD DYNAMIC BLOCKS LIBRARY', 'ALUCAD DİNAMİK BLOK KÜTÜPHANESİ')}
                </span>
                <span className="text-[10px] text-[var(--muted)] font-mono">2D CAD & Part Modeler</span>
              </div>
              <button
                type="button"
                onClick={() => setIsDynModalOpen(false)}
                className="p-1 text-[var(--muted)] hover:text-white rounded hover:bg-[var(--bg-2)] transition-colors cursor-pointer"
              >
                <X size={16} />
              </button>
            </div>
            <div className="flex-1 min-h-0 overflow-hidden">
              <DynamicBlockConfigurator
                onClose={() => setIsDynModalOpen(false)}
                onStampToSketch={(blockDef, params) => {
                  st.stampDynamicBlock(blockDef.id, { x: 0, y: 0 }, params);
                  setIsDynModalOpen(false);
                  ping(t12f(language, 'Added {name} to sketch', '{name} eskize eklendi', { name: t12(language, blockDef.name, blockDef.nameTr || blockDef.name) }));
                }}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

export default PartStudio;
