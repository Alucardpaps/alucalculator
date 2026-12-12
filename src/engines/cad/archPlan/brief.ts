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
import { siteFromDims, SITE_LIMITS, SITE_TYPED_DEFAULT, type SiteInput, type SiteTyped } from './site';
import type { EstateInput } from './estate';

export type FieldSource = 'text' | 'ai' | 'default' | 'photo';

/** Roof form (flat = terrace with parapet; the pitched forms are tiled, see sheets.ts ROOF_PITCH). */
export type RoofType = 'flat' | 'gable' | 'hip' | 'shed';
/** Facade of the footprint: y0 = south, y1 = north, x0 = west, x1 = east. */
export type FacadeSide = 'y0' | 'y1' | 'x0' | 'x1';

/** Envelope hints (roof, street facade) — set by the photo path, optional everywhere else. */
export interface Envelope {
  roof: RoofType;
  /** facade the photo shows (titled FRONT on the elevation) */
  front?: FacadeSide;
  facadeWidthM?: number;
  bays?: number;
  fromPhoto?: boolean;
  /** what the generator achieved for the front facade */
  fit?: { lengthM: number; windows: number; widthOffM: number };
}

export type KitchenMode = 'open' | 'closed';

/** Plan shape of a bar building (school / hospital / mall): wings around a courtyard. */
export type PlanShape = 'auto' | 'bar' | 'L' | 'U' | 'O' | 'T';
export const PLAN_SHAPES: PlanShape[] = ['auto', 'bar', 'L', 'U', 'O', 'T'];
/** Extra single-storey blocks on the site. */
export type AnnexKind = 'gym' | 'cafeteria' | 'auditorium';
export const ANNEX_KINDS: AnnexKind[] = ['gym', 'cafeteria', 'auditorium'];

/** Massing of the building: plan shape, courtyard garden, extra blocks (behind the courtyard). */
export interface Massing {
  shape: PlanShape;
  /** landscaped courtyard between the wings (U / O / L) */
  courtyard: boolean;
  annexes: AnnexKind[];
  /** longest wing (m); 0 = from the escape travel limits */
  maxWingM: number;
  /** the number of floors was given (text / AI / user): the fit may not change it */
  floorsFixed?: boolean;
}

export const defaultMassing = (): Massing => ({ shape: 'auto', courtyard: false, annexes: [], maxWingM: 0 });

/** Building use. Residential = point block of flats; the others use a double-loaded bar. */
export type Typology = 'residential' | 'school' | 'hospital' | 'mall' | 'mixed';
export const TYPOLOGIES: Typology[] = ['residential', 'school', 'hospital', 'mall', 'mixed'];

export interface SchoolProgram {
  /** classrooms in the whole building */
  classrooms: number;
  /** science / IT labs in the whole building */
  labs: number;
  /** clear corridor width (m), MEB ≥ 3.00 m double-loaded */
  corridorWidthM: number;
  /** requested net classroom area (m²); 0 = MEB 7.20 × 7.20 module */
  classroomAreaM2: number;
}

export interface HospitalProgram {
  /** outpatient examination rooms (poliklinik) */
  clinics: number;
  operatingTheatres: number;
  /** bed / stretcher lifts (ISO 8100-30, 1600 kg) */
  bedLifts: number;
}

export interface MallProgram {
  /** shop modules in the whole building */
  shops: number;
  atrium: boolean;
  escalators: number;
}

export interface MixedProgram {
  /** commercial floors at the bottom (shops); flats above */
  commercialFloors: number;
}

export interface BuildingProgram {
  typology: Typology;
  floors: number;
  /** basement levels (plant, storage, shelter) */
  basements: number;
  /** automatic sprinklers (changes the BYKHY Ek-5/B travel limits) */
  sprinklers: boolean;
  school: SchoolProgram;
  hospital: HospitalProgram;
  mall: MallProgram;
  mixed: MixedProgram;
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
  /** roof form + street facade (undefined = flat terrace roof) */
  envelope?: Envelope;
  /** plan shape, courtyard and extra blocks (bar typologies) */
  massing?: Massing;
  /** site contours a / b / c (drawn or typed) — site.ts */
  site?: SiteInput;
  /** estate: several blocks of this programme on one parcel with zones — estate.ts */
  estate?: EstateInput;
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
  /** extra lines for the assumptions list (e.g. how a photo was read) */
  notes?: string[];
}

type NumericBuildingKey = Exclude<keyof BuildingProgram, 'envelope' | 'massing' | 'site' | 'estate' | 'kitchen' | 'sheets' | 'typology' | 'sprinklers' | 'school' | 'hospital' | 'mall' | 'mixed'>;

