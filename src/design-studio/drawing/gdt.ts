/**
 * Geometrical tolerancing (ISO 1101) and datum feature (ISO 5459) rules + SVG rendering.
 * Pure, no React / DOM.
 *
 * Methodology — Normative Tier: ISO 1101:2017 (characteristics, frame layout, Ø zones),
 * ISO 5459:2011 (datum indicator), ISO 2692 (M / L modifiers).
 * NOTE: from memory, verify against ISO 1101:2017 before production use.
 *
 * Every characteristic symbol is drawn as SVG geometry (lines / circles / paths), never as a font
 * glyph, so the DXF export of the sheet keeps them. Only letters, digits and the Ø sign are text.
 */
import type { GdtCharacteristic, GdtFrame, DatumFeature } from '@/design-studio/drawingAnnotations';

export type GdtGroup = 'form' | 'orientation' | 'location' | 'runout' | 'profile';

export interface GdtInfo {
  group: GdtGroup;
  needsDatum: 'never' | 'required' | 'optional';
  /** a Ø (cylindrical) tolerance zone is allowed */
  diameterAllowed: boolean;
  label: string;
}

export const GDT_INFO: Record<GdtCharacteristic, GdtInfo> = {
  straightness: { group: 'form', needsDatum: 'never', diameterAllowed: true, label: 'Straightness' },
  flatness: { group: 'form', needsDatum: 'never', diameterAllowed: false, label: 'Flatness' },
  circularity: { group: 'form', needsDatum: 'never', diameterAllowed: false, label: 'Circularity' },
  cylindricity: { group: 'form', needsDatum: 'never', diameterAllowed: false, label: 'Cylindricity' },
  'profile-line': { group: 'profile', needsDatum: 'optional', diameterAllowed: false, label: 'Profile of a line' },
  'profile-surface': { group: 'profile', needsDatum: 'optional', diameterAllowed: false, label: 'Profile of a surface' },
  parallelism: { group: 'orientation', needsDatum: 'required', diameterAllowed: true, label: 'Parallelism' },
  perpendicularity: { group: 'orientation', needsDatum: 'required', diameterAllowed: true, label: 'Perpendicularity' },
  angularity: { group: 'orientation', needsDatum: 'required', diameterAllowed: true, label: 'Angularity' },
  position: { group: 'location', needsDatum: 'optional', diameterAllowed: true, label: 'Position' },
  concentricity: { group: 'location', needsDatum: 'required', diameterAllowed: true, label: 'Concentricity' },
  symmetry: { group: 'location', needsDatum: 'required', diameterAllowed: false, label: 'Symmetry' },
  'circular-runout': { group: 'runout', needsDatum: 'required', diameterAllowed: false, label: 'Circular run-out' },
  'total-runout': { group: 'runout', needsDatum: 'required', diameterAllowed: false, label: 'Total run-out' },
};

/** Surface form tolerances where an MMC / LMC modifier is meaningless (no size feature). */
const NO_MODIFIER: GdtCharacteristic[] = ['flatness', 'circularity', 'cylindricity', 'profile-line', 'profile-surface'];

const datumLetter = (d: string) => d.replace(/\(.*\)/, '').trim().toUpperCase();

/** Human-readable problems of a frame (empty array = valid). */
export function validateGdtFrame(f: GdtFrame): string[] {
  const out: string[] = [];
  const info = GDT_INFO[f.characteristic];
  if (!info) return [`Unknown characteristic "${String(f.characteristic)}"`];
  if (!Number.isFinite(f.tolerance) || f.tolerance <= 0) out.push('Tolerance must be greater than 0');
  if (f.diameterZone && !info.diameterAllowed) out.push(`${info.label}: a Ø tolerance zone is not allowed`);
  const n = f.datums.length;
  if (info.needsDatum === 'never' && n > 0) out.push(`${info.label}: a datum reference is not allowed`);
  if (info.needsDatum === 'required' && n === 0) out.push(`${info.label}: a datum reference is required`);
  if (n > 3) out.push('At most 3 datum references are allowed');
  const letters = f.datums.map(datumLetter);
  if (letters.some((l) => l === '')) out.push('Datum letter is empty');
  if (new Set(letters.filter(Boolean)).size !== letters.filter(Boolean).length) out.push('Duplicate datum letters');
  if (f.modifier && NO_MODIFIER.includes(f.characteristic)) out.push(`${info.label}: the M / L modifier is not allowed on a surface form tolerance`);
  return out;
}

/* ── SVG helpers ─────────────────────────────────────────────────────────────────────────── */

export interface GdtPalette { stroke: string; text: string; bg: string }
export interface GdtLineWidths { wide: number; narrow: number }

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
const n2 = (v: number) => String(Math.round(v * 100) / 100);
const fmtTol = (v: number) => (Number.isFinite(v) ? String(Math.round(v * 1000) / 1000) : '?');

const line = (x1: number, y1: number, x2: number, y2: number, pal: GdtPalette, w: number) =>
  `<line x1="${n2(x1)}" y1="${n2(y1)}" x2="${n2(x2)}" y2="${n2(y2)}" stroke="${pal.stroke}" stroke-width="${w}" stroke-linecap="round"/>`;
