/**
 * AluCAD — raster drawing → vector lines / arcs / circles (pure TypeScript, no DOM).
 *
 * Pipeline (each step is a documented, regression-tested algorithm — Scientific /
 * Numerical tier, verified by src/tests/lineTracer.test.ts):
 *  1. Grayscale (ITU-R BT.601 luma) and global Otsu threshold (Otsu 1979); a mostly-dark
 *     image is inverted so ink is always "on".
 *  2. Deskew: the angle in ±10° that maximises the variance of the row / column projection
 *     profile of the ink pixels (projection-profile method, Postl 1986); the binary image is
 *     rotated back (nearest neighbour).
 *  3. Orthogonal strokes: horizontal / vertical runs ≥ minRun px, stacked runs grouped into
 *     strokes. A thick stroke (wall) yields its two faces, a thin one its centre line. Face
 *     lines are kept only where one side is ink and the other paper, so wall junctions and
 *     openings come out clean. Collinear pieces are merged (gap ≤ 3 px, offset ≤ 2 px).
 *  4. Residual ink (not explained by the orthogonal strokes) is split into 8-connected
 *     components; each is fitted as a straight segment (PCA, thin) or a circle / arc
 *     (algebraic least-squares circle, Kåsa 1976) — door swings, holes, round features.
 *     Small blobs (text) are reported as text boxes, not drawn.
 */

export interface GrayImage {
  width: number;
  height: number;
  /** 0 = black … 255 = white */
  data: Uint8Array;
}

export interface BinaryImage {
  width: number;
  height: number;
  /** 1 = ink */
  data: Uint8Array;
}

export interface TracedLine { kind: 'line'; x1: number; y1: number; x2: number; y2: number; thicknessPx: number }
export interface TracedCircle { kind: 'circle'; cx: number; cy: number; r: number }
/** angles in image space (radians, y down), arc runs CCW-on-screen-clockwise from a0 to a1 increasing */
export interface TracedArc { kind: 'arc'; cx: number; cy: number; r: number; a0: number; a1: number }
export interface TextBox { x0: number; y0: number; x1: number; y1: number }

export interface TraceResult {
  width: number;
  height: number;
  /** detected skew (degrees, image was rotated by −skew before tracing) */
  skewDeg: number;
  threshold: number;
  inverted: boolean;
  lines: TracedLine[];
  circles: TracedCircle[];
  arcs: TracedArc[];
  textBoxes: TextBox[];
}

export interface TraceOptions {
  /** minimum straight run (px); default max(12, 1% of the larger side) */
  minRun?: number;
  /** strokes at least this thick (px) are drawn as double lines; default 4 */
  doubleLineMinPx?: number;
  deskew?: boolean;
  maxSkewDeg?: number;
}

// ─── 1. grayscale + Otsu ───────────────────────────────────────────────────

export function rgbaToGray(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number): GrayImage {
  const data = new Uint8Array(width * height);
  for (let i = 0, j = 0; j < data.length; i += 4, j++) {
    const a = rgba[i + 3] / 255;
    // transparent pixels count as white paper
    const y = 0.299 * rgba[i] + 0.587 * rgba[i + 1] + 0.114 * rgba[i + 2];
    data[j] = Math.round(y * a + 255 * (1 - a));
  }
  return { width, height, data };
}

export function otsuThreshold(g: GrayImage): number {
  const hist = new Float64Array(256);
  for (let i = 0; i < g.data.length; i++) hist[g.data[i]]++;
  const total = g.data.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0, wB = 0, best = 0, thr = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > best) {
      best = between;
      thr = t;
    }
  }
  return thr;
}

export function binarize(g: GrayImage, threshold = otsuThreshold(g)): { img: BinaryImage; inverted: boolean; threshold: number } {
  const data = new Uint8Array(g.data.length);
  let ink = 0;
  for (let i = 0; i < data.length; i++) {
    data[i] = g.data[i] <= threshold ? 1 : 0;
    ink += data[i];
  }
  const inverted = ink > data.length / 2;
  if (inverted) for (let i = 0; i < data.length; i++) data[i] ^= 1;
  return { img: { width: g.width, height: g.height, data }, inverted, threshold };
}

// ─── 2. deskew ─────────────────────────────────────────────────────────────

