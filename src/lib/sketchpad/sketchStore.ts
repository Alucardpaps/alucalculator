/**
 * Shared Sketch Pad scene storage (PURE: no React, no DOM beyond localStorage).
 * The desktop Sketch Pad (Excalidraw, /sketch-pad/) and the VR sketch wall read and write the same
 * localStorage key, so a board made in one opens in the other.
 *
 * Format (key `alucad-sketchpad-scene-v1`):
 *   { version: 1, elements: ExcalidrawElement[], files: Record<fileId, {id, mimeType, dataURL, created}>, updated: ms }
 *
 * Scene coordinates are Excalidraw's (x right, y DOWN). The VR board is the rectangle
 * (0,0)–(BOARD_SCENE_W, BOARD_SCENE_H) with BOARD_SCENE_UNITS_PER_M scene units per board metre.
 * Elements are created with every field Excalidraw's restore needs, so no import of the library
 * is required here.
 */

export const SKETCH_STORAGE_KEY = 'alucad-sketchpad-scene-v1';
export const SKETCH_VERSION = 1;

/** Largest accepted image (data URL length, chars). */
export const MAX_FILE_CHARS = 1.5 * 1024 * 1024;
/** Total budget for all image data URLs in one saved scene. */
export const MAX_TOTAL_FILE_CHARS = 4.5 * 1024 * 1024;

/** 1 board metre = 500 scene units; the VR board is 4.5 m x 2.4 m. */
export const BOARD_SCENE_UNITS_PER_M = 500;
export const BOARD_W_M = 4.5;
export const BOARD_H_M = 2.4;
export const BOARD_SCENE_W = BOARD_W_M * BOARD_SCENE_UNITS_PER_M;
export const BOARD_SCENE_H = BOARD_H_M * BOARD_SCENE_UNITS_PER_M;

export interface P2 {
  x: number;
  y: number;
}

export interface SketchFile {
  id: string;
  mimeType: string;
  dataURL: string;
  created: number;
}

/** Excalidraw-compatible element (fields common to every type + the type-specific ones we use). */
export interface SketchElement {
  id: string;
  /** 'freedraw' | 'rectangle' | 'text' | 'image' are created here; the desktop may add ellipse, arrow, line, diamond, ... */
  type: string;
  x: number;
  y: number;
  width: number;
  height: number;
  angle: number;
  strokeColor: string;
  backgroundColor: string;
  fillStyle: string;
  strokeWidth: number;
  strokeStyle: string;
  roughness: number;
  opacity: number;
  groupIds: string[];
  frameId: string | null;
  index: string | null;
  roundness: { type: number; value?: number } | null;
  seed: number;
  version: number;
  versionNonce: number;
  isDeleted: boolean;
  boundElements: { id: string; type: 'text' | 'arrow' }[] | null;
  updated: number;
  link: string | null;
  locked: boolean;
  // freedraw
  points?: [number, number][];
  pressures?: number[];
  simulatePressure?: boolean;
  lastCommittedPoint?: [number, number] | null;
  // text
  text?: string;
  originalText?: string;
  fontSize?: number;
  fontFamily?: number;
  textAlign?: string;
  verticalAlign?: string;
  containerId?: string | null;
  autoResize?: boolean;
  lineHeight?: number;
  // image
  fileId?: string | null;
  status?: 'pending' | 'saved' | 'error';
  scale?: [number, number];
  crop?: null;
}

export interface SketchScene {
  version: number;
  elements: SketchElement[];
  files: Record<string, SketchFile>;
  updated: number;
}

// ─── ids / base element ──────────────────────────────────────────────────────────────────────

let idCounter = 0;
export function newId(): string {
  idCounter = (idCounter + 1) % 1_000_000;
  const rnd =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? crypto.randomUUID().replace(/-/g, '').slice(0, 16)
      : Math.random().toString(36).slice(2, 10) + Math.random().toString(36).slice(2, 10);
  return `${rnd}${idCounter.toString(36)}`;
}

