/**
 * Apartment electrical calculation (pure, deterministic).
 *
 * Methodology (Normative tier unless noted):
 *  - circuit loads: EİTY xi (12 W/m² lighting), xii (300 W per socket-outlet), dedicated
 *    appliance powers = project inputs;
 *  - Ib = P / (U0·cosφ) single-phase final circuits;
 *  - MCB: Ib ≤ In (IEC 60364-4-43 §433.1), IEC 60898-1 ratings; In ≤ Iz only when the user has
 *    entered Iz values (EİTY Çizelge 13 / IEC 60364-5-52 Annex B) — otherwise "needs data";
 *  - cross-section: max(EİTY ix/x minimum, smallest IEC 60228 size meeting the voltage-drop limit);
 *  - voltage drop: IEC 60364-5-52 Annex G formula, limits EİTY Madde 57 (1.5 % lighting/socket,
 *    3 % motor) counted from the building connection box (feeder + final circuit);
 *  - RCD 30 mA: socket-outlet circuits (IEC 60364-4-41 §411.3.3), bathroom circuits
 *    (IEC 60364-7-701), EV point type A + 6 mA DC detection or type B (IEC 60364-7-722);
 *  - demand: EİTY Madde 57 a.2 (60 % / 40 %, ≥ 3 kW); EV at diversity 1 (IEC 60364-7-722);
 *  - cable lengths: Manhattan route panel → point + vertical drops (Heuristic tier, stated).
 */

import type { DiagramNode, PlanUnderlay } from '../schema';
import { voltageDropAnnexG } from '../calc/electrical';
import { DEVICE_BY_ID, PROTOCOLS, type Capability, type DeviceType, type Ecosystem, type Protocol } from './catalogue';
import {
  CSA_SERIES, EITY_DU_LIMIT_PCT, EITY_LIGHTING_W_PER_M2, EITY_MIN_CSA, EITY_SOCKET_W, MCB_SERIES_A, RCCB_SERIES_A, dwellingDemandKw, nextRating,
} from './regulation';
import { WET_KINDS, isBedroom, type Pt } from './plan';

export interface ElecSettings {
  u0: number;
  phases: 1 | 3;
  cosPhi: number;
  ceilingM: number;
  feederLengthM: number;
  feederCsa: number;
  inLighting: number;
  inSocket: number;
  rcdMaxCircuits: number;
  /** Iz by cross-section (A) from EİTY Çizelge 13 / IEC 60364-5-52 Annex B; empty = unknown */
  iz: Partial<Record<number, number>>;
  /** default power per dedicated outlet type (W) */
  dedicatedW: Record<string, number>;
}

export type CircuitClass = 'lighting' | 'socket' | 'dedicated' | 'aux';

export interface Circuit {
  id: string;
  cls: CircuitClass;
  title: { en: string; tr: string };
  rooms: string[];
  nodeIds: string[];
  points: number;
  powerW: number;
  ib: number;
  inA: number;
  curve: 'B' | 'C';
  csa: number;
  lengthM: number;
  cableM: number;
  duCircuitPct: number;
  duTotalPct: number;
  duLimitPct: number;
  rcd: string | null;
  phase: 'L1' | 'L2' | 'L3';
  motor: boolean;
  ev: boolean;
  wet: boolean;
  /** In ≤ Iz: true / false / null (no Iz data) */
  izOk: boolean | null;
}

export interface RcdGroup {
  id: string;
  inA: number;
  type: 'A' | 'A+6mA DC' | 'B';
  circuits: string[];
}

export interface ElecResult {
  circuits: Circuit[];
  rcds: RcdGroup[];
  installedKw: number;
  demandKw: number;
  evKw: number;
  demandCurrentA: number;
  mainInA: number | null;
  feederDuPct: number;
  phaseLoadA: Record<'L1' | 'L2' | 'L3', number>;
  nodeCircuit: Map<string, string>;
  lightingWByRoom: Map<string, number>;
}

const roomOf = (n: DiagramNode) => String(n.params.room ?? '');
const num = (v: unknown, d: number) => {
  const x = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(x) && v !== '' ? x : d;
};

export function heightOf(n: DiagramNode, t: DeviceType | undefined, ceilingM: number): number {
  return num(n.params.height_m, t?.heightM ?? ceilingM);
}

