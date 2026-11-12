/**
 * C7 forbidden gradients (used by codemod_instrument.mjs), judged per quoted segment so the
 * branches of a ternary inside a template literal are handled separately:
 *  - gradient heading text (bg-gradient-* … bg-clip-text text-transparent) → plain --ink text
 *  - purple/pink/fuchsia/violet "AI" gradient fills → a solid accent (bright stops, with a
 *    --cyan-dim hover when the gradient had hover stops) or the soft accent tint (dark 800–950
 *    stops, which are panel washes)
 */
const GRAD_DIR = /(?<![\w-])(?:[a-z0-9-]+:)*bg-gradient-to-(?:t|b|l|r|tl|tr|bl|br)(?![\w-])/g;
const GRAD_STOP = /(?<![\w-])(?:[a-z0-9-]+:)*(?:from|via|to)-(?:[a-z]+-\d{2,3}|white|black|transparent|\[[^\]]+\])(?:\/\d+)?(?![\w-])/g;
const AI_HUE = /(?<![\w-])(?:[a-z0-9-]+:)*(?:from|via|to)-(?:purple|pink|fuchsia|violet)-\d{2,3}/;
const CLIP = /(?<![\w-])bg-clip-text(?![\w-])/;

export function fixGradients(body) {
  let n = 0;
  const out = body.replace(/[^'"`${}]+/g, (seg) => {
    GRAD_DIR.lastIndex = 0;
    if (!GRAD_DIR.test(seg)) return seg;
    const clip = CLIP.test(seg);
    if (!clip && !AI_HUE.test(seg)) return seg;
    n++;
    const stops = seg.match(GRAD_STOP) ?? [];
    // panel washes: dark 800–950 stops, or translucent stops (≤ 40 % opacity)
    const dark = stops
      .filter((s) => !s.includes(':'))
      .some((s) => /-(?:8|9)\d0(?:\/\d+)?$/.test(s) || Number((s.match(/\/(\d+)$/) ?? [0, 101])[1]) <= 40);
    const hover = stops.some((s) => s.includes('hover:'));
    let s = seg.replace(GRAD_STOP, ' ').replace(GRAD_DIR, ' ');
    if (clip) {
      s = s.replace(/(?<![\w-])(?:bg-clip-text|text-transparent)(?![\w-])/g, ' ') + ' text-[var(--ink)]';
    } else if (dark) {
      s += ' bg-[var(--accent-soft)]';
    } else {
      s += ' bg-[var(--cyan)]' + (hover ? ' hover:bg-[var(--cyan-dim)]' : '');
      s = s.replace(/(?<![\w/:-])text-(?:white|black|slate-9[05]0)(?![\w-])/g, 'text-[var(--accent-ink)]');
    }
    const lead = seg.match(/^\s*/)[0];
    const trail = seg.match(/\s*$/)[0];
    return lead + s.replace(/\s+/g, ' ').trim() + trail;
  });
  return [out, n];
}
