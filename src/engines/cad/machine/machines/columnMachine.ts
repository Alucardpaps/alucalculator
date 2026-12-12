/**
 * Plate-welded column machine body: base box on a wide foot plate, box column
 * with inner diaphragms, linear guides and a ball screw, and on the carriage
 * either a press-type head or a C-arm of two ring plates with radial slides.
 *
 * Scientific tier: beam theory with bending and axial force, Winkler curved
 * beam, Castigliano deflection of a ring arm, Euler screw. Guide load ratings
 * are typical catalogue values. The allowable stress of 100 MPa leaves room for
 * repeated load; it is not a fatigue verification.
 */

import type { HoleItem } from '@/design-studio/holeStandards';
import type { V3 } from '@/design-studio/weldments/chassis/frameKernel';
import { E_STEEL, G, pickMotor, roundUp } from '../machineCalc';
import { CalcSheet, COLOR, MachineModel } from '../machineModel';
import { r1, type Bi } from '../../local/localPartBase';
import type { MachineDef } from '../machineTypes';

const S_ALLOW = 100;
const PLATES = [10, 12, 15, 20, 25, 30, 40, 50];
/** Profile guide size and static load rating of one block, kN (typical catalogue values). */
const GUIDES: [size: number, c0: number][] = [[25, 36], [30, 52], [35, 69], [45, 102], [55, 148], [65, 215]];
/** Ball screw nominal diameters, ISO 3408-2. */
const SCREWS = [25, 32, 40, 50, 63, 80, 100, 125];

type Pt = [x: number, y: number];
const tap = (size: string, pts: Pt[]): Partial<HoleItem>[] => pts.map(([x, y]) => ({ size: size as HoleItem['size'], type: 'tap' as const, x: r1(x), y: r1(y) }));
const grid = (w: number, d: number, pitch: number): Pt[] => {
  const line = (l: number) => { const n = Math.max(0, Math.floor((l / 2 - 30) / pitch)); return Array.from({ length: 2 * n + 1 }, (_, i) => (i - n) * pitch); };
  return line(w).flatMap((x) => line(d).map((y): Pt => [x, y]));
};

