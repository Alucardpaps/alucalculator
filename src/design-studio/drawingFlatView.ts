/**
 * SVG of the flat pattern view and the bend table for a sheet-metal part sheet.
 * Rendering only — every value comes from DrawingFlatPattern (drawingFlatPattern.ts).
 *
 * Conventions (Normative Tier):
 *  - developed view with its own scale label when it differs from the sheet (ISO 128-3, ISO 5455);
 *  - outline and cut-outs as continuous wide lines, bend lines as thin long-dash double-dot lines
 *    (ISO 128-2 type 05) carrying direction, angle and inside radius, numbered by balloons that
 *    match the bend table (ISO 6433 item references);
 *  - overall flat size and hole positions as running dimensions from the datum corner (ISO 129-1);
 *  - centre marks on round cut-outs (ISO 128-2 type 04).
 */
import { bendTableHeader, bendTableRows, fmtFlat, type DrawingFlatPattern } from './drawingFlatPattern';

export interface FlatStyle {
  primary: string;
  secondary: string;
  text: string;
  text2: string;
  centre: string;
  bg: string;
  headerBg: string;
  rowEven: string;
  rowOdd: string;
}

type Tr = (en: string, tr: string) => string;
const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const f1 = (n: number) => n.toFixed(1);

/** Largest ISO 5455 scale ≤ maxScale that fits the flat blank (plus dimension room) into the box. */
export function flatViewScale(fp: DrawingFlatPattern, boxW: number, boxH: number, unitsPerMm: number, maxScale: number, scales: number[]): number {
  const roomW = Math.max(10, boxW - 70), roomH = Math.max(10, boxH - 70);
  const fit = Math.min(roomW / Math.max(1, fp.length), roomH / Math.max(1, fp.width)) / unitsPerMm;
  return scales.find((s) => s <= maxScale + 1e-9 && s <= fit) ?? scales[scales.length - 1];
}

export interface FlatViewResult { svg: string; rect: { x0: number; y0: number; x1: number; y1: number } }

