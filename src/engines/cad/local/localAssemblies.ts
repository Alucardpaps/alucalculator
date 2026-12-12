/**
 * Assemblies of the local part library.
 *
 * Catalogue parts (ISO 15 bearings, ISO 3228 units, EN 1092-1 flanges, DIN 6885
 * keys) placed by simple layout rules. Tier: heuristic. Gear, shaft, bearing,
 * pressure and buckling strength are not checked; every note says so.
 */

import type { HoleItem } from '@/design-studio/holeStandards';
import type { DesignPart } from '@/design-studio/designStore';
import { BEARING_DATABASE } from '@/data/bearingStandards';
import { UCP_PILLOW_CATALOG } from '@/cad/blocks/dynamic/definitions/pillowBlockBearing';
import type { PromptFacts } from './promptReader';
import {
  ALONG_Z, BRIGHT, DARK, fmt, keyFor, makePart as part, NO_CUTS, onCircle, PN16, r1, RODS, STEEL,
  type Assumptions, type Bi, type Builder, type Draft,
} from './localPartBase';

const WOOD = '#d4b896';

const firstChain = (f: PromptFacts) => f.chains[0]?.v || [];
const roundChain = (f: PromptFacts) => f.chains.find((c) => c.dia)?.v;

const assembly = (name: Bi, note: Bi, parts: DesignPart[], standards: string[], features: string[], materialId = 'steel-s235'): Draft => ({
  spec: { t: 'assembly' }, name, note, parts, standards, features, materialId,
  mixedMaterials: parts.some((p) => p.color === WOOD),
  solid: { kind: 'box', params: {}, ...NO_CUTS },
});

export const nearestBearing = (d: number, series = '62') =>
  BEARING_DATABASE.filter((b) => b.series === series).reduce((a, b) => (Math.abs(b.d - d) < Math.abs(a.d - d) ? b : a));

export const readGear = (f: PromptFacts) => {
  const modText = f.text.match(/(?:modul|module)\s*(\d+(?:\.\d+)?)|(\d+(?:\.\d+)?)\s*(?:modul|module)/);
  return {
    z: f.size.teeth ?? Number(f.text.match(/\bz\s*=?\s*(\d+)/)?.[1] ?? f.text.match(/(\d+)\s*(?:dis|disli|teeth|tooth)\b/)?.[1]),
    m: f.size.module ?? f.metric?.m ?? Number(modText?.[1] ?? modText?.[2]),
  };
};

