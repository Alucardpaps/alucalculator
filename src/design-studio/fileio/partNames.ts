/**
 * Part names from imported CAD files, cleaned for display.
 *
 * STEP stores non-ASCII text either with ISO 10303-21 escapes (\X2\015F\X0\ for "ş",
 * \X\E7 for "ç", \S\g for a character of the upper ISO 8859 half) or — as several Windows CAD
 * exporters do — as raw bytes in the local code page (Windows-1254 for Turkish). A reader that
 * decodes those raw bytes as UTF-8 returns U+FFFD replacement characters, which the UI then draws
 * as an empty box ("Shaft_D▯ut"). This module decodes the escapes, reads the PRODUCT names
 * straight from the file with a UTF-8 → Windows-1254 fallback, and uses them to recover a
 * mangled name.
 */

const REPLACEMENT = '�';

/** ISO 10303-21 string escapes → Unicode. */
export function decodeStepString(s: string): string {
  return s
    .replace(/''/g, "'")
    .replace(/\\X2\\((?:[0-9A-Fa-f]{4})+)\\X0\\/g, (_, hex: string) => hex.match(/.{4}/g)!.map((h) => String.fromCharCode(parseInt(h, 16))).join(''))
    .replace(/\\X4\\((?:[0-9A-Fa-f]{8})+)\\X0\\/g, (_, hex: string) => hex.match(/.{8}/g)!.map((h) => String.fromCodePoint(parseInt(h, 16))).join(''))
    .replace(/\\X\\([0-9A-Fa-f]{2})/g, (_, h: string) => String.fromCharCode(parseInt(h, 16)))
    .replace(/\\S\\(.)/g, (_, c: string) => String.fromCharCode(c.charCodeAt(0) + 128));
}

/** File text: strict UTF-8 when valid, else the Turkish Windows code page (a superset of Latin-1 for letters). */
export function decodeCadText(bytes: Uint8Array): string {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    try { return new TextDecoder('windows-1254').decode(bytes); } catch { return new TextDecoder('latin1').decode(bytes); }
  }
}

/** PRODUCT('id','name',…) names of a STEP file, decoded. */
export function stepProductNames(text: string): string[] {
  const out = new Set<string>();
  const re = /PRODUCT\s*\(\s*'((?:[^']|'')*)'\s*,\s*'((?:[^']|'')*)'/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(text))) {
    for (const raw of [m[2], m[1]]) { const v = decodeStepString(raw).trim(); if (v) out.add(v); }
  }
  return [...out];
}

/** UTF-8 text that was read as Latin-1 / Windows-1252 ("DiÅŸli") back to Unicode ("Dişli"). */
function fixMojibake(s: string): string {
  if (!/[ÃÄÅÆ][\u0080-¿Œ-™]/.test(s)) return s;
  try {
    const bytes = Uint8Array.from([...s].map((c) => {
      const code = c.charCodeAt(0);
      if (code < 256) return code;
      const cp1252: Record<number, number> = { 0x152: 0x8c, 0x153: 0x9c, 0x160: 0x8a, 0x161: 0x9a, 0x178: 0x9f, 0x17d: 0x8e, 0x17e: 0x9e, 0x192: 0x83, 0x2c6: 0x88, 0x2dc: 0x98, 0x2013: 0x96, 0x2014: 0x97, 0x2018: 0x91, 0x2019: 0x92, 0x201a: 0x82, 0x201c: 0x93, 0x201d: 0x94, 0x201e: 0x84, 0x2020: 0x86, 0x2021: 0x87, 0x2022: 0x95, 0x2026: 0x85, 0x2030: 0x89, 0x2039: 0x8b, 0x203a: 0x9b, 0x20ac: 0x80, 0x2122: 0x99 };
      const b = cp1252[code];
      if (b === undefined) throw new Error('not cp1252');
      return b;
    }));
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return s;
  }
}

/**
 * Display name for an imported part. `candidates` are names read from the file itself; a name
 * with replacement characters is matched against them (each U+FFFD standing for one or two
 * characters). Unrecoverable replacement characters and control characters are dropped.
 */
export function repairPartName(name: string, candidates: string[] = []): string {
  let s = fixMojibake(decodeStepString(name));
  if (s.includes(REPLACEMENT)) {
    const esc = s.split(REPLACEMENT).map((p) => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'));
    const re = new RegExp(`^${esc.join('.{1,2}')}$`, 'u');
    const hit = candidates.find((c) => re.test(c));
    s = hit ?? s.replace(/�+/g, '');
  }
  // eslint-disable-next-line no-control-regex
  return s.replace(/[\u0000-\u001F\u007F]/g, '').replace(/\s{2,}/g, ' ').trim();
}
