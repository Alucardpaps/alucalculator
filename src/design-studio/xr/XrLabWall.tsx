'use client';

/**
 * Wall screens with real, readable app data (no decorative shapes). Three titled panels on the back
 * wall, drawn on ONE canvas (three planes pick their third by UV), redrawn every 2 s:
 * 1. Project — assembly tree and the selected part (name, material designation).
 * 2. Last calculation — title, outputs and the schema's verified standards; clock and session time.
 * 3. Reference — ISO 273 clearance holes (excerpt of src/data/machiningStandards.ts) and material
 *    densities from the engineering material catalogue (src/design-studio/materialsEngine.ts).
 * Colours are texture colours (design-system exception for 3D materials).
 */

import { useEffect, useMemo, useRef } from 'react';
import * as THREE from 'three';
import { useFrame } from '@react-three/fiber';
import { useDesignStore } from '@/design-studio/designStore';
import { resolvePartMaterial } from '@/design-studio/partMaterial';
import { ENGINEERING_MATERIALS } from '@/design-studio/materialsEngine';
import { ISO_273_CLEARANCE } from '@/data/machiningStandards';
import { t12 } from '@/locales/t12';
import { useXrUiStore } from './xrUiStore';
import { XR_UI } from './XrCanvasUi';
import { drawFrame } from './xrPanelStyle';
import type { RoomLayout } from './xrMedia';

const P = 768; // one panel = P × P px
const W = P * 3;
const noRaycast = () => null;

function titleBar(g: CanvasRenderingContext2D, title: string, sub?: string) {
  g.fillStyle = 'rgba(34,211,238,0.14)';
  g.fillRect(14, 14, P - 28, 76);
  g.fillStyle = XR_UI.cyan;
  g.font = `700 40px ${XR_UI.font}`;
  g.textBaseline = 'middle';
  g.textAlign = 'left';
  g.fillText(title, 36, 52);
  if (sub) {
    g.textAlign = 'right';
    g.fillStyle = XR_UI.muted;
    g.font = `500 24px ${XR_UI.font}`;
    g.fillText(sub, P - 36, 52);
    g.textAlign = 'left';
  }
}

function clip(s: string, n: number) {
  return s.length > n ? s.slice(0, n - 1) + '…' : s;
}