/** Meshing spur pair on two keyed shafts between bearing plates. */
export const gearbox: Builder = (f, as) => {
  const g = readGear(f);
  const q = f.text.match(/(\d+(?:\.\d+)?)\s*:\s*(\d+(?:\.\d+)?)/);
  const word = f.text.match(/(?:oran\w*|cevrim\w*|ratio|\bi\s*=)\s*(\d+(?:\.\d+)?)/);
  const asked = q ? Math.max(+q[1], +q[2]) / Math.min(+q[1], +q[2]) : word ? +word[1] : undefined;
  if (!asked) as.add('çevrim oranı 3', 'ratio 3');
  // One spur stage is practical up to about 6
  const ratio = Math.min(8, Math.max(1, asked || 3));
  if (asked && asked > 8) as.add(`tek kademe için oran ${ratio} ile sınırlandı (istenen ${r1(asked)})`, `ratio limited to ${ratio} for one stage (asked ${r1(asked)})`);
  if (!(g.m > 0)) as.add('modül 2', 'module 2');
  if (!(g.z >= 12)) as.add('pinyon 20 diş', 'pinion 20 teeth');
  const m = g.m > 0 ? g.m : 2;
  const z1 = g.z >= 12 ? g.z : 20;
  const z2 = Math.round(z1 * ratio);
  const a = (m * (z1 + z2)) / 2;
  const b = as.or(f.size.width, 10 * m, 'diş genişliği', 'face width');
  // Bores by proportion; both outer rings must fit on the centre distance
  let b1 = nearestBearing(Math.min(m * z1 * 0.45, 40));
  let b2 = nearestBearing(Math.min(Math.max(b1.d * 1.3, 20), 40));
  while ((b1.D + b2.D) / 2 + 4 > a && b2.d > 10) {
    if (b1.d >= b2.d) b1 = nearestBearing(b1.d - 4);
    else b2 = nearestBearing(b2.d - 4);
    if (b1.d <= 10 && b2.d <= 10) break;
  }
  as.add(`miller Ø${b1.d} ve Ø${b2.d}`, `shafts Ø${b1.d} and Ø${b2.d}`);
  const th = Math.ceil(Math.max(b1.B, b2.B));
  const clear = 10;
  const inside = b + 2 * clear;
  const tip = (z: number) => (m * (z + 2)) / 2;
  const foot = 12;
  const y = foot + Math.max(tip(z2), b2.D / 2 + 10) + clear;
  const [x1, x2] = [-a / 2, a / 2];
  const left = x1 - Math.max(tip(z1), b1.D / 2) - 12;
  const right = x2 + Math.max(tip(z2), b2.D / 2) + 12;
  const W = r1(right - left);
  const H = r1(y - foot + Math.max(b1.D, b2.D) / 2 + 14);
  const cx = (left + right) / 2;
  const wallY = foot + H / 2;
  const L = inside + 2 * th;
  const bores = ([[x1, b1.D], [x2, b2.D]] as const).map(([x, d], i) => ({
    id: `seat${i}`, type: 'circle' as const, face: 'front' as const, x: r1(x - cx), y: r1(y - wallY), diameter: d, depth: th, isThroughAll: true,
  }));
  const [k1, k2] = [keyFor(b1.d), keyFor(b2.d)];
  const parts: DesignPart[] = [
    part('Taban plakası', 'box', { width: W, height: foot, depth: L }, [cx, foot / 2, 0], DARK),
    ...[-1, 1].map((s) => part(s < 0 ? 'Arka yatak plakası' : 'Ön yatak plakası', 'plate', { width: W, height: H, depth: th }, [cx, wallY, (s * (inside + th)) / 2], STEEL, { cuts: bores.map((c) => ({ ...c })) })),
    part(`Giriş mili Ø${b1.d}`, 'keyway-shaft', { diameter: b1.d, length: L + 50, keyWidth: k1.b, keyDepth: k1.t1 }, [x1, y, 25], BRIGHT),
    part(`Çıkış mili Ø${b2.d}`, 'keyway-shaft', { diameter: b2.d, length: L + 60, keyWidth: k2.b, keyDepth: k2.t1 }, [x2, y, -30], BRIGHT),
    part(`Pinyon z${z1} m${m}`, 'gear-blank', { module: m, teeth: z1, depth: b, bore: b1.d, hasKeyway: false }, [x1, y, 0], '#a855f7', ALONG_Z),
    // A tooth of the pinion points at the wheel, so the wheel must show a gap there
    part(`Çark z${z2} m${m}`, 'gear-blank', { module: m, teeth: z2, depth: b, bore: b2.d, hasKeyway: false }, [x2, y, 0], '#38bdf8', { rotation: { x: 90, y: z2 % 2 === 0 ? 180 / z2 : 0, z: 0 } }),
    ...[-1, 1].flatMap((s) => ([[x1, b1], [x2, b2]] as const).map(([x, br]) =>
      part(`Rulman ${br.code}`, 'bearing-race', { diameter: br.D, innerDiameter: br.d, depth: br.B }, [x, y, (s * (inside + th)) / 2], '#94a3b8', ALONG_Z))),
  ];
  const i = Number((z2 / z1).toFixed(2));
  return assembly(
    { tr: `Tek Kademe Dişli Kutusu i=${i}`, en: `Single-stage Gearbox i=${i}` },
    {
      tr: `Modül ${m}, z${z1}/z${z2}, eksen aralığı ${r1(a)} mm, rulmanlar ${b1.code} ve ${b2.code}. Yerleşim önerisidir: diş, mil ve rulman mukavemeti hesaplanmadı; üst kapak ve keçeler yok.`,
      en: `Module ${m}, z${z1}/z${z2}, centre distance ${r1(a)} mm, bearings ${b1.code} and ${b2.code}. Layout proposal: gear, shaft and bearing strength not checked; no top cover or seals.`,
    },
    parts, ['ISO 53:1998 (Temel Profil)', 'ISO 15', 'DIN 6885-1'], [`i = ${i}`, `a = ${r1(a)} mm`, `${parts.length} parça`], 'steel-4140'
  );
};

