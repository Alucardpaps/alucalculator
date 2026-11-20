'use client';
/**
 * Part Studio state: the feature history (PartDoc), the active sketch session
 * (with its own undo stack), the feature-dialog draft and view requests.
 * Geometry is regenerated from the doc; nothing here touches three.js meshes.
 */
import { create } from 'zustand';
import * as THREE from 'three';
import {
  type PartDoc, type Feature, type SketchFeature, type ExtrudeFeature, type RevolveFeature,
  type HoleFeature, type ThreadFeature, type LinearPatternFeature, type CircularPatternFeature, type MirrorFeature,
  type ShellFeature, type LoftFeature, type CoilFeature, type SheetMetalFeature, type ImportedSolidFeature,
  type SweepFeature, type SurfaceFeature, type ThickenFeature,
  type FilletFeature, type DraftFeature, type RibFeature, type RefPlaneFeature, type RefAxisFeature, type RefPointFeature,
  type CombineFeature, type SplitFeature, type MoveBodyFeature, type ScaleBodyFeature,
  type PlaneFrame, newSketchFeature, featureId, nextName, dependents, ORIGIN_PLANES,
} from './features';
import { curveChain } from './advancedFeatures';
import type { RefEntity } from './refGeometry';

export type InspectMode = 'none' | 'measure' | 'mass';
export interface SectionState { on: boolean; plane: string; offset: number; flip: boolean }
import {
  type Sketch, cloneSketch, solveSketch,
  applyLinearPatternToSketch, applyCircularPatternToSketch, applyPointPatternToSketch,
} from './sketch';
import { detectProfiles } from './profiles';
import { stampDynamicBlockToSketch } from './dynamicBlockBridge';

export type Mode = 'model' | 'pickPlane' | 'sketch' | 'feature';
export type SketchTool = 'select' | 'point' | 'line' | 'rect' | 'circle' | 'arc' | 'dimension' | 'trim' | 'fillet' | 'chamfer';
export type ViewPreset = 'iso' | 'front' | 'top' | 'right' | 'normal' | 'fit';

export interface FeatureDraft {
  /** id of the feature being edited, or null for a new one */
  editingId: string | null;
  feature: Exclude<Feature, SketchFeature | ImportedSolidFeature>;
}

const STORAGE_KEY = 'alucad-part-studio-v1';

function loadDoc(): PartDoc {
  try {
    const raw = typeof window !== 'undefined' ? window.localStorage.getItem(STORAGE_KEY) : null;
    if (raw) {
      const d = JSON.parse(raw) as PartDoc;
      if (d && Array.isArray(d.features)) return d;
    }
  } catch { /* storage blocked */ }
  return { name: 'Part1', features: [] };
}

function saveDoc(doc: PartDoc) {
  try { window.localStorage.setItem(STORAGE_KEY, JSON.stringify(doc)); } catch { /* ignore */ }
}

interface PartState {
  doc: PartDoc;
  docPast: PartDoc[];
  docFuture: PartDoc[];
  mode: Mode;
  /** sketch session */
  sketchFeatureId: string | null;
  draft: Sketch | null;
  draftPast: Sketch[];
  draftFuture: Sketch[];
  tool: SketchTool;
  construction: boolean;
  centerline: boolean;
  /** add horizontal / vertical / coincident / midpoint relations while drawing */
  autoRelations: boolean;
  /** true once PlaneGCS solves the sketches (status, DOF, conflicts) */
  gcsReady: boolean;
  setCenterline: (c: boolean) => void;
  gridStep: number;
  filletRadius: number;
  chamferDistance: number;
  setFilletRadius: (r: number) => void;
  setChamferDistance: (d: number) => void;
  selection: string[]; // entity ids / point ids ("pt:<id>") / constraint ids ("cn:<id>")
  /** sketch to start when picking a plane (op that follows) */
  pickIntent: 'sketch';
  featureDraft: FeatureDraft | null;
  selectedFeatureId: string | null;
  viewRequest: { preset: ViewPreset; n: number };
  linkedPartId: string | null;
  baseGeometry: THREE.BufferGeometry | null;
  setBaseGeometry: (g: THREE.BufferGeometry | null) => void;
  /** sketch being created (added to the doc on finish) */
  pendingSketch: SketchFeature | null;