/** Manhattan route through the ceiling: panel → riser → ceiling run → drop to the point (m). */
export function routeLengthM(panel: DiagramNode, n: DiagramNode, s: ElecSettings): number {
  const pt = DEVICE_BY_ID.get(panel.symbol);
  const nt = DEVICE_BY_ID.get(n.symbol);
  const horiz = (Math.abs(n.x - panel.x) + Math.abs(n.y - panel.y)) / 100;
  return horiz + Math.max(0, s.ceilingM - heightOf(panel, pt, s.ceilingM)) + Math.max(0, s.ceilingM - heightOf(n, nt, s.ceilingM));
}

/** nearest-neighbour chain from the panel through all points (cable estimate, m) */
function chainLengthM(panel: DiagramNode, pts: DiagramNode[], s: ElecSettings): number {
  const left = [...pts];
  let cur: DiagramNode = panel;
  let total = 0;
  while (left.length) {
    let bi = 0;
    let bd = Infinity;
    left.forEach((p, i) => {
      const d = Math.abs(p.x - cur.x) + Math.abs(p.y - cur.y);
      if (d < bd) {
        bd = d;
        bi = i;
      }
    });
    const nxt = left.splice(bi, 1)[0];
    total += bd / 100 + 2 * Math.max(0, s.ceilingM - heightOf(nxt, DEVICE_BY_ID.get(nxt.symbol), s.ceilingM));
    cur = nxt;
  }
  return total + Math.max(0, s.ceilingM - heightOf(panel, DEVICE_BY_ID.get(panel.symbol), s.ceilingM));
}

const DAY = new Set(['living', 'kitchen', 'entry', 'corridor', 'balcony', 'storage']);
const zoneOf = (kind: string) => (DAY.has(kind) ? 'day' : 'night');

