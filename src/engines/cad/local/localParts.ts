/**
 * Local part library: turns a readable request into exact parts without any AI.
 *
 * One description (LocalPart) feeds both the 3D solid and the 2D drawing, so the
 * two always show the same part. Everything the text did not say is listed in
 * `assumed`. Tier: heuristic interpretation of normative dimensions (tables in
 * localPartBase.ts, EN 10365 beams and ISO 15 bearings from src/data).
 */

import type { HoleItem, SurfaceCutItem } from '@/design-studio/holeStandards';
import { ISO_METRIC_HOLES } from '@/design-studio/holeStandards';
import type { Point2D } from '@/design-studio/designStore';
import { BEARING_DATABASE } from '@/data/bearingStandards';
import { getFastenerGeometry, NUT_DIMENSIONS } from '@/data/boltNutStandards';
import { HEA_PROFILES, HEB_PROFILES, IPE_PROFILES, UPN_PROFILES } from '@/data/steelProfileStandards';
import { isValidSection, sectionOutline } from '@/design-studio/weldments/chassis/frameKernel';
import { readMaterial, readPartNoun, readPrompt, type PromptFacts } from './promptReader';
import {
  Assumptions, clearance, drill, fmt, holeGroups, holesLabel, isIsoSize, keyFor, NEMA, NO_CUTS, onCircle, plateHoles, PN16, r1, V_GROOVES, WASHERS,
  type Builder, type Draft, type LocalPart, type LocalSolid, type LocalSpec, type PlateHole,
} from './localPartBase';
import { coupling, cylinderUnit, flangedPipe, gearbox, hinge, nearestBearing, pillow, readGear, shaftLine, shelf, table, tank } from './localAssemblies';

/** Half section of stepped round parts for a full revolve. */
function turnedProfile(steps: { d: number; l: number }[], bore: number): Point2D[] {
  const pts: Point2D[] = [{ x: bore / 2, y: 0 }];
  let y = 0;
  for (const q of steps) {
    pts.push({ x: q.d / 2, y }, { x: q.d / 2, y: y + q.l });
    y += q.l;
  }
  pts.push({ x: bore / 2, y });
  if (bore) pts.push({ x: bore / 2, y: 0 });
  return pts;
}

const firstChain = (f: PromptFacts) => f.chains[0]?.v || [];
const roundChain = (f: PromptFacts) => f.chains.find((c) => c.dia)?.v ?? firstChain(f);

const plate: Builder = (f, as) => {
  const s = f.size;
  if ((s.dia || s.outer || f.chains[0]?.dia) && !f.chains.some((c) => !c.dia)) return disc(f, as);
  const issues: string[] = [];
  const given = [...firstChain(f), ...[s.length, s.width, s.height].filter((v): v is number => v != null)];
  let th = s.thickness;
  if (th == null && given.length >= 3) th = given.splice(given.indexOf(Math.min(...given.slice(0, 3))), 1)[0];
  th = as.or(th ?? f.loose[0], 10, 'kalınlık', 'thickness');
  // The thickness may be repeated inside the group: "100x80x5 mm, 5 mm kalınlık"
  if (given.length > 2 && given.includes(th)) given.splice(given.indexOf(th), 1);
  const w = as.or(given[0], 120, 'genişlik', 'width');
  const h = as.or(given[1], given[0] ?? 80, 'yükseklik', 'height');
  const holes = plateHoles(f, w, h, as, issues);
  const pockets = /hafiflet|isogrid|petek|pocket/.test(f.text);
  const d = drill(holes, 'front', th);
  if (pockets) {
    for (const k of [-1, 1]) d.cuts.push({ id: `pocket${k}`, type: 'rect', face: 'front', x: r1(k * w * 0.19), y: 0, width: r1(w * 0.28), length: r1(h * 0.5), depth: r1(th * 0.5) });
  }
  const label = holesLabel(holes);
  return {
    spec: { t: 'plate', w, h, th, holes, pcd: s.pcd },
    name: { tr: `Plaka ${fmt(w, h, th)} mm`, en: `Plate ${fmt(w, h, th)} mm` },
    note: {
      tr: `${fmt(w, h)} mm, ${th} mm kalınlıkta plaka${label ? `; delikler: ${label}` : ', deliksiz'}${pockets ? '; iki hafifletme cebi' : ''}.`,
      en: `${fmt(w, h)} mm plate, ${th} mm thick${label ? `; holes: ${label}` : ', no holes'}${pockets ? '; two lightening pockets' : ''}.`,
    },
    solid: { kind: 'plate', params: { width: w, height: h, depth: th, thickness: th, length: th }, ...d },
    standards: ['ISO 2768-mK', ...(holes.some((q) => q.metric) ? ['ISO 273'] : [])],
    features: [`${fmt(w, h, th)} mm`, ...(label ? [label] : [])],
    issues,
  };
};

/** Disc, ring or custom flange: round, with an optional bore and bolt circle. */
const disc: Builder = (f, as) => {
  const s = f.size;
  const issues: string[] = [];
  const c = roundChain(f);
  const D = as.or(s.outer ?? s.dia ?? c[0], 120, 'dış çap', 'outer diameter');
  const th = as.or(s.thickness ?? c[1] ?? s.length ?? s.height ?? f.loose[0], 10, 'kalınlık', 'thickness');
  const bore = f.centreHole ?? s.inner ?? 0;
  const holes: PlateHole[] = [];
  let pcd = s.pcd;
  for (const q of holeGroups(f, as)) {
    if (!pcd) {
      pcd = r1((D + Math.max(bore, D * 0.3)) / 2);
      as.add(`delik dairesi Ø${pcd}`, `bolt circle Ø${pcd}`);
    }
    if (pcd + q.d > D || (bore && pcd - q.d < bore)) issues.push(`Delik dairesi Ø${pcd} bu çapa sığmıyor. / Bolt circle Ø${pcd} does not fit.`);
    for (const [x, y] of onCircle(pcd, q.n)) holes.push({ x, y, d: q.d, metric: q.metric, type: q.type });
  }
  const label = holesLabel(holes);
  return {
    spec: { t: 'turned', steps: [{ d: D, l: th }], bore, holes, pcd },
    name: { tr: `Disk Ø${fmt(D, th)} mm`, en: `Disc Ø${fmt(D, th)} mm` },
    note: {
      tr: `Ø${D} mm, ${th} mm kalınlıkta${bore ? `, Ø${bore} mm merkez delikli` : ''}${label ? `, Ø${pcd} dairede ${label}` : ''}.`,
      en: `Ø${D} mm, ${th} mm thick${bore ? `, Ø${bore} mm bore` : ''}${label ? `, ${label} on Ø${pcd}` : ''}.`,
    },
    solid: {
      kind: bore ? 'tube' : 'cylinder',
      params: { diameter: D, ...(bore ? { innerDiameter: bore, bore } : {}), length: th, depth: th, height: th },
      ...drill(holes, 'top', th),
    },
    standards: ['ISO 2768-mK', ...(holes.some((q) => q.metric) ? ['ISO 273'] : [])],
    features: [`Ø${fmt(D, th)} mm`, ...(label ? [label] : [])],
    issues,
  };
};

