'use client';

import React, { useState, useMemo, useEffect, useRef } from 'react';
import {
  Combine,
  ChevronDown,
  ChevronRight,
  ChevronLeft,
  Folder,
  FolderPlus,
  Pencil,
  Scissors,
  CircleDot,
  Box,
  Layers,
  Eye,
  EyeOff,
  Lock,
  Unlock,
  RotateCw,
  Trash2,
  Check,
  X,
  Search,
  Maximize2,
  Minimize2,
  FolderTree,
  CornerDownRight,
  MoreHorizontal,
  MoveRight,
  CornerUpLeft,
  ArrowUp,
  Link2,
  Disc,
  ArrowRightLeft,
  MoveHorizontal,
  Split,
  Plus,
  Flame,
  ExternalLink,
  Save,
} from 'lucide-react';
import { useDesignStore, type DesignPart, type SubAssembly } from './designStore';
import { saveAssemblyCommand, savePartCommand } from './fileio/studioFileCommands';
import { useI18nStore } from '@/store/i18nStore';
import { MateDriveControl } from './assembly/MateDriveControl';
import { t12, t12f } from '@/locales/t12';
import { WELDMENT_RIGID_NAME } from './weldments/weldmentAssembly';
import type { SurfaceCutItem, HoleItem } from './holeStandards';
import { MateConflictSummary } from './assembly/MateConflictPanel';

const PART_DRAG_MIME = 'application/x-alucad-part';
const ROOT_DROP_ID = '__root__';

interface AssemblyFeatureTreeProps {
  maximized?: boolean;
  onToggleMaximize?: () => void;
  onCollapse?: () => void;
  className?: string;
}

