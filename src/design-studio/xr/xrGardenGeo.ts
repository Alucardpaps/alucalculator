/**
 * Pure geometry and placement builders for the hub room windows and the garden seen through them.
 * No React, no DOM: everything is built from code (no downloaded models or textures) and is tested in
 * src/tests/xrGarden.test.ts for draw-call / triangle budgets and "nothing grows inside the room".
 *
 * Shading is BAKED into vertex colours (flat-shaded facets lit from the sun direction), so the garden
 * materials are unlit MeshBasicMaterial + a tiny distance fog (XrGarden.tsx). That keeps the Quest
 * cost at one draw call per layer and keeps the garden independent of the room's scene fog.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — art-direction layout, no engineering formulas. The sky
 * colours come from the app's analytic daylight model (studioEnvironment.ts: sky gradient after the
 * Preetham et al., SIGGRAPH 1999 trend; Scientific Tier there).
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { BACKGROUNDS } from '@/design-studio/rendering/render/backgroundCatalog';
import { environmentRadiance } from '@/design-studio/rendering/render/studioEnvironment';
import { roomWalls, wallOpenings, wallToWorld, wallYaw, WALL_T, type RoomLayout, type WallSegment, type WindowOpening } from './xrMedia';

type RGB = [number, number, number];

// ─── sun and sky ─────────────────────────────────────────────────────────────

/** A daylight sky from the render backgrounds catalogue (kind 'sky'). */
export const SKY_ID = (BACKGROUNDS.find((b) => b.id === 'day' && b.kind === 'sky') ?? BACKGROUNDS.find((b) => b.kind === 'sky') ?? BACKGROUNDS[0]).id;
/** The 'day' environment has its sun at azimuth −35°; the dome is turned so that sun shines in from the back-left. */
const ENV_SUN_AZ = -35;
const WORLD_SUN_AZ = -135; // world azimuth (deg, x = cos, z = sin) the sun is seen at
const SUN_EL = 48;

/** Unit vector pointing from the room toward the sun. */
export function sunDirection(): [number, number, number] {
  const az = (WORLD_SUN_AZ * Math.PI) / 180;
  const el = (SUN_EL * Math.PI) / 180;
  return [Math.cos(el) * Math.cos(az), Math.sin(el), Math.cos(el) * Math.sin(az)];
}
const SUN = sunDirection();

const SKY_RADIUS = 98;
export const GARDEN_EXTENT_M = 100;
const GROUND_Y = 0.01;
const DECAL_Y = 0.03;

function tonemap(c: number): number {
  const v = Math.min(3, Math.max(0, c));
  return v / (1 + v);
}
function toSrgb(c: number): number {
  return c <= 0.0031308 ? 12.92 * c : 1.055 * Math.pow(c, 1 / 2.4) - 0.055;
}

/** Horizon colour (linear, tone-mapped), the same everywhere so the sky meets the faded ground without a seam. */
export function horizonLinear(): RGB {
  let r = 0, g = 0, b = 0, n = 0;
  for (let az = 0; az < 360; az += 30) {
    const c = environmentRadiance(SKY_ID, az, 3);
    r += tonemap(c[0]); g += tonemap(c[1]); b += tonemap(c[2]); n++;
  }
  return [r / n, g / n, b / n];
}

/** Display (sRGB) colour of the horizon: the garden's own fog colour. */
export function fogColorSrgb(): RGB {
  const h = horizonLinear();
  return [toSrgb(h[0]), toSrgb(h[1]), toSrgb(h[2])];
}

