/**
 * Procedurally generated HDR environments (equirectangular, linear float) for image-based lighting
 * in the path tracer and the live realistic preview. No HDR files are downloaded or bundled.
 *
 * Layout follows three.js equirect conventions: u = atan2(z, x)/2π + 0.5, v = asin(y)/π + 0.5,
 * row 0 = v≈0 (straight down). Every environment is an analytic function of direction:
 *  - a sky / ceiling → horizon (wall) → ground (floor) gradient, optionally with ground bands
 *    (sea, then sand) below the horizon,
 *  - soft rectangles (softboxes, skylights, windows, fluorescent tubes) and round discs (high-bay
 *    lamps, street lights, the moon), so importance sampling finds every light,
 *  - an optional sun disc with a circumsolar glow and horizon brightening.
 *
 * Scientific Tier for the daylight balance: clear-sky horizontal illuminance from the sun is a few
 * times that from the sky dome (CIE S 011 / ISO 15469 clear sky), so the sun disc radiance is
 * chosen to give ~4–6× the sky's horizontal irradiance; sky colour follows the Preetham et al.
 * (SIGGRAPH 1999) trend (deep blue zenith, pale horizon, glow around the sun). Interior and studio
 * radiance values are Heuristic (tuned so a white diffuse surface facing the key light lands
 * near 0.8 after AgX tone mapping at the background's suggested exposure).
 */

import * as THREE from 'three';
import type { EnvironmentId } from '../realism/qualityPresets';

type RGB = [number, number, number];

interface Softbox { az: number; el: number; w: number; h: number; c: RGB; soft: number }
interface Disc { az: number; el: number; r: number; c: RGB; glow?: number }
interface Band { top: number; bottom: number; c: RGB }

interface EnvSpec {
  sky: RGB;
  horizon: RGB;
  ground: RGB;
  /** Elevation (deg) where the sky gradient reaches `sky` (default 60). */
  skyEl?: number;
  /** Bands below the horizon (elevations in degrees, negative), drawn over `ground`. */
  bands?: Band[];
  lights?: Softbox[];
  discs?: Disc[];
  sun?: { az: number; el: number; r: number; c: RGB; glow: number };
}

/** Deterministic hash → [0,1). */
function h1(n: number): number {
  let x = Math.imul(n ^ 0x9e3779b9, 0x85ebca6b);
  x ^= x >>> 13; x = Math.imul(x, 0xc2b2ae35); x ^= x >>> 16;
  return (x >>> 0) / 4294967296;
}

function lampGrid(rows: number[], perRow: number, c: RGB, r: number, offset = 0): Disc[] {
  const out: Disc[] = [];
  for (const el of rows) for (let i = 0; i < perRow; i++) out.push({ az: -180 + (360 / perRow) * (i + 0.5) + offset, el, r, c, glow: 0.004 });
  return out;
}

function cityLights(n: number): Disc[] {
  const out: Disc[] = [];
  for (let i = 0; i < n; i++) {
    const warm = h1(i * 7 + 3) > 0.35;
    const k = 6 + h1(i * 13 + 1) * 30;
    out.push({ az: -180 + h1(i * 3 + 11) * 360, el: 0.2 + h1(i * 5 + 2) * 2.2, r: 0.35 + h1(i * 17) * 0.35, c: warm ? [k, k * 0.62, k * 0.3] : [k * 0.75, k * 0.85, k], glow: 0.01 });
  }
  return out;
}

