import { describe, expect, it } from 'vitest';
import { KNOWN_GOOD_STATIONS, startRadio, type MediaLike } from '@/design-studio/xr/xrRadioPlay';

/**
 * Fake media element. With `strict`, play() is refused unless it is called while `gesture` is true
 * (i.e. synchronously inside the press handler), like a browser enforcing user activation.
 */
let gesture = false;
function fakeAudio(behaviour: 'ok' | 'reject' | 'hang', strict = true) {
  const a = {
    src: '',
    volume: 1,
    plays: 0,
    paused: true,
    play(): Promise<void> {
      a.plays++;
      if (strict && !gesture) return Promise.reject(Object.assign(new Error('play() needs a user gesture'), { name: 'NotAllowedError' }));
      if (behaviour === 'ok') {
        a.paused = false;
        return Promise.resolve();
      }
      if (behaviour === 'reject') return Promise.reject(Object.assign(new Error('CORS / unsupported'), { name: 'NotSupportedError' }));
      return new Promise<void>(() => {}); // never settles
    },
    pause() {
      a.paused = true;
    },
  };
  return a;
}

function press<T>(fn: () => T): T {
  gesture = true;
  try {
    return fn();
  } finally {
    gesture = false;
  }
}

describe('radio start', () => {
  it('plays positionally when the AudioContext runs, calling play() inside the press', async () => {
    const routed = fakeAudio('ok');
    const plain = fakeAudio('ok');
    const r = await press(() => startRadio('https://x.test/s', { routed, plain, positionalReady: () => true, volume: 0.5 }));
    expect(r).toEqual({ mode: 'positional' });
    expect(routed.plays).toBe(1);
    expect(plain.plays).toBe(0);
  });

  it('uses plain playback, inside the press, when the AudioContext is suspended', async () => {
    const routed = fakeAudio('ok');
    const plain = fakeAudio('ok');
    const r = await press(() => startRadio('https://x.test/s', { routed, plain, positionalReady: () => false, volume: 0.5 }));
    expect(r).toEqual({ mode: 'plain' });
    expect(routed.plays).toBe(0);
    expect(plain.volume).toBe(0.5);
  });

  it('falls back to plain playback when the stream has no CORS', async () => {
    const routed = fakeAudio('reject');
    const plain = fakeAudio('ok', false); // after the first await: sticky activation in the page
    const r = await press(() => startRadio('https://x.test/s', { routed, plain, positionalReady: () => true, volume: 1 }));
    expect(r).toEqual({ mode: 'plain' });
    expect(plain.plays).toBe(1);
  });

  it('does not hang on a stream that never starts', async () => {
    const routed = fakeAudio('hang');
    const plain = fakeAudio('hang', false);
    const r = await press(() => startRadio('https://x.test/s', { routed, plain, positionalReady: () => true, volume: 1, timeoutMs: 30 }));
    expect(r).toEqual({ mode: 'failed', reason: 'unplayable' });
  });

  it('refuses http streams (mixed content) without touching the players', async () => {
    const routed = fakeAudio('ok');
    const plain = fakeAudio('ok');
    const r = await startRadio('http://x.test/s', { routed, plain, positionalReady: () => true, volume: 1 });
    expect(r).toEqual({ mode: 'failed', reason: 'insecure' });
    expect(routed.plays + plain.plays).toBe(0);
  });

  it('a handler that awaits before starting loses the gesture (control case)', async () => {
    const routed = fakeAudio('ok');
    const plain = fakeAudio('ok');
    const p = press(() =>
      (async () => {
        await Promise.resolve();
        return startRadio('https://x.test/s', { routed, plain, positionalReady: () => false, volume: 1 });
      })(),
    );
    expect(await p).toEqual({ mode: 'failed', reason: 'unplayable' });
  });

  it('presets are https streams', () => {
    for (const s of KNOWN_GOOD_STATIONS) expect(s.url.startsWith('https://')).toBe(true);
    const m: MediaLike = fakeAudio('ok');
    expect(typeof m.play).toBe('function');
  });
});
