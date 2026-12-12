/**
 * Reads machine inputs and revisions ("uzunluğu 12 m yap", "hızı %20 artır")
 * from Turkish or English text. Tier: heuristic, verified by
 * src/tests/machine-projects.test.ts.
 */

import { foldText } from '../local/promptReader';
import type { Bi } from '../local/localPartBase';
import type { Dim, MachineDef, ParamDef } from './machineTypes';

/** Unit word -> dimension and factor to the base unit. Longer words first. */
const UNITS: [string, Dim, number][] = [
  ['(?:t|ton) ?/ ?m3', 'density', 1], ['kg ?/ ?m3', 'density', 0.001], ['(?:kg ?/ ?(?:lt|l)|g ?/ ?cm3)', 'density', 1],
  ['(?:t|ton) ?/ ?(?:h|hr|saat|sa)', 'flow', 1], ['(?:tph|ton per hour|ton bolu saat)', 'flow', 1], ['kg ?/ ?(?:h|saat|sa)', 'flow', 0.001],
  ['m ?/ ?(?:dk|min|dakika)', 'speed', 1 / 60], ['mm ?/ ?(?:s|sn|saniye)', 'speed', 0.001], ['cm ?/ ?(?:s|sn|saniye)', 'speed', 0.01], ['(?:m|metre) ?/ ?(?:s|sn|saniye)', 'speed', 1],
  ['km ?/ ?(?:h|hr|sa|saat)', 'speed', 1 / 3.6],
  ['kn ?/ ?(?:m2|metrekare)', 'areaLoad', 1], ['kg ?/ ?(?:m2|metrekare)', 'areaLoad', 0.00981],
  ['mpa ?[.*]? ?s', 'viscosity', 1], ['(?:cp|cps|centipoise|santipoise)', 'viscosity', 1], ['pa ?[.*]? ?s', 'viscosity', 1000],
  ['mpa', 'pressure', 10], ['bar', 'pressure', 1],
  ['kn', 'mass', 1000 / 9.81], ['(?:kg|kilogram|kilo)', 'mass', 1], ['(?:tonluk|tonnes?|tons?|t)', 'mass', 1000],
  ['(?:litrelik|litres?|liters?|litre|liter|lt|l)', 'volume', 1], ['(?:m3|metrekup|metre kup|ton su)', 'volume', 1000],
  ['(?:kilowatt|kw)', 'power', 1],
  ['(?:rpm|d ?/ ?dk|dev ?/ ?dk|devir ?/ ?dakika|devir)', 'rpm', 1],
  ['(?:derecelik|derece|degrees?|deg|°)', 'angle', 1],
  ['(?:mm|milimetre(?:lik)?|millimet(?:er|re)s?)', 'length', 1], ['(?:cm|santim(?:etre)?|centimet(?:er|re)s?)', 'length', 10],
  ['(?:metrelik|metre|meters?|metres?|m)', 'length', 1000],
];

interface Quantity { v: number; dim?: Dim; at: number; end: number; pct?: boolean; from?: boolean; target?: boolean }