type Ucp = (typeof UCP_PILLOW_CATALOG)[string];
const nearestUcp = (d: number): Ucp => Object.values(UCP_PILLOW_CATALOG).reduce((a, b) => (Math.abs(b.d - d) < Math.abs(a.d - d) ? b : a));

/** Pillow block around a Z-axis shaft, its foot standing on `at`. */
function pillowParts(p: Ucp, at: [number, number, number]): DesignPart[] {
  const b = BEARING_DATABASE.find((q) => q.series === '62' && q.d === p.d);
  const D = b?.D ?? r1(p.d * 1.85);
  const B = b?.B ?? r1(p.Bi * 0.45);
  const R = p.H2 - p.H;
  const depth = r1(p.A * 0.7);
  const y = at[1] + p.H;
  // The housing ring is cut off where the foot begins
  const neck = p.H - R - p.H1;
  return [
    part(`${p.code} taban`, 'box', { width: p.L, height: p.H1, depth: p.A }, [at[0], at[1] + p.H1 / 2, at[2]], STEEL, {
      holes: [-1, 1].map((s) => ({ id: `foot${s}`, size: p.boltSize, x: (s * p.J) / 2, y: 0, type: 'clearance' as const, face: 'top' as const })),
    }),
    ...(neck > 0 ? [part(`${p.code} boyun`, 'box', { width: r1(R), height: r1(neck + 4), depth }, [at[0], at[1] + p.H1 + (neck + 4) / 2, at[2]], STEEL)] : []),
    part(`${p.code} gövde`, 'tube', { diameter: r1(2 * R), innerDiameter: D, length: depth }, [at[0], y, at[2]], STEEL, ALONG_Z),
    part(`${p.code} rulman`, 'bearing-race', { diameter: D, innerDiameter: p.d, depth: B }, [at[0], y, at[2]], '#94a3b8', ALONG_Z),
  ];
}

/** Shaft with an optional gear between two pillow blocks. */
export const shaftLine: Builder = (f, as) => {
  const wantGear = /disli|gear/.test(f.text);
  const chain = roundChain(f);
  const wanted = as.or(chain?.[0] ?? f.size.dia ?? f.size.inner, 25, 'mil çapı', 'shaft diameter');
  const p = nearestUcp(wanted);
  if (p.d !== wanted) as.add(`en yakın yatak ${p.code}, mil Ø${p.d}`, `nearest bearing unit ${p.code}, shaft Ø${p.d}`);
  const L = as.or(chain?.[1] ?? f.size.length ?? f.loose[0], 12 * p.d, 'mil boyu', 'shaft length');
  const span = r1(Math.max(p.A + 40, L * 0.7));
  const g = readGear(f);
  const m = g.m > 0 ? g.m : 2;
  const z = g.z >= 12 ? g.z : 30;
  if (wantGear && !(g.m > 0 && g.z >= 12)) as.add(`dişli m${m} z${z}`, `gear m${m} z${z}`);
  const foot = 12;
  // Spacer blocks lift the line when the gear is larger than the centre height
  const raise = wantGear ? Math.max(0, Math.ceil((m * (z + 2)) / 2 + 8 - p.H)) : 0;
  const y = foot + raise + p.H;
  const key = keyFor(p.d);
  const parts: DesignPart[] = [
    part('Taban plakası', 'box', { width: p.L + 40, height: foot, depth: r1(span + p.A + 40) }, [0, foot / 2, 0], DARK),
    ...[-1, 1].flatMap((s) => [
      ...(raise ? [part('Yükseltme takozu', 'box', { width: p.L, height: raise, depth: p.A }, [0, foot + raise / 2, (s * span) / 2], DARK)] : []),
      ...pillowParts(p, [0, foot + raise, (s * span) / 2]),
    ]),
    part(`Mil Ø${p.d}x${fmt(L)}`, 'keyway-shaft', { diameter: p.d, length: L, keyWidth: key.b, keyDepth: key.t1 }, [0, y, 0], BRIGHT),
    ...(wantGear ? [part(`Dişli m${m} z${z}`, 'gear-blank', { module: m, teeth: z, depth: Math.min(10 * m, span - p.A - 10), bore: p.d, hasKeyway: false }, [0, y, 0], '#a855f7', ALONG_Z)] : []),
  ];
  return assembly(
    { tr: `Yataklı Mil Hattı Ø${p.d}${wantGear ? ' ve Dişli' : ''}`, en: `Supported Shaft Ø${p.d}${wantGear ? ' with Gear' : ''}` },
    {
      tr: `${p.code} yataklar arası ${span} mm, mil boyu ${fmt(L)} mm. Yerleşim önerisidir: mil mukavemeti ve rulman ömrü hesaplanmadı.`,
      en: `${p.code} units ${span} mm apart, shaft ${fmt(L)} mm. Layout proposal: shaft strength and bearing life not checked.`,
    },
    parts, ['ISO 3228', 'DIN 6885-1', ...(wantGear ? ['ISO 53:1998 (Temel Profil)'] : [])], [p.code, `Ø${p.d}`, `${parts.length} parça`]
  );
};