export function LiveWall({ L, language }: { L: RoomLayout; language: string }) {
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = W;
    c.height = P;
    return c;
  }, []);
  const tex = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    return t;
  }, [canvas]);
  const SIZE = 1.75;
  const geos = useMemo(
    () =>
      [0, 1, 2].map((k) => {
        const g = new THREE.PlaneGeometry(SIZE, SIZE);
        const uv = g.getAttribute('uv') as THREE.BufferAttribute;
        for (let i = 0; i < uv.count; i++) uv.setX(i, (k + uv.getX(i)) / 3);
        return g;
      }),
    [],
  );
  useEffect(() => () => {
    tex.dispose();
    geos.forEach((g) => g.dispose());
  }, [tex, geos]);
  const started = useRef(Date.now());
  const acc = useRef(10);
  const fps = useRef<number[]>([]);
  useEffect(
    () =>
      useXrUiStore.subscribe((s, p) => {
        if (s.stats === p.stats) return;
        fps.current.push(s.stats.fps);
        if (fps.current.length > 120) fps.current.shift();
      }),
    [],
  );
  const refRows = useMemo(() => ISO_273_CLEARANCE.filter((r) => ['M3', 'M4', 'M5', 'M6', 'M8', 'M10', 'M12', 'M16', 'M20'].includes(r.size)), []);
  const densities = useMemo(() => ENGINEERING_MATERIALS.slice(0, 7).map((m) => ({ name: m.name, rho: m.density })), []);

  useFrame((_, dt) => {
    acc.current += dt;
    if (acc.current < 2) return;
    acc.current = 0;
    const g = canvas.getContext('2d');
    if (!g) return;
    const ds = useDesignStore.getState();
    const ui = useXrUiStore.getState();
    g.clearRect(0, 0, W, P);

    // 1 — project
    g.save();
    drawFrame(g, P - 10, P, false, 0.012);
    titleBar(g, t12(language, 'Project'), `${ds.parts.length} ${t12(language, 'parts')}`);
    const sel = ds.selectedId;
    g.font = `500 28px ${XR_UI.font}`;
    ds.parts.slice(0, 13).forEach((p, i) => {
      const y = 132 + i * 40;
      const isSel = p.id === sel;
      if (isSel) {
        g.fillStyle = 'rgba(34,211,238,0.2)';
        g.fillRect(26, y - 18, P - 62, 36);
      }
      g.fillStyle = isSel ? '#ffffff' : XR_UI.ink;
      g.font = `${isSel ? 700 : 500} 28px ${XR_UI.font}`;
      g.fillText(`${p.subAssemblyId ? '   └ ' : '▪ '}${clip(p.name, 38)}`, 36, y);
    });
    if (ds.parts.length > 13) {
      g.fillStyle = XR_UI.muted;
      g.fillText(`+ ${ds.parts.length - 13}`, 36, 132 + 13 * 40);
    }
    const selPart = sel ? ds.parts.find((p) => p.id === sel) : undefined;
    g.fillStyle = 'rgba(120,200,220,0.25)';
    g.fillRect(26, P - 150, P - 62, 2);
    g.fillStyle = XR_UI.cyan;
    g.font = `700 28px ${XR_UI.font}`;
    g.fillText(t12(language, 'Selected'), 36, P - 115);
    g.fillStyle = XR_UI.ink;
    g.font = `500 26px ${XR_UI.font}`;
    if (selPart) {
      const spec = resolvePartMaterial(selPart);
      g.fillText(clip(selPart.name, 44), 36, P - 78);
      g.fillStyle = XR_UI.muted;
      g.fillText(clip(spec.source === 'default' ? t12(language, 'not assigned') : spec.designation, 48), 36, P - 42);
    } else {
      g.fillStyle = XR_UI.muted;
      g.fillText(t12(language, 'No part selected'), 36, P - 78);
    }
    g.restore();

    // 2 — last calculation + clock / session
    g.save();
    g.translate(P, 0);
    drawFrame(g, P - 10, P, false, 0.012);
    const now = new Date();
    const pad = (n: number) => String(n).padStart(2, '0');
    titleBar(g, t12(language, 'Last calculation'), `${pad(now.getHours())}:${pad(now.getMinutes())}`);
    const lc = ui.lastCalc;
    if (lc) {
      g.fillStyle = '#ffffff';
      g.font = `700 30px ${XR_UI.font}`;
      g.fillText(clip(lc.title, 40), 36, 134);
      lc.lines.slice(0, 6).forEach((ln, i) => {
        g.fillStyle = ln.warn ? XR_UI.warn : XR_UI.ink;
        g.font = `500 27px ${XR_UI.font}`;
        g.fillText(clip(ln.text, 46), 36, 182 + i * 40);
      });
      if (lc.standards?.length) {
        g.fillStyle = XR_UI.muted;
        g.font = `500 22px ${XR_UI.font}`;
        g.fillText(clip(`${t12(language, 'Cited standards')}: ${lc.standards.join(', ')}`, 60), 36, 182 + 6 * 40 + 10);
      }
    } else {
      g.fillStyle = XR_UI.muted;
      g.font = `500 26px ${XR_UI.font}`;
      g.fillText(clip(t12(language, 'Open a calculator at a workstation: its result appears here.'), 56), 36, 134);
    }
    const mins = Math.floor((Date.now() - started.current) / 60000);
    g.fillStyle = 'rgba(120,200,220,0.25)';
    g.fillRect(26, P - 150, P - 62, 2);
    g.fillStyle = XR_UI.cyan;
    g.font = `700 28px ${XR_UI.font}`;
    g.fillText(t12(language, 'Session'), 36, P - 115);
    g.fillStyle = XR_UI.ink;
    g.font = `500 26px ${XR_UI.font}`;
    const h = fps.current;
    const avg = h.length ? Math.round(h.reduce((a, b) => a + b, 0) / h.length) : 0;
    g.fillText(`${mins} min · ${avg ? `${avg} fps` : '—'}`, 36, P - 78);
    g.restore();

    // 3 — reference
    g.save();
    g.translate(2 * P, 0);
    drawFrame(g, P - 10, P, false, 0.012);
    titleBar(g, t12(language, 'Quick reference'), 'ISO 273 · ρ');
    g.fillStyle = XR_UI.cyan;
    g.font = `700 26px ${XR_UI.font}`;
    g.fillText(t12(language, 'Clearance holes (ISO 273), mm'), 36, 128);
    const cols = [36, 190, 340, 500];
    g.fillStyle = XR_UI.muted;
    g.font = `600 24px ${XR_UI.font}`;
    [t12(language, 'Thread size'), t12(language, 'fine'), t12(language, 'medium'), t12(language, 'coarse')].forEach((s, i) => g.fillText(s, cols[i], 166));
    g.font = `500 26px ${XR_UI.font}`;
    refRows.forEach((r, i) => {
      const y = 202 + i * 32;
      g.fillStyle = XR_UI.ink;
      [r.size, r.fine.toFixed(1), r.normal.toFixed(1), r.coarse.toFixed(1)].forEach((s, k) => g.fillText(s, cols[k], y));
    });
    const y0 = 202 + refRows.length * 32 + 26;
    g.fillStyle = XR_UI.cyan;
    g.font = `700 26px ${XR_UI.font}`;
    g.fillText(t12(language, 'Density, g/cm³'), 36, y0);
    g.font = `500 24px ${XR_UI.font}`;
    densities.slice(0, Math.max(0, Math.floor((P - y0 - 30) / 30))).forEach((m, i) => {
      g.fillStyle = XR_UI.ink;
      g.fillText(clip(m.name, 34), 36, y0 + 38 + i * 30);
      g.textAlign = 'right';
      g.fillText(m.rho.toFixed(2), P - 46, y0 + 38 + i * 30);
      g.textAlign = 'left';
    });
    g.restore();
    tex.needsUpdate = true;
  });

  // three screens side by side on the calculator wing's back wall (roomLayout().liveWall)
  const pose = L.liveWall;
  return (
    <group name="xr-live-wall" position={[pose.x, pose.y, pose.z]} rotation={[0, pose.rotY, 0]}>
      {[-1.95, 0, 1.95].map((x, k) => (
        <mesh key={k} geometry={geos[k]} position={[x, 0, 0]} raycast={noRaycast}>
          <meshBasicMaterial map={tex} transparent toneMapped={false} />
        </mesh>
      ))}
    </group>
  );
}