export const BUILDING_LIMITS: Record<NumericBuildingKey, [number, number]> = {
  floors: [1, 40],
  basements: [0, 3],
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

/** Limits of the typology sub-programmes (dotted keys, e.g. "school.classrooms"). */
export const TYPOLOGY_LIMITS: Record<string, [number, number]> = {
  'school.classrooms': [2, 80],
  'school.labs': [0, 16],
  'school.corridorWidthM': [2.5, 5],
  'school.classroomAreaM2': [0, 150],
  'hospital.clinics': [2, 80],
  'hospital.operatingTheatres': [0, 16],
  'hospital.bedLifts': [1, 6],
  'mall.shops': [4, 160],
  'mall.escalators': [0, 8],
  'mixed.commercialFloors': [1, 3],
};

/** Storey height default per typology (m). */
export const STOREY_DEFAULT: Record<Typology, number> = { residential: 3.0, mixed: 3.0, school: 3.6, hospital: 4.2, mall: 5.0 };

export function defaultBuilding(): BuildingProgram {
  return {
    typology: 'residential',
    basements: 0,
    sprinklers: false,
    school: { classrooms: 12, labs: 2, corridorWidthM: 3.0, classroomAreaM2: 0 },
    hospital: { clinics: 12, operatingTheatres: 4, bedLifts: 2 },
    mall: { shops: 24, atrium: true, escalators: 2 },
    mixed: { commercialFloors: 1 },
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
    massing: defaultMassing(),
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

const BUILDING_WORDS = /\b(okul|school|derslik|classroom|hastane|hospital|poliklinik|ameliyathane|avm|alışveriş|alisveris|mall|mağaza|magaza|dükkan|dukkan|shops?|karma|mixed|kat(lı|li|ta|lık)?|daireler|apartman|bina|konut|rezidans|villa|kat planı|salon|yatak odas|balkon|banyo|tuvalet|asansör|asansor|merdiven|building|apartments?|flats?|floor ?plan|storey|story|stories|house|residential|bedrooms?|bathrooms?|balcon|lift|elevator|stair)/g;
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

  const typology = detectTypology(s);
  if (typology) out.typology = typology;
  const basements = firstNumber(s, [/(\d+)\s*(?:bodrum|basements?|underground)/]);
  if (basements !== undefined) out.basements = basements;
  else if (/bodrum|basement|sığınak|siginak/.test(s)) out.basements = 1;
  if (/yağmurlama|yagmurlama|sprinkler/.test(s) && !/(yağmurlama|sprinkler)\s*(yok|olmasın)|no sprinkler|without sprinkler/.test(s)) out.sprinklers = true;
  const massing = parseMassing(text);
  if (Object.keys(massing).length) out.massing = massing as Massing;
  const estate = parseEstate(s);
  if (estate) out.estate = estate;
  const site = parseTypedSite(s);
  if (site) out.site = siteFromDims(site);
  return out;
}

/**
 * Parcel typed in the brief: "arsa 12x12", "parsel 20 × 30 m", "plot 15 by 25",
 * setbacks "çekme 5/3/3" or "ön 5 yan 3 arka 3" (metres; defaults from SITE_TYPED_DEFAULT).
 * Values are clamped to SITE_LIMITS like the site panel does.
 */
export function parseTypedSite(s: string): SiteTyped | null {
  const m = s.match(/(?:arsa|parsel|plot|\blot\b|parcel)[^\d]{0,20}(\d+(?:\.\d+)?)\s*(?:m\s*)?(?:x|×|\*|by|'?e|'?a)\s*(\d+(?:\.\d+)?)/);
  if (!m) return null;
  const t: SiteTyped = { ...SITE_TYPED_DEFAULT, widthM: Number(m[1]), depthM: Number(m[2]) };
  const trio = s.match(/(?:çekme|cekme|setbacks?)[^\d]{0,12}(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)/);
  if (trio) { t.frontM = Number(trio[1]); t.sideM = Number(trio[2]); t.rearM = Number(trio[3]); }
  const one = (re: RegExp) => { const x = s.match(re); return x ? Number(x[1]) : undefined; };
  t.frontM = one(/(?:ön|front)\s*(?:bahçe|bahce|çekme|cekme|setback|yard)?\s*(\d+(?:\.\d+)?)\s*m?\b/) ?? t.frontM;
  t.sideM = one(/(?:yan|side)\s*(?:bahçe|bahce|çekme|cekme|setback|yard)?\s*(\d+(?:\.\d+)?)\s*m?\b/) ?? t.sideM;
  t.rearM = one(/(?:arka|rear|back)\s*(?:bahçe|bahce|çekme|cekme|setback|yard)?\s*(\d+(?:\.\d+)?)\s*m?\b/) ?? t.rearM;
  if (/bitişik|bitisik|adjacent|terraced/.test(s)) t.sideM = 0;
  for (const k of Object.keys(SITE_LIMITS) as (keyof SiteTyped)[]) t[k] = Math.min(SITE_LIMITS[k][1], Math.max(SITE_LIMITS[k][0], t[k]));
  return t;
}

/**
 * Estate (site with several blocks): "konut sitesi", "site", "toplu konut", "5 blok",
 * "housing estate", "TAKS 0.25", "KAKS 1.2" / "emsal 1.2", "blok arası 12 m". Zones come from
 * the drawing, not from the text.
 */
export function parseEstate(s: string): EstateInput | undefined {
  const blocksM = s.match(/(\d+)\s*(?:blok|blocks?\b)/);
  const isEstate = /\bsite(?:si|ler|lerde)?\b|toplu konut|konut sitesi|housing estate|\bestate\b|yerleşke|yerleske/.test(s) || !!blocksM;
  if (!isEstate) return undefined;
  const num = (m: RegExpMatchArray | null) => (m ? Number(m[1].replace(',', '.')) : undefined);
  const out: EstateInput = { zones: [] };
  if (blocksM) out.blocks = Number(blocksM[1]);
  const taks = num(s.match(/taks\s*[:=]?\s*(\d*[.,]?\d+)/));
  const kaks = num(s.match(/(?:kaks|emsal|far)\s*[:=]?\s*(\d*[.,]?\d+)/));
  const gap = num(s.match(/blok(?:lar)?\s*aras[ıi]\s*(\d+(?:[.,]\d+)?)\s*m/));
  if (taks !== undefined && taks > 0 && taks <= 1) out.taksMax = taks;
  if (kaks !== undefined && kaks > 0 && kaks <= 10) out.kaksMax = kaks;
  if (gap !== undefined) out.spacingM = gap;
  return out;
}

/** Typology from (normalised) text, or undefined when nothing points to one. */
export function detectTypology(s: string): Typology | undefined {
  if (/karma kullan|mixed[- ]use|ticari\s*\+\s*konut|altı (dükkan|dukkan|mağaza)|ground[- ]floor (shops|retail)|zemin(de)? (dükkan|mağaza|ticari)/.test(s)) return 'mixed';
  if (/\bavm\b|alışveriş merkez|alisveris merkez|shopping (mall|centre|center)|\bmall\b/.test(s)) return 'mall';
  if (/hastane|hospital|poliklinik|ameliyathane|operating (theatre|room)|clinic/.test(s)) return 'hospital';
  if (/\bokul|school|derslik|classroom|ilkokul|ortaokul|lise\b/.test(s)) return 'school';
  if (/daire|konut|apartman|flats?|apartments?|residential|rezidans/.test(s)) return 'residential';
  return undefined;
}

/** Typology sub-programme fields stated in the text (dotted keys). */
export function parseTypologyFields(text: string): Record<string, number | boolean> {
  const s = normalizeText(text);
  const out: Record<string, number | boolean> = {};
  const set = (k: string, v: number | undefined) => { if (v !== undefined) out[k] = v; };
  set('school.classrooms', firstNumber(s, [
    /(\d+)\s*(?:derslik|sınıf|sinif|classrooms?)/,
    /(?:derslik|sınıf|sinif)\s*sayısı\s*(?:da |de )?(\d+)/,
    /(?:number of classrooms|classroom count)\s*[:=]?\s*(\d+)/,
  ]));
  set('school.classroomAreaM2', firstNumber(s, [
    /(?:derslik|sınıf|sinif|classroom)[^.;]{0,30}?(\d+(?:\.\d+)?)\s*(?:m2|m²|metrekare|sqm)/,
    /(\d+(?:\.\d+)?)\s*(?:m2|m²|metrekare|sqm)\s*(?:lik|lık|luk|lük)?\s*(?:derslik|sınıf|sinif|classroom)/,
  ]));
  set('school.labs', firstNumber(s, [/(\d+)\s*(?:laboratuvar|laboratuar|lab(?:s|oratory|oratories)?\b)/]));
  set('school.corridorWidthM', firstNumber(s, [/koridor(?: genişliği| genisligi)?\s*(\d+(?:\.\d+)?)\s*m/, /corridor(?: width)?\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*m/, /(\d+(?:\.\d+)?)\s*m\s*(?:koridor|corridor)/]));
  set('hospital.clinics', firstNumber(s, [/(\d+)\s*(?:poliklinik|muayene odas|clinics?|consulting rooms?|examination rooms?)/]));
  set('hospital.operatingTheatres', firstNumber(s, [/(\d+)\s*(?:ameliyathane|ameliyat salon|operating (?:theatres?|theaters?|rooms?)|ors?\b)/]));
  set('hospital.bedLifts', firstNumber(s, [/(\d+)\s*(?:yatak asansör|yatak asansor|sedye asansör|sedye asansor|bed lifts?|bed elevators?|stretcher lifts?)/]));
  set('mall.shops', firstNumber(s, [/(\d+)\s*(?:dükkan|dukkan|mağaza|magaza|shops?|stores?|retail units?)/]));
  set('mall.escalators', firstNumber(s, [/(\d+)\s*(?:yürüyen merdiven|yuruyen merdiven|escalators?)/]));
  if (out['mall.escalators'] === undefined && /yürüyen merdiven|yuruyen merdiven|escalator/.test(s)) out['mall.escalators'] = 2;
  if (/atrium|atriyum|galeri boşluğu|galeri boslugu/.test(s)) out['mall.atrium'] = !/(atrium|atriyum)\s*(yok|olmasın)|no atrium|without (an )?atrium/.test(s);
  set('mixed.commercialFloors', firstNumber(s, [/(\d+)\s*(?:ticari kat|commercial (?:floors?|storeys?))/]));
  return out;
}

/**
 * Plan shape, courtyard and extra blocks stated in the text (Turkish / English):
 * "U şeklinde okul, ortası bahçe, arkası spor salonu" → { shape: 'U', courtyard: true, annexes: ['gym'] }.
 */
export function parseMassing(text: string): Partial<Massing> {
  const s = normalizeText(text);
  const out: Partial<Massing> = {};
  const shapeWord = '(?:şeklinde|seklinde|şekilli|biçiminde|biciminde|formunda|formlu|tipi|planlı|planli|plan|blok|kütle|kutle)';
  const shapeOf = (letter: string) => new RegExp(`(?:^|[^a-zçğıöşü])${letter}\\s*-?\\s*${shapeWord}|\\b${letter}[- ]shaped?\\b|\\b${letter}[- ]plan\\b`).test(s);
  if (shapeOf('u')) out.shape = 'U';
  else if (shapeOf('l')) out.shape = 'L';
  else if (shapeOf('t')) out.shape = 'T';
  else if (shapeOf('o') || /kapalı avlu|kapali avlu|iç avlulu|ic avlulu|avlulu|closed courtyard|courtyard (block|building)|perimeter block/.test(s)) out.shape = 'O';
  else if (/(düz|duz|doğrusal|dogrusal|lineer|tek) (blok|kütle|kutle|bina)|linear (block|building|bar)|single bar/.test(s)) out.shape = 'bar';
  if (/(orta(sı|si)?|iç(i|inde)?|ic(i|inde)?)\s*(da |de )?(bahçe|bahce|avlu)|avlu|courtyard|inner garden|central garden/.test(s)) out.courtyard = true;
  const annexes: AnnexKind[] = [];
  if (/spor salon|kapalı spor|kapali spor|jimnastik salon|beden eğitimi salon|sports? hall|\bgym(nasium)?\b/.test(s)) annexes.push('gym');
  if (/yemekhane|kantin|cafeteria|canteen|dining hall/.test(s)) annexes.push('cafeteria');
  if (/konferans salon|çok amaçlı salon|cok amacli salon|amfi|auditorium|assembly hall/.test(s)) annexes.push('auditorium');
  if (annexes.length) out.annexes = annexes;
  const wing = firstNumber(s, [/kanat (?:boyu|uzunluğu|uzunlugu)\s*(?:en fazla|max(?:imum)?)?\s*(\d+(?:\.\d+)?)\s*m/, /(?:max(?:imum)?\s*)?wing length\s*(?:of\s*)?(\d+(?:\.\d+)?)\s*m/]);
  if (wing !== undefined) out.maxWingM = wing;
  return out;
}

/** Validated massing from an AI answer (unknown values dropped). */
export function massingFromAi(raw: unknown): Partial<Massing> {
  const v = raw as Record<string, unknown> | null;
  if (!v || typeof v !== 'object') return {};
  const out: Partial<Massing> = {};
  const shape = typeof v.shape === 'string' ? v.shape.toUpperCase() : '';
  const map: Record<string, PlanShape> = { BAR: 'bar', LINEAR: 'bar', L: 'L', U: 'U', O: 'O', COURTYARD: 'O', T: 'T', AUTO: 'auto' };
  if (map[shape]) out.shape = map[shape];
  if (typeof v.courtyard === 'boolean') out.courtyard = v.courtyard;
  if (Array.isArray(v.annexes)) {
    const a = v.annexes.map((x) => String(x).toLowerCase()).filter((x): x is AnnexKind => (ANNEX_KINDS as string[]).includes(x));
    if (a.length) out.annexes = Array.from(new Set(a));
  }
  const w = Number(v.maxWingM);
  if (v.maxWingM !== null && v.maxWingM !== undefined && Number.isFinite(w) && w >= 20 && w <= 200) out.maxWingM = w;
  return out;
}

/** Applies dotted typology fields onto a programme (clamped). */
export function applyTypologyFields(p: BuildingProgram, fields: Record<string, unknown>): BuildingProgram {
  const next: BuildingProgram = { ...p, school: { ...p.school }, hospital: { ...p.hospital }, mall: { ...p.mall }, mixed: { ...p.mixed } };
  for (const [key, v] of Object.entries(fields)) {
    const [grp, field] = key.split('.') as [keyof BuildingProgram, string];
    const target = next[grp] as unknown as Record<string, unknown> | undefined;
    if (!target || typeof target !== 'object' || !(field in target)) continue;
    if (typeof target[field] === 'boolean') { if (typeof v === 'boolean') target[field] = v; continue; }
    const n = typeof v === 'number' ? v : Number(v);
    if (!Number.isFinite(n)) continue;
    const lim = TYPOLOGY_LIMITS[key];
    const isInt = !key.endsWith('M');
    const r = isInt ? Math.round(n) : n;
    target[field] = lim ? Math.min(lim[1], Math.max(lim[0], r)) : r;
  }
  return next;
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
  if (raw.typology !== undefined && raw.typology !== null) {
    if (TYPOLOGIES.includes(raw.typology as Typology)) program.typology = raw.typology as Typology;
    else issues.push(`typology: must be one of ${TYPOLOGIES.join(', ')}, got ${JSON.stringify(raw.typology)}`);
  }
  if (typeof raw.sprinklers === 'boolean') program.sprinklers = raw.sprinklers;
  return { program, issues };
}

/** Merges defaults ← AI fields ← explicit text fields, and records each field's source. */
export function mergeBuilding(
  textFields: Partial<BuildingProgram>,
  aiFields: Partial<BuildingProgram> = {},
  textTypo: Record<string, unknown> = {},
  aiTypo: Record<string, unknown> = {},
): { program: BuildingProgram; sources: Record<string, FieldSource> } {
  const base = defaultBuilding();
  const sources: Record<string, FieldSource> = {};
  const keys = Object.keys(base) as (keyof BuildingProgram)[];
  const program = { ...base } as BuildingProgram;
  for (const k of keys) {
    if (k === 'school' || k === 'hospital' || k === 'mall' || k === 'mixed' || k === 'massing') continue;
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
  // massing: field by field, AI first, explicit text wins
  const tm = (textFields.massing ?? {}) as Partial<Massing>, am = (aiFields.massing ?? {}) as Partial<Massing>;
  program.massing = { ...defaultMassing(), ...am, ...tm };
  for (const f of ['shape', 'courtyard', 'annexes', 'maxWingM'] as const) sources[`massing.${f}`] = f in tm ? 'text' : f in am ? 'ai' : 'default';
  // typology sub-programmes: AI first, explicit text wins
  let merged = applyTypologyFields(program, aiTypo);
  merged = applyTypologyFields(merged, textTypo);
  Object.assign(program, { school: merged.school, hospital: merged.hospital, mall: merged.mall, mixed: merged.mixed });
  for (const key of Object.keys(TYPOLOGY_LIMITS).concat('mall.atrium')) sources[key] = key in textTypo ? 'text' : key in aiTypo ? 'ai' : 'default';
  // storey height follows the typology unless stated
  if (sources.storeyHeightM === 'default') program.storeyHeightM = STOREY_DEFAULT[program.typology];
  if (program.typology === 'hospital' && sources.lifts === 'default') program.lifts = 1;
  if ((program.typology === 'school' || program.typology === 'hospital' || program.typology === 'mall') && sources.fireStairs === 'default') program.fireStairs = 2;
  // bedrooms follow the unit area unless stated
  if (sources.bedrooms === 'default') program.bedrooms = UNIT_RULES.bedroomsForArea(program.unitAreaM2);
  // with only one unit per floor, a single fire stair is the default
  if (sources.fireStairs === 'default' && program.floors <= 2 && (program.typology === 'residential' || program.typology === 'mixed')) program.fireStairs = 0;
  // lifts default to 0 for low-rise when not asked (TR practice: lift from 4 storeys)
  if (sources.lifts === 'default' && program.floors < 4 && program.typology !== 'hospital' && program.typology !== 'mall') program.lifts = 0;
  if (sources.lifts === 'default' && program.typology === 'mall') program.lifts = program.floors > 1 ? 1 : 0;
  // hospitals and shopping centres are sprinklered (BYKHY Md. 96(1)) unless the brief says otherwise
  if (sources.sprinklers === 'default' && (program.typology === 'hospital' || program.typology === 'mall')) program.sprinklers = true;
  program.massing.floorsFixed = sources.floors !== 'default';
  // estate (site with several blocks): explicit text wins
  const est = textFields.estate ?? aiFields.estate;
  if (est) { program.estate = { zones: [], ...(aiFields.estate ?? {}), ...(textFields.estate ?? {}) }; sources.estate = textFields.estate ? 'text' : 'ai'; }
  // parcel typed in the brief ("arsa 12x12"): explicit text wins over a site from the panel or AI
  if (textFields.site) { program.site = textFields.site; sources.site = 'text'; }
  else if (aiFields.site) { program.site = aiFields.site; sources.site = 'ai'; }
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

export const TYPOLOGY_NAMES: Record<Typology, { tr: string; en: string }> = {
  residential: { tr: 'Konut', en: 'Residential' },
  school: { tr: 'Okul', en: 'School' },
  hospital: { tr: 'Hastane', en: 'Hospital' },
  mall: { tr: 'Alışveriş Merkezi', en: 'Shopping Mall' },
  mixed: { tr: 'Karma Kullanım (Ticaret + Konut)', en: 'Mixed Use (Retail + Flats)' },
};

const SHAPE_WORD: Record<PlanShape, { tr: string; en: string }> = {
  auto: { tr: '', en: '' }, bar: { tr: 'Tek Bloklu', en: 'Single-Bar' }, L: { tr: 'L Planlı', en: 'L-Plan' },
  U: { tr: 'U Planlı', en: 'U-Plan' }, O: { tr: 'Avlulu', en: 'Courtyard' }, T: { tr: 'T Planlı', en: 'T-Plan' },
};
const ANNEX_WORD: Record<AnnexKind, { tr: string; en: string }> = {
  gym: { tr: 'spor salonu', en: 'sports hall' }, cafeteria: { tr: 'yemekhane', en: 'cafeteria' }, auditorium: { tr: 'konferans salonu', en: 'auditorium' },
};
/** "U Planlı" / "3 Katlı U Planlı" prefix of a bar-typology title (floors only when fixed: otherwise the wing fit picks them). */
function massingPrefix(p: BuildingProgram, lang: 'tr' | 'en'): string {
  const m = p.massing;
  const shape = m ? SHAPE_WORD[m.shape][lang] : '';
  const fixed = !m || m.floorsFixed !== false;
  const floors = fixed ? (lang === 'tr' ? `${p.floors} Katlı` : `${p.floors}-Storey`) : '';
  return [floors, shape].filter(Boolean).join(' ');
}
/** " · U plan · avlu · spor salonu" for summaries. */
export function massingSummary(p: BuildingProgram, lang: 'tr' | 'en' = 'tr'): string {
  const m = p.massing;
  if (!m) return '';
  const bits: string[] = [];
  bits.push(m.shape === 'auto' ? (lang === 'tr' ? 'plan şekli otomatik' : 'shape automatic') : SHAPE_WORD[m.shape][lang].toLowerCase());
  if (m.courtyard) bits.push(lang === 'tr' ? 'avlu bahçesi' : 'courtyard garden');
  for (const a of m.annexes) bits.push(ANNEX_WORD[a][lang]);
  return ' · ' + bits.join(' · ');
}

export function titleForBuilding(p: BuildingProgram, lang: 'tr' | 'en' = 'tr'): string {
  if (p.estate) {
    const n = p.estate.blocks;
    const head = lang === 'tr' ? `Site${n ? ` (${n} Blok)` : ''} — Tip Blok: ` : `Estate${n ? ` (${n} Blocks)` : ''} — Type Block: `;
    return head + titleForBuilding({ ...p, estate: undefined }, lang);
  }
  const t = p.typology ?? 'residential';
  const mp = massingPrefix(p, lang);
  const cls = p.school.classroomAreaM2 && p.school.classroomAreaM2 >= 40 ? (lang === 'tr' ? ` (${p.school.classroomAreaM2} m²)` : ` (${p.school.classroomAreaM2} m²)`) : '';
  if (t === 'school') return lang === 'tr' ? `${mp} Okul — ${p.school.classrooms} Derslik${cls}, ${p.school.labs} Laboratuvar`.trim() : `${mp} School — ${p.school.classrooms} Classrooms${cls}, ${p.school.labs} Labs`.trim();
  if (t === 'hospital') return lang === 'tr' ? `${mp} Hastane — ${p.hospital.clinics} Poliklinik, ${p.hospital.operatingTheatres} Ameliyathane`.trim() : `${mp} Hospital — ${p.hospital.clinics} Clinics, ${p.hospital.operatingTheatres} Operating Theatres`.trim();
  if (t === 'mall') return lang === 'tr' ? `${mp} AVM — ${p.mall.shops} Mağaza${p.mall.atrium ? ', Atriumlu' : ''}`.trim() : `${mp} Mall — ${p.mall.shops} Shops${p.mall.atrium ? ', Atrium' : ''}`.trim();
  if (t === 'mixed') return lang === 'tr' ? `${p.floors} Katlı Karma Yapı — ${p.mixed.commercialFloors} Ticari Kat + ${p.unitsPerFloor} Daire/Kat` : `${p.floors}-Storey Mixed Use — ${p.mixed.commercialFloors} Retail Floor(s) + ${p.unitsPerFloor} Flats/Floor`;
  return lang === 'tr'
    ? `${p.floors} Katlı Konut — Kat Başına ${p.unitsPerFloor} Daire × ${p.unitAreaM2} m²`
    : `${p.floors}-Storey Residential — ${p.unitsPerFloor} Flats/Floor × ${p.unitAreaM2} m²`;
}

/** Fully deterministic brief (no AI). */
export function parseBriefFromText(text: string): DrawingBrief {
  if (classifyIntent(text) === 'building') {
    const { program, sources } = mergeBuilding(parseBuildingFields(text), {}, parseTypologyFields(text));
    return { kind: 'building', title: titleForBuilding(program), building: program, sources };
  }
  const part = parsePartFields(text);
  return { kind: 'part', title: part.designation || part.type, part, sources: {} };
}

/** One-line summary, e.g. "3 kat × 4 daire × 120 m² · 3+1 · 2 banyo · 2 WC · 2 balkon · 1 asansör · 2 yangın merd." */
/** " · arsa 40 × 30 m" / " · arsa çizimden (a, b, c)" / " · arsa tanımlanmadı" */
export function siteSummary(p: BuildingProgram, lang: 'tr' | 'en' = 'tr'): string {
  const es = p.estate;
  if (es) {
    const nb = es.blocks !== undefined ? String(es.blocks) : lang === 'tr' ? 'en çok' : 'max.';
    const lim = `${es.taksMax !== undefined ? ` · TAKS ≤ ${es.taksMax}` : ''}${es.kaksMax !== undefined ? ` · KAKS ≤ ${es.kaksMax}` : ''}`;
    return lang === 'tr' ? ` · site: ${nb} blok, ${es.zones.length} bölge${lim}` : ` · estate: ${nb} blocks, ${es.zones.length} zones${lim}`;
  }
  const st = p.site;
  if (!st || st.parcel.length < 3) return lang === 'tr' ? ' · arsa tanımlanmadı' : ' · no site';
  if (st.source === 'typed' && st.typed) return lang === 'tr' ? ` · arsa ${st.typed.widthM} × ${st.typed.depthM} m, çekme ${st.typed.frontM}/${st.typed.sideM}/${st.typed.rearM} m` : ` · site ${st.typed.widthM} × ${st.typed.depthM} m, setbacks ${st.typed.frontM}/${st.typed.sideM}/${st.typed.rearM} m`;
  const k = ['a', st.withBalconies ? 'b' : '', st.noBalconies ? 'c' : ''].filter(Boolean).join(', ');
  return lang === 'tr' ? ` · arsa çizimden (${k})` : ` · site from the drawing (${k})`;
}

export function summarizeBrief(b: DrawingBrief, lang: 'tr' | 'en' = 'tr'): string {
  if (b.kind === 'building' && b.building) return summarizeBuilding(b.building, lang) + siteSummary(b.building, lang);
  return summarizePart(b);
}
/** "4 kat" — or "kat sayısı otomatik" when the wing fit picks the floors */
function floorsTxt(p: BuildingProgram, lang: 'tr' | 'en'): string {
  if (p.massing && p.massing.floorsFixed === false) return lang === 'tr' ? 'kat sayısı otomatik' : 'storeys automatic';
  return lang === 'tr' ? `${p.floors} kat` : `${p.floors} storeys`;
}
function summarizeBuilding(p: BuildingProgram, lang: 'tr' | 'en'): string {
  {
    const bs = p.basements ? (lang === 'tr' ? ` · ${p.basements} bodrum` : ` · ${p.basements} basement`) : '';
    if (p.typology === 'school') return lang === 'tr'
      ? `Okul · ${floorsTxt(p, 'tr')}${bs} · ${p.school.classrooms} derslik${p.school.classroomAreaM2 ? ` × ${p.school.classroomAreaM2} m²` : ''} · ${p.school.labs} lab · koridor ${p.school.corridorWidthM} m · ${p.fireStairs} yangın merdiveni${massingSummary(p, lang)}`
      : `School · ${floorsTxt(p, 'en')}${bs} · ${p.school.classrooms} classrooms${p.school.classroomAreaM2 ? ` × ${p.school.classroomAreaM2} m²` : ''} · ${p.school.labs} labs · corridor ${p.school.corridorWidthM} m · ${p.fireStairs} fire stairs${massingSummary(p, lang)}`;
    if (p.typology === 'hospital') return lang === 'tr'
      ? `Hastane · ${floorsTxt(p, 'tr')}${bs} · ${p.hospital.clinics} poliklinik · ${p.hospital.operatingTheatres} ameliyathane · ${p.hospital.bedLifts} yatak asansörü${massingSummary(p, lang)}`
      : `Hospital · ${floorsTxt(p, 'en')}${bs} · ${p.hospital.clinics} clinics · ${p.hospital.operatingTheatres} theatres · ${p.hospital.bedLifts} bed lifts${massingSummary(p, lang)}`;
    if (p.typology === 'mall') return lang === 'tr'
      ? `AVM · ${floorsTxt(p, 'tr')}${bs} · ${p.mall.shops} mağaza · ${p.mall.atrium ? 'atrium' : 'atriumsuz'} · ${p.mall.escalators} yürüyen merdiven${massingSummary(p, lang)}`
      : `Mall · ${floorsTxt(p, 'en')}${bs} · ${p.mall.shops} shops · ${p.mall.atrium ? 'atrium' : 'no atrium'} · ${p.mall.escalators} escalators${massingSummary(p, lang)}`;
    const mix = p.typology === 'mixed' ? (lang === 'tr' ? `Karma (${p.mixed.commercialFloors} ticari kat) · ` : `Mixed (${p.mixed.commercialFloors} retail floor) · `) : '';
    if (mix || bs) return mix + (lang === 'tr'
      ? `${p.floors} kat${bs} × ${p.unitsPerFloor} daire × ${p.unitAreaM2} m² · ${p.bedrooms}+1 · ${p.bathrooms} banyo · ${p.wcs} WC · ${p.balconies} balkon · ${p.lifts} asansör · ${p.fireStairs} yangın merdiveni`
      : `${p.floors} storeys${bs} × ${p.unitsPerFloor} flats × ${p.unitAreaM2} m² · ${p.bedrooms} bed · ${p.bathrooms} bath · ${p.wcs} WC · ${p.balconies} balcony · ${p.lifts} lift · ${p.fireStairs} fire stair`);
    return lang === 'tr'
      ? `${p.floors} kat × ${p.unitsPerFloor} daire × ${p.unitAreaM2} m² · ${p.bedrooms}+1 · ${p.bathrooms} banyo · ${p.wcs} WC · ${p.balconies} balkon · ${p.lifts} asansör · ${p.fireStairs} yangın merdiveni`
      : `${p.floors} storeys × ${p.unitsPerFloor} flats × ${p.unitAreaM2} m² · ${p.bedrooms} bed · ${p.bathrooms} bath · ${p.wcs} WC · ${p.balconies} balcony · ${p.lifts} lift · ${p.fireStairs} fire stair`;
  }
  return '';
}
function summarizePart(b: DrawingBrief): string {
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
 "building":{"typology":"residential"|"school"|"hospital"|"mall"|"mixed","floors":int,"basements":int|null,"sprinklers":bool|null,"unitsPerFloor":int,"unitAreaM2":number,"bedrooms":int|null,"bathrooms":int|null,"wcs":int|null,"balconies":int|null,"lifts":int|null,"mainStairs":int|null,"fireStairs":int|null,"storeyHeightM":number|null,"kitchen":"open"|"closed"|null,
   "school":{"classrooms":int|null,"labs":int|null,"corridorWidthM":number|null,"classroomAreaM2":number|null}|null,
   "hospital":{"clinics":int|null,"operatingTheatres":int|null,"bedLifts":int|null}|null,
   "mall":{"shops":int|null,"atrium":bool|null,"escalators":int|null}|null,
   "mixed":{"commercialFloors":int|null}|null,
   "massing":{"shape":"bar"|"L"|"U"|"O"|"T"|null,"courtyard":bool|null,"annexes":["gym"|"cafeteria"|"auditorium"]|null}|null},
 "part":{"type":"flange"|"bracket"|"nema"|"keyed_shaft"|"ibeam"|"plate"|"desk"|"other","designation":string|null,"dims":{"name":number}}}
Counts of classrooms, clinics, shops are for the whole building. Fill only the sub-object of the chosen typology.
"massing.shape" is the plan form the user names (U-shaped, L, courtyard = "O", T); "annexes" are extra halls (spor salonu = gym, yemekhane = cafeteria, konferans salonu = auditorium). Room sizes the user asks for (e.g. classrooms 100 m²) go to classroomAreaM2.
Use null for anything the user did not say. Omit "building" for parts and "part" for buildings.
Example: "3 katlı, her katta 4 daire, 120m2, 2 banyo" -> {"kind":"building","title":"3 katlı konut","building":{"typology":"residential","floors":3,"unitsPerFloor":4,"unitAreaM2":120,"bedrooms":null,"bathrooms":2,"wcs":null,"balconies":null,"lifts":null,"mainStairs":null,"fireStairs":null,"storeyHeightM":null,"kitchen":null}}
Example: "24 derslikli 3 katlı okul, 4 laboratuvar" -> {"kind":"building","title":"24 derslikli okul","building":{"typology":"school","floors":3,"school":{"classrooms":24,"labs":4,"corridorWidthM":null}}}
Example: "U şeklinde okul, ortası bahçe, arkası spor salonu, 40 sınıf, sınıflar 90 m2" -> {"kind":"building","title":"U planlı okul","building":{"typology":"school","floors":null,"school":{"classrooms":40,"labs":null,"corridorWidthM":null,"classroomAreaM2":90},"massing":{"shape":"U","courtyard":true,"annexes":["gym"]}}}
Example: "DN80 PN16 flange" -> {"kind":"part","title":"DN80 PN16 flange","part":{"type":"flange","designation":"DN80 PN16","dims":{}}}`;

/** Checks the AI brief JSON; returns issues for the repair round (empty = usable). */
export function validateAiBrief(raw: unknown): string[] {
  const v = raw as any;
  const issues: string[] = [];
  if (!v || typeof v !== 'object') return ['answer must be one JSON object'];
  if (v.kind !== 'building' && v.kind !== 'part') issues.push('kind: must be "building" or "part"');
  if (v.kind === 'building') {
    if (!v.building || typeof v.building !== 'object') issues.push('building: object required when kind is "building"');
    else {
      issues.push(...validateBuilding(v.building).issues.filter((i) => !i.includes('clamped')));
      for (const [key] of Object.entries(TYPOLOGY_LIMITS)) {
        const [g, f] = key.split('.');
        const val = v.building?.[g]?.[f];
        if (val !== undefined && val !== null && !Number.isFinite(Number(val))) issues.push(`${key}: must be a number, got ${JSON.stringify(val)}`);
      }
    }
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
    const aiFields: Partial<BuildingProgram> = ai?.building ? validateBuilding(ai.building).program : {};
    const aiMassing = massingFromAi(ai?.building?.massing);
    if (Object.keys(aiMassing).length) aiFields.massing = aiMassing as Massing;
    const aiTypo: Record<string, unknown> = {};
    for (const g of ['school', 'hospital', 'mall', 'mixed']) {
      const sub = ai?.building?.[g];
      if (sub && typeof sub === 'object') for (const [f, val] of Object.entries(sub)) if (val !== null && val !== undefined) aiTypo[`${g}.${f}`] = val;
    }
    const { program, sources } = mergeBuilding(parseBuildingFields(text), aiFields, parseTypologyFields(text), aiTypo);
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
