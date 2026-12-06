/**
 * Deterministic per-room placement of electrical and smart-home points.
 *
 * Counts: the EİTY minimums (regulation.ts) are a floor; above that the counts are PROJECT
 * DEFAULTS (comfort level) and every one is listed in `PLACEMENT_RULES` so the user can see and
 * change them. Positions are schematic (on the room perimeter / centre / at the door); the user
 * drags them in the studio.
 */

import type { DiagramNode, ParamValue, PlanUnderlay, UnderlayRoom } from '../schema';
import { DEVICE_BY_ID, PROTOCOLS, integration, type Ecosystem, type Protocol } from './catalogue';
import { EITY_MIN_SOCKETS } from './regulation';
import { bbox, centroid, isBedroom, roomAt, wallCrossings, type Pt } from './plan';
import { NEED, coverage, protocolOf, type SmartSettings } from './calc';

export interface PopulateOptions {
  smartLevel: 'none' | 'basic' | 'full';
  protocol: Protocol;
  neutralAtSwitch: boolean;
  heating: 'radiator' | 'floor' | 'ac' | 'none';
  airCon: boolean;
  shutters: boolean;
  ev: boolean;
  gas: boolean;
  /** when given, a protocol bridge is added if a used protocol reaches this ecosystem only through one */
  ecosystem?: Ecosystem;
  /** when given, infrastructure is extended until every radio device is covered (see `extendCoverage`) */
  radio?: Pick<SmartSettings, 'rangeM' | 'wallPenaltyM'>;
}

/** Project-default point counts per room kind (above the EİTY minimum). */
export const PLACEMENT_RULES: Record<string, { sockets: number; lights: number; data: number; tv: number; note: string }> = {
  living: { sockets: 5, lights: 1, data: 1, tv: 1, note: '2 lights above 20 m²; TV wall with double socket' },
  kitchen: { sockets: 4, lights: 1, data: 0, tv: 0, note: 'worktop sockets + fridge; dishwasher and oven on dedicated circuits' },
  master: { sockets: 3, lights: 1, data: 1, tv: 0, note: 'two bedside + one desk / TV' },
  bedroom: { sockets: 3, lights: 1, data: 1, tv: 0, note: 'two bedside + one desk' },
  bath: { sockets: 1, lights: 1, data: 0, tv: 0, note: 'splash-proof socket outside the 0.60 m zone; mirror light; switch outside the room' },
  wc: { sockets: 0, lights: 1, data: 0, tv: 0, note: 'switch outside the room' },
  entry: { sockets: 1, lights: 1, data: 0, tv: 0, note: 'distribution board at the entrance' },
  corridor: { sockets: 1, lights: 1, data: 0, tv: 0, note: 'one light per 4 m of corridor, two-way switching' },
  storage: { sockets: 0, lights: 1, data: 0, tv: 0, note: '' },
  balcony: { sockets: 1, lights: 1, data: 0, tv: 0, note: 'splash-proof socket and wall luminaire' },
};

const FALLBACK: Protocol[] = ['matter-thread', 'zigbee', 'zwave', 'matter-wifi', 'wifi', 'ble'];
export function pickProtocol(typeId: string, preferred: Protocol): Protocol {
  const t = DEVICE_BY_ID.get(typeId);
  if (!t) return 'wired';
  if (t.protocols.includes(preferred)) return preferred;
  return FALLBACK.find((p) => t.protocols.includes(p)) ?? t.protocols[0];
}

export function minSocketsByRegulation(room: UnderlayRoom): number {
  if (room.kind === 'living') return room.areaM2 > EITY_MIN_SOCKETS.livingAreaThresholdM2 ? EITY_MIN_SOCKETS.livingOver20m2 : EITY_MIN_SOCKETS.room;
  if (room.kind === 'kitchen') return EITY_MIN_SOCKETS.kitchen;
  if (room.kind === 'bath') return EITY_MIN_SOCKETS.bathroom;
  if (isBedroom(room.kind)) return EITY_MIN_SOCKETS.room;
  return 0;
}

/** point on the room perimeter at fraction t (0…1), pulled `inset` cm inside (from the wall centre line) */
function perimeter(room: UnderlayRoom, t: number, inset = 26): Pt {
  return clampIn(room, perimeterRaw(room, t, inset), inset);
}
function perimeterRaw(room: UnderlayRoom, t: number, inset: number): Pt {
  const b = bbox(room.poly);
  const w = b.x1 - b.x0;
  const h = b.y1 - b.y0;
  let d = ((t % 1) + 1) % 1 * 2 * (w + h);
  if (d < w) return [b.x0 + d, b.y0 + inset];
  d -= w;
  if (d < h) return [b.x1 - inset, b.y0 + d];
  d -= h;
  if (d < w) return [b.x1 - d, b.y1 - inset];
  d -= w;
  return [b.x0 + inset, b.y1 - d];
}

