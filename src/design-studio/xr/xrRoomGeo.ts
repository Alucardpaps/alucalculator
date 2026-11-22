/**
 * Pure geometry builders for the hub room shell (walls with window openings, ceiling, beams, wall
 * panels, glowing seams), the zone floor markings and the room furniture (benches, seats), all
 * derived from the floor-plan data in xrMedia.ts roomLayout(). No React, no DOM: tested in node by
 * src/tests/xrLayout.test.ts (watertight walls, budget).
 *
 * Every builder returns ONE merged geometry (one draw call); XrRoom.tsx builds each once per mount
 * and disposes it on unmount.
 *
 * Methodology (AGENTS.md §6.1): Heuristic Tier — art-directed interior, no engineering formulas.
 */

import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import { roomWalls, wallRects, wallToWorld, wallYaw, WALL_T, type RoomLayout, type WallSegment } from './xrMedia';

function box(w: number, h: number, d: number, x: number, y: number, z: number, rotY = 0): THREE.BufferGeometry {
  const g = new THREE.BoxGeometry(w, h, d);
  if (rotY) g.rotateY(rotY);
  g.translate(x, y, z);
  return g;
}

/** Box du (along the wall) × dv × dd (across it), centred at wall-local (u, v, d). */
function wbox(w: WallSegment, u: number, v: number, d: number, du: number, dv: number, dd: number): THREE.BufferGeometry {
  const [x, y, z] = wallToWorld(w, u, v, d);
  return box(du, dv, dd, x, y, z, wallYaw(w));
}

function merge(parts: THREE.BufferGeometry[]): THREE.BufferGeometry {
  const g = mergeGeometries(parts.map((p) => p.toNonIndexed()));
  parts.forEach((p) => p.dispose());
  return g;
}

/**
 * Solid wall pieces of one wall in wall coordinates (u along it): the wall runs on by the wall
 * thickness at convex corners (closing the outer corner) and stops at the inner face at concave
 * ones (it would poke into the room otherwise).
 */
export function wallSpan(w: WallSegment): [number, number] {
  return [w.convexStart ? -WALL_T : 0, w.length + (w.convexEnd ? WALL_T : 0)];
}

/** Walls (cut around the windows), ceiling, beams and wall panels: one merged geometry. */
export function buildShellGeometry(L: RoomLayout): THREE.BufferGeometry {
  const t = WALL_T;
  const H = L.height;
  const parts: THREE.BufferGeometry[] = [];
  const walls = roomWalls(L);
  for (const w of walls) {
    const [u0, u1] = wallSpan(w);
    for (const r of wallRects(u0, u1, H, w.openings))
      parts.push(wbox(w, (r.u0 + r.u1) / 2, (r.v0 + r.v1) / 2, -t / 2, r.u1 - r.u0, r.v1 - r.v0, t));
    // wall panels (slightly proud of the wall); none across a window
    for (let u = 0.75; u + 0.71 <= w.length; u += 1.5) {
      if (w.openings.some((o) => Math.abs(u - o.c) < o.w / 2 + 0.71)) continue;
      parts.push(wbox(w, u, 1.45, 0.02, 1.42, 2.3, 0.04));
    }
  }
  // ceiling: one slab per zone rectangle (the zones tile the plan), running over the wall tops
  for (const { rect: r } of L.zones)
    parts.push(box(r.x1 - r.x0 + 2 * t, t, r.z1 - r.z0 + 2 * t, (r.x0 + r.x1) / 2, H + t / 2, (r.z0 + r.z1) / 2));
  // ceiling beams on one global 2 m grid, so they line up across neighbouring zones
  for (const x of beamXs(L))
    for (const { rect: r } of L.zones)
      if (x > r.x0 + 0.15 && x < r.x1 - 0.15) parts.push(box(0.18, 0.22, r.z1 - r.z0, x, H - 0.11, (r.z0 + r.z1) / 2));
  return merge(parts);
}

/** x positions of the ceiling beams. */
export function beamXs(L: RoomLayout): number[] {
  const out: number[] = [];
  for (let x = L.bounds.x0 + 1; x < L.bounds.x1; x += 2) out.push(x);
  return out;
}

/** Thin glowing lines: along every wall at skirting and cornice height, and under every beam. */
export function buildSeamGeometry(L: RoomLayout): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const H = L.height;
  for (const w of roomWalls(L)) {
    parts.push(wbox(w, w.length / 2, 0.28, 0.05, w.length, 0.025, 0.02));
    parts.push(wbox(w, w.length / 2, H - 0.25, 0.05, w.length, 0.02, 0.03));
  }
  for (const x of beamXs(L))
    for (const { rect: r } of L.zones)
      if (x > r.x0 + 0.15 && x < r.x1 - 0.15 && r.z1 - r.z0 > 0.5) parts.push(box(0.05, 0.02, r.z1 - r.z0 - 0.2, x, H - 0.23, (r.z0 + r.z1) / 2));
  return merge(parts);
}

