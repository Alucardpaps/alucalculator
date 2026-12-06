#!/usr/bin/env node
/**
 * Design-system audit ("AluCalc Instrument" v6, .agents/rules/design-system-instrument.md).
 * Counts violations per rule and per directory under src/. Not shipped in the bundle.
 *
 *   node scripts/design/audit_design_system.mjs                 # table, grouped by 2-level dir
 *   node scripts/design/audit_design_system.mjs src/cad --depth 3
 *   node scripts/design/audit_design_system.mjs --json out.json  # machine-readable totals
 *   node scripts/design/audit_design_system.mjs --list hex src/cad/components   # every hit of one rule
 *
 * Rules (class strings and inline styles in .tsx/.jsx; .ts files only for html-class toggles):
 *   hex        hex/rgb colour in a class (`bg-[#0a0e14]`) or an inline chrome style (`background: '#111'`)
 *   hexconst   hex/rgb values in a colour-constant object (const COLORS = { accent: '#00e5ff' })
 *              that feeds inline styles; drawing / canvas / 3D / chart files are exempt
 *   blur       backdrop-blur-* (classes) or backdropFilter: 'blur(…)' (inline styles)
 *   gradient   purple/pink/fuchsia/violet gradient stops, aurora classes, gradient text (bg-clip-text)
 *   radius     arbitrary radii above 12px (rounded-[16px], rounded-[2rem]); rounded-2xl/3xl are capped
 *              at 10/12px in globals.css (--radius-2xl/--radius-3xl) and are allowed
 *   shouty     italic + font-black in the same class string
 *   neutral    text-white / text-black on an accent fill (must be --accent-ink; unreadable in light themes).
 *              Plain neutrals elsewhere are remapped to tokens by src/styles/palette.css and are not counted.
 *   fontsize   arbitrary font sizes outside the instrument scale (9–13px micro labels, used by the
 *              system's own .work-* primitives); larger text must use the Tailwind scale (text-sm…)
 *   fontfamily ad-hoc font families (font-['…'], fontFamily in inline styles)
 *   htmlclass  toggling light/dark classes on <html>
 *
 * Printable report markup (black-on-white on purpose, wrapped in .palette-literal) is skipped when
 * it sits between `design-audit:print-start` and `design-audit:print-end` comments.
 *
 * SVG technical drawings, Three.js materials and chart series colours are exempt from `hex`
 * by rule; this script skips `fill=`, `stroke=`, `color=` JSX attributes and `new THREE.Color`,
 * and does not look inside .ts files, so the hex count is chrome-only.
 */
import fs from 'node:fs';
import path from 'node:path';
import { accentInkHits } from './accentInk.mjs';

const args = process.argv.slice(2);
const opt = (name) => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined; };
const listRule = opt('--list');
const jsonOut = opt('--json');
const depth = Number(opt('--depth') ?? 2);
const skipVals = new Set([listRule, jsonOut, opt('--depth')].filter(Boolean));
const roots = args.filter((a) => !a.startsWith('--') && !skipVals.has(a));
if (!roots.length) roots.push('src');

const RULES = ['hex', 'hexconst', 'blur', 'gradient', 'radius', 'shouty', 'neutral', 'fontsize', 'fontfamily', 'htmlclass'];

const files = [];
const walk = (p) => {
  if (!fs.existsSync(p)) return;
  if (fs.statSync(p).isFile()) { files.push(p); return; }
  for (const f of fs.readdirSync(p)) {
    if (f === 'node_modules' || f.startsWith('.')) continue;
    walk(path.join(p, f));
  }
};
roots.forEach(walk);

