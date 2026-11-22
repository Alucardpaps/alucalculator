/**
 * VR hub stations and palette geometry (pure: no React, no three).
 *
 * Stations are DERIVED from the app's registries, never typed by hand:
 *  - every module in MODULE_REGISTRY (config/modules: core workstation modules + SEO calculators),
 *  - every calculator in CALCULATOR_REGISTRY_V2 (schema-driven, lazy loaders),
 * grouped by category into one station per group. A module is VR-capable when a V2 schema exists for
 * it (a generic 3D form renders it); everything else is listed honestly as "open on desktop".
 * Two capability stations are always present: the 3D studio and the 2D drafting table.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — layout / grouping logic, tested in src/tests/xrStations.test.ts.
 */

export type StationKind = 'studio' | 'drafting' | 'calculators';

export interface StationEntry {
  key: string;
  title: string;
  /** True when a V2 schema exists: rendered by the generic 3D calculator form. */
  vr: boolean;
}

export interface Station {
  id: string;
  kind: StationKind;
  /** English label (t12 key). */
  label: string;
  /** Group key for calculator stations. */
  group?: string;
  entries: StationEntry[];
}

/**
 * Category names used by the two registries → one station group. This is a classification table
 * (which shelf a category goes on), not a count; unknown categories fall into "other".
 */
export const GROUP_OF_CATEGORY: Record<string, string> = {
  mechanical: 'mechanical',
  aerospace: 'mechanical',
  fasteners: 'mechanical',
  manufacturing: 'manufacturing',
  fabrication: 'manufacturing',
  civil: 'civil',
  structures: 'civil',
  electrical: 'electrical',
  thermal: 'thermal-fluid',
  fluid: 'thermal-fluid',
  fluids: 'thermal-fluid',
  science: 'science',
  materials: 'science',
  math: 'science',
  finance: 'finance',
  software: 'other',
  other: 'other',
};

/** English station labels per group (t12 keys). */
export const GROUP_LABEL: Record<string, string> = {
  mechanical: 'Mechanical design',
  manufacturing: 'Manufacturing',
  civil: 'Civil & structures',
  electrical: 'Electrical',
  'thermal-fluid': 'Thermal & fluids',
  science: 'Science & materials',
  finance: 'Finance',
  other: 'Other tools',
};

const GROUP_ORDER = ['mechanical', 'manufacturing', 'civil', 'thermal-fluid', 'electrical', 'science', 'finance', 'other'];

export interface RegistryModule {
  title: string;
  category: string;
}
export interface RegistryCalculator {
  metadata: { title: string; category: string };
}

export function buildStations(
  modules: Record<string, RegistryModule>,
  calculators: Record<string, RegistryCalculator>,
): Station[] {
  const groups = new Map<string, Map<string, StationEntry>>();
  const put = (key: string, title: string, category: string, vr: boolean) => {
    const g = GROUP_OF_CATEGORY[category] ?? 'other';
    if (!groups.has(g)) groups.set(g, new Map());
    const m = groups.get(g)!;
    const prev = m.get(key);
    m.set(key, { key, title: prev?.title || title, vr: vr || !!prev?.vr });
  };
  // Object.keys skips the registry's non-enumerable legacy aliases
  for (const key of Object.keys(modules)) {
    const mod = modules[key];
    if (!mod) continue;
    put(key, mod.title, mod.category, key in calculators);
  }
  for (const key of Object.keys(calculators)) {
    const c = calculators[key];
    // a calculator also present as a module keeps the module's group; only add missing ones
    const already = [...groups.values()].some((m) => m.has(key));
    if (!already) put(key, c.metadata.title, c.metadata.category, true);
  }
  const studio: Station = { id: 'studio', kind: 'studio', label: '3D Studio', entries: [] };
  const drafting: Station = { id: 'drafting', kind: 'drafting', label: '2D drafting table', entries: [] };
  const rank = (g: string) => {
    const i = GROUP_ORDER.indexOf(g);
    return i < 0 ? GROUP_ORDER.length : i;
  };
  const calc = [...groups.keys()]
    .sort((a, b) => rank(a) - rank(b) || a.localeCompare(b))
    .map<Station>((g) => ({
      id: `group:${g}`,
      kind: 'calculators',
      label: GROUP_LABEL[g] ?? g,
      group: g,
      entries: [...groups.get(g)!.values()].sort((a, b) => Number(b.vr) - Number(a.vr) || a.title.localeCompare(b.title)),
    }));
  return [studio, drafting, ...calc];
}

