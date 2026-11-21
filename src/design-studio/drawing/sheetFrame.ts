/**
 * Sheet frame, zone grid, projection symbol and revision block for technical drawings.
 *
 * Pure string builders (no React, no DOM). Sheet units follow technicalDrawingGenerator.ts:
 * A3 landscape = 1188 x 840 units = 420 x 297 mm, i.e. unitsPerMm = 1188/420 for every size.
 *
 * Methodology tier: Normative (ISO 5457 sheets/frames, ISO 5456-2 projection symbol,
 * ISO 7200 revision block, ISO 5455 scales, ISO 216 sizes).
 * UNVERIFIED (from memory, not checked against the standard text):
 *  - ISO 5457 borders 20 mm left / 10 mm elsewhere, ~50 mm zone fields with an even count,
 *    zone letters skipping I and O, 0.7 mm frame and centring marks.
 *  - ISO 5456-2 symbol proportions.
 *  - ISO 5455 recommended scale list.
 */

export type SheetSize = 'A4' | 'A3' | 'A2' | 'A1' | 'A0';
export type SheetOrientation = 'landscape' | 'portrait';

export interface SheetPalette {
  primary: string;
  secondary: string;
  text: string;
  text2: string;
  bg: string;
}

export interface SheetGeo {
  paperW: number; // mm
  paperH: number; // mm
  unitsPerMm: number;
  W: number; // sheet units
  H: number; // sheet units
}

export interface FrameRect {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
}

export interface ZoneLayout extends FrameRect {
  /** Number of fields along the horizontal edges (numbered 1..n, left to right). */
  cols: number;
  /** Number of fields along the vertical edges (lettered A.., top to bottom). */
  rows: number;
  colLabels: string[];
  rowLabels: string[];
}

/** ISO 216 trimmed sizes, portrait (short x long), mm. */
const ISO216: Record<SheetSize, [number, number]> = {
  A0: [841, 1189],
  A1: [594, 841],
  A2: [420, 594],
  A3: [297, 420],
  A4: [210, 297],
};

const UNITS_PER_MM = 1188 / 420;

const f1 = (n: number): string => n.toFixed(1);

