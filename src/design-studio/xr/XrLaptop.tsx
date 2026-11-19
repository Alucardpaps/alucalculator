'use client';

/**
 * Laptop on the workbench: an upright base and a hinged screen (tilted back about its own hinge,
 * so the yaw of the bench never rolls it sideways). The screen looks like a browser with an
 * address bar and says honestly that web pages open in Quest Browser; "Open in browser" ends the
 * immersive session (VR state is kept) and hands the URL to the studio page (xrBrowserHandoff).
 */

import { useEffect, useMemo, useState } from 'react';
import * as THREE from 'three';
import { t12 } from '@/locales/t12';
import { useXrScene } from './xrContext';
import { XR_UI, XrPanel, type XrPanelButton } from './XrCanvasUi';
import { DEFAULT_BROWSER_URL, hostOf, setPendingBrowserUrl } from './xrBrowserHandoff';

const noRaycast = () => null;
const SCREEN_W = 0.42;
const SCREEN_H = 0.27;

const PRESETS = ['https://www.google.com', 'https://www.wikipedia.org', 'https://www.alucalculator.com'];

function drawBrowser(g: CanvasRenderingContext2D, w: number, h: number, url: string, lang: string) {
  g.fillStyle = '#0f141a';
  g.fillRect(0, 0, w, h);
  // tab strip + address bar
  g.fillStyle = '#1c232c';
  g.fillRect(0, 0, w, h * 0.2);
  g.fillStyle = '#2a333e';
  g.beginPath();
  g.roundRect(w * 0.04, h * 0.05, w * 0.92, h * 0.11, h * 0.05);
  g.fill();
  g.fillStyle = XR_UI.ink;
  g.font = `500 ${Math.round(h * 0.055)}px ${XR_UI.font}`;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(url, w * 0.07, h * 0.105);
  // centre: host name and an honest note
  g.textAlign = 'center';
  g.fillStyle = '#ffffff';
  g.font = `700 ${Math.round(h * 0.11)}px ${XR_UI.font}`;
  g.fillText(hostOf(url), w / 2, h * 0.45);
  g.fillStyle = XR_UI.muted;
  g.font = `500 ${Math.round(h * 0.048)}px ${XR_UI.font}`;
  g.fillText(t12(lang, 'Web pages cannot be shown inside VR.'), w / 2, h * 0.62);
  g.fillText(t12(lang, 'Open in browser: VR pauses, your work is kept.'), w / 2, h * 0.7);
  g.fillStyle = XR_UI.cyan;
  g.beginPath();
  g.roundRect(w * 0.3, h * 0.78, w * 0.4, h * 0.12, h * 0.04);
  g.fill();
  g.fillStyle = XR_UI.accentInk;
  g.font = `700 ${Math.round(h * 0.055)}px ${XR_UI.font}`;
  g.fillText(t12(lang, 'Open in browser'), w / 2, h * 0.84);
}

/** tilt: screen lean about the hinge (local X), from roomLayout().laptop.tilt */
export function LaptopBrowser({ position, rotY, tilt }: { position: [number, number, number]; rotY: number; tilt: number }) {
  const ctx = useXrScene();
  const lang = ctx.language;
  const [url, setUrl] = useState(DEFAULT_BROWSER_URL);
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = 1024;
    c.height = Math.round((1024 * SCREEN_H) / SCREEN_W);
    return c;
  }, []);
  const tex = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [canvas]);
  useEffect(() => () => tex.dispose(), [tex]);
  useEffect(() => {
    const g = canvas.getContext('2d');
    if (!g) return;
    drawBrowser(g, canvas.width, canvas.height, url, lang);
    tex.needsUpdate = true;
  }, [canvas, tex, url, lang]);

  const open = () => {
    setPendingBrowserUrl(url);
    void ctx.store.getState().session?.end();
  };
  const buttons: XrPanelButton[] = [
    ...PRESETS.map((p) => ({ label: hostOf(p), active: p === url, onSelect: () => setUrl(p) })),
    { label: t12(lang, 'Open in browser'), span: 3, active: true, onSelect: open },
  ];

  return (
    // yaw only on the outer group: the laptop stays upright on the bench
    <group position={position} rotation={[0, rotY, 0]} name="xr-device:laptop">
      <mesh position={[0, 0.009, 0]} raycast={noRaycast}>
        <boxGeometry args={[SCREEN_W + 0.02, 0.018, 0.3]} />
        <meshStandardMaterial color="#2a313b" roughness={0.5} metalness={0.6} />
      </mesh>
      {/* hinge at the back edge of the base; the screen leans back about it */}
      <group position={[0, 0.018, -0.15]} rotation={[tilt, 0, 0]}>
        <mesh position={[0, SCREEN_H / 2 + 0.01, -0.006]} raycast={noRaycast}>
          <boxGeometry args={[SCREEN_W + 0.02, SCREEN_H + 0.02, 0.01]} />
          <meshStandardMaterial color="#0b0e12" roughness={0.4} metalness={0.5} />
        </mesh>
        <mesh position={[0, SCREEN_H / 2 + 0.01, 0.0005]} raycast={noRaycast} name="xr-laptop-screen">
          <planeGeometry args={[SCREEN_W, SCREEN_H]} />
          <meshBasicMaterial map={tex} toneMapped={false} />
        </mesh>
      </group>
      <XrPanel name="xr-laptop-panel" widthM={0.46} rowHeightM={0.034} cols={3} buttons={buttons} position={[0, 0.06, 0.24]} rotation={[-0.9, 0, 0]} />
    </group>
  );
}
