/**
 * "Text on an accent fill" rule shared by audit_design_system.mjs and codemod_instrument.mjs.
 * A class string is split into segments at quotes and `${ … }` so the branches of a ternary
 * inside a template literal are judged separately. Within a segment, `v:text-white` (or
 * text-black / text-[var(--bg-0)]) is a violation when the same segment has `v:bg-<accent>`
 * for the same variant prefix `v` (empty prefix = base state).
 */
const ACCENT_BG = String.raw`bg-(?:cyan-[4-6]00|accent|\[var\(--cyan\)\]|\[var\(--cyan-dim\)\])`;
const TEXT_RE = /(?<![\w/[-])((?:[a-z0-9-]+:)*)text-(white|black|\[var\(--bg-0\)\])(?:\/\d+)?(?![\w-])/g;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

const hasAccentBg = (seg, variant) => new RegExp(String.raw`(?:^|\s)${esc(variant)}${ACCENT_BG}(?=\s|$)`).test(seg);

/** Every offending text class in a class-string body: [{ text, variant }]. */
export function accentInkHits(body) {
  const out = [];
  for (const seg of body.split(/\$\{|\}|['"`]/)) {
    for (const m of seg.matchAll(TEXT_RE)) if (hasAccentBg(seg, m[1])) out.push({ text: m[0], variant: m[1] });
  }
  return out;
}

/** Rewrites offending text classes to text-[var(--accent-ink)]; returns [newBody, count]. */
export function fixAccentInk(body) {
  let n = 0;
  const fixed = body.replace(/[^'"`${}]+/g, (seg) =>
    seg.replace(TEXT_RE, (m, v) => {
      if (!hasAccentBg(seg, v)) return m;
      n++;
      return `${v}text-[var(--accent-ink)]`;
    }),
  );
  return [fixed, n];
}
