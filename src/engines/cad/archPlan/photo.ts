/**
 * AluCAD — exterior building photo → building brief (pure, no React, no network).
 *
 * A photo of a building's outside cannot be traced: its edges are perspective, shadows and
 * texture, not walls. Instead the photo is *read* into a small typed record (floors, roof,
 * facade width, window bays, balconies, ground-floor shops) and that record becomes the same
 * DrawingBrief the text path produces, so the normal generator draws plans, sections,
 * elevations and schedules. Every value read from a photo is marked `source: 'photo'` so the
 * user can see and correct it.
 *
 * Methodology — Heuristic tier (documented rules, regression-tested in
 * src/tests/archPlanPhoto.test.ts):
 *  · classifyRaster: a technical drawing / scan is mostly paper-white with sparse dark ink
 *    and almost no colour; a photo has continuous tones and colour. Thresholds are documented
 *    below and tested on synthetic images.
 *  · Scale from a photo: storey ≈ 3.0 m (residential) and window / door sizes (TS 825 era
 *    windows ≈ 1.2–1.5 m wide, doors ≈ 0.9–1.0 m) are the yard-stick the vision model is told
 *    to use; the result is an estimate with a confidence, never a survey.
 *  · Fit: the layout generator is searched (units per floor × unit area, or classrooms /
 *    clinics / shops for bar typologies) for the programme whose front facade length and
 *    window-bay count are closest to the reading.
 */

import { defaultBuilding, mergeBuilding, STOREY_DEFAULT, TYPOLOGIES, type BuildingProgram, type DrawingBrief, type FacadeSide, type RoofType, type Typology } from './brief';
import { generateFloorPlan } from './layout';
import { barLevels, barModules, generateBarPlan } from './layoutBar';
import type { PlanModel } from './model';

export type ImageKind = 'exterior' | 'plan' | 'sketch' | 'other';
export const ROOF_TYPES: RoofType[] = ['flat', 'gable', 'hip', 'shed'];

export interface PhotoField<T> {
  value: T;
  /** 0 … 1 as reported by the vision model */
  confidence: number;
}

/** What a vision model read from an image (validated, every field optional). */
export interface PhotoReading {
  kind: ImageKind;
  kindConfidence: number;
  typology?: PhotoField<Typology>;
  /** storeys above ground, ground floor included */
  floors?: PhotoField<number>;
  basement?: PhotoField<boolean>;
  roof?: PhotoField<RoofType>;
  /** width of the main (street) facade, m */
  facadeWidthM?: PhotoField<number>;
  /** window columns on the main facade of a typical floor */
  baysPerFloor?: PhotoField<number>;
  /** balconies on the main facade of a typical floor */
  balconiesPerFloor?: PhotoField<number>;
  groundCommercial?: PhotoField<boolean>;
  notes?: string;
}

/** Below this the reading is ignored and the default is used (the field stays editable). */
export const MIN_CONFIDENCE = 0.35;

