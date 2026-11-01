/**
 * src/modules/civil/FoundationBearingCapacity/store.ts
 *
 * Zustand store for NEW-039 Shallow Foundation Bearing Capacity Solver.
 */

import { create } from 'zustand';
import {
    FoundationBearingCapacityEngine,
    FoundationBearingCapacityInput,
    FoundationBearingCapacityResult
} from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface FoundationBearingCapacityState {
    input: FoundationBearingCapacityInput;
    result: FoundationBearingCapacityResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<FoundationBearingCapacityInput>) => void;
    reset: () => void;
}

const defaultInput: FoundationBearingCapacityInput = {
    method: 'TR_TBDY_2018',
    loadingCase: 'STATIC_GRAVITY',
    widthM: 3.0,
    lengthM: 3.0,
    depthDfM: 1.5,
    gammaKNm3: 18.0,
    gammaSatKNm3: 20.0,
    cohesionKPa: 20.0,
    frictionAngleDeg: 30.0,
    waterTableDepthDwM: 5.0,
    verticalLoadKN: 2500,
    momentM_B: 120,
    momentM_L: 0,
    horizontalLoadKN: 80
};

const initialCalc = FoundationBearingCapacityEngine.calculate(defaultInput);

export const useFoundationBearingCapacityStore = create<FoundationBearingCapacityState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = FoundationBearingCapacityEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Temel taşıma gücü hesaplanırken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = FoundationBearingCapacityEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
