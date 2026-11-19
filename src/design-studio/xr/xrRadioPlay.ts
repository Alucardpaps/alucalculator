/**
 * Starting an internet radio stream reliably in a headset browser. Pure logic over media-element-like
 * objects (tested in src/tests/xrRadioPlay.test.ts).
 *
 * Rules (Chromium / Quest Browser autoplay + Web Audio):
 * - play() is called synchronously in the press handler (no await before it), so the press's user
 *   activation applies; the AudioContext is unlocked on the "Enter VR" tap (unlockAudio in xrAudio).
 * - Positional playback (MediaElementSource → panner) only when the AudioContext is RUNNING: a
 *   suspended context would "play" silence while the element reports playing.
 * - A CORS-less stream cannot feed Web Audio (silence) and fails to load with crossOrigin set, so the
 *   routed attempt falls back to a plain <audio> element (audible, not positional) — also on timeout,
 *   so the radio never hangs on "Connecting…".
 * - Only https streams (an https page cannot play http media: mixed content).
 */

export interface MediaLike {
  src: string;
  volume: number;
  play(): Promise<void>;
  pause(): void;
}

export type RadioStart = { mode: 'positional' } | { mode: 'plain' } | { mode: 'failed'; reason: 'insecure' | 'unplayable' };

export interface StartRadioDeps {
  routed: MediaLike;
  plain: MediaLike;
  /** True when the routed element is connected to a RUNNING AudioContext. */
  positionalReady: () => boolean;
  volume: number;
  timeoutMs?: number;
}

/** Stations checked to serve https audio with CORS (Radio Paradise). Shown as presets. */
export const KNOWN_GOOD_STATIONS = [
  { id: 'rp-main', name: 'Radio Paradise · Main Mix', url: 'https://stream.radioparadise.com/aac-128', country: 'US', tags: 'eclectic', codec: 'AAC', bitrate: 128 },
  { id: 'rp-mellow', name: 'Radio Paradise · Mellow Mix', url: 'https://stream.radioparadise.com/mellow-128', country: 'US', tags: 'mellow', codec: 'AAC', bitrate: 128 },
] as const;

function withTimeout<T>(p: Promise<T>, ms: number): Promise<T> {
  return new Promise((resolve, reject) => {
    const id = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(
      (v) => {
        clearTimeout(id);
        resolve(v);
      },
      (e) => {
        clearTimeout(id);
        reject(e);
      },
    );
  });
}

/**
 * Starts `url`. The first play() happens synchronously inside this call (keep calling it directly
 * from the press handler).
 */
export function startRadio(url: string, d: StartRadioDeps): Promise<RadioStart> {
  if (!url.startsWith('https://')) return Promise.resolve({ mode: 'failed', reason: 'insecure' });
  d.routed.pause();
  d.plain.pause();
  const timeout = d.timeoutMs ?? 7000;
  const plain = async (): Promise<RadioStart> => {
    d.routed.pause();
    try {
      d.plain.src = url;
      d.plain.volume = d.volume;
      await withTimeout(d.plain.play(), timeout);
      return { mode: 'plain' };
    } catch {
      d.plain.pause();
      return { mode: 'failed', reason: 'unplayable' };
    }
  };
  if (!d.positionalReady()) {
    // no running AudioContext: plain playback, started right now (inside the gesture)
    d.plain.src = url;
    d.plain.volume = d.volume;
    const first = d.plain.play();
    return withTimeout(first, timeout).then(
      () => ({ mode: 'plain' }) as RadioStart,
      () => {
        d.plain.pause();
        return { mode: 'failed', reason: 'unplayable' } as RadioStart;
      },
    );
  }
  d.routed.src = url;
  const first = d.routed.play(); // synchronous call: inside the gesture
  return withTimeout(first, timeout).then(
    () => ({ mode: 'positional' }) as RadioStart,
    () => plain(),
  );
}
