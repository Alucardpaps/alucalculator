#!/usr/bin/env node
/**
 * Lists `t12(lang, en, tr)` calls whose English key has no entry in src/locales/t12table.json.
 * Such strings show Turkish (inline) but fall back to English in the other 10 languages.
 *
 *   node scripts/audit_missing_t12.mjs                    # default dirs, summary
 *   node scripts/audit_missing_t12.mjs src/cad src/design-studio
 *   node scripts/audit_missing_t12.mjs --list             # print every missing key
 *   node scripts/audit_missing_t12.mjs --strict           # exit 1 when anything is missing
 *
 * Also covers trCad('…') keys (via CAD_I18N_MAP) and 2D CAD this.setPrompt('…') keys.
 * Also reports leftover two-language ternaries (`T(isTr, …)` / `isTr ? … : …`) that can
 * never show the other 10 languages. Writes scripts/missing_t12_keys.json ({ en, tr, file }).
 */
import fs from 'node:fs';
import path from 'node:path';

const args = process.argv.slice(2);
const flags = new Set(args.filter((a) => a.startsWith('--')));
const dirs = args.filter((a) => !a.startsWith('--'));
const DEFAULT_DIRS = ['src/components/modules', 'src/modules', 'src/design-studio', 'src/cad'];
const roots = dirs.length ? dirs : DEFAULT_DIRS;

const table = JSON.parse(fs.readFileSync('src/locales/t12table.json', 'utf8'));
const lowerKeys = new Set(Object.keys(table).map((k) => k.toLowerCase().trim()));
// Strings without a word of 2+ letters (e.g. "R10", "1×45°", "A4 (210x297)") read the same in
// every language and need no table entry.
const neutral = (s) => !/\p{L}{2,}/u.test(s);
const has = (en) => neutral(en) || Boolean(table[en] || table[en.trim()] || lowerKeys.has(en.toLowerCase().trim()));

// 2D CAD panels translate through trCad(text, lang), which maps `text` via CAD_I18N_MAP to an
// English t12 key (src/cad/components/cadPanelI18n.ts). Load that map to resolve trCad keys.
const CAD_MAP_FILE = 'src/cad/components/cadPanelI18n.ts';
let cadMap = {};
if (fs.existsSync(CAD_MAP_FILE)) {
  const m = fs.readFileSync(CAD_MAP_FILE, 'utf8').match(/CAD_I18N_MAP[^=]*=\s*(\{[\s\S]*?\n\});/);
  if (m) cadMap = JSON.parse(m[1]);
}

function scanDir(dir) {
  if (!fs.existsSync(dir)) return [];
  if (fs.statSync(dir).isFile()) return [dir];
  const out = [];
  for (const item of fs.readdirSync(dir)) {
    const full = path.join(dir, item);
    if (fs.statSync(full).isDirectory()) out.push(...scanDir(full));
    else if (/\.(tsx?|jsx?)$/.test(full) && !/\.test\./.test(full)) out.push(full);
  }
  return out;
}

/** Reads a JS string literal at `i` (quote char at code[i]). Returns { value, end, dynamic } or null. */
function readString(code, i) {
  const q = code[i];
  if (q !== "'" && q !== '"' && q !== '`') return null;
  let value = '';
  let dynamic = false;
  for (let j = i + 1; j < code.length; j++) {
    const c = code[j];
    if (c === '\\') {
      const n = code[j + 1];
      const map = { n: '\n', t: '\t', r: '\r', '\\': '\\', "'": "'", '"': '"', '`': '`', '0': '\0' };
      if (n === 'u') {
        const m = /^u\{([0-9a-fA-F]+)\}|^u([0-9a-fA-F]{4})/.exec(code.slice(j + 1, j + 10));
        if (m) {
          value += String.fromCodePoint(parseInt(m[1] ?? m[2], 16));
          j += m[0].length;
          continue;
        }
      }
      if (n === '\n') { j += 1; continue; }
      value += map[n] ?? n;
      j += 1;
      continue;
    }
    if (q === '`' && c === '$' && code[j + 1] === '{') dynamic = true;
    if (c === q) return { value, end: j + 1, dynamic };
    if (q !== '`' && c === '\n') return null;
    value += c;
  }
  return null;
}

const skipWs = (code, i) => {
  while (i < code.length && /\s/.test(code[i])) i++;
  return i;
};

/**
 * Local wrappers such as `const tt = (en: string, tr: string) => t12(language, en, tr);`
 * (either parameter order). Returns [{ name, enFirst }].
 */
function findWrappers(code) {
  const re = /\bconst\s+(\w+)\s*=\s*\(\s*(\w+)\s*:\s*string\s*,\s*(\w+)\s*\??:\s*string\s*\)\s*(?::\s*string\s*)?=>\s*t12\(\s*[^,]+,\s*(\w+)\s*,\s*(\w+)\s*\)/g;
  const out = [];
  let m;
  while ((m = re.exec(code))) {
    if (m[4] === m[2] && m[5] === m[3]) out.push({ name: m[1], enFirst: true });
    else if (m[4] === m[3] && m[5] === m[2]) out.push({ name: m[1], enFirst: false });
  }
  return out;
}

/** OneDrive can lock files briefly; retry a few times before failing. */
function writeRetry(file, text) {
  for (let i = 0; ; i++) {
    try { fs.writeFileSync(file, text); return; } catch (e) {
      if (i >= 10) throw e;
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 300);
    }
  }
}

const escRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * Finds t12 / t12f calls (first arg = language expression, then en and optional tr literals)
 * and calls of local wrappers (en/tr literals directly).
 */
