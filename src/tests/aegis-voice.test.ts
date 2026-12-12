import { describe, expect, it } from 'vitest';
import { chunkText, preprocessText } from '@/lib/voice/supertonicTts';
import { pickBrowserVoice } from '@/hooks/useAegisVoice';

describe('Supertonic 3 text preparation (port of the MIT web demo)', () => {
  it('wraps the text in its language tag and ends it with punctuation', () => {
    expect(preprocessText('Merhaba  dünya', 'tr')).toBe(`<tr>${'Merhaba dünya.'.normalize('NFKD')}</tr>`);
    expect(preprocessText('Hi — there 😀', 'xx')).toBe('<na>Hi - there.</na>');
  });
  it('splits long text at sentences under the limit', () => {
    const s = 'Bu bir cümle. '.repeat(40);
    const parts = chunkText(s, 100);
    expect(parts.length).toBeGreaterThan(4);
    expect(parts.every((p) => p.length <= 100)).toBe(true);
  });
});

describe('browser voice choice', () => {
  const v = (name: string, lang: string) => ({ name, lang }) as SpeechSynthesisVoice;
  it('prefers a neural voice of the page language', () => {
    const voices = [v('Microsoft Tolga', 'tr-TR'), v('Microsoft Emel Online (Natural) - Turkish', 'tr-TR'), v('Google US English', 'en-US')];
    expect(pickBrowserVoice(voices, 'tr-TR')?.name).toContain('Emel');
    expect(pickBrowserVoice(voices, 'de-DE')).toBeNull();
  });
});
