/**
 * "Instrument" look for every VR panel, drawn with Canvas 2D (one texture per panel, redrawn only on
 * state change — never per frame). The model is the hardware of a machine-tool control panel or a
 * bench measuring device: a machined bezel with a fine chamfer, a brushed anodised face, screen-
 * printed legends, physical keys that sink when pressed, status LEDs and recessed digital readouts.
 *
 * Colours are three.js texture colours (design-system exception for 3D materials), taken from the
 * graphite theme tokens in src/styles/themes.css. `--cyan` is the ONE accent (state and the single
 * primary action); `--ok/--warn/--bad` only for state. No glows, no gradient blobs, no glass.
 *
 * Pure Canvas 2D + maths: no React, no three.js, so the geometry helpers are unit tested.
 */

/** Token → texture colour map (graphite theme). Keys kept from v1 so callers stay compatible. */
export const XR_UI = {
  /** --bg-0: deepest well (readout windows, LED sockets). */
  bg0: '#0a0c0f',
  /** --bg-1: bezel / pressed key well. Legacy name `bg`. */
  bg: '#111418',
  /** --bg-2: panel face. */
  bg2: '#171b21',
  /** --bg-3: key cap face. */
  bg3: '#222831',
  /** Key cap face under the pointer (one step lighter than bg3). */
  bg4: '#29303a',
  /** --line-strong: hairlines and key outlines (plain --line vanishes in a headset). */
  line: '#3a434f',
  /** --line: faint grid / separators. */
  lineFaint: '#262c35',
  /** --ink: values, titles, key legends. */
  ink: '#eceff3',
  /** --alu: field labels. */
  alu: '#c5cbd3',
  /** --alu-dim: secondary text and units. Kept as `muted` for callers (readable at VR distance). */
  muted: '#9aa3b0',
  /** --muted: hints, disabled legends. */
  hint: '#717b88',
  /** --cyan: the one accent. */
  cyan: '#3cc6e6',
  /** --cyan-dim: accent hairlines (hover outline). */
  cyanDim: '#2196b3',
  /** --accent-ink: text on an accent fill. */
  accentInk: '#061317',
  ok: '#34c77b',
  warn: '#e9a83a',
  bad: '#ef5b5b',
  font: '"Inter", system-ui, -apple-system, "Segoe UI", Roboto, "Noto Sans", sans-serif',
  /** Readouts, units, numbers: monospace = tabular figures on every platform. */
  mono: '"JetBrains Mono", ui-monospace, "Cascadia Mono", "Roboto Mono", "DejaVu Sans Mono", Menlo, Consolas, monospace',
};

export type XrTone = 'ink' | 'muted' | 'warn' | 'bad' | 'ok' | 'cyan';

export const XR_TONE: Record<XrTone, string> = {
  ink: XR_UI.ink,
  muted: XR_UI.muted,
  warn: XR_UI.warn,
  bad: XR_UI.bad,
  ok: XR_UI.ok,
  cyan: XR_UI.cyan,
};

/**
 * Type scale as a fraction of the grid row height (cellH). One hierarchy for every panel:
 * title > value > label > unit > hint. All numbers are monospace (tabular) and right-aligned.
 */
export const XR_TYPE = {
  title: 0.5,
  value: 0.46,
  label: 0.4,
  key: 0.4,
  unit: 0.3,
  heading: 0.34,
  hint: 0.34,
  /** tracking for upper-case labels and headings, in em */
  tracking: 0.06,
};

/** Smallest stroke drawn on any VR texture: thinner than ~2 px shimmers in the headset. */
export const XR_MIN_STROKE = 2;

type G = CanvasRenderingContext2D;

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

// ─── geometry ────────────────────────────────────────────────────────────────

/** Rectangle with 45° chamfered corners (machined edge, not a rounded blob). */
export function chamferRect(g: G, x: number, y: number, w: number, h: number, c: number) {
  const k = Math.max(0, Math.min(c, w / 2, h / 2));
  g.beginPath();
  g.moveTo(x + k, y);
  g.lineTo(x + w - k, y);
  g.lineTo(x + w, y + k);
  g.lineTo(x + w, y + h - k);
  g.lineTo(x + w - k, y + h);
  g.lineTo(x + k, y + h);
  g.lineTo(x, y + h - k);
  g.lineTo(x, y + k);
  g.closePath();
}