function triCount(g: THREE.BufferGeometry): number {
  return Math.floor((g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3);
}

/** Sky dome: vertex colours from environmentRadiance, blended to the horizon colour near and below the horizon. */
export function buildSkyGeometry(): THREE.BufferGeometry {
  const g = new THREE.SphereGeometry(SKY_RADIUS, 48, 24);
  const pos = g.getAttribute('position');
  const col = new Float32Array(pos.count * 3);
  const hz = horizonLinear();
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const el = (Math.asin(Math.max(-1, Math.min(1, y / SKY_RADIUS))) * 180) / Math.PI;
    const az = (Math.atan2(z, x) * 180) / Math.PI + (ENV_SUN_AZ - WORLD_SUN_AZ);
    const c = environmentRadiance(SKY_ID, az, Math.max(0, el));
    const t = Math.min(1, Math.max(0, el / 14));
    const k = t * t * (3 - 2 * t);
    col[i * 3] = hz[0] + (tonemap(c[0]) - hz[0]) * k;
    col[i * 3 + 1] = hz[1] + (tonemap(c[1]) - hz[1]) * k;
    col[i * 3 + 2] = hz[2] + (tonemap(c[2]) - hz[2]) * k;
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.deleteAttribute('normal');
  g.deleteAttribute('uv');
  return g;
}

// ─── baked flat shading ──────────────────────────────────────────────────────

/** Flat facet shading from the sun direction baked into vertex colours (replaces lights and normals). */
function shaded(g: THREE.BufferGeometry, base: RGB | ((x: number, y: number, z: number) => RGB)): THREE.BufferGeometry {
  const ng = g.index ? g.toNonIndexed() : g;
  if (ng !== g) g.dispose();
  ng.computeVertexNormals();
  const pos = ng.getAttribute('position');
  const nor = ng.getAttribute('normal');
  const col = new Float32Array(pos.count * 3);
  for (let i = 0; i < pos.count; i++) {
    const lam = Math.max(0, nor.getX(i) * SUN[0] + nor.getY(i) * SUN[1] + nor.getZ(i) * SUN[2]);
    const sh = Math.min(1.1, Math.max(0.4, 0.5 + 0.5 * lam + 0.1 * nor.getY(i)));
    const b = typeof base === 'function' ? base(pos.getX(i), pos.getY(i), pos.getZ(i)) : base;
    col[i * 3] = b[0] * sh;
    col[i * 3 + 1] = b[1] * sh;
    col[i * 3 + 2] = b[2] * sh;
  }
  ng.setAttribute('color', new THREE.BufferAttribute(col, 3));
  ng.deleteAttribute('normal');
  ng.deleteAttribute('uv');
  return ng;
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const m = mergeGeometries(parts);
  parts.forEach((p) => p.dispose());
  return m;
}

function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const fract = (v: number) => v - Math.floor(v);

// ─── placement (pure) ────────────────────────────────────────────────────────

export interface Placement {
  x: number;
  z: number;
  rot: number;
  /** Horizontal size (canopy / bush radius, m). */
  s: number;
  /** Height (trunk height, bush height, stem height, m). */
  h: number;
  /** Colour index. */
  c: number;
}

export interface Bed {
  x: number;
  z: number;
  rx: number;
  rz: number;
}

export interface GardenPlacement {
  trees: Placement[];
  bushes: Placement[];
  flowers: Placement[];
  beds: Bed[];
  /** Smoothed gravel path centre line, [x, z]. */
  path: [number, number][];
  pathWidth: number;
  bench: { x: number; z: number; rotY: number };
  /** Fence runs along the garden edge. */
  fence: { x0: number; z0: number; x1: number; z1: number }[];
}

export const TREE_COUNT = 25;
export const BUSH_COUNT = 40;
export const FLOWERS_PER_BED = 100;
export const FLOWER_COLORS: RGB[] = [
  [0.8, 0.04, 0.05], // red
  [0.9, 0.62, 0.04], // yellow
  [0.9, 0.88, 0.8], // white
  [0.34, 0.12, 0.7], // violet
];
const TREE_GREENS: RGB[] = [[0.9, 1.0, 0.8], [0.75, 1.0, 0.7], [1.0, 1.0, 0.7], [0.65, 0.9, 0.8]];
const BUSH_GREENS: RGB[] = [[0.8, 1.0, 0.75], [0.95, 1.0, 0.65], [0.65, 0.95, 0.75]];
const FENCE_X = -30;
const FENCE_Z = -30;

// the gravel path runs ~3 m outside the west and north walls of the floor plan (xrMedia roomLayout)
const PATH_CTRL: [number, number][] = [
  [-15, 12], [-15.2, 5], [-14.8, -2], [-15, -8], [-14.6, -12], [-12, -13.6], [-6, -13.7], [0, -13.6], [6, -13.5], [12, -14.2], [20, -17],
];

/** Catmull-Rom smoothing of the path control points (centripetal not needed at this scale). */
function smoothPath(ctrl: [number, number][], per = 8): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i < ctrl.length - 1; i++) {
    const p0 = ctrl[Math.max(0, i - 1)], p1 = ctrl[i], p2 = ctrl[i + 1], p3 = ctrl[Math.min(ctrl.length - 1, i + 2)];
    for (let k = 0; k < per; k++) {
      const t = k / per, t2 = t * t, t3 = t2 * t;
      const f = (a: number, b: number, c: number, d: number) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
      out.push([f(p0[0], p1[0], p2[0], p3[0]), f(p0[1], p1[1], p2[1], p3[1])]);
    }
  }
  out.push(ctrl[ctrl.length - 1]);
  return out;
}

