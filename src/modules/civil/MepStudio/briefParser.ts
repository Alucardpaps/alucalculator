/**
 * MEP Studio — natural-language building brief → BuildingSpec (pure, offline).
 *
 * Deterministic pattern extraction (Turkish + English). It only fills INPUTS;
 * every result still comes from the solvers. Values outside SPEC_LIMITS are
 * dropped and reported, never clamped silently.
 */
import { DEFAULT_SPEC, SPEC_LIMITS } from './engine';
import type { BuildingSpec, BuildingUse, HazardClass } from './engine/types';

export interface BriefParse {
  spec: BuildingSpec;
  /** fields taken from the text */
  recognized: (keyof BuildingSpec)[];
  /** values found but rejected (out of range) */
  rejected: string[];
}

const fold = (s: string) =>
  s
    .toLocaleLowerCase('tr')
    .replace(/ı/g, 'i')
    .replace(/ş/g, 's')
    .replace(/ğ/g, 'g')
    .replace(/ü/g, 'u')
    .replace(/ö/g, 'o')
    .replace(/ç/g, 'c')
    .replace(/[−–]/g, '-');

const num = (s: string) =>
  /^\d{1,3}(,\d{3})+$/.test(s)
    ? parseFloat(s.replace(/,/g, '')) // 1,200 (EN thousands)
    : parseFloat(s.replace(/\.(?=\d{3}\b)/g, '').replace(',', '.')); // 1.200 (TR thousands), 3,6 (TR decimal)

const USE_WORDS: [RegExp, BuildingUse][] = [
  [/\b(ofis|office|buro|idari|plaza|is merkezi)/, 'office'],
  [/\b(otel|hotel)/, 'hotel'],
  [/\b(magaza|avm|retail|shop|store|alisveris)/, 'retail'],
  [/\b(konut|residential|apartman|daire|dwelling|housing|residence)/, 'residential'],
];

export function parseBuildingBrief(text: string, base: BuildingSpec = DEFAULT_SPEC): BriefParse {
  const t = fold(text);
  const spec: BuildingSpec = { ...base };
  const recognized: (keyof BuildingSpec)[] = [];
  const rejected: string[] = [];

  const set = <K extends keyof BuildingSpec>(key: K, value: BuildingSpec[K]) => {
    const lim = SPEC_LIMITS[key];
    if (lim && typeof value === 'number' && (!Number.isFinite(value) || value < lim[0] || value > lim[1])) {
      rejected.push(`${String(key)}=${value} (allowed ${lim[0]}–${lim[1]})`);
      return;
    }
    spec[key] = value;
    if (!recognized.includes(key)) recognized.push(key);
  };

  for (const [re, use] of USE_WORDS) {
    if (re.test(t)) {
      set('use', use);
      break;
    }
  }

  const floors = t.match(/(?<![\w.,])(\d{1,2})\s*(?:-|\s)?\s*(?:katli|kat\b|floors?\b|storeys?\b|stories\b|story\b|-storey)/);
  if (floors) set('floors', parseInt(floors[1], 10));

  const area = t.match(/(\d[\d.,]*)\s*(?:m²|m2\b|metrekare|sqm|square met)/);
  if (area) {
    let a = num(area[1]);
    const context = t.slice(Math.max(0, (area.index ?? 0) - 25), (area.index ?? 0) + area[0].length + 25);
    if (/(toplam|total|gross building|insaat alani)/.test(context) && /(kat basi|per floor|her kat|floor plate)/.test(context) === false) {
      a = a / spec.floors;
    }
    set('floorArea_m2', Math.round(a));
  }

  const fh =
    t.match(/kat yuksekligi[^\d]{0,12}(\d+(?:[.,]\d+)?)/) ??
    t.match(/(\d+(?:[.,]\d+)?)\s*m\s*(?:kat yuksekligi|floor[- ]to[- ]floor|floor height|storey height)/) ??
    t.match(/(?:floor[- ]to[- ]floor|floor height|storey height)[^\d]{0,12}(\d+(?:[.,]\d+)?)/);
  if (fh) set('floorHeight_m', num(fh[1]));

  const winter = t.match(/(?:kis|winter|disari kis|heating design)[^\d-]{0,20}(-?\d+(?:[.,]\d+)?)/);
  if (winter) set('winterOutdoor_c', num(winter[1]));
  const summer = t.match(/(?:yaz|summer|cooling design)[^\d-]{0,20}(-?\d+(?:[.,]\d+)?)/);
  if (summer) set('summerOutdoor_c', num(summer[1]));

  const shaft = t.match(/(?:saft|shaft)[^\d]{0,20}(\d+(?:[.,]\d+)?)\s*m/);
  if (shaft) set('shaftArea_m2', num(shaft[1]));

  const pressure = t.match(/(\d+(?:[.,]\d+)?)\s*bar/);
  if (pressure) set('mainsPressure_bar', num(pressure[1]));

  const hazard = text.match(/\b(LH|OH[1-4])\b/i);
  if (hazard) set('hazardClass', hazard[1].toUpperCase() as HazardClass);

  const hr = t.match(/(?:isi geri kazanim|heat recovery|hr)[^\d]{0,12}(\d{1,2})\s*%/);
  if (hr) set('heatRecovery', num(hr[1]) / 100);

  const glazing = t.match(/(?:cam orani|glazing(?: ratio)?|wwr)[^\d]{0,12}(\d{1,2})\s*%/);
  if (glazing) set('glazingRatio', num(glazing[1]) / 100);

  const name = text.trim().split(/[.,;\n]/)[0].slice(0, 60).trim();
  if (name) spec.name = name;

  return { spec, recognized, rejected };
}