/** Bezel band width for a panel of w×h texture px. */
export function bezelWidth(w: number, h: number): number {
  return Math.max(4, Math.round(Math.min(w, h) * 0.012));
}

/** Key depth (skirt) and press travel in texture px for a key of height h. */
export function keyTravel(h: number): number {
  return Math.max(4, Math.round(h * 0.08));
}

// ─── brushed finish ──────────────────────────────────────────────────────────

let brushed: HTMLCanvasElement | null = null;

/** Small tileable brushed-aluminium streak tile, made once (deterministic PRNG, no image files). */
function brushedTile(): HTMLCanvasElement | null {
  if (brushed) return brushed;
  if (typeof document === 'undefined') return null;
  const c = document.createElement('canvas');
  c.width = 512;
  c.height = 96;
  const g = c.getContext('2d');
  if (!g) return null;
  let s = 0x2f6e2b1;
  const rnd = () => {
    s ^= s << 13;
    s ^= s >>> 17;
    s ^= s << 5;
    return ((s >>> 0) % 10000) / 10000;
  };
  for (let i = 0; i < 260; i++) {
    const y = rnd() * 96;
    const x = rnd() * 512;
    const len = 60 + rnd() * 420;
    const light = rnd() > 0.5;
    g.strokeStyle = light ? `rgba(255,255,255,${0.012 + rnd() * 0.022})` : `rgba(0,0,0,${0.03 + rnd() * 0.05})`;
    g.lineWidth = 1 + Math.round(rnd());
    g.beginPath();
    // wrap horizontally so the tile repeats without a seam
    g.moveTo(x, y);
    g.lineTo(x + len, y);
    if (x + len > 512) {
      g.moveTo(x - 512, y);
      g.lineTo(x + len - 512, y);
    }
    g.stroke();
  }
  brushed = c;
  return c;
}

/** Fills the current path with the brushed streak pattern on top of whatever is there. */
function brushPath(g: G, alpha = 1) {
  const tile = brushedTile();
  if (!tile) return;
  const p = g.createPattern(tile, 'repeat');
  if (!p) return;
  g.save();
  g.globalAlpha = alpha;
  g.fillStyle = p;
  g.fill();
  g.restore();
}

// ─── panel bezel ─────────────────────────────────────────────────────────────

function screw(g: G, cx: number, cy: number, r: number, angle: number) {
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = '#1a1f26';
  g.fill();
  g.lineWidth = Math.max(1.5, r * 0.18);
  g.strokeStyle = 'rgba(0,0,0,0.6)';
  g.stroke();
  // highlight on the upper-left of the head
  g.beginPath();
  g.arc(cx, cy, r * 0.82, Math.PI * 1.05, Math.PI * 1.55);
  g.strokeStyle = 'rgba(255,255,255,0.12)';
  g.stroke();
  // slot
  const dx = Math.cos(angle) * r * 0.62;
  const dy = Math.sin(angle) * r * 0.62;
  g.beginPath();
  g.moveTo(cx - dx, cy - dy);
  g.lineTo(cx + dx, cy + dy);
  g.lineWidth = Math.max(XR_MIN_STROKE, r * 0.28);
  g.strokeStyle = '#07090b';
  g.lineCap = 'butt';
  g.stroke();
}

/**
 * Panel housing: chamfered outer edge, anodised bezel band with a lit top / shadowed bottom bevel,
 * a brushed face and a fine inner hairline. `lit` (signs in reach / pointed at) brightens the face a
 * step and lights the status LED; it never glows. `radiusFrac` is kept for callers: it now scales the
 * corner chamfer.
 */
