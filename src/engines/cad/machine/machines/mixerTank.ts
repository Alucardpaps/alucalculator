/**
 * Atmospheric mixing tank with a top-entry pitched-blade agitator.
 *
 * Scientific tier: power number, fluid-force moment and the 65 % critical speed
 * rule after the Handbook of Industrial Mixing; membrane stress for the shell;
 * Klöpper head geometry after DIN 28011. Not a pressure vessel.
 */

import type { Point2D } from '@/design-studio/designStore';
import { UPN_PROFILES } from '@/data/steelProfileStandards';
import { columnResistance, E_STEEL, G, MOTOR_RPM, nextOf, pickMotor, powerNumberPbt, roundUp } from '../machineCalc';
import { CalcSheet, COLOR, MachineModel } from '../machineModel';
import { PN16, r1, type Bi } from '../../local/localPartBase';
import type { MachineDef } from '../machineTypes';

const SHAFTS = [20, 25, 30, 35, 40, 45, 50, 55, 60, 70, 80, 90, 100, 110, 125, 140, 160];
const TAU = 41; // 1.4301, MPa
const SIG = 69;
const SS = { material: '1.4301' };

/** Klöpper head hanging down from y = 0: inner or outer contour from the rim to the axis. */
function kloepper(D: number, offset: number): Point2D[] {
  const [R, r] = [D - offset, 0.1 * D - offset];
  const yc = Math.sqrt(0.81 - 0.16) * D; // crown centre above the rim
  const end = Math.atan2(yc, 0.4 * D);
  const pts: Point2D[] = [];
  for (let i = 0; i <= 6; i++) { const a = (end * i) / 6; pts.push({ x: 0.4 * D + r * Math.cos(a), y: -r * Math.sin(a) }); }
  for (let i = 1; i <= 10; i++) { const a = end + ((Math.PI / 2 - end) * i) / 10; pts.push({ x: Math.max(0, R * Math.cos(a)), y: yc - R * Math.sin(a) }); }
  return pts;
}

