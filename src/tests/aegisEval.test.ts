/**
 * Offline AeGiS evaluation — the planner with the deterministic fallback (no LLM)
 * over the curated grounding set and the held-out set. Prints the accuracy.
 */
import { describe, it, expect } from 'vitest';
import { runGroundingEval } from '@/lib/ai/grounding/evalRunner';
import { GROUNDING_EXAMPLES, GROUNDING_HOLDOUT, GROUNDING_HOLDOUT_2, GROUNDING_VERSION } from '@/lib/ai/grounding/examples';

describe(`AeGiS grounding eval v${GROUNDING_VERSION}`, () => {
  it('curated set: router picks the right tools and arguments', async () => {
    const r = await runGroundingEval({ examples: GROUNDING_EXAMPLES });
    process.stdout.write(`\n[aegis-eval] curated ${r.total} cases: accuracy ${r.accuracy}% (tool ${r.toolAccuracy}%, args ${r.argAccuracy}%, facts ${r.factAccuracy}%)\n`);
    for (const c of r.cases.filter((x) => !(x.toolOk && x.argsOk && x.factsOk))) process.stdout.write(`  ✗ ${c.id}: ${c.detail.join(' | ')}\n`);
    expect(r.total).toBeGreaterThanOrEqual(30);
    expect(r.accuracy).toBeGreaterThanOrEqual(90);
  }, 60000);

  it('held-out v2 (never tuned on): generalisation number', async () => {
    const r = await runGroundingEval({ examples: GROUNDING_HOLDOUT_2 });
    process.stdout.write(`[aegis-eval] held-out v2 ${r.total} cases: accuracy ${r.accuracy}% (tool ${r.toolAccuracy}%, args ${r.argAccuracy}%)\n`);
    for (const c of r.cases.filter((x) => !(x.toolOk && x.argsOk && x.factsOk))) process.stdout.write(`  ✗ ${c.id}: ${c.detail.join(' | ')}\n`);
    expect(r.accuracy).toBeGreaterThanOrEqual(60);
  }, 60000);

  it('held-out v1 (tuned on in the 2026-11-29 pass)', async () => {
    const r = await runGroundingEval({ examples: GROUNDING_HOLDOUT });
    process.stdout.write(`[aegis-eval] held-out ${r.total} cases: accuracy ${r.accuracy}% (tool ${r.toolAccuracy}%, args ${r.argAccuracy}%)\n`);
    for (const c of r.cases.filter((x) => !(x.toolOk && x.argsOk && x.factsOk))) process.stdout.write(`  ✗ ${c.id}: ${c.detail.join(' | ')}\n`);
    expect(r.accuracy).toBeGreaterThanOrEqual(70);
  }, 60000);

  it('examples are bilingual and versioned', () => {
    expect(GROUNDING_EXAMPLES.some((e) => e.lang === 'tr')).toBe(true);
    expect(GROUNDING_EXAMPLES.some((e) => e.lang === 'en')).toBe(true);
    expect(new Set(GROUNDING_EXAMPLES.map((e) => e.id)).size).toBe(GROUNDING_EXAMPLES.length);
  });
});