export function drawFrame(g: G, w: number, h: number, lit = false, radiusFrac = 0.035) {
  const b = bezelWidth(w, h);
  const c = Math.max(b * 1.2, Math.min(w, h) * Math.min(radiusFrac, 0.04) * 1.6);
  g.save();
  // outer housing
  chamferRect(g, 0, 0, w, h, c);
  g.fillStyle = XR_UI.bg;
  g.fill();
  brushPath(g, 0.45);
  // bevel: light catches the top/left edge, bottom/right edge falls into shadow
  const e = Math.max(XR_MIN_STROKE, Math.round(b * 0.22));
  g.lineWidth = e;
  g.lineJoin = 'miter';
  g.beginPath();
  g.moveTo(e / 2, h - c);
  g.lineTo(e / 2, c);
  g.lineTo(c, e / 2);
  g.lineTo(w - c, e / 2);
  g.strokeStyle = 'rgba(255,255,255,0.14)';
  g.stroke();
  g.beginPath();
  g.moveTo(w - c, e / 2);
  g.lineTo(w - e / 2, c);
  g.lineTo(w - e / 2, h - c);
  g.lineTo(w - c, h - e / 2);
  g.lineTo(c, h - e / 2);
  g.lineTo(e / 2, h - c);
  g.strokeStyle = 'rgba(0,0,0,0.55)';
  g.stroke();
  // face, recessed into the bezel
  const fc = Math.max(2, c - b * 0.7);
  chamferRect(g, b, b, w - 2 * b, h - 2 * b, fc);
  g.fillStyle = lit ? '#1c2129' : XR_UI.bg2;
  g.fill();
  brushPath(g, 0.3);
  // face edge: shadow line on top (it sits below the bezel), hairline all round
  g.lineWidth = Math.max(XR_MIN_STROKE, Math.round(b * 0.16));
  g.strokeStyle = lit ? XR_UI.cyanDim : XR_UI.line;
  g.stroke();
  g.beginPath();
  g.moveTo(b + fc, b + g.lineWidth * 1.5);
  g.lineTo(w - b - fc, b + g.lineWidth * 1.5);
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  g.stroke();
  // corner screws on large housings (slots at different angles, as fitted by hand)
  if (b >= 10) {
    const r = b * 0.34;
    const o = b / 2;
    screw(g, o + c * 0.35 + r, o + c * 0.35 + r, r, 0.4);
    screw(g, w - o - c * 0.35 - r, o + c * 0.35 + r, r, 1.9);
    screw(g, o + c * 0.35 + r, h - o - c * 0.35 - r, r, 2.6);
    screw(g, w - o - c * 0.35 - r, h - o - c * 0.35 - r, r, 1.1);
  }
  // status LED in the top bezel, right: dim when idle, lit when the housing is "lit"
  if (h >= 60 && w >= 120) {
    const lr = Math.max(3, b * 0.32);
    drawLed(g, w - c - lr * 3, b / 2, lr, lit);
  }
  g.restore();
}

// ─── LED ─────────────────────────────────────────────────────────────────────

/** Panel indicator LED: a recessed socket with a lens; lit = accent lens with a specular dot. */
export function drawLed(g: G, cx: number, cy: number, r: number, on: boolean, color: string = XR_UI.cyan) {
  g.save();
  g.beginPath();
  g.arc(cx, cy, r * 1.35, 0, Math.PI * 2);
  g.fillStyle = XR_UI.bg0;
  g.fill();
  g.beginPath();
  g.arc(cx, cy, r, 0, Math.PI * 2);
  g.fillStyle = on ? color : '#1e252d';
  g.fill();
  g.lineWidth = Math.max(1.5, r * 0.22);
  g.strokeStyle = on ? 'rgba(255,255,255,0.35)' : 'rgba(255,255,255,0.07)';
  g.stroke();
  if (on) {
    g.beginPath();
    g.arc(cx - r * 0.32, cy - r * 0.32, r * 0.3, 0, Math.PI * 2);
    g.fillStyle = 'rgba(255,255,255,0.75)';
    g.fill();
  }
  g.restore();
}

// ─── text ────────────────────────────────────────────────────────────────────

function setTracking(g: G, em: number, size: number) {
  const gg = g as G & { letterSpacing?: string };
  if ('letterSpacing' in gg) gg.letterSpacing = em ? `${(em * size).toFixed(1)}px` : '0px';
}