function distToPolyline(x: number, z: number, pts: [number, number][]): number {
  let d = Infinity;
  for (let i = 0; i < pts.length - 1; i++) {
    const [ax, az] = pts[i], [bx, bz] = pts[i + 1];
    const abx = bx - ax, abz = bz - az;
    const t = Math.max(0, Math.min(1, ((x - ax) * abx + (z - az) * abz) / (abx * abx + abz * abz || 1)));
    d = Math.min(d, Math.hypot(x - (ax + t * abx), z - (az + t * abz)));
  }
  return d;
}

/**
 * True when (x, z) is inside the room including its walls, grown by `margin`: the zone rectangles
 * (which tile the outline) each grown by wall thickness + margin. For a rectilinear outline the union
 * of the grown rectangles is exactly the outline grown by that amount (L∞ distance).
 */
export function insideRoomFootprint(L: Pick<RoomLayout, 'zones'>, x: number, z: number, margin = 0): boolean {
  const g = WALL_T + margin;
  return L.zones.some(({ rect: r }) => x > r.x0 - g && x < r.x1 + g && z > r.z0 - g && z < r.z1 + g);
}

/** Garden beds: one outside each window, BED_DIST_M out (further out when it would overlap another bed). */
const BED_DIST_M = 6.5;
function windowBeds(L: RoomLayout): Bed[] {
  const walls = roomWalls(L);
  const beds: Bed[] = [];
  const hit = (a: Bed, b: Bed) => Math.abs(a.x - b.x) < a.rx + b.rx && Math.abs(a.z - b.z) < a.rz + b.rz;
  for (const w of L.windows) {
    const wall = walls[w.wall];
    const along = Math.min(3.0, w.w * 0.85);
    const across = 1.85;
    const alongX = Math.abs(wall.dir[0]) > 0.5;
    for (let d = BED_DIST_M; d < BED_DIST_M + 12; d += 1) {
      const [x, , z] = wallToWorld(wall, w.c, 0, -d);
      const bed: Bed = { x, z, rx: alongX ? along : across, rz: alongX ? across : along };
      if (insideRoomFootprint(L, x, z, Math.max(bed.rx, bed.rz))) continue;
      if (beds.some((b) => hit(b, bed))) continue;
      beds.push(bed);
      break;
    }
  }
  return beds;
}

const inBed = (b: Bed, x: number, z: number, k: number) => ((x - b.x) / (b.rx * k)) ** 2 + ((z - b.z) / (b.rz * k)) ** 2 < 1;