export const PHOTO_PROMPT = `You look at ONE image attached by an architect. Decide what it is and, if it is a photo of a building's exterior, read the building. Reply with JSON only, no prose:
{"kind":"exterior"|"plan"|"sketch"|"other","kindConfidence":0-1,
 "typology":{"value":"residential"|"school"|"hospital"|"mall"|"mixed","confidence":0-1},
 "floors":{"value":int,"confidence":0-1},
 "basement":{"value":bool,"confidence":0-1},
 "roof":{"value":"flat"|"gable"|"hip"|"shed","confidence":0-1},
 "facadeWidthM":{"value":number,"confidence":0-1},
 "baysPerFloor":{"value":int,"confidence":0-1},
 "balconiesPerFloor":{"value":int,"confidence":0-1},
 "groundCommercial":{"value":bool,"confidence":0-1},
 "notes":"short"}
Rules:
- The image is usually a phone camera photo taken from the street at an angle, often tilted, with converging verticals, cars or trees in front. Do NOT measure pixels or assume the view is straight-on: COUNT things (storeys, window columns, balconies, shop fronts) on the main facade and derive sizes from those counts.
- If two facades are visible (corner view), read the one with the entrance or the most windows; ignore neighbouring buildings.
- A photo of a paper drawing or a screen showing a plan is kind "plan", even if it is shot at an angle.
- kind "plan" = a floor plan / technical drawing / scanned drawing; "sketch" = a hand sketch of a plan; "exterior" = a photo or rendering of a building from outside.
- floors = storeys ABOVE ground including the ground floor: count the rows of windows. Do not count a roof attic without windows.
- basement = true only if basement windows / a sunken level are visible.
- facadeWidthM: estimate from the counts — about 3.0–3.5 m per window column for housing (≈ 4–6 m per shop front) — cross-checked with a storey ≈ 3.0 m and a door ≈ 1.0 m wide. Lower its confidence for steep angles.
- baysPerFloor = window columns on the main facade on a typical upper floor (count each window or glazed door once).
- balconiesPerFloor = balconies on the main facade on a typical upper floor.
- groundCommercial = true when the ground floor has shop fronts.
- Use null for a field you cannot see. Lower the confidence when the view is oblique, partial or blocked.`;

// ─── vision JSON validation ──────────────────────────────────────────────────

const num = (v: unknown) => (typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN);
const conf = (v: unknown) => { const c = num(v); return Number.isFinite(c) ? Math.max(0, Math.min(1, c)) : 0.5; };

function field<T>(raw: unknown, read: (v: unknown) => T | undefined): PhotoField<T> | undefined {
  if (raw === null || raw === undefined) return undefined;
  const o = typeof raw === 'object' && !Array.isArray(raw) ? (raw as Record<string, unknown>) : { value: raw, confidence: 0.5 };
  const value = read(o.value);
  return value === undefined ? undefined : { value, confidence: conf(o.confidence) };
}

const intIn = (lo: number, hi: number) => (v: unknown) => { const n = Math.round(num(v)); return Number.isFinite(n) && n >= lo && n <= hi ? n : undefined; };
const realIn = (lo: number, hi: number) => (v: unknown) => { const n = num(v); return Number.isFinite(n) && n >= lo && n <= hi ? +n.toFixed(1) : undefined; };
const bool = (v: unknown) => (typeof v === 'boolean' ? v : v === 'true' ? true : v === 'false' ? false : undefined);
const oneOf = <T extends string>(list: readonly T[]) => (v: unknown) => (typeof v === 'string' && (list as readonly string[]).includes(v.trim().toLowerCase()) ? (v.trim().toLowerCase() as T) : undefined);

/** Validates whatever the vision model returned; unknown / out-of-range values are dropped. */
export function parsePhotoReading(raw: unknown): PhotoReading {
  const v = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const kind = oneOf<ImageKind>(['exterior', 'plan', 'sketch', 'other'])(v.kind) ?? 'other';
  return {
    kind,
    kindConfidence: conf(v.kindConfidence),
    typology: field(v.typology, oneOf(TYPOLOGIES)),
    floors: field(v.floors, intIn(1, 40)),
    basement: field(v.basement, bool),
    roof: field(v.roof, oneOf(ROOF_TYPES)),
    facadeWidthM: field(v.facadeWidthM, realIn(4, 200)),
    baysPerFloor: field(v.baysPerFloor, intIn(1, 60)),
    balconiesPerFloor: field(v.balconiesPerFloor, intIn(0, 30)),
    groundCommercial: field(v.groundCommercial, bool),
    notes: typeof v.notes === 'string' ? v.notes.slice(0, 300) : undefined,
  };
}

// ─── offline classifier ──────────────────────────────────────────────────────

export interface RasterClass {
  kind: 'drawing' | 'photo';
  /** 0.5 … 1 */
  confidence: number;
  features: { paper: number; ink: number; colourful: number; midtone: number };
}