// class-ish strings: className="…", className={`…`}, cn('…'), clsx('…'), and plain string literals
// that look like Tailwind class lists (contain at least two utility-looking tokens).
const STR_RE = /(["'`])((?:\\.|(?!\1)[^\\\n])*?)\1/g;
const looksLikeClasses = (s) => /(?:^|\s)(?:[a-z]+:)*(?:bg|text|border|rounded|p[xytrbl]?|m[xytrbl]?|flex|grid|w|h|font|shadow|ring|from|to|via)-[\w[\]#./%-]+/.test(s);

const R = {
  hexClass: /(?:^|[\s"'`:])(?:[a-z-]+:)*(?:bg|text|border(?:-[trblxy])?|ring|outline|from|via|to|fill|stroke|divide|placeholder|caret|accent|shadow|decoration)-\[(?:#[0-9a-fA-F]{3,8}|rgba?\([^\]]*\))[^\]]*\]/g,
  hexStyle: /(?<![.\w$])(?:background|backgroundColor|color|borderColor|border|borderTop|borderBottom|borderLeft|borderRight|outline|boxShadow)\s*:\s*['"`][^'"`]*(?:#[0-9a-fA-F]{3,8}\b|rgba?\()/g,
  blur: /\bbackdrop-blur(?:-[\w[\].]+)?\b/g,
  gradient: /\b(?:from|via|to)-(?:purple|pink|fuchsia|violet)-\d{2,3}\b|\baurora\b|\bbg-clip-text\b/g,
  radius: /\brounded(?:-(?:t|b|l|r|tl|tr|bl|br|s|e|ss|se|es|ee))?-\[(\d+(?:\.\d+)?)(px|rem)\]/g,
  neutral: /(?:^|[\s"'`:])(?:text-white|text-black)(?:\/\d+)?(?=[\s"'`]|$)/g,
  accentFill: /(?:^|[\s"'`])bg-(?:cyan-[4-6]00|accent|\[var\(--cyan\)\]|\[var\(--cyan-dim\)\])(?=[\s"'`]|$)/,
  fontsize: /\btext-\[(\d+(?:\.\d+)?)(px|rem|em)\]/g,
  fontfamily: /\bfont-\[['"][^\]]+\]|\bfontFamily\s*:/g,
  htmlclass: /documentElement\.classList\.(?:add|remove|toggle)\(\s*['"](?:dark|light|paper)['"]/g,
};

const counts = {}; // dir -> rule -> n
const hits = [];
let printRanges = []; // [startLine, endLine] of design-audit:print-start … print-end regions in the current file
const add = (file, rule, n, sample, line) => {
  if (!n) return;
  if (printRanges.some(([a, b]) => line >= a && line <= b)) return;
  const rel = file.replace(/\\/g, '/');
  const dir = rel.split('/').slice(0, depth).join('/');
  (counts[dir] ??= Object.fromEntries(RULES.map((r) => [r, 0])))[rule] += n;
  if (listRule === rule) hits.push(`${rel}:${line}  ${sample}`);
};
const lineOf = (code, idx) => code.slice(0, idx).split('\n').length;

for (const f of files) {
  const isJsx = /\.(tsx|jsx)$/.test(f);
  const isTs = /\.(ts|js|mjs)$/.test(f);
  if (!isJsx && !isTs) continue;
  const code = fs.readFileSync(f, 'utf8');
  printRanges = [];
  for (const m of code.matchAll(/design-audit:print-start[\s\S]*?design-audit:print-end/g)) printRanges.push([lineOf(code, m.index), lineOf(code, m.index + m[0].length)]);
  for (const m of code.matchAll(R.htmlclass)) add(f, 'htmlclass', 1, m[0], lineOf(code, m.index));
  if (!isJsx) continue;

  if (!/drawing|canvas|visualiz|blueprint|svg|3d|scene|chart|plot|diagram|kit/i.test(path.basename(f))) {
    for (const m of code.matchAll(/const\s+(?:COLORS|COLOR|THEME|PALETTE|TOKENS|UI|C)\s*=\s*\{([\s\S]*?)\n\}/g)) {
      for (const h of m[1].matchAll(/#[0-9a-fA-F]{3,8}\b|rgba?\(/g)) add(f, 'hexconst', 1, h[0], lineOf(code, m.index + 1 + h.index));
    }
  }
  // inline styles only (style={{ … }}); colour fields in data arrays are not chrome
  for (const b of code.matchAll(/style=\{\{([\s\S]*?)\}\}/g)) {
    const base = b.index + 8;
    for (const m of b[1].matchAll(R.hexStyle)) add(f, 'hex', 1, m[0], lineOf(code, base + m.index));
    for (const m of b[1].matchAll(/\bfontFamily\s*:\s*(['"`])([^'"`]*)\1/g)) {
      if (!/^(?:inherit|var\(--)/.test(m[2])) add(f, 'fontfamily', 1, m[0], lineOf(code, base + m.index));
    }
    for (const m of b[1].matchAll(/\b(?:backdropFilter|WebkitBackdropFilter)\s*:\s*['"`]blur/g)) add(f, 'blur', 1, m[0], lineOf(code, base + m.index));
  }
  for (const m of code.matchAll(/\bfont-\[['"][^\]]+\]/g)) add(f, 'fontfamily', 1, m[0], lineOf(code, m.index));

  for (const sm of code.matchAll(STR_RE)) {
    const s = sm[2];
    if (!looksLikeClasses(s)) continue;
    const at = lineOf(code, sm.index);
    for (const m of s.matchAll(R.hexClass)) add(f, 'hex', 1, m[0].trim(), at);
    for (const m of s.matchAll(R.blur)) add(f, 'blur', 1, m[0], at);
    for (const m of s.matchAll(R.gradient)) add(f, 'gradient', 1, m[0], at);
    for (const m of s.matchAll(R.radius)) {
      const px = m[2] === 'rem' ? Number(m[1]) * 16 : Number(m[1]);
      if (px <= 12) continue;
      add(f, 'radius', 1, m[0], at);
    }
    if (/(?<![\w-])italic(?![\w-])/.test(s) && /\bfont-black\b/.test(s)) add(f, 'shouty', 1, s.slice(0, 80), at);
    for (const h of accentInkHits(s)) add(f, 'neutral', 1, h.text, at);
    for (const m of s.matchAll(R.fontsize)) {
      const px = m[2] === 'px' ? Number(m[1]) : Number(m[1]) * 16;
      if (Number.isInteger(px) && px >= 9 && px <= 13) continue;
      add(f, 'fontsize', 1, m[0], at);
    }
  }
}

if (listRule) { console.log(hits.join('\n')); console.log(`\n${hits.length} ${listRule} hits`); process.exit(0); }

const dirs = Object.keys(counts).sort();
const total = Object.fromEntries(RULES.map((r) => [r, dirs.reduce((a, d) => a + counts[d][r], 0)]));
const sum = (o) => RULES.reduce((a, r) => a + o[r], 0);
const pad = (s, n) => String(s).padStart(n);
const w = Math.max(10, ...dirs.map((d) => d.length));
console.log(`${'directory'.padEnd(w)} ${RULES.map((r) => pad(r, 9)).join(' ')} ${pad('total', 7)}`);
for (const d of dirs.sort((a, b) => sum(counts[b]) - sum(counts[a]))) {
  if (!sum(counts[d])) continue;
  console.log(`${d.padEnd(w)} ${RULES.map((r) => pad(counts[d][r], 9)).join(' ')} ${pad(sum(counts[d]), 7)}`);
}
console.log(`${'TOTAL'.padEnd(w)} ${RULES.map((r) => pad(total[r], 9)).join(' ')} ${pad(sum(total), 7)}`);
if (jsonOut) fs.writeFileSync(jsonOut, JSON.stringify({ total, byDir: counts }, null, 2));
