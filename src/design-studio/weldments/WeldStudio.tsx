'use client';

/**
 * 🧑‍🏭 WELD STUDIO (Kaynak & Talaşlı İmalat Stüdyosu)
 * Dedicated environment for welded structures, joint fit-up, and post-weld machining.
 * Implements:
 * - ISO 2553:2019 Symbolic representation & joint types (Fillet, Butt, Seam, Bevel)
 * - EN 1993-1-8:2005 Eurocode 3 Weld Resistance (Fw,Rd, throat thickness a, Leff)
 * - Post-weld machining: Extrude cuts, milling pockets, and drilling through welds & members
 * - Auto fit-up & structural gusset reinforcement
 */

import React, { useState, useMemo, useEffect, useRef } from 'react';
import dynamic from 'next/dynamic';
import {
  Flame,
  Scissors,
  CircleDot,
  Sparkles,
  ChevronRight,
  ChevronDown,
  Trash2,
  Check,
  X,
  Plus,
  Box,
  Layers,
  Send,
  Eye,
  EyeOff,
  Pencil,
  Info,
  Maximize2,
  HelpCircle,
  FolderPlus,
  Wrench,
  ShieldCheck,
  FileSpreadsheet,
  Link2,
  Copy,
  Sliders,
} from 'lucide-react';
import { useDesignStore } from '@/design-studio/designStore';
import { useI18nStore } from '@/store/i18nStore';
import { t12 } from '@/locales/t12';
import { calculateWeldProperties } from './weldmentEngine';
import { WeldmentModal } from './WeldmentModal';
import { WeldBeadInspector, MemberInspector, InspectorEmptyHint, type WeldInspectorTab } from './WeldInspector';
import { WeldmentMatesSection, WeldmentPostWeldSection, WeldmentCutListSection } from './WeldmentTreeSections';
import { weldmentScene, weldmentDoc } from './weldmentFeatures';
import { usePartStore } from '@/cad/part/partStore';
import { Slot, StudioRegionsContext } from '../v2/studioRegions';
import type { PartDoc } from '@/cad/part/features';
import type * as THREE from 'three';

// the Part Studio (toolbar + feature engine) machines the weldment like one part
const PartStudio = dynamic(() => import('@/cad/part/PartStudio').then((m) => m.PartStudio), { ssr: false });
import { ChassisTemplatesModal } from './chassis/ChassisTemplatesModal';
import { ChassisEditorPanel } from './chassis/ChassisEditorPanel';

const DesignViewport = dynamic(
  () => import('@/design-studio/DesignViewport').then((m) => m.DesignViewport),
  { ssr: false }
);

export interface WeldStudioProps {
  onClose: () => void;
  onSendToAssembly?: () => void;
}

