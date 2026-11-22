/**
 * VR-only UI state (hub / studio mode, palette path, summoned stations, scale mode, snap, tool,
 * measure points, drafting tool, AI panel). Not persisted and not part of any document: the 3D scene
 * lives in useDesignStore, the 2D drawing in useCadStore.
 */

import { create } from 'zustand';
import type { Vec3, XrScaleMode } from './xrMath';
import type { XrPanelLine } from './XrCanvasUi';

export type XrTool = 'grab' | 'measure' | 'angle';
/** Section plane: off, held in the main hand, or frozen where it was released. */
export type SectionMode = 'off' | 'hand' | 'fixed';
export type XrAiStatus = 'idle' | 'listening' | 'typing' | 'busy' | 'done' | 'error';
export type XrMode = 'hub' | 'studio';
export type DraftTool = 'line' | 'circle' | 'arc' | 'rect' | 'dim' | 'erase';

export interface XrRenderStats {
  calls: number;
  triangles: number;
  fps: number;
}

export interface SummonedStation {
  x: number;
  y: number;
  z: number;
  rotY: number;
  pinned: boolean;
}

interface XrUiState {
  mode: XrMode;
  scaleMode: XrScaleMode;
  /** Extra zoom of the tabletop view (two-hand pinch / both grips). View only, never part sizes. */
  tableZoom: number;
  /** Tabletop turn (rad) from the two-hand gesture; view only. */
  tableYaw: number;
  moveSnapMm: number;
  angleSnapDeg: number;
  tool: XrTool;
  measureA: Vec3 | null;
  measureB: Vec3 | null;
  /** Angle tool: up to three picked points (arm, vertex, arm), scene units. */
  anglePts: Vec3[];
  section: SectionMode;
  /** Exploded view factor 0…1 (view only, parts are not moved). */
  explode: number;
  /** Help / controls panel open. */
  helpOpen: boolean;
  /** What a grab moves: the whole assembly (sub-assembly / mate group, rigid) or one part (respects mates). */
  grabTarget: 'assembly' | 'part';
  /** Part selected in the VR Part Studio station (null = pick from the list). */
  partStudioPartId: string | null;
  /** Guided tour step (null = not running). */
  tourStep: number | null;
  /** Label of the palette sector under the pointer (hover hint). */
  paletteHint: string;
  /** Last calculator result shown on the wall screen. */
  lastCalc: { title: string; lines: { text: string; warn?: boolean }[]; standards?: string[] } | null;
  /** Navigation palette shown on the off hand (controllers: off-hand top button Y / B). */
  menuOpen: boolean;
  /** Action wheel shown on the main hand (controllers: main-hand A / X). */
  actionWheelOpen: boolean;
  /** Palette page stack: [] = root, ['modules'], ['tools'], ['tools', 'add'], … */
  palettePath: string[];
  /** Station the palette's tools act on. */
  activeStationId: string;
  summoned: Record<string, SummonedStation>;
  /** Drafting table */
  draftTool: DraftTool;
  draftScaleIdx: number;
  /** Selected calculator per calculator station. */
  calcSelection: Record<string, string | null>;
  /** A part / stroke is being held (two-hand zoom stays off meanwhile). */
  grabbing: boolean;
  aiStatus: XrAiStatus;
  aiText: string;
  aiLines: XrPanelLine[];
  stats: XrRenderStats;
  /** Short message shown above the palette (e.g. "part is grounded"). */
  notice: string;
  /** Floating AI panel + keyboard open. */
  aiOpen: boolean;
  /** Live pose readout while a part is held (throttled). */
  live: string;
  setMode: (m: XrMode) => void;
  setAiOpen: (o: boolean) => void;
  setLive: (l: string) => void;
  setScaleMode: (m: XrScaleMode) => void;
  toggleScaleMode: () => void;
  setTableZoom: (z: number) => void;
  setTableYaw: (y: number) => void;
  cycleMoveSnap: () => void;
  toggleAngleSnap: () => void;
  setTool: (t: XrTool) => void;
  addMeasurePoint: (p: Vec3) => void;
  clearMeasure: () => void;
  setSection: (m: SectionMode) => void;
  setExplode: (f: number) => void;
  setHelp: (open: boolean) => void;
  setGrabTarget: (t: 'assembly' | 'part') => void;
  setPartStudioPart: (id: string | null) => void;
  /** Always-available way out: back to the hub room, closing module views and floating panels. */
  backToRoom: () => void;
  setTourStep: (step: number | null) => void;
  setPaletteHint: (h: string) => void;
  setLastCalc: (c: XrUiState['lastCalc']) => void;
  setMenuOpen: (o: boolean) => void;
  setActionWheelOpen: (o: boolean) => void;
  pushPalette: (page: string) => void;
  popPalette: () => void;
  resetPalette: () => void;
  setActiveStation: (id: string) => void;
  summon: (id: string, pose: Omit<SummonedStation, 'pinned'>) => void;
  dismiss: (id: string) => void;
  togglePin: (id: string) => void;
  setDraftTool: (t: DraftTool) => void;
  setDraftScaleIdx: (i: number) => void;
  setCalcSelection: (stationId: string, key: string | null) => void;
  setGrabbing: (g: boolean) => void;
  setAi: (patch: Partial<Pick<XrUiState, 'aiStatus' | 'aiText' | 'aiLines'>>) => void;
  setStats: (s: XrRenderStats) => void;
  setNotice: (n: string) => void;
}

export const MOVE_SNAP_STEPS = [0, 1, 5, 10];
/** Drafting board scales (1:n): the 1.2 m board shows 1.2·n m of drawing. */
export const DRAFT_SCALES = [1, 2, 5, 10, 20, 50];