function rnd32(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

function base(type: string, x: number, y: number, width: number, height: number): SketchElement {
  return {
    id: newId(),
    type,
    x,
    y,
    width,
    height,
    angle: 0,
    strokeColor: '#e8ebf0',
    backgroundColor: 'transparent',
    fillStyle: 'solid',
    strokeWidth: 2,
    strokeStyle: 'solid',
    roughness: 0,
    opacity: 100,
    groupIds: [],
    frameId: null,
    index: null,
    roundness: null,
    seed: rnd32(),
    version: 1,
    versionNonce: rnd32(),
    isDeleted: false,
    boundElements: null,
    updated: Date.now(),
    link: null,
    locked: false,
  };
}

/** Bumps version fields so Excalidraw treats the element as changed. */
export function touch<T extends SketchElement>(el: T, patch: Partial<SketchElement> = {}): T {
  return { ...el, ...patch, version: el.version + 1, versionNonce: rnd32(), updated: Date.now() };
}

// ─── element factories ───────────────────────────────────────────────────────────────────────

/** Keeps at most `max` points (always the first and last), by even index decimation. */
export function decimatePoints(pts: P2[], max = 600): P2[] {
  if (pts.length <= max) return pts;
  const out: P2[] = [];
  const step = (pts.length - 1) / (max - 1);
  for (let i = 0; i < max; i++) out.push(pts[Math.round(i * step)]);
  return out;
}

/** Drops points closer than minDist to the previous kept one (the last point is always kept). */
export function thinPoints(pts: P2[], minDist: number): P2[] {
  if (pts.length < 3) return pts;
  const out: P2[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const l = out[out.length - 1];
    if (Math.hypot(pts[i].x - l.x, pts[i].y - l.y) >= minDist) out.push(pts[i]);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

/** Freedraw element from absolute scene points: x/y = first point, points relative to it. */
export function createFreedraw(absPoints: P2[], strokeColor: string, strokeWidth: number): SketchElement {
  const pts = absPoints.length === 1 ? [absPoints[0], { x: absPoints[0].x + 0.01, y: absPoints[0].y }] : absPoints;
  const o = pts[0];
  const rel = pts.map((p): [number, number] => [p.x - o.x, p.y - o.y]);
  let minX = 0;
  let minY = 0;
  let maxX = 0;
  let maxY = 0;
  for (const [px, py] of rel) {
    minX = Math.min(minX, px);
    minY = Math.min(minY, py);
    maxX = Math.max(maxX, px);
    maxY = Math.max(maxY, py);
  }
  const el = base('freedraw', o.x, o.y, maxX - minX, maxY - minY);
  el.strokeColor = strokeColor;
  el.strokeWidth = strokeWidth;
  el.roundness = null;
  el.points = rel;
  el.pressures = [];
  el.simulatePressure = true;
  el.lastCommittedPoint = rel[rel.length - 1];
  return el;
}

/** Absolute scene points of a freedraw element. */
export function freedrawAbsPoints(el: SketchElement): P2[] {
  return (el.points ?? []).map(([px, py]) => ({ x: el.x + px, y: el.y + py }));
}

export const NOTE_W = 320;
export const NOTE_H = 230;
export const NOTE_FONT = 26;

/** Greedy word wrap by an average glyph width of 0.56 em; hard-cuts words longer than a line. */
export function wrapText(text: string, maxWidth: number, fontSize: number): string[] {
  const perLine = Math.max(4, Math.floor(maxWidth / (fontSize * 0.56)));
  const lines: string[] = [];
  for (const para of text.split('\n')) {
    let row = '';
    for (let word of para.split(/\s+/).filter(Boolean)) {
      while (word.length > perLine) {
        if (row) {
          lines.push(row);
          row = '';
        }
        lines.push(word.slice(0, perLine));
        word = word.slice(perLine);
      }
      if (!row) row = word;
      else if (row.length + 1 + word.length <= perLine) row += ` ${word}`;
      else {
        lines.push(row);
        row = word;
      }
    }
    lines.push(row);
  }
  return lines;
}

/** Sticky note: a filled rectangle plus a text element bound to it (Excalidraw container text). */
export function createStickyNote(x: number, y: number, text: string, background: string, strokeColor = '#1c222b'): SketchElement[] {
  const rect = base('rectangle', x, y, NOTE_W, NOTE_H);
  rect.backgroundColor = background;
  rect.strokeColor = strokeColor;
  rect.strokeWidth = 2;
  rect.roundness = { type: 3 };
  const lines = wrapText(text, NOTE_W - 40, NOTE_FONT).slice(0, 6);
  const wrapped = lines.join('\n');
  const lineHeight = 1.25;
  const th = lines.length * NOTE_FONT * lineHeight;
  const tw = Math.min(NOTE_W - 20, Math.max(...lines.map((l) => l.length), 1) * NOTE_FONT * 0.56);
  const t = base('text', x + (NOTE_W - tw) / 2, y + (NOTE_H - th) / 2, tw, th);
  t.strokeColor = strokeColor;
  t.strokeWidth = 1;
  t.text = wrapped;
  t.originalText = text;
  t.fontSize = NOTE_FONT;
  t.fontFamily = 2;
  t.textAlign = 'center';
  t.verticalAlign = 'middle';
  t.containerId = rect.id;
  t.autoResize = true;
  t.lineHeight = lineHeight;
  rect.boundElements = [{ id: t.id, type: 'text' }];
  return [rect, t];
}

/** Image element that references `files[fileId]`. */
export function createImageElement(fileId: string, x: number, y: number, width: number, height: number): SketchElement {
  const el = base('image', x, y, width, height);
  el.strokeColor = 'transparent';
  el.fileId = fileId;
  el.status = 'saved';
  el.scale = [1, 1];
  el.crop = null;
  return el;
}

export function createFile(mimeType: string, dataURL: string, id = newId()): SketchFile {
  return { id, mimeType, dataURL, created: Date.now() };
}

/** Largest size that fits (maxW, maxH) with the aspect ratio of (w, h); never upscales past maxW/maxH. */
export function fitSize(w: number, h: number, maxW: number, maxH: number): { w: number; h: number } {
  if (w <= 0 || h <= 0) return { w: maxW, h: maxH };
  const k = Math.min(maxW / w, maxH / h);
  return { w: w * k, h: h * k };
}

// ─── uv / scene mapping ──────────────────────────────────────────────────────────────────────

/** Board UV (u right, v UP, 0..1) to Excalidraw scene coordinates (y down). */
export function uvToScene(u: number, v: number): P2 {
  return { x: u * BOARD_SCENE_W, y: (1 - v) * BOARD_SCENE_H };
}

export function sceneToUv(p: P2): { u: number; v: number } {
  return { u: p.x / BOARD_SCENE_W, v: 1 - p.y / BOARD_SCENE_H };
}

// ─── geometry: bounds / hit-testing / editing ────────────────────────────────────────────────

export function elementBounds(el: SketchElement): { minX: number; minY: number; maxX: number; maxY: number } {
  if (el.points?.length) {
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const [px, py] of el.points) {
      minX = Math.min(minX, el.x + px);
      minY = Math.min(minY, el.y + py);
      maxX = Math.max(maxX, el.x + px);
      maxY = Math.max(maxY, el.y + py);
    }
    return { minX, minY, maxX, maxY };
  }
  return { minX: el.x, minY: el.y, maxX: el.x + el.width, maxY: el.y + el.height };
}

function distToSegment(p: P2, a: P2, b: P2): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  const t = l2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

export function hitElement(el: SketchElement, p: P2, tol: number): boolean {
  if (el.isDeleted) return false;
  if (el.points?.length && (el.type === 'freedraw' || el.type === 'line' || el.type === 'arrow')) {
    const pts = freedrawAbsPoints(el);
    const r = tol + el.strokeWidth / 2;
    if (pts.length === 1) return Math.hypot(p.x - pts[0].x, p.y - pts[0].y) <= r;
    for (let i = 1; i < pts.length; i++) if (distToSegment(p, pts[i - 1], pts[i]) <= r) return true;
    return false;
  }
  const b = elementBounds(el);
  return p.x >= b.minX - tol && p.x <= b.maxX + tol && p.y >= b.minY - tol && p.y <= b.maxY + tol;
}

/** Topmost element under p. Container-bound text is skipped: the hit goes to its container. */
export function topmostAt(elements: SketchElement[], p: P2, tol: number): SketchElement | null {
  for (let i = elements.length - 1; i >= 0; i--) {
    const el = elements[i];
    if (el.type === 'text' && el.containerId) continue;
    if (hitElement(el, p, tol)) return el;
  }
  return null;
}

/** The element plus its bound text (the ids that move / are deleted together). */
export function groupIdsOf(elements: SketchElement[], id: string): string[] {
  const ids = [id];
  for (const e of elements) if (e.containerId === id) ids.push(e.id);
  return ids;
}

export function removeWithBound(elements: SketchElement[], id: string): SketchElement[] {
  const ids = new Set(groupIdsOf(elements, id));
  return elements.filter((e) => !ids.has(e.id));
}

/** Moves an element and its bound text by (dx, dy); returns new objects, input is untouched. */
export function translateElement(elements: SketchElement[], id: string, dx: number, dy: number): SketchElement[] {
  const ids = new Set(groupIdsOf(elements, id));
  return elements.map((e) => (ids.has(e.id) ? touch(e, { x: e.x + dx, y: e.y + dy }) : e));
}

export const MIN_ITEM = 60;

/** Resizes a rectangle / image (and re-centres its bound text). Freedraw / text are left unchanged. */
export function resizeElement(elements: SketchElement[], id: string, width: number, height: number): SketchElement[] {
  const w = Math.max(MIN_ITEM, width);
  const h = Math.max(MIN_ITEM, height);
  return elements.map((e) => {
    if (e.id === id && (e.type === 'rectangle' || e.type === 'image')) return touch(e, { width: w, height: h });
    if (e.containerId === id) {
      const c = elements.find((k) => k.id === id);
      if (!c) return e;
      return touch(e, { x: c.x + (w - e.width) / 2, y: c.y + (h - e.height) / 2 });
    }
    return e;
  });
}

// ─── persistence ─────────────────────────────────────────────────────────────────────────────

function storage(): Storage | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage;
  } catch {
    return null;
  }
}

