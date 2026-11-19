/**
 * Positional audio for room devices: media element → PannerNode (HRTF) → gain → output, with the
 * listener following the head (updated per frame by AudioListenerSync). A media element can only
 * be routed once; elements whose source has no CORS cannot be routed (they would play silence), so
 * callers fall back to plain, non-positional playback for those.
 */

let ctx: AudioContext | null = null;

export function audioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return null;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    return ctx;
  } catch {
    return null;
  }
}

/**
 * Creates / resumes the AudioContext inside a real tap (the "Enter VR" button), so positional audio
 * can run later from in-VR presses. A one-sample silent buffer starts the output.
 */
export function unlockAudio() {
  const ac = audioContext();
  if (!ac) return;
  try {
    void ac.resume();
    const b = ac.createBuffer(1, 1, 22050);
    const s = ac.createBufferSource();
    s.buffer = b;
    s.connect(ac.destination);
    s.start(0);
  } catch {
    /* audio is optional */
  }
}

export interface PositionalSource {
  panner: PannerNode;
  gain: GainNode;
  setPosition: (x: number, y: number, z: number) => void;
  setVolume: (v: number) => void;
}

const routed = new WeakMap<HTMLMediaElement, PositionalSource>();

export function routePositional(el: HTMLMediaElement): PositionalSource | null {
  const existing = routed.get(el);
  if (existing) return existing;
  const ac = audioContext();
  if (!ac) return null;
  try {
    const src = ac.createMediaElementSource(el);
    const panner = ac.createPanner();
    panner.panningModel = 'HRTF';
    panner.distanceModel = 'inverse';
    panner.refDistance = 1;
    panner.rolloffFactor = 1.2;
    const gain = ac.createGain();
    src.connect(panner).connect(gain).connect(ac.destination);
    const out: PositionalSource = {
      panner,
      gain,
      setPosition: (x, y, z) => {
        if (panner.positionX) {
          panner.positionX.value = x;
          panner.positionY.value = y;
          panner.positionZ.value = z;
        } else panner.setPosition(x, y, z);
      },
      setVolume: (v) => {
        gain.gain.value = v;
      },
    };
    routed.set(el, out);
    return out;
  } catch {
    return null;
  }
}

/** Listener pose from the head: position + forward / up vectors (world). */
export function setListener(px: number, py: number, pz: number, fx: number, fy: number, fz: number, ux: number, uy: number, uz: number) {
  if (!ctx) return;
  const l = ctx.listener;
  if (l.positionX) {
    l.positionX.value = px;
    l.positionY.value = py;
    l.positionZ.value = pz;
    l.forwardX.value = fx;
    l.forwardY.value = fy;
    l.forwardZ.value = fz;
    l.upX.value = ux;
    l.upY.value = uy;
    l.upZ.value = uz;
  } else {
    l.setPosition(px, py, pz);
    l.setOrientation(fx, fy, fz, ux, uy, uz);
  }
}
