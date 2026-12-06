/**
 * src/modules/civil/LoadCombinations/store.ts
 *
 * Zustand store for NEW-019 Load Combinations & Envelope Solver.
 */

import { create } from 'zustand';
import {
    LoadCombinationsEngine,
    LoadCombinationsInput,
    LoadCombinationsResult,
    InternalForceVector
} from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface LoadCombinationsState {
    input: LoadCombinationsInput;
    result: LoadCombinationsResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<LoadCombinationsInput>) => void;
    setVector: (loadCase: 'G' | 'Q' | 'Ex' | 'Ey' | 'Ez' | 'W' | 'S', updates: Partial<InternalForceVector>) => void;
    reset: () => void;
}

const defaultInput: LoadCombinationsInput = {
    standard: 'TR_TBDY_2018',
    G: { N: -500, Vy: 15, Vz: 30, T: 5, My: 25, Mz: 120 },
    Q: { N: -250, Vy: 10, Vz: 20, T: 2, My: 15, Mz: 80 },
    Ex: { N: 80, Vy: 120, Vz: 15, T: 10, My: 35, Mz: 240 },
    Ey: { N: 60, Vy: 20, Vz: 110, T: 8, My: 190, Mz: 45 },
    SDS: 0.40,
    liveLoadFactorN: 0.3
};

const initialCalc = LoadCombinationsEngine.calculate(defaultInput);

export const useLoadCombinationsStore = create<LoadCombinationsState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = LoadCombinationsEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Yük kombinasyonları hesaplanırken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    setVector: (loadCase, updates) => {
        const currentVec = get().input[loadCase] || { N: 0, Vy: 0, Vz: 0, T: 0, My: 0, Mz: 0 };
        const nextVec = { ...currentVec, ...updates };
        const nextInput = { ...get().input, [loadCase]: nextVec };
        try {
            const { result, metadata } = LoadCombinationsEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Yük vektörü güncellenirken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = LoadCombinationsEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