const SPECS: Record<EnvironmentId, EnvSpec> = {
  studio: {
    sky: [0.22, 0.23, 0.25], horizon: [0.42, 0.43, 0.45], ground: [0.1, 0.1, 0.1],
    lights: [
      { az: 0, el: 72, w: 38, h: 12, c: [4.5, 4.5, 4.5], soft: 6 },    // overhead softbox
      { az: -35, el: 22, w: 9, h: 20, c: [7, 6.9, 6.7], soft: 3 },     // key strip
      { az: 120, el: 18, w: 12, h: 16, c: [2.4, 2.5, 2.7], soft: 6 },  // fill
      { az: 205, el: 30, w: 5, h: 22, c: [6, 6, 6.2], soft: 2 },       // rim strip
    ],
  },
  softbox: {
    sky: [0.1, 0.1, 0.11], horizon: [0.18, 0.18, 0.19], ground: [0.05, 0.05, 0.05],
    lights: [
      { az: -60, el: 25, w: 14, h: 26, c: [12, 12, 12], soft: 2 },
      { az: 60, el: 25, w: 14, h: 26, c: [8, 8, 8.4], soft: 2 },
      { az: 0, el: 80, w: 30, h: 8, c: [6, 6, 6], soft: 3 },
      { az: 180, el: 10, w: 40, h: 4, c: [3, 3, 3.2], soft: 2 },
    ],
  },
  // infinite cove: the backdrop colour everywhere, big overhead diffusion and two side panels
  'cyc-white': {
    sky: [0.9, 0.9, 0.9], horizon: [0.95, 0.95, 0.95], ground: [0.85, 0.85, 0.85],
    lights: [{ az: 0, el: 75, w: 50, h: 12, c: [3.5, 3.5, 3.5], soft: 10 }, { az: -50, el: 25, w: 12, h: 20, c: [3, 3, 3], soft: 6 }],
  },
  'cyc-grey': {
    sky: [0.3, 0.3, 0.31], horizon: [0.34, 0.34, 0.35], ground: [0.28, 0.28, 0.28],
    lights: [{ az: 0, el: 75, w: 50, h: 12, c: [4, 4, 4], soft: 10 }, { az: -50, el: 25, w: 12, h: 20, c: [5, 5, 5], soft: 6 }, { az: 150, el: 30, w: 6, h: 18, c: [3, 3, 3.2], soft: 3 }],
  },
  'cyc-black': {
    sky: [0.01, 0.01, 0.01], horizon: [0.015, 0.015, 0.015], ground: [0.01, 0.01, 0.01],
    lights: [{ az: 0, el: 78, w: 34, h: 9, c: [6, 6, 6], soft: 4 }, { az: -70, el: 20, w: 6, h: 22, c: [9, 9, 9], soft: 2 }, { az: 160, el: 25, w: 5, h: 22, c: [7, 7, 7.5], soft: 2 }],
  },
  showroom: {
    sky: [0.55, 0.55, 0.56], horizon: [0.42, 0.42, 0.43], ground: [0.08, 0.08, 0.09], skyEl: 40,
    lights: [
      { az: 0, el: 82, w: 60, h: 6, c: [6, 6, 6], soft: 4 },
      { az: -45, el: 30, w: 16, h: 18, c: [7, 7, 7], soft: 3 },
      { az: 45, el: 30, w: 16, h: 18, c: [5, 5, 5.3], soft: 3 },
      { az: 180, el: 12, w: 70, h: 3, c: [3, 3, 3], soft: 2 },
    ],
  },
  day: {
    sky: [0.12, 0.28, 0.75], horizon: [0.7, 0.8, 0.95], ground: [0.22, 0.2, 0.17], skyEl: 70,
    sun: { az: -35, el: 48, r: 1.0, c: [9000, 8400, 7400], glow: 0.35 },
  },
  sunset: {
    sky: [0.12, 0.2, 0.45], horizon: [1.3, 0.62, 0.3], ground: [0.12, 0.09, 0.07], skyEl: 45,
    lights: [{ az: 160, el: 35, w: 60, h: 25, c: [0.25, 0.35, 0.65], soft: 25 }],
    sun: { az: -20, el: 9, r: 1.6, c: [900, 520, 260], glow: 0.6 },
  },
  overcast: {
    sky: [1.1, 1.15, 1.25], horizon: [0.85, 0.87, 0.9], ground: [0.22, 0.21, 0.2],
    lights: [{ az: 30, el: 55, w: 50, h: 25, c: [1.2, 1.2, 1.25], soft: 20 }],
  },
  night: {
    sky: [0.004, 0.006, 0.014], horizon: [0.03, 0.022, 0.018], ground: [0.01, 0.01, 0.012], skyEl: 30,
    discs: [
      { az: 140, el: 38, r: 0.9, c: [60, 62, 70], glow: 0.002 },                  // moon
      { az: -40, el: 32, r: 2.2, c: [60, 38, 16], glow: 0.03 },                   // street lamp (sodium/LED warm)
      { az: 40, el: 30, r: 2.0, c: [45, 30, 14], glow: 0.03 },
      { az: -150, el: 24, r: 1.6, c: [30, 34, 40], glow: 0.02 },                  // cool LED lamp behind
      ...cityLights(160),
    ],
  },
  beach: {
    sky: [0.1, 0.32, 0.85], horizon: [0.75, 0.88, 1.0], ground: [0.85, 0.75, 0.55], skyEl: 65,
    bands: [{ top: 0, bottom: -9, c: [0.05, 0.22, 0.32] }, { top: -9, bottom: -11, c: [0.75, 0.8, 0.82] }],   // sea, then surf
    sun: { az: 55, el: 58, r: 1.0, c: [10000, 9400, 8300], glow: 0.4 },
  },
  factory: {
    sky: [0.05, 0.05, 0.055], horizon: [0.2, 0.2, 0.21], ground: [0.13, 0.13, 0.13], skyEl: 30,
    lights: [
      { az: 0, el: 70, w: 70, h: 4, c: [3.2, 3.4, 3.8], soft: 2 },                 // skylight band (cool daylight)
      { az: 90, el: 70, w: 70, h: 4, c: [3.2, 3.4, 3.8], soft: 2 },
      { az: -120, el: 8, w: 25, h: 7, c: [1.8, 1.9, 2.1], soft: 3 },               // open gate
    ],
    discs: [...lampGrid([45], 8, [70, 55, 34], 1.6), ...lampGrid([25], 12, [40, 31, 19], 1.2, 15)], // warm high-bay lamps
  },
  workshop: {
    sky: [0.08, 0.08, 0.075], horizon: [0.26, 0.24, 0.21], ground: [0.12, 0.11, 0.1], skyEl: 35,
    lights: [
      { az: 0, el: 65, w: 30, h: 1.6, c: [14, 14.5, 15], soft: 0.8 },              // fluorescent tubes
      { az: 90, el: 65, w: 30, h: 1.6, c: [14, 14.5, 15], soft: 0.8 },
      { az: -100, el: 20, w: 18, h: 12, c: [4.5, 4.8, 5.2], soft: 3 },             // window
      { az: 30, el: 35, w: 5, h: 5, c: [9, 7.5, 5], soft: 2 },                     // bench lamp
    ],
  },
  'living-room': {
    sky: [0.3, 0.27, 0.23], horizon: [0.42, 0.37, 0.3], ground: [0.12, 0.07, 0.04], skyEl: 40,
    lights: [
      { az: -40, el: 22, w: 22, h: 20, c: [9, 9.5, 10.5], soft: 2 },               // big window
      { az: -40, el: 22, w: 26, h: 24, c: [0.6, 0.55, 0.45], soft: 1 },            // window frame bounce
      { az: 110, el: 15, w: 3, h: 4, c: [12, 8, 4], soft: 1.5 },                   // floor lamp
    ],
  },
};