const flange: Builder = (f, as) => {
  const blind = /\bkor\b|blind/.test(f.text);
  const dn = Number(f.text.match(/\bdn\s*-?\s*(\d+)/)?.[1]);
  const custom = f.size.dia ?? f.size.outer ?? roundChain(f)[0];
  if (!PN16[dn] && custom) {
    let inner = f.size.inner;
    if (!blind && !f.centreHole && !inner) {
      inner = r1(custom * 0.4);
      as.add(`merkez delik Ø${inner}`, `bore Ø${inner}`);
    }
    const d = disc({ ...f, size: { ...f.size, inner } }, as);
    return { ...d, name: { tr: `Flanş Ø${fmt(custom)} mm`, en: `Flange Ø${fmt(custom)} mm` } };
  }
  const size = PN16[dn] ? dn : 50;
  if (size !== dn) as.add(dn ? `DN${dn} tabloda yok, DN50` : 'DN50', dn ? `DN${dn} is not in the table; DN50` : 'DN50');
  if (!/\bpn\s*\d+/.test(f.text)) as.add('basınç sınıfı PN16', 'pressure class PN16');
  else if (!/\bpn\s*16\b/.test(f.text)) as.add('yalnız PN16 tablosu var, PN16 kullanıldı', 'only the PN16 table is available; PN16 used');
  const [D, K, n, L, od, m, C] = PN16[size];
  const own = f.holes[0];
  if (own && ((own.count && own.count !== n) || (own.metric && own.metric !== m))) {
    as.add(`DN${size} PN16 standardı ${n}x M${m} istediği için yazdığınız delikler kullanılmadı`, `the DN${size} PN16 standard needs ${n}x M${m}, so your holes were not used`);
  }
  const th = f.size.thickness ?? C;
  const bore = blind ? 0 : od;
  const holes = onCircle(K, n).map(([x, y]): PlateHole => ({ x, y, d: L, metric: m, type: 'clearance' }));
  return {
    spec: { t: 'turned', steps: [{ d: D, l: th }], bore, holes, pcd: K },
    name: { tr: `${blind ? 'Kör Flanş' : 'Boru Flanşı'} DN${size} PN16`, en: `${blind ? 'Blind Flange' : 'Pipe Flange'} DN${size} PN16` },
    note: {
      tr: `EN 1092-1 DN${size} PN16: Ø${D} dış çap, ${th} mm kalınlık, Ø${K} dairede ${n} adet M${m} deliği (Ø${L})${blind ? '' : `, Ø${od} boru geçişi`}.`,
      en: `EN 1092-1 DN${size} PN16: Ø${D} OD, ${th} mm thick, ${n}x M${m} holes (Ø${L}) on Ø${K}${blind ? '' : `, Ø${od} pipe bore`}.`,
    },
    solid: {
      kind: blind ? 'cylinder' : 'tube',
      params: { diameter: D, ...(blind ? {} : { innerDiameter: od, bore: od }), length: th, depth: th, height: th },
      ...drill(holes, 'top', th),
    },
    materialId: 'steel-s235',
    standards: ['EN 1092-1', 'ISO 7005-1:2011'],
    features: [`DN${size} PN16`, `PCD ${K}`, `${n}x M${m}`],
  };
};

const nema: Builder = (f, as) => {
  const id = Number(f.text.match(/nema\s*-?\s*(\d+)/)?.[1]);
  const size = NEMA[id] ? id : 23;
  if (size !== id) as.add('NEMA 23', 'NEMA 23');
  const [frame, pilot, sq, m] = NEMA[size];
  const c = firstChain(f);
  const w = c[0] >= frame ? c[0] : frame;
  const h = c[1] >= frame ? c[1] : w;
  const th = as.or(f.size.thickness ?? c[2] ?? f.loose[0], 8, 'kalınlık', 'thickness');
  const holes: PlateHole[] = [
    { x: 0, y: 0, d: pilot, type: 'clearance' },
    ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]): PlateHole => ({
      x: (a * sq) / 2, y: (b * sq) / 2, d: clearance(m), metric: m, type: /gecis|clearance|through/.test(f.text) ? 'clearance' : 'counterbore',
    })),
  ];
  return {
    spec: { t: 'plate', w, h, th, holes },
    name: { tr: `NEMA ${size} Motor Plakası ${fmt(w, h, th)} mm`, en: `NEMA ${size} Motor Plate ${fmt(w, h, th)} mm` },
    note: {
      tr: `NEMA ${size}: Ø${pilot} mm merkezleme deliği, ${sq} mm karede 4 adet M${m} deliği.`,
      en: `NEMA ${size}: Ø${pilot} mm pilot bore, 4x M${m} holes on a ${sq} mm square.`,
    },
    solid: { kind: 'plate', params: { width: w, height: h, depth: th, thickness: th, length: th }, ...drill(holes, 'front', th) },
    standards: ['NEMA ICS 16-2001', 'ISO 2768-mK'],
    features: [`NEMA ${size}`, `Ø${pilot} pilot`, `4x M${m}`],
  };
};

const gusset: Builder = (f, as) => {
  const c = firstChain(f);
  const th = as.or(f.size.thickness ?? c[2] ?? f.loose[0], 6, 'kalınlık', 'thickness');
  const w = as.or(c[0] ?? f.size.width ?? f.size.length, 100, 'kenar', 'leg');
  const h = c[1] ?? f.size.height ?? w;
  const snip = r1(Math.min(w, h) * 0.12);
  // Snipped tips weld better than sharp ones
  const outer = [[0, 0], [w, 0], [w, snip], [snip, h], [0, h]].map(([x, y]) => ({ x: r1(x - w / 2), y: r1(y - h / 2) }));
  return {
    spec: { t: 'plate', w, h, th, holes: [], outline: outer },
    name: { tr: `Köşe Takviyesi ${fmt(w, h, th)} mm`, en: `Gusset ${fmt(w, h, th)} mm` },
    note: { tr: `${fmt(w, h)} mm üçgen takviye sacı, ${th} mm, uçları ${snip} mm kesik.`, en: `${fmt(w, h)} mm gusset, ${th} mm thick, ${snip} mm snipped tips.` },
    solid: { kind: 'profile', params: { width: w, height: h, depth: th, extrudeDepth: th, length: th, thickness: th }, outer, solidOp: 'extrude', ...NO_CUTS },
    materialId: 'steel-s235',
    standards: ['ISO 2768-mK'],
    features: [`${fmt(w, h, th)} mm`, 'Üçgen takviye'],
  };
};