/** Projection-profile skew estimate (degrees). */
export function estimateSkew(b: BinaryImage, maxDeg = 10, stepDeg = 0.25): number {
  const pts: number[] = [];
  const { width: w, height: h, data } = b;
  let count = 0;
  for (let i = 0; i < data.length; i++) count += data[i];
  const stride = Math.max(1, Math.floor(count / 30000));
  let k = 0;
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) if (data[y * w + x] && k++ % stride === 0) pts.push(x, y);
  if (pts.length < 40) return 0;
  const score = (deg: number) => {
    const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
    const diag = Math.ceil(Math.hypot(w, h)) * 2 + 4;
    const rows = new Float64Array(diag), cols = new Float64Array(diag);
    for (let i = 0; i < pts.length; i += 2) {
      const x = pts[i], y = pts[i + 1];
      rows[Math.round(-x * s + y * c + diag / 2)]++;
      cols[Math.round(x * c + y * s + diag / 2)]++;
    }
    let v = 0;
    for (let i = 0; i < diag; i++) v += rows[i] * rows[i] + cols[i] * cols[i];
    return v;
  };
  let best = 0, bestScore = -1;
  for (let d = -maxDeg; d <= maxDeg + 1e-9; d += stepDeg) {
    const sc = score(d);
    if (sc > bestScore) {
      bestScore = sc;
      best = d;
    }
  }
  // refine ±step at 0.05°
  for (let d = best - stepDeg; d <= best + stepDeg + 1e-9; d += 0.05) {
    const sc = score(d);
    if (sc > bestScore) {
      bestScore = sc;
      best = d;
    }
  }
  return Math.round(best * 100) / 100;
}

/** Rotates a binary image by −deg about its centre (nearest neighbour), same size. */
export function rotateBinary(b: BinaryImage, deg: number): BinaryImage {
  const { width: w, height: h, data } = b;
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const cx = w / 2, cy = h / 2;
  const out = new Uint8Array(w * h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      // destination (x, y) samples source rotated by +deg
      const dx = x - cx, dy = y - cy;
      const sx = Math.round(c * dx - s * dy + cx), sy = Math.round(s * dx + c * dy + cy);
      if (sx >= 0 && sy >= 0 && sx < w && sy < h) out[y * w + x] = data[sy * w + sx];
    }
  }
  return { width: w, height: h, data: out };
}

// ─── 3. orthogonal strokes ───────────────────────────────────────────────────

interface Run { a: number; b: number } // [a, b) along the run axis

/** Runs of ink along rows (horizontal) or columns (vertical). */
function runs(bi: BinaryImage, horizontal: boolean, minRun: number): Run[][] {
  const { width: w, height: h, data } = bi;
  const n = horizontal ? h : w, len = horizontal ? w : h;
  const out: Run[][] = [];
  for (let k = 0; k < n; k++) {
    const row: Run[] = [];
    let start = -1;
    for (let t = 0; t <= len; t++) {
      const on = t < len && (horizontal ? data[k * w + t] : data[t * w + k]) === 1;
      if (on && start < 0) start = t;
      if (!on && start >= 0) {
        if (t - start >= minRun) row.push({ a: start, b: t });
        start = -1;
      }
    }
    out.push(row);
  }
  return out;
}

interface Stroke { k0: number; k1: number; a: number; b: number } // rows [k0, k1], span [a, b)

function strokesFrom(rs: Run[][]): Stroke[] {
  const done: Stroke[] = [];
  let active: Stroke[] = [];
  for (let k = 0; k < rs.length; k++) {
    const next: Stroke[] = [];
    const used = new Set<Stroke>();
    for (const r of rs[k]) {
      const m = active.find((s) => !used.has(s) && Math.min(s.b, r.b) - Math.max(s.a, r.a) >= 0.6 * Math.min(s.b - s.a, r.b - r.a));
      if (m) {
        used.add(m);
        m.k1 = k;
        m.a = Math.min(m.a, r.a);
        m.b = Math.max(m.b, r.b);
        next.push(m);
      } else next.push({ k0: k, k1: k, a: r.a, b: r.b });
    }
    for (const s of active) if (!used.has(s)) done.push(s);
    active = next;
  }
  return done.concat(active);
}