const smooth = (e0: number, e1: number, x: number) => {
  const t = Math.min(1, Math.max(0, (x - e0) / (e1 - e0)));
  return t * t * (3 - 2 * t);
};

/** Wraps an angle difference to [-180, 180]. */
const wrap = (d: number) => ((((d + 180) % 360) + 360) % 360) - 180;

/** Great-circle angle (deg) between two (az, el) directions. */
function angleBetween(az1: number, el1: number, az2: number, el2: number): number {
  const a1 = (az1 * Math.PI) / 180, e1 = (el1 * Math.PI) / 180;
  const a2 = (az2 * Math.PI) / 180, e2 = (el2 * Math.PI) / 180;
  const c = Math.sin(e1) * Math.sin(e2) + Math.cos(e1) * Math.cos(e2) * Math.cos(a1 - a2);
  return (Math.acos(Math.min(1, Math.max(-1, c))) * 180) / Math.PI;
}

/** Radiance for one direction given in azimuth / elevation degrees (pure, testable). */
export function environmentRadiance(id: EnvironmentId, azDeg: number, elDeg: number): RGB {
  const s = SPECS[id] ?? SPECS.studio;
  let r: number, g: number, b: number;
  if (elDeg >= 0) {
    const t = smooth(0, s.skyEl ?? 60, elDeg);
    r = s.horizon[0] + (s.sky[0] - s.horizon[0]) * t;
    g = s.horizon[1] + (s.sky[1] - s.horizon[1]) * t;
    b = s.horizon[2] + (s.sky[2] - s.horizon[2]) * t;
  } else {
    const t = smooth(0, -12, elDeg);
    r = s.horizon[0] + (s.ground[0] - s.horizon[0]) * t;
    g = s.horizon[1] + (s.ground[1] - s.horizon[1]) * t;
    b = s.horizon[2] + (s.ground[2] - s.horizon[2]) * t;
    for (const band of s.bands ?? []) {
      if (elDeg <= band.top && elDeg > band.bottom) { r = band.c[0]; g = band.c[1]; b = band.c[2]; }
    }
  }
  for (const L of s.lights ?? []) {
    const dx = Math.abs(wrap(azDeg - L.az)) * Math.cos((elDeg * Math.PI) / 180);
    const dy = Math.abs(elDeg - L.el);
    const k = (1 - smooth(L.w - L.soft, L.w + L.soft, dx)) * (1 - smooth(L.h - L.soft, L.h + L.soft, dy));
    if (k > 0) { r += L.c[0] * k; g += L.c[1] * k; b += L.c[2] * k; }
  }
  for (const D of s.discs ?? []) {
    const ang = angleBetween(azDeg, elDeg, D.az, D.el);
    if (ang > D.r * 12) continue;
    const k = 1 - smooth(D.r * 0.6, D.r, ang) + (D.glow ?? 0) * Math.exp(-ang / (D.r * 2));
    r += D.c[0] * k; g += D.c[1] * k; b += D.c[2] * k;
  }
  if (s.sun) {
    const ang = angleBetween(azDeg, elDeg, s.sun.az, s.sun.el);
    const disc = 1 - smooth(s.sun.r * 0.7, s.sun.r, ang);
    // circumsolar glow (forward scattering) and a brighter horizon band toward the sun
    const glow = s.sun.glow * (Math.exp(-ang / 6) * 2.5 + Math.exp(-ang / 30));
    const horizonBoost = elDeg >= 0 ? Math.exp(-elDeg / 8) * Math.exp(-ang / 50) * s.sun.glow : 0;
    const sky = (glow + horizonBoost) * (elDeg >= -2 ? 1 : 0.2);
    r += s.sun.c[0] * disc + sky * (s.sun.c[0] / s.sun.c[2]) * 0.9;
    g += s.sun.c[1] * disc + sky * (s.sun.c[1] / s.sun.c[2]) * 0.9;
    b += s.sun.c[2] * disc + sky * 0.9;
  }
  return [r, g, b];
}

