/**
 * AluCAD — drawing brief (intent → small structured programme).
 *
 * The LLM never emits geometry. It only fills this small, validated brief; the geometry is
 * generated deterministically (archPlan/layout.ts, parts/partGenerators.ts). When no AI is
 * connected, or the AI answer is unusable, `parseBriefFromText` (Turkish + English
 * keyword / regex parser) produces the same brief, so the drafter works offline.
 *
 * Methodology: Heuristic tier — documented keyword grammar, regression-tested in
 * src/tests/archPlanBrief.test.ts.
 */

import { UNIT_RULES } from './rules';

export type FieldSource = 'text' | 'ai' | 'default';

export type KitchenMode = 'open' | 'closed';

export interface BuildingProgram {
  floors: number;
  unitsPerFloor: number;
  /** Gross unit area to wall centre lines, balconies excluded (m²). */
  unitAreaM2: number;
  bedrooms: number;
  bathrooms: number;
  wcs: number;
  balconies: number;
  lifts: number;
  mainStairs: number;
  fireStairs: number;
  storeyHeightM: number;
  kitchen: KitchenMode;
  /** 'typical' = one typical floor + floor list; 'perFloor' = one sheet per floor. */
  sheets: 'typical' | 'perFloor';
}

export type PartType = 'flange' | 'bracket' | 'nema' | 'keyed_shaft' | 'ibeam' | 'plate' | 'desk' | 'other';

export interface PartProgram {
  type: PartType;
  /** Key dimensions in mm (names per part type, see parts/partGenerators.ts). */
  dims: Record<string, number>;
  /** Standard designation found in the text, e.g. "DN50 PN16", "IPE 200", "NEMA 23". */
  designation?: string;
}

export interface DrawingBrief {
  kind: 'building' | 'part';
  title: string;
  building?: BuildingProgram;
  part?: PartProgram;
  /** Where each building field came from (for the "assumed" list in the UI). */
  sources: Record<string, FieldSource>;
}

export const BUILDING_LIMITS: Record<keyof Omit<BuildingProgram, 'kitchen' | 'sheets'>, [number, number]> = {
  floors: [1, 40],
  unitsPerFloor: [1, 8],
  unitAreaM2: [35, 400],
  bedrooms: [0, 6],
  bathrooms: [1, 4],
  wcs: [0, 4],
  balconies: [0, 4],
  lifts: [0, 4],
  mainStairs: [1, 2],
  fireStairs: [0, 2],
  storeyHeightM: [2.6, 4.5],
};

export function defaultBuilding(): BuildingProgram {
  return {
    floors: 1,
    unitsPerFloor: 4,
    unitAreaM2: 100,
    bedrooms: UNIT_RULES.bedroomsForArea(100),
    bathrooms: 1,
    wcs: 1,
    balconies: 1,
    lifts: 1,
    mainStairs: 1,
    fireStairs: 1,
    storeyHeightM: 3.0,
    kitchen: 'closed',
    sheets: 'typical',
  };
}

// ─── text normalisation ─────────────────────────────────────────────────────

const NUMBER_WORDS: Record<string, number> = {
  bir: 1, iki: 2, 'üç': 3, uc: 3, 'dört': 4, dort: 4, 'beş': 5, bes: 5, 'altı': 6, alti: 6, yedi: 7, sekiz: 8, dokuz: 9, on: 10,
  one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10,
  single: 1, double: 2, twin: 2,
};

/** Lower-cases (Turkish-aware), folds number words to digits and decimal commas to dots. */
export function normalizeText(text: string): string {
  // all-caps ASCII tokens are codes / acronyms (IPE, ISO, DIN, NEMA, WC): plain lower-casing,
  // so Turkish casing does not turn their "I" into "ı"; everything else is Turkish-aware.
  let s = String(text || '')
    .replace(/\b[A-Z][A-Z0-9]+\b/g, (w) => w.toLowerCase())
    .toLocaleLowerCase('tr-TR')
    .replace(/i̇/g, 'i');
  s = s.replace(/(\d),(\d)/g, '$1.$2');
  s = s.replace(/[a-zçğıöşü]+/g, (w) => (w in NUMBER_WORDS && w !== 'on' ? String(NUMBER_WORDS[w]) : w));
  // "on" is Turkish ten but English "on": only fold it before a counted noun
  s = s.replace(/\bon\s+(?=(kat|daire|katlı))/g, '10 ');
  return s.replace(/\s+/g, ' ').trim();
}