/**
 * Pieces of the line at cross-coordinate `k` (between pixel rows) along [a, b) where the
 * `inkSide` neighbour is ink and the other side is paper (a face), or (centre) ink.
 */
function validPieces(bi: BinaryImage, horizontal: boolean, k: number, a: number, b: number, mode: 'face-lo' | 'face-hi' | 'center', minLen: number): Run[] {
  const { width: w, height: h, data } = bi;
  const px = (t: number, kk: number) => {
    if (kk < 0 || t < 0) return 0;
    if (horizontal) return kk < h && t < w ? data[kk * w + t] : 0;
    return kk < w && t < h ? data[t * w + kk] : 0;
  };
  const out: Run[] = [];
  let start = -1;
  for (let t = a; t <= b; t++) {
    let ok = false;
    if (t < b) {
      if (mode === 'center') ok = px(t, k) === 1;
      // face between pixel k-1 and k: 'face-lo' = ink above (k), paper below (k-1)
      else if (mode === 'face-lo') ok = px(t, k) === 1 && px(t, k - 1) === 0;
      else ok = px(t, k - 1) === 1 && px(t, k) === 0;
    }
    if (ok && start < 0) start = t;
    if (!ok && start >= 0) {
      if (t - start >= minLen) out.push({ a: start, b: t });
      start = -1;
    }
  }
  return out;
}

function mergeCollinear(lines: TracedLine[], gap = 3, offset = 2): TracedLine[] {
  const hs = lines.filter((l) => l.y1 === l.y2).sort((p, q) => p.y1 - q.y1 || Math.min(p.x1, p.x2) - Math.min(q.x1, q.x2));
  const vs = lines.filter((l) => l.x1 === l.x2 && l.y1 !== l.y2).sort((p, q) => p.x1 - q.x1 || Math.min(p.y1, p.y2) - Math.min(q.y1, q.y2));
  const other = lines.filter((l) => l.y1 !== l.y2 && l.x1 !== l.x2);
  const merge = (arr: TracedLine[], horiz: boolean) => {
    const out: TracedLine[] = [];
    for (const l of arr) {
      const c = horiz ? l.y1 : l.x1;
      const a = horiz ? Math.min(l.x1, l.x2) : Math.min(l.y1, l.y2);
      const b = horiz ? Math.max(l.x1, l.x2) : Math.max(l.y1, l.y2);
      const m = out.find((o) => {
        const oc = horiz ? o.y1 : o.x1;
        const ob = horiz ? o.x2 : o.y2;
        const oa = horiz ? o.x1 : o.y1;
        return Math.abs(oc - c) <= offset && a <= ob + gap && b >= oa - gap;
      });
      if (m) {
        if (horiz) {
          m.x1 = Math.min(m.x1, a);
          m.x2 = Math.max(m.x2, b);
        } else {
          m.y1 = Math.min(m.y1, a);
          m.y2 = Math.max(m.y2, b);
        }
      } else out.push(horiz ? { ...l, x1: a, x2: b } : { ...l, y1: a, y2: b });
    }
    return out;
  };
  return [...merge(hs, true), ...merge(vs, false), ...other];
}

// ─── 4. residual components: segments, circles, arcs ───────────────────────

function components(bi: BinaryImage, minPx: number): Array<{ xs: number[]; ys: number[] }> {
  const { width: w, height: h, data } = bi;
  const seen = new Uint8Array(w * h);
  const out: Array<{ xs: number[]; ys: number[] }> = [];
  const stack: number[] = [];
  for (let i = 0; i < data.length; i++) {
    if (!data[i] || seen[i]) continue;
    const xs: number[] = [], ys: number[] = [];
    stack.push(i);
    seen[i] = 1;
    while (stack.length) {
      const p = stack.pop()!;
      const x = p % w, y = (p - x) / w;
      xs.push(x);
      ys.push(y);
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= w || ny >= h) continue;
        const q = ny * w + nx;
        if (data[q] && !seen[q]) {
          seen[q] = 1;
          stack.push(q);
        }
      }
    }
    if (xs.length >= minPx) out.push({ xs, ys });
  }
  return out;
}

