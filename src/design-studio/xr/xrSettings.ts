/**
 * VR comfort & render-quality settings: pure logic (types, defaults, validation, refresh-rate
 * choice, seated height offset, auto-quality step, vignette decay). No React, no three.js.
 * Persisted per browser by xrSettingsStore (localStorage), never part of a document.
 *
 * Methodology (Heuristic tier, regression-tested in src/tests/xrSettings.test.ts): comfort options
 * follow common VR locomotion practice (snap turn, teleport with vignette, optional smooth move);
 * refresh-rate / foveation choices map directly onto the WebXR APIs
 * (XRSession.updateTargetFrameRate, XRWebGLLayer.fixedFoveation, framebufferScaleFactor).
 */

export type Handedness = 'right' | 'left';
export type Posture = 'standing' | 'seated';
/** Snap angle in degrees, or 0 = smooth turning. */
export type TurnSetting = 0 | 15 | 30 | 45 | 90;
export type Locomotion = 'teleport' | 'smooth';
/** Target refresh rate: 72 = steady default, 90 = when available, 0 = highest the headset offers. */
export type RefreshSetting = 72 | 90 | 0;

export interface XrSettings {
  handedness: Handedness;
  posture: Posture;
  /** Metres added to the eye height in seated mode (set by calibration). */
  seatedOffsetM: number;
  turn: TurnSetting;
  locomotion: Locomotion;
  /** Smooth locomotion speed, m/s. */
  moveSpeed: number;
  vignette: boolean;
  /** Multiplier for floating panels and the palette. */
  uiScale: number;
  refresh: RefreshSetting;
  /** Fixed foveation 0…1 (0 = off). Applied live. */
  foveation: number;
  /** MSAA on/off (4× where the browser multisamples). Applied on the next VR entry. */
  msaa: boolean;
  /** Framebuffer scale relative to the headset default. Applied on the next VR entry. */
  renderScale: number;
  /** Raise foveation automatically when the frame rate drops. */
  autoQuality: boolean;
  /** Draw calls / triangles / fps line above the palette (off by default). */
  showStats: boolean;
  /** The guided tour has been shown once (it starts by itself on the first VR visit). */
  tourSeen: boolean;
}

export const TURN_STEPS: TurnSetting[] = [15, 30, 45, 90, 0];
export const UI_SCALES = [0.8, 1, 1.2, 1.4];
export const FOVEATION_STEPS = [0, 0.5, 1];
export const RENDER_SCALES = [0.8, 1, 1.2];
export const REFRESH_STEPS: RefreshSetting[] = [72, 90, 0];
export const MOVE_SPEEDS = [1, 1.5, 2.5];
/** Eye height a seated user is lifted to (a typical standing eye height). */
export const STANDING_EYE_M = 1.6;

export const DEFAULT_XR_SETTINGS: XrSettings = {
  handedness: 'right',
  posture: 'standing',
  seatedOffsetM: 0,
  turn: 30,
  locomotion: 'teleport',
  moveSpeed: 1.5,
  vignette: true,
  // larger by default: readable at arm's length in the headset
  uiScale: 1.2,
  refresh: 72,
  foveation: 1,
  msaa: true,
  renderScale: 1,
  autoQuality: true,
  showStats: false,
  tourSeen: false,
};

const pick = <T,>(v: unknown, allowed: readonly T[], fallback: T): T => (allowed.includes(v as T) ? (v as T) : fallback);
const clampNum = (v: unknown, lo: number, hi: number, fallback: number): number =>
  typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fallback;