export function placeGarden(L: RoomLayout): GardenPlacement {
  const rnd = mulberry32(20240607);
  const path = smoothPath(PATH_CTRL);
  const pathWidth = 1.6;
  const beds = windowBeds(L);
  // garden bench 2.4 m outside the first window, facing the room (its +Z toward the wall)
  const wall0 = roomWalls(L)[L.windows[0].wall];
  const [bx, , bz] = wallToWorld(wall0, L.windows[0].c, 0, -2.4);
  const bench = { x: bx, z: bz, rotY: Math.atan2(wall0.inward[0], wall0.inward[1]) };
  const fence = [
    { x0: FENCE_X, z0: FENCE_Z, x1: FENCE_X, z1: 14 },
    { x0: FENCE_X, z0: FENCE_Z, x1: 20, z1: FENCE_Z },
  ];
  const nearFence = (x: number, z: number, m: number) => (Math.abs(x - FENCE_X) < m && z < 14.5) || (Math.abs(z - FENCE_Z) < m && x < 20.5);
  const free = (x: number, z: number, roomM: number, pathM: number, bedK: number, benchM: number) =>
    !insideRoomFootprint(L, x, z, roomM) &&
    distToPolyline(x, z, path) > pathM + pathWidth / 2 &&
    !beds.some((b) => inBed(b, x, z, bedK)) &&
    Math.hypot(x - bench.x, z - bench.z) > benchM;

  const trees: Placement[] = [];
  for (let n = 0; n < 6000 && trees.length < TREE_COUNT; n++) {
    const x = -52 + rnd() * 76;
    const z = -52 + rnd() * 66;
    if (!free(x, z, 3.2, 1.6, 1.4, 3) || nearFence(x, z, 1.6)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 5.5)) continue;
    trees.push({ x, z, rot: rnd() * Math.PI * 2, s: 1.7 + rnd() * 0.8, h: 2.2 + rnd() * 1.2, c: Math.floor(rnd() * TREE_GREENS.length) });
  }
  const bushes: Placement[] = [];
  for (let n = 0; n < 8000 && bushes.length < BUSH_COUNT; n++) {
    const x = -27 + rnd() * 45;
    const z = -27 + rnd() * 39;
    if (!free(x, z, 1.5, 0.9, 1.25, 1.8) || nearFence(x, z, 1.0)) continue;
    if (trees.some((t) => Math.hypot(t.x - x, t.z - z) < 1.8)) continue;
    if (bushes.some((b) => Math.hypot(b.x - x, b.z - z) < 1.6)) continue;
    const s = 0.5 + rnd() * 0.55;
    bushes.push({ x, z, rot: rnd() * Math.PI * 2, s, h: s * (0.7 + rnd() * 0.3), c: Math.floor(rnd() * BUSH_GREENS.length) });
  }
  const flowers: Placement[] = [];
  for (const b of beds)
    for (let n = 0, got = 0; n < 2000 && got < FLOWERS_PER_BED; n++) {
      const a = rnd() * Math.PI * 2;
      const r = Math.sqrt(rnd()) * 0.95;
      const x = b.x + Math.cos(a) * r * b.rx;
      const z = b.z + Math.sin(a) * r * b.rz;
      if (distToPolyline(x, z, path) < pathWidth / 2 + 0.4) continue;
      // a colour drift across the bed reads as planting, not noise
      const c = Math.min(FLOWER_COLORS.length - 1, Math.floor(fract(Math.sin(Math.floor(x * 0.7) * 12.9898 + Math.floor(z * 0.7) * 78.233) * 43758.5) * FLOWER_COLORS.length));
      flowers.push({ x, z, rot: 0, s: 0.8 + rnd() * 0.5, h: 0.22 + rnd() * 0.2, c });
      got++;
    }
  return { trees, bushes, flowers, beds, path, pathWidth, bench, fence };
}

// ─── layers ──────────────────────────────────────────────────────────────────

function groundNoise(x: number, z: number): number {
  return 0.5 + 0.25 * Math.sin(x * 0.33 + 1.3) * Math.cos(z * 0.27) + 0.15 * Math.sin(x * 0.9 + z * 0.71) + 0.1 * Math.sin(z * 1.7 - x * 0.4);
}

function axisBreaks(lo: number, hi: number, ext: number): number[] {
  const out = [lo, hi];
  for (const dir of [-1, 1]) {
    let p = dir < 0 ? lo : hi;
    let s = 1.5;
    while (Math.abs(p) < ext) {
      p += dir * s;
      out.push(Math.abs(p) > ext ? dir * ext : p);
      s *= 1.2;
    }
  }
  return out.sort((a, b) => a - b).filter((v, i, a) => i === 0 || v - a[i - 1] > 1e-6);
}

/** Grid breaks: the given edges plus steps of at most `step` between neighbours. */
function innerBreaks(edges: number[], step = 2): number[] {
  const e = [...new Set(edges)].sort((a, b) => a - b);
  const out: number[] = [];
  for (let i = 0; i < e.length; i++) {
    out.push(e[i]);
    if (i === e.length - 1) break;
    const n = Math.ceil((e[i + 1] - e[i]) / step);
    for (let k = 1; k < n; k++) out.push(e[i] + ((e[i + 1] - e[i]) * k) / n);
  }
  return out;
}

/**
 * Grass: a grid whose cells grow with distance, with the room footprint cut out; noisy vertex colours.
 * The grid has a line at every outline coordinate ± the wall thickness, so each cell is either fully
 * under the (rectilinear) room footprint or fully outside it: the cut follows the floor plan exactly.
 */
