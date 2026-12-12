/**
 * Troughed belt conveyor (three 35° rolls, steel channel frame).
 *
 * Normative tier: capacity, main and gradient resistance after DIN 22101; stress
 * checks after EN 1993-1-1. Secondary resistances are summed one by one, because
 * the C factor of DIN 22101 holds only above 80 m. Roll and belt masses,
 * carcass thickness and friction values are assumptions and shown as such.
 */

import { UPN_PROFILES } from '@/data/steelProfileStandards';
import { UCP_PILLOW_CATALOG } from '@/cad/blocks/dynamic/definitions/pillowBlockBearing';
import type { V3 } from '@/design-studio/weldments/chassis/frameKernel';
import { keyFor, r1, type Bi } from '../../local/localPartBase';
import {
  columnResistance, E_STEEL, G, inclineFactor, MOTOR_RPM, nextOf, pickMotor, roundUp, shaftDiameter, troughArea,
} from '../machineCalc';
import { CalcSheet, COLOR, MachineModel } from '../machineModel';
import type { MachineDef } from '../machineTypes';

/** Belt width, centre roll length (equal three-roll set), drum face width, mm. */
const BELTS: [number, number, number][] = [
  [400, 160, 500], [500, 200, 600], [650, 250, 750], [800, 315, 950], [1000, 380, 1150], [1200, 465, 1400], [1400, 530, 1600],
];
const SPEEDS = [0.5, 0.66, 0.84, 1.05, 1.31, 1.68, 2.09, 2.62];
/** EP belts: strength N/mm, carcass thickness mm (typical values). */
const EP: [number, number][] = [[250, 2], [315, 2.2], [400, 3], [500, 3.6], [630, 4.4], [800, 5], [1000, 6]];
const DRUMS = [200, 250, 315, 400, 500, 630, 800];
const SHAFTS = [30, 35, 40, 45, 50, 60, 70, 80, 90, 100, 110, 125];
const TROUGH = 35;
const SLOPE = 20;
const FILL = 0.8;

const DENSITIES: [RegExp, number][] = [
  [/komur|coal/, 0.85], [/\bkum\b|\bkumu|sand/, 1.6], [/cakil|gravel|kirmatas|agrega|mucur/, 1.6],
  [/cimento|cement/, 1.4], [/bugday|tahil|grain|wheat|misir/, 0.75], [/cevher|\bore\b/, 2.2],
];