/** Superscripts, decimal commas and thousands points to plain ASCII numbers. */
export function machineText(s: string): string {
  return foldText(s.replace(/³/g, '3').replace(/²/g, '2').replace(/[·]/g, '.'))
    .replace(/[’`´]/g, "'")
    .replace(/(?<![\d.])(\d{1,3})\.(\d{3})(?![\d.])(?=\s*(?:mm|kg|litre|liter|lt|l|rpm)\b)/g, (q, a, b) => (a === '0' ? q : a + b))
    .replace(/(\d),(\d)/g, '$1.$2');
}

function quantities(t: string): Quantity[] {
  const out: Quantity[] = [];
  const re = /(?<![a-z0-9.])(%\s*)?(\d+(?:\.\d+)?)(\s*%)?/g;
  for (let q = re.exec(t); q; q = re.exec(t)) {
    const at = q.index;
    let end = at + q[0].length;
    const pct = Boolean(q[1] || q[3]) || /^\s*(?:percent|yuzde)\b/.test(t.slice(end)) || /yuzde\s*$/.test(t.slice(0, at));
    let v = Number(q[2]);
    let dim: Dim | undefined;
    if (!pct) {
      for (const [src, d, k] of UNITS) {
        // Turkish case endings follow the unit: "metreye", "12 m'ye", "tondan"
        const u = t.slice(end).match(new RegExp(`^\\s*${src}(?='|(?:y?[ea]|[dt][ea]n|l[iu]k|si|[iu])?(?![a-z0-9/]))`));
        if (u) { dim = d; v *= k; end += u[0].length; break; }
      }
    }
    const tail = t.slice(end).match(/^\s*'?\s*(y?[ea]|[dt][ea]n)(?![a-z])/)?.[1];
    if (tail) end = t.indexOf(tail, end) + tail.length;
    const before = t.slice(0, at);
    out.push({
      v, dim, at, end, pct,
      from: Boolean(tail && /n$/.test(tail)) || /\bfrom\s*$/.test(before),
      target: Boolean(tail && !/n$/.test(tail)) || /\bto\s*$|=\s*$/.test(before),
    });
    re.lastIndex = Math.max(end, at + q[0].length);
  }
  return out;
}

const CLAUSE = /[,;\n]|\.(?!\d)|\s(?:ve|and|ayrica|also)\s/g;
const splitClauses = (t: string) => t.split(CLAUSE).filter((c) => c.trim());

type Word = { p: ParamDef; at: number; end: number };

function paramWords(t: string, params: ParamDef[]): Word[] {
  const hits: Word[] = [];
  for (const p of params) {
    if (p.choices) continue;
    for (const q of t.matchAll(new RegExp(`(?<![a-z])(?:${p.words})`, 'g'))) hits.push({ p, at: q.index!, end: q.index! + q[0].length });
  }
  // "bant genisligi" over "genislik"
  return hits.filter((h) => !hits.some((o) => o !== h && o.at <= h.at && o.end >= h.end && o.end - o.at > h.end - h.at)).sort((a, b) => a.at - b.at);
}

const toParam = (p: ParamDef, q: Quantity) => (q.dim ? q.v * (p.scale ?? 1) : q.v);

/** Pairs the quantities of one clause with parameters. */
function pair(t: string, def: MachineDef): { p: ParamDef; q: Quantity }[] {
  const words = paramWords(t, def.params);
  const inWord = (q: Quantity) => words.some((w) => q.at >= w.at && q.end <= w.end);
  const slope = def.params.find((p) => p.percentSlope);
  const all = quantities(t);
  if (slope && words.some((w) => w.p === slope) && !UP.test(t) && !DOWN.test(t)) {
    for (const q of all) if (q.pct) Object.assign(q, { pct: false, dim: 'angle', v: (Math.atan(q.v / 100) * 180) / Math.PI });
  }
  let qs = all.filter((q) => !q.pct && !q.from && !inWord(q));
  const out: { p: ParamDef; q: Quantity }[] = [];

  // 1. Words and numbers alternate; the first of a run tells which one leads
  const seq = [...words.map((w) => ({ w, q: null as Quantity | null, at: w.at })), ...qs.map((q) => ({ w: null as Word | null, q, at: q.at }))].sort((a, b) => a.at - b.at);
  const fits = (w: Word, q: Quantity) => (q.dim ? q.dim === w.p.dim : Math.min(Math.abs(q.at - w.end), Math.abs(w.at - q.end)) <= 12);
  const used = new Set<Quantity>();
  for (let i = 0; i + 1 < seq.length; ) {
    const [a, b] = [seq[i], seq[i + 1]];
    const w = a.w ?? b.w;
    const q = a.q ?? b.q;
    if (w && q && fits(w, q) && !out.some((o) => o.p === w.p)) {
      out.push({ p: w.p, q });
      used.add(q);
      i += 2;
    } else i += 1;
  }
  // 2. A quantity whose unit fits one main input only: "5 ton", "100 t/h"
  qs = qs.filter((q) => !used.has(q));
  for (const q of qs) {
    const p = def.params.find((k) => q.dim === k.dim && k.bare && !out.some((o) => o.p === k));
    if (p) out.push({ p, q });
  }
  return out;
}

/** "8 x 5 m": sizes in the order of the definition; a missing unit is the last one written. */
function takeChains(t: string, def: MachineDef, put: (key: string, v: number) => void): string {
  if (!def.chain.length) return t;
  return t.replace(/(\d+(?:\.\d+)?)\s*(mm|cm|metre|meter|mt|m)?\s*x\s*(\d+(?:\.\d+)?)\s*(mm|cm|metre|meter|mt|m)?(?:\s*x\s*(\d+(?:\.\d+)?)\s*(mm|cm|metre|meter|mt|m)?)?(?![a-z0-9/])/g, (_, a, ua, b, ub, c, uc) => {
    const unit = (u?: string) => (u && u !== 'mm' && u !== 'cm' ? 'm' : u);
    [ua, ub, uc] = [unit(ua), unit(ub), unit(uc)];
    const last = uc || ub || ua || 'mm';
    [[a, ua], [b, ub], [c, uc]].forEach(([v, u], i) => {
      const key = def.chain[i];
      if (v && key) put(key, Number(v) * ({ mm: 1, cm: 10, m: 1000 }[(u || last) as 'mm' | 'cm' | 'm']));
    });
    return ' ; ';
  });
}

/** Options named in a text, first match per parameter. */
function choicesIn(t: string, def: MachineDef): { p: ParamDef; value: number }[] {
  return def.params.flatMap((p) => {
    const hit = p.choices?.find((c) => new RegExp(`(?<![a-z])(?:${c.match})`).test(t));
    return hit ? [{ p, value: hit.value }] : [];
  });
}

/** Removes option phrases that carry numbers ("100x100 kutu profil") so they are not read as sizes. */
function maskChoiceNumbers(t: string, def: MachineDef): string {
  let out = t;
  for (const p of def.params) for (const c of p.choices ?? []) {
    out = out.replace(new RegExp(`(?<![a-z])(?:${c.match})`, 'g'), (m) => (/\d/.test(m) ? ' ; ' : m));
  }
  return out;
}

export function readMachineInputs(prompt: string, def: MachineDef): Record<string, number> {
  const given: Record<string, number> = {};
  const t = takeChains(maskChoiceNumbers(machineText(prompt), def), def, (key, v) => { given[key] ??= v; });
  for (const c of splitClauses(t)) for (const { p, q } of pair(c, def)) if (given[p.key] == null) given[p.key] = toParam(p, q);
  for (const { p, value } of choicesIn(machineText(prompt), def)) given[p.key] ??= value;
  return given;
}

const UP = /\b(?:artir|arttir|buyut|uzat|yukselt|cogalt|genislet|hizlandir|kalinlastir|derinlestir|ekle|fazla|daha (?:uzun|genis|yuksek|buyuk|hizli|derin|fazla)|increase|extend|raise|enlarge|widen|longer|wider|higher|taller|bigger|faster|more)/;
const DOWN = /\b(?:azalt|kucult|kisalt|dusur|alcalt|indir|daralt|yavaslat|eksilt|cikart|daha (?:kisa|dar|alcak|kucuk|yavas|az)|decrease|reduce|shorten|lower|narrow|smaller|shorter|slower|less)/;
const AUTO = /otomatik|kendin sec|sen sec|hesapla\b|automatic|\bauto\b/;

export interface InputChange { key: string; from: number; to?: number }

/**
 * Applies a revision text. `values` are the sizes of the current design, needed
 * for relative changes; `given` the inputs the user has fixed.
 */
export function reviseMachineInputs(
  text: string, def: MachineDef, given: Record<string, number>, values: Record<string, number>
): { given: Record<string, number>; changes: InputChange[]; unread: string[] } {
  const next = { ...given };
  const changes: InputChange[] = [];
  const unread: string[] = [];
  const now = (k: string) => next[k] ?? values[k];
  const set = (p: ParamDef, to?: number) => {
    changes.push({ key: p.key, from: now(p.key), to });
    if (to == null) delete next[p.key];
    else next[p.key] = Number(to.toFixed(4));
  };
  const t = takeChains(machineText(text), def, (key, v) => set(def.params.find((p) => p.key === key)!, v));
  const chained = changes.length > 0;
  for (const c of splitClauses(t)) {
    const words = paramWords(c, def.params);
    const first = words[0]?.p;
    const sign = UP.test(c) ? 1 : DOWN.test(c) ? -1 : 0;
    const pairs = pair(c, def);
    const options = choicesIn(c, def).filter(({ p }) => !changes.some((q) => q.key === p.key));
    for (const { p, value } of options) set(p, value);
    const pct = quantities(c).find((q) => q.pct);
    const times = /\b(?:iki|2) kat|double|twice/.test(c) ? 2 : /\b(?:uc|3) kat|triple/.test(c) ? 3 : /yari(?:ya|si)|half/.test(c) ? 0.5 : 0;
    if (first && times) set(first, now(first.key) * times);
    else if (first && pct && sign) set(first, now(first.key) * (1 + (sign * pct.v) / 100));
    else if (pairs.length) {
      for (const { p, q } of pairs) {
        const v = toParam(p, q);
        const absolute = !sign || q.target || /\b(?:yap|olsun|olarak|set)\b/.test(c);
        set(p, absolute ? v : now(p.key) + sign * v);
      }
    } else if (first && AUTO.test(c)) set(first);
    else if (first && sign) set(first, now(first.key) * (1 + sign * (/biraz|little|slightly/.test(c) ? 0.1 : 0.2)));
    // What is left around "tablayı 1200x800 yap" carries no value of its own
    else if (!options.length && !(chained && !/\d/.test(c))) unread.push(c.trim());
  }
  return { given: next, changes, unread };
}

/** Keeps inputs inside the range the calculation is valid for. */
export function clampInputs(def: MachineDef, given: Record<string, number>): { given: Record<string, number>; issues: Bi[] } {
  const out: Record<string, number> = {};
  const issues: Bi[] = [];
  for (const p of def.params) {
    const v = given[p.key];
    if (v == null || !Number.isFinite(v)) continue;
    out[p.key] = Math.min(p.max, Math.max(p.min, v));
    if (out[p.key] !== v) {
      issues.push({
        tr: `${p.tr} ${Number(v.toFixed(2))} ${p.unit} hesap sınırının dışında; ${out[p.key]} ${p.unit} alındı (${p.min}–${p.max}).`,
        en: `${p.en} ${Number(v.toFixed(2))} ${p.unit} is outside the range of this calculation; ${out[p.key]} ${p.unit} used (${p.min}–${p.max}).`,
      });
    }
  }
  return { given: out, issues };
}
