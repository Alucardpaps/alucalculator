import { describe, it, expect, afterEach, beforeEach } from 'vitest';
import { streamChat, PUTER_AUTO_MODELS } from '@/lib/ai/providers';

const g = globalThis as any;
beforeEach(() => { if (!g.window) g.window = g; });
afterEach(() => { delete g.window.puter; });

describe('Puter "Automatic" model', () => {
  it('never sends a request without a model (Puter answers "Model not found: undefined")', async () => {
    const seen: (string | undefined)[] = [];
    g.window.puter = { ai: { chat: async (_m: unknown, o: any) => { seen.push(o.model); return 'ok'; } } };
    const out = await streamChat({ provider: 'puter', model: 'default', messages: [{ role: 'user', content: 'hi' }] });
    expect(out).toBe('ok');
    expect(seen).toEqual([PUTER_AUTO_MODELS[0]]);
  });

  it('falls through to the next model when one is not available', async () => {
    const seen: string[] = [];
    g.window.puter = { ai: { chat: async (_m: unknown, o: any) => {
      seen.push(o.model);
      if (seen.length === 1) throw new Error(`Model not found: ${o.model}`);
      return 'ok';
    } } };
    expect(await streamChat({ provider: 'puter', model: 'default', messages: [{ role: 'user', content: 'hi' }] })).toBe('ok');
    expect(seen).toEqual(PUTER_AUTO_MODELS.slice(0, 2));
  });

  it('keeps a model the user picked and reports its errors as they are', async () => {
    g.window.puter = { ai: { chat: async () => { throw new Error('quota exceeded'); } } };
    await expect(streamChat({ provider: 'puter', model: 'claude-sonnet-4', messages: [{ role: 'user', content: 'hi' }] })).rejects.toThrow('quota exceeded');
  });
});
