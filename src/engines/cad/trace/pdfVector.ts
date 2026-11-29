/**
 * AluCAD — vector PDF → line segments, and scanned PDF → embedded JPEG (pure, no DOM).
 *
 * A CAD-exported PDF already holds exact vector paths: the page content stream is parsed
 * for the path operators of ISO 32000-1 §8.5 (m, l, c, v, y, re, h and the painting
 * operators) under the current transformation matrix (q / Q / cm). Béziers are flattened
 * into 8 chords. Units: PDF points → mm (× 25.4 / 72). Normative tier (ISO 32000-1).
 *
 * A scanned PDF holds a raster image instead; `extractEmbeddedJpeg` returns the largest
 * DCTDecode image stream so it can be decoded and traced like a photo.
 */

import { PDFDocument, PDFArray, PDFRawStream, decodePDFRawStream, PDFRef } from 'pdf-lib';

export interface PdfSegment { x1: number; y1: number; x2: number; y2: number }

export interface PdfVectorResult {
  segments: PdfSegment[];
  /** page width / height in mm */
  widthMm: number;
  heightMm: number;
}

type M = [number, number, number, number, number, number];
const mul = (a: M, b: M): M => [
  a[0] * b[0] + a[1] * b[2], a[0] * b[1] + a[1] * b[3],
  a[2] * b[0] + a[3] * b[2], a[2] * b[1] + a[3] * b[3],
  a[4] * b[0] + a[5] * b[2] + b[4], a[4] * b[1] + a[5] * b[3] + b[5],
];
const PT = 25.4 / 72;

/** Tokens of a content stream: numbers, operators; strings / arrays / dicts are skipped. */
function* tokens(src: string): Generator<string> {
  const n = src.length;
  let i = 0;
  while (i < n) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '%') { while (i < n && src[i] !== '\n' && src[i] !== '\r') i++; continue; }
    if (ch === '(') {
      let depth = 0;
      for (; i < n; i++) {
        if (src[i] === '\\') { i++; continue; }
        if (src[i] === '(') depth++;
        else if (src[i] === ')' && --depth === 0) { i++; break; }
      }
      yield '(str)';
      continue;
    }
    if (ch === '<' && src[i + 1] === '<') { i += 2; yield '<<'; continue; }
    if (ch === '>' && src[i + 1] === '>') { i += 2; yield '>>'; continue; }
    if (ch === '<') { while (i < n && src[i] !== '>') i++; i++; yield '(hex)'; continue; }
    if (ch === '[' || ch === ']' || ch === '{' || ch === '}') { i++; yield ch; continue; }
    let j = i;
    if (ch === '/') j++;
    while (j < n && !/[\s()<>[\]{}/%]/.test(src[j])) j++;
    yield src.slice(i, j);
    i = j;
  }
}

