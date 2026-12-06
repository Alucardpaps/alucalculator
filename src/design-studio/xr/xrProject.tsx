'use client';

/**
 * Save / open / screenshot from inside VR, on top of the existing 3D-studio file layer
 * (fileio/studioFileActions: .aluproj format). Desktop save dialogs are invisible in a headset, so VR
 * saves as a download (Quest Browser: Downloads). Opening uses the existing opener; the "replace the
 * current scene?" question is asked in VR (palette) instead of window.confirm.
 *
 * Screenshot: one extra mono render of the scene from the head pose into an off-screen target
 * (XR rendering paused for that call), read back and downloaded as PNG. Taken inside the frame loop,
 * before the normal XR render, so the headset image is not disturbed.
 */

import * as THREE from 'three';
import { useFrame, useThree } from '@react-three/fiber';
import { buildProjectFromStore, openStudioFileFromBlob, pickStudioFileFromDisk, describeStudioFileError } from '@/design-studio/fileio/studioFileActions';
import { STUDIO_FILE_EXTENSIONS, stringifyStudioFile } from '@/design-studio/fileio/studioFile';

function download(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

function stamp(d = new Date()): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}-${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

/** File-name-safe base (same idea as the desktop saver). */
export function safeBase(name: string): string {
  const s = name.replace(/[\\/:*?"<>|]+/g, '_').replace(/\s+/g, ' ').trim().slice(0, 80);
  return s || 'project';
}

export type VrResult = { ok: true; text: string } | { ok: false; error: { en: string; tr: string } | string };

/** Saves the whole project as a .aluproj download. */
export async function vrSaveProject(): Promise<VrResult> {
  try {
    const file = await buildProjectFromStore();
    const name = `${safeBase(file.name)}${STUDIO_FILE_EXTENSIONS[file.kind]}`;
    download(new Blob([stringifyStudioFile(file)], { type: 'application/json' }), name);
    return { ok: true, text: name };
  } catch (e) {
    return { ok: false, error: describeStudioFileError(e) };
  }
}

/** File chosen in VR, waiting for the in-VR "replace the scene?" answer. */
let pending: File | null = null;
export const pendingOpen = () => pending;
export const clearPendingOpen = () => void (pending = null);

/** Opens the system file picker (may not appear inside every headset browser). */
export async function vrPickProject(): Promise<File | null> {
  pending = await pickStudioFileFromDisk();
  return pending;
}

/** Opens the pending file after the user confirmed in VR. */
export async function vrOpenPending(): Promise<VrResult> {
  const f = pending;
  pending = null;
  if (!f) return { ok: false, error: 'no file' };
  try {
    const res = await openStudioFileFromBlob(f, { confirmReplace: () => true });
    if (res.status !== 'opened') return { ok: false, error: 'cancelled' };
    return { ok: true, text: res.name ?? f.name };
  } catch (e) {
    return { ok: false, error: describeStudioFileError(e) };
  }
}

// ─── screenshot ──────────────────────────────────────────────────────────────

export const SHOT_W = 1600;
export const SHOT_H = 1000;

type ShotRequest = { resolve: (name: string) => void; reject: (e: unknown) => void; deliver?: (blob: Blob) => void };
let request: ShotRequest | null = null;

/** Asks the next frame for a screenshot; resolves with the downloaded file name. */
export function requestScreenshot(): Promise<string> {
  return new Promise((resolve, reject) => {
    if (request) return reject(new Error('busy'));
    request = { resolve, reject };
  });
}

/** Same screenshot, but handed back as a PNG Blob instead of being downloaded (pin it to the sketch wall). */
export function requestScreenshotBlob(): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (request) return reject(new Error('busy'));
    request = { resolve: () => {}, reject, deliver: resolve };
  });
}

/** Flips rows (GL reads bottom-up) into an RGBA buffer for ImageData. */
export function flipRows(src: Uint8Array, w: number, h: number): Uint8ClampedArray<ArrayBuffer> {
  const out = new Uint8ClampedArray(new ArrayBuffer(w * h * 4));
  const row = w * 4;
  for (let y = 0; y < h; y++) out.set(src.subarray((h - 1 - y) * row, (h - y) * row), y * row);
  return out;
}

/** Mount once in the XR scene: serves screenshot requests inside the frame loop. */
export function ScreenshotService() {
  const gl = useThree((s) => s.gl);
  const scene = useThree((s) => s.scene);
  useFrame(() => {
    const req = request;
    if (!req) return;
    request = null;
    let rt: THREE.WebGLRenderTarget | null = null;
    const prevTarget = gl.getRenderTarget();
    const xrWas = gl.xr.enabled;
    try {
      const head = gl.xr.isPresenting ? gl.xr.getCamera() : null;
      const cam = new THREE.PerspectiveCamera(75, SHOT_W / SHOT_H, 0.02, 300);
      if (head) head.matrixWorld.decompose(cam.position, cam.quaternion, cam.scale);
      cam.scale.set(1, 1, 1);
      cam.updateMatrixWorld(true);
      rt = new THREE.WebGLRenderTarget(SHOT_W, SHOT_H, { samples: 4 });
      rt.texture.colorSpace = THREE.SRGBColorSpace;
      gl.xr.enabled = false;
      gl.setRenderTarget(rt);
      gl.clear();
      gl.render(scene, cam);
      const px = new Uint8Array(SHOT_W * SHOT_H * 4);
      gl.readRenderTargetPixels(rt, 0, 0, SHOT_W, SHOT_H, px);
      const canvas = document.createElement('canvas');
      canvas.width = SHOT_W;
      canvas.height = SHOT_H;
      const g = canvas.getContext('2d');
      if (!g) throw new Error('no 2d context');
      g.putImageData(new ImageData(flipRows(px, SHOT_W, SHOT_H), SHOT_W, SHOT_H), 0, 0);
      const name = `alucad-vr-${stamp()}.png`;
      canvas.toBlob((blob) => {
        if (!blob) return req.reject(new Error('encode failed'));
        if (req.deliver) req.deliver(blob);
        else {
          download(blob, name);
          req.resolve(name);
        }
      }, 'image/png');
    } catch (e) {
      req.reject(e);
    } finally {
      gl.xr.enabled = xrWas;
      gl.setRenderTarget(prevTarget);
      rt?.dispose();
    }
  });
  return null;
}