const num = (s: string | undefined) => (s === undefined ? undefined : Number(s));

function firstNumber(s: string, patterns: RegExp[]): number | undefined {
  for (const p of patterns) {
    const m = s.match(p);
    if (m && m[1] !== undefined) {
      const v = Number(m[1]);
      if (Number.isFinite(v)) return v;
    }
  }
  return undefined;
}

// ─── intent ────────────────────────────────────────────────────────────────

const BUILDING_WORDS = /\b(kat(lı|li|ta|lık)?|daireler|apartman|bina|konut|rezidans|villa|kat planı|salon|yatak odas|balkon|banyo|tuvalet|asansör|asansor|merdiven|building|apartments?|flats?|floor ?plan|storey|story|stories|house|residential|bedrooms?|bathrooms?|balcon|lift|elevator|stair)/g;
const PART_WORDS = /\b(flanş|flans|flange|braket|bracket|köşebent|nema|step motor|stepper|kamalı|kama|keyed|keyway|shaft|mil\b|ipe|hea|heb|profil|kiriş|beam|plaka|plate|delik|hole|dişli|gear|cıvata|bolt|pcd|masa|desk|ø|m\d{1,2}\b|\d+\s*mm\b)/g;

/** 'building' when the text describes a building / flat layout, else 'part'. */
export function classifyIntent(text: string): 'building' | 'part' {
  const s = normalizeText(text);
  const b = (s.match(BUILDING_WORDS) || []).length + (/\bdaire/.test(s) && /(kat|m2|m²|oda|balkon|banyo)/.test(s) ? 2 : 0);
  const p = (s.match(PART_WORDS) || []).length;
  return b > p ? 'building' : 'part';
}

// ─── building parser ─────────────────────────────────────────────────────────

const FLOOR_PATTERNS = [
  /(\d+)\s*-?\s*(?:katlı|katli|katlık|kat\b)/,
  /(\d+)\s*-?\s*(?:storeys?|stories|story|floors?)\b(?!\s*plan)/,
  /(?:zemin\s*\+\s*)(\d+)/, // "zemin + 2" handled below as +1
];

const UNITS_PATTERNS = [
  /(?:her|each|per|every)\s+kat(?:ta|da)?\s+(\d+)\s*(?:daire|konut|flat|apartment|unit)/,
  /(?:each|every|per)\s+(?:floor|storey|story)\s*(?:has|with|:)?\s*(\d+)\s*(?:flats?|apartments?|units?)/,
  /(\d+)\s*(?:daire|flats?|apartments?|units?)\s*(?:per|on each|each|every|her)\s*(?:floor|storey|story|kat)/,
  /kat\s*başına\s*(\d+)/,
];

const AREA_PATTERNS = [
  /(?:daire|flat|apartment|unit|her daire|each)[^.]{0,40}?(\d+(?:\.\d+)?)\s*(?:m2|m²|metrekare|sqm|square met)/,
  /(\d+(?:\.\d+)?)\s*(?:m2|m²|metrekare|sqm|square met)/,
];

/**
 * Deterministic Turkish / English brief parser. Returns only the fields the text states
 * explicitly (`found`); `buildingFromText` merges them with defaults.
 */
