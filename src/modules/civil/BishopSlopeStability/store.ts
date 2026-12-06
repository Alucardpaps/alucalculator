/**
 * src/modules/civil/BishopSlopeStability/store.ts
 *
 * Zustand store for NEW-042 Bishop Slope Stability Solver.
 */

import { create } from 'zustand';
import {
    BishopSlopeStabilityEngine,
    BishopInput,
    BishopResult
} from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface BishopState {
    input: BishopInput;
    result: BishopResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<BishopInput>) => void;
    setSoil: (updates: Partial<BishopInput['soil']>) => void;
    setCircle: (updates: Partial<BishopInput['circle']>) => void;
    reset: () => void;
}

const defaultInput: BishopInput = {
    slope: {
        heightH_m: 10.0,
        slopeGradient: 0.50 // 1:2
    },
    soil: {
        gammaKNm3: 18.0,
        cohesionKPa: 15.0,
        frictionAngleDeg: 25.0,
        porePressureRatioRu: 0.0 // Senaryo A
    },
    circle: {
        centerX_m: 15.0,
        centerY_m: 20.0,
        radiusR_m: 18.5
    },
    seismic: {
        SDS: 0.40,
        ST: 1.00,
        adverseVerticalDirection: true
    },
    sliceCount: 10,
    performCriticalSearch: true
};

const initialCalc = BishopSlopeStabilityEngine.calculate(defaultInput);

export const useBishopStore = create<BishopState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = BishopSlopeStabilityEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Şev stabilitesi hesaplanırken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    setSoil: (updates) => {
        const nextSoil = { ...get().input.soil, ...updates };
        const nextInput = { ...get().input, soil: nextSoil };
        try {
            const { result, metadata } = BishopSlopeStabilityEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Zemin parametreleri güncellenirken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    setCircle: (updates) => {
        const nextCircle = { ...get().input.circle, ...updates };
        const nextInput = { ...get().input, circle: nextCircle };
        try {
            const { result, metadata } = BishopSlopeStabilityEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Kayma çemberi güncellenirken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = BishopSlopeStabilityEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