  // doc
  setDoc: (d: PartDoc, record?: boolean) => void;
  undoDoc: () => void;
  redoDoc: () => void;
  newPart: () => void;
  renameFeature: (id: string, name: string) => void;
  deleteFeature: (id: string) => void;
  toggleSuppress: (id: string) => void;
  toggleSketchVisible: (id: string) => void;
  selectFeature: (id: string | null) => void;
  setLinkedPartId: (id: string | null) => void;

  // sketch session
  beginPickPlane: () => void;
  /** `planeRef`: reference plane id the sketch follows */
  startSketch: (plane: PlaneFrame, label: string, planeRef?: string) => void;
  editSketch: (featureId: string) => void;
  finishSketch: () => { featureId: string; hasProfile: boolean; isNew: boolean } | null;
  cancelSketch: () => void;
  /** push a sketch change (undoable). `solve` re-runs constraints. */
  commitDraft: (s: Sketch, opts?: { solve?: boolean; locked?: Set<string> }) => void;
  /** live update while dragging (not recorded) */
  previewDraft: (s: Sketch) => void;
  beginDrag: () => void;
  undoSketch: () => void;
  redoSketch: () => void;
  setTool: (t: SketchTool) => void;
  setConstruction: (v: boolean) => void;
  setAutoRelations: (v: boolean) => void;
  setGridStep: (n: number) => void;
  setSelection: (ids: string[]) => void;

  // features
  openFeature: (type: 'extrude' | 'revolve' | 'hole' | 'thread' | 'linearPattern' | 'circularPattern' | 'mirror' | 'shell' | 'loft' | 'coil' | 'sheetMetal' | 'sweep' | 'surface' | 'thicken'
    | 'fillet' | 'chamfer' | 'draft' | 'rib' | 'refPlane' | 'refAxis' | 'refPoint'
    | 'combine' | 'split' | 'moveBody' | 'scaleBody', opts?: { sketchId?: string; operation?: ExtrudeFeature['operation'] }) => void;
  editFeature: (id: string) => void;
  patchFeatureDraft: (patch: Partial<ExtrudeFeature> | Partial<RevolveFeature> | Partial<HoleFeature> | Partial<ThreadFeature> | Partial<LinearPatternFeature> | Partial<CircularPatternFeature> | Partial<MirrorFeature> | Partial<ShellFeature> | Partial<LoftFeature> | Partial<CoilFeature> | Partial<SheetMetalFeature> | Partial<SweepFeature> | Partial<SurfaceFeature> | Partial<ThickenFeature>
    | Partial<FilletFeature> | Partial<DraftFeature> | Partial<RibFeature> | Partial<RefPlaneFeature> | Partial<RefAxisFeature> | Partial<RefPointFeature>
    | Partial<CombineFeature> | Partial<SplitFeature> | Partial<MoveBodyFeature> | Partial<ScaleBodyFeature>) => void;
  toggleDraftRegion: (key: string) => void;
  applyFeature: () => void;
  cancelFeature: () => void;

  // 2D sketch array / patterns
  applySketchLinearPattern: (countX: number, stepX: number, countY?: number, stepY?: number, angleDeg?: number) => void;
  applySketchCircularPattern: (centerX: number, centerY: number, count: number, totalAngleDeg?: number) => void;
  applySketchPointPattern: (basePoint: { x: number; y: number }, targetPoints: Array<{ x: number; y: number }>) => void;

  /** Stamps a 2D dynamic block onto the active sketch (or starts one if none is open) */
  stampDynamicBlock: (blockId: string, center?: { x: number; y: number }, params?: Record<string, any>) => void;

  requestView: (p: ViewPreset) => void;

