/**
 * Pure helpers for the VR room devices (TV / laptop media screens, internet radio) and the room
 * layout. No React, no DOM.
 *
 * Honest web limits: WebXR renders WebGL only, so web pages / iframes (YouTube, YouTube Music,
 * streaming services) cannot be shown; a video can only be used as a texture when it is the user's
 * own file or a direct media URL served with CORS headers.
 */

export type MediaUrlKind = 'video' | 'hls' | 'blocked-streaming' | 'insecure' | 'invalid';

/** Sites whose content is a web page / protected stream, never a CORS media file. */
const STREAMING_HOSTS = [
  'youtube.com', 'youtu.be', 'youtube-nocookie.com', 'music.youtube.com', 'spotify.com', 'netflix.com',
  'twitch.tv', 'vimeo.com', 'dailymotion.com', 'tiktok.com', 'instagram.com', 'facebook.com', 'primevideo.com',
  'disneyplus.com', 'deezer.com', 'soundcloud.com', 'apple.com', 'x.com', 'twitter.com',
];

export function classifyMediaUrl(raw: string, pageIsHttps = true): { kind: MediaUrlKind; host?: string } {
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return { kind: 'invalid' };
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:' && u.protocol !== 'blob:') return { kind: 'invalid' };
  const host = u.hostname.toLowerCase();
  if (STREAMING_HOSTS.some((h) => host === h || host.endsWith(`.${h}`))) return { kind: 'blocked-streaming', host };
  if (pageIsHttps && u.protocol === 'http:') return { kind: 'insecure', host };
  if (/\.m3u8($|\?)/i.test(u.pathname + u.search)) return { kind: 'hls', host };
  return { kind: 'video', host };
}

export function clampTime(t: number, duration: number): number {
  if (!Number.isFinite(t)) return 0;
  const d = Number.isFinite(duration) && duration > 0 ? duration : Infinity;
  return Math.min(Math.max(0, t), d);
}

/** 75 → "1:15", 3725 → "1:02:05". */
export function formatTime(sec: number): string {
  if (!Number.isFinite(sec) || sec < 0) return '--:--';
  const s = Math.floor(sec % 60);
  const m = Math.floor((sec / 60) % 60);
  const h = Math.floor(sec / 3600);
  const ss = String(s).padStart(2, '0');
  return h > 0 ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
}

export function stepVolume(v: number, delta: number): number {
  return Math.round(Math.min(1, Math.max(0, v + delta)) * 100) / 100;
}

// ─── Internet radio (Radio Browser, radio-browser.info: public, no key) ──────────────────────

/** Public API mirrors (tried in order). Only search parameters are sent — no user data. */
export const RADIO_MIRRORS = ['https://de1.api.radio-browser.info', 'https://nl1.api.radio-browser.info', 'https://at1.api.radio-browser.info'];

export const RADIO_GENRES = ['jazz', 'classical', 'rock', 'pop', 'electronic', 'lofi', 'news', 'ambient'];
export const RADIO_COUNTRIES = ['TR', 'DE', 'GB', 'US', 'FR', 'IT', 'ES', 'NL'];

export interface RadioQuery {
  tag?: string;
  countrycode?: string;
  name?: string;
  limit?: number;
}

export function buildRadioSearchUrl(base: string, q: RadioQuery): string {
  const p = new URLSearchParams();
  if (q.tag) p.set('tag', q.tag);
  if (q.countrycode) p.set('countrycode', q.countrycode);
  if (q.name) p.set('name', q.name);
  p.set('limit', String(Math.min(100, Math.max(1, q.limit ?? 40))));
  p.set('hidebroken', 'true');
  p.set('order', 'clickcount');
  p.set('reverse', 'true');
  return `${base}/json/stations/search?${p.toString()}`;
}

export interface RadioStation {
  id: string;
  name: string;
  url: string;
  country: string;
  tags: string;
  codec: string;
  bitrate: number;
}

/**
 * Keeps playable stations only: https stream (an https page cannot play http audio), last check OK,
 * deduplicated by stream URL. Station logos are not loaded (they come from arbitrary hosts).
 */
