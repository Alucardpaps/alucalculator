/**
 * src/modules/civil/EarthPressure/store.ts
 *
 * Zustand store for NEW-037 Lateral Earth Pressure Solver.
 */

import { create } from 'zustand';
import {
    EarthPressureEngine,
    EarthPressureInput,
    EarthPressureResult
} from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface EarthPressureState {
    input: EarthPressureInput;
    result: EarthPressureResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<EarthPressureInput>) => void;
    reset: () => void;
}

const defaultInput: EarthPressureInput = {
    theory: 'RANKINE',
    wallHeightM: 5.0,
    gammaKNm3: 18.0,
    gammaSatKNm3: 20.0,
    cohesionKPa: 0.0,
    frictionAngleDeg: 30.0,
    wallFrictionDeg: 20.0,
    backfillSlopeDeg: 0.0,
    wallBackSlopeDeg: 0.0,
    surchargeKPa: 10.0,
    waterTableDepthM: 3.0,
    kh: 0.10,
    kv: 0.05
};

const initialCalc = EarthPressureEngine.calculate(defaultInput);

export const useEarthPressureStore = create<EarthPressureState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = EarthPressureEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Toprak basıncı hesaplanırken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = EarthPressureEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
