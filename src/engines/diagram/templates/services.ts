/**
 * Mechanical installation plan (plumbing, drainage, heating, ventilation, fire, gas) generated
 * from the rooms of a linked architecture project (project/link.ts) or a brief flat.
 *
 * Placement is a Heuristic-tier rule set (listed in `SERVICE_RULES`, visible to the user). Sizing
 * (calc/buildingServices.ts): EN 12831-1 room heat load, EN 12056-2 waste-water flow, continuity
 * for the minimum bore. Every table value of a standard (U values, θe, n, DU, K, sprinkler
 * spacing, supply loading units) is an input: missing ones are listed as "needs data", never
 * invented.
 */

import type { DiagramDoc, DiagramEdge, DiagramNode, DiagramTemplate, I18nText, ParamDef, PlanUnderlay, ResultTable, ShapePrim, SymbolDef, UnderlayRoom } from '../schema';
import { row, tx } from '../schema';
import { emptySolution, finish, globalNum, globalParam, p } from './common';
import { bbox, centroid, roomAt, underlayFromBrief, type Pt } from '../elecplan/plan';
import { edgeRoute } from '../geometry';
import { heatingFlowLs, minBoreMm, roomHeatLoss, wasteWaterFlow, AIR_RHO_CP_WH_M3K } from '../calc/buildingServices';

const yesNo = (key: string, en: string, tr: string, def: 'yes' | 'no'): ParamDef =>
  p(key, en, tr, 'choice', def, undefined, undefined, { options: [{ value: 'yes', label: tx('Yes', 'Evet') }, { value: 'no', label: tx('No', 'Hayır') }] });
const opt = (key: string, en: string, tr: string, kind: ParamDef['kind'], min: number, max: number): ParamDef => p(key, en, tr, kind, '', min, max, { optional: true });

// ───────────────────────── symbols ─────────────────────────

const T = (s: string, size = 7): ShapePrim => ({ k: 'text', x: 0, y: 2.5, s, size });
const boxed = (s: string, w = 22, h = 14): ShapePrim[] => [{ k: 'rect', x: -w / 2, y: -h / 2, w, h }, T(s)];
const ring = (s: string, r = 9): ShapePrim[] => [{ k: 'circle', cx: 0, cy: 0, r }, T(s, 6)];

interface Sym {
  id: string;
  title: I18nText;
  layer: string;
  tag: string;
  shape: ShapePrim[];
  w: number;
  h: number;
  /** EN 12056-2 discharge-unit input key (fixtures) */
  du?: string;
}
const S = (id: string, en: string, trn: string, layer: string, tag: string, shape: ShapePrim[], w = 24, h = 18, du?: string): Sym => ({ id, title: tx(en, trn), layer, tag, shape, w, h, du });

export const SERVICE_SYMBOLS: Sym[] = [
  S('wc', 'WC pan', 'Klozet', 'M-PLUMB', 'WC', [{ k: 'rect', x: -9, y: -10, w: 18, h: 6 }, { k: 'poly', pts: [[-8, -4], [8, -4], [6, 8], [-6, 8]], closed: true }], 20, 20, 'du_wc'),
  S('basin', 'Wash basin', 'Lavabo', 'M-PLUMB', 'LV', [{ k: 'rect', x: -10, y: -7, w: 20, h: 14 }, { k: 'circle', cx: 0, cy: 1, r: 4 }], 22, 16, 'du_basin'),
  S('shower', 'Shower tray', 'Duş teknesi', 'M-PLUMB', 'DŞ', [{ k: 'rect', x: -12, y: -12, w: 24, h: 24 }, { k: 'line', x1: -12, y1: -12, x2: 12, y2: 12 }, { k: 'line', x1: 12, y1: -12, x2: -12, y2: 12 }], 26, 26, 'du_shower'),
  S('sink', 'Kitchen sink', 'Evye', 'M-PLUMB', 'EV', [{ k: 'rect', x: -14, y: -7, w: 28, h: 14 }, { k: 'rect', x: -11, y: -5, w: 10, h: 10 }, { k: 'rect', x: 1, y: -5, w: 10, h: 10 }], 30, 16, 'du_sink'),
  S('washer', 'Washing machine connection', 'Çamaşır makinesi bağlantısı', 'M-PLUMB', 'ÇM', boxed('ÇM', 18, 18), 20, 20, 'du_washer'),
  S('dishwasher', 'Dishwasher connection', 'Bulaşık makinesi bağlantısı', 'M-PLUMB', 'BM', boxed('BM', 18, 18), 20, 20, 'du_dish'),
  S('gully', 'Floor gully', 'Yer süzgeci', 'M-DRAIN', 'YS', [{ k: 'rect', x: -6, y: -6, w: 12, h: 12 }, { k: 'line', x1: -6, y1: 0, x2: 6, y2: 0 }], 14, 14, 'du_gully'),
  S('stack', 'Soil / waste stack', 'Pis su kolonu', 'M-DRAIN', 'PK', [{ k: 'circle', cx: 0, cy: 0, r: 7 }, { k: 'circle', cx: 0, cy: 0, r: 3, fill: true }], 16, 16),
  S('riser_cw', 'Cold-water riser', 'Temiz su kolonu', 'M-PLUMB', 'TK', ring('TS', 7), 16, 16),
  S('radiator', 'Radiator / emitter', 'Radyatör', 'M-HVAC', 'R', [{ k: 'rect', x: -16, y: -4, w: 32, h: 8 }, { k: 'line', x1: -8, y1: -4, x2: -8, y2: 4 }, { k: 'line', x1: 0, y1: -4, x2: 0, y2: 4 }, { k: 'line', x1: 8, y1: -4, x2: 8, y2: 4 }], 34, 10),
  S('boiler', 'Heat source (boiler)', 'Isı kaynağı (kazan / kombi)', 'M-HVAC', 'K', boxed('K', 22, 22), 24, 24),
  S('extract', 'Extract valve / hood', 'Aspirasyon ağzı / davlumbaz', 'M-HVAC', 'AS', [{ k: 'circle', cx: 0, cy: 0, r: 7 }, { k: 'line', x1: -5, y1: -5, x2: 5, y2: 5 }, { k: 'line', x1: 5, y1: -5, x2: -5, y2: 5 }], 16, 16),
  S('vent_riser', 'Exhaust riser (shaft)', 'Egzoz kolonu (şaft)', 'M-HVAC', 'EK', [{ k: 'rect', x: -7, y: -7, w: 14, h: 14 }, { k: 'line', x1: -7, y1: 7, x2: 7, y2: -7 }], 16, 16),
  S('hydrant', 'Fire hose cabinet', 'Yangın dolabı', 'M-FIRE', 'YD', [{ k: 'rect', x: -12, y: -8, w: 24, h: 16 }, T('YD', 7)], 26, 18),
  S('sprinkler', 'Sprinkler head', 'Sprinkler başlığı', 'M-FIRE', 'SP', [{ k: 'circle', cx: 0, cy: 0, r: 4 }, { k: 'line', x1: -6, y1: 0, x2: 6, y2: 0 }, { k: 'line', x1: 0, y1: -6, x2: 0, y2: 6 }], 12, 12),
  S('gas_meter', 'Gas meter', 'Gaz sayacı', 'M-GAS', 'GS', boxed('G', 18, 14), 20, 16),
  S('gas_point', 'Gas appliance valve', 'Gaz cihaz vanası', 'M-GAS', 'GV', [{ k: 'poly', pts: [[-6, -5], [6, 5], [6, -5], [-6, 5]], closed: true }], 14, 12),
];
const SYM = new Map(SERVICE_SYMBOLS.map((s) => [s.id, s]));

