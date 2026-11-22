'use client';

/**
 * VR Sketch Wall: a very large board on the right wall of the hub, backed by the same storage and
 * format as the desktop Sketch Pad (src/lib/sketchpad/sketchStore.ts, localStorage), so a board made
 * here opens at /sketch-pad/ and vice versa.
 *
 * Draw calls: ONE plane for the board (a single canvas texture, redrawn only when the content
 * changes, at most once per frame) and ONE plane for the tool strip (XrPanel). The note keyboard is
 * a third plane that exists only while a note is being typed. Images are decoded once and cached.
 *
 * Input: pointer events from @react-three/xr (controller ray, touch with controller tip / fingertip).
 * Tools: pen (5 colours, 3 widths, stabilised against controller jitter), straight line (15° lock), box,
 * eraser, select (move, corner-resize), sticky notes (voice or on-panel keyboard), pinned images (file,
 * model screenshot, last calculation), undo / redo / clear, save the board as PNG.
 */

import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react';
import * as THREE from 'three';
import { useFrame, type ThreeEvent } from '@react-three/fiber';
import { t12 } from '@/locales/t12';
import {
  BOARD_H_M,
  BOARD_SCENE_H,
  BOARD_SCENE_W,
  BOARD_W_M,
  NOTE_H,
  NOTE_W,
  MAX_FILE_CHARS,
  createFile,
  createFreedraw,
  createImageElement,
  createStickyNote,
  decimatePoints,
  fitSize,
  freedrawAbsPoints,
  loadScene,
  removeWithBound,
  resizeElement,
  saveScene,
  thinPoints,
  topmostAt,
  translateElement,
  uvToScene,
  elementBounds,
  SKETCH_STORAGE_KEY,
  type P2,
  type SketchElement,
  type SketchFile,
} from '@/lib/sketchpad/sketchStore';
import { goBackToRoom } from './xrActions';
import { XR_UI, XrPanel, type XrPanelButton, type XrPanelLine } from './XrCanvasUi';
import { useXrScene } from './xrContext';
import { roomLayout } from './xrMedia';
import { useXrUiStore } from './xrUiStore';
import { detectVoiceInput, speechLangFor, type SpeechRecognitionLike } from './xrCapability';
import { requestScreenshotBlob } from './xrProject';
import { boxPoints, lineEnd, shapeIsStroke, stabilize } from './xrSketchShapes';

const CW = 2048;
const CH = Math.round((CW * BOARD_H_M) / BOARD_W_M); // 1092
const PX = CW / BOARD_SCENE_W; // canvas px per scene unit
/** Absolute heights (m): board bottom edge, tool strip (hand height) and note keyboard. */
const BOARD_BOTTOM_M = 0.95;
const STRIP_Y_M = 1.05;
const KEYBOARD_Y_M = 1.25;
const BOARD_BG = '#121212'; // the desktop Sketch Pad's dark background

type Tool = 'pen' | 'line' | 'box' | 'erase' | 'select' | 'note';

const PALETTE: { name: string; stroke: string; note: string }[] = [
  { name: 'White', stroke: '#e8ebf0', note: '#fde68a' },
  { name: 'Cyan', stroke: '#22d3ee', note: '#a5f3fc' },
  { name: 'Amber', stroke: '#f5b041', note: '#fdba74' },
  { name: 'Red', stroke: '#f87171', note: '#fca5a5' },
  { name: 'Green', stroke: '#4ade80', note: '#bbf7d0' },
];
const WIDTHS: { name: string; w: number }[] = [
  { name: 'Thin', w: 4 },
  { name: 'Medium', w: 8 },
  { name: 'Thick', w: 16 },
];
const ERASE_TOL = 18;
const SELECT_TOL = 8;
const HANDLE_HIT = 46;
const UNDO_MAX = 50;
const KEY_ROWS = ['1234567890.x', 'qwertyuıopğü', 'asdfghjklşi,', 'zxcvbnmöç-/'];

// ─── canvas rendering ────────────────────────────────────────────────────────────────────────

interface LiveStroke {
  pts: P2[];
  color: string;
  width: number;
}

interface RenderState {
  elements: SketchElement[];
  getImage: (fileId: string) => HTMLImageElement | null;
  selected: string | null;
  live: LiveStroke | null;
  notePos: P2 | null;
}

function roundRectPath(g: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + rr, y);
  g.arcTo(x + w, y, x + w, y + h, rr);
  g.arcTo(x + w, y + h, x, y + h, rr);
  g.arcTo(x, y + h, x, y, rr);
  g.arcTo(x, y, x + w, y, rr);
  g.closePath();
}

