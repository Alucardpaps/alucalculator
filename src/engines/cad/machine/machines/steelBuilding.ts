/**
 * Single-bay steel hall with a double-pitch roof: lattice trusses on columns,
 * portal frames, or trusses only (roof on existing walls or concrete columns),
 * optionally with an overhead crane on corbels.
 *
 * Normative tier: snow EN 1991-1-3, wind EN 1991-1-4 with simplified overall
 * pressure coefficients, member resistance EN 1993-1-1. Cross frame: hallFrame.ts.
 * Earthquake, connections and foundations are not verified.
 */

import { HEB_PROFILES, IPE_PROFILES, L_ANGLES, UPN_PROFILES, type SteelProfile } from '@/data/steelProfileStandards';
import type { HoleItem } from '@/design-studio/holeStandards';
import type { Point2D } from '@/design-studio/designStore';
import { sectionOutline, type V3 } from '@/design-studio/weldments/chassis/frameKernel';
import { E_STEEL, G, ltbResistance, nextOf, roundUp } from '../machineCalc';
import { CalcSheet, COLOR, MachineModel } from '../machineModel';
import { r1, type Bi } from '../../local/localPartBase';
import type { MachineDef } from '../machineTypes';
import { FY, hollow, inertia, inMm, sizeHallFrame, type Hollow } from './hallFrame';

/** EN 10219 sections for purlins, girts and gable posts. */
const RHS: Hollow[] = [
  [60, 40, 3], [80, 40, 3], [80, 60, 3], [100, 50, 3], [100, 60, 4], [120, 60, 4], [120, 80, 4], [140, 80, 4], [150, 100, 4], [160, 80, 5], [180, 100, 5], [200, 100, 5],
  [200, 100, 6], [200, 120, 8], [250, 150, 8], [300, 200, 8], [350, 250, 10], [400, 200, 10], [400, 300, 12], [450, 250, 12],
];
/** Anchor size and stress area, mm2. */
const ANCHORS: [number, number][] = [[20, 245], [24, 353], [30, 561], [36, 817], [42, 1121], [48, 1473]];

/** Bolt size and stress area, mm2. */
const BOLTS: [number, number][] = [[16, 157], [20, 245], [24, 353]];

const name = (k: Hollow) => k.join('x');
const sq = (k: Hollow) => ({ h: k[0], b: k[1], t: k[2] });
const pts = (list: [number, number][]): Point2D[] => list.map(([x, y]) => ({ x, y }));
const rect = (w: number, h: number) => pts([[-w / 2, -h / 2], [w / 2, -h / 2], [w / 2, h / 2], [-w / 2, h / 2]]);
const angleOutline = (w: number, t: number) => pts([[0, 0], [w, 0], [w, t], [t, t], [t, w], [0, w]]);
const bolts = (size: string, xs: number[], ys: number[]): Partial<HoleItem>[] => xs.flatMap((x) => ys.map((y) => ({ size: size as HoleItem['size'], x, y })));

/** Lightest simple beam for biaxial bending; loads in N/mm. */
function pickBeam(list: Hollow[], span: number, qy: number, qz: number, qChar: number, limit: number) {
  const rate = (k: Hollow) => {
    const p = hollow(k);
    return { u: ((qy * span ** 2) / 8 / p.W + (qz * span ** 2) / 8 / p.Wz) / FY, w: (5 * qChar * span ** 4) / (384 * E_STEEL * p.I) };
  };
  const sec = list.find((k) => rate(k).u <= 0.95 && rate(k).w <= span / limit) ?? list[list.length - 1];
  return { sec, ...rate(sec) };
}

/**
 * Same check for rolled IPE / UPN members; `sec` is their envelope (height, width, web) for the layout.
 * UPN minor axis: lever to the flange tip taken as 0.7·b (centroid near the web).
 */
function pickRolled(list: SteelProfile[], span: number, qy: number, qz: number, qChar: number, limit: number) {
  const rate = (p: SteelProfile) => {
    const [I, Iz] = [p.Iy * 1e4, p.Iz * 1e4];
    const Wz = Iz / (p.name.startsWith('UPN') ? 0.7 * p.b : p.b / 2);
    return { u: ((qy * span ** 2) / 8 / (I / (p.h / 2)) + (qz * span ** 2) / 8 / Wz) / FY, w: (5 * qChar * span ** 4) / (384 * E_STEEL * I) };
  };
  const prof = list.find((k) => rate(k).u <= 0.95 && rate(k).w <= span / limit) ?? list[list.length - 1];
  return { prof, sec: [prof.h, prof.b, prof.tw] as Hollow, label: prof.name, mass: prof.mass, ...rate(prof) };
}

/** Buckling reduction χ, EN 1993-1-1 6.3.1.2, S235. */
function chi(Lcr: number, i: number, alphaImp: number) {
  const lam = Lcr / i / 93.9;
  const phi = 0.5 * (1 + alphaImp * (lam - 0.2) + lam ** 2);
  return Math.min(1, 1 / (phi + Math.sqrt(Math.max(0, phi ** 2 - lam ** 2))));
}