export const pillow: Builder = (f, as) => {
  const named = UCP_PILLOW_CATALOG[`UCP${f.text.match(/ucp\s*(\d+)/)?.[1]}`];
  const d = f.size.dia ?? f.size.inner ?? roundChain(f)?.[0];
  const p = named ?? nearestUcp(d ?? 25);
  if (!named && p.d !== d) as.add(p.code, p.code);
  return assembly(
    { tr: `Kaideli Rulman ${p.code}`, en: `Pillow Block ${p.code}` },
    {
      tr: `Mil Ø${p.d}, eksen yüksekliği ${p.H} mm, cıvata aralığı ${p.J} mm (${p.boltSize}). Gövde biçimi basitleştirildi.`,
      en: `Shaft Ø${p.d}, centre height ${p.H} mm, bolt spacing ${p.J} mm (${p.boltSize}). Housing shape simplified.`,
    },
    pillowParts(p, [0, 0, 0]), ['ISO 3228'], [p.code, `Ø${p.d}`, `H ${p.H}`, `J ${p.J}`]
  );
};

export const cylinderUnit: Builder = (f, as) => {
  const c = roundChain(f) ?? firstChain(f);
  const bore = as.or(f.size.dia ?? f.size.inner ?? c[0], 50, 'piston çapı', 'bore');
  // 80x45x500 = bore x rod x stroke
  const stroke = as.or(f.size.stroke ?? c[2] ?? c[1] ?? f.size.length ?? f.loose[0], 200, 'strok', 'stroke');
  const rodText = c[2] ? ['', String(c[1])] : f.text.match(/(?:mil|kol\w*|rod)\s*(?:cap\w*)?\s*ø?\s*(\d+(?:\.\d+)?)|\/\s*ø?\s*(\d+(?:\.\d+)?)/)?.filter((q, i) => !i || q);
  const rod = rodText && +rodText[1] < bore ? +rodText[1] : RODS.reduce((a, b) => (Math.abs(b - bore * 0.56) < Math.abs(a - bore * 0.56) ? b : a));
  if (!rodText) as.add(`piston kolu Ø${rod}`, `rod Ø${rod}`);
  const wall = Math.max(5, Math.round(bore * 0.1));
  as.add(`boru eti ${wall} mm`, `barrel wall ${wall} mm`);
  const od = bore + 2 * wall;
  const pis = Math.round(bore * 0.5);
  const cap = Math.round(bore * 0.5) + 5;
  const gland = Math.round(bore * 0.6) + 10;
  const tube = stroke + pis + 10;
  const eye = 2 * rod;
  const lug = { width: r1(Math.max(od * 0.5, rod * 1.8)), height: r1(Math.max(od * 0.7, rod * 2)), depth: r1(od * 0.35) };
  const y0 = lug.height;
  const top = y0 + cap + tube + gland;
  const rodFrom = y0 + cap + pis;
  const pinHole = (y: number, depth: number) => [{ id: 'pin', type: 'circle' as const, face: 'front' as const, x: 0, y, diameter: rod, depth, isThroughAll: true }];
  const parts = [
    part('Arka bağlantı kulağı', 'box', lug, [0, y0 / 2, 0], DARK, { cuts: pinHole(0, lug.depth) }),
    part('Arka kapak', 'cylinder', { diameter: od, length: cap }, [0, y0 + cap / 2, 0], DARK),
    part(`Silindir borusu Ø${od}/Ø${bore}`, 'tube', { diameter: od, innerDiameter: bore, length: tube }, [0, y0 + cap + tube / 2, 0], '#38bdf8'),
    part(`Piston Ø${bore}`, 'cylinder', { diameter: bore, length: pis }, [0, y0 + cap + pis / 2, 0], '#f59e0b'),
    part('Ön boğaz', 'tube', { diameter: od, innerDiameter: rod, length: gland }, [0, y0 + cap + tube + gland / 2, 0], DARK),
    part(`Piston kolu Ø${rod}`, 'cylinder', { diameter: rod, length: top + 20 - rodFrom }, [0, (rodFrom + top + 20) / 2, 0], BRIGHT),
    part('Rot başı', 'box', { width: eye, height: eye, depth: r1(rod * 1.2) }, [0, top + 20 + eye / 2, 0], DARK, { cuts: pinHole(0, rod * 1.2) }),
  ];
  const closed = r1(top + 20 + eye);
  return assembly(
    { tr: `Hidrolik Silindir Ø${bore}/Ø${rod} Strok ${fmt(stroke)}`, en: `Hydraulic Cylinder Ø${bore}/Ø${rod} Stroke ${fmt(stroke)}` },
    {
      tr: `Kapalı konumda çizildi: boy ${closed} mm, strok ${stroke} mm. Keçe, port ve diş yok; boru eti ve kol burkulması basıncınıza göre hesaplanmalı.`,
      en: `Drawn retracted: ${closed} mm long, ${stroke} mm stroke. No seals, ports or threads; check wall and rod buckling for your pressure.`,
    },
    parts, ['ISO 3320'], [`Ø${bore}/Ø${rod}`, `Strok ${stroke}`, `${parts.length} parça`]
  );
};