/** Ids of image files referenced by live elements. */
export function referencedFileIds(elements: readonly SketchElement[]): Set<string> {
  const s = new Set<string>();
  for (const e of elements) if (e.type === 'image' && e.fileId && !e.isDeleted) s.add(e.fileId);
  return s;
}

/**
 * Keeps only referenced files, skips any over MAX_FILE_CHARS and keeps the running total under
 * MAX_TOTAL_FILE_CHARS (oldest first). `dropped` lists the file ids that did not fit.
 */
export function guardFiles(
  files: Record<string, SketchFile>,
  referenced: Set<string>,
): { files: Record<string, SketchFile>; dropped: string[] } {
  const out: Record<string, SketchFile> = {};
  const dropped: string[] = [];
  let total = 0;
  const list = Object.values(files)
    .filter((f) => f && referenced.has(f.id) && typeof f.dataURL === 'string')
    .sort((a, b) => (a.created ?? 0) - (b.created ?? 0));
  for (const f of list) {
    const n = f.dataURL.length;
    if (n > MAX_FILE_CHARS || total + n > MAX_TOTAL_FILE_CHARS) {
      dropped.push(f.id);
      continue;
    }
    total += n;
    out[f.id] = { id: f.id, mimeType: f.mimeType, dataURL: f.dataURL, created: f.created ?? 0 };
  }
  return { files: out, dropped };
}