export function renderFlatView(
  fp: DrawingFlatPattern,
  box: { x0: number; y0: number; x1: number; y1: number },
  scale: number,
  unitsPerMm: number,
  scaleLabel: string,
  st: FlatStyle,
  t: Tr,
  attrs = '',
): FlatViewResult {
  const k = scale * unitsPerMm;
  const cx = (box.x0 + box.x1) / 2, cy = (box.y0 + box.y1) / 2 + 6;
  const mx = (fp.bounds.x0 + fp.bounds.x1) / 2, my = (fp.bounds.y0 + fp.bounds.y1) / 2;
  const X = (x: number) => cx + (x - mx) * k;
  const Y = (y: number) => cy - (y - my) * k; // flat y up, sheet y down
  const path = (pts: Array<{ x: number; y: number }>) => pts.length ? `M ${pts.map((p) => `${f1(X(p.x))} ${f1(Y(p.y))}`).join(' L ')} Z` : '';
  const left = X(fp.bounds.x0), right = X(fp.bounds.x1), top = Y(fp.bounds.y1), bottom = Y(fp.bounds.y0);
  const out: string[] = [];

  // outline + cut-outs + reliefs (wide continuous lines, ISO 128-2 type 01.2)
  out.push(`<path d="${fp.outline.map(path).join(' ')}" fill="none" stroke="${st.primary}" stroke-width="1.1" stroke-linejoin="round" />`);
  for (const c of fp.cutouts) {
    if (c.circle) {
      const r = c.circle.r * k, x = X(c.circle.cx), y = Y(c.circle.cy), e = r + 3;
      out.push(`<circle cx="${f1(x)}" cy="${f1(y)}" r="${f1(r)}" fill="none" stroke="${st.primary}" stroke-width="0.9" />`,
        `<line x1="${f1(x - e)}" y1="${f1(y)}" x2="${f1(x + e)}" y2="${f1(y)}" stroke="${st.centre}" stroke-width="0.5" stroke-dasharray="6,2,1,2" />`,
        `<line x1="${f1(x)}" y1="${f1(y - e)}" x2="${f1(x)}" y2="${f1(y + e)}" stroke="${st.centre}" stroke-width="0.5" stroke-dasharray="6,2,1,2" />`);
    } else if (c.poly.length >= 3) {
      out.push(`<path d="${path(c.poly)}" fill="none" stroke="${st.primary}" stroke-width="0.9" />`);
    }
  }
  // cut-out sizes from the engine loops: Ø of round holes (grouped "n×"), bounding size of others
  {
    const groups = new Map<string, { label: string; at: { x: number; y: number }; r: number; n: number }>();
    for (const c of fp.cutouts) {
      if (c.circle) {
        const label = `Ø${fmtFlat(2 * c.circle.r, 2)}`;
        const g = groups.get(label);
        if (g) g.n++; else groups.set(label, { label, at: { x: c.circle.cx, y: c.circle.cy }, r: c.circle.r, n: 1 });
      } else if (c.poly.length >= 3) {
        const xs = c.poly.map((p) => p.x), ys = c.poly.map((p) => p.y);
        const w = Math.max(...xs) - Math.min(...xs), h = Math.max(...ys) - Math.min(...ys);
        const label = `${fmtFlat(w, 1)} × ${fmtFlat(h, 1)}`;
        const g = groups.get(label);
        if (g) g.n++; else groups.set(label, { label, at: { x: Math.max(...xs), y: Math.max(...ys) }, r: 0, n: 1 });
      }
    }
    for (const g of groups.values()) {
      const x = X(g.at.x) + g.r * k * 0.7, y = Y(g.at.y) - g.r * k * 0.7;
      out.push(`<line x1="${f1(x)}" y1="${f1(y)}" x2="${f1(x + 8)}" y2="${f1(y - 8)}" stroke="${st.primary}" stroke-width="0.5" />`,
        `<text x="${f1(x + 9)}" y="${f1(y - 9)}" font-size="6.8" font-weight="800" fill="${st.text}">${esc(`${g.n > 1 ? `${g.n}× ` : ''}${g.label}`)}</text>`);
    }
  }
  for (const s of fp.slits) out.push(`<line x1="${f1(X(s.a.x))}" y1="${f1(Y(s.a.y))}" x2="${f1(X(s.b.x))}" y2="${f1(Y(s.b.y))}" stroke="${st.primary}" stroke-width="0.8" />`);

  // bend lines (ISO 128-2 type 05, thin) with direction, angle, inside radius and balloon
  for (const b of fp.bends) {
    const x0 = X(b.p0.x), y0 = Y(b.p0.y), x1 = X(b.p1.x), y1 = Y(b.p1.y);
    const L = Math.hypot(x1 - x0, y1 - y0) || 1;
    const ux = (x1 - x0) / L, uy = (y1 - y0) / L;
    out.push(`<line class="bend-line" data-bend="${b.no}" x1="${f1(x0 - ux * 4)}" y1="${f1(y0 - uy * 4)}" x2="${f1(x1 + ux * 4)}" y2="${f1(y1 + uy * 4)}" stroke="${st.primary}" stroke-width="0.5" stroke-dasharray="12,2,1.5,2,1.5,2" />`);
    const bx = x1 + ux * 12, by = y1 + uy * 12;
    out.push(`<circle cx="${f1(bx)}" cy="${f1(by)}" r="5.5" fill="${st.bg}" stroke="${st.primary}" stroke-width="0.7" />`,
      `<text x="${f1(bx)}" y="${f1(by + 2.6)}" text-anchor="middle" font-size="7" font-weight="800" fill="${st.text}">${b.no}</text>`);
    let ang = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
    if (ang > 90) ang -= 180;
    if (ang < -90) ang += 180;
    const tx = (x0 + x1) / 2 - uy * 4, ty = (y0 + y1) / 2 + ux * 4;
    const label = `${b.direction === 'up' ? '▲' : '▼'} ${b.direction === 'up' ? t('UP', 'YUKARI') : t('DOWN', 'AŞAĞI')} ${fmtFlat(b.angle, 1)}° R${fmtFlat(b.radius, 2)}`;
    out.push(`<text x="${f1(tx)}" y="${f1(ty)}" text-anchor="middle" transform="rotate(${ang.toFixed(1)} ${f1(tx)} ${f1(ty)})" font-size="6.5" font-weight="700" fill="${st.text2}">${esc(label)}</text>`);
  }

  // overall flat size (ISO 129-1)
  const dimH = (y: number, a: number, b: number, text: string) =>
    `<line x1="${f1(a)}" y1="${f1(y)}" x2="${f1(b)}" y2="${f1(y)}" stroke="${st.primary}" stroke-width="0.7" marker-start="url(#arrow)" marker-end="url(#arrow)" />` +
    `<text x="${f1((a + b) / 2)}" y="${f1(y - 2.5)}" text-anchor="middle" font-size="7.5" font-weight="800" fill="${st.text}">${esc(text)}</text>`;
  const dimV = (x: number, a: number, b: number, text: string) =>
    `<line x1="${f1(x)}" y1="${f1(a)}" x2="${f1(x)}" y2="${f1(b)}" stroke="${st.primary}" stroke-width="0.7" marker-start="url(#arrow)" marker-end="url(#arrow)" />` +
    `<text x="${f1(x - 2.5)}" y="${f1((a + b) / 2)}" text-anchor="middle" transform="rotate(-90 ${f1(x - 2.5)} ${f1((a + b) / 2)})" font-size="7.5" font-weight="800" fill="${st.text}">${esc(text)}</text>`;
  const ext = (x0: number, y0: number, x1: number, y1: number) => `<line x1="${f1(x0)}" y1="${f1(y0)}" x2="${f1(x1)}" y2="${f1(y1)}" stroke="${st.primary}" stroke-width="0.45" />`;
  out.push(ext(left, bottom + 2, left, bottom + 18), ext(right, bottom + 2, right, bottom + 18), dimH(bottom + 15, left, right, fmtFlat(fp.length, 1)));
  out.push(ext(left - 2, top, left - 18, top), ext(left - 2, bottom, left - 18, bottom), dimV(left - 15, top, bottom, fmtFlat(fp.width, 1)));

  // round cut-out positions: running dimensions from the datum corner (x0, y0)
  // round holes by their centre, other cut-outs (slots, rectangles) by the centre of their loop
  const circles = fp.cutouts.map((c) => {
    if (c.circle) return c.circle;
    if (c.poly.length < 3) return null;
    const xs0 = c.poly.map((p) => p.x), ys0 = c.poly.map((p) => p.y);
    return { cx: (Math.min(...xs0) + Math.max(...xs0)) / 2, cy: (Math.min(...ys0) + Math.max(...ys0)) / 2, r: 0 };
  }).filter((c): c is { cx: number; cy: number; r: number } => !!c);
  const uniq = (vals: number[]) => [...new Set(vals.map((v) => Math.round(v * 10) / 10))].sort((a, b) => a - b).slice(0, 10);
  const xs = uniq(circles.map((c) => c.cx - fp.bounds.x0)).filter((v) => v > 0.05);
  const ys = uniq(circles.map((c) => c.cy - fp.bounds.y0)).filter((v) => v > 0.05);
  if (xs.length) {
    const yl = top - 14;
    out.push(`<line x1="${f1(left)}" y1="${f1(yl)}" x2="${f1(X(fp.bounds.x0 + xs[xs.length - 1]))}" y2="${f1(yl)}" stroke="${st.primary}" stroke-width="0.7" />`,
      `<circle cx="${f1(left)}" cy="${f1(yl)}" r="2.2" fill="none" stroke="${st.primary}" stroke-width="0.7" />`, ext(left, top - 2, left, yl - 3));
    let last = -Infinity;
    for (const v of xs) {
      const x = X(fp.bounds.x0 + v);
      const bump = x - last < 9 ? 22 : 0;
      last = x;
      out.push(ext(x, top - 2, x, yl - 3), `<text x="${f1(x + 2.5)}" y="${f1(yl - 4 - bump)}" font-size="6.5" font-weight="800" fill="${st.text}" transform="rotate(-90 ${f1(x + 2.5)} ${f1(yl - 4 - bump)})">${fmtFlat(v, 1)}</text>`);
    }
  }
  if (ys.length) {
    const xl = right + 14;
    out.push(`<line x1="${f1(xl)}" y1="${f1(bottom)}" x2="${f1(xl)}" y2="${f1(Y(fp.bounds.y0 + ys[ys.length - 1]))}" stroke="${st.primary}" stroke-width="0.7" />`,
      `<circle cx="${f1(xl)}" cy="${f1(bottom)}" r="2.2" fill="none" stroke="${st.primary}" stroke-width="0.7" />`, ext(right + 2, bottom, xl + 3, bottom));
    let last = Infinity;
    for (const v of ys) {
      const y = Y(fp.bounds.y0 + v);
      const bump = last - y < 9 ? 22 : 0;
      last = y;
      out.push(ext(right + 2, y, xl + 3, y), `<text x="${f1(xl + 4 + bump)}" y="${f1(y + 2.3)}" font-size="6.5" font-weight="800" fill="${st.text}">${fmtFlat(v, 1)}</text>`);
    }
  }

  // title + grain direction (only when the part stores one)
  out.push(`<text x="${f1(cx)}" y="${f1(box.y0 + 10)}" text-anchor="middle" font-size="10" font-weight="800" fill="${st.text}">${esc(t('FLAT PATTERN', 'AÇINIM'))} (${esc(scaleLabel)})</text>`);
  if (fp.grain) {
    const gx = right - 30, gy = bottom + 30;
    const [dx, dy] = fp.grain === 'x' ? [24, 0] : [0, -24];
    out.push(`<line x1="${f1(gx)}" y1="${f1(gy)}" x2="${f1(gx + dx)}" y2="${f1(gy + dy)}" stroke="${st.primary}" stroke-width="0.8" marker-end="url(#arrow)" />`,
      `<text x="${f1(gx)}" y="${f1(gy + 9)}" font-size="6" fill="${st.text2}">${esc(t('rolling direction', 'hadde yönü'))}</text>`);
  }

  const rect = { x0: Math.min(left - 24, box.x0), y0: box.y0, x1: Math.max(right + 30, box.x0), y1: bottom + 22 };
  return { svg: `<g class="flat-view" data-dim="flat-view"${attrs}>${out.join('')}</g>`, rect };
}

