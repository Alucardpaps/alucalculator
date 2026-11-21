/**
 * Technical-drawing sheet SVG -> DXF (AutoCAD R12 / AC1009) converter.
 *
 * Heuristic Tier (documented format spec + regression tests in src/tests/drawing-sheet-dxf.test.ts):
 *  - DXF structure and group codes: "AutoCAD R12 DXF Reference" (HEADER / TABLES / ENTITIES;
 *    LINE, CIRCLE, TEXT, POLYLINE/VERTEX/SEQEND). Group codes used from memory of that reference.
 *  - Line types: ISO 128-2 type 02 (dashed) and type 04 (long-dash dot) - dash/gap multiples of the
 *    line width d (UNVERIFIED, from memory: dash 12d, gap 3d; long dash 24d, gap 3d, dot 0.5d, gap 3d).
 *  - Line widths: ISO 128-20 (UNVERIFIED, from memory) - see LAYER_DEFS below.
 *
 * Output is the sheet at true 1:1 paper scale in millimetres, Y axis flipped (SVG is y-down, DXF y-up).
 * No DOM / DOMParser: a small regex tokenizer builds a tree, affine transforms are accumulated while
 * walking it. Curves and arcs become polylines with <= 0.1 mm chord error (we use 0.05 mm).
 * Text height = font-size x mmPerUnit x uniform scale x 0.7 (approximate cap height of a sans font).
 */

export interface SheetDxfOptions {
  /** Override mm per sheet unit. */
  mmPerUnit?: number;
}
export interface SheetDxfResult {
  dxf: string;
  /** Entity count per layer. */
  layers: Record<string, number>;
  warnings: string[];
}

// ---------------------------------------------------------------------------------------------
// Layer / linetype tables
// ---------------------------------------------------------------------------------------------

interface LayerDef { aci: number; linetype: 'CONTINUOUS' | 'DASHED' | 'CENTER'; weight: number }
/** Lineweights in 1/100 mm - ISO 128-2 line group 0.5 (from memory, unverified). */
const LAYER_DEFS: Record<string, LayerDef> = {
  '0': { aci: 7, linetype: 'CONTINUOUS', weight: 25 },
  VISIBLE: { aci: 7, linetype: 'CONTINUOUS', weight: 50 },
  HIDDEN: { aci: 8, linetype: 'DASHED', weight: 25 },
  CENTER: { aci: 1, linetype: 'CENTER', weight: 25 },
  TANGENT: { aci: 8, linetype: 'CONTINUOUS', weight: 18 },
  CUTTING_PLANE: { aci: 1, linetype: 'CENTER', weight: 25 },
  HATCH: { aci: 8, linetype: 'CONTINUOUS', weight: 18 },
  DIM: { aci: 3, linetype: 'CONTINUOUS', weight: 25 },
  TEXT: { aci: 7, linetype: 'CONTINUOUS', weight: 25 },
  ANNOTATION: { aci: 6, linetype: 'CONTINUOUS', weight: 25 },
  BORDER: { aci: 7, linetype: 'CONTINUOUS', weight: 70 },
  TITLE_BLOCK: { aci: 7, linetype: 'CONTINUOUS', weight: 35 },
  SHADING: { aci: 9, linetype: 'CONTINUOUS', weight: 0 },
};

/** ISO 128-2 type 02 / 04 pattern elements at d = 0.25 mm (from memory, unverified). Positive = dash, negative = gap. */
const LINETYPES: Record<string, { desc: string; pattern: number[] }> = {
  CONTINUOUS: { desc: 'Solid line', pattern: [] },
  DASHED: { desc: 'ISO 128-2 type 02 dashed __ __ __', pattern: [3.0, -0.75] },
  CENTER: { desc: 'ISO 128-2 type 04 long-dash dot ____ . ____ .', pattern: [6.0, -0.75, 0.125, -0.75] },
};

/** Tolerated chord error in paper mm (spec limit 0.1 mm). */
const CHORD_TOL_MM = 0.05;
const KNOWN_PAPER_WIDTHS_MM: Array<[number, number]> = [[1188, 420], [840, 297], [1680, 594]];

// ---------------------------------------------------------------------------------------------
// Minimal XML tokenizer
// ---------------------------------------------------------------------------------------------