/** Validates stored / foreign data field by field; anything unknown falls back to the default. */
export function sanitizeSettings(raw: unknown): XrSettings {
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const d = DEFAULT_XR_SETTINGS;
  return {
    handedness: pick(r.handedness, ['right', 'left'] as const, d.handedness),
    posture: pick(r.posture, ['standing', 'seated'] as const, d.posture),
    seatedOffsetM: clampNum(r.seatedOffsetM, -0.5, 1.2, d.seatedOffsetM),
    turn: pick(r.turn, TURN_STEPS, d.turn),
    locomotion: pick(r.locomotion, ['teleport', 'smooth'] as const, d.locomotion),
    moveSpeed: pick(r.moveSpeed, MOVE_SPEEDS, d.moveSpeed),
    vignette: typeof r.vignette === 'boolean' ? r.vignette : d.vignette,
    uiScale: pick(r.uiScale, UI_SCALES, d.uiScale),
    refresh: pick(r.refresh, REFRESH_STEPS, d.refresh),
    foveation: pick(r.foveation, FOVEATION_STEPS, d.foveation),
    msaa: typeof r.msaa === 'boolean' ? r.msaa : d.msaa,
    renderScale: pick(r.renderScale, RENDER_SCALES, d.renderScale),
    autoQuality: typeof r.autoQuality === 'boolean' ? r.autoQuality : d.autoQuality,
    showStats: typeof r.showStats === 'boolean' ? r.showStats : d.showStats,
    tourSeen: typeof r.tourSeen === 'boolean' ? r.tourSeen : d.tourSeen,
  };
}

export function parseSettings(json: string | null): XrSettings {
  if (!json) return { ...DEFAULT_XR_SETTINGS };
  try {
    return sanitizeSettings(JSON.parse(json));
  } catch {
    return { ...DEFAULT_XR_SETTINGS };
  }
}

/** Next value in a list (wraps), for "tap to cycle" buttons. */
export function cycle<T>(list: readonly T[], current: T): T {
  const i = list.indexOf(current);
  return list[(i + 1) % list.length];
}

/**
 * Frame rate to request from the headset's supported list. 72 → 72 if offered (else the lowest ≥ 72);
 * 90 → 90 if offered, else the highest below 90 that is ≥ 72; 0 → the highest offered. False = leave
 * the browser default (empty list).
 */
export function pickRefreshRate(rates: ArrayLike<number>, target: RefreshSetting): number | false {
  const list = Array.from(rates)
    .filter((r) => Number.isFinite(r) && r > 0)
    .sort((a, b) => a - b);
  if (!list.length) return false;
  if (target === 0) return list[list.length - 1];
  if (list.includes(target)) return target;
  if (target === 90) {
    const below = list.filter((r) => r >= 72 && r < 90);
    if (below.length) return below[below.length - 1];
  }
  return list.find((r) => r >= 72) ?? list[list.length - 1];
}

/**
 * Seated calibration: extra height so the seated user's eyes sit at a standing eye height.
 * headLocalY = current eye height above the tracking floor (metres).
 */
export function seatedOffsetFor(headLocalY: number, targetEyeM = STANDING_EYE_M): number {
  if (!Number.isFinite(headLocalY) || headLocalY <= 0) return 0;
  return Math.round(Math.min(1.2, Math.max(-0.5, targetEyeM - headLocalY)) * 100) / 100;
}

/** Height added to the user origin for the current posture. */
export function originHeight(s: Pick<XrSettings, 'posture' | 'seatedOffsetM'>): number {
  return s.posture === 'seated' ? s.seatedOffsetM : 0;
}

/**
 * Auto quality: after `badWindows` consecutive one-second windows below 85 % of the target rate,
 * foveation goes one step up (never down automatically — that would oscillate). Returns the new
 * foveation, or null for no change.
 */
export function autoQualityStep(fps: number, targetHz: number, foveation: number, badWindows: number, needed = 2): number | null {
  if (!(targetHz > 0) || fps >= targetHz * 0.85 || badWindows < needed) return null;
  const next = FOVEATION_STEPS.find((f) => f > foveation + 1e-6);
  return next ?? null;
}

/** Vignette strength decay per frame: strength falls to 0 over `fadeS` seconds. */
export function decayVignette(strength: number, dt: number, fadeS = 0.35): number {
  return Math.max(0, strength - dt / fadeS);
}