function strokePolyline(g: CanvasRenderingContext2D, pts: P2[], color: string, width: number, smooth: boolean) {
  if (pts.length === 0) return;
  g.strokeStyle = color;
  g.fillStyle = color;
  g.lineWidth = Math.max(1, width * PX);
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (pts.length === 1 || (pts.length === 2 && Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y) < 0.05)) {
    g.beginPath();
    g.arc(pts[0].x * PX, pts[0].y * PX, Math.max(1, (width * PX) / 2), 0, Math.PI * 2);
    g.fill();
    return;
  }
  g.beginPath();
  g.moveTo(pts[0].x * PX, pts[0].y * PX);
  // 5 points or fewer = a drawn shape (line / box): straight segments, sharp corners
  if (smooth && pts.length > 5) {
    for (let i = 1; i < pts.length - 1; i++) {
      const mx = (pts[i].x + pts[i + 1].x) / 2;
      const my = (pts[i].y + pts[i + 1].y) / 2;
      g.quadraticCurveTo(pts[i].x * PX, pts[i].y * PX, mx * PX, my * PX);
    }
    const l = pts[pts.length - 1];
    g.lineTo(l.x * PX, l.y * PX);
  } else {
    for (let i = 1; i < pts.length; i++) g.lineTo(pts[i].x * PX, pts[i].y * PX);
  }
  g.stroke();
}

function drawText(g: CanvasRenderingContext2D, el: SketchElement) {
  const size = (el.fontSize ?? 20) * PX;
  const lines = (el.text ?? '').split('\n');
  const lh = size * (el.lineHeight ?? 1.25);
  g.fillStyle = el.strokeColor;
  g.font = `500 ${size}px ${XR_UI.font}`;
  g.textBaseline = 'top';
  const align = el.textAlign === 'center' ? 'center' : el.textAlign === 'right' ? 'right' : 'left';
  g.textAlign = align;
  const ax = (align === 'center' ? el.x + el.width / 2 : align === 'right' ? el.x + el.width : el.x) * PX;
  lines.forEach((ln, i) => g.fillText(ln, ax, el.y * PX + i * lh));
}

function drawElement(g: CanvasRenderingContext2D, el: SketchElement, rs: RenderState) {
  if (el.isDeleted) return;
  g.save();
  g.globalAlpha = Math.max(0, Math.min(1, (el.opacity ?? 100) / 100));
  try {
    switch (el.type) {
      case 'freedraw':
        strokePolyline(g, freedrawAbsPoints(el), el.strokeColor, el.strokeWidth, true);
        break;
      case 'line':
      case 'arrow':
        strokePolyline(g, freedrawAbsPoints(el), el.strokeColor, el.strokeWidth, false);
        break;
      case 'rectangle': {
        roundRectPath(g, el.x * PX, el.y * PX, el.width * PX, el.height * PX, el.roundness ? 14 : 0);
        if (el.backgroundColor && el.backgroundColor !== 'transparent') {
          g.fillStyle = el.backgroundColor;
          g.fill();
        }
        if (el.strokeColor && el.strokeColor !== 'transparent') {
          g.strokeStyle = el.strokeColor;
          g.lineWidth = Math.max(1, el.strokeWidth * PX);
          g.stroke();
        }
        break;
      }
      case 'ellipse':
      case 'diamond': {
        g.beginPath();
        const cx = (el.x + el.width / 2) * PX;
        const cy = (el.y + el.height / 2) * PX;
        if (el.type === 'ellipse') g.ellipse(cx, cy, (el.width / 2) * PX, (el.height / 2) * PX, 0, 0, Math.PI * 2);
        else {
          g.moveTo(cx, el.y * PX);
          g.lineTo((el.x + el.width) * PX, cy);
          g.lineTo(cx, (el.y + el.height) * PX);
          g.lineTo(el.x * PX, cy);
          g.closePath();
        }
        if (el.backgroundColor && el.backgroundColor !== 'transparent') {
          g.fillStyle = el.backgroundColor;
          g.fill();
        }
        g.strokeStyle = el.strokeColor;
        g.lineWidth = Math.max(1, el.strokeWidth * PX);
        g.stroke();
        break;
      }
      case 'text':
        drawText(g, el);
        break;
      case 'image': {
        const img = el.fileId ? rs.getImage(el.fileId) : null;
        if (img) g.drawImage(img, el.x * PX, el.y * PX, el.width * PX, el.height * PX);
        else {
          g.fillStyle = '#1c222b';
          g.fillRect(el.x * PX, el.y * PX, el.width * PX, el.height * PX);
        }
        break;
      }
      default:
        break;
    }
  } finally {
    g.restore();
  }
}

