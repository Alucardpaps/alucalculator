'use client';

/**
 * 3D UI for VR drawn on canvas textures (drei <Text> is forbidden: it fetches fonts).
 * A whole panel — title, text lines and a button grid — is ONE plane with ONE texture, so a menu
 * costs one draw call; clicks are resolved from the hit UV. Fonts are the device's system fonts.
 * Colours here are Three.js texture colours (design-system exception for 3D materials), chosen to
 * match the Instrument graphite theme.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { pressFeedback } from './xrFeedback';

export const XR_UI = {
  bg: '#12161c',
  bg2: '#1c222b',
  bg3: '#2a323d',
  line: '#3a4452',
  ink: '#e8ebf0',
  muted: '#9aa4b2',
  cyan: '#22d3ee',
  accentInk: '#06131a',
  warn: '#f5b041',
  bad: '#f87171',
  ok: '#4ade80',
  font: 'system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif',
};

export interface XrPanelButton {
  label: string;
  active?: boolean;
  disabled?: boolean;
  /** Spans this many grid cells (default 1). */
  span?: number;
  /** Plain text cell (label / value), not a button: no box, not pressable. */
  info?: boolean;
  tone?: 'ink' | 'muted' | 'warn' | 'bad' | 'ok' | 'cyan';
  onSelect?: () => void;
}

export interface XrPanelLine {
  text: string;
  tone?: 'ink' | 'muted' | 'warn' | 'bad' | 'ok' | 'cyan';
  bold?: boolean;
}

interface Layout {
  wPx: number;
  hPx: number;
  pad: number;
  titleH: number;
  lineH: number;
  cellH: number;
  cellW: number;
  gap: number;
  gridTop: number;
  cells: { x: number; y: number; w: number; h: number; index: number }[];
}

function layoutPanel(widthM: number, pxPerM: number, cols: number, buttons: XrPanelButton[], lines: number, hasTitle: boolean, rowHeightM: number): Layout {
  const wPx = Math.round(widthM * pxPerM);
  const pad = Math.round(wPx * 0.035);
  const gap = Math.round(wPx * 0.02);
  const titleH = hasTitle ? Math.round(rowHeightM * pxPerM * 0.8) : 0;
  const lineH = Math.round(rowHeightM * pxPerM * 0.62);
  const cellH = Math.round(rowHeightM * pxPerM);
  const cellW = (wPx - pad * 2 - gap * (cols - 1)) / cols;
  const gridTop = pad + titleH + lines * lineH + (lines > 0 || hasTitle ? gap : 0);
  const cells: Layout['cells'] = [];
  let col = 0;
  let row = 0;
  buttons.forEach((b, index) => {
    const span = Math.min(cols, Math.max(1, b.span ?? 1));
    if (col + span > cols) {
      col = 0;
      row++;
    }
    cells.push({ x: pad + col * (cellW + gap), y: gridTop + row * (cellH + gap), w: cellW * span + gap * (span - 1), h: cellH, index });
    col += span;
    if (col >= cols) {
      col = 0;
      row++;
    }
  });
  const rows = buttons.length === 0 ? 0 : row + (col > 0 ? 1 : 0);
  const hPx = Math.round(gridTop + rows * cellH + Math.max(0, rows - 1) * gap + pad);
  return { wPx, hPx, pad, titleH, lineH, cellH, cellW, gap, gridTop, cells };
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + w, y, x + w, y + h, r);
  ctx.arcTo(x + w, y + h, x, y + h, r);
  ctx.arcTo(x, y + h, x, y, r);
  ctx.arcTo(x, y, x + w, y, r);
  ctx.closePath();
}