/** Kåsa algebraic circle fit; returns centre, radius and RMS radial residual. */
export function fitCircle(xs: number[], ys: number[]): { cx: number; cy: number; r: number; rms: number } | null {
  const n = xs.length;
  if (n < 6) return null;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += xs[i]; my += ys[i]; }
  mx /= n; my /= n;
  let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
  for (let i = 0; i < n; i++) {
    const u = xs[i] - mx, v = ys[i] - my;
    suu += u * u; svv += v * v; suv += u * v;
    suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u;
  }
  const det = suu * svv - suv * suv;
  if (Math.abs(det) < 1e-9) return null;
  const b1 = 0.5 * (suuu + suvv), b2 = 0.5 * (svvv + svuu);
  const uc = (b1 * svv - b2 * suv) / det, vc = (suu * b2 - suv * b1) / det;
  const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / n);
  let e = 0;
  for (let i = 0; i < n; i++) {
    const d = Math.hypot(xs[i] - mx - uc, ys[i] - my - vc) - r;
    e += d * d;
  }
  return { cx: uc + mx, cy: vc + my, r, rms: Math.sqrt(e / n) };
}

function classifyComponent(c: { xs: number[]; ys: number[] }, minRun: number, maxR: number): TracedLine | TracedCircle | TracedArc | TextBox | null {
  const n = c.xs.length;
  let mx = 0, my = 0;
  for (let i = 0; i < n; i++) { mx += c.xs[i]; my += c.ys[i]; }
  mx /= n; my /= n;
  let sxx = 0, syy = 0, sxy = 0;
  for (let i = 0; i < n; i++) {
    const dx = c.xs[i] - mx, dy = c.ys[i] - my;
    sxx += dx * dx; syy += dy * dy; sxy += dx * dy;
  }
  sxx /= n; syy /= n; sxy /= n;
  const tr = sxx + syy, det = sxx * syy - sxy * sxy;
  const l1 = tr / 2 + Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const l2 = tr / 2 - Math.sqrt(Math.max(0, (tr * tr) / 4 - det));
  const bx0 = Math.min(...c.xs), bx1 = Math.max(...c.xs), by0 = Math.min(...c.ys), by1 = Math.max(...c.ys);
  const extent = Math.max(bx1 - bx0, by1 - by0);
  // straight segment: thin along the principal axis
  if (Math.sqrt(Math.max(0, l2)) <= 1.2 && extent >= minRun) {
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy);
    const ux = Math.cos(ang), uy = Math.sin(ang);
    let tmin = Infinity, tmax = -Infinity;
    for (let i = 0; i < n; i++) {
      const t = (c.xs[i] - mx) * ux + (c.ys[i] - my) * uy;
      tmin = Math.min(tmin, t);
      tmax = Math.max(tmax, t);
    }
    void l1;
    return { kind: 'line', x1: mx + ux * tmin, y1: my + uy * tmin, x2: mx + ux * tmax, y2: my + uy * tmax, thicknessPx: 1 };
  }
  if (extent >= Math.max(8, minRun * 0.6)) {
    const fit = fitCircle(c.xs, c.ys);
    if (fit && fit.r >= 4 && fit.r <= maxR && fit.rms <= Math.max(1.2, fit.r * 0.06)) {
      const bins = new Uint8Array(72);
      for (let i = 0; i < n; i++) {
        const a = Math.atan2(c.ys[i] - fit.cy, c.xs[i] - fit.cx);
        bins[Math.floor(((a + Math.PI) / (2 * Math.PI)) * 72) % 72] = 1;
      }
      const filled = bins.reduce((s, v) => s + v, 0);
      if (filled >= 66) return { kind: 'circle', cx: fit.cx, cy: fit.cy, r: fit.r };
      if (filled >= 8) {
        // the largest empty gap marks where the arc is open
        let bestLen = 0, bestStart = 0;
        for (let s = 0; s < 72; s++) {
          if (bins[s]) continue;
          let len = 0;
          while (len < 72 && !bins[(s + len) % 72]) len++;
          if (len > bestLen) { bestLen = len; bestStart = s; }
        }
        const binA = (k: number) => (k / 72) * 2 * Math.PI - Math.PI;
        const a0 = binA((bestStart + bestLen) % 72);
        let a1 = binA(bestStart);
        if (a1 <= a0) a1 += 2 * Math.PI;
        return { kind: 'arc', cx: fit.cx, cy: fit.cy, r: fit.r, a0, a1 };
      }
    }
  }
  if (extent <= minRun * 3) return { x0: bx0, y0: by0, x1: bx1 + 1, y1: by1 + 1 };
  return null;
}