function drawBoard(g: CanvasRenderingContext2D, rs: RenderState) {
  g.fillStyle = BOARD_BG;
  g.fillRect(0, 0, CW, CH);
  // faint grid (desktop Sketch Pad shows one too): every 0.2 m
  g.strokeStyle = '#1b1b1b';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 100; x < BOARD_SCENE_W; x += 100) {
    g.moveTo(x * PX, 0);
    g.lineTo(x * PX, CH);
  }
  for (let y = 100; y < BOARD_SCENE_H; y += 100) {
    g.moveTo(0, y * PX);
    g.lineTo(CW, y * PX);
  }
  g.stroke();
  g.strokeStyle = XR_UI.line;
  g.lineWidth = 6;
  g.strokeRect(3, 3, CW - 6, CH - 6);

  for (const el of rs.elements) drawElement(g, el, rs);

  if (rs.live) strokePolyline(g, rs.live.pts, rs.live.color, rs.live.width, true);

  if (rs.notePos) {
    g.save();
    g.setLineDash([16, 10]);
    g.strokeStyle = XR_UI.cyan;
    g.lineWidth = 4;
    g.strokeRect((rs.notePos.x - NOTE_W / 2) * PX, (rs.notePos.y - NOTE_H / 2) * PX, NOTE_W * PX, NOTE_H * PX);
    g.restore();
  }

  const sel = rs.selected ? rs.elements.find((e) => e.id === rs.selected) : null;
  if (sel) {
    const b = elementBounds(sel);
    g.save();
    g.setLineDash([14, 8]);
    g.strokeStyle = XR_UI.cyan;
    g.lineWidth = 4;
    g.strokeRect(b.minX * PX - 6, b.minY * PX - 6, (b.maxX - b.minX) * PX + 12, (b.maxY - b.minY) * PX + 12);
    g.restore();
    if (sel.type === 'rectangle' || sel.type === 'image') {
      g.fillStyle = XR_UI.cyan;
      g.beginPath();
      g.arc(b.maxX * PX, b.maxY * PX, 20, 0, Math.PI * 2);
      g.fill();
      g.fillStyle = XR_UI.accentInk;
      g.fillRect(b.maxX * PX - 8, b.maxY * PX - 2, 16, 4);
    }
  }
}

// ─── image helpers ───────────────────────────────────────────────────────────────────────────

function loadImage(src: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('image decode failed'));
    img.src = src;
  });
}

/** Re-encodes an image as a JPEG data URL under the per-file size guard (null when it cannot fit). */
function shrinkToDataUrl(img: HTMLImageElement): { dataURL: string; w: number; h: number } | null {
  for (const [maxSide, q] of [[1600, 0.85], [1200, 0.75], [800, 0.7], [500, 0.65]] as const) {
    const k = Math.min(1, maxSide / Math.max(img.naturalWidth, img.naturalHeight));
    const w = Math.max(1, Math.round(img.naturalWidth * k));
    const h = Math.max(1, Math.round(img.naturalHeight * k));
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    const g = c.getContext('2d');
    if (!g) return null;
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, w, h);
    g.drawImage(img, 0, 0, w, h);
    const dataURL = c.toDataURL('image/jpeg', q);
    if (dataURL.length <= MAX_FILE_CHARS) return { dataURL, w: img.naturalWidth, h: img.naturalHeight };
  }
  return null;
}