export function flangedPipe(f: PromptFacts, as: Assumptions): Draft {
  const dn = Number(f.text.match(/\bdn\s*-?\s*(\d+)/)?.[1]);
  const size = PN16[dn] ? dn : 50;
  if (size !== dn) as.add('DN50', 'DN50');
  const [D, K, n, , od, m, C] = PN16[size];
  const len = as.or(f.size.length ?? f.loose[0], 1000, 'yüzden yüze boy', 'face-to-face length');
  // EN 10220 normal walls
  const wall = f.size.thickness ?? (od < 60 ? 2.6 : od < 76 ? 2.9 : od < 100 ? 3.2 : od < 170 ? 4.5 : 6.3);
  as.add(`flanşlar PN16, boru eti ${wall} mm`, `PN16 flanges, ${wall} mm pipe wall`);
  const holes = (): HoleItem[] => onCircle(K, n).map(([x, y], i) => ({ id: `b${i}`, size: `M${m}`, x, y, type: 'clearance', face: 'top' }));
  const fl = (name: string, y: number) => part(name, 'tube', { diameter: D, innerDiameter: od, length: C }, [0, y, 0], DARK, { holes: holes() });
  return assembly(
    { tr: `Flanşlı Boru DN${size} L=${fmt(len)} mm`, en: `Flanged Pipe DN${size} L=${fmt(len)} mm` },
    {
      tr: `Yüzden yüze ${len} mm; iki uçta EN 1092-1 PN16 flanş (${n}x M${m}, Ø${K}), delikler aynı hizada.`,
      en: `${len} mm face to face; EN 1092-1 PN16 flanges on both ends (${n}x M${m}, Ø${K}), bolt holes aligned.`,
    },
    [
      part(`Boru Ø${od}x${wall}`, 'tube', { diameter: od, innerDiameter: r1(od - 2 * wall), length: len }, [0, len / 2, 0], STEEL),
      fl('Alt flanş', C / 2), fl('Üst flanş', len - C / 2),
    ],
    ['EN 1092-1', 'EN 10220'], [`DN${size} PN16`, `${len} mm`, `${n}x M${m}`]
  );
}

