/**
 * AluCAD — text level of detail on the canvas (pure).
 *
 * Text keeps its drawing height. Below `GREEK_PX` on screen it is "greeked" (drawn as a
 * faint bar of its approximate width, as AutoCAD's TEXTFILL / greeking does), so zoomed-out
 * plans do not turn into piles of oversized labels. From `GREEK_PX` up it is drawn at least
 * `MIN_PX` tall so small but meaningful annotations stay readable; the inflation is then
 * at most MIN_PX / GREEK_PX (2×). Heuristic tier (display rule, no engineering value).
 */

export const GREEK_PX = 5;
export const MIN_PX = 10;
/** average advance of a monospace glyph as a fraction of the font size */
export const MONO_ADVANCE = 0.6;

export type TextLod = { mode: 'greek'; px: number; widthPx: number } | { mode: 'text'; px: number };

export function textLod(worldHeight: number | undefined, zoom: number, content: string, fallbackHeight = 14): TextLod {
  const px = (worldHeight || fallbackHeight) * zoom;
  if (px < GREEK_PX) return { mode: 'greek', px, widthPx: px * MONO_ADVANCE * Math.max(1, content.length) };
  return { mode: 'text', px: Math.max(MIN_PX, px) };
}