export function WeldStudio({ onClose, onSendToAssembly }: WeldStudioProps) {
  const { language } = useI18nStore();
  const isTr = language === 'tr';

  const parts = useDesignStore((s) => s.parts);
  const weldBeads = useDesignStore((s) => s.weldBeads);
  const selectedWeldId = useDesignStore((s) => s.selectedWeldId);
  const setSelectedWeldId = useDesignStore((s) => s.setSelectedWeldId);
  const selectWeldBead = useDesignStore((s) => s.selectWeldBead);
  const duplicateWeldBead = useDesignStore((s) => s.duplicateWeldBead);
  const selectedId = useDesignStore((s) => s.selectedId);
  const select = useDesignStore((s) => s.select);
  const removeWeldBead = useDesignStore((s) => s.removeWeldBead);
  const loadSampleWeldedChassis = useDesignStore((s) => s.loadSampleWeldedChassis);
  const addPart = useDesignStore((s) => s.addPart);
  const tool = useDesignStore((s) => s.tool);
  const setTool = useDesignStore((s) => s.setTool);
  const cuts = useDesignStore((s) => s.cuts);
  const holes = useDesignStore((s) => s.holes);
  const removeCut = useDesignStore((s) => s.removeCut);
  const removeHole = useDesignStore((s) => s.removeHole);
  const openPartStudioForPart = useDesignStore((s) => s.openPartStudioForPart);
  const subAssemblies = useDesignStore((s) => s.subAssemblies);
  const activeWeldmentId = useDesignStore((s) => s.activeWeldmentId);
  const weldPick = useDesignStore((s) => s.weldPick);
  const weldPickNotice = useDesignStore((s) => s.weldPickNotice);
  const createWeldment = useDesignStore((s) => s.createWeldment);
  const setActiveWeldment = useDesignStore((s) => s.setActiveWeldment);
  const addPartsToWeldment = useDesignStore((s) => s.addPartsToWeldment);
  const removePartFromWeldment = useDesignStore((s) => s.removePartFromWeldment);
  const weldments = useMemo(() => subAssemblies.filter((sa) => sa.weldment), [subAssemblies]);
  const members = useMemo(() => (activeWeldmentId ? parts.filter((p) => p.subAssemblyId === activeWeldmentId) : []), [parts, activeWeldmentId]);
  const others = useMemo(() => parts.filter((p) => !activeWeldmentId || p.subAssemblyId !== activeWeldmentId), [parts, activeWeldmentId]);
  const visibleWelds = useMemo(() => {
    if (!activeWeldmentId) return weldBeads;
    const ids = new Set(members.map((p) => p.id));
    return weldBeads.filter((w) => ids.has(w.partAId) || ids.has(w.partBId));
  }, [weldBeads, members, activeWeldmentId]);

  // Weld Studio edits one weldment: its rigid locks are released while open, restored on close.
  useEffect(() => {
    const st = useDesignStore.getState();
    // a sketch-cut left over from an older session must not reopen the old cut toolbar here
    if (st.tool === 'sketch-cut') st.setTool('select');
    const first = st.activeWeldmentId || st.subAssemblies.find((sa) => sa.weldment)?.id || null;
    if (first) st.beginWeldmentEdit(first);
    return () => {
      useDesignStore.getState().cancelWeldPick();
      useDesignStore.getState().endWeldmentEdit();
    };
  }, []);

  // Cross section state
  const [sectionAxis, setSectionAxis] = useState<'NONE' | 'X' | 'Y' | 'Z'>('NONE');
  const [sectionOffset, setSectionOffset] = useState<number>(0);
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [inspectorTab, setInspectorTab] = useState<WeldInspectorTab>('all');
  // post-weld machining: Part Studio opened on the weldment's own feature history
  const [machining, setMachining] = useState(false);
  const savedPartStudio = useRef<{ doc: PartDoc; linkedPartId: string | null; baseGeometry: THREE.BufferGeometry | null } | null>(null);
  const [isChassisOpen, setIsChassisOpen] = useState(false);
  const hasChassis = parts.some((p) => p.chassis);
  const [rightTab, setRightTab] = useState<'chassis' | 'report'>('chassis');
  const showEditor = hasChassis && rightTab === 'chassis';
  const [toast, setToast] = useState<string | null>(null);

  const ping = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((t) => (t === msg ? null : t)), 2800);
  };

  // One object is edited at a time, like the Part editor: a weld bead or a member.
  const activeBead = useMemo(() => weldBeads.find((w) => w.id === selectedWeldId) || null, [weldBeads, selectedWeldId]);
  const activeMember = useMemo(() => (selectedId ? parts.find((p) => p.id === selectedId) || null : null), [parts, selectedId]);
  const activeKind: 'weld' | 'member' | 'none' = activeBead ? 'weld' : activeMember ? 'member' : 'none';

  // Picking a member (tree or 3D view) hands the inspector over from the weld to that member.
  // (When both change in one update — e.g. loading the sample chassis — the weld pick wins.)
  const prevSel = useRef({ part: selectedId, weld: selectedWeldId });
  useEffect(() => {
    const prev = prevSel.current;
    if (selectedId && selectedId !== prev.part && selectedWeldId && selectedWeldId === prev.weld) {
      setSelectedWeldId(null);
    }
    prevSel.current = { part: selectedId, weld: selectedWeldId };
  }, [selectedId, selectedWeldId, setSelectedWeldId]);

  // Delete removes the selected weld, Ctrl/Cmd+D clones it, Esc clears the selection.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement | null;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'SELECT' || el.tagName === 'TEXTAREA' || el.isContentEditable)) return;
      if (e.key === 'Escape' && useDesignStore.getState().weldPick) {
        useDesignStore.getState().cancelWeldPick();
        return;
      }
      const weldId = useDesignStore.getState().selectedWeldId;
      if (!weldId) return;
      if (e.key === 'Delete') {
        e.preventDefault();
        useDesignStore.getState().removeWeldBead(weldId);
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd') {
        e.preventDefault();
        useDesignStore.getState().duplicateWeldBead(weldId);
      } else if (e.key === 'Escape') {
        useDesignStore.getState().selectWeldBead(null);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  // Overall weldment metrics
  const totalMetrics = useMemo(() => {
    let mass = 0;
    let volume = 0;
    let length = 0;
    weldBeads.forEach((w) => {
      const r = calculateWeldProperties(w);
      mass += r.weldMassKg;
      volume += r.weldVolumeCm3;
      length += r.totalLengthMm;
    });
    return {
      mass: Math.round(mass * 1000) / 1000,
      volume: Math.round(volume * 10) / 10,
      length: Math.round(length),
    };
  }, [weldBeads]);

  // New welds: the user picks one face on each member, the bead runs where they meet.
  const handleStartPick = (type: 'fillet' | 'butt') => {
    const st = useDesignStore.getState();
    if (!st.activeWeldmentId) {
      ping(t12(language, 'Create a weldment and add the members first', 'Önce bir kaynaklı montaj oluşturup parçaları ekleyin'));
      return;
    }
    if (st.weldPick?.type === type) {
      st.cancelWeldPick();
      return;
    }
    st.startWeldPick(type);
    selectWeldBead(null);
  };

  const openMachining = (featureId: string | null) => {
    const st = useDesignStore.getState();
    const wid = st.activeWeldmentId;
    const scene = wid ? weldmentScene(st.parts, st.subAssemblies, st.weldBeads, wid) : null;
    if (!wid || !scene) {
      ping(t12(language, 'Create a weldment with its members first', 'Önce parçalarıyla bir kaynaklı montaj oluşturun'));
      return;
    }
    st.cancelWeldPick();
    const ps = usePartStore.getState();
    if (!savedPartStudio.current) savedPartStudio.current = { doc: ps.doc, linkedPartId: ps.linkedPartId, baseGeometry: ps.baseGeometry };
    usePartStore.setState({ mode: 'model', draft: null, featureDraft: null, sketchFeatureId: null, selectedFeatureId: null, linkedPartId: null, baseGeometry: null, docPast: [], docFuture: [] });
    ps.setDoc(weldmentDoc(scene, st.parts), false);
    if (featureId) {
      const f = usePartStore.getState().doc.features.find((x) => x.id === featureId);
      if (f?.type === 'sketch') usePartStore.getState().editSketch(featureId);
      else if (f) usePartStore.getState().editFeature(featureId);
    }
    usePartStore.getState().requestView('fit');
    setMachining(true);
  };
  const closeMachining = () => {
    const saved = savedPartStudio.current;
    savedPartStudio.current = null;
    if (saved) {
      usePartStore.setState({ mode: 'model', draft: null, featureDraft: null, sketchFeatureId: null, selectedFeatureId: null, docPast: [], docFuture: [] });
      usePartStore.getState().setDoc(saved.doc, false);
      usePartStore.setState({ linkedPartId: saved.linkedPartId, baseGeometry: saved.baseGeometry });
    }
    setMachining(false);
  };
  const applyMachining = () => {
    const wid = useDesignStore.getState().activeWeldmentId;
    if (wid) useDesignStore.getState().setWeldmentDoc(wid, usePartStore.getState().doc);
    closeMachining();
    ping(t12(language, '✓ Post-weld features applied to the weldment', '✓ Kaynak sonrası işlemler kaynaklı montaja uygulandı'));
  };
  // leaving Weld Studio while machining restores the user's own Part Studio document
  useEffect(() => () => { if (savedPartStudio.current) closeMachining(); }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // Face-pick feedback from the viewport
  useEffect(() => {
    if (!weldPickNotice) return;
    const msg: Record<string, [string, string]> = {
      'pick-second': ['Now pick the face on the other member', 'Şimdi diğer parçadaki yüzeyi seçin'],
      placed: ['✓ Weld placed along the joint line', '✓ Kaynak birleşim çizgisine yerleştirildi'],
      'not-planar': ['Pick a flat face', 'Düz bir yüzey seçin'],
      'not-member': ['That part is not in this weldment — add it first', 'Bu parça bu kaynaklı montajda değil — önce ekleyin'],
      'no-weldment': ['Create a weldment first', 'Önce bir kaynaklı montaj oluşturun'],
      'same-part': ['Pick faces on two different members', 'İki farklı parçada yüzey seçin'],
      'parallel-apart': ['These faces are parallel and apart — they never meet', 'Bu yüzeyler paralel ve ayrık — hiç birleşmiyor'],
      'face-to-face': ['Faces lie on each other: pick an edge face and the surface it stands on', 'Yüzeyler üst üste: kenar yüzünü ve oturduğu yüzeyi seçin'],
      'no-contact': ['These faces do not touch — position the members first (Mate)', 'Bu yüzeyler birbirine değmiyor — önce parçaları konumlayın (İlişki)'],
      'no-corner': ['No inside corner between these faces for a fillet weld', 'Bu yüzeyler arasında köşe kaynağı için iç köşe yok'],
    };
    const m = msg[weldPickNotice.code];
    if (m) ping(t12(language, m[0], m[1]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [weldPickNotice]);

  // Quick Action: Add Structural Gusset Plate
  const handleAddGusset = () => {
    addPart('L-bracket');
    ping(t12(language, '📐 Added Structural Gusset Plate', '📐 Takviye Bayrak Plakası Eklendi'));
  };

  // Quick Action: Add Welded Extruded Plate / Flange
  const handleAddPlate = () => {
    addPart('box');
    ping(t12(language, '📦 Added Welded Base Plate', '📦 Kaynaklı Taban Plakası Eklendi'));
  };

  const handleFinish = () => {
    if (onSendToAssembly) onSendToAssembly();
    else onClose();
  };

  return (
    <div className="flex flex-col w-full h-full bg-[var(--bg-0)] text-[var(--ink)] overflow-hidden select-none font-sans">
      {/* ─── 1. TOP HEADER & WELD STUDIO RIBBON ─── */}
      <Slot region="ribbon" className="shrink-0 flex flex-col border-b border-[var(--line)] bg-[var(--bg-1)]" hostedClassName="region-ribbon-flat flex shrink-0 flex-nowrap items-center gap-2">
        {/* Row 1: Studio Title & Master Action Controls */}
        <div className="flex items-center justify-between px-3 py-1.5 border-b border-[var(--line)]">
          {/* title, back and close live in the studio shell (mode bar / breadcrumb); only the standards note stays */}
          <div className="flex items-center gap-2">
            <span className="text-[10px] font-mono font-bold text-[var(--warn)]">
              [ISO 2553 · EN 1993-1-8]
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setIsModalOpen(true)}
              className="px-2.5 py-1 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-amber-500/40 text-amber-300 font-bold text-[10px] flex items-center gap-1 cursor-pointer"
              title={t12(language, 'Open Weldment Property Manager', 'Kaynak Parametre Yöneticisini Aç')}
            >
              <Wrench size={11} />
              <span>{t12(language, 'Property Manager', 'Parametre Yöneticisi')}</span>
            </button>

            {/* Prominent Send to Assembly Button */}
            <button
              type="button"
              onClick={handleFinish}
              className="px-3 py-1 rounded-[var(--radius-s)] bg-[var(--cyan)] hover:brightness-110 text-[var(--accent-ink)] font-extrabold text-[11px] flex items-center gap-1.5 shadow-md transition cursor-pointer active:scale-95"
              title={t12(language, 'Apply welds and return to assembly', 'Kaynaklı yapıyı montaja gönder ve montaja dön')}
            >
              <Send size={12} />
              <span>{t12(language, 'Send to Assembly', 'Montaja Gönder')}</span>
            </button>

          </div>
        </div>

        {/* Row 2: Contextual Weldment Ribbon */}
        <div className="flex items-center gap-1 px-3 py-1 overflow-x-auto no-scrollbar font-mono text-[10px]">
          {/* Parametric chassis templates */}
          <button
            type="button"
            onClick={() => setIsChassisOpen(true)}
            className="px-2 py-1 rounded-[var(--radius-s)] bg-[var(--cyan)] hover:brightness-110 text-[var(--accent-ink)] font-bold flex items-center gap-1 cursor-pointer shrink-0"
          >
            <Layers size={11} />
            <span>{isTr ? 'Şasi Şablonları' : 'Chassis Templates'}</span>
          </button>

          {/* Post-weld machining with the Part Studio tools (cuts, holes, fillets, section, measure, mass) */}
          <button
            type="button"
            data-testid="weld-machining"
            onClick={() => (machining ? closeMachining() : openMachining(null))}
            aria-pressed={machining}
            className={`px-2 py-1 rounded-[var(--radius-s)] border font-bold flex items-center gap-1 cursor-pointer shrink-0 ${
              machining ? 'bg-[var(--cyan)] border-[var(--cyan)] text-[var(--accent-ink)]' : 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--cyan)] hover:bg-[var(--bg-3)]'
            }`}
            title={t12(language, 'Machine the whole weldment like one part (Part Modeler tools)', 'Tüm kaynaklı montajı tek parça gibi işle (Parça Modelleyici araçları)')}
          >
            <Wrench size={11} />
            <span>{t12(language, 'Machining (Part Modeler)', 'Talaşlı İşleme (Parça Modelleyici)')}</span>
          </button>

          {/* New welds by picking two faces (ISO 2553 fillet / butt) */}
          <button
            type="button"
            data-testid="weld-pick-fillet"
            onClick={() => handleStartPick('fillet')}
            aria-pressed={weldPick?.type === 'fillet'}
            className={`px-2 py-1 rounded-[var(--radius-s)] border font-bold flex items-center gap-1 cursor-pointer shrink-0 ${
              weldPick?.type === 'fillet'
                ? 'bg-[var(--warn)] border-[var(--warn)] text-[var(--accent-ink)]'
                : 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--warn)] hover:bg-[var(--bg-3)]'
            }`}
            title={t12(language, 'Pick a face on each member: the fillet runs where they meet', 'Her parçada bir yüzey seçin: köşe kaynağı birleştikleri çizgiye yerleşir')}
          >
            <Flame size={11} />
            <span>{t12(language, '+ Fillet Weld', '+ Köşe Kaynağı')}</span>
          </button>

          <button
            type="button"
            data-testid="weld-pick-butt"
            onClick={() => handleStartPick('butt')}
            aria-pressed={weldPick?.type === 'butt'}
            className={`px-2 py-1 rounded-[var(--radius-s)] border font-bold flex items-center gap-1 cursor-pointer shrink-0 ${
              weldPick?.type === 'butt'
                ? 'bg-[var(--warn)] border-[var(--warn)] text-[var(--accent-ink)]'
                : 'bg-[var(--bg-2)] border-[var(--line)] text-[var(--warn)] hover:bg-[var(--bg-3)]'
            }`}
            title={t12(language, 'Pick the top faces of two plates edge to edge', 'Kenar kenara duran iki plakanın üst yüzlerini seçin')}
          >
            <span>⚡</span>
            <span>{t12(language, '+ Butt Weld', '+ Alın Kaynağı')}</span>
          </button>

          <div className="w-[1px] h-4 bg-slate-700 mx-1 shrink-0" />

          {/* Structural Gusset */}
          <button
            type="button"
            onClick={handleAddGusset}
            className="px-2 py-1 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-sky-300 font-bold flex items-center gap-1 cursor-pointer shrink-0"
            title={t12(language, 'Add Structural Gusset Plate', 'Kaynaklı Köşe Takviye Bayrak Plakası Ekle')}
          >
            <span>📐</span>
            <span>{t12(language, '+ Gusset Plate', '+ Takviye Bayrak')}</span>
          </button>

          {/* Extruded Plate */}
          <button
            type="button"
            onClick={handleAddPlate}
            className="px-2 py-1 rounded-[var(--radius-s)] bg-[var(--bg-2)] hover:bg-[var(--bg-3)] border border-[var(--line)] text-purple-300 font-bold flex items-center gap-1 cursor-pointer shrink-0"
            title={t12(language, 'Add Welded Flange / Base Plate', 'Kaynaklı Flanş / Taban Plakası Ekle')}
          >
            <Box size={11} className="text-purple-400" />
            <span>{t12(language, '+ Extrude Plate', '+ Plaka / Ekstrüzyon')}</span>
          </button>

          <div className="w-[1px] h-4 bg-slate-700 mx-1 shrink-0" />

          {/* Cuts through the weldment are made with "Machining (Part Modeler)"; the old sketch-cut toolbar is gone. */}

          {/* Drill Hole Through Weld */}
          <button
            type="button"
            onClick={() => {
              setTool(tool === 'hole' ? 'select' : 'hole');
              useDesignStore.getState().setClickToPlaceHole(tool !== 'hole');
              ping(t12(language, '🔘 Drill hole through weld or member', '🔘 Kaynak veya Profil Delme: Yüzeye tıklayarak delik açın'));
            }}
            className={`px-2 py-1 rounded-[var(--radius-s)] font-bold flex items-center gap-1 cursor-pointer shrink-0 transition-colors ${
              tool === 'hole'
                ? 'bg-[var(--cyan)] text-black'
                : 'bg-[var(--bg-2)] text-slate-200 hover:text-[var(--cyan)] border border-[var(--line)]'
            }`}
            title={t12(language, 'Drill ISO hole through weld or member', 'Kaynağa veya profile ISO delik del')}
          >
            <CircleDot size={11} />
            <span>{t12(language, 'Drill Hole', 'Delik Del')}</span>
          </button>

          {/* Mates between weldment members (same solver as the assembly) */}
          <button
            type="button"
            onClick={() => {
              if (tool === 'mate') useDesignStore.getState().closeMateModal();
              else useDesignStore.getState().openMateModal();
              ping(t12(language, '🔗 Mate: click a face, hole or cylinder on two parts', '🔗 İlişki: iki parçada yüz, delik veya silindir tıklayın'));
            }}
            className={`px-2 py-1 rounded-[var(--radius-s)] font-bold flex items-center gap-1 cursor-pointer shrink-0 transition-colors ${
              tool === 'mate'
                ? 'bg-[var(--cyan)] text-[var(--accent-ink)]'
                : 'bg-[var(--bg-2)] text-[var(--alu)] hover:text-[var(--cyan)] border border-[var(--line)]'
            }`}
            title={t12(language, 'Position members and plates with face / hole mates', 'Profilleri ve plakaları yüz/delik ilişkileriyle konumlandır')}
          >
            <Link2 size={11} />
            <span>{t12(language, 'Mate', 'İlişki (Mate)')}</span>
          </button>

          <div className="w-[1px] h-4 bg-slate-700 mx-1 shrink-0" />

          {/* 1-Click Welded Chassis Sample */}
          <button
            type="button"
            onClick={() => {
              loadSampleWeldedChassis();
              ping(t12(language, '🚀 Sample Welded Chassis Loaded', '🚀 Örnek Kaynaklı Şasi Yüklendi'));
            }}
            className="px-2 py-1 rounded-[var(--radius-s)] bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/40 text-amber-300 font-bold flex items-center gap-1 cursor-pointer shrink-0"
            title={t12(language, 'Load ready-made welded chassis sample', 'Hazır kaynaklı boru şasi örneği yükle')}
          >
            <span>🚀</span>
            <span>{t12(language, 'Sample Chassis', 'Örnek Şasi')}</span>
          </button>

          {/* Cross-Section Plane Slicer */}
          <div className="flex items-center gap-1 ml-auto shrink-0">
            <span className="text-[9px] text-[var(--alu-dim)]">{t12(language, 'Sec:', 'Kesit:')}</span>
            {(['NONE', 'X', 'Y', 'Z'] as const).map((ax) => (
              <button
                key={ax}
                type="button"
                onClick={() => setSectionAxis(ax)}
                className={`px-1.5 py-0.5 rounded text-[9px] font-bold cursor-pointer ${
                  sectionAxis === ax
                    ? 'bg-[var(--cyan)] text-black'
                    : 'bg-[var(--bg-2)] text-slate-400 hover:text-white'
                }`}
              >
                {ax === 'NONE' ? (t12(language, 'Off', 'Kapalı')) : ax}
              </button>
            ))}
          </div>
        </div>
      </Slot>

      {/* ─── 2. MAIN 3-COLUMN STUDIO LAYOUT (or the Part Studio while machining) ─── */}
      {machining ? (
        <div className="flex-1 min-h-0 overflow-hidden" data-testid="weld-machining-studio">
          {/* the nested Part Studio keeps its own chrome here (it is a sub-mode of this workspace) */}
          <StudioRegionsContext.Provider value={null}>
          <PartStudio
            onClose={closeMachining}
            sendLabel={t12(language, 'Apply to weldment', 'Kaynaklı montaja uygula')}
            onSendBodies={applyMachining}
          />
          </StudioRegionsContext.Provider>
        </div>
      ) : (
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {/* Left: Weldment Feature Tree — select here or in the 3D view, edit on the right */}
        <Slot region="left" testId="weld-tree" className="w-[250px] xl:w-[270px] border-r border-[var(--line)] bg-[var(--bg-1)] flex flex-col shrink-0 overflow-y-auto p-2 space-y-3 font-mono text-[9.5px]" hostedClassName="flex h-full min-h-0 flex-col overflow-y-auto p-2 space-y-3 font-mono text-[9.5px]">
          {/* Weldment = sub-assembly: pick / create it, then move the parts to be welded into it */}
          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2 space-y-1.5" data-testid="weldment-panel">
            <div className="flex items-center justify-between pb-1 border-b border-[var(--line)] font-bold uppercase tracking-wider text-[var(--warn)]">
              <span className="flex items-center gap-1">
                <Layers size={10} />
                <span>{t12(language, 'WELDMENT (SUB-ASSEMBLY)', 'KAYNAKLI MONTAJ (ALT MONTAJ)')}</span>
              </span>
              <button
                type="button"
                data-testid="weldment-new"
                onClick={() => {
                  const sel = useDesignStore.getState().selectedId;
                  createWeldment(undefined, sel ? [sel] : []);
                  ping(t12(language, 'Weldment created — add the parts to be welded', 'Kaynaklı montaj oluşturuldu — kaynatılacak parçaları ekleyin'));
                }}
                className="px-1.5 py-0.5 rounded border border-[var(--line)] bg-[var(--bg-2)] text-[var(--ink)] hover:border-[var(--warn)] flex items-center gap-1 cursor-pointer normal-case tracking-normal"
                title={t12(language, 'New weldment sub-assembly', 'Yeni kaynaklı alt montaj')}
              >
                <FolderPlus size={9} />
                <span>{t12(language, 'New', 'Yeni')}</span>
              </button>
            </div>
            {weldments.length === 0 ? (
              <div className="text-[9px] text-[var(--muted)] py-1">
                {t12(language, 'No weldment yet. Create one, add the members, position them with Mate, then weld by picking two faces.', 'Henüz kaynaklı montaj yok. Oluşturun, parçaları ekleyin, İlişki (Mate) ile konumlayın, sonra iki yüzey seçerek kaynatın.')}
              </div>
            ) : (
              <select
                aria-label={t12(language, 'Active weldment', 'Etkin kaynaklı montaj')}
                value={activeWeldmentId || ''}
                onChange={(e) => setActiveWeldment(e.target.value || null)}
                className="w-full bg-[var(--bg-1)] border border-[var(--line)] rounded px-1.5 py-1 text-[10px] text-[var(--ink)] focus:outline-none focus:border-[var(--cyan)]"
              >
                {!activeWeldmentId && <option value="">{t12(language, '— choose —', '— seçin —')}</option>}
                {weldments.map((w) => (
                  <option key={w.id} value={w.id}>
                    {w.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          {/* Members of the active weldment */}
          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2">
            <div className="flex items-center justify-between pb-1 mb-1 border-b border-[var(--line)] font-bold uppercase tracking-wider text-[var(--alu)]">
              <span className="flex items-center gap-1">
                <Box size={10} className="text-[var(--cyan)]" />
                <span>{activeWeldmentId ? t12(language, 'WELDMENT MEMBERS', 'KAYNAKLI PARÇALAR') : t12(language, 'MEMBERS & PARTS', 'PROFİLLER & PARÇALAR')}</span>
              </span>
              <span className="text-[8px] text-[var(--muted)]">({activeWeldmentId ? members.length : parts.length})</span>
            </div>
            <div className="space-y-0.5" data-testid="weldment-members">
              {(activeWeldmentId ? members : parts).map((p) => {
                const isSel = activeKind === 'member' && selectedId === p.id;
                return (
                  <div
                    key={p.id}
                    data-testid={`tree-member-${p.id}`}
                    onClick={() => select(p.id)}
                    onDoubleClick={() => openPartStudioForPart(p.id)}
                    className={`group flex items-center justify-between px-1.5 py-1 rounded cursor-pointer border ${
                      isSel
                        ? 'bg-[var(--bg-3)] text-[var(--cyan)] border-[var(--cyan)]'
                        : 'border-transparent hover:bg-[var(--bg-2)] text-[var(--alu)]'
                    }`}
                  >
                    <div className="flex items-center gap-1.5 truncate">
                      <span className="w-2 h-2 rounded-full shrink-0" style={{ backgroundColor: p.color || '#00e5ff' }} />
                      <span className="font-bold truncate">{p.name}</span>
                    </div>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        openPartStudioForPart(p.id);
                      }}
                      className="p-1 text-[var(--muted)] hover:text-[var(--cyan)] rounded hover:bg-[var(--bg-3)] cursor-pointer"
                      title={t12(language, 'Edit member in Part Modeler', 'Bu parçayı Parça Modelleyicide düzenle')}
                    >
                      <Pencil size={9} />
                    </button>
                    {activeWeldmentId && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          removePartFromWeldment(p.id);
                        }}
                        className="p-1 text-[var(--muted)] hover:text-[var(--bad)] rounded hover:bg-[var(--bg-3)] cursor-pointer"
                        title={t12(language, 'Remove from weldment', 'Kaynaklı montajdan çıkar')}
                      >
                        <X size={9} />
                      </button>
                    )}
                  </div>
                );
              })}
              {activeWeldmentId && members.length === 0 && (
                <div className="py-1 text-[9px] text-[var(--muted)]">{t12(language, 'Add the parts to be welded below', 'Kaynatılacak parçaları aşağıdan ekleyin')}</div>
              )}
            </div>
          </div>

          {/* Parts outside the weldment: move them in */}
          {activeWeldmentId && others.length > 0 && (
            <div className="rounded-[var(--radius-s)] border border-dashed border-[var(--line)] bg-[var(--bg-0)] p-2">
              <div className="pb-1 mb-1 border-b border-[var(--line)] font-bold uppercase tracking-wider text-[var(--alu-dim)]">
                {t12(language, 'OTHER PARTS', 'DİĞER PARÇALAR')}
              </div>
              <div className="space-y-0.5" data-testid="weldment-others">
                {others.map((p) => (
                  <div key={p.id} className="flex items-center justify-between px-1.5 py-0.5 rounded hover:bg-[var(--bg-2)] text-[var(--alu-dim)]">
                    <span className="truncate">{p.name}</span>
                    <button
                      type="button"
                      data-testid={`weldment-add-${p.id}`}
                      onClick={() => addPartsToWeldment(activeWeldmentId, [p.id])}
                      className="px-1 rounded border border-[var(--line)] text-[var(--ok)] hover:border-[var(--ok)] cursor-pointer flex items-center"
                      title={t12(language, 'Add to weldment', 'Kaynaklı montaja ekle')}
                    >
                      <Plus size={9} />
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* The weldment's own mates */}
          {activeWeldmentId && <WeldmentMatesSection weldmentId={activeWeldmentId} language={language} />}

          {/* Weld Beads — editable feature list */}
          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2">
            <div className="flex items-center justify-between pb-1 mb-1 border-b border-[var(--line)] font-bold uppercase tracking-wider text-[var(--warn)]">
              <span className="flex items-center gap-1">
                <Flame size={10} />
                <span>{t12(language, 'WELD BEADS', 'KAYNAK DİKİŞLERİ')}</span>
              </span>
              <span className="text-[8px] text-[var(--muted)]">({visibleWelds.length})</span>
            </div>
            {visibleWelds.length === 0 ? (
              <div className="py-2 text-center text-[var(--muted)] text-[9px]">
                {t12(language, 'No weld beads placed', 'Henüz kaynak eklenmedi')}
              </div>
            ) : (
              <div className="space-y-0.5">
                {visibleWelds.map((w) => {
                  const isSel = activeKind === 'weld' && selectedWeldId === w.id;
                  const rep = calculateWeldProperties(w);
                  const nFeat = (w.cuts?.length || 0) + (w.holes?.length || 0);
                  return (
                    <div
                      key={w.id}
                      data-testid={`tree-weld-${w.id}`}
                      onClick={() => selectWeldBead(w.id)}
                      className={`group flex items-center justify-between px-1.5 py-1 rounded cursor-pointer border ${
                        isSel
                          ? 'bg-[var(--bg-3)] text-[var(--warn)] border-[var(--warn)]'
                          : 'border-transparent hover:bg-[var(--bg-2)] text-[var(--alu)]'
                      }`}
                    >
                      <div className="truncate flex-1 min-w-0">
                        <div className="font-bold truncate">{w.name}</div>
                        <div className="text-[8px] text-[var(--alu-dim)] truncate">
                          {w.type} · a{rep.throatThicknessMm} · L{w.lengthMm}
                          {w.side === 'both' ? ' · ⇋' : ''}
                          {nFeat ? ` · ${nFeat}✂` : ''}
                        </div>
                      </div>
                      <div className="flex items-center opacity-60 group-hover:opacity-100">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            duplicateWeldBead(w.id);
                          }}
                          className="p-1 text-[var(--muted)] hover:text-[var(--cyan)] rounded hover:bg-[var(--bg-3)] cursor-pointer"
                          title={t12(language, 'Duplicate weld', 'Kaynağı kopyala')}
                        >
                          <Copy size={9} />
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeWeldBead(w.id);
                          }}
                          className="p-1 text-[var(--muted)] hover:text-[var(--bad)] rounded hover:bg-[var(--bg-3)] cursor-pointer"
                          title={t12(language, 'Delete weld', 'Kaynağı sil')}
                        >
                          <Trash2 size={9} />
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>

          {/* Post-weld feature history (Part Studio features after the welds) and the cut list */}
          {activeWeldmentId && <WeldmentPostWeldSection weldmentId={activeWeldmentId} language={language} onEditFeature={openMachining} />}
          {activeWeldmentId && <WeldmentCutListSection weldmentId={activeWeldmentId} language={language} />}

          {/* Post-Weld Machining & Cuts */}
          <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-0)] p-2">
            <div className="flex items-center justify-between pb-1 mb-1 border-b border-[var(--line)] font-bold uppercase tracking-wider text-[var(--bad)]">
              <span className="flex items-center gap-1">
                <Scissors size={10} />
                <span>{t12(language, 'MACHINING & HOLES', 'TALAŞLI İŞLEME & DELİKLER')}</span>
              </span>
              <span className="text-[8px] text-[var(--muted)]">({cuts.length + holes.length})</span>
            </div>
            {cuts.length === 0 && holes.length === 0 ? (
              <div className="py-2 text-center text-[var(--muted)] text-[9px]">
                {t12(language, 'No post-weld machining features', 'İşlenmiş delik/kanal yok')}
              </div>
            ) : (
              <div className="space-y-0.5">
                {cuts.map((c) => (
                  <div key={c.id} className="flex items-center justify-between px-1.5 py-0.5 rounded hover:bg-[var(--bg-2)] text-[var(--alu)]">
                    <span className="truncate">Cut {c.type} ({c.depth}mm)</span>
                    <button type="button" onClick={() => removeCut(c.id)} className="p-0.5 text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer">
                      <Trash2 size={9} />
                    </button>
                  </div>
                ))}
                {holes.map((h) => (
                  <div key={h.id} className="flex items-center justify-between px-1.5 py-0.5 rounded hover:bg-[var(--bg-2)] text-[var(--alu)]">
                    <span className="truncate">Hole {h.size || 'ISO'} ({h.type})</span>
                    <button type="button" onClick={() => removeHole(h.id)} className="p-0.5 text-[var(--muted)] hover:text-[var(--bad)] cursor-pointer">
                      <Trash2 size={9} />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </Slot>

        {/* Center: Central 3D Viewport */}
        <main className="flex-1 relative min-w-0 min-h-0 h-full overflow-hidden bg-[var(--bg-0)]">
          <DesignViewport />

          {/* Viewport Overlay HUD for Weld Studio */}
          <div className="absolute top-3 left-3 z-30 pointer-events-none flex flex-col gap-1.5 font-mono text-[9px]">
            <div className="pointer-events-auto px-2 py-1 rounded bg-[var(--bg-0)]/90 border border-amber-500/40 text-amber-300 shadow-md">
              <span className="font-bold">🧑‍🏭 {t12(language, 'Weldment Assembly Mode', 'Kaynaklı Montaj Modu')}</span>
              <span className="ml-2 text-slate-400">· {weldBeads.length} {t12(language, 'Beads', 'Dikiş')}</span>
            </div>
          </div>

          {weldPick && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-[var(--radius-m)] bg-[var(--bg-1)] border border-[var(--warn)] shadow-lg text-[11px] font-bold text-[var(--ink)] flex items-center gap-2" data-testid="weld-pick-banner">
              <Flame size={12} className="text-[var(--warn)]" />
              <span>
                {weldPick.first
                  ? t12(language, '2/2 · Pick the face on the other member', '2/2 · Diğer parçadaki yüzeyi seçin')
                  : t12(language, '1/2 · Pick a face on the first member', '1/2 · İlk parçada bir yüzey seçin')}
              </span>
              <span className="text-[9px] text-[var(--alu-dim)] font-normal">{t12(language, 'Alt = far side · Esc = cancel', 'Alt = arka yüz · Esc = iptal')}</span>
              <button
                type="button"
                onClick={() => useDesignStore.getState().cancelWeldPick()}
                className="p-0.5 rounded hover:bg-[var(--bg-3)] text-[var(--alu)] cursor-pointer"
                title={t12(language, 'Cancel', 'İptal')}
              >
                <X size={11} />
              </button>
            </div>
          )}

          {toast && (
            <div className="absolute bottom-6 left-1/2 -translate-x-1/2 z-40 px-3 py-1.5 rounded-[var(--radius-m)] bg-[var(--bg-1)] border border-amber-500/50 shadow-2xl text-[11px] font-bold text-amber-200 animate-in fade-in">
              {toast}
            </div>
          )}
        </main>

        {/* Right: WELD EDITOR — same interaction model as the Part editor */}
        <Slot region="right" testId="weld-editor-panel" className="w-[290px] xl:w-[320px] border-l border-[var(--line)] bg-[var(--bg-1)] flex flex-col shrink-0 overflow-hidden font-mono text-[11px]" hostedClassName="flex h-full min-h-0 flex-col overflow-hidden font-mono text-[11px]">
          {hasChassis && (
            <div role="group" aria-label={t12(language, 'Panel', 'Panel')} className="grid grid-cols-2 gap-1 border-b border-[var(--line)] p-2 font-sans shrink-0">
              {([['chassis', t12(language, 'Edit Chassis', 'Şasiyi Düzenle')], ['report', t12(language, 'Weld Editor', 'Kaynak Editörü')]] as const).map(([k, label]) => (
                <button
                  key={k}
                  type="button"
                  aria-pressed={rightTab === k}
                  onClick={() => setRightTab(k)}
                  className={`h-8 rounded-[var(--radius-s)] border text-xs font-semibold cursor-pointer ${rightTab === k ? 'border-[var(--cyan)] bg-[var(--bg-2)] text-[var(--ink)]' : 'border-[var(--line)] text-[var(--alu)] hover:bg-[var(--bg-2)]'}`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
          {showEditor ? <div className="min-h-0 flex-1 overflow-y-auto p-2.5"><ChassisEditorPanel onNotification={ping} onAddNew={() => setIsChassisOpen(true)} /></div> : (<>
          <div className="flex h-9 items-center justify-between px-3 border-b border-[var(--line)] bg-[var(--bg-0)] shrink-0">
            <div className="flex items-center gap-1.5 text-[var(--ink)] font-bold text-xs">
              <Sliders size={13} className="text-[var(--cyan)]" />
              <span>{t12(language, 'WELD EDITOR', 'KAYNAK EDİTÖRÜ')}</span>
            </div>
            <span className="px-1.5 py-0.5 rounded bg-[var(--bg-2)] text-[9px] text-[var(--cyan)] uppercase font-bold" data-testid="weld-editor-kind">
              {activeKind === 'weld'
                ? t12(language, 'Weld', 'Kaynak')
                : activeKind === 'member'
                  ? activeMember?.kind
                  : t12(language, 'None', 'Seçim Yok')}
            </span>
          </div>

          {activeKind !== 'none' && (
            <div className="grid grid-cols-4 gap-1 p-1.5 bg-[var(--bg-0)] border-b border-[var(--line)] shrink-0">
              {(
                [
                  ['all', 'All', 'Tümü'],
                  ['dims', '📏 Dims', '📏 Ölçü'],
                  ['transform', '🧭 Move', '🧭 Konum'],
                  ['report', '📊 Report', '📊 Rapor'],
                ] as const
              ).map(([id, en, tr]) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setInspectorTab(id)}
                  className={`py-1 rounded text-[9.5px] font-bold cursor-pointer border ${
                    inspectorTab === id
                      ? 'bg-[var(--cyan)] border-[var(--cyan)] text-[var(--accent-ink)]'
                      : 'bg-[var(--bg-1)] border-[var(--line)] text-[var(--alu)] hover:text-[var(--ink)]'
                  }`}
                >
                  {t12(language, en, tr)}
                </button>
              ))}
            </div>
          )}

          <div className="flex-1 overflow-y-auto p-3 space-y-3 custom-scrollbar">
            {activeKind === 'weld' && activeBead ? (
              <WeldBeadInspector bead={activeBead} parts={parts} language={language} tab={inspectorTab} onPing={ping} />
            ) : activeKind === 'member' && activeMember ? (
              <MemberInspector
                part={activeMember}
                weldBeads={weldBeads}
                language={language}
                tab={inspectorTab}
                onPing={ping}
                onSelectWeld={selectWeldBead}
              />
            ) : (
              <InspectorEmptyHint language={language} />
            )}

            {/* Overall Weldment Summary */}
            <div className="rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-2)] p-2 space-y-1 text-[9.5px]">
              <div className="font-bold text-[var(--ink)] border-b border-[var(--line)] pb-0.5">
                {t12(language, 'TOTAL WELDMENT SUMMARY', 'TOPLAM KAYNAK METRAJ')}
              </div>
              <div className="flex items-center justify-between text-[var(--alu-dim)]">
                <span>{t12(language, 'Total beads:', 'Toplam dikiş adedi:')}</span>
                <span className="font-bold text-[var(--ink)]">{weldBeads.length}</span>
              </div>
              <div className="flex items-center justify-between text-[var(--alu-dim)]">
                <span>{t12(language, 'Total length:', 'Toplam metraj:')}</span>
                <span className="font-bold text-[var(--ink)]">{totalMetrics.length} mm</span>
              </div>
              <div className="flex items-center justify-between text-[var(--alu-dim)]">
                <span>{t12(language, 'Total filler mass:', 'Toplam ilave tel kütlesi:')}</span>
                <span className="font-bold text-[var(--warn)]">{totalMetrics.mass} kg</span>
              </div>
            </div>
          </div>
          </>)}
        </Slot>
      </div>
      )}

      {/* Property Manager Modal */}
      {isModalOpen && (
        <WeldmentModal isOpen={isModalOpen} onClose={() => setIsModalOpen(false)} />
      )}
      <ChassisTemplatesModal isOpen={isChassisOpen} onClose={() => setIsChassisOpen(false)} onNotification={ping} />
    </div>
  );
}

export default WeldStudio;