export const coupling: Builder = (f, as) => {
  const d = as.or(f.size.dia ?? f.size.inner ?? f.loose[0], 25, 'mil çapı', 'shaft diameter');
  const D = Math.round(d * 2.2);
  const hub = Math.round(d * 1.3);
  const gap = Math.round(d * 0.5);
  as.add(`dış çap Ø${D}, göbek boyu ${hub} mm`, `OD Ø${D}, hub length ${hub} mm`);
  const total = 2 * hub + gap;
  return assembly(
    { tr: `Elastik Kaplin Ø${d}`, en: `Flexible Coupling Ø${d}` },
    {
      tr: `İki göbek ve elastik ara parça, toplam boy ${total} mm. Tırnaklar basitleştirildi; gerçek boyutu torka göre üretici kataloğundan seçin.`,
      en: `Two hubs and an elastic insert, ${total} mm long. Jaws simplified; select the real size by torque from a maker's catalogue.`,
    },
    [
      part('Göbek A', 'tube', { diameter: D, innerDiameter: d, length: hub }, [0, hub / 2, 0], STEEL),
      part('Elastik ara parça', 'tube', { diameter: D, innerDiameter: r1(d * 1.1), length: gap }, [0, hub + gap / 2, 0], '#f59e0b'),
      part('Göbek B', 'tube', { diameter: D, innerDiameter: d, length: hub }, [0, hub * 1.5 + gap, 0], STEEL),
    ],
    ['DIN 740'], [`Ø${d} mil`, `Ø${D}`]
  );
};

/** Rectangular sheet tank: the floor and lid cover the walls, long walls cover the short ones. */
function boxTank(f: PromptFacts, as: Assumptions, [L, W, H, t4]: number[]): Draft {
  const t = as.or(f.size.thickness ?? t4 ?? f.loose[0], 2, 'sac', 'sheet');
  const h = H - 2 * t;
  const litres = Math.round(((L - 2 * t) * (W - 2 * t) * h) / 1e6);
  return assembly(
    { tr: `Dikdörtgen Depo ${fmt(L, W, H)} mm`, en: `Rectangular Tank ${fmt(L, W, H)} mm` },
    {
      tr: `İç hacim yaklaşık ${litres} litre, sac ${t} mm. Basınçlı kap değildir; büyük yüzeylere takviye gerekebilir.`,
      en: `About ${litres} litres, ${t} mm sheet. Not a pressure vessel; large faces may need stiffeners.`,
    },
    [
      part('Taban sacı', 'box', { width: L, height: t, depth: W }, [0, t / 2, 0], DARK),
      ...[-1, 1].map((k) => part(k < 0 ? 'Arka sac' : 'Ön sac', 'box', { width: L, height: h, depth: t }, [0, H / 2, (k * (W - t)) / 2], STEEL)),
      ...[-1, 1].map((k) => part(k < 0 ? 'Sol sac' : 'Sağ sac', 'box', { width: t, height: h, depth: W - 2 * t }, [(k * (L - t)) / 2, H / 2, 0], STEEL)),
      part('Üst kapak', 'box', { width: L, height: t, depth: W }, [0, H - t / 2, 0], DARK),
    ],
    ['ISO 2768-mK'], [`${litres} litre`, `${t} mm sac`]
  );
}