export function parseRadioStations(json: unknown): RadioStation[] {
  if (!Array.isArray(json)) return [];
  const seen = new Set<string>();
  const out: RadioStation[] = [];
  for (const raw of json) {
    if (!raw || typeof raw !== 'object') continue;
    const r = raw as Record<string, unknown>;
    const url = String(r.url_resolved || r.url || '');
    if (!url.startsWith('https://')) continue;
    if (r.lastcheckok !== undefined && Number(r.lastcheckok) !== 1) continue;
    if (seen.has(url)) continue;
    seen.add(url);
    out.push({
      id: String(r.stationuuid || url),
      name: String(r.name || '').trim().slice(0, 80) || url,
      url,
      country: String(r.countrycode || r.country || ''),
      tags: String(r.tags || '').split(',').slice(0, 3).join(', '),
      codec: String(r.codec || ''),
      bitrate: Number(r.bitrate) || 0,
    });
  }
  return out;
}

export function toggleFavourite(list: RadioStation[], st: RadioStation): RadioStation[] {
  return list.some((f) => f.id === st.id) ? list.filter((f) => f.id !== st.id) : [...list, st].slice(-50);
}

/** Favourites from localStorage text (validated; anything malformed is dropped). */
export function parseFavourites(text: string | null): RadioStation[] {
  if (!text) return [];
  try {
    const arr = JSON.parse(text);
    return parseRadioStations(Array.isArray(arr) ? arr.map((s: RadioStation) => ({ ...s, url_resolved: s.url, stationuuid: s.id, countrycode: s.country })) : []);
  } catch {
    return [];
  }
}


// ─── Room layout (metres, user starts at the origin facing −Z) ───────────────────────────────
//
// Methodology (AGENTS.md §6.1): Heuristic Tier — an art-directed floor plan, no engineering formulas.
// The plan is DATA: a rectilinear outline polygon plus a list of zones whose rectangles tile it
// exactly. Everything else (walls with window openings, ceiling, floor markings, garden cut-out,
// walk limits) is derived from that data by the pure helpers below and locked by
// src/tests/xrLayout.test.ts, xrMedia.test.ts and xrGarden.test.ts.

/** A floor point [x, z] (m). */
export type V2 = [number, number];

/** Axis-aligned floor rectangle. */
export interface FloorRect {
  x0: number;
  x1: number;
  z0: number;
  z1: number;
}

export type ZoneId = 'hub' | 'calc' | 'drafting' | 'lounge' | 'fab' | 'bay';

export interface RoomZone {
  id: ZoneId;
  /** English zone name (t12 key). */
  label: string;
  /** One line on what the zone is for (t12 key). */
  desc: string;
  /** XrIcon id of the overhead sign. */
  icon: 'studio' | 'calc' | 'draft' | 'vr' | 'tools' | 'mr';
  /** Floor marking colour (three.js colour, 3D-material exception to the UI token rule). */
  color: string;
  rect: FloorRect;
  /** Overhead zone sign (XrSigns), facing direction = (sin rotY, cos rotY). */
  sign: { x: number; y: number; z: number; rotY: number };
}

/** A floor pose: facing direction (the user side) = (sin rotY, cos rotY). */
export interface FloorPose {
  x: number;
  z: number;
  rotY: number;
}

export interface RoomBench extends FloorPose {
  width: number;
  zone: ZoneId;
  /** 'fab' benches get a pegboard and a vice; 'side' benches carry the radio / laptop. */
  kind: 'side' | 'fab';
}

export interface RoomSeat extends FloorPose {
  width: number;
  zone: ZoneId;
}

export interface RoomLayout {
  /** Inner wall outline, counter-clockwise in (x, z) (positive shoelace area), rectilinear. */
  outline: V2[];
  /** Functional zones; their rectangles tile the outline exactly (no overlaps, no gaps). */
  zones: RoomZone[];
  /** Bounding box of the outline (derived). */
  bounds: FloorRect;
  height: number;
  /** Hub start point (head position), and the tabletop stand point in front of the holo-table. */
  start: { x: number; z: number };
  /** Central holo-table (the 3D studio station). */
  holo: { x: number; z: number; radius: number; height: number };
  /** Floor pad in front of the holo-table: stepping on it enters the 3D studio. */
  pad: { x: number; z: number };
  /** Calculator desks stand on this arc (centre + radius), facing its centre. */
  calcArc: { x: number; z: number; radius: number };
  /** The 2D drafting table (drafting station desk). */
  draftDesk: FloorPose;
  /** Sketch Pad board: on the wall, facing into the room. */
  sketchWall: FloorPose;
  /** Live data screens (XrLabWall): centre of the three screens. */
  liveWall: FloorPose & { y: number };
  tv: { x: number; y: number; z: number; rotY: number; width: number };
  laptop: { x: number; y: number; z: number; rotY: number; /** screen lean about its hinge (local X), rad */ tilt: number };
  radio: { x: number; y: number; z: number; rotY: number };
  benches: RoomBench[];
  /** Low seats: the lounge sofa, the window-bay seat. */
  seats: RoomSeat[];
  /** Window openings, each in one wall (outline edge). */
  windows: WindowOpening[];
}