const shaft: Builder = (f, as) => {
  const s = f.size;
  // "mil çapı 40" is a bore for a gear, but the part itself here
  const ownDia = /\bmil(?:in)? cap/.test(f.text) && !s.dia && !s.outer ? s.inner : undefined;
  const dias = f.chains.filter((c) => c.dia && c.v.length === 2);
  const c = firstChain(f);
  let steps: { d: number; l: number }[];
  if (dias.length > 1) steps = dias.map((q) => ({ d: q.v[0], l: q.v[1] }));
  else if (c.length >= 3) {
    // "50x40x300": diameters, then the total length
    const ds = c.slice(0, -1);
    as.add(`${ds.length} eşit boyda kademe`, `${ds.length} steps of equal length`);
    steps = ds.map((d) => ({ d, l: r1(c[c.length - 1] / ds.length) }));
  } else {
    const d = as.or(s.dia ?? s.outer ?? ownDia ?? c[0], 30, 'çap', 'diameter');
    steps = [{ d, l: as.or(c[1] ?? s.length ?? s.height ?? f.loose[0], 5 * d, 'boy', 'length') }];
  }
  const L = r1(steps.reduce((k, q) => k + q.l, 0));
  const D = Math.max(...steps.map((q) => q.d));
  const keyed = /kamali|kama kanal|kama yuva|6885|key(?:way|ed)/.test(f.text) && steps.length === 1;
  const key = keyed ? keyFor(D) : undefined;
  const bore = f.centreHole ?? (ownDia ? 0 : s.inner) ?? 0;
  const sizes = steps.length > 1 ? steps.map((q) => `Ø${fmt(q.d, q.l)}`).join(' + ') : `Ø${fmt(D, L)}`;
  const solid: LocalSolid = key
    ? { kind: 'keyway-shaft', params: { diameter: D, length: L, depth: L, height: L, keyWidth: key.b, keyDepth: key.t1 }, ...NO_CUTS }
    : steps.length > 1
      ? { kind: 'profile', solidOp: 'revolve', outer: turnedProfile(steps, bore), params: { width: D, depth: D, height: L, diameter: D, length: L, extrudeDepth: L }, ...NO_CUTS }
      : { kind: bore ? 'tube' : 'cylinder', params: { diameter: D, ...(bore ? { innerDiameter: bore } : {}), length: L, height: L }, ...NO_CUTS };
  return {
    spec: { t: 'turned', steps, bore, key, holes: [] },
    name: {
      tr: `${key ? 'Kamalı Mil' : steps.length > 1 ? 'Kademeli Mil' : 'Mil'} ${sizes} mm`,
      en: `${key ? 'Keyed Shaft' : steps.length > 1 ? 'Stepped Shaft' : 'Shaft'} ${sizes} mm`,
    },
    note: {
      tr: `${sizes} mm${steps.length > 1 ? `, toplam boy ${L} mm` : ''}${key ? `; DIN 6885-1 kama kanalı ${key.b} mm geniş, ${key.t1} mm derin. Kanal modelde boydan boya açılır` : ''}.`,
      en: `${sizes} mm${steps.length > 1 ? `, total length ${L} mm` : ''}${key ? `; DIN 6885-1 keyway ${key.b} mm wide, ${key.t1} mm deep. The model cuts it over the full length` : ''}.`,
    },
    solid,
    materialId: 'steel-4140',
    standards: [...(key ? ['DIN 6885-1:1968 (Paralel Kama)'] : []), 'ISO 286-2:2010 (h6 Tolerans)'],
    features: [sizes, ...(key ? [`Kama ${key.b} mm, t1 ${key.t1} mm`] : [])],
  };
};

const pin: Builder = (f, as) => {
  if (/\bdis[kc]\b/.test(f.text) || f.holes.length) return disc(f, as);
  const d = shaft(f, as);
  const sizes = d.features[0];
  return { ...d, name: { tr: `Silindirik Parça ${sizes} mm`, en: `Round Part ${sizes} mm` }, materialId: 'steel-s235', standards: ['ISO 2768-mK'] };
};

const ring = (trName: string, enName: string, pipe: boolean): Builder => (f, as) => {
  const s = f.size;
  const c = roundChain(f);
  if (pipe && /flansli|flanged|iki uc\w* flans/.test(f.text)) return flangedPipe(f, as);
  const D = as.or(s.outer ?? s.dia ?? c[0], pipe ? 60.3 : 40, 'dış çap', 'outer diameter');
  // Ø60x40x80 = OD x ID x length; Ø100x5 and Ø100x5x500 = OD x wall (x length)
  let wall = s.thickness;
  let inner = s.inner ?? f.centreHole;
  let L = s.length ?? s.height ?? c[2];
  if (c[1] != null) {
    if (c[1] >= D || inner != null || wall != null) L = L ?? c[1];
    else if (c[1] > D * 0.35) inner = c[1];
    else wall = c[1];
  }
  if (inner == null) inner = D - 2 * as.or(wall, pipe ? 3.2 : r1(D * 0.15), 'et kalınlığı', 'wall');
  inner = r1(Math.max(0.5, inner));
  const len = as.or(L ?? f.loose[0], pipe ? 1000 : D, 'boy', 'length');
  const t = r1((D - inner) / 2);
  return {
    spec: { t: 'turned', steps: [{ d: D, l: len }], bore: inner, holes: [] },
    name: { tr: `${trName} Ø${fmt(D)}/Ø${fmt(inner)}x${fmt(len)} mm`, en: `${enName} Ø${fmt(D)}/Ø${fmt(inner)}x${fmt(len)} mm` },
    note: { tr: `Dış çap Ø${D}, iç çap Ø${inner}, et ${t} mm, boy ${len} mm.`, en: `OD Ø${D}, ID Ø${inner}, wall ${t} mm, length ${len} mm.` },
    solid: { kind: 'tube', params: { diameter: D, innerDiameter: inner, wall: t, length: len, height: len }, ...NO_CUTS },
    materialId: pipe ? 'steel-s235' : 'brass-c360',
    standards: [pipe ? 'EN 10220' : 'ISO 4379', 'ISO 2768-mK'],
    features: [`Ø${D}/Ø${inner}`, `${t} mm et`, `${len} mm`],
    issues: inner >= D ? ['İç çap dış çaptan büyük. / The bore is larger than the outside.'] : [],
  };
};

