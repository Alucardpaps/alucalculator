#!/usr/bin/env node
/**
 * "AluCalc Instrument" v6 codemod (re-runnable, idempotent). Node port + extension of
 * scripts/theme/codemod_colors.py and codemod_calm.py, for machines without Python.
 *
 *   node scripts/design/codemod_instrument.mjs [--dry] [--report] <paths…>
 *
 *   C1 hex colour in a class            bg-[#0c1016] → bg-[var(--bg-0)], text-[#8b5cf6] → accent …
 *   C2 hex colour in inline chrome style background: '#0c1016' → 'var(--bg-0)'
 *   C3 coloured glow shadows            shadow-[#00e5ff], shadow-cyan-500/40 → removed
 *   C4 glassmorphism                    backdrop-blur-* → removed (panels keep their solid token bg)
 *   C5 type scale                       text-[8px] → text-[9px], text-[9.5px] → text-[10px],
 *                                       text-[14px] → text-sm … (micro scale is 9–13px)
 *   C7 forbidden gradients              gradient heading text → ink; purple/pink gradient fills →
 *                                       solid accent (or --accent-soft for dark panel washes)
 *   C6 text on an accent fill           bg-cyan-500 text-white|text-black|text-[var(--bg-0)]
 *                                       → text-[var(--accent-ink)]
 *
 * Skips: src/design-studio/** and src/cad/part/PartStudio.tsx (owned by another session),
 * tests, locales, kernels, printable report/PDF templates and any file with `palette-literal`.
 * Hue mapping (oklab) follows codemod_colors.py: cyan family → --cyan, status hues → --ok/--warn/
 * --bad/--std, neutrals → surfaces/lines/ink by lightness. Purple/pink/violet chrome (forbidden
 * "AI" hues) → the accent; other decorative hues are left for manual review.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fixAccentInk } from './accentInk.mjs';
import { fixGradients } from './gradients.mjs';

const args = process.argv.slice(2);
const DRY = args.includes('--dry');
const REPORT = args.includes('--report');
const roots = args.filter((a) => !a.startsWith('--'));
if (!roots.length) { console.error('usage: codemod_instrument.mjs [--dry] <paths…>'); process.exit(1); }

const SKIP = [/\/src\/design-studio\//, /\/src\/cad\/part\/PartStudio\.tsx$/, /\/tests?\//, /\/locales\//, /\/dictionaries\//, /\/kernel\//, /\/node_modules\//];
const SKIP_NAME = /pdfGenerator|pdfReportEngine|CalculationReport|ReportSettings|Certificate|export-utils|ReportTemplate|PrintView/;

// ── colour science (same thresholds as codemod_colors.py) ──
const hexToRgb = (h) => {
  h = h.replace('#', '');
  if (h.length === 3 || h.length === 4) h = h.slice(0, 3).split('').map((c) => c + c).join('');
  return [0, 2, 4].map((i) => parseInt(h.slice(i, i + 2), 16) / 255);
};
const lin = (c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4);
const oklab = (rgb) => {
  const [r, g, b] = rgb.map(lin);
  let l = 0.4122214708 * r + 0.5363325363 * g + 0.0514459929 * b;
  let m = 0.2119034982 * r + 0.6806995451 * g + 0.1073969566 * b;
  let s = 0.0883024619 * r + 0.2817188376 * g + 0.6299787005 * b;
  [l, m, s] = [l, m, s].map(Math.cbrt);
  const L = 0.2104542553 * l + 0.793617785 * m - 0.0040720468 * s;
  const A = 1.9779984951 * l - 2.428592205 * m + 0.4505937099 * s;
  const B = 0.0259040371 * l + 0.7827717662 * m - 0.808675766 * s;
  return [L, Math.hypot(A, B), ((Math.atan2(B, A) * 180) / Math.PI + 360) % 360];
};
const SURFACE = new Set(['bg', 'from', 'to', 'via']);
const LINE = new Set(['border', 'border-t', 'border-b', 'border-l', 'border-r', 'border-x', 'border-y', 'divide', 'ring', 'outline']);
const TEXT = new Set(['text', 'fill', 'stroke', 'placeholder', 'caret', 'decoration', 'accent']);
function tokenFor(prop, hx) {
  const [L, C, H] = oklab(hexToRgb(hx));
  if (C > 0.08 && H >= 180 && H <= 235 && L > 0.6) return 'var(--cyan)';
  if (C > 0.08 && H >= 180 && H <= 235 && L > 0.45) return 'var(--cyan-dim)';
  if (C > 0.09) {
    if (H >= 135 && H < 180 && L > 0.55) return 'var(--ok)';
    if (H >= 60 && H < 95 && L > 0.6) return 'var(--warn)';
    if ((H < 40 || H >= 350) && L > 0.5) return 'var(--bad)';
    if (H >= 240 && H < 275 && L > 0.6) return 'var(--std)';
    if (H >= 275 && H < 350) return 'var(--cyan)'; // purple/pink chrome → accent (opacity modifiers keep their meaning)
    if (H >= 235 && H < 275) return 'var(--cyan)'; // darker blues used as accent
    return null;
  }
  if (SURFACE.has(prop)) {
    if (L < 0.15) return 'var(--bg-0)';
    if (L < 0.19) return 'var(--bg-1)';
    if (L < 0.23) return 'var(--bg-2)';
    if (L < 0.29) return 'var(--bg-3)';
    if (L < 0.4) return 'var(--line-strong)';
    if (L > 0.96) return null;
    if (L > 0.9) return 'var(--ink)';
    return null;
  }
  if (LINE.has(prop)) {
    if (L < 0.33) return 'var(--line)';
    if (L < 0.46) return 'var(--line-strong)';
    if (L < 0.7) return 'var(--alu-dim)';
    return null;
  }
  if (TEXT.has(prop)) {
    if (L > 0.93) return 'var(--ink)';
    if (L > 0.8) return 'var(--alu)';
    if (L > 0.66) return 'var(--alu-dim)';
    if (L > 0.45) return 'var(--muted)';
    if (L < 0.2) return 'var(--bg-0)';
  }
  return null;
}

const stats = {};
const bump = (k, n = 1) => { stats[k] = (stats[k] ?? 0) + n; };
const left = {};

const CLASS_HEX = /(?<![\w-])((?:[a-z0-9-]+:)*)(bg|from|to|via|text|fill|stroke|placeholder|caret|decoration|accent|border(?:-[trblxy])?|divide|ring|outline)-\[#([0-9a-fA-F]{3,8})\]/g;
const GLOW = /\s?(?<![\w-])(?:[a-z0-9-]+:)*shadow-(?:\[#[0-9a-fA-F]{3,8}\]|(?:cyan|sky|blue|indigo|violet|purple|fuchsia|pink|emerald|teal|amber)-\d{2,3})(?:\/\d+)?(?![\w-])/g;
const BLUR = /\s?(?<![\w-])(?:[a-z0-9-]+:)*backdrop-blur(?:-(?:none|xs|sm|md|lg|xl|2xl|3xl|\[[^\]]+\]))?(?![\w-])/g;
const FONT = /(?<![\w-])((?:[a-z0-9-]+:)*)text-\[(\d+(?:\.\d+)?)px\]/g;
const STYLE_HEX = /\b(background|backgroundColor|borderColor|color|borderTopColor|borderBottomColor|borderLeftColor|borderRightColor)(\s*:\s*)(['"])#([0-9a-fA-F]{3,8})\3/g;
const STYLE_PROP = { background: 'bg', backgroundColor: 'bg', borderColor: 'border', color: 'text', borderTopColor: 'border', borderBottomColor: 'border', borderLeftColor: 'border', borderRightColor: 'border' };
const STYLE_GLOW = /\b(boxShadow)(\s*:\s*)(['"])([^'"]*rgba?\([^'"]*)\3/g;

function snapFont(variants, px) {
  const v = Number(px);
  if (v >= 9 && v <= 13 && Number.isInteger(v)) return null;
  if (v < 9) return `${variants}text-[9px]`;
  if (v < 13) return `${variants}text-[${Math.round(v + 0.01)}px]`; // 9.5→10, 10.5→11, 11.5→12, 12.5→13
  if (v < 15) return `${variants}text-sm`;
  if (v < 17) return `${variants}text-base`;
  if (v < 19) return `${variants}text-lg`;
  if (v < 22) return `${variants}text-xl`;
  return null; // display sizes: manual review
}

/** Applies class rules to one class-ish string body. */
function fixClasses(s) {
  let o = s;
  o = o.replace(CLASS_HEX, (m, variants, prop, hx) => {
    const tok = tokenFor(prop, hx);
    if (!tok) { left[`${prop}-#${hx.toLowerCase()}`] = (left[`${prop}-#${hx.toLowerCase()}`] ?? 0) + 1; return m; }
    bump('C1 class hex');
    return `${variants}${prop}-[${tok}]`;
  });
  o = o.replace(GLOW, () => { bump('C3 glow shadow'); return ''; });
  o = o.replace(BLUR, () => { bump('C4 backdrop-blur'); return ''; });
  o = o.replace(FONT, (m, variants, px) => { const r = snapFont(variants, px); if (!r) return m; bump('C5 type scale'); return r; });
  { const [fx, n] = fixGradients(o); if (n) bump('C7 gradient', n); o = fx; }
  { const [fx, n] = fixAccentInk(o); if (n) bump('C6 accent-ink', n); o = fx; }
  return o;
}