/**
 * One rectangular opening in wall `wall` (index of the outline edge from outline[wall] to
 * outline[wall + 1]): `c` = centre, measured along the wall from its start corner.
 */
export interface WindowOpening {
  wall: number;
  c: number;
  w: number;
  y0: number;
  y1: number;
}

/** Rectangle in wall coordinates: u along the wall, v = height. */
export interface WallRect {
  u0: number;
  u1: number;
  v0: number;
  v1: number;
}

/** One wall = one outline edge, with its frame (unit direction, inward normal) and openings. */
export interface WallSegment {
  index: number;
  a: V2;
  b: V2;
  length: number;
  dir: V2;
  /** Unit normal pointing into the room. */
  inward: V2;
  /** True when the wall's start / end corner is convex (the wall then runs on by the wall thickness). */
  convexStart: boolean;
  convexEnd: boolean;
  openings: WindowOpening[];
}

/** Wall thickness (m), shared by the shell, the window frames and the garden cut-out. */
export const WALL_T = 0.12;

/** Head clearance to the walls (m) kept by the walk limit and the teleport rule. */
export const WALL_CLEARANCE_M = 0.25;

/**
 * A wall of `[u0, u1] × [0, height]` minus its openings, as non-overlapping rectangles (piers between
 * the openings, plus the strips below the sills and above the heads). Pure, tested.
 */
export function wallRects(u0: number, u1: number, height: number, openings: { c: number; w: number; y0: number; y1: number }[]): WallRect[] {
  const ops = [...openings].sort((a, b) => a.c - b.c);
  const out: WallRect[] = [];
  let cur = u0;
  for (const o of ops) {
    const a = o.c - o.w / 2;
    const b = o.c + o.w / 2;
    if (a > cur) out.push({ u0: cur, u1: a, v0: 0, v1: height });
    if (o.y0 > 0) out.push({ u0: a, u1: b, v0: 0, v1: o.y0 });
    if (o.y1 < height) out.push({ u0: a, u1: b, v0: o.y1, v1: height });
    cur = b;
  }
  if (cur < u1) out.push({ u0: cur, u1, v0: 0, v1: height });
  return out;
}

/** Windows of one wall (outline edge index), as passed to wallRects. */
export function wallOpenings(L: Pick<RoomLayout, 'windows'>, wall: number): WindowOpening[] {
  return L.windows.filter((w) => w.wall === wall);
}

/** Shoelace area of a polygon in (x, z); positive = counter-clockwise in this convention. */
export function polygonArea(pts: V2[]): number {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x0, z0] = pts[i];
    const [x1, z1] = pts[(i + 1) % pts.length];
    a += x0 * z1 - x1 * z0;
  }
  return a / 2;
}

export function rectArea(r: FloorRect): number {
  return (r.x1 - r.x0) * (r.z1 - r.z0);
}

/** Walls of the outline with their frames and openings. */
export function roomWalls(L: Pick<RoomLayout, 'outline' | 'windows'>): WallSegment[] {
  const P = L.outline;
  const n = P.length;
  const ccw = polygonArea(P) > 0;
  const dirOf = (i: number): V2 => {
    const a = P[i];
    const b = P[(i + 1) % n];
    const len = Math.hypot(b[0] - a[0], b[1] - a[1]) || 1;
    return [(b[0] - a[0]) / len, (b[1] - a[1]) / len];
  };
  // a corner is convex when the turn there has the polygon's orientation
  const convexAt = (i: number) => {
    const d0 = dirOf((i - 1 + n) % n);
    const d1 = dirOf(i);
    const cross = d0[0] * d1[1] - d0[1] * d1[0];
    return ccw ? cross > 0 : cross < 0;
  };
  return P.map((a, i) => {
    const b = P[(i + 1) % n];
    const dir = dirOf(i);
    return {
      index: i,
      a,
      b,
      length: Math.hypot(b[0] - a[0], b[1] - a[1]),
      dir,
      inward: ccw ? [-dir[1], dir[0]] : [dir[1], -dir[0]],
      convexStart: convexAt(i),
      convexEnd: convexAt((i + 1) % n),
      openings: wallOpenings(L, i),
    };
  });
}

