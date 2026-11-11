'use client';

/**
 * UI state of the assembly tools (patterns, checks, explode steps, named views, measure,
 * motion study). Kept apart from `designStore` so the model state stays untouched; the viewport
 * reads only `explodeOffsets` (mm, per part) and `poseOverride` (non-destructive motion playback).
 */
import { create } from 'zustand';
import type { InterferencePair, ClearanceResult } from './interference';
import type { PatternDef } from './patterns';
import { explodeOffsetFor, type ExplodeStep } from './explode';
import type { MeasureEntity, MeasureResult } from './measure';
import type { MotionRun, MotionStudy } from './motion';

export type ToolsTab = 'pattern' | 'check' | 'explode' | 'display' | 'measure' | 'data' | 'motion';

export interface NamedView { id: string; name: string; position: [number, number, number]; target: [number, number, number]; hidden: string[] }
export interface PosePatch { position: { x: number; y: number; z: number }; rotation: { x: number; y: number; z: number } }

interface State {
  open: boolean;
  tab: ToolsTab;
  patterns: PatternDef[];
  interference: InterferencePair[] | null;
  clearance: ClearanceResult | null;
  /** parts to draw a red highlight for (interference / clearance) */
  highlightIds: string[];
  explodeSteps: ExplodeStep[];
  explodeT: number;
  explodeSequential: boolean;
  explodeOffsets: Record<string, [number, number, number]>;
  namedViews: NamedView[];
  measureActive: boolean;
  measureType: MeasureEntity['kind'];
  measurePicks: MeasureEntity[];
  measureResult: MeasureResult | null;
  bomOverrides: Record<string, string>;
  motion: MotionStudy;
  motionRun: MotionRun | null;
  motionTime: number;
  motionPlaying: boolean;
  poseOverride: Record<string, PosePatch> | null;
  set: (patch: Partial<State>) => void;
  setExplodeT: (t: number) => void;
  setExplodeSteps: (steps: ExplodeStep[]) => void;
}

const offsets = (steps: ExplodeStep[], t: number, seq: boolean) => {
  const out: Record<string, [number, number, number]> = {};
  if (t <= 0 || !steps.length) return out;
  for (const s of steps) for (const id of s.partIds) if (!out[id]) out[id] = explodeOffsetFor(id, steps, t, seq);
  return out;
};

export const useAssemblyToolsStore = create<State>((set, get) => ({
  open: false,
  tab: 'pattern',
  patterns: [],
  interference: null,
  clearance: null,
  highlightIds: [],
  explodeSteps: [],
  explodeT: 0,
  explodeSequential: false,
  explodeOffsets: {},
  namedViews: [],
  measureActive: false,
  measureType: 'point',
  measurePicks: [],
  measureResult: null,
  bomOverrides: {},
  motion: { id: 'motion-1', name: 'Motion 1', duration: 4, keys: [], loop: false, collisionStop: false, fps: 20 },
  motionRun: null,
  motionTime: 0,
  motionPlaying: false,
  poseOverride: null,
  set: (patch) => set(patch),
  setExplodeT: (t) => {
    const { explodeSteps, explodeSequential } = get();
    set({ explodeT: t, explodeOffsets: offsets(explodeSteps, t, explodeSequential) });
  },
  setExplodeSteps: (steps) => {
    const { explodeT, explodeSequential } = get();
    set({ explodeSteps: steps, explodeOffsets: offsets(steps, explodeT, explodeSequential) });
  },
}));