const clampIn = (room: UnderlayRoom, [x, y]: Pt, m = 16): Pt => {
  const b = bbox(room.poly);
  return [Math.min(b.x1 - m, Math.max(b.x0 + m, x)), Math.min(b.y1 - m, Math.max(b.y0 + m, y))];
};

/** door of a room: [point just inside `inside`, the other room id] */
function doorOf(u: PlanUnderlay, room: UnderlayRoom, inside: UnderlayRoom = room): { p: Pt; other: string } | null {
  const o = u.openings.find((x) => (x.kind === 'door' || x.kind === 'entrance' || x.kind === 'opening') && x.rooms.includes(room.id));
  if (!o) return null;
  const other = o.rooms[0] === room.id ? o.rooms[1] : o.rooms[0];
  const c = centroid(inside.poly);
  // beside the leaf (latch side) and 16 cm into the room
  const along = o.width / 2 + 18;
  const p: Pt = o.axis === 'v' ? [o.x + Math.sign(c[0] - o.x || 1) * 28, o.y - along] : [o.x - along, o.y + Math.sign(c[1] - o.y || 1) * 28];
  return { p: clampIn(inside, p, 26), other };
}

export function populate(u: PlanUnderlay, o: PopulateOptions): DiagramNode[] {
  const out: DiagramNode[] = [];
  const add = (type: string, room: UnderlayRoom, p: Pt, extra: Record<string, ParamValue> = {}) => {
    const t = DEVICE_BY_ID.get(type)!;
    const i = out.filter((n) => n.params.room === room.id && n.symbol === type).length + 1;
    const params: Record<string, ParamValue> = { auto: 1, room: room.id, ...extra };
    params.protocol = (extra.protocol as string | undefined) ?? (t.protocols.includes('wired') ? 'wired' : pickProtocol(type, o.protocol));
    out.push({ id: `a-${room.id}-${type}-${i}`, symbol: type, label: '', x: Math.round(p[0]), y: Math.round(p[1]), params });
  };
  const smart = o.smartLevel !== 'none';
  const full = o.smartLevel === 'full';
  const byKind = (k: string) => u.rooms.filter((r) => r.kind === k);
  const living = byKind('living')[0] ?? u.rooms[0];
  const entry = byKind('entry')[0] ?? byKind('corridor')[0] ?? u.rooms[0];
  const corridor = byKind('corridor')[0];
  const switchType = (room: UnderlayRoom) =>
    !smart ? (room.kind === 'corridor' || room.kind === 'entry' ? 'switch_2way' : 'switch') : full && (room.kind === 'living' || isBedroom(room.kind)) && o.neutralAtSwitch ? 'smart_dimmer' : o.neutralAtSwitch ? 'smart_switch' : 'smart_switch_nn';

  for (const room of u.rooms) {
    const rule = PLACEMENT_RULES[room.kind];
    if (!rule) continue;
    const c = centroid(room.poly);
    const b = bbox(room.poly);
    // ── lighting
    let lights = rule.lights;
    if (room.kind === 'living' && room.areaM2 > 20) lights = 2;
    if (room.kind === 'corridor') lights = Math.max(1, Math.round(Math.max(b.x1 - b.x0, b.y1 - b.y0) / 400));
    const long = b.x1 - b.x0 >= b.y1 - b.y0;
    for (let i = 0; i < lights; i++) {
      const f = (i + 0.5) / lights;
      const p: Pt = long ? [b.x0 + (b.x1 - b.x0) * f, c[1]] : [c[0], b.y0 + (b.y1 - b.y0) * f];
      add(room.kind === 'balcony' ? 'light_wall' : 'light', room, room.kind === 'balcony' ? perimeter(room, 0.1) : p, o.protocol === 'dali' ? { protocol: 'dali' } : {});
    }
    if (room.kind === 'bath') add('light_wall', room, perimeter(room, 0.62));
    // ── switching (bathroom / WC switch outside the room — EİTY)
    if (room.kind !== 'balcony') {
      const wet = room.kind === 'bath' || room.kind === 'wc';
      const outside = wet ? u.rooms.find((r) => r.id === doorOf(u, room)?.other) : undefined;
      const d = doorOf(u, room, outside ?? room);
      add(switchType(room), outside ?? room, d?.p ?? perimeter(room, 0.02), { serves: room.id });
    } else {
      const d = doorOf(u, living);
      if (d) add(smart ? (o.neutralAtSwitch ? 'smart_switch' : 'smart_switch_nn') : 'switch', living, [d.p[0], d.p[1] + 30], { serves: room.id });
    }
    // ── sockets
    const nSock = Math.max(rule.sockets, minSocketsByRegulation(room));
    for (let i = 0; i < nSock; i++) {
      const type = room.kind === 'bath' || room.kind === 'balcony' ? 'socket_wet' : room.kind === 'living' && i === 0 ? 'socket_double' : 'socket';
      add(type, room, perimeter(room, 0.15 + (0.8 * (i + 0.5)) / nSock, 24));
    }
    // ── data / TV
    for (let i = 0; i < rule.data; i++) add('data', room, perimeter(room, 0.45 + i * 0.1, 24));
    for (let i = 0; i < rule.tv; i++) add('tv', room, perimeter(room, 0.5, 24));
    // ── dedicated circuits (EİTY: washing machine, dishwasher, oven)
    if (room.kind === 'kitchen') {
      add('outlet_dishwasher', room, perimeter(room, 0.33, 24));
      add('outlet_oven', room, perimeter(room, 0.4, 24));
    }
    if (room.kind === 'bath') add('outlet_washer', room, perimeter(room, 0.85, 24));
    if (o.airCon && (room.kind === 'living' || isBedroom(room.kind))) add('outlet_ac', room, perimeter(room, 0.05, 24));
    // ── smart layer per room
    if (smart) {
      if (room.kind === 'bath' || room.kind === 'kitchen') add('sensor_leak', room, clampIn(room, [c[0] + 25, b.y1 - 20]));
      if (room.kind === 'living' || room.kind === 'corridor' || (full && isBedroom(room.kind))) add('sensor_smoke', room, [c[0] + 35, c[1] - 30]);
      if (o.gas && room.kind === 'kitchen') add('sensor_co', room, [c[0] - 35, c[1] - 30]);
      if (o.heating === 'radiator' && full && (room.kind === 'living' || isBedroom(room.kind) || room.kind === 'kitchen' || room.kind === 'bath')) add('trv', room, perimeter(room, 0.7, 24));
      if (full && isBedroom(room.kind)) add('sensor_climate', room, perimeter(room, 0.3, 24));
      if (o.shutters && (full || room.kind === 'living'))
        for (const w of u.openings.filter((x) => (x.kind === 'window' || x.kind === 'balconyDoor') && x.rooms.includes(room.id)))
          add('shutter', room, clampIn(room, [w.x + (w.axis === 'v' ? 24 : w.width / 2 + 14), w.y + (w.axis === 'h' ? 24 : w.width / 2 + 14)]));
      if (full && o.airCon && room.kind === 'living') add('ir_blaster', room, perimeter(room, 0.08, 34));
    }
  }

  // ── whole-flat items
  const ent = u.openings.find((x) => x.kind === 'entrance');
  const entP: Pt = ent ? clampIn(entry, [ent.x - (ent.axis === 'v' ? 30 : 0), ent.y + (ent.axis === 'h' ? 30 : -ent.width / 2 - 30)]) : centroid(entry.poly);
  add('panel', entry, clampIn(entry, [entP[0] - 40, entP[1]], 22));
  add('wifi_ap', corridor ?? living, centroid((corridor ?? living).poly));
  if (smart) {
    const hc = centroid(living.poly);
    if (o.protocol === 'knx') add('knx_psu', entry, clampIn(entry, [entP[0] - 40, entP[1] + 34], 22));
    else add('hub', living, [hc[0] - 60, hc[1] + 50]);
    if (o.protocol === 'zwave') add('zwave_hub', living, [hc[0] - 90, hc[1] + 50]);
    if (o.protocol === 'dali') add('dali_gw', entry, clampIn(entry, [entP[0] - 40, entP[1] + 34], 22));
    if (o.heating === 'radiator' || o.heating === 'floor') add('thermostat', living, perimeter(living, 0.92, 24));
    add('sensor_contact', entry, clampIn(entry, [entP[0], entP[1] - 24]));
    add('sensor_motion', corridor ?? entry, centroid((corridor ?? entry).poly).map((v, i) => v + (i ? 40 : 0)) as Pt);
    if (full) {
      add('lock', entry, clampIn(entry, [entP[0], entP[1] + 22]));
      add('doorbell', entry, clampIn(entry, [entP[0] + 6, entP[1] + 44]));
      add('camera', entry, clampIn(entry, [entP[0] - 20, entP[1] - 50]));
      add('energy_meter', entry, clampIn(entry, [entP[0] - 82, entP[1]], 22));
    }
  }
  if (o.ev) add('ev_charger', entry, clampIn(entry, [entP[0] - 10, entP[1] + 70]), { protocol: smart ? pickProtocol('ev_charger', o.protocol) : 'wired' });
  if (smart && o.ecosystem) {
    const eco = o.ecosystem;
    const needsBridge = [...new Set(out.map(protocolOf))].some((p) => p !== 'wired' && integration(p, eco) === 'bridge');
    if (needsBridge) {
      const hc = centroid(living.poly);
      add('bridge', living, clampIn(living, [hc[0] - 60, hc[1] + 84], 30));
    }
  }
  if (smart && o.radio) extendCoverage(u, out, o.radio, add);
  return labelNodes(out);
}

