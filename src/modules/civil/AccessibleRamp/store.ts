/**
 * src/modules/civil/AccessibleRamp/store.ts
 *
 * Zustand store for NEW-011 Erişilebilir Rampa Eğimi.
 */

import { create } from 'zustand';
import {
    AccessibleRampEngine,
    AccessibleRampInput,
    AccessibleRampResult
} from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface AccessibleRampState {
    input: AccessibleRampInput;
    result: AccessibleRampResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<AccessibleRampInput>) => void;
    reset: () => void;
}

const defaultInput: AccessibleRampInput = {
    countryProfile: 'US_ADA_2010_405',
    totalVerticalRiseMm: 1200,
    designSlopePct: 8.0,
    crossSlopePct: 1.5,
    clearWidthMm: 1050,
    landingLengthMm: 1550,
    has180DegreeTurn: true,
    turningLandingWidthMm: 1600,
    handrailHeightMm: 900,
    edgeCurbHeightMm: 60
};

const initialCalc = AccessibleRampEngine.calculate(defaultInput);

export const useAccessibleRampStore = create<AccessibleRampState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = AccessibleRampEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Invalid ramp input.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = AccessibleRampEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
