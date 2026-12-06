/**
 * Opt-in live-provider eval. Skipped unless AEGIS_LIVE is set. Example (local Ollama):
 *
 *   $env:AEGIS_LIVE="ollama"; $env:AEGIS_LIVE_MODEL="gemma3:4b"; npx vitest run src/tests/aegisEvalLive.test.ts
 *
 * Optional: AEGIS_LIVE_URL (Ollama address), AEGIS_LIVE_KEY (cloud providers — read from
 * the environment only, never written anywhere). Reports accuracy; asserts nothing beyond
 * "it ran", because a live model's score is a measurement, not a contract.
 */
import { describe, it, expect } from 'vitest';
import { streamChat, type ProviderId } from '@/lib/ai/providers';
import { runGroundingEval } from '@/lib/ai/grounding/evalRunner';
import { GROUNDING_EXAMPLES, GROUNDING_HOLDOUT, GROUNDING_HOLDOUT_2 } from '@/lib/ai/grounding/examples';
import type { LlmFn } from '@/lib/ai/planner/agent';

const provider = process.env.AEGIS_LIVE as ProviderId | undefined;

describe.skipIf(!provider)('AeGiS live-provider eval', () => {
  it('runs the grounding set through the live model', async () => {
    const llm: LlmFn = (messages, o) =>
      streamChat({
        provider: provider!,
        model: process.env.AEGIS_LIVE_MODEL ?? 'gemma3:4b',
        baseUrl: process.env.AEGIS_LIVE_URL,
        apiKey: process.env.AEGIS_LIVE_KEY,
        messages,
        temperature: o.temperature,
        maxTokens: o.maxTokens,
      });
    const examples = [...GROUNDING_EXAMPLES, ...GROUNDING_HOLDOUT, ...GROUNDING_HOLDOUT_2];
    const r = await runGroundingEval({ llm, examples, onCase: (c) => process.stdout.write(`${c.toolOk && c.argsOk && c.factsOk ? '✓' : '✗'} ${c.id} [${c.planSource}] ${c.detail.join(' | ')}\n`) });
    const bySource = r.cases.reduce<Record<string, number>>((m, c) => ((m[c.planSource] = (m[c.planSource] ?? 0) + 1), m), {});
    process.stdout.write(`\n[aegis-live] ${provider}/${process.env.AEGIS_LIVE_MODEL ?? 'gemma3:4b'}: accuracy ${r.accuracy}% (tool ${r.toolAccuracy}%, args ${r.argAccuracy}%) plan sources ${JSON.stringify(bySource)} in ${Math.round(r.ms / 1000)} s\n`);
    expect(r.total).toBe(examples.length);
  }, 30 * 60 * 1000);
});