export const tank: Builder = (f, as) => {
  const c = roundChain(f) ?? firstChain(f);
  if (c.length >= 3 && !roundChain(f)) return boxTank(f, as, c);
  const asked = Number(f.text.match(/(\d+(?:\.\d+)?)\s*(?:litre|liter|lt)\b/)?.[1]);
  const t = as.or(f.size.thickness ?? c[2], 3, 'sac', 'sheet');
  let [d, h] = [f.size.dia ?? f.size.outer ?? c[0], f.size.height ?? f.size.length ?? c[1]];
  if (asked > 0 && !(d && h)) {
    // Solve the missing size for the asked volume; height = 1.5 x diameter when both are free
    const v = asked * 1e6;
    if (!d) d = h ? Math.sqrt((4 * v) / (Math.PI * (h - 2 * t))) + 2 * t : Math.cbrt((4 * v) / (1.5 * Math.PI)) + 2 * t;
    d = Math.ceil(d / 10) * 10;
    if (!h) h = Math.ceil(((4 * v) / (Math.PI * (d - 2 * t) ** 2) + 2 * t) / 10) * 10;
    as.add(`${asked} litre için Ø${d}x${h} mm`, `Ø${d}x${h} mm for ${asked} litres`);
  }
  const D = as.or(d, 800, 'çap', 'diameter');
  const H = as.or(h, 1200, 'yükseklik', 'height');
  const litres = Math.round((Math.PI * ((D - 2 * t) / 2) ** 2 * (H - 2 * t)) / 1e6);
  const shell = r1(H - 2 * t);
  const blank = fmt(Math.PI * (D - t), shell);
  return assembly(
    { tr: `Silindirik Depo Ø${fmt(D, H)} mm`, en: `Cylindrical Tank Ø${fmt(D, H)} mm` },
    {
      tr: `İç hacim yaklaşık ${litres} litre, sac ${t} mm, gövde açınımı ${blank} mm. Düz tabanlıdır; basınçlı kap değildir.`,
      en: `About ${litres} litres, ${t} mm sheet, shell blank ${blank} mm. Flat ends; not a pressure vessel.`,
    },
    [
      part('Taban sacı', 'cylinder', { diameter: D, length: t }, [0, t / 2, 0], DARK),
      part('Gövde sacı', 'tube', { diameter: D, innerDiameter: D - 2 * t, length: shell }, [0, H / 2, 0], STEEL),
      part('Üst kapak', 'cylinder', { diameter: D, length: t }, [0, H - t / 2, 0], DARK),
    ],
    ['ISO 2768-mK'], [`${litres} litre`, `${t} mm sac`]
  );
};

export const hinge: Builder = (f, as) => {
  const c = firstChain(f);
  const W = as.or(c[0] ?? f.size.width, 80, 'açık genişlik', 'open width');
  const H = as.or(c[1] ?? f.size.height, 60, 'yükseklik', 'height');
  const t = as.or(f.size.thickness ?? c[2] ?? f.loose[0], 3, 'kalınlık', 'thickness');
  const pinD = Math.max(4, 2 * t);
  const R = pinD / 2 + t;
  const leaf = r1(W / 2 - R * 0.9);
  const k = H / 3;
  const leafPart = (s: number) =>
    part(s < 0 ? 'Sol kanat' : 'Sağ kanat', 'plate', { width: leaf, height: H, depth: t }, [s * (W / 2 - leaf / 2), H / 2, 0], STEEL, {
      holes: [-1, 1].map((v) => ({ id: `v${v}`, size: 'M5', x: 0, y: r1(v * H * 0.3), type: 'clearance' as const, face: 'front' as const })),
    });
  return assembly(
    { tr: `Menteşe ${fmt(W, H, t)} mm`, en: `Hinge ${fmt(W, H, t)} mm` },
    { tr: `Açık genişlik ${W} mm, pim Ø${pinD} mm, kanatlarda 4x M5 delik.`, en: `${W} mm open width, Ø${pinD} mm pin, 4x M5 holes.` },
    [
      leafPart(-1), leafPart(1),
      ...[0, 1, 2].map((i) => part(`Bilezik ${i + 1}`, 'tube', { diameter: r1(2 * R), innerDiameter: pinD, length: r1(k - 0.5) }, [0, k * (i + 0.5), 0], i === 1 ? DARK : STEEL)),
      part('Pim', 'cylinder', { diameter: pinD, length: H }, [0, H / 2, 0], BRIGHT),
    ],
    ['ISO 2768-mK'], [`${fmt(W, H, t)} mm`, `Ø${pinD} pim`]
  );
};