/** Writes text, shrinking the font until it fits maxW; long text is cut with "…". */
function fitText(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, maxW: number, sizePx: number, weight: string, align: CanvasTextAlign) {
  let size = sizePx;
  ctx.textAlign = align;
  ctx.font = `${weight} ${size}px ${XR_UI.font}`;
  while (ctx.measureText(text).width > maxW && size > sizePx * 0.6) {
    size -= 1;
    ctx.font = `${weight} ${size}px ${XR_UI.font}`;
  }
  let t = text;
  if (ctx.measureText(t).width > maxW) {
    while (t.length > 1 && ctx.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    t += '…';
  }
  ctx.fillText(t, x, y);
}

const TONE: Record<NonNullable<XrPanelLine['tone']>, string> = {
  ink: XR_UI.ink,
  muted: XR_UI.muted,
  warn: XR_UI.warn,
  bad: XR_UI.bad,
  ok: XR_UI.ok,
  cyan: XR_UI.cyan,
};

function usePanelTexture(L: Layout, draw: (ctx: CanvasRenderingContext2D) => void, key: string) {
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    return c;
  }, []);
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 4;
    t.generateMipmaps = true;
    t.minFilter = THREE.LinearMipmapLinearFilter;
    return t;
  }, [canvas]);
  useEffect(() => () => texture.dispose(), [texture]);
  // redraw only when the visible content changes (key), never per frame
  useMemo(() => {
    canvas.width = L.wPx;
    canvas.height = L.hPx;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    draw(ctx);
    texture.needsUpdate = true;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, L.wPx, L.hPx]);
  return texture;
}

export interface XrPanelProps {
  widthM: number;
  title?: string;
  lines?: XrPanelLine[];
  buttons?: XrPanelButton[];
  cols?: number;
  rowHeightM?: number;
  pxPerM?: number;
  position?: [number, number, number];
  rotation?: [number, number, number];
  name?: string;
}

