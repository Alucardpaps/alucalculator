/**
 * Structured-JSON helper for the legacy "AI analysis" stores.
 *
 * The site is a static export: there is no server route for AI. This runs entirely in the
 * browser through the user's own AI connection (src/lib/ai). It returns `null` when no provider
 * is connected, when the request fails, or when the reply is not valid JSON — callers must then
 * show a "not available" state and never substitute made-up numbers.
 *
 * Whatever this returns is an AI estimate, not a calculated engineering value.
 */
import { streamChat } from '@/lib/ai/providers';
import { getActiveConnection } from '@/lib/ai/aiSettingsStore';

/** True when `v` carries something to analyse (a non-empty object/array/string). */
export function hasAnalysisInput(v: unknown): boolean {
    if (v == null) return false;
    if (typeof v === 'string') return v.trim().length > 0;
    if (Array.isArray(v)) return v.length > 0;
    if (typeof v === 'object') return Object.keys(v as object).length > 0;
    return true;
}

/** Compact, size-capped JSON of the analysis input for inclusion in a prompt. */
export function describeInput(v: unknown, maxChars = 6000): string {
    try {
        const s = JSON.stringify(v);
        return s.length > maxChars ? s.slice(0, maxChars) + '…[truncated]' : s;
    } catch {
        return '[unserialisable input]';
    }
}

export const generateStructuredJSON = async <T>(
    prompt: string,
    schemaDescription: string = 'Return ONLY valid JSON. No markdown formatting.'
): Promise<T | null> => {
    const conn = getActiveConnection();
    if (!conn.ready) return null;
    try {
        const raw = await streamChat({
            ...conn,
            temperature: 0.2,
            maxTokens: 1500,
            messages: [
                { role: 'system', content: `Reply with ONLY one JSON object, no markdown. Schema: ${schemaDescription}` },
                { role: 'user', content: prompt },
            ],
        });
        const m = raw.match(/\{[\s\S]*\}/);
        return m ? (JSON.parse(m[0]) as T) : null;
    } catch (error) {
        console.warn('[AI] structured request failed:', error);
        return null;
    }
};