export const table: Builder = (f, as) => {
  const c = firstChain(f);
  const s = f.size;
  const L = as.or(c[0] ?? s.length ?? s.width, 1200, 'uzunluk', 'length');
  const W = as.or(c[1] ?? (s.length ? s.width : undefined), 600, 'derinlik', 'depth');
  const H = as.or(c[2] ?? s.height, 740, 'yükseklik', 'height');
  const top = s.thickness ?? 25;
  const leg = 40;
  as.add(`tabla ${top} mm, ayak ${leg}x${leg} mm`, `top ${top} mm, legs ${leg}x${leg} mm`);
  const h = H - top;
  const inset = leg / 2 + 30;
  return assembly(
    { tr: `Masa ${fmt(L, W, H)} mm`, en: `Table ${fmt(L, W, H)} mm` },
    { tr: 'Dört ayak, ayakları üstten bağlayan kayıtlar ve tabla.', en: 'Four legs, aprons between them and a top.' },
    [
      part('Tabla', 'box', { width: L, height: top, depth: W }, [0, H - top / 2, 0], WOOD),
      ...[[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, b]) => part('Ayak', 'box', { width: leg, height: h, depth: leg }, [a * (L / 2 - inset), h / 2, b * (W / 2 - inset)], STEEL)),
      ...[-1, 1].flatMap((k) => [
        part('Uzun kayıt', 'box', { width: L - 2 * inset - leg, height: 60, depth: 20 }, [0, h - 30, k * (W / 2 - inset)], STEEL),
        part('Kısa kayıt', 'box', { width: 20, height: 60, depth: W - 2 * inset - leg }, [k * (L / 2 - inset), h - 30, 0], STEEL),
      ]),
    ],
    ['EN 527-1'], [`${fmt(L, W, H)} mm`]
  );
};

export const shelf: Builder = (f, as) => {
  const c = firstChain(f);
  const s = f.size;
  const W = as.or(c[0] ?? s.width ?? s.length, 800, 'genişlik', 'width');
  const D = as.or(c.length > 2 ? c[1] : undefined, 300, 'derinlik', 'depth');
  const H = as.or((c.length > 2 ? c[2] : c[1]) ?? s.height, 1800, 'yükseklik', 'height');
  const t = s.thickness ?? 18;
  const n = Number(f.text.match(/(\d+)\s*(?:raf|kat|goz|shel)/)?.[1]) || Math.max(2, Math.round(H / 350));
  as.add(`${n} göz, levha ${t} mm`, `${n} compartments, ${t} mm boards`);
  return assembly(
    { tr: `Kitaplık ${fmt(W, D, H)} mm`, en: `Bookcase ${fmt(W, D, H)} mm` },
    { tr: `İki yan, ${n + 1} yatay levha ve arkalık.`, en: `Two sides, ${n + 1} boards and a back panel.` },
    [
      ...[-1, 1].map((k) => part(k < 0 ? 'Sol yan' : 'Sağ yan', 'box', { width: t, height: H, depth: D }, [k * (W / 2 - t / 2), H / 2, 0], WOOD)),
      ...Array.from({ length: n + 1 }, (_, i) => part(`Raf ${i + 1}`, 'box', { width: W - 2 * t, height: t, depth: D }, [0, t / 2 + ((H - t) * i) / n, 0], WOOD)),
      part('Arkalık', 'box', { width: W, height: H, depth: 4 }, [0, H / 2, -D / 2 - 2], '#a1a1aa'),
    ],
    ['ISO 2768-mK'], [`${n} göz`, `${fmt(W, D, H)} mm`]
  );
};