export const steelBuilding: MachineDef = {
  id: 'steel-building',
  name: { tr: 'Çelik Hangar / Çatı', en: 'Steel Hall / Roof' },
  match: /celik (?:yapi|konstruksiyon|bina|hal\b|depo)|hangar\w*|fabrika\w*|atolye\w*|imalathane\w*|uretim (?:tesis|bina|hol)\w*|\bfactory\b|\bworkshop\b|(?<![a-z])cati(?:si|yi|li|nin|lar)?\b|kafes kiris|depo binasi|fabrika binasi|(?<![a-z])ahir\b|steel (?:building|structure|hall|shed|warehouse)|\broof\b|\btruss(?:es)?\b|\bwarehouse\b|\bbarn\b/,
  params: [
    { key: 'span', tr: 'Açıklık (toplam genişlik)', en: 'Span (total width)', dim: 'length', unit: 'mm', min: 4000, max: 150000, words: 'acikli\\w*|genisli\\w*|genislet\\w*|daralt\\w*|eni(?:ni)?\\b|span|width|wide\\w*', bare: true },
    { key: 'length', tr: 'Yapı boyu', en: 'Building length', dim: 'length', unit: 'mm', min: 3000, max: 100000, words: 'uzunlu\\w*|boy(?:u|unu|una)?\\b|uzat\\w*|kisalt\\w*|length\\w*|long\\w*|shorten' },
    { key: 'height', tr: 'Saçak yüksekliği', en: 'Eaves height', dim: 'length', unit: 'mm', min: 2500, max: 20000, words: '(?:kolon |sacak |yan )?yuksekli\\w*|kolon boyu\\w*|yukselt\\w*|alcalt\\w*|(?:eaves? )?height|high\\w*|taller' },
    { key: 'pitch', tr: 'Çatı eğimi', en: 'Roof pitch', dim: 'angle', unit: '°', min: 3, max: 40, words: '(?:cati )?egim\\w*|aci(?:si|yi|sini)\\b|pitch|slope', bare: true, percentSlope: true },
    { key: 'bay', tr: 'Makas / çerçeve aralığı', en: 'Frame spacing', dim: 'length', unit: 'mm', min: 2000, max: 8000, words: '(?:aks|makas|cerceve|kolon) ara(?:lik|lig)\\w*|aks\\b|(?:bay|frame|truss) spacing|bays?\\b' },
    { key: 'snow', tr: 'Zemin kar yükü', en: 'Ground snow load', dim: 'areaLoad', unit: 'kN/m²', min: 0, max: 6, words: 'kar(?: yuku\\w*)?\\b|snow(?: load)?', bare: true },
    { key: 'wind', tr: 'Temel rüzgâr hızı', en: 'Basic wind speed', dim: 'speed', unit: 'm/s', min: 15, max: 50, words: 'ruzgar\\w*|wind\\w*', bare: true },
    { key: 'crane', tr: 'Gezer vinç', en: 'Overhead crane', dim: 'mass', unit: 'ton', scale: 0.001, min: 0, max: 16, words: '(?:gezer |tavan )?vinc\\w*|(?:overhead )?crane', bare: true },
    { key: 'system', tr: 'Taşıyıcı', en: 'System', dim: 'choice', unit: '', min: 1, max: 2, words: '', choices: [
      { value: 2, tr: 'portal çerçeve', en: 'portal frame', match: 'portal|(?:ipe|profil|dolu govde\\w*) (?:kiris|cerceve|mertek)\\w*|cerceve (?:sistem|tip)\\w*|rigid frame' },
      { value: 1, tr: 'kafes makas', en: 'lattice truss', match: 'makas(?!\\w* ara)|kafes|lattice|truss(?! spacing)' },
    ] },
    { key: 'columns', tr: 'Kolonlar', en: 'Columns', dim: 'choice', unit: '', min: 0, max: 1, words: '', choices: [
      { value: 0, tr: 'yok (duvar üstü)', en: 'none (on walls)', match: 'sadece cati|yalniz(?:ca)? cati|kolonsuz|beton\\w*(?: \\w+)? (?:uzeri|ustu)\\w*|duvar\\w* (?:uzeri|ustu)\\w*|mevcut (?:bina|yapi|duvar)\\w*|roof only|without columns|on (?:existing |concrete )?(?:walls|columns)' },
      { value: 1, tr: 'çelik', en: 'steel', match: 'kolonlu|with columns' },
    ] },
    { key: 'spans', tr: 'Açıklık sayısı', en: 'Number of spans', dim: 'choice', unit: '', min: 1, max: 6, words: '', choices: [
      { value: 1, tr: 'tek açıklık', en: 'single span', match: 'tek aciklik|single span|ara kolonsuz|kolonsuz ic' },
      ...[2, 3, 4, 5, 6].map((v) => ({ value: v, tr: `${v} açıklık`, en: `${v} spans`, match: `${v} ?(?:aciklik|acikli|span)\\w*|${['iki', 'uc', 'dort', 'bes', 'alti'][v - 2]} aciklik\\w*${v === 2 ? '|cift aciklik\\w*|double span' : ''}` })),
    ] },
    { key: 'colBox', tr: 'Kolon kesiti', en: 'Column section', dim: 'choice', unit: '', min: 0, max: 400, words: '', choices: [
      { value: 0, tr: 'HEB (hesapla seçilir)', en: 'HEB (sized by calculation)', match: 'heb kolon\\w*|kolon\\w* heb' },
      ...[80, 100, 120, 140, 150, 160, 180, 200, 250, 300].map((v) => ({ value: v, tr: `${v}x${v} kutu profil`, en: `${v}x${v} box section`, match: `(?<!\\d)${v} ?x ?${v}(?: ?x ?[\\d.,]+)?(?: ?mm)?(?: \\w+){0,1} (?:kutu|box|shs|kare profil)\\w*` })),
    ] },
    { key: 'secondary', tr: 'Aşık ve kuşaklar', en: 'Purlins and girts', dim: 'choice', unit: '', min: 1, max: 2, words: '', choices: [
      { value: 2, tr: 'IPE aşık + UPN kuşak', en: 'IPE purlins + UPN girts', match: '\\bu (?:ve|,) ?(?:i|ı) profil\\w*|(?:i|ı) (?:ve|,) ?u profil\\w*|upn|ipe (?:asik|asık)\\w*|u profil\\w*|i profil\\w*|channel|i-?beam' },
      { value: 1, tr: 'kutu profil (EN 10219)', en: 'hollow sections (EN 10219)', match: 'kutu profil (?:asik|kusak)\\w*|rhs (?:purlin|girt)\\w*' },
    ] },
    { key: 'knee', tr: 'Köşe payandası (eli belinde)', en: 'Knee braces', dim: 'choice', unit: '', min: 0, max: 1, words: '', choices: [
      { value: 0, tr: 'yok', en: 'none', match: 'payandasiz|eli belindesiz|without knee' },
      { value: 1, tr: 'var', en: 'yes', match: 'eli belinde\\w*|el(?:i)? bel(?:i)?nde\\w*|diz payanda\\w*|kose payanda\\w*|payanda\\w*|knee brac\\w*' },
    ] },
    { key: 'cover', tr: 'Kaplama', en: 'Cladding', dim: 'choice', unit: '', min: 0, max: 2, words: '', choices: [
      { value: 0, tr: 'gösterilmiyor', en: 'hidden', match: 'kaplamasiz|kaplama\\w* (?:kaldir|gizle|gosterme)|(?:without|hide|no|remove) cladding' },
      { value: 2, tr: 'çatı + cephe', en: 'roof + walls', match: 'cephe\\w* (?:de )?(?:kapla|kapali|panel)\\w*|duvar kaplama\\w*|wall cladding|clad walls' },
      { value: 1, tr: 'çatı', en: 'roof', match: 'kaplama\\w*|sandvic panel\\w*|trapez sac\\w*|cladding' },
    ] },
  ],
  chain: ['span', 'length', 'height'],
  example: {
    tr: '12x30 m çelik hangar, saçak yüksekliği 5 m, kar yükü 1 kN/m²',
    en: '12x30 m steel hall, eaves height 5 m, snow load 1 kN/m²',
  },

  build(g) {
    const as: Bi[] = [];
    const or = (key: string, def: number, tr: string, en: string) => {
      if (g[key] != null) return g[key];
      as.push({ tr: `${tr} ${def}`, en: `${en} ${def}` });
      return def;
    };
    const W = or('span', 12000, 'açıklık (mm)', 'span (mm)');
    const B = or('length', Math.min(100000, roundUp(2 * W, 1000)), 'yapı boyu (mm)', 'building length (mm)');
    const steelColsWanted = (g.columns ?? 1) >= 0.5;
    // Wide buildings get rows of interior columns: spans of at most 30 m
    const spans = steelColsWanted ? Math.round(g.spans ?? Math.max(1, Math.ceil(W / 30000 - 1e-6))) : 1;
    if (g.spans == null && spans > 1) as.push({ tr: `${spans} açıklık (${r1(W / spans / 1000)} m), ${spans - 1} iç kolon sırası`, en: `${spans} spans (${r1(W / spans / 1000)} m), ${spans - 1} interior column rows` });
    const L = W / spans;
    const steelCols = steelColsWanted;
    const secondaryIU = (g.secondary ?? 1) >= 1.5;
    const knee = (g.knee ?? 0) >= 0.5 && steelCols;
    const H = steelCols ? or('height', L < 8000 ? 3500 : 5000, 'saçak yüksekliği (mm)', 'eaves height (mm)') : 0;
    const crane = steelCols ? g.crane ?? 0 : 0;
    const pitch = or('pitch', 10, 'çatı eğimi (°)', 'roof pitch (°)');
    const nb = Math.max(1, Math.round(B / (g.bay ?? 5000) - 1e-6));
    const bay = B / nb;
    const sk = or('snow', 0.75, 'zemin kar yükü (kN/m²; il ve rakıma göre doğrulayın)', 'ground snow load (kN/m²; confirm for zone and altitude)');
    const vb = or('wind', 28, 'temel rüzgâr hızı (m/s), arazi II', 'basic wind speed (m/s), terrain II');
    let portal = (g.system ?? (L <= 8000 && steelCols ? 2 : 1)) >= 1.5;
    if (g.system == null) as.push(portal ? { tr: 'portal çerçeve (kısa açıklık)', en: 'portal frames (short span)' } : { tr: 'kafes makas', en: 'lattice trusses' });
    if (portal && !steelCols) {
      portal = false;
      as.push({ tr: 'duvara yatay itki vermemesi için kafes makas', en: 'lattice trusses, so that the walls get no thrust' });
    }
    const cover = g.cover ?? 0;
    as.push({ tr: 'kaplama ve tesisat 0,15 kN/m²', en: 'cladding and services 0.15 kN/m²' });
    const c = new CalcSheet();
    const alpha = (pitch * Math.PI) / 180;
    const half = L / 2;
    const kN = (v: number) => Math.round(v / 1000);

    // ── Geometry of one frame ──
    const n = Math.max(2, Math.round(half / Math.cos(alpha) / 1500));
    const dx = half / n;
    const slopeStep = dx / Math.cos(alpha);
    const eave = Math.max(400, roundUp(L / 26, 50));
    const mid = Math.max(eave, Math.min(eave + half * Math.tan(alpha), L / 8));
    const yTop = steelCols ? H : eave + 100;
    const topAt = (x: number) => yTop + (half - Math.abs(x)) * Math.tan(alpha);
    const depthAt = (x: number) => mid + ((eave - mid) * Math.abs(x)) / half;
    const ridge = topAt(0);

    // ── Actions ──
    const mu1 = pitch <= 30 ? 0.8 : (0.8 * (60 - pitch)) / 30;
    const snow = c.add('Çatı kar yükü', 'Roof snow load', 's', `μ₁·s_k = ${mu1.toFixed(2)}·${sk}`, mu1 * sk, 'kN/m²', 'EN 1991-1-3 5.3.3');
    const z = Math.max(2, ridge / 1000);
    const cr = 0.19 * Math.log(z / 0.05);
    const qp = c.add('Tepe rüzgâr basıncı', 'Peak wind pressure', 'q_p', `(1+7I_v)·½ρ(c_r·v_b)², z=${z.toFixed(1)} m`, ((1 + 7 / Math.log(z / 0.05)) * 0.5 * 1.25 * (cr * vb) ** 2) / 1000, 'kN/m²', 'EN 1991-1-4 4.5');

    // ── Purlins ──
    const gCover = 0.15;
    const gPurlin = 0.1;
    const w = slopeStep / 1000; // width carried by one purlin, m
    const qDown = (1.35 * (gCover + gPurlin) + 1.5 * snow * Math.cos(alpha)) * w;
    const qUp = Math.max(0, 1.5 * 0.9 * qp - gCover) * w;
    const purlin = secondaryIU ? pickRolled(IPE_PROFILES, bay, Math.max(qDown * Math.cos(alpha), qUp), qDown * Math.sin(alpha), (gCover + gPurlin + snow) * w, 200) : (() => { const q = pickBeam(RHS, bay, Math.max(qDown * Math.cos(alpha), qUp), qDown * Math.sin(alpha), (gCover + gPurlin + snow) * w, 200); return { ...q, label: name(q.sec), mass: hollow(q.sec).mass, prof: undefined as SteelProfile | undefined }; })();
    const fix = { tr: 'Makas aralığını azaltın.', en: 'Reduce the frame spacing.' };
    c.check(`Aşık eğilmesi (${purlin.label})`, `Purlin bending (${purlin.label})`, 'u', `çift eksenli, L=${Math.round(bay)} mm, aralık ${Math.round(slopeStep)} mm`, purlin.u, 1, '–', 'EN 1993-1-1 6.2.9', fix);
    c.check('Aşık sehimi', 'Purlin deflection', 'w', '5qL⁴/384EI, sınır L/200', purlin.w, bay / 200, 'mm', 'uygulama değeri', fix);

    // ── Crane ──
    const crab = 300 + 60 * crane;
    const bridge = crane ? 400 + (L / 1000) * (60 + 14 * crane) : 0;
    const Rmax = crane ? 1.15 * (0.9 * (crane * 1000 + crab) + bridge / 2) * G : 0;
    const yCrane = H - (portal ? 600 : eave) - 1100 - 60 * crane;
    if (crane) as.push({ tr: `vinç köprüsü ${Math.round(bridge)} kg, araba ${Math.round(crab)} kg (yaklaşık)`, en: `crane bridge ${Math.round(bridge)} kg, trolley ${Math.round(crab)} kg (approx.)` });

    // ── Cross frame ──
    const tieStep = half / Math.max(1, Math.round(half / 4000));
    const f = sizeHallFrame({
      portal, steelCols, L, H, bay, alpha, n, dx, eave, topAt, depthAt, tieStep, snow, qp,
      dead: gCover + (purlin.mass * G) / w / 1000,
      crane: crane ? { y: Math.max(600, yCrane), max: Rmax, min: (0.1 * crab + bridge / 2) * G, surge: 0.05 * (crane * 1000 + crab) * G } : undefined,
    });
    const { col, raf, top, bot, diag, vert, base, pull } = f;
    const solver = 'düzlem çerçeve çözümü';
    const fixF = { tr: 'Makas aralığını veya açıklığı azaltın ya da saçağı alçaltın.', en: 'Reduce the frame spacing, the span or the eaves height.' };
    if (!f.stable) c.check('Çerçeve kararlılığı', 'Frame stability', '–', solver, 2, 1, '–', 'rijitlik yöntemi', fixF);
    const row = (key: keyof typeof f.use, tr: string, en: string, size: string, src: string) => {
      const q = f.use[key];
      if (q) c.check(`${tr} (${size})`, `${en} (${size})`, 'u', `N=${kN(q.N)} kN${q.M > 1e5 ? `, M=${Math.round(q.M / 1e6)} kNm` : ''}; ${q.combo}`, q.u, 1, '–', src, fixF);
    };
    const [tie, both] = ['EN 1993-1-1 6.3.1', 'EN 1993-1-1 6.3.3 (basit)'];
    if (portal) {
      row('raf', 'Mertek, burkulma + eğilme', 'Rafter, buckling + bending', raf.name, both);
      row('haunch', 'Guseli saçak düğümü', 'Haunched eaves joint', `${raf.name} + guse`, both);
    } else {
      row('top', 'Üst başlık', 'Top chord', name(top), tie);
      row('bot', 'Alt başlık', 'Bottom chord', name(bot), tie);
      row('diag', 'Çaprazlar', 'Diagonals', name(diag), tie);
      row('vert', 'Dikmeler', 'Verticals', name(vert), tie);
    }
    if (steelCols) {
      row('col', 'Kolon, burkulma + eğilme', 'Column, buckling + bending', col.name, both);
      // A box column the user asked for: checked with the same forces, sway length 2H, curve c (cold formed)
      const want = g.colBox ?? 0;
      const qc = f.use.col;
      if (want > 0 && qc) {
        const t = want <= 100 ? 4 : want <= 160 ? 6 : 8;
        const p = hollow([want, want, t]);
        const u = qc.N / (chi(2 * H, Math.sqrt(p.I / p.A), 0.49) * p.A * FY) + qc.M / (p.W * FY);
        c.add(`İstenen kolon ${want}x${want}x${t} kutu, kullanım oranı`, `Requested column ${want}x${want}x${t} box, utilisation`, 'u', `N/(χ·A·f_y)+M/(W·f_y), L_cr=2H=${Math.round(2 * H)} mm, eğri c`, u, '–', 'EN 1993-1-1 6.3.1 (basit)');
        as.push(u <= 1
          ? { tr: `istenen ${want}x${want}x${t} kutu kolon yeterli (u=${u.toFixed(2)}); çizimde hesapla seçilen ${col.name} gösterildi`, en: `the requested ${want}x${want}x${t} box column is adequate (u=${u.toFixed(2)}); the drawing shows the calculated ${col.name}` }
          : { tr: `istenen ${want}x${want}x${t} kutu kolon bu yükseklik ve açıklık için yetersiz (u=${u.toFixed(2)} > 1); ${col.name} kullanıldı. Kutu profil, ara elemanlarda ve kısa kolonlarda kullanılabilir`, en: `the requested ${want}x${want}x${t} box column is too weak for this height and span (u=${u.toFixed(2)} > 1); ${col.name} used. Box sections suit secondary members and short columns` });
      }
      c.check('Saçak yatay ötelenmesi', 'Eaves sway', 'u_x', 'rüzgâr, sınır H/150', f.drift, H / 150, 'mm', 'uygulama değeri', fixF);
    }
    c.check('Mahya sehimi', 'Ridge deflection', 'w', 'G+S, sınır L/200', f.sag, L / 200, 'mm', 'uygulama değeri', fixF);

    // ── Bolted end plates of the truss chords: four bolts outside the chord, clear of the web members ──
    const webB = Math.max(diag[1], vert[1]);
    const endPlate = (h: number, N: number) => {
      const of = ([d, As]: [number, number]) => {
        const z = steelCols ? Math.min(webB / 2 + 1.5 * d, col.b / 2 - 1.3 * d) : webB / 2 + 1.5 * d;
        const y = h / 2 + 1.5 * d + 5;
        const edge = 1.6 * d;
        const [w, H2] = [roundUp(2 * (z + edge), 10), roundUp(2 * (y + edge), 10)];
        const lever = Math.hypot(y - h / 2, Math.max(0, z - h / 2));
        return { d, y: Math.round(y), z: Math.round(z), w, h: H2, Ft: (0.9 * As * 800) / 1.25, t: Math.sqrt((4 * (N / 4) * lever) / ((w / 2) * FY)) };
      };
      const list = BOLTS.map(of);
      return list.find((q) => N / 4 <= 0.9 * q.Ft) ?? list[list.length - 1];
    };
    const [jTop, jBot] = [endPlate(top[0], pull.top), endPlate(bot[0], pull.bot)];
    const jT = nextOf([12, 15, 20, 25, 30, 35, 40], Math.max(jTop.t, jBot.t));
    if (!portal) {
      for (const [q, N, tr, en] of [[jTop, pull.top, 'Üst başlık', 'Top chord'], [jBot, pull.bot, 'Alt başlık', 'Bottom chord']] as const) {
        c.check(`${tr} eki cıvatası (4×M${q.d} 8.8)`, `${en} joint bolt (4×M${q.d} 8.8)`, 'F_t', `N/4, N=${kN(N)} kN çekme`, N / 4000, q.Ft / 1000, 'kN', 'EN 1993-1-8 3.6.1', fixF);
      }
      c.check('Makas birleşim levhası kalınlığı', 'Truss joint plate thickness', 't', '√(4·F_b·m/(l_eff·f_y))', jT, Math.max(jTop.t, jBot.t), 'mm', 'EN 1993-1-8 6.2.4 (basit)', fixF, true);
    }

    // ── Bracing, gable posts, girts ──
    const hMean = steelCols ? (H + ridge) / 2 : ridge;
    const Vw = c.add('Çapraz başına boyuna rüzgâr', 'Longitudinal wind per bracing', 'V', '1,5·1,1·q_p·L·h/4', (1.5 * 1.1 * qp * L * hMean) / 4e6, 'kN', 'EN 1991-1-4') * 1000;
    const tiers = steelCols ? Math.max(1, Math.round(H / (bay * 1.2))) : 0;
    const Nbrace = (Vw * Math.hypot(bay, steelCols ? H / tiers : bay)) / bay;
    const brace = L_ANGLES.slice(1).find((k) => 0.75 * k.A * FY >= Nbrace) ?? L_ANGLES[L_ANGLES.length - 1];
    c.check(`Rüzgâr çaprazı (${brace.name})`, `Wind bracing (${brace.name})`, 'N', 'yalnız çekme, N_Rd=0,75·A·f_y', Nbrace / 1000, (0.75 * brace.A * FY) / 1000, 'kN', 'EN 1993-1-1 6.2.3', fixF);
    let fields = Math.max(2, Math.round(L / 5000));
    if (fields % 2 === 0 && L / (fields + 1) >= 2600) fields++;
    const postX = steelCols && L > 6000 ? Array.from({ length: fields - 1 }, (_, i) => -half + ((i + 1) * L) / fields) : [];
    const underside = (x: number) => (portal ? topAt(x) - raf.h / 2 / Math.cos(alpha) : topAt(x) - depthAt(x) - bot[0] / 2);
    const hPost = Math.max(1000, ...postX.map(underside));
    const qPost = 1.1 * qp * (L / fields / 1000);
    const post = pickBeam(RHS.filter((k) => k[1] >= 60), hPost, 1.5 * qPost, 0, qPost, 150);
    if (postX.length) c.check(`Kalkan kolonu (${name(post.sec)})`, `Gable post (${name(post.sec)})`, 'u', `rüzgâr, h=${Math.round(hPost)} mm`, post.u, 1, '–', 'EN 1993-1-1 6.2.5', fixF);
    const rows = steelCols ? Math.max(1, Math.round((H - 1000) / 1600)) : 0;
    const rowStep = rows ? (H - 1000 - 250) / rows : 0;
    const qGirt = 1.1 * qp * Math.max(0.8, rowStep / 1000);
    const girt = secondaryIU ? pickRolled(UPN_PROFILES, bay, 1.5 * qGirt, 0, qGirt, 150) : (() => { const q = pickBeam(RHS, bay, 1.5 * qGirt, 0, qGirt, 150); return { ...q, label: name(q.sec), mass: hollow(q.sec).mass, prof: undefined as SteelProfile | undefined }; })();
    if (steelCols) c.check(`Cephe kuşağı (${girt.label})`, `Wall girt (${girt.label})`, 'u', `rüzgâr, L=${Math.round(bay)} mm`, girt.u, 1, '–', 'EN 1993-1-1 6.2.5', fix);

    // ── Base plate and anchors ──
    const plate: V3 = steelCols ? [roundUp(col.h + (portal ? 140 : 240), 20), 20, roundUp(col.b + 120, 20)] : [260, 15, 220];
    let anchor = 16;
    if (steelCols) {
      const perBolt = (base.M / (0.85 * (plate[0] - 60)) + base.up / 2) / 2;
      const FtRd = (As: number) => (0.9 * As * 800) / 1.25;
      const pick = ANCHORS.find(([, As]) => FtRd(As) >= perBolt) ?? ANCHORS[ANCHORS.length - 1];
      anchor = pick[0];
      const arm = (plate[0] - col.h) / 2;
      const p = Math.min(13.3, base.N / (plate[0] * plate[2]) + (6 * base.M) / (plate[2] * plate[0] ** 2)); // C20/25
      const mPlate = Math.max((p * arm ** 2) / 2, (2 * perBolt * Math.max(10, arm - 45)) / plate[2]);
      const tReq = Math.sqrt((6 * mPlate) / FY);
      plate[1] = nextOf([20, 25, 30, 35, 40, 50, 60, 70, 80], tReq);
      c.add('Temel düşey yükü (hesap)', 'Foundation vertical load (design)', 'N_Ed', solver, base.N / 1000, 'kN', 'EN 1990');
      c.add('Temel yatay yükü (hesap)', 'Foundation horizontal load (design)', 'H_Ed', solver, base.H / 1000, 'kN', 'EN 1990');
      if (!portal) c.add('Temel momenti (hesap)', 'Foundation moment (design)', 'M_Ed', solver, base.M / 1e6, 'kNm', 'EN 1990');
      c.check('Taban levhası kalınlığı', 'Base plate thickness', 't', '√(6m/f_y), beton C20/25', plate[1], tReq, 'mm', 'EN 1993-1-8 6.2.5 (basit)', fixF, true);
      c.check(`Ankraj çekmesi (4×M${anchor} 8.8)`, `Anchor tension (4×M${anchor} 8.8)`, 'F_t', 'M/(0,85·z)+F_emme, sıra başına 2 ankraj', perBolt / 1000, FtRd(pick[1]) / 1000, 'kN', 'EN 1993-1-8 3.6', fixF);
    } else {
      c.add('Duvara düşey yük (hesap)', 'Load on the wall (design)', 'N_Ed', solver, base.N / 1000, 'kN', 'EN 1990');
      c.add('Kaldırma kuvveti (hesap)', 'Uplift (design)', 'F_up', solver, base.up / 1000, 'kN', 'EN 1990');
    }

    // ── Crane runway ──
    const wheelBase = Math.max(1200, roundUp(L / 6, 100));
    let runway: SteelProfile | null = null;
    if (crane) {
      const P = Rmax / 2;
      const M = 1.35 * (wheelBase < 0.586 * bay ? (P * (2 * bay - wheelBase) ** 2) / (8 * bay) : (P * bay) / 4);
      const rate = (q: SteelProfile) => ({ u: M / ltbResistance(inMm(q), bay, FY).MRd, w: ((Rmax / 1.15) * bay ** 3) / (48 * E_STEEL * inertia(q)) });
      runway = HEB_PROFILES.find((k) => rate(k).u <= 0.85 && rate(k).w <= bay / 600) ?? HEB_PROFILES[HEB_PROFILES.length - 1];
      c.check(`Vinç yolu kirişi (${runway.name})`, `Crane runway beam (${runway.name})`, 'u', `R_max=${kN(Rmax)} kN, φ=1,15`, rate(runway).u, 1, '–', 'EN 1993-6 (basit)', fix);
      c.check('Vinç yolu sehimi', 'Runway deflection', 'w', 'sınır L/600', rate(runway).w, bay / 600, 'mm', 'EN 1993-6 Tablo 7.2', fix);
      c.check('Vinç konsolu yüksekliği', 'Corbel level', 'y', 'saçak − makas − vinç payı', yCrane, 2000, 'mm', 'yerleşim', { tr: 'Vinç için saçağı yükseltin.', en: 'Raise the eaves for the crane.' }, true);
    }

    // ═══ Layout: span along X, length along Z, floor y = 0 ═══
    const m = new MachineModel();
    const dark = { color: COLOR.dark };
    const [truss1, long, tie1] = [COLOR.drive, COLOR.bright, COLOR.motor]; // frames, purlins and girts, bracing
    const zs = Array.from({ length: nb + 1 }, (_, i) => -B / 2 + i * bay);
    const face = steelCols ? half - col.h / 2 : half; // inner face of the column
    const normal = (k: number): V3 => [k * Math.sin(alpha), Math.cos(alpha), 0];
    const onRoof = (x: number, off: number, zz: number): V3 => {
      const q = normal(x < 0 ? -1 : 1);
      return [x + q[0] * off, topAt(x) + q[1] * off, zz];
    };
    const roofH = portal ? raf.h : top[0];

    const portalFrame = (zz: number) => {
      const tp = 20;
      const hv = raf.h / 2 / Math.cos(alpha); // half depth measured vertically
      for (const k of [-1, 1]) {
        const x0 = k * (face - tp);
        m.steel('Mertek', raf, [x0, topAt(x0), zz], [k * tp, topAt(k * tp), zz], { color: truss1 });
        // Haunch: triangular web plate and bottom flange over L/10
        const hl = L / 10;
        const [ya, ye] = [topAt(x0) - hv, topAt(x0 - k * hl) - hv];
        const drop = raf.h * 0.95;
        m.prism('Guse gövde levhası', pts([[0, 0], [k * hl, ye - ya], [0, -drop]]), [x0, ya, zz - raf.tw / 2], [x0, ya, zz + raf.tw / 2], { size: `${Math.round(hl)}x${Math.round(drop)}x${raf.tw}` }, { up: [0, 1, 0] });
        m.prism('Guse alt başlığı', rect(raf.b, raf.tf), [x0, ya - drop, zz], [x0 - k * hl, ye, zz], { size: `${raf.b}x${raf.tf} L=${Math.round(Math.hypot(hl, ye - ya + drop))}` });
        const ph = 2 * hv + drop + 40;
        m.box('Saçak alın levhası', [tp, ph, raf.b + 20], [k * (face - tp / 2), topAt(x0) + hv + 10 - ph / 2, zz], dark);
        m.box('Mahya alın levhası', [tp, raf.h + 120, raf.b + 20], [(k * tp) / 2, ridge - 50, zz], dark);
      }
    };

    const jointHoles = (q: typeof jTop): Partial<HoleItem>[] => bolts(`M${q.d}`, [-q.z, q.z], [-q.y, q.y]).map((h) => ({ ...h, face: 'right' }));
    const truss = (zz: number) => {
      const tp = jT;
      const xe = steelCols ? face - tp : half + top[0] / 2;
      for (const k of [-1, 1]) {
        const T = (x: number): V3 => [k * x, topAt(x), zz];
        const Q = (x: number): V3 => [k * x, topAt(x) - depthAt(x), zz];
        const plumb: [V3, V3] = [[1, 0, 0], [1, 0, 0]]; // chords are cut parallel to their end plates
        m.tube('Üst başlık', sq(top), T(xe), T(tp), { color: truss1, ends: plumb });
        m.tube('Alt başlık', sq(bot), Q(xe), Q(tp), { color: truss1, ends: plumb });
        for (const [q, at, nm] of [[jTop, T, 'Üst başlık'], [jBot, Q, 'Alt başlık']] as const) {
          if (steelCols) m.box(`${nm} kolon bağlantı levhası`, [tp, q.h, q.w], [k * (xe + tp / 2), at(xe)[1], zz], dark, jointHoles(q));
          m.box(q === jTop ? 'Mahya birleşim levhası' : 'Alt başlık birleşim levhası', [tp, q.h, q.w], [(k * tp) / 2, at(tp)[1], zz], dark, jointHoles(q));
        }
        // Web members are sawn along the chord faces
        const unitN = (p: V3, q: V3): V3 => { const l = Math.hypot(q[0] - p[0], q[1] - p[1]); return [-(q[1] - p[1]) / l, (q[0] - p[0]) / l, 0]; };
        const [nTop, nBot] = [unitN(T(half), T(tp)), unitN(Q(half), Q(tp))];
        const web = (nm: string, sec: Hollow, a: V3, b: V3) => {
          const [ux, uy] = [b[0] - a[0], b[1] - a[1]];
          const len = Math.hypot(ux, uy);
          const cut = (h: number, nn: V3) => Math.min(0.3 * len, (h / 2) * (len / Math.max(1, Math.abs(ux * nn[0] + uy * nn[1]))));
          const p = (s: number): V3 => [a[0] + (ux * s) / len, a[1] + (uy * s) / len, zz];
          m.tube(nm, sq(sec), p(cut(top[0], nTop)), p(len - cut(bot[0], nBot)), { color: truss1, ends: [nTop, nBot], note: nm === 'Çapraz' ? 'Dikmeye değen köşe montajda alıştırılır' : undefined });
        };
        const post0 = tp + vert[0] / 2 + 2;
        for (let i = 0; i < n; i++) {
          const x = half - i * dx;
          if (i > 0 || !steelCols) web('Dikme', vert, T(x), Q(x));
          web('Çapraz', diag, T(i === 0 && steelCols ? face - tp - diag[0] / 2 : x), Q(i === n - 1 ? post0 + (vert[0] + diag[0]) / 2 : x - dx));
        }
        web('Dikme', vert, T(post0), Q(post0));
      }
    };

    for (const zz of zs) {
      for (const k of [-1, 1]) {
        if (!steelCols) {
          const y0 = yTop - eave - bot[0] / 2;
          m.box('Mesnet levhası', [plate[0], y0, plate[2]], [k * half, y0 / 2, zz], dark, bolts('M16', [-90, 90], [-70, 70]));
          continue;
        }
        const [hx, hz] = [plate[0] / 2 - 40, plate[2] / 2 - 40];
        m.box('Taban levhası', plate, [k * half, plate[1] / 2, zz], dark, anchor <= 30 ? bolts(`M${anchor}`, [-hx, hx], [-hz, hz]) : []);
        for (const a of [-1, 1]) for (const b of [-1, 1]) {
          m.round('Ankraj 8.8', [k * half + a * hx, 0, zz + b * hz], [k * half + a * hx, plate[1] + 2.2 * anchor, zz + b * hz], anchor, { bought: true, size: `M${anchor}`, color: COLOR.bright });
        }
        // A truss column reaches the top edge of the top chord joint plate, so that all its bolts sit in the flange
        const yEnd = portal ? H + raf.h / 2 / Math.cos(alpha) : Math.max(H + top[0] / 2, topAt(face - jT) + jTop.h / 2);
        const holeRows = portal ? [] : [[topAt(face - jT) - depthAt(face - jT), jBot], [topAt(face - jT), jTop]].flatMap(([y, q]) => [-1, 1].map((e) => Math.round((y as number) + e * (q as typeof jTop).y - plate[1])));
        m.steel('Kolon', col, [k * half, plate[1], zz], [k * half, yEnd, zz], { up: [1, 0, 0], note: holeRows.length
          ? `İç başlıkta 8 delik Ø${jTop.d + 2}${jBot.d !== jTop.d ? ` / Ø${jBot.d + 2}` : ''}: alt uçtan ${holeRows.join(', ')} mm; eksenden ±${jTop.z}${jBot.z !== jTop.z ? ` (altta ±${jBot.z})` : ''} mm` : undefined });
        m.box('Kolon başlık levhası', [col.h + 20, 12, col.b + 20], [k * half, yEnd + 6, zz], dark);
      }
      if (portal) portalFrame(zz);
      else truss(zz);
    }

    // Knee braces ("eli belinde"): a strut from the column to the rafter / bottom chord at every frame,
    // bolted at both ends. Not in the frame model, so the checked frame stays on the safe side.
    if (knee) {
      const reach = Math.min(1500, Math.max(600, L / 12));
      for (const zz of zs) for (const k of [-1, 1]) {
        const xr = k * (face - reach);
        const a: V3 = [k * face, Math.max(plate[1] + 500, underside(k * face) - reach), zz];
        m.tube('Köşe payandası (eli belinde)', { h: 80, b: 80, t: 4 }, a, [xr, underside(xr) - 40, zz], { color: tie1, note: 'Uçlarda 2×M16 8.8 ile bulonlu; çerçeve hesabında rijitliği dikkate alınmadı' });
      }
      m.listOnly('Cıvata 8.8 + somun + pul (eli belinde)', 'M16x50', 4 * 2 * zs.length);
    }

    // Members along the hall, up to 12 m stock length
    const perBar = Math.max(1, Math.floor(12000 / bay));
    const runs: [number, number][] = [];
    for (let i = 0; i < nb; i += perBar) runs.push([zs[i], zs[Math.min(nb, i + perBar)]]);
    const purlinOff = roofH / 2 + purlin.sec[0] / 2;
    for (const k of [-1, 1]) {
      for (let i = 0; i <= n; i++) {
        const x = k * (i === n ? Math.max(110, purlin.sec[1] + purlin.sec[0] * Math.sin(alpha)) : half - i * dx);
        for (const [a, b] of runs) {
          if (purlin.prof) m.steel('Aşık', purlin.prof, onRoof(x, purlinOff, a), onRoof(x, purlinOff, b), { up: normal(k), color: long });
          else m.tube('Aşık', sq(purlin.sec), onRoof(x, purlinOff, a), onRoof(x, purlinOff, b), { up: normal(k), color: long });
        }
      }
      if (portal) {
        // Stays hold the lower rafter flange at every second purlin
        for (const zz of zs) for (let i = 2; i < n; i += 2) {
          const x = k * (half - i * dx);
          const p = onRoof(x, -raf.h / 2, zz);
          const q = onRoof(x, raf.h / 2, zz + (zz > B / 2 - 1 ? -1 : 1) * Math.min(700, raf.h * 1.4));
          m.prism('Alt başlık desteği', angleOutline(40, 4), p, q, { size: `L 40×40×4 L=${Math.round(Math.hypot(raf.h, q[2] - p[2]))}` });
        }
      } else {
        for (let x = tieStep; x < half - 500; x += tieStep) {
          const y = topAt(x) - depthAt(x) - bot[0] / 2 - 25;
          for (const [a, b] of runs) m.tube('Alt başlık bağı', { h: 50, b: 50, t: 3 }, [k * x, y, a], [k * x, y, b]);
        }
      }
      if (!steelCols) continue;
      for (let r = 0; r <= rows; r++) {
        const x = k * (half + col.h / 2 + girt.sec[0] / 2);
        for (const [a, b] of runs) {
          if (girt.prof) m.steel('Cephe kuşağı', girt.prof, [x, 1000 + r * rowStep, a], [x, 1000 + r * rowStep, b], { up: [k, 0, 0], color: long });
          else m.tube('Cephe kuşağı', sq(girt.sec), [x, 1000 + r * rowStep, a], [x, 1000 + r * rowStep, b], { up: [k, 0, 0], color: long });
        }
      }
      for (let i = 0; i < nb; i++) m.tube('Saçak bağ kirişi', { h: 80, b: 80, t: 4 }, [k * half, H - 120, zs[i] + col.tw / 2], [k * half, H - 120, zs[i + 1] - col.tw / 2]);
    }

    // Bracing in the end bays and in every sixth bay of long halls
    const angle = (nm: string, a: V3, b: V3, up: V3) => m.prism(nm, angleOutline(brace.a, brace.t), a, b, {
      size: `${brace.name} L=${Math.round(Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]))}`, color: tie1,
    }, { up });
    const panels = Math.max(1, Math.round(half / bay));
    for (let i = 0; i < nb; i++) {
      if (i !== 0 && i !== nb - 1 && !(nb > 7 && i % 6 === 0)) continue;
      const [z0, z1] = [zs[i], zs[i + 1]];
      for (const k of [-1, 1]) {
        for (let q = 0; q < panels; q++) {
          const [xa, xb] = [k * (half - (q * half) / panels), k * Math.max(60, half - ((q + 1) * half) / panels)];
          const off = -roofH / 4;
          angle('Çatı rüzgâr çaprazı', onRoof(xa, off, z0), onRoof(xb, off, z1), normal(k));
          angle('Çatı rüzgâr çaprazı', onRoof(xa, off - brace.t, z1), onRoof(xb, off - brace.t, z0), normal(k));
        }
        for (let q = 0; q < tiers; q++) {
          const y = (j: number) => plate[1] + 150 + (j * (H - 350 - plate[1])) / tiers;
          angle('Cephe rüzgâr çaprazı', [k * half, y(q), z0], [k * half, y(q + 1), z1], [1, 0, 0]);
          angle('Cephe rüzgâr çaprazı', [k * (half - brace.t), y(q + 1), z0], [k * (half - brace.t), y(q), z1], [1, 0, 0]);
        }
      }
    }

    // Gable posts and girts; an odd middle field stays open as a gate up to 4.2 m
    for (const e of postX.length ? [-1, 1] : []) {
      const zz = (e * B) / 2;
      for (const x of postX) {
        m.box('Kalkan kolonu taban levhası', [post.sec[1] + 160, 15, post.sec[0] + 80], [x, 7.5, zz], dark, bolts('M16', [-(post.sec[1] / 2 + 45), post.sec[1] / 2 + 45], [0]));
        m.tube('Kalkan kolonu', sq(post.sec), [x, 15, zz], [x, underside(x), zz], { up: [0, 0, 1] });
      }
      const xs = [-half, ...postX, half];
      const zg = zz + e * (post.sec[0] / 2 + girt.sec[0] / 2);
      for (let r = 0; r <= rows; r++) {
        const y = 1000 + r * rowStep;
        for (let i = 0; i + 1 < xs.length; i++) {
          const gate = fields % 2 === 1 && i === (fields - 1) / 2 && y < Math.min(4200, H - 900);
          if (gate) continue;
          if (girt.prof) m.steel('Kalkan kuşağı', girt.prof, [xs[i], y, zg], [xs[i + 1], y, zg], { up: [0, 0, 1], color: long });
          else m.tube('Kalkan kuşağı', sq(girt.sec), [xs[i], y, zg], [xs[i + 1], y, zg], { up: [0, 0, 1], color: long });
        }
      }
    }

    if (runway) {
      const xr = face - 350;
      const reach = 350 + runway.b / 2 + 20;
      const yRail = yCrane + runway.h + 55;
      for (const k of [-1, 1]) {
        for (const zz of zs) {
          m.prism('Vinç konsolu gövdesi', pts([[0, 0], [k * reach, 0], [k * reach, -120], [0, -reach]]), [k * face, yCrane - 20, zz - 10], [k * face, yCrane - 20, zz + 10], { size: `${Math.round(reach)}x${Math.round(reach)}x20` }, { up: [0, 1, 0] });
          m.box('Vinç konsolu üst levhası', [reach, 20, 200], [k * (face - reach / 2), yCrane - 10, zz], dark);
        }
        for (let i = 0; i < nb; i++) m.steel('Vinç yolu kirişi', runway, [k * xr, yCrane + runway.h / 2, zs[i] + 3], [k * xr, yCrane + runway.h / 2, zs[i + 1] - 3], { color: COLOR.motor });
        m.box('Vinç rayı A55', [55, 55, B], [k * xr, yRail - 27.5, 0], { ...dark, bought: true, size: `A55 L=${Math.round(B)}` });
        m.box('Vinç başlık kirişi', [160, 260, wheelBase + 500], [k * xr, yRail + 130, 0], { bought: true, size: `${crane} ton köprü`, color: COLOR.motor });
      }
      const hb = roundUp(Math.max(260, L / 26), 20);
      const girder = { h: hb, b: 200, t: 10 };
      const o = sectionOutline(girder);
      m.prism('Vinç köprü kirişi', o.outer, [-xr + 80, yRail + 260 - hb / 2, 0], [xr - 80, yRail + 260 - hb / 2, 0], { bought: true, size: `${crane} ton, ${r1((2 * xr) / 1000)} m`, color: COLOR.motor }, { inner: o.inner });
      m.box('Vinç arabası', [500, 420, 420], [half * 0.3, yRail + 260 - hb - 210, 0], { bought: true, size: `${crane} ton`, color: COLOR.drive });
    }

    if (cover >= 1) {
      const tp = 60;
      const over = 200;
      const wide = (half + over) / Math.cos(alpha);
      const off = roofH / 2 + purlin.sec[0] + tp / 2;
      for (let i = 0; i < nb; i++) for (const k of [-1, 1]) {
        const x = (k * (half + over)) / 2;
        const panel = { materialId: 'sandwich-panel' };
        Object.assign(m.prism('Çatı paneli', rect(wide, tp), onRoof(x, off, zs[i]), onRoof(x, off, zs[i + 1]), { size: `sandviç 60 mm, ${Math.round(wide)}x${Math.round(bay)}`, bought: true, color: COLOR.bright }, { up: normal(k) }), panel);
        if (cover >= 2 && steelCols) Object.assign(m.box('Cephe paneli', [tp, H, bay - 2], [k * (half + col.h / 2 + girt.sec[0] + tp / 2), H / 2, (zs[i] + zs[i + 1]) / 2], { size: `sandviç 60 mm, ${Math.round(H)}x${Math.round(bay)}`, bought: true, color: COLOR.bright }), panel);
      }
    }

    if (!portal) {
      for (const d of new Set([jTop.d, jBot.d])) {
        const joints = [jTop, jBot].filter((q) => q.d === d).length * (steelCols ? 3 : 1); // ridge and both columns
        m.listOnly('Cıvata 8.8 + somun + pul', `M${d}x${roundUp(2 * jT + 1.6 * d + 5, 5)}`, 4 * joints * zs.length);
      }
    }
    // ── Several spans: the frame above is repeated across the width; shared lines get one interior column ──
    if (spans > 1) {
      const colLine = new Set(['Kolon', 'Taban levhası', 'Ankraj 8.8', 'Kolon başlık levhası']);
      const wall = new Set(['Cephe kuşağı', 'Cephe rüzgâr çaprazı', 'Cephe paneli']);
      const inner = (x: number, copy: number) => (x < 0 ? copy > 0 : copy < spans - 1);
      m.repeatX(Array.from({ length: spans }, (_, i) => -W / 2 + L / 2 + i * L), (p, copy) => {
        const x = p.position.x;
        if (!inner(x, copy)) return true;
        if (colLine.has(p.name) && Math.abs(Math.abs(x) - half) <= plate[0] / 2 + 5) return false;
        if (wall.has(p.name) && Math.abs(x) >= half - 5) return false;
        return !(p.name === 'Saçak bağ kirişi' && x < 0);
      });
      // Interior column: about twice the axial force of an outer column, little moment (frames on both sides);
      // no girts, so both axes buckle over H. Curve b (y-y) / c (z-z), S235.
      const N = 2 * base.N;
      const rate = (q: SteelProfile) => {
        const A = q.A;
        const [iy, iz] = [Math.sqrt((q.Iy * 1e4) / A), Math.sqrt((q.Iz * 1e4) / A)];
        return N / (Math.min(chi(H, iy, 0.34), chi(H, iz, 0.49)) * A * FY);
      };
      const from = Math.max(0, HEB_PROFILES.findIndex((q) => q.name === col.name));
      const inCol = HEB_PROFILES.slice(from).find((q) => rate(q) <= 1) ?? HEB_PROFILES[HEB_PROFILES.length - 1];
      c.check(`İç kolon, burkulma (${inCol.name})`, `Interior column, buckling (${inCol.name})`, 'u', `N≈2·N_Ed,kenar=${kN(N)} kN (iki yanda çerçeve), L_cr=H`, rate(inCol), 1, '–', 'EN 1993-1-1 6.3.1 (basit)', fixF);
      const yEnd = portal ? H + raf.h / 2 / Math.cos(alpha) : Math.max(H + top[0] / 2, topAt(face - jT) + jTop.h / 2);
      const [hx, hz] = [plate[0] / 2 - 40, plate[2] / 2 - 40];
      for (let i = 1; i < spans; i++) {
        const x = -W / 2 + i * L;
        for (const zz of zs) {
          m.box('Taban levhası', plate, [x, plate[1] / 2, zz], dark, anchor <= 30 ? bolts(`M${anchor}`, [-hx, hx], [-hz, hz]) : []);
          for (const a of [-1, 1]) for (const b of [-1, 1]) {
            m.round('Ankraj 8.8', [x + a * hx, 0, zz + b * hz], [x + a * hx, plate[1] + 2.2 * anchor, zz + b * hz], anchor, { bought: true, size: `M${anchor}`, color: COLOR.bright });
          }
          m.steel('İç kolon', inCol, [x, plate[1], zz], [x, yEnd, zz], { up: [1, 0, 0] });
          m.box('Kolon başlık levhası', [inCol.h + 20, 12, inCol.b + 20], [x, yEnd + 6, zz], dark);
        }
      }
    }

    const bom = m.bom();
    const kg = bom.reduce((sum, l) => sum + (l.massKg ?? 0), 0);
    c.add('Çelik ağırlığı (metrekareye)', 'Steel weight (per square metre)', 'g', `${Math.round(kg)} kg / ${Math.round((W * B) / 1e6)} m²`, kg / ((W * B) / 1e6), 'kg/m²', 'parça listesi');
    const clear = portal ? topAt(face) - 1.5 * raf.h - raf.h * 0.5 : H - eave - bot[0] / 2;
    const size = `${r1(W / 1000)}x${r1(B / 1000)} m${spans > 1 ? ` (${spans}×${r1(L / 1000)} m)` : ''}`;
    const kind = portal
      ? { tr: `${raf.name} mertekli portal çerçeve`, en: `portal frames with ${raf.name} rafters` }
      : { tr: `kafes makas (başlıklar ${name(top)} / ${name(bot)}, örgü ${name(diag)})`, en: `lattice trusses (chords ${name(top)} / ${name(bot)}, web ${name(diag)})` };

    return {
      title: steelCols ? { tr: `Çelik Hangar ${size}`, en: `Steel Hall ${size}` } : { tr: `Çelik Çatı ${size}`, en: `Steel Roof ${size}` },
      summary: {
        tr: `${nb + 1} adet ${kind.tr}, ${r1(bay / 1000)} m aralık${steelCols ? `, ${col.name} kolon, net yükseklik ${r1(clear / 1000)} m` : ''}, aşık ${purlin.label}, ${Math.round(kg)} kg çelik${crane ? `, ${crane} ton gezer vinç` : ''}.`,
        en: `${nb + 1} ${kind.en} at ${r1(bay / 1000)} m${steelCols ? `, ${col.name} columns, clear height ${r1(clear / 1000)} m` : ''}, purlins ${purlin.label}, ${Math.round(kg)} kg steel${crane ? `, ${crane} ton overhead crane` : ''}.`,
      },
      values: { span: W, length: B, height: H, pitch, bay, snow: sk, wind: vb, crane, system: portal ? 2 : 1, columns: steelCols ? 1 : 0, cover, spans, colBox: g.colBox ?? 0, secondary: secondaryIU ? 2 : 1, knee: knee ? 1 : 0 },
      calc: c.rows,
      parts: m.parts,
      bom,
      dims: [
        { view: 'front', a: [-W / 2, 0, 0], b: [W / 2, 0, 0], row: spans > 1 ? -2 : -1 },
        ...(spans > 1 ? [{ view: 'front' as const, a: [-W / 2, 0, 0] as V3, b: [-W / 2 + L, 0, 0] as V3, row: -1 }] : []),
        ...(steelCols ? [{ view: 'front' as const, a: [-W / 2, 0, 0] as V3, b: [-W / 2, H, 0] as V3, row: 0.8 }] : []),
        { view: 'side', a: [0, 0, zs[0]], b: [0, 0, zs[1]], row: -1 },
        { view: 'side', a: [0, 0, zs[0]], b: [0, 0, zs[nb]], row: -2 },
      ],
      assumed: as,
      notChecked: {
        tr: 'deprem (TBDY 2018), kaynaklar, kolon başlığında yerel eğilme, temel, yerel rüzgâr emmesi, kar birikmesi, yangın; aşık, kuşak ve rüzgâr çaprazı bağlantı parçaları çizilmedi; imalat öncesi inşaat mühendisi onayı gerekir',
        en: 'earthquake, welds, local bending of the column flange, foundations, local wind suction, snow drifts, fire; the cleats of purlins, girts and wind bracing are not drawn; a structural engineer must approve it before fabrication',
      },
      standards: ['EN 1990', 'EN 1991-1-3', 'EN 1991-1-4', 'EN 1993-1-1', 'EN 10365', 'EN 10219'],
    };
  },
};