const symbols: SymbolDef[] = SERVICE_SYMBOLS.map((s) => ({
  id: s.id,
  title: s.title,
  w: s.w,
  h: s.h,
  shape: s.shape,
  tag: s.tag,
  layer: s.layer,
  params: [p('room', 'Room id (auto)', 'Mahal kimliği (otomatik)', 'text', ''), p('auto', 'Auto-placed (1) / manual (0)', 'Otomatik (1) / elle (0)', 'count', 0, 0, 1)],
}));

// ───────────────────────── placement rules (Heuristic tier, project defaults) ─────────────────────────

/** Fixtures per room kind (project defaults; the user adds / deletes points in the studio). */
export const SERVICE_RULES: Record<string, { fixtures: string[]; extract: boolean; heated: boolean }> = {
  bath: { fixtures: ['wc', 'basin', 'shower', 'washer', 'gully'], extract: true, heated: true },
  wc: { fixtures: ['wc', 'basin'], extract: true, heated: true },
  wcBlock: { fixtures: ['wc', 'wc', 'basin', 'basin', 'gully'], extract: true, heated: true },
  scrub: { fixtures: ['basin', 'basin'], extract: true, heated: true },
  kitchen: { fixtures: ['sink', 'dishwasher'], extract: true, heated: true },
  living: { fixtures: [], extract: false, heated: true },
  master: { fixtures: [], extract: false, heated: true },
  bedroom: { fixtures: [], extract: false, heated: true },
  classroom: { fixtures: [], extract: false, heated: true },
  lab: { fixtures: ['sink'], extract: true, heated: true },
  office: { fixtures: [], extract: false, heated: true },
  staff: { fixtures: [], extract: false, heated: true },
  clinic: { fixtures: ['basin'], extract: false, heated: true },
  waiting: { fixtures: [], extract: false, heated: true },
  ward: { fixtures: ['basin'], extract: false, heated: true },
  nurse: { fixtures: ['basin'], extract: false, heated: true },
  recovery: { fixtures: [], extract: false, heated: true },
  ot: { fixtures: [], extract: true, heated: true },
  shop: { fixtures: [], extract: false, heated: true },
};

export interface ServiceOptions {
  plumbing: boolean;
  heating: 'combi' | 'central' | 'none';
  ventilation: boolean;
  fireHose: boolean;
  sprinklers: boolean;
  /** max spacing between heads (m) and max area per head (m²) — EN 12845 / NFPA 13 (user data) */
  sprinklerSpacingM: number;
  sprinklerAreaM2: number;
  gas: boolean;
}

const near = (nodes: DiagramNode[], sym: string, p0: Pt) =>
  nodes.filter((n) => n.symbol === sym).reduce<DiagramNode | null>((best, n) => (!best || Math.hypot(n.x - p0[0], n.y - p0[1]) < Math.hypot(best.x - p0[0], best.y - p0[1]) ? n : best), null);