  // inspection (not part of the history)
  inspect: InspectMode;
  setInspect: (m: InspectMode) => void;
  /** measure picks (up to two) with their face triangles for areas */
  measurePicks: { ent: RefEntity; glow: number[] }[];
  addMeasurePick: (p: { ent: RefEntity; glow: number[] }) => void;
  clearMeasure: () => void;
  materialId: string;
  setMaterialId: (id: string) => void;
  section: SectionState;
  /** a face template waiting for its face to be picked on the model */
  templateFace: { id: string; values: Record<string, number> } | null;
  setTemplateFace: (t: { id: string; values: Record<string, number> } | null) => void;
  setSection: (p: Partial<SectionState>) => void;
}

const isSketch = (f: Feature): f is SketchFeature => f.type === 'sketch';
let dragStart: Sketch | null = null;

export const usePartStore = create<PartState>((set, get) => ({
  doc: loadDoc(),
  docPast: [],
  docFuture: [],
  mode: 'model',
  sketchFeatureId: null,
  draft: null,
  draftPast: [],
  draftFuture: [],
  tool: 'line',
  construction: false,
  centerline: false,
  autoRelations: true,
  gcsReady: false,
  setCenterline: (centerline) => set({ centerline }),
  gridStep: 5,
  filletRadius: 10,
  chamferDistance: 10,
  setFilletRadius: (filletRadius) => set({ filletRadius: Math.max(0.1, filletRadius) }),
  setChamferDistance: (chamferDistance) => set({ chamferDistance: Math.max(0.1, chamferDistance) }),
  selection: [],
  pickIntent: 'sketch',
  featureDraft: null,
  selectedFeatureId: null,
  viewRequest: { preset: 'iso', n: 0 },
  linkedPartId: null,
  baseGeometry: null,
  setBaseGeometry: (baseGeometry) => set({ baseGeometry }),
  pendingSketch: null,

  setDoc: (doc, record = true) => {
    const prev = get().doc;
    set((s) => ({ doc, docPast: record ? [...s.docPast.slice(-49), prev] : s.docPast, docFuture: record ? [] : s.docFuture }));
    saveDoc(doc);
  },
  undoDoc: () => {
    const { docPast, doc, docFuture } = get();
    if (!docPast.length) return;
    const prev = docPast[docPast.length - 1];
    set({ doc: prev, docPast: docPast.slice(0, -1), docFuture: [doc, ...docFuture] });
    saveDoc(prev);
  },
  redoDoc: () => {
    const { docPast, doc, docFuture } = get();
    if (!docFuture.length) return;
    const nx = docFuture[0];
    set({ doc: nx, docPast: [...docPast, doc], docFuture: docFuture.slice(1) });
    saveDoc(nx);
  },
  newPart: () => {
    get().setDoc({ name: 'Part1', features: [] });
    set({ mode: 'model', draft: null, sketchFeatureId: null, featureDraft: null, selectedFeatureId: null, linkedPartId: null, baseGeometry: null });
  },
  renameFeature: (id, name) => {
    const doc = get().doc;
    get().setDoc({ ...doc, features: doc.features.map((f) => (f.id === id ? { ...f, name } : f)) });
  },
  deleteFeature: (id) => {
    const doc = get().doc;
    const kill = new Set([id, ...dependents(doc, id).map((f) => f.id)]);
    get().setDoc({ ...doc, features: doc.features.filter((f) => !kill.has(f.id)) });
    set({ selectedFeatureId: null });
  },
  toggleSuppress: (id) => {
    const doc = get().doc;
    get().setDoc({ ...doc, features: doc.features.map((f) => (f.id === id && f.type !== 'sketch' ? { ...f, suppressed: !f.suppressed } : f)) });
  },
  toggleSketchVisible: (id) => {
    const doc = get().doc;
    get().setDoc({ ...doc, features: doc.features.map((f) => (f.id === id && f.type === 'sketch' ? { ...f, visible: !f.visible } : f)) }, false);
  },
  selectFeature: (selectedFeatureId) => set({ selectedFeatureId }),
  setLinkedPartId: (linkedPartId) => set({ linkedPartId }),
  beginPickPlane: () => set({ mode: 'pickPlane', featureDraft: null }),
  startSketch: (plane, label, planeRef) => {
    const doc = get().doc;
    const f = { ...newSketchFeature(doc, plane, label, 'Sketch'), ...(planeRef ? { planeRef } : {}) };
    // sketch is added to the doc on finish; keep it as a pending feature
    set({
      mode: 'sketch', sketchFeatureId: f.id, draft: f.sketch, draftPast: [], draftFuture: [], selection: [], tool: 'line',
      pendingSketch: f,
    });
    get().requestView('normal');
  },
  editSketch: (id) => {
    const f = get().doc.features.find((x) => x.id === id);
    if (!f || !isSketch(f)) return;
    set({ mode: 'sketch', sketchFeatureId: id, draft: cloneSketch(f.sketch), draftPast: [], draftFuture: [], selection: [], tool: 'select', featureDraft: null, selectedFeatureId: id });
    get().requestView('normal');
  },
  finishSketch: () => {
    const { draft, sketchFeatureId, doc } = get();
    if (!draft || !sketchFeatureId) return null;
    const pending = get().pendingSketch;
    const exists = doc.features.some((f) => f.id === sketchFeatureId);
    let features: Feature[];
    if (exists) features = doc.features.map((f) => (f.id === sketchFeatureId && isSketch(f) ? { ...f, sketch: draft } : f));
    else if (pending && pending.id === sketchFeatureId) {
      if (!draft.entities.length) { get().cancelSketch(); return null; }
      features = [...doc.features, { ...pending, sketch: draft }];
    } else return null;
    get().setDoc({ ...doc, features });
    const hasProfile = detectProfiles(draft).auto.length > 0;
    set({ mode: 'model', draft: null, sketchFeatureId: null, selection: [], pendingSketch: null });
    get().requestView('iso');
    return { featureId: sketchFeatureId, hasProfile, isNew: !exists };
  },
  cancelSketch: () => {
    set({ mode: 'model', draft: null, sketchFeatureId: null, selection: [], pendingSketch: null });
    get().requestView('iso');
  },
  commitDraft: (s, opts) => {
    const before = dragStart ?? get().draft;
    dragStart = null;
    const solved = opts?.solve === false ? s : solveSketch(s, { locked: opts?.locked }).sketch;
    set((st) => ({ draft: solved, draftPast: before ? [...st.draftPast.slice(-99), before] : st.draftPast, draftFuture: [] }));
  },
  previewDraft: (s) => set({ draft: s }),
  beginDrag: () => { dragStart = get().draft; },
  undoSketch: () => {
    const { draftPast, draft, draftFuture } = get();
    if (!draftPast.length || !draft) return;
    set({ draft: draftPast[draftPast.length - 1], draftPast: draftPast.slice(0, -1), draftFuture: [draft, ...draftFuture], selection: [] });
  },
  redoSketch: () => {
    const { draftPast, draft, draftFuture } = get();
    if (!draftFuture.length || !draft) return;
    set({ draft: draftFuture[0], draftPast: [...draftPast, draft], draftFuture: draftFuture.slice(1), selection: [] });
  },
  setTool: (tool) => set({ tool }),
  setConstruction: (construction) => set({ construction }),
  setAutoRelations: (autoRelations) => set({ autoRelations }),
  setGridStep: (gridStep) => set({ gridStep }),
  setSelection: (selection) => set({ selection }),

  openFeature: (type, opts) => {
    const doc = get().doc;
    if (type === 'hole') {
      const feature: HoleFeature = {
        id: featureId('hl'),
        type: 'hole',
        name: nextName(doc, 'Delik'),
        holeType: 'counterbore',
        standardSize: 'M6',
        diameter: 6.6,
        depth: 20,
        isThroughAll: false,
        direction: 'reverse',
        cboreDiameter: 10.0,
        cboreDepth: 6.0,
        csinkDiameter: 12.4,
        csinkAngle: 90,
        threadPitch: 1.0,
        plane: ORIGIN_PLANES.XZ,
        planeLabel: 'Üst düzlem (XZ)',
        center: { x: 0, y: 0 },
      };
      if (typeof document !== 'undefined') (document.activeElement as HTMLElement | null)?.blur?.();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'thread') {
      const feature: ThreadFeature = {
        id: featureId('th'),
        type: 'thread',
        name: nextName(doc, 'Diş'),
        standard: 'ISO_METRIC',
        size: 'M6',
        nominalDiameter: 6.0,
        pitch: 1.0,
        length: 15,
        isInternal: true,
        direction: 'reverse',
        plane: ORIGIN_PLANES.XZ,
        planeLabel: 'Üst düzlem (XZ)',
        center: { x: 0, y: 0 },
      };
      if (typeof document !== 'undefined') (document.activeElement as HTMLElement | null)?.blur?.();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    const blur = () => { if (typeof document !== 'undefined') (document.activeElement as HTMLElement | null)?.blur?.(); };
    const allSketches = doc.features.filter(isSketch);
    const hasSolids = doc.features.some((f) => f.type !== 'sketch' && !f.suppressed);

    const open = (feature: FeatureDraft['feature']) => { blur(); set({ mode: 'feature', featureDraft: { editingId: null, feature } }); };
    const selId = get().selectedFeatureId;

    if (type === 'fillet' || type === 'chamfer') {
      const feature: FilletFeature = {
        id: featureId('fl'), type: 'fillet', name: nextName(doc, type === 'fillet' ? 'Fillet' : 'Chamfer'),
        kind: type, radius: type === 'fillet' ? 3 : 2, edges: [],
      };
      open(feature);
      return;
    }

    if (type === 'draft') {
      const feature: DraftFeature = { id: featureId('dr'), type: 'draft', name: nextName(doc, 'Draft'), angle: 3, neutralPlane: 'XZ', reverse: false, faces: [] };
      open(feature);
      return;
    }

    if (type === 'rib') {
      // newest sketch with an open curve chain
      const openSk = [...allSketches].reverse().filter((x) => { const c = curveChain(x.sketch); return c && !c.closed; });
      const sk = openSk.find((x) => x.id === selId) || openSk[0];
      const feature: RibFeature = { id: featureId('rb'), type: 'rib', name: nextName(doc, 'Rib'), sketchId: opts?.sketchId || sk?.id || '', thickness: 3, flip: false };
      open(feature);
      return;
    }

    if (type === 'refPlane') {
      const sel = doc.features.find((x) => x.id === selId && x.type === 'refPlane');
      const feature: RefPlaneFeature = { id: featureId('rp'), type: 'refPlane', name: nextName(doc, 'Plane'), base: sel?.id || 'XY', mode: 'refs', offset: 20, angle: 30, axis: 'x', refs: [], flip: false };
      open(feature);
      return;
    }

    if (type === 'refAxis') {
      const feature: RefAxisFeature = { id: featureId('ax'), type: 'refAxis', name: nextName(doc, 'Axis'), mode: 'refs', originAxis: 'Y', planeA: 'XY', planeB: 'YZ', p1: [0, 0, 0], p2: [0, 10, 0], refs: [] };
      open(feature);
      return;
    }

    if (type === 'combine') {
      const feature: CombineFeature = { id: featureId('cb'), type: 'combine', name: nextName(doc, 'Combine'), op: 'add', mainBodyId: 'body-1', toolBodyIds: [] };
      open(feature);
      return;
    }

    if (type === 'split') {
      const feature: SplitFeature = { id: featureId('spl'), type: 'split', name: nextName(doc, 'Split'), plane: 'XY', bodyIds: [], keep: 'both' };
      open(feature);
      return;
    }

    if (type === 'moveBody') {
      const feature: MoveBodyFeature = { id: featureId('mv'), type: 'moveBody', name: nextName(doc, 'Move'), bodyIds: [], copy: false, translate: [20, 0, 0], axis: 'Y', angle: 0 };
      open(feature);
      return;
    }

    if (type === 'scaleBody') {
      const feature: ScaleBodyFeature = { id: featureId('scl'), type: 'scaleBody', name: nextName(doc, 'Scale'), bodyIds: [], factor: 1.5, perAxis: null, about: 'centroid' };
      open(feature);
      return;
    }

    if (type === 'refPoint') {
      const feature: RefPointFeature = { id: featureId('pt'), type: 'refPoint', name: nextName(doc, 'Point'), p: [0, 0, 0], mode: 'refs', refs: [], along: 0.5, alongMm: false };
      open(feature);
      return;
    }

    if (type === 'shell') {
      const feature: ShellFeature = { id: featureId('sh'), type: 'shell', name: nextName(doc, 'Shell'), thickness: 2, openFaces: [], openPicks: [] };
      blur();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'loft') {
      // newest two profile sketches, in history order
      const withProfile = allSketches.filter((s) => detectProfiles(s.sketch).regions.length > 0);
      const feature: LoftFeature = { id: featureId('lf'), type: 'loft', name: nextName(doc, 'Loft'), sketchIds: withProfile.slice(-2).map((s) => s.id), operation: hasSolids ? 'join' : 'new' };
      blur();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'sweep') {
      // newest closed profile as section, newest other sketch as path
      const withProfile = allSketches.filter((s) => detectProfiles(s.sketch).regions.length > 0);
      const profile = withProfile[withProfile.length - 1];
      const path = [...allSketches].reverse().find((s) => s.id !== profile?.id);
      const feature: SweepFeature = {
        id: featureId('sw'), type: 'sweep', name: nextName(doc, 'Sweep'),
        profileSketchId: profile?.id ?? '', pathSketchId: path?.id ?? '', twist: 0, endScale: 1, operation: hasSolids ? 'join' : 'new',
      };
      blur();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'surface') {
      const sel = allSketches.find((s) => s.id === get().selectedFeatureId) || allSketches[allSketches.length - 1];
      const other = [...allSketches].reverse().find((s) => s.id !== sel?.id);
      const feature: SurfaceFeature = {
        id: featureId('sf'), type: 'surface', name: nextName(doc, 'Surface'), kind: 'extrude',
        sketchId: opts?.sketchId || sel?.id || '', distance: 30, direction: 'normal', axis: 'Y', angle: 360,
        sketchIds: allSketches.slice(-2).map((s) => s.id), pathSketchId: other?.id ?? '',
      };
      blur();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'thicken') {
      const surf = [...doc.features].reverse().find((f) => f.type === 'surface' && !f.suppressed);
      const feature: ThickenFeature = {
        id: featureId('tk'), type: 'thicken', name: nextName(doc, 'Thicken'), surfaceId: surf?.id ?? '',
        thickness: 2, side: 'out', operation: hasSolids ? 'join' : 'new',
      };
      blur();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'coil') {
      const feature: CoilFeature = {
        id: featureId('cl'), type: 'coil', name: nextName(doc, 'Helix'), mode: 'helix',
        radius: 15, pitch: 8, turns: 6, wireDiameter: 3, taperDeg: 0, leftHand: false,
        plane: ORIGIN_PLANES.XZ, planeLabel: 'XZ', center: { x: 0, y: 0 }, operation: hasSolids ? 'join' : 'new',
      };
      blur();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'sheetMetal') {
      const sid = opts?.sketchId || allSketches.find((s) => s.id === get().selectedFeatureId)?.id || allSketches[allSketches.length - 1]?.id;
      if (!sid) return;
      const feature: SheetMetalFeature = {
        id: featureId('sm'), type: 'sheetMetal', name: nextName(doc, 'Base-Flange'), sketchId: sid,
        thickness: 2, bendRadius: 2, depth: 100, direction: 'symmetric', side: 'left', kFactor: 0, flat: false,
        operation: hasSolids ? 'join' : 'new',
      };
      blur();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    const nonSketchFeatures = doc.features.filter((f) => f.type !== 'sketch' && !f.suppressed);
    const targetId = nonSketchFeatures[nonSketchFeatures.length - 1]?.id || '';

    if (type === 'linearPattern') {
      const feature: LinearPatternFeature = {
        id: featureId('lp'),
        type: 'linearPattern',
        name: nextName(doc, 'Doğrusal Çoğaltma'),
        targetFeatureId: targetId,
        dir1Axis: 'X',
        dir1Count: 3,
        dir1Spacing: 30,
        dir2Enabled: false,
        dir2Axis: 'Y',
        dir2Count: 2,
        dir2Spacing: 30,
      };
      if (typeof document !== 'undefined') (document.activeElement as HTMLElement | null)?.blur?.();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'circularPattern') {
      const feature: CircularPatternFeature = {
        id: featureId('cp'),
        type: 'circularPattern',
        name: nextName(doc, 'Dairesel Çoğaltma'),
        targetFeatureId: targetId,
        axis: 'Y',
        count: 4,
        totalAngle: 360,
      };
      if (typeof document !== 'undefined') (document.activeElement as HTMLElement | null)?.blur?.();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    if (type === 'mirror') {
      const feature: MirrorFeature = {
        id: featureId('mr'),
        type: 'mirror',
        name: nextName(doc, 'Aynalama'),
        targetFeatureId: targetId,
        plane: 'YZ',
      };
      if (typeof document !== 'undefined') (document.activeElement as HTMLElement | null)?.blur?.();
      set({ mode: 'feature', featureDraft: { editingId: null, feature } });
      return;
    }

    const sketches = doc.features.filter(isSketch);
    const sketchId = opts?.sketchId || get().selectedFeatureId && sketches.find((s) => s.id === get().selectedFeatureId)?.id || sketches[sketches.length - 1]?.id;
    if (!sketchId) return;
    const hasBodies = doc.features.some((f) => f.type !== 'sketch' && !f.suppressed);
    const operation = opts?.operation || (hasBodies ? 'join' : 'new');
    const targetSk = sketches.find((s) => s.id === sketchId);
    const defaultCenterline = targetSk?.sketch.entities.find((e) => e.type === 'line' && (e as any).centerline);
    const defaultAxis = defaultCenterline ? defaultCenterline.id : 'Y';
    const feature: ExtrudeFeature | RevolveFeature =
      type === 'extrude'
        ? { id: featureId('ex'), type: 'extrude', name: nextName(doc, operation === 'cut' ? 'Cut' : 'Extrude'), sketchId, regionKeys: [], distance: 10, direction: operation === 'cut' ? 'reverse' : 'normal', operation }
        : { id: featureId('rv'), type: 'revolve', name: nextName(doc, 'Revolve'), sketchId, regionKeys: [], axis: defaultAxis, angle: 360, operation };
    // hide other sketches' clutter: make the profile sketch visible
    if (typeof document !== 'undefined') (document.activeElement as HTMLElement | null)?.blur?.();
    set({ mode: 'feature', featureDraft: { editingId: null, feature } });
  },
  editFeature: (id) => {
    const f = get().doc.features.find((x) => x.id === id);
    if (!f || f.type === 'sketch') return;
    set({ mode: 'feature', featureDraft: { editingId: id, feature: JSON.parse(JSON.stringify(f)) }, selectedFeatureId: id });
  },
  patchFeatureDraft: (patch) => {
    const d = get().featureDraft;
    if (!d) return;
    const next = { ...d.feature, ...patch } as FeatureDraft["feature"];
    // Switching to / from Cut: point the tool into the material (SolidWorks default) and rename
    if ('operation' in patch && patch.operation && 'operation' in d.feature && patch.operation !== d.feature.operation && next.type === 'extrude' && !('direction' in patch)) {
      const toCut = patch.operation === 'cut', fromCut = d.feature.operation === 'cut';
      if (toCut && next.direction === 'normal') next.direction = 'reverse';
      if (fromCut && !toCut && next.direction === 'reverse') next.direction = 'normal';
      if (!d.editingId) {
        const base = toCut ? 'Cut' : 'Extrude';
        if (/^(Cut|Extrude)\d+$/.test(next.name)) next.name = nextName(get().doc, base);
      }
    }
    // Fillet <-> Chamfer keeps an automatic name in step with the kind
    if (next.type === 'fillet' && d.feature.type === 'fillet' && next.kind !== d.feature.kind && !d.editingId && /^(Fillet|Chamfer)\d+$/.test(next.name)) {
      next.name = nextName(get().doc, next.kind === 'fillet' ? 'Fillet' : 'Chamfer');
    }
    set({ featureDraft: { ...d, feature: next } });
  },
  toggleDraftRegion: (key) => {
    const d = get().featureDraft;
    if (!d || !('regionKeys' in d.feature)) return;
    const active = (d.feature.regionKeys || []).filter((k) => k !== '__none__');
    const keys = active.includes(key) ? active.filter((k) => k !== key) : [...active, key];
    get().patchFeatureDraft({ regionKeys: keys.length === 0 ? ['__none__'] : keys });
  },
  applyFeature: () => {
    const d = get().featureDraft;
    if (!d) return;
    const doc = get().doc;
    const sketchId = 'sketchId' in d.feature ? d.feature.sketchId : null;
    // like SolidWorks: a sketch consumed by a feature is hidden (eye icon brings it back)
    const features = (d.editingId ? doc.features.map((f) => (f.id === d.editingId ? d.feature : f)) : [...doc.features, d.feature])
      .map((f) => (sketchId && f.type === 'sketch' && f.id === sketchId ? { ...f, visible: false } : f));
    get().setDoc({ ...doc, features });
    set({ mode: 'model', featureDraft: null, selectedFeatureId: d.feature.id });
  },
  cancelFeature: () => set({ mode: 'model', featureDraft: null }),

  applySketchLinearPattern: (countX, stepX, countY = 1, stepY = 0, angleDeg = 0) => {
    const cur = get().draft;
    const sel = get().selection;
    if (!cur || sel.length === 0) return;
    const next = applyLinearPatternToSketch(cur, sel, countX, stepX, countY, stepY, angleDeg);
    get().commitDraft(next);
  },
  applySketchCircularPattern: (centerX, centerY, count, totalAngleDeg = 360) => {
    const cur = get().draft;
    const sel = get().selection;
    if (!cur || sel.length === 0) return;
    const next = applyCircularPatternToSketch(cur, sel, centerX, centerY, count, totalAngleDeg);
    get().commitDraft(next);
  },
  applySketchPointPattern: (basePoint, targetPoints) => {
    const cur = get().draft;
    const sel = get().selection;
    if (!cur || sel.length === 0) return;
    const next = applyPointPatternToSketch(cur, sel, basePoint, targetPoints);
    get().commitDraft(next);
  },

  stampDynamicBlock: (blockId, center = { x: 0, y: 0 }, params = {}) => {
    let curSketch = get().draft;
    if (get().mode !== 'sketch' || !curSketch) {
      // Start a new sketch on XY plane if not in sketch mode
      get().startSketch(ORIGIN_PLANES.XY, 'Front plane (XY)');
      curSketch = get().draft;
    }
    if (!curSketch) return;
    const next = stampDynamicBlockToSketch(curSketch, blockId, center, params);
    get().commitDraft(next);
  },

  requestView: (preset) => set((s) => ({ viewRequest: { preset, n: s.viewRequest.n + 1 } })),

  inspect: 'none',
  setInspect: (inspect) => set((s) => ({ inspect: s.inspect === inspect ? 'none' : inspect, measurePicks: [] })),
  measurePicks: [],
  // a third pick starts a new measurement
  addMeasurePick: (p) => set((s) => ({ measurePicks: s.measurePicks.length >= 2 ? [p] : [...s.measurePicks, p] })),
  clearMeasure: () => set({ measurePicks: [] }),
  materialId: 'steel-s235',
  setMaterialId: (materialId) => set({ materialId }),
  section: { on: false, plane: 'XY', offset: 0, flip: false },
  setSection: (p) => set((s) => ({ section: { ...s.section, ...p } })),
  templateFace: null,
  setTemplateFace: (templateFace) => set({ templateFace, inspect: 'none', measurePicks: [] }),
}));

export const activeSketchFeature = (st: PartState): SketchFeature | null => {
  if (!st.sketchFeatureId) return null;
  const f = st.doc.features.find((x) => x.id === st.sketchFeatureId);
  if (f && isSketch(f)) return f;
  const p = st.pendingSketch;
  return p && p.id === st.sketchFeatureId ? p : null;
};
