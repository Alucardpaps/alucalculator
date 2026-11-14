import { create } from 'zustand';
import { generateStructuredJSON } from '@/lib/gemini';

// State models for 3D-Driven Cost & Carbon Factory Engine
export interface ShouldCostModel {
    id: string;
    materialCost: number;
    manufacturingCost: number;
    overheadCost: number;
    totalCost: number;
    currency: string;
}

export interface CarbonFootprintModel {
    primaryCO2: number; // kg CO2
    energyCO2: number;  // kg CO2
    totalCO2: number;   // kg CO2
}

interface FinanceState {
    activeCostModel: ShouldCostModel | null;
    activeCarbonModel: CarbonFootprintModel | null;
    isSimulatingFactory: boolean;
    /** true when no real estimate could be obtained; the UI must then show "not available" */
    analysisUnavailable: boolean;
}

interface FinanceActions {
    analyze3DGeometry: (geometryNodeId: string, materialDensity: number) => Promise<void>;
}

export const useFinanceStore = create<FinanceState & FinanceActions>()(
    (set, get) => ({
        activeCostModel: null,
        activeCarbonModel: null,
        isSimulatingFactory: false,
        analysisUnavailable: false,

        analyze3DGeometry: async (geometryNodeId, materialDensity) => {
            set({ isSimulatingFactory: true, analysisUnavailable: false });

            const prompt = `Act as an aPriori Cost & Carbon Factory Engine. Analyze the 3D geometry node (${geometryNodeId}) with density ${materialDensity}. Calculate 'Should-Cost' and 'Carbon Footprint' dynamically.`;
            const schema = `{ "activeCostModel": { "id": "cost-123", "materialCost": number, "manufacturingCost": number, "overheadCost": number, "totalCost": number, "currency": "USD" }, "activeCarbonModel": { "primaryCO2": number, "energyCO2": number, "totalCO2": number } }`;

            const aiResult = await generateStructuredJSON<{ activeCostModel: ShouldCostModel, activeCarbonModel: CarbonFootprintModel }>(prompt, schema);

            if (aiResult && aiResult.activeCostModel && aiResult.activeCarbonModel) {
                set({
                    isSimulatingFactory: false,
                    activeCostModel: aiResult.activeCostModel,
                    activeCarbonModel: aiResult.activeCarbonModel
                });
            } else {
                // No fabricated fallback numbers: report that no estimate is available.
                set({ isSimulatingFactory: false, activeCostModel: null, activeCarbonModel: null, analysisUnavailable: true });
            }
        }
    })
);