const section: Builder = (f, as): Draft => {
  const s = f.size;
  const t = f.text;
  const c = firstChain(f);
  const code = t.match(/\b(ipe|ipn|npi|hea|heb|upn|npu)\s*-?\s*(\d+)/);
  const length = () => as.or(s.length ?? c[3] ?? (c.length === 3 && c[2] > 12.5 ? c[2] : undefined) ?? f.loose[0], 1000, 'boy', 'length');
  const uShape = /\bu-? ?(?:profil|beam|channel)/.test(t);
  if (code || uShape || /\bi-? ?(?:profil|kiris|beam)|\bputrel/.test(t)) {
    const fam = code ? code[1] : uShape ? 'upn' : 'ipe';
    const rows = /hea/.test(fam) ? HEA_PROFILES : /heb/.test(fam) ? HEB_PROFILES : /u/.test(fam) ? UPN_PROFILES : IPE_PROFILES;
    const nominal = (n: string) => Number(n.match(/\d+/)![0]);
    // "I profil 180 2 metre": a loose number that is a catalogue size
    const at = code ? -1 : f.loose.findIndex((v) => rows.some((q) => nominal(q.name) === v));
    const want = code ? +code[2] : at >= 0 ? f.loose.splice(at, 1)[0] : c[0] || (fam === 'upn' ? 100 : 200);
    const row = rows.reduce((a, b) => (Math.abs(nominal(b.name) - want) < Math.abs(nominal(a.name) - want) ? b : a));
    if ((!code && at < 0) || nominal(row.name) !== want || /ipn|npi/.test(fam)) as.add(`profil ${row.name}`, `section ${row.name}`);
    const L = length();
    const U = rows === UPN_PROFILES;
    const dims = { length: L, depth: L, flangeT: row.tf, webT: row.tw, thickness: row.tw };
    return {
      spec: { t: 'section', shape: U ? 'U' : 'I', h: row.h, b: row.b, tw: row.tw, tf: row.tf, r: row.r, L, label: row.name },
      name: { tr: `${row.name} L=${fmt(L)} mm`, en: `${row.name} L=${fmt(L)} mm` },
      note: {
        tr: `${row.name}: ${fmt(row.h, row.b)} mm, gövde ${row.tw}, flanş ${row.tf} mm; katalog kütlesi ${row.mass} kg/m. Model köşe radyüslerini içermez.`,
        en: `${row.name}: ${fmt(row.h, row.b)} mm, web ${row.tw}, flange ${row.tf} mm; catalogue mass ${row.mass} kg/m. The model leaves out the root radii.`,
      },
      // The channel primitive lies on its web, legs up
      solid: U
        ? { kind: 'U-channel', params: { width: row.h, height: row.b, flangeW: row.h, webH: row.b, ...dims }, ...NO_CUTS }
        : { kind: 'I-beam', params: { width: row.b, height: row.h, flangeW: row.b, webH: row.h, ...dims }, ...NO_CUTS },
      materialId: 'steel-s235',
      standards: ['EN 10365'],
      features: [row.name, `tw ${row.tw}`, `tf ${row.tf}`, `${L} mm`],
    };
  }
  const h = as.or(c[0] ?? s.height, 40, 'yükseklik', 'height');
  const b = c[1] ?? s.width ?? h;
  const wallIn = s.thickness ?? (c[2] != null && c[2] <= 12.5 ? c[2] : undefined);
  const L = length();
  if (/sigma|t-?slot/.test(t)) {
    return {
      spec: { t: 'section', shape: 'SLOT', h, b, tw: 0, tf: 0, r: 0, L, label: `Sigma ${fmt(h, b)}` },
      name: { tr: `Sigma Profil ${fmt(h, b)} L=${fmt(L)} mm`, en: `T-slot Profile ${fmt(h, b)} L=${fmt(L)} mm` },
      note: { tr: `${fmt(h, b)} mm kanallı alüminyum profil, boy ${L} mm.`, en: `${fmt(h, b)} mm T-slot aluminium profile, ${L} mm long.` },
      solid: { kind: 't-slot', params: { width: b, height: h, depth: L, length: L }, ...NO_CUTS },
      materialId: 'al-6061-t6', standards: ['EN 12020-2'], features: [`${fmt(h, b)} mm`, `${L} mm`],
    };
  }
  const T = /\bt-? ?(?:profil|beam|\d)/.test(t);
  if (T || /kosebent|angle|\bl-? ?(?:profil|\d)/.test(t)) {
    const w = as.or(wallIn, Math.max(3, Math.round(h / 10)), 'et kalınlığı', 'wall');
    const label = `${T ? 'T' : 'L'} ${fmt(h, b, w)}`;
    return {
      spec: { t: 'section', shape: T ? 'T' : 'L', h, b, tw: w, tf: w, r: 0, L, label },
      name: { tr: `${T ? 'T Profil' : 'Köşebent'} ${label} L=${fmt(L)} mm`, en: `${T ? 'T Section' : 'Angle'} ${label} L=${fmt(L)} mm` },
      note: { tr: `${label} mm, boy ${L} mm. Model köşe radyüslerini içermez.`, en: `${label} mm, ${L} mm long. The model leaves out the radii.` },
      solid: { kind: T ? 'T-beam' : 'L-bracket', params: { width: b, height: h, length: L, depth: L, flangeW: b, webH: h, flangeT: w, webT: w, thickness: w }, ...NO_CUTS },
      materialId: 'steel-s235', standards: [T ? 'EN 10055' : 'EN 10056-1'], features: [label, `${L} mm`],
    };
  }
  const w = as.or(wallIn, 3, 'et kalınlığı', 'wall');
  const rect = (x: number, y: number): Point2D[] => [{ x: -x / 2, y: -y / 2 }, { x: x / 2, y: -y / 2 }, { x: x / 2, y: y / 2 }, { x: -x / 2, y: y / 2 }];
  const o = isValidSection({ h, b, t: w }) ? sectionOutline({ h, b, t: w }) : { outer: rect(b, h), inner: rect(b - 2 * w, h - 2 * w) };
  const issues: string[] = [];
  if (2 * w >= Math.min(h, b)) issues.push('Et kalınlığı kesite sığmıyor. / The wall does not fit the section.');
  else if (w < 1.5) issues.push(`Et kalınlığı ${w} mm kaynak ve taşıma için çok ince. / A ${w} mm wall is too thin to weld or carry load.`);
  return {
    spec: { t: 'section', shape: 'RHS', h, b, tw: w, tf: w, r: 0, L, label: fmt(h, b, w), outer: o.outer, inner: o.inner },
    name: { tr: `Kutu Profil ${fmt(h, b, w)} L=${fmt(L)} mm`, en: `Hollow Section ${fmt(h, b, w)} L=${fmt(L)} mm` },
    note: { tr: `${fmt(h, b)} mm kutu profil, et ${w} mm, boy ${L} mm.`, en: `${fmt(h, b)} mm hollow section, ${w} mm wall, ${L} mm long.` },
    solid: { kind: 'profile', solidOp: 'extrude', outer: o.outer, inner: o.inner ? [o.inner] : undefined, params: { width: b, height: h, depth: L, length: L, extrudeDepth: L, wall: w }, ...NO_CUTS },
    materialId: 'steel-s235', standards: [readMaterial(t)?.startsWith('al') ? 'EN 755-9' : 'EN 10219-2'], features: [`${fmt(h, b, w)} mm`, `${L} mm`],
    issues,
  };
};

