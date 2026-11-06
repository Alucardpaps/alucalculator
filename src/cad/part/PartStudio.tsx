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
} from 'lucide-react';
import { springRateEN13906, lineChain, curveChain, sheetMetalFlatDxf, type ShellFace, type EdgeFlangeSpec } from './advancedFeatures';
import { TEMPLATES, buildTemplate } from './templates';
import { addPolygon, addSlot, addRoundedRect, addGear, addIBeam, addAngle, addTSlot40, addKeywaySlot, keywayFor, IPE, ANGLES } from './sketchHelpers';
import { massProperties, principalMoments, measureOne, measureTwo } from './inspect';
import { ENGINEERING_MATERIALS } from '@/lib/parametric/materials';
import { PLANE_CONSTRAINTS, refLabel, type RefEntity, type PlaneConstraint } from './refGeometry';
import { THREAD_FORMS, pipeThreadSizes, pipeThreadPreset, type HelixProfile } from './threadFeatures';
import { useI18nStore } from '@/store/i18nStore';
import { usePartStore, activeSketchFeature, type SketchTool } from './partStore';
import { usePartHud } from './PartViewport';
import {
  regenerate, volumeOf, toBinarySTL, ORIGIN_PLANES, newSketchFeature, entityFromSource,
  type Feature, type ExtrudeFeature, type RevolveFeature, type HoleFeature, type ThreadFeature,
  type LinearPatternFeature, type CircularPatternFeature, type MirrorFeature,
  type HoleType, type ThreadStandard, type SketchFeature, type Operation,
  ORIGIN_PLANES as PLANES,
} from './features';
import { deleteEntities, remainingDof, solveSketch, skId, type SkConstraint } from './sketch';
import { detectProfiles } from './profiles';
import { DynamicBlockConfigurator } from '@/cad/components/DynamicBlockConfigurator';
import { useDesignStore, customCADGeometries } from '@/design-studio/designStore';
import { loadCADGeometry } from '@/design-studio/cadGeometryStorage';
import { prepareStudioGeometry, resolvePartGeometry } from './partDocBridge';
import { createCustomGeometry } from '@/design-studio/geometryFactory';
import { ISO_METRIC_HOLES } from '@/design-studio/holeStandards';

const PartViewport = dynamic(() => import('./PartViewport').then((m) => m.PartViewport), { ssr: false });

export interface PartStudioProps {
  /** close button (when embedded in the 3D studio) */
  onClose?: () => void;
  /** hand finished bodies to the host (e.g. add to assembly). Geometry in mm. */
  onSendBodies?: (bodies: { name: string; geometry: THREE.BufferGeometry }[], partName: string) => void;
  /** label of the send button (e.g. 'Apply to weldment' when hosted by Weld Studio) */
  sendLabel?: string;
}

const T = (isTr: boolean, tr: string, en: string) => (isTr ? tr : en);