const circle = (cx: number, cy: number, r: number, pal: GdtPalette, w: number, fill = 'none') =>
  `<circle cx="${n2(cx)}" cy="${n2(cy)}" r="${n2(r)}" fill="${fill}" stroke="${pal.stroke}" stroke-width="${w}"/>`;
const path = (d: string, pal: GdtPalette, w: number, fill = 'none') =>
  `<path d="${d}" fill="${fill}" stroke="${pal.stroke}" stroke-width="${w}" stroke-linejoin="round" stroke-linecap="round"/>`;
const textEl = (x: number, y: number, size: number, s: string, pal: GdtPalette) =>
  `<text x="${n2(x)}" y="${n2(y)}" font-size="${n2(size)}" font-family="monospace" text-anchor="middle" dominant-baseline="central" fill="${pal.text}">${esc(s)}</text>`;

/** Filled triangle with its apex at (tx, ty), pointing along the unit vector (dx, dy), base `len` behind it. */
function arrowHead(tx: number, ty: number, dx: number, dy: number, len: number, half: number, pal: GdtPalette): string {
  const bx = tx - dx * len, by = ty - dy * len;
  const px = -dy * half, py = dx * half;
  return path(`M ${n2(tx)} ${n2(ty)} L ${n2(bx + px)} ${n2(by + py)} L ${n2(bx - px)} ${n2(by - py)} Z`, pal, 0.2, pal.stroke);
}

/** Characteristic symbol drawn inside the square at (x0, y0) of side h. */
function symbolSvg(c: GdtCharacteristic, x0: number, y0: number, h: number, pal: GdtPalette, w: number): string {
  const cx = x0 + h / 2, cy = y0 + h / 2, u = h * 0.28;
  const L = (a: number, b: number, c2: number, d: number) => line(cx + a * u, cy + b * u, cx + c2 * u, cy + d * u, pal, w);
  const arrow = (bx: number, by: number, tx: number, ty: number) => {
    const dx = tx - bx, dy = ty - by, m = Math.hypot(dx, dy) || 1;
    const ux = dx / m, uy = dy / m;
    const x1 = cx + bx * u, y1 = cy + by * u, x2 = cx + tx * u, y2 = cy + ty * u;
    return line(x1, y1, x2 - ux * u * 0.5, y2 - uy * u * 0.5, pal, w) + arrowHead(x2, y2, ux, uy, u * 0.6, u * 0.28, pal);
  };
  switch (c) {
    case 'straightness': return L(-1, 0, 1, 0);
    case 'flatness':
      return path(`M ${n2(cx - u)} ${n2(cy + 0.55 * u)} L ${n2(cx + 0.5 * u)} ${n2(cy + 0.55 * u)} L ${n2(cx + u)} ${n2(cy - 0.55 * u)} L ${n2(cx - 0.5 * u)} ${n2(cy - 0.55 * u)} Z`, pal, w);
    case 'circularity': return circle(cx, cy, 0.85 * u, pal, w);
    case 'cylindricity': {
      const r = 0.6 * u, t = (60 * Math.PI) / 180, dx = Math.cos(t), dy = -Math.sin(t), nx = Math.sin(t), ny = Math.cos(t), len = 1.05 * u;
      let s = circle(cx, cy, r, pal, w);
      for (const sg of [-1, 1]) {
        const px = cx + sg * r * nx, py = cy + sg * r * ny;
        s += line(px - dx * len, py - dy * len, px + dx * len, py + dy * len, pal, w);
      }
      return s;
    }
    case 'profile-line': return path(`M ${n2(cx - u)} ${n2(cy + 0.5 * u)} A ${n2(u)} ${n2(u)} 0 0 1 ${n2(cx + u)} ${n2(cy + 0.5 * u)}`, pal, w);
    case 'profile-surface': return path(`M ${n2(cx - u)} ${n2(cy + 0.5 * u)} A ${n2(u)} ${n2(u)} 0 0 1 ${n2(cx + u)} ${n2(cy + 0.5 * u)} Z`, pal, w);
    case 'parallelism': return L(-0.9, 0.8, -0.1, -0.8) + L(0.1, 0.8, 0.9, -0.8);
    case 'perpendicularity': return L(-1, 0.8, 1, 0.8) + L(0, 0.8, 0, -1);
    case 'angularity': return L(-1, 0.8, 1, 0.8) + L(-1, 0.8, 0.6, -0.8);
    case 'position': return circle(cx, cy, 0.6 * u, pal, w) + L(-1.05, 0, 1.05, 0) + L(0, -1.05, 0, 1.05);
    case 'concentricity': return circle(cx, cy, 0.4 * u, pal, w) + circle(cx, cy, 0.9 * u, pal, w);
    case 'symmetry': return L(-0.6, -0.55, 0.6, -0.55) + L(-1, 0, 1, 0) + L(-0.6, 0.55, 0.6, 0.55);
    case 'circular-runout': return arrow(-0.7, 0.8, 0.7, -0.8);
    case 'total-runout': return arrow(-0.7, 0.8, -0.1, -0.8) + arrow(0.1, 0.8, 0.7, -0.8) + L(-0.7, 0.8, 0.1, 0.8);
    default: return '';
  }
}