/** Wall-local (u along the wall, v height, d into the room from the inner face) → world [x, y, z]. */
export function wallToWorld(w: WallSegment, u: number, v: number, d: number): [number, number, number] {
  return [w.a[0] + w.dir[0] * u + w.inward[0] * d, v, w.a[1] + w.dir[1] * u + w.inward[1] * d];
}

/** Yaw that turns a box's local +X onto the wall direction (its local +Z is then the inward normal). */
export function wallYaw(w: WallSegment): number {
  return Math.atan2(-w.dir[1], w.dir[0]);
}

function segDist(x: number, z: number, a: V2, b: V2): number {
  const abx = b[0] - a[0];
  const abz = b[1] - a[1];
  const t = Math.max(0, Math.min(1, ((x - a[0]) * abx + (z - a[1]) * abz) / (abx * abx + abz * abz || 1)));
  return Math.hypot(x - (a[0] + t * abx), z - (a[1] + t * abz));
}

/** Distance from (x, z) to the nearest wall face of the outline. */
export function distanceToWalls(L: Pick<RoomLayout, 'outline'>, x: number, z: number): number {
  const P = L.outline;
  let d = Infinity;
  for (let i = 0; i < P.length; i++) d = Math.min(d, segDist(x, z, P[i], P[(i + 1) % P.length]));
  return d;
}

