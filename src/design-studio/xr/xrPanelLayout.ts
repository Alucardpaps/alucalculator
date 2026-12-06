/**
 * Pure layout and cell-classification for XrPanel (no React, no three.js; unit tested in
 * src/tests/xrPanelStyle.test.ts). A panel is one canvas texture: a title strip, text lines and a
 * grid of cells. Cells are keys, toggles, readouts, sliders, labels or section headings; when a
 * caller does not say which, the kind is inferred from the v1 props so every existing panel gets the
 * instrument look without changes.
 */

import type { XrIcon } from './xrIcons';
import { splitValueUnit, type XrTone } from './xrPanelStyle';

export type XrCellKind = 'key' | 'toggle' | 'readout' | 'slider' | 'heading' | 'label' | 'text';

export interface XrPanelButton {
  label: string;
  active?: boolean;
  disabled?: boolean;
  /** Spans this many grid cells (default 1). */
  span?: number;
  /** Plain text cell (label / value), not a button: no box, not pressable. */
  info?: boolean;
  tone?: XrTone;
  onSelect?: () => void;
  /** How the cell is drawn. Omitted → inferred (see inferCellKind). */
  kind?: XrCellKind;
  /** Unit drawn after a readout value / slider flag in a smaller weight ("mm", "Hz"). */
  unit?: string;
  /** Legend icon drawn before the label. */
  icon?: XrIcon;
  /** Slider detents: `count` positions, `index` = current. */
  detents?: { count: number; index: number };
  /** Slider: called with the detent the user tapped (falls back to onSelect = step to the next). */
  onSelectIndex?: (index: number) => void;
}

export interface XrPanelLine {
  text: string;
  tone?: XrTone;
  bold?: boolean;
}

export type XrLineKind = 'heading' | 'readout' | 'text';

export interface Layout {
  wPx: number;
  hPx: number;
  pad: number;
  titleH: number;
  lineH: number;
  /** top y and height of every text line */
  lineBoxes: { y: number; h: number }[];
  cellH: number;
  cellW: number;
  gap: number;
  gridTop: number;
  rows: number;
  /** top y and height of every grid row */
  rowY: number[];
  rowH: number[];
  cells: { x: number; y: number; w: number; h: number; index: number }[];
}

/** A text line is a heading (bold muted), a readout window (bold cyan: an entry buffer) or text. */
export function lineKind(l: XrPanelLine): XrLineKind {
  if (l.bold && l.tone === 'muted') return 'heading';
  if (l.bold && l.tone === 'cyan') return 'readout';
  return 'text';
}

/** Relative height of a line of each kind (× lineH). */
const LINE_SCALE: Record<XrLineKind, number> = { heading: 1.1, readout: 1.6, text: 1 };