export function loadScene(): SketchScene | null {
  const ls = storage();
  if (!ls) return null;
  try {
    const raw = ls.getItem(SKETCH_STORAGE_KEY);
    if (!raw) return null;
    const j = JSON.parse(raw) as Partial<SketchScene>;
    if (!j || j.version !== SKETCH_VERSION || !Array.isArray(j.elements)) return null;
    return {
      version: SKETCH_VERSION,
      elements: j.elements.filter((e) => e && typeof e.id === 'string' && typeof e.type === 'string' && !e.isDeleted),
      files: j.files && typeof j.files === 'object' ? j.files : {},
      updated: typeof j.updated === 'number' ? j.updated : 0,
    };
  } catch {
    return null;
  }
}

export interface SaveResult {
  ok: boolean;
  /** Image files that were not stored (too large / over the total budget). */
  dropped: string[];
}

/**
 * Saves the scene. Deleted elements are not stored; image elements whose file was dropped by the
 * size guard are removed too (they could never render). Never throws.
 */
export function saveScene(elements: readonly SketchElement[], files: Record<string, SketchFile>): SaveResult {
  const ls = storage();
  if (!ls) return { ok: false, dropped: [] };
  try {
    const live = elements.filter((e) => !e.isDeleted);
    const g = guardFiles(files, referencedFileIds(live));
    const droppedSet = new Set(g.dropped);
    const kept = live.filter((e) => !(e.type === 'image' && e.fileId && (droppedSet.has(e.fileId) || !g.files[e.fileId])));
    const scene: SketchScene = { version: SKETCH_VERSION, elements: kept, files: g.files, updated: Date.now() };
    ls.setItem(SKETCH_STORAGE_KEY, JSON.stringify(scene));
    return { ok: true, dropped: g.dropped };
  } catch {
    return { ok: false, dropped: [] };
  }
}

/** Cheap change signature for debounced autosave (element count + sum of versions). */
export function sceneSignature(elements: readonly { version?: number; isDeleted?: boolean }[]): string {
  let n = 0;
  let v = 0;
  for (const e of elements) {
    if (e.isDeleted) continue;
    n++;
    v += e.version ?? 0;
  }
  return `${n}:${v}`;
}