export function parseBuildingFields(text: string): Partial<BuildingProgram> {
  const s = normalizeText(text);
  const out: Partial<BuildingProgram> = {};

  let floors = firstNumber(s, FLOOR_PATTERNS.slice(0, 2));
  const zemin = s.match(/zemin\s*\+\s*(\d+)/);
  if (zemin) floors = Number(zemin[1]) + 1;
  if (floors !== undefined) out.floors = floors;

  const units = firstNumber(s, UNITS_PATTERNS);
  if (units !== undefined) out.unitsPerFloor = units;

  const area = firstNumber(s, AREA_PATTERNS);
  if (area !== undefined) out.unitAreaM2 = area;

  const plusOne = s.match(/\b(\d)\s*\+\s*1\b/);
  const bedrooms = plusOne ? Number(plusOne[1]) : firstNumber(s, [/(\d+)\s*(?:yatak odas|bedrooms?|beds?\b)/]);
  if (bedrooms !== undefined) out.bedrooms = bedrooms;

  const baths = firstNumber(s, [/(\d+)\s*(?:banyo|bathrooms?|baths?\b)/]);
  if (baths !== undefined) out.bathrooms = baths;

  const wcs = firstNumber(s, [/(\d+)\s*(?:tuvalet|wc|toilets?|lavabo)/]);
  if (wcs !== undefined) out.wcs = wcs;

  const balconies = firstNumber(s, [/(\d+)\s*(?:balkon|balcon(?:y|ies))/]);
  if (balconies !== undefined) out.balconies = balconies;
  else if (/(balkon|balcon)/.test(s) && !/(balkon|balcony)\s*(yok|olmasın|olmasin)|no balcon/.test(s)) out.balconies = 1;

  const lifts = firstNumber(s, [/(\d+)\s*(?:asansör|asansor|lifts?|elevators?)/]);
  if (lifts !== undefined) out.lifts = lifts;
  else if (/(asansör|asansor)\s*(yok|olmasın|olmasin)|no (lift|elevator)|without (a )?(lift|elevator)/.test(s)) out.lifts = 0;
  else if (/(asansör|asansor|\blift|elevator)/.test(s)) out.lifts = 1;

  const fire = firstNumber(s, [/(\d+)\s*(?:yangın|yangin)\s*(?:merdiven|kaçış|kacis)/, /(\d+)\s*(?:fire|escape)\s*(?:escape\s*)?stair/]);
  if (fire !== undefined) out.fireStairs = fire;
  else if (/(yangın|yangin)\s*merdiven|fire (escape )?stair|escape stair/.test(s)) out.fireStairs = 1;

  // main stairs: an explicit count that is not a fire stair
  const mainStair = s.match(/(\d+)\s*(?:ana\s*)?(?:merdiven|main stair)/);
  if (mainStair && !/(yangın|yangin)\s*$/.test(s.slice(0, mainStair.index).trimEnd())) {
    out.mainStairs = Number(mainStair[1]);
  }

  const storey = firstNumber(s, [
    /kat\s*yüksekliği\s*(\d+(?:\.\d+)?)/,
    /(?:storey|story|floor)[- ]height\s*(?:of\s*)?(\d+(?:\.\d+)?)/,
    /(\d+(?:\.\d+)?)\s*m\s*(?:kat yüksekliği|storey height|floor height)/,
  ]);
  if (storey !== undefined) out.storeyHeightM = storey > 20 ? storey / 100 : storey;

  if (/açık mutfak|acik mutfak|open(-plan)? kitchen|amerikan mutfak/.test(s)) out.kitchen = 'open';
  else if (/kapalı mutfak|kapali mutfak|closed kitchen|separate kitchen/.test(s)) out.kitchen = 'closed';

  if (/her kat (ayrı|ayri)|kat kat|per[- ]floor (sheet|plan)|each floor separately|ayrı ayrı kat/.test(s)) out.sheets = 'perFloor';
  return out;
}

const clamp = (v: number, [lo, hi]: [number, number]) => Math.min(hi, Math.max(lo, v));

/**
 * Validates and clamps a building programme. Returns the clean programme plus a list of
 * issues (fields that were out of range or not numbers).
 */
export function validateBuilding(raw: Partial<Record<keyof BuildingProgram, unknown>>): { program: Partial<BuildingProgram>; issues: string[] } {
  const program: Partial<BuildingProgram> = {};
  const issues: string[] = [];
  for (const [key, range] of Object.entries(BUILDING_LIMITS) as [keyof typeof BUILDING_LIMITS, [number, number]][]) {
    const v = raw[key];
    if (v === undefined || v === null || v === '') continue;
    const n = typeof v === 'number' ? v : Number(String(v).replace(',', '.'));
    if (!Number.isFinite(n)) {
      issues.push(`${key}: must be a number, got ${JSON.stringify(v)}`);
      continue;
    }
    const isInt = key !== 'unitAreaM2' && key !== 'storeyHeightM';
    const c = clamp(isInt ? Math.round(n) : n, range);
    if (c !== (isInt ? Math.round(n) : n)) issues.push(`${key}: ${n} is outside ${range[0]}…${range[1]}, clamped to ${c}`);
    (program as Record<string, number>)[key] = c;
  }
  if (raw.kitchen === 'open' || raw.kitchen === 'closed') program.kitchen = raw.kitchen;
  else if (raw.kitchen !== undefined && raw.kitchen !== null) issues.push(`kitchen: must be "open" or "closed", got ${JSON.stringify(raw.kitchen)}`);
  if (raw.sheets === 'typical' || raw.sheets === 'perFloor') program.sheets = raw.sheets;
  return { program, issues };
}