export function AssemblyFeatureTree({
  maximized = false,
  onToggleMaximize,
  onCollapse,
  className = '',
}: AssemblyFeatureTreeProps) {
  const { language } = useI18nStore();

  // Store state
  const parts = useDesignStore((s) => s.parts);
  // building imports (archImport.ts): "Tümünü birleştir" per level and for the whole building
  const isArchPart = (p: DesignPart) => !!p.params?.archImport;
  const archMergedOf = (saId: string | null) => parts.find((p) => p.params?.archMerged && (saId ? p.subAssemblyId === saId : !p.subAssemblyId));
  const archCount = (saId: string | null) => parts.filter((p) => isArchPart(p) && !p.params?.archMerged && p.visible !== false && (!saId || p.subAssemblyId === saId)).length;
  const toggleArchMerge = async (saId: string | null) => {
    const mod = await import('./archImport');
    const merged = archMergedOf(saId);
    if (merged) mod.splitArchMerged(merged.id);
    else await mod.mergeArchParts({ subAssemblyId: saId, tr: language === 'tr' });
  };
  const hasArch = parts.some(isArchPart);
  const selectedId = useDesignStore((s) => s.selectedId);
  const isolatedPartId = useDesignStore((s) => s.isolatedPartId);
  const subAssemblies = useDesignStore((s) => s.subAssemblies);
  const expandedPartIds = useDesignStore((s) => s.expandedPartIds);
  const selectedFeature = useDesignStore((s) => s.selectedFeature);
  const editingPartId = useDesignStore((s) => s.editingPartId);
  const editingSubAssemblyId = useDesignStore((s) => s.editingSubAssemblyId);

  // Store actions
  const select = useDesignStore((s) => s.select);
  const toggleVisible = useDesignStore((s) => s.toggleVisible);
  const toggleLocked = useDesignStore((s) => s.toggleLocked);
  const togglePartGrounded = useDesignStore((s) => s.togglePartGrounded);
  const setIsolatedPartId = useDesignStore((s) => s.setIsolatedPartId);
  const setEditingPartId = useDesignStore((s) => s.setEditingPartId);
  const setEditingSubAssemblyId = useDesignStore((s) => s.setEditingSubAssemblyId);
  const openSubAssembly = useDesignStore((s) => s.openSubAssembly);
  const demoteToSubAssembly = useDesignStore((s) => s.demoteToSubAssembly);
  const promotePart = useDesignStore((s) => s.promotePart);
  const showAllParts = useDesignStore((s) => s.showAllParts);
  const hideAllParts = useDesignStore((s) => s.hideAllParts);
  const clearScene = useDesignStore((s) => s.clearScene);

  const addSubAssembly = useDesignStore((s) => s.addSubAssembly);
  const pruneEmptySubAssemblies = useDesignStore((s) => s.pruneEmptySubAssemblies);
  const removeSubAssembly = useDesignStore((s) => s.removeSubAssembly);
  const renameSubAssembly = useDesignStore((s) => s.renameSubAssembly);
  const movePartToSubAssembly = useDesignStore((s) => s.movePartToSubAssembly);
  const toggleSubAssemblyVisible = useDesignStore((s) => s.toggleSubAssemblyVisible);
  const toggleSubAssemblyLocked = useDesignStore((s) => s.toggleSubAssemblyLocked);
  const toggleSubAssemblyExpanded = useDesignStore((s) => s.toggleSubAssemblyExpanded);

  const togglePartExpanded = useDesignStore((s) => s.togglePartExpanded);
  const expandAllParts = useDesignStore((s) => s.expandAllParts);
  const collapseAllParts = useDesignStore((s) => s.collapseAllParts);
  const startEditPartSketch = useDesignStore((s) => s.startEditPartSketch);
  const openPartStudioForPart = useDesignStore((s) => s.openPartStudioForPart);
  const setSelectedFeature = useDesignStore((s) => s.setSelectedFeature);
  const removeCut = useDesignStore((s) => s.removeCut);
  const removeHole = useDesignStore((s) => s.removeHole);

  // Mate store state & actions
  const mates = useDesignStore((s) => s.mates);
  const selectedMateId = useDesignStore((s) => s.selectedMateId);
  const setSelectedMateId = useDesignStore((s) => s.setSelectedMateId);
  const removeMate = useDesignStore((s) => s.removeMate);
  const toggleMateSuppressed = useDesignStore((s) => s.toggleMateSuppressed);
  const toggleMateFlip = useDesignStore((s) => s.toggleMateFlip);
  const lastMateResult = useDesignStore((s) => s.lastMateResult);
  const openMateModal = useDesignStore((s) => s.openMateModal);

  // Weldments store state & actions (Mode 2)
  const cadMode = useDesignStore((s) => s.cadMode);
  // a weldment's own mates (and its hidden rigid locks) belong to Weld Studio, not this tree
  const weldmentIds = new Set(subAssemblies.filter((sa) => sa.weldment).map((sa) => sa.id));
  const treeMates = mates.filter((m) => {
    if (m.name === WELDMENT_RIGID_NAME) return false;
    const a = parts.find((p) => p.id === m.partAId)?.subAssemblyId;
    const b = parts.find((p) => p.id === m.partBId)?.subAssemblyId;
    return !(a && a === b && weldmentIds.has(a));
  });

  // Active in-place editing part
  const editingPart = useMemo(() => {
    return editingPartId ? parts.find((p) => p.id === editingPartId) || null : null;
  }, [editingPartId, parts]);

  // Local UI state
  const [filterText, setFilterText] = useState('');
  const [matesExpanded, setMatesExpanded] = useState(true);
  const [isAddingSubAssy, setIsAddingSubAssy] = useState(false);
  const [newSubAssyName, setNewSubAssyName] = useState('');
  const [editingSubAssyId, setEditingSubAssyId] = useState<string | null>(null);
  const [editingSubAssyName, setEditingSubAssyName] = useState('');
  // Drag & drop / context-menu state for moving parts between the root and sub-assemblies
  const [draggingPartId, setDraggingPartId] = useState<string | null>(null);
  const [dropTargetId, setDropTargetId] = useState<string | null>(null);
  const [partMenu, setPartMenu] = useState<{ partId: string; x: number; y: number } | null>(null);
  const partMenuRef = useRef<HTMLDivElement>(null);
  const menuPart = partMenu ? parts.find((p) => p.id === partMenu.partId) || null : null;

  useEffect(() => {
    if (!partMenu) return;
    const close = (e: Event) => {
      if (e.type === 'keydown' && (e as KeyboardEvent).key !== 'Escape') return;
      if (e.type === 'pointerdown' && partMenuRef.current?.contains(e.target as Node)) return;
      setPartMenu(null);
    };
    window.addEventListener('pointerdown', close, true);
    window.addEventListener('keydown', close);
    return () => {
      window.removeEventListener('pointerdown', close, true);
      window.removeEventListener('keydown', close);
    };
  }, [partMenu]);

  const openPartMenu = (partId: string, x: number, y: number) => {
    // The menu is position:fixed so the tree's scroll box and folder borders cannot clip it;
    // clamp it inside the viewport instead.
    const maxX = window.innerWidth - 216;
    const maxY = window.innerHeight - (130 + subAssemblies.length * 26);
    setPartMenu({ partId, x: Math.max(4, Math.min(x, maxX)), y: Math.max(4, Math.min(y, maxY)) });
  };

  const handleDropPart = (e: React.DragEvent, targetId: string | null) => {
    const partId = e.dataTransfer.getData(PART_DRAG_MIME) || draggingPartId;
    setDraggingPartId(null);
    setDropTargetId(null);
    if (!partId) return;
    e.preventDefault();
    e.stopPropagation();
    movePartToSubAssembly(partId, targetId);
    const target = targetId ? subAssemblies.find((sa) => sa.id === targetId) : null;
    if (target && target.expanded === false) toggleSubAssemblyExpanded(target.id);
  };

  const dropZoneProps = (targetId: string | null) => {
    const key = targetId ?? ROOT_DROP_ID;
    return {
      onDragOver: (e: React.DragEvent) => {
        if (!draggingPartId && !e.dataTransfer.types.includes(PART_DRAG_MIME)) return;
        e.preventDefault();
        e.stopPropagation();
        e.dataTransfer.dropEffect = 'move';
        if (dropTargetId !== key) setDropTargetId(key);
      },
      onDragLeave: (e: React.DragEvent) => {
        if (e.currentTarget.contains(e.relatedTarget as Node | null)) return;
        if (dropTargetId === key) setDropTargetId(null);
      },
      onDrop: (e: React.DragEvent) => handleDropPart(e, targetId),
    };
  };

  const partDragProps = {
    onDragStartPart: (partId: string, e: React.DragEvent) => {
      e.dataTransfer.setData(PART_DRAG_MIME, partId);
      e.dataTransfer.setData('text/plain', partId);
      e.dataTransfer.effectAllowed = 'move';
      setDraggingPartId(partId);
      setPartMenu(null);
    },
    onDragEndPart: () => {
      setDraggingPartId(null);
      setDropTargetId(null);
    },
    onOpenMenu: openPartMenu,
  };

  // Filtered lists
  const filteredParts = useMemo(() => {
    if (!filterText.trim()) return parts;
    const lower = filterText.toLowerCase();
    return parts.filter(
      (p) =>
        p.name.toLowerCase().includes(lower) ||
        p.kind.toLowerCase().includes(lower) ||
        p.holes?.some((h) => h.size.toLowerCase().includes(lower)) ||
        p.cuts?.some((c) => c.type.toLowerCase().includes(lower))
    );
  }, [parts, filterText]);

  // Group parts by subAssemblyId
  const subAssyGroups = useMemo(() => {
    const map = new Map<string, DesignPart[]>();
    // initialize known sub-assemblies
    subAssemblies.forEach((sa) => map.set(sa.id, []));
    const rootParts: DesignPart[] = [];

    filteredParts.forEach((p) => {
      if (p.subAssemblyId && map.has(p.subAssemblyId)) {
        map.get(p.subAssemblyId)!.push(p);
      } else {
        rootParts.push(p);
      }
    });

    return { map, rootParts };
  }, [filteredParts, subAssemblies]);

  const handleCreateSubAssembly = () => {
    if (!newSubAssyName.trim()) {
      addSubAssembly(t12f(language, 'Sub-Assembly {n}', 'Alt Montaj {n}', { n: subAssemblies.length + 1 }));
    } else {
      addSubAssembly(newSubAssyName.trim());
    }
    setNewSubAssyName('');
    setIsAddingSubAssy(false);
  };

  const handleStartRename = (sa: SubAssembly) => {
    setEditingSubAssyId(sa.id);
    setEditingSubAssyName(sa.name);
  };

  const handleSaveRename = (id: string) => {
    if (editingSubAssyName.trim()) {
      renameSubAssembly(id, editingSubAssyName.trim());
    }
    setEditingSubAssyId(null);
  };

  return (
    <div className={`flex flex-col bg-[var(--bg-0)] font-mono select-none text-[10px] ${className}`}>
      {/* ─── TREE HEADER BAR ─── */}
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-[var(--line)] bg-[var(--bg-1)]">
        <div className="flex items-center gap-1.5 min-w-0">
          <FolderTree size={12} className="text-[var(--cyan)] shrink-0" />
          <span className="text-[8.5px] font-mono font-bold uppercase tracking-wider text-[var(--alu-dim)] truncate">
            // {t12(language, 'FEATURE & ASSEMBLY TREE', 'PARÇA & MONTAJ AĞACI')}
          </span>
          <span className="text-[7.5px] font-mono px-1 py-0.2 rounded bg-[var(--bg-2)] border border-[var(--line)] text-white font-bold shrink-0">
            {parts.length}
          </span>
          {subAssemblies.length > 0 && (
            <span className="text-[7.5px] font-mono px-1 py-0.2 rounded bg-emerald-500/10 border border-emerald-500/30 text-emerald-300 font-bold shrink-0">
              {subAssemblies.length} {t12(language, 'sub', 'alt')}
            </span>
          )}
        </div>

        <div className="flex items-center gap-1 shrink-0">
          {hasArch && (
            <button
              type="button"
              data-testid="arch-merge-all"
              onClick={() => void toggleArchMerge(null)}
              disabled={!archMergedOf(null) && archCount(null) < 2}
              className="px-1.5 py-1 rounded-[var(--radius-s)] border border-[var(--line)] text-[var(--alu)] hover:text-[var(--cyan)] hover:border-[var(--cyan)] disabled:opacity-40 transition flex items-center gap-1 text-[8px] font-bold"
              title={archMergedOf(null)
                ? t12(language, 'Split the merged building back into its members (walls, columns, slabs …)', 'Birleşik binayı yeniden elemanlarına ayır (duvar, kolon, döşeme …)')
                : t12(language, 'Merge all building members into one solid (undoable; members are kept hidden)', 'Tüm bina elemanlarını tek katıda birleştir (geri alınabilir; elemanlar gizli olarak kalır)')}
            >
              <Combine size={10} />
              {archMergedOf(null) ? t12(language, 'Split', 'Ayır') : t12(language, 'Merge all', 'Tümünü birleştir')}
            </button>
          )}
          {/* Add Sub-Assembly Button */}
          <button
            type="button"
            onClick={() => setIsAddingSubAssy(true)}
            className="p-1 rounded text-emerald-400 hover:text-emerald-300 hover:bg-emerald-500/20 border border-emerald-500/30 transition-all flex items-center gap-1 text-[8px] font-bold"
            title={t12(language, 'New Sub-Assembly', 'Yeni Alt Montaj Ekle')}
          >
            <FolderPlus size={10} />
            <span className="hidden sm:inline">{t12(language, '+ Sub', '+ Alt Montaj')}</span>
          </button>

          {/* Expand/Collapse All */}
          <button
            type="button"
            onClick={expandAllParts}
            className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded transition-colors"
            title={t12(language, 'Expand All', 'Tümünü Genişlet')}
          >
            <ChevronDown size={11} />
          </button>
          <button
            type="button"
            onClick={collapseAllParts}
            className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded transition-colors"
            title={t12(language, 'Collapse All', 'Tümünü Daralt')}
          >
            <ChevronRight size={11} />
          </button>

          {/* Maximize Toggle */}
          {onToggleMaximize && (
            <button
              type="button"
              onClick={onToggleMaximize}
              className="p-1 text-slate-400 hover:text-[var(--cyan)] hover:bg-white/10 rounded transition-colors"
              title={maximized ? t12(language, 'Minimize Tree', 'Ağacı Küçült') : t12(language, 'Maximize Tree', 'Ağacı Büyüt')}
            >
              {maximized ? <Minimize2 size={11} /> : <Maximize2 size={11} />}
            </button>
          )}

          {/* Collapse Tree Sidebar */}
          {onCollapse && (
            <button
              type="button"
              onClick={onCollapse}
              className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded transition-colors"
              title={t12(language, 'Collapse Tree (HotKey: [)', 'Ağacı Gizle (Kısayol: [)')}
            >
              <ChevronLeft size={11} />
            </button>
          )}
        </div>
      </div>

      {/* ─── AUTODESK INVENTOR IN-PLACE PART EDIT MODE BANNER ─── */}
      {editingPart && (
        <div className="px-2.5 py-1.5 bg-cyan-950/80 border-b border-cyan-400/50 flex items-center justify-between gap-1 shadow-inner animate-in fade-in">
          <div className="flex items-center gap-1.5 min-w-0">
            <span className="w-2 h-2 rounded-full bg-cyan-400 animate-pulse shrink-0" />
            <div className="min-w-0">
              <div className="text-[7.5px] uppercase tracking-wider text-cyan-400 font-bold">
                // {t12(language, 'IN-PLACE PART EDIT', 'PARÇA DÜZENLEME MODU')}
              </div>
              <div className="text-[9.5px] font-bold text-white truncate">
                {editingPart.name}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={() => setEditingPartId(null)}
            className="px-2 py-0.5 rounded bg-cyan-500 hover:bg-cyan-400 text-black font-bold text-[8px] flex items-center gap-1 shrink-0 transition shadow cursor-pointer active:scale-95"
            title={t12(language, 'Finish editing and return to assembly (Esc)', 'Düzenlemeyi bitir ve montaja dön (Esc)')}
          >
            <CornerUpLeft size={10} />
            <span>{t12(language, 'Return', 'Montaja Dön')}</span>
          </button>
        </div>
      )}

      {/* ─── QUICK CONTROLS & FILTER ─── */}
      <div className="px-2 py-1 border-b border-[var(--line)] bg-[var(--bg-0)] flex items-center justify-between gap-1.5">
        <div className="relative flex-1 min-w-0">
          <Search size={9} className="absolute left-1.5 top-1/2 -translate-y-1/2 text-slate-500" />
          <input
            type="text"
            placeholder={t12(language, 'Filter features & parts...', 'Unsurları ve parçaları filtrele...')}
            value={filterText}
            onChange={(e) => setFilterText(e.target.value)}
            className="w-full bg-[var(--bg-2)] border border-[var(--line)] rounded px-5 py-0.5 text-[8.5px] text-white placeholder-slate-500 outline-none focus:border-[var(--cyan)] transition-colors"
          />
          {filterText && (
            <button
              type="button"
              onClick={() => setFilterText('')}
              className="absolute right-1.5 top-1/2 -translate-y-1/2 text-slate-400 hover:text-white text-[8px]"
            >
              ✕
            </button>
          )}
        </div>

        <div className="flex items-center gap-1 text-[8px] font-bold text-slate-400 shrink-0">
          <button
            type="button"
            onClick={showAllParts}
            className="hover:text-[var(--cyan)] transition"
          >
            {t12(language, 'Show', 'Göster')}
          </button>
          <span>·</span>
          <button
            type="button"
            onClick={hideAllParts}
            className="hover:text-white transition"
          >
            {t12(language, 'Hide', 'Gizle')}
          </button>
          <span>·</span>
          <button
            type="button"
            onClick={() => pruneEmptySubAssemblies()}
            className="text-amber-400 hover:text-amber-300 transition"
            title={t12(language, 'Remove all empty sub-assembly folders', 'Tüm boş alt montaj klasörlerini temizle')}
          >
            {t12(language, 'Prune Folders', 'Boşları Temizle')}
          </button>
          <span>·</span>
          <button
            type="button"
            onClick={() => {
              if (confirm(t12(language, 'Clear entire scene?', 'Tüm sahne silinsin mi?'))) {
                clearScene();
              }
            }}
            className="text-rose-400 hover:text-rose-300 transition"
          >
            {t12(language, 'Clear', 'Temizle')}
          </button>
        </div>
      </div>

      {/* ─── INLINE NEW SUB-ASSEMBLY FORM ─── */}
      {isAddingSubAssy && (
        <div className="p-1.5 bg-emerald-950/40 border-b border-emerald-500/30 flex items-center gap-1">
          <FolderPlus size={11} className="text-emerald-400 shrink-0" />
          <input
            autoFocus
            type="text"
            placeholder={t12(language, 'Sub-assembly name (e.g. Engine, Wheel Assembly)', 'Alt montaj adı (örn. Motor, Teker Grubu)')}
            value={newSubAssyName}
            onChange={(e) => setNewSubAssyName(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') handleCreateSubAssembly();
              if (e.key === 'Escape') setIsAddingSubAssy(false);
            }}
            className="flex-1 bg-black/60 border border-emerald-500/40 rounded px-1.5 py-0.5 text-[9px] text-white outline-none"
          />
          <button
            type="button"
            onClick={handleCreateSubAssembly}
            className="p-1 rounded bg-emerald-500 text-black hover:bg-emerald-400 font-bold"
            title={t12(language, 'Save', 'Kaydet')}
          >
            <Check size={10} />
          </button>
          <button
            type="button"
            onClick={() => setIsAddingSubAssy(false)}
            className="p-1 rounded bg-white/10 text-slate-300 hover:bg-white/20"
            title={t12(language, 'Cancel', 'İptal')}
          >
            <X size={10} />
          </button>
        </div>
      )}

      {/* ─── TREE CONTENT ─── */}
      <div className="flex-1 overflow-y-auto p-1.5 custom-scrollbar space-y-1">
        {parts.length === 0 ? (
          <div className="py-8 text-center text-slate-600 space-y-1">
            <Box size={20} className="mx-auto text-slate-700 opacity-60" />
            <p className="text-[9px] font-mono">{t12(language, 'No parts in assembly', 'Montajda henüz parça yok')}</p>
          </div>
        ) : (
          <>
            {/* 1. SUB-ASSEMBLIES */}
            {subAssemblies.map((sa) => {
              const groupParts = subAssyGroups.map.get(sa.id) || [];
              const isExpanded = sa.expanded !== false;

              return (
                <div
                  key={sa.id}
                  data-subassembly-drop={sa.id}
                  {...dropZoneProps(sa.id)}
                  className={`rounded-[var(--radius-s)] border bg-emerald-950/15 overflow-hidden transition-all ${
                    dropTargetId === sa.id ? 'border-[var(--cyan)] ring-1 ring-[var(--cyan)]' : 'border-emerald-500/30'
                  }`}
                >
                  {/* Sub-Assembly Header Row */}
                  <div className="flex items-center justify-between gap-1 px-1.5 py-1 bg-emerald-950/30 border-b border-emerald-500/20">
                    <div className="flex items-center gap-1 min-w-0 flex-1">
                      <button
                        type="button"
                        onClick={() => toggleSubAssemblyExpanded(sa.id)}
                        className="p-0.5 text-emerald-400 hover:text-white rounded transition"
                      >
                        {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                      </button>

                      {sa.weldment ? (
                        <Flame
                          size={11}
                          className="text-[var(--warn)] shrink-0 cursor-pointer"
                          onDoubleClick={() => openSubAssembly(sa.id)}
                          aria-label={t12(language, 'Weldment', 'Kaynaklı montaj')}
                        />
                      ) : (
                        <Folder size={11} className="text-emerald-400 shrink-0 cursor-pointer" onDoubleClick={() => openSubAssembly(sa.id)} />
                      )}

                      {editingSubAssyId === sa.id ? (
                        <div className="flex items-center gap-1 flex-1">
                          <input
                            autoFocus
                            type="text"
                            value={editingSubAssyName}
                            onChange={(e) => setEditingSubAssyName(e.target.value)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') handleSaveRename(sa.id);
                              if (e.key === 'Escape') setEditingSubAssyId(null);
                            }}
                            className="bg-black/80 border border-emerald-400 rounded px-1 py-0.2 text-[9px] text-white w-28"
                          />
                          <button
                            type="button"
                            onClick={() => handleSaveRename(sa.id)}
                            className="text-emerald-300 hover:text-white"
                          >
                            <Check size={9} />
                          </button>
                        </div>
                      ) : (
                        <span
                          onDoubleClick={() => handleStartRename(sa)}
                          className="font-bold text-emerald-200 truncate cursor-pointer hover:underline text-[9.5px]"
                          title={t12(language, 'Double-click to rename', 'Yeniden adlandırmak için çift tıklayın')}
                        >
                          {sa.name}
                        </span>
                      )}

                      <span className="text-[7.5px] px-1 py-0.2 rounded bg-black/40 text-emerald-300 font-bold border border-emerald-500/30 shrink-0">
                        {groupParts.length}
                      </span>
                    </div>

                    {/* Sub-Assembly Actions */}
                    <div className="flex items-center gap-0.5 shrink-0">
                      {/* Open on its own (Part Studio-style); a weldment opens in Weld Studio */}
                      <button
                        type="button"
                        data-testid={`open-subassembly-${sa.id}`}
                        onClick={() => openSubAssembly(sa.id)}
                        className="p-1 rounded transition text-[var(--alu)] hover:text-[var(--cyan)] hover:bg-[var(--bg-3)] cursor-pointer"
                        title={sa.weldment ? t12(language, 'Open weldment in Weld Studio', "Kaynaklı montajı Weld Studio'da aç") : t12(language, 'Open sub-assembly on its own', 'Alt montajı kendi başına aç')}
                      >
                        <ExternalLink size={10} />
                      </button>
                      {(archCount(sa.id) > 1 || archMergedOf(sa.id)) && (
                        <button
                          type="button"
                          data-testid={`arch-merge-${sa.id}`}
                          onClick={() => void toggleArchMerge(sa.id)}
                          className={`p-1 rounded transition hover:bg-[var(--bg-3)] ${archMergedOf(sa.id) ? 'text-[var(--cyan)]' : 'text-[var(--alu)] hover:text-[var(--cyan)]'}`}
                          title={archMergedOf(sa.id)
                            ? t12(language, 'Split this level back into its members', 'Bu katı yeniden elemanlarına ayır')
                            : t12(language, 'Merge this level into one solid (undoable)', 'Bu katı tek katıda birleştir (geri alınabilir)')}
                        >
                          <Combine size={10} />
                        </button>
                      )}
                      {/* Focus / In-Place Sub-Assembly Edit (Autodesk Inventor) */}
                      <button
                        type="button"
                        onClick={() => setEditingSubAssemblyId(editingSubAssemblyId === sa.id ? null : sa.id)}
                        className={`p-1 rounded transition ${
                          editingSubAssemblyId === sa.id
                            ? 'text-emerald-300 bg-emerald-500/25 border border-emerald-400/40 font-bold'
                            : 'text-slate-400 hover:text-emerald-300 hover:bg-white/10'
                        }`}
                        title={
                          editingSubAssemblyId === sa.id
                            ? t12(language, 'Exit Sub-Assembly Focus', 'Alt Montaj Odaklamasından Çık')
                            : t12(language, 'Focus / Edit Sub-Assembly (ghost others)', 'Alt Montaja Odaklan (Diğerlerini Yarı Saydam Yap)')
                        }
                      >
                        <FolderTree size={10} />
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleSubAssemblyVisible(sa.id)}
                        className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded transition"
                        title={sa.visible ? t12(language, 'Hide Sub-Assembly', 'Alt Montajı Gizle') : t12(language, 'Show Sub-Assembly', 'Alt Montajı Göster')}
                      >
                        {sa.visible ? <Eye size={10} /> : <EyeOff size={10} className="text-slate-600" />}
                      </button>

                      <button
                        type="button"
                        onClick={() => toggleSubAssemblyLocked(sa.id)}
                        className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded transition"
                        title={sa.locked ? t12(language, 'Unlock Sub-Assembly', 'Alt Montaj Kilidini Aç') : t12(language, 'Lock Sub-Assembly', 'Alt Montajı Kilitle')}
                      >
                        {sa.locked ? <Lock size={10} className="text-amber-400" /> : <Unlock size={10} />}
                      </button>

                      <button
                        type="button"
                        onClick={() => void saveAssemblyCommand(sa.id)}
                        className="p-1 text-slate-400 hover:text-[var(--cyan)] hover:bg-white/10 rounded transition"
                        title={t12(language, 'Save sub-assembly to file (.aluasm)', 'Alt montajı dosyaya kaydet (.aluasm)')}
                        data-testid="save-subassembly"
                      >
                        <Save size={10} />
                      </button>

                      <button
                        type="button"
                        onClick={() => {
                          if (confirm(t12f(language, 'Dissolve "{name}"? (Child parts will move to Root)', '"{name}" alt montajı dağıtılsın mı? (Parçalar kök montaja taşınır)', { name: sa.name }))) {
                            removeSubAssembly(sa.id, true);
                          }
                        }}
                        className="p-1 text-slate-500 hover:text-rose-400 hover:bg-rose-500/10 rounded transition"
                        title={t12(language, 'Dissolve Sub-Assembly', 'Alt Montajı Dağıt (Parçaları Koru)')}
                      >
                        <Trash2 size={10} />
                      </button>
                    </div>
                  </div>

                  {/* Sub-Assembly Nested Parts */}
                  {isExpanded && (
                    <div className="p-1 space-y-1 border-l-2 border-emerald-500/40 ml-2.5 my-1">
                      {groupParts.length === 0 ? (
                        <div className="py-1 px-2 flex items-center justify-between text-[8px] text-slate-500 italic bg-black/30 rounded border border-white/5">
                          <span>
                            {draggingPartId
                              ? t12(language, 'Drop the part here', 'Parçayı buraya bırakın')
                              : t12(language, 'Empty sub-assembly — drag a part here', 'Boş alt montaj — parçayı buraya sürükleyin')}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeSubAssembly(sa.id, false)}
                            className="px-1.5 py-0.5 rounded bg-rose-500/20 text-rose-300 hover:bg-rose-500/40 text-[7.5px] font-bold not-italic cursor-pointer transition"
                            title={t12(language, 'Delete empty folder', 'Boş klasörü sil')}
                          >
                            {t12(language, 'Delete', 'Sil')}
                          </button>
                        </div>
                      ) : (
                        groupParts.map((part) => (
                          <PartFeatureNode
                            key={part.id}
                            part={part}
                            selectedId={selectedId}
                            isolatedPartId={isolatedPartId}
                            isEditing={editingPartId === part.id}
                            isExpanded={expandedPartIds.includes(part.id)}
                            subAssemblies={subAssemblies}
                            {...partDragProps}
                            onSelect={select}
                            onToggleExpanded={togglePartExpanded}
                            onToggleVisible={toggleVisible}
                            onToggleLocked={toggleLocked}
                            onToggleGrounded={togglePartGrounded}
                            onIsolate={setIsolatedPartId}
                            onEditInPlace={setEditingPartId}
                            onEditInPartStudio={openPartStudioForPart}
                            onPromote={promotePart}
                            onDemoteToNewSubAssy={(pId) => {
                              demoteToSubAssembly([pId], `${part.name} Sub-Assy`);
                            }}
                            onMoveToSubAssy={movePartToSubAssembly}
                            onEditSketch={startEditPartSketch}
                            onSelectFeature={setSelectedFeature}
                            onRemoveCut={removeCut}
                            onRemoveHole={removeHole}
                            selectedFeature={selectedFeature}
                            language={language}
                          />
                        ))
                      )}
                    </div>
                  )}
                </div>
              );
            })}

            {/* 2. ROOT PARTS SECTION */}
            {(subAssyGroups.rootParts.length > 0 || subAssemblies.length > 0) && (
              <div
                data-subassembly-drop="root"
                {...dropZoneProps(null)}
                className={`space-y-1 pt-1 rounded-[var(--radius-s)] transition-all ${
                  dropTargetId === ROOT_DROP_ID ? 'ring-1 ring-[var(--cyan)] bg-[var(--bg-2)]' : ''
                }`}
              >
                {subAssemblies.length > 0 && (
                  <div className="px-1.5 py-0.5 text-[8px] font-bold uppercase tracking-wider text-[var(--muted)] flex items-center gap-1 border-t border-[var(--line)] pt-1">
                    <Box size={9} className="text-[var(--cyan)]" />
                    <span>// {t12(language, 'ROOT ASSEMBLY PARTS', 'KÖK MONTAJ PARÇALARI')} ({subAssyGroups.rootParts.length})</span>
                  </div>
                )}
                {subAssemblies.length > 0 && subAssyGroups.rootParts.length === 0 && (
                  <div className="py-1.5 px-2 text-[8px] font-mono text-[var(--muted)] border border-dashed border-[var(--line)] rounded-[var(--radius-s)]">
                    {t12(language, 'Drag a part here to move it back to the root assembly', 'Parçayı kök montaja geri taşımak için buraya sürükleyin')}
                  </div>
                )}
                {subAssyGroups.rootParts.map((part) => (
                  <PartFeatureNode
                    key={part.id}
                    part={part}
                    selectedId={selectedId}
                    isolatedPartId={isolatedPartId}
                    isEditing={editingPartId === part.id}
                    isExpanded={expandedPartIds.includes(part.id)}
                    subAssemblies={subAssemblies}
                    {...partDragProps}
                    onSelect={select}
                    onToggleExpanded={togglePartExpanded}
                    onToggleVisible={toggleVisible}
                    onToggleLocked={toggleLocked}
                    onToggleGrounded={togglePartGrounded}
                    onIsolate={setIsolatedPartId}
                    onEditInPlace={setEditingPartId}
                    onEditInPartStudio={openPartStudioForPart}
                    onPromote={promotePart}
                    onDemoteToNewSubAssy={(pId) => {
                      demoteToSubAssembly([pId], `${part.name} Sub-Assy`);
                    }}
                    onMoveToSubAssy={movePartToSubAssembly}
                    onEditSketch={startEditPartSketch}
                    onSelectFeature={setSelectedFeature}
                    onRemoveCut={removeCut}
                    onRemoveHole={removeHole}
                    selectedFeature={selectedFeature}
                    language={language}
                  />
                ))}
              </div>
            )}

            {/* Weld beads are listed only in Weld Studio: a weldment shows here as its sub-assembly node. */}

            {/* ─── SOLIDWORKS ASSEMBLY MATES (MONTAJ İLİŞKİLERİ) FOLDER ─── */}
            <div className="mt-2 rounded-[var(--radius-s)] border border-cyan-500/30 bg-[var(--bg-1)] overflow-hidden shadow-xs">
              {/* Header */}
              <div
                onClick={() => setMatesExpanded(!matesExpanded)}
                className="flex items-center justify-between px-2 py-1.5 bg-cyan-950/40 hover:bg-cyan-950/60 border-b border-cyan-500/20 cursor-pointer transition"
              >
                <div className="flex items-center gap-1.5 min-w-0">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMatesExpanded(!matesExpanded);
                    }}
                    className="p-0.5 text-cyan-400 hover:text-white"
                  >
                    {matesExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
                  </button>
                  <Link2 size={12} className="text-[var(--cyan)] shrink-0" />
                  <span className="text-[8.5px] font-mono font-bold uppercase tracking-wider text-cyan-300 truncate">
                    // {t12(language, 'MATES (MONTAJ İLİŞKİLERİ)', 'MONTAJ İLİŞKİLERİ')}
                  </span>
                  <span className="text-[7.5px] font-mono px-1 py-0.2 rounded bg-cyan-500/20 border border-cyan-500/30 text-cyan-200 font-bold shrink-0">
                    {treeMates.length}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    openMateModal();
                  }}
                  className="px-1.5 py-0.5 rounded bg-[var(--cyan)] hover:bg-[var(--cyan)] text-black font-extrabold text-[8px] flex items-center gap-1 shadow-xs cursor-pointer active:scale-95"
                  title={t12(language, 'Add New Assembly Mate', 'Yeni Montaj İlişkisi Ekle')}
                >
                  <Plus size={9} />
                  <span>{t12(language, '+ Mate', '+ İlişki')}</span>
                </button>
              </div>

              {/* Mates Content */}
              {matesExpanded && (
                <div className="p-1 space-y-1">
                  <MateConflictSummary />
                  {treeMates.length === 0 ? (
                    <div className="px-2 py-2 text-[8px] text-[var(--alu-dim)] italic text-center">
                      {t12(
                        language,
                        'No mates defined yet. Click "+ Mate" to constrain parts.',
                        'Henüz montaj ilişkisi eklenmedi. "+ İlişki" ile parça bağlayın.'
                      )}
                    </div>
                  ) : (
                    treeMates.map((mate) => {
                      const isSelected = selectedMateId === mate.id;
                      const partA = parts.find((p) => p.id === mate.partAId);
                      const partB = parts.find((p) => p.id === mate.partBId);

                      const conflict = lastMateResult?.overconstrainedMates.includes(mate.id);
                      return (
                        <React.Fragment key={mate.id}>
                        <div
                          onClick={() => setSelectedMateId(isSelected ? null : mate.id)}
                          className={`p-1.5 rounded-[var(--radius-s)] border transition flex items-center justify-between gap-1.5 cursor-pointer ${
                            isSelected
                              ? 'border-[var(--cyan)] bg-[var(--cyan)]/20 shadow-xs'
                              : mate.suppressed
                              ? 'border-dashed border-slate-700 bg-[var(--bg-2)]/50 opacity-60'
                              : 'border-[var(--line)] bg-[var(--bg-2)] hover:border-[var(--line-strong)]'
                          }`}
                        >
                          <div className="flex items-center gap-1.5 min-w-0 flex-1">
                            <span
                              className="text-[var(--cyan)] shrink-0"
                              title={
                                mate.kind === 'concentric'
                                  ? 'Concentric (Eşmerkezli)'
                                  : mate.kind === 'coincident'
                                  ? 'Coincident (Çakışık)'
                                  : mate.kind === 'distance'
                                  ? 'Distance (Mesafe)'
                                  : mate.kind === 'parallel'
                                  ? 'Parallel (Paralel)'
                                  : mate.kind === 'perpendicular'
                                  ? 'Perpendicular (Dik)'
                                  : 'Mate'
                              }
                            >
                              {mate.kind === 'concentric' ? (
                                <Disc size={11} />
                              ) : mate.kind === 'coincident' ? (
                                <Layers size={11} />
                              ) : mate.kind === 'distance' ? (
                                <MoveHorizontal size={11} />
                              ) : mate.kind === 'parallel' ? (
                                <ArrowRightLeft size={11} />
                              ) : mate.kind === 'perpendicular' ? (
                                <Split size={11} />
                              ) : (
                                <Link2 size={11} />
                              )}
                            </span>
                            <div className="min-w-0 flex-1">
                              <div className="text-[8.5px] font-bold text-white truncate">
                                {mate.kind.toUpperCase()}
                                <span className="text-[var(--alu-dim)] font-normal ml-1">
                                  ({partA?.name || 'A'} ↔ {partB?.name || 'B'})
                                </span>
                              </div>
                              {mate.offset !== undefined && mate.offset !== 0 && (
                                <div className="text-[7.5px] text-[var(--cyan)] font-mono">
                                  offset: {mate.offset}mm {mate.flip ? '(flipped)' : ''}
                                </div>
                              )}
                              {conflict && (
                                <div className="text-[7.5px] text-[var(--warn)] font-mono">
                                  {t12(language, 'conflicts with other mates (over-constrained)', 'diğer ilişkilerle çelişiyor (aşırı kısıtlı)')}
                                </div>
                              )}
                            </div>
                          </div>

                          {/* Quick Mate Actions */}
                          <div className="flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                            {/* Suppress / Unsuppress */}
                            <button
                              type="button"
                              onClick={() => toggleMateSuppressed(mate.id)}
                              className={`p-0.5 rounded transition ${
                                mate.suppressed
                                  ? 'text-amber-400 hover:text-amber-300'
                                  : 'text-slate-400 hover:text-white'
                              }`}
                              title={mate.suppressed ? t12(language, 'Unsuppress Mate', 'Etkinleştir') : t12(language, 'Suppress Mate', 'Pasifleştir')}
                            >
                              {mate.suppressed ? <EyeOff size={10} /> : <Eye size={10} />}
                            </button>

                            {/* Flip */}
                            <button
                              type="button"
                              onClick={() => toggleMateFlip(mate.id)}
                              className={`p-0.5 rounded transition ${
                                mate.flip ? 'text-amber-400' : 'text-slate-400 hover:text-white'
                              }`}
                              title={t12(language, 'Flip Alignment Direction', 'Hizalama Yönünü Ters Çevir')}
                            >
                              <ArrowRightLeft size={10} />
                            </button>

                            {/* Delete */}
                            <button
                              type="button"
                              onClick={() => removeMate(mate.id)}
                              className="p-0.5 text-slate-400 hover:text-rose-400 transition"
                              title={t12(language, 'Delete Mate', 'İlişkiyi Sil')}
                            >
                              <Trash2 size={10} />
                            </button>
                          </div>
                        </div>
                        {isSelected && <MateDriveControl mate={mate} isTr={language === 'tr'} />}
                        </React.Fragment>
                      );
                    })
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </div>

      {/* ─── PART CONTEXT MENU (right-click / folder button): Move to sub-assembly ─── */}
      {partMenu && menuPart && (
        <div
          ref={partMenuRef}
          role="menu"
          data-testid="part-context-menu"
          style={{ left: partMenu.x, top: partMenu.y }}
          className="fixed z-[200] w-52 rounded-[var(--radius-s)] border border-[var(--line)] bg-[var(--bg-1)] p-1 shadow-xl font-mono text-[9px] text-[var(--ink)]"
          onContextMenu={(e) => e.preventDefault()}
        >
          <div className="px-1.5 py-1 truncate font-bold text-[var(--alu)] border-b border-[var(--line)]">{menuPart.name}</div>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setPartMenu(null);
              openPartStudioForPart(menuPart.id);
            }}
            className="w-full text-left px-1.5 py-1 rounded flex items-center gap-1.5 hover:bg-[var(--bg-2)]"
          >
            <Pencil size={10} className="text-[var(--cyan)]" />
            <span>{t12(language, 'Edit in Part Modeler', 'Parça Modelleyicide Düzenle')}</span>
          </button>
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              setPartMenu(null);
              void savePartCommand(menuPart.id);
            }}
            className="w-full text-left px-1.5 py-1 rounded flex items-center gap-1.5 hover:bg-[var(--bg-2)]"
          >
            <Save size={10} className="text-[var(--cyan)]" />
            <span>{t12(language, 'Save part… (.alupart)', 'Parçayı kaydet… (.alupart)')}</span>
          </button>
          <div className="px-1.5 pt-1.5 pb-0.5 text-[8px] font-bold uppercase tracking-wider text-[var(--muted)] border-t border-[var(--line)] mt-0.5">
            {t12(language, 'Move to', 'Taşı')}
          </div>
          <button
            type="button"
            role="menuitem"
            disabled={!menuPart.subAssemblyId}
            onClick={() => {
              movePartToSubAssembly(menuPart.id, null);
              setPartMenu(null);
            }}
            className="w-full text-left px-1.5 py-1 rounded flex items-center justify-between gap-1 hover:bg-[var(--bg-2)] disabled:opacity-60 disabled:cursor-default disabled:hover:bg-transparent"
          >
            <span className="flex items-center gap-1.5 truncate">
              <Box size={10} className="text-[var(--cyan)] shrink-0" />
              {t12(language, 'Root assembly', 'Kök montaj')}
            </span>
            {!menuPart.subAssemblyId && <Check size={10} className="text-[var(--ok)] shrink-0" />}
          </button>
          {subAssemblies.map((sa) => {
            const isCurrent = menuPart.subAssemblyId === sa.id;
            return (
              <button
                key={sa.id}
                type="button"
                role="menuitem"
                disabled={isCurrent}
                onClick={() => {
                  movePartToSubAssembly(menuPart.id, sa.id);
                  if (sa.expanded === false) toggleSubAssemblyExpanded(sa.id);
                  setPartMenu(null);
                }}
                className="w-full text-left px-1.5 py-1 rounded flex items-center justify-between gap-1 hover:bg-[var(--bg-2)] disabled:opacity-60 disabled:cursor-default disabled:hover:bg-transparent"
              >
                <span className="flex items-center gap-1.5 truncate">
                  <Folder size={10} className="text-[var(--ok)] shrink-0" />
                  <span className="truncate">{sa.name}</span>
                </span>
                {isCurrent && <Check size={10} className="text-[var(--ok)] shrink-0" />}
              </button>
            );
          })}
          <button
            type="button"
            role="menuitem"
            onClick={() => {
              demoteToSubAssembly([menuPart.id], `${menuPart.name} Sub-Assy`);
              setPartMenu(null);
            }}
            className="w-full text-left px-1.5 py-1 mt-0.5 rounded flex items-center gap-1.5 border-t border-[var(--line)] text-[var(--ok)] hover:bg-[var(--bg-2)]"
          >
            <FolderPlus size={10} className="shrink-0" />
            <span>{t12(language, 'New sub-assembly (Demote)', 'Yeni alt montaja taşı (Demote)')}</span>
          </button>
        </div>
      )}
    </div>
  );
}