export function layoutPanel(
  widthM: number,
  pxPerM: number,
  cols: number,
  buttons: XrPanelButton[],
  lines: XrPanelLine[] | number,
  hasTitle: boolean,
  rowHeightM: number,
): Layout {
  const wPx = Math.round(widthM * pxPerM);
  const pad = Math.round(wPx * 0.035);
  const gap = Math.round(wPx * 0.02);
  const titleH = hasTitle ? Math.round(rowHeightM * pxPerM * 0.95) : 0;
  const lineH = Math.round(rowHeightM * pxPerM * 0.62);
  const cellH = Math.round(rowHeightM * pxPerM);
  const cellW = (wPx - pad * 2 - gap * (cols - 1)) / cols;
  const list: XrPanelLine[] = typeof lines === 'number' ? Array.from({ length: lines }, () => ({ text: '' })) : lines;
  const lineBoxes: Layout['lineBoxes'] = [];
  let y = pad + titleH + (hasTitle && list.length ? Math.round(gap * 0.5) : 0);
  for (const l of list) {
    const h = Math.round(lineH * LINE_SCALE[lineKind(l)]);
    lineBoxes.push({ y, h });
    y += h;
  }
  const gridTop = y + (list.length > 0 || hasTitle ? gap : 0);
  // vertical pitch: keys need less air above and below than beside each other
  const gapY = Math.round(Math.min(gap, cellH * 0.24));
  // pass 1: grid positions; pass 2: row heights (a row of section headings only is a slim strip)
  const placed: { col: number; row: number; span: number; index: number }[] = [];
  let col = 0;
  let row = 0;
  buttons.forEach((b, index) => {
    const span = Math.min(cols, Math.max(1, b.span ?? 1));
    if (col + span > cols) {
      col = 0;
      row++;
    }
    placed.push({ col, row, span, index });
    col += span;
    if (col >= cols) {
      col = 0;
      row++;
    }
  });
  const rows = buttons.length === 0 ? 0 : row + (col > 0 ? 1 : 0);
  const rowH: number[] = Array.from({ length: rows }, (_, r) => {
    const inRow = placed.filter((p) => p.row === r);
    const slim = inRow.length > 0 && inRow.every((p) => inferCellKind(buttons[p.index], cols) === 'heading');
    return slim ? Math.round(cellH * 0.62) : cellH;
  });
  const rowY: number[] = [];
  let yy = gridTop;
  for (let r = 0; r < rows; r++) {
    rowY.push(yy);
    yy += rowH[r] + gapY;
  }
  const cells: Layout['cells'] = placed.map((p) => ({
    x: pad + p.col * (cellW + gap),
    y: rowY[p.row],
    w: cellW * p.span + gap * (p.span - 1),
    h: rowH[p.row],
    index: p.index,
  }));
  const hPx = Math.round((rows ? yy - gapY : gridTop) + pad);
  return { wPx, hPx, pad, titleH, lineH, lineBoxes, cellH, cellW, gap, gridTop, rows, rowY, rowH, cells };
}

/**
 * Cell kind from v1 props:
 * - info + full-width + muted → section heading;
 * - info + cyan → readout window (value + unit);
 * - info + muted (part of a row) → plain centred text (page counters);
 * - other info → field label;
 * - a pressable cell whose label is a number, ≥ 3 cells wide → readout key (tap to edit);
 * - anything else pressable → key.
 */
export function inferCellKind(b: XrPanelButton, cols: number): XrCellKind {
  if (b.kind) return b.kind;
  const span = Math.min(cols, Math.max(1, b.span ?? 1));
  if (b.info) {
    if (!b.label.trim()) return 'text';
    if (b.tone === 'cyan') return 'readout';
    if (b.tone === 'muted') return span >= cols && cols > 1 ? 'heading' : 'text';
    return 'label';
  }
  if (span >= 3 && splitValueUnit(b.label).numeric) return 'readout';
  return 'key';
}

/** True for cells that react to the pointer. */
export function isInteractive(b: XrPanelButton, kind: XrCellKind): boolean {
  if (b.info || b.disabled) return false;
  return kind === 'key' || kind === 'toggle' || kind === 'readout' || kind === 'slider';
}

/**
 * Key legend: replaces font glyphs (◀ ▶ − + ⌫ ✓ ✗ 🖥) with drawn icons so every legend has the same
 * line weight on every headset font. Returns the icons and the remaining text.
 */
export function parseLegend(label: string, icon?: XrIcon): { icons: XrIcon[]; text: string; iconAfter: boolean } {
  const whole: Record<string, XrIcon[]> = {
    '◀': ['prev'],
    '▶': ['next'],
    '−': ['minus'],
    '-': ['minus'],
    '+': ['add'],
    '−−': ['minus', 'minus'],
    '--': ['minus', 'minus'],
    '++': ['add', 'add'],
    '⌫': ['backspace'],
    '✓': ['check'],
    '✗': ['cross'],
    '✕': ['cross'],
  };
  const t = label.trim();
  if (whole[t]) return { icons: [...(icon ? [icon] : []), ...whole[t]], text: '', iconAfter: false };
  if (t.startsWith('◀ ')) return { icons: ['prev'], text: t.slice(2), iconAfter: false };
  if (t.endsWith(' ▶')) return { icons: ['next'], text: t.slice(0, -2), iconAfter: true };
  if (t.startsWith('🖥')) return { icons: ['desktop'], text: t.replace(/^🖥️?\s*/, ''), iconAfter: false };
  if (t.startsWith('VR · ')) return { icons: ['vr'], text: t.slice(5), iconAfter: false };
  return { icons: icon ? [icon] : [], text: label, iconAfter: false };
}