const bracket: Builder = (f, as) => {
  const s = f.size;
  const c = firstChain(f);
  const w = as.or(c[0] ?? s.width ?? f.loose[0], 80, 'taban', 'base');
  const h = c[1] ?? s.height ?? w;
  const thirdIsWall = c[2] != null && c[2] <= Math.min(w, h) / 4 && s.thickness == null;
  const th = as.or(s.thickness ?? (thirdIsWall ? c[2] : c.length ? f.loose[0] : undefined), 8, 'et kalınlığı', 'wall');
  const len = as.or((thirdIsWall ? undefined : c[2]) ?? s.length ?? (c.length ? s.width : undefined), 50, 'derinlik', 'length');
  const holes: Extract<LocalSpec, { t: 'bracket' }>['holes'] = [];
  const items: HoleItem[] = [];
  const cuts: SurfaceCutItem[] = [];
  let label = '';
  for (const q of holeGroups(f, as).slice(0, 1)) {
    label = `${q.n}x ${q.metric ? `M${q.metric}` : `Ø${q.d}`}`;
    for (const [leg, k, size] of [['base', Math.ceil(q.n / 2), w], ['wall', Math.floor(q.n / 2), h]] as const) {
      const e = Math.max(1.5 * q.d, len * 0.2);
      for (let i = 0; i < k; i++) {
        const at = r1(th + (size - th) * 0.55);
        const z = k === 1 ? 0 : r1(-len / 2 + e + ((len - 2 * e) * i) / (k - 1));
        holes.push({ leg, at, z, d: q.d });
        const id = `${leg}${i + 1}`;
        const spot = leg === 'base' ? { face: 'bottom' as const, x: r1(at - w / 2), y: z } : { face: 'left' as const, x: -z, y: r1(at - h / 2) };
        if (isIsoSize(q.metric)) items.push({ id, size: `M${q.metric}`, type: q.type === 'tap' ? 'tap' : 'clearance', ...spot });
        else cuts.push({ id, type: 'circle', diameter: q.d, depth: th, isThroughAll: true, ...spot });
      }
    }
  }
  return {
    spec: { t: 'bracket', w, h, th, len, holes },
    name: { tr: `L Braket ${fmt(w, h, len)} mm, et ${th} mm`, en: `L Bracket ${fmt(w, h, len)} mm, ${th} mm wall` },
    note: {
      tr: `${fmt(w, h)} mm kollar, ${len} mm genişlik, ${th} mm et${label ? `; ${label} delik iki kola dağıtıldı` : ', deliksiz'}.`,
      en: `${fmt(w, h)} mm legs, ${len} mm wide, ${th} mm wall${label ? `; ${label} holes shared by the two legs` : ', no holes'}.`,
    },
    solid: { kind: 'L-bracket', params: { width: w, height: h, length: len, depth: len, thickness: th, flangeW: w, webH: h, flangeT: th, webT: th }, holes: items, cuts },
    standards: ['DIN 1028:1994', 'ISO 2768-mK'],
    features: [`${fmt(w, h, len)} mm`, `${th} mm et`, ...(label ? [label] : [])],
  };
};

const gear: Builder = (f, as) => {
  const g = readGear(f);
  if (!(g.m > 0)) as.add('modül 2', 'module 2');
  if (!(g.z >= 6)) as.add('diş sayısı 24', '24 teeth');
  const m = g.m > 0 ? g.m : 2;
  const z = g.z >= 6 ? g.z : 24;
  const b = as.or(f.size.width ?? f.size.thickness ?? f.size.length ?? f.loose.find((v) => v !== z && v !== m), 10 * m, 'diş genişliği', 'face width');
  const bore = as.or(f.centreHole ?? f.size.inner ?? f.holes[0]?.dia, Math.max(6, Math.round((m * z * 0.28) / 2) * 2), 'mil deliği', 'bore');
  if (/helis|konik|sonsuz|helical|bevel|worm/.test(f.text)) as.add('yerel üretici yalnız düz dişli çizer', 'the local generator draws spur gears only');
  return {
    spec: { t: 'gear', m, z, b, bore },
    name: { tr: `Düz Dişli m${m} z${z}`, en: `Spur Gear m${m} z${z}` },
    note: {
      tr: `Modül ${m}, ${z} diş: bölüm dairesi Ø${r1(m * z)}, diş üstü Ø${r1(m * (z + 2))}, genişlik ${b} mm, delik Ø${bore}.${z < 17 ? ' 17 dişten az: profil kaydırma olmadan alt kesilme olur.' : ''}`,
      en: `Module ${m}, ${z} teeth: pitch Ø${r1(m * z)}, tip Ø${r1(m * (z + 2))}, face ${b} mm, bore Ø${bore}.${z < 17 ? ' Fewer than 17 teeth: undercut without profile shift.' : ''}`,
    },
    solid: { kind: 'gear-blank', params: { teeth: z, module: m, depth: b, faceWidth: b, length: b, bore, boreDiameter: bore, diameter: r1(m * (z + 2)), hasKeyway: /kama|key/.test(f.text) }, ...NO_CUTS },
    materialId: 'steel-4140',
    standards: ['ISO 53:1998 (Temel Profil)', 'ISO 54'],
    features: [`m = ${m}`, `z = ${z}`, `b = ${b} mm`, `Ø${bore} delik`],
    issues: bore >= m * (z - 4.5) ? ['Mil deliği diş dibine çok yakın. / The bore is too close to the tooth root.'] : [],
  };
};

const pulley: Builder = (f, as) => {
  const c = roundChain(f);
  const datum = as.or(f.size.dia ?? f.size.outer ?? c[0], 125, 'kasnak çapı', 'datum diameter');
  const named = f.text.match(/\b(spz|spa|spb)\b/)?.[1]?.toUpperCase() as keyof typeof V_GROOVES | undefined;
  const groove = named ?? (datum < 90 ? 'SPZ' : datum < 160 ? 'SPA' : 'SPB');
  if (!named) as.add(`kanal profili ${groove}`, `groove ${groove}`);
  const g = V_GROOVES[groove];
  const wWant = f.size.width ?? f.size.thickness ?? c[1] ?? f.loose[0];
  let n = Number(f.text.match(/(\d+)\s*(?:kanal|yiv|groove)/)?.[1]) || 0;
  if (!n) {
    n = wWant ? Math.max(1, Math.floor((wWant - 2 * g.f) / g.e) + 1) : 1;
    as.add(`${n} kanal`, `${n} groove${n > 1 ? 's' : ''}`);
  }
  const width = Math.max(wWant ?? 0, (n - 1) * g.e + 2 * g.f);
  const bore = as.or(f.centreHole ?? f.size.inner ?? f.holes[0]?.dia, Math.max(12, Math.round((datum * 0.2) / 2) * 2), 'mil deliği', 'bore');
  const outer = r1(datum + 2 * g.c);
  const R = outer / 2;
  const depth = g.c + g.h;
  const half = ((datum <= g.small ? 34 : 38) / 2) * (Math.PI / 180);
  const bottom = Math.max(1, g.b1 / 2 - depth * Math.tan(half));
  const y0 = (width - (n - 1) * g.e) / 2;
  const profile: Point2D[] = [{ x: bore / 2, y: 0 }, { x: R, y: 0 }];
  for (let i = 0; i < n; i++) {
    const y = y0 + i * g.e;
    profile.push({ x: R, y: y - g.b1 / 2 }, { x: R - depth, y: y - bottom }, { x: R - depth, y: y + bottom }, { x: R, y: y + g.b1 / 2 });
  }
  profile.push({ x: R, y: width }, { x: bore / 2, y: width }, { x: bore / 2, y: 0 });
  return {
    spec: { t: 'pulley', datum, outer, width, bore, profile, groove: `${n}x ${groove}` },
    name: { tr: `V Kasnak Ø${fmt(datum)}, ${n} kanal ${groove}`, en: `V Pulley Ø${fmt(datum)}, ${n}x ${groove}` },
    note: {
      tr: `DIN 2211 ${groove}: hesap çapı Ø${datum}, dış çap Ø${outer}, ${n} kanal, genişlik ${r1(width)} mm, delik Ø${bore}.`,
      en: `DIN 2211 ${groove}: datum Ø${datum}, OD Ø${outer}, ${n} groove(s), ${r1(width)} mm wide, bore Ø${bore}.`,
    },
    solid: { kind: 'profile', solidOp: 'revolve', outer: profile, params: { width: outer, depth: outer, height: width, length: width, diameter: outer, extrudeDepth: width }, ...NO_CUTS },
    standards: ['DIN 2211-1', 'ISO 4183'],
    features: [`Ø${datum}`, `${n}x ${groove}`, `Ø${bore} delik`],
    issues: R - depth - bore / 2 < 4 ? ['Kanal dibi ile mil deliği arasında yeterli et yok. / Too little material between groove and bore.'] : [],
  };
};