export function populateServices(u: PlanUnderlay, o: ServiceOptions): { nodes: DiagramNode[]; edges: DiagramEdge[] } {
  const nodes: DiagramNode[] = [];
  const edges: DiagramEdge[] = [];
  const add = (sym: string, room: UnderlayRoom | null, x: number, y: number, extra: Record<string, string | number> = {}) => {
    const key = room?.id ?? 'lvl';
    const i = nodes.filter((n) => n.params.room === key && n.symbol === sym).length + 1;
    const n: DiagramNode = { id: `s-${key}-${sym}-${i}`, symbol: sym, label: '', x: Math.round(x), y: Math.round(y), params: { auto: 1, room: key, ...extra } };
    nodes.push(n);
    return n;
  };
  const link = (kind: string, a: DiagramNode, b: DiagramNode) => edges.push({ id: `se-${kind}-${a.id}`, kind, from: a.id, to: b.id, label: '', params: { auto: 1 } });

  // ── vertical risers in the shafts of the level (or in the wet rooms when the plan has none)
  for (const sh of u.shafts ?? []) {
    if (sh.kind === 'press') continue;
    const cx = (sh.x0 + sh.x1) / 2;
    const cy = (sh.y0 + sh.y1) / 2;
    const room = roomAt(u, [cx, cy]) ?? null;
    if (sh.kind === 'wet' || sh.kind === 'service') {
      if (o.plumbing) {
        add('stack', room, cx - 10, cy, { shaft: sh.id });
        add('riser_cw', room, cx + 10, cy, { shaft: sh.id });
      }
    }
    if (sh.kind === 'kitchen' && o.plumbing) add('stack', room, cx - 10, cy, { shaft: sh.id });
    if (o.ventilation) add('vent_riser', room, cx, cy + 16, { shaft: sh.id });
  }
  const wetRooms = u.rooms.filter((r) => (SERVICE_RULES[r.kind]?.fixtures.length ?? 0) > 0);
  if (o.plumbing)
    for (const r of wetRooms) {
      const c = centroid(r.poly);
      const st = near(nodes, 'stack', c);
      if (!st || Math.hypot(st.x - c[0], st.y - c[1]) > 450) {
        const b = bbox(r.poly);
        add('stack', r, b.x1 - 22, b.y0 + 22, { shaft: '' });
        add('riser_cw', r, b.x1 - 22, b.y0 + 44, { shaft: '' });
      }
    }

  for (const r of u.rooms) {
    const rule = SERVICE_RULES[r.kind];
    if (!rule) continue;
    const b = bbox(r.poly);
    const c = centroid(r.poly);
    // ── fixtures along the longer wall
    if (o.plumbing && rule.fixtures.length) {
      const long = b.x1 - b.x0 >= b.y1 - b.y0;
      const list = rule.fixtures.filter((f) => f !== 'gully');
      list.forEach((f, i) => {
        const t = (i + 0.5) / list.length;
        const x = long ? b.x0 + 24 + (b.x1 - b.x0 - 48) * t : b.x0 + 22;
        const y = long ? b.y0 + 22 : b.y0 + 24 + (b.y1 - b.y0 - 48) * t;
        const n = add(f, r, x, y);
        const st = near(nodes, 'stack', [x, y]);
        if (st) link('drain', n, st);
        const cw = near(nodes, 'riser_cw', [x, y]);
        if (cw) link('cw', n, cw);
      });
      if (rule.fixtures.includes('gully')) {
        const g = add('gully', r, c[0], c[1] + 10);
        const st = near(nodes, 'stack', c);
        if (st) link('drain', g, st);
      }
    }
    // ── extract
    if (o.ventilation && rule.extract) {
      const e = add('extract', r, c[0], b.y0 + 16);
      const vr = near(nodes, 'vent_riser', c);
      if (vr) link('vent', e, vr);
    }
    // ── heating: one emitter under each facade window / glazed door, else one on the perimeter
    if (o.heating !== 'none' && rule.heated) {
      const wins = u.openings.filter((w) => (w.kind === 'window' || w.kind === 'balconyDoor') && w.rooms.includes(r.id) && w.rooms.includes('outside'));
      if (wins.length)
        for (const w of wins) {
          const dx = w.axis === 'v' ? Math.sign(c[0] - w.x) * 16 : 0;
          const dy = w.axis === 'h' ? Math.sign(c[1] - w.y) * 16 : 0;
          add('radiator', r, w.x + dx, w.y + dy, { rot: w.axis === 'v' ? 90 : 0 });
        }
      else add('radiator', r, b.x0 + 30, c[1]);
    }
    if (o.heating === 'combi' && r.kind === 'kitchen') {
      const k = add('boiler', r, b.x1 - 22, b.y1 - 22);
      if (o.gas) add('gas_point', r, k.x - 24, k.y);
    }
    if (o.gas && r.kind === 'kitchen') add('gas_point', r, b.x0 + 40, b.y0 + 40, { appliance: 'cooker' });
    if (o.gas && r.kind === 'entry') add('gas_meter', r, b.x0 + 22, b.y0 + 22);
    // ── fire
    if (o.fireHose && (r.kind === 'stair' || r.kind === 'fireStair')) add('hydrant', r, b.x1 - 20, c[1]);
    if (o.sprinklers && o.sprinklerSpacingM > 0 && o.sprinklerAreaM2 > 0 && r.kind !== 'shaft' && r.kind !== 'lift' && r.kind !== 'balcony') {
      const w = (b.x1 - b.x0) / 100;
      const h = (b.y1 - b.y0) / 100;
      let nx = Math.max(1, Math.ceil(w / o.sprinklerSpacingM));
      let ny = Math.max(1, Math.ceil(h / o.sprinklerSpacingM));
      while ((w * h) / (nx * ny) > o.sprinklerAreaM2) {
        if (w / nx >= h / ny) nx++;
        else ny++;
      }
      for (let i = 0; i < nx; i++) for (let j = 0; j < ny; j++) add('sprinkler', r, b.x0 + ((i + 0.5) * (b.x1 - b.x0)) / nx, b.y0 + ((j + 0.5) * (b.y1 - b.y0)) / ny);
    }
  }
  if (o.heating === 'central') {
    const plant = u.rooms.find((r) => r.kind === 'plant');
    if (plant) {
      const c = centroid(plant.poly);
      add('boiler', plant, c[0], c[1]);
      if (o.gas) add('gas_point', plant, c[0] - 26, c[1]);
    }
  }
  if (o.gas && !u.rooms.some((r) => r.kind === 'entry') && nodes.some((n) => n.symbol === 'gas_point')) {
    const ent = u.openings.find((x) => x.kind === 'entrance');
    const room = ent ? u.rooms.find((r) => ent.rooms.includes(r.id)) : u.rooms[0];
    if (room) {
      const c = ent ? ([ent.x, ent.y] as Pt) : centroid(room.poly);
      add('gas_meter', room, c[0] + 30, c[1] + 30);
    }
  }
  return { nodes: label(nodes), edges };
}