export function buildGroundGeometry(L: RoomLayout): THREE.BufferGeometry {
  const t = WALL_T;
  const b = L.bounds;
  const join = (outer: number[], inner: number[]) => [...new Set([...outer, ...inner])].sort((p, q) => p - q);
  const xs = join(axisBreaks(b.x0 - t, b.x1 + t, GARDEN_EXTENT_M), innerBreaks(L.outline.flatMap((p) => [p[0] - t, p[0] + t])));
  const zs = join(axisBreaks(b.z0 - t, b.z1 + t, GARDEN_EXTENT_M), innerBreaks(L.outline.flatMap((p) => [p[1] - t, p[1] + t])));
  const nx = xs.length, nz = zs.length;
  const pos = new Float32Array(nx * nz * 3);
  const col = new Float32Array(nx * nz * 3);
  for (let j = 0; j < nz; j++)
    for (let i = 0; i < nx; i++) {
      const k = (j * nx + i) * 3;
      pos[k] = xs[i]; pos[k + 1] = GROUND_Y; pos[k + 2] = zs[j];
      const n = groundNoise(xs[i], zs[j]);
      col[k] = 0.06 + 0.04 * n;
      col[k + 1] = 0.17 + 0.09 * n;
      col[k + 2] = 0.035 + 0.02 * n;
    }
  const idx: number[] = [];
  for (let j = 0; j < nz - 1; j++)
    for (let i = 0; i < nx - 1; i++) {
      const cx = (xs[i] + xs[i + 1]) / 2, cz = (zs[j] + zs[j + 1]) / 2;
      if (insideRoomFootprint(L, cx, cz)) continue; // under the room
      const a = j * nx + i, b = a + 1, c = a + nx, d = c + 1;
      idx.push(a, c, b, b, c, d);
    }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Gravel path ribbon plus the dark soil of the flower beds (flat decals above the grass). */
export function buildDecalGeometry(p: GardenPlacement): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const pts = p.path;
  for (let i = 0; i < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(pts.length - 1, i + 1)];
    const dx = b[0] - a[0], dz = b[1] - a[1];
    const len = Math.hypot(dx, dz) || 1;
    const nx = -dz / len, nz = dx / len;
    const w = p.pathWidth / 2;
    const n = 0.85 + 0.3 * groundNoise(pts[i][0] * 2, pts[i][1] * 2);
    for (const side of [-1, 1]) {
      pos.push(pts[i][0] + nx * w * side, DECAL_Y, pts[i][1] + nz * w * side);
      const edge = 0.8; // slightly darker, damper edges
      col.push(0.3 * n * edge, 0.27 * n * edge, 0.22 * n * edge);
    }
    // lighter centre line (two more vertices) is not needed at this scale: keep it to two per ring
    if (i > 0) {
      const k = (i - 1) * 2;
      idx.push(k, k + 2, k + 1, k + 1, k + 2, k + 3);
    }
  }
  for (const b of p.beds) {
    const base = pos.length / 3;
    pos.push(b.x, DECAL_Y - 0.004, b.z);
    col.push(0.05, 0.03, 0.02);
    const N = 20;
    for (let k = 0; k < N; k++) {
      const a = (k / N) * Math.PI * 2;
      pos.push(b.x + Math.cos(a) * b.rx, DECAL_Y - 0.004, b.z + Math.sin(a) * b.rz);
      col.push(0.035, 0.022, 0.014);
    }
    for (let k = 0; k < N; k++) idx.push(base, base + 1 + ((k + 1) % N), base + 1 + k);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

export function buildTreeGeometries(): { trunk: THREE.BufferGeometry; canopy: THREE.BufferGeometry } {
  const trunk = new THREE.CylinderGeometry(0.1, 0.16, 1, 6, 1).translate(0, 0.5, 0);
  const ico = new THREE.IcosahedronGeometry(1, 1);
  const pos = ico.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const h = fract(Math.sin(Math.round(x * 500) * 12.9898 + Math.round(y * 500) * 78.233 + Math.round(z * 500) * 37.719) * 43758.5453);
    const k = 1 + (h - 0.5) * 0.36; // lumpy silhouette, shared vertices jitter identically
    pos.setXYZ(i, x * k, y * k * 0.85, z * k);
  }
  return {
    trunk: shaded(trunk, [0.2, 0.11, 0.055]),
    canopy: shaded(ico, (x, y) => {
      const t = Math.min(1, Math.max(0, (y + 1) / 2));
      return [0.07 + 0.05 * t, 0.2 + 0.1 * t, 0.05 + 0.02 * t]; // lighter toward the top
    }),
  };
}

export function buildBushGeometry(): THREE.BufferGeometry {
  const ico = new THREE.IcosahedronGeometry(1, 1);
  const pos = ico.getAttribute('position');
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const h = fract(Math.sin(Math.round(x * 500) * 39.346 + Math.round(y * 500) * 11.135 + Math.round(z * 500) * 83.155) * 43758.5453);
    pos.setXYZ(i, x * (1 + (h - 0.5) * 0.3), Math.max(-0.2, y) * (1 + (h - 0.5) * 0.3), z * (1 + (h - 0.5) * 0.3));
  }
  return shaded(ico, (x, y) => {
    const t = Math.min(1, Math.max(0, (y + 0.2) / 1.2));
    return [0.06 + 0.05 * t, 0.17 + 0.09 * t, 0.04 + 0.02 * t];
  });
}

