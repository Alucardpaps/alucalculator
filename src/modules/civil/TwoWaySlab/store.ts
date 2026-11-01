/**
 * src/modules/civil/TwoWaySlab/store.ts
 *
 * Zustand store for NEW-025 Two-Way RC Slab Design Solver.
 */

import { create } from 'zustand';
import {
    TwoWaySlabEngine,
    TwoWaySlabInput,
    TwoWaySlabResult
} from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface TwoWaySlabState {
    input: TwoWaySlabInput;
    result: TwoWaySlabResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<TwoWaySlabInput>) => void;
    reset: () => void;
}

const defaultInput: TwoWaySlabInput = {
    shortSpanClearM: 4.0,
    longSpanClearM: 5.0,
    edgeCondition: 'CASE_4_TWO_ADJACENT_DISCONT', // Köşe döşeme
    deadLoadExclSelfWeightKPa: 2.5,
    liveLoadKPa: 3.0,
    selectedThicknessMm: 150,
    fckMPa: 30, // C30/37
    fykMPa: 420, // B420C
    concreteCoverMm: 20,
    rebarDiameterMm: 10
};

const initialCalc = TwoWaySlabEngine.calculate(defaultInput);

export const useTwoWaySlabStore = create<TwoWaySlabState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = TwoWaySlabEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Döşeme tasarımı hesaplanırken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = TwoWaySlabEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