/**
 * Writes text, shrinking the font down to 60 % until it fits maxW; still too long → cut with "…".
 * Returns the width actually drawn (for laying out a unit after a value).
 */
export function fitText(
  g: G,
  text: string,
  x: number,
  y: number,
  maxW: number,
  sizePx: number,
  weight: string,
  align: CanvasTextAlign,
  family: string = XR_UI.font,
  trackingEm = 0,
): number {
  let size = Math.max(8, sizePx);
  g.textAlign = align;
  const set = () => {
    g.font = `${weight} ${size}px ${family}`;
    setTracking(g, trackingEm, size);
  };
  set();
  while (g.measureText(text).width > maxW && size > sizePx * 0.6) {
    size -= 1;
    set();
  }
  let t = text;
  if (g.measureText(t).width > maxW) {
    while (t.length > 1 && g.measureText(t + '…').width > maxW) t = t.slice(0, -1);
    t += '…';
  }
  g.fillText(t, x, y);
  const wDrawn = g.measureText(t).width;
  setTracking(g, 0, size);
  return wDrawn;
}

/** Upper-case for legends, with the right rules for the UI language (Turkish i → İ). */
export function legendCase(text: string, lang?: string): string {
  try {
    return text.toLocaleUpperCase(lang && lang !== 'en' ? lang : undefined);
  } catch {
    return text.toUpperCase();
  }
}

/**
 * Screen-printed / engraved section heading: tracked upper-case legend, a 1-px highlight under the
 * letters (the engraving catching light) and a hairline rule running to the right edge.
 */
export function drawHeading(g: G, text: string, x: number, y: number, w: number, size: number, lang?: string) {
  const t = legendCase(text, lang);
  g.save();
  g.textBaseline = 'middle';
  const off = Math.max(1.5, size * 0.05);
  g.fillStyle = 'rgba(255,255,255,0.07)';
  fitText(g, t, x, y + off, w * 0.8, size, '650', 'left', XR_UI.font, XR_TYPE.tracking * 1.6);
  g.fillStyle = XR_UI.muted;
  const tw = fitText(g, t, x, y, w * 0.8, size, '650', 'left', XR_UI.font, XR_TYPE.tracking * 1.6);
  const gap = size * 0.6;
  if (tw + gap < w) {
    g.fillStyle = XR_UI.line;
    g.fillRect(x + tw + gap, Math.round(y) - 1, w - tw - gap, XR_MIN_STROKE);
  }
  g.restore();
}

// ─── keys ────────────────────────────────────────────────────────────────────

export interface KeyState {
  hover?: boolean;
  pressed?: boolean;
  /** toggle on / primary action: lit LED */
  active?: boolean;
  disabled?: boolean;
  /** draw an LED socket even when off (toggle keys) */
  led?: boolean;
}

/**
 * A physical key: a cap on a skirt. Rest = cap raised by `keyTravel`; hover = cap lifted one more
 * step with an accent hairline; pressed = cap sunk flush into its well (skirt gone, inner shadow);
 * disabled = flush, flat and dim. Returns the cap face rect, so legends move with the cap.
 */