/** Fills an RGBA float equirect image (width = 2·height). */
export function generateEnvironmentPixels(id: EnvironmentId, height = 256): { data: Float32Array; width: number; height: number } {
  const width = height * 2;
  const data = new Float32Array(width * height * 4);
  for (let j = 0; j < height; j++) {
    const v = (j + 0.5) / height;
    const el = (v - 0.5) * 180;
    for (let i = 0; i < width; i++) {
      const u = (i + 0.5) / width;
      // three: dir.x = cos(phi), dir.z = sin(phi) with phi = (u − 0.5)·2π → azimuth 0 = +X
      const az = (u - 0.5) * 360;
      const c = environmentRadiance(id, az, el);
      const p = (j * width + i) * 4;
      data[p] = c[0]; data[p + 1] = c[1]; data[p + 2] = c[2]; data[p + 3] = 1;
    }
  }
  return { data, width, height };
}

/** Mean radiance of the lower hemisphere just below the horizon (floor colour for the shadow catcher). */
export function environmentFloorColor(id: EnvironmentId): RGB {
  let r = 0, g = 0, b = 0, n = 0;
  for (let az = -180; az < 180; az += 15) for (const el of [-20, -35, -55, -75]) {
    const c = environmentRadiance(id, az, el);
    r += c[0]; g += c[1]; b += c[2]; n++;
  }
  return [r / n, g / n, b / n];
}