function label(nodes: DiagramNode[]): DiagramNode[] {
  const k = new Map<string, number>();
  return nodes.map((n) => {
    if (n.label) return n;
    const tag = SYM.get(n.symbol)?.tag ?? 'X';
    const i = (k.get(tag) ?? 0) + 1;
    k.set(tag, i);
    return { ...n, label: `${tag}${i}` };
  });
}

/** length (m) of the room edges that lie on an exterior wall (sampled every 10 cm). */
export function exteriorWallLengthM(u: PlanUnderlay, room: UnderlayRoom): number {
  const ext = u.walls.filter((w) => w.exterior);
  let cm = 0;
  for (let i = 0; i < room.poly.length; i++) {
    const [x1, y1] = room.poly[i];
    const [x2, y2] = room.poly[(i + 1) % room.poly.length];
    const len = Math.hypot(x2 - x1, y2 - y1);
    const n = Math.max(1, Math.round(len / 10));
    for (let k = 0; k < n; k++) {
      const t = (k + 0.5) / n;
      const x = x1 + (x2 - x1) * t;
      const y = y1 + (y2 - y1) * t;
      if (ext.some((w) => x >= w.x0 - 1 && x <= w.x1 + 1 && y >= w.y0 - 1 && y <= w.y1 + 1)) cm += len / n;
    }
  }
  return cm / 100;
}

const routeLenM = (tpl: DiagramTemplate, a: DiagramNode, b: DiagramNode) => {
  const pts = edgeRoute(tpl, a, b);
  let l = 0;
  for (let i = 1; i < pts.length; i++) l += Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]);
  return l / 100;
};

// ───────────────────────── template ─────────────────────────

const STD = 'EN 12831-1:2017 (design heat load); EN 12056-2:2000 (waste-water flow); EN 806-3 (supply — data requested); EN 12845 / NFPA 13 (sprinkler layout — data requested); placement: heuristic rule set';