export function drawKey(g: G, r: Rect, s: KeyState): Rect {
  const d = keyTravel(r.h);
  const c = Math.max(3, Math.min(r.h * 0.14, 12));
  const lw = Math.max(XR_MIN_STROKE, Math.round(r.h * 0.022));
  g.save();
  g.lineJoin = 'miter';
  // well the key sits in
  chamferRect(g, r.x, r.y, r.w, r.h, c);
  g.fillStyle = XR_UI.bg0;
  g.fill();
  let face: Rect;
  if (s.disabled) {
    face = { x: r.x + lw, y: r.y + lw, w: r.w - 2 * lw, h: r.h - 2 * lw };
    chamferRect(g, face.x, face.y, face.w, face.h, c * 0.8);
    g.fillStyle = '#151a20';
    g.fill();
    g.lineWidth = lw;
    g.strokeStyle = XR_UI.lineFaint;
    g.stroke();
  } else if (s.pressed) {
    face = { x: r.x + lw, y: r.y + lw + d * 0.5, w: r.w - 2 * lw, h: r.h - 2 * lw - d * 0.5 };
    chamferRect(g, face.x, face.y, face.w, face.h, c * 0.8);
    g.fillStyle = s.active ? '#1c2a31' : '#1a1f26';
    g.fill();
    // inner shadow along the top: the cap sits below the well rim
    g.save();
    g.clip();
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(face.x, face.y, face.w, Math.max(lw * 2, d));
    g.restore();
    chamferRect(g, face.x, face.y, face.w, face.h, c * 0.8);
    g.lineWidth = lw;
    g.strokeStyle = s.active ? XR_UI.cyanDim : XR_UI.line;
    g.stroke();
  } else {
    const lift = s.hover ? d * 1.5 : d;
    // skirt (side wall of the cap), visible below the face
    chamferRect(g, r.x + lw, r.y + lw, r.w - 2 * lw, r.h - 2 * lw, c * 0.8);
    g.fillStyle = '#0f1317';
    g.fill();
    face = { x: r.x + lw, y: r.y + lw, w: r.w - 2 * lw, h: r.h - 2 * lw - lift };
    chamferRect(g, face.x, face.y, face.w, face.h, c * 0.8);
    g.fillStyle = s.hover ? XR_UI.bg4 : XR_UI.bg3;
    g.fill();
    brushPath(g, 0.35);
    // bevel: top highlight, bottom edge shadow
    g.lineWidth = lw;
    g.beginPath();
    g.moveTo(face.x + c * 0.8, face.y + lw / 2);
    g.lineTo(face.x + face.w - c * 0.8, face.y + lw / 2);
    g.strokeStyle = 'rgba(255,255,255,0.16)';
    g.stroke();
    chamferRect(g, face.x, face.y, face.w, face.h, c * 0.8);
    g.strokeStyle = s.hover ? XR_UI.cyanDim : XR_UI.line;
    g.stroke();
  }
  // status: LED for wide keys, an index bar along the top edge for narrow ones
  if (s.led || s.active) {
    const on = !!s.active && !s.disabled;
    if (face.w > face.h * 1.6) {
      const lr = Math.max(5, face.h * 0.12);
      drawLed(g, face.x + lr * 2.6, face.y + face.h / 2, lr, on);
    } else if (on) {
      g.fillStyle = XR_UI.cyan;
      g.fillRect(face.x + face.w * 0.3, face.y + lw * 1.5, face.w * 0.4, Math.max(XR_MIN_STROKE, lw * 1.5));
    }
  }
  g.restore();
  return face;
}

/** Legend colour for a key in state s. */
export function keyInk(s: KeyState): string {
  if (s.disabled) return XR_UI.hint;
  return XR_UI.ink;
}

/** Room left of the legend that a key's LED takes (0 for narrow keys). */
export function ledInset(face: Rect, s: KeyState): number {
  if (!(s.led || s.active)) return 0;
  return face.w > face.h * 1.6 ? Math.max(5, face.h * 0.12) * 4.2 : 0;
}

// ─── readouts ────────────────────────────────────────────────────────────────

const NUM_RE = /^\s*([-+−]?(?:\d[\d\s.,]*\d|\d)(?:[eE][-+]?\d+)?)\s*(.*)$/;

/** Splits "12.50 mm" → { value: "12.50", unit: "mm" }. Non-numeric text → { value: text, unit: '' , numeric: false }. */
export function splitValueUnit(text: string): { value: string; unit: string; numeric: boolean } {
  const m = NUM_RE.exec(text);
  if (!m) return { value: text.trim(), unit: '', numeric: false };
  const unit = m[2].trim();
  // "3 of 5", "2 bolts"…: a unit is short and has no spaces
  if (unit.length > 8 || /\s/.test(unit)) return { value: text.trim(), unit: '', numeric: false };
  return { value: m[1].replace(/\s+/g, ''), unit, numeric: true };
}