interface XNode { tag: string; attrs: Record<string, string>; children: XNode[]; text: string }

function decodeEntities(s: string): string {
  return s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (_m, e: string) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10);
      return Number.isFinite(code) ? String.fromCodePoint(code) : '';
    }
    return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e] ?? '';
  });
}

function parseXml(src: string): XNode {
  const root: XNode = { tag: '#root', attrs: {}, children: [], text: '' };
  const stack: XNode[] = [root];
  const tokenRe = /<!--[\s\S]*?-->|<!\[CDATA\[([\s\S]*?)\]\]>|<\?[\s\S]*?\?>|<!DOCTYPE[^>]*>|<\/([\w:.-]+)\s*>|<([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"]*"|'[^']*'))*)\s*(\/?)>/g;
  const attrRe = /([\w:.-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')/g;
  const addText = (t: string) => { if (t) for (const n of stack) n.text += t; };
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = tokenRe.exec(src))) {
    addText(decodeEntities(src.slice(last, m.index)));
    last = tokenRe.lastIndex;
    if (m[1] !== undefined) addText(m[1]);
    else if (m[2] !== undefined) { if (stack.length > 1) stack.pop(); }
    else if (m[3] !== undefined) {
      const attrs: Record<string, string> = {};
      let a: RegExpExecArray | null;
      attrRe.lastIndex = 0;
      const attrSrc = m[4] ?? '';
      while ((a = attrRe.exec(attrSrc))) attrs[a[1]] = decodeEntities(a[2] ?? a[3] ?? '');
      const node: XNode = { tag: m[3].replace(/^.*:/, ''), attrs, children: [], text: '' };
      stack[stack.length - 1].children.push(node);
      if (m[5] !== '/') stack.push(node);
    }
  }
  return root;
}

// ---------------------------------------------------------------------------------------------
// Affine transforms  [a b c d e f]:  x' = a x + c y + e ; y' = b x + d y + f
// ---------------------------------------------------------------------------------------------

type Mat = [number, number, number, number, number, number];
type Pt = [number, number];
const IDENTITY: Mat = [1, 0, 0, 1, 0, 0];

const mul = (p: Mat, q: Mat): Mat => [
  p[0] * q[0] + p[2] * q[1], p[1] * q[0] + p[3] * q[1],
  p[0] * q[2] + p[2] * q[3], p[1] * q[2] + p[3] * q[3],
  p[0] * q[4] + p[2] * q[5] + p[4], p[1] * q[4] + p[3] * q[5] + p[5],
];
const apply = (m: Mat, x: number, y: number): Pt => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]];

function nums(s: string | undefined): number[] {
  if (!s) return [];
  return (s.match(/[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/g) ?? []).map(Number);
}

function parseTransform(s: string | undefined): Mat {
  let m = IDENTITY;
  if (!s) return m;
  const re = /(\w+)\s*\(([^)]*)\)/g;
  let t: RegExpExecArray | null;
  while ((t = re.exec(s))) {
    const v = nums(t[2]);
    let n: Mat = IDENTITY;
    switch (t[1]) {
      case 'translate': n = [1, 0, 0, 1, v[0] ?? 0, v[1] ?? 0]; break;
      case 'scale': n = [v[0] ?? 1, 0, 0, v[1] ?? v[0] ?? 1, 0, 0]; break;
      case 'rotate': {
        const r = ((v[0] ?? 0) * Math.PI) / 180;
        const rot: Mat = [Math.cos(r), Math.sin(r), -Math.sin(r), Math.cos(r), 0, 0];
        n = v.length >= 3 ? mul(mul([1, 0, 0, 1, v[1], v[2]], rot), [1, 0, 0, 1, -v[1], -v[2]]) : rot;
        break;
      }
      case 'matrix': if (v.length >= 6) n = [v[0], v[1], v[2], v[3], v[4], v[5]]; break;
      case 'skewX': n = [1, 0, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 1, 0, 0]; break;
      case 'skewY': n = [1, Math.tan(((v[0] ?? 0) * Math.PI) / 180), 0, 1, 0, 0]; break;
    }
    m = mul(m, n);
  }
  return m;
}

// ---------------------------------------------------------------------------------------------
// Curve flattening (all in the element's local units; tol is in local units)
// ---------------------------------------------------------------------------------------------