/**
 * What the VR room shows: only tools that run in VR. Desktop-only entries are dropped, and a
 * calculator desk left with no tool is hidden (e.g. Finance, Other). Studio and drafting stay.
 */
export function vrStations(stations: Station[]): Station[] {
  return stations
    .map((s) => (s.kind === 'calculators' ? { ...s, entries: s.entries.filter((e) => e.vr) } : s))
    .filter((s) => s.kind !== 'calculators' || s.entries.length > 0);
}

/** Station count summary (for UI text): computed, never typed. */
export function stationTotals(stations: Station[]): { stations: number; tools: number; vrTools: number } {
  let tools = 0;
  let vrTools = 0;
  for (const s of stations) {
    tools += s.entries.length;
    vrTools += s.entries.filter((e) => e.vr).length;
  }
  return { stations: stations.length, tools, vrTools };
}

export interface ArcSlot {
  /** World position of the desk centre on the floor (m). */
  x: number;
  z: number;
  /** Yaw so the desk faces the arc centre (radians). */
  rotY: number;
}

/**
 * n desks on an arc of `radius` around (0, 0) in front of the user (−Z), spanning `spanDeg`.
 * The span grows with n so neighbouring desks keep at least `minGapM` between centres.
 */
export function arcLayout(n: number, radius = 3.2, spanDeg = 150, minGapM = 1.0): ArcSlot[] {
  if (n <= 0) return [];
  if (n === 1) return [{ x: 0, z: -radius, rotY: 0 }];
  const needDeg = ((minGapM * (n - 1)) / radius) * (180 / Math.PI);
  const span = Math.min(330, Math.max(spanDeg, needDeg)) * (Math.PI / 180);
  const out: ArcSlot[] = [];
  for (let i = 0; i < n; i++) {
    const a = -span / 2 + (span * i) / (n - 1); // 0 = straight ahead
    out.push({ x: Math.sin(a) * radius, z: -Math.cos(a) * radius, rotY: -a });
  }
  return out;
}

/**
 * Radial palette hit test: point (x, y) relative to the palette centre, in the palette plane
 * (any unit, y up). Returns -1 for the centre button, the sector index for the ring, or null
 * outside. Sector 0 starts at 12 o'clock and runs clockwise.
 */
export function paletteSector(x: number, y: number, count: number, innerR: number, outerR: number): number | null {
  const r = Math.hypot(x, y);
  if (r > outerR) return null;
  if (r < innerR) return -1;
  if (count <= 0) return null;
  const ang = (Math.atan2(x, y) + Math.PI * 2) % (Math.PI * 2); // clockwise from +y
  const step = (Math.PI * 2) / count;
  return Math.floor((ang + step / 2) / step) % count;
}

/** Thumbstick direction → sector (or null inside the dead zone). Stick y is −1 when pushed forward. */
export function stickSector(sx: number, sy: number, count: number, deadZone = 0.55): number | null {
  if (Math.hypot(sx, sy) < deadZone || count <= 0) return null;
  return paletteSector(sx, -sy, count, 0, Infinity);
}

/**
 * Pinch state with hysteresis (thumb-tip ↔ index-tip distance, m): closes below `closeAt`, opens
 * above `openAt`, so finger-tracking jitter does not flicker the state.
 */