/** Splits a label with a bracketed unit: "Shaft diameter [mm]" → { label: "Shaft diameter", unit: "mm" }. */
export function splitLabelUnit(text: string): { label: string; unit: string } {
  const m = /^(.*?)\s*\[([^\]]{1,12})\]\s*(\*?)$/.exec(text);
  return m ? { label: `${m[1]}${m[3] ? ` ${m[3]}` : ''}`, unit: m[2] } : { label: text, unit: '' };
}

/**
 * Recessed digital readout (DRO): a dark window cut into the face, a shadow under its top edge,
 * the value in tabular monospace right-aligned and the unit in a smaller, lighter weight after it.
 * Text values (options) are centred. `tone` colours the digits for state (cyan = being edited).
 */
export function drawReadout(
  g: G,
  r: Rect,
  text: string,
  opts: { tone?: string; unit?: string; hover?: boolean; pressed?: boolean; active?: boolean; align?: 'right' | 'center' | 'left' } = {},
) {
  const lw = Math.max(XR_MIN_STROKE, Math.round(r.h * 0.022));
  const c = Math.max(3, Math.min(r.h * 0.1, 8));
  const sunk = opts.pressed ? keyTravel(r.h) * 0.5 : 0;
  g.save();
  chamferRect(g, r.x, r.y, r.w, r.h, c);
  g.fillStyle = XR_UI.bg0;
  g.fill();
  g.save();
  g.clip();
  g.fillStyle = 'rgba(0,0,0,0.55)';
  g.fillRect(r.x, r.y, r.w, Math.max(lw * 2, r.h * 0.08) + sunk);
  g.restore();
  // lower lip catches the light (the window is cut into the face)
  g.beginPath();
  g.moveTo(r.x + c, r.y + r.h - lw / 2);
  g.lineTo(r.x + r.w - c, r.y + r.h - lw / 2);
  g.lineWidth = lw;
  g.strokeStyle = 'rgba(255,255,255,0.08)';
  g.stroke();
  chamferRect(g, r.x, r.y, r.w, r.h, c);
  g.strokeStyle = opts.active ? XR_UI.cyan : opts.hover ? XR_UI.cyanDim : XR_UI.line;
  g.stroke();
  const sv = splitValueUnit(text);
  const unit = opts.unit ?? sv.unit;
  const value = opts.unit !== undefined ? text : sv.value;
  const numeric = opts.unit !== undefined ? NUM_RE.test(text) : sv.numeric;
  const align = opts.align ?? (numeric ? 'right' : 'center');
  const padX = r.h * 0.28;
  const cy = r.y + r.h / 2 + sunk;
  g.textBaseline = 'middle';
  const unitSize = r.h * XR_TYPE.unit * 1.05;
  let unitW = 0;
  if (unit) {
    g.font = `500 ${unitSize}px ${XR_UI.mono}`;
    unitW = Math.min(g.measureText(unit).width, r.w * 0.35);
  }
  const unitGap = unit ? unitSize * 0.45 : 0;
  g.fillStyle = opts.tone ?? XR_UI.ink;
  if (align === 'right') {
    const right = r.x + r.w - padX;
    fitText(g, value, right - unitW - unitGap, cy, r.w - padX * 2 - unitW - unitGap, r.h * XR_TYPE.value * 1.1, '500', 'right', XR_UI.mono);
    if (unit) {
      g.fillStyle = XR_UI.muted;
      fitText(g, unit, right, cy + r.h * 0.05, unitW, unitSize, '500', 'right', XR_UI.mono);
    }
  } else {
    const left = align === 'left';
    fitText(g, value, left ? r.x + padX : r.x + r.w / 2, cy, r.w - padX * 2, r.h * XR_TYPE.value, numeric ? '500' : '600', left ? 'left' : 'center', numeric ? XR_UI.mono : XR_UI.font);
  }
  g.restore();
}

// ─── slider / detent scale ───────────────────────────────────────────────────

/** Index of the detent nearest to fraction f (0…1) across a scale of n detents. */
export function detentAt(f: number, n: number): number {
  if (n <= 1) return 0;
  return Math.max(0, Math.min(n - 1, Math.round(Math.max(0, Math.min(1, f)) * (n - 1))));
}