/**
 * Drawing / scan vs photo from pixel statistics (sampled on a ≤ 160 px grid):
 *  · paper   — share of near-white, near-grey pixels (L > 0.86, chroma < 0.08)
 *  · ink     — share of dark pixels (L < 0.35)
 *  · colourful — share with chroma > 0.15
 *  · midtone — share with 0.35 ≤ L ≤ 0.86 (continuous tone)
 * A drawing is paper ≥ 0.55 with little colour and few mid-tones; anything else is a photo.
 */
export function classifyRaster(rgba: Uint8ClampedArray | Uint8Array, width: number, height: number): RasterClass {
  const step = Math.max(1, Math.floor(Math.max(width, height) / 160));
  let n = 0, paper = 0, ink = 0, colourful = 0, mid = 0;
  for (let y = 0; y < height; y += step) for (let x = 0; x < width; x += step) {
    const i = (y * width + x) * 4;
    const r = rgba[i] / 255, g = rgba[i + 1] / 255, b = rgba[i + 2] / 255;
    const mx = Math.max(r, g, b), mn = Math.min(r, g, b);
    const L = 0.2126 * r + 0.7152 * g + 0.0722 * b;
    const chroma = mx - mn;
    n++;
    if (L > 0.86 && chroma < 0.08) paper++;
    else if (L < 0.35) ink++;
    else mid++;
    if (chroma > 0.15) colourful++;
  }
  const f = { paper: paper / n, ink: ink / n, colourful: colourful / n, midtone: mid / n };
  // score > 0 → drawing
  const score = (f.paper - 0.55) * 2 - Math.max(0, f.colourful - 0.1) * 3 - Math.max(0, f.midtone - 0.25) * 2;
  const kind = score > 0 ? 'drawing' : 'photo';
  return { kind, confidence: +Math.min(1, 0.5 + Math.abs(score)).toFixed(2), features: f };
}

/** What to do with an image: trace it (drawing / sketch / scan) or read it as a building photo. */
export function routeImage(raster: RasterClass | undefined, vision?: Pick<PhotoReading, 'kind' | 'kindConfidence'>): 'trace' | 'photo' {
  if (vision && vision.kindConfidence >= 0.6) return vision.kind === 'exterior' ? 'photo' : vision.kind === 'other' ? (raster?.kind === 'drawing' ? 'trace' : 'photo') : 'trace';
  return raster?.kind === 'drawing' ? 'trace' : 'photo';
}

// ─── reading → editable inputs → brief ───────────────────────────────────────

/** The short form shown for a building photo; prefilled from the reading or defaults. */
export interface PhotoInputs {
  typology: Typology;
  floors: number;
  basements: number;
  roof: RoofType;
  facadeWidthM: number;
  bays: number;
  balconiesPerFloor: number;
  groundCommercial: boolean;
}
export type PhotoInputKey = keyof PhotoInputs;
export type PhotoInputSource = 'photo' | 'default' | 'user';

export const PHOTO_DEFAULTS: PhotoInputs = { typology: 'residential', floors: 4, basements: 0, roof: 'flat', facadeWidthM: 20, bays: 6, balconiesPerFloor: 2, groundCommercial: false };

export const PHOTO_LIMITS: Record<'floors' | 'basements' | 'facadeWidthM' | 'bays' | 'balconiesPerFloor', [number, number]> = {
  floors: [1, 40], basements: [0, 3], facadeWidthM: [6, 120], bays: [1, 40], balconiesPerFloor: [0, 20],
};