function flattenCubic(p0: Pt, p1: Pt, p2: Pt, p3: Pt, tol: number): Pt[] {
  // Uniform subdivision: error <= 0.75 M / N^2, M = max second difference of control points.
  const mx = Math.max(
    Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]),
    Math.hypot(p1[0] - 2 * p2[0] + p3[0], p1[1] - 2 * p2[1] + p3[1]),
  );
  const n = Math.min(256, Math.max(2, Math.ceil(Math.sqrt((0.75 * mx) / tol))));
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([
      u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
      u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
    ]);
  }
  return out;
}

function flattenQuad(p0: Pt, p1: Pt, p2: Pt, tol: number): Pt[] {
  const mx = Math.hypot(p0[0] - 2 * p1[0] + p2[0], p0[1] - 2 * p1[1] + p2[1]);
  const n = Math.min(256, Math.max(2, Math.ceil(Math.sqrt(mx / (4 * tol)))));
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) {
    const t = i / n, u = 1 - t;
    out.push([u * u * p0[0] + 2 * u * t * p1[0] + t * t * p2[0], u * u * p0[1] + 2 * u * t * p1[1] + t * t * p2[1]]);
  }
  return out;
}

/** SVG elliptical arc (endpoint parameterisation, SVG 1.1 appendix F.6.5). Returns points after the start, ending exactly at (x2,y2). */
function flattenArc(x1: number, y1: number, rxIn: number, ryIn: number, phiDeg: number, fa: number, fs: number, x2: number, y2: number, tol: number): Pt[] {
  let rx = Math.abs(rxIn), ry = Math.abs(ryIn);
  if (x1 === x2 && y1 === y2) return [];
  if (rx === 0 || ry === 0) return [[x2, y2]];
  const phi = (phiDeg * Math.PI) / 180, c = Math.cos(phi), s = Math.sin(phi);
  const dx = (x1 - x2) / 2, dy = (y1 - y2) / 2;
  const x1p = c * dx + s * dy, y1p = -s * dx + c * dy;
  const lam = (x1p * x1p) / (rx * rx) + (y1p * y1p) / (ry * ry);
  if (lam > 1) { rx *= Math.sqrt(lam); ry *= Math.sqrt(lam); }
  const num = rx * rx * ry * ry - rx * rx * y1p * y1p - ry * ry * x1p * x1p;
  const den = rx * rx * y1p * y1p + ry * ry * x1p * x1p;
  const coef = (fa === fs ? -1 : 1) * Math.sqrt(Math.max(0, num / den));
  const cxp = (coef * rx * y1p) / ry, cyp = (-coef * ry * x1p) / rx;
  const cx = c * cxp - s * cyp + (x1 + x2) / 2, cy = s * cxp + c * cyp + (y1 + y2) / 2;
  const th1 = Math.atan2((y1p - cyp) / ry, (x1p - cxp) / rx);
  let dth = Math.atan2((-y1p - cyp) / ry, (-x1p - cxp) / rx) - th1;
  if (!fs && dth > 0) dth -= 2 * Math.PI;
  if (fs && dth < 0) dth += 2 * Math.PI;
  const rMax = Math.max(rx, ry);
  const step = tol >= rMax ? Math.PI / 2 : 2 * Math.acos(1 - tol / rMax);
  const n = Math.min(720, Math.max(1, Math.ceil(Math.abs(dth) / step)));
  const out: Pt[] = [];
  for (let i = 1; i <= n; i++) {
    const t = th1 + (dth * i) / n;
    out.push([cx + rx * Math.cos(t) * c - ry * Math.sin(t) * s, cy + rx * Math.cos(t) * s + ry * Math.sin(t) * c]);
  }
  out[out.length - 1] = [x2, y2];
  return out;
}

interface SubPath { pts: Pt[]; closed: boolean }