export const beltConveyor: MachineDef = {
  id: 'belt-conveyor',
  name: { tr: 'Bantlı Konveyör', en: 'Belt Conveyor' },
  match: /konveyor|conveyor|tasiyici bant|bant tasiyici|nakil bandi|yuruyen bant/,
  params: [
    { key: 'capacity', tr: 'Kapasite', en: 'Capacity', dim: 'flow', unit: 't/h', min: 1, max: 2500, words: 'kapasite\\w*|debi\\w*|capacity|throughput', bare: true },
    { key: 'length', tr: 'Eksen mesafesi', en: 'Centre distance', dim: 'length', unit: 'mm', min: 3000, max: 60000, words: 'uzunlu\\w*|uzat\\w*|kisalt\\w*|daha (?:uzun|kisa)|boy(?:u|unda|unu|lu|una)?(?![a-z])|eksen mesafe\\w*|length\\w*|long(?:er)?(?![a-z])|short(?:en|er)\\w*|extend\\w*', bare: true },
    { key: 'beltWidth', tr: 'Bant genişliği', en: 'Belt width', dim: 'length', unit: 'mm', min: 400, max: 1400, words: 'bant genisli\\w*|genisli\\w*|genislet\\w*|daralt\\w*|bant eni\\w*|en(?:i|inde|ini)(?![a-z])|belt width|width|wide\\w*|ban[td](?:i|li|in)?(?= ?\\d+ ?mm)' },
    { key: 'speed', tr: 'Bant hızı', en: 'Belt speed', dim: 'speed', unit: 'm/s', min: 0.2, max: 3.5, words: '(?:bant )?hiz\\w*|yavaslat\\w*|(?:belt )?speed|faster|slower', bare: true },
    { key: 'incline', tr: 'Eğim', en: 'Incline', dim: 'angle', unit: '°', min: 0, max: 18, words: 'egim\\w*|aci\\w*|inclin\\w*|slope|angle', bare: true },
    { key: 'lift', tr: 'Kaldırma yüksekliği', en: 'Lift', dim: 'length', unit: 'mm', min: 0, max: 18000, words: 'kaldirma yuksekli\\w*|kot fark\\w*|yuksekli[kg] fark\\w*|lift(?:ing)?(?: height)?|yukari' },
    { key: 'tailHeight', tr: 'Kuyruk ekseni yüksekliği', en: 'Tail axis height', dim: 'length', unit: 'mm', min: 500, max: 5000, words: 'kuyruk yuksekli\\w*|besleme yuksekli\\w*|yerden yuksekli\\w*|tail height|feed height|yuksekli\\w*|height' },
    { key: 'density', tr: 'Yığın yoğunluğu', en: 'Bulk density', dim: 'density', unit: 't/m³', min: 0.1, max: 4, words: '(?:yigin )?yogunlu\\w*|(?:bulk )?density', bare: true },
  ],
  chain: ['length', 'beltWidth'],
  example: {
    tr: '12 m bantlı konveyör, 120 t/h kum, 10 derece eğim',
    en: '12 m belt conveyor, 120 t/h sand, 10 degree incline',
  },
  infer(text, given): Record<string, number> {
    const bulk = DENSITIES.find(([re]) => re.test(text));
    return bulk && given.density == null ? { density: bulk[1] } : {};
  },

  build(g) {
    const as: Bi[] = [];
    const or = (key: string, def: number, tr: string, en: string) => {
      if (g[key] != null) return g[key];
      as.push({ tr, en });
      return def;
    };
    const Q = or('capacity', 50, 'kapasite 50 t/h', 'capacity 50 t/h');
    const L = or('length', 10000, 'eksen mesafesi 10 m', 'centre distance 10 m');
    const rho = or('density', 1.6, 'yığın yoğunluğu 1,6 t/m³ (kum, agrega)', 'bulk density 1.6 t/m³ (sand, aggregate)');
    const byLift = g.lift != null && g.incline == null;
    const steep = byLift && g.lift > L * Math.sin(Math.PI / 10);
    const incline = byLift ? (steep ? 18 : (Math.asin(g.lift / L) * 180) / Math.PI) : g.incline ?? 0;
    if (steep) as.push({ tr: 'eğim, malzeme kaymasın diye 18° ile sınırlandı', en: 'incline limited to 18° so that the bulk does not slide' });
    const rad = (incline * Math.PI) / 180;
    const lift = L * Math.sin(rad);

    // ── Capacity ──
    const c = new CalcSheet();
    const area = (B: number, lM: number) => {
      const a = troughArea(B, lM, TROUGH, SLOPE);
      return a.lower + a.upper * inclineFactor(incline, SLOPE);
    };
    const cap = (B: number, lM: number, v: number) => 3600 * area(B, lM) * FILL * v * rho;
    const widest = BELTS[BELTS.length - 1];
    let belt = BELTS.find(([B]) => B >= (g.beltWidth ?? 0) - 1) ?? widest;
    let v = g.speed;
    if (g.beltWidth == null) {
      const carries = (s: number) => BELTS.find(([B, l]) => cap(B, l, s) >= Q);
      v ??= [1.31, 1.68, 2.09, 2.62].find(carries) ?? 2.62;
      belt = carries(v) ?? widest;
    } else v ??= SPEEDS.find((s) => cap(belt[0], belt[1], s) >= Q) ?? SPEEDS[SPEEDS.length - 1];
    const [B, roll, face] = belt;
    if (g.beltWidth != null && B !== g.beltWidth) as.push({ tr: `standart bant genişliği ${B} mm`, en: `standard belt width ${B} mm` });
    const fix = { tr: 'Bant genişliğini veya hızı artırın.', en: 'Increase the belt width or speed.' };
    c.add('Yük kesiti', 'Load cross-section', 'A', `B=${B}, 3 rulo ${TROUGH}°, şev ${SLOPE}°`, area(B, roll) * 1e4, 'cm²', 'DIN 22101');
    c.check('Taşıyabildiği kapasite', 'Available capacity', 'Q', `3600·A·φ·v·ρ, φ=${FILL}`, cap(B, roll, v), Q, 't/h', 'DIN 22101', fix, true);

    // ── Resistances and power ──
    const mL = Q / 3.6 / v;
    const [aO, aU] = [1200, 3000];
    const rollD = B <= 650 ? 89 : B <= 1000 ? 108 : 133;
    const mBelt = (10 * B) / 1000; // 10 kg/m2
    const rollKg = 0.01 * rollD; // rotating mass per 100 mm of face
    const mR = (((3 * roll) / 100) * rollKg) / (aO / 1000) + ((face / 100) * rollKg) / (aU / 1000);
    const Lm = L / 1000;
    const f = 0.022;
    const FH = c.add('Ana direnç', 'Main resistance', 'F_H', `f·L·g·[m_R+(2·m_G+m_L)·cosδ], f=${f}, m_L=${r1(mL)} kg/m`, f * Lm * G * (mR + (2 * mBelt + mL) * Math.cos(rad)), 'N', 'DIN 22101');
    const Iv = Q / 3600 / rho;
    const skirt = 1.5;
    const bSk = (0.65 * B) / 1000;
    const Facc = (Q / 3.6) * v;
    const Fskirt = (0.6 * Iv ** 2 * rho * 1000 * G * skirt) / ((v / 2) ** 2 * bSk ** 2);
    const Fclean = 2 * 0.6 * 30000 * 0.01 * (B / 1000);
    const FN = c.add('Yan dirençler', 'Secondary resistances', 'F_N', `ivmelenme ${Math.round(Facc)} + etek ${Math.round(Fskirt)} + 2 sıyırıcı ${Math.round(Fclean)}`, Facc + Fskirt + Fclean, 'N', 'DIN 22101');
    const FSt = c.add('Yükseltme direnci', 'Gradient resistance', 'F_St', `H·g·m_L, H=${(lift / 1000).toFixed(2)} m`, (lift / 1000) * G * mL, 'N', 'DIN 22101');
    const F = c.add('Tambur çevre kuvveti', 'Drum peripheral force', 'F_Tr', 'F_H+F_N+F_St', FH + FN + FSt, 'N', 'DIN 22101');
    const P = c.add('Gerekli motor gücü', 'Required motor power', 'P', 'F_Tr·v·1,2/η, η=0,85', (F * v * 1.2) / 850, 'kW', 'DIN 22101');
    const [kW, frame] = pickMotor(P);
    c.check('Seçilen motor', 'Selected motor', 'P_M', `IEC ${frame}, 4 kutup`, kW, P, 'kW', 'IEC 60072-1', { tr: 'İki tahrikli tasarım gerekir.', en: 'A dual drive is needed.' }, true);

    // ── Belt tension ──
    const grip = Math.exp(0.3 * Math.PI) - 1;
    const Tslip = (1.5 * F) / grip;
    const Tsag = (G * (aO / 1000) * (mBelt + mL)) / (8 * 0.015);
    const T2 = c.add('Gevşek kol gergisi', 'Slack side tension', 'T₂', `maks(1,5·F/(e^μα−1)=${Math.round(Tslip)}; sehim %1,5: ${Math.round(Tsag)})`, Math.max(Tslip, Tsag), 'N', 'DIN 22101');
    const T1 = c.add('Gergin kol gergisi (kalkış)', 'Tight side tension (start)', 'T₁', '1,5·F_Tr+T₂', 1.5 * F + T2, 'N', 'DIN 22101');
    const need = c.add('Gerekli bant dayanımı', 'Required belt strength', 'k_N', 'T₁·10/B', (T1 * 10) / B, 'N/mm', 'DIN 22101');
    const [ep, carcass] = EP.find(([k]) => k >= need) ?? EP[EP.length - 1];
    c.check('Seçilen bant', 'Selected belt', 'EP', `EP ${ep}, kaplama 4+2 mm`, ep, need, 'N/mm', 'DIN 22101', fix, true);
    const t = r1(carcass + 6);
    const D = nextOf(DRUMS, 108 * carcass);
    c.check('Tahrik tamburu çapı', 'Drive drum diameter', 'D', `108·${carcass} mm karkas`, D, 108 * carcass, 'mm', 'DIN 22101', { tr: 'Daha büyük tambur seçin.', en: 'Choose a larger drum.' }, true);
    const nDrum = c.add('Tambur devri', 'Drum speed', 'n', '60·v/(π·D)', (60000 * v) / (Math.PI * (D + 2 * t)), 'd/dk', 'kinematik');
    const ratio = c.add('Redüktör oranı', 'Gear ratio', 'i', `${MOTOR_RPM}/n`, MOTOR_RPM / nDrum, '–', 'kinematik');

    // ── Frame ──
    const span = L / Math.ceil(L / 3000);
    const qSide = (G * (mL + 2 * mBelt + mR + 12)) / 2 / 1000; // N/mm; 12 kg/m for idler brackets
    const channel = (p: (typeof UPN_PROFILES)[number]) => {
      const self = (G * p.mass) / 1000;
      const M = ((1.35 * self + 1.5 * qSide) * span ** 2) / 8;
      return { s: M / ((p.Iy * 1e4) / (p.h / 2)), w: (5 * (qSide + self) * span ** 4) / (384 * E_STEEL * p.Iy * 1e4) };
    };
    const rows = UPN_PROFILES.filter((p) => p.h >= 100);
    const upn = rows.find((p) => channel(p).s <= 235 && channel(p).w <= span / 400) ?? rows[rows.length - 1];
    const fr = channel(upn);
    const fixFrame = { tr: 'Ayak aralığını azaltın.', en: 'Reduce the leg spacing.' };
    c.check(`Şase kirişi gerilmesi (${upn.name})`, `Stringer stress (${upn.name})`, 'σ', `açıklık ${Math.round(span)} mm, 1,35G+1,5Q`, fr.s, 235, 'MPa', 'EN 1993-1-1', fixFrame);
    c.check('Şase kirişi sehimi', 'Stringer deflection', 'w', 'sınır L/400', fr.w, span / 400, 'mm', 'uygulama değeri', fixFrame);

    // ── Drive shaft and bearings ──
    const zIn = face / 2 + 25;
    const zB = zIn + upn.b / 2;
    const arm = zB - face / 2 + 40;
    const torque = (1.5 * F * D) / 2;
    const bend = ((T1 + T2) / 2) * arm;
    const dReq = c.add('Gerekli tahrik mili çapı', 'Required drive shaft diameter', 'd', `M=${Math.round(bend / 1000)} Nm, T=${Math.round(torque / 1000)} Nm, τ=85 MPa (C45, kamalı)`, shaftDiameter(bend, torque, 85), 'mm', 'ASME mil denklemi');
    const load = (T1 + T2) / 2;
    const bearing = (q: number) => Object.values(UCP_PILLOW_CATALOG).find((u) => u.d === q);
    const life = (dynKn: number) => ((dynKn * 1000) / load) ** 3 * (1e6 / (60 * nDrum));
    // The bearing life may ask for a thicker shaft than the strength does
    const d = SHAFTS.find((q) => { const u = bearing(q); return q >= dReq && (!u || life(u.dynC_kN) >= 25000); }) ?? nextOf(SHAFTS, dReq);
    c.check('Seçilen mil', 'Selected shaft', 'd', 'mil dayanımı ve yatak ömrüne göre', d, dReq, 'mm', 'ASME mil denklemi', { tr: 'Çift tahrik veya özel mil gerekir.', en: 'A dual drive or a special shaft is needed.' }, true);
    const ucp = bearing(d);
    if (ucp) {
      const hours = life(ucp.dynC_kN);
      c.check(`Rulman ömrü (${ucp.code})`, `Bearing life (${ucp.code})`, 'L₁₀h', `(C/P)³·10⁶/(60n), P=${Math.round(load)} N`, Math.min(hours, 999999), 25000, 'saat', 'ISO 281', { tr: 'Daha büyük yatak seçin.', en: 'Choose a larger bearing.' }, true);
    } else as.push({ tr: `Ø${d} için SNL tipi yatak; ölçüleri yaklaşık, ömrü hesaplanmadı`, en: `SNL type housing for Ø${d}; approximate sizes, life not calculated` });
    // Housing proportions follow the UCP series above Ø60
    const bx = ucp ?? { code: `SNL Ø${d}`, d, H: 1.15 * d, L: 4 * d, A: 1.2 * d, H1: 0.4 * d, H2: 2.25 * d };

    // ── Legs ──
    const yMin = roundUp(D / 2 + bx.H + upn.h + 250, 50);
    const yTail = Math.max(or('tailHeight', Math.max(800, yMin), `kuyruk ekseni yerden ${Math.max(800, yMin)} mm`, `tail axis ${Math.max(800, yMin)} mm above floor`), D / 2 + rollD + t + 120);
    const hLeg = yTail + lift;
    const leg = hLeg > 5000 ? { h: 120, b: 120, t: 5 } : { h: 80, b: 80, t: 4 };
    const A = leg.h ** 2 - (leg.h - 2 * leg.t) ** 2;
    const I = (leg.h ** 4 - (leg.h - 2 * leg.t) ** 4) / 12;
    const N = 1.5 * span * (qSide + (G * upn.mass) / 1000) + T1 * Math.sin(rad) + G * 60;
    c.check(`Ayak burkulması (${leg.h}x${leg.b}x${leg.t})`, `Leg buckling (${leg.h}x${leg.b}x${leg.t})`, 'N', `L_cr=2·${Math.round(hLeg)} mm, eğri c`, N / 1000, columnResistance(A, I, 2 * hLeg, 235, 0.49) / 1000, 'kN', 'EN 1993-1-1 6.3.1', { tr: 'Çapraz bağ ekleyin veya kesiti büyütün.', en: 'Add bracing or a larger section.' });

    // ═══ Layout: s along the belt, n normal to it, tilted at the end ═══
    const m = new MachineModel();
    const top = -bx.H; // stringer top
    const bot = top - upn.h;
    const mid = (top + bot) / 2;
    const [s0, s1] = [-D / 2 - 250, L + D / 2 + 60];
    for (const k of [-1, 1] as const) {
      m.steel('Şase kirişi', upn, [s0, mid, k * zIn], [s1, mid, k * zIn], { side: k });
    }
    for (const s of [s0 - 5, s1 + 5]) m.box('Uç bağlantı sacı', [10, upn.h, 2 * (zIn + upn.b)], [s, mid, 0], { color: COLOR.dark });
    const pulley = (s: number, head: boolean) => {
      m.round(head ? 'Tahrik tamburu (kauçuk kaplı)' : 'Kuyruk tamburu', [s, 0, -face / 2], [s, 0, face / 2], D, { color: COLOR.bright }, D - 20);
      for (const k of [-1, 1]) {
        m.round('Tambur alın diski', [s, 0, k * (face / 2 - 50)], [s, 0, k * (face / 2 - 35)], D - 20, { color: COLOR.dark }, d);
        m.box(`Yatak ${bx.code} taban`, [bx.L, bx.H1, bx.A], [s, top + bx.H1 / 2, k * zB], { bought: true, size: bx.code, color: COLOR.motor });
        m.round(`Yatak ${bx.code} gövde`, [s, 0, k * zB - bx.A * 0.35], [s, 0, k * zB + bx.A * 0.35], 2 * (bx.H2 - bx.H), { bought: true, size: bx.code, color: COLOR.motor }, d);
      }
      const end = zB + bx.A / 2 + (head ? 60 + frame * 1.6 : 15);
      m.round(head ? `Tahrik mili Ø${d} (kama ${keyFor(d).b} mm)` : `Kuyruk mili Ø${d}`, [s, 0, -zB - bx.A / 2 - 15], [s, 0, end], d, { material: 'C45', color: COLOR.bright });
    };
    pulley(0, false);
    pulley(L, true);
    // Take-up screws at the tail
    for (const k of [-1, 1]) {
      m.round('Gergi vidası M20', [s0 - 80, top + 25, k * zB], [-bx.L / 2, top + 25, k * zB], 20, { color: COLOR.bright });
      m.box('Gergi ayağı', [15, 60, upn.b], [s0 + 10, top + 30, k * zB], { color: COLOR.dark });
    }

    // Idlers
    const nRoll = D / 2 - rollD / 2;
    const [ca, sa] = [Math.cos((TROUGH * Math.PI) / 180), Math.sin((TROUGH * Math.PI) / 180)];
    const z0 = roll / 2 + 12;
    const tip: [number, number] = [nRoll + roll * sa, z0 + roll * ca];
    const first = 500;
    const nCarry = Math.max(2, Math.ceil((L - 2 * first) / aO) + 1);
    for (let i = 0; i < nCarry; i++) {
      const s = first + ((L - 2 * first) * i) / (nCarry - 1);
      m.tube('Rulo istasyonu traversi', { h: 40, b: 40, t: 3 }, [s, top + 20, -zIn - 20], [s, top + 20, zIn + 20], { color: COLOR.dark });
      m.round(`Taşıyıcı rulo Ø${rollD}`, [s, nRoll, -roll / 2], [s, nRoll, roll / 2], rollD, { bought: true, color: COLOR.grey });
      for (const k of [-1, 1]) {
        m.round(`Taşıyıcı rulo Ø${rollD}`, [s, nRoll, k * z0], [s, tip[0], k * tip[1]], rollD, { bought: true, color: COLOR.grey });
        const hIn = nRoll + 12 - (top + 40);
        const hOut = tip[0] + 12 - (top + 40);
        m.box('Rulo iç ayağı', [40, hIn, 6], [s, top + 40 + hIn / 2, k * (roll / 2 + 5)], { color: COLOR.dark });
        m.box('Rulo dış ayağı', [40, hOut, 6], [s, top + 40 + hOut / 2, k * Math.min(tip[1] + 4, zIn + 15)], { color: COLOR.dark });
      }
    }
    const nBack = Math.max(1, Math.round((L - 1500) / aU));
    const nRet = -D / 2 - t - rollD / 2;
    for (let i = 0; i < nBack; i++) {
      const s = 750 + ((L - 1500) * (i + 0.5)) / nBack;
      m.round(`Dönüş rulosu Ø${rollD}`, [s, nRet, -face / 2], [s, nRet, face / 2], rollD, { bought: true, color: COLOR.grey });
      for (const k of [-1, 1]) {
        const [a, b] = [Math.min(nRet - 20, bot), top - 10];
        m.box('Dönüş rulosu askısı', [40, b - a, 10], [s, (a + b) / 2, k * (face / 2 + 20)], { color: COLOR.dark });
        m.round('Dönüş rulosu mili', [s, nRet, k * (face / 2)], [s, nRet, k * (face / 2 + 25)], 20, { color: COLOR.bright });
      }
    }

    // Belt
    const wing = (B - roll) / 2;
    const rub = { material: 'Kauçuk', color: COLOR.rubber };
    const size = `EP ${ep} B${B}x${t}`;
    const under: [number, number][] = [[-roll / 2 - wing * ca, wing * sa], [-roll / 2, 0], [roll / 2, 0], [roll / 2 + wing * ca, wing * sa]];
    const over = [...under].reverse().map(([x, y]): [number, number] => [x, y + t / (Math.abs(x) > roll / 2 ? ca : 1)]);
    m.prism('Taşıyıcı bant kolu', [...under, ...over].map(([x, y]) => ({ x: r1(x), y: r1(y) })), [first - 100, D / 2, 0], [L - first + 100, D / 2, 0], { size, ...rub });
    for (const [a, b] of [[0, first - 100], [L - first + 100, L]]) m.box('Bant geçiş bölgesi', [b - a, t, B], [(a + b) / 2, D / 2 + t / 2, 0], { ...rub, size });
    m.box('Dönüş bandı', [L, t, B], [L / 2, -D / 2 - t / 2, 0], { ...rub, size });
    for (const [s, k] of [[0, 1], [L, -1]]) {
      // Extruded along +Z with +Y up, the outline x axis points to -X
      const arc = (R: number) => Array.from({ length: 13 }, (_, i) => -Math.PI / 2 + (Math.PI * i) / 12).map((a) => ({ x: r1(k * R * Math.cos(a)), y: r1(R * Math.sin(a)) }));
      m.prism('Bant sarımı', [...arc(D / 2), ...arc(D / 2 + t).reverse()], [s, 0, -B / 2], [s, 0, B / 2], { size, ...rub }, { up: [0, 1, 0] });
    }

    // Feed skirts
    for (const k of [-1, 1]) {
      m.box('Besleme eteği', [1500, 220, 5], [first + 700, D / 2 + t + 130, k * 0.325 * B], { color: COLOR.accent });
      for (const s of [first + 200, first + 1200]) {
        const y = D / 2 + t + 200;
        m.box('Etek ayağı', [40, y - top, 8], [s, (y + top) / 2, k * (zIn + 10)], { color: COLOR.dark });
        m.box('Etek kolu', [40, 8, zIn + 14 - 0.325 * B], [s, y, (k * (zIn + 14 + 0.325 * B)) / 2], { color: COLOR.dark });
      }
    }

    // Geared motor on the shaft end
    const gz = zB + bx.A / 2 + 50;
    const gw = 1.6 * frame;
    m.box(`Redüktör i=${Math.round(ratio)}`, [2.6 * frame, 2.4 * frame, gw], [L - 0.5 * frame, 0, gz + gw / 2], { bought: true, size: `${kW} kW, ${Math.round(nDrum)} d/dk, ${Math.round(torque / 1000)} Nm`, color: COLOR.drive });
    m.motor(kW, frame, [L - 1.8 * frame, 0, gz + gw / 2], [-1, 0, 0]);
    const armLen = gz + 20 - zIn;
    m.box('Tork kolu', [60, 12, armLen], [L - 1.2 * frame, mid, zIn + armLen / 2], { color: COLOR.dark });
    if (mid < -1.2 * frame) m.box('Tork kolu dikmesi', [60, -1.2 * frame - mid + 6, 20], [L - 1.2 * frame, (-1.2 * frame + mid) / 2, gz + 10], { color: COLOR.dark });

    m.tiltZ(incline);
    m.lift(yTail);

    // Legs stay vertical
    const legs = Math.ceil(L / 3000) + 1;
    const [cd, sd] = [Math.cos(rad), Math.sin(rad)];
    for (let i = 0; i < legs; i++) {
      const s = 150 + ((L - 300) * i) / (legs - 1);
      const x = s * cd - bot * sd;
      const y = yTail + s * sd + bot * cd + (leg.b / 2) * Math.tan(rad);
      const z = zIn + upn.b / 2;
      for (const k of [-1, 1]) {
        m.tube('Ayak', leg, [x, 12, k * z], [x, y, k * z]);
        m.box('Ayak tabanı', [200, 12, 200], [x, 6, k * z], { color: COLOR.dark }, [[-70, -70], [70, -70], [70, 70], [-70, 70]].map(([hx, hy]) => ({ size: 'M16', x: hx, y: hy })));
      }
      const low = Math.min(300, y / 2);
      m.tube('Ayak bağı', { h: 60, b: 60, t: 3 }, [x, low, -z + leg.h / 2], [x, low, z - leg.h / 2]);
      if (y > 1500) m.tube('Ayak çaprazı', { h: 50, b: 50, t: 3 }, [x, 350, -z + leg.h / 2], [x, y - 150, z - leg.h / 2]);
    }

    const at = (s: number, n: number, z: number): V3 => [s * cd - n * sd, yTail + s * sd + n * cd, z];
    return {
      title: { tr: `Bantlı Konveyör B${B} x ${r1(Lm)} m, ${r1(Q)} t/h`, en: `Belt Conveyor B${B} x ${r1(Lm)} m, ${r1(Q)} t/h` },
      summary: {
        tr: `${B} mm EP ${ep} bant, ${v} m/s, Ø${D} tambur, ${kW} kW motor, i=${r1(ratio)} redüktör, ${upn.name} şase, ${legs} ayak çifti.`,
        en: `${B} mm EP ${ep} belt, ${v} m/s, Ø${D} drum, ${kW} kW motor, i=${r1(ratio)} gear unit, ${upn.name} frame, ${legs} pairs of legs.`,
      },
      values: { capacity: Q, length: L, beltWidth: B, speed: v, incline, lift, tailHeight: yTail, density: rho },
      calc: c.rows,
      parts: m.parts,
      bom: m.bom(),
      dims: [
        { view: 'front', a: at(0, 0, 0), b: at(L, 0, 0), row: 1 },
        { view: 'front', a: [0, 0, 0], b: at(0, 0, 0), row: 1 },
        { view: 'plan', a: [0, 0, B / 2], b: [0, 0, -B / 2], row: 1, text: `B ${B}` },
      ],
      assumed: [
        ...as,
        { tr: `sürtünme f=${f}, doluluk φ=${FILL}, rulo aralığı ${aO}/${aU} mm, rulo kütlesi ve EP karkas kalınlığı yaklaşık`, en: `friction f=${f}, filling φ=${FILL}, idler pitch ${aO}/${aU} mm, approximate roll mass and EP carcass` },
      ],
      notChecked: {
        tr: 'tambur gövdesi ve kaynakları, rulo ömrü, devrilme ve rüzgâr, dökme şutu, koruyucular ve acil durdurma (EN 620)',
        en: 'drum shell and welds, idler life, overturning and wind, discharge chute, guards and emergency stop (EN 620)',
      },
      standards: ['DIN 22101', 'EN 1993-1-1', 'ISO 281', 'IEC 60072-1', 'EN 10365'],
    };
  },
};