export function photoInputsFromReading(r?: PhotoReading): { inputs: PhotoInputs; sources: Record<PhotoInputKey, PhotoInputSource>; confidence: Partial<Record<PhotoInputKey, number>> } {
  const inputs: PhotoInputs = { ...PHOTO_DEFAULTS };
  const sources = Object.fromEntries(Object.keys(PHOTO_DEFAULTS).map((k) => [k, 'default'])) as Record<PhotoInputKey, PhotoInputSource>;
  const confidence: Partial<Record<PhotoInputKey, number>> = {};
  const take = <K extends PhotoInputKey>(k: K, f: PhotoField<PhotoInputs[K]> | undefined) => {
    if (!f || f.confidence < MIN_CONFIDENCE) return;
    inputs[k] = f.value;
    sources[k] = 'photo';
    confidence[k] = f.confidence;
  };
  if (r) {
    take('typology', r.typology);
    take('floors', r.floors);
    take('roof', r.roof);
    take('facadeWidthM', r.facadeWidthM);
    take('bays', r.baysPerFloor);
    take('balconiesPerFloor', r.balconiesPerFloor);
    take('groundCommercial', r.groundCommercial);
    if (r.basement && r.basement.confidence >= MIN_CONFIDENCE) { inputs.basements = r.basement.value ? 1 : 0; sources.basements = 'photo'; confidence.basements = r.basement.confidence; }
  }
  // shops on the ground floor of a residential block = mixed use
  if (inputs.groundCommercial && inputs.typology === 'residential') { inputs.typology = 'mixed'; if (sources.typology === 'default') sources.typology = sources.groundCommercial; }
  // without a width reading, estimate it from the bays (≈ 3.2 m per window bay, documented rule of thumb)
  if (sources.facadeWidthM === 'default' && sources.bays === 'photo') inputs.facadeWidthM = Math.max(PHOTO_LIMITS.facadeWidthM[0], +(inputs.bays * 3.2).toFixed(1));
  return { inputs, sources, confidence };
}

type Front = { model: PlanModel; side: FacadeSide };

/** Front facade length (mm) and number of windows on it. */
function frontStats({ model: m, side }: Front): { lengthMm: number; windows: number } {
  const B = m.building;
  const vertical = side === 'x0' || side === 'x1';
  const at = side === 'x0' ? B.x0 : side === 'x1' ? B.x1 : side === 'y0' ? B.y0 : B.y1;
  const windows = m.openings.filter((o) => o.kind === 'window' && o.rooms.includes('outside') && o.axis === (vertical ? 'v' : 'h') && Math.abs(o.at - at) < 2).length;
  return { lengthMm: vertical ? B.y1 - B.y0 : B.x1 - B.x0, windows };
}

/** The facade a street photo shows: the long, window-bearing side of each layout family. */
export function frontSide(typology: Typology): FacadeSide {
  return typology === 'residential' || typology === 'mixed' ? 'x0' : 'y0';
}

interface Fit { patch: Partial<BuildingProgram>; typo: Record<string, number>; lengthM: number; windows: number }

/**
 * Searches the layout generator for the programme whose front facade best matches the reading:
 * cost = |L − W| / W + 0.5·|n − bays| / bays (+ a small pull toward mid-size flats).
 */
function fitProgram(base: BuildingProgram, widthM: number, bays: number | undefined, side: FacadeSide): Fit {
  const cands: Fit[] = [];
  const eval1 = (p: BuildingProgram, patch: Partial<BuildingProgram>, typo: Record<string, number>, model: PlanModel) => {
    const s = frontStats({ model, side });
    cands.push({ patch, typo, lengthM: s.lengthMm / 1000, windows: s.windows });
  };
  if (base.typology === 'residential' || base.typology === 'mixed') {
    for (const u of [1, 2, 3, 4, 6, 8]) for (let a = 60; a <= 160; a += 10) {
      const p = { ...base, unitsPerFloor: u, unitAreaM2: a };
      eval1(p, { unitsPerFloor: u, unitAreaM2: a }, {}, generateFloorPlan(p, { level: 'typical' }));
    }
  } else {
    const t = base.typology;
    const key = t === 'school' ? 'classrooms' : t === 'hospital' ? 'clinics' : 'shops';
    const vals = t === 'mall' ? [8, 12, 16, 24, 32, 40, 48, 64, 80] : [4, 6, 8, 10, 12, 16, 20, 24, 30, 36, 48];
    for (const v of vals) {
      const p = { ...base, [t]: { ...(base as any)[t], [key]: v } } as BuildingProgram;
      const lv = barLevels(p, t);
      eval1(p, {}, { [`${t}.${key}`]: v }, generateBarPlan(p, { level: lv[lv.length - 1].level, nMod: barModules(p, t) }));
    }
  }
  const useBays = bays !== undefined && cands.some((c) => c.windows > 0);
  const cost = (c: Fit) => Math.abs(c.lengthM - widthM) / widthM + (useBays ? (0.5 * Math.abs(c.windows - bays!)) / bays! : 0) + (c.patch.unitAreaM2 ? Math.abs(c.patch.unitAreaM2 - 100) / 10000 : 0);
  return cands.reduce((best, c) => (cost(c) < cost(best) ? c : best));
}

