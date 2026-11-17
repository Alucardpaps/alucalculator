import { afterEach, expect, it, vi } from 'vitest';
import { testConnection } from '@/lib/ai/providers';

afterEach(() => { vi.unstubAllGlobals(); vi.useRealTimers(); });

it('ends a stalled provider test even when fetch ignores abort', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('fetch', vi.fn(() => new Promise(() => {})));
  const pending = testConnection({ provider: 'gemini', model: 'test-model', apiKey: 'test-only' });
  await vi.advanceTimersByTimeAsync(30_000);
  const result = await pending;
  expect(result.ok).toBe(false);
  expect(result.message).toContain('30 seconds');
});

it('does not report an empty successful stream as a successful connection', async () => {
  vi.stubGlobal('fetch', vi.fn(async () => new Response('', { status: 200 })));
  const result = await testConnection({ provider: 'gemini', model: 'test-model', apiKey: 'test-only' });
  expect(result.ok).toBe(false);
  expect(result.message).toContain('no text');
});