export function calculate(u: PlanUnderlay | undefined, nodes: DiagramNode[], s: ElecSettings): ElecResult {
  const panel = nodes.find((n) => n.symbol === 'panel');
  const kindOf = new Map((u?.rooms ?? []).map((r) => [r.id, r.kind]));
  const areaOf = new Map((u?.rooms ?? []).map((r) => [r.id, r.areaM2]));
  const nodeCircuit = new Map<string, string>();
  const circuits: Circuit[] = [];
  if (!panel) {
    return { circuits, rcds: [], installedKw: 0, demandKw: 0, evKw: 0, demandCurrentA: 0, mainInA: null, feederDuPct: 0, phaseLoadA: { L1: 0, L2: 0, L3: 0 }, nodeCircuit, lightingWByRoom: new Map() };
  }

  // lighting power per room: EİTY 12 W/m² shared by the room's luminaires (unless a power is given)
  const lights = nodes.filter((n) => DEVICE_BY_ID.get(n.symbol)?.category === 'lighting');
  const lightingWByRoom = new Map<string, number>();
  const pointW = new Map<string, number>();
  for (const n of lights) {
    const r = roomOf(n);
    const inRoom = lights.filter((x) => roomOf(x) === r).length;
    const w = Number.isFinite(Number(n.params.power_w)) && n.params.power_w !== '' && n.params.power_w !== undefined ? Number(n.params.power_w) : (EITY_LIGHTING_W_PER_M2 * (areaOf.get(r) ?? 4)) / inRoom;
    pointW.set(n.id, w);
    lightingWByRoom.set(r, (lightingWByRoom.get(r) ?? 0) + w);
  }
  for (const n of nodes) {
    if (pointW.has(n.id)) continue;
    const t = DEVICE_BY_ID.get(n.symbol);
    if (!t) continue;
    const given = Number(n.params.power_w);
    if (n.params.power_w !== undefined && n.params.power_w !== '' && Number.isFinite(given)) pointW.set(n.id, given);
    else if (t.circuit === 'socket') pointW.set(n.id, EITY_SOCKET_W);
    else if (t.circuit === 'dedicated') pointW.set(n.id, s.dedicatedW[t.id] ?? t.powerW ?? 0);
    else pointW.set(n.id, t.powerW ?? 0);
  }

  const mk = (cls: CircuitClass, title: { en: string; tr: string }, members: DiagramNode[], opts: { inA?: number; motor?: boolean; ev?: boolean } = {}) => {
    const id = `C${circuits.length + 1}`;
    const powerW = members.reduce((a, n) => a + (pointW.get(n.id) ?? 0), 0);
    const ib = powerW / (s.u0 * s.cosPhi);
    const base = opts.inA ?? (cls === 'lighting' ? s.inLighting : s.inSocket);
    const inA = Math.max(base, nextRating(MCB_SERIES_A, ib) ?? base);
    const rooms = [...new Set(members.map(roomOf))];
    const lengthM = Math.max(0, ...members.map((n) => routeLengthM(panel, n, s)));
    const minCsa = cls === 'lighting' ? EITY_MIN_CSA.lightingCircuit : EITY_MIN_CSA.socketCircuit;
    circuits.push({
      id, cls, title, rooms, nodeIds: members.map((n) => n.id), points: members.length, powerW, ib, inA, curve: opts.motor ? 'C' : 'B',
      csa: minCsa, lengthM, cableM: chainLengthM(panel, members, s), duCircuitPct: 0, duTotalPct: 0,
      duLimitPct: opts.motor ? EITY_DU_LIMIT_PCT.motor : EITY_DU_LIMIT_PCT.lightingSocket, rcd: null, phase: 'L1',
      motor: !!opts.motor, ev: !!opts.ev, wet: rooms.some((r) => WET_KINDS.has(kindOf.get(r) ?? '')), izOk: null,
    });
    for (const n of members) nodeCircuit.set(n.id, id);
  };

  /** split an ordered member list until each part's current fits In (ΔU handled by csa, then by splitting) */
  const splitByLoad = (members: DiagramNode[], inA: number): DiagramNode[][] => {
    const cap = inA * s.u0 * s.cosPhi;
    const parts: DiagramNode[][] = [];
    let cur: DiagramNode[] = [];
    let w = 0;
    for (const n of members) {
      const pw = pointW.get(n.id) ?? 0;
      if (cur.length && w + pw > cap) {
        parts.push(cur);
        cur = [];
        w = 0;
      }
      cur.push(n);
      w += pw;
    }
    if (cur.length) parts.push(cur);
    return parts;
  };
  const dist = (n: DiagramNode) => Math.abs(n.x - panel.x) + Math.abs(n.y - panel.y);
  const byRoomThenDist = (a: DiagramNode, b: DiagramNode) => (roomOf(a) === roomOf(b) ? dist(a) - dist(b) : roomOf(a) < roomOf(b) ? -1 : 1);
  const label = (rooms: string[]) => rooms.map((r) => u?.rooms.find((x) => x.id === r)?.name ?? { en: r, tr: r });
  const join = (rs: { en: string; tr: string }[], k: 'en' | 'tr') => [...new Set(rs.map((r) => r[k]))].join(', ');

  // ── lighting: day / night zones (≥ 2 circuits, EİTY xi); lighting-fed smart devices go with their room
  const lightingFed = nodes.filter((n) => DEVICE_BY_ID.get(n.symbol)?.circuit === 'lighting');
  for (const zone of ['day', 'night'] as const) {
    const members = lightingFed.filter((n) => zoneOf(kindOf.get(roomOf(n)) ?? 'living') === zone).sort(byRoomThenDist);
    for (const part of splitByLoad(members, s.inLighting)) {
      const rs = label([...new Set(part.map(roomOf))]);
      mk('lighting', { en: `Lighting — ${join(rs, 'en')}`, tr: `Aydınlatma — ${join(rs, 'tr')}` }, part);
    }
  }
  // ── general sockets by zone (kitchen / wet / day / bedrooms)
  const sockets = nodes.filter((n) => DEVICE_BY_ID.get(n.symbol)?.circuit === 'socket');
  const sockZone = (n: DiagramNode) => {
    const k = kindOf.get(roomOf(n)) ?? '';
    return k === 'kitchen' ? 'kitchen' : WET_KINDS.has(k) || k === 'balcony' ? 'wet' : isBedroom(k) ? 'bed' : 'day';
  };
  const zoneTitle: Record<string, { en: string; tr: string }> = {
    kitchen: { en: 'Kitchen sockets', tr: 'Mutfak prizleri' },
    wet: { en: 'Wet-area sockets', tr: 'Islak hacim prizleri' },
    day: { en: 'Sockets', tr: 'Prizler' },
    bed: { en: 'Bedroom sockets', tr: 'Yatak odası prizleri' },
  };
  for (const z of ['kitchen', 'wet', 'day', 'bed']) {
    const members = sockets.filter((n) => sockZone(n) === z).sort(byRoomThenDist);
    for (const part of splitByLoad(members, s.inSocket)) {
      const rs = label([...new Set(part.map(roomOf))]);
      mk('socket', { en: `${zoneTitle[z].en} — ${join(rs, 'en')}`, tr: `${zoneTitle[z].tr} — ${join(rs, 'tr')}` }, part);
    }
  }
  // ── dedicated (EİTY viii) and EV (IEC 60364-7-722)
  for (const n of nodes.filter((x) => DEVICE_BY_ID.get(x.symbol)?.circuit === 'dedicated')) {
    const t = DEVICE_BY_ID.get(n.symbol)!;
    const ev = t.id === 'ev_charger';
    mk('dedicated', { en: `${t.title.en} ${n.label}`, tr: `${t.title.tr} ${n.label}` }, [n], { inA: num(n.params.in_a, ev ? 32 : 16), motor: t.id === 'outlet_ac', ev });
  }
  // ── DIN-rail / hard-wired auxiliaries (KNX PSU, DALI gateway, meters)
  const aux = nodes.filter((x) => {
    const t = DEVICE_BY_ID.get(x.symbol);
    return t && t.circuit === 'none' && t.supply === 'mains' && t.id !== 'panel';
  });
  if (aux.length) mk('aux', { en: 'Auxiliaries (bus PSU, meters)', tr: 'Yardımcılar (bus güç kaynağı, ölçerler)' }, aux, { inA: 6 });

  // ── demand (EİTY Madde 57 a.2) + EV at diversity 1
  const evKw = circuits.filter((c) => c.ev).reduce((a, c) => a + c.powerW, 0) / 1000;
  const installedKw = circuits.filter((c) => !c.ev).reduce((a, c) => a + c.powerW, 0) / 1000;
  const demandKw = dwellingDemandKw(installedKw) + evKw;
  const demandCurrentA = s.phases === 3 ? (demandKw * 1000) / (3 * s.u0 * s.cosPhi) : (demandKw * 1000) / (s.u0 * s.cosPhi);
  const mainInA = nextRating(MCB_SERIES_A, demandCurrentA);
  const feeder = voltageDropAnnexG({ phases: s.phases, conductor: 'Cu', lengthM: s.feederLengthM, csaMm2: s.feederCsa, currentA: demandCurrentA, cosPhi: s.cosPhi, u0V: s.u0 });

  // ── cross-section + voltage drop
  for (const c of circuits) {
    const sized = (csa: number) => voltageDropAnnexG({ phases: 1, conductor: 'Cu', lengthM: c.lengthM, csaMm2: csa, currentA: c.ib, cosPhi: s.cosPhi, u0V: s.u0 }).percent;
    const izKnown = Object.keys(s.iz).length > 0;
    let csa = c.csa;
    // when the feeder alone uses the whole ΔU budget no final-circuit size can help: keep the
    // regulation minimum and let the ΔU check report the feeder instead of upsizing to 25 mm²
    const budgetLeft = feeder.percent < c.duLimitPct;
    for (const cand of CSA_SERIES) {
      if (cand < c.csa) continue;
      csa = cand;
      const duOk = !budgetLeft || feeder.percent + sized(cand) <= c.duLimitPct;
      const iz = s.iz[cand];
      const izOk = !izKnown || (iz !== undefined && c.inA <= iz);
      if (duOk && izOk) break;
    }
    c.csa = csa;
    c.duCircuitPct = sized(csa);
    c.duTotalPct = feeder.percent + c.duCircuitPct;
    const iz = s.iz[csa];
    c.izOk = iz === undefined ? null : c.inA <= iz;
  }

  // ── RCD groups: socket / wet / dedicated circuits; EV on its own device
  const rcds: RcdGroup[] = [];
  const needRcd = circuits.filter((c) => !c.ev && (c.cls === 'socket' || c.cls === 'dedicated' || c.wet));
  const rcdIn = nextRating(RCCB_SERIES_A, mainInA ?? demandCurrentA) ?? 100;
  for (let i = 0; i < needRcd.length; i += Math.max(1, s.rcdMaxCircuits)) {
    const grp = needRcd.slice(i, i + Math.max(1, s.rcdMaxCircuits));
    const id = `RCD${rcds.length + 1}`;
    rcds.push({ id, inA: rcdIn, type: 'A', circuits: grp.map((c) => c.id) });
    for (const c of grp) c.rcd = id;
  }
  for (const c of circuits.filter((x) => x.ev)) {
    const id = `RCD${rcds.length + 1}`;
    rcds.push({ id, inA: nextRating(RCCB_SERIES_A, c.inA) ?? 40, type: 'A+6mA DC', circuits: [c.id] });
    c.rcd = id;
  }

  // ── phases (3-phase supply: greedy balance by current)
  const phaseLoadA = { L1: 0, L2: 0, L3: 0 };
  const order = [...circuits].sort((a, b) => b.ib - a.ib || a.id.localeCompare(b.id));
  for (const c of order) {
    const ph = s.phases === 3 ? (Object.entries(phaseLoadA).sort((a, b) => a[1] - b[1] || a[0].localeCompare(b[0]))[0][0] as 'L1' | 'L2' | 'L3') : 'L1';
    c.phase = ph;
    phaseLoadA[ph] += c.ib;
  }
  return { circuits, rcds, installedKw, demandKw, evKw, demandCurrentA, mainInA, feederDuPct: feeder.percent, phaseLoadA, nodeCircuit, lightingWByRoom };
}