/** Merges defaults ← AI fields ← explicit text fields, and records each field's source. */
export function mergeBuilding(
  textFields: Partial<BuildingProgram>,
  aiFields: Partial<BuildingProgram> = {},
): { program: BuildingProgram; sources: Record<string, FieldSource> } {
  const base = defaultBuilding();
  const sources: Record<string, FieldSource> = {};
  const keys = Object.keys(base) as (keyof BuildingProgram)[];
  const program = { ...base } as BuildingProgram;
  for (const k of keys) {
    if (textFields[k] !== undefined) {
      (program as any)[k] = textFields[k];
      sources[k] = 'text';
    } else if (aiFields[k] !== undefined) {
      (program as any)[k] = aiFields[k];
      sources[k] = 'ai';
    } else {
      sources[k] = 'default';
    }
  }
  // bedrooms follow the unit area unless stated
  if (sources.bedrooms === 'default') program.bedrooms = UNIT_RULES.bedroomsForArea(program.unitAreaM2);
  // with only one unit per floor, a single fire stair is the default
  if (sources.fireStairs === 'default' && program.floors <= 2) program.fireStairs = 0;
  // lifts default to 0 for low-rise when not asked (TR practice: lift from 4 storeys)
  if (sources.lifts === 'default' && program.floors < 4) program.lifts = 0;
  const { program: clean } = validateBuilding(program as unknown as Record<keyof BuildingProgram, unknown>);
  return { program: { ...program, ...clean } as BuildingProgram, sources };
}

// ─── part parser ─────────────────────────────────────────────────────────────

export function parsePartFields(text: string): PartProgram {
  const s = normalizeText(text);
  const dims: Record<string, number> = {};
  const grab = (key: string, patterns: RegExp[]) => {
    const v = firstNumber(s, patterns);
    if (v !== undefined) dims[key] = v;
  };
  const pair = s.match(/(\d+(?:\.\d+)?)\s*[x×*]\s*(\d+(?:\.\d+)?)(?:\s*[x×*]\s*(\d+(?:\.\d+)?))?/);

  let type: PartType = 'other';
  let designation: string | undefined;
  if (/flanş|flans|flange/.test(s)) {
    type = 'flange';
    const dn = s.match(/dn\s*(\d+)/);
    const pn = s.match(/pn\s*(\d+)/);
    if (dn) dims.dn = Number(dn[1]);
    if (pn) dims.pn = Number(pn[1]);
    if (dn) designation = `DN${dn[1]}${pn ? ` PN${pn[1]}` : ''}`;
    grab('od', [/(?:dış çap|dis cap|outer diameter|od)\s*[:=]?\s*ø?\s*(\d+(?:\.\d+)?)/]);
    grab('bore', [/(?:iç çap|ic cap|bore|inner diameter|id)\s*[:=]?\s*ø?\s*(\d+(?:\.\d+)?)/]);
    grab('pcd', [/pcd\s*[:=]?\s*ø?\s*(\d+(?:\.\d+)?)/, /(?:bolt circle|delik dairesi)\s*ø?\s*(\d+(?:\.\d+)?)/]);
    grab('holes', [/(\d+)\s*(?:adet|x)\s*ø?\s*\d/, /(\d+)\s*(?:holes|delik)/]);
    grab('holeD', [/\d+\s*(?:adet|x)\s*ø\s*(\d+(?:\.\d+)?)/, /ø\s*(\d+(?:\.\d+)?)\s*(?:cıvata|civata|bolt|hole|delik)/]);
  } else if (/nema/.test(s)) {
    type = 'nema';
    const size = s.match(/nema\s*(\d{2})/);
    if (size) {
      dims.size = Number(size[1]);
      designation = `NEMA ${size[1]}`;
    }
    if (pair) {
      dims.width = Number(pair[1]);
      dims.height = Number(pair[2]);
    }
    grab('boss', [/(?:merkez delik|center hole|pilot|boss)\s*ø?\s*(\d+(?:\.\d+)?)/]);
  } else if (/kamal|kama|keyed|keyway|shaft|\bmil\b/.test(s)) {
    type = 'keyed_shaft';
    grab('d', [/(?:mil çapı|mil capi|shaft diameter|çap|diameter)\s*[:=]?\s*ø?\s*(\d+(?:\.\d+)?)/, /ø\s*(\d+(?:\.\d+)?)/]);
    grab('b', [/(?:kama kanalı genişliği|kanal genişliği|keyway width|genişliği|width)\s*[:=]?\s*(\d+(?:\.\d+)?)/]);
    grab('t1', [/(?:derinliği|depth)\s*[:=]?\s*(\d+(?:\.\d+)?)/]);
    designation = 'DIN 6885-1';
  } else if (/\b(ipe|hea|heb)\s*(\d{2,3})/.test(s) || /kiriş|beam|i-profil/.test(s)) {
    type = 'ibeam';
    const m = s.match(/\b(ipe|hea|heb)\s*(\d{2,3})/);
    if (m) {
      designation = `${m[1].toUpperCase()} ${m[2]}`;
      dims.size = Number(m[2]);
    }
    grab('h', [/(?:yükseklik|height)\s*[:=]?\s*(\d+(?:\.\d+)?)/]);
    grab('b', [/(?:flanş genişliği|flange width)\s*[:=]?\s*(\d+(?:\.\d+)?)/]);
    grab('tw', [/(?:gövde|web)\s*[:=]?\s*(\d+(?:\.\d+)?)/]);
    grab('tf', [/(?:flanş|flange)\s*[:=]?\s*(\d+(?:\.\d+)?)\s*mm?,?\s*(?:köşe|corner|$)/]);
    grab('r', [/(?:radyüs|radius|r)\s*[:=]?\s*(\d+(?:\.\d+)?)/]);
  } else if (/braket|bracket|köşebent|kosebent|l-profil/.test(s)) {
    type = 'bracket';
    if (pair) {
      dims.legA = Number(pair[1]);
      dims.legB = Number(pair[2]);
      if (pair[3]) dims.t = Number(pair[3]);
    }
    grab('t', [/(\d+(?:\.\d+)?)\s*mm\s*(?:et|thick)/, /(?:et kalınlığı|thickness)\s*[:=]?\s*(\d+(?:\.\d+)?)/]);
    grab('holeD', [/ø\s*(\d+(?:\.\d+)?)/]);
  } else if (/masa|desk|ofis|office/.test(s)) {
    type = 'desk';
    if (pair) {
      dims.width = Number(pair[1]);
      dims.depth = Number(pair[2]);
    }
    grab('persons', [/(\d+)\s*(?:kişilik|kisilik|person|seat)/]);
  } else if (/plaka|plate|levha/.test(s) || pair) {
    type = 'plate';
    if (pair) {
      dims.width = Number(pair[1]);
      dims.height = Number(pair[2]);
      if (pair[3]) dims.t = Number(pair[3]);
    }
    const m = s.match(/\bm(\d{1,2})\b/);
    if (m) dims.bolt = Number(m[1]);
    grab('holes', [/(\d+)\s*(?:adet|x)?\s*(?:delik|holes?)/]);
  }
  return { type, dims, ...(designation ? { designation } : {}) };
}

