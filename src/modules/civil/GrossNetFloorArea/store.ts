/**
 * src/modules/civil/GrossNetFloorArea/store.ts
 *
 * Zustand store for NEW-001 Gross / Net Floor Area & Efficiency Solver.
 */

import { create } from 'zustand';
import {
    GrossNetFloorAreaEngine,
    GrossNetFloorAreaInput,
    GrossNetFloorAreaResult
} from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface GrossNetFloorAreaState {
    input: GrossNetFloorAreaInput;
    result: GrossNetFloorAreaResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<GrossNetFloorAreaInput>) => void;
    reset: () => void;
}

const defaultInput: GrossNetFloorAreaInput = {
    countryProfile: 'DE_DIN_277_2021_08',
    grossFloorAreaM2: 1000,
    storeyCount: 5,
    structuralWallColumnAreaM2: 140,
    technicalAreaM2: 45,
    circulationAreaM2: 115,
    balconyTerraceAreaM2: 40,
    targetEfficiencyRatioMin: 0.68
};

const initialCalc = GrossNetFloorAreaEngine.calculate(defaultInput);

export const useGrossNetFloorAreaStore = create<GrossNetFloorAreaState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = GrossNetFloorAreaEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Invalid floor area input.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = GrossNetFloorAreaEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