/** Title + text lines + button grid on one plane. Button clicks come from the hit UV. */
export function XrPanel({ widthM, title, lines = [], buttons = [], cols = 2, rowHeightM = 0.03, pxPerM = 3200, position, rotation, name }: XrPanelProps) {
  const [hover, setHover] = useState(-1);
  const pressed = useRef<{ pointerId: number; index: number } | null>(null);
  const [pressedIdx, setPressedIdx] = useState(-1);
  const L = useMemo(() => layoutPanel(widthM, pxPerM, cols, buttons, lines.length, !!title, rowHeightM), [widthM, pxPerM, cols, buttons, lines.length, title, rowHeightM]);
  const heightM = L.hPx / pxPerM;
  const key = JSON.stringify([title, lines, buttons.map((b) => [b.label, b.active, b.disabled, b.span, b.info, b.tone]), hover, pressedIdx, cols]);
  const texture = usePanelTexture(
    L,
    (ctx) => {
      ctx.fillStyle = XR_UI.bg;
      roundRect(ctx, 0, 0, L.wPx, L.hPx, L.pad * 0.6);
      ctx.fill();
      ctx.strokeStyle = XR_UI.line;
      ctx.lineWidth = Math.max(2, L.wPx * 0.004);
      ctx.stroke();
      ctx.textBaseline = 'middle';
      let y = L.pad;
      if (title) {
        ctx.fillStyle = XR_UI.cyan;
        fitText(ctx, title, L.pad, y + L.titleH / 2, L.wPx - L.pad * 2, L.titleH * 0.62, '700', 'left');
        y += L.titleH;
      }
      for (const ln of lines) {
        ctx.fillStyle = TONE[ln.tone ?? 'ink'];
        fitText(ctx, ln.text, L.pad, y + L.lineH / 2, L.wPx - L.pad * 2, L.lineH * 0.7, ln.bold ? '700' : '500', 'left');
        y += L.lineH;
      }
      for (const c of L.cells) {
        const b = buttons[c.index];
        if (b.info) {
          ctx.fillStyle = TONE[b.tone ?? 'ink'];
          fitText(ctx, b.label, c.x + 6, c.y + c.h / 2, c.w - 12, c.h * 0.4, '500', 'left');
          continue;
        }
        const isHover = hover === c.index && !b.disabled;
        // pressed: drawn sunk (inset, darker) for the poke / trigger feedback
        const sunk = pressedIdx === c.index && !b.disabled ? Math.max(3, c.h * 0.06) : 0;
        ctx.fillStyle = sunk ? XR_UI.bg : b.active ? XR_UI.cyan : isHover ? XR_UI.bg3 : XR_UI.bg2;
        roundRect(ctx, c.x + sunk, c.y + sunk, c.w - 2 * sunk, c.h - 2 * sunk, Math.min(c.h * 0.22, 14));
        ctx.fill();
        ctx.strokeStyle = isHover ? XR_UI.cyan : XR_UI.line;
        ctx.lineWidth = Math.max(2, L.wPx * 0.003);
        ctx.stroke();
        ctx.fillStyle = b.disabled ? XR_UI.muted : b.active ? XR_UI.accentInk : XR_UI.ink;
        fitText(ctx, b.label, c.x + c.w / 2, c.y + c.h / 2 + sunk * 0.5, c.w * 0.9, c.h * 0.42, '600', 'center');
      }
    },
    key,
  );
  const geometry = useMemo(() => new THREE.PlaneGeometry(widthM, heightM), [widthM, heightM]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const hit = (e: ThreeEvent<PointerEvent | MouseEvent>): number => {
    const uv = e.uv;
    if (!uv) return -1;
    const px = uv.x * L.wPx;
    const py = (1 - uv.y) * L.hPx;
    const c = L.cells.find((k) => px >= k.x && px <= k.x + k.w && py >= k.y && py <= k.y + k.h);
    return c ? c.index : -1;
  };

  return (
    <mesh
      name={name}
      geometry={geometry}
      position={position}
      rotation={rotation}
      // panels are pressed with the ray, never grabbed
      pointerEventsType={{ deny: 'grab' }}
      onPointerMove={(e) => {
        e.stopPropagation();
        const i = hit(e);
        if (i !== hover) setHover(i);
      }}
      onPointerLeave={() => {
        setHover(-1);
        pressed.current = null;
        setPressedIdx(-1);
      }}
      // trigger down + up on the same button = press. Not onClick: its 300 ms click threshold drops
      // the slower trigger pulls that are normal with VR controllers.
      onPointerDown={(e) => {
        e.stopPropagation();
        const i = hit(e);
        pressed.current = { pointerId: e.pointerId, index: i };
        setPressedIdx(i);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const p = pressed.current;
        pressed.current = null;
        setPressedIdx(-1);
        if (!p || p.pointerId !== e.pointerId) return;
        const i = hit(e);
        const b = i >= 0 && i === p.index ? buttons[i] : undefined;
        if (b && !b.disabled && !b.info) {
          pressFeedback();
          b.onSelect?.();
        }
      }}
    >
      <meshBasicMaterial map={texture} toneMapped={false} transparent />
    </mesh>
  );
}

/** Text-only label (no interaction). Faces the camera when billboard is set. */
export function XrLabel({ lines, widthM = 0.22, rowHeightM = 0.028, position, billboardRef }: {
  lines: XrPanelLine[];
  widthM?: number;
  rowHeightM?: number;
  position?: [number, number, number];
  billboardRef?: React.Ref<THREE.Mesh>;
}) {
  const pxPerM = 2600;
  const L = useMemo(() => layoutPanel(widthM, pxPerM, 1, [], lines.length, false, rowHeightM), [widthM, lines.length, rowHeightM]);
  const heightM = L.hPx / pxPerM;
  const texture = usePanelTexture(
    L,
    (ctx) => {
      ctx.fillStyle = XR_UI.bg;
      roundRect(ctx, 0, 0, L.wPx, L.hPx, L.pad * 0.6);
      ctx.fill();
      ctx.strokeStyle = XR_UI.cyan;
      ctx.lineWidth = Math.max(2, L.wPx * 0.006);
      ctx.stroke();
      ctx.textBaseline = 'middle';
      let y = L.pad;
      for (const ln of lines) {
        ctx.fillStyle = TONE[ln.tone ?? 'ink'];
        fitText(ctx, ln.text, L.pad, y + L.lineH / 2, L.wPx - L.pad * 2, L.lineH * 0.72, ln.bold ? '700' : '500', 'left');
        y += L.lineH;
      }
    },
    JSON.stringify(lines),
  );
  const geometry = useMemo(() => new THREE.PlaneGeometry(widthM, heightM), [widthM, heightM]);
  useEffect(() => () => geometry.dispose(), [geometry]);
  const noRaycast = useRef(() => null).current;
  return (
    <mesh ref={billboardRef} geometry={geometry} position={position} raycast={noRaycast} renderOrder={20}>
      <meshBasicMaterial map={texture} toneMapped={false} transparent depthTest={false} />
    </mesh>
  );
}
