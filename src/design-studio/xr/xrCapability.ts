/**
 * Feature detection for the VR layer. Tiny on purpose: this file is part of the studio bundle
 * (the VR button uses it), everything else in src/design-studio/xr/ loads only after the button
 * is pressed. No three.js / @react-three/xr imports here.
 */

/** True when the browser reports an immersive VR device (Quest Browser, PC VR + Chrome, …). */
export async function isImmersiveVrSupported(): Promise<boolean> {
  if (typeof navigator === 'undefined') return false;
  const xr = (navigator as Navigator & { xr?: { isSessionSupported?: (m: string) => Promise<boolean> } }).xr;
  if (!xr?.isSessionSupported) return false;
  try {
    return await xr.isSessionSupported('immersive-vr');
  } catch {
    // SecurityError when the Permissions-Policy blocks xr-spatial-tracking, or no secure context
    return false;
  }
}

/**
 * Developer-only WebXR emulator (IWER, shipped with @react-three/xr): `?xr-emulate=1` on a local
 * host shows the VR button without a headset and injects an emulated Meta Quest 3. Never active on
 * the public site.
 */
export function isXrEmulatorRequested(): boolean {
  if (typeof window === 'undefined') return false;
  const h = window.location.hostname;
  const local = h === 'localhost' || h === '127.0.0.1' || h === '[::1]' || h.endsWith('.localhost');
  return local && new URLSearchParams(window.location.search).get('xr-emulate') === '1';
}

type SpeechCtor = new () => SpeechRecognitionLike;

export interface SpeechRecognitionLike {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  maxAlternatives: number;
  onresult: ((e: { results: ArrayLike<ArrayLike<{ transcript: string }> & { isFinal?: boolean }> }) => void) | null;
  onerror: ((e: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
  abort(): void;
}

export type VoiceSupport =
  | { ok: true; ctor: SpeechCtor }
  | { ok: false; reason: 'no-api' | 'mic-blocked-by-policy' | 'insecure' };

/**
 * Web Speech API speech recognition, when it can really work here. Quest Browser support is not
 * guaranteed, and a Permissions-Policy of `microphone=()` blocks it even when the API exists, so
 * both are checked instead of assuming.
 */
export function detectVoiceInput(): VoiceSupport {
  if (typeof window === 'undefined') return { ok: false, reason: 'no-api' };
  if (!window.isSecureContext) return { ok: false, reason: 'insecure' };
  const w = window as unknown as { SpeechRecognition?: SpeechCtor; webkitSpeechRecognition?: SpeechCtor };
  const ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
  if (!ctor) return { ok: false, reason: 'no-api' };
  const doc = document as Document & {
    permissionsPolicy?: { allowsFeature(f: string): boolean };
    featurePolicy?: { allowsFeature(f: string): boolean };
  };
  const policy = doc.permissionsPolicy ?? doc.featurePolicy;
  try {
    if (policy && !policy.allowsFeature('microphone')) return { ok: false, reason: 'mic-blocked-by-policy' };
  } catch {
    /* unknown feature name in this browser: fall through */
  }
  return { ok: true, ctor };
}

/** BCP-47 tag for speech recognition from the studio language code. */
export function speechLangFor(lang: string): string {
  const map: Record<string, string> = {
    en: 'en-US', tr: 'tr-TR', de: 'de-DE', es: 'es-ES', fr: 'fr-FR', it: 'it-IT', pt: 'pt-PT',
    ru: 'ru-RU', zh: 'zh-CN', ja: 'ja-JP', ko: 'ko-KR', ar: 'ar-SA',
  };
  return map[lang] ?? 'en-US';
}