function pickImageFile(onFile: (f: File) => void) {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/*';
  input.onchange = () => {
    const f = input.files?.[0];
    if (f) onFile(f);
  };
  input.click();
}

/** Result card for the last calculator result: title + lines on a dark card, as a PNG data URL. */
function drawCalcCard(title: string, lines: { text: string; warn?: boolean }[], standards?: string[]): { dataURL: string; w: number; h: number } {
  const w = 900;
  const fs = 34;
  const rows: { text: string; color: string }[] = [];
  for (const ln of lines.slice(0, 14)) for (const part of wrapTextSimple(ln.text, 52)) rows.push({ text: part, color: ln.warn ? XR_UI.warn : XR_UI.ink });
  if (standards?.length) for (const part of wrapTextSimple(standards.join(' · '), 60)) rows.push({ text: part, color: XR_UI.muted });
  const h = 110 + rows.length * (fs + 14) + 30;
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const g = c.getContext('2d')!;
  g.fillStyle = XR_UI.bg;
  g.fillRect(0, 0, w, h);
  g.strokeStyle = XR_UI.cyan;
  g.lineWidth = 6;
  g.strokeRect(3, 3, w - 6, h - 6);
  g.textBaseline = 'middle';
  g.fillStyle = XR_UI.cyan;
  g.font = `700 44px ${XR_UI.font}`;
  g.fillText(title.length > 40 ? `${title.slice(0, 39)}…` : title, 36, 56);
  g.font = `500 ${fs}px ${XR_UI.font}`;
  rows.forEach((r, i) => {
    g.fillStyle = r.color;
    g.fillText(r.text, 36, 124 + i * (fs + 14));
  });
  return { dataURL: c.toDataURL('image/png'), w, h };
}

function wrapTextSimple(text: string, perLine: number): string[] {
  const out: string[] = [];
  let row = '';
  for (const word of text.split(/\s+/).filter(Boolean)) {
    if (!row) row = word;
    else if (row.length + 1 + word.length <= perLine) row += ` ${word}`;
    else {
      out.push(row);
      row = word;
    }
  }
  if (row) out.push(row);
  return out.length ? out : [''];
}

// ─── component ───────────────────────────────────────────────────────────────────────────────

type Drag =
  | { kind: 'pen'; pointerId: number; pts: P2[]; color: string; width: number; smooth: P2 }
  | { kind: 'shape'; shape: 'line' | 'box'; pointerId: number; a: P2; b: P2; color: string; width: number }
  | { kind: 'erase'; pointerId: number; pushed: boolean }
  | { kind: 'move'; pointerId: number; id: string; start: P2; orig: SketchElement[] }
  | { kind: 'resize'; pointerId: number; id: string; orig: SketchElement[] };

export function SketchWall() {
  const { language: lang } = useXrScene();
  const room = useMemo(() => roomLayout(), []);

  const [tool, setTool] = useState<Tool>('pen');
  const [colorIdx, setColorIdx] = useState(0);
  const [widthIdx, setWidthIdx] = useState(1);
  const [, bump] = useReducer((n: number) => n + 1, 0);
  const [selected, setSelected] = useState<string | null>(null);
  const [confirmClear, setConfirmClear] = useState(false);
  const [msg, setMsg] = useState<{ text: string; tone: 'muted' | 'warn' | 'ok' }>({ text: '', tone: 'muted' });
  const [draft, setDraft] = useState<{ pos: P2; text: string } | null>(null);
  const [listening, setListening] = useState(false);

  const elementsRef = useRef<SketchElement[]>([]);
  const filesRef = useRef<Record<string, SketchFile>>({});
  const undoRef = useRef<SketchElement[][]>([]);
  const redoRef = useRef<SketchElement[][]>([]);
  const imageCache = useRef(new Map<string, HTMLImageElement>());
  const dirty = useRef(true);
  const dragRef = useRef<Drag | null>(null);
  const liveRef = useRef<LiveStroke | null>(null);
  const selectedRef = useRef<string | null>(null);
  const draftPosRef = useRef<P2 | null>(null);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const recRef = useRef<SpeechRecognitionLike | null>(null);
  const cascade = useRef(0);

  const markDirty = useCallback(() => {
    dirty.current = true;
  }, []);

  // ── persistence (same localStorage scene as the desktop Sketch Pad)
  const flushSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = null;
    const r = saveScene(elementsRef.current, filesRef.current);
    if (!r.ok) setMsg({ text: t12(lang, 'Could not save the board (browser storage is full or blocked).'), tone: 'warn' });
    else if (r.dropped.length) {
      // the guard removed images that did not fit: drop them from the live board too
      const gone = new Set(r.dropped);
      elementsRef.current = elementsRef.current.filter((e) => !(e.type === 'image' && e.fileId && gone.has(e.fileId)));
      markDirty();
      bump();
      setMsg({ text: t12(lang, 'An image was too large to store and was removed from the board.'), tone: 'warn' });
    }
  }, [lang, markDirty]);

  const scheduleSave = useCallback(() => {
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(flushSave, 600);
  }, [flushSave]);

  const applyScene = useCallback(() => {
    const s = loadScene();
    elementsRef.current = s ? s.elements : [];
    filesRef.current = s ? s.files : {};
    imageCache.current.clear();
    undoRef.current = [];
    redoRef.current = [];
    selectedRef.current = null;
    setSelected(null);
    markDirty();
    bump();
  }, [markDirty]);

  useEffect(() => {
    applyScene();
    const onStorage = (e: StorageEvent) => {
      if (e.key === SKETCH_STORAGE_KEY && !dragRef.current) applyScene(); // edited on the desktop meanwhile
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('storage', onStorage);
      if (saveTimer.current) {
        clearTimeout(saveTimer.current);
        saveScene(elementsRef.current, filesRef.current);
      }
      recRef.current?.abort();
    };
  }, [applyScene]);

  // ── element history
  const commit = useCallback(
    (next: SketchElement[], pushUndo = true) => {
      if (pushUndo) {
        undoRef.current.push(elementsRef.current);
        if (undoRef.current.length > UNDO_MAX) undoRef.current.shift();
        redoRef.current = [];
      }
      elementsRef.current = next;
      markDirty();
      scheduleSave();
      bump();
    },
    [markDirty, scheduleSave],
  );

  const undo = () => {
    const prev = undoRef.current.pop();
    if (!prev) return;
    redoRef.current.push(elementsRef.current);
    elementsRef.current = prev;
    if (selectedRef.current && !prev.some((e) => e.id === selectedRef.current)) select(null);
    markDirty();
    scheduleSave();
    bump();
  };
  const redo = () => {
    const nxt = redoRef.current.pop();
    if (!nxt) return;
    undoRef.current.push(elementsRef.current);
    elementsRef.current = nxt;
    markDirty();
    scheduleSave();
    bump();
  };
  const select = (id: string | null) => {
    selectedRef.current = id;
    setSelected(id);
    markDirty();
  };

  // ── texture: one canvas, redrawn at most once per frame and only when dirty
  const canvas = useMemo(() => {
    const c = document.createElement('canvas');
    c.width = CW;
    c.height = CH;
    return c;
  }, []);
  const texture = useMemo(() => {
    const t = new THREE.CanvasTexture(canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.anisotropy = 8;
    return t;
  }, [canvas]);
  const geometry = useMemo(() => new THREE.PlaneGeometry(BOARD_W_M, BOARD_H_M), []);
  useEffect(
    () => () => {
      texture.dispose();
      geometry.dispose();
    },
    [texture, geometry],
  );

  const getImage = useCallback(
    (fileId: string): HTMLImageElement | null => {
      const cache = imageCache.current;
      let img = cache.get(fileId);
      if (!img) {
        const f = filesRef.current[fileId];
        if (!f) return null;
        img = new Image();
        img.onload = markDirty; // decoded once, then redrawn
        img.src = f.dataURL;
        cache.set(fileId, img);
      }
      return img.complete && img.naturalWidth > 0 ? img : null;
    },
    [markDirty],
  );

  useFrame(() => {
    if (!dirty.current) return;
    dirty.current = false;
    const g = canvas.getContext('2d');
    if (!g) return;
    drawBoard(g, { elements: elementsRef.current, getImage, selected: selectedRef.current, live: liveRef.current, notePos: draftPosRef.current });
    texture.needsUpdate = true;
  });

  // ── pointer input
  const sceneAt = (e: ThreeEvent<PointerEvent>): P2 | null => {
    if (!e.uv) return null;
    const p = uvToScene(e.uv.x, e.uv.y);
    return { x: Math.max(0, Math.min(BOARD_SCENE_W, p.x)), y: Math.max(0, Math.min(BOARD_SCENE_H, p.y)) };
  };
  const capture = (e: ThreeEvent<PointerEvent>) => {
    useXrUiStore.getState().setGrabbing(true);
    (e.target as unknown as { setPointerCapture?: (id: number) => void })?.setPointerCapture?.(e.pointerId);
  };
  const release = (e: ThreeEvent<PointerEvent>) => {
    useXrUiStore.getState().setGrabbing(false);
    (e.target as unknown as { releasePointerCapture?: (id: number) => void })?.releasePointerCapture?.(e.pointerId);
  };

  const eraseAt = (p: P2, d: Extract<Drag, { kind: 'erase' }>) => {
    const hit = topmostAt(elementsRef.current, p, ERASE_TOL);
    if (!hit) return;
    if (!d.pushed) {
      undoRef.current.push(elementsRef.current);
      if (undoRef.current.length > UNDO_MAX) undoRef.current.shift();
      redoRef.current = [];
      d.pushed = true;
    }
    elementsRef.current = removeWithBound(elementsRef.current, hit.id);
    if (selectedRef.current === hit.id) select(null);
    markDirty();
    scheduleSave();
  };

  const onDown = (e: ThreeEvent<PointerEvent>) => {
    e.stopPropagation();
    if (dragRef.current) return;
    const p = sceneAt(e);
    if (!p) return;
    if (tool === 'pen') {
      const c = PALETTE[colorIdx].stroke;
      const w = WIDTHS[widthIdx].w;
      dragRef.current = { kind: 'pen', pointerId: e.pointerId, pts: [p], color: c, width: w, smooth: p };
      liveRef.current = { pts: [p], color: c, width: w };
      capture(e);
      markDirty();
    } else if (tool === 'line' || tool === 'box') {
      const c = PALETTE[colorIdx].stroke;
      const w = WIDTHS[widthIdx].w;
      dragRef.current = { kind: 'shape', shape: tool, pointerId: e.pointerId, a: p, b: p, color: c, width: w };
      liveRef.current = { pts: [p, p], color: c, width: w };
      capture(e);
      markDirty();
    } else if (tool === 'erase') {
      const d = { kind: 'erase' as const, pointerId: e.pointerId, pushed: false };
      dragRef.current = d;
      capture(e);
      eraseAt(p, d);
    } else if (tool === 'note') {
      draftPosRef.current = p;
      setDraft((d) => ({ pos: p, text: d?.text ?? '' }));
      markDirty();
    } else {
      const cur = selectedRef.current ? elementsRef.current.find((x) => x.id === selectedRef.current) : null;
      if (cur && (cur.type === 'rectangle' || cur.type === 'image')) {
        const b = elementBounds(cur);
        if (Math.hypot(p.x - b.maxX, p.y - b.maxY) <= HANDLE_HIT) {
          dragRef.current = { kind: 'resize', pointerId: e.pointerId, id: cur.id, orig: elementsRef.current };
          undoRef.current.push(elementsRef.current);
          if (undoRef.current.length > UNDO_MAX) undoRef.current.shift();
          redoRef.current = [];
          capture(e);
          return;
        }
      }
      const hit = topmostAt(elementsRef.current, p, SELECT_TOL);
      select(hit ? hit.id : null);
      if (hit) {
        dragRef.current = { kind: 'move', pointerId: e.pointerId, id: hit.id, start: p, orig: elementsRef.current };
        undoRef.current.push(elementsRef.current);
        if (undoRef.current.length > UNDO_MAX) undoRef.current.shift();
        redoRef.current = [];
        capture(e);
      }
    }
  };

  const onMove = (e: ThreeEvent<PointerEvent>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    const p = sceneAt(e);
    if (!p) return;
    if (d.kind === 'pen') {
      // stabiliser: follow the pointer part of the way each event (removes ray jitter, keeps the shape)
      d.smooth = stabilize(d.smooth, p);
      const q = d.smooth;
      const last = d.pts[d.pts.length - 1];
      if (Math.hypot(q.x - last.x, q.y - last.y) < 1.5) return;
      d.pts.push(q);
      liveRef.current = { pts: d.pts, color: d.color, width: d.width };
      markDirty();
    } else if (d.kind === 'shape') {
      d.b = d.shape === 'line' ? lineEnd(d.a, p) : p;
      liveRef.current = { pts: d.shape === 'line' ? [d.a, d.b] : boxPoints(d.a, d.b), color: d.color, width: d.width };
      markDirty();
    } else if (d.kind === 'erase') {
      eraseAt(p, d);
    } else if (d.kind === 'move') {
      elementsRef.current = translateElement(d.orig, d.id, p.x - d.start.x, p.y - d.start.y);
      markDirty();
    } else {
      const el = d.orig.find((x) => x.id === d.id);
      if (!el) return;
      let w = Math.max(60, p.x - el.x);
      let h = Math.max(60, p.y - el.y);
      if (el.type === 'image' && el.width > 0) h = (w * el.height) / el.width; // keep the picture's aspect
      if (el.type === 'image') w = Math.max(60, w);
      elementsRef.current = resizeElement(d.orig, d.id, w, h);
      markDirty();
    }
  };

  const onUp = (e: ThreeEvent<PointerEvent>) => {
    const d = dragRef.current;
    if (!d || d.pointerId !== e.pointerId) return;
    e.stopPropagation();
    dragRef.current = null;
    release(e);
    if (d.kind === 'pen') {
      liveRef.current = null;
      const pts = thinPoints(decimatePoints(d.pts, 600), 1.5);
      // the last raw point closes the stroke where the pen was lifted
      const end = sceneAt(e);
      if (end && pts.length) pts.push(end);
      commit([...elementsRef.current, createFreedraw(pts, d.color, d.width)]);
    } else if (d.kind === 'shape') {
      liveRef.current = null;
      if (shapeIsStroke(d.a, d.b)) commit([...elementsRef.current, createFreedraw(d.shape === 'line' ? [d.a, d.b] : boxPoints(d.a, d.b), d.color, d.width)]);
      else markDirty();
    } else if (d.kind === 'erase') {
      bump();
    } else {
      scheduleSave();
      bump();
    }
  };

  const onCancel = () => {
    const d = dragRef.current;
    dragRef.current = null;
    liveRef.current = null;
    useXrUiStore.getState().setGrabbing(false);
    if (d && (d.kind === 'move' || d.kind === 'resize')) elementsRef.current = d.orig;
    markDirty();
  };

  // ── pinned items
  const placeImage = useCallback(
    (dataURL: string, mime: string, natW: number, natH: number, maxW = 700, maxH = 520) => {
      const f = createFile(mime, dataURL);
      filesRef.current = { ...filesRef.current, [f.id]: f };
      const { w, h } = fitSize(natW, natH, maxW, maxH);
      const off = (cascade.current++ % 6) * 36;
      const x = Math.min(BOARD_SCENE_W - w - 10, (BOARD_SCENE_W - w) / 2 + off - 90);
      const y = Math.min(BOARD_SCENE_H - h - 10, (BOARD_SCENE_H - h) / 2 + off - 90);
      const el = createImageElement(f.id, Math.max(10, x), Math.max(10, y), w, h);
      commit([...elementsRef.current, el]);
      select(el.id);
      setTool('select');
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [commit],
  );

  const pinFromSrc = async (src: string) => {
    try {
      const img = await loadImage(src);
      const s = shrinkToDataUrl(img);
      if (!s) {
        setMsg({ text: t12(lang, 'An image was too large to store and was removed from the board.'), tone: 'warn' });
        return;
      }
      placeImage(s.dataURL, 'image/jpeg', s.w, s.h);
      setMsg({ text: t12(lang, 'Pinned to the board.'), tone: 'ok' });
    } catch {
      setMsg({ text: t12(lang, 'Could not read that image.'), tone: 'warn' });
    }
  };

  const pinFile = () =>
    pickImageFile((f) => {
      const url = URL.createObjectURL(f);
      void pinFromSrc(url).finally(() => URL.revokeObjectURL(url));
    });

  const pinShot = async () => {
    setMsg({ text: t12(lang, 'Taking a model screenshot…'), tone: 'muted' });
    try {
      const blob = await requestScreenshotBlob();
      const url = URL.createObjectURL(blob);
      await pinFromSrc(url).finally(() => URL.revokeObjectURL(url));
    } catch {
      setMsg({ text: t12(lang, 'Could not take a screenshot right now.'), tone: 'warn' });
    }
  };

  const pinCalc = () => {
    const c = useXrUiStore.getState().lastCalc;
    if (!c) {
      setMsg({ text: t12(lang, 'No calculation yet: run a calculator first.'), tone: 'warn' });
      return;
    }
    const card = drawCalcCard(c.title, c.lines, c.standards);
    placeImage(card.dataURL, 'image/png', card.w, card.h, 640, 640);
    setMsg({ text: t12(lang, 'Pinned to the board.'), tone: 'ok' });
  };

  // ── sticky note entry
  const startVoice = () => {
    const v = detectVoiceInput();
    if (!v.ok) {
      setMsg({ text: t12(lang, 'Voice input is not available in this browser. Use the keyboard or type the command on the desktop.'), tone: 'warn' });
      return;
    }
    try {
      const rec = new v.ctor();
      rec.lang = speechLangFor(lang);
      rec.interimResults = true;
      rec.continuous = false;
      rec.maxAlternatives = 1;
      rec.onresult = (ev) => {
        let s = '';
        for (let i = 0; i < ev.results.length; i++) s += ev.results[i][0]?.transcript ?? '';
        setDraft((d) => (d ? { ...d, text: s.slice(0, 120) } : d));
      };
      rec.onerror = () => setListening(false);
      rec.onend = () => {
        setListening(false);
        recRef.current = null;
      };
      recRef.current = rec;
      setListening(true);
      rec.start();
    } catch {
      setListening(false);
    }
  };

  const closeDraft = () => {
    recRef.current?.abort();
    setListening(false);
    draftPosRef.current = null;
    setDraft(null);
    markDirty();
  };

  const placeNote = () => {
    if (!draft) return;
    const text = draft.text.trim() || t12(lang, 'Note');
    const x = Math.max(10, Math.min(BOARD_SCENE_W - NOTE_W - 10, draft.pos.x - NOTE_W / 2));
    const y = Math.max(10, Math.min(BOARD_SCENE_H - NOTE_H - 10, draft.pos.y - NOTE_H / 2));
    const els = createStickyNote(x, y, text, PALETTE[colorIdx].note);
    commit([...elementsRef.current, ...els]);
    closeDraft();
  };

  const typeKey = (ch: string) => setDraft((d) => (d && d.text.length < 120 ? { ...d, text: d.text + ch } : d));

  const keyboard: XrPanelButton[] = useMemo(() => {
    const list: XrPanelButton[] = [];
    for (const row of KEY_ROWS) for (const ch of row) list.push({ label: ch, onSelect: () => typeKey(ch) });
    return list;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const clearBoard = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      setTimeout(() => setConfirmClear(false), 4000);
      return;
    }
    setConfirmClear(false);
    if (elementsRef.current.length) commit([]);
    select(null);
  };

  const savePng = () => {
    try {
      const url = canvas.toDataURL('image/png');
      const a = document.createElement('a');
      a.href = url;
      a.download = 'alucad-vr-sketch.png';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setMsg({ text: t12(lang, 'Board saved as PNG (alucad-vr-sketch.png)'), tone: 'ok' });
    } catch {
      setMsg({ text: t12(lang, 'Could not save the board image.'), tone: 'warn' });
    }
  };

  const deleteSelected = () => {
    const id = selectedRef.current;
    if (!id) return;
    commit(removeWithBound(elementsRef.current, id));
    select(null);
  };

  // ── panels
  const T = (s: string) => t12(lang, s);
  const toolBtn = (id: Tool, label: string): XrPanelButton => ({ label: T(label), active: tool === id, onSelect: () => setTool(id) });
  const strip: XrPanelButton[] = [
    toolBtn('pen', 'Pen'),
    toolBtn('line', 'Line'),
    toolBtn('box', 'Box'),
    toolBtn('erase', 'Eraser'),
    toolBtn('select', 'Select'),
    toolBtn('note', 'Note'),
    { label: T('Undo'), disabled: undoRef.current.length === 0, onSelect: undo },
    { label: t12(lang, 'Redo', 'Yinele'), disabled: redoRef.current.length === 0, onSelect: redo },
    { label: T('Delete'), disabled: !selected, onSelect: deleteSelected },
    { label: confirmClear ? T('Confirm clear?') : T('Clear'), tone: confirmClear ? 'bad' : undefined, active: confirmClear, onSelect: clearBoard },
    ...PALETTE.map((c, i) => ({ label: T(c.name), active: colorIdx === i, onSelect: () => setColorIdx(i) })),
    ...WIDTHS.map((w, i) => ({ label: T(w.name), active: widthIdx === i, onSelect: () => setWidthIdx(i) })),
    { label: T('Save PNG'), icon: 'save', span: 2, onSelect: savePng },
    { label: T('Pin image…'), span: 2, onSelect: pinFile },
    { label: T('Pin model screenshot'), span: 3, onSelect: () => void pinShot() },
    { label: T('Pin last calculation'), span: 3, onSelect: pinCalc },
    { label: T('Back to room'), span: 2, onSelect: goBackToRoom },
  ];
  const stripLines: XrPanelLine[] = [
    { text: `${T('Sketch Pad')} · ${T('shared with the desktop /sketch-pad/')}`, bold: true, tone: 'cyan' },
    ...(msg.text ? [{ text: msg.text, tone: msg.tone }] : []),
  ];

  const kbButtons: XrPanelButton[] = [
    ...keyboard,
    { label: listening ? T('Listening…') : T('Speak'), span: 2, active: listening, onSelect: () => (listening ? recRef.current?.stop() : startVoice()) },
    { label: T('Space'), span: 4, onSelect: () => typeKey(' ') },
    { label: '⌫', span: 2, onSelect: () => setDraft((d) => (d ? { ...d, text: d.text.slice(0, -1) } : d)) },
    { label: T('Place note'), span: 2, active: true, onSelect: placeNote },
    { label: T('Cancel'), span: 2, onSelect: closeDraft },
  ];

  return (
    // drafting zone wall (roomLayout().sketchWall), the board's front (+Z) facing into the room
    <group name="xr-sketch-wall" position={[room.sketchWall.x, BOARD_BOTTOM_M + BOARD_H_M / 2, room.sketchWall.z]} rotation={[0, room.sketchWall.rotY, 0]}>
      <mesh name="xr-sketch-board" geometry={geometry} pointerEventsType={{ deny: 'grab' }} onPointerDown={onDown} onPointerMove={onMove} onPointerUp={onUp} onPointerCancel={onCancel}>
        <meshBasicMaterial map={texture} toneMapped={false} />
      </mesh>
      {/* tool strip: a lectern-style tilted panel at hand height in front of the board */}
      <XrPanel
        name="xr-sketch-tools"
        widthM={2.6}
        rowHeightM={0.07}
        cols={10}
        lines={stripLines}
        buttons={strip}
        position={[0, STRIP_Y_M - (BOARD_BOTTOM_M + BOARD_H_M / 2), 1.05]}
        rotation={[-0.55, 0, 0]}
      />
      {draft && (
        <group position={[0, KEYBOARD_Y_M - (BOARD_BOTTOM_M + BOARD_H_M / 2), 0.75]} rotation={[-0.3, 0, 0]}>
          <XrPanel
            name="xr-sketch-keyboard"
            widthM={1.5}
            rowHeightM={0.07}
            cols={12}
            lines={[
              { text: T('Note text'), tone: 'cyan', bold: true },
              { text: draft.text ? `› ${draft.text}` : T('Speak or type, then Place note. Tap the board to move it.'), tone: draft.text ? 'ink' : 'muted', bold: !!draft.text },
            ]}
            buttons={kbButtons}
          />
        </group>
      )}
    </group>
  );
}

export default SketchWall;