// ─────────────────────────────────────────────────────────────────────────────
// PART & SOLIDWORKS-STYLE NESTED FEATURES NODE
// ─────────────────────────────────────────────────────────────────────────────

interface PartFeatureNodeProps {
  part: DesignPart;
  selectedId: string | null;
  isolatedPartId: string | null;
  isEditing: boolean;
  isExpanded: boolean;
  subAssemblies: SubAssembly[];
  onDragStartPart: (partId: string, e: React.DragEvent) => void;
  onDragEndPart: () => void;
  onOpenMenu: (partId: string, x: number, y: number) => void;
  onSelect: (id: string) => void;
  onToggleExpanded: (id: string) => void;
  onToggleVisible: (id: string) => void;
  onToggleLocked: (id: string) => void;
  onToggleGrounded: (id: string) => void;
  onIsolate: (id: string | null) => void;
  onEditInPlace: (id: string | null) => void;
  onEditInPartStudio: (partId: string, opts?: { featureId?: string; featureSubtype?: 'sketch' | 'feature' }) => void;
  onPromote: (id: string) => void;
  onDemoteToNewSubAssy: (partId: string) => void;
  onMoveToSubAssy: (partId: string, subAssyId: string | null) => void;
  onEditSketch: (partId: string) => void;
  onSelectFeature: (f: { type: 'sketch' | 'boss' | 'cut' | 'hole'; id?: string; partId?: string } | null) => void;
  onRemoveCut: (id: string) => void;
  onRemoveHole: (id: string) => void;
  selectedFeature: { type: 'sketch' | 'boss' | 'cut' | 'hole'; id?: string; partId?: string } | null;
  language: string;
}

