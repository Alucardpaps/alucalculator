/**
 * H-frame hydraulic press: two box columns between two pairs of web plates,
 * cylinder in the head, power unit beside the frame.
 *
 * Scientific tier: simply supported beam with shear deflection (Timoshenko),
 * closed-frame column moment, Lamé cylinder, Roark end plate, Euler rod.
 * The allowable frame stress is a design choice that leaves room for fatigue;
 * it is not a fatigue verification.
 */

import { clampedPlateThickness, E_STEEL, G, G_STEEL, nextOf, pickMotor, roundUp, thickCylinderOuter } from '../machineCalc';
import { CalcSheet, COLOR, MachineModel } from '../machineModel';
import { r1, type Bi } from '../../local/localPartBase';
import type { MachineDef } from '../machineTypes';

/** ISO 3320 bores and rods. */
const BORES = [40, 50, 63, 80, 100, 125, 160, 200, 250, 320, 400, 500];
const RODS = [20, 22, 25, 28, 32, 36, 40, 45, 50, 56, 63, 70, 80, 90, 100, 110, 125, 140, 160, 180, 200, 220, 250, 280, 320, 360];
const PLATES = [12, 15, 20, 25, 30, 35, 40, 50, 60, 80];
const TANKS = [25, 40, 63, 100, 160, 250, 400, 630, 1000];
const S_ALLOW = 140; // S355 frame, repeated load
const S_CYL = 355 / 2;

/** Box column of a closed symmetric frame: half the force plus the corner moment. */
function column(b: number, t: number, d: number, F: number, Ib: number, L: number, H: number) {
  const A = b * d - (b - 2 * t) * (d - 2 * t);
  const I = (d * b ** 3 - (d - 2 * t) * (b - 2 * t) ** 3) / 12;
  const [kc, kb] = [I / H, Ib / L];
  const M = ((F * L) / 8) * (kc / (kc + kb));
  return { A, M, sigma: F / 2 / A + M / (I / (b / 2)) };
}