export const servicesTemplate: DiagramTemplate = {
  id: 'building-services',
  category: 'hvac',
  layout: 'plan',
  title: tx('Mechanical installations (linked to the project)', 'Mekanik tesisat planı (projeye bağlı)'),
  description: tx(
    'Plumbing fixtures, risers and drainage, heating emitters with EN 12831 room heat load, extract ventilation, fire hose cabinets / sprinklers and gas points generated from the rooms of the architecture project.',
    'Mimari projenin mahallerinden üretilen vitrifiye, kolon ve pis su bağlantıları, EN 12831 mahal ısı yüküyle radyatörler, egzoz havalandırması, yangın dolabı / sprinkler ve gaz noktaları.',
  ),
  drawingStandard: 'ISO 4067-1 / EN 806 style plan symbols (lettered, auto legend)',
  methodologyType: 'normative',
  standardReference: STD,
  methodologyCitation:
    'Φ = Σ U·A·(θint − θe) + 0.34·n·V·(θint − θe) (EN 12831-1); Qww = K·√ΣDU, ≥ largest DU (EN 12056-2); d_min = √(4Q / πv); Q = Φ / (ρc·Δθ). Placement and fixture counts: heuristic project defaults.',
  symbols,
  edgeKinds: [
    { id: 'cw', title: tx('Cold-water branch', 'Temiz su branşmanı'), style: 'solid', arrow: false, params: [p('auto', 'Auto', 'Otomatik', 'count', 0, 0, 1)] },
    { id: 'drain', title: tx('Waste branch', 'Pis su branşmanı'), style: 'dashed', arrow: true, params: [p('auto', 'Auto', 'Otomatik', 'count', 0, 0, 1)] },
    { id: 'vent', title: tx('Extract duct', 'Egzoz kanalı'), style: 'dashed', arrow: true, params: [p('auto', 'Auto', 'Otomatik', 'count', 0, 0, 1)] },
  ],
  globals: [
    p('bedrooms', 'Bedrooms (unlinked brief)', 'Yatak odası (bağlantısız taslak)', 'count', 2, 1, 5),
    p('area_m2', 'Flat gross area (unlinked brief)', 'Daire brüt alanı (bağlantısız taslak)', 'count', 90, 35, 300),
    yesNo('plumbing', 'Plumbing + drainage', 'Sıhhi tesisat + pis su', 'yes'),
    p('heating', 'Heating', 'Isıtma', 'choice', 'combi', undefined, undefined, {
      options: [
        { value: 'combi', label: tx('Individual boiler per flat (kitchen)', 'Daire başına kombi (mutfak)') },
        { value: 'central', label: tx('Central plant (plant room)', 'Merkezi kazan dairesi') },
        { value: 'none', label: tx('None', 'Yok') },
      ],
    }),
    yesNo('ventilation', 'Extract ventilation (wet rooms, kitchen)', 'Egzoz havalandırması (ıslak hacim, mutfak)', 'yes'),
    yesNo('fire_hose', 'Fire hose cabinets at stairs', 'Merdivenlerde yangın dolabı', 'no'),
    yesNo('sprinklers', 'Sprinklers', 'Sprinkler', 'no'),
    yesNo('gas', 'Natural gas', 'Doğalgaz', 'yes'),
    // heat load inputs (project / national annex data — no defaults)
    opt('theta_e', 'Design outdoor temperature θe (TS 825 / EN 12831-1 NA)', 'Dış tasarım sıcaklığı θe (TS 825 / EN 12831-1 UE)', 'temperature_c', -40, 20),
    p('theta_i', 'Design indoor temperature θint (project)', 'İç tasarım sıcaklığı θint (proje)', 'temperature_c', 20, 10, 30),
    opt('u_wall', 'External wall U (energy study / TS 825)', 'Dış duvar U (enerji kimlik / TS 825)', 'u_value', 0.05, 5),
    opt('u_window', 'Window U (manufacturer / TS 825)', 'Pencere U (üretici / TS 825)', 'u_value', 0.3, 7),
    opt('n_air', 'Air change rate n (EN 12831-1 NA)', 'Hava değişim oranı n (EN 12831-1 UE)', 'rate_per_h', 0, 10),
    opt('window_h_m', 'Window height when the project has none', 'Projede yoksa pencere yüksekliği', 'height_m', 0.3, 3.5),
    p('room_h_m', 'Room height when the project has none (project)', 'Projede yoksa mahal yüksekliği (proje)', 'height_m', 2.7, 2.2, 6),
    p('dt_heat', 'Heating flow / return difference Δθ (project design)', 'Isıtma gidiş / dönüş farkı Δθ (proje tasarımı)', 'temp_diff_k', 20, 5, 40),
    p('v_heat', 'Heating pipe velocity limit (project design)', 'Isıtma borusu hız sınırı (proje tasarımı)', 'velocity_m_s', 0.5, 0.1, 2),
    // drainage (EN 12056-2 table values — user data)
    opt('k_factor', 'Frequency factor K (EN 12056-2 Table 3)', 'Kullanım sıklığı katsayısı K (EN 12056-2 Çizelge 3)', 'ratio', 0.1, 2),
    opt('du_wc', 'DU WC (EN 12056-2 Table 2)', 'DU klozet (EN 12056-2 Çizelge 2)', 'flow_l_s', 0, 5),
    opt('du_basin', 'DU wash basin', 'DU lavabo', 'flow_l_s', 0, 5),
    opt('du_shower', 'DU shower', 'DU duş', 'flow_l_s', 0, 5),
    opt('du_sink', 'DU kitchen sink', 'DU evye', 'flow_l_s', 0, 5),
    opt('du_washer', 'DU washing machine', 'DU çamaşır makinesi', 'flow_l_s', 0, 5),
    opt('du_dish', 'DU dishwasher', 'DU bulaşık makinesi', 'flow_l_s', 0, 5),
    opt('du_gully', 'DU floor gully', 'DU yer süzgeci', 'flow_l_s', 0, 5),
    opt('slope_pct', 'Branch gradient (EN 12056-2 NA / project)', 'Branşman eğimi (EN 12056-2 UE / proje)', 'percent', 0.5, 10),
    // fire (EN 12845 / NFPA 13 hazard class — user data)
    opt('spr_spacing_m', 'Max sprinkler spacing (EN 12845 / NFPA 13)', 'En büyük sprinkler aralığı (EN 12845 / NFPA 13)', 'length_m', 1, 6),
    opt('spr_area_m2', 'Max area per sprinkler (EN 12845 / NFPA 13)', 'Sprinkler başına en büyük alan (EN 12845 / NFPA 13)', 'count', 1, 30),
  ],
  aiHint:
    'Set globals only (heating combi|central|none, plumbing, ventilation, fire_hose, sprinklers, gas, and theta_e / u_wall / u_window / n_air / DU values ONLY when the user states them). Use "nodes": [] — the engine places fixtures, risers, emitters, extracts, fire and gas points from the rooms of the linked architecture project. Never invent standard values.',
  related: [{ href: '/fluid-dynamics', label: tx('Pipe flow / pressure drop', 'Boru akışı / basınç kaybı') }],

  example(): DiagramDoc {
    return servicesTemplate.prepare!({ version: 1, templateId: 'building-services', title: 'Mechanical installations', globals: {}, nodes: [], edges: [] });
  },

  prepare(input, previous) {
    const tpl = servicesTemplate;
    const doc: DiagramDoc = { ...input, nodes: input.nodes.filter((n) => Number(n.params.auto) === 1 || (Number.isFinite(n.x) && Number.isFinite(n.y))) };
    const G = (k: string) => globalParam(tpl, doc, k);
    const N = (k: string) => globalNum(tpl, doc, k);
    const briefKey = `${Math.round(N('bedrooms'))}|${N('area_m2')}`;
    const prevKey = previous ? `${Math.round(globalNum(tpl, previous, 'bedrooms'))}|${globalNum(tpl, previous, 'area_m2')}` : '';
    let underlay = doc.underlay ?? (previous && prevKey === briefKey ? previous.underlay : undefined);
    if (!underlay || (!doc.link && previous && prevKey !== briefKey)) underlay = underlayFromBrief(Math.round(N('bedrooms')), N('area_m2'));
    const o: ServiceOptions = {
      plumbing: G('plumbing') === 'yes',
      heating: String(G('heating')) as ServiceOptions['heating'],
      ventilation: G('ventilation') === 'yes',
      fireHose: G('fire_hose') === 'yes',
      sprinklers: G('sprinklers') === 'yes',
      sprinklerSpacingM: N('spr_spacing_m'),
      sprinklerAreaM2: N('spr_area_m2'),
      gas: G('gas') === 'yes',
    };
    const gen = populateServices(underlay, o);
    // user-moved auto points keep their position; manual points and edges stay
    const prevAuto = new Map([...(previous?.nodes ?? []), ...doc.nodes].filter((n) => Number(n.params.auto) === 1).map((n) => [n.id, n]));
    const auto = gen.nodes.map((n) => {
      const was = prevAuto.get(n.id);
      return was && was.symbol === n.symbol && roomAt(underlay, [was.x, was.y])?.id === n.params.room ? { ...n, x: was.x, y: was.y } : n;
    });
    const manual = doc.nodes.filter((n) => Number(n.params.auto ?? 0) !== 1);
    const ids = new Set([...auto, ...manual].map((n) => n.id));
    const manualEdges = doc.edges.filter((e) => Number(e.params?.auto ?? 0) !== 1 && ids.has(e.from) && ids.has(e.to));
    return { ...doc, underlay, nodes: [...auto, ...manual], edges: [...gen.edges, ...manualEdges] };
  },

  solve(doc) {
    const tpl = servicesTemplate;
    const sol = emptySolution();
    const tables: ResultTable[] = [];
    const u = doc.underlay;
    const G = (k: string) => globalParam(tpl, doc, k);
    const N = (k: string) => globalNum(tpl, doc, k);
    const has = (k: string) => Number.isFinite(N(k));
    const byId = new Map(doc.nodes.map((n) => [n.id, n]));
    const roomOf = (n: DiagramNode) => u?.rooms.find((r) => r.id === n.params.room);
    const count = (sym: string) => doc.nodes.filter((n) => n.symbol === sym).length;
    const assumptions: string[] = [
      'Fixture counts per room kind and point positions are project defaults (SERVICE_RULES); edit them on the plan.',
      'Room height = storey height of the linked project (conservative), or the room-height input.',
      'Heat load: simplified EN 12831-1 (external walls and windows of the room, no thermal bridges, no reheat, adjacent rooms at the same temperature).',
    ];
    if (!u) sol.needsData.push(tx('No floor plan: link a project or set the brief.', 'Plan yok: bir proje bağlayın ya da taslak girin.'));
    if (doc.link) sol.summary.push(row('proj', 'Linked project', 'Bağlı proje', `${doc.link.title} · ${doc.link.levelKey}${doc.link.unitIndex !== null ? ` · ${doc.link.unitIndex + 1}` : ''}`, '', 0));

    // ── heating (EN 12831-1)
    const heatingOn = G('heating') !== 'none';
    const heatMissing = ['theta_e', 'u_wall', 'u_window', 'n_air'].filter((k) => !has(k));
    let totalHeatW = 0;
    if (heatingOn && u) {
      if (heatMissing.length)
        sol.needsData.push(
          tx(
            `Heat load needs ${heatMissing.join(', ')}: design outdoor temperature (TS 825 / EN 12831-1 national annex), U values from the energy study, air change rate (EN 12831-1 NA).`,
            `Isı yükü için ${heatMissing.join(', ')} gerekli: dış tasarım sıcaklığı (TS 825 / EN 12831-1 ulusal ek), enerji kimlik / TS 825 hesabından U değerleri, hava değişim oranı (EN 12831-1 UE).`,
          ),
        );
      const roomH = u.storeyHeightM ?? N('room_h_m');
      const rows: (string | number)[][] = [];
      let missingWinH = false;
      for (const r of u.rooms) {
        const rads = doc.nodes.filter((n) => n.symbol === 'radiator' && n.params.room === r.id);
        if (!SERVICE_RULES[r.kind]?.heated) continue;
        sol.checks.push({ id: `rad-${r.id}`, ok: rads.length > 0, message: tx(`${r.name.en}: ${rads.length} emitter(s)`, `${r.name.tr}: ${rads.length} ısıtıcı`) });
        const extM = exteriorWallLengthM(u, r);
        let winM2 = 0;
        for (const w of u.openings.filter((x) => (x.kind === 'window' || x.kind === 'balconyDoor') && x.rooms.includes(r.id) && x.rooms.includes('outside'))) {
          const h = w.height ? w.height / 100 : N('window_h_m');
          if (!Number.isFinite(h)) missingWinH = true;
          else winM2 += (w.width / 100) * h;
        }
        if (heatMissing.length) {
          rows.push([r.name.tr, r.areaM2, extM, winM2, '—', '—', '—', rads.length]);
          continue;
        }
        const q = roomHeatLoss({ areaM2: r.areaM2, heightM: roomH, extWallM: extM, windowM2: winM2 }, { uWall: N('u_wall'), uWindow: N('u_window'), thetaInt: N('theta_i'), thetaExt: N('theta_e'), airChange: N('n_air') });
        totalHeatW += q.totalW;
        rows.push([r.name.tr, r.areaM2, extM, winM2, q.transmissionW, q.ventilationW, q.totalW, rads.length]);
        for (const n of rads) sol.nodeResults[n.id] = [row('q', 'Required output', 'Gerekli ısı gücü', q.totalW / rads.length, 'W', 0)];
      }
      if (missingWinH) sol.needsData.push(tx('Window heights: the plan has no opening schedule — enter the window height.', 'Pencere yükseklikleri: planda doğrama listesi yok — pencere yüksekliğini girin.'));
      tables.push({
        id: 'heat',
        title: tx('Room heat load (EN 12831-1, simplified)', 'Mahal ısı yükü (EN 12831-1, basitleştirilmiş)'),
        columns: [tx('Room', 'Mahal'), tx('Area m²', 'Alan m²'), tx('Ext. wall m', 'Dış duvar m'), tx('Window m²', 'Pencere m²'), tx('Φ_T W', 'Φ_T W'), tx('Φ_V W', 'Φ_V W'), tx('Φ W', 'Φ W'), tx('Emitters', 'Isıtıcı')],
        rows,
      });
      if (!heatMissing.length) {
        const q = heatingFlowLs(totalHeatW, N('dt_heat'));
        sol.summary.push(
          row('heat', 'Design heat load (level)', 'Tasarım ısı yükü (kat)', totalHeatW / 1000, 'kW', 2),
          row('hflow', 'Heating water flow', 'Isıtma suyu debisi', q, 'L/s', 3),
          row('hbore', 'Main pipe min. bore', 'Ana boru en küçük iç çap', minBoreMm(q, N('v_heat')), 'mm', 1),
        );
        for (const b of doc.nodes.filter((n) => n.symbol === 'boiler')) {
          const room = roomOf(b);
          // combi boiler: the rooms it serves = the heated rooms nearest to it (same flat heuristic)
          const share = G('heating') === 'combi' ? boilerShareW(doc, u, b, totalHeatW, tpl) : totalHeatW;
          sol.nodeResults[b.id] = [row('cap', 'Heat load served', 'Karşıladığı ısı yükü', share / 1000, 'kW', 2), row('room', 'Room', 'Mahal', room?.name.tr ?? '—', '', 0)];
        }
      }
      if (G('heating') === 'central' && !doc.nodes.some((n) => n.symbol === 'boiler'))
        sol.checks.push({ id: 'plant', ok: false, message: tx('Central heating: no plant room on this level — link the basement level for the boiler room.', 'Merkezi ısıtma: bu katta kazan dairesi yok — kazan dairesi için bodrum katı bağlayın.') });
      sol.summary.push(row('nrad', 'Emitters', 'Isıtıcı', count('radiator'), '', 0));
    }

    // ── plumbing / drainage (EN 12056-2)
    if (G('plumbing') === 'yes' && u) {
      const fixtures = doc.nodes.filter((n) => SYM.get(n.symbol)?.du);
      const stacks = doc.nodes.filter((n) => n.symbol === 'stack');
      const duKeys = [...new Set(fixtures.map((n) => SYM.get(n.symbol)!.du!))];
      const duMissing = duKeys.filter((k) => !has(k));
      if (!has('k_factor') || duMissing.length)
        sol.needsData.push(tx(`Waste-water flow needs EN 12056-2 Table 2 DU values (${duMissing.join(', ') || '—'}) and the frequency factor K (Table 3).`, `Atık su debisi için EN 12056-2 Çizelge 2 DU değerleri (${duMissing.join(', ') || '—'}) ve K katsayısı (Çizelge 3) gerekli.`));
      sol.needsData.push(tx('Supply pipe sizing needs EN 806-3 loading units and its LU → diameter table (or DIN 1988-300).', 'Temiz su boru çapı için EN 806-3 yük birimleri ve YB → çap tablosu (veya DIN 1988-300) gerekli.'));
      const drainOk = has('k_factor') && !duMissing.length;
      const stackRows: (string | number)[][] = [];
      for (const st of stacks) {
        const feeds = doc.edges.filter((e) => e.kind === 'drain' && e.to === st.id).map((e) => byId.get(e.from)).filter((n): n is DiagramNode => !!n);
        const dus = drainOk ? feeds.map((n) => N(SYM.get(n.symbol)!.du!)) : [];
        const q = drainOk ? wasteWaterFlow(dus, N('k_factor')) : NaN;
        stackRows.push([st.label, roomOf(st)?.name.tr ?? '—', feeds.length, drainOk ? dus.reduce((a, b) => a + b, 0) : '—', drainOk ? q : '—']);
        if (drainOk) sol.nodeResults[st.id] = [row('qww', 'Qww (per storey)', 'Qww (kat başına)', q, 'L/s', 2), row('n', 'Fixtures', 'Armatür', feeds.length, '', 0)];
      }
      tables.push({ id: 'drain', title: tx('Waste stacks (EN 12056-2)', 'Pis su kolonları (EN 12056-2)'), columns: [tx('Stack', 'Kolon'), tx('Room / shaft', 'Mahal / şaft'), tx('Fixtures', 'Armatür'), tx('ΣDU L/s', 'ΣDU L/s'), tx('Qww L/s', 'Qww L/s')], rows: stackRows });
      for (const e of doc.edges.filter((x) => x.kind === 'drain')) {
        const a = byId.get(e.from);
        const b = byId.get(e.to);
        if (!a || !b) continue;
        const L = routeLenM(tpl, a, b);
        const rows = [row('l', 'Branch length', 'Branşman boyu', L, 'm', 2)];
        if (has('slope_pct')) rows.push(row('fall', 'Fall', 'Kot farkı', L * N('slope_pct') * 10, 'mm', 0));
        sol.edgeResults[e.id] = rows;
      }
      for (const n of fixtures) {
        const ok = doc.edges.some((e) => e.kind === 'drain' && e.from === n.id);
        if (!ok) sol.checks.push({ id: `drain-${n.id}`, target: n.id, ok: false, message: tx(`${n.label}: not connected to a waste stack.`, `${n.label}: pis su kolonuna bağlı değil.`) });
      }
      const wet = u.rooms.filter((r) => (SERVICE_RULES[r.kind]?.fixtures.length ?? 0) > 0);
      for (const r of wet) {
        const n = fixtures.filter((f) => f.params.room === r.id).length;
        sol.checks.push({ id: `fx-${r.id}`, ok: n > 0, message: tx(`${r.name.en}: ${n} fixture(s)`, `${r.name.tr}: ${n} armatür`) });
      }
      sol.summary.push(row('nfx', 'Fixtures', 'Armatür', fixtures.length, '', 0), row('nst', 'Waste stacks', 'Pis su kolonu', stacks.length, '', 0));
    }

    // ── ventilation
    if (G('ventilation') === 'yes' && u) {
      for (const e of doc.nodes.filter((n) => n.symbol === 'extract')) {
        const ok = doc.edges.some((x) => x.kind === 'vent' && x.from === e.id);
        sol.checks.push({ id: `vent-${e.id}`, target: e.id, ok: ok ? true : null, message: ok ? tx(`${e.label}: to the exhaust shaft`, `${e.label}: egzoz şaftına bağlı`) : tx(`${e.label}: no shaft on this plan — through-wall or roof extract to be detailed.`, `${e.label}: bu planda şaft yok — duvardan / çatıdan egzoz detaylandırılmalı.`) });
      }
      sol.needsData.push(tx('Extract air flows per room (TS EN 16798-1 / DIN 1946-6) — enter them on the extract points to size the shaft.', 'Mahal egzoz debileri (TS EN 16798-1 / DIN 1946-6) — şaftı boyutlandırmak için egzoz noktalarına girin.'));
      sol.summary.push(row('nex', 'Extract points', 'Egzoz noktası', count('extract'), '', 0));
    }

    // ── fire
    if (G('fire_hose') === 'yes') sol.summary.push(row('nhy', 'Fire hose cabinets', 'Yangın dolabı', count('hydrant'), '', 0));
    if (G('sprinklers') === 'yes') {
      if (!has('spr_spacing_m') || !has('spr_area_m2'))
        sol.needsData.push(tx('Sprinkler layout needs the hazard class spacing / area per head (EN 12845 or NFPA 13).', 'Sprinkler yerleşimi için tehlike sınıfına göre aralık / başlık alanı (EN 12845 veya NFPA 13) gerekli.'));
      else sol.summary.push(row('nsp', 'Sprinkler heads', 'Sprinkler başlığı', count('sprinkler'), '', 0));
    }
    // ── gas
    if (G('gas') === 'yes') {
      sol.needsData.push(tx('Gas pipe sizing needs the distribution company technical specification (appliance loads, allowed pressure drop).', 'Gaz borusu çapı için dağıtım şirketi teknik şartnamesi (cihaz yükleri, izin verilen basınç kaybı) gerekli.'));
      sol.summary.push(row('ngas', 'Gas appliance points', 'Gaz cihaz noktası', count('gas_point'), '', 0));
    }

    // ── bill of quantities per system
    const bom = SERVICE_SYMBOLS.filter((s) => count(s.id)).map((s) => [s.layer, `${s.title.tr} | ${s.title.en}`, count(s.id)]);
    tables.push({ id: 'bom', title: tx('Bill of quantities', 'Metraj'), columns: [tx('System', 'Sistem'), tx('Item', 'Kalem'), tx('Qty', 'Adet')], rows: bom });
    sol.tables = tables;
    assumptions.push(`ρ·c_p air = ${AIR_RHO_CP_WH_M3K} Wh/(m³·K)`);
    return finish(tpl, doc, sol, assumptions);
  },
};