export const BEND_TABLE_W = 460;
export const bendTableHeight = (fp: DrawingFlatPattern, maxRows = 12) => 14 + 16 + Math.min(fp.bends.length, maxRows) * 13;

/** Bend table (DIN 6935 values from the engine), numbered like the balloons. */
export function renderBendTable(fp: DrawingFlatPattern, x: number, y: number, st: FlatStyle, t: Tr, attrs = '', maxRows = 12): string {
  const rows = bendTableRows(fp, t).slice(0, maxRows);
  const cols = [0, 34, 104, 164, 224, 284, 372, BEND_TABLE_W];
  const heads = [t('No.', 'No'), t('Direction', 'Yön'), t('Angle', 'Açı'), 'Ri [mm]', 'K', 'BA [mm]', 'BD [mm]'];
  const h = bendTableHeight(fp, maxRows);
  const body = rows.map((r, i) => {
    const ry = 30 + i * 13;
    return `<rect x="0" y="${ry}" width="${BEND_TABLE_W}" height="13" fill="${i % 2 ? st.rowOdd : st.rowEven}" />` +
      r.map((c, j) => `<text x="${cols[j] + 6}" y="${ry + 9.3}" font-size="7.3" font-family="monospace" font-weight="${j === 0 ? 900 : 700}" fill="${st.text}">${esc(c)}</text>`).join('');
  }).join('');
  return `<g class="bend-table" data-dim="bend-table"${attrs}><g transform="translate(${f1(x)} ${f1(y)})">
    <rect x="0" y="0" width="${BEND_TABLE_W}" height="${h}" fill="${st.bg}" stroke="${st.primary}" stroke-width="1.2" rx="3" />
    <text x="6" y="10" font-size="7" font-weight="700" fill="${st.text2}">${esc(bendTableHeader(fp, t))}</text>
    <rect x="0" y="14" width="${BEND_TABLE_W}" height="16" fill="${st.headerBg}" />
    ${heads.map((hd, j) => `<text x="${cols[j] + 6}" y="25" font-size="7.5" font-weight="800" fill="#ffffff">${esc(hd)}</text>`).join('')}
    ${body}
    ${cols.slice(1, -1).map((c) => `<line x1="${c}" y1="14" x2="${c}" y2="${h}" stroke="${st.secondary}" stroke-width="0.6" />`).join('')}
    <text x="0" y="-5" font-size="8.5" font-weight="900" fill="${st.primary}" letter-spacing="0.5">${esc(t('BEND TABLE (DIN 6935)', 'BÜKÜM TABLOSU (DIN 6935)'))}</text>
  </g></g>`;
}
