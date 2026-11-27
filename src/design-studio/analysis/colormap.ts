/**
 * Result colour maps (data-visualisation colours, allowed outside the UI token rule).
 * Turbo: polynomial fit by A. Mikhailov (Google AI, 2019), a perceptually smoother rainbow
 * that keeps the blue → red convention engineers expect from FEA contour plots.
 */

import * as THREE from 'three';

export function turbo(t: number): [number, number, number] {
  const x = Math.max(0, Math.min(1, t));
  const r = 0.13572138 + x * (4.6153926 + x * (-42.66032258 + x * (132.13108234 + x * (-152.94239396 + x * 59.28637943))));
  const g = 0.09140261 + x * (2.19418839 + x * (4.84296658 + x * (-14.18503333 + x * (4.27729857 + x * 2.82956604))));
  const b = 0.1066733 + x * (12.64194608 + x * (-60.58204836 + x * (110.36276771 + x * (-89.90310912 + x * 27.34824973))));
  return [Math.max(0, Math.min(1, r)), Math.max(0, Math.min(1, g)), Math.max(0, Math.min(1, b))];
}

/** colour of t for `bands` discrete bands (0 = smooth) */
export function bandColor(t: number, bands: number): [number, number, number] {
  if (bands <= 0) return turbo(t);
  const b = Math.min(bands - 1, Math.floor(t * bands));
  return turbo((b + 0.5) / bands);
}

export function makeColormapTexture(bands: number): THREE.DataTexture {
  const W = 256;
  const data = new Uint8Array(W * 4);
  for (let i = 0; i < W; i++) {
    const [r, g, b] = bandColor((i + 0.5) / W, bands);
    data[i * 4] = Math.round(r * 255); data[i * 4 + 1] = Math.round(g * 255); data[i * 4 + 2] = Math.round(b * 255); data[i * 4 + 3] = 255;
  }
  const tex = new THREE.DataTexture(data, W, 1, THREE.RGBAFormat);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.magFilter = bands > 0 ? THREE.NearestFilter : THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.wrapS = THREE.ClampToEdgeWrapping;
  tex.needsUpdate = true;
  return tex;
}

/** CSS gradient for the legend (top = max). */
export function legendGradient(bands: number, invert = false): string {
  const stops: string[] = [];
  const n = bands > 0 ? bands : 24;
  for (let i = 0; i < n; i++) {
    const t0 = i / n, t1 = (i + 1) / n;
    const tc = bands > 0 ? (i + 0.5) / n : t0;
    const [r, g, b] = turbo(invert ? 1 - tc : tc);
    const c = `rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)})`;
    if (bands > 0) stops.push(`${c} ${(t0 * 100).toFixed(2)}%`, `${c} ${(t1 * 100).toFixed(2)}%`);
    else stops.push(`${c} ${(t0 * 100).toFixed(2)}%`);
  }
  if (bands <= 0) { const [r, g, b] = turbo(invert ? 0 : 1); stops.push(`rgb(${Math.round(r * 255)},${Math.round(g * 255)},${Math.round(b * 255)}) 100%`); }
  return `linear-gradient(to top, ${stops.join(', ')})`;
}