function flattenPath(d: string, tol: number, warn: (m: string) => void): SubPath[] {
  const subs: SubPath[] = [];
  let cur: SubPath | null = null;
  let pos = 0;
  const numRe = /[-+]?(?:\d*\.\d+|\d+\.?)(?:[eE][-+]?\d+)?/y;
  const skip = () => { while (pos < d.length && /[\s,]/.test(d[pos])) pos++; };
  const num = (): number => {
    skip();
    numRe.lastIndex = pos;
    const m = numRe.exec(d);
    if (!m) throw new Error('bad path number');
    pos = numRe.lastIndex;
    return Number(m[0]);
  };
  // Arc flags may be written without separators ("a5 5 0 01 10 10"), so read one char.
  const flag = (): number => { skip(); const ch = d[pos++]; return ch === '1' ? 1 : 0; };
  let x = 0, y = 0, sx = 0, sy = 0, cmd = '';
  let lastC: Pt | null = null, lastQ: Pt | null = null;
  const ensure = (): SubPath => {
    if (!cur) { cur = { pts: [[x, y]], closed: false }; subs.push(cur); }
    return cur;
  };
  try {
    for (;;) {
      skip();
      if (pos >= d.length) break;
      if (/[A-Za-z]/.test(d[pos])) cmd = d[pos++];
      else if (cmd === 'M') cmd = 'L';
      else if (cmd === 'm') cmd = 'l';
      else if (cmd === '' || cmd === 'Z' || cmd === 'z') throw new Error('bad path');
      const rel = cmd === cmd.toLowerCase();
      const ox = rel ? x : 0, oy = rel ? y : 0;
      const C = cmd.toUpperCase();
      let nC: Pt | null = null, nQ: Pt | null = null;
      if (C === 'M') {
        x = num() + ox; y = num() + oy; sx = x; sy = y;
        cur = { pts: [[x, y]], closed: false }; subs.push(cur);
      } else if (C === 'L' || C === 'H' || C === 'V') {
        if (C === 'L') { x = num() + ox; y = num() + oy; } else if (C === 'H') x = num() + ox; else y = num() + oy;
        if (!cur) ensure(); else (cur as SubPath).pts.push([x, y]);
      } else if (C === 'Z') {
        if (cur) (cur as SubPath).closed = true;
        x = sx; y = sy; cur = null;
      } else if (C === 'C' || C === 'S') {
        const p0: Pt = [x, y];
        const p1: Pt = C === 'C' ? [num() + ox, num() + oy] : lastC ? [2 * x - lastC[0], 2 * y - lastC[1]] : [x, y];
        const p2: Pt = [num() + ox, num() + oy], p3: Pt = [num() + ox, num() + oy];
        ensure().pts.push(...flattenCubic(p0, p1, p2, p3, tol));
        x = p3[0]; y = p3[1]; nC = p2;
      } else if (C === 'Q' || C === 'T') {
        const p0: Pt = [x, y];
        const p1: Pt = C === 'Q' ? [num() + ox, num() + oy] : lastQ ? [2 * x - lastQ[0], 2 * y - lastQ[1]] : [x, y];
        const p2: Pt = [num() + ox, num() + oy];
        ensure().pts.push(...flattenQuad(p0, p1, p2, tol));
        x = p2[0]; y = p2[1]; nQ = p1;
      } else if (C === 'A') {
        const rx = num(), ry = num(), rot = num(), fa = flag(), fs = flag();
        const ex = num() + ox, ey = num() + oy;
        ensure().pts.push(...flattenArc(x, y, rx, ry, rot, fa, fs, ex, ey, tol));
        x = ex; y = ey;
      } else { warn(`unsupported path command ${cmd}`); break; }
      lastC = nC; lastQ = nQ;
    }
  } catch {
    warn('malformed path data truncated');
  }
  return subs;
}

// ---------------------------------------------------------------------------------------------
// Text encoding for R12 (codepage text with %% control codes)
// ---------------------------------------------------------------------------------------------

