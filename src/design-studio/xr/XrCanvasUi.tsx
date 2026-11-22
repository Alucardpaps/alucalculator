'use client';

/**
 * 3D UI for VR drawn on canvas textures (drei <Text> is forbidden: it fetches fonts).
 * A whole panel — title, text lines and a grid of keys / readouts — is ONE plane with ONE texture,
 * so a menu costs one draw call; clicks are resolved from the hit UV. Fonts are the device's system
 * fonts. The look ("precision instrument": machined bezel, physical keys, LEDs, DRO readouts) lives in
 * xrPanelStyle.ts; layout and cell kinds in xrPanelLayout.ts.
 *
 * Feedback without per-frame work: the texture is redrawn only when the visible state changes
 * (content, hovered key, pressed key). A press stays drawn sunk for at least PRESS_HOLD_MS so a quick
 * trigger tap is still seen to travel.
 */

import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import type { ThreeEvent } from '@react-three/fiber';
import { pressFeedback } from './xrFeedback';
import { XrSceneContext } from './xrContext';
import { drawIcon } from './xrIcons';
import {
  XR_TONE,
  XR_TYPE,
  XR_UI,
  XR_MIN_STROKE,
  drawFrame,
  drawHeading,
  drawKey,
  drawReadout,
  drawSlider,
  fitText,
  keyInk,
  ledInset,
  splitLabelUnit,
  splitValueUnit,
  trackFraction,
  detentAt,
  type KeyState,
  type Rect,
} from './xrPanelStyle';
import { inferCellKind, isInteractive, layoutPanel, lineKind, parseLegend, type Layout, type XrCellKind, type XrPanelButton, type XrPanelLine } from './xrPanelLayout';

export { XR_UI } from './xrPanelStyle';
export type { XrPanelButton, XrPanelLine, XrCellKind } from './xrPanelLayout';

/** Minimum time a pressed key is drawn sunk (ms). */
const PRESS_HOLD_MS = 120;