function Btn({ icon, label, onClick, active, disabled, title, tone, kbd }: { icon: React.ReactNode; label?: string; onClick?: () => void; active?: boolean; disabled?: boolean; title?: string; tone?: 'ok' | 'bad' | 'accent'; kbd?: string }) {
  const toneCls = tone === 'ok' ? 'bg-[var(--ok)] text-[var(--accent-ink)] border-transparent' : tone === 'bad' ? 'text-[var(--bad)]' : tone === 'accent' ? 'bg-[var(--cyan)] text-[var(--accent-ink)] border-transparent' : '';
  return (
    <button
      type="button"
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
      {label && <span className="whitespace-nowrap">{label}</span>}
    </button>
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
  'sketch-missing': ['Eskiz bulunamadı', 'Sketch missing'],
  'crosses-axis': ['Profil ekseni kesiyor', 'Profile crosses the axis'],
  axis: ['Eksen geçersiz', 'Invalid axis'],
  'nothing-to-cut': ['Kesilecek gövde yok', 'Nothing to cut'],
  'no-intersection': ['Gövdeyle kesişmiyor', 'Does not touch a body'],
  empty: ['Boş sonuç', 'Empty result'],
  'shell-too-thick': ['Et kalınlığı parça için fazla', 'Wall is too thick for this part'],
  'sweep-profile': ['Profil eskizinde kapalı bir şekil yok', 'The profile sketch has no closed shape'],
  'sweep-path': ['Yol eskizi tek bir çizgi/yay zinciri olmalı', 'The path sketch must be one chain of lines / arcs'],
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

/** Labelled ribbon group (Features / Modify / Reference …). */
function Group({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex shrink-0 flex-col border-r border-[var(--line)] px-1 last:border-r-0">
      <div className="flex items-end gap-0.5">{children}</div>
      <span className="text-center text-[9px] uppercase tracking-wide text-[var(--muted)]">{label}</span>
    </div>
  );
}

export function PartStudio({ onClose, onSendBodies, sendLabel }: PartStudioProps) {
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

  const regen = useMemo(() => regenerate(doc, undefined, baseGeometry), [doc, baseGeometry]);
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
        else if (k === 'h') addRelation('horizontal');
        else if (k === 'v') addRelation('vertical');
        else if (k === 'delete' || k === 'backspace') deleteSelection();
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
    sk = deleteEntities(sk, ents);
    s.commitDraft(sk, { solve: false });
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
  function addRelation(type: 'horizontal' | 'vertical' | 'equal' | 'perpendicular' | 'parallel') {
    const s = usePartStore.getState();
    if (!s.draft) return;
    const ents = selEntities();
    const lines = ents.filter((id) => s.draft!.entities.find((e) => e.id === id)?.type === 'line');
    const add: SkConstraint[] = [];
    if (type === 'horizontal' || type === 'vertical') {
      for (const l of lines) {
        if (s.draft.constraints.some((c) => (c.type === 'horizontal' || c.type === 'vertical') && c.line === l)) continue;
        add.push({ id: skId(type[0].toUpperCase()), type, line: l });
      }
    } else {
      const pool = type === 'equal' ? ents : lines;
      if (pool.length < 2) { ping(T(isTr, 'İki öğe seçin (Shift ile)', 'Select two items (Shift)')); return; }
      for (let i = 1; i < pool.length; i++) add.push({ id: skId('R'), type, a: pool[0], b: pool[i] } as SkConstraint);
    }
    if (!add.length) { ping(T(isTr, 'Önce bir çizgi seçin', 'Select a line first')); return; }
    s.commitDraft({ ...s.draft, constraints: [...s.draft.constraints, ...add] });
  }
  function finish() {
    const r = usePartStore.getState().finishSketch();
    if (!r) return;
    const d = usePartStore.getState().doc;
    const used = d.features.some((f) => 'sketchId' in f && f.sketchId === r.featureId);
    if (r.hasProfile && !used) {
      usePartStore.getState().openFeature('extrude', { sketchId: r.featureId });
      ping(T(isTr, 'Profil hazır: mesafeyi girip ✓ ile katı oluşturun', 'Profile ready: set the distance and press ✓'));
    } else if (!r.hasProfile) ping(T(isTr, 'Eskizde kapalı profil yok — katı için kapalı bir şekil çizin', 'No closed profile in this sketch'));
  }

  // ── output ──
  const totalVolume = regen.bodies.reduce((a, b) => a + volumeOf(b.geometry), 0);
  const downloadSTL = () => {
    if (!regen.bodies.length) return;
    const blob = new Blob([toBinarySTL(regen.bodies.map((b) => b.geometry))], { type: 'model/stl' });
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
  const dof = draft ? remainingDof(draft) : 0;
  const solveState = draft ? solveSketch(draft, { iterations: 1 }) : null;

  const sketches = doc.features.filter((f): f is SketchFeature => f.type === 'sketch');

  // ───────────────────────────── ribbon ─────────────────────────────
  const toolBtn = (t: SketchTool, icon: React.ReactNode, label: string, kbd: string) => (
    <Btn icon={icon} label={label} kbd={kbd} active={tool === t} onClick={() => st.setTool(t)} />
  );

  const dynBlockBtn = (
    <Btn
      icon={<Sparkles size={15} className="text-cyan-400" />}
      label={T(isTr, 'Dinamik Blok', 'Dyn Block')}
      onClick={() => setIsDynModalOpen(true)}
      title={T(
        isTr,
        'AutoCAD / 2D CAD Dinamik Blok Kütüphanesini Aç (Flanş, Dişli, Kasnak, Profil, Cıvata vb.)',
        'Open AutoCAD / 2D CAD Dynamic Blocks Library (Flanges, Gears, Pulleys, Profiles, Bolts, etc.)'
      )}
    />
  );

  const ribbon = mode === 'sketch' ? (
    <>
      {toolBtn('select', <MousePointer2 size={15} />, T(isTr, 'Seç', 'Select'), 'S')}
      <Sep />
      {toolBtn('point', <CircleDot size={15} />, T(isTr, 'Nokta', 'Point'), 'P')}
      {toolBtn('line', <Slash size={15} />, T(isTr, 'Çizgi', 'Line'), 'L')}
      {toolBtn('rect', <Square size={15} />, T(isTr, 'Dikdörtgen', 'Rectangle'), 'R')}
      {toolBtn('circle', <CircleIcon size={15} />, T(isTr, 'Daire', 'Circle'), 'C')}
      {toolBtn('arc', <Spline size={15} />, T(isTr, 'Yay (3 nk)', 'Arc 3-pt'), 'A')}
      <Btn icon={<CornerDownRight size={15} />} label={T(isTr, 'Yapı çizgisi', 'Construction')} kbd="X" active={st.construction} onClick={toggleConstructionSel} title={T(isTr, 'Seçili öğeleri yapı çizgisine çevir / yeni çizimleri yapı çizgisi yap', 'Toggle construction for selection / new geometry')} />
      <Btn
        icon={<span className="font-mono text-[12px] font-bold tracking-tighter text-[var(--cyan)]">⸺·⸺</span>}
        label={T(isTr, 'Eksen Çizgisi', 'Centerline')}
        active={st.centerline || (!!st.draft?.entities.some((e) => e.type === 'line' && (e as any).centerline && st.selection.includes(e.id)))}
        onClick={toggleCenterlineSel}
        title={T(isTr, 'Seçili çizgiyi Dönme Ekseni ve Çap Ölçüsü için Eksen Çizgisine dönüştür', 'Convert selected line to Centerline for Revolve Axis & Diametric Dimensions')}
      />
      <Sep />
      {toolBtn('trim', <Scissors size={15} />, T(isTr, 'Buda (Trim)', 'Trim'), 'T')}
      <div className="flex items-center gap-1">
        {toolBtn('fillet', <Spline size={15} className="rotate-90" />, T(isTr, 'Radius', 'Fillet'), '')}
        {tool === 'fillet' && (
          <div className="flex items-center gap-0.5 rounded border border-[var(--cyan)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[11px]">
            <span className="font-mono font-bold text-[var(--cyan)]">R:</span>
            <input
              type="number"
              value={st.filletRadius}
              onChange={(e) => st.setFilletRadius(Number(e.target.value))}
              className="w-10 bg-transparent text-right font-mono text-[11px] text-[var(--ink)] outline-none"
              title={T(isTr, 'Radius yarıçapı (mm)', 'Fillet radius (mm)')}
            />
            <span className="text-[10px] text-[var(--muted)]">mm</span>
          </div>
        )}
      </div>
      <div className="flex items-center gap-1">
        {toolBtn('chamfer', <Slash size={15} className="rotate-45" />, T(isTr, 'Pah', 'Chamfer'), '')}
        {tool === 'chamfer' && (
          <div className="flex items-center gap-0.5 rounded border border-[var(--cyan)] bg-[var(--bg-2)] px-1.5 py-0.5 text-[11px]">
            <span className="font-mono font-bold text-[var(--cyan)]">d:</span>
            <input
              type="number"
              value={st.chamferDistance}
              onChange={(e) => st.setChamferDistance(Number(e.target.value))}
              className="w-10 bg-transparent text-right font-mono text-[11px] text-[var(--ink)] outline-none"
              title={T(isTr, 'Pah mesafesi (mm)', 'Chamfer distance (mm)')}
            />
            <span className="text-[10px] text-[var(--muted)]">mm</span>
          </div>
        )}
      </div>
      <Sep />
      {toolBtn('dimension', <Ruler size={15} />, T(isTr, 'Ölçü', 'Dimension'), 'D')}
      <Btn icon={<Hexagon size={15} />} label={T(isTr, 'Şekiller', 'Shapes')} active={showShapes} onClick={() => setShowShapes((v) => !v)} title={T(isTr, 'Çokgen, kanal, dişli, IPE, köşebent, T-kanal, kama yuvası', 'Polygon, slot, gear, IPE, angle, T-slot, keyway')} />
      {dynBlockBtn}
      <Btn
        icon={<Grid size={15} />}
        label={T(isTr, 'Çoğalt (Array)', 'Array')}
        onClick={() => {
          if (!st.selection.length) {
            ping(T(isTr, 'Önce çoğaltılacak çizgileri/noktaları seçin', 'Select entities to pattern first'));
            return;
          }
          setIsSketchArrayModalOpen(true);
        }}
        title={T(isTr, '2D Çoğaltma: Doğrusal veya Dairesel Dizi', '2D Pattern: Linear or Circular Array')}
      />
      <Btn icon={<GripHorizontal size={15} />} label={T(isTr, 'Yatay', 'Horizontal')} kbd="H" onClick={() => addRelation('horizontal')} />
      <Btn icon={<GripVertical size={15} />} label={T(isTr, 'Dikey', 'Vertical')} kbd="V" onClick={() => addRelation('vertical')} />
      <Btn icon={<Equal size={15} />} label={T(isTr, 'Eşit', 'Equal')} onClick={() => addRelation('equal')} />
      <Btn icon={<span className="font-bold">⊥</span>} label={T(isTr, 'Dik', 'Perp.')} onClick={() => addRelation('perpendicular')} />
      <Btn icon={<span className="font-bold">∥</span>} label={T(isTr, 'Paralel', 'Parallel')} onClick={() => addRelation('parallel')} />
      <Sep />
      <Btn icon={<Trash2 size={15} />} label={T(isTr, 'Sil', 'Delete')} kbd="Del" onClick={deleteSelection} disabled={!st.selection.length} />
      <Btn icon={<Undo2 size={15} />} label={T(isTr, 'Geri', 'Undo')} kbd="Ctrl+Z" onClick={st.undoSketch} disabled={!st.draftPast.length} />
      <Btn icon={<Redo2 size={15} />} label={T(isTr, 'İleri', 'Redo')} kbd="Ctrl+Y" onClick={st.redoSketch} disabled={!st.draftFuture.length} />
      <Sep />
      <label className="flex flex-col items-center gap-0.5 px-1 text-[10px] text-[var(--muted)]">
        <select value={st.gridStep} onChange={(e) => st.setGridStep(Number(e.target.value))} className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-0.5 text-[11px] text-[var(--ink)]">
          {[0, 0.5, 1, 2, 5, 10].map((g) => <option key={g} value={g}>{g === 0 ? T(isTr, 'kapalı', 'off') : `${g} mm`}</option>)}
        </select>
        {T(isTr, 'Izgara', 'Grid snap')}
      </label>
      <Btn icon={<Maximize2 size={15} />} label={T(isTr, 'Normal bak', 'Look at')} onClick={() => st.requestView('normal')} />
      <div className="flex-1" />
      <Btn icon={<X size={15} />} label={T(isTr, 'Vazgeç', 'Cancel')} onClick={st.cancelSketch} tone="bad" />
      <Btn icon={<Check size={15} />} label={T(isTr, 'Eskizi bitir', 'Finish sketch')} kbd="Ctrl+Enter" onClick={finish} tone="ok" />
    </>
  ) : (
    <>
      <Group label={T(isTr, 'Eskiz', 'Sketch')}>
        <Btn icon={<PenLine size={15} />} label={T(isTr, 'Yeni eskiz', 'New sketch')} kbd="S" active={mode === 'pickPlane'} onClick={st.beginPickPlane} tone={regen.bodies.length === 0 && mode === 'model' ? 'accent' : undefined} />
        {dynBlockBtn}
        <Btn icon={<LayoutTemplate size={15} />} label={T(isTr, 'Şablonlar', 'Templates')} active={showTemplates || !!st.templateFace} onClick={() => { setShowTemplates((v) => !v); st.setTemplateFace(null); }} title={T(isTr, 'Katalog parçaları düzenlenebilir özellik geçmişi olarak', 'Catalogue parts as editable feature history')} />
      </Group>
      <Group label={T(isTr, 'Özellikler', 'Features')}>
        <Btn icon={<Box size={15} />} label={T(isTr, 'Ekstrüzyon', 'Extrude')} kbd="E" disabled={!sketches.length} onClick={() => st.openFeature('extrude')} />
        <Btn icon={<Scissors size={15} />} label={T(isTr, 'Ekstrüzyon kes', 'Extrude cut')} disabled={!sketches.length || !regen.bodies.length} onClick={() => st.openFeature('extrude', { operation: 'cut' })} />
        <Btn icon={<RotateCw size={15} />} label={T(isTr, 'Döndür', 'Revolve')} disabled={!sketches.length} onClick={() => st.openFeature('revolve')} />
        <Btn icon={<Route size={15} />} label="Sweep" disabled={sketches.length < 2} onClick={() => st.openFeature('sweep')} title={T(isTr, 'Kapalı profili bir yol boyunca süpür', 'Sweep a closed profile along a path')} />
        <Btn icon={<Shapes size={15} />} label="Loft" disabled={sketches.length < 2} onClick={() => st.openFeature('loft')} title={T(isTr, 'İki veya daha fazla profil arasında geçişli katı', 'Blend a solid through two or more profiles')} />
        <Btn icon={<Columns3 size={15} />} label="Rib" disabled={!sketches.length || !regen.bodies.length} onClick={() => st.openFeature('rib')} title={T(isTr, 'Açık eskizden gövdeye kadar uzanan takviye kaburgası', 'Stiffening rib from an open sketch, filled up to the body')} />
        <Btn icon={<Waves size={15} />} label={T(isTr, 'Helis/Spiral', 'Helix/Spiral')} onClick={() => st.openFeature('coil')} title={T(isTr, 'Yay, helisel kanal veya düz spiral', 'Spring, helical groove or flat spiral')} />
        <Btn icon={<CircleDot size={15} />} label={T(isTr, 'Delik Aç', 'Hole')} disabled={!regen.bodies.length} onClick={() => st.openFeature('hole')} />
        <Btn icon={<Disc size={15} />} label={T(isTr, 'Diş Aç', 'Thread')} disabled={!regen.bodies.length} onClick={() => st.openFeature('thread')} />
      </Group>
      <Group label={T(isTr, 'Düzenle', 'Modify')}>
        <Btn icon={<SquareRoundCorner size={15} />} label={T(isTr, 'Radius', 'Fillet')} disabled={!regen.bodies.length} onClick={() => st.openFeature('fillet')} title={T(isTr, 'Seçili kenarları yuvarlat (sabit yarıçap)', 'Round picked edges (constant radius)')} />
        <Btn icon={<Slash size={15} />} label={T(isTr, 'Pah', 'Chamfer')} disabled={!regen.bodies.length} onClick={() => st.openFeature('chamfer')} title={T(isTr, 'Seçili kenarlara eşit mesafeli pah', 'Equal-distance chamfer on picked edges')} />
        <Btn icon={<TriangleRight size={15} />} label="Draft" disabled={!regen.bodies.length} onClick={() => st.openFeature('draft')} title={T(isTr, 'Kalıptan çıkma açısı: seçili yüzleri nötr düzlemden eğ', 'Mould draft: tilt picked faces about the neutral plane')} />
        <Btn icon={<PackageOpen size={15} />} label={T(isTr, 'Kabuk', 'Shell')} disabled={!regen.bodies.length} onClick={() => st.openFeature('shell')} title={T(isTr, 'Gövdeyi sabit et kalınlığıyla boşalt', 'Hollow the body with a constant wall')} />
      </Group>
      <Group label={T(isTr, 'Yüzey · Sac', 'Surface · Sheet')}>
        <Btn icon={<Layers3 size={15} />} label={T(isTr, 'Yüzey', 'Surface')} disabled={!sketches.length} onClick={() => st.openFeature('surface')} title={T(isTr, 'Eğriden yüzey: ekstrüzyon, döndürme, loft, sweep', 'Surface from curves: extrude, revolve, loft, sweep')} />
        <Btn icon={<SquareStack size={15} />} label={T(isTr, 'Kalınlaştır', 'Thicken')} disabled={!doc.features.some((x) => x.type === 'surface')} onClick={() => st.openFeature('thicken')} title={T(isTr, 'Yüzeyi sabit kalınlıkta katıya çevir', 'Turn a surface into a solid of constant thickness')} />
        <Btn icon={<FoldVertical size={15} />} label={T(isTr, 'Sac flanş', 'Sheet flange')} disabled={!sketches.length} onClick={() => st.openFeature('sheetMetal')} title={T(isTr, 'Açık eskizden bükümlü sac (DIN 6935 açınım)', 'Folded sheet from an open sketch (DIN 6935 flat length)')} />
      </Group>
      <Group label={T(isTr, 'Çoğalt', 'Pattern')}>
        <Btn icon={<Grid size={15} />} label={T(isTr, 'Doğrusal', 'Linear')} disabled={!regen.bodies.length} onClick={() => st.openFeature('linearPattern')} title={T(isTr, 'Doğrusal çoğaltma', 'Linear pattern')} />
        <Btn icon={<Repeat size={15} />} label={T(isTr, 'Dairesel', 'Circular')} disabled={!regen.bodies.length} onClick={() => st.openFeature('circularPattern')} title={T(isTr, 'Dairesel çoğaltma', 'Circular pattern')} />
        <Btn icon={<FlipHorizontal size={15} />} label={T(isTr, 'Aynala', 'Mirror')} disabled={!regen.bodies.length} onClick={() => st.openFeature('mirror')} />
      </Group>
      <Group label={T(isTr, 'Gövdeler', 'Bodies')}>
        <Btn icon={<Merge size={15} />} label={T(isTr, 'Birleştir', 'Combine')} disabled={regen.bodies.length < 2} onClick={() => st.openFeature('combine')} title={T(isTr, 'Gövdeleri birleştir / çıkar / kesiştir', 'Add / subtract / intersect bodies')} />
        <Btn icon={<Split size={15} />} label={T(isTr, 'Böl', 'Split')} disabled={!regen.bodies.length} onClick={() => st.openFeature('split')} title={T(isTr, 'Gövdeyi bir düzlemle ikiye böl', 'Split bodies with a plane')} />
        <Btn icon={<Move size={15} />} label={T(isTr, 'Taşı/Kopyala', 'Move/Copy')} disabled={!regen.bodies.length} onClick={() => st.openFeature('moveBody')} title={T(isTr, 'Gövdeyi ötele, döndür veya kopyala', 'Translate, rotate or copy bodies')} />
        <Btn icon={<Scaling size={15} />} label={T(isTr, 'Ölçekle', 'Scale')} disabled={!regen.bodies.length} onClick={() => st.openFeature('scaleBody')} title={T(isTr, 'Gövdeyi ölçekle', 'Scale bodies')} />
      </Group>
      <Group label={T(isTr, 'Referans', 'Reference')}>
        <Btn icon={<SquareDashed size={15} />} label={T(isTr, 'Düzlem', 'Plane')} onClick={() => st.openFeature('refPlane')} title={T(isTr, 'Ötelenmiş veya açılı referans düzlem (üzerinde eskiz çizilebilir)', 'Offset or angled reference plane (sketch on it)')} />
        <Btn icon={<Axis3d size={15} />} label={T(isTr, 'Eksen', 'Axis')} onClick={() => st.openFeature('refAxis')} title={T(isTr, 'Referans eksen: orijin ekseni, iki düzlem kesişimi veya iki nokta', 'Reference axis: origin axis, two-plane intersection or two points')} />
        <Btn icon={<Crosshair size={15} />} label={T(isTr, 'Nokta', 'Point')} onClick={() => st.openFeature('refPoint')} title={T(isTr, 'Referans nokta', 'Reference point')} />
      </Group>
      <Group label={T(isTr, 'İncele', 'Inspect')}>
        <Btn icon={<Ruler size={15} />} label={T(isTr, 'Ölç', 'Measure')} active={st.inspect === 'measure'} disabled={!regen.bodies.length} onClick={() => st.setInspect('measure')} title={T(isTr, 'Kenar, yüz, köşe seçerek ölç', 'Measure by picking edges, faces, vertices')} />
        <Btn icon={<Weight size={15} />} label={T(isTr, 'Kütle', 'Mass')} active={st.inspect === 'mass'} disabled={!regen.bodies.length} onClick={() => st.setInspect('mass')} title={T(isTr, 'Hacim, kütle, ağırlık merkezi, atalet', 'Volume, mass, centre of gravity, inertia')} />
        <Btn icon={<Slice size={15} />} label={T(isTr, 'Kesit', 'Section')} active={st.section.on} disabled={!regen.bodies.length} onClick={() => st.setSection({ on: !st.section.on })} title={T(isTr, 'Kesit görünümü', 'Section view')} />
      </Group>
      <Group label={T(isTr, 'Geçmiş', 'History')}>
        <Btn icon={<Undo2 size={15} />} label={T(isTr, 'Geri', 'Undo')} kbd="Ctrl+Z" onClick={st.undoDoc} disabled={!st.docPast.length} />
        <Btn icon={<Redo2 size={15} />} label={T(isTr, 'İleri', 'Redo')} kbd="Ctrl+Y" onClick={st.redoDoc} disabled={!st.docFuture.length} />
      </Group>
      <Group label={T(isTr, 'Görünüm', 'View')}>
        <Btn icon={<span className="text-[11px] font-bold">ISO</span>} label={T(isTr, 'İzometrik', 'Iso')} onClick={() => st.requestView('iso')} />
        <Btn icon={<span className="text-[11px] font-bold">F</span>} label={T(isTr, 'Ön', 'Front')} onClick={() => st.requestView('front')} />
        <Btn icon={<span className="text-[11px] font-bold">T</span>} label={T(isTr, 'Üst', 'Top')} onClick={() => st.requestView('top')} />
        <Btn icon={<span className="text-[11px] font-bold">R</span>} label={T(isTr, 'Sağ', 'Right')} onClick={() => st.requestView('right')} />
        <Btn icon={<Maximize2 size={15} />} label={T(isTr, 'Sığdır', 'Fit')} kbd="F" onClick={() => st.requestView('fit')} />
      </Group>
      <div className="flex-1" />
      <Btn icon={<Download size={15} />} label="STL" onClick={downloadSTL} disabled={!regen.bodies.length} />
      {onSendBodies && (
        <Btn
          icon={<Send size={15} />}
          label={sendLabel ?? T(isTr, 'Montaja gönder', 'Send to assembly')}
          tone="accent"
          disabled={!regen.bodies.length}
          onClick={() => {
            onSendBodies(regen.bodies.map((b) => ({ name: b.name, geometry: b.geometry })), doc.name);
            ping(T(isTr, 'Parça 3D sahneye gönderildi', 'Part sent to the 3D scene'));
          }}
        />
      )}
      <Btn icon={<Plus size={15} />} label={T(isTr, 'Yeni parça', 'New part')} onClick={() => { if (!doc.features.length || window.confirm(T(isTr, 'Mevcut parça silinsin mi?', 'Discard the current part?'))) st.newPart(); }} />
      {onClose && <Btn icon={<X size={15} />} label={T(isTr, 'Kapat', 'Close')} onClick={onClose} />}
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
              <span>{T(isTr, 'Delik Sihirbazı', 'Hole Wizard')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={T(isTr, 'Vazgeç (Esc)', 'Cancel (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={T(isTr, 'Tamam (Enter)', 'OK (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          {/* Hole Type selector */}
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Delik Tipi', 'Hole Type')}</label>
          <div className="mb-2 grid grid-cols-2 gap-1">
            {([
              { id: 'counterbore', label: T(isTr, 'İmbus / Havşalı', 'Counterbore') },
              { id: 'countersink', label: T(isTr, 'Konik Havşa', 'Countersink') },
              { id: 'tapped', label: T(isTr, 'Kılavuz / Dişli', 'Tapped Hole') },
              { id: 'simple', label: T(isTr, 'Basit Delik', 'Simple Hole') },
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
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Standart Ebat (ISO Metrik)', 'Standard Size (ISO Metric)')}</label>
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
            <option value="custom">{T(isTr, 'Özel Boyut (Custom)', 'Custom Size')}</option>
          </select>

          {/* Dimensions */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Delik Çapı (mm)', 'Hole Diameter (mm)')}</span>
              <div className="w-24">
                <NumberField value={hf.diameter} onChange={(v) => st.patchFeatureDraft({ diameter: v })} />
              </div>
            </div>

            {hf.holeType === 'counterbore' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Havşa Çapı (dk, mm)', 'Cbore Dia (dk, mm)')}</span>
                  <div className="w-24">
                    <NumberField value={hf.cboreDiameter ?? (hf.diameter * 1.6)} onChange={(v) => st.patchFeatureDraft({ cboreDiameter: v })} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Havşa Derinliği (t, mm)', 'Cbore Depth (t, mm)')}</span>
                  <div className="w-24">
                    <NumberField value={hf.cboreDepth ?? (hf.diameter * 0.8)} onChange={(v) => st.patchFeatureDraft({ cboreDepth: v })} />
                  </div>
                </div>
              </>
            )}

            {hf.holeType === 'countersink' && (
              <>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Havşa Çapı (dk, mm)', 'Csink Dia (dk, mm)')}</span>
                  <div className="w-24">
                    <NumberField value={hf.csinkDiameter ?? (hf.diameter * 2.0)} onChange={(v) => st.patchFeatureDraft({ csinkDiameter: v })} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Havşa Açısı (°)', 'Csink Angle (°)')}</span>
                  <div className="w-24">
                    <NumberField value={hf.csinkAngle ?? 90} onChange={(v) => st.patchFeatureDraft({ csinkAngle: v })} />
                  </div>
                </div>
              </>
            )}

            {hf.holeType === 'tapped' && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Diş Adımı / Hatve (mm)', 'Thread Pitch (mm)')}</span>
                <div className="w-24">
                  <NumberField value={hf.threadPitch ?? 1.0} onChange={(v) => st.patchFeatureDraft({ threadPitch: v })} />
                </div>
              </div>
            )}
          </div>

          {/* End Condition / Depth */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-medium text-[var(--ink)]">{T(isTr, 'Tümünden Geç', 'Through All')}</span>
              <input
                type="checkbox"
                checked={hf.isThroughAll}
                onChange={(e) => st.patchFeatureDraft({ isThroughAll: e.target.checked })}
                className="h-4 w-4 rounded accent-[var(--cyan)]"
              />
            </div>
            {!hf.isThroughAll && (
              <div className="flex items-center justify-between">
                <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Derinlik (mm)', 'Depth (mm)')}</span>
                <div className="w-24">
                  <NumberField value={hf.depth} onChange={(v) => st.patchFeatureDraft({ depth: v })} />
                </div>
              </div>
            )}
          </div>

          {/* Sketch-based Position & Points */}
          <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="mb-1 flex items-center justify-between text-[11px] font-semibold text-[var(--ink)]">
              <span>{T(isTr, 'Çizim / Nokta ile Konumlandırma', 'Position with Sketch Points')}</span>
              {hf.sketchId && <span className="font-mono text-[10px] text-[var(--cyan)]">✓ {T(isTr, 'Eskiz Bağlı', 'Linked')}</span>}
            </div>
            <div className="mb-2 text-[10px] leading-tight text-[var(--muted)]">
              {T(
                isTr,
                'Eskiz açıp istediğiniz yerlere noktalar koyun ve ölçülendirin. Çizimdeki tüm noktalara delik açılacaktır.',
                'Open a sketch to place and dimension points. Holes will be drilled at all points.'
              )}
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
                {hf.sketchId ? T(isTr, 'Konum Eskizini Düzenle', 'Edit Positions Sketch') : T(isTr, 'Çizim Aç & Noktaları Yerleştir', 'Open Sketch & Place Points')}
              </button>
              {hf.sketchId && (
                <button
                  type="button"
                  onClick={() => st.patchFeatureDraft({ sketchId: undefined })}
                  title={T(isTr, 'Eskiz bağlantısını kaldır', 'Unlink sketch')}
                  className="rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--bad)] hover:bg-[var(--hover)]"
                >
                  <X size={13} />
                </button>
              )}
            </div>
          </div>

          {/* Plane & Placement */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="text-[11px] font-medium text-[var(--ink)]">{T(isTr, 'Konum & Düzlem', 'Location & Plane')}</div>
            <label className="block text-[10px] text-[var(--muted)]">{T(isTr, 'Düzlem', 'Plane')}</label>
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
              <option value="XZ">{T(isTr, 'Üst düzlem (XZ)', 'Top plane (XZ)')}</option>
              <option value="XY">{T(isTr, 'Ön düzlem (XY)', 'Front plane (XY)')}</option>
              <option value="YZ">{T(isTr, 'Sağ düzlem (YZ)', 'Right plane (YZ)')}</option>
              {hf.planeLabel && !['Üst düzlem (XZ)', 'Ön düzlem (XY)', 'Sağ düzlem (YZ)', 'Top plane (XZ)', 'Front plane (XY)', 'Right plane (YZ)'].includes(hf.planeLabel) && (
                <option value={hf.planeLabel}>{hf.planeLabel}</option>
              )}
            </select>
            <div className="text-[10px] text-[var(--muted)] leading-tight">
              {T(isTr, '💡 3D görünümde modelin herhangi bir yüzeyine tıklayarak deliği doğrudan o yüzeye oturtabilirsiniz.', '💡 Click any planar face on the 3D model to place the hole directly on that face.')}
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
              {T(isTr, 'Delme Yönünü Çevir', 'Flip Drilling Direction')}
            </button>
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{(ERR[err] || [err, err])[isTr ? 0 : 1]}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Araç hacmi', 'Tool volume')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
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
              <span>{T(isTr, 'Diş Açma (Thread)', 'Thread Wizard')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={T(isTr, 'Vazgeç (Esc)', 'Cancel (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={T(isTr, 'Tamam (Enter)', 'OK (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          {/* Internal vs External */}
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Diş Tipi', 'Thread Type')}</label>
          <div className="mb-2 flex gap-1">
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ isInternal: true })}
              className={`flex-1 rounded-[var(--radius-s)] border px-1.5 py-1 text-[11px] font-medium ${tf.isInternal ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}
            >
              {T(isTr, 'İç Diş (Dişi / Delik)', 'Internal (Female)')}
            </button>
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ isInternal: false })}
              className={`flex-1 rounded-[var(--radius-s)] border px-1.5 py-1 text-[11px] font-medium ${!tf.isInternal ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}
            >
              {T(isTr, 'Dış Diş (Erkek / Mil)', 'External (Male)')}
            </button>
          </div>

          {/* Standard & Size */}
          <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Standart Ebat (ISO Metrik)', 'Standard Size (ISO Metric)')}</label>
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
            <option value="custom">{T(isTr, 'Özel Diş (Custom)', 'Custom Thread')}</option>
          </select>

          {/* Dimensions */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Anma Çapı (d, mm)', 'Nominal Dia (d, mm)')}</span>
              <div className="w-24">
                <NumberField value={tf.nominalDiameter} onChange={(v) => st.patchFeatureDraft({ nominalDiameter: v })} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Diş Adımı / Hatve (P, mm)', 'Pitch (P, mm)')}</span>
              <div className="w-24">
                <NumberField value={tf.pitch} onChange={(v) => st.patchFeatureDraft({ pitch: v })} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Diş Boyu (L, mm)', 'Thread Length (L, mm)')}</span>
              <div className="w-24">
                <NumberField value={tf.length} onChange={(v) => st.patchFeatureDraft({ length: v })} />
              </div>
            </div>
          </div>

          {/* Plane & Location */}
          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="text-[11px] font-medium text-[var(--ink)]">{T(isTr, 'Konum & Düzlem', 'Location & Plane')}</div>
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
              <option value="XZ">{T(isTr, 'Üst düzlem (XZ)', 'Top plane (XZ)')}</option>
              <option value="XY">{T(isTr, 'Ön düzlem (XY)', 'Front plane (XY)')}</option>
              <option value="YZ">{T(isTr, 'Sağ düzlem (YZ)', 'Right plane (YZ)')}</option>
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
              {T(isTr, 'Diş Yönünü Çevir', 'Flip Thread Direction')}
            </button>
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{(ERR[err] || [err, err])[isTr ? 0 : 1]}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Araç hacmi', 'Tool volume')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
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
              <span>{T(isTr, 'Doğrusal Çoğaltma', 'Linear Pattern')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={T(isTr, 'Vazgeç (Esc)', 'Cancel (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={T(isTr, 'Tamam (Enter)', 'OK (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Çoğaltılacak Unsur', 'Feature to Pattern')}</label>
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
            <div className="text-[11px] font-semibold text-[var(--ink)]">{T(isTr, 'Yön 1', 'Direction 1')}</div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Eksen', 'Axis')}</span>
              <select
                value={lp.dir1Axis}
                onChange={(e) => st.patchFeatureDraft({ dir1Axis: e.target.value as 'X' | 'Y' | 'Z' })}
                className="w-24 rounded border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 text-[11px]"
              >
                <option value="X">X {T(isTr, 'Ekseni', 'Axis')}</option>
                <option value="Y">Y {T(isTr, 'Ekseni', 'Axis')}</option>
                <option value="Z">Z {T(isTr, 'Ekseni', 'Axis')}</option>
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Adet (n1)', 'Count (n1)')}</span>
              <div className="w-24">
                <NumberField value={lp.dir1Count} onChange={(v) => st.patchFeatureDraft({ dir1Count: Math.max(1, Math.round(v)) })} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Aralık (d1, mm)', 'Spacing (d1, mm)')}</span>
              <div className="w-24">
                <NumberField value={lp.dir1Spacing} onChange={(v) => st.patchFeatureDraft({ dir1Spacing: v })} />
              </div>
            </div>
          </div>

          <div className="mb-2 space-y-1.5 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold text-[var(--ink)]">{T(isTr, 'Yön 2 (İkinci Boyut)', 'Direction 2')}</span>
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
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Eksen', 'Axis')}</span>
                  <select
                    value={lp.dir2Axis || (lp.dir1Axis === 'X' ? 'Y' : 'X')}
                    onChange={(e) => st.patchFeatureDraft({ dir2Axis: e.target.value as 'X' | 'Y' | 'Z' })}
                    className="w-24 rounded border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 text-[11px]"
                  >
                    <option value="X">X {T(isTr, 'Ekseni', 'Axis')}</option>
                    <option value="Y">Y {T(isTr, 'Ekseni', 'Axis')}</option>
                    <option value="Z">Z {T(isTr, 'Ekseni', 'Axis')}</option>
                  </select>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Adet (n2)', 'Count (n2)')}</span>
                  <div className="w-24">
                    <NumberField value={lp.dir2Count || 2} onChange={(v) => st.patchFeatureDraft({ dir2Count: Math.max(1, Math.round(v)) })} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Aralık (d2, mm)', 'Spacing (d2, mm)')}</span>
                  <div className="w-24">
                    <NumberField value={lp.dir2Spacing || 20} onChange={(v) => st.patchFeatureDraft({ dir2Spacing: v })} />
                  </div>
                </div>
              </>
            )}
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{(ERR[err] || [err, err])[isTr ? 0 : 1]}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Araç hacmi', 'Tool volume')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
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
              <span>{T(isTr, 'Dairesel Çoğaltma', 'Circular Pattern')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={T(isTr, 'Vazgeç (Esc)', 'Cancel (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={T(isTr, 'Tamam (Enter)', 'OK (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Çoğaltılacak Unsur', 'Feature to Pattern')}</label>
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
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Dönme Ekseni', 'Rotation Axis')}</span>
              <select
                value={cp.axis}
                onChange={(e) => st.patchFeatureDraft({ axis: e.target.value as 'X' | 'Y' | 'Z' })}
                className="w-24 rounded border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-0.5 text-[11px]"
              >
                <option value="Y">Y {T(isTr, 'Ekseni (Dikey)', 'Axis (Vertical)')}</option>
                <option value="X">X {T(isTr, 'Ekseni', 'Axis')}</option>
                <option value="Z">Z {T(isTr, 'Ekseni', 'Axis')}</option>
              </select>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Toplam Adet (n)', 'Total Count (n)')}</span>
              <div className="w-24">
                <NumberField value={cp.count} onChange={(v) => st.patchFeatureDraft({ count: Math.max(2, Math.round(v)) })} />
              </div>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Toplam Açı (°)', 'Total Angle (°)')}</span>
              <div className="w-24">
                <NumberField value={cp.totalAngle} onChange={(v) => st.patchFeatureDraft({ totalAngle: v })} />
              </div>
            </div>
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{(ERR[err] || [err, err])[isTr ? 0 : 1]}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Araç hacmi', 'Tool volume')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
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
              <span>{T(isTr, 'Aynalama', 'Mirror')}</span>
              <span className="font-mono text-[var(--muted)]">{f.name}</span>
            </div>
            <div className="flex gap-1">
              <button type="button" onClick={st.cancelFeature} title={T(isTr, 'Vazgeç (Esc)', 'Cancel (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={T(isTr, 'Tamam (Enter)', 'OK (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>

          <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Aynalanacak Unsur', 'Feature to Mirror')}</label>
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
            <label className="block text-[11px] text-[var(--muted)]">{T(isTr, 'Aynalama Düzlemi', 'Mirror Plane')}</label>
            <select
              value={mr.plane}
              onChange={(e) => st.patchFeatureDraft({ plane: e.target.value as 'XY' | 'XZ' | 'YZ' })}
              className="w-full rounded border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-1 text-[11px]"
            >
              <option value="YZ">{T(isTr, 'Sağ Düzlem (YZ)', 'Right Plane (YZ)')}</option>
              <option value="XZ">{T(isTr, 'Üst Düzlem (XZ)', 'Top Plane (XZ)')}</option>
              <option value="XY">{T(isTr, 'Ön Düzlem (XY)', 'Front Plane (XY)')}</option>
            </select>
          </div>

          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{(ERR[err] || [err, err])[isTr ? 0 : 1]}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Araç hacmi', 'Tool volume')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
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
              {op === 'new' ? T(isTr, 'Yeni gövde', 'New body') : op === 'join' ? T(isTr, 'Birleştir', 'Join') : T(isTr, 'Kes', 'Cut')}
            </button>
          ))}
        </div>
      );
      const title = f.type === 'shell' ? T(isTr, 'Kabuk', 'Shell')
        : f.type === 'loft' ? 'Loft'
          : f.type === 'coil' ? (f.mode === 'spiral' ? 'Spiral' : T(isTr, 'Helis / yay', 'Helix / coil'))
            : f.type === 'sweep' ? 'Sweep'
              : f.type === 'surface' ? T(isTr, 'Yüzey', 'Surface')
                : f.type === 'thicken' ? T(isTr, 'Kalınlaştır', 'Thicken')
                  : f.type === 'fillet' ? (f.kind === 'fillet' ? T(isTr, 'Radius (fillet)', 'Fillet') : T(isTr, 'Pah', 'Chamfer'))
                    : f.type === 'draft' ? 'Draft'
                      : f.type === 'rib' ? 'Rib'
                        : f.type === 'refPlane' ? T(isTr, 'Referans düzlem', 'Reference plane')
                          : f.type === 'refAxis' ? T(isTr, 'Referans eksen', 'Reference axis')
                            : f.type === 'refPoint' ? T(isTr, 'Referans nokta', 'Reference point')
                              : f.type === 'combine' ? T(isTr, 'Gövdeleri birleştir', 'Combine bodies')
                                : f.type === 'split' ? T(isTr, 'Gövdeyi böl', 'Split body')
                                  : f.type === 'moveBody' ? T(isTr, 'Taşı / kopyala', 'Move / copy')
                                    : f.type === 'scaleBody' ? T(isTr, 'Ölçekle', 'Scale')
                              : T(isTr, 'Sac levha · taban flanşı', 'Sheet metal · base flange');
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
            {sketchSelect(T(isTr, 'Profil (kapalı şekil)', 'Profile (closed shape)'), f.profileSketchId, profileSketches, (id) => st.patchFeatureDraft({ profileSketchId: id }))}
            {sketchSelect(T(isTr, 'Yol (çizgi / yay zinciri)', 'Path (line / arc chain)'), f.pathSketchId, sketches.filter((s) => s.id !== f.profileSketchId), (id) => st.patchFeatureDraft({ pathSketchId: id }))}
            <div className="mb-2 grid grid-cols-2 gap-1.5">
              {field(T(isTr, 'Burulma (°)', 'Twist (°)'), f.twist, (v) => st.patchFeatureDraft({ twist: v }), true)}
              {field(T(isTr, 'Bitiş ölçeği', 'End scale'), f.endScale, (v) => st.patchFeatureDraft({ endScale: Math.max(0.01, v) }))}
            </div>
            {opRow}
            <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Profil, yolun başlangıcına göre konumunu korur; yönelim dönmesi en az çerçeveyle (RMF) taşınır.', 'The profile keeps its position relative to the path start and is carried with rotation-minimising frames.')}</div>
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
                  {k === 'extrude' ? T(isTr, 'Ekstrüzyon', 'Extrude') : k === 'revolve' ? T(isTr, 'Döndür', 'Revolve') : k === 'loft' ? 'Loft' : 'Sweep'}
                </button>
              ))}
            </div>
            {f.kind !== 'loft' && sketchSelect(T(isTr, 'Eğri (açık ya da kapalı zincir)', 'Curve (open or closed chain)'), f.sketchId, sketches, (id) => st.patchFeatureDraft({ sketchId: id }))}
            {f.kind === 'extrude' && (
              <>
                <div className="mb-2">{field(T(isTr, 'Mesafe (mm)', 'Distance (mm)'), f.distance, (v) => st.patchFeatureDraft({ distance: v }))}</div>
                <div className="mb-2 flex gap-1">
                  {(['normal', 'reverse', 'symmetric'] as const).map((d) => (
                    <button key={d} type="button" className={`flex-1 ${chip(f.direction === d)}`} onClick={() => st.patchFeatureDraft({ direction: d })}>
                      {d === 'normal' ? T(isTr, 'Yön 1', 'Dir 1') : d === 'reverse' ? T(isTr, 'Ters', 'Reverse') : T(isTr, 'Simetrik', 'Mid-plane')}
                    </button>
                  ))}
                </div>
              </>
            )}
            {f.kind === 'revolve' && (
              <>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Eksen', 'Axis')}</label>
                <select value={f.axis} onChange={(e) => st.patchFeatureDraft({ axis: e.target.value })} className={sel}>
                  <option value="X">{T(isTr, 'Eskiz X ekseni', 'Sketch X axis')}</option>
                  <option value="Y">{T(isTr, 'Eskiz Y ekseni', 'Sketch Y axis')}</option>
                  {axisLines.map((en, i) => <option key={en.id} value={en.id}>{T(isTr, 'Yapı çizgisi', 'Construction line')} {i + 1}</option>)}
                </select>
                <div className="mb-2">{field(T(isTr, 'Açı (°)', 'Angle (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: Math.max(0.1, Math.min(360, v)) }))}</div>
              </>
            )}
            {f.kind === 'loft' && (
              <>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Kesit eğrileri (geçmiş sırasıyla)', 'Section curves (in history order)')}</label>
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
            {f.kind === 'sweep' && sketchSelect(T(isTr, 'Yol', 'Path'), f.pathSketchId, sketches.filter((s) => s.id !== f.sketchId), (id) => st.patchFeatureDraft({ pathSketchId: id }))}
            {surfArea !== undefined && <div className="font-mono text-[11px] text-[var(--muted)]">{T(isTr, 'Yüzey alanı', 'Surface area')} = <span className="text-[var(--cyan)]">{(surfArea / 100).toFixed(2)} cm²</span></div>}
            <div className="mt-1 text-[11px] text-[var(--muted)]">{T(isTr, 'Yüzey kalınlıksızdır; Kalınlaştır ile katıya çevirin.', 'A surface has no thickness; turn it into a solid with Thicken.')}</div>
          </>
        );
      } else if (f.type === 'thicken') {
        const surfFeatures = doc.features.filter((x) => x.type === 'surface');
        body = (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Yüzey', 'Surface')}</label>
            <select value={f.surfaceId} onChange={(e) => st.patchFeatureDraft({ surfaceId: e.target.value })} className={sel}>
              {!surfFeatures.some((s) => s.id === f.surfaceId) && <option value="">—</option>}
              {surfFeatures.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <div className="mb-2">{field(T(isTr, 'Kalınlık (mm)', 'Thickness (mm)'), f.thickness, (v) => st.patchFeatureDraft({ thickness: v }), false, true)}</div>
            <div className="mb-2 flex gap-1">
              {(['out', 'in', 'both'] as const).map((sd) => (
                <button key={sd} type="button" className={`flex-1 ${chip(f.side === sd)}`} onClick={() => st.patchFeatureDraft({ side: sd })}>
                  {sd === 'out' ? T(isTr, 'Dışa', 'Outward') : sd === 'in' ? T(isTr, 'İçe', 'Inward') : T(isTr, 'İki yöne', 'Both sides')}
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
                  {k === 'fillet' ? T(isTr, 'Radius', 'Fillet') : T(isTr, 'Pah', 'Chamfer')}
                </button>
              ))}
            </div>
            <div className="mb-2">{field(f.kind === 'fillet' ? T(isTr, 'Yarıçap R (mm)', 'Radius R (mm)') : T(isTr, 'Pah mesafesi (mm)', 'Chamfer distance (mm)'), f.radius, (v) => st.patchFeatureDraft({ radius: Math.max(0.01, v) }), false, true)}</div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Kenarlar — modelde kenara tıkla (teğet kenarlar tek zincir seçilir)', 'Edges — click an edge on the model (tangent edges come as one chain)')}</label>
            <div className="mb-2 flex flex-wrap gap-1">
              {f.edges.map((e, i) => (
                <button key={i} type="button" className={chip(true)} title={T(isTr, 'Kaldırmak için tıkla', 'Click to remove')}
                  onClick={() => st.patchFeatureDraft({ edges: f.edges.filter((_, j) => j !== i) })}>
                  {T(isTr, 'Kenar', 'Edge')} {i + 1}{e.pts.length > 2 ? ` · ${e.closed ? e.pts.length : e.pts.length - 1} ${T(isTr, 'parça', 'seg')}` : ''} ×
                </button>
              ))}
              {!f.edges.length && <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Henüz kenar seçilmedi', 'No edge picked yet')}</span>}
            </div>
            <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Dış kenarlardan malzeme alınır, iç köşelere malzeme eklenir.', 'Outside (convex) edges lose material, inside corners gain it.')}</div>
          </>
        );
      } else if (f.type === 'draft') {
        const before = featureDraft.editingId ? doc.features.slice(0, doc.features.findIndex((x) => x.id === featureDraft.editingId)) : doc.features;
        const refPlanes = before.filter((x) => x.type === 'refPlane');
        body = (
          <>
            <div className="mb-2">{field(T(isTr, 'Draft açısı (°)', 'Draft angle (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: v }), false, true)}</div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Nötr düzlem (çekme yönü = normali)', 'Neutral plane (pull direction = its normal)')}</label>
            <select value={f.neutralPlane} onChange={(e) => st.patchFeatureDraft({ neutralPlane: e.target.value })} className={sel}>
              <option value="XY">{T(isTr, 'Ön düzlem (XY)', 'Front plane (XY)')}</option>
              <option value="XZ">{T(isTr, 'Üst düzlem (XZ)', 'Top plane (XZ)')}</option>
              <option value="YZ">{T(isTr, 'Sağ düzlem (YZ)', 'Right plane (YZ)')}</option>
              {refPlanes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
            </select>
            <button type="button" className={`mb-2 w-full ${chip(f.reverse)}`} onClick={() => st.patchFeatureDraft({ reverse: !f.reverse })}>{T(isTr, 'Çekme yönünü ters çevir', 'Reverse pull direction')}</button>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Draft yüzleri — modelde yüzlere tıkla', 'Faces to draft — click faces on the model')}</label>
            <div className="mb-2 flex flex-wrap gap-1">
              {f.faces.map((p, i) => (
                <button key={i} type="button" className={chip(true)} title={`n = (${p.n.map((x) => x.toFixed(2)).join(', ')}), d = ${p.d.toFixed(2)} mm`}
                  onClick={() => st.patchFeatureDraft({ faces: f.faces.filter((_, j) => j !== i) })}>
                  {T(isTr, 'Yüz', 'Face')} {i + 1} ×
                </button>
              ))}
              {!f.faces.length && <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Henüz yüz seçilmedi', 'No face picked yet')}</span>}
            </div>
            <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Yüzler nötr düzlemdeki menteşe çizgisi etrafında döner; parça çekme yönünde incelir.', 'Faces turn about their hinge on the neutral plane; the part narrows along the pull direction.')}</div>
          </>
        );
      } else if (f.type === 'rib') {
        const openSketches = sketches.filter((x) => { const c = curveChain(x.sketch); return !!c && !c.closed; });
        body = (
          <>
            {sketchSelect(T(isTr, 'Açık eskiz (çizgi / yay zinciri)', 'Open sketch (line / arc chain)'), f.sketchId, openSketches, (id) => st.patchFeatureDraft({ sketchId: id }))}
            <div className="mb-2">{field(T(isTr, 'Kalınlık (mm, eskiz düzlemine simetrik)', 'Thickness (mm, symmetric to the sketch plane)'), f.thickness, (v) => st.patchFeatureDraft({ thickness: v }), false, true)}</div>
            <button type="button" className={`mb-2 w-full ${chip(f.flip)}`} onClick={() => st.patchFeatureDraft({ flip: !f.flip })}>{T(isTr, 'Dolgu yönünü çevir', 'Flip fill side')}</button>
            <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Rib, çizgiden gövdeye kadar eskiz düzleminde doldurulur ve gövdeyle birleşir.', 'The rib fills from the line to the body in the sketch plane and joins it.')}</div>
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
                    {op === 'add' ? T(isTr, 'Ekle', 'Add') : op === 'subtract' ? T(isTr, 'Çıkar', 'Subtract') : T(isTr, 'Ortak', 'Common')}
                  </button>
                ))}
              </div>
              <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Ana gövde', 'Main body')}</label>
              <select value={f.mainBodyId} className={sel} onChange={(e) => st.patchFeatureDraft({ mainBodyId: e.target.value, toolBodyIds: f.toolBodyIds.filter((x) => x !== e.target.value) })}>
                {bodiesBefore.map((b) => <option key={b.id} value={b.id}>{b.name}</option>)}
              </select>
              <label className="mb-1 block text-[11px] text-[var(--muted)]">{f.op === 'subtract' ? T(isTr, 'Çıkarılacak gövdeler', 'Bodies to subtract') : T(isTr, 'Araç gövdeler', 'Tool bodies')}</label>
              <div className="mb-2 space-y-1">
                {bodiesBefore.map((b) => bodyRow(b, f.toolBodyIds.includes(b.id), () => st.patchFeatureDraft({ toolBodyIds: f.toolBodyIds.includes(b.id) ? f.toolBodyIds.filter((x) => x !== b.id) : [...f.toolBodyIds, b.id] }), b.id === f.mainBodyId))}
              </div>
              <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Araç gövdeler işlemden sonra ana gövdeye katılır / silinir.', 'Tool bodies are consumed by the operation.')}</div>
            </>
          );
        } else if (f.type === 'split') {
          const refPlanes = before.filter((x) => x.type === 'refPlane');
          body = (
            <>
              <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Bölme düzlemi', 'Split plane')}</label>
              <select value={f.plane} className={sel} onChange={(e) => st.patchFeatureDraft({ plane: e.target.value })}>
                <option value="XY">{T(isTr, 'Ön düzlem (XY)', 'Front plane (XY)')}</option>
                <option value="XZ">{T(isTr, 'Üst düzlem (XZ)', 'Top plane (XZ)')}</option>
                <option value="YZ">{T(isTr, 'Sağ düzlem (YZ)', 'Right plane (YZ)')}</option>
                {refPlanes.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="mb-2 grid grid-cols-3 gap-1">
                {(['both', 'front', 'back'] as const).map((k) => (
                  <button key={k} type="button" className={chip(f.keep === k)} onClick={() => st.patchFeatureDraft({ keep: k })}>
                    {k === 'both' ? T(isTr, 'İkisi de', 'Both') : k === 'front' ? T(isTr, 'Normal tarafı', 'Normal side') : T(isTr, 'Arka taraf', 'Back side')}
                  </button>
                ))}
              </div>
              {pickList(T(isTr, 'Bölünecek gövdeler (boş = kestiği hepsi)', 'Bodies to split (none = every body it cuts)'))}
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
              {pickList(T(isTr, 'Gövdeler (boş = hepsi)', 'Bodies (none = all)'))}
              {xyz3(T(isTr, 'Öteleme (mm)', 'Translate (mm)'), f.translate, (translate) => st.patchFeatureDraft({ translate }))}
              <div className="mb-2 grid grid-cols-2 gap-1.5">
                <div>
                  <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{T(isTr, 'Döndürme ekseni', 'Rotation axis')}</label>
                  <select value={f.axis} className={sel} onChange={(e) => st.patchFeatureDraft({ axis: e.target.value })}>
                    <option value="X">X</option><option value="Y">Y</option><option value="Z">Z</option>
                    {refAxes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                  </select>
                </div>
                {field(T(isTr, 'Açı (°)', 'Angle (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: v }), true)}
              </div>
              <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                <input type="checkbox" checked={f.copy} onChange={(e) => st.patchFeatureDraft({ copy: e.target.checked })} />
                {T(isTr, 'Kopyala (aslı yerinde kalır)', 'Copy (the original stays)')}
              </label>
            </>
          );
        } else {
          body = (
            <>
              {pickList(T(isTr, 'Gövdeler (boş = hepsi)', 'Bodies (none = all)'))}
              <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                <input type="checkbox" checked={!!f.perAxis} onChange={(e) => st.patchFeatureDraft({ perAxis: e.target.checked ? [f.factor, f.factor, f.factor] : null })} />
                {T(isTr, 'Eksen başına farklı katsayı', 'Different factor per axis')}
              </label>
              {f.perAxis ? (
                <div className="mb-2 grid grid-cols-3 gap-1">
                  {(['X', 'Y', 'Z'] as const).map((k, i) => (
                    <div key={k} className="flex items-center gap-1"><span className="font-mono text-[10px] text-[var(--muted)]">{k}</span>
                      <NumberField value={f.perAxis![i]} onChange={(n) => { const x = [...f.perAxis!] as [number, number, number]; x[i] = n; st.patchFeatureDraft({ perAxis: x }); }} /></div>
                  ))}
                </div>
              ) : <div className="mb-2">{field(T(isTr, 'Ölçek katsayısı', 'Scale factor'), f.factor, (v) => st.patchFeatureDraft({ factor: v }), false, true)}</div>}
              <div className="mb-2 grid grid-cols-2 gap-1">
                {(['centroid', 'origin'] as const).map((k) => (
                  <button key={k} type="button" className={chip(f.about === k)} onClick={() => st.patchFeatureDraft({ about: k })}>
                    {k === 'centroid' ? T(isTr, 'Gövde merkezine göre', 'About body centre') : T(isTr, 'Orijine göre', 'About origin')}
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
            <option value="XY">{T(isTr, 'Ön düzlem (XY)', 'Front plane (XY)')}</option>
            <option value="XZ">{T(isTr, 'Üst düzlem (XZ)', 'Top plane (XZ)')}</option>
            <option value="YZ">{T(isTr, 'Sağ düzlem (YZ)', 'Right plane (YZ)')}</option>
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
          { src: 'XY', label: T(isTr, 'Ön düzlem (XY)', 'Front plane (XY)') },
          { src: 'XZ', label: T(isTr, 'Üst düzlem (XZ)', 'Top plane (XZ)') },
          { src: 'YZ', label: T(isTr, 'Sağ düzlem (YZ)', 'Right plane (YZ)') },
          { src: 'axis:X', label: T(isTr, 'X ekseni', 'X axis') }, { src: 'axis:Y', label: T(isTr, 'Y ekseni', 'Y axis') }, { src: 'axis:Z', label: T(isTr, 'Z ekseni', 'Z axis') },
          { src: 'origin', label: T(isTr, 'Orijin', 'Origin') },
          ...[...refPlanes, ...refAxes, ...refPoints].map((x) => ({ src: x.id, label: x.name })),
          ...sketches.filter((sk) => before.includes(sk)).flatMap((sk) => sk.sketch.entities
            .filter((en) => en.type === 'line' || en.type === 'circle' || en.type === 'arc' || en.type === 'point')
            .map((en, i) => ({ src: `sk:${sk.id}:${en.id}`, label: `${sk.name} · ${en.type === 'line' ? T(isTr, 'çizgi', 'line') : en.type === 'point' ? T(isTr, 'nokta', 'point') : T(isTr, 'daire/yay', 'circle/arc')} ${i + 1}` }))),
        ];
        const errNow = preview?.regen.errors[f.id];
        const status = !usesRefs ? null : errNow === 'ref-under' || !ents.length ? 'under' : errNow === 'ref-over' ? 'over' : errNow ? 'bad' : 'full';
        const consName: Record<PlaneConstraint, string> = {
          coincident: T(isTr, 'Çakışık / içinden', 'Coincident / through'), parallel: T(isTr, 'Paralel', 'Parallel'), offset: T(isTr, 'Ötele', 'Offset'),
          perpendicular: T(isTr, 'Dik', 'Perpendicular'), angle: T(isTr, 'Açılı', 'At angle'), mid: T(isTr, 'Arasında (orta)', 'Mid-plane'), tangent: T(isTr, 'Teğet', 'Tangent'),
        };
        const slots = usesRefs && (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, `Referanslar (en çok ${max}) — modelde köşe / kenar / yüz seçin`, `References (up to ${max}) — pick vertices / edges / faces on the model`)}</label>
            <div className="mb-2 space-y-1">
              {Array.from({ length: max }, (_, i) => {
                const e = ents[i];
                if (!e) return (
                  <div key={i} className="rounded-[var(--radius-s)] border border-dashed border-[var(--line)] px-2 py-1 text-[11px] text-[var(--muted)]">
                    {i + 1}. {i === ents.length ? T(isTr, 'Modelde seçin veya aşağıdan ekleyin', 'Pick on the model or add below') : '—'}
                  </div>
                );
                return (
                  <div key={i} className="flex items-center gap-1 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--cyan)]/10 px-1.5 py-1 text-[11px]">
                    <span className="min-w-0 flex-1 truncate text-[var(--ink)]" title={e.src || ''}>{i + 1}. {refLabel(e, isTr)}</span>
                    {f.type === 'refPlane' && (
                      <select value={(f.refs || [])[i]?.c} onChange={(ev) => setEnts(ents, ents.map((_, j) => (j === i ? (ev.target.value as PlaneConstraint) : (f.refs || [])[j].c)))}
                        className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-0.5 text-[11px]">
                        {PLANE_CONSTRAINTS[e.kind].map((c) => <option key={c} value={c}>{consName[c]}</option>)}
                      </select>
                    )}
                    <button type="button" title={T(isTr, 'Kaldır', 'Remove')} className="px-1 text-[var(--bad)]" onClick={() => setEnts(ents.filter((_, j) => j !== i), f.type === 'refPlane' ? (f.refs || []).filter((_, j) => j !== i).map((r) => r.c) : undefined)}>×</button>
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
                <option value="">{T(isTr, '+ Ağaçtan ekle (düzlem, eksen, nokta, eskiz öğesi)…', '+ Add from the tree (plane, axis, point, sketch entity)…')}</option>
                {sources.map((x) => <option key={x.src} value={x.src}>{x.label}</option>)}
              </select>
            )}
            {status && (
              <div className={`mb-2 rounded-[var(--radius-s)] border px-2 py-1 text-[11px] ${status === 'full' ? 'border-[var(--ok)] text-[var(--ok)]' : status === 'under' ? 'border-[var(--warn)] text-[var(--warn)]' : 'border-[var(--bad)] text-[var(--bad)]'}`}>
                {status === 'full' ? T(isTr, '✓ Tam tanımlı', '✓ Fully defined') : status === 'under' ? T(isTr, '… Tanımlı değil — referans ekleyin', '… Not defined — add a reference') : status === 'over' ? T(isTr, '✕ Aşırı tanımlı / çelişkili', '✕ Over-defined / conflicting') : T(isTr, '✕ Referans bulunamadı', '✕ Reference lost')}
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
              {modeChips([['refs', T(isTr, 'Referanslardan', 'From references')], ['offset', T(isTr, 'Ötele', 'Offset')], ['angle', T(isTr, 'Açılı', 'At angle')]])}
              {usesRefs ? (
                <>
                  {slots}
                  {cons.includes('offset') && <div className="mb-2">{field(T(isTr, 'Öteleme (mm)', 'Offset (mm)'), f.offset, (v) => st.patchFeatureDraft({ offset: v }), true)}</div>}
                  {cons.includes('angle') && <div className="mb-2">{field(T(isTr, 'Açı (°)', 'Angle (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: v }), true)}</div>}
                  <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                    <input type="checkbox" checked={!!f.flip} onChange={(e) => st.patchFeatureDraft({ flip: e.target.checked })} />
                    {T(isTr, 'Ters çevir (öteki taraf / öteki teğet / açı yönü)', 'Flip (other side / other tangent / angle sense)')}
                  </label>
                  <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Örnekler: yüz + Ötele · yüz + Paralel + köşe · iki yüz Arasında · 3 köşe · kenar + köşe · kenar Dik + köşe (sweep profili) · silindir Teğet + köşe · düzlem Açılı + kenar.', 'Examples: face + Offset · face Parallel + vertex · two faces Mid-plane · 3 vertices · edge + vertex · edge Perpendicular + vertex (sweep profile) · cylinder Tangent + vertex · plane At angle + edge.')}</div>
                </>
              ) : (
                <>
                  <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Taban — listeden seç veya modelde düz bir yüze tıkla', 'Base — pick from the list or click a planar face on the model')}</label>
                  <select value={f.base} onChange={(e) => st.patchFeatureDraft({ base: e.target.value })} className={sel}>
                    {planeOptions}
                    {f.baseFrame && <option value="face">{T(isTr, 'Seçili yüz', 'Picked face')}</option>}
                  </select>
                  {f.mode === 'angle' && (
                    <>
                      <div className="mb-2">{field(T(isTr, 'Açı (°)', 'Angle (°)'), f.angle, (v) => st.patchFeatureDraft({ angle: v }), true)}</div>
                      <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Dönme ekseni', 'Rotation axis')}</label>
                      <select value={f.axis} onChange={(e) => st.patchFeatureDraft({ axis: e.target.value })} className={sel}>
                        <option value="x">{T(isTr, 'Tabanın X ekseni', 'Base X axis')}</option>
                        <option value="y">{T(isTr, 'Tabanın Y ekseni', 'Base Y axis')}</option>
                        {refAxes.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}
                      </select>
                    </>
                  )}
                  <div className="mb-2">{field(T(isTr, 'Öteleme (mm, normal yönünde)', 'Offset (mm, along the normal)'), f.offset, (v) => st.patchFeatureDraft({ offset: v }), true, f.mode === 'offset')}</div>
                </>
              )}
              <div className="mt-1 text-[11px] text-[var(--muted)]">{T(isTr, 'Ağaçta düzlemin kalem simgesi veya “Yeni eskiz” ile üzerinde eskiz çizin; düzlem değişince eskiz de taşınır.', 'Sketch on it from the tree or “New sketch”; the sketch moves when the plane changes.')}</div>
            </>
          );
        } else if (f.type === 'refAxis') {
          body = (
            <>
              {modeChips([['refs', T(isTr, 'Referanslar', 'References')], ['origin', T(isTr, 'Orijin', 'Origin')], ['planes', T(isTr, '2 düzlem', '2 planes')], ['points', T(isTr, '2 nokta', '2 points')]])}
              {usesRefs && (
                <>
                  {slots}
                  <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Kenar / çizgi · silindirik yüz (ekseni) · daire kenarı · iki düzlem (kesişim) · iki köşe · köşe + düzlem (normal).', 'Edge / line · cylindrical face (its axis) · circular edge · two planes (intersection) · two vertices · vertex + plane (normal).')}</div>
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
                  {xyz(T(isTr, '1. nokta (mm)', 'Point 1 (mm)'), f.p1, (p1) => st.patchFeatureDraft({ p1 }))}
                  {xyz(T(isTr, '2. nokta (mm)', 'Point 2 (mm)'), f.p2, (p2) => st.patchFeatureDraft({ p2 }))}
                </>
              )}
            </>
          );
        } else {
          const along = ents.length === 1 && (ents[0].kind === 'line' || ents[0].kind === 'curve');
          body = (
            <>
              {modeChips([['refs', T(isTr, 'Referanslar', 'References')], ['xyz', T(isTr, 'Koordinat', 'Coordinates')]])}
              {usesRefs ? (
                <>
                  {slots}
                  {along && (
                    <>
                      <div className="mb-2 grid grid-cols-2 gap-1">
                        <button type="button" className={chip(!f.alongMm)} onClick={() => st.patchFeatureDraft({ alongMm: false, along: 0.5 })}>{T(isTr, 'Oran (0…1)', 'Ratio (0…1)')}</button>
                        <button type="button" className={chip(!!f.alongMm)} onClick={() => st.patchFeatureDraft({ alongMm: true })}>{T(isTr, 'Mesafe (mm)', 'Distance (mm)')}</button>
                      </div>
                      <div className="mb-2">{field(f.alongMm ? T(isTr, 'Baştan mesafe (mm)', 'Distance from start (mm)') : T(isTr, 'Kenar boyunca oran (0,5 = orta nokta)', 'Ratio along the edge (0.5 = midpoint)'), f.along ?? 0.5, (v) => st.patchFeatureDraft({ along: v }))}</div>
                    </>
                  )}
                  <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Köşe · daire merkezi · yüz merkezi · kenar üzerinde (oran / mm, orta nokta) · kenar × düzlem · köşenin düzleme / kenara izdüşümü.', 'Vertex · circle centre · face centre · along an edge (ratio / mm, midpoint) · edge × plane · vertex projected on a plane / edge.')}</div>
                </>
              ) : xyz(T(isTr, 'Konum (mm)', 'Position (mm)'), f.p, (p) => st.patchFeatureDraft({ p }))}
            </>
          );
        }
      } else if (f.type === 'shell') {
        const faces: ShellFace[] = ['+Y', '-Y', '+X', '-X', '+Z', '-Z'];
        body = (
          <>
            <div className="mb-2">{field(T(isTr, 'Et kalınlığı (mm)', 'Wall thickness (mm)'), f.thickness, (v) => st.patchFeatureDraft({ thickness: v }), false, true)}</div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Kaldırılacak yüzler — modelde yüzlere tıkla', 'Faces to remove — click faces on the model')}</label>
            <div className="mb-2 flex flex-wrap gap-1">
              {(f.openPicks || []).map((p, i) => (
                <button key={i} type="button" className={chip(true)} title={`n = (${p.n.map((x) => x.toFixed(2)).join(', ')}), d = ${p.d.toFixed(2)} mm`}
                  onClick={() => st.patchFeatureDraft({ openPicks: (f.openPicks || []).filter((_, j) => j !== i) })}>
                  {T(isTr, 'Yüz', 'Face')} {i + 1} ×
                </button>
              ))}
              {!(f.openPicks || []).length && <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Henüz yüz seçilmedi', 'No face picked yet')}</span>}
            </div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Yöne göre hızlı seçim (o yöne bakan tüm yüzler)', 'Quick pick by direction (every face facing it)')}</label>
            <div className="mb-1 grid grid-cols-3 gap-1">
              {faces.map((k) => (
                <button key={k} type="button" className={chip(f.openFaces.includes(k))}
                  onClick={() => st.patchFeatureDraft({ openFaces: f.openFaces.includes(k) ? f.openFaces.filter((x) => x !== k) : [...f.openFaces, k] })}>
                  {k} {k[1] === 'Y' ? (k[0] === '+' ? T(isTr, 'üst', 'top') : T(isTr, 'alt', 'bottom')) : k[1] === 'Z' ? (k[0] === '+' ? T(isTr, 'ön', 'front') : T(isTr, 'arka', 'back')) : (k[0] === '+' ? T(isTr, 'sağ', 'right') : T(isTr, 'sol', 'left'))}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Yüz seçilmezse kapalı, içi boş gövde oluşur.', 'With no face picked the body becomes a closed hollow.')}</div>
          </>
        );
      } else if (f.type === 'loft') {
        body = (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Profiller (geçmiş sırasıyla)', 'Profiles (in history order)')}</label>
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
            <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Her eskizin en büyük kapalı profili kullanılır; profiller paralel düzlemlerde olmalı.', 'The largest closed profile of each sketch is used; keep profiles on offset planes.')}</div>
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
                  {m === 'helix' ? T(isTr, 'Helis', 'Helix') : 'Spiral'}
                </button>
              ))}
            </div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Taban düzlemi', 'Base plane')}</label>
            <select value={f.planeLabel || 'XZ'} onChange={(e) => { const k = e.target.value as 'XY' | 'XZ' | 'YZ'; st.patchFeatureDraft({ plane: PLANES[k], planeLabel: k }); }}
              className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
              <option value="XZ">{T(isTr, 'Üst düzlem (XZ) · eksen Y', 'Top plane (XZ) · axis Y')}</option>
              <option value="XY">{T(isTr, 'Ön düzlem (XY) · eksen Z', 'Front plane (XY) · axis Z')}</option>
              <option value="YZ">{T(isTr, 'Sağ düzlem (YZ) · eksen X', 'Right plane (YZ) · axis X')}</option>
            </select>
            {f.mode === 'helix' && (
              <>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Kesit', 'Section')}</label>
                <select value={prof} className={sel}
                  onChange={(e) => {
                    const v = e.target.value as HelixProfile;
                    st.patchFeatureDraft({ profile: v, ...(v === 'npt' || v === 'bspt' ? {} : { pipeStd: undefined, pipeSize: undefined }), ...(v !== 'circle' && v !== 'sketch' && f.operation !== 'cut' && regen.bodies.length ? { operation: 'cut' as Operation } : {}) });
                  }}>
                  <option value="circle">{T(isTr, 'Daire (tel / yay)', 'Circle (wire / spring)')}</option>
                  {(Object.keys(THREAD_FORMS) as (keyof typeof THREAD_FORMS)[]).map((k) => <option key={k} value={k}>{THREAD_FORMS[k].label} · {THREAD_FORMS[k].std}</option>)}
                  <option value="sketch">{T(isTr, 'Eskiz profili (özel)', 'Sketch profile (custom)')}</option>
                </select>
                {prof === 'sketch' && (
                  <>
                    {sketchSelect(T(isTr, 'Profil eskizi (kapalı)', 'Profile sketch (closed)'), f.profileSketchId || '', profileSketches, (id) => st.patchFeatureDraft({ profileSketchId: id }))}
                    <div className="mb-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Eskizde X = eksenden yarıçap, Y = eksen boyunca. Profil eksen düzleminde kalarak helis boyunca süpürülür.', 'In the sketch X = radius from the axis, Y = along it. The profile stays in the axial plane while it follows the helix.')}</div>
                  </>
                )}
                {isForm && (
                  <>
                    <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
                      <input type="checkbox" checked={!!f.internal} onChange={(e) => st.patchFeatureDraft({ internal: e.target.checked })} />
                      {T(isTr, 'İç diş (delik içinde)', 'Internal thread (in a bore)')}
                    </label>
                    {(prof === 'npt' || prof === 'bspt') && (
                      <>
                        <label className="mb-1 block text-[11px] text-[var(--muted)]">{prof === 'npt' ? T(isTr, 'NPT boyutu (ASME B1.20.1)', 'NPT size (ASME B1.20.1)') : T(isTr, 'BSPT boyutu (ISO 7-1)', 'BSPT size (ISO 7-1)')}</label>
                        <select value={f.pipeStd === prof ? f.pipeSize || '' : ''} className={sel}
                          onChange={(e) => st.patchFeatureDraft(e.target.value ? { pipeStd: prof, pipeSize: e.target.value, operation: 'cut' } : { pipeStd: undefined, pipeSize: undefined, ...(preset ? { radius: +preset.radius.toFixed(4), pitch: +preset.pitch.toFixed(4), turns: +preset.turns.toFixed(3), taperDeg: +preset.taperDeg.toFixed(5) } : {}) })}>
                          <option value="">{T(isTr, 'Elle (hatve / konik açı)', 'Manual (pitch / taper)')}</option>
                          {pipeThreadSizes(prof).map((z) => <option key={z.size} value={z.size}>{z.size}″ · {z.tpi} TPI · {z.ref}</option>)}
                        </select>
                      </>
                    )}
                  </>
                )}
              </>
            )}
            {preset && <div className="mb-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Ölçüler standart tablodan gelir; elle değiştirmek için “Elle” seçin.', 'Sizes come from the standard table; pick “Manual” to edit them.')}</div>}
            <div className={`mb-2 grid grid-cols-2 gap-1.5 ${preset ? 'pointer-events-none opacity-50' : ''}`}>
              {field(f.mode === 'helix' ? (isForm ? (f.internal ? T(isTr, 'Başlangıç diş dibi yarıçapı (mm)', 'Start minor radius (mm)') : T(isTr, 'Başlangıç diş üstü yarıçapı (mm)', 'Start major radius (mm)')) : T(isTr, 'Ortalama yarıçap (mm)', 'Mean radius (mm)')) : T(isTr, 'Başlangıç yarıçapı (mm)', 'Start radius (mm)'), preset ? +preset.radius.toFixed(4) : f.radius, (v) => st.patchFeatureDraft({ radius: v }), false, true)}
              {field(f.mode === 'helix' ? T(isTr, 'Hatve (mm)', 'Pitch (mm)') : T(isTr, 'Tur başı açılma (mm)', 'Growth per turn (mm)'), preset ? +preset.pitch.toFixed(4) : f.pitch, (v) => st.patchFeatureDraft({ pitch: v }))}
              {field(T(isTr, 'Tur sayısı', 'Turns'), preset ? +preset.turns.toFixed(3) : f.turns, (v) => st.patchFeatureDraft({ turns: v }))}
              {prof === 'circle' && field(T(isTr, 'Tel / kesit Ø (mm)', 'Wire / section Ø (mm)'), f.wireDiameter, (v) => st.patchFeatureDraft({ wireDiameter: v }))}
              {f.mode === 'helix' && field(T(isTr, 'Konik yarım açı (°, − daralır)', 'Taper half-angle (°, − narrows)'), preset ? +preset.taperDeg.toFixed(5) : f.taperDeg, (v) => st.patchFeatureDraft({ taperDeg: v }), true)}
              {field(T(isTr, 'Merkez X (mm)', 'Centre X (mm)'), f.center.x, (v) => st.patchFeatureDraft({ center: { ...f.center, x: v } }), true)}
              {field(T(isTr, 'Merkez Y (mm)', 'Centre Y (mm)'), f.center.y, (v) => st.patchFeatureDraft({ center: { ...f.center, y: v } }), true)}
            </div>
            <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
              <input type="checkbox" checked={f.leftHand} onChange={(e) => st.patchFeatureDraft({ leftHand: e.target.checked })} />
              {T(isTr, 'Sol el sarım', 'Left-hand winding')}
            </label>
            {opRow}
            {thInfo && (
              <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">{thInfo.std} · {thInfo.form} · {thInfo.tier} Tier</div>
                <div>P = <span className="text-[var(--cyan)]">{thInfo.pitch.toFixed(4)} mm</span>{isForm ? ` (${(25.4 / thInfo.pitch).toFixed(2)} TPI)` : ''}</div>
                <div>{T(isTr, 'Konik', 'Taper')} = {dms(thInfo.taperDeg)}{Math.abs(thInfo.taperDeg) > 0 ? ` (1:${(1 / (2 * Math.tan((Math.abs(thInfo.taperDeg) * Math.PI) / 180))).toFixed(1)} Ø)` : ''}</div>
                <div>{T(isTr, 'Başlangıç Ø', 'Start Ø')} = {thInfo.startDiameter.toFixed(3)} mm · L = {thInfo.length.toFixed(2)} mm</div>
              </div>
            )}
            {spring && (
              <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">EN 13906-1 · {T(isTr, 'basma yayı', 'compression spring')}</div>
                <div>R = G·d⁴/(8·D³·n) = <span className="text-[var(--cyan)]">{spring.rate.toFixed(2)} N/mm</span></div>
                <div className={spring.index < 4 || spring.index > 20 ? 'text-[var(--warn)]' : ''}>w = D/d = {spring.index.toFixed(1)} {spring.index < 4 || spring.index > 20 ? T(isTr, '(önerilen 4…20)', '(recommended 4…20)') : ''}</div>
                <div>L₀ ≈ {(f.turns * f.pitch + f.wireDiameter).toFixed(1)} mm · {T(isTr, 'tel boyu', 'wire length')} ≈ {wireLen.toFixed(0)} mm</div>
                <div className="mt-1 text-[10px] text-[var(--muted)]">G = 81 500 MPa (EN 10270-1), n = {T(isTr, 'aktif tur', 'active turns')}</div>
              </div>
            )}
          </>
        );
      } else {
        body = (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Eskiz (açık çizgi zinciri)', 'Sketch (open line chain)')}</label>
            <select value={f.sketchId} onChange={(e) => st.patchFeatureDraft({ sketchId: e.target.value })} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
              {sketches.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.planeLabel}</option>)}
            </select>
            <div className="mb-2 grid grid-cols-2 gap-1.5">
              {field(T(isTr, 'Sac kalınlığı t (mm)', 'Thickness t (mm)'), f.thickness, (v) => st.patchFeatureDraft({ thickness: v }), false, true)}
              {field(T(isTr, 'İç büküm R (mm)', 'Inner bend R (mm)'), f.bendRadius, (v) => st.patchFeatureDraft({ bendRadius: v }))}
              {field(T(isTr, 'Flanş genişliği (mm)', 'Flange width (mm)'), f.depth, (v) => st.patchFeatureDraft({ depth: v }))}
              {field(T(isTr, 'K faktörü (0 = DIN 6935)', 'K-factor (0 = DIN 6935)'), f.kFactor, (v) => st.patchFeatureDraft({ kFactor: Math.max(0, Math.min(1, v)) }), true)}
            </div>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Malzeme tarafı', 'Material side')}</label>
            <div className="mb-2 flex gap-1">
              {(['left', 'mid', 'right'] as const).map((sd) => (
                <button key={sd} type="button" className={`flex-1 ${chip(f.side === sd)}`} onClick={() => st.patchFeatureDraft({ side: sd })}>
                  {sd === 'left' ? T(isTr, 'Sol', 'Left') : sd === 'mid' ? T(isTr, 'Orta', 'Mid') : T(isTr, 'Sağ', 'Right')}
                </button>
              ))}
            </div>
            <div className="mb-2 flex gap-1">
              {(['normal', 'reverse', 'symmetric'] as const).map((d) => (
                <button key={d} type="button" className={`flex-1 ${chip(f.direction === d)}`} onClick={() => st.patchFeatureDraft({ direction: d })}>
                  {d === 'normal' ? T(isTr, 'Yön 1', 'Dir 1') : d === 'reverse' ? T(isTr, 'Ters', 'Reverse') : T(isTr, 'Simetrik', 'Mid-plane')}
                </button>
              ))}
            </div>
            <label className="mb-2 flex items-center gap-1.5 text-[11px] text-[var(--alu)]">
              <input type="checkbox" checked={f.flat} onChange={(e) => st.patchFeatureDraft({ flat: e.target.checked })} />
              {T(isTr, 'Düzle (açınımı göster)', 'Flatten (show flat pattern)')}
            </label>
            {(() => {
              const skf = sketches.find((s) => s.id === f.sketchId);
              const lines = skf ? skf.sketch.entities.filter((en): en is Extract<typeof en, { type: 'line' }> => en.type === 'line' && !en.construction) : [];
              const ch = skf ? lineChain(lines, skf.sketch.points) : null;
              if (!ch || ch.closed) return null;
              const nSeg = ch.pts.length - 1;
              const edge: EdgeFlangeSpec = f.edge ?? { sides: 'none', length: 20, angle: 90, segments: [], flip: false, gap: f.thickness };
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
                        {field(T(isTr, 'Dönüş boyu (mm)', 'Return length (mm)'), h.length, (v) => st.patchFeatureDraft({ [key]: { ...h, length: v } }))}
                        {field(T(isTr, 'Aralık (0.1 = kapalı)', 'Gap (0.1 = closed)'), h.gap, (v) => st.patchFeatureDraft({ [key]: { ...h, gap: Math.max(0.1, v) } }))}
                      </div>
                    )}
                  </div>
                );
              };
              return (
                <>
                  <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] p-2">
                    <div className="mb-1 text-[11px] font-medium text-[var(--ink)]">{T(isTr, 'Kıvırma (hem)', 'Hem')}</div>
                    {hemRow('hemStart', T(isTr, 'Başlangıç ucunda', 'At the start end'))}
                    {hemRow('hemEnd', T(isTr, 'Bitiş ucunda', 'At the finish end'))}
                  </div>
                  <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] p-2">
                    <div className="mb-1 text-[11px] font-medium text-[var(--ink)]">{T(isTr, 'Kenar flanşı (genişlik kenarları)', 'Edge flange (width edges)')}</div>
                    <div className="mb-1.5 grid grid-cols-4 gap-1">
                      {(['none', 'front', 'back', 'both'] as const).map((sd) => (
                        <button key={sd} type="button" className={chip(edge.sides === sd)} onClick={() => setEdge({ sides: sd })}>
                          {sd === 'none' ? T(isTr, 'Yok', 'None') : sd === 'front' ? T(isTr, 'Ön', 'Front') : sd === 'back' ? T(isTr, 'Arka', 'Back') : T(isTr, 'İkisi', 'Both')}
                        </button>
                      ))}
                    </div>
                    {edge.sides !== 'none' && (
                      <>
                        <div className="mb-1.5 grid grid-cols-3 gap-1.5">
                          {field(T(isTr, 'Boy (mm)', 'Length (mm)'), edge.length, (v) => setEdge({ length: v }))}
                          {field(T(isTr, 'Açı (°)', 'Angle (°)'), edge.angle, (v) => setEdge({ angle: Math.max(1, Math.min(160, v)) }))}
                          {field(T(isTr, 'Boşluk (mm)', 'Gap (mm)'), edge.gap, (v) => setEdge({ gap: Math.max(0, v) }))}
                        </div>
                        <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Kenarlar (eskiz çizgisi sırası; hiçbiri = tümü)', 'Edges (sketch segment order; none = all)')}</label>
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
                          {T(isTr, 'Yönü çevir (dışa bük)', 'Flip direction (bend outwards)')}
                        </label>
                        <div className="mt-1 text-[10px] text-[var(--muted)]">{T(isTr, 'Komşu flanşlar açıortaydan gönyelenir; bükümlerde boşluk genişliğinde kabartma boşluğu açılır.', 'Neighbouring flanges are mitered on the bisector; bends get a relief cut of the gap width.')}</div>
                      </>
                    )}
                  </div>
                </>
              );
            })()}
            {opRow}
            {smInfo && smInfo.bends.length > 0 && (
              <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">DIN 6935 · {T(isTr, 'açınım', 'flat pattern')}</div>
                <div>{T(isTr, 'Açınım boyu', 'Flat length')} = <span className="text-[var(--cyan)]">{smInfo.developedLength.toFixed(2)} mm</span></div>
                <div>{T(isTr, 'Kesim ölçüsü', 'Blank')}: {smInfo.blank.length.toFixed(1)} × {smInfo.blank.width.toFixed(1)} × t{smInfo.thickness}</div>
                <div>k = {smInfo.kFactor.toFixed(2)} (R/t = {(f.bendRadius / f.thickness).toFixed(2)})</div>
                {smInfo.bends.map((b, i) => (
                  <div key={i} className="text-[var(--muted)]">B{i + 1}: β {b.angle.toFixed(1)}° · BA {b.ba.toFixed(2)} mm</div>
                ))}
                {smInfo.bendLines.length > smInfo.bends.length && (
                  <div className="text-[var(--muted)]">{T(isTr, 'Kenar flanşı bükümü', 'Edge flange bends')}: {smInfo.bendLines.length - smInfo.bends.length}</div>
                )}
              </div>
            )}
            {smInfo && smInfo.flatLoops.length > 0 && (
              <button type="button" className={`mt-2 w-full ${chip(false)}`}
                onClick={() => downloadText(sheetMetalFlatDxf(smInfo, smInfo.thickness, `${doc.name || 'PART'} ${f.name}`), `${doc.name || 'part'}-${f.name}-flat.dxf`, 'application/dxf')}>
                {T(isTr, 'Açınım DXF indir (kesim + büküm hatları)', 'Download flat pattern DXF (cut + bend lines)')}
              </button>
            )}
            <div className="mt-1 text-[11px] text-[var(--muted)]">{T(isTr, 'Kapalı eskiz sac kalınlığında düz plaka üretir. Delik ve kesimler için sonra Ekstrüzyon kes kullanın.', 'A closed sketch makes a flat plate of sheet thickness. Add holes and cut-outs with Extrude cut.')}</div>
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
              <button type="button" onClick={st.cancelFeature} title={T(isTr, 'Vazgeç (Esc)', 'Cancel (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
              <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={T(isTr, 'Tamam (Enter)', 'OK (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
            </div>
          </div>
          {body}
          {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{(ERR[err] || [err, err])[isTr ? 0 : 1]}</div>}
          {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Araç hacmi', 'Tool volume')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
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
          <div className="font-semibold">{f.type === 'extrude' ? (f.operation === 'cut' ? T(isTr, 'Ekstrüzyon kes', 'Extrude cut') : T(isTr, 'Ekstrüzyon', 'Extrude')) : T(isTr, 'Döndür', 'Revolve')} <span className="font-mono text-[var(--muted)]">{f.name}</span></div>
          <div className="flex gap-1">
            <button type="button" onClick={st.cancelFeature} title={T(isTr, 'Vazgeç (Esc)', 'Cancel (Esc)')} className="rounded-[var(--radius-s)] p-1 text-[var(--bad)] hover:bg-[var(--hover)]"><X size={15} /></button>
            <button type="button" onClick={st.applyFeature} disabled={!!err && !preview?.tool} title={T(isTr, 'Tamam (Enter)', 'OK (Enter)')} className="rounded-[var(--radius-s)] bg-[var(--ok)] p-1 text-[var(--accent-ink)] disabled:opacity-40"><Check size={15} /></button>
          </div>
        </div>

        <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Eskiz', 'Sketch')}</label>
        <select value={f.sketchId} onChange={(e) => st.patchFeatureDraft({ sketchId: e.target.value, regionKeys: [] })} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1">
          {sketches.map((s) => <option key={s.id} value={s.id}>{s.name} · {s.planeLabel}</option>)}
        </select>

        {f.type === 'extrude' ? (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Mesafe (mm)', 'Distance (mm)')}</label>
            <div className="mb-2 flex gap-1">
              <NumberField value={f.distance} onChange={(v) => st.patchFeatureDraft({ distance: v })} autoFocus />
              <button type="button" title={T(isTr, 'Yönü çevir', 'Flip direction')} onClick={() => st.patchFeatureDraft({ direction: f.direction === 'normal' ? 'reverse' : 'normal' })} className="rounded-[var(--radius-s)] border border-[var(--line)] px-2 hover:bg-[var(--hover)]"><ArrowLeftRight size={14} /></button>
            </div>
            <div className="mb-2 flex gap-1">
              {(['normal', 'reverse', 'symmetric'] as ExtrudeFeature['direction'][]).map((d) => (
                <button key={d} type="button" onClick={() => st.patchFeatureDraft({ direction: d })} className={`flex-1 rounded-[var(--radius-s)] border px-1 py-1 text-[11px] ${f.direction === d ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}>
                  {d === 'normal' ? T(isTr, 'Yön 1', 'Dir 1') : d === 'reverse' ? T(isTr, 'Ters', 'Reverse') : T(isTr, 'Simetrik', 'Mid-plane')}
                </button>
              ))}
            </div>
          </>
        ) : (
          <>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Eksen', 'Axis')}</label>
            <select value={(f as RevolveFeature).axis} onChange={(e) => st.patchFeatureDraft({ axis: e.target.value })} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1">
              {lines.filter((l) => (l as any).centerline).map((l, i) => (
                <option key={l.id} value={l.id}>⭐ {T(isTr, `Eksen Çizgisi (Centerline) ${i + 1}`, `Centerline ${i + 1}`)}</option>
              ))}
              <option value="Y">{T(isTr, 'Eskiz dikey ekseni (V)', 'Sketch vertical axis (V)')}</option>
              <option value="X">{T(isTr, 'Eskiz yatay ekseni (U)', 'Sketch horizontal axis (U)')}</option>
              {lines.filter((l) => !(l as any).centerline).map((l, i) => (
                <option key={l.id} value={l.id}>{(l.construction ? T(isTr, 'Yapı çizgisi', 'Construction line') : T(isTr, 'Çizgi', 'Line')) + ` ${i + 1}`}</option>
              ))}
            </select>
            <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Açı (°)', 'Angle (°)')}</label>
            <div className="mb-2"><NumberField value={(f as RevolveFeature).angle} onChange={(v) => st.patchFeatureDraft({ angle: Math.min(360, v) })} /></div>
          </>
        )}

        <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'İşlem', 'Operation')}</label>
        <div className="mb-2 flex gap-1">
          {opBtn('new', T(isTr, 'Yeni gövde', 'New body'))}
          {opBtn('join', T(isTr, 'Birleştir', 'Join'))}
          {opBtn('cut', T(isTr, 'Kes', 'Cut'))}
          {opBtn('intersect', T(isTr, 'Kesişim', 'Intersect'))}
        </div>

        {/* Selected Contours / Profiles */}
        <div className="mb-2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2">
          <div className="mb-1.5 flex items-center justify-between text-[11px]">
            <span className="font-semibold text-[var(--ink)]">
              {T(isTr, 'Seçili Konturlar / Profiller', 'Selected Contours / Profiles')}
            </span>
            <span className="font-mono text-[10px] text-[var(--muted)]">
              {availableRegions.length > 0
                ? `${selectedRegionKeys.length === 0 ? T(isTr, 'Tümü (Oto)', 'All (Auto)') : `${selectedRegionKeys.filter((k) => k !== '__none__').length}/${availableRegions.length}`} (${availableRegions.length} ${T(isTr, 'profil', 'prof')})`
                : T(isTr, 'Profil yok', 'No profile')}
            </span>
          </div>

          {/* Quick selection action buttons */}
          <div className="mb-2 flex gap-1">
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ regionKeys: availableRegions.map((r) => r.key) })}
              disabled={availableRegions.length === 0}
              className="flex-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-1 text-[10px] font-medium text-[var(--ink)] hover:border-[var(--cyan)] hover:text-[var(--cyan)] disabled:opacity-40"
              title={T(isTr, 'Tüm kapalı profilleri seç', 'Select all closed profiles')}
            >
              {T(isTr, 'Tümünü Seç', 'Select All')}
            </button>
            <button
              type="button"
              onClick={() => st.patchFeatureDraft({ regionKeys: [] })}
              className={`flex-1 rounded-[var(--radius-s)] border px-1.5 py-1 text-[10px] font-medium ${
                selectedRegionKeys.length === 0
                  ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]'
                  : 'border-[var(--line)] bg-[var(--bg-1)] text-[var(--alu)] hover:bg-[var(--hover)]'
              }`}
              title={T(isTr, 'Tüm profilleri otomatik algıla', 'Detect all profiles automatically')}
            >
              {T(isTr, 'Otomatik', 'Auto')}
            </button>
            {selectedRegionKeys.length > 0 && (
              <button
                type="button"
                onClick={() => st.patchFeatureDraft({ regionKeys: ['__none__'] })}
                className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-1.5 py-1 text-[10px] text-[var(--bad)] hover:bg-[var(--hover)]"
                title={T(isTr, 'Seçimi temizle', 'Clear selection')}
              >
                {T(isTr, 'Temizle', 'Clear')}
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
                      <span className="truncate font-medium">{T(isTr, `Profil ${idx + 1}`, `Profile ${idx + 1}`)}</span>
                      {r.holes.length > 0 && (
                        <span className="text-[10px] text-[var(--muted)]">
                          ({r.holes.length} {T(isTr, 'delik', 'hole')})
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
              {T(isTr, 'Kapalı profil yok (çizgiler kesişiyorsa uçları birleştirin)', 'No closed profile (connect line ends to form a loop)')}
            </div>
          )}
        </div>
        {err && <div className="mt-2 flex items-center gap-1 text-[11px] text-[var(--bad)]"><AlertTriangle size={13} />{(ERR[err] || [err, err])[isTr ? 0 : 1]}</div>}
        {preview?.tool && <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Araç hacmi', 'Tool volume')}: {(volumeOf(preview.tool) / 1000).toFixed(2)} cm³</div>}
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
    <aside className="flex w-56 shrink-0 flex-col border-r border-[var(--line)] bg-[var(--bg-1)] text-[12px]">
      <div className="flex items-center justify-between border-b border-[var(--line)] px-2 py-1.5">
        <input value={doc.name} onChange={(e) => st.setDoc({ ...doc, name: e.target.value }, false)} className="w-full bg-transparent font-semibold text-[var(--ink)] outline-none" />
      </div>
      <div className="px-2 pt-2 text-[10px] uppercase tracking-wide text-[var(--muted)]">{T(isTr, 'Orijin', 'Origin')}</div>
      {(['XY', 'XZ', 'YZ'] as const).map((p) => (
        <button key={p} type="button" disabled={mode === 'sketch'} onClick={() => st.startSketch(ORIGIN_PLANES[p], p)}
          title={T(isTr, 'Bu düzlemde eskiz başlat', 'Start a sketch on this plane')}
          className="flex items-center gap-1.5 px-3 py-0.5 text-left text-[var(--alu)] hover:bg-[var(--hover)] disabled:opacity-50">
          <Layers size={12} className="text-[var(--muted)]" />
          {p === 'XY' ? T(isTr, 'Ön düzlem', 'Front plane') : p === 'XZ' ? T(isTr, 'Üst düzlem', 'Top plane') : T(isTr, 'Sağ düzlem', 'Right plane')} <span className="ml-auto font-mono text-[10px] text-[var(--muted)]">{p}</span>
        </button>
      ))}
      <div className="px-2 pt-2 text-[10px] uppercase tracking-wide text-[var(--muted)]">{T(isTr, 'Özellikler', 'Features')}</div>
      <div className="min-h-0 flex-1 overflow-y-auto pb-2">
        {doc.features.length === 0 && (
          <div className="px-3 py-2 text-[11px] leading-snug text-[var(--muted)]">
            {T(isTr, '1) “Yeni eskiz” → bir düzlem seç  2) çiz + ölçülendir  3) “Eskizi bitir” → mesafe gir → ✓', '1) “New sketch” → pick a plane  2) draw + dimension  3) “Finish sketch” → distance → ✓')}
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
              title={T(isTr, 'Çift tık: düzenle', 'Double-click: edit')}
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
                  <button type="button" disabled={mode === 'sketch'} title={T(isTr, 'Bu düzlemde eskiz başlat', 'Start a sketch on this plane')}
                    onClick={(e) => { e.stopPropagation(); const r = regen.refs[f.id]; if (r?.kind === 'plane') st.startSketch(r.frame, f.name, f.id); }}
                    className="rounded p-0.5 hover:text-[var(--cyan)]"><PenLine size={11} /></button>
                )}
                <button type="button" title={T(isTr, 'Düzenle', 'Edit')} onClick={(e) => { e.stopPropagation(); f.type === 'sketch' ? st.editSketch(f.id) : st.editFeature(f.id); }} className="rounded p-0.5 hover:text-[var(--cyan)]"><Pencil size={11} /></button>
                {f.type === 'sketch' ? (
                  <button type="button" title={T(isTr, 'Göster/gizle', 'Show/hide')} onClick={(e) => { e.stopPropagation(); st.toggleSketchVisible(f.id); }} className="rounded p-0.5 hover:text-[var(--cyan)]">{f.visible ? <Eye size={11} /> : <EyeOff size={11} />}</button>
                ) : (
                  <button type="button" title={T(isTr, 'Bastır', 'Suppress')} onClick={(e) => { e.stopPropagation(); st.toggleSuppress(f.id); }} className="rounded p-0.5 hover:text-[var(--cyan)]">{f.suppressed ? <EyeOff size={11} /> : <Eye size={11} />}</button>
                )}
                <button type="button" title={T(isTr, 'Yeniden adlandır', 'Rename')} onClick={(e) => { e.stopPropagation(); setRenaming(f.id); }} className="rounded p-0.5 hover:text-[var(--cyan)]"><Minus size={11} /></button>
                <button type="button" title={T(isTr, 'Sil (bağlı özelliklerle)', 'Delete (with dependents)')} onClick={(e) => { e.stopPropagation(); st.deleteFeature(f.id); }} className="rounded p-0.5 hover:text-[var(--bad)]"><Trash2 size={11} /></button>
              </span>
            </div>
          );
        })}
        {mode === 'sketch' && st.pendingSketch && st.sketchFeatureId === st.pendingSketch.id && (
          <div className="flex items-center gap-1.5 px-2 py-1 font-semibold text-[var(--cyan)]"><PenLine size={13} />{st.pendingSketch.name} <span className="font-mono text-[9px] text-[var(--muted)]">{st.pendingSketch.planeLabel}</span></div>
        )}
      </div>
      <div className="border-t border-[var(--line)] px-2 py-1.5 text-[11px] text-[var(--muted)]">
        {regen.bodies.length} {T(isTr, 'gövde', 'bodies')} · {(totalVolume / 1000).toFixed(2)} cm³
      </div>
    </aside>
  );

  // ───────────────────────────── status / hint ─────────────────────────────
  const hint = (() => {
    if (mode === 'model' && st.templateFace) return T(isTr, 'Yüz özelliği için düz bir yüze tıklayın (üzerine gelince parlar)', 'Click a planar face for the face feature (it glows on hover)');
    if (mode === 'pickPlane') return T(isTr, 'Eskiz için bir düzleme (referans düzlemler dahil) veya gövdenin düz bir yüzeyine tıklayın · Esc: vazgeç', 'Click a plane (reference planes too) or a planar face for the sketch · Esc: cancel');
    if (mode === 'feature' && featureDraft?.feature.type === 'fillet') return T(isTr, 'Kenara tıkla: ekle / çıkar · Teğet kenarlar zincir olarak seçilir · Enter: tamam', 'Click an edge to add / remove it · Tangent edges come as a chain · Enter: OK');
    if (mode === 'feature' && (featureDraft?.feature.type === 'refPlane' || featureDraft?.feature.type === 'refAxis' || featureDraft?.feature.type === 'refPoint') && featureDraft.feature.mode === 'refs') return T(isTr, 'Köşe, kenar veya yüz üzerine gelin (parlar) ve tıklayın · Enter: tamam', 'Hover a vertex, edge or face (it glows) and click · Enter: OK');
    if (mode === 'feature' && featureDraft?.feature.type === 'draft') return T(isTr, 'Draft verilecek yüzlere tıkla · Enter: tamam', 'Click the faces to draft · Enter: OK');
    if (mode === 'feature') return T(isTr, 'Değerleri girin, önizleme anında güncellenir · Enter: tamam · Esc: vazgeç', 'Set values; preview updates live · Enter: OK · Esc: cancel');
    if (mode === 'sketch') {
      switch (tool) {
        case 'select': return T(isTr, 'Tıkla: seç (Shift çoklu) · Noktayı/çizgiyi sürükle: düzenle · Del: sil · Ölçüye tıkla: değer gir', 'Click: select (Shift = add) · Drag point/line to edit · Del: delete · Click a dimension to change it');
        case 'point': return T(isTr, 'Tıklayarak delik merkezi veya referans nokta ekleyin', 'Click to place a hole center or reference point');
        case 'line': return T(isTr, 'Tıkla-tıkla zincir çizgi · Var olan noktaya tıklayınca kapanır · Çift tık/Esc: bitir', 'Click-click to chain lines · Clicking an existing point closes · Double-click/Esc ends');
        case 'rect': return T(isTr, 'İki köşe noktasına tıklayın', 'Click two opposite corners');
        case 'circle': return T(isTr, 'Merkeze, sonra yarıçap noktasına tıklayın', 'Click the centre, then a point on the radius');
        case 'arc': return T(isTr, 'Başlangıç, bitiş, sonra yay üstünde bir nokta', 'Start, end, then a point on the arc');
        case 'trim': return T(isTr, 'Budamak istediğiniz çizgiye veya taşkın uca tıklayın (kesişimler arasını budar)', 'Click any line segment to trim between intersections');
        case 'fillet': return T(isTr, 'Radius için köşe noktasına veya sırayla 2 çizgiye tıklayın (kavis açar)', 'Click a corner vertex or two lines to create a fillet arc');
        case 'chamfer': return T(isTr, 'Pah için köşe noktasına veya sırayla 2 çizgiye tıklayın (pah kırar)', 'Click a corner vertex or two lines to create a chamfer');
        case 'dimension': return T(isTr, 'Çizgi: uzunluk · Daire: çap · Yay: yarıçap · İki nokta: yatay/dikey mesafe — değeri yazıp Enter', 'Line: length · Circle: Ø · Arc: R · Two points: horizontal/vertical distance — type value, Enter');
      }
    }
    return regen.bodies.length ? T(isTr, 'Ağaçta çift tık: düzenle · Sol tuş: döndür · Sağ/orta: kaydır · Tekerlek: yakınlaştır', 'Double-click in the tree to edit · Left: orbit · Right/middle: pan · Wheel: zoom') : T(isTr, 'Başlamak için “Yeni eskiz”e (S) basın', 'Press “New sketch” (S) to start');
  })();

  return (
    <div className="flex h-full w-full flex-col bg-[var(--bg-0)] text-[var(--ink)]">
      <div className="flex shrink-0 items-center gap-0.5 overflow-x-auto border-b border-[var(--line)] bg-[var(--bg-1)] px-2 py-1">
        <div className="mr-2 flex shrink-0 flex-col leading-tight">
          <span className="text-[12px] font-semibold text-[var(--ink)]">{T(isTr, 'Parça Stüdyosu', 'Part Studio')}</span>
          <span className="text-[10px] text-[var(--cyan)]">{mode === 'sketch' ? `✏️ ${sketchFeature?.name ?? ''} · ${sketchFeature?.planeLabel ?? ''}` : mode === 'feature' ? T(isTr, 'Özellik', 'Feature') : T(isTr, 'Model', 'Model')}</span>
        </div>
        <Sep />
        {ribbon}
        <Sep />
        <Btn icon={<HelpCircle size={15} />} label={T(isTr, 'Kısayollar', 'Shortcuts')} active={showHelp} onClick={() => setShowHelp((v) => !v)} />
      </div>

      <div className="flex min-h-0 flex-1">
        {tree}
        <div className="relative min-w-0 flex-1">
          <PartViewport doc={doc} regen={shownRegen} previewTool={preview?.tool ?? null} isTr={isTr} />
          {fdPanel}
          {mode === 'model' && (showTemplates || st.templateFace) && (() => {
            const def = TEMPLATES.find((t) => t.id === tplId) ?? TEMPLATES[0];
            const vals: Record<string, number> = { ...Object.fromEntries(def.params.map((p) => [p.key, p.def])), ...(tplValues[def.id] || {}) };
            const setVal = (k: string, v: number) => setTplValues((s) => ({ ...s, [def.id]: { ...(s[def.id] || {}), [k]: v } }));
            const insert = () => {
              const feats = buildTemplate(doc, def.id, vals);
              if (!feats) { ping(T(isTr, 'Değerler geçersiz', 'Invalid values')); return; }
              st.setDoc({ ...doc, features: [...doc.features, ...feats] });
              st.requestView('fit');
              ping(T(isTr, `${def.tr} eklendi — ağaçta her adım düzenlenebilir`, `${def.en} added — every step is editable in the tree`));
            };
            const kd = def.id === 'keywayShaft' ? keywayFor(vals.d) : null;
            return (
              <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
                <div className="mb-2 flex items-center justify-between font-semibold">
                  <span className="flex items-center gap-1.5"><LayoutTemplate size={15} className="text-[var(--cyan)]" />{T(isTr, 'Şablonlar', 'Templates')}</span>
                  <button type="button" onClick={() => { setShowTemplates(false); st.setTemplateFace(null); }} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={14} /></button>
                </div>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Gövde şablonu / yüz özelliği', 'Body template / face feature')}</label>
                <select value={def.id} onChange={(e) => { setTplId(e.target.value); st.setTemplateFace(null); }} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
                  <optgroup label={T(isTr, 'Gövdeler', 'Bodies')}>{TEMPLATES.filter((t) => !t.face).map((t) => <option key={t.id} value={t.id}>{isTr ? t.tr : t.en}</option>)}</optgroup>
                  <optgroup label={T(isTr, 'Yüz özellikleri (yüz seçilir)', 'Face features (pick a face)')}>{TEMPLATES.filter((t) => t.face).map((t) => <option key={t.id} value={t.id}>{isTr ? t.tr : t.en}</option>)}</optgroup>
                </select>
                <div className="mb-2 grid grid-cols-2 gap-1.5">
                  {def.params.map((p) => (
                    <div key={p.key}>
                      <label className="mb-0.5 block text-[11px] text-[var(--muted)]">{isTr ? p.tr : p.en}</label>
                      {p.options ? (
                        <select value={vals[p.key]} onChange={(e) => setVal(p.key, Number(e.target.value))} className="w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1 py-1 text-[11px]">
                          {p.options.map((opt, i) => <option key={opt} value={i}>{opt}</option>)}
                        </select>
                      ) : <NumberField value={vals[p.key]} onChange={(v) => setVal(p.key, Math.max(p.min ?? 0, v))} />}
                    </div>
                  ))}
                </div>
                {kd && <div className="mb-2 font-mono text-[11px] text-[var(--muted)]">DIN 6885: b × h = {kd.b} × {kd.h} mm · t1 = {kd.t1} mm</div>}
                {def.id === 'keywayShaft' && !kd && <div className="mb-2 text-[11px] text-[var(--bad)]">{T(isTr, 'DIN 6885 tablosu 6–85 mm mil çapını kapsar', 'DIN 6885 covers shaft Ø 6–85 mm')}</div>}
                {def.face ? (
                  <button type="button" onClick={() => st.setTemplateFace(st.templateFace ? null : { id: def.id, values: vals })}
                    className={`w-full rounded-[var(--radius-s)] border px-2 py-1.5 text-[12px] ${st.templateFace ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 text-[var(--cyan)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--hover)]'}`}>
                    {st.templateFace ? T(isTr, 'Modelde düz bir yüze tıklayın… (iptal için tekrar basın)', 'Click a planar face on the model… (press again to cancel)') : T(isTr, 'Yüz seç ve ekle', 'Pick a face and add')}
                  </button>
                ) : (
                  <button type="button" onClick={insert} className="w-full rounded-[var(--radius-s)] bg-[var(--ok)] px-2 py-1.5 text-[12px] text-[var(--accent-ink)]">{T(isTr, 'Ekle', 'Insert')}</button>
                )}
                <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Şablon tek parça değil: eskiz + ekstrüzyon / döndürme / kesim / delik adımları olarak ağaca eklenir; her adım sonradan düzenlenir.', 'Not a one-shot block: it lands as sketch + extrude / revolve / cut / hole steps; edit any step afterwards.')}</div>
              </div>
            );
          })()}
          {mode === 'sketch' && showShapes && (() => {
            const v = shapeV;
            const set = (k: string, x: number) => setShapeV((s) => ({ ...s, [k]: x }));
            const fld = (k: string, tr: string, en: string, neg = false) => (
              <div key={k}><label className="mb-0.5 block text-[11px] text-[var(--muted)]">{T(isTr, tr, en)}</label><NumberField value={v[k]} allowNegative={neg} onChange={(x) => set(k, x)} /></div>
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
              ping(T(isTr, 'Şekil eklendi', 'Shape added'));
            };
            const kw = keywayFor(v.d);
            return (
              <div className="absolute right-3 top-3 z-20 w-72 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
                <div className="mb-2 flex items-center justify-between font-semibold">
                  <span className="flex items-center gap-1.5"><Hexagon size={15} className="text-[var(--cyan)]" />{T(isTr, 'Şekiller', 'Shapes')}</span>
                  <button type="button" onClick={() => setShowShapes(false)} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={14} /></button>
                </div>
                <select value={shapeKind} onChange={(e) => setShapeKind(e.target.value as typeof shapeKind)} className="mb-2 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
                  {kinds.map(([k, tr, en]) => <option key={k} value={k}>{T(isTr, tr, en)}</option>)}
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
                {shapeKind === 'keyway' && <div className="mb-2 font-mono text-[11px] text-[var(--muted)]">{kw ? `DIN 6885: ${kw.b} × ${kw.h} · t1 = ${kw.t1} mm` : T(isTr, 'Tablo dışı çap (6–85 mm)', 'Ø outside the table (6–85 mm)')}</div>}
                <button type="button" onClick={apply} className="w-full rounded-[var(--radius-s)] bg-[var(--ok)] px-2 py-1.5 text-[12px] text-[var(--accent-ink)]">{T(isTr, 'Eskize ekle', 'Add to sketch')}</button>
                <div className="mt-2 text-[11px] text-[var(--muted)]">{T(isTr, 'Normal çizgi ve yaylar olarak eklenir; sürükleyip ölçülendirerek düzenleyebilirsiniz. Eskizi bitirince ekstrüzyon paneli kendiliğinden açılır.', 'Added as ordinary lines and arcs you can drag and dimension. Finishing the sketch opens the extrude panel straight away.')}</div>
              </div>
            );
          })()}
          {mode === 'model' && st.inspect === 'mass' && (() => {
            const mat = ENGINEERING_MATERIALS.find((m) => m.id === st.materialId) ?? ENGINEERING_MATERIALS[0];
            const rows = [{ name: T(isTr, 'Toplam', 'Total'), m: massProperties(regen.bodies.map((b) => b.geometry)) }, ...(regen.bodies.length > 1 ? regen.bodies.map((b) => ({ name: b.name, m: massProperties([b.geometry]) })) : [])];
            const k = mat.density * 1e-6; // g/cm³ → kg/mm³ … kg·mm² per mm⁵
            const tot = rows[0].m;
            const pm = principalMoments(tot.inertia);
            return (
              <div className="absolute right-3 top-3 z-20 w-80 max-h-[85vh] overflow-y-auto rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
                <div className="mb-2 flex items-center justify-between font-semibold"><span className="flex items-center gap-1.5"><Weight size={15} className="text-[var(--cyan)]" />{T(isTr, 'Kütle özellikleri', 'Mass properties')}</span>
                  <button type="button" onClick={() => st.setInspect('mass')} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={14} /></button></div>
                <label className="mb-1 block text-[11px] text-[var(--muted)]">{T(isTr, 'Malzeme', 'Material')}</label>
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
                  <div className="mb-1 text-[10px] uppercase tracking-wide text-[var(--std)]">{T(isTr, 'Atalet (CG\'ye göre, kg·mm²)', 'Inertia about CG (kg·mm²)')}</div>
                  <div>Ixx {(tot.inertia.xx * k).toFixed(2)} · Iyy {(tot.inertia.yy * k).toFixed(2)} · Izz {(tot.inertia.zz * k).toFixed(2)}</div>
                  <div>Ixy {(tot.inertia.xy * k).toFixed(2)} · Iyz {(tot.inertia.yz * k).toFixed(2)} · Ixz {(tot.inertia.xz * k).toFixed(2)}</div>
                  <div>{T(isTr, 'Asal', 'Principal')}: {pm.map((x) => (x * k).toFixed(2)).join(' / ')}</div>
                  <div className="mt-1 text-[10px] text-[var(--muted)]">{T(isTr, 'Kapalı çokyüzlü integralleri (Eberly 2002 / Mirtich 1996)', 'Closed polyhedral integrals (Eberly 2002 / Mirtich 1996)')}</div>
                </div>
              </div>
            );
          })()}
          {mode === 'model' && st.inspect === 'measure' && (
            <div className="absolute right-3 top-3 z-20 w-72 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[12px] text-[var(--ink)] shadow-xl">
              <div className="mb-2 flex items-center justify-between font-semibold"><span className="flex items-center gap-1.5"><Ruler size={15} className="text-[var(--cyan)]" />{T(isTr, 'Ölç', 'Measure')}</span>
                <button type="button" onClick={() => st.setInspect('measure')} className="rounded-[var(--radius-s)] p-1 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={14} /></button></div>
              {!st.measurePicks.length && <div className="text-[11px] text-[var(--muted)]">{T(isTr, 'Köşe, kenar veya yüze tıklayın; ikinci seçim ikisi arasını ölçer.', 'Click a vertex, edge or face; a second pick measures between the two.')}</div>}
              {st.measurePicks.map((p, i) => (
                <div key={i} className="mb-1 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 font-mono text-[11px]">
                  <div className="mb-0.5 text-[10px] uppercase tracking-wide text-[var(--std)]">{i + 1}. {refLabel(p.ent, isTr)}</div>
                  {measureOne(p.ent, p.glow).map((m, j) => <div key={j}>{m.label[isTr ? 'tr' : 'en']} = <span className="text-[var(--cyan)]">{m.value.toFixed(3)} {m.unit}</span></div>)}
                </div>
              ))}
              {st.measurePicks.length === 2 && (
                <div className="mb-1 rounded-[var(--radius-s)] border border-[var(--cyan)] bg-[var(--cyan)]/10 p-2 font-mono text-[11px]">
                  {measureTwo(st.measurePicks[0].ent, st.measurePicks[1].ent).map((m, j) => <div key={j}>{m.label[isTr ? 'tr' : 'en']} = <span className="text-[var(--cyan)]">{m.value.toFixed(3)} {m.unit}</span></div>)}
                </div>
              )}
              {st.measurePicks.length > 0 && <button type="button" onClick={st.clearMeasure} className="mt-1 w-full rounded-[var(--radius-s)] border border-[var(--line)] px-2 py-1 text-[11px] text-[var(--alu)] hover:bg-[var(--hover)]">{T(isTr, 'Temizle', 'Clear')}</button>}
            </div>
          )}
          {st.section.on && (
            <div className="absolute bottom-3 left-3 z-20 w-64 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-2 text-[11px] text-[var(--ink)] shadow-xl">
              <div className="mb-1 flex items-center justify-between font-semibold"><span className="flex items-center gap-1.5"><Slice size={14} className="text-[var(--cyan)]" />{T(isTr, 'Kesit görünümü', 'Section view')}</span>
                <button type="button" onClick={() => st.setSection({ on: false })} className="rounded-[var(--radius-s)] p-0.5 text-[var(--muted)] hover:bg-[var(--hover)]"><X size={13} /></button></div>
              <select value={st.section.plane} onChange={(e) => st.setSection({ plane: e.target.value })} className="mb-1 w-full rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] px-1.5 py-1 text-[11px]">
                <option value="XY">{T(isTr, 'Ön düzlem (XY)', 'Front plane (XY)')}</option>
                <option value="XZ">{T(isTr, 'Üst düzlem (XZ)', 'Top plane (XZ)')}</option>
                <option value="YZ">{T(isTr, 'Sağ düzlem (YZ)', 'Right plane (YZ)')}</option>
                {doc.features.filter((x) => x.type === 'refPlane').map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}
              </select>
              <div className="mb-1 flex items-center gap-2">
                <span className="text-[var(--muted)]">{T(isTr, 'Öteleme', 'Offset')}</span>
                <input type="range" min={-200} max={200} step={0.5} value={st.section.offset} onChange={(e) => st.setSection({ offset: Number(e.target.value) })} className="flex-1" />
                <span className="w-12 text-right font-mono">{st.section.offset.toFixed(1)}</span>
              </div>
              <label className="flex items-center gap-1.5 text-[var(--alu)]"><input type="checkbox" checked={st.section.flip} onChange={(e) => st.setSection({ flip: e.target.checked })} />{T(isTr, 'Ters taraf', 'Flip side')}</label>
            </div>
          )}
          {mode === 'sketch' && hud.readout && (
            <div className="pointer-events-none absolute left-1/2 top-3 -translate-x-1/2 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] px-2 py-0.5 font-mono text-[12px] text-[var(--ink)]">{hud.readout}</div>
          )}
          {toast && <div className="pointer-events-none absolute bottom-10 left-1/2 -translate-x-1/2 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] px-3 py-1.5 text-[12px] text-[var(--ink)] shadow-lg">{toast}</div>}
          {showHelp && (
            <div className="absolute right-3 top-3 z-30 w-72 rounded-[var(--radius-m)] border border-[var(--line)] bg-[var(--bg-1)] p-3 text-[11px] leading-relaxed text-[var(--alu)] shadow-xl">
              <div className="mb-1 font-semibold text-[var(--ink)]">{T(isTr, 'Kısayollar', 'Shortcuts')}</div>
              <div className="grid grid-cols-[70px_1fr] gap-x-2 font-mono">
                <span>S</span><span>{T(isTr, 'Yeni eskiz / Seç', 'New sketch / Select')}</span>
                <span>L R C A</span><span>{T(isTr, 'Çizgi, Dikdörtgen, Daire, Yay', 'Line, Rect, Circle, Arc')}</span>
                <span>T</span><span>{T(isTr, 'Buda (Trim)', 'Trim')}</span>
                <span>D</span><span>{T(isTr, 'Ölçü', 'Dimension')}</span>
                <span>H / V</span><span>{T(isTr, 'Seçiliye yatay/dikey', 'Horizontal/vertical')}</span>
                <span>X</span><span>{T(isTr, 'Yapı çizgisi', 'Construction')}</span>
                <span>Del</span><span>{T(isTr, 'Sil', 'Delete')}</span>
                <span>Ctrl+Z/Y</span><span>{T(isTr, 'Geri/İleri', 'Undo/Redo')}</span>
                <span>Ctrl+Enter</span><span>{T(isTr, 'Eskizi bitir', 'Finish sketch')}</span>
                <span>E</span><span>{T(isTr, 'Ekstrüzyon', 'Extrude')}</span>
                <span>F</span><span>{T(isTr, 'Sığdır', 'Fit')}</span>
                <span>{T(isTr, 'Fare', 'Mouse')}</span><span>{T(isTr, 'Eskizde: sağ = kaydır, orta = döndür', 'In sketch: right = pan, middle = orbit')}</span>
              </div>
            </div>
          )}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-3 border-t border-[var(--line)] bg-[var(--bg-1)] px-3 py-1 text-[11px] text-[var(--muted)]">
        <span className="truncate">{hint}</span>
        <span className="ml-auto flex shrink-0 items-center gap-3 font-mono">
          {mode === 'sketch' && hud.cursor && <span>u {hud.cursor.x.toFixed(2)} · v {hud.cursor.y.toFixed(2)} mm</span>}
          {mode === 'sketch' && hud.snap && <span className="text-[var(--ok)]">{hud.snap}</span>}
          {mode === 'sketch' && draft && (
            <span className={solveState && !solveState.converged ? 'text-[var(--bad)]' : dof === 0 ? 'text-[var(--ok)]' : ''}>
              {solveState && !solveState.converged ? T(isTr, 'Aşırı/çelişkili kısıt', 'Over/conflicting constraints') : dof === 0 ? T(isTr, 'Tam tanımlı', 'Fully defined') : `${dof} ${T(isTr, 'serbestlik', 'DOF free')}`}
            </span>
          )}
          {mode === 'sketch' && prof && (
            <span className={prof.auto.length ? 'text-[var(--ok)]' : 'text-[var(--warn)]'}>
              {prof.auto.length ? `${prof.auto.length} ${T(isTr, 'kapalı profil', 'closed profile(s)')}` : T(isTr, 'kapalı profil yok', 'no closed profile')}
              {prof.openEdges > 0 && ` · ${prof.openEdges} ${T(isTr, 'açık kenar', 'open edges')}`}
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
                <span>{T(isTr, '2D Eskiz Çoğaltma (Array)', '2D Sketch Array')}</span>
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
                {T(isTr, 'Doğrusal Dizi', 'Linear')}
              </button>
              <button
                type="button"
                onClick={() => setArrayTab('circular')}
                className={`flex-1 rounded py-1 text-center font-medium ${arrayTab === 'circular' ? 'bg-[var(--bg-0)] text-[var(--cyan)] shadow-sm' : 'text-[var(--muted)] hover:text-[var(--ink)]'}`}
              >
                {T(isTr, 'Dairesel Dizi', 'Circular')}
              </button>
            </div>

            {arrayTab === 'linear' ? (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'X Adedi (n1)', 'Count X (n1)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCountX} onChange={(v) => setArrCountX(Math.max(1, Math.round(v)))} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'X Aralığı (mm)', 'Spacing X (mm)')}</span>
                  <div className="w-24">
                    <NumberField value={arrStepX} onChange={(v) => setArrStepX(v)} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Y Adedi (n2)', 'Count Y (n2)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCountY} onChange={(v) => setArrCountY(Math.max(1, Math.round(v)))} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Y Aralığı (mm)', 'Spacing Y (mm)')}</span>
                  <div className="w-24">
                    <NumberField value={arrStepY} onChange={(v) => setArrStepY(v)} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Açı (°)', 'Angle (°)')}</span>
                  <div className="w-24">
                    <NumberField value={arrAngle} onChange={(v) => setArrAngle(v)} />
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Merkez X (mm)', 'Center X (mm)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCircCenterX} onChange={(v) => setArrCircCenterX(v)} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Merkez Y (mm)', 'Center Y (mm)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCircCenterY} onChange={(v) => setArrCircCenterY(v)} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Toplam Adet (n)', 'Total Count (n)')}</span>
                  <div className="w-24">
                    <NumberField value={arrCircCount} onChange={(v) => setArrCircCount(Math.max(2, Math.round(v)))} />
                  </div>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-[11px] text-[var(--muted)]">{T(isTr, 'Toplam Açı (°)', 'Total Angle (°)')}</span>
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
                {T(isTr, 'Vazgeç', 'Cancel')}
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
                  ping(T(isTr, 'Çoğaltma uygulandı', 'Pattern applied'));
                }}
                className="flex-1 rounded-[var(--radius-s)] bg-[var(--cyan)] py-1.5 text-center font-semibold text-[var(--accent-ink)] hover:opacity-90 cursor-pointer"
              >
                {T(isTr, 'Uygula', 'Apply')}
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
                  {T(isTr, 'ALUCAD DİNAMİK BLOK KÜTÜPHANESİ', 'ALUCAD DYNAMIC BLOCKS LIBRARY')}
                </span>
                <span className="text-[10px] text-[var(--muted)] font-mono">AutoCAD 2D CAD & Part Studio</span>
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
                  ping(T(isTr, `${blockDef.nameTr || blockDef.name} eskize eklendi`, `Added ${blockDef.name} to sketch`));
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