const bolt: Builder = (f, as) => {
  const m = f.metric?.m ?? f.holes[0]?.metric ?? 10;
  if (!f.metric && !f.holes[0]?.metric) as.add('M10', 'M10');
  const L = as.or(f.metric?.length ?? f.size.length ?? f.loose[0], 4 * m, 'boy', 'length');
  const head = /havsa|countersunk|7991|10642/.test(f.text) ? 'countersunk' : /imbus|912|socket|4762/.test(f.text) ? 'socket' : 'hex';
  const g = getFastenerGeometry(`M${m}`);
  // ISO 4762: dk = 1.5 d, k = d; ISO 10642: dk = 2.24 d, k = 0.55 d
  const [s, k] = head === 'hex' ? [g.s, g.k] : head === 'socket' ? [r1(m * 1.5), m] : [r1(m * 2.24), r1(m * 0.55)];
  const nameTr = { hex: 'Altıköşe', socket: 'İmbus', countersunk: 'Havşa Başlı' }[head];
  const nameEn = { hex: 'Hex', socket: 'Socket Head', countersunk: 'Countersunk' }[head];
  const std = { hex: 'ISO 4017 / DIN 933', socket: 'ISO 4762 / DIN 912', countersunk: 'ISO 10642' }[head];
  return {
    spec: { t: 'bolt', m, L, s, k, head },
    name: { tr: `${nameTr} Cıvata M${fmt(m, L)}`, en: `${nameEn} Bolt M${fmt(m, L)}` },
    note: { tr: `M${fmt(m, L)} cıvata, baş ${head === 'hex' ? 'anahtar ağzı' : 'çapı'} ${s} mm, baş yüksekliği ${k} mm.`, en: `M${fmt(m, L)} bolt, head ${head === 'hex' ? 'across flats' : 'diameter'} ${s} mm, head height ${k} mm.` },
    solid: { kind: 'hex-bolt', params: { diameter: m, nominalDiameter: m, length: L, headHeight: k, headSize: s, ...(head === 'hex' ? {} : { boltType: head === 'socket' ? 'socket_cap' : 'countersunk', headDiameter: s }) }, ...NO_CUTS },
    materialId: 'steel-s235',
    standards: [std],
    features: [`M${fmt(m, L)}`, head === 'hex' ? `AA ${s}` : `${nameTr}`],
  };
};

const nut: Builder = (f, as) => {
  const m = f.metric?.m ?? 10;
  if (!f.metric) as.add('M10', 'M10');
  const row = NUT_DIMENSIONS.find((q) => q.size === `M${m}`);
  const s = row?.width ?? getFastenerGeometry(`M${m}`).s;
  const h = row?.height ?? r1(0.85 * m);
  return {
    spec: { t: 'nut', m, s, h },
    name: { tr: `Altıköşe Somun M${m}`, en: `Hex Nut M${m}` },
    note: { tr: `M${m} somun, anahtar ağzı ${s} mm, yükseklik ${h} mm.`, en: `M${m} nut, ${s} mm across flats, ${h} mm high.` },
    solid: { kind: 'hex-nut', params: { nominalDiameter: m, innerDiameter: m, headSize: s, depth: h, height: h }, ...NO_CUTS },
    materialId: 'steel-s235', standards: ['ISO 4032 / DIN 934'], features: [`M${m}`, `AA ${s}`],
  };
};

const washer: Builder = (f, as) => {
  const c = roundChain(f);
  const custom = f.size.outer ?? f.size.dia ?? c[0];
  let m = f.metric?.m;
  if (!custom && !WASHERS[m ?? 0]) {
    as.add('M10', 'M10');
    m = 10;
  }
  const row = m ? WASHERS[m] : undefined;
  const [d1, d2, h] = row ?? [f.size.inner ?? f.centreHole ?? c[1] ?? r1(custom! / 2), custom!, as.or(f.size.thickness ?? c[2] ?? f.loose[0], 2, 'kalınlık', 'thickness')];
  const label = row ? `M${m}` : `Ø${fmt(d2)}/Ø${fmt(d1)}`;
  return {
    spec: { t: 'turned', steps: [{ d: d2, l: h }], bore: d1, holes: [] },
    name: { tr: `Rondela ${label}`, en: `Washer ${label}` },
    note: { tr: `İç Ø${d1}, dış Ø${d2}, kalınlık ${h} mm.`, en: `ID Ø${d1}, OD Ø${d2}, ${h} mm thick.` },
    solid: { kind: 'washer', params: { diameter: d2, innerDiameter: d1, length: h, depth: h }, ...NO_CUTS },
    materialId: 'steel-s235', standards: [row ? 'ISO 7089 / DIN 125' : 'ISO 2768-mK'], features: [label, `${h} mm`],
  };
};

const bearing: Builder = (f, as) => {
  const code = f.text.match(/\b(6[023]\d{2}|nu2\d{2}|302\d{2}|222\d{2})/)?.[1]?.toUpperCase();
  const row = code ? BEARING_DATABASE.find((b) => b.code.replace(/E$/, '') === code) : undefined;
  const s = f.size;
  let spec: { d: number; D: number; B: number; code: string };
  if (row) spec = row;
  else if (s.inner && s.outer) {
    const B = s.width ?? s.thickness ?? f.loose[0];
    const match = BEARING_DATABASE.find((b) => b.d === s.inner && b.D === s.outer && (!B || Math.abs(b.B - B) < 0.5));
    spec = { d: s.inner, D: s.outer, B: match?.B ?? as.or(B, 15, 'genişlik', 'width'), code: match?.code ?? '' };
  } else {
    spec = nearestBearing(s.inner ?? s.dia ?? f.centreHole ?? 25);
    as.add(code ? `${code} tabloda yok, ${spec.code}` : `rulman ${spec.code}`, code ? `${code} is not in the table; ${spec.code}` : `bearing ${spec.code}`);
  }
  const { d, D, B } = spec;
  const label = [spec.code, fmt(d, D, B)].filter(Boolean).join(' ');
  return {
    spec: { t: 'bearing', d, D, B, code: spec.code },
    name: { tr: `Rulman ${label} mm`, en: `Bearing ${label} mm` },
    note: { tr: `İç çap ${d}, dış çap ${D}, genişlik ${B} mm.`, en: `Bore ${d}, OD ${D}, width ${B} mm.` },
    solid: { kind: 'bearing-race', params: { diameter: D, outerDiameter: D, innerDiameter: d, depth: B, width: B }, ...NO_CUTS },
    materialId: 'steel-4140', standards: ['ISO 15'], features: [spec.code || 'Rulman', fmt(d, D, B)],
  };
};