function findCalls(code) {
  const calls = [];
  const wrappers = findWrappers(code);
  const names = ['t12f?', ...wrappers.map((w) => escRe(w.name))];
  const re = new RegExp(String.raw`(?<![\w$.])(${names.join('|')})\(`, 'g');
  let m;
  while ((m = re.exec(code))) {
    const wrapper = wrappers.find((w) => w.name === m[1]);
    let i = m.index + m[0].length;
    if (!wrapper) {
      let depth = 0;
      for (; i < code.length; i++) {
        const c = code[i];
        if (c === '(' || c === '[' || c === '{') depth++;
        else if (c === ')' || c === ']' || c === '}') { if (depth === 0) break; depth--; }
        else if (c === ',' && depth === 0) break;
      }
      if (code[i] !== ',') continue;
      i += 1;
    }
    i = skipWs(code, i);
    const line = code.slice(0, m.index).split('\n').length;
    const first = readString(code, i);
    if (!first) { if (!wrapper) calls.push({ line, nonLiteral: true }); continue; }
    let second;
    let k = skipWs(code, first.end);
    if (code[k] === ',') {
      k = skipWs(code, k + 1);
      second = readString(code, k);
    }
    const en = wrapper && !wrapper.enFirst ? second : first;
    const tr = wrapper && !wrapper.enFirst ? first : second;
    if (!en) continue;
    calls.push({ line, en: en.value, tr: tr?.value, dynamic: en.dynamic });
  }
  // trCad('text', lang): the key is CAD_I18N_MAP[text].en when mapped, else the text itself
  const reCad = /(?<![\w$.])trCad\(/g;
  while ((m = reCad.exec(code))) {
    const s = readString(code, skipWs(code, m.index + m[0].length));
    if (!s) continue;
    const line = code.slice(0, m.index).split('\n').length;
    const mapped = cadMap[s.value];
    calls.push({ line, en: mapped ? mapped.en : s.value, tr: mapped?.tr, dynamic: s.dynamic && !mapped });
  }
  // 2D CAD commands: BaseCommand.setPrompt('English key', vars) translates through t12
  if (/[\\/]cad[\\/]commands[\\/]/.test(currentFile)) {
    const reP = /(?<![\w$])(?:this\.setPrompt|cadPrompt)\(/g;
    while ((m = reP.exec(code))) {
      const s = readString(code, skipWs(code, m.index + m[0].length));
      if (!s) continue;
      calls.push({ line: code.slice(0, m.index).split('\n').length, en: s.value, dynamic: s.dynamic });
    }
  }
  return calls;
}

const files = roots.flatMap(scanDir);
const report = [];
const missingAll = new Map();
let ternaryTotal = 0;
let dynamicTotal = 0;

let currentFile = '';
for (const f of files) {
  currentFile = f;
  const code = fs.readFileSync(f, 'utf8');
  const calls = findCalls(code);
  const ternaries = (code.match(/\bT\(\s*isTr\b|\bisTr\s*\?(?![:.?])|\b(?:language|lang)\s*===\s*'tr'\s*\?(?![:.?])/g) ?? []).length;
  ternaryTotal += ternaries;
  if (!calls.length && !ternaries) continue;
  const literal = calls.filter((c) => !c.nonLiteral && !c.dynamic);
  const dynamic = calls.filter((c) => c.dynamic);
  dynamicTotal += dynamic.length;
  const missing = literal.filter((c) => !has(c.en));
  for (const c of missing) if (!missingAll.has(c.en)) missingAll.set(c.en, { en: c.en, tr: c.tr, file: `${f.replace(/\\/g, '/')}:${c.line}` });
  report.push({ file: f.replace(/\\/g, '/'), total: calls.length, missing, dynamic, ternaries });
}

// every CAD_I18N_MAP target is shown through trCad, so each needs a table entry too
if (files.some((f) => f.replace(/\\/g, '/').endsWith(CAD_MAP_FILE))) {
  const missing = Object.values(cadMap).filter((v) => !has(v.en)).map((v) => ({ line: 0, en: v.en, tr: v.tr }));
  for (const c of missing) if (!missingAll.has(c.en)) missingAll.set(c.en, { en: c.en, tr: c.tr, file: CAD_MAP_FILE });
  if (missing.length) report.push({ file: `${CAD_MAP_FILE} (CAD_I18N_MAP)`, total: Object.keys(cadMap).length, missing, dynamic: [], ternaries: 0 });
}

report.sort((a, b) => b.missing.length - a.missing.length || b.ternaries - a.ternaries);
console.log(`t12 audit — ${roots.join(', ')}`);
for (const r of report.filter((r) => r.missing.length || r.ternaries || (flags.has('--list') && r.dynamic.length))) {
  console.log(`  ${r.file}: calls=${r.total} missing=${r.missing.length} dynamic=${r.dynamic.length} tr/en-ternaries=${r.ternaries}`);
  if (flags.has('--list')) {
    for (const c of r.missing) console.log(`      L${c.line} missing: ${JSON.stringify(c.en)}`);
    for (const c of r.dynamic) console.log(`      L${c.line} dynamic key: ${JSON.stringify(c.en)}`);
  }
}
console.log(`\nUnique missing keys: ${missingAll.size}`);
console.log(`Dynamic template keys (cannot be looked up): ${dynamicTotal}`);
console.log(`Two-language ternaries left: ${ternaryTotal}`);
writeRetry('scripts/missing_t12_keys.json', `${JSON.stringify([...missingAll.values()], null, 2)}\n`);
if (flags.has('--strict') && (missingAll.size || dynamicTotal)) process.exit(1);
