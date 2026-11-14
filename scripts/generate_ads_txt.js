#!/usr/bin/env node
/**
 * Generates public/ads.txt from the AdSense publisher id.
 * Id resolution mirrors src/config/ads.ts: NEXT_PUBLIC_ADS_DISABLED=1 -> none;
 * else NEXT_PUBLIC_ADSENSE_CLIENT (process env, then .env files); else DEFAULT_ADSENSE_CLIENT from ads.ts.
 * - id -> `google.com, pub-XXXXXXXXXXXXXXXX, DIRECT, f08c47fec0942fa0`
 * - none -> a comment-only file (no fake publisher line)
 */
const fs = require('fs');
const path = require('path');

const root = path.join(__dirname, '..');

function envFileValue(key) {
  for (const f of ['.env.production.local', '.env.local', '.env.production', '.env']) {
    try {
      const text = fs.readFileSync(path.join(root, f), 'utf8');
      const re = new RegExp(String.raw`^\s*` + key + String.raw`\s*=\s*["']?([^"'\r\n#]+?)["']?\s*(?:#.*)?$`, 'm');
      const m = text.match(re);
      if (m && m[1].trim()) return m[1].trim();
    } catch { /* file missing */ }
  }
  return '';
}
const get = (k) => (process.env[k] || envFileValue(k)).trim();

let client = '';
if (get('NEXT_PUBLIC_ADS_DISABLED') !== '1') {
  let def = '';
  try {
    const src = fs.readFileSync(path.join(root, 'src', 'config', 'ads.ts'), 'utf8');
    const d = src.match(/DEFAULT_ADSENSE_CLIENT\s*=\s*'([^']+)'/);
    if (d) def = d[1];
  } catch { /* ignore */ }
  client = get('NEXT_PUBLIC_ADSENSE_CLIENT') || def;
}
const m = /^ca-pub-(\d{10,20})$/.exec(client);
const out = m
  ? `google.com, pub-${m[1]}, DIRECT, f08c47fec0942fa0\n`
  : '# No AdSense publisher id active (ads disabled). No authorised sellers declared.\n';

const file = path.join(root, 'public', 'ads.txt');
let current = '';
try { current = fs.readFileSync(file, 'utf8'); } catch { /* new file */ }
if (current !== out) fs.writeFileSync(file, out);
console.log(m ? `ads.txt: pub-${m[1]} written` : 'ads.txt: ads disabled, comment-only file');