const SOURCE_KEYS: Record<PhotoInputKey, string[]> = {
  typology: ['typology'], floors: ['floors'], basements: ['basements'], roof: ['roof'],
  facadeWidthM: ['facadeWidthM', 'unitsPerFloor', 'unitAreaM2'], bays: ['bays'], balconiesPerFloor: ['balconies'], groundCommercial: ['mixed.commercialFloors'],
};

/**
 * Photo inputs → DrawingBrief (kind 'building'), with `envelope` carrying the roof and the
 * front facade, and every photo-derived field's source set to 'photo'.
 */
export function photoToBrief(inputs: PhotoInputs, inputSources: Partial<Record<PhotoInputKey, PhotoInputSource>> = {}, lang: 'tr' | 'en' = 'tr'): DrawingBrief {
  const tr = lang === 'tr';
  const typology: Typology = inputs.groundCommercial && inputs.typology === 'residential' ? 'mixed' : inputs.typology;
  const textFields: Partial<BuildingProgram> = { typology, floors: inputs.floors, basements: inputs.basements };
  const typo: Record<string, unknown> = typology === 'mixed' ? { 'mixed.commercialFloors': 1 } : {};
  let { program } = mergeBuilding(textFields, {}, typo);
  const side = frontSide(typology);
  const fit = fitProgram(program, inputs.facadeWidthM, inputs.bays, side);
  ({ program } = mergeBuilding({ ...textFields, ...fit.patch }, {}, { ...typo, ...fit.typo }));
  // balconies: per flat on the front, from the count per floor
  if (typology === 'residential' || typology === 'mixed') {
    const flatsOnFront = Math.max(1, Math.ceil(program.unitsPerFloor / 2));
    program.balconies = inputs.balconiesPerFloor <= 0 ? 0 : Math.max(1, Math.min(2, Math.round(inputs.balconiesPerFloor / flatsOnFront)));
  }
  if (typology === 'mixed' && !inputs.groundCommercial) program.mixed = { ...program.mixed, commercialFloors: 1 };
  program.storeyHeightM = STOREY_DEFAULT[typology];
  program.envelope = { roof: inputs.roof, front: side, facadeWidthM: inputs.facadeWidthM, bays: inputs.bays, fromPhoto: true };

  // sources: what the photo gave is 'photo', what the user typed is 'text', the rest default
  const sources: DrawingBrief['sources'] = {};
  for (const k of Object.keys(defaultBuilding())) sources[k] = 'default';
  for (const [k, keys] of Object.entries(SOURCE_KEYS) as [PhotoInputKey, string[]][]) {
    const s = inputSources[k] ?? 'default';
    for (const key of keys) sources[key] = s === 'photo' ? 'photo' : s === 'user' ? 'text' : 'default';
  }
  // the fitted count of a bar typology follows the facade width
  for (const key of Object.keys(fit.typo)) sources[key] = sources.facadeWidthM;

  const dw = Math.abs(fit.lengthM - inputs.facadeWidthM);
  program.envelope.fit = { lengthM: +fit.lengthM.toFixed(2), windows: fit.windows, widthOffM: +dw.toFixed(2) };
  const title = tr
    ? `Fotoğraftan proje — ${program.floors} katlı ${TYPO_TR[typology]}`
    : `Project from photo — ${program.floors}-storey ${typology}`;
  return { kind: 'building', title, building: program, sources };
}

const TYPO_TR: Record<Typology, string> = { residential: 'konut', school: 'okul', hospital: 'hastane', mall: 'AVM', mixed: 'karma yapı' };