const enclosure: Builder = (f, as) => {
  const c = firstChain(f);
  const w = as.or(c[0] ?? f.size.width ?? f.size.length, 120, 'genişlik', 'width');
  const h = as.or(c[1] ?? f.size.height, 80, 'yükseklik', 'height');
  const d = as.or(c[2], 45, 'derinlik', 'depth');
  const wall = as.or(f.size.thickness, 3, 'et kalınlığı', 'wall');
  // The open side is the front (+Z)
  const cuts: SurfaceCutItem[] = [{ id: 'cavity', type: 'rect', face: 'front', x: 0, y: 0, width: r1(w - 2 * wall), length: r1(h - 2 * wall), depth: r1(d - wall), isThroughAll: false }];
  const i = wall + 6;
  return {
    spec: { t: 'enclosure', w, h, d, wall },
    name: { tr: `Muhafaza Kutusu ${fmt(w, h, d)} mm`, en: `Enclosure ${fmt(w, h, d)} mm` },
    note: { tr: `Önü açık kutu, et ${wall} mm, tabanda 4x M3 montaj deliği. Kapak modelde yok.`, en: `Open-front box, ${wall} mm wall, 4x M3 mounting holes in the back. The lid is not modelled.` },
    solid: {
      kind: 'box', params: { width: w, height: h, depth: d, length: d, wall }, cuts,
      holes: [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b], k) => ({ id: `fix${k + 1}`, size: 'M3', x: r1(a * (w / 2 - i)), y: r1(b * (h / 2 - i)), type: 'clearance' as const, face: 'back' as const })),
    },
    standards: ['ISO 2768-mK'], features: [`${fmt(w, h, d)} mm`, `${wall} mm et`],
  };
};

const block: Builder = (f, as) => {
  const c = firstChain(f);
  const w = as.or(c[0] ?? f.size.width ?? f.size.length ?? f.loose[0], 50, 'genişlik', 'width');
  const cube = /\bkup\b|cube/.test(f.text);
  const h = c[1] ?? f.size.height ?? (cube ? w : as.or(undefined, w, 'yükseklik', 'height'));
  const d = c[2] ?? f.size.thickness ?? (cube ? w : as.or(undefined, w, 'derinlik', 'depth'));
  const issues: string[] = [];
  const holes = plateHoles(f, w, h, as, issues);
  const label = holesLabel(holes);
  return {
    spec: { t: 'plate', w, h, th: d, holes },
    name: { tr: `Blok ${fmt(w, h, d)} mm`, en: `Block ${fmt(w, h, d)} mm` },
    note: { tr: `${fmt(w, h, d)} mm dolu blok${label ? `, ${label}` : ''}.`, en: `${fmt(w, h, d)} mm solid block${label ? `, ${label}` : ''}.` },
    solid: { kind: 'box', params: { width: w, height: h, depth: d, length: d }, ...drill(holes, 'front', d) },
    standards: ['ISO 2768-mK'], features: [`${fmt(w, h, d)} mm`], issues,
  };
};

const keyBar: Builder = (f, as) => {
  const c = firstChain(f);
  const b = as.or(c[0] ?? f.size.width, 8, 'genişlik', 'width');
  const h = as.or(c[1] ?? f.size.height, r1(Math.max(b * 0.65, Math.min(b, 7))), 'yükseklik', 'height');
  const L = as.or(c[2] ?? f.size.length ?? f.loose[0], 5 * b, 'boy', 'length');
  return {
    spec: { t: 'plate', w: L, h: b, th: h, holes: [] },
    name: { tr: `Paralel Kama ${fmt(b, h, L)} mm`, en: `Parallel Key ${fmt(b, h, L)} mm` },
    note: { tr: `DIN 6885 B formu (düz uçlu), ${fmt(b, h, L)} mm.`, en: `DIN 6885 form B (square ends), ${fmt(b, h, L)} mm.` },
    solid: { kind: 'box', params: { width: L, height: b, depth: h, length: h }, ...NO_CUTS },
    materialId: 'steel-s235', standards: ['DIN 6885-1:1968 (Paralel Kama)'], features: [fmt(b, h, L)],
  };
};

/** Compression spring. Rate R = G d^4 / (8 D^3 n), EN 13906-1, G = 81500 MPa for EN 10270-1 wire. */
const spring: Builder = (f, as) => {
  const c = roundChain(f);
  const t = f.text;
  const wire = as.or(Number(t.match(/(?:tel|wire)\s*(?:cap\w*|dia\w*)?\s*ø?\s*(\d+(?:\.\d+)?)/)?.[1] ?? t.match(/ø?\s*(\d+(?:\.\d+)?)\s*mm\s*(?:tel|wire)/)?.[1]) || f.size.thickness || (c.length > 2 ? c[1] : undefined), 2, 'tel çapı', 'wire');
  const big = [f.size.outer, c[0], f.size.dia].find((v) => v != null && v > 2 * wire);
  const De = as.or(big, 10 * wire, 'dış çap', 'outer diameter');
  const L = as.or(f.size.length ?? f.size.height ?? (c.length > 2 ? c[2] : c[1]) ?? f.loose.find((v) => v !== wire && v !== De), 30 * wire, 'serbest boy', 'free length');
  let n = Number(t.match(/(\d+(?:\.\d+)?)\s*(?:aktif )?(?:sarim|coil|turn)/)?.[1]) || 0;
  if (!n) {
    n = Math.max(3, Math.round((L - wire) / (3 * wire)));
    as.add(`${n} sarım`, `${n} coils`);
  }
  const D = r1(De - wire);
  const pitch = (L - wire) / n;
  const rate = (81500 * wire ** 4) / (8 * D ** 3 * n);
  const outer = Array.from({ length: 12 }, (_, i) => ({ x: (wire / 2) * Math.cos((i * Math.PI) / 6), y: (wire / 2) * Math.sin((i * Math.PI) / 6) }));
  const issues: string[] = [];
  if (pitch < wire * 1.05) issues.push('Sarımlar birbirine değiyor: boyu artırın veya sarımı azaltın. / The coils touch: make it longer or use fewer coils.');
  if (D / wire < 4 || D / wire > 20) issues.push(`Sarım oranı D/d = ${r1(D / wire)}; EN 13906-1 için 4-20 arası olmalı. / Spring index D/d = ${r1(D / wire)}; EN 13906-1 covers 4 to 20.`);
  return {
    spec: { t: 'spring', D, wire, L, turns: n },
    name: { tr: `Basma Yayı Ø${fmt(De)} tel ${wire} L=${fmt(L)} mm`, en: `Compression Spring Ø${fmt(De)} wire ${wire} L=${fmt(L)} mm` },
    note: {
      tr: `Ortalama çap ${D} mm, ${n} aktif sarım, hesaplanan yay katsayısı ${r1(rate)} N/mm (EN 13906-1, yay çeliği). Uçlar taşlanmamış çizildi.`,
      en: `Mean diameter ${D} mm, ${n} active coils, calculated rate ${r1(rate)} N/mm (EN 13906-1, spring steel). Ends are drawn open.`,
    },
    solid: { kind: 'profile', solidOp: 'helix', outer, params: { width: De, depth: De, height: L, length: L, extrudeDepth: L, helixPitch: pitch, helixTurns: n, helixRadius: D / 2, wall: wire }, ...NO_CUTS },
    materialId: 'steel-s235', standards: ['EN 13906-1'], features: [`Ø${De}`, `tel ${wire}`, `${r1(rate)} N/mm`], issues,
  };
};

