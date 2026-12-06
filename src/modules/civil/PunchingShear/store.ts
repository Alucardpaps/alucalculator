/**
 * src/modules/civil/PunchingShear/store.ts
 *
 * Zustand store for NEW-026 Punching Shear Solver.
 */

import { create } from 'zustand';
import {
    PunchingShearEngine,
    PunchingShearInput,
    PunchingShearResult
} from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface PunchingShearState {
    input: PunchingShearInput;
    result: PunchingShearResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<PunchingShearInput>) => void;
    reset: () => void;
}

const defaultInput: PunchingShearInput = {
    standard: 'TR_TS_500_2000',
    elementType: 'FLAT_SLAB',
    columnLocation: 'INTERIOR',
    columnC1Mm: 400,
    columnC2Mm: 400,
    slabThicknessMm: 240,
    concreteCoverMm: 25,
    flexuralRebarDiameterMm: 16,
    designAxialLoadVdKN: 650,
    eccentricityBetaFactor: 1.15,
    fckMPa: 30, // C30/37
    fykShearMPa: 420,
    longitudinalRebarRatio: 0.008
};

const initialCalc = PunchingShearEngine.calculate(defaultInput);

export const usePunchingShearStore = create<PunchingShearState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = PunchingShearEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Zımbalama hesabı yapılırken hata oluştu.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = PunchingShearEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