function usePanelTexture(L: Layout, draw: (ctx: CanvasRenderingContext2D) => void, key: string) {
  const canvas = useMemo(() => document.createElement('canvas'), []);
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

/** Key legend: icons (◀ ▶ − + ⌫ ✓ …) and text, centred in the cap face (right of the LED). */
function drawLegend(ctx: CanvasRenderingContext2D, face: Rect, b: XrPanelButton, s: KeyState) {
  const { icons, text, iconAfter } = parseLegend(b.label, b.icon);
  const inset = ledInset(face, s);
  const area = { x: face.x + inset, w: face.w - inset };
  const cy = face.y + face.h / 2;
  const color = keyInk(s);
  const iconSize = Math.round(face.h * 0.46);
  const iconGap = iconSize * 0.12;
  const iconsW = icons.length ? icons.length * iconSize + (icons.length - 1) * iconGap : 0;
  ctx.fillStyle = color;
  ctx.textBaseline = 'middle';
  // single characters and numbers (keypad, keyboard, "−10×") are set in the monospace face
  const short = text.length <= 2 || /^[-+−]?[\d.,]+\s*[×%]?$/.test(text);
  const family = short ? XR_UI.mono : XR_UI.font;
  const size = face.h * (short ? XR_TYPE.value : XR_TYPE.key);
  const weight = short ? '500' : '600';
  let textW = 0;
  if (text) {
    ctx.font = `${weight} ${size}px ${family}`;
    textW = Math.min(ctx.measureText(text).width, area.w * 0.9 - iconsW - (icons.length ? iconSize * 0.35 : 0));
  }
  const sep = icons.length && text ? iconSize * 0.35 : 0;
  const total = iconsW + sep + textW;
  let x = area.x + (area.w - total) / 2;
  const drawIcons = () => {
    icons.forEach((ic, i) => drawIcon(ctx, ic, x + iconSize / 2 + i * (iconSize + iconGap), cy, iconSize, color));
    x += iconsW + sep;
  };
  if (!iconAfter) drawIcons();
  if (text) {
    fitText(ctx, text, x, cy, Math.max(textW, 8), size, weight, 'left', family);
    x += textW + sep;
  }
  if (iconAfter) drawIcons();
}

function drawCell(ctx: CanvasRenderingContext2D, c: Layout['cells'][number], b: XrPanelButton, kind: XrCellKind, s: KeyState, lang: string | undefined, L: Layout) {
  const r: Rect = { x: c.x, y: c.y, w: c.w, h: c.h };
  switch (kind) {
    case 'text': {
      if (!b.label.trim()) return;
      ctx.fillStyle = XR_TONE[b.tone ?? 'muted'];
      ctx.textBaseline = 'middle';
      fitText(ctx, b.label, c.x + c.w / 2, c.y + c.h / 2, c.w - 12, c.h * XR_TYPE.unit * 1.25, '500', 'center', XR_UI.mono);
      return;
    }
    case 'heading': {
      drawHeading(ctx, b.label, c.x, c.y + c.h * 0.58, c.w, L.cellH * XR_TYPE.heading, lang);
      return;
    }
    case 'label': {
      // field label in its own case: engineering symbols (σx, ν, d₁) must never be upper-cased.
      // A bracketed unit "[mm]" is set apart in mono, in the unit weight.
      const { label, unit } = splitLabelUnit(b.label);
      const u = b.unit ?? unit;
      ctx.textBaseline = 'middle';
      const cy = c.y + c.h / 2;
      const size = c.h * XR_TYPE.label;
      ctx.fillStyle = b.tone && b.tone !== 'ink' ? XR_TONE[b.tone] : XR_UI.alu;
      const tw = fitText(ctx, label, c.x + L.gap * 0.25, cy, c.w - L.gap * 0.5 - (u ? size * 4 : 0), size, '550', 'left', XR_UI.font, 0.01);
      if (u) {
        ctx.fillStyle = XR_UI.muted;
        fitText(ctx, u, c.x + L.gap * 0.25 + tw + size * 0.6, cy, size * 3.6, c.h * XR_TYPE.unit, '500', 'left', XR_UI.mono);
      }
      return;
    }
    case 'readout': {
      const tone = b.info ? (b.tone === 'cyan' ? XR_UI.ink : XR_TONE[b.tone ?? 'ink']) : s.active ? XR_UI.cyan : XR_UI.ink;
      drawReadout(ctx, r, b.label, { tone, unit: b.unit, hover: s.hover, pressed: s.pressed, active: s.active });
      return;
    }
    case 'slider': {
      const d = b.detents ?? { count: 2, index: b.active ? 1 : 0 };
      const text = b.unit ? `${b.label} ${b.unit}` : b.label;
      drawSlider(ctx, r, d.count, d.index, text, s);
      return;
    }
    case 'toggle':
    case 'key': {
      const face = drawKey(ctx, r, { ...s, led: kind === 'toggle' || s.led });
      drawLegend(ctx, face, b, { ...s, led: kind === 'toggle' || s.led });
      return;
    }
  }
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

/** Title + text lines + cell grid on one plane. Presses come from the hit UV. */
export function XrPanel({ widthM, title, lines = [], buttons = [], cols = 2, rowHeightM = 0.03, pxPerM = 3200, position, rotation, name }: XrPanelProps) {
  const lang = useContext(XrSceneContext)?.language;
  const [hover, setHover] = useState(-1);
  const pressed = useRef<{ pointerId: number; index: number; at: number } | null>(null);
  const [pressedIdx, setPressedIdx] = useState(-1);
  const releaseTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => {
    if (releaseTimer.current) clearTimeout(releaseTimer.current);
  }, []);
  const kinds = useMemo(() => buttons.map((b) => inferCellKind(b, cols)), [buttons, cols]);
  const lineSig = JSON.stringify(lines.map((l) => lineKind(l)));
  const L = useMemo(
    () => layoutPanel(widthM, pxPerM, cols, buttons, lines, !!title, rowHeightM),
    // the layout depends on line kinds only, not their text
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [widthM, pxPerM, cols, buttons, lineSig, title, rowHeightM],
  );
  const heightM = L.hPx / pxPerM;
  const key = JSON.stringify([
    title,
    lines,
    buttons.map((b) => [b.label, b.active, b.disabled, b.span, b.info, b.tone, b.kind, b.unit, b.icon, b.detents]),
    hover,
    pressedIdx,
    cols,
    lang,
  ]);
  const texture = usePanelTexture(
    L,
    (ctx) => {
      drawFrame(ctx, L.wPx, L.hPx, false, 0.012);
      ctx.textBaseline = 'middle';
      const inner = L.wPx - L.pad * 2;
      if (title) {
        // title strip: the panel's name plate, a hairline rule and a short accent index mark
        ctx.fillStyle = XR_UI.ink;
        fitText(ctx, title, L.pad, L.pad + L.titleH * 0.46, inner, L.titleH * 0.56, '650', 'left');
        const ry = Math.round(L.pad + L.titleH - XR_MIN_STROKE);
        ctx.fillStyle = XR_UI.line;
        ctx.fillRect(L.pad, ry, inner, XR_MIN_STROKE);
        ctx.fillStyle = XR_UI.cyan;
        ctx.fillRect(L.pad, ry - 1, Math.round(L.titleH * 1.2), XR_MIN_STROKE + 2);
      }
      lines.forEach((ln, i) => {
        const box = L.lineBoxes[i];
        const k = lineKind(ln);
        if (k === 'heading') {
          drawHeading(ctx, ln.text, L.pad, box.y + box.h * 0.55, inner, L.lineH * 0.6, lang);
        } else if (k === 'readout') {
          drawReadout(ctx, { x: L.pad, y: box.y + box.h * 0.08, w: inner, h: box.h * 0.84 }, ln.text, { tone: XR_UI.cyan, active: true, align: splitValueUnit(ln.text).numeric ? 'right' : 'left' });
        } else {
          ctx.fillStyle = XR_TONE[ln.tone ?? 'ink'];
          fitText(ctx, ln.text, L.pad, box.y + box.h / 2, inner, L.lineH * 0.66, ln.bold ? '650' : '450', 'left');
        }
      });
      // registration ticks in the left margin, one per grid row (the panel's alignment grid)
      for (let r = 0; r < L.rows; r++) {
        ctx.fillStyle = XR_UI.line;
        ctx.fillRect(Math.round(L.pad * 0.4), Math.round(L.rowY[r] + L.rowH[r] / 2) - 1, Math.round(L.pad * 0.28), XR_MIN_STROKE);
      }
      for (const c of L.cells) {
        const b = buttons[c.index];
        const kind = kinds[c.index];
        const live = isInteractive(b, kind);
        const s: KeyState = {
          hover: live && hover === c.index,
          pressed: live && pressedIdx === c.index,
          active: !!b.active,
          disabled: !!b.disabled,
        };
        drawCell(ctx, c, b, kind, s, lang, L);
      }
    },
    key,
  );
  const geometry = useMemo(() => new THREE.PlaneGeometry(widthM, heightM), [widthM, heightM]);
  useEffect(() => () => geometry.dispose(), [geometry]);

  const hitPx = (e: ThreeEvent<PointerEvent | MouseEvent>): { i: number; px: number } => {
    const uv = e.uv;
    if (!uv) return { i: -1, px: 0 };
    const px = uv.x * L.wPx;
    const py = (1 - uv.y) * L.hPx;
    const c = L.cells.find((k) => px >= k.x && px <= k.x + k.w && py >= k.y && py <= k.y + k.h);
    return { i: c ? c.index : -1, px };
  };
  /** Interactive cell under the pointer, or -1 (labels never cause a redraw). */
  const hit = (e: ThreeEvent<PointerEvent | MouseEvent>): number => {
    const { i } = hitPx(e);
    return i >= 0 && isInteractive(buttons[i], kinds[i]) ? i : -1;
  };
  const release = () => {
    const p = pressed.current;
    const held = p ? performance.now() - p.at : PRESS_HOLD_MS;
    pressed.current = null;
    if (releaseTimer.current) clearTimeout(releaseTimer.current);
    if (held >= PRESS_HOLD_MS) setPressedIdx(-1);
    else releaseTimer.current = setTimeout(() => setPressedIdx(-1), PRESS_HOLD_MS - held);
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
        release();
      }}
      // trigger down + up on the same button = press. Not onClick: its 300 ms click threshold drops
      // the slower trigger pulls that are normal with VR controllers.
      onPointerDown={(e) => {
        e.stopPropagation();
        const i = hit(e);
        if (releaseTimer.current) clearTimeout(releaseTimer.current);
        pressed.current = { pointerId: e.pointerId, index: i, at: performance.now() };
        setPressedIdx(i);
      }}
      onPointerUp={(e) => {
        e.stopPropagation();
        const p = pressed.current;
        release();
        if (!p || p.pointerId !== e.pointerId) return;
        const { i, px } = hitPx(e);
        const b = i >= 0 && i === p.index ? buttons[i] : undefined;
        if (!b || b.disabled || b.info) return;
        pressFeedback();
        if (kinds[i] === 'slider' && b.onSelectIndex && b.detents) {
          const c = L.cells[i];
          b.onSelectIndex(detentAt(trackFraction(c, px), b.detents.count));
        } else b.onSelect?.();
      }}
    >
      <meshBasicMaterial map={texture} toneMapped={false} transparent />
    </mesh>
  );
}