const hexbar: Builder = (f, as) => {
  const c = firstChain(f);
  const s = as.or(c[0] ?? f.size.dia ?? f.size.width ?? f.loose[0], 24, 'anahtar ağzı', 'across flats');
  const L = as.or(c[1] ?? f.size.length ?? f.loose.find((v) => v !== s), 4 * s, 'boy', 'length');
  return {
    spec: { t: 'hexbar', s, L },
    name: { tr: `Altıgen Çubuk AA${fmt(s)}x${fmt(L)} mm`, en: `Hex Bar ${fmt(s)} AF x ${fmt(L)} mm` },
    note: { tr: `Anahtar ağzı ${s} mm, boy ${L} mm.`, en: `${s} mm across flats, ${L} mm long.` },
    // The primitive is sized over its corners
    solid: { kind: 'hex-prism', params: { diameter: Number((s / Math.cos(Math.PI / 6)).toFixed(3)), length: L, height: L }, ...NO_CUTS },
    materialId: 'steel-s235', standards: ['ISO 2768-mK'], features: [`AA ${s}`, `${L} mm`],
  };
};

const sphere: Builder = (f, as) => {
  const d = as.or(f.size.dia ?? f.size.outer ?? f.loose[0], 50, 'çap', 'diameter');
  return {
    spec: { t: 'sphere', d }, name: { tr: `Küre Ø${fmt(d)} mm`, en: `Sphere Ø${fmt(d)} mm` }, note: { tr: `Ø${d} mm küre.`, en: `Ø${d} mm sphere.` },
    solid: { kind: 'sphere', params: { diameter: d, width: d, height: d, depth: d }, ...NO_CUTS }, standards: ['ISO 2768-mK'], features: [`Ø${d}`],
  };
};

const cone: Builder = (f, as) => {
  const c = roundChain(f);
  const d = as.or(f.size.dia ?? f.size.outer ?? c[0], 60, 'taban çapı', 'base diameter');
  const h = as.or(f.size.height ?? f.size.length ?? c[1] ?? f.loose[0], 80, 'yükseklik', 'height');
  return {
    spec: { t: 'cone', d, h }, name: { tr: `Koni Ø${fmt(d, h)} mm`, en: `Cone Ø${fmt(d, h)} mm` }, note: { tr: `Taban Ø${d}, yükseklik ${h} mm.`, en: `Base Ø${d}, height ${h} mm.` },
    solid: { kind: 'cone', params: { diameter: d, length: h, height: h }, ...NO_CUTS }, standards: ['ISO 2768-mK'], features: [`Ø${d}`, `${h} mm`],
  };
};

const torus: Builder = (f, as) => {
  const c = roundChain(f);
  const inner = as.or(f.size.inner ?? c[0] ?? f.size.dia, 50, 'iç çap', 'inner diameter');
  const cord = as.or(f.size.thickness ?? c[1] ?? f.loose[0], 3, 'kord çapı', 'cord');
  return {
    spec: { t: 'torus', inner, cord }, name: { tr: `O-Ring ${fmt(inner, cord)} mm`, en: `O-Ring ${fmt(inner, cord)} mm` }, note: { tr: `İç çap ${inner} mm, kord ${cord} mm. Malzeme listesinde kauçuk olmadığı için kütle geçerli değildir.`, en: `ID ${inner} mm, cord ${cord} mm. The material list has no rubber, so the mass is not valid.` },
    solid: { kind: 'torus', params: { diameter: r1(inner + cord), tube: cord }, ...NO_CUTS }, standards: ['ISO 3601-1'], features: [fmt(inner, cord)],
  };
};

const vase: Builder = (f, as) => {
  const H = as.or(f.size.height ?? f.loose[0], 250, 'yükseklik', 'height');
  const R = as.or(f.size.dia ?? f.size.width, r1(H * 0.48), 'çap', 'diameter') / 2;
  const wall = Math.max(2, r1(R * 0.05));
  const side = Array.from({ length: 17 }, (_, i) => {
    const t = i / 16;
    return { x: r1(R * (0.6 + 0.4 * Math.sin(Math.PI * t * 1.15))), y: r1(H * t) };
  });
  const profile = [{ x: 0, y: 0 }, ...side, ...side.slice(1).reverse().map((p) => ({ x: r1(p.x - wall), y: p.y })), { x: 0, y: side[1].y }];
  return {
    spec: { t: 'vase', profile }, name: { tr: `Vazo Ø${fmt(2 * R)}x${fmt(H)} mm`, en: `Vase Ø${fmt(2 * R)}x${fmt(H)} mm` }, note: { tr: `Döndürme gövde, et ${wall} mm.`, en: `Revolved body, ${wall} mm wall.` },
    solid: { kind: 'profile', solidOp: 'revolve', outer: profile, params: { width: 2 * R, depth: 2 * R, height: H, length: H, extrudeDepth: H }, ...NO_CUTS }, standards: ['ISO 2768-mK'], features: ['Döndürme gövde'],
  };
};

const BUILDERS: Record<string, Builder> = {
  plate, flange, nema, gusset, shaft, section, bracket, gear, pulley, bolt, nut, washer, bearing, enclosure, block, hexbar, pin,
  sphere, cone, torus, vase, gearbox, pillow, coupling, tank, hinge, table, shelf,
  'cylinder-unit': cylinderUnit, key: keyBar, spring, ring: disc,
  bush: ring('Burç', 'Bush', false),
  pipe: ring('Boru', 'Pipe', true),
};

/** Part the local library can build from this text, or null when it knows no such part. */
export function readLocalPart(prompt: string): LocalPart | null {
  const f = readPrompt(prompt);
  const named = readPartNoun(f.text);
  // Without a part name, two or three sizes still describe a plate
  if (!named && !f.chains.some((c) => c.v.length >= 2)) return null;
  const noun = named?.noun ?? 'plate';
  // Toothed-belt pulleys and sprockets need their own tooth forms
  if ((noun === 'pulley' || noun === 'gear') && /triger|timing|zincir|sprocket|\bhtd\b/.test(f.text)) return null;
  // Several line parts on one shaft form an assembly
  const line = new Set(named?.all.filter((n) => ['shaft', 'gear', 'bearing', 'pillow'].includes(n)));
  const onShaft = noun !== 'gearbox' && line.size >= 2 && line.has('shaft') && /uzerin|\bve\b|\band\b|\bwith\b|yatakli/.test(f.text);
  const as = new Assumptions();
  const d = (onShaft ? shaftLine : BUILDERS[noun])(f, as);
  // "sac" and "lama" are steel stock unless the text says otherwise
  const asked = readMaterial(prompt) ?? (!d.materialId && /\bsac|\blama\b|sheet/.test(f.text) ? 'steel-s235' : undefined);
  if (!asked && !d.materialId) as.add('malzeme Al 6061-T6', 'material Al 6061-T6');
  return { ...d, noun, materialId: asked ?? d.materialId ?? 'al-6061-t6', issues: d.issues ?? [], assumed: as.list };
}