export const useXrUiStore = create<XrUiState>()((set) => ({
  mode: 'hub',
  // tabletop by default: the model is framed on the table; Walk 1:1 is a palette choice
  scaleMode: 'table',
  tableZoom: 1,
  tableYaw: 0,
  moveSnapMm: 5,
  angleSnapDeg: 15,
  tool: 'grab',
  measureA: null,
  measureB: null,
  anglePts: [],
  section: 'off',
  explode: 0,
  helpOpen: false,
  grabTarget: 'assembly',
  partStudioPartId: null,
  tourStep: null,
  paletteHint: '',
  lastCalc: null,
  menuOpen: true,
  actionWheelOpen: true,
  palettePath: [],
  activeStationId: 'studio',
  summoned: {},
  draftTool: 'line',
  draftScaleIdx: 0,
  calcSelection: {},
  grabbing: false,
  aiStatus: 'idle',
  aiText: '',
  aiLines: [],
  stats: { calls: 0, triangles: 0, fps: 0 },
  notice: '',
  aiOpen: false,
  live: '',
  setMode: (mode) => set({ mode, palettePath: [], ...(mode === 'studio' ? { activeStationId: 'studio' } : {}) }),
  setAiOpen: (aiOpen) => set({ aiOpen }),
  setLive: (live) => set({ live }),
  setScaleMode: (scaleMode) => set({ scaleMode }),
  toggleScaleMode: () => set((s) => ({ scaleMode: s.scaleMode === 'walk' ? 'table' : 'walk', tableZoom: 1, tableYaw: 0 })),
  setTableZoom: (tableZoom) => set({ tableZoom }),
  setTableYaw: (tableYaw) => set({ tableYaw }),
  cycleMoveSnap: () =>
    set((s) => ({ moveSnapMm: MOVE_SNAP_STEPS[(MOVE_SNAP_STEPS.indexOf(s.moveSnapMm) + 1) % MOVE_SNAP_STEPS.length] })),
  toggleAngleSnap: () => set((s) => ({ angleSnapDeg: s.angleSnapDeg > 0 ? 0 : 15 })),
  setTool: (tool) => set({ tool, measureA: null, measureB: null, anglePts: [] }),
  addMeasurePoint: (p) =>
    set((s) =>
      s.tool === 'angle'
        ? { anglePts: s.anglePts.length >= 3 ? [p] : [...s.anglePts, p] }
        : s.measureA === null || s.measureB !== null
          ? { measureA: p, measureB: null }
          : { measureB: p },
    ),
  clearMeasure: () => set({ measureA: null, measureB: null, anglePts: [] }),
  setSection: (section) => set({ section }),
  setHelp: (helpOpen) => set({ helpOpen }),
  setGrabTarget: (grabTarget) => set({ grabTarget }),
  setPartStudioPart: (partStudioPartId) => set({ partStudioPartId }),
  backToRoom: () =>
    set((s) => ({
      mode: 'hub',
      palettePath: [],
      activeStationId: 'studio',
      // pinned desks stay where the user put them; everything else goes back to the arc
      summoned: Object.fromEntries(Object.entries(s.summoned).filter(([, v]) => v.pinned)),
      calcSelection: {},
      aiOpen: false,
      helpOpen: false,
      tourStep: null,
      partStudioPartId: null,
      tool: 'grab',
      measureA: null,
      measureB: null,
      anglePts: [],
    })),
  setTourStep: (tourStep) => set({ tourStep }),
  setLastCalc: (lastCalc) => set({ lastCalc }),
  setPaletteHint: (paletteHint) => set((s) => (s.paletteHint === paletteHint ? s : { paletteHint })),
  setExplode: (explode) => set({ explode: Math.max(0, Math.min(1, explode)) }),
  setMenuOpen: (menuOpen) => set({ menuOpen }),
  setActionWheelOpen: (actionWheelOpen) => set({ actionWheelOpen }),
  pushPalette: (page) => set((s) => ({ palettePath: [...s.palettePath, page] })),
  popPalette: () => set((s) => ({ palettePath: s.palettePath.slice(0, -1) })),
  resetPalette: () => set({ palettePath: [] }),
  setActiveStation: (activeStationId) => set((s) => (s.activeStationId === activeStationId ? s : { activeStationId })),
  // summoning a station sends unpinned summoned ones back (only pinned ones stay around you)
  summon: (id, pose) =>
    set((s) => {
      const keep = Object.fromEntries(Object.entries(s.summoned).filter(([k, v]) => v.pinned && k !== id));
      return { summoned: { ...keep, [id]: { ...pose, pinned: s.summoned[id]?.pinned ?? false } }, activeStationId: id, palettePath: [] };
    }),
  dismiss: (id) =>
    set((s) => {
      const next = { ...s.summoned };
      delete next[id];
      return { summoned: next, ...(s.activeStationId === id ? { activeStationId: 'studio' } : {}) };
    }),
  togglePin: (id) =>
    set((s) => (s.summoned[id] ? { summoned: { ...s.summoned, [id]: { ...s.summoned[id], pinned: !s.summoned[id].pinned } } } : s)),
  setDraftTool: (draftTool) => set({ draftTool }),
  setDraftScaleIdx: (draftScaleIdx) => set({ draftScaleIdx: Math.max(0, Math.min(DRAFT_SCALES.length - 1, draftScaleIdx)) }),
  setCalcSelection: (stationId, key) => set((s) => ({ calcSelection: { ...s.calcSelection, [stationId]: key } })),
  setGrabbing: (grabbing) => set({ grabbing }),
  setAi: (patch) => set(patch),
  setStats: (stats) => set({ stats }),
  setNotice: (notice) => set({ notice }),
}));
