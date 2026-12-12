/**
 * Single-girder gantry crane on rails with an electric hoist on the lower flange, or a
 * double-girder crane with a crab running on top of both girders (each girder takes half the load).
 *
 * Normative tier: load factors of EN 13001-2 (load combination A), bending and
 * lateral torsional buckling after EN 1993-1-1, leg buckling after 6.3.1, wheel
 * after DIN 15070 (simplified). Local bending of the lower flange under the
 * trolley wheels (EN 15011) is not verified.
 */

import { HEA_PROFILES, HEB_PROFILES, IPE_PROFILES } from '@/data/steelProfileStandards';
import { columnResistance, E_STEEL, G, ltbResistance, MOTOR_RPM, nextOf, pickMotor, roundUp } from '../machineCalc';
import { CalcSheet, COLOR, MachineModel } from '../machineModel';
import { r1, type Bi } from '../../local/localPartBase';
import type { MachineDef } from '../machineTypes';

const LEGS: [number, number][] = [[100, 4], [120, 5], [140, 6], [160, 6], [180, 8], [200, 8], [250, 8], [250, 10], [300, 10], [300, 12.5], [350, 12.5], [400, 12.5]];
const WHEELS = [125, 160, 200, 250, 315, 400, 500];
const FY = 235;

export const gantryCrane: MachineDef = {
  id: 'gantry-crane',
  name: { tr: 'Portal Vinç', en: 'Gantry Crane' },
  match: /portal vinc|vinc|gantry|\bcrane\b/,
  params: [
    { key: 'capacity', tr: 'Kaldırma kapasitesi', en: 'Lifting capacity', dim: 'mass', unit: 'ton', scale: 0.001, min: 0.25, max: 20, words: '(?:kaldirma )?kapasite\\w*|yuk(?!se)\\w*|(?:lifting )?capacity|load', bare: true },
    { key: 'span', tr: 'Açıklık', en: 'Span', dim: 'length', unit: 'mm', min: 2500, max: 20000, words: 'acikli\\w*|ray ara\\w*|ayak ara\\w*|genisli\\w*|genislet\\w*|daralt\\w*|uzunlu\\w*|uzun\\b|uzat\\w*|kisalt\\w*|span|width|wide\\w*', bare: true },
    { key: 'lift', tr: 'Kanca yüksekliği', en: 'Hook height', dim: 'length', unit: 'mm', min: 1500, max: 12000, words: '(?:kaldirma |kanca )?yuksekli\\w*|yukselt\\w*|alcalt\\w*|daha (?:yuksek|alcak)|(?:hook |lifting )?height|lift height|taller|high\\w*' },
    { key: 'hoistSpeed', tr: 'Kaldırma hızı', en: 'Hoisting speed', dim: 'speed', unit: 'm/dk', scale: 60, min: 0.5, max: 16, words: '(?:kaldirma )?hiz\\w*|yavaslat\\w*|(?:hoist\\w* )?speed|faster|slower', bare: true },
    { key: 'girders', tr: 'Ana kiriş', en: 'Main girder', dim: 'choice', unit: '', min: 1, max: 2, words: '', choices: [
      { value: 2, tr: 'çift kirişli', en: 'double girder', match: 'cift kiris\\w*|cift (?:i|ı) \\w*|(?:2|iki) (?:adet )?(?:i |ı )?(?:profil|kiris)\\w* (?:uzerinde|ustunde)\\w*|(?:2|iki) (?:adet )?(?:i|ı) profil\\w*|(?:2|iki) (?:ana )?kiris\\w*|double[- ]girder' },
      { value: 1, tr: 'tek kirişli', en: 'single girder', match: 'tek kiris\\w*|single[- ]girder' },
    ] },
  ],
  chain: ['span', 'lift'],
  example: {
    tr: '5 ton portal vinç, açıklık 8 m, kanca yüksekliği 5 m',
    en: '5 ton gantry crane, span 8 m, hook height 5 m',
  },

  build(g) {
    const as: Bi[] = [];
    const or = (key: string, def: number, tr: string, en: string) => {
      if (g[key] != null) return g[key];
      as.push({ tr: `${tr} ${def}`, en: `${en} ${def}` });
      return def;
    };
    const ton = or('capacity', 3.2, 'kapasite (ton)', 'capacity (ton)');
    const L = or('span', 6000, 'açıklık (mm)', 'span (mm)');
    const H = or('lift', 4000, 'kanca yüksekliği (mm)', 'hook height (mm)');
    const vh = or('hoistSpeed', 5, 'kaldırma hızı (m/dk)', 'hoisting speed (m/min)');
    const nG = (g.girders ?? 1) >= 1.5 ? 2 : 1;
    const c = new CalcSheet();

    // ── Loads ──
    const hoistKg = Math.round(120 + 70 * ton);
    as.push({ tr: `vinç arabası ${hoistKg} kg (yaklaşık)`, en: `hoist trolley ${hoistKg} kg (approx.)` });
    const phi2 = c.add('Kaldırma dinamik katsayısı', 'Hoisting dynamic factor', 'φ₂', `1,10+0,34·v_h (HC2), v_h=${(vh / 60).toFixed(3)} m/s`, 1.1 + (0.34 * vh) / 60, '–', 'EN 13001-2');
    const Fd = c.add('Orta noktadaki hesap yükü', 'Design load at midspan', 'F_d', `1,34·φ₂·Q·g + 1,22·1,1·G_araba·g`, (1.34 * phi2 * ton * 1000 * G + 1.22 * 1.1 * hoistKg * G) / 1000, 'kN', 'EN 13001-2');
    const Fk = (ton * 1000 + hoistKg) * G;

    // ── Girder ──
    const all = [...IPE_PROFILES, ...HEA_PROFILES, ...HEB_PROFILES].filter((s) => s.b >= 90).sort((a, b) => a.mass - b.mass);
    const rate = (s: (typeof all)[number]) => {
      const q = (s.mass * G) / 1000; // N/mm
      const M = (Fd * 1000 * L) / nG / 4 + (1.22 * 1.1 * q * L ** 2) / 8;
      const sec = { ...s, Iy: s.Iy * 1e4, Iz: s.Iz * 1e4 };
      const ltb = ltbResistance(sec, L, FY);
      return { M, ltb, sigma: M / (sec.Iy / (s.h / 2)), w: (Fk / nG * L ** 3) / (48 * E_STEEL * sec.Iy) + (5 * q * L ** 4) / (384 * E_STEEL * sec.Iy) };
    };
    const limW = L / 500;
    const beam = all.find((s) => { const k = rate(s); return k.M <= k.ltb.MRd && k.w <= limW; }) ?? HEB_PROFILES[HEB_PROFILES.length - 1];
    const R = rate(beam);
    const fix = { tr: 'Açıklığı veya kapasiteyi azaltın; çift kirişli vinç düşünün.', en: 'Reduce span or capacity; consider a double-girder crane.' };
    c.check(`Ana kiriş momenti, yanal burkulma (${beam.name})`, `Girder moment, lateral buckling (${beam.name})`, 'M', `${nG === 2 ? '(F/2)' : 'F'}·L/4+q·L²/8; χ_LT=${R.ltb.chi.toFixed(2)}`, R.M / 1e6, R.ltb.MRd / 1e6, 'kNm', 'EN 1993-1-1 6.3.2.2', fix);
    c.add('Ana kiriş eğilme gerilmesi', 'Girder bending stress', 'σ', 'M/W', R.sigma, 'MPa', 'EN 1993-1-1');
    c.check('Ana kiriş sehimi', 'Girder deflection', 'w', `${nG === 2 ? '(F/2)' : 'F'}·L³/48EI+5qL⁴/384EI, sınır L/500`, R.w, limW, 'mm', 'vinç uygulama değeri', fix);

    // ── Geometry needed for the legs ──
    const headroom = roundUp(450 + 70 * ton, 10); // hook to lower flange
    const yG = H + headroom; // underside of the girder
    const base = roundUp(Math.max(1800, 0.45 * yG), 100); // wheel distance
    // Double girder: girders at ±gauge/2, the legs meet them there
    const gauge = nG === 2 ? roundUp(Math.max(700, beam.b + 400), 50) : 0;
    const spread = nG === 2 ? gauge / 2 : 200; // half distance of the leg tops
    const railH = 55;

    // ── Wheels ──
    const selfKg = (nG * beam.mass * (L + 600)) / 1000;
    const legGuess = 350 + 0.06 * H;
    const wheelN = c.add('En büyük teker yükü', 'Largest wheel load', 'R', '(Q+G_araba+G_kiriş/2+G_ayak)·g/2', (ton * 1000 + hoistKg + selfKg / 2 + legGuess) * G / 2, 'N', 'statik');
    const wheelReq = wheelN / (5.6 * 37);
    const wheelD = nextOf(WHEELS, wheelReq);
    c.check('Teker çapı', 'Wheel diameter', 'D', 'R/(p_zul·k), p=5,6 MPa, A45 ray k=37 mm', wheelD, wheelReq, 'mm', 'DIN 15070', { tr: 'Her köşede iki teker kullanın.', en: 'Use two wheels per corner.' }, true);
    const endH = Math.max(160, roundUp(wheelD * 0.9, 20));
    const yBase = railH + wheelD * 0.75; // underside of the end beam
    const yLeg = yBase + endH;

    // ── Legs: two per side, A-shape ──
    const rise = yG - 20 - yLeg;
    const run = base / 2 - 250 - spread;
    const legL = Math.hypot(rise, run);
    const Nleg = ((Fd * 1000 + 1.22 * 1.1 * selfKg * G * 0.5) / 2) * (legL / rise);
    const Hh = 0.05 * (Fk + selfKg * G);
    const legUse = ([a, t]: [number, number]) => {
      const A = a * a - (a - 2 * t) ** 2;
      const I = (a ** 4 - (a - 2 * t) ** 4) / 12;
      const NRd = columnResistance(A, I, 2 * legL, FY, 0.49);
      const MRd = ((I / (a / 2)) * FY) / 1.1;
      return { NRd, u: Nleg / NRd + (1.5 * Hh * rise) / 4 / MRd, mass: (A * 7.85) / 1000 };
    };
    const leg = LEGS.find((q) => legUse(q).u <= 0.9) ?? LEGS[LEGS.length - 1];
    const use = legUse(leg);
    c.check(`Ayak burkulması + yatay kuvvet (${leg[0]}x${leg[0]}x${leg[1]})`, `Leg buckling + side force (${leg[0]}x${leg[0]}x${leg[1]})`, 'n+m', `N=${Math.round(Nleg / 1000)} kN, N_Rd=${Math.round(use.NRd / 1000)} kN, L_cr=2·${Math.round(legL)} mm, H=%5`, use.u, 1, '–', 'EN 1993-1-1 6.3.1', { tr: 'Ayak kesitini büyütün veya yüksekliği azaltın.', en: 'Use larger legs or reduce the height.' });

    // ── Drives ──
    const Ph = c.add('Kaldırma motoru gücü', 'Hoist motor power', 'P_h', '(Q)·g·v_h/η, η=0,85', (ton * 1000 * G * (vh / 60)) / 850, 'kW', 'mekanik');
    const hoistMotor = pickMotor(Ph);
    const total = ton * 1000 + hoistKg + selfKg + 4 * legGuess;
    const vt = 20 / 60;
    const Pt = c.add('Yürütme gücü (motor başına)', 'Travel power (per motor)', 'P_y', 'm·(0,015·g+a)·v/η/2, v=20 m/dk, a=0,1 m/s²', (total * (0.015 * G + 0.1) * vt) / 800 / 2, 'kW', 'mekanik');
    const travel = pickMotor(Pt);
    const nWheel = (20 * 1000) / (Math.PI * wheelD);
    c.add('Yürütme redüktör oranı', 'Travel gear ratio', 'i', `${MOTOR_RPM}/${r1(nWheel)} d/dk`, MOTOR_RPM / nWheel, '–', 'kinematik');

    // ═══ Layout: girder along X, rails along Z, floor y = 0 ═══
    const m = new MachineModel();
    const dark = { color: COLOR.dark };
    const zG = nG === 2 ? [-gauge / 2, gauge / 2] : [0];
    for (const z of zG) m.steel('Ana kiriş', beam, [-L / 2 - 300, yG + beam.h / 2, z], [L / 2 + 300, yG + beam.h / 2, z], { color: COLOR.motor });
    for (const k of [-1, 1]) {
      const x = (k * L) / 2;
      m.box('Ray A45 (basitleştirilmiş)', [45, railH, base + 3000], [x, railH / 2, 0], { ...dark, bought: true, size: `A45 L=${base + 3000}` });
      m.tube('Yürüyüş kirişi', { h: endH, b: 120, t: 8 }, [x, yBase + endH / 2, -base / 2 - 150], [x, yBase + endH / 2, base / 2 + 150], { color: COLOR.motor });
      for (const z of [-1, 1]) {
        const wz = (z * base) / 2;
        m.round(`Yürüyüş tekeri Ø${wheelD}`, [x - 32, railH + wheelD / 2, wz], [x + 32, railH + wheelD / 2, wz], wheelD, { material: 'C45', color: COLOR.bright });
        for (const f of [-1, 1]) m.box('Teker yan sacı', [12, yBase - railH + 10, wheelD * 0.6], [x + f * 54, (yBase + railH + 30) / 2, wz], dark);
        m.round('Teker mili', [x - 60, railH + wheelD / 2, wz], [x + (z > 0 ? 130 : 60), railH + wheelD / 2, wz], Math.max(30, r1(wheelD * 0.25)), { material: 'C45', color: COLOR.bright });
        m.tube('Ayak', { h: leg[0], b: leg[0], t: leg[1] }, [x, yLeg, z * (spread + run)], [x, yG - 20, z * spread], { color: COLOR.motor });
        m.box('Uç takozu', [60, 90, 25], [x + 0, railH + 45, z * (base / 2 + 1487)], { ...dark });
      }
      const zMid = spread + run * 0.5;
      m.tube('Ayak bağı', { h: 80, b: 80, t: 4 }, [x, yLeg + rise / 2, -zMid], [x, yLeg + rise / 2, zMid], { color: COLOR.motor });
      m.box('Başlık sacı', [leg[0] + 140, 20, 2 * spread + Math.max(leg[0], beam.b) + 60], [x, yG - 10, 0], dark, zG.flatMap((zc) => [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, d]) => ({ size: 'M20' as const, x: a * (leg[0] / 2 + 40), y: zc + d * Math.min(60, beam.b / 2 - 25) }))));
      for (const z of zG) m.box('Araba durdurucu', nG === 2 ? [20, 80, beam.b - 4] : [20, beam.h - 2 * beam.tf, beam.b - 4], [x + k * 290, nG === 2 ? yG + beam.h + 40 : yG + beam.h / 2, z], dark);
      // Travel drive
      const ax = x + 130;
      const ay = railH + wheelD / 2;
      m.box('Yürütme redüktörü', [1.4 * travel[1], 1.6 * travel[1], 1.4 * travel[1]], [ax + 0.7 * travel[1] - 10, ay + 0.2 * travel[1], base / 2], { bought: true, size: `i=${Math.round(MOTOR_RPM / nWheel)}`, color: COLOR.drive });
      m.motor(travel[0], travel[1], [ax + 0.7 * travel[1], ay + travel[1], base / 2], [0, 1, 0]);
    }

    // Hoist at midspan
    const drum = roundUp(160 + 12 * ton, 10);
    const yTr = yG - 60;
    if (nG === 2) {
      // Crab on top of both girders, the rope hangs between them
      const yTop = yG + beam.h;
      for (const z of zG) {
        for (const x of [-250, 250]) m.round('Araba tekeri', [x, yTop + 70, z - 30], [x, yTop + 70, z + 30], 140, { bought: true, size: 'Ø140', color: COLOR.grey });
        m.box('Araba rayı (kare 30)', [L + 400, 30, 30], [0, yTop + 15, z], { ...dark, bought: true, size: `30x30 L=${Math.round(L + 400)}` });
      }
      m.box('Araba şasisi', [700, 40, gauge + 120], [0, yTop + 160, 0], dark);
      m.round('Vinç tamburu', [-drum, yTop + 200 + drum / 2, 0], [drum, yTop + 200 + drum / 2, 0], drum, { bought: true, size: `${ton} ton elektrikli`, color: COLOR.drive });
      m.motor(hoistMotor[0], hoistMotor[1], [drum, yTop + 200 + drum / 2, 0], [1, 0, 0]);
      const yHook2 = H + 140;
      for (const x of [-45, 45]) m.round('Halat', [x, yTop + 200, 0], [x, yHook2, 0], Math.max(8, Math.round(4 * Math.sqrt(ton) + 2)), { bought: true, color: COLOR.rubber });
      m.box('Kanca bloğu', [150, 120, 70], [0, yHook2, 0], { bought: true, size: `${ton} ton`, color: COLOR.motor });
      m.round('Kanca (DIN 15401)', [0, yHook2 - 60, 0], [0, H, 0], 35, { bought: true, color: COLOR.dark });
    }
    for (const z of nG === 2 ? [] : [-1, 1]) {
      for (const x of [-120, 120]) m.round('Araba tekeri', [x, yG + beam.tf + 45, z * (beam.tw / 2 + 12)], [x, yG + beam.tf + 45, z * (beam.b / 2 + 4)], 90, { bought: true, size: 'Ø90', color: COLOR.grey });
      m.box('Araba yan sacı', [400, beam.tf + 140, 12], [0, yG + beam.tf / 2 + 10, z * (beam.b / 2 + 10)], dark);
    }
    if (nG === 1) {
    m.box('Araba şasisi', [420, 30, beam.b + 32], [0, yTr - 15, 0], dark);
    m.round('Vinç tamburu', [-drum, yTr - 30 - drum / 2, 0], [drum, yTr - 30 - drum / 2, 0], drum, { bought: true, size: `${ton} ton elektrikli`, color: COLOR.drive });
    m.motor(hoistMotor[0], hoistMotor[1], [drum, yTr - 30 - drum / 2, 0], [1, 0, 0]);
    const yHook = H + 140;
    for (const x of [-45, 45]) m.round('Halat', [x, yTr - 30 - drum / 2, 0], [x, yHook, 0], Math.max(8, Math.round(4 * Math.sqrt(ton) + 2)), { bought: true, color: COLOR.rubber });
    m.box('Kanca bloğu', [150, 120, 70], [0, yHook, 0], { bought: true, size: `${ton} ton`, color: COLOR.motor });
    m.round('Kanca (DIN 15401)', [0, yHook - 60, 0], [0, H, 0], 35, { bought: true, color: COLOR.dark });
    }

    return {
      title: { tr: `Portal Vinç ${r1(ton)} ton${nG === 2 ? ', çift kirişli' : ''}, açıklık ${r1(L / 1000)} m`, en: `Gantry Crane ${r1(ton)} ton${nG === 2 ? ', double girder' : ''}, span ${r1(L / 1000)} m` },
      summary: {
        tr: `${nG === 2 ? '2 × ' : ''}${beam.name} ana kiriş, ${leg[0]}x${leg[0]}x${leg[1]} ayaklar, Ø${wheelD} teker, kanca yüksekliği ${r1(H / 1000)} m, kaldırma ${hoistMotor[0]} kW, yürütme 2x${travel[0]} kW.`,
        en: `${nG === 2 ? '2 × ' : ''}${beam.name} girder${nG === 2 ? 's' : ''}, ${leg[0]}x${leg[0]}x${leg[1]} legs, Ø${wheelD} wheels, hook height ${r1(H / 1000)} m, hoist ${hoistMotor[0]} kW, travel 2x${travel[0]} kW.`,
      },
      values: { capacity: ton, span: L, lift: H, hoistSpeed: vh, girders: nG },
      calc: c.rows,
      parts: m.parts,
      bom: m.bom(),
      dims: [
        { view: 'front', a: [-L / 2, 0, 0], b: [L / 2, 0, 0], row: -1 },
        { view: 'front', a: [0, 0, 0], b: [0, H, 0], row: 0 },
        { view: 'side', a: [0, 0, -base / 2], b: [0, 0, base / 2], row: -1 },
      ],
      assumed: as,
      notChecked: {
        tr: 'alt flanşın teker altında yerel eğilmesi (EN 15011), yorulma, cıvata ve kaynaklar, rüzgâr ve devrilme, ray temeli, periyodik muayene',
        en: 'local bending of the lower flange under the trolley (EN 15011), fatigue, bolts and welds, wind and overturning, rail foundation, periodic inspection',
      },
      standards: ['EN 13001-2', 'EN 1993-1-1', 'DIN 15070', 'EN 10365', 'EN 10219'],
    };
  },
};
