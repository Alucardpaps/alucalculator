import { create } from 'zustand';
import { generateStructuredJSON, hasAnalysisInput, describeInput } from '@/lib/gemini';

// State models for Automated Design Code Verification
export interface CodeViolation {
    id: string;
    description: string;
    severity: 'critical' | 'warning' | 'info';
    standard: 'AISC' | 'Eurocode' | 'Other';
}

interface CivilState {
    violations: CodeViolation[];
    isCheckingCode: boolean;
    lastCheckedCode: 'AISC' | 'Eurocode' | null;
    /** AI check not available — must not be shown as "all requirements satisfied" */
    checkUnavailable: boolean;
}

interface CivilActions {
    runComplianceCheck: (modelData: any, standard: 'AISC' | 'Eurocode') => Promise<void>;
    clearViolations: () => void;
}

export const useCivilStore = create<CivilState & CivilActions>()(
    (set, get) => ({
        violations: [],
        isCheckingCode: false,
        lastCheckedCode: null,
        checkUnavailable: false,

        runComplianceCheck: async (modelData, standard) => {
            set({ isCheckingCode: true, lastCheckedCode: null, violations: [], checkUnavailable: false });
            if (!hasAnalysisInput(modelData)) {
                set({ isCheckingCode: false, checkUnavailable: true });
                return;
            }

            const prompt = `Act as a Senior Structural Engineer. Verify the provided 3D steel beam model against ${standard} design codes. List only violations the data supports.
Model: ${describeInput(modelData)}`;
            const schema = `{ "violations": [ { "id": "string", "description": "string", "severity": "critical" | "warning" | "info", "standard": "${standard}" } ] }`;

            const aiResult = await generateStructuredJSON<{ violations: CodeViolation[] }>(prompt, schema);
            if (aiResult && aiResult.violations) {
                set({ isCheckingCode: false, violations: aiResult.violations, lastCheckedCode: standard });
            } else {
                set({ isCheckingCode: false, checkUnavailable: true });
            }
        },
        clearViolations: () => set({ violations: [] })
    })
);
