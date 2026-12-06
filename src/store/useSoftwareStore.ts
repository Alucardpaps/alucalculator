import { create } from 'zustand';
import { generateStructuredJSON, hasAnalysisInput, describeInput } from '@/lib/gemini';

// State models for Drawing QA & GD&T Agents
export interface GDTError {
    id: string;
    entityId: string;
    issue: string;
    suggestion: string;
}

interface SoftwareState {
    activeQAAgentId: string | null;
    gdtErrors: GDTError[];
    isReviewingDrawing: boolean;
    /** no AI provider, no drawing data, or the request failed — show "not available", never made-up findings */
    reviewUnavailable: boolean;
}

interface SoftwareActions {
    runGDTReview: (drawingData: any, referenceModel: any) => Promise<void>;
    startQAAgent: (agentId: string) => void;
}

export const useSoftwareStore = create<SoftwareState & SoftwareActions>()(
    (set, get) => ({
        activeQAAgentId: null,
        gdtErrors: [],
        isReviewingDrawing: false,
        reviewUnavailable: false,

        startQAAgent: (agentId) => set({ activeQAAgentId: agentId }),
        runGDTReview: async (drawingData, referenceModel) => {
            set({ isReviewingDrawing: true, reviewUnavailable: false, gdtErrors: [] });
            if (!hasAnalysisInput(drawingData)) {
                set({ isReviewingDrawing: false, reviewUnavailable: true });
                return;
            }

            const prompt = `Act as an expert GD&T (ASME Y14.5) inspector. Analyze the provided technical drawing against the 3D model. Identify GD&T discrepancies, only if the data supports them; return an empty list otherwise.
Drawing data: ${describeInput(drawingData)}
Reference model: ${describeInput(referenceModel)}`;
            const schema = `{ "errors": [ { "id": "gdt-xx", "entityId": "string", "issue": "string", "suggestion": "string" } ] }`;

            const aiResult = await generateStructuredJSON<{ errors: GDTError[] }>(prompt, schema);

            if (aiResult && aiResult.errors) {
                set({ isReviewingDrawing: false, gdtErrors: aiResult.errors });
            } else {
                set({ isReviewingDrawing: false, reviewUnavailable: true });
            }
        }
    })
);