const ZONE_FLOOR_Y = 0.003;
const ZONE_INSET_M = 0.12;
const ZONE_EDGE_M = 0.07;
// tuned in the emulator: the dark floor shader sits on the steep part of the sRGB curve
const ZONE_WASH = 0.0036;
const ZONE_BORDER = 0.24;

/**
 * Zone floor markings: a faint colour wash over each zone plus a brighter border band just inside
 * its edge (neighbouring zones show two parallel lines at their boundary). Vertex colours, meant for
 * additive blending over the lab floor shader: one draw call for all zones.
 */
export function buildZoneFloorGeometry(L: RoomLayout): THREE.BufferGeometry {
  const pos: number[] = [];
  const col: number[] = [];
  const c = new THREE.Color();
  const quad = (x0: number, z0: number, x1: number, z1: number, k: number) => {
    const y = ZONE_FLOOR_Y;
    // two triangles, facing +Y
    pos.push(x0, y, z0, x0, y, z1, x1, y, z1, x0, y, z0, x1, y, z1, x1, y, z0);
    for (let i = 0; i < 6; i++) col.push(c.r * k, c.g * k, c.b * k);
  };
  for (const zn of L.zones) {
    c.set(zn.color);
    const i = ZONE_INSET_M;
    const e = ZONE_EDGE_M;
    const x0 = zn.rect.x0 + i, x1 = zn.rect.x1 - i, z0 = zn.rect.z0 + i, z1 = zn.rect.z1 - i;
    // additive over the dark lab floor: keep the wash a faint tint, the border clearly readable
    quad(x0 + e, z0 + e, x1 - e, z1 - e, ZONE_WASH); // wash
    quad(x0, z0, x1, z0 + e, ZONE_BORDER); // border
    quad(x0, z1 - e, x1, z1, ZONE_BORDER);
    quad(x0, z0 + e, x0 + e, z1 - e, ZONE_BORDER);
    quad(x1 - e, z0 + e, x1, z1 - e, ZONE_BORDER);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  return g;
}

/** Bench top height (m): top centre 0.82 + half its 0.05 thickness. Devices rest on it. */
export const BENCH_TOP_Y = 0.82 + 0.05 / 2;

/**
 * Benches (lounge sideboards, fabrication workbenches with pegboard, vice and drawer unit) and seats
 * (sofa, window seat): one merged geometry. Local +Z = the user side (facing (sin rotY, cos rotY)).
 */
export function buildFurnitureGeometry(L: RoomLayout): THREE.BufferGeometry {
  const parts: THREE.BufferGeometry[] = [];
  const place = (p: { x: number; z: number; rotY: number }) => {
    const cos = Math.cos(p.rotY);
    const sin = Math.sin(p.rotY);
    return (w: number, h: number, d: number, lx: number, y: number, lz: number) =>
      parts.push(box(w, h, d, p.x + lx * cos + lz * sin, y, p.z - lx * sin + lz * cos, p.rotY));
  };
  for (const b of L.benches) {
    const at = place(b);
    at(b.width, 0.05, 0.7, 0, 0.82, 0); // top
    for (const sx of [-1, 1]) at(0.06, 0.8, 0.6, (sx * (b.width - 0.1)) / 2, 0.4, 0); // legs
    if (b.kind === 'fab') {
      at(b.width, 1.0, 0.03, 0, 1.35, -0.33); // pegboard
      at(b.width - 0.1, 0.03, 0.12, 0, 1.25, -0.27); // tool shelf
      at(0.16, 0.1, 0.18, b.width / 2 - 0.3, 0.9, 0.18); // vice body
      at(0.16, 0.08, 0.03, b.width / 2 - 0.3, 0.95, 0.3); // vice jaw
      at(0.5, 0.66, 0.6, -(b.width / 2 - 0.35), 0.43, 0); // drawer unit
    } else {
      at(b.width, 0.5, 0.03, 0, 1.1, -0.3); // back panel
    }
  }
  for (const s of L.seats) {
    const at = place(s);
    at(s.width - 0.1, 0.34, 0.56, 0, 0.17, 0); // base
    at(s.width, 0.12, 0.64, 0, 0.4, 0.02); // cushion
    at(s.width, 0.5, 0.14, 0, 0.66, -0.27); // backrest
    for (const sx of [-1, 1]) at(0.12, 0.26, 0.64, (sx * (s.width - 0.12)) / 2, 0.55, 0.02); // arms
  }
  return merge(parts);
}

function triangles(g: THREE.BufferGeometry): number {
  return Math.floor((g.index ? g.index.count : (g.getAttribute('position')?.count ?? 0)) / 3);
}

/** Draw calls / triangles of the merged room meshes built here (shell, seams, zone floor, furniture). */
export function roomShellBudget(L: RoomLayout): { drawCalls: number; triangles: number } {
  const gs = [buildShellGeometry(L), buildSeamGeometry(L), buildZoneFloorGeometry(L), buildFurnitureGeometry(L)];
  const tris = gs.reduce((a, g) => a + triangles(g), 0);
  gs.forEach((g) => g.dispose());
  return { drawCalls: gs.length, triangles: tris };
}