// ─── full brief from text ────────────────────────────────────────────────────

export function titleForBuilding(p: BuildingProgram, lang: 'tr' | 'en' = 'tr'): string {
  return lang === 'tr'
    ? `${p.floors} Katlı Konut — Kat Başına ${p.unitsPerFloor} Daire × ${p.unitAreaM2} m²`
    : `${p.floors}-Storey Residential — ${p.unitsPerFloor} Flats/Floor × ${p.unitAreaM2} m²`;
}

/** Fully deterministic brief (no AI). */
export function parseBriefFromText(text: string): DrawingBrief {
  if (classifyIntent(text) === 'building') {
    const { program, sources } = mergeBuilding(parseBuildingFields(text));
    return { kind: 'building', title: titleForBuilding(program), building: program, sources };
  }
  const part = parsePartFields(text);
  return { kind: 'part', title: part.designation || part.type, part, sources: {} };
}

/** One-line summary, e.g. "3 kat × 4 daire × 120 m² · 3+1 · 2 banyo · 2 WC · 2 balkon · 1 asansör · 2 yangın merd." */
export function summarizeBrief(b: DrawingBrief, lang: 'tr' | 'en' = 'tr'): string {
  if (b.kind === 'building' && b.building) {
    const p = b.building;
    return lang === 'tr'
      ? `${p.floors} kat × ${p.unitsPerFloor} daire × ${p.unitAreaM2} m² · ${p.bedrooms}+1 · ${p.bathrooms} banyo · ${p.wcs} WC · ${p.balconies} balkon · ${p.lifts} asansör · ${p.fireStairs} yangın merdiveni`
      : `${p.floors} storeys × ${p.unitsPerFloor} flats × ${p.unitAreaM2} m² · ${p.bedrooms} bed · ${p.bathrooms} bath · ${p.wcs} WC · ${p.balconies} balcony · ${p.lifts} lift · ${p.fireStairs} fire stair`;
  }
  const part = b.part!;
  const dims = Object.entries(part.dims).map(([k, v]) => `${k}=${v}`).join(' ');
  return `${part.designation || part.type}${dims ? ` · ${dims}` : ''}`;
}