/** x of detent i within the slider track of rect r (shared by drawing and hit-testing). */
export function detentX(r: Rect, i: number, n: number): number {
  const pad = r.h * 0.45;
  return n <= 1 ? r.x + r.w / 2 : r.x + pad + ((r.w - 2 * pad) * i) / (n - 1);
}

/** Fraction along the track for a hit at texture x (inverse of detentX). */
export function trackFraction(r: Rect, x: number): number {
  const pad = r.h * 0.45;
  return Math.max(0, Math.min(1, (x - r.x - pad) / Math.max(1, r.w - 2 * pad)));
}

/**
 * Detent slider: a machined track with a tick scale, the current detent marked by a value flag
 * (a small plate with the value, on a stem to the track). Tapping anywhere snaps to the nearest detent.
 */
export function drawSlider(g: G, r: Rect, n: number, index: number, valueText: string, s: KeyState = {}) {
  const lw = Math.max(XR_MIN_STROKE, Math.round(r.h * 0.022));
  g.save();
  // well
  chamferRect(g, r.x, r.y, r.w, r.h, Math.max(3, Math.min(r.h * 0.1, 8)));
  g.fillStyle = XR_UI.bg0;
  g.fill();
  g.lineWidth = lw;
  g.strokeStyle = s.hover && !s.disabled ? XR_UI.cyanDim : XR_UI.line;
  g.stroke();
  const ty = r.y + r.h * 0.74;
  const x0 = detentX(r, 0, n);
  const x1 = detentX(r, n - 1, n);
  // track slot
  g.fillStyle = '#05070a';
  const tw2 = Math.max(lw * 2, Math.round(r.h * 0.07));
  g.fillRect(x0, ty - tw2 / 2, x1 - x0, tw2);
  g.fillStyle = 'rgba(255,255,255,0.08)';
  g.fillRect(x0, ty + tw2 / 2, x1 - x0, XR_MIN_STROKE);
  // filled part up to the current detent
  const xi = detentX(r, index, n);
  g.fillStyle = s.disabled ? XR_UI.hint : XR_UI.cyan;
  g.fillRect(x0, ty - tw2 / 2 + 1, xi - x0, tw2 - 2);
  // tick scale: major ticks at every detent, minor halfway
  for (let i = 0; i < n; i++) {
    const x = detentX(r, i, n);
    g.fillStyle = i <= index && !s.disabled ? XR_UI.alu : XR_UI.hint;
    g.fillRect(Math.round(x - lw / 2), ty + tw2 / 2 + r.h * 0.03, lw, r.h * 0.14);
    if (i < n - 1) {
      const xm = (x + detentX(r, i + 1, n)) / 2;
      g.fillStyle = XR_UI.lineFaint;
      g.fillRect(Math.round(xm - lw / 2), ty + tw2 / 2 + r.h * 0.03, lw, r.h * 0.07);
    }
  }
  // value flag: plate over the current detent with a stem down to the track
  g.font = `500 ${r.h * XR_TYPE.unit * 1.25}px ${XR_UI.mono}`;
  const tw = g.measureText(valueText).width;
  const fw = Math.min(r.w * 0.5, tw + r.h * 0.36);
  const fh = r.h * 0.46;
  const fx = Math.max(r.x + lw * 2, Math.min(r.x + r.w - lw * 2 - fw, xi - fw / 2));
  const fy = r.y + r.h * 0.1 + (s.pressed ? keyTravel(r.h) * 0.4 : 0);
  // stem and tag in bare aluminium (cyan stays on the filled track: the one accent)
  g.fillStyle = s.disabled ? XR_UI.hint : XR_UI.alu;
  g.fillRect(Math.round(xi - lw / 2), fy + fh, lw, ty - fy - fh);
  chamferRect(g, fx, fy, fw, fh, Math.min(4, fh * 0.15));
  g.fillStyle = s.disabled ? '#1e242c' : s.hover ? XR_UI.ink : XR_UI.alu;
  g.fill();
  g.fillStyle = s.disabled ? XR_UI.hint : XR_UI.bg0;
  g.textBaseline = 'middle';
  fitText(g, valueText, fx + fw / 2, fy + fh / 2 + 1, fw - r.h * 0.12, r.h * XR_TYPE.unit * 1.25, '600', 'center', XR_UI.mono);
  g.restore();
}