export const columnMachine: MachineDef = {
  id: 'column-machine',
  name: { tr: 'Kolonlu Makine Gövdesi', en: 'Column Machine Body' },
  match: /kolonlu (?:makin\w*|govde\w*|tezgah\w*)|(?:makine|makina|tezgah) govde\w*|(?<![a-z0-9])c[ -](?:govde|kol(?!on)|sase|sasi)\w*|column machine|machine (?:body|column)|\bc[ -](?:frame|arm)\b/,
  params: [
    { key: 'force', tr: 'İşlem kuvveti', en: 'Process force', dim: 'mass', unit: 'ton', scale: 0.001, min: 0.1, max: 60, words: '(?:islem |pres |baski )?kuvvet\\w*|tonaj\\w*|kapasite\\w*|force|capacity', bare: true },
    { key: 'reach', tr: 'Boğaz derinliği / C kol iç yarıçapı', en: 'Throat depth / C-arm inner radius', dim: 'length', unit: 'mm', min: 200, max: 1500, words: 'bogaz\\w*(?: derinli\\w*)?|erisim\\w*|(?:ic )?yaricap\\w*|throat(?: depth)?|reach|(?:inner )?radius' },
    { key: 'daylight', tr: 'Çalışma yüksekliği', en: 'Working height', dim: 'length', unit: 'mm', min: 200, max: 2500, words: '(?:calisma )?yuksekli\\w*|acikli\\w*|daylight|opening|height' },
    { key: 'travel', tr: 'Dikey strok', en: 'Vertical travel', dim: 'length', unit: 'mm', min: 50, max: 2000, words: '(?:dikey )?strok\\w*|kurs(?:u|unu|lu)?(?![a-z])|travel|stroke' },
    { key: 'tableWidth', tr: 'Tabla genişliği', en: 'Table width', dim: 'length', unit: 'mm', min: 300, max: 2500, words: 'tabla\\w*|(?:tabla )?genisli\\w*|table(?: width)?|width' },
    { key: 'tableDepth', tr: 'Tabla derinliği', en: 'Table depth', dim: 'length', unit: 'mm', min: 200, max: 2000, words: 'tabla derinli\\w*|table depth' },
    { key: 'speed', tr: 'Eksen hızı', en: 'Axis speed', dim: 'speed', unit: 'mm/s', scale: 1000, min: 1, max: 300, words: '(?:eksen )?hiz\\w*|(?:axis )?speed', bare: true },
    { key: 'head', tr: 'Baş', en: 'Head', dim: 'choice', unit: '', min: 1, max: 2, words: '', choices: [
      { value: 2, tr: 'C kol, radyal kızaklı', en: 'C-arm with radial slides', match: 'c[ -]kol(?!on)\\w*|radyal|yay (?:kol|govde)\\w*|c[ -]arm|radial' },
      { value: 1, tr: 'dikey baş', en: 'vertical head', match: 'dikey (?:bas|kafa|kizak)\\w*|c[ -](?:govde|frame)\\w*|vertical head' },
    ] },
    { key: 'slides', tr: 'Radyal kızak sayısı', en: 'Number of radial slides', dim: 'choice', unit: '', min: 2, max: 7, words: '', choices: [2, 3, 4, 5, 6, 7].map((n) => ({
      value: n, tr: String(n), en: String(n), match: `${n} (?:adet |tane )?(?:radyal )?(?:kizak|eksen|kafa|slide|radial|head)\\w*`,
    })) },
  ],
  chain: ['tableWidth', 'tableDepth'],
  example: {
    tr: 'kolonlu makine gövdesi, C kol radyal 5 kızak, 2 ton, yarıçap 500 mm',
    en: 'column machine body, C-arm with 5 slides, 2 ton, radius 500 mm',
  },

  build(g) {
    const as: Bi[] = [];
    const or = (key: string, def: number, tr: string, en: string) => {
      if (g[key] != null) return g[key];
      as.push({ tr: `${tr} ${def}`, en: `${en} ${def}` });
      return def;
    };
    const arm = (g.head ?? (g.slides ? 2 : 1)) >= 1.5;
    if (g.head == null) as.push(arm ? { tr: 'C kollu baş', en: 'C-arm head' } : { tr: 'dikey baş', en: 'vertical head' });
    const ton = or('force', 2, 'işlem kuvveti (ton)', 'process force (ton)');
    const reach = or('reach', 500, 'boğaz / yarıçap (mm)', 'throat / radius (mm)');
    const travel = or('travel', 400, 'dikey strok (mm)', 'vertical travel (mm)');
    const daylight = or('daylight', arm ? 500 : Math.max(600, travel + 200), 'çalışma yüksekliği (mm)', 'working height (mm)');
    const speed = or('speed', 50, 'eksen hızı (mm/s)', 'axis speed (mm/s)');
    const slides = arm ? Math.round(or('slides', 5, 'radyal kızak', 'radial slides')) : 0;
    const F = ton * 1000 * G;
    const c = new CalcSheet();
    const sag = Math.max(0.2, reach / 1000); // allowed opening at the tool
    const stiff = { tr: 'Boğazı veya yüksekliği azaltın.', en: 'Reduce the throat or the height.' };

    // ── Arm ──
    const stack = 130; // guides, blocks and carriage plate in front of the column
    const theta = (110 * Math.PI) / 180; // ring angle on each side of the carriage
    const ring = (h: number, t: number) => {
      const [ri, ro, Rm, A] = [reach, reach + h, reach + h / 2, 2 * h * t];
      const rn = h / Math.log(ro / ri);
      const M = F * Rm; // radial force at the tip, largest at 90 degrees
      return {
        sigma: F / A + (M * (rn - ri)) / (A * (Rm - rn) * ri),
        w: ((F * Rm ** 3) / (E_STEEL * ((2 * t * h ** 3) / 12))) * (theta / 2 - Math.sin(2 * theta) / 4),
      };
    };
    const lever = Math.max(80, reach - stack + 60);
    const bracket = (h: number, t: number) => ({ sigma: (F * lever) / ((2 * t * h * h) / 6), w: (F * lever ** 3) / (3 * E_STEEL * ((2 * t * h ** 3) / 12)) });
    const rate = arm ? ring : bracket;
    let [ah, at, best] = [600, 50, Infinity];
    for (let h = 120; h <= 600; h += 20) for (const t of PLATES) {
      const q = rate(h, t);
      if (h <= 25 * t && q.sigma <= S_ALLOW && q.w <= sag / 3 && h * t < best) [ah, at, best] = [h, t, h * t];
    }
    const a = rate(ah, at);
    c.check(arm ? `C kol gerilmesi (2 sac ${ah}x${at})` : `Baş konsolu gerilmesi (2 sac ${ah}x${at})`, arm ? `C-arm stress (2 plates ${ah}x${at})` : `Head bracket stress (2 plates ${ah}x${at})`, 'σ', arm ? 'F/A + M(r_n−r_i)/(A·e·r_i), M=F·R_m' : '6·F·l/(2·t·h²)', a.sigma, S_ALLOW, 'MPa', arm ? 'Winkler eğri kiriş' : 'kiriş teorisi', stiff);

    // ── Carriage on profile guides ──
    const carriageMin = roundUp(Math.max(300, arm ? 1.4 * ah : ah + 120, 0.5 * reach), 20);
    const headMass = (carriageL: number) => arm ? 2 * theta * (reach + ah / 2) * 2 * ah * at * 7.85e-6 + slides * 75 : (2 * lever * ah * at + 400 * carriageL * 30) * 7.85e-6 + 60;
    const lg = arm ? stack + ah + reach : reach; // load axis in front of the column
    const guide = (carriageL: number, size: number, n: number) => {
      // n blocks per rail, evenly spaced; the moment spreads linearly
      const span = carriageL - 2 * size;
      const ys = Array.from({ length: n }, (_, i) => (i / (n - 1) - 0.5) * span);
      const M = (F + headMass(carriageL) * G) * lg;
      return (M * (span / 2)) / (2 * ys.reduce((sum, y) => sum + y * y, 0)) + (arm ? F / (2 * n) : 0);
    };
    const options = [1, 1.3, 1.6, 2].flatMap((k) => [2, 3, 4].flatMap((n) => GUIDES.map(([size, c0]) => ({ size, c0, n, carriageL: roundUp(k * carriageMin, 20) }))))
      .filter((q) => q.carriageL >= q.n * 2.6 * q.size);
    const pick = options.find((q) => q.c0 * 1000 >= 3 * guide(q.carriageL, q.size, q.n)) ?? options[options.length - 1];
    const { size: gs, n: nb, carriageL } = pick;
    const headKg = headMass(carriageL);
    const perBlock = c.add(`Araba başına yük (ray başına ${nb} araba)`, `Load per guide block (${nb} per rail)`, 'P', 'M·y_max/(2·Σy²)', guide(carriageL, gs, nb) / 1000, 'kN', 'statik');
    c.check(`Lineer kızak statik güvenliği (boy ${gs})`, `Linear guide static safety (size ${gs})`, 'f_s', 'C₀/P', pick.c0 / perBlock, 3, '–', 'ISO 14728-2, tipik katalog değeri', { tr: 'Kuvveti veya boğazı azaltın.', en: 'Reduce the force or the throat.' }, true);

    // ── Column ──
    const tableT = 40;
    const free = tableT + daylight + (arm ? reach + ah : carriageL / 2); // head above the base
    const column = (b: number, d: number, t: number) => {
      const A = b * d - (b - 2 * t) * (d - 2 * t);
      const I = (b * d ** 3 - (b - 2 * t) * (d - 2 * t) ** 3) / 12;
      const l = lg + d / 2;
      // Vertical force closes through the table; a radial force of the C-arm may also act sideways at its centre
      const M = Math.max(F * l, arm ? F * free : 0) + headKg * G * l;
      const w = arm ? Math.max((F * free ** 3) / (3 * E_STEEL * I), ((F * l * free) / (E_STEEL * I)) * l) : ((F * l * free) / (E_STEEL * I)) * l + (F * free) / (E_STEEL * A);
      return { A, I, M, l, sigma: F / A + M / (I / (d / 2)), w };
    };
    let [cb, cd, ct] = [800, 1000, 40];
    best = Infinity;
    for (let b = 260; b <= 800; b += 20) for (let d = b; d <= Math.min(1000, 1.6 * b); d += 20) for (const t of PLATES) {
      if (d > 40 * t) continue;
      const q = column(b, d, t);
      if (q.sigma <= S_ALLOW && q.w <= sag / 2 && q.A < best) [cb, cd, ct, best] = [b, d, t, q.A];
    }
    const col = column(cb, cd, ct);
    c.check(`Kolon gerilmesi (kutu ${cb}x${cd}x${ct})`, `Column stress (box ${cb}x${cd}x${ct})`, 'σ', `F/A + M/W, M=${r1(col.M / 1e6)} kNm`, col.sigma, S_ALLOW, 'MPa', 'kiriş teorisi', stiff);

    // ── Base ──
    const front = arm ? stack + reach * 0.8 : reach + 60;
    const tableD = Math.min(or('tableDepth', roundUp(Math.min(1.4 * reach, 2 * (reach - stack)), 10), 'tabla derinliği (mm)', 'table depth (mm)'), 2 * (reach - 20));
    const tableW = or('tableWidth', roundUp(Math.max(500, 1.5 * tableD), 50), 'tabla genişliği (mm)', 'table width (mm)');
    const xFront = arm ? front : reach + tableD / 2 + 40;
    const rear = roundUp(Math.max(150, 0.5 * cd), 10);
    const baseL = xFront + cd + rear;
    const baseW = roundUp(Math.max(arm ? 0 : tableW, cb + 300), 20);
    const bt = Math.max(12, Math.min(20, ct));
    const wBaseOf = (h: number) => (F * col.l ** 3) / (3 * E_STEEL * ((baseW * h ** 3 - (baseW - 2 * bt) * (h - 2 * bt) ** 3) / 12));
    let baseH = arm ? 400 : 700;
    while (baseH < 1000 && wBaseOf(baseH) > sag / 6) baseH += 50;
    const wBase = wBaseOf(baseH);
    const yHead = baseH + free;
    const colTop = yHead + carriageL / 2 + (arm ? travel / 2 : 0) + 120;
    c.check('Takım ucunda toplam esneme', 'Total deflection at the tool', 'δ', `kolon ${col.w.toFixed(2)} + kol ${a.w.toFixed(2)} + kaide ${wBase.toFixed(2)}`, col.w + a.w + wBase, sag, 'mm', arm ? 'Castigliano; sınır R/1000' : 'kiriş teorisi; sınır L/1000', stiff);

    // ── Screw and drive ──
    const Fs = F + headKg * G;
    const Ls = colTop - baseH - 60;
    const euler = (d: number) => (Math.PI ** 2 * E_STEEL * (Math.PI * (0.85 * d) ** 4) / 64) / Ls ** 2;
    const sd = SCREWS.find((d) => euler(d) >= 3 * Fs && Fs / ((Math.PI * (0.85 * d) ** 2) / 4) <= S_ALLOW) ?? SCREWS[SCREWS.length - 1];
    c.check(`Bilyalı vida burkulma güvenliği (Ø${sd})`, `Ball screw buckling safety (Ø${sd})`, 'ν', `π²EI/(L²·F), L=${Math.round(Ls)} mm`, Math.min(999, euler(sd) / Fs), 3, '–', 'Euler, iki ucu mafsallı', { tr: 'Stroku azaltın.', en: 'Shorten the travel.' }, true);
    const P = c.add('Gerekli eksen gücü', 'Required axis power', 'P', '(F+G)·v/η, η=0,85', (Fs * speed) / 1e6 / 0.85, 'kW', 'mekanik');
    const [kW, frame] = pickMotor(P);
    c.check('Seçilen motor', 'Selected motor', 'P_M', `IEC ${frame}`, kW, P, 'kW', 'IEC 60072-1', { tr: 'Eksen hızını düşürün.', en: 'Lower the axis speed.' }, true);

    // ═══ Layout: column front face at x = 0, reach along +X, floor y = 0 ═══
    const m = new MachineModel();
    const dark = { color: COLOR.dark };
    const green = { color: COLOR.accent };
    /** Plate in the XY plane between two z levels; world points. Always extruded along +Z, otherwise the outline is mirrored. */
    const plateXY = (name: string, pts: Pt[], za: number, zb: number, color?: string, note?: string) => {
      const [z0, z1] = [Math.min(za, zb), Math.max(za, zb)];
      const flip = (q: Pt[]) => q.map(([x, y]) => ({ x: -x, y })).reverse();
      const xs = pts.map((q) => q[0]);
      const ys = pts.map((q) => q[1]);
      return m.prism(name, flip(pts), [0, 0, z0], [0, 0, z1], { size: `${r1(Math.max(...xs) - Math.min(...xs))}x${r1(Math.max(...ys) - Math.min(...ys))}x${r1(Math.abs(z1 - z0))}`, color, note }, { up: [0, 1, 0] });
    };
    const xc = -cd / 2;
    const xBack = -cd - rear;
    const xMid = (xFront + xBack) / 2;
    const ft = 25;
    const footL = baseL + 200;
    const footW = baseW + 240;
    const anchorsX = [...new Set([-1, -1 / 3, 1 / 3, 1])].map((k) => k * (footL / 2 - 50));
    m.box('Kaide taban sacı', [footL, ft, footW], [xMid, ft / 2, 0], dark, anchorsX.flatMap((x) => [-1, 1].map((k) => ({ size: 'M20' as const, x: r1(x), y: r1(k * (footW / 2 - 50)) }))));
    const bodyH = baseH - ft - bt;
    // Service opening between the column ribs, above the foot ribs; its cover is screwed on
    const cover: [number, number] = [roundUp(Math.min(400, cd - 2 * ct - 60), 10), roundUp(Math.min(260, bodyH - 210), 10)];
    const coverY = ft + 160 + cover[1] / 2;
    const screws = [-1, 1].flatMap((a) => [-1, 1].map((b) => ({ size: 'M8' as const, face: 'front' as const, x: a * (cover[0] / 2 - 15), y: b * (cover[1] / 2 - 15) })));
    for (const k of [-1, 1]) {
      const side = m.box(k > 0 ? 'Kaide yan sacı (kapaklı)' : 'Kaide yan sacı', [baseL, bodyH, bt], [xMid, ft + bodyH / 2, k * (baseW / 2 - bt / 2)], green,
        k > 0 ? screws.map((q) => ({ ...q, type: 'tap' as const, x: r1(q.x + xc - xMid), y: r1(q.y + coverY - ft - bodyH / 2) })) : []);
      if (k > 0) side.cuts = [{ id: 'service', type: 'rect', face: 'front', x: r1(xc - xMid), y: r1(coverY - ft - bodyH / 2), width: cover[0] - 60, length: cover[1] - 60, depth: bt, isThroughAll: true }];
      // Ribs between the side plate and the foot plate, beside the anchors
      for (const x of anchorsX) {
        const z0 = k * (baseW / 2);
        const xr = Math.max(xBack + bt, Math.min(xFront - bt, xMid + x * 0.82));
        m.prism('Taban takviye üçgeni', [{ x: 0, y: 0 }, { x: k * 100, y: 0 }, { x: k * 100, y: 20 }, { x: k * 20, y: 140 }, { x: 0, y: 140 }], [xr - 5, ft, z0], [xr + 5, ft, z0], { size: '140x100x10', ...dark }, { up: [0, 1, 0] });
      }
    }
    m.box('Kaide ön sacı', [bt, bodyH, baseW - 2 * bt], [xFront - bt / 2, ft + bodyH / 2, 0], green);
    m.box('Kaide arka sacı', [bt, bodyH, baseW - 2 * bt], [xBack + bt / 2, ft + bodyH / 2, 0], green);
    // Ribs continue the column walls into the base
    const ribs = [-ct / 2, -cd + ct / 2, ...(xFront > 500 ? [xFront / 2] : [])];
    for (const x of ribs) m.box('Kaide iç federi', [ct, bodyH, baseW - 2 * bt], [x, ft + bodyH / 2, 0], dark);
    m.box('Kaide üst sacı', [baseL, bt, baseW], [xMid, baseH - bt / 2, 0], green);

    const colH = colTop - baseH;
    const yc = baseH + colH / 2;
    m.box('Kolon ön sacı', [ct, colH, cb], [-ct / 2, yc, 0], green);
    m.box('Kolon arka sacı', [ct, colH, cb], [-cd + ct / 2, yc, 0], green);
    for (const k of [-1, 1]) m.box('Kolon yan sacı', [cd - 2 * ct, colH, ct], [xc, yc, k * (cb / 2 - ct / 2)], green);
    const nDia = Math.max(1, Math.round(colH / (1.3 * cd)) - 1);
    for (let i = 1; i <= nDia; i++) {
      const q = m.box('Kolon iç perdesi', [cd - 2 * ct, 12, cb - 2 * ct], [xc, baseH + (i * colH) / (nDia + 1), 0], dark);
      q.cuts = [{ id: 'bore', type: 'circle', face: 'top', x: 0, y: 0, diameter: roundUp(0.4 * (cb - 2 * ct), 10), depth: 12, isThroughAll: true }];
    }
    // Gussets at the foot of the column
    const gh = Math.min(0.5 * colH, roundUp(1.4 * rear, 10));
    for (const k of [-1, 1]) {
      const z = k * (cb / 2 - 10);
      plateXY('Kolon arka takviyesi', [[-cd, baseH], [-cd, baseH + gh], [-cd - 40, baseH + gh], [xBack + 10, baseH + 40], [xBack + 10, baseH]], z - 7.5, z + 7.5);
      const w = (baseW - cb) / 2 - 20;
      for (const x of [-cd * 0.2, -cd * 0.8]) {
        m.prism('Kolon yan takviyesi', [{ x: 0, y: 0 }, { x: k * w, y: 0 }, { x: k * w, y: 30 }, { x: k * 30, y: gh }, { x: 0, y: gh }], [x - 7.5, baseH, (k * cb) / 2], [x + 7.5, baseH, (k * cb) / 2], { size: `${r1(w)}x${r1(gh)}x15` }, { up: [0, 1, 0] });
      }
    }
    const headPlate = m.box('Kolon baş levhası', [cd + stack + 40, 25, cb + 40], [xc + (stack + 40) / 2, colTop + 12.5, 0], dark);

    // Guides on machined pads
    const zr = roundUp(cb / 2 - gs / 2 - 25, 5);
    const railL = colH - 60;
    const pad = 12;
    const railH = gs;
    for (const k of [-1, 1]) {
      m.box('Kızak oturma laması (işlenmiş)', [pad, railL, gs + 30], [pad / 2, yc, k * zr], { color: COLOR.bright, note: 'Kalınlığa 3 mm işleme payı ekleyin; ray delikleri kaynak ve gerilim gidermeden sonra rayın kataloğuna göre işlenir' });
      m.box(`Lineer ray ${gs}`, [railH, railL, gs], [pad + railH / 2, yc, k * zr], { bought: true, size: `boy ${gs}, L=${Math.round(railL)}`, color: COLOR.bright });
      for (let i = 0; i < nb; i++) m.box(`Kızak arabası ${gs}`, [gs * 0.7, 1.9 * gs, 2 * gs], [pad + railH + gs * 0.35, yHead + (i / (nb - 1) - 0.5) * (carriageL - 2 * gs), k * zr], { bought: true, size: `boy ${gs}`, ...dark });
    }
    const xPlate = pad + railH + 0.7 * gs;
    const plateT = Math.max(25, stack - xPlate);
    const xFace = xPlate + plateT;
    const carW = cb + 40;
    m.box('Araba plakası (işlenmiş)', [plateT, carriageL, carW], [xPlate + plateT / 2, yHead, 0], { color: COLOR.grey, note: 'Kalınlığa 3 mm işleme payı ekleyin; kızak arabası ve somun delikleri işleme merkezinde, katalog ölçüsüne göre' });

    // Ball screw between the guides
    const xs = pad + railH / 2 + 10;
    const yLow = baseH + 60;
    m.round(`Bilyalı vida Ø${sd}x10`, [xs, yLow, 0], [xs, colTop, 0], sd, { bought: true, size: `Ø${sd}x10 L=${Math.round(colTop - yLow)}`, color: COLOR.bright });
    m.box('Vida alt yatağı', [2 * xs, 60, sd + 90], [xs, yLow, 0], { bought: true, size: `Ø${sd} yatak`, ...dark });
    m.box('Vida somunu bloğu', [Math.max(20, xPlate - pad), 90, sd + 60], [(xPlate + pad) / 2, yHead, 0], { bought: true, size: `Ø${sd} somun`, ...dark });
    m.motor(kW, frame, [xs, colTop + 25, 0], [0, 1, 0]);
    // The screw journal passes the head plate to the motor coupling
    headPlate.cuts = [{ id: 'bore', type: 'circle', face: 'top', x: r1(xs - xc - (stack + 40) / 2), y: 0, diameter: roundUp(sd + 20, 5), depth: 25, isThroughAll: true }];

    if (arm) {
      const x0 = xFace + reach + ah;
      const Ro = reach + ah;
      const gap = Math.min(cb - 2 * at, 180); // clear distance of the two ring plates
      const on = (r: number, q: number): Pt => [x0 + r * Math.cos(q), yHead + r * Math.sin(q)];
      // Straight steps stay within 0.1 mm of the arc, fine enough for the laser
      const arc = (r: number, from: number, to: number) => {
        const steps = Math.ceil(Math.abs(to - from) / (2 * Math.acos(1 - 0.1 / r)));
        return Array.from({ length: steps + 1 }, (_, i) => on(r, from + ((to - from) * i) / steps));
      };
      const [q0, q1] = [Math.PI - theta, Math.PI + theta];
      // The back of the ring runs straight into the carriage plate
      const hb = Math.min(carriageL / 2, Ro * 0.6);
      const back = Math.asin(hb / Ro);
      const outer = [...arc(Ro, q0, Math.PI - back), [xFace, yHead + hb] as Pt, [xFace, yHead - hb] as Pt, ...arc(Ro, Math.PI + back, q1), ...arc(reach, q1, q0)];
      for (const k of [-1, 1]) plateXY('C kol yan sacı', outer, k * (gap / 2), k * (gap / 2 + at), COLOR.grey, `İç R${reach}, dış R${Ro}, uçlar yataydan ±${Math.round(180 - (theta * 180) / Math.PI)}°; kontur lazer DXF dosyasında`);
      for (const q of [q0, q1]) {
        const [ux, uy] = [Math.cos(q), Math.sin(q)];
        const [px, py] = on(reach + ah / 2, q + (q === q0 ? 1 : -1) * (10 / Ro));
        m.prism('C kol uç sacı', [{ x: -gap / 2, y: -6 }, { x: gap / 2, y: -6 }, { x: gap / 2, y: 6 }, { x: -gap / 2, y: 6 }], [px - (ux * ah) / 2, py - (uy * ah) / 2, 0], [px + (ux * ah) / 2, py + (uy * ah) / 2, 0], { size: `${ah}x${gap}x12`, ...dark }, { up: [-uy, ux, 0] });
      }
      const bw = gap; // bolted between the two ring plates
      const rect = (w: number, h: number) => [{ x: -w / 2, y: -h / 2 }, { x: w / 2, y: -h / 2 }, { x: w / 2, y: h / 2 }, { x: -w / 2, y: h / 2 }];
      const inset = 0.16; // rad, keeps the outer slides off the end plates
      const [skW, skF] = pickMotor((F * 5) / 1e6 / 0.8);
      for (let i = 0; i < slides; i++) {
        const q = q0 + inset + ((q1 - q0 - 2 * inset) * i) / (slides - 1);
        const p = (r: number): V3 => [...on(r, q), 0] as V3;
        const t: V3 = [-Math.sin(q), Math.cos(q), 0];
        // At the column the unit stays in front of the carriage plate
        const room = Math.cos(q) < -0.75;
        const out = room ? Math.min(Ro - 15, (x0 - xFace - 10) / -Math.cos(q) - bw * 0.6) : Ro + 60;
        m.prism('Radyal kızak gövdesi', rect(bw, 140), p(reach - 40), p(out), { size: `kutu ${bw}x140x20 L=${Math.round(out - reach + 40)}`, note: 'Kaynaklı kutu; mil yatakları gerilim gidermeden sonra işlenir' }, { up: t, inner: rect(bw - 40, 100) });
        m.round('Radyal mil', p(reach - 40 - 0.25 * reach), p(reach - 40), 60, { material: 'C45', color: COLOR.bright });
        m.round('Takım tutucu', p(reach - 80 - 0.25 * reach), p(reach - 40 - 0.25 * reach), 110, { material: 'C45', ...dark });
        const fr = Math.min(skF, 90);
        if (!room) m.motor(skW, fr, p(out), [Math.cos(q), Math.sin(q), 0]);
        else {
          // No room behind it: the motor stands on the unit, between the two ring plates
          const s = p(out - 1.1 * fr);
          m.motor(skW, fr, [s[0] + t[0] * 70, s[1] + t[1] * 70, 0], t);
        }
      }
      as.push({ tr: 'radyal eksen hızı 5 mm/s', en: 'radial axis speed 5 mm/s' });
    } else {
      const gap = roundUp(0.5 * cb, 10);
      const yb = yHead - carriageL / 2 + 20;
      const x1 = reach + 110;
      for (const k of [-1, 1]) plateXY('Baş konsolu yan sacı', [[xFace, yb], [x1, yb], [x1, yb + 0.45 * ah], [xFace + 60, yb + ah], [xFace, yb + ah]], k * (gap / 2), k * (gap / 2 + at), COLOR.grey);
      m.box('Baş konsolu alt sacı', [x1 - xFace, 20, gap], [(x1 + xFace) / 2, yb + 10, 0], { color: COLOR.grey });
      m.box('Baş konsolu ön sacı', [20, 0.45 * ah - 20, gap], [x1 - 10, yb + 20 + (0.45 * ah - 20) / 2, 0], { color: COLOR.grey });
      m.box('Takım bağlama plakası', [200, 30, gap + 2 * at], [reach, yb - 15, 0], { material: 'C45', color: COLOR.bright }, tap('M12', [[-75, -60], [75, -60], [75, 60], [-75, 60]]));
      const holes = grid(tableD, tableW, Math.max(100, roundUp(Math.max(tableW, tableD) / 5, 10)));
      m.box('Tabla (işlenmiş)', [tableD, tableT, tableW], [reach, baseH + tableT / 2, 0], { color: COLOR.bright }, tap('M12', holes));
    }

    // Covers, terminal box
    m.box('Kaide servis kapağı', [...cover, 3], [xc, coverY, baseW / 2 + 1.5], { color: COLOR.bright }, screws);
    m.box('Elektrik panosu', [Math.min(400, cd), Math.min(600, colH * 0.4), 210], [xc, baseH + gh + Math.min(600, colH * 0.4) / 2 + 20, -(cb / 2 + 105)], { bought: true, size: 'IP54 pano', color: COLOR.bright });

    const bom = m.bom();
    const kg = bom.reduce((s, l) => s + (l.massKg ?? 0), 0);
    if (arm) {
      const Ta = c.add('Ankraj çekmesi (devrilme)', 'Anchor tension (overturning)', 'F_t', '(F·h − 0,9·G·L/2)/(0,85·L)/2', Math.max(0, (F * yHead - (0.9 * kg * G * footL) / 2) / (0.85 * footL) / 2) / 1000, 'kN', 'statik');
      c.check('Ankraj M20 8.8', 'Anchor M20 8.8', 'F_t', '0,9·A_s·f_ub/γ', Ta, (0.9 * 245 * 800) / 1250, 'kN', 'EN 1993-1-8 3.6', { tr: 'Kaideyi uzatın veya yüksekliği azaltın.', en: 'Lengthen the base or reduce the height.' });
    }
    const size = `${r1(ton)} ton, ${arm ? 'R' : ''}${r1(reach)} mm`;

    return {
      title: arm ? { tr: `C Kollu Makine Gövdesi ${size}`, en: `C-Arm Machine Body ${size}` } : { tr: `Kolonlu Makine Gövdesi ${size}`, en: `Column Machine Body ${size}` },
      summary: {
        tr: `Kolon kaynaklı kutu ${cb}x${cd}x${ct} mm, ${arm ? `C kol 2 sac ${ah}x${at} mm, ${slides} radyal kızak` : `baş konsolu 2 sac ${ah}x${at} mm`}, kızak ${gs}, bilyalı vida Ø${sd}, ${kW} kW eksen motoru, ${Math.round(kg)} kg kaynaklı gövde.`,
        en: `Welded box column ${cb}x${cd}x${ct} mm, ${arm ? `C-arm of 2 plates ${ah}x${at} mm, ${slides} radial slides` : `head bracket of 2 plates ${ah}x${at} mm`}, guides size ${gs}, ball screw Ø${sd}, ${kW} kW axis motor, ${Math.round(kg)} kg welded body.`,
      },
      values: { force: ton, reach, daylight, travel, tableWidth: tableW, tableDepth: tableD, speed, head: arm ? 2 : 1, ...(arm ? { slides } : {}) },
      calc: c.rows,
      parts: m.parts,
      bom,
      dims: [
        { view: 'front', a: [xBack, 0, 0], b: [xFront, 0, 0], row: -1 },
        { view: 'front', a: [xBack, 0, 0], b: [xBack, colTop, 0], row: 0.8 },
        { view: 'side', a: [0, 0, -footW / 2], b: [0, 0, footW / 2], row: -1 },
      ],
      assumed: [...as, { tr: `S235 gövde, tekrarlı yük için izin verilen gerilme ${S_ALLOW} MPa; kaynaktan sonra gerilim giderme ve kızak yüzeylerinin işlenmesi`, en: `S235 body, ${S_ALLOW} MPa allowed for repeated load; stress relief after welding, then machining of the guide faces` }],
      notChecked: {
        tr: 'kaynak dikişleri ve yorulma, titreşim, kızak ve vida ömrü, cıvatalar, yan yükler, iş güvenliği (EN ISO 12100)',
        en: 'welds and fatigue, vibration, life of guides and screw, bolts, side loads, safety (EN ISO 12100)',
      },
      standards: ['ISO 3408-2', 'ISO 14728-2', 'IEC 60072-1', 'EN 10025-2'],
    };
  },
};
