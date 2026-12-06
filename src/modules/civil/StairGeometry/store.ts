/**
 * src/modules/civil/StairGeometry/store.ts
 *
 * Zustand store for NEW-010 Merdiven Rıht-Basamak Geometrisi.
 */

import { create } from 'zustand';
import { StairGeometryEngine, StairGeometryInput, StairGeometryResult } from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface StairGeometryState {
    input: StairGeometryInput;
    result: StairGeometryResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<StairGeometryInput>) => void;
    reset: () => void;
}

const defaultInput: StairGeometryInput = {
    countryProfile: 'TR_PAIY_BYKHY',
    buildingUsage: 'RESIDENTIAL_COMMON',
    floorToFloorHeightMm: 3060,
    targetRiserHeightMm: 170,
    treadGoingMm: 290,
    clearWidthMm: 1250,
    headroomMm: 2200,
    landingLengthMm: 1300,
    flightCount: 2
};

const initialCalc = StairGeometryEngine.calculate(defaultInput);

export const useStairGeometryStore = create<StairGeometryState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = StairGeometryEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Invalid stair geometry input.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = StairGeometryEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