/**
 * Coverage-driven infrastructure (Heuristic tier, same model as `coverage()` in calc.ts):
 * for an uncovered radio device, Wi-Fi gets a mesh satellite AP in that room and a mesh
 * protocol (Thread / Zigbee / Z-Wave) gets a mains-powered repeater plug on the line from the
 * nearest node that already has coverage, as far towards the device as that node still reaches
 * (80 % of the planning range). At most `MAX_REPEATERS` are added; whatever is still uncovered
 * is reported by the solver as a failing check.
 */
const MAX_REPEATERS = 6;
function extendCoverage(
  u: PlanUnderlay,
  out: DiagramNode[],
  radio: NonNullable<PopulateOptions['radio']>,
  add: (type: string, room: UnderlayRoom, p: Pt, extra?: Record<string, ParamValue>) => void,
): void {
  const settings: SmartSettings = { ecosystem: 'matter', neutralAtSwitch: true, ...radio };
  const crossings = (a: Pt, b: Pt) => wallCrossings(u, a, b);
  const eff = (a: Pt, b: Pt) => Math.hypot(a[0] - b[0], a[1] - b[1]) / 100 + radio.wallPenaltyM * crossings(a, b);
  const provides = (n: DiagramNode, cap?: string) => !!cap && (DEVICE_BY_ID.get(n.symbol)?.provides ?? []).includes(cap as never);
  const gaveUp = new Set<string>();
  let repeaters = 0;
  for (let step = 0; step < 24; step++) {
    const cov = coverage(out, settings, crossings);
    const miss = out.find((n) => cov.covered.get(n.id) === false && !gaveUp.has(n.id));
    if (!miss) return;
    gaveUp.add(miss.id);
    const proto = protocolOf(miss);
    const room = u.rooms.find((x) => x.id === miss.params.room) ?? roomAt(u, [miss.x, miss.y]);
    if (!room) continue;
    if (PROTOCOLS[proto].radio === 'wifi') {
      if (!out.some((n) => n.symbol === 'wifi_ap' && n.params.room === room.id)) add('wifi_ap', room, clampIn(room, centroid(room.poly), 30), { role: 'mesh-satellite' });
      continue;
    }
    if (!PROTOCOLS[proto].mesh || repeaters >= MAX_REPEATERS) continue;
    const R = radio.rangeM[PROTOCOLS[proto].radio as keyof SmartSettings['rangeM']];
    const isRouter = (n: DiagramNode) => DEVICE_BY_ID.get(n.symbol)?.meshRouter && DEVICE_BY_ID.get(n.symbol)?.supply !== 'battery';
    const sources = out.filter((n) => provides(n, NEED[proto]) || (protocolOf(n) === proto && cov.covered.get(n.id) === true && isRouter(n)));
    if (!sources.length) continue;
    const target: Pt = [miss.x, miss.y];
    const d = (n: DiagramNode) => eff([n.x, n.y], target);
    const src = sources.reduce((a, b) => (d(b) < d(a) ? b : a));
    // furthest sample on src → device that src still reaches with margin
    let best: Pt | null = null;
    for (let i = 1; i <= 10; i++) {
      const t = i / 10;
      const q: Pt = [src.x + (miss.x - src.x) * t, src.y + (miss.y - src.y) * t];
      if (eff([src.x, src.y], q) <= 0.8 * R && roomAt(u, q)) best = q;
    }
    if (!best) continue;
    const at = roomAt(u, best)!;
    add('smart_plug', at, clampIn(at, best, 30), { protocol: proto, role: 'repeater' });
    repeaters++;
    gaveUp.delete(miss.id); // re-test the device with the new repeater
  }
}

/** tag + running number per tag (L1, L2, P1 …) */
export function labelNodes(nodes: DiagramNode[]): DiagramNode[] {
  const k = new Map<string, number>();
  return nodes.map((n) => {
    if (n.label) return n;
    const tag = DEVICE_BY_ID.get(n.symbol)?.tag ?? 'X';
    const i = (k.get(tag) ?? 0) + 1;
    k.set(tag, i);
    return { ...n, label: `${tag}${i}` };
  });
}