// ───────────────────────── smart-home checks ─────────────────────────

export interface SmartSettings {
  ecosystem: Ecosystem;
  neutralAtSwitch: boolean;
  rangeM: Record<'wifi' | '802.15.4' | 'sub-ghz' | 'ble', number>;
  wallPenaltyM: number;
}

export interface CoverageResult {
  covered: Map<string, boolean>;
  /** protocol → missing infrastructure capability */
  missing: { protocol: Protocol; need: string }[];
}

export const NEED: Partial<Record<Protocol, Capability>> = {
  'matter-thread': 'thread-br',
  zigbee: 'zigbee-coord',
  zwave: 'zwave-ctrl',
  wifi: 'wifi-ap',
  'matter-wifi': 'wifi-ap',
  ble: 'ble',
  knx: 'knx-psu',
  dali: 'dali-gw',
};

export function protocolOf(n: DiagramNode): Protocol {
  return (String(n.params.protocol ?? 'wired') as Protocol) || 'wired';
}

/**
 * Coverage (Heuristic tier): a radio device is covered when its effective distance
 * (straight line + wall penalty × walls crossed) to the infrastructure node, or to a mains
 * mesh router of the same protocol that is itself connected, is within the planning range.
 */
export function coverage(nodes: DiagramNode[], s: SmartSettings, crossings: (a: Pt, b: Pt) => number): CoverageResult {
  const covered = new Map<string, boolean>();
  const missing: CoverageResult['missing'] = [];
  const provides = (n: DiagramNode, cap: string) => (DEVICE_BY_ID.get(n.symbol)?.provides ?? []).includes(cap as Capability);
  const used = new Set(nodes.map(protocolOf).filter((p) => p !== 'wired'));
  for (const proto of used) {
    const cap = NEED[proto];
    const infra = cap ? nodes.filter((n) => provides(n, cap)) : [];
    if (cap && !infra.length) missing.push({ protocol: proto, need: cap });
    if (proto.startsWith('matter') && !nodes.some((n) => provides(n, 'matter-ctrl'))) missing.push({ protocol: proto, need: 'matter-ctrl' });
    const radio = PROTOCOLS[proto].radio;
    const devs = nodes.filter((n) => protocolOf(n) === proto);
    if (radio === 'bus' || radio === 'none') {
      for (const d of devs) covered.set(d.id, infra.length > 0);
      continue;
    }
    const R = s.rangeM[radio as keyof SmartSettings['rangeM']];
    const eff = (a: DiagramNode, b: DiagramNode) => Math.hypot(a.x - b.x, a.y - b.y) / 100 + s.wallPenaltyM * crossings([a.x, a.y], [b.x, b.y]);
    const reached: DiagramNode[] = [...infra];
    if (PROTOCOLS[proto].mesh) {
      const routers = devs.filter((d) => DEVICE_BY_ID.get(d.symbol)?.meshRouter && DEVICE_BY_ID.get(d.symbol)?.supply !== 'battery');
      let grew = true;
      const inSet = new Set(reached.map((r) => r.id));
      while (grew) {
        grew = false;
        for (const r of routers) {
          if (inSet.has(r.id)) continue;
          if (reached.some((x) => eff(x, r) <= R)) {
            reached.push(r);
            inSet.add(r.id);
            grew = true;
          }
        }
      }
    }
    for (const d of devs) covered.set(d.id, reached.some((x) => x.id === d.id || eff(x, d) <= R));
  }
  return { covered, missing };
}
