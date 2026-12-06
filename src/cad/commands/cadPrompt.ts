import { useI18nStore } from '../../store/i18nStore';
import { t12f } from '../../locales/t12';

/**
 * Translates a 2D CAD command-line prompt into the active UI language.
 * `key` is the English t12 key; `{name}` placeholders are filled from `vars`.
 * Text without a table entry (already translated, or user data) passes through unchanged.
 */
export function cadPrompt(key: string, vars: Record<string, string | number> = {}): string {
  let lang = 'en';
  try {
    lang = useI18nStore.getState().language || 'en';
  } catch {
    /* store unavailable */
  }
  return t12f(lang, key, undefined, vars);
}