/** Heat load of the heated rooms nearest to this boiler (one boiler per flat heuristic). */
function boilerShareW(doc: DiagramDoc, u: PlanUnderlay, boiler: DiagramNode, totalW: number, tpl: DiagramTemplate): number {
  const boilers = doc.nodes.filter((n) => n.symbol === 'boiler');
  if (boilers.length <= 1) return totalW;
  const N = (k: string) => globalNum(tpl, doc, k);
  let w = 0;
  for (const r of u.rooms) {
    if (!SERVICE_RULES[r.kind]?.heated) continue;
    const c = centroid(r.poly);
    const nearest = boilers.reduce((a, b) => (Math.hypot(b.x - c[0], b.y - c[1]) < Math.hypot(a.x - c[0], a.y - c[1]) ? b : a));
    if (nearest.id !== boiler.id) continue;
    let winM2 = 0;
    for (const o of u.openings.filter((x) => (x.kind === 'window' || x.kind === 'balconyDoor') && x.rooms.includes(r.id) && x.rooms.includes('outside'))) {
      const h = o.height ? o.height / 100 : N('window_h_m');
      if (Number.isFinite(h)) winM2 += (o.width / 100) * h;
    }
    w += roomHeatLoss(
      { areaM2: r.areaM2, heightM: u.storeyHeightM ?? N('room_h_m'), extWallM: exteriorWallLengthM(u, r), windowM2: winM2 },
      { uWall: N('u_wall'), uWindow: N('u_window'), thetaInt: N('theta_i'), thetaExt: N('theta_e'), airChange: N('n_air') },
    ).totalW;
  }
  return w;
}

