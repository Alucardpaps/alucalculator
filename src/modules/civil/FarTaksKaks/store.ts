/**
 * src/modules/civil/FarTaksKaks/store.ts
 *
 * Zustand store for NEW-002 Emsal / TAKS / KAKS Senaryo Hesabı.
 */

import { create } from 'zustand';
import { FarTaksKaksEngine, FarTaksKaksInput, FarTaksKaksResult } from './engine';
import { EngineMetadata } from '@/engine/project/ProjectSchema';

interface FarTaksKaksState {
    input: FarTaksKaksInput;
    result: FarTaksKaksResult;
    metadata: EngineMetadata;
    error: string | null;
    setInput: (updates: Partial<FarTaksKaksInput>) => void;
    reset: () => void;
}

const defaultInput: FarTaksKaksInput = {
    countryProfile: 'TR_PAIY_2026_KONSOLIDE',
    effectiveDateRegime: 'POST_2026_07_01_33297',
    cadastralParcelAreaM2: 2400,
    publicDeductionAreaM2: 400,
    groundFootprintAreaM2: 680,
    footprintExemptOrAncillaryM2: 40,
    totalGrossConstructionAreaM2: 4350,
    fullExemptAreasM2: 550,
    capped30PercentCandidateAreasM2: 920,
    maxAllowedTaks: 0.35,
    maxAllowedKaks: 1.50,
    municipalityPlanNotesOverride: {
        enabled: false,
        municipalityName: 'Genel PAİY (Plan Notu Override Yok)',
        customExemptionCapRatio: 0.30,
        localKaksBonusRatio: 0
    }
};

const initialCalc = FarTaksKaksEngine.calculate(defaultInput);

export const useFarTaksKaksStore = create<FarTaksKaksState>((set, get) => ({
    input: defaultInput,
    result: initialCalc.result,
    metadata: initialCalc.metadata,
    error: null,

    setInput: (updates) => {
        const nextInput = { ...get().input, ...updates };
        try {
            const { result, metadata } = FarTaksKaksEngine.calculate(nextInput);
            set({ input: nextInput, result, metadata, error: null });
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : 'Invalid zoning input.';
            set({ input: nextInput, error: msg });
        }
    },

    reset: () => {
        const calc = FarTaksKaksEngine.calculate(defaultInput);
        set({
            input: defaultInput,
            result: calc.result,
            metadata: calc.metadata,
            error: null
        });
    }
}));