export const hydraulicPress: MachineDef = {
  id: 'hydraulic-press',
  name: { tr: 'Hidrolik Pres', en: 'Hydraulic Press' },
  match: /\bpres(?:i|in|ini|ler|leri)?\b|\bpress\b/,
  params: [
    { key: 'force', tr: 'Pres kuvveti', en: 'Press force', dim: 'mass', unit: 'ton', scale: 0.001, min: 5, max: 1000, words: '(?:pres |baski )?kuvvet\\w*|tonaj\\w*|kapasite\\w*|baski guc\\w*|force|tonnage|capacity', bare: true },
    { key: 'bedWidth', tr: 'Tabla genişliği (kolon arası)', en: 'Bed width (between columns)', dim: 'length', unit: 'mm', min: 300, max: 3000, words: '(?:tabla |kolon )?genisli\\w*|genislet\\w*|daralt\\w*|kolon ara\\w*|(?:bed |table )?width|wide\\w*|between columns' },
    { key: 'bedDepth', tr: 'Tabla derinliği', en: 'Bed depth', dim: 'length', unit: 'mm', min: 200, max: 2000, words: '(?:tabla )?derinli\\w*|(?:bed |table )?depth' },
    { key: 'daylight', tr: 'Açıklık (daylight)', en: 'Daylight', dim: 'length', unit: 'mm', min: 150, max: 2500, words: 'acikli\\w*|(?:calisma )?yuksekli\\w*|daylight|opening|height' },
    { key: 'stroke', tr: 'Strok', en: 'Stroke', dim: 'length', unit: 'mm', min: 50, max: 2000, words: 'strok\\w*|kurs(?:u|unu|lu)?(?![a-z])|uzat\\w*|kisalt\\w*' },
    { key: 'pressure', tr: 'Sistem basıncı', en: 'System pressure', dim: 'pressure', unit: 'bar', min: 60, max: 350, words: '(?:sistem |calisma )?basin\\w*|(?:system )?pressure', bare: true },
    { key: 'pressSpeed', tr: 'Presleme hızı', en: 'Pressing speed', dim: 'speed', unit: 'mm/s', scale: 1000, min: 1, max: 100, words: '(?:presleme |baski )?hiz\\w*|yavaslat\\w*|(?:pressing )?speed|faster|slower', bare: true },
  ],
  chain: ['bedWidth', 'bedDepth'],
  example: {
    tr: '100 ton hidrolik pres, tabla 1000x600 mm, strok 400 mm, 250 bar',
    en: '100 ton hydraulic press, bed 1000x600 mm, stroke 400 mm, 250 bar',
  },

  build(g) {
    const as: Bi[] = [];
    const or = (key: string, def: number, tr: string, en: string) => {
      if (g[key] != null) return g[key];
      as.push({ tr: `${tr} ${def}`, en: `${en} ${def}` });
      return def;
    };
    const ton = or('force', 60, 'kuvvet (ton)', 'force (ton)');
    const W = or('bedWidth', 800, 'tabla genişliği (mm)', 'bed width (mm)');
    const stroke = or('stroke', 300, 'strok (mm)', 'stroke (mm)');
    const daylight = Math.max(or('daylight', Math.max(500, stroke + 150), 'açıklık (mm)', 'daylight (mm)'), stroke + 20);
    if (g.daylight != null && daylight !== g.daylight) as.push({ tr: `açıklık strok için ${daylight} mm yapıldı`, en: `daylight raised to ${daylight} mm for the stroke` });
    const pSys = or('pressure', 250, 'basınç (bar)', 'pressure (bar)');
    const v = or('pressSpeed', 8, 'presleme hızı (mm/s)', 'pressing speed (mm/s)');
    const F = ton * 1000 * G;
    const c = new CalcSheet();

    // ── Cylinder ──
    const p = pSys / 10;
    const boreReq = c.add('Gerekli piston çapı', 'Required bore', 'D', `√(4F/(π·p)), F=${Math.round(F / 1000)} kN`, Math.sqrt((4 * F) / (Math.PI * p)), 'mm', 'statik');
    const D = nextOf(BORES, boreReq);
    c.check('Seçilen piston çapı', 'Selected bore', 'D', 'standart seri', D, boreReq, 'mm', 'ISO 3320', { tr: 'Basıncı artırın veya çift silindir kullanın.', en: 'Raise the pressure or use two cylinders.' }, true);
    const area = (Math.PI * D * D) / 4;
    const pWork = c.add('Nominal kuvvette basınç', 'Pressure at nominal force', 'p', 'F/A', (F / area) * 10, 'bar', 'statik');
    const Do = roundUp(Math.max(thickCylinderOuter(D, p, S_CYL), D + 10), 5);
    c.add('Gömlek dış çapı', 'Barrel outer diameter', 'D_o', `D·√(σ/(σ−2p)), σ=${r1(S_CYL)} MPa (S355, ν=2)`, Do, 'mm', 'Lamé, Tresca');
    const cap = roundUp(clampedPlateThickness(D, p, S_CYL), 5);
    c.add('Dip kapak kalınlığı', 'End cap thickness', 't', 'R·√(0,75p/σ)', cap, 'mm', 'Roark, ankastre plaka');
    const Lk = 2 * stroke;
    const euler = (d: number) => (Math.PI ** 2 * E_STEEL * ((Math.PI * d ** 4) / 64)) / Lk ** 2;
    const rodSize = RODS.filter((d) => d < D);
    const rod = rodSize.find((d) => d >= 0.6 * D && euler(d) >= 3.5 * F && F / ((Math.PI * d * d) / 4) <= S_ALLOW) ?? rodSize[rodSize.length - 1];
    c.check(`Piston kolu burkulma güvenliği (Ø${rod})`, `Rod buckling safety (Ø${rod})`, 'ν', `π²EI/(L_k²·F), L_k=2·strok=${Lk} mm`, Math.min(euler(rod) / F, 999), 3.5, '–', 'Euler', { tr: 'Stroku azaltın veya basıncı düşürüp çapı büyütün.', en: 'Shorten the stroke, or lower the pressure for a larger bore.' }, true);

    // ── Frame ──
    const dc = roundUp(Math.max(Do + 60, 160), 10); // clear distance between the two webs = column depth
    const depthMin = dc + 30;
    const bedDepth = Math.max(or('bedDepth', roundUp(Math.max(0.6 * W, depthMin), 10), 'tabla derinliği (mm)', 'bed depth (mm)'), depthMin);
    if (g.bedDepth != null && bedDepth !== g.bedDepth) as.push({ tr: `tabla derinliği silindir sığsın diye ${bedDepth} mm yapıldı`, en: `bed depth raised to ${bedDepth} mm to fit the cylinder` });
    const beam = (h: number, t: number, bc: number) => {
      const tf = Math.min(40, t);
      const net = dc - Do; // flange left beside the cylinder
      const I = (2 * t * h ** 3) / 12 + 2 * ((net * tf ** 3) / 12 + net * tf * ((h - tf) / 2) ** 2);
      const L = W + bc;
      return {
        tf, I, L,
        sigma: (F * L) / 4 / (I / (h / 2)),
        tau: (1.5 * (F / 2)) / (2 * t * h),
        w: (F * L ** 3) / (48 * E_STEEL * I) + (1.2 * F * L) / (4 * G_STEEL * 2 * t * h),
      };
    };
    const frameHeight = (h: number) => daylight + h + 150;
    // Beam and column depend on each other through the corner moment and the span
    let [bc, ct, h, t] = [120, 10, 1500, 80];
    for (let round = 0; round < 4; round++) {
      let best = Infinity;
      [h, t] = [1500, 80];
      for (let q = 150; q <= 1500; q += 50) {
        for (const w of PLATES) {
          if (q > 18 * w) continue; // stocky webs need no stiffeners
          const b = beam(q, w, bc);
          const a = 2 * w * q + 2 * dc * b.tf;
          if (b.sigma <= S_ALLOW && b.tau <= 80 && b.w <= b.L / 1000 && a < best) [h, t, best] = [q, w, a];
        }
      }
      const b = beam(h, t, bc);
      best = Infinity;
      [bc, ct] = [500, 50];
      for (const cb of [100, 120, 150, 180, 200, 250, 300, 350, 400, 500]) {
        for (const w of [10, 12, 15, 20, 25, 30, 40, 50]) {
          if (cb <= 4 * w) continue;
          const col = column(cb, w, dc, F, b.I, b.L, frameHeight(h));
          if (col.sigma <= S_ALLOW && col.A < best) [bc, ct, best] = [cb, w, col.A];
        }
      }
    }
    const b = beam(h, t, bc);
    const fixBeam = { tr: 'Tabla genişliğini azaltın; bu kuvvet için dört kolonlu gövde düşünün.', en: 'Reduce the bed width; consider a four-column frame for this force.' };
    c.check(`Üst ve alt kiriş gerilmesi (2 sac ${h}x${t})`, `Head and bed beam stress (2 webs ${h}x${t})`, 'σ', `F·L/(4·W), L=${Math.round(b.L)} mm`, b.sigma, S_ALLOW, 'MPa', 'kiriş teorisi, S355 kabulü', fixBeam);
    c.check('Kiriş kayma gerilmesi', 'Beam shear stress', 'τ', '1,5·(F/2)/(2·t·h)', b.tau, 80, 'MPa', 'kiriş teorisi', fixBeam);
    c.check('Kiriş sehimi (kesme dahil)', 'Beam deflection (with shear)', 'w', 'FL³/48EI + 1,2FL/4GA', b.w, b.L / 1000, 'mm', 'Timoshenko; sınır L/1000', fixBeam);
    const col = column(bc, ct, dc, F, b.I, b.L, frameHeight(h));
    c.check(`Kolon gerilmesi (kutu ${bc}x${dc}x${ct})`, `Column stress (box ${bc}x${dc}x${ct})`, 'σ', `F/2A + M/W, M=${r1(col.M / 1e6)} kNm`, col.sigma, S_ALLOW, 'MPa', 'kapalı çerçeve', fixBeam);

    // ── Hydraulics ──
    const flow = c.add('Pompa debisi', 'Pump flow', 'Q', 'A·v', (area * v * 60) / 1e6, 'l/dk', 'hidrolik');
    const P = c.add('Gerekli motor gücü', 'Required motor power', 'P', 'p·Q/(600·η), η=0,85', (pWork * flow) / 510, 'kW', 'hidrolik');
    const [kW, frame] = pickMotor(P);
    c.check('Seçilen motor', 'Selected motor', 'P_M', `IEC ${frame}`, kW, P, 'kW', 'IEC 60072-1', { tr: 'Presleme hızını düşürün veya iki pompa kullanın.', en: 'Lower the pressing speed or use two pumps.' }, true);
    const tank = nextOf(TANKS, Math.max(4 * flow, (1.5 * area * stroke) / 1e6));
    c.add('Yağ tankı', 'Oil tank', 'V', 'maks(4·Q; 1,5·silindir hacmi)', tank, 'l', 'uygulama değeri');

    // ═══ Layout: floor y = 0, load axis x = z = 0 ═══
    const m = new MachineModel();
    const steel = { material: 'S355' };
    const tableT = roundUp(Math.max(40, 0.2 * D), 10);
    const bedTop = Math.max(750, h + 60);
    const tableTop = bedTop + tableT;
    const ramT = roundUp(Math.max(40, 0.3 * D), 10);
    const flangeT = roundUp(Math.max(30, 0.15 * D), 5);
    const rodOut = 30;
    const yT = tableTop + daylight + ramT + rodOut + flangeT; // underside of the head
    const headTop = yT + h;
    const y0 = yT - flangeT; // lower end of the barrel
    const barrel = stroke + roundUp(0.8 * D, 10) + 60;
    const xc = (W + bc) / 2;
    const zw = dc / 2 + t / 2;
    const rect = (w: number, d: number) => [[-w, -d], [w, -d], [w, d], [-w, d]].map(([x, y]) => ({ x: x / 2, y: y / 2 }));
    for (const k of [-1, 1]) {
      m.prism('Kolon (kaynaklı kutu)', rect(bc, dc), [k * xc, 20, 0], [k * xc, headTop, 0], { size: `${bc}x${dc}x${ct} L=${r1(headTop - 20)}`, ...steel }, { inner: rect(bc - 2 * ct, dc - 2 * ct), up: [0, 0, 1] });
      m.box('Ayak sacı', [bc + 120, 20, dc + 2 * t + 160], [k * xc, 10, 0], { ...steel, color: COLOR.dark }, [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([a, d]) => ({ size: 'M20', x: a * (bc / 2 + 30), y: d * (dc / 2 + t + 45) })));
      m.box('Üst kiriş yan sacı', [W + 2 * bc, h, t], [0, yT + h / 2, k * zw], { ...steel, color: COLOR.drive });
      m.box('Alt kiriş yan sacı', [W + 2 * bc, h, t], [0, bedTop - h / 2, k * zw], { ...steel, color: COLOR.drive });
      m.box('Kızak pabucu', [18, ramT + 60, dc * 0.6], [k * (W / 2 - 9), y0 - rodOut - ramT / 2, 0], { bought: true, size: 'bronz', color: COLOR.motor });
    }
    const flangePlate = (name: string, y: number, bore: number) => {
      const q = m.box(name, [W, b.tf, dc], [0, y, 0], steel);
      if (bore) q.cuts = [{ id: 'bore', type: 'circle', face: 'top', x: 0, y: 0, diameter: bore, depth: b.tf, isThroughAll: true }];
    };
    flangePlate('Üst kiriş alt sacı', yT + b.tf / 2, Do + 2);
    flangePlate('Üst kiriş üst sacı', headTop - b.tf / 2, Do + 2);
    flangePlate('Alt kiriş üst sacı', bedTop - b.tf / 2, 0);
    flangePlate('Alt kiriş alt sacı', bedTop - h + b.tf / 2, 0);
    const pitch = Math.max(150, roundUp(W / 6, 10));
    const side2 = Math.floor((W / 2 - 50) / pitch);
    const holes = Array.from({ length: 2 * side2 + 1 }, (_, i) => (i - side2) * pitch).flatMap((x) =>
      [-1, 1].map((z) => ({ size: 'M16' as const, type: 'tap' as const, x, y: r1(z * bedDepth * 0.35) })));
    m.box('Pres tablası', [W, tableT, bedDepth], [0, bedTop + tableT / 2, 0], { ...steel, color: COLOR.bright }, holes);

    const cy = { ...steel, color: COLOR.motor };
    m.round('Silindir gömleği', [0, y0, 0], [0, y0 + barrel, 0], Do, cy, D);
    m.round('Silindir flanşı', [0, y0, 0], [0, yT, 0], Math.min(dc + 2 * t, Do + 90), cy, Do);
    m.round('Silindir dip kapağı', [0, y0 + barrel, 0], [0, y0 + barrel + cap, 0], Do, cy);
    m.round('Boğaz burcu', [0, y0, 0], [0, y0 + 0.3 * D, 0], D, { bought: true, color: COLOR.dark }, rod);
    const ramTop = y0 - rodOut;
    const pistonAt = y0 + barrel - 10 - 0.35 * D;
    m.round(`Piston kolu Ø${rod}`, [0, ramTop, 0], [0, pistonAt, 0], rod, { material: 'C45', color: COLOR.bright });
    m.round(`Piston Ø${D}`, [0, pistonAt, 0], [0, pistonAt + 0.35 * D, 0], D, { material: 'C45', color: COLOR.grey });
    m.box('Koç plakası', [W - 36, ramT, Math.min(bedDepth, dc + 2 * t)], [0, ramTop - ramT / 2, 0], { ...steel, color: COLOR.bright });

    // Power unit beside the frame
    const side = Math.cbrt((tank * 1e6) / 0.9);
    const ux = xc + bc / 2 + 350 + side / 2;
    m.box('Yağ tankı', [side, side * 0.9, side], [ux, side * 0.45, 0], { size: `${tank} litre`, color: COLOR.drive, bought: true });
    m.motor(kW, frame, [ux, side * 0.9, 0], [0, 1, 0]);
    const [hx, hz] = [ux - side * 0.3, side * 0.3];
    m.box('Valf bloğu', [120, 140, 120], [hx, side * 0.9 + 70, hz], { bought: true, size: 'NG6/NG10', color: COLOR.dark });
    const hose = { bought: true, size: 'SAE 100 R2', color: COLOR.rubber };
    const yh = y0 + barrel - 40;
    m.round('Basınç hattı', [hx, side * 0.9 + 140, hz], [hx, yh, hz], 30, hose);
    m.round('Basınç hattı', [hx, yh, hz], [hx, yh, 0], 30, hose);
    m.round('Basınç hattı', [hx, yh, 0], [Do / 2, yh, 0], 30, hose);
    m.box('Kumanda kutusu', [80, 400, Math.min(300, dc + 2 * t)], [xc + bc / 2 + 40, 1200, 0], { bought: true, size: 'çift el kumanda', color: COLOR.accent });

    return {
      title: { tr: `Hidrolik Pres ${r1(ton)} ton, tabla ${r1(W)}x${r1(bedDepth)} mm`, en: `Hydraulic Press ${r1(ton)} ton, bed ${r1(W)}x${r1(bedDepth)} mm` },
      summary: {
        tr: `Ø${D}/Ø${rod}x${stroke} silindir, ${Math.round(pWork)} bar, kirişler 2 sac ${h}x${t} mm, kolonlar ${bc}x${dc}x${ct} mm, ${kW} kW ve ${tank} l hidrolik ünite.`,
        en: `Ø${D}/Ø${rod}x${stroke} cylinder, ${Math.round(pWork)} bar, beams of 2 webs ${h}x${t} mm, columns ${bc}x${dc}x${ct} mm, ${kW} kW and ${tank} l power unit.`,
      },
      values: { force: ton, bedWidth: W, bedDepth, daylight, stroke, pressure: pSys, pressSpeed: v },
      calc: c.rows,
      parts: m.parts,
      bom: m.bom(),
      dims: [
        { view: 'front', a: [-W / 2, tableTop, 0], b: [W / 2, tableTop, 0], row: 0 },
        { view: 'front', a: [-W * 0.3, tableTop, 0], b: [-W * 0.3, tableTop + daylight, 0], row: 0 },
        { view: 'side', a: [0, tableTop, -bedDepth / 2], b: [0, tableTop, bedDepth / 2], row: 0 },
      ],
      assumed: [...as, { tr: `S355 gövde, tekrarlı yük için izin verilen gerilme ${S_ALLOW} MPa`, en: `S355 frame, ${S_ALLOW} MPa allowed for repeated load` }],
      notChecked: {
        tr: 'kaynak dikişleri ve yorulma (EN 1993-1-9), eksantrik yük, flanş cıvataları, hidrolik devre, iş güvenliği (EN ISO 16092-3)',
        en: 'welds and fatigue (EN 1993-1-9), off-centre load, flange bolts, hydraulic circuit, safety (EN ISO 16092-3)',
      },
      standards: ['ISO 3320', 'IEC 60072-1', 'EN 10025-2'],
    };
  },
};