// ─── LLM brief contract ──────────────────────────────────────────────────────

/** Small system prompt: small local models (gemma3:4b) answer it reliably in < 300 tokens. */
export const BRIEF_SYSTEM_PROMPT = `You extract a drawing brief for a CAD program. Do NOT draw and do NOT output coordinates.
Return ONLY one JSON object:
{"kind":"building"|"part",
 "title":"short title",
 "building":{"floors":int,"unitsPerFloor":int,"unitAreaM2":number,"bedrooms":int|null,"bathrooms":int|null,"wcs":int|null,"balconies":int|null,"lifts":int|null,"mainStairs":int|null,"fireStairs":int|null,"storeyHeightM":number|null,"kitchen":"open"|"closed"|null},
 "part":{"type":"flange"|"bracket"|"nema"|"keyed_shaft"|"ibeam"|"plate"|"desk"|"other","designation":string|null,"dims":{"name":number}}}
Use null for anything the user did not say. Omit "building" for parts and "part" for buildings.
Example: "3 katlı, her katta 4 daire, 120m2, 2 banyo" -> {"kind":"building","title":"3 katlı konut","building":{"floors":3,"unitsPerFloor":4,"unitAreaM2":120,"bedrooms":null,"bathrooms":2,"wcs":null,"balconies":null,"lifts":null,"mainStairs":null,"fireStairs":null,"storeyHeightM":null,"kitchen":null}}
Example: "DN80 PN16 flange" -> {"kind":"part","title":"DN80 PN16 flange","part":{"type":"flange","designation":"DN80 PN16","dims":{}}}`;

/** Checks the AI brief JSON; returns issues for the repair round (empty = usable). */
export function validateAiBrief(raw: unknown): string[] {
  const v = raw as any;
  const issues: string[] = [];
  if (!v || typeof v !== 'object') return ['answer must be one JSON object'];
  if (v.kind !== 'building' && v.kind !== 'part') issues.push('kind: must be "building" or "part"');
  if (v.kind === 'building') {
    if (!v.building || typeof v.building !== 'object') issues.push('building: object required when kind is "building"');
    else issues.push(...validateBuilding(v.building).issues.filter((i) => !i.includes('clamped')));
  }
  if (v.kind === 'part') {
    if (!v.part || typeof v.part !== 'object') issues.push('part: object required when kind is "part"');
    else if (v.part.dims && typeof v.part.dims !== 'object') issues.push('part.dims: must be an object of numbers');
  }
  return issues;
}

/** Builds the final brief from text + a validated AI answer (text facts always win). */
export function briefFromAi(text: string, ai: any): DrawingBrief {
  const textKind = classifyIntent(text);
  const kind: 'building' | 'part' = ai?.kind === 'building' || ai?.kind === 'part' ? ai.kind : textKind;
  if (kind === 'building') {
    const aiFields = ai?.building ? validateBuilding(ai.building).program : {};
    const { program, sources } = mergeBuilding(parseBuildingFields(text), aiFields);
    return { kind, title: String(ai?.title || '').trim() || titleForBuilding(program), building: program, sources };
  }
  const local = parsePartFields(text);
  const aiDims: Record<string, number> = {};
  for (const [k, v] of Object.entries(ai?.part?.dims ?? {})) {
    const n = Number(v);
    if (Number.isFinite(n) && n > 0) aiDims[k] = n;
  }
  const aiType = ai?.part?.type as PartType | undefined;
  const type: PartType = local.type !== 'other' ? local.type : aiType && aiType in PART_TYPE_SET ? aiType : 'other';
  return {
    kind,
    title: String(ai?.title || '').trim() || local.designation || type,
    part: { type, dims: { ...aiDims, ...local.dims }, designation: local.designation || ai?.part?.designation || undefined },
    sources: {},
  };
}

const PART_TYPE_SET: Record<PartType, true> = { flange: true, bracket: true, nema: true, keyed_shaft: true, ibeam: true, plate: true, desk: true, other: true };

export { num as _num };
