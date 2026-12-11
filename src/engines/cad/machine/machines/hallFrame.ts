/**
 * Sizing of one cross frame of a steel hall: lattice truss on columns, truss on
 * walls, or portal frame. Finds the smallest sections that carry every load
 * combination and keep the deflection limits.
 *
 * Normative tier: EN 1990 combinations, EN 1993-1-1 6.3 (interaction written as
 * a linear sum with second-order amplification, on the safe side).
 * Scientific tier: member forces from planeFrame.ts (direct stiffness method).
 */

import { HEA_PROFILES, HEB_PROFILES, IPE_PROFILES, type SteelProfile } from '@/data/steelProfileStandards';
import { columnResistance, E_STEEL, G, ltbResistance } from '../machineCalc';
import { solveFrame, type FrameElement, type FrameLoad, type FrameNode, type FrameResult } from '../planeFrame';

export const FY = 235;
export type Hollow = [h: number, b: number, t: number];

/** EN 10219 square sections for trusses. */
export const SHS: Hollow[] = [
  [40, 40, 3], [50, 50, 3], [50, 50, 4], [60, 60, 4], [70, 70, 4], [80, 80, 4], [80, 80, 5], [90, 90, 5], [100, 100, 5], [100, 100, 6], [120, 120, 5], [120, 120, 6],
  [140, 140, 6], [140, 140, 8], [160, 160, 8], [180, 180, 8], [180, 180, 10], [200, 200, 10], [250, 250, 10],
];
const COLS = [...HEA_PROFILES, ...HEB_PROFILES.filter((s) => s.Iy > HEA_PROFILES[HEA_PROFILES.length - 1].Iy)];
const RAFTERS = IPE_PROFILES.filter((s) => s.h >= 160);

/** Hollow section values; 0.95 covers the corner radii. */
export function hollow([h, b, t]: Hollow) {
  const A = 0.95 * (h * b - (h - 2 * t) * (b - 2 * t));
  const I = (0.95 * (b * h ** 3 - (b - 2 * t) * (h - 2 * t) ** 3)) / 12;
  const Iz = (0.95 * (h * b ** 3 - (h - 2 * t) * (b - 2 * t) ** 3)) / 12;
  return { A, I, Iz, W: I / (h / 2), Wz: Iz / (b / 2), mass: (A * 7.85) / 1000 };
}
export const inertia = (s: SteelProfile) => s.Iy * 1e4;
export const inMm = (s: SteelProfile) => ({ ...s, Iy: s.Iy * 1e4, Iz: s.Iz * 1e4 });

export interface HallInput {
  portal: boolean;
  steelCols: boolean;
  /** Span, eaves height, frame spacing, mm. */
  L: number;
  H: number;
  bay: number;
  /** Roof angle, rad. */
  alpha: number;
  /** Panels per half span and their width. */
  n: number;
  dx: number;
  /** Truss depth at the eaves. */
  eave: number;
  topAt: (x: number) => number;
  depthAt: (x: number) => number;
  /** Characteristic loads, kN/m2 of plan. */
  dead: number;
  snow: number;
  qp: number;
  /** Spacing of the lateral ties of the bottom chord. */
  tieStep: number;
  /** Design values on one frame, N; level of the corbel, mm. */
  crane?: { y: number; max: number; min: number; surge: number };
}

type Group = 'col' | 'haunch' | 'raf' | 'top' | 'bot' | 'diag' | 'vert';
export interface Usage { u: number; combo: string; N: number; M: number }
export interface HallFrame {
  col: SteelProfile;
  raf: SteelProfile;
  top: Hollow;
  bot: Hollow;
  diag: Hollow;
  vert: Hollow;
  use: Partial<Record<Group, Usage>>;
  /** Largest tension in the chords, N; sizes their bolted joints. */
  pull: { top: number; bot: number };
  drift: number;
  sag: number;
  /** Largest design reactions of one support, N and N mm. */
  base: { N: number; H: number; M: number; up: number };
  stable: boolean;
}