/** Flower = a thin stem (instance-scaled in height) and a small octahedral head (instance colour). */
export function buildFlowerGeometries(): { stem: THREE.BufferGeometry; head: THREE.BufferGeometry } {
  const stem = new THREE.CylinderGeometry(0.008, 0.012, 1, 3, 1, true).translate(0, 0.5, 0);
  const head = new THREE.OctahedronGeometry(0.055, 0).scale(1, 0.7, 1);
  return { stem: shaded(stem, [0.07, 0.2, 0.04]), head: shaded(head, [1, 1, 1]) };
}

function box(w: number, h: number, d: number, x: number, y: number, z: number): THREE.BufferGeometry {
  return new THREE.BoxGeometry(w, h, d).translate(x, y, z);
}

/** Garden bench and the fence along the garden edge: one merged vertex-coloured mesh. */
export function buildPropsGeometry(p: GardenPlacement): THREE.BufferGeometry {
  const wood: RGB = [0.3, 0.18, 0.09];
  const iron: RGB = [0.05, 0.05, 0.055];
  const parts: THREE.BufferGeometry[] = [];
  // bench (faces +Z before rotY)
  const bp: THREE.BufferGeometry[] = [
    shaded(box(1.5, 0.05, 0.42, 0, 0.45, 0), wood),
    shaded(box(1.5, 0.34, 0.04, 0, 0.75, -0.2), wood),
    ...[-0.65, 0.65].flatMap((lx) => [shaded(box(0.06, 0.45, 0.06, lx, 0.225, 0.15), iron), shaded(box(0.06, 0.8, 0.06, lx, 0.4, -0.2), iron)]),
  ];
  const bench = merge(bp);
  bench.rotateY(p.bench.rotY);
  bench.translate(p.bench.x, GROUND_Y, p.bench.z);
  parts.push(bench);
  // fence: posts every 2.5 m plus two rails per run
  const fp: THREE.BufferGeometry[] = [];
  for (const r of p.fence) {
    const len = Math.hypot(r.x1 - r.x0, r.z1 - r.z0);
    const n = Math.round(len / 2.5);
    const ux = (r.x1 - r.x0) / len, uz = (r.z1 - r.z0) / len;
    for (let i = 0; i <= n; i++) fp.push(shaded(box(0.1, 1.1, 0.1, r.x0 + ux * (len * i) / n, GROUND_Y + 0.55, r.z0 + uz * (len * i) / n), wood));
    for (const y of [0.45, 0.85]) {
      const rail = box(Math.abs(ux) > 0.5 ? len : 0.05, 0.08, Math.abs(uz) > 0.5 ? len : 0.05, (r.x0 + r.x1) / 2, GROUND_Y + y, (r.z0 + r.z1) / 2);
      fp.push(shaded(rail, wood));
    }
  }
  parts.push(merge(fp));
  return merge(parts);
}

export interface InstanceMatrixSet {
  matrices: THREE.Matrix4[];
  colors: THREE.Color[];
}

const _o = new THREE.Object3D();
function mat(x: number, y: number, z: number, rot: number, sx: number, sy: number, sz: number): THREE.Matrix4 {
  _o.position.set(x, y, z);
  _o.rotation.set(0, rot, 0);
  _o.scale.set(sx, sy, sz);
  _o.updateMatrix();
  return _o.matrix.clone();
}

const col = (c: RGB) => new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace);

export function treeInstances(p: GardenPlacement): { trunk: InstanceMatrixSet; canopy: InstanceMatrixSet } {
  const trunk: InstanceMatrixSet = { matrices: [], colors: [] };
  const canopy: InstanceMatrixSet = { matrices: [], colors: [] };
  for (const t of p.trees) {
    trunk.matrices.push(mat(t.x, GROUND_Y, t.z, t.rot, 0.9 + t.s * 0.25, t.h, 0.9 + t.s * 0.25));
    trunk.colors.push(col([1, 1, 1]));
    canopy.matrices.push(mat(t.x, GROUND_Y + t.h + t.s * 0.45, t.z, t.rot, t.s, t.s * 0.9, t.s));
    canopy.colors.push(col(TREE_GREENS[t.c % TREE_GREENS.length]));
  }
  return { trunk, canopy };
}