/** Parses one content stream into world segments (points, PDF space). */
export function parseContentStream(src: string, maxSegments = 60000): PdfSegment[] {
  const out: PdfSegment[] = [];
  let ctm: M = [1, 0, 0, 1, 0, 0];
  const stack: M[] = [];
  const nums: number[] = [];
  let path: PdfSegment[] = [];
  let cur: [number, number] | null = null;
  let start: [number, number] | null = null;
  let inImage = false;
  const T = (x: number, y: number): [number, number] => [ctm[0] * x + ctm[2] * y + ctm[4], ctm[1] * x + ctm[3] * y + ctm[5]];
  const seg = (a: [number, number], b: [number, number]) => {
    if (Math.hypot(b[0] - a[0], b[1] - a[1]) > 1e-6) path.push({ x1: a[0], y1: a[1], x2: b[0], y2: b[1] });
  };
  const bez = (p1: [number, number], p2: [number, number], p3: [number, number]) => {
    if (!cur) return;
    const p0 = cur;
    let prev = p0;
    for (let k = 1; k <= 8; k++) {
      const t = k / 8, u = 1 - t;
      const q: [number, number] = [
        u * u * u * p0[0] + 3 * u * u * t * p1[0] + 3 * u * t * t * p2[0] + t * t * t * p3[0],
        u * u * u * p0[1] + 3 * u * u * t * p1[1] + 3 * u * t * t * p2[1] + t * t * t * p3[1],
      ];
      seg(prev, q);
      prev = q;
    }
    cur = p3;
  };
  for (const tok of tokens(src)) {
    if (inImage) {
      if (tok === 'EI') inImage = false;
      continue;
    }
    const v = Number(tok);
    if (tok !== '' && Number.isFinite(v) && /^[-+.\d]/.test(tok)) { nums.push(v); continue; }
    const a = nums.splice(0, nums.length);
    switch (tok) {
      case 'q': stack.push(ctm); break;
      case 'Q': ctm = stack.pop() ?? [1, 0, 0, 1, 0, 0]; break;
      case 'cm': if (a.length >= 6) ctm = mul(a.slice(-6) as M, ctm); break;
      case 'm': if (a.length >= 2) { cur = T(a[0], a[1]); start = cur; } break;
      case 'l': if (a.length >= 2 && cur) { const p = T(a[0], a[1]); seg(cur, p); cur = p; } break;
      case 'c': if (a.length >= 6) bez(T(a[0], a[1]), T(a[2], a[3]), T(a[4], a[5])); break;
      case 'v': if (a.length >= 4 && cur) bez(cur, T(a[0], a[1]), T(a[2], a[3])); break;
      case 'y': if (a.length >= 4) { const p3 = T(a[2], a[3]); bez(T(a[0], a[1]), p3, p3); } break;
      case 're': if (a.length >= 4) {
        const [x, y, w, h] = a;
        const p = [T(x, y), T(x + w, y), T(x + w, y + h), T(x, y + h)];
        for (let k = 0; k < 4; k++) seg(p[k], p[(k + 1) % 4]);
        cur = p[0]; start = p[0];
      } break;
      case 'h': if (cur && start) { seg(cur, start); cur = start; } break;
      case 'S': case 's': case 'f': case 'F': case 'f*': case 'B': case 'B*': case 'b': case 'b*':
        if ((tok === 's' || tok === 'b' || tok === 'b*') && cur && start) seg(cur, start);
        out.push(...path);
        path = [];
        cur = null;
        if (out.length > maxSegments) return out.slice(0, maxSegments);
        break;
      case 'n': path = []; cur = null; break;
      case 'BI': inImage = true; break;
      default: break;
    }
  }
  return out;
}

/** Vector segments of the first page in mm (Y up, origin at the page's lower-left corner). */
export async function pdfVectorSegments(bytes: Uint8Array | ArrayBuffer): Promise<PdfVectorResult> {
  const doc = await PDFDocument.load(bytes, { ignoreEncryption: true, updateMetadata: false });
  const page = doc.getPage(0);
  const { width, height } = page.getSize();
  const contents = page.node.Contents();
  const streams: PDFRawStream[] = [];
  const push = (o: unknown) => {
    const r = o instanceof PDFRef ? doc.context.lookup(o) : o;
    if (r instanceof PDFRawStream) streams.push(r);
  };
  if (contents instanceof PDFArray) for (let i = 0; i < contents.size(); i++) push(contents.get(i));
  else push(contents);
  let src = '';
  for (const s of streams) {
    const data = decodePDFRawStream(s).decode();
    let chunk = '';
    for (let i = 0; i < data.length; i += 8192) chunk += String.fromCharCode(...data.subarray(i, i + 8192));
    src += chunk + '\n';
  }
  const segs = parseContentStream(src).map((s) => ({ x1: s.x1 * PT, y1: s.y1 * PT, x2: s.x2 * PT, y2: s.y2 * PT }));
  return { segments: segs, widthMm: width * PT, heightMm: height * PT };
}

/** Largest embedded JPEG (DCTDecode) image in the PDF bytes, or null. */
export function extractEmbeddedJpeg(bytes: Uint8Array): Uint8Array | null {
  let best: Uint8Array | null = null;
  // JPEG streams start with FF D8 FF and end with FF D9
  for (let i = 0; i < bytes.length - 3; i++) {
    if (bytes[i] !== 0xff || bytes[i + 1] !== 0xd8 || bytes[i + 2] !== 0xff) continue;
    // the stream must follow a "stream" keyword
    const head = String.fromCharCode(...bytes.subarray(Math.max(0, i - 12), i));
    if (!/stream\s*$/.test(head)) continue;
    let j = i + 3;
    const endIdx = indexOfAscii(bytes, 'endstream', j);
    const stop = endIdx < 0 ? bytes.length : endIdx;
    for (j = stop - 1; j > i; j--) if (bytes[j - 1] === 0xff && bytes[j] === 0xd9) break;
    if (j > i && (!best || j + 1 - i > best.length)) best = bytes.slice(i, j + 1);
    i = stop;
  }
  return best;
}

function indexOfAscii(bytes: Uint8Array, s: string, from: number): number {
  outer: for (let i = from; i <= bytes.length - s.length; i++) {
    for (let k = 0; k < s.length; k++) if (bytes[i + k] !== s.charCodeAt(k)) continue outer;
    return i;
  }
  return -1;
}
