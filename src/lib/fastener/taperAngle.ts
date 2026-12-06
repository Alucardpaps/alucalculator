/**
 * Taper angle display — one formatter for every place the cone angle is shown, so the included
 * angle and the half angle can never be mistaken for each other.
 *   primary   = INCLUDED (total) cone angle, decimal degrees:  "Included taper angle 3.58°"
 *   secondary = HALF angle per side, DMS, always labelled:     "(half angle 1°47′24″ per side)"
 * Computed from the ratio (1:x on diameter): half = atan(1 / (2x)), included = 2·half.
 * Methodology tier: Normative (the 1:16 ratio of ASME B1.20.1 / ISO 7-1; the angle is arithmetic).
 */
import { t12 } from '@/locales/t12';

/** languages that write the decimal separator as a comma */
const COMMA_LANGS = new Set(['tr', 'de', 'fr', 'es', 'it', 'pt', 'ru']);

export interface TaperAngles {
  /** taper on diameter as 1:x */
  x: number;
  half: number;
  included: number;
  halfDms: string;
  includedDms: string;
}

export function dms(deg: number): string {
  const total = Math.round(Math.abs(deg) * 3600);
  return `${Math.floor(total / 3600)}°${String(Math.floor((total % 3600) / 60)).padStart(2, '0')}′${String(total % 60).padStart(2, '0')}″`;
}

/** `ratio` = Δdiameter / Δaxial (1/16 for pipe threads). */
export function taperAngles(ratio: number): TaperAngles {
  const half = (Math.atan(ratio / 2) * 180) / Math.PI;
  return { x: 1 / ratio, half, included: 2 * half, halfDms: dms(half), includedDms: dms(2 * half) };
}

export function decimal(v: number, lang: string, digits = 2): string {
  const s = v.toFixed(digits);
  return COMMA_LANGS.has(lang) ? s.replace('.', ',') : s;
}

export interface TaperAngleLabels {
  /** "Included taper angle 3.58°" */
  primary: string;
  /** "(half angle 1°47′24″ per side)" */
  secondary: string;
  /** "1:16 on Ø" */
  ratio: string;
  /** "1:16 · 3.58° (half 1°47′24″)" */
  chip: string;
  /** primary + secondary + ratio on one line */
  full: string;
}

export function taperAngleLabels(ratio: number, lang: string): TaperAngleLabels {
  const a = taperAngles(ratio);
  const inc = `${decimal(a.included, lang)}°`;
  const x = Number.isInteger(a.x) ? String(a.x) : a.x.toFixed(1);
  const ratioText = t12(lang, `1:${x} on Ø`, `1:${x} çapta`);
  const primary = `${t12(lang, 'Included taper angle', 'Toplam koniklik açısı')} ${inc}`;
  const secondary = t12(lang, `(half angle ${a.halfDms} per side)`, `(yarım açı ${a.halfDms} · eksene göre tek taraf)`);
  const chip = `1:${x} · ${inc} (${t12(lang, 'half', 'yarım')} ${a.halfDms})`;
  return { primary, secondary, ratio: ratioText, chip, full: `${primary} ${secondary} · ${ratioText}` };
}