export function bushInstances(p: GardenPlacement): InstanceMatrixSet {
  return {
    matrices: p.bushes.map((b) => mat(b.x, GROUND_Y, b.z, b.rot, b.s, b.h, b.s)),
    colors: p.bushes.map((b) => col(BUSH_GREENS[b.c % BUSH_GREENS.length])),
  };
}

export function flowerInstances(p: GardenPlacement): { stem: InstanceMatrixSet; head: InstanceMatrixSet } {
  const stem: InstanceMatrixSet = { matrices: [], colors: [] };
  const head: InstanceMatrixSet = { matrices: [], colors: [] };
  for (const f of p.flowers) {
    stem.matrices.push(mat(f.x, DECAL_Y, f.z, 0, 1, f.h, 1));
    stem.colors.push(col([1, 1, 1]));
    head.matrices.push(mat(f.x, DECAL_Y + f.h, f.z, f.s * 3, f.s, f.s, f.s));
    head.colors.push(col(FLOWER_COLORS[f.c % FLOWER_COLORS.length]));
  }
  return { stem, head };
}

// ─── windows ─────────────────────────────────────────────────────────────────

const FRAME_W = 0.09;
const MULLION_W = 0.05;

/** Window pane layout: vertical mullions (3 panes across for wide windows) and one transom at 62 % height. */
export function windowPanes(w: WindowOpening): { u0: number; u1: number; v0: number; v1: number }[] {
  const u0 = w.c - w.w / 2 + FRAME_W, u1 = w.c + w.w / 2 - FRAME_W;
  const v0 = w.y0 + FRAME_W, v1 = w.y1 - FRAME_W;
  const nu = w.w > 2.4 ? 3 : 2;
  const vm = v0 + (v1 - v0) * 0.62;
  const out: { u0: number; u1: number; v0: number; v1: number }[] = [];
  for (let i = 0; i < nu; i++) {
    const a = u0 + ((u1 - u0) * i) / nu + (i > 0 ? MULLION_W / 2 : 0);
    const b = u0 + ((u1 - u0) * (i + 1)) / nu - (i < nu - 1 ? MULLION_W / 2 : 0);
    out.push({ u0: a, u1: b, v0, v1: vm - MULLION_W / 2 }, { u0: a, u1: b, v0: vm + MULLION_W / 2, v1 });
  }
  return out;
}

/** Box du (along the wall) × dv × dd (across it), centred at wall-local (u, v, d) (see wallToWorld). */
function wbox(wall: WallSegment, u: number, v: number, d: number, du: number, dv: number, dd: number): THREE.BufferGeometry {
  const [x, y, z] = wallToWorld(wall, u, v, d);
  return new THREE.BoxGeometry(du, dv, dd).rotateY(wallYaw(wall)).translate(x, y, z);
}

/** Window frames, mullions and sills: one merged geometry (non-indexed, position only). */
export function buildWindowFrames(L: RoomLayout): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const walls = roomWalls(L);
  for (const w of L.windows) {
    const wall = walls[w.wall];
    const h = w.y1 - w.y0;
    const vm = w.y0 + FRAME_W + (h - 2 * FRAME_W) * 0.62;
    // outer frame (sits in the wall thickness, slightly proud of the inner face)
    parts.push(wbox(wall, w.c, w.y0 + FRAME_W / 2, -0.04, w.w, FRAME_W, 0.2));
    parts.push(wbox(wall, w.c, w.y1 - FRAME_W / 2, -0.04, w.w, FRAME_W, 0.2));
    for (const s of [-1, 1]) parts.push(wbox(wall, w.c + (s * (w.w - FRAME_W)) / 2, (w.y0 + w.y1) / 2, -0.04, FRAME_W, h, 0.2));
    // mullions and transom
    const nu = w.w > 2.4 ? 3 : 2;
    for (let i = 1; i < nu; i++) {
      const u = w.c - w.w / 2 + FRAME_W + ((w.w - 2 * FRAME_W) * i) / nu;
      parts.push(wbox(wall, u, (w.y0 + w.y1) / 2, -0.04, MULLION_W, h - 2 * FRAME_W, 0.1));
    }
    parts.push(wbox(wall, w.c, vm, -0.04, w.w - 2 * FRAME_W, MULLION_W, 0.1));
    // sill ledge
    parts.push(wbox(wall, w.c, w.y0 - 0.02, 0.1, w.w + 0.2, 0.05, 0.3));
  }
  const m = mergeGeometries(parts.map((p) => { const n = p.toNonIndexed(); n.deleteAttribute('normal'); n.deleteAttribute('uv'); return n; }));
  parts.forEach((p) => p.dispose());
  return m;
}