export function nextPinch(pinching: boolean, distanceM: number, closeAt = 0.018, openAt = 0.035): boolean {
  return pinching ? distanceM < openAt : distanceM < closeAt;
}

/** Two-hand zoom factor from the start and current distance between the hands, clamped. */
// max 2.5×: a tabletop model zoomed further would push through the table and floor
export function twoHandZoom(startDist: number, nowDist: number, startZoom: number, min = 0.2, max = 2.5): number {
  if (!(startDist > 1e-4)) return startZoom;
  return Math.min(max, Math.max(min, startZoom * (nowDist / startDist)));
}

/** Where a summoned station appears: `dist` m ahead of the head on the floor plane, facing the user. */
export function summonPose(head: { x: number; y: number; z: number }, forward: { x: number; z: number }, dist = 0.9): ArcSlot & { y: number } {
  let fx = forward.x;
  let fz = forward.z;
  const l = Math.hypot(fx, fz);
  if (l < 1e-6) {
    fx = 0;
    fz = -1;
  } else {
    fx /= l;
    fz /= l;
  }
  return { x: head.x + fx * dist, z: head.z + fz * dist, y: Math.max(0.6, head.y - 0.55), rotY: Math.atan2(-fx, -fz) };
}

export const DESK_DEPTH_M = 0.55;
/** Calculator wing arc radius (m), centred on the hub start point: see roomLayout().calcArc. */
export const HUB_ARC_RADIUS_M = 8;
export const WALKWAY_M = 0.9;

/** Desk width per station kind (m): the drafting table is wider. */
export function deskWidth(st: Pick<Station, 'kind'>): number {
  return st.kind === 'drafting' ? 1.3 : 0.9;
}

/**
 * Hub arc spaced from the real desk widths: neighbouring desks keep a ≥ `walkway` gap measured at
 * their INNER (front) edge, where tangent desks on an arc come closest. The set is centred straight
 * ahead (−Z) of `centre`; every desk faces the centre. Heuristic layout rule, checked by
 * src/tests/xrLayout.test.ts.
 */
export function hubArcLayout(
  widths: number[],
  radius = HUB_ARC_RADIUS_M,
  walkway = WALKWAY_M,
  depth = DESK_DEPTH_M,
  centre: { x: number; z: number } = { x: 0, z: 0 },
): ArcSlot[] {
  const n = widths.length;
  if (n === 0) return [];
  const rIn = radius - depth / 2;
  const angles: number[] = [0];
  for (let i = 1; i < n; i++) angles.push(angles[i - 1] + ((widths[i - 1] + widths[i]) / 2 + walkway) / rIn);
  const mid = angles[n - 1] / 2;
  return angles.map((a0) => {
    const a = a0 - mid;
    return { x: centre.x + Math.sin(a) * radius, z: centre.z - Math.cos(a) * radius, rotY: -a };
  });
}

/**
 * Hub floor poses for the stations (the studio is the holo-table, not a desk): the drafting table
 * stands in the drafting zone, every calculator desk on the calculator wing's arc. Pure; the hub
 * renders exactly these poses and src/tests/xrLayout.test.ts checks them against the floor plan.
 */
export function hubStationPoses(
  stations: Pick<Station, 'id' | 'kind'>[],
  room: { calcArc: { x: number; z: number; radius: number }; draftDesk: ArcSlot },
  deskWidthOf: (st: Pick<Station, 'kind'>) => number = deskWidth,
): Map<string, ArcSlot> {
  const out = new Map<string, ArcSlot>();
  const calc = stations.filter((s) => s.kind === 'calculators');
  const slots = hubArcLayout(calc.map(deskWidthOf), room.calcArc.radius, WALKWAY_M, DESK_DEPTH_M, room.calcArc);
  calc.forEach((s, i) => out.set(s.id, slots[i]));
  for (const s of stations) if (s.kind === 'drafting') out.set(s.id, room.draftDesk);
  return out;
}