const irrCache = new Map<string, RGB>();

/** Irradiance on an upward-facing surface, E = ∫ L cosθ dω over the upper hemisphere (numerical, cached). */
export function environmentUpperIrradiance(id: EnvironmentId): RGB {
  const hit = irrCache.get(id);
  if (hit) return hit;
  let r = 0, g = 0, b = 0;
  const dAz = 1, dEl = 0.5;
  const da = (dAz * Math.PI) / 180, de = (dEl * Math.PI) / 180;
  for (let el = dEl / 2; el < 90; el += dEl) {
    const e = (el * Math.PI) / 180;
    const w = Math.sin(e) * Math.cos(e) * da * de; // cosθ · dω with θ = 90° − el
    for (let az = -180 + dAz / 2; az < 180; az += dAz) {
      const c = environmentRadiance(id, az, el);
      r += c[0] * w; g += c[1] * w; b += c[2] * w;
    }
  }
  const out: RGB = [r, g, b];
  irrCache.set(id, out);
  return out;
}

/**
 * Albedo for a matte floor whose lit radiance (ρ·E/π) matches the environment's own ground
 * radiance, so a ground plane blends into the backdrop (shadow-catcher approximation). Clamped to
 * a physically plausible 0.02…0.85.
 */
export function shadowCatcherAlbedo(id: EnvironmentId): RGB {
  const f = environmentFloorColor(id);
  const E = environmentUpperIrradiance(id);
  return [0, 1, 2].map((i) => Math.min(0.85, Math.max(0.02, (Math.PI * f[i]) / Math.max(E[i], 1e-4)))) as RGB;
}

const texCache = new Map<string, THREE.DataTexture>();

export function getEnvironmentTexture(id: EnvironmentId, height = 256): THREE.DataTexture {
  const key = `${id}|${height}`;
  const hit = texCache.get(key);
  if (hit) return hit;
  const { data, width } = generateEnvironmentPixels(id, height);
  const t = new THREE.DataTexture(data, width, height, THREE.RGBAFormat, THREE.FloatType);
  t.mapping = THREE.EquirectangularReflectionMapping;
  t.colorSpace = THREE.LinearSRGBColorSpace;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearFilter;
  t.wrapS = THREE.RepeatWrapping;
  t.generateMipmaps = false;
  t.needsUpdate = true;
  texCache.set(key, t);
  return t;
}

const thumbCache = new Map<string, string>();

/**
 * Small tone-mapped preview (data URL) of an environment, generated at runtime for the picker.
 * Shows the front half of the panorama (azimuth −90…90°, elevation −45…60°). Browser only.
 */
export function getEnvironmentThumbnail(id: EnvironmentId, w = 96, h = 56): string {
  const key = `${id}|${w}x${h}`;
  const hit = thumbCache.get(key);
  if (hit) return hit;
  if (typeof document === 'undefined') return '';
  const canvas = document.createElement('canvas');
  canvas.width = w; canvas.height = h;
  const ctx = canvas.getContext('2d');
  if (!ctx) return '';
  const img = ctx.createImageData(w, h);
  const tone = (x: number) => {
    const y = x / (1 + x); // Reinhard
    return Math.round(255 * Math.pow(Math.min(1, Math.max(0, y)), 1 / 2.2));
  };
  for (let j = 0; j < h; j++) {
    const el = 60 - (j / (h - 1)) * 105;
    for (let i = 0; i < w; i++) {
      const az = -90 + (i / (w - 1)) * 180;
      const c = environmentRadiance(id, az, el);
      const p = (j * w + i) * 4;
      img.data[p] = tone(c[0]); img.data[p + 1] = tone(c[1]); img.data[p + 2] = tone(c[2]); img.data[p + 3] = 255;
    }
  }
  ctx.putImageData(img, 0, 0);
  const url = canvas.toDataURL('image/png');
  thumbCache.set(key, url);
  return url;
}
