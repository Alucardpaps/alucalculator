import { describe, it, expect, vi, beforeEach } from 'vitest';

const calls: any[] = [];
let answers: string[] = [];

vi.mock('@/lib/ai/providers', async (orig) => {
  const real = await orig<typeof import('@/lib/ai/providers')>();
  return {
    ...real,
    streamChat: vi.fn(async (req: any) => {
      calls.push(req);
      const a = answers.shift();
      if (a === undefined) throw new Error('offline');
      return a;
    }),
  };
});
vi.mock('@/lib/ai/aiSettingsStore', async (orig) => {
  const real = await orig<typeof import('@/lib/ai/aiSettingsStore')>();
  return { ...real, getActiveConnection: () => ({ provider: 'ollama', model: 'gemma3:4b', apiKey: undefined, baseUrl: 'http://localhost:11434', ready: true }) };
});

import { extractDrawingBrief } from '@/engines/cad/Aegis2DCadEngine';

const USER_PROMPT = '3 katlı bir daire tasarla. her katta 4 daire olsun ve her daire 120m2 olsun ve her dairede 2 balkon 2 banyo ve 2 tuvalet olsun. apartmanda 1 asansör ve merdivenler olsun. 2 yangın merdiveni olsun.';

describe('AI brief extraction (small local model contract)', () => {
  beforeEach(() => {
    calls.length = 0;
    answers = [];
  });

  it('asks for a small JSON brief in JSON mode and merges it with the text', async () => {
    answers = ['{"kind":"building","title":"Konut","building":{"floors":3,"unitsPerFloor":4,"unitAreaM2":120,"bedrooms":2,"bathrooms":2,"wcs":2,"balconies":2,"lifts":1,"mainStairs":1,"fireStairs":2,"storeyHeightM":2.9,"kitchen":"open"}}'];
    const r = await extractDrawingBrief(USER_PROMPT, { useAI: true });
    expect(calls).toHaveLength(1);
    expect(calls[0].jsonMode).toBe(true);
    expect(calls[0].maxTokens).toBeLessThanOrEqual(1000);
    expect(r.aiUsed).toBe(true);
    expect(r.brief.building).toMatchObject({ floors: 3, unitsPerFloor: 4, unitAreaM2: 120, bedrooms: 2, storeyHeightM: 2.9, kitchen: 'open' });
  });

  it('runs one repair round on a broken answer', async () => {
    answers = ['{"kind":"building","building":{"floors":"three"', '{"kind":"building","building":{"floors":3,"unitsPerFloor":4}}'];
    const r = await extractDrawingBrief(USER_PROMPT, { useAI: true });
    expect(calls).toHaveLength(2);
    expect(calls[1].messages.at(-1).content).toMatch(/not usable/);
    expect(r.aiUsed).toBe(true);
  });

  it('falls back to the local parser when the model is unreachable', async () => {
    const r = await extractDrawingBrief(USER_PROMPT, { useAI: true });
    expect(r.aiUsed).toBe(false);
    expect(r.aiError).toBe('offline');
    expect(r.brief.building).toMatchObject({ floors: 3, unitsPerFloor: 4, fireStairs: 2 });
  });
});