/** Point-in-polygon (even–odd ray cast). */
export function insideOutline(P: V2[], x: number, z: number): boolean {
  let inside = false;
  for (let i = 0, j = P.length - 1; i < P.length; j = i++) {
    const [xi, zi] = P[i];
    const [xj, zj] = P[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** True when (x, z) is inside the room, at least `margin` m from every wall face. */
export function insideRoom(L: Pick<RoomLayout, 'outline'>, x: number, z: number, margin = 0): boolean {
  if (!insideOutline(L.outline, x, z)) return false;
  return margin <= 0 || distanceToWalls(L, x, z) >= margin;
}

/** The zone whose rectangle contains (x, z), or null outside the room. */
export function zoneAt(L: Pick<RoomLayout, 'zones'>, x: number, z: number): RoomZone | null {
  return L.zones.find((zn) => x >= zn.rect.x0 && x <= zn.rect.x1 && z >= zn.rect.z0 && z <= zn.rect.z1) ?? null;
}

/**
 * Walk limit: (x, z) when it is inside the room with `margin` to the walls, else the nearest point
 * that is (searched over the zone rectangles shrunk by `margin`: every point of a shrunk rectangle is
 * at least `margin` from the rectangle edge and therefore from every wall). Used for teleport
 * targets and to keep the head out of the walls.
 */
export function clampToRoom(L: Pick<RoomLayout, 'outline' | 'zones'>, x: number, z: number, margin = 0.3): { x: number; z: number; moved: boolean } {
  if (insideRoom(L, x, z, margin)) return { x, z, moved: false };
  let best = { x, z, d: Infinity };
  for (const { rect: r } of L.zones) {
    const x0 = r.x0 + margin, x1 = r.x1 - margin, z0 = r.z0 + margin, z1 = r.z1 - margin;
    if (x0 > x1 || z0 > z1) continue;
    const cx = Math.min(x1, Math.max(x0, x));
    const cz = Math.min(z1, Math.max(z0, z));
    const d = Math.hypot(cx - x, cz - z);
    if (d < best.d) best = { x: cx, z: cz, d };
  }
  return { x: best.x, z: best.z, moved: true };
}

/**
 * Teleport rule: the target must be inside the room with `margin` to the walls, and the floor path
 * from the user to it must stay inside the outline (no landing behind a wall, even when the arc's
 * end point is inside a different wing). Sampled every `step` m; allocation-free.
 */
export function teleportTargetOk(
  L: Pick<RoomLayout, 'outline'>,
  fromX: number,
  fromZ: number,
  toX: number,
  toZ: number,
  margin = 0.25,
  step = 0.2,
): boolean {
  if (!insideRoom(L, toX, toZ, margin)) return false;
  const n = Math.max(1, Math.ceil(Math.hypot(toX - fromX, toZ - fromZ) / step));
  for (let i = 1; i < n; i++) {
    const t = i / n;
    if (!insideOutline(L.outline, fromX + (toX - fromX) * t, fromZ + (toZ - fromZ) * t)) return false;
  }
  return true;
}

/** Uniform random floor points inside the zones (area-weighted), from a [0, 1) generator. */
export function sampleFloor(L: Pick<RoomLayout, 'zones'>, rnd: () => number): V2 {
  const total = L.zones.reduce((a, zn) => a + rectArea(zn.rect), 0);
  let k = rnd() * total;
  for (const { rect: r } of L.zones) {
    const a = rectArea(r);
    if (k <= a) return [r.x0 + rnd() * (r.x1 - r.x0), r.z0 + rnd() * (r.z1 - r.z0)];
    k -= a;
  }
  const r = L.zones[L.zones.length - 1].rect;
  return [r.x0 + rnd() * (r.x1 - r.x0), r.z0 + rnd() * (r.z1 - r.z0)];
}

/** Yaw that makes something at `from` face `to` (facing = (sin rotY, cos rotY)). */
function facing(from: V2, to: V2): number {
  return Math.atan2(to[0] - from[0], to[1] - from[1]);
}

const HALF_PI = Math.PI / 2;

/**
 * The floor plan (top view, x → right, z → toward the start's back; the user starts in the hub at
 * (0, 0.9) facing −Z):
 *
 *            x −12      −7.5          0           7.5        12
 *   z −11               ┌─────────────────────────┐
 *   z −10    ┌──────────┘   CALCULATOR WING       │
 *            │ WINDOW   │   desks on an arc       │
 *            │  BAY     │   live data wall        │
 *   z −4.5   ├──────────┴─────┬───────────┬───────┴──────────┐
 *            │ DRAFTING       │ ASSEMBLY  │     MEDIA        │
 *            │ Sketch Pad wall│ HUB       │     LOUNGE       │
 *   z  3     └────────────────┤ holo-table├──────────────────┘
 *                     x −5.5  ├───────────┤ x 5.5
 *                             │FABRICATION│
 *   z  9                      └───────────┘
 *
 * ≈ 375 m² (the 18 × 15 m box was 270 m²), 4.6 m ceiling, windows on the sunny north / west walls.
 */
export function roomLayout(): RoomLayout {
  const outline: V2[] = [
    [-12, -10], // 0 bay north
    [-7.5, -10], // 1 jog
    [-7.5, -11], // 2 calculator wing north
    [7.5, -11], // 3 calculator wing east
    [7.5, -4.5], // 4 lounge north
    [12, -4.5], // 5 lounge east (TV)
    [12, 3], // 6 lounge south
    [5.5, 3], // 7 fabrication east
    [5.5, 9], // 8 fabrication south
    [-5.5, 9], // 9 fabrication west
    [-5.5, 3], // 10 drafting south
    [-12, 3], // 11 west: drafting (Sketch Pad) + bay
  ];
  const hubC: V2 = [0, 0];
  const SIGN_Y = 3.35;
  const zones: RoomZone[] = [
    {
      id: 'hub',
      label: 'Assembly hub',
      desc: 'Holo-table: view the model, step on the pad to edit it',
      icon: 'studio',
      color: '#22d3ee',
      rect: { x0: -5.5, x1: 5.5, z0: -4.5, z1: 4.5 },
      sign: { x: 0, y: SIGN_Y + 0.2, z: -1.25, rotY: 0 },
    },
    {
      id: 'calc',
      label: 'Calculator wing',
      desc: 'One desk per tool group: enter values, read results',
      icon: 'calc',
      color: '#60a5fa',
      rect: { x0: -7.5, x1: 7.5, z0: -11, z1: -4.5 },
      sign: { x: 0, y: 3.75, z: -10.85, rotY: 0 },
    },
    {
      id: 'drafting',
      label: 'Drafting zone',
      desc: 'Sketch Pad wall and the 2D drafting table',
      icon: 'draft',
      color: '#4ade80',
      rect: { x0: -12, x1: -5.5, z0: -4.5, z1: 3 },
      sign: { x: -5.9, y: SIGN_Y, z: -0.6, rotY: HALF_PI },
    },
    {
      id: 'lounge',
      label: 'Media lounge',
      desc: 'TV, internet radio and the laptop browser',
      icon: 'vr',
      color: '#fb923c',
      rect: { x0: 5.5, x1: 12, z0: -4.5, z1: 3 },
      sign: { x: 5.9, y: SIGN_Y, z: -0.6, rotY: -HALF_PI },
    },
    {
      id: 'fab',
      label: 'Fabrication benches',
      desc: 'Workbenches for parts, fixtures and hand tools',
      icon: 'tools',
      color: '#facc15',
      rect: { x0: -5.5, x1: 5.5, z0: 4.5, z1: 9 },
      sign: { x: 0, y: SIGN_Y, z: 4.75, rotY: Math.PI },
    },
    {
      id: 'bay',
      label: 'Window bay',
      desc: 'Daylight, a seat and a view of the garden',
      icon: 'mr',
      color: '#7dd3fc',
      rect: { x0: -12, x1: -7.5, z0: -10, z1: -4.5 },
      sign: { x: -8.1, y: SIGN_Y, z: -5.1, rotY: facing([-8.1, -5.1], hubC) },
    },
  ];
  const xs = outline.map((p) => p[0]);
  const zs = outline.map((p) => p[1]);
  // y = bench top (0.82 + half the 0.05 top): devices rest on it
  const benchTop = 0.845;
  return {
    outline,
    zones,
    bounds: { x0: Math.min(...xs), x1: Math.max(...xs), z0: Math.min(...zs), z1: Math.max(...zs) },
    height: 4.6,
    start: { x: 0, z: 0.9 },
    holo: { x: 0, z: -1.25, radius: 0.62, height: 0.92 },
    pad: { x: 0, z: -0.35 },
    // centred on the start point: the desks face the user standing in the hub
    calcArc: { x: 0, z: 0, radius: 8 },
    // drafting table faces west (user on its west side, looking back toward the hub), clear of the board
    draftDesk: { x: -7.6, z: -3.0, rotY: -HALF_PI },
    // west wall, centred on the drafting zone, facing east into it
    sketchWall: { x: -12 + 0.08, z: -0.75, rotY: HALF_PI },
    // calculator wing north wall, behind the desks, between the two windows
    liveWall: { x: 0, y: 2.3, z: -11 + 0.1, rotY: 0 },
    // lounge east wall, facing the sofa
    tv: { x: 12 - 0.1, y: 1.9, z: -0.75, rotY: -HALF_PI, width: 2.4 },
    laptop: { x: 10.5, y: benchTop, z: 2.3, rotY: Math.PI, tilt: -0.28 },
    radio: { x: 7.2, y: benchTop, z: 2.3, rotY: Math.PI },
    benches: [
      // lounge sideboards along the south wall, facing into the lounge (−Z)
      { x: 7.2, z: 2.3, rotY: Math.PI, width: 2.2, zone: 'lounge', kind: 'side' },
      { x: 10.5, z: 2.3, rotY: Math.PI, width: 2.2, zone: 'lounge', kind: 'side' },
      // fabrication: three workbenches along the south wall, facing the hub (−Z)
      { x: -3.6, z: 8.3, rotY: Math.PI, width: 2.2, zone: 'fab', kind: 'fab' },
      { x: 0, z: 8.3, rotY: Math.PI, width: 2.2, zone: 'fab', kind: 'fab' },
      { x: 3.6, z: 8.3, rotY: Math.PI, width: 2.2, zone: 'fab', kind: 'fab' },
    ],
    seats: [
      // sofa facing the TV (+X), 3.5 m viewing distance for a 2.4 m screen
      { x: 8.4, z: -0.75, rotY: HALF_PI, width: 2.2, zone: 'lounge' },
      // window seat facing the west window and the garden
      { x: -10.9, z: -7.25, rotY: -HALF_PI, width: 2.2, zone: 'bay' },
    ],
    windows: [
      // window bay: north and west
      { wall: 0, c: 2.25, w: 3.2, y0: 0.9, y1: 3.6 },
      { wall: 11, c: 10.25, w: 3.4, y0: 0.9, y1: 3.6 },
      // calculator wing north: one each side of the live data screens (x = ±5.5)
      { wall: 2, c: 2.0, w: 3.0, y0: 0.9, y1: 3.6 },
      { wall: 2, c: 13.0, w: 3.0, y0: 0.9, y1: 3.6 },
      // lounge north
      { wall: 4, c: 2.25, w: 2.8, y0: 0.9, y1: 3.6 },
    ],
  };
}
