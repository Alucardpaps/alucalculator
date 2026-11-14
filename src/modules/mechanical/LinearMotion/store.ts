/**
 * src/modules/mechanical/LinearMotion/store.ts
 *
 * Zustand store for the Linear motion module (inputs only — results are derived
 * from the pure engine so they can never drift from the inputs).
 */

import { create } from 'zustand';
import type { BallScrewInput, LinearGuideInput, PowerScrewInput } from './engine';

export type LinearMotionTab = 'power-screw' | 'ball-screw' | 'linear-guide';

/** Defaults = Shigley 10th ed. Example 8-1, so the first screen shows a checkable case. */
export const DEFAULT_POWER_SCREW: PowerScrewInput = {
    threadForm: 'square',
    majorDiameter_mm: 32,
    pitch_mm: 4,
    starts: 2,
    axialLoad_n: 6400,
    threadFriction: 0.08,
    collarFriction: 0.08,
    collarMeanDiameter_mm: 40,
};

export const DEFAULT_BALL_SCREW: BallScrewInput = {
    lead_mm: 10,
    rootDiameter_mm: 20,
    axialLoad_n: 5000,
    efficiency: 0.9,
    dynamicLoadRating_n: 25000,
    speed_rpm: 1000,
    unsupportedLength_mm: 1000,
    endFixity: 'fixed-supported',
};

export const DEFAULT_LINEAR_GUIDE: LinearGuideInput = {
    rollingElement: 'ball',
    ratingBasis_km: 50,
    dynamicLoadRating_n: 20000,
    equivalentLoad_n: 2000,
    loadFactor: 1.2,
    stroke_mm: 500,
    cyclesPerMinute: 10,
};

interface LinearMotionState {
    tab: LinearMotionTab;
    powerScrew: PowerScrewInput;
    ballScrew: BallScrewInput;
    linearGuide: LinearGuideInput;
    setTab: (tab: LinearMotionTab) => void;
    setPowerScrew: (updates: Partial<PowerScrewInput>) => void;
    setBallScrew: (updates: Partial<BallScrewInput>) => void;
    setLinearGuide: (updates: Partial<LinearGuideInput>) => void;
    reset: () => void;
}

export const useLinearMotionStore = create<LinearMotionState>((set) => ({
    tab: 'power-screw',
    powerScrew: DEFAULT_POWER_SCREW,
    ballScrew: DEFAULT_BALL_SCREW,
    linearGuide: DEFAULT_LINEAR_GUIDE,
    setTab: (tab) => set({ tab }),
    setPowerScrew: (updates) => set((s) => ({ powerScrew: { ...s.powerScrew, ...updates } })),
    setBallScrew: (updates) => set((s) => ({ ballScrew: { ...s.ballScrew, ...updates } })),
    setLinearGuide: (updates) => set((s) => ({ linearGuide: { ...s.linearGuide, ...updates } })),
    reset: () =>
        set({ powerScrew: DEFAULT_POWER_SCREW, ballScrew: DEFAULT_BALL_SCREW, linearGuide: DEFAULT_LINEAR_GUIDE }),
}));