function encodeDxfText(s: string): string {
  let out = '';
  for (const ch of s.replace(/\s+/g, ' ').trim()) {
    const cp = ch.codePointAt(0) as number;
    if (ch === 'Ø' || ch === '⌀' || ch === 'ø') out += '%%c';
    else if (ch === '±') out += '%%p';
    else if (ch === '°') out += '%%d';
    else if (ch === '%') out += '%%%';
    else if (ch === '−') out += '-';
    else if (cp < 32) out += ' ';
    else if (cp < 127) out += ch;
    else out += `\\U+${cp.toString(16).toUpperCase().padStart(4, '0')}`;
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Converter
// ---------------------------------------------------------------------------------------------

interface Ctx {
  m: Mat;
  layer?: string;
  stroke?: string;
  fill?: string;
  strokeWidth: number;
  dash: number[];
  fontSize: number;
  anchor: string;
  hidden: boolean;
}

const SKIP_TAGS = new Set(['defs', 'marker', 'pattern', 'clipPath', 'mask', 'symbol', 'image', 'title', 'desc', 'style', 'metadata', 'script', 'use', 'linearGradient', 'radialGradient', 'filter']);
const GEOMETRY_TAGS = new Set(['line', 'polyline', 'polygon', 'rect', 'circle', 'ellipse', 'path']);
const norm = (s: string | undefined) => (s ?? '').trim().toLowerCase();

function mergedProps(node: XNode): Record<string, string> {
  const p = { ...node.attrs };
  if (p.style) {
    for (const decl of p.style.split(';')) {
      const i = decl.indexOf(':');
      if (i > 0) p[decl.slice(0, i).trim()] = decl.slice(i + 1).trim();
    }
  }
  return p;
}

function fmt(n: number): string {
  const v = Number(n.toFixed(4));
  return String(Object.is(v, -0) ? 0 : v);
}

export function sheetSvgToDxf(svg: string, opts: SheetDxfOptions = {}): SheetDxfResult {
  const warnings = new Set<string>();
  const warn = (m: string) => { warnings.add(m); };
  const tree = parseXml(svg);
  const rootEl = tree.children.find(c => c.tag === 'svg');
  if (!rootEl) return { dxf: '', layers: {}, warnings: ['no <svg> root element'] };

  const vb = nums(rootEl.attrs.viewBox);
  if (vb.length < 4) warn('no viewBox; using width/height');
  const [vbX, vbY, W, H] = vb.length >= 4 ? vb : [0, 0, nums(rootEl.attrs.width)[0] || 1000, nums(rootEl.attrs.height)[0] || 1000];

  let mmPerUnit = 1;
  const paper = /^(\d+(?:\.\d+)?)\s*x\s*(\d+(?:\.\d+)?)$/i.exec((rootEl.attrs['data-paper-mm'] ?? '').trim());
  if (paper) mmPerUnit = Number(paper[1]) / W;
  else {
    const known = KNOWN_PAPER_WIDTHS_MM.find(([w]) => Math.abs(w - W) < 1);
    if (known) mmPerUnit = known[1] / W;
    else warn('unknown paper size; 1 sheet unit = 1 mm');
  }
  if (opts.mmPerUnit && opts.mmPerUnit > 0) mmPerUnit = opts.mmPerUnit;

  const body: string[] = [];
  const counts: Record<string, number> = {};
  const usedLayers = new Set<string>(['0']);
  const g = (code: number, v: string | number) => { body.push(`${code}\n${v}`); };

  const toDxf = (m: Mat, x: number, y: number): Pt => {
    const [px, py] = apply(m, x, y);
    return [(px - vbX) * mmPerUnit, (vbY + H - py) * mmPerUnit];
  };
  const layerOf = (ctx: Ctx, isText: boolean): string => {
    if (ctx.layer) return ctx.layer;
    if (isText) return 'TEXT';
    if (ctx.dash.length >= 4) return 'CENTER';
    if (ctx.dash.length >= 1) return 'HIDDEN';
    if (ctx.strokeWidth >= 1.0) return 'VISIBLE';
    return '0';
  };
  const begin = (type: string, layer: string) => {
    usedLayers.add(layer);
    counts[layer] = (counts[layer] ?? 0) + 1;
    g(0, type); g(8, layer);
  };
  const emitPolyline = (layer: string, pts: Pt[], closed: boolean) => {
    if (pts.length < 2) return;
    begin('POLYLINE', layer);
    g(66, 1); g(10, 0); g(20, 0); g(30, 0); g(70, closed ? 1 : 0);
    for (const [x, y] of pts) { g(0, 'VERTEX'); g(8, layer); g(10, fmt(x)); g(20, fmt(y)); g(30, 0); }
    g(0, 'SEQEND'); g(8, layer);
  };

  const emitText = (node: XNode, ctx: Ctx) => {
    const str = encodeDxfText(node.text);
    if (!str) return;
    const layer = layerOf(ctx, true);
    const m = ctx.m;
    const [px, py] = toDxf(m, nums(node.attrs.x)[0] ?? 0, nums(node.attrs.y)[0] ?? 0);
    const s = Math.hypot(m[0], m[1]) || 1;
    // SVG y is down, DXF y is up: a clockwise SVG angle becomes the negated DXF angle.
    const rot = ((((-Math.atan2(m[1], m[0]) * 180) / Math.PI) % 360) + 360) % 360;
    const just = ctx.anchor === 'middle' ? 1 : ctx.anchor === 'end' ? 2 : 0;
    begin('TEXT', layer);
    g(10, fmt(px)); g(20, fmt(py)); g(30, 0);
    g(40, fmt(ctx.fontSize * 0.7 * mmPerUnit * s));
    g(1, str);
    g(50, fmt(rot));
    if (just) { g(72, just); g(11, fmt(px)); g(21, fmt(py)); g(31, 0); }
  };

  const emitGeometry = (node: XNode, p: Record<string, string>, ctx: Ctx) => {
    const tag = node.tag;
    const hasOwnLayer = ctx.layer !== undefined;
    if (ctx.stroke === 'none' && !hasOwnLayer) return;
    const filled = ctx.fill !== undefined && ctx.fill !== 'none';
    // Unlayered filled shape whose stroke equals its fill = view shading -> not exported.
    if (!hasOwnLayer && filled && ctx.stroke === ctx.fill && (tag === 'polygon' || tag === 'path' || tag === 'rect')) return;
    const layer = layerOf(ctx, false);
    const m = ctx.m;
    const scale = Math.max(Math.hypot(m[0], m[1]), Math.hypot(m[2], m[3])) || 1;
    const tol = CHORD_TOL_MM / (mmPerUnit * scale);
    const num = (k: string) => nums(p[k])[0] ?? 0;
    const emitLocal = (pts: Pt[], closed: boolean) => emitPolyline(layer, pts.map(([x, y]) => toDxf(m, x, y)), closed);

    switch (tag) {
      case 'line': {
        const a = toDxf(m, num('x1'), num('y1')), b = toDxf(m, num('x2'), num('y2'));
        begin('LINE', layer);
        g(10, fmt(a[0])); g(20, fmt(a[1])); g(30, 0); g(11, fmt(b[0])); g(21, fmt(b[1])); g(31, 0);
        break;
      }
      case 'polyline': case 'polygon': {
        const v = nums(p.points);
        const pts: Pt[] = [];
        for (let i = 0; i + 1 < v.length; i += 2) pts.push([v[i], v[i + 1]]);
        emitLocal(pts, tag === 'polygon');
        break;
      }
      case 'rect': {
        const x = num('x'), y = num('y'), w = num('width'), h = num('height');
        if (w > 0 && h > 0) emitLocal([[x, y], [x + w, y], [x + w, y + h], [x, y + h]], true); // rx/ry rounding ignored
        break;
      }
      case 'circle': case 'ellipse': {
        const rx = tag === 'circle' ? num('r') : num('rx');
        const ry = tag === 'circle' ? rx : num('ry');
        const cx = num('cx'), cy = num('cy');
        if (rx <= 0 || ry <= 0) break;
        const s1 = Math.hypot(m[0], m[1]), s2 = Math.hypot(m[2], m[3]);
        const similarity = rx === ry && Math.abs(s1 - s2) < 1e-6 * Math.max(s1, s2, 1) && Math.abs(m[0] * m[2] + m[1] * m[3]) < 1e-6 * s1 * s2;
        if (similarity) {
          const c = toDxf(m, cx, cy);
          begin('CIRCLE', layer);
          g(10, fmt(c[0])); g(20, fmt(c[1])); g(30, 0); g(40, fmt(rx * s1 * mmPerUnit));
        } else {
          const rMax = Math.max(rx, ry);
          const step = tol >= rMax ? Math.PI / 2 : 2 * Math.acos(1 - tol / rMax);
          const n = Math.min(720, Math.max(16, Math.ceil((2 * Math.PI) / step)));
          const pts: Pt[] = [];
          for (let i = 0; i < n; i++) pts.push([cx + rx * Math.cos((2 * Math.PI * i) / n), cy + ry * Math.sin((2 * Math.PI * i) / n)]);
          emitLocal(pts, true);
        }
        break;
      }
      case 'path': {
        for (const sp of flattenPath(p.d ?? '', tol, warn)) emitLocal(sp.pts, sp.closed);
        break;
      }
    }
  };

  const walk = (node: XNode, parent: Ctx) => {
    if (SKIP_TAGS.has(node.tag)) return;
    const p = mergedProps(node);
    if (norm(p.display) === 'none') return;
    const vis = norm(p.visibility);
    const ctx: Ctx = {
      m: p.transform ? mul(parent.m, parseTransform(p.transform)) : parent.m,
      layer: p['data-layer'] ?? parent.layer,
      stroke: p.stroke !== undefined ? norm(p.stroke) : parent.stroke,
      fill: p.fill !== undefined ? norm(p.fill) : parent.fill,
      strokeWidth: p['stroke-width'] !== undefined ? nums(p['stroke-width'])[0] ?? parent.strokeWidth : parent.strokeWidth,
      dash: p['stroke-dasharray'] !== undefined ? (norm(p['stroke-dasharray']) === 'none' ? [] : nums(p['stroke-dasharray'])) : parent.dash,
      fontSize: p['font-size'] !== undefined ? nums(p['font-size'])[0] ?? parent.fontSize : parent.fontSize,
      anchor: p['text-anchor'] ?? parent.anchor,
      hidden: vis ? vis === 'hidden' || vis === 'collapse' : parent.hidden,
    };
    if (ctx.layer === 'SHADING') return; // filled view polygons must not be exported
    if (node.tag === 'text') { if (!ctx.hidden) emitText(node, ctx); return; }
    if (GEOMETRY_TAGS.has(node.tag)) { if (!ctx.hidden) emitGeometry(node, p, ctx); return; }
    for (const c of node.children) walk(c, ctx); // svg, g, a, switch, unknown containers
  };

  walk(rootEl, { m: IDENTITY, strokeWidth: 1, dash: [], fontSize: 10, anchor: 'start', hidden: false });

  // ---- assemble the file -----------------------------------------------------------------
  const out: string[] = [];
  const o = (code: number, v: string | number) => { out.push(`${code}\n${v}`); };
  o(0, 'SECTION'); o(2, 'HEADER');
  o(9, '$ACADVER'); o(1, 'AC1009');
  o(9, '$INSUNITS'); o(70, 4);
  o(9, '$EXTMIN'); o(10, 0); o(20, 0); o(30, 0);
  o(9, '$EXTMAX'); o(10, fmt(W * mmPerUnit)); o(20, fmt(H * mmPerUnit)); o(30, 0);
  o(9, '$LTSCALE'); o(40, 1);
  o(0, 'ENDSEC');

  o(0, 'SECTION'); o(2, 'TABLES');
  o(0, 'TABLE'); o(2, 'LTYPE'); o(70, Object.keys(LINETYPES).length);
  for (const [name, lt] of Object.entries(LINETYPES)) {
    const total = lt.pattern.reduce((a, b) => a + Math.abs(b), 0);
    o(0, 'LTYPE'); o(2, name); o(70, 0); o(3, lt.desc); o(72, 65); o(73, lt.pattern.length); o(40, fmt(total));
    for (const e of lt.pattern) o(49, fmt(e));
  }
  o(0, 'ENDTAB');
  const layerNames = [...usedLayers].sort();
  o(0, 'TABLE'); o(2, 'LAYER'); o(70, layerNames.length);
  for (const name of layerNames) {
    const def = LAYER_DEFS[name] ?? LAYER_DEFS['0'];
    if (!LAYER_DEFS[name]) warn(`unknown layer "${name}" exported with default style`);
    o(0, 'LAYER'); o(2, name); o(70, 0); o(62, def.aci); o(6, def.linetype); o(370, def.weight);
  }
  o(0, 'ENDTAB');
  o(0, 'ENDSEC');
  o(0, 'SECTION'); o(2, 'ENTITIES');

  const dxf = out.join('\n') + '\n' + body.join('\n') + (body.length ? '\n' : '') + '0\nENDSEC\n0\nEOF\n';
  return { dxf, layers: counts, warnings: [...warnings] };
}

/** Convenience: convert every sheet of a multi-sheet drawing. */
export function sheetSvgsToDxfFiles(svgs: string[]): SheetDxfResult[] {
  return svgs.map(s => sheetSvgToDxf(s));
}