const COMBOS: [string, number[]][] = [
  ['1,35G+1,5S', [1.35, 1.5, 0, 0, 0, 1.35]],
  ['1,35G+1,5S+0,9W', [1.35, 1.5, 0, 0.9, 0, 1.35]],
  ['1,35G+1,5S(tek taraf)+0,9W', [1.35, 0, 1.5, 0.9, 0, 1.35]],
  ['1,35G+1,5W+0,75S', [1.35, 0.75, 0, 1.5, 0, 1.35]],
  ['G+1,5W (emme)', [1, 0, 0, 0, 1.5, 0]],
];

export function sizeHallFrame(q: HallInput): HallFrame {
  const { portal, steelCols, L, H, bay, alpha, n, dx, eave, topAt, depthAt, tieStep, crane } = q;
  const half = L / 2;
  const st = { col: 0, raf: 0, top: 1, bot: 1, diag: 0, vert: 0 };
  const tube = (g: Group, idx = st) => SHS[idx[g as 'top']];

  const nodes: FrameNode[] = [];
  const els: (FrameElement & { g: Group; L: number })[] = [];
  let topIds: number[] = [];
  let colEls: number[][] = [[], []];
  let corbel: number[] = [];

  const setup = () => {
    nodes.length = 0;
    els.length = 0;
    topIds = [];
    corbel = [];
    colEls = [[], []];
    const node = (x: number, y: number, fix?: FrameNode['fix']) => nodes.push({ x, y, fix }) - 1;
    const el = (a: number, b: number, g: Group, A: number, I?: number) =>
      els.push({ a, b, A, I, g, L: Math.hypot(nodes[a].x - nodes[b].x, nodes[a].y - nodes[b].y) }) - 1;
    const col = COLS[st.col];
    // Columns: foot, corbel, bottom chord, top
    const sides = [-1, 1].map((k, i) => {
      if (!steelCols) return [];
      const ids = [node(k * half, 0, { x: true, y: true, r: !portal })];
      if (crane) { const c = node(k * half, crane.y); corbel.push(c); ids.push(c); }
      if (!portal) ids.push(node(k * half, H - eave));
      ids.push(node(k * half, H));
      for (let j = 0; j + 1 < ids.length; j++) colEls[i].push(el(ids[j], ids[j + 1], 'col', col.A, inertia(col)));
      return ids;
    });
    if (portal) {
      const r = RAFTERS[st.raf];
      const h = 1.5 * r.h; // mean depth of the haunch
      const Ih = (r.tw * h ** 3) / 12 + 2 * r.b * r.tf * (h / 2) ** 2;
      const xs = [0, 0.1, 0.2, 0.3, 0.4, 0.5].map((f) => -half + f * L);
      const all = [...xs, ...xs.slice(0, -1).reverse().map((x) => -x)];
      topIds = all.map((x, i) => (i === 0 ? sides[0].at(-1)! : i === all.length - 1 ? sides[1].at(-1)! : node(x, topAt(x))));
      for (let i = 0; i + 1 < all.length; i++) {
        const end = i === 0 || i === all.length - 2;
        el(topIds[i], topIds[i + 1], end ? 'haunch' : 'raf', end ? 1.4 * r.A : r.A, end ? Ih : inertia(r));
      }
      return;
    }
    const bot: number[] = [];
    for (let i = 0; i <= 2 * n; i++) {
      const x = -half + i * dx;
      const end = i === 0 || i === 2 * n;
      const side = i === 0 ? sides[0] : i === 2 * n ? sides[1] : [];
      topIds.push(side.at(-1) ?? node(x, topAt(x)));
      bot.push(side.at(-2) ?? node(x, topAt(x) - depthAt(x), end ? { x: i === 0, y: true } : undefined));
    }
    const A = (g: Group) => hollow(tube(g)).A;
    for (let i = 0; i < 2 * n; i++) {
      el(topIds[i], topIds[i + 1], 'top', A('top'));
      el(bot[i], bot[i + 1], 'bot', A('bot'));
      // Pratt web: the diagonals fall towards midspan and carry tension
      if (i < n) el(topIds[i], bot[i + 1], 'diag', A('diag'));
      else el(bot[i], topIds[i + 1], 'diag', A('diag'));
    }
    const skip = steelCols ? 1 : 0;
    for (let i = skip; i <= 2 * n - skip; i++) el(topIds[i], bot[i], 'vert', A('vert'));
  };

  /** Characteristic cases: dead, snow, snow drifted to one side, wind with inner suction, wind with inner pressure, crane. */
  const cases = (frameKg: number): FrameLoad[] => {
    const t = bay / 1000; // kN/m2 x m = N/mm
    /** `down` per m2 of plan; `out` perpendicular to the roof, outwards. */
    const roof = (down: (x: number) => number, out: (x: number) => number): FrameLoad => {
      if (portal) {
        return { spans: els.flatMap((e, i): [number, number, number][] => {
          if (e.g !== 'raf' && e.g !== 'haunch') return [];
          const x = (nodes[e.a].x + nodes[e.b].x) / 2;
          return [[i, out(x) * t * Math.sign(x) * Math.sin(alpha), (out(x) - down(x)) * t * Math.cos(alpha)]];
        }) };
      }
      return { nodes: topIds.map((id, i) => {
        // Every panel gives half of its load to each end
        let [fx, fy] = [0, 0];
        for (const j of [i - 1, i]) {
          if (j < 0 || j >= 2 * n) continue;
          const x = -half + (j + 0.5) * dx;
          fx += (out(x) * Math.sign(x) * Math.tan(alpha) * t * dx) / 2;
          fy += ((out(x) - down(x)) * t * dx) / 2;
        }
        return [id, fx, fy];
      }) };
    };
    // Wind from the left: outer coefficients walls +0.8 / -0.5, roof -0.7 / -0.5
    const wind = (inner: number): FrameLoad => {
      const r = roof(() => 0, (x) => ((x < 0 ? 0.7 : 0.5) + inner) * q.qp);
      return { nodes: r.nodes, spans: [
        ...(r.spans ?? []),
        ...colEls[0].map((i): [number, number, number] => [i, (0.8 - inner) * q.qp * t, 0]),
        ...colEls[1].map((i): [number, number, number] => [i, (0.5 + inner) * q.qp * t, 0]),
      ] };
    };
    const dead = q.dead + (frameKg * G) / (L * bay) * 1000;
    const ecc = 350 + COLS[st.col].h / 2;
    return [
      roof(() => dead, () => 0), roof(() => q.snow, () => 0), roof((x) => (x < 0 ? 0.5 : 1) * q.snow, () => 0), wind(-0.3), wind(0.2),
      crane ? { nodes: [[corbel[0], crane.surge, -crane.max, -crane.max * ecc], [corbel[1], crane.surge, -crane.min, crane.min * ecc]] } : {},
    ];
  };

  const bar = (k: Hollow, N: number, inPlane: number, out: number) => {
    const p = hollow(k);
    return N >= 0 ? N / (p.A * FY) : -N / Math.min(columnResistance(p.A, p.I, inPlane, FY, 0.49), columnResistance(p.A, p.Iz, out, FY, 0.49));
  };
  const beamColumn = (s: SteelProfile, N: number, M: number, Ly: number, Lz: number, Llt: number, W = inertia(s) / (s.h / 2)) => {
    const comp = Math.max(0, -N);
    const Ncr = (Math.PI ** 2 * E_STEEL * inertia(s)) / Ly ** 2;
    const amp = comp < 0.9 * Ncr ? 1 / (1 - comp / Ncr) : 10;
    const NRd = N > 0 ? s.A * FY : Math.min(columnResistance(s.A, inertia(s), Ly, FY, 0.34), columnResistance(s.A, s.Iz * 1e4, Lz, FY, 0.49));
    return Math.abs(N) / NRd + (amp * M) / ((ltbResistance(inMm(s), Llt, FY).chi * W * FY) / 1.1);
  };
  const Hcol = portal ? H : H - eave;
  const LyCol = (portal ? 2.5 : 1.5) * Hcol; // sway buckling, safe side
  const slope = half / Math.cos(alpha);
  const panel = dx / Math.cos(alpha);

  let use: HallFrame['use'] = {};
  let base = { N: 0, H: 0, M: 0, up: 0 };
  let pull = { top: 0, bot: 0 };
  let [drift, sag, kg, stable] = [0, 0, 0, true];
  const mixed = (r: FrameResult[], k: number[], get: (f: FrameResult) => number) => r.reduce((sum, f, j) => sum + k[j] * get(f), 0);

  for (let round = 0; round < 80; round++) {
    setup();
    const r = solveFrame(nodes, els, cases(kg));
    if (!r) { stable = false; break; }
    use = {};
    base = { N: 0, H: 0, M: 0, up: 0 };
    pull = { top: 0, bot: 0 };
    const rafter = RAFTERS[st.raf];
    const Wh = ((rafter.tw * (2 * rafter.h) ** 3) / 12 + 2 * rafter.b * rafter.tf * rafter.h ** 2) / rafter.h;
    const next = { ...st };
    for (const [combo, k] of COMBOS) {
      els.forEach((e, i) => {
        const N = mixed(r, k, (f) => f.el[i].N);
        const M = mixed(r, k, (f) => f.el[i].M); // sum of largest values, safe side
        if (e.g === 'top' || e.g === 'bot') pull[e.g] = Math.max(pull[e.g], N);
        const truss = e.g === 'top' || e.g === 'bot' || e.g === 'diag' || e.g === 'vert';
        const out = e.g === 'bot' ? tieStep : e.L;
        const u = e.g === 'col' ? beamColumn(COLS[st.col], N, M, LyCol, Hcol, Hcol)
          : e.g === 'raf' ? beamColumn(rafter, N, M, slope, panel, 2 * panel)
            : e.g === 'haunch' ? beamColumn(rafter, N, M, slope, panel, 2 * panel, Wh)
              : bar(tube(e.g), N, 0.9 * e.L, out);
        if (!use[e.g] || u > use[e.g]!.u) use[e.g] = { u, combo, N, M };
        if (truss) while (next[e.g as 'top'] < SHS.length - 1 && bar(tube(e.g, next), N, 0.9 * e.L, out) > 0.92) next[e.g as 'top']++;
      });
      nodes.forEach((p, i) => {
        if (!p.fix) return;
        const [rx, ry, rm] = [0, 1, 2].map((d) => mixed(r, k, (f) => f.reactions[i][d]));
        base = { N: Math.max(base.N, ry), up: Math.max(base.up, -ry), H: Math.max(base.H, Math.abs(rx)), M: Math.max(base.M, Math.abs(rm)) };
      });
    }
    const peak = topIds[Math.floor(topIds.length / 2)];
    drift = steelCols ? Math.max(Math.abs(r[3].u[topIds[0]][0]), Math.abs(r[3].u[topIds.at(-1)!][0])) : 0;
    sag = Math.abs(r[0].u[peak][1] + r[1].u[peak][1]);
    // The chords carry the web: never narrower
    next.top = Math.max(next.top, next.diag, next.vert);
    next.bot = Math.max(next.bot, next.diag, next.vert);
    const sways = steelCols && drift > H / 150;
    // Against sway the weaker of column and rafter grows
    const rafterSways = portal && sways && st.raf < RAFTERS.length - 1 && (inertia(rafter) < 1.3 * inertia(COLS[st.col]) || st.col === COLS.length - 1);
    if (((use.col?.u ?? 0) > 0.95 || (sways && !rafterSways)) && st.col < COLS.length - 1) next.col++;
    if (portal && st.raf < RAFTERS.length - 1 && (Math.max(use.raf?.u ?? 0, use.haunch?.u ?? 0) > 0.95 || sag > L / 200 || rafterSways)) next.raf++;
    if (!portal && sag > L / 250) {
      next.top = Math.min(SHS.length - 1, next.top + 1);
      next.bot = Math.min(SHS.length - 1, next.bot + 1);
    }
    kg = els.reduce((sum, e) => sum + (e.g === 'col' ? 0 : e.g === 'raf' || e.g === 'haunch' ? RAFTERS[next.raf].mass : hollow(tube(e.g, next)).mass) * (e.L / 1000), 0);
    const same = (Object.keys(st) as (keyof typeof st)[]).every((k) => st[k] === next[k]);
    Object.assign(st, next);
    if (same && round > 0) break;
  }
  return { col: COLS[st.col], raf: RAFTERS[st.raf], top: SHS[st.top], bot: SHS[st.bot], diag: SHS[st.diag], vert: SHS[st.vert], use, pull, drift, sag, base, stable };
}