// ─── radial wheel sectors (for XrPalette, owned by the wheel session) ────────

/** Style for radial wheels so they match the panels. Angles in radians, canvas convention (y down). */
export const XR_WHEEL = {
  /** gap between sectors, as an arc length in px at the outer radius */
  gapPx: 10,
  /** hub (centre plate) radius as a fraction of the outer radius */
  hubFrac: 0.34,
  /** icon size as a fraction of the ring width */
  iconFrac: 0.3,
  /** legend size as a fraction of the ring width */
  labelFrac: 0.13,
};

/**
 * One wheel sector as a physical key: an annular slice with straight radial gaps, cap on a skirt,
 * lit LED on the outer rim when active, sinks when pressed. Same states and colours as drawKey.
 * Returns the sector centroid (for the icon and legend).
 */
export function drawSectorKey(g: G, cx: number, cy: number, r0: number, r1: number, a0: number, a1: number, s: KeyState): { x: number; y: number } {
  const gapOuter = XR_WHEEL.gapPx / 2 / r1;
  const gapInner = XR_WHEEL.gapPx / 2 / Math.max(1, r0);
  const d = keyTravel(r1 - r0) * 0.8;
  const lw = Math.max(XR_MIN_STROKE, Math.round((r1 - r0) * 0.018));
  const path = (ri: number, ro: number) => {
    g.beginPath();
    g.arc(cx, cy, ro, a0 + gapOuter, a1 - gapOuter);
    g.arc(cx, cy, ri, a1 - gapInner, a0 + gapInner, true);
    g.closePath();
  };
  g.save();
  path(r0, r1);
  g.fillStyle = XR_UI.bg0;
  g.fill();
  const lift = s.disabled || s.pressed ? 0 : s.hover ? d * 1.5 : d;
  if (lift) {
    path(r0 + lw, r1 - lw);
    g.fillStyle = '#0f1317';
    g.fill();
  }
  // the cap: shrink the outer radius by the lift so the skirt shows on the rim side
  path(r0 + lw, r1 - lw - lift);
  g.fillStyle = s.disabled ? '#151a20' : s.pressed ? '#1a1f26' : s.hover ? XR_UI.bg4 : XR_UI.bg3;
  g.fill();
  if (!s.disabled && !s.pressed) brushPath(g, 0.35);
  g.lineWidth = lw;
  g.strokeStyle = s.disabled ? XR_UI.lineFaint : s.hover || (s.pressed && s.active) ? XR_UI.cyanDim : XR_UI.line;
  g.stroke();
  const am = (a0 + a1) / 2;
  if (s.active || s.led) {
    const lr = Math.max(4, (r1 - r0) * 0.045);
    const rr = r1 - lw - lift - lr * 2.4;
    drawLed(g, cx + Math.cos(am) * rr, cy + Math.sin(am) * rr, lr, !!s.active && !s.disabled);
  }
  g.restore();
  const rm = (r0 + r1) / 2 - lift / 2 + (s.pressed ? d * 0.3 : 0);
  return { x: cx + Math.cos(am) * rm, y: cy + Math.sin(am) * rm };
}

/**
 * Word-wraps text to maxW px in the given font, at most maxLines lines (the last one may then be
 * cut with "…" by fitText). Canvas text has no automatic wrapping.
 */
export function wrapToWidth(g: G, text: string, maxW: number, font: string, maxLines = 2): string[] {
  g.font = font;
  const out: string[] = [];
  let line = '';
  const words = text.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    const next = line ? `${line} ${w}` : w;
    if (line && g.measureText(next).width > maxW) {
      out.push(line);
      line = w;
      if (out.length === maxLines - 1) {
        line = words.slice(i).join(' ');
        break;
      }
    } else line = next;
  }
  if (line) out.push(line);
  return out.slice(0, maxLines);
}
