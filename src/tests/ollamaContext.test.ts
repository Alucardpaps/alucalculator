import { describe, it, expect } from 'vitest';
import { ollamaBase, ollamaContextFor, ollamaContextRound } from '@/lib/ai/providers';

describe('Ollama request sizing and address', () => {
  it('asks for a context window that fits the prompt, the answer and any images', () => {
    // the user's failing case: an ~8k-token studio prompt with one image and an 8000-token answer budget
    const ctx = ollamaContextFor([{ content: 'x'.repeat(24000), images: ['img'] }], 8000);
    expect(ctx).toBeGreaterThanOrEqual(8000 + 1024 + 8000);
    expect(ctx % 4096).toBe(0);
  });
  it('stays within the 8k–32k window', () => {
    expect(ollamaContextFor([{ content: 'hi' }], 16)).toBe(8192);
    expect(ollamaContextRound(1_000_000)).toBe(32768);
  });
  it('accepts an address without a scheme or with trailing slashes', () => {
    expect(ollamaBase('127.0.0.1:11434')).toBe('http://127.0.0.1:11434');
    expect(ollamaBase('http://localhost:11434/')).toBe('http://localhost:11434');
    expect(ollamaBase('')).toBe('http://localhost:11434');
  });
});