// ─── public entry ───────────────────────────────────────────────────────────

export function traceBinary(input: BinaryImage, opts: TraceOptions = {}): Omit<TraceResult, 'threshold' | 'inverted'> {
  const { width: w, height: h } = input;
  const minRun = opts.minRun ?? Math.max(12, Math.round(Math.max(w, h) * 0.01));
  const dbl = opts.doubleLineMinPx ?? 4;
  const skewDeg = opts.deskew === false ? 0 : estimateSkew(input, opts.maxSkewDeg ?? 10);
  const bi = Math.abs(skewDeg) >= 0.1 ? rotateBinary(input, skewDeg) : input;

  const lines: TracedLine[] = [];
  const explained = new Uint8Array(w * h);
  for (const horizontal of [true, false]) {
    const strokes = strokesFrom(runs(bi, horizontal, minRun));
    for (const s of strokes) {
      const th = s.k1 - s.k0 + 1;
      // mark the stroke's pixels as explained (+1 px margin for anti-aliasing)
      for (let k = Math.max(0, s.k0 - 1); k <= Math.min((horizontal ? h : w) - 1, s.k1 + 1); k++) {
        for (let t = Math.max(0, s.a - 1); t < Math.min(horizontal ? w : h, s.b + 1); t++) explained[horizontal ? k * w + t : t * w + k] = 1;
      }
      const emit = (k: number, pieces: Run[], thickness: number) => {
        for (const p of pieces) {
          lines.push(horizontal
            ? { kind: 'line', x1: p.a, y1: k, x2: p.b, y2: k, thicknessPx: thickness }
            : { kind: 'line', x1: k, y1: p.a, x2: k, y2: p.b, thicknessPx: thickness });
        }
      };
      if (th >= dbl) {
        emit(s.k0, validPieces(bi, horizontal, s.k0, s.a, s.b, 'face-lo', Math.max(3, Math.round(minRun / 3))), th);
        emit(s.k1 + 1, validPieces(bi, horizontal, s.k1 + 1, s.a, s.b, 'face-hi', Math.max(3, Math.round(minRun / 3))), th);
      } else {
        const kc = Math.round((s.k0 + s.k1) / 2);
        // centre line at the stroke's middle (pixel centre → +0.5)
        for (const p of validPieces(bi, horizontal, kc, s.a, s.b, 'center', minRun)) {
          lines.push(horizontal
            ? { kind: 'line', x1: p.a, y1: (s.k0 + s.k1 + 1) / 2, x2: p.b, y2: (s.k0 + s.k1 + 1) / 2, thicknessPx: th }
            : { kind: 'line', x1: (s.k0 + s.k1 + 1) / 2, y1: p.a, x2: (s.k0 + s.k1 + 1) / 2, y2: p.b, thicknessPx: th });
        }
      }
    }
  }

  const residual = new Uint8Array(w * h);
  for (let i = 0; i < residual.length; i++) residual[i] = bi.data[i] && !explained[i] ? 1 : 0;
  const circles: TracedCircle[] = [], arcs: TracedArc[] = [], textBoxes: TextBox[] = [];
  for (const c of components({ width: w, height: h, data: residual }, 6)) {
    const r = classifyComponent(c, minRun, Math.min(w, h) / 2);
    if (!r) continue;
    if ('kind' in r) {
      if (r.kind === 'line') lines.push(r);
      else if (r.kind === 'circle') circles.push(r);
      else arcs.push(r);
    } else textBoxes.push(r);
  }
  return { width: w, height: h, skewDeg, lines: mergeCollinear(lines), circles, arcs, textBoxes };
}

export function traceImage(rgba: Uint8Array | Uint8ClampedArray, width: number, height: number, opts: TraceOptions = {}): TraceResult {
  const gray = rgbaToGray(rgba, width, height);
  const { img, inverted, threshold } = binarize(gray);
  return { ...traceBinary(img, opts), threshold, inverted };
}