export const mixerTank: MachineDef = {
  id: 'mixer-tank',
  name: { tr: 'Karıştırıcılı Tank', en: 'Mixing Tank' },
  match: /karistiric\w*|karistirma|mikser|mixer|mixing|agitat|reaktor|reactor/,
  params: [
    { key: 'volume', tr: 'Sıvı hacmi', en: 'Liquid volume', dim: 'volume', unit: 'l', min: 50, max: 30000, words: '(?:sivi |tank )?hac(?:im|mi)\\w*|kapasite\\w*|volume|capacity', bare: true },
    { key: 'diameter', tr: 'Tank çapı', en: 'Tank diameter', dim: 'length', unit: 'mm', min: 350, max: 3500, words: '(?:tank )?cap\\w*|(?:tank )?diameter|genislet\\w*|daralt\\w*' },
    { key: 'viscosity', tr: 'Viskozite', en: 'Viscosity', dim: 'viscosity', unit: 'mPa·s', min: 0.3, max: 20000, words: 'viskozite\\w*|viscosity', bare: true },
    { key: 'density', tr: 'Yoğunluk', en: 'Density', dim: 'density', unit: 't/m³', min: 0.6, max: 2.2, words: 'yogunlu\\w*|density', bare: true },
    { key: 'rpm', tr: 'Karıştırıcı devri', en: 'Agitator speed', dim: 'rpm', unit: 'd/dk', min: 10, max: 400, words: '(?:karistirici )?dev(?:ir|ri)\\w*|hiz\\w*|yavaslat\\w*|(?:agitator )?speed|faster|slower', bare: true },
    { key: 'clearance', tr: 'Taban altı boşluk', en: 'Clearance below the tank', dim: 'length', unit: 'mm', min: 200, max: 2500, words: 'ayak (?:boyu|yuksekli)\\w*|yerden yuksekli\\w*|alt(?:i)? bosluk\\w*|clearance|leg (?:height|length)|yuksekli\\w*|yukselt\\w*|alcalt\\w*' },
  ],
  chain: ['diameter'],
  example: {
    tr: '2000 litre karıştırıcılı tank, viskozite 500 cP, yoğunluk 1,1 t/m³',
    en: '2000 litre mixing tank, viscosity 500 cP, density 1.1 t/m³',
  },

  build(g) {
    const as: Bi[] = [];
    const or = (key: string, def: number, tr: string, en: string) => {
      if (g[key] != null) return g[key];
      as.push({ tr: `${tr} ${def}`, en: `${en} ${def}` });
      return def;
    };
    const V = or('volume', 1000, 'sıvı hacmi (litre)', 'liquid volume (litres)');
    const mu = or('viscosity', 100, 'viskozite (mPa·s)', 'viscosity (mPa·s)');
    const rho = or('density', 1, 'yoğunluk (t/m³)', 'density (t/m³)');
    const c = new CalcSheet();

    // ── Vessel: liquid depth about equal to the diameter ──
    const D = g.diameter ?? roundUp(Math.cbrt((V * 1e6) / 0.7334), 50);
    const headV = 0.1 * D ** 3;
    const hLiq = Math.max(50, (V * 1e6 - headV) / ((Math.PI * D * D) / 4));
    const depth = hLiq + 0.194 * D;
    c.add('Tank iç çapı', 'Tank inner diameter', 'D', 'sıvı yüksekliği ≈ çap', D, 'mm', 'uygulama değeri');
    c.add('Sıvı yüksekliği', 'Liquid depth', 'H_s', '(V−0,1D³)/(πD²/4)+0,194D', depth, 'mm', 'DIN 28011');
    c.check('Yükseklik/çap oranı', 'Depth to diameter ratio', 'H/D', 'tek kanat için', depth / D, 1.4, '–', 'Handbook of Industrial Mixing', { tr: 'Tank çapını büyütün; tek kanat bu derinliği karıştırmaz.', en: 'Use a larger diameter; one impeller cannot mix this depth.' });
    const pHydro = (rho * 1000 * G * depth) / 1000 / 1e6; // MPa
    const tReq = c.add('Hidrostatik gövde kalınlığı', 'Hydrostatic shell thickness', 't', `ρ·g·H·D/(2·σ·v), σ=150 MPa, v=0,85`, (pHydro * D) / (2 * 150 * 0.85), 'mm', 'zar gerilmesi');
    const t = Math.max(D <= 1200 ? 3 : D <= 2000 ? 4 : D <= 2800 ? 5 : 6, Math.ceil(tReq));
    c.check('Seçilen sac kalınlığı', 'Selected sheet', 't', 'en az, rijitlik için', t, tReq, 'mm', 'uygulama değeri', { tr: 'Sacı kalınlaştırın.', en: 'Use thicker sheet.' }, true);

    // ── Agitator ──
    const d = roundUp(D * 0.35, 10);
    const n = g.rpm ?? Math.min(350, Math.max(20, Math.round((60 * 3500) / (Math.PI * d) / 5) * 5));
    if (g.rpm == null) as.push({ tr: 'kanat çevre hızı 3,5 m/s (orta şiddette karıştırma)', en: 'tip speed 3.5 m/s (medium agitation)' });
    const N = n / 60;
    const dm = d / 1000;
    const Re = c.add('Reynolds sayısı', 'Reynolds number', 'Re', `ρ·n·d²/μ, d=${d} mm, n=${n} d/dk`, (rho * 1000 * N * dm * dm) / (mu / 1000), '–', 'Handbook of Industrial Mixing');
    const Np = c.add('Güç sayısı (4 kanat 45°)', 'Power number (4 blades 45°)', 'N_p', '1,27+44,5/Re', powerNumberPbt(Re), '–', 'Handbook of Industrial Mixing');
    const Pw = c.add('Karıştırma gücü', 'Mixing power', 'P', 'N_p·ρ·n³·d⁵', (Np * rho * 1000 * N ** 3 * dm ** 5) / 1000, 'kW', 'Handbook of Industrial Mixing');
    c.add('Hacimsel güç', 'Power per volume', 'P/V', '', (Pw * 1000) / (V / 1000), 'W/m³', 'Handbook of Industrial Mixing');
    const [kW, frame] = pickMotor((Pw * 1.25) / 0.85);
    c.check('Seçilen motor', 'Selected motor', 'P_M', `1,25·P/0,85; IEC ${frame}`, kW, (Pw * 1.25) / 0.85, 'kW', 'IEC 60072-1', { tr: 'Devri düşürün.', en: 'Lower the speed.' }, true);
    const ratio = c.add('Redüktör oranı', 'Gear ratio', 'i', `${MOTOR_RPM}/${n}`, MOTOR_RPM / n, '–', 'kinematik');

    // ── Shaft: overhung from the gear unit ──
    const free = roundUp(Math.max(150, 0.15 * D), 10);
    const shellH = roundUp(hLiq + free, 10);
    const impY = 0.3 * D - 0.194 * D; // impeller above the rim of the head
    const bridge = 120;
    const Ls = shellH + bridge - impY;
    const a = Math.max(200, 0.25 * Ls); // bearing distance inside the mixer gear unit
    const T = (9550 * kW * 1000) / n; // full motor torque
    const M = (0.3 * T * Ls * 1.5) / d;
    const dTau = Math.cbrt((16 * Math.hypot(T, M)) / (Math.PI * TAU));
    const dSig = Math.cbrt((16 * (M + Math.hypot(T, M))) / (Math.PI * SIG));
    const dReq = c.add('Mil çapı (dayanım)', 'Shaft diameter (strength)', 'd_s', `T=${Math.round(T / 1000)} Nm, M=0,3·T·L/d·1,5=${Math.round(M / 1000)} Nm, τ=${TAU}, σ=${SIG} MPa`, Math.max(dTau, dSig), 'mm', 'Handbook of Industrial Mixing');
    const [bw, bt] = [roundUp(0.2 * d, 5), Math.max(4, roundUp(d / 80, 1))];
    const impKg = (4 * (d / 2) * bw * bt * 7.93) / 1e6 + 2 * (d / 300) ** 2;
    const critical = (ds: number) => {
      const k = (3 * E_STEEL * 0.95 * ((Math.PI * ds ** 4) / 64)) / (Ls ** 2 * (Ls + a)); // N/mm
      const shaftKg = (((Math.PI * ds * ds) / 4) * Ls * 7.93) / 1e6;
      return (Math.sqrt((k * 1000) / (impKg + 0.24 * shaftKg)) * 60) / (2 * Math.PI);
    };
    const ds = SHAFTS.find((q) => q >= dReq && n <= 0.65 * critical(q)) ?? SHAFTS[SHAFTS.length - 1];
    c.check(`Seçilen mil (Ø${ds})`, `Selected shaft (Ø${ds})`, 'd_s', 'dayanım', ds, dReq, 'mm', 'Handbook of Industrial Mixing', { tr: 'Devri veya mil boyunu azaltın.', en: 'Lower the speed or shorten the shaft.' }, true);
    c.check('Çalışma devri / kritik devir', 'Speed / critical speed', 'n/n_kr', `n_kr=${Math.round(critical(ds))} d/dk, konsol ${Math.round(Ls)} mm`, n / critical(ds), 0.65, '–', 'Handbook of Industrial Mixing', { tr: 'Devri azaltın veya alt yatak ekleyin.', en: 'Lower the speed or add a bottom bearing.' });

    // ── Legs ──
    const clearance = or('clearance', 600, 'taban altı boşluk (mm)', 'clearance below the tank (mm)');
    const shellKg = ((Math.PI * D * shellH * t + 0.99 * D * D * t * 2) * 7.93) / 1e6;
    const legLen = clearance + 0.194 * D;
    const pipe = D <= 1200 ? [60.3, 3] : D <= 2200 ? [88.9, 4] : [139.7, 5];
    const A = (Math.PI * (pipe[0] ** 2 - (pipe[0] - 2 * pipe[1]) ** 2)) / 4;
    const I = (Math.PI * (pipe[0] ** 4 - (pipe[0] - 2 * pipe[1]) ** 4)) / 64;
    c.check(`Ayak burkulması (4x Ø${pipe[0]}x${pipe[1]})`, `Leg buckling (4x Ø${pipe[0]}x${pipe[1]})`, 'N', `(1,5·sıvı+1,35·tank)/4, L_cr=2·${Math.round(legLen)} mm`, ((1.5 * V * rho + 1.35 * (shellKg + 150)) * G) / 4000, columnResistance(A, I, 2 * legLen, 190, 0.49) / 1000, 'kN', 'EN 1993-1-1 6.3.1', { tr: 'Daha büyük ayak borusu seçin.', en: 'Use a larger leg pipe.' });

    // ═══ Layout: tank axis x = z = 0; rim of the head at y = y0 ═══
    const m = new MachineModel();
    const y0 = clearance + 0.194 * D + t;
    const yTop = y0 + shellH;
    const De = D + 2 * t;
    m.round('Gövde sacı', [0, y0, 0], [0, yTop, 0], De, { ...SS, color: COLOR.grey }, D);
    const outer = kloepper(De, 0);
    const inner = kloepper(De, t);
    m.turned('Klöpper dip (DIN 28011)', [...outer, ...inner.reverse()].map((p) => ({ x: r1(p.x), y: r1(p.y) })), [0, y0, 0], { size: `Ø${De}x${t}`, ...SS, color: COLOR.grey });
    m.round('Üst kapak sacı', [0, yTop, 0], [0, yTop + t, 0], De + 60, { ...SS, color: COLOR.grey }, ds + 20);
    m.round('Gözetleme kapağı Ø300', [0.3 * D, yTop + t, 0.22 * D], [0.3 * D, yTop + t + 15, 0.22 * D], Math.min(300, 0.3 * D), { ...SS, color: COLOR.bright });
    const upn = UPN_PROFILES.find((q) => q.name === 'UPN 100')!;
    const yB = yTop + t;
    for (const k of [-1, 1] as const) m.steel('Köprü kirişi', upn, [-De / 2 - 20, yB + 50, k * 90], [De / 2 + 20, yB + 50, k * 90], { side: k });
    const plateY = yB + 100;
    const pw = Math.max(300, 2.6 * frame);
    m.box('Motor plakası', [pw, 15, 300], [0, plateY + 7.5, 0], {}, [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([x, z]) => ({ size: 'M16', x: x * (pw / 2 - 30), y: z * 115 })));
    const gearH = roundUp(Math.max(180, 2.2 * frame), 10);
    const gearD = Math.max(1.8 * frame, 2 * ds + 60);
    m.round('Karıştırıcı redüktörü', [0, plateY + 15, 0], [0, plateY + 15 + gearH, 0], gearD, { bought: true, size: `i=${r1(ratio)}, ${Math.round(T / 1000)} Nm`, color: COLOR.drive });
    m.motor(kW, frame, [0, plateY + 15 + gearH, 0], [0, 1, 0]);
    const yi = y0 + impY;
    m.round(`Karıştırıcı mili Ø${ds}`, [0, yi - bw / 2 - 10, 0], [0, plateY + 16, 0], ds, { ...SS, color: COLOR.bright });
    m.round('Kanat göbeği', [0, yi - bw / 2, 0], [0, yi + bw / 2, 0], ds * 1.7, { ...SS, color: COLOR.dark }, ds);
    const rHub = ds * 0.8;
    for (let i = 0; i < 4; i++) {
      const w = (i * Math.PI) / 2;
      const dir = [Math.cos(w), 0, Math.sin(w)] as const;
      // Blade width leans 45 degrees against the shaft
      const s = Math.SQRT1_2;
      const rect = [[-bw / 2, -bt / 2], [bw / 2, -bt / 2], [bw / 2, bt / 2], [-bw / 2, bt / 2]].map(([x, y]) => ({ x, y }));
      m.prism('Kanat 45°', rect, [dir[0] * rHub, yi, dir[2] * rHub], [(dir[0] * d) / 2, yi, (dir[2] * d) / 2], { size: `${r1(d / 2 - rHub)}x${bw}x${bt}`, ...SS, color: COLOR.accent }, { up: [-dir[2] * s, s, dir[0] * s] });
    }
    if (Re > 300) {
      const wb = roundUp(D / 12, 5);
      for (let i = 0; i < 4; i++) {
        const along = i % 2 === 0;
        const k = i < 2 ? 1 : -1;
        const at = k * (D / 2 - wb / 2);
        const hb = shellH - free * 0.6;
        m.box('Dalgakıran', along ? [wb, hb, t + 1] : [t + 1, hb, wb], [along ? at : 0, y0 + hb / 2, along ? 0 : at], { ...SS, size: `${r1(hb)}x${wb}x${t + 1}`, color: COLOR.bright });
      }
    } else as.push({ tr: 'akış laminer bölgede, dalgakıran konmadı', en: 'laminar range, no baffles' });
    const rl = De / 2 + pipe[0] / 2 - 2;
    const legTop = y0 + Math.min(0.35 * shellH, 350);
    for (const [x, z] of [[-1, -1], [1, -1], [1, 1], [-1, 1]]) {
      const [lx, lz] = [x * rl * Math.SQRT1_2, z * rl * Math.SQRT1_2];
      m.round('Ayak borusu', [lx, 12, lz], [lx, legTop, lz], pipe[0], { ...SS, color: COLOR.frame }, pipe[0] - 2 * pipe[1]);
      m.box('Ayak tabanı', [150, 12, 150], [lx, 6, lz], { ...SS, color: COLOR.dark }, [{ size: 'M16', x: 50, y: 50 }, { size: 'M16', x: -50, y: -50 }]);
    }
    const dn = nextOf([50, 65, 80, 100], D / 25);
    const fl = PN16[dn];
    const yd = y0 - 0.194 * De;
    m.round(`Boşaltma ağzı DN${dn}`, [0, yd - 120, 0], [0, yd + t + 2, 0], fl[4], { ...SS, color: COLOR.bright }, fl[4] - 6);
    m.round(`Flanş DN${dn} PN16`, [0, yd - 120, 0], [0, yd - 120 + fl[6], 0], fl[0], { bought: true, size: 'EN 1092-1', color: COLOR.dark }, fl[4]);

    return {
      title: { tr: `Karıştırıcılı Tank ${Math.round(V)} litre`, en: `Mixing Tank ${Math.round(V)} litres` },
      summary: {
        tr: `İç çap ${D} mm, gövde ${shellH} mm, ${t} mm 1.4301 sac; Ø${d} 4 kanat 45°, ${n} d/dk, Ø${ds} mil, ${kW} kW, i=${r1(ratio)}.`,
        en: `Inner diameter ${D} mm, shell ${shellH} mm, ${t} mm 1.4301 sheet; Ø${d} 4 blades 45°, ${n} rpm, Ø${ds} shaft, ${kW} kW, i=${r1(ratio)}.`,
      },
      values: { volume: V, diameter: D, viscosity: mu, density: rho, rpm: n, clearance },
      calc: c.rows,
      parts: m.parts,
      bom: m.bom(),
      dims: [
        { view: 'front', a: [-D / 2, yTop, 0], b: [D / 2, yTop, 0], row: 1, text: `iç Ø${D}` },
        { view: 'front', a: [-De / 2, y0, 0], b: [-De / 2, yTop, 0], row: 1 },
        { view: 'front', a: [-d / 2, yi, 0], b: [d / 2, yi, 0], row: 0, text: `Ø${d}` },
      ],
      assumed: as,
      notChecked: {
        tr: 'iç basınç veya vakum (AD 2000, PED), ısıtma ceketi, sızdırmazlık, köprü kirişi titreşimi, deprem, hijyen gerekleri',
        en: 'internal pressure or vacuum (AD 2000, PED), heating jacket, shaft seal, bridge vibration, earthquake, hygiene requirements',
      },
      standards: ['DIN 28011', 'EN 1993-1-1', 'IEC 60072-1', 'EN 1092-1'],
    };
  },
};