/** Text-only tag plate (no interaction). Faces the camera when billboard is set. */
export function XrLabel({ lines, widthM = 0.22, rowHeightM = 0.028, position, billboardRef }: {
  lines: XrPanelLine[];
  widthM?: number;
  rowHeightM?: number;
  position?: [number, number, number];
  billboardRef?: React.Ref<THREE.Mesh>;
}) {
  const pxPerM = 2600;
  const lang = useContext(XrSceneContext)?.language;
  const lineSig = JSON.stringify(lines.map((l) => lineKind(l)));
  const L = useMemo(
    () => layoutPanel(widthM, pxPerM, 1, [], lines, false, rowHeightM),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [widthM, lineSig, rowHeightM],
  );
  const heightM = L.hPx / pxPerM;
  const texture = usePanelTexture(
    L,
    (ctx) => {
      drawFrame(ctx, L.wPx, L.hPx, false, 0.02);
      ctx.textBaseline = 'middle';
      const inner = L.wPx - L.pad * 2;
      lines.forEach((ln, i) => {
        const box = L.lineBoxes[i];
        const k = lineKind(ln);
        if (k === 'heading') drawHeading(ctx, ln.text, L.pad, box.y + box.h * 0.55, inner, L.lineH * 0.6, lang);
        else if (k === 'readout') drawReadout(ctx, { x: L.pad, y: box.y + box.h * 0.08, w: inner, h: box.h * 0.84 }, ln.text, { tone: XR_UI.cyan, align: splitValueUnit(ln.text).numeric ? 'right' : 'left' });
        else {
          ctx.fillStyle = XR_TONE[ln.tone ?? 'ink'];
          fitText(ctx, ln.text, L.pad, box.y + box.h / 2, inner, L.lineH * 0.72, ln.bold ? '650' : '500', 'left');
        }
      });
    },
    JSON.stringify([lines, lang]),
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