function escapeXml(s: string): string {
  return (s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function sheetGeometry(size: SheetSize, orientation: SheetOrientation): SheetGeo {
  const [short, long] = ISO216[size];
  const paperW = orientation === 'landscape' ? long : short;
  const paperH = orientation === 'landscape' ? short : long;
  // W/H are rounded to whole units so the existing sheets stay exact (A3 = 1188 x 840, A4 landscape = 840 x 594);
  // 297 mm * 1188/420 = 840.09, i.e. the legacy sheet is 0.01 % off true scale.
  return {
    paperW,
    paperH,
    unitsPerMm: UNITS_PER_MM,
    W: Math.round(paperW * UNITS_PER_MM),
    H: Math.round(paperH * UNITS_PER_MM),
  };
}

const ZONE_LETTERS = 'ABCDEFGHJKLMNPQRSTUVWXYZ'.split(''); // I and O skipped

/** Even field count so that field length is closest to 50 mm (ISO 5457, from memory, unverified). */
function evenFieldCount(lengthMm: number): number {
  return Math.max(2, 2 * Math.round(lengthMm / 100));
}

/**
 * Drawing frame per ISO 5457 (from memory, unverified): 20 mm filing margin on the left,
 * 10 mm on the other three edges (A4-A0).
 */
export function frameLayout(geo: SheetGeo, opts?: { leftMm?: number; otherMm?: number }): ZoneLayout {
  const left = opts?.leftMm ?? 20;
  const other = opts?.otherMm ?? 10;
  const u = geo.unitsPerMm;
  const cols = evenFieldCount(geo.paperW - left - other);
  const rows = evenFieldCount(geo.paperH - 2 * other);
  return {
    x0: left * u,
    y0: other * u,
    x1: (geo.paperW - other) * u,
    y1: (geo.paperH - other) * u,
    cols,
    rows,
    colLabels: Array.from({ length: cols }, (_, i) => String(i + 1)),
    rowLabels: Array.from({ length: rows }, (_, i) => ZONE_LETTERS[i] ?? `Z${i - ZONE_LETTERS.length + 1}`),
  };
}

/** Zone reference such as "C4" of a sheet point (units). Points outside the frame are clamped. */
export function zoneOf(geo: SheetGeo, frame: ZoneLayout, x: number, y: number): string {
  void geo;
  const cw = (frame.x1 - frame.x0) / frame.cols;
  const rh = (frame.y1 - frame.y0) / frame.rows;
  const c = Math.min(frame.cols - 1, Math.max(0, Math.floor((x - frame.x0) / cw)));
  const r = Math.min(frame.rows - 1, Math.max(0, Math.floor((y - frame.y0) / rh)));
  return `${frame.rowLabels[r]}${frame.colLabels[c]}`;
}

export function renderSheetFrameSvg(geo: SheetGeo, pal: SheetPalette, opts?: { showZones?: boolean }): string {
  const showZones = opts?.showZones ?? true;
  const u = geo.unitsPerMm;
  const fr = frameLayout(geo);
  const wide = 0.7 * u;
  const thin = 0.25 * u;
  const tick = 5 * u; // zone ticks / centring marks extend 5 mm outside the frame
  const fs = 3.5 * u;
  const parts: string[] = [];

  // Trimming edge
  parts.push(`<rect x="0.0" y="0.0" width="${f1(geo.W)}" height="${f1(geo.H)}" fill="none" stroke="${pal.secondary}" stroke-width="${f1(thin)}"/>`);
  // Frame
  parts.push(
    `<rect x="${f1(fr.x0)}" y="${f1(fr.y0)}" width="${f1(fr.x1 - fr.x0)}" height="${f1(fr.y1 - fr.y0)}" fill="none" stroke="${pal.primary}" stroke-width="${f1(wide)}"/>`,
  );

  if (showZones) {
    const cw = (fr.x1 - fr.x0) / fr.cols;
    const rh = (fr.y1 - fr.y0) / fr.rows;
    const tw = f1(thin);
    // Outer boundary of the zone band, 5 mm outside the frame (inside the margin band)
    const bx0 = fr.x0 - tick;
    const bx1 = fr.x1 + tick;
    const by0 = fr.y0 - tick;
    const by1 = fr.y1 + tick;
    for (let i = 0; i <= fr.cols; i++) {
      const x = fr.x0 + i * cw;
      parts.push(`<line x1="${f1(x)}" y1="${f1(by0)}" x2="${f1(x)}" y2="${f1(fr.y0)}" stroke="${pal.primary}" stroke-width="${tw}"/>`);
      parts.push(`<line x1="${f1(x)}" y1="${f1(fr.y1)}" x2="${f1(x)}" y2="${f1(by1)}" stroke="${pal.primary}" stroke-width="${tw}"/>`);
    }
    for (let j = 0; j <= fr.rows; j++) {
      const y = fr.y0 + j * rh;
      parts.push(`<line x1="${f1(bx0)}" y1="${f1(y)}" x2="${f1(fr.x0)}" y2="${f1(y)}" stroke="${pal.primary}" stroke-width="${tw}"/>`);
      parts.push(`<line x1="${f1(fr.x1)}" y1="${f1(y)}" x2="${f1(bx1)}" y2="${f1(y)}" stroke="${pal.primary}" stroke-width="${tw}"/>`);
    }
    // Band outline
    parts.push(`<rect x="${f1(bx0)}" y="${f1(by0)}" width="${f1(bx1 - bx0)}" height="${f1(by1 - by0)}" fill="none" stroke="${pal.primary}" stroke-width="${tw}"/>`);
    const ty = (yc: number) => f1(yc + fs * 0.35);
    for (let i = 0; i < fr.cols; i++) {
      const xc = fr.x0 + (i + 0.5) * cw;
      const lab = escapeXml(fr.colLabels[i]);
      parts.push(`<text x="${f1(xc)}" y="${ty((by0 + fr.y0) / 2)}" text-anchor="middle" font-size="${f1(fs)}" fill="${pal.text2}">${lab}</text>`);
      parts.push(`<text x="${f1(xc)}" y="${ty((fr.y1 + by1) / 2)}" text-anchor="middle" font-size="${f1(fs)}" fill="${pal.text2}">${lab}</text>`);
    }
    for (let j = 0; j < fr.rows; j++) {
      const yc = fr.y0 + (j + 0.5) * rh;
      const lab = escapeXml(fr.rowLabels[j]);
      parts.push(`<text x="${f1((bx0 + fr.x0) / 2)}" y="${ty(yc)}" text-anchor="middle" font-size="${f1(fs)}" fill="${pal.text2}">${lab}</text>`);
      parts.push(`<text x="${f1((fr.x1 + bx1) / 2)}" y="${ty(yc)}" text-anchor="middle" font-size="${f1(fs)}" fill="${pal.text2}">${lab}</text>`);
    }
  }

  // Centring marks at the middle of each side (0.7 mm wide), 5 mm beyond the frame into the margin
  const mx = (fr.x0 + fr.x1) / 2;
  const my = (fr.y0 + fr.y1) / 2;
  const cm = (x1: number, y1: number, x2: number, y2: number) =>
    `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${pal.primary}" stroke-width="${f1(wide)}"/>`;
  parts.push(cm(mx, fr.y0 - tick, mx, fr.y0 + tick));
  parts.push(cm(mx, fr.y1 - tick, mx, fr.y1 + tick));
  parts.push(cm(fr.x0 - tick, my, fr.x0 + tick, my));
  parts.push(cm(fr.x1 - tick, my, fr.x1 + tick, my));

  return `<g data-layer="BORDER" font-family="Arial, Helvetica, sans-serif">${parts.join('')}</g>`;
}

/**
 * ISO 5456-2 projection method symbol: a truncated cone shown in two views (from memory, unverified).
 *
 * Derivation: the cone axis is horizontal, large end on the left. The circle pair (two concentric
 * circles: large and small end) is the view of the cone seen from the LEFT.
 *  - First angle: the object lies between the observer and the projection plane, so the view
 *    from the left is projected onto the plane behind the object and is placed on the RIGHT
 *    of the front (side) view -> trapezoid on the left, circles on the right.
 *  - Third angle: the plane lies between observer and object, so the view from the left is
 *    placed on the LEFT of the front view -> circles on the left, trapezoid on the right.
 * In both the large end faces left (towards the left-view observer), so in third angle the
 * large end of the trapezoid touches the circle side.
 *
 * Proportions (from memory, unverified): large diameter h, small diameter 0.5 h, length 1.5 h,
 * gap between views 0.5 h. Wide lines 0.5 mm, narrow lines 0.25 mm, centre lines chain dashed.
 * Origin = top-left of the symbol; returns the symbol width.
 */
export function projectionSymbolSvg(
  method: 'first-angle' | 'third-angle',
  h: number,
  pal: SheetPalette,
): { svg: string; w: number } {
  const wide = 0.5 * UNITS_PER_MM;
  const narrow = 0.25 * UNITS_PER_MM;
  const L = 1.5 * h;
  const gap = 0.5 * h;
  const R = h / 2;
  const r = h / 4;
  const cy = h / 2;
  const w = L + gap + h;
  const first = method === 'first-angle';
  const trapX = first ? 0 : h + gap; // left edge of the trapezoid
  const circX = first ? L + gap + R : R; // circle centre x
  // Large end on the left in both layouts
  const pts = [
    [trapX, cy - R],
    [trapX + L, cy - r],
    [trapX + L, cy + r],
    [trapX, cy + R],
  ]
    .map(([x, y]) => `${f1(x)},${f1(y)}`)
    .join(' ');
  const ext = 0.15 * h;
  const dash = `${f1(0.6 * h)} ${f1(0.08 * h)} ${f1(0.08 * h)} ${f1(0.08 * h)}`;
  const cl = (x1: number, y1: number, x2: number, y2: number) =>
    `<line x1="${f1(x1)}" y1="${f1(y1)}" x2="${f1(x2)}" y2="${f1(y2)}" stroke="${pal.primary}" stroke-width="${f1(narrow)}" stroke-dasharray="${dash}"/>`;
  const svg =
    `<g data-layer="BORDER" data-projection="${method}">` +
    `<polygon points="${pts}" fill="none" stroke="${pal.primary}" stroke-width="${f1(wide)}" stroke-linejoin="round"/>` +
    `<circle cx="${f1(circX)}" cy="${f1(cy)}" r="${f1(R)}" fill="none" stroke="${pal.primary}" stroke-width="${f1(wide)}"/>` +
    `<circle cx="${f1(circX)}" cy="${f1(cy)}" r="${f1(r)}" fill="none" stroke="${pal.primary}" stroke-width="${f1(wide)}"/>` +
    // horizontal centre line through both views
    cl(-ext, cy, w + ext, cy) +
    // vertical centre line through the circles
    cl(circX, cy - R - ext, circX, cy + R + ext) +
    `</g>`;
  return { svg, w };
}

export interface RevisionRow {
  rev: string;
  date: string;
  description: string;
  by?: string;
}

/** Local counterpart of fitSvgText in technicalDrawingGenerator.ts (0.58 em glyph estimate). */
function fitText(raw: string, maxW: number, size: number, minSize = size * 0.8): { text: string; size: number } {
  const CHAR_W = 0.58;
  const s = raw ?? '';
  if (s.length * CHAR_W * size <= maxW) return { text: escapeXml(s), size };
  const shrunk = maxW / (s.length * CHAR_W);
  if (shrunk >= minSize) return { text: escapeXml(s), size: Number(shrunk.toFixed(2)) };
  const maxChars = Math.max(1, Math.floor(maxW / (CHAR_W * minSize)) - 1);
  return { text: escapeXml(`${s.slice(0, maxChars).trimEnd()}…`), size: minSize };
}

/**
 * ISO 7200 revision block. (x, y) is the bottom-left corner; the header row sits at the bottom
 * and revisions stack upward (rows[0] next to the header, latest at the top). At most the last
 * 6 rows are shown. Row height 5 mm.
 */
export function revisionTableSvg(
  rows: RevisionRow[],
  x: number,
  y: number,
  w: number,
  pal: SheetPalette,
  labels: { rev: string; date: string; desc: string; by: string },
): { svg: string; h: number } {
  const rowH = 5 * UNITS_PER_MM;
  const shown = rows.slice(-6);
  const n = shown.length + 1;
  const h = n * rowH;
  const top = y - h;
  const colW = [0.1, 0.2, 0.55, 0.15].map((k) => k * w);
  const colX = [x, x + colW[0], x + colW[0] + colW[1], x + colW[0] + colW[1] + colW[2], x + w];
  const lw = f1(0.35 * UNITS_PER_MM);
  const size = 2.5 * UNITS_PER_MM;
  const pad = 1 * UNITS_PER_MM;
  const parts: string[] = [];
  parts.push(`<rect x="${f1(x)}" y="${f1(top)}" width="${f1(w)}" height="${f1(h)}" fill="${pal.bg}" stroke="${pal.primary}" stroke-width="${lw}"/>`);
  for (let i = 1; i < n; i++) {
    const ly = top + i * rowH;
    parts.push(`<line x1="${f1(x)}" y1="${f1(ly)}" x2="${f1(x + w)}" y2="${f1(ly)}" stroke="${pal.primary}" stroke-width="${lw}"/>`);
  }
  for (let c = 1; c < 4; c++) {
    parts.push(`<line x1="${f1(colX[c])}" y1="${f1(top)}" x2="${f1(colX[c])}" y2="${f1(y)}" stroke="${pal.primary}" stroke-width="${lw}"/>`);
  }
  const cell = (txt: string, c: number, rowTop: number, fill: string, bold = false) => {
    const f = fitText(txt, colW[c] - 2 * pad, size);
    return `<text x="${f1(colX[c] + pad)}" y="${f1(rowTop + rowH / 2 + f.size * 0.35)}" font-size="${f1(f.size)}"${bold ? ' font-weight="bold"' : ''} fill="${fill}">${f.text}</text>`;
  };
  // header row (bottom)
  const hTop = y - rowH;
  [labels.rev, labels.date, labels.desc, labels.by].forEach((t, c) => parts.push(cell(t, c, hTop, pal.text2, true)));
  // revisions: rows[0] directly above the header, latest at the top
  shown.forEach((r, i) => {
    const rt = hTop - (i + 1) * rowH;
    parts.push(cell(r.rev, 0, rt, pal.text), cell(r.date, 1, rt, pal.text), cell(r.description, 2, rt, pal.text), cell(r.by ?? '', 3, rt, pal.text));
  });
  return { svg: `<g data-layer="TITLE_BLOCK" font-family="Arial, Helvetica, sans-serif">${parts.join('')}</g>`, h };
}

/**
 * ISO 5455 recommended scales (source: ISO 5455, from memory, unverified), as numeric ratios
 * drawing : object. Enlargement 50:1 .. 2:1, full size 1:1, reduction 1:2 .. 1:1000.
 */
export const PREFERRED_SCALES: readonly number[] = [
  50, 20, 10, 5, 2, 1, 1 / 2, 1 / 5, 1 / 10, 1 / 20, 1 / 50, 1 / 100, 1 / 200, 1 / 500, 1 / 1000,
];

/**
 * Intermediate scales used only when allowIntermediate is set. ISO 5455 does not list 1:2.5 or
 * 1:4 as recommended scales (they are common in industry practice but non-standard).
 */
const INTERMEDIATE_SCALES: readonly number[] = [1 / 2.5, 1 / 4];

/** Largest preferred scale not exceeding the required scale (mm drawing per mm object). */
export function chooseScale(requiredMmPerMm: number, opts?: { allowIntermediate?: boolean }): number {
  const list = (opts?.allowIntermediate ? [...PREFERRED_SCALES, ...INTERMEDIATE_SCALES] : [...PREFERRED_SCALES]).sort(
    (a, b) => b - a,
  );
  const eps = 1e-9;
  for (const s of list) if (s <= requiredMmPerMm * (1 + eps)) return s;
  return list[list.length - 1];
}
