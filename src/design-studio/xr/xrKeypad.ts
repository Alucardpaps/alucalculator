/**
 * Pure helpers for the VR calculator form: the numeric keypad buffer, its parsing / clamping, and
 * grouping of schema inputs. No React, no Three.js — unit tested in src/tests/xrCalcVisuals.test.ts.
 */

export const KEYPAD_MAX_CHARS = 14;
export type KeypadKey = '0' | '1' | '2' | '3' | '4' | '5' | '6' | '7' | '8' | '9' | '.' | '±' | '⌫' | 'C';

/** One key press on the text buffer. Keeps the buffer a valid partial number (≤ one '.', sign only in front). */
export function keypadPress(buffer: string, key: KeypadKey): string {
  switch (key) {
    case '⌫':
      return buffer.slice(0, -1);
    case 'C':
      return '';
    case '±':
      return buffer.startsWith('-') ? buffer.slice(1) : buffer === '' ? '-' : `-${buffer}`;
    case '.':
      if (buffer.includes('.') || buffer.length >= KEYPAD_MAX_CHARS) return buffer;
      return buffer === '' || buffer === '-' ? `${buffer}0.` : `${buffer}.`;
    default: {
      if (buffer.length >= KEYPAD_MAX_CHARS) return buffer;
      // no leading zeros: "0" followed by a digit replaces the zero
      if (buffer === '0') return key;
      if (buffer === '-0') return `-${key}`;
      return buffer + key;
    }
  }
}

export interface RangeLike {
  min?: number;
  max?: number;
}

/** Buffer → validated number clamped to [min, max]; null when it is not a finite number (keypad stays open). */
export function parseKeypadValue(buffer: string, range: RangeLike = {}): number | null {
  const s = buffer.trim().replace(/\.$/, '');
  if (s === '' || s === '-' || s === '.') return null;
  const n = Number(s);
  if (!Number.isFinite(n)) return null;
  let r = n;
  if (range.min !== undefined) r = Math.max(range.min, r);
  if (range.max !== undefined) r = Math.min(range.max, r);
  return Number(r.toPrecision(12));
}

export interface Grouped<T> {
  group: string;
  items: T[];
}

/** Groups inputs by their schema `group` (first-appearance order); inputs without a group share one fallback group (''). */
export function groupInputs<T extends { group?: string }>(fields: T[]): Grouped<T>[] {
  const out: Grouped<T>[] = [];
  for (const f of fields) {
    const g = f.group?.trim() ?? '';
    let slot = out.find((s) => s.group === g);
    if (!slot) {
      slot = { group: g, items: [] };
      out.push(slot);
    }
    slot.items.push(f);
  }
  return out;
}

/** A group key such as "load_case" → "Load case" (display fallback; the label goes through t12 first). */
export function groupTitle(group: string): string {
  if (!group) return '';
  const s = group.replace(/[_-]+/g, ' ').trim();
  return s.charAt(0).toUpperCase() + s.slice(1);
}

/** Splits the visible inputs into pages by rows, never starting a page with a bare group header only. */
export interface InputRow<T> {
  kind: 'header' | 'field';
  group: string;
  field?: T;
}

export function flattenRows<T extends { group?: string }>(fields: T[]): InputRow<T>[] {
  const groups = groupInputs(fields);
  const rows: InputRow<T>[] = [];
  for (const g of groups) {
    if (groups.length > 1 && g.group) rows.push({ kind: 'header', group: g.group });
    for (const f of g.items) rows.push({ kind: 'field', group: g.group, field: f });
  }
  return rows;
}

/** Pages of rows. Budget is in panel grid rows: a group header costs 1, a field 2 (label row + control row). */
export function paginateRows<T>(rows: InputRow<T>[], perPage: number): InputRow<T>[][] {
  const pages: InputRow<T>[][] = [];
  let cur: InputRow<T>[] = [];
  let used = 0;
  for (let i = 0; i < rows.length; i++) {
    const r = rows[i];
    const need = r.kind === 'header' ? 1 : 2;
    // a header never ends a page: it moves along with its first field
    const lead = r.kind === 'header' ? need + 2 : need;
    if (used + lead > perPage && cur.length) {
      pages.push(cur);
      cur = [];
      used = 0;
    }
    cur.push(r);
    used += need;
  }
  if (cur.length) pages.push(cur);
  return pages.length ? pages : [[]];
}