const STR = /(["'`])((?:\\.|(?!\1)[^\\\n])*?)\1/g;
const looksLikeClasses = (s) => /(?:^|\s)(?:[a-z0-9-]+:)*(?:bg|text|border|rounded|p[xytrbl]?|m[xytrbl]?|flex|grid|w|h|font|shadow|ring|from|to|via|backdrop)-[\w[\]#./%()-]+/.test(s);

const files = [];
const walk = (p) => {
  if (!fs.existsSync(p)) return;
  if (fs.statSync(p).isFile()) { files.push(p); return; }
  for (const f of fs.readdirSync(p)) walk(path.join(p, f));
};
roots.forEach(walk);

const changed = [];
for (const f of files) {
  const norm = '/' + f.replace(/\\/g, '/');
  if (!/\.(tsx|jsx)$/.test(f) || SKIP.some((r) => r.test(norm)) || SKIP_NAME.test(path.basename(f))) continue;
  const text = fs.readFileSync(f, 'utf8');
  if (text.includes('palette-literal')) continue;
  let out = text.replace(STR, (m, q, body) => (looksLikeClasses(body) ? q + fixClasses(body) + q : m));
  // inline chrome styles (not in drawing / 3D / chart files, where colours are data)
  if (!/visualiz|blueprint|drawing|svg|3d|mesh|scene|schematic|chart|plot|diagram/i.test(path.basename(f))) {
    out = out.replace(/style=\{\{([\s\S]*?)\}\}/g, (blk, body) => 'style={{' + body
      .replace(STYLE_HEX, (m, key, sep, q, hx) => { const tok = tokenFor(STYLE_PROP[key], hx); if (!tok) return m; bump('C2 style hex'); return `${key}${sep}${q}${tok}${q}`; })
      .replace(STYLE_GLOW, (m, key, sep, q) => { bump('C2 style shadow'); return `${key}${sep}${q}var(--shadow-2)${q}`; }) + '}}');
  }
  if (out !== text) {
    changed.push(f.replace(/\\/g, '/'));
    if (!DRY) {
      for (let i = 0; ; i++) { try { fs.writeFileSync(f, out); break; } catch (e) { if (i > 10) throw e; Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300); } }
    }
  }
}
console.log(JSON.stringify({ files_changed: changed.length, ...stats }, null, 1));
if (REPORT) {
  console.log('left (decorative hue, manual):', Object.entries(left).sort((a, b) => b[1] - a[1]).slice(0, 30));
  console.log(changed.join('\n'));
}