/** Material condition modifier: letter inside a small circle, centred at (cx, cy). */
function modifierSvg(m: 'M' | 'L', cx: number, cy: number, h: number, pal: GdtPalette, w: number): string {
  return circle(cx, cy, h * 0.2, pal, w) + textEl(cx, cy, h * 0.28, m, pal);
}

/** ISO 1101 feature control frame at (f.x, f.y) = top-left. Returns the SVG fragment and its size. */
export function renderGdtFrameSvg(
  f: GdtFrame, pal: GdtPalette, lw: GdtLineWidths, h = 14,
): { svg: string; w: number; h: number } {
  const fs = h * 0.5, cw = fs * 0.6;
  const valText = `${f.diameterZone ? 'Ø' : ''}${fmtTol(f.tolerance)}`;
  const modW = f.modifier ? h * 0.6 : 0;
  const valW = Math.max(h * 1.4, valText.length * cw + modW + h * 0.7);
  const datumW = f.datums.map((d) => Math.max(h, d.length * cw + h * 0.6));
  const widths = [h, valW, ...datumW];
  const total = widths.reduce((a, b) => a + b, 0);

  let svg = `<rect x="${n2(f.x)}" y="${n2(f.y)}" width="${n2(total)}" height="${n2(h)}" fill="${pal.bg}" stroke="${pal.stroke}" stroke-width="${lw.wide}"/>`;
  let x = f.x;
  widths.forEach((cwid, i) => {
    if (i > 0) svg += line(x, f.y, x, f.y + h, pal, lw.wide);
    const mid = x + cwid / 2, my = f.y + h / 2;
    if (i === 0) svg += symbolSvg(f.characteristic, x, f.y, h, pal, lw.narrow);
    else if (i === 1) {
      const tw = valText.length * cw;
      const startX = x + (cwid - tw - modW) / 2;
      svg += textEl(startX + tw / 2, my, fs, valText, pal);
      if (f.modifier) svg += modifierSvg(f.modifier, startX + tw + h * 0.35, my, h, pal, lw.narrow);
    } else svg += textEl(mid, my, fs, f.datums[i - 2], pal);
    x += cwid;
  });

  if (f.tx !== undefined && f.ty !== undefined && Number.isFinite(f.tx) && Number.isFinite(f.ty)) {
    const sides: Array<[number, number]> = [
      [f.x, f.y + h / 2], [f.x + total, f.y + h / 2], [f.x + total / 2, f.y], [f.x + total / 2, f.y + h],
    ];
    let best = sides[0], bd = Infinity;
    for (const s of sides) {
      const d = Math.hypot(f.tx - s[0], f.ty - s[1]);
      if (d < bd) { bd = d; best = s; }
    }
    if (bd > 1e-6) {
      const ux = (f.tx - best[0]) / bd, uy = (f.ty - best[1]) / bd;
      const hl = Math.min(h * 0.4, bd * 0.8);
      svg += line(best[0], best[1], f.tx - ux * hl, f.ty - uy * hl, pal, lw.narrow);
      svg += arrowHead(f.tx, f.ty, ux, uy, hl, h * 0.12, pal);
    }
  }

  return { svg: `<g class="gdt-frame" data-layer="ANNOTATION" data-gdt="${esc(f.id)}">${svg}</g>`, w: total, h };
}

/** ISO 5459 datum feature indicator: letter in a square joined to a filled triangle on the feature. */
export function renderDatumSvg(d: DatumFeature, pal: GdtPalette, lw: GdtLineWidths, h = 14): string {
  const tx = d.tx ?? d.x + h / 2;
  const ty = d.ty ?? d.y + h + 1.5 * h;
  const sides: Array<[number, number]> = [
    [d.x, d.y + h / 2], [d.x + h, d.y + h / 2], [d.x + h / 2, d.y], [d.x + h / 2, d.y + h],
  ];
  let best = sides[0], bd = Infinity;
  for (const s of sides) {
    const dist = Math.hypot(tx - s[0], ty - s[1]);
    if (dist < bd) { bd = dist; best = s; }
  }
  let svg = `<rect x="${n2(d.x)}" y="${n2(d.y)}" width="${n2(h)}" height="${n2(h)}" fill="${pal.bg}" stroke="${pal.stroke}" stroke-width="${lw.wide}"/>`;
  svg += textEl(d.x + h / 2, d.y + h / 2, h * 0.5, d.letter.toUpperCase(), pal);
  if (bd > 1e-6) {
    const ux = (tx - best[0]) / bd, uy = (ty - best[1]) / bd;
    const hl = Math.min(h * 0.45, bd * 0.8);
    // triangle: apex on the feature, base towards the square, leader joins the base centre
    svg += line(best[0], best[1], tx - ux * hl, ty - uy * hl, pal, lw.narrow);
    svg += arrowHead(tx, ty, ux, uy, hl, h * 0.2, pal);
  }
  return `<g class="gdt-datum" data-layer="ANNOTATION" data-datum="${esc(d.id)}">${svg}</g>`;
}
