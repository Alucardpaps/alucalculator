/**
 * Press feedback for VR buttons: a short synthesized click (WebAudio oscillator, no audio file) and a
 * haptic pulse on any connected controller. Hands get the sound and the visual press only.
 */

let ctx: AudioContext | null = null;
let last = 0;

export function playClick() {
  if (typeof window === 'undefined') return;
  const now = performance.now();
  if (now - last < 40) return; // one click per press, even if two pointers fire
  last = now;
  try {
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === 'suspended') void ctx.resume();
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1800, t);
    osc.frequency.exponentialRampToValueAtTime(900, t + 0.03);
    gain.gain.setValueAtTime(0.08, t);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.05);
    osc.connect(gain).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + 0.06);
  } catch {
    /* audio is optional */
  }
}

let session: XRSession | undefined;
/** Set by XrStudio when the session starts / ends. */
export function setFeedbackSession(s: XRSession | undefined) {
  session = s;
}
/** Sound + haptic for a button press. */
export function pressFeedback() {
  playClick();
  pulseControllers(session);
}

type Haptic ={ pulse?: (v: number, ms: number) => Promise<boolean> };

export function pulseControllers(session: XRSession | undefined, intensity = 0.35, ms = 25) {
  if (!session) return;
  for (const src of session.inputSources) {
    const acts = (src.gamepad as unknown as { hapticActuators?: Haptic[] } | null)?.hapticActuators;
    try {
      void acts?.[0]?.pulse?.(intensity, ms);
    } catch {
      /* not every runtime has haptics */
    }
  }
}