/** One faint glass quad per window pane (merged). */
export function buildWindowGlass(L: RoomLayout): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const walls = roomWalls(L);
  for (const w of L.windows)
    for (const p of windowPanes(w)) {
      const wall = walls[w.wall];
      const g = new THREE.PlaneGeometry(p.u1 - p.u0, p.v1 - p.v0).rotateY(wallYaw(wall));
      const [x, y, z] = wallToWorld(wall, (p.u0 + p.u1) / 2, (p.v0 + p.v1) / 2, -0.04);
      g.translate(x, y, z);
      parts.push(g);
    }
  const m = mergeGeometries(parts.map((p) => { const n = p.toNonIndexed(); n.deleteAttribute('normal'); n.deleteAttribute('uv'); return n; }));
  parts.forEach((p) => p.dispose());
  return m;
}

/**
 * Sunlight patches on the floor: every pane of a sun-facing wall projected along the sun direction
 * onto y = 0.015, clamped to the zone rectangle behind the window (a patch never crosses a wall),
 * with vertex colours that fade toward the far end (additive blending → faint shafts).
 */
export function buildLightShafts(L: RoomLayout): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const idx: number[] = [];
  const FY = 0.015;
  const walls = roomWalls(L);
  const cl = (a: number, lo: number, hi: number) => Math.min(hi - 0.05, Math.max(lo + 0.05, a));
  for (const w of L.windows) {
    const wall = walls[w.wall];
    // only a wall whose outside faces the sun lets it in
    if (-(wall.inward[0] * SUN[0] + wall.inward[1] * SUN[2]) <= 0) continue;
    const [ix, , iz] = wallToWorld(wall, w.c, 0, 0.2);
    const r = L.zones.find(({ rect: q }) => ix >= q.x0 && ix <= q.x1 && iz >= q.z0 && iz <= q.z1)?.rect;
    if (!r) continue;
    const proj = (u: number, v: number): [number, number] => {
      const [x, y, z] = wallToWorld(wall, u, v, 0);
      const t = (y - FY) / SUN[1];
      return [cl(x - SUN[0] * t, r.x0, r.x1), cl(z - SUN[2] * t, r.z0, r.z1)];
    };
    for (const p of windowPanes(w)) {
      const base = pos.length / 3;
      const corners: [number, number, number][] = [
        [p.u0, p.v0, 0.07], [p.u1, p.v0, 0.07], [p.u1, p.v1, 0.02], [p.u0, p.v1, 0.02],
      ];
      for (const [u, v, b] of corners) {
        const [x, z] = proj(u, v);
        pos.push(x, FY, z);
        col.push(b * 1.0, b * 0.9, b * 0.68); // warm
      }
      idx.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  return g;
}

/** Window opening list per wall (used by the shell to cut its walls). */
export { wallOpenings };

// ─── budget ──────────────────────────────────────────────────────────────────

export interface HubBudget {
  /** Draw calls added by the windows + garden. */
  drawCalls: number;
  triangles: number;
  layers: { name: string; drawCalls: number; triangles: number }[];
}

/** Draw calls / triangles of everything this module adds (windows, light shafts, sky, garden). */
export function hubExteriorBudget(L: RoomLayout): HubBudget {
  const p = placeGarden(L);
  const layers: HubBudget['layers'] = [];
  const add = (name: string, g: THREE.BufferGeometry, instances = 1, calls = 1) => {
    layers.push({ name, drawCalls: calls, triangles: triCount(g) * instances });
    g.dispose();
  };
  add('window frames', buildWindowFrames(L));
  add('window glass', buildWindowGlass(L));
  add('light shafts', buildLightShafts(L));
  add('sky dome', buildSkyGeometry());
  add('grass', buildGroundGeometry(L));
  add('path + beds', buildDecalGeometry(p));
  const tg = buildTreeGeometries();
  add('tree trunks', tg.trunk, p.trees.length);
  add('tree canopies', tg.canopy, p.trees.length);
  add('bushes', buildBushGeometry(), p.bushes.length);
  const fg = buildFlowerGeometries();
  add('flower stems', fg.stem, p.flowers.length);
  add('flower heads', fg.head, p.flowers.length);
  add('bench + fence', buildPropsGeometry(p));
  return { drawCalls: layers.reduce((a, l) => a + l.drawCalls, 0), triangles: layers.reduce((a, l) => a + l.triangles, 0), layers };
}