function PartFeatureNode({
  part,
  selectedId,
  isolatedPartId,
  isEditing,
  isExpanded,
  subAssemblies,
  onDragStartPart,
  onDragEndPart,
  onOpenMenu,
  onSelect,
  onToggleExpanded,
  onToggleVisible,
  onToggleLocked,
  onToggleGrounded,
  onIsolate,
  onEditInPlace,
  onEditInPartStudio,
  onPromote,
  onDemoteToNewSubAssy,
  onMoveToSubAssy,
  onEditSketch,
  onSelectFeature,
  onRemoveCut,
  onRemoveHole,
  selectedFeature,
  language,
}: PartFeatureNodeProps) {
  const isSelected = selectedId === part.id;
  const isIsolated = isolatedPartId === part.id;

  const isParasolid = part.name.includes('(Parasolid)');
  const isStep = part.name.includes('(STEP)');
  const isStl = part.name.includes('(STL)');
  const cleanName = part.name.replace(/\s*\((Parasolid|STEP|STL|OBJ|GLTF)\)/i, '');
  const tag = isParasolid ? 'Parasolid' : isStep ? 'STEP' : isStl ? 'STL' : null;

  const hasCuts = part.cuts && part.cuts.length > 0;
  const hasHoles = part.holes && part.holes.length > 0;
  const hasFeatures = true; // Every solid has sketch/base + boss + optional cuts/holes

  return (
    <div
      onDoubleClick={(e) => {
        e.stopPropagation();
        onEditInPartStudio(part.id);
      }}
      onContextMenu={(e) => {
        e.preventDefault();
        e.stopPropagation();
        onOpenMenu(part.id, e.clientX, e.clientY);
      }}
      draggable
      data-part-row={part.id}
      onDragStart={(e) => {
        e.stopPropagation();
        onDragStartPart(part.id, e);
      }}
      onDragEnd={onDragEndPart}
      className={`rounded-[var(--radius-s)] border transition-all cursor-grab active:cursor-grabbing ${
        isEditing
          ? 'border-cyan-400 bg-cyan-950/60 ring-1 ring-cyan-400/50'
          : isIsolated
          ? 'border-amber-500/70 bg-amber-500/15 shadow-sm'
          : isSelected
          ? 'border-[var(--cyan)] bg-[var(--cyan)]/15 shadow-sm'
          : 'border-[var(--line)] bg-[var(--bg-2)] hover:border-[var(--line-strong)]'
      }`}
    >
      {/* Part Main Header Row */}
      <div className="flex items-center justify-between gap-1 px-1.5 py-1">
        <div className="flex items-center gap-1 min-w-0 flex-1">
          {/* Feature Tree Expand/Collapse Chevron */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleExpanded(part.id);
            }}
            className="p-0.5 text-slate-400 hover:text-white rounded transition"
            title={isExpanded ? t12(language, 'Collapse Features', 'Unsurları Gizle') : t12(language, 'Expand Features', 'Unsurları Göster')}
          >
            {isExpanded ? <ChevronDown size={11} /> : <ChevronRight size={11} />}
          </button>

          {/* Part Selection Button */}
          <button
            type="button"
            onClick={() => onSelect(part.id)}
            className="flex items-center gap-1.5 min-w-0 flex-1 text-left truncate cursor-pointer"
            title={t12(language, 'Click to select · Double-click to Edit in Place', 'Tıklayarak seçin · Çift tıklayarak Parça Modunda Düzenleyin')}
          >
            <span
              className="w-2 h-2 rounded-full shrink-0 border border-white/20"
              style={{ backgroundColor: part.color || '#00e5ff' }}
            />
            <span className="truncate font-bold text-slate-100 text-[10px]">{cleanName}</span>
            {isEditing && (
              <span className="text-[7px] font-mono font-black px-1 py-0.2 rounded bg-cyan-400 text-black shrink-0 uppercase tracking-wider animate-pulse">
                EDIT
              </span>
            )}
            {tag && (
              <span className="text-[7px] font-mono font-bold px-1 py-0.2 rounded bg-[var(--bg-0)] border border-[var(--line)] text-[var(--cyan)] shrink-0 uppercase">
                {tag}
              </span>
            )}
          </button>
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-0.5 shrink-0">
          {/* In-Place Part Edit Button (Opens Part Studio) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onEditInPartStudio(part.id);
            }}
            className="p-1 rounded transition text-[8.5px] font-bold flex items-center gap-0.5 text-cyan-400 hover:text-white hover:bg-cyan-500/20"
            title={t12(language, 'Edit in Part Modeler (Full parametric sketch & solid modeling)', 'Parça Modelleyicide Düzenle (Parametrik eskiz ve katı modelleme)')}
          >
            <Pencil size={10} />
          </button>

          {/* Grounded Pin Toggle (Autodesk Inventor 📌 Grounded) */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onToggleGrounded(part.id);
            }}
            className={`p-1 rounded transition text-[8.5px] ${
              part.grounded
                ? 'text-amber-300 bg-amber-400/25 border border-amber-400/50 shadow-sm'
                : 'text-slate-500 hover:text-amber-300 hover:bg-white/10'
            }`}
            title={
              part.grounded
                ? t12(language, 'Grounded Component (Pinned in place 📌) - Click to unpin', 'Sabit Bileşen (📌 yerine sabitlendi) - Tıklayarak serbest bırakın')
                : t12(language, 'Ground Component (Pin in place 📌)', 'Bileşeni Sabitle (📌 yerine sabitle)')
            }
          >
            📌
          </button>

          {/* Promote from Subassembly (Autodesk Inventor Promote) */}
          {part.subAssemblyId && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onPromote(part.id);
              }}
              className="p-1 text-slate-400 hover:text-emerald-300 hover:bg-white/10 rounded transition"
              title={t12(language, 'Promote to Root/Parent Assembly', 'Üst / Kök Montaja Çıkar')}
            >
              <ArrowUp size={10} />
            </button>
          )}

          {/* Move to Sub-Assembly: opens the same fixed menu as right-click */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              const r = e.currentTarget.getBoundingClientRect();
              onOpenMenu(part.id, r.right - 208, r.bottom + 4);
            }}
            className="p-1 rounded transition text-[8px] font-bold text-slate-400 hover:text-emerald-300 hover:bg-white/10"
            title={t12(language, 'Move to Sub-Assembly / Demote (or drag the row onto a folder)', 'Alt Montaja Taşı / Demote (veya satırı klasöre sürükleyin)')}
          >
            <Folder size={10} />
          </button>

          {/* Save part to file */}
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void savePartCommand(part.id);
            }}
            className="p-1 rounded transition text-slate-400 hover:text-[var(--cyan)] hover:bg-white/10"
            title={t12(language, 'Save part to file (.alupart)', 'Parçayı dosyaya kaydet (.alupart)')}
            data-testid="save-part"
          >
            <Save size={10} />
          </button>

          {/* Isolate */}
          <button
            type="button"
            onClick={() => onIsolate(isIsolated ? null : part.id)}
            className={`p-1 rounded transition ${
              isIsolated ? 'text-amber-300 font-bold bg-amber-400/20' : 'text-slate-400 hover:text-amber-300 hover:bg-white/10'
            }`}
            title={isIsolated ? t12(language, 'Unisolate', 'İzolasyonu Kaldır') : t12(language, 'Isolate Part', 'Parçayı İzole Et')}
          >
            <span className="text-[10px] leading-none">🎯</span>
          </button>

          {/* Visible */}
          <button
            type="button"
            onClick={() => onToggleVisible(part.id)}
            className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded transition"
            title={part.visible ? t12(language, 'Hide', 'Gizle') : t12(language, 'Show', 'Göster')}
          >
            {part.visible ? <Eye size={10} /> : <EyeOff size={10} className="text-slate-600" />}
          </button>

          {/* Lock */}
          <button
            type="button"
            onClick={() => onToggleLocked(part.id)}
            className="p-1 text-slate-400 hover:text-white hover:bg-white/10 rounded transition"
            title={part.locked ? t12(language, 'Unlock', 'Kilidi Aç') : t12(language, 'Lock', 'Kilitle')}
          >
            {part.locked ? <Lock size={10} className="text-amber-400" /> : <Unlock size={10} />}
          </button>
        </div>
      </div>

      {/* ─── SOLIDWORKS-STYLE EXPANDED FEATURES TREE ─── */}
      {isExpanded && (
        <div className="px-2 py-1.5 border-t border-white/5 bg-black/40 space-y-1.5 text-[8.5px] border-l-2 border-cyan-500/40 ml-2">
          {/* Dynamic Part Studio Features (Sketches, Extrusions, Revolves) */}
          {part.partDoc && Array.isArray(part.partDoc.features) && part.partDoc.features.length > 0 ? (
            part.partDoc.features.map((feat: any) => {
              const isSk = feat.type === 'sketch';
              const isEx = feat.type === 'extrude';
              const isRv = feat.type === 'revolve';
              return (
                <div
                  key={feat.id}
                  className="flex items-center justify-between p-1 rounded transition hover:bg-white/5 text-slate-300"
                >
                  <div
                    className="flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer"
                    onClick={() => {
                      onSelect(part.id);
                      onEditInPartStudio(part.id, { featureId: feat.id, featureSubtype: isSk ? 'sketch' : 'feature' });
                    }}
                  >
                    {isSk ? (
                      <Pencil size={10} className="text-cyan-400 shrink-0" />
                    ) : isRv ? (
                      <RotateCw size={10} className="text-amber-400 shrink-0" />
                    ) : (
                      <Box size={10} className="text-emerald-400 shrink-0" />
                    )}
                    <span className="font-bold truncate text-slate-100">{feat.name}</span>
                    <span className="text-[7.5px] text-slate-400">
                      {isSk ? `(${feat.planeLabel || 'Sketch'})` : isEx ? `${feat.distance}mm` : isRv ? `${feat.angle}°` : ''}
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onEditInPartStudio(part.id, { featureId: feat.id, featureSubtype: isSk ? 'sketch' : 'feature' })}
                    className="px-1.5 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/40 text-cyan-300 border border-cyan-500/40 text-[8px] font-bold transition flex items-center gap-1 shrink-0 cursor-pointer shadow-sm"
                    title={t12(language, 'Edit in Part Modeler', 'Parça Modelleyicide Düzenle')}
                  >
                    <Pencil size={8} />
                    <span>{t12(language, 'Edit', 'Düzenle')}</span>
                  </button>
                </div>
              );
            })
          ) : (
            <>
              {/* 1. 📐 BASE SKETCH FEATURE */}
              <div
                className={`flex items-center justify-between p-1 rounded transition ${
                  selectedFeature?.type === 'sketch' && selectedFeature.partId === part.id
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                    : 'hover:bg-white/5 text-slate-300'
                }`}
              >
                <div
                  className="flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer"
                  onClick={() => {
                    onSelect(part.id);
                    onEditInPartStudio(part.id, { featureSubtype: 'sketch' });
                  }}
                >
                  <Pencil size={10} className="text-cyan-400 shrink-0" />
                  <span className="font-bold truncate">
                    {t12(language, 'Sketch 1 (Profile)', 'Çizim 1 (Taban Profili)')}
                  </span>
                  <span className="text-[7.5px] text-slate-500">
                    {part.outer ? `(${part.outer.length} pts)` : `(${part.kind})`}
                  </span>
                </div>

                {/* Edit Sketch in Part Studio Button */}
                <button
                  type="button"
                  onClick={() => onEditInPartStudio(part.id, { featureSubtype: 'sketch' })}
                  className="px-1.5 py-0.5 rounded bg-cyan-500/20 hover:bg-cyan-500/40 text-cyan-300 border border-cyan-500/40 text-[8px] font-bold transition flex items-center gap-1 shrink-0 cursor-pointer shadow-sm"
                  title={t12(language, 'Edit 2D sketch profile in Part Modeler', '2D taban profilini Parça Modelleyicide düzenle')}
                >
                  <Pencil size={8} />
                  <span>{t12(language, 'Edit', 'Düzenle')}</span>
                </button>
              </div>

              {/* 2. 📦 SOLID BOSS/EXTRUDE FEATURE */}
              <div
                className={`flex items-center justify-between p-1 rounded transition cursor-pointer ${
                  selectedFeature?.type === 'boss' && selectedFeature.partId === part.id
                    ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                    : 'hover:bg-white/5 text-slate-300'
                }`}
                onClick={() => {
                  onSelect(part.id);
                  onEditInPartStudio(part.id, { featureSubtype: 'feature' });
                }}
              >
                <div className="flex items-center gap-1.5 flex-1 min-w-0">
                  <Box size={10} className="text-emerald-400 shrink-0" />
                  <span className="font-bold truncate">
                    {part.solidOp === 'revolve'
                      ? t12(language, 'Boss-Revolve', 'Katı-Döndürme')
                      : part.solidOp === 'loft'
                      ? t12(language, 'Boss-Loft', 'Katı-Loft')
                      : t12(language, 'Extrude', 'Katı Yap')}
                  </span>
                </div>
                <div className="flex items-center gap-1.5">
                  <span className="text-[8px] font-mono text-emerald-400 font-bold">
                    {part.params.extrudeDepth ? `${part.params.extrudeDepth}mm` : part.params.height ? `${part.params.height}mm` : '1:1'}
                  </span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onEditInPartStudio(part.id, { featureSubtype: 'feature' });
                    }}
                    className="px-1.5 py-0.5 rounded bg-emerald-500/20 hover:bg-emerald-500/40 text-emerald-300 border border-emerald-500/40 text-[8px] font-bold transition flex items-center gap-1 shrink-0 cursor-pointer shadow-sm"
                    title={t12(language, 'Edit Extrude in Part Modeler', 'Ekstrüzyonu Parça Modelleyicide düzenle')}
                  >
                    <Pencil size={8} />
                    <span>{t12(language, 'Edit', 'Düzenle')}</span>
                  </button>
                </div>
              </div>
            </>
          )}

          {/* 3. ✂️ SURFACE CUTS & POCKETS FEATURES */}
          {hasCuts && (
            <div className="space-y-0.5 pt-0.5 border-t border-white/5">
              <div className="text-[7.5px] font-bold text-rose-400 uppercase tracking-wider px-1">
                // {t12(language, 'CUTS / POCKETS', 'KESİMLER & HAVUZLAR')} ({part.cuts!.length})
              </div>
              {part.cuts!.map((cut) => {
                const isCutSel = selectedFeature?.type === 'cut' && selectedFeature.id === cut.id;
                return (
                  <div
                    key={cut.id}
                    className={`flex items-center justify-between p-1 rounded transition ${
                      isCutSel
                        ? 'bg-rose-500/25 text-rose-200 border border-rose-500/40'
                        : 'hover:bg-white/5 text-slate-300'
                    }`}
                  >
                    <div
                      className="flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer"
                      onClick={() => {
                        onSelect(part.id);
                        onSelectFeature({ type: 'cut', id: cut.id, partId: part.id });
                      }}
                    >
                      <Scissors size={9} className="text-rose-400 shrink-0" />
                      <span className="font-bold truncate">
                        {cut.type === 'rect' ? 'Havuz' : cut.type === 'circle' ? 'Dairesel' : 'Slot'}
                      </span>
                      <span className="text-[7.5px] text-slate-400">
                        ({cut.face} · d={cut.depth}mm)
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveCut(cut.id)}
                      className="text-slate-500 hover:text-rose-400 p-0.5 rounded transition"
                      title={t12(language, 'Delete Cut', 'Kesimi Sil')}
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {/* 4. 🔘 METRIC HOLES FEATURES */}
          {hasHoles && (
            <div className="space-y-0.5 pt-0.5 border-t border-white/5">
              <div className="text-[7.5px] font-bold text-amber-400 uppercase tracking-wider px-1">
                // {t12(language, 'HOLES & THREADS', 'DELİKLER & VİDALAR')} ({part.holes!.length})
              </div>
              {part.holes!.map((hole) => {
                const isHoleSel = selectedFeature?.type === 'hole' && selectedFeature.id === hole.id;
                return (
                  <div
                    key={hole.id}
                    className={`flex items-center justify-between p-1 rounded transition ${
                      isHoleSel
                        ? 'bg-amber-500/25 text-amber-200 border border-amber-500/40'
                        : 'hover:bg-white/5 text-slate-300'
                    }`}
                  >
                    <div
                      className="flex items-center gap-1.5 flex-1 min-w-0 cursor-pointer"
                      onClick={() => {
                        onSelect(part.id);
                        onSelectFeature({ type: 'hole', id: hole.id, partId: part.id });
                      }}
                    >
                      <CircleDot size={9} className="text-amber-400 shrink-0" />
                      <span className="font-bold truncate">
                        {hole.size} {hole.type === 'counterbore' ? 'İmbus' : hole.type === 'tap' ? 'Kılavuz' : 'Geçme'}
                      </span>
                      <span className="text-[7.5px] text-slate-400">
                        ({hole.face} · ({hole.x},{hole.y}))
                      </span>
                    </div>
                    <button
                      type="button"
                      onClick={() => onRemoveHole(hole.id)}
                      className="text-slate-500 hover:text-rose-400 p-0.5 rounded transition"
                      title={t12(language, 'Delete Hole', 'Deliği Sil')}
                    >
                      ✕
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
export default AssemblyFeatureTree;
